const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

const authRoutes = require('../api/routes/auth');
const authMiddleware = require('../api/middlewares/auth');
const Driver = require('../api/models/Driver');
const Passenger = require('../api/models/Passenger');
const Admin = require('../api/models/Admin');
const Manager = require('../api/models/Manager');

const AUTH_SECRET = process.env.JWT_SECRET || process.env.AUTH_SECRET || 'dev-secret-change-me';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.get('/protected/me', authMiddleware, (req, res) => {
    res.status(200).json({
      message: 'Authorized',
      user: req.user
    });
  });
  return app;
}

async function withServer(app, run) {
  const server = app.listen(0);
  const restoreAdminFindOne = mockAdminFindOne(null);
  const restoreManagerFindOne = mockManagerFindOne(null);

  try {
    const port = server.address().port;
    await run(`http://127.0.0.1:${port}`);
  } finally {
    restoreManagerFindOne();
    restoreAdminFindOne();
    await new Promise((resolve) => server.close(resolve));
  }
}

function mockModelFindOne(Model, result) {
  const originalFindOne = Model.findOne;

  Model.findOne = () => ({
    select() {
      return {
        lean: async () => result
      };
    }
  });

  return () => {
    Model.findOne = originalFindOne;
  };
}

function mockDriverFindOne(result) {
  const restoreDriverFindOne = mockModelFindOne(Driver, result);
  const restorePassengerFindOne = mockModelFindOne(Passenger, null);
  const restoreAdminFindOne = mockModelFindOne(Admin, null);
  const restoreManagerFindOne = mockModelFindOne(Manager, null);

  return () => {
    restoreManagerFindOne();
    restoreAdminFindOne();
    restorePassengerFindOne();
    restoreDriverFindOne();
  };
}

function mockPassengerFindOne(result) {
  return mockModelFindOne(Passenger, result);
}

function mockAdminFindOne(result) {
  return mockModelFindOne(Admin, result);
}

function mockManagerFindOne(result) {
  return mockModelFindOne(Manager, result);
}

test('TEST.04 - POST /api/auth/login faz login com credenciais validas', async () => {
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439011',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  const originalReadyState = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    value: 1
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nif: '123456789',
          password: 'abc123'
        })
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.message, 'Login successful');
      assert.equal(typeof body.token, 'string');
      const decodedToken = jwt.verify(body.token, AUTH_SECRET);
      assert.equal(decodedToken.nif, '123456789');
      assert.equal(decodedToken.id, '507f1f77bcf86cd799439011');
      assert.equal(decodedToken.type, 'driver');
      assert.equal(decodedToken.role, 'driver');
      assert.equal(body.driver.nif, '123456789');
      assert.equal(body.driver.nome, 'Motorista Teste');
      assert.equal(body.user.role, 'driver');
      assert.equal(body.driver.passwordHash, undefined);
    });
  } finally {
    restoreFindOne();
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: originalReadyState
    });
  }
});

test('TEST.04 - POST /api/auth/login aceita passageiro e devolve token de cliente', async () => {
  const restoreDriverFindOne = mockDriverFindOne(null);
  const restorePassengerFindOne = mockPassengerFindOne({
    _id: '507f1f77bcf86cd799439021',
    nif: '223456789',
    nome: 'Cliente Teste',
    email: 'cliente@example.com',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  const originalReadyState = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    value: 1
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nif: '223456789',
          password: 'abc123'
        })
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.message, 'Login successful');
      assert.equal(typeof body.token, 'string');
      const decodedToken = jwt.verify(body.token, AUTH_SECRET);
      assert.equal(decodedToken.nif, '223456789');
      assert.equal(decodedToken.id, '507f1f77bcf86cd799439021');
      assert.equal(decodedToken.type, 'passenger');
      assert.equal(decodedToken.role, 'passenger');
      assert.equal(body.user.nif, '223456789');
      assert.equal(body.user.nome, 'Cliente Teste');
      assert.equal(body.user.role, 'passenger');
      assert.equal(body.passenger.email, 'cliente@example.com');
      assert.equal(body.driver, undefined);
    });
  } finally {
    restorePassengerFindOne();
    restoreDriverFindOne();
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: originalReadyState
    });
  }
});

