const mongoose = require('mongoose');
const { isValidNif } = require('../validations/validateNif');

function normalizeGender(value) {
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'masculino') return 'masculino';
  if (normalized === 'feminino') return 'feminino';
  return normalized;
}

const userSchema = new mongoose.Schema({
  nome: {
    type: String,
    required: true,
    trim: true
  },
  nif: {
    type: String,
    required: true,
    trim: true,
    validate: {
      validator: isValidNif,
      message: 'O NIF deve ter exatamente 9 digitos e ser positivo'
    }
  },
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email invalido']
  },
  genero: {
    type: String,
    enum: {
      values: ['feminino', 'masculino', '', null],
      message: '"{VALUE}" nao e um genero valido. Opcoes validas: feminino ou masculino'
    },
    set: normalizeGender
  },
  passwordHash: {
    type: String,
    required: true,
    select: false
  },
  dataCriacao: {
    type: Date,
    default: Date.now
  }
}, {
  discriminatorKey: '__t',
  timestamps: true
});

// Mesmo NIF pode existir em tipos diferentes (Driver + Passenger), mas não duplicado no mesmo tipo
userSchema.index({ nif: 1, __t: 1 }, { unique: true });
// Mesmo email pode existir em tipos diferentes, mas não duplicado no mesmo tipo
// partialFilterExpression porque sparse em índice composto não funciona quando __t está sempre presente
userSchema.index(
  { email: 1, __t: 1 },
  { unique: true, partialFilterExpression: { email: { $exists: true, $ne: null } } }
);

const User = mongoose.model('User', userSchema);
module.exports = User;
