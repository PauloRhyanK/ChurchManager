"""Testes do painel do operador (/operador). Sem OBS, sem Holyrics, sem luz:

    python _testar_operador.py

Confere as regras do P0 do redesenho: trocar de momento nao mexe em
equipamento; buscar nao projeta; so o proprio PC comanda; parar gravacao,
transmitir, encerrar e apagar a luz pedem confirmacao; encerrar o culto nao
apaga a luz; atualizar fica travado com gravacao no ar.
"""

import os
import sys
import tempfile
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_DADOS"] = tempfile.mkdtemp()

from ponte import operador as op   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("\n== referencia biblica")
casos = {
    "Jo 3:16": "Jo 3:16", "jo 3.16": "Jo 3:16", "João 3:16-18": "Jo 3:16-18", "Sl 23": "Sl 23",
    "salmos 91:1": "Sl 91:1", "1 Co 13:4-7": "1Co 13:4-7", "1co 13": "1Co 13", "I Pedro 5:7": "1Pe 5:7",
    "Jó 1:21": "Jó 1:21", "Is 53:5": "Is 53:5", "Os 6:6": "Os 6:6", "rom 8:28": "Rm 8:28",
    "Ap 22": "Ap 22", "gálatas 5 22": "Gl 5:22", "Bondade de Deus": None, "Jo": None, "xyz 3:16": None,
}
for texto, esperado in casos.items():
    ref = op.ler_referencia(texto)
    conferir("{!r} -> {}".format(texto, esperado), (ref or {}).get("referencia") == esperado, ref and ref["referencia"])
ref = op.ler_referencia("Jo 3:16")
conferir("ids no formato do Holyrics", ref["ids"] == "43003016", ref["ids"])
conferir("pedido padrao vai pela referencia (como antes)",
         op.pedido_de_versiculo(ref, None) == ("ShowVerse", {"references": "Jo 3:16"}))
AUTO = {"formato": "auto"}
conferir("auto: versiculo pelo id BBCCCVVV", op.pedido_de_versiculo(ref, AUTO)[1] == {"id": "43003016"})
conferir("auto: intervalo vai por ids",
         op.pedido_de_versiculo(op.ler_referencia("Jo 3:16-18"), AUTO)[1] == {"ids": ["43003016", "43003017", "43003018"]})
conferir("auto: capitulo vai pela referencia", op.pedido_de_versiculo(op.ler_referencia("Sl 23"), AUTO)[1] == {"references": "Sl 23"})
conferir("acao configurada vale", op.pedido_de_versiculo(ref, {"acao": "ShowBible"})[0] == "ShowBible")
conferir("versao e apresentacao rapida", op.pedido_de_versiculo(ref, {"formato": "auto", "versao": "pt_acf", "rapido": True})[1]
         == {"id": "43003016", "version": "pt_acf", "quick_presentation": True})

print("\n== tipo do momento")
config = {"painel": {"momento_do_louvor": ["adoracao"], "momento_da_palavra": "mensagem"}}
conferir("tipo escrito na cue vale primeiro", op.tipo_do_momento("x", {"tipo": "ofertorio"}, config) == "ofertorio")
conferir("lista do painel: louvor", op.tipo_do_momento("adoracao", {}, config) == "louvor")
conferir("lista do painel: palavra", op.tipo_do_momento("mensagem", {}, config) == "palavra")
conferir("pista pelo id", op.tipo_do_momento("pre_culto", {}, config) == "preparacao")
conferir("nome na tela nao decide", op.tipo_do_momento("bloco_3", {"nome": "Louvor"}, config) == "geral")
conferir("passo critico: StopStream", op.passo_critico({"obs": {"requestType": "StopStream"}}))
conferir("passo critico: apagar luz", op.passo_critico({"luzes": "apagar"}))
conferir("passo comum nao e critico", not op.passo_critico({"luzes": "louvor"}))

