const Refuel = require('../models/Refuel');
const Taxi = require('../models/Taxi');
const Turn = require('../models/Turn');
const { COMMON_ERRORS } = require('../constants/errorMessages');

const FUEL_BY_ENGINE = {
  combustao: ['Gasolina', 'Gasoleo', 'GPL'],
  'combust\u00e3o': ['Gasolina', 'Gas\u00f3leo', 'GPL'],
  'el\u00e9trico': ['Eletricidade'],
  eletrico: ['Eletricidade']
};

const FUEL_PRICES = {
  Gasolina: 1.9,
  'Gas\u00f3leo': 2.1,
  Gasoleo: 2.1,
  GPL: 0.9,
  Eletricidade: 0.30
};

const INVALID_MILEAGE_MESSAGE = 'Quilometragem invalida. Indique um valor numerico igual ou superior a ultima quilometragem registada.';

const isAdminRequest = (req) => req.user?.role === 'admin';
const isManagerRequest = (req) => req.user?.role === 'gestor' || req.user?.role === 'manager';
const isPrivilegedRequest = (req) => isAdminRequest(req) || isManagerRequest(req);
const getEffectiveDriverId = (req) => req.user?.driverId || req.user?.id;
const getEnergyUnitForFuel = (fuel) => (fuel === 'Eletricidade' ? 'kWh' : 'litros');

function getValidationMessage(error) {
  const messages = Object.values(error.errors || {})
    .map((validationError) => validationError.message)
    .filter(Boolean);
  return messages.length ? messages.join(' | ') : error.message;
}

function handleRefuelError(error, res, fallbackMessage = COMMON_ERRORS.GENERIC_FAILURE) {
  if (error.name === 'ValidationError') {
    return res.status(400).json({ success: false, message: getValidationMessage(error) });
  }

  if (error.name === 'CastError') {
    return res.status(400).json({ success: false, message: 'Dados invalidos para o abastecimento.' });
  }

  return res.status(400).json({ success: false, message: fallbackMessage });
}

async function canManageRefuel(req, refuel) {
  if (isPrivilegedRequest(req)) {
    return true;
  }

  if (!refuel?.turn) {
    return false;
  }

  const turnQuery = Turn.findById(refuel.turn);
  const turn = typeof turnQuery.select === 'function'
    ? await turnQuery.select('driver')
    : await turnQuery;
  return turn?.driver?.toString?.() === getEffectiveDriverId(req);
}

async function resolveFuel(taxiId, tipoCombustivel) {
  const taxi = await Taxi.findById(taxiId).select('tipo_motor quilometragem_atual');
  if (!taxi) {
    return { error: { status: 404, message: 'Taxi nao encontrado' } };
  }

  const isElectric = taxi.tipo_motor === 'el\u00e9trico' || taxi.tipo_motor === 'eletrico';
  if (isElectric) {
    return { fuel: 'Eletricidade' };
  }

  const allowed = FUEL_BY_ENGINE[taxi.tipo_motor] || [];
  if (!allowed.includes(tipoCombustivel)) {
    return {
      error: {
        status: 400,
        message: `Combustivel "${tipoCombustivel}" incompativel com tipo de motor "${taxi.tipo_motor}". Permitidos: ${allowed.join(', ')}.`
      }
    };
  }

  return { fuel: tipoCombustivel };
}

async function getLatestRefuelMileage(taxiId) {
  const latestRefuel = await Refuel.findOne({ taxi: taxiId })
    .sort({ dataInicio: -1, data: -1, createdAt: -1 })
    .select('quilometragem_atual')
    .lean();

  const mileage = Number(latestRefuel?.quilometragem_atual);
  return Number.isFinite(mileage) ? mileage : null;
}

async function validateTaxiMileage(taxiId, nextMileage) {
  const numericMileage = Number(nextMileage);
  if (!Number.isFinite(numericMileage) || numericMileage < 0) {
    return { error: { status: 400, message: INVALID_MILEAGE_MESSAGE } };
  }

  const taxi = await Taxi.findById(taxiId).select('quilometragem_atual');
  if (!taxi) {
    return { error: { status: 404, message: 'Taxi nao encontrado' } };
  }

  const taxiMileage = Number(taxi.quilometragem_atual);
  const latestRefuelMileage = await getLatestRefuelMileage(taxiId);
  const lastMileage = Math.max(
    Number.isFinite(taxiMileage) ? taxiMileage : 0,
    latestRefuelMileage ?? 0
  );

  if (numericMileage < lastMileage) {
    return { error: { status: 400, message: INVALID_MILEAGE_MESSAGE } };
  }

  return { mileage: numericMileage };
}

