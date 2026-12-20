"""Rotas do construtor de apresentacao e adaptadores reais (teatro). Sem equipamento:

    python _testar_apresentacao_rotas.py

Cobre: criar do zero, opcoes, cena nova, editar com templo/mesa/transmissao,
luz salva, movimento, envio de audio (multipart) e as recusas (extensao ruim,
aparelho sem permissao), a idempotencia por req_id, o GO em Treino sem tocar
equipamento e os adaptadores reais (luzes do templo, mesa pela guarda do som,
OBS com "ja estava assim").
"""

import hashlib
import io
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import acesso   # noqa: E402
from ponte import apresentacao as ap   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:200] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


import app as ponte   # noqa: E402

ponte._apres["repo"] = ap.Repositorio(os.path.join(os.environ["PONTE_DADOS"], "_apres_rotas"))
ponte._apres["sessoes"].clear()
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
FORA = {"REMOTE_ADDR": "192.168.0.77"}
OP = "tablet-1"


class LuzesTemploFalsas:
    def __init__(self):
        self.chamadas = []

    def ids(self):
        return ["T1", "T2", "T3"]

    def listar(self):
        return [{"id": i, "nome": "Luz " + i, "configurada": True} for i in self.ids()]

    def aplicar(self, estado):
        self.chamadas.append(dict(estado))
        return {k: {"ok": k != "T3", "detalhe": "" if k != "T3" else "sem resposta"} for k in estado}


luzes = LuzesTemploFalsas()
ponte._contexto["luzes_templo"] = luzes
som_pedidos = []


def som_falso(metodo, caminho, corpo=None, autor="operador", timeout=4.0):
    som_pedidos.append((metodo, caminho))
    if metodo == "GET":
        return {"ok": True, "acoes": [{"id": "sompc", "nome": "Som do PC"}, {"id": "micpastor", "nome": "Mic do pastor"}]}, 200
    return {"status": "confirmado"}, 200


ponte._som_pedir = som_falso
ponte._som_acoes_do_operador = lambda: ["sompc"]


def aparelho(perfil, nome):
    token, _ = ponte._acesso.parear(ponte._acesso.gerar_codigo(perfil), nome, "teste-rotas-" + perfil)
    return token


def como(token, metodo, url, **kw):
    """Pedido de um aparelho de fora (pareado ou nao)."""
    if token:
        cli.set_cookie(acesso.COOKIE, token)
    else:
        cli.delete_cookie(acesso.COOKIE)
    return getattr(cli, metodo)(url, environ_base=FORA, **kw)


print("\n== criar")
r = cli.post("/api/apresentacao/criar", json={"nome": "Peça de teste", "local": "Salão"}, headers=H)
conferir("criar no PC da projeção", r.status_code == 200 and r.get_json().get("id"), r.get_json())
PID = r.get_json()["id"]
P = "/api/apresentacao/{}/".format(PID)
r2 = cli.post("/api/apresentacao/criar", json={"nome": "Peça de teste"}, headers=H)
conferir("mesmo nome não sobrescreve", r2.status_code == 200 and r2.get_json()["id"] != PID, r2.get_json())
ra = cli.post("/api/apresentacao/criar", json={"nome": "Outra", "req_id": "x1"}, headers=H).get_json()
rb = cli.post("/api/apresentacao/criar", json={"nome": "Outra", "req_id": "x1"}, headers=H).get_json()
conferir("repetir o pedido (req_id) devolve a mesma", ra["id"] == rb["id"], (ra, rb))
conferir("sem nome: 400", cli.post("/api/apresentacao/criar", json={"nome": "  "}, headers=H).status_code == 400)
conferir("sem a marca do painel: 403", cli.post("/api/apresentacao/criar", json={"nome": "x"}).status_code == 403)
celular = aparelho("operador", "Celular")
conferir("aparelho de fora não cria (como importar): 403",
         como(celular, "post", "/api/apresentacao/criar", json={"nome": "x"}, headers=H).status_code == 403)
