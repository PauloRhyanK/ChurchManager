"""Testes dos momentos automaticos (passos novos das cues, desfazer, servidor):

    python _testar_momentos.py
"""

import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import cues, momentos   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def contexto_falso(vagas=None, falha_midia=None):
    """Contexto com funcoes que so gravam as chamadas."""
    chamadas = {"midia": [], "abrir": [], "play_pause": 0, "tela_preta": 0}
    vagas = vagas or {}

    def projetar_midia(tipo, ref, loop, contagem):
        if falha_midia:
            raise Exception(falha_midia)
        chamadas["midia"].append((tipo, ref, loop, contagem))
        return "{} projetado".format(tipo)

    def abrir_no_pc(endereco, tocar):
        chamadas["abrir"].append((endereco, tocar))
        return True, "aberto"

    def tecla_play_pause():
        chamadas["play_pause"] += 1

    def tela_preta():
        chamadas["tela_preta"] += 1

    ctx = {
        "vaga": lambda nome: vagas.get(nome),
        "projetar_midia": projetar_midia,
        "abrir_no_pc": abrir_no_pc,
        "tecla_play_pause": tecla_play_pause,
        "tela_preta": tela_preta,
    }
    return ctx, chamadas


def rodar(passos, ctx):
    return cues.executar({"passos": passos}, ctx)


print("\n== passos novos")

ctx, ch = contexto_falso()
r = rodar([{"midia": "video_pre_culto"}], ctx)
conferir("midia com vaga vazia fica pulado", r[0]["estado"] == "pulado" and r[0]["detalhe"] == "nada escolhido no Plano do dia", r[0])
conferir("rotulo da midia", r[0]["sistema"] == "Telão (mídia)", r[0]["sistema"])

ctx, ch = contexto_falso({"video_pre_culto": "video:Fundos/azul.mp4"})
r = rodar([{"midia": {"vaga": "video_pre_culto", "loop": True, "contagem": "culto"}}], ctx)
conferir("midia projeta tipo/ref/loop/contagem", ch["midia"] == [("video", "Fundos/azul.mp4", True, True)] and r[0]["estado"] == "ok", (ch["midia"], r[0]))

r = rodar([{"midia": "video_pre_culto"}], ctx)
conferir("loop e contagem padrao falsos", ch["midia"][-1] == ("video", "Fundos/azul.mp4", False, False), ch["midia"][-1])

ctx, ch = contexto_falso({"v": "imagem:Fundos/x.png", "ruim": "Fundos/x.png"})
rodar([{"midia": "v"}], ctx)
conferir("midia reconhece prefixo imagem", ch["midia"] == [("imagem", "Fundos/x.png", False, False)], ch["midia"])
r = rodar([{"midia": "ruim"}], ctx)
conferir("ref sem prefixo reconhecido da erro", r[0]["estado"] == "erro" and "formato" in r[0]["detalhe"], r[0])

ctx, ch = contexto_falso({"video_pre_culto": "video:a.mp4"}, falha_midia="arquivo não está na pasta do Holyrics")
r = rodar([{"midia": "video_pre_culto"}, {"abrir_painel": "plano"}], ctx)
conferir("falha da midia vira erro com o texto", r[0]["estado"] == "erro" and "arquivo não está na pasta do Holyrics" in r[0]["detalhe"], r[0])
conferir("passo seguinte ainda roda", r[1]["estado"] == "ok" and r[1].get("painel") == "plano", r[1])

r = rodar([{"abrir_painel": "foguete"}], ctx)
conferir("abrir_painel invalido da erro", r[0]["estado"] == "erro", r[0])
r = rodar([{"abrir_painel": "movimento"}], ctx)
conferir("abrir_painel movimento ok", r[0]["estado"] == "ok" and r[0]["painel"] == "movimento" and r[0]["sistema"] == "Painel", r[0])

