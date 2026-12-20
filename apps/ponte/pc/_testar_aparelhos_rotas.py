"""Rotas do cadastro de aparelhos, Identificar e a chave do quadro. Offline.

Roda sozinho:  python _testar_aparelhos_rotas.py

O Blueprint (ponte/aparelhos_rotas.py) e testado num Flask() proprio, com
falsos no lugar da luz, da simulacao e da calibracao. So a ativacao que mexe
no config e a chave do /api/luz/quadro usam o app inteiro.
"""

import copy
import os
import shutil
import sys
import tempfile
import time

os.environ["PONTE_SIMULAR"] = "1"
RAIZ = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, RAIZ)
ESTADO = tempfile.mkdtemp(prefix="ponte-rotas-")
os.environ["PONTE_ESTADO"] = ESTADO
os.environ["PONTE_CONFIG"] = os.path.join(RAIZ, "config.exemplo.yaml")

from flask import Flask, jsonify  # noqa: E402

from ponte import aparelhos, beam, mapa_luz  # noqa: E402
from ponte import aparelhos_rotas  # noqa: E402
from ponte.luzes import ClienteAgente  # noqa: E402

falhas = 0


def confere(nome, ok, detalhe=""):
    global falhas
    print(("  ok    " if ok else "  FALHA ") + nome + ("" if ok else "  -> " + str(detalhe)[:300]))
    falhas += 0 if ok else 1


def movida(cad, lid, endereco):
    cad = copy.deepcopy(cad)
    for luz in cad["luzes"]:
        if luz["id"] == lid:
            luz["endereco"] = endereco
    return cad


def corpo(cad):
    """O que a tela manda: so as quatro chaves."""
    return {k: copy.deepcopy(cad[k]) for k in ("modelos", "grupos", "luzes", "cameras")}


class Luz(ClienteAgente):
    """O cliente de luz de verdade (agente), contando os aplicar()."""

    def __init__(self):
        super().__init__("teste")
        self.pedidos = []

    def aplicar(self, canais):
        self.pedidos.append(dict(canais))
        super().aplicar(canais)

    def canal(self, n):
        return self.retrato()["canais"].get(str(n), 0)


def montar(simulando=False, calibrando=False, barrar=None):
    pasta = tempfile.mkdtemp(prefix="ponte-cad-", dir=ESTADO)
    repo = aparelhos.Repositorio(pasta)
    luz = Luz()
    estado = {"sim": simulando, "cal": calibrando, "aplicados": [], "barrar": []}

    def barreira(escrita):
        estado["barrar"].append(escrita)
        return barrar(escrita) if barrar else None

    def aplicar_ativo(cad):
        estado["aplicados"].append(cad)
        aparelhos.aplicar({}, cad)

    app = Flask(__name__)
    app.register_blueprint(aparelhos_rotas.criar(
        repo, RAIZ, barreira, aplicar_ativo, lambda: luz, lambda: estado["sim"], lambda: estado["cal"],
        som_sabe=lambda: estado.get("som")))
    return app.test_client(), repo, luz, estado


