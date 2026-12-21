const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const createApp = require('../api/app');
const { getAuthSecret } = require('../api/config/auth');
const Driver = require('../api/models/Driver');
const Passenger = require('../api/models/Passenger');
const Admin = require('../api/models/Admin');
const Manager = require('../api/models/Manager');
const Ride = require('../api/models/Ride');
const Turn = require('../api/models/Turn');
const Invoice = require('../api/models/Invoice');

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

function mockRideStatusFlow(existingStatus, fetchedRide) {
  const originalFindById = Ride.findById;
  const originalCountDocuments = Ride.countDocuments;
  const originalFindOneAndUpdate = Ride.findOneAndUpdate;
  let findByIdCalls = 0;

  Ride.findById = (id) => {
    assert.equal(id, fetchedRide._id);
    findByIdCalls += 1;

    if (findByIdCalls === 1) {
      return {
        _id: fetchedRide._id,
        status: existingStatus,
        passenger: fetchedRide.passenger,
        preco: fetchedRide.preco,
        taxi: fetchedRide.taxi,
        turn: fetchedRide.turn,
        driver: fetchedRide.driver,
        acceptedBy: fetchedRide.acceptedBy,
        horarioInicio: fetchedRide.horarioInicio,
        horarioFim: fetchedRide.horarioFim,
        async save() {
          fetchedRide.status = this.status;
          fetchedRide.acceptedBy = this.acceptedBy;
          fetchedRide.driver = this.driver;
          fetchedRide.turn = this.turn;
          fetchedRide.taxi = this.taxi;
          fetchedRide.horarioInicio = this.horarioInicio;
          fetchedRide.horarioFim = this.horarioFim;
          return this;
        }
      };
    }

    const query = {
      populate() {
        return this;
      },
      select() {
        return fetchedRide;
      },
      then(resolve, reject) {
        return Promise.resolve(fetchedRide).then(resolve, reject);
      },
      catch(reject) {
        return Promise.resolve(fetchedRide).catch(reject);
      }
    };

    return query;
  };

  Ride.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter._id, fetchedRide._id);
    Object.assign(fetchedRide, update);
    return fetchedRide;
  };

  Ride.countDocuments = async () => 0;

  return () => {
    Ride.countDocuments = originalCountDocuments;
    Ride.findOneAndUpdate = originalFindOneAndUpdate;
    Ride.findById = originalFindById;
  };
}

function mockActiveTurn(result) {
  const originalFindOne = Turn.findOne;

  Turn.findOne = () => Promise.resolve(result);

  return () => {
    Turn.findOne = originalFindOne;
  };
}

function mockInvoiceGeneration() {
  const originalFindOne = Invoice.findOne;
  const originalCreate = Invoice.create;

  Invoice.findOne = (query) => {
    if (query.ride) {
      return Promise.resolve(null);
    }

    return {
      sort() {
        return this;
      },
      select() {
        return this;
      },
      lean: async () => ({ numero_fatura: 'FT-2026-0001' })
    };
  };
  Invoice.create = async (payload) => ({
    _id: '507f1f77bcf86cd799439088',
    ...payload
  });

  return () => {
    Invoice.findOne = originalFindOne;
    Invoice.create = originalCreate;
  };
}

async function loginAndGetToken(baseUrl, nif = '123456789') {
  const restorePassengerFindOne = mockModelFindOne(Passenger, null);
  const restoreAdminFindOne = mockModelFindOne(Admin, null);

  try {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        nif,
        password: 'abc123'
      })
    });

    const body = await response.json();

    assert.equal(response.status, 200);

    return body.token;
  } finally {
    restoreAdminFindOne();
    restorePassengerFindOne();
  }
}

