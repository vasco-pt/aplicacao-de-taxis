const mongoose = require('mongoose');
const Ride = require('../models/Ride');
const Turn = require('../models/Turn');
const calculateRidePrice = require('../utils/calculateRidePrice');
const {
  ALLOWED_RIDE_STATUSES,
  isValidRideStatusTransition
} = require('../constants/rideStatus');
const wsService = require('../services/wsService');
const { generateInvoiceForRide } = require('../services/invoiceService');
const { COMMON_ERRORS, invalidStatusTransitionMessage } = require('../constants/errorMessages');
require('../models/Passenger');
require('../models/Driver');
require('../models/Taxi');

const Invoice = require('../models/Invoice');

const isDatabaseConnected = () => mongoose.connection.readyState === 1;
const isAdminRequest = (req) => req.user?.role === 'admin';
const isGestorRequest = (req) => req.user?.role === 'gestor' || req.user?.role === 'manager';
const isPassengerRequest = (req) => 
  req.user?.type === 'passenger' || 
  (Array.isArray(req.user?.roles) && req.user.roles.includes('passenger'));

const getPassengerId = (req) => req.user?.passengerId || req.user?.id;
const getIdString = (value) => value?._id?.toString?.() || value?.toString?.() || '';
const getEffectiveDriverId = (req) => req.user?.driverId || req.user?.id;

const normalizeRidePayload = (payload) => ({
  ...payload,
  passenger: Array.isArray(payload.passenger) ? payload.passenger : [payload.passenger]
});

