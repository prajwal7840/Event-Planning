const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { LoadBalancer } = require('../scale/balancer');

const servers = [];
after(() => servers.forEach(s => s.close()));

function backend(name, { delayMs = 0 } = {}) {
  const hits = { GET: 0, POST: 0, bodies: [] };
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', c => { body += c; });
    req.on('end', () => {
      if (req.url === '/api/health') { res.writeHead(200); return res.end('ok'); }
      hits[req.method] = (hits[req.method] || 0) + 1; if (body) hits.bodies.push(body);
      setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ served: name, method: req.method, body })); }, delayMs);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => { servers.push(server); resolve({ name, server, port: server.address().port, hits }); }));
}
async function balancerWith(backends, options = {}) {
  const events = [];
  const lb = new LoadBalancer({ port: 0, healthIntervalMs: 0, onEvent: e => events.push(e), ...options });
  backends.forEach(b => lb.addBackend(b.name, '127.0.0.1', b.port));
  await lb.listen(); servers.push({ close: () => lb.close() });
  return { lb, events };
}
function call(lb, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: lb.port, method, path: '/api/x', agent: false, headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {} }, res => {
      let text = ''; res.on('data', c => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, served: res.headers['x-served-by'], json: (() => { try { return JSON.parse(text); } catch (e) { return null; } })() }));
    });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}

test('requests are spread across servers and every response says which server answered', async () => {
  const [a, b, c] = await Promise.all([backend('a'), backend('b'), backend('c')]);
  const { lb } = await balancerWith([a, b, c]);
  const counts = { a: 0, b: 0, c: 0 };
  for (let i = 0; i < 30; i += 1) { const r = await call(lb); assert.equal(r.status, 200); assert.equal(r.served, r.json.served); counts[r.served] += 1; }
  assert.deepEqual(Object.values(counts).sort(), [10, 10, 10], JSON.stringify(counts));
});

test('least-connections: a busy server is skipped while less busy ones exist', async () => {
  const { lb } = await balancerWith([]);
  lb.addBackend('x', '127.0.0.1', 1); lb.addBackend('y', '127.0.0.1', 1); lb.addBackend('z', '127.0.0.1', 1);
  lb.backends.get('x').inflight = 5;
  const picks = new Set(Array.from({ length: 20 }, () => lb.pick().id));
  assert.deepEqual([...picks].sort(), ['y', 'z'], 'x (5 in flight) is never chosen while y and z have 0');
  lb.backends.get('y').inflight = 3; lb.backends.get('z').inflight = 3;
  assert.ok(['y', 'z'].includes(lb.pick().id), 'x still has the most in flight (5 vs 3)');
  assert.equal(lb.pick(['y', 'z', 'x']), null);
});

test('real concurrency: a slow server ends up with fewer of the requests than a fast one', async () => {
  const [slow, fast] = await Promise.all([backend('slow', { delayMs: 250 }), backend('fast', { delayMs: 0 })]);
  const { lb } = await balancerWith([slow, fast]);
  const results = [];
  const fire = async () => { results.push((await call(lb)).served); };
  const wave = Array.from({ length: 6 }, fire); await new Promise(r => setTimeout(r, 40));
  const second = Array.from({ length: 30 }, fire);
  await Promise.all([...wave, ...second]);
  const slowCount = results.filter(r => r === 'slow').length;
  assert.ok(slowCount < results.length / 2, `slow server got ${slowCount} of ${results.length}`);
});

test('a dead server: reads are retried on another server and the dead one is taken out of rotation', async () => {
  const [dead, alive] = await Promise.all([backend('dead'), backend('alive')]);
  const { lb, events } = await balancerWith([dead, alive]);
  await new Promise(resolve => dead.server.close(resolve));
  const statuses = []; const servedBy = new Set();
  for (let i = 0; i < 12; i += 1) { const r = await call(lb); statuses.push(r.status); servedBy.add(r.served); }
  assert.ok(statuses.every(s => s === 200), `all reads should succeed: ${statuses}`);
  assert.deepEqual([...servedBy], ['alive']);
  assert.ok(lb.stats().totals.retries >= 1);
  assert.ok(events.some(e => e.type === 'backend_ejected' && e.instance === 'dead'));
  assert.equal(lb.stats().backends.find(x => x.id === 'dead').ejected, true);
});

test('writes are never retried, so a failing server cannot make a POST happen twice', async () => {
  const [dead, alive] = await Promise.all([backend('dead2'), backend('alive2')]);
  const { lb } = await balancerWith([dead, alive]);
  await new Promise(resolve => dead.server.close(resolve));
  lb.cursor = -1; // make the very next pick land on the dead server
  const first = lb.pick(); lb.cursor -= 1;
  assert.equal(first.id, 'dead2');
  const r = await call(lb, 'POST', JSON.stringify({ order: 1 }));
  assert.equal(r.status, 502);
  assert.equal(alive.hits.POST, 0, 'the other server must not have received the write');
  assert.equal(lb.stats().totals.badGateway, 1);
});

test('request bodies pass through unchanged', async () => {
  const one = await backend('echo');
  const { lb } = await balancerWith([one]);
  const body = JSON.stringify({ name: 'Gala', guests: 50 });
  const r = await call(lb, 'POST', body);
  assert.equal(r.status, 200); assert.equal(r.json.body, body); assert.deepEqual(one.hits.bodies, [body]);
});

test('a draining server gets no new requests, and finishing in-flight work is visible', async () => {
  const [a, b] = await Promise.all([backend('drain-a', { delayMs: 150 }), backend('drain-b')]);
  const { lb } = await balancerWith([a, b]);
  const inFlight = call(lb); // may land on either
  lb.setState('drain-a', 'draining');
  const served = new Set();
  for (let i = 0; i < 10; i += 1) served.add((await call(lb)).served);
  assert.deepEqual([...served], ['drain-b']);
  await inFlight;
  assert.equal(lb.inflight('drain-a'), 0);
});

test('no healthy server gives a clear 503; a restored server is used again after a health check passes', async () => {
  const solo = await backend('solo');
  const { lb, events } = await balancerWith([solo], { failuresToEject: 1 });
  lb.backends.get('solo').ejected = true;
  assert.equal((await call(lb)).status, 503);
  await lb.checkHealth();
  assert.ok(events.some(e => e.type === 'backend_restored'));
  assert.equal((await call(lb)).status, 200);
  assert.equal(lb.stats().totals.noBackend, 1);
});

test('active health checks eject a server that stops answering', async () => {
  const sick = await backend('sick');
  const { lb, events } = await balancerWith([sick], { failuresToEject: 2 });
  await new Promise(resolve => sick.server.close(resolve));
  await lb.checkHealth(); assert.equal(lb.backends.get('sick').ejected, false, 'one failure is tolerated');
  await lb.checkHealth(); assert.equal(lb.backends.get('sick').ejected, true);
  assert.ok(events.some(e => e.type === 'backend_ejected'));
});
