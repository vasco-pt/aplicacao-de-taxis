const express = require('express');
const router = express.Router();
const refuelsController = require('../controllers/refuelsController');

// Rotas Gerais
router.post('/', refuelsController.addRefuel);
router.get('/', refuelsController.getAllRefuels);

// Filtros especificos
router.get('/taxi/:taxiId', refuelsController.getRefuelsByTaxi);
router.get('/driver/:driverId', refuelsController.getRefuelsByDriver);

// Operacoes por ID
router.get('/:id', refuelsController.getRefuel);
router.put('/:id', refuelsController.updateRefuel);
router.delete('/:id', refuelsController.deleteRefuel);

module.exports = router;
