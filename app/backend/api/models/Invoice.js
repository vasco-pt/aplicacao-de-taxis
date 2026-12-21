const mongoose = require('mongoose');

const PAYMENT_METHODS = ['dinheiro', 'cartao', 'MBWay', 'outro'];

function normalizePaymentMethod(value) {
  if (typeof value !== 'string') {
    return value;
  }

  const normalized = value.trim();
  const lower = normalized.toLowerCase();

  if (lower === 'cartao' || lower === 'cartão') return 'cartao';
  if (lower === 'mbway' || lower === 'mb way') return 'MBWay';
  if (lower === 'dinheiro') return 'dinheiro';
  if (lower === 'outro') return 'outro';
  if (lower === 'nao especificado' || lower === 'não especificado') return 'Nao especificado';

  return normalized;
}

const invoiceSchema = new mongoose.Schema({
  ride: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Ride',
    required: true,
    unique: true
    },

  numero_fatura: {
    type: String,
    required: true,
    unique: true
    },

  valor: {type: Number,
    required: true,
    validate: {
      validator: (value) => value > 0,
      message: 'O valor deve ser positivo'
    }
    },

  data:{
    type: Date,
    default: Date.now,
    validate: {
      validator: function (value) {
        if (!this._rideStartDate || !value) {
          return true;
        }

        return new Date(value) > new Date(this._rideStartDate);
      },
      message: 'A data da fatura tem de ser posterior ao inicio da viagem'
    }
    },

  tipo_fatura:{
    type: String,
    enum: ['Simplificada', 'Completa'],
    default: 'Simplificada'
    },

  moeda: {
    type: String,
    default: 'EUR'
    },

  metodo_pagamento: {
    type: String,
    set: normalizePaymentMethod,
    default: 'Nao especificado'
    },

  estado_pagamento: {
    type: String,
    enum: ['unpaid', 'paid'],
    default: 'unpaid'
    },

  data_pagamento: {
    type: Date
    },

  valor_pago: {
    type: Number,
    validate: {
      validator: (value) => value === undefined || value > 0,
      message: 'O valor pago deve ser positivo'
    }
    },

  subtotal: {
    type: Number,
    validate: {
      validator: (value) => value === undefined || value > 0,
      message: 'O subtotal deve ser positivo'
    }
    },

  total: {
    type: Number,
    validate: {
      validator: (value) => value === undefined || value > 0,
      message: 'O total deve ser positivo'
    }
    },

  cliente: {
    nif: String,
    nome: String,
    genero: String
    },

  clientes: [{
    nif: String,
    nome: String,
    genero: String
    }],

  viagem: {
    id: String,
    estado: String,
    origem: mongoose.Schema.Types.Mixed,
    destino: mongoose.Schema.Types.Mixed,
    distancia_km: Number,
    duracao_minutos: Number,
    horario_inicio: Date,
    horario_fim: Date,
    numero_passageiros: Number
    },

  motorista: {
    id: String,
    nif: String,
    nome: String,
    genero: String,
    numero_carta_conducao: String
    },

  taxi: {
    id: String,
    matricula: String,
    marca: String,
    modelo: String,
    tipo_motor: String,
    nivel_conforto: String
    }
}, { timestamps: true });

const Invoice = mongoose.model('Invoice', invoiceSchema);
module.exports = Invoice;
module.exports.PAYMENT_METHODS = PAYMENT_METHODS;
module.exports.normalizePaymentMethod = normalizePaymentMethod;
