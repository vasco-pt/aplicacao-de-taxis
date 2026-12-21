const express = require('express');
const { getAdmins, createAdmin, deleteAdmin } = require('../controllers/adminsController');

const router = express.Router();

router.get('/', getAdmins);
router.post('/', createAdmin);
router.delete('/:id', deleteAdmin);

module.exports = router;
