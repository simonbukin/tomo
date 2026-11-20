import { configIssueSchema, insightEventSchema, insightsReportSchema, integrationStatusSchema, statusSchema } from "./schemas";
import { featureLabel, featureUsage } from "./insightsUsage";
import { z, type ZodType } from "zod";
import { Bell, ChartNoAxesColumn, Check, FileText, Keyboard, Minus, Monitor, Palette, Plug, Plus } from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { addMachine, allActions, applyZoom } from "./actions";
import { rpc, rpcParsed } from "./api";
import { openConfigFile, openThemesFolder, setConfig } from "./commands/settings";
import { Button, CopyPrompt, IconButton, Switch } from "./components/ui";
import { useGlide } from "./glide";
import { track } from "./insights";
import { describeBinding } from "./keys";
import {
  AGENT_ORDER,
  agentName,
  bindingFromEvent,
  clashOf,
  configPrompt,
  configRows,
  hookState,
  hooksPrompt,
  keysPrompt,
  machinePrompt,
  machineState,
  SECTION_LABEL,
  SETTINGS_SECTIONS,
  shortcutRows,
  splitList,
  swapWrites,
  tildePath,
  type SettingsSection,
} from "./settingsModel";
import { InlineError } from "./states";
import { failToast, getState, setState, showStatus, useStore } from "./store";
import { resolveTheme, useResolvedTheme, type Look } from "./theme";
import type { Config, ConfigIssue, IntegrationStatus, ThemeFile } from "./types";

const SECTION_ICON: Record<SettingsSection, typeof Palette> = {
  appearance: Palette,
  notifications: Bell,
  keyboard: Keyboard,
  machines: Monitor,
  integrations: Plug,
  insights: ChartNoAxesColumn,
  config: FileText,
};

type Loaded<T> = T | "loading" | "failed";

function useDaemon<T>(method: string, schema: ZodType<T>, params: unknown, deps: readonly unknown[]): Loaded<T> {
  const [value, setValue] = useState<Loaded<T>>("loading");
  useEffect(() => {
    let live = true;
    rpcParsed(method, schema, params)
      .then((v) => live && setValue(v))
      .catch(() => live && setValue("failed"));
    return () => {
      live = false;
    };
  }, deps);
  return value;
}

const loadedOr = <T,>(v: Loaded<T>, fallback: T): T => (v === "loading" || v === "failed" ? fallback : v);

function useConfigPath(): string | null {
  const status = useDaemon("status", statusSchema, undefined, []);
  return typeof status === "object" ? tildePath(`${status.data_dir}/config.toml`, status.home) : null;
}

function useConfigIssues(config: Config | null): ConfigIssue[] {
  return loadedOr(useDaemon("config_check", z.array(configIssueSchema), undefined, [config]), []);
}