const createRideError = (statusCode, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const assertRidePeriodFitsTurn = (payload, turn) => {
  const turnStart = new Date(turn.dataInicio);
  const turnEnd = new Date(turn.dataFim);
  const rideStart = payload.horarioInicio ? new Date(payload.horarioInicio) : null;
  const rideEnd = payload.horarioFim ? new Date(payload.horarioFim) : null;

  if (rideStart && (rideStart < turnStart || rideStart > turnEnd)) {
    throw createRideError(400, 'O inicio da viagem tem de estar dentro do periodo do turno selecionado.');
  }

  if (rideEnd && (rideEnd < turnStart || rideEnd > turnEnd)) {
    throw createRideError(400, 'O fim da viagem tem de estar dentro do periodo do turno selecionado.');
  }
};

const applySelectedTurnToPayload = async (payload) => {
  if (!payload.turn) {
    return payload;
  }

  const turn = await Turn.findById(payload.turn).select('driver taxi dataInicio dataFim');

  if (!turn) {
    throw createRideError(404, 'Turno selecionado nao encontrado.');
  }

  if (payload.driver && getIdString(payload.driver) !== getIdString(turn.driver)) {
    throw createRideError(400, 'O motorista indicado nao pertence ao turno selecionado.');
  }

  if (payload.taxi && getIdString(payload.taxi) !== getIdString(turn.taxi)) {
    throw createRideError(400, 'O taxi indicado nao pertence ao turno selecionado.');
  }

  assertRidePeriodFitsTurn(payload, turn);

  return {
    ...payload,
    driver: turn.driver,
    taxi: turn.taxi
  };
};

const getRidePrice = (payload, passengerCount) => {
  const manualPrice = Number(payload.preco);

  if (Number.isFinite(manualPrice) && manualPrice > 0) {
    return Math.round(manualPrice * 100) / 100;
  }

  return calculateRidePrice(payload.km, passengerCount);
};

const prepareRidePayload = async (payload) => {
  const normalizedPayload = normalizeRidePayload(payload);
  const payloadWithTurn = await applySelectedTurnToPayload(normalizedPayload);
  const passengerCount = normalizedPayload.passenger.length;

  return {
    ...payloadWithTurn,
    n_pessoas: passengerCount,
    preco: getRidePrice(payloadWithTurn, passengerCount)
  };
};

const rideFilterForUser = (req) => {
  if (isAdminRequest(req)) return {};

  const passId = getPassengerId(req);
  
  if (isPassengerRequest(req) && req.user?.type === 'passenger') {
    return { passenger: passId };
  }

  // Motorista (possivelmente com papel de passageiro também)
  const driverClauses = [
    { driver: getEffectiveDriverId(req) },
    { status: 'pending', driver: null, acceptedBy: null }
  ];

  if (!passId || req.user?.type !== 'driver') {
    return { $or: driverClauses };
  }

  return { $or: [...driverClauses, { passenger: passId }] };
};

const rideQuery = (filter = {}) => Ride.find(filter)
  .populate('passenger', '-passwordHash -__v')
  .populate('driver', '-passwordHash -__v')
  .populate('acceptedBy', '-passwordHash -__v')
  .populate('taxi', '-__v')
  .populate('turn')
  .select('-__v');

const rideByIdQuery = (id) => Ride.findById(id)
  .populate('passenger', '-passwordHash -__v')
  .populate('driver', '-passwordHash -__v')
  .populate('acceptedBy', '-passwordHash -__v')
  .populate('taxi', '-__v')
  .populate('turn')
  .select('-__v');

const handleRideError = (error, res, fallbackMessage) => {
  if (error.statusCode) {
    return res.status(error.statusCode).json({ message: error.message });
  }

  if (error.name === 'ValidationError') {
    return res.status(400).json({ message: error.message });
  }

  return res.status(500).json({ message: fallbackMessage });
};

const getRideOwnerId = (ride) => (
  ride.acceptedBy?._id?.toString?.()
  || ride.acceptedBy?.toString?.()
  || ride.driver?._id?.toString?.()
  || ride.driver?.toString?.()
);

const canManageRide = (req, ride) => isAdminRequest(req) || isGestorRequest(req) || getRideOwnerId(ride) === getEffectiveDriverId(req);

const isPassengerOfRide = (req, ride) => {
  const candidatePassengerId = getPassengerId(req);

  if (!candidatePassengerId) return false;

  const passengers = Array.isArray(ride.passenger) ? ride.passenger : [];
  return passengers.some((p) => {
    const pid = p?._id?.toString?.() || p?.toString?.();
    return pid === candidatePassengerId;
  });
};

const canCancelRide = (req, ride) => {
  if (isAdminRequest(req)) return true;

  if (['pending', 'accepted'].includes(ride.status) && isPassengerOfRide(req, ride)) {
    return true;
  }

  return ride.status === 'accepted' && canManageRide(req, ride);
};
const canReadRide = (req, ride) => {
  if (isAdminRequest(req) || canManageRide(req, ride)) {
    return true;
  }

  if (!isPassengerRequest(req)) {
    return false;
  }

  const passId = getPassengerId(req);
  const passengers = Array.isArray(ride.passenger) ? ride.passenger : [];
  return passengers.some((passenger) => {
    const passengerId = passenger?._id?.toString?.() || passenger?.toString?.();
    return passengerId === passId;
  });
};

const finalizeRideStatusUpdate = async (id) => {
  const updatedRide = await rideByIdQuery(id);
  return typeof updatedRide.toObject === 'function'
    ? updatedRide.toObject()
    : { ...updatedRide };
};

const attachInvoiceIfCompleted = async (responseBody, status) => {
  if (status !== 'completed') {
    return responseBody;
  }

  const invoice = await generateInvoiceForRide(responseBody);
  return {
    ...responseBody,
    invoice: typeof invoice.toObject === 'function' ? invoice.toObject() : invoice
  };
};

const applyRideStatusTransition = async (req, res, status) => {
  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: 'Database not connected' });
  }

  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: 'Invalid ride id' });
  }

  if (!status || !ALLOWED_RIDE_STATUSES.includes(status)) {
    return res.status(400).json({ message: 'Invalid ride status' });
  }

  try {
    const ride = await Ride.findById(id);

    if (!ride) {
      return res.status(404).json({ message: 'Ride not found' });
    }

    const currentStatus = ride.status;

    if (!isValidRideStatusTransition(currentStatus, status)) {
      return res.status(400).json({ message: invalidStatusTransitionMessage() });
    }

    if (status === 'accepted') {
      const effectiveDriverId = getEffectiveDriverId(req);
      const activeTurn = await Turn.findOne({
        driver: effectiveDriverId,
        dataInicio: { $lte: new Date() },
        dataFim: { $gte: new Date() }
      });

      if (!activeTurn) {
        return res.status(400).json({ message: 'Motorista nao tem um turno ativo no momento.' });
      }

      const rideInProgress = await Ride.findOne({
        _id: { $ne: id },
        status: { $in: ['accepted', 'ongoing'] },
        $or: [{ driver: effectiveDriverId }, { acceptedBy: effectiveDriverId }]
      }).select('_id').lean();

      if (rideInProgress) {
        return res.status(409).json({ message: 'Já tens uma viagem em curso. Conclui ou cancela-a antes de aceitar outra.' });
      }

      // Operação atómica para garantir que apenas um motorista aceita
      const updatedRide = await Ride.findOneAndUpdate(
        { _id: id, status: 'pending' },
        { 
          status: 'accepted',
          acceptedBy: effectiveDriverId,
          driver: effectiveDriverId,
          turn: activeTurn._id,
          taxi: activeTurn.taxi
        },
        { new: true }
      );

      if (!updatedRide) {
        return res.status(409).json({ message: 'Esta viagem ja nao esta disponivel (ja foi aceite ou cancelada).' });
      }

      const responseBody = await finalizeRideStatusUpdate(id);
      wsService.broadcast('ride:updated', { id: responseBody._id?.toString(), status: responseBody.status });
      return res.status(200).json(responseBody);
    }

    // Para outros estados mantemos a lógica de salvamento controlado
    if (status === 'cancelled') {
      if (!canCancelRide(req, ride)) {
        return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
      }
    } else if (!canManageRide(req, ride)) {
      // Permitir que o passageiro também possa marcar o início da viagem (motorista chegou)
      const isPassengerStartingAcceptedRide = status === 'ongoing' && currentStatus === 'accepted' && isPassengerOfRide(req, ride);

      if (!isPassengerStartingAcceptedRide) {
        const message = status === 'ongoing'
          ? 'Nao tem permissoes para iniciar esta viagem.'
          : COMMON_ERRORS.ACCESS_DENIED;
        return res.status(403).json({ message });
      }
    }

    const statusUpdate = { status };

    if (status === 'ongoing') {
      statusUpdate.horarioInicio = new Date();
      statusUpdate.horarioFim = undefined;
    }

    if (status === 'completed') {
      statusUpdate.horarioInicio = ride.horarioInicio || new Date();
      statusUpdate.horarioFim = new Date();
    }

    // Atualizacao atomica com guarda no estado atual: impede que duas transicoes
    // concorrentes (ex.: dois finish em simultaneo) passem ambas o check da FSM.
    const transitionedRide = await Ride.findOneAndUpdate(
      { _id: id, status: currentStatus },
      statusUpdate,
      { new: true }
    );

    if (!transitionedRide) {
      return res.status(409).json({ message: 'A viagem foi alterada entretanto. Atualiza e tenta novamente.' });
    }

    let responseBody = await finalizeRideStatusUpdate(id);

    // Se a viagem foi cancelada após ser aceite, gera fatura de 5€ (taxa de cancelamento)
    if (status === 'cancelled' && currentStatus === 'accepted') {
      const cancelInvoice = await generateInvoiceForRide(responseBody, {
        valor: 5,
        allowCancelled: true
      });
      responseBody = {
        ...responseBody,
        invoice: typeof cancelInvoice.toObject === 'function' ? cancelInvoice.toObject() : cancelInvoice
      };
    } else {
      responseBody = await attachInvoiceIfCompleted(responseBody, status);
    }

    wsService.broadcast('ride:updated', { id: responseBody._id?.toString(), status: responseBody.status });
    return res.status(200).json(responseBody);
  } catch (error) {
    return handleRideError(error, res, 'Failed to update ride status');
  }
};

