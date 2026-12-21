const os = require('os');
const mongoose = require('mongoose');
const TestLog = require('../models/TestLog');
const { COMMON_ERRORS } = require('../constants/errorMessages');

const postTestWrite = async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  const message = req.body?.message ?? 'test';
  const doc = await TestLog.create({ message, hostname: os.hostname() });

  res.status(201).json({
    success: true,
    data: doc,
    servedBy: process.env.INSTANCE_ID || os.hostname(),
  });
};

const getTestRead = async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  const docs = await TestLog.find().lean();

  res.status(200).json({
    success: true,
    data: docs,
    servedBy: process.env.INSTANCE_ID || os.hostname(),
  });
};

module.exports = { postTestWrite, getTestRead };
