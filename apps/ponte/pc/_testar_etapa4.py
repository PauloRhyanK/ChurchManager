"""Testes da etapa 4 do redesenho (sem equipamento):

    python _testar_etapa4.py

QR codes, videos e biblioteca de midia, importacao do culto do ChurchManager
(culto escolhido, versao congelada durante o culto), e o que vier depois.
"""

import io
import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()

from ponte import lista_do_culto, midia, qr, repertorio, simulados   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("\n== QR")
m = qr.matriz("http://192.168.0.10:8700/pregador/abc")
conferir("matriz quadrada de versao valida", len(m) in [v * 4 + 17 for v in range(1, 11)] and all(len(l) == len(m) for l in m))
conferir("padroes de localizacao nos cantos", m[0][0] and m[0][6] and m[6][0] and not m[1][1] and m[2][2])
conferir("svg", qr.svg("x").startswith("<svg") and "path" in qr.svg("x"))
try:
    qr.matriz("x" * 400)
    conferir("texto longo demais recusado", False)
except qr.ErroQR:
    conferir("texto longo demais recusado", True)
try:
    import qrcode   # so no ambiente de teste
    ref = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, mask_pattern=3, border=0)
    ref.add_data(b"http://192.168.0.10:8700/musico/xyz", optimize=0)
    ref.make(fit=True)
    conferir("igual a biblioteca qrcode (referencia)", [[bool(b) for b in l] for l in ref.get_matrix()] == qr.matriz("http://192.168.0.10:8700/musico/xyz", mascara=3))
except ImportError:
    print("  (biblioteca qrcode ausente: comparacao com a referencia pulada)")

print("\n== videos e biblioteca")
raiz = tempfile.mkdtemp()
imagens = os.path.join(raiz, "files", "media", "image")
videos = os.path.join(raiz, "files", "media", "video")
os.makedirs(imagens)
os.makedirs(videos)
mp4 = b"\x00\x00\x00\x18ftypmp42" + b"0" * 100
conferir("reconhece mp4 pelo conteudo", midia.tipo_do_video(mp4, "x.bin") == ".mp4")
conferir("nao confunde imagem com video", midia.tipo_do_video(b"\x89PNG\r\n\x1a\n", "x.mp4") is None)
conferir("pasta de videos ao lado da de imagens", midia.pasta_de_videos(imagens) == videos)
nome_v = midia.importar_video(mp4, "Abertura culto.MP4", videos, hoje="2026-11-29")
conferir("video importado com nome seguro", nome_v == "Ponte/2026-11-29/Abertura-culto.mp4", nome_v)
midia.importar_imagem(b"\x89PNG\r\n\x1a\n" + b"0" * 10, "aviso.png", imagens, hoje="2026-11-29")
os.makedirs(os.path.join(imagens, "Ponte", "2026-11-29", "slides"))
open(os.path.join(imagens, "Ponte", "2026-11-29", "slides", "001.png"), "wb").close()
b = midia.biblioteca(imagens)
tipos = sorted(i["tipo"] for i in b)
conferir("biblioteca lista imagem, apresentacao e video", tipos == ["apresentacao", "imagem", "video"], tipos)
L = lista_do_culto.ListaDoCulto(os.path.join(tempfile.mkdtemp(), "_l.json"))
conferir("video entra na lista", L.adicionar({"tipo": "video", "ref": nome_v})["tipo"] == "video")

print("\n== rotas")
import app as ponte   # noqa: E402
from ponte import projecao   # noqa: E402
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = simulados.ObsSimulado()
holy = simulados.HolyricsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = holy
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
ponte._lista_do_culto = lista_do_culto.ListaDoCulto(os.path.join(tempfile.mkdtemp(), "_l.json"))
ponte._pecas["pasta_imagens"] = lambda: imagens
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}

