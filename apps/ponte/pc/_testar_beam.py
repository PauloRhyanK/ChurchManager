"""Testes do beam HB 230 7R (canais 209-228). Sem luz real:

    python _testar_beam.py
"""

import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import apresentacao, beam, dmx_usb, luzes, seguidor   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe and not condicao else ""))
    if not condicao:
        FALHAS.append(nome)


class Relogio:
    t = 100.0

    def __call__(self):
        return self.t


AREA = {"esquerda": 150, "direita": 100, "alto": 60, "baixo": 120}      # esquerda = pan maior: aparelho espelhado


def novo(ligar=True, area=AREA):
    r = Relogio()
    m = beam.MotorBeam(r)
    c = beam.Controle(os.path.join(tempfile.mkdtemp(), "_beam.json"), m, r)
    if ligar:
        c.ligar(True)
    if area:
        c.guardar_area(area)
    return r, m, c


HISTORICO = []


def rodar(r, m, seg, passo=1 / 30.0):
    """Avanca o relogio e devolve todos os quadros."""
    quadros = []
    for _ in range(int(round(seg / passo))):
        r.t += passo
        quadros.append(m.canais())
    HISTORICO.extend(quadros)
    return quadros


def pan(q):
    return q[beam.PAN] + q[beam.PAN_FINO] / 256.0


def tilt(q):
    return q[beam.TILT] + q[beam.TILT_FINO] / 256.0


def aberto(q):
    return q[beam.OBTURADOR] == beam.ABERTO


print("\n== tabela de canais")
e = beam.normalizar({})
conferir("branco e sem gobo ficam no branco", beam.canais_do_efeito(e)[:4] == [2, 0, 0, 2])
for n in range(1, 15):
    v = beam.canais_do_efeito(beam.normalizar({"cor": n}))[beam.COR]
    if not 10 * n <= v <= 10 * n + 4:
        conferir("cor {} inteira, sem meia cor".format(n), False, v)
conferir("a ultima cor nao cai na roda girando", beam.canais_do_efeito(beam.normalizar({"cor": 14}))[0] < 150)
conferir("gobo 17 fixo fica em 85-89", 85 <= beam.canais_do_efeito(beam.normalizar({"gobo": 17}))[beam.GOBO] <= 89)
conferir("gobo 17 tremendo fica em 251-255", 251 <= beam.canais_do_efeito(beam.normalizar({"gobo": 17, "gobo_modo": "tremendo"}))[beam.GOBO] <= 255)
conferir("gobo 1 tremendo comeca em 171", 171 <= beam.canais_do_efeito(beam.normalizar({"gobo": 1, "gobo_modo": "tremendo"}))[beam.GOBO] <= 175)
s = beam.canais_do_efeito(beam.normalizar({"prisma": "girando", "frost": True}))
conferir("prisma girando e frost", s[beam.PRISMA] >= 128 and 128 <= s[beam.PRISMA_GIRO] <= 190 and s[beam.FROST] >= 128)

print("\n== lixo da rede nao passa")
e = beam.normalizar({"pan": "x", "tilt": float("nan"), "forca": 900, "cor": 99, "mov": "estrobo", "reset": 1, "cor_gira": "sim"})
conferir("valores dentro da faixa", e["pan"] == 128 and e["tilt"] == 128 and e["forca"] == 100 and e["cor"] == 14 and e["mov"] == "parado")
conferir("chave estranha some", "reset" not in e and e["cor_gira"] is False)
conferir("area invalida vira None", beam.ler_area({"pan": [1], "tilt": [2, 3]}) is None and beam.ler_area({"pan": [5, 5], "tilt": [2, 9]}) is None)
conferir("proteger zera 209-228 e so eles", beam.proteger({208: 9, 209: 9, 223: 255, 224: 50, 229: 9}) == {208: 9, 209: 0, 223: 0, 224: 0, 229: 9})

print("\n== desligado e sem area")
r, m, c = novo(ligar=False, area=None)
conferir("desligado nao escreve nada", not m.ativo() and c.para_o_fio() is None)
c.ligar(True)
try:
    c.mudar({}, aberto=True)
    conferir("sem area nao abre", False)
except beam.ErroBeam:
    conferir("sem area nao abre", True)
