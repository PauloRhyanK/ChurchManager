"""Rotas do templo fiel (20/12/2026): a tela /calibrar (salao inteiro),
/api/templo-fiel/* e /api/templo/publicado.

Fino de proposito: confere quem pede, chama a sessao de calibracao que ja
existe (ponte/calibracao.py: so fora do culto, devolve a cena de antes, para
sozinha sem batimento) e a conta pura (ponte/templo_fiel.py). O app.py so
registra o Blueprint, embrulha o repositorio do modelo (ComCalibracao) e passa
os ganchos:

  fiel                 templo_fiel.Fiel (o arquivo)
  templo               o repositorio do modelo ja embrulhado (ComCalibracao)
  unidades()           [{id, nome, bases}] das cabecas (trajetos.unidades)
  sessao()             a calibracao.Sessao do app
  barrar_operador(e)   barreira de operador (None = pode)
  barrar_calibracao()  barreira de quem pode mexer na luz
  bloqueio()           motivo para nao calibrar agora (culto, gravacao) ou None
  pode()               este aparelho pode calibrar
  simulando()          Ponte em simulacao
  anotar(t, ok, d)     o historico
  mudou()              a calibracao mudou: refaz os movimentos do motor
  obs()                cliente do OBS deste PC (ou None): a camera do palco
  preparar_camera()    None se o OpenCV ja esta aqui, ou o motivo (e instala)
  caminho_camera       <DADOS>/templo/camera.json: a fonte e onde cada X
                       aparece na imagem ({fonte, marcas: {id: [x, y]}})
"""

import copy
import json
import os
import threading
import time

from flask import Blueprint, Response, jsonify, request, send_from_directory

from . import calibracao as mod_calibracao
from . import mira_camera as mc
from . import templo_fiel as tf

CHAVES_SOBREPOSTAS = ("x", "y", "z", "calibracao", "posicao_estimada", "calibracao_pendente", "erro_m")


class ComCalibracao:
    """O repositorio do modelo com a calibracao do salao por cima, na hora de
    ler (rascunho e ativo). Ao salvar o rascunho, tira o que foi posto por
    cima: o modelo guardado nunca leva a calibracao (ela mora em fiel.json)."""

    def __init__(self, base, fiel, unidades, luzes):
        self.base = base
        self._fiel, self._unidades, self._luzes = fiel, unidades, luzes

    def __getattr__(self, nome):
        return getattr(self.base, nome)

    def _por_cima(self, modelo):
        try:
            unidades, luzes = self._unidades(), self._luzes()
        except Exception:
            unidades, luzes = [], []
        m = tf.sobrepor(modelo, self._fiel.d, unidades, luzes)
        if isinstance(m, dict):
            originais = {e.get("id"): e for e in (modelo or {}).get("equipamentos") or []}
            for e in m.get("equipamentos") or []:
                o = originais.get(e.get("id"))
                if o is None or any(o.get(k) != e.get(k) for k in CHAVES_SOBREPOSTAS):
                    e["sobreposto"] = True
        return m

    def ativo(self):
        return self._por_cima(self.base.ativo())

    def rascunho(self):
        return self._por_cima(self.base.rascunho())

    def salvar_rascunho(self, modelo):
        return self.base.salvar_rascunho(self.sem_por_cima(modelo))

    def importar_mesclando(self, modelo):
        return self.base.importar_mesclando(self.sem_por_cima(modelo))

    def sem_por_cima(self, modelo):
        if not isinstance(modelo, dict):
            return modelo
        m = copy.deepcopy(modelo)
        cru = {e.get("id"): e for e in (self.base.rascunho() or {}).get("equipamentos") or []}
        saida = []
        for e in m.get("equipamentos") or []:
            if e.pop("sobreposto", None):
                o = cru.get(e.get("id"))
                if o is None:
                    if e.get("tipo") == tf.TIPO_LUZ_TEMPLO:
                        continue                   # luz do templo posta por cima: nao entra no modelo
                    for k in CHAVES_SOBREPOSTAS[3:]:
                        e.pop(k, None)
                else:
                    for k in CHAVES_SOBREPOSTAS:
                        if k in o:
                            e[k] = copy.deepcopy(o[k])
                        else:
                            e.pop(k, None)
            saida.append(e)
        m["equipamentos"] = saida
        usados = {e.get("tipo") for e in saida}
        m["tipos_de_equipamento"] = [t for t in m.get("tipos_de_equipamento") or []
                                     if t.get("id") != tf.TIPO_LUZ_TEMPLO or t.get("id") in usados]
        return m


