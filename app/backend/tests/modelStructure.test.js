const test = require('node:test');
const assert = require('node:assert/strict');

const Driver = require('../api/models/Driver');
const Invoice = require('../api/models/Invoice');
const Passenger = require('../api/models/Passenger');
const Refuel = require('../api/models/Refuel');
const Ride = require('../api/models/Ride');
const Taxi = require('../api/models/Taxi');
const TestLog = require('../api/models/TestLog');
const Turn = require('../api/models/Turn');
const { MAX_TURN_DURATION_MS } = require('../api/constants/turn');

const persistentModels = [
  Driver,
  Invoice,
  Passenger,
  Refuel,
  Ride,
  Taxi,
  TestLog,
  Turn
];

test('ENT.01/ENT.02 - modelos persistidos usam timestamps de criacao e atualizacao', () => {
  for (const Model of persistentModels) {
    assert.equal(Model.schema.options.timestamps, true, `${Model.modelName} deve ter timestamps`);
    assert.ok(Model.schema.path('createdAt'), `${Model.modelName} deve expor createdAt`);
    assert.ok(Model.schema.path('updatedAt'), `${Model.modelName} deve expor updatedAt`);
  }
});

test('ENT.02 - Passenger usa genero canonico alinhado com Driver', () => {
  const passengerGenderPath = Passenger.schema.path('genero');

  assert.deepEqual(passengerGenderPath.enumValues, ['feminino', 'masculino']);
});

test('TURN - duracao maxima de turno usa constante partilhada', () => {
  assert.equal(MAX_TURN_DURATION_MS, 8 * 60 * 60 * 1000);
});

test('TURN - dataInicio e obrigatoria no modelo e nao usa default implicito', () => {
  const dataInicioPath = Turn.schema.path('dataInicio');

  assert.equal(dataInicioPath.isRequired, true);
  assert.equal(dataInicioPath.defaultValue, undefined);
});

test('US-01 - Taxi valida e normaliza matriculas portuguesas', () => {
  assert.equal(Taxi.isValidMatricula('AA-00-BB'), true);
  assert.equal(Taxi.isValidMatricula('00-AA-00'), true);
  assert.equal(Taxi.isValidMatricula('00-00-AA'), true);
  assert.equal(Taxi.isValidMatricula('AA-00-00'), true);
  assert.equal(Taxi.isValidMatricula('123456'), false);
  assert.equal(Taxi.isValidMatricula('ABCDEF'), false);

  const taxi = new Taxi({
    matricula: 'aa00bb',
    marca: 'Toyota',
    modelo: 'Corolla',
    anoCompra: 2024,
    tipo_motor: 'combustao',
    nivel_conforto: 'basico'
  });

  assert.equal(taxi.matricula, 'AA-00-BB');
  assert.equal(taxi.validateSync(), undefined);
});

test('US-01 - Taxi rejeita motor a combustao em modelos eletricos conhecidos', () => {
  const taxi = new Taxi({
    matricula: 'AA-00-BB',
    marca: 'Tesla',
    modelo: 'Model 3',
    anoCompra: 2024,
    tipo_motor: 'combustao',
    nivel_conforto: 'basico'
  });

  const error = taxi.validateSync();

  assert.ok(error);
  assert.match(error.errors.tipo_motor.message, /compativel/);
});
