// Breakpoint detection for a ramp-to-failure test.
//
// The breakpoint is the first load level at which the system stops meeting its limits and does not recover:
//   a one-second observation "breaches" when the recent p95 latency is above p95Ms OR the recent error rate is above
//   errorRatePct (and enough requests were seen to trust the numbers). The breakpoint is declared after
//   `sustainSeconds` consecutive breaching observations, and reported at the number of users when that streak began.
// "Last healthy level" is the highest load that still met every limit; it is the capacity you can promise.
'use strict';

// graceSeconds: the opening seconds are not judged (every user logs in at once and password hashing dominates latency)
const DEFAULTS = { p95Ms: 1000, errorRatePct: 2, sustainSeconds: 10, minRequests: 30, graceSeconds: 20 };

class BreakpointDetector {
  constructor(options = {}) {
    this.limits = { ...DEFAULTS, ...options };
    this.streak = 0;
    this.streakStart = null;
    this.lastGood = null;
    this.peak = { rps: 0, vus: 0, t: 0 };
    this.breakpoint = null;
    this.observed = 0;
  }

  // obs: { t, vus, rps, p95, errorRatePct, requests, instances? }  (recent-window figures)
  observe(obs) {
    this.observed += 1;
    if (obs.rps > this.peak.rps) this.peak = { rps: obs.rps, vus: obs.vus, t: obs.t, instances: obs.instances };
    if (this.breakpoint) return this.status(obs);
    if (obs.t < this.limits.graceSeconds) return this.status(obs);
    if (!(obs.requests >= this.limits.minRequests) || obs.p95 === null || obs.p95 === undefined) return this.status(obs); // not enough evidence either way
    const reasons = [];
    if (obs.p95 > this.limits.p95Ms) reasons.push(`p95 ${Math.round(obs.p95)} ms is above the ${this.limits.p95Ms} ms limit`);
    if (obs.errorRatePct > this.limits.errorRatePct) reasons.push(`error rate ${obs.errorRatePct}% is above the ${this.limits.errorRatePct}% limit`);
    if (!reasons.length) {
      this.streak = 0; this.streakStart = null;
      if (!this.lastGood || obs.vus >= this.lastGood.vus) this.lastGood = { ...obs };
      return this.status(obs);
    }
    this.streak += 1;
    if (this.streak === 1) this.streakStart = { ...obs, reasons };
    if (this.streak >= this.limits.sustainSeconds) {
      this.breakpoint = {
        vus: this.streakStart.vus, rps: this.streakStart.rps, p95: this.streakStart.p95, errorRatePct: this.streakStart.errorRatePct, instances: this.streakStart.instances,
        startedAtSecond: this.streakStart.t, confirmedAtSecond: obs.t, sustainedSeconds: this.streak, reasons: this.streakStart.reasons
      };
    }
    return this.status(obs);
  }

  status(obs) {
    return { state: this.breakpoint ? 'broken' : this.streak ? 'breaching' : 'ok', streak: this.streak, breakpoint: this.breakpoint, lastGood: this.lastGood, observedAt: obs && obs.t };
  }

  result() {
    return { reached: Boolean(this.breakpoint), breakpoint: this.breakpoint, lastHealthy: this.lastGood, peak: this.peak, limits: this.limits, observations: this.observed };
  }
}

module.exports = { BreakpointDetector, DEFAULTS };
