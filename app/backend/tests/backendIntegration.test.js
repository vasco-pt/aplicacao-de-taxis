 const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

const createApp = require('../api/app');
const { getAuthSecret } = require('../api/config/auth');
const Turn = require('../api/models/Turn');
const Ride = require('../api/models/Ride');

const DRIVER_ID = '507f1f77bcf86cd799439099';
const PASSENGER_ID = '507f1f77bcf86cd799439088';
const TAXI_ID = '507f1f77bcf86cd799439012';
const TURN_ID = '507f1f77bcf86cd799439077';
const RIDE_ID = '507f1f77bcf86cd799439055';

function setDatabaseConnected(value) {
  const originalReadyState = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', { configurable: true, value });

  return () => {
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: originalReadyState
    });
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

function authHeader(payload = {}) {
  const token = jwt.sign({
    id: DRIVER_ID,
    nif: '123456789',
    type: 'driver',
    role: 'driver',
    roles: ['driver'],
    ...payload
  }, getAuthSecret());

  return { authorization: `Bearer ${token}` };
}

function buildTurnPayload(overrides = {}) {
  return {
    driver: DRIVER_ID,
    taxi: TAXI_ID,
    dataInicio: '2026-04-11T09:00:00.000Z',
    dataFim: '2026-04-11T16:00:00.000Z',
    ...overrides
  };
}

function buildRidePayload(overrides = {}) {
  return {
    passenger: [PASSENGER_ID],
    turn: TURN_ID,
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
    horarioInicio: '2026-04-11T10:00:00.000Z',
    horarioFim: '2026-04-11T10:30:00.000Z',
    km: 7.2,
    ...overrides
  };
}

function mockTurnIntegration() {
  const originalFindOne = Turn.findOne;
  const originalCreate = Turn.create;
  const originalFindById = Turn.findById;
  const turnQueries = [];
  let storedTurn;

  Turn.findOne = async (query) => {
    turnQueries.push(query);
    return null;
  };

  Turn.create = async (payload) => {
    storedTurn = { _id: TURN_ID, ...payload };
    return storedTurn;
  };

  Turn.findById = (id) => {
    assert.equal(id, TURN_ID);

    return {
      populate() { return this; },
      select: async (fields) => {
        if (fields === 'driver taxi dataInicio dataFim') {
          return {
            _id: TURN_ID,
            driver: { toString: () => DRIVER_ID },
            taxi: { toString: () => TAXI_ID },
            dataInicio: new Date(storedTurn?.dataInicio || '2026-04-11T09:00:00.000Z'),
            dataFim: new Date(storedTurn?.dataFim || '2026-04-11T16:00:00.000Z')
          };
        }

        return {
          _id: TURN_ID,
          driver: { _id: DRIVER_ID, nome: 'Motorista Teste' },
          taxi: { _id: TAXI_ID, matricula: 'AA-00-BB' },
          dataInicio: storedTurn.dataInicio,
          dataFim: storedTurn.dataFim
        };
      }
    };
  };

  return () => {
    Turn.findById = originalFindById;
    Turn.create = originalCreate;
    Turn.findOne = originalFindOne;
    return { turnQueries, storedTurn };
  };
}

function mockRideIntegration() {
  const originalCreate = Ride.create;
  const originalFindById = Ride.findById;
  let storedRide;

  Ride.create = async (payload) => {
    storedRide = {
      _id: RIDE_ID,
      status: 'pending',
      ...payload
    };
    return storedRide;
  };

  Ride.findById = (id) => {
    assert.equal(id, RIDE_ID);

    return {
      populate() { return this; },
      select: async () => ({
        _id: RIDE_ID,
        passenger: storedRide.passenger.map((id) => ({ _id: id })),
        driver: { _id: DRIVER_ID, nome: 'Motorista Teste' },
        taxi: { _id: TAXI_ID, matricula: 'AA-00-BB' },
        turn: { _id: TURN_ID },
        origin: storedRide.origin,
        destination: storedRide.destination,
        n_pessoas: storedRide.n_pessoas,
        preco: storedRide.preco,
        km: storedRide.km,
        status: storedRide.status
      })
    };
  };

  return () => {
    Ride.findById = originalFindById;
    Ride.create = originalCreate;
    return storedRide;
  };
}

function mockNoTaxiRideConflicts() {
  const originalFindOne = Ride.findOne;
  const rideQueries = [];

  Ride.findOne = async (query) => {
    rideQueries.push(query);
    return null;
  };

  return () => {
    Ride.findOne = originalFindOne;
    return rideQueries;
  };
}

test('[US-00 TST.13] integra rotas, autenticacao, validacao e controllers ao criar turno e viagem', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreTurns = mockTurnIntegration();
  const restoreTaxiRideConflicts = mockNoTaxiRideConflicts();
  const restoreRides = mockRideIntegration();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const turnResponse = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          ...authHeader(),
          'content-type': 'application/json'
        },
        body: JSON.stringify(buildTurnPayload())
      });
      const turnBody = await turnResponse.json();

      assert.equal(turnResponse.status, 201);
      assert.equal(turnBody.success, true);
      assert.equal(turnBody.data.driver._id, DRIVER_ID);

      const rideResponse = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          ...authHeader(),
          'content-type': 'application/json'
        },
        body: JSON.stringify(buildRidePayload())
      });
      const rideBody = await rideResponse.json();

      assert.equal(rideResponse.status, 201);
      assert.equal(rideBody.status, 'pending');
      assert.equal(rideBody.turn._id, TURN_ID);
      assert.equal(rideBody.driver._id, DRIVER_ID);
      assert.equal(rideBody.taxi._id, TAXI_ID);
      assert.equal(rideBody.preco, 12);
    });
  } finally {
    const storedRide = restoreRides();
    const rideConflictQueries = restoreTaxiRideConflicts();
    const { turnQueries, storedTurn } = restoreTurns();
    restoreDb();

    assert.equal(storedTurn.driver, DRIVER_ID);
    assert.equal(storedRide.driver.toString(), DRIVER_ID);
    assert.equal(storedRide.taxi.toString(), TAXI_ID);
    assert.equal(turnQueries.length, 2);
    assert.equal(rideConflictQueries.length, 1);
  }
});

test('[US-00 TST.13] backend devolve 401/400 antes de tocar nos modelos quando falha auth ou validacao', async () => {
  const restoreDb = setDatabaseConnected(1);
  const originalCreate = Turn.create;
  let createCalled = false;

  Turn.create = async () => {
    createCalled = true;
    return {};
  };

  try {
    await withServer(createApp(), async (baseUrl) => {
      const unauthenticated = await fetch(`${baseUrl}/api/rides`);
      const invalidTurn = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          ...authHeader(),
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          driver: DRIVER_ID,
          taxi: TAXI_ID,
          dataInicio: '2026-04-11T17:00:00.000Z',
          dataFim: '2026-04-11T09:00:00.000Z'
        })
      });
      const invalidBody = await invalidTurn.json();

      assert.equal(unauthenticated.status, 401);
      assert.equal(invalidTurn.status, 400);
      assert.equal(invalidBody.success, false);
      assert.ok(invalidBody.errors.some((message) => /data de inicio.*anterior/i.test(message)));
    });
  } finally {
    Turn.create = originalCreate;
    restoreDb();
    assert.equal(createCalled, false);
  }
});

