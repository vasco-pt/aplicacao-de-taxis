const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const createApp = require('../api/app');
const Driver = require('../api/models/Driver');
const Passenger = require('../api/models/Passenger');
const Admin = require('../api/models/Admin');
const Manager = require('../api/models/Manager');
const Turn = require('../api/models/Turn');
const Ride = require('../api/models/Ride');
const Invoice = require('../api/models/Invoice');

const DRIVER_ID = '507f1f77bcf86cd799439099';
const PASSENGER_ID = '507f1f77bcf86cd799439088';
const TAXI_ID = '507f1f77bcf86cd799439012';
const TURN_ID = '507f1f77bcf86cd799439077';
const RIDE_ID = '507f1f77bcf86cd799439055';
const INVOICE_ID = '507f1f77bcf86cd799439066';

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

function mockModelFindOne(Model, resolver) {
  const originalFindOne = Model.findOne;

  Model.findOne = (query = {}) => ({
    select() {
      return {
        lean: async () => resolver(query)
      };
    },
    lean: async () => resolver(query)
  });

  return () => {
    Model.findOne = originalFindOne;
  };
}

async function mockAuthenticationProfiles() {
  const driverPasswordHash = await bcrypt.hash('driver123', 1);
  const passengerPasswordHash = await bcrypt.hash('pass123', 1);
  const restoreDriver = mockModelFindOne(Driver, (query) => (
    query.nif === '123456789'
      ? {
        _id: DRIVER_ID,
        nif: '123456789',
        nome: 'Motorista Teste',
        genero: 'masculino',
        numeroCartaConducao: 'P-1234567',
        passwordHash: driverPasswordHash
      }
      : null
  ));
  const restorePassenger = mockModelFindOne(Passenger, (query) => (
    query.nif === '223456789'
      ? {
        _id: PASSENGER_ID,
        nif: '223456789',
        nome: 'Cliente Teste',
        genero: 'feminino',
        email: 'cliente@example.com',
        passwordHash: passengerPasswordHash
      }
      : null
  ));
  const restoreAdmin = mockModelFindOne(Admin, () => null);
  const restoreManager = mockModelFindOne(Manager, () => null);

  return () => {
    restoreManager();
    restoreAdmin();
    restorePassenger();
    restoreDriver();
  };
}

function buildRidePayload() {
  return {
    passenger: ['507f1f77bcf86cd799439999'],
    driver: '507f1f77bcf86cd799439998',
    taxi: '507f1f77bcf86cd799439997',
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
    km: 7.2
  };
}

function serializeRide(rideState) {
  return {
    _id: RIDE_ID,
    passenger: [{
      _id: PASSENGER_ID,
      nif: '223456789',
      nome: 'Cliente Teste',
      genero: 'feminino'
    }],
    driver: rideState.driver
      ? {
        _id: DRIVER_ID,
        nif: '123456789',
        nome: 'Motorista Teste',
        genero: 'masculino',
        numeroCartaConducao: 'P-1234567'
      }
      : undefined,
    acceptedBy: rideState.acceptedBy
      ? {
        _id: DRIVER_ID,
        nif: '123456789',
        nome: 'Motorista Teste',
        genero: 'masculino',
        numeroCartaConducao: 'P-1234567'
      }
      : undefined,
    taxi: rideState.taxi
      ? {
        _id: TAXI_ID,
        matricula: 'AA-00-BB',
        marca: 'Toyota',
        modelo: 'Prius',
        tipo_motor: 'combustao',
        nivel_conforto: 'basico'
      }
      : undefined,
    turn: rideState.turn ? { _id: TURN_ID } : undefined,
    origin: rideState.origin,
    destination: rideState.destination,
    horarioInicio: rideState.horarioInicio,
    horarioFim: rideState.horarioFim,
    n_pessoas: rideState.n_pessoas,
    preco: rideState.preco,
    km: rideState.km,
    status: rideState.status
  };
}

