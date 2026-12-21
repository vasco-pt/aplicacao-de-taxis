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
  const restoreDriverFindOne = mockModelFindOne(Driver, result);
  const restorePassengerFindOne = mockModelFindOne(Passenger, null);
  const restoreAdminFindOne = mockModelFindOne(Admin, null);
  const restoreManagerFindOne = mockModelFindOne(Manager, null);

  return () => {
    restoreManagerFindOne();
    restoreAdminFindOne();
    restorePassengerFindOne();
    restoreDriverFindOne();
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

function mockTurnCreateAndFindById(createdTurn, fetchedTurn) {
  const originalCreate = Turn.create;
  const originalFindById = Turn.findById;

  Turn.create = async (payload) => ({
    _id: createdTurn._id,
    ...payload
  });

  Turn.findById = (id) => {
    assert.equal(id, createdTurn._id);

    return {
      populate() {
        return this;
      },
      select() {
        return fetchedTurn;
      }
    };
  };

  return () => {
    Turn.create = originalCreate;
    Turn.findById = originalFindById;
  };
}

function mockTurnFindOneSequence(expectations) {
  const originalFindOne = Turn.findOne;
  let callIndex = 0;

  Turn.findOne = async (query) => {
    const expectation = expectations[callIndex];
    callIndex += 1;

    assert.ok(expectation, `Turn.findOne chamada inesperada: ${JSON.stringify(query)}`);
    expectation.assertQuery(query);

    return expectation.result;
  };

  return () => {
    assert.equal(callIndex, expectations.length);
    Turn.findOne = originalFindOne;
  };
}

function expectTaxiConflict(result, overrides = {}) {
  return {
    result,
    assertQuery(query) {
      assert.equal(query.taxi, overrides.taxi ?? '507f1f77bcf86cd799439012');
      assert.equal(query.driver, undefined);
      assert.ok(query.dataInicio.$lt);
      assert.ok(query.dataFim.$gt);
      if (overrides.dataInicio && overrides.dataFim) {
        assertOverlapQuery(query, overrides);
      }
      if (overrides.excludeId) {
        assert.equal(query._id.$ne, overrides.excludeId);
      }
    }
  };
}

function expectDriverConflict(result, overrides = {}) {
  return {
    result,
    assertQuery(query) {
      assert.equal(query.driver, overrides.driver ?? '507f1f77bcf86cd799439099');
      assert.equal(query.taxi, undefined);
      assert.equal(query.dataInicio.$lt.toISOString(), overrides.dataFim ?? '2026-04-11T16:00:00.000Z');
      assert.equal(query.dataFim.$gt.toISOString(), overrides.dataInicio ?? '2026-04-11T09:00:00.000Z');
      if (overrides.excludeId) {
        assert.equal(query._id.$ne, overrides.excludeId);
      }
    }
  };
}

function mockTurnFindOne(result) {
  return mockTurnFindOneSequence([
    expectTaxiConflict(result)
  ]);
}

function mockTurnFindOneWithoutConflicts(overrides = {}) {
  return mockTurnFindOneSequence([
    expectTaxiConflict(null, overrides),
    expectDriverConflict(null, overrides)
  ]);
}

function mockTurnFindOneWithDriverConflict(result, overrides = {}) {
  return mockTurnFindOneSequence([
    expectTaxiConflict(null, overrides),
    expectDriverConflict(result, overrides)
  ]);
}

function mockRideFindOneSequence(expectations) {
  const originalFindOne = Ride.findOne;
  let callIndex = 0;

  Ride.findOne = async (query) => {
    const expectation = expectations[callIndex];
    callIndex += 1;

    assert.ok(expectation, `Ride.findOne chamada inesperada: ${JSON.stringify(query)}`);
    expectation.assertQuery(query);

    return expectation.result;
  };

  return () => {
    assert.equal(callIndex, expectations.length);
    Ride.findOne = originalFindOne;
  };
}

function expectTaxiRideConflict(result, overrides = {}) {
  return {
    result,
    assertQuery(query) {
      assert.equal(query.taxi, overrides.taxi ?? '507f1f77bcf86cd799439012');
      assert.deepEqual(query.status, { $in: ['accepted', 'ongoing', 'completed'] });
      assert.equal(query.horarioInicio.$lt.toISOString(), overrides.dataFim ?? '2026-04-11T16:00:00.000Z');
      assert.equal(query.horarioFim.$gt.toISOString(), overrides.dataInicio ?? '2026-04-11T09:00:00.000Z');
      if (overrides.excludeId) {
        assert.equal(query.turn.$ne, overrides.excludeId);
      }
    }
  };
}

function mockRideFindOneWithoutConflicts(overrides = {}) {
  return mockRideFindOneSequence([
    expectTaxiRideConflict(null, overrides)
  ]);
}

function mockRideFindOneWithTaxiConflict(result, overrides = {}) {
  return mockRideFindOneSequence([
    expectTaxiRideConflict(result, overrides)
  ]);
}

function mockTurnFindByIdForUpdate(existingTurn) {
  const originalFindById = Turn.findById;

  Turn.findById = async (id) => {
    assert.equal(id, existingTurn._id);
    return {
      ...existingTurn,
      save: async function () {
        return this;
      }
    };
  };

  return () => {
    Turn.findById = originalFindById;
  };
}

function assertOverlapQuery(query, expected) {
  assert.ok(query.dataInicio.$lt);
  assert.ok(query.dataFim.$gt);
  assert.equal(query.dataInicio.$lt.toISOString(), expected.dataFim);
  assert.equal(query.dataFim.$gt.toISOString(), expected.dataInicio);
}

async function loginAndGetToken(baseUrl) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      nif: '123456789',
      password: 'abc123'
    })
  });

  const body = await response.json();

  assert.equal(response.status, 200);

  return body.token;
}

