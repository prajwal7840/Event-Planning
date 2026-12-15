// Find the breakpoint of ONE server, then of an AUTOSCALING FLEET behind a load balancer, with the same ramp.
//   node loadtest/scale-compare.js --confirm managed-fleet
//   node loadtest/scale-compare.js --confirm managed-fleet --max-vus 600 --ramp 120 --total-duration 300 --cpu-limit 80 --servers 4
//   node loadtest/scale-compare.js --confirm managed-fleet --skip-single      (only the autoscaling run)
// Output: SCALING_BREAKPOINT_REPORT.html in the project root (plus the two normal run reports).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { validateConfig, deepMerge } = require('./lib/config');
const { scenarioAvailability } = require('./lib/availability');
const storage = require('./lib/storage');
const { renderScaleReport } = require('./lib/scale-report');

const args = {};
for (let i = 2; i < process.argv.length; i += 1) if (process.argv[i].startsWith('--')) { const key = process.argv[i].slice(2); args[key] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i += 1] : true; }
const num = (key, fallback) => (args[key] === undefined ? fallback : Number(args[key]));

const maxVus = num('max-vus', 700);
const ramp = num('ramp', 600);
const servers = num('servers', 4);
const limits = { p95Ms: num('p95', 1000), errorRatePct: num('errors', 2), sustainSeconds: num('hold', 10) };
const cpuStop = args['cpu-limit'] === undefined ? { enabled: false } : { enabled: true, limitPct: num('cpu-limit', 80), holdSeconds: num('cpu-hold', 3) };
if (cpuStop.enabled && (!(cpuStop.limitPct > 0 && cpuStop.limitPct <= 100) || !Number.isInteger(cpuStop.holdSeconds) || cpuStop.holdSeconds < 1 || cpuStop.holdSeconds > 60)) {
  console.error('--cpu-limit must be > 0 and <= 100; --cpu-hold must be an integer from 1 to 60 seconds.'); process.exit(2);
}
const runCount = args['skip-single'] ? 1 : 2;
const totalDuration = args['total-duration'] === undefined ? null : num('total-duration', 0);
const duration = totalDuration === null ? num('duration', ramp + 10) : Math.floor(totalDuration / runCount);
if (!Number.isInteger(duration) || duration < 20 || duration > 3600 || (totalDuration !== null && (totalDuration < runCount * 20 || totalDuration > runCount * 3600))) {
  console.error('Run duration must be 20–3600 seconds; total duration must fit that range for every comparison run.'); process.exit(2);
}
const seed = String(args.seed || Math.random().toString(36).slice(2, 8));

const base = {
  environment: 'managed-fleet', maxVus, warmupSeconds: 0, rampUpSeconds: ramp, rampDownSeconds: num('ramp-down', 10), durationSeconds: duration, cpuStop,
  thinkTime: { minMs: num('think-min', 300), maxMs: num('think-max', 1500) }, pacing: { minRequestGapMs: 100 }, seed,
  breakpoint: { enabled: true, ...limits, stopAfterBreach: !cpuStop.enabled },
  thresholds: { p95Ms: limits.p95Ms, p99Ms: 0, errorRatePct: limits.errorRatePct, timeoutRatePct: 100, minRps: 0 },
  safety: { abortErrorRatePct: 80, abortAfterSeconds: 30 },
  data: { hosts: num('hosts', 60), vendors: num('vendors', 25), invitees: num('invitees', 40), eventsPerHost: 3 }
};
const runs = [
  { key: 'single', label: 'One server', config: deepMerge(base, { name: 'Breakpoint: one server', scale: { autoscale: false, minInstances: 1, maxInstances: 1 } }) },
  { key: 'fleet', label: `Autoscaling (1 to ${servers} servers)`, config: deepMerge(base, { name: `Breakpoint: autoscaling 1 to ${servers} servers`, scale: { autoscale: true, minInstances: 1, maxInstances: servers, targetLoadPct: num('target-load', 80), sustainSeconds: num('sustain', 2) } }) }
];

