"""Ponte do Culto — a versao web (ponte.igrejaparaiso.com.br).

O QUE ISTO E: um ESPELHO. A igreja manda, a web mostra.

A ponte de verdade roda dentro da rede da igreja e fala com OBS, Holyrics e
luzes. Esta aplicacao roda numa VPS e NUNCA chama a igreja: e a igreja que
liga para ca, a cada 2 segundos, entregando o estado do culto e levando os
pedidos que alguem fez por aqui. Por isso:

  * nao ha porta aberta no roteador da igreja;
  * se a internet da igreja cair, o culto nao sente — so esta pagina passa a
    dizer "sem contato com a igreja";
  * tudo que esta aplicacao sabe do culto e o ultimo retrato que recebeu.

O QUE ELA SERVE:
  /chegada   o guia do voluntario — os MESMOS arquivos da pasta ../pc
  /baixar    a versao para instalar nos PCs (a pasta ../pc, em .zip)
  /saude     para monitoramento: {"ok": true, "igreja": true|false}
  /instalar  gera o instalador de um PC novo (um .bat com codigo temporario)

O COFRE: o PC principal entrega aqui a configuracao da igreja (config.yaml,
cenas de luz, a exportacao do OBS). E o que permite montar um PC novo do
zero, ja configurado, mesmo que o principal tenha morrido. Sao SEGREDOS, e
por isso so saem daqui para quem apresenta um codigo de instalacao, que so
quem esta logado consegue gerar e que vale por pouco tempo.

SEGURANCA — este painel fica na internet, entao:
  * tudo pede senha (PONTE_SENHA), menos /saude e a tela de entrar;
  * a igreja se identifica com uma chave (PONTE_CHAVE), diferente da senha;
  * sem as duas variaveis a aplicacao SE RECUSA a subir: um painel que liga
    a transmissao de uma igreja nao pode nascer aberto por esquecimento;
  * o que a web pode pedir a igreja cabe em quatro tipos, e a igreja confere
    de novo do lado dela (ver _pedido_da_web no pc/app.py).

RODAR COM UM PROCESSO SO (gunicorn --workers 1 --threads 8): o estado mora na
memoria. Com dois processos, um receberia o retrato e o outro responderia a
tela com o retrato velho.
"""

import base64
import collections
import hashlib
import hmac
import importlib.util
import io
import json
import os
import re
import secrets
import threading
import time
import uuid
import zipfile
from datetime import timedelta

from flask import (Flask, Response, jsonify, redirect, request, send_file,
                   send_from_directory, session)

AQUI = os.path.dirname(os.path.abspath(__file__))
PASTA_PC = os.path.normpath(os.path.join(AQUI, "..", "pc"))
# Onde o cofre mora. Fora do repositorio e fora da imagem: no conteiner e um
# volume, para sobreviver a reinicio e a atualizacao.
PASTA_DADOS = os.environ.get("PONTE_DADOS", "/dados")
ARQ_COFRE = os.path.join(PASTA_DADOS, "cofre.json")
# A Base da igreja (Alicerce, passo A), uma por revisao: a ultima e as 20
# anteriores. A web guarda e nao altera.
PASTA_BASE = os.path.join(PASTA_DADOS, "base")
REVISOES_GUARDADAS = 21

SENHA = os.environ.get("PONTE_SENHA", "").strip()
CHAVE = os.environ.get("PONTE_CHAVE", "")
if len(SENHA) < 8 or len(CHAVE) < 24:
    raise SystemExit(
        "A versao web nao sobe sem PONTE_SENHA (8+ caracteres) e PONTE_CHAVE "
        "(24+ caracteres) no ambiente. Veja apps/ponte/docs/IMPLANTAR-NA-VPS.md.")

# Quanto tempo sem a igreja ligar ate dizer "sem contato". Ela liga a cada 2s.
SILENCIO_MAXIMO = 15.0

app = Flask(__name__, static_folder=None)
app.secret_key = os.environ.get("PONTE_SEGREDO") or secrets.token_hex(32)
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    # Atras de HTTPS (o normal na VPS) o cookie so viaja cifrado. PONTE_HTTP=1
    # desliga isso, e existe so para testar em http://127.0.0.1.
    SESSION_COOKIE_SECURE=os.environ.get("PONTE_HTTP") != "1",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
    # 12 MB: a exportacao do OBS vai dentro do cofre, em base64.
    MAX_CONTENT_LENGTH=12 * 1024 * 1024,
)

# A versao do projeto que esta pasta pc/ tem. E com ela que cada PC descobre
# que esta atras. O calculo mora em pc/ponte/versao.py, para os dois lados
# usarem exatamente a mesma conta.
_espec = importlib.util.spec_from_file_location(
    "ponte_versao", os.path.join(PASTA_PC, "ponte", "versao.py"))
_mod_versao = importlib.util.module_from_spec(_espec)
_espec.loader.exec_module(_mod_versao)
VERSAO = _mod_versao.calcular(PASTA_PC)
# Nome e impressao de cada arquivo: e com isto que um PC confere, um a um, se
# tem o que a web tem. O que mais houver na pasta dele nao entra na conta.
ARQUIVOS = _mod_versao.impressoes(PASTA_PC)
SUBIU_EM = time.time()

# Erros ao GlitchTip (projeto ponte): SENTRY_DSN em /etc/ponte-web.env. Sem
# ele, nada e enviado. A limpeza de dados mora em pc/ponte/erros.py, a mesma
# dos PCs.
_espec_erros = importlib.util.spec_from_file_location(
    "ponte_erros", os.path.join(PASTA_PC, "ponte", "erros.py"))
_mod_erros = importlib.util.module_from_spec(_espec_erros)
_espec_erros.loader.exec_module(_mod_erros)
_mod_erros.ligar(_mod_erros.qual_dsn(os.environ, None), "web", VERSAO)

_tranca = threading.Lock()
_igreja = {"chegada": None, "painel": None, "em": 0.0, "maquina": "",
           # a letra das musicas do dia: grande e muda pouco, entao a igreja
           # so manda quando muda (ver pc/ponte/espelho.py)
           "conteudo": None}
_fila = collections.deque(maxlen=50)
_tentativas = {}          # ip -> [quantas erradas, ate quando esta bloqueado]
_codigos = {}             # codigo de instalacao -> [vale ate, usos que restam]

VALIDADE_CODIGO = 30 * 60   # segundos
USOS_CODIGO = 5             # a instalacao pode falhar no meio e ser repetida
PAPEIS = ("holyrics", "transmissao", "som")


def _ip():
    """O endereco de quem esta do outro lado, para o limite de tentativas.

    Ha UM proxy na frente (o Nginx Proxy Manager), e ele ACRESCENTA o
    endereco real no FIM do X-Forwarded-For. O comeco do cabecalho e o que o
    visitante quiser escrever: a primeira versao lia o comeco, e bastava
    mandar um valor diferente a cada tentativa para nunca ser bloqueado.
    """
    partes = [p.strip() for p in request.headers.get("X-Forwarded-For", "").split(",") if p.strip()]
    return partes[-1] if partes else (request.remote_addr or "?")


def _bloqueado(ip):
    with _tranca:
        return time.time() < _tentativas.get(ip, [0, 0.0])[1]


