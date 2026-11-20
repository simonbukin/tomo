import { invoke } from "@tauri-apps/api/core";
import { useMemo, useSyncExternalStore } from "react";
import { useStore } from "./store";
import type { ThemeConfig, ThemeFile } from "./types";

export const TOKENS = ["bg", "surface", "surface_hover", "fg", "fg_muted", "fg_faint", "border", "border_strong", "accent", "accent_soft", "working", "waiting", "danger", "success"] as const;
export type Token = (typeof TOKENS)[number];
export type Palette = Record<Token, string>;
export type Scheme = "light" | "dark";

/** The shapes of the window. `[theme] look` picks one; unset, a theme's `look:` header hint does. See app/src/styles/looks.css. */
export const LOOKS = ["slab", "herdr"] as const;
export type Look = (typeof LOOKS)[number];

const isLook = (v: string): v is Look => (LOOKS as readonly string[]).includes(v);

/** The `look:` of a theme's header comment, the same header that names its label and scheme. */
export function themeLook(css: string): Look {
  const head = /^\s*\/\*([\s\S]*?)\*\//.exec(css)?.[1] ?? "";
  const named = head.split(/[\n·]/).map((part) => /^\s*\*?\s*look\s*:\s*([a-z-]+)\s*$/i.exec(part)?.[1]?.toLowerCase()).find(Boolean) ?? "slab";
  return isLook(named) ? named : "slab";
}

export const BASE_THEMES = ["slab-dark", "slab-light"] as const;
export type BaseThemeId = (typeof BASE_THEMES)[number];

/** The slab palettes: the first paint before the daemon sends its themes, and the base under every theme. */
export const THEMES: Record<BaseThemeId, { scheme: Scheme; palette: Palette }> = {
  "slab-dark": {
    scheme: "dark",
    palette: { bg: "#0e0e0e", surface: "#151515", surface_hover: "#1d1d1d", fg: "#ecebe8", fg_muted: "#9d9c97", fg_faint: "#888783", border: "#2a2a2a", border_strong: "#3a3a3a", accent: "#ecebe8", accent_soft: "#292929", working: "#7fd28a", waiting: "#e8b14c", danger: "#ff7a66", success: "#7fd28a" },
  },
  "slab-light": {
    scheme: "light",
    palette: { bg: "#efeee9", surface: "#e7e5df", surface_hover: "#dcdad3", fg: "#121212", fg_muted: "#4f4d49", fg_faint: "#605e59", border: "#cfccc4", border_strong: "#b4b1a8", accent: "#121212", accent_soft: "#cbc8c0", working: "#256c35", waiting: "#805509", danger: "#a73725", success: "#256c35" },
  },
};

export const defaultThemeConfig: ThemeConfig = { name: "catppuccin-frappe", light: "slab-light", dark: "catppuccin-frappe", colors: {}, look: null };

/** Until the daemon answers, the two slab themes are all there is. */
export const FALLBACK_THEMES: ThemeFile[] = BASE_THEMES.map((name) => ({ name, label: name.replace("-", " "), scheme: THEMES[name].scheme, css: "", builtin: true }));

const isHex = (v: string) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v);

