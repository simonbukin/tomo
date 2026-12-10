#!/bin/bash
# Battery bench: starts a Tomo app bundle against a scratch daemon and measures the CPU, idle wake-ups and energy score
# of the app, its WebKit processes and the daemon in five scenarios, one after another in one app run.
# Usage: scripts/bench/battery.sh <app bundle> <label> [look] [seconds]
# Build the bundle with its own identifier, so it shares no web storage with an installed Tomo:
#   pnpm --dir app tauri build --bundles app --config '{"identifier":"dev.tomo.bench","productName":"TomoBench"}'
# The window must stay visible while the bench runs: macOS throttles a hidden window, which would hide the cost.
set -u
unset TOMO_SOCKET
APP="${1:?app bundle}"; LABEL="${2:?label}"; LOOK="${3:-herdr}"; SECONDS_EACH="${4:-45}"
export TOMO_DATA_DIR=/tmp/tomo-battery
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export TOMO_DAEMON_BIN="${TOMO_DAEMON_BIN:-$ROOT/target/release/tomod}" TOMO_BIN="${TOMO_BIN:-$ROOT/target/release/tomo}"
. "$ROOT/scripts/torture/lib.sh"
OUT="${TOMO_BENCH_OUT:-$ROOT/target/bench}"; mkdir -p "$OUT"
REPORT="$OUT/$LABEL-$LOOK.jsonl"; : > "$REPORT"

case "$($T daemon status 2>&1)" in
  *"$TOMO_DATA_DIR"*|*"not running"*|*"no daemon"*) ;;
  *) echo "refusing: the daemon status does not name $TOMO_DATA_DIR"; $T daemon status; exit 1 ;;
esac

daemon_fresh "shell = \"/bin/sh\"
[theme]
look = \"$LOOK\""
R=$(new_repo); $T repo add "$R" >/dev/null
for b in one two; do $T worktree create --repo "$R" --branch "bench/$b" --new >/dev/null; done
WTS=($($T worktree list --json | jq_ "print(' '.join(w['id'] for w in d))"))
PANES=()
for wt in "${WTS[@]}"; do PANES+=("$($T pane create --worktree "$wt" --json -- /bin/sh -c 'sleep 100000' | jq_ "print(d['pane']['id'])")"); done
SPIN=$($T pane create --worktree "${WTS[0]}" --json | jq_ "print(d['pane']['id'])")
now() { python3 -c "import time; print(int(time.time()*1000))"; }
hook() { $RPC call agent_hook "{\"kind\":\"claude\",\"pane_id\":\"$1\",\"at_ms\":$(now),\"payload\":$2}" >/dev/null; }
ev() { printf '{"hook_event_name":"%s","session_id":"s-%s"%s}' "$1" "$2" "${3:-}"; }
for p in "${PANES[@]}"; do hook "$p" "$(ev SessionStart "$p")"; done

webkit() { pgrep -f 'com.apple.WebKit' | sort; }
BEFORE=$(webkit)
open -n "$APP" --env "TOMO_DATA_DIR=$TOMO_DATA_DIR" --env "TOMO_DAEMON_BIN=$TOMO_DAEMON_BIN"
sleep 12
APP_PID=$(pgrep -f "^$APP/Contents/MacOS/tomo-app" | head -1)
open "$APP"
$T pane focus "$SPIN" >/dev/null
sleep 5
NEW=$(comm -13 <(echo "$BEFORE") <(webkit))
DAEMON_PID=$(pgrep -f "^$TOMO_DAEMON_BIN\$" | head -1)
ROLES=("app=$APP_PID" "daemon=$DAEMON_PID")
for pid in $NEW; do
  case "$(ps -o comm= -p "$pid")" in
    *WebContent*) ROLES+=("web=$pid") ;;
    *GPU*) ROLES+=("gpu=$pid") ;;
    *Networking*) ROLES+=("net=$pid") ;;
  esac
done
echo "== $LABEL ($LOOK): ${ROLES[*]}"
measure() { python3 "$ROOT/scripts/bench/measure.py" "$SECONDS_EACH" "$1" "${ROLES[@]}" | tee -a "$REPORT" | grep '"total"'; }

measure idle
hook "${PANES[0]}" "$(ev UserPromptSubmit "${PANES[0]}")"
hook "${PANES[1]}" "$(ev UserPromptSubmit "${PANES[1]}")"
hook "${PANES[2]}" "$(ev Notification "${PANES[2]}" ',"notification_type":"permission_prompt"')"
sleep 3
measure agents
$RPC send "$SPIN" "$FIX/fake-spinner 10\r" >/dev/null
sleep 3
measure output
$T pane focus "${PANES[1]}" >/dev/null
sleep 3
measure output-hidden
osascript -e 'tell application "Finder" to activate' >/dev/null 2>&1
sleep 3
measure unfocused

kill "$APP_PID" 2>/dev/null
daemon_stop
echo "== report: $REPORT"
