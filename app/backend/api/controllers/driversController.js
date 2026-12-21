const mongoose = require('mongoose');
const Driver = require('../models/Driver');
const Turn = require('../models/Turn');
const Ride = require('../models/Ride');
const Refuel = require('../models/Refuel');
const { hashPassword, isValidPassword } = require('../utils/password');
const { COMMON_ERRORS, invalidIdMessage, notFoundMessage } = require('../constants/errorMessages');

const isDatabaseConnected = () => mongoose.connection.readyState === 1;

const PASSWORD_VALIDATION_MESSAGE =
  'A password deve ter pelo menos 6 caracteres e incluir letras e numeros.';

const isAdminRequest = (req) => req.user?.role === 'admin';
const isGestorRequest = (req) => req.user?.role === 'gestor';
const isPrivilegedRequest = (req) => isAdminRequest(req) || isGestorRequest(req);

const getEffectiveDriverId = (req) => req.user?.driverId || req.user?.id;
const canAccessDriver = (req, id) => isPrivilegedRequest(req) || id === getEffectiveDriverId(req);

const buildDriverPayload = async (body, { requirePassword = false } = {}) => {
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

const handleDriverError = (error, res, fallbackMessage) => {
  if (error.name === 'ValidationError') {
    return res.status(400).json({ message: error.message });
  }

  if (error.code === 11000) {
    if (error.keyPattern?.nif || error.keyValue?.nif) {
      return res.status(409).json({ message: 'NIF ja existe' });
    }

    if (error.keyPattern?.numeroCartaConducao || error.keyValue?.numeroCartaConducao) {
      return res.status(409).json({ message: 'Carta de conducao ja existe' });
    }

    return res.status(409).json({ message: 'Motorista ja existe' });
  }

  return res.status(500).json({ message: fallbackMessage });
};

const getDrivers = async (req, res) => {
  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const query = isPrivilegedRequest(req) ? {} : { _id: getEffectiveDriverId(req) };
    const drivers = await Driver.find(query).select('-passwordHash -__v').lean();

    return res.status(200).json(drivers);
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

const getDriverById = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: invalidIdMessage('Motorista') });
  }

  if (!canAccessDriver(req, id)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const driver = await Driver.findById(id).select('-passwordHash -__v').lean();

    if (!driver) {
      return res.status(404).json({ message: notFoundMessage('Motorista') });
    }

    return res.status(200).json(driver);
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

const createDriver = async (req, res) => {
  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const driverPayload = await buildDriverPayload(req.body, { requirePassword: true });
    const createdDriver = await Driver.create(driverPayload);
    const driver = await Driver.findById(createdDriver._id).select('-passwordHash -__v').lean();

    return res.status(201).json(driver);
  } catch (error) {
    return handleDriverError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

const updateDriver = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: invalidIdMessage('Motorista') });
  }

  if (!canAccessDriver(req, id)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const driverPayload = await buildDriverPayload(req.body);
    const driver = await Driver.findByIdAndUpdate(id, driverPayload, {
      new: true,
      runValidators: true
    }).select('-passwordHash -__v').lean();

    if (!driver) {
      return res.status(404).json({ message: notFoundMessage('Motorista') });
    }

    return res.status(200).json(driver);
  } catch (error) {
    return handleDriverError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

const deleteDriver = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: invalidIdMessage('Motorista') });
  }

  if (!canAccessDriver(req, id)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const driver = await Driver.findById(id).lean();

    if (!driver) {
      return res.status(404).json({ message: notFoundMessage('Motorista') });
    }

    const [turnCount, rideCount, refuelCount] = await Promise.all([
      Turn.countDocuments({ driver: id }),
      Ride.countDocuments({ driver: id }),
      Refuel.countDocuments({ driver: id })
    ]);

    if (turnCount > 0) {
      return res.status(409).json({ message: `Não é possível remover o motorista porque tem ${turnCount} turno(s) associado(s).` });
    }
    if (rideCount > 0) {
      return res.status(409).json({ message: `Não é possível remover o motorista porque tem ${rideCount} viagem(ns) associada(s).` });
    }
    if (refuelCount > 0) {
      return res.status(409).json({ message: `Não é possível remover o motorista porque tem ${refuelCount} abastecimento(s) associado(s).` });
    }

    const [hasTurn, hasRide, hasRefuel] = await Promise.all([
      Turn.exists({ driver: id }),
      Ride.exists({
        $or: [
          { driver: id },
          { acceptedBy: id }
        ]
      }),
      Refuel.exists({ driver: id })
    ]);

    if (hasTurn || hasRide || hasRefuel) {
      return res.status(409).json({
        message: 'Nao e possivel apagar o motorista porque existem turnos, viagens ou abastecimentos associados.'
      });
    }

    await Driver.findByIdAndDelete(id);

    return res.status(200).json({ message: 'Motorista eliminado.' });
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

module.exports = {
  getDrivers,
  getDriverById,
  createDriver,
  updateDriver,
  deleteDriver
};
