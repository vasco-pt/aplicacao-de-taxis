const express = require('express');
const auth = require('../middlewares/auth');
const {
  getPassengers,
  getPassengerById,
  createPassenger,
  updatePassenger,
  deletePassenger
} = require('../controllers/passengersController');

const router = express.Router();

// API.10
router.get('/', auth, getPassengers);

// API.12
router.post('/', auth, createPassenger);

// API.11
router.get('/:id', auth, getPassengerById);

// API.13
router.put('/:id', auth, updatePassenger);

// API.14
router.delete('/:id', auth, deletePassenger);

module.exports = router;