async function checkTurnBelongsToTaxi(turnId, taxiId) {
  const turn = await Turn.findById(turnId);
  if (!turn) {
    return { status: 404, message: 'Turno nao encontrado.' };
  }

  if (turn.taxi && turn.taxi.toString() !== taxiId.toString()) {
    return { status: 400, message: 'O turno indicado nao pertence ao taxi indicado.' };
  }

  return null;
}

function parseRefuelDates(body) {
  const dataInicio = body.dataInicio ? new Date(body.dataInicio) : new Date();
  const dataFim = body.dataFim ? new Date(body.dataFim) : dataInicio;

  if (Number.isNaN(dataInicio.getTime()) || Number.isNaN(dataFim.getTime())) {
    return { error: { status: 400, message: 'Datas invalidas para o abastecimento.' } };
  }

  if (dataFim.getTime() < dataInicio.getTime()) {
    return { error: { status: 400, message: 'A data/hora fim nao pode ser anterior a data/hora inicio.' } };
  }

  return { dataInicio, dataFim };
}

function validateRefuelWithinTurn(turn, dataInicio, dataFim) {
  if (!turn?.dataInicio || !turn?.dataFim) {
    return null;
  }

  const turnStart = new Date(turn.dataInicio);
  const turnEnd = new Date(turn.dataFim);

  if (Number.isNaN(turnStart.getTime()) || Number.isNaN(turnEnd.getTime())) {
    return null;
  }

  if (dataInicio.getTime() < turnStart.getTime() || dataFim.getTime() > turnEnd.getTime()) {
    return {
      status: 400,
      message: 'O abastecimento deve ocorrer dentro do intervalo do turno associado.'
    };
  }

  return null;
}

async function resolveTurn(body, req) {
  const { taxi: taxiId, turn: turnId } = body;
  const userId = getEffectiveDriverId(req);

  if (turnId) {
    const turn = await Turn.findById(turnId);
    if (!turn) {
      return { error: { status: 404, message: 'Turno nao encontrado.' } };
    }

    if (!turn.taxi) {
      return { error: { status: 400, message: 'O turno indicado nao tem taxi associado.' } };
    }

    if (taxiId && turn.taxi.toString() !== taxiId.toString()) {
      return { error: { status: 400, message: 'O turno indicado nao pertence ao taxi indicado.' } };
    }

    if (!isPrivilegedRequest(req) && turn.driver && turn.driver?.toString?.() !== userId) {
      return { error: { status: 403, message: COMMON_ERRORS.ACCESS_DENIED } };
    }

    return { turn, turnId: turn._id, taxiId: turn.taxi };
  }

  if (!taxiId) {
    return {
      error: {
        status: 400,
        message: 'Indique o turno do abastecimento ou um taxi com turno ativo.'
      }
    };
  }

  const activeTurn = await Turn.findOne({
    driver: userId,
    taxi: taxiId,
    dataInicio: { $lte: new Date() },
    dataFim: { $gte: new Date() }
  });

  if (!activeTurn) {
    return {
      error: {
        status: 400,
        message: 'Nao existe turno ativo para este taxi. Indique o turno ou inicie um turno primeiro.'
      }
    };
  }

  return { turn: activeTurn, turnId: activeTurn._id, taxiId: activeTurn.taxi || taxiId };
}

async function fetchRefuels(filter) {
  const query = Refuel.find(filter);

  if (typeof query.sort === 'function') {
    query.sort({ dataInicio: -1, data: -1, createdAt: -1 });
  }

  if (typeof query.populate === 'function') {
    return query.populate(['taxi', 'turn', 'driver']);
  }

  return query;
}

