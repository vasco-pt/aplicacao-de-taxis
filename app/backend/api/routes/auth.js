const express = require('express');
const authMiddleware = require('../middlewares/auth');
const { login, signup, getAuthenticatedDriver } = require('../controllers/authController');

const router = express.Router();

router.post('/login', login);
router.post('/signup', signup);
router.get('/me', authMiddleware, getAuthenticatedDriver);

module.exports = router;
