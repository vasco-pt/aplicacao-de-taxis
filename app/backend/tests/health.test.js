const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const healthRoutes = require('../api/routes/health');

test('GET /api/health deve devolver estado operacional', async () => {
  const app = express();
  app.use('/api/health', healthRoutes);

  const server = app.listen(0);

  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.database, 'disconnected');
    assert.equal(body.db_name, null);
    assert.equal(typeof body.hostname, 'string');
    assert.ok(body.hostname.length > 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
