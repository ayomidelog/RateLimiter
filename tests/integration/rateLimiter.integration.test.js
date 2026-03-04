'use strict';

/**
 * Integration tests for the rate limiter.
 * These tests require a live Redis instance on localhost:6379.
 * They are automatically skipped when Redis is unavailable.
 */

const request = require('supertest');
const { app } = require('../../src/app');
const { redisService } = require('../../src/services/redisService');
const { sleep } = require('../../src/utils/helpers');

let redisAvailable = false;

beforeAll(async () => {
  try {
    redisAvailable = await redisService.ping();
    if (redisAvailable) {
      await redisService.loadScripts();
    }
  } catch {
    redisAvailable = false;
  }
});

afterAll(async () => {
  try {
    await redisService.close();
  } catch {
    // ignore
  }
});

function skipIfNoRedis() {
  if (!redisAvailable) {
    return true;
  }
  return false;
}

// ── Health check ───────────────────────────────────────────────────────────────

describe('GET /health', () => {
  it('returns 200 when Redis is available', async () => {
    if (skipIfNoRedis()) return;

    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('healthy');
  });
});

// ── /api/check ─────────────────────────────────────────────────────────────────

describe('POST /api/check – Token Bucket', () => {
  const uniqueKey = `integration-test-tb-${Date.now()}`;

  afterEach(async () => {
    if (!redisAvailable) return;
    await request(app).delete(`/api/reset/${uniqueKey}?algorithm=tokenBucket`);
  });

  it('allows requests under the limit', async () => {
    if (skipIfNoRedis()) return;

    const res = await request(app)
      .post('/api/check')
      .send({ key: uniqueKey, algorithm: 'tokenBucket', limit: 5, windowMs: 60000 });

    expect(res.status).toBe(200);
    expect(res.body.allowed).toBe(true);
    expect(res.headers['x-ratelimit-algorithm']).toBe('tokenBucket');
  });

  it('blocks requests when limit is exceeded', async () => {
    if (skipIfNoRedis()) return;

    const limit = 3;
    const payload = { key: uniqueKey, algorithm: 'tokenBucket', limit, windowMs: 60000 };

    // Drain all tokens
    for (let i = 0; i < limit; i++) {
      await request(app).post('/api/check').send(payload);
    }

    // This request should be rejected
    const res = await request(app).post('/api/check').send(payload);
    expect(res.status).toBe(429);
    expect(res.body.allowed).toBe(false);
    expect(res.headers['retry-after']).toBeDefined();
  });
});

describe('POST /api/check – Sliding Window', () => {
  const uniqueKey = `integration-test-sw-${Date.now()}`;

  afterEach(async () => {
    if (!redisAvailable) return;
    await request(app).delete(`/api/reset/${uniqueKey}?algorithm=slidingWindow`);
  });

  it('allows requests within the sliding window', async () => {
    if (skipIfNoRedis()) return;

    const res = await request(app)
      .post('/api/check')
      .send({ key: uniqueKey, algorithm: 'slidingWindow', limit: 10, windowMs: 60000 });

    expect(res.status).toBe(200);
    expect(res.body.allowed).toBe(true);
  });

  it('blocks requests when sliding window limit reached', async () => {
    if (skipIfNoRedis()) return;

    const limit = 3;
    const payload = { key: uniqueKey, algorithm: 'slidingWindow', limit, windowMs: 60000 };

    for (let i = 0; i < limit; i++) {
      await request(app).post('/api/check').send(payload);
    }

    const res = await request(app).post('/api/check').send(payload);
    expect(res.status).toBe(429);
  });
});

describe('POST /api/check – Fixed Window', () => {
  const uniqueKey = `integration-test-fw-${Date.now()}`;

  afterEach(async () => {
    if (!redisAvailable) return;
    await request(app).delete(`/api/reset/${uniqueKey}?algorithm=fixedWindow`);
  });

  it('allows requests within the fixed window', async () => {
    if (skipIfNoRedis()) return;

    const res = await request(app)
      .post('/api/check')
      .send({ key: uniqueKey, algorithm: 'fixedWindow', limit: 10, windowMs: 60000 });

    expect(res.status).toBe(200);
    expect(res.body.allowed).toBe(true);
  });

  it('blocks requests when fixed window limit reached', async () => {
    if (skipIfNoRedis()) return;

    const limit = 3;
    const payload = { key: uniqueKey, algorithm: 'fixedWindow', limit, windowMs: 60000 };

    for (let i = 0; i < limit; i++) {
      await request(app).post('/api/check').send(payload);
    }

    const res = await request(app).post('/api/check').send(payload);
    expect(res.status).toBe(429);
  });
});

