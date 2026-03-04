'use strict';

const express = require('express');
const { v4: uuidv4 } = require('uuid');

const config = require('./config');
const logger = require('./utils/logger');
const apiRouter = require('./routes/api');
const metricsRouter = require('./routes/metrics');
const { redisService } = require('./services/redisService');
const { metricsService } = require('./services/metricsService');

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use((req, _res, next) => {
  req.id = req.headers['x-request-id'] || uuidv4();
  next();
});

app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-ID');
  next();
});

app.use('/api', apiRouter);
app.use('/', metricsRouter);

app.get('/health', async (_req, res) => {
  try {
    const ok = await redisService.ping();
    return res.status(ok ? 200 : 503).json({
      status: ok ? 'healthy' : 'degraded',
      redis: ok ? 'connected' : 'unreachable',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(503).json({ status: 'error' });
  }
});

app.use((_req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  logger.error({ err }, 'Unhandled error');
  res.status(err.status || 500).json({
    error: err.message || 'Internal Server Error',
  });
});

async function start() {
  try {
    await redisService.loadScripts();
  } catch (err) {
    logger.warn({ err }, 'Could not pre-load Lua scripts (Redis may be unavailable)');
  }

  if (config.metrics.enabled) {
    metricsService.startAutoFlush(config.metrics.flushInterval);
  }

  const server = app.listen(config.server.port, config.server.host, () => {
    logger.info(
      { port: config.server.port, host: config.server.host, env: config.server.env },
      'Rate limiter server started'
    );
  });

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutdown signal received');

    metricsService.stopAutoFlush();

    server.close(async () => {
      try {
        await redisService.close();
      } catch (err) {
        logger.error({ err }, 'Error closing Redis during shutdown');
      }
      logger.info('Server shut down gracefully');
      process.exit(0);
    });

    setTimeout(() => {
      logger.error('Forced exit after shutdown timeout');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return server;
}

if (require.main === module) {
  start().catch((err) => {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
  });
}

module.exports = { app, start };
