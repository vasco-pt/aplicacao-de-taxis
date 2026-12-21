const mongoose = require('mongoose');
const Passenger = require('../models/Passenger');
const { hashPassword, isValidPassword } = require('../utils/password');
const { COMMON_ERRORS, invalidIdMessage, notFoundMessage } = require('../constants/errorMessages');

const isDatabaseConnected = () => mongoose.connection.readyState === 1;
const PASSWORD_VALIDATION_MESSAGE =
  'A password deve ter pelo menos 6 caracteres e incluir letras e numeros.';
const hasRole = (req, role) => Array.isArray(req.user?.roles) && req.user.roles.includes(role);
const isAdminRequest = (req) => req.user?.role === 'admin' || hasRole(req, 'admin');
const isPassengerRequest = (req) => req.user?.type === 'passenger' || hasRole(req, 'passenger');
const getPassengerId = (req) => req.user?.type === 'passenger' ? req.user.id : req.user?.passengerId;
const canAccessPassenger = (req, id) => {
  if (isAdminRequest(req)) return true;
  if (isPassengerRequest(req) && id === req.user.id) return true;
  // Utilizador dual-role (driver+passenger) a aceder ao seu perfil de passageiro
  if (req.user?.passengerId && id === req.user.passengerId) return true;
  return false;
};

const buildPassengerPayload = async (body, { requirePassword = false } = {}) => {
  const payload = { ...body };

  if (payload.password !== undefined) {
    if (!isValidPassword(payload.password)) {
      const error = new Error(PASSWORD_VALIDATION_MESSAGE);
      error.name = 'ValidationError';
      throw error;
    }

    payload.passwordHash = await hashPassword(payload.password);
    delete payload.password;
  } else if (requirePassword) {
    const error = new Error(PASSWORD_VALIDATION_MESSAGE);
    error.name = 'ValidationError';
    throw error;
  }

  return payload;
};

const handlePassengerError = (error, res, fallbackMessage) => {
  if (error.name === 'ValidationError') {
    return res.status(400).json({ message: error.message });
  }

  if (error.code === 11000) {
    const field = Object.keys(error.keyPattern)[0];
    return res.status(409).json({ message: `${field} ja existe` });
  }

  return res.status(500).json({ message: fallbackMessage });
};

const getPassengers = async (req, res) => {
  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const passengerId = getPassengerId(req);
    const query = isAdminRequest(req)
      ? {}
      : isPassengerRequest(req) && passengerId
        ? { _id: passengerId }
        : null;

    if (query === null) {
      return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const passengers = await Passenger.find(query).select('-passwordHash -__v').lean();
    return res.status(200).json(passengers);
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

const getPassengerById = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: invalidIdMessage('Passageiro') });
  }

  if (!canAccessPassenger(req, id)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const passenger = await Passenger.findById(id).select('-passwordHash -__v').lean();

    if (!passenger) {
      return res.status(404).json({ message: notFoundMessage('Passageiro') });
    }

    return res.status(200).json(passenger);
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

const createPassenger = async (req, res) => {
  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const passengerPayload = await buildPassengerPayload(req.body, { requirePassword: true });
    const createdPassenger = await Passenger.create(passengerPayload);
    const passenger = await Passenger.findById(createdPassenger._id)
      .select('-passwordHash -__v')
      .lean();

    return res.status(201).json(passenger);
  } catch (error) {
    return handlePassengerError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

const updatePassenger = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: invalidIdMessage('Passageiro') });
  }

  if (!canAccessPassenger(req, id)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const passengerPayload = await buildPassengerPayload(req.body);
    const passenger = await Passenger.findByIdAndUpdate(id, passengerPayload, {
      new: true,
      runValidators: true
    }).select('-passwordHash -__v').lean();

    if (!passenger) {
      return res.status(404).json({ message: notFoundMessage('Passageiro') });
    }

    return res.status(200).json(passenger);
  } catch (error) {
    return handlePassengerError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

const deletePassenger = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: invalidIdMessage('Passageiro') });
  }

  if (!canAccessPassenger(req, id)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const passenger = await Passenger.findByIdAndDelete(id).lean();

    if (!passenger) {
      return res.status(404).json({ message: notFoundMessage('Passageiro') });
    }

    return res.status(200).json({ message: 'Passageiro eliminado.' });
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

module.exports = {
  getPassengers,
  getPassengerById,
  createPassenger,
  updatePassenger,
  deletePassenger
};
