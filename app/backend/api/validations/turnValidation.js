const Joi = require('joi');
const { MAX_TURN_DURATION_MS } = require('../constants/turn');

const objectIdPattern = /^[a-f\d]{24}$/i;

const turnSchema = Joi.object({
  driver: Joi.string()
    .pattern(objectIdPattern)
    .required()
    .messages({
      'string.empty': 'O campo driver e obrigatorio.',
      'string.pattern.base': 'O campo driver tem de ser um ObjectId valido.',
      'any.required': 'O campo driver e obrigatorio.'
    }),
  taxi: Joi.string()
    .pattern(objectIdPattern)
    .required()
    .messages({
      'string.empty': 'O campo taxi e obrigatorio.',
      'string.pattern.base': 'O campo taxi tem de ser um ObjectId valido.',
      'any.required': 'O campo taxi e obrigatorio.'
    }),
  dataInicio: Joi.date().iso().messages({
    'date.base': 'O campo dataInicio tem de ser uma data valida.',
    'date.format': 'O campo dataInicio tem de estar no formato ISO 8601.'
  }),
  dataFim: Joi.date().iso().required().messages({
    'any.required': 'O campo dataFim e obrigatorio.',
    'date.base': 'O campo dataFim tem de ser uma data valida.',
    'date.format': 'O campo dataFim tem de estar no formato ISO 8601.'
  })
}).custom((value, helpers) => {
  if (value.dataFim && !value.dataInicio) {
    return helpers.message('O campo dataInicio e obrigatorio quando dataFim e enviado.');
  }

  if (value.dataInicio && value.dataFim) {
    const start = new Date(value.dataInicio);
    const end = new Date(value.dataFim);

    if (start >= end) {
      return helpers.message('A data de inicio tem de ser anterior a data de fim.');
    }

    if (end.getTime() - start.getTime() > MAX_TURN_DURATION_MS) {
      return helpers.message('Um turno nao pode ter duracao superior a 8 horas.');
    }
  }

  return value;
});

module.exports = { turnSchema };