def _errou(ip):
    """Cinco erradas seguidas travam aquele endereco por um minuto."""
    with _tranca:
        erradas = _tentativas.get(ip, [0, 0.0])[0] + 1
        _tentativas[ip] = [0, time.time() + 60] if erradas >= 5 else [erradas, 0.0]


def _igreja_viva():
    return _igreja["chegada"] is not None and time.time() - _igreja["em"] <= SILENCIO_MAXIMO


def _logado():
    return session.get("ok") is True


@app.before_request
def _porteiro():
    # /api/cofre e /api/instalar/pacote conferem a propria credencial (chave e
    # codigo); /instalar.ps1 e so o roteiro, sem segredo nenhum.
    livre = ("/entrar", "/saude", "/api/espelho", "/guia.css",
             "/api/cofre", "/api/instalar/pacote", "/instalar.ps1",
             # O projeto e publico (esta no GitHub): a versao e o pacote de
             # atualizacao nao levam segredo nenhum, e os PCs secundarios, que
             # nao guardam chave, precisam alcanca-los.
             "/api/versao", "/api/atualizacao/pacote",
             # Um PC da igreja perguntando onde o principal esta. Responde so
             # para quem chega da mesma internet que a igreja.
             "/api/principal",
             # A imagem padrao da live: a igreja busca com a chave; a equipe
             # ve e troca logada. A rota confere uma das duas.
             "/api/miniatura")
    # O celular do pregador entra SEM a senha da equipe: quem autoriza e o
    # codigo do link, conferido em cada rota contra o resumo que a igreja
    # mandou. /api/espelho/pedidos confere a chave da igreja, como /api/espelho.
    if request.path.startswith(("/pregador/", "/api/pregador/", "/musico/", "/api/musico/")) \
            or request.path == "/api/espelho/pedidos":
        return None
    if request.path in livre or _logado():
        return None
    if request.path.startswith("/api/"):
        return jsonify({"erro": "entre com a senha", "entrar": True}), 401
    return redirect("/entrar")


# -- entrar ------------------------------------------------------------------

# A tela de entrar. Sozinha num arquivo so (sem depender do guia.css): e a
# unica pagina que qualquer pessoa da internet ve, e tem que abrir inteira
# mesmo se o resto falhar.
#
# O que ela cuida, porque ja deu problema (12/11/2026): o teclado do celular
# poe um espaco depois da palavra que completa, e a senha "certa" era
# recusada. O espaco das pontas e tirado aqui, antes de enviar, e de novo no
# servidor. Tambem: sem maiuscula automatica, sem corretor, e um botao para
# ver o que foi digitado.
PAGINA_ENTRAR = """<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Entrar — Ponte do Culto</title>
<style>
:root{--fundo:#0b1016;--caixa:#131b24;--linha:#243040;--borda:#3a4757;--texto:#e8eef6;--suave:#b9c6d6;--apagado:#8fa0b4;
  --marca:#2563eb;--erro-fundo:#2a1114;--erro-borda:#7a2626;--erro-texto:#f8a5a5}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:var(--fundo);color:var(--texto);
  font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  display:flex;align-items:center;justify-content:center;
  padding:max(20px,env(safe-area-inset-top)) 16px max(20px,env(safe-area-inset-bottom))}
main{width:100%;max-width:420px;display:flex;flex-direction:column;gap:20px}
h1{margin:0;font-size:clamp(30px,8vw,40px);font-weight:800;letter-spacing:-.03em;line-height:1.05}
.sub{margin:6px 0 0;color:var(--suave);font-size:16px}
form{background:var(--caixa);border:1px solid var(--linha);border-radius:20px;padding:22px;display:flex;flex-direction:column;gap:14px}
label{font-size:14px;font-weight:600;color:var(--suave)}
.campo{position:relative;display:flex}
input{flex:1;min-width:0;height:56px;border-radius:14px;border:1px solid var(--borda);background:var(--fundo);color:var(--texto);
  padding:0 96px 0 16px;font:inherit;font-size:18px}
input:focus-visible,button:focus-visible{outline:3px solid #60a5fa;outline-offset:2px}
.ver{position:absolute;right:6px;top:6px;height:44px;min-width:80px;padding:0 12px;border-radius:10px;border:1px solid var(--borda);
  background:var(--caixa);color:var(--suave);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.entrar{height:56px;border-radius:14px;border:none;background:var(--marca);color:#fff;font:inherit;font-size:17px;font-weight:700;cursor:pointer}
.entrar:disabled{opacity:.6;cursor:wait}
.faixa{border-radius:12px;padding:10px 14px;font-size:15px;background:var(--erro-fundo);border:1px solid var(--erro-borda);color:var(--erro-texto)}
.dica{margin:0;font-size:13px;color:var(--apagado)}
.pe{margin:0;text-align:center;font-size:13px;color:var(--apagado)}
</style></head>
<body><main>
<div><h1>Ponte do Culto</h1><p class="sub">Igreja Paraíso · equipe de multimídia</p></div>
<form method="post" action="/entrar" id="f" autocomplete="on">
__AVISO__
<label for="senha">Senha da equipe</label>
<div class="campo">
<input id="senha" name="senha" type="password" autocomplete="current-password" autocapitalize="none"
  autocorrect="off" spellcheck="false" enterkeyhint="go" required autofocus>
<button type="button" class="ver" id="ver" aria-pressed="false" aria-controls="senha">Mostrar</button>
</div>
<p class="dica">Maiúsculas e minúsculas contam. Espaço no começo ou no fim é ignorado.</p>
<button class="entrar" type="submit" id="entrar">Entrar</button>
</form>
<p class="pe">Não sabe a senha? Peça a quem coordena a equipe.</p>
</main>
<script>
(function () {
  var campo = document.getElementById('senha'), ver = document.getElementById('ver'), botao = document.getElementById('entrar');
  ver.addEventListener('click', function () {
    var aberta = campo.type === 'text';
    campo.type = aberta ? 'password' : 'text';
    ver.textContent = aberta ? 'Mostrar' : 'Esconder';
    ver.setAttribute('aria-pressed', aberta ? 'false' : 'true');
    campo.focus();
  });
  document.getElementById('f').addEventListener('submit', function (evento) {
    campo.value = campo.value.trim();
    if (!campo.value) { evento.preventDefault(); campo.focus(); return; }
    botao.disabled = true; botao.textContent = 'Entrando…';
  });
})();
</script>
</body></html>"""


@app.get("/entrar")
def entrar():
    if _logado():
        return redirect("/")
    return PAGINA_ENTRAR.replace("__AVISO__", "")


