const express = require('express');
const { devices } = require('../db/client');
const { testConnection } = require('../services/camera');

const router = express.Router();

function publicDevice(d) {
  if (!d) return d;
  const { password, ...rest } = d;
  return rest;
}

router.get('/', (req, res) => {
  res.json(devices.list().map(publicDevice));
});

router.post('/', (req, res) => {
  const { name, ip_address, rtsp_port, rtsp_path, username, password } = req.body || {};
  if (!name || !ip_address || !rtsp_path) {
    return res.status(400).json({ error: 'name, ip_address e rtsp_path sao obrigatorios' });
  }
  const device = devices.create({
    name,
    ip_address,
    rtsp_port: rtsp_port ? Number(rtsp_port) : 554,
    rtsp_path,
    username,
    password,
  });
  res.status(201).json(publicDevice(device));
});

router.get('/:id', (req, res) => {
  const device = devices.get(req.params.id);
  if (!device) return res.status(404).json({ error: 'Dispositivo nao encontrado' });
  res.json(publicDevice(device));
});

router.put('/:id', (req, res) => {
  const { name, ip_address, rtsp_port, rtsp_path, username, password } = req.body || {};
  const device = devices.update(req.params.id, {
    name,
    ip_address,
    rtsp_port: rtsp_port !== undefined ? Number(rtsp_port) : undefined,
    rtsp_path,
    username,
    password,
  });
  if (!device) return res.status(404).json({ error: 'Dispositivo nao encontrado' });
  res.json(publicDevice(device));
});

router.delete('/:id', (req, res) => {
  const removed = devices.remove(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Dispositivo nao encontrado' });
  res.status(204).end();
});

router.post('/:id/test-connection', async (req, res) => {
  const device = devices.get(req.params.id);
  if (!device) return res.status(404).json({ error: 'Dispositivo nao encontrado' });

  const result = await testConnection(device);
  const checkedAt = new Date().toISOString();
  devices.setStatus(device.id, result.ok ? 'online' : 'offline', checkedAt);

  if (result.ok) {
    res.json({
      status: 'online',
      codec: result.codec || null,
      resolution: result.width ? `${result.width}x${result.height}` : null,
      checked_at: checkedAt,
    });
  } else {
    res.json({ status: 'offline', error: result.error, checked_at: checkedAt });
  }
});

module.exports = router;
