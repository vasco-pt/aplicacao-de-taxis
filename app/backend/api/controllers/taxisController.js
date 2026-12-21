const Taxi = require('../models/Taxi');
const Turn = require('../models/Turn');
const Ride = require('../models/Ride');
const Refuel = require('../models/Refuel');
const Invoice = require('../models/Invoice');
const mongoose = require('mongoose');
const { COMMON_ERRORS, invalidIdMessage, notFoundMessage } = require('../constants/errorMessages');

const isAdminRequest = (req) => req.user?.role === 'admin';

const isAdminOrGestorRequest = (req) =>
  req.user?.role === 'admin' ||
  req.user?.role === 'gestor' ||
  req.user?.role === 'manager' ||
  (Array.isArray(req.user?.roles) && (req.user.roles.includes('admin') || req.user.roles.includes('gestor')));

function requireAdmin(req, res) {
  if (isAdminRequest(req)) {
    return false;
  }

  res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  return true;
}

const getTaxiValidationMessage = (error) => {
  const anoCompraError = error.errors?.anoCompra;
  const matriculaError = error.errors?.matricula;
  const tipoMotorError = error.errors?.tipo_motor;

  if (anoCompraError?.kind === 'max') {
    return `O ano de compra nao pode ser superior a ${new Date().getFullYear()}.`;
  }

  if (anoCompraError?.kind === 'min') {
    return 'O ano de compra nao pode ser inferior a 1900.';
  }

  if (matriculaError) {
    return matriculaError.message;
  }

  if (tipoMotorError) {
    return tipoMotorError.message;
  }

  return error.message;
};

const validateTaxiBusinessRules = (payload) => {
  if (payload.matricula !== undefined && !Taxi.isValidMatricula(payload.matricula)) {
    const error = new Error('A matricula deve seguir um formato portugues valido, como AA-00-BB, 00-AA-00, 00-00-AA ou AA-00-00.');
    error.statusCode = 400;
    throw error;
  }

  if (!Taxi.isEngineCompatibleWithVehicle(payload.marca, payload.modelo, payload.tipo_motor)) {
    const error = new Error('O tipo de motor nao e compativel com a marca/modelo selecionados.');
    error.statusCode = 400;
    throw error;
  }
};

const handleTaxiError = (error, res, fallbackMessage) => {
  if (error.statusCode) {
    return res.status(error.statusCode).json({ message: error.message });
  }

  if (error.name === 'ValidationError') {
    return res.status(400).json({ message: getTaxiValidationMessage(error) });
  }

  if (error.code === 11000) {
    return res.status(409).json({ message: 'Taxi ja existe' });
  }

  return res.status(500).json({ message: fallbackMessage });
};

