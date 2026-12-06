"""Testes do conteudo de projecao (etapa 3). Sem Holyrics de verdade:

    python _testar_conteudo.py

Mapa musical -> partes/repeticoes/slides; duplicidade e comparacao; lista do
culto; camada de projecao (voltar ao anterior, criar musica sem e com Holyrics
Plan); midia; isolamento da simulacao; rotas /api/conteudo.
"""

import os
import sys
import tempfile
import zlib

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()

from ponte import isolamento, lista_do_culto, midia, musicas, projecao, simulados   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


MAPA = """Bondade de Deus - Isaias Saad
Tom: G
Intro: G D Em C

Verso 1
G          D
Te amo, Deus
Tua bondade é infinita

[Refrão]
Toda a minha vida
Tu tens sido fiel
// bateria entra

V2:
Eu amo Tua voz

Refrão 2x
Ponte:
Tua bondade me segue (2x)
Refrão
Toda a minha vida
Tu tens sido fiel
"""

print("\n== mapa musical")
m = musicas.ler_mapa(MAPA)
conferir("titulo e artista", (m["titulo"], m["artista"]) == ("Bondade de Deus", "Isaias Saad"), m["titulo"])
conferir("tom", m["tom"] == "G")
conferir("ordem com repeticoes e refrao reescrito como repeticao", m["ordem"] == ["i", "v1", "r", "v2", "r", "r", "p", "r"], m["ordem"])
conferir("cifra fora da letra", all("G" != l for p in m["partes"] for l in p["linhas"]))
# Desde 06/12/2026 o recado // fica (o Holyrics mostra para quem canta) e o do
# fim de uma parte abre a parte seguinte.
conferir("recado do fim do refrao abre o verso 2",
         [p for p in m["partes"] if p["id"] == "v2"][0]["linhas"][0] == "// bateria entra", m["partes"])
conferir("(2x) na linha repete a linha", [p for p in m["partes"] if p["id"] == "p"][0]["linhas"] == ["Tua bondade me segue"] * 2)
conferir("rotulo de uma letra so com marca", musicas.ler_mapa("Galileu\n\nE eu canto\nE louvo")["partes"][0]["linhas"] == ["E eu canto", "E louvo"])
conferir("sem titulo avisa", "Sem título" in " ".join(musicas.ler_mapa("Te amo\nTe adoro")["avisos"]))
slides = musicas.montar_slides(m, 2)
conferir("slides na ordem do mapa", [s["parte"] for s in slides][:4] == ["v1", "r", "v2", "r"], [s["parte"] for s in slides])
conferir("linha comprida quebra", musicas.slides_da_parte({"linhas": ["a " * 40]}, 2, 20)[0][0].strip() != ("a " * 40).strip())
conferir("validar pega ordem quebrada", musicas.validar_mapa(dict(m, ordem=["zz"])) != [])

print("\n== duplicidade e comparacao")
acervo = [{"id": "1", "title": "Bondade De Deus - Isaias Saad"}, {"id": "2", "title": "Deus de Promessas"}]
p = musicas.parecidas("Bondade de Deus (Ao Vivo)", "", acervo)
conferir("acha a mesma pelo titulo", p and p[0]["id"] == "1", p)
conferir("nao acha a que nao e", all(x["id"] != "2" for x in p))
c = musicas.comparar(["Te amo, Deus\nTua bondade", "Refrão velho"], ["Te amo, Deus\nTua bondade", "Refrão novo", "Ponte"])
conferir("comparacao conta mudancas", c["conta"] == {"igual": 1, "mudou": 1, "novo": 1, "saiu": 0}, c["conta"])
conferir("igual e igual", musicas.comparar(["a\nb"], ["a\nb"])["iguais"])

