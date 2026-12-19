# Project memory

## Product intent & audience

- "Portal" web app (`portal/web`; no root package.json) serving as an internal control room.
- Key screens: Deploy, Release rollout, Branch creation, Health check — audience is internal operators/engineers managing deploys. Deploy is the most-visited page.

## Brand personality & voice

- "Control room" aesthetic: precise, technical, calm-confidence rather than flashy marketing tone.

## Visual design & UX direction

- Graphite sidebar navigation with teal signal accents; color reserved for run status.
- Near-black primary action buttons; status pills for state.
- Typography: Inter (UI) and JetBrains Mono (monospace/technical).
- Refined cards, forms, and status pills across all pages; hover elevation patterns on rows/cards.
- Supports both light and dark modes; responsive across pages.
- Prefer restrained palette with accent color signaling status; avoid decorative color on primary actions.
- UI optimization plan proposed (may inform future work): skeleton loaders matched to final layouts to avoid CLS; background prewarming of page chunks; summary stat chips above run lists; day grouping with sticky dividers; fixed mono columns for versions/timestamps with middle truncation; animated status pill transitions; aria-live announcements, visible focus rings, keyboard shortcuts; actionable empty states.

## Decisions, constraints & rationale

- Workspace is not a git repo; Bolt's Version History (clock icon in header) is the restore mechanism — no git pull workflow.
- Build from `portal/web`; root-level install/build commands fail by design (no root package.json) — this terminal error is expected.
- Production output must be rebuilt after changes; portal serves the built interface when started.

## Open questions & assumptions

- Assumption: "latest from git" referred to recent redesign work already present locally; no remote was ever connected.
- Unconfirmed whether the user wants git integration added in the future.
- UI optimization plan not yet confirmed by user; priority order (perceived performance + list density first) awaits approval.