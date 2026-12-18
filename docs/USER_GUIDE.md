# Build & Deploy portal: user guide

A small web page on your own machine that builds a branch in Jenkins and deploys the resulting snapshot to a
dev or test environment in one click, instead of switching between two Jenkins jobs and copying version numbers.
Its **Release rollout** page deploys a release branch for many apps to one environment at once.

## What you need

| Requirement | How to check |
|---|---|
| Windows with PowerShell | Built in |
| Node.js 18 or newer | `node --version` in PowerShell. Install the LTS from nodejs.org if missing. (It includes `npm`, which `start-portal.ps1` uses once to build the UI if `portal\dist` is missing.) |
| Access to `https://jenkins.finzly.net` | You can open the build and deploy jobs in your browser |
| Permission to run the build and deploy jobs | You can click **Build with Parameters** on both today |
| This folder (`jenkins-auto-deploy`) | Copy it anywhere, e.g. `D:\jenkins-auto-deploy` |

The portal acts **as you** in Jenkins: builds and deploys show "Started by user <your name>" exactly as if you
clicked them yourself, and you can only do what your Jenkins account already allows.

## One-time setup

### 1. Create a Jenkins API token

1. Log in to Jenkins as usual (Microsoft sign-in).
2. Open `https://jenkins.finzly.net/me/security/` (older Jenkins: `/me/configure`).
3. Under **API Token**, click **Add new Token**, name it `deploy-portal`, click **Generate**.
4. **Copy it now.** Jenkins shows it only once.

If there is no **Add new Token** button, ask the Jenkins admins to allow API tokens for your account.

### 2. Find your Jenkins User ID

With Microsoft sign-in your Jenkins username is **not** your email. Open `https://jenkins.finzly.net/me`; the
page shows **Jenkins User ID: xxxxxxxx-xxxx-…**. Use that value.

### 3. Save the credentials (recommended)

In PowerShell, replacing both values:

```powershell
[Environment]::SetEnvironmentVariable('JENKINS_USER',  '<your Jenkins User ID>', 'User')
[Environment]::SetEnvironmentVariable('JENKINS_TOKEN', '<your API token>',      'User')
```

Close and reopen PowerShell afterwards. The token is stored in your Windows user environment in plain text;
if you would rather not keep it there, skip this step and the start script will ask for it each time instead.

### 4. Check the connection

```powershell
cd D:\jenkins-auto-deploy\portal
.\start-portal.ps1 -Check
```

You should see the list of build projects and `ENVIRONMENT choices: dev, dev2, … test4`.
If you get **401 Unauthorized**, the User ID or token is wrong (see Troubleshooting).

If PowerShell says *running scripts is disabled on this system*, run once:
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

## Starting the portal

```powershell
cd D:\jenkins-auto-deploy\portal
.\start-portal.ps1
```

Your browser opens `http://localhost:5173`. Keep the PowerShell window open while you use the portal;
closing it stops the portal. Runs that are in progress when it stops are marked **Interrupted** next time;
check Jenkins for how they ended.

The page is only reachable from your own machine. Each person runs their own copy with their own token.

**Developing the UI?** Everything runs on one port, `http://localhost:5173`: the portal serves the built `portal/dist` and `/api` (no separate dev server, no proxy). In `portal\web` run `npm run dev` (rebuilds `dist/` on every save) and refresh the browser, or `npm run build` once.

## Using it

### Build a branch and deploy it (the usual case)

1. **Build branch** tab.
2. **Project**: type part of the name (e.g. `payment-temp`) and pick it. Arrow keys + Enter work too.
3. **Branch**: pick the branch. The list is newest first; the dot shows the last build result
   (green succeeded, red failed, amber running) and the number on the right is the last build.
4. **Environment**: pick dev, dev2 … test4.
5. **Build options** (optional): these are the checkboxes from the branch's Jenkinsfile
   (Skip UI build, Release build, Trivy scan, Veracode static, Veracode SCA). Hover one to see its Jenkins name and
   description. Unticked means the Jenkins default.
6. Check the **Version** box: it shows the snapshot that will be produced, e.g. `feature-PM-42507.16.SNAPSHOT`.
7. Click **Build & deploy to dev4**.

The run appears at the top of **Recent runs** and updates by itself: Build → Deploy, each with a link to its
Jenkins console. If the build fails, nothing is deployed.

### Build only (no deploy)