test('TEST.04 - POST /api/auth/login rejeita credenciais invalidas', async () => {
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439011',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  const originalReadyState = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    value: 1
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nif: '123456789',
          password: 'senha-errada'
        })
      });

      const body = await response.json();

      assert.equal(response.status, 401);
      assert.deepEqual(body, { message: 'Credenciais invalidas.' });
    });
  } finally {
    restoreFindOne();
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: originalReadyState
    });
  }
});

test('TEST.04 - rota protegida rejeita pedidos sem token', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/protected/me`);
    const body = await response.json();

    assert.equal(response.status, 401);
    assert.deepEqual(body, { message: 'Autenticacao obrigatoria.' });
  });
});

test('TEST.04 - rota protegida rejeita token invalido', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/protected/me`, {
      headers: {
        authorization: 'Bearer token-invalido'
      }
    });

    const body = await response.json();

    assert.equal(response.status, 401);
    assert.deepEqual(body, { message: 'Sessao invalida ou expirada.' });
  });
});

test('TEST.04 - rota protegida aceita token valido obtido no login', async () => {
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439011',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  const originalReadyState = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    value: 1
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nif: '123456789',
          password: 'abc123'
        })
      });

      const loginBody = await loginResponse.json();

      const protectedResponse = await fetch(`${baseUrl}/protected/me`, {
        headers: {
          authorization: `Bearer ${loginBody.token}`
        }
      });

      const protectedBody = await protectedResponse.json();

      assert.equal(protectedResponse.status, 200);
      assert.equal(protectedBody.message, 'Authorized');
      assert.equal(protectedBody.user.nif, '123456789');
      assert.equal(protectedBody.user.id, '507f1f77bcf86cd799439011');
    });
  } finally {
    restoreFindOne();
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: originalReadyState
    });
  }
});

test('TEST.04 - GET /api/auth/me aceita token valido obtido no login', async () => {
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439011',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  const originalReadyState = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    value: 1
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nif: '123456789',
          password: 'abc123'
        })
      });

      const loginBody = await loginResponse.json();

      const meResponse = await fetch(`${baseUrl}/api/auth/me`, {
        headers: {
          authorization: `Bearer ${loginBody.token}`
        }
      });

      const meBody = await meResponse.json();

      assert.equal(meResponse.status, 200);
      assert.equal(meBody.message, 'Authorized');
      assert.equal(meBody.user.nif, '123456789');
      assert.equal(meBody.user.id, '507f1f77bcf86cd799439011');
      assert.equal(meBody.user.type, 'driver');
      assert.equal(meBody.user.role, 'driver');
    });
  } finally {
    restoreFindOne();
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: originalReadyState
    });
  }
});

test('TEST.04 - token Bearer permite aceder a rota segura e identifica o motorista autenticado', async () => {
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439011',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  const originalReadyState = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    value: 1
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nif: '123456789',
          password: 'abc123'
        })
      });

      const loginBody = await loginResponse.json();
      const secureResponse = await fetch(`${baseUrl}/protected/me`, {
        headers: {
          authorization: `Bearer ${loginBody.token}`
        }
      });

      const secureBody = await secureResponse.json();

      assert.equal(loginResponse.status, 200);
      assert.equal(secureResponse.status, 200);
      assert.equal(secureBody.message, 'Authorized');
      assert.deepEqual(secureBody.user, {
        id: '507f1f77bcf86cd799439011',
        nif: '123456789',
        type: 'driver',
        role: 'driver',
        roles: ['driver'],
        iat: secureBody.user.iat,
        exp: secureBody.user.exp
      });
      assert.equal(typeof secureBody.user.iat, 'number');
      assert.equal(typeof secureBody.user.exp, 'number');
      assert.ok(secureBody.user.exp > secureBody.user.iat);
    });
  } finally {
    restoreFindOne();
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: originalReadyState
    });
  }
});

