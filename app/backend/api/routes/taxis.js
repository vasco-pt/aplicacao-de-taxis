const express = require('express');
const auth = require('../middlewares/auth');
const router = express.Router();
const taxisController = require('../controllers/taxisController');
const refuelsController = require('../controllers/refuelsController');

// Rotas Gerais
router.post('/', auth, taxisController.createTaxi);
router.get('/', auth, taxisController.getAllTaxis);

// Resumo para gestores (antes de /:id para evitar conflito)
router.get('/summary', auth, taxisController.getTaxiSummary);

// Filtros
router.get('/driver/:driverId', auth, taxisController.getTaxiByDriver);
router.get('/available/turn/:turnId', auth, taxisController.getAvailableTaxisByTurn);
router.get('/:taxiId/refuels', auth, refuelsController.getRefuelsByTaxi);

// Operacoes por ID
router.get('/:id/detail', auth, taxisController.getTaxiDetail);
router.get('/:id', auth, taxisController.getTaxi);
router.put('/:id', auth, taxisController.updateTaxi);
router.delete('/:id', auth, taxisController.deleteTaxi);

module.exports = router;
