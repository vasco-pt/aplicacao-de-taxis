const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const healthRoutes = require('../api/routes/health');
const ridesRoutes = require('../api/routes/rides');

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/health', healthRoutes);
  app.use('/rides', ridesRoutes);
  return app;
}

function authHeaders() {
  const token = jwt.sign(
    { id: '507f1f77bcf86cd799439011', type: 'driver', role: 'admin' },
    process.env.JWT_SECRET || process.env.AUTH_SECRET || 'dev-secret-change-me'
  );

  return {
    'content-type': 'application/json',
    authorization: `Bearer ${token}`
  };
}

async function withServer(app, run) {
  const server = app.listen(0);

  try {
    const port = server.address().port;
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('TEST.03 - GET /api/health devolve resposta JSON valida', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(body.status, 'ok');
    assert.equal(body.database, 'disconnected');
    assert.equal(typeof body.hostname, 'string');
    assert.ok(body.hostname.length > 0);
  });
});

test('TEST.03 - POST /rides rejeita resposta invalida quando n_pessoas > 4', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/rides`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        passenger: [
          '507f1f77bcf86cd799439011',
          '507f1f77bcf86cd799439012',
          '507f1f77bcf86cd799439013',
          '507f1f77bcf86cd799439014',
          '507f1f77bcf86cd799439015'
        ],
        origin: {
          rua: 'Aeroporto',
          lote: '1',
          cidade: 'Lisboa',
          latitude: 38.7742,
          longitude: -9.1342
        },
        destination: {
          rua: 'Campo Grande',
          lote: '2',
          cidade: 'Lisboa',
          latitude: 38.7601,
          longitude: -9.1579
        },
        horarioInicio: '2026-03-27T10:00:00.000Z',
        horarioFim: '2026-03-27T10:30:00.000Z',
        n_pessoas: 5,
        km: 7.2
      })
    });

    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.message, 'Os dados enviados sao invalidos.');
    assert.ok(Array.isArray(body.errors));
    assert.match(body.errors[0], /4 passageiros/i);
  });
});

test('TEST.03 - POST /rides rejeita horarioInicio posterior a horarioFim', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/rides`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        passenger: [
          '507f1f77bcf86cd799439011',
          '507f1f77bcf86cd799439012'
        ],
        origin: {
          rua: 'Aeroporto',
          lote: '1',
          cidade: 'Lisboa',
          latitude: 38.7742,
          longitude: -9.1342
        },
        destination: {
          rua: 'Campo Grande',
          lote: '2',
          cidade: 'Lisboa',
          latitude: 38.7601,
          longitude: -9.1579
        },
        horarioInicio: '2026-03-27T11:00:00.000Z',
        horarioFim: '2026-03-27T10:30:00.000Z',
        n_pessoas: 2,
        km: 7.2
      })
    });

    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.message, 'Os dados enviados sao invalidos.');
    assert.ok(Array.isArray(body.errors));
    assert.match(body.errors[0], /horario de inicio tem de ser anterior ao horario de fim/i);
  });
});