exports.addRefuel = async (req, res) => {
  try {
    const { tipo_combustivel, quantidade } = req.body;
    const dateResult = parseRefuelDates(req.body);
    if (dateResult.error) {
      return res.status(dateResult.error.status).json({ success: false, message: dateResult.error.message });
    }

    let resolvedFuel = null;
    if (req.body.taxi && tipo_combustivel) {
      const { fuel, error } = await resolveFuel(req.body.taxi, tipo_combustivel);
      if (error) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      resolvedFuel = fuel;
    }

    const turnResult = await resolveTurn(req.body, req);
    if (turnResult.error) {
      return res.status(turnResult.error.status).json({ success: false, message: turnResult.error.message });
    }

    const turnIntervalError = validateRefuelWithinTurn(turnResult.turn, dateResult.dataInicio, dateResult.dataFim);
    if (turnIntervalError) {
      return res.status(turnIntervalError.status).json({ success: false, message: turnIntervalError.message });
    }

    const taxiId = turnResult.taxiId;

    if (tipo_combustivel) {
      if (resolvedFuel && req.body.taxi?.toString?.() === taxiId?.toString?.()) {
        req.body.tipo_combustivel = resolvedFuel;
        req.body.unidade_energia = getEnergyUnitForFuel(resolvedFuel);
      } else {
        const { fuel, error } = await resolveFuel(taxiId, tipo_combustivel);
        if (error) {
          return res.status(error.status).json({ success: false, message: error.message });
        }
        req.body.tipo_combustivel = fuel;
        req.body.unidade_energia = getEnergyUnitForFuel(fuel);
      }
    }

    const mileageResult = await validateTaxiMileage(taxiId, req.body.quilometragem_atual);
    if (mileageResult.error) {
      return res.status(mileageResult.error.status).json({ success: false, message: mileageResult.error.message });
    }
    req.body.quilometragem_atual = mileageResult.mileage;

    req.body.taxi = taxiId;
    req.body.turn = turnResult.turnId;
    req.body.driver = turnResult.turn?.driver || getEffectiveDriverId(req);
    req.body.dataInicio = dateResult.dataInicio;
    req.body.dataFim = dateResult.dataFim;
    req.body.data = dateResult.dataInicio;

    if (req.body.tipo_combustivel && quantidade) {
      const fixedPrice = FUEL_PRICES[req.body.tipo_combustivel] || 0;
      req.body.preco_unitario = fixedPrice;
      req.body.custo_total = Math.round((quantidade * fixedPrice) * 100) / 100;
    }

    const refuel = new Refuel(req.body);
    await refuel.save();
    await Taxi.findByIdAndUpdate(taxiId, { quilometragem_atual: req.body.quilometragem_atual });
    res.status(201).json({ success: true, data: refuel });
  } catch (error) {
    return handleRefuelError(error, res, 'Nao foi possivel registar o abastecimento. Tente novamente.');
  }
};

exports.getRefuel = async (req, res) => {
  try {
    const refuel = await Refuel.findById(req.params.id).populate(['taxi', 'turn', 'driver']);
    res.status(200).json({ success: true, data: refuel });
  } catch (error) {
    res.status(404).json({ success: false, message: 'Abastecimento nao encontrado' });
  }
};

