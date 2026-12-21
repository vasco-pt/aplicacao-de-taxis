const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

const createApp = require('../api/app');
const { getAuthSecret } = require('../api/config/auth');
const Turn = require('../api/models/Turn');
const Ride = require('../api/models/Ride');

const DRIVER_ID = '507f1f77bcf86cd799439099';
const OTHER_DRIVER_ID = '507f1f77bcf86cd799439198';
const TAXI_ID = '507f1f77bcf86cd799439012';
const OTHER_TAXI_ID = '507f1f77bcf86cd799439013';
const TURN_ID = '507f1f77bcf86cd799439077';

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

function mockConflictChecks({ taxiTurn = null, taxiRide = null, driverTurn = null } = {}) {
  const originalTurnFindOne = Turn.findOne;
  const originalRideFindOne = Ride.findOne;
  const turnQueries = [];
  const rideQueries = [];

  Turn.findOne = async (query) => {
    turnQueries.push(query);
    return turnQueries.length === 1 ? taxiTurn : driverTurn;
  };

  Ride.findOne = async (query) => {
    rideQueries.push(query);
    return taxiRide;
  };

  return () => {
    Ride.findOne = originalRideFindOne;
    Turn.findOne = originalTurnFindOne;
    return { turnQueries, rideQueries };
  };
}

function mockCreateAndFetchTurn(expectedPayload = {}) {
  const originalCreate = Turn.create;
  const originalFindById = Turn.findById;
  let capturedPayload;

  Turn.create = async (payload) => {
    capturedPayload = { ...payload };
    return { _id: TURN_ID, ...payload };
  };

  Turn.findById = (id) => {
    assert.equal(id, TURN_ID);

    return {
      populate() { return this; },
      select: async () => ({
        _id: TURN_ID,
        driver: {
          _id: capturedPayload.driver,
          nome: capturedPayload.driver === OTHER_DRIVER_ID ? 'Outro Motorista' : 'Motorista Teste'
        },
        taxi: {
          _id: capturedPayload.taxi,
          matricula: capturedPayload.taxi === OTHER_TAXI_ID ? 'CC-00-DD' : 'AA-00-BB'
        },
        dataInicio: capturedPayload.dataInicio,
        dataFim: capturedPayload.dataFim,
        ...expectedPayload
      })
    };
  };

  return () => {
    Turn.findById = originalFindById;
    Turn.create = originalCreate;
    return capturedPayload;
  };
}

test('[US-00 TST.19] POST /api/turns rejeita motorista com turno sobreposto mesmo usando outro taxi', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreConflicts = mockConflictChecks({
    driverTurn: {
      _id: '507f1f77bcf86cd799439088',
      driver: DRIVER_ID,
      taxi: OTHER_TAXI_ID,
      dataInicio: new Date('2026-04-11T10:00:00.000Z'),
      dataFim: new Date('2026-04-11T14:00:00.000Z')
    }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          ...authHeader(),
          'content-type': 'application/json'
        },
        body: JSON.stringify(buildTurnPayload({ taxi: OTHER_TAXI_ID }))
      });
      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Motorista ja possui um turno nesse intervalo.');
    });
  } finally {
    const { turnQueries, rideQueries } = restoreConflicts();
    restoreDb();

    assert.equal(turnQueries.length, 2);
    assert.equal(rideQueries.length, 1);
    assert.equal(turnQueries[0].taxi, OTHER_TAXI_ID);
    assert.equal(turnQueries[1].driver, DRIVER_ID);
    assert.equal(turnQueries[1].dataInicio.$lt.toISOString(), '2026-04-11T16:00:00.000Z');
    assert.equal(turnQueries[1].dataFim.$gt.toISOString(), '2026-04-11T09:00:00.000Z');
  }
});

test('[US-00 TST.19] POST /api/turns aceita motoristas diferentes no mesmo horario quando o taxi tambem e diferente', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreConflicts = mockConflictChecks();
  const restoreCreate = mockCreateAndFetchTurn();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          ...authHeader({
            id: '507f1f77bcf86cd799439177',
            type: 'admin',
            role: 'admin',
            roles: ['admin']
          }),
          'content-type': 'application/json'
        },
        body: JSON.stringify(buildTurnPayload({
          driver: OTHER_DRIVER_ID,
          taxi: OTHER_TAXI_ID
        }))
      });
      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.driver._id, OTHER_DRIVER_ID);
      assert.equal(body.data.taxi._id, OTHER_TAXI_ID);
    });
  } finally {
    const capturedPayload = restoreCreate();
    const { turnQueries, rideQueries } = restoreConflicts();
    restoreDb();

    assert.equal(capturedPayload.driver, OTHER_DRIVER_ID);
    assert.equal(capturedPayload.taxi, OTHER_TAXI_ID);
    assert.equal(turnQueries.length, 2);
    assert.equal(rideQueries.length, 1);
  }
});

test('[US-00 TST.19] POST /api/turns aceita turnos adjacentes para o mesmo motorista', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreConflicts = mockConflictChecks();
  const restoreCreate = mockCreateAndFetchTurn();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          ...authHeader(),
          'content-type': 'application/json'
        },
        body: JSON.stringify(buildTurnPayload({
          dataInicio: '2026-04-11T16:00:00.000Z',
          dataFim: '2026-04-11T20:00:00.000Z'
        }))
      });
      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.success, true);
    });
  } finally {
    restoreCreate();
    const { turnQueries } = restoreConflicts();
    restoreDb();

    assert.equal(turnQueries[1].driver, DRIVER_ID);
    assert.equal(turnQueries[1].dataInicio.$lt.toISOString(), '2026-04-11T20:00:00.000Z');
    assert.equal(turnQueries[1].dataFim.$gt.toISOString(), '2026-04-11T16:00:00.000Z');
  }
});

