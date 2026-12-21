const bcrypt = require('bcrypt');

const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d).{6,}$/;

function isValidPassword(password) {
  return typeof password === 'string' && PASSWORD_PATTERN.test(password);
}

function getSaltRounds() {
  const parsed = Number.parseInt(process.env.SALT_ROUNDS, 10);

  if (Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }

  return 10;
}

async function hashPassword(password) {
  return bcrypt.hash(password, getSaltRounds());
}

async function comparePassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

module.exports = {
  isValidPassword,
  hashPassword,
  comparePassword
};
