import { addonSummaries } from "./addons";
import { configIssueSchema, integrationStatusSchema, statusSchema } from "./schemas";
import { z } from "zod";
import { Minus, Plus, X } from "lucide-react";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { addMachine, allActions, applyZoom } from "./actions";
import { rpc, rpcParsed } from "./api";
import { openConfigFile, setConfig } from "./commands/settings";
import { Button, IconButton, Select, SkeletonRows } from "./components/ui";
import { INSIGHTS_EMPTY, MACHINES_EMPTY } from "./emptyStates";
import { track } from "./insights";
import { EmptyState, InlineError } from "./states";
import { machineTitle, STATE_TEXT } from "./MachineHead";
import { describeBinding } from "./keys";
import { bindingFromEvent, SETTINGS_SECTIONS, splitList, type SettingsSection } from "./settingsModel";
import { failToast, getState, setState, setUi, showStatus, toast, useStore } from "./store";
import { resolveTheme, TOKENS, useResolvedTheme, type Token } from "./theme";
import { openModsFolder, openThemesFolder } from "./commands/settings";
import { isOn, setModOn } from "./mods/state";
import type { Config, ConfigIssue, InsightsReport, IntegrationStatus, PredictiveEcho, ThemeFile } from "./types";

/** Settings reads and writes config.toml through the daemon; only zoom stays in UI state. */
export function Settings() {
  const [active, setActive] = useState<SettingsSection>("appearance");
  const config = useStore((s) => s.config);
  const open = (section: SettingsSection) => {
    track("settings.section", { section });
    setActive(section);
  };
  return (
    <div className="settings-page">
      <ConfigFile config={config} />
      <div className="settings">
        <nav className="settings-nav" aria-label="Settings sections">
          {SETTINGS_SECTIONS.map((s) => (
            <button key={s} className="settings-tab" aria-current={active === s ? "page" : undefined} onClick={() => open(s)}>
              {s}
            </button>
          ))}
        </nav>
        <div className="settings-body">
          {!config && <div className="faint">loading...</div>}
          {config && active === "appearance" && <AppearanceSection config={config} />}
          {config && active === "terminal" && <TerminalSection config={config} />}
          {config && active === "keyboard" && <KeyboardSection config={config} />}
          {config && active === "agents" && <AgentsSection config={config} />}
          {config && active === "notifications" && <NotificationsSection config={config} />}
          {active === "machines" && <MachinesSection />}
          {active === "mods" && <ModsSection />}
          {active === "insights" && <InsightsSection />}
          {active === "addons" && <AddonsSection />}
          {config && active === "integrations" && <IntegrationsSection config={config} />}
        </div>
      </div>
    </div>
  );
}

function ConfigFile({ config }: { config: Config | null }) {
  const [path, setPath] = useState<string | null>(null);
  const [issues, setIssues] = useState<ConfigIssue[]>([]);
  useEffect(() => {
    rpcParsed("status", statusSchema)
      .then((s) => setPath(`${s.data_dir}/config.toml`))
      .catch(() => setPath(null));
  }, []);
  useEffect(() => {
    rpcParsed("config_check", z.array(configIssueSchema))
      .then(setIssues)
      .catch(() => setIssues([]));
  }, [config]);
  return (
    <div className="settings-file">
      <span className="faint">configuration</span>
      <span className="mono settings-path" title={path ?? undefined}>
        {path ?? "config.toml"}
      </span>
      {issues.length > 0 && (
        <Button variant="link" onClick={() => setState({ dialog: { kind: "config-check" } })}>
          {issues.length} {issues.length === 1 ? "issue" : "issues"}
        </Button>
      )}
      <Button size="sm" onClick={openConfigFile}>
        open file
      </Button>
      <IconButton label="Close settings" onClick={() => setUi({ view: getState().ui.activeWorktreeId ? "worktree" : "home" })}>
        <X className="icon" />
      </IconButton>
    </div>
  );
}

function Row({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <>
      <label>{label}</label>
      <div className="settings-control">{children}</div>
      {note && <div className="settings-note">{note}</div>}
    </>
  );
}

