function getMinimumDriverBirthYear(referenceDate = new Date()) {
  return referenceDate.getFullYear() - 18;
}

function isAdultBirthYear(value, referenceDate = new Date()) {
  const year = Number(value);

  if (!Number.isInteger(year)) {
    return false;
  }

  return year >= 1900 && year <= getMinimumDriverBirthYear(referenceDate);
}

function normalizeDriverLicense(value) {
  if (typeof value !== 'string') {
    return value;
  }

  return value.trim().toUpperCase();
}

function isValidDriverLicense(value) {
  const license = normalizeDriverLicense(value);

  return typeof license === 'string' && license.length > 0;
}

module.exports = {
  getMinimumDriverBirthYear,
  isAdultBirthYear,
  normalizeDriverLicense,
  isValidDriverLicense
};