/** Settings opens in the main area. Every change goes to config.toml at once; only zoom stays in UI state. */
export function Settings() {
  const [active, setActive] = useState<SettingsSection>(() => getState().settingsAt ?? "appearance");
  const asked = useStore((s) => s.settingsAt);
  useEffect(() => {
    if (!asked) return;
    setActive(asked);
    setState({ settingsAt: undefined });
  }, [asked]);
  const config = useStore((s) => s.config);
  const path = useConfigPath();
  const issues = useConfigIssues(config);
  const glide = useGlide<HTMLElement>('[aria-current="page"]');
  const open = (section: SettingsSection) => {
    track("settings.section", { section });
    setActive(section);
  };
  return (
    <div className="settings-page">
      <aside className="settings-side">
        <nav ref={glide} className="settings-nav" aria-label="Settings sections">
          <span className="glide" aria-hidden />
          {SETTINGS_SECTIONS.map((s) => {
            const Icon = SECTION_ICON[s];
            return (
              <button key={s} type="button" className="settings-tab" aria-current={active === s ? "page" : undefined} onClick={() => open(s)}>
                <Icon className="icon" aria-hidden />
                <span>{SECTION_LABEL[s]}</span>
                {s === "config" && issues.length > 0 && <span className="settings-tab-badge" aria-label={issueCount(issues.length)}>{issues.length}</span>}
              </button>
            );
          })}
        </nav>
      </aside>
      <section className="settings-main" aria-label={SECTION_LABEL[active]}>
        <header className="settings-head">
          <h2 className="settings-title">{SECTION_LABEL[active]}</h2>
          <span className="settings-path mono" title={path ?? undefined}>
            {path ?? "config.toml"}
          </span>
        </header>
        <div className="settings-body" key={active}>
          {!config && <div className="settings-note">Reading config.toml</div>}
          {config && active === "appearance" && <AppearanceSection config={config} />}
          {config && active === "notifications" && <NotificationsSection config={config} />}
          {config && active === "keyboard" && <KeyboardSection config={config} />}
          {active === "machines" && <MachinesSection />}
          {config && active === "integrations" && <IntegrationsSection config={config} />}
          {active === "insights" && <InsightsSection />}
          {config && active === "config" && <ConfigSection config={config} issues={issues} path={path ?? "~/.config/tomo/config.toml"} />}
        </div>
      </section>
    </div>
  );
}

const issueCount = (n: number) => `${n} ${n === 1 ? "issue" : "issues"}`;

function Row({ label, note, children, className }: { label: ReactNode; note?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={`set-row${className ? ` ${className}` : ""}`}>
      <div className="set-row-text">
        <span className="set-row-label">{label}</span>
        {note && <span className="set-row-note">{note}</span>}
      </div>
      {children && <div className="set-row-control">{children}</div>}
    </div>
  );
}

function SwitchRow({ label, note, checked, onChange }: { label: string; note: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <Row label={label} note={note}>
      <Switch aria-label={label} checked={checked} onCheckedChange={onChange} />
    </Row>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="set-group">
      <h3 className="set-group-title">{title}</h3>
      {children}
    </section>
  );
}

const LOOK_CHOICES: readonly { look: Look; name: string; about: string }[] = [
  { look: "herdr", name: "Herdr", about: "two grounds, pills, tinted selection" },
  { look: "slab", name: "Slab", about: "one ground, square, inverted selection" },
];

function LookCard({ look, name, about, selected, onPick }: { look: Look; name: string; about: string; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={selected} className="look-card" data-look-card={look} onClick={onPick}>
      <span className="look-preview" aria-hidden>
        <span className="look-preview-side">
          <i />
          <i />
          <i />
        </span>
        <span className="look-preview-pane" />
      </span>
      <span className="look-card-name">
        <span>{name}</span>
        <span className="look-card-about">{about}</span>
        {selected && <Check className="icon look-card-check" aria-hidden />}
      </span>
    </button>
  );
}

function ThemeCard({ theme, selected, mine, onPick }: { theme: ThemeFile; selected: boolean; mine: boolean; onPick: () => void }) {
  const { palette: p } = resolveTheme({ name: theme.name, light: theme.name, dark: theme.name, colors: {}, look: null }, theme.scheme === "dark", [theme]);
  return (
    <button type="button" role="radio" aria-checked={selected} className="theme-card" data-theme-name={theme.name} onClick={onPick} data-insight={`Theme ${theme.name}`}>
      <span className="theme-preview" style={{ background: p.surface }} aria-hidden>
        <span className="theme-preview-side" style={{ background: p.bg }} />
        <span className="theme-preview-lines">
          <i style={{ background: p.accent, width: "80%" }} />
          <i style={{ background: p.border_strong, width: "55%" }} />
          <i style={{ background: p.border_strong, width: "70%" }} />
          <i style={{ background: p.success, width: "40%" }} />
        </span>
      </span>
      <span className="theme-card-name">
        <span>{theme.label}</span>
        {mine && <span className="theme-card-own">yours</span>}
        {selected && <Check className="icon theme-card-check" aria-hidden />}
      </span>
    </button>
  );
}

