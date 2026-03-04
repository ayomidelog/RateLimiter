'use strict';

const { redisService } = require('../services/redisService');
const { TokenBucketAlgorithm } = require('../algorithms/tokenBucket');
const { SlidingWindowAlgorithm } = require('../algorithms/slidingWindow');
const { FixedWindowAlgorithm } = require('../algorithms/fixedWindow');
const { normalizeIdentifier } = require('../utils/helpers');
const { metricsService } = require('../services/metricsService');
const config = require('../config');
const logger = require('../utils/logger');

class RateLimiterMiddleware {
  constructor(opts = {}) {
    this.algorithm = opts.algorithm || config.rateLimiter.defaultAlgorithm;
    this.limit = opts.limit || config.rateLimiter.defaultLimit;
    this.windowMs = opts.windowMs || config.rateLimiter.defaultWindow;
    this.refillRate = opts.refillRate || this.limit / (this.windowMs / 1000);
    this.keyPrefix = opts.keyPrefix || config.rateLimiter.keyPrefix;
    this.skipIf = opts.skipIf || null;
    this.onLimitReached = opts.onLimitReached || null;
    this.keyGenerator = opts.keyGenerator || normalizeIdentifier;
    this._algorithmInstance = this._createAlgorithm();
  }

  _createAlgorithm() {
    switch (this.algorithm) {
      case 'tokenBucket':
        return new TokenBucketAlgorithm(redisService, {
          capacity: Math.floor(this.limit * config.rateLimiter.burstMultiplier),
          refillRate: this.refillRate,
          keyPrefix: this.keyPrefix,
        });

      case 'slidingWindow':
        return new SlidingWindowAlgorithm(redisService, {
          limit: this.limit,
          windowMs: this.windowMs,
          keyPrefix: this.keyPrefix,
        });

      case 'fixedWindow':
        return new FixedWindowAlgorithm(redisService, {
          limit: this.limit,
          windowMs: this.windowMs,
          keyPrefix: this.keyPrefix,
        });

      default:
        throw new Error(`Unknown algorithm: ${this.algorithm}`);
    }
  }

  createMiddleware() {
    const self = this;

    return async function rateLimiterMiddleware(req, res, next) {
      if (self.skipIf && self.skipIf(req)) {
        return next();
      }

      const key = self.keyGenerator(req);
      const start = Date.now();

      try {
        const result = await self._algorithmInstance.consume(key);

        const latencyMs = Date.now() - start;

        if (config.metrics.enabled) {
          metricsService.record(key, self.algorithm, result.allowed, latencyMs);
        }

        const remainingHeader =
          self.algorithm === 'tokenBucket' && typeof result.remaining === 'number'
            ? Math.min(result.remaining, self.limit)
            : result.remaining;

        res.setHeader('X-RateLimit-Limit', self.limit);
        res.setHeader('X-RateLimit-Remaining', remainingHeader);
        res.setHeader('X-RateLimit-Reset', result.resetTime || '');
        res.setHeader('X-RateLimit-Algorithm', self.algorithm);

        if (!result.allowed) {
          if (result.retryAfter > 0) {
            res.setHeader('Retry-After', result.retryAfter);
          }

          logger.warn({ key, algorithm: self.algorithm, retryAfter: result.retryAfter }, 'Rate limit exceeded');

          if (self.onLimitReached) {
            try {
              self.onLimitReached(req, res, result);
            } catch (hookErr) {
              logger.error(
                { err: hookErr, key, algorithm: self.algorithm },
                'Error in onLimitReached hook'
              );
            }
          }

          return res.status(429).json({
            error: 'Too Many Requests',
            message: 'Rate limit exceeded',
            retryAfter: result.retryAfter,
            resetTime: result.resetTime,
          });
        }

        return next();
      } catch (err) {
        logger.error({ err, key }, 'Rate limiter middleware error');
        return next();
      }
    };
  }

  static forTokenBucket(opts = {}) {
    return new RateLimiterMiddleware({ ...opts, algorithm: 'tokenBucket' }).createMiddleware();
  }

  static forSlidingWindow(opts = {}) {
    return new RateLimiterMiddleware({ ...opts, algorithm: 'slidingWindow' }).createMiddleware();
  }

  static forFixedWindow(opts = {}) {
    return new RateLimiterMiddleware({ ...opts, algorithm: 'fixedWindow' }).createMiddleware();
  }
}

module.exports = { RateLimiterMiddleware };
