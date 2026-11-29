"""Testes de acesso (pareamento e perfis), historico, encerramento assistido
e configuracoes pela tela. Sem equipamento:

    python _testar_gestao.py
"""

import json
import os
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_CONFIG"] = os.path.join(AQUI, "config.exemplo.yaml")
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()

from ponte import acesso, ajustes, encerramento, historico, simulados   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


print("\n== acesso")
relogio = {"t": 1000.0}
caminho = os.path.join(tempfile.mkdtemp(), "_aparelhos.json")
A = acesso.Acesso(caminho, agora=lambda: relogio["t"])
codigo = A.gerar_codigo("acompanhar")
conferir("codigo de 6 digitos", len(codigo) == 6 and codigo.isdigit())
token, ap = A.parear(codigo, "Celular do gestor", "10.0.0.5")
conferir("pareia com o perfil do codigo", ap["perfil"] == "acompanhar")
try:
    A.parear(codigo, "x", "10.0.0.5")
    conferir("codigo usado nao vale de novo", False)
except ValueError:
    conferir("codigo usado nao vale de novo", True)
conferir("o arquivo nao guarda o token", token not in open(caminho).read())
conferir("reconhece o aparelho", A.quem(token)["nome"] == "Celular do gestor")
conferir("acompanhar nao comanda", not A.pode_comandar(A.quem(token)))
c2 = A.gerar_codigo("supervisor")
t2, sup = A.parear(c2, "Supervisor", "10.0.0.6")
conferir("supervisor sem liberacao nao comanda", not A.pode_comandar(sup))
A.liberar_intervencao(30)
conferir("supervisor com liberacao comanda", A.pode_comandar(sup))
relogio["t"] += 31 * 60
conferir("liberacao vence", not A.pode_comandar(sup))
c3 = A.gerar_codigo("operador")
relogio["t"] += 601
try:
    A.parear(c3, "x", "10.0.0.7")
    conferir("codigo vence em 10 minutos", False)
except ValueError:
    conferir("codigo vence em 10 minutos", True)
for _ in range(5):
    try:
        A.parear("000000", "x", "10.0.0.8")
    except ValueError:
        pass
try:
    A.parear(A.gerar_codigo("operador"), "x", "10.0.0.8")
    conferir("tentativas demais bloqueiam", False)
except ValueError as erro:
    conferir("tentativas demais bloqueiam", "tentativas" in str(erro))
conferir("revogar", A.revogar(ap["id"]) and A.quem(token) is None)

print("\n== historico")
pasta = tempfile.mkdtemp()
dia = {"d": "2026-11-29"}
Hs = historico.Historico(pasta, lambda: {"estado": "culto", "momento": "louvor"}, hoje=lambda: dia["d"])
Hs.anotar("Chave trocada", True, "token=abc123segredo key: XYZ", "PC da projeção")
Hs.anotar("Falhou", False, "x" * 40, "Celular (operador)")
d = Hs.do_dia("2026-11-29")
conferir("grava as linhas do dia", len(d["linhas"]) == 2 and d["resumo"]["falhas"] == 1)
conferir("segredos saem do historico", "abc123segredo" not in json.dumps(d) and "XYZ" not in json.dumps(d), d["linhas"][0]["detalhe"])
conferir("guarda estado e momento", d["linhas"][0]["estado"] == "culto" and d["linhas"][0]["momento"] == "louvor")
try:
    Hs.do_dia("../../etc/passwd")
    conferir("caminho estranho recusado", False)
except ValueError:
    conferir("caminho estranho recusado", True)
open(os.path.join(pasta, "2020-01-01.jsonl"), "w").close()
dia["d"] = "2026-11-30"
Hs.anotar("novo dia", True, "", "x")
conferir("apaga os muito antigos", "2020-01-01" not in Hs.dias())

print("\n== encerramento")
E = encerramento.Encerramento(os.path.join(tempfile.mkdtemp(), "_e.json"), hoje=lambda: "2026-11-29")
r = E.retrato(gravando=True)
conferir("gravando = gravacao em falha", [p for p in r["passos"] if p["id"] == "gravacao"][0]["estado"] == "falha")
E.guardar_gravacao("C:/Videos/culto.mkv", True)
r = E.retrato(gravando=False)
conferir("gravacao conferida com o arquivo", [p for p in r["passos"] if p["id"] == "gravacao"][0]["detalhe"] == "C:/Videos/culto.mkv")
conferir("luz pendente = critico pendente", r["critico_pendente"])
E.marcar("luz", True)
conferir("criticos ok", not E.retrato(gravando=False)["critico_pendente"])
conferir("nao completo enquanto ha manual", not E.retrato(gravando=False)["completo"])
conferir("playlist na simulacao nao toca", encerramento.abrir_playlist("https://open.spotify.com/playlist/x", isolado=True)[0] is False)
conferir("playlist sem link diz o que falta", "playlist" in encerramento.abrir_playlist(None)[1])

