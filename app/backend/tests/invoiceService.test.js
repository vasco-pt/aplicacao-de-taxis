const test = require('node:test');
const assert = require('node:assert/strict');

const Invoice = require('../api/models/Invoice');
const {
  generateInvoiceForRide,
  getNextInvoiceNumber
} = require('../api/services/invoiceService');

function createInvoiceFindOneMock({ existingInvoice = null, lastInvoice = null } = {}) {
  const originalFindOne = Invoice.findOne;
  const existingInvoices = Array.isArray(existingInvoice) ? [...existingInvoice] : [existingInvoice];
  const lastInvoices = Array.isArray(lastInvoice) ? [...lastInvoice] : [lastInvoice];

  const nextValue = (values) => (values.length > 1 ? values.shift() : values[0]);

  Invoice.findOne = (query) => {
    if (query.ride) {
      return Promise.resolve(nextValue(existingInvoices));
    }

    return {
      sort() {
        return this;
      },
      select() {
        return this;
      },
      lean: async () => nextValue(lastInvoices)
    };
  };

  return () => {
    Invoice.findOne = originalFindOne;
  };
}

function mockInvoiceCreate(handler) {
  const originalCreate = Invoice.create;
  Invoice.create = handler;

  return () => {
    Invoice.create = originalCreate;
  };
}

test('INVOICE.02 - gera numero de fatura sequencial por ano', async () => {
  const restoreFindOne = createInvoiceFindOneMock({
    lastInvoice: { numero_fatura: 'FT-2026-0009' }
  });

  try {
    const number = await getNextInvoiceNumber(new Date('2026-04-01T12:00:00.000Z'));
    assert.equal(number, 'FT-2026-0010');
  } finally {
    restoreFindOne();
  }
});

test('INVOICE.02 - gera fatura automatica para viagem concluida', async () => {
  const restoreFindOne = createInvoiceFindOneMock({
    lastInvoice: { numero_fatura: 'FT-2026-0001' }
  });
  const restoreCreate = mockInvoiceCreate(async (payload) => ({
    _id: 'invoice-1',
    ...payload
  }));

  try {
    const invoice = await generateInvoiceForRide({
      _id: '507f1f77bcf86cd799439055',
      status: 'completed',
      preco: 18.4,
      passenger: [{ nif: '123456789', nome: 'Cliente Teste', genero: 'F' }],
      horarioInicio: new Date('2026-04-01T11:00:00.000Z')
    }, {
      data: new Date('2026-04-01T12:00:00.000Z')
    });

    assert.equal(invoice.ride, '507f1f77bcf86cd799439055');
    assert.equal(invoice.numero_fatura, 'FT-2026-0002');
    assert.equal(invoice.valor, 18.4);
    assert.equal(invoice.tipo_fatura, 'Simplificada');
    assert.equal(invoice.cliente.nif, '123456789');
  } finally {
    restoreCreate();
    restoreFindOne();
  }
});

test('INVOICE.02 - nao duplica fatura para a mesma viagem', async () => {
  const existingInvoice = {
    _id: 'invoice-existing',
    ride: '507f1f77bcf86cd799439055',
    numero_fatura: 'FT-2026-0001',
    valor: 18.4
  };
  const restoreFindOne = createInvoiceFindOneMock({ existingInvoice });
  let created = false;
  const restoreCreate = mockInvoiceCreate(async () => {
    created = true;
  });

  try {
    const invoice = await generateInvoiceForRide({
      _id: '507f1f77bcf86cd799439055',
      status: 'completed',
      preco: 18.4,
      passenger: [{ nif: '123456789', nome: 'Cliente Teste', genero: 'F' }]
    });

    assert.equal(invoice, existingInvoice);
    assert.equal(created, false);
  } finally {
    restoreCreate();
    restoreFindOne();
  }
});

