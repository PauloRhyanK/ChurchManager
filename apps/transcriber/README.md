# worship-transcriber

> **Só alternativa para dev local.** Desde 06/12/2026, prod e qa transcrevem pela
> API da OpenAI (`whisper-1`, variável `OPENAI_API_KEY`): a VPS tem só 957 MB de
> RAM e não roda o Whisper. Este serviço saiu de `docker-compose.prod.yml` e
> `docker-compose.qa.yml`; segue em `docker-compose.dev.yml`. A API só o usa se
> `OPENAI_API_KEY` estiver vazia e `TRANSCRIBER_URL` definida.

Serviço interno que transcreve o áudio de um louvor com tempo por palavra
(faster-whisper, modelo `small`, `int8`, CPU, idioma `pt`). A API do
ChurchManager chama este serviço pela rede interna do Docker.

## Contrato HTTP

- `GET /health` → `{"ok": true, "model": "small"}`
- `POST /transcribe` (`multipart/form-data`), header `Authorization: Bearer <TRANSCRIBER_TOKEN>`:
  - `audio`: arquivo (até 60 MB; acima disso, 413)
  - `prompt`: texto (a letra, até 4000 caracteres), usado como `initial_prompt`
  - resposta: `{"words": [{"word": str, "start": float, "end": float}], "durationSeconds": float}`
  - sem token ou token errado: 401

## Variáveis

- `TRANSCRIBER_TOKEN`: segredo compartilhado (no `.env`, igual para API e transcritor).
- `TRANSCRIBER_URL` (lado da API): vazia por padrão. Para usar este serviço no dev,
  defina `http://transcriber:8000` no `.env` e deixe `OPENAI_API_KEY` vazia.
- `TRANSCRIBER_FAKE=1`: usa um modelo falso (só para testes).

## Testes

Não precisa de modelo nem de Python local compatível; rode em Docker:

```bash
docker run --rm -v "$PWD/apps/transcriber":/app -w /app python:3.11-slim \
  sh -c "pip install -q -r requirements.txt pytest httpx && TRANSCRIBER_FAKE=1 pytest -q"
```

## Construir e subir na VPS

A imagem (com o modelo baixado no build, ~770 MB) é construída na própria VPS,
fora do CI, porque muda raramente. O deploy do CI só faz `up -d api`, e os
composes trazem `TRANSCRIBER_URL: ${TRANSCRIBER_URL:-}`: enquanto o `.env` não
definir a URL, a sincronização fica desligada. Limites do contêiner: 1,5 CPU e
2 GB.

Checklist (na pasta do projeto, na VPS):

1. Construir e subir o transcritor:

   ```bash
   sudo docker compose -f docker-compose.prod.yml up -d --build transcriber
   ```

2. No `.env`, definir `TRANSCRIBER_TOKEN` (`openssl rand -hex 32`) e
   `TRANSCRIBER_URL=http://transcriber:8000`.
3. Recriar a API para ler o `.env`:

   ```bash
   sudo docker compose -f docker-compose.prod.yml up -d api
   ```

4. Conferir o `/health` de dentro do contêiner da API (deve responder
   `{"ok": true, "model": "small"}`):

   ```bash
   sudo docker compose -f docker-compose.prod.yml exec api \
     node -e "fetch(process.env.TRANSCRIBER_URL + '/health').then(r => r.text()).then(console.log)"
   ```

## Teste manual (fumaça)

```bash
docker build -t worship-transcriber apps/transcriber
docker run --rm -p 8000:8000 -e TRANSCRIBER_TOKEN=t worship-transcriber
curl -H 'Authorization: Bearer t' -F audio=@louvor.mp3 -F prompt='' localhost:8000/transcribe
```
