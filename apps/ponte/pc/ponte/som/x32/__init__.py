"""X32 fisica (namespace x32/...): OSC, catalogo, simulador, observador e
escrita protegida (X01-X03). Nada aqui e usado pelo mixer digital.

  osc.py         codificar/decodificar OSC 1.0, bundles, blob de medidores
  catalogo.py    parametros, tipos, faixas, prioridade e cobertura
  simulador.py   X32 falsa em 127.0.0.1 com injecao de falhas
  observador.py  /xremote, heartbeat, baseline, polling, cache e eventos RT01
  escrita.py     GuardaDeEscrita: allowlist, proibidos, readback, lease

Nada disto foi conferido na mesa real ainda: toda cobertura comeca
"desconhecido" ate teste presencial.
"""

from ponte.som.x32.osc import ErroOSC  # noqa: F401
from ponte.som.x32.catalogo import Catalogo, fader_para_db, db_para_fader  # noqa: F401
from ponte.som.x32.observador import ObservadorX32, UdpTransporte  # noqa: F401
from ponte.som.x32.escrita import GuardaDeEscrita, ErroEscrita, PROIBIDOS  # noqa: F401
from ponte.som.x32.simulador import SimuladorX32  # noqa: F401
