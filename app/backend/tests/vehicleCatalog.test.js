const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const createApp = require('../api/app');
const VehicleBrand = require('../api/models/VehicleBrand');
const VehicleModel = require('../api/models/VehicleModel');

const AUTH_SECRET = process.env.JWT_SECRET || process.env.AUTH_SECRET || 'dev-secret-change-me';
const BRAND_ID = '507f1f77bcf86cd799439120';
const MODEL_ID = '507f1f77bcf86cd799439121';

async function withServer(app, run) {
  const server = app.listen(0);
  try {
    const port = server.address().port;
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function authHeader(role = 'admin') {
  const token = jwt.sign({
    id: '507f1f77bcf86cd799439099',
    nif: '123456789',
    type: role,
    role,
    roles: [role]
  }, AUTH_SECRET);

  return { authorization: `Bearer ${token}` };
}

function mockBrandFind(result) {
  const original = VehicleBrand.find;
  let receivedSort = null;
  VehicleBrand.find = () => ({
    sort(sort) {
      receivedSort = sort;
      return this;
    },
    lean: async () => result
  });
  return () => {
    VehicleBrand.find = original;
    return receivedSort;
  };
}

function mockModelFind(result) {
  const original = VehicleModel.find;
  let receivedFilter = null;
  VehicleModel.find = (filter) => {
    receivedFilter = filter;
    return {
      populate() { return this; },
      sort() { return this; },
      lean: async () => result
    };
  };
  return () => {
    VehicleModel.find = original;
    return receivedFilter;
  };
}

function mockFindOne(Model, result) {
  const original = Model.findOne;
  Model.findOne = () => ({
    lean: async () => result
  });
  return () => { Model.findOne = original; };
}

function mockBrandFindById(result) {
  const original = VehicleBrand.findById;
  VehicleBrand.findById = () => ({
    lean: async () => result
  });
  return () => { VehicleBrand.findById = original; };
}

function mockSave(Model, id) {
  const original = Model.prototype.save;
  let saveCalled = false;
  Model.prototype.save = async function () {
    saveCalled = true;
    this._id = id;
    return this;
  };
  return () => {
    Model.prototype.save = original;
    return saveCalled;
  };
}

test('[US-03 TAXI.01] GET /api/vehicle-brands lista marcas autenticadas', async () => {
  const restoreFind = mockBrandFind([{ _id: BRAND_ID, name: 'Toyota' }]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/vehicle-brands`, {
        headers: authHeader('driver')
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.deepEqual(body.data, [{ _id: BRAND_ID, name: 'Toyota' }]);
    });
  } finally {
    restoreFind();
  }
});

test('[US-03 TAXI.01] POST /api/vehicle-brands cria marca com admin', async () => {
  const restoreFindOne = mockFindOne(VehicleBrand, null);
  const restoreSave = mockSave(VehicleBrand, BRAND_ID);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/vehicle-brands`, {
        method: 'POST',
        headers: { ...authHeader('admin'), 'content-type': 'application/json' },
        body: JSON.stringify({ name: '  Toyota  ' })
      });
      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.name, 'Toyota');
      assert.equal(body.normalizedName, 'toyota');
    });
  } finally {
    assert.equal(restoreSave(), true);
    restoreFindOne();
  }
});

test('[US-03 TAXI.01] POST /api/vehicle-brands rejeita duplicados obvios', async () => {
  const restoreFindOne = mockFindOne(VehicleBrand, { _id: BRAND_ID, normalizedName: 'toyota' });
  const restoreSave = mockSave(VehicleBrand, BRAND_ID);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/vehicle-brands`, {
        method: 'POST',
        headers: { ...authHeader('admin'), 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Toyota' })
      });
      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.message, 'Marca de veiculo ja existe.');
    });
  } finally {
    assert.equal(restoreSave(), false);
    restoreFindOne();
  }
});

test('[US-03 TAXI.01] POST /api/vehicle-brands bloqueia motorista', async () => {
  const restoreFindOne = mockFindOne(VehicleBrand, null);
  const restoreSave = mockSave(VehicleBrand, BRAND_ID);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/vehicle-brands`, {
        method: 'POST',
        headers: { ...authHeader('driver'), 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Toyota' })
      });
      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    assert.equal(restoreSave(), false);
    restoreFindOne();
  }
});

test('[US-03 TAXI.01] POST /api/vehicle-models cria modelo associado a marca com gestor', async () => {
  const restoreBrandFindById = mockBrandFindById({ _id: BRAND_ID, name: 'Toyota' });
  const restoreModelFindOne = mockFindOne(VehicleModel, null);
  const restoreSave = mockSave(VehicleModel, MODEL_ID);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/vehicle-models`, {
        method: 'POST',
        headers: { ...authHeader('gestor'), 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Corolla', brand: BRAND_ID })
      });
      const body = await response.json();

      assert.equal(response.status, 201);
      assert.equal(body.name, 'Corolla');
      assert.equal(body.normalizedName, 'corolla');
      assert.equal(body.brand, BRAND_ID);
    });
  } finally {
    assert.equal(restoreSave(), true);
    restoreModelFindOne();
    restoreBrandFindById();
  }
});

test('[US-03 TAXI.01] POST /api/vehicle-models rejeita modelo sem marca', async () => {
  const restoreSave = mockSave(VehicleModel, MODEL_ID);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/vehicle-models`, {
        method: 'POST',
        headers: { ...authHeader('admin'), 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Corolla' })
      });
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.message, 'Marca obrigatoria para criar modelo.');
    });
  } finally {
    assert.equal(restoreSave(), false);
  }
});

test('[US-03 TAXI.01] POST /api/vehicle-models rejeita modelo duplicado na mesma marca', async () => {
  const restoreBrandFindById = mockBrandFindById({ _id: BRAND_ID, name: 'Toyota' });
  const restoreModelFindOne = mockFindOne(VehicleModel, { _id: MODEL_ID, brand: BRAND_ID, normalizedName: 'corolla' });
  const restoreSave = mockSave(VehicleModel, MODEL_ID);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/vehicle-models`, {
        method: 'POST',
        headers: { ...authHeader('admin'), 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Corolla', brand: BRAND_ID })
      });
      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.message, 'Modelo de veiculo ja existe para esta marca.');
    });
  } finally {
    assert.equal(restoreSave(), false);
    restoreModelFindOne();
    restoreBrandFindById();
  }
});

test('[US-03 TAXI.01] GET /api/vehicle-models lista modelos e permite filtro por marca', async () => {
  const restoreFind = mockModelFind([{ _id: MODEL_ID, name: 'Corolla', brand: { _id: BRAND_ID, name: 'Toyota' } }]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/vehicle-models?brand=${BRAND_ID}`, {
        headers: authHeader('driver')
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.data[0].name, 'Corolla');
    });
  } finally {
    assert.deepEqual(restoreFind(), { brand: BRAND_ID });
  }
});
