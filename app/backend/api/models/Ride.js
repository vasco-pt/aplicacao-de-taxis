const mongoose = require('mongoose');
const { ALLOWED_RIDE_STATUSES } = require('../constants/rideStatus');

const locationSchema = new mongoose.Schema({
  rua: { type: String, required: true, trim: true },
  lote: { type: String, required: true, trim: true },
  cidade: { type: String, required: true, trim: true },
  longitude: { type: Number, required: true, min: -180, max: 180 },
  latitude: { type: Number, required: true, min: -90, max: 90 }
}, { _id: false });

const rideSchema = new mongoose.Schema({
  passenger: {
    type: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Passenger'
    }],
    required: true,
    validate: {
      validator: (value) => Array.isArray(value) && value.length > 0,
      message: 'A viagem tem de ter pelo menos um passageiro.'
    }
  },

  driver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver'
  },

  acceptedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver',
    required: [
      function () {
        return ['accepted', 'ongoing', 'completed'].includes(this.status);
      },
      'O campo acceptedBy e obrigatorio quando a viagem esta com estado accepted, ongoing ou completed.'
    ]
  },

  taxi: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Taxi'
  },

  turn: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Turn',
    required: [
      function () {
        return ['accepted', 'ongoing', 'completed'].includes(this.status);
      },
      'A viagem deve estar associada a um turno quando esta aceite, em curso ou concluida.'
    ]
  },

  n_pessoas: {
    type: Number,
    default: 1,
    min: 1,
    max: 4,
    validate: {
      validator: function (value) {
        return Array.isArray(this.passenger) && value === this.passenger.length;
      },
      message: 'O campo n_pessoas tem de corresponder ao numero de passageiros da viagem.'
    }
  },

  origin: {
    type: locationSchema,
    required: true
  },

  destination: {
    type: locationSchema,
    required: true
  },

  preco: {
    type: Number,
    required: true,
    validate: {
      validator: (value) => value > 0,
      message: 'O campo preco tem de ser maior do que 0.'
    }
  },

  km: {
    type: Number,
    required: true,
    validate: {
      validator: (value) => value > 0,
      message: 'O campo km tem de ser maior do que 0.'
    }
  },

  status: {
    type: String,
    enum: ALLOWED_RIDE_STATUSES,
    default: 'pending'
  },

  horarioInicio: {
    type: Date
  },

  horarioFim: {
    type: Date,
    validate: {
      validator: function (value) {
        if (!value || !this.horarioInicio) {
          return true;
        }

        return this.horarioInicio < value;
      },
      message: 'O horario de inicio tem de ser anterior ao horario de fim.'
    }
  }
}, { timestamps: true });

const Ride = mongoose.model('Ride', rideSchema);
module.exports = Ride;
