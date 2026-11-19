// Contrast audit: runs the axe-core color-contrast rule over every view of the UI gallery in each built-in theme.
// Usage and setup: docs/theming.md, "Check contrast".
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const THEMES_DIR = join(here, "../../crates/tomod/themes");

const { values: opts } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:1420" },
    themes: { type: "string" },
    states: { type: "string" },
    json: { type: "string" },
    verbose: { type: "boolean", default: false },
  },
});

const depDirs = (process.env.TOMO_AUDIT_DEPS ?? "").split(":").filter(Boolean);
const resolveDep = (name) => {
  const dir = depDirs.find((d) => existsSync(join(d, "node_modules", name)));
  if (!dir) throw new Error(`Cannot find ${name}. Set TOMO_AUDIT_DEPS to a folder whose node_modules has playwright and axe-core.`);
  return createRequire(join(dir, "node_modules/"));
};
const { chromium } = resolveDep("playwright")("playwright");
const axeSource = readFileSync(resolveDep("axe-core").resolve("axe-core/axe.min.js"), "utf8");

const builtinThemes = () => readdirSync(THEMES_DIR).filter((f) => f.endsWith(".css")).map((f) => f.replace(/\.css$/, ""));
const DEFAULT_THEMES = [...builtinThemes(), "sand+herdr"];

/** `name+herdr` is a built-in theme with `look: herdr` added to its header, so a light herdr theme is checked too. */
const loadTheme = (spec) => {
  const [base, look] = spec.split("+");
  const raw = readFileSync(join(THEMES_DIR, `${base}.css`), "utf8");
  const css = look ? raw.replace(/^(\/\*[^\n]*?)(\s*\n)/, `$1 · look: ${look}$2`) : raw;
  const scheme = /scheme:\s*light/.test(css.split("\n")[0]) ? "light" : "dark";
  return { name: spec.replace("+", "-"), label: spec, scheme, css, builtin: true };
};

const QUIET = `*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition-duration: 0s !important; transition-delay: 0s !important; caret-color: transparent !important; }
.splash, #splash { display: none !important; }
html, body, #root, .gallery { height: auto !important; overflow: visible !important; }`;

const INTERACTIVE = "button, .btn, a, [role=menuitem], [role=option], [role=tab], .tab, .wt-row, .side-row, .seg, .settings-tab, .wt-card, .card-new, .palette-row, .reopen-row, .import-row, .file-row";

/** Runs in the page: axe's color-contrast rule, then a check of disabled text (3:1) and of icons (3:1) that axe skips. */
async function scan(scope) {
  const roots = scope ? [...document.querySelectorAll(scope)] : [document.body];
  if (roots.length === 0) return { missing: true, findings: [] };
  const describe = (el) => `${el.tagName.toLowerCase()}${[...el.classList].slice(0, 3).map((c) => `.${c}`).join("")}`;
  const textOf = (el) => (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  const result = await window.axe.run(roots, { runOnly: { type: "rule", values: ["color-contrast"] }, resultTypes: ["violations"] });
  const text = result.violations.flatMap((v) =>
    v.nodes.map((n) => {
      const d = n.any[0]?.data ?? {};
      const el = document.querySelector(n.target[0]);
      return { kind: "text", where: el ? describe(el) : n.target.join(" "), target: n.target.join(" "), text: el ? textOf(el) : "", fg: d.fgColor, bg: d.bgColor, ratio: d.contrastRatio, need: Number(String(d.expectedContrastRatio).replace(":1", "")) };
    }),
  );
  window.axe.setup(document);
  const { color, dom } = window.axe.commons;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width >= 6 && r.height >= 6 && dom.isVisibleOnScreen(el);
  };
  const ratioOf = (el) => {
    const bg = color.getBackgroundColor(el, []);
    const fg = color.getForegroundColor(el, false, bg);
    return bg && fg ? { fg: fg.toHexString(), bg: bg.toHexString(), ratio: Math.round(color.getContrast(bg, fg) * 100) / 100 } : null;
  };
  const within = (sel) => roots.flatMap((r) => [...r.querySelectorAll(sel)]);
  const disabled = within(":disabled, [data-disabled], [aria-disabled=true]")
    .filter((el) => textOf(el) && visible(el) && !el.closest(".xterm"))
    .flatMap((el) => {
      const r = ratioOf(el);
      return r && r.ratio < 3 ? [{ kind: "disabled", where: describe(el), target: describe(el), text: textOf(el), ...r, need: 3 }] : [];
    });
  const icons = within("svg")
    .filter((el) => visible(el) && !el.closest(".xterm, .theme-swatch, .space-avatar, .brand, .wordmark"))
    .filter((el) => !el.closest(":disabled, [data-disabled], [aria-disabled=true]"))
    .flatMap((el) => {
      const r = ratioOf(el);
      const host = el.closest("button, a, [role=menuitem]") ?? el.parentElement;
      return r && r.ratio < 3 ? [{ kind: "icon", where: `${describe(host)} > svg`, target: describe(host), text: textOf(host) || host.getAttribute("aria-label") || "", ...r, need: 3 }] : [];
    });
  window.axe.teardown();
  return { missing: false, findings: [...text, ...disabled, ...icons] };
}

