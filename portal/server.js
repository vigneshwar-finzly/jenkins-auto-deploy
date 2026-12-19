// Build & Deploy portal: triggers a Jenkins branch build, waits for it, then deploys the snapshot.
// Zero dependencies. Run: node server.js        (or: node server.js --check to print Jenkins options)
// Needs JENKINS_USER and JENKINS_TOKEN environment variables (JENKINS_URL optionally overrides the config).

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Strip a UTF-8 BOM, which Notepad / PowerShell 5.1 may add when the file is edited.
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'portal.config.json'), 'utf8').replace(/^﻿/, ''));
const jenkinsBase = (process.env.JENKINS_URL || config.jenkinsUrl).replace(/\/+$/, '');
const { JENKINS_USER, JENKINS_TOKEN } = process.env;
if (!JENKINS_USER || !JENKINS_TOKEN) {
  console.error('Set JENKINS_USER and JENKINS_TOKEN (Jenkins > your profile > Configure > API Token), or use start-portal.ps1.');
  process.exit(1);
}
const authHeader = 'Basic ' + Buffer.from(`${JENKINS_USER}:${JENKINS_TOKEN}`).toString('base64');

const RUNS_FILE = path.join(__dirname, 'runs.json');
const ROLLOUTS_FILE = path.join(__dirname, 'rollouts.json');
const MAX_RUNS = 200; // room for several release rollouts (one run per app) plus everyday runs
const MAX_ROLLOUTS = 20;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- Jenkins API ----------

// ['BankOS', 'Builds'] -> 'job/BankOS/job/Builds'
const jobPath = (...names) => names.map((n) => 'job/' + encodeURIComponent(n)).join('/');

// A multibranch branch job is named with the branch URL-encoded ("feature/x" -> "feature%2Fx").
const branchJobPath = (project, branch) => jobPath(...config.buildsFolder, project, encodeURIComponent(branch));

const MAX_ATTEMPTS = 6;