print("\n== formato do Holyrics")
item = projecao.item_lyrics(m)
conferir("cada parte uma vez nos slides", len([s for s in item["slides"] if s["slide_description"] == "Refrão"]) == 1)
conferir("ordem repete pelos numeros (intro sem letra fica de fora)", item["order"] == "1,2,3,2,2,4,2", item["order"])
texto = projecao.texto_da_musica(m)
conferir("texto marca a parte com ##()", "##(Refrão)" in texto and "##(Verso 1)" in texto, texto[:80])
editor = projecao.pedido_do_editor(m)
conferir("editor recebe paragrafos com descricao", editor["paragraphs"][0]["description"] and editor["title"] == "Bondade de Deus")

print("\n== lista do culto")
dia = {"d": "2026-11-29"}
caminho = os.path.join(tempfile.mkdtemp(), "_lista.json")
L = lista_do_culto.ListaDoCulto(caminho, hoje=lambda: dia["d"])
a = L.adicionar({"tipo": "musica", "ref": "101", "titulo": "Aleluia"})
b = L.adicionar({"tipo": "versiculo", "ref": "Jo 3:16"})
c3 = L.adicionar({"tipo": "imagem", "ref": "Ponte/x.png"}, posicao=0)
conferir("ordem com posicao", [i["uid"] for i in L.retrato()["itens"]] == [c3["uid"], a["uid"], b["uid"]])
L.mover(b["uid"], 0)
conferir("mover", L.retrato()["itens"][0]["uid"] == b["uid"])
v = L.retrato()["versao"]
try:
    L.remover(a["uid"], versao=v - 1)
    conferir("versao velha e recusada", False)
except lista_do_culto.ErroLista:
    conferir("versao velha e recusada", True)
L.remover(a["uid"], versao=v)
conferir("remover", len(L.retrato()["itens"]) == 2)
conferir("sobrevive a reinicio", len(lista_do_culto.ListaDoCulto(caminho, hoje=lambda: dia["d"]).retrato()["itens"]) == 2)
dia["d"] = "2026-11-30"
conferir("dia novo comeca vazio", lista_do_culto.ListaDoCulto(caminho, hoje=lambda: dia["d"]).retrato()["itens"] == [])
try:
    L.adicionar({"tipo": "rode_isto", "ref": "x"})
    conferir("tipo desconhecido recusado", False)
except lista_do_culto.ErroLista:
    conferir("tipo desconhecido recusado", True)

print("\n== camada de projecao")
holy = simulados.HolyricsSimulado()
conf = {"holyrics": {}}
ad = projecao.AdaptadorHolyricsAPI(lambda: holy, lambda: conf)
proj = projecao.Projecao(ad)
conferir("acervo", len(ad.acervo()) >= 5)
proj.mostrar({"tipo": "musica", "ref": "101", "titulo": "Aleluia"})
holy.pedir("ActionGoToIndex", {"index": 3})
proj.mostrar({"tipo": "versiculo", "ref": "Jo 3:16", "titulo": "João 3:16"})
conferir("versiculo pela referencia", holy.historico[-1] == ("ShowVerse", {"references": "Jo 3:16"}), holy.historico[-1])
anterior = proj.anterior()
conferir("guardou a musica e o slide", anterior and anterior["ref"] == "101" and anterior["slide"] == 3, anterior)
proj.voltar()
conferir("voltar reabre a musica no slide", holy.historico[-1] == ("ShowLyrics", {"id": "101", "initial_index": 3}), holy.historico[-1])
conferir("voltar consome a pilha", proj.anterior() is None)
proj.mostrar({"tipo": "apresentacao", "ref": {"pasta": "P/a", "arquivos": ["P/a/001.png", "P/a/002.png"]}, "slide": 1})
conferir("apresentacao mostra a imagem certa", holy.historico[-1] == ("ShowImage", {"file": "P/a/002.png"}))
feito = ad.criar_musica(m, texto)
conferir("sem Plan: abre o editor do Holyrics, nao grava", feito["via"] == "editor" and holy.editor_aberto["title"] == "Bondade de Deus")
try:
    ad.editar_musica("101", m, texto)
    conferir("sem Plan: atualizar diz a alternativa", False)
except projecao.NaoSuportado as erro:
    conferir("sem Plan: atualizar diz a alternativa", "Plan" in str(erro) and erro.alternativa)
