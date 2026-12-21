const mongoose = require('mongoose');

const RETRY_INTERVAL_MS = 5000;

const connectDB = async () => {
  const mongoUri = process.env.MONGODB_URI;

  if (!mongoUri) {
    throw new Error(
      'A variável de ambiente MONGODB_URI não está definida. Cria o ficheiro .env na pasta backend e define MONGODB_URI.'
    );
  }

  let attempt = 0;

  while (true) {
    try {
      attempt++;
      const conn = await mongoose.connect(mongoUri);
      console.log(`INFO: MongoDB Conectado: ${conn.connection.host}`);
      console.log(`INFO: Base de Dados ativa: ${conn.connection.name}`);
      return;
    } catch (err) {
      console.warn(`AVISO: MongoDB não disponível, a tentar novamente em ${RETRY_INTERVAL_MS / 1000}s... (tentativa ${attempt})`);
      await new Promise(resolve => setTimeout(resolve, RETRY_INTERVAL_MS));
    }
  }
};

module.exports = connectDB;