test('RIDE.05 - PATCH /api/rides/:id/status permite pending -> accepted', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('pending', {
    _id: '507f1f77bcf86cd799439055',
    status: 'accepted',
    acceptedBy: {
      _id: '507f1f77bcf86cd799439099',
      nome: 'Motorista Teste',
      nif: '123456789'
    },
    driver: {
      _id: '507f1f77bcf86cd799439099'
    },
    taxi: '507f1f77bcf86cd799439013',
    turn: '507f1f77bcf86cd799439014',
    origin: 'Aeroporto',
    destination: 'Campo Grande'
  });
  const restoreActiveTurn = mockActiveTurn({
    _id: '507f1f77bcf86cd799439014',
    taxi: '507f1f77bcf86cd799439013'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'accepted' })
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.status, 'accepted');
      assert.equal(body.acceptedBy?._id || body.acceptedBy, '507f1f77bcf86cd799439099');
    });
  } finally {
    restoreActiveTurn();
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-09 RIDE.16] PATCH /api/rides/:id/status rejeita aceitar quando motorista ja tem viagem ativa', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('pending', {
    _id: '507f1f77bcf86cd799439055',
    status: 'pending'
  });
  Ride.countDocuments = async () => 1;
  const restoreActiveTurn = mockActiveTurn({
    _id: '507f1f77bcf86cd799439014',
    taxi: '507f1f77bcf86cd799439013'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'accepted' })
      });

      const body = await response.json();

      assert.equal(response.status, 409);
      assert.match(body.message, /viagem ativa/i);
    });
  } finally {
    restoreActiveTurn();
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

test('RIDE.05 - POST /api/rides/:id/start inicia a viagem e define horarioInicio', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    status: 'ongoing',
    acceptedBy: {
      _id: '507f1f77bcf86cd799439099',
      nome: 'Motorista Teste',
      nif: '123456789'
    },
    driver: {
      _id: '507f1f77bcf86cd799439099'
    },
    horarioInicio: null,
    horarioFim: null
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/start`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`
        }
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.status, 'ongoing');
      assert.ok(body.horarioInicio);
      assert.equal(body.horarioFim, undefined);
    });
  } finally {
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-06 RIDE.13] PATCH /api/rides/:id/status permite motorista associado iniciar viagem', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    status: 'ongoing',
    acceptedBy: { _id: '507f1f77bcf86cd799439099' },
    driver: { _id: '507f1f77bcf86cd799439099' },
    horarioInicio: null,
    horarioFim: null
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'ongoing' })
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.status, 'ongoing');
      assert.ok(body.horarioInicio);
      assert.equal(body.horarioFim, undefined);
    });
  } finally {
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-06 RIDE.13] PATCH /api/rides/:id/status permite admin iniciar viagem', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    status: 'ongoing',
    acceptedBy: { _id: '507f1f77bcf86cd799439099' },
    driver: { _id: '507f1f77bcf86cd799439099' },
    horarioInicio: null,
    horarioFim: null
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const adminToken = jwt.sign(
        { id: '507f1f77bcf86cd799439077', nif: '999999999', type: 'admin', role: 'admin' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`
        },
        body: JSON.stringify({ status: 'ongoing' })
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.status, 'ongoing');
      assert.ok(body.horarioInicio);
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[US-06 RIDE.13] PATCH /api/rides/:id/status permite passageiro iniciar viagem aceite', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    status: 'ongoing',
    passenger: [{ _id: '507f1f77bcf86cd799439088' }],
    acceptedBy: { _id: '507f1f77bcf86cd799439099' },
    driver: { _id: '507f1f77bcf86cd799439099' },
    horarioInicio: null,
    horarioFim: null
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const passengerToken = jwt.sign(
        { id: '507f1f77bcf86cd799439088', nif: '111111111', type: 'passenger', role: 'passenger' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${passengerToken}`
        },
        body: JSON.stringify({ status: 'ongoing' })
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.status, 'ongoing');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[US-06 RIDE.13] PATCH /api/rides/:id/status bloqueia motorista nao associado ao iniciar viagem', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    status: 'ongoing',
    acceptedBy: { _id: '507f1f77bcf86cd799439099' },
    driver: { _id: '507f1f77bcf86cd799439099' },
    horarioInicio: null,
    horarioFim: null
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439098', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${driverToken}`
        },
        body: JSON.stringify({ status: 'ongoing' })
      });

      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.message, 'Nao tem permissoes para iniciar esta viagem.');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('INVOICE.02 - POST /api/rides/:id/finish termina a viagem, define horarioFim e gera fatura', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('ongoing', {
    _id: '507f1f77bcf86cd799439055',
    status: 'completed',
    preco: 16.5,
    acceptedBy: {
      _id: '507f1f77bcf86cd799439099',
      nome: 'Motorista Teste',
      nif: '123456789'
    },
    driver: {
      _id: '507f1f77bcf86cd799439099'
    },
    horarioInicio: '2026-05-08T10:00:00.000Z',
    horarioFim: null
  });
  const restoreInvoiceGeneration = mockInvoiceGeneration();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/finish`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`
        }
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.status, 'completed');
      assert.ok(body.horarioFim);
      assert.equal(body.invoice.numero_fatura, 'FT-2026-0002');
      assert.equal(body.invoice.valor, 16.5);
    });
  } finally {
    restoreInvoiceGeneration();
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

test('RIDE.05 - PATCH /api/rides/:id/status rejeita salto de accepted -> completed', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    status: 'completed'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'completed' })
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.message, 'Transicao de estado da viagem invalida.');
    });
  } finally {
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

test('RIDE.05 - POST /api/rides/:id/start rejeita motorista que nao aceitou a viagem', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439098',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    status: 'ongoing',
    acceptedBy: {
      _id: '507f1f77bcf86cd799439099',
      nome: 'Outro Motorista',
      nif: '987654321'
    },
    driver: {
      _id: '507f1f77bcf86cd799439099'
    }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/start`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`
        }
      });

      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.message, 'Nao tem permissoes para iniciar esta viagem.');
    });
  } finally {
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

test('RIDE.05 - PATCH /api/rides/:id/status rejeita regressao de completed -> accepted', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('completed', {
    _id: '507f1f77bcf86cd799439055',
    status: 'accepted'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'accepted' })
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.message, 'Transicao de estado da viagem invalida.');
    });
  } finally {
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

test('RIDE.01 - PATCH /api/rides/:id/status rejeita estados fora da lista permitida', async () => {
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
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'unknown-status' })
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Os dados enviados sao invalidos.');
      assert.ok(Array.isArray(body.errors));
      assert.match(body.errors[0], /campo status tem de ser um dos seguintes valores/i);
    });
  } finally {
    restoreFindOne();
    restoreReadyState();
  }
});

