'use strict';

/**
 * Vercel entry point. Every /api/* request is rewritten here (see vercel.json)
 * and handled by the same Express app used everywhere else. The built React
 * client is served by Vercel's CDN from client/dist.
 */
const { createApp } = require('../server/src/app');

module.exports = createApp();
