const mongoose = require('mongoose');

const getEnergyUnitForFuel = (fuel) => (fuel === 'Eletricidade' ? 'kWh' : 'litros');

const refuelSchema = new mongoose.Schema({
  taxi: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Taxi',
    required: true
  },

  tipo_combustivel: {
    type: String,
    enum: ['Gasolina', 'Gas\u00f3leo', 'Gasoleo', 'GPL', 'Eletricidade'],
    required: true
  },

  quantidade: {
    type: Number,
    required: true,
    validate: {
      validator: (value) => value > 0,
      message: 'A quantidade deve ser um valor positivo'
    }
  },

  unidade_energia: {
    type: String,
    enum: ['litros', 'kWh'],
    default: function () {
      return getEnergyUnitForFuel(this.tipo_combustivel);
    },
    validate: {
      validator: function (value) {
        return value === getEnergyUnitForFuel(this.tipo_combustivel);
      },
      message: 'A unidade de energia deve corresponder ao tipo de combustivel'
    }
  },

  custo_total: {
    type: Number,
    required: true,
    validate: {
      validator: (value) => value > 0,
      message: 'O custo total deve ser um valor positivo'
    }
  },

  quilometragem_atual: {
    type: Number,
    required: true,
    validate: {
      validator: (value) => value > 0,
      message: 'A quilometragem atual deve ser um valor positivo'
    }
  },

  turn: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Turn'
  },

  driver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver'
  },

  preco_unitario: {
    type: Number,
    validate: {
      validator: (value) => value > 0,
      message: 'O preco unitario deve ser um valor positivo'
    }
  },

  dataInicio: {
    type: Date,
    default: function () {
      return this.data || new Date();
    }
  },

  dataFim: {
    type: Date,
    default: function () {
      return this.dataInicio || this.data || new Date();
    },
    validate: {
      validator: function (value) {
        if (!value || !this.dataInicio) {
          return true;
        }

        return new Date(value).getTime() >= new Date(this.dataInicio).getTime();
      },
      message: 'A data/hora fim nao pode ser anterior a data/hora inicio'
    }
  },

  data: {
    type: Date,
    default: function () {
      return this.dataInicio || new Date();
    }
  }
}, { timestamps: true });

refuelSchema.pre('validate', function (next) {
  if (!this.dataInicio) {
    this.dataInicio = this.data || new Date();
  }

  if (!this.dataFim) {
    this.dataFim = this.dataInicio;
  }

  if (!this.data) {
    this.data = this.dataInicio;
  }

  next();
});

const Refuel = mongoose.model('Refuel', refuelSchema);
module.exports = Refuel;
