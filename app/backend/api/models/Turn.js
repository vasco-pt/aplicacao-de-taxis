const mongoose = require('mongoose');
const { MAX_TURN_DURATION_MS } = require('../constants/turn');

const turnSchema = new mongoose.Schema({
  driver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver',
    required: true
  },
  taxi: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Taxi',
    required: true
  },
  dataInicio: {
    type: Date,
    required: true
  },
  dataFim: {
    type: Date,
    required: true,
    validate: [
      {
        validator: function (value) {
          if (!value || !this.dataInicio) {
            return true;
          }

          return this.dataInicio < value;
        },
        message: 'dataInicio deve ser anterior a dataFim'
      },
      {
        validator: function (value) {
          if (!value || !this.dataInicio) {
            return true;
          }

          return value.getTime() - this.dataInicio.getTime() <= MAX_TURN_DURATION_MS;
        },
        message: 'Um turno nao pode durar mais de 8 horas'
      }
    ]
  }
}, { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } });

turnSchema.virtual('rides', {
  ref: 'Ride',
  localField: '_id',
  foreignField: 'turn'
});

const Turn = mongoose.model('Turn', turnSchema);
module.exports = Turn;
