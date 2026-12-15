'use strict';

class CpuStopDetector {
  constructor(limitPct, holdSeconds) {
    this.limitPct = Number(limitPct);
    this.holdSeconds = Number(holdSeconds);
    this.streak = 0;
    this.reached = false;
  }

  observe(cpuPct) {
    if (this.reached) return { reached: true, streak: this.streak, cpuPct };
    this.streak = Number.isFinite(cpuPct) && cpuPct >= this.limitPct ? this.streak + 1 : 0;
    this.reached = this.streak >= this.holdSeconds;
    return { reached: this.reached, streak: this.streak, cpuPct };
  }
}

module.exports = { CpuStopDetector };
