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

r = cli.get("/api/conteudo/churchmanager/cultos").get_json()
conferir("lista de cultos sem rede: diz por que e deixa digitar o id", r["cultos"] == [] and r.get("erro"))
import requests as _rq   # noqa: E402
class _Resp:
    def __init__(self, codigo, corpo):
        self.status_code, self._c = codigo, corpo
    def json(self):
        return self._c
_orig_get = _rq.get
f2 = repertorio.FonteCultos("https://api.x", "igreja", "ponte_k", os.path.join(tempfile.mkdtemp(), "c2.json"), lambda: {})
_rq.get = lambda url, params=None, headers=None, timeout=None: _Resp(200, {"services": [{"id": "u1", "date": "2099-01-01", "startTime": "09:00", "name": "Manhã"}]}) \
    if url.endswith("/worship/services") and headers.get("x-ponte-key") == "ponte_k" else _Resp(500, {})
conferir("lista os cultos do ChurchManager", f2.listar(7)[0]["id"] == "u1")
_rq.get = lambda *a, **k: _Resp(404, {})
try:
    f2.listar()
    conferir("API antiga sem a rota: pede o id", False)
except RuntimeError as erro:
    conferir("API antiga sem a rota: pede o id", "id" in str(erro))
_rq.get = _orig_get

print("\n== musicas preparadas e o caminho oficial ate o Holyrics")
from ponte import musicas, preparadas   # noqa: E402
conferir("cifra no meio da linha sai", musicas.ler_mapa("Tit\n\nVerso 1\n[G]Te amo [D/F#]Deus")["partes"][0]["linhas"] == ["Te amo Deus"])
mapa = musicas.ler_mapa("Nova Canção - Banda X\n\nVerso 1\nLinha um da canção\nLinha dois\n\nRefrão\nGlória ao Rei dos reis\nAleluia\n\nRefrão")
r = cli.post("/api/conteudo/salvar", json={"mapa": mapa, "modo": "guardar"}, headers=H).get_json()
conferir("guardar para depois", r.get("ok") and r.get("preparada"), r)
busca = cli.get("/holyrics/busca?q=nova").get_json()
conferir("pesquisa web acha a preparada", busca and busca[0]["title"] == "Nova Canção" and busca[0]["artist_or_author"] == "Banda X", busca)
musica = cli.get("/holyrics/musica/" + busca[0]["id"]).get_json()
conferir("pesquisa web entrega a letra com as partes", "##(Refrão)" in musica["lyrics"] and musica["title"] == "Nova Canção", musica)
conferir("pesquisa web de fora e recusada", cli.get("/holyrics/busca?q=x", environ_base={"REMOTE_ADDR": "10.0.0.2"}).status_code == 403)
js = cli.get("/holyrics/script.js").get_data(as_text=True)
conferir("script com as quatro funcoes do contrato e o endereco local",
         all(f in js for f in ("createUrlToSearch", "parseSearchResponseToList", "createUrlToGetById", "parseGetResponseToSong"))
         and "http://127.0.0.1:" in js)
exp = json.loads(cli.get("/api/conteudo/exportar-holyrics").get_data(as_text=True))
conferir("arquivo de importacao no formato do Holyrics", exp and exp[0]["title"] == "Nova Canção"
         and exp[0]["lyrics"]["paragraphs"][0]["text"] and "streaming" in exp[0], exp[0]["lyrics"]["paragraphs"][:1])
r = cli.post("/api/conteudo/preparadas/editor", json={"id": busca[0]["id"]}, headers=H).get_json()
conferir("abrir a preparada no editor do Holyrics", r.get("ok") and holy.editor_aberto["title"] == "Nova Canção")
cli.post("/api/conteudo/preparadas", json={"id": busca[0]["id"], "estado": "importada"}, headers=H)
conferir("marcada como importada sai da pesquisa", cli.get("/holyrics/busca?q=nova").get_json() == [])
r = cli.post("/api/conteudo/salvar", json={"mapa": mapa, "modo": "nova", "confirmado": True}, headers=H).get_json()
conferir("salvar sem Plan tambem deixa nas preparadas", r.get("editor") and any(i["estado"] == "aguardando" for i in cli.get("/api/conteudo/preparadas").get_json()["itens"]))

