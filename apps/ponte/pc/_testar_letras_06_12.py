"""Letra colada/arquivo (06/12/2026): python _testar_letras_06_12.py"""
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import midia, musicas  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


A = "Eu não tenho para onde ir\nTeu perfume está marcado em mim"
B = "Na sombra\nde Tuas asas eu estou"
R = "Não existe vida além de Ti\nÚnico, Tu És o único"

print("\n1. Sem rotulos: divide pelas linhas em branco, o que mais repete e Refrao")
for nome, sep in (("normal", "\n\n"), ("espaco de largura zero", "\n​\n"), ("nbsp", "\n \n"), ("crlf", "\r\n\r\n")):
    mp = musicas.ler_mapa("ÚNICO\nFERNANDINHO\n\n" + sep.join([A, B, R, A, B, R, R]))
    conferir(nome + ": 3 partes", [p["id"] for p in mp["partes"]] == ["v1", "v2", "r"], [p["id"] for p in mp["partes"]])
    conferir(nome + ": ordem", mp["ordem"] == ["v1", "v2", "r", "v1", "v2", "r", "r"], mp["ordem"])
conferir("titulo e artista em duas linhas", (mp["titulo"], mp["artista"]) == ("ÚNICO", "FERNANDINHO"), (mp["titulo"], mp["artista"]))
mp = musicas.ler_mapa("Bondade de Deus\n\n" + "\n\n".join([A, B]))
conferir("sem repeticao: so versos", [p["tipo"] for p in mp["partes"]] == ["verso", "verso"], mp["partes"])
mp = musicas.ler_mapa("Titulo\n\nVerso 1\n" + A + "\n\nRefrão\n" + R + "\n\nRefrão")
conferir("com rotulos: nada muda", mp["ordem"] == ["v1", "r", "r"], mp["ordem"])

print("\n2. Comentario // fica e abre o proximo slide")
mp = musicas.ler_mapa("T\n\n//Todos vozes\nÚnico, Tu És o único\nIncomparável És na minha vida\nOh, meu coração\n//Solo masculino\nTudo que tenho e sou")
slides = [s["linhas"] for s in musicas.montar_slides(mp)]
conferir("o primeiro comeca pelo comentario", slides[0][0] == "//Todos vozes", slides)
conferir("comentario no meio abre slide novo", ["//Solo masculino", "Tudo que tenho e sou"] in slides, slides)
conferir("nenhum slide termina em comentario", all(not s[-1].startswith("//") for s in slides), slides)

print("\n3. Arquivos")
corpo = ('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
         '<w:p><w:r><w:t>ÚNICO</w:t></w:r></w:p><w:p><w:r><w:t>FERNANDINHO</w:t></w:r></w:p><w:p/>'
         '<w:p><w:r><w:t>Linha um</w:t></w:r></w:p><w:p/><w:p><w:r><w:t>Linha dois</w:t></w:r></w:p></w:body></w:document>')
buf = io.BytesIO()
with zipfile.ZipFile(buf, "w") as z:
    z.writestr("word/document.xml", corpo)
texto, _ = midia.texto_de_arquivo("unico.docx", buf.getvalue())
conferir("docx: paragrafo vazio vira linha em branco", texto.split("\n") == ["ÚNICO", "FERNANDINHO", "", "Linha um", "", "Linha dois"], texto)
texto, _ = midia.texto_de_arquivo("x.txt", "Olá\n\nMundo".encode("cp1252"))
conferir("txt em cp1252", texto == "Olá\n\nMundo", texto)
try:
    midia.texto_de_arquivo("x.doc", b"\xd0\xcf\x11\xe0")
    conferir(".doc antigo e recusado com explicacao", False)
except midia.ErroMidia as erro:
    conferir(".doc antigo e recusado com explicacao", ".docx" in str(erro), erro)

print("\n4. A letra salva vai tambem para o ChurchManager")
os.environ.setdefault("PONTE_SIMULAR", "1")
import app as ponte  # noqa: E402
from ponte import letras_cm  # noqa: E402
pedidos = []
base = {"Bondade de Deus": {"id": "11111111-1111-1111-1111-111111111111", "title": "Bondade de Deus"}, "Com Tempos": {"id": "22222222-2222-2222-2222-222222222222", "title": "Com Tempos"}}


