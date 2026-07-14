const { spawn } = require('child_process');
const { inputArgs, probeIsH264, safeRtspUrl, isTest } = require('./camera');

/**
 * Live view fluido via FFmpeg -> MP4 fragmentado (fMP4) -> WebSocket -> MSE.
 *
 * Um processo FFmpeg por camera, compartilhado entre todos os clientes conectados
 * (ref-count; encerra apos periodo ocioso). O stdout do FFmpeg e um MP4 fragmentado:
 * este modulo o divide em segmento de inicializacao (ftyp+moov) e segmentos de midia
 * (moof+mdat), enviados ao navegador que os anexa a um MediaSource.
 */

const streams = new Map(); // deviceId -> entry
const IDLE_KILL_MS = 5000;
const MAX_BUFFERED = 4 * 1024 * 1024; // descarta frame p/ cliente lento acima disso

function ensureStream(device) {
  let entry = streams.get(device.id);
  if (entry) {
    if (entry.killTimer) { clearTimeout(entry.killTimer); entry.killTimer = null; }
    return entry;
  }
  entry = {
    proc: null,
    clients: new Set(),
    buf: Buffer.alloc(0),
    initParts: [],
    initDone: false,
    initSegment: null,
    codec: null,
    pendingMoof: null,
    killTimer: null,
    lastErr: '',
  };
  streams.set(device.id, entry);
  startFfmpeg(device, entry);
  return entry;
}

async function startFfmpeg(device, entry) {
  let copy = false;
  try { copy = await probeIsH264(device); } catch { copy = false; }
  if (streams.get(device.id) !== entry) return; // desmontado durante o probe

  const vargs = copy
    ? ['-c:v', 'copy']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '25'];

  const args = [
    ...inputArgs(device),
    '-an',
    ...vargs,
    '-f', 'mp4',
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof',
    'pipe:1',
  ];

  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  entry.proc = proc;
  proc.stdout.on('data', (chunk) => parseBoxes(entry, chunk));
  proc.stderr.on('data', (d) => { entry.lastErr = d.toString().slice(-800); });
  const teardown = () => {
    for (const ws of entry.clients) { try { ws.close(); } catch {} }
    if (streams.get(device.id) === entry) streams.delete(device.id);
  };
  proc.on('close', teardown);
  proc.on('error', teardown);
}

/**
 * Divide o stream em top-level boxes MP4 ([size:4][type:4][payload]).
 */
function parseBoxes(entry, chunk) {
  entry.buf = entry.buf.length ? Buffer.concat([entry.buf, chunk]) : chunk;
  let offset = 0;
  const buf = entry.buf;
  while (buf.length - offset >= 8) {
    let size = buf.readUInt32BE(offset);
    let headerLen = 8;
    if (size === 1) { // largesize 64-bit
      if (buf.length - offset < 16) break;
      size = Number(buf.readBigUInt64BE(offset + 8));
      headerLen = 16;
    } else if (size === 0) {
      break; // "ate o fim do stream": nao aplicavel em streaming
    }
    if (size < headerLen || buf.length - offset < size) break; // box incompleto
    const type = buf.toString('ascii', offset + 4, offset + 8);
    handleBox(entry, type, buf.subarray(offset, offset + size));
    offset += size;
  }
  entry.buf = offset > 0 ? buf.subarray(offset) : buf;
}

function handleBox(entry, type, box) {
  // subarray aponta para entry.buf (mutavel); copia ao guardar/emitir.
  if (!entry.initDone) {
    if (type === 'moof') {
      entry.initSegment = Buffer.concat(entry.initParts);
      entry.codec = extractCodec(entry.initSegment) || 'avc1.42E01E';
      entry.initParts = null;
      entry.initDone = true;
      for (const ws of entry.clients) sendInit(ws, entry);
      entry.pendingMoof = Buffer.from(box); // inicia 1o segmento de midia
    } else {
      entry.initParts.push(Buffer.from(box)); // ftyp, moov, ...
    }
    return;
  }
  if (type === 'moof') {
    entry.pendingMoof = Buffer.from(box);
  } else if (type === 'mdat' && entry.pendingMoof) {
    const segment = Buffer.concat([entry.pendingMoof, box]);
    entry.pendingMoof = null;
    broadcast(entry, segment);
  }
}

/**
 * Extrai a string de codec RFC 6381 (avc1.PPCCLL) da box avcC do init segment.
 */
function extractCodec(init) {
  const i = init.indexOf('avcC');
  if (i < 0 || i + 8 > init.length) return null;
  const hex = (n) => n.toString(16).padStart(2, '0');
  return `avc1.${hex(init[i + 5])}${hex(init[i + 6])}${hex(init[i + 7])}`;
}

function sendInit(ws, entry) {
  if (ws.readyState !== ws.OPEN || ws.__inited) return;
  ws.__inited = true;
  ws.send(JSON.stringify({ type: 'init', codec: `video/mp4; codecs="${entry.codec}"` }));
  ws.send(entry.initSegment);
}

function broadcast(entry, segment) {
  for (const ws of entry.clients) {
    if (ws.readyState !== ws.OPEN || !ws.__inited) continue;
    if (ws.bufferedAmount > MAX_BUFFERED) continue; // cliente lento: descarta frame
    ws.send(segment);
  }
}

/**
 * Conecta um WebSocket ao stream fMP4 da camera.
 */
function attachClient(ws, device) {
  const entry = ensureStream(device);
  entry.clients.add(ws);
  if (entry.initDone && entry.initSegment) sendInit(ws, entry);
  ws.on('close', () => { entry.clients.delete(ws); stopIfIdle(device.id); });
  ws.on('error', () => { try { ws.close(); } catch {} });
}

function stopIfIdle(deviceId) {
  const entry = streams.get(deviceId);
  if (!entry || entry.clients.size > 0) return;
  entry.killTimer = setTimeout(() => {
    if (entry.clients.size === 0 && entry.proc) entry.proc.kill('SIGKILL');
  }, IDLE_KILL_MS);
}

function shutdownAll() {
  for (const entry of streams.values()) {
    if (entry.proc) { try { entry.proc.kill('SIGKILL'); } catch {} }
  }
  streams.clear();
}

module.exports = { attachClient, shutdownAll, safeRtspUrl, isTest };