function TextField({ label, value, placeholder, onCommit }: { label: string; value: string; placeholder?: string; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft !== value && onCommit(draft);
  return <input className="mono" aria-label={label} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />;
}

function Stepper({ label, value, min, max, unit = "", onChange }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (next: number) => void }) {
  return (
    <span className="stepper">
      <IconButton label={`Decrease ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <Minus className="icon" />
      </IconButton>
      <span className="value">
        {value}
        {unit}
      </span>
      <IconButton label={`Increase ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Plus className="icon" />
      </IconButton>
    </span>
  );
}

function ColorField({ token, value, overridden }: { token: Token; value: string; overridden: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (draft === value) return;
    const timer = window.setTimeout(() => setConfig(`theme.${token}`, draft), 300);
    return () => window.clearTimeout(timer);
  }, [draft]);
  return (
    <div className={`token${overridden ? " overridden" : ""}`}>
      <input type="color" aria-label={token} value={draft} onChange={(e) => setDraft(e.target.value)} />
      <span className="mono">{token}</span>
      {overridden && (
        <Button variant="link" onClick={() => setConfig(`theme.${token}`, null)}>
          reset
        </Button>
      )}
    </div>
  );
}

function ThemeCard({ theme, selected, focusable, onPick }: { theme: ThemeFile; selected: boolean; focusable: boolean; onPick: () => void }) {
  const { palette: p } = resolveTheme({ name: theme.name, light: theme.name, dark: theme.name, colors: {} }, theme.scheme === "dark", [theme]);
  return (
    <Button variant="ghost" role="radio" aria-checked={selected} className="theme-card" tabIndex={focusable ? 0 : -1} onClick={onPick} data-theme-name={theme.name} data-insight={`Theme ${theme.name}`}>
      <span className="theme-swatch" style={{ background: p.bg, color: p.fg, boxShadow: `inset 0 0 0 1px ${p.border}` }} aria-hidden>
        <span className="theme-swatch-chrome" style={{ background: p.surface }}>
          <i style={{ background: p.working }} />
          <i style={{ background: p.waiting }} />
        </span>
        <span className="theme-swatch-text">Aa</span>
        <span className="theme-swatch-accent" style={{ background: p.accent }} />
      </span>
      <span className="theme-card-label">
        {theme.label}
        {!theme.builtin && <span className="theme-card-own">yours</span>}
      </span>
    </Button>
  );
}

function ThemePicker({ label, themes, value, onPick }: { label: string; themes: ThemeFile[]; value: string; onPick: (name: string) => void }) {
  const pick = (name: string) => {
    track("theme.picked", { theme: name });
    onPick(name);
  };
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || themes.length === 0) return;
    e.preventDefault();
    const at = Math.max(0, themes.findIndex((t) => t.name === value));
    const next = themes[(at + step + themes.length) % themes.length];
    const group = e.currentTarget;
    pick(next.name);
    group.querySelector<HTMLElement>(`[data-theme-name="${next.name}"]`)?.focus();
  };
  return (
    <div className="theme-grid" role="radiogroup" aria-label={label} onKeyDown={move}>
      {themes.map((t, i) => (
        <ThemeCard key={t.name} theme={t} selected={t.name === value} focusable={i === Math.max(0, themes.findIndex((x) => x.name === value))} onPick={() => pick(t.name)} />
      ))}
    </div>
  );
}

function AppearanceSection({ config }: { config: Config }) {
  const theme = config.theme;
  const resolved = useResolvedTheme();
  const zoom = useStore((s) => s.ui.appearance.zoom);
  const themes = useStore((s) => s.themes);
  const system = theme.name === "system";
  const ofScheme = (scheme: string) => themes.filter((t) => t.scheme === scheme);
  return (
    <div className="settings-grid">
      <Row label="follow macOS" note="switches between the two themes with the macOS appearance">
        <label className="check">
          <input type="checkbox" checked={system} onChange={(e) => setConfig("theme.name", e.target.checked ? "system" : resolved.id)} /> a light and a dark theme
        </label>
      </Row>
      {system ? (
        <>
          <Row label="light theme">
            <ThemePicker label="Light theme" themes={ofScheme("light")} value={theme.light} onPick={(v) => setConfig("theme.light", v)} />
          </Row>
          <Row label="dark theme">
            <ThemePicker label="Dark theme" themes={ofScheme("dark")} value={theme.dark} onPick={(v) => setConfig("theme.dark", v)} />
          </Row>
        </>
      ) : (
        <Row label="theme">
          <ThemePicker label="Theme" themes={themes} value={theme.name} onPick={(v) => setConfig("theme.name", v)} />
        </Row>
      )}
      <Row label="your themes" note="a CSS file in the themes folder becomes a theme here as soon as you save it">
        <Button variant="link" onClick={openThemesFolder}>
          Open themes folder
        </Button>
      </Row>
      <Row label="colors" note="a color here overrides the theme, in [theme]">
        <div className="token-grid">
          {TOKENS.map((t) => (
            <ColorField key={t} token={t} value={resolved.palette[t]} overridden={t in theme.colors} />
          ))}
        </div>
      </Row>
      <Row label="zoom" note="⌘ + and ⌘ − zoom the window; ⌘ 0 resets. zoom is per window, not in config.toml">
        <span className="stepper">
          <IconButton label="Zoom out" onClick={() => applyZoom("out")}>
            <Minus className="icon" />
          </IconButton>
          <span className="value">{Math.round(zoom * 100)}%</span>
          <IconButton label="Zoom in" onClick={() => applyZoom("in")}>
            <Plus className="icon" />
          </IconButton>
          {zoom !== 1 && (
            <Button variant="link" onClick={() => applyZoom("reset")}>
              reset
            </Button>
          )}
        </span>
      </Row>
    </div>
  );
}