function buildValidPayload(overrides = {}) {
  return {
    driver: '507f1f77bcf86cd799439099',
    taxi: '507f1f77bcf86cd799439012',
    dataInicio: '2026-04-11T09:00:00.000Z',
    dataFim: '2026-04-11T16:00:00.000Z',
    ...overrides
  };
}

async function assertCreateTurnDriverConflict(payloadOverrides, existingTurnOverrides = {}) {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindOne = mockTurnFindOneWithDriverConflict({
    _id: '507f1f77bcf86cd799439088',
    driver: '507f1f77bcf86cd799439099',
    dataInicio: existingTurnOverrides.dataInicio ?? '2026-04-11T10:00:00.000Z',
    dataFim: existingTurnOverrides.dataFim ?? '2026-04-11T14:00:00.000Z'
  }, {
    dataInicio: payloadOverrides.dataInicio,
    dataFim: payloadOverrides.dataFim
  });
  const restoreRideFindOne = mockRideFindOneWithoutConflicts({
    dataInicio: payloadOverrides.dataInicio,
    dataFim: payloadOverrides.dataFim
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload(payloadOverrides))
      });

      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Motorista ja possui um turno nesse intervalo.');
    });
  } finally {
    restoreRideFindOne();
    restoreTurnFindOne();
    restoreFindOne();
    restoreReadyState();
  }
}

async function assertCreateTurnTaxiConflict(payloadOverrides, existingTurnOverrides = {}) {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindOne = mockTurnFindOne({
    _id: '507f1f77bcf86cd799439088',
    taxi: '507f1f77bcf86cd799439012',
    dataInicio: existingTurnOverrides.dataInicio ?? '2026-04-11T10:00:00.000Z',
    dataFim: existingTurnOverrides.dataFim ?? '2026-04-11T14:00:00.000Z'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload(payloadOverrides))
      });

      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Taxi ja esta em utilizacao nesse intervalo.');
    });
  } finally {
    restoreTurnFindOne();
    restoreFindOne();
    restoreReadyState();
  }
}

test('TURN.03/TURN.09 - POST /api/turns cria turno valido com taxi disponivel', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindOne = mockTurnFindOneWithoutConflicts();
  const restoreRideFindOne = mockRideFindOneWithoutConflicts();
  const restoreTurnMocks = mockTurnCreateAndFindById(
    { _id: '507f1f77bcf86cd799439077' },
    {
      _id: '507f1f77bcf86cd799439077',
      driver: {
        _id: '507f1f77bcf86cd799439011',
        nome: 'Motorista Turno',
        nif: '123456789'
      },
      taxi: {
        _id: '507f1f77bcf86cd799439012',
        matricula: 'AA-00-BB'
      },
      dataInicio: '2026-04-11T09:00:00.000Z',
      dataFim: '2026-04-11T16:00:00.000Z'
    }
  );

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload())
      });

      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.driver.nome, 'Motorista Turno');
      assert.equal(body.data.taxi.matricula, 'AA-00-BB');
    });
  } finally {
    restoreTurnMocks();
    restoreTurnFindOne();
    restoreFindOne();
    restoreReadyState();
  }
});

