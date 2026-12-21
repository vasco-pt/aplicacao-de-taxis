const express = require('express');
const vehicleCatalogController = require('../controllers/vehicleCatalogController');

const router = express.Router();

router.get('/', vehicleCatalogController.getVehicleModels);
router.post('/', vehicleCatalogController.createVehicleModel);

module.exports = router;
