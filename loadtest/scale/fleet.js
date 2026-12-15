// Server fleet for scaling tests: N copies of the Gather API behind a load balancer, with an autoscaler.
// Started by the load-test worker (loadtest/worker/provision.js) as its own process:  LT_FLEET='{...}' node fleet.js
//
//   clients ──► load balancer (lbPort) ──► server-1 .. server-N  (each: node -r probe-preload.js server.js, own port)
//                     ▲                         │ all share one throw-away MySQL database (JWT logins are stateless)
//   admin API (adminPort) ◄── worker             └─ every second: read event-loop utilization -> autoscaler decision
'use strict';
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { LoadBalancer } = require('./balancer');
const { Autoscaler } = require('./autoscaler');

const cfg = JSON.parse(process.env.LT_FLEET);
const ROOT = cfg.root;
const PRELOAD = path.join(__dirname, '../worker/probe-preload.js');
const HOST = '127.0.0.1';
const startedAt = Date.now();
const events = [];
let eventSeq = 0;
let lastAdminAt = Date.now();
let shuttingDown = false;

const instances = new Map(); // id -> instance record
let nextNumber = 1;
const usedSlots = new Set();

const autoscaler = new Autoscaler({ ...cfg.scale, enabled: false }); // the worker switches it on when the test traffic starts
const balancer = new LoadBalancer({
  host: HOST, port: cfg.lbPort, onEvent: e => addEvent(e.type, { instance: e.instance, reason: e.reason })
});

function addEvent(type, detail = {}) {
  const event = { seq: (eventSeq += 1), at: Date.now(), type, instancesServing: servingCount(), ...detail };
  events.push(event); if (events.length > 500) events.shift();
  console.log(`[fleet] ${new Date(event.at).toISOString()} ${type} ${JSON.stringify(detail)}`);
  return event;
}
const servingCount = () => [...instances.values()].filter(i => i.state === 'healthy').length;

function get(url, timeoutMs) {
  return new Promise(resolve => {
    const req = http.get(url, { timeout: timeoutMs, agent: false }, res => {
      let body = ''; res.on('data', c => { body += c; });
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(body) }); } catch (error) { resolve({ status: res.statusCode, json: null }); } });
    });
    req.on('timeout', () => req.destroy()); req.on('error', () => resolve(null));
  });
}

function allocateSlot() { for (let slot = 0; slot < 10; slot += 1) if (!usedSlots.has(slot)) { usedSlots.add(slot); return slot; } throw new Error('no free port slot'); }

