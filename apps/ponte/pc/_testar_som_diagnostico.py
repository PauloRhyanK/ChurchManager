"""Achados do diagnostico de 13/12/2026 no PC da projecao: allowlist invalida
nao derruba o estudio, som.modo trocado em Configuracoes passa a valer, e o
repasse de executar espera o fade. Simulacao, nada real.
    python _testar_som_diagnostico.py"""
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
from ponte.som import servico  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:120] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("modo: estado.json x Configuracoes")
pasta = tempfile.mkdtemp(prefix="som-diag-")
e = servico.Estudio({"modo": "ensaio"}, pasta, maquina={"papel": "som"})
conferir("sem estado salvo: vale o config", e.modo == "ensaio", e.modo)
e.modo = "simulacao"
e._gravar_estado()
e2 = servico.Estudio({"modo": "ensaio"}, pasta, maquina={"papel": "som"})
conferir("modo trocado no /som vale no proximo boot", e2.modo == "simulacao", e2.modo)
e3 = servico.Estudio({"modo": "simulacao"}, pasta, maquina={"papel": "som"})
e3._gravar_estado()
e3.modo = "simulacao"
e4 = servico.Estudio({"modo": "ensaio"}, pasta, maquina={"papel": "som"})
conferir("som.modo mudado em Configuracoes passa a valer", e4.modo == "ensaio", e4.modo)
pasta_antiga = tempfile.mkdtemp(prefix="som-diag-")
import json  # noqa: E402
json.dump({"modo": "ensaio"}, open(os.path.join(pasta_antiga, "estado.json"), "w"))
e5 = servico.Estudio({"modo": "simulacao"}, pasta_antiga, maquina={"papel": "som"})
conferir("estado.json antigo (sem modo_config) nao e atropelado", e5.modo == "ensaio", e5.modo)

print("ao vivo sem homologacao (decisao da igreja)")
pasta = tempfile.mkdtemp(prefix="som-diag-")
e = servico.Estudio({"modo": "ensaio"}, pasta, maquina={"papel": "som"})
e._remontar = lambda: None
try:
    r = e._a_modo({"modo": "ao_vivo"}, "teste")
    conferir("ensaio -> ao vivo sem gate", e.modo == "ao_vivo", r)
except Exception as erro:
    conferir("ensaio -> ao vivo sem gate", False, erro)
e9 = servico.Estudio({"modo": "ensaio"}, pasta, maquina={"papel": "som"})
conferir("ao vivo continua depois de reiniciar", e9.modo == "ao_vivo", e9.modo)

print("allowlist invalida")
pasta = tempfile.mkdtemp(prefix="som-diag-")
e = servico.Estudio({"modo": "ensaio", "flags": {"x32_leitura": True},
                     "x32": {"host": "127.0.0.1", "porta": 1, "escrita": [{"min": 0}]}}, pasta, maquina={"papel": "som"})
try:
    e._montar_x32() if hasattr(e, "_montar_x32") else e.comecar()
    ok = e.guarda is not None
except Exception as erro:
    ok, e.alertas = False, [str(erro)]
conferir("estudio sobe mesmo com allowlist invalida", ok)
conferir("escrita fica sem regra nenhuma", ok and e.guarda._regras == [])
conferir("alerta critico explica", any("inválida" in str(a) for a in e.alertas), e.alertas[-1:] if e.alertas else "")
try:
    e.parar()
except Exception:
    pass

print("\nFALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
