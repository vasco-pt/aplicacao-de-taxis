const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

const createApp = require('../api/app');
const { getAuthSecret } = require('../api/config/auth');
const Ride = require('../api/models/Ride');
const Turn = require('../api/models/Turn');

const DRIVER_ID = '507f1f77bcf86cd799439099';
const OTHER_DRIVER_ID = '507f1f77bcf86cd799439198';
const PASSENGER_ID = '507f1f77bcf86cd799439088';
const OTHER_PASSENGER_ID = '507f1f77bcf86cd799439188';
const TAXI_ID = '507f1f77bcf86cd799439012';
const OTHER_TAXI_ID = '507f1f77bcf86cd799439013';
const RIDE_ID = '507f1f77bcf86cd799439055';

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

function makeToken(payload = {}) {
  return jwt.sign({
    id: DRIVER_ID,
    nif: '123456789',
    type: 'driver',
    role: 'driver',
    roles: ['driver'],
    ...payload
  }, getAuthSecret());
}

function authHeader(payload = {}) {
  return { authorization: `Bearer ${makeToken(payload)}` };
}

function mockActiveTurnsForDrivers() {
  const originalFindOne = Turn.findOne;
  const queries = [];

  Turn.findOne = async (query) => {
    queries.push(query);

    if (query.driver === DRIVER_ID) {
      return { _id: '507f1f77bcf86cd799439077', taxi: TAXI_ID };
    }

    if (query.driver === OTHER_DRIVER_ID) {
      return { _id: '507f1f77bcf86cd799439078', taxi: OTHER_TAXI_ID };
    }

    return null;
  };

  return () => {
    Turn.findOne = originalFindOne;
    return queries;
  };
}

function mockConcurrentRideAcceptance() {
  const originalFindById = Ride.findById;
  const originalCountDocuments = Ride.countDocuments;
  const originalFindOneAndUpdate = Ride.findOneAndUpdate;
  let acceptedBy = null;

  Ride.findById = (id) => {
    assert.equal(id, RIDE_ID);

    return {
      populate() { return this; },
      select: async () => ({
        _id: RIDE_ID,
        status: acceptedBy ? 'accepted' : 'pending',
        acceptedBy: acceptedBy ? { _id: acceptedBy } : undefined,
        driver: acceptedBy ? { _id: acceptedBy } : undefined
      }),
      then(resolve, reject) {
        return Promise.resolve({
          _id: RIDE_ID,
          status: 'pending',
          passenger: [{ _id: PASSENGER_ID }],
          acceptedBy: null,
          driver: null
        }).then(resolve, reject);
      },
      catch(reject) {
        return Promise.resolve().catch(reject);
      }
    };
  };

  Ride.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter._id, RIDE_ID);
    assert.equal(filter.status, 'pending');

    if (acceptedBy) {
      return null;
    }

    acceptedBy = update.acceptedBy;
    return { _id: RIDE_ID, status: 'accepted', acceptedBy };
  };

  Ride.countDocuments = async () => 0;

  return () => {
    Ride.findOneAndUpdate = originalFindOneAndUpdate;
    Ride.countDocuments = originalCountDocuments;
    Ride.findById = originalFindById;
    return acceptedBy;
  };
}

function mockRideFindForPassengers() {
  const originalFind = Ride.find;
  const filters = [];
  const rides = [
    { _id: 'ride-passenger-a', passenger: [PASSENGER_ID], status: 'pending' },
    { _id: 'ride-passenger-b', passenger: [OTHER_PASSENGER_ID], status: 'completed' }
  ];

  Ride.find = (filter) => {
    filters.push(filter);
    const passengerId = filter.passenger;
    const result = rides.filter((ride) => ride.passenger.includes(passengerId));

    return {
      populate() { return this; },
      select: async () => result
    };
  };

  return () => {
    Ride.find = originalFind;
    return filters;
  };
}

test('[US-00 QA.02] apenas um motorista consegue aceitar a mesma viagem pendente', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreTurns = mockActiveTurnsForDrivers();
  const restoreRide = mockConcurrentRideAcceptance();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const requests = [
        fetch(`${baseUrl}/api/rides/${RIDE_ID}/status`, {
          method: 'PATCH',
          headers: {
            ...authHeader({ id: DRIVER_ID, nif: '123456789' }),
            'content-type': 'application/json'
          },
          body: JSON.stringify({ status: 'accepted' })
        }),
        fetch(`${baseUrl}/api/rides/${RIDE_ID}/status`, {
          method: 'PATCH',
          headers: {
            ...authHeader({ id: OTHER_DRIVER_ID, nif: '987654321' }),
            'content-type': 'application/json'
          },
          body: JSON.stringify({ status: 'accepted' })
        })
      ];

      const responses = await Promise.all(requests);
      const bodies = await Promise.all(responses.map((response) => response.json()));
      const statuses = responses.map((response) => response.status).sort((a, b) => a - b);

      assert.deepEqual(statuses, [200, 409]);
      assert.ok(bodies.some((body) => body.status === 'accepted'));
      assert.ok(bodies.some((body) => /ja nao esta disponivel/i.test(body.message)));
    });
  } finally {
    const acceptedBy = restoreRide();
    const turnQueries = restoreTurns();
    restoreDb();

    assert.ok([DRIVER_ID, OTHER_DRIVER_ID].includes(acceptedBy));
    assert.equal(turnQueries.length, 2);
  }
});

test('[US-00 QA.02] passageiros autenticados consultam apenas as suas proprias viagens', async () => {
  const restoreDb = setDatabaseConnected(1);
  const restoreFind = mockRideFindForPassengers();

  try {
    await withServer(createApp(), async (baseUrl) => {
      const passengerAResponse = await fetch(`${baseUrl}/api/rides`, {
        headers: authHeader({
          id: PASSENGER_ID,
          nif: '223456789',
          type: 'passenger',
          role: 'passenger',
          roles: ['passenger']
        })
      });
      const passengerBResponse = await fetch(`${baseUrl}/api/rides`, {
        headers: authHeader({
          id: OTHER_PASSENGER_ID,
          nif: '323456789',
          type: 'passenger',
          role: 'passenger',
          roles: ['passenger']
        })
      });
      const passengerARides = await passengerAResponse.json();
      const passengerBRides = await passengerBResponse.json();

      assert.equal(passengerAResponse.status, 200);
      assert.equal(passengerBResponse.status, 200);
      assert.deepEqual(passengerARides.map((ride) => ride._id), ['ride-passenger-a']);
      assert.deepEqual(passengerBRides.map((ride) => ride._id), ['ride-passenger-b']);
    });
  } finally {
    const filters = restoreFind();
    restoreDb();

    assert.deepEqual(filters, [
      { passenger: PASSENGER_ID },
      { passenger: OTHER_PASSENGER_ID }
    ]);
  }
});