m.definir({"estado": {}, "aberto": True, "area": None})
conferir("sem area o motor tambem recusa", not any(aberto(q) for q in rodar(r, m, 8)))

print("\n== abrir, trocar no escuro")
r, m, c = novo()
rodar(r, m, 6)
c.mudar({"pan": 110, "tilt": 70}, aberto=True, escuro=True)
q = rodar(r, m, 6)
conferir("abre no lugar certo", aberto(q[-1]) and abs(pan(q[-1]) - 110) < .1 and abs(tilt(q[-1]) - 70) < .1, (pan(q[-1]), tilt(q[-1])))
conferir("os dois dimmers juntos", q[-1][beam.DIMMER] == q[-1][beam.DIMMER2] == 204, q[-1])
c.mudar({"pan": 145, "tilt": 110}, escuro=True)
q = rodar(r, m, 5)
varridos = [x for x in q if aberto(x) and 112 < pan(x) < 143]
conferir("nao varre o salao aberto", not varridos and aberto(q[-1]) and not aberto(q[5]), len(varridos))
c.mudar({"pan": 120, "tilt": 100})
q = rodar(r, m, 3)
conferir("arrastar com o feixe aberto nao pisca", all(aberto(x) for x in q) and abs(pan(q[-1]) - 120) < .1)
conferir("e anda sem tranco", max(abs(pan(a) - pan(b)) for a, b in zip(q, q[1:])) < 2)

print("\n== cerca da area")
c.mudar({"pan": 255, "tilt": 0})
q = rodar(r, m, 4)
conferir("pedido fora para na borda", abs(pan(q[-1]) - 150) < .1 and abs(tilt(q[-1]) - 60) < .1)
for mov in ("circulo", "pendulo", "entre"):
    c.mudar({"mov": mov, "pan": 149, "tilt": 118, "tamanho": 100, "velocidade": 100, "de": {"pan": 0, "tilt": 0}, "ate": {"pan": 255, "tilt": 255}}, aberto=True)
    q = rodar(r, m, 30)
    foras = [x for x in q if aberto(x) and not (100 <= pan(x) <= 150.01 and 60 <= tilt(x) <= 120.01)]
    conferir(mov + " nunca sai da area", not foras, len(foras))
    conferir(mov + " anda", max(pan(x) for x in q[-300:]) - min(pan(x) for x in q[-300:]) > 5)
c.parar_movimento()
rodar(r, m, 3)
q = rodar(r, m, 1)
conferir("parar movimento para e segue aberto", aberto(q[-1]) and pan(q[0]) == pan(q[-1]))

print("\n== fechar")
antes = pan(q[-1])
c.fechar()
q = rodar(r, m, 2)
conferir("fecha no primeiro quadro e guarda a posicao", not aberto(q[0]) and q[0][beam.DIMMER] == 0 and abs(pan(q[-1]) - antes) < .1)

print("\n== cenas")
c.mudar({"pan": 110, "tilt": 70, "cor": 3, "forca": 90, "mov": "parado"}, aberto=True)
ef = c.salvar("efeitos", "Anjo")
rodar(r, m, 5)
conferir("cena sem beam fecha", c.da_cena(None) is None and not c.aberto)
rodar(r, m, 1)
conferir("cena com efeito abre, com a forca da cena", c.da_cena({"efeito": ef["id"], "forca": 50}) is None and c.aberto and c.d["estado"]["forca"] == 50)
q = rodar(r, m, 5)
conferir("chega na luz", aberto(q[-1]) and 30 <= q[-1][beam.COR] <= 34 and q[-1][beam.DIMMER] == 128, q[-1])
c.da_cena({"efeito": ef["id"], "forca": 60})
conferir("mesma cena de novo nao pisca", all(aberto(x) for x in rodar(r, m, 1)))
conferir("efeito apagado avisa e fecha", c.da_cena({"efeito": "00000000", "forca": 60}) and not c.aberto)
conferir("pedido de cena e limpo", beam.pedido_de_cena({"efeito": ef["id"], "forca": 900, "x": 1}) == {"efeito": ef["id"], "forca": 100}
         and beam.pedido_de_cena({"efeito": "../x"}) is None and beam.pedido_de_cena(None) is None)
try:
    c.salvar("efeitos", "anjo")
    conferir("nome repetido recusado", False)
except beam.ErroBeam:
    conferir("nome repetido recusado", True)