test('[US-00 DB.11] recupera colisao concorrente de numero_fatura com retry', async () => {
  const restoreFindOne = createInvoiceFindOneMock({
    existingInvoice: [null, null],
    lastInvoice: [
      { numero_fatura: 'FT-2026-0001' },
      { numero_fatura: 'FT-2026-0002' }
    ]
  });
  const createdNumbers = [];
  const restoreCreate = mockInvoiceCreate(async (payload) => {
    createdNumbers.push(payload.numero_fatura);

    if (createdNumbers.length === 1) {
      const error = new Error('E11000 duplicate key error');
      error.code = 11000;
      error.keyPattern = { numero_fatura: 1 };
      throw error;
    }

    return {
      _id: 'invoice-after-retry',
      ...payload
    };
  });

  try {
    const invoice = await generateInvoiceForRide({
      _id: '507f1f77bcf86cd799439055',
      status: 'completed',
      preco: 18.4,
      passenger: [{ nif: '123456789', nome: 'Cliente Teste', genero: 'F' }],
      horarioInicio: new Date('2026-04-01T11:00:00.000Z')
    }, {
      data: new Date('2026-04-01T12:00:00.000Z')
    });

    assert.deepEqual(createdNumbers, ['FT-2026-0002', 'FT-2026-0003']);
    assert.equal(invoice._id, 'invoice-after-retry');
    assert.equal(invoice.numero_fatura, 'FT-2026-0003');
  } finally {
    restoreCreate();
    restoreFindOne();
  }
});

test('[US-00 DB.11] devolve fatura existente se colisao concorrente for da mesma viagem', async () => {
  const existingAfterCollision = {
    _id: 'invoice-existing-after-collision',
    ride: '507f1f77bcf86cd799439055',
    numero_fatura: 'FT-2026-0002',
    valor: 18.4
  };
  const restoreFindOne = createInvoiceFindOneMock({
    existingInvoice: [null, existingAfterCollision],
    lastInvoice: { numero_fatura: 'FT-2026-0001' }
  });
  const restoreCreate = mockInvoiceCreate(async () => {
    const error = new Error('E11000 duplicate key error');
    error.code = 11000;
    error.keyPattern = { ride: 1 };
    throw error;
  });

  try {
    const invoice = await generateInvoiceForRide({
      _id: '507f1f77bcf86cd799439055',
      status: 'completed',
      preco: 18.4,
      passenger: [{ nif: '123456789', nome: 'Cliente Teste', genero: 'F' }],
      horarioInicio: new Date('2026-04-01T11:00:00.000Z')
    }, {
      data: new Date('2026-04-01T12:00:00.000Z')
    });

    assert.equal(invoice, existingAfterCollision);
  } finally {
    restoreCreate();
    restoreFindOne();
  }
});

test('INVOICE.02 - rejeita faturacao de viagem nao concluida', async () => {
  await assert.rejects(() => generateInvoiceForRide({
    _id: '507f1f77bcf86cd799439055',
    status: 'ongoing',
    preco: 18.4,
    passenger: [{ nif: '123456789', nome: 'Cliente Teste', genero: 'F' }]
  }), /viagens concluidas/i);
});

test('INVOICE.02 - rejeita fatura com data anterior ao inicio da viagem', async () => {
  const restoreFindOne = createInvoiceFindOneMock();

  try {
    await assert.rejects(() => generateInvoiceForRide({
      _id: '507f1f77bcf86cd799439055',
      status: 'completed',
      preco: 18.4,
      horarioInicio: new Date('2026-04-01T12:00:00.000Z'),
      passenger: [{ nif: '123456789', nome: 'Cliente Teste', genero: 'F' }]
    }, {
      data: new Date('2026-04-01T11:59:00.000Z')
    }), /posterior ao inicio/i);
  } finally {
    restoreFindOne();
  }
});

test('[US-12 INVOICE.03] generateInvoiceForRide inclui todos os passageiros em clientes', async () => {
  const restoreFindOne = createInvoiceFindOneMock({
    lastInvoice: { numero_fatura: 'FT-2026-0003' }
  });
  const restoreCreate = mockInvoiceCreate(async (payload) => ({
    _id: 'invoice-multi',
    ...payload
  }));

  try {
    const invoice = await generateInvoiceForRide({
      _id: '507f1f77bcf86cd799439055',
      status: 'completed',
      preco: 25.50,
      passenger: [
        { nif: '111111111', nome: 'Passageiro A', genero: 'masculino' },
        { nif: '222222222', nome: 'Passageiro B', genero: 'feminino' }
      ],
      horarioInicio: new Date('2026-04-01T11:00:00.000Z')
    }, {
      data: new Date('2026-04-01T12:00:00.000Z')
    });

    assert.equal(invoice.clientes.length, 2);
    assert.equal(invoice.clientes[0].nif, '111111111');
    assert.equal(invoice.clientes[1].nif, '222222222');
    assert.equal(invoice.cliente.nif, '111111111');
    assert.equal(invoice.valor, 25.50);
    assert.equal(invoice.numero_fatura, 'FT-2026-0004');
  } finally {
    restoreCreate();
    restoreFindOne();
  }
});

