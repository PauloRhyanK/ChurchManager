"""Rotas do estudio: /som, /luzes/musical e /api/som/* (contrato som/1).

Fino de proposito: autentica, chama o Estudio (servico.py) e devolve JSON com
o envelope do contrato. Autenticacao e a da Ponte (ganchos do app.py):
  * leitura: o proprio PC ou aparelho pareado (qualquer perfil);
  * comando: o proprio PC ou aparelho pareado que pode comandar, sempre com
    X-Ponte-Operador: 1 (barra CSRF);
  * governanca (modo, flags, gates, exclusao): SO no proprio PC.
Num PC que nao e o dono do estudio (config som.dono), as rotas repassam ao
dono; o dono decide e registra.

Repasse entre PCs da igreja (CONTRATOS.md secao 9.4): com `chave_repasse`
(config som.chave_repasse, a MESMA nos dois PCs) o PC que repassa manda o
cabecalho X-Ponte-Chave-Som e o autor original em X-Ponte-Autor-Som. O dono
aceita o pedido com a chave certa sem depender do pareamento
(operador.permitir) e grava o autor original no RT01. Chave errada => 403,
sem cair para outra autenticacao. Governanca (SO_LOCAL) continua so no PC.
"""

import hmac

import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

from flask import Blueprint, Response, jsonify, request, send_from_directory, stream_with_context

from ponte.som import CONTRATO_API
from ponte.som.tempo import iso_utc

CAB_CHAVE = "X-Ponte-Chave-Som"
CAB_AUTOR = "X-Ponte-Autor-Som"
SO_LOCAL = ("modo", "config/flag", "homologacao", "gravacoes/apagar", "historico/apagar", "historico/retencao",
            "historico/preservar", "x32/allowlist", "automacoes/homologar")
# So no proprio PC OU por repasse de outro PC da igreja com a chave (o PC que
# repassa ja conferiu que a pessoa estava nele): pareamento do controle de longe
# e o pedido da web trazido pela principal.
LOCAL_OU_PC = ("remoto/codigo", "remoto/esquecer", "remoto/intervencao", "remoto/pedido", "remoto/web")
MAX_SSE = 6


