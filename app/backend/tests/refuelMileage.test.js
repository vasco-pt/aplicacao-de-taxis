const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const createApp = require('../api/app');
const Driver = require('../api/models/Driver');
const Passenger = require('../api/models/Passenger');
const Admin = require('../api/models/Admin');
const Manager = require('../api/models/Manager');
const Taxi = require('../api/models/Taxi');
const Turn = require('../api/models/Turn');
const Refuel = require('../api/models/Refuel');

const TAXI_ID = '507f1f77bcf86cd799439020';
const TURN_ID = '507f1f77bcf86cd799439031';
const DRIVER_ID = '507f1f77bcf86cd799439099';
const INVALID_MILEAGE_MESSAGE = 'Quilometragem invalida. Indique um valor numerico igual ou superior a ultima quilometragem registada.';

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

function mockModelFindOne(Model, result) {
  const original = Model.findOne;
  Model.findOne = () => ({
    select() { return { lean: async () => result }; }
  });
  return () => { Model.findOne = original; };
}

function mockDriverFindOne(result) {
  const restoreDriver = mockModelFindOne(Driver, result);
  const restorePassenger = mockModelFindOne(Passenger, null);
  const restoreAdmin = mockModelFindOne(Admin, null);
  const restoreManager = mockModelFindOne(Manager, null);
  return () => {
    restoreManager();
    restoreAdmin();
    restorePassenger();
    restoreDriver();
  };
}

function mockTaxiFindById(result) {
  const original = Taxi.findById;
  Taxi.findById = () => ({
    select() { return Promise.resolve(result); }
  });
  return () => { Taxi.findById = original; };
}

function mockTurnFindOne(result) {
  const original = Turn.findOne;
  Turn.findOne = () => Promise.resolve(result);
  return () => { Turn.findOne = original; };
}

function mockRefuelFindOne(result) {
  const original = Refuel.findOne;
  Refuel.findOne = () => ({
    sort() { return this; },
    select() { return this; },
    lean: async () => result
  });
  return () => { Refuel.findOne = original; };
}

let capturedTaxiUpdate = null;
function mockTaxiFindByIdAndUpdate(result = {}) {
  const original = Taxi.findByIdAndUpdate;
  Taxi.findByIdAndUpdate = async (id, update) => {
    capturedTaxiUpdate = { id, update };
    return result;
  };
  return () => {
    Taxi.findByIdAndUpdate = original;
    capturedTaxiUpdate = null;
  };
}

let saveCalled = false;
function mockRefuelSave() {
  const original = Refuel.prototype.save;
  Refuel.prototype.save = async function () {
    saveCalled = true;
    return this;
  };
  return () => {
    Refuel.prototype.save = original;
    saveCalled = false;
  };
}

async function loginAndGetToken(baseUrl) {
  const passwordHash = await bcrypt.hash('abc123', 1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash });
  try {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nif: '123456789', password: 'abc123' })
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    return body.token;
  } finally {
    restoreDriver();
  }
}

function buildRefuelBody(overrides = {}) {
  return {
    taxi: TAXI_ID,
    tipo_combustivel: 'Gasolina',
    quantidade: 40,
    custo_total: 65,
    quilometragem_atual: 120001,
    ...overrides
  };
}

test('[US-06 REFUEL.05] POST /api/refuels aceita quilometragem crescente e atualiza taxi', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustao', quilometragem_atual: 120000 });
  const restoreTurn = mockTurnFindOne({ _id: TURN_ID });
  const restoreLatestRefuel = mockRefuelFindOne({ quilometragem_atual: 120000 });
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();
  const restoreSave = mockRefuelSave();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ quilometragem_atual: 120001 }))
      });
      const body = await res.json();
      assert.equal(res.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.quilometragem_atual, 120001);
      assert.deepEqual(capturedTaxiUpdate, {
        id: TAXI_ID,
        update: { quilometragem_atual: 120001 }
      });
    });
  } finally {
    restoreSave();
    restoreTaxiUpdate();
    restoreLatestRefuel();
    restoreTurn();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-06 REFUEL.05] POST /api/refuels aceita quilometragem igual a ultima registada', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustao', quilometragem_atual: 120000 });
  const restoreTurn = mockTurnFindOne({ _id: TURN_ID });
  const restoreLatestRefuel = mockRefuelFindOne({ quilometragem_atual: 120000 });
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();
  const restoreSave = mockRefuelSave();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ quilometragem_atual: 120000 }))
      });
      const body = await res.json();
      assert.equal(res.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.quilometragem_atual, 120000);
      assert.equal(capturedTaxiUpdate.update.quilometragem_atual, 120000);
    });
  } finally {
    restoreSave();
    restoreTaxiUpdate();
    restoreLatestRefuel();
    restoreTurn();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-06 REFUEL.05] POST /api/refuels rejeita quilometragem inferior ao ultimo valor conhecido', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustao', quilometragem_atual: 120000 });
  const restoreTurn = mockTurnFindOne({ _id: TURN_ID });
  const restoreLatestRefuel = mockRefuelFindOne({ quilometragem_atual: 120500 });
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();
  const restoreSave = mockRefuelSave();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ quilometragem_atual: 119000 }))
      });
      const body = await res.json();
      assert.equal(res.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.message, INVALID_MILEAGE_MESSAGE);
      assert.equal(saveCalled, false);
      assert.equal(capturedTaxiUpdate, null);
    });
  } finally {
    restoreSave();
    restoreTaxiUpdate();
    restoreLatestRefuel();
    restoreTurn();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-06 REFUEL.05] POST /api/refuels aceita primeiro registo sem abastecimentos anteriores', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustao' });
  const restoreTurn = mockTurnFindOne({ _id: TURN_ID });
  const restoreLatestRefuel = mockRefuelFindOne(null);
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();
  const restoreSave = mockRefuelSave();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ quilometragem_atual: 50000 }))
      });
      const body = await res.json();
      assert.equal(res.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.quilometragem_atual, 50000);
      assert.equal(capturedTaxiUpdate.update.quilometragem_atual, 50000);
    });
  } finally {
    restoreSave();
    restoreTaxiUpdate();
    restoreLatestRefuel();
    restoreTurn();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});