async function jenkins(method, pathOrUrl, body) {
  const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${jenkinsBase}/${pathOrUrl.replace(/^\/+/, '')}`;
  // Network blips (VPN, Wi-Fi, DNS) and Jenkins 5xx are common during long polls, so reads are retried with backoff.
  // Writes (triggering a build or deploy) are never retried: a retry could start a duplicate job.
  const retryable = method === 'GET';
  let res;
  for (let attempt = 1; ; attempt++) {
    try {
      // POSTs don't follow redirects: some Jenkins actions (queue/cancelItem, stop) answer with a 302 to a page.
      res = await fetch(url, { method, headers: { Authorization: authHeader }, body, redirect: retryable ? 'follow' : 'manual' });
    } catch (err) {
      const reason = (err.cause && (err.cause.code || err.cause.message)) || err.message;
      if (retryable && attempt < MAX_ATTEMPTS) {
        console.warn(`Jenkins unreachable (${reason}), retry ${attempt}/${MAX_ATTEMPTS - 1}`);
        await sleep(attempt * 3000);
        continue;
      }
      throw new Error(`Cannot reach Jenkins (${reason})`);
    }
    if (retryable && res.status >= 500 && attempt < MAX_ATTEMPTS) {
      console.warn(`Jenkins HTTP ${res.status}, retry ${attempt}/${MAX_ATTEMPTS - 1}`);
      await sleep(attempt * 3000);
      continue;
    }
    break;
  }
  if (!res.ok && !(method !== 'GET' && res.status >= 300 && res.status < 400)) {
    // Jenkins error pages are HTML; keep only the human-readable reason.
    const text = (await res.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const reason = (text.match(/MESSAGE:\s*(.+?)\s*(?:SERVLET:|$)/) || [])[1] || text.slice(0, 160);
    const where = url.replace(jenkinsBase, '').replace(/\/api\/json.*$/, '');
    throw new Error(`Jenkins rejected ${method} ${where} (HTTP ${res.status}${reason ? `: ${reason}` : ''})`);
  }
  return res;
}

async function getJson(pathOrUrl, tree) {
  const query = tree ? `?tree=${encodeURIComponent(tree)}` : '';
  const res = await jenkins('GET', `${pathOrUrl.replace(/\/+$/, '')}/api/json${query}`);
  return res.json();
}

// Parameter definitions live under `property` on recent Jenkins and under `actions` on older ones.
function parameterDefinitions(job) {
  return [...(job.property || []), ...(job.actions || [])].flatMap((h) => (h && h.parameterDefinitions) || []);
}

let lastMeta = null;

async function getMeta() {
  const defsTree = 'parameterDefinitions[name,type,choices,defaultParameterValue[value]]';
  const [folder, deployJob, me, restartJob] = await Promise.all([
    getJson(jobPath(...config.buildsFolder), 'jobs[name,_class]'),
    getJson(jobPath(...config.deployJob), `property[${defsTree}],actions[${defsTree}]`),
    getJson('me', 'id,fullName').catch(() => null),
    // Optional: without it (or if it can't be read) the Restart mode is simply not offered.
    config.restartJob ? getJson(jobPath(...config.restartJob), `property[${defsTree}],actions[${defsTree}]`).catch((err) => {
      console.warn(`Restart job unavailable: ${err.message}`);
      return null;
    }) : null,
  ]);
  const defs = parameterDefinitions(deployJob);
  const byName = (name) => defs.find((d) => d.name === name);
  const projectParam = byName(config.deployParams.projectName);
  const envParam = byName(config.deployParams.env);
  // The restart job's APPLICATION_NAME and ENVIRONMENT are plain choice parameters, so their lists come from Jenkins.
  const restartDefs = restartJob ? parameterDefinitions(restartJob) : [];
  const rp = config.restartParams || {};
  const restartChoices = (name) => ((restartDefs.find((d) => d.name === name) || {}).choices || null);
  const restart = restartJob && restartChoices(rp.projectName) && restartChoices(rp.env)
    ? { jobName: config.restartJob[config.restartJob.length - 1], apps: restartChoices(rp.projectName), envs: restartChoices(rp.env) }
    : null;

  lastMeta = {
    jenkinsUrl: jenkinsBase,
    user: me ? { id: me.id, fullName: me.fullName } : null,
    deployJobName: config.deployJob[config.deployJob.length - 1],
    deployJobUrl: `${jenkinsBase}/${jobPath(...config.deployJob)}/`,
    deployParams: config.deployParams,
    buildProjects: (folder.jobs || []).map((j) => j.name).sort((a, b) => a.localeCompare(b)),
    // Choice parameters give us the exact allowed values; free-text parameters return null.
    deployProjectNames: projectParam && projectParam.choices ? projectParam.choices : null,
    envs: envParam && envParam.choices ? envParam.choices : config.allowedEnvs,
    snapshotFormat: config.snapshotFormat,
    releaseFormat: config.releaseFormat || '{branchSlug}.{number}.RELEASE',
    missingParams: Object.values(config.deployParams).filter((n) => !byName(n)),
    // Release rollout app groups; anything not listed falls into "Others" in the UI.
    appGroups: config.appGroups || {},
    // Libraries that can only be built, never deployed.
    buildOnlyProjects: config.buildOnlyProjects || [],
    // Projects whose branch pipeline deploys itself (project -> its environment parameter, e.g. STAGE).
    selfDeployProjects: config.selfDeployProjects || {},
    // Restart mode: { jobName, apps, envs } from the restart job, or null when it isn't available.
    restart,
  };
  return lastMeta;
}

async function getBranches(project) {
  const job = await getJson(
    jobPath(...config.buildsFolder, project),
    `_class,jobs[name,color,nextBuildNumber,lastBuild[number,result,timestamp],lastSuccessfulBuild[${BUILD_TREE}]]`
  );
  if (!/MultiBranch/i.test(job._class || '')) {
    throw new Error(`${project} is not a multibranch pipeline (${job._class}); branch builds are not supported for it yet.`);
  }
  return (job.jobs || [])
    .map((j) => ({
      name: decodeURIComponent(j.name),
      nextBuildNumber: j.nextBuildNumber,
      lastBuild: j.lastBuild || null,
      lastSuccessfulBuild: slimBuild(j.lastSuccessfulBuild) || null,
    }))
    .sort((a, b) => ((b.lastBuild && b.lastBuild.timestamp) || 0) - ((a.lastBuild && a.lastBuild.timestamp) || 0));
}

// Parameters defined by the branch's Jenkinsfile (e.g. SKIP_UI_BUILD, TRIVY_ENABLED), deduplicated.
async function getBuildParams(project, branch) {
  const defsTree = 'parameterDefinitions[name,type,description,choices,defaultParameterValue[value]]';
  const job = await getJson(branchJobPath(project, branch), `property[${defsTree}],actions[${defsTree}]`);
  const seen = new Set();
  return parameterDefinitions(job)
    .filter((d) => !seen.has(d.name) && seen.add(d.name))
    .map((d) => ({
      name: d.name,
      type: d.type,
      description: d.description || '',
      choices: Array.isArray(d.choices) ? d.choices : null,
      default: d.defaultParameterValue ? d.defaultParameterValue.value : null,
    }));
}

// ---------- branch scan ("Scan Multibranch Pipeline Now") ----------
// A new GitHub branch only appears in Jenkins after the multibranch project re-indexes. POST <project>/build?delay=0
// starts that scan (it is not a build). Jenkins' JSON API doesn't report indexing progress, so the scan's log is
// watched through indexing/logText/progressiveText: X-More-Data is "true" while it runs and X-Text-Size is the log
// length. Reading from the last known length keeps each check to a few bytes. If start is past the end (a new,
// shorter log), Jenkins sends the whole new log instead, which is still small while the scan is in progress.
const SCAN_TIMEOUT_MS = 2 * 60 * 1000;
const scans = new Map(); // project -> promise, so double clicks share one scan

async function indexingLog(project, start) {
  const res = await fetch(`${jenkinsBase}/${jobPath(...config.buildsFolder, project)}/indexing/logText/progressiveText?start=${start}`,
    { headers: { Authorization: authHeader } });
  await res.arrayBuffer(); // only the headers matter
  if (res.status === 404) return { size: -1, more: false }; // never indexed
  if (!res.ok) throw new Error(`Jenkins rejected the branch scan status check (HTTP ${res.status})`);
  return { size: Number(res.headers.get('x-text-size')) || 0, more: res.headers.get('x-more-data') === 'true' };
}

function scanBranches(project) {
  if (!lastMeta || !lastMeta.buildProjects.includes(project)) throw new UserError(`Unknown project ${project}`);
  if (scans.has(project)) return scans.get(project);
  const promise = (async () => {
    const before = await getBranches(project);
    const old = await indexingLog(project, 0);
    await jenkins('POST', `${jobPath(...config.buildsFolder, project)}/build?delay=0`);
    console.log(`Branch scan of ${project} started`);
    const deadline = Date.now() + SCAN_TIMEOUT_MS;
    let size = Math.max(old.size, 0);
    let sawRunning = false;
    let timedOut = true;
    while (Date.now() < deadline) {
      await sleep(sawRunning ? 3000 : 2000);
      const now = await indexingLog(project, size);
      sawRunning = sawRunning || now.more;
      // Finished once a scan was seen running, or the log was replaced by a new, completed one between checks.
      if (!now.more && (sawRunning || now.size !== old.size)) { timedOut = false; break; }
      size = now.size;
    }
    cache.delete('branchIndex'); // the Release rollout branch list
    const branches = await getBranches(project);
    const known = new Set(before.map((b) => b.name));
    const added = branches.filter((b) => !known.has(b.name)).map((b) => b.name);
    const removed = before.filter((b) => !branches.some((x) => x.name === b.name)).map((b) => b.name);
    console.log(`Branch scan of ${project} ${timedOut ? 'still running after 2 min' : 'finished'}: ${added.length} new, ${removed.length} removed`);
    return { branches, added, removed, timedOut };
  })().finally(() => scans.delete(project));
  scans.set(project, promise);
  return promise;
}

// Release rollout page: scan every project of a group (Platform / Payment from appGroups, Common = buildOnlyProjects
// libraries, All = every group) so a freshly cut release branch shows up. Reuses scanBranches per project, at most
// SCAN_GROUP_CONCURRENCY at a time to keep Jenkins load low; one project failing doesn't stop the rest.
const SCAN_GROUP_CONCURRENCY = 3;
async function scanGroup(group) {
  if (!lastMeta) throw new UserError('Portal is still loading Jenkins data; try again in a moment');
  const groups = { ...(config.appGroups || {}), Common: config.buildOnlyProjects || [] };
  const names = group === 'All' ? [...new Set(Object.values(groups).flat())] : groups[group];
  if (!names) throw new UserError(`Unknown group ${group}`);
  const projects = names.filter((p) => lastMeta.buildProjects.includes(p));
  const added = {}; // branch -> projects where it appeared
  const failed = [];
  let timedOut = 0;
  await mapLimit(projects, SCAN_GROUP_CONCURRENCY, async (project) => {
    try {
      const r = await scanBranches(project);
      if (r.timedOut) timedOut++;
      for (const b of r.added) (added[b] = added[b] || []).push(project);
    } catch (err) {
      failed.push({ project, error: err.message });
    }
  });
  cache.delete('branchIndex');
  return { scanned: projects.length, added, failed, timedOut };
}

// ---------- branch creation (GitHub/create-branches-updateversion) ----------
// The job takes NEW_BRANCH, PARENT_BRANCH, NEW_VERSION and REPO_NAMES (an Extended Choice checkbox list). Jenkins' JSON
// API hides that list, so the repo names are read from the job's build form (the checkbox values Jenkins itself
// submits). Nothing typed here is ever trimmed or "fixed": a value with whitespace or junk is rejected, because the job
// creates real release branches and a quietly altered name would create the wrong one.
const NEW_BRANCH_RE = /^release-\d+(?:\.\d+){3,4}$/;            // release-6.2.3.1 or release-6.2.3.1.1 (4- or 5-part)
const NEW_VERSION_RE = /^\d+(?:\.\d+){3,4}-SNAPSHOT$/;          // 6.2.3.1-SNAPSHOT or 6.2.3.1.1-SNAPSHOT
const PARENT_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,99}$/; // develop, release-6.2.2.11.0, feature/x
const REPO_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

let lastGoodRepos = null; // last list successfully read; used to validate a submit if Jenkins is briefly unreachable
async function getBranchCreateRepos(refresh) {
  return cached('branchCreateRepos', 5 * 60 * 1000, refresh, async () => {
    const job = jobPath(...config.branchCreateJob);
    // Jenkins serves this parameter form with HTTP 405 (GET isn't a valid way to start the build) but the page is complete,
    // so the status is ignored and the body is checked for the checkboxes instead. Nothing is triggered by a GET.
    // Like every Jenkins GET, a dropped connection (ECONNRESET, VPN blip) or an incomplete page is retried with backoff.
    let html = '';
    let lastError = 'the form had no repository checkboxes';
    for (let attempt = 1; attempt <= MAX_ATTEMPTS && !html.includes('.value"'); attempt++) {
      try {
        const res = await fetch(`${jenkinsBase}/${job}/build?delay=0sec`, { headers: { Authorization: authHeader } });
        if (res.status === 401 || res.status === 403 || res.status === 404) throw new UserError(`Jenkins rejected the ${config.branchCreateJob.join('/')} form (HTTP ${res.status})`);
        html = await res.text();
      } catch (err) {
        if (err instanceof UserError) throw err;
        lastError = (err.cause && (err.cause.code || err.cause.message)) || err.message;
        console.warn(`Branch creation form unavailable (${lastError}), retry ${attempt}/${MAX_ATTEMPTS - 1}`);
      }
      if (!html.includes('.value"') && attempt < MAX_ATTEMPTS) await sleep(attempt * 1500);
    }
    if (!html.includes('.value"')) throw new Error(`Cannot read the repository list from Jenkins (${lastError})`);
    const p = config.branchCreateParams;
    const repos = [];
    for (const tag of html.match(/<input\b[^>]*>/g) || []) {
      if (!tag.includes(`name="${p.repos}.value"`)) continue;
      const value = (tag.match(/\bvalue="([^"]*)"/) || [])[1];
      if (value && REPO_NAME_RE.test(value) && !repos.includes(value)) repos.push(value); // exact, no entities, de-duplicated
    }
    if (!repos.length) throw new Error(`Could not read the ${p.repos} list from the ${config.branchCreateJob[config.branchCreateJob.length - 1]} job form.`);
    lastGoodRepos = repos;
    return repos;
  });
}

// Platform / Payment come from appGroups (Jenkins project names, mapped to GitHub repo names like the lock job does),
// everything else the job offers is "Others".
async function getBranchCreateConfig(refresh) {
  if (!config.branchCreateJob || !config.branchCreateParams) throw new UserError('Branch creation is not configured (branchCreateJob / branchCreateParams).');
  const repos = await getBranchCreateRepos(refresh);
  const repoOf = (project) => (config.lockRepoNames || {})[project] || project;
  const used = new Set();
  const groups = Object.entries(config.appGroups || {}).map(([name, projects]) => {
    const members = [...new Set(projects.map(repoOf))].filter((r) => repos.includes(r));
    members.forEach((r) => used.add(r));
    return { name, repos: members };
  });
  groups.push({ name: 'Others', repos: repos.filter((r) => !used.has(r)) });
  const jobName = config.branchCreateJob[config.branchCreateJob.length - 1];
  return { jobName, jobUrl: `${jenkinsBase}/${jobPath(...config.branchCreateJob)}/`, params: config.branchCreateParams, groups };
}

// Returns the exact strings that will be sent, or throws. No trimming: surrounding or inner whitespace is an error.
function checkBranchField(label, value, re, hint) {
  if (typeof value !== 'string' || !value) throw new UserError(`${label} is required.`);
  if (/\s/.test(value)) throw new UserError(`${label} contains a space or other whitespace (${JSON.stringify(value)}). Remove it; nothing is sent until it is exact.`);
  if (!re.test(value)) throw new UserError(`${label} ${JSON.stringify(value)} is not valid: ${hint}`);
  return value;
}

function checkBranchCreation(input) {
  const newBranch = checkBranchField('New branch', input.newBranch, NEW_BRANCH_RE, 'use release-<4 or 5 part version>, e.g. release-6.2.3.1 or release-6.2.3.1.1.');
  const parentBranch = checkBranchField('Parent branch', input.parentBranch, PARENT_BRANCH_RE, 'letters, digits, dot, dash, underscore and slash only.');
  const newVersion = checkBranchField('New version', input.newVersion, NEW_VERSION_RE, 'use <4 or 5 part version>-SNAPSHOT, e.g. 6.2.3.1-SNAPSHOT.');
  if (newVersion !== `${newBranch.replace(/^release-/, '')}-SNAPSHOT`) {
    throw new UserError(`New version ${newVersion} must match the new branch ${newBranch} (expected ${newBranch.replace(/^release-/, '')}-SNAPSHOT).`);
  }
  if (newBranch === parentBranch) throw new UserError('The new branch and the parent branch are the same.');
  return { newBranch, parentBranch, newVersion };
}

// Builds started with RELEASE_BUILD=true are tagged <slug>.<n>.RELEASE instead of <slug>.<n>.SNAPSHOT (seen in the
// build log: "image tag while creating docker is release-7.0.0.0.43.RELEASE").
const snapshotFor = (branch, buildNumber, release = false) => {
  const format = release ? (config.releaseFormat || '{branchSlug}.{number}.RELEASE') : config.snapshotFormat;
  return format.replace('{branchSlug}', branch.replace(/\//g, '-')).replace('{branch}', branch).replace('{number}', buildNumber);
};
// Build fields for the UI, plus whether that build was a release build (read from its parameters).
const BUILD_TREE = 'number,timestamp,actions[parameters[name,value]]';
const slimBuild = (b) => b && {
  number: b.number,
  timestamp: b.timestamp,
  release: (b.actions || []).some((a) => (a.parameters || []).some((p) => p.name === 'RELEASE_BUILD' && (p.value === true || p.value === 'true'))),
};

// ---------- release rollouts: discovery ----------

const cache = new Map();
async function cached(key, ttlMs, refresh, fn) {
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

// One request returns every build project with its branch names (names only, so it stays cheap for Jenkins).
function getBranchIndex(refresh) {
  return cached('branchIndex', 2 * 60 * 1000, refresh, async () => {
    const folder = await getJson(jobPath(...config.buildsFolder), 'jobs[name,jobs[name]]');
    return (folder.jobs || []).map((p) => ({ project: p.name, branches: (p.jobs || []).map((b) => decodeURIComponent(b.name)) }));
  });
}

// Branches offered on the Release rollout page, with how many apps have each:
// - rolloutExtraBranches (e.g. develop) first, pinned, in config order;
// - then release branches ordered by app count (the release being rolled out org-wide is on the most apps; one-off
//   test branches like release-11.0.0.0 on a single app sink), then by version, newest first.
async function getReleaseBranches(refresh) {
  const pattern = new RegExp(config.releaseBranchPattern || '^release-\\d+(\\.\\d+)+$', 'i');
  const extras = config.rolloutExtraBranches || [];
  const counts = new Map();
  for (const { branches } of await getBranchIndex(refresh)) {
    for (const b of branches) if (extras.includes(b) || pattern.test(b)) counts.set(b, (counts.get(b) || 0) + 1);
  }
  const pinned = extras.filter((name) => counts.has(name)).map((name) => ({ name, apps: counts.get(name), pinned: true }));
  const releases = [...counts]
    .filter(([name]) => !extras.includes(name))
    .map(([name, apps]) => ({ name, apps }))
    .sort((a, b) => b.apps - a.apps || b.name.localeCompare(a.name, undefined, { numeric: true }));
  return [...pinned, ...releases];
}

// Runs fn over items with at most `limit` in flight.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// The apps that have this branch, with the build numbers the rollout page needs. Six lookups at a time.
async function getReleaseApps(branch, refresh) {
  return cached(`releaseApps:${branch}`, 30 * 1000, refresh, async () => {
    const projects = (await getBranchIndex(refresh))
      .filter((p) => p.branches.includes(branch))
      .map((p) => p.project)
      .sort((a, b) => a.localeCompare(b));
    return mapLimit(projects, 6, async (project) => {
      try {
        const j = await getJson(branchJobPath(project, branch),
          `nextBuildNumber,lastBuild[number,result,timestamp],lastSuccessfulBuild[${BUILD_TREE}]`);
        return { project, nextBuildNumber: j.nextBuildNumber, lastBuild: j.lastBuild || null, lastSuccessfulBuild: slimBuild(j.lastSuccessfulBuild) || null };
      } catch (err) {
        return { project, error: err.message };
      }
    });
  });
}

// ---------- persistence ----------

// Writes are serialized per file and coalesced: concurrent saves (e.g. several rollout apps finishing at once)
// can't interleave and corrupt the JSON, and a burst of saves becomes one or two writes.
const writers = new Map();
function persist(file, data) {
  const w = writers.get(file) || { busy: false, data: null };
  writers.set(file, w);
  w.data = data;
  if (w.busy) return;
  const flush = () => {
    if (w.data === null) {
      w.busy = false;
      return;
    }
    const json = JSON.stringify(w.data, null, 2);
    w.data = null;
    w.busy = true;
    fs.writeFile(file, json, (err) => {
      if (err) console.error(`Could not save ${path.basename(file)}:`, err.message);
      flush();
    });
  };
  flush();
}

function loadJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
}

// ---------- runs ----------

const runs = loadRuns();
const rollouts = loadJson(ROLLOUTS_FILE);

function loadRuns() {
  const saved = loadJson(RUNS_FILE);
  // Anything still running or waiting belonged to a previous server process and is no longer tracked.
  saved.filter((r) => r.status === 'running' || r.status === 'pending').forEach((r) => {
    r.error = r.status === 'pending'
      ? 'Portal restarted before this app started; nothing was triggered in Jenkins.'
      : r.waitingForDeploy
        ? `Portal restarted after the build finished but before the deploy started. Deploy ${r.snapshot} with Existing snapshot.`
        : 'Portal restarted while this run was in progress; check Jenkins for its final state.';
    r.status = 'interrupted';
    r.waitingForDeploy = false;
  });
  return saved;
}

const saveRuns = () => persist(RUNS_FILE, runs);
const saveRollouts = () => persist(ROLLOUTS_FILE, rollouts);

function log(run, message) {
  run.log.push({ time: Date.now(), message });
  console.log(`[${run.id}] ${message}`);
}

// Adaptive status polling: Jenkins reports how long a build usually takes, so check rarely while it is far from
// done and every pollSeconds once it is close or overdue. A 3-minute build needs ~7 checks instead of ~20.
function nextPollDelay(build) {
  const min = config.pollSeconds * 1000;
  const max = (config.maxPollSeconds || 60) * 1000;
  if (!(build.estimatedDuration > 0) || !build.timestamp) return min; // first build of a branch: no estimate
  const remaining = build.timestamp + build.estimatedDuration - Date.now();
  // Overdue builds back off too (a quarter of the overdue time) instead of being polled every pollSeconds for ever.
  return Math.min(max, Math.max(min, remaining >= 0 ? remaining / 2 : -remaining / 4));
}

// ---------- abort ----------
// abortRun() only sets run.abortRequested and wakes the run's poll sleep; the run's own loop (runJob) then cancels
// the Jenkins queue item or stops the running build, so there is one code path that talks to Jenkins per run.
class AbortError extends Error {}
const wakers = new Map(); // run id -> resolve() of its current poll sleep

function pollSleep(run, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); wakers.delete(run.id); resolve(); }
    wakers.set(run.id, done);
  });
}

function checkAbort(run) {
  if (run.abortRequested) throw new AbortError('Aborted by the user');
}

// Jenkins API: POST queue/cancelItem?id=N cancels a queued item, POST <build url>stop aborts a running build.
// Both are POSTs, so never retried (see jenkins()); a failure is logged and the next poll tries again.
async function abortInJenkins(run, stage, label, queueUrl) {
  if (stage.url) {
    if (stage.stopSentAt && Date.now() - stage.stopSentAt < 30000) return;
    stage.stopSentAt = Date.now();
    log(run, `Stopping ${label} #${stage.number} in Jenkins`);
    await jenkins('POST', `${stage.url.replace(/\/+$/, '')}/stop`).catch((err) => log(run, `Stop failed: ${err.message}`));
  } else if (!stage.cancelSent) {
    stage.cancelSent = true;
    const id = (queueUrl.match(/\/queue\/item\/(\d+)/) || [])[1];
    if (!id) return;
    log(run, `Cancelling queued ${label} in Jenkins`);
    await jenkins('POST', `queue/cancelItem?id=${id}`).catch((err) => log(run, `Cancel failed: ${err.message}`));
  }
}