print("\n== configuracoes")
P = tempfile.mkdtemp()
J = ajustes.Ajustes(P)
limpos, erros = J.validar({"operador.permitir": "192.168.0.20 10.0.0.0/24", "conteudo.musicas.linhas_por_slide": "9",
                           "holyrics.token": "x", "holyrics.qualquer_coisa": "y", "spotify.playlist": "https://exemplo.com"})
conferir("rede valida passa", limpos.get("operador.permitir") == ["192.168.0.20", "10.0.0.0/24"])
conferir("fora da faixa recusado", "conteudo.musicas.linhas_por_slide" in erros)
conferir("chave desconhecida nao entra por aqui", "holyrics.qualquer_coisa" in erros)
conferir("token entra como segredo protegido", "holyrics.token" in limpos and "holyrics.token" in ajustes.SEGREDOS)
conferir("link que nao e do Spotify recusado", "spotify.playlist" in erros)
J.salvar({"operador.permitir": ["192.168.0.20"], "operador.tipos_dos_momentos": {"abertura": "louvor"}})
base = {"operador": {"canal_youtube": "igreja"}, "holyrics": {"token": "segredo"}}
efetivo = ajustes.aplicar(base, J.atuais())
conferir("ajuste vai por cima do config", efetivo["operador"]["permitir"] == ["192.168.0.20"] and efetivo["operador"]["canal_youtube"] == "igreja")
conferir("o config base nao muda", "permitir" not in base["operador"])
conferir("arquivo de ajustes sem segredo", "segredo" not in open(os.path.join(P, "_ajustes.json")).read())
J.salvar({"operador.permitir": None})
conferir("None volta ao config.yaml", "operador.permitir" not in J.atuais())
versoes = J.versoes()
conferir("guarda versoes", len(versoes) >= 2)
J.restaurar(versoes[0])
conferir("restaurar volta a versao", J.atuais().get("operador.permitir") == ["192.168.0.20"], J.atuais())
from ponte import operador as op   # noqa: E402
conferir("tipo do momento pela tela", op.tipo_do_momento("abertura", {}, efetivo) == "louvor")

print("\n== rotas")
import app as ponte   # noqa: E402
ponte._config = ponte.carregar_config()
ponte._contexto = ponte.montar_contexto(ponte._config)
ponte._contexto["obs"] = ponte._contexto["obs_saude"] = obs = simulados.ObsSimulado()
ponte._contexto["holyrics"] = ponte._contexto["holyrics_saude"] = simulados.HolyricsSimulado()
ponte._cues_por_id = ponte.indexar_cues(ponte._config)
ponte._ordens_por_id = ponte.indexar_ordens(ponte._config)
ponte._retomar_ordem(ponte._config)
ponte._ao_vivo["valor"] = ponte._montar_ao_vivo()
ponte._chegada = ponte._montar_chegada()
ponte._estado["obs"] = ponte._ler_estado_obs()
ponte._pedir_estado_ja = lambda: ponte._estado.update(obs=ponte._ler_estado_obs())
cli = ponte.app.test_client()
H = {"X-Ponte-Operador": "1"}
FORA = {"REMOTE_ADDR": "192.168.0.99"}

codigo = cli.post("/api/acesso/codigo", json={"perfil": "acompanhar"}, headers=H).get_json()["codigo"]
conferir("de fora nao gera codigo", cli.post("/api/acesso/codigo", json={"perfil": "operador"}, headers=H, environ_base=FORA).status_code == 403)
fora = ponte.app.test_client()
r = fora.post("/api/parear", json={"codigo": codigo, "nome": "Gestor"}, environ_base=FORA)
conferir("pareia pela rota e recebe cookie", r.status_code == 200 and "ponte_aparelho" in r.headers.get("Set-Cookie", ""))
conferir("cookie HttpOnly e SameSite", "HttpOnly" in r.headers.get("Set-Cookie", "") and "SameSite=Strict" in r.headers.get("Set-Cookie", ""))
conferir("aparelho pareado le o painel", fora.get("/api/operador", environ_base=FORA).status_code == 200)
r = fora.post("/api/operador/acao", json={"tipo": "momento", "momento": "louvor"}, headers=H, environ_base=FORA)
conferir("acompanhar nao comanda pela rota", r.status_code == 403 and r.get_json().get("so_acompanha"))
conferir("acompanhar nao muda configuracao", fora.post("/api/configuracoes", json={"mudancas": {}}, headers=H, environ_base=FORA).status_code == 403)
estranho = ponte.app.test_client()
conferir("sem parear nao le", estranho.get("/api/operador", environ_base=FORA).status_code == 403)

