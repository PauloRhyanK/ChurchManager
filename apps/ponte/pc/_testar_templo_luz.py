"""Testes do modelo do templo e dos ajustes rapidos de luz. Sem luz real:

    python _testar_templo_luz.py
"""

import copy
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()

import yaml   # noqa: E402

from ponte import luz_ajustes, templo   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


config = yaml.safe_load(open(os.path.join(AQUI, "config.exemplo.yaml"), encoding="utf-8"))
grupos = config["grupos_de_luz"]

print("\n== modelo provisorio")
m = templo.provisorio(config)
conferir("provisorio e valido", templo.validar(m) == [], templo.validar(m))
total = sum(len(g.get("bases") or []) for g in grupos.values() if isinstance(g, dict))
conferir("um equipamento por endereco, sem numero fixo no codigo", len(m["equipamentos"]) == total, len(m["equipamentos"]))
conferir("grupos vem do config", {g["id"] for g in m["grupos"]} == set(grupos))
conferir("diz que e provisorio", m["provisorio"])
vazio = templo.provisorio({})
conferir("zero luzes tambem e modelo valido", templo.validar(vazio) == [] and vazio["equipamentos"] == [])
um = templo.provisorio({"grupos_de_luz": {"frente": {"bases": [1], "brilho": 0}}})
conferir("uma luz so", len(um["equipamentos"]) == 1 and templo.validar(um) == [])

print("\n== validacao")
ruim = copy.deepcopy(m)
ruim["grupos"][0]["membros"].append("fantasma")
conferir("membro que nao existe", any("fantasma" in p for p in templo.validar(ruim)))
ruim = copy.deepcopy(m)
ruim["equipamentos"].append(dict(ruim["equipamentos"][0]))
conferir("id repetido", any("repetido" in p for p in templo.validar(ruim)))
ruim = copy.deepcopy(m)
ruim["vinculos"].append({"id": "dmx-x", "adaptador": "dmx", "universo": 1, "endereco": ruim["vinculos"][0]["endereco"]})
ruim["equipamentos"][1]["vinculo"] = "dmx-x"
conferir("dois vinculos no mesmo canal", any("mesmo canal" in p for p in templo.validar(ruim)), templo.validar(ruim))
ruim = copy.deepcopy(m)
ruim["vinculos"][0]["endereco"] = 600
conferir("endereco fora de 1..512", any("1..512" in p for p in templo.validar(ruim)))

print("\n== repositorio")
pasta = tempfile.mkdtemp()
rep = templo.Repositorio(pasta, lambda: config)
conferir("sem nada salvo, o ativo e o provisorio", rep.ativo()["provisorio"])
r = copy.deepcopy(rep.rascunho())
r["equipamentos"][0]["x"] = 3.3
r["segredo"] = "nao-pode"
r["vinculos"][0]["senha"] = "x"
rep.salvar_rascunho(r)
conferir("rascunho nao muda o ativo", rep.ativo()["equipamentos"][0]["x"] != 3.3)
ativo = rep.ativar()
conferir("ativar valida e numera", ativo["versao"] == 1 and rep.ativo()["equipamentos"][0]["x"] == 3.3)
conferir("chave estranha e segredo nao entram", "segredo" not in rep.ativo() and "senha" not in rep.ativo()["vinculos"][0])
r2 = copy.deepcopy(rep.rascunho())
r2["grupos"][0]["membros"].append("fantasma")
rep.salvar_rascunho(r2)
try:
    rep.ativar()
    conferir("rascunho com problema nao ativa", False)
except templo.ErroModelo:
    conferir("rascunho com problema nao ativa", True)
rep.descartar_rascunho()
r3 = copy.deepcopy(rep.rascunho())
r3["nome"] = "Templo v2"
rep.salvar_rascunho(r3)
rep.ativar()
conferir("versao anterior guardada", len(rep.versoes()) == 1)
rep.versao_para_rascunho(rep.versoes()[0])
conferir("versao antiga volta como rascunho, nao como ativo", rep.rascunho()["nome"] != "Templo v2" and rep.ativo()["nome"] == "Templo v2")
rep.descartar_rascunho()
exportado = rep.exportar()
conferir("exportar tem so chaves conhecidas", set(exportado) <= set(templo.CHAVES))
problemas = rep.importar(exportado)
conferir("importar vai para rascunho", problemas == [] and rep.tem_rascunho())
rep.descartar_rascunho()
dup = templo.duplicar_equipamento(rep.ativo(), rep.ativo()["equipamentos"][0]["id"], "nova-luz")
nova = [e for e in dup["equipamentos"] if e["id"] == "nova-luz"][0]
conferir("duplicar nao copia o endereco real", nova["vinculo"] is None and templo.validar(dup) == [])
alvo = rep.ativo()["equipamentos"][0]
sem = templo.remover_equipamento(rep.ativo(), alvo["id"])
conferir("tirar do mapa mantem o vinculo real", any(v["id"] == alvo["vinculo"] for v in sem["vinculos"]))
sem2 = templo.remover_equipamento(rep.ativo(), alvo["id"], apagar_vinculo=True)
conferir("apagar vinculo so quando pedido", not any(v["id"] == alvo["vinculo"] for v in sem2["vinculos"]))