// Triggers a job, waits for it to leave the queue and finish. Fills run[stageKey] as it goes so the UI sees progress.
async function runJob(run, stageKey, label, job, params, deadline) {
  checkAbort(run);
  const endpoint = params ? 'buildWithParameters' : 'build';
  const res = await jenkins('POST', `${job}/${endpoint}`, params ? new URLSearchParams(params) : undefined);
  const queueUrl = res.headers.get('location');
  if (!queueUrl) throw new Error(`Jenkins did not return a queue location for ${label}`);

  const stage = (run[stageKey] = { status: 'queued', url: null, number: null, result: null, checks: 0 });
  log(run, `${label} queued`);

  // Most jobs get an executor within seconds; if Jenkins is busy, back off (2s, 3s, 4.5s … up to 15s).
  let queueDelay = 2000;
  while (!stage.url) {
    if (run.abortRequested) await abortInJenkins(run, stage, label, queueUrl);
    const item = await getJson(queueUrl, 'cancelled,why,executable[url,number]');
    stage.checks++;
    if (item.cancelled) {
      if (run.abortRequested) throw new AbortError(`${label} cancelled while queued (aborted by the user)`);
      throw new Error(`${label} was cancelled while queued`);
    }
    if (item.executable) {
      stage.url = item.executable.url;
      stage.number = item.executable.number;
    } else {
      stage.why = item.why;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label} to start`);
      // After an abort, check back quickly: the cancel may have lost the race with an executor picking the item up.
      await pollSleep(run, run.abortRequested ? 2000 : queueDelay);
      queueDelay = Math.min(queueDelay * 1.5, 15000);
    }
  }
  stage.status = 'running';
  stage.why = null;
  log(run, `${label} #${stage.number} started`);
  saveRuns();

  while (true) {
    if (run.abortRequested) await abortInJenkins(run, stage, label, queueUrl);
    const build = await getJson(stage.url, 'number,building,result,timestamp,estimatedDuration,duration');
    stage.checks++;
    stage.startedAt = build.timestamp;
    stage.estimatedDuration = build.estimatedDuration;
    if (!build.building && build.result) {
      stage.result = build.result;
      // UNSTABLE on a build means the pipeline completed and produced the snapshot but a non-fatal step (e.g. the
      // Veracode scan) flagged something; treat it as success. Deploy-job UNSTABLE still counts as a failure.
      const okResult = build.result === 'SUCCESS' || (stageKey === 'build' && build.result === 'UNSTABLE');
      stage.status = okResult ? 'success' : build.result === 'ABORTED' ? 'aborted' : 'failed';
      stage.duration = build.duration;
      log(run, `${label} #${build.number} finished: ${build.result}${build.result === 'UNSTABLE' && okResult ? ' (continuing: snapshot was built)' : ''} (${stage.checks} Jenkins status checks)`);
      if (build.result === 'ABORTED') throw new AbortError(`${label} #${build.number} was aborted${run.abortRequested ? ' by the user' : ' in Jenkins'}`);
      if (!okResult) throw new Error(`${label} #${build.number} finished with ${build.result}`);
      return stage;
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label} #${stage.number}`);
    // While stopping, check every few seconds so the run ends soon after Jenkins aborts the build.
    await pollSleep(run, run.abortRequested ? 3000 : nextPollDelay(build));
  }
}

// A run has two phases so rollouts can schedule them separately: prepare() produces the snapshot (resolve the
// latest build, build the branch, or use the typed version) and deployStep() deploys it. Each phase gets its own
// timeoutMinutes deadline, so time spent waiting for a rollout deploy slot doesn't eat into the deploy's budget.

// Phase 1. Returns false when the run is complete after it (Build only).
async function prepare(run) {
  checkAbort(run);
  if (run.lockAction) {
    await lockStep(run);
    return false;
  }
  if (run.branchCreate) {
    await branchCreateStep(run);
    return false;
  }
  const deadline = Date.now() + config.timeoutMinutes * 60 * 1000;
  if (run.latestFromBranch) {
    // Resolved now rather than from the page, so a build that finished meanwhile is picked up.
    const job = await getJson(branchJobPath(run.buildProject, run.branch), `lastSuccessfulBuild[${BUILD_TREE}]`);
    if (!job.lastSuccessfulBuild) throw new Error(`${run.branch} has no successful build to deploy`);
    const last = slimBuild(job.lastSuccessfulBuild);
    run.sourceBuildNumber = last.number;
    run.snapshot = snapshotFor(run.branch, run.sourceBuildNumber, last.release);
    log(run, `Latest successful build of ${run.branch} is #${run.sourceBuildNumber}: ${run.snapshot}`);
    saveRuns();
  } else if (!run.snapshot) {
    const buildJob = branchJobPath(run.buildProject, run.branch);
    // Parameterized jobs reject a plain /build ("Nothing is submitted"); buildWithParameters fills
    // anything we don't send with the job's defaults. Only checkbox values the job really defines are sent.
    const defs = parameterDefinitions(await getJson(buildJob, 'property[parameterDefinitions[name,type,choices]],actions[parameterDefinitions[name,type,choices]]'));
    // Only parameters the job really defines are sent: checkboxes as true/false, dropdowns only with one of their
    // choices, text fields as given. Anything not sent takes the job's default.
    const params = {};
    const texts = [];
    for (const d of defs) {
      if (!(d.name in run.buildParams)) continue;
      const v = run.buildParams[d.name];
      if (d.type === 'BooleanParameterDefinition') {
        if (typeof v === 'boolean') params[d.name] = String(v);
      } else if (typeof v === 'string') {
        if (Array.isArray(d.choices) && !d.choices.includes(v)) throw new Error(`"${v}" is not a ${d.name} choice (${d.choices.join(', ')})`);
        params[d.name] = v;
        texts.push(`${d.name}=${v || '(empty)'}`);
      }
    }
    if (run.selfDeploy) {
      const envDef = defs.find((d) => d.name === run.envParam);
      if (!envDef) throw new Error(`${run.buildProject} @ ${run.branch} has no ${run.envParam} parameter to choose the environment`);
      if (Array.isArray(envDef.choices) && !envDef.choices.includes(run.env)) {
        throw new Error(`${run.env} is not a ${run.envParam} choice of ${run.buildProject} (${envDef.choices.join(', ')})`);
      }
      params[run.envParam] = run.env;
      texts.push(`${run.envParam}=${run.env}`);
    }
    const enabled = Object.keys(params).filter((k) => params[k] === 'true');
    if (enabled.length) log(run, `Build options on: ${enabled.join(', ')}`);
    if (texts.length) log(run, `Build parameters: ${texts.join(', ')}`);
    const build = await runJob(run, 'build', run.selfDeploy ? 'Build & deploy' : 'Build', buildJob, defs.length ? params : null, deadline);
    if (run.selfDeploy) {
      // The pipeline deployed itself; there is no snapshot to hand to the deploy job.
      run.status = 'success';
      log(run, `Deployed to ${run.env} by the ${run.buildProject} pipeline`);
      return false;
    }
    run.snapshot = snapshotFor(run.branch, build.number, params.RELEASE_BUILD === 'true');
    log(run, `${params.RELEASE_BUILD === 'true' ? 'Release version' : 'Snapshot'} ${run.snapshot}`);
    if (run.buildOnly) {
      run.status = 'success';
      log(run, 'Build only: deploy skipped');
      return false;
    }
  }
  return true;
}

// Branch lock / unlock: one build of the GitHub branch_lock_unlock job for this repo + branch. Stored as the run's
// 'build' stage so the status, Jenkins link and Abort work like any other run; nothing is built or deployed.
async function lockStep(run) {
  const deadline = Date.now() + config.timeoutMinutes * 60 * 1000;
  const p = config.lockParams;
  const locking = run.lockAction === 'lock';
  const repo = (config.lockRepoNames || {})[run.buildProject] || run.buildProject; // GitHub repo name differs from the Jenkins project for a few apps
  const params = { [p.repos]: repo, [p.branch]: run.branch, [p.lock]: String(locking), [p.unlock]: String(!locking) };
  await runJob(run, 'build', locking ? 'Lock branch' : 'Unlock branch', jobPath(...config.lockJob), params, deadline);
  run.status = 'success';
  log(run, `${locking ? 'Locked' : 'Unlocked'} ${run.branch} in ${run.buildProject}`);
}

// Branch creation: one build of GitHub/create-branches-updateversion per repo, so REPO_NAMES always holds exactly one
// plain repo name (the job's multi-select delimiter was never verified). Stored as the run's 'build' stage.
async function branchCreateStep(run) {
  const deadline = Date.now() + config.timeoutMinutes * 60 * 1000;
  const p = config.branchCreateParams;
  const { newBranch, parentBranch, newVersion, repo } = run.branchCreate;
  const params = { [p.newBranch]: newBranch, [p.parentBranch]: parentBranch, [p.newVersion]: newVersion, [p.repos]: repo };
  log(run, `Sending to Jenkins: ${Object.entries(params).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ')}`);
  await runJob(run, 'build', 'Create branch', jobPath(...config.branchCreateJob), params, deadline);
  run.status = 'success';
  log(run, `Created ${newBranch} from ${parentBranch} in ${repo} (version ${newVersion})`);
}

// Phase 2.
async function deployStep(run) {
  checkAbort(run);
  const deadline = Date.now() + config.timeoutMinutes * 60 * 1000;
  const p = config.deployParams;
  await runJob(
    run,
    'deploy',
    'Deploy',
    jobPath(...config.deployJob),
    { [p.projectName]: (config.deployNameOverrides || {})[run.deployProjectName] || run.deployProjectName, [p.env]: run.env, [p.version]: run.snapshot },
    deadline
  );
  run.status = 'success';
  log(run, `Deployed ${run.snapshot} to ${run.env}`);
}

function fail(run, err) {
  // A user abort ends as "aborted", unless it lost the race and the step had already failed for another reason.
  const aborted = err instanceof AbortError;
  run.status = aborted ? 'aborted' : 'failed';
  run.error = err.message;
  for (const key of ['build', 'deploy']) {
    if (run[key] && ['queued', 'running'].includes(run[key].status)) run[key].status = aborted ? 'aborted' : 'failed';
  }
  log(run, `Error: ${err.message}`);
}

function finish(run) {
  run.waitingForDeploy = false;
  run.finishedAt = Date.now();
  saveRuns();
}

// Restart run: one job (k8s-dev-test-restart) with the app and environment; stored as the run's deploy stage so the
// status, Jenkins link and Abort work the same as for a deploy.
async function restartStep(run) {
  checkAbort(run);
  const deadline = Date.now() + config.timeoutMinutes * 60 * 1000;
  const p = config.restartParams;
  await runJob(run, 'deploy', 'Restart', jobPath(...config.restartJob), { [p.projectName]: run.deployProjectName, [p.env]: run.env }, deadline);
  run.status = 'success';
  log(run, `Restarted ${run.deployProjectName} in ${run.env}`);
}

// Single runs: both phases back to back. Never throws; failures are recorded on the run.
async function execute(run) {
  try {
    if (run.restart) await restartStep(run);
    else if (await prepare(run)) await deployStep(run);
  } catch (err) {
    fail(run, err);
  } finally {
    finish(run);
  }
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// Validates a request and builds the run record without starting or storing it.
function createRun(input, extra = {}) {
  const run = {
    id: crypto.randomBytes(4).toString('hex'),
    buildProject: str(input.buildProject),
    branch: str(input.branch),
    deployProjectName: str(input.deployProjectName),
    env: str(input.env),
    snapshot: str(input.snapshot) || null,
    latestFromBranch: input.latestFromBranch === true,
    reusedSnapshot: Boolean(str(input.snapshot)) || input.latestFromBranch === true,
    buildOnly: input.buildOnly === true,
    // Checkbox values (boolean) and dropdown / text values (string); prepare() checks them against the job.
    buildParams: Object.fromEntries(
      Object.entries(input.buildParams && typeof input.buildParams === 'object' ? input.buildParams : {})
        .filter(([, v]) => typeof v === 'boolean' || (typeof v === 'string' && v.length <= 2000))
    ),
    status: 'running',
    createdAt: Date.now(),
    build: null,
    deploy: null,
    log: [],
    ...extra,
  };

  // Lock / unlock: only the repo (the project name) and the branch matter.
  if (input.lockAction !== undefined) {
    if (!['lock', 'unlock'].includes(input.lockAction)) throw new UserError('Unknown branch action.');
    if (!config.lockJob || !config.lockParams) throw new UserError('Branch lock is not configured (lockJob / lockParams).');
    if (!run.branch || !run.buildProject) throw new UserError('Choose a branch and a repository.');
    return Object.assign(run, { lockAction: input.lockAction, deployProjectName: run.buildProject, env: null, snapshot: null,
      latestFromBranch: false, reusedSnapshot: false, buildOnly: false, buildParams: {} });
  }

  // Restart: only the app and environment matter, both checked against the restart job's own choice lists.
  if (input.restart === true) {
    const restart = lastMeta && lastMeta.restart;
    if (!restart) throw new UserError('The restart job is not available.');
    if (!restart.apps.includes(run.deployProjectName)) throw new UserError(`"${run.deployProjectName}" is not an app the restart job can restart.`);
    if (!restart.envs.includes(run.env)) throw new UserError(`Environment must be one of: ${restart.envs.join(', ')}`);
    return Object.assign(run, { restart: true, buildProject: run.deployProjectName, branch: '', snapshot: null,
      latestFromBranch: false, reusedSnapshot: false, buildOnly: false, buildParams: {} });
  }

  const envs = (lastMeta && lastMeta.envs) || config.allowedEnvs;
  const libs = config.buildOnlyProjects || [];
  const lib = [run.buildProject, run.deployProjectName].find((p) => libs.includes(p));
  if (lib && !run.buildOnly) throw new UserError(`"${lib}" can only be built, not deployed.`);
  if (run.buildOnly && run.reusedSnapshot) throw new UserError('Build only needs a branch, not an existing snapshot.');
  if (run.latestFromBranch && run.snapshot) throw new UserError('Choose either the latest build of a branch or a specific version, not both.');

  // Self-deploying projects (galaxy-serverless, ...): the branch pipeline deploys to its own environment parameter,
  // so there is no snapshot, no build-only and no deploy job. The environment is checked against that parameter's
  // choices in prepare(), since they differ from the deploy job's.
  const envParam = (config.selfDeployProjects || {})[run.buildProject];
  if (envParam) {
    if (run.reusedSnapshot || run.buildOnly) throw new UserError(`${run.buildProject} deploys from its own pipeline: build the branch and choose an environment.`);
    if (!run.branch) throw new UserError('Choose a branch.');
    if (!run.env) throw new UserError('Choose an environment.');
    delete run.buildParams[envParam]; // set from env only
    return Object.assign(run, { selfDeploy: true, envParam, deployProjectName: run.buildProject });
  }

  if (run.buildOnly) run.env = null;
  else if (!run.deployProjectName) throw new UserError('Choose the project to deploy.');
  else if (!envs.includes(run.env)) throw new UserError(`Environment must be one of: ${envs.join(', ')}`);
  if (!run.snapshot && (!run.buildProject || !run.branch)) throw new UserError('Choose a build project and branch, or enter an existing snapshot.');
  const names = lastMeta && lastMeta.deployProjectNames;
  if (!run.buildOnly && names && !names.includes(run.deployProjectName)) {
    throw new UserError(`"${run.deployProjectName}" is not a ${config.deployParams.projectName} choice in the deploy job.`);
  }

  return run;
}

function addRun(run) {
  runs.unshift(run);
  runs.splice(MAX_RUNS);
  log(run, run.branchCreate ? `Creating ${run.branch} from ${run.branchCreate.parentBranch} in ${run.branchCreate.repo}` : run.lockAction ? `${run.lockAction === 'lock' ? 'Locking' : 'Unlocking'} ${run.branch} in ${run.buildProject}` : run.restart ? `Restarting ${run.deployProjectName} in ${run.env}` : run.latestFromBranch
    ? `Deploying latest successful build of ${run.branch} to ${run.env}`
    : run.snapshot
      ? `Deploying existing snapshot ${run.snapshot} to ${run.env}`
      : `Building ${run.buildProject} @ ${run.branch}${run.buildOnly ? ' (build only)' : run.selfDeploy ? ` (pipeline deploys to ${run.env})` : ''}`);
}

function startRun(input) {
  const run = createRun(input);
  addRun(run);
  saveRuns();
  execute(run);
  return run;
}

// ---------- release rollouts: execution ----------

// One run per app, all for the same branch and environment. Every app is validated before any is created; builds and
// deploys then run through separate limited queues (see runRollout).
// Modes: 'latest' deploys each app's latest successful build, 'build' builds then deploys, 'buildonly' only builds
// (no environment; prepare() ends the run, so the deploy queue is never used).
// 'lock' / 'unlock' run the branch_lock_unlock job once per selected repo (no environment, nothing built).
const ROLLOUT_MODES = ['latest', 'build', 'buildonly', 'lock', 'unlock'];
function startRollout(input) {
  const branch = str(input.branch);
  const mode = ROLLOUT_MODES.includes(input.mode) ? input.mode : 'latest';
  const buildOnly = mode === 'buildonly';
  const lockAction = mode === 'lock' || mode === 'unlock' ? mode : undefined;
  const apps = [...new Set((Array.isArray(input.apps) ? input.apps : []).map(str).filter(Boolean))];
  if (!branch) throw new UserError('Choose a release branch.');
  if (!apps.length) throw new UserError('Select at least one app.');
  if (apps.length > 100) throw new UserError('A rollout can include at most 100 apps.');
  const known = lastMeta && lastMeta.buildProjects;
  const unknown = known ? apps.filter((a) => !known.includes(a)) : [];
  if (unknown.length) throw new UserError(`Unknown project(s): ${unknown.join(', ')}`);
  // Their pipeline needs per-run choices (apps, platform, services) and deploys even when "only" building.
  const selfDeploy = lockAction ? [] : apps.filter((a) => (config.selfDeployProjects || {})[a]);
  if (selfDeploy.length) throw new UserError(`${selfDeploy.join(', ')} deploy from their own pipeline; use the Deploy page for them.`);

  const rollout = { id: crypto.randomBytes(4).toString('hex'), branch, env: buildOnly || lockAction ? null : str(input.env), mode, createdAt: Date.now(), runIds: [] };
  const items = apps.map((app) => createRun(
    { buildProject: app, branch, deployProjectName: app, env: input.env, latestFromBranch: mode === 'latest', buildOnly, lockAction,
      // Build options (skip UI build, Veracode, ...) apply to the builds of 'build' / 'buildonly' rollouts only;
      // prepare() sends each app just the parameters its own job defines.
      buildParams: mode === 'latest' || lockAction ? {} : input.buildParams },
    { status: 'pending', rolloutId: rollout.id }
  ));
  rollout.runIds = items.map((r) => r.id);
  // Newest-first list, so add in reverse to show the apps in the order they were chosen.
  [...items].reverse().forEach(addRun);
  items.forEach((r) => log(r, `Waiting to start (rollout of ${items.length} apps)`));
  rollouts.unshift(rollout);
  rollouts.splice(MAX_ROLLOUTS);
  saveRuns();
  saveRollouts();
  runRollout(rollout, items);
  return rollout;
}

// Branch creation: validates every field and every repo before anything is stored or sent, then one run per repo goes
// through the same build queue as rollouts (mode 'branchcreate'; nothing is deployed).
async function startBranchCreation(input) {
  const fields = checkBranchCreation(input);
  const requested = Array.isArray(input.repos) ? input.repos : [];
  if (!requested.length) throw new UserError('Select at least one repository.');
  if (requested.length > 100) throw new UserError('At most 100 repositories at a time.');
  if (requested.some((r) => typeof r !== 'string' || r !== r.trim())) throw new UserError('A repository name has stray whitespace; reselect it from the list.');
  const repos = [...new Set(requested)];
  // A repo name is only ever sent if it is in the list Jenkins itself offered; if re-reading it fails, the last list read
  // (the one the user picked from) is still a valid reference.
  const known = await getBranchCreateRepos(false).catch((err) => {
    if (!lastGoodRepos) throw err;
    console.warn(`Using the last repository list read from Jenkins: ${err.message}`);
    return lastGoodRepos;
  });
  const unknown = repos.filter((r) => !known.includes(r));
  if (unknown.length) throw new UserError(`Not a ${config.branchCreateParams.repos} choice in the Jenkins job: ${unknown.join(', ')}`);

  const rollout = { id: crypto.randomBytes(4).toString('hex'), branch: fields.newBranch, parentBranch: fields.parentBranch, newVersion: fields.newVersion,
    env: null, mode: 'branchcreate', createdAt: Date.now(), runIds: [] };
  const items = repos.map((repo) => ({
    id: crypto.randomBytes(4).toString('hex'), buildProject: repo, branch: fields.newBranch, deployProjectName: repo, env: null, snapshot: null,
    latestFromBranch: false, reusedSnapshot: false, buildOnly: false, buildParams: {}, status: 'pending', createdAt: Date.now(),
    build: null, deploy: null, log: [], rolloutId: rollout.id, branchCreate: { ...fields, repo },
  }));
  rollout.runIds = items.map((r) => r.id);
  [...items].reverse().forEach(addRun);
  items.forEach((r) => log(r, `Waiting to start (${items.length} repo${items.length === 1 ? '' : 's'})`));
  rollouts.unshift(rollout);
  rollouts.splice(MAX_ROLLOUTS);
  saveRuns();
  saveRollouts();
  runRollout(rollout, items);
  return rollout;
}

// Counting semaphore with a FIFO wait queue. startNow() lets one waiter skip the queue: it takes an extra slot above
// the limit, and release() only hands slots on while the count is back under the limit.
function semaphore(limit) {
  let active = 0;
  const waiting = []; // { key, resolve, reject }
  return {
    async acquire(key) {
      if (active < limit) {
        active++;
        return;
      }
      // Slot handed over by release() or startNow(); cancel() rejects instead (no slot taken, nothing to release).
      await new Promise((resolve, reject) => waiting.push({ key, resolve, reject }));
    },
    cancel(key, err) {
      const i = waiting.findIndex((w) => w.key === key);
      if (i < 0) return false;
      waiting.splice(i, 1)[0].reject(err);
      return true;
    },
    release() {
      active--;
      while (active < limit && waiting.length) {
        active++;
        waiting.shift().resolve();
      }
    },
    startNow(key) {
      const i = waiting.findIndex((w) => w.key === key);
      if (i < 0) return false;
      const [w] = waiting.splice(i, 1);
      active++;
      w.resolve();
      return true;
    },
  };
}

// Queues of rollouts still running in this process (rollout id -> { builds, deploys }), for "Start now".
const rolloutQueues = new Map();

// Starts a queued rollout app now instead of waiting for a free slot: a pending app starts its build (or latest
// snapshot lookup), an app waiting for a deploy slot starts its deploy. Used when Jenkins has idle executors.
function startQueuedRun(id) {
  const run = runs.find((r) => r.id === id);
  if (!run) throw new UserError('Run not found.');
  const queues = run.rolloutId && rolloutQueues.get(run.rolloutId);
  const stage = run.status === 'pending' ? 'builds' : run.status === 'running' && run.waitingForDeploy ? 'deploys' : null;
  if (!queues || !stage || !queues[stage].startNow(run.id)) throw new UserError(`${run.buildProject} is no longer waiting in the queue.`);
  log(run, `Started now by the user (skipped the ${stage === 'builds' ? 'build' : 'deploy'} queue)`);
  return run;
}

// Aborts a pending or running run. A run waiting in a rollout queue ends at once (nothing in Jenkins to stop);
// otherwise the run's poll loop is woken and cancels the queued Jenkins item or stops the running build.
// Returns false when the run had already finished.
function abortRun(run) {
  if (run.status !== 'pending' && run.status !== 'running') return false;
  if (run.abortRequested) return true;
  run.abortRequested = true;
  log(run, 'Abort requested by the user');
  const queues = run.rolloutId && rolloutQueues.get(run.rolloutId);
  const err = new AbortError(run.status === 'pending' ? 'Aborted by the user before it started' : 'Aborted by the user before the deploy started');
  if (queues) {
    if (run.status === 'pending') queues.builds.cancel(run.id, err);
    else if (run.waitingForDeploy) queues.deploys.cancel(run.id, err);
  }
  const wake = wakers.get(run.id);
  if (wake) wake();
  return true;
}

function abortRunById(id) {
  const run = runs.find((r) => r.id === id);
  if (!run) throw new UserError('Run not found.');
  if (!abortRun(run)) throw new UserError(`${run.buildProject} has already finished.`);
  return run;
}

// Aborts every app of a rollout that hasn't finished yet.
function abortRollout(id) {
  const rollout = rollouts.find((r) => r.id === id);
  if (!rollout) throw new UserError('Rollout not found.');
  const n = rollout.runIds.map((rid) => runs.find((r) => r.id === rid)).filter((r) => r && abortRun(r)).length;
  if (!n) throw new UserError('Every app of this rollout has already finished.');
  return { aborted: n };
}

// Builds and deploys use separate slots: a build slot is freed the moment its build finishes, so the next app's
// build starts while the finished one waits for (or runs) its deploy. Apps enter each queue in order, so deploys
// happen in the order builds finish. In Latest snapshot mode the "build" phase is only a quick version lookup.
// startQueuedRun() can move a waiting app ahead of the limit.
async function runRollout(rollout, items) {
  // A retry while the rollout is still running joins its existing queues, so the concurrency limits keep holding.
  let q = rolloutQueues.get(rollout.id);
  if (!q) {
    q = {
      builds: semaphore(Math.max(1, config.rolloutBuildConcurrency || config.rolloutConcurrency || 4)),
      deploys: semaphore(Math.max(1, config.rolloutDeployConcurrency || 4)),
      active: 0,
    };
    rolloutQueues.set(rollout.id, q);
  }
  const { builds, deploys } = q;
  q.active += items.length;
  await Promise.all(items.map(async (run) => {
    try {
      await builds.acquire(run.id);
    } catch (err) {
      fail(run, err); // aborted while queued: nothing was triggered in Jenkins
      return finish(run);
    }
    let toDeploy = false;
    try {
      run.status = 'running';
      run.createdAt = Date.now();
      saveRuns();
      toDeploy = await prepare(run);
    } catch (err) {
      fail(run, err);
    } finally {
      builds.release();
    }
    if (!toDeploy) return finish(run);

    run.waitingForDeploy = true;
    saveRuns();
    try {
      await deploys.acquire(run.id);
    } catch (err) {
      fail(run, err); // aborted while waiting for a deploy slot: the build stays, nothing is deployed
      return finish(run);
    }
    run.waitingForDeploy = false;
    try {
      await deployStep(run);
    } catch (err) {
      fail(run, err);
    } finally {
      deploys.release();
      finish(run);
    }
  }));
  q.active -= items.length;
  if (q.active > 0) return; // a retry started meanwhile is still running
  rolloutQueues.delete(rollout.id);
  rollout.finishedAt = Date.now();
  saveRollouts();
}

// ---------- retry ----------
// Re-runs a failed / aborted / interrupted run with exactly the same inputs: the stored buildParams (so a RELEASE_BUILD
// run is rebuilt as a release and a snapshot run as a snapshot), branch, env and mode. If the build had already
// succeeded and only the deploy failed, the snapshot is kept and just the deploy runs again (no second build).
const RETRYABLE = ['failed', 'aborted', 'interrupted'];

function resetRun(run) {
  log(run, `Retry requested by the user (previous result: ${run.status}${run.error ? ` - ${run.error}` : ''})`);
  const keepBuild = Boolean(run.snapshot) && !run.latestFromBranch && !run.selfDeploy;
  run.status = run.rolloutId ? 'pending' : 'running';
  run.createdAt = Date.now();
  for (const k of ['error', 'abortRequested', 'finishedAt', 'waitingForDeploy']) delete run[k];
  run.deploy = null;
  if (!keepBuild) { run.build = null; if (!run.reusedSnapshot) run.snapshot = null; }
}

function retryRunById(id) {
  const run = runs.find((r) => r.id === id);
  if (!run) throw new UserError('Run not found.');
  if (!RETRYABLE.includes(run.status)) throw new UserError(`${run.buildProject} has not failed, so there is nothing to retry.`);
  resetRun(run);
  if (run.rolloutId) {
    const rollout = rollouts.find((r) => r.id === run.rolloutId);
    if (!rollout) throw new UserError('Rollout not found.');
    delete rollout.finishedAt;
    saveRollouts();
    runRollout(rollout, [run]);
  } else {
    execute(run);
  }
  return run;
}

// Retries every failed / aborted app of a rollout, queued under the rollout's usual concurrency limits.
function retryRollout(id) {
  const rollout = rollouts.find((r) => r.id === id);
  if (!rollout) throw new UserError('Rollout not found.');
  const items = rollout.runIds.map((rid) => runs.find((r) => r.id === rid)).filter((r) => r && RETRYABLE.includes(r.status));
  if (!items.length) throw new UserError('No app of this rollout has failed or been aborted.');
  items.forEach(resetRun);
  delete rollout.finishedAt;
  saveRollouts();
  runRollout(rollout, items);
  return { retried: items.length };
}

// ---------- health check ----------

// Ping URLs come only from health-endpoints.json (context path per app), so the browser can't make this server
// fetch arbitrary URLs. Groups are the Platform / Payment appGroups of the Release rollout page.
const health = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'health-endpoints.json'), 'utf8').replace(/^﻿/, ''));
  } catch (err) {
    console.warn(`Health check disabled: cannot read health-endpoints.json (${err.message})`);
    return { contextPaths: {} };
  }
})();
const healthEnvs = () => health.envs || [...config.allowedEnvs, ...(health.extraEnvs || [])];
const healthDomain = (env) => (health.envDomains || {})[env] || health.defaultDomain || 'finzly.net';

