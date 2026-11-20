# Theming and settings

Tomo reads its theme and terminal font from `config.toml` in the data dir
(`~/Library/Application Support/tomo/config.toml` on macOS). The Settings
view and the file edit the same values.

## Source of truth

- `config.toml` holds the theme, the color overrides, the
  terminal font, keybindings, agents, notifications, hooks, and the editor
  command.
- The Settings view writes to `config.toml` through the daemon call
  `config_set`. The daemon edits the file in place with `toml_edit`, so
  comments, key order, and formatting stay as they are.
- UI state keeps only the window zoom. Old UI state values for theme,
  accent, and terminal font size are ignored. Put them in `config.toml` if
  you want them back.
- The daemon watches `config.toml`. When the file changes on disk, the daemon
  reloads it and sends `config_changed`. The app applies the theme and the
  font at once. No restart is necessary.

## Example

```toml
[theme]
name = "catppuccin-frappe" # system, or the name of a theme (see Built-in themes)
light = "slab-light"       # used when name = "system" and macOS is light
dark = "catppuccin-frappe" # used when name = "system" and macOS is dark

# Every color key is optional. A key overrides the base theme.
# These are the slab-dark values.
bg = "#0e0e0e"
surface = "#151515"
surface_hover = "#1d1d1d"
fg = "#ecebe8"
fg_muted = "#9d9c97"
fg_faint = "#888783"
border = "#2a2a2a"
border_strong = "#3a3a3a"
accent = "#ecebe8"   # the selection color; slab uses the text color
accent_soft = "#292929"
working = "#7fd28a"
waiting = "#e8b14c"
danger = "#ff7a66"
success = "#7fd28a"

[terminal]
font_family = "CommitMono, Menlo, monospace"
font_size = 13           # 6 to 72
```

Theme names ignore case, spaces, and underscores, so `"Slab Dark"` is the
same as `slab-dark`. Older names still work: `dark`, `murasaki-dark`, and
`ink` mean `slab-dark`; `light`, `murasaki-light`, and `paper` mean
`slab-light`. Top-level `font_family` and `font_size` apply when
`[terminal]` does not set them.

When you set `accent` and not `accent_soft`, Tomo mixes the soft tint from
the accent and `bg`. The accent presets (`murasaki`, `sora`, `sakura`,
`sumi`) are gone. A preset name gives a warning and Tomo ignores it.

## Built-in themes

A theme is one CSS file. The daemon has nine built in, and reads more from
the themes folder, `themes/` in the data dir. `Open themes folder` in
Settings opens it. The `README.md` there tells how to write a theme. A file
in the folder with a built-in name replaces that built-in.

| Name | Scheme | Look |
|---|---|---|
| `catppuccin-frappe` | dark | the default: the Frappé flavour of Catppuccin, mauve accent, in the herdr look |
| `slab-dark` | dark | light ink on a near-black ground, square, selection inverts |
| `slab-light` | light | dark ink on a warm grey ground, square, selection inverts |
| `graphite` | dark | cool grey, rounded panes as cards on a darker ground, tinted selection |
| `porcelain` | light | white panes on a cool ground, rounded, tinted selection |
| `moss` | dark | green-grey, rounded panes as cards, tinted selection |
| `dusk` | dark | blue-violet colors in the herdr look: pill tabs, panes as cards on a darker ground |
| `sand` | light | warm paper colors on the slab shape |
| `contrast` | dark | black and white with a yellow accent, for high contrast |

`system` follows the macOS appearance live, with `light` and `dark`.

