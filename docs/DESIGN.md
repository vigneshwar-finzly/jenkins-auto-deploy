---
name: Build & Deploy
description: A soft light Jenkins workspace in the Zelle bolt style: white rounded cards, Inter, one violet accent, colour for run state only.
colors:
  desk: "#f8fafc"
  paper: "#ffffff"
  paper-2: "#f8fafc"
  hover: "#f1f5f9"
  rule: "#e2e8f0"
  rule-strong: "#b4bfce"
  ink: "#0f172a"
  ink-2: "#475569"
  ink-3: "#64748b"
  accent: "#7c3aed"
  accent-hover: "#6d28d9"
  accent-text: "#6d28d9"
  accent-soft: "#f5f3ff"
  accent-soft-2: "#ede9fe"
  accent-off: "#c4b5fd"
  on-mark: "#4c1d95"
  go: "#059669"
  go-hover: "#047857"
  go-soft: "#ecfdf5"
  go-solid: "#10b981"
  stby: "#b45309"
  stby-soft: "#fffbeb"
  stby-solid: "#f59e0b"
  hold: "#be123c"
  hold-soft: "#fff1f2"
  hold-solid: "#e11d48"
typography:
  headline:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "15.5px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "14.5px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "13.5px"
    fontWeight: 500
    lineHeight: 1.2
  button:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, Cascadia Mono, Consolas, monospace"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.7
rounded:
  xs: "8px"
  sm: "12px"
  md: "16px"
  xl: "20px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "14px"
  lg: "22px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "#ffffff"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    height: "48px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-primary-disabled:
    backgroundColor: "{colors.accent-off}"
    textColor: "#ffffff"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "42px"
    padding: "0 20px"
  button-danger:
    backgroundColor: "{colors.hold-solid}"
    textColor: "#ffffff"
    rounded: "{rounded.sm}"
    height: "42px"
  input-field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "44px"
  card:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.md}"
    padding: "24px"
  topbar:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    height: "64px"
  status-pill:
    rounded: "{rounded.pill}"
    height: "26px"
    padding: "0 11px"
  tag:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent-text}"
    rounded: "{rounded.pill}"
    height: "24px"
    padding: "0 10px"
---

# Design System: Build & Deploy

## Overview

**Creative North Star: "The Soft Light Workspace"**

The direction was replaced at the user's request by the Zelle bolt reference (`D:\bolt\zelle bolt`): a calm, light, friendly workspace. White rounded cards sit on a pale slate ground under a white header. Slate neutrals carry all text and structure; one violet accent (#7c3aed) marks the primary action, selection, focus and the current tab. Green, amber and red are kept for run state only. The cue-strip structure of the run list survives from the earlier build: each run is a card with a gutter cell holding a state lamp over its Q-number, then app and route, a Build then Deploy pipeline, a status pill and a menu.

The feel is soft and attentive to detail: 8 to 20px radii, pill badges, hairline slate borders, small soft shadows, violet focus rings, tabular numerals, JetBrains Mono for ids and versions. Dark mode follows the OS in slate and violet with the same tokens re-pointed.

**Key Characteristics:**
- Slate neutrals; violet is the single accent; green, amber, red only report state.
- Inter for everything readable, JetBrains Mono for ids, versions, counts and the log.
- White rounded cards with a hairline border and a faint shadow; real depth only for floating layers.
- One violet primary button per form; risky actions go through a dialog that restates what will run.

## Colors

Slate neutrals with one violet accent and three state hues, each in text, soft and solid tones.

