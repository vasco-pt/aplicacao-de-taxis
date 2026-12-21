const Invoice = require('../models/Invoice');
const Ride = require('../models/Ride');
const { generateInvoiceForRide } = require('../services/invoiceService');
const { COMMON_ERRORS } = require('../constants/errorMessages');

const invoicePopulate = {
  path: 'ride',
  populate: [
    { path: 'passenger', select: '-passwordHash -__v' },
    { path: 'driver', select: '-passwordHash -__v' },
    { path: 'acceptedBy', select: '-passwordHash -__v' },
    { path: 'taxi', select: '-__v' },
    { path: 'turn' }
  ]
};

const isAdminRequest = (req) =>
  req.user?.role === 'admin' ||
  (Array.isArray(req.user?.roles) && req.user.roles.includes('admin'));
const isGestorRequest = (req) =>
  req.user?.role === 'gestor' ||
  (Array.isArray(req.user?.roles) && req.user.roles.includes('gestor'));
const isPassengerRequest = (req) => {
  if (req.user?.type === 'passenger') return true;
  return Array.isArray(req.user?.roles) && req.user.roles.includes('passenger');
};
const getPassengerId = (req) =>
  req.user?.type === 'passenger' ? req.user.id : (req.user?.passengerId || null);
const isDriverRequest = (req) =>
  req.user?.role === 'driver' ||
  req.user?.driverId ||
  (Array.isArray(req.user?.roles) && req.user.roles.includes('driver'));
const getEffectiveDriverId = (req) => req.user?.driverId || (isDriverRequest(req) ? req.user?.id : null);

async function findInvoicesByRideFilter(match) {
  const rides = await Ride.find(match).select('_id').lean();
  const rideIds = rides.map((ride) => ride._id);

  if (rideIds.length === 0) {
    return [];
  }

  return Invoice.find({ ride: { $in: rideIds } }).populate(invoicePopulate);
}

function invoiceBelongsToPassenger(invoice, passengerId) {
  const ridePassengers = Array.isArray(invoice?.ride?.passenger) ? invoice.ride.passenger : [];

  return ridePassengers.some((passenger) => {
    const candidateId = passenger?._id?.toString?.() || passenger?.toString?.();
    return candidateId === passengerId;
  });
}

function rideBelongsToPassenger(ride, passengerId) {
  const ridePassengers = Array.isArray(ride?.passenger) ? ride.passenger : [];

  return ridePassengers.some((passenger) => {
    const candidateId = passenger?._id?.toString?.() || passenger?.toString?.();
    return candidateId === passengerId;
  });
}

function getRideDriverId(ride) {
  return ride?.acceptedBy?._id?.toString?.()
    || ride?.acceptedBy?.toString?.()
    || ride?.driver?._id?.toString?.()
    || ride?.driver?.toString?.();
}

function invoiceBelongsToDriver(invoice, driverId) {
  if (!driverId) {
    return false;
  }

  return getRideDriverId(invoice?.ride) === driverId;
}

function buildDriverRideMatch(driverId, extraMatch = {}) {
  return {
    ...extraMatch,
    $or: [
      { driver: driverId },
      { acceptedBy: driverId }
    ]
  };
}

function canManageInvoice(req, invoice) {
  if (isAdminRequest(req) || isGestorRequest(req)) {
    return true;
  }

  if (isPassengerRequest(req)) {
    return false;
  }

  return getRideDriverId(invoice?.ride) === getEffectiveDriverId(req);
}

function canRegisterInvoicePayment(req, invoice) {
  if (isAdminRequest(req) || isGestorRequest(req)) {
    return true;
  }

  if (!isPassengerRequest(req)) {
    return false;
  }

  return invoiceBelongsToPassenger(invoice, getPassengerId(req));
}

function getFinalInvoiceValue(invoice) {
  return Number(invoice.total ?? invoice.valor);
}

function valuesMatch(left, right) {
  return Math.round(Number(left) * 100) === Math.round(Number(right) * 100);
}

function isInvoiceRideCompleted(invoice) {
  const liveStatus = invoice?.ride?.status;
  const snapshotStatus = invoice?.viagem?.estado;
  // Allow payment if ride is completed OR cancelled (for cancellation fees)
  return ['completed', 'cancelled'].includes(liveStatus) || (!invoice?.ride && ['completed', 'cancelled'].includes(snapshotStatus));
}

//Cria uma nova fatura
exports.createInvoice = async (req, res) => {
  try {
    if (!isAdminRequest(req) && !isPassengerRequest(req)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    if (isPassengerRequest(req) && !isAdminRequest(req)) {
      const passengerId = getPassengerId(req);
      if (!passengerId) {
        return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
      }

      const ride = await Ride.findById(req.body.ride).populate('passenger', '_id');
      if (!ride) {
        return res.status(404).json({ success: false, message: 'Viagem nao encontrada.' });
      }

      if (!rideBelongsToPassenger(ride, passengerId)) {
        return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
      }
    }

    const invoice = await generateInvoiceForRide(req.body.ride, {
      tipo_fatura: req.body.tipo_fatura
    });
    const populatedInvoice = await Invoice.findById(invoice._id).populate(invoicePopulate);
    res.status(201).json({ success: true, data: populatedInvoice });
  } catch (error) {
    res.status(error.statusCode || 400).json({ success: false, message: error.message });
  }
};

//Retorna 1 so fatura
exports.getInvoice = async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id).populate(invoicePopulate);
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Fatura nao encontrada' });
    }

    if (isPassengerRequest(req) && !invoiceBelongsToPassenger(invoice, req.user.id)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    if (isDriverRequest(req) && !isAdminRequest(req) && !invoiceBelongsToDriver(invoice, getEffectiveDriverId(req))) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    res.status(200).json({ success: true, data: invoice });
  } catch (error) {
    res.status(404).json({ success: false, message: 'Fatura nao encontrada' });
  }
};

