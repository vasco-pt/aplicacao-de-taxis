const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const createApp = require('../api/app');
const Driver = require('../api/models/Driver');
const Passenger = require('../api/models/Passenger');
const Admin = require('../api/models/Admin');
const Manager = require('../api/models/Manager');
const Ride = require('../api/models/Ride');
const Taxi = require('../api/models/Taxi');
const Invoice = require('../api/models/Invoice');
const Refuel = require('../api/models/Refuel');
const Turn = require('../api/models/Turn');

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

function mockModelFindOne(Model, result) {
  const originalFindOne = Model.findOne;

  Model.findOne = () => ({
    lean: async () => result,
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

function mockPassengerCreateAndFindById(createdPassenger, fetchedPassenger) {
  const originalCreate = Passenger.create;
  const originalFindById = Passenger.findById;

  Passenger.create = async () => createdPassenger;
  Passenger.findById = () => ({
    select() {
      return {
        lean: async () => fetchedPassenger
      };
    }
  });

  return () => {
    Passenger.create = originalCreate;
    Passenger.findById = originalFindById;
  };
}

function mockPassengerFind(result) {
  const originalFind = Passenger.find;

  Passenger.find = () => ({
    select() {
      return {
        lean: async () => result
      };
    }
  });

  return () => {
    Passenger.find = originalFind;
  };
}

function mockPassengerFindOne(result) {
  const restorePassengerFindOne = mockModelFindOne(Passenger, result);
  const restoreAdminFindOne = mockModelFindOne(Admin, null);

  return () => {
    restoreAdminFindOne();
    restorePassengerFindOne();
  };
}

function createChainableQuery(result, chainMethods = []) {
  const query = {};

  chainMethods.forEach((methodName) => {
    query[methodName] = () => query;
  });

  query.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  query.catch = (reject) => Promise.resolve(result).catch(reject);

  return query;
}

function mockProtectedResourceQueries() {
  const originalRideFind = Ride.find;
  const originalTaxiFind = Taxi.find;
  const originalInvoiceFind = Invoice.find;
  const originalRefuelFind = Refuel.find;
  const originalTurnFind = Turn.find;

  Ride.find = () => createChainableQuery([
    { _id: 'ride-1', status: 'pending' }
  ], ['populate', 'select', 'lean']);

  Taxi.find = () => createChainableQuery([
    { _id: 'taxi-1', matricula: 'AA-00-BB' }
  ], ['populate']);

  Invoice.find = () => ({
    populate(populateOptions) {
      return Promise.resolve([
        {
          _id: 'invoice-1',
          total: 12.5,
          ride: { _id: 'ride-1', driver: '507f1f77bcf86cd799439011' }
        }
      ]);
    }
  });

  Refuel.find = () => createChainableQuery([
    { _id: 'refuel-1', litros: 40 }
  ], ['populate']);

  Turn.find = () => createChainableQuery([
    { _id: 'turn-1', driver: '507f1f77bcf86cd799439011' }
  ], ['populate', 'select']);

  return () => {
    Ride.find = originalRideFind;
    Taxi.find = originalTaxiFind;
    Invoice.find = originalInvoiceFind;
    Refuel.find = originalRefuelFind;
    Turn.find = originalTurnFind;
  };
}

function mockRideFindAndCaptureFilter(result) {
  const originalRideFind = Ride.find;
  let capturedFilter;

  Ride.find = (filter) => {
    capturedFilter = filter;
    return createChainableQuery(result, ['populate', 'select']);
  };

  return {
    getFilter: () => capturedFilter,
    restore: () => {
      Ride.find = originalRideFind;
    }
  };
}

function mockTurnFindByIdForTaxiAvailability(turnResult) {
  const originalFindById = Turn.findById;

  Turn.findById = () => ({
    select() {
      return Promise.resolve(turnResult);
    }
  });

  return () => {
    Turn.findById = originalFindById;
  };
}

function mockTurnFindForTaxiAvailability(turnsResult) {
  const originalFind = Turn.find;

  Turn.find = () => ({
    select() {
      return Promise.resolve(turnsResult);
    }
  });

  return () => {
    Turn.find = originalFind;
  };
}

function mockTaxiFindForAvailability(taxisResult) {
  const originalFind = Taxi.find;

  Taxi.find = () => Promise.resolve(taxisResult);

  return () => {
    Taxi.find = originalFind;
  };
}

test('POST /drivers funciona sem token para criar motorista', async () => {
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
      assert.equal(body.nif, '123456789');
    });
  } finally {
    restoreCreateAndFind();
    restoreReadyState();
  }
});

