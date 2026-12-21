const express = require('express');
const vehicleCatalogController = require('../controllers/vehicleCatalogController');

const router = express.Router();

router.get('/', vehicleCatalogController.getVehicleBrands);
router.post('/', vehicleCatalogController.createVehicleBrand);

module.exports = router;
