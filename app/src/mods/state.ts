import { useEffect, useState } from "react";
import { builtins } from "../addons";
import { rpc } from "../api";
import { failQuietly, getState, setState, setUi, useStore, type State } from "../store";
import { dropGoneMods } from "../uiState";
import { modInspectorSections, modViews } from "./entries";
import type { ModFile } from "../types";
import { keepOnly, loadMeta, render, type ModMeta, type Reply } from "./runtime";
import { modInput, type ModNode } from "./tree";

export const isOn = (modsOn: Readonly<Record<string, boolean>> | undefined, mod: Pick<ModFile, "name" | "builtin">): boolean => modsOn?.[mod.name] ?? !mod.builtin;

export const enabledMods = (s: State): ModFile[] => s.mods.filter((m) => isOn(s.ui.modsOn, m));

export function setModOn(name: string, on: boolean): void {
  const s = getState();
  setState({ ui: { ...s.ui, modsOn: { ...s.ui.modsOn, [name]: on } } });
  rpc("ui_state_set", { state: getState().ui }).catch(failQuietly("ui_state_set"));
  void syncMods();
}

export function fetchMods(): void {
  rpc<ModFile[]>("mod_list")
    .then((mods) => {
      setState({ mods });
      void syncMods();
    })
    .catch(failQuietly("mod_list"));
}

/** Loads the slot and title of every mod that is on, and stops the workers of the rest. */
export async function syncMods(): Promise<void> {
  const on = enabledMods(getState());
  keepOnly(on.map((m) => m.name));
  const metas = await Promise.all(on.map(async (m) => [m.name, await loadMeta(m.name, m.source)] as const));
  setState({ modMeta: Object.fromEntries(metas) });
  const gone = dropGoneMods(getState().ui, modViews(getState()).map((v) => v.id), modInspectorSections(getState()).map((s) => s.id));
  if (Object.keys(gone).length > 0) setUi(gone);
}

export const metaOf = (s: State, name: string): ModMeta | null => {
  const reply = s.modMeta[name];
  return reply?.ok ? reply.value : null;
};

const scheme = (): "dark" | "light" => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

/** The parts of the store that a mod can read. A change to any of them renders the mod again. */
const inputs = (s: State) => [s.worktrees, s.agents, s.attention, s.repos, s.ui.view, s.ui.activeWorktreeId, ...builtins.map((a) => a.modWorktree?.watch(s))];

const RENDER_SETTLE_MS = 120;

/** The latest tree of a mod, rendered again when what it reads changes and on its own timer. */
export function useModRender(mod: ModFile, refreshMs: number | null, worktreeId: string | null = null): { reply: Reply<ModNode> | null; refresh: () => void } {
  const watched = useStore(inputs);
  const [tick, setTick] = useState(0);
  const [reply, setReply] = useState<Reply<ModNode> | null>(null);
  const first = reply === null;
  useEffect(() => {
    if (!refreshMs) return;
    const timer = window.setInterval(() => setTick((t) => t + 1), refreshMs);
    return () => window.clearInterval(timer);
  }, [refreshMs]);
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      void render(mod.name, mod.source, modInput(getState(), scheme(), Date.now(), worktreeId)).then((r) => live && setReply(r));
    }, first ? 0 : RENDER_SETTLE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [mod.name, mod.source, worktreeId, watched, tick]);
  return { reply, refresh: () => setTick((t) => t + 1) };
}

export const inputNow = (worktreeId: string | null = null) => modInput(getState(), scheme(), Date.now(), worktreeId);