print("\n== busca")
acervo = [{"id": "1", "title": "Bondade de Deus", "artist": "Isaias Saad"},
          {"id": "2", "title": "Grande é o Senhor", "artist": "x"}, {"id": "3", "title": "Deus de Promessas", "artist": ""}]
dia = [{"id": "m1", "titulo": "Bondade de Deus", "holyrics_id": "1"}]
r = op.buscar("deus", acervo, dia)
conferir("do dia vem primeiro e sem repetir", [m["id"] for m in r["musicas"]] == ["m1", "3"], r["musicas"])
conferir("sem acento acha", op.buscar("grande e o", acervo, [])["musicas"][0]["id"] == "2")
conferir("busca curta nao devolve musica", op.buscar("d", acervo, dia)["musicas"] == [])
conferir("referencia vira versiculo", op.buscar("sl 23", acervo, dia)["versiculo"]["referencia"] == "Sl 23")

print("\n== canal da transmissao")
chaves = [{"id": "a", "nome": "Culto", "valor": "k-1"}]
conferir("chave certa", op.conferir_canal("k-1", chaves, "Igreja", False)["estado"] == "certo")
outro = op.conferir_canal("k-9", chaves, "Igreja", False)
conferir("chave de outro canal", outro["estado"] == "outro" and outro["pode_corrigir"])
conferir("transmitindo nao corrige", not op.conferir_canal("k-9", chaves, "Igreja", True)["pode_corrigir"])
conferir("sem ler o YouTube: desconhecido", op.conferir_canal("k-1", None, "Igreja", False)["estado"] == "desconhecido")
conferir("o valor da chave nao vai no retrato", "k-1" not in repr(op.conferir_canal("k-1", chaves, "Igreja", False)))
conferir("chave: configurada primeiro", op.escolher_chave_certa(["a", "b"], "b", "a") == "b")
conferir("chave: a da agendada", op.escolher_chave_certa(["a", "b"], None, "a") == "a")
conferir("chave: duas sem pista = nao sei", op.escolher_chave_certa(["a", "b"]) is None)
conferir("chave: uma so", op.escolher_chave_certa(["a"]) == "a")

print("\n== quem pode")
conferir("o proprio PC", op.origem_permitida("127.0.0.1", None))
conferir("IPv6 local", op.origem_permitida("::1", None))
conferir("outro da rede nao", not op.origem_permitida("192.168.0.50", None))
conferir("rede liberada no config", op.origem_permitida("192.168.0.50", ["192.168.0.0/24"]))
conferir("lixo no config nao abre", not op.origem_permitida("192.168.0.50", ["abc"]))

print("\n== estado do culto")
caminho = os.path.join(tempfile.mkdtemp(), "_operador.json")
dia_ = {"hoje": "2026-11-29"}
e = op.EstadoDoCulto(caminho, hoje=lambda: dia_["hoje"])
conferir("comeca na preparacao", e.retrato()["estado"] == "preparacao")
e.ir("culto")
conferir("reiniciar guarda o culto", op.EstadoDoCulto(caminho, hoje=lambda: dia_["hoje"]).retrato()["estado"] == "culto")
dia_["hoje"] = "2026-11-30"
conferir("dia novo volta a preparacao", op.EstadoDoCulto(caminho, hoje=lambda: dia_["hoje"]).retrato()["estado"] == "preparacao")

print("\n== servidor (Flask, equipamentos simulados)")
import app as ponte   # noqa: E402

from ponte import simulados   # noqa: E402

PASTA = os.environ["PONTE_DADOS"]
ponte.CAMINHO_PONTEIRO = os.path.join(PASTA, "_ordem_atual.json")
ponte.CAMINHO_LOUVOR = os.path.join(PASTA, "_louvor_atual.json")
ponte._estado_do_culto = op.EstadoDoCulto(os.path.join(PASTA, "_operador.json"))
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = simulados.ObsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = simulados.HolyricsSimulado()
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
ponte._ao_vivo["valor"] = ponte._montar_ao_vivo()
cliente = ponte.app.test_client()


def _reler():
    ponte._estado["obs"] = ponte._ler_estado_obs()
    ponte._estado["holyrics"] = ponte._ler_estado_holyrics()


