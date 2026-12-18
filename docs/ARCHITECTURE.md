# Architecture

How the Build & Deploy portal is put together, how it talks to Jenkins, and what happens step by step for each
kind of run. File references are to `portal/server.js` and `portal/web/src/` (the React UI) unless stated.

## 1. The big picture

```mermaid
flowchart LR
    U[User's browser<br/>React UI] -- "HTTP JSON<br/>localhost:5173" --> S[Portal server<br/>server.js on Node]
    S -- "Jenkins REST API<br/>HTTPS + Basic auth (user ID + API token)" --> J[(jenkins.finzly.net)]
    S -- "read / write" --> R[(runs.json + rollouts.json<br/>history)]
    S -- "read at startup" --> C[(portal.config.json)]
    J --> B[Build jobs<br/>BankOS/Builds/&lt;project&gt;/&lt;branch&gt;]
    J --> D[Deploy job<br/>BankOS/Deployments/Dev-Test/k8s-dev-test-deployment]
```

- **Frontend** (`web/`): a React + TypeScript single-page app (Vite, framer-motion for transitions), built into
  `dist/` and served by `server.js` on the same port. No external assets or CDNs. Talks only to the local server,
  never to Jenkins directly (that would need the token in the browser and hit CORS).
- **Backend** (`server.js`): Node built-ins only (`http`, `fs`, `path`, `crypto`, global `fetch`). It serves the
  built UI from `dist/`, proxies read-only Jenkins lookups, and runs the build → deploy orchestration in the background.
- **Jenkins**: the source of truth. The portal stores nothing about Jenkins except its own run history.

Everything runs on the user's machine as the user's Jenkins identity.

## 2. Components

### Backend: `server.js`

| Section | Responsibility |
|---|---|
| Config + auth (top) | Loads `portal.config.json` (BOM-tolerant), reads `JENKINS_USER` / `JENKINS_TOKEN`, builds the Basic auth header. `JENKINS_URL` env var overrides the URL (used for the mock). |
| `jobPath`, `branchJobPath` | Turn `["BankOS","Builds","proj"]` into `job/BankOS/job/Builds/job/proj`. Branch names are encoded twice (see §5). |
| `jenkins(method, path, body)` | The single HTTP client for Jenkins. Retries **GET only** on network errors and 5xx; turns Jenkins HTML error pages into one-line messages. |
| `getJson(path, tree)` | `GET <path>/api/json?tree=…`. Every read uses a `tree` filter so responses stay small. |
| `getMeta` | Build project list, deploy-job parameter definitions, current user name. |
| `getBranches` | Branch jobs of a multibranch project with last / last successful / next build numbers. |
| `getBuildParams` | Parameter definitions of one branch job (the Jenkinsfile checkboxes). |
| `snapshotFor(branch, n)` | Applies `snapshotFormat` → `feature-PM-42507.12.SNAPSHOT`. |
| `startRun(input)` | Validates a request, creates the run record, starts `execute()` **without awaiting it**, returns immediately. |
| `execute(run)` | The orchestration: resolve or build the snapshot, then deploy (§4). |
| `runJob(run, …)` | Trigger one Jenkins job, follow it through the queue, poll until it finishes. Counts status checks per stage. |
| `nextPollDelay(build)` | Picks the wait before the next status check from Jenkins' estimated duration (§5 Polling). |
| `loadRuns` / `saveRuns` / `log` | Persist runs to `runs.json`, append timestamped log lines. |
| `persist(file, data)` | Serialized, coalesced JSON writes per file, so concurrent saves (rollout apps finishing together) can't corrupt it. |
| `createRun` / `addRun` / `startRun` | Validate and build a run record / store it / store and start it. Rollouts create all runs first, then start them. |
| `getBranchIndex` / `getReleaseBranches` / `getReleaseApps` | Release discovery for the rollout page (§4a), with short server-side caches. |
| `prepare` / `deployStep` / `fail` / `finish` | The two phases of a run (produce snapshot, deploy it) and their shared failure/finish bookkeeping. `execute()` = both phases back to back. |
| `startRollout` / `runRollout` / `semaphore` | Create one run per app; run builds and deploys through two independent FIFO semaphores (`rolloutBuildConcurrency`, `rolloutDeployConcurrency`). |
| HTTP router (bottom) | `serveUi()` serves `dist/` (hashed assets immutable, `index.html` never cached, nothing outside `dist/`) and the `/api/*` endpoints (§3). Binds to `127.0.0.1` only. |

