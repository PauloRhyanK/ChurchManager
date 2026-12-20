"""Testes da Base no disco: revisao, diario, desfazer, segredos, copia. Sem equipamento:

    python _testar_base.py
"""

import glob
import json
import os
import sys
import tempfile
import threading
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte.base import Base, ErroDaBase   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def diario(pasta_base):
    return "".join(open(c, encoding="utf-8").read() for c in glob.glob(os.path.join(pasta_base, "revisoes", "*.jsonl")))


print("revisao, diario e desfazer")
pasta = tempfile.mkdtemp()
quem = {"pessoa": "Ana", "aparelho": "Celular da Ana", "posto": "Projeção"}
b = Base(os.path.join(pasta, "base"), sensiveis=("luzes_templo",))
conferir("nasce na revisao 0", b.rev() == 0 and b.nomes() == [])
conferir("id de 12 hexadecimais", len(b.id()) == 12 and all(c in "0123456789abcdef" for c in b.id()), b.id())
r1 = b.gravar("config", {"luz": {"frente": {"endereco": 97}}, "canais": {1: "vermelho"}}, quem)
conferir("primeira gravacao e a revisao 1", r1 == 1 and b.rev() == 1)
conferir("le o que gravou, com chave numerica", b.ler("config")["canais"] == {1: "vermelho"})
conferir("gravar igual nao cria revisao", b.gravar("config", b.ler("config"), quem) == 1)
r2 = b.mudar("config", ["luz", "frente", "endereco"], 113, quem)
linha = b.revisoes()[-1]
conferir("mudar cria a revisao 2 com autor", r2 == 2 and linha["quem"] == quem and linha["documento"] == "config")
conferir("diario guarda antes e depois", linha["mudancas"] == [{"caminho": ["luz", "frente", "endereco"], "antes": 97, "depois": 113}], linha)
r3 = b.desfazer(2, quem)
conferir("desfazer e revisao nova com o valor de antes", r3 == 3 and b.ler("config")["luz"]["frente"]["endereco"] == 97)
conferir("ler devolve uma copia", (lambda d: (d["luz"].clear(), b.ler("config")["luz"] != {})[1])(b.ler("config")))

print("segredos")
b.gravar("ajustes", {"web.chave": "S3GREDO", "obs.porta": 4455}, quem)
texto = open(glob.glob(os.path.join(pasta, "base", "revisoes", "*.jsonl"))[0], encoding="utf-8").read()
conferir("segredo em documento comum nao vai ao diario", "S3GREDO" not in texto)
b.gravar("luzes_templo", {"credencial": "TUYA-XYZ", "grupos": {"amarelas": ["T1"]}}, quem)
texto = open(glob.glob(os.path.join(pasta, "base", "revisoes", "*.jsonl"))[0], encoding="utf-8").read()
conferir("documento sensivel fica em segredos.json", not os.path.exists(os.path.join(pasta, "base", "luzes_templo.json")))
conferir("documento sensivel nao deixa valor no diario", "TUYA-XYZ" not in texto and "amarelas" not in texto)
b.gravar("token_novo", {"refresh_token": "YT-XYZ"}, quem)
b.declarar_sensivel("token_novo")
conferir("declarar sensivel tira o arquivo comum", not os.path.exists(os.path.join(pasta, "base", "token_novo.json"))
         and not os.path.exists(os.path.join(pasta, "base", "token_novo.anterior.json")) and b.ler("token_novo") == {"refresh_token": "YT-XYZ"})
conferir("a lista de sensiveis sobrevive a reabrir", set(Base(os.path.join(pasta, "base")).sensiveis()) == {"luzes_templo", "token_novo"})

print("recusas")
for nome in ("../fora", "Config", ""):
    try:
        b.gravar(nome, {}, quem)
        conferir("nome recusado: " + repr(nome), False)
    except ErroDaBase:
        conferir("nome recusado: " + repr(nome), True)
try:
    b.gravar("config", ["virou lista"], quem)
    conferir("troca de tipo recusada", False)
except ErroDaBase:
    conferir("troca de tipo recusada", b.ler("config")["luz"]["frente"]["endereco"] == 97)

