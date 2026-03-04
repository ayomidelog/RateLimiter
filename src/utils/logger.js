'use strict';

const pino = require('pino');
const config = require('../config');

const transport =
  process.env.NODE_ENV !== 'production'
    ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:standard',
          ignore: 'pid,hostname',
        },
      }
    : undefined;

const logger = pino({
  level: config.logging ? config.logging.level : (process.env.LOG_LEVEL || 'info'),
  transport,
  base: {
    service: 'rate-limiter',
    env: process.env.NODE_ENV || 'development',
  },
});

module.exports = logger;