### Frontend: `web/src`

| File | Responsibility |
|---|---|
| `main.tsx`, `App.tsx` | Mounts the app. `App` = top bar (sliding tab highlight, Jenkins status, user), hash routing (`#deploy` default, `#rollout`, `#branches`, `#health`), and the pages. A page is mounted the first time it is opened and then kept hidden, so its form and selection survive tab switches. Each page is a lazy chunk. An error boundary prevents a blank screen. |
| `lib/data.tsx` | `PortalProvider`: loads `/api/meta` once and polls `/api/runs` + `/api/rollouts` (every 3 s while something runs or waits, 15 s idle, 20 s in a background tab; local server only, never Jenkins). Unchanged runs keep their object identity so cards don't re-render. `useNow()` = shared clocks for live "Running · 1m 20s" / "3m ago". |
| `lib/api.ts`, `format.ts`, `storage.ts`, `types.ts` | Fetch wrapper (JSON content type on every POST), formatting and naming helpers (`snapshotFor` mirrors `server.js`), `localStorage` helpers, API types. |
| `ui/` | Design-system pieces: `Icon` (one stroke family), `Combobox` (ARIA 1.2 searchable select), `ActionMenu` (portal popover, flips upward), `feedback` (`useFeedback().confirm()` dialog with inert background and focus return, toasts, copy buttons), `primitives` (checkbox, radio, `Collapse`, notices, skeletons, empty state). |
| `components/` | `RunCard` (Build → Deploy stepper, status pill, version chip, ⋮ menu, log), `RolloutList` (rollout / branch-creation cards joined with their runs), `Checklist` (grouped app list with all/some/none group checkboxes), `BuildOptions` (the branch job's parameters, generic), `shared` (abort / retry hooks, list-item motion). |
| `pages/` | `DeployPage` (Build branch / Existing snapshot / Restart + runs list), `RolloutPage`, `BranchesPage`, `HealthPage`. Same API calls and request bodies as the old single-file UI. |
| `styles.css`, `app.css` | CSS custom-property tokens (dark mode via `prefers-color-scheme`) and component styles; `app.css` adds motion, dialog and toast styles. |

Confirmations are real dialogs: aborting a run or rollout, starting a rollout (shows branch, mode, environment and apps) and
creating release branches (shows the exact quoted values). The old two-click "armed" button and `confirm()` prompts are gone.

Browser `localStorage` (per user, convenience only): `buildProject`, `lastBranch` (per project), `env`,
`snapshotSource`, and for the rollout page `rolloutBranch`, `rolloutEnv`, `rolloutMode`, `rolloutApps`.

## 3. Portal HTTP API (browser ↔ server)

| Method + path | Purpose | Jenkins calls behind it |
|---|---|---|
| `GET /` | The UI page | none |
| `GET /api/meta` | Projects, environments, deploy parameter names, snapshot format, user | `BankOS/Builds` jobs; deploy job parameter definitions; `/me` |
| `GET /api/branches?project=` | Branches of a project, newest first, with last / last successful / next build | multibranch project `jobs[…]` |
| `GET /api/build-params?project=&branch=` | Branch job parameters (name, type, description, default) | branch job parameter definitions |
| `GET /api/runs` | Run history (newest first, max 200) | none (in-memory) |
| `POST /api/runs` | Start a run (body below); returns the run with `201` | starts `execute()` in background |
| `GET /api/release-branches[?refresh=1]` | Release branches with app counts, most apps first | one folder call listing every project's branch names (cached 2 min) |
| `GET /api/release-apps?branch=[&refresh=1]` | Apps having that branch, with last / last successful / next build | one branch-job call per app, 6 at a time (cached 30 s) |
| `GET /api/rollouts` | Rollout history (newest first, max 20) | none (in-memory) |
| `GET /api/health/config` | Health check envs, URL template and the appGroups with each app's context path | none (`health-endpoints.json`) |
| `GET /api/health/ping?env=&app=` | Pings one app, returns `{ok, status, ms, error, url}` | none; one GET to the app's ping URL |
| `POST /api/rollouts` | `{branch, env, mode: "latest"\|"build", apps: [...]}` → creates one run per app, returns the rollout with `201` | starts `runRollout()` in background |
| `POST /api/runs/<id>/start` | Start now: a rollout app waiting for a build or deploy slot skips the queue; `400` if it is no longer queued | the skipped phase starts immediately |

`POST /api/runs` body:

```json
{
  "buildProject": "galaxy-payment-template",
  "branch": "feature-PM-42507",
  "env": "dev4",
  "deployProjectName": "galaxy-payment-template",
  "buildParams": { "SKIP_UI_BUILD": true, "TRIVY_ENABLED": false },
  "buildOnly": false,
  "latestFromBranch": false,
  "snapshot": ""
}
```

The three modes are selected by these fields:

| Mode | `snapshot` | `latestFromBranch` | `buildOnly` | needs `env` |
|---|---|---|---|---|
| Build & deploy | empty | false | false | yes |
| Build only | empty | false | true | no |
| Deploy latest from branch | empty | true | false | yes |
| Deploy typed version | set | false | false | yes |

Validation errors return `400 {error}`; Jenkins failures during lookups return `502 {error}`.
`POST` requires `Content-Type: application/json`, which makes browsers send a CORS preflight that this server
never approves, so no other website can trigger a deploy through it.

## 4. Run flows

### Build & deploy

```mermaid
sequenceDiagram
    autonumber
    participant UI as Browser (React UI)
    participant S as server.js
    participant J as Jenkins
    UI->>S: POST /api/runs {project, branch, env, buildParams}
    S->>S: startRun: validate, create run {status: running}, save
    S-->>UI: 201 run (UI starts 3 s polling of /api/runs)
    S->>J: GET branch job api/json (parameter definitions)
    S->>J: POST branch job /buildWithParameters (checkbox values)
    J-->>S: 201 Location: /queue/item/N/
    loop 2 s, backing off ×1.5 up to 15 s, until it has an executable
        S->>J: GET /queue/item/N/api/json
    end
    loop adaptive (10–60 s, see §5 Polling) until building=false
        S->>J: GET <build url>/api/json (building, result, timestamp, estimatedDuration)
    end
    S->>S: result SUCCESS → snapshot = snapshotFor(branch, build #)
    S->>J: POST deploy job /buildWithParameters (APPLICATION_NAME, ENVIRONMENT, DEPLOY_VERSION)
    Note over S,J: same queue → poll loop for the deploy build
    S->>S: status = success, save runs.json
    UI->>S: GET /api/runs (poll) → renders final state
```

If the build result is anything but `SUCCESS` the run fails and **the deploy is never triggered**.

### Build only

Same as above up to the snapshot; then `status = success` with log line "Build only: deploy skipped". The deploy
step is drawn as "Not requested".

### Deploy latest from branch

```mermaid
sequenceDiagram
    participant S as server.js
    participant J as Jenkins
    S->>J: GET branch job api/json?tree=lastSuccessfulBuild[number]
    J-->>S: { lastSuccessfulBuild: { number: 15 } }
    S->>S: snapshot = feature-PM-42507.15.SNAPSHOT, sourceBuildNumber = 15
    S->>J: POST deploy job /buildWithParameters …
    Note over S,J: queue → poll → success/fail
```

The lookup happens when the run starts on the server, not from the page's cached branch data, so a build that
finished after the page loaded is used. The UI shows the build step as "Reused #15".

### Deploy typed version

Skips straight to the deploy job with the given `DEPLOY_VERSION`.

## 4a. Release rollouts

A rollout is a thin record that groups ordinary runs; all Jenkins work goes through the same `execute()` as
single runs.

```mermaid
sequenceDiagram
    autonumber
    participant UI as Release rollout page
    participant S as server.js
    participant J as Jenkins
    UI->>S: GET /api/release-branches
    S->>J: GET Builds/api/json?tree=jobs[name,jobs[name]]  (all projects + branch names, one call)
    S-->>UI: [{name: "release-7.0.0.0", apps: 114}, …]
    UI->>S: GET /api/release-apps?branch=release-7.0.0.0
    loop each app with that branch, 6 in parallel
        S->>J: GET Builds/<app>/<branch>/api/json?tree=nextBuildNumber,lastBuild[…],lastSuccessfulBuild[…]
    end
    S-->>UI: [{project, lastSuccessfulBuild, nextBuildNumber, …}]
    UI->>S: POST /api/rollouts {branch, env, mode, apps}  (after two-click confirm)
    S->>S: validate every app, create N runs {status: pending, rolloutId}, save both files
    S-->>UI: 201 rollout
    par build queue (rolloutBuildConcurrency, 4)
        S->>J: prepare(run): build the branch (or, Latest snapshot, look up the last successful build)
        Note over S: build slot released as soon as prepare() returns
    and deploy queue (rolloutDeployConcurrency, 4)
        S->>J: deployStep(run): trigger deploy job, poll until done
    end
    S->>S: rollout.finishedAt, save
```

Each app runs `prepare()` under a build-slot semaphore, releases the slot, sets `waitingForDeploy`, then runs
`deployStep()` under a separate deploy-slot semaphore. Both semaphores queue FIFO, so builds start in the order apps
were chosen and deploys in the order builds finished. A finished build never holds a build slot while its deploy waits
or runs. Single (non-rollout) runs call the same two phases back to back via `execute()`. Each phase has its own
`timeoutMinutes` deadline.

**Start now** (`POST /api/runs/<id>/start`, the button on a queued rollout row) calls `semaphore.startNow(id)` on the
rollout's build queue (app `pending`) or deploy queue (`waitingForDeploy`): the app leaves the wait list and takes an
extra slot above the limit. `release()` decrements first and hands slots on only while the count is under the limit, so
the rollout drops back to its normal concurrency as the extra work finishes. The queues exist only in memory for running
rollouts (`rolloutQueues`); after a restart there is nothing to start.

- **Branch filter and order:** `rolloutExtraBranches` (default `["develop"]`) are listed first and flagged `pinned`.
  Then `releaseBranchPattern` (default `^release-\d+(\.\d+)+$`) keeps versioned releases and drops one-off branches,
  ordered by app count, then version, so the org-wide release (e.g. `release-7.0.0.0`, 114 apps) leads rather than a
  single-app test branch like `release-11.0.0.0`. The UI's default selection skips pinned branches.
- **Eligibility:** in Latest snapshot mode an app needs a `lastSuccessfulBuild`; the version is still resolved again
  on the server when that app's run starts, so builds finishing in between are picked up.
- **Isolation:** each app is an independent run; one failing doesn't stop the others. The rollout's status is derived in
  the UI from its runs (running if any are pending/running, else failed if any failed, else succeeded).
- **Load:** discovery is one names-only folder call plus one small call per app (cached); execution is bounded by the
  build and deploy limits and uses the same adaptive polling as single runs.

`rollouts.json` record:

```json
{ "id": "3f9a1c02", "branch": "release-7.0.0.0", "env": "dev4", "mode": "latest | build",
  "createdAt": 1793431402000, "finishedAt": 1793432100000, "runIds": ["a1b2c3d4", "…"] }
```

Runs created by a rollout carry `rolloutId`, start as `"status": "pending"`, and have `"waitingForDeploy": true`
between finishing their build and getting a deploy slot.

## 4b. Health check

`health-endpoints.json` maps each Jenkins project name to its servlet context path (or a full URL); the ping URL is
`urlTemplate` with `{env}` and `{contextPath}` filled in. Groups are `appGroups` from `portal.config.json`, so
the Health check page shows the same Platform / Payment apps as the Release rollout page. The browser can't call
the apps directly (CORS), so it calls `GET /api/health/ping` once per app with `concurrency` (default 6) in flight
and fills rows in as answers arrive. The server only pings URLs built from that file for an allowed environment, so
the endpoint can't be used to fetch arbitrary URLs. One attempt plus one retry if the connection drops (never on an HTTP error or timeout), `timeoutSeconds` (default 15).
Redirects are not followed: the ingress answers unknown paths with a 301 to `/auth` or `/portal`, which would
otherwise end at a 200 login page and look healthy. Only 2xx counts as up. Results are not stored.

## 5. Jenkins integration details

| Topic | How it's handled |
|---|---|
| Authentication | HTTP Basic with `JENKINS_USER:JENKINS_TOKEN`. With Microsoft Entra SSO the user is the Jenkins User ID (GUID) from `/me`. API-token requests are exempt from CSRF crumbs, so no crumb is fetched. |
| Multibranch job URLs | Branch `feature/x` is a child job named `feature%2Fx`; in a URL that segment is encoded again: `job/feature%252Fx`. `branchJobPath` = `jobPath(...folder, project, encodeURIComponent(branch))`, and `jobPath` encodes each segment. Branch names from the API are decoded before display. |
| Triggering | Always `buildWithParameters` for parameterized jobs (plain `/build` returns `400 Nothing is submitted`). Only boolean parameters the job actually defines are sent; others take defaults. |
| Queue → build | The trigger returns `201` with a `Location` header pointing at the queue item. The server polls it until `executable.url` appears (or `cancelled`), recording Jenkins' `why` text (e.g. "Waiting for next available executor") for the UI. |
| Progress | Build `timestamp` + `estimatedDuration` give the "1m 22s of ~2m 32s" text and progress line. |
| Parameter discovery | `property[parameterDefinitions]` (newer Jenkins) and `actions[parameterDefinitions]` (older) are both read. Active Choices parameters (like `APPLICATION_NAME`) do not expose choices; the portal falls back to sending the build project name. |
| Errors | Jenkins HTML error pages are reduced to their `MESSAGE:` text. |

### Polling and Jenkins load

Two separate loops exist; only one touches Jenkins.

| Loop | Interval | Hits Jenkins? |
|---|---|---|
| Browser → portal `GET /api/runs` | 3 s while a run is active, 15 s otherwise | **No.** Served from the portal's memory. |
| Portal → Jenkins queue item | 2 s, then ×1.5 per check up to 15 s | Yes (usually 1–3 calls) |
| Portal → Jenkins build status | adaptive, see below | Yes |

Build status uses Jenkins' own `estimatedDuration` (`nextPollDelay()` in `server.js`):

```
remaining = startedAt + estimatedDuration − now
delay     = clamp(remaining / 2, pollSeconds (10 s), maxPollSeconds (60 s))
```

Far from the expected end it checks at most once a minute; as the end approaches the interval halves down to
10 s; overdue builds are checked every 10 s, so completion is still noticed within 10 s. Builds without an estimate
(a branch's first build) use the 10 s interval. Every call uses a `tree=` filter, so each response is a few hundred
bytes. Each stage records `checks`, and the run log shows e.g. `Build #15 finished: SUCCESS (7 Jenkins status checks)`.

| Example | Fixed 10 s polling | Adaptive |
|---|---|---|
| 3 min build, on time | 20 checks | 7 |
| 5 min build, on time | 31 | 9 |
| 2 min deploy | 14 | 6 |
| 3 min build, finishing 1 min late | 25 | 13 |

Push notifications from Jenkins (webhooks) were considered and rejected: Jenkins cannot reach a portal running on
a laptop, and it would require changes to every Jenkinsfile.

### Reliability

- **Retries:** GET requests retry up to 5 times on network errors or HTTP 5xx, waiting 3, 6, 9, 12, 15 s
  (about 45 s total) before giving up. This covers VPN/Wi-Fi blips during long builds.
- **No retried writes:** POSTs (triggers) are attempted once. A retry after an ambiguous failure could start a
  second build or deploy.
- **Timeout:** each run has an overall deadline of `timeoutMinutes` (60) covering queue wait and execution.
- **Restarts:** runs live in memory and are saved to `runs.json` at each milestone (writes are serialized and
  coalesced per file). On startup, any run still `running` becomes `interrupted` because nothing is tracking its
  Jenkins job any more; rollout apps still `pending` become `interrupted` too (nothing was triggered for them).

## 6. Run record (`runs.json`, `GET /api/runs`)

```json
{
  "id": "afb4c1ca",
  "buildProject": "galaxy-payment-template",
  "branch": "feature-PM-42507",
  "deployProjectName": "galaxy-payment-template",
  "env": "dev4",
  "snapshot": "feature-PM-42507.15.SNAPSHOT",
  "latestFromBranch": false,
  "reusedSnapshot": false,
  "sourceBuildNumber": null,
  "buildOnly": false,
  "buildParams": { "SKIP_UI_BUILD": true },
  "rolloutId": "only for runs created by a release rollout",
  "status": "pending | running | success | failed | interrupted",
  "createdAt": 1793431402000,
  "finishedAt": 1793431700000,
  "error": "only when failed",
  "build":  { "status": "queued | running | success | failed", "url": "…/feature-PM-42507/15/", "number": 15,
              "result": "SUCCESS", "startedAt": 0, "estimatedDuration": 0, "duration": 0, "why": null,
              "checks": 7 },
  "deploy": { "…same shape…": true },
  "log": [ { "time": 1793431402000, "message": "Build queued" } ]
}
```

`build` is `null` when the build was skipped (existing snapshot) or never started; `deploy` is `null` for build-only
runs, failed builds, or deploys that never started. The UI derives "Skipped", "Not run", "Not requested" and
"Could not start" from these combinations (`StepNode` in `web/src/components/RunCard.tsx`).

## 7. Security model

- Listens on `127.0.0.1` only; not reachable from other machines.
- The Jenkins token never reaches the browser; it exists only in the server process environment.
- Cross-site requests can't start runs (JSON content type + no CORS headers).
- Every action is performed as the logged-in user's Jenkins identity, so Jenkins permissions and audit trail
  ("Started by user …") apply unchanged.
- `runs.json` holds job names, branches and versions only (no secrets) but is still personal history; don't commit it.

## 8. Configuration (`portal.config.json`)

| Key | Meaning |
|---|---|
| `port` | Local port for the UI (5173) |
| `jenkinsUrl` | Jenkins base URL (overridable with `JENKINS_URL`) |
| `buildsFolder` | Folder path whose children are the multibranch build projects |
| `deployJob` | Folder path + name of the deploy job |
| `deployParams.projectName / env / version` | Names of the deploy job's three parameters |
| `snapshotFormat` | Version template: `{branchSlug}` (branch with `/` → `-`), `{branch}`, `{number}` |
| `allowedEnvs` | Used only if the deploy job's environment parameter has no choices |
| `pollSeconds` | Shortest gap between build status checks, used near the expected end and when there is no estimate (10) |
| `maxPollSeconds` | Longest gap between build status checks while far from the expected end (60) |
| `timeoutMinutes` | Overall per-run deadline |
| `releaseBranchPattern` | Regex for branches offered on the Release rollout page |
| `rolloutBuildConcurrency` | Rollout builds (or latest-version lookups) running at the same time (4) |
| `rolloutDeployConcurrency` | Rollout deploys running at the same time (4) |
| `appGroups` | `{ "Group name": ["jenkins-project", …] }` for the rollout app list; unlisted apps form "Others". Sent to the UI via `/api/meta`; `--check` reports unknown names. |

## 9. Known limitations and extension points

- **Snapshot naming is computed, not read.** The version is derived from branch + build number. This matches real
  build logs for feature, `develop` (`develop.26.SNAPSHOT`) and `release-*` (`release-7.0.0.0.62.SNAPSHOT`) branches,
  but a job publishing a different pattern would get a version that doesn't exist. A more robust option would be
  reading the version from the build's artifacts or description.
- **Multibranch build jobs only.** `getBranches` rejects other job types.
- **One deploy job.** Environments outside `Dev-Test/k8s-dev-test-deployment` (e.g. UAT/prod jobs) would need a
  mapping from environment → deploy job in config.
- **Single process, single user.** State is in memory plus a JSON file; there is no shared server, login, or
  multi-user history. Hosting it centrally would need authentication, per-user tokens and real storage.
- **No cancel.** Stopping a run means aborting it in Jenkins; the portal will then record it as failed.

## 10. Legacy CLI (`jenkins-deploy.ps1`)

The original PowerShell implementation of build → wait → deploy, driven by `jenkins-deploy.config.json`. It uses
the same Jenkins calls (`buildWithParameters`, queue `Location`, polling) and the same snapshot template, but has no
network retries and keeps no run history. It doesn't support build options, Build only or Latest from branch.