def _cabeca_do_modelo(modelo, unidade):
    """O equipamento do modelo (cru) da unidade, e o tipo dele."""
    vinculos = {"dmx-{}".format(b) for b in unidade.get("bases") or []}
    tipos = {t.get("id"): t for t in (modelo or {}).get("tipos_de_equipamento") or []}
    for e in (modelo or {}).get("equipamentos") or []:
        if e.get("vinculo") in vinculos:
            return e, tipos.get(e.get("tipo"))
    return {"x": None, "y": None, "z": None}, None


def geometria_para_movimentos(fiel, templo, unidades):
    """O gancho de trajetos.Marcas: ponto (0..1) do palco -> pan/tilt pela
    conta do salao, so para cabecas com ajuste completo."""
    cache = {"em": 0.0, "ret": None, "us": None}

    def geo(uid, x, y):
        c = (fiel.d.get("cabecas") or {}).get(str(uid)) or {}
        aj = c.get("ajuste")
        if not aj or not aj.get("completo") or c.get("fora"):
            return None
        if time.time() - cache["em"] > 3 or cache["ret"] is None:
            p = tf._palco(templo.base.ativo())
            cache.update(em=time.time(), ret=(float(p.get("x") or 0), float(p.get("y") or 0), float(p.get("largura") or 1),
                                              float(p.get("profundidade") or 1), float(p.get("altura") or 0)))
        px, py, pl, pp, ph = cache["ret"]
        try:
            pan, tilt = tf.mirar(aj, px + x * pl, py + y * pp, ph)
        except tf.ErroFiel:
            return None
        return {"pan": pan, "tilt": tilt}
    return geo


class Camera:
    """A camera do palco para mirar (ponte/mira_camera.py): qual fonte do OBS
    e onde cada X aparece na imagem. Um arquivo pequeno; trocar de camera
    apaga os X dela (a imagem e outra)."""

    def __init__(self, caminho):
        self._caminho = caminho
        self._tranca = threading.Lock()
        self.d = {"fonte": None, "marcas": {}}
        try:
            with open(caminho, encoding="utf-8") as f:
                lido = json.load(f)
            if isinstance(lido, dict):
                self.d.update({"fonte": lido.get("fonte"), "marcas": dict(lido.get("marcas") or {})})
        except (OSError, ValueError):
            pass

    def _gravar(self):
        if not self._caminho:
            return
        os.makedirs(os.path.dirname(self._caminho), exist_ok=True)
        tmp = self._caminho + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.d, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self._caminho)

    def trocar_fonte(self, fonte):
        with self._tranca:
            if fonte != self.d.get("fonte"):
                self.d = {"fonte": fonte, "marcas": {}}
                self._gravar()

    def marcar(self, marca, x, y):
        with self._tranca:
            if x is None:
                self.d["marcas"].pop(marca, None)
            else:
                x, y = float(x), float(y)
                if not (0 <= x <= 1 and 0 <= y <= 1):
                    raise ValueError("ponto fora da imagem")
                self.d["marcas"][marca] = [round(x, 4), round(y, 4)]
            self._gravar()