print("\n== ajustes rapidos de luz")
look = {241: 255, 245: 255, 251: 255, 113: 100, 115: 80, 1: 200, 2: 50}
q = luz_ajustes.quadro(look, grupos, {"cortina": {"intensidade": 50}})
conferir("intensidade no canal de brilho do grupo", q[241] == 128 and q[251] == 128, (q[241], q[251]))
conferir("os outros grupos ficam iguais", q[113] == 100 and q[1] == 200 and q[2] == 50)
q = luz_ajustes.quadro(look, grupos, {"cortina": {"cor": "azul"}})
base = 241
conferir("cor no RGB do grupo", (q[base + 4], q[base + 5], q[base + 6]) == luz_ajustes.CORES["azul"], (q[base + 4], q[base + 5], q[base + 6]))
q = luz_ajustes.quadro(look, grupos, {"cortina": {"cor": "branco"}})
conferir("branco usa o canal W", q[base + 7] == 255 and q[base + 4] == 0)
q = luz_ajustes.quadro(look, grupos, {"frente": {"intensidade": 50}})
conferir("grupo sem brilho escala a cor", q[1] == 100 and q[2] == 25, (q[1], q[2]))
q = luz_ajustes.quadro(look, grupos, {"teto": {"pan": 10, "tilt": 20}})
conferir("posicao so no grupo que move", q[113] == 10 and q[115] == 20 and 243 not in {c for c, v in q.items() if v})
q = luz_ajustes.quadro(look, grupos, {"cortina": {"intensidade": 100, "cor": "vermelho"}})
conferir("obturador (estrobo) nunca mexido", q[base + 1] == look.get(base + 1, 0))
try:
    luz_ajustes.quadro(look, grupos, {"inventado": {"intensidade": 10}})
    conferir("grupo desconhecido recusado", False)
except luz_ajustes.ErroAjuste:
    conferir("grupo desconhecido recusado", True)
conferir("diferente da cena salva", luz_ajustes.diferente(look, luz_ajustes.quadro(look, grupos, {"cortina": {"intensidade": 10}})))
conferir("igual quando sem ajuste", not luz_ajustes.diferente(look, luz_ajustes.quadro(look, grupos, {})))

print("\n== rotas")
import app as ponte   # noqa: E402
from ponte import simulados   # noqa: E402
conferir("simulacao grava cenas na copia de treino", ponte.mod_mesa.CAMINHO_LOOKS.startswith(os.environ["PONTE_ESTADO"]))
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = simulados.ObsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = simulados.HolyricsSimulado()
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}


def agir(corpo):
    r = cli.post("/api/operador/acao", json=corpo, headers=H)
    return r.status_code, r.get_json()


