# API Spec — VMS Simples (RTSP + FFmpeg)

Base URL HTTP: `http://localhost:3000/api`
Ao vivo (WebSocket): `ws://localhost:3000/api/devices/:id/live`

## Devices

### GET /devices
Lista os dispositivos cadastrados. O campo `password` nunca é retornado.

```json
[
  {
    "id": "uuid",
    "name": "Câmera Entrada",
    "ip_address": "192.168.0.50",
    "rtsp_port": 554,
    "rtsp_path": "/Streaming/Channels/101",
    "username": "admin",
    "last_status": "online",
    "last_checked_at": "2026-07-13T10:00:00Z",
    "created_at": "2026-07-13 09:00:00"
  }
]
```

### POST /devices
Cadastra um dispositivo. `rtsp_port` (padrão 554), `username` e `password` são opcionais; `name`, `ip_address` e `rtsp_path` são obrigatórios.

Body:
```json
{
  "name": "Câmera Entrada",
  "ip_address": "192.168.0.50",
  "rtsp_port": 554,
  "rtsp_path": "/Streaming/Channels/101",
  "username": "admin",
  "password": "senha123"
}
```
Resposta 201: objeto do dispositivo criado.

### GET /devices/:id — detalhes
### PUT /devices/:id — atualiza (senha vazia mantém a atual)
### DELETE /devices/:id — remove (gravações e snapshots do dispositivo são removidos do banco em cascata)

### POST /devices/:id/test-connection
Valida o RTSP via ffprobe (ok se houver stream de vídeo).

```json
{ "status": "online", "codec": "h264", "resolution": "1920x1080", "checked_at": "..." }
{ "status": "offline", "error": "Connection timed out", "checked_at": "..." }
```

## Ao vivo (WebSocket + MSE)

### WS /devices/:id/live
Canal WebSocket que entrega o vídeo H.264 como MP4 fragmentado para reprodução via Media Source Extensions.

Protocolo (mensagens do servidor):
1. Texto JSON: `{ "type": "init", "codec": "video/mp4; codecs=\"avc1.64001f\"" }`
2. Binário: **init segment** (ftyp+moov) — anexar primeiro ao SourceBuffer
3. Binário: **media segments** (moof+mdat) — fluxo contínuo ao vivo

O cliente cria um `MediaSource`, adiciona um `SourceBuffer` com a string de codec recebida e vai anexando os segmentos a um `<video>`.

## Snapshot

### POST /devices/:id/snapshot
Captura um frame do RTSP via FFmpeg (one-shot) e salva como JPEG no servidor.

Resposta 201:
```json
{ "id": "uuid", "device_id": "uuid", "captured_at": "...", "file_size_bytes": 46110 }
```

### GET /snapshots — lista (filtro opcional `?device_id=`)
### GET /snapshots/:id/file — arquivo de imagem
### DELETE /snapshots/:id — exclui arquivo e registro

## Recording (server-side)

A gravação é feita no servidor por um FFmpeg dedicado, que grava o RTSP direto em MP4 (sem reencode quando possível).

### POST /devices/:id/recordings/start
Inicia a gravação. Retorna 409 se já houver gravação em andamento para o dispositivo.

Resposta 201:
```json
{ "recording_id": "uuid", "device_id": "uuid", "started_at": "..." }
```

### POST /recordings/:id/stop
Encerra a gravação, finaliza o MP4 e atualiza o registro. Retorna 404 se não houver gravação ativa com esse id.

Resposta 200:
```json
{ "recording_id": "uuid", "duration_seconds": 12, "file_size_bytes": 100000, "ended_at": "..." }
```

### GET /devices/:id/recording-state
Estado de gravação do dispositivo (para restaurar a UI). `recording_id` é `null` se não estiver gravando.

```json
{ "recording_id": "uuid" }
```

### GET /recordings — lista (filtro opcional `?device_id=`)
### GET /recordings/:id/file — arquivo de vídeo (reprodução/download)
### DELETE /recordings/:id — exclui arquivo e registro

## Erros

```json
{ "error": "mensagem descritiva" }
```
Códigos: 400 (dados inválidos), 404 (não encontrado), 409 (gravação já em andamento), 502 (câmera/FFmpeg inacessível), 500 (erro interno).
