'use strict';

const { Router } = require('express');
const { redisService } = require('../services/redisService');
const { TokenBucketAlgorithm } = require('../algorithms/tokenBucket');
const { SlidingWindowAlgorithm } = require('../algorithms/slidingWindow');
const { FixedWindowAlgorithm } = require('../algorithms/fixedWindow');
const config = require('../config');
const logger = require('../utils/logger');

const router = Router();

const VALID_ALGORITHMS = new Set(['tokenBucket', 'slidingWindow', 'fixedWindow']);

function getAlgorithm(name, limit, windowMs) {
  switch (name) {
    case 'tokenBucket':
      return new TokenBucketAlgorithm(redisService, {
        capacity: limit,
        refillRate: limit / (windowMs / 1000),
        keyPrefix: config.rateLimiter.keyPrefix,
      });
    case 'slidingWindow':
      return new SlidingWindowAlgorithm(redisService, {
        limit,
        windowMs,
        keyPrefix: config.rateLimiter.keyPrefix,
      });
    case 'fixedWindow':
      return new FixedWindowAlgorithm(redisService, {
        limit,
        windowMs,
        keyPrefix: config.rateLimiter.keyPrefix,
      });
    default:
      throw Object.assign(new Error(`Unsupported algorithm: ${name}`), { statusCode: 400 });
  }
}

router.post('/check', async (req, res) => {
  const {
    key,
    algorithm = config.rateLimiter.defaultAlgorithm,
    limit = config.rateLimiter.defaultLimit,
    windowMs = config.rateLimiter.defaultWindow,
  } = req.body;

  if (!key) {
    return res.status(400).json({ error: 'Missing required field: key' });
  }

  if (!VALID_ALGORITHMS.has(algorithm)) {
    return res.status(400).json({
      error: `Unsupported algorithm: ${algorithm}. Valid values: ${[...VALID_ALGORITHMS].join(', ')}`,
    });
  }

  const numericLimit = Number(limit);
  const numericWindowMs = Number(windowMs);

  if (!Number.isFinite(numericLimit) || numericLimit <= 0) {
    return res.status(400).json({ error: 'Invalid limit: must be a finite positive number' });
  }
  if (!Number.isFinite(numericWindowMs) || numericWindowMs <= 0) {
    return res.status(400).json({ error: 'Invalid windowMs: must be a finite positive number' });
  }

  try {
    const algo = getAlgorithm(algorithm, numericLimit, numericWindowMs);
    const result = await algo.consume(key);

    res.setHeader('X-RateLimit-Limit', numericLimit);
    res.setHeader('X-RateLimit-Remaining', result.remaining);
    res.setHeader('X-RateLimit-Reset', result.resetTime || '');
    res.setHeader('X-RateLimit-Algorithm', algorithm);

    if (!result.allowed && result.retryAfter > 0) {
      res.setHeader('Retry-After', result.retryAfter);
    }

    return res.status(result.allowed ? 200 : 429).json(result);
  } catch (err) {
    logger.error({ err }, 'POST /api/check error');
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/status/:key', async (req, res) => {
  const { key } = req.params;
  const {
    algorithm = config.rateLimiter.defaultAlgorithm,
    limit = config.rateLimiter.defaultLimit,
    windowMs = config.rateLimiter.defaultWindow,
  } = req.query;

  try {
    const algo = getAlgorithm(algorithm, parseInt(limit, 10), parseInt(windowMs, 10));
    const status = await algo.getStatus(key);
    return res.json(status);
  } catch (err) {
    logger.error({ err }, 'GET /api/status error');
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/reset/:key', async (req, res) => {
  const { key } = req.params;
  const {
    algorithm = config.rateLimiter.defaultAlgorithm,
    limit = config.rateLimiter.defaultLimit,
    windowMs = config.rateLimiter.defaultWindow,
  } = req.query;

  try {
    const algo = getAlgorithm(algorithm, parseInt(limit, 10), parseInt(windowMs, 10));
    await algo.reset(key);
    return res.json({ success: true, key, algorithm });
  } catch (err) {
    logger.error({ err }, 'DELETE /api/reset error');
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/health', async (_req, res) => {
  try {
    const ok = await redisService.ping();
    return res.status(ok ? 200 : 503).json({
      status: ok ? 'healthy' : 'degraded',
      redis: ok ? 'connected' : 'unreachable',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger.error({ err }, 'Health check error');
    return res.status(503).json({ status: 'error', redis: 'error' });
  }
});

module.exports = router;
