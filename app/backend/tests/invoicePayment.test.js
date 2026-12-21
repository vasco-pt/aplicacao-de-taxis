const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const createApp = require('../api/app');
const Invoice = require('../api/models/Invoice');

const AUTH_SECRET = process.env.JWT_SECRET || process.env.AUTH_SECRET || 'dev-secret-change-me';
const INVOICE_ID = '507f1f77bcf86cd799439066';
const RIDE_ID = '507f1f77bcf86cd799439055';
const PASSENGER_ID = '507f1f77bcf86cd799439077';
const DRIVER_ID = '507f1f77bcf86cd799439011';

async function withServer(app, run) {
  const server = app.listen(0);
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function authHeader(payload = {}) {
  const token = jwt.sign({
    id: PASSENGER_ID,
    passengerId: PASSENGER_ID,
    nif: '222222222',
    type: 'passenger',
    role: 'passenger',
    roles: ['passenger'],
    ...payload
  }, AUTH_SECRET);

  return { authorization: `Bearer ${token}` };
}

function buildInvoice(overrides = {}) {
  return {
    _id: INVOICE_ID,
    ride: {
      _id: RIDE_ID,
      status: 'completed',
      passenger: [{ _id: PASSENGER_ID }],
      acceptedBy: DRIVER_ID
    },
    numero_fatura: 'FT-2026-0001',
    valor: 18.4,
    total: 18.4,
    estado_pagamento: 'unpaid',
    metodo_pagamento: 'Nao especificado',
    saveCalled: false,
    async save() {
      this.saveCalled = true;
      return this;
    },
    ...overrides
  };
}

function mockInvoiceFindById(invoice) {
  const originalFindById = Invoice.findById;
  let calls = 0;

  Invoice.findById = () => ({
    populate: async () => {
      calls += 1;
      return invoice;
    }
  });

  return () => {
    Invoice.findById = originalFindById;
    return calls;
  };
}

test('[US-09 FLOW.06] POST /api/invoices/:id/payment regista pagamento de fatura concluida', async () => {
  const invoice = buildInvoice();
  const restoreFindById = mockInvoiceFindById(invoice);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/${INVOICE_ID}/payment`, {
        method: 'POST',
        headers: {
          ...authHeader(),
          'content-type': 'application/json'
        },
        body: JSON.stringify({ metodo_pagamento: 'MBWay' })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data.estado_pagamento, 'paid');
      assert.equal(body.data.metodo_pagamento, 'MBWay');
      assert.equal(body.data.valor_pago, 18.4);
      assert.ok(body.data.data_pagamento);
      assert.equal(invoice.saveCalled, true);
    });
  } finally {
    assert.equal(restoreFindById(), 2);
  }
});

test('[US-09 FLOW.06] POST /api/invoices/:id/payment bloqueia viagem nao concluida', async () => {
  const invoice = buildInvoice({ ride: { _id: RIDE_ID, status: 'ongoing', passenger: [{ _id: PASSENGER_ID }] } });
  const restoreFindById = mockInvoiceFindById(invoice);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/${INVOICE_ID}/payment`, {
        method: 'POST',
        headers: {
          ...authHeader(),
          'content-type': 'application/json'
        },
        body: JSON.stringify({ metodo_pagamento: 'dinheiro' })
      });
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.match(body.message, /viagens concluidas/i);
      assert.equal(invoice.saveCalled, false);
    });
  } finally {
    restoreFindById();
  }
});

test('[US-09 FLOW.06] POST /api/invoices/:id/payment bloqueia pagamento duplicado', async () => {
  const invoice = buildInvoice({ estado_pagamento: 'paid', metodo_pagamento: 'cartao', valor_pago: 18.4 });
  const restoreFindById = mockInvoiceFindById(invoice);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/${INVOICE_ID}/payment`, {
        method: 'POST',
        headers: {
          ...authHeader(),
          'content-type': 'application/json'
        },
        body: JSON.stringify({ metodo_pagamento: 'cartao' })
      });
      const body = await response.json();

      assert.equal(response.status, 409);
      assert.equal(body.success, false);
      assert.match(body.message, /ja se encontra paga/i);
      assert.equal(invoice.saveCalled, false);
    });
  } finally {
    restoreFindById();
  }
});

test('[US-09 FLOW.06] POST /api/invoices/:id/payment rejeita valor diferente da fatura', async () => {
  const invoice = buildInvoice();
  const restoreFindById = mockInvoiceFindById(invoice);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/${INVOICE_ID}/payment`, {
        method: 'POST',
        headers: {
          ...authHeader(),
          'content-type': 'application/json'
        },
        body: JSON.stringify({ metodo_pagamento: 'dinheiro', valor_pago: 20 })
      });
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.equal(body.success, false);
      assert.match(body.message, /corresponder ao valor total/i);
      assert.equal(invoice.saveCalled, false);
    });
  } finally {
    restoreFindById();
  }
});

test('[US-09 FLOW.06] POST /api/invoices/:id/payment bloqueia motorista', async () => {
  const invoice = buildInvoice({ ride: { _id: RIDE_ID, status: 'completed', passenger: [{ _id: PASSENGER_ID }], acceptedBy: DRIVER_ID } });
  const restoreFindById = mockInvoiceFindById(invoice);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/${INVOICE_ID}/payment`, {
        method: 'POST',
        headers: {
          ...authHeader({
            id: DRIVER_ID,
            passengerId: undefined,
            type: 'driver',
            role: 'driver',
            roles: ['driver']
          }),
          'content-type': 'application/json'
        },
        body: JSON.stringify({ metodo_pagamento: 'cartao' })
      });
      const body = await response.json();

      assert.equal(response.status, 403);
      assert.equal(body.success, false);
      assert.equal(invoice.saveCalled, false);
    });
  } finally {
    restoreFindById();
  }
});

test('[US-09 FLOW.06] POST /api/invoices/:id/payment permite gestor marcar pagamento', async () => {
  const invoice = buildInvoice();
  const restoreFindById = mockInvoiceFindById(invoice);

  try {
    await withServer(createApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/invoices/${INVOICE_ID}/payment`, {
        method: 'POST',
        headers: {
          ...authHeader({
            id: '507f1f77bcf86cd799439088',
            passengerId: undefined,
            type: 'gestor',
            role: 'gestor',
            roles: ['gestor']
          }),
          'content-type': 'application/json'
        },
        body: JSON.stringify({ metodo_pagamento: 'cartao' })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.success, true);
      assert.equal(body.data.estado_pagamento, 'paid');
      assert.equal(body.data.metodo_pagamento, 'cartao');
    });
  } finally {
    restoreFindById();
  }
});
