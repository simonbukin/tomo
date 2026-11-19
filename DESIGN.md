# Design

Tomo should feel like a very good Japanese stationery company made a developer
tool.

That means careful, restrained, tactile, and useful. It does not mean
superficially Japanese. There is no kanji as ornament, no paper texture in
routine UI, no red circle, and no stamps. The influence is structural:
proportion, alignment, small marks, label-like metadata, and neat separators.

Tomo is quiet, precise, warm, tactile, small, technical, useful, and lightly
playful. Tomo is not an AI startup, a SaaS dashboard, cyberpunk, a gaming UI,
an enterprise suite, an IDE clone, or a productivity cult. No gradients for
their own sake, no sparkles, no glow, no oversized cards, no pill for every
word.

## Looks

A look is the shape and the density of the app: spacing, row heights,
radii, rules, grounds, faces, and the selection style. Color is separate.
A theme sets the colors and picks a look. Tomo has two looks:

- **herdr**: the direction of this document. Two grounds, soft geometry,
  and a quiet selection. Dusk uses it.
- **slab**: the first look of Tomo. A strict grid of square cells, edge to
  edge, with selection by inversion. `slab-dark`, `slab-light`, and the
  other built-in themes use it. [docs/theming.md](docs/theming.md#looks)
  keeps its rules.

The look tokens are in the look group of `styles/tokens.css`. Their values
there are the slab values. `styles/looks.css` sets the herdr values. Write
feature CSS against these tokens, and a surface follows both looks.

## The grid

- The unit is `--u` (28 px). A row, a button, and a status cell are one
  unit tall. A two-line row or a stat cell is `--u2` (56 px).
- A column head is `--head-h` tall, the tab bar `--tabbar-h`, a tab
  `--tab-h`, and a pane legend `--legend-h`. In herdr they are 38, 36, 28,
  and 30 px.
- Text sits `--inset` (14 px) in from the edge of its column.
- The chrome (`--chrome`: sidebar, heads, tab bar, status bar) is darker
  than the panes. The panes are cards on `--canvas`, `--pane-pad` (8 px)
  from its edge and `--pane-gap` (8 px) apart. A card has `--pane-radius`
  (10 px) and a 1 px frame. The focused card has an accent frame.
- A row in a list is a pill: `--row-inset` (8 px) in from each side,
  `--row-gap` (2 px) from the next row, with `--row-radius` (8 px). Rows
  have no rule between them.
- In herdr, the sidebar and the inspector share one horizontal grid. A row
  has `--lead-pad` (8 px) inside its pill, so the lead column (`--lead`,
  18 px) starts at x=16. Icons, avatars, and agent marks are centred in
  it. Every name and line of text starts on the text edge at x=44, after
  `--lead-gap` (10 px). The trail column ends 16 px from the right edge:
  counts end on it, and the last button of a head is centred in it. A
  section label starts at x=16.
- The sidebar is flat: a space is a room in a house, one level deep. No
  section folds, and there is no chevron and no repository head. The repo
  of a worktree is a quiet word before its branch.
- In herdr, the centre column has one text edge 18 px in: the title in the
  head, the mark of the first tab, the mark of a pane header, and the
  terminal text.
- In herdr, a global view (Home, Settings) is a card on `--canvas`, like a
  pane. A Home section is a run of pill rows in the 8 px inset, with no
  rules.
- Each column starts with its own head row. The sidebar head, the center
  head, and the inspector head line up. The traffic lights sit in the first
  head row; `--traffic-inset` keeps text clear of them.
- A collapsed sidebar is one column of 28 px icon cells. Details go in the
  hover card, not next to the icon.

## Hierarchy

Build hierarchy with alignment, weight, contrast, and a 1 px rule. Add a
container only when those fail.

- Never put a card inside a card.
- A group of related values is a grid with aligned columns, not a box.
- One level of surface is usually enough. Give a row a background on hover,
  not a border and a shadow.

## Color

The chrome is neutral ink on a neutral ground. Color carries status only.

- **Selection is a tint.** The selected row, view, lens, menu item, and
  palette result take `--select-bg` as their background and `--select-fg`
  as their text. In herdr that is the text color at 9% over the ground,
  with the text color unchanged. The active tab is a raised pill with a
  1 px frame (`--tab-active-bg`, `--tab-active-frame`). Hover is a weaker
  tint than the selection. Slab inverts instead.
- **The accent is rare.** It shows on the frame of the focused pane, on a
  focused field, and on the text selection. It never fills a row.
- **Semantic state** is one vocabulary for the whole app: `--working`,
  `--waiting`, `--danger`, `--success`, plus the soft tints `--waiting-soft`
  and `--danger-soft`. In slab, the live mark of an agent or a worktree is one 9px
  SVG with a 3×3 grid of cells: color says what, motion says busy, and a
  pattern tells each still state apart. In herdr, the mark is round: a ring
  that turns while an agent works, a filled dot for a turn that nobody
  looked at (`--done`, blue), a hollow ring for idle, and a dot with a halo
  for an agent that needs you. A line that has room adds a "needs you"
  pill. Lit neighbours make one solid block. Other markers (git, checks, pull requests) are small squares:
  filled for a live state, hollow for a quiet one. See `styles/base.css` and
  `app/src/glyphs.ts`.
- Do not invent a feature status color. If a feature needs a new state, add it
  to the shared vocabulary or map it onto an existing one.
- Every color is a token. `[theme]` in `config.toml` restyles the whole app,
  so a hard-coded color breaks a user's theme. See `docs/theming.md`.

Light and dark are one design with two palettes. Write local CSS against
the tokens and it works in both.

## Shape

- A larger thing gets a larger radius: a badge 5 px (`--radius-sm`), a
  control 6 px (`--control-radius`), a tab 7 px (`--tab-radius`), a row and
  a menu 8 px (`--radius`, `--row-radius`), a pane card 10 px
  (`--radius-md`, `--pane-radius`), a dialog 10 px (`--float-radius`).
  Write the token, never a number, so that slab can keep its square
  corners.
- Rules are 1 px and drawn as inset box shadows, so they take no space and
  never push a row off the grid. Use `--line` for a quiet rule and
  `--line-strong` for a frame. A rule divides the chrome from the work
  area and a head from its list. Space, not a rule, divides rows and
  panes.
- A separator is an element of zero height with a rule, not a margin.
- Most UI is flat. Depth belongs to floating surfaces only: menu, popover,
  dialog, hover preview, toast. Those use `--shadow-pop` or `--shadow-dialog`,
  a 1 px ring and one drop shadow.

## Typography

Four faces, bundled in `app/src/assets/fonts/` under the SIL Open Font
License. Tomo looks the same offline and never flashes a fallback face.

- **Geist** (`--font-ui` in herdr) is the text face: navigation, labels,
  buttons, and body copy, at weight 400 (`--fw-body`). Names and titles
  are 500. In herdr, branch names and paths in the chrome
  (`--font-meta`, `--legend-font`) also use it.
- **Sofia Sans** (`--font-ui` in slab) is the text face of slab, at 500.
- **Sofia Sans Extra Condensed** (`--font-display`, the `.display` class) is
  the display face: a scope name, a greeting, a stat value. Set it heavy and
  in capitals, one or two units tall.
- **Red Hat Mono** (`--mono`) is the technical face: paths, branch names,
  tags, ports, ids, commands, timestamps, and numbers in tables. In herdr,
  ages, counts, locations, and hints use Geist with tabular figures, and
  the mono face stays for commands and file names.
- **Agent marks** are the marks of each agent (Claude Code, Codex, Pi) as
  inline SVG in `app/src/ProcessIcon.tsx`. They fill with `--agent-*`
  tokens. Slab draws them in the text color; herdr in the colors of each
  mark, from the terminal palette.

Terminals do not use `--mono`. They keep the font that `[terminal]` sets in
`config.toml`.

- The scale is `--fs-0` 11 px, `--fs-1` 12 px, `--fs-2` 13 px (the body),
  `--fs-3` 14 px, and `--fs-4` 22 px for a stat value.
- Weight goes to 500 for a name, a head, or a title in herdr, and to 600
  or 700 in slab.
- Labels are lowercase. Numbers use tabular figures so columns line up.
  Nothing in the chrome uses capitals or letter spacing.
- The wordmark is the word `tomo`. The mark is the locked smile in
  `app/src/brandFace.ts`. The splash in `app/index.html` draws the same smile
  and must stay.

## Density

Tomo is compact and information-rich. Do not add whitespace to look modern.

- Space inside a cell is `--sp-1` 4, `--sp-2` 8, `--sp-3` 12, `--sp-4` 16,
  `--sp-5` 24. Space between rows, tabs, and panes is a small gap (2, 3,
  and 8 px), not a rule.
- The sidebar worktree row is a minimal card: a 20px name line, a 16px
  branch line, then groups of 20px lines with 4px between the groups. Every
  height is a multiple of 4.
- The text of a worktree row wraps. It never cuts with an ellipsis, apart
  from the live ticker of a working agent, which keeps to one line so the
  row does not change height with each tool call. The hover card holds what
  the row leaves out.
- A tab is as wide as its title, up to 220 px. Too many tabs shrink to
  72 px, then the tab row scrolls. Only the active tab and the tab under
  the pointer show the close button.

## Motion

Motion confirms a change. It never entertains.

- One curve, `--ease-out` (ease-out cubic, `cubic-bezier(0.33, 1, 0.68, 1)`
  in herdr), and two speeds: `--dur-fast` for press, `--dur-open` 240 ms
  for open, arrival, and the selection block. Hover has no fade in herdr
  (`--dur-hover` is 0). Glyph covers (340 to 460 ms) and
  glyph text (620 and 900 ms) keep their own speeds, set in their modules.
- The selection block glides. The tab bar, the sidebar views, and each
  segmented control hold one `.glide` selection block that `useGlide` in
  `app/src/glide.ts` moves to the selected item. It jumps into place when it
  first appears.
- Dialogs, the palette, and toasts rise 8 px as they fade in. Nothing scales.
- A change of what the centre shows opens through a glyph cover: another
  view, another worktree, another tab, a new split, sleep and wake. Text that
  changes in place decodes. See "Glyph motion" in `docs/ui.md`. Reflow is
  different: a sort change moves the rows that are already there, with
  `useFlip`. Do not animate the arrival of new rows.
- Nothing moves under the pointer. While the pointer moves over the
  sidebar, the rows hold their places; the order catches up after a click,
  a key, or when the pointer leaves. A row does not change height when a
  turn starts or ends.
- Animate `transform`, `translate`, and `opacity` only, plus the size of the
  selection block, and draw covers on their own canvas. This window is full
  of canvases that pay for layout. Nothing that moves may change the size of
  anything else.
- No springs, no bounce, no parallax. Under `prefers-reduced-motion` every
  duration is 0.

## Interaction

Base UI owns interaction. Tomo owns the design. Use the primitives in
`app/src/components/ui/` before you build a menu, dialog, popover, tooltip,
select, or button.

- Every control shows a 2 px ring in `--fg` on `:focus-visible`, drawn
  inside the cell so it never breaks the grid.
- Every icon-only control is an `IconButton` with a label. The label is the
  tooltip and the accessible name.
- A control keeps at least `--hit-min` (28 px) of clickable area, whatever it
  looks like.
- A drop zone is inverted: the target turns `--fg` and names the result.
- Resizing is free. The sidebars and the splits take any width the user
  drags to.
- Keyboard behavior comes from the command registry. See `docs/keyboard.md`.

## Where styles live

```text
DESIGN.md                    this file
app/src/styles/tokens.css    every token, in groups
app/src/styles/base.css      reset, body, text, selection, focus, status dots
app/src/styles/ui.css        the shared primitives
app/src/<feature>.css        one feature, beside its component
```

Plain CSS with a feature namespace: `.wt-*`, `.towns-*`, `.editor-*`,
`.since-*`, `.rail-*`. No CSS Modules, no Tailwind, no CSS-in-JS, no token
compiler. A class name greps, and the inspector names the file.

## Local freedom

**A local surface may be designed freely.** Reuse the shared tokens and
primitives when they help. Do not contort a design merely to avoid writing
local CSS.

**If a local decision proves broadly useful, promote it** into a shared token,
a primitive, or this document. Promote only when it clearly repeats; two uses
are a coincidence, four are a pattern.

The design system exists to make a new surface easy, not to make every
surface the same.

**Tomo is a good default, not a rigid design system.** Every rule here is a
starting point that works, not a law.

**Agents are allowed to change the design.** Restyle a surface, replace a
token value, rewrite a feature CSS file, or propose a new direction in this
document. Keep accessibility, focus behavior, and the semantic state meanings.
Change the rest when you have a reason.

## Themes

A theme is a CSS file in `crates/tomod/themes/` or in the person's themes
folder. It sets the color tokens and the 16 ANSI colors, and it picks a
look with `look:` in its header comment. A theme can also set any look
token itself. `graphite`, `moss`, and `porcelain` add their own shape
layer on the slab look. Write all CSS against the tokens, and a surface
follows every theme and every look without a change.

## Three degrees of freedom

**Core UI** — the sidebar (`Sidebar.tsx`, `styles/sidebar.css`,
`WorktreeRow.css`), Home (`Home.tsx`, `HomeOverview.tsx`, `styles/home.css`), the bottom strip
(`shell/BottomStrip.tsx`, `styles/bottom.css`), and Settings (`Settings.tsx`,
`styles/ui.css`). Neutral, dense, restrained. Shared tokens and standard
primitives only.

**Expressive addons** — Towns (`addons/towns/`, `towns.css`) is the example.
An addon may use a custom layout, stronger local color, SVG, custom motion,
and an unusual type size where it earns it. It must keep accessibility, focus
behavior, the base typefaces unless it overrides them on purpose, and the
semantic state meanings.

**Ceremonial moments** — a rare Town unlock (`.town-reveal` in `towns.css`,
with its own local `--dur-reveal`). A ceremony may break the normal density
and motion rules. Keep them rare, or they stop being a ceremony.

## Exemplars

Read one of these before you design something similar.

```text
dense navigation   app/src/Sidebar.tsx + app/src/WorktreeRow.css
floating UI        app/src/components/ui/menu.tsx, popover.tsx + styles/ui.css
shell chrome       app/src/shell/BottomStrip.tsx + styles/bottom.css, styles/layout.css
dense feed         app/src/HomeOverview.tsx + styles/home.css
playful exception  app/src/addons/towns/Towns.tsx + towns.css
```

## Agent workflow

1. Read this file.
2. Read the component you change.
3. Read its local CSS.
4. Read one exemplar if you need it.
5. Implement locally first.
6. Promote a rule globally only when it clearly repeats.
7. Run the UI.
8. Look at what you made.
9. Fix the obvious inconsistency before you finish.

Do not load every style file into context. Four files are usually enough.

## Visual review

Agents should look at what they made.

When you can run the UI, capture the normal state, the hover and focus states
where they matter, a narrow window, light and dark, and the empty or error
state. Reuse the tooling the repo already has. No snapshot platform is
necessary.

When you cannot run the UI, say so and prove what you can. The built CSS and
the token values show the computed colors, sizes, and durations. A rendered
SVG at real size shows a mark. Then name the claims that still need a human
eye, for example contrast on a real screen, the feel of a motion, and
alignment at a small window width. Do not report a visual claim you did not
check.

## Copy

Brief, plain, specific, warm, slightly dry. `Claude finished.` `App crashed.`
`New terminal`. Not `Claude has successfully completed execution.` Lowercase
labels. No hype, and no excessive anthropomorphism.
