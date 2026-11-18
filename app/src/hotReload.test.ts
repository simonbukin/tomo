import { describe, expect, it } from "vitest";

const sources = import.meta.glob<string>(["./**/*.{ts,tsx}", "!./generated/**", "!./dev/**", "!./**/*.test.{ts,tsx}"], { query: "?raw", import: "default", eager: true });

const VALUE_EXPORT = /^export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+(\w+)/gm;
const isComponentName = (name: string) => /^[A-Z]/.test(name) && !/^[A-Z0-9_]+$/.test(name);
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^;]*?\s+from\s+)?["'](\.[^"']+)["']/gm;

function resolve(from: string, spec: string): string | undefined {
  const base = new URL(spec, `file:///${from.slice(2)}`).pathname.slice(1);
  return [`./${base}`, `./${base}.ts`, `./${base}.tsx`, `./${base}/index.ts`, `./${base}/index.tsx`].find((p) => p in sources);
}

function reach(start: string): Set<string> {
  const seen = new Set<string>();
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    [...sources[path]!.matchAll(STATIC_IMPORT)].flatMap((m) => resolve(path, m[1]) ?? []).forEach(visit);
  };
  visit(start);
  return seen;
}

describe("hot reload", () => {
  it("a .tsx file exports only components, so Fast Refresh can swap it", () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => path.endsWith(".tsx"))
      .flatMap(([path, text]) => [...text.matchAll(VALUE_EXPORT)].map((m) => m[1]).filter((name) => !isComponentName(name)).map((name) => `${path} exports ${name}`));
    expect(offenders).toEqual([]);
  });

  it("the store reaches no addon, so an addon edit keeps the state", () => {
    expect([...reach("./store.ts")].filter((path) => path.startsWith("./addons/"))).toEqual([]);
  });
});
