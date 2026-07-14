const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');
const { WebSocketServer } = require('ws');
const { devices } = require('./db/client');
const devicesRouter = require('./routes/devices');
const mediaRouter = require('./routes/media');
const stream = require('./services/stream');
const recording = require('./services/recording');

const app = express();
const PORT = process.env.PORT || 3000;

// Checagem de pre-requisito: o pipeline depende do binario ffmpeg.
if (spawnSync('ffmpeg', ['-version']).error) {
  console.error('ERRO: ffmpeg nao encontrado no PATH. Instale o FFmpeg (ex.: sudo apt install ffmpeg).');
  process.exit(1);
}

app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

app.use('/api/devices', devicesRouter);
app.use('/api', mediaRouter);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});

const server = http.createServer(app);

// ---- Ao vivo via WebSocket: /api/devices/:id/live ----
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const match = /^\/api\/devices\/([^/]+)\/live\/?(?:\?.*)?$/.exec(req.url || '');
  if (!match) return socket.destroy();
  const device = devices.get(decodeURIComponent(match[1]));
  if (!device) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => stream.attachClient(ws, device));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`VMS rodando em http://localhost:${PORT}`);
});

// ---- Encerramento gracioso: mata todos os processos FFmpeg ----
function shutdown() {
  stream.shutdownAll();
  recording.stopAll();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
