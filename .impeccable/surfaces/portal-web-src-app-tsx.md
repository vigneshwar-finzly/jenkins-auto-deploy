---
version: 2
slug: "portal-web-src-app-tsx"
primary_target: "portal/web/src/App.tsx"
related_targets: []
---

## Scope
Whole portal UI (Deploy, Release rollout, Branch creation, Health check). Mode: Operate. Behaviour, markup roles and accessibility unchanged by the restyle.

## Direction contract
DIRECTION CHANGE: the stage-manager prompt-book direction (dark console bar, Barlow, green GO key, square corners) was replaced at the user's request by the Zelle bolt reference (D:\bolt\zelle bolt), keeping the cue-strip structure.
THESIS: A deploy is a cue. Runs stay numbered cue strips (gutter lamp over a Q-number, Build then Deploy pipeline, status pill), now in a soft light workspace.
OWN-WORLD: Pale slate ground, white header, white cards with 16px radii and hairline borders, Inter plus JetBrains Mono for ids and versions, pill badges, violet (#7c3aed) as the single accent for action, selection and focus. Green, amber and red appear only as run state. Dark mode in slate and violet with the same tokens.
STORY: The engineer sees at a glance which cues are standing by, live, done or failed, and starts routine work with one violet primary button; risky actions open a dialog that restates exactly what will run.
FIRST VIEWPORT: White header with sentence-case tabs and a soft violet current-tab pill; left a white form card (labelled fields, segmented mode switch, violet primary button at its foot); right a list of run cards, each with a gutter cell (lamp + Q-number), app/route, Build and Deploy nodes, status pill, menu.
FORM: Cue-strip run list in a Zelle-bolt-style soft light UI.
FINISH: documented in DESIGN.md and .impeccable/design.json, regenerated from the shipped styles.css and main.tsx.
