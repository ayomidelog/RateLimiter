'use strict';

const { v4: uuidv4 } = require('uuid');
const { generateKey, formatResponse } = require('../utils/helpers');
const logger = require('../utils/logger');

class SlidingWindowAlgorithm {
  constructor(redisService, options = {}) {
    this.redisService = redisService;
    this.limit = options.limit || 100;
    this.windowMs = options.windowMs || 60000;
    this.keyPrefix = options.keyPrefix || 'sw:';
  }

  async consume(key) {
    const redisKey = generateKey(this.keyPrefix, key, null);
    const now = Date.now();
    const requestId = uuidv4();

    try {
      const result = await this.redisService.executeSlidingWindow(
        redisKey,
        this.limit,
        this.windowMs,
        now,
        requestId
      );

      const [allowed, count, resetTime, retryAfter] = result;
      const remaining = Math.max(0, this.limit - count);
      return formatResponse(allowed, remaining, resetTime, retryAfter);
    } catch (err) {
      logger.error({ err, key }, 'SlidingWindow consume error');
      throw err;
    }
  }

  async reset(key) {
    const redisKey = generateKey(this.keyPrefix, key, null);
    await this.redisService.client.del(redisKey);
    logger.debug({ key: redisKey }, 'SlidingWindow reset');
  }

  async getStatus(key) {
    const redisKey = generateKey(this.keyPrefix, key, null);
    const now = Date.now();
    const windowStart = now - this.windowMs;

    const count = await this.redisService.client.zcount(redisKey, windowStart, '+inf');

    return {
      count,
      limit: this.limit,
      remaining: Math.max(0, this.limit - count),
      windowMs: this.windowMs,
    };
  }
}

module.exports = { SlidingWindowAlgorithm };