ponte._lista_do_culto.adicionar({"tipo": "musica", "ref": "105", "titulo": "B"}, posicao=0)
holy.playlist = ["999", "105"]
r = cli.post("/api/conteudo/sincronizar-holyrics", json={}, headers=H)
conferir("organizar a lista do Holyrics pede confirmacao", r.status_code == 409 and r.get_json().get("confirmar"))
r = cli.post("/api/conteudo/sincronizar-holyrics", json={"confirmado": True}, headers=H).get_json()
esperado = [i["ref"] for i in ponte._lista_do_culto.retrato()["itens"] if i["tipo"] == "musica"]
conferir("lista do Holyrics na ordem da lista do culto", holy.playlist == esperado and r.get("ok"), (holy.playlist, esperado))
an = cli.post("/api/conteudo/mapa", json={"texto": "Outra\n\nRefrão\nBondade de Deus"}, headers=H).get_json()
conferir("duplicidade pela letra (SearchSong)", any(p["motivo"] == "trecho da letra igual" for p in an["parecidas"]), an["parecidas"])

print("\n== acoes de cada momento pela tela")
from ponte import ajustes   # noqa: E402
limpos, erros = ajustes.Ajustes(tempfile.mkdtemp()).validar({"operador.acoes_dos_momentos": {
    "louvor": [{"tipo": "camera", "cena": "2. Louvor", "destino": "ar"}, {"tipo": "luz", "cena": "louvor"},
               {"tipo": "telao", "estado": "visivel"}]}})
conferir("acoes validas passam", not erros, erros)
_, erros = ajustes.Ajustes(tempfile.mkdtemp()).validar({"operador.acoes_dos_momentos": {"x": [{"tipo": "transmitir"}]}})
conferir("transmitir nao entra por aqui", "operador.acoes_dos_momentos" in erros)
_, erros = ajustes.Ajustes(tempfile.mkdtemp()).validar({"operador.acoes_dos_momentos": {"x": [{"tipo": "luz", "cena": "estrobo"}]}})
conferir("estrobo nao entra por aqui", "operador.acoes_dos_momentos" in erros)
base = {"cues": [{"id": "louvor", "nome": "Louvor", "passos": [{"luzes": "abertura"}]}, {"id": "abertura", "passos": []}]}
ef = ajustes.aplicar(base, limpos)
conferir("passos do momento trocados", ef["cues"][0]["passos"][0]["obs"]["requestType"] == "SetCurrentProgramScene"
         and ef["cues"][0]["passos"][1] == {"luzes": "louvor"} and ef["cues"][1]["passos"] == [])
conferir("o config original nao muda", base["cues"][0]["passos"] == [{"luzes": "abertura"}])
antes = len(holy.historico)
r = cli.post("/api/configuracoes", json={"mudancas": {"operador.acoes_dos_momentos": {
    "pregacao": [{"tipo": "telao", "estado": "preto"}]}}}, headers=H)
conferir("salvar acoes pela tela", r.status_code == 200, r.get_json())
conferir("salvar nao aciona nada", all(not a.startswith(("Set", "Show", "Close")) for a, _ in holy.historico[antes:]))
conferir("motor de cues passa a usar as da tela", ponte._cues_por_id["pregacao"]["passos"] == [{"holyrics": {"action": "SetF10", "payload": {"enable": True}}}])
r = cli.post("/api/operador/acao", json={"tipo": "momento_aplicar", "momento": "pregacao"}, headers=H).get_json()
conferir("aplicar o momento usa as acoes novas", holy.historico[-1] == ("SetF10", {"enable": True}), r)

print("\n== correcoes da revisao")
conferir("QR com tamanho torto nao derruba", cli.get("/api/qr?quem=parear&tamanho=abc").status_code == 200)
r = cli.post("/api/painel/remoto", json={"aceita": True}, environ_base={"REMOTE_ADDR": "192.168.0.77"})
conferir("rota antiga do controle pela web: so o PC local", r.status_code == 403)
r = cli.post("/api/painel/remoto", json={"aceita": True}).get_json()
conferir("rota antiga liga com prazo", r["aceita"] and r["ate"])
cli.post("/api/painel/remoto", json={"aceita": False})
fx = os.path.join(tempfile.mkdtemp(), "c.json")
def _b():
    return CULTO