### Primary
- **Violet** (`accent` #7c3aed, hover `accent-hover` #6d28d9, text `accent-text` #6d28d9, tint `accent-soft` #f5f3ff, selected tint `accent-soft-2` #ede9fe, disabled `accent-off` #c4b5fd): primary button, segmented thumb, checked boxes and radios, focus border and ring, current tab, selected combobox option, menu hover, tags, count badge, links, text selection (`on-mark` #4c1d95 on tint).

### Secondary
- **Run Green** (`go` #059669 text, `go-hover` #047857, `go-soft` #ecfdf5, `go-solid` #10b981): success pill, done lamp and node, up health rows, copy confirmation.
- **Standby Amber** (`stby` #b45309 text, `stby-soft` #fffbeb, `stby-solid` #f59e0b): queued or running work, pulsing lamp, in-progress rail.
- **Hold Red** (`hold` #be123c text, `hold-soft` #fff1f2, `hold-solid` #e11d48): failed or interrupted, errors, invalid fields, destructive buttons.

### Neutral
- **Desk** (#f8fafc) page ground; **Paper** (#ffffff) cards, header, menus, inputs; **Paper 2** (#f8fafc) gutter cells, plan blocks, group heads; **Hover** (#f1f5f9) segmented track, row hover, route chip.
- **Rule** (#e2e8f0) hairlines; **Rule Strong** (#b4bfce) control borders and idle lamps.
- **Ink** (#0f172a), **Ink 2** (#475569), **Ink 3** (#64748b): text ramp.

### Named Rules
**The One Accent Rule.** Violet is the only non-state colour. It marks action, selection, focus and the current place; it is never used for status.
**The State-Only Hue Rule.** Green, amber and red mean done, standby and failed, nothing else.
**The Token Rule.** Dark mode re-points the same custom properties (desk #020617, paper #0f172a, ink #e2e8f0, accent-text #c4b5fd, go #34d399, stby #fbbf24, hold #fda4af); use a token in components whenever one exists.

## Typography

**Sans Font:** Inter 400/500/600/700 (ui-sans-serif, system-ui, Segoe UI fallback)
**Mono Font:** JetBrains Mono 400/500 (Cascadia Mono, Consolas fallback)

Both are bundled through @fontsource latin subsets in `main.tsx`; no CDN. Body is 14.5px/1.5 with tabular numerals globally and antialiased rendering.

**Character:** One friendly sans in sentence case with tight tracking on headings, set against a technical mono for anything the user might copy.

### Hierarchy
- **Headline** (600, 17px, 1.2, -0.01em): card and list headings. Health group 16px, dialog 18px, fatal 22px.
- **Title** (600, 15.5px, 1.25, -0.01em): run app name, rollout title. Brand 18px/700, -0.02em.
- **Body** (400, 14.5px, 1.5): form text, rows. Notes and hints 13px in ink-3.
- **Label** (500, 13.5px): field labels; section titles 600 13.5px; tabs 14px/500 (600 when current); pills 12.5px/500; tags 12px/500.
- **Button** (600, 15px): primary button; secondary 14px/500.
- **Mono** (12 to 13.5px): versions, Q-numbers, counts, URLs, connection chip, log (12px/1.7).

### Named Rules
**The Copyable Rule.** Any id, version, build number, URL or count is mono; everything else is Inter.

## Layout

Page container max 1480px, padding 22px 24px; header 64px tall, sticky. The Deploy, Rollout and Branches pages use a two-column grid: a 384px form card and a flexible run list, 22px gap. On windows over 1080px wide and 760px tall the page fits the viewport and only the run list (and the apps list) scrolls; below 1080px the columns stack. Run row grid: 70px gutter, app/route, pipeline, 160px status, 36px menu; it reflows at 1240px and 780px (pipeline drops to a second row) and again at 640px (gutter 62px, tabs scroll, brand name hides). Spacing is a hand-tuned 4/6/8/10/14/22px rhythm; form cards pad 24px, rows 8 to 12px with hairline separators.

Pages stay mounted and fade in (.26s, 8px rise). Reduced-motion zeroes animation and transition durations.

## Elevation & Depth

Tonal and light: white cards on a pale ground, separated by a 1px rule and a faint shadow. Floating layers lift further.

### Shadow Vocabulary
- **Card** (`--shadow-sm`: `0 1px 2px rgba(15,23,42,.06)`): resting cards and secondary buttons. Run and rollout cards gain `0 6px 18px rgba(15,23,42,.07)` on hover.
- **Pop** (`--shadow-pop`: `0 16px 40px rgba(15,23,42,.16), 0 2px 6px rgba(15,23,42,.08)`): combobox list, menus, dialogs, toasts. Scrim is slate-900 at 50%.
- **Primary glow** (`0 1px 2px rgba(124,58,237,.3), 0 4px 12px rgba(124,58,237,.18)`): the violet primary button only.

**The Quiet Lift Rule.** Resting surfaces carry at most the card shadow; stronger shadows mean the layer floats or is hovered.

## Shapes

Soft and rounded. Radii: 16px cards, 20px dialogs, 12px inputs, buttons, menus and plan blocks, 8 to 10px icon buttons, menu items, checkboxes (6px) and version chips, 999px pills, tags, count badges and the connection chip. Lamps, radio rings and avatars are circles; pipeline nodes are 8px rounded squares (dashed outline when idle, solid when done). Borders are 1px slate hairlines (rule for structure, rule-strong for controls). Disabled inputs fill with hover tone; an aborted lamp is hatched.

## Components

### Buttons
- **Primary:** full-width 48px, violet, white 15px/600, radius 12px, violet glow; hover accent-hover; active scales .985; disabled accent-off with no glow.
- **Secondary:** 42px, white, 1px rule-strong, 14px/500, card shadow; hover hover-tone. `is-primary` fills violet, `is-danger` fills hold-solid.
- **Link button:** accent-text, 600, underline in rule-strong that darkens on hover. **Icon button:** 32px, 10px radius, transparent, ink-3, press scales .92.
- Focus everywhere: 2px violet outline, 2px offset.

### Inputs / Fields
- Shell 44px, white fill, 1px rule-strong, radius 12px, label above in 13.5px/500 ink-2. Focus: violet border plus 4px `accent-ring` halo. Disabled: hover-tone fill. Invalid: hold-solid border.
- Combobox list: white, 1px rule, pop shadow, 6px padding; selected option is accent-soft-2 with accent-text; search matches use a soft violet underline fill.
- Checkboxes (18px, 6px radius) and radios (18px ring) fill violet when checked; segmented switch is a hover-tone track with a violet thumb.

### Navigation
- White header, 64px, bottom hairline. Brand tile (34px, 11px radius, violet) and 18px bold name; tabs 14px/500 in ink-2 with a soft violet pill behind the current tab (accent-text, 600); mono connection chip in a pill; avatar circle in accent-soft-2. Skip link present.

### Run card (signature)
- White card, 16px radius. Gutter cell (paper-2, right rule) holds a 13px lamp over a mono Q-number. Lamp: hollow idle, amber pulsing running, green success, red with halo failed, hatched aborted. Middle: app name, route in ink-2 with the environment in a pill chip. Pipeline: two 24px rounded nodes on a 3px rail filled green or amber. Right: status pill and relative time, then the action menu. Rollouts reuse the card with a 4px segmented progress bar and an expandable per-app table.
- Status pill: 26px, fully rounded, soft tint, text tone, 32 to 35% solid border; pending and aborted are neutral.

### Overlays
- Dialog: 500px, 20px radius, 40px violet-tint icon tile (red when destructive), 18px/600 title, body indented 54px, actions right-aligned. Toasts: slate-800 fill, 14px radius, bottom right. Menu items round to 9px and highlight accent-soft; danger items highlight hold-soft.

### Log and health
- Run log is a slate-900 mono panel with 12px radius. Health rows: 22px state icon, app and mono URL, mono result; groups headed by a hairline.

## Do's and Don'ts

### Do:
- **Do** use violet for the primary action, selection, focus and current tab, and nothing else.
- **Do** reserve green, amber and red for run and health state.
- **Do** set text in Inter sentence case and ids, versions and counts in JetBrains Mono.
- **Do** use the declared tokens (`--accent`, `--go-solid`, `--hold`, `--radius*`) so dark mode follows.
- **Do** keep radii on the 8/12/16/20px steps and pills at 999px; borders 1px slate hairlines.
- **Do** show focus as a 2px violet outline or a 4px violet halo on fields.
- **Do** prefix state modifiers with `is-` (`is-running`, `is-ok`).

### Don't:
- **Don't** return to the dark-console look: no near-black header, no condensed uppercase legends, no square corners (the user replaced that direction).
- **Don't** use colour for decoration; a green, amber or red element must report state.
- **Don't** add a second accent hue next to violet.
- **Don't** load fonts or assets from a CDN; fonts come from @fontsource.
- **Don't** reference tokens that are not declared in `:root`.

Not canonized (defects the build carries): the brand tile's hard-coded violet gradient and glow, hard-coded slate hexes in the log panel and toast, and the stale `--font-cond` alias and "condensed caps" comments left in `styles.css`.
