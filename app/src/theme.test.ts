import { describe, expect, it } from "vitest";
import { applyTheme, cssVar, cssVars, mixHex, resolveTheme, themeLook, themeStyle, themeTokens, THEMES, TOKENS, xtermTheme } from "./theme";
import type { ThemeFile } from "./types";

const config = (patch: Record<string, unknown> = {}) => ({ name: "system", light: "slab-light", dark: "slab-dark", colors: {}, ...patch }) as never;

describe("built-in themes", () => {
  it("define every token as a hex color", () => {
    Object.values(THEMES).forEach(({ palette }) => {
      expect(Object.keys(palette).sort()).toEqual([...TOKENS].sort());
      Object.values(palette).forEach((v) => expect(v).toMatch(/^#[0-9a-f]{6}$/));
    });
  });

  it("match the slab first-paint values in tokens.css", async () => {
    const nodeFsWithoutNodeTypes = "node:fs";
    const { readFileSync } = await import(/* @vite-ignore */ nodeFsWithoutNodeTypes);
    const tokensCss: string = readFileSync("src/styles/tokens.css", "utf8");
    const block = (selector: string) => tokensCss.slice(tokensCss.indexOf(selector), tokensCss.indexOf("}", tokensCss.indexOf(selector)));
    const read = (css: string, token: string) => new RegExp(`${cssVar(token as never)}:\\s*(#[0-9a-f]+);`).exec(css)?.[1];
    TOKENS.forEach((t) => {
      expect(read(block(":root {"), t), t).toBe(THEMES["slab-light"].palette[t]);
      expect(read(block(':root[data-theme="dark"]'), t), t).toBe(THEMES["slab-dark"].palette[t]);
    });
  });
});

describe("resolveTheme", () => {
  it("follows the OS in system mode with the chosen light and dark themes", () => {
    expect(resolveTheme(null, false).id).toBe("slab-light");
    expect(resolveTheme(null, true).id).toBe("slab-dark");
    const c = config({ light: "slab-dark", dark: "slab-light" });
    expect(resolveTheme(c, false)).toMatchObject({ id: "slab-dark", scheme: "dark" });
    expect(resolveTheme(c, true)).toMatchObject({ id: "slab-light", scheme: "light" });
  });

  it("uses an explicit theme whatever the OS says", () => {
    expect(resolveTheme(config({ name: "slab-light" }), true).id).toBe("slab-light");
    expect(resolveTheme(config({ name: "slab-light" }), true, []).id).toBe("slab-light");
  });

  it("falls back to slab for unknown names and ignores malformed colors", () => {
    const r = resolveTheme(config({ name: "neon", dark: "nope", colors: { bg: "blue", fg: "#12", sparkle: "#fff" } }), true);
    expect(r.id).toBe("slab-dark");
    expect(r.palette).toEqual(THEMES["slab-dark"].palette);
  });

  it("applies partial overrides over the base theme", () => {
    const r = resolveTheme(config({ name: "slab-dark", colors: { bg: "#101010", accent_soft: "#222222" } }), false);
    expect(r.palette).toEqual({ ...THEMES["slab-dark"].palette, bg: "#101010", accent_soft: "#222222" });
  });

  it("derives a soft tint from an accent override and ignores a retired preset name", () => {
    const light = resolveTheme(config({ colors: { accent: "#2f7df6" } }), false).palette;
    expect(light.accent_soft).toBe(mixHex("#2f7df6", "#efeee9", 0.14));
    expect(resolveTheme(config({ colors: { accent: "sakura" } }), true).palette).toEqual(THEMES["slab-dark"].palette);
  });
});

describe("token mapping", () => {
  it("maps every token to a kebab-case custom property", () => {
    expect(cssVars(THEMES["slab-light"].palette)).toMatchObject({ "--surface-hover": "#dcdad3", "--border-strong": "#b4b1a8", "--accent-soft": "#cbc8c0" });
    expect(Object.keys(cssVars(THEMES["slab-light"].palette))).toHaveLength(TOKENS.length);
  });

  it("applies the scheme and one style with the theme's CSS, then the resolved palette", () => {
    const root = document.documentElement;
    root.style.setProperty("--bg", "#123456");
    const theme = resolveTheme(config({ name: "slab-dark" }), false);
    applyTheme(root, theme);
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.getPropertyValue("--bg"), "no inline variable is left to beat the theme").toBe("");
    const css = document.getElementById("tomo-theme")?.textContent ?? "";
    expect(css).toContain("--bg: #0e0e0e;");
    expect(xtermTheme(theme)).toMatchObject({ background: "#0e0e0e", foreground: THEMES["slab-dark"].palette.fg });
    applyTheme(root, theme);
    expect(document.querySelectorAll("#tomo-theme")).toHaveLength(1);
  });

  const night: ThemeFile = {
    name: "night",
    label: "Night",
    scheme: "dark",
    builtin: false,
    css: `/* scheme: dark */\n:root { --bg: #101010; --accent: #ff00aa; ${Array.from({ length: 16 }, (_, i) => `--ansi-${i}: #0000${(i + 10).toString(16).padStart(2, "0")};`).join(" ")} }\n.pane { border-radius: 8px; }`,
  };

  it("reads a theme's tokens and terminal colors from its CSS", () => {
    const { palette, ansi } = themeTokens(night.css);
    expect(palette).toEqual({ bg: "#101010", accent: "#ff00aa" });
    expect(ansi).toHaveLength(16);
    expect(themeTokens(":root { --ansi-0: #000; }").ansi, "all 16 or none").toEqual([]);
  });

  it("picks a theme from the list, keeps slab for what it does not set, and lets a config color win", () => {
    const theme = resolveTheme(config({ name: "night", colors: { accent: "#00ff00" } }), false, [night]);
    expect(theme.id).toBe("night");
    expect(theme.palette.bg).toBe("#101010");
    expect(theme.palette.fg).toBe(THEMES["slab-dark"].palette.fg);
    expect(theme.palette.accent).toBe("#00ff00");
    expect(themeStyle(theme).indexOf(".pane { border-radius: 8px; }")).toBeLessThan(themeStyle(theme).indexOf("--accent: #00ff00;"));
    expect(xtermTheme(theme)).toMatchObject({ black: "#00000a", brightWhite: "#000019" });
  });

  it("falls back to slab for a theme name that is not in the list", () => {
    expect(resolveTheme(config({ name: "gone" }), true, [night]).id).toBe("slab-dark");
  });

  it("mixes hex colors like color-mix", () => {
    expect(mixHex("#ffffff", "#000000", 0.5)).toBe("#808080");
    expect(mixHex("#fff", "#000", 1)).toBe("#ffffff");
  });
});

describe("looks", () => {
  it("come from the header comment of a theme, and slab when it names none or an unknown one", () => {
    expect(themeLook("/* label: Dusk · scheme: dark · look: herdr */\n:root {}")).toBe("herdr");
    expect(themeLook("/*\n * label: Day\n * look: Herdr\n */")).toBe("herdr");
    expect(themeLook("/* label: Night · scheme: dark */")).toBe("slab");
    expect(themeLook("/* look: bubbles */")).toBe("slab");
    expect(themeLook(":root { --bg: #000; } /* look: herdr */")).toBe("slab");
    expect(themeLook("")).toBe("slab");
  });

  it("reach the root element with the theme", () => {
    const file: ThemeFile = { name: "dusk", label: "Dusk", scheme: "dark", css: "/* look: herdr */", builtin: true };
    const root = document.createElement("html");
    applyTheme(root, resolveTheme(config({ name: "dusk" }), true, [file]));
    expect(root.dataset.look).toBe("herdr");
    applyTheme(root, resolveTheme(config({ name: "slab-dark" }), true, [file]));
    expect(root.dataset.look).toBe("slab");
  });

  it("come from the config before the theme's hint, so any look works with any theme", () => {
    const file: ThemeFile = { name: "dusk", label: "Dusk", scheme: "dark", css: "/* look: herdr */", builtin: true };
    expect(resolveTheme(config({ name: "dusk", look: "slab" }), true, [file]).look).toBe("slab");
    expect(resolveTheme(config({ name: "slab-dark", look: "herdr" }), true, [file]).look).toBe("herdr");
    expect(resolveTheme(config({ name: "dusk", look: null }), true, [file]).look).toBe("herdr");
  });

  it("dusk ships in the herdr look; the other built-in themes keep their own shape", async () => {
    const nodeFsWithoutNodeTypes = "node:fs";
    const { readFileSync } = await import(/* @vite-ignore */ nodeFsWithoutNodeTypes);
    const look = (name: string): string => themeLook(readFileSync(`../crates/tomod/themes/${name}.css`, "utf8"));
    expect(look("dusk")).toBe("herdr");
    ["slab-dark", "slab-light", "graphite", "porcelain", "moss", "sand", "contrast"].forEach((name) => expect(look(name), name).toBe("slab"));
  });
});
