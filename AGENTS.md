# AGENTS.md — ChurchManager

## Estrutura
- `apps/api` — NestJS + Prisma (PostgreSQL).
- `apps/admin` — painel React + Vite + shadcn/ui.
- `apps/ponte` — Ponte do Culto (equipe de multimídia): Python/Flask, sem banco, independente da API e do painel. `web/` roda na VPS em `ponte.igrejaparaiso.com.br`; `pc/` roda nos PCs da igreja. Ver `apps/ponte/README.md`. Os gates abaixo não se aplicam a ela.
- `apps/transcriber` — transcritor de louvores (Python/FastAPI + faster-whisper), só alternativa para dev local (`docker-compose.dev.yml`). Prod e qa transcrevem pela API da OpenAI (`whisper-1`, `OPENAI_API_KEY`). Ver `apps/transcriber/README.md`. Os gates abaixo não se aplicam a ele; testes: `TRANSCRIBER_FAKE=1 pytest -q` em `apps/transcriber`.
- O site público fica em **outro repositório** e consome a API via HTTP (ADR 0002). O painel é fornecedor de dados e não conhece o site.
- Como subir localmente: ver `README.md`.

## Gates (todos com exit 0 antes de commitar)
- API: `cd apps/api && npm ci && npx prisma generate && npx tsc --noEmit -p tsconfig.json && npm test && npm run build`
- Admin: `cd apps/admin && npm ci && npx tsc --noEmit -p tsconfig.app.json && npm run lint && npx vitest run && npm run build`

A API não tem ESLint. Avisos (warnings) de lint no admin são tolerados; erros não.

## Regras
- `ValidationPipe` com whitelist + `forbidNonWhitelisted` é intencional. Não ampliar DTOs para aceitar campos que o servidor devolve.
- Corpo de escrita é montado campo a campo no cliente (nunca reenviar o objeto lido).
- O tenant vem sempre do JWT, nunca do corpo ou da URL.
- Push na `main` = deploy de produção. O trabalho entra pela `qa`.
- Textos novos de interface e mensagens em pt-BR.
- Ciclo: Implementar → Testar → Inspecionar o diff → Corrigir → Testar → Validar o comportamento observado pelo usuário.

## Merge (Flow desligado por enquanto)

O KusterTech Flow e a fila `fabrica/fila` estão desligados por enquanto, e a regra da `main` que exigia o selo `fabrica/fila` foi desativada (não apagada). Não use os rótulos `fila` nem `fila-direta` e não espere a fila: abra o PR normalmente, rode a verificação proporcional à mudança e só mergeie quando o dono pedir. Deploys que antes só a fila disparava não sobem sozinhos; não os dispare à mão sem o dono pedir. Para religar, o dono reativa o Flow e a regra "Fila da Fábrica" da `main` e reverte este PR.
