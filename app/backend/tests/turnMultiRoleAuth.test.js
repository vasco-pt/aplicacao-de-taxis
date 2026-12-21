const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const createApp = require('../api/app');
const Turn = require('../api/models/Turn');
const Ride = require('../api/models/Ride');
const Refuel = require('../api/models/Refuel');

const AUTH_SECRET = process.env.JWT_SECRET || process.env.AUTH_SECRET || 'dev-secret-change-me';
const DRIVER_ID = '507f1f77bcf86cd799439099';
const MANAGER_ID = '507f1f77bcf86cd799439199';
const OTHER_DRIVER_ID = '507f1f77bcf86cd799439198';
const TAXI_ID = '507f1f77bcf86cd799439012';
const TURN_ID = '507f1f77bcf86cd799439077';

function setDatabaseConnected(value) {
  const original = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', { configurable: true, value });
  return () => Object.defineProperty(mongoose.connection, 'readyState', { configurable: true, value: original });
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
  }, AUTH_SECRET);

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

function mockTurnConflictChecks() {
  const originalTurnFindOne = Turn.findOne;
  const originalRideFindOne = Ride.findOne;
  let turnCalls = 0;
  let rideCalls = 0;

  Turn.findOne = async () => {
    turnCalls += 1;
    return null;
  };
  Ride.findOne = async () => {
    rideCalls += 1;
    return null;
  };

  return () => {
    assert.equal(turnCalls, 2);
    assert.equal(rideCalls, 1);
    Ride.findOne = originalRideFindOne;
    Turn.findOne = originalTurnFindOne;
  };
}

function mockTurnCreateAndFetch() {
  const originalCreate = Turn.create;
  const originalFindById = Turn.findById;

  Turn.create = async (payload) => ({ _id: TURN_ID, ...payload });
  Turn.findById = () => ({
    populate() { return this; },
    select: async () => ({
      _id: TURN_ID,
      driver: { _id: DRIVER_ID, nome: 'Motorista Teste' },
      taxi: { _id: TAXI_ID, matricula: 'AA-00-BB' },
      dataInicio: '2026-04-11T09:00:00.000Z',
      dataFim: '2026-04-11T16:00:00.000Z'
    })
  });

  return () => {
    Turn.findById = originalFindById;
    Turn.create = originalCreate;
  };
}

function mockTurnDelete(existingTurn) {
  const originalFindById = Turn.findById;
  const originalFindByIdAndDelete = Turn.findByIdAndDelete;
  const originalRideCountDocuments = Ride.countDocuments;
  const originalRefuelCountDocuments = Refuel.countDocuments;
  let deleteCalled = false;

  Turn.findById = async () => existingTurn;
  Ride.countDocuments = async () => 0;
  Refuel.countDocuments = async () => 0;
  Turn.findByIdAndDelete = async () => {
    deleteCalled = true;
    return existingTurn;
  };

  return () => {
    Refuel.countDocuments = originalRefuelCountDocuments;
    Ride.countDocuments = originalRideCountDocuments;
    Turn.findByIdAndDelete = originalFindByIdAndDelete;
    Turn.findById = originalFindById;
    return deleteCalled;
  };
}

test('[US-00 AUTH.11] POST /api/turns usa driverId quando id principal nao e o motorista', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreConflicts = mockTurnConflictChecks();
  const restoreCreate = mockTurnCreateAndFetch();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          ...authHeader({ id: MANAGER_ID, driverId: DRIVER_ID }),
          'content-type': 'application/json'
        },
        body: JSON.stringify(buildTurnPayload())
      });
      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.driver._id, DRIVER_ID);
    });
  } finally {
    restoreCreate();
    restoreConflicts();
    restoreDb();
  }
});

test('[US-00 AUTH.11] DELETE /api/turns/:id permite manager+driver gerir o proprio turno', async () => {
  const restoreDelete = mockTurnDelete({ _id: TURN_ID, driver: DRIVER_ID });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns/${TURN_ID}`, {
        method: 'DELETE',
        headers: authHeader({
          id: MANAGER_ID,
          type: 'gestor',
          role: 'gestor',
          roles: ['gestor', 'driver'],
          driverId: DRIVER_ID
        })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.message, 'Turno eliminado');
    });
  } finally {
    assert.equal(restoreDelete(), true);
  }
});

test('[US-00 AUTH.11] DELETE /api/turns/:id continua a bloquear outro motorista', async () => {
  const restoreDelete = mockTurnDelete({ _id: TURN_ID, driver: OTHER_DRIVER_ID });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns/${TURN_ID}`, {
        method: 'DELETE',
        headers: authHeader({ id: DRIVER_ID })
      });
      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    assert.equal(restoreDelete(), false);
  }
});

test('[US-00 AUTH.11] DELETE /api/turns/:id mantem admin autorizado', async () => {
  const restoreDelete = mockTurnDelete({ _id: TURN_ID, driver: OTHER_DRIVER_ID });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns/${TURN_ID}`, {
        method: 'DELETE',
        headers: authHeader({
          id: '507f1f77bcf86cd799439177',
          type: 'admin',
          role: 'admin',
          roles: ['admin']
        })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
    });
  } finally {
    assert.equal(restoreDelete(), true);
  }
});
