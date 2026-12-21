const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const createApp = require('../api/app');
const { getAuthSecret } = require('../api/config/auth');
const Ride = require('../api/models/Ride');
const Invoice = require('../api/models/Invoice');
const { isValidRideStatusTransition } = require('../api/constants/rideStatus');

const RIDE_ID = '507f1f77bcf86cd799439055';
const DRIVER_ID = '507f1f77bcf86cd799439099';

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

function authHeader() {
  const token = jwt.sign({
    id: DRIVER_ID,
    nif: '123456789',
    type: 'driver',
    role: 'driver',
    roles: ['driver']
  }, getAuthSecret());

  return { authorization: `Bearer ${token}` };
}

function mockRideForSameState(ride) {
  const originalFindById = Ride.findById;
  let saveCalled = false;

  Ride.findById = async (id) => {
    assert.equal(id, RIDE_ID);
    return {
      ...ride,
      save: async function () {
        saveCalled = true;
        return this;
      }
    };
  };

  return () => {
    Ride.findById = originalFindById;
    return saveCalled;
  };
}

function mockInvoiceCreate() {
  const originalCreate = Invoice.create;
  let createCalled = false;

  Invoice.create = async () => {
    createCalled = true;
    return {};
  };

  return () => {
    Invoice.create = originalCreate;
    return createCalled;
  };
}

test('[US-00 FSM.07] FSM rejeita transicoes para o mesmo estado', () => {
  for (const status of ['pending', 'accepted', 'ongoing', 'completed', 'cancelled']) {
    assert.equal(isValidRideStatusTransition(status, status), false);
  }
});

test('[US-00 FSM.07] PATCH /api/rides/:id/status rejeita pending -> pending', async () => {
  const restoreDb = setDatabaseConnected(1);
  const ride = {
    _id: RIDE_ID,
    status: 'pending',
    passenger: ['507f1f77bcf86cd799439088'],
    driver: null,
    acceptedBy: null,
    horarioInicio: undefined,
    horarioFim: undefined
  };
  const restoreRide = mockRideForSameState(ride);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/rides/${RIDE_ID}/status`, {
        method: 'PATCH',
        headers: { ...authHeader(), 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'pending' })
      });
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.message, 'Transicao de estado da viagem invalida.');
      assert.equal(ride.status, 'pending');
    });
  } finally {
    assert.equal(restoreRide(), false);
    restoreDb();
  }
});

test('[US-00 FSM.07] POST /api/rides/:id/start rejeita ongoing -> ongoing sem resetar horarioInicio', async () => {
  const restoreDb = setDatabaseConnected(1);
  const originalStart = new Date('2026-05-10T08:00:00.000Z');
  const ride = {
    _id: RIDE_ID,
    status: 'ongoing',
    passenger: ['507f1f77bcf86cd799439088'],
    driver: DRIVER_ID,
    acceptedBy: DRIVER_ID,
    horarioInicio: originalStart,
    horarioFim: undefined
  };
  const restoreRide = mockRideForSameState(ride);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/rides/${RIDE_ID}/start`, {
        method: 'POST',
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.message, 'Transicao de estado da viagem invalida.');
      assert.equal(ride.horarioInicio, originalStart);
      assert.equal(ride.horarioFim, undefined);
    });
  } finally {
    assert.equal(restoreRide(), false);
    restoreDb();
  }
});

test('[US-00 FSM.07] POST /api/rides/:id/finish rejeita completed -> completed sem alterar horarioFim nem faturar', async () => {
  const restoreDb = setDatabaseConnected(1);
  const originalStart = new Date('2026-05-10T08:00:00.000Z');
  const originalEnd = new Date('2026-05-10T08:45:00.000Z');
  const ride = {
    _id: RIDE_ID,
    status: 'completed',
    passenger: ['507f1f77bcf86cd799439088'],
    driver: DRIVER_ID,
    acceptedBy: DRIVER_ID,
    horarioInicio: originalStart,
    horarioFim: originalEnd
  };
  const restoreRide = mockRideForSameState(ride);
  const restoreInvoice = mockInvoiceCreate();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/rides/${RIDE_ID}/finish`, {
        method: 'POST',
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.message, 'Transicao de estado da viagem invalida.');
      assert.equal(ride.horarioInicio, originalStart);
      assert.equal(ride.horarioFim, originalEnd);
    });
  } finally {
    assert.equal(restoreInvoice(), false);
    assert.equal(restoreRide(), false);
    restoreDb();
  }
});
