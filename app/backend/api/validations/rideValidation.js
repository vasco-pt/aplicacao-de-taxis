const Joi = require('joi');
const { ALLOWED_RIDE_STATUSES } = require('../constants/rideStatus');

const objectIdPattern = /^[a-f\d]{24}$/i;

const passengerSchema = Joi.alternatives().try(
  Joi.string().messages({
    'string.empty': 'O campo passenger e obrigatorio.'
  }),
  Joi.array().items(Joi.string()).min(1).max(4).messages({
    'array.min': 'A viagem tem de ter pelo menos 1 passageiro.',
    'array.max': 'A viagem nao pode ter mais de 4 passageiros.'
  })
).required().messages({
  'any.required': 'O campo passenger e obrigatorio.'
});

const locationSchema = Joi.object({
  rua: Joi.string().trim().required().messages({
    'any.required': 'O campo rua e obrigatorio.',
    'string.empty': 'O campo rua nao pode estar vazio.'
  }),
  lote: Joi.string().trim().required().messages({
    'any.required': 'O campo lote e obrigatorio.',
    'string.empty': 'O campo lote nao pode estar vazio.'
  }),
  cidade: Joi.string().trim().required().messages({
    'any.required': 'O campo cidade e obrigatorio.',
    'string.empty': 'O campo cidade nao pode estar vazio.'
  }),
  latitude: Joi.number().min(-90).max(90).required().messages({
    'any.required': 'O campo latitude e obrigatorio.',
    'number.min': 'A latitude tem de estar entre -90 e 90.',
    'number.max': 'A latitude tem de estar entre -90 e 90.'
  }),
  longitude: Joi.number().min(-180).max(180).required().messages({
    'any.required': 'O campo longitude e obrigatorio.',
    'number.min': 'A longitude tem de estar entre -180 e 180.',
    'number.max': 'A longitude tem de estar entre -180 e 180.'
  })
});

const rideSchema = Joi.object({
  passenger: passengerSchema,
  driver: Joi.string().pattern(objectIdPattern).messages({
    'string.pattern.base': 'O campo driver tem de ser um ObjectId valido.'
  }),
  taxi: Joi.string().pattern(objectIdPattern).messages({
    'string.pattern.base': 'O campo taxi tem de ser um ObjectId valido.'
  }),
  turn: Joi.string().pattern(objectIdPattern).messages({
    'string.pattern.base': 'O campo turn tem de ser um ObjectId valido.'
  }),
  preco: Joi.number().positive().precision(2).messages({
    'number.base': 'O campo preco tem de ser um numero.',
    'number.positive': 'O campo preco tem de ser maior do que 0.'
  }),
  n_pessoas: Joi.any().strip(),
  origin: locationSchema.required().messages({
    'any.required': 'O campo origin e obrigatorio.'
  }),
  destination: locationSchema.required().messages({
    'any.required': 'O campo destination e obrigatorio.'
  }),
  horarioInicio: Joi.date().iso().messages({
    'date.base': 'O campo horarioInicio tem de ser uma data valida.',
    'date.format': 'O campo horarioInicio tem de estar no formato ISO 8601.'
  }),
  horarioFim: Joi.date().iso().messages({
    'date.base': 'O campo horarioFim tem de ser uma data valida.',
    'date.format': 'O campo horarioFim tem de estar no formato ISO 8601.'
  }),
  km: Joi.number().positive().required().messages({
    'any.required': 'O campo km e obrigatorio.',
    'number.base': 'O campo km tem de ser um numero.',
    'number.positive': 'O campo km tem de ser maior do que 0.'
  })
}).custom((value, helpers) => {
  if (value.horarioInicio && value.horarioFim) {
    if (new Date(value.horarioInicio) >= new Date(value.horarioFim)) {
      return helpers.error('any.invalid');
    }
  }
  return value;
}).messages({
  'any.invalid': 'O horario de inicio tem de ser anterior ao horario de fim.'
});

const rideStatusSchema = Joi.object({
  status: Joi.string().valid(...ALLOWED_RIDE_STATUSES).required().messages({
    'any.only': `O campo status tem de ser um dos seguintes valores: ${ALLOWED_RIDE_STATUSES.join(', ')}`,
    'any.required': 'O campo status e obrigatorio.'
  })
});

module.exports = { rideSchema, rideStatusSchema };