exports.getAllRefuels = async (req, res) => {
  try {
    const filter = isPrivilegedRequest(req) ? {} : { driver: getEffectiveDriverId(req) };
    const refuels = await fetchRefuels(filter);
    res.status(200).json({ success: true, data: refuels });
  } catch (error) {
    res.status(500).json({ success: false, message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

exports.getRefuelsByDriver = async (req, res) => {
  try {
    if (!isPrivilegedRequest(req) && req.params.driverId !== getEffectiveDriverId(req)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const refuels = await fetchRefuels({ driver: req.params.driverId });
    res.status(200).json({ success: true, data: refuels });
  } catch (error) {
    return handleRefuelError(error, res, 'Nao foi possivel consultar os abastecimentos do motorista.');
  }
};

exports.getRefuelsByTaxi = async (req, res) => {
  try {
    const { taxiId } = req.params;
    const taxiQuery = Taxi.findById(taxiId);
    const taxi = typeof taxiQuery.select === 'function'
      ? await taxiQuery.select('_id matricula')
      : await taxiQuery;

    if (!taxi) {
      return res.status(404).json({ success: false, message: 'Taxi nao encontrado' });
    }

    const filter = { taxi: taxiId };
    if (!isPrivilegedRequest(req)) {
      filter.driver = getEffectiveDriverId(req);
    }

    const refuels = await fetchRefuels(filter);
    res.status(200).json({ success: true, count: refuels.length, data: refuels });
  } catch (error) {
    return handleRefuelError(error, res, 'Nao foi possivel consultar os abastecimentos do taxi.');
  }
};

exports.updateRefuel = async (req, res) => {
  try {
    const existingRefuel = await Refuel.findById(req.params.id)
      .select('taxi tipo_combustivel unidade_energia turn driver custo_total quantidade preco_unitario dataInicio dataFim quilometragem_atual');
    if (!existingRefuel) {
      return res.status(404).json({ success: false, message: 'Abastecimento nao encontrado' });
    }

    if (!await canManageRefuel(req, existingRefuel)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    const fuelChanged = 'tipo_combustivel' in req.body;
    const taxiChanged = 'taxi' in req.body;
    const turnChanged = 'turn' in req.body;
    const datesChanged = 'dataInicio' in req.body || 'dataFim' in req.body;

    let effectiveFuel = existingRefuel.tipo_combustivel;
    const effectiveTaxiId = req.body.taxi ?? existingRefuel.taxi;

    if (fuelChanged || taxiChanged || turnChanged) {
      if (fuelChanged || taxiChanged) {
        effectiveFuel = req.body.tipo_combustivel ?? existingRefuel.tipo_combustivel;
        const { fuel, error } = await resolveFuel(effectiveTaxiId, effectiveFuel);
        if (error) {
          return res.status(error.status).json({ success: false, message: error.message });
        }
        req.body.tipo_combustivel = fuel;
        req.body.unidade_energia = getEnergyUnitForFuel(fuel);
        effectiveFuel = fuel;
      }

      if (turnChanged || taxiChanged) {
        const turnError = await checkTurnBelongsToTaxi(req.body.turn ?? existingRefuel.turn, effectiveTaxiId);
        if (turnError) {
          return res.status(turnError.status).json({ success: false, message: turnError.message });
        }
      }
    }

    if (datesChanged || turnChanged) {
      const effectiveTurn = await Turn.findById(req.body.turn ?? existingRefuel.turn);
      const dateResult = parseRefuelDates({
        dataInicio: req.body.dataInicio ?? existingRefuel.dataInicio,
        dataFim: req.body.dataFim ?? existingRefuel.dataFim
      });
      if (dateResult.error) {
        return res.status(dateResult.error.status).json({ success: false, message: dateResult.error.message });
      }
      const turnIntervalError = validateRefuelWithinTurn(effectiveTurn, dateResult.dataInicio, dateResult.dataFim);
      if (turnIntervalError) {
        return res.status(turnIntervalError.status).json({ success: false, message: turnIntervalError.message });
      }
      req.body.dataInicio = dateResult.dataInicio;
      req.body.dataFim = dateResult.dataFim;
      req.body.data = dateResult.dataInicio;
    }

    if ('quilometragem_atual' in req.body) {
      const mileageResult = await validateTaxiMileage(effectiveTaxiId, req.body.quilometragem_atual ?? existingRefuel.quilometragem_atual);
      if (mileageResult.error) {
        return res.status(mileageResult.error.status).json({ success: false, message: mileageResult.error.message });
      }
      req.body.quilometragem_atual = mileageResult.mileage;
    }

    delete req.body.driver;
    delete req.body.unidade_energia;
    delete req.body.custo_total;

    if (fuelChanged || taxiChanged) {
      req.body.unidade_energia = getEnergyUnitForFuel(effectiveFuel);
    }

    const qtdChanged = 'quantidade' in req.body;
    if (qtdChanged || fuelChanged || taxiChanged) {
      const nextQtd = req.body.quantidade ?? existingRefuel.quantidade;
      const fixedPrice = FUEL_PRICES[effectiveFuel] || existingRefuel.preco_unitario;

      req.body.preco_unitario = fixedPrice;
      req.body.custo_total = Math.round((nextQtd * fixedPrice) * 100) / 100;
    }

    const refuel = await Refuel.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true
    });

    if (!refuel) {
      return res.status(404).json({ success: false, message: 'Abastecimento nao encontrado' });
    }

    res.status(200).json({ success: true, data: refuel });
  } catch (error) {
    return handleRefuelError(error, res, 'Nao foi possivel atualizar o abastecimento. Tente novamente.');
  }
};

exports.deleteRefuel = async (req, res) => {
  try {
    const refuel = await Refuel.findById(req.params.id).select('turn');
    if (!refuel) {
      return res.status(404).json({ success: false, message: 'Abastecimento nao encontrado' });
    }

    if (!await canManageRefuel(req, refuel)) {
      return res.status(403).json({ success: false, message: COMMON_ERRORS.ACCESS_DENIED });
    }

    await Refuel.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true, message: 'Abastecimento eliminado' });
  } catch (error) {
    return handleRefuelError(error, res, 'Nao foi possivel eliminar o abastecimento. Tente novamente.');
  }
};