async function startInstance(reason, triggerAt) {
  const number = nextNumber; nextNumber += 1;
  const slot = allocateSlot();
  const inst = { id: `server-${number}`, slot, port: cfg.instanceBasePort + slot, probePort: cfg.probeBasePort + slot, state: 'starting', startedAt: Date.now(), triggerAt: triggerAt || null,
    healthyAt: null, load: null, cpu: null, detail: null, prevLoad: null, child: null, replacement: reason === 'replacement' };
  instances.set(inst.id, inst);
  addEvent('instance_starting', { instance: inst.id, port: inst.port, reason });
  inst.child = spawn(process.execPath, ['-r', PRELOAD, 'server.js'], {
    cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore'],
    env: { ...process.env, PORT: String(inst.port), DB_NAME: cfg.database, NODE_ENV: 'production', LT_PROBE_PORT: String(inst.probePort), REMINDER_INTERVAL_MINUTES: '0', RESEND_API_KEY: '', INVITATION_FROM_EMAIL: '' }
  });
  inst.child.on('exit', code => {
    if (inst.state !== 'stopped' && !shuttingDown) { inst.state = 'failed'; balancer.removeBackend(inst.id); addEvent('instance_crashed', { instance: inst.id, code }); }
    usedSlots.delete(inst.slot);
  });
  for (let i = 0; i < 160 && inst.state === 'starting'; i += 1) {
    const r = await get(`http://${HOST}:${inst.port}/api/health`, 1000);
    if (r && r.status === 200) {
      inst.state = 'healthy'; inst.healthyAt = Date.now();
      balancer.addBackend(inst.id, HOST, inst.port, 'healthy');
      addEvent('instance_in_rotation', { instance: inst.id, startupMs: inst.healthyAt - inst.startedAt, triggerToServingMs: inst.triggerAt ? inst.healthyAt - inst.triggerAt : null });
      return inst;
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  if (inst.state === 'starting') { inst.state = 'failed'; try { inst.child.kill(); } catch (error) { /* gone */ } addEvent('instance_failed_to_start', { instance: inst.id }); }
  return inst;
}

async function drainAndStop(id, reason) {
  const inst = instances.get(id);
  if (!inst || inst.state !== 'healthy') return;
  inst.state = 'draining'; balancer.setState(id, 'draining');
  addEvent('scale_in_started', { instance: id, reason });
  const deadline = Date.now() + 15000;
  while (balancer.inflight(id) > 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
  const leftover = balancer.inflight(id);
  inst.state = 'stopped'; balancer.removeBackend(id);
  try { inst.child.kill(); } catch (error) { /* gone */ }
  addEvent('instance_stopped', { instance: id, drained: leftover === 0, abandonedRequests: leftover });
}

// Event-loop utilization and CPU of one server over the interval since its previous reading.
async function sampleInstance(inst) {
  const [load, detail] = await Promise.all([get(`http://${HOST}:${inst.probePort}/load`, 800), get(`http://${HOST}:${inst.probePort}/`, 1500)]);
  if (load && load.json) {
    const cur = load.json; const prev = inst.prevLoad; inst.prevLoad = cur;
    if (prev) {
      const active = cur.eluActive - prev.eluActive; const idle = cur.eluIdle - prev.eluIdle;
      if (active + idle > 0) inst.load = Math.round((active / (active + idle)) * 1000) / 10;
      const wallMs = cur.at - prev.at;
      if (wallMs > 0) inst.cpu = Math.round(((cur.cpuMicros - prev.cpuMicros) / 1000 / wallMs) * 1000) / 10;
    }
  }
  if (detail && detail.json) inst.detail = detail.json;
}

let ticking = false;
async function tick() {
  if (ticking || shuttingDown) return;
  ticking = true;
  try {
    const live = [...instances.values()].filter(i => i.state === 'healthy');
    await Promise.all(live.map(sampleInstance));
    const decision = autoscaler.tick([...instances.values()].map(i => ({ id: i.id, state: i.state, load: i.load })));
    if (decision.action === 'scale_out') {
      const triggerAt = Date.now();
      addEvent(decision.replacement ? 'replacement_started' : 'scale_out_triggered', { reason: decision.reason, avgLoad: decision.avgLoad, serversBefore: servingCount() });
      startInstance(decision.replacement ? 'replacement' : 'scale-out', triggerAt).catch(error => addEvent('start_error', { reason: error.message }));
    } else if (decision.action === 'scale_in') {
      drainAndStop(decision.instanceId, decision.reason).catch(error => addEvent('stop_error', { reason: error.message }));
    } else if (decision.firstAtMax) addEvent('at_maximum', { reason: decision.reason, avgLoad: decision.avgLoad });
    if (Date.now() - lastAdminAt > 90000) { addEvent('worker_gone', { reason: 'no admin request for 90 s' }); shutdown(); }
  } finally { ticking = false; }
}

function statusJson() {
  const lb = balancer.stats();
  const byId = Object.fromEntries(lb.backends.map(b => [b.id, b]));
  return {
    now: Date.now(), startedAt, autoscale: { ...autoscaler.options },
    instances: [...instances.values()].map(i => ({ id: i.id, port: i.port, state: i.state, load: i.load, cpu: i.cpu, startedAt: i.startedAt, healthyAt: i.healthyAt,
      inflight: (byId[i.id] || {}).inflight || 0, requests: (byId[i.id] || {}).requests || 0, errors: (byId[i.id] || {}).errors || 0, status5xx: (byId[i.id] || {}).status5xx || 0 })),
    lb: lb.totals, events: events.slice(-200)
  };
}

function probeJson() { // the busiest serving server, in the same shape the worker already understands
  const serving = [...instances.values()].filter(i => i.state === 'healthy' && i.detail);
  if (!serving.length) return null;
  const busiest = serving.sort((a, b) => (b.load || 0) - (a.load || 0))[0];
  return { ...busiest.detail, servers: serving.length, busiestServer: busiest.id };
}

function readBody(req) { return new Promise(resolve => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } }); }); }

const admin = http.createServer(async (req, res) => {
  lastAdminAt = Date.now();
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.method === 'GET' && req.url === '/ready') return send(servingCount() >= cfg.scale.minInstances ? 200 : 503, { serving: servingCount() });
  if (req.method === 'GET' && req.url === '/status') return send(200, statusJson());
  if (req.method === 'GET' && req.url === '/probe') { const p = probeJson(); return send(p ? 200 : 503, p || { message: 'no probe data' }); }
  if (req.method === 'POST' && req.url === '/autoscale') { const body = await readBody(req); autoscaler.setEnabled(Boolean(body.enabled)); addEvent(body.enabled ? 'autoscale_enabled' : 'autoscale_disabled', { target: cfg.scale.targetLoadPct }); return send(200, { enabled: autoscaler.options.enabled }); }
  if (req.method === 'POST' && req.url === '/shutdown') { send(200, { ok: true }); setTimeout(shutdown, 50); return undefined; }
  return send(404, { message: 'not found' });
});

async function shutdown() {
  if (shuttingDown) return; shuttingDown = true;
  for (const inst of instances.values()) { inst.state = 'stopped'; try { inst.child.kill(); } catch (error) { /* gone */ } }
  await balancer.close().catch(() => {});
  admin.close(); setTimeout(() => process.exit(0), 200);
}
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);

(async () => {
  await balancer.listen();
  await new Promise(resolve => admin.listen(cfg.adminPort, HOST, resolve));
  addEvent('fleet_started', { lbPort: cfg.lbPort, minInstances: cfg.scale.minInstances, maxInstances: cfg.scale.maxInstances, targetLoadPct: cfg.scale.targetLoadPct });
  await Promise.all(Array.from({ length: cfg.scale.minInstances }, () => startInstance('initial')));
  setInterval(tick, 1000);
})().catch(error => { console.error('fleet failed:', error); shutdown(); });
