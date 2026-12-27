"""Pessoas e aparelhos pareados na Base (Alicerce, passo B): a forma antiga do
_aparelhos.json se separa em dois arquivos, pareado num PC vale no outro, o
uso frequente nao vira revisao e o relatorio dos comandos sem identificacao.
Sem equipamento e sem o app:

    python _testar_base_pessoas.py
"""

import datetime
import hashlib
import json
import os
import subprocess
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import registro as mod_registro                       # noqa: E402
from ponte.acesso import Acesso, PERFIS                          # noqa: E402
from ponte.base import Base                                      # noqa: E402
from ponte.base.porta import Porta                               # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def _json(pasta, nome):
    try:
        with open(os.path.join(pasta, nome), encoding="utf-8") as arq:
            return json.load(arq)
    except (OSError, ValueError):
        return None


def _hash(texto):
    return hashlib.sha256(texto.encode("utf-8")).hexdigest()


class Relogio:
    def __init__(self, instante):
        self.t = instante

    def __call__(self):
        return self.t

    def passar(self, segundos):
        self.t += segundos


def _rodar(script, *argumentos, estado):
    r = subprocess.run([sys.executable, script] + list(argumentos), cwd=AQUI, capture_output=True, timeout=120,
                       env=dict(os.environ, PONTE_SIMULAR="1", PONTE_ESTADO=estado))
    return r.returncode, (r.stdout or b"").decode("utf-8", "replace") + (r.stderr or b"").decode("utf-8", "replace")


relogio = Relogio(1800000000.0)
TOKEN_ANTIGO = "token-antigo-de-teste"
TOKEN_ANTIGO_ID = "a1b2c3d4"
PERFIS_DE_ANTES = ["operador", "acompanhar"]
FORMA_ANTIGA = {
    "codigos": [{"hash": _hash("123456"), "perfil": "operador", "expira": relogio() + 600}],
    "aparelhos": [
        {"id": TOKEN_ANTIGO_ID, "nome": "Celular A", "perfil": "operador", "hash": _hash(TOKEN_ANTIGO),
         "criado": relogio() - 86400, "visto": relogio() - 3600},
        {"id": "e5f6a7b8", "nome": "Tablet B", "perfil": "acompanhar", "hash": _hash("outro-token-de-teste"),
         "criado": relogio() - 86400, "visto": relogio() - 7200},
    ],
    "intervencao_ate": 0,
}

# Duas Bases: p e o principal, s a copia. "pessoas" no modo base nas duas.
p, s = tempfile.mkdtemp(), tempfile.mkdtemp()
base_p, base_s = Base(os.path.join(p, "base")), Base(os.path.join(s, "base"))
porta_p, porta_s = Porta(p), Porta(s)
porta_p.ligar(base_p, True, valendo=("pessoas",))
porta_s.ligar(base_s, False, valendo=("pessoas",))
with open(os.path.join(p, "_aparelhos.json"), "w", encoding="utf-8") as arq:
    json.dump(FORMA_ANTIGA, arq)

print("forma antiga")
acesso_p = Acesso(os.path.join(p, "_aparelhos.json"), agora=relogio, documento=porta_p.documento("pessoas"))
conferir("forma antiga separada", set(_json(p, "_aparelhos.json") or {}) == {"pessoas", "aparelhos"}
         and "codigos" in (_json(p, "este-pc/acesso.json") or {}), _json(p, "_aparelhos.json"))
conferir("aparelhos de hoje continuam com o perfil",
         [a["perfil"] for a in acesso_p.retrato()["aparelhos"]] == PERFIS_DE_ANTES)
conferir("o aparelho de antes continua reconhecido", (acesso_p.quem(TOKEN_ANTIGO) or {}).get("nome") == "Celular A")
conferir("o código ainda não usado continua valendo", acesso_p.retrato()["codigos_ativos"] == 1)
na_base = base_p.ler("pessoas") or {}
conferir("a Base recebe só a parte compartilhada", set(na_base) == {"pessoas", "aparelhos"}
         and not any("visto" in a for a in na_base["aparelhos"]), na_base)
