const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const createApp = require('../api/app');
const Driver = require('../api/models/Driver');
const Invoice = require('../api/models/Invoice');
const Refuel = require('../api/models/Refuel');
const Ride = require('../api/models/Ride');
const Taxi = require('../api/models/Taxi');
const Turn = require('../api/models/Turn');

const AUTH_SECRET = process.env.JWT_SECRET || process.env.AUTH_SECRET || 'dev-secret-change-me';
const DRIVER_ID = '507f1f77bcf86cd799439011';
const OTHER_DRIVER_ID = '507f1f77bcf86cd799439099';
const INVOICE_ID = '507f1f77bcf86cd799439066';
const REFUEL_ID = '507f1f77bcf86cd799439030';
const RIDE_ID = '507f1f77bcf86cd799439055';
const TAXI_ID = '507f1f77bcf86cd799439020';
const TURN_ID = '507f1f77bcf86cd799439031';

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

function authHeader(payload = {}) {
  const token = jwt.sign({
    id: DRIVER_ID,
    nif: '123456789',
    type: 'driver',
    role: 'driver',
    ...payload
  }, AUTH_SECRET);

  return { authorization: `Bearer ${token}` };
}

function mockInvoiceFindByDriver(result = [{ _id: INVOICE_ID, ride: { driver: DRIVER_ID } }]) {
  const originalFind = Invoice.find;
  const originalRideFind = Ride.find;
  let capturedMatch;
  let capturedInvoiceFilter;

  Ride.find = (match) => {
    capturedMatch = match;
    return {
      select() {
        return {
          lean: async () => [{ _id: RIDE_ID }]
        };
      }
    };
  };

  Invoice.find = (filter) => {
    capturedInvoiceFilter = filter;
    return {
      populate: async () => {
        return result;
      }
    };
  };

  return () => {
    Ride.find = originalRideFind;
    Invoice.find = originalFind;
    return { rideMatch: capturedMatch, invoiceFilter: capturedInvoiceFilter };
  };
}

function mockInvoiceFindById(result) {
  const originalFindById = Invoice.findById;

  Invoice.findById = () => ({
    populate: async () => result
  });

  return () => {
    Invoice.findById = originalFindById;
  };
}

function mockRideFindByIdForPopulate(result) {
  const originalFindById = Ride.findById;

  Ride.findById = () => ({
    populate: async () => result
  });

  return () => {
    Ride.findById = originalFindById;
  };
}

test('[SEC] /api/test-write exige autenticacao', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/test-write`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'probe' })
    });

    assert.equal(response.status, 401);
  });
});

test('[US-14 SEC.01] frontend e servido com Content-Security-Policy ativa', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/`);
    const csp = response.headers.get('content-security-policy') || '';

    assert.equal(response.status, 200);
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /default-src \*/);
  });
});

test('[SEC] motorista nao pode atualizar outro motorista', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/drivers/${OTHER_DRIVER_ID}`, {
      method: 'PUT',
      headers: {
        ...authHeader(),
        'content-type': 'application/json'
      },
      body: JSON.stringify({ nome: 'Intruso' })
    });

    assert.equal(response.status, 403);
  });
});

test('[SEC] admin nao pode apagar motorista com turnos, viagens ou abastecimentos associados', async () => {
  const restoreDb = setDatabaseConnected(1);
  const originalDriverFindById = Driver.findById;
  const originalDriverFindByIdAndDelete = Driver.findByIdAndDelete;
  const originalTurnFindOne = Turn.findOne;
  const originalRideFindOne = Ride.findOne;
  const originalTurnExists = Turn.exists;
  const originalRideExists = Ride.exists;
  const originalRefuelExists = Refuel.exists;
  let deleteCalled = false;

  Driver.findById = () => ({
    lean: async () => ({ _id: DRIVER_ID })
  });
  Driver.findByIdAndDelete = async () => {
    deleteCalled = true;
    return {};
  };
  Turn.findOne = () => ({
    lean: async () => null
  });
  Ride.findOne = () => ({
    lean: async () => null
  });
  Turn.exists = async () => ({ _id: TURN_ID });
  Ride.exists = async () => null;
  Refuel.exists = async () => null;

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/drivers/${DRIVER_ID}`, {
        method: 'DELETE',
        headers: authHeader({
          id: '507f1f77bcf86cd799439088',
          type: 'admin',
          role: 'admin',
          roles: ['admin']
        })
      });
      const body = await response.json();

      assert.equal(response.status, 409);
      assert.match(body.message, /turnos, viagens ou abastecimentos/i);
      assert.equal(deleteCalled, false);
    });
  } finally {
    Refuel.exists = originalRefuelExists;
    Ride.exists = originalRideExists;
    Turn.exists = originalTurnExists;
    Ride.findOne = originalRideFindOne;
    Turn.findOne = originalTurnFindOne;
    Driver.findByIdAndDelete = originalDriverFindByIdAndDelete;
    Driver.findById = originalDriverFindById;
    restoreDb();
  }
});