const browser = await chromium.launch({ executablePath: process.env.TOMO_AUDIT_CHROME || undefined, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });

async function openPage(hash, theme) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: theme.scheme, reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.__shifts = [];
    new PerformanceObserver((list) => list.getEntries().forEach((e) => !e.hadRecentInput && window.__shifts.push(e.value))).observe({ type: "layout-shift", buffered: true });
  });
  page.on("pageerror", (e) => opts.verbose && console.error("pageerror", e.message));
  await page.goto(`${opts.url}/${hash}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  await page.evaluate((file) => {
    if (window.gallery) return window.gallery.theme(file);
    const vars = [...file.css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].filter(([, n]) => !n.startsWith("--ansi")).map(([, n, v]) => `${n}: ${v};`).join(" ");
    const root = document.documentElement;
    root.dataset.theme = file.scheme;
    root.dataset.look = /look:\s*herdr/.test(file.css.split("\n")[0]) ? "herdr" : "slab";
    const style = document.getElementById("tomo-theme") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "tomo-theme" }));
    style.textContent = `${file.css}\n:root:root { ${vars} }`;
  }, theme);
  await page.addStyleTag({ content: QUIET });
  await page.addScriptTag({ content: axeSource });
  await page.waitForTimeout(900);
  const height = await page.evaluate(() => Math.min(document.documentElement.scrollHeight, 16000));
  await page.setViewportSize({ width: 1440, height });
  await page.waitForTimeout(200);
  return page;
}

const settle = (page, ms = 350) => page.waitForTimeout(ms);
const press = async (page, key) => {
  await page.keyboard.press(key);
  await settle(page);
};
const closeAll = async (page) => {
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Escape");
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await settle(page);
};
const click = async (page, selector) => {
  await page.locator(selector).first().click();
  await settle(page, 500);
};

async function forcePseudo(page, selector, classes) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
  const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector });
  await Promise.all(nodeIds.map((nodeId) => cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: classes })));
  return async () => {
    await Promise.all(nodeIds.map((nodeId) => cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] }).catch(() => {})));
    await cdp.detach();
  };
}

const view = (name) => ({ name: `view:${name}`, scope: ".gallery-workspace", before: (p) => click(p, `[data-view="${name}"]`) });
const dialog = (name, selector) => ({ name: `dialog:${name}`, scope: '[role="dialog"]', before: (p) => click(p, selector), after: closeAll });
const pick = (section, label) => `.gallery-picker:has(+ ${section}) button:text-is("${label}")`;

/** Each state opens one part of the UI, and names the part that the scan reads. */
const GALLERY_STATES = [
  { name: "gallery", scope: null },
  { name: "hover", scope: null, force: [INTERACTIVE, ["hover"]] },
  { name: "focus", scope: null, force: [INTERACTIVE, ["focus", "focus-visible"]] },
  view("home"),
  { name: "view:home-hover", scope: ".gallery-workspace", force: [`.gallery-workspace :is(${INTERACTIVE})`, ["hover"]] },
  { name: "home:cards", scope: ".gallery-home", before: (p) => click(p, pick(".gallery-home", "cards")) },
  { name: "home:cards-hover", scope: ".gallery-home", force: [`.gallery-home :is(${INTERACTIVE})`, ["hover"]] },
  { name: "home:list", scope: ".gallery-home", before: (p) => click(p, pick(".gallery-home", "list")) },
  {
    name: "home:no-match",
    scope: ".gallery-home",
    before: async (p) => {
      await p.locator(".gallery-home input").first().fill("zzzz-no-such-worktree");
      await settle(p, 500);
    },
    after: async (p) => {
      await p.locator(".gallery-home input").first().fill("");
      await settle(p);
    },
  },
  { name: "menu:home-filter", scope: ".menu-popup", before: (p) => click(p, '.gallery-home button:has-text("filter")'), after: closeAll },
  { name: "menu:home-display", scope: ".menu-popup, .popover", before: (p) => click(p, '.gallery-home button:has-text("display")'), after: closeAll },
  {
    name: "menu:context",
    scope: ".menu-popup",
    before: async (p) => {
      await click(p, '[data-view="worktree"]');
      await p.locator(".gallery-workspace .tab").first().click({ button: "right" });
      await settle(p, 500);
    },
    after: closeAll,
  },
  { name: "palette", scope: ".palette", before: (p) => click(p, '[data-open="palette"]'), after: closeAll },
  { name: "toasts", scope: ".toast-dock", before: (p) => click(p, '[data-open="toasts"]') },
  ...["loose", "worktree", "reopen", "studio"].map((m) => dialog(`new-space-${m}`, `[data-new-space="${m}"]`)),
  ...["import", "add repo", "create worktree", "confirm", "confirm danger", "prompt", "integrations", "config check", "hook log", "diagnostics"].map((d) => dialog(d, `[data-dialog="${d}"]`)),
  { name: "dialog:hover", scope: '[role="dialog"]', before: (p) => click(p, '[data-dialog="confirm danger"]'), force: [`[role="dialog"] :is(${INTERACTIVE})`, ["hover"]], after: closeAll },
  view("worktree"),
];

const settingsStates = async (page) => {
  await click(page, '[data-view="settings"]');
  const tabs = await page.locator(".gallery-workspace .settings-tab").allTextContents();
  return tabs.map((t, i) => ({ name: `settings:${t.trim()}`, scope: ".gallery-workspace", before: (p) => click(p, `.gallery-workspace .settings-tab >> nth=${i}`) }));
};

const inspectorStates = async (page) => {
  const names = await page.locator(".gallery-picker:has(+ .gallery-inspector) button").allTextContents();
  return names.map((n, i) => ({ name: `inspector:${n}`, scope: ".gallery-inspector", before: (p) => click(p, `.gallery-picker:has(+ .gallery-inspector) button >> nth=${i}`) }));
};

async function runStates(page, states, theme, out) {
  const wanted = opts.states ? opts.states.split(",") : null;
  for (const state of states) {
    if (wanted && !wanted.some((w) => state.name.startsWith(w))) continue;
    try {
      await page.evaluate(() => (window.__shifts = []));
      if (state.before) await state.before(page);
      const release = state.force ? await forcePseudo(page, ...state.force) : null;
      await settle(page, 150);
      const { missing, findings } = await page.evaluate(scan, state.scope);
      const shift = await page.evaluate(() => window.__shifts.reduce((a, b) => a + b, 0));
      if (release) await release();
      if (state.after) await state.after(page);
      out.push({ theme: theme.label, state: state.name, missing, shift: Math.round(shift * 1000) / 1000, findings });
    } catch (e) {
      out.push({ theme: theme.label, state: state.name, error: String(e.message ?? e).split("\n")[0], findings: [] });
      await closeAll(page);
    }
  }
}

const themes = (opts.themes ? opts.themes.split(",") : DEFAULT_THEMES).map(loadTheme);
const results = [];
for (const theme of themes) {
  const page = await openPage("#ui-gallery", theme);
  await runStates(page, GALLERY_STATES, theme, results);
  await runStates(page, await inspectorStates(page), theme, results);
  await runStates(page, await settingsStates(page), theme, results);
  await page.close();
  for (const lab of ["editor-lab", "echo-lab"]) {
    const labPage = await openPage(`#${lab}`, theme);
    await runStates(labPage, [{ name: lab, scope: null }], theme, results);
    await labPage.close();
  }
}
await browser.close();