cli.post("/api/operador/acao", json={"tipo": "gravar", "ligar": True}, headers=H)
ponte._pedir_estado_ja()
r = cli.post("/api/operador/acao", json={"tipo": "encerrar_culto", "confirmado": True}, headers=H).get_json()
conferir("encerrar guarda o arquivo da gravacao", any("culto-simulado.mkv" in (p.get("detalhe") or "") for p in r["passos"]), r["passos"])
conferir("musica na simulacao nao toca e nao e erro", any(p["rotulo"] == "Música ambiente" and p["estado"] == "pulado" for p in r["passos"]))
ret = cli.get("/api/operador").get_json()["operador"]["encerramento"]
conferir("encerramento mostra a gravacao conferida", [p for p in ret["passos"] if p["id"] == "gravacao"][0]["estado"] == "ok")
r = cli.post("/api/operador/acao", json={"tipo": "encerramento_passo", "id": "luz", "fazer": True}, headers=H)
conferir("apagar a luz no encerramento pede confirmacao", r.status_code == 409 and r.get_json().get("confirmar"))
h = cli.get("/api/historico").get_json()
conferir("historico tem o encerramento com autoria", any(l["titulo"] == "Culto encerrado" and l["autor"] == "PC da projeção" for l in h["linhas"]), h["resumo"])

r = cli.post("/api/configuracoes", json={"mudancas": {"operador.versiculo.formato": "referencia"}}, headers=H)
conferir("salvar configuracao", r.status_code == 200 and ponte._config["operador"]["versiculo"]["formato"] == "referencia")
r = cli.post("/api/configuracoes", json={"mudancas": {"holyrics.permitir_escrita_no_acervo": True}}, headers=H)
conferir("mudanca sensivel pede confirmacao", r.status_code == 409 and r.get_json().get("sensiveis"))
ponte._estado_do_culto.ir("culto")
r = cli.post("/api/configuracoes", json={"mudancas": {"conteudo.musicas.linhas_por_slide": 3}}, headers=H)
conferir("durante o culto pede confirmacao", r.status_code == 409 and r.get_json().get("durante_culto"))
ponte._estado_do_culto.ir("preparacao")

print("\n== comandos repetidos, reabrir culto, live publica")
r1 = cli.post("/api/operador/acao", json={"tipo": "momento", "momento": "louvor", "id_comando": "abc-1"}, headers=H)
v1 = ponte._ordem["versao"]
r2 = cli.post("/api/operador/acao", json={"tipo": "momento", "momento": "louvor", "id_comando": "abc-1"}, headers=H)
conferir("mesmo id nao executa duas vezes", r2.get_json().get("repetido") and ponte._ordem["versao"] == v1)
ponte._estado_do_culto.ir("pos")
r = cli.post("/api/operador/acao", json={"tipo": "estado", "estado": "culto"}, headers=H)
conferir("reabrir culto encerrado pede confirmacao", r.status_code == 409 and r.get_json().get("confirmar"))
r = cli.post("/api/operador/acao", json={"tipo": "visibilidade", "valor": "public"}, headers=H)
conferir("tornar a live publica pede confirmacao", r.status_code == 409 and r.get_json().get("confirmar"))
ponte._estado_do_culto.ir("preparacao")

conferir("minutos invalidos da 400", cli.post("/api/acesso/intervencao", json={"minutos": "abc"}, headers=H).status_code == 400)
conferir("mudancas em lista da 400", cli.post("/api/configuracoes", json={"mudancas": ["x"]}, headers=H).status_code == 400)