test('[SEC] motorista nao pode apagar viagem de outro motorista', async () => {
  const restoreDb = setDatabaseConnected(1);
  const originalFindById = Ride.findById;
  const originalFindByIdAndDelete = Ride.findByIdAndDelete;
  let deleteCalled = false;

  Ride.findById = async () => ({
    _id: RIDE_ID,
    driver: OTHER_DRIVER_ID,
    acceptedBy: OTHER_DRIVER_ID
  });
  Ride.findByIdAndDelete = async () => {
    deleteCalled = true;
    return {};
  };

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/rides/${RIDE_ID}`, {
        method: 'DELETE',
        headers: authHeader()
      });

      assert.equal(response.status, 403);
      assert.equal(deleteCalled, false);
    });
  } finally {
    Ride.findByIdAndDelete = originalFindByIdAndDelete;
    Ride.findById = originalFindById;
    restoreDb();
  }
});

test('[SEC] motorista nao admin nao pode apagar taxi', async () => {
  const originalFindByIdAndDelete = Taxi.findByIdAndDelete;
  let deleteCalled = false;

  Taxi.findByIdAndDelete = async () => {
    deleteCalled = true;
    return {};
  };

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/taxis/${TAXI_ID}`, {
        method: 'DELETE',
        headers: authHeader()
      });

      assert.equal(response.status, 403);
      assert.equal(deleteCalled, false);
    });
  } finally {
    Taxi.findByIdAndDelete = originalFindByIdAndDelete;
  }
});

test('[SEC] admin nao pode apagar taxi com turnos, viagens ou abastecimentos associados', async () => {
  const originalTaxiFindById = Taxi.findById;
  const originalTaxiFindByIdAndDelete = Taxi.findByIdAndDelete;
  const originalTurnExists = Turn.exists;
  const originalRideExists = Ride.exists;
  const originalRefuelExists = Refuel.exists;
  let deleteCalled = false;

  Taxi.findById = async () => ({ _id: TAXI_ID });
  Taxi.findByIdAndDelete = async () => {
    deleteCalled = true;
    return {};
  };
  Turn.exists = async () => ({ _id: TURN_ID });
  Ride.exists = async () => null;
  Refuel.exists = async () => null;

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/taxis/${TAXI_ID}`, {
        method: 'DELETE',
        headers: authHeader({
          id: '507f1f77bcf86cd799439088',
          type: 'admin',
          role: 'admin',
          roles: ['admin']
        })
      });
      const body = await response.json();

      assert.equal(response.status, 409);
      assert.match(body.message, /turnos, viagens ou abastecimentos/i);
      assert.equal(deleteCalled, false);
    });
  } finally {
    Refuel.exists = originalRefuelExists;
    Ride.exists = originalRideExists;
    Turn.exists = originalTurnExists;
    Taxi.findByIdAndDelete = originalTaxiFindByIdAndDelete;
    Taxi.findById = originalTaxiFindById;
  }
});

test('[SEC] motorista nao pode apagar turno de outro motorista', async () => {
  const originalFindById = Turn.findById;
  const originalFindByIdAndDelete = Turn.findByIdAndDelete;
  let deleteCalled = false;

  Turn.findById = async () => ({
    _id: TURN_ID,
    driver: OTHER_DRIVER_ID
  });
  Turn.findByIdAndDelete = async () => {
    deleteCalled = true;
    return {};
  };

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns/${TURN_ID}`, {
        method: 'DELETE',
        headers: authHeader()
      });

      assert.equal(response.status, 403);
      assert.equal(deleteCalled, false);
    });
  } finally {
    Turn.findByIdAndDelete = originalFindByIdAndDelete;
    Turn.findById = originalFindById;
  }
});

