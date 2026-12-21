const express = require('express');
const auth = require('../middlewares/auth');
const validate = require('../middlewares/validate');
const { rideSchema, rideStatusSchema } = require('../validations/rideValidation');
const ridesController = require('../controllers/ridesController');

const router = express.Router();


router.get('/', auth, ridesController.getAllRides);

router.get('/:id', auth, ridesController.getRideById);

router.patch('/:id/status', auth, validate(rideStatusSchema), ridesController.updateRideStatus);
router.post('/:id/passenger-cancel', auth, ridesController.passengerCancelRide);
router.post('/:id/driver-cancel', auth, ridesController.driverCancelRide);
router.post('/:id/start', auth, ridesController.startRide);
router.post('/:id/finish', auth, ridesController.finishRide);
router.post('/', auth, validate(rideSchema), ridesController.createRide);
router.put('/:id',auth , validate(rideSchema), ridesController.updateRide);
router.delete('/:id', auth, ridesController.deleteRide);

module.exports = router;
