"""O mapa DMX v3 (ponte/mapa_luz.py): enderecos, traducao, travas. Offline."""

import copy
import json
import os
import shutil
import sys
import tempfile

import yaml

os.environ["PONTE_SIMULAR"] = "1"
RAIZ = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, RAIZ)

from ponte import apresentacao_luz, beam, luz_ajustes, luz_virtual, luzes, mapa_luz, mesa, rastreio, seguidor, templo  # noqa: E402
from ponte.movimento import Movimento  # noqa: E402

falhas = 0


def confere(nome, ok, detalhe=""):
    global falhas
    print(("  ok    " if ok else "  FALHA ") + nome + ("" if ok else "  -> " + str(detalhe)[:300]))
    falhas += 0 if ok else 1


EXEMPLO = yaml.safe_load(open(os.path.join(RAIZ, "config.exemplo.yaml"), encoding="utf-8"))
ANTIGOS = {
    "cortina": {"bases": [49, 65, 81, 97], "brilho": 0, "obturador": 1},
    "teto": {"bases": [113, 129, 145], "pan": 0, "tilt": 1, "obturador": 2},
    "barra": {"bases": [17, 33], "cores": [0, 1, 2, 3]},
}
SANEAMENTO = {"sempre_zero": [50, 66, 121], "so_estes_valores": {115: [0, 255], 131: [0, 255], 147: [0, 255]}}
VELHA = {1: 10, 4: 200, 17: 100, 18: 50, 36: 80, 49: 255, 50: 90, 53: 255, 65: 120, 105: 255, 113: 100, 114: 140, 115: 255,
         116: 255, 129: 30, 131: 190, 121: 170, 400: 7}
tmp = tempfile.mkdtemp()

print("[1] config de cada PC")
solto = {"grupos_de_luz": {"teto": {"bases": [300, 310], "pan": 0, "tilt": 1}}}
confere("igreja com outros enderecos nao muda", mapa_luz.adaptar_config(copy.deepcopy(solto)) == solto and not mapa_luz.ativo())
confere("sem o mapa, nenhuma trava extra", mapa_luz.seguro(66, 90) == 90)
som = mapa_luz.adaptar_config({"seguidor": {"ativo": True, "saneamento": copy.deepcopy(SANEAMENTO)}})
confere("PC do som sem grupos e reconhecido", mapa_luz.ativo() and som["grupos_de_luz"]["teto"]["bases"][5] == 193)
confere("a protecao antiga sai", som["seguidor"]["saneamento"] == {})
cfg = mapa_luz.adaptar_config({"grupos_de_luz": copy.deepcopy(ANTIGOS), "looks": {"velha": dict(VELHA)},
                               "movimentos": copy.deepcopy(EXEMPLO["movimentos"]), "seguir": {"nomes": {113: "T2+T3"}}})
confere("grupos novos, um endereco por luz", [len(cfg["grupos_de_luz"][g]["bases"]) for g in ("cortina", "teto", "barra", "frente")] == [4, 6, 6, 3])
confere("cena do config traduzida", cfg["looks"]["velha"][241] == 255)
confere("de novo nao traduz outra vez", mapa_luz.adaptar_config(copy.deepcopy(cfg))["looks"] == cfg["looks"])
confere("config de exemplo ja vem no mapa novo", all(EXEMPLO["grupos_de_luz"][g]["bases"] == d["bases"] for g, d in mapa_luz.GRUPOS.items()))
confere("exemplo igual ao modulo", all(EXEMPLO["grupos_de_luz"][g] == d for g, d in mapa_luz.GRUPOS.items()), EXEMPLO["grupos_de_luz"])

print("[2] enderecos")
todos = [b + i for g, d in mapa_luz.GRUPOS.items() for b in d["bases"] for i in range(mapa_luz.TAMANHO[g])]
todos += list(range(beam.BASE, beam.BASE + beam.CANAIS))
confere("nenhum canal com dois donos", len(todos) == len(set(todos)))
confere("beam em 209, 20 canais", (beam.BASE, beam.CANAIS) == (209, 20))

