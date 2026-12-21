function isValidNif(value) {
  const nif = String(value ?? '').trim();

  return /^\d{9}$/.test(nif) && Number(nif) > 0;
}

module.exports = {
  isValidNif
};
