const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateConfig, loadEnvironments, loadLimits } = require('../lib/config');
const { assessComparability } = require('../lib/compare');
const { makeRun } = require('./fixtures');

// Ports that the web Fetch standard (and so Node's fetch) refuses to connect to.
const FETCH_BLOCKED = new Set([1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

test('no environment port is one that fetch refuses to connect to (5060 and 5061 caused a real failed run)', () => {
  for (const [key, env] of Object.entries(loadEnvironments())) {
    for (const field of ['appPort', 'probePort', 'lbPort', 'adminPort']) if (env[field] !== undefined) assert.ok(!FETCH_BLOCKED.has(env[field]), `${key}.${field} = ${env[field]} is a restricted port`);
    if (env.instanceBasePort) for (let slot = 0; slot < 10; slot += 1) assert.ok(!FETCH_BLOCKED.has(env.instanceBasePort + slot) && !FETCH_BLOCKED.has(env.probeBasePort + slot), `${key} slot ${slot}`);
  }
});

test('environment port ranges do not overlap each other or the dashboard', () => {
  const used = new Map();
  const claim = (port, owner) => { assert.ok(!used.has(port), `port ${port} is used by both ${used.get(port)} and ${owner}`); used.set(port, owner); };
  claim(5100, 'console'); claim(5000, 'main app');
  for (const [key, env] of Object.entries(loadEnvironments())) {
    for (const field of ['appPort', 'probePort', 'lbPort', 'adminPort']) if (env[field] !== undefined) claim(env[field], `${key}.${field}`);
    if (env.instanceBasePort) for (let slot = 0; slot < 10; slot += 1) { claim(env.instanceBasePort + slot, `${key} server slot ${slot}`); claim(env.probeBasePort + slot, `${key} probe slot ${slot}`); }
  }
});

test('the fleet environment exists, is allowed, and is not production', () => {
  const env = loadEnvironments()['managed-fleet'];
  assert.equal(env.type, 'managed-fleet'); assert.equal(env.enabled, true); assert.equal(Boolean(env.production), false);
  assert.notEqual(env.database, loadEnvironments()['managed-local'].database, 'the fleet uses its own throw-away database name');
  assert.equal(validateConfig({ environment: 'managed-fleet' }).valid, true);
});

test('scaling settings are validated: sensible ranges, min <= max, scale-in below scale-out, within the fleet limit', () => {
  const ok = overrides => validateConfig({ environment: 'managed-fleet', scale: overrides });
  assert.equal(ok({ targetLoadPct: 80, minInstances: 1, maxInstances: 4 }).valid, true);
  assert.equal(ok({ maxInstances: loadLimits().maxFleetInstances + 1 }).valid, false);
  assert.equal(ok({ minInstances: 3, maxInstances: 2 }).valid, false);
  assert.equal(ok({ targetLoadPct: 99 }).valid, false);
  assert.equal(ok({ targetLoadPct: 10 }).valid, false);
  assert.equal(ok({ sustainSeconds: 0 }).valid, false);
  assert.match(ok({ targetLoadPct: 50, scaleInBelowPct: 60 }).errors.join(' '), /scale-in load must be lower/);
  assert.match(ok({ autoscale: true, minInstances: 1, maxInstances: 1 }).warnings.join(' '), /no server can be added/);
  assert.match(validateConfig({ environment: 'managed-local', scale: { maxInstances: 3 } }).warnings.join(' '), /only apply to the server-fleet/);
});

test('breakpoint settings are validated and a short ramp earns a warning', () => {
  const bp = (breakpoint, extra = {}) => validateConfig({ environment: 'managed-fleet', breakpoint: { enabled: true, ...breakpoint }, ...extra });
  assert.equal(bp({}).valid, true);
  assert.equal(bp({ p95Ms: 1 }).valid, false);
  assert.equal(bp({ errorRatePct: 0 }).valid, false);
  assert.equal(bp({ sustainSeconds: 1 }).valid, false);
  assert.equal(bp({ graceSeconds: -5 }).valid, false);
  assert.match(bp({}, { durationSeconds: 300, rampUpSeconds: 60 }).warnings.join(' '), /one long, steady ramp-up/);
  assert.equal(bp({}, { durationSeconds: 600, rampUpSeconds: 540, rampDownSeconds: 20, warmupSeconds: 0 }).warnings.some(w => /steady ramp-up/.test(w)), false);
});

test('runs on differently-sized fleets are never treated as comparable', () => {
  const fleetRun = scale => { const run = makeRun({ config: { environment: 'managed-fleet', scale } }); run.environment = { key: 'managed-fleet', label: 'Fleet', type: 'managed-fleet' }; return run; };
  const single = fleetRun({ autoscale: false, minInstances: 1, maxInstances: 1 });
  const scaled = fleetRun({ autoscale: true, minInstances: 1, maxInstances: 4 });
  const verdict = assessComparability(single, scaled);
  assert.equal(verdict.verdict, 'not_comparable');
  assert.ok(verdict.reasons.some(r => r.field === 'serverFleet'));
  assert.equal(assessComparability(scaled, fleetRun({ autoscale: true, minInstances: 1, maxInstances: 4 })).reasons.some(r => r.field === 'serverFleet'), false);
});