Tick **Build only** under Build options. The Environment field greys out and the button becomes **Build only**.
The run stops after a successful build and shows the snapshot version, which you can deploy later.

### Deploy something that is already built

Switch to the **Existing snapshot** tab, then choose:

- **Latest from branch**: pick project, branch, environment. The portal deploys that branch's last successful
  build (looked up at the moment you click, so a build that just finished is included). The Version box shows
  which build that is. Nothing is rebuilt.
- **Enter version**: type or paste an exact version such as `feature-PM-42507.12.SNAPSHOT` (use the copy button
  on any run card).

The portal remembers your last project, the last branch per project, environment and snapshot choice.

### Release rollout: deploy many apps to one environment

Use the **Release rollout** tab (top bar) when every app on a release branch should go to an environment, e.g. all
`release-7.0.0.0` apps to dev4.

1. **Branch**: **develop** is pinned at the top, followed by every `release-<version>` branch, each with how many
   apps have it. Releases are ordered most widely used first, and the top release (e.g. `release-7.0.0.0`) is
   pre-selected on your first visit, never develop. Type to search. Develop has ~210 apps, so its app list takes
   about half a minute to load the first time.
2. **Environment**: where to deploy.
3. **Deploy**:
   - **Latest snapshot** deploys each app's last successful build of that branch. Nothing is rebuilt. Apps that have
     never built successfully on the branch are greyed out.
   - **Build & deploy** builds each app's branch first, then deploys the new snapshot (Jenkins default build options).
4. **Apps**: the list is split into groups: **Platform**, **Payment** and **Others** (every app in neither group;
   folded by default, click its arrow to open it).
   - Tick a **group's checkbox** to select all of its apps, then untick the ones you don't want. The group checkbox
     shows a dash when only some of its apps are selected; ticking it again selects the rest, unticking clears the group.
   - The group header shows how many are selected, e.g. `17 of 18`, and `· 1 not on branch` if a configured app
     doesn't have this release branch (hover the header for which).
   - Each row shows its last successful build (or next build number in build mode); hover a row to see the exact
     version it will deploy.
   - **Select all** / **Clear** and the group checkboxes act on the apps currently shown, so you can filter
     (e.g. `fedwire`) first. Your selection is remembered.
5. Click **Deploy N apps to dev4**. A confirmation dialog lists the branch, mode, environment and apps; press
   **Deploy** to start (or Esc to cancel).

The **Rollouts** list on the right shows each rollout with an overall progress bar and one row per app
(Pending, Building, Deploying, Deployed, Failed) with its version and Jenkins links. Hover a failed row for the reason.
Click a rollout's header to expand or collapse it. Every app also appears in **Recent runs** on the Deploy tab with a
**Rollout** tag, where the full log is available.

Builds and deploys run in **separate queues**, so Jenkins executors are never held by an app that's only waiting:

- At most 4 **builds** run at once (`rolloutBuildConcurrency`). The moment one finishes, the next app's build starts,
  whether or not the finished app has deployed yet.
- At most 4 **deploys** run at once (`rolloutDeployConcurrency`). A built app joins the deploy queue and shows
  **Waiting to deploy** until a deploy slot frees up; deploys happen in the order builds finished.
- Apps not yet started show as **Pending**. The rollout header shows a live breakdown, e.g.
  `4 building · 2 deploying · 1 waiting to deploy · 3 queued`.