function ThemeRow({ label, themes, value, onPick, extra }: { label: string; themes: ThemeFile[]; value: string; onPick: (name: string) => void; extra?: ReactNode }) {
  const pick = (name: string) => {
    track("theme.picked", { theme: name });
    onPick(name);
  };
  const move = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || themes.length === 0) return;
    e.preventDefault();
    const at = Math.max(0, themes.findIndex((t) => t.name === value));
    const next = themes[(at + step + themes.length) % themes.length];
    pick(next.name);
    e.currentTarget.querySelector<HTMLElement>(`[data-theme-name="${next.name}"]`)?.focus();
  };
  return (
    <>
      <span className="theme-row-label">{label}</span>
      <div className="theme-row" role="radiogroup" aria-label={`${label} theme`} onKeyDown={move}>
        {themes.map((t) => (
          <ThemeCard key={t.name} theme={t} selected={t.name === value} mine={!t.builtin} onPick={() => pick(t.name)} />
        ))}
        {extra}
      </div>
    </>
  );
}

function AppearanceSection({ config }: { config: Config }) {
  const theme = config.theme;
  const resolved = useResolvedTheme();
  const zoom = useStore((s) => s.ui.appearance.zoom);
  const themes = useStore((s) => s.themes);
  const follow = theme.name === "system";
  const ofScheme = (scheme: string) => themes.filter((t) => t.scheme === scheme);
  const pickIn = (key: "dark" | "light") => (name: string) => setConfig(follow ? `theme.${key}` : "theme.name", name);
  const accentSet = typeof theme.colors?.accent === "string";
  const folder = (
    <button type="button" className="theme-card theme-folder" onClick={openThemesFolder}>
      <Plus className="icon" aria-hidden />
      Open themes folder
    </button>
  );
  return (
    <>
      <Group title="Look: shape, spacing and layout">
        <div className="look-cards" role="radiogroup" aria-label="Look">
          {LOOK_CHOICES.map((c) => (
            <LookCard key={c.look} {...c} selected={resolved.look === c.look} onPick={() => setConfig("theme.look", c.look)} />
          ))}
        </div>
        <p className="settings-note">Any look works with any theme. A theme can still suggest one with look: in its header; the choice here wins.</p>
      </Group>
      <Group title="Theme: colours and fonts">
        <SwitchRow label="Follow macOS" note="Use the light theme by day and the dark theme by night." checked={follow} onChange={(on) => setConfig("theme.name", on ? "system" : resolved.id)} />
        <div className="theme-rows">
          <ThemeRow label="Dark" themes={ofScheme("dark")} value={follow ? theme.dark : theme.name} onPick={pickIn("dark")} />
          <ThemeRow label="Light" themes={ofScheme("light")} value={follow ? theme.light : theme.name} onPick={pickIn("light")} extra={folder} />
        </div>
      </Group>
      <Group title="Colours and size">
        <Row label="Accent" note="Overrides the theme's accent. Reset brings the theme's back.">
          <AccentField value={resolved.palette.accent} />
          {accentSet && (
            <Button variant="link" onClick={() => setConfig("theme.accent", null)}>
              Reset
            </Button>
          )}
        </Row>
        <Row label="Zoom" note="The whole window, text and terminal together.">
          <span className="stepper">
            <IconButton label="Zoom out" onClick={() => applyZoom("out")}>
              <Minus className="icon" />
            </IconButton>
            <Button variant="ghost" className="value mono" aria-label="Reset zoom" onClick={() => applyZoom("reset")}>
              {Math.round(zoom * 100)}%
            </Button>
            <IconButton label="Zoom in" onClick={() => applyZoom("in")}>
              <Plus className="icon" />
            </IconButton>
          </span>
        </Row>
      </Group>
    </>
  );
}