print("documento ruim")
with open(os.path.join(pasta, "base", "config.json"), "w") as arq:
    arq.write("{quebrado")
avisos = []
b2 = Base(os.path.join(pasta, "base"), sensiveis=("luzes_templo",), avisar=avisos.append)
conferir("documento ruim cai para o anterior e avisa", isinstance(b2.ler("config"), dict) and len(avisos) == 1, avisos)
b2.ler("config")
conferir("o mesmo arquivo ruim avisa uma vez so", len(avisos) == 1, avisos)

print("pacote e copia")
fora = b.desde(0)
conferir("pacote sem segredos por padrao", "luzes_templo" not in fora["documentos"] and "config" in fora["documentos"])
conferir("pacote com segredos quando pedido", "luzes_templo" in b.desde(0, com_segredos=True)["documentos"])
conferir("pacote sem segredos nao leva valor de segredo", "TUYA-XYZ" not in json.dumps(fora) and "YT-XYZ" not in json.dumps(fora))
conferir("desde a revisao atual nao traz nada", b.desde(b.rev())["documentos"] == {})
conferir("quem tem outra Base recebe tudo", "config" in b.desde(b.rev(), de_id="outra-base")["documentos"])
c = Base(os.path.join(pasta, "copia"))
conferir("copia adota a revisao do pacote", c.aplicar_de_fora(fora) == b.rev() and c.ler("config") == b.ler("config"))
conferir("pacote repetido nao muda nada", c.aplicar_de_fora(fora) == b.rev())
conferir("copia adota o id e as linhas do diario", c.id() == b.id() and [l["rev"] for l in c.revisoes()] == [l["rev"] for l in b.revisoes()])
conferir("copia sabe quais sao sensiveis", set(c.sensiveis()) >= {"luzes_templo", "token_novo"})

# disco cheio: a gravacao falha e o documento anterior continua inteiro
print("disco cheio ou pasta sem permissao")
antes = b.ler("config")
# chmod nao bloqueia a gravacao no Windows nem para o administrador: la a
# troca de arquivo e que falha.
sem_chmod = os.name == "nt" or (hasattr(os, "geteuid") and os.geteuid() == 0)
replace_original = os.replace
if sem_chmod:
    def _recusa(*_a, **_k):
        raise OSError("disco cheio (simulado)")
    os.replace = _recusa
else:
    os.chmod(os.path.join(pasta, "base"), 0o500)
try:
    b.mudar("config", ["luz", "frente", "endereco"], 1, quem)
    conferir("gravacao sem permissao levanta ErroDaBase", False)
except ErroDaBase:
    conferir("gravacao sem permissao levanta ErroDaBase", True)
finally:
    os.replace = replace_original
    os.chmod(os.path.join(pasta, "base"), 0o700)
conferir("documento continua como estava", Base(os.path.join(pasta, "base"), sensiveis=("luzes_templo",)).ler("config") == antes)
conferir("e nenhum provisorio sobrou", glob.glob(os.path.join(pasta, "base", ".*.tmp")) == [])

print("declarar sensivel depois limpa o diario")
b.gravar("cofre_x", {"valor": "VISIVEL-ANTES"}, quem)
conferir("antes de declarar o valor esta no diario", "VISIVEL-ANTES" in diario(os.path.join(pasta, "base")))
b.declarar_sensivel("cofre_x")
conferir("depois de declarar sai do diario", "VISIVEL-ANTES" not in diario(os.path.join(pasta, "base")))

print("mudanca grande, desfazer e validacao")
relogio = {"t": time.mktime((2026, 12, 27, 18, 0, 0, 0, 0, -1))}
g = Base(os.path.join(pasta, "grande"), agora=lambda: relogio["t"], avisar=lambda _t: None)
g.gravar("templo", {"luzes": {str(i): i for i in range(10)}}, quem)
rg = g.gravar("templo", {"luzes": {str(i): i + 1 for i in range(300)}}, quem)
linha = g.revisoes()[-1]
conferir("mais de 200 mudancas vira linha inteira", linha.get("inteiro") is True and "mudancas" not in linha, linha)
conferir("a versao de antes fica guardada", os.path.isfile(os.path.join(pasta, "grande", "revisoes", "antes", "{}-templo.json".format(rg))))
g.desfazer(rg, quem)
conferir("desfazer linha inteira repoe o documento", g.ler("templo") == {"luzes": {str(i): i for i in range(10)}})
conferir("a linha do desfazer diz o que desfez", g.revisoes()[-1].get("desfaz") == rg)
rs = g.mudar("ajustes", ["obs.senha"], "S3", quem)
try:
    g.desfazer(rs, quem)
    conferir("revisao com segredo nao se desfaz", False)
