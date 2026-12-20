"""Rotas do culto montado (docs/api/ponte-acoes.md, 20/12/2026): o modo
"Culto de hoje" da tela /etapas.

  GET  /api/culto-montado            os itens do culto carregado, com as acoes que
                                     valem, o estado do envio e o do catalogo;
  POST /api/culto-montado/salvar     {itens: {momentId: [acoes] | null}, bases: {momentId: acoesVersao}}
                                     guarda no PC e manda ao ChurchManager;
  POST /api/culto-montado/conflito   {item, escolha: "ficar" | "mandar"} depois de um 409.

Fino de proposito: confere quem pede e o formato, e chama os ganchos do app.py:

  barrar(escrita)     a barreira de operador (_barrar_operador): None quando pode;
  barrar_local()      so o PC da projecao muda (como /api/configuracoes);
  retrato()           o corpo do GET;
  salvar(itens, bases, confirmado) -> (corpo, codigo);
  resolver(item, escolha) -> (corpo, codigo).
"""

from flask import Blueprint, jsonify, request

from . import ajustes

MAX_ITENS = 60


def criar(barrar, barrar_local, retrato, salvar, resolver):
    bp = Blueprint("culto_montado", __name__)

    @bp.get("/api/culto-montado")
    def ler():
        barrado = barrar(False)
        if barrado:
            return barrado
        return jsonify(retrato())

    @bp.post("/api/culto-montado/salvar")
    def gravar():
        barrado = barrar(True) or barrar_local()
        if barrado:
            return barrado
        dados = request.get_json(silent=True)
        dados = dados if isinstance(dados, dict) else {}
        itens, bases = dados.get("itens"), dados.get("bases") or {}
        if not isinstance(itens, dict) or not itens or len(itens) > MAX_ITENS or not isinstance(bases, dict):
            return jsonify({"erro": "nada para salvar"}), 400
        limpos = {}
        for ident, acoes in itens.items():
            ident = str(ident)[:80]
            if acoes is None:
                limpos[ident] = None
                continue
            try:
                limpos[ident] = ajustes.validar_acoes(acoes)
            except (ValueError, TypeError) as erro:
                return jsonify({"erro": str(erro) or "ação inválida", "item": ident}), 400
        corpo, codigo = salvar(limpos, {str(k)[:80]: (str(v)[:40] if v else None) for k, v in bases.items()},
                               bool(dados.get("confirmado")))
        return jsonify(corpo), codigo

    @bp.post("/api/culto-montado/conflito")
    def conflito():
        barrado = barrar(True) or barrar_local()
        if barrado:
            return barrado
        dados = request.get_json(silent=True)
        dados = dados if isinstance(dados, dict) else {}
        escolha = str(dados.get("escolha") or "")
        if escolha not in ("ficar", "mandar") or not dados.get("item"):
            return jsonify({"erro": "escolha ficar ou mandar"}), 400
        corpo, codigo = resolver(str(dados["item"])[:80], escolha)
        return jsonify(corpo), codigo

    return bp
