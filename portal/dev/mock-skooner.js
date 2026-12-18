// Fake Skooner / Kubernetes API for testing deployed versions. Run: node dev\mock-skooner.js   (port 4598)
// Requires "Authorization: Bearer test-token". Serves deployments for namespace uat5 only.
const http = require('http');

// Pods only: the real tokens can list pods but get 403 on deployments.
const pod = (name, image, { app = name.replace(/-[a-z0-9]+-[a-z0-9]+$/, ''), ready = true, phase = 'Running' } = {}) => ({
  metadata: { name, labels: app ? { app } : {} },
  spec: { containers: [{ name: app || name, image }] },
  status: { phase, conditions: [{ type: 'Ready', status: ready ? 'True' : 'False' }] },
});

const namespaces = {
  uat5: [
    pod('galaxy-portal-74b6957556-4c8nf', 'docker.finzly.net/bankos-galaxy-portal:release-6.2.2.11.0.15.RELEASE'),
    pod('galaxy-admin-aaa-111', 'docker.finzly.net/bankos-galaxy-admin:release-6.2.2.11.0.9.RELEASE'),
    pod('galaxy-admin-bbb-222', 'docker.finzly.net/bankos-galaxy-admin:release-6.2.2.11.0.10.RELEASE', { ready: false }), // rollout in progress
    pod('galaxy-accounting-ccc-333', 'docker.finzly.net/bankos-galaxy-accounting:release-6.2.2.11.0.4.RELEASE', { app: '' }), // no app label -> matched by image name
    pod('galaxy-fee-job-ddd-444', 'docker.finzly.net/bankos-galaxy-fee:release-6.2.2.11.0.1.RELEASE', { phase: 'Succeeded' }), // finished job, ignored
  ],
};

http.createServer((req, res) => {
  const received = `${req.method} ${req.url}`;
  console.log(received, req.headers.authorization ? '(auth)' : '(no auth)');
  if (req.headers.authorization !== 'Bearer test-token') { res.writeHead(401); return res.end('Unauthorized'); }
  const m = req.url.match(/^\/api\/v1\/namespaces\/([^/]+)\/pods$/);
  if (req.method !== 'GET' || !m) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ items: namespaces[m[1]] || [] }));
}).listen(4598, '127.0.0.1', () => console.log('Mock Skooner on http://127.0.0.1:4598'));
