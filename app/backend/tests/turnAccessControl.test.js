const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const createApp = require('../api/app');
const { getAuthSecret } = require('../api/config/auth');
const Turn = require('../api/models/Turn');

const DRIVER_ID = '507f1f77bcf86cd799439099';
const OTHER_DRIVER_ID = '507f1f77bcf86cd799439198';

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
  }, getAuthSecret());

  return { authorization: `Bearer ${token}` };
}

function mockTurnFind(result = [{ _id: 'turn-1', driver: DRIVER_ID }]) {
  const originalFind = Turn.find;
  let capturedFilter;

  Turn.find = (filter) => {
    capturedFilter = filter;
    return {
      populate() { return this; },
      select: async () => result,
      then(resolve, reject) {
        return Promise.resolve(result).then(resolve, reject);
      },
      catch(reject) {
        return Promise.resolve(result).catch(reject);
      }
    };
  };

  return () => {
    Turn.find = originalFind;
    return capturedFilter;
  };
}

test('[US-00 SEC.14] GET /api/turns permite admin consultar todos os turnos', async () => {
  const restoreFind = mockTurnFind();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns`, {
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
      assert.equal(body.data[0]._id, 'turn-1');
    });
  } finally {
    assert.deepEqual(restoreFind(), {});
  }
});

test('[US-00 SEC.14] GET /api/turns permite gestor consultar todos os turnos', async () => {
  const restoreFind = mockTurnFind();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns`, {
        headers: authHeader({
          id: '507f1f77bcf86cd799439188',
          type: 'gestor',
          role: 'gestor',
          roles: ['gestor']
        })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
    });
  } finally {
    assert.deepEqual(restoreFind(), {});
  }
});

test('[US-00 SEC.14] GET /api/turns limita motorista aos proprios turnos', async () => {
  const restoreFind = mockTurnFind();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
    });
  } finally {
    assert.deepEqual(restoreFind(), { driver: DRIVER_ID });
  }
});

test('[US-00 SEC.14] GET /api/turns bloqueia passageiro', async () => {
  const restoreFind = mockTurnFind();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns`, {
        headers: authHeader({
          id: '507f1f77bcf86cd799439088',
          type: 'passenger',
          role: 'passenger',
          roles: ['passenger']
        })
      });
      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    assert.equal(restoreFind(), undefined);
  }
});

test('[US-00 SEC.14] GET /api/turns/driver/:driverId permite motorista dono', async () => {
  const restoreFind = mockTurnFind([{ _id: 'turn-own', driver: DRIVER_ID }]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns/driver/${DRIVER_ID}`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data[0]._id, 'turn-own');
    });
  } finally {
    assert.deepEqual(restoreFind(), { driver: DRIVER_ID });
  }
});

test('[US-00 SEC.14] GET /api/turns/driver/:driverId bloqueia outro motorista', async () => {
  const restoreFind = mockTurnFind();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns/driver/${OTHER_DRIVER_ID}`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    assert.equal(restoreFind(), undefined);
  }
});

test('[US-00 SEC.14] GET /api/turns/driver/:driverId permite gestor consultar qualquer motorista', async () => {
  const restoreFind = mockTurnFind([{ _id: 'turn-other', driver: OTHER_DRIVER_ID }]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns/driver/${OTHER_DRIVER_ID}`, {
        headers: authHeader({
          id: '507f1f77bcf86cd799439188',
          type: 'gestor',
          role: 'gestor',
          roles: ['gestor']
        })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data[0]._id, 'turn-other');
    });
  } finally {
    assert.deepEqual(restoreFind(), { driver: OTHER_DRIVER_ID });
  }
});
