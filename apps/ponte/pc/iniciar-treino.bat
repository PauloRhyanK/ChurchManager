@echo off
rem MODO TREINAMENTO: uma segunda Ponte, na porta 8790, com OBS, Holyrics,
rem YouTube, TV, luz e Spotify DE MENTIRA (PONTE_SIMULAR=1) e o estado numa
rem pasta propria (_treino). Pode rodar ao lado da Ponte de verdade: nao
rem comanda nada fisico, nao publica nada na web e nao mexe no culto real.
rem Nao atualiza sozinha (chama o app.py direto, nao o iniciar.py).
cd /d "%~dp0"
set PONTE_SIMULAR=1
set PONTE_PORTA=8790
set PONTE_ESTADO=%~dp0_treino
if not exist ".venv\Scripts\python.exe" (
  echo Nao achei o Python da Ponte em .venv. Instale a Ponte antes.
  pause
  exit /b 1
)
start "" "http://localhost:8790/operador"
".venv\Scripts\python.exe" app.py
