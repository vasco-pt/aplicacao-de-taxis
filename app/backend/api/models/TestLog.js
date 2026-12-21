const mongoose = require('mongoose');

const testLogSchema = new mongoose.Schema({
  message: { type: String, required: true },
  hostname: { type: String, required: true },
  timestamp: { type: Date, default: Date.now },
}, { timestamps: true });

const TestLog = mongoose.model('TestLog', testLogSchema);
module.exports = TestLog;