function AccentField({ value }: { value: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (draft === value) return;
    const timer = window.setTimeout(() => setConfig("theme.accent", draft), 300);
    return () => window.clearTimeout(timer);
  }, [draft]);
  return (
    <label className="accent-field">
      <input type="color" aria-label="Accent" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <span className="mono">{draft}</span>
    </label>
  );
}

function NotificationsSection({ config }: { config: Config }) {
  const n = config.notifications;
  return (
    <Group title="Where news reaches you">
      <SwitchRow label="Desktop notifications" note="When the window is in the background: review requests, questions, crashes." checked={n.desktop} onChange={(v) => setConfig("notifications.desktop", v)} />
      <SwitchRow label="Chime" note="For review requests only." checked={n.sounds} onChange={(v) => setConfig("notifications.sounds", v)} />
      <SwitchRow label="Dock badge" note="Counts the Inbox." checked={n.dock_badge} onChange={(v) => setConfig("notifications.dock_badge", v)} />
      <p className="settings-note">Which news goes where is the matrix on the Feedback board.</p>
    </Group>
  );
}

function KeyboardSection({ config }: { config: Config }) {
  const [query, setQuery] = useState("");
  const labels = useMemo(() => Object.fromEntries(allActions({ withUnoffered: true }).map((a) => [a.id, a.label.replace(/\.{3}$|…$/, "")])), []);
  const rows = shortcutRows(config.keybindings, labels, query);
  const assign = (id: string, binding: string) => {
    const other = clashOf(config.keybindings, id, binding);
    const write = () => swapWrites(config.keybindings, id, binding).reduce<Promise<boolean>>((done, w) => done.then((ok) => ok && setConfig(w.key, w.value)), Promise.resolve(true));
    if (!other) return void write();
    const keys = describeBinding(binding);
    setState({
      dialog: {
        kind: "confirm",
        title: `Give ${keys} to ${labels[id] ?? id}?`,
        body: `${keys} runs ${labels[other] ?? other} now. ${labels[other] ?? other} gets ${describeBinding(config.keybindings[id])} instead.`,
        confirmLabel: "Swap",
        onConfirm: () => void write(),
      },
    });
  };
  return (
    <Group title="Shortcuts">
      <input className="settings-search" type="search" aria-label="Search shortcuts" placeholder="Search shortcuts" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="key-rows">
        {rows.map((r) => (
          <KeyRow key={r.id} label={r.label} binding={r.binding} onBind={(b) => b !== r.binding && assign(r.id, b)} />
        ))}
        {rows.length === 0 && <p className="settings-note">No shortcut matches.</p>}
      </div>
      <p className="settings-note">Click a shortcut, press the new keys. A clash names the other command and asks before it swaps.</p>
      <CopyPrompt prompt={keysPrompt} />
    </Group>
  );
}

function KeyRow({ label, binding, onBind }: { label: string; binding: string; onBind: (binding: string) => void }) {
  const [recording, setRecording] = useState(false);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return setRecording(false);
    const next = bindingFromEvent(e.nativeEvent);
    if (!next) return;
    setRecording(false);
    onBind(next);
  };
  return (
    <div className="set-row key-row">
      <span className="set-row-label">{label}</span>
      <button type="button" className={`key-cap${recording ? " recording" : ""}`} aria-label={`Shortcut for ${label}`} onClick={() => setRecording(true)} onBlur={() => setRecording(false)} onKeyDown={onKeyDown}>
        {recording ? "press keys…" : describeBinding(binding)}
      </button>
    </div>
  );
}

