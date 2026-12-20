"""Rotas do cadastro de aparelhos (spec §7): a tela /aparelhos e /api/aparelhos/*.

Fino de proposito: confere quem pede, chama o Repositorio e o nucleo puro
(ponte/aparelhos.py) e devolve JSON. O app.py so registra o Blueprint e passa
as dependencias (ganchos):

  barrar(escrita)     a barreira de operador do app (_barrar_operador): None
                      quando pode, senao a resposta de recusa;
  aplicar_ativo(cad)  poe o cadastro ativado em uso (config, mapa, Beam, motor);
  luz()               o cliente de luz ou None;
  simulando()         Ponte em simulacao ou config isolado;
  calibrando()        sessao de calibracao ativa;
  som_sabe()          None: o PC do som nao buscou o quadro ha pouco; senao,
                      se ele disse que conhece o cadastro;
  som_falhou()        o PC do som conhece o cadastro, mas aplicou outro (hash
                      diferente do ativo daqui): recusou ou falhou ao aplicar.

Nao existe rota de "desligar o cadastro": voltar e "Voltar a uma versao" (a
versao vira rascunho, depois Ativar). O primeiro Ativar guarda a semente (o
mapa v3) como versao 0, entao o v3 sempre esta na lista (Ruling 20).

Identificar (spec §6): uma luz de cada vez. Guarda os valores no ar dos
canais que escreve (todos os da luz, menos pan/tilt) e, ao vencer o tempo ou em "Apagar agora", devolve tudo
so se TODOS esses canais ainda tem o valor do Identificar. Se a cena, a mesa
ou um apagao mudou qualquer um deles no meio, nao mexe em nada.
"""

import threading

from flask import Blueprint, jsonify, request, send_from_directory

from . import aparelhos as mod

SEGUNDOS_IDENTIFICAR = 20
AVISO_SOM = "Atualize o PC do som: ele não conhece o cadastro e seguiria os endereços antigos."


def _estado_identificar(app):
    """O estado do Identificar de um app (para os testes)."""
    return app.blueprints["aparelhos"].estado_identificar


def _no_ar(cliente):
    return {int(c): int(v) for c, v in (cliente.retrato().get("canais") or {}).items()}


