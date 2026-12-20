"""Mesa de luz (19/12/2026): efeito do beam montado na cena, cores salvas e
apagar (efeito, cor, cena). Sem equipamento:

    python _testar_mesa_beam_cores.py
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_DADOS"] = tempfile.mkdtemp()
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()      # as cores salvas nao podem vir de outra rodada

from ponte import beam   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:200] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("beam: criar efeito sem mexer no que está no ar")
ctl = beam.Controle(os.path.join(tempfile.mkdtemp(), "_beam.json"), None)
ctl.ligar(True)
ctl._ler_lados({"esquerda": 40, "direita": 200, "alto": 60, "baixo": 200})
ctl.mudar({"pan": 100, "tilt": 100})
p = ctl.salvar("posicoes", "Altar")
ctl.mudar({"pan": 150, "tilt": 150, "cor": 3})
antes = dict(ctl.d["estado"])
x = ctl.criar_efeito("Anjo azul", {"cor": 5, "gobo": 2, "mov": "circulo", "forca": 70, "pan": 1, "lixo": 9}, posicao=p["id"])
e = x["estado"]
conferir("cor, gobo, movimento e força", (e["cor"], e["gobo"], e["mov"], e["forca"]) == (5, 2, "circulo", 70), e)
conferir("aponta para a posição escolhida (pan do pedido ignorado)", (e["pan"], e["tilt"]) == (100, 100), e)
conferir("o que está no ar não mudou", ctl.d["estado"] == antes and not ctl.aberto)
y = ctl.criar_efeito("Sem lugar", {"cor": 1})
conferir("sem posição: onde o beam está", (y["estado"]["pan"], y["estado"]["tilt"]) == (150, 150), y["estado"])
z = ctl.criar_efeito("Anjo azul 2", {"cor": 7, "mov": "trajeto"}, ident=x["id"])
conferir("editar mantém id e lugar, troca nome e cor", z["id"] == x["id"] and z["nome"] == "Anjo azul 2" and z["estado"]["cor"] == 7
         and (z["estado"]["pan"], z["estado"]["tilt"]) == (100, 100), z)
conferir("caminho não entra pela Mesa", z["estado"]["mov"] == "circulo", z["estado"]["mov"])
try:
    ctl.criar_efeito("sem lugar", {})
    conferir("nome repetido recusado", False)
except beam.ErroBeam:
    conferir("nome repetido recusado", True)
r = ctl.resumo()
conferir("resumo leva posições, cores e o estado do efeito",
         r["posicoes"] == [{"id": p["id"], "nome": "Altar"}] and "cores" in r and r["efeitos"][0]["estado"]["cor"] == 7, r)
ctl.apagar("efeitos", x["id"])
conferir("apagar efeito", [e["nome"] for e in ctl.d["efeitos"]] == ["Sem lugar"])
conferir("cena com efeito apagado fecha o beam", ctl.da_cena({"efeito": x["id"], "forca": 80}) is not None or not ctl.aberto)

print("rotas")
import app as ponte   # noqa: E402
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
ponte._contexto["beam"] = ctl
j = cli.post("/api/beam/criar-efeito", json={"nome": "Pela mesa", "estado": {"cor": 2, "mov": "pendulo", "forca": 60},
                                             "posicao": p["id"]}, headers=H).get_json()
conferir("/api/beam/criar-efeito devolve o resumo e o id", j.get("criado") and any(e["id"] == j["criado"] for e in j["efeitos"]), j)
r = cli.post("/api/beam/criar-efeito", json={"nome": ""}, headers=H)
conferir("sem nome: 409", r.status_code == 409, r.get_json())
r = cli.post("/api/beam/apagar", json={"tipo": "efeito", "id": j["criado"]}, headers=H)
conferir("apagar pela rota", r.status_code == 200 and not any(e["id"] == j["criado"] for e in ctl.d["efeitos"]))

conferir("/api/templo traz cores_salvas", cli.get("/api/templo", headers=H).get_json().get("cores_salvas") == [])
r = cli.post("/api/templo/cores", json={"acao": "salvar", "hex": "#FF8800", "nome": "  Laranja   queimado "}, headers=H).get_json()
conferir("salvar cor", r.get("cores_salvas") == [{"hex": "#ff8800", "nome": "Laranja queimado"}], r)
cli.post("/api/templo/cores", json={"acao": "salvar", "hex": "#112233", "nome": "Noite"}, headers=H)
r = cli.post("/api/templo/cores", json={"acao": "salvar", "hex": "#ff8800", "nome": "Fogo", "antes": 0}, headers=H).get_json()
conferir("renomear mantém o lugar", [c["nome"] for c in r["cores_salvas"]] == ["Fogo", "Noite"], r)
conferir("cor inválida: 400", cli.post("/api/templo/cores", json={"acao": "salvar", "hex": "laranja"}, headers=H).status_code == 400)
r = cli.post("/api/templo/cores", json={"acao": "apagar", "hex": "#ff8800"}, headers=H).get_json()
conferir("apagar cor", r["cores_salvas"] == [{"hex": "#112233", "nome": "Noite"}], r)
conferir("fica gravado", cli.get("/api/templo", headers=H).get_json()["cores_salvas"] == [{"hex": "#112233", "nome": "Noite"}])
conferir("sem a marca do painel: barrado", cli.post("/api/templo/cores", json={"acao": "apagar", "hex": "#112233"}).status_code == 403)

print("tela")
js = open(os.path.join(AQUI, "templo.js"), encoding="utf-8").read()
for marca in ("id=\"beam-novo\"", "id=\"beam-apagar\"", "id=\"bed-salvar\"", "/api/beam/criar-efeito", "data-salvar-cor",
              "data-cor-apagar", "id=\"cor-nova-salvar\"", "id=\"cena-apagar\"", "luz_cena_excluir",
              "data-apagar-g", "data-acender-g", "id=\"cena-apagar-tudo\"", "data-cabeca"):
    conferir("templo.js: " + marca, marca in js)

print("\nFALHAS:", len(FALHAS))
sys.exit(1 if FALHAS else 0)
