# Battery

Tomo runs all day beside the agents, so its cost when nothing happens is the
cost that matters. The rule: when nothing on screen changes, Tomo draws no
frames and wakes no threads, and every other piece of work scales with what a
person can see.

## Rules

- **No endless script loop.** A `requestAnimationFrame` loop that never
  stops keeps the WebKit display link, the web process, the GPU process,
  the app and the window server awake at the display rate (120 Hz on a
  ProMotion display). A loop is allowed only while something moves for a
  known short time, such as a text decode.
- **The compositor plays the motion.** An endless animation changes only
  `opacity` or `transform`, and only on an element that WebKit can put on a
  layer of its own: an HTML element or an outer `<svg>` element. An
  animation on a shape inside an SVG repaints the whole drawing on every
  frame. `StateMark` puts each moving part of a mark in an SVG layer of its
  own for this reason. The working twinkle of the default look is a loop
  of keyframes made once from `twinkle.ts`, so no script runs on a frame.
- **A hidden window asks for nothing.** A client poll runs through
  `everyWhileVisible`, which stops while the window is hidden and asks
  again the moment it shows.
- **The daemon polls at the rate of what is seen.** The app sends
  `client_visible` when its window hides or shows. While no subscribed
  client shows a window, the process poll runs every 15 s in place of 2 s,
  and no system stats are pushed. When a window shows again, the daemon
  polls and pushes at once. A client that never sends `client_visible`
  counts as shown, so a remote machine and a headless client keep their
  rates.
- **Measuring tools stay off.** The FPS meter in the bottom strip counts
  frames with a loop of its own, so it starts off. Click it to count.

## The bench

`scripts/bench/battery.sh` measures the cost. It starts an app bundle
against a scratch daemon in `/tmp/tomo-battery` and measures the CPU and the
energy score (`top`'s `POWER`) of the app, its WebKit processes and the
daemon in five scenarios of 45 s each, in one app run:

| Scenario | What runs |
|---|---|
| `idle` | three panes, three idle agents, no output |
| `agents` | two agents work and one needs you |
| `output` | as `agents`, and the shown pane prints a status line ten times a second, as an agent does |
| `output-hidden` | the same output in a pane that is not shown |
| `unfocused` | another app is in front, and the Tomo window still shows |

Build the bundle with its own identifier, so it shares no web storage with
an installed Tomo, and with its window on top, so that no other window
covers it while the bench runs (macOS throttles a covered window, which
hides the cost):

```bash
python3 -c "import json; c=json.load(open('app/src-tauri/tauri.conf.json')); w=dict(c['app']['windows'][0], alwaysOnTop=True); print(json.dumps({'identifier':'dev.tomo.bench','productName':'TomoBench','app':{'windows':[w]}}))" > /tmp/bench-conf.json
cargo build --release -p tomod -p tomo-cli
pnpm --dir app tauri build --bundles app --config /tmp/bench-conf.json
scripts/bench/battery.sh target/release/bundle/macos/TomoBench.app <label> herdr
```

The report is `target/bench/<label>-<look>.jsonl`, one line for each
process and scenario, and one `total` line for each scenario. The numbers
move with what else the machine does, so compare two builds run one after
the other on the same machine.

## Results

Measured on 2026-12-10 on a spare MacBook Pro (Apple silicon, macOS 27,
built-in Retina display), with the herdr look, two rounds of each
build, one after the other. The number is the share of one CPU core taken
by the app, its WebKit processes and the daemon together. The energy score
from `top` follows it within 1%.

| Scenario | Before | After |
|---|---|---|
| `idle` | 20.4%, 21.8% | 9.1%, 8.6% |
| `agents` | 49.9%, 50.1% | 16.9%, 17.6% |
| `output` | 49.9%, 50.0% | 16.3%, 17.2% |
| `output-hidden` | 47.0%, 48.9% | 18.6%, 18.5% |
| `unfocused` | 48.0%, 48.4% | 16.7%, 15.6% |

Before, the GPU process alone took 16% in `agents`: it painted the firefly
and beacon SVGs on every frame. After, it takes 1%. The rest of the cost
with agents at work is WebKit resolving the style of the animated layers
on every frame in the web process, which a compositor animation still
needs. With no animation in view, the web process wakes only for the
cursor blink.