holy.plano = "basic"
conferir("com Plan mas escrita desligada: editor", ad.criar_musica(m, texto)["via"] == "editor")
conf["holyrics"]["permitir_escrita_no_acervo"] = True
criado = ad.criar_musica(m, texto)
conferir("com Plan e escrita ligada: CreateItem", criado["via"] == "api" and criado["id"], criado)
conferir("CreateItem leva slides e ordem", holy.historico[-1][0] == "CreateItem" and holy.historico[-1][1]["order"])
holy.plano = "none"
try:
    holy.pedir("AcaoQueNaoExiste")
    conferir("simulado recusa acao desconhecida", False)
except RuntimeError:
    conferir("simulado recusa acao desconhecida", True)
conferir("diagnostico so le", set(ad.diagnostico()) >= {"versao", "plano", "token", "tem_plano"}
         and all(a.startswith("Get") for a, _ in holy.historico[-3:]))

print("\n== midia")
pasta = tempfile.mkdtemp()
png = b"\x89PNG\r\n\x1a\n" + b"0" * 100
nome = midia.importar_imagem(png, "../../aviso hoje!.png", pasta, hoje="2026-11-29")
conferir("imagem vai para Ponte/<dia>/ com nome seguro", nome == "Ponte/2026-11-29/aviso-hoje.png", nome)
conferir("arquivo existe", os.path.exists(os.path.join(pasta, "Ponte", "2026-11-29", "aviso-hoje.png")))
conferir("nome repetido nao sobrescreve", midia.importar_imagem(png, "aviso hoje.png", pasta, hoje="2026-11-29").endswith("aviso-hoje-2.png"))
try:
    midia.importar_imagem(b"MZ\x90\x00", "virus.png", pasta)
    conferir("nao-imagem recusada", False)
except midia.ErroMidia:
    conferir("nao-imagem recusada", True)
try:
    midia.converter(b"qualquer", "x.exe", pasta)
    conferir("formato estranho recusado", False)
except midia.ErroMidia:
    conferir("formato estranho recusado", True)
conteudo = b"BT /F1 12 Tf 72 712 Td (Verso 1) Tj T* (Te amo Deus) Tj ET"
pdf = (b"%PDF-1.4\n1 0 obj << /Length " + str(len(zlib.compress(conteudo))).encode() + b" /Filter /FlateDecode >> stream\n"
       + zlib.compress(conteudo) + b"\nendstream endobj\n%%EOF")
texto_pdf, aviso = midia.texto_do_pdf(pdf)
conferir("texto de PDF simples", "Te amo Deus" in texto_pdf and "Verso 1" in texto_pdf, repr(texto_pdf[:60]))

print("\n== isolamento da simulacao")
real = {"luzes": {"driver": "artnet", "host": "192.168.0.30"}, "web": {"ativo": True, "chave": "x", "url": "https://w"},
        "seguidor": {"ativo": True}, "youtube": {"ativo": True}, "spotify": {"ativo": True}}
iso = isolamento.isolar(real)
conferir("luz nao vai a Art-Net", iso["luzes"]["driver"] == "agente" and "host" not in iso["luzes"])
conferir("web, cofre, seguidor, youtube e spotify desligados",
         not iso["web"]["ativo"] and iso["web"]["cofre"] is False and not iso["seguidor"]["ativo"]
         and not iso["youtube"]["ativo"] and not iso["spotify"]["ativo"])
conferir("o config original nao muda", real["luzes"]["driver"] == "artnet")