test('POST /passengers exige token para criar passageiro', async () => {
  const restoreReadyState = setDatabaseConnected(1);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/passengers`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nome: 'Passageiro Novo',
          nif: '123456780',
          genero: 'masculino',
          email: 'passageiro@example.com',
          password: 'abc123'
        })
      });

      const body = await response.json();

      assert.equal(response.status, 401);
      assert.deepEqual(body, { message: 'Autenticacao obrigatoria.' });
    });
  } finally {
    restoreReadyState();
  }
});

test('GET /passengers exige token', async () => {
  const restoreReadyState = setDatabaseConnected(1);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/passengers`);
      const body = await response.json();

      assert.equal(response.status, 401);
      assert.deepEqual(body, { message: 'Autenticacao obrigatoria.' });
    });
  } finally {
    restoreReadyState();
  }
});

test('GET /drivers exige token e funciona com token valido', async () => {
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
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439011',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const unauthorizedResponse = await fetch(`${baseUrl}/drivers`);
      const unauthorizedBody = await unauthorizedResponse.json();

      assert.equal(unauthorizedResponse.status, 401);
      assert.deepEqual(unauthorizedBody, { message: 'Autenticacao obrigatoria.' });

      const loginResponse = await fetch(`${baseUrl}/auth/login`, {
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

      const authorizedResponse = await fetch(`${baseUrl}/drivers`, {
        headers: {
          authorization: `Bearer ${loginBody.token}`
        }
      });
      const authorizedBody = await authorizedResponse.json();

      assert.equal(loginResponse.status, 200);
      assert.equal(authorizedResponse.status, 200);
      assert.equal(Array.isArray(authorizedBody), true);
      assert.equal(authorizedBody[0].nif, '123456789');
    });
  } finally {
    restoreFindOne();
    restoreFind();
    restoreReadyState();
  }
});

test('POST /auth/login e rota protegida /api/auth/me funcionam com token', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439011',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const loginResponse = await fetch(`${baseUrl}/auth/login`, {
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

      assert.equal(loginResponse.status, 200);
      assert.equal(typeof loginBody.token, 'string');
      assert.equal(meResponse.status, 200);
      assert.equal(meBody.user.nif, '123456789');
      assert.equal(meBody.user.type, 'driver');
    });
  } finally {
    restoreFindOne();
    restoreReadyState();
  }
});

test('rotas protegidas /rides, /taxis, /invoices, /refuels e /turns funcionam com token valido', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439011',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreProtectedQueries = mockProtectedResourceQueries();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const loginResponse = await fetch(`${baseUrl}/auth/login`, {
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
      const headers = {
        authorization: `Bearer ${loginBody.token}`
      };

      const ridesResponse = await fetch(`${baseUrl}/rides`, { headers });
      const ridesBody = await ridesResponse.json();

      const taxisResponse = await fetch(`${baseUrl}/taxis`, { headers });
      const taxisBody = await taxisResponse.json();

      const invoicesResponse = await fetch(`${baseUrl}/invoices`, { headers });
      const invoicesBody = await invoicesResponse.json();

      const refuelsResponse = await fetch(`${baseUrl}/refuels`, { headers });
      const refuelsBody = await refuelsResponse.json();

      const turnsResponse = await fetch(`${baseUrl}/turns`, { headers });
      const turnsBody = await turnsResponse.json();

      assert.equal(loginResponse.status, 200);

      assert.equal(ridesResponse.status, 200);
      assert.equal(Array.isArray(ridesBody), true);
      assert.equal(ridesBody[0]._id, 'ride-1');

      assert.equal(taxisResponse.status, 200);
      assert.equal(Array.isArray(taxisBody), true);
      assert.equal(taxisBody[0]._id, 'taxi-1');

      assert.equal(invoicesResponse.status, 200);
      assert.equal(invoicesBody.success, true);
      assert.equal(Array.isArray(invoicesBody.data), true);
      assert.equal(invoicesBody.data[0]._id, 'invoice-1');

      assert.equal(refuelsResponse.status, 200);
      assert.equal(refuelsBody.success, true);
      assert.equal(Array.isArray(refuelsBody.data), true);
      assert.equal(refuelsBody.data[0]._id, 'refuel-1');

      assert.equal(turnsResponse.status, 200);
      assert.equal(turnsBody.success, true);
      assert.equal(Array.isArray(turnsBody.data), true);
      assert.equal(turnsBody.data[0]._id, 'turn-1');
    });
  } finally {
    restoreProtectedQueries();
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-09 FLOW.01] GET /rides de motorista inclui pedidos pendentes sem motorista', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439011',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const rideFindMock = mockRideFindAndCaptureFilter([
    { _id: 'ride-pending', status: 'pending', driver: null, acceptedBy: null }
  ]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const loginResponse = await fetch(`${baseUrl}/auth/login`, {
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
      const response = await fetch(`${baseUrl}/rides`, {
        headers: {
          authorization: `Bearer ${loginBody.token}`
        }
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body[0]._id, 'ride-pending');
      assert.deepEqual(rideFindMock.getFilter(), {
        $or: [
          { driver: '507f1f77bcf86cd799439011' },
        {
          status: 'pending',
          driver: null,
          acceptedBy: null
        },
        {
          passenger: '507f1f77bcf86cd799439011'
        }
      ]
    });
    });
  } finally {
    rideFindMock.restore();
    restoreFindOne();
    restoreReadyState();
  }
});

