'use strict';

const ms = require('ms');

function generateKey(prefix, identifier, suffix) {
  const parts = [prefix, identifier, suffix].filter(Boolean);
  return parts.join(':');
}

function parseMs(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = ms(value);
    if (parsed === undefined) {
      throw new Error(`Invalid time string: ${value}`);
    }
    return parsed;
  }
  throw new TypeError(`Expected string or number, got ${typeof value}`);
}

function normalizeIdentifier(req) {
  if (req.user && req.user.id) {
    return `user:${req.user.id}`;
  }

  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    return `ip:${forwarded.split(',')[0].trim()}`;
  }

  const realIp = req.headers['x-real-ip'];
  if (realIp) {
    return `ip:${realIp.trim()}`;
  }

  return `ip:${req.socket.remoteAddress || '127.0.0.1'}`;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatResponse(allowed, remaining, resetTime, retryAfter) {
  return {
    allowed: Boolean(allowed),
    remaining: Math.max(0, Math.floor(remaining)),
    resetTime: resetTime ? new Date(resetTime).toISOString() : null,
    retryAfter: retryAfter > 0 ? Math.ceil(retryAfter / 1000) : 0,
  };
}

module.exports = {
  generateKey,
  parseMs,
  normalizeIdentifier,
  clamp,
  sleep,
  formatResponse,
};
