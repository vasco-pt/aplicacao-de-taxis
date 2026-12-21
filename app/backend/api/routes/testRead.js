const express = require('express');
const { getTestRead } = require('../controllers/testWriteController');

const router = express.Router();

router.get('/', getTestRead);

module.exports = router;