test('[SEC] admin nao pode apagar turno com viagens ou abastecimentos associados', async () => {
  const originalFindById = Turn.findById;
  const originalFindByIdAndDelete = Turn.findByIdAndDelete;
  const originalRideCountDocuments = Ride.countDocuments;
  const originalRefuelCountDocuments = Refuel.countDocuments;
  let deleteCalled = false;

  Turn.findById = async () => ({
    _id: TURN_ID,
    driver: DRIVER_ID
  });
  Turn.findByIdAndDelete = async () => {
    deleteCalled = true;
    return {};
  };
  Ride.countDocuments = async () => 1;
  Refuel.countDocuments = async () => 0;

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/turns/${TURN_ID}`, {
        method: 'DELETE',
        headers: authHeader({
          id: '507f1f77bcf86cd799439088',
          type: 'admin',
          role: 'admin',
          roles: ['admin']
        })
      });
      const body = await response.json();

      assert.equal(response.status, 409);
      assert.match(body.message, /viagens ou abastecimentos/i);
      assert.equal(deleteCalled, false);
    });
  } finally {
    Refuel.countDocuments = originalRefuelCountDocuments;
    Ride.countDocuments = originalRideCountDocuments;
    Turn.findByIdAndDelete = originalFindByIdAndDelete;
    Turn.findById = originalFindById;
  }
});

test('[SEC] motorista nao pode apagar fatura de viagem alheia', async () => {
  const originalFindById = Invoice.findById;
  const originalFindByIdAndDelete = Invoice.findByIdAndDelete;
  let deleteCalled = false;

  Invoice.findById = () => ({
    populate: async () => ({
      _id: INVOICE_ID,
      ride: {
        driver: OTHER_DRIVER_ID,
        acceptedBy: OTHER_DRIVER_ID
      }
    })
  });
  Invoice.findByIdAndDelete = async () => {
    deleteCalled = true;
    return {};
  };

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/${INVOICE_ID}`, {
        method: 'DELETE',
        headers: authHeader()
      });

      assert.equal(response.status, 403);
      assert.equal(deleteCalled, false);
    });
  } finally {
    Invoice.findByIdAndDelete = originalFindByIdAndDelete;
    Invoice.findById = originalFindById;
  }
});

test('[SEC] motorista nao pode criar fatura manualmente pela API', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/invoices`, {
      method: 'POST',
      headers: {
        ...authHeader(),
        'content-type': 'application/json'
      },
      body: JSON.stringify({ ride: RIDE_ID, tipo_fatura: 'Simplificada' })
    });
    const body = await response.json();

    assert.equal(response.status, 403);
    assert.equal(body.success, false);
    assert.equal(body.message, 'Nao tem permissoes para esta acao.');
  });
});

test('[SEC] passageiro nao pode criar fatura para viagem alheia', async () => {
  const restoreRideFindById = mockRideFindByIdForPopulate({
    _id: RIDE_ID,
    passenger: [{ _id: '507f1f77bcf86cd799439066' }]
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices`, {
        method: 'POST',
        headers: {
          ...authHeader({
            id: '507f1f77bcf86cd799439077',
            passengerId: '507f1f77bcf86cd799439077',
            type: 'passenger',
            role: 'passenger',
            roles: ['passenger']
          }),
          'content-type': 'application/json'
        },
        body: JSON.stringify({ ride: RIDE_ID, tipo_fatura: 'Simplificada' })
      });
      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    restoreRideFindById();
  }
});

test('[US-00 SEC.15] admin pode consultar faturas de qualquer motorista', async () => {
  const restoreFind = mockInvoiceFindByDriver([{ _id: INVOICE_ID, ride: { driver: OTHER_DRIVER_ID } }]);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/driver/${OTHER_DRIVER_ID}`, {
        headers: authHeader({
          id: '507f1f77bcf86cd799439088',
          type: 'admin',
          role: 'admin',
          roles: ['admin']
        })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data[0]._id, INVOICE_ID);
    });
  } finally {
    assert.deepEqual(restoreFind(), {
      rideMatch: {
        $or: [
          { driver: OTHER_DRIVER_ID },
          { acceptedBy: OTHER_DRIVER_ID }
        ]
      },
      invoiceFilter: { ride: { $in: [RIDE_ID] } }
    });
  }
});

test('[US-00 SEC.15] motorista pode consultar as proprias faturas', async () => {
  const restoreFind = mockInvoiceFindByDriver();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/driver/${DRIVER_ID}`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data[0]._id, INVOICE_ID);
    });
  } finally {
    assert.deepEqual(restoreFind(), {
      rideMatch: {
        $or: [
          { driver: DRIVER_ID },
          { acceptedBy: DRIVER_ID }
        ]
      },
      invoiceFilter: { ride: { $in: [RIDE_ID] } }
    });
  }
});

