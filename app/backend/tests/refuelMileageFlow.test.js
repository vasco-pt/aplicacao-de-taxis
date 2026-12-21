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

function mockModelFindOne(Model, resolver) {
  const original = Model.findOne;
  Model.findOne = (filter) => ({
    select() {
      return { lean: async () => resolver(filter) };
    },
    lean: async () => resolver(filter)
  });
  return () => { Model.findOne = original; };
}

function mockAuthDriver(driver) {
  const restoreDriver = mockModelFindOne(Driver, (filter) => (
    filter?.nif === driver.nif ? driver : null
  ));
  const restorePassenger = mockModelFindOne(Passenger, () => null);
  const restoreAdmin = mockModelFindOne(Admin, () => null);
  const restoreManager = mockModelFindOne(Manager, () => null);

  return () => {
    restoreManager();
    restoreAdmin();
    restorePassenger();
    restoreDriver();
  };
}

function createFindOneQuery(getResult) {
  return {
    sort() {
      return this;
    },
    select() {
      return this;
    },
    lean: async () => getResult()
  };
}

function createFindQuery(getResult) {
  return {
    populate() {
      return Promise.resolve(getResult());
    },
    sort() {
      return Promise.resolve(getResult());
    }
  };
}

async function login(baseUrl) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nif: '123456789', password: 'abc123' })
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(typeof body.token, 'string');

  return body.token;
}

function buildRefuelPayload(overrides = {}) {
  return {
    taxi: TAXI_ID,
    tipo_combustivel: 'Gasolina',
    quantidade: 40,
    custo_total: 1,
    quilometragem_atual: 125000,
    ...overrides
  };
}

test('[US-00 TST.20] fluxo de reabastecimento atualiza quilometragem e bloqueia regressao', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreAuth = mockAuthDriver({
    _id: DRIVER_ID,
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });

  const originalTaxiFindById = Taxi.findById;
  const originalTaxiFindByIdAndUpdate = Taxi.findByIdAndUpdate;
  const originalTurnFindOne = Turn.findOne;
  const originalRefuelFindOne = Refuel.findOne;
  const originalRefuelFind = Refuel.find;
  const originalSave = Refuel.prototype.save;

  let taxiMileage = 124500;
  let latestRefuelMileage = 124600;
  let savedRefuel = null;
  let saveCalls = 0;
  const findFilters = [];
  const taxiUpdates = [];

  Taxi.findById = (id) => ({
    select() {
      assert.equal(id, TAXI_ID);
      return Promise.resolve({
        _id: TAXI_ID,
        tipo_motor: 'combustao',
        quilometragem_atual: taxiMileage
      });
    }
  });

  Taxi.findByIdAndUpdate = async (id, update) => {
    taxiUpdates.push({ id, update });
    taxiMileage = update.quilometragem_atual;
    return { _id: id, quilometragem_atual: taxiMileage };
  };

  Turn.findOne = (filter) => {
    assert.equal(filter.driver, DRIVER_ID);
    assert.equal(filter.taxi, TAXI_ID);
    return Promise.resolve({ _id: TURN_ID, taxi: TAXI_ID, driver: DRIVER_ID });
  };

  Refuel.findOne = (filter) => {
    assert.deepEqual(filter, { taxi: TAXI_ID });
    return createFindOneQuery(() => (
      latestRefuelMileage === null
        ? null
        : { quilometragem_atual: latestRefuelMileage }
    ));
  };

  Refuel.find = (filter) => {
    findFilters.push(filter);
    return createFindQuery(() => (savedRefuel ? [savedRefuel] : []));
  };

  Refuel.prototype.save = async function () {
    saveCalls += 1;
    savedRefuel = this.toObject({ depopulate: true });
    savedRefuel._id = savedRefuel._id.toString();
    savedRefuel.taxi = savedRefuel.taxi.toString();
    savedRefuel.turn = savedRefuel.turn.toString();
    savedRefuel.driver = savedRefuel.driver.toString();
    latestRefuelMileage = savedRefuel.quilometragem_atual;
    return this;
  };

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await login(baseUrl);
      const headers = {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`
      };

      const createResponse = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildRefuelPayload())
      });
      const created = await createResponse.json();

      assert.equal(createResponse.status, 201, JSON.stringify(created));
      assert.equal(created.success, true);
      assert.equal(created.data.taxi, TAXI_ID);
      assert.equal(created.data.driver, DRIVER_ID);
      assert.equal(created.data.turn, TURN_ID);
      assert.equal(created.data.tipo_combustivel, 'Gasolina');
      assert.equal(created.data.unidade_energia, 'litros');
      assert.equal(created.data.preco_unitario, 1.9);
      assert.equal(created.data.custo_total, 76);
      assert.equal(created.data.quilometragem_atual, 125000);
      assert.deepEqual(taxiUpdates, [
        { id: TAXI_ID, update: { quilometragem_atual: 125000 } }
      ]);
      assert.equal(taxiMileage, 125000);

      const byTaxiResponse = await fetch(`${baseUrl}/api/refuels/taxi/${TAXI_ID}`, {
        headers: { authorization: `Bearer ${token}` }
      });
      const byTaxi = await byTaxiResponse.json();

      assert.equal(byTaxiResponse.status, 200);
      assert.equal(byTaxi.success, true);
      assert.equal(byTaxi.count, 1);
      assert.equal(byTaxi.data[0]._id, created.data._id);
      assert.equal(byTaxi.data[0].quilometragem_atual, 125000);

      const byDriverResponse = await fetch(`${baseUrl}/api/refuels/driver/${DRIVER_ID}`, {
        headers: { authorization: `Bearer ${token}` }
      });
      const byDriver = await byDriverResponse.json();

      assert.equal(byDriverResponse.status, 200);
      assert.equal(byDriver.success, true);
      assert.equal(byDriver.data[0]._id, created.data._id);
      assert.equal(byDriver.data[0].driver, DRIVER_ID);

      const invalidResponse = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildRefuelPayload({ quilometragem_atual: 124999 }))
      });
      const invalid = await invalidResponse.json();

      assert.equal(invalidResponse.status, 400);
      assert.equal(invalid.success, false);
      assert.equal(invalid.message, INVALID_MILEAGE_MESSAGE);
      assert.equal(saveCalls, 1);
      assert.equal(taxiUpdates.length, 1);
      assert.equal(taxiMileage, 125000);
      assert.deepEqual(findFilters, [
        { taxi: TAXI_ID, driver: DRIVER_ID },
        { driver: DRIVER_ID }
      ]);
    });
  } finally {
    Refuel.prototype.save = originalSave;
    Refuel.find = originalRefuelFind;
    Refuel.findOne = originalRefuelFindOne;
    Turn.findOne = originalTurnFindOne;
    Taxi.findByIdAndUpdate = originalTaxiFindByIdAndUpdate;
    Taxi.findById = originalTaxiFindById;
    restoreAuth();
    restoreDb();
  }
});
