const COMMON_ERRORS = {
  ACCESS_DENIED: 'Nao tem permissoes para esta acao.',
  AUTH_REQUIRED: 'Autenticacao obrigatoria.',
  DB_UNAVAILABLE: 'Servico temporariamente indisponivel. Tente novamente.',
  GENERIC_FAILURE: 'Nao foi possivel concluir o pedido. Tente novamente.',
  INVALID_CREDENTIALS: 'Credenciais invalidas.',
  INVALID_TOKEN: 'Sessao invalida ou expirada.',
  USER_NOT_AVAILABLE: 'Utilizador autenticado ja nao existe.'
};

const invalidIdMessage = (resourceName) => `Identificador de ${resourceName} invalido.`;
const notFoundMessage = (resourceName) => `${resourceName} nao encontrado.`;
const invalidStatusTransitionMessage = () => 'Transicao de estado da viagem invalida.';

module.exports = {
  COMMON_ERRORS,
  invalidIdMessage,
  notFoundMessage,
  invalidStatusTransitionMessage
};
