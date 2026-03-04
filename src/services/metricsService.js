'use strict';

const { redisService } = require('./redisService');
const config = require('../config');
const logger = require('../utils/logger');

const LATENCY_BUFFER_SIZE = 10000;

class MetricsService {
  constructor() {
    this._totalRequests = 0;
    this._allowedRequests = 0;
    this._blockedRequests = 0;
    this._byAlgorithm = {};
    this._byKey = {};
    this._byKeyCount = 0;
    this._latencies = new Array(LATENCY_BUFFER_SIZE).fill(0);
    this._latencyIndex = 0;
    this._latencyCount = 0;
    this._flushTimer = null;
  }

  record(key, algorithm, allowed, latencyMs) {
    this._totalRequests++;
    if (allowed) {
      this._allowedRequests++;
    } else {
      this._blockedRequests++;
    }

    if (!this._byAlgorithm[algorithm]) {
      this._byAlgorithm[algorithm] = { total: 0, allowed: 0, blocked: 0 };
    }
    this._byAlgorithm[algorithm].total++;
    if (allowed) {
      this._byAlgorithm[algorithm].allowed++;
    } else {
      this._byAlgorithm[algorithm].blocked++;
    }

    if (!this._byKey[key] && this._byKeyCount < 10000) {
      this._byKey[key] = { total: 0, allowed: 0, blocked: 0 };
      this._byKeyCount++;
    }
    if (this._byKey[key]) {
      this._byKey[key].total++;
      if (allowed) {
        this._byKey[key].allowed++;
      } else {
        this._byKey[key].blocked++;
      }
    }

    this._latencies[this._latencyIndex % LATENCY_BUFFER_SIZE] = latencyMs;
    this._latencyIndex++;
    if (this._latencyCount < LATENCY_BUFFER_SIZE) {
      this._latencyCount++;
    }
  }

  _percentile(p) {
    if (this._latencyCount === 0) return 0;

    const count = this._latencyCount;
    const slice = this._latencies.slice(0, count).sort((a, b) => a - b);
    const index = Math.ceil((p / 100) * count) - 1;
    return slice[Math.max(0, index)];
  }

  getStats() {
    return {
      totals: {
        requests: this._totalRequests,
        allowed: this._allowedRequests,
        blocked: this._blockedRequests,
        blockRate:
          this._totalRequests > 0
            ? ((this._blockedRequests / this._totalRequests) * 100).toFixed(2) + '%'
            : '0%',
      },
      latency: {
        p50: this._percentile(50),
        p95: this._percentile(95),
        p99: this._percentile(99),
        samples: this._latencyCount,
      },
      byAlgorithm: { ...this._byAlgorithm },
      byKey: { ...this._byKey },
      capturedAt: new Date().toISOString(),
    };
  }

  reset() {
    this._totalRequests = 0;
    this._allowedRequests = 0;
    this._blockedRequests = 0;
    this._byAlgorithm = {};
    this._byKey = {};
    this._byKeyCount = 0;
    this._latencies = new Array(LATENCY_BUFFER_SIZE).fill(0);
    this._latencyIndex = 0;
    this._latencyCount = 0;
  }

  async flush() {
    try {
      const stats = this.getStats();
      const key = `metrics:snapshot:${Date.now()}`;
      await redisService.client.set(key, JSON.stringify(stats), 'PX', config.metrics.retentionPeriod);
      logger.debug({ key }, 'Metrics flushed to Redis');
      return stats;
    } catch (err) {
      logger.error({ err }, 'Failed to flush metrics to Redis');
    }
  }

  startAutoFlush(intervalMs) {
    if (this._flushTimer) return;
    this._flushTimer = setInterval(() => this.flush(), intervalMs);
    if (this._flushTimer.unref) this._flushTimer.unref();
  }

  stopAutoFlush() {
    if (this._flushTimer) {
      clearInterval(this._flushTimer);
      this._flushTimer = null;
    }
  }
}

const metricsService = new MetricsService();

module.exports = { MetricsService, metricsService };
