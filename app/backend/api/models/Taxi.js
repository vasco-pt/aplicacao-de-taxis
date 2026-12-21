const mongoose = require('mongoose');
const { isValidEngine, isValidComfort } = require('../validations/validateEnums');

const ELECTRIC_ONLY_MODELS = new Set([
  'tesla|model 3',
  'tesla|model y',
  'nissan|leaf',
  'renault|zoe'
]);

function normalizeVehicleText(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeMatricula(value) {
  if (typeof value !== 'string') {
    return value;
  }

  const compact = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length !== 6) {
    return value.trim().toUpperCase();
  }

  return `${compact.slice(0, 2)}-${compact.slice(2, 4)}-${compact.slice(4, 6)}`;
}

function isValidMatricula(value) {
  const compact = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (!/^[A-Z0-9]{6}$/.test(compact)) {
    return false;
  }

  return [
    /^[A-Z]{2}\d{2}\d{2}$/,
    /^\d{2}\d{2}[A-Z]{2}$/,
    /^\d{2}[A-Z]{2}\d{2}$/,
    /^[A-Z]{2}\d{2}[A-Z]{2}$/
  ].some((pattern) => pattern.test(compact));
}

function normalizeComfortLevel(value) {
  if (typeof value !== 'string') {
    return value;
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === 'basico' || normalized === 'b\u00e1sico') {
    return 'b\u00e1sico';
  }

  if (normalized === 'luxuoso') {
    return 'luxuoso';
  }

  return normalized;
}

function normalizeEngineType(value) {
  if (typeof value !== 'string') {
    return value;
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === 'combustao' || normalized === 'combust\u00e3o') {
    return 'combust\u00e3o';
  }

  if (normalized === 'eletrico' || normalized === 'el\u00e9trico') {
    return 'el\u00e9trico';
  }

  return normalized;
}

function isElectricEngine(value) {
  const normalized = normalizeEngineType(value);
  return normalized === 'el\u00e9trico';
}

function isEngineCompatibleWithVehicle(marca, modelo, tipoMotor) {
  const key = `${normalizeVehicleText(marca)}|${normalizeVehicleText(modelo)}`;

  if (ELECTRIC_ONLY_MODELS.has(key)) {
    return isElectricEngine(tipoMotor);
  }

  return true;
}

const taxiSchema = new mongoose.Schema({
  matricula: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    set: normalizeMatricula,
    validate: {
      validator: isValidMatricula,
      message: 'A matricula deve seguir um formato portugues valido, como AA-00-BB, 00-AA-00, 00-00-AA ou AA-00-00.'
    }
  },

  marca: {
    type: String,
    required: true,
    trim: true
  },

  modelo: {
    type: String,
    required: true,
    trim: true
  },

  anoCompra: {
    type: Number,
    required: true,
    min: 1900,
    max: new Date().getFullYear()
  },

  quilometragem_atual: {
    type: Number,
    default: 0,
    min: 0
  },

  tipo_motor: {
    type: String,
    required: true,
    trim: true,
    set: normalizeEngineType,
    validate: [
      {
        validator: isValidEngine,
        message: '"{VALUE}" nao e um tipo de motor suportado. As opcoes sao: combustao ou eletrico'
      },
      {
        validator(value) {
          return isEngineCompatibleWithVehicle(this.marca, this.modelo, value);
        },
        message: 'O tipo de motor nao e compativel com a marca/modelo selecionados.'
      }
    ]
  },

  nivel_conforto: {
    type: String,
    default: 'b\u00e1sico',
    set: normalizeComfortLevel,
    validate: {
      validator: isValidComfort,
      message: '"{VALUE}" nao e um nivel de conforto suportado.'
    }
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

taxiSchema.virtual('viagens', {
  ref: 'Ride',
  localField: '_id',
  foreignField: 'taxi',
  justOne: false
});

taxiSchema.virtual('turnos', {
  ref: 'Turn',
  localField: '_id',
  foreignField: 'taxi',
  justOne: false
});

taxiSchema.virtual('tipo_energia').get(function () {
  return isElectricEngine(this.tipo_motor) ? 'eletricidade' : 'combustivel';
});

taxiSchema.virtual('unidade_energia').get(function () {
  return isElectricEngine(this.tipo_motor) ? 'kWh' : 'litros';
});

const Taxi = mongoose.model('Taxi', taxiSchema);
Taxi.normalizeEngineType = normalizeEngineType;
Taxi.normalizeMatricula = normalizeMatricula;
Taxi.isValidMatricula = isValidMatricula;
Taxi.isEngineCompatibleWithVehicle = isEngineCompatibleWithVehicle;

module.exports = Taxi;