// ── /api/status ────────────────────────────────────────────────────────────────

describe('GET /api/status/:key', () => {
  it('returns status for a key', async () => {
    if (skipIfNoRedis()) return;

    const key = `integration-status-${Date.now()}`;
    const res = await request(app).get(`/api/status/${key}?algorithm=tokenBucket&limit=10&windowMs=60000`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('capacity');
  });
});

// ── /api/reset ─────────────────────────────────────────────────────────────────

describe('DELETE /api/reset/:key', () => {
  it('resets a rate limit key', async () => {
    if (skipIfNoRedis()) return;

    const key = `integration-reset-${Date.now()}`;

    // consume once
    await request(app).post('/api/check').send({ key, algorithm: 'fixedWindow', limit: 2, windowMs: 60000 });
    await request(app).post('/api/check').send({ key, algorithm: 'fixedWindow', limit: 2, windowMs: 60000 });

    // should be at limit now
    const before = await request(app).post('/api/check').send({ key, algorithm: 'fixedWindow', limit: 2, windowMs: 60000 });
    expect(before.status).toBe(429);

    // reset
    await request(app).delete(`/api/reset/${key}?algorithm=fixedWindow`);

    // should be allowed again
    const after = await request(app).post('/api/check').send({ key, algorithm: 'fixedWindow', limit: 2, windowMs: 60000 });
    expect(after.status).toBe(200);
  });
});

// ── Concurrent requests ────────────────────────────────────────────────────────

describe('Concurrent requests', () => {
  it('handles concurrent requests atomically (no over-counting)', async () => {
    if (skipIfNoRedis()) return;

    const key = `integration-concurrent-${Date.now()}`;
    const limit = 10;
    const concurrency = 20;

    const requests = Array.from({ length: concurrency }, () =>
      request(app)
        .post('/api/check')
        .send({ key, algorithm: 'fixedWindow', limit, windowMs: 60000 })
    );

    const results = await Promise.all(requests);

    const allowed = results.filter((r) => r.status === 200).length;
    const blocked = results.filter((r) => r.status === 429).length;

    expect(allowed).toBe(limit);
    expect(blocked).toBe(concurrency - limit);
  });
});

// ── Token bucket refill ────────────────────────────────────────────────────────

describe('Token Bucket refill', () => {
  it('refills tokens over time', async () => {
    if (skipIfNoRedis()) return;

    const key = `integration-refill-${Date.now()}`;
    // Very small bucket: 2 tokens, 2 tokens/sec refill
    const payload = { key, algorithm: 'tokenBucket', limit: 2, windowMs: 1000 };

    // Drain the bucket
    await request(app).post('/api/check').send(payload);
    await request(app).post('/api/check').send(payload);

    const blocked = await request(app).post('/api/check').send(payload);
    expect(blocked.status).toBe(429);

    // Wait for at least 1 token to refill
    await sleep(600);

    const refilled = await request(app).post('/api/check').send(payload);
    expect(refilled.status).toBe(200);
  }, 10000);
});

// ── Metrics endpoint ───────────────────────────────────────────────────────────

describe('GET /metrics', () => {
  it('returns metrics object', async () => {
    if (skipIfNoRedis()) return;

    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('totals');
    expect(res.body).toHaveProperty('latency');
  });
});

// ── Error handling ─────────────────────────────────────────────────────────────

describe('Error handling', () => {
  it('returns 400 when key is missing from /api/check', async () => {
    // Request validation (missing key) is handled before any Redis call,
    // so this test does not require Redis to be available.
    const res = await request(app)
      .post('/api/check')
      .send({ algorithm: 'tokenBucket', limit: 10 });

    expect(res.status).toBe(400);
  });

  it('returns 404 for unknown routes', async () => {
    const res = await request(app).get('/no-such-route');
    expect(res.status).toBe(404);
  });
});
