const express = require('express');
const validate = require('../middlewares/validate');
const { turnSchema } = require('../validations/turnValidation');
const router = express.Router();
const turnsController = require('../controllers/turnsController');

// Rotas Gerais
router.post('/', validate(turnSchema), turnsController.startTurn);
router.get('/', turnsController.getAllTurns);

// Filtros
router.get('/driver/:driverId', turnsController.getTurnsByDriver);

// Operacoes por ID
router.get('/:id', turnsController.getTurn);
router.put('/:id', turnsController.updateTurn);
router.delete('/:id', turnsController.deleteTurn);

module.exports = router;
