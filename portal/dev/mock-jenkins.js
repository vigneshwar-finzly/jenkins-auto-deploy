// Minimal fake Jenkins for exercising the portal end to end without touching the real one.
//
// Usage (PowerShell), from the portal folder:
//   node dev\mock-jenkins.js                                   # listens on http://localhost:4599
//   $env:JENKINS_URL='http://localhost:4599'; $env:JENKINS_USER='tester'; $env:JENKINS_TOKEN='x'
//   node server.js                                             # in a second window
//
// Optional: $env:MOCK_BUILD_SECONDS / $env:MOCK_DEPLOY_SECONDS (default 4 each) set how long builds / deploys run.
//
// Projects: galaxy-payment-template (feature/PM-42507, develop, release-7.0.0.0, release-6.9.0), galaxy-ach,
// galaxy-rtp, galaxy-fednow, galaxy-fee (develop, release-7.0.0.0) and galaxy-portal (release-7.0.0.0, never built
// successfully, to exercise the disabled state on the Release rollout page). Branch jobs report last successful
// build #12 and next #13. Every triggered job gets its own queue item and build number, waits one queue poll for an
// executor, then runs for the configured time and succeeds. The very first build status poll drops the connection
// on purpose, to exercise the portal's retry logic.
// POST queue/cancelItem?id=N and POST <build>/stop are supported, so Abort can be tested.
// GET /__received lists every request it saw (send any Authorization header).
// Test runs land in the real portal/runs.json unless you run a copy of the portal from another folder.
const http = require('http');
const PORT = 4599;
const base = `http://localhost:${PORT}`;
const builds = 'job/BankOS/job/Builds';
const deploy = 'job/BankOS/job/Deployments/job/Dev-Test/job/k8s-dev-test-deployment';
const restart = 'job/BankOS/job/Deployments/job/Dev-Test/job/k8s-dev-test-restart';
const lockJob = 'job/GitHub/job/branch_lock_unlock';
const createJob = 'job/GitHub/job/create-branches-updateversion';
const DURATION = { build: (+process.env.MOCK_BUILD_SECONDS || 4) * 1000, deploy: (+process.env.MOCK_DEPLOY_SECONDS || 4) * 1000 };

const projects = {
  'galaxy-ach': ['develop', 'release-7.0.0.0'],
  'galaxy-fednow': ['develop', 'release-7.0.0.0'],
  'galaxy-fee': ['develop', 'release-7.0.0.0'],
  'galaxy-payment-template': ['feature%2FPM-42507', 'develop', 'release-7.0.0.0', 'release-6.9.0'],
  'galaxy-portal': ['release-7.0.0.0'],
  'galaxy-rtp': ['develop', 'release-7.0.0.0'],
  // Self-deploying pipeline (selfDeployProjects): the branch job deploys to STAGE itself.
  'galaxy-serverless': ['develop', 'release-7.0.0.0'],
};
const SERVERLESS_PARAMS = [
  { name: 'DEPLOYMENT_APPS', type: 'ChoiceParameterDefinition', choices: ['services', 'layers', 'all'], defaultParameterValue: { value: 'services' } },
  { name: 'PLATFORM', type: 'ChoiceParameterDefinition', choices: ['all', 'java', 'nodejs', 'python'], defaultParameterValue: { value: 'all' } },
  { name: 'STAGE', type: 'ChoiceParameterDefinition', choices: ['dev', 'dev2', 'test', 'qa4', 'uat1'], defaultParameterValue: { value: 'dev' } },
  { name: 'NAME_OF_SERVICES', type: 'TextParameterDefinition', description: 'Use "all" to deploy all services', defaultParameterValue: { value: '' } },
  { name: 'SONAR_ENABLED', type: 'BooleanParameterDefinition', defaultParameterValue: { value: false } },
];

const queue = {};        // queue id -> { kind, job, polls, number, url }
const running = {};      // "<job path>/<number>" -> { number, startedAt, duration }
const nextNumber = { build: 13, deploy: 88 };
const indexing = {};      // project -> { startedAt, n } of its last branch scan
let nextQueueId = 1;
let droppedOnce = false;
const received = [];

