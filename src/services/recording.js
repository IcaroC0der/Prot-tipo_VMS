const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { recordings } = require('../db/client');
const { inputArgs, probeIsH264 } = require('./camera');

const STORAGE_PATH = process.env.STORAGE_PATH || path.join(__dirname, '../../storage');

// recordingId -> { proc, filePath, startedAt, deviceId, killTimer, onFinal }
const active = new Map();

/**
 * Inicia a gravacao server-side do RTSP em MP4 (sem reencode quando possivel).
 * Retorna a linha de gravacao criada.
 */
async function start(device) {
  const startedAt = new Date();
  const day = startedAt.toISOString().slice(0, 10);
  const dir = path.join(STORAGE_PATH, 'recordings', device.id, day);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${startedAt.toISOString().replace(/[:.]/g, '-')}.mp4`);

  const rec = recordings.create({
    device_id: device.id,
    file_path: filePath,
    started_at: startedAt.toISOString(),
    ended_at: null,
    duration_seconds: null,
    file_size_bytes: null,
  });

  let copy = false;
  try { copy = await probeIsH264(device); } catch { copy = false; }
  const vargs = copy ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'];
  const args = [...inputArgs(device), '-an', ...vargs, '-movflags', '+faststart', '-y', filePath];

  const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  const info = { proc, filePath, startedAt, deviceId: device.id, killTimer: null, onFinal: null };
  active.set(rec.id, info);
  proc.on('close', () => finalize(rec.id));
  proc.on('error', () => finalize(rec.id));
  return rec;
}

/**
 * Encerra a gravacao graciosamente (para finalizar o container MP4).
 * Resolve com a linha de gravacao atualizada.
 */
function stop(recordingId) {
  const info = active.get(recordingId);
  if (!info) return Promise.resolve(null);
  return new Promise((resolve) => {
    info.onFinal = resolve;
    // 'q' no stdin faz o FFmpeg finalizar o moov; SIGINT como reforco.
    try { info.proc.stdin.write('q\n'); } catch { try { info.proc.kill('SIGINT'); } catch {} }
    info.killTimer = setTimeout(() => { try { info.proc.kill('SIGINT'); } catch {} }, 3000);
  });
}

function finalize(recordingId) {
  const info = active.get(recordingId);
  if (!info) return;
  active.delete(recordingId);
  if (info.killTimer) clearTimeout(info.killTimer);

  const endedAt = new Date();
  const duration = Math.max(0, Math.round((endedAt.getTime() - info.startedAt.getTime()) / 1000));
  let size = 0;
  try { size = fs.statSync(info.filePath).size; } catch {}

  const rec = recordings.finish(recordingId, {
    ended_at: endedAt.toISOString(),
    duration_seconds: duration,
    file_size_bytes: size,
  });
  if (info.onFinal) info.onFinal(rec);
}

function isActive(recordingId) {
  return active.has(recordingId);
}

// Retorna o id da gravacao ativa de um device, se houver (para restaurar UI).
function activeForDevice(deviceId) {
  for (const [recId, info] of active) if (info.deviceId === deviceId) return recId;
  return null;
}

function stopAll() {
  for (const info of active.values()) {
    try { info.proc.stdin.write('q\n'); } catch {}
    try { info.proc.kill('SIGINT'); } catch {}
  }
}

module.exports = { start, stop, isActive, activeForDevice, stopAll };