// The tenant goes into the host name, so it is restricted to a DNS label: the browser can't point pings at another host.
const healthTenant = (tenant) => {
  const t = (tenant || '').trim() || health.defaultTenant || 'banka';
  if (!/^[a-z0-9]([a-z0-9-]{0,40}[a-z0-9])?$/i.test(t)) throw new UserError('Tenant may contain only letters, digits and dashes.');
  return t.toLowerCase();
};

function healthUrl(env, app, tenant) {
  const contextPath = (health.contextPaths || {})[app];
  if (!contextPath) return null;
  const host = (health.envHosts || {})[env] || env;
  // A full URL (for a service exposed on another host) replaces the template.
  if (/^https?:\/\//.test(contextPath)) return contextPath.replace('{env}', host).replace('{tenant}', healthTenant(tenant));
  return (health.urlTemplate || '').replace('{tenant}', healthTenant(tenant)).replace('{env}', host).replace('{domain}', healthDomain(env)).replace('{contextPath}', contextPath);
}

function getHealthConfig() {
  const envs = healthEnvs();
  return {
    envs,
    urlTemplate: health.urlTemplate || '',
    defaultDomain: health.defaultDomain || 'finzly.net',
    envDomains: health.envDomains || {},
    envHosts: health.envHosts || {},
    defaultTenant: health.defaultTenant || 'banka',
    concurrency: health.concurrency || 6,
    groups: Object.entries(config.appGroups || {}).map(([name, apps]) => ({
      name,
      apps: apps.map((app) => ({ app, contextPath: (health.contextPaths || {})[app] || null })),
    })),
  };
}

// One GET per call (plus one retry on a dropped connection): the result should show what the app answers right now.
// Redirects are not followed;
// the ingress answers unknown paths with a 301 to /auth, which would otherwise look like a healthy 200 login page.
async function pingApp(env, app, tenant) {
  if (!healthEnvs().includes(env)) throw new UserError(`Environment must be one of: ${healthEnvs().join(', ')}`);
  const url = healthUrl(env, app, tenant);
  if (!url) throw new UserError(`No ping path configured for ${app} in health-endpoints.json.`);
  const timeoutMs = (health.timeoutSeconds || 15) * 1000;
  const started = Date.now();
  const result = { app, env, url, ok: false, status: null, ms: null, error: null, checkedAt: started };
  try {
    // A dropped connection (ECONNRESET etc.) gets one more try so a network blip isn't reported as an outage.
    // HTTP errors and timeouts are real answers and are never retried.
    const get = () => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const res = await get().catch((err) => {
      if (err.name === 'TimeoutError') throw err;
      return get();
    });
    result.ms = Date.now() - started;
    result.status = res.status;
    const raw = await res.text().catch(() => '');
    result.ok = res.status >= 200 && res.status < 300;
    if (res.status >= 300 && res.status < 400) {
      const to = (res.headers.get('location') || '').replace(/^https?:\/\/[^/]+/, '');
      result.error = `Redirected${to ? ` to ${to}` : ''}: the app is not deployed or not routed`;
    } else if (!result.ok) {
      // Ingress error pages repeat the reason in <title> and <h1>; keep it once, without the status code.
      const title = (raw.match(/<title>([^<]*)<\/title>/i) || [])[1];
      const reason = (title || raw.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().replace(new RegExp(`^${res.status}\\s*`), '');
      result.error = `HTTP ${res.status}${reason ? `: ${reason.slice(0, 160)}` : ''}`;
    }
  } catch (err) {
    result.ms = Date.now() - started;
    result.error = err.name === 'TimeoutError'
      ? `No response within ${timeoutMs / 1000}s`
      : `Unreachable (${(err.cause && (err.cause.code || err.cause.message)) || err.message})`;
  }
  return result;
}

// ---------- deployed versions (Skooner / Kubernetes API) ----------

// Read-only: one GET of the namespace's deployments per call. The URL comes from skooner.json, never from the request.
const skooner = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'skooner.json'), 'utf8').replace(/^﻿/, ''));
  } catch (err) {
    console.warn(`Deployed versions disabled: cannot read skooner.json (${err.message})`);
    return { clusters: {} };
  }
})();