conferir("o resumo do token não é tratado como segredo", base_p.ler("pessoas_segredos") is None)
conferir("o último uso fica no arquivo deste PC",
         (_json(p, "este-pc/acesso.json") or {}).get("visto", {}).get(TOKEN_ANTIGO_ID) is not None)

rev = base_p.rev()
for _ in range(3):
    relogio.passar(61)
    acesso_p.quem(TOKEN_ANTIGO)
conferir("visto não cria revisão", base_p.rev() == rev
         and (_json(p, "este-pc/acesso.json") or {}).get("visto", {}).get(TOKEN_ANTIGO_ID) == relogio(), base_p.rev())
Acesso(os.path.join(p, "_aparelhos.json"), agora=relogio, documento=porta_p.documento("pessoas"))
conferir("abrir de novo não regrava", base_p.rev() == rev)

print("pareado num PC vale no outro")
token, aparelho = acesso_p.parear(acesso_p.gerar_codigo("tecnico"), "Celular do Técnico")
base_s.aplicar_de_fora(base_p.desde(0))
acesso_s = Acesso(os.path.join(s, "_aparelhos.json"), documento=porta_s.documento("pessoas"))
conferir("pareado num PC vale no outro", (acesso_s.quem(token) or {}).get("nome") == "Celular do Técnico")
conferir("técnico comanda", acesso_s.pode_comandar(acesso_s.quem(token)))
conferir("o espelho do secundário tem o aparelho novo",
         any(a["id"] == aparelho["id"] for a in (_json(s, "_aparelhos.json") or {}).get("aparelhos", [])))
rev_s = base_s.rev()
for _ in range(3):
    acesso_s.quem(token)
conferir("usar no secundário não grava na Base", base_s.rev() == rev_s)

print("perfis")
conferir("dono e técnico existem", "dono" in PERFIS and "tecnico" in PERFIS and "pc" in PERFIS)
conferir("dono comanda", acesso_p.pode_comandar({"perfil": "dono"}))
conferir("operador comanda", acesso_p.pode_comandar({"perfil": "operador"}))
conferir("perfil pc não comanda", acesso_p.pode_comandar({"perfil": "pc"}) is False)
conferir("acompanhar não comanda", not acesso_p.pode_comandar({"perfil": "acompanhar"}))
conferir("supervisor só com liberação", not acesso_p.pode_comandar({"perfil": "supervisor"}))
_token_pc, pc = acesso_p.parear(acesso_p.gerar_codigo("pc"), "PC: Transmissão", posto="Transmissão")
_token_op, op = acesso_p.parear(acesso_p.gerar_codigo("operador"), "Celular C", posto="Transmissão")
conferir("o posto fica no aparelho pc", pc["posto"] == "Transmissão" and pc["perfil"] == "pc", pc)
conferir("o posto não vale para outro perfil", op["posto"] is None, op)
conferir("trocar o perfil grava pela porta", acesso_p.mudar_perfil(op["id"], "dono")
         and [a["perfil"] for a in base_p.ler("pessoas")["aparelhos"] if a["id"] == op["id"]] == ["dono"])

print("revogar")
acesso_p.revogar(acesso_s.quem(token)["id"])
base_s.aplicar_de_fora(base_p.desde(base_s.rev()))
conferir("revogar vale no outro", acesso_s.quem(token) is None)
conferir("programa antigo ainda lê", all({"id", "nome", "perfil", "hash"} <= set(a)
                                         for a in _json(p, "_aparelhos.json")["aparelhos"]))
conferir("o token nunca vai à Base", token not in json.dumps(base_p.desde(0, com_segredos=True)))

