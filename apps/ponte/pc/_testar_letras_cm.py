"""Letras e slides com o ChurchManager como fonte do padrao de slide:

    python _testar_letras_cm.py

Sem rede: o ChurchManager e simulado (mesmo formato das rotas
/public/tenants/<slug>/worship/songs). Confere a conversao mapa <-> partes,
o padrao aplicado nas rotas /api/conteudo, a queda para o padrao local sem
rede, a busca/abrir/criar/atualizar e o 409 de musica com tempos.
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()

from ponte import letras_cm, lista_do_culto, musicas, simulados   # noqa: E402

FALHAS = []
ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


class CMSimulado:
    """Imita as rotas de letra: quebra cada parte em slides de 3 linhas."""

    def __init__(self):
        self.pedidos = []
        self.fora = False
        self.tem_tempos = True
        self.formato = {"maxChars": 28, "maxLines": 3}

    def _partes(self, partes):
        saida = []
        for p in partes:
            letra = [l for l in p["lines"] if l.strip()]
            linhas = []
            for i, l in enumerate(letra):
                if i and i % self.formato["maxLines"] == 0:
                    linhas.append("")
                linhas.append(l)
            item = {"kind": p["kind"], "name": p.get("name") or {"CHORUS": "Refrão", "VERSE": "Verso"}.get(p["kind"], p["kind"]),
                    "lines": linhas}
            saida.append(item)
        return saida

    def _musica(self, corpo):
        return {"id": ID, "title": corpo.get("title", "Luz"), "artist": corpo.get("artist"), "musicalKey": None,
                "holyricsId": corpo.get("holyricsId"), "status": "NEEDS_TIMING", "hasTimes": False,
                "format": self.formato, "parts": self._partes(corpo.get("parts") or [])}

    def __call__(self, metodo, endereco, corpo=None, params=None):
        self.pedidos.append((metodo, endereco, corpo, params))
        if self.fora:
            raise ConnectionError("sem rede")
        caminho = endereco.split("/worship/songs", 1)[1]
        if metodo == "POST" and caminho == "/preview":
            return 200, {"format": self.formato, "parts": self._partes(corpo["parts"]), "slides": [], "holyricsText": ""}
        if metodo == "GET" and caminho == "":
            return 200, {"items": [{"id": ID, "title": "Luz", "status": "READY"}]}
        if metodo == "GET" and caminho == "/" + ID:
            return 200, dict(self._musica({"title": "Luz", "parts": [
                {"kind": "VERSE", "lines": ["a", "b"]}, {"kind": "CHORUS", "lines": ["c"]},
                {"kind": "VERSE", "lines": ["d"]}, {"kind": "CHORUS", "lines": ["c"]},
                {"kind": "ENDING", "name": "Tag", "lines": ["e"]}]}), hasTimes=True, status="READY")
        if metodo == "GET":
            return 404, {"message": "Música não encontrada"}
        if metodo == "POST" and caminho == "":
            return 201, self._musica(corpo)
        if metodo == "PUT":
            if self.tem_tempos and not corpo.get("confirmed"):
                return 409, {"message": "Esta música já tem os tempos marcados no ChurchManager"}
            return 200, self._musica(corpo)
        return 404, {}


MAPA_TXT = """Verso 1
Antes do sol nascer
Eu já te buscava
Na madrugada fria
Teu amor me alcançou

Refrão
És a luz da manhã
És o meu cantar

Verso 2
Em cada passo meu

Refrão

