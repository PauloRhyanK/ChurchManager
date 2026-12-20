"""Rotas das midias ao vivo (ponte/midias_ao_vivo.py): /api/midias/*.

Fino de proposito: confere quem pede e chama o MidiasAoVivo. O app.py so
registra o Blueprint e passa os ganchos:

  midias()            a instancia (ponte.midias_ao_vivo.midias)
  raiz                a pasta das paginas (para o JS e o CSS)
  barrar(escrita)     a barreira do operador (_barrar_operador): None quando
                      pode, senao a resposta de recusa
  autor()             quem pediu (vai para o historico)

A faixa "Tocando agora" do /operador le GET /api/midias. O tocador (a pagina
/apresentacao/tocador, no PC ligado a mesa) busca GET /api/midias/tocador e
relata em POST /api/midias/tocador.
"""

import os

from flask import Blueprint, jsonify, request, send_file, send_from_directory

from . import midias_ao_vivo as mod


def criar(midias, raiz, barrar, autor):
    bp = Blueprint("midias", __name__)

    def erro(texto, codigo=400):
        return jsonify({"erro": str(texto)}), codigo

    def corpo():
        return request.get_json(silent=True) or {}

    # -- arquivos da tela ------------------------------------------------------------
    @bp.get("/midias-ao-vivo.js")
    def js_faixa():
        r = send_from_directory(raiz, "midias-ao-vivo.js")
        r.headers["Cache-Control"] = "no-cache"
        return r

    @bp.get("/midias-ao-vivo.css")
    def css_faixa():
        r = send_from_directory(raiz, "midias-ao-vivo.css")
        r.headers["Cache-Control"] = "no-cache"
        return r

    @bp.get("/midias-tocador.js")
    def js_tocador():
        r = send_from_directory(raiz, "midias-tocador.js")
        r.headers["Cache-Control"] = "no-cache"
        return r

    # -- a faixa do operador ------------------------------------------------------------
    @bp.get("/api/midias")
    def estado():
        barrado = barrar(False)
        if barrado:
            return barrado
        return jsonify(midias().estado())

    @bp.get("/api/midias/acervo")
    def acervo():
        barrado = barrar(False)
        if barrado:
            return barrado
        m = midias()
        return jsonify({"audios": m.acervo()[:300], "pasta": bool(m.pasta())})

    @bp.post("/api/midias/tocar")
    def tocar():
        """Tocar a mao (aba Midia): origem vazia, nao para ao trocar de momento."""
        barrado = barrar(True)
        if barrado:
            return barrado
        d = corpo()
        r = midias().tocar_audio(ref=str(d.get("ref") or "")[:300] or None, volume=d.get("volume", 100),
                                 som=d.get("som", True) is not False, loop=bool(d.get("loop")))
        if not r["ok"]:
            return erro(r["erro"], 409)
        return jsonify(dict(midias().estado(ler=False), id=r["id"]))

    @bp.post("/api/midias/<ident>/ajustar")
    def ajustar(ident):
        barrado = barrar(True)
        if barrado:
            return barrado
        d = corpo()
        try:
            return jsonify(midias().ajustar(str(ident)[:20], volume=d.get("volume"),
                                            mudo=d.get("mudo") if "mudo" in d else None))
        except mod.ErroMidias as e:
            return erro(e, e.codigo)

    @bp.post("/api/midias/<ident>/parar")
    def parar(ident):
        barrado = barrar(True)
        if barrado:
            return barrado
        try:
            return jsonify(midias().parar(str(ident)[:20]))
        except mod.ErroMidias as e:
            return erro(e, e.codigo)

    @bp.post("/api/midias/parar")
    def parar_tudo():
        barrado = barrar(True)
        if barrado:
            return barrado
        return jsonify(midias().parar_tudo())

    @bp.post("/api/midias/abrir-tocador")
    def abrir_tocador():
        barrado = barrar(True)
        if barrado:
            return barrado
        ok, texto = midias().abrir_tocador()
        return (jsonify({"ok": True, "texto": texto}), 200) if ok else erro(texto, 409)

    # -- o tocador (pagina no PC ligado a mesa) -----------------------------------------
    @bp.get("/api/midias/tocador")
    def tocador_comando():
        barrado = barrar(False)
        if barrado:
            return barrado
        return jsonify(midias().comando_do_tocador(request.args.get("id"), autor()))

    @bp.post("/api/midias/tocador")
    def tocador_relato():
        barrado = barrar(True)
        if barrado:
            return barrado
        d = corpo()
        try:
            return jsonify(midias().relato_do_tocador(d.get("id"), d))
        except mod.ErroMidias as e:
            return erro(e, e.codigo)

    @bp.get("/api/midias/arquivo/<ident>")
    def arquivo(ident):
        barrado = barrar(False)
        if barrado:
            return barrado
        caminho = midias().arquivo(str(ident)[:20])
        if not caminho or not os.path.isfile(caminho):
            return erro("esse áudio não está tocando", 404)
        return send_file(caminho, conditional=True)

    return bp
