"""Testes do importador da Base (passo A do Alicerce). Sem OBS, sem Holyrics,
sem luz; so pastas temporarias com valores de mentira:

    python _testar_base_importar.py
"""

import glob
import os
import sys
import tempfile
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte.base import Base, A_MAO, IMPORTACAO   # noqa: E402
from ponte.base import importar as imp           # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


raiz = tempfile.mkdtemp()


def escrever(nome, texto):
    os.makedirs(os.path.dirname(os.path.join(raiz, nome)) or raiz, exist_ok=True)
    with open(os.path.join(raiz, nome), "w", encoding="utf-8") as arq:
        arq.write(texto)


escrever("config.yaml", "obs:\n  senha: S3GREDO-DE-TESTE\n  porta: 4455\ncanais:\n  1: vermelho\n")
escrever("_ajustes.json", '{"obs.porta": 4456}')
escrever("looks_salvas.yaml", "cenas:\n  louvor: {cor: ambar}\n")
escrever("aparelhos/atual.json", '{"versao": 1, "luzes": []}')
escrever("_youtube_token_sexta.json", '{"refresh_token": "YT-XYZ"}')
escrever("_operador.json", '{"estado": "culto"}')

print("primeira carga")
registro = []
base = Base(os.path.join(raiz, "base"))
i = imp.Importador(base, raiz, registrar=lambda o_que, **c: registro.append((o_que, c)))
feito = i.importar_tudo()
conferir("o importador declara os sensiveis", {"config_segredos", "youtube_token_sexta"} <= set(base.sensiveis()), base.sensiveis())
conferir("token do canal fora do disco comum", "YT-XYZ" not in "".join(open(c, encoding="utf-8").read() for c in glob.glob(os.path.join(raiz, "base", "*.json")) if not c.endswith("segredos.json")))
conferir("importa os da base e os segredos", {"config", "ajustes", "looks_salvas", "aparelhos", "youtube_token_sexta"} <= set(feito["importados"]), feito)
conferir("estado do dia nao entra", base.ler("operador") is None)
conferir("config sem o segredo, com chave numerica", base.ler("config") == {"obs": {"porta": 4455}, "canais": {1: "vermelho"}}, base.ler("config"))
conferir("segredo fica so em segredos.json", "S3GREDO-DE-TESTE" not in open(os.path.join(raiz, "base", "config.json")).read()
         and "S3GREDO-DE-TESTE" in open(os.path.join(raiz, "base", "segredos.json")).read())
conferir("autor da primeira carga", base.revisoes()[0]["quem"] == IMPORTACAO)
conferir("nada mudou, nada a acompanhar", i.acompanhar() == [])

print("acompanhar")
escrever("_ajustes.json", '{"obs.porta": 4457}')          # mesmo tamanho, mesmo segundo
conferir("mudanca no mesmo segundo e vista", i.acompanhar() == ["ajustes"] and base.ler("ajustes") == {"obs.porta": 4457})
conferir("sem autor recente, foi a mao", base.revisoes()[-1]["quem"] == A_MAO)
i.autor_recente = lambda: {"pessoa": None, "aparelho": "este PC", "posto": "Projeção"}
escrever("_ajustes.json", '{"obs.porta": 4458}')
i.acompanhar()
conferir("com autor recente, leva o autor", base.revisoes()[-1]["quem"]["aparelho"] == "este PC")

print("arquivo ruim")
antes, rev = base.ler("config"), base.rev()
escrever("config.yaml", "obs:\n  porta: [4455\n")          # salvo pela metade
conferir("yaml quebrado nao muda nada", i.acompanhar() == [] and base.ler("config") == antes and base.rev() == rev)
conferir("yaml quebrado sai no registro uma vez", [o for o, _ in registro].count("documento não importado") == 1 and i.acompanhar() == []
         and [o for o, _ in registro].count("documento não importado") == 1, registro)
conferir("os outros documentos seguem", (escrever("_ajustes.json", '{"obs.porta": 4459}'), i.acompanhar())[1] == ["ajustes"])

print("originais e laco")
pasta = i.guardar_originais()
conferir("originais guardados uma vez", os.path.isfile(os.path.join(pasta, "config.yaml")) and i.guardar_originais() is None)
i.acompanhar = lambda: (_ for _ in ()).throw(OSError("disco cheio"))
i.pausa = 0.01
i.comecar(); time.sleep(0.2)
conferir("laco sobrevive a excecao e avisa uma vez", i.vivo() and [o for o, _ in registro].count("importador falhou") == 1, registro)
i.parar()
conferir("parar encerra o laco", not i.vivo())
conferir("config de fora da pasta entra pelo caminho dado",
         "config" in imp.Importador(Base(os.path.join(raiz, "b2")), tempfile.mkdtemp(), caminhos={"config.yaml": os.path.join(raiz, "looks_salvas.yaml")}).importar_tudo()["importados"])

print()
if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