function makeRideDocument(rideState) {
  return {
    _id: RIDE_ID,
    get status() { return rideState.status; },
    set status(value) { rideState.status = value; },
    get passenger() { return rideState.passenger; },
    get acceptedBy() { return rideState.acceptedBy; },
    set acceptedBy(value) { rideState.acceptedBy = value; },
    get driver() { return rideState.driver; },
    set driver(value) { rideState.driver = value; },
    get taxi() { return rideState.taxi; },
    set taxi(value) { rideState.taxi = value; },
    get turn() { return rideState.turn; },
    set turn(value) { rideState.turn = value; },
    get horarioInicio() { return rideState.horarioInicio; },
    set horarioInicio(value) { rideState.horarioInicio = value; },
    get horarioFim() { return rideState.horarioFim; },
    set horarioFim(value) { rideState.horarioFim = value; },
    get preco() { return rideState.preco; },
    async save() {
      return this;
    }
  };
}

function mockRideLifecycle() {
  const originalCreate = Ride.create;
  const originalFindById = Ride.findById;
  const originalCountDocuments = Ride.countDocuments;
  const originalFindOneAndUpdate = Ride.findOneAndUpdate;
  let rideState;

  Ride.create = async (payload) => {
    rideState = {
      _id: RIDE_ID,
      passenger: payload.passenger,
      driver: payload.driver,
      acceptedBy: payload.acceptedBy,
      taxi: payload.taxi,
      turn: payload.turn,
      origin: payload.origin,
      destination: payload.destination,
      horarioInicio: payload.horarioInicio,
      horarioFim: payload.horarioFim,
      n_pessoas: payload.n_pessoas,
      preco: payload.preco,
      km: payload.km,
      status: payload.status || 'pending'
    };
    return { _id: RIDE_ID };
  };

  Ride.findById = (id) => {
    assert.equal(id, RIDE_ID);

    return {
      populate() { return this; },
      select: async () => serializeRide(rideState),
      then(resolve, reject) {
        return Promise.resolve(makeRideDocument(rideState)).then(resolve, reject);
      },
      catch(reject) {
        return Promise.resolve(makeRideDocument(rideState)).catch(reject);
      }
    };
  };

  Ride.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter._id, RIDE_ID);
    if (filter.status && rideState.status !== filter.status) {
      return null;
    }

    Object.assign(rideState, update);
    return makeRideDocument(rideState);
  };

  Ride.countDocuments = async () => 0;

  return () => {
    Ride.findOneAndUpdate = originalFindOneAndUpdate;
    Ride.countDocuments = originalCountDocuments;
    Ride.findById = originalFindById;
    Ride.create = originalCreate;
    return rideState;
  };
}

function mockActiveTurn() {
  const originalFindOne = Turn.findOne;

  Turn.findOne = async (query) => {
    assert.equal(query.driver, DRIVER_ID);
    return {
      _id: TURN_ID,
      driver: DRIVER_ID,
      taxi: TAXI_ID,
      dataInicio: new Date('2026-04-11T09:00:00.000Z'),
      dataFim: new Date('2026-04-11T16:00:00.000Z')
    };
  };

  return () => {
    Turn.findOne = originalFindOne;
  };
}

function mockInvoices() {
  const originalFindOne = Invoice.findOne;
  const originalCreate = Invoice.create;
  const originalFind = Invoice.find;
  const originalRideFind = Ride.find;
  const invoices = [];

  Invoice.findOne = (query = {}) => {
    if (query.ride) {
      return Promise.resolve(invoices.find((invoice) => invoice.ride === query.ride) || null);
    }

    return {
      sort() { return this; },
      select() { return this; },
      lean: async () => ({ numero_fatura: 'FT-2026-0001' })
    };
  };

  Invoice.create = async (payload) => {
    const invoice = {
      _id: INVOICE_ID,
      ...payload,
      toObject() {
        return { ...this, toObject: undefined };
      }
    };
    invoices.push(invoice);
    return invoice;
  };

  Ride.find = (match) => ({
    select() {
      return {
        lean: async () => (match?.passenger === PASSENGER_ID ? [{ _id: RIDE_ID }] : [])
      };
    }
  });

  Invoice.find = (filter) => ({
    populate: async () => invoices
      .filter((invoice) => filter?.ride?.$in?.includes(invoice.ride))
      .map((invoice) => ({ ...invoice }))
  });

  return () => {
    Ride.find = originalRideFind;
    Invoice.find = originalFind;
    Invoice.create = originalCreate;
    Invoice.findOne = originalFindOne;
    return invoices;
  };
}