except ErroDaBase:
    conferir("revisao com segredo nao se desfaz", g.ler("ajustes") == {"obs.senha": "S3"})
try:
    g.desfazer(999, quem)
    conferir("revisao que nao existe e recusada", False)
except ErroDaBase:
    conferir("revisao que nao existe e recusada", True)
conferir("linha leva a data com fuso", g.revisoes()[-1]["quando"].startswith("2026-12-27T18:00:00"), g.revisoes()[-1]["quando"])
conferir("diario do mes certo", os.path.isfile(os.path.join(pasta, "grande", "revisoes", "2026-12.jsonl")))


def so_porta(dados):
    if not isinstance(dados.get("porta"), int):
        raise ValueError("porta tem de ser número")
    return {"porta": dados["porta"]}


v = Base(os.path.join(pasta, "validada"), validadores={"obs": so_porta})
v.gravar("obs", {"porta": 4455, "lixo": 1}, quem)
conferir("o validador limpa os dados", v.ler("obs") == {"porta": 4455})
try:
    v.gravar("obs", {"porta": "x"}, quem)
    conferir("validacao recusa e nada e gravado", False)
except ErroDaBase:
    conferir("validacao recusa e nada e gravado", v.ler("obs") == {"porta": 4455} and v.rev() == 1)

print("diario de mais de 12 meses")
for mes in ("2025-10", "2025-12"):
    with open(os.path.join(pasta, "grande", "revisoes", mes + ".jsonl"), "w", encoding="utf-8") as arq:
        arq.write("{}\n")
avisos = []
Base(os.path.join(pasta, "grande"), agora=lambda: relogio["t"], avisar=avisos.append)
restantes = sorted(os.path.basename(c) for c in glob.glob(os.path.join(pasta, "grande", "revisoes", "*.jsonl")))
conferir("sai o de mais de 12 meses, fica o de 12", restantes == ["2025-12.jsonl", "2026-12.jsonl"], restantes)
conferir("e avisa", len(avisos) == 1 and "2025-10" in avisos[0], avisos)

print("outra origem")
outra = Base(os.path.join(pasta, "outra"))
outra.gravar("config", {"x": 1}, quem)
conferir("pacote de outra origem recomeca do pacote", c.aplicar_de_fora(outra.desde(0, de_id=c.id())) == outra.rev()
         and c.id() == outra.id() and c.ler("config") == {"x": 1} and c.ler("ajustes") is None)
conferir("a copia antiga fica guardada", len(glob.glob(os.path.join(pasta, "antes-da-base", "copia-*"))) == 1)
try:
    c.aplicar_de_fora({"id": "x", "rev": "1"})
    conferir("pacote torto e recusado", False)
except ErroDaBase:
    conferir("pacote torto e recusado", c.id() == outra.id())

print("varias linhas ao mesmo tempo")
t = Base(os.path.join(pasta, "tranca"))
erros = []


def gravar_muitas(n):
    try:
        for i in range(10):
            t.mudar("contas", ["linha{}".format(n), str(i)], i, quem)
    except Exception as erro:   # noqa: BLE001
        erros.append(erro)


linhas = [threading.Thread(target=gravar_muitas, args=(n,)) for n in range(6)]
for linha_de_fundo in linhas:
    linha_de_fundo.start()
for linha_de_fundo in linhas:
    linha_de_fundo.join()
revs = [l["rev"] for l in t.revisoes()]
conferir("nenhuma gravacao se perde", not erros and t.rev() == 60 and revs == list(range(1, 61)), (erros, t.rev()))
conferir("documento com tudo", sum(len(v) for v in t.ler("contas").values()) == 60)

print()
if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