agir({"tipo": "luz_cena", "cena": "louvor"})
cod, corpo = agir({"tipo": "luz_ajustar", "grupo": "cortina", "intensidade": 40})
conferir("ajustar pela acao", cod == 200 and ponte._luz_ajuste["ajustes"]["cortina"]["intensidade"] == 40, corpo)
ret = cli.get("/api/operador").get_json()["operador"]
conferir("retrato diz que esta ajustado", ret["luz_ajustes"]["ajustado"] and ret["luz_grupos"])
conferir("salvar por cima pede confirmacao", agir({"tipo": "luz_salvar_cena", "nome": "louvor"})[1].get("confirmar"))
cod, _ = agir({"tipo": "luz_salvar_cena", "nome": "louvor-mais-suave"})
conferir("salvar como cena nova", cod == 200 and "louvor-mais-suave" in ponte._contexto["looks"])
conferir("a cena foi gravada so na copia de treino", "louvor-mais-suave" not in open(os.path.join(AQUI, "looks_salvas.yaml"), encoding="utf-8").read())
agir({"tipo": "luz_ajustar", "grupo": "cortina", "intensidade": 10})
agir({"tipo": "luz_desfazer"})
conferir("desfazer volta a cena salva", not cli.get("/api/operador").get_json()["operador"]["luz_ajustes"]["ajustado"])
# A luz mudou por outro caminho (painel antigo / cue): o ajuste nao traz a
# cena antiga de volta; ajusta a que esta no ar.
agir({"tipo": "luz_ajustar", "grupo": "cortina", "intensidade": 30})
ponte._acao_do_painel({"tipo": "cena_luz", "cena": "pregacao"}, "local")
agir({"tipo": "luz_ajustar", "grupo": "barra", "intensidade": 50})
conferir("ajuste segue a cena que esta no ar", ponte._luz_ajuste["cena"] == "pregacao" and "cortina" not in ponte._luz_ajuste["ajustes"], ponte._luz_ajuste["cena"])
# Cena desconhecida (luz acesa pela mesa ou quadro que nao bate): recusa.
ponte._contexto["luzes"].aplicar({1: 200, 2: 150, 3: 90})
ponte._luz_escolhida["cena"] = None
ponte._luz_ajuste.update({"cena": None, "ajustes": {}, "quadro": None})
cod, corpo = agir({"tipo": "luz_ajustar", "grupo": "cortina", "intensidade": 40})
conferir("sem saber a cena, recusa (nao apaga o palco)", cod == 409 and ponte._contexto["luzes"].retrato()["canais"].get("1") == 200, corpo)
r = cli.post("/api/templo/rascunho", json={"modelo": {"equipamentos": "x"}}, headers=H)
conferir("modelo torto da 400", r.status_code == 400)
conferir("estrobo nao entra pelo operador", agir({"tipo": "modo_luz", "modo": "estrobo"})[0] in (403, 404))
t = cli.get("/api/templo").get_json()
conferir("templo pela rota", t["ativo"]["equipamentos"] and "cor_por_grupo" in t["virtual"])
r = cli.post("/api/templo/ativar", json={}, headers=H)
conferir("ativar o modelo pede confirmacao", r.status_code in (400, 409))
conferir("de fora nao mexe no modelo", cli.post("/api/templo/rascunho", json={"modelo": t["ativo"]}, headers=H,
                                                 environ_base={"REMOTE_ADDR": "192.168.0.50"}).status_code == 403)

print("\n== adaptador pelo modelo e estudio")
from ponte import adaptador_luz   # noqa: E402
mod = templo.provisorio(config)
q, av = adaptador_luz.quadro(mod, {241: 255, 245: 255, 113: 7}, {"cortina": {"cor": "azul", "intensidade": 50}})
conferir("grupo pelo modelo: dimmer e cor em todos os membros", q[241] == 128 and q[251] == 128 and q[245] == 0 and q[247] == 255, (q[241], q[245], q[247]))
conferir("o que nao foi pedido fica", q[113] == 7)
conferir("estrobo nunca escrito", q[242] == 0)
q, av = adaptador_luz.quadro(mod, {}, {"cortina-1": {"pan": 10}})
conferir("refletor que nao move: aviso, sem canal", av and all(v == 0 for v in q.values()))
teto = next(e for e in mod["equipamentos"] if e["tipo"].startswith("teto"))
q, av = adaptador_luz.quadro(mod, {}, {teto["id"]: {"alvo": {"x": 3, "y": 2}}})
conferir("alvo sem calibracao: so no desenho", av and "calibrado" in av[0], av)
cal = adaptador_luz.calibrar([{"x": 0, "y": 0, "pan": 10, "tilt": 20}, {"x": 10, "y": 0, "pan": 110, "tilt": 20},
                              {"x": 0, "y": 5, "pan": 10, "tilt": 70}])
teto["calibracao"] = cal
teto["limites"] = {"pan": [0, 100], "tilt": [0, 255]}
q, av = adaptador_luz.quadro(mod, {}, {teto["id"]: {"alvo": {"x": 5, "y": 2.5}}})
base_teto = next(v["endereco"] for v in mod["vinculos"] if v["id"] == teto["vinculo"])
conferir("alvo calibrado vira pan/tilt", (q[base_teto], q[base_teto + 2]) == (60, 45), (q[base_teto], q[base_teto + 2]))
q, _ = adaptador_luz.quadro(mod, {}, {teto["id"]: {"alvo": {"x": 20, "y": 0}}})
conferir("limite de pan respeitado", q[base_teto] == 100)
teto["fixo"] = True
_, av = adaptador_luz.quadro(mod, {}, {teto["id"]: {"pan": 50}})
conferir("refletor fixo nao move", av and "fixo" in av[0])
try:
    adaptador_luz.calibrar([{"x": 0, "y": 0, "pan": 1, "tilt": 1}, {"x": 1, "y": 1, "pan": 2, "tilt": 2}, {"x": 2, "y": 2, "pan": 3, "tilt": 3}])
    conferir("pontos alinhados recusados", False)