ctx, ch = contexto_falso({"playlist_pos_culto": "spotify:playlist:abc"})
r = rodar([{"musica": {"vaga": "playlist_pos_culto", "acao": "tocar"}}], ctx)
conferir("musica tocar abre com tocar=True", ch["abrir"] == [("spotify:playlist:abc", True)] and r[0]["estado"] == "ok", (ch["abrir"], r[0]))
conferir("rotulo da musica", r[0]["sistema"] == "Música ambiente", r[0]["sistema"])
r = rodar([{"musica": {"vaga": "playlist_pos_culto", "acao": "pausar"}}], ctx)
conferir("musica pausar aperta play/pause uma vez", ch["play_pause"] == 1 and r[0]["estado"] == "ok", (ch["play_pause"], r[0]))
ctx2, ch2 = contexto_falso()
r = rodar([{"musica": {"vaga": "playlist_pos_culto", "acao": "tocar"}}], ctx2)
conferir("musica tocar com vaga vazia fica pulado", r[0]["estado"] == "pulado" and not ch2["abrir"], r[0])

ctx, ch = contexto_falso()
r = rodar([{"midia": {"vaga": "imagem_pos_culto", "senao": "tela_preta"}}], ctx)
conferir("midia vazia com senao tela_preta", ch["tela_preta"] == 1 and r[0]["estado"] == "ok" and r[0]["detalhe"] == "sem imagem: tela preta", (ch["tela_preta"], r[0]))

r = rodar([{"midia": "x"}, {"musica": {"vaga": "x", "acao": "tocar"}}], {})
conferir("sem vaga no contexto fica pulado", [p["estado"] for p in r] == ["pulado", "pulado"], r)

print("== criticos e desfazer")
obs = lambda t, **d: {"obs": {"requestType": t, "requestData": d}}
cena = obs("SetCurrentProgramScene", sceneName="x")
holy = {"holyrics": {"action": "SetF10", "payload": {"enable": True}}}
normais, criticos = momentos.separar([cena, obs("StartStream"), obs("StartRecord"), holy])
conferir("separar 2 normais e 2 criticos na ordem", normais == [cena, holy] and criticos == [obs("StartStream"), obs("StartRecord")], (normais, criticos))
conferir("pergunta de comecar", momentos.pergunta(criticos) == "Começar transmissão e gravação?", momentos.pergunta(criticos))
conferir("pergunta de parar", momentos.pergunta([obs("StopStream"), obs("StopRecord")]) == "Parar transmissão e gravação?")
conferir("pergunta da luz", momentos.pergunta([{"luzes": "apagar"}]) == "Apagar a luz?")
conferir("pergunta mista", momentos.pergunta([obs("StartStream"), {"luzes": "apagar"}, obs("StopRecord")]) == "Confirmar: Começar transmissão, Apagar a luz, Parar gravação", momentos.pergunta([obs("StartStream"), {"luzes": "apagar"}, obs("StopRecord")]))
conferir("fontes_tocadas", momentos.fontes_tocadas([{"obs_fonte": {"cena": "A", "fonte": "B", "visivel": True}}, cena]) == [("A", "B")])


def leitor(**sobre):
    def levanta():
        raise RuntimeError("sem OBS")
    base = {"obs_programa": lambda: "2. Louvor", "obs_previa": lambda: "3. Pregação",
            "obs_fonte": lambda c, f: True, "telao": lambda: {"preto": False, "apresentacao": False},
            "luz": lambda: "culto", "momento": lambda: "louvor"}
    for k, v in sobre.items():
        base[k] = levanta if v == "erro" else v
    return base


fonte_passo = {"obs_fonte": {"cena": "2. Louvor", "fonte": "Letras - Holyrics", "visivel": False}}
f = momentos.foto(leitor(obs_previa="erro"), [fonte_passo])
passos, avisos = momentos.passos_de_desfazer(f)
conferir("leitura que levanta vira None", f["obs_previa"] is None, f)
conferir("previa None gera aviso", "não voltou: a prévia do OBS" in avisos, avisos)
f2 = momentos.foto(leitor(obs_fonte="erro"), [fonte_passo])
_, av2 = momentos.passos_de_desfazer(f2)
conferir("fonte None gera aviso com o nome", "não voltou: a fonte Letras - Holyrics em 2. Louvor" in av2, av2)
f3 = momentos.foto(leitor(obs_programa="erro", telao="erro", luz="erro"), [])
_, av3 = momentos.passos_de_desfazer(f3)
conferir("programa, telao e luz None geram aviso", all(a in av3 for a in ("não voltou: a cena no ar do OBS", "não voltou: o telão", "não voltou: a luz")), av3)
conferir("sem previa nao restaura previa", not any(_p.get("obs", {}).get("requestType") == "SetCurrentPreviewScene" for _p in passos), passos)