test('[US-00 SEC.15] motorista nao pode consultar faturas de outro motorista', async () => {
  const restoreFind = mockInvoiceFindByDriver();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/driver/${OTHER_DRIVER_ID}`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    assert.deepEqual(restoreFind(), {
      rideMatch: undefined,
      invoiceFilter: undefined
    });
  }
});

test('[US-00 SEC.15] passageiro nao pode consultar faturas por motorista', async () => {
  const restoreFind = mockInvoiceFindByDriver();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/driver/${DRIVER_ID}`, {
        headers: authHeader({
          id: '507f1f77bcf86cd799439077',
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
    assert.deepEqual(restoreFind(), {
      rideMatch: undefined,
      invoiceFilter: undefined
    });
  }
});

test('[US-00 SEC.15] consulta de faturas por motorista exige autenticacao', async () => {
  await withServer(createApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/invoices/driver/${DRIVER_ID}`);

    assert.equal(response.status, 401);
  });
});

test('[US-00 SEC.15] motorista ve apenas as proprias faturas em GET /api/invoices', async () => {
  const restoreFind = mockInvoiceFindByDriver();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data[0]._id, INVOICE_ID);
    });
  } finally {
    assert.deepEqual(restoreFind(), {
      rideMatch: {
        $or: [
          { driver: DRIVER_ID },
          { acceptedBy: DRIVER_ID }
        ]
      },
      invoiceFilter: { ride: { $in: [RIDE_ID] } }
    });
  }
});

test('[US-00 SEC.15] motorista nao pode consultar fatura avulsa de outro motorista', async () => {
  const restoreFindById = mockInvoiceFindById({
    _id: INVOICE_ID,
    ride: {
      driver: OTHER_DRIVER_ID,
      acceptedBy: OTHER_DRIVER_ID
    }
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/${INVOICE_ID}`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.success, false);
      assert.equal(body.message, 'Nao tem permissoes para esta acao.');
    });
  } finally {
    restoreFindById();
  }
});

test('[US-00 SEC.15] filtro por taxi para motorista devolve apenas as proprias faturas', async () => {
  const restoreFind = mockInvoiceFindByDriver();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/taxi/${TAXI_ID}`, {
        headers: authHeader()
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data[0]._id, INVOICE_ID);
    });
  } finally {
    assert.deepEqual(restoreFind(), {
      rideMatch: {
        taxi: TAXI_ID,
        $or: [
          { driver: DRIVER_ID },
          { acceptedBy: DRIVER_ID }
        ]
      },
      invoiceFilter: { ride: { $in: [RIDE_ID] } }
    });
  }
});

test('[SEC] motorista nao pode apagar abastecimento de turno alheio', async () => {
  const originalRefuelFindById = Refuel.findById;
  const originalRefuelFindByIdAndDelete = Refuel.findByIdAndDelete;
  const originalTurnFindById = Turn.findById;
  let deleteCalled = false;

  Refuel.findById = () => ({
    select: async () => ({
      _id: REFUEL_ID,
      turn: TURN_ID
    })
  });
  Refuel.findByIdAndDelete = async () => {
    deleteCalled = true;
    return {};
  };
  Turn.findById = () => ({
    select: async () => ({
      _id: TURN_ID,
      driver: OTHER_DRIVER_ID
    })
  });

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/refuels/${REFUEL_ID}`, {
        method: 'DELETE',
        headers: authHeader()
      });

      assert.equal(response.status, 403);
      assert.equal(deleteCalled, false);
    });
  } finally {
    Turn.findById = originalTurnFindById;
    Refuel.findByIdAndDelete = originalRefuelFindByIdAndDelete;
    Refuel.findById = originalRefuelFindById;
  }
});
