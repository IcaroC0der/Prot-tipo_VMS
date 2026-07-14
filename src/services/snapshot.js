const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { snapshots } = require('../db/client');
const { inputArgs } = require('./camera');

const STORAGE_PATH = process.env.STORAGE_PATH || path.join(__dirname, '../../storage');

/**
 * Captura um frame JPEG do stream via FFmpeg (one-shot).
 */
function grabJpeg(device) {
  return new Promise((resolve, reject) => {
    const args = [...inputArgs(device), '-frames:v', '1', '-q:v', '2', '-f', 'mjpeg', 'pipe:1'];
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 });
    const chunks = [];
    let err = '';
    proc.stdout.on('data', (d) => chunks.push(d));
    proc.stderr.on('data', (d) => { err = (err + d.toString()).slice(-800); });
    proc.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? 'ffmpeg nao encontrado' : e.message)));
    proc.on('close', (code) => {
      const buffer = Buffer.concat(chunks);
      if (code === 0 && buffer.length > 0) resolve(buffer);
      else reject(new Error(err.trim() || `ffmpeg encerrou com codigo ${code}`));
    });
  });
}

/**
 * Captura o frame atual e salva no armazenamento local.
 */
async function capture(device) {
  const buffer = await grabJpeg(device);

  const dir = path.join(STORAGE_PATH, 'snapshots', device.id);
  fs.mkdirSync(dir, { recursive: true });

  const filename = `${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
  const filePath = path.join(dir, filename);
  fs.writeFileSync(filePath, buffer);

  return snapshots.create({
    device_id: device.id,
    file_path: filePath,
    file_size_bytes: buffer.length,
  });
}

module.exports = { capture };
