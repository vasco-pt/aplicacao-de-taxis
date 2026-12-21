const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

const driversRoutes = require('../api/routes/drivers');
const Driver = require('../api/models/Driver');

const AUTH_SECRET = process.env.JWT_SECRET || process.env.AUTH_SECRET || 'dev-secret-change-me';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/drivers', driversRoutes);
  return app;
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

function setDatabaseConnected(value) {
  const originalReadyState = mongoose.connection.readyState;

  Object.defineProperty(mongoose.connection, 'readyState', {
    configurable: true,
    value
  });

  return () => {
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: originalReadyState
    });
  };
}

function mockDriverFind(result) {
  const originalFind = Driver.find;

  Driver.find = () => ({
    select() {
      return {
        lean: async () => result
      };
    }
  });

  return () => {
    Driver.find = originalFind;
  };
}

function mockDriverCreateAndFindById(createdDriver, fetchedDriver) {
  const originalCreate = Driver.create;
  const originalFindById = Driver.findById;

  Driver.create = async () => createdDriver;
  Driver.findById = () => ({
    select() {
      return {
        lean: async () => fetchedDriver
      };
    }
  });

  return () => {
    Driver.create = originalCreate;
    Driver.findById = originalFindById;
  };
}

test('TEST.03 - GET /drivers devolve lista de motoristas', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFind = mockDriverFind([
    {
      _id: '507f1f77bcf86cd799439011',
      nome: 'Motorista Teste',
      nif: '123456789',
      genero: 'masculino',
      anoNascimento: 1990,
      morada: {
        rua: 'Rua A',
        lote: '1',
        codigoPostal: '4000-001',
        cidade: 'Porto',
        longitude: -8.61,
        latitude: 41.15
      },
      numeroCartaConducao: 'PT12345678'
    }
  ]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = jwt.sign(
        { id: '507f1f77bcf86cd799439011', nif: '123456789', type: 'driver' },
        AUTH_SECRET,
        { expiresIn: '24h' }
      );
      const response = await fetch(`${baseUrl}/drivers`, {
        headers: {
          authorization: `Bearer ${token}`
        }
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(Array.isArray(body), true);
      assert.equal(body.length, 1);
      assert.equal(body[0].nif, '123456789');
    });
  } finally {
    restoreFind();
    restoreReadyState();
  }
});

test('TEST.03 - POST /drivers cria motorista e omite passwordHash na resposta', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreCreateAndFind = mockDriverCreateAndFindById(
    { _id: '507f1f77bcf86cd799439011' },
    {
      _id: '507f1f77bcf86cd799439011',
      nome: 'Motorista Novo',
      nif: '123456789',
      genero: 'masculino',
      anoNascimento: 1990,
      morada: {
        rua: 'Rua B',
        lote: '2',
        codigoPostal: '1000-001',
        cidade: 'Lisboa',
        longitude: -9.14,
        latitude: 38.72
      },
      numeroCartaConducao: 'PT12345678'
    }
  );

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/drivers`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nome: 'Motorista Novo',
          nif: '123456789',
          genero: 'masculino',
          anoNascimento: 1990,
          morada: {
            rua: 'Rua B',
            lote: '2',
            codigoPostal: '1000-001',
            cidade: 'Lisboa',
            longitude: -9.14,
            latitude: 38.72
          },
          numeroCartaConducao: 'PT12345678',
          password: 'abc123'
        })
      });

      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.nome, 'Motorista Novo');
      assert.equal(body.nif, '123456789');
      assert.equal(body.passwordHash, undefined);
    });
  } finally {
    restoreCreateAndFind();
    restoreReadyState();
  }
});

test('TEST.03 - POST /drivers aceita NIF com 9 digitos sem validar digito de controlo', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreCreateAndFind = mockDriverCreateAndFindById(
    { _id: '507f1f77bcf86cd799439021' },
    {
      _id: '507f1f77bcf86cd799439021',
      nome: 'Motorista NIF Livre',
      nif: '123456780',
      genero: 'masculino',
      anoNascimento: 1991,
      morada: {
        rua: 'Rua C',
        lote: '3',
        codigoPostal: '4700-001',
        cidade: 'Braga',
        longitude: -8.42,
        latitude: 41.55
      },
      numeroCartaConducao: 'PT87654321'
    }
  );

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/drivers`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nome: 'Motorista NIF Livre',
          nif: '123456780',
          genero: 'masculino',
          anoNascimento: 1991,
          morada: {
            rua: 'Rua C',
            lote: '3',
            codigoPostal: '4700-001',
            cidade: 'Braga',
            longitude: -8.42,
            latitude: 41.55
          },
          numeroCartaConducao: 'PT87654321',
          password: 'abc123'
        })
      });

      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.nif, '123456780');
    });
  } finally {
    restoreCreateAndFind();
    restoreReadyState();
  }
});