print("[3] cena antiga -> nova")
n = mapa_luz.traduzir(VELHA)
confere("frente nas tres", [n[b + 3] for b in (1, 17, 33)] == [200] * 3)
confere("fixas: a cor e a forca, sem dimmer (17/12)", (n[49], n[50], n[51], n[53]) == (100, 50, 0, 0) and n[79] == 100, n)
confere("F5 e F6 vieram do bloco 33", (n[89], n[92], n[102]) == (0, 80, 80))
confere("cortina mudou de lugar", n[241] == 255 and n[245] == 255 and n[251] == 120)
confere("estrobo antigo nao vem", n[242] == 0)
confere("T2 e T3 iguais ao bloco 113", all((n[b], n[b + 2], n[b + 5], n[b + 6]) == (100, 140, 255, 255) for b in (129, 145)))
confere("T1 e T6 sem o estrobo do bloco 129", all((n[b], n[b + 5]) == (30, 0) for b in (113, 193)))
confere("o 255 no canal 105 da Abertura nao vira estrobo da F6", n.get(105) == 0)
confere("reset nunca", all(n.get(b + 13, 0) == 0 for b in mapa_luz.GRUPOS["teto"]["bases"]))
confere("aparelho desconhecido fica onde estava", n[400] == 7)
confere("cena que so cita a cortina nao mexe no resto", set(mapa_luz.traduzir({49: 10})) == {241})
confere("cena apagada continua apagada", not any(mapa_luz.traduzir({c: 0 for c in range(1, 513)}).values()))

print("[4] travas")
pedido = luzes.validar({c: 180 for c in range(1, 513)})
travados = [b + d for b in mapa_luz.GRUPOS["barra"]["bases"] for d in (6, 7, 8)] + \
           [b + d for b in mapa_luz.GRUPOS["teto"]["bases"] for d in (5, 10, 11, 12, 13)] + \
           [b + d for b in mapa_luz.GRUPOS["cortina"]["bases"] for d in (1, 2, 3)] + list(range(209, 229))
confere("travados em 0", all(pedido[c] == 0 for c in travados), [c for c in travados if pedido[c]])
confere("cor e forca passam", pedido[49] == 180 and pedido[119] == 180 and pedido[245] == 180)
confere("obturador aberto passa", luzes.validar({118: 255})[118] == 255 and luzes.validar({118: 90})[118] == 90)

print("[5] luz por luz")
grupos = cfg["grupos_de_luz"]


def q(base, ajustes):
    return luz_ajustes.quadro(base, grupos, luz_ajustes.completar(base, grupos, ajustes))


so = q({}, {"T3": {"cor": "#ff0000", "intensidade": 100}})
confere("T3 acende sozinha e abre", so[151] == 255 and so[150] == 255 and not any(v for c, v in so.items() if not 145 <= c <= 158))
um = q(n, {"F2": {"cor": "#0000ff", "intensidade": 40}})
confere("F2 muda, as outras nao", um[61] == 102 and not um[59] and {c: v for c, v in um.items() if not 59 <= c <= 67 and v} ==
        {c: v for c, v in n.items() if not 59 <= c <= 67 and v})
misto = q({}, {"barra": {"cor": "#00ff00", "intensidade": 50}, "F1": {"intensidade": 100}})
confere("a luz vence o grupo", not misto[49] and misto[50] == 255 and misto[60] == 128)
cores = q({}, {"T1": {"cor": "#ff0000", "intensidade": 100}, "T2": {"cor": "#0000ff", "intensidade": 100}})
menos = q(cores, {"teto": {"intensidade": 50}})
confere("forca do grupo mantem a cor de cada uma", menos[119] == 128 and menos[137] == 128 and menos[121] == 0 and menos[135] == 0)
confere("trocar so a cor mantem a forca", q(menos, {"T1": {"cor": "#00ff00"}})[120] == 128 and q(cores, {"teto": {"intensidade": 50}, "T1": {"cor": "#00ff00"}})[120] == 128)
confere("T a 0% fecha", q(cores, {"T1": {"intensidade": 0}})[118] == 0)
lido = {x["id"]: x for x in luz_ajustes.ler(um, grupos)}
confere("le cada luz", [l["id"] for l in lido["barra"]["luzes"]] == ["F1", "F2", "F3", "F4", "F5", "F6"] and lido["barra"]["luzes"][1]["cor"] == "#0000ff")
j = luz_ajustes.juntar({"F1": {"cor": "#111111", "intensidade": 5}}, grupos, "barra", {"cor": "#ffffff"})
confere("mexer no grupo desfaz so o que mudou", j == {"F1": {"intensidade": 5}, "barra": {"cor": "#ffffff"}})

print("[6] movimentos")
motor = Movimento(grupos, cfg["movimentos"])
cena = bytearray(512)
for c, v in q({}, {g: {"cor": "#ffffff", "intensidade": 80, **({"pan": 128, "tilt": 128} if g == "teto" else {})} for g in grupos}).items():
    cena[c - 1] = v
for m in motor.catalogo():
    motor.escolher(m["id"])
    quadros = [motor.aplicar(bytearray(cena), p * 0.11) for p in range(200)]
    confere(m["id"] + ": frente parada, programas e reset em 0",
            all(x[:49 - 1] == cena[:48] and not any(x[b + d - 1] for b in grupos["teto"]["bases"] for d in (10, 11, 12, 13)) for x in quadros))
    piscou = any(135 <= x[b + 4] < 240 for x in quadros for b in grupos["teto"]["bases"]) or \
        any(x[b] for x in quadros for b in grupos["cortina"]["bases"]) or any(x[b + 5] for x in quadros for b in grupos["barra"]["bases"])
    confere(m["id"] + ": estrobo so no perigoso", piscou == m["perigoso"])
    confere(m["id"] + ": os pares giram juntos", all(x[112] == x[192] and x[128] == x[144] and x[160] == x[176] for x in quadros))