function runOne(config, label) {
  return new Promise(resolve => {
    const meta = storage.createRun(config);
    console.log(`\n== ${label}: run ${meta.id}`);
    const worker = spawn(process.execPath, [path.join(__dirname, 'worker/run-worker.js'), meta.id], { stdio: 'inherit' });
    let last = '';
    const watcher = setInterval(() => {
      const live = storage.readLive(meta.id);
      if (!live) return;
      const fleet = live.fleet ? ` servers ${live.fleet.servers}${live.fleet.starting ? `+${live.fleet.starting}` : ''} load ${live.fleet.avgLoad === null ? '-' : Math.round(live.fleet.avgLoad)}%` : '';
      const line = `${String(Math.round(live.elapsedSeconds)).padStart(4)}s users ${String(live.currentVus).padStart(4)} ${String(live.rpsRecent).padStart(6)} req/s p95 ${String(live.latencyRecentMs.p95 ?? '-').padStart(6)} ms err ${live.errorRateRecentPct}%${fleet}${live.breakpoint && live.breakpoint.state !== 'ok' ? ` [${live.breakpoint.state}]` : ''}`;
      if (line !== last && Math.round(live.elapsedSeconds) % 15 === 0) { console.log(line); last = line; }
    }, 1000);
    worker.on('close', () => { clearInterval(watcher); resolve(meta.id); });
  });
}

(async () => {
  if (!args.confirm) { console.error('Add --confirm managed-fleet to confirm the target (a throw-away copy of the app and database).'); process.exit(2); }
  const { unavailable } = scenarioAvailability();
  const selected = args['skip-single'] ? runs.filter(r => r.key === 'fleet') : runs;
  for (const run of selected) {
    const checked = validateConfig(run.config, { unavailable, requireConfirmation: true, confirmEnvironment: args.confirm });
    if (!checked.valid) { console.error(`${run.label}: ${checked.errors.join(' ')}`); process.exit(2); }
    run.config = checked.config; checked.warnings.forEach(w => console.log(`warning (${run.label}): ${w}`));
  }
  if (ramp + Number(base.rampDownSeconds) > duration) { console.error(`Ramp-up (${ramp}s) plus ramp-down (${base.rampDownSeconds}s) exceed each run's ${duration}s duration.`); process.exit(2); }
  console.log(`Plan: ${selected.length} run(s), ${duration}s each${totalDuration === null ? '' : ` (${totalDuration}s total load time)`}; ramp 0 -> ${maxVus} users over ${ramp}s; seed ${seed}; breakpoint = p95 > ${limits.p95Ms} ms or errors > ${limits.errorRatePct}% for ${limits.sustainSeconds}s${cpuStop.enabled ? `; stop if machine CPU stays at or above ${cpuStop.limitPct}% for ${cpuStop.holdSeconds}s` : ''}.`);
  const results = {};
  for (const run of selected) {
    const id = await runOne(run.config, run.label);
    const summary = storage.readSummary(id); const series = storage.readSeries(id);
    if (!summary || !series) { console.error(`${run.label}: no results (${(storage.readMeta(id) || {}).stateReason || 'unknown'})`); process.exit(1); }
    results[run.key] = { runId: id, summary, series: series.series, fleetSeries: series.fleet || [] };
    const bp = summary.breakpoint && summary.breakpoint.breakpoint;
    console.log(`${run.label}: ${summary.state}; breakpoint ${bp ? `at about ${bp.vus} users` : 'not reached'}; last healthy ${summary.breakpoint && summary.breakpoint.lastHealthy ? summary.breakpoint.lastHealthy.vus : 'n/a'} users`);
  }
  if (results.single && results.fleet) {
    const html = renderScaleReport({ single: results.single, fleet: results.fleet, info: { ...limits, generatedAt: new Date().toLocaleString('en-GB'), rampNote: `${maxVus} users over ${ramp}s per run; ${duration}s per run${totalDuration === null ? '' : `, ${totalDuration}s total`}` } });
    const out = path.join(__dirname, '../SCALING_BREAKPOINT_REPORT.html');
    fs.writeFileSync(out, html);
    console.log(`\nScaling report: ${out}`);
  }
})().catch(error => { console.error(error); process.exit(1); });