test('RIDE.02 - Ride exige acceptedBy quando o estado e accepted', async () => {
  const ride = new Ride({
    passenger: ['507f1f77bcf86cd799439011'],
    driver: '507f1f77bcf86cd799439012',
    taxi: '507f1f77bcf86cd799439013',
    origin: 'Aeroporto',
    destination: 'Centro',
    preco: 10,
    km: 5,
    n_pessoas: 1,
    status: 'accepted'
  });

  await assert.rejects(() => ride.validate(), /campo acceptedBy e obrigatorio/i);
});

test('RIDE.02 - Ride exige acceptedBy quando o estado e ongoing', async () => {
  const ride = new Ride({
    passenger: ['507f1f77bcf86cd799439011'],
    driver: '507f1f77bcf86cd799439012',
    taxi: '507f1f77bcf86cd799439013',
    origin: 'Aeroporto',
    destination: 'Centro',
    preco: 10,
    km: 5,
    n_pessoas: 1,
    status: 'ongoing'
  });

  await assert.rejects(() => ride.validate(), /campo acceptedBy e obrigatorio/i);
});

test('RIDE.02 - Ride exige turn quando o estado e ongoing', async () => {
  const ride = new Ride({
    passenger: ['507f1f77bcf86cd799439011'],
    driver: '507f1f77bcf86cd799439012',
    acceptedBy: '507f1f77bcf86cd799439012',
    taxi: '507f1f77bcf86cd799439013',
    origin: 'Aeroporto',
    destination: 'Centro',
    preco: 10,
    km: 5,
    n_pessoas: 1,
    status: 'ongoing'
  });

  await assert.rejects(() => ride.validate(), /viagem deve estar associada a um turno/i);
});

