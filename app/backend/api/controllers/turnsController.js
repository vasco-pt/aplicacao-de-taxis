const mongoose = require('mongoose');
const Turn = require('../models/Turn');
const Ride = require('../models/Ride');
const Refuel = require('../models/Refuel');
const { COMMON_ERRORS } = require('../constants/errorMessages');
require('../models/Driver');
require('../models/Taxi');

const isDatabaseConnected = () => mongoose.connection.readyState === 1;
const isAdminRequest = (req) => req.user?.role === 'admin';
const isGestorRequest = (req) =>
  req.user?.role === 'gestor' ||
  (Array.isArray(req.user?.roles) && req.user.roles.includes('gestor'));
const isAdminOrGestor = (req) => isAdminRequest(req) || isGestorRequest(req);
const isDriverRequest = (req) =>
  req.user?.role === 'driver' ||
  req.user?.driverId ||
  (Array.isArray(req.user?.roles) && req.user.roles.includes('driver'));
const getEffectiveDriverId = (req) => req.user?.driverId || (isDriverRequest(req) ? req.user?.id : null);
const canManageTurn = (req, turn) => isAdminOrGestor(req) || turn.driver?.toString?.() === getEffectiveDriverId(req);

const turnByIdQuery = (id) => Turn.findById(id)
  .populate('driver', '-passwordHash -__v')
  .populate('taxi', '-__v')
  .populate('rides', 'status origin destination preco km horarioInicio horarioFim')
  .select('-__v');

const findConflictingTurn = ({ taxi, driver, dataInicio, dataFim, excludeId }) => {
  const filter = {
    dataInicio: { $lt: dataFim },
    dataFim: { $gt: dataInicio }
  };

  if (taxi) {
    filter.taxi = taxi;
  }

  if (driver) {
    filter.driver = driver;
  }

  if (excludeId) {
    filter._id = { $ne: excludeId };
  }

  return Turn.findOne(filter);
};

const findConflictingTaxiRide = ({ taxi, dataInicio, dataFim, excludeTurnId }) => {
  if (!taxi) {
    return null;
  }

  const filter = {
    taxi,
    status: { $in: ['accepted', 'ongoing', 'completed'] },
    horarioInicio: { $lt: dataFim },
    horarioFim: { $gt: dataInicio }
  };

  if (excludeTurnId) {
    filter.turn = { $ne: excludeTurnId };
  }

  return Ride.findOne(filter);
};

const ensureTurnDoesNotConflict = async ({ taxi, driver, dataInicio, dataFim, excludeId }) => {
  const conflictingTaxiTurn = await findConflictingTurn({
    taxi,
    dataInicio,
    dataFim,
    excludeId
  });

  if (conflictingTaxiTurn) {
    return {
      status: 409,
      message: 'Taxi ja esta em utilizacao nesse intervalo.'
    };
  }

  const conflictingTaxiRide = await findConflictingTaxiRide({
    taxi,
    dataInicio,
    dataFim,
    excludeTurnId: excludeId
  });

  if (conflictingTaxiRide) {
    return {
      status: 409,
      message: 'Taxi ja esta em utilizacao nesse intervalo.'
    };
  }

  const conflictingDriverTurn = await findConflictingTurn({
    driver,
    dataInicio,
    dataFim,
    excludeId
  });

  if (conflictingDriverTurn) {
    return {
      status: 409,
      message: 'Motorista ja possui um turno nesse intervalo.'
    };
  }

  return null;
};

const handleTurnError = (error, res, fallbackMessage) => {
  if (error.name === 'ValidationError') {
    return res.status(400).json({ success: false, message: error.message });
  }

  return res.status(500).json({ success: false, message: fallbackMessage });
};