print("\n== conexoes pela tela de configuracoes")
c = cli.get("/api/configuracoes").get_json()
conferir("tela traz o estado dos equipamentos", {"obs", "holyrics", "luz", "youtube", "cultos"} <= set(c["equipamentos"]))
r = cli.post("/api/configuracoes", json={"mudancas": {"obs.host": "192.168.1.50", "obs.senha": "segredo-do-obs-123"}}, headers=H)
conferir("senha nova pede confirmacao", r.status_code == 409 and r.get_json().get("confirmar"))
r = cli.post("/api/configuracoes", json={"mudancas": {"obs.host": "192.168.1.50", "obs.senha": "segredo-do-obs-123"}, "confirmado": True}, headers=H)
conferir("salva conexao e senha", r.status_code == 200 and ponte._config["obs"]["host"] == "192.168.1.50"
         and ponte._config["obs"]["senha"] == "segredo-do-obs-123")
corpo = cli.get("/api/configuracoes").get_data(as_text=True)
conferir("a senha nunca volta para o navegador", "segredo-do-obs-123" not in corpo)
campo = [x for x in cli.get("/api/configuracoes").get_json()["campos"] if x["caminho"] == "obs.senha"][0]
conferir("a tela so sabe que a senha esta definida", campo["valor"] is True and campo["segredo"] and campo["reinicio"])
conferir("endereco invalido recusado", cli.post("/api/configuracoes", json={"mudancas": {"obs.host": "rm -rf /"}}, headers=H).status_code == 400)
conferir("reabrir de fora recusado", cli.post("/api/ponte/reabrir", json={"confirmado": True}, headers=H, environ_base=FORA).status_code == 403)
os.environ.pop("PONTE_INICIADA_PELO_LANCADOR", None)
conferir("reabrir sem o lancador explica", cli.post("/api/ponte/reabrir", json={"confirmado": True}, headers=H).status_code == 409)
cli.post("/api/configuracoes", json={"mudancas": {"obs.host": None, "obs.senha": None}, "confirmado": True}, headers=H)

print("\n== rotas antigas e outra origem")
conferir("outro site nao comanda (Origin)", cli.post("/api/luz/apagar", headers={"Origin": "http://malicioso.example"}).status_code == 403)
conferir("Origin null recusada", cli.post("/api/luz/apagar", headers={"Origin": "null"}).status_code == 403)
conferir("mesma origem passa", cli.post("/api/luz/apagar", headers={"Origin": "http://localhost"}).status_code == 200)
conferir("protecao desligada: painel antigo como sempre", cli.post("/api/luz/apagar", environ_base=FORA).status_code == 200)
ponte._config.setdefault("operador", {})["proteger_rotas_antigas"] = True
conferir("protecao ligada: aparelho sem parear nao comanda", cli.post("/api/luz/apagar", environ_base=FORA).status_code == 403)
conferir("protecao ligada: o proprio PC comanda", cli.post("/api/luz/apagar").status_code == 200)
conferir("protecao ligada: link do pregador continua", cli.post("/api/pregador/qualquer", json={}, environ_base=FORA).status_code != 403)
ponte._config["operador"]["proteger_rotas_antigas"] = False
conferir("guia impresso", cli.get("/guia-impresso").status_code == 200 and "encerramento" in cli.get("/api/guia-impresso").get_json())

print("\n== atualizador e cofre nao mexem nos dados novos")
from ponte import cofre, versao   # noqa: E402
for rel in ("historico/2026-11-29.jsonl", "templo/atual.json", "templo/versoes/a.json", "ajustes_versoes/x.json", "_treino/looks_salvas.yaml"):
    conferir("fora do projeto: " + rel, not versao.e_do_projeto(rel))
conferir("codigo continua no projeto", versao.e_do_projeto("ponte/templo.py") and versao.e_do_projeto("templo.js"))
for nome in ("_lista_do_culto.json", "_aparelhos.json", "_encerramento.json", "_luz_ultimo_quadro.json"):
    conferir("fora do cofre: " + nome, nome in cofre.SO_DAQUI)

print("\n== luz nao apaga ao reiniciar")
from ponte import luz_memoria, luzes   # noqa: E402
caminho_q = os.path.join(tempfile.mkdtemp(), "_q.json")
a = luzes.ClienteAgente()
luz_memoria.ligar(a, luz_memoria.MemoriaDaLuz(caminho_q))
a.aplicar({1: 255, 49: 100})
b = luzes.ClienteAgente()
conferir("depois de reiniciar o quadro volta", luz_memoria.ligar(b, luz_memoria.MemoriaDaLuz(caminho_q)) == 2
         and b.retrato()["canais"] == {"1": 255, "49": 100})
conferir("quadro velho nao volta", luz_memoria.MemoriaDaLuz(caminho_q, agora=lambda: 10 ** 10).ultimo() is None)

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
