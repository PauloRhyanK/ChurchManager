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

print()
if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
