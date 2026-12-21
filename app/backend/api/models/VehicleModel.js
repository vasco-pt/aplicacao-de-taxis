const mongoose = require('mongoose');

function normalizeName(value) {
  if (typeof value !== 'string') {
    return value;
  }

  return value.trim().replace(/\s+/g, ' ');
}

function normalizeKey(value) {
  if (typeof value !== 'string') {
    return value;
  }

  return normalizeName(value).toLowerCase();
}

const vehicleModelSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    set: normalizeName
  },
  normalizedName: {
    type: String,
    required: true,
    trim: true,
    lowercase: true
  },
  brand: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'VehicleBrand',
    required: true
  }
}, { timestamps: true });

vehicleModelSchema.index({ brand: 1, normalizedName: 1 }, { unique: true });

vehicleModelSchema.pre('validate', function setNormalizedName(next) {
  this.normalizedName = normalizeKey(this.name);
  next();
});

const VehicleModel = mongoose.model('VehicleModel', vehicleModelSchema);
module.exports = VehicleModel;
