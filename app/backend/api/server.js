require('dotenv').config();

const http = require('http');
const connectDB = require('./config/db');
const createApp = require('./app');
const wsService = require('./services/wsService');

const startServer = async () => {
  try {
    await connectDB();
  } catch (error) {
    console.error('ERRO de configuração:', error.message);
    process.exit(1);
  }

  const app = createApp();
  const PORT = process.env.PORT || 5000;
  const server = http.createServer(app);

  wsService.init(server);

  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
};

startServer();