@app.post("/entrar")
def entrar_enviar():
    ip = _ip()
    if _bloqueado(ip):
        aviso = '<div class="faixa" role="alert">Muitas tentativas seguidas. Espere um minuto e tente de novo.</div>'
        return PAGINA_ENTRAR.replace("__AVISO__", aviso), 429
    # O espaco das pontas nao faz parte da senha: e o que o teclado do
    # celular poe sozinho depois de completar uma palavra.
    digitada = request.form.get("senha", "").strip()
    if hmac.compare_digest(digitada.encode("utf-8"), SENHA.encode("utf-8")):
        with _tranca:
            _tentativas.pop(ip, None)
        session.permanent = True
        session["ok"] = True
        return redirect("/")
    # A senha e uma so, compartilhada pela equipe, entao adivinhar tem que
    # custar caro.
    _errou(ip)
    time.sleep(1.0)
    aviso = ('<div class="faixa" role="alert">Senha errada. Confira maiúsculas e minúsculas; '
             'o botão Mostrar deixa ver o que foi digitado.</div>')
    return PAGINA_ENTRAR.replace("__AVISO__", aviso), 401


@app.get("/sair")
def sair():
    session.clear()
    return redirect("/entrar")


# -- paginas: os mesmos arquivos que os PCs usam ------------------------------

@app.get("/")
def raiz():
    return redirect("/painel")


def _painel_novo():
    """A igreja ja manda o retrato do painel ao vivo? Um PC com codigo antigo
    nao manda `versao_do_painel`, e para ele a tela certa e a antiga."""
    with _tranca:
        painel = _igreja["painel"] or {}
    try:
        return int(painel.get("versao_do_painel") or 1) >= 2
    except (TypeError, ValueError):
        return False


@app.get("/painel")
def pagina_painel():
    """O painel do culto: o MESMO arquivo que o PC da igreja usa."""
    return send_from_directory(PASTA_PC, "ao-vivo.html" if _painel_novo() else "painel.html")


@app.get("/painel-antigo")
def pagina_painel_antigo():
    return send_from_directory(PASTA_PC, "painel.html")


@app.get("/ao-vivo.css")
def ao_vivo_css():
    return send_from_directory(PASTA_PC, "ao-vivo.css")


@app.get("/ao-vivo.js")
def ao_vivo_js():
    return send_from_directory(PASTA_PC, "ao-vivo.js")


@app.get("/chegada")
def pagina_chegada():
    return send_from_directory(PASTA_PC, "chegada.html")


@app.get("/guia.js")
def guia_js():
    return send_from_directory(PASTA_PC, "guia.js")


@app.get("/guia.css")
def guia_css():
    return send_from_directory(PASTA_PC, "guia.css")


# -- o que a tela pergunta ----------------------------------------------------

def _retrato_para_a_tela():
    with _tranca:
        viva = _igreja_viva()
        chegada = _igreja["chegada"]
        ha = time.time() - _igreja["em"] if _igreja["em"] else None
    corpo = {"papel": "web", "nome": "Painel na web", "e_principal": False, "local": {},
             "painel_local": "", "principal_ok": viva, "chegada": chegada}
    if not viva:
        corpo["erro"] = ("A igreja ainda não se conectou a esta versão web." if ha is None
                         else "Sem contato com a igreja há {:.0f} segundos. "
                              "O que está na tela pode estar velho.".format(ha))
    return corpo


@app.get("/api/aqui")
def aqui():
    return jsonify(_retrato_para_a_tela())


def _pedir(tipo, passo=None):
    """Poe um pedido na fila que a igreja busca. Nada acontece AQUI."""
    if not request.is_json:
        return jsonify({"erro": "pedido sem corpo JSON"}), 400
    with _tranca:
        if not _igreja_viva():
            return jsonify({"ok": False, "erro": "sem contato com a igreja",
                            "texto": "Sem contato com a igreja — o pedido não foi enviado."}), 503
        _fila.append({"tipo": tipo, "passo": passo,
                      "corpo": request.get_json(silent=True) or {}, "em": time.time()})
        chegada = _igreja["chegada"]
    if tipo == "acao":
        return jsonify({"ok": True, "chegada": chegada,
                        "texto": "Pedido enviado para a igreja. Acompanhe na tela."})
    # Para os outros a tela espera o retrato de volta. Vai o ultimo conhecido;
    # o novo chega na proxima vez que a igreja ligar, em uns 2 segundos.
    return jsonify(chegada)


@app.post("/api/aqui/feito/<passo_id>")
def aqui_feito(passo_id):
    return _pedir("feito", passo_id)


@app.post("/api/aqui/acao/<passo_id>")
def aqui_acao(passo_id):
    return _pedir("acao", passo_id)


@app.post("/api/aqui/culto")
def aqui_culto():
    return _pedir("culto")


@app.post("/api/aqui/recomecar")
def aqui_recomecar():
    return _pedir("recomecar")


@app.get("/api/aqui/imagem")
def aqui_imagem():
    # A foto do OBS nao sobe para a web: seria mandar a imagem do culto para a
    # internet a cada 2 segundos sem ninguem pedir.
    return jsonify({"erro": "a foto do OBS so aparece na rede da igreja"}), 404


# -- o painel do culto ---------------------------------------------------------

# O que a web pode pedir no painel. A igreja confere de novo do lado dela
# (_acao_do_painel no pc/app.py) e pode recusar tudo com uma chave no painel
# local. "ordem" (trocar a ordem do culto inteira) fica de fora de proposito.
ACOES_DO_PAINEL = ("ir", "gravar", "transmitir", "tela_preta", "recado", "cena_luz",
                   "apagar_luz", "modo_luz", "cortar", "visibilidade", "retorno",
                   # ligar e parar a luz do teto que segue alguem (o botao do
                   # cartao da Luz). A igreja so mexe a luz com tudo pronto.
                   "seguir_ligar", "parar_seguir",
                   # a caixinha "Transição suave" do cartao da Luz
                   "luz_suave",
                   # do painel ao vivo. Passar slide do louvor NAO entra: entre
                   # o toque e o telao haveria ate 4 segundos.
                   "cena_transmissao", "clima",
                   # ir para um item do roteiro (momento ou musica), como o "ir"
                   "roteiro_ir",
                   # 19/11/2026: abrir os slides da Palavra, o Pix e a live.
                   "slides_palavra", "pix", "live")


@app.get("/api/painel")
def painel_retrato():
    with _tranca:
        viva = _igreja_viva()
        painel = _igreja["painel"]
        ha = time.time() - _igreja["em"] if _igreja["em"] else None
    corpo = dict(painel or {})
    corpo.update({"local": False, "viva": viva, "versao_da_web": VERSAO})
    if not viva:
        corpo["erro"] = ("A igreja ainda não se conectou a esta versão web." if ha is None
                         else "Sem contato com a igreja há {:.0f} segundos. "
                              "O que está na tela pode estar velho.".format(ha))
    elif painel is None:
        corpo["erro"] = ("O PC da igreja está numa versão antiga, que ainda não manda o painel "
                         "do culto para cá. Atualize a ponte de lá.")
    return jsonify(corpo)


@app.post("/api/painel/acao")
def painel_acao():
    dados = request.get_json(silent=True)
    if not isinstance(dados, dict) or dados.get("tipo") not in ACOES_DO_PAINEL:
        return jsonify({"erro": "o painel na web não faz isso"}), 400
    with _tranca:
        if not _igreja_viva():
            return jsonify({"erro": "Sem contato com a igreja — o pedido não foi enviado."}), 503
        if not ((_igreja["painel"] or {}).get("remoto") or {}).get("aceita", False):
            return jsonify({"erro": "Os comandos pela web estão desligados na igreja."}), 403
        # Um id por pedido: a igreja devolve o resultado dele no retrato
        # (resultados_web), e a tela mostra "feito" ou "falhou".
        ident = uuid.uuid4().hex[:12]
        dados = dict(dados, id_pedido=ident)
        _fila.append({"tipo": "painel", "passo": None, "corpo": dados, "em": time.time()})
    return jsonify({"ok": True, "enviado": True, "id_pedido": ident,
                    "titulo": "Pedido enviado para a igreja", "detalhe": "acompanhe na tela"})


