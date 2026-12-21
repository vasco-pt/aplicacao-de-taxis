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

const vehicleBrandSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    set: normalizeName
  },
  normalizedName: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true
  }
}, { timestamps: true });

vehicleBrandSchema.pre('validate', function setNormalizedName(next) {
  this.normalizedName = normalizeKey(this.name);
  next();
});

const VehicleBrand = mongoose.model('VehicleBrand', vehicleBrandSchema);
module.exports = VehicleBrand;
