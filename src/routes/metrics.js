'use strict';

const { Router } = require('express');
const { metricsService } = require('../services/metricsService');
const logger = require('../utils/logger');

const router = Router();

router.get('/metrics', (req, res) => {
  try {
    const stats = metricsService.getStats();
    if (!req.query.detailed) {
      // eslint-disable-next-line no-unused-vars
      const { byKey, ...safeStats } = stats;
      return res.json(safeStats);
    }
    return res.json(stats);
  } catch (err) {
    logger.error({ err }, 'GET /metrics error');
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/metrics/summary', (_req, res) => {
  try {
    const stats = metricsService.getStats();
    return res.json({
      totals: stats.totals,
      latency: stats.latency,
      capturedAt: stats.capturedAt,
    });
  } catch (err) {
    logger.error({ err }, 'GET /metrics/summary error');
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/metrics/reset', (_req, res) => {
  try {
    metricsService.reset();
    return res.json({ success: true, message: 'Metrics reset' });
  } catch (err) {
    logger.error({ err }, 'DELETE /metrics/reset error');
    return res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