@app.get("/api/painel/conteudo")
def painel_conteudo():
    with _tranca:
        conteudo = _igreja["conteudo"]
    return jsonify(conteudo or {"versao": None, "musicas": []})


@app.get("/api/painel/imagem")
def painel_imagem():
    """A imagem ao vivo do OBS nao vem para a web, de proposito: pesaria a
    internet da igreja durante a transmissao."""
    return Response(status=204)


# -- o som de longe (pc/ponte/som/remoto.py) -------------------------------------
#
# Acoes de mesa pela URL oficial. Duas chaves: a senha da equipe (porteiro) E
# um aparelho pareado com codigo gerado no PC do som. A web so confere o que a
# igreja anunciou (resumos SHA-256, como o link do pregador) e poe o pedido na
# fila; quem decide e o PC do som, que confere tudo de novo. Nada de audio nem
# de OSC passa por aqui.

COOKIE_SOM = "ponte_som"
_som_pedidos = collections.deque(maxlen=40)     # ids dos pedidos do som feitos daqui


def _som_retrato():
    with _tranca:
        return _igreja_viva(), dict(_igreja.get("som") or {}), list(((_igreja["painel"] or {}).get("resultados_web") or []))


def _som_aparelho(som):
    token = request.cookies.get(COOKIE_SOM) or ""
    if len(token) < 32:
        return None
    h = hashlib.sha256(token.encode("utf-8")).hexdigest()
    for a in som.get("aparelhos") or []:
        if isinstance(a, dict) and hmac.compare_digest(str(a.get("resumo") or ""), h):
            return a
    return None


def _som_csrf():
    # cabecalho proprio: outro site nao consegue mandar sem preflight (CORS)
    if request.headers.get("X-Ponte-Operador") != "1":
        return jsonify({"erro": "pedido sem a marca do painel"}), 403
    return None


@app.get("/som")
def pagina_som_longe():
    return send_from_directory(PASTA_PC, "som-longe.html")


@app.get("/api/som-longe")
def som_longe_retrato():
    viva, som, resultados = _som_retrato()
    aparelho = _som_aparelho(som) if som else None
    ids = set(_som_pedidos)
    corpo = {"viva": viva, "tem_som": bool(som), "ativo": bool(som.get("ativo")),
             "estado": som.get("estado") or {}, "codigos": bool(som.get("codigos")),
             "pareado": {"nome": aparelho.get("nome"), "perfil": aparelho.get("perfil"),
                         "pode": bool(aparelho.get("pode"))} if aparelho else None,
             "resultados": [r for r in resultados if isinstance(r, dict) and r.get("id") in ids][:8]}
    if aparelho:
        corpo["acoes"] = som.get("acoes") or []
    if not viva:
        corpo["erro"] = "Sem contato com a igreja."
    elif not som:
        corpo["erro"] = "O estúdio de som não está ligado na igreja (ou falta a chave entre os PCs)."
    return jsonify(corpo)


def _som_enfileirar(corpo):
    ident = uuid.uuid4().hex[:12]
    with _tranca:
        if not _igreja_viva():
            return None
        _fila.append({"tipo": "som", "passo": None, "em": time.time(),
                      "corpo": dict(corpo, id_pedido=ident, em=time.time())})
        _som_pedidos.append(ident)
    return ident


@app.post("/api/som-longe/parear")
def som_longe_parear():
    recusa = _som_csrf()
    if recusa is not None:
        return recusa
    ip = _ip()
    if _bloqueado(ip):
        return jsonify({"erro": "Muitas tentativas. Espere um minuto."}), 429
    dados = request.get_json(silent=True) or {}
    codigo = re.sub(r"[\s-]", "", str(dados.get("codigo") or "")).upper()[:16]
    viva, som, _ = _som_retrato()
    agora = time.time()
    h = hashlib.sha256(codigo.encode("utf-8")).hexdigest()
    valido = any(isinstance(c, dict) and hmac.compare_digest(str(c.get("resumo") or ""), h)
                 and isinstance(c.get("expira_em"), (int, float)) and agora < c["expira_em"]
                 for c in som.get("codigos") or [])
    if not codigo or not valido:
        _errou(ip)
        return jsonify({"erro": "Código errado ou vencido. Gere outro no PC do som."}), 404
    token = secrets.token_urlsafe(32)
    ident = _som_enfileirar({"op": "parear", "codigo": codigo, "token": token})
    if ident is None:
        return jsonify({"erro": "Sem contato com a igreja — o pedido não foi enviado."}), 503
    resposta = jsonify({"ok": True, "id_pedido": ident, "titulo": "Pareando com o PC do som…"})
    resposta.set_cookie(COOKIE_SOM, token, max_age=180 * 24 * 3600, httponly=True, samesite="Strict",
                        secure=os.environ.get("PONTE_HTTP") != "1", path="/")
    return resposta


@app.post("/api/som-longe/esquecer")
def som_longe_esquecer():
    recusa = _som_csrf()
    if recusa is not None:
        return recusa
    resposta = jsonify({"ok": True})
    resposta.delete_cookie(COOKIE_SOM, path="/")
    return resposta


@app.post("/api/som-longe/<op>")
def som_longe_acao(op):
    recusa = _som_csrf()
    if recusa is not None:
        return recusa
    if op not in ("executar", "desfazer"):
        return jsonify({"erro": "o som de longe não faz isso"}), 400
    dados = request.get_json(silent=True) or {}
    viva, som, _ = _som_retrato()
    if not viva or not som:
        return jsonify({"erro": "Sem contato com o som da igreja — o pedido não foi enviado."}), 503
    if not som.get("ativo"):
        return jsonify({"erro": "O controle de longe está desligado no PC do som."}), 403
    aparelho = _som_aparelho(som)
    if aparelho is None:
        return jsonify({"erro": "Este aparelho não está pareado com o PC do som."}), 403
    if not aparelho.get("pode"):
        return jsonify({"erro": "O perfil deste aparelho não comanda agora."}), 403
    acao = str(dados.get("acao") or "")
    if acao not in [a.get("id") for a in som.get("acoes") or [] if isinstance(a, dict)]:
        return jsonify({"erro": "Ação desconhecida."}), 404
    ident = _som_enfileirar({"op": op, "acao": acao, "confirmado": dados.get("confirmado") is True,
                             "token": request.cookies.get(COOKIE_SOM)})
    if ident is None:
        return jsonify({"erro": "Sem contato com a igreja — o pedido não foi enviado."}), 503
    return jsonify({"ok": True, "id_pedido": ident, "titulo": "Pedido enviado ao PC do som"})


@app.get("/api/versao")
def versao():
    return jsonify({"versao": VERSAO, "em": SUBIU_EM, "arquivos": ARQUIVOS})


