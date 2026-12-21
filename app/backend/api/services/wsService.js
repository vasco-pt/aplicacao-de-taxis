const { WebSocketServer } = require('ws');
const jwt = require('jsonwebtoken');
const { getAuthSecret } = require('../config/auth');

const REDIS_CHANNEL = 'ptir:ws:broadcast';

let wss = null;
let redisPub = null;
let redisSub = null;
let redisReady = false;

async function initRedis() {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) return;

  let redisModule;
  try {
    redisModule = require('redis');
  } catch {
    console.warn('[ws] pacote redis nao disponivel — broadcast local apenas');
    return;
  }

  try {
    redisPub = redisModule.createClient({ url: redisUrl });
    redisSub = redisModule.createClient({ url: redisUrl });

    redisPub.on('error', (err) => {
      if (redisReady) console.error('[ws] Redis pub erro:', err.message);
      redisReady = false;
    });
    redisSub.on('error', (err) => {
      console.error('[ws] Redis sub erro:', err.message);
    });

    await redisPub.connect();
    await redisSub.connect();

    await redisSub.subscribe(REDIS_CHANNEL, (message) => {
      broadcastLocal(message);
    });

    redisReady = true;
    console.log('[ws] Redis Pub/Sub ligado:', redisUrl);
  } catch (err) {
    console.error('[ws] Falha ao ligar Redis — broadcast local apenas:', err.message);
    redisPub = null;
    redisSub = null;
    redisReady = false;
  }
}

function broadcastLocal(message) {
  if (!wss) return;
  wss.clients.forEach(ws => {
    if (ws.readyState === ws.OPEN) ws.send(message);
  });
}

function init(httpServer) {
  wss = new WebSocketServer({ server: httpServer, path: '/api/ws' });

  wss.on('connection', (ws, req) => {
    const token = new URL(req.url, 'http://localhost').searchParams.get('token');
    try {
      const decoded = jwt.verify(token, getAuthSecret());
      ws.userId = decoded.id;
      ws.userRole = decoded.role;
    } catch {
      ws.close(1008, 'Unauthorized');
      return;
    }

    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => ws.terminate());
  });

  const heartbeat = setInterval(() => {
    wss.clients.forEach(ws => {
      if (!ws.isAlive) { ws.terminate(); return; }
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);

  wss.on('close', () => clearInterval(heartbeat));

  initRedis().catch(err => console.error('[ws] Erro inesperado ao inicializar Redis:', err.message));
}

function broadcast(event, data) {
  if (!wss) return;
  const message = JSON.stringify({
    event,
    data,
    instance: process.env.INSTANCE_ID || 'unknown'
  });

  if (redisReady && redisPub) {
    redisPub.publish(REDIS_CHANNEL, message).catch(err => {
      console.error('[ws] Falha ao publicar no Redis — fallback local:', err.message);
      broadcastLocal(message);
    });
  } else {
    broadcastLocal(message);
  }
}

module.exports = { init, broadcast };