function MachinesSection() {
  const machines = useStore((s) => s.machines);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = name.trim() !== "" && target.trim() !== "" && !busy;
  const add = () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    addMachine(name, target)
      .then(() => {
        showStatus(`Added ${name.trim()}`);
        setName("");
        setTarget("");
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <Group title="Machines this Tomo reaches">
      <div className="machine-rows">
        <MachineRow name="This Mac" target="local" state={{ text: "here", tone: "quiet", dot: "ok" }} />
        {machines.map((m) => (
          <MachineRow key={m.name} name={m.name} target={m.target} state={machineState(m)} title={m.problem ?? undefined} />
        ))}
      </div>
      <div className="machine-add">
        <input aria-label="Machine name" value={name} placeholder="name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <input aria-label="SSH target" className="mono" value={target} placeholder="me@studio.local" onChange={(e) => setTarget(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <Button disabled={!ready} onClick={add}>
          Add
        </Button>
      </div>
      {error && <InlineError>{error}</InlineError>}
      <CopyPrompt prompt={machinePrompt(target)} />
    </Group>
  );
}

function MachineRow({ name, target, state, title }: { name: string; target: string; state: ReturnType<typeof machineState>; title?: string }) {
  return (
    <div className="set-row machine-row" title={title}>
      <span className="machine-dot" data-tone={state.dot} aria-hidden />
      <div className="set-row-text">
        <span className="set-row-label">{name}</span>
        <span className="set-row-note mono">{target}</span>
      </div>
      <span className="machine-state" data-tone={state.tone}>
        {state.text}
      </span>
    </div>
  );
}

function IntegrationsSection({ config }: { config: Config }) {
  return (
    <Group title="Editor and agent hooks">
      <Row label="Editor" note={'Opens files and "Open in" from Tomo.'}>
        <EditorField value={config.editor_command} />
      </Row>
      <AgentHooks />
    </Group>
  );
}

/** One row per agent: its hooks installed, or not with an Install button, then the prompt that installs the rest. */
export function AgentHooks() {
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const status = useDaemon("integrations_status", z.array(integrationStatusSchema), undefined, [nonce]);
  const list = loadedOr(status, [] as IntegrationStatus[]);
  const prompt = hooksPrompt(list);
  const install = () => {
    setBusy(true);
    rpc("integrations_install")
      .then(() => showStatus("Hooks installed"))
      .catch(failToast("Hooks not installed"))
      .finally(() => {
        setBusy(false);
        setNonce((n) => n + 1);
      });
  };
  return (
    <>
      {status === "failed" && <InlineError>Tomo could not read the hook status.</InlineError>}
      {AGENT_ORDER.flatMap((kind) => list.filter((i) => i.kind === kind)).map((i) => {
        const state = hookState(i);
        return (
          <Row key={i.kind} label={`${agentName(i.kind)} hooks`} className="hook-state-row">
            <span className="hook-state" data-state={state.replace(" ", "-")} title={i.reason ?? i.binary ?? undefined}>
              {state}
            </span>
            {state === "not installed" && (
              <Button size="sm" disabled={busy} onClick={install}>
                Install
              </Button>
            )}
          </Row>
        );
      })}
      <p className="settings-note">
        Hooks are how Tomo knows an agent is working, waiting or done.{" "}
        <Button variant="link" onClick={() => setState({ dialog: { kind: "hook-log" } })}>
          Hook log
        </Button>
      </p>
      {prompt && <CopyPrompt prompt={prompt} />}
    </>
  );
}

function EditorField({ value }: { value: string[] }) {
  const text = value.join(" ");
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text]);
  const commit = () => draft.trim() !== text && setConfig("editor_command", splitList(draft, /\s+/));
  return <input className="mono editor-field" aria-label="Editor command" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />;
}

const WEEK_MS = 7 * 24 * 3600 * 1000;

const SHOWN_FEATURES = 14;
const SHOWN_UNUSED = 8;