ponte._pedir_estado_ja = _reler
_reler()
H = {"X-Ponte-Operador": "1"}


def agir(corpo, **kw):
    r = cliente.post("/api/operador/acao", json=corpo, headers=kw.pop("headers", H), **kw)
    return r.status_code, r.get_json()


def obs():
    with ponte._tranca_estado:
        return dict(ponte._estado.get("obs") or {})


conferir("a pagina abre", cliente.get("/operador").status_code == 200)
r = cliente.get("/api/operador")
conferir("retrato do operador", r.status_code == 200 and "momentos" in r.get_json()["operador"])
fora = cliente.get("/api/operador", environ_base={"REMOTE_ADDR": "192.168.0.77"})
conferir("outro aparelho da rede e recusado", fora.status_code == 403)
conferir("sem a marca do painel e recusado", agir({"tipo": "luz_apagar"}, headers={})[0] == 403)
conferir("acao fora da lista e recusada", agir({"tipo": "rode_isto"})[0] == 400)

holy = ponte._contexto["holyrics"]
antes_holy = len(holy.historico)
antes_obs = (obs().get("no_ar"), obs().get("preview"))
luz_antes = ponte._luz_escolhida.get("cena")
# Com operador.momento_executa: false, tocar no momento so muda a tela (o
# padrao true executa; ver _testar_momentos.py).
ponte._config.setdefault("operador", {})["momento_executa"] = False
codigo, corpo = agir({"tipo": "momento", "momento": "pregacao"})
_reler()
conferir("trocar de momento responde", codigo == 200, corpo)
comandos = [a for a, _ in holy.historico[antes_holy:] if not a.startswith("Get")]
conferir("trocar de momento nao manda comando ao Holyrics (so leitura)", comandos == [], comandos)
conferir("trocar de momento nao troca camera", (obs().get("no_ar"), obs().get("preview")) == antes_obs)
conferir("trocar de momento nao troca a luz", ponte._luz_escolhida.get("cena") == luz_antes)
conferir("o ponteiro andou", ponte._ordem_agora().get("atual_id") == "pregacao")

antes_holy = len(holy.historico)
r = cliente.get("/api/operador/busca?q=jo%203:16")
conferir("busca acha o versiculo", r.get_json()["versiculo"]["referencia"] == "Jo 3:16")
r = cliente.get("/api/operador/busca?q=bondade")
conferir("busca acha a musica", any("Bondade" in m["titulo"] for m in r.get_json()["musicas"]))
conferir("buscar nao projeta", all(a != "ShowLyrics" and a != "ShowVerse" for a, _ in holy.historico[antes_holy:]))
conferir("projetar versiculo e um pedido", agir({"tipo": "versiculo", "referencia": "Jo 3:16"})[0] == 200
         and holy.historico[-1] == ("ShowVerse", {"references": "Jo 3:16"}))

conferir("parar gravacao pede confirmacao", agir({"tipo": "gravar", "ligar": False})[1].get("confirmar"))
conferir("transmitir pede confirmacao", agir({"tipo": "transmitir", "ligar": True})[1].get("confirmar"))
conferir("apagar a luz pede confirmacao", agir({"tipo": "luz_apagar"})[1].get("confirmar"))
conferir("encerrar pede confirmacao", agir({"tipo": "encerrar_culto"})[1].get("confirmar"))
conferir("acoes criticas do momento pedem confirmacao",
         agir({"tipo": "momento_aplicar", "momento": "encerrar"})[1].get("confirmar"))

codigo, _ = agir({"tipo": "obs_cena", "cena": "3. Pregação", "destino": "previa"})
_reler()
conferir("camera para a previa nao vai ao ar", codigo == 200 and obs().get("preview") == "3. Pregação"
         and obs().get("no_ar") != "3. Pregação", obs())
codigo, _ = agir({"tipo": "obs_cena", "cena": "4. Ofertório", "destino": "ar"})
_reler()
conferir("camera direto no ar", codigo == 200 and obs().get("no_ar") == "4. Ofertório", obs())