test('TURN.03 - POST /api/turns rejeita taxi ja atribuido a outro turno no mesmo horario', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindOne = mockTurnFindOne({
    _id: '507f1f77bcf86cd799439088',
    taxi: '507f1f77bcf86cd799439012',
    dataInicio: '2026-04-11T08:00:00.000Z',
    dataFim: '2026-04-11T12:00:00.000Z'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          dataInicio: '2026-04-11T09:00:00.000Z',
          dataFim: '2026-04-11T11:00:00.000Z'
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Taxi ja esta em utilizacao nesse intervalo.');
    });
  } finally {
    restoreTurnFindOne();
    restoreFindOne();
    restoreReadyState();
  }
});

test('TURN.09 - POST /api/turns rejeita overlap parcial no inicio para o mesmo taxi', async () => {
  await assertCreateTurnTaxiConflict({
    dataInicio: '2026-04-11T09:00:00.000Z',
    dataFim: '2026-04-11T11:00:00.000Z'
  });
});

test('TURN.09 - POST /api/turns rejeita overlap parcial no fim para o mesmo taxi', async () => {
  await assertCreateTurnTaxiConflict({
    dataInicio: '2026-04-11T13:00:00.000Z',
    dataFim: '2026-04-11T15:00:00.000Z'
  });
});

test('TURN.09 - POST /api/turns rejeita overlap total para o mesmo taxi', async () => {
  await assertCreateTurnTaxiConflict({
    dataInicio: '2026-04-11T09:00:00.000Z',
    dataFim: '2026-04-11T15:00:00.000Z'
  });
});

test('TURN.09 - POST /api/turns rejeita taxi com viagem sobreposta no intervalo', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindOne = mockTurnFindOneSequence([
    expectTaxiConflict(null, {
      dataInicio: '2026-04-11T09:00:00.000Z',
      dataFim: '2026-04-11T11:00:00.000Z'
    })
  ]);
  const restoreRideFindOne = mockRideFindOneWithTaxiConflict({
    _id: '507f1f77bcf86cd799439080',
    taxi: '507f1f77bcf86cd799439012',
    horarioInicio: '2026-04-11T10:00:00.000Z',
    horarioFim: '2026-04-11T10:30:00.000Z',
    status: 'accepted'
  }, {
    dataInicio: '2026-04-11T09:00:00.000Z',
    dataFim: '2026-04-11T11:00:00.000Z'
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          dataInicio: '2026-04-11T09:00:00.000Z',
          dataFim: '2026-04-11T11:00:00.000Z'
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Taxi ja esta em utilizacao nesse intervalo.');
    });
  } finally {
    restoreRideFindOne();
    restoreTurnFindOne();
    restoreFindOne();
    restoreReadyState();
  }
});

test('TURN.08 - POST /api/turns rejeita overlap parcial no inicio para o mesmo motorista', async () => {
  await assertCreateTurnDriverConflict({
    dataInicio: '2026-04-11T09:00:00.000Z',
    dataFim: '2026-04-11T11:00:00.000Z'
  });
});

test('TURN.08 - POST /api/turns rejeita overlap parcial no fim para o mesmo motorista', async () => {
  await assertCreateTurnDriverConflict({
    dataInicio: '2026-04-11T13:00:00.000Z',
    dataFim: '2026-04-11T15:00:00.000Z'
  });
});

test('TURN.08 - POST /api/turns rejeita turno contido noutro turno do mesmo motorista', async () => {
  await assertCreateTurnDriverConflict({
    dataInicio: '2026-04-11T10:30:00.000Z',
    dataFim: '2026-04-11T12:00:00.000Z'
  });
});

test('TURN.08 - POST /api/turns rejeita overlap total para o mesmo motorista', async () => {
  await assertCreateTurnDriverConflict({
    dataInicio: '2026-04-11T09:00:00.000Z',
    dataFim: '2026-04-11T15:00:00.000Z'
  });
});

