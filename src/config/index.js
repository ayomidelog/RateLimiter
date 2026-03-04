'use strict';

const ms = require('ms');

const config = {
  server: {
    port: parseInt(process.env.PORT, 10) || 3000,
    host: process.env.HOST || '0.0.0.0',
    env: process.env.NODE_ENV || 'development',
  },

  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT, 10) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    db: parseInt(process.env.REDIS_DB, 10) || 0,
    connectTimeout: parseInt(process.env.REDIS_CONNECT_TIMEOUT, 10) || 10000,
    maxRetriesPerRequest: parseInt(process.env.REDIS_MAX_RETRIES_PER_REQUEST, 10) || 3,
    enableReadyCheck: process.env.REDIS_ENABLE_READY_CHECK !== 'false',
    keepAlive: parseInt(process.env.REDIS_KEEP_ALIVE, 10) || 30000,
    family: parseInt(process.env.REDIS_FAMILY, 10) || 4,
  },

  rateLimiter: {
    defaultAlgorithm: process.env.RATE_LIMITER_DEFAULT_ALGORITHM || 'tokenBucket',
    defaultLimit: parseInt(process.env.RATE_LIMITER_DEFAULT_LIMIT, 10) || 100,
    defaultWindow: parseInt(process.env.RATE_LIMITER_DEFAULT_WINDOW, 10) || ms('1m'),
    burstMultiplier: parseFloat(process.env.RATE_LIMITER_BURST_MULTIPLIER) || 1.5,
    keyPrefix: process.env.RATE_LIMITER_KEY_PREFIX || 'rl:',
  },

  metrics: {
    enabled: process.env.METRICS_ENABLED !== 'false',
    flushInterval: parseInt(process.env.METRICS_FLUSH_INTERVAL, 10) || ms('1m'),
    retentionPeriod: parseInt(process.env.METRICS_RETENTION_PERIOD, 10) || ms('1h'),
  },

  logging: {
    level: process.env.LOG_LEVEL || 'info',
  },
};

module.exports = config;