print("\n== rotas")
import app as ponte   # noqa: E402
ponte._config = ponte.carregar_config()
conferir("o app carrega o config isolado", ponte._config.get("_isolado") is True)
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = simulados.ObsSimulado()
holy2 = simulados.HolyricsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = holy2
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._lista_do_culto = lista_do_culto.ListaDoCulto(os.path.join(tempfile.mkdtemp(), "_l.json"))
ponte._pecas["pasta_imagens"] = lambda: pasta
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
conferir("o quadro de luz nao sai na simulacao", cli.get("/api/luz/quadro").status_code == 503)
conferir("a pagina abre", cli.get("/conteudo").status_code == 200)
r = cli.post("/api/conteudo/mapa", json={"texto": MAPA}, headers=H).get_json()
conferir("mapa pela rota", r["mapa"]["titulo"] == "Bondade de Deus" and r["slides"] and not r["problemas"])
conferir("parecidas pela rota", any(x["titulo"].startswith("Bondade") for x in r["parecidas"]), r["parecidas"])
s = cli.post("/api/conteudo/salvar", json={"mapa": r["mapa"], "modo": "nova"}, headers=H)
conferir("salvar pede confirmacao", s.status_code == 409 and s.get_json().get("confirmar"))
s = cli.post("/api/conteudo/salvar", json={"mapa": r["mapa"], "modo": "nova", "confirmado": True}, headers=H).get_json()
conferir("salvar sem Plan abre o editor", s.get("editor") and holy2.editor_aberto, s)
s = cli.post("/api/conteudo/salvar", json={"mapa": r["mapa"], "modo": "atualizar", "holyrics_id": "101", "confirmado": True}, headers=H).get_json()
conferir("atualizar sem Plan devolve texto para colar", s.get("assistido") and "##(" in s.get("texto", ""), s)
comp = cli.post("/api/conteudo/comparar", json={"holyrics_id": "101", "mapa": r["mapa"]}, headers=H).get_json()
conferir("comparar pela rota", "resumo" in comp, comp)
up = cli.post("/api/conteudo/midia", data={"arquivo": (__import__("io").BytesIO(png), "aviso.png")}, headers=H,
              content_type="multipart/form-data").get_json()
conferir("imagem importada vai para a lista", up.get("ok") and up["item"]["tipo"] == "imagem", up)


def agir(corpo):
    resp = cli.post("/api/operador/acao", json=corpo, headers=H)
    return resp.status_code, resp.get_json()


lista = cli.get("/api/conteudo/lista").get_json()
cod, _ = agir({"tipo": "lista_adicionar", "item": {"tipo": "musica", "ref": "102", "titulo": "Bondade"}, "versao": lista["versao"]})
conferir("adicionar pela acao", cod == 200)
antes = len(holy2.historico)
conferir("adicionar nao projeta", all(not a.startswith("Show") for a, _ in holy2.historico[antes:]))
lista = cli.get("/api/conteudo/lista").get_json()
musica = [i for i in lista["itens"] if i["tipo"] == "musica"][0]
cod, _ = agir({"tipo": "lista_projetar", "uid": musica["uid"]})
conferir("projetar da lista", cod == 200 and holy2.historico[-1][0] == "ShowLyrics")
cod, _ = agir({"tipo": "versiculo", "referencia": "Sl 23"})
cod, corpo = agir({"tipo": "voltar_anterior"})
for rota, corpo in (("/api/conteudo/mapa", {"mapa": {"partes": "x"}}), ("/api/conteudo/comparar", {"mapa": {}}),
                    ("/api/conteudo/salvar", {"mapa": "x"})):
    conferir("entrada torta da 400 em " + rota, cli.post(rota, json=corpo, headers=H).status_code == 400)
conferir("acao em lista da 400", cli.post("/api/operador/acao", json=["x"], headers=H).status_code == 400)
conferir("voltar ao anterior depois do improviso", cod == 200 and holy2.historico[-1] == ("ShowLyrics", {"id": "102"}), corpo)
conferir("limpar pede confirmacao", agir({"tipo": "lista_limpar"})[1].get("confirmar"))
env = cli.post("/api/conteudo/enviar-lista", json={"confirmado": True}, headers=H).get_json()
conferir("enviar a lista ao Holyrics (lista de midia)", env.get("ok") and holy2.historico[-1][0] == "AddToPlaylist", env)
conferir("de outro aparelho, recusado", cli.get("/api/conteudo/lista", environ_base={"REMOTE_ADDR": "10.0.0.9"}).status_code == 403)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