def criar(estudio_fn, raiz, autorizar, so_local, autor, dono=None, chave_repasse=None):
    """estudio_fn() -> Estudio ou None (com motivo em estudio_fn.motivo).
    autorizar(escrita) / so_local() -> None ou resposta de recusa (do app.py).
    autor() -> quem pediu (para o RT01).
    chave_repasse: segredo comum aos PCs da igreja (ver docstring do modulo)."""
    bp = Blueprint("som", __name__)

    def _valor(x):
        # dono e chave podem mudar com a Ponte aberta (o PC do som se anuncia sozinho)
        v = x() if callable(x) else x
        return str(v or "").strip() or None

    def dono_url():
        return _valor(dono)

    def chave_atual():
        return _valor(chave_repasse)
    _autorizar_ponte, _autor_ponte = autorizar, autor

    def repasse_valido():
        """None: nao e repasse. True: chave certa. False: chave errada/ausente."""
        recebida = request.headers.get(CAB_CHAVE)
        if recebida is None:
            return None
        chave = chave_atual()
        return bool(chave) and hmac.compare_digest(str(recebida).encode("utf-8"), chave.encode("utf-8"))

    def recusa_repasse():
        return jsonify({"ok": False, "erro": "Repasse entre PCs recusado: chave do som ausente ou errada "
                                             "(o PC do som se pareia sozinho com a principal; veja os avisos do painel)."}), 403

    def autorizar(nivel):
        v = repasse_valido()
        if v is True:
            return None
        if v is False:
            return recusa_repasse()
        return _autorizar_ponte(nivel)

    def autor():
        if repasse_valido() is True:
            original = re.sub(r"[\x00-\x1f]", "", urllib.parse.unquote(request.headers.get(CAB_AUTOR) or ""))[:60].strip()
            return "{} (pelo PC {})".format(original or "outro PC", request.remote_addr or "?")
        return _autor_ponte()
    sse = {"n": 0}
    sse_trava = threading.Lock()

    def envelope(corpo, codigo=200, est=None):
        est = est if est is not None else estudio_fn()
        base = {"contrato": CONTRATO_API, "namespace": corpo.pop("_namespace", "som"),
                "modo": getattr(est, "modo", None), "revisao": getattr(est, "revisao", lambda: None)() if est else None,
                "em": iso_utc(time.time()), "stale": corpo.pop("_stale", False),
                "request_id": request.headers.get("X-Request-Id") or uuid.uuid4().hex[:12]}
        base.update(corpo)
        return jsonify(base), codigo

    def repassar():
        """Este PC nao e o dono: leva o pedido ao PC do som."""
        url = dono_url().rstrip("/") + request.full_path.rstrip("?")
        dados = request.get_data() if request.method == "POST" else None
        cab = {"Content-Type": "application/json", "X-Ponte-Operador": "1"}
        chave = chave_atual()
        if chave:
            cab[CAB_CHAVE] = chave
            try:
                cab[CAB_AUTOR] = urllib.parse.quote(str(autor() or "")[:60])
            except Exception:
                pass
        # executar/desfazer esperam o fade e a leitura de volta (fade ate 10 s por passo)
        demorado = request.method == "POST" and re.search(r"/(executar|desfazer|simular)$|/remoto/pedido$", request.path)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=dados, method=request.method, headers=cab),
                                        timeout=60 if demorado else 4) as r:
                return Response(r.read(), status=r.status, content_type=r.headers.get("Content-Type", "application/json"))
        except urllib.error.HTTPError as erro:
            return Response(erro.read(), status=erro.code, content_type="application/json")
        except Exception as erro:
            return jsonify({"ok": False, "erro": "O PC do som não respondeu ({}).".format(str(erro)[:80]),
                            "_stale": True}), 502

    def indisponivel():
        motivo = getattr(estudio_fn, "motivo", None) or "Estúdio de som desligado neste PC (config som.ativo)."
        return envelope({"ok": False, "indisponivel": motivo, "_stale": True}, 503, est=False)

    # -- paginas -----------------------------------------------------------------------
    def _sem_cache(resposta):
        # depois de uma atualizacao da Ponte a tela nao pode ficar com JS velho
        resposta.headers["Cache-Control"] = "no-cache"
        return resposta

    @bp.get("/som")
    def pagina():
        return _sem_cache(send_from_directory(raiz, "som.html"))

    @bp.get("/luzes/musical")
    def pagina_luz():
        return _sem_cache(send_from_directory(raiz, "luz-musical.html"))

    for nome in ("som.css", "som.js", "som-prototipo.js"):
        def _arquivo(nome=nome):
            return _sem_cache(send_from_directory(raiz, nome))
        bp.add_url_rule("/" + nome, "arquivo_" + nome.replace(".", "_").replace("-", "_"), _arquivo)

    # -- leitura -------------------------------------------------------------------------
    @bp.get("/api/som/estado")
    def estado():
        recusa = autorizar(False)
        if recusa is not None:
            return recusa
        if dono_url():
            return repassar()
        est = estudio_fn()
        if est is None:
            return indisponivel()
        corpo = est.estado()
        corpo["_stale"] = corpo.get("stale", False)
        return envelope(corpo, est=est)

    @bp.get("/api/som/historico")
    def historico():
        recusa = autorizar(False)
        if recusa is not None:
            return recusa
        if dono_url():
            return repassar()
        est = estudio_fn()
        if est is None:
            return indisponivel()
        filtros = {k: request.args.get(k) for k in ("sessao", "desde", "ate", "familia", "recurso", "origem", "texto",
                                                    "correlacao", "limite")}
        return envelope(est.historico(filtros), est=est)

    @bp.get("/api/som/historico/exportar")
    def exportar():
        recusa = autorizar(False)
        if recusa is not None:
            return recusa
        if dono_url():
            return repassar()
        est = estudio_fn()
        if est is None:
            return indisponivel()
        recusa = autorizar("sensivel")
        if recusa is not None:
            return recusa
        formato = "csv" if request.args.get("formato") == "csv" else "ndjson"
        filtros = {k: request.args.get(k) for k in ("sessao", "desde", "ate", "familia", "recurso", "origem")}
        texto, n = est.exportar(formato, filtros, autor())
        nome = "som-eventos-{}.{}".format(time.strftime("%Y%m%d-%H%M%S"), "csv" if formato == "csv" else "ndjson")
        return Response(texto, mimetype="text/csv" if formato == "csv" else "application/x-ndjson",
                        headers={"Content-Disposition": "attachment; filename=" + nome, "X-Som-Eventos": str(n)})

    @bp.get("/api/som/acoes")
    def acoes():
        recusa = autorizar(False)
        if recusa is not None:
            return recusa
        if dono_url():
            return repassar()
        est = estudio_fn()
        if est is None:
            return indisponivel()
        return envelope(dict(est.acoes_tela(), _namespace="acoes"), est=est)

    def local_ou_pc():
        if repasse_valido() is True:
            return None
        return so_local()

    @bp.get("/api/som/remoto")
    def remoto_tela():
        recusa = autorizar(False)
        if recusa is not None:
            return recusa
        if dono_url():
            return repassar()
        est = estudio_fn()
        if est is None:
            return indisponivel()
        return envelope(dict(est.remoto_tela(), _namespace="remoto"), est=est)

    @bp.get("/api/som/remoto/web")
    def remoto_web():
        recusa = local_ou_pc()
        if recusa is not None:
            return recusa
        if dono_url():
            return repassar()
        est = estudio_fn()
        if est is None:
            return indisponivel()
        return envelope(dict(est.remoto_web(), _namespace="remoto"), est=est)

    @bp.get("/api/som/x32/estado")
    def x32_estado():
        recusa = autorizar(False)
        if recusa is not None:
            return recusa
        if dono_url():
            return repassar()
        est = estudio_fn()
        if est is None:
            return indisponivel()
        return envelope(dict(est.x32_estado(request.args.get("prefixo")), _namespace="x32"), est=est)

    @bp.get("/api/som/x32/diff")
    def x32_diff():
        recusa = autorizar(False)
        if recusa is not None:
            return recusa
        if dono_url():
            return repassar()
        est = estudio_fn()
        if est is None:
            return indisponivel()
        try:
            return envelope(dict(est.x32_diff(request.args.get("a"), request.args.get("b")), _namespace="x32"), est=est)
        except ValueError as erro:
            return envelope({"ok": False, "erro": str(erro)}, 400, est=est)

    @bp.get("/api/som/fluxo")
    def fluxo():
        """SSE: medidores a ~12 Hz e o resumo do estado a 1 Hz. Nunca PCM."""
        recusa = autorizar(False)
        if recusa is not None:
            return recusa
        est = estudio_fn()
        if est is None or dono_url():
            return indisponivel()
        with sse_trava:
            if sse["n"] >= MAX_SSE:
                return envelope({"ok": False, "erro": "Muitas telas abertas no estúdio. Feche alguma."}, 429, est=est)
            sse["n"] += 1

        def gerar():
            try:
                ultimo = None
                fim = time.monotonic() + 3600
                vivo = time.monotonic()
                while time.monotonic() < fim:
                    m = est.medidores()
                    if m is not None and m.get("t") != ultimo:
                        ultimo = m.get("t")
                        vivo = time.monotonic()
                        yield "event: medidores\ndata: {}\n\n".format(json.dumps(m, separators=(",", ":")))
                    elif time.monotonic() - vivo > 5:
                        # sem medidor (captura parada): um sinal de vida a cada 5 s faz
                        # a aba fechada soltar a vaga na hora, nao em 1 h
                        vivo = time.monotonic()
                        yield ": vivo\n\n"
                    time.sleep(0.08)
            finally:
                with sse_trava:
                    sse["n"] -= 1
        return Response(stream_with_context(gerar()), mimetype="text/event-stream",
                        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    @bp.get("/api/som/monitor.wav")
    def monitor():
        recusa = autorizar("sensivel")
        if recusa is not None:
            return recusa
        est = estudio_fn()
        if est is None or dono_url():
            return indisponivel()
        try:
            gerador = est.monitor_cliente(request.args.get("fonte") or "master", autor())
        except Exception as erro:
            return envelope({"ok": False, "erro": str(erro)}, 409, est=est)
        return Response(gerador, mimetype="audio/wav", headers={"Cache-Control": "no-store"})

    @bp.get("/api/som/hora")
    def hora():
        """Hora deste PC, para o PC do som medir a diferenca de relogio (como
        /api/estado, sem senha: so leitura e dentro da rede da igreja)."""
        return jsonify({"agora": time.time()})

    @bp.get("/api/som/midia-holyrics")
    def midia_holyrics():
        """Repasse SO LEITURA do player do Holyrics, para o PC do som (que nao
        fala com o Holyrics) saber se um video tocou de verdade. Sem senha,
        como /api/estado: os PCs secundarios leem a principal assim."""
        fonte = getattr(estudio_fn, "player_holyrics", None)
        if fonte is None:
            return jsonify({"ok": False, "erro": "sem Holyrics neste PC"}), 404
        try:
            return jsonify({"ok": True, "data": fonte()})
        except Exception as erro:
            return jsonify({"ok": False, "erro": str(erro)[:120]}), 502

    # -- comandos ---------------------------------------------------------------------------
    @bp.post("/api/som/<path:rota>")
    def acao(rota):
        recusa = autorizar(True)
        if recusa is not None:
            return recusa
        corpo = request.get_json(silent=True) or {}
        if not isinstance(corpo, dict):
            return envelope({"ok": False, "erro": "corpo inválido"}, 400)
        # nome de rota so com minusculas e barra: nenhum apelido escapa da trava abaixo
        if not re.fullmatch(r"[a-z0-9]+(/[a-z0-9]+)*", rota):
            return envelope({"ok": False, "erro": "ação desconhecida"}, 404)
        if any(rota == r or rota.startswith(r + "/") for r in SO_LOCAL):
            recusa = so_local()
            if recusa is not None:
                return recusa
        if rota in LOCAL_OU_PC:
            recusa = local_ou_pc()
            if recusa is not None:
                return recusa
        if dono_url():
            return repassar()
        est = estudio_fn()
        if est is None:
            return indisponivel()
        # autor sempre o que a Ponte autenticou; cabecalho de autor nunca e aceito
        resultado, codigo = est.acao(rota, corpo, autor())
        return envelope(resultado, codigo, est=est)

    return bp