def falso(metodo, endereco, corpo=None, params=None):
    pedidos.append((metodo, endereco.rsplit("/songs", 1)[1], corpo))
    if metodo == "GET":
        q = (params or {}).get("q", "")
        return 200, {"items": [m for t, m in base.items() if q.lower() in t.lower()]}
    if metodo == "PUT" and endereco.endswith("/22222222-2222-2222-2222-222222222222"):
        return 409, {"message": "música com tempos marcados"}
    return 200, {"id": "novo", "title": (corpo or {}).get("title")}


ponte._pecas["letras_cm"] = letras_cm.LetrasChurchManager("https://x", "igreja", "chave", enviar=falso)
_contexto_app = ponte.app.test_request_context("/")
_contexto_app.push()
mapa = musicas.ler_mapa("Bondade de Deus\n\n//Todos\nTe amo\nTe louvo")
r = ponte._espelhar_no_cm(mapa, "77", "nova")
conferir("mesmo titulo: atualiza", r["ok"] and pedidos[-1][0] == "PUT" and pedidos[-1][1] == "/11111111-1111-1111-1111-111111111111", (r, pedidos[-1][:2]))
conferir("leva o comentario e o id do Holyrics", "//Todos" in pedidos[-1][2]["parts"][0]["lines"] and pedidos[-1][2]["holyricsId"] == "77", pedidos[-1][2])
r = ponte._espelhar_no_cm(musicas.ler_mapa("Musica Nova\n\nLa la"), None, "nova")
conferir("titulo novo: cria", r["ok"] and pedidos[-1][0] == "POST", (r, pedidos[-1][:2]))
r = ponte._espelhar_no_cm(musicas.ler_mapa("Com Tempos\n\nLa la"), None, "atualizar")
conferir("com tempos marcados: nao troca, avisa", not r["ok"] and "tempos" in r["texto"], r)
n = len(pedidos)
conferir("versao nao vai", ponte._espelhar_no_cm(mapa, None, "versao") is None and len(pedidos) == n)
ponte._pecas["letras_cm"] = None
conferir("sem ChurchManager ligado: nada", ponte._espelhar_no_cm(mapa, None, "nova") is None)

print("\n5. Versiculo com espaco: 'marcos 1 3'")
from ponte.operador import ler_referencia  # noqa: E402
for texto, esperado in (("marcos 1 3", "Mc 1:3"), ("Marcos 1 3-5", "Mc 1:3-5"), ("marcos 1 3 a 5", "Mc 1:3-5"),
                        ("1 co 13 4", "1Co 13:4"), ("jo 3:16", "Jo 3:16"), ("Salmos 23", "Sl 23")):
    achado = ler_referencia(texto)
    conferir(texto, achado is not None and achado["referencia"] == esperado, achado and achado["referencia"])
conferir("palavra solta nao e versiculo", ler_referencia("Bondade") is None)

print("\n6. QR do celular")
cli = ponte.app.test_client()
r = cli.post("/api/acesso/celular", json={"perfil": "operador"}, headers={"X-Ponte-Operador": "1"})
j = r.get_json()
conferir("PC local gera codigo e QR", r.status_code == 200 and "/parear?codigo=" in j["url"] and j["qr"].startswith("<svg"), r.status_code)
codigo = j["url"].rsplit("=", 1)[1]
r = cli.post("/api/parear", json={"codigo": codigo, "nome": "Celular"}, environ_base={"REMOTE_ADDR": "192.168.0.77"})
conferir("o codigo do QR pareia", r.status_code == 200 and "ponte_aparelho" in r.headers.get("Set-Cookie", ""), r.status_code)
r = cli.post("/api/parear", json={"codigo": codigo, "nome": "Outro"}, environ_base={"REMOTE_ADDR": "192.168.0.78"})
conferir("e vale uma vez so", r.status_code == 403, r.status_code)
r = cli.post("/api/acesso/celular", json={}, headers={"X-Ponte-Operador": "1"}, environ_base={"REMOTE_ADDR": "192.168.0.77"})
conferir("outro aparelho da rede nao gera codigo", r.status_code == 403, r.status_code)
conferir("QR do /aqui sai", cli.get("/api/aqui/qr").status_code == 200)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
