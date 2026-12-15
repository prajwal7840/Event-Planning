const { performance } = require('node:perf_hooks');
const { MarketplaceCache } = require('../src/services/marketplace-cache');

const DEFAULT_ITERATIONS = Number(process.env.CACHE_BENCHMARK_ITERATIONS || 200);
const DB_LATENCY_MS = Number(process.env.CACHE_BENCHMARK_DB_LATENCY_MS || 12);

function buildSearchResults(label) {
  return Array.from({ length: 25 }, (_, i) => ({
    id: i + 1,
    label,
    name: `${label} ${i + 1}`,
    location: 'Amravati',
    capacity: 120 + i,
    base_price: 2500 + i * 150,
    score: i * 1.13,
    tags: ['indoor', 'parking', 'catering'],
    created_at: '2026-10-29T10:00:00.000Z'
  }));
}

function waitForDb() {
  return new Promise(resolve => setTimeout(resolve, DB_LATENCY_MS));
}

async function runUncachedBenchmark(iterations) {
  let loadCalls = 0;
  const start = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    loadCalls += 1;
    await waitForDb();
    buildSearchResults('venue');
  }
  const durationMs = performance.now() - start;
  return {
    mode: 'without-cache',
    iterations,
    loadCalls,
    totalMs: Number(durationMs.toFixed(3)),
    avgMsPerCall: Number((durationMs / iterations).toFixed(6))
  };
}

async function runCachedBenchmark(iterations) {
  const cache = new MarketplaceCache({ ttlMs: 30000, maxEntries: 50 });
  const query = { location: 'Amravati', attendees: 120, max_price: 50000, category: 'venue' };
  let loadCalls = 0;
  const start = performance.now();

  for (let i = 0; i < iterations; i += 1) {
    await cache.get('venues', query, async () => {
      loadCalls += 1;
      await waitForDb();
      return buildSearchResults('venue');
    });
  }

  const durationMs = performance.now() - start;
  return {
    mode: 'with-cache',
    iterations,
    loadCalls,
    totalMs: Number(durationMs.toFixed(3)),
    avgMsPerCall: Number((durationMs / iterations).toFixed(6)),
    cacheEntries: cache.stats().entries
  };
}

async function main() {
  const iterations = DEFAULT_ITERATIONS;
  const uncached = await runUncachedBenchmark(iterations);
  const cached = await runCachedBenchmark(iterations);

  console.log('Cache benchmark for marketplace search reads');
  console.log(`Iterations: ${iterations}`);
  console.log(`Simulated DB latency: ${DB_LATENCY_MS} ms/query`);
  console.log('');
  console.log(`${uncached.mode}: ${uncached.totalMs} ms total | ${uncached.avgMsPerCall} ms/call | load calls=${uncached.loadCalls}`);
  console.log(`${cached.mode}: ${cached.totalMs} ms total | ${cached.avgMsPerCall} ms/call | load calls=${cached.loadCalls} | cache entries=${cached.cacheEntries}`);
  console.log('');
  const delta = uncached.avgMsPerCall - cached.avgMsPerCall;
  const percentImprovement = uncached.avgMsPerCall === 0 ? 0 : ((delta / uncached.avgMsPerCall) * 100);
  console.log(`Improvement: ${delta.toFixed(6)} ms per call (${percentImprovement.toFixed(1)}%)`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