print("\n== marcar a area")
conferir("lados trocados viram area certa", beam.ler_area({"pan": [AREA["esquerda"], AREA["direita"]], "tilt": [60, 120]}) == {"pan": [100, 150], "tilt": [60, 120]})
try:
    c.guardar_area({"esquerda": 1, "direita": 1, "alto": 0, "baixo": 9})
    conferir("area pequena demais recusada", False)
except beam.ErroBeam:
    conferir("area pequena demais recusada, e a antiga fica", c.d["area"] == {"pan": [100, 150], "tilt": [60, 120]})
r, m, c = novo(area=None)
c.mirar(200, 200)
for _ in range(6):
    q = rodar(r, m, 1)
    c.mirar()
conferir("mira em 30% e parada, sem cerca", aberto(q[-1]) and q[-1][beam.DIMMER] == round(255 * .30) and abs(pan(q[-1]) - 200) < .1, q[-1])
c.mirar(200, 200, 10)
q = rodar(r, m, 1)
conferir("a tela escolhe 10%", aberto(q[-1]) and q[-1][beam.DIMMER] == round(255 * .10), q[-1][beam.DIMMER])
c.mirar(200, 200, 100)
q = rodar(r, m, 1)
conferir("mira nunca passa de 60%", q[-1][beam.DIMMER] == round(255 * .60), q[-1][beam.DIMMER])
c.mirar(200, 200, "x")
conferir("força inválida: 30%", c.d["estado"]["forca"] == 30)
q = rodar(r, m, beam.PRAZO_DA_MIRA + 1)
conferir("sem noticia da tela, fecha sozinha", not aberto(q[-1]) and not c.para_o_fio()["aberto"])
c.mirar(200, 200)
c.guardar_area(AREA)
q = rodar(r, m, 6)
conferir("guardar a area fecha e volta para dentro", not aberto(q[-1]) and 100 <= pan(q[-1]) <= 150 and not c.mirando())
conferir("nasce a posicao Centro", [p["nome"] for p in c.d["posicoes"]] == ["Centro"])

print("\n== guarda e relê")
c.rotular("cores", 3, {"hex": "#FF0000"})
c.conferir("cores", True)
de_novo = beam.Controle(c._caminho, None, r)
conferir("volta igual, e fechado", de_novo.d["ligado"] and de_novo.d["area"] == c.d["area"] and de_novo.d["cores"] == {"3": "#ff0000"} and not de_novo.aberto)
with open(c._caminho, "w") as arq:
    arq.write("{lixo")
conferir("arquivo estragado nao derruba a Ponte", beam.Controle(c._caminho).d["ligado"] is False)

print("\n== desligar")
r, m, c = novo()
c.mudar({}, aberto=True)
rodar(r, m, 6)
c.ligar(False)
q = rodar(r, m, 2)
conferir("fecha na hora e depois larga os canais", not aberto(q[0]) and q[-1] == [0] * 20 and not m.ativo())

print("\n== saida dos drivers e seguidor")


class Movimento:
    atual = "parado"

    def ativo(self):
        return False

    def canais_de_cabeca(self):
        return [112, 113]

    def escolher(self, modo):
        return modo


agente = luzes.ClienteAgente()
agente.aplicar({1: 10, 210: 105, 223: 255, 224: 50})
conferir("cena nao escreve nos canais do beam (agente)", agente.retrato()["canais"] == {"1": 10}, agente.retrato())
r, m, c = novo()
usb = dmx_usb.ClienteUsbDmx("arquivo", modulador=beam.Saida(Movimento(), m))
usb.parar()
usb.aplicar({n: 200 for n in range(1, 513)})
q = usb._ultimo_enviado
conferir("nem no USB-DMX, com o motor ligado", q[207] == 200 and q[228] == 200 and q[209] == 0 and q[222] == q[223] == 0, list(q[208:228]))
c.mudar({"pan": 110, "tilt": 70}, aberto=True, escuro=True)
for _ in range(200):
    r.t += 1 / 30
    usb._enviar()
conferir("o feixe sai no fio certo", usb._ultimo_enviado[209] == 105 and usb._ultimo_enviado[217] == 110 and usb._ultimo_enviado[219] == 70, list(usb._ultimo_enviado[208:228]))
c.ligar(False)
usb._enviar()
conferir("desligar fecha no fio", usb._ultimo_enviado[209] == 0)