agir({"tipo": "gravar", "ligar": True})
_reler()
conferir("gravando", obs().get("gravando"))
os.environ["PONTE_INICIADA_PELO_LANCADOR"] = "1"
r = cliente.post("/api/painel/atualizar")
conferir("atualizar fica travado com gravacao no ar", r.status_code == 409, r.get_json())

codigo, _ = agir({"tipo": "luz_cena", "cena": "louvor"})
conferir("cena de luz aplicada", codigo == 200 and ponte._luz_escolhida.get("cena") == "louvor")
codigo, corpo = agir({"tipo": "encerrar_culto", "confirmado": True})
_reler()
conferir("encerrar para gravacao e transmissao", codigo == 200 and not obs().get("gravando")
         and not obs().get("transmitindo"), corpo)
conferir("encerrar nao apaga a luz", ponte._luz_escolhida.get("cena") == "louvor")
conferir("culto vai para pos-culto", ponte._estado_do_culto.retrato()["estado"] == "pos")
agir({"tipo": "estado", "estado": "preparacao"})

print("\nCulto novo ao abrir (06/12/2026)")
m0 = ponte._ordem_agora().get("atual_id")
ponte._estado_do_culto.ir("preparacao")
codigo, corpo = agir({"tipo": "momento", "momento": "pregacao"})
codigo, corpo = agir({"tipo": "culto_novo"})
conferir("em preparacao: nao mexe", codigo == 200 and corpo.get("mantido"), corpo)
conferir("em preparacao: o momento marcado fica", ponte._ordem_agora().get("atual_id") == "pregacao")
ponte._estado_do_culto.ir("culto")
codigo, corpo = agir({"tipo": "culto_novo"})
conferir("culto em andamento: nao mexe", corpo.get("mantido") and ponte._estado_do_culto.retrato()["estado"] == "culto", corpo)
ponte._estado_do_culto.ir("finalizado")
ponte._contexto["obs"].pedir("StartRecord"); _reler()
codigo, corpo = agir({"tipo": "culto_novo"})
conferir("gravando: nao mexe", corpo.get("mantido") and ponte._estado_do_culto.retrato()["estado"] == "finalizado", corpo)
ponte._contexto["obs"].pedir("StopRecord"); _reler()
ponte._contexto["obs"].pedir("StartStream"); _reler()
codigo, corpo = agir({"tipo": "culto_novo"})
conferir("live no ar: nao mexe", corpo.get("mantido") and ponte._estado_do_culto.retrato()["estado"] == "finalizado", corpo)
ponte._contexto["obs"].pedir("StopStream"); _reler()
zerou = []
if ponte._chegada is None:
    ponte._chegada = ponte._montar_chegada()
_rec = ponte._chegada.recomecar if ponte._chegada is not None else None
if ponte._chegada is not None:
    ponte._chegada.recomecar = lambda: zerou.append(1)
codigo, corpo = agir({"tipo": "culto_novo"})
if _rec is not None:
    ponte._chegada.recomecar = _rec
conferir("finalizado: volta a preparacao", codigo == 200 and not corpo.get("mantido")
         and ponte._estado_do_culto.retrato()["estado"] == "preparacao", corpo)
conferir("finalizado: volta ao primeiro momento", ponte._ordem_agora().get("atual_id") == ponte._ordem["momentos"][0])
conferir("finalizado: zera o checklist da chegada", ponte._chegada is not None and zerou == [1], zerou)
conferir("retrato traz fonte_culto", "fonte_culto" in cliente.get("/api/operador").get_json()["operador"])
papel = ponte._maquina.get("papel")
ponte._maquina["papel"] = "holyrics"
try:
    r = cliente.get("/aqui?inicio=1")
    conferir("/aqui?inicio=1 no principal vai ao painel com o tour", r.status_code == 302 and r.headers["Location"].endswith("/?inicio=1"), r.status_code)
    r = cliente.get("/aqui")
    conferir("/aqui sem inicio (links do painel antigo) continua no passo a passo", r.status_code == 200)