conferir("QR sem link ativo da 404", cli.get("/api/qr?quem=pregador").status_code == 404)
r = cli.get("/api/qr?quem=parear")
conferir("QR da pagina de parear", r.status_code == 200 and r.mimetype == "image/svg+xml")
conferir("QR nao gera texto qualquer", cli.get("/api/qr?quem=http://malicioso").status_code == 404)
conferir("QR de fora sem parear e recusado", cli.get("/api/qr?quem=parear", environ_base={"REMOTE_ADDR": "10.1.1.1"}).status_code == 403)
up = cli.post("/api/conteudo/midia", data={"arquivo": (io.BytesIO(mp4), "aviso.mp4")}, headers=H,
              content_type="multipart/form-data").get_json()
conferir("video pela rota vai para a lista", up.get("ok") and up["item"]["tipo"] == "video", up)
uid = up["item"]["uid"]
cod = cli.post("/api/operador/acao", json={"tipo": "lista_projetar", "uid": uid}, headers=H).status_code
conferir("projetar video usa PlayVideo", cod == 200 and holy.historico[-1][0] == "PlayVideo", holy.historico[-1])
conferir("biblioteca pela rota", len(cli.get("/api/conteudo/biblioteca").get_json()["itens"]) >= 3)

conferir("sem ChurchManager configurado: diz isso", cli.get("/api/conteudo/churchmanager").get_json()["ligado"] is False)
pedidos = []
CULTO = {"version": "v1", "service": {"id": "c-hoje", "date": "2099-01-01", "startTime": "19:30", "name": "Culto"},
         "sermon": None,
         "songs": [{"id": "s1", "title": "Aleluia", "holyricsId": "101", "parts": [], "slides": []},
                   {"id": "s2", "title": "Sem letra", "parts": [], "slides": []}],
         "roteiro": [{"ordem": 1, "tipo": "musica", "id": "i2", "nome": "Sem letra", "musica": {"id": "s2", "titulo": "Sem letra"}},
                     {"ordem": 2, "tipo": "musica", "id": "i1", "nome": "Aleluia", "musica": {"id": "s1", "titulo": "Aleluia"}}]}
OUTRO = dict(CULTO, version="v2", service=dict(CULTO["service"], id="c-segundo", name="Segundo culto"))


def buscar():
    pedidos.append(fonte.fixo)
    return OUTRO if fonte.fixo == "c-segundo" else CULTO


fonte = repertorio.FonteCultos("https://api.x", "igreja", "k", os.path.join(tempfile.mkdtemp(), "c.json"),
                               lambda: {}, lambda titulo: None, buscar=buscar)
fonte.atualizar()
ponte._pecas["repertorio"] = fonte
e = cli.get("/api/conteudo/churchmanager").get_json()
conferir("estado do ChurchManager", e["ligado"] and e["culto"]["id"] == "c-hoje" and e["musicas"] == 2, e)
r = cli.post("/api/conteudo/churchmanager", json={"acao": "importar"}, headers=H).get_json()
conferir("importa so as com letra no Holyrics, e diz as que faltam", r.get("importadas") == 1 and r.get("faltam") == ["Sem letra"], r)
r = cli.post("/api/conteudo/churchmanager", json={"acao": "importar", "modo": "substituir"}, headers=H)
conferir("substituir lista com itens pede confirmacao", r.status_code == 409 and r.get_json().get("confirmar"))
r = cli.post("/api/conteudo/churchmanager", json={"acao": "escolher", "id": "c-segundo"}, headers=H).get_json()
conferir("escolher outro culto pelo id", r.get("ok") and r["culto"]["id"] == "c-segundo" and r["fixo"] == "c-segundo", r)
conferir("id torto recusado", cli.post("/api/conteudo/churchmanager", json={"acao": "escolher", "id": "../x"}, headers=H).status_code == 400)
ponte._estado_do_culto.ir("culto")
r = cli.post("/api/conteudo/churchmanager", json={"acao": "proximo"}, headers=H)
conferir("trocar de culto durante o culto pede confirmacao", r.status_code == 409)
ponte._estado_do_culto.ir("preparacao")
r = cli.post("/api/conteudo/churchmanager", json={"acao": "proximo"}, headers=H).get_json()
conferir("voltar ao proximo", r["fixo"] is None and r["culto"]["id"] == "c-hoje")

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
