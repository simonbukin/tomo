import { parseNode, type ModInput, type ModNode } from "./tree";

export type Slot = "status" | "inspector" | "view";

export interface ModMeta {
  slot: Slot;
  title: string;
  refreshMs: number | null;
  counts: boolean;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

export const CALL_LIMIT_MS = 250;
/** The first call also starts the worker and imports the mod, which takes longer when every mod starts at once. */
const FIRST_CALL_LIMIT_MS = 2000;
const SLOTS: readonly Slot[] = ["status", "inspector", "view"];

/** The worker around a mod: it imports the mod from a blob URL and answers one call at a time. */
const HOST = `
let mod = null, loadError = null;
const loaded = import(self.name).then((m) => { mod = m.default ?? null; if (!mod) loadError = "the module has no default export"; }, (e) => { loadError = String(e && e.message || e); });
self.onmessage = async ({ data }) => {
  await loaded;
  const reply = (body) => self.postMessage({ id: data.id, ...body });
  if (loadError) return reply({ ok: false, error: loadError });
  try {
    if (data.kind === "meta") return reply({ ok: true, value: { slot: mod.slot, title: mod.title, refreshMs: mod.refreshMs, counts: typeof mod.count === "function" } });
    if (data.kind === "action") { if (typeof mod.on === "function") await mod.on(data.action, data.input); return reply({ ok: true, value: null }); }
    if (data.kind === "count") return reply({ ok: true, value: Number(await mod.count(data.input)) || 0 });
    if (typeof mod.render !== "function") return reply({ ok: false, error: "the module has no render(tomo)" });
    reply({ ok: true, value: await mod.render(data.input) });
  } catch (e) {
    reply({ ok: false, error: String(e && e.message || e) });
  }
};`;

export function parseMeta(value: unknown, name: string): ModMeta {
  const o = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const slot = SLOTS.includes(o.slot as Slot) ? (o.slot as Slot) : "status";
  const title = typeof o.title === "string" && o.title.trim() ? o.title.trim().slice(0, 40) : name.replace(/-/g, " ");
  const refreshMs = typeof o.refreshMs === "number" && Number.isFinite(o.refreshMs) ? Math.max(1000, o.refreshMs) : null;
  return { slot, title, refreshMs, counts: o.counts === true };
}

type Life = { worker: Worker } | { stopped: string; at: number };

interface Running {
  source: string;
  life: Life;
  urls: string[];
  next: number;
  waiting: Map<number, (reply: Reply<unknown>) => void>;
}

const running = new Map<string, Running>();

/** A stopped mod starts again after this, so one slow moment, such as a busy app start, does not end it for good. */
export const RETRY_MS = 30_000;

function start(name: string, source: string): Running {
  const modUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  const hostUrl = URL.createObjectURL(new Blob([HOST], { type: "text/javascript" }));
  const worker = new Worker(hostUrl, { type: "module", name: modUrl });
  const r: Running = { source, life: { worker }, urls: [modUrl, hostUrl], next: 1, waiting: new Map() };
  worker.onmessage = ({ data }) => {
    const done = r.waiting.get(data.id);
    r.waiting.delete(data.id);
    done?.(data.ok ? { ok: true, value: data.value } : { ok: false, error: String(data.error) });
  };
  worker.onerror = (e) => stop(r, e.message || "the mod failed to start");
  running.set(name, r);
  return r;
}

function stop(r: Running, why: string): void {
  if ("worker" in r.life) r.life.worker.terminate();
  r.life = { stopped: why, at: Date.now() };
  r.urls.forEach((u) => URL.revokeObjectURL(u));
  r.waiting.forEach((done) => done({ ok: false, error: why }));
  r.waiting.clear();
}

/** The worker for this source: a changed source starts a fresh one, which also clears the mod's own state. */
function worker(name: string, source: string): Running {
  const r = running.get(name);
  if (r && r.source === source && !("stopped" in r.life && Date.now() - r.life.at >= RETRY_MS)) return r;
  if (r) stop(r, "replaced");
  return start(name, source);
}

function call<T>(name: string, source: string, message: Record<string, unknown>, limitMs = CALL_LIMIT_MS): Promise<Reply<T>> {
  const r = worker(name, source);
  if ("stopped" in r.life) return Promise.resolve({ ok: false, error: r.life.stopped });
  const live = r.life.worker;
  const id = r.next++;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => stop(r, `took longer than ${limitMs} ms, so Tomo stopped it and tries again in ${RETRY_MS / 1000} s`), limitMs);
    r.waiting.set(id, (reply) => {
      window.clearTimeout(timer);
      resolve(reply as Reply<T>);
    });
    live.postMessage({ id, ...message });
  });
}

export async function loadMeta(name: string, source: string): Promise<Reply<ModMeta>> {
  const reply = await call<unknown>(name, source, { kind: "meta" }, FIRST_CALL_LIMIT_MS);
  return reply.ok ? { ok: true, value: parseMeta(reply.value, name) } : reply;
}

export async function render(name: string, source: string, input: ModInput): Promise<Reply<ModNode>> {
  const reply = await call<unknown>(name, source, { kind: "render", input });
  if (!reply.ok) return reply;
  const node = parseNode(reply.value);
  return node ? { ok: true, value: node } : { ok: false, error: "render(tomo) returned no node Tomo knows" };
}

export const count = (name: string, source: string, input: ModInput): Promise<Reply<number>> => call<number>(name, source, { kind: "count", input });

export const act = (name: string, source: string, action: string, input: ModInput): Promise<Reply<null>> => call<null>(name, source, { kind: "action", action, input });

export function keepOnly(names: readonly string[]): void {
  [...running.entries()].filter(([name]) => !names.includes(name)).forEach(([name, r]) => {
    stop(r, "off");
    running.delete(name);
  });
}
