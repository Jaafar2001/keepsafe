'use strict';

const CHUNK = 256 * 1024;

/**
 * Send a buffer in chunks, respecting back-pressure. Streamed responses also
 * work on serverless hosts that cap single-shot response bodies.
 */
async function sendInChunks(res, buffer) {
  for (let offset = 0; offset < buffer.length; offset += CHUNK) {
    const ok = res.write(buffer.subarray(offset, offset + CHUNK));
    if (!ok) await new Promise((resolve) => res.once('drain', resolve));
  }
  res.end();
}

module.exports = { sendInChunks };