test('TURN.08/TURN.09 - POST /api/turns aceita turnos adjacentes para o mesmo motorista e taxi', async () => {
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindOne = mockTurnFindOneSequence([
    expectTaxiConflict(null, {
      dataInicio: '2026-04-11T06:00:00.000Z',
      dataFim: '2026-04-11T10:00:00.000Z'
    }),
    expectDriverConflict(null, {
      dataInicio: '2026-04-11T06:00:00.000Z',
      dataFim: '2026-04-11T10:00:00.000Z'
    }),
    expectTaxiConflict(null, {
      dataInicio: '2026-04-11T14:00:00.000Z',
      dataFim: '2026-04-11T18:00:00.000Z'
    }),
    expectDriverConflict(null, {
      dataInicio: '2026-04-11T14:00:00.000Z',
      dataFim: '2026-04-11T18:00:00.000Z'
    })
  ]);
  const restoreRideFindOne = mockRideFindOneSequence([
    expectTaxiRideConflict(null, {
      dataInicio: '2026-04-11T06:00:00.000Z',
      dataFim: '2026-04-11T10:00:00.000Z'
    }),
    expectTaxiRideConflict(null, {
      dataInicio: '2026-04-11T14:00:00.000Z',
      dataFim: '2026-04-11T18:00:00.000Z'
    })
  ]);
  const restoreTurnMocks = mockTurnCreateAndFindById(
    { _id: '507f1f77bcf86cd799439077' },
    {
      _id: '507f1f77bcf86cd799439077',
      driver: {
        _id: '507f1f77bcf86cd799439099',
        nome: 'Motorista Teste',
        nif: '123456789'
      },
      taxi: {
        _id: '507f1f77bcf86cd799439012',
        matricula: 'AA-00-BB'
      },
      dataInicio: '2026-04-11T06:00:00.000Z',
      dataFim: '2026-04-11T10:00:00.000Z'
    }
  );

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);

      for (const window of [
        { dataInicio: '2026-04-11T06:00:00.000Z', dataFim: '2026-04-11T10:00:00.000Z' },
        { dataInicio: '2026-04-11T14:00:00.000Z', dataFim: '2026-04-11T18:00:00.000Z' }
      ]) {
        const response = await fetch(`${baseUrl}/api/turns`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${token}`
          },
          body: JSON.stringify(buildValidPayload(window))
        });

        const body = await response.json();

        assert.equal(response.status, 201);
        assert.equal(body.success, true);
      }
    });
  } finally {
    restoreTurnMocks();
    restoreRideFindOne();
    restoreTurnFindOne();
    restoreFindOne();
    restoreReadyState();
  }
});

test('TURN.08/TURN.09 - POST /api/turns permite mesmo intervalo para motoristas e taxis diferentes', async () => {
  const otherDriverId = '507f1f77bcf86cd799439111';
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: otherDriverId,
    nif: '123456789',
    nome: 'Outro Motorista',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindOne = mockTurnFindOneWithoutConflicts({
    driver: otherDriverId,
    taxi: '507f1f77bcf86cd799439013',
    dataInicio: '2026-04-11T10:00:00.000Z',
    dataFim: '2026-04-11T14:00:00.000Z'
  });
  const restoreRideFindOne = mockRideFindOneWithoutConflicts({
    driver: otherDriverId,
    taxi: '507f1f77bcf86cd799439013',
    dataInicio: '2026-04-11T10:00:00.000Z',
    dataFim: '2026-04-11T14:00:00.000Z'
  });
  const restoreTurnMocks = mockTurnCreateAndFindById(
    { _id: '507f1f77bcf86cd799439078' },
    {
      _id: '507f1f77bcf86cd799439078',
      driver: {
        _id: otherDriverId,
        nome: 'Outro Motorista',
        nif: '123456789'
      },
      taxi: {
        _id: '507f1f77bcf86cd799439013',
        matricula: 'CC-00-DD'
      },
      dataInicio: '2026-04-11T10:00:00.000Z',
      dataFim: '2026-04-11T14:00:00.000Z'
    }
  );

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          driver: otherDriverId,
          taxi: '507f1f77bcf86cd799439013',
          dataInicio: '2026-04-11T10:00:00.000Z',
          dataFim: '2026-04-11T14:00:00.000Z'
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.data.driver.nome, 'Outro Motorista');
    });
  } finally {
    restoreTurnMocks();
    restoreRideFindOne();
    restoreTurnFindOne();
    restoreFindOne();
    restoreReadyState();
  }
});

test('TURN.08 - PUT /api/turns/:id rejeita associar motorista a turno sobreposto', async () => {
  const turnId = '507f1f77bcf86cd799439077';
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindById = mockTurnFindByIdForUpdate({
    _id: turnId,
    driver: '507f1f77bcf86cd799439099',
    taxi: '507f1f77bcf86cd799439012',
    dataInicio: new Date('2026-04-11T06:00:00.000Z'),
    dataFim: new Date('2026-04-11T10:00:00.000Z')
  });
  const restoreTurnFindOne = mockTurnFindOneWithDriverConflict({
    _id: '507f1f77bcf86cd799439088',
    driver: '507f1f77bcf86cd799439099',
    dataInicio: '2026-04-11T10:00:00.000Z',
    dataFim: '2026-04-11T14:00:00.000Z'
  }, {
    dataInicio: '2026-04-11T09:00:00.000Z',
    dataFim: '2026-04-11T11:00:00.000Z',
    excludeId: turnId
  });
  const restoreRideFindOne = mockRideFindOneWithoutConflicts({
    dataInicio: '2026-04-11T09:00:00.000Z',
    dataFim: '2026-04-11T11:00:00.000Z',
    excludeId: turnId
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/turns/${turnId}`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          dataInicio: '2026-04-11T09:00:00.000Z',
          dataFim: '2026-04-11T11:00:00.000Z'
        })
      });

      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Motorista ja possui um turno nesse intervalo.');
    });
  } finally {
    restoreRideFindOne();
    restoreTurnFindOne();
    restoreTurnFindById();
    restoreFindOne();
    restoreReadyState();
  }
});

