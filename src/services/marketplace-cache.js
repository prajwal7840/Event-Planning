'use strict';
const { getConfig } = require('../config/env');

// Shared cache for public marketplace search responses only. It deliberately never stores account,
// event, booking, invitation, budget, notification, or vendor-workspace data.
class MarketplaceCache {
  constructor({ ttlMs = getConfig().cache.ttlMs, maxEntries = getConfig().cache.maxEntries, now = () => Date.now() } = {}) {
    this.ttlMs = Math.max(1000, Number.isFinite(ttlMs) ? ttlMs : 30000);
    this.maxEntries = Math.max(1, Number.isInteger(maxEntries) ? maxEntries : 200);
    this.now = now;
    this.entries = new Map();
    this.pending = new Map();
  }

  key(scope, query = {}) {
    const normalized = Object.keys(query).sort().map(key => [key, query[key] == null ? null : String(query[key])]);
    return `${scope}:${JSON.stringify(normalized)}`;
  }

  async get(scope, query, load) {
    const key = this.key(scope, query);
    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > this.now()) {
      this.entries.delete(key); this.entries.set(key, cached); // LRU touch
      return clone(cached.value);
    }
    if (cached) this.entries.delete(key);
    if (!this.pending.has(key)) {
      const request = Promise.resolve().then(load).then(value => {
        this.entries.set(key, { value: clone(value), expiresAt: this.now() + this.ttlMs });
        while (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value);
        return value;
      }).finally(() => this.pending.delete(key));
      this.pending.set(key, request);
    }
    return clone(await this.pending.get(key));
  }

  clear() { this.entries.clear(); }
  stats() { return { entries: this.entries.size, pending: this.pending.size, ttlMs: this.ttlMs, maxEntries: this.maxEntries }; }
}

function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }

module.exports = new MarketplaceCache();
module.exports.MarketplaceCache = MarketplaceCache;