H = {"X-Ponte-Operador": "1"}
try:
    print("[1] GET /api/aparelhos sem cadastro")
    cli, repo, luz, est = montar()
    r = cli.get("/api/aparelhos")
    d = r.get_json() or {}
    confere("200", r.status_code == 200, r.status_code)
    confere("rascunho == semente e ativo None", d.get("rascunho") == aparelhos.semente() and d.get("ativo") is None,
            d.get("ativo"))
    confere("chaves da spec", {"ativo", "rascunho", "catalogo", "problemas", "avisos", "ocupacao", "mudancas",
                               "som_desatualizado"} <= set(d), sorted(d))
    confere("catalogo tem o st-710 e semente sem problemas",
            "st-710" in d.get("catalogo", {}) and d.get("problemas") == [], d.get("problemas"))
    confere("ocupacao: canal 145 e do T3", d.get("ocupacao", {}).get("145") == ["T3"], d.get("ocupacao", {}).get("145"))
    confere("leitura passa pela barreira sem escrita", est["barrar"] == [False], est["barrar"])
    f = d.get("funcoes", {})
    confere("funcoes para a tela: lista do catalogo e as sempre 0",
            f.get("luz") == list(aparelhos.FUNCOES_LUZ) and "reset" in f.get("sempre_zero", [])
            and f.get("nomes", {}).get("forca") == "força", f)

    print("[1b] A tela /aparelhos")
    r = cli.get("/aparelhos")
    pagina = r.get_data(as_text=True)
    confere("GET /aparelhos: 200 e a pagina chama aparelhos.js",
            r.status_code == 200 and "/aparelhos.js" in pagina and "/operador.css" in pagina, r.status_code)
    r.close()
    for arquivo in ("/aparelhos.js", "/aparelhos.css"):
        r = cli.get(arquivo)
        confere("GET {}: 200".format(arquivo), r.status_code == 200, r.status_code)
        r.close()

    print("[2] PUT /api/aparelhos/rascunho")
    sem = aparelhos.semente()
    r = cli.put("/api/aparelhos/rascunho", json=dict(corpo(sem), senha=1), headers=H)
    confere("campo desconhecido no topo: 400 que nomeia o campo",
            r.status_code == 400 and "senha" in r.get_json()["erro"], (r.status_code, r.get_json()))
    confere("e nada foi gravado", not repo.tem_rascunho())
    c = corpo(sem)
    c["luzes"][0]["cor"] = "azul"
    r = cli.put("/api/aparelhos/rascunho", json=c, headers=H)
    confere("campo desconhecido numa luz: 400 que nomeia o campo",
            r.status_code == 400 and "cor" in r.get_json()["erro"], r.get_json())
    for chave, item in (("grupos", {"id": "x", "nome": "X", "cor": 1}),
                        ("cameras", {"id": "c9", "senha": "x"})):
        c = corpo(sem)
        c[chave].append(item)
        r = cli.put("/api/aparelhos/rascunho", json=c, headers=H)
        confere("campo desconhecido em {}: 400".format(chave), r.status_code == 400, r.get_json())
    c = corpo(sem)
    c["modelos"] = {"meu": {"id": "meu", "nome": "Meu", "categoria": "luz", "modos": {
        "3CH": [{"funcao": "vermelho", "dono": "x"}, {"funcao": "verde"}, {"funcao": "azul"}]}}}
    r = cli.put("/api/aparelhos/rascunho", json=c, headers=H)
    confere("campo desconhecido num canal de modelo: 400", r.status_code == 400 and "dono" in r.get_json()["erro"],
            r.get_json())
    c["modelos"]["meu"]["modos"]["3CH"][0] = {"funcao": "vermelho", "rotulo": "r", "nota": "n"}
    c["modelos"]["meu"]["segredo"] = 1
    r = cli.put("/api/aparelhos/rascunho", json=c, headers=H)
    confere("campo desconhecido num modelo: 400", r.status_code == 400 and "segredo" in r.get_json()["erro"],
            r.get_json())
    del c["modelos"]["meu"]["segredo"]
    c["modelos"]["meu"]["motor"] = "beam"
    r = cli.put("/api/aparelhos/rascunho", json=c, headers=H)
    confere("motor num modelo do usuario passa a limpeza e o validar avisa",
            r.status_code == 200 and any("motor" in p for p in r.get_json()["problemas"]), r.get_json())
    r = cli.put("/api/aparelhos/rascunho", json=["x"], headers=H)
    confere("corpo que nao e objeto: 400", r.status_code == 400, r.status_code)
    r = cli.put("/api/aparelhos/rascunho", json=corpo(movida(sem, "T3", 281)), headers=H)
    confere("rascunho bom: 200 sem problemas", r.status_code == 200 and r.get_json()["problemas"] == [], r.get_json())
    confere("escrita passa pela barreira com escrita", est["barrar"][-1] is True)
    confere("rascunho gravado tem formato e T3 em 281",
            repo.rascunho()["formato"] == aparelhos.FORMATO and
            [x for x in repo.rascunho()["luzes"] if x["id"] == "T3"][0]["endereco"] == 281)
    confere("GET mostra a mudanca", "T3: endereço 145 → 281" in cli.get("/api/aparelhos").get_json()["mudancas"])

    print("[3] barreira")
    cli2, repo2, _, est2 = montar(barrar=lambda escrita: (jsonify({"erro": "não"}), 403))
    confere("barreira recusa leitura e escrita",
            cli2.get("/api/aparelhos").status_code == 403
            and cli2.put("/api/aparelhos/rascunho", json=corpo(sem)).status_code == 403
            and cli2.post("/api/aparelhos/ativar", json={"confirmado": True}).status_code == 403
            and cli2.delete("/api/aparelhos/rascunho").status_code == 403
            and cli2.post("/api/aparelhos/identificar", json={"luz": "T3", "confirmado": True}).status_code == 403
            and cli2.post("/api/aparelhos/identificar/apagar").status_code == 403
            and cli2.get("/api/aparelhos/versoes").status_code == 403)
    confere("GET /ativo nao passa pela barreira (o PC do som sempre le)",
            cli2.get("/api/aparelhos/ativo").status_code == 404 and est2["barrar"].count(False) == 2, est2["barrar"])
    confere("e nada mudou", not repo2.tem_rascunho())

    print("[4] ativar")
    r = cli.post("/api/aparelhos/ativar", json={}, headers=H)
    confere("sem confirmado: 400", r.status_code == 400, r.status_code)
    confere("GET /ativo sem ativo: 404", cli.get("/api/aparelhos/ativo").status_code == 404)
    conflito = corpo(movida(sem, "T3", 129))
    cli.put("/api/aparelhos/rascunho", json=conflito, headers=H)
    r = cli.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)
    confere("rascunho com conflito: 409 com os problemas, e o ativo nao muda",
            r.status_code == 409 and r.get_json().get("problemas") and repo.ativo() is None
            and est["aplicados"] == [], r.get_json())
    cli.put("/api/aparelhos/rascunho", json=corpo(movida(sem, "T3", 281)), headers=H)
    est["cal"] = True
    r = cli.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)
    confere("durante a calibracao: 409", r.status_code == 409 and repo.ativo() is None, r.status_code)
    est["cal"] = False
    r = cli.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)
    d = r.get_json()
    confere("ativa: 200, versao 1 e a revisao", r.status_code == 200 and d["ativo"]["versao"] == 1
            and "T3: endereço 145 → 281" in d["mudancas"], d)
    confere("aplicar_ativo recebeu o novo", len(est["aplicados"]) == 1 and est["aplicados"][0]["versao"] == 1)
    confere("e as travas seguem (286 em 180 sai 0)", mapa_luz.seguro(286, 180) == 0)
    r = cli.get("/api/aparelhos/ativo")
    confere("GET /ativo: 200 com o ativo", r.status_code == 200 and r.get_json()["versao"] == 1, r.status_code)
    r = cli.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)
    confere("sem rascunho: 409", r.status_code == 409, r.status_code)

    print("[5] versoes e descartar")
    cli.put("/api/aparelhos/rascunho", json=corpo(sem), headers=H)
    cli.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)
    vs = cli.get("/api/aparelhos/versoes").get_json()["versoes"]
    confere("duas versoes: a v1 e a semente (v0, Ruling 20)",
            len(vs) == 2 and vs[0].endswith("-v1") and vs[1].endswith("-v0"), vs)
    r = cli.post("/api/aparelhos/versoes/{}/rascunho".format(vs[0]), headers=H)
    confere("voltar a uma versao: 200 e o rascunho tem T3 em 281", r.status_code == 200 and
            [x for x in repo.rascunho()["luzes"] if x["id"] == "T3"][0]["endereco"] == 281, r.get_json())
    r = cli.post("/api/aparelhos/versoes/nada/rascunho", headers=H)
    confere("versao invalida: 400", r.status_code == 400, r.status_code)
    r = cli.delete("/api/aparelhos/rascunho", headers=H)
    confere("descartar: 200 e sem rascunho", r.status_code == 200 and not repo.tem_rascunho(), r.status_code)
    confere("sem rota de desligar o cadastro",
            cli.delete("/api/aparelhos", headers=H).status_code in (404, 405)
            and cli.post("/api/aparelhos/desligar", headers=H).status_code == 404)

    print("[6] identificar em simulacao")
    cli, repo, luz, est = montar(simulando=True)
    r = cli.post("/api/aparelhos/identificar", json={"luz": "T3", "confirmado": True}, headers=H)
    confere("so_desenho e a luz nao recebeu nada",
            r.status_code == 200 and r.get_json().get("so_desenho") is True and luz.pedidos == [], r.get_json())

    print("[7] identificar no real")
    cli, repo, luz, est = montar()
    aparelhos_rotas.SEGUNDOS_IDENTIFICAR = 20
    luz.aplicar({145: 40, 146: 50, 150: 0, 154: 10, 151: 5})
    luz.pedidos.clear()
    r = cli.post("/api/aparelhos/identificar", json={"luz": "T3"}, headers=H)
    confere("sem confirmado: 400 e nada aceso", r.status_code == 400 and luz.pedidos == [], r.status_code)
    r = cli.post("/api/aparelhos/identificar", json={"luz": "ZZ", "confirmado": True}, headers=H)
    confere("luz desconhecida: 404", r.status_code == 404, r.status_code)
    r = cli.post("/api/aparelhos/identificar", json={"luz": "HB1", "confirmado": True}, headers=H)
    confere("o Beam: 409", r.status_code == 409 and luz.pedidos == [], r.get_json())
    est["cal"] = True
    r = cli.post("/api/aparelhos/identificar", json={"luz": "T3", "confirmado": True}, headers=H)
    confere("na calibracao: 409", r.status_code == 409 and luz.pedidos == [], r.status_code)
    est["cal"] = False
    r = cli.post("/api/aparelhos/identificar", json={"luz": "T3", "confirmado": True}, headers=H)
    confere("T3: 200", r.status_code == 200, r.get_json())
    confere("sobreposicao: 150 = 255 (obturador aberto), 154 = 77 (branco), o resto da luz em 0",
            luz.pedidos == [{150: 255, 151: 0, 152: 0, 153: 0, 154: 77, 155: 0, 156: 0, 157: 0, 158: 0}],
            luz.pedidos)
    confere("o vermelho (151) vai a 0; pan, tilt e finos ficam",
            luz.canal(151) == 0 and luz.canal(145) == 40 and luz.canal(146) == 50, luz.retrato())
    timer = aparelhos_rotas._estado_identificar(cli.application)["timer"]
    confere("Timer de 20 s, daemon", timer is not None and timer.daemon and timer.interval == 20, timer)
    r = cli.post("/api/aparelhos/identificar/apagar", headers=H)
    confere("apagar agora: volta o quadro anterior", r.status_code == 200 and luz.canal(150) == 0
            and luz.canal(154) == 10 and luz.canal(151) == 5, luz.retrato())
    confere("e o timer foi cancelado", not timer.is_alive() or timer.finished.is_set())
    r = cli.post("/api/aparelhos/identificar/apagar", headers=H)
    confere("a volta escreveu so o que mudou", luz.pedidos[-1] == {150: 0, 151: 5, 154: 10}, luz.pedidos[-1])
    n = len(luz.pedidos)
    confere("apagar sem nada aceso: 200 e nao escreve", r.status_code == 200 and len(luz.pedidos) == n, luz.pedidos[n:])

    print("[8] cena trocada no meio (Review Focus 3)")
    cli.post("/api/aparelhos/identificar", json={"luz": "T3", "confirmado": True}, headers=H)
    luz.aplicar({154: 30, 147: 90})        # a cena nova muda o branco do T3
    cli.post("/api/aparelhos/identificar/apagar", headers=H)
    confere("um canal mudou: nada volta (154 = 30 da cena, 150 e 151 como estao)",
            luz.canal(154) == 30 and luz.canal(150) == 255 and luz.canal(151) == 0 and luz.canal(147) == 90,
            luz.retrato())
    luz.aplicar({150: 0, 151: 5, 154: 10})
    cli.post("/api/aparelhos/identificar", json={"luz": "T3", "confirmado": True}, headers=H)
    luz.aplicar({c: 0 for c in range(145, 159)})     # apagao no meio: tudo 0
    n = len(luz.pedidos)
    cli.post("/api/aparelhos/identificar/apagar", headers=H)
    confere("apagao no meio: nada volta, o vermelho fica 0 e nada e escrito",
            len(luz.pedidos) == n and luz.canal(151) == 0 and luz.canal(150) == 0 and luz.canal(154) == 0,
            luz.pedidos[n:])
    luz.aplicar({150: 0, 154: 10})
    cli.post("/api/aparelhos/identificar", json={"luz": "T3", "confirmado": True}, headers=H)
    luz.aplicar({151: 9})                   # so o vermelho mudou
    cli.post("/api/aparelhos/identificar/apagar", headers=H)
    confere("cena mudou so o vermelho: nada volta (150 e 154 seguem acesos)", luz.canal(151) == 9
            and luz.canal(150) == 255 and luz.canal(154) == 77, luz.retrato())

    print("[9] outra luz apaga a primeira; o tempo apaga sozinho")
    luz.aplicar({150: 0, 154: 10, 241: 20})
    cli.post("/api/aparelhos/identificar", json={"luz": "T3", "confirmado": True}, headers=H)
    r = cli.post("/api/aparelhos/identificar", json={"luz": "C1", "confirmado": True}, headers=H)
    confere("C1: T3 volta antes", r.status_code == 200 and luz.canal(150) == 0 and luz.canal(154) == 10, luz.retrato())
    confere("C1 (cortina): forca 255, branco 77 e o resto em 0",
            luz.pedidos[-1] == {241: 255, 242: 0, 243: 0, 244: 0, 245: 0, 246: 0, 247: 0, 248: 77, 249: 0},
            luz.pedidos[-1])
    cli.post("/api/aparelhos/identificar/apagar", headers=H)
    confere("C1 volta", luz.canal(241) == 20 and luz.canal(248) == 0)
    r = cli.post("/api/aparelhos/identificar", json={"luz": "FR1", "confirmado": True}, headers=H)
    frente = {c: 77 if c == 4 else 0 for c in range(1, 17)}
    confere("frente: branco (+3) a 77 e o resto em 0", r.status_code == 200 and luz.pedidos[-1] == frente,
            luz.pedidos[-1])
    cli.post("/api/aparelhos/identificar/apagar", headers=H)
    c = corpo(sem)
    c["modelos"] = {"rgb": {"id": "rgb", "nome": "RGB", "categoria": "luz", "modos": {
        "4CH": [{"funcao": "vermelho"}, {"funcao": "verde"}, {"funcao": "azul"}, {"funcao": "reset"}]}}}
    c["luzes"].append({"id": "X1", "modelo": "rgb", "modo": "4CH", "endereco": 300})
    cli.put("/api/aparelhos/rascunho", json=c, headers=H)
    r = cli.post("/api/aparelhos/identificar", json={"luz": "X1", "confirmado": True}, headers=H)
    confere("sem branco: R, G e B a 77 e o reset em 0", r.status_code == 200
            and luz.pedidos[-1] == {300: 77, 301: 77, 302: 77, 303: 0}, luz.pedidos[-1])
    aparelhos_rotas.SEGUNDOS_IDENTIFICAR = 0.05
    cli.post("/api/aparelhos/identificar", json={"luz": "T3", "confirmado": True}, headers=H)
    confere("X1 voltou", luz.canal(300) == 0)
    time.sleep(0.4)
    confere("depois do tempo, T3 volta sozinho", luz.canal(150) == 0 and luz.canal(154) == 10, luz.retrato())
    aparelhos_rotas.SEGUNDOS_IDENTIFICAR = 20

    print("[10] app inteiro: ativar e a chave do quadro")
    import app as ponte  # noqa: E402

    ponte._config = ponte.carregar_config()
    ponte._contexto = ponte.montar_contexto(dict(ponte._config, luzes={"driver": "agente"}))
    ponte._config["_isolado"] = False
    web = ponte.app.test_client()
    confere("rota registrada no app", web.get("/api/aparelhos").status_code == 200)
    confere("de fora, sem parear, /api/aparelhos e recusado",
            web.get("/api/aparelhos", environ_base={"REMOTE_ADDR": "10.1.1.1"}).status_code == 403)

    def quadro(sabe):
        return web.get("/api/luz/quadro?sabe=" + sabe, environ_base={"REMOTE_ADDR": "10.0.0.9"}).get_json()

    q = quadro("estudio,seguir,beam,mapa3,aparelhos")
    confere("sem cadastro ativo: sem a chave", "aparelhos" not in q, q.get("aparelhos"))
    motor = ponte._contexto["movimento"]
    nome = motor.catalogo()[0]["id"]
    motor.escolher(nome)
    sem_aplicado = quadro("estudio,seguir,beam,mapa3,aparelhos")
    for aplicado in ("", "um-hash-qualquer"):
        q = quadro("estudio,seguir,beam,mapa3,aparelhos&aplicado=" + aplicado)
        confere("sem cadastro ativo: aplicado={!r} nao muda o quadro".format(aplicado),
                q == sem_aplicado and q.get("modo") == nome, (q.get("modo"), sorted(q)))
        confere("sem cadastro ativo: aplicado={!r} sem aviso no painel".format(aplicado),
                web.get("/api/painel").get_json().get("luz_sem_cadastro") is False
                and web.get("/api/painel").get_json().get("luz_cadastro_falhou") is False
                and web.get("/api/aparelhos").get_json()["som_sem_cadastro"] is False)
    motor.escolher(None)
    web.put("/api/aparelhos/rascunho", json=corpo(movida(sem, "T3", 281)), headers=H)
    registrar_original = ponte._registrar_trajetos
    remontados = []

    def registrar_contando(extra=None):
        remontados.append(ponte._config["grupos_de_luz"]["teto"]["bases"][2])
        registrar_original(extra=extra)

    ponte._registrar_trajetos = registrar_contando
    r = web.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)
    ponte._registrar_trajetos = registrar_original
    confere("ativar a T3 em 281 no app: 200", r.status_code == 200, r.get_json())
    confere("principal: as cenas de movimento sao remontadas com os grupos novos", remontados == [281], remontados)
    r = web.get("/api/aparelhos/ativo", environ_base={"REMOTE_ADDR": "10.1.1.1"})
    confere("de fora, sem parear, GET /ativo: 200 (Ruling 12)", r.status_code == 200 and r.get_json()["versao"] == 1,
            r.status_code)
    confere("_config: teto bases[2] == 281", ponte._config["grupos_de_luz"]["teto"]["bases"][2] == 281,
            ponte._config["grupos_de_luz"]["teto"]["bases"])
    confere("_config_base tambem (ajustes nao desfazem)",
            ponte._config_base["valor"]["grupos_de_luz"]["teto"]["bases"][2] == 281)
    confere("mapa_luz.seguro(286, 180) == 0", mapa_luz.seguro(286, 180) == 0)
    motor.escolher(nome)
    q = quadro("estudio,seguir,beam,mapa3,aparelhos")
    ativo = ponte._aparelhos.ativo()
    confere("com sabe=aparelhos: chave com versao e hash",
            q.get("aparelhos") == {"versao": ativo["versao"], "hash": aparelhos.derivar(ativo)["hash"]},
            q.get("aparelhos"))
    confere("e o modo segue", q.get("modo") == nome, q.get("modo"))
    hash_movida = q["aparelhos"]["hash"]

    def painel():
        return web.get("/api/painel").get_json()

    q = quadro("estudio,seguir,beam,mapa3,aparelhos&aplicado=" + hash_movida)
    confere("PC do som com o mesmo hash: o modo segue", q.get("modo") == nome, q.get("modo"))
    confere("PC do som com o mesmo hash: sem aviso no painel nem na tela",
            painel().get("luz_sem_cadastro") is False and painel().get("luz_cadastro_falhou") is False
            and web.get("/api/aparelhos").get_json()["som_sem_cadastro"] is False)
    em_uso_original = motor.trajetos_em_uso
    motor.trajetos_em_uso = lambda modo: {"t_0123abcd": {"alvos": {"145": [10, 20]}}}
    for aplicado, caso in (("hash-velho", "aplicou outro"), ("", "nao aplicou nenhum")):
        q = quadro("estudio,seguir,beam,mapa3,aparelhos,trajeto&aplicado=" + aplicado)
        confere("PC do som que {}: modo parado e sem trajetos".format(caso),
                q.get("modo") == "parado" and "trajetos" not in q and "criados" not in q, (q.get("modo"), sorted(q)))
        confere("PC do som que {}: a chave aparelhos continua indo (ele tenta de novo)".format(caso),
                q.get("aparelhos", {}).get("hash") == hash_movida, q.get("aparelhos"))
        p = painel()
        confere("PC do som que {}: o painel avisa (luz_sem_cadastro e luz_cadastro_falhou)".format(caso),
                p.get("luz_sem_cadastro") is True and p.get("luz_cadastro_falhou") is True,
                (p.get("luz_sem_cadastro"), p.get("luz_cadastro_falhou")))
        t = web.get("/api/aparelhos").get_json()
        confere("PC do som que {}: a tela /aparelhos avisa".format(caso),
                t["som_sem_cadastro"] is True and t["som_desatualizado"] is False, t["som_sem_cadastro"])
    motor.trajetos_em_uso = em_uso_original
    q = quadro("estudio,seguir,beam,mapa3,aparelhos&aplicado=" + hash_movida)
    confere("depois de aplicar: o modo volta e o aviso some", q.get("modo") == nome
            and painel().get("luz_sem_cadastro") is False, q.get("modo"))
    q = quadro("estudio,seguir,beam,mapa3,aparelhos")
    confere("PC do som de 19/12 (sabe aparelhos, sem aplicado): confia, como antes",
            q.get("modo") == nome and painel().get("luz_sem_cadastro") is False, q.get("modo"))
    q = quadro("estudio,seguir,beam,mapa3")
    confere("PC do som sem aparelhos, T3 movida, IP remoto: modo parado (Review Focus 5)",
            q.get("modo") == "parado" and "aparelhos" not in q, q.get("modo"))
    confere("o painel sabe (som_desatualizado)", web.get("/api/aparelhos").get_json()["som_desatualizado"] is True)
    confere("o painel do operador avisa (luz_sem_cadastro, Ruling 22)",
            web.get("/api/painel").get_json().get("luz_sem_cadastro") is True)
    confere("PC do som antigo: nao e falha de aplicar (luz_cadastro_falhou False)",
            web.get("/api/painel").get_json().get("luz_cadastro_falhou") is False
            and web.get("/api/aparelhos").get_json()["som_sem_cadastro"] is False)
    em_uso_original = motor.trajetos_em_uso
    motor.trajetos_em_uso = lambda modo: {"t_0123abcd": {"alvos": {"145": [10, 20]}}}
    q = quadro("estudio,seguir,beam,mapa3,trajeto")
    motor.trajetos_em_uso = em_uso_original
    confere("PC do som sem aparelhos: o quadro tambem tira os trajetos", "trajetos" not in q
            and q.get("modo") == "parado", sorted(q))
    q = web.get("/api/luz/quadro?sabe=estudio,seguir,beam,mapa3").get_json()
    confere("pedido local nao conta", q.get("modo") == nome, q.get("modo"))
    web.put("/api/aparelhos/rascunho", json=corpo(sem), headers=H)
    web.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)
    confere("ativar com grupos novos para o movimento no ar", motor.atual() is None, motor.atual())
    motor.escolher(nome)
    q = quadro("estudio,seguir,beam,mapa3")
    confere("semente ativa (= v3): PC do som antigo segue o modo", q.get("modo") == nome, q.get("modo"))
    q = quadro("estudio,seguir,beam,mapa3,aparelhos")
    confere("e a chave muda de versao", q.get("aparelhos", {}).get("versao") == 2, q.get("aparelhos"))
    q = quadro("estudio,seguir,beam,mapa3,aparelhos&aplicado=")
    confere("semente ativa (= v3): PC do som sem cadastro (aplicado vazio) segue o modo",
            q.get("modo") == nome and web.get("/api/painel").get_json().get("luz_sem_cadastro") is False, q.get("modo"))
    q = quadro("estudio,seguir,beam,mapa3,aparelhos&aplicado=" + hash_movida)
    confere("semente ativa: PC do som preso no cadastro anterior (T3 em 281) fica parado",
            q.get("modo") == "parado" and web.get("/api/painel").get_json().get("luz_cadastro_falhou") is True,
            q.get("modo"))
    quadro("estudio,seguir,beam,mapa3,aparelhos")
    confere("PC do som que conhece o cadastro: sem aviso no painel",
            web.get("/api/painel").get_json().get("luz_sem_cadastro") is False)
    motor.escolher(None)

    print("[11] PC do som abrindo: o cadastro so entra com o contexto no ar")
    copia = movida(ponte._aparelhos.ativo(), "T3", 281)
    contexto_pronto = ponte._contexto
    ponte._contexto = {}                  # o seguidor ja busca, main() ainda nao pos o _contexto
    try:
        confere("antes do _contexto: recusa (o seguidor tenta de novo em 30 s)",
                ponte._receber_cadastro(copia) is False
                and ponte._config["grupos_de_luz"]["teto"]["bases"][2] == 145, ponte._config["grupos_de_luz"]["teto"])
    finally:
        ponte._contexto = contexto_pronto
    motor.escolher(nome)
    remontados = []
    ponte._contexto["seguidor"] = object()  # o PC do som: o seguidor esta no contexto
    ponte._registrar_trajetos = registrar_contando
    try:
        confere("com o _contexto no ar: aceita e aplica", ponte._receber_cadastro(copia) is True
                and ponte._config["grupos_de_luz"]["teto"]["bases"][2] == 281)
        confere("e o motor recebe os grupos novos (o movimento no ar para)", motor.atual() is None, motor.atual())
        confere("PC do som: nao remonta as cenas daqui (vem pelo quadro)", remontados == [], remontados)
    finally:
        ponte._registrar_trajetos = registrar_original
        ponte._contexto["seguidor"] = None
finally:
    mapa_luz.usar(None)
    beam.usar_endereco(209, 20)
    shutil.rmtree(ESTADO, ignore_errors=True)

print("FALHAS: {}".format(falhas) if falhas else "tudo certo")
sys.exit(1 if falhas else 0)