test('[US-12 INVOICE.03] POST /api/rides/:id/finish gera fatura com dados de passageiro', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('ongoing', {
    _id: '507f1f77bcf86cd799439055',
    status: 'completed',
    preco: 16.5,
    acceptedBy: {
      _id: '507f1f77bcf86cd799439099',
      nome: 'Motorista Teste',
      nif: '123456789'
    },
    driver: { _id: '507f1f77bcf86cd799439099' },
    horarioInicio: '2026-05-08T10:00:00.000Z',
    horarioFim: '2026-05-08T10:45:00.000Z',
    passenger: [{ nif: '111111111', nome: 'Passageiro Teste', genero: 'masculino' }]
  });
  const restoreInvoiceGeneration = mockInvoiceGeneration();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/finish`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` }
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.ok(body.invoice, 'A resposta deve incluir o objeto fatura');
      assert.equal(body.invoice.valor, 16.5);
      assert.equal(body.invoice.tipo_fatura, 'Simplificada');
      assert.ok(body.invoice.ride, 'A fatura deve referenciar a viagem');
      assert.ok(Array.isArray(body.invoice.clientes), 'A fatura deve ter o array clientes');
      assert.equal(body.invoice.clientes[0].nif, '111111111');
    });
  } finally {
    restoreInvoiceGeneration();
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

test('[US-09 FLOW.07] POST /api/rides/:id/finish rejeita passageiro com 403', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('ongoing', {
    _id: '507f1f77bcf86cd799439055',
    status: 'completed',
    preco: 16.5,
    acceptedBy: { _id: '507f1f77bcf86cd799439099' },
    driver: { _id: '507f1f77bcf86cd799439099' },
    horarioInicio: '2026-05-08T10:00:00.000Z',
    horarioFim: null
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const passengerToken = jwt.sign(
        { id: '507f1f77bcf86cd799439088', nif: '111111111', type: 'passenger', role: 'passenger' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/finish`, {
        method: 'POST',
        headers: { authorization: `Bearer ${passengerToken}` }
      });

      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[US-09 FLOW.07] POST /api/rides/:id/finish rejeita motorista que nao aceitou a viagem', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('ongoing', {
    _id: '507f1f77bcf86cd799439055',
    status: 'completed',
    preco: 16.5,
    acceptedBy: {
      _id: '507f1f77bcf86cd799439099',
      nome: 'Outro Motorista',
      nif: '987654321'
    },
    driver: { _id: '507f1f77bcf86cd799439099' },
    horarioInicio: '2026-05-08T10:00:00.000Z',
    horarioFim: null
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439098', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/finish`, {
        method: 'POST',
        headers: { authorization: `Bearer ${driverToken}` }
      });

      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[US-09 FLOW.07] POST /api/rides/:id/finish rejeita viagem que nao esta ongoing', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('pending', {
    _id: '507f1f77bcf86cd799439055',
    status: 'pending'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/finish`, {
        method: 'POST',
        headers: { authorization: `Bearer ${driverToken}` }
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.match(body.message, /Transicao de estado da viagem invalida./);
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[US-12 INVOICE.03] PATCH /api/rides/:id/status para completed gera fatura automaticamente', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreRideFlow = mockRideStatusFlow('ongoing', {
    _id: '507f1f77bcf86cd799439055',
    status: 'completed',
    preco: 12.25,
    acceptedBy: {
      _id: '507f1f77bcf86cd799439099',
      nome: 'Motorista Teste',
      nif: '123456789'
    },
    driver: { _id: '507f1f77bcf86cd799439099' },
    horarioInicio: '2026-05-10T08:00:00.000Z',
    horarioFim: '2026-05-10T08:45:00.000Z'
  });
  const restoreInvoiceGeneration = mockInvoiceGeneration();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'completed' })
      });

      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.status, 'completed');
      assert.ok(body.invoice, 'A resposta deve incluir a fatura ao completar via PATCH');
      assert.equal(body.invoice.valor, 12.25);
      assert.equal(body.invoice.numero_fatura, 'FT-2026-0002');
    });
  } finally {
    restoreInvoiceGeneration();
    restoreRideFlow();
    restoreFindOne();
    restoreReadyState();
  }
});

// ── Cancelamento de viagens ──────────────────────────────────────────────────

test('[CANCEL.01] PATCH /api/rides/:id/status passageiro cancela viagem pending com sucesso, sem fatura', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const passengerToken = jwt.sign(
    { id: '507f1f77bcf86cd799439088', nif: '111111111', type: 'passenger', role: 'passenger' },
    getAuthSecret()
  );
  const restoreRideFlow = mockRideStatusFlow('pending', {
    _id: '507f1f77bcf86cd799439055',
    status: 'cancelled',
    passenger: [{ _id: '507f1f77bcf86cd799439088' }]
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${passengerToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.status, 'cancelled');
      assert.ok(!body.invoice, 'Viagem cancelada nao deve gerar fatura');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.02] PATCH /api/rides/:id/status passageiro cancela viagem accepted com sucesso e gera fatura de 5€', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreInvoices = mockInvoiceGeneration();
  const passengerToken = jwt.sign(
    { id: '507f1f77bcf86cd799439088', nif: '111111111', type: 'passenger', role: 'passenger' },
    getAuthSecret()
  );
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    status: 'cancelled',
    passenger: [{ _id: '507f1f77bcf86cd799439088', nif: '111111111' }],
    acceptedBy: { _id: '507f1f77bcf86cd799439099', nif: '999999999' },
    driver: { _id: '507f1f77bcf86cd799439099' }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${passengerToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.status, 'cancelled');
      assert.ok(body.invoice, 'Deve gerar fatura de cancelamento');
      assert.equal(body.invoice.valor, 5);
    });
  } finally {
    restoreRideFlow();
    restoreInvoices();
    restoreReadyState();
  }
});

test('[CANCEL.03] PATCH /api/rides/:id/status motorista responsavel cancela viagem accepted com sucesso e gera fatura de 5€', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreInvoices = mockInvoiceGeneration();
  const driverToken = jwt.sign(
    { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
    getAuthSecret()
  );
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    status: 'cancelled',
    passenger: [{ _id: '507f1f77bcf86cd799439088', nif: '111111111' }],
    acceptedBy: { _id: '507f1f77bcf86cd799439099', nif: '999999999' },
    driver: { _id: '507f1f77bcf86cd799439099' }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${driverToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.status, 'cancelled');
      assert.ok(body.invoice, 'Deve gerar fatura de cancelamento');
      assert.equal(body.invoice.valor, 5);
    });
  } finally {
    restoreRideFlow();
    restoreInvoices();
    restoreReadyState();
  }
});

test('[CANCEL.04] PATCH /api/rides/:id/status rejeita ongoing -> cancelled', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('ongoing', {
    _id: '507f1f77bcf86cd799439055',
    acceptedBy: { _id: '507f1f77bcf86cd799439099' },
    driver: { _id: '507f1f77bcf86cd799439099' }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${driverToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.match(body.message, /Transicao de estado da viagem invalida./);
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.05] PATCH /api/rides/:id/status rejeita completed -> cancelled', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('completed', {
    _id: '507f1f77bcf86cd799439055',
    acceptedBy: { _id: '507f1f77bcf86cd799439099' },
    driver: { _id: '507f1f77bcf86cd799439099' }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${driverToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.match(body.message, /Transicao de estado da viagem invalida./);
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.06] PATCH /api/rides/:id/status rejeita cancelled -> pending', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('cancelled', {
    _id: '507f1f77bcf86cd799439055'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${driverToken}` },
        body: JSON.stringify({ status: 'pending' })
      });
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.match(body.message, /Transicao de estado da viagem invalida./);
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.07] PATCH /api/rides/:id/status rejeita cancelled -> accepted', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('cancelled', {
    _id: '507f1f77bcf86cd799439055'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${driverToken}` },
        body: JSON.stringify({ status: 'accepted' })
      });
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.match(body.message, /Transicao de estado da viagem invalida./);
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.08] PATCH /api/rides/:id/status rejeita cancelled -> ongoing', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('cancelled', {
    _id: '507f1f77bcf86cd799439055'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${driverToken}` },
        body: JSON.stringify({ status: 'ongoing' })
      });
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.match(body.message, /Transicao de estado da viagem invalida./);
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.09] PATCH /api/rides/:id/status rejeita cancelled -> completed', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('cancelled', {
    _id: '507f1f77bcf86cd799439055'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${driverToken}` },
        body: JSON.stringify({ status: 'completed' })
      });
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.match(body.message, /Transicao de estado da viagem invalida./);
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.10] PATCH /api/rides/:id/status passageiro nao relacionado recebe 403', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('pending', {
    _id: '507f1f77bcf86cd799439055',
    passenger: [{ _id: '507f1f77bcf86cd799439099' }]
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const unrelatedToken = jwt.sign(
        { id: '507f1f77bcf86cd799439088', nif: '111111111', type: 'passenger', role: 'passenger' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${unrelatedToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 403);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.11] PATCH /api/rides/:id/status motorista nao pode cancelar viagem pending que nao aceitou', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('pending', {
    _id: '507f1f77bcf86cd799439055',
    acceptedBy: null,
    driver: null
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${driverToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 403);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.11A] PATCH /api/rides/:id/status motorista nao pode cancelar pending mesmo se estiver associado', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('pending', {
    _id: '507f1f77bcf86cd799439055',
    acceptedBy: { _id: '507f1f77bcf86cd799439099' },
    driver: { _id: '507f1f77bcf86cd799439099' }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const driverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439099', nif: '123456789', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${driverToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 403);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.12] PATCH /api/rides/:id/status motorista nao relacionado recebe 403 em accepted', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('accepted', {
    _id: '507f1f77bcf86cd799439055',
    acceptedBy: { _id: '507f1f77bcf86cd799439099' },
    driver: { _id: '507f1f77bcf86cd799439099' }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const unrelatedDriverToken = jwt.sign(
        { id: '507f1f77bcf86cd799439098', nif: '987654321', type: 'driver', role: 'driver' },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${unrelatedDriverToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 403);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.12A] PATCH /api/rides/:id/status utilizador dual-role cancela como passageiro', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreRideFlow = mockRideStatusFlow('pending', {
    _id: '507f1f77bcf86cd799439055',
    passenger: [{ _id: '507f1f77bcf86cd799439088' }]
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const dualRoleToken = jwt.sign(
        {
          id: '507f1f77bcf86cd799439099',
          passengerId: '507f1f77bcf86cd799439088',
          nif: '123456789',
          type: 'driver',
          role: 'driver',
          roles: ['driver', 'passenger']
        },
        getAuthSecret()
      );
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${dualRoleToken}` },
        body: JSON.stringify({ status: 'cancelled' })
      });
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.status, 'cancelled');
    });
  } finally {
    restoreRideFlow();
    restoreReadyState();
  }
});