conferir("aparece na lista", PID in [a["id"] for a in cli.get("/api/apresentacao").get_json()["apresentacoes"]])
conferir("rascunho vazio e válido", ponte._apres["repo"].rascunho(PID)["cues"] == [])

print("\n== opções")
r = cli.get(P + "opcoes")
o = r.get_json()
conferir("opções abrem", r.status_code == 200 and all(k in o for k in (
    "looks", "movimentos", "audios", "projecoes", "acoes_som", "luzes_templo", "mics")), o)
conferir("luzes do templo vêm do módulo", [l["id"] for l in o["luzes_templo"]] == ["T1", "T2", "T3"], o["luzes_templo"])
conferir("ações de som vêm do estúdio, com a marca de liberada",
         {a["id"]: a["liberada"] for a in o["acoes_som"]} == {"sompc": True, "micpastor": False}, o["acoes_som"])
conferir("modos do motor para movimento novo", "modos_ponte" in o)
ponte._contexto.pop("luzes_templo")
conferir("sem o módulo das luzes: lista vazia", cli.get(P + "opcoes").get_json()["luzes_templo"] == [])
ponte._contexto["luzes_templo"] = luzes
conferir("opções de apresentação que não existe: 404", cli.get("/api/apresentacao/nao-existe/opcoes").status_code == 404)
conferir("aparelho sem parear não vê: 403", como(None, "get", P + "opcoes").status_code == 403)
conferir("aparelho pareado vê", como(celular, "get", P + "opcoes").status_code == 200)

print("\n== cena nova")
r = cli.post(P + "cena-nova", json={"nome": "Abertura", "req_id": "c1"}, headers=H)
conferir("cena nova no fim", r.status_code == 200 and r.get_json()["foco"] and len(r.get_json()["rascunho"]["cues"]) == 1, r.get_json())
C1 = r.get_json()["foco"]
r = cli.post(P + "cena-nova", json={"nome": "Abertura", "req_id": "c1"}, headers=H)
conferir("pedido repetido não cria outra", r.status_code == 200 and r.get_json().get("repetido")
         and len(ponte._apres["repo"].rascunho(PID)["cues"]) == 1, r.get_json())
r = cli.post(P + "cena-nova", json={"nome": "Final", "req_id": "c2"}, headers=H)
C2 = r.get_json()["foco"]
r = cli.post(P + "cena-nova", json={"nome": "Meio", "cue": C1, "req_id": "c3"}, headers=H)
C3 = r.get_json()["foco"]
conferir("cena depois de outra", [c["id"] for c in ponte._apres["repo"].rascunho(PID)["cues"]] == [C1, C3, C2],
         [c["id"] for c in ponte._apres["repo"].rascunho(PID)["cues"]])
conferir("cena sem luz mantém a luz", ponte._apres["repo"].rascunho(PID)["cues"][0]["look"] is None)
conferir("sem a marca do painel: 403", cli.post(P + "cena-nova", json={}).status_code == 403)
conferir("quem só acompanha: 403", como(aparelho("acompanhar", "Recepção"), "post", P + "cena-nova", json={}, headers=H).status_code == 403)
conferir("apresentação que não existe: 404", cli.post("/api/apresentacao/nao-existe/cena-nova", json={}, headers=H).status_code == 404)
conferir("operador pareado monta", como(celular, "post", P + "cena-nova", json={"nome": "Do celular"}, headers=H).status_code == 200)

print("\n== editar com templo, mesa e transmissão")
r = cli.post(P + "editar", json={"op": "campos", "cue": C1, "campos": {"templo": {"T1": True, "T2": False},
                                                                     "mesa": ["sompc"], "transmissao": "iniciar_gravacao"}}, headers=H)
cue = ponte._apres["repo"].rascunho(PID)["cues"][0]
conferir("editar sem sessão grava no rascunho", r.status_code == 200 and cue["templo"] == {"T1": True, "T2": False}
         and cue["mesa"] == ["sompc"] and cue["transmissao"] == "iniciar_gravacao", (r.get_json(), cue))
