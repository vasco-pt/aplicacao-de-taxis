const path = require('path');
const express = require('express');
const morgan = require('morgan');
const cors = require('cors');
const helmet = require('helmet');
const bearerToken = require('express-bearer-token');
const authMiddleware = require('./middlewares/auth');

// Importação das rotas
const authRoutes = require('./routes/auth');
const driversRoutes = require('./routes/drivers');
const passengersRoutes = require('./routes/passengers');
const ridesRoutes = require('./routes/rides');
const taxisRoutes = require('./routes/taxis');
const invoicesRoutes = require('./routes/invoices');
const refuelsRoutes = require('./routes/refuels');
const turnsRoutes = require('./routes/turns');
const adminsRoutes = require('./routes/admins');
const managersRoutes = require('./routes/managers');
const usersRoutes = require('./routes/users');
const vehicleBrandsRoutes = require('./routes/vehicleBrands');
const vehicleModelsRoutes = require('./routes/vehicleModels');
const healthRoutes = require('./routes/health');
const testWriteRoutes = require('./routes/testWrite');
const testReadRoutes = require('./routes/testRead');
//const errorHandler = require('./middlewares/errorHandler'); possivelmente implementar


function createApp() {
  const app = express();
  const frontendPath = path.resolve(__dirname, '..', '..', '..', 'lb', 'frontend');
  const imagesPath = path.resolve(frontendPath, 'images');
  const sendIndex = (_req, res) => {
    res.sendFile(path.join(frontendPath, 'html', 'index.html'));
  };

  console.log("A servir frontend de:", frontendPath);
  app.set('trust proxy', 1);

  app.use(morgan('dev'));
  app.use(cors());
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:', 'https://*.tile.openstreetmap.org'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com', 'https://unpkg.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://unpkg.com']
      }
    }
  }));
  app.use(express.json());
  app.use(bearerToken());

  app.use(express.static(frontendPath));
  app.use('/images', express.static(imagesPath));

  // --- 1. ROTAS PÚBLICAS (Acessíveis sem login) ---
  app.use('/api/health', healthRoutes);
  app.use('/api/test-write', authMiddleware, testWriteRoutes);
  app.use('/api/test-read', authMiddleware, testReadRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/auth', authRoutes);

  // POST /api/passengers — rota protegida (auth exigida no router); não existe signup público de passageiros
  app.post('/api/passengers', passengersRoutes);
  app.post('/passengers', passengersRoutes);

  // Drivers tem proteção interna no router para rotas sensíveis
  app.use('/api/drivers', driversRoutes);
  app.use('/drivers', driversRoutes);

  app.get('/', sendIndex);
  app.get(['/login', '/dashboard', '/dashboard/:panel'], sendIndex);

  app.get('/consola', (req, res) => {
    res.sendFile(path.join(frontendPath, 'html', 'consola.html'));
  });

  app.get('/loadbalance', (req, res) => {
    res.sendFile(path.join(frontendPath, 'html', 'loadbalance.html'));
  });

  // --- 3. MIDDLEWARE DE AUTENTICAÇÃO GLOBAL ---
  // Todas as rotas abaixo desta linha EXIGEM um Token JWT válido
  app.use(authMiddleware);

  // --- 4. ROTAS PROTEGIDAS ---
  app.use('/api/passengers', passengersRoutes);
  app.use('/passengers', passengersRoutes);
  app.use('/api/rides', ridesRoutes);
  app.use('/rides', ridesRoutes);
  app.use('/api/taxis', taxisRoutes);
  app.use('/taxis', taxisRoutes);
  app.use('/api/invoices', invoicesRoutes);
  app.use('/invoices', invoicesRoutes);
  app.use('/api/refuels', refuelsRoutes);
  app.use('/refuels', refuelsRoutes);
  app.use('/api/turns', turnsRoutes);
  app.use('/turns', turnsRoutes);
  app.use('/api/admins', adminsRoutes);
  app.use('/api/managers', managersRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/vehicle-brands', vehicleBrandsRoutes);
  app.use('/api/vehicle-models', vehicleModelsRoutes);

  // Handler para rotas inexistentes
  app.use((req, res) => {
    res.status(404).json({ message: 'Route not found' });
  });
  
  return app;
}

module.exports = createApp;