motor.escolher("parado")

print("[7] arquivos da mesa")
mesa.CAMINHO_LOOKS, mesa.CAMINHO_PATCH = os.path.join(tmp, "looks.yaml"), os.path.join(tmp, "patch.yaml")
yaml.safe_dump({"looks": {"a": VELHA}}, open(mesa.CAMINHO_LOOKS, "w"))
yaml.safe_dump({"canais": {49: "C1 brilho"}}, open(mesa.CAMINHO_PATCH, "w"))
confere("cena antiga lida no mapa novo", mesa.carregar_looks()["a"] == n)
confere("nome antigo do canal nao engana", mesa.carregar_patch()[49] == "F1 vermelho")
mesa.salvar_look("b", {49: 10})
confere("salvar guarda o arquivo antigo", os.path.exists(os.path.join(tmp, "looks.antes-do-mapa-v3.yaml")))
confere("e nao traduz duas vezes", {c: v for c, v in mesa.carregar_looks()["a"].items() if v} == {c: v for c, v in n.items() if v} and
        mesa.carregar_looks()["b"][49] == 10)
mesa.salvar_rotulo(49, "F1 dimmer")
confere("nome novo vale por cima", mesa.carregar_patch()[49] == "F1 dimmer" and mesa.carregar_patch()[50] == "F1 verde")

print("[8] PC do som e principal em versoes diferentes")


class Cliente:
    def aplicar(self, canais):
        self.canais = dict(canais)


cli = Cliente()
s = seguidor.Seguidor("http://127.0.0.1:1", cli)
s._aplicar({"versao": 1, "modo": "parado", "canais": {str(c): v for c, v in VELHA.items()}})
confere("principal antigo: o som traduz", cli.canais[241] == 255 and cli.canais[105] == 0)
s._aplicar({"versao": 1, "mapa": 3, "modo": "parado", "canais": {"49": 77}})
confere("principal atualizado: entra como veio", cli.canais[49] == 77 and cli.canais[241] == 0)

import app as ponte  # noqa: E402
ponte._config = ponte.carregar_config()
ponte._config["_isolado"] = False     # so a rota: nada aqui tem saida para a luz
ponte._contexto["luzes"] = luzes.ClienteAgente("PC do som")
ponte._contexto["movimento"] = Movimento(ponte._config["grupos_de_luz"], ponte._config["movimentos"])
cli_web = ponte.app.test_client()
de_fora = {"environ_base": {"REMOTE_ADDR": "192.168.0.50"}}
ponte._contexto["movimento"].escolher("lento")
antigo = cli_web.get("/api/luz/quadro?sabe=estudio,seguir,beam", **de_fora)
if antigo.status_code == 200:
    confere("PC do som antigo: recebe a luz parada", antigo.get_json()["modo"] == "parado")
    confere("e o painel acusa", ponte._som_com_mapa_antigo())
    novo = cli_web.get("/api/luz/quadro?sabe=estudio,seguir,beam,mapa3", **de_fora).get_json()
    confere("PC do som novo: recebe o movimento e o mapa", novo["modo"] == "lento" and novo["mapa"] == 3)
    confere("e o aviso some", not ponte._som_com_mapa_antigo())
else:
    confere("rota do quadro respondeu", False)

print("[9] medidas, teatro e modelo")
cam = os.path.join(tmp, "seguir.json")
json.dump({"fonte": "x", "luzes": {"113": [{"x": 0, "y": 0, "pan": 1, "tilt": 1}]}}, open(cam, "w"))
cal = rastreio.Calibracao(cam)
confere("calibracao antiga nao vale", cal.pontos(113) == [] and os.path.exists(cam + ".antes-do-mapa-v3"))
cal.acrescentar(113, .5, .5, 10, 20)
confere("a nova fica", len(rastreio.Calibracao(cam).pontos(113)) == 1)
pl = apresentacao_luz.plano({"barras": {"rgbw_0_255": [100, 0, 50, 0]}, "cortina": {"intensidade_pct": 50}}, grupos, None, None,
                            {"barras_bases": [17, 33], "cortina_bases": [49, 65, 81, 97], "teto_bases": [113, 129, 145]})
confere("pacote do teatro com enderecos antigos serve", not pl["patch_divergente"] and pl["canais"][49] == 100 and not pl["canais"][50]
        and pl["canais"][51] == 50 and abs(pl["canais"][241] - 128) < 2, pl)

