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

function mockRideCreateAndFindById(createdRide, fetchedRide) {
  const originalCreate = Ride.create;
  const originalFindById = Ride.findById;

  Ride.create = async (payload) => ({
    _id: createdRide._id,
    ...payload
  });

  Ride.findById = (id) => {
    assert.equal(id, createdRide._id);

    return {
      populate() {
        return this;
      },
      select() {
        return fetchedRide;
      }
    };
  };

  return () => {
    Ride.create = originalCreate;
    Ride.findById = originalFindById;
  };
}

function mockTurnFindById(result) {
  const originalFindById = Turn.findById;

  Turn.findById = () => ({
    select() {
      return Promise.resolve(result);
    }
  });

  return () => {
    Turn.findById = originalFindById;
  };
}

async function loginAndGetToken(baseUrl) {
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

  return body.token;
}

function buildValidPayload(overrides = {}) {
  return {
    passenger: ['507f1f77bcf86cd799439011'],
    driver: '507f1f77bcf86cd799439012',
    taxi: '507f1f77bcf86cd799439013',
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
    horarioInicio: '2026-03-31T10:00:00.000Z',
    horarioFim: '2026-03-31T10:30:00.000Z',
    n_pessoas: 1,
    km: 7.2,
    ...overrides
  };
}

test('AV1.13 - POST /api/rides cria ride valida', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideMocks = mockRideCreateAndFindById(
    { _id: '507f1f77bcf86cd799439055' },
    {
      _id: '507f1f77bcf86cd799439055',
      passenger: [{ _id: '507f1f77bcf86cd799439011', nome: 'Passageiro Teste' }],
      driver: {
        _id: '507f1f77bcf86cd799439012',
        nome: 'Motorista Ride',
        nif: '123456789'
      },
      taxi: {
        _id: '507f1f77bcf86cd799439013',
        matricula: 'AA-00-BB'
      },
      origin: 'Aeroporto',
      destination: 'Campo Grande',
      horarioInicio: '2026-03-31T10:00:00.000Z',
      horarioFim: '2026-03-31T10:30:00.000Z',
      n_pessoas: 1,
      preco: 12,
      km: 7.2,
      status: 'pending'
    }
  );

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload())
      });

      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.origin, 'Aeroporto');
      assert.equal(body.destination, 'Campo Grande');
      assert.equal(body.n_pessoas, 1);
      assert.equal(body.preco, 12);
      assert.equal(body.km, 7.2);
      assert.equal(body.status, 'pending');
      assert.equal(body.driver.passwordHash, undefined);
    });
  } finally {
    restoreRideMocks();
    restoreFindOne();
    restoreReadyState();
  }
});

test('AV1.13 - POST /api/rides rejeita numero de passageiros fora de 1..4', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          passenger: [
            '507f1f77bcf86cd799439011',
            '507f1f77bcf86cd799439012',
            '507f1f77bcf86cd799439013',
            '507f1f77bcf86cd799439014',
            '507f1f77bcf86cd799439015'
          ],
          n_pessoas: 5
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Os dados enviados sao invalidos.');
      assert.ok(Array.isArray(body.errors));
      assert.match(body.errors[0], /4 passageiros/i);
    });
  } finally {
    restoreFindOne();
    restoreReadyState();
  }
});

test('AV1.13 - POST /api/rides rejeita datas invalidas', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          horarioInicio: '2026-03-31T11:00:00.000Z',
          horarioFim: '2026-03-31T10:30:00.000Z'
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Os dados enviados sao invalidos.');
      assert.ok(Array.isArray(body.errors));
      assert.match(body.errors[0], /horario de inicio tem de ser anterior ao horario de fim/i);
    });
  } finally {
    restoreFindOne();
    restoreReadyState();
  }
});

