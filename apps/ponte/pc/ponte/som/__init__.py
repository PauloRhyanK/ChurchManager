"""Church Audio Studio: o estudio de som da Ponte do Culto (/som).

Pacote independente do resto da Ponte. O app.py so registra o blueprint
(ponte/som/rotas.py) e entrega alguns ganchos (contexto do culto, historico,
motor de luz). Se este pacote nao subir (falta numpy, config errado), a
Ponte continua igual: o /som mostra o motivo e nada mais muda.

Mapa dos modulos (requisitos do pacote em docs/som/ARQUITETURA.md):

  tempo.py        relogio UTC + monotonico + incerteza (T02)
  eventos.py      linha do tempo RT01: envelope, SQLite WAL, outbox, export (T01-T03)
  captura.py      produtor unico de audio, anel, consumidores isolados (A01)
  analise.py      medidores, espectro, onset/BPM/click (A03, L01)
  dsp.py          filtros, dinamica e limitador do mix digital (M02)
  mixer.py        mixer digital de 32 slots, grupos, master, presets (M01, M03)
  transporte.py   SRT ao OBS via FFmpeg e monitor na LAN (A02)
  gravacao.py     gravacao segmentada com consentimento e replay (A04, T03)
  x32/            OSC, catalogo, simulador, observador e escrita protegida (X01-X03)
  calibracao.py   mapa de canais versionado e permissoes (X04)
  automacao.py    motor de regras, lease e restauracao condicional (U01-U03)
  luz_musical.py  animacoes musicais entregues ao motor DMX existente (L02, L03)
  assistente.py   observador/copiloto/autonomo e aprendizado supervisionado (I01, I02)
  servico.py      o estudio: modos, flags, ciclo de vida e saude (S01, S02)
  rotas.py        /som e /api/som/*
"""

SCHEMA_VERSION = 1
CONTRATO_API = "som/1"