def criar(repo, raiz, barrar, aplicar_ativo, luz, simulando, calibrando, som_sabe=None, som_falhou=None):
    bp = Blueprint("aparelhos", __name__)
    identificar_estado = {"luz": None, "aceso": {}, "guardado": {}, "timer": None, "vez": 0}
    bp.estado_identificar = identificar_estado
    tranca = threading.Lock()

    def erro(texto, codigo, **extra):
        return jsonify(dict(extra, erro=texto)), codigo

    def som():
        try:
            return som_sabe() if som_sabe else None
        except Exception:
            return None

    def som_fora():
        try:
            return bool(som_falhou()) if som_falhou else False
        except Exception:
            return False

    # -- a tela ------------------------------------------------------------------------

    @bp.get("/aparelhos")
    def pagina():
        return send_from_directory(raiz, "aparelhos.html")

    @bp.get("/aparelhos.js")
    def pagina_js():
        return send_from_directory(raiz, "aparelhos.js")

    @bp.get("/aparelhos.css")
    def pagina_css():
        return send_from_directory(raiz, "aparelhos.css")

    # -- leitura -----------------------------------------------------------------------

    @bp.get("/api/aparelhos")
    def ler():
        barrado = barrar(False)
        if barrado:
            return barrado
        ativo, rascunho = repo.ativo(), repo.rascunho()
        try:
            problemas = mod.validar(rascunho)
        except Exception:
            problemas = ["O rascunho está malformado."]
        sabe = som()
        avisos = mod.avisos(rascunho)
        if sabe is False and not problemas and mod.difere_do_v3(rascunho):
            avisos.append(AVISO_SOM)
        return jsonify({
            "ativo": ativo,
            "rascunho": rascunho,
            "tem_rascunho": repo.tem_rascunho(),
            "catalogo": mod.MODELOS,
            "problemas": problemas,
            "avisos": avisos,
            "ocupacao": {str(c): ids for c, ids in mod.ocupacao(rascunho).items()},
            "mudancas": [] if problemas else mod.mudancas(ativo, rascunho),
            "som_desatualizado": sabe is False,
            "som_sem_cadastro": som_fora(),
            "simulacao": bool(simulando()),
            # Para a tela: a lista de funcoes vem daqui, nao de uma copia no JS.
            "funcoes": {"luz": list(mod.FUNCOES_LUZ), "camera": list(mod.FUNCOES_CAMERA),
                        "sempre_zero": sorted(mod.SEMPRE_ZERO_POR_NATUREZA), "nomes": mod.NOMES_FUNCAO},
        })

    @bp.get("/api/aparelhos/ativo")
    def ler_ativo():
        """Para o PC do som (spec §4.3). Sem barreira, como o /api/luz/quadro:
        o PC do som sempre precisa ler, e o cadastro nao tem segredo."""
        ativo = repo.ativo()
        if ativo is None:
            return erro("Não há cadastro de aparelhos ativo.", 404)
        return jsonify(ativo)

    @bp.get("/api/aparelhos/versoes")
    def versoes():
        barrado = barrar(False)
        if barrado:
            return barrado
        return jsonify({"versoes": repo.versoes()})

    # -- rascunho e ativar ---------------------------------------------------------------

    @bp.put("/api/aparelhos/rascunho")
    def salvar():
        barrado = barrar(True)
        if barrado:
            return barrado
        try:
            limpo = mod.limpar_corpo(request.get_json(silent=True))
        except mod.ErroCadastro as e:
            return erro(str(e), 400)
        # O cliente manda as quatro listas; a que faltar fica como estava.
        base = repo.rascunho()
        cad = {"formato": mod.FORMATO, "versao": int((repo.ativo() or {}).get("versao") or 0),
               "atualizado_em": None}
        for chave in mod.CAMPOS_CORPO:
            cad[chave] = limpo[chave] if chave in limpo else base.get(chave, {} if chave == "modelos" else [])
        try:
            problemas = repo.salvar_rascunho(cad)
        except mod.ErroCadastro as e:
            return erro(str(e), 400)
        return jsonify({"salvo": True, "problemas": problemas})

    @bp.delete("/api/aparelhos/rascunho")
    def descartar():
        barrado = barrar(True)
        if barrado:
            return barrado
        repo.descartar_rascunho()
        return jsonify({"descartado": True, "rascunho": repo.rascunho()})

    @bp.post("/api/aparelhos/ativar")
    def ativar():
        barrado = barrar(True)
        if barrado:
            return barrado
        corpo = request.get_json(silent=True)
        if not isinstance(corpo, dict) or corpo.get("confirmado") is not True:
            return erro("Confirme a ativação: envie confirmado: true.", 400)
        if calibrando():
            return erro("A calibração está aberta: termine a calibração antes de ativar.", 409)
        if not repo.tem_rascunho():
            return erro("Não há rascunho para ativar.", 409)
        try:
            problemas = mod.validar(repo.rascunho())
        except Exception:
            problemas = ["O rascunho está malformado."]
        if problemas:
            return erro("O rascunho tem problemas: corrija antes de ativar.", 409, problemas=problemas)
        try:
            novo, linhas = repo.ativar()
        except mod.ErroCadastro as e:
            return erro(str(e), 409)
        try:
            aplicar_ativo(novo)
        except Exception as e:
            return erro("O cadastro foi ativado, mas não entrou em uso ({}). Reinicie a Ponte.".format(e), 500,
                        ativo=novo, mudancas=linhas)
        return jsonify({"ativo": novo, "mudancas": linhas})

    @bp.post("/api/aparelhos/versoes/<nome>/rascunho")
    def versao_para_rascunho(nome):
        barrado = barrar(True)
        if barrado:
            return barrado
        if mod._NOME_VERSAO.fullmatch(nome) and nome not in repo.versoes():
            return erro("Versão não encontrada.", 404)
        try:
            problemas = repo.versao_para_rascunho(nome)
        except mod.ErroCadastro as e:
            return erro(str(e), 400)
        return jsonify({"salvo": True, "problemas": problemas, "rascunho": repo.rascunho()})

    # -- Identificar (spec §6) -----------------------------------------------------------

    def apagar():
        """Devolve o que o Identificar acendeu. Chamar com a tranca."""
        timer = identificar_estado["timer"]
        if timer is not None:
            timer.cancel()
        aceso, guardado = identificar_estado["aceso"], identificar_estado["guardado"]
        identificar_estado.update(luz=None, aceso={}, guardado={}, timer=None)
        cliente = luz()
        if not aceso or cliente is None:
            return {}
        no_ar = _no_ar(cliente)
        # Tudo ou nada: so devolve se TODOS os canais ainda tem o valor do
        # Identificar. Um canal mudado (cena, mesa, apagao) diz que alguem
        # mexeu na luz depois; um 0 nao diz quem escreveu, e devolver o resto
        # reacenderia a cena antiga por cima. O que ja tinha o valor antes nao
        # precisa de escrita.
        if any(no_ar.get(c, 0) != v for c, v in aceso.items()):
            return {}
        volta = {c: guardado[c] for c, v in aceso.items() if guardado[c] != v}
        if volta:
            cliente.aplicar(volta)
        return volta

    def vencer(vez):
        with tranca:
            if identificar_estado["vez"] != vez:
                return
            try:
                apagar()
            except Exception as e:  # o timer nao pode derrubar nada
                print("[aviso] Identificar: não consegui apagar ({}).".format(e))

    @bp.post("/api/aparelhos/identificar")
    def identificar():
        barrado = barrar(True)
        if barrado:
            return barrado
        corpo = request.get_json(silent=True)
        if not isinstance(corpo, dict):
            return erro("Diga qual luz: {\"luz\": \"T3\", \"confirmado\": true}.", 400)
        lid = corpo.get("luz")
        try:
            canais = mod.sobreposicao(repo.rascunho(), lid)
        except mod.ErroCadastro as e:
            return erro(str(e), 409)
        if canais is None:
            return erro("A luz {} não está no cadastro.".format(lid), 404)
        if calibrando():
            return erro("A calibração está aberta: identifique depois de terminar.", 409)
        if simulando():
            return jsonify({"so_desenho": True, "luz": lid})
        if corpo.get("confirmado") is not True:
            return erro("Isto acende {} de verdade no templo. Não use com culto acontecendo.".format(lid), 400,
                        confirmar=True)
        cliente = luz()
        if cliente is None or not hasattr(cliente, "retrato"):
            return erro("Este PC não guarda o quadro da luz: identifique pelo PC da projeção.", 409)
        if not any(canais.values()):
            return erro("A luz {} não tem canal de força, obturador ou cor para acender.".format(lid), 409)
        with tranca:
            apagar()
            no_ar = _no_ar(cliente)
            guardado = {c: no_ar.get(c, 0) for c in canais}
            try:
                cliente.aplicar(canais)
            except Exception as e:
                return erro("A luz recusou o Identificar ({}).".format(e), 500)
            identificar_estado["vez"] += 1
            timer = threading.Timer(SEGUNDOS_IDENTIFICAR, vencer, args=(identificar_estado["vez"],))
            timer.daemon = True
            identificar_estado.update(luz=lid, aceso=dict(canais), guardado=guardado, timer=timer)
            timer.start()
        return jsonify({"luz": lid, "segundos": SEGUNDOS_IDENTIFICAR,
                        "canais": {str(c): v for c, v in canais.items()}})

    @bp.post("/api/aparelhos/identificar/apagar")
    def identificar_apagar():
        barrado = barrar(True)
        if barrado:
            return barrado
        with tranca:
            identificar_estado["vez"] += 1
            lid = identificar_estado["luz"]
            try:
                volta = apagar()
            except Exception as e:
                return erro("Não consegui apagar o Identificar ({}).".format(e), 500)
        return jsonify({"apagado": lid is not None, "luz": lid, "devolvidos": len(volta)})

    return bp
