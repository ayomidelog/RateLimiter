'use strict';

const { generateKey, formatResponse } = require('../utils/helpers');
const logger = require('../utils/logger');

class TokenBucketAlgorithm {
  constructor(redisService, options = {}) {
    this.redisService = redisService;
    this.capacity = options.capacity || 100;
    this.refillRate = (options.refillRate !== undefined && options.refillRate !== null)
      ? options.refillRate
      : (options.capacity ? options.capacity / 60 : 100 / 60);
    this.keyPrefix = options.keyPrefix || 'tb:';
  }

  async consume(key, requested = 1) {
    const redisKey = generateKey(this.keyPrefix, key, null);
    const now = Date.now();

    try {
      const result = await this.redisService.executeTokenBucket(
        redisKey,
        this.capacity,
        this.refillRate,
        requested,
        now
      );

      const [allowed, remaining, resetTime, retryAfter] = result;
      return formatResponse(allowed, remaining, resetTime, retryAfter);
    } catch (err) {
      logger.error({ err, key }, 'TokenBucket consume error');
      throw err;
    }
  }

  async reset(key) {
    const redisKey = generateKey(this.keyPrefix, key, null);
    await this.redisService.client.del(redisKey);
    logger.debug({ key: redisKey }, 'TokenBucket reset');
  }

  async getStatus(key) {
    const redisKey = generateKey(this.keyPrefix, key, null);
    const data = await this.redisService.client.hmget(redisKey, 'tokens', 'last_refill');
    const tokens = data[0] !== null ? parseFloat(data[0]) : this.capacity;
    const lastRefill = data[1] !== null ? parseInt(data[1], 10) : Date.now();

    const elapsed = Math.max(0, Date.now() - lastRefill);
    const currentTokens = Math.min(this.capacity, tokens + (elapsed / 1000) * this.refillRate);

    return {
      tokens: currentTokens,
      lastRefill,
      capacity: this.capacity,
      refillRate: this.refillRate,
    };
  }
}

module.exports = { TokenBucketAlgorithm };
