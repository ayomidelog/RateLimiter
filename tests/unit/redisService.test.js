'use strict';

const { RedisService } = require('../../src/services/redisService');

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeClient(overrides = {}) {
  return {
    script: jest.fn().mockResolvedValue('abc123sha'),
    evalsha: jest.fn(),
    eval: jest.fn(),
    ping: jest.fn().mockResolvedValue('PONG'),
    quit: jest.fn().mockResolvedValue('OK'),
    info: jest.fn().mockResolvedValue('# Server\nredis_version:7.0.0'),
    ...overrides,
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('RedisService', () => {
  let client;
  let service;

  beforeEach(() => {
    client = makeClient();
    service = new RedisService(client);
  });

  afterEach(() => jest.clearAllMocks());

  describe('loadScripts()', () => {
    it('loads all three Lua scripts and stores SHAs', async () => {
      await service.loadScripts();

      // script('LOAD', ...) called once per script
      expect(client.script).toHaveBeenCalledTimes(3);
      expect(service.scriptShas).toHaveProperty('tokenBucket');
      expect(service.scriptShas).toHaveProperty('slidingWindow');
      expect(service.scriptShas).toHaveProperty('fixedWindow');
    });

    it('throws when SCRIPT LOAD fails', async () => {
      client.script.mockRejectedValue(new Error('SCRIPT LOAD failed'));

      await expect(service.loadScripts()).rejects.toThrow('SCRIPT LOAD failed');
    });

    it('marks scripts as loaded after successful load', async () => {
      await service.loadScripts();
      expect(service._scriptsLoaded).toBe(true);
    });
  });

  describe('executeTokenBucket()', () => {
    beforeEach(async () => {
      await service.loadScripts();
    });

    it('calls EVALSHA with the tokenBucket SHA and correct args', async () => {
      const fakeResult = [1, 9, Date.now() + 60000, 0];
      client.evalsha.mockResolvedValue(fakeResult);

      const result = await service.executeTokenBucket('key1', 10, 1, 1, Date.now());

      expect(client.evalsha).toHaveBeenCalledWith(
        service.scriptShas.tokenBucket,
        1,
        'key1',
        10, 1, 1, expect.any(Number)
      );
      expect(result).toEqual(fakeResult);
    });

    it('falls back to EVAL on NOSCRIPT error', async () => {
      const noscriptErr = new Error('NOSCRIPT No matching script. Please use EVAL.');
      client.evalsha.mockRejectedValueOnce(noscriptErr);

      const fakeResult = [1, 9, Date.now() + 60000, 0];
      client.eval.mockResolvedValue(fakeResult);
      client.script.mockResolvedValue('newsha456');

      const result = await service.executeTokenBucket('key1', 10, 1, 1, Date.now());

      expect(client.eval).toHaveBeenCalledTimes(1);
      expect(result).toEqual(fakeResult);
      // SHA should be refreshed after fallback
      expect(service.scriptShas.tokenBucket).toBe('newsha456');
    });

    it('re-throws errors that are not NOSCRIPT', async () => {
      client.evalsha.mockRejectedValue(new Error('ERR unknown command'));

      await expect(
        service.executeTokenBucket('key1', 10, 1, 1, Date.now())
      ).rejects.toThrow('ERR unknown command');
    });
  });

  describe('executeSlidingWindow()', () => {
    beforeEach(async () => {
      await service.loadScripts();
    });

    it('calls EVALSHA with the slidingWindow SHA', async () => {
      const fakeResult = [1, 1, Date.now() + 60000, 0];
      client.evalsha.mockResolvedValue(fakeResult);

      const result = await service.executeSlidingWindow('swkey', 100, 60000, Date.now(), 'uuid-abc');

      expect(client.evalsha).toHaveBeenCalledWith(
        service.scriptShas.slidingWindow,
        1,
        'swkey',
        100, 60000, expect.any(Number), 'uuid-abc'
      );
      expect(result).toEqual(fakeResult);
    });
  });

  describe('executeFixedWindow()', () => {
    beforeEach(async () => {
      await service.loadScripts();
    });

    it('calls EVALSHA with the fixedWindow SHA', async () => {
      const fakeResult = [1, 1, Date.now() + 60000, 0];
      client.evalsha.mockResolvedValue(fakeResult);

      const result = await service.executeFixedWindow('fwkey', 100, 60000, Date.now());

      expect(client.evalsha).toHaveBeenCalledWith(
        service.scriptShas.fixedWindow,
        1,
        'fwkey',
        100, 60000, expect.any(Number)
      );
      expect(result).toEqual(fakeResult);
    });
  });

  describe('ping()', () => {
    it('returns true when Redis responds with PONG', async () => {
      const ok = await service.ping();
      expect(ok).toBe(true);
    });

    it('returns false when Redis throws', async () => {
      client.ping.mockRejectedValue(new Error('Connection refused'));
      const ok = await service.ping();
      expect(ok).toBe(false);
    });
  });

  describe('close()', () => {
    it('calls quit() on the client', async () => {
      await service.close();
      expect(client.quit).toHaveBeenCalledTimes(1);
    });
  });

  describe('lazy script loading', () => {
    it('auto-loads scripts on first executeTokenBucket call if not loaded', async () => {
      client.evalsha.mockResolvedValue([1, 9, Date.now() + 60000, 0]);

      // scripts NOT pre-loaded
      expect(service._scriptsLoaded).toBe(false);

      await service.executeTokenBucket('key', 10, 1, 1, Date.now());

      expect(service._scriptsLoaded).toBe(true);
    });
  });
});
