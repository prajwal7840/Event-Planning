const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Autoscaler } = require('../scale/autoscaler');
const { BreakpointDetector } = require('../lib/breakpoint');
const detectorWith = options => new BreakpointDetector({ graceSeconds: 0, ...options }); // most tests feed data from second 0

const serving = (...loads) => loads.map((load, i) => ({ id: `server-${i + 1}`, state: 'healthy', load }));
const run = (scaler, instances, seconds) => Array.from({ length: seconds }, () => scaler.tick(instances));

test('scale out happens as soon as load has held at 80% for the configured 2 samples, not on a single spike', () => {
  const scaler = new Autoscaler({ targetLoadPct: 80, sustainSeconds: 2, maxInstances: 4 });
  assert.equal(scaler.tick(serving(95)).action, 'hold', 'one spike is not enough');
  assert.equal(scaler.tick(serving(40)).action, 'hold', 'a dip resets the count');
  assert.equal(scaler.tick(serving(80)).action, 'hold', '80 exactly counts as reaching the target');
  const decision = scaler.tick(serving(82));
  assert.equal(decision.action, 'scale_out'); assert.match(decision.reason, /82% >= 80% for 2s/);
});

test('with several servers the average load decides, so one hot server alone does not add capacity', () => {
  const scaler = new Autoscaler({ targetLoadPct: 80, sustainSeconds: 2, maxInstances: 4 });
  const results = run(scaler, serving(95, 30), 5);
  assert.ok(results.every(r => r.action === 'hold'), 'average 62% is below the target');
  assert.equal(run(new Autoscaler({ targetLoadPct: 80, sustainSeconds: 2, maxInstances: 4 }), serving(90, 85), 2)[1].action, 'scale_out');
});

test('it never exceeds the maximum and says so once', () => {
  const scaler = new Autoscaler({ targetLoadPct: 80, sustainSeconds: 1, maxInstances: 2 });
  const [first, second] = run(scaler, serving(95, 95), 2);
  assert.equal(first.action, 'hold'); assert.equal(first.atMax, true); assert.equal(first.firstAtMax, true); assert.equal(second.firstAtMax, false);
});

test('a server that is still starting blocks another scale-out and restarts the sustained counter', () => {
  const scaler = new Autoscaler({ targetLoadPct: 80, sustainSeconds: 2, maxInstances: 4 });
  scaler.tick(serving(90));
  const withPending = [...serving(90), { id: 'server-2', state: 'starting', load: null }];
  assert.match(scaler.tick(withPending).reason, /waiting for 1 starting/);
  const afterJoin = serving(60, 60);
  assert.equal(scaler.tick(afterJoin).action, 'hold');
  scaler.tick(serving(90, 90));
  assert.equal(scaler.tick(serving(90, 90)).action, 'scale_out', 'a second server is added only after another sustained period');
});

test('scale in needs a long calm period, never goes below the minimum, and removes the least busy server', () => {
  const scaler = new Autoscaler({ targetLoadPct: 80, scaleInBelowPct: 30, scaleInAfterSeconds: 5, minInstances: 1, maxInstances: 4 });
  const results = run(scaler, serving(20, 5, 10), 5);
  assert.deepEqual(results.slice(0, 4).map(r => r.action), ['hold', 'hold', 'hold', 'hold']);
  assert.equal(results[4].action, 'scale_in'); assert.equal(results[4].instanceId, 'server-2', 'the least loaded server is drained');
  const single = new Autoscaler({ scaleInBelowPct: 30, scaleInAfterSeconds: 2, minInstances: 1 });
  assert.ok(run(single, serving(1), 10).every(r => r.action === 'hold'), 'one server is the minimum');
  const busyMiddle = new Autoscaler({ scaleInBelowPct: 30, scaleInAfterSeconds: 3, minInstances: 1, maxInstances: 4 });
  assert.ok(run(busyMiddle, serving(20, 50), 6).every(r => r.action === 'hold'), 'average 35% is not calm enough');
  const withDraining = [...serving(5, 5), { id: 'server-3', state: 'draining', load: null }];
  assert.ok(run(new Autoscaler({ scaleInBelowPct: 30, scaleInAfterSeconds: 2, minInstances: 1 }), withDraining, 5).every(r => r.action === 'hold'), 'one removal at a time');
});

test('a crashed server is replaced up to the minimum even when autoscaling is off', () => {
  const scaler = new Autoscaler({ enabled: false, minInstances: 2, maxInstances: 4 });
  const decision = scaler.tick(serving(10));
  assert.equal(decision.action, 'scale_out'); assert.equal(decision.replacement, true);
  assert.ok(run(scaler, serving(99, 99), 10).every(r => r.action === 'hold'), 'with autoscaling off high load adds nothing');
  scaler.setEnabled(true);
  assert.ok(run(scaler, serving(99, 99), 3).some(r => r.action === 'scale_out'));
});