finally:
    ponte._maquina["papel"] = papel

print("\nReativar cameras e audio do OBS (06/12/2026)")
from ponte import obs_dispositivos
_disp, _reat = obs_dispositivos.dispositivos, obs_dispositivos.reativar
chamadas = []
obs_dispositivos.reativar = lambda cliente, so=None: (chamadas.append(so) or
    [f for f in [{"nome": "Câmera", "ok": True, "texto": "reativado"}, {"nome": "Mesa", "ok": True, "texto": "reativado"}]
     if so is None or f["nome"] == so])
try:
    ponte._contexto["obs"].pedir("StartStream"); _reler()
    codigo, corpo = agir({"tipo": "obs_reativar"})
    conferir("live no ar: pede confirmacao (409)", codigo == 409 and corpo.get("confirmar") and chamadas == [], (codigo, corpo))
    ponte._contexto["obs"].pedir("StopStream"); ponte._contexto["obs"].pedir("StartRecord"); _reler()
    codigo, corpo = agir({"tipo": "obs_reativar"})
    conferir("gravando: pede confirmacao (409)", codigo == 409 and chamadas == [], (codigo, corpo))
    codigo, corpo = agir({"tipo": "obs_reativar", "confirmado": True})
    conferir("confirmado: reativa todas", codigo == 200 and corpo.get("ok") and chamadas == [None], (codigo, corpo))
    ponte._contexto["obs"].pedir("StopRecord"); _reler()
    codigo, corpo = agir({"tipo": "obs_reativar", "fonte": "Mesa"})
    conferir("fora do ar: reativa sem perguntar, so a fonte pedida", codigo == 200 and chamadas[-1] == "Mesa" and "Mesa" in corpo.get("detalhe", ""), (codigo, corpo))
    obs_dispositivos.reativar = lambda cliente, so=None: []
    codigo, corpo = agir({"tipo": "obs_reativar"})
    conferir("sem fontes de dispositivo: 404", codigo == 404, (codigo, corpo))
finally:
    obs_dispositivos.dispositivos, obs_dispositivos.reativar = _disp, _reat

print("\nChave de fenda (consertar), 06/12/2026")
ponte._contexto["obs"].pedir("StartStream"); _reler()
codigo, corpo = agir({"tipo": "consertar"})
conferir("com a live no ar pede confirmacao", codigo == 409 and corpo.get("confirmar"), (codigo, corpo))
ponte._contexto["obs"].pedir("StopStream"); _reler()
codigo, corpo = agir({"tipo": "consertar"})
conferir("fora do ar responde o que fez", codigo == 200 and corpo.get("titulo") == "Consertar" and corpo.get("detalhe"), (codigo, corpo))

print("\nAviso na tarja do telao, devolvendo o Pix (06/12/2026)")
holy = ponte._contexto["holyrics"]
agir({"tipo": "pix", "ligar": True})
holy.alerta.update({"text": "PIX 02.127.145/0001-83", "show": True})
codigo, corpo = agir({"tipo": "aviso", "texto": "Carro ABC-1234 com o farol aceso", "destino": "telao"})
conferir("aviso vai na tarja (alerta), nao em tela cheia", codigo == 200 and holy.alerta.get("text") == "Carro ABC-1234 com o farol aceso" and holy.alerta.get("show"), holy.alerta)
conferir("avisa que o Pix volta", "Pix volta" in corpo.get("detalhe", ""), corpo)
codigo, corpo = agir({"tipo": "aviso_tirar_telao"})
conferir("tirar o aviso devolve o Pix", holy.alerta.get("text") == "PIX 02.127.145/0001-83" and holy.alerta.get("show"), holy.alerta)
holy.alerta.update({"text": "", "show": False})
agir({"tipo": "aviso", "texto": "Culto de jovens sábado", "destino": "telao"})
agir({"tipo": "aviso_tirar_telao"})
conferir("sem Pix antes: a tarja some", holy.alerta.get("show") is False, holy.alerta)