//Retorna todas as faturas
exports.getAllInvoices = async (req, res) => {
  try {
    if (isPassengerRequest(req) && !isAdminRequest(req)) {
      const passengerId = getPassengerId(req);
      const invoices = await findInvoicesByRideFilter({ passenger: passengerId });
      return res.status(200).json({ success: true, data: invoices });
    }

    if (isDriverRequest(req) && !isAdminRequest(req)) {
      const driverId = getEffectiveDriverId(req);
      const invoices = await findInvoicesByRideFilter(buildDriverRideMatch(driverId));
      return res.status(200).json({ success: true, data: invoices });
    }

    const invoices = await Invoice.find().populate(invoicePopulate);
    res.status(200).json({ success: true, data: invoices });
  } catch (error) {
    res.status(500).json({ success: false, message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

exports.getMyInvoices = async (req, res) => {
  try {
    if (!isPassengerRequest(req)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const passengerId = getPassengerId(req);
    if (!passengerId) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const invoices = await findInvoicesByRideFilter({ passenger: passengerId });
    return res.status(200).json({ success: true, data: invoices });
  } catch (error) {
    return res.status(500).json({ success: false, message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

//Retorna faturas associadas a certo driver (via rides do driver)
exports.getInvoicesByDriver = async (req, res) => {
  try {
    const driverId = getEffectiveDriverId(req);

    if (!isAdminRequest(req) && driverId !== req.params.driverId) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const filteredInvoices = await findInvoicesByRideFilter(buildDriverRideMatch(req.params.driverId));
    res.status(200).json({ success: true, data: filteredInvoices });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

//Retorna faturas de um certo taxi
exports.getInvoicesByTaxi = async (req, res) => {
  try {
    if (isPassengerRequest(req)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const { taxiId } = req.params;
    const match = isDriverRequest(req) && !isAdminRequest(req)
      ? buildDriverRideMatch(getEffectiveDriverId(req), { taxi: taxiId })
      : { taxi: taxiId };
    const filteredInvoices = await findInvoicesByRideFilter(match);

    res.status(200).json({ success: true, count: filteredInvoices.length, data: filteredInvoices });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

//Editar uma fatura
exports.updateInvoice = async (req, res) => {
  try {
    const existingInvoice = await Invoice.findById(req.params.id).populate(invoicePopulate);
    if (!existingInvoice) {
      return res.status(404).json({ success: false, message: 'Fatura nao encontrada' });
    }

    if (!canManageInvoice(req, existingInvoice)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const allowedUpdates = {
      tipo_fatura: req.body.tipo_fatura,
      data: req.body.data
    };
    Object.keys(allowedUpdates).forEach((key) => {
      if (allowedUpdates[key] === undefined) {
        delete allowedUpdates[key];
      }
    });

    const invoice = await Invoice.findByIdAndUpdate(req.params.id, allowedUpdates, {
      new: true,
      runValidators: true
    });

    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Fatura nao encontrada' });
    }

    res.status(200).json({ success: true, data: invoice });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.registerInvoicePayment = async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id).populate(invoicePopulate);
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Fatura nao encontrada' });
    }

    if (!canRegisterInvoicePayment(req, invoice)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    if (!isInvoiceRideCompleted(invoice)) {
      return res.status(400).json({ success: false, message: 'So e possivel pagar faturas de viagens concluidas.' });
    }

    if (invoice.estado_pagamento === 'paid') {
      return res.status(409).json({ success: false, message: 'Esta fatura ja se encontra paga.' });
    }

    const metodoPagamento = Invoice.normalizePaymentMethod(req.body.metodo_pagamento);
    if (!Invoice.PAYMENT_METHODS.includes(metodoPagamento)) {
      return res.status(400).json({
        success: false,
        message: `Metodo de pagamento invalido. Opcoes: ${Invoice.PAYMENT_METHODS.join(', ')}.`
      });
    }

    const expectedValue = getFinalInvoiceValue(invoice);
    if (!Number.isFinite(expectedValue) || expectedValue <= 0) {
      return res.status(400).json({ success: false, message: 'A fatura nao tem um valor valido para pagamento.' });
    }

    const paidValue = req.body.valor_pago === undefined
      ? expectedValue
      : Number(req.body.valor_pago);

    if (!Number.isFinite(paidValue) || paidValue <= 0) {
      return res.status(400).json({ success: false, message: 'O valor pago deve ser positivo.' });
    }

    if (!valuesMatch(paidValue, expectedValue)) {
      return res.status(400).json({ success: false, message: 'O valor pago deve corresponder ao valor total da fatura.' });
    }

    invoice.estado_pagamento = 'paid';
    invoice.metodo_pagamento = metodoPagamento;
    invoice.data_pagamento = new Date();
    invoice.valor_pago = expectedValue;

    await invoice.save();

    const populatedInvoice = await Invoice.findById(invoice._id).populate(invoicePopulate);
    return res.status(200).json({ success: true, data: populatedInvoice });
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message });
  }
};

//Eliminar uma fatura
exports.deleteInvoice = async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id).populate(invoicePopulate);
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Fatura nao encontrada' });
    }

    if (!canManageInvoice(req, invoice)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    await Invoice.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true, message: 'Fatura eliminada' });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};
