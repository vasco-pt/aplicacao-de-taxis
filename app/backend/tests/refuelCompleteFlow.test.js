const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const createApp = require('../api/app');
const Refuel = require('../api/models/Refuel');
const Taxi = require('../api/models/Taxi');
const Turn = require('../api/models/Turn');

const AUTH_SECRET = process.env.JWT_SECRET || process.env.AUTH_SECRET || 'dev-secret-change-me';
const TAXI_ID = '507f1f77bcf86cd799439020';
const DRIVER_ID = '507f1f77bcf86cd799439099';
const OTHER_DRIVER_ID = '507f1f77bcf86cd799439098';
const TURN_ID = '507f1f77bcf86cd799439031';

async function withServer(app, run) {
  const server = app.listen(0);
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function authHeader(payload = {}) {
  const token = jwt.sign({
    id: DRIVER_ID,
    driverId: DRIVER_ID,
    nif: '123456789',
    type: 'driver',
    role: 'driver',
    roles: ['driver'],
    ...payload
  }, AUTH_SECRET);

  return { authorization: `Bearer ${token}` };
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

function mockRefuelFind(result) {
  const original = Refuel.find;
  const calls = [];
  Refuel.find = (filter) => {
    calls.push(filter);
    return {
      sort(sortSpec) {
        calls.push({ sort: sortSpec });
        return this;
      },
      populate() {
        return Promise.resolve(result);
      }
    };
  };
  return {
    calls,
    restore: () => { Refuel.find = original; }
  };
}

test('[US-13 REFUEL.07] modelo Refuel guarda dataInicio/dataFim e rejeita fim anterior ao inicio', () => {
  const valid = new Refuel({
    taxi: TAXI_ID,
    tipo_combustivel: 'Gasolina',
    quantidade: 20,
    custo_total: 38,
    quilometragem_atual: 50000,
    dataInicio: new Date('2026-05-31T10:00:00Z'),
    dataFim: new Date('2026-05-31T10:20:00Z')
  });
  assert.equal(valid.validateSync(), undefined);

  const invalid = new Refuel({
    taxi: TAXI_ID,
    tipo_combustivel: 'Gasolina',
    quantidade: 20,
    custo_total: 38,
    quilometragem_atual: 50000,
    dataInicio: new Date('2026-05-31T10:20:00Z'),
    dataFim: new Date('2026-05-31T10:00:00Z')
  });
  const error = invalid.validateSync();
  assert.ok(error.errors.dataFim);
});

test('[US-13 REFUEL.07] POST /api/refuels rejeita turno sem taxi associado', async () => {
  const restoreTurn = mockTurnFindById({ _id: TURN_ID, driver: DRIVER_ID });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { ...authHeader(), 'content-type': 'application/json' },
        body: JSON.stringify({
          turn: TURN_ID,
          tipo_combustivel: 'Gasolina',
          quantidade: 20,
          quilometragem_atual: 50000
        })
      });
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.match(body.message, /nao tem taxi/i);
    });
  } finally {
    restoreTurn();
  }
});

test('[US-13 REFUEL.07] POST /api/refuels rejeita abastecimento fora do intervalo do turno', async () => {
  const restoreTaxi = mockTaxiFindById({ _id: TAXI_ID, tipo_motor: 'combustao', quilometragem_atual: 49000 });
  const restoreTurn = mockTurnFindById({
    _id: TURN_ID,
    taxi: TAXI_ID,
    driver: DRIVER_ID,
    dataInicio: new Date('2026-05-31T10:00:00Z'),
    dataFim: new Date('2026-05-31T18:00:00Z')
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/refuels`, {
        method: 'POST',
        headers: { ...authHeader(), 'content-type': 'application/json' },
        body: JSON.stringify({
          taxi: TAXI_ID,
          turn: TURN_ID,
          tipo_combustivel: 'Gasolina',
          quantidade: 20,
          quilometragem_atual: 50000,
          dataInicio: '2026-05-31T09:30:00.000Z',
          dataFim: '2026-05-31T10:10:00.000Z'
        })
      });
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.match(body.message, /dentro do intervalo do turno/i);
    });
  } finally {
    restoreTurn();
    restoreTaxi();
  }
});

test('[US-13 REFUEL.09] GET /api/refuels/taxi/:taxiId valida taxi, filtra motorista e ordena historico', async () => {
  const refuels = [{
    _id: 'refuel-1',
    taxi: TAXI_ID,
    driver: DRIVER_ID,
    dataInicio: '2026-05-31T12:00:00.000Z',
    dataFim: '2026-05-31T12:15:00.000Z',
    quantidade: 20,
    unidade_energia: 'litros',
    custo_total: 38,
    quilometragem_atual: 50000,
    tipo_combustivel: 'Gasolina',
    turn: TURN_ID
  }];
  const restoreTaxi = mockTaxiFindById({ _id: TAXI_ID, matricula: 'AA-11-AA' });
  const refuelMock = mockRefuelFind(refuels);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/refuels/taxi/${TAXI_ID}`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.count, 1);
      assert.equal(body.data[0].dataInicio, refuels[0].dataInicio);
      assert.equal(body.data[0].unidade_energia, 'litros');
      assert.deepEqual(refuelMock.calls[0], { taxi: TAXI_ID, driver: DRIVER_ID });
      assert.deepEqual(refuelMock.calls[1], { sort: { dataInicio: -1, data: -1, createdAt: -1 } });
    });
  } finally {
    refuelMock.restore();
    restoreTaxi();
  }
});

test('[US-13 REFUEL.09] GET /api/taxis/:taxiId/refuels permite gestor consultar qualquer taxi', async () => {
  const restoreTaxi = mockTaxiFindById({ _id: TAXI_ID, matricula: 'AA-11-AA' });
  const refuelMock = mockRefuelFind([]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/taxis/${TAXI_ID}/refuels`, {
        headers: authHeader({
          id: OTHER_DRIVER_ID,
          driverId: undefined,
          type: 'gestor',
          role: 'gestor',
          roles: ['gestor']
        })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.count, 0);
      assert.deepEqual(refuelMock.calls[0], { taxi: TAXI_ID });
    });
  } finally {
    refuelMock.restore();
    restoreTaxi();
  }
});

test('[US-13 REFUEL.09] GET /api/refuels/taxi/:taxiId devolve 404 para taxi inexistente', async () => {
  const restoreTaxi = mockTaxiFindById(null);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/refuels/taxi/${TAXI_ID}`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 404);
      assert.equal(body.success, false);
      assert.match(body.message, /taxi nao encontrado/i);
    });
  } finally {
    restoreTaxi();
  }
});
