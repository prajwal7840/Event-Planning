const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MarketplaceCache } = require('../src/services/marketplace-cache');

test('cache normalizes public-query keys, shares in-flight reads, expires entries, and bounds storage', async () => {
  let now = 1000; let calls = 0;
  const cache = new MarketplaceCache({ ttlMs: 1000, maxEntries: 1, now: () => now });
  const load = async () => { calls += 1; return [{ id:calls }]; };
  const [one, two] = await Promise.all([
    cache.get('venues', { location:'A', attendees:10 }, load),
    cache.get('venues', { attendees:10, location:'A' }, load)
  ]);
  assert.equal(calls, 1); assert.deepEqual(one, two);
  one[0].id = 99;
  assert.deepEqual(await cache.get('venues', { location:'A', attendees:10 }, load), [{ id:1 }]);
  now += 1001;
  assert.deepEqual(await cache.get('venues', { location:'A', attendees:10 }, load), [{ id:2 }]);
  await cache.get('offerings', { category:'Food' }, load);
  assert.equal(cache.stats().entries, 1);
});

test('failed public reads are not cached', async () => {
  const cache = new MarketplaceCache(); let calls = 0;
  await assert.rejects(cache.get('venues', {}, async () => { calls += 1; throw new Error('DB unavailable'); }), /DB unavailable/);
  await cache.get('venues', {}, async () => { calls += 1; return []; });
  assert.equal(calls, 2);
});
