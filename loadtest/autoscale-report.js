// Build a fixed-server versus autoscaling-fleet report from two completed runs.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const storage = require('./lib/storage');
const { renderScaleReport } = require('./lib/scale-report');

const args = {};
for (let i = 2; i < process.argv.length; i += 1) if (process.argv[i].startsWith('--')) {
  const key = process.argv[i].slice(2); args[key] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i += 1] : true;
}
if (!args.single || !args.fleet) {
  console.error('Usage: node loadtest/autoscale-report.js --single <run-id> --fleet <run-id>'); process.exit(2);
}
function run(id) {
  const summary = storage.readSummary(id); const series = storage.readSeries(id);
  if (!summary || !series) throw new Error(`Completed result files were not found for ${id}`);
  return { runId: id, summary, series: series.series, fleetSeries: series.fleet || [] };
}
try {
  const single = run(args.single); const fleet = run(args.fleet);
  const info = { mode: 'autoscaler-limit', p95Ms: 0, errorRatePct: 0, sustainSeconds: 0,
    generatedAt: new Date().toLocaleString('en-GB'), rampNote: `${fleet.summary.plan.rampUpSeconds}s ramp, up to ${fleet.summary.plan.durationSeconds}s per run` };
  const out = path.join(__dirname, '..', 'AUTOSCALER_LIMITS_REPORT.html');
  fs.writeFileSync(out, renderScaleReport({ single, fleet, info }));
  console.log(`Autoscaler limit report: ${out}`);
} catch (error) { console.error(error.message); process.exit(1); }
