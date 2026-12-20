"""A Base em paralelo e o registro ligados no PC principal (Alicerce, passo A).
Sem equipamento:

    python _testar_base_no_app.py
"""

import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())
os.environ.pop("PONTE_BASE", None)

# Um config com uma senha conhecida, para provar onde ela vai parar.
with open(os.path.join(AQUI, "config.exemplo.yaml"), encoding="utf-8") as arq:
    TEXTO = arq.read()
assert 'senha: "TROQUE-PELA-SENHA-DO-OBS"' in TEXTO
CONFIG = os.path.join(tempfile.mkdtemp(), "config.yaml")
with open(CONFIG, "w", encoding="utf-8") as arq:
    arq.write(TEXTO.replace('senha: "TROQUE-PELA-SENHA-DO-OBS"', 'senha: "S3GREDO-DE-TESTE"'))
os.environ["PONTE_CONFIG"] = CONFIG

from ponte import simulados   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


import app as ponte   # noqa: E402
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = simulados.ObsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = simulados.HolyricsSimulado()
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
ponte._chegada = ponte._montar_chegada()
ponte._carregar_maquina()
ponte._ligar_registro()
ponte._ligar_base(lacos=False)

cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
FORA = {"REMOTE_ADDR": "10.0.0.9"}
PASTA_BASE = os.path.join(ponte.DADOS, "base")

print("\n== a Base nasce")
conferir("a Base nasce na pasta de dados", os.path.isfile(os.path.join(PASTA_BASE, "_rev.json")) and ponte._base.rev() >= 1)
conferir("originais guardados", os.path.isdir(os.path.join(ponte.DADOS, "antes-da-base")))
conferir("conferencia sem diferenca", ponte._conferencia["diferencas"] == [] and ponte._conferencia["em"], ponte._conferencia)
estado = cli.get("/api/base/estado").get_json()
conferir("estado local responde", estado["ligada"] and estado["rev"] == ponte._base.rev(), estado)
conferir("estado de fora sem pareamento e 403", cli.get("/api/base/estado", environ_base=FORA).status_code == 403)

print("\n== um ajuste pela tela")
r = cli.post("/api/configuracoes", json={"mudancas": {"operador.versiculo.formato": "referencia"}}, headers=H)
conferir("salvar ajuste continua respondendo igual", r.status_code == 200, r.get_json())
conferir("o ajuste chega a Base", "ajustes" in ponte._importador.acompanhar())
do_ajuste = [linha for linha in ponte._base.revisoes() if linha["documento"] == "ajustes"][-1]
conferir("com o autor do pedido", do_ajuste["quem"]["aparelho"] == "este PC" and do_ajuste["quem"]["posto"] == "Projeção",
         do_ajuste["quem"])
r = cli.post("/api/configuracoes", json={"mudancas": {"obs.senha": "S3GREDO-AJUSTE"}, "confirmado": True}, headers=H)
conferir("segredo pela tela e aceito como hoje", r.status_code == 200, r.get_json())
ponte._importador.acompanhar()

print("\n== registro")
linhas = [json.loads(l) for l in open(ponte._registro.caminho_de_hoje(), encoding="utf-8")]
conferir("partida registrada", any(l["o_que"] == "partida" for l in linhas))
conferir("conferencia registrada", any(l["o_que"] == "conferência da Base" for l in linhas))
conferir("comando registrado com a rota", any(l["o_que"] == "comando" and l.get("rota") == "/api/configuracoes" for l in linhas))
conferir("leitura nao e registrada", not any(l.get("rota") == "/api/base/estado" for l in linhas))

print("\n== segredos")
tudo = ""
for pasta in (PASTA_BASE, os.path.join(ponte.DADOS, "registro")):
    for dentro, _, nomes in os.walk(pasta):
        for nome in nomes:
            if nome not in ("segredos.json", "segredos.anterior.json"):
                tudo += open(os.path.join(dentro, nome), encoding="utf-8", errors="replace").read()
conferir("a senha do config so existe em segredos.json", "S3GREDO-DE-TESTE" not in tudo)
conferir("a senha do ajuste so existe em segredos.json", "S3GREDO-AJUSTE" not in tudo)
segredos = open(os.path.join(PASTA_BASE, "segredos.json"), encoding="utf-8").read()
conferir("e as duas estao la", "S3GREDO-DE-TESTE" in segredos and "S3GREDO-AJUSTE" in segredos)
desde = cli.get("/api/base/desde?rev=0").get_json()
conferir("o pacote para os outros PCs nao leva segredo",
         "S3GREDO" not in json.dumps(desde) and "config" in desde["documentos"])

print("\n== nada derruba a rota")
ponte._registro.anotar = lambda *a, **k: (_ for _ in ()).throw(OSError("disco cheio"))
r = cli.post("/api/configuracoes", json={"mudancas": {"operador.versiculo.formato": "texto"}}, headers=H)
conferir("rota responde com o registro falhando", r.status_code == 200, r.status_code)

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
