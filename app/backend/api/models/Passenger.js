const mongoose = require('mongoose');
const User = require('./User');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const Passenger = User.discriminator('Passenger', new mongoose.Schema({}));

module.exports = Passenger;