test('[CANCEL.13] PATCH /api/rides/:id/status sem token retorna 401', async () => {
  const restoreReadyState = setDatabaseConnected(1);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/rides/507f1f77bcf86cd799439055/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' })
      });
      assert.equal(response.status, 401);
    });
  } finally {
    restoreReadyState();
  }
});

test('[CANCEL.14] Ride aceita status cancelled sem exigir acceptedBy nem turn', async () => {
  const ride = new Ride({
    passenger: ['507f1f77bcf86cd799439011'],
    origin: 'Aeroporto',
    destination: 'Centro',
    preco: 10,
    km: 5,
    n_pessoas: 1,
    status: 'cancelled'
  });
  const err = await ride.validate().catch((e) => e);
  if (err) {
    assert.ok(!err.errors?.status, 'status cancelled deve ser um enum valido');
    assert.ok(!err.errors?.acceptedBy, 'acceptedBy nao deve ser obrigatorio para cancelled');
    assert.ok(!err.errors?.turn, 'turn nao deve ser obrigatorio para cancelled');
  }
});

test('[CANCEL.15] Ride rejeita status desconhecido', async () => {
  const ride = new Ride({
    passenger: ['507f1f77bcf86cd799439011'],
    origin: 'Aeroporto',
    destination: 'Centro',
    preco: 10,
    km: 5,
    n_pessoas: 1,
    status: 'flying'
  });
  const err = await ride.validate().catch((e) => e);
  assert.ok(err?.errors?.status, 'status flying deve falhar a validacao enum');
});