A theme file sets the 14 color tokens on `:root`, the 16 terminal colors
(`--ansi-0` to `--ansi-15`, all or none), its look (see [Looks](#looks)),
and any other rule for the shape of the app. Settings shows each theme as a swatch. The daemon watches the
folder, so a saved change shows at once. `crates/tomod/themes/` holds the
built-in files; `crates/tomod/src/themes.rs` lists them.

## Looks

A theme has two parts: the colors, and the look. The look is the shape and
the density: spacing, row and head heights, radii, rules, the grounds of
the chrome and the panes, faces and weights, and how a selection shows. The
header comment of a theme picks the look:

```css
/* label: Dusk · scheme: dark · look: herdr */
```

`look` is `slab` or `herdr`. With no `look`, or an unknown one, the look is
`slab`. `applyTheme` in `app/src/theme.ts` sets it as
`data-look="slab|herdr"` on the root element.

The header only suggests a look. `[theme] look` in config.toml picks one for
every theme, and it wins over the header:

```toml
[theme]
dark = "slab-dark"
look = "herdr"   # herdr or slab; unset, the theme's header picks
```

So any look works with any theme. Settings, Appearance, sets this key, and
so do the palette commands `Look: Herdr` and `Look: Slab`. Another value is
a config issue, and the theme's header applies.

Any theme can use the herdr look: add `look: herdr` to its header. This
also applies to a light theme, because the herdr look makes its grounds
from the colors of the theme and its scheme. In dark, the chrome goes
toward black. In light, it goes toward a warm grey.

The look tokens are in the look group of `app/src/styles/tokens.css`, with
the slab values. `app/src/styles/looks.css` sets the herdr values under
`:root:where([data-look="herdr"])`, and adds the few rules that a token
cannot give. That block has the specificity of `:root`, so a theme file
can still set any look token in its own `:root` block.

| Token | Slab | Herdr | Use |
|---|---|---|---|
| `--chrome` | `--bg` | dark: `--bg` 66% to black; light: `--bg` 40% to `#e8e8e2` | sidebar, heads, tab bar, status bar |
| `--canvas` | `--bg` | dark: `--bg` 80% to black; light: `--bg` 80% to `#e8e8e2` | the ground under the pane cards |
| `--select-bg`, `--select-fg` | `--fg`, `--bg` | `--fg` at 9%, `--fg` | a selected row, menu item, or view |
| `--head-h`, `--tabbar-h`, `--tab-h` | 28, 28, 28 px | 38, 36, 28 px | heights of a column head, the tab bar, a tab |
| `--status-h`, `--legend-h` | 28, 28 px | 28, 30 px | the status bar, a pane legend |
| `--row-rule`, `--row-inset`, `--row-gap`, `--row-radius` | 1 px rule, 0, 0, 0 | none, 8, 2, 8 px | a sidebar row |
| `--tab-rule`, `--tab-gap`, `--tab-radius` | 1 px rule, 0, 0 | none, 3, 7 px | a tab |
| `--tab-active-bg`, `--tab-active-frame` | the selection, none | raised, 1 px frame | the active tab |
| `--pane-pad`, `--pane-gap`, `--pane-radius` | 0, 1 px rule, 0 | 8, 8, 10 px | pane cards |
| `--pane-frame`, `--pane-frame-active` | none, none | 1 px `--line`, 1 px accent | the frame of a card |
| `--term-pad` | 8 4 4 14 px | 10 10 6 10 px | the inset of a terminal |
| `--control-radius`, `--float-radius` | 0, 0 | 6, 10 px | buttons and fields; menus and dialogs |
| `--font-ui`, `--font-meta`, `--legend-font`, `--fw-body` | Sofia Sans, Red Hat Mono, Red Hat Mono, 500 | Geist, Geist, Geist, 400 | faces and weight |
| `--lead`, `--lead-gap`, `--lead-pad` | not set | 18, 10, 8 px | the lead column of a sidebar or inspector row, the gap to the text, the space inside the pill |
| `--popover` | not set | dark: `--bg` 92% to white; light: `--bg` | the ground of a menu, a popover, a dialog, a toast |
| `--done` | not set | `--ansi-4`, else `--accent` | the mark of a turn that nobody looked at |
| `--agent-claude`, `--agent-codex`, `--agent-pi-1` to `--agent-pi-3` | the text color | colors from `--ansi-1`, `--ansi-3`, `--ansi-4` | the fill of an agent mark |

### The slab look

Slab is the first look of Tomo. `slab-dark`, `slab-light`, `graphite`,
`porcelain`, `moss`, `sand`, and `contrast` use it. `graphite`, `moss`, and
`porcelain` add their own shape rules in their files. These were the rules
of `DESIGN.md` before the herdr look:

- Tomo is a strict grid of square cells. A row, a head, a button, a tab,
  and a status cell are one unit (`--u`, 28 px) tall.
- Surfaces run full bleed and sit edge to edge. Rules divide them. There is
  no gutter between panes, cards, or columns.
- Space between cells is a rule, not a gap.
- Every corner is square. The radius tokens are 0.
- Selection is inversion. The selected tab, row, view, lens, menu item, and
  palette result take `--fg` as their background and `--bg` as their text.
  `--accent` is the same value as `--fg`, so there is no brand hue.
- The selection block that glides to the selected tab or row is an inverted
  cell.
- Sofia Sans at 500 is the text face. Names and heads are 600 or 700.
- Hover fades in 120 ms on `cubic-bezier(0.2, 0.8, 0.2, 1)`.

## Check contrast

Text must have a contrast of 4.5:1 or more on each ground that it sits on.
An icon, a rule that shows a control, and disabled text must have 3:1 or
more. In a dark theme, the grounds go from `--chrome` up to the menus and
the popovers (`--surface-hover`, and `--popover` in the herdr look). Thus
`--fg-faint` must pass on the lightest of these grounds, not only on `--bg`.
In a light theme, it must pass on the darkest ground.

`app/scripts/contrast-audit.mjs` checks this. It opens the UI gallery in a
browser, applies each built-in theme, and runs the `color-contrast` rule of
axe-core on each view: the workspace, Home in each state, Settings in each
section, the palette, the menus, the toasts, each dialog, and each state of
the inspector. It also forces `:hover` and `:focus-visible` on all controls.
Then it checks disabled text and icons against 3:1, because axe-core does
not. It also checks the editor lab and the echo lab.

To run it:

1. Install the tools one time in a folder outside the repo:
   `npm i --prefix ~/.cache/tomo-audit playwright axe-core`, then
   `npx --prefix ~/.cache/tomo-audit playwright install chromium-headless-shell`.
2. Start Vite in `app/`: `pnpm dev`.
3. Run `TOMO_AUDIT_DEPS=~/.cache/tomo-audit node app/scripts/contrast-audit.mjs`.

The script shows a table of failures for each theme, with one column for
each kind: `text`, `disabled`, and `icon`. It exits with 1 when it finds a
failure. Options:

- `--themes dusk,sand+herdr` checks only these themes. `name+herdr` checks
  a built-in theme in the herdr look.
- `--states home,dialog` checks only the states with these prefixes.
- `--verbose` lists each failure with its colors, its ratio, and its element.
- `--json file` writes all the results to a file.
- `--url` sets the address of Vite. The default is `http://localhost:1420`.
- `TOMO_AUDIT_CHROME` sets the path of a Chromium binary.

A state that the script cannot open shows as `skipped`. The script also
shows the layout shift of each state that moves more than 0.01.

## Bad values

A bad value never stops Tomo. Each problem shows in `tomo config check` and
in the Settings header, and Tomo uses the fallback:

- an unknown theme name uses the default, `catppuccin-frappe`;
- a color that is not `#rgb` or `#rrggbb` is ignored and the base color
  stays;
- an unknown key in `[theme]` or `[terminal]` is a warning and is ignored;
- a `font_size` outside 6 to 72 uses the older key or 13;
- a file that does not parse uses all defaults. `config_set` refuses to edit
  such a file, so fix it by hand first.

`config_set` also refuses a value that has the wrong type for its key (for
example `keybindings.home = 5`), an unknown top-level key, and a value in
place of a table. A refused write does not change the file.

## Tokens

The 14 color keys map one to one onto CSS custom properties on `:root`:
`surface_hover` becomes `--surface-hover`. `app/src/theme.ts` holds the
built-in palettes and `resolveTheme`, which merges the base theme and the
overrides. `applyTheme` sets the variables and
`data-theme="light|dark"`. The xterm theme comes from the same resolved
palette.

Feature CSS reads these tokens and writes no color, no typeface, and no
duration of its own. A theme change therefore reaches every surface. The colors under `[theme]`
win over the theme file. `app/src/WorktreeRow.css` is the
example that a unit test enforces. See [ui.md](ui.md).

`app/src/styles/tokens.css` holds the slab values for the first paint
and derives the short names (`--bg-1`, `--fg-2`, `--line`, `--line-strong`,
and so on) from the tokens. A custom stylesheet later only has to set the
tokens on `:root`. A unit test makes sure that the first-paint values in
`tokens.css` agree with the slab palettes in `theme.ts`.

## Settings view

Most of Tomo is set by asking an agent to edit config.toml. The Settings
view keeps only what earns a click: things you check at a glance, quick
toggles, and recovery when an agent is the broken thing. It opens in the
main area, and the sidebar stays. Open it with ⌘, (`settings` in
`[keybindings]`), the gear in the bottom strip, or `Settings` in the palette.

Each row has a label and a short line under it on the left, and its control
on the right. A change goes to config.toml at once, so there is no Save
button. The head row names the file. Sections:

- **Appearance**: the look (Herdr or Slab, `theme.look`), Follow macOS
  (`theme.name = "system"`), a Dark and a Light row of theme cards (a theme
  from the themes folder has a `yours` tag), Open themes folder, the accent
  (`theme.accent`, with Reset), and zoom (UI state, not in config.toml).
- **Notifications**: `[notifications] desktop`, `sounds` (Chime) and
  `dock_badge`.
- **Keyboard**: a search box and every binding in `[keybindings]`. Click a
  shortcut and press the new keys. A binding must use ⌘, ⌃ or ⌥ (or an F
  key). When another command has the keys, a confirm names that command and
  asks before the two swap.
- **Machines**: This Mac and each machine with its state (round trip, or
  `needs login` in yellow), and a row that adds one by name and SSH target.
- **Integrations**: `editor_command`, and the hooks of each agent:
  `installed` or `not installed` with Install. Hook log opens Diagnostics.
- **Insights**: how long each agent ran in the last seven days, from the
  `agent_started` and `agent_exited` activity, and the agents that did not run.
- **Config file**: the rest of config.toml, read-only, with a bad value in
  yellow and its issue. The nav item shows the issue count.

Keyboard, Machines, Integrations and Config file end with a Copy prompt
block: the exact prompt for an agent and one Copy prompt button. On Config
file you type what you want, and Copy prompt adds the file's path, where the
keys are described, and `tomo config check`. Open file calls `config_open`,
which opens the file with `editor_command`, or with `open -t` when that
fails. The issue count opens Diagnostics on its Config tab.

Palette commands: `Settings`, `Open config file`, `Open themes folder`,
`Look: <name>` and `Theme: <name>` for each theme.

## Daemon calls

| Call          | Params                         | Result |
|---------------|--------------------------------|--------|
| `config_set`  | `key` (dotted, e.g. `theme.accent`), `value` (JSON; `null` removes the key) | the reloaded `Config` |
| `config_open` | none                           | null   |

Event: `config_changed { config }` after a write or a change on disk.
`scripts/torture/config.sh` covers both calls and the file watcher.