conferir("transmissão pede confirmação antes do GO", bool(cue["confirmacoes"]), cue["confirmacoes"])
r = cli.post(P + "editar", json={"op": "campos", "cue": C1, "campos": {"templo": {"T9": True}}}, headers=H)
conferir("luz do templo que não existe: 400", r.status_code == 400, r.get_json())
r = cli.post(P + "editar", json={"op": "campos", "cue": C1, "campos": {"mesa": ["naoexiste"]}}, headers=H)
conferir("ação de mesa que não existe: 400", r.status_code == 400, r.get_json())
r = cli.post(P + "editar", json={"op": "campos", "cue": C1, "campos": {"transmissao": "fazer_tudo"}}, headers=H)
conferir("transmissão desconhecida: 400", r.status_code == 400, r.get_json())
r = cli.post(P + "editar", json={"op": "campos", "cue": C1, "campos": {"templo": None, "mesa": [], "transmissao": None}}, headers=H)
cue = ponte._apres["repo"].rascunho(PID)["cues"][0]
conferir("limpar volta a manter", r.status_code == 200 and cue["templo"] is None and not cue["mesa"] and cue["transmissao"] is None, cue)
r = cli.post(P + "editar", json={"op": "campos", "cue": C1, "campos": {"templo": {"T1": True}, "mesa": ["sompc"]}}, headers=H)
r = cli.post(P + "editar", json={"op": "duplicar", "cue": C1}, headers=H)
conferir("duplicar sem sessão", r.status_code == 200 and r.get_json()["foco"], r.get_json())
CD = r.get_json()["foco"]
r = cli.post(P + "editar", json={"op": "excluir", "cue": CD}, headers=H)
conferir("apagar sem sessão", r.status_code == 200 and CD not in [c["id"] for c in ponte._apres["repo"].rascunho(PID)["cues"]])
r = cli.post(P + "editar", json={"op": "mover", "cue": C2, "posicao": 0}, headers=H)
conferir("mover sem sessão", r.status_code == 200 and ponte._apres["repo"].rascunho(PID)["cues"][0]["id"] == C2)
cli.post(P + "editar", json={"op": "mover", "cue": C2, "posicao": 5}, headers=H)

print("\n== luz salva")
r = cli.post(P + "look-salvar", json={"nome": "Azul calmo", "luz": {"zonas": {"palco_principal": 40}}, "cue": C1,
                                      "req_id": "l1"}, headers=H)
proj = ponte._apres["repo"].rascunho(PID)
conferir("salva a luz e usa na cena", r.status_code == 200 and r.get_json()["look"] in proj["looks"]
         and proj["cues"][[c["id"] for c in proj["cues"]].index(C1)]["look"] == r.get_json()["look"], r.get_json())
r2 = cli.post(P + "look-salvar", json={"nome": "Azul calmo", "luz": {"zonas": {"palco_principal": 40}}, "req_id": "l1"}, headers=H)
conferir("repetido não duplica", r2.get_json().get("repetido") and len(ponte._apres["repo"].rascunho(PID)["looks"]) == 1, r2.get_json())
r = cli.post(P + "look-salvar", json={"nome": "Ruim", "luz": {"7": 255}}, headers=H)
conferir("canal solto é recusado: 400", r.status_code == 400, r.get_json())
r = cli.post(P + "look-salvar", json={"nome": "Sem luz"}, headers=H)
conferir("sem luz: 400", r.status_code == 400)
conferir("opções passam a listar a luz", [l["id"] for l in cli.get(P + "opcoes").get_json()["looks"]] == [proj["cues"][
    [c["id"] for c in proj["cues"]].index(C1)]["look"]])

print("\n== movimento")
r = cli.post(P + "movimento-escolher", json={"cue": C1, "movimento": "M99"}, headers=H)
conferir("movimento que não existe: 404", r.status_code == 404, r.get_json())
class MotorFalso:
    def catalogo(self):
        return [{"id": "calmo", "nome": "Calmo", "perigoso": False}, {"id": "estrobo", "nome": "Estrobo", "perigoso": True}]


motor_antes = ponte._contexto.get("movimento")
ponte._contexto["movimento"] = MotorFalso()
catalogo = [m for m in ponte._contexto["movimento"].catalogo() if not m.get("perigoso")]
if catalogo:
    r = cli.post(P + "movimento-escolher", json={"cue": C1, "modo_ponte": catalogo[0]["id"]}, headers=H)
    proj = ponte._apres["repo"].rascunho(PID)
    mid = r.get_json().get("movimento")
    conferir("modo da Ponte vira movimento SEM aprovação", r.status_code == 200 and proj["movimentos"][mid]["aprovado"] is False
             and proj["movimentos"][mid]["modo_ponte"] == catalogo[0]["id"], r.get_json())
    r = cli.post(P + "movimento-escolher", json={"cue": C1, "movimento": mid}, headers=H)
    conferir("escolher um movimento do projeto", r.status_code == 200)
perigoso = [m for m in MotorFalso().catalogo() if m.get("perigoso")]
if perigoso:
    r = cli.post(P + "movimento-escolher", json={"cue": C1, "modo_ponte": perigoso[0]["id"]}, headers=H)
    conferir("modo perigoso (estrobo) é recusado", r.status_code == 400, r.get_json())
ponte._contexto["movimento"] = motor_antes
if motor_antes is None:
    ponte._contexto.pop("movimento")
r = cli.post(P + "movimento-escolher", json={"cue": C1, "movimento": None}, headers=H)
conferir("tirar o movimento", r.status_code == 200 and ponte._apres["repo"].rascunho(PID)["cues"][
    [c["id"] for c in ponte._apres["repo"].rascunho(PID)["cues"]].index(C1)]["movimento"] is None)

print("\n== enviar áudio")
FALSO = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\x01\x02" * 64
SHA = hashlib.sha256(FALSO).hexdigest()


def enviar(token, nome, conteudo, **campos):
    dados = dict(campos, arquivo=(io.BytesIO(conteudo), nome))
    if token is None:
        return cli.post(P + "audio-enviar", data=dados, headers=H, content_type="multipart/form-data")
    return como(token, "post", P + "audio-enviar", data=dados, headers=H, content_type="multipart/form-data")


r = enviar(None, "Trilha de entrada.mp3", FALSO, rotulo="Trilha de entrada", duracao_s="12.5", req_id="a1")
corpo = r.get_json()
conferir("mp3 pequeno entra", r.status_code == 200 and corpo["asset"]["estado"] == "presente", corpo)
asset = corpo["asset"]
conferir("sha256 e duração registrados", asset["sha256"] == SHA and asset["duracao_s"] == 12.5, asset)
arquivo = ponte._apres["repo"].caminho_asset(PID, asset)
conferir("arquivo gravado em arquivos/", bool(arquivo) and open(arquivo, "rb").read() == FALSO and
         os.path.join(PID, "arquivos") in arquivo, arquivo)
conferir("asset está no rascunho", asset["id"] in ponte._apres["repo"].rascunho(PID)["assets"])
conferir("anotado no log", any(l.get("subsistema") == "audio" and l.get("acao") == "enviado" and l["depois"]["sha256"] == SHA
                               for l in ponte._apres_sessao(PID).log()))
conferir("serve o arquivo pela rota do tocador", cli.get(P + "arquivo/" + asset["id"]).data == FALSO)
r = enviar(None, "Trilha de entrada.mp3", FALSO, rotulo="Trilha de entrada", req_id="a1")
conferir("repetido (req_id) não duplica", r.get_json().get("repetido") and len(ponte._apres["repo"].rascunho(PID)["assets"]) == 1, r.get_json())
r = enviar(None, "Trilha de entrada.mp3", FALSO, rotulo="Trilha de entrada")
conferir("mesmo rótulo ganha outro id", r.status_code == 200 and r.get_json()["asset"]["id"] != asset["id"], r.get_json())
r = enviar(None, "virus.exe", FALSO)
conferir("extensão ruim: 400", r.status_code == 400, r.get_json())
r = enviar(None, "plano.pdf", FALSO)
conferir("pdf não é áudio: 400", r.status_code == 400)
r = enviar(None, "vazio.mp3", b"")
conferir("arquivo vazio: 400", r.status_code == 400, r.get_json())
r = cli.post(P + "audio-enviar", data={"rotulo": "x"}, headers=H, content_type="multipart/form-data")
conferir("sem arquivo: 400", r.status_code == 400)
r = cli.post(P + "audio-enviar", data={"arquivo": (io.BytesIO(FALSO), "a.mp3")}, content_type="multipart/form-data")
conferir("sem a marca do painel: 403", r.status_code == 403)
conferir("quem só acompanha: 403", enviar(aparelho("acompanhar", "Recepção 2"), "a.mp3", FALSO).status_code == 403)
conferir("aparelho sem parear: 403", como(None, "post", P + "audio-enviar", data={"arquivo": (io.BytesIO(FALSO), "a.mp3")},
                                          headers=H, content_type="multipart/form-data").status_code == 403)
pasta_audio = os.path.join(ponte._apres["repo"].pasta(PID), "arquivos", "audio")
conferir("nenhum envio pela metade fica na pasta", not [n for n in os.listdir(pasta_audio) if n.startswith(".envio")], os.listdir(pasta_audio))
r = cli.post(P + "editar", json={"op": "audio", "cue": C1, "acao": "start", "asset": asset["id"]}, headers=H)
conferir("a cena toca o áudio enviado", r.status_code == 200, r.get_json())
conferir("nome com caminho não sai da pasta", enviar(None, "../../fora.mp3", FALSO, rotulo="fora").status_code == 200
         and not os.path.exists(os.path.join(ponte._apres["repo"].pasta(PID), "fora.mp3")))
conferir("opções listam o áudio", asset["id"] in [a["id"] for a in cli.get(P + "opcoes").get_json()["audios"]])

print("\n== GO em Treino não toca equipamento")
luzes.chamadas.clear()
som_pedidos.clear()
r = cli.post(P + "abrir", json={"modo": "simulacao", "operador_id": OP}, headers=H)
conferir("abrir em Treino", r.status_code == 200, r.get_json())
proj = ponte._apres["repo"].rascunho(PID)
ids = [c["id"] for c in proj["cues"]]
r = cli.post(P + "go", json={"go_id": "g1", "alvo": C1, "operador_id": OP}, headers=H)
res = (r.get_json() or {}).get("resultados") or {}
conferir("GO responde com templo e mesa simulados", r.status_code == 200 and res.get("templo", {}).get("estado") == "simulado"
         and res.get("mesa", {}).get("estado") == "simulado", {k: v.get("estado") for k, v in res.items()} if res else r.get_json())
conferir("nada foi ligado nas luzes do templo", luzes.chamadas == [], luzes.chamadas)
conferir("nada foi mandado à mesa", not [p for p in som_pedidos if p[0] == "POST"], som_pedidos)
cli.post(P + "editar", json={"op": "campos", "cue": C3, "campos": {"transmissao": "iniciar_transmissao"}, "operador_id": OP}, headers=H)
r = cli.post(P + "go", json={"go_id": "g2", "alvo": C3, "operador_id": OP}, headers=H)
res = (r.get_json() or {}).get("resultados") or {}
conferir("transmissão em Treino só anota", r.status_code == 200 and res.get("transmissao", {}).get("estado") == "simulado", r.get_json())
r = cli.post(P + "editar", json={"op": "campos", "cue": C3, "campos": {"nome": "Meio 2"}, "operador_id": OP}, headers=H)
conferir("editar com a sessão aberta segue o rascunho", r.status_code == 200 and r.get_json().get("estado_sessao"), r.get_json())
r = cli.post(P + "editar", json={"op": "campos", "cue": C3, "campos": {"nome": "Intruso"}, "operador_id": "outro"}, headers=H)
conferir("editar de quem não assumiu a sessão: 423", r.status_code == 423, r.status_code)
r = cli.post(P + "cena-nova", json={"nome": "Depois", "operador_id": "outro"}, headers=H)
conferir("cena nova de quem não assumiu: 423", r.status_code == 423, r.status_code)
r = cli.post(P + "cena-nova", json={"nome": "Depois", "operador_id": OP}, headers=H)
conferir("cena nova com a sessão aberta", r.status_code == 200 and r.get_json().get("estado_sessao"), r.get_json())
# 19/12/2026: "ele nao deixa eu excluir essa cena"
r = cli.post(P + "editar", json={"op": "inserir", "cue": C3, "operador_id": OP}, headers=H)
parte = r.get_json()["foco"]
r = cli.post(P + "editar", json={"op": "excluir", "cue": C3, "operador_id": OP}, headers=H)
sess = ponte._apres_sessao(PID)
conferir("apagar a cena que foi a última do GO (fora do ao vivo)", r.status_code == 200
         and C3 not in [c["id"] for c in sess.projeto["cues"]] and sess.estado["atual"] is None
         and sess.projeto["cues"][sess.estado["proxima"]]["id"] == parte, (r.status_code, r.get_json().get("erro")))
_rasc = ponte._apres["repo"].rascunho(PID)
_rasc["cues"] = [c for c in _rasc["cues"] if c["id"] != parte]
ponte._apres["repo"].salvar_rascunho(PID, _rasc)        # o estado travado: fora do rascunho, ainda na sessao
r = cli.post(P + "editar", json={"op": "excluir", "cue": parte, "operador_id": OP}, headers=H)
conferir("cena que só a tela ainda mostrava: apagar sincroniza", r.status_code == 200
         and parte not in [c["id"] for c in ponte._apres_sessao(PID).projeto["cues"]], (r.status_code, r.get_json()))
cli.post(P + "encerrar", json={"operador_id": OP}, headers=H)

print("\n== adaptadores reais")
reais = ponte._AdaptadoresReais()
luzes.chamadas.clear()
r = reais.templo({"T1": True, "T2": False}, {})
conferir("templo: manda para as luzes", r["estado"] == "enviado" and luzes.chamadas == [{"T1": True, "T2": False}], r)
r = reais.templo({"T1": True, "T3": True}, {})
conferir("templo: luz sem resposta vira erro", r["estado"] == "erro" and "T3" in r["detalhe"], r)
conferir("templo: nada a mudar = manter", reais.templo({}, {})["estado"] == "ok")
ponte._contexto.pop("luzes_templo")
conferir("templo: sem o módulo = indisponível", reais.templo({"T1": True}, {})["estado"] == "indisponivel")
ponte._contexto["luzes_templo"] = luzes

chamadas = []
respostas = {"sompc": ("ok", "ação de mesa sompc: feita"), "micpastor": ("pulado", "não liberada"),
             "quebrada": ("erro", "ação de mesa quebrada: X32 recusou")}
executar_antes = ponte._som_executar_acao
ponte._som_executar_acao = lambda ident, autor: (chamadas.append((ident, autor)), respostas[ident])[1]
try:
    r = reais.mesa(["sompc"], {"autor": "Ana"})
    conferir("mesa: passa pelo caminho de guarda do estúdio", r["estado"] == "enviado" and chamadas == [("sompc", "Ana")], (r, chamadas))
    r = reais.mesa(["micpastor"], {})
    conferir("mesa: sem guarda liberada = bloqueado, com detalhe", r["estado"] == "bloqueado" and "não liberada" in r["detalhe"], r)
    r = reais.mesa(["sompc", "quebrada"], {})
    conferir("mesa: uma que falha = erro", r["estado"] == "erro" and r["itens"]["sompc"]["estado"] == "enviado", r)
    conferir("mesa: vazia = manter", reais.mesa([], {})["estado"] == "ok")
finally:
    ponte._som_executar_acao = executar_antes

# a guarda de verdade: acao fora de som.operador_acoes e recusada ("pulado") sem chegar ao estudio
som_pedidos.clear()
estado, detalhe = ponte._som_executar_acao("micpastor", "teste")
conferir("guarda de verdade: ação não liberada nem chega ao estúdio", estado == "pulado" and not som_pedidos, (estado, detalhe))