f = {"obs_programa": "2. Louvor", "obs_previa": "3. Pregação", "fontes": {("2. Louvor", "Letras - Holyrics"): True},
     "telao": {"preto": False, "apresentacao": False}, "luz": "culto", "momento": "louvor"}
passos, avisos = momentos.passos_de_desfazer(f)
esperado = [obs("SetCurrentProgramScene", sceneName="2. Louvor"), obs("SetCurrentPreviewScene", sceneName="3. Pregação"),
            {"obs_fonte": {"cena": "2. Louvor", "fonte": "Letras - Holyrics", "visivel": True}},
            {"holyrics": {"action": "SetF10", "payload": {"enable": False}}},
            {"holyrics": {"action": "CloseCurrentPresentation"}}, {"luzes": "culto"}]
conferir("desfazer na ordem certa", passos == esperado, passos)
conferir("desfazer sem passo critico", not any(momentos.critico(_p) for _p in passos) and avisos == [])
f["telao"] = {"preto": True, "apresentacao": True}
passos, avisos = momentos.passos_de_desfazer(f)
conferir("telao com apresentacao avisa", avisos == ["não voltou: o que estava no telão"] and {"holyrics": {"action": "CloseCurrentPresentation"}} not in passos, (avisos, passos))
conferir("preto restaura SetF10 True", {"holyrics": {"action": "SetF10", "payload": {"enable": True}}} in passos)

print("== servidor")
import tempfile   # noqa: E402

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = PASTA = tempfile.mkdtemp()

import app as ponte   # noqa: E402
from ponte import operador as op, plano_do_dia, simulados   # noqa: E402

ponte.CAMINHO_PONTEIRO = os.path.join(PASTA, "_ordem_atual.json")
ponte.CAMINHO_LOUVOR = os.path.join(PASTA, "_louvor_atual.json")
ponte._estado_do_culto = op.EstadoDoCulto(os.path.join(PASTA, "_operador.json"))
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
OBS = ponte._contexto["obs"] = ponte._contexto["obs_saude"] = simulados.ObsSimulado()
HOLY = ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = simulados.HolyricsSimulado()


class LuzFalsa:
    def __init__(self):
        self.aplicadas = []

    def aplicar(self, canais):
        self.aplicadas.append(dict(canais))


LUZ = ponte._contexto["luzes"] = LuzFalsa()
LOOKS = ponte._contexto["looks"]
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
ponte._plano = plano_do_dia.PlanoDoDia(os.path.join(PASTA, "_plano_do_dia.json"), plano_do_dia.vagas_do_config({}))
ponte._pedir_estado_ja = lambda: None
pasta_midia = os.path.join(PASTA, "media", "image")
os.makedirs(pasta_midia)
ponte._pecas["pasta_imagens"] = lambda: pasta_midia
RELOGIO = {"t": 1000.0}
ponte._agora = lambda: RELOGIO["t"]
cliente = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}


def agir(corpo):
    r = cliente.post("/api/operador/acao", json=corpo, headers=H)
    return r.status_code, r.get_json()


def pedidos_obs(desde):
    return [p for p in OBS.pedidos[desde:] if not str(p[0]).startswith("Get")]


def tocar(momento):
    return agir({"tipo": "momento", "momento": momento})