test('a server with no load reading yet (just joined) counts as existing, so no duplicate is started and nothing scales', () => {
  const scaler = new Autoscaler({ targetLoadPct: 80, sustainSeconds: 1, minInstances: 1 });
  const decision = scaler.tick([{ id: 'server-1', state: 'healthy', load: null }]);
  assert.equal(decision.action, 'hold'); assert.match(decision.reason, /no load readings yet/);
  const mixed = scaler.tick([{ id: 'server-1', state: 'healthy', load: 95 }, { id: 'server-2', state: 'healthy', load: null }]);
  assert.equal(mixed.action, 'scale_out', 'the average of the servers that have readings (95%) decides');
});

// ----------------------------------------------------------------- breakpoint
const obs = (t, vus, p95, errorRatePct = 0, requests = 100) => ({ t, vus, rps: vus * 1.1, p95, errorRatePct, requests });

test('breakpoint: declared only after the breach holds, reported at the user count where it began', () => {
  const detector = detectorWith({ p95Ms: 500, errorRatePct: 2, sustainSeconds: 5 });
  for (let t = 0; t < 20; t += 1) detector.observe(obs(t, t * 5, 200));
  assert.equal(detector.result().reached, false);
  assert.equal(detector.result().lastHealthy.vus, 95);
  detector.observe(obs(20, 100, 900));
  assert.equal(detector.status().state, 'breaching');
  for (let t = 21; t < 24; t += 1) detector.observe(obs(t, 100 + (t - 20) * 5, 900));
  assert.equal(detector.result().reached, false, '4 breaching seconds is not enough yet');
  const final = detector.observe(obs(24, 120, 950));
  assert.equal(final.state, 'broken');
  const result = detector.result();
  assert.equal(result.breakpoint.vus, 100, 'breakpoint is the user count when the streak began');
  assert.equal(result.breakpoint.startedAtSecond, 20); assert.equal(result.breakpoint.sustainedSeconds, 5);
  assert.match(result.breakpoint.reasons[0], /p95 900 ms is above the 500 ms limit/);
  assert.equal(result.lastHealthy.vus, 95, 'capacity you can promise is the last level that met every limit');
});

test('breakpoint: the opening seconds (login burst) are never judged', () => {
  const detector = detectorWith({ p95Ms: 500, sustainSeconds: 3, graceSeconds: 20 });
  for (let t = 0; t < 20; t += 1) detector.observe(obs(t, 10, 9000));
  assert.equal(detector.result().reached, false);
  assert.equal(detector.result().lastHealthy, null);
  for (let t = 20; t < 23; t += 1) detector.observe(obs(t, 30, 9000));
  assert.equal(detector.result().reached, true, 'after the grace period the same latency counts');
});

test('breakpoint: a short spike that recovers is not a breakpoint', () => {
  const detector = detectorWith({ p95Ms: 500, sustainSeconds: 5 });
  for (let t = 0; t < 30; t += 1) detector.observe(obs(t, t * 3, t % 10 === 5 ? 2000 : 200));
  assert.equal(detector.result().reached, false);
});

test('breakpoint: error rate alone can break it, and windows with too few requests are ignored', () => {
  const errors = detectorWith({ p95Ms: 5000, errorRatePct: 2, sustainSeconds: 3 });
  for (let t = 0; t < 3; t += 1) errors.observe(obs(t, 50, 100, 8));
  assert.equal(errors.result().reached, true); assert.match(errors.result().breakpoint.reasons[0], /error rate 8%/);
  const quiet = detectorWith({ p95Ms: 100, sustainSeconds: 3, minRequests: 30 });
  for (let t = 0; t < 10; t += 1) quiet.observe(obs(t, 5, 9999, 50, 3));
  assert.equal(quiet.result().reached, false, 'three requests prove nothing');
  assert.equal(quiet.result().lastHealthy, null);
});

test('breakpoint: peak throughput is remembered even after the system breaks', () => {
  const detector = detectorWith({ p95Ms: 500, sustainSeconds: 2 });
  detector.observe({ t: 1, vus: 100, rps: 400, p95: 100, errorRatePct: 0, requests: 400 });
  detector.observe({ t: 2, vus: 120, rps: 380, p95: 900, errorRatePct: 0, requests: 380 });
  detector.observe({ t: 3, vus: 130, rps: 300, p95: 1200, errorRatePct: 0, requests: 300 });
  assert.equal(detector.result().peak.rps, 400); assert.equal(detector.result().peak.vus, 100); assert.equal(detector.result().reached, true);
});