r, m, c = novo()
som_motor = beam.MotorBeam(r)
som = seguidor.Seguidor("http://x", agente, Movimento(), beam=som_motor, aviso=lambda *a: None)
c.mudar({}, aberto=True)
corpo = {"versao": 1, "canais": {"1": 5, "224": 50}, "modo": "parado", "beam": c.para_o_fio()}
som._aplicar(corpo)
v = agente.retrato()["versao"]
q = rodar(r, som_motor, 6)
conferir("seguidor abre o beam", aberto(q[-1]))
c.mudar({"cor": 4})
som._aplicar(dict(corpo, beam=c.para_o_fio()))
conferir("mexer no beam nao reaplica a cena", agente.retrato()["versao"] == v and 40 <= som_motor.canais()[0] <= 44 and som._agil)
som._aplicar(dict(corpo, beam={"estado": {"mov": "circulo", "pan": 1e9}, "aberto": "sim", "area": {"pan": [0, "x"]}}))
conferir("pedido estranho fecha", not aberto(rodar(r, som_motor, 1)[0]))
som._aplicar({"versao": 1, "canais": {"1": 5}, "modo": "parado"})
conferir("principal sem beam larga os canais", rodar(r, som_motor, 2)[-1] == [0] * 20)

print("\n== servidor")
import app as ponte   # noqa: E402

ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(dict(ponte._config, luzes={"driver": "agente"}))
ponte._contexto["looks"] = {"com": {"1": 50}, "sem": {"1": 60}}
ponte._config["_isolado"] = False
cli, H = ponte.app.test_client(), {"X-Ponte-Operador": "1"}


def post(acao, corpo=None, **kw):
    return cli.post("/api/beam/" + acao, json=corpo or {}, headers=H, **kw)


def fio(sabe="estudio,seguir,beam"):
    return cli.get("/api/luz/quadro?sabe=" + sabe, environ_base={"REMOTE_ADDR": "10.0.0.9"}).get_json()


conferir("paginas abrem", all(cli.get(u).status_code == 200 for u in ("/beam", "/beam.js", "/beam.css")))
conferir("de fora, sem parear, recusa", cli.get("/api/beam", environ_base={"REMOTE_ADDR": "10.1.1.1"}).status_code == 403
         and post("ligar", {"ligar": True}, environ_base={"REMOTE_ADDR": "10.1.1.1"}).status_code == 403)
conferir("escrita sem a marca do painel recusa", cli.post("/api/beam/ligar", json={"ligar": True}).status_code == 403)
conferir("desligado nao abre nem vai no fio", post("mudar", {"aberto": True}).status_code == 409 and "beam" not in fio())
post("ligar", {"ligar": True})
conferir("sem area nao abre", post("mudar", {"aberto": True}).status_code == 409)
conferir("marcar a area", post("area", {"lados": AREA}).status_code == 200)
conferir("acao desconhecida", post("reset").status_code == 400 and post("salvar", {"tipo": "x"}).status_code == 400)
post("mudar", {"estado": {"cor": 5, "pan": 110, "tilt": 70, "mov": "circulo"}, "aberto": True})
ef = post("salvar", {"tipo": "efeito", "nome": "Estrela"}).get_json()["efeitos"][0]
conferir("PC do som novo recebe a chave, aberto", fio()["beam"]["aberto"] is True and "210" not in fio()["canais"])
conferir("e a tela sabe que ele esta pronto", cli.get("/api/beam").get_json()["som"] == "pronto")
retr = cli.get("/api/beam").get_json()
conferir("a tela recebe o endereco em uso do Beam (209 e 20 canais)", retr.get("base") == 209 and retr.get("canais") == 20,
         (retr.get("base"), retr.get("canais")))
beam.usar_endereco(300, 20)
try:
    conferir("Beam movido pelo cadastro: a tela mostra 300", cli.get("/api/beam").get_json().get("base") == 300)
finally:
    beam.usar_endereco(209, 20)

velho = ponte._contexto["beam_fio_antigo"]
velho._t = r
quadros = []
for _ in range(40):
    r.t += .25
    quadros.append(fio("estudio,seguir"))