test('AV1.13 - POST /api/rides rejeita valores negativos', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          km: -1
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Os dados enviados sao invalidos.');
      assert.ok(Array.isArray(body.errors));
      assert.ok(body.errors.some((message) => /maior do que 0/i.test(message)));
    });
  } finally {
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-03 RIDE.14] POST /api/rides aceita preco manual enviado pela consola', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  let capturedPayload;
  const originalCreate = Ride.create;
  const originalFindById = Ride.findById;

  Ride.create = async (payload) => {
    capturedPayload = { ...payload };
    return { _id: '507f1f77bcf86cd799439055' };
  };

  Ride.findById = () => ({
    populate() { return this; },
    select() {
      return {
        _id: '507f1f77bcf86cd799439055',
        passenger: [{ _id: '507f1f77bcf86cd799439011' }],
        origin: 'Aeroporto',
        destination: 'Campo Grande',
        km: 7.2,
        preco: 12,
        n_pessoas: 1,
        status: 'pending'
      };
    }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({ preco: 42.5 }))
      });

      assert.equal(response.status, 201);
      assert.equal(capturedPayload.preco, 42.5);
    });
  } finally {
    Ride.create = originalCreate;
    Ride.findById = originalFindById;
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-08 RIDE.13] POST /api/rides calcula preco correto para multiplos passageiros', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  let capturedPayload;
  const originalCreate = Ride.create;
  const originalFindById = Ride.findById;

  Ride.create = async (payload) => {
    capturedPayload = { ...payload };
    return { _id: '507f1f77bcf86cd799439055' };
  };

  Ride.findById = () => ({
    populate() { return this; },
    select() {
      return {
        _id: '507f1f77bcf86cd799439055',
        passenger: [
          { _id: '507f1f77bcf86cd799439011' },
          { _id: '507f1f77bcf86cd799439012' }
        ],
        origin: 'Aeroporto',
        destination: 'Campo Grande',
        km: 10,
        preco: 17,
        n_pessoas: 2,
        status: 'pending'
      };
    }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          passenger: ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012'],
          n_pessoas: 2,
          km: 10
        }))
      });

      assert.equal(response.status, 201);
      assert.equal(capturedPayload.preco, 17); // 3 + 10*1.25 + 1*1.5 = 17
      assert.equal(capturedPayload.n_pessoas, 2);
    });
  } finally {
    Ride.create = originalCreate;
    Ride.findById = originalFindById;
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-08 RIDE.11] POST /api/rides associa turno selecionado e herda motorista e taxi', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindById = mockTurnFindById({
    _id: '507f1f77bcf86cd799439014',
    driver: { toString: () => '507f1f77bcf86cd799439012' },
    taxi: { toString: () => '507f1f77bcf86cd799439013' },
    dataInicio: new Date('2026-03-31T09:00:00.000Z'),
    dataFim: new Date('2026-03-31T17:00:00.000Z')
  });

  let capturedPayload;
  const originalCreate = Ride.create;
  const originalFindById = Ride.findById;

  Ride.create = async (payload) => {
    capturedPayload = { ...payload };
    return { _id: '507f1f77bcf86cd799439055' };
  };

  Ride.findById = () => ({
    populate() { return this; },
    select() {
      return {
        _id: '507f1f77bcf86cd799439055',
        turn: '507f1f77bcf86cd799439014',
        driver: { _id: '507f1f77bcf86cd799439012' },
        taxi: { _id: '507f1f77bcf86cd799439013' },
        passenger: [{ _id: '507f1f77bcf86cd799439011' }],
        origin: 'Aeroporto',
        destination: 'Campo Grande',
        status: 'pending'
      };
    }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          turn: '507f1f77bcf86cd799439014',
          driver: undefined,
          taxi: undefined
        }))
      });

      assert.equal(response.status, 201);
      assert.equal(capturedPayload.turn, '507f1f77bcf86cd799439014');
      assert.equal(capturedPayload.driver.toString(), '507f1f77bcf86cd799439012');
      assert.equal(capturedPayload.taxi.toString(), '507f1f77bcf86cd799439013');
    });
  } finally {
    Ride.create = originalCreate;
    Ride.findById = originalFindById;
    restoreTurnFindById();
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-08 RIDE.11] POST /api/rides rejeita motorista diferente do turno selecionado', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindById = mockTurnFindById({
    _id: '507f1f77bcf86cd799439014',
    driver: { toString: () => '507f1f77bcf86cd799439012' },
    taxi: { toString: () => '507f1f77bcf86cd799439013' },
    dataInicio: new Date('2026-03-31T09:00:00.000Z'),
    dataFim: new Date('2026-03-31T17:00:00.000Z')
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          turn: '507f1f77bcf86cd799439014',
          driver: '507f1f77bcf86cd799439099'
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.match(body.message, /motorista.*turno/i);
    });
  } finally {
    restoreTurnFindById();
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-08 RIDE.11] POST /api/rides rejeita horario fora do turno selecionado', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindById = mockTurnFindById({
    _id: '507f1f77bcf86cd799439014',
    driver: { toString: () => '507f1f77bcf86cd799439012' },
    taxi: { toString: () => '507f1f77bcf86cd799439013' },
    dataInicio: new Date('2026-03-31T09:00:00.000Z'),
    dataFim: new Date('2026-03-31T17:00:00.000Z')
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          turn: '507f1f77bcf86cd799439014',
          horarioInicio: '2026-03-31T18:00:00.000Z',
          horarioFim: '2026-03-31T18:30:00.000Z'
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.match(body.message, /dentro do periodo do turno/i);
    });
  } finally {
    restoreTurnFindById();
    restoreFindOne();
    restoreReadyState();
  }
});
