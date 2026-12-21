function isValidGender(value) {
  if (!value) return true;

  const validGenders = ['feminino', 'masculino'];
  return validGenders.includes(String(value).trim().toLowerCase());
}

function isValidEngine(value) {
  const validEngines = ['combust\u00e3o', 'el\u00e9trico'];
  return validEngines.includes(value);
}

function isValidComfort(value) {
  const validComfortLevels = ['b\u00e1sico', 'luxuoso'];
  return validComfortLevels.includes(value);
}

module.exports = {
  isValidGender,
  isValidEngine,
  isValidComfort
};