function enqueue(kind, job, res) {
  const id = nextQueueId++;
  queue[id] = { kind, job, polls: 0 };
  res.writeHead(201, { Location: `${base}/queue/item/${id}/` });
  res.end();
}

http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const p = req.url.split('?')[0].replace(/^\//, '');
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    received.push(`${req.method} ${p} ${body}`);
    if (!req.headers.authorization) { res.writeHead(401); return res.end(); }
    if (p === '__received') return json(received);
    if (p === 'me/api/json') return json({ id: 'tester', fullName: 'Test User' });

    // Same shape whether the portal asks for jobs[name] or jobs[name,jobs[name]] (the release branch index).
    if (p === `${builds}/api/json`) {
      return json({ jobs: Object.entries(projects).map(([name, branches]) => ({ name, jobs: branches.map((b) => ({ name: b })) })) });
    }
    const project = p.match(/^job\/BankOS\/job\/Builds\/job\/([^/]+)\/api\/json$/);
    if (project && projects[project[1]]) return json({
      _class: 'org.jenkinsci.plugins.workflow.multibranch.WorkflowMultiBranchProject',
      jobs: projects[project[1]].map((name) => ({
        name, nextBuildNumber: 13,
        lastBuild: { number: 12, result: 'SUCCESS', timestamp: Date.now() - 3600e3 },
        lastSuccessfulBuild: { number: 12, timestamp: Date.now() - 3600e3 },
      })),
    });
    // Branch scan: POST <project>/build starts a 3 s "indexing" that adds a new branch (feature/NEW-<n>) when done.
    // Its log is reported like Jenkins' progressiveText: X-More-Data while running, X-Text-Size the log length.
    const scan = req.method === 'POST' && p.match(/^job\/BankOS\/job\/Builds\/job\/([^/]+)\/build$/);
    if (scan && projects[scan[1]]) {
      const name = scan[1];
      indexing[name] = { startedAt: Date.now(), n: (indexing[name] ? indexing[name].n : 0) + 1 };
      setTimeout(() => projects[name].unshift(`feature%2FNEW-${indexing[name].n}`), 3000);
      res.writeHead(302, { Location: `${base}/${p.replace(/\/build$/, '/')}` });
      return res.end();
    }
    const idx = p.match(/^job\/BankOS\/job\/Builds\/job\/([^/]+)\/indexing\/logText\/progressiveText$/);
    if (idx && projects[idx[1]]) {
      const s = indexing[idx[1]];
      const runningScan = s && Date.now() - s.startedAt < 3000;
      const headers = { 'Content-Type': 'text/plain', 'X-Text-Size': String(s ? (runningScan ? 120 : 400 + s.n) : 300) };
      if (runningScan) headers['X-More-Data'] = 'true';
      res.writeHead(200, headers);
      return res.end('');
    }
    if (p === `${deploy}/api/json`) return json({ property: [{ parameterDefinitions: [
      // Same names as the real k8s-dev-test-deployment job. APPLICATION_NAME is Active Choices there, which
      // exposes no choices through the API, so none are listed here either.
      { name: 'APPLICATION_NAME', type: 'ChoiceParameter' },
      { name: 'ENVIRONMENT', type: 'ChoiceParameterDefinition', choices: ['dev', 'dev2', 'test'] },
      { name: 'DEPLOY_VERSION', type: 'StringParameterDefinition' }] }] });
    if (req.method === 'POST' && p === `${deploy}/buildWithParameters`) return enqueue('deploy', deploy, res);
    // Restart job: plain choice parameters (the real one lists ~200 apps).
    if (p === `${restart}/api/json`) return json({ property: [{ parameterDefinitions: [
      { name: 'ENVIRONMENT', type: 'ChoiceParameterDefinition', choices: ['dev', 'dev2', 'test'] },
      { name: 'APPLICATION_NAME', type: 'ChoiceParameterDefinition', choices: ['galaxy-ach', 'galaxy-payment', 'galaxy-rtp'] }] }] });
    if (req.method === 'POST' && p === `${restart}/buildWithParameters`) return enqueue('deploy', restart, res);

    // Branch lock / unlock job (GitHub/branch_lock_unlock): counts as a deploy-kind job for the queue/build simulation.
    if (req.method === 'POST' && p === `${lockJob}/buildWithParameters`) return enqueue('deploy', lockJob, res);

    // Branch creation job (GitHub/create-branches-updateversion): its repo list is only in the build form's HTML.
    if (req.method === 'GET' && p === `${createJob}/build`) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(['galaxy-ach', 'galaxy-accounts', 'galaxy_templates', 'galaxy-payment-template', 'galaxy-ach', 'bankos-quicksight-reporting', 'galaxy-customersbank-clientadapter']
        .map((r) => `<input name="REPO_NAMES.value" json="${r}" type="checkbox" value="${r}">`).join('\n'));
    }
    if (req.method === 'POST' && p === `${createJob}/buildWithParameters`) return enqueue('deploy', createJob, res);

    const branch = p.match(/^(job\/BankOS\/job\/Builds\/job\/([^/]+)\/job\/[^/]+)\/(api\/json|buildWithParameters|build)$/);
    if (branch && branch[3] === 'api/json') {
      const neverBuilt = branch[2] === 'galaxy-portal';
      return json({
        nextBuildNumber: neverBuilt ? 2 : 13,
        lastBuild: { number: neverBuilt ? 1 : 12, result: neverBuilt ? 'FAILURE' : 'SUCCESS', timestamp: Date.now() - 3600e3 },
        lastSuccessfulBuild: neverBuilt ? null : { number: 12, timestamp: Date.now() - 3600e3 },
        property: [{ parameterDefinitions: branch[2] === 'galaxy-serverless' ? SERVERLESS_PARAMS : [
          { name: 'SKIP_UI_BUILD', type: 'BooleanParameterDefinition' }, { name: 'TRIVY_ENABLED', type: 'BooleanParameterDefinition' }] }],
      });
    }
    if (branch && req.method === 'POST') return enqueue('build', branch[1], res);

    // Abort: cancel a queued item (real Jenkins answers 302), or stop a running build (ends as ABORTED).
    if (req.method === 'POST' && p === 'queue/cancelItem') {
      const item = queue[new URL(req.url, base).searchParams.get('id')];
      if (item && !item.number) item.cancelled = true;
      res.writeHead(302, { Location: `${base}/queue/` });
      return res.end();
    }
    const stop = req.method === 'POST' && p.match(/^(.*\/\d+)\/stop$/);
    if (stop && running[stop[1]]) {
      running[stop[1]].aborted = true;
      res.writeHead(302, { Location: `${base}/${stop[1]}/` });
      return res.end();
    }

    const q = p.match(/^queue\/item\/(\d+)\/api\/json$/);
    if (q && queue[q[1]]) {
      const item = queue[q[1]];
      if (item.cancelled) return json({ cancelled: true });
      if (++item.polls < 2) return json({ why: 'Waiting for next available executor' });
      if (!item.number) {
        item.number = nextNumber[item.kind]++;
        item.url = `${base}/${item.job}/${item.number}/`;
        running[`${item.job}/${item.number}`] = { number: item.number, startedAt: Date.now(), duration: DURATION[item.kind] };
      }
      return json({ executable: { url: item.url, number: item.number } });
    }

    const b = p.match(/^(.*\/\d+)\/api\/json$/);
    if (b && running[b[1]]) {
      if (!droppedOnce) { droppedOnce = true; return req.socket.destroy(); } // simulate a network drop
      const r = running[b[1]];
      const done = r.aborted || Date.now() - r.startedAt >= r.duration;
      return json({ number: r.number, building: !done, result: done ? (r.aborted ? 'ABORTED' : 'SUCCESS') : null, timestamp: r.startedAt,
        estimatedDuration: r.duration, duration: done ? r.duration : 0 });
    }
    res.writeHead(404); res.end('not found ' + p);
  });
}).listen(PORT, () => console.log(`mock jenkins on ${PORT} (build ${DURATION.build / 1000}s, deploy ${DURATION.deploy / 1000}s)`));
