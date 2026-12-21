const express = require('express');
const { postTestWrite } = require('../controllers/testWriteController');

const router = express.Router();

router.post('/', postTestWrite);

module.exports = router;
