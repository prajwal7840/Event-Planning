'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CpuStopDetector } = require('../lib/cpu-stop');

test('CPU stop triggers only after the configured consecutive high-CPU samples', () => {
  const detector = new CpuStopDetector(80, 3);
  assert.equal(detector.observe(82).reached, false);
  assert.equal(detector.observe(79).streak, 0);
  assert.equal(detector.observe(81).reached, false);
  assert.equal(detector.observe(83).reached, false);
  assert.equal(detector.observe(80).reached, true);
  assert.equal(detector.observe(20).reached, true);
});

test('CPU stop ignores missing samples and resets its streak', () => {
  const detector = new CpuStopDetector(80, 2);
  detector.observe(85);
  assert.equal(detector.observe(null).streak, 0);
  assert.equal(detector.observe(90).reached, false);
  assert.equal(detector.observe(Number.NaN).reached, false);
});
