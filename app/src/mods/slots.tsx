import { useEffect, useState, type ComponentType } from "react";
import { InspectorSection } from "../sections";
import { getState, setState, useStore } from "../store";
import type { ModFile, Worktree } from "../types";
import { ModTree } from "./ModTree";
import { count, type ModMeta } from "./runtime";
import { inSlot } from "./entries";
import { inputNow, metaOf, useModRender } from "./state";

function ModBlock({ mod, meta, worktreeId = null, className }: { mod: ModFile; meta: ModMeta; worktreeId?: string | null; className: string }) {
  const { reply, refresh } = useModRender(mod, meta.refreshMs, worktreeId);
  if (!reply) return <div className={`${className} mod-pending`} aria-busy />;
  if (!reply.ok) {
    return (
      <div className={`${className} mod-error`} title={reply.error}>
        <span className="mod-error-name">{mod.name}</span> {reply.error}
      </div>
    );
  }
  return (
    <div className={className} data-mod={mod.name}>
      <ModTree node={reply.value} mod={mod} worktreeId={worktreeId} rerender={refresh} />
    </div>
  );
}

export function ModStatusItems() {
  const items = useStore((s) => inSlot(s, "status").map((i) => i.mod.name).join(","));
  const s = getState();
  return (
    <>
      {items &&
        inSlot(s, "status").map(({ mod, meta }) => <ModBlock key={mod.name} mod={mod} meta={meta} className="mod-status" />)}
    </>
  );
}

export function pageOf(name: string): ComponentType {
  return function ModPage() {
    const mod = useStore((s) => s.mods.find((m) => m.name === name) ?? null);
    const meta = useStore((s) => metaOf(s, name));
    if (!mod || !meta) return <div className="mod-page" />;
    return (
      <div className="mod-page">
        <h1 className="mod-page-title">{meta.title}</h1>
        <ModBlock mod={mod} meta={meta} className="mod-page-body" />
      </div>
    );
  };
}

export function sectionOf(name: string): ComponentType<{ worktree: Worktree }> {
  return function ModSection({ worktree }: { worktree: Worktree }) {
    const mod = useStore((s) => s.mods.find((m) => m.name === name) ?? null);
    const meta = useStore((s) => metaOf(s, name));
    if (!mod || !meta) return null;
    return (
      <InspectorSection id={`mod-${name}`}>
        <ModBlock mod={mod} meta={meta} worktreeId={worktree.id} className="mod-section" />
      </InspectorSection>
    );
  };
}

const COUNT_SETTLE_MS = 400;

/** Keeps the sidebar numbers of mod pages that count something. */
export function useModCounts(): void {
  const watched = useStore((s) => [s.worktrees, s.agents, s.attention, s.modMeta, s.mods] as const);
  const [, setDone] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const counting = inSlot(getState(), "view").filter(({ meta }) => meta.counts);
      void Promise.all(counting.map(async ({ mod }) => [mod.name, await count(mod.name, mod.source, inputNow())] as const)).then((all) => {
        setState({ modCounts: Object.fromEntries(all.flatMap(([name, r]) => (r.ok ? [[name, r.value]] : []))) });
        setDone((n) => n + 1);
      });
    }, COUNT_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [watched]);
}
