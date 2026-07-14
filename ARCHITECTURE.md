# Arquitetura — VMS Simples (RTSP + FFmpeg)

## Objetivo

Descrever a arquitetura técnica do protótipo e as razões por trás das principais decisões de design.

## Decisão central: RTSP + FFmpeg → fMP4 → MSE

Navegadores não reproduzem RTSP nativamente, mas reproduzem **H.264 em MP4 fragmentado via Media Source Extensions (MSE)**. Este protótipo consome o stream RTSP nativo da câmera (H.264, fluido) e o entrega ao navegador com baixa latência, sem plugins nem bibliotecas de terceiros no cliente:

- **FFmpeg** lê o RTSP e produz um **MP4 fragmentado** (`-movflags +frag_keyframe+empty_moov+default_base_moof`).
- **`-c:v copy`** quando a câmera já entrega H.264 (maioria): sem reencode, CPU baixa. Caso contrário, transcodifica com libx264.
- O backend separa o **init segment** (ftyp+moov) dos **media segments** (moof+mdat) e os envia por **WebSocket**.
- O navegador remonta com **MSE** num `<video>`.

Trade-offs aceitos: dependência do binário FFmpeg; latência ~1–2s (limitada pelo GOP da câmera); sem áudio nesta versão. Ganho: fluidez de VMS real, qualidade H.264 e gravação server-side de qualidade total.

## Componentes

### 1. Frontend (Web)

SPA em arquivo único com quatro áreas: Ao vivo, Dispositivos, Gravações e Snapshots.

O **player ao vivo** abre um WebSocket para `/api/devices/:id/live`. A primeira mensagem (texto) traz a string de codec; em seguida chegam, em binário, o init segment e os media segments. O cliente cria `MediaSource` + `SourceBuffer`, anexa os segmentos em fila (respeitando `updating`), poda o buffer antigo (limita memória/latência) e salta para o "ao vivo" se a reprodução ficar para trás.

A **gravação** e o **print** são apenas chamadas REST — o trabalho pesado é do servidor.

### 2. Backend (Node.js + Express + ws)

**Camera (`services/camera.js`)**
Monta a URL RTSP (`rtsp://user:pass@ip:porta/caminho`), fornece os argumentos de entrada do FFmpeg (RTSP real ou fonte de teste `lavfi testsrc`), detecta o codec e testa a conexão via **ffprobe**.

**Stream (`services/stream.js`)**
Mantém **um processo FFmpeg por câmera**, compartilhado entre todos os clientes conectados (ref-count; encerra após ~5s ocioso). Faz o parsing dos top-level boxes MP4 do stdout, cacheia o init segment (extraindo a string de codec RFC 6381 da box `avcC`) e faz broadcast dos media segments aos WebSockets (com descarte de frames para clientes lentos via `bufferedAmount`).

**Snapshot (`services/snapshot.js`)**
One-shot do FFmpeg (`-frames:v 1 -f mjpeg`) captura um JPEG, salvo no disco e registrado no banco.

**Recording (`services/recording.js`)**
Um FFmpeg dedicado grava o RTSP direto em MP4 (`-c copy -movflags +faststart`). `start` cria o registro e o processo; `stop` encerra graciosamente (envia `q` para finalizar o `moov`) e atualiza duração/tamanho. Encerramento gracioso do servidor mata todos os processos.

### 3. Armazenamento

- **SQLite (better-sqlite3)**: metadados de dispositivos, gravações e snapshots
- **Sistema de arquivos**: mídias em `storage/recordings/` e `storage/snapshots/`

## Diagrama de fluxo

```mermaid
graph TD
    Cam[Camera IP] -->|RTSP H.264| FF[FFmpeg por camera]
    FF -->|MP4 fragmentado stdout| Stream[services/stream.js]
    Stream -->|init + media segments| WS[WebSocket]
    WS -->|MSE| Video[Frontend: video ao vivo]
    Cam -->|RTSP| FFsnap[FFmpeg one-shot] --> Snap[JPEG]
    Cam -->|RTSP| FFrec[FFmpeg -c copy] --> Rec[MP4]
    Backend[Express + ws] --> DB[(SQLite - metadados)]
    Backend --> Storage[(storage/ - midias)]
    Frontend[Frontend Web] -->|REST API| Backend
```

## Modelo de dados

**Device**
`id, name, ip_address, rtsp_port, rtsp_path, username, password, last_status, last_checked_at, created_at`

**Recording**
`id, device_id, file_path, started_at, ended_at, duration_seconds, file_size_bytes`

**Snapshot**
`id, device_id, file_path, captured_at, file_size_bytes`

## Limitações conhecidas

- Sem autenticação de usuários na aplicação web
- Credenciais da câmera em texto plano no banco (aceitável para protótipo local; criptografar antes de produção)
- Sem áudio no ao vivo/gravação (`-an`)
- Latência ~1–2s (limitada pelo intervalo de keyframe da câmera)
- H.265/HEVC é transcodificado para H.264 (custo de CPU)

## Evolução futura

- Áudio (AAC) no ao vivo e na gravação
- LL-HLS ou WebRTC para latência ainda menor e escala de visualização
- ONVIF para descoberta automática e PTZ
- Gravação contínua 24/7 com política de retenção
- Multi-usuário e controle de acesso
