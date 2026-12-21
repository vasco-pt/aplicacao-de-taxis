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
const OTHER_TAXI_ID = '507f1f77bcf86cd799439021';
const TURN_ID = '507f1f77bcf86cd799439031';
const REFUEL_ID = '507f1f77bcf86cd799439030';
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

function mockModelFindOne(Model, result) {
  const original = Model.findOne;
  Model.findOne = () => ({
    select() { return { lean: async () => result }; }
  });
  return () => { Model.findOne = original; };
}

function mockTaxiFindById(result) {
  const original = Taxi.findById;
  Taxi.findById = () => ({
    select() { return Promise.resolve(result); }
  });
  return () => { Taxi.findById = original; };
}

function mockTurnFindById(result) {
  const original = Turn.findById;
  Turn.findById = async () => result;
  return () => { Turn.findById = original; };
}

function mockTurnFindOne(result) {
  const original = Turn.findOne;
  Turn.findOne = () => Promise.resolve(result);
  return () => { Turn.findOne = original; };
}

function mockRefuelSave() {
  const original = Refuel.prototype.save;
  Refuel.prototype.save = async function () { return this; };
  return () => { Refuel.prototype.save = original; };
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

function mockTaxiFindByIdAndUpdate(result = {}) {
  const original = Taxi.findByIdAndUpdate;
  Taxi.findByIdAndUpdate = async () => result;
  return () => { Taxi.findByIdAndUpdate = original; };
}

function mockRefuelFindById(result) {
  const original = Refuel.findById;
  Refuel.findById = () => ({
    select() { return Promise.resolve(result); }
  });
  return () => { Refuel.findById = original; };
}

function mockRefuelFindByIdAndUpdate(result) {
  const original = Refuel.findByIdAndUpdate;
  Refuel.findByIdAndUpdate = async () => result;
  return () => { Refuel.findByIdAndUpdate = original; };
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
    custo_total: 65.00,
    quilometragem_atual: 50000,
    ...overrides
  };
}

test('[US-13 REFUEL.05] POST /api/refuels associa turno explicito valido', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustão' });
  const restoreTurnFindById = mockTurnFindById({ _id: TURN_ID, taxi: { toString: () => TAXI_ID } });
  const restoreSave = mockRefuelSave();
  const restoreRefuelFindOne = mockRefuelFindOne(null);
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ turn: TURN_ID }))
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.ok(body.data.turn);
    });
  } finally {
    restoreTaxiUpdate();
    restoreRefuelFindOne();
    restoreSave();
    restoreTurnFindById();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.05] POST /api/refuels rejeita turno de outro taxi', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustão' });
  const restoreTurnFindById = mockTurnFindById({
    _id: TURN_ID,
    taxi: { toString: () => OTHER_TAXI_ID },
    driver: { toString: () => DRIVER_ID }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ turn: TURN_ID }))
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.success, false);
      assert.match(body.message, /na[oã] pertence/i);
    });
  } finally {
    restoreTurnFindById();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.05] POST /api/refuels rejeita turno inexistente', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustão' });
  const restoreTurnFindById = mockTurnFindById(null);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ turn: TURN_ID }))
      });
      assert.equal(res.status, 404);
      const body = await res.json();
      assert.equal(body.success, false);
      assert.match(body.message, /turno na[oã] encontrado/i);
    });
  } finally {
    restoreTurnFindById();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.05] POST /api/refuels infere turno ativo quando nao fornecido', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustão' });
  const restoreTurnFindOne = mockTurnFindOne({ _id: TURN_ID });
  const restoreSave = mockRefuelSave();
  const restoreRefuelFindOne = mockRefuelFindOne(null);
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody())
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.ok(body.data.turn, 'turn deve estar definido na resposta');
    });
  } finally {
    restoreTaxiUpdate();
    restoreRefuelFindOne();
    restoreSave();
    restoreTurnFindOne();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.05] POST /api/refuels rejeita quando nao ha turno ativo', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustão' });
  const restoreTurnFindOne = mockTurnFindOne(null);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody())
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.success, false);
      assert.match(body.message, /turno ativo/i);
    });
  } finally {
    restoreTurnFindOne();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.05] PUT /api/refuels/:id rejeita turno de outro taxi em update', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: DRIVER_ID, nif: '123456789', passwordHash: await bcrypt.hash('abc123', 1) });
  const restoreRefuelFindById = mockRefuelFindById({ taxi: TAXI_ID, tipo_combustivel: 'Gasolina', turn: TURN_ID });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustão' });
  const restoreTurnFindById = mockTurnFindById({
    _id: TURN_ID,
    taxi: { toString: () => OTHER_TAXI_ID },
    driver: { toString: () => DRIVER_ID }
  });
  const restoreUpdate = mockRefuelFindByIdAndUpdate(null);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels/${REFUEL_ID}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ turn: TURN_ID })
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.success, false);
      assert.match(body.message, /na[oã] pertence/i);
    });
  } finally {
    restoreUpdate();
    restoreTurnFindById();
    restoreTaxi();
    restoreRefuelFindById();
    restoreDriver();
    restoreDb();
  }
});