f3 = repertorio.FonteCultos("https://api.x", "igreja", "k", fx, lambda: {}, buscar=_b)
f3.escolher("c-hoje")
conferir("culto escolhido sobrevive ao reinicio", repertorio.FonteCultos("https://api.x", "igreja", "k", fx, lambda: {}, buscar=_b).fixo == "c-hoje")
f3.escolher(None)
conferir("voltar ao proximo esquece a escolha", repertorio.FonteCultos("https://api.x", "igreja", "k", fx, lambda: {}, buscar=_b).fixo is None)

print("\n== controle pela web, encerramento, treino")
ponte._chegada = ponte._montar_chegada()
import time as _t   # noqa: E402
r = cli.post("/api/operador/acao", json={"tipo": "remoto", "ligar": True, "horas": 1}, headers=H).get_json()
conferir("ligar controle pela web com prazo", r.get("ok") and ponte._remoto["ate"] > _t.time())
conferir("de aparelho pareado/fora nao liga a web", cli.post("/api/operador/acao", json={"tipo": "remoto", "ligar": True},
                                                             headers=H, environ_base={"REMOTE_ADDR": "10.9.9.9"}).status_code == 403)
ponte._remoto["ate"] = _t.time() - 1
conferir("prazo vencido desliga sozinho", ponte._remoto_aceita() is False and ponte._remoto["aceita"] is False)
antes = len(ponte._historico)
ponte._pedido_da_web({"tipo": "recomecar"})
conferir("guia pela web respeita o desligado", ponte._historico[0]["titulo"] == "Pedido do guia pela web recusado")
corpo, cod = ponte._acao_do_painel({"tipo": "tela_preta", "ligar": True}, "web")
conferir("painel pela web recusado quando desligado", cod == 403)
ponte._estado_do_culto.ir("pos")
r = cli.post("/api/operador/acao", json={"tipo": "encerramento_passo", "id": "musica_parar", "fazer": True}, headers=H).get_json()
conferir("pausar a musica no treino nao manda tecla", r.get("ok") is False and "treino" in r.get("detalhe", ""), r)
ponte._contexto["obs"].pedir("StartRecord")
ponte._estado["obs"] = ponte._ler_estado_obs()
r = cli.post("/api/operador/acao", json={"tipo": "encerramento_passo", "id": "pcs", "fazer": True}, headers=H)
conferir("nao desliga o PC com o OBS gravando", r.status_code == 409 and "gravando" in r.get_json()["erro"])
ponte._contexto["obs"].pedir("StopRecord")
ponte._estado["obs"] = ponte._ler_estado_obs()
r = cli.post("/api/operador/acao", json={"tipo": "encerramento_passo", "id": "pcs", "fazer": True}, headers=H)
conferir("desligar o PC pede confirmacao", r.status_code == 409 and r.get_json().get("confirmar"))
r = cli.post("/api/operador/acao", json={"tipo": "encerramento_passo", "id": "pcs", "fazer": True, "confirmado": True}, headers=H).get_json()
conferir("no treino o PC nao desliga", r.get("ok") is False and "treino" in r.get("detalhe", ""), r)
ponte._estado_do_culto.ir("culto")
r = cli.post("/api/operador/acao", json={"tipo": "encerramento_passo", "id": "pcs", "fazer": True, "confirmado": True}, headers=H)
conferir("com culto em andamento nao desliga", r.status_code == 409)
ponte._estado_do_culto.ir("preparacao")
csv = cli.get("/api/historico.csv").get_data(as_text=True)
conferir("historico em planilha", csv.startswith("\ufeffhora;") and "Controle pela web" in csv)
conferir("diagnostico USB responde (sem pyserial diz o que falta)", "portas" in cli.get("/api/luz/usb").get_json())
r = cli.post("/api/treino/zerar", json={}, headers=H).get_json()
conferir("zerar o treino", r.get("ok"))

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
