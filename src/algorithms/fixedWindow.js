'use strict';

const { generateKey, formatResponse } = require('../utils/helpers');
const logger = require('../utils/logger');

class FixedWindowAlgorithm {
  constructor(redisService, options = {}) {
    this.redisService = redisService;
    this.limit = options.limit || 100;
    this.windowMs = options.windowMs || 60000;
    this.keyPrefix = options.keyPrefix || 'fw:';
  }

  async consume(key) {
    const redisKey = generateKey(this.keyPrefix, key, null);
    const now = Date.now();

    try {
      const result = await this.redisService.executeFixedWindow(
        redisKey,
        this.limit,
        this.windowMs,
        now
      );

      const [allowed, count, resetTime, retryAfter] = result;
      const remaining = Math.max(0, this.limit - count);
      return formatResponse(allowed, remaining, resetTime, retryAfter);
    } catch (err) {
      logger.error({ err, key }, 'FixedWindow consume error');
      throw err;
    }
  }

  async reset(key) {
    const redisKey = generateKey(this.keyPrefix, key, null);
    const now = Date.now();
    const windowId = Math.floor(now / this.windowMs);

    const pipeline = this.redisService.client.pipeline();
    pipeline.del(`${redisKey}:${windowId}`);
    pipeline.del(`${redisKey}:${windowId - 1}`);
    await pipeline.exec();

    logger.debug({ key: redisKey }, 'FixedWindow reset');
  }

  async getStatus(key) {
    const redisKey = generateKey(this.keyPrefix, key, null);
    const now = Date.now();
    const windowId = Math.floor(now / this.windowMs);
    const windowKey = `${redisKey}:${windowId}`;
    const resetTime = (windowId + 1) * this.windowMs;

    const raw = await this.redisService.client.get(windowKey);
    const count = raw !== null ? parseInt(raw, 10) : 0;

    return {
      count,
      limit: this.limit,
      remaining: Math.max(0, this.limit - count),
      windowMs: this.windowMs,
      resetTime: new Date(resetTime).toISOString(),
    };
  }
}

module.exports = { FixedWindowAlgorithm };