function skoonerCluster(env) {
  const entry = Object.entries(skooner.clusters || {}).find(([, c]) => c.url && (env.startsWith(c.envPrefix) || (c.envPrefixes || []).some((p) => env.startsWith(p))));
  if (!entry) return null;
  // SKOONER_URL_<CLUSTER> overrides the file (used to point the portal at dev/mock-skooner.js).
  const url = process.env[`SKOONER_URL_${entry[0].toUpperCase()}`] || entry[1].url;
  return { name: entry[0], url: url.replace(/\/+$/, '') };
}

// image "docker.finzly.net/bankos-galaxy-portal:release-6.2.2.11.0.15.RELEASE" -> { name: "galaxy-portal", tag: "release-..." }
function parseImage(image) {
  const last = image.split('/').pop();
  const i = last.lastIndexOf(':');
  const repo = i < 0 ? last : last.slice(0, i);
  const prefix = skooner.imagePrefix || '';
  return { name: prefix && repo.startsWith(prefix) ? repo.slice(prefix.length) : repo, tag: i < 0 ? '' : last.slice(i + 1) };
}

async function getDeployedVersions(env) {
  if (!healthEnvs().includes(env)) throw new UserError(`Environment must be one of: ${healthEnvs().join(', ')}`);
  const cluster = skoonerCluster(env);
  if (!cluster) throw new UserError(`No Skooner URL for "${env}" in skooner.json.`);
  const token = process.env[`SKOONER_TOKEN_${cluster.name.toUpperCase()}`] || process.env.SKOONER_TOKEN;
  if (!token) throw new UserError(`Set SKOONER_TOKEN_${cluster.name.toUpperCase()} (or SKOONER_TOKEN) to a read-only service-account token and restart the portal.`);
  // Read-only GET, so a dropped or timed-out connection gets one more try (a first connection over VPN can be slow).
  // Pods, not deployments: the service-account tokens in use can list pods but get 403 on deployments / replicasets.
  const get = () => fetch(`${cluster.url}/api/v1/namespaces/${encodeURIComponent(env)}/pods`, {
    headers: { Authorization: `Bearer ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(20000),
  });
  const res = await get().catch(() => sleep(1000).then(get)).catch((err) => {
    throw new UserError(`Cannot reach Skooner at ${cluster.url} (${(err.cause && (err.cause.code || err.cause.message)) || err.message}). Check the VPN, then run the check again.`);
  });
  if (res.status === 401 || res.status === 403) throw new UserError(`Skooner rejected the token for pods in ${env} (HTTP ${res.status}). The token needs get/list on pods in that namespace.`);
  if (!res.ok) throw new UserError(`Skooner answered HTTP ${res.status} for namespace ${env}.`);
  const items = (await res.json()).items || [];
  // Group pods by app (the "app" label, else the image name) and keep the distinct image tags: during a rollout old and
  // new pods run side by side, and both tags are shown. Finished pods (jobs) are ignored.
  const byApp = new Map();
  for (const p of items) {
    const phase = (p.status || {}).phase;
    const c = ((p.spec || {}).containers || [])[0];
    if (!c || phase === 'Succeeded' || phase === 'Failed') continue;
    const img = parseImage(c.image || '');
    const ready = ((p.status || {}).conditions || []).some((x) => x.type === 'Ready' && x.status === 'True');
    const key = ((p.metadata.labels || {}).app) || img.name;
    const g = byApp.get(key) || { pods: [] };
    g.pods.push({ image: c.image, tag: img.tag, ready, imageName: img.name, pod: p.metadata.name });
    byApp.set(key, g);
  }
  const index = new Map();
  for (const [key, g] of byApp) {
    const tags = [...new Set(g.pods.map((x) => x.tag).filter(Boolean))];
    const link = cluster.url + (skooner.podPath || '/#!pod/{namespace}/{name}').replace('{namespace}', encodeURIComponent(env)).replace('{name}', encodeURIComponent(g.pods[0].pod));
    const entry = { link, deployment: key, image: g.pods[0].image, tag: tags.join(', '), ready: g.pods.filter((x) => x.ready).length, replicas: g.pods.length };
    for (const k of [key, g.pods[0].imageName]) if (k && !index.has(k)) index.set(k, entry);
  }
  const versions = {};
  for (const apps of Object.values(config.appGroups || {})) for (const app of apps) versions[app] = index.get((skooner.aliases || {})[app] || app) || index.get(app) || null;
  return { env, namespace: env, source: cluster.url, checkedAt: Date.now(), versions };
}

class UserError extends Error {}

// ---------- HTTP ----------

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

// ---------- UI (React app built by `npm run build` in web/ into dist/) ----------
const distDir = path.join(__dirname, 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.map': 'application/json',
};

// Serves a file from dist/ (never outside it). Hashed build assets are immutable; index.html is never cached so a rebuilt
// UI shows up on the next refresh. Unknown paths without an extension get index.html (client-side routes).
// Returns false when there is no build, so the caller can fall back to the old single-file UI.
function serveUi(req, res, pathname) {
  const index = path.join(distDir, 'index.html');
  if (!fs.existsSync(index)) return false;
  let file;
  try {
    file = path.resolve(distDir, '.' + decodeURIComponent(pathname));
  } catch {
    file = '';
  }
  if (!file.startsWith(distDir + path.sep)) file = index; // traversal attempt or malformed path
  let stat = fs.statSync(index);
  try {
    const s = fs.statSync(file);
    if (s.isFile()) stat = s;
    else file = index;
  } catch {
    if (path.extname(pathname)) { sendJson(res, 404, { error: 'Not found' }); return true; }
    file = index;
  }
  const ext = path.extname(file).toLowerCase();
  const immutable = file !== index && pathname.startsWith('/assets/');
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') res.end();
  else fs.createReadStream(file).pipe(res);
  return true;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 100_000) reject(new UserError('Request too large'));
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch {
        reject(new UserError('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/')) {
      if (serveUi(req, res, url.pathname)) return;
    }
    if (req.method === 'GET' && url.pathname === '/api/meta') return sendJson(res, 200, await getMeta());
    if (req.method === 'GET' && url.pathname === '/api/branches') {
      return sendJson(res, 200, await getBranches(url.searchParams.get('project') || ''));
    }
    if (req.method === 'GET' && url.pathname === '/api/build-params') {
      return sendJson(res, 200, await getBuildParams(url.searchParams.get('project') || '', url.searchParams.get('branch') || ''));
    }
    if (req.method === 'GET' && url.pathname === '/api/runs') return sendJson(res, 200, runs);
    const refresh = url.searchParams.get('refresh') === '1';
    if (req.method === 'GET' && url.pathname === '/api/release-branches') return sendJson(res, 200, await getReleaseBranches(refresh));
    if (req.method === 'GET' && url.pathname === '/api/release-apps') {
      return sendJson(res, 200, await getReleaseApps(url.searchParams.get('branch') || '', refresh));
    }
    if (req.method === 'GET' && url.pathname === '/api/rollouts') return sendJson(res, 200, rollouts);
    if (req.method === 'GET' && url.pathname === '/api/health/config') return sendJson(res, 200, getHealthConfig());
    if (req.method === 'GET' && url.pathname === '/api/health/ping') {
      return sendJson(res, 200, await pingApp(url.searchParams.get('env') || '', url.searchParams.get('app') || '', url.searchParams.get('tenant') || ''));
    }
    if (req.method === 'GET' && url.pathname === '/api/health/versions') {
      return sendJson(res, 200, await getDeployedVersions(url.searchParams.get('env') || ''));
    }
    if (req.method === 'GET' && url.pathname === '/api/branch-create/config') return sendJson(res, 200, await getBranchCreateConfig(refresh));
    if (req.method === 'POST' && url.pathname === '/api/branch-creations') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new UserError('Expected application/json');
      return sendJson(res, 201, await startBranchCreation(await readBody(req)));
    }
    if (req.method === 'POST' && url.pathname === '/api/rollouts') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new UserError('Expected application/json');
      return sendJson(res, 201, startRollout(await readBody(req)));
    }
    if (req.method === 'POST' && url.pathname === '/api/scan-branches') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new UserError('Expected application/json');
      return sendJson(res, 200, await scanBranches(str((await readBody(req)).project)));
    }
    if (req.method === 'POST' && url.pathname === '/api/scan-group') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new UserError('Expected application/json');
      return sendJson(res, 200, await scanGroup(str((await readBody(req)).group)));
    }
    // Abort: JSON content type required for the same reason as POST /api/runs (forces a CORS preflight).
    const abortMatch = req.method === 'POST' && url.pathname.match(/^\/api\/(runs|rollouts)\/([0-9a-f]{8})\/abort$/);
    if (abortMatch) {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new UserError('Expected application/json');
      const result = abortMatch[1] === 'runs' ? abortRunById(abortMatch[2]) : abortRollout(abortMatch[2]);
      saveRuns();
      return sendJson(res, 200, result);
    }
    const retryMatch = req.method === 'POST' && url.pathname.match(/^\/api\/(runs|rollouts)\/([0-9a-f]{8})\/retry$/);
    if (retryMatch) {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new UserError('Expected application/json');
      const result = retryMatch[1] === 'runs' ? retryRunById(retryMatch[2]) : retryRollout(retryMatch[2]);
      saveRuns();
      return sendJson(res, 200, result);
    }
    const startMatch = req.method === 'POST' && url.pathname.match(/^\/api\/runs\/([0-9a-f]{8})\/start$/);
    if (startMatch) {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new UserError('Expected application/json');
      const run = startQueuedRun(startMatch[1]);
      saveRuns();
      return sendJson(res, 200, run);
    }
    if (req.method === 'POST' && url.pathname === '/api/runs') {
      // Requiring JSON forces a CORS preflight, so other websites cannot trigger deploys through this local server.
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new UserError('Expected application/json');
      return sendJson(res, 201, startRun(await readBody(req)));
    }
    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, err instanceof UserError ? 400 : 502, { error: err.message });
  }
});

if (process.argv.includes('--check')) {
  getMeta()
    .then((meta) => {
      console.log(`Jenkins:            ${meta.jenkinsUrl}`);
      console.log(`Build projects:     ${meta.buildProjects.join(', ')}`);
      console.log(`${config.deployParams.projectName} choices: ${meta.deployProjectNames ? meta.deployProjectNames.join(', ') : '(free text)'}`);
      console.log(`${config.deployParams.env} choices:          ${meta.envs.join(', ')}`);
      if (meta.missingParams.length) console.log(`WARNING: deploy job has no parameter(s): ${meta.missingParams.join(', ')}`);
      console.log(meta.restart ? `Restart job:        ${meta.restart.jobName} (${meta.restart.apps.length} apps, envs ${meta.restart.envs.join(', ')})`
        : 'Restart job:        not available (check restartJob / restartParams in portal.config.json)');
      for (const [group, apps] of Object.entries(meta.appGroups)) {
        const unknown = apps.filter((a) => !meta.buildProjects.includes(a));
        console.log(`Group ${group}: ${apps.length} apps${unknown.length ? `, NOT in Jenkins: ${unknown.join(', ')}` : ''}`);
        const noPing = apps.filter((a) => !healthUrl('dev', a));
        if (noPing.length) console.log(`  no ping path in health-endpoints.json: ${noPing.join(', ')}`);
      }
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
} else {
  server.listen(config.port, '127.0.0.1', () => {
    console.log(`Build & Deploy portal: http://localhost:${config.port}  (Jenkins: ${jenkinsBase})`);
  });
}
