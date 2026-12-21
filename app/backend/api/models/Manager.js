const mongoose = require('mongoose');
const User = require('./User');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const Manager = User.discriminator('Manager', new mongoose.Schema({
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    match: [EMAIL_REGEX, 'Email invalido']
  }
}));

module.exports = Manager;