function TerminalSection({ config }: { config: Config }) {
  const whole = (key: string, label: string) => (text: string) => {
    const n = Number(text.trim());
    if (Number.isInteger(n) && n >= 0) setConfig(key, n);
    else toast({ level: "error", title: `${label} must be a whole number` });
  };
  return (
    <div className="settings-grid">
      <Row label="font family">
        <TextField label="Terminal font family" value={config.font_family} onCommit={(v) => setConfig("terminal.font_family", v.trim() || null)} />
      </Row>
      <Row label="font size">
        <Stepper label="terminal font size" value={config.font_size} min={6} max={72} unit="px" onChange={(v) => setConfig("terminal.font_size", v)} />
      </Row>
      <Row label="scrollback" note="lines kept per terminal">
        <TextField label="Scrollback lines" value={String(config.scrollback_lines)} onCommit={whole("scrollback_lines", "scrollback")} />
      </Row>
      <Row label="shell" note="new terminals use this shell">
        <TextField label="Shell" value={config.shell} onCommit={(v) => setConfig("shell", v.trim() || null)} />
      </Row>
      <Row label="predictive echo" note="a terminal on another machine shows typed keys, underlined, before the echo comes back. auto does this when the round trip is slower than 60 ms">
        <Select<PredictiveEcho>
          aria-label="Predictive echo"
          size="sm"
          value={config.predictive_echo}
          onValueChange={(v) => setConfig("terminal.predictive_echo", v)}
          options={[
            { value: "off", label: "off" },
            { value: "auto", label: "auto" },
            { value: "always", label: "always" },
          ]}
        />
      </Row>
    </div>
  );
}

function KeyboardSection({ config }: { config: Config }) {
  const labels = Object.fromEntries(allActions({ withUnoffered: true }).map((a) => [a.id, a.label]));
  return (
    <div className="settings-keys">
      <div className="settings-note">click a shortcut, then press the new keys. reset returns to the default.</div>
      {Object.entries(config.keybindings).map(([id, binding]) => (
        <KeyRow key={id} id={id} label={labels[id] ?? id} binding={binding} />
      ))}
    </div>
  );
}

function KeyRow({ id, label, binding }: { id: string; label: string; binding: string }) {
  const [recording, setRecording] = useState(false);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return setRecording(false);
    const next = bindingFromEvent(e.nativeEvent);
    if (!next) return;
    setRecording(false);
    if (next !== binding) setConfig(`keybindings.${id}`, next);
  };
  return (
    <div className="settings-key">
      <span className="name">{label}</span>
      <button className={`key-capture${recording ? " recording" : ""}`} aria-label={`Shortcut for ${label}`} onClick={() => setRecording(true)} onBlur={() => setRecording(false)} onKeyDown={onKeyDown}>
        {recording ? "press keys..." : describeBinding(binding)}
      </button>
      <Button variant="link" onClick={() => setConfig(`keybindings.${id}`, null)}>
        reset
      </Button>
    </div>
  );
}