test('GET /api/taxis/available/turn/:turnId devolve veiculos disponiveis para o turno selecionado', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindById = mockTurnFindByIdForTaxiAvailability({
    _id: '507f1f77bcf86cd799439014',
    taxi: '507f1f77bcf86cd799439013',
    dataInicio: new Date('2026-03-31T09:00:00.000Z'),
    dataFim: new Date('2026-03-31T17:00:00.000Z')
  });
  const restoreTurnFind = mockTurnFindForTaxiAvailability([
    { taxi: '507f1f77bcf86cd799439099' }
  ]);
  const restoreTaxiFind = mockTaxiFindForAvailability([
    { _id: '507f1f77bcf86cd799439013', matricula: 'AA-00-BB' },
    { _id: '507f1f77bcf86cd799439100', matricula: '11-CC-22' }
  ]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const loginResponse = await fetch(`${baseUrl}/auth/login`, {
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

      const response = await fetch(`${baseUrl}/api/taxis/available/turn/507f1f77bcf86cd799439014`, {
        headers: {
          authorization: `Bearer ${loginBody.token}`
        }
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(Array.isArray(body.data), true);
      assert.equal(body.data.length, 2);
      assert.equal(body.data[0].matricula, 'AA-00-BB');
    });
  } finally {
    restoreTaxiFind();
    restoreTurnFind();
    restoreTurnFindById();
    restoreFindOne();
    restoreReadyState();
  }
});

test('GET /api/invoices/me devolve apenas o historico de faturas do passageiro autenticado', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreDriverFindOne = mockDriverFindOne(null);
  const restorePassengerFindOne = mockPassengerFindOne({
    _id: '507f1f77bcf86cd799439021',
    nif: '223456789',
    nome: 'Cliente Teste',
    email: 'cliente@example.com',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const originalInvoiceFind = Invoice.find;
  const originalRideFind = Ride.find;

  Ride.find = (filter) => {
    assert.deepEqual(filter, { passenger: '507f1f77bcf86cd799439021' });
    return {
      select() {
        return {
          lean: async () => [{ _id: 'ride-passenger' }]
        };
      }
    };
  };

  Invoice.find = (filter) => {
    assert.deepEqual(filter, { ride: { $in: ['ride-passenger'] } });
    return {
    populate() {
      return Promise.resolve([
        {
          _id: 'invoice-passenger',
          numero_fatura: 'FT-2026-0007',
          valor: 14.2,
          ride: {
            _id: 'ride-passenger',
            passenger: [{ _id: '507f1f77bcf86cd799439021', nome: 'Cliente Teste' }]
          }
        }
      ]);
    }
  };
  };

  try {
    await withServer(createApp(), async (baseUrl) => {
      const loginResponse = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          nif: '223456789',
          password: 'abc123'
        })
      });
      const loginBody = await loginResponse.json();

      const invoicesResponse = await fetch(`${baseUrl}/api/invoices/me`, {
        headers: {
          authorization: `Bearer ${loginBody.token}`
        }
      });
      const invoicesBody = await invoicesResponse.json();

      assert.equal(loginResponse.status, 200);
      assert.equal(loginBody.type, 'passenger');
      assert.equal(loginBody.user.role, 'passenger');
      assert.equal(invoicesResponse.status, 200);
      assert.equal(invoicesBody.success, true);
      assert.equal(Array.isArray(invoicesBody.data), true);
      assert.equal(invoicesBody.data.length, 1);
      assert.equal(invoicesBody.data[0]._id, 'invoice-passenger');
      assert.equal(invoicesBody.data[0].numero_fatura, 'FT-2026-0007');
    });
  } finally {
    Ride.find = originalRideFind;
    Invoice.find = originalInvoiceFind;
    restorePassengerFindOne();
    restoreDriverFindOne();
    restoreReadyState();
  }
});