test('[US-12 INVOICE.04] generateInvoiceForRide persiste snapshots completos da faturacao', async () => {
  const restoreFindOne = createInvoiceFindOneMock({
    lastInvoice: { numero_fatura: 'FT-2026-0004' }
  });
  const restoreCreate = mockInvoiceCreate(async (payload) => ({
    _id: 'invoice-complete',
    ...payload
  }));

  try {
    const invoice = await generateInvoiceForRide({
      _id: '507f1f77bcf86cd799439055',
      status: 'completed',
      preco: 32.75,
      km: 18.5,
      n_pessoas: 1,
      passenger: [{ _id: '507f1f77bcf86cd799439011', nif: '111111111', nome: 'Passageiro A', genero: 'masculino' }],
      acceptedBy: {
        _id: '507f1f77bcf86cd799439099',
        nif: '123456789',
        nome: 'Motorista Teste',
        genero: 'masculino',
        numeroCartaConducao: 'L-12345'
      },
      taxi: {
        _id: '507f1f77bcf86cd799439020',
        matricula: 'AA-11-AA',
        marca: 'Toyota',
        modelo: 'Corolla',
        tipo_motor: 'combustao',
        nivel_conforto: 'basico'
      },
      origin: { rua: 'Rua A', lote: '1', cidade: 'Lisboa', latitude: 38.7, longitude: -9.1 },
      destination: { rua: 'Rua B', lote: '2', cidade: 'Porto', latitude: 41.1, longitude: -8.6 },
      horarioInicio: new Date('2026-04-01T11:00:00.000Z'),
      horarioFim: new Date('2026-04-01T11:35:00.000Z')
    }, {
      data: new Date('2026-04-01T12:00:00.000Z'),
      tipo_fatura: 'Completa',
      metodo_pagamento: 'Cartao'
    });

    assert.equal(invoice.numero_fatura, 'FT-2026-0005');
    assert.equal(invoice.tipo_fatura, 'Completa');
    assert.equal(invoice.valor, 32.75);
    assert.equal(invoice.subtotal, 32.75);
    assert.equal(invoice.total, 32.75);
    assert.equal(invoice.moeda, 'EUR');
    assert.equal(invoice.metodo_pagamento, 'Cartao');
    assert.equal(invoice.viagem.estado, 'completed');
    assert.equal(invoice.viagem.distancia_km, 18.5);
    assert.equal(invoice.viagem.duracao_minutos, 35);
    assert.equal(invoice.viagem.origem.cidade, 'Lisboa');
    assert.equal(invoice.motorista.nome, 'Motorista Teste');
    assert.equal(invoice.motorista.numero_carta_conducao, 'L-12345');
    assert.equal(invoice.taxi.matricula, 'AA-11-AA');
    assert.equal(invoice.taxi.modelo, 'Corolla');
  } finally {
    restoreCreate();
    restoreFindOne();
  }
});

test('[US-12 INVOICE.04] modelo Invoice mantem compatibilidade com faturas antigas', () => {
  const invoice = new Invoice({
    ride: '507f1f77bcf86cd799439055',
    numero_fatura: 'FT-2026-0099',
    valor: 18.4,
    data: new Date('2026-04-01T12:00:00.000Z'),
    tipo_fatura: 'Simplificada',
    cliente: { nif: '123456789', nome: 'Cliente Teste' }
  });

  const error = invoice.validateSync();

    assert.equal(error, undefined);
    assert.equal(invoice.moeda, 'EUR');
    assert.equal(invoice.metodo_pagamento, 'Nao especificado');
    assert.equal(invoice.estado_pagamento, 'unpaid');
    assert.equal(invoice.data_pagamento, undefined);
    assert.equal(invoice.valor_pago, undefined);
  });
