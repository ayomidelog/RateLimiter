'use strict';

const Redis = require('ioredis');
const config = require('./index');
const logger = require('../utils/logger');

function createRedisClient(overrides = {}) {
  const redisConfig = { ...config.redis, ...overrides };

  const client = new Redis({
    host: redisConfig.host,
    port: redisConfig.port,
    password: redisConfig.password,
    db: redisConfig.db,
    connectTimeout: redisConfig.connectTimeout,
    maxRetriesPerRequest: redisConfig.maxRetriesPerRequest,
    enableReadyCheck: redisConfig.enableReadyCheck,
    keepAlive: redisConfig.keepAlive,
    family: redisConfig.family,
    lazyConnect: false,
    retryStrategy(times) {
      if (times > 3) {
        logger.error({ times }, 'Redis max retry attempts reached, giving up');
        return null;
      }
      const delay = Math.min(times * 200, 2000);
      logger.warn({ times, delay }, 'Redis retry attempt');
      return delay;
    },
    reconnectOnError(err) {
      const targetError = 'READONLY';
      if (err.message.includes(targetError)) {
        return true;
      }
      return false;
    },
  });

  client.on('connect', () => {
    logger.info({ host: redisConfig.host, port: redisConfig.port }, 'Redis connecting');
  });

  client.on('ready', () => {
    logger.info({ host: redisConfig.host, port: redisConfig.port }, 'Redis ready');
  });

  client.on('error', (err) => {
    logger.error({ err }, 'Redis error');
  });

  client.on('close', () => {
    logger.warn('Redis connection closed');
  });

  client.on('reconnecting', (delay) => {
    logger.warn({ delay }, 'Redis reconnecting');
  });

  return client;
}

module.exports = { createRedisClient };