except adaptador_luz.ErroAdaptador:
    conferir("pontos alinhados recusados", True)
ruim = copy.deepcopy(templo.provisorio(config))
ruim["percursos"] = [{"id": "p1", "equipamentos": ["fantasma"], "pontos": [{"x": 1, "y": 1}], "segundos": 0}]
conferir("percurso invalido apontado", len([p for p in templo.validar(ruim) if "percurso" in p]) >= 2, templo.validar(ruim))

print("\n== USB-DMX (adaptador isolado, nao validado)")
import json as _json   # noqa: E402
import time as _time   # noqa: E402
from ponte import dmx_usb, luzes   # noqa: E402
try:
    luzes.montar({"driver": "usb_dmx"})
    conferir("usb_dmx exige a trava de teste", False)
except luzes.ErroLuzes:
    conferir("usb_dmx exige a trava de teste", True)
arq = os.path.join(tempfile.mkdtemp(), "q.json")
cli_usb = luzes.montar({"driver": "usb_dmx", "teste_usb_dmx": True, "protocolo": "arquivo", "arquivo": arq})
cli_usb.aplicar({1: 255, 49: 128, 600: 9})
conferir("modo ensaio grava o quadro em arquivo", _json.load(open(arq))["canais"] == {"1": 255, "49": 128})
cli_usb.parar()


class _Porta:
    def __init__(self):
        self.escrito = []

    def write(self, dados):
        self.escrito.append(dados)


porta = _Porta()
u = dmx_usb.ClienteUsbDmx("enttec_pro", abrir=lambda: porta, reenvio_segundos=0.1)
u.aplicar({1: 10})
_time.sleep(0.35)
u.parar()
pac = porta.escrito[0]
conferir("pacote Enttec Pro (label 6, 512 canais)", pac[:2] == b"\x7e\x06" and len(pac) == 518 and pac[-1] == 0xE7 and pac[5] == 10)
conferir("reenvia o quadro inteiro sozinho", len(porta.escrito) >= 3)
conferir("simulacao nunca usa USB-DMX", ponte._config["luzes"]["driver"] == "agente")

print("\n== estudio pelas rotas")
agir({"tipo": "luz_cena", "cena": "louvor"})
r = cli.post("/api/templo/estudio/aplicar", json={"intencoes": {"cortina": {"cor": "verde"}}}, headers=H)
conferir("sem modo real, nada vai para a luz", r.status_code == 409)
r = cli.post("/api/templo/estudio/real", json={"ligar": True}, headers=H)
conferir("modo real pede confirmacao", r.status_code == 409 and r.get_json().get("confirmar"))
ponte._estado_do_culto.ir("culto")
r = cli.post("/api/templo/estudio/real", json={"ligar": True, "confirmado": True}, headers=H)
conferir("modo real durante o culto pede outra confirmacao", r.status_code == 409 and r.get_json().get("durante_culto"))
ponte._estado_do_culto.ir("preparacao")
r = cli.post("/api/templo/estudio/real", json={"ligar": True, "confirmado": True}, headers=H).get_json()
conferir("modo real ligado com prazo", r.get("real") and r.get("ate"))
antes = dict(ponte._contexto["luzes"].retrato()["canais"])
r = cli.post("/api/templo/estudio/aplicar", json={"intencoes": {"cortina": {"cor": "verde"}}}, headers=H).get_json()
depois = ponte._contexto["luzes"].retrato()["canais"]
conferir("aplica partindo do quadro no ar (barra igual)", r.get("ok") and all(depois.get(k) == antes.get(k) for k in ("17", "18", "33")), r)
conferir("o operador ve que esta ajustado", cli.get("/api/operador").get_json()["operador"]["luz_ajustes"]["ajustado"])
conferir("intencoes tortas dao 400", cli.post("/api/templo/estudio/aplicar", json={"intencoes": ["x"]}, headers=H).status_code == 400)
agir({"tipo": "luz_ajustar", "grupo": "cortina", "intensidade": 20})
ponte._acao_do_painel({"tipo": "cena_luz", "cena": "pregacao"}, "local")
conferir("trocar a cena por outro caminho descarta o ajuste antigo", ponte._luz_ajuste["quadro"] is None and ponte._quadro_no_ar() is not None)
cli.post("/api/templo/estudio/real", json={"ligar": False}, headers=H)
r = cli.post("/api/templo/estudio/salvar-cena", json={"nome": "verde-estudio", "base": "louvor", "intencoes": {"barra": {"cor": "verde"}},
                                                     "movimento": "respiro"}, headers=H).get_json()
