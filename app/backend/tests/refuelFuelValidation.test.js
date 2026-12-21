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
const REFUEL_ID = '507f1f77bcf86cd799439030';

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
    select() {
      return { lean: async () => result };
    }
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

function mockTurnFindOne(result) {
  const original = Turn.findOne;
  Turn.findOne = () => Promise.resolve(result);
  return () => { Turn.findOne = original; };
}

function mockTurnFindById(result) {
  const original = Turn.findById;
  Turn.findById = () => Promise.resolve(result);
  return () => { Turn.findById = original; };
}

async function loginAndGetToken(baseUrl, passwordHash) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nif: '123456789', password: 'abc123' })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  return body.token;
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

test('[US-13 REFUEL.04] POST /api/refuels aceita Gasolina com motor combustao', async () => {
  const passwordHash = await bcrypt.hash('abc123', 1);
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: '507f1f77bcf86cd799439099', nif: '123456789', passwordHash });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustão' });
  const restoreTurn = mockTurnFindOne({ _id: TURN_ID });
  const restoreSave = mockRefuelSave();
  const restoreRefuelFindOne = mockRefuelFindOne(null);
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ tipo_combustivel: 'Gasolina' }))
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.unidade_energia, 'litros');
    });
  } finally {
    restoreTaxiUpdate();
    restoreRefuelFindOne();
    restoreSave();
    restoreTurn();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.08] POST /api/refuels aceita Gasoleo com unidade litros', async () => {
  const passwordHash = await bcrypt.hash('abc123', 1);
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: '507f1f77bcf86cd799439099', nif: '123456789', passwordHash });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustao' });
  const restoreTurn = mockTurnFindOne({ _id: TURN_ID });
  const restoreSave = mockRefuelSave();
  const restoreRefuelFindOne = mockRefuelFindOne(null);
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ tipo_combustivel: 'Gasoleo' }))
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.tipo_combustivel, 'Gasoleo');
      assert.equal(body.data.unidade_energia, 'litros');
    });
  } finally {
    restoreTaxiUpdate();
    restoreRefuelFindOne();
    restoreSave();
    restoreTurn();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.04] POST /api/refuels rejeita Eletricidade com motor combustao', async () => {
  const passwordHash = await bcrypt.hash('abc123', 1);
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: '507f1f77bcf86cd799439099', nif: '123456789', passwordHash });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'combustão' });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ tipo_combustivel: 'Eletricidade' }))
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.success, false);
      assert.match(body.message, /incompat/i);
      assert.match(body.message, /combustão/i);
    });
  } finally {
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.04] POST /api/refuels aceita Eletricidade com motor eletrico', async () => {
  const passwordHash = await bcrypt.hash('abc123', 1);
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: '507f1f77bcf86cd799439099', nif: '123456789', passwordHash });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'elétrico' });
  const restoreTurn = mockTurnFindOne({ _id: TURN_ID });
  const restoreSave = mockRefuelSave();
  const restoreRefuelFindOne = mockRefuelFindOne(null);
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ tipo_combustivel: 'Eletricidade' }))
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.unidade_energia, 'kWh');
    });
  } finally {
    restoreTaxiUpdate();
    restoreRefuelFindOne();
    restoreSave();
    restoreTurn();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.04] POST /api/refuels normaliza combustivel para Eletricidade com motor eletrico', async () => {
  const passwordHash = await bcrypt.hash('abc123', 1);
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: '507f1f77bcf86cd799439099', nif: '123456789', passwordHash });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'eletrico' });
  const restoreTurn = mockTurnFindOne({ _id: TURN_ID });
  const restoreSave = mockRefuelSave();
  const restoreRefuelFindOne = mockRefuelFindOne(null);
  const restoreTaxiUpdate = mockTaxiFindByIdAndUpdate();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(buildRefuelBody({ tipo_combustivel: 'Gasolina' }))
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.tipo_combustivel, 'Eletricidade');
      assert.equal(body.data.unidade_energia, 'kWh');
    });
  } finally {
    restoreTaxiUpdate();
    restoreRefuelFindOne();
    restoreSave();
    restoreTurn();
    restoreTaxi();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.04] PUT /api/refuels/:id normaliza combustivel para Eletricidade ao mudar para taxi eletrico', async () => {
  const passwordHash = await bcrypt.hash('abc123', 1);
  const restoreDb = setDatabaseConnected(1);
  const restoreDriver = mockDriverFindOne({ _id: '507f1f77bcf86cd799439099', nif: '123456789', passwordHash });
  const restoreRefuelFindById = mockRefuelFindById({ taxi: TAXI_ID, tipo_combustivel: 'Gasolina', turn: TURN_ID });
  const restoreTurnFindById = mockTurnFindById({ _id: TURN_ID, driver: { toString: () => '507f1f77bcf86cd799439099' } });
  const restoreTaxi = mockTaxiFindById({ tipo_motor: 'eletrico' });
  const restoreRefuelUpdate = mockRefuelFindByIdAndUpdate({
    _id: REFUEL_ID,
    taxi: TAXI_ID,
    tipo_combustivel: 'Eletricidade',
    unidade_energia: 'kWh'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const res = await fetch(`${baseUrl}/api/refuels/${REFUEL_ID}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ taxi: TAXI_ID })
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.tipo_combustivel, 'Eletricidade');
      assert.equal(body.data.unidade_energia, 'kWh');
    });
  } finally {
    restoreRefuelUpdate();
    restoreTaxi();
    restoreTurnFindById();
    restoreRefuelFindById();
    restoreDriver();
    restoreDb();
  }
});

test('[US-13 REFUEL.08] modelo Refuel mantem compatibilidade e deriva unidade por combustivel', () => {
  const combustionRefuel = new Refuel({
    taxi: TAXI_ID,
    tipo_combustivel: 'Gasolina',
    quantidade: 40,
    custo_total: 76,
    quilometragem_atual: 50000
  });
  const electricRefuel = new Refuel({
    taxi: TAXI_ID,
    tipo_combustivel: 'Eletricidade',
    quantidade: 65,
    custo_total: 19.5,
    quilometragem_atual: 50000
  });

  assert.equal(combustionRefuel.unidade_energia, 'litros');
  assert.equal(electricRefuel.unidade_energia, 'kWh');
});

test('[US-13 REFUEL.08] modelo Refuel aceita Gasoleo sem acento como dado legado', () => {
  const refuel = new Refuel({
    taxi: TAXI_ID,
    tipo_combustivel: 'Gasoleo',
    quantidade: 40,
    custo_total: 84,
    quilometragem_atual: 50000
  });

  const error = refuel.validateSync();

  assert.equal(error, undefined);
  assert.equal(refuel.unidade_energia, 'litros');
});

test('[US-13 REFUEL.08] modelo Refuel rejeita unidade semanticamente errada', () => {
  const refuel = new Refuel({
    taxi: TAXI_ID,
    tipo_combustivel: 'Eletricidade',
    quantidade: 65,
    unidade_energia: 'litros',
    custo_total: 19.5,
    quilometragem_atual: 50000
  });

  const error = refuel.validateSync();

  assert.ok(error);
  assert.ok(error.errors.unidade_energia);
});

test('[US-13 REFUEL.08] modelo Taxi expõe unidade de energia derivada do tipo de motor', () => {
  const combustionTaxi = new Taxi({
    matricula: 'AA-11-AA',
    marca: 'Toyota',
    modelo: 'Corolla',
    anoCompra: 2024,
    tipo_motor: 'combustao'
  });
  const electricTaxi = new Taxi({
    matricula: 'BB-22-BB',
    marca: 'Tesla',
    modelo: 'Model 3',
    anoCompra: 2024,
    tipo_motor: 'eletrico'
  });

  assert.equal(combustionTaxi.unidade_energia, 'litros');
  assert.equal(combustionTaxi.tipo_energia, 'combustivel');
  assert.equal(electricTaxi.unidade_energia, 'kWh');
  assert.equal(electricTaxi.tipo_energia, 'eletricidade');
});
