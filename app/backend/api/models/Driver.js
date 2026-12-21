const mongoose = require('mongoose');
const User = require('./User');
const {
  getMinimumDriverBirthYear,
  isAdultBirthYear,
  isValidDriverLicense,
  normalizeDriverLicense
} = require('../validations/driverValidation');

const addressSchema = new mongoose.Schema({
  rua: { type: String, required: true, trim: true },
  lote: { type: String, required: true, trim: true },
  codigoPostal: {
    type: String,
    required: true,
    trim: true,
    match: [/^\d{4}-\d{3}$/, 'O codigo postal deve ter o formato 0000-000']
  },
  cidade: { type: String, required: true, trim: true },
  longitude: { type: Number, required: true, min: -180, max: 180 },
  latitude: { type: Number, required: true, min: -90, max: 90 }
}, { _id: false });

const Driver = User.discriminator('Driver', new mongoose.Schema({
  anoNascimento: {
    type: Number,
    required: true,
    min: 1900,
    validate: {
      validator: isAdultBirthYear,
      message: () => `O motorista deve ter pelo menos 18 anos. O ano de nascimento deve ser igual ou anterior a ${getMinimumDriverBirthYear()}.`
    }
  },
  morada: {
    type: addressSchema,
    required: true
  },
  numeroCartaConducao: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    set: normalizeDriverLicense,
    validate: {
      validator: isValidDriverLicense,
      message: 'O numero da carta de conducao e obrigatorio'
    }
  }
}));

module.exports = Driver;