exports.createTaxi = async (req, res) => {
  if (!isAdminOrGestorRequest(req)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  try {
    validateTaxiBusinessRules(req.body);
    const taxi = new Taxi(req.body);
    await taxi.save();
    return res.status(201).json(taxi);
  } catch (error) {
    return handleTaxiError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

exports.getAllTaxis = async (req, res) => {
  try {
    const taxis = await Taxi.find().populate('viagens').populate('turnos');
    return res.status(200).json(taxis);
  } catch (error) {
    return handleTaxiError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

exports.getTaxi = async (req, res) => {
  try {
    const taxi = await Taxi.findById(req.params.id).populate('viagens').populate('turnos');

    if (!taxi) {
      return res.status(404).json({ message: notFoundMessage('Taxi') });
    }

    return res.status(200).json(taxi);
  } catch (error) {
    return handleTaxiError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

exports.getTaxiByDriver = async (req, res) => {
  try {
    const turn = await Turn.findOne({ driver: req.params.driverId })
      .populate('taxi')
      .sort({ dataInicio: -1 });

    if (!turn || !turn.taxi) {
      return res.status(404).json({ message: 'Motorista sem taxi associado.' });
    }

    return res.status(200).json(turn.taxi);
  } catch (error) {
    return handleTaxiError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

exports.getAvailableTaxisByTurn = async (req, res) => {
  const { turnId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(turnId)) {
    return res.status(400).json({ message: invalidIdMessage('Turno') });
  }

  try {
    const turn = await Turn.findById(turnId).select('taxi dataInicio dataFim');

    if (!turn) {
      return res.status(404).json({ message: 'Turno nao encontrado' });
    }

    const conflictingTurns = await Turn.find({
      _id: { $ne: turnId },
      dataInicio: { $lt: turn.dataFim },
      dataFim: { $gt: turn.dataInicio }
    }).select('taxi');

    const unavailableTaxiIds = conflictingTurns
      .map((conflictingTurn) => conflictingTurn.taxi?.toString?.())
      .filter(Boolean);

    const taxis = await Taxi.find({
      _id: { $nin: unavailableTaxiIds }
    });

    return res.status(200).json({ data: taxis });
  } catch (error) {
    return handleTaxiError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

exports.updateTaxi = async (req, res) => {
  if (requireAdmin(req, res)) return;

  try {
    const existingTaxi = await Taxi.findById(req.params.id);

    if (!existingTaxi) {
      return res.status(404).json({ message: notFoundMessage('Taxi') });
    }

    const nextPayload = {
      marca: req.body.marca ?? existingTaxi.marca,
      modelo: req.body.modelo ?? existingTaxi.modelo,
      tipo_motor: req.body.tipo_motor ?? existingTaxi.tipo_motor,
      matricula: req.body.matricula ?? existingTaxi.matricula
    };
    validateTaxiBusinessRules(nextPayload);

    const taxi = await Taxi.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true
    });

    if (!taxi) {
      return res.status(404).json({ message: notFoundMessage('Taxi') });
    }

    return res.status(200).json(taxi);
  } catch (error) {
    return handleTaxiError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

exports.deleteTaxi = async (req, res) => {
  if (requireAdmin(req, res)) return;

  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ message: invalidIdMessage('Taxi') });
  }

  try {
    const taxi = await Taxi.findById(req.params.id).lean();

    if (!taxi) {
      return res.status(404).json({ message: notFoundMessage('Taxi') });
    }

    const [turnCount, rideCount, refuelCount, invoiceCount] = await Promise.all([
      Turn.countDocuments({ taxi: req.params.id }),
      Ride.countDocuments({ taxi: req.params.id }),
      Refuel.countDocuments({ taxi: req.params.id }),
      Invoice.countDocuments({ taxi: req.params.id })
    ]);

    if (turnCount > 0) {
      return res.status(409).json({ message: `Não é possível remover o táxi porque tem ${turnCount} turno(s) associado(s).` });
    }
    if (rideCount > 0) {
      return res.status(409).json({ message: `Não é possível remover o táxi porque tem ${rideCount} viagem(ns) associada(s).` });
    }
    if (refuelCount > 0) {
      return res.status(409).json({ message: `Não é possível remover o táxi porque tem ${refuelCount} abastecimento(s) associado(s).` });
    }
    if (invoiceCount > 0) {
      return res.status(409).json({ message: `Não é possível remover o táxi porque tem ${invoiceCount} fatura(s) associada(s).` });
    }

    await Taxi.findByIdAndDelete(req.params.id);
    return res.status(200).json({ message: 'Taxi eliminado.' });
  } catch (error) {
    return handleTaxiError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

exports.getTaxiSummary = async (req, res) => {
  try {
    const taxis = await Taxi.find().lean();
    const taxiIds = taxis.map((t) => t._id);
    const now = new Date();

    const [lastRefuels, activeTurns, lastTurns] = await Promise.all([
      Refuel.aggregate([
        { $match: { taxi: { $in: taxiIds } } },
        { $sort: { dataInicio: -1, data: -1, createdAt: -1 } },
        { $group: {
          _id: '$taxi',
          lastRefuelDate: { $first: '$dataInicio' },
          refuelCount: { $sum: 1 },
          lastRefuelMileage: { $first: '$quilometragem_atual' }
        } }
      ]),
      Turn.find({ taxi: { $in: taxiIds }, dataInicio: { $lte: now }, dataFim: { $gte: now } })
        .populate('driver', 'nome nif')
        .lean(),
      Turn.aggregate([
        { $match: { taxi: { $in: taxiIds } } },
        { $sort: { dataFim: -1 } },
        { $group: { _id: '$taxi', lastUsedDate: { $first: '$dataFim' } } }
      ])
    ]);

    const refuelMap = Object.fromEntries(lastRefuels.map((r) => [r._id.toString(), r]));
    const activeTurnMap = Object.fromEntries(activeTurns.map((t) => [t.taxi.toString(), t]));
    const lastTurnMap = Object.fromEntries(lastTurns.map((t) => [t._id.toString(), t]));

    const summary = taxis.map((taxi) => {
      const id = taxi._id.toString();
      const rf = refuelMap[id];
      const at = activeTurnMap[id];
      const lt = lastTurnMap[id];
      return {
        ...taxi,
        quilometragem_atual: (rf && Number.isFinite(rf.lastRefuelMileage)) ? rf.lastRefuelMileage : 0,
        lastRefuelDate: rf?.lastRefuelDate || null,
        refuelCount: rf?.refuelCount || 0,
        isCurrentlyInUse: Boolean(at),
        activeTurnDriver: at?.driver || null,
        activeTurnId: at?._id || null,
        lastUsedDate: lt?.lastUsedDate || null
      };
    });

    return res.status(200).json(summary);
  } catch (error) {
    return handleTaxiError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};

exports.getTaxiDetail = async (req, res) => {
  try {
    const taxi = await Taxi.findById(req.params.id);
    if (!taxi) {
      return res.status(404).json({ message: notFoundMessage('Taxi') });
    }

    const [rides, turns, refuels] = await Promise.all([
      Ride.find({ taxi: req.params.id })
        .populate('driver', 'nome nif')
        .populate('acceptedBy', 'nome nif')
        .populate('passenger', 'nome nif')
        .sort({ createdAt: -1 })
        .lean(),
      Turn.find({ taxi: req.params.id })
        .populate('driver', 'nome nif')
        .sort({ dataInicio: -1 })
        .lean(),
      Refuel.find({ taxi: req.params.id })
        .populate('driver', 'nome nif')
        .populate('turn', 'dataInicio dataFim')
        .sort({ dataInicio: -1, data: -1, createdAt: -1 })
        .lean()
    ]);

    const completedRides = rides.filter((r) => r.status === 'completed');
    const totalKm = completedRides.reduce((sum, r) => sum + (r.km || 0), 0);
    const totalSpent = refuels.reduce((sum, r) => sum + (r.custo_total || 0), 0);

    const lastRide = rides[0] || null;
    const lastTurn = turns[0] || null;
    const lastDriver = lastTurn?.driver || lastRide?.driver || lastRide?.acceptedBy || null;
    const lastRefuel = refuels[0] || null;

    return res.status(200).json({
      taxi: taxi.toJSON(),
      rides,
      turns,
      refuels,
      stats: {
        totalKm: Math.round(totalKm * 10) / 10,
        totalSpent: Math.round(totalSpent * 100) / 100,
        totalRides: rides.length,
        completedRides: completedRides.length,
        totalTurns: turns.length,
        totalRefuels: refuels.length
      },
      lastRide,
      lastTurn,
      lastDriver,
      lastRefuel
    });
  } catch (error) {
    return handleTaxiError(error, res, COMMON_ERRORS.GENERIC_FAILURE);
  }
};
