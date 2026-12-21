const mongoose = require('mongoose');
const Manager = require('../models/Manager');
const { hashPassword, isValidPassword } = require('../utils/password');
const { COMMON_ERRORS, invalidIdMessage, notFoundMessage } = require('../constants/errorMessages');

const isDatabaseConnected = () => mongoose.connection.readyState === 1;
const PASSWORD_VALIDATION_MESSAGE =
  'A password deve ter pelo menos 6 caracteres e incluir letras e numeros.';
const isAdminRequest = (req) => req.user?.role === 'admin';
const isAdminOrGestorRequest = (req) =>
  req.user?.role === 'admin' ||
  req.user?.role === 'gestor' ||
  (Array.isArray(req.user?.roles) && req.user.roles.includes('gestor'));

const handleManagerError = (error, res, fallbackMessage) => {
  if (error.name === 'ValidationError') {
    return res.status(400).json({ message: error.message });
  }

  if (error.code === 11000) {
    if (error.keyPattern?.nif || error.keyValue?.nif) {
      return res.status(409).json({ message: 'NIF ja existe' });
    }
    if (error.keyPattern?.email || error.keyValue?.email) {
      return res.status(409).json({ message: 'Email ja existe' });
    }
    return res.status(409).json({ message: 'Gestor ja existe' });
  }

  return res.status(500).json({ message: fallbackMessage });
};

const getManagers = async (req, res) => {
  if (!isAdminOrGestorRequest(req)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const managers = await Manager.find({}).select('-passwordHash -__v').lean();
    return res.status(200).json(managers);
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

const createManager = async (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  const { nome, nif, email, genero, password } = req.body;

  if (!password || !isValidPassword(password)) {
    return res.status(400).json({ message: PASSWORD_VALIDATION_MESSAGE });
  }

  try {
    const passwordHash = await hashPassword(password);
    const created = await Manager.create({ nome, nif, email, genero, passwordHash });
    const manager = await Manager.findById(created._id).select('-passwordHash -__v').lean();
    return res.status(201).json(manager);
  } catch (error) {
    return handleManagerError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

const deleteManager = async (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: invalidIdMessage('Gestor') });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const manager = await Manager.findById(id).lean();
    if (!manager) {
      return res.status(404).json({ message: notFoundMessage('Gestor') });
    }

    await Manager.findByIdAndDelete(id);
    return res.status(200).json({ message: 'Gestor eliminado.' });
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

module.exports = { getManagers, createManager, deleteManager };
