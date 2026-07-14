const { spawn } = require('child_process');

/**
 * Utilidades de camera para o pipeline RTSP + FFmpeg.
 * - Monta a URL RTSP a partir dos campos do dispositivo.
 * - Fornece os argumentos de entrada do FFmpeg (RTSP real ou fonte de teste lavfi).
 * - Testa a conexao e detecta o codec via ffprobe.
 *
 * Dispositivos com rtsp_path "test://..." usam a fonte sintetica do FFmpeg
 * (lavfi testsrc), permitindo validar todo o fluxo sem camera fisica.
 */

function isTest(device) {
  return typeof device.rtsp_path === 'string' && device.rtsp_path.startsWith('test://');
}

function buildRtspUrl(device) {
  const cred = device.username
    ? `${encodeURIComponent(device.username)}:${encodeURIComponent(device.password || '')}@`
    : '';
  const path = device.rtsp_path.startsWith('/') ? device.rtsp_path : `/${device.rtsp_path}`;
  return `rtsp://${cred}${device.ip_address}:${device.rtsp_port || 554}${path}`;
}

// URL RTSP sem credenciais, segura para logs/mensagens de erro.
function safeRtspUrl(device) {
  const path = device.rtsp_path.startsWith('/') ? device.rtsp_path : `/${device.rtsp_path}`;
  return `rtsp://${device.ip_address}:${device.rtsp_port || 554}${path}`;
}

/**
 * Argumentos de entrada do FFmpeg. No modo test:// usa uma fonte sintetica
 * (barras coloridas em movimento a 25 fps), sem camera.
 */
function inputArgs(device) {
  if (isTest(device)) {
    return ['-re', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=25,format=yuv420p'];
  }
  return ['-rtsp_transport', 'tcp', '-i', buildRtspUrl(device)];
}

/**
 * true se a fonte ja entrega H.264 (habilita "-c:v copy", sem reencode).
 * No modo teste sempre retorna false (o testsrc precisa ser codificado).
 */
function probeIsH264(device) {
  if (isTest(device)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const args = ['-v', 'error', '-rtsp_transport', 'tcp', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name', '-of', 'default=nk=1:nw=1', buildRtspUrl(device)];
    const p = spawn('ffprobe', args, { timeout: 10000 });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('close', () => resolve(out.trim() === 'h264'));
    p.on('error', () => resolve(false));
  });
}

/**
 * Testa a conexao via ffprobe: ok se houver stream de video.
 * Retorna { ok, codec?, width?, height?, error? }.
 */
function testConnection(device) {
  if (isTest(device)) return Promise.resolve({ ok: true, codec: 'testsrc' });
  return new Promise((resolve) => {
    const args = ['-v', 'error', '-rtsp_transport', 'tcp', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height', '-of', 'json', buildRtspUrl(device)];
    const p = spawn('ffprobe', args, { timeout: 10000 });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => {
      try {
        const stream = (JSON.parse(out || '{}').streams || [])[0];
        if (stream && stream.codec_name) {
          resolve({ ok: true, codec: stream.codec_name, width: stream.width, height: stream.height });
        } else {
          resolve({ ok: false, error: err.trim() || `ffprobe encerrou com codigo ${code}` });
        }
      } catch (e) {
        resolve({ ok: false, error: err.trim() || e.message });
      }
    });
    p.on('error', (e) => resolve({ ok: false, error: e.code === 'ENOENT' ? 'ffprobe nao encontrado' : e.message }));
  });
}

module.exports = { isTest, buildRtspUrl, safeRtspUrl, inputArgs, probeIsH264, testConnection };