@app.get("/api/atualizacao/pacote")
def atualizacao_pacote():
    """So o projeto. E o que um PC busca para se atualizar."""
    return send_file(_zip_pc(), mimetype="application/zip", as_attachment=True,
                     download_name="ponte-do-culto-pc.zip")


# -- o celular do pregador ------------------------------------------------------
#
# A igreja entrega, junto do retrato, o RESUMO (SHA-256) do codigo do link e a
# validade. Aqui so se confere: o codigo que o celular apresenta tem esse
# resumo? A web nunca chama a igreja: o toque entra na fila e a igreja busca.

_chegou_toque = threading.Condition(_tranca)


def _link_do_pregador(codigo, de="palavra"):
    """True se o codigo confere com o que a igreja anunciou e ainda vale.
    `de` e o bloco do retrato que traz o link: "palavra" (o pregador) ou
    "musico"."""
    with _tranca:
        if not _igreja_viva():
            return False
        link = ((_igreja["painel"] or {}).get(de) or {}).get("link") or {}
    resumo, expira = link.get("resumo"), link.get("expira_em")
    if not resumo or not isinstance(expira, (int, float)) or time.time() >= expira:
        return False
    return hmac.compare_digest(hashlib.sha256(str(codigo).encode("utf-8")).hexdigest(), str(resumo))


def _porteiro_do_musico(codigo):
    ip = _ip()
    if _bloqueado(ip):
        return jsonify({"erro": "muitas tentativas. Espere um minuto."}), 429
    if not _link_do_pregador(codigo, "musico"):
        _errou(ip)
        return jsonify({"erro": "este link não vale mais, ou a igreja está sem internet. "
                                "Peça outro à equipe."}), 404
    return None


@app.get("/musico/<codigo>")
def pagina_musico(codigo):
    if _porteiro_do_musico(codigo) is not None:
        return Response("Este link não vale mais, ou a igreja está sem internet. "
                        "Peça outro à equipe de multimídia.",
                        status=404, mimetype="text/plain; charset=utf-8")
    return send_from_directory(PASTA_PC, "musico.html")


@app.get("/api/musico/<codigo>")
def musico_retrato(codigo):
    recusa = _porteiro_do_musico(codigo)
    if recusa is not None:
        return recusa
    with _tranca:
        tela = dict(((_igreja["painel"] or {}).get("musico") or {}).get("tela") or {})
    tela["local"] = False
    return jsonify(tela)


@app.post("/api/musico/<codigo>")
def musico_agir(codigo):
    recusa = _porteiro_do_musico(codigo)
    if recusa is not None:
        return recusa
    dados = request.get_json(silent=True) or {}
    if dados.get("acao") not in ("proximo", "voltar", "repetir", "pular", "proxima_musica", "desfazer"):
        return jsonify({"erro": "o celular do músico não faz isso"}), 400
    with _chegou_toque:
        _fila.append({"tipo": "musico", "passo": None, "em": time.time(),
                      "corpo": {"codigo": codigo, "acao": dados["acao"], "parte": dados.get("parte"),
                                "visto": dados.get("visto")}})
        _chegou_toque.notify_all()
    return jsonify({"ok": True, "enviado": True})


def _porteiro_do_pregador(codigo):
    """None se pode passar; senao a resposta de recusa. Cinco codigos errados
    do mesmo endereco travam por um minuto, como no login."""
    ip = _ip()
    if _bloqueado(ip):
        return jsonify({"erro": "muitas tentativas. Espere um minuto."}), 429
    if not _link_do_pregador(codigo):
        _errou(ip)
        return jsonify({"erro": "este link não vale mais, ou a igreja está sem internet. "
                                "Peça outro à equipe."}), 404
    return None


@app.get("/pregador/<codigo>")
def pagina_pregador(codigo):
    if _porteiro_do_pregador(codigo) is not None:
        return Response("Este link não vale mais, ou a igreja está sem internet. "
                        "Peça outro à equipe de multimídia.",
                        status=404, mimetype="text/plain; charset=utf-8")
    return send_from_directory(PASTA_PC, "pregador.html")


@app.get("/api/pregador/<codigo>")
def pregador_retrato(codigo):
    recusa = _porteiro_do_pregador(codigo)
    if recusa is not None:
        return recusa
    with _tranca:
        retrato = dict((_igreja["painel"] or {}).get("palavra") or {})
        slides = (_igreja["conteudo"] or {}).get("palavra") or []
        agora = (_igreja["painel"] or {}).get("agora")
    retrato.pop("link", None)
    retrato.update({"slides": slides, "agora": agora, "local": False})
    return jsonify(retrato)


@app.post("/api/pregador/<codigo>")
def pregador_passar(codigo):
    recusa = _porteiro_do_pregador(codigo)
    if recusa is not None:
        return recusa
    dados = request.get_json(silent=True) or {}
    if dados.get("para") not in ("proximo", "anterior"):
        return jsonify({"erro": "o celular do pregador só passa os slides"}), 400
    with _chegou_toque:
        _fila.append({"tipo": "pregador", "passo": None, "em": time.time(),
                      "corpo": {"codigo": codigo, "para": dados["para"], "visto": dados.get("visto")}})
        _chegou_toque.notify_all()
    return jsonify({"ok": True, "enviado": True})


@app.post("/api/espelho/pedidos")
def espelho_pedidos():
    """A igreja pendurada esperando o toque do pregador (ate 20 s). So entrega
    pedidos do tipo "pregador"; os outros continuam indo pela volta normal."""
    if not hmac.compare_digest(request.headers.get("X-Ponte-Chave", ""), CHAVE):
        return jsonify({"erro": "chave errada"}), 403
    limite = time.time() + 20.0
    with _chegou_toque:
        while True:
            agora = time.time()
            dele = [c for c in _fila if c["tipo"] in ("pregador", "musico") and agora - c["em"] <= 60]
            if dele or agora >= limite:
                for comando in [c for c in _fila if c["tipo"] in ("pregador", "musico")]:
                    _fila.remove(comando)
                break
            _chegou_toque.wait(timeout=limite - agora)
    return jsonify({"comandos": [{k: c[k] for k in ("tipo", "passo", "corpo")} for c in dele]})


# -- a igreja ligando ---------------------------------------------------------

_ENDERECO_LOCAL = re.compile(
    r"^http://(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}"
    r"|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):\d{2,5}$")


# -- a imagem padrao da live ----------------------------------------------------

ARQ_MINIATURA = os.path.join(PASTA_DADOS, "miniatura.img")
MINIATURA_MAXIMA = 2 * 1024 * 1024        # o limite do YouTube


