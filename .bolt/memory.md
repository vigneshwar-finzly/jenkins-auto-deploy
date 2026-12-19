# Project memory

## Product intent & audience

- Project is a "portal" web app (source lives in `portal/web`; no root package.json) used as an internal control room.
- Key screens: Deploy, Release rollout, Branch creation, Health check — audience appears to be internal operators/engineers managing deploys.

## Brand personality & voice

- "Control room" aesthetic: precise, technical, calm-confidence rather than flashy marketing tone.

## Visual design & UX direction

- Graphite sidebar navigation with teal signal accents; color reserved for run status.
- Near-black primary action buttons; status pills for state.
- Typography: Inter (UI) and JetBrains Mono (monospace/technical).
- Refined cards, forms, and status pills across all pages.
- Supports both light and dark modes; responsive across pages.
- Prefer restrained palette with accent color signaling status; avoid decorative color on primary actions.

## Decisions, constraints & rationale

- Workspace is not a git repo; Bolt's Version History (clock icon in header) is the restore mechanism — no git pull workflow.
- Project must be built from `portal/web`; root-level install/build commands fail by design (no root package.json) — this terminal error is expected.
- Production output must be rebuilt after changes; portal serves the built interface when started.

## Open questions & assumptions

- Assumption: "latest from git" referred to recent redesign work already present locally; no remote was ever connected.
- Unconfirmed whether the user wants git integration added in the future.