class ObsFalso:
    def __init__(self):
        self.pedidos = []
        self.rodando = set()

    def pedir(self, tipo, dados=None):
        self.pedidos.append(tipo)
        entrando = tipo.startswith("Start")
        chave = tipo[5:] if entrando else tipo[4:]
        if entrando == (chave in self.rodando):
            erro = RuntimeError("ja")
            erro.codigo = 500 if entrando else 501
            raise erro
        (self.rodando.add if entrando else self.rodando.discard)(chave)
        return {}


obs = ObsFalso()
antes = {k: getattr(ponte, k) for k in ("_pedir_estado_ja", "_conferir_canal")}
ponte._pedir_estado_ja = lambda: None
ponte._conferir_canal = lambda: {"estado": "desconhecido", "texto": "sem canal"}
ponte._contexto["obs"] = obs
try:
    r = reais.transmissao("iniciar_gravacao", {})
    conferir("transmissão: começa a gravação pelo OBS", r["estado"] == "enviado" and obs.pedidos == ["StartRecord"], r)
    r = reais.transmissao("iniciar_gravacao", {})
    conferir("transmissão: entrar duas vezes é 'já estava assim'", r["estado"] == "enviado" and "ja estava" in r["detalhe"], r)
    r = reais.transmissao("iniciar_transmissao", {})
    conferir("transmissão: StartStream", r["estado"] == "enviado" and "StartStream" in obs.pedidos, r)
    r = reais.transmissao("parar_transmissao", {})
    r = reais.transmissao("parar_transmissao", {})
    conferir("parar duas vezes também", r["estado"] == "enviado" and "ja estava" in r["detalhe"], r)
    conferir("ação desconhecida = erro", reais.transmissao("explodir", {})["estado"] == "erro")
    ponte._conferir_canal = lambda: {"estado": "outro", "texto": "a chave é de outro canal"}
    antes_n = len(obs.pedidos)
    r = reais.transmissao("iniciar_transmissao", {})
    conferir("canal errado do YouTube: bloqueado, nada enviado", r["estado"] == "bloqueado" and len(obs.pedidos) == antes_n, r)
    ponte._contexto.pop("obs")
    conferir("sem OBS = indisponível", reais.transmissao("iniciar_gravacao", {})["estado"] == "indisponivel")
finally:
    ponte._contexto.pop("obs", None)
    for k, v in antes.items():
        setattr(ponte, k, v)

print("\n== adaptador de Treino")
sim = ponte._apres_adaptadores("simulacao")
luzes.chamadas.clear()
conferir("simulado anota e não toca", sim.templo({"T1": True}, {})["estado"] == "simulado"
         and sim.mesa(["sompc"], {})["estado"] == "simulado" and sim.transmissao("iniciar_gravacao", {})["estado"] == "simulado"
         and luzes.chamadas == [])
conferir("em Treino/simulação o app nem escolhe o adaptador real", type(ponte._apres_adaptadores("ao_vivo")).__name__ != "_AdaptadoresReais")

print("\n== páginas")
conferir("a rota /apresentacao/montar existe", any(r.rule == "/apresentacao/montar" for r in ponte.app.url_map.iter_rules()))
arquivo_html = os.path.join(ponte.RAIZ, "apresentacao-montar.html")
if os.path.exists(arquivo_html):
    conferir("a tela de montar abre", cli.get("/apresentacao/montar").status_code == 200)
    conferir("e o js e o css dela", all(cli.get("/apresentacao-montar." + e).status_code == 200 for e in ("js", "css")
                                        if os.path.exists(os.path.join(ponte.RAIZ, "apresentacao-montar." + e))))
else:
    conferir("(a tela é da outra frente: HTML ainda não existe)", cli.get("/apresentacao/montar").status_code == 404)
r = cli.get("/apresentacao-montar.js")
conferir("o roteamento aceita a parte 'montar'", not (r.is_json and r.get_json().get("erro") == "não encontrado"), r.status_code)
r = cli.get("/apresentacao-qualquer.js")
conferir("outra parte continua recusada", r.status_code == 404 and r.is_json)
conferir("as páginas de antes continuam", all(cli.get(u).status_code == 200 for u in (
    "/apresentacao", "/apresentacao/tocador", "/apresentacao/tecnica", "/apresentacao-editar.js")))

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
