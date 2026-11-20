# Tomo themes

Tomo writes this file on every start. A theme is one CSS file in this folder:
`<name>.css`, where the name has only lowercase letters, digits, and `-`.
Save the file and Tomo shows the change at once. To use a theme, set
`[theme] name = "<name>"` in config.toml, or pick it in Settings or in the
command palette ("Theme: ...").

The first comment of the file names the theme, its scheme, and its look:

```css
/* label: Night Owl · scheme: dark · look: herdr */
```

`scheme` is `dark` or `light`. Tomo uses it for the splash and for the slab
colors that a theme does not set.

`look` is `slab` (the default) or `herdr`. The look is the shape and the
density of the app, apart from color. Slab is square cells edge to edge,
with selection by inversion. Herdr is pill tabs and rows, panes as rounded
cards on a darker ground, and a tint for the selection. Any colors work
with either look.

## Colors

Set the 14 color tokens on `:root`. Each one is optional, and each value must
be a hex color (`#rgb` or `#rrggbb`):

```css
:root {
  --bg: #17191d;            /* the ground of the window and the terminals */
  --surface: #242629;       /* a raised surface, a light hover */
  --surface-hover: #2c2e31; /* menus, row hover */
  --fg: #eeeeef;            /* text */
  --fg-muted: #98999b;      /* secondary text */
  --fg-faint: #696a6d;      /* labels, icons */
  --border: #2d2f32;        /* 1px rules */
  --border-strong: #38393d;
  --accent: #96b2d7;        /* focus, selection */
  --accent-soft: #394454;   /* selection ground, terminal selection */
  --working: #e5c07b;       /* an agent works */
  --waiting: #f0705f;       /* an agent needs you */
  --danger: #f0705f;
  --success: #a6bd91;
}
```

A color under `[theme]` in config.toml wins over the theme.

## Terminal colors

Set all 16 of `--ansi-0` (black) to `--ansi-15` (bright white), or none. With
none, terminals use xterm's colors.

## Shape

Any other rule in the file applies to the whole app, after Tomo's own CSS. To
change one part of a look, set its token on `:root`, for example
`--pane-radius: 4px;`, `--tab-radius: 0;`, `--row-gap: 0;`, or
`--font-ui: "Inter", sans-serif;`. The look tokens are in the look group of
`app/src/styles/tokens.css`: `--chrome` and `--canvas` (the grounds),
`--select-bg` and `--select-fg`, `--head-h`, `--tabbar-h`, `--tab-h`, the
`--row-*`, `--tab-*`, and `--pane-*` tokens, `--term-pad`,
`--control-radius`, `--float-radius`, `--font-meta`, and `--fw-body`. Keep a row
or a control at least 28px tall, and do not hide controls: a theme changes how Tomo looks, not what
it does.

The built-in themes are catppuccin-frappe (the default), slab-dark, slab-light,
graphite, porcelain, moss, dusk, sand, and contrast. A file here with one of those names replaces it.
