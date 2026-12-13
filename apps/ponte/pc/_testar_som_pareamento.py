"""Pareamento AUTOMATICO entre a principal e o PC do som (chave do repasse
sem ninguem copiar nada): anuncio, troca de endereco, recusas, chave que
nunca volta em resposta e repasse aceito com a chave sorteada. Simulacao.
    python _testar_som_pareamento.py"""
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
PASTA = tempfile.mkdtemp(prefix="som-par-")
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
os.environ["PONTE_ESTADO"] = PASTA

import app as ponte  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:120] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


ponte._som_registrar_rotas()
cli = ponte.app.test_client()
ponte._som_pareamento_gravar({})
ponte._config.setdefault("som", {})
ponte._config["som"].pop("dono", None)
ponte._config["som"].pop("chave_repasse", None)
ponte._config["som"]["ativo"] = False
ponte._maquina["principal"] = None
K1 = "a" * 43
K2 = "b" * 43


def anunciar(ip, chave, porta=8700, cab=None):
    r = cli.post("/api/som/anunciar", json={"chave": chave, "porta": porta},
                 environ_base={"REMOTE_ADDR": ip}, headers=dict({"X-Ponte-Maquina": "PC%20do%20som"}, **(cab or {})))
    return r.status_code, r.get_json() or {}


print("principal recebe o anuncio")
c, r = anunciar("192.168.0.40", K1)
conferir("primeiro anuncio aceito", c == 200 and r.get("ok"), r)
conferir("dono vem do IP da conexao", ponte._som_dono() == "http://192.168.0.40:8700", ponte._som_dono())
conferir("chave guardada para o repasse", ponte._som_chave() == K1)
conferir("a chave nunca volta na resposta", K1 not in str(r))
c, r = anunciar("192.168.0.41", K1, porta=8701)
conferir("mesma chave, IP novo: endereco atualizado", c == 200 and ponte._som_dono() == "http://192.168.0.41:8701", ponte._som_dono())

ponte._som_dono_responde = lambda url: True
c, r = anunciar("192.168.0.99", K2)
conferir("chave nova de outro IP com o PC antigo respondendo: recusada", c == 409, r)
conferir("pareamento antigo intacto", ponte._som_chave() == K1 and ponte._som_dono().startswith("http://192.168.0.41"))
c, r = anunciar("192.168.0.41", K2, porta=8701)
conferir("chave nova do MESMO IP (PC reinstalado): aceita", c == 200 and ponte._som_chave() == K2, r)
ponte._som_dono_responde = lambda url: False
c, r = anunciar("192.168.0.50", K1)
conferir("PC antigo sumiu: o novo assume", c == 200 and ponte._som_dono() == "http://192.168.0.50:8700")

print("recusas")
conferir("IP publico recusado", anunciar("8.8.8.8", K1)[0] == 403)
conferir("vindo por proxy recusado", anunciar("192.168.0.50", K1, cab={"X-Forwarded-For": "1.2.3.4"})[0] == 403)
conferir("chave curta recusada", anunciar("192.168.0.50", "curta")[0] == 400)
conferir("chave com caractere estranho recusada", anunciar("192.168.0.50", "a" * 40 + "!\n")[0] == 400)
conferir("porta invalida recusada", anunciar("192.168.0.50", K1, porta=70000)[0] == 400)
ponte._config["som"]["dono"] = "http://10.0.0.5:8700"
conferir("config escrito a mao manda: anuncio ignorado", anunciar("192.168.0.50", K1)[0] == 409)
conferir("som.dono do config vale primeiro", ponte._som_dono() == "http://10.0.0.5:8700")
ponte._config["som"].pop("dono")
ponte._config["som"]["ativo"] = True
conferir("estudio na propria principal: anuncio ignorado", anunciar("192.168.0.50", K1)[0] == 409)
ponte._config["som"]["ativo"] = False
ponte._maquina["principal"] = "http://192.168.0.10:8700"
conferir("PC que nao e a principal nao aceita anuncio", anunciar("192.168.0.50", K1)[0] == 409)

print("PC do som")
ponte._som_pareamento_gravar({})
ponte._config["som"]["ativo"] = True
enviados = []
ponte._pedir_ao_principal = lambda m, c, corpo=None, timeout=4.0, cru=False: (enviados.append((m, c, corpo)) or ({"ok": True, "nota": "pareado com a principal"}, 200))
ok, texto = ponte._som_anunciar_uma_vez()
minha = ponte._som_pareamento_ler().get("minha_chave") or ""
conferir("sorteia a chave e anuncia", ok and enviados and enviados[0][1] == "/api/som/anunciar" and enviados[0][2]["chave"] == minha, texto)
conferir("chave forte (>= 43 caracteres)", len(minha) >= 43)
ponte._som_anunciar_uma_vez()
conferir("a chave nao muda entre anuncios", enviados[1][2]["chave"] == minha)
conferir("o PC do som aceita o repasse com a chave dele", ponte._som_chave() == minha)
r = cli.get("/api/som/acoes", headers={"X-Ponte-Chave-Som": "errada" * 8})
conferir("repasse com chave errada: 403", r.status_code == 403, r.status_code)
r = cli.get("/api/som/acoes", headers={"X-Ponte-Chave-Som": minha})
conferir("repasse com a chave sorteada: aceito", r.status_code != 403, r.status_code)
ponte._config["som"]["chave_repasse"] = "escrita-a-mao-" + "x" * 30
conferir("chave escrita a mao: nao anuncia", ponte._som_anunciar_uma_vez()[0] is False)
ponte._config["som"]["ativo"] = False
ponte._config["som"].pop("chave_repasse")
conferir("estudio desligado: nao anuncia", ponte._som_anunciar_uma_vez()[1] == "não é o PC do som")

print("\nFALHAS {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