function rgb(hex: string): [number, number, number] {
  const h = hex.slice(1);
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

/** `weight` of `a` over `b`, like CSS `color-mix(in srgb, a weight, b)`, as #rrggbb. */
export function mixHex(a: string, b: string, weight: number): string {
  const [ca, cb] = [rgb(a), rgb(b)];
  return `#${ca.map((v, i) => Math.round(v * weight + cb[i] * (1 - weight)).toString(16).padStart(2, "0")).join("")}`;
}

export interface ResolvedTheme {
  id: string;
  scheme: Scheme;
  palette: Palette;
  /** The 16 terminal colors, black to bright white, when the theme sets them. */
  ansi: string[];
  look: Look;
  css: string;
}

const declaration = /--([a-z0-9-]+)\s*:\s*(#[0-9a-f]{3}(?:[0-9a-f]{3})?)\s*;/gi;

export function themeTokens(css: string): { palette: Partial<Palette>; ansi: string[] } {
  const found = new Map([...css.matchAll(declaration)].map((m) => [m[1].toLowerCase(), m[2]] as const));
  const palette = Object.fromEntries(TOKENS.flatMap((t) => (found.has(cssVar(t).slice(2)) ? [[t, found.get(cssVar(t).slice(2))!]] : [])));
  const ansi = Array.from({ length: 16 }, (_, i) => found.get(`ansi-${i}`));
  return { palette, ansi: ansi.every(Boolean) ? (ansi as string[]) : [] };
}

export function resolveTheme(config: ThemeConfig | null | undefined, osDark: boolean, themes: readonly ThemeFile[] = FALLBACK_THEMES): ResolvedTheme {
  const c = config ?? defaultThemeConfig;
  const picked = c.name === "system" ? (osDark ? c.dark : c.light) : c.name;
  const fallback = osDark ? "slab-dark" : "slab-light";
  const named = (list: readonly ThemeFile[], name: string) => list.find((t) => t.name === name);
  const file = named(themes, picked) ?? named(FALLBACK_THEMES, picked) ?? named(FALLBACK_THEMES, fallback)!;
  const scheme: Scheme = file.scheme === "light" ? "light" : "dark";
  const base = THEMES[scheme === "light" ? "slab-light" : "slab-dark"].palette;
  const { palette: declared, ansi } = themeTokens(file.css);
  const themed: Palette = { ...base, ...declared };
  const overrides = Object.fromEntries(TOKENS.map((t) => [t, c.colors?.[t]]).filter((e): e is [Token, string] => typeof e[1] === "string" && isHex(e[1])));
  const merged: Palette = { ...themed, ...overrides };
  const accentChanged = merged.accent !== themed.accent && !overrides.accent_soft;
  const palette = accentChanged ? { ...merged, accent_soft: mixHex(merged.accent, merged.bg, scheme === "dark" ? 0.18 : 0.14) } : merged;
  return { id: file.name, scheme, palette, ansi, look: c.look ?? themeLook(file.css), css: file.css };
}

export const cssVar = (token: Token) => `--${token.replace(/_/g, "-")}`;

export function cssVars(palette: Palette): Record<string, string> {
  return Object.fromEntries(TOKENS.map((t) => [cssVar(t), palette[t]]));
}

const ANSI_NAMES = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;

export function xtermTheme(theme: ResolvedTheme) {
  const p = theme.palette;
  const ansi = Object.fromEntries(theme.ansi.map((color, i) => [ANSI_NAMES[i], color]));
  return { background: p.bg, foreground: p.fg, cursor: p.fg, cursorAccent: p.bg, selectionBackground: p.accent_soft, ...ansi };
}

const STYLE_ID = "tomo-theme";

// The splash in index.html reads this before the daemon answers, so the window opens on the
// ground the app last settled on rather than on whatever the OS prefers.
const SCHEME_KEY = "tomo.theme.scheme";

/** The theme's own CSS first, then the resolved palette. `:root:root` outranks every stylesheet's `:root`, whatever order they load in, so the palette and a `[theme]` color always win. */
export function themeStyle(theme: ResolvedTheme): string {
  const vars = Object.entries(cssVars(theme.palette)).map(([name, value]) => `${name}: ${value};`).join(" ");
  return `${theme.css}\n:root:root { ${vars} }\n`;
}

export function applyTheme(root: HTMLElement, theme: ResolvedTheme): void {
  root.dataset.theme = theme.scheme;
  root.dataset.themeName = theme.id;
  root.dataset.look = theme.look;
  TOKENS.forEach((t) => root.style.removeProperty(cssVar(t)));
  const doc = root.ownerDocument;
  const style = doc.getElementById(STYLE_ID) ?? doc.head.appendChild(Object.assign(doc.createElement("style"), { id: STYLE_ID }));
  const css = themeStyle(theme);
  if (style.textContent !== css) style.textContent = css;
  try {
    localStorage.setItem(SCHEME_KEY, theme.scheme);
  } catch {
    // A webview with storage blocked still themes correctly; only the next splash guesses.
  }
  invoke("remember_scheme", { scheme: theme.scheme }).catch(() => {});
}

const darkQuery = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null);

export const prefersDark = (): boolean => darkQuery()?.matches ?? false;

function onSchemeChange(listener: () => void): () => void {
  const q = darkQuery();
  q?.addEventListener("change", listener);
  return () => q?.removeEventListener("change", listener);
}

export function useResolvedTheme(): ResolvedTheme {
  const config = useStore((s) => s.config?.theme);
  const themes = useStore((s) => s.themes);
  const osDark = useSyncExternalStore(onSchemeChange, prefersDark);
  return useMemo(() => resolveTheme(config, osDark, themes), [config, osDark, themes]);
}
