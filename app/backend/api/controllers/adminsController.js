const mongoose = require('mongoose');
const Admin = require('../models/Admin');
const { hashPassword, isValidPassword } = require('../utils/password');
const { COMMON_ERRORS, invalidIdMessage, notFoundMessage } = require('../constants/errorMessages');

const isDatabaseConnected = () => mongoose.connection.readyState === 1;
const PASSWORD_VALIDATION_MESSAGE =
  'A password deve ter pelo menos 6 caracteres e incluir letras e numeros.';
const isAdminRequest = (req) => req.user?.role === 'admin';

const handleAdminError = (error, res, fallbackMessage) => {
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
    return res.status(409).json({ message: 'Administrador ja existe' });
  }

  return res.status(500).json({ message: fallbackMessage });
};

const getAdmins = async (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const admins = await Admin.find({}).select('-passwordHash -__v').lean();
    return res.status(200).json(admins);
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

const createAdmin = async (req, res) => {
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
    const created = await Admin.create({ nome, nif, email, genero, passwordHash });
    const admin = await Admin.findById(created._id).select('-passwordHash -__v').lean();
    return res.status(201).json(admin);
  } catch (error) {
    return handleAdminError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

const deleteAdmin = async (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: invalidIdMessage('Administrador') });
  }

  if (id === req.user.id) {
    return res.status(409).json({ message: 'Nao pode eliminar a sua propria conta de administrador.' });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const admin = await Admin.findById(id).lean();
    if (!admin) {
      return res.status(404).json({ message: notFoundMessage('Administrador') });
    }

    await Admin.findByIdAndDelete(id);
    return res.status(200).json({ message: 'Administrador eliminado.' });
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

module.exports = { getAdmins, createAdmin, deleteAdmin };