print("\nRecado do palco no retorno e luz fixa (06/12/2026)")
agir({"tipo": "aviso", "texto": "FALTAM 5 MINUTOS", "destino": "palco"})
conferir("o recado do palco fica guardado para o retorno", ponte._recado_no_palco["texto"] == "FALTAM 5 MINUTOS")
agir({"tipo": "aviso_limpar_palco"})
conferir("limpar o palco apaga o recado guardado", ponte._recado_no_palco["texto"] is None)
cue = {"id": "x", "passos": [{"luzes": "pregacao"}, {"holyrics": {"x": 1}}]}
so_luz = {"id": "y", "passos": [{"luzes": "abertura"}]}
codigo, corpo = agir({"tipo": "luz_fixa", "ligar": True})
conferir("liga a luz fixa", codigo == 200 and ponte._luz_fixa() is True, corpo)
conferir("momento perde o passo de luz", ponte._sem_luz(cue)["passos"] == [{"holyrics": {"x": 1}}])
conferir("cue so de luz continua rodando", ponte._sem_luz(so_luz) is so_luz)
agir({"tipo": "luz_fixa", "ligar": False})
conferir("desligada: o momento troca a luz de novo", ponte._sem_luz(cue) is cue)
agir({"tipo": "luz_fixa", "ligar": True})

print("\nOrganizar a luz: esconder e excluir (06/12/2026)")
codigo, corpo = agir({"tipo": "luz_esconder", "qual": "cena", "id": "louvor", "esconder": True})
conferir("esconde uma cena", codigo == 200 and "louvor" in ponte._luz_ocultas()["cenas"], corpo)
agir({"tipo": "luz_esconder", "qual": "modo", "id": "respiro", "esconder": True})
conferir("esconde um movimento", "respiro" in ponte._luz_ocultas()["modos"])
agir({"tipo": "luz_esconder", "qual": "cena", "id": "louvor", "esconder": False})
conferir("mostra de novo", "louvor" not in ponte._luz_ocultas()["cenas"])
codigo, corpo = agir({"tipo": "luz_esconder", "qual": "modo", "id": "parado", "esconder": True})
conferir("Parado nao se esconde", codigo == 400, corpo)
print("\nCenas do teatro (19/12/2026)")
codigo, corpo = agir({"tipo": "luz_teatro", "ids": ["louvor", "nao-existe"], "teatro": True})
conferir("manda cena para o teatro (ignora a que nao existe)", codigo == 200 and ponte._luz_teatro() == {"louvor"}, corpo)
conferir("sai da escolha do culto", "louvor" not in ponte._cenas_luz_do_culto())
conferir("mas fica se um momento ja usa", "louvor" in ponte._cenas_luz_do_culto({"louvor"}))
codigo, corpo = agir({"tipo": "luz_teatro", "id": "nao-existe", "teatro": True})
conferir("cena desconhecida e recusada", codigo == 400, corpo)
agir({"tipo": "luz_teatro", "id": "louvor", "teatro": False})
conferir("volta para o culto", "louvor" not in ponte._luz_teatro() and "louvor" in ponte._cenas_luz_do_culto())
so_config = [n for n in (ponte._config.get("looks") or {}) if str(n) not in ponte._cenas_salvas_na_mesa()]
if so_config:
    codigo, corpo = agir({"tipo": "luz_cena_excluir", "id": str(so_config[0])})
    conferir("cena so do config.yaml nao se exclui (so esconde)", codigo == 400 and "esconder" in corpo.get("erro", ""), corpo)
