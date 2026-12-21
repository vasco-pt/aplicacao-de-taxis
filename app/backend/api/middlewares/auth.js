const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { getAuthSecret } = require('../config/auth');
const { COMMON_ERRORS } = require('../constants/errorMessages');

function verifyToken(token) {
  try {
    return jwt.verify(token, getAuthSecret());
  } catch (error) {
    return null;
  }
}

function canUseTokenPayloadFallback() {
  return process.env.NODE_ENV !== 'production';
}

function useTokenPayloadFallback(req, res, payload) {
  if (!canUseTokenPayloadFallback()) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  req.user = payload;
  return null;
}

module.exports = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  const token = req.token || (authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.split(' ')[1]
    : null);

  if (!token) {
    return res.status(401).json({ message: COMMON_ERRORS.AUTH_REQUIRED });
  }

  const payload = verifyToken(token);

  if (!payload) {
    return res.status(401).json({ message: COMMON_ERRORS.INVALID_TOKEN });
  }

  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    const fallbackResponse = useTokenPayloadFallback(req, res, payload);
    if (fallbackResponse) return fallbackResponse;
    return next();
  }

  try {
    const Driver = mongoose.model('Driver');
    const Passenger = mongoose.model('Passenger');
    const Admin = mongoose.model('Admin');
    const Manager = mongoose.model('Manager');

    const nif = payload.nif;

    const [driver, passenger, admin, manager] = await Promise.all([
      Driver.findOne({ nif }).lean(),
      Passenger.findOne({ nif }).lean(),
      Admin.findOne({ nif }).lean(),
      Manager.findOne({ nif }).lean()
    ]);

    const roles = [];
    if (admin) roles.push('admin');
    if (manager) roles.push('gestor');
    if (driver) roles.push('driver');
    if (passenger) roles.push('passenger');

    if (roles.length === 0) {
      return res.status(401).json({ message: COMMON_ERRORS.USER_NOT_AVAILABLE });
    }

    // Mantemos a estrutura original do req.user mas com dados frescos da DB
    const primary = admin || manager || driver || passenger;
    const primaryType = roles[0];

    req.user = {
      ...payload, // mantém campos como exp, iat
      id: primary._id.toString(),
      nif: primary.nif,
      type: primaryType,
      role: primaryType,
      roles: roles,
      // Adicionamos IDs específicos se existirem para facilitar nas rotas
      driverId: driver?._id?.toString(),
      passengerId: passenger?._id?.toString(),
      adminId: admin?._id?.toString(),
      managerId: manager?._id?.toString()
    };

    next();
  } catch (error) {
    console.error('Auth Middleware Error:', error);
    const fallbackResponse = useTokenPayloadFallback(req, res, payload);
    if (fallbackResponse) return fallbackResponse;
    next();
  }
};
