const test = require('node:test');
const assert = require('node:assert/strict');

const {
  COMMON_ERRORS,
  invalidIdMessage,
  invalidStatusTransitionMessage,
  notFoundMessage
} = require('../api/constants/errorMessages');

test('[US-06 ERR.04] mensagens comuns usam linguagem clara para o utilizador', () => {
  assert.equal(COMMON_ERRORS.AUTH_REQUIRED, 'Autenticacao obrigatoria.');
  assert.equal(COMMON_ERRORS.INVALID_TOKEN, 'Sessao invalida ou expirada.');
  assert.equal(COMMON_ERRORS.INVALID_CREDENTIALS, 'Credenciais invalidas.');
  assert.equal(COMMON_ERRORS.ACCESS_DENIED, 'Nao tem permissoes para esta acao.');
  assert.equal(COMMON_ERRORS.DB_UNAVAILABLE, 'Servico temporariamente indisponivel. Tente novamente.');
});

test('[US-06 ERR.04] helpers de erro evitam mensagens tecnicas', () => {
  const messages = [
    invalidIdMessage('Viagem'),
    notFoundMessage('Taxi'),
    invalidStatusTransitionMessage(),
    COMMON_ERRORS.GENERIC_FAILURE
  ];

  messages.forEach((message) => {
    assert.doesNotMatch(message, /CastError|Validation failed|Failed to|Database not connected|Access denied/i);
  });
});
