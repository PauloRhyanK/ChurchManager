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
escrever("_ajustes.json", '{"obs.porta": 4456, "obs.senha": "S3GREDO-AJUSTE"}')
escrever("looks_salvas.yaml", "cenas:\n  louvor: {cor: ambar}\n")
escrever("aparelhos/atual.json", '{"versao": 1, "luzes": []}')
escrever("_youtube_token_sexta.json", '{"refresh_token": "YT-XYZ"}')
escrever("_operador.json", '{"estado": "culto"}')

print("primeira carga")
registro = []
base = Base(os.path.join(raiz, "base"))
i = imp.Importador(base, raiz, registrar=lambda o_que, **c: registro.append((o_que, c)))
feito = i.importar_tudo()
conferir("o importador declara os sensiveis", {"config_segredos", "ajustes_segredos", "youtube_token_sexta"} <= set(base.sensiveis()), base.sensiveis())
conferir("token do canal fora do disco comum", "YT-XYZ" not in "".join(open(c, encoding="utf-8").read() for c in glob.glob(os.path.join(raiz, "base", "*.json")) if not c.endswith("segredos.json")))
conferir("importa os da base e os segredos", {"config", "ajustes", "looks_salvas", "aparelhos", "youtube_token_sexta"} <= set(feito["importados"]), feito)
conferir("estado do dia nao entra", base.ler("operador") is None)
conferir("config sem o segredo, com chave numerica", base.ler("config") == {"obs": {"porta": 4455}, "canais": {1: "vermelho"}}, base.ler("config"))
conferir("segredo fica so em segredos.json", "S3GREDO-DE-TESTE" not in open(os.path.join(raiz, "base", "config.json")).read()
         and "S3GREDO-DE-TESTE" in open(os.path.join(raiz, "base", "segredos.json")).read())
conferir("ajustes sem a senha", base.ler("ajustes") == {"obs.porta": 4456}, base.ler("ajustes"))
conferir("senha do ajuste fica so em segredos.json", "S3GREDO-AJUSTE" not in open(os.path.join(raiz, "base", "ajustes.json")).read()
         and "S3GREDO-AJUSTE" in open(os.path.join(raiz, "base", "segredos.json")).read()
         and not os.path.exists(os.path.join(raiz, "base", "ajustes_segredos.json")))
conferir("documento sem segredo nao ganha _segredos", base.ler("looks_salvas_segredos") is None and base.ler("aparelhos_segredos") is None)
conferir("autor da primeira carga", base.revisoes()[0]["quem"] == IMPORTACAO)
conferir("nada mudou, nada a acompanhar", i.acompanhar() == [])

print("acompanhar")
escrever("_ajustes.json", '{"obs.porta": 4457, "obs.senha": "S3GREDO-AJUSTE"}')   # mesmo tamanho, mesmo segundo
conferir("mudanca no mesmo segundo e vista", i.acompanhar() == ["ajustes"] and base.ler("ajustes") == {"obs.porta": 4457})
conferir("sem autor recente, foi a mao", base.revisoes()[-1]["quem"] == A_MAO)
i.autor_recente = lambda: {"pessoa": None, "aparelho": "este PC", "posto": "Projeção"}
escrever("_ajustes.json", '{"obs.porta": 4458, "obs.senha": "S3GREDO-AJUSTE"}')
i.acompanhar()
conferir("com autor recente, leva o autor", base.revisoes()[-1]["quem"]["aparelho"] == "este PC")

print("arquivo ruim")
antes, rev = base.ler("config"), base.rev()
escrever("config.yaml", "obs:\n  porta: [4455\n")          # salvo pela metade
conferir("yaml quebrado nao muda nada", i.acompanhar() == [] and base.ler("config") == antes and base.rev() == rev)
conferir("yaml quebrado sai no registro uma vez", [o for o, _ in registro].count("documento não importado") == 1 and i.acompanhar() == []
         and [o for o, _ in registro].count("documento não importado") == 1, registro)
conferir("os outros documentos seguem", (escrever("_ajustes.json", '{"obs.porta": 4459, "obs.senha": "S3GREDO-AJUSTE"}'), i.acompanhar())[1] == ["ajustes"])
escrever("_ajustes.json", '{"obs.porta": 4459}')
conferir("senha apagada do arquivo some da Base", i.acompanhar() == ["ajustes_segredos"] and base.ler("ajustes_segredos") == []
         and base.ler("ajustes") == {"obs.porta": 4459}, base.ler("ajustes_segredos"))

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
