'use strict';

const fs = require('fs');
const path = require('path');
const { createRedisClient } = require('../config/redis');
const logger = require('../utils/logger');

const LUA_SCRIPTS_DIR = path.join(__dirname, '..', 'scripts', 'lua');

const LUA_SCRIPTS = {
  tokenBucket: fs.readFileSync(path.join(LUA_SCRIPTS_DIR, 'tokenBucket.lua'), 'utf8'),
  slidingWindow: fs.readFileSync(path.join(LUA_SCRIPTS_DIR, 'slidingWindow.lua'), 'utf8'),
  fixedWindow: fs.readFileSync(path.join(LUA_SCRIPTS_DIR, 'fixedWindow.lua'), 'utf8'),
};

class RedisService {
  constructor(client) {
    this.client = client;
    this.scripts = LUA_SCRIPTS;
    this.scriptShas = {};
    this._scriptsLoaded = false;
    this._scriptsLoadingPromise = null;
  }

  async loadScripts() {
    if (this._scriptsLoaded) return;

    if (this._scriptsLoadingPromise) {
      return this._scriptsLoadingPromise;
    }

    this._scriptsLoadingPromise = (async () => {
      for (const [name, script] of Object.entries(this.scripts)) {
        try {
          const sha = await this.client.script('LOAD', script);
          this.scriptShas[name] = sha;
          logger.debug({ name, sha }, 'Lua script loaded');
        } catch (err) {
          logger.error({ err, name }, 'Failed to load Lua script');
          this._scriptsLoadingPromise = null;
          throw err;
        }
      }
      this._scriptsLoaded = true;
      this._scriptsLoadingPromise = null;
      logger.info('All Lua scripts loaded successfully');
    })();

    return this._scriptsLoadingPromise;
  }

  async _execScript(name, keys, args) {
    if (!this._scriptsLoaded) {
      await this.loadScripts();
    }

    const sha = this.scriptShas[name];
    const script = this.scripts[name];

    try {
      return await this.client.evalsha(sha, keys.length, ...keys, ...args);
    } catch (err) {
      if (err.message && err.message.startsWith('NOSCRIPT')) {
        logger.warn({ name }, 'Script not cached in Redis, falling back to EVAL');
        const result = await this.client.eval(script, keys.length, ...keys, ...args);
        const newSha = await this.client.script('LOAD', script);
        this.scriptShas[name] = newSha;
        return result;
      }
      throw err;
    }
  }

  async executeTokenBucket(key, capacity, refillRate, requested, now) {
    const result = await this._execScript(
      'tokenBucket',
      [key],
      [capacity, refillRate, requested, now]
    );
    return result;
  }

  async executeSlidingWindow(key, limit, windowMs, now, requestId) {
    const result = await this._execScript(
      'slidingWindow',
      [key],
      [limit, windowMs, now, requestId]
    );
    return result;
  }

  async executeFixedWindow(key, limit, windowMs, now) {
    const result = await this._execScript(
      'fixedWindow',
      [key],
      [limit, windowMs, now]
    );
    return result;
  }

  async ping() {
    try {
      const response = await this.client.ping();
      return response === 'PONG';
    } catch (err) {
      logger.error({ err }, 'Redis ping failed');
      return false;
    }
  }

  async close() {
    await this.client.quit();
    logger.info('Redis connection closed');
  }

  async getInfo(section = 'server') {
    return this.client.info(section);
  }
}

const defaultClient = createRedisClient();
const redisService = new RedisService(defaultClient);

module.exports = { RedisService, redisService };