function AgentsSection({ config }: { config: Config }) {
  const saveArgs = async (name: string, command: string, text: string) => {
    if (await setConfig(`agents.${name}.command`, command)) setConfig(`agents.${name}.args`, splitList(text, /\s+/));
  };
  return (
    <div className="settings-grid">
      {Object.entries(config.agents).map(([name, agent]) => (
        <Fragment key={name}>
          <Row label={name}>
            <div className="settings-pair">
              <TextField label={`${name} command`} value={agent.command} onCommit={(v) => (v.trim() ? setConfig(`agents.${name}.command`, v.trim()) : toast({ level: "error", title: "The command can not be empty" }))} />
              <TextField label={`${name} arguments`} value={agent.args.join(" ")} placeholder="arguments" onCommit={(v) => saveArgs(name, agent.command, v)} />
              <Button variant="link" onClick={() => setConfig(`agents.${name}`, null)}>
                reset
              </Button>
            </div>
          </Row>
        </Fragment>
      ))}
      <div className="settings-note">arguments are separated by spaces</div>
    </div>
  );
}

function NotificationsSection({ config }: { config: Config }) {
  const n = config.notifications;
  return (
    <div className="settings-stack">
      <label className="check">
        <input type="checkbox" checked={n.desktop} onChange={(e) => setConfig("notifications.desktop", e.target.checked)} /> desktop notifications while tomo is in the background
      </label>
      <label className="check">
        <input type="checkbox" checked={n.sounds} onChange={(e) => setConfig("notifications.sounds", e.target.checked)} /> sounds for human checkpoints
      </label>
    </div>
  );
}

const INSIGHT_DAYS = 7;

function InsightsSection() {
  const [report, setReport] = useState<InsightsReport | null>(null);
  useEffect(() => {
    const since_ms = Date.now() - INSIGHT_DAYS * 24 * 3600 * 1000;
    rpc<InsightsReport>("insights_report", { since_ms }).then(setReport).catch(failToast("Could not read insights"));
  }, []);
  if (!report) return <SkeletonRows count={6} label="loading insights" />;
  const total = report.counts.reduce((n, c) => n + c.count, 0);
  const top = report.counts.slice(0, 15);
  const most = Math.max(1, ...top.map((c) => c.count));
  return (
    <div className="settings-stack">
      <p className="settings-note">
        What was used in the last {INSIGHT_DAYS} days, by you, the CLI, or an agent, recorded on this Mac only. Tomo records named events such as a menu that opened or a command that ran, never a path, a branch, or what you type. Ask an agent, or run <code>tomo insights</code>.
      </p>
      {total === 0 ? (
        <EmptyState title={INSIGHTS_EMPTY.title} detail={INSIGHTS_EMPTY.detail} />
      ) : (
        <div className="insight-list">
          {top.map((c) => (
            <div key={c.name} className="insight-row">
              <span className="insight-kind">{Object.keys(c.by_source).join(" ")}</span>
              <span className="insight-name">{c.name}</span>
              <span className="insight-bar"><span style={{ width: `${(c.count / most) * 100}%` }} /></span>
              <span className="insight-count num">{c.count}</span>
            </div>
          ))}
        </div>
      )}
      {report.unused.length > 0 && (
        <>
          <p className="settings-note">Not used in {INSIGHT_DAYS} days ({report.unused.length}):</p>
          <p className="insight-unused mono">{report.unused.map((u) => u.replace(/^[a-z]+:/, "")).join("  ·  ")}</p>
        </>
      )}
    </div>
  );
}

const SLOT_WORDS: Record<string, string> = { status: "status strip", inspector: "inspector", view: "page" };

