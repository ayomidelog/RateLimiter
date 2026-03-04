'use strict';

const { RateLimiterMiddleware } = require('./rateLimiter');

module.exports = {
  RateLimiterMiddleware,
  forTokenBucket: RateLimiterMiddleware.forTokenBucket.bind(RateLimiterMiddleware),
  forSlidingWindow: RateLimiterMiddleware.forSlidingWindow.bind(RateLimiterMiddleware),
  forFixedWindow: RateLimiterMiddleware.forFixedWindow.bind(RateLimiterMiddleware),
};