- **Start now:** every Pending or Waiting-to-deploy row has a **Start now** button. Use it when Jenkins has free
  executors: that app's build (or deploy) starts immediately instead of waiting for a slot. It runs on top of the
  limit, so the rest of the queue continues at the normal pace (it doesn't raise the limit for everyone).

Example, 10 apps in Build & deploy mode: builds 1–4 start; when builds 1 and 2 finish, builds 5 and 6 start
immediately while apps 1 and 2 deploy. In Latest snapshot mode there is nothing to build, so the deploy limit is
what paces the rollout. One app failing doesn't stop the others.

### Lock or unlock a branch

The **Release rollout** page can also lock or unlock a branch in GitHub through the Jenkins job
`GitHub/branch_lock_unlock`.

1. Choose the **Branch** (e.g. `release-7.0.0.0`).
2. Under **Mode** pick **Lock branch** or **Unlock branch**. The Environment field and build options are hidden.
3. Tick the repos in **Apps**. Every repo that has the branch can be chosen, including libraries (`galaxy-common`)
   and serverless apps, which can't be deployed here. The app names are used as the repo names, so they must match.
4. Click **Lock <branch> in N apps** (or **Unlock …**) and confirm in the dialog.

The portal runs the Jenkins job once per repo (`BRANCH_NAME` = the branch, `REPO_NAMES` = that repo, and
`BRANCH_LOCK` or `BRANCH_UNLOCK` = true), under the same build limit as other rollouts. The rollout shows one row per
repo (Locking / Locked, Unlocking / Unlocked, Failed) with a **Job #N** link; Abort and **Start now** work as usual.
Hover a failed row for the reason. The runs also appear in **Recent runs** with a **Rollout** tag.

### Health check: which apps are down in an environment

Open the **Health check** tab, pick the environment, tick **Platform** and/or **Payment** (the same app groups as
the Release rollout page) and click **Check N apps in <env>**. Every app's ping URL is called, a few at a time, and
each row turns into a green tick (answered 2xx, with status and response time) or a red cross with the reason:

| Reason shown | Usually means |
|---|---|
| `HTTP 503: Service Temporarily Unavailable` | the app is deployed but no pod is running/ready |
| `HTTP 503: Backend service does not exist` | the app is not deployed in this environment |
| `Redirected to /auth` (or `/portal`) | the ingress has no route for this path |
| `No response within 15s` / `Unreachable (…)` | the app hangs, or VPN/DNS trouble on your side |

**Down only** hides the healthy apps, **Re-check N down** pings just the failed ones again, and the ↻ button on a
row re-checks that app. Ping URLs are `https://banka-bankos-<env>.finzly.net/<context-path>/ping`, with the
context path per app in `portal/health-endpoints.json`. Apps with no path there show as *Skipped*; add the
path (from `server.servlet.context-path` in the app's `application.properties`, or the `.nest("/…")` prefix of
a Rust service) to include them. A full `https://…` value is used as the URL as-is (`{env}` is replaced).
Nothing is sent to Jenkins.

### Reading Recent runs

| Element | Meaning |
|---|---|
| Badge **Running / Succeeded / Failed / Interrupted** | Overall result of the run. Hover a **Failed** badge for the reason. |
| Build / Deploy steps | ✓ succeeded, ✕ failed, spinner running, clock queued in Jenkins, – skipped or not run |
| `#15` links | Open that Jenkins build's console in a new tab |
| "Reused #15" | Existing-snapshot run that used build #15 |
| "Not requested" | Build only run; deploy was skipped on purpose |
| "Could not start" | Jenkins refused to start the job; see the log |
| Version chip + copy | The snapshot that was built or deployed |
| Right side time | When it started and how long it took; while running, elapsed vs Jenkins' estimate |
| ⋮ menu | View log, Copy version, Open build / deploy in Jenkins |

Use the search box (project, branch, version, environment) and the environment filter (including **Build only**)
to find older runs. A **Pending** badge means the run is part of a rollout and waiting for a free slot.

**What Recent runs includes:** only runs started from **this portal on this machine**. Builds or deploys started
directly in Jenkins, or by colleagues from their own portal, are not listed; Jenkins remains the full record.
History is saved in `portal/runs.json` and rollouts in `portal/rollouts.json` (plain JSON files, no database). The
portal keeps the last 200 runs and 20 rollouts, and both survive restarting it. Deleting the files clears the history.
If the portal stops mid-rollout, unfinished apps are marked **Interrupted**: **Pending** ones had nothing triggered in
Jenkins; ones that were **Waiting to deploy** were built but not deployed (the message names the snapshot to deploy
with **Existing snapshot**).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| **401 Unauthorized** at startup or in `-Check` | Wrong username. Use the Jenkins User ID from `/me`, not your email. Or the token was copied incompletely: generate a new one. |
| Header shows **Jenkins unreachable** | VPN/network down or Jenkins is offline. Click **Retry** once you are connected. |
| A branch you just pushed is missing | Jenkins hasn't discovered it yet. Run **Scan Multibranch Pipeline Now** on the project in Jenkins, then re-select the project. |
| "… is not a multibranch pipeline" | That project's build job isn't branch-based; the portal only supports multibranch build jobs. |
| Version box: *No successful build on this branch* | Latest from branch needs at least one green build of that branch. Build it first. |
| Run failed with "Cannot reach Jenkins" | The network dropped for more than about 45 seconds while waiting. The Jenkins job itself may have finished; open it from the run's ⋮ menu. If the build succeeded, use **Existing snapshot → Latest from branch** to deploy without rebuilding. |
| Run shows **Interrupted** | The portal was closed or restarted mid-run. Check the Jenkins console links for the real result. |
| UI code changes don't show up | The portal serves the built `dist/`. Run `npm run dev` (rebuilds on save) or `npm run build` in `portal/web`, then refresh `:5173`. |
| `Port 5173 is already in use` / `EADDRINUSE` | The portal is already running in another window, or change `port` in `portal/portal.config.json`. |
| A release branch is missing from Release rollout | Only names like `release-7.0.0.0` are listed. Branches such as `release-fx-7.0.0.0` need `releaseBranchPattern` in the config changed. The branch list is cached for 2 minutes; use the refresh button next to Rollouts. |
| Release rollout app list is slow to appear | The portal looks up each app's latest build on that branch (6 at a time, about 13 s for 114 apps), then caches it for 30 s. |
| Wrong version deployed | The `<branch>.<build>.SNAPSHOT` format is verified against real build logs for feature, `develop` and `release-*` branches. Jobs that publish a different name need `snapshotFormat` changed, or deploy them with **Enter version**. |

## Using it for other jobs or teams

Everything Jenkins-specific is in `portal/portal.config.json`:

| Setting | Current value | Change it when |
|---|---|---|
| `jenkinsUrl` | `https://jenkins.finzly.net` | Different Jenkins |
| `buildsFolder` | `["BankOS", "Builds"]` | Build jobs live in another folder |
| `deployJob` | `["BankOS", "Deployments", "Dev-Test", "k8s-dev-test-deployment"]` | Different deploy job |
| `deployParams` | `APPLICATION_NAME`, `ENVIRONMENT`, `DEPLOY_VERSION` | Deploy job uses other parameter names |
| `lockJob`, `lockParams` | `["GitHub", "branch_lock_unlock"]`; `BRANCH_LOCK`, `BRANCH_UNLOCK`, `BRANCH_NAME`, `REPO_NAMES` | Branch lock job moved or uses other parameter names |
| `snapshotFormat` | `{branchSlug}.{number}.SNAPSHOT` | Your builds publish a different version pattern |
| `allowedEnvs` | dev … test4 | Fallback only; the real list is read from the deploy job's ENVIRONMENT choices |
| `port` | `5173` | Port conflict |
| `releaseBranchPattern` | `^release-\d+(\.\d+)+$` | Which release branches the Release rollout page offers |
| `rolloutExtraBranches` | `["develop"]` | Other branches pinned at the top of that list (e.g. add `"main"`) |
| `rolloutBuildConcurrency` | `4` | How many rollout builds run at the same time |
| `rolloutDeployConcurrency` | `4` | How many rollout deploys run at the same time |
| `appGroups` | `Platform` (18 apps), `Payment` (20 apps: payment, ach, rtp, fedwire-iso, fednow, every `*capture*` / `*workflow-processor*` app, `phoenix-workflow-service` and the two `*bulkfile-processor*` apps) | Add, rename or edit groups on the Release rollout page. Use Jenkins project names (as in `BankOS/Builds`). Apps in no group appear under **Others**. `.\start-portal.ps1 -Check` lists each group and flags names that aren't Jenkins projects. |
| `pollSeconds`, `maxPollSeconds` | `10`, `60` | Status checks adapt to Jenkins' estimated build time: at most once a minute early on, every 10 s near the end |
| `timeoutMinutes` | `60` | Longer builds |

Restart the portal after editing the config, then run `.\start-portal.ps1 -Check` to confirm.

## Command-line alternative

`jenkins-deploy.ps1` (in the top folder) does build → wait → deploy without the UI:

```powershell
cd D:\jenkins-auto-deploy
.\jenkins-deploy.ps1 -Project galaxy-payment-template -Branch feature-PM-42507 -Environment dev4
.\jenkins-deploy.ps1 -Project galaxy-payment-template -Environment test -Snapshot feature-PM-42507.12.SNAPSHOT
```

It uses `jenkins-deploy.config.json` and the same `JENKINS_USER` / `JENKINS_TOKEN` variables. It does not have
build options, Build only, or Latest from branch.