conferir("luz fixa ligada por padrao", ponte._luz_fixa() is True)
n = len(OBS.pedidos)
luzes_antes = len(LUZ.aplicadas)
codigo, corpo = tocar("louvor")
conferir("tocar louvor executa", codigo == 200 and ("SetCurrentPreviewScene", {"sceneName": "2. Louvor"}) in OBS.pedidos[n:], (codigo, corpo))
conferir("louvor: desfazer_ate e sem pergunta", corpo.get("desfazer_ate") == RELOGIO["t"] + momentos.JANELA_DESFAZER_S and corpo.get("pergunta") is None, corpo)
conferir("louvor: pede o painel de movimento", corpo.get("paineis") == ["movimento"], corpo.get("paineis"))
conferir("louvor com luz fixa nao manda luz", len(LUZ.aplicadas) == luzes_antes, LUZ.aplicadas[luzes_antes:])
conferir("o ponteiro andou", ponte._ordem_agora().get("atual_id") == "louvor")
r = cliente.get("/api/operador").get_json()["operador"]
conferir("retrato traz momento_executa e pendente", r.get("momento_executa") is True and (r.get("pendente") or {}).get("momento") == "louvor", r.get("pendente"))

ponte._plano.definir_vaga("luz_oracao", "pregacao")
n = len(OBS.pedidos)
codigo, corpo = tocar("pre_culto")
tipos = [p[0] for p in pedidos_obs(n)]
conferir("pre_culto pergunta", codigo == 200 and corpo.get("pergunta") == "Começar transmissão e gravação?", corpo)
conferir("pre_culto nao comeca transmissao nem gravacao", "StartStream" not in tipos and "StartRecord" not in tipos, tipos)
conferir("pre_culto (luz_do_momento) manda a luz da vaga mesmo com luz fixa", LUZ.aplicadas and LUZ.aplicadas[-1] == LOOKS["pregacao"], LUZ.aplicadas[-1:])
conferir("escolhida vira a luz da vaga", ponte._luz_escolhida.get("cena") == "pregacao", ponte._luz_escolhida)
codigo, corpo = agir({"tipo": "momento_criticos", "momento": "pre_culto"})
conferir("criticos sem confirmado: 409", codigo == 409 and corpo.get("confirmar"), (codigo, corpo))
conferir("criticos sem confirmado nao envia", "StartStream" not in [p[0] for p in pedidos_obs(n)])
codigo, corpo = agir({"tipo": "momento_criticos", "momento": "pre_culto", "confirmado": True})
tipos = [p[0] for p in pedidos_obs(n)]
conferir("criticos confirmados: transmissao e gravacao", codigo == 200 and "StartStream" in tipos and "StartRecord" in tipos, (codigo, corpo, tipos))
r = cliente.get("/api/operador").get_json()["operador"]
conferir("pergunta some depois do sim", (r.get("pendente") or {}).get("pergunta") is None, r.get("pendente"))
OBS.pedir("StopStream"); OBS.pedir("StopRecord")

tocar("pre_culto")
tocar("abertura")
n = len(OBS.pedidos)
codigo, corpo = agir({"tipo": "momento_criticos", "momento": "pre_culto", "confirmado": True})
conferir("criticos de outro momento: 409", codigo == 409 and "mudou" in corpo.get("erro", ""), (codigo, corpo))
conferir("criticos de outro momento: nada enviado", pedidos_obs(n) == [], pedidos_obs(n))

OBS.pedir("SetCurrentPreviewScene", {"sceneName": "3. Pregação"})
OBS.definir_visibilidade("2. Louvor", "Letras - Holyrics", False)
antes_momento = ponte._ordem_agora().get("atual_id")
codigo, corpo = tocar("louvor")
conferir("previa foi para o louvor", OBS.preview == "2. Louvor", OBS.preview)
codigo, corpo = agir({"tipo": "momento_desfazer", "momento": "louvor"})
conferir("desfazer responde", codigo == 200, (codigo, corpo))
conferir("desfazer volta a previa de antes", OBS.preview == "3. Pregação", OBS.preview)
conferir("desfazer volta o ponteiro", ponte._ordem_agora().get("atual_id") == antes_momento, ponte._ordem_agora().get("atual_id"))
conferir("desfazer volta a fonte da letra como estava (oculta)", OBS.visiveis.get(("2. Louvor", "Letras - Holyrics")) is False, OBS.visiveis)
conferir("fonte lida: sem aviso de fonte", "não voltou: a fonte" not in corpo.get("detalhe", ""), corpo.get("detalhe"))
codigo, corpo = agir({"tipo": "momento_desfazer", "momento": "louvor"})
conferir("um nivel so de desfazer", codigo == 409, (codigo, corpo))