function MachinesSection() {
  const machines = useStore((s) => s.machines);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    setError(null);
    addMachine(name, target)
      .then(() => {
        setName("");
        setTarget("");
      })
      .catch((e: Error) => setError(e.message));
  };
  return (
    <div className="settings-stack">
      <p className="settings-note">
        Another machine that this Tomo reaches over SSH. Its spaces show in the sidebar under its name, and its terminals and agents run there. A key login must work first: run <code>ssh {target.trim() || "me@studio"}</code> once in a terminal.
      </p>
      <div className="mod-list">
        {machines.length === 0 && <EmptyState {...MACHINES_EMPTY} />}
        {machines.map((m) => (
          <div key={m.name} className="mod-list-row machine-row" title={machineTitle(m)}>
            <span className="mod-list-name">{m.name}</span>
            <span className="mod-list-where">{STATE_TEXT[m.state]}</span>
            <p className="mod-list-about">
              <span className="mono">{m.target}</span>
              {m.problem ? <span className="danger"> · {m.problem}</span> : m.version ? ` · Tomo ${m.version}` : ""}
            </p>
          </div>
        ))}
      </div>
      <div className="field-row">
        <input aria-label="Machine name" value={name} placeholder="studio" onChange={(e) => setName(e.target.value)} />
        <input aria-label="SSH target" className="mono" value={target} placeholder="me@studio.local" onChange={(e) => setTarget(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <Button disabled={!name.trim() || !target.trim()} onClick={add}>
          Add
        </Button>
      </div>
      {error && <InlineError>{error}</InlineError>}
    </div>
  );
}

function ModsSection() {
  const mods = useStore((s) => s.mods);
  const modsOn = useStore((s) => s.ui.modsOn);
  const metas = useStore((s) => s.modMeta);
  const own = mods.filter((m) => !m.builtin).length;
  return (
    <div className="settings-stack">
      <p className="settings-note">
        A mod is a small script that adds a status item, an inspector section, or a page. Tomo runs it apart from the window, and it can only show what you see. Yours come from the mods folder and reload when you save.
      </p>
      <div className="mod-list">
        {mods.map((m) => {
          const on = isOn(modsOn, m);
          const meta = metas[m.name];
          return (
            <label key={m.name} className="mod-list-row">
              <input type="checkbox" checked={on} onChange={(e) => setModOn(m.name, e.target.checked)} aria-label={`${m.label} on`} />
              <span className="mod-list-name">{m.label}</span>
              <span className="mod-list-where">{on && meta?.ok ? SLOT_WORDS[meta.value.slot] : m.builtin ? "example" : "yours"}</span>
              <p className="mod-list-about">{on && meta && !meta.ok ? <span className="danger">{meta.error}</span> : m.about || m.name}</p>
            </label>
          );
        })}
      </div>
      <div className="settings-actions">
        <Button variant="link" onClick={openModsFolder}>
          Open mods folder
        </Button>
        <span className="settings-note">{own === 0 ? "No mods of your own yet. Copy hello.js to start one." : `${own} of your own.`}</span>
      </div>
    </div>
  );
}

function AddonsSection() {
  const addons = addonSummaries();
  return (
    <div className="settings-stack">
      <p className="settings-note">Tomo's own views are core. Everything below is an addon, and each one fills the slots core leaves open.</p>
      <div className="addon-list">
        {addons.map((a) => (
          <div key={a.id} className="addon-row">
            <span className="addon-name">{a.label}</span>
            <span className="addon-slots num">{a.slots} slots</span>
            <p className="addon-desc">{a.description}</p>
          </div>
        ))}
      </div>
      {addons.length === 0 ? (
        <p className="settings-note">No addons yet. docs/addons.md shows how to write one.</p>
      ) : (
        <p className="settings-note">{addons.length} addons loaded.</p>
      )}
    </div>
  );
}

function IntegrationsSection({ config }: { config: Config }) {
  return (
    <div className="settings-stack">
      <div className="settings-grid">
        <Row label="editor" note="{path} is replaced with the file or folder">
          <TextField label="Editor command" value={config.editor_command.join(" ")} onCommit={(v) => setConfig("editor_command", splitList(v, /\s+/))} />
        </Row>
      </div>
      <IntegrationStatusList />
    </div>
  );
}

/** Agent hook status with an install button. Also used by the integration status dialog. */
export function IntegrationStatusList() {
  const [items, setItems] = useState<IntegrationStatus[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () =>
    rpcParsed("integrations_status", z.array(integrationStatusSchema))
      .then(setItems)
      .catch((e) => {
        failToast("Integration status failed")(e);
        setItems([]);
      });
  useEffect(() => {
    load();
  }, []);
  const install = async () => {
    setBusy(true);
    try {
      await rpc("integrations_install");
      showStatus("Hooks installed");
      await load();
    } catch (e) {
      failToast("Hook install failed")(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="dialog-list">
        {items === null && <div className="faint">checking...</div>}
        {items?.map((i) => (
          <div key={i.kind} className="dialog-row" title={i.binary ?? "binary not found"}>
            <span className={`state state-${i.level}`} />
            <span className="name">{i.kind}</span>
            <span className="detail">
              {i.level.replace("_", " ")}
              {i.reason ? ` · ${i.reason}` : ""}
              {i.lifecycle ? "" : " · no lifecycle"}
              {i.resume ? "" : " · no resume"}
            </span>
          </div>
        ))}
      </div>
      <div>
        <Button size="sm" disabled={busy} onClick={install}>
          {busy ? "installing..." : "install hooks"}
        </Button>
      </div>
    </>
  );
}