// Cria um novo turno
exports.startTurn = async (req, res) => {
  if (!isDatabaseConnected()) {
    return res.status(503).json({ success: false, message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  if (!isAdminOrGestor(req) && req.body.driver !== getEffectiveDriverId(req)) {
    return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
  }

  try {
    const turnStart = req.body.dataInicio ? new Date(req.body.dataInicio) : new Date();
    const turnEnd = new Date(req.body.dataFim);
    const conflict = await ensureTurnDoesNotConflict({
      taxi: req.body.taxi,
      driver: req.body.driver,
      dataInicio: turnStart,
      dataFim: turnEnd
    });

    if (conflict) {
      return res.status(409).json({
        success: false,
        message: conflict.message
      });
    }

    const turn = await Turn.create(req.body);
    const createdTurn = await turnByIdQuery(turn._id);

    return res.status(201).json({ success: true, data: createdTurn });
  } catch (error) {
    return handleTurnError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

// Retorna todos os turnos
exports.getAllTurns = async (req, res) => {
  const driverId = getEffectiveDriverId(req);

  if (!isAdminOrGestor(req) && !driverId) {
    return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
  }

  const filter = isAdminOrGestor(req) ? {} : { driver: driverId };

  try {
    const turns = await Turn.find(filter)
      .populate('driver', '-passwordHash -__v')
      .populate('taxi', '-__v')
      .populate('rides', 'status origin destination preco km horarioInicio horarioFim')
      .select('-__v');
    res.status(200).json({ success: true, data: turns });
  } catch (error) {
    res.status(500).json({ success: false, message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

// Retorna 1 turno
exports.getTurn = async (req, res) => {
  try {
    const turn = await turnByIdQuery(req.params.id);
    if (!turn) return res.status(404).json({ success: false, message: 'Turno nao encontrado' });
    res.status(200).json({ success: true, data: turn });
  } catch (error) {
    res.status(404).json({ success: false, message: 'Turno nao encontrado' });
  }
};

// Retorna turnos associados a certo driver
exports.getTurnsByDriver = async (req, res) => {
  const driverId = getEffectiveDriverId(req);

  if (!isAdminOrGestor(req) && driverId !== req.params.driverId) {
    return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
  }

  try {
    const turns = await Turn.find({ driver: req.params.driverId }).populate('taxi');
    res.status(200).json({ success: true, data: turns });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// Editar Turno
exports.updateTurn = async (req, res) => {
  try {
    const turn = await Turn.findById(req.params.id);
    if (!turn) return res.status(404).json({ success: false, message: 'Turno nao encontrado' });

    if (!canManageTurn(req, turn)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const nextTaxi = req.body.taxi ?? turn.taxi;
    const nextDriver = req.body.driver ?? turn.driver;
    const nextStart = req.body.dataInicio ? new Date(req.body.dataInicio) : turn.dataInicio;
    const nextEnd = req.body.dataFim ? new Date(req.body.dataFim) : turn.dataFim;
    const conflict = await ensureTurnDoesNotConflict({
      taxi: nextTaxi,
      driver: nextDriver,
      dataInicio: nextStart,
      dataFim: nextEnd,
      excludeId: turn._id
    });

    if (conflict) {
      return res.status(409).json({
        success: false,
        message: conflict.message
      });
    }

    Object.assign(turn, req.body);
    await turn.save();

    const updatedTurn = await turnByIdQuery(turn._id);
    res.status(200).json({ success: true, data: updatedTurn });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// Delete Turn
exports.deleteTurn = async (req, res) => {
  try {
    const turn = await Turn.findById(req.params.id);
    if (!turn) return res.status(404).json({ success: false, message: 'Turno nao encontrado' });

    if (!canManageTurn(req, turn)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const [rideCount, refuelCount] = await Promise.all([
      Ride.countDocuments({ turn: req.params.id }),
      Refuel.countDocuments({ turn: req.params.id })
    ]);

    if (rideCount > 0 || refuelCount > 0) {
      return res.status(409).json({
        success: false,
        message: 'Nao e possivel apagar o turno porque existem viagens ou abastecimentos associados.'
      });
    }

    await Turn.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true, message: 'Turno eliminado' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};
