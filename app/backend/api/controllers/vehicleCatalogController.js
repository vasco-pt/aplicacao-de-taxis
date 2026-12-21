const mongoose = require('mongoose');
const VehicleBrand = require('../models/VehicleBrand');
const VehicleModel = require('../models/VehicleModel');
const { COMMON_ERRORS, invalidIdMessage, notFoundMessage } = require('../constants/errorMessages');

const BRAND_DUPLICATE_MESSAGE = 'Marca de veiculo ja existe.';
const MODEL_DUPLICATE_MESSAGE = 'Modelo de veiculo ja existe para esta marca.';
const BRAND_REQUIRED_MESSAGE = 'Marca obrigatoria para criar modelo.';
const NAME_REQUIRED_MESSAGE = 'Nome obrigatorio.';

function normalizeName(value) {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim().replace(/\s+/g, ' ');
}

function normalizeKey(value) {
  return normalizeName(value).toLowerCase();
}

function canManageCatalog(req) {
  return req.user?.role === 'admin' || req.user?.role === 'gestor' || req.user?.roles?.includes?.('admin') || req.user?.roles?.includes?.('gestor');
}

function requireCatalogManager(req, res) {
  if (canManageCatalog(req)) {
    return false;
  }

  res.status(403).json({ message: COMMON_ERRORS.ACCESS_DENIED });
  return true;
}

function validateName(name) {
  return normalizeName(name).length > 0;
}

exports.getVehicleBrands = async (req, res) => {
  try {
    const brands = await VehicleBrand.find().sort({ name: 1 }).lean();
    return res.status(200).json({ data: brands });
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

exports.createVehicleBrand = async (req, res) => {
  if (requireCatalogManager(req, res)) return;

  try {
    const name = normalizeName(req.body.name);
    if (!validateName(name)) {
      return res.status(400).json({ message: NAME_REQUIRED_MESSAGE });
    }

    const normalizedName = normalizeKey(name);
    const existingBrand = await VehicleBrand.findOne({ normalizedName }).lean();
    if (existingBrand) {
      return res.status(409).json({ message: BRAND_DUPLICATE_MESSAGE });
    }

    const brand = new VehicleBrand({ name, normalizedName });
    await brand.save();
    return res.status(201).json(brand);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: BRAND_DUPLICATE_MESSAGE });
    }

    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: NAME_REQUIRED_MESSAGE });
    }

    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

exports.getVehicleModels = async (req, res) => {
  try {
    const filter = {};
    if (req.query.brand) {
      if (!mongoose.Types.ObjectId.isValid(req.query.brand)) {
        return res.status(400).json({ message: invalidIdMessage('Marca') });
      }
      filter.brand = req.query.brand;
    }

    const models = await VehicleModel.find(filter).populate('brand').sort({ name: 1 }).lean();
    return res.status(200).json({ data: models });
  } catch (error) {
    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};

exports.createVehicleModel = async (req, res) => {
  if (requireCatalogManager(req, res)) return;

  try {
    const name = normalizeName(req.body.name);
    const brandId = req.body.brand || req.body.brandId;

    if (!validateName(name)) {
      return res.status(400).json({ message: NAME_REQUIRED_MESSAGE });
    }

    if (!brandId) {
      return res.status(400).json({ message: BRAND_REQUIRED_MESSAGE });
    }

    if (!mongoose.Types.ObjectId.isValid(brandId)) {
      return res.status(400).json({ message: invalidIdMessage('Marca') });
    }

    const brand = await VehicleBrand.findById(brandId).lean();
    if (!brand) {
      return res.status(404).json({ message: notFoundMessage('Marca') });
    }

    const normalizedName = normalizeKey(name);
    const existingModel = await VehicleModel.findOne({ brand: brandId, normalizedName }).lean();
    if (existingModel) {
      return res.status(409).json({ message: MODEL_DUPLICATE_MESSAGE });
    }

    const model = new VehicleModel({ name, normalizedName, brand: brandId });
    await model.save();
    return res.status(201).json(model);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: MODEL_DUPLICATE_MESSAGE });
    }

    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: COMMON_ERRORS.GENERIC_FAILURE });
  }
};
