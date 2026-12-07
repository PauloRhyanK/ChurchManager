# worship-transcriber

Serviço interno que transcreve o áudio de um louvor com tempo por palavra
(faster-whisper, modelo `small`, `int8`, CPU, idioma `pt`). A API do
ChurchManager chama este serviço pela rede interna; ele não publica porta em
prod/qa.

## Contrato HTTP

- `GET /health` → `{"ok": true, "model": "small"}`
- `POST /transcribe` (`multipart/form-data`), header `Authorization: Bearer <TRANSCRIBER_TOKEN>`:
  - `audio`: arquivo (até 60 MB; acima disso, 413)
  - `prompt`: texto (a letra, até 4000 caracteres), usado como `initial_prompt`
  - resposta: `{"words": [{"word": str, "start": float, "end": float}], "durationSeconds": float}`
  - sem token ou token errado: 401

## Variáveis

- `TRANSCRIBER_TOKEN`: segredo compartilhado (no `.env`, igual para API e transcritor).
- `TRANSCRIBER_URL` (lado da API): `http://transcriber:8000`.
- `TRANSCRIBER_FAKE=1`: usa um modelo falso (só para testes).

## Testes

Não precisa de modelo nem de Python local compatível; rode em Docker:

```bash
docker run --rm -v "$PWD/apps/transcriber":/app -w /app python:3.11-slim \
  sh -c "pip install -q -r requirements.txt pytest httpx && TRANSCRIBER_FAKE=1 pytest -q"
```

## Construir e subir na VPS

A imagem (com o modelo baixado no build, ~770 MB) é construída na própria VPS,
fora do CI, porque muda raramente:

```bash
sudo docker compose -f docker-compose.prod.yml up -d --build transcriber
```

No `.env` da VPS defina `TRANSCRIBER_TOKEN` (`openssl rand -hex 32`) e
`TRANSCRIBER_URL=http://transcriber:8000`. Limites do contêiner: 1,5 CPU e 2 GB.

## Teste manual (fumaça)

```bash
docker build -t worship-transcriber apps/transcriber
docker run --rm -p 8000:8000 -e TRANSCRIBER_TOKEN=t worship-transcriber
curl -H 'Authorization: Bearer t' -F audio=@louvor.mp3 -F prompt='' localhost:8000/transcribe
```
