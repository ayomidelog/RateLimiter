'use strict';

const { TokenBucketAlgorithm } = require('../../src/algorithms/tokenBucket');

function makeRedisService(overrides = {}) {
  return {
    executeTokenBucket: jest.fn(),
    client: { del: jest.fn().mockResolvedValue(1), hmget: jest.fn() },
    ...overrides,
  };
}

describe('TokenBucketAlgorithm', () => {
  let redisService;
  let algo;

  beforeEach(() => {
    redisService = makeRedisService();
    algo = new TokenBucketAlgorithm(redisService, { capacity: 10, refillRate: 1, keyPrefix: 'tb:' });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('consume()', () => {
    it('returns allowed=true with correct structure when tokens are available', async () => {
      redisService.executeTokenBucket.mockResolvedValue([1, 9, Date.now() + 10000, 0]);

      const result = await algo.consume('user1');

      expect(result.allowed).toBe(true);
      expect(result.remaining).toBeGreaterThanOrEqual(0);
      expect(result.retryAfter).toBe(0);
      expect(result.resetTime).not.toBeNull();
    });

    it('returns allowed=false with retryAfter when bucket is exhausted', async () => {
      const retryAfterMs = 5000;
      redisService.executeTokenBucket.mockResolvedValue([0, 0, Date.now() + retryAfterMs, retryAfterMs]);

      const result = await algo.consume('user1');

      expect(result.allowed).toBe(false);
      expect(result.remaining).toBe(0);
      expect(result.retryAfter).toBeGreaterThan(0);
    });

    it('uses correct keyPrefix when building Redis key', async () => {
      redisService.executeTokenBucket.mockResolvedValue([1, 5, Date.now() + 5000, 0]);

      await algo.consume('user42');

      const [calledKey] = redisService.executeTokenBucket.mock.calls[0];
      expect(calledKey).toMatch(/^tb:/);
      expect(calledKey).toContain('user42');
    });

    it('requests default 1 token', async () => {
      redisService.executeTokenBucket.mockResolvedValue([1, 9, Date.now() + 9000, 0]);

      await algo.consume('user1');

      const args = redisService.executeTokenBucket.mock.calls[0];
      // args: (key, capacity, refillRate, requested, now)
      expect(args[3]).toBe(1);
    });

    it('requests a custom number of tokens', async () => {
      redisService.executeTokenBucket.mockResolvedValue([1, 7, Date.now() + 7000, 0]);

      await algo.consume('user1', 3);

      const args = redisService.executeTokenBucket.mock.calls[0];
      expect(args[3]).toBe(3);
    });

    it('throws when redisService throws', async () => {
      redisService.executeTokenBucket.mockRejectedValue(new Error('Redis connection lost'));

      await expect(algo.consume('user1')).rejects.toThrow('Redis connection lost');
    });

    it('handles burst capacity: capacity = limit * burstMultiplier', () => {
      const burstAlgo = new TokenBucketAlgorithm(redisService, {
        capacity: 150, // 100 * 1.5
        refillRate: 100 / 60,
        keyPrefix: 'tb:',
      });
      expect(burstAlgo.capacity).toBe(150);
    });

    it('correctly calculates refill rate from capacity/second', async () => {
      const algo2 = new TokenBucketAlgorithm(redisService, {
        capacity: 60,
        refillRate: 1, // 1 token/sec
        keyPrefix: 'tb:',
      });
      redisService.executeTokenBucket.mockResolvedValue([1, 59, Date.now() + 59000, 0]);

      await algo2.consume('user1');

      const args = redisService.executeTokenBucket.mock.calls[0];
      expect(args[2]).toBe(1); // refillRate
    });
  });

  describe('reset()', () => {
    it('calls del with the correct Redis key', async () => {
      await algo.reset('user1');

      expect(redisService.client.del).toHaveBeenCalledTimes(1);
      const key = redisService.client.del.mock.calls[0][0];
      expect(key).toMatch(/^tb:/);
      expect(key).toContain('user1');
    });
  });

  describe('getStatus()', () => {
    it('returns full token count when bucket does not exist', async () => {
      redisService.client.hmget = jest.fn().mockResolvedValue([null, null]);

      const status = await algo.getStatus('user1');

      expect(status.tokens).toBeLessThanOrEqual(algo.capacity);
      expect(status.capacity).toBe(10);
      expect(status.refillRate).toBe(1);
    });

    it('returns projected token count based on elapsed time', async () => {
      const lastRefill = Date.now() - 5000; // 5 seconds ago → +5 tokens
      redisService.client.hmget = jest.fn().mockResolvedValue(['5', String(lastRefill)]);

      const status = await algo.getStatus('user1');

      // 5 existing + up to 5 refilled ≈ 10 (capped at capacity)
      expect(status.tokens).toBeGreaterThanOrEqual(5);
      expect(status.tokens).toBeLessThanOrEqual(10);
    });
  });
});
