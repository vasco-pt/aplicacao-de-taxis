const express = require('express');
const auth = require('../middlewares/auth');
const {
  getDrivers,
  getDriverById,
  createDriver,
  updateDriver,
  deleteDriver
} = require('../controllers/driversController');

const router = express.Router();

router.get('/', auth, getDrivers);
router.post('/', createDriver);
router.get('/:id', auth, getDriverById);
router.put('/:id', auth, updateDriver);
router.delete('/:id', auth, deleteDriver);

module.exports = router;
