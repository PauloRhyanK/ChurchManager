# Estúdio de som — instalação no PC do som

Só o PC com a X-USB (papel `som` no `maquina.yaml`) roda o estúdio. Os outros
PCs podem abrir `/som` repassando ao PC do som (config `som.dono`).

## 1. Dependências Python (sozinhas)

O PC do som instala sozinho, em segundo plano, depois que a Ponte sobe
(`ponte/dependencias.py`): o estúdio (`requirements-som.txt`) e o pyserial da
SL3000 (`requirements-usb-dmx.txt`). O PC principal instala o leitor e o
conversor de PDF (`requirements-letras.txt`). Se o estúdio estiver ligado, ele
sobe assim que o numpy chega, sem reiniciar. Sem internet ou com erro, nada
cai: o motivo aparece em `/api/dependencias` e a próxima partida tenta de novo.

| Pacote | Versão | Licença | Para quê |
|---|---|---|---|
| numpy | ≥ 1.26, < 3 | BSD-3-Clause | processamento de áudio |
| scipy | ≥ 1.11, < 2 | BSD-3-Clause | filtros mais rápidos |
| sounddevice | 0.5.1 | MIT (usa PortAudio, MIT) | captura WDM-KS/ASIO/WASAPI |
| pyserial | 3.5 | BSD | SL3000 (USB-DMX) |

À mão, se precisar: `python -m pip install -r requirements-som.txt`.

## 2. FFmpeg (envio SRT ao OBS)

Não vem no repositório nem é baixado pela Ponte. Use o binário que o PC do som
já tem (o levantamento de 06/12 usou o build "essentials" 9.1 de gyan.dev,
conferido pelo `.sha256` do próprio site) em `C:\ferramentas\ffmpeg\bin\`, ou
configure `som.srt.ffmpeg`. A tela **Distribuição** mostra versão e sha256 do
binário encontrado. FFmpeg é LGPL/GPL conforme o build: não redistribuir.

## 3. Configuração

Copiar a seção `som:` do `config.exemplo.yaml` para o `config.yaml` do PC do
som e preencher IPs da rede da igreja. Tudo nasce desligado. Ligar `som.ativo`
e cada flag só pelo roteiro de [HOMOLOGACAO.md](HOMOLOGACAO.md).

Outro PC que queira abrir o estúdio: `som: { dono: "http://<ip do PC do som>:8700" }`
e, no PC do som, autorizar o IP desse PC em `operador.permitir`.

## 4. Dados locais (fora do Git)

`pc/_som/`: `eventos.db` (SQLite WAL), `gravacoes/`, `calibracao.json`,
`presets/`, `automacoes.json`, `aprendizado.json`, `estado.json`. A
atualização da Ponte não toca nessa pasta (ver `ponte/versao.py`).
Backup: copiar a pasta com a Ponte fechada, ou usar a cópia consistente do
banco (`Registro.backup`).