print("[10] fixas conferidas na igreja (17/12/2026)")
confere("+5 a +8 sempre em 0", all(mapa_luz.seguro(49 + d, 200) == 0 for d in (5, 6, 7, 8)) and mapa_luz.seguro(53, 200) == 200)
confere("rotulos na ordem nova", [mapa_luz.rotulos()[49 + d] for d in range(5)] == ["F1 vermelho", "F1 verde", "F1 azul", "F1 branco", "F1 âmbar"])
confere("tipo do desenho sem dimmer", mapa_luz.canais_do_tipo("barra") == {"r": 0, "g": 1, "b": 2, "w": 3, "a": 4})
salvo = {"mapa_dmx": 3, "equipamentos": [{"id": "fixa-1", "tipo": "fixa-teto"}],
         "tipos_de_equipamento": [{"id": "fixa-teto", "canais": {"dimmer": 0, "estrobo": 6, "r": 1, "g": 2, "b": 3, "w": 4, "a": 5}}]}
certo = mapa_luz.adaptar_modelo(salvo)
confere("desenho ja salvo no v3 e corrigido", certo["tipos_de_equipamento"][0]["canais"] == {"r": 0, "g": 1, "b": 2, "w": 3, "a": 4}
        and "dimmer" not in certo["tipos_de_equipamento"][0]["capacidades"] and salvo["tipos_de_equipamento"][0]["canais"]["dimmer"] == 0)
confere("e corrigido uma vez so", mapa_luz.adaptar_modelo(certo) is certo)
copiado = {"grupos_de_luz": {"barra": {"bases": [49, 59, 69, 79, 89, 99], "brilho": 0, "obturador": 6, "paleta": [1, 2, 3, 4, 5]}}}
g = mapa_luz.adaptar_config(copiado)["grupos_de_luz"]["barra"]
confere("config copiado do catalogo: vale o testado", "brilho" not in g and "obturador" not in g and g["cores"] == [0, 1, 2, 3, 4], g)
mov = Movimento(mapa_luz.GRUPOS, {"m": {"nome": "m", "efeitos": [{"grupo": "barra", "tipo": "respirar", "periodo": 2.0, "minimo": 0.2}]}})
mov.escolher("m")
base_q = bytearray(512)
base_q[48:53] = bytes([200, 100, 0, 50, 20])
saida = [mov.aplicar(bytearray(base_q), t / 10) for t in range(20)]
confere("movimento escala as 5 cores juntas", len({x[48] for x in saida}) > 3 and all(x[52] <= 20 and x[53] == 0 for x in saida)
        and all(abs(x[48] / 200 - x[49] / 100) < 0.03 for x in saida if x[48]))
confere("teatro nao toca em obturador, pan e tilt", not set(pl["canais"]) & apresentacao_luz.canais_proibidos(grupos))
proj = {"mapeamento": {"zonas": {"plateia": {"canais": [49], "confirmado": True}}}}
mapa_luz.adaptar_projeto(mapa_luz.adaptar_projeto(proj))
confere("zona marcada pelo tecnico muda uma vez", proj["mapeamento"]["zonas"]["plateia"]["canais"] == [241])
modelo = json.load(open(os.path.join(RAIZ, "modelos", "templo-paraiso.json"), encoding="utf-8"))
confere("modelo da igreja valido", templo.validar(modelo) == [], templo.validar(modelo))
ends = {e["nome"]: e.get("vinculo") for e in modelo["equipamentos"] if e["tipo"] != "camera"}
confere("cada luz do desenho com o seu endereco", ends == {l: "dmx-{}".format(b) for g in mapa_luz.GRUPOS.values() for l, b in zip(g["luzes"], g["bases"])}, ends)
est = luz_virtual.estado_do_quadro(modelo, so)
confere("o desenho mostra so a T3 acesa", [i for i, e in est.items() if e.get("intensidade")] == ["teto-3"], est)
velho = copy.deepcopy(modelo)
velho.pop("mapa_dmx")
velho["vinculos"] = [{"id": "dmx-129", "adaptador": "dmx", "universo": 1, "endereco": 129}]
for e in velho["equipamentos"]:
    e["vinculo"] = "dmx-129" if e["id"] in ("teto-1", "teto-6") else None
novo = mapa_luz.adaptar_modelo(velho)
confere("desenho salvo antes ganha os enderecos", templo.validar(novo) == [] and
        {e["id"]: e.get("vinculo") for e in novo["equipamentos"]}["teto-6"] == "dmx-193", templo.validar(novo))

shutil.rmtree(tmp, ignore_errors=True)
print("\n{}".format("tudo certo" if not falhas else "{} falha(s)".format(falhas)))
sys.exit(1 if falhas else 0)