tocar("louvor")
RELOGIO["t"] += 9
n = len(OBS.pedidos)
codigo, corpo = agir({"tipo": "momento_desfazer", "momento": "louvor"})
conferir("desfazer 9 s depois: 409", codigo == 409 and corpo.get("erro") == "o tempo para desfazer passou", (codigo, corpo))
conferir("desfazer fora do tempo nao envia", pedidos_obs(n) == [], pedidos_obs(n))

OBS.pedir("SetCurrentPreviewScene", {"sceneName": "1. Abertura"})
tocar("louvor")
tocar("ofertorio")
conferir("previa no ofertorio", OBS.preview == "4. Ofertório", OBS.preview)
codigo, corpo = agir({"tipo": "momento_desfazer", "momento": "ofertorio"})
conferir("desfazer do ofertorio volta ao estado depois do louvor", codigo == 200 and OBS.preview == "2. Louvor", (OBS.preview, corpo))
conferir("ponteiro volta ao louvor", ponte._ordem_agora().get("atual_id") == "louvor")

ponte._plano.definir_vaga("imagem_ofertorio", "imagem:nao/existe.png")
codigo, corpo = tocar("ofertorio")
midia = [p for p in corpo.get("passos", []) if p.get("sistema") == "Telão (mídia)"]
obs_ok = [p for p in corpo.get("passos", []) if p.get("sistema") == "OBS" and "4. Ofertório" in p.get("detalhe", "")]
conferir("imagem que nao existe: passo midia com erro", midia and midia[0]["estado"] == "erro", midia)
conferir("imagem que nao existe: OBS do ofertorio ok", obs_ok and obs_ok[0]["estado"] == "ok", obs_ok)
open(os.path.join(pasta_midia, "pix.png"), "wb").write(b"\x89PNGx")
ponte._plano.definir_vaga("imagem_ofertorio", "imagem:pix.png")
n_holy = len(HOLY.historico)
codigo, corpo = tocar("ofertorio")
conferir("imagem do ofertorio vai ao telao", ("ShowImage", {"file": "pix.png"}) in HOLY.historico[n_holy:], HOLY.historico[n_holy:])

ponte._config.setdefault("operador", {})["momento_executa"] = False
n, n_holy = len(OBS.pedidos), len(HOLY.historico)
codigo, corpo = tocar("louvor")
conferir("momento_executa false: so marca", codigo == 200 and corpo.get("detalhe") == "nenhum equipamento foi acionado", corpo)
conferir("momento_executa false: nada ao OBS", pedidos_obs(n) == [], pedidos_obs(n))
conferir("momento_executa false: nada ao Holyrics", [a for a, _ in HOLY.historico[n_holy:] if not a.startswith("Get")] == [])
conferir("retrato diz momento_executa false", cliente.get("/api/operador").get_json()["operador"]["momento_executa"] is False)
ponte._config["operador"]["momento_executa"] = True

print("== caminhos sem pergunta e pendente velho")
tocar("pre_culto")
ponte._config["operador"]["momento_executa"] = False
tocar("abertura")
ponte._config["operador"]["momento_executa"] = True
n = len(OBS.pedidos)
codigo, corpo = agir({"tipo": "momento_criticos", "momento": "pre_culto", "confirmado": True})
conferir("trocou de momento so marcando: criticos dao 409", codigo == 409, (codigo, corpo))
conferir("trocou de momento so marcando: nada de StartStream", "StartStream" not in [p[0] for p in pedidos_obs(n)])
tocar("pre_culto")
ponte._momento_pendente["valor"] = dict(ponte._momento_pendente["valor"])   # copia: o ponteiro decide, nao o objeto
with ponte._tranca_ordem:
    ponte._ordem["atual"] = ponte._ordem["momentos"].index("abertura")
codigo, corpo = agir({"tipo": "momento_criticos", "momento": "pre_culto", "confirmado": True})
conferir("ponteiro em outro momento: criticos dao 409", codigo == 409 and "StartStream" not in [p[0] for p in pedidos_obs(n)], (codigo, corpo))
tocar("louvor")
corpo, codigo = ponte._acao_do_painel({"tipo": "ir", "momento": "abertura"}, "local")
n = len(OBS.pedidos)
codigo, corpo = agir({"tipo": "momento_desfazer", "momento": "louvor"})
conferir("trocou pelo painel antigo: desfazer da 409", codigo == 409 and pedidos_obs(n) == [], (codigo, corpo, pedidos_obs(n)))