async function login(baseUrl, nif, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nif, password })
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(typeof body.token, 'string');

  return body.token;
}

test('[US-00 TST.12] fluxo end-to-end completo: passageiro cria viagem, motorista conclui e fatura fica visivel', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreAuthProfiles = await mockAuthenticationProfiles();
  const restoreRideLifecycle = mockRideLifecycle();
  const restoreActiveTurn = mockActiveTurn();
  const restoreInvoices = mockInvoices();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const passengerToken = await login(baseUrl, '223456789', 'pass123');
      const driverToken = await login(baseUrl, '123456789', 'driver123');

      const createRideResponse = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${passengerToken}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify(buildRidePayload())
      });
      const createdRide = await createRideResponse.json();

      assert.equal(createRideResponse.status, 201);
      assert.equal(createdRide.status, 'pending');
      assert.equal(createdRide.passenger[0]._id, PASSENGER_ID);
      assert.equal(createdRide.driver, undefined);
      assert.equal(createdRide.taxi, undefined);

      const acceptResponse = await fetch(`${baseUrl}/api/rides/${RIDE_ID}/status`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${driverToken}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ status: 'accepted' })
      });
      const acceptedRide = await acceptResponse.json();

      assert.equal(acceptResponse.status, 200);
      assert.equal(acceptedRide.status, 'accepted');
      assert.equal(acceptedRide.driver._id, DRIVER_ID);
      assert.equal(acceptedRide.taxi._id, TAXI_ID);

      const startResponse = await fetch(`${baseUrl}/api/rides/${RIDE_ID}/start`, {
        method: 'POST',
        headers: { authorization: `Bearer ${driverToken}` }
      });
      const ongoingRide = await startResponse.json();

      assert.equal(startResponse.status, 200);
      assert.equal(ongoingRide.status, 'ongoing');
      assert.ok(ongoingRide.horarioInicio);

      const finishResponse = await fetch(`${baseUrl}/api/rides/${RIDE_ID}/finish`, {
        method: 'POST',
        headers: { authorization: `Bearer ${driverToken}` }
      });
      const completedRide = await finishResponse.json();

      assert.equal(finishResponse.status, 200);
      assert.equal(completedRide.status, 'completed');
      assert.equal(completedRide.invoice.numero_fatura, 'FT-2026-0002');
      assert.equal(completedRide.invoice.valor, 12);

      const invoicesResponse = await fetch(`${baseUrl}/api/invoices/me`, {
        headers: { authorization: `Bearer ${passengerToken}` }
      });
      const invoicesBody = await invoicesResponse.json();

      assert.equal(invoicesResponse.status, 200);
      assert.equal(invoicesBody.success, true);
      assert.equal(invoicesBody.data.length, 1);
      assert.equal(invoicesBody.data[0].numero_fatura, 'FT-2026-0002');
    });
  } finally {
    const invoices = restoreInvoices();
    restoreActiveTurn();
    const rideState = restoreRideLifecycle();
    restoreAuthProfiles();
    restoreDb();

    assert.equal(rideState.status, 'completed');
    assert.equal(rideState.passenger[0], PASSENGER_ID);
    assert.equal(rideState.driver, DRIVER_ID);
    assert.equal(invoices.length, 1);
  }
});

