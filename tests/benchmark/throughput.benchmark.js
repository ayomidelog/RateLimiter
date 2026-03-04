'use strict';

/**
 * Throughput Benchmark
 * Run with: node tests/benchmark/throughput.benchmark.js
 *
 * Uses autocannon when available, otherwise falls back to a manual
 * concurrent-request loop using Node's built-in http module.
 */

const http = require('http');
const { start } = require('../../src/app');

// ── Config ─────────────────────────────────────────────────────────────────────

const BENCHMARK_PORT = 3099;
const HOST = '127.0.0.1';
const DURATION_SEC = 10;
const CONNECTIONS = 100;
const TARGET_RPS = 50000;

process.env.PORT = String(BENCHMARK_PORT);
process.env.NODE_ENV = 'benchmark';
process.env.LOG_LEVEL = 'error'; // silence logs during benchmarks

// ── Utility ────────────────────────────────────────────────────────────────────

function httpRequest(options, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function percentile(sorted, p) {
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

function formatMs(ms) {
  return ms < 1 ? `${(ms * 1000).toFixed(0)}µs` : `${ms.toFixed(2)}ms`;
}

// ── Manual benchmark (no autocannon) ──────────────────────────────────────────

async function manualBenchmark(path, method, body, label) {
  const bodyStr = body ? JSON.stringify(body) : null;
  const contentLength = bodyStr ? Buffer.byteLength(bodyStr) : 0;

  const options = {
    hostname: HOST,
    port: BENCHMARK_PORT,
    path,
    method,
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': contentLength,
    },
  };

  const deadline = Date.now() + DURATION_SEC * 1000;
  let totalRequests = 0;
  let errors = 0;
  let status2xx = 0;
  let status429 = 0;
  const latencies = [];

  async function worker() {
    while (Date.now() < deadline) {
      const t0 = Date.now();
      try {
        const res = await httpRequest(options, bodyStr);
        const lat = Date.now() - t0;
        latencies.push(lat);
        totalRequests++;
        if (res.status >= 200 && res.status < 300) status2xx++;
        else if (res.status === 429) status429++;
      } catch {
        errors++;
        totalRequests++;
      }
    }
  }

  const workers = Array.from({ length: CONNECTIONS }, () => worker());
  const start = Date.now();
  await Promise.all(workers);
  const elapsed = (Date.now() - start) / 1000;

  const sorted = latencies.slice().sort((a, b) => a - b);
  const rps = Math.round(totalRequests / elapsed);
  const p50 = percentile(sorted, 50);
  const p95 = percentile(sorted, 95);
  const p99 = percentile(sorted, 99);

  console.log(`\n── ${label} ──`);
  console.log(`  Duration:    ${elapsed.toFixed(1)}s`);
  console.log(`  Requests:    ${totalRequests.toLocaleString()}`);
  console.log(`  RPS:         ${rps.toLocaleString()}  ${rps >= TARGET_RPS ? '✓ TARGET MET' : '✗ below target'}`);
  console.log(`  2xx:         ${status2xx.toLocaleString()}`);
  console.log(`  429:         ${status429.toLocaleString()}`);
  console.log(`  Errors:      ${errors}`);
  console.log(`  Latency p50: ${formatMs(p50)}`);
  console.log(`  Latency p95: ${formatMs(p95)}`);
  console.log(`  Latency p99: ${formatMs(p99)}`);

  return { rps, p50, p95, p99, totalRequests, errors };
}

// ── Autocannon benchmark (if available) ───────────────────────────────────────

async function autocannonBenchmark(url, method, body, label) {
  let autocannon;
  try {
    autocannon = require('autocannon');
  } catch {
    return null; // Not available
  }

  return new Promise((resolve, reject) => {
    const instance = autocannon({
      url,
      connections: CONNECTIONS,
      duration: DURATION_SEC,
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }, (err, result) => {
      if (err) return reject(err);

      const rps = Math.round(result.requests.average);
      console.log(`\n── ${label} (autocannon) ──`);
      console.log(`  Duration:    ${result.duration}s`);
      console.log(`  Requests:    ${result.requests.total.toLocaleString()}`);
      console.log(`  RPS:         ${rps.toLocaleString()}  ${rps >= TARGET_RPS ? '✓ TARGET MET' : '✗ below target'}`);
      console.log(`  Errors:      ${result.errors}`);
      console.log(`  Latency p50: ${formatMs(result.latency.p50)}`);
      console.log(`  Latency p95: ${formatMs(result.latency.p95)}`);
      console.log(`  Latency p99: ${formatMs(result.latency.p99)}`);

      resolve({
        rps,
        p50: result.latency.p50,
        p95: result.latency.p95,
        p99: result.latency.p99,
        totalRequests: result.requests.total,
        errors: result.errors,
      });
    });

    autocannon.track(instance);
  });
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function runBenchmarks() {
  console.log('=== high-beta-rate-limiter – Throughput Benchmark ===');
  console.log(`Target: ${TARGET_RPS.toLocaleString()} req/sec`);
  console.log(`Connections: ${CONNECTIONS}  Duration: ${DURATION_SEC}s per scenario`);

  let server;
  try {
    server = await start();
  } catch (err) {
    console.error('Failed to start server:', err.message);
    console.error('Make sure Redis is running on localhost:6379');
    process.exit(1);
  }

  // Warm up
  await new Promise((r) => setTimeout(r, 500));

  const baseUrl = `http://${HOST}:${BENCHMARK_PORT}`;
  const scenarios = [
    {
      label: 'Health Check (no Redis)',
      path: '/health',
      method: 'GET',
      body: null,
    },
    {
      label: 'Token Bucket – POST /api/check',
      path: '/api/check',
      method: 'POST',
      body: { key: 'bench-tb', algorithm: 'tokenBucket', limit: 100000, windowMs: 60000 },
    },
    {
      label: 'Sliding Window – POST /api/check',
      path: '/api/check',
      method: 'POST',
      body: { key: 'bench-sw', algorithm: 'slidingWindow', limit: 100000, windowMs: 60000 },
    },
    {
      label: 'Fixed Window – POST /api/check',
      path: '/api/check',
      method: 'POST',
      body: { key: 'bench-fw', algorithm: 'fixedWindow', limit: 100000, windowMs: 60000 },
    },
  ];

  const results = [];
  for (const scenario of scenarios) {
    let result = await autocannonBenchmark(
      `${baseUrl}${scenario.path}`,
      scenario.method,
      scenario.body,
      scenario.label
    );

    if (!result) {
      result = await manualBenchmark(
        scenario.path,
        scenario.method,
        scenario.body,
        scenario.label
      );
    }

    results.push({ label: scenario.label, ...result });
  }

  console.log('\n=== Summary ===');
  results.forEach(({ label, rps, p50, p95, p99 }) => {
    const met = rps >= TARGET_RPS ? '✓' : '✗';
    console.log(`  ${met} ${label}: ${rps.toLocaleString()} req/sec | p50=${formatMs(p50)} p95=${formatMs(p95)} p99=${formatMs(p99)}`);
  });

  server.close(() => process.exit(0));
}

runBenchmarks().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
