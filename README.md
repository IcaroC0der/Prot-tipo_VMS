# VMS Simples — Protótipo (RTSP + FFmpeg, streaming fluido)

## Visão geral

Protótipo de um Video Management System (VMS) simples, rodando como aplicação web acessível pela rede local. Conecta a câmeras IP pelo **stream H.264 nativo via RTSP** e o entrega ao navegador de forma fluida (baixa latência), usando FFmpeg no servidor. Permite visualizar o vídeo ao vivo, capturar prints, gravar vídeos (server-side) e gerenciar os dispositivos cadastrados.

## Funcionalidades

- Cadastro e gerenciamento de câmeras (adicionar, editar, remover, testar conexão)
- Visualização ao vivo fluida no navegador (H.264, latência ~1–2s)
- Captura de print (snapshot), salvo como JPEG no servidor
- Gravação de vídeo **no servidor** via FFmpeg, em MP4 (sem reencode quando possível) — independe da aba do navegador
- Galeria de snapshots e lista de gravações com player e download

## Como funciona (RTSP → fMP4 → MSE)

```
Câmera RTSP ──rtsp(tcp)──> FFmpeg (-c:v copy, MP4 fragmentado) ──> Node
    1 processo por câmera, compartilhado entre clientes (encerra quando ocioso)
        └── separa init segment (ftyp+moov) e media segments (moof+mdat)
              └── WebSocket binário ──> navegador: MediaSource + SourceBuffer ──> <video>
```

- **Ao vivo**: o FFmpeg lê o RTSP e produz um MP4 fragmentado (fMP4). O backend divide o stream em segmentos e os envia por **WebSocket** (`/api/devices/:id/live`). O navegador remonta tudo com **Media Source Extensions (MSE)** num `<video>` nativo — sem plugin nem biblioteca externa.
- **Sem reencode** (`-c:v copy`) quando a câmera já entrega H.264 (maioria), mantendo o uso de CPU baixo. Se a fonte não for H.264, o servidor transcodifica com libx264.
- **Snapshot**: um one-shot do FFmpeg captura um frame como JPEG.
- **Gravação**: um FFmpeg dedicado grava o RTSP direto em MP4 no servidor.

## Limitações desta abordagem

- Depende de a câmera expor RTSP (praticamente todas expõem; a URL varia por fabricante)
- Latência do ao vivo ~1–2s (limitada pelo intervalo de keyframe/GOP da câmera)
- Sem áudio nesta versão (o pipeline usa `-an`)
- Fontes H.265/HEVC são transcodificadas para H.264 (custo de CPU)

## Fora de escopo

- Autenticação/multiusuário na aplicação
- Gravação contínua 24/7 e política de retenção
- Detecção de movimento / analytics
- Acesso remoto fora da rede local
- ONVIF / descoberta automática

## Stack

- **Backend**: Node.js + Express (CRUD) + `ws` (WebSocket) + FFmpeg (mídia)
- **Banco de dados**: SQLite via better-sqlite3 (schema criado automaticamente na primeira execução)
- **Armazenamento**: sistema de arquivos local (`storage/`)
- **Frontend**: SPA em arquivo único (HTML/CSS/JS), player ao vivo via MSE

## Pré-requisitos

- Node.js (18+)
- **FFmpeg e ffprobe** no `PATH` (ex.: `sudo apt install ffmpeg`). O servidor verifica no boot e encerra com erro se não encontrar.
- Câmera IP na mesma rede com stream RTSP (opcional: use `test://demo` para testar sem câmera)

## Como rodar

1. `npm install`
2. `npm run dev`
3. Acessar `http://localhost:3000` (ou `http://IP_DO_SERVIDOR:3000` de outro dispositivo na rede)
4. Cadastrar a câmera na aba Dispositivos: IP, porta RTSP (padrão 554) e caminho RTSP

Não há etapa de migração manual: o banco (`vms.db`) e as tabelas são criados na primeira execução. Bancos criados em versões antigas recebem as colunas RTSP automaticamente.

### Caminhos RTSP por fabricante

- Hikvision: `/Streaming/Channels/101` (canal 1, stream principal)
- Dahua/Intelbras: `/cam/realmonitor?channel=1&subtype=0`
- Genéricos: `/live`, `/h264`, `/stream1`

### Testar sem câmera real

Cadastre um dispositivo com caminho RTSP `test://demo` (IP e porta podem ser quaisquer valores). O servidor gera uma fonte de vídeo sintética fluida a 25 fps (via FFmpeg `lavfi testsrc`), exercitando os mesmos caminhos de ao vivo, print e gravação.

### Variáveis de ambiente (opcionais)

- `PORT` — porta do servidor (padrão 3000)
- `STORAGE_PATH` — diretório de mídias (padrão `./storage`)
- `DB_PATH` — caminho do SQLite (padrão `./vms.db`)

## Estrutura

```
vms-prototype/
├── src/
│   ├── routes/          # rotas da API (devices, media)
│   ├── services/        # camera (RTSP/ffprobe), stream (fMP4), snapshot, recording
│   ├── db/              # camada de dados SQLite (better-sqlite3)
│   └── server.js        # Express + WebSocketServer (ao vivo)
├── public/
│   └── index.html       # interface web (SPA em arquivo único, player MSE)
└── storage/
    ├── recordings/      # vídeos MP4, organizados por câmera/data
    └── snapshots/       # imagens JPEG, organizadas por câmera
```

## Documentos relacionados

- `ARCHITECTURE.md` — arquitetura técnica e decisões de design
- `API_SPEC.md` — especificação dos endpoints da API