def criar(raiz, fiel, templo, unidades, sessao, barrar_operador, barrar_calibracao, bloqueio, pode, simulando, anotar, mudou,
          obs=None, preparar_camera=None, caminho_camera=None):
    bp = Blueprint("templo_fiel", __name__)
    camera = Camera(caminho_camera)
    mirador = mc.Mirador()

    lista = {"em": 0.0, "valor": ([], None)}

    def _cameras():
        """(fontes de camera do OBS, motivo se nao da). Guardada por 15 s: a
        tela le o retrato a cada 4 s e o OBS nao precisa responder sempre."""
        if simulando():
            return ["Câmera do palco (simulada)"], None
        if time.monotonic() - lista["em"] < 15:
            return lista["valor"]
        cliente = obs() if obs else None
        if cliente is None:
            valor = ([], "este PC não fala com o OBS")
        else:
            try:
                from . import rastreio
                valor = (rastreio.cameras_do_obs(cliente), None)
            except Exception as erro:
                valor = ([], "o OBS não respondeu ({})".format(str(erro)[:60]))
        lista.update(em=time.monotonic(), valor=valor)
        return valor

    def _fonte():
        f = camera.d.get("fonte")
        if f:
            return f
        fontes, _ = _cameras()
        if len(fontes) == 1:
            camera.trocar_fonte(fontes[0])
            return fontes[0]
        return None

    def _foto():
        """A foto da camera (numpy BGR)."""
        if simulando():
            r = sessao().retrato()
            return mc.imagem_simulada(r.get("posicoes") or {}, sessao().acesos())
        fonte = _fonte()
        if not fonte:
            raise mc.ErroCamera("escolha a câmera do palco")
        cliente = obs() if obs else None
        if cliente is None:
            raise mc.ErroCamera("este PC não fala com o OBS")
        return mc.foto_do_obs(cliente, fonte)

    def _retrato_camera():
        falta = preparar_camera() if preparar_camera else None
        fontes, motivo = ([], None) if falta else _cameras()
        return {"pronta": not falta and not motivo and bool(_fonte()), "motivo": falta or motivo,
                "fontes": fontes, "fonte": camera.d.get("fonte"), "marcas": camera.d.get("marcas") or {},
                "mira": mirador.retrato()}

    @bp.get("/calibrar")
    def pagina():
        return send_from_directory(raiz, "calibrar-salao.html")

    @bp.get("/calibrar-salao.js")
    def js():
        return send_from_directory(raiz, "calibrar-salao.js")

    def _retrato():
        cru = templo.base.rascunho() or {}
        modelo = templo.rascunho() or {}
        cabecas = []
        for u in unidades():
            c = fiel.cabeca(u["id"])
            s = tf.situacao(c)
            aj = c.get("ajuste") or {}
            cabecas.append({"id": u["id"], "nome": u["nome"], "bases": u["bases"],
                            "marcas": sorted(p["marca"] for p in c.get("pontos") or []),
                            "erros": {p["marca"]: e for p, e in zip(c.get("pontos") or [], aj.get("erros_m") or [])},
                            "situacao": s["estado"], "erro_m": s["erro_m"], "validada": s["validada"],
                            "sem_conferencia": bool(s.get("sem_conferencia")), "fora": bool(c.get("fora")),
                            "posicao": {k: aj.get(k) for k in ("x", "y", "z")} if aj.get("completo") else None,
                            "no_modelo": {k: _cabeca_do_modelo(cru, u)[0].get(k) for k in ("x", "y", "z")}})
        return {"cabecas": cabecas, "marcas": tf.marcas(cru), "medidas": tf.medidas_do_modelo(cru, fiel.d),
                "dimensoes": modelo.get("dimensoes"), "palco": tf._palco(modelo),
                "plateia": [e for e in modelo.get("elementos") or [] if e.get("tipo") == "plateia"],
                "minimo": tf.MIN_COMPLETO, "sessao": sessao().retrato(), "bloqueio": bloqueio(),
                "simulacao": bool(simulando()), "pode_mudar": bool(pode()), "camera": _retrato_camera()}

    @bp.get("/api/templo-fiel")
    def api_ler():
        barrado = barrar_operador(False)
        if barrado:
            return barrado
        return jsonify(_retrato())

    @bp.get("/api/templo/publicado")
    def api_publicado():
        barrado = barrar_operador(False)
        if barrado:
            return barrado
        return jsonify(tf.publicado(templo.ativo(), fiel.d, unidades()))

    @bp.get("/api/templo-fiel/camera.jpg")
    def api_camera_jpg():
        barrado = barrar_operador(False)
        if barrado:
            return barrado
        try:
            dados = mc.jpeg(_foto())
        except Exception as erro:
            return jsonify({"erro": str(erro)[:160]}), 409
        return Response(dados, mimetype="image/jpeg", headers={"Cache-Control": "no-store"})

    def _servo(u):
        s = sessao()
        bases = u["bases"]

        def mover(dp, dt):
            while dp or dt:                       # a sessao anda no maximo PASSO_MAX por vez
                p = max(-mod_calibracao.PASSO_MAX, min(mod_calibracao.PASSO_MAX, dp))
                t = max(-mod_calibracao.PASSO_MAX, min(mod_calibracao.PASSO_MAX, dt))
                s.mover_juntos(bases, p, t)
                dp, dt = dp - p, dt - t

        def luz(acesa):
            (s.acender if acesa else s.escurecer)(bases)

        if simulando():
            return mc.Servo(_foto, mover, luz, espera_mover=0.05, espera_luz=0.02)
        return mc.Servo(_foto, mover, luz)

    def _unidade(dados):
        return next((u for u in unidades() if u["id"] == str(dados.get("unidade") or "")), None)

    def _marca(dados):
        return next((m for m in tf.marcas(templo.base.rascunho()) if m["id"] == str(dados.get("marca") or "")), None)

    @bp.post("/api/templo-fiel/<acao>")
    def api_acao(acao):
        barrado = barrar_calibracao()
        if barrado:
            return barrado
        dados = request.get_json(silent=True)
        dados = dados if isinstance(dados, dict) else {}
        s = sessao()
        u = _unidade(dados)
        precisa_unidade = acao in ("acender", "mover", "perto", "marcar", "desmarcar", "apagar", "camera_mirar")
        if precisa_unidade and u is None:
            return jsonify({"erro": "escolha a cabeça"}), 400
        if acao not in ("batimento", "camera_fonte", "camera_marca", "camera_mirar"):
            mirador.parar()                       # mexer à mão (ou sair) para a mira da camera
        try:
            if acao == "iniciar":
                ok = dados.get("confirmado") is True
                s.iniciar({c: ok for c in mod_calibracao.CONFIRMACOES}, tf.FAIXA)
            elif acao == "terminar":
                mirador.parar()
                s.terminar("terminada pela tela")
            elif acao == "camera_fonte":
                fontes, motivo = _cameras()
                fonte = str(dados.get("fonte") or "")
                if fonte not in fontes:
                    return jsonify({"erro": motivo or "essa câmera não está no OBS"}), 400
                camera.trocar_fonte(fonte)
            elif acao == "camera_marca":
                if not any(m["id"] == str(dados.get("marca") or "") for m in tf.marcas(templo.base.rascunho())):
                    return jsonify({"erro": "X desconhecido"}), 400
                camera.marcar(str(dados["marca"]), dados.get("x"), dados.get("y"))
            elif acao == "camera_mirar":
                falta = preparar_camera() if preparar_camera else None
                if falta:
                    return jsonify({"erro": falta}), 409
                if not s.retrato().get("ativa"):
                    return jsonify({"erro": "abra a calibração antes"}), 409
                marca = _marca(dados) if dados.get("marca") else None
                if marca is not None:
                    ponto = (camera.d.get("marcas") or {}).get(marca["id"])
                    if not ponto:
                        return jsonify({"erro": "mostre antes onde este X aparece na câmera"}), 409
                else:
                    ponto = [float(dados.get("x")), float(dados.get("y"))]
                    if not (0 <= ponto[0] <= 1 and 0 <= ponto[1] <= 1):
                        return jsonify({"erro": "ponto fora da imagem"}), 400
                depois = None
                if marca is not None and dados.get("marcar") is True:
                    def depois(u=u, marca=marca):
                        """Chegou no X: grava a posicao real, como o botao de certo."""
                        pos = (s.retrato().get("posicoes") or {}).get(str(u["bases"][0]))
                        cab, tipo = _cabeca_do_modelo(templo.base.rascunho(), u)
                        fiel.marcar(u["id"], marca, pos["pan"], pos["tilt"], cab, tipo)
                        mudou()
                        return {"marcou": True}
                s.acender(u["bases"])
                mirador.comecar(_servo(u), tuple(ponto), u["id"], marca and marca["id"], depois)
            elif acao == "camera_parar":
                mirador.parar()
            elif acao == "batimento":
                s.batimento()
            elif acao == "acender":
                s.acender(u["bases"])
            elif acao == "mover":
                s.mover_juntos(u["bases"], dados.get("dpan") or 0, dados.get("dtilt") or 0, dados.get("id_comando"))
            elif acao == "perto":
                marca = _marca(dados)
                if marca is None:
                    return jsonify({"erro": "X desconhecido"}), 400
                c = fiel.cabeca(u["id"])
                aj = c.get("ajuste")
                if not aj:
                    return jsonify({"erro": "mire {} X com as setas antes".format(tf.MIN_ANGULOS)}), 409
                pan, tilt = tf.mirar(aj, marca["x"], marca["y"], marca.get("z") or 0)
                s.ir_juntos({b: (pan, tilt) for b in u["bases"]}, dados.get("id_comando"))
            elif acao == "marcar":
                marca = _marca(dados)
                if marca is None:
                    return jsonify({"erro": "X desconhecido"}), 400
                retrato = s.retrato()
                pos = (retrato.get("posicoes") or {}).get(str(u["bases"][0])) if retrato.get("ativa") else None
                if pos is None:
                    return jsonify({"erro": "abra a calibração e mire antes de marcar"}), 409
                # O ponto e a POSICAO REAL da sessao, nunca um numero digitado.
                cab, tipo = _cabeca_do_modelo(templo.base.rascunho(), u)
                c = fiel.marcar(u["id"], marca, pos["pan"], pos["tilt"], cab, tipo)
                mudou()
                aj = c.get("ajuste") or {}
                if aj.get("completo") and len(c.get("pontos") or []) == tf.MIN_COMPLETO:
                    anotar("Cabeça " + u["nome"] + " calibrada no salão", True, "{} X · {}".format(len(c["pontos"]), retrato.get("origem") or ""))
            elif acao == "desmarcar":
                cab, tipo = _cabeca_do_modelo(templo.base.rascunho(), u)
                fiel.desmarcar(u["id"], str(dados.get("marca") or ""), cab, tipo)
                mudou()
            elif acao == "apagar":
                fiel.apagar(u["id"])
                mudou()
            elif acao == "conferir_ir":
                marca = _marca(dados)
                if marca is None:
                    return jsonify({"erro": "X desconhecido"}), 400
                alvos, longe = {}, []
                for un in unidades():
                    aj = fiel.cabeca(un["id"]).get("ajuste") or {}
                    if not aj.get("completo"):
                        continue
                    try:
                        pan, tilt = tf.mirar(aj, marca["x"], marca["y"], marca.get("z") or 0)
                    except tf.ErroFiel:
                        longe.append(un["nome"])
                        continue
                    for b in un["bases"]:
                        alvos[b] = (pan, tilt)
                if not alvos:
                    return jsonify({"erro": "nenhuma cabeça com {} X ou mais".format(tf.MIN_COMPLETO)}), 409
                s.ir_juntos(alvos, dados.get("id_comando"))
                if longe:
                    return jsonify(dict(_retrato(), aviso="Fora da faixa segura: " + ", ".join(longe)))
            elif acao == "conferir_guardar":
                fora = [str(x) for x in dados.get("fora") or []]
                feitas = fiel.conferir(fora)
                mudou()
                nomes = {un["id"]: un["nome"] for un in unidades()}
                anotar("O desenho bate? conferido", not fora,
                       "ok: {} · fora: {}".format(", ".join(nomes.get(x, x) for x in feitas if x not in fora) or "-",
                                                  ", ".join(nomes.get(x, x) for x in fora) or "-"))
            elif acao == "medidas":
                cru = templo.base.rascunho()
                novo, chaves = tf.aplicar_medidas(cru, dados.get("valores") or {})
                if not chaves:
                    return jsonify({"erro": "nenhuma medida para salvar"}), 400
                pendente = templo.base.tem_rascunho()
                problemas = templo.base.salvar_rascunho(novo)
                fiel.marcar_medidas(chaves)
                ativou = False
                if not problemas and not pendente:
                    templo.base.ativar()
                    ativou = True
                anotar("Medidas do templo", not problemas, ", ".join(chaves))
                return jsonify(dict(_retrato(), ativou=ativou, problemas=problemas))
            else:
                return jsonify({"erro": "não sei fazer isso"}), 400
        except (mod_calibracao.ErroCalibracao, tf.ErroFiel) as erro:
            return jsonify({"erro": str(erro)}), 409
        except (TypeError, ValueError) as erro:
            return jsonify({"erro": "pedido inválido: " + str(erro)[:80]}), 400
        except OSError as erro:
            return jsonify({"erro": "não deu para gravar: {}".format(erro)}), 500
        return jsonify(_retrato())

    return bp
