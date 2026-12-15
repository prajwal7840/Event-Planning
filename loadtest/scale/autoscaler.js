// Autoscaling policy as a pure function of time-ordered samples (no processes, timers or I/O), so it can be tested exactly.
//
// "Load" of a server is the share of time its Node.js event loop was busy (event-loop utilization, 0-100). Node runs
// JavaScript on one thread, so 100% means that server cannot take more work without queueing.
//
//   scale out : average load of the serving servers >= targetLoadPct for `sustainSeconds` consecutive samples
//               (default 80% for 2 samples = 2 s), and fewer than maxInstances exist (running or starting)
//   scale in  : average load < scaleInBelowPct for `scaleInAfterSeconds` consecutive samples, more than
//               minInstances are serving, and nothing is starting or draining
//   replace   : fewer than minInstances exist (a server crashed) -> start one regardless of load
//
// A server that is still starting counts as pending: no second scale-out is requested until it is serving, and the
// "sustained" counter restarts so a newly added server gets a chance to absorb load before another is added.
'use strict';

const DEFAULTS = { enabled: true, targetLoadPct: 80, sustainSeconds: 2, minInstances: 1, maxInstances: 4, scaleInBelowPct: 30, scaleInAfterSeconds: 30 };

class Autoscaler {
  constructor(options = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.highSamples = 0;
    this.lowSamples = 0;
    this.atMaxReported = false;
  }

  setEnabled(enabled) { this.options.enabled = Boolean(enabled); this.highSamples = 0; this.lowSamples = 0; }

  // instances: [{ id, state: 'starting' | 'healthy' | 'draining' | 'stopped', load: number | null }]
  // returns { action: 'scale_out' | 'scale_in' | 'hold', reason, avgLoad, instanceId?, atMax? }
  tick(instances) {
    const o = this.options;
    const healthy = instances.filter(i => i.state === 'healthy'); // in rotation, even if no load reading exists yet
    const serving = healthy.filter(i => typeof i.load === 'number');
    const starting = instances.filter(i => i.state === 'starting');
    const draining = instances.filter(i => i.state === 'draining');
    const existing = healthy.length + starting.length;
    const avgLoad = serving.length ? serving.reduce((sum, i) => sum + i.load, 0) / serving.length : null;
    const hold = (reason, extra) => ({ action: 'hold', reason, avgLoad, ...(extra || {}) });

    if (existing < o.minInstances) { this.highSamples = 0; this.lowSamples = 0; return { action: 'scale_out', reason: `only ${existing} of the minimum ${o.minInstances} servers exist`, avgLoad, replacement: true }; }
    if (!o.enabled) return hold('autoscaling is off');
    if (avgLoad === null) return hold('no load readings yet');

    if (starting.length) { this.highSamples = 0; this.lowSamples = 0; return hold(`waiting for ${starting.length} starting server(s) to join`); }

    if (avgLoad >= o.targetLoadPct) {
      this.lowSamples = 0;
      this.highSamples += 1;
      if (this.highSamples >= o.sustainSeconds) {
        if (existing >= o.maxInstances) {
          const first = !this.atMaxReported; this.atMaxReported = true;
          return hold(`load ${avgLoad.toFixed(0)}% is at or above ${o.targetLoadPct}% but the fleet is at its maximum of ${o.maxInstances}`, { atMax: true, firstAtMax: first });
        }
        this.highSamples = 0;
        this.atMaxReported = false;
        return { action: 'scale_out', reason: `average load ${avgLoad.toFixed(0)}% >= ${o.targetLoadPct}% for ${o.sustainSeconds}s`, avgLoad };
      }
      return hold(`load ${avgLoad.toFixed(0)}% >= ${o.targetLoadPct}%: waiting ${o.sustainSeconds - this.highSamples} more sample(s)`);
    }

    this.highSamples = 0;
    if (existing < o.maxInstances) this.atMaxReported = false;
    if (avgLoad < o.scaleInBelowPct && serving.length > o.minInstances && !draining.length) {
      this.lowSamples += 1;
      if (this.lowSamples >= o.scaleInAfterSeconds) {
        this.lowSamples = 0;
        const victim = [...serving].sort((a, b) => a.load - b.load || String(b.id).localeCompare(String(a.id), undefined, { numeric: true }))[0];
        return { action: 'scale_in', reason: `average load ${avgLoad.toFixed(0)}% < ${o.scaleInBelowPct}% for ${o.scaleInAfterSeconds}s`, avgLoad, instanceId: victim.id };
      }
    } else this.lowSamples = 0;
    return hold('within the target band');
  }
}

module.exports = { Autoscaler, DEFAULTS };
