// Side-by-side report for "one server" versus "autoscaling fleet behind a load balancer", same ramp, same limits.
'use strict';
const { lineChart, barChart, COLORS } = require('../shared/charts');

const esc = value => String(value === null || value === undefined ? '' : value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (value, digits = 0) => (value === null || value === undefined || Number.isNaN(Number(value)) ? 'n/a' : Number(value).toLocaleString('en-US', { maximumFractionDigits: digits }));
const ms = value => (value === null || value === undefined ? 'n/a' : `${fmt(value, value >= 100 ? 0 : 1)} ms`);

// Moving average so per-second noise does not hide the trend.
function smooth(points, window = 5) {
  return points.map((p, i) => {
    const slice = points.slice(Math.max(0, i - window + 1), i + 1).map(q => q[1]).filter(v => v !== null && v !== undefined);
    return [p[0], slice.length ? slice.reduce((a, b) => a + b, 0) / slice.length : null];
  });
}
const byUsers = (series, key) => smooth(series.filter(p => p.vus > 0).map(p => [p.vus, p[key]]));

const STYLE = `
  :root{--ink:#16231d;--muted:#66706a;--line:#e3e0d6;--card:#fffdf7;--bg:#f6f3ea;--pass:#0a7a3d;--fail:#c0271b;--accent:#14362a}
  @media(prefers-color-scheme:dark){:root{--ink:#e8ece9;--muted:#9aa5a0;--line:#33373c;--card:#1d2024;--bg:#15171a;--pass:#4cc780;--fail:#ff7b6e;--accent:#8ad3a5}}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;padding:28px 16px 80px}main{max-width:1060px;margin:0 auto}
  h1{font-size:28px;margin:0 0 4px}h2{font-size:20px;margin:34px 0 10px;border-bottom:1px solid var(--line);padding-bottom:6px}.sub{color:var(--muted);margin:0 0 16px}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:14px 0}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
  .card b{display:block;font-size:30px;line-height:1.15}.card span{color:var(--muted);font-size:13px}.good b{color:var(--pass)}
  table{border-collapse:collapse;width:100%;font-size:14px;margin:8px 0;background:var(--card)}th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top}
  th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);background:var(--bg)}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
  .chart{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px;margin:8px 0}.note{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:6px;padding:10px 14px;margin:10px 0}
  .note.bad{border-left-color:var(--fail)}.small{font-size:13px}.muted{color:var(--muted)}ul{margin:6px 0 6px 18px}code{background:var(--bg);padding:1px 5px;border-radius:4px}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media(max-width:760px){.grid2{grid-template-columns:1fr}}`;

// a = single-server run summary + series, b = autoscaling run summary + series
function renderScaleReport({ single, fleet, info }) {
  const A = single.summary; const B = fleet.summary;
  const bpA = A.breakpoint || {}; const bpB = B.breakpoint || {};
  const hitA = bpA.breakpoint; const hitB = bpB.breakpoint;
  const goodA = bpA.lastHealthy; const goodB = bpB.lastHealthy;
  const f = B.fleet || {};
  const capA = goodA ? goodA.vus : null; const capB = goodB ? goodB.vus : null;
  const bpUsersA = hitA ? hitA.vus : null; const bpUsersB = hitB ? hitB.vus : null;
  const gain = bpUsersA && bpUsersB ? bpUsersB / bpUsersA : (capA && capB ? capB / capA : null);
  const peakServers = f.peakServers || 1;
  const efficiency = gain && peakServers > 1 ? Math.round((gain / peakServers) * 100) : null;
  const reached = side => (side ? 'reached' : 'not reached within the tested range');

  const limited = (summary) => (summary.bottlenecks || []).filter(x => x.severity !== 'info').slice(0, 4).map(x => `<li><b>${esc(x.title)}</b>: ${esc(x.evidence[0] || '')}</li>`).join('') || '<li class="muted">No saturation signal was recorded.</li>';
  const row = (label, a, b) => `<tr><td>${esc(label)}</td><td class="n">${a}</td><td class="n">${b}</td></tr>`;

  const stopA = A.stateReason;
  const stopB = B.stateReason;
  const observedA = hitA ? bpUsersA : A.peakVus;
  const observedB = hitB ? bpUsersB : B.peakVus;
  const failureA = firstFailure(single.series);
  const failureB = firstFailure(fleet.series);
  const headline = hitA && hitB
    ? `Autoscaling raised the breakpoint from <b>${fmt(bpUsersA)}</b> to <b>${fmt(bpUsersB)}</b> concurrent users (${gain.toFixed(2)}×) using up to ${peakServers} servers.${efficiency !== null ? ` That is ${efficiency}% of the ideal ${peakServers}× gain; the rest is lost to what the servers share (one machine, one database, login hashing).` : ''}`
    : hitA && !hitB
      ? `The single server broke at about <b>${fmt(bpUsersA)}</b> users. The autoscaling fleet did <b>not</b> break within the tested range (up to ${fmt(B.peakVus)} users), so its true limit is higher than ${fmt(B.peakVus)}.`
      : !hitA && !hitB && (stopA || stopB) ? `This is an autoscaling limit comparison, not a breakpoint search. The fixed server first returned a failed request at <b>${failureA ? fmt(failureA.vus) : 'no failure observed'}</b> users and then ${esc(stopA || 'reached the time limit')}. The autoscaling fleet reached <b>${fmt(observedB)}</b> users with ${failureB ? `its first failed request at ${fmt(failureB.vus)} users` : 'no application request failures observed'} before ${esc(stopB || 'the time limit')}.`
      : !hitA && !hitB ? 'Neither configuration broke within the tested range. Raise the maximum users or shorten think time.'
        : 'The single server did not break but the fleet did; check the individual reports, this is unexpected.';

  const chartP95 = lineChart({ yTitle: 'p95 response time (ms) vs concurrent users', xFormat: v => `${Math.round(v)}`, yFormat: v => `${Math.round(v)}`, series: [
    { name: 'One server', color: COLORS.coral, data: byUsers(single.series, 'p95') }, { name: `Autoscaling (up to ${f.maxInstances || '?'})`, color: COLORS.green, data: byUsers(fleet.series, 'p95') },
    ...(info.p95Ms > 0 ? [{ name: `limit (${info.p95Ms} ms)`, color: COLORS.red, dash: '5 4', width: 1.2, data: [[0, info.p95Ms], [Math.max(...fleet.series.map(p => p.vus), 1), info.p95Ms]] }] : [])] });
  const chartRps = lineChart({ yTitle: 'Requests per second vs concurrent users', xFormat: v => `${Math.round(v)}`, series: [
    { name: 'One server', color: COLORS.coral, data: byUsers(single.series, 'requests') }, { name: 'Autoscaling', color: COLORS.green, data: byUsers(fleet.series, 'requests') }] });
  const fs_ = fleet.fleetSeries || [];
  const chartServers = fs_.length ? lineChart({ yTitle: 'Servers and average load during the autoscaling run', yMax: 100, series: [
    { name: `Scale-out load (${f.targetLoadPct}%)`, color: COLORS.red, dash: '5 4', width: 1.2, data: fs_.map(p => [p.t, f.targetLoadPct]) }, { name: 'Average server load %', color: COLORS.coral, data: fs_.map(p => [p.t, p.avgLoad]) },
    { name: 'Servers (x20)', color: COLORS.green, area: true, data: fs_.map(p => [p.t, p.servers * 20]) }] }) : '';
  const share = f.requestShare ? barChart({ labelWidth: 90, items: f.requestShare.map(i => ({ label: i.id, value: i.requests, color: COLORS.green, note: `(${i.share}%)` })) }) : '';
  const serve = (f.timeToServeMs || []).map(s => `${esc(s.instance)} ${fmt(s.triggerToServingMs / 1000, 2)} s`).join(', ') || 'n/a';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Scaling and breakpoint report</title><style>${STYLE}</style></head><body><main>
<h1>Scaling and breakpoint report</h1>
<p class="sub">One server versus an autoscaling server fleet behind a load balancer · same ramp, same data, same limits · ${esc(info.generatedAt)}</p>
<div class="note ${hitA && hitB ? '' : 'bad'}">${headline}</div>
<div class="cards">
  <div class="card"><b>${hitA ? fmt(bpUsersA) : fmt(observedA)}</b><span>${hitA ? 'users at the breakpoint' : 'peak users before stop'}: one server</span></div>
  <div class="card good"><b>${hitB ? fmt(bpUsersB) : fmt(observedB)}</b><span>${hitB ? 'users at the breakpoint' : 'peak users before stop'}: autoscaling (up to ${f.maxInstances || '?'} servers)</span></div>
  <div class="card"><b>${gain ? `${gain.toFixed(2)}×` : 'n/a'}</b><span>capacity gain</span></div>
  <div class="card"><b>${fmt(f.peakServers)}</b><span>servers used at peak (autoscaling)</span></div>
</div>
<p class="small muted">${info.mode === 'autoscaler-limit' ? `No latency/error breakpoint was configured. The observed limit is the highest user level reached before the configured safety stop or time limit. Users ramp up steadily at the same rate in both runs (${info.rampNote}).` : `The <b>breakpoint</b> is the user count at which p95 response time exceeded ${info.p95Ms} ms or errors exceeded ${info.errorRatePct}%, and stayed that way for ${info.sustainSeconds} s. Users ramp up steadily at the same rate in both runs (${info.rampNote}).`}</p>

<h2>Results</h2>
<table><thead><tr><th>Measure</th><th class="n">One server</th><th class="n">Autoscaling fleet</th></tr></thead><tbody>
${row('Breakpoint (users)', hitA ? fmt(bpUsersA) : reached(false), hitB ? fmt(bpUsersB) : reached(false))}
${row('Peak load applied (users)', fmt(observedA), fmt(observedB))}
${row('First failed application request', failureA ? `${fmt(failureA.vus)} users (${fmt(failureA.t, 0)} s)` : 'none observed', failureB ? `${fmt(failureB.vus)} users (${fmt(failureB.t, 0)} s)` : 'none observed')}
${row('Last healthy level (users)', goodA ? fmt(goodA.vus) : 'n/a', goodB ? fmt(goodB.vus) : 'n/a')}
${row('Throughput at the last healthy level', goodA ? `${fmt(goodA.rps)} req/s` : 'n/a', goodB ? `${fmt(goodB.rps)} req/s` : 'n/a')}
${row('p95 at the last healthy level', goodA ? ms(goodA.p95) : 'n/a', goodB ? ms(goodB.p95) : 'n/a')}
${row('Peak throughput seen', bpA.peak ? `${fmt(bpA.peak.rps)} req/s at ${fmt(bpA.peak.vus)} users` : 'n/a', bpB.peak ? `${fmt(bpB.peak.rps)} req/s at ${fmt(bpB.peak.vus)} users` : 'n/a')}
${row('Why it stopped', stopA ? esc(stopA) : (hitA ? esc(hitA.reasons.join('; ')) : 'limits held'), stopB ? esc(stopB) : (hitB ? esc(hitB.reasons.join('; ')) : 'limits held'))}
${row('Machine CPU average / peak', cpuStats(A), cpuStats(B))}
${row('Servers (peak)', '1', fmt(f.peakServers))}
${row('Whole-run p95 / error rate', `${ms(A.total.latencyMs.p95)} / ${A.total.errorRatePct}%`, `${ms(B.total.latencyMs.p95)} / ${B.total.errorRatePct}%`)}
${row('Requests handled', fmt(A.total.requests), fmt(B.total.requests))}
</tbody></table>

<h2>Latency and throughput against users</h2>
<div class="chart">${chartP95}</div><div class="chart">${chartRps}</div>

<h2>How the fleet scaled</h2>
<table><tbody>
<tr><td>Scale-out rule</td><td>add a server when average load stays at ${esc(f.targetLoadPct)}% or more for ${esc(f.sustainSeconds)} s (load = share of time a server's single Node.js thread is busy)</td></tr>
<tr><td>First scale-out</td><td>${f.firstScaleOutAtSecond != null ? `at ${fmt(f.firstScaleOutAtSecond, 1)} s into the test (about ${fmt(((byTime(fleet.series, f.firstScaleOutAtSecond) || {}).vus))} users), average load ${fmt(f.firstScaleOutLoad)}%` : 'no scale-out happened'}</td></tr>
<tr><td>Trigger to serving traffic</td><td>${serve}</td></tr>
<tr><td>Scale-outs / scale-ins</td><td>${fmt(f.scaleOuts)} / ${fmt(f.scaleIns)}${f.reachedMaximum ? ' · reached the maximum number of servers while load was still high' : ''}</td></tr>
<tr><td>Load balancer</td><td>${f.loadBalancer ? `${fmt(f.loadBalancer.requests)} requests, ${fmt(f.loadBalancer.retries)} retried on another server, ${fmt(f.loadBalancer.badGateway)} bad-gateway, ${fmt(f.loadBalancer.noBackend)} with no healthy server` : 'n/a'}</td></tr>
</tbody></table>
<div class="chart">${chartServers}</div>
<div class="grid2"><div><h3>How requests were shared across servers</h3><div class="chart">${share}</div></div>
<div><h3>What limited each configuration</h3><p class="small"><b>One server</b></p><ul class="small">${limited(A)}</ul><p class="small"><b>Autoscaling fleet</b></p><ul class="small">${limited(B)}</ul></div></div>

<h2>How to read this</h2>
<ul class="small">
<li>Servers are separate processes on <b>one machine</b> sharing <b>one MySQL database</b> with the load generator. More processes help only until the machine's CPU, the database or login hashing becomes the limit. Real separate servers would scale further.</li>
<li>Logins are stateless (JWT), so any server can answer any request and the balancer needs no sticky sessions.</li>
<li>The balancer sends each request to the server with the fewest requests in flight, retries safe reads on another server if one fails, and never retries writes.</li>
<li>Individual run reports: <code>${esc(single.runId)}</code> and <code>${esc(fleet.runId)}</code> (under <code>loadtest/data/runs/</code>).</li>
</ul>
</main></body></html>`;
}

function cpuStats(summary) {
  const cpu = summary.resources && summary.resources.loadGeneratorHost && summary.resources.loadGeneratorHost.cpuPct;
  return cpu ? `${fmt(cpu.avg)}% / ${fmt(cpu.max)}%` : 'n/a';
}

function firstFailure(series) {
  return (series || []).find(point => Number(point.failed) > 0) || null;
}

function byTime(series, t) { return series.find(p => p.t >= Math.floor(t)); }

module.exports = { renderScaleReport };
