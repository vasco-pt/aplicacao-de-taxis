const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const authMiddleware = require('../api/middlewares/auth');

const AUTH_SECRET =
  process.env.JWT_SECRET ||
  process.env.AUTH_SECRET ||
  'dev-secret-change-me';

function buildApp() {
  const app = express();

  app.get('/protected', authMiddleware, (req, res) => {
    res.status(200).json({
      message: 'Authorized',
      user: req.user
    });
  });

  return app;
}

test('rota protegida rejeita pedidos sem token', async () => {
  const app = buildApp();
  const server = app.listen(0);
  const port = server.address().port;

  try {
    const response = await fetch(`http://127.0.0.1:${port}/protected`);
    const body = await response.json();

    assert.equal(response.status, 401);
    assert.deepEqual(body, { message: 'Autenticacao obrigatoria.' });
  } finally {
    server.close();
  }
});

test('rota protegida rejeita token invalido', async () => {
  const app = buildApp();
  const server = app.listen(0);
  const port = server.address().port;

  try {
    const response = await fetch(`http://127.0.0.1:${port}/protected`, {
      headers: {
        authorization: 'Bearer token-invalido'
      }
    });
    const body = await response.json();

    assert.equal(response.status, 401);
    assert.deepEqual(body, { message: 'Sessao invalida ou expirada.' });
  } finally {
    server.close();
  }
});

test('rota protegida aceita token valido', async () => {
  const app = buildApp();
  const server = app.listen(0);
  const port = server.address().port;

  const token = jwt.sign(
    { id: '123', nif: '123456789', type: 'driver' },
    AUTH_SECRET,
    { expiresIn: '24h' }
  );

  try {
    const response = await fetch(`http://127.0.0.1:${port}/protected`, {
      headers: {
        authorization: `Bearer ${token}`
      }
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.message, 'Authorized');
    assert.equal(body.user.id, '123');
    assert.equal(body.user.nif, '123456789');
    assert.equal(body.user.type, 'driver');
  } finally {
    server.close();
  }
});

test('rota protegida em producao rejeita token quando a base de dados esta indisponivel', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousJwtSecret = process.env.JWT_SECRET;
  const originalReadyState = mongoose.connection.readyState;

  process.env.NODE_ENV = 'production';
  process.env.JWT_SECRET = 'production-secret-for-auth-middleware-test';
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    value: 0
  });

  const app = buildApp();
  const server = app.listen(0);
  const port = server.address().port;
  const token = jwt.sign(
    { id: '123', nif: '123456789', type: 'driver' },
    process.env.JWT_SECRET,
    { expiresIn: '24h' }
  );

  try {
    const response = await fetch(`http://127.0.0.1:${port}/protected`, {
      headers: {
        authorization: `Bearer ${token}`
      }
    });
    const body = await response.json();

    assert.equal(response.status, 503);
    assert.deepEqual(body, { message: 'Servico temporariamente indisponivel. Tente novamente.' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: originalReadyState
    });

    if (previousNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = previousNodeEnv;
    }

    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }
  }
});