exports.getAllRides = async (req, res) => {
  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: 'Database not connected' });
  }

  try {
    const rides = await rideQuery(rideFilterForUser(req));
    return res.status(200).json(rides);
  } catch (error) {
    return handleRideError(error, res, 'Failed to fetch rides');
  }
};

exports.getRideById = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: 'Invalid ride id' });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: 'Database not connected' });
  }

  try {
    const ride = await rideByIdQuery(id);

    if (!ride) {
      return res.status(404).json({ message: 'Ride not found' });
    }

    if (!canReadRide(req, ride)) {
      return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
    }

    return res.status(200).json(ride);
  } catch (error) {
    return handleRideError(error, res, 'Failed to fetch ride');
  }
};

exports.createRide = async (req, res) => {
  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: 'Database not connected' });
  }

  try {
    const payload = isPassengerRequest(req)
      ? {
        ...req.body,
        passenger: getPassengerId(req),
        driver: undefined,
        taxi: undefined,
        turn: undefined,
        preco: undefined
      }
      : req.body;
    const ride = await Ride.create(await prepareRidePayload(payload));
    const createdRide = await rideByIdQuery(ride._id);

    wsService.broadcast('ride:created', { id: ride._id.toString(), status: 'pending' });
    return res.status(201).json(createdRide);
  } catch (error) {
    return handleRideError(error, res, 'Failed to create ride');
  }
};