n = len(OBS.pedidos)
corpo, codigo = ponte._acao_do_painel({"tipo": "ir", "momento": "pre_culto"}, "local")
tipos = [p[0] for p in pedidos_obs(n)]
conferir("painel antigo ir pre_culto (sem confirmar): sem StartStream/StartRecord", codigo == 200 and "StartStream" not in tipos and "StartRecord" not in tipos, (corpo, tipos))
conferir("painel antigo avisa que ficou no botao", "transmissão/gravação ficam no botão próprio" in corpo.get("detalhe", ""), corpo)
OBS.pedir("StartStream"); OBS.pedir("StartRecord")
n = len(OBS.pedidos)
corpo, codigo = ponte._acao_do_painel({"tipo": "ir", "momento": "pos_culto"}, "local")
tipos = [p[0] for p in pedidos_obs(n)]
conferir("painel antigo ir pos_culto (confirmar: true): para transmissao e gravacao", codigo == 200 and "StopStream" in tipos and "StopRecord" in tipos, (corpo, tipos))

from ponte import roteiro as mod_roteiro   # noqa: E402
ponte._ao_vivo["valor"] = ponte._montar_ao_vivo()
ponte._pecas["roteiro"] = mod_roteiro.Roteiro()
ponte._remoto["aceita"] = True
itens = ponte._ao_vivo["valor"]._roteiro_em_dia().itens()
indice = next(i for i, it in enumerate(itens) if it.get("cue") == "pre_culto")
n = len(OBS.pedidos)
corpo, codigo = ponte._acao_do_painel({"tipo": "roteiro_ir", "indice": indice}, "web")
tipos = [p[0] for p in pedidos_obs(n)]
conferir("web roteiro_ir pre_culto entra no momento", codigo == 200 and ponte._ordem_agora().get("atual_id") == "pre_culto", (codigo, corpo))
conferir("web roteiro_ir pre_culto: sem StartStream/StartRecord", "StartStream" not in tipos and "StartRecord" not in tipos and "SetCurrentPreviewScene" in tipos, tipos)

OBS.pedir("StartStream"); OBS.pedir("StartRecord")
indice = next(i for i, it in enumerate(itens) if it.get("cue") == "encerrar")
n = len(OBS.pedidos)
corpo, codigo = ponte._acao_do_painel({"tipo": "roteiro_ir", "indice": indice}, "web")
tipos = [p[0] for p in pedidos_obs(n)]
conferir("web roteiro_ir encerrar: sem StopStream/StopRecord", ponte._ordem_agora().get("atual_id") == "encerrar" and "StopStream" not in tipos and "StopRecord" not in tipos, (corpo, tipos))
n = len(OBS.pedidos)
corpo, codigo = ponte._acao_do_painel({"tipo": "ir", "momento": "encerrar"}, "local")
tipos = [p[0] for p in pedidos_obs(n)]
conferir("painel antigo ir encerrar (confirmar: true): StopStream e StopRecord", codigo == 200 and "StopStream" in tipos and "StopRecord" in tipos, (corpo, tipos))
corpo, codigo = ponte._acao_do_painel({"tipo": "ir", "momento": "encerrar"}, "web")
conferir("painel pela web nao roda criticos nem de cue com confirmar", "transmissão/gravação ficam no botão próprio" in (corpo or {}).get("detalhe", "") or codigo != 200, (codigo, corpo))

n = len(OBS.pedidos)
ponte._rodar_automatico(ponte._cues_por_id["pre_culto"])
tipos = [p[0] for p in pedidos_obs(n)]
conferir("agendador pre_culto: sem StartStream/StartRecord", "StartStream" not in tipos and "StartRecord" not in tipos and "SetCurrentPreviewScene" in tipos, tipos)

