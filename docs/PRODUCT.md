# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
Existing codebase: React 18 + TypeScript + Vite (portal/web), framer-motion for motion, plain CSS custom properties. Served by a zero-dependency Node server on port 5173. No external assets or CDNs.

## Users
Release / DevOps engineers at Finzly, on their own Windows laptops, running the portal locally against jenkins.finzly.net (Microsoft Entra SSO). Long working sessions, often during release windows. Confirmed by the user. Priority is equal across all four pages.

## Product Purpose
Turns the manual Jenkins routine (trigger a branch build, wait, copy the snapshot version, open the deploy job, pick project and environment, deploy) into one click. Also: build only, deploy an existing snapshot, restart an app, bulk Release rollout of one release branch across many apps, branch lock/unlock, release-branch creation, and a Health check of every app's /ping in an environment. Success: fewer mistakes and less waiting during releases, with live progress that can be trusted.

## Positioning
A local, single-user control surface over Jenkins that shows the whole build-to-deploy pipeline of every run live, and guards risky actions (abort, bulk rollout, release-branch creation) with explicit confirmation.

## Operating Context
Runs on the user's machine as the user's Jenkins identity; talks only to the local server. Runs progress through Build then Deploy stages; rollouts hold many runs with limited concurrency; queues, retries, abort and "Start now" exist. Light/dark follows the OS.

## Capabilities and Constraints
All current features must remain: Deploy (Build branch / Existing snapshot / Restart), Release rollout (6 modes), Branch creation, Health check, recent runs with search/filter, per-run log, copy version, abort/retry. Keyboard and screen-reader accessibility must be preserved (ARIA combobox, dialogs, menus). No external fonts or assets (offline-capable, system fonts only). Hash routing (#deploy, #rollout, #branches, #health) must keep working.

## Brand Commitments
None beyond the product name "Build & Deploy". The user asked for a total visual change and delegated the direction ("surprise me, bold"); a typical blue-SaaS look is explicitly not wanted.

## Evidence on Hand
Mock Jenkins (portal/dev/mock-jenkins.js) for realistic demo data. No logos or brand assets.

## Product Principles
1. State is the content: what is running, queued, failed or done must be readable at a glance.
2. Risky actions are deliberate; routine ones are one step.
3. Density with calm: many apps and runs on screen without noise.
4. Never block the task for expression.