exports.updateRide = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: 'Invalid ride id' });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: 'Database not connected' });
  }

  try {
    const existingRide = await Ride.findById(id);

    if (!existingRide) {
      return res.status(404).json({ message: 'Ride not found' });
    }

    if (!canManageRide(req, existingRide)) {
      return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
    }

    // Uma viagem em curso, concluida ou cancelada e imutavel: editar km/rota/
    // passageiros recalcularia o preco e divergiria de uma fatura ja emitida.
    if (!['pending', 'accepted'].includes(existingRide.status)) {
      return res.status(409).json({
        message: 'So e possivel editar viagens pendentes ou aceites.'
      });
    }

    const ride = await Ride.findByIdAndUpdate(id, await prepareRidePayload(req.body), {
      new: true,
      runValidators: true
    })
      .populate('passenger', '-passwordHash -__v')
      .populate('driver', '-passwordHash -__v')
      .populate('acceptedBy', '-passwordHash -__v')
      .populate('taxi', '-__v')
      .populate('turn')
      .select('-__v');

    if (!ride) {
      return res.status(404).json({ message: 'Ride not found' });
    }

    return res.status(200).json(ride);
  } catch (error) {
    return handleRideError(error, res, 'Failed to update ride');
  }
};

exports.updateRideStatus = async (req, res) => {
  const { status } = req.body;
  return applyRideStatusTransition(req, res, status);
};

exports.startRide = async (req, res) => applyRideStatusTransition(req, res, 'ongoing');

exports.finishRide = async (req, res) => applyRideStatusTransition(req, res, 'completed');

exports.deleteRide = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: 'Invalid ride id' });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: 'Database not connected' });
  }

  try {
    const existingRide = await Ride.findById(id);

    if (!existingRide) {
      return res.status(404).json({ message: 'Ride not found' });
    }

    if (!canManageRide(req, existingRide)) {
      return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
    }

    await Promise.all([
      Ride.findByIdAndDelete(id),
      Invoice.deleteMany({ ride: id })
    ]);

    return res.status(200).json({ message: 'Ride deleted successfully' });
  } catch (error) {
    return handleRideError(error, res, 'Failed to delete ride');
  }
};

exports.passengerCancelRide = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: 'Invalid ride id' });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: 'Database not connected' });
  }

  try {
    const ride = await Ride.findById(id);

    if (!ride) {
      return res.status(404).json({ message: 'Ride not found' });
    }

    if (!isPassengerOfRide(req, ride)) {
      return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
    }

    if (!['pending', 'accepted'].includes(ride.status)) {
      return res.status(409).json({ message: 'Só é possível cancelar viagens em espera ou aceites.' });
    }

    let invoice = null;

    if (ride.status === 'accepted') {
      // Create a 5€ cancellation fee invoice
      invoice = await generateInvoiceForRide(ride.toObject(), { valor: 5, allowCancelled: true });
    }

    // Always delete the ride from DB as requested by user
    await Ride.findByIdAndDelete(id);
    
    // Cleanup any related invoices if pending, but keep the 5€ one if created
    if (ride.status === 'pending') {
      await Invoice.deleteMany({ ride: id });
    }

    wsService.broadcast('ride:updated', { id: String(id), status: 'cancelled' });

    return res.status(200).json({
      message: ride.status === 'accepted'
        ? 'Viagem cancelada. Foi gerada uma fatura de 5€ por cancelamento após aceitação.'
        : 'Viagem cancelada com sucesso.',
      invoice: invoice
        ? (typeof invoice.toObject === 'function' ? invoice.toObject() : invoice)
        : null
    });
  } catch (error) {
    console.error('Passenger Cancel Error:', error);
    return handleRideError(error, res, 'Não foi possível cancelar a viagem.');
  }
};

exports.driverCancelRide = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: 'Invalid ride id' });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: 'Database not connected' });
  }

  try {
    const ride = await Ride.findById(id);

    if (!ride) {
      return res.status(404).json({ message: 'Ride not found' });
    }

    if (!canManageRide(req, ride)) {
      return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
    }

    if (ride.status !== 'accepted') {
      return res.status(400).json({ message: 'Só é possível cancelar viagens no estado "aceite".' });
    }

    // 1. Create a NEW cancelled copy for tracking (this will have a new ID)
    const rideCopy = ride.toObject();
    delete rideCopy._id; // Removing the ID so Mongoose generates a new one
    delete rideCopy.createdAt;
    delete rideCopy.updatedAt;
    rideCopy.status = 'cancelled';
    await Ride.create(rideCopy);

    // 2. Revert the original ride to pending and remove driver/taxi/turn association
    const updatedRide = await Ride.findByIdAndUpdate(id, {
      status: 'pending',
      driver: null,
      acceptedBy: null,
      turn: null,
      taxi: null
    }, { new: true });

    const responseBody = await finalizeRideStatusUpdate(id);
    wsService.broadcast('ride:updated', { id: String(id), status: 'pending' });

    return res.status(200).json({
      message: 'Cancelamento efetuado. A viagem voltou ao estado de espera.',
      ride: responseBody
    });
  } catch (error) {
    console.error('Driver Cancel Error:', error);
    return handleRideError(error, res, 'Não foi possível cancelar a viagem.');
  }
};
