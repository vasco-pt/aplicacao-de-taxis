const test = require('node:test');
const assert = require('node:assert/strict');

const { isValidNif } = require('../api/validations/validateNif');

test('isValidNif aceita NIFs com exatamente 9 digitos', () => {
  assert.equal(isValidNif('123456789'), true);
  assert.equal(isValidNif('123456780'), true);
});

test('isValidNif rejeita NIFs com formato invalido', () => {
  assert.equal(isValidNif('12345678'), false);
  assert.equal(isValidNif('1234567890'), false);
  assert.equal(isValidNif('12345678A'), false);
  assert.equal(isValidNif('-12345678'), false);
  assert.equal(isValidNif('000000000'), false);
});
