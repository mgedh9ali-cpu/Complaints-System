'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { logger } = require('../lib/logger');

test('request errors log status and the route template without logging private request details', t => {
  const output = t.mock.method(console, 'error', () => {});
  logger.requestError(400, {
    method: 'POST',
    route: { path: '/attachments/:complaintId' },
    originalUrl: '/api/attachments/private-id?name=private-name',
    user: { id: 'private-user-id' },
    body: { details: 'private-details' }
  });
  const { ts, ...entry } = JSON.parse(output.mock.calls[0].arguments[0]);
  assert.ok(Number.isFinite(Date.parse(ts)));
  assert.deepEqual(entry, {
    level: 'error',
    msg: 'Request failed',
    status: 400,
    method: 'POST',
    route: '/attachments/:complaintId'
  });
});
