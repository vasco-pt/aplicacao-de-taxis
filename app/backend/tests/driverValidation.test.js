const test = require('node:test');
const assert = require('node:assert/strict');

const Driver = require('../api/models/Driver');
const { getMinimumDriverBirthYear } = require('../api/validations/driverValidation');

function buildDriver(overrides = {}) {
  return new Driver({
    nome: 'Motorista Teste',
    nif: '123456789',
    genero: 'masculino',
    anoNascimento: 1990,
    morada: {
      rua: 'Rua de Teste',
      lote: '12',
      codigoPostal: '1000-123',
      cidade: 'Lisboa',
      longitude: -9.14,
      latitude: 38.72
    },
    numeroCartaConducao: 'pt123456',
    passwordHash: 'hash-falso',
    ...overrides
  });
}

test('Driver aceita ano de nascimento com idade minima de 18 anos', async () => {
  const driver = buildDriver({
    anoNascimento: getMinimumDriverBirthYear()
  });

  await assert.doesNotReject(() => driver.validate());
});

test('Driver rejeita ano de nascimento que nao cumpra idade minima de 18 anos', async () => {
  const driver = buildDriver({
    anoNascimento: getMinimumDriverBirthYear() + 1
  });

  await assert.rejects(
    () => driver.validate(),
    (error) => {
      assert.match(error.errors.anoNascimento.message, /18 anos/i);
      return true;
    }
  );
});

test('Driver normaliza carta de conducao para maiusculas', async () => {
  const driver = buildDriver({
    numeroCartaConducao: ' pt123456 '
  });

  await assert.doesNotReject(() => driver.validate());
  assert.equal(driver.numeroCartaConducao, 'PT123456');
});

test('Driver rejeita carta de conducao vazia apos normalizacao', async () => {
  const driver = buildDriver({
    numeroCartaConducao: '   '
  });

  await assert.rejects(
    () => driver.validate(),
    (error) => {
      assert.ok(error.errors.numeroCartaConducao);
      return true;
    }
  );
});

test('Driver rejeita codigo postal invalido na morada', async () => {
  const driver = buildDriver({
    morada: {
      rua: 'Rua de Teste',
      lote: '12',
      codigoPostal: '1000123',
      cidade: 'Lisboa',
      longitude: -9.14,
      latitude: 38.72
    }
  });

  await assert.rejects(
    () => driver.validate(),
    (error) => {
      assert.ok(error.errors['morada.codigoPostal']);
      return true;
    }
  );
});
