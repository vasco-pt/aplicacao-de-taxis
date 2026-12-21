const test = require('node:test');
const assert = require('node:assert/strict');

const Ride = require('../api/models/Ride');

function buildRide(overrides = {}) {
  return new Ride({
    passenger: ['507f1f77bcf86cd799439011'],
    origin: {
      rua: 'Rua A',
      lote: '1',
      cidade: 'Porto',
      longitude: -8.61099,
      latitude: 41.14961
    },
    destination: {
      rua: 'Rua B',
      lote: '2',
      cidade: 'Gaia',
      longitude: -8.611,
      latitude: 41.123
    },
    n_pessoas: 1,
    preco: 10.5,
    km: 4.2,
    ...overrides
  });
}

test('Ride aceita preco e km positivos', () => {
  const ride = buildRide();
  const error = ride.validateSync();

  assert.equal(error, undefined);
});

test('Ride rejeita preco negativo ou zero', () => {
  const negativeRide = buildRide({ preco: -1 });
  const zeroRide = buildRide({ preco: 0 });

  assert.match(negativeRide.validateSync().errors.preco.message, /maior do que 0/i);
  assert.match(zeroRide.validateSync().errors.preco.message, /maior do que 0/i);
});

test('Ride rejeita km negativo ou zero', () => {
  const negativeRide = buildRide({ km: -3 });
  const zeroRide = buildRide({ km: 0 });

  assert.match(negativeRide.validateSync().errors.km.message, /maior do que 0/i);
  assert.match(zeroRide.validateSync().errors.km.message, /maior do que 0/i);
});

test('Ride aceita passenger como array com pelo menos um passageiro', () => {
  const ride = buildRide({
    passenger: ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012'],
    n_pessoas: 2
  });

  const error = ride.validateSync();

  assert.equal(error, undefined);
});

test('Ride rejeita passenger vazio', () => {
  const ride = buildRide({
    passenger: []
  });

  const error = ride.validateSync();

  assert.match(error.errors.passenger.message, /pelo menos um passageiro/i);
});

test('Ride aceita n_pessoas igual ao tamanho do array passenger', () => {
  const ride = buildRide({
    passenger: ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012'],
    n_pessoas: 2
  });

  const error = ride.validateSync();

  assert.equal(error, undefined);
});

test('Ride rejeita n_pessoas diferente do tamanho do array passenger', () => {
  const ride = buildRide({
    passenger: ['507f1f77bcf86cd799439011'],
    n_pessoas: 2
  });

  const error = ride.validateSync();

  assert.match(error.errors.n_pessoas.message, /corresponder ao numero de passageiros/i);
});

test('Ride rejeita horarioInicio posterior a horarioFim ao nivel do modelo', () => {
  const ride = buildRide({
    horarioInicio: new Date('2026-03-30T11:00:00.000Z'),
    horarioFim: new Date('2026-03-30T10:00:00.000Z')
  });

  const error = ride.validateSync();

  assert.match(error.errors.horarioFim.message, /horario de inicio tem de ser anterior ao horario de fim/i);
});
