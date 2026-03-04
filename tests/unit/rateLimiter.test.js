'use strict';

// Mock heavy dependencies before requiring the module under test
jest.mock('../../src/services/redisService', () => ({
  redisService: {
    executeTokenBucket: jest.fn(),
    executeSlidingWindow: jest.fn(),
    executeFixedWindow: jest.fn(),
    loadScripts: jest.fn().mockResolvedValue(undefined),
    client: { del: jest.fn(), hmget: jest.fn(), zcount: jest.fn(), get: jest.fn(), pipeline: jest.fn() },
  },
}));

jest.mock('../../src/services/metricsService', () => ({
  metricsService: { record: jest.fn() },
}));

const { redisService } = require('../../src/services/redisService');
const { RateLimiterMiddleware } = require('../../src/middleware/rateLimiter');

function buildReqRes(ip = '1.2.3.4') {
  const req = {
    socket: { remoteAddress: ip },
    headers: {},
    user: null,
  };
  const res = {
    _headers: {},
    _status: null,
    _body: null,
    setHeader: jest.fn(function (k, v) { this._headers[k] = v; }),
    status: jest.fn(function (code) { this._status = code; return this; }),
    json: jest.fn(function (body) { this._body = body; return this; }),
  };
  const next = jest.fn();
  return { req, res, next };
}

describe('RateLimiterMiddleware', () => {
  afterEach(() => jest.clearAllMocks());

  describe('Token Bucket middleware', () => {
    let middleware;

    beforeEach(() => {
      middleware = new RateLimiterMiddleware({
        algorithm: 'tokenBucket',
        limit: 10,
        windowMs: 60000,
      }).createMiddleware();
    });

    it('calls next() when request is allowed', async () => {
      redisService.executeTokenBucket.mockResolvedValue([1, 9, Date.now() + 60000, 0]);
      const { req, res, next } = buildReqRes();

      await middleware(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
    });

    it('returns 429 when rate limit is exceeded', async () => {
      redisService.executeTokenBucket.mockResolvedValue([0, 0, Date.now() + 5000, 5000]);
      const { req, res, next } = buildReqRes();

      await middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(429);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'Too Many Requests' })
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('sets X-RateLimit-Limit header correctly', async () => {
      redisService.executeTokenBucket.mockResolvedValue([1, 9, Date.now() + 60000, 0]);
      const { req, res, next } = buildReqRes();

      await middleware(req, res, next);

      expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', 10);
    });

    it('sets X-RateLimit-Remaining header', async () => {
      redisService.executeTokenBucket.mockResolvedValue([1, 7, Date.now() + 60000, 0]);
      const { req, res, next } = buildReqRes();

      await middleware(req, res, next);

      expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', 7);
    });

    it('sets X-RateLimit-Reset header', async () => {
      const reset = Date.now() + 60000;
      redisService.executeTokenBucket.mockResolvedValue([1, 9, reset, 0]);
      const { req, res, next } = buildReqRes();

      await middleware(req, res, next);

      expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Reset', expect.any(String));
    });

    it('sets X-RateLimit-Algorithm header', async () => {
      redisService.executeTokenBucket.mockResolvedValue([1, 9, Date.now() + 60000, 0]);
      const { req, res, next } = buildReqRes();

      await middleware(req, res, next);

      expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Algorithm', 'tokenBucket');
    });

    it('sets Retry-After header on 429', async () => {
      redisService.executeTokenBucket.mockResolvedValue([0, 0, Date.now() + 5000, 5000]);
      const { req, res, next } = buildReqRes();

      await middleware(req, res, next);

      expect(res.setHeader).toHaveBeenCalledWith('Retry-After', expect.any(Number));
    });

    it('calls onLimitReached when rate limit exceeded', async () => {
      const onLimitReached = jest.fn();
      redisService.executeTokenBucket.mockResolvedValue([0, 0, Date.now() + 2000, 2000]);

      middleware = new RateLimiterMiddleware({
        algorithm: 'tokenBucket',
        limit: 10,
        onLimitReached,
      }).createMiddleware();

      const { req, res, next } = buildReqRes();
      await middleware(req, res, next);

      expect(onLimitReached).toHaveBeenCalledTimes(1);
    });

    it('does NOT call onLimitReached on allowed requests', async () => {
      const onLimitReached = jest.fn();
      redisService.executeTokenBucket.mockResolvedValue([1, 9, Date.now() + 60000, 0]);

      middleware = new RateLimiterMiddleware({
        algorithm: 'tokenBucket',
        limit: 10,
        onLimitReached,
      }).createMiddleware();

      const { req, res, next } = buildReqRes();
      await middleware(req, res, next);

      expect(onLimitReached).not.toHaveBeenCalled();
    });

    it('skips rate limiting when skipIf returns true', async () => {
      middleware = new RateLimiterMiddleware({
        algorithm: 'tokenBucket',
        limit: 10,
        skipIf: () => true,
      }).createMiddleware();

      const { req, res, next } = buildReqRes();
      await middleware(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(redisService.executeTokenBucket).not.toHaveBeenCalled();
    });

    it('uses custom keyGenerator to build Redis key', async () => {
      const keyGenerator = jest.fn().mockReturnValue('custom-key');
      redisService.executeTokenBucket.mockResolvedValue([1, 9, Date.now() + 60000, 0]);

      middleware = new RateLimiterMiddleware({
        algorithm: 'tokenBucket',
        limit: 10,
        keyGenerator,
      }).createMiddleware();

      const { req, res, next } = buildReqRes();
      await middleware(req, res, next);

      expect(keyGenerator).toHaveBeenCalledWith(req);
      const calledKey = redisService.executeTokenBucket.mock.calls[0][0];
      expect(calledKey).toContain('custom-key');
    });

    it('fails open (calls next) when Redis throws', async () => {
      redisService.executeTokenBucket.mockRejectedValue(new Error('Redis down'));
      const { req, res, next } = buildReqRes();

      await middleware(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe('Sliding Window middleware', () => {
    it('calls executeSlidingWindow and respects result', async () => {
      redisService.executeSlidingWindow.mockResolvedValue([1, 1, Date.now() + 60000, 0]);

      const middleware = new RateLimiterMiddleware({
        algorithm: 'slidingWindow',
        limit: 5,
        windowMs: 60000,
      }).createMiddleware();

      const { req, res, next } = buildReqRes();
      await middleware(req, res, next);

      expect(redisService.executeSlidingWindow).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe('Fixed Window middleware', () => {
    it('calls executeFixedWindow and respects result', async () => {
      redisService.executeFixedWindow.mockResolvedValue([1, 1, Date.now() + 60000, 0]);

      const middleware = new RateLimiterMiddleware({
        algorithm: 'fixedWindow',
        limit: 5,
        windowMs: 60000,
      }).createMiddleware();

      const { req, res, next } = buildReqRes();
      await middleware(req, res, next);

      expect(redisService.executeFixedWindow).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe('Static factory methods', () => {
    it('forTokenBucket() returns a middleware function', () => {
      redisService.executeTokenBucket.mockResolvedValue([1, 9, Date.now() + 60000, 0]);
      const mw = RateLimiterMiddleware.forTokenBucket({ limit: 10 });
      expect(typeof mw).toBe('function');
    });

    it('forSlidingWindow() returns a middleware function', () => {
      const mw = RateLimiterMiddleware.forSlidingWindow({ limit: 10 });
      expect(typeof mw).toBe('function');
    });

    it('forFixedWindow() returns a middleware function', () => {
      const mw = RateLimiterMiddleware.forFixedWindow({ limit: 10 });
      expect(typeof mw).toBe('function');
    });
  });
});