/** Feature usage of the last seven days, from the local insights: the features used most, then the commands never run. */
function InsightsSection() {
  const [since] = useState(() => Date.now() - WEEK_MS);
  const events = useDaemon("insights_events", z.array(insightEventSchema), { since_ms: since, name: null, limit: 10_000 }, [since]);
  const report = useDaemon("insights_report", insightsReportSchema, { since_ms: since }, [since]);
  if (events === "loading") return <p className="settings-note">Reading the last seven days</p>;
  if (events === "failed") return <InlineError>Tomo could not read the feature use of the last seven days.</InlineError>;
  const label = (key: string) => featureLabel(key, commandLabel);
  const uses = featureUsage(events);
  const most = Math.max(1, ...uses.map((u) => u.count));
  const unused = report === "loading" || report === "failed" ? [] : report.unused.filter((k) => k.startsWith("command:")).map(label);
  return (
    <Group title="Features used in the last seven days">
      {uses.length === 0 && <p className="settings-note">Nothing recorded this week.</p>}
      <div className="usage-bars">
        {uses.slice(0, SHOWN_FEATURES).map((u) => (
          <div key={u.key} className="usage-bar">
            <span className="usage-name">{label(u.key)}</span>
            <span className="usage-track" aria-hidden>
              <span style={{ width: `${(u.count / most) * 100}%` }} />
            </span>
            <span className="usage-value mono">{u.count}</span>
            <span className="usage-who">{u.byAgents > 0 ? `${u.byAgents} by agents` : ""}</span>
          </div>
        ))}
      </div>
      {uses.length > SHOWN_FEATURES && <p className="settings-note">{uses.length - SHOWN_FEATURES} more. Run tomo insights for all of them.</p>}
      {unused.length > 0 && (
        <p className="settings-note">
          Never run this week: {unused.slice(0, SHOWN_UNUSED).join(", ")}
          {unused.length > SHOWN_UNUSED ? `, and ${unused.length - SHOWN_UNUSED} more` : ""}.
        </p>
      )}
      <p className="settings-note">Recorded on this Mac only.</p>
    </Group>
  );
}

const commandLabel = (id: string): string | undefined => allActions({ withUnoffered: true }).find((a) => a.id === id)?.label.replace(/\.{3}$|…$/, "");

function ConfigSection({ config, issues, path }: { config: Config; issues: ConfigIssue[]; path: string }) {
  const [request, setRequest] = useState("");
  const rows = configRows(config, issues);
  return (
    <Group title="Everything else: config.toml, changed by an agent">
      <div className="config-split">
        <div className="config-list mono" role="table" aria-label="config.toml">
          {rows.map((r) => (
            <div key={r.key} role="row" className="config-line" data-problem={r.problem ? "" : undefined}>
              <span role="cell" className="config-key">
                {r.key}
              </span>
              <span role="cell" className="config-value">
                {r.problem ?? r.value}
              </span>
            </div>
          ))}
        </div>
        <div className="config-ask">
          <p className="settings-note">Terminal, agents, addons, sleep, editor: set once, rarely touched, and easier to say than to find. They are shown here read-only, so you can see what is set, and changed by asking.</p>
          <div className="ask-field">
            <input className="ask-input" aria-label="What to change" value={request} placeholder="let idle agents sleep after 2 hours" onChange={(e) => setRequest(e.target.value)} />
            <CopyRequest text={request.trim() ? configPrompt(request, path) : null} />
          </div>
          <p className="settings-note">Type what you want; Copy prompt wraps it with the file's path and where the config docs are, ready to paste into any agent. The change shows here as soon as the file saves; a bad value lands in the issues count, not in a broken app.</p>
          <div className="config-actions">
            <Button onClick={openConfigFile}>Open file</Button>
            {issues.length > 0 && (
              <Button className="issue-count" onClick={() => setState({ dialog: { kind: "config-check" } })}>
                {issueCount(issues.length)}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Group>
  );
}

function CopyRequest({ text }: { text: string | null }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = () => text && navigator.clipboard.writeText(text).then(() => setCopied(true), failToast("Prompt not copied"));
  return (
    <Button variant="default" size="sm" disabled={!text} title={text ?? undefined} onClick={copy}>
      {copied ? "Copied" : "Copy prompt"}
    </Button>
  );
}
