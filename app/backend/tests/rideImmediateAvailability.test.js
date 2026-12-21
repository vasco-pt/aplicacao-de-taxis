const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const createApp = require('../api/app');
const Driver = require('../api/models/Driver');
const Passenger = require('../api/models/Passenger');
const Admin = require('../api/models/Admin');
const Manager = require('../api/models/Manager');
const Ride = require('../api/models/Ride');
const Turn = require('../api/models/Turn');
const wsService = require('../api/services/wsService');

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

function mockModelFindOne(Model, resolver) {
  const originalFindOne = Model.findOne;

  Model.findOne = (filter) => ({
    select() {
      return {
        lean: async () => resolver(filter)
      };
    },
    lean: async () => resolver(filter)
  });

  return () => {
    Model.findOne = originalFindOne;
  };
}

function mockAuthUsers({ driver, passenger }) {
  const restoreDriverFindOne = mockModelFindOne(Driver, (filter) => (
    filter?.nif === driver.nif ? driver : null
  ));
  const restorePassengerFindOne = mockModelFindOne(Passenger, (filter) => (
    filter?.nif === passenger.nif ? passenger : null
  ));
  const restoreAdminFindOne = mockModelFindOne(Admin, () => null);
  const restoreManagerFindOne = mockModelFindOne(Manager, () => null);

  return () => {
    restoreManagerFindOne();
    restoreAdminFindOne();
    restorePassengerFindOne();
    restoreDriverFindOne();
  };
}

function createRideQuery(getResult, onFilter) {
  return (filter) => {
    onFilter?.(filter);

    return {
      populate() {
        return this;
      },
      select() {
        return Promise.resolve(getResult());
      }
    };
  };
}

async function login(baseUrl, nif, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json'
    },
    body: JSON.stringify({ nif, password })
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(typeof body.token, 'string');

  return body.token;
}

function buildRidePayload() {
  return {
    passenger: ['507f1f77bcf86cd799439021'],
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
    km: 7.2
  };
}

test('[US-00 TST.18] viagem criada por passageiro fica imediatamente disponivel para motorista', async () => {
  const rideId = '507f1f77bcf86cd799439055';
  const passengerId = '507f1f77bcf86cd799439021';
  const driverId = '507f1f77bcf86cd799439011';
  const restoreReadyState = setDatabaseConnected(1);
  const restoreAuthUsers = mockAuthUsers({
    passenger: {
      _id: passengerId,
      nif: '223456789',
      nome: 'Passageiro Teste',
      passwordHash: await bcrypt.hash('pass123', 1)
    },
    driver: {
      _id: driverId,
      nif: '123456789',
      nome: 'Motorista Teste',
      passwordHash: await bcrypt.hash('driver123', 1)
    }
  });

  const originalRideCreate = Ride.create;
  const originalRideFindById = Ride.findById;
  const originalRideFind = Ride.find;
  const originalTurnFindById = Turn.findById;
  const originalBroadcast = wsService.broadcast;

  let persistedRide = null;
  let capturedDriverFilter = null;
  const broadcasts = [];

  Turn.findById = () => ({
    select() {
      return Promise.resolve(null);
    }
  });

  Ride.create = async (payload) => {
    persistedRide = {
      _id: rideId,
      ...payload,
      status: 'pending',
      driver: payload.driver ?? null,
      acceptedBy: payload.acceptedBy ?? null
    };

    return { _id: rideId };
  };

  Ride.findById = () => ({
    populate() {
      return this;
    },
    select() {
      return Promise.resolve(persistedRide);
    }
  });

  Ride.find = createRideQuery(() => [persistedRide], (filter) => {
    capturedDriverFilter = filter;
  });

  wsService.broadcast = (event, data) => {
    broadcasts.push({ event, data });
  };

  try {
    await withServer(createApp(), async (baseUrl) => {
      const passengerToken = await login(baseUrl, '223456789', 'pass123');
      const createResponse = await fetch(`${baseUrl}/api/rides`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${passengerToken}`
        },
        body: JSON.stringify(buildRidePayload())
      });
      const createdRide = await createResponse.json();

      assert.equal(createResponse.status, 201);
      assert.equal(createdRide._id, rideId);
      assert.equal(createdRide.status, 'pending');
      assert.equal(createdRide.driver, null);
      assert.equal(createdRide.acceptedBy, null);
      assert.deepEqual(broadcasts, [
        {
          event: 'ride:created',
          data: { id: rideId, status: 'pending' }
        }
      ]);

      const driverToken = await login(baseUrl, '123456789', 'driver123');
      const listResponse = await fetch(`${baseUrl}/api/rides`, {
        headers: {
          authorization: `Bearer ${driverToken}`
        }
      });
      const rides = await listResponse.json();

      assert.equal(listResponse.status, 200);
      assert.equal(Array.isArray(rides), true);
      assert.equal(rides.length, 1);
      assert.equal(rides[0]._id, rideId);
      assert.equal(rides[0].status, 'pending');
      assert.equal(rides[0].driver, null);
      assert.equal(rides[0].acceptedBy, null);
      assert.deepEqual(capturedDriverFilter, {
        $or: [
          { driver: driverId },
          { status: 'pending', driver: null, acceptedBy: null },
          { passenger: driverId }
        ]
      });
    });
  } finally {
    wsService.broadcast = originalBroadcast;
    Ride.find = originalRideFind;
    Ride.findById = originalRideFindById;
    Ride.create = originalRideCreate;
    Turn.findById = originalTurnFindById;
    restoreAuthUsers();
    restoreReadyState();
  }
});