print("sem Base (a porta antes da partida, como no app)")
q = tempfile.mkdtemp()
with open(os.path.join(q, "_aparelhos.json"), "w", encoding="utf-8") as arq:
    json.dump(FORMA_ANTIGA, arq)
acesso_q = Acesso(os.path.join(q, "_aparelhos.json"), agora=relogio, documento=Porta(q).documento("pessoas"))
conferir("separa no arquivo", set(_json(q, "_aparelhos.json") or {}) == {"pessoas", "aparelhos"}
         and (_json(q, "este-pc/acesso.json") or {}).get("codigos"))
token_q, _ = acesso_q.parear(acesso_q.gerar_codigo("acompanhar"), "Celular Q")
conferir("pareia e reconhece pelo arquivo", (acesso_q.quem(token_q) or {}).get("nome") == "Celular Q"
         and token_q not in open(os.path.join(q, "_aparelhos.json"), encoding="utf-8").read())

print("lista que não abre na hora de gravar")
caminho_q = os.path.join(q, "_aparelhos.json")
with open(caminho_q, encoding="utf-8") as arq:
    BOM = arq.read()
codigo_q = acesso_q.gerar_codigo("operador")
with open(caminho_q, "w", encoding="utf-8") as arq:
    arq.write("{ estragado")
conferir("quem já estava pareado continua entrando", (acesso_q.quem(token_q) or {}).get("nome") == "Celular Q")
try:
    acesso_q.parear(codigo_q, "Celular R")
    recusou = False
except ValueError:
    recusou = True
conferir("parear não grava em cima da lista velha", recusou and open(caminho_q, encoding="utf-8").read() == "{ estragado")
conferir("revogar não grava em cima da lista velha", acesso_q.revogar(acesso_q.quem(token_q)["id"]) is False)
with open(caminho_q, "w", encoding="utf-8") as arq:
    arq.write(BOM)
conferir("o código não foi gasto na falha", acesso_q.parear(codigo_q, "Celular R")[1]["nome"] == "Celular R")

print("comandos sem identificação")
estado = tempfile.mkdtemp()
registro = mod_registro.Registro(os.path.join(estado, "registro"))
for _ in range(3):
    registro.anotar("comando", origem="rota", quem="sem identificação", rota="/api/luz/cena", metodo="POST",
                    resultado=200, ms=4)
registro.anotar("comando", origem="rota", quem="Celular A", rota="/api/luz/cena", metodo="POST", resultado=200, ms=4)
registro.anotar("comando", origem="rota", quem="sem identificação", rota="/api/ordem/proxima", metodo="POST",
                resultado=200, ms=4)
registro.anotar("partida", versao="x")
velho = (datetime.date.today() - datetime.timedelta(days=10)).isoformat()
with open(os.path.join(estado, "registro", velho + ".log"), "w", encoding="utf-8") as arq:
    arq.write(json.dumps({"o_que": "comando", "quem": "sem identificação", "rota": "/api/rota/velha"}) + "\n")
codigo, saida = _rodar("verificar_base.py", "--sem-par", "7", estado=estado)
linha_cena = [l for l in saida.splitlines() if "/api/luz/cena" in l]
conferir("relatório conta os comandos sem identificação", codigo == 0 and len(linha_cena) == 1
         and linha_cena[0].split()[-1] == "3", saida)
conferir("outra rota em outra linha", any("/api/ordem/proxima" in l and l.split()[-1] == "1" for l in saida.splitlines()))
conferir("dia fora do prazo fica de fora", "/api/rota/velha" not in saida)
codigo, saida = _rodar("verificar_base.py", "--sem-par", "7", estado=tempfile.mkdtemp())
conferir("sem registro, diz que não há", codigo == 0 and "Nenhum comando" in saida, saida)
codigo, _saida = _rodar("verificar_base.py", "--sem-par", "zero", estado=estado)
conferir("dias inválido mostra o uso", codigo == 2)

if FALHAS:
    print("{} falha(s): {}".format(len(FALHAS), ", ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
sys.exit(0)
