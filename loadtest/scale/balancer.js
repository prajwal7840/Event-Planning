// A small HTTP load balancer (reverse proxy) for the test fleet.
//   * least-connections: each request goes to the serving backend with the fewest in-flight requests (ties rotate)
//   * active health checks (GET /api/health) plus passive ejection after connection failures
//   * safe retry: GET/HEAD/OPTIONS that fail before any response bytes are sent are retried once on another backend;
//     other methods are never retried, because repeating them could double-apply a write
//   * draining: a backend in state "draining" gets no new requests while its in-flight ones finish
//   * adds an X-Served-By header so tests (and you) can see which server answered
'use strict';
const http = require('node:http');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

class LoadBalancer {
  constructor(options = {}) {
    this.host = options.host || '127.0.0.1';
    this.port = options.port || 0;
    this.healthPath = options.healthPath || '/api/health';
    this.healthIntervalMs = options.healthIntervalMs === undefined ? 2000 : options.healthIntervalMs;
    this.requestTimeoutMs = options.requestTimeoutMs || 60000;
    this.maxRetries = options.maxRetries === undefined ? 1 : options.maxRetries;
    this.failuresToEject = options.failuresToEject || 2;
    this.onEvent = options.onEvent || (() => {});
    this.agent = new http.Agent({ keepAlive: true, maxSockets: 1024, keepAliveMsecs: 30000 });
    this.backends = new Map();
    this.cursor = 0;
    this.totals = { requests: 0, retries: 0, badGateway: 0, noBackend: 0, timeouts: 0 };
    this.server = null;
    this.healthTimer = null;
  }

  addBackend(id, host, port, state = 'healthy') {
    this.backends.set(id, { id, host, port, state, ejected: false, failures: 0, inflight: 0, requests: 0, errors: 0, status5xx: 0, retriedAway: 0 });
  }
  removeBackend(id) { this.backends.delete(id); }
  setState(id, state) { const b = this.backends.get(id); if (b) b.state = state; }
  inflight(id) { const b = this.backends.get(id); return b ? b.inflight : 0; }

  pick(excluded = []) {
    const candidates = [...this.backends.values()].filter(b => b.state === 'healthy' && !b.ejected && !excluded.includes(b.id));
    if (!candidates.length) return null;
    const least = Math.min(...candidates.map(b => b.inflight));
    const tied = candidates.filter(b => b.inflight === least);
    this.cursor = (this.cursor + 1) % 1000000;
    return tied[this.cursor % tied.length];
  }

  _fail(backend, reason) {
    backend.errors += 1; backend.failures += 1;
    if (!backend.ejected && backend.failures >= this.failuresToEject) { backend.ejected = true; this.onEvent({ type: 'backend_ejected', instance: backend.id, reason }); }
  }

  handle(req, res, tried = [], attempt = 0) {
    const backend = this.pick(tried);
    if (!backend) {
      this.totals.noBackend += 1;
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ message: 'No healthy server is available' }));
    }
    backend.inflight += 1;
    let settled = false;
    const done = () => { if (!settled) { settled = true; backend.inflight -= 1; } };
    const upstream = http.request({
      host: backend.host, port: backend.port, method: req.method, path: req.url, agent: this.agent,
      headers: { ...req.headers, 'x-forwarded-for': req.socket.remoteAddress || '', 'x-forwarded-host': req.headers.host || '' }
    }, upstreamRes => {
      backend.failures = 0;
      const headers = { ...upstreamRes.headers, 'x-served-by': backend.id };
      res.writeHead(upstreamRes.statusCode, headers);
      upstreamRes.pipe(res);
      upstreamRes.on('end', () => { done(); backend.requests += 1; this.totals.requests += 1; if (upstreamRes.statusCode >= 500) backend.status5xx += 1; });
      upstreamRes.on('error', done);
    });
    upstream.setTimeout(this.requestTimeoutMs, () => { this.totals.timeouts += 1; upstream.destroy(Object.assign(new Error('upstream timeout'), { code: 'ETIMEDOUT' })); });
    upstream.on('error', error => {
      done();
      const beforeResponse = !res.headersSent;
      const connectionProblem = ['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EHOSTUNREACH'].includes(error.code);
      if (connectionProblem) this._fail(backend, error.code);
      if (beforeResponse && SAFE_METHODS.has(req.method) && attempt < this.maxRetries && connectionProblem) {
        backend.retriedAway += 1; this.totals.retries += 1;
        return this.handle(req, res, [...tried, backend.id], attempt + 1);
      }
      this.totals.badGateway += 1;
      if (beforeResponse) { res.writeHead(error.code === 'ETIMEDOUT' ? 504 : 502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: 'Bad gateway' })); }
      else res.destroy();
    });
    res.on('close', () => { if (!res.writableFinished) { upstream.destroy(); done(); } });
    req.pipe(upstream);
  }

  checkHealth() {
    return Promise.all([...this.backends.values()].map(backend => new Promise(resolve => {
      const probe = http.request({ host: backend.host, port: backend.port, path: this.healthPath, method: 'GET', timeout: 1500, agent: false }, r => {
        r.resume();
        r.on('end', () => {
          if (r.statusCode === 200) { backend.failures = 0; if (backend.ejected) { backend.ejected = false; this.onEvent({ type: 'backend_restored', instance: backend.id }); } }
          else this._fail(backend, `health ${r.statusCode}`);
          resolve();
        });
      });
      probe.on('timeout', () => probe.destroy(new Error('health timeout')));
      probe.on('error', () => { this._fail(backend, 'health check failed'); resolve(); });
      probe.end();
    })));
  }

  listen() {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this.handle(req, res));
      this.server.keepAliveTimeout = 65000;
      this.server.on('error', reject);
      this.server.listen(this.port, this.host, () => {
        this.port = this.server.address().port;
        if (this.healthIntervalMs > 0) { this.healthTimer = setInterval(() => this.checkHealth().catch(() => {}), this.healthIntervalMs); this.healthTimer.unref(); }
        resolve(this.port);
      });
    });
  }

  close() {
    clearInterval(this.healthTimer);
    this.agent.destroy();
    return new Promise(resolve => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  stats() {
    return {
      port: this.port,
      backends: [...this.backends.values()].map(b => ({ id: b.id, port: b.port, state: b.state, ejected: b.ejected, inflight: b.inflight, requests: b.requests, errors: b.errors, status5xx: b.status5xx, retriedAway: b.retriedAway })),
      totals: { ...this.totals, inflight: [...this.backends.values()].reduce((sum, b) => sum + b.inflight, 0) }
    };
  }
}

module.exports = { LoadBalancer };
