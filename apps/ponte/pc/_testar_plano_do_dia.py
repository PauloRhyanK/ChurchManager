"""Testes dos dados do Plano do dia. Sem OBS, sem Holyrics, sem luz:

    python _testar_plano_do_dia.py
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import plano_do_dia as pd   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


pasta = tempfile.mkdtemp()
caminho = os.path.join(pasta, "plano.json")

print("vagas")
ids = [v["id"] for v in pd.vagas_do_config({})]
esperados = ["video_pre_culto", "playlist_pre_culto", "luz_oracao", "luz_do_culto", "imagem_ofertorio",
             "slides_pregacao", "versiculos_pregacao", "playlist_pos_culto", "imagem_pos_culto"]
conferir("padrao tem os 9 ids", sorted(ids) == sorted(esperados), ids)
custom = pd.vagas_do_config({"plano": {"vagas": [{"id": "x", "tipo": "imagem", "momento": "m"}, {"rotulo": "sem id"}]}})
conferir("config custom descarta vaga sem id", [v["id"] for v in custom] == ["x"], custom)

print("vagas que as cues usam")
pre = {"passos": [{"luzes": "@luz_oracao"}, {"midia": {"vaga": "video_pre_culto", "loop": True}},
                  {"musica": {"vaga": "playlist_pre_culto", "acao": "tocar"}}, {"obs": {"requestType": "StartStream"}}]}
conferir("vagas_usadas le midia, musica e @luz", pd.vagas_usadas(pre) == {"luz_oracao", "video_pre_culto", "playlist_pre_culto"}, pd.vagas_usadas(pre))
conferir("vagas_usadas le midia em texto", pd.vagas_usadas({"passos": [{"midia": "imagem_ofertorio"}, {"luzes": "louvor"}]}) == {"imagem_ofertorio"})
conferir("vagas_usadas de cue sem passos ou None", pd.vagas_usadas({}) == set() and pd.vagas_usadas(None) == set())
VELHAS = {  # cues de um config.yaml de antes dos momentos automaticos: nenhum passo de vaga
    "pre_culto": {"passos": [{"obs": {"requestType": "SetCurrentPreviewScene"}}, {"holyrics": {"action": "SetF10"}}]},
    "abertura": {"passos": [{"luzes": "culto"}]},
    "ofertorio": {"passos": [{"obs": {"requestType": "SetCurrentPreviewScene"}}]},
    "pregacao": {"passos": []},
}
velhas = [v["id"] for v in pd.vagas_do_plano({}, VELHAS)]
conferir("config velho: so slides e versiculos", velhas == ["slides_pregacao", "versiculos_pregacao"], velhas)
import yaml   # noqa: E402
with open(os.path.join(AQUI, "config.exemplo.yaml"), encoding="utf-8") as arq:
    exemplo = yaml.safe_load(arq)
cues_exemplo = {c["id"]: c for c in exemplo["cues"]}
conferir("config de exemplo: as 9 vagas", len(pd.vagas_do_plano(exemplo, cues_exemplo)) == 9, [v["id"] for v in pd.vagas_do_plano(exemplo, cues_exemplo)])
declaradas = {"plano": {"vagas": [{"id": "x", "tipo": "imagem", "momento": "m"}]}}
conferir("vagas declaradas no config valem todas", [v["id"] for v in pd.vagas_do_plano(declaradas, {})] == ["x"])

print("plano novo")
dia = {"v": "2026-12-13"}
plano = pd.PlanoDoDia(caminho, pd.vagas_do_config({}), hoje=lambda: dia["v"])
r = plano.retrato()
conferir("vaga vazia e None", r["vagas"]["video_pre_culto"] is None)
p = plano.prontos(["pre_culto", "abertura"])
conferir("nada pronto", p["prontos"] == 0 and p["total"] == 2, p)
plano.definir_vaga("video_pre_culto", "video:Fundos/a.mp4")
plano.definir_vaga("playlist_pre_culto", "https://open.spotify.com/playlist/1")
plano.definir_vaga("luz_oracao", "Oracao")
conferir("pre_culto pronto", plano.prontos(["pre_culto"])["prontos"] == 1)
conferir("pregacao sem slides conta como pronto", plano.prontos(["pregacao"])["prontos"] == 1)
conferir("prontos so conta as vagas passadas", plano.prontos(["abertura"], pd.vagas_do_plano({}, VELHAS))["faltam"] == {})
conferir("faltam lista vagas obrigatorias", plano.prontos(["abertura"])["faltam"] == {"abertura": ["luz_do_culto"]})
conferir("vaga() le", plano.vaga("luz_oracao") == "Oracao")

print("hora, ordem, titulo, conferido")
try:
    plano.definir_hora("7:5")
    conferir("hora invalida levanta", False)
except ValueError:
    conferir("hora invalida levanta", True)
plano.definir_hora("19:00")
conferir("hora grava", plano.retrato()["hora"] == "19:00")
plano.definir_ordem("culto_domingo")
conferir("ordem grava", plano.retrato()["ordem"] == "culto_domingo")
plano.definir_titulo("a" * 150)
conferir("titulo corta em 100", len(plano.retrato()["titulo_youtube"]) == 100)
plano.marcar_conferido("luz_oracao", True)
conferir("conferido grava", plano.retrato()["conferidos"] == {"luz_oracao": True})
plano.marcar_conferido("microfones", True)
conferir("conferido aceita id que nao e vaga", plano.retrato()["conferidos"].get("microfones") is True)
try:
    plano.definir_vaga("nao_existe", "x")
    conferir("definir_vaga desconhecida levanta", False)
except ValueError:
    conferir("definir_vaga desconhecida levanta", True)
plano.definir_vaga("imagem_pos_culto", "imagem:a.png")
plano.definir_vaga("imagem_pos_culto", None)
conferir("definir_vaga None limpa", plano.vaga("imagem_pos_culto") is None)
conferir("titulo_sugerido", pd.titulo_sugerido("2026-12-14") == "Culto · 14/12/2026 · Igreja Paraíso")

print("persistencia")
plano.definir_vaga("slides_pregacao", "slides:x")
reaberto = pd.PlanoDoDia(caminho, pd.vagas_do_config({}), hoje=lambda: "2026-12-13")
r2 = reaberto.retrato()
conferir("reabrir no mesmo dia mantem", r2["vagas"]["slides_pregacao"] == "slides:x" and r2["hora"] == "19:00"
         and r2["ordem"] == "culto_domingo" and r2["conferidos"] == {"luz_oracao": True, "microfones": True})

print("virada de dia")
dia["v"] = "2026-12-14"
r3 = plano.retrato()
conferir("vaga semanal mantem", r3["vagas"]["video_pre_culto"] == "video:Fundos/a.mp4")
conferir("vaga do dia zera", r3["vagas"]["slides_pregacao"] is None)
conferir("hora zera", r3["hora"] == "")
conferir("ordem fica", r3["ordem"] == "culto_domingo")
conferir("conferidos zera", r3["conferidos"] == {})
conferir("titulo zera", r3["titulo_youtube"] == "")
conferir("dia novo", r3["dia"] == "2026-12-14")

print("arquivo corrompido")
with open(caminho, "w", encoding="utf-8") as arq:
    arq.write("{nao e json")
vazio = pd.PlanoDoDia(caminho, pd.vagas_do_config({}), hoje=lambda: "2026-12-14")
conferir("corrompido vira plano vazio", vazio.retrato()["vagas"]["video_pre_culto"] is None)

print("\n== servidor (Flask, equipamentos simulados)")
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_DADOS"] = tempfile.mkdtemp()
import app as ponte   # noqa: E402

PASTA = os.environ["PONTE_DADOS"]
ponte.CAMINHO_PONTEIRO = os.path.join(PASTA, "_ordem_atual.json")
ponte.CAMINHO_HORA_CULTO = os.path.join(PASTA, "_hora_do_culto.json")
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["youtube"] = {}
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
ponte._plano = pd.PlanoDoDia(os.path.join(PASTA, "_plano_do_dia.json"), pd.vagas_do_config(ponte._config))
cliente = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}


def agir(corpo, **kw):
    r = cliente.post("/api/operador/acao", json=corpo, headers=kw.pop("headers", H), **kw)
    return r.status_code, r.get_json()


r = cliente.get("/api/operador/plano")
corpo = r.get_json() or {}
conferir("plano responde 200 no proprio PC", r.status_code == 200, r.status_code)
conferir("plano traz as 9 vagas", len(corpo.get("vagas") or []) == 9, len(corpo.get("vagas") or []))
with ponte._tranca_ordem:
    da_ordem = [m for m in ponte._ordem["momentos"] if m != "plano_do_dia"]
conferir("prontos.total = momentos da ordem sem plano_do_dia",
         (corpo.get("prontos") or {}).get("total") == len(da_ordem), (corpo.get("prontos"), da_ordem))
conferir("momentos sem plano_do_dia", [m["id"] for m in corpo.get("momentos") or []] == da_ordem)
_cues = ponte._cues_por_id
ponte._cues_por_id = dict(_cues, **VELHAS)
try:
    velho = cliente.get("/api/operador/plano").get_json()
finally:
    ponte._cues_por_id = _cues
estados = {m["id"]: m["estado"] for m in velho["momentos"]}
conferir("config velho: pre_culto, abertura e ofertorio nao faltam",
         all(estados.get(m) != "falta" for m in ("pre_culto", "abertura", "ofertorio")), estados)
conferir("config velho: prontos sem falta deles", not set(velho["prontos"]["faltam"]) & {"pre_culto", "abertura", "ofertorio"}, velho["prontos"])
conferir("config velho: so as vagas que as cues usam", [v["id"] for v in velho["vagas"]] == [v["id"] for v in pd.vagas_do_plano({}, dict(_cues, **VELHAS))],
         [v["id"] for v in velho["vagas"]])
conferir("conferencia tem microfones manual",
         any(c["id"] == "microfones" and c["manual"] and c["estado"] == "manual" for c in corpo.get("conferencia") or []),
         corpo.get("conferencia"))
conferir("conferencia mede OBS, Holyrics, Luz, Som, Canal, Disco",
         {"obs", "holyrics", "luz", "som", "canal", "disco"} <= {c["id"] for c in corpo.get("conferencia") or []})
conferir("titulo sugerido", "Igreja Paraíso" in str(corpo.get("titulo_sugerido")), corpo.get("titulo_sugerido"))
conferir("musicas e lista", isinstance(corpo.get("musicas"), list))
fora = cliente.get("/api/operador/plano", environ_base={"REMOTE_ADDR": "192.168.0.77"})
conferir("plano de outro aparelho e recusado", fora.status_code == 403, fora.status_code)

c, j = agir({"tipo": "plano_vaga", "vaga": "playlist_pre_culto", "ref": "javascript:alert(1)"})
conferir("playlist javascript: recusada", c == 400, (c, j))
conferir("playlist recusada nao grava", ponte._plano.vaga("playlist_pre_culto") is None)
c, j = agir({"tipo": "plano_vaga", "vaga": "playlist_pre_culto", "ref": "https://open.spotify.com/playlist/abc123"})
conferir("playlist do spotify aceita", c == 200 and ponte._plano.vaga("playlist_pre_culto") == "https://open.spotify.com/playlist/abc123", (c, j))
c, j = agir({"tipo": "plano_vaga", "vaga": "video_pre_culto", "ref": "imagem:a.png"})
conferir("video com ref de imagem recusado", c == 400, (c, j))
c, j = agir({"tipo": "plano_vaga", "vaga": "video_pre_culto", "ref": "video:../fora.mp4"})
conferir("video fora da pasta recusado", c == 400, (c, j))
c, j = agir({"tipo": "plano_vaga", "vaga": "video_pre_culto", "ref": "video:Fundos/azul.mp4"})
conferir("video aceito", c == 200 and ponte._plano.vaga("video_pre_culto") == "video:Fundos/azul.mp4", (c, j))
c, j = agir({"tipo": "plano_vaga", "vaga": "nao_existe", "ref": "x"})
conferir("vaga desconhecida = 400", c == 400, (c, j))
cena = sorted(str(n) for n in (ponte._contexto.get("looks") or {}) if str(n) != "apagar")[0]
c, j = agir({"tipo": "plano_vaga", "vaga": "luz_oracao", "ref": cena})
conferir("luz conhecida aceita", c == 200 and ponte._plano.vaga("luz_oracao") == cena, (c, j))
c, j = agir({"tipo": "plano_vaga", "vaga": "luz_oracao", "ref": "cena_que_nao_existe"})
conferir("luz desconhecida recusada", c == 400, (c, j))
p1 = cliente.get("/api/operador/plano").get_json()["prontos"]
conferir("pre_culto pronto depois das 3 vagas", "pre_culto" not in p1["faltam"], p1)
c, j = agir({"tipo": "plano_vaga", "vaga": "video_pre_culto", "ref": ""})
conferir("ref vazia limpa a vaga", c == 200 and ponte._plano.vaga("video_pre_culto") is None, (c, j))

c, j = agir({"tipo": "plano_hora", "hora": "19:00"})
conferir("plano_hora 200", c == 200, (c, j))
conferir("plano_hora alimenta _hora_do_culto", ponte._hora_do_culto() == "19:00", ponte._hora_do_culto())
conferir("plano_hora grava no plano", ponte._plano.retrato()["hora"] == "19:00")
conferir("plano_hora invalida = 400", agir({"tipo": "plano_hora", "hora": "25:00"})[0] == 400)

c, j = agir({"tipo": "plano_titulo", "titulo": "Culto de domingo"})
conferir("plano_titulo grava", c == 200 and ponte._plano.retrato()["titulo_youtube"] == "Culto de domingo", (c, j))
c, j = agir({"tipo": "plano_titulo_aplicar", "titulo": "Culto de domingo"})
conferir("aplicar titulo sem YouTube = 409", c == 409, (c, j))
conferir("aplicar titulo sem YouTube: texto", (j or {}).get("erro") == "YouTube não autorizado neste PC: confira o título à mão", j)

c, j = agir({"tipo": "plano_conferido", "id": "microfones", "conferido": True})
conferir("microfones marcado", c == 200 and ponte._plano.retrato()["conferidos"].get("microfones") is True, (c, j))
mic = next(x for x in cliente.get("/api/operador/plano").get_json()["conferencia"] if x["id"] == "microfones")
conferir("microfones vira ok", mic["estado"] == "ok", mic)
conferir("conferido de id estranho = 400", agir({"tipo": "plano_conferido", "id": "qualquer", "conferido": True})[0] == 400)

outra = next(o for o in ponte._ordens_por_id if o != ponte._ordem["id"])
c, j = agir({"tipo": "plano_ordem", "ordem": outra})
conferir("plano_ordem troca a ordem", c == 200 and ponte._ordem["id"] == outra and ponte._plano.retrato()["ordem"] == outra, (c, j))
conferir("plano_ordem desconhecida = 400", agir({"tipo": "plano_ordem", "ordem": "nao_existe"})[0] == 400)

print("ordem: so antes de o culto andar")
inicial = ponte._ordem["id"]
with ponte._tranca_ordem:
    ponte._ordem["atual"] = ponte._ordem["momentos"].index("plano_do_dia")
c, j = agir({"tipo": "plano_ordem", "ordem": "domingo_manha" if inicial != "domingo_manha" else "quinta"})
with ponte._tranca_ordem:
    atual_id = ponte._retrato_da_ordem()["atual_id"]
conferir("no Plano do dia a ordem troca", c == 200 and ponte._ordem["id"] != inicial, (c, j))
conferir("ponteiro volta ao plano_do_dia na ordem nova", atual_id == "plano_do_dia", atual_id)
with ponte._tranca_ordem:
    ponte._ordem["atual"] = ponte._ordem["momentos"].index("pre_culto")
    antes = ponte._ordem["id"]
c, j = agir({"tipo": "plano_ordem", "ordem": inicial})
conferir("ponteiro depois do Plano = 409", c == 409 and j.get("erro") == "o culto já começou: troque a ordem antes do pré-culto", (c, j))
conferir("409 nao troca a ordem", ponte._ordem["id"] == antes and ponte._retrato_da_ordem()["atual_id"] == "pre_culto")
with ponte._tranca_ordem:
    ponte._ordem["atual"] = None
ponte._estado_do_culto.ir("culto")
c, j = agir({"tipo": "plano_ordem", "ordem": inicial})
conferir("culto em andamento = 409", c == 409, (c, j))
ponte._estado_do_culto.ir("preparacao")

print("hora do painel, tamanho das vagas, aplicar com falha")
c, j = agir({"tipo": "hora_culto", "hora": "7:30"})
conferir("hora_culto tambem grava no plano", c == 200 and ponte._plano.retrato()["hora"] == "07:30", (c, ponte._plano.retrato()["hora"]))
conferir("plano mostra a hora do culto", cliente.get("/api/operador/plano").get_json()["hora_do_culto"] == "07:30")
looks = ponte._contexto.get("looks")
ponte._contexto["looks"] = {}
c, j = agir({"tipo": "plano_vaga", "vaga": "luz_oracao", "ref": "x" * 201})
conferir("luz sem looks tambem tem limite", c == 400 and ponte._plano.vaga("luz_oracao") != "x" * 201, (c, j))
ponte._contexto["looks"] = looks
conferir("versiculos longos = 400", agir({"tipo": "plano_vaga", "vaga": "versiculos_pregacao", "ref": "y" * 201})[0] == 400)


class _Autorizado:
    def autorizado(self):
        return True


ponte._contexto["youtube"] = {"igreja": {"cliente": _Autorizado()}}
original = ponte._configurar_live
ponte._configurar_live = lambda t: {"ok": False, "titulo": "Live configurada sem imagem", "detalhe": "não há imagem padrão"}
c, j = agir({"tipo": "plano_titulo_aplicar", "titulo": "Culto"})
conferir("aplicar com falha volta como erro", c == 502 and "sem imagem" in (j or {}).get("erro", ""), (c, j))
ponte._configurar_live = lambda t: {"ok": True, "titulo": "Live configurada", "detalhe": "ok"}
c, j = agir({"tipo": "plano_titulo_aplicar", "titulo": "Culto"})
conferir("aplicar com sucesso = 200", c == 200 and j.get("ok"), (c, j))
ponte._configurar_live = original
ponte._contexto["youtube"] = {}

print()
if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
