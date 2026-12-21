const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Driver = require('../models/Driver');
const Passenger = require('../models/Passenger');
const Admin = require('../models/Admin');
const Manager = require('../models/Manager');
const { comparePassword } = require('../utils/password');
const { getAuthSecret } = require('../config/auth');
const { COMMON_ERRORS } = require('../constants/errorMessages');

const TOKEN_EXPIRATION = process.env.TOKEN_EXPIRATION || '24h';

const findByNif = (Model, nif) => Model.findOne({ nif }).select('+passwordHash').lean();

async function matchesPassword(user, password) {
  if (typeof user?.passwordHash === 'string' && user.passwordHash.length > 0) {
    return comparePassword(password, user.passwordHash);
  }
  return false;
}

function createToken(payload) {
  return jwt.sign(payload, getAuthSecret(), { expiresIn: TOKEN_EXPIRATION });
}

function sanitize(user) {
  if (!user) return null;
  const { passwordHash, __v, ...clean } = user;
  return clean;
}

const login = async (req, res) => {
  const { nif, password } = req.body;

  if (!nif || !password) {
    return res.status(400).json({ message: 'NIF e password sao obrigatorios.' });
  }

  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const [driver, passenger, admin, manager] = await Promise.all([
      findByNif(Driver, nif),
      findByNif(Passenger, nif),
      findByNif(Admin, nif),
      findByNif(Manager, nif)
    ]);

    const profiles = [
      { data: admin, role: 'admin' },
      { data: manager, role: 'gestor' },
      { data: driver, role: 'driver' },
      { data: passenger, role: 'passenger' }
    ].filter(p => p.data);

    if (profiles.length === 0) {
      return res.status(401).json({ message: COMMON_ERRORS.INVALID_CREDENTIALS });
    }

    // Tenta validar a password contra cada perfil encontrado
    let authenticatedProfile = null;
    for (const profile of profiles) {
      if (await matchesPassword(profile.data, password)) {
        authenticatedProfile = profile;
        break;
      }
    }

    if (!authenticatedProfile) {
      return res.status(401).json({ message: COMMON_ERRORS.INVALID_CREDENTIALS });
    }

    const roles = profiles.map(p => p.role);
    const primaryType = authenticatedProfile.role;
    const primaryData = authenticatedProfile.data;

    const tokenPayload = {
      id: primaryData._id.toString(),
      nif,
      type: primaryType,
      role: primaryType,
      roles
    };

    // Para utilizadores com papel de passageiro mas ID primário diferente
    if (passenger && (admin || manager || driver)) {
      tokenPayload.passengerId = passenger._id.toString();
    }

    // Para utilizadores com papel de motorista mas ID primário diferente (admin/gestor)
    if (driver && (admin || manager)) {
      tokenPayload.driverId = driver._id.toString();
    }

    const token = createToken(tokenPayload);

    return res.status(200).json({
      message: 'Login successful',
      token,
      user: { ...sanitize(primaryData), type: primaryType, role: primaryType, roles },
      type: primaryType,
      roles,
      driver: driver ? sanitize(driver) : undefined,
      passenger: passenger ? sanitize(passenger) : undefined,
      admin: admin ? sanitize(admin) : undefined,
      manager: manager ? sanitize(manager) : undefined
    });
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

const getAuthenticatedDriver = (req, res) => {
  return res.status(200).json({ message: 'Authorized', user: req.user });
};

const { hashPassword, isValidPassword } = require('../utils/password');

const PASSWORD_VALIDATION_MESSAGE = 'A password deve ter pelo menos 6 caracteres e incluir letras e numeros.';

const signup = async (req, res) => {
  const { nome, nif, email, genero, password, roles: requestedRoles, driverData } = req.body;

  // 1. Validação de campos obrigatórios básicos
  if (!nome || !nif || !email || !password || !requestedRoles || !requestedRoles.length) {
    return res.status(400).json({ message: 'Todos os campos obrigatorios devem ser preenchidos.' });
  }

  if (!isValidPassword(password)) {
    return res.status(400).json({ message: PASSWORD_VALIDATION_MESSAGE });
  }

  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ message: COMMON_ERRORS.DB_UNAVAILABLE });
  }

  try {
    const passwordHash = await hashPassword(password);
    const baseUser = { nome, nif, email, genero, passwordHash };

    // 2. VALIDAÇÃO RIGOROSA ANTES DE GRAVAR (Pre-flight)
    // Verificamos duplicados primeiro
    const existing = await User.findOne({ $or: [{ nif }, { email }] });
    if (existing) {
      const field = existing.nif === nif ? 'NIF' : 'Email';
      return res.status(409).json({ message: `O ${field} indicado ja esta em uso.` });
    }

    // Validamos os dados de motorista manualmente se solicitado
    if (requestedRoles.includes('driver')) {
      if (!driverData || !driverData.numeroCartaConducao || !driverData.anoNascimento || !driverData.morada) {
        return res.status(400).json({ message: 'Dados de motorista incompletos (carta, ano nascimento, morada).' });
      }
      const currentYear = new Date().getFullYear();
      if (driverData.anoNascimento > currentYear - 18) {
        return res.status(400).json({ message: 'O motorista deve ter pelo menos 18 anos.' });
      }
      if (driverData.anoNascimento < 1900) {
        return res.status(400).json({ message: 'Insere um ano de nascimento valido (ex: 1998).' });
      }

      // Validamos o modelo Driver via Mongoose sem gravar (.validate())
      const tempDriver = new Driver({ ...baseUser, ...driverData });
      await tempDriver.validate();
    }

    // Validamos os outros modelos solicitados via Mongoose sem gravar
    if (requestedRoles.includes('admin')) await (new Admin(baseUser)).validate();
    if (requestedRoles.includes('gestor')) await (new Manager(baseUser)).validate();
    if (requestedRoles.includes('passenger')) await (new Passenger(baseUser)).validate();

    // 3. PERSISTÊNCIA (Só chegamos aqui se as validações acima passarem)
    const creations = [];
    if (requestedRoles.includes('admin')) creations.push(Admin.create(baseUser));
    if (requestedRoles.includes('gestor')) creations.push(Manager.create(baseUser));
    if (requestedRoles.includes('passenger')) creations.push(Passenger.create(baseUser));
    if (requestedRoles.includes('driver')) {
      creations.push(Driver.create({ ...baseUser, ...driverData }));
    }

    await Promise.all(creations);

    // 4. LOGIN AUTOMÁTICO
    const [driver, passenger, admin, manager] = await Promise.all([
      findByNif(Driver, nif),
      findByNif(Passenger, nif),
      findByNif(Admin, nif),
      findByNif(Manager, nif)
    ]);

    const profiles = [
      { data: admin, role: 'admin' },
      { data: manager, role: 'gestor' },
      { data: driver, role: 'driver' },
      { data: passenger, role: 'passenger' }
    ].filter(p => p.data);

    const roles = profiles.map(p => p.role);
    const primaryProfile = profiles[0];
    
    const token = createToken({
      id: primaryProfile.data._id.toString(),
      nif,
      type: primaryProfile.role,
      role: primaryProfile.role,
      roles
    });

    return res.status(201).json({ 
      message: 'Conta criada com sucesso!',
      token,
      user: { ...sanitize(primaryProfile.data), type: primaryProfile.role, role: primaryProfile.role, roles },
      type: primaryProfile.role,
      roles,
      driver: driver ? sanitize(driver) : undefined,
      passenger: passenger ? sanitize(passenger) : undefined,
      admin: admin ? sanitize(admin) : undefined,
      manager: manager ? sanitize(manager) : undefined
    });

  } catch (error) {
    // Limpeza de segurança em caso de falha catastrófica durante a escrita
    await User.deleteMany({ nif }).catch(() => {});

    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors).map(err => {
        if (err.path === 'anoNascimento') {
          return err.kind === 'min' ? 'Insere um ano de nascimento valido (ex: 1998).' : 'O motorista deve ter pelo menos 18 anos.';
        }
        return err.message;
      });
      return res.status(400).json({ message: messages.join(' | ') });
    }

    return res.status(500).json({ message: error.message || 'Erro interno ao processar o registo.' });
  }
};

module.exports = { login, signup, getAuthenticatedDriver };
