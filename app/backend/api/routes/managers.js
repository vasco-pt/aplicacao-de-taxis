const express = require('express');
const { getManagers, createManager, deleteManager } = require('../controllers/managersController');

const router = express.Router();

router.get('/', getManagers);
router.post('/', createManager);
router.delete('/:id', deleteManager);

module.exports = router;
