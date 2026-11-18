# Tomo themes

Tomo writes this file on every start. A theme is one CSS file in this folder:
`<name>.css`, where the name has only lowercase letters, digits, and `-`.
Save the file and Tomo shows the change at once. To use a theme, set
`[theme] name = "<name>"` in config.toml, or pick it in Settings or in the
command palette ("Theme: ...").

The first comment of the file names the theme and its scheme:

```css
/* label: Night Owl · scheme: dark */
```

`scheme` is `dark` or `light`. Tomo uses it for the splash and for the slab
colors that a theme does not set.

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

Any other rule in the file applies to the whole app, after Tomo's own CSS. The
built-in graphite theme uses this for rounded panes on a darker ground. Use
the tokens of `app/src/styles/tokens.css`, for example `--radius`,
`--radius-sm`, `--u` (the row unit, 28px), and `--font-ui`. Keep rows on the
28px grid, and do not hide controls: a theme changes how Tomo looks, not what
it does.

The built-in themes are slab-dark, slab-light, graphite, porcelain, moss,
dusk, sand, and contrast. A file here with one of those names replaces it.