const key = (f) => `${f.kind} ${f.where} ${f.fg} on ${f.bg}`;
const unique = (rows) => [...new Map(rows.map((r) => [key(r), r])).values()];
const all = results.flatMap((r) => r.findings.map((f) => ({ ...f, theme: r.theme, state: r.state })));
const summary = themes.map((t) => {
  const mine = unique(all.filter((f) => f.theme === t.label));
  const count = (kind) => mine.filter((f) => f.kind === kind).length;
  return { theme: t.label, text: count("text"), disabled: count("disabled"), icon: count("icon"), total: mine.length };
});

console.table(summary);
results.filter((r) => r.error || r.missing).forEach((r) => console.log(`skipped ${r.theme} ${r.state}: ${r.error ?? "nothing to scan"}`));
results.filter((r) => r.shift > 0.01).forEach((r) => console.log(`layout shift ${r.shift} in ${r.theme} ${r.state}`));
if (opts.verbose) unique(all).forEach((f) => console.log(`${f.theme.padEnd(12)} ${f.kind.padEnd(8)} ${String(f.ratio).padEnd(5)} <${f.need} ${f.fg} on ${f.bg}  ${f.where}  "${f.text}"  [${f.state}]`));
if (opts.json) writeFileSync(opts.json, JSON.stringify({ summary, results }, null, 2));
process.exitCode = summary.some((s) => s.total > 0) ? 1 : 0;
