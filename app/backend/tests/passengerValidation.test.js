const test = require('node:test');
const assert = require('node:assert/strict');

const Passenger = require('../api/models/Passenger');

test('Passenger aceita email com formato valido', async () => {
  const passenger = new Passenger({
    nome: 'Passageiro Teste',
    nif: '123456780',
    genero: 'masculino',
    email: 'passageiro@example.com',
    passwordHash: 'hash-falso'
  });

  await assert.doesNotReject(() => passenger.validate());
});

test('Passenger rejeita email com formato invalido', async () => {
  const passenger = new Passenger({
    nome: 'Passageiro Teste',
    nif: '123456780',
    genero: 'masculino',
    email: 'email-invalido',
    passwordHash: 'hash-falso'
  });

  await assert.rejects(
    () => passenger.validate(),
    (error) => {
      assert.match(error.errors.email.message, /email invalido/i);
      return true;
    }
  );
});

test('Passenger normaliza genero para os valores canonicos do dominio', async () => {
  const passenger = new Passenger({
    nome: 'Passageiro Teste',
    nif: '123456780',
    genero: 'Feminino',
    email: 'passageiro@example.com',
    passwordHash: 'hash-falso'
  });

  await assert.doesNotReject(() => passenger.validate());
  assert.equal(passenger.genero, 'feminino');
});

test('Passenger rejeita genero fora de feminino ou masculino', async () => {
  const passenger = new Passenger({
    nome: 'Passageiro Teste',
    nif: '123456780',
    genero: 'Outro',
    email: 'passageiro@example.com',
    passwordHash: 'hash-falso'
  });

  await assert.rejects(
    () => passenger.validate(),
    (error) => {
      assert.match(error.errors.genero.message, /feminino|masculino/i);
      return true;
    }
  );
});
