const express = require('express');
const router = express.Router();
const invoicesController = require('../controllers/invoicesController');

// Rotas Gerais
router.post('/', invoicesController.createInvoice);
router.get('/', invoicesController.getAllInvoices);
router.get('/me', invoicesController.getMyInvoices);

// Filtros especificos
router.get('/taxi/:taxiId', invoicesController.getInvoicesByTaxi);
router.get('/driver/:driverId', invoicesController.getInvoicesByDriver);

// Operacoes por ID
router.post('/:id/payment', invoicesController.registerInvoicePayment);
router.get('/:id', invoicesController.getInvoice);
router.put('/:id', invoicesController.updateInvoice);
router.delete('/:id', invoicesController.deleteInvoice);

module.exports = router;