Tag
Aleluia"""

print("\n== conversao")
mapa = musicas.ler_mapa(MAPA_TXT, "Luz da Manhã")
ordem = mapa["ordem"]
partes = letras_cm.partes_na_ordem(mapa)
conferir("partes na ordem cantada (com repeticoes)", [p["kind"] for p in partes][:4] == ["VERSE", "CHORUS", "VERSE", "CHORUS"], partes)
conferir("nome padrao nao vai; Tag vai como nome", "name" not in partes[0] and partes[-1].get("name") == "Tag", partes[-1])
unicas = letras_cm.partes_unicas(mapa)
conferir("partes unicas so as com letra", len(unicas) == len([p for p in mapa["partes"] if any(l.strip() for l in p["linhas"])]))
volta = letras_cm.mapa_da_musica({"title": "Luz", "parts": [
    {"kind": "VERSE", "name": "Verso 1", "lines": ["a"]}, {"kind": "CHORUS", "name": "Refrão", "lines": ["c"]},
    {"kind": "VERSE", "name": "Verso 2", "lines": ["d"]}, {"kind": "CHORUS", "name": "Refrão", "lines": ["c"]},
    {"kind": "ENDING", "name": "Tag", "lines": ["e"]}]})
conferir("musica do CM vira mapa com refrao repetido", volta["ordem"] == ["v1", "r", "v2", "r", "t"], volta["ordem"])
conferir("Tag volta como tag", volta["partes"][-1]["tipo"] == "tag")
conferir("mapa vindo do CM e valido", not musicas.validar_mapa(volta), musicas.validar_mapa(volta))

print("\n== slides com recado")
s = musicas.slides_da_parte({"linhas": ["//Vocal: só voz", "um", "dois", "três"]}, 3, 200)
conferir("recado nao conta como linha do telao", s == [["//Vocal: só voz", "um", "dois", "três"]], s)
s = musicas.slides_da_parte({"linhas": ["um", "dois", "três", "quatro"]}, 2, 40)
conferir("sem recado, igual a antes", s == [["um", "dois"], ["três", "quatro"]], s)

print("\n== padrao do ChurchManager")
cm_sim = CMSimulado()
cm = letras_cm.LetrasChurchManager("https://api.exemplo", "igreja", "ponte_abc", enviar=cm_sim)
novo, formato = cm.padronizar(mapa)
verso = next(p for p in novo["partes"] if p["id"] == "v1")
conferir("linhas da parte no padrao da igreja (linha em branco entre slides)", verso["linhas"][3] == "", verso["linhas"])
conferir("estrutura e ordem do mapa mantidas", novo["ordem"] == ordem and [p["id"] for p in novo["partes"]] == [p["id"] for p in mapa["partes"]])
conf = letras_cm.conf_do_padrao(formato)
slides = musicas.montar_slides(novo, conf["linhas_por_slide"], conf["caracteres_por_linha"])
conferir("slides da Ponte = slides do CM (3 linhas)", [len(x["linhas"]) for x in slides][:2] == [3, 1], slides[:2])
conferir("a chave vai no header, nunca na URL", all("ponte_abc" not in p[1] for p in cm_sim.pedidos))
cm_sim.fora = True
try:
    cm.padronizar(mapa)
    conferir("sem rede da erro", False)
except letras_cm.ErroCM as erro:
    conferir("sem rede da erro, sem vazar a chave", "ponte_abc" not in str(erro), erro)
cm_sim.fora = False
try:
    cm.abrir("../x")
    conferir("id torto recusado", False)
except ValueError:
    conferir("id torto recusado antes de ir a rede", True)

print("\n== rotas")
import app as ponte   # noqa: E402
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = simulados.ObsSimulado()
holy = simulados.HolyricsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = holy
ponte._lista_do_culto = lista_do_culto.ListaDoCulto(os.path.join(tempfile.mkdtemp(), "_l.json"))
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}

ponte._pecas.pop("letras_cm", None)
r = cli.post("/api/conteudo/mapa", json={"texto": MAPA_TXT, "titulo": "Luz da Manhã"}, headers=H).get_json()
conferir("sem ChurchManager: padrao local", r["padrao"]["origem"] == "local" and "aviso" not in r["padrao"], r["padrao"])
conferir("sem ChurchManager: rotas de letra dizem desligado",
         cli.get("/api/conteudo/churchmanager/letras", headers=H).get_json().get("ligado") is False)

ponte._pecas["letras_cm"] = cm
r = cli.post("/api/conteudo/mapa", json={"texto": MAPA_TXT, "titulo": "Luz da Manhã"}, headers=H).get_json()
conferir("com ChurchManager: padrao da igreja", r["padrao"] == {"origem": "churchmanager", "linhas": 3, "caracteres": 28}, r["padrao"])
conferir("slides da rota no padrao da igreja", [len(x["linhas"]) for x in r["slides"]][:2] == [3, 1], r["slides"][:2])
r2 = cli.post("/api/conteudo/mapa", json={"mapa": r["mapa"]}, headers=H).get_json()
conferir("mapa revisado de novo nao muda os slides", r2["slides"] == r["slides"])
cm_sim.fora = True
r3 = cli.post("/api/conteudo/mapa", json={"texto": MAPA_TXT, "titulo": "Luz da Manhã"}, headers=H).get_json()
conferir("sem rede: cai no padrao local com aviso", r3["padrao"]["origem"] == "local" and "aviso" in r3["padrao"], r3["padrao"])
cm_sim.fora = False
s = cli.post("/api/conteudo/salvar", json={"mapa": r["mapa"], "modo": "nova", "confirmado": True}, headers=H).get_json()
conferir("salvar no Holyrics usa o padrao da igreja", s.get("texto", "").split("\n\n")[0].count("\n") == 3, s.get("texto", "")[:120])

b = cli.get("/api/conteudo/churchmanager/letras?q=luz", headers=H).get_json()
conferir("busca no ChurchManager", b.get("ligado") and b["musicas"][0]["id"] == ID, b)
a = cli.get("/api/conteudo/churchmanager/letras/" + ID, headers=H).get_json()
conferir("abrir letra do ChurchManager vira mapa", a["mapa"]["ordem"] == ["v1", "r", "v2", "r", "t"] and a["churchmanager"]["tem_tempos"], a.get("mapa"))
conferir("abrir id inexistente da 404 ou 400", cli.get("/api/conteudo/churchmanager/letras/xyz", headers=H).status_code == 400)

g = cli.post("/api/conteudo/churchmanager/letras", json={"mapa": r["mapa"], "holyrics_id": "101"}, headers=H)
conferir("criar no ChurchManager", g.status_code == 200 and g.get_json()["id"] == ID, g.get_json())
enviado = cm_sim.pedidos[-1][2]
conferir("criar manda a ordem cantada e o vinculo com o Holyrics", enviado["holyricsId"] == "101"
         and [p["kind"] for p in enviado["parts"]][:4] == ["VERSE", "CHORUS", "VERSE", "CHORUS"], enviado)
u = cli.post("/api/conteudo/churchmanager/letras", json={"mapa": r["mapa"], "id": ID}, headers=H)
conferir("trocar letra com tempos pede confirmacao", u.status_code == 409 and u.get_json().get("confirmar"), u.get_json())
u = cli.post("/api/conteudo/churchmanager/letras", json={"mapa": r["mapa"], "id": ID, "confirmado": True}, headers=H)
conferir("trocar letra confirmada", u.status_code == 200 and cm_sim.pedidos[-1][2].get("confirmed") is True, u.get_json())
conferir("mapa sem titulo nao vai", cli.post("/api/conteudo/churchmanager/letras", json={"mapa": dict(r["mapa"], titulo="")}, headers=H).status_code == 400)
conferir("de outro aparelho, recusado", cli.post("/api/conteudo/churchmanager/letras", json={"mapa": r["mapa"]},
                                                 environ_base={"REMOTE_ADDR": "10.0.0.9"}).status_code == 403)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