codigo, corpo = agir({"tipo": "luz_renomear", "qual": "cena", "id": "pregacao", "nome": "  Palavra   da noite "})
conferir("renomeia uma cena (so o rotulo)", codigo == 200 and ponte._nome_de_luz("pregacao") == "Palavra da noite", corpo)
agir({"tipo": "luz_renomear", "qual": "cena", "id": "pregacao", "nome": ""})
conferir("nome vazio volta ao de fabrica", ponte._nome_de_luz("pregacao") != "Palavra da noite")
agir({"tipo": "luz_renomear", "qual": "modo", "id": "lento", "nome": "Devagar"})
conferir("renomeia um movimento", ponte._luz_nomes_proprios()["modos"].get("lento") == "Devagar")
codigo, corpo = agir({"tipo": "luz_cena_excluir", "id": "nao-existe"})
conferir("cena que nao existe: recusa", codigo == 400, corpo)
ponte.mod_mesa.salvar_look("teste_excluir", {1: 255})
codigo, corpo = agir({"tipo": "luz_cena_excluir", "id": "teste_excluir"})
conferir("cena salva na mesa se exclui", codigo == 200 and "teste_excluir" not in ponte.mod_mesa.carregar_looks(), corpo)

print("\nVersao da Biblia, cronometro ate o culto e receita da abertura (06/12/2026)")
versoes = ponte._ler_versoes_biblia()
conferir("lista so as Biblias em portugues do Holyrics", [v["id"] for v in versoes] == ["pt_acf", "pt_nvi"], versoes)
codigo, corpo = agir({"tipo": "biblia_versao", "versao": "en_kjv"})
conferir("versao em ingles nao e aceita", codigo == 400, corpo)
codigo, corpo = agir({"tipo": "biblia_versao", "versao": "pt_nvi"})
conferir("escolhe a versao", codigo == 200 and (ponte._conf_operador().get("versiculo") or {}).get("versao") == "pt_nvi", corpo)
codigo, corpo = agir({"tipo": "biblia_versao", "versao": "xx_naoexiste"})
conferir("recusa versao que nao esta no Holyrics", codigo == 400, corpo)
agir({"tipo": "biblia_versao", "versao": ""})
conferir("vazio volta a padrao do Holyrics", not (ponte._conf_operador().get("versiculo") or {}).get("versao"))
limpo = ponte.mod_ajustes._acoes_dos_momentos({"abertura": [{"tipo": "cronometro", "ate": "culto"}]})
conferir("cronometro aceita 'culto'", limpo["abertura"][0]["ate"] == "culto", limpo)
cue = {"passos": ponte.mod_ajustes.passos_da_cue(limpo["abertura"])}
ponte._guardar_hora_do_culto("19:30")
pronta = ponte._com_hora_do_culto(cue)
conferir("'culto' vira a hora do culto na hora de rodar", pronta["passos"][0]["holyrics"]["payload"]["time"] == "19:30", pronta)
ida = [{"tipo": "camera", "cena": "1. Abertura", "destino": "previa"}, {"tipo": "luz", "cena": "abertura"},
       {"tipo": "telao", "estado": "visivel"}, {"tipo": "agenda", "estado": "abrir"}, {"tipo": "cronometro", "ate": "culto"},
       {"tipo": "abrir", "endereco": "spotify:playlist:5QCrPwy3yw4zbJk5fOUeKq", "tocar": True}, {"tipo": "pix", "ligar": True}]
volta, perdidos = ponte.mod_ajustes.tela_da_cue(ponte.mod_ajustes.passos_da_cue(ida))
conferir("config.yaml volta ao formato da tela (para a receita somar)", volta == ida and perdidos == 0, volta)

holy = ponte._contexto["holyrics"]
antes = len(holy.historico)
codigo, corpo = agir({"tipo": "versiculo", "referencia": "João 3:16 (NVI)", "versao": "pt_nvi"})
ida = [x for x in holy.historico[antes:] if x[0] == "ShowVerse"]
conferir("versiculo no ar em outra versao (nome com a versao no fim)", codigo == 200 and ida and ida[-1][1].get("version") == "pt_nvi", (corpo, ida))
conferir("a versao padrao nao muda", not (ponte._conf_operador().get("versiculo") or {}).get("versao"))
codigo, corpo = agir({"tipo": "versiculo", "referencia": "Jo 3:16", "versao": "xx_nao"})
conferir("versao que nao esta no Holyrics: recusa", codigo == 400, corpo)

