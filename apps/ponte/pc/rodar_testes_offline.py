"""Roda os testes que NAO precisam de equipamento nem de config.yaml real.

    python rodar_testes_offline.py            # todos
    python rodar_testes_offline.py operador   # so os que tem "operador" no nome

Cada _testar_*.py roda num processo proprio, com PONTE_SIMULAR=1 e o estado
numa pasta temporaria. Os que falam com OBS/Holyrics/luz de verdade ficam
de fora (lista EQUIPAMENTO): esses so valem na igreja.
"""

import os
import subprocess
import sys
import tempfile
import time

AQUI = os.path.dirname(os.path.abspath(__file__))

# Precisam do config.yaml real ou de equipamento: nao rodam aqui.
EQUIPAMENTO = {
    "_testar_recado.py", "_testar_youtube.py", "_testar_ordem.py", "_testar_escrita.py",
    "_testar_plano.py", "_testar_tempo_real.py", "_testar_fonte.py", "_testar_audio_obs.py",
    "_testar_agente.py", "_testar_movimento.py", "_testar_mesa.py",
    "_testar_export.py", "_testar_codigos.py",
}


def main(filtro=""):
    testes = sorted(f for f in os.listdir(AQUI)
                    if f.startswith("_testar_") and f.endswith(".py") and f not in EQUIPAMENTO and filtro in f)
    falhas = []
    for nome in testes:
        env = dict(os.environ, PONTE_SIMULAR="1", PONTE_ESTADO=tempfile.mkdtemp(prefix="ponte-teste-"),
                   PONTE_CONFIG=os.path.join(AQUI, "config.exemplo.yaml"))
        inicio = time.time()
        try:
            r = subprocess.run([sys.executable, nome], cwd=AQUI, env=env, capture_output=True, timeout=600)
            ok = r.returncode == 0
            ultima = (r.stdout or b"").decode("utf-8", "replace").strip().splitlines()[-1:] or [""]
        except subprocess.TimeoutExpired:
            ok, ultima = False, ["demorou demais"]
        print("{} {:<34} {:5.1f}s  {}".format("OK   " if ok else "FALHA", nome, time.time() - inicio, ultima[0][:70]))
        if not ok:
            falhas.append(nome)
    print("\n{} testes, {} falhas{}".format(len(testes), len(falhas), (": " + ", ".join(falhas)) if falhas else ""))
    return 1 if falhas else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else ""))