print("== OBS sem Modo Estudio")
OBS.modo_estudio = False
codigo, corpo = tocar("louvor")
codigo, corpo = agir({"tipo": "momento_desfazer", "momento": "louvor"})
conferir("sem Modo Estudio: desfazer sem aviso da previa", codigo == 200 and "prévia" not in corpo.get("detalhe", ""), (codigo, corpo))
OBS.modo_estudio = True
tocar("louvor")
_, corpo = agir({"tipo": "momento_desfazer", "momento": "louvor"})
conferir("com Modo Estudio e previa lida: sem aviso da previa", "prévia" not in corpo.get("detalhe", ""), corpo)

print("== video do pre-culto: loop e contagem")
os.makedirs(os.path.join(PASTA, "media", "video", "Fundos"))
open(os.path.join(PASTA, "media", "video", "Fundos", "azul.mp4"), "wb").write(b"x")
ponte._plano.definir_vaga("video_pre_culto", "video:Fundos/azul.mp4")
ponte._pecas["pasta_imagens"] = lambda: pasta_midia   # o _montar_ao_vivo acima troca
ponte._guardar_hora_do_culto("19:30")
mostrados = []
_mostrar = ponte._projecao.mostrar
ponte._projecao.mostrar = lambda item, *a, **k: (mostrados.append(dict(item)), _mostrar(item, *a, **k))[1]
n_holy = len(HOLY.historico)
try:
    codigo, corpo = tocar("pre_culto")
finally:
    ponte._projecao.mostrar = _mostrar
conferir("loop chega ao _projecao.mostrar", mostrados and mostrados[-1].get("loop") is True and mostrados[-1]["tipo"] == "video", mostrados)
conferir("contagem ate a hora do culto", ("ShowCountdown", {"time": "19:30", "exact_time": True}) in HOLY.historico[n_holy:], HOLY.historico[n_holy:])

print("== roteiro do ChurchManager executa")
class RoteiroFalso:
    def __init__(self):
        self.foi = []

    def ir(self, idx):
        self.foi.append(idx)


_rot_antes, _prog_antes = ponte._pecas.get("roteiro"), ponte._programacao
ponte._pecas["roteiro"] = RoteiroFalso()
ponte._programacao = lambda: {"origem": "churchmanager", "atual": None, "itens": [
    {"indice": 0, "roteiro": 3, "id": "item-louvor", "nome": "Louvor", "tipo": "louvor", "cue": "louvor", "hora": None, "resumo": "", "acoes": []},
    {"indice": 1, "roteiro": 4, "id": "item-sem-cue", "nome": "Aviso", "tipo": "avisos", "cue": None, "hora": None, "resumo": "", "acoes": []}]}
try:
    tocar("abertura")
    n = len(OBS.pedidos)
    codigo, corpo = agir({"tipo": "momento", "item": "item-louvor"})
    conferir("item do roteiro com cue executa", codigo == 200 and ("SetCurrentPreviewScene", {"sceneName": "2. Louvor"}) in OBS.pedidos[n:], (codigo, corpo))
    conferir("item do roteiro devolve desfazer_ate", corpo.get("desfazer_ate") == RELOGIO["t"] + momentos.JANELA_DESFAZER_S, corpo)
    conferir("o roteiro andou e o ponteiro da ordem tambem", ponte._pecas["roteiro"].foi == [3] and ponte._ordem_agora().get("atual_id") == "louvor")
    ponte._pecas["roteiro"].foi.clear()
    ponte._tranca_de_cue.acquire()
    try:
        codigo, corpo = agir({"tipo": "momento", "item": "item-louvor"})
    finally:
        ponte._tranca_de_cue.release()
    conferir("item recusado (ocupado) nao anda o roteiro", codigo == 409 and ponte._pecas["roteiro"].foi == [], (codigo, ponte._pecas["roteiro"].foi))
    n = len(OBS.pedidos)
    codigo, corpo = agir({"tipo": "momento", "item": "item-sem-cue"})
    conferir("item sem cue nao aciona nada", codigo == 200 and pedidos_obs(n) == [] and "desfazer_ate" not in corpo, (codigo, corpo))
finally:
    ponte._pecas["roteiro"], ponte._programacao = _rot_antes, _prog_antes

print()
if FALHAS:
    print("{} FALHA(S): {}".format(len(FALHAS), "; ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