conferir("salvar cena do estudio (prévia, sem modo real)", r.get("ok") and "verde-estudio" in ponte._contexto["looks"], r)
print("\n== editar cena por grupo (mesa redesenhada)")
lidos = {x["id"]: x for x in cli.get("/api/templo/cena/louvor").get_json()["grupos"]}
conferir("a cena e lida por grupo do config", set(lidos) == set(grupos) and all("intensidade" in x for x in lidos.values()), lidos)
conferir("o /api/templo lista os grupos de luz", {x["id"] for x in cli.get("/api/templo").get_json()["grupos_luz"]} == set(grupos))
look_antes = dict(ponte._contexto["looks"]["louvor"])
r = cli.post("/api/templo/estudio/salvar-cena", json={"nome": "louvor-verde", "base": "louvor", "ajustes": {"cortina": {"cor": "#00ff28", "intensidade": 50}}}, headers=H).get_json()
nova = ponte._contexto["looks"]["louvor-verde"]
c = grupos["cortina"]
b0 = c["bases"][0]
conferir("salvar como nova muda so a cortina", r.get("ok") and int(nova.get(b0 + c["brilho"], 0)) == 128
         and int(nova.get(b0 + c["paleta"][1], 0)) == 255, r)
outros = [k for k in set(look_antes) | set(nova) if int(look_antes.get(k, 0) or 0) != int(nova.get(k, 0) or 0)
          and not any(int(k) - b in range(0, 9) for b in c["bases"])]
conferir("os canais fora da cortina ficam iguais", outros == [], outros)
conferir("a cena de partida fica intacta", ponte._contexto["looks"]["louvor"] == look_antes)
r = cli.post("/api/templo/estudio/salvar-cena", json={"nome": "louvor", "base": "louvor", "ajustes": {"cortina": {"intensidade": 10}}}, headers=H)
conferir("salvar por cima pede confirmacao (e nao grava)", r.status_code == 409 and ponte._contexto["looks"]["louvor"] == look_antes)
r = cli.post("/api/templo/estudio/salvar-cena", json={"nome": "do-zero", "base": "", "do_zero": True, "ajustes": {"barra": {"intensidade": 50}}}, headers=H).get_json()
zero = {int(k): int(v) for k, v in ponte._contexto["looks"]["do-zero"].items() if int(v)}
conferir("cena do zero: so a barra acende, branca a 50%", r.get("ok") and zero and all(any(k - b in range(0, 4) for b in grupos["barra"]["bases"]) for k in zero)
         and max(zero.values()) == 128, zero)
b1 = grupos["barra"]["bases"][0]
r = cli.post("/api/templo/estudio/salvar-cena", json={"nome": "do-zero", "base": "do-zero", "ajustes": {"barra": {"intensidade": 50}}, "confirmado": True}, headers=H)
conferir("forca da barra e final (50% de novo nao vira 25%)", r.status_code == 200 and max(int(ponte._contexto["looks"]["do-zero"].get(b1 + o, 0)) for o in range(4)) == 128)
r = cli.post("/api/templo/estudio/salvar-cena", json={"nome": "apagar", "base": "louvor"}, headers=H)
conferir("nao sobrescreve a cena do apagao", r.status_code == 400)
r = cli.post("/api/templo/estudio/salvar-cena", json={"nome": "x", "base": "louvor", "ajustes": {"fantasma": {"cor": "#ff0000"}}}, headers=H)
conferir("grupo desconhecido da 400", r.status_code == 400 and "x" not in ponte._contexto["looks"])
r = cli.post("/api/templo/estudio/salvar-cena", json={"nome": "x-estrobo", "base": "louvor", "movimento": "estrobo"}, headers=H)
conferir("estrobo nao vira movimento de cena (e a cena nao e gravada)", r.status_code == 400 and "x-estrobo" not in ponte._contexto["looks"])
cod, corpo = agir({"tipo": "luz_cena", "cena": "verde-estudio"})
conferir("cena com movimento padrao liga o movimento", cod == 200 and ponte._contexto["movimento"].atual() == "respiro", corpo)
r = cli.post("/api/templo/estudio/calibrar", json={"id": teto["id"], "pontos": [{"x": 0, "y": 0, "pan": 1, "tilt": 1}]}, headers=H)
conferir("calibrar com poucos pontos e recusado", r.status_code == 400)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
