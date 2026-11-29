"""A luz nao apaga quando a Ponte principal reinicia (defeito 6 do contexto).

No modo agente, a principal guarda o quadro e o PC do som busca. Antes, ao
reiniciar (inclusive em "Atualizar agora"), a principal nascia com o quadro
ZERADO e o PC do som aplicava: o palco apagava. Agora o ultimo quadro
aplicado fica em disco e e devolvido ao driver ANTES de o servidor atender:
o PC do som recebe o mesmo quadro que ja tinha, e nada muda no palco.

Seguranca: so restaura quadro recente (IDADE_MAXIMA); o MOVIMENTO (inclusive
estrobo) nao e restaurado: a luz volta parada. Simulacao nao usa isto.
NAO TESTADO COM O PC DO SOM DE VERDADE.
"""

import json
import os
import threading
import time

IDADE_MAXIMA = 12 * 3600


class MemoriaDaLuz:
    def __init__(self, caminho, agora=time.time):
        self._caminho = caminho
        self._agora = agora
        self._tranca = threading.Lock()

    def guardar(self, canais):
        dados = {"em": self._agora(), "canais": {str(int(c)): int(v) for c, v in (canais or {}).items() if int(v)}}
        with self._tranca:
            temp = self._caminho + ".tmp"
            try:
                with open(temp, "w", encoding="utf-8") as arq:
                    json.dump(dados, arq)
                os.replace(temp, self._caminho)
            except (OSError, ValueError):
                pass

    def ultimo(self):
        """{canal: valor} do ultimo quadro, ou None (sem arquivo, velho ou estragado)."""
        try:
            with open(self._caminho, "r", encoding="utf-8") as arq:
                dados = json.load(arq) or {}
            if self._agora() - float(dados.get("em") or 0) > IDADE_MAXIMA:
                return None
            return {int(c): max(0, min(255, int(v))) for c, v in (dados.get("canais") or {}).items() if 1 <= int(c) <= 512}
        except (OSError, ValueError, TypeError):
            return None


def ligar(cliente, memoria):
    """Restaura o ultimo quadro no driver e passa a guardar cada aplicar().
    Devolve quantos canais voltaram (0 = nada restaurado)."""
    if cliente is None or getattr(cliente, "_memoria_ligada", False):
        return 0
    ultimo = memoria.ultimo()
    original = cliente.aplicar
    if ultimo:
        original(ultimo)

    def aplicar(canais):
        original(canais)
        try:
            retrato = cliente.retrato() if hasattr(cliente, "retrato") else None
            memoria.guardar({int(c): v for c, v in (retrato or {}).get("canais", {}).items()} if retrato else canais)
        except Exception:
            pass

    cliente.aplicar = aplicar
    cliente._memoria_ligada = True
    return len(ultimo or {})
