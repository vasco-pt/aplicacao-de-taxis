const os = require('os');
const mongoose = require('mongoose');

const getHealth = (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  const payload = {
    status: 'ok',
    hostname: os.hostname(),
    database: connected ? 'connected' : 'disconnected',
    db_name: connected ? (mongoose.connection.name || null) : null,
  };

  if (process.env.INSTANCE_ID) {
    payload.instance = process.env.INSTANCE_ID;
  }

  res.status(200).json(payload);
};

module.exports = {
  getHealth
};