def _tipo_da_imagem(dados):
    if dados[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if dados[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    return None


PAGINA_MINIATURA = """<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Imagem da live — Ponte do Culto</title><link rel="stylesheet" href="/guia.css"></head>
<body><div class="tela" style="max-width:760px">
<div><h1 class="ola">Imagem da live</h1>
<div class="sub">É a miniatura que o botão <b>Configurar a live</b> põe no YouTube. Fica até alguém trocar.</div></div>
__AVISO__
__ATUAL__
<form method="post" action="/api/miniatura" enctype="multipart/form-data" style="display:flex;flex-direction:column;gap:12px">
<label class="sub" for="imagem" style="font-size:16px">Trocar por outra (JPG ou PNG, até 2 MB, de preferência 1280×720)</label>
<input id="imagem" name="imagem" type="file" accept="image/jpeg,image/png" required style="font-size:16px">
<button class="bt forte largo" type="submit">Guardar esta imagem</button>
</form>
<a class="leve" href="/">Voltar ao painel</a>
</div></body></html>"""


@app.get("/miniatura")
def pagina_miniatura():
    if os.path.exists(ARQ_MINIATURA):
        quando = time.strftime("%d/%m/%Y %H:%M", time.localtime(os.path.getmtime(ARQ_MINIATURA)))
        atual = ('<img src="/api/miniatura?v={}" alt="A imagem padrão da live" '
                 'style="width:100%;max-width:640px;aspect-ratio:16/9;object-fit:cover;border-radius:14px;'
                 'border:1px solid #243040"><div class="sub" style="font-size:14px">Guardada em {}.</div>'
                 ).format(int(os.path.getmtime(ARQ_MINIATURA)), quando)
    else:
        atual = '<div class="faixa aviso">Ainda não há imagem padrão. A live vai sem miniatura até alguém subir uma.</div>'
    aviso = {"ok": '<div class="faixa" style="background:#0d2a18;border:1px solid #1f6b3c;color:#6ee7a0">Imagem guardada.</div>',
             "grande": '<div class="faixa erro">A imagem passou de 2 MB, o limite do YouTube.</div>',
             "tipo": '<div class="faixa erro">Só JPG ou PNG.</div>'}.get(request.args.get("r"), "")
    return PAGINA_MINIATURA.replace("__AVISO__", aviso).replace("__ATUAL__", atual)


@app.get("/api/miniatura")
def miniatura():
    """A imagem padrao. Para a igreja (com a chave) ou para quem esta logado."""
    pela_chave = hmac.compare_digest(request.headers.get("X-Ponte-Chave", ""), CHAVE)
    if not pela_chave and not _logado():
        return jsonify({"erro": "entre com a senha", "entrar": True}), 401
    try:
        with open(ARQ_MINIATURA, "rb") as arq:
            dados = arq.read()
    except OSError:
        return jsonify({"erro": "ainda nao ha imagem padrao"}), 404
    resposta = send_file(io.BytesIO(dados), mimetype=_tipo_da_imagem(dados) or "application/octet-stream")
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


@app.post("/api/miniatura")
def miniatura_trocar():
    if not _logado():
        return jsonify({"erro": "entre com a senha", "entrar": True}), 401
    arquivo = request.files.get("imagem")
    dados = arquivo.read(MINIATURA_MAXIMA + 1) if arquivo else b""
    if len(dados) > MINIATURA_MAXIMA:
        return redirect("/miniatura?r=grande")
    if not dados or _tipo_da_imagem(dados) is None:
        return redirect("/miniatura?r=tipo")
    os.makedirs(PASTA_DADOS, exist_ok=True)
    provisorio = ARQ_MINIATURA + ".novo"
    with open(provisorio, "wb") as arq:
        arq.write(dados)
    os.replace(provisorio, ARQ_MINIATURA)
    return redirect("/miniatura?r=ok")


@app.get("/api/principal")
def onde_esta_o_principal():
    """Onde o PC principal atende na rede da igreja.

    Quem pergunta e um PC secundario (o do som, o notebook) que perdeu o
    principal porque o roteador trocou o endereco dele. So responde para
    quem chega da MESMA internet que a igreja: para o resto do mundo, o
    endereco da rede interna nao tem serventia e nao e da conta de ninguem.
    """
    with _tranca:
        viva = _igreja_viva()
        enderecos = list(_igreja.get("enderecos") or [])
        ip_da_igreja = _igreja.get("ip_publico")
    if not viva:
        return jsonify({"erro": "a igreja nao esta conectada agora"}), 404
    if not ip_da_igreja or _ip() != ip_da_igreja:
        return jsonify({"erro": "so respondo para quem esta na rede da igreja"}), 403
    return jsonify({"enderecos": enderecos})


@app.post("/api/espelho")
def espelho():
    """A ponte da igreja entrega o retrato e leva os pedidos."""
    if not hmac.compare_digest(request.headers.get("X-Ponte-Chave", ""), CHAVE):
        return jsonify({"erro": "chave errada"}), 403
    dados = request.get_json(silent=True) or {}
    chegada = dados.get("chegada")
    if not isinstance(chegada, dict) or "passos" not in chegada:
        return jsonify({"erro": "retrato invalido"}), 400
    agora = time.time()
    with _tranca:
        painel = dados.get("painel")
        som = dados.get("som")
        _igreja.update({"chegada": chegada, "em": agora, "maquina": str(dados.get("maquina") or ""),
                        "painel": painel if isinstance(painel, dict) else None,
                        "som": som if isinstance(som, dict) else None})
        # Onde o principal atende na rede da igreja, e de que internet ele
        # liga. Ver /api/principal.
        rede = dados.get("rede") if isinstance(dados.get("rede"), dict) else {}
        _igreja["enderecos"] = [u for u in (rede.get("enderecos") or [])
                                if isinstance(u, str) and _ENDERECO_LOCAL.match(u)][:6]
        _igreja["ip_publico"] = _ip()
        conteudo = dados.get("conteudo")
        if isinstance(conteudo, dict) and conteudo.get("versao"):
            _igreja["conteudo"] = conteudo
        # Se a igreja anuncia uma versao do conteudo que nao esta aqui (a web
        # reiniciou, por exemplo), pede: ela manda na proxima volta.
        anunciada = (painel or {}).get("conteudo_versao") if isinstance(painel, dict) else None
        quer_conteudo = bool(anunciada) and (_igreja["conteudo"] or {}).get("versao") != anunciada
        # Pedido velho nao e entregue: "abrir o retorno na TV" de 10 minutos
        # atras, chegando agora porque a internet voltou, e uma surpresa ruim.
        comandos = [c for c in _fila if agora - c["em"] <= 60]
        _fila.clear()
    return jsonify({"comandos": [{k: c[k] for k in ("tipo", "passo", "corpo")} for c in comandos],
                    "quer_conteudo": quer_conteudo})


@app.get("/saude")
def saude():
    with _tranca:
        return jsonify({"ok": True, "igreja": _igreja_viva()})


# -- a versao para instalar nos PCs -------------------------------------------

def _zip_pc(extras=None):
    """A pasta pc/ inteira, em .zip, mais os arquivos do cofre que couberem.

    Do disco nao sai segredo nenhum: config.yaml e maquina.yaml nao existem
    no repositorio, so os .exemplo. O que e segredo so entra por `extras`, e
    quem decide os extras e a rota que conferiu o codigo de instalacao.
    """
    memoria = io.BytesIO()
    with zipfile.ZipFile(memoria, "w", zipfile.ZIP_DEFLATED) as pacote:
        for pasta, subpastas, arquivos in os.walk(PASTA_PC):
            # Segunda tranca, alem do .gitignore: nada que seja segredo ou
            # estado DE UMA maquina viaja para outra, mesmo que alguem um
            # dia rode a ponte de dentro desta pasta e deixe arquivo aqui.
            subpastas[:] = [d for d in subpastas if d not in ("__pycache__", ".venv", "obs")]
            for nome in arquivos:
                if nome in ("config.yaml", "maquina.yaml") or nome.endswith((".log", ".wav")) \
                        or (nome.startswith("_") and nome.endswith(".json")):
                    continue
                caminho = os.path.join(pasta, nome)
                pacote.write(caminho, os.path.join("ponte-do-culto", os.path.relpath(caminho, PASTA_PC)))
        nomes = set(pacote.namelist())
        for nome, conteudo in (extras or {}).items():
            destino = "ponte-do-culto/" + nome
            if destino in nomes:
                # A copia da igreja vence a do repositorio (cenas de luz e
                # passos da chegada mudam la, no dia a dia). O zip nao deixa
                # trocar um arquivo ja escrito, entao a do cofre vai com
                # outro nome e o instalador poe no lugar.
                destino = "ponte-do-culto/_do_cofre/" + nome
            pacote.writestr(destino, conteudo)
    memoria.seek(0)
    return memoria


@app.get("/baixar")
def baixar():
    """So o projeto, sem configuracao: para atualizar um PC ja instalado."""
    return send_file(_zip_pc(), mimetype="application/zip", as_attachment=True,
                     download_name="ponte-do-culto-pc.zip")


# -- o cofre ------------------------------------------------------------------

# Nomes que o cofre aceita: sem "..", sem barra no comeco, no maximo tres
# pastas (obs/profiles/<nome>/arquivo). O nome vira caminho no PC que instalar; um nome malicioso
# escreveria fora da pasta da ponte.
_NOME_OK = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_. ()\-]{0,80}(/[A-Za-z0-9_][A-Za-z0-9_. ()\-]{0,80}){0,3}$")


def _ler_cofre():
    try:
        with open(ARQ_COFRE, encoding="utf-8") as arq:
            return json.load(arq)
    except (OSError, ValueError):
        return None


def _do_papel(nome, papel):
    """O que cada papel recebe. Segredo so vai para quem precisa dele."""
    if nome == "base.json":
        # A Base inteira, com os segredos: nunca sai crua. O instalador
        # entrega a de cada papel em _do_instalador/base.json (_base_do_papel).
        return False
    if nome == "config.yaml":
        return papel == "holyrics"          # token do Holyrics, senha do OBS, chave da web
    if nome.startswith("obs/"):
        return papel in ("holyrics", "transmissao")   # tem a chave do YouTube
    if nome.startswith("_") and nome.endswith(".json"):
        # Credenciais do YouTube e o estado do culto: so a principal usa.
        return papel == "holyrics"
    return True                              # cenas de luz, passos da chegada


_ARQ_DA_BASE = re.compile(r"^(\d{8,})\.json$")


def _guardar_base(conteudo):
    """Guarda o base.json do cofre em base/<rev com 8 digitos>.json, 0600, e
    deixa as REVISOES_GUARDADAS mais novas. Base ilegivel ou sem `rev`
    inteiro fica so no cofre. Nunca levanta, e nada do conteudo vai ao log:
    a Base leva os segredos da igreja."""
    try:
        bruto = base64.b64decode(conteudo, validate=True)
        pacote = json.loads(bruto.decode("utf-8"))
        rev = pacote.get("rev") if isinstance(pacote, dict) else None
        if not isinstance(rev, int) or isinstance(rev, bool) or rev < 0:
            app.logger.warning("cofre: base.json sem revisao valida; fica so no cofre")
            return
        os.makedirs(PASTA_BASE, mode=0o700, exist_ok=True)
        nome = "{:08d}.json".format(rev)
        destino = os.path.join(PASTA_BASE, nome)
        provisorio = destino + ".novo"
        with os.fdopen(os.open(provisorio, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as arq:
            arq.write(bruto)
        os.replace(provisorio, destino)
        # Pela revisao, a mais alta e a mais nova. A que acabou de chegar
        # fica sempre, mesmo se a Base da igreja recomecou a contagem.
        guardadas = sorted((int(m.group(1)), n) for n in os.listdir(PASTA_BASE)
                           for m in [_ARQ_DA_BASE.match(n)] if m)
        sobram = len(guardadas) - REVISOES_GUARDADAS
        for _rev, velha in guardadas:
            if sobram <= 0:
                break
            if velha != nome:
                os.remove(os.path.join(PASTA_BASE, velha))
                sobram -= 1
    except Exception as erro:      # ilegivel, aninhada demais, disco cheio
        app.logger.warning("cofre: base.json nao guardada (%s)", type(erro).__name__)


def _base_mais_nova():
    """O pacote da Base de maior revisao guardado em PASTA_BASE, ou None.
    Arquivo que nao abre e pulado (vale o seguinte). Nada do conteudo vai
    ao log: a Base leva os segredos da igreja."""
    try:
        guardadas = sorted(((int(m.group(1)), n) for n in os.listdir(PASTA_BASE)
                            for m in [_ARQ_DA_BASE.match(n)] if m), reverse=True)
    except OSError:
        return None
    for _rev, nome in guardadas:
        try:
            with open(os.path.join(PASTA_BASE, nome), "r", encoding="utf-8") as arq:
                pacote = json.load(arq)
        except (OSError, ValueError):
            app.logger.warning("instalar: Base %s nao abre; vai a anterior", nome)
            continue
        if isinstance(pacote, dict) and isinstance(pacote.get("documentos"), dict):
            return pacote
    return None


def _base_do_papel(pacote, papel):
    """A Base que o instalador entrega a cada papel. O principal (holyrics)
    recebe tudo, com os segredos, como recebe o config.yaml. Os outros, sem
    os documentos sensiveis (`sensiveis` continua com os nomes) e sem nenhum
    `*_segredos`. Pacote sem a lista `sensiveis`: nao da para saber o que e
    segredo, e so o principal recebe (None para os outros)."""
    if papel == "holyrics":
        return pacote
    sensiveis = pacote.get("sensiveis")
    if not isinstance(sensiveis, list) or not all(isinstance(n, str) for n in sensiveis):
        return None
    fora = set(sensiveis)
    limpo = dict(pacote)
    limpo["documentos"] = {nome: dados for nome, dados in (pacote.get("documentos") or {}).items()
                           if nome not in fora and not str(nome).endswith("_segredos")}
    return limpo


@app.post("/api/cofre")
def cofre_guardar():
    """O PC principal entrega a configuracao da igreja. Substitui a anterior."""
    if not hmac.compare_digest(request.headers.get("X-Ponte-Chave", ""), CHAVE):
        return jsonify({"erro": "chave errada"}), 403
    dados = request.get_json(silent=True) or {}
    arquivos = dados.get("arquivos")
    if not isinstance(arquivos, dict) or not arquivos or len(arquivos) > 60:
        return jsonify({"erro": "cofre invalido"}), 400
    for nome, conteudo in arquivos.items():
        if not isinstance(nome, str) or not _NOME_OK.match(nome) or not isinstance(conteudo, str):
            return jsonify({"erro": "nome de arquivo recusado"}), 400
        try:
            base64.b64decode(conteudo, validate=True)
        except ValueError:
            return jsonify({"erro": "conteudo invalido"}), 400
    registro = {"em": time.time(), "maquina": str(dados.get("maquina") or "")[:80],
                "arquivos": arquivos}
    try:
        os.makedirs(PASTA_DADOS, exist_ok=True)
        provisorio = ARQ_COFRE + ".novo"
        # 0600 desde a criacao: o arquivo nunca existe legivel por outros.
        with os.fdopen(os.open(provisorio, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600),
                       "w", encoding="utf-8") as arq:
            json.dump(registro, arq)
        os.replace(provisorio, ARQ_COFRE)
    except OSError as erro:
        return jsonify({"erro": "nao consegui guardar: " + type(erro).__name__}), 500
    if "base.json" in arquivos:
        _guardar_base(arquivos["base.json"])
    return jsonify({"ok": True, "arquivos": len(arquivos)})


@app.get("/api/cofre")
def cofre_estado():
    """So o que ha no cofre e de quando. O conteudo nunca sai por aqui."""
    # A rota esta na lista livre por causa do POST da igreja (que confere a
    # chave); o GET e de quem esta logado.
    if not _logado():
        return jsonify({"erro": "entre com a senha", "entrar": True}), 401
    cofre = _ler_cofre()
    if not cofre:
        return jsonify({"tem": False})
    return jsonify({"tem": True, "em": cofre.get("em"), "maquina": cofre.get("maquina"),
                    "arquivos": sorted(cofre.get("arquivos") or {})})


# -- instalar um PC do zero ---------------------------------------------------

PAGINA_INSTALAR = """<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Instalar num PC — Ponte do Culto</title><link rel="stylesheet" href="/guia.css"></head>
<body><div class="tela" style="max-width:720px">
<div><h1 class="ola">Instalar num PC</h1>
<div class="sub">Baixe o instalador <b>no PC que vai ser instalado</b> e dê dois cliques nele.</div></div>
__COFRE__
<a class="bt forte largo" href="/baixar/instalador">Baixar o instalador</a>
<div class="sub" style="font-size:16px">O instalador vale por 30 minutos e serve para este PC.
Ele pergunta que PC é este, instala o que faltar e traz a configuração da igreja.
<b>Não mande o arquivo por mensagem</b>: quem tiver o arquivo, dentro desse prazo, recebe os segredos da igreja.</div>
<a class="leve" href="/chegada">Voltar</a>
</div></body></html>"""


@app.get("/instalar")
def instalar():
    cofre = _ler_cofre()
    if cofre:
        quando = time.strftime("%d/%m/%Y %H:%M", time.localtime(cofre.get("em") or 0))
        faixa = ('<div class="faixa aviso">Configuração da igreja guardada em <b>{}</b> ({} arquivos).</div>'
                 .format(quando, len(cofre.get("arquivos") or {})))
    else:
        faixa = ('<div class="faixa erro">A igreja ainda não entregou a configuração. O instalador '
                 'instala o projeto, mas o PC principal vai precisar dos segredos digitados à mão.</div>')
    return PAGINA_INSTALAR.replace("__COFRE__", faixa)


@app.get("/baixar/instalador")
def baixar_instalador():
    """Um .bat pequeno com um codigo temporario dentro. Toda a logica esta no
    /instalar.ps1, que ele busca daqui: assim o roteiro se atualiza sem
    ninguem precisar baixar o .bat de novo."""
    agora = time.time()
    codigo = secrets.token_urlsafe(24)
    with _tranca:
        for velho in [c for c, (ate, _usos) in _codigos.items() if ate < agora]:
            del _codigos[velho]
        _codigos[codigo] = [agora + VALIDADE_CODIGO, USOS_CODIGO]
    endereco = ("http://" if os.environ.get("PONTE_HTTP") == "1" else "https://") + request.host
    linhas = [
        "@echo off",
        "rem Ponte do Culto - instalador deste PC. Vale por 30 minutos.",
        "rem NAO MANDE ESTE ARQUIVO POR MENSAGEM: ele da acesso aos segredos da igreja.",
        'set "PONTE_URL={}"'.format(endereco),
        'set "PONTE_CODIGO={}"'.format(codigo),
        'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; '
        "iex ((New-Object Net.WebClient).DownloadString($env:PONTE_URL + '/instalar.ps1'))\"",
        "if errorlevel 1 pause",
        "",
    ]
    return send_file(io.BytesIO("\r\n".join(linhas).encode("ascii")), mimetype="application/octet-stream",
                     as_attachment=True, download_name="instalar-ponte.bat")


@app.get("/instalar.ps1")
def instalar_ps1():
    resposta = send_from_directory(PASTA_PC, "instalar-do-zero.ps1", mimetype="text/plain")
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


@app.get("/api/instalar/pacote")
def instalar_pacote():
    """O projeto + a configuracao do papel pedido. A credencial e o codigo."""
    ip = _ip()
    if _bloqueado(ip):
        return jsonify({"erro": "muitas tentativas; espere um minuto"}), 429
    papel = request.args.get("papel", "")
    if papel not in PAPEIS:
        return jsonify({"erro": "papel desconhecido"}), 400
    codigo = request.headers.get("X-Ponte-Codigo", "")
    agora = time.time()
    with _tranca:
        registro = _codigos.get(codigo)
        valido = bool(codigo) and registro is not None and registro[0] >= agora and registro[1] > 0
        if valido:
            registro[1] -= 1
    if not valido:
        _errou(ip)
        return jsonify({"erro": "codigo de instalacao invalido ou vencido. Baixe o instalador de novo."}), 403
    cofre = _ler_cofre() or {}
    extras = {nome: base64.b64decode(conteudo)
              for nome, conteudo in (cofre.get("arquivos") or {}).items()
              if _NOME_OK.match(nome) and _do_papel(nome, papel)}
    if papel == "holyrics":
        # A chave da igreja vai junto, e o instalador liga o PC a web sozinho:
        # quem instala nao digita nada. Quem chegou aqui ja provou, pelo
        # codigo, que estava logado; e o config.yaml do cofre, quando existe,
        # ja leva esta mesma chave. O instalador apaga o arquivo depois de usar.
        extras["_do_instalador/chave-web.txt"] = CHAVE.encode("utf-8")
    # A Base inteira da igreja (Alicerce, passo B): o PC novo ja sobe com as
    # cenas, o cadastro, o templo e as luzes, cada papel com o que pode ter.
    # O base.json cru do cofre continua fora (_do_papel).
    base = _base_mais_nova()
    base = _base_do_papel(base, papel) if base is not None else None
    if base is not None:
        extras["_do_instalador/base.json"] = json.dumps(base, ensure_ascii=False).encode("utf-8")
    resposta = send_file(_zip_pc(extras), mimetype="application/zip", as_attachment=True,
                         download_name="ponte-do-culto-pc.zip")
    resposta.headers["Cache-Control"] = "no-store"
    resposta.headers["X-Ponte-Cofre"] = str(len(extras))
    return resposta


if __name__ == "__main__":
    # So para teste local. Na VPS: gunicorn --workers 1 --threads 8 app:app
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 8710)), threaded=True)