test('TURN.09 - PUT /api/turns/:id rejeita associar taxi indisponivel ao turno', async () => {
  const turnId = '507f1f77bcf86cd799439077';
  const restoreReadyState = setDatabaseConnected(1);
  const restoreFindOne = mockDriverFindOne({
    _id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    nome: 'Motorista Teste',
    passwordHash: await bcrypt.hash('abc123', 1)
  });
  const restoreTurnFindById = mockTurnFindByIdForUpdate({
    _id: turnId,
    driver: '507f1f77bcf86cd799439099',
    taxi: '507f1f77bcf86cd799439013',
    dataInicio: new Date('2026-04-11T09:00:00.000Z'),
    dataFim: new Date('2026-04-11T11:00:00.000Z')
  });
  const restoreTurnFindOne = mockTurnFindOneSequence([
    expectTaxiConflict({
      _id: '507f1f77bcf86cd799439088',
      taxi: '507f1f77bcf86cd799439012',
      dataInicio: '2026-04-11T10:00:00.000Z',
      dataFim: '2026-04-11T14:00:00.000Z'
    }, {
      taxi: '507f1f77bcf86cd799439012',
      dataInicio: '2026-04-11T09:00:00.000Z',
      dataFim: '2026-04-11T11:00:00.000Z',
      excludeId: turnId
    })
  ]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const token = await loginAndGetToken(baseUrl);
      const response = await fetch(`${baseUrl}/api/turns/${turnId}`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          taxi: '507f1f77bcf86cd799439012'
        })
      });

      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Taxi ja esta em utilizacao nesse intervalo.');
    });
  } finally {
    restoreTurnFindOne();
    restoreTurnFindById();
    restoreFindOne();
    restoreReadyState();
  }
});

test('TURN.03 - POST /api/turns rejeita turno com mais de 8 horas', async () => {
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
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          dataFim: '2026-04-11T18:30:00.000Z'
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Os dados enviados sao invalidos.');
      assert.ok(body.errors.some((message) => /8 horas/i.test(message)));
    });
  } finally {
    restoreFindOne();
    restoreReadyState();
  }
});

test('TURN.03 - POST /api/turns rejeita turno sem dataFim', async () => {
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
      const payload = buildValidPayload();
      delete payload.dataFim;

      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Os dados enviados sao invalidos.');
      assert.ok(body.errors.some((message) => /campo dataFim.*obrigatorio/i.test(message)));
    });
  } finally {
    restoreFindOne();
    restoreReadyState();
  }
});

test('TURN.03 - POST /api/turns rejeita dataInicio posterior a dataFim', async () => {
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
      const response = await fetch(`${baseUrl}/api/turns`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: JSON.stringify(buildValidPayload({
          dataInicio: '2026-04-11T17:00:00.000Z',
          dataFim: '2026-04-11T16:00:00.000Z'
        }))
      });

      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Os dados enviados sao invalidos.');
      assert.ok(body.errors.some((message) => /data de inicio.*anterior.*data de fim/i.test(message)));
    });
  } finally {
    restoreFindOne();
    restoreReadyState();
  }
});
