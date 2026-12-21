const mongoose = require('mongoose');
const User = require('../models/User');
const { COMMON_ERRORS } = require('../constants/errorMessages');

const isDatabaseConnected = () => mongoose.connection.readyState === 1;
const isAdminRequest = (req) => req.user?.role === 'admin';

const getUsers = async (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  }

  if (!isDatabaseConnected()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const users = await User.find({})
      .select('-passwordHash -__v')
      .sort({ __t: 1, nome: 1 })
      .lean();

    return res.status(200).json(users);
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

module.exports = { getUsers };
