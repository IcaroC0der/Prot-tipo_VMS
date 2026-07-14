const Database = require('better-sqlite3');
const path = require('path');
const { randomUUID } = require('crypto');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '../../vms.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ip_address TEXT NOT NULL,
    rtsp_port INTEGER NOT NULL DEFAULT 554,
    rtsp_path TEXT NOT NULL,
    username TEXT,
    password TEXT,
    last_status TEXT,
    last_checked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS recordings (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_seconds INTEGER,
    file_size_bytes INTEGER
  );

  CREATE TABLE IF NOT EXISTS snapshots (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    captured_at TEXT NOT NULL DEFAULT (datetime('now')),
    file_size_bytes INTEGER
  );
`);

// Migracao idempotente: adiciona colunas RTSP a bancos criados no schema antigo
// (que tinham port/snapshot_path/mjpeg_path). Colunas novas entram anulaveis; a
// aplicacao passa a exigir rtsp_path na camada de rotas.
{
  const cols = new Set(db.prepare('PRAGMA table_info(devices)').all().map((c) => c.name));
  if (!cols.has('rtsp_port')) db.exec('ALTER TABLE devices ADD COLUMN rtsp_port INTEGER NOT NULL DEFAULT 554');
  if (!cols.has('rtsp_path')) db.exec('ALTER TABLE devices ADD COLUMN rtsp_path TEXT');
}

// ---------- Devices ----------
const devices = {
  list: () => db.prepare('SELECT * FROM devices ORDER BY created_at ASC').all(),
  get: (id) => db.prepare('SELECT * FROM devices WHERE id = ?').get(id),
  create({ name, ip_address, rtsp_port, rtsp_path, username, password }) {
    const id = randomUUID();
    db.prepare(`INSERT INTO devices (id, name, ip_address, rtsp_port, rtsp_path, username, password)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, name, ip_address, rtsp_port ?? 554, rtsp_path, username ?? null, password ?? null);
    return devices.get(id);
  },
  update(id, data) {
    const cur = devices.get(id);
    if (!cur) return null;
    db.prepare(`UPDATE devices SET name=?, ip_address=?, rtsp_port=?, rtsp_path=?, username=?, password=? WHERE id=?`)
      .run(
        data.name ?? cur.name,
        data.ip_address ?? cur.ip_address,
        data.rtsp_port ?? cur.rtsp_port,
        data.rtsp_path ?? cur.rtsp_path,
        data.username !== undefined ? data.username : cur.username,
        data.password !== undefined && data.password !== '' ? data.password : cur.password,
        id
      );
    return devices.get(id);
  },
  setStatus(id, status, checkedAtIso) {
    db.prepare('UPDATE devices SET last_status=?, last_checked_at=? WHERE id=?').run(status, checkedAtIso, id);
  },
  remove: (id) => db.prepare('DELETE FROM devices WHERE id = ?').run(id).changes > 0,
};

// ---------- Recordings ----------
const recordings = {
  create({ device_id, file_path, started_at, ended_at, duration_seconds, file_size_bytes }) {
    const id = randomUUID();
    db.prepare(`INSERT INTO recordings (id, device_id, file_path, started_at, ended_at, duration_seconds, file_size_bytes)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, device_id, file_path, started_at, ended_at ?? null, duration_seconds ?? null, file_size_bytes ?? null);
    return recordings.get(id);
  },
  get: (id) => db.prepare('SELECT * FROM recordings WHERE id = ?').get(id),
  finish(id, { ended_at, duration_seconds, file_size_bytes }) {
    db.prepare('UPDATE recordings SET ended_at=?, duration_seconds=?, file_size_bytes=? WHERE id=?')
      .run(ended_at ?? null, duration_seconds ?? null, file_size_bytes ?? null, id);
    return recordings.get(id);
  },
  list(deviceId) {
    const sql = `SELECT r.*, d.name AS device_name FROM recordings r
                 JOIN devices d ON d.id = r.device_id
                 ${deviceId ? 'WHERE r.device_id = ?' : ''}
                 ORDER BY r.started_at DESC`;
    return deviceId ? db.prepare(sql).all(deviceId) : db.prepare(sql).all();
  },
  remove: (id) => db.prepare('DELETE FROM recordings WHERE id = ?').run(id).changes > 0,
};

// ---------- Snapshots ----------
const snapshots = {
  create({ device_id, file_path, file_size_bytes }) {
    const id = randomUUID();
    const captured_at = new Date().toISOString();
    db.prepare('INSERT INTO snapshots (id, device_id, file_path, captured_at, file_size_bytes) VALUES (?, ?, ?, ?, ?)')
      .run(id, device_id, file_path, captured_at, file_size_bytes ?? null);
    return snapshots.get(id);
  },
  get: (id) => db.prepare('SELECT * FROM snapshots WHERE id = ?').get(id),
  list(deviceId) {
    const sql = `SELECT s.*, d.name AS device_name FROM snapshots s
                 JOIN devices d ON d.id = s.device_id
                 ${deviceId ? 'WHERE s.device_id = ?' : ''}
                 ORDER BY s.captured_at DESC`;
    return deviceId ? db.prepare(sql).all(deviceId) : db.prepare(sql).all();
  },
  remove: (id) => db.prepare('DELETE FROM snapshots WHERE id = ?').run(id).changes > 0,
};

module.exports = { db, devices, recordings, snapshots };