print("\n== midia do Holyrics e previa (12/12/2026)")
raiz_midia = os.path.join(tempfile.mkdtemp(), "media", "image")
for pasta, nomes in {"Pregação": ["slide 10.jpg", "slide 2.jpg", "slide 1.jpg"], "Avisos": ["a.png"], "Vazia": [], "Ponte": []}.items():
    os.makedirs(os.path.join(raiz_midia, pasta), exist_ok=True)
    for n in nomes:
        open(os.path.join(raiz_midia, pasta, n), "wb").write(b"\x89PNGx")
open(os.path.join(raiz_midia, "fundo.jpg"), "wb").write(b"\xff\xd8\xffx")
os.makedirs(os.path.join(raiz_midia, "..", "video", "Vinhetas"))
open(os.path.join(raiz_midia, "..", "video", "Vinhetas", "abertura.mp4"), "wb").write(b"x")
open(os.path.join(raiz_midia, "..", "segredo.txt"), "w").write("nao")
ponte._pecas["pasta_imagens"] = lambda: raiz_midia
holy.pasta_de_imagens = raiz_midia      # o Holyrics simulado so aceita o que existe nesta pasta
m = cliente.get("/api/midia").get_json()
conferir("lista todas as pastas com imagens (nao so Pregacao), sem a da Ponte e sem vazia",
         sorted(x["nome"] for x in m["pastas"]) == ["Avisos", "Pregação"], m["pastas"])
conferir("imagens soltas e videos", [x["ref"] for x in m["imagens"]] == ["fundo.jpg"] and [x["ref"] for x in m["videos"]] == ["Vinhetas/abertura.mp4"], m)
p_ = cliente.get("/api/midia/pasta?nome=Pregação").get_json()
conferir("pasta em ordem natural", p_["arquivos"] == ["Pregação/slide 1.jpg", "Pregação/slide 2.jpg", "Pregação/slide 10.jpg"], p_)
conferir("pasta fora da raiz: 404", cliente.get("/api/midia/pasta?nome=..").status_code == 404)
conferir("miniatura serve a imagem", cliente.get("/api/midia/arquivo?ref=Avisos/a.png").status_code == 200)
conferir("miniatura nao sai da pasta", cliente.get("/api/midia/arquivo?ref=../segredo.txt").status_code == 404)
conferir("miniatura so de imagem", cliente.get("/api/midia/arquivo?ref=../video/Vinhetas/abertura.mp4").status_code == 404)
conferir("video pela pasta de videos", cliente.get("/api/midia/arquivo?de=video&ref=Vinhetas/abertura.mp4").status_code == 200)
antes = len(holy.historico)
conferir("so olhar a midia nao manda nada ao Holyrics", len(holy.historico) == antes)
codigo, corpo = agir({"tipo": "midia_projetar", "qual": "pasta", "ref": "Avisos"})
ida = [x[0] for x in holy.historico[antes:]]
conferir("projetar pasta qualquer", codigo == 200 and "ShowImage" in ida, (corpo, ida))
antes = len(holy.historico)
codigo, corpo = agir({"tipo": "midia_projetar", "qual": "pasta", "ref": "Pregação", "slide": 2})
ida = holy.historico[antes:]
conferir("pasta a partir de um slide: abre e vai para ele", codigo == 200 and ida and ida[-1][1] == {"index": 2}, ida)
codigo, corpo = agir({"tipo": "midia_projetar", "qual": "video", "ref": "Vinhetas/abertura.mp4"})
conferir("projetar video", codigo == 200, corpo)
codigo, corpo = agir({"tipo": "midia_projetar", "qual": "imagem", "ref": "../segredo.txt"})
conferir("projetar fora da pasta: recusa", codigo == 404, corpo)
codigo, corpo = agir({"tipo": "midia_projetar", "qual": "pasta", "ref": "Avisos"}, headers={})
conferir("projetar sem a marca do painel: recusa", codigo == 403, corpo)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
