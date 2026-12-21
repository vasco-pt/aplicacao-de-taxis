const Invoice = require('../models/Invoice');
const Ride = require('../models/Ride');

const INVOICE_PREFIX = 'FT';
const MAX_INVOICE_CREATE_ATTEMPTS = 3;

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getRideId(ride) {
  return ride?._id || ride;
}

function hasPassengerDetails(ride) {
  return Array.isArray(ride?.passenger)
    && ride.passenger.some((passenger) => passenger && typeof passenger === 'object' && passenger.nif);
}

function clonePlain(value) {
  if (!value) {
    return value;
  }

  if (typeof value.toObject === 'function') {
    return value.toObject();
  }

  return JSON.parse(JSON.stringify(value));
}

function getEntityId(entity) {
  return entity?._id?.toString?.() || entity?.toString?.();
}

function getInvoiceYear(date = new Date()) {
  return new Date(date).getFullYear();
}

async function getNextInvoiceNumber(date = new Date()) {
  const year = getInvoiceYear(date);
  const prefix = `${INVOICE_PREFIX}-${year}-`;
  const prefixPattern = new RegExp(`^${escapeRegExp(prefix)}\\d{4}$`);

  const lastInvoice = await Invoice.findOne({ numero_fatura: prefixPattern })
    .sort({ numero_fatura: -1 })
    .select('numero_fatura')
    .lean();

  const lastNumber = lastInvoice?.numero_fatura
    ? Number(lastInvoice.numero_fatura.slice(prefix.length))
    : 0;

  return `${prefix}${String(lastNumber + 1).padStart(4, '0')}`;
}

async function resolveRide(rideOrId) {
  if (rideOrId && typeof rideOrId === 'object' && rideOrId._id && hasPassengerDetails(rideOrId)) {
    return rideOrId;
  }

  const rideId = getRideId(rideOrId);

  return Ride.findById(rideId)
    .populate('passenger', 'nif nome genero')
    .populate('driver', 'nif nome genero numeroCartaConducao')
    .populate('acceptedBy', 'nif nome genero numeroCartaConducao')
    .populate('taxi', 'matricula marca modelo tipo_motor nivel_conforto');
}

function getInvoiceCustomers(ride) {
  if (!Array.isArray(ride.passenger)) {
    return [];
  }

  return ride.passenger
    .filter((passenger) => passenger && typeof passenger === 'object')
    .map((passenger) => ({
      nif: passenger.nif,
      nome: passenger.nome,
      genero: passenger.genero
    }))
    .filter((customer) => customer.nif || customer.nome || customer.genero);
}

function getRideDurationMinutes(ride) {
  if (!ride.horarioInicio || !ride.horarioFim) {
    return undefined;
  }

  const durationMs = new Date(ride.horarioFim) - new Date(ride.horarioInicio);
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return undefined;
  }

  return Math.round(durationMs / 60000);
}

function buildRideSnapshot(ride) {
  return {
    id: getEntityId(ride),
    estado: ride.status,
    origem: clonePlain(ride.origin),
    destino: clonePlain(ride.destination),
    distancia_km: ride.km,
    duracao_minutos: getRideDurationMinutes(ride),
    horario_inicio: ride.horarioInicio,
    horario_fim: ride.horarioFim,
    numero_passageiros: ride.n_pessoas
  };
}

function buildDriverSnapshot(ride) {
  const driver = ride.acceptedBy || ride.driver;
  if (!driver || typeof driver !== 'object') {
    return undefined;
  }

  return {
    id: getEntityId(driver),
    nif: driver.nif,
    nome: driver.nome,
    genero: driver.genero,
    numero_carta_conducao: driver.numeroCartaConducao
  };
}

function buildTaxiSnapshot(ride) {
  const taxi = ride.taxi;
  if (!taxi || typeof taxi !== 'object') {
    return undefined;
  }

  return {
    id: getEntityId(taxi),
    matricula: taxi.matricula,
    marca: taxi.marca,
    modelo: taxi.modelo,
    tipo_motor: taxi.tipo_motor,
    nivel_conforto: taxi.nivel_conforto
  };
}

function buildInvoicePayload(ride, options = {}) {
  const value = Number(options.valor || ride.preco);

  if (!Number.isFinite(value) || value <= 0) {
    const error = new Error('A viagem nao tem um valor valido para faturacao.');
    error.statusCode = 400;
    throw error;
  }

  const invoiceDate = options.data || new Date();
  if (ride.horarioInicio && new Date(invoiceDate) <= new Date(ride.horarioInicio)) {
    const error = new Error('A data da fatura tem de ser posterior ao inicio da viagem.');
    error.statusCode = 400;
    throw error;
  }

  const customers = getInvoiceCustomers(ride);

  return {
    ride: getRideId(ride),
    numero_fatura: options.numero_fatura,
    valor: value,
    subtotal: value,
    total: value,
    moeda: 'EUR',
    metodo_pagamento: options.metodo_pagamento || 'Nao especificado',
    data: invoiceDate,
    tipo_fatura: options.tipo_fatura || 'Simplificada',
    cliente: customers[0],
    clientes: customers,
    viagem: buildRideSnapshot(ride),
    motorista: buildDriverSnapshot(ride),
    taxi: buildTaxiSnapshot(ride)
  };
}

function isDuplicateKeyError(error) {
  return error?.code === 11000;
}

async function generateInvoiceForRide(rideOrId, options = {}) {
  const ride = await resolveRide(rideOrId);

  if (!ride) {
    const error = new Error('Viagem nao encontrada.');
    error.statusCode = 404;
    throw error;
  }

  if (ride.status !== 'completed' && !(options.allowCancelled && ride.status === 'cancelled')) {
    const error = new Error('A fatura so pode ser gerada para viagens concluidas.');
    error.statusCode = 400;
    throw error;
  }

  const rideId = getRideId(ride);
  const existingInvoice = await Invoice.findOne({ ride: rideId });

  if (existingInvoice) {
    return existingInvoice;
  }

  const maxAttempts = options.numero_fatura ? 1 : MAX_INVOICE_CREATE_ATTEMPTS;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const payload = buildInvoicePayload(ride, {
      ...options,
      numero_fatura: options.numero_fatura || await getNextInvoiceNumber(options.data)
    });

    try {
      return await Invoice.create(payload);
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }

      const invoice = await Invoice.findOne({ ride: rideId });
      if (invoice) {
        return invoice;
      }

      if (attempt === maxAttempts) {
        throw error;
      }
    }
  }

  throw new Error('Nao foi possivel gerar fatura.');
}

module.exports = {
  generateInvoiceForRide,
  getNextInvoiceNumber
};