conferir("PC do som antigo recebe o feixe parado nos canais", quadros[-1]["canais"].get("210") == 105 and "beam" not in quadros[-1]
         and quadros[-1]["canais"].get("218") == quadros[-5]["canais"].get("218") == 110, {k: x for k, x in quadros[-1]["canais"].items() if int(k) > 208})
conferir("e a tela avisa", cli.get("/api/beam").get_json()["som"] == "antigo")

ponte._contexto["looks"] = {"com": {"1": 50}, "sem": {"1": 60}}
with open(ponte.CAMINHO_CENAS_META, "w") as arq:
    arq.write('{"com": {"beam": {"efeito": "%s", "forca": 40}}}' % ef["id"])
controle = ponte._contexto["beam"]


def acao(**dados):
    return cli.post("/api/operador/acao", json=dict(dados, id_comando="t{}".format(id(dados))), headers=H)


cli.post("/api/luz/cena/sem")
conferir("cena sem beam fecha", not controle.aberto)
cli.post("/api/luz/cena/com")
conferir("cena com beam abre na forca dela", controle.aberto and controle.d["estado"]["forca"] == 40)
conferir("o efeito salvo nao muda", controle.efeito_de(ef["id"])["estado"]["forca"] == 80)
ponte.executar({"nome": "x", "passos": [{"luzes": "sem"}]}, ponte._contexto)
conferir("passo de cue fecha", not controle.aberto)
x = acao(tipo="luz_cena", cena="com")
conferir("cena pelo operador abre", x.status_code == 200 and controle.aberto, x.get_json())
conferir("movimento do culto nao mexe no beam", acao(tipo="modo_luz", modo=next(
    z["id"] for z in ponte._contexto["movimento"].catalogo() if not z["perigoso"] and z["id"] != "parado")).status_code == 200 and controle.aberto)
acao(tipo="modo_luz", modo="parado")
conferir("Parado fecha", not controle.aberto)
cli.post("/api/luz/cena/com")
acao(tipo="luz_apagar", confirmado=True)
conferir("apagar a luz fecha", not controle.aberto)
conferir("a mesa le o beam da cena", cli.get("/api/templo/cena/com").get_json()["beam"] == {"efeito": ef["id"], "forca": 40})

print("\n== teatro")
ad = ponte._AdaptadoresReais()
conferir("GO com beam abre", ad.beam({"efeito": ef["id"], "forca": 55}, {})["estado"] == "enviado" and controle.aberto)
conferir("GO sem beam fecha", ad.beam(None, {})["estado"] == "ok" or not controle.aberto)
conferir("fechou mesmo", not controle.aberto)
conferir("efeito que sumiu nao derruba o GO", ad.beam({"efeito": "00000000", "forca": 5}, {})["estado"] == "pendente")
projeto = {"cues": [{"id": "1", "nome": "a", "look": "L"}], "looks": {"L": {"id": "L"}}}
p = apresentacao.luz_da_cena(projeto, "1", {"beam": {"efeito": ef["id"], "forca": 30, "x": 1}})
conferir("a cena guarda o beam so dela", p["looks"]["1-luz"]["beam"] == {"efeito": ef["id"], "forca": 30} and "beam" not in p["looks"]["L"])
p = apresentacao.luz_da_cena(p, "1", {"fade_s": 2})
conferir("mudar outra coisa nao perde o beam", p["looks"]["1-luz"]["beam"]["forca"] == 30)
conferir("apagar o beam da cena", apresentacao.luz_da_cena(p, "1", {"beam": None})["looks"]["1-luz"]["beam"] is None)
controle.usar(ef["id"])
apresentacao.AdaptadoresSimulados({}).beam(None, {})
conferir("ensaio simulado nao toca no beam de verdade", controle.aberto)

print("\n== nunca, em nenhum quadro de todos os testes")
conferir("obturador so 0 ou 105", {q[beam.OBTURADOR] for q in HISTORICO} <= {0, beam.ABERTO})
conferir("nulo, macro, reset e lampada sempre 0", all(q[6] == q[13] == q[14] == q[15] == 0 for q in HISTORICO))
conferir("so bytes", all(isinstance(v, int) and 0 <= v <= 255 for q in HISTORICO for v in q), len(HISTORICO))

print()
print("FALHAS: {}".format(FALHAS) if FALHAS else "tudo certo ({} quadros)".format(len(HISTORICO)), flush=True)
os._exit(1 if FALHAS else 0)
