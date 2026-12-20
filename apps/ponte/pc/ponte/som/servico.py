"""O estudio (S01, S02): junta as pecas, cuida de modos, flags e gates.

Modos (S01):
  * simulacao: NENHUM hardware. Captura sintetica, X32 simulada em
    127.0.0.1, player do Holyrics de mentira, nada de SRT para fora.
  * ensaio: hardware SELECIONADO pelas flags, com tecnico presente.
  * ao_vivo: hardware de verdade; cada funcao ainda depende da flag.
Flags nascem desligadas (config som.flags). Decisao da igreja (13/12/2026):
SEM homologacao. Os gates continuam so como registro; nada depende deles.

Uma thread de audio ("som-dsp") consome a captura: mixer digital, analise,
SRT, monitor e gravacao. Nada disso bloqueia a captura (filas limitadas).
Toda a Ponte continua funcionando se qualquer peca daqui falhar.
"""

import copy
import json
import math
import os
import re
import threading
import time
import uuid

import numpy as np

from ponte.som import acoes as mod_acoes, acoes_execucao, remoto as mod_remoto
from ponte.som import analise, assistente, automacao, calibracao, captura, contexto, eventos, gravacao
from ponte.som import luz_musical, mixer as mod_mixer, tempo, transporte
from ponte.som.dsp import ErroParametro
from ponte.som.x32 import catalogo as mod_catalogo
from ponte.som.x32 import escrita as mod_escrita
from ponte.som.x32 import observador as mod_observador
from ponte.som.x32 import simulador as mod_simulador

FLAGS = ("captura", "x32_leitura", "x32_escrita", "srt", "monitor", "gravacao", "automacoes", "luz_musical", "ia",
         "ia_autonomo", "controle_longe")
# controle_longe: acoes de mesa pedidas pela URL oficial (remoto.py). Desligada de
# fabrica; como toda flag, so muda no proprio PC do som (rota config/flag e SO_LOCAL).
GATE_DA_FLAG = {"captura": "G1", "x32_leitura": "G1", "x32_escrita": "G3", "srt": "G2", "monitor": "G2",
                "gravacao": "G5", "automacoes": "G3", "luz_musical": "G4", "ia": "G6", "ia_autonomo": "G6",
                "controle_longe": "G3"}
GATES = ("G0", "G1", "G2", "G3", "G4", "G5", "G6", "G7")
ALLOWLIST_SIMULACAO = [
    {"caminho": "auxin/0[12]/mix/on", "modos": ["ensaio"]},
    {"caminho": "auxin/0[12]/mix/fader", "min": 0.0, "max": 0.75, "passo_max": 0.1, "modos": ["ensaio"]},
    # acoes de mesa na simulacao: a tabela sugerida do plano (vozes 17-22, Aux 3/4, DCA 1-4)
    {"caminho": "ch/1[7-9]/mix/on", "modos": ["ensaio"]}, {"caminho": "ch/2[0-2]/mix/on", "modos": ["ensaio"]},
    {"caminho": "ch/1[7-9]/mix/fader", "min": 0.0, "max": 0.75, "passo_max": 0.15, "modos": ["ensaio"]},
    {"caminho": "ch/2[0-2]/mix/fader", "min": 0.0, "max": 0.75, "passo_max": 0.15, "modos": ["ensaio"]},
    {"caminho": "auxin/0[34]/mix/on", "modos": ["ensaio"]},
    {"caminho": "auxin/0[34]/mix/fader", "min": 0.0, "max": 0.75, "passo_max": 0.15, "modos": ["ensaio"]},
    {"caminho": "dca/[1-4]/on", "modos": ["ensaio"]},
    {"caminho": "dca/[1-4]/fader", "min": 0.0, "max": 0.75, "passo_max": 0.15, "modos": ["ensaio"]}]
CAT_MIXER = {"vs": "instrumento", "livre": "outro", "ambiente": "ambiente"}
PARAMETROS_X32_TELA = None   # montado na primeira leitura


def _db(x):
    if x is None:
        return None
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return None if math.isinf(v) or math.isnan(v) else round(v, 2)


class ErroEstudio(ValueError):
    def __init__(self, texto, codigo=400):
        super().__init__(texto)
        self.codigo = codigo


class Estudio:
    def __init__(self, conf, pasta, maquina=None, ganchos=None, agora=time.time):
        self.conf = dict(conf or {})
        self.pasta = pasta
        os.makedirs(pasta, exist_ok=True)
        self.maquina = dict(maquina or {"papel": "som", "nome": "PC do som"})
        self.g = dict(ganchos or {})
        self._agora = agora
        self._tranca = threading.RLock()
        self.relogio = tempo.Relogio()
        self._estado_path = os.path.join(pasta, "estado.json")
        self._persistido = self._ler_estado()
        # O modo trocado no /som fica em estado.json e vale nos proximos boots. Se
        # alguem mudar som.modo em Configuracoes depois disso, o config passa a valer.
        modo_conf = self.conf.get("modo")
        salvo = self._persistido.get("modo")
        if "modo_config" in self._persistido and modo_conf and modo_conf != self._persistido.get("modo_config"):
            salvo = None
        self.modo = salvo or modo_conf or "simulacao"
        if self.modo == "ao_vivo" and not self._gate_ok("G7"):
            self.modo = "ensaio"
        if self.conf.get("forcar_simulacao"):
            self.modo = "simulacao"
        self.flags = {f: bool((self.conf.get("flags") or {}).get(f, False)) for f in FLAGS}
        self.flags.update({f: bool(v) for f, v in (self._persistido.get("flags") or {}).items() if f in FLAGS})
        self.alertas = []
        produtor = "{}-{}".format(self.maquina.get("papel", "som"), self._persistido.setdefault("instalacao", uuid.uuid4().hex[:8]))
        self._gravar_estado()
        self.ctx = None
        self.registro = eventos.Registro(os.path.join(pasta, "eventos.db"), produtor, self.relogio,
                                         contexto=lambda: self.ctx.atual() if self.ctx else None,
                                         modo=lambda: self.modo)
        self.calibracao = calibracao.Calibracao(os.path.join(pasta, "calibracao.json"), self.registro)
        cap_conf = self.conf.get("captura") or {}
        self.taxa = int(cap_conf.get("taxa", 48000))
        self.canais = int(cap_conf.get("canais", 32))
        self.bloco = int(cap_conf.get("bloco", 480))
        self.mixer = mod_mixer.Mixer(taxa=self.taxa, canais=self.canais, mapa=self._mapa_mixer(), bloco=self.bloco,
                                     ao_ajustar=self._ao_ajustar_mixer)
        self.presets = mod_mixer.Presets(os.path.join(pasta, "presets"))
        self._mix_path = os.path.join(pasta, "mix_atual.json")
        self._mix_salvo = None
        self._carregar_mix()
        self.analisador = analise.Analisador(self.taxa, self.canais)
        self.agregador = analise.Agregador(1.0, self.taxa / float(self.bloco))
        self._agreg_pos = []
        self.bpm = analise.EstimadorBPM(self.taxa / float(self.bloco))
        self.click = analise.DetectorClick(self.taxa)
        self.luz = luz_musical.MotorLuzMusical(self.registro, pares=(self.conf.get("luz") or {}).get("pares"))
        self.assistente = assistente.Assistente(self.registro, self._ajustar_ia, self._valor_mix, self._referencia,
                                                autonomia_homologada=lambda: self.flags["ia_autonomo"] and self._gate_ok("G6"))
        self.aprendizado = assistente.Aprendizado(os.path.join(pasta, "aprendizado.json"), self.registro)
        self.catalogo = mod_catalogo.Catalogo()
        self.simulador_x32 = None
        self.x32 = None
        self.guarda = None
        self._x32_origens = {}
        self.captura = None
        self.srt = None
        self.monitor = transporte.MonitorLAN(max_clientes=3, taxa=self.taxa)
        grav_conf = self.conf.get("gravacao") or {}
        self.gravador = gravacao.Gravador(os.path.join(pasta, "gravacoes"), self.registro, taxa=self.taxa,
                                          mapa_canais=self._mapa_gravacao(),
                                          reserva_disco_mb=int(grav_conf.get("reserva_disco_mb", 2048)))
        self.retencao_gravacoes = gravacao.Retencao(os.path.join(pasta, "gravacoes"), registro=self.registro)
        self.player = None
        self.midia = None
        self.motor = None
        self._medidores = None
        self._medidores_t = 0.0
        self._ultimo_bloco = None
        self._dsp_ms = []
        self._pipeline = None
        self._parar_pipeline = threading.Event()
        self._clip_ultimo = {}
        self._replay = None
        self.acoes = mod_acoes.Acoes(os.path.join(pasta, "acoes.json"))
        self.executor_acoes = acoes_execucao.Executor(self)
        self.remoto = mod_remoto.Remoto(os.path.join(pasta, "remoto.json"), self.registro)
        self._iniciado = False

    # -- persistencia de modo/flags/gates ------------------------------------------
    def _ler_estado(self):
        try:
            with open(self._estado_path, "r", encoding="utf-8") as arq:
                return json.load(arq) or {}
        except (OSError, ValueError):
            return {}

    def _gravar_estado(self):
        dados = dict(self._persistido, modo=getattr(self, "modo", None), flags=getattr(self, "flags", {}),
                     modo_config=self.conf.get("modo"))
        self._persistido["modo_config"] = self.conf.get("modo")
        temp = self._estado_path + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump(dados, arq, ensure_ascii=False, indent=1)
        os.replace(temp, self._estado_path)

    def _gate_ok(self, gate):
        # Decisao da igreja (13/12/2026): nada espera homologacao. A guarda da
        # mesa (allowlist, leitura de volta, prioridade humana) continua valendo.
        return True

    # -- mapas ------------------------------------------------------------------------
    def _mapa_mixer(self):
        itens = []
        for c in self.calibracao.mapa():
            cat = CAT_MIXER.get(c["categoria"], c["categoria"])
            if cat not in mod_mixer.CATEGORIAS:
                cat = "outro"
            item = {"canal": c["n"], "nome": c["nome"], "categoria": cat, "incluir_no_master": bool(c["no_master"])}
            if c.get("estereo_com") and c["estereo_com"] > c["n"]:
                item["par"] = c["estereo_com"]
            itens.append(item)
        return itens

    INICIAL_POR_CATEGORIA = {"bateria": -8.0, "instrumento": -10.0, "voz": -6.0, "pregacao": -4.0, "midia": -8.0,
                             "ambiente": -20.0}

    def _carregar_mix(self):
        """O mix digital volta como estava (o mixer nao guarda nada sozinho).
        Sem arquivo: ponto de partida por categoria, nunca tudo em 0 dB."""
        try:
            with open(self._mix_path, "r", encoding="utf-8") as arq:
                self.mixer.aplicar_estado(json.load(arq), ator="sistema", motivo="mix salvo ao reiniciar")
            self._mix_salvo = self.mixer.revisao
            return
        except (OSError, ValueError, ErroParametro):
            pass
        for s in self.mixer.estado()["canais"]:
            alvo = self.INICIAL_POR_CATEGORIA.get(s["categoria"])
            if alvo is not None:
                self.mixer.ajustar("canal:{}".format(s["canal"]), "fader_db", alvo, ator="sistema", motivo="ponto de partida")
        self._mix_salvo = None

    def _salvar_mix(self):
        if self._mix_salvo == self.mixer.revisao:
            return
        temp = self._mix_path + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump(self.mixer.estado(), arq)
        os.replace(temp, self._mix_path)
        self._mix_salvo = self.mixer.revisao

    def _mapa_gravacao(self):
        return {c["n"]: {"nome": c["nome"], "categoria": c["categoria"]} for c in self.calibracao.mapa()}

    def _referencia(self, n):
        c = self.calibracao.canal(n)
        return c["categoria"], c["calibracao"]["referencia_db"], c["nome"]

    # -- ciclo de vida ---------------------------------------------------------------------
    def comecar(self):
        if self._iniciado:
            return self
        self._iniciado = True
        self.registro.comecar()
        if not self.g.get("hora_da_referencia"):
            # este PC e a propria referencia de tempo (unico produtor de eventos)
            self.relogio.referencia = "este PC"
            self.relogio.incerteza_ms = 0.0
        if self.registro.sessao() is None:
            self.registro.iniciar_sessao("simulacao" if self.modo == "simulacao" else "manutencao",
                                         "Ponte iniciada ({})".format(self.modo))
        self.registro.emitir("sistema.studio.started", origin="sistema", quality="observed",
                             payload={"modo": self.modo, "flags": dict(self.flags), "papel": self.maquina.get("papel")})
        if self.g.get("leitor_contexto"):
            self.ctx = contexto.Contexto(self.registro, self.g["leitor_contexto"],
                                         guardar_texto=bool(self.conf.get("guardar_texto_letra"))).comecar()
        self.motor = automacao.Motor(self.registro, self._executores(), self, caminho=os.path.join(self.pasta, "automacoes.json"),
                                     modo=lambda: self.modo,
                                     habilitado=lambda: self.flags["automacoes"] or self.modo == "simulacao").comecar()
        self.registro.ouvir(self.motor.receber)
        self._montar_hardware()
        if self.g.get("movimento") is not None:
            self.g["movimento"].definir_musical(self._overlay_luz)
        threading.Thread(target=self._laco_lento, name="som-lento", daemon=True).start()
        return self

    def parar(self):
        self._iniciado = False
        try:
            self._salvar_mix()
        except Exception:
            pass
        try:
            self.executor_acoes.fechar()       # solta os leases das acoes (sem restaurar)
        except Exception:
            pass
        self._desmontar_hardware()
        if self.g.get("movimento") is not None:
            self.g["movimento"].definir_musical(None)
        if self.motor:
            self.motor.parar()
        if self.ctx:
            self.ctx.parar()
        self.registro.emitir("sistema.studio.stopped", origin="sistema", quality="observed")
        self.registro.parar()

    def _montar_hardware(self):
        """Monta captura, X32, SRT e midia conforme modo e flags."""
        sim = self.modo == "simulacao"
        cap_conf = self.conf.get("captura") or {}
        if sim:
            self.captura = captura.CapturaSimulada(taxa=self.taxa, canais=self.canais, bloco=self.bloco,
                                                   registro=self.registro, tempo_real=True)
        elif self.flags["captura"]:
            self.captura = captura.CapturaDispositivo(nome_contem=cap_conf.get("dispositivo", "X-USB"), canais=self.canais,
                                                      taxa=self.taxa, bloco=self.bloco, registro=self.registro)
        else:
            self.captura = None
        if self.captura is not None:
            self.captura.comecar()
            self._parar_pipeline.clear()
            self._pipeline = threading.Thread(target=self._laco_audio, name="som-dsp", daemon=True)
            self._pipeline.start()
        # X32
        xconf = self.conf.get("x32") or {}
        if sim:
            self.simulador_x32 = mod_simulador.SimuladorX32(porta=0)
            self.simulador_x32.comecar()
            host, porta = "127.0.0.1", self.simulador_x32.porta
        else:
            host, porta = xconf.get("host"), int(xconf.get("porta", 10023))
        if (sim or self.flags["x32_leitura"]) and host:
            # a mesa SIMULADA aguenta qualquer ritmo; a real fica no conservador
            # (50 msg/s) ate o gate G1 medir o que ela suporta
            self.x32 = mod_observador.ObservadorX32(host, porta, self.registro, self.catalogo, self.relogio,
                                                    taxa_polling=1500 if sim else int(xconf.get("taxa_polling", 50)),
                                                    device_id="x32-simulada" if sim else "x32-local")
            self.x32.ouvir(self._ao_mudar_x32)
            self.x32.comecar()
            regras = ALLOWLIST_SIMULACAO if sim else list(xconf.get("escrita") or [])
            self.guarda = mod_escrita.GuardaDeEscrita(self.x32, self.catalogo, self.registro, allowlist=[],
                                                      modo=self._modo_guarda, autorizado=self._escrita_autorizada,
                                                      relogio=self.relogio,
                                                      device_id="x32-simulada" if sim else "x32-local")
            try:
                self.guarda.definir_allowlist(regras)
            except Exception as erro:
                # allowlist mal escrita nao derruba o estudio: fica sem escrita e avisa
                self.guarda.definir_allowlist([])
                self._alertar("critico", "Lista do que a Ponte pode mexer na X32 (som.x32.escrita) "
                                         "inválida, escrita desligada: {}".format(erro))
        # SRT: nunca na simulacao
        sconf = self.conf.get("srt") or {}
        if not sim and self.flags["srt"] and sconf.get("destino"):
            try:
                self.srt = transporte.SaidaSRT(sconf["destino"], int(sconf.get("porta", 9000)), kbps=int(sconf.get("kbps", 256)),
                                               ffmpeg=sconf.get("ffmpeg") or None, registro=self.registro, taxa=self.taxa)
                self.srt.comecar()
            except Exception as erro:
                self.srt = None
                self._alertar("critico", "Envio SRT não configurado: {}".format(erro))
        # Midia do Holyrics
        if sim:
            self.player = contexto.PlayerSimulado()
            self.midia = contexto.MidiaHolyrics(self.player, self.registro).comecar()
        elif self.g.get("cliente_holyrics") is not None:
            self.midia = contexto.MidiaHolyrics(self.g["cliente_holyrics"], self.registro).comecar()

    def _desmontar_hardware(self):
        self._parar_pipeline.set()
        for peca in ("captura", "srt", "x32", "midia"):
            obj = getattr(self, peca, None)
            if obj is not None:
                try:
                    obj.parar()
                except Exception:
                    pass
                setattr(self, peca, None)
        if self.simulador_x32 is not None:
            try:
                self.simulador_x32.parar()
            except Exception:
                pass
            self.simulador_x32 = None
        self.guarda = None
        if self._pipeline is not None:
            self._pipeline.join(2.0)
            self._pipeline = None

    def _remontar(self):
        with self._tranca:
            self._desmontar_hardware()
            self._montar_hardware()

    def _modo_guarda(self):
        # contra a mesa SIMULADA nao ha hardware: vale como ensaio
        return "ensaio" if self.modo == "simulacao" else self.modo

    def _escrita_autorizada(self, ator, caminho, valor):
        # contra a mesa simulada (sem hardware) sempre pode; na real, so com a flag
        return self.simulador_x32 is not None or self.flags["x32_escrita"]

    # -- audio ---------------------------------------------------------------------------------
    def _laco_audio(self):
        cap = self.captura
        ass = cap.inscrever("dsp", max_blocos=64)
        idx_bumbo, idx_caixa, idx_click = self._canais_fonte()
        while not self._parar_pipeline.is_set():
            blk = ass.obter(timeout=0.2)
            if blk is None:
                continue
            try:
                self._um_bloco(blk, idx_bumbo, idx_caixa, idx_click)
            except Exception as erro:
                # a thread de audio nunca morre calada: alerta e segue no proximo bloco
                if time.monotonic() - getattr(self, "_ultimo_erro_audio", 0) > 10:
                    self._ultimo_erro_audio = time.monotonic()
                    self._alertar("critico", "Falha no processamento de áudio: {}".format(str(erro)[:80]))
        ass.cancelar()

    def _um_bloco(self, blk, idx_bumbo, idx_caixa, idx_click):
        if True:
            t0 = time.perf_counter()
            try:
                estereo, med = self.mixer.processar(blk.dados)
                an = {k: (v.tolist() if hasattr(v, "tolist") else v) for k, v in self.analisador.processar(blk.dados).items()}
            except Exception as erro:
                self._alertar("critico", "Falha no processamento de áudio: {}".format(str(erro)[:80]))
                return
            srt = self.srt
            if srt is not None:
                srt.enviar(estereo)
            if self.flags["monitor"] or self.modo == "simulacao":
                self.monitor.alimentar(self.mixer.ultimo_monitor() if med.get("solo") else estereo)
            if self.gravador.estado == "gravando":
                self.gravador.escrever(blk, master=estereo)
            # luz musical e ritmo
            onset = an.get("onset") or []
            env = an.get("envelope") or []
            ativo = an.get("ativo") or []
            bpm = self.bpm.alimentar(env[idx_bumbo] if idx_bumbo is not None and env else 0.0,
                                     onset=bool(onset[idx_bumbo]) if idx_bumbo is not None and onset else False)
            clk = self.click.alimentar(blk.dados[:, idx_click]) if idx_click is not None else None
            usar_click = bool(clk and clk.get("presente"))
            bpm_val = (clk or {}).get("bpm") if usar_click else (bpm or {}).get("bpm")
            conf = (clk or {}).get("confianca", 0.9) if usar_click else (bpm or {}).get("confianca", 0.0)
            master_rms = (med.get("master") or {}).get("rms_db")
            energia = 0.0 if master_rms is None else max(0.0, min(1.0, (master_rms + 40.0) / 34.0))
            ctx = self.ctx.atual() if self.ctx else {}
            self.luz.alimentar(onset_bumbo=bool(idx_bumbo is not None and onset and onset[idx_bumbo]),
                               onset_caixa=bool(idx_caixa is not None and onset and onset[idx_caixa]),
                               energia=energia, bpm=bpm_val, confianca=conf, click=usar_click,
                               atividade=any(ativo), momento=ctx.get("momento"), parte=ctx.get("parte"),
                               forca=1.0)
            self._ritmo = {"bpm": bpm_val, "confianca": conf, "click": usar_click}
            # clipping na captura (evento limitado)
            for i, c in enumerate(an.get("clip") or []):
                if c and time.monotonic() - self._clip_ultimo.get(i, 0) > 2.0:
                    self._clip_ultimo[i] = time.monotonic()
                    self.registro.emitir("audio.clip.detected", resource="digital/canal/{}".format(i + 1),
                                         origin="sistema", quality="measured", payload={"pico_db": (an.get("pico_db") or [None])[i]})
            # medidores para a tela (~12 Hz)
            agora = time.monotonic()
            if agora - self._medidores_t >= 0.08:
                self._medidores_t = agora
                pre, pos = med["pre"], med["pos"]
                self._medidores = {"t": int(time.time() * 1000),
                                   "pre": [[_db(r), _db(p)] for r, p in zip(pre["rms_db"], pre["pico_db"])],
                                   "pos": [[_db(r), _db(p)] for r, p in zip(pos["rms_db"], pos["pico_db"])],
                                   "master": [_db(med["master"]["rms_db"]), _db(med["master"]["pico_db"]),
                                              _db(-abs(med["master"].get("reducao_limitador_db") or 0))],
                                   "ativo": list(ativo), "clip": [bool(x) for x in (an.get("clip") or [])],
                                   "replay": False}
            self._ultimo_bloco = agora
            # janela de 1 s: RT01 + assistente
            self._agreg_pos.append(med)
            janela = self.agregador.adicionar(an)
            if janela is not None:
                self._janela(janela)
            ms = (time.perf_counter() - t0) * 1000
            self._dsp_ms.append(ms)
            if len(self._dsp_ms) > 500:
                self._dsp_ms = self._dsp_ms[-300:]

    def _canais_fonte(self):
        mapa = self.calibracao.mapa()
        achar = lambda f: next((c["n"] - 1 for c in mapa if f(c)), None)  # noqa: E731
        bumbo = achar(lambda c: c["categoria"] == "bateria" and "bumbo" in c["nome"].lower()) or 0
        caixa = achar(lambda c: c["categoria"] == "bateria" and "caixa" in c["nome"].lower())
        click = achar(lambda c: c["categoria"] == "click")
        return bumbo, caixa, click

    def _janela(self, janela):
        lista, self._agreg_pos = self._agreg_pos, []
        pos_rms = np.array([m["pos"]["rms_db"] for m in lista], dtype=np.float64)
        with np.errstate(divide="ignore"):
            media_pos = 10 * np.log10(np.mean(10 ** (pos_rms / 10.0), axis=0))
        master = [m["master"] for m in lista]
        mpico = max((x["pico_db"] for x in master if x["pico_db"] is not None), default=None)
        ctx = self.ctx.atual() if self.ctx else {}
        self.registro.emitir(eventos.TIPO_MEDICAO, resource="digital/janela", quality="measured", origin="sistema",
                             payload={"pre": janela, "pos_rms_db": [_db(x) for x in media_pos.tolist()],
                                      "master_pico_db": mpico, "ritmo": getattr(self, "_ritmo", None)})
        if self.flags["ia"] or self.modo == "simulacao":
            canais = {i + 1: {"rms_db": _db(media_pos[i]), "pico_db": janela["pico_db"][i],
                              "ativo": janela["fracao_ativa"][i] > 0.5, "clip": bool(janela["clip"][i])}
                      for i in range(self.canais)}
            self.assistente.avaliar({"canais": canais, "master": {"pico_db": mpico}}, ctx, stale=False)

    def _overlay_luz(self):
        # o motor de luz e REAL: em simulacao so mexe se a Ponte inteira estiver
        # isolada (treino); fora disso, so com a flag do gate G4
        if not (self.flags["luz_musical"] or self.conf.get("forcar_simulacao")):
            return None
        return self.luz.overlay()

    def medidores(self):
        if self._replay is not None and self._replay.get("medidores"):
            return self._replay["medidores"]
        if self._ultimo_bloco is None or time.monotonic() - self._ultimo_bloco > 1.0:
            return None
        return self._medidores

    # -- mixer --------------------------------------------------------------------------------
    def _ao_ajustar_mixer(self, ev):
        try:
            self.registro.emitir("mixer.parameter.changed", resource="digital/{}/{}".format(str(ev.get("alvo")).replace(":", "/"), ev.get("parametro")),
                                 old=ev.get("antes"), new=ev.get("depois"), unit="db" if "db" in str(ev.get("parametro")) else None,
                                 origin={"ia": "ia", "automacao": "automacao", "sistema": "sistema"}.get(ev.get("ator"), "operador_ponte"),
                                 actor_id=None if ev.get("ator") in ("ia", "automacao", "sistema") else str(ev.get("ator"))[:60],
                                 quality="commanded", payload={"motivo": ev.get("motivo"), "revisao": ev.get("revisao")})
            if ev.get("ator") not in ("ia", "sistema", "automacao"):
                self.assistente.ajuste_humano(ev.get("alvo"), ev.get("parametro"))
                ctx = self.ctx.atual() if self.ctx else {}
                sessao = (self.registro.sessao() or {}).get("session_id")
                if isinstance(ev.get("antes"), (int, float)) and isinstance(ev.get("depois"), (int, float)):
                    self.aprendizado.registrar_correcao(ev.get("alvo"), ev.get("parametro"), ev["antes"], ev["depois"],
                                                        ctx, sessao, ev.get("ator"))
        except Exception:
            pass

    def _ajustar_ia(self, alvo, parametro, valor, ator, motivo):
        return self.mixer.ajustar(alvo, parametro, valor, ator=ator, motivo=motivo)

    def _valor_mix(self, alvo, parametro):
        est = self.mixer.estado()
        if alvo == "master":
            return _db(est["master"].get(parametro))
        if alvo.startswith("grupo:"):
            return _db((est["grupos"].get(alvo[6:]) or {}).get(parametro))
        if alvo.startswith("canal:"):
            return _db(est["canais"][int(alvo[6:]) - 1].get(parametro))
        return None

    def revisao(self):
        return self.mixer.revisao

    # -- contexto para as automacoes (metodos procurados pelo Motor) ---------------------------
    def sessao_ativa(self):
        return self.registro.sessao() is not None

    def x32_fresca(self):
        return self.x32 is not None and not self.x32.stale

    def permitido(self, caminho):
        return self.guarda is not None and self.guarda.regra_para(caminho) is not None

    def calibrado(self, n):
        return self.calibracao.canal(n)["calibracao"]["estado"] == "mapeado"

    def momento(self):
        return (self.ctx.atual() if self.ctx else {}).get("momento")

    def flag(self, nome):
        return bool(self.flags.get(nome))

    def _executores(self):
        def preset(acao):
            try:
                estado = self.presets.carregar(acao["nome"])
                self.mixer.aplicar_estado(estado["estado"] if "estado" in estado else estado, ator="automacao",
                                          motivo="regra de automação")
                return True, "preset digital {} aplicado".format(acao["nome"])
            except Exception as erro:
                return False, "preset {}: {}".format(acao.get("nome"), str(erro)[:80])

        def luz(acao):
            try:
                self.luz.configurar({k: v for k, v in acao.items() if k in ("modo", "animacao")}, ator="automacao")
                return True, "luz musical: {}".format(acao.get("modo") or acao.get("animacao"))
            except Exception as erro:
                return False, str(erro)[:80]

        def grav(acao):
            if self.gravador.estado in ("gravando", "pausado", "pausada"):
                self.gravador.parar()
                return True, "gravação encerrada"
            return True, "nenhuma gravação em curso"

        def mix(acao):
            try:
                self.mixer.ajustar(acao["alvo"], acao["parametro"], acao["valor"], ator="automacao", motivo="regra")
                return True, "mix digital ajustado"
            except Exception as erro:
                return False, str(erro)[:80]

        return {"x32_aux_estereo": ExecutorAuxX32(self), "preset_digital": automacao.ExecutorFuncao(preset, "digital/mix"),
                "luz_modo": automacao.ExecutorFuncao(luz, "luz/musical"), "gravacao": automacao.ExecutorFuncao(grav, "gravacao"),
                "mix_ajuste": automacao.ExecutorFuncao(mix, "digital/mix"),
                "alerta": automacao.ExecutorAlerta(self._alertar)}

    # -- X32 -------------------------------------------------------------------------------
    def _ao_mudar_x32(self, m):
        self._x32_origens[m.get("caminho")] = (m.get("origem"), time.time())
        if str(m.get("caminho", "")).startswith("config/routing"):
            self._alertar("critico", "O roteamento da X32 mudou ({}). Confira a tela ROUTING; a Ponte não corrige sozinha.".format(m.get("caminho")))

    def _alertar(self, nivel, texto):
        with self._tranca:
            self.alertas = ([{"nivel": nivel, "texto": texto, "em": time.time()}] +
                            [a for a in self.alertas if a["texto"] != texto])[:6]
        try:
            self.registro.emitir("sistema.alert", origin="sistema", quality="observed", payload={"nivel": nivel, "texto": texto})
        except Exception:
            pass
        if self.g.get("anotar"):
            try:
                self.g["anotar"]("Som: " + texto[:80], nivel != "critico", "", "som")
            except Exception:
                pass

    def x32_estado(self, prefixo=None):
        if self.x32 is None:
            return {"ok": False, "erro": "leitura da X32 desligada"}
        return {"ok": True, "status": self.x32.status(), "estado": self.x32.estado(prefixo)}

    def x32_diff(self, a, b):
        sa = self.registro.snapshot(a) if a else None
        if sa is None:
            raise ValueError("snapshot A não encontrado")
        sb = self.registro.snapshot(b)["estado"] if b else (self.x32.snapshot_atual() if self.x32 else None)
        if sb is None:
            raise ValueError("snapshot B não encontrado")
        if isinstance(sb, dict) and "estado" in sb and isinstance(sb["estado"], dict):
            sb = sb["estado"]
        return {"ok": True, "diferencas": self.x32.diff(sa["estado"], sb) if self.x32 else []}

    def _parametros_x32_tela(self):
        if self.x32 is None:
            return []
        est = self.x32.estado()
        nomes = {}
        for n in range(1, 33):
            nomes["ch/{:02d}".format(n)] = est.get("ch/{:02d}/config/name".format(n)) or "Canal {}".format(n)
        for n in range(1, 9):
            nomes["auxin/{:02d}".format(n)] = est.get("auxin/{:02d}/config/name".format(n)) or "Aux {}".format(n)
            nomes["dca/{}".format(n)] = est.get("dca/{}/config/name".format(n)) or "DCA {}".format(n)
        nomes["main/st"] = "Main L/R"
        caminhos = []
        for base in ["auxin/{:02d}".format(n) for n in range(1, 5)] + ["ch/{:02d}".format(n) for n in range(1, 33)] + ["main/st"]:
            caminhos += [base + "/mix/fader", base + "/mix/on"]
        caminhos += ["dca/{}/fader".format(n) for n in range(1, 5)] + ["config/routing/CARD/25-32", "-show/prepos/current"]
        saida = []
        agora = time.time()
        for c in caminhos:
            p = self.catalogo.obter(c)
            if p is None:
                continue
            v, rev, idade = self.x32.valor(c)
            base = "/".join(c.split("/")[:2])
            cat = p.categoria
            if c.endswith("/mix/fader") or c.endswith("dca/{}/fader".format(c.split("/")[1] if c.startswith("dca") else "")):
                valor = _db(mod_catalogo.fader_para_db(v)) if isinstance(v, (int, float)) else v
                unidade = "dB"
            elif c.endswith("/on"):
                valor = "ON" if v in (1, True) else "OFF" if v in (0, False) else v
                unidade = ""
            else:
                valor, unidade = v, ""
            origem = self._x32_origens.get(c)
            saida.append({"caminho": c, "nome": "{} · {}".format(nomes.get(base, base), {"fader": "fader", "mute": "ligado"}.get(cat, cat))
                          if not c.startswith(("config", "-show")) else ("Roteamento USB 25–32" if c.startswith("config") else "Cena atual"),
                          "valor": valor, "unidade": unidade, "revisao": rev,
                          "idade_s": None if idade is None else round(idade, 1), "categoria": "mute" if c.endswith("/on") else
                          ("roteamento" if c.startswith("config") else "cena" if c.startswith("-show") else "fader"),
                          "origem": origem[0] if origem and agora - origem[1] < 3600 else None,
                          "permitido": self.guarda is not None and self.guarda.regra_para(c) is not None and not mod_escrita.proibido(c),
                          "bloqueado": mod_escrita.proibido(c)})
        return saida

    # -- laco lento: retencao, gaps de contexto, alertas --------------------------------------
    def _laco_lento(self):
        ultimo_ret = 0
        ultimo_relogio = 0
        while self._iniciado:
            time.sleep(5)
            try:
                self._salvar_mix()
            except Exception:
                pass
            try:
                if self.g.get("fatos"):
                    self._fatos = self.g["fatos"]()     # tasklist pode demorar: fora do pedido HTTP
            except Exception:
                pass
            try:
                if self.g.get("hora_da_referencia") and time.time() - ultimo_relogio > 60:
                    ultimo_relogio = time.time()
                    t0 = time.time()
                    srv = self.g["hora_da_referencia"]()
                    t1 = time.time()
                    self.relogio.medir_offset(t0, srv, t1)
                    self.registro.emitir("sistema.clock.measured", origin="sistema", quality="measured",
                                         payload={"offset_ms": self.relogio.offset_ms, "incerteza_ms": self.relogio.incerteza_ms})
            except Exception:
                pass
            try:
                if time.time() - ultimo_ret > 6 * 3600:
                    ultimo_ret = time.time()
                    r = self.conf.get("retencao") or {}
                    self.registro.aplicar_retencao(r.get("eventos_dias", 90), r.get("medicoes_dias", 30))
                    self.retencao_gravacoes.aplicar(int((self.conf.get("gravacao") or {}).get("retencao_dias", 14)))
                self.alertas = [a for a in self.alertas if time.time() - a["em"] < 600]
            except Exception:
                pass

    # -- estado para a tela -----------------------------------------------------------------------
    def estado(self):
        mix = self.mixer.estado()
        mapa = self.calibracao.mapa()
        canais = []
        for c, s in zip(mapa, mix["canais"]):
            canais.append({
                "n": c["n"], "nome": c["nome"], "categoria": c["categoria"], "grupo": s.get("grupo"),
                "estereo_com": c.get("estereo_com"), "tap": c["tap"], "no_master": self.mixer._incluido(s),
                "excluido_motivo": None if self.mixer._incluido(s) else {"click": "Click fica fora da transmissão por padrão",
                                                                         "md": "MD fica fora da transmissão por padrão",
                                                                         "main_dup": "Duplicaria a Main L/R"}.get(c["categoria"], "Fora do master"),
                "fader_db": _db(s["fader_db"]), "pan": s["pan"], "mute": s["mute"], "solo": s["solo"],
                "dsp": {"bypass": s["bypass_dsp"], "hpf": {"on": s["hpf_on"], "freq": s["hpf_freq"]},
                        "eq": [{"tipo": {"prateleira_grave": "low_shelf", "sino": "peaking", "prateleira_aguda": "high_shelf"}.get(s["eq{}_tipo".format(i)], s["eq{}_tipo".format(i)]),
                                "freq": s["eq{}_freq".format(i)], "ganho": s["eq{}_ganho".format(i)], "q": s["eq{}_q".format(i)],
                                "on": not s["eq{}_bypass".format(i)]} for i in range(1, 5)],
                        "gate": {"on": s["gate_on"], "limiar": s["gate_limiar"], "range": abs(s["gate_range"]), "ataque": s["gate_ataque_ms"],
                                 "hold": s["gate_hold_ms"], "release": s["gate_release_ms"]},
                        "comp": {"on": s["comp_on"], "limiar": s["comp_limiar"], "razao": s["comp_razao"], "ataque": s["comp_ataque_ms"],
                                 "release": s["comp_release_ms"], "joelho": s["comp_joelho"], "ganho": s["comp_ganho"]}},
                "calibracao": dict(c["calibracao"], versao=self.calibracao.versao()), "permissao": c["permissao"]})
        grupos = [{"id": gid, "nome": g["nome"], "fader_db": _db(g["fader_db"]), "mute": g["mute"]} for gid, g in mix["grupos"].items()]
        cap = self.captura.status() if self.captura is not None else {"estado": "parado"}
        ctx = self.ctx.atual() if self.ctx else {}
        ritmo = getattr(self, "_ritmo", None) or {}
        x = self.x32.status() if self.x32 is not None else None
        srt = self.srt.status() if self.srt is not None else {"estado": "parado"}
        reg = self._estatisticas_cache()
        grav = self.gravador.status()
        try:
            livre = __import__("shutil").disk_usage(self.pasta)
            disco = {"livre_gb": round(livre.free / 1e9, 1), "total_gb": round(livre.total / 1e9, 1)}
        except OSError:
            disco = {"livre_gb": None, "total_gb": None}
        dsp_ms = sorted(self._dsp_ms) if self._dsp_ms else []
        presets = []
        try:
            for p in self.presets.listar():
                presets.append({"nome": p.get("nome"), "versao": p.get("versao") or p.get("versao_atual"),
                                "contexto": (p.get("contexto") or "") if isinstance(p.get("contexto"), str) else "",
                                "autor": p.get("autor"), "em": tempo.iso_utc(p.get("em")) if isinstance(p.get("em"), (int, float)) else p.get("em")})
        except Exception:
            pass
        ia = self.assistente.retrato()
        ia["sugestoes"] = [dict(s, de=s["de"], para=s["para"], contexto=" · ".join(str(v) for v in s["contexto"].values() if v) or "—",
                                alvo=s["alvo"] + (" (" + s["nome"] + ")" if s.get("nome") else "")) for s in ia["sugestoes"]]
        apr = self.aprendizado.retrato()
        regras = self.motor.regras() if self.motor else []
        return {
            "fonte": "ponte", "modo": self.modo, "revisao": self.mixer.revisao, "stale": False,
            "maquina": {"papel": self.maquina.get("papel"), "nome": self.maquina.get("nome"), "e_dono": True},
            "contexto": {"culto": (self.registro.sessao() or {}).get("nome"), "momento": ctx.get("momento"),
                         "musica": ctx.get("musica"), "parte": ctx.get("parte"), "slide": ctx.get("slide"),
                         "bpm": round(ritmo["bpm"]) if ritmo.get("bpm") else None,
                         "bpm_confianca": round(ritmo.get("confianca") or 0, 2), "click": bool(ritmo.get("click")),
                         "context_version": ctx.get("context_version"), "stale": ctx.get("stale")},
            "flags": dict(self.flags),
            "homologacao": {g: ((self._persistido.get("homologacao") or {}).get(g) or {}).get("estado", "pendente") for g in GATES},
            "captura": {"estado": cap.get("estado"), "dispositivo": cap.get("dispositivo") or ("sintética" if self.modo == "simulacao" else "—"),
                        "api": cap.get("api") or ("simulada" if self.modo == "simulacao" else "—"), "taxa": self.taxa, "canais": self.canais,
                        "bloco": self.bloco, "idade_ms": cap.get("ultimo_bloco_idade_ms"), "overflows": cap.get("overflows", 0),
                        "perdidos": sum((a.get("perdidos") or 0) for a in (cap.get("consumidores") or [])) if isinstance(cap.get("consumidores"), list) else cap.get("perdidos", 0),
                        "erro": cap.get("erro"), "reaper": {"aberto": bool((getattr(self, "_fatos", None) or {}).get("reaper_aberto")),
                                                              "conflito": cap.get("estado") == "ocupado"},
                        "cpu": None, "buffers": None,
                        "dsp_ms_p50": round(dsp_ms[len(dsp_ms) // 2], 2) if dsp_ms else None,
                        "dsp_ms_p95": round(dsp_ms[int(len(dsp_ms) * 0.95)], 2) if dsp_ms else None,
                        "latencia_ms": None},
            "canais": canais, "grupos": grupos,
            "master": {"fader_db": _db(mix["master"]["fader_db"]), "teto_db": mix["master"]["teto_db"], "reducao_db": None},
            "monitor": {"fonte": "master", "solo": [c["n"] for c in canais if c["solo"]]},
            "presets": presets,
            "x32": {"estado": "desligado" if x is None else ("conectado" if x.get("conectado") else "sem_resposta"),
                    "stale": True if x is None else bool(x.get("stale")), "idade_ms": x.get("idade_ms") if x else None,
                    "revisao": x.get("revisao") if x else None, "cena_atual": str(self.x32.valor("-show/prepos/current")[0]) if self.x32 else None,
                    "modelo": "X32 simulada" if self.modo == "simulacao" else "X32", "firmware": None,
                    "cobertura": self.catalogo.resumo_cobertura(),
                    "snapshots": self.registro.snapshots(limite=10),
                    "escrita": {"bloqueada": not self._escrita_autorizada(None, None, None),
                                "regras": [dict(r) for r in (self.guarda._regras if self.guarda else [])], "leases": []},
                    "parametros": self._parametros_x32_tela()},
            "distribuicao": {"srt": {"estado": srt.get("estado") if self.modo != "simulacao" else "parado",
                                     "motivo": "simulação: nada sai para a rede" if self.modo == "simulacao" else srt.get("ultimo_erro"),
                                     "fonte": (self.conf.get("srt") or {}).get("fonte", "mix_digital"),
                                     "destino": srt.get("destino") or (self.conf.get("srt") or {}).get("destino") or "não configurado",
                                     "porta": (self.conf.get("srt") or {}).get("porta", 9000), "kbps": (self.conf.get("srt") or {}).get("kbps", 256),
                                     "latencia_ms": 200, "receptor_confirmado": None, "reconexoes": srt.get("reconexoes", 0),
                                     "descartados": srt.get("descartados", 0), "ffmpeg": (srt.get("ffmpeg") or {}).get("versao") if isinstance(srt.get("ffmpeg"), dict) else srt.get("ffmpeg")},
                             "fontes": [{"id": "mix_digital", "nome": "Mix digital (TRANSMISSÃO)", "confirmado": True},
                                        {"id": "par_31_32", "nome": "Par USB 31/32 (Main L/R — a confirmar)",
                                         "confirmado": self.calibracao.canal(31)["calibracao"]["estado"] == "mapeado"}],
                             "monitor": {"clientes": (self.monitor.status() or {}).get("clientes", []), "max": 3,
                                         "banda_kbps": (self.monitor.status() or {}).get("banda_kbps", 0)},
                             "fallback": self._persistido.get("fallback")},
            "gravacao": {"estado": {"gravando": "gravando", "pausado": "pausada", "pausada": "pausada"}.get(grav.get("estado"), "parada"),
                         "consentimento": self._consentimento_atual(), "disco_livre_gb": disco["livre_gb"] or 0,
                         "estimativa_gb_h": gravacao.Gravador.estimar(self.canais, 1)["gb"],
                         "reserva_gb": round(int((self.conf.get("gravacao") or {}).get("reserva_disco_mb", 2048)) / 1024, 1),
                         "segmentos": grav.get("segmentos", 0), "duracao_s": grav.get("duracao_s", 0),
                         "descartados": grav.get("descartados", 0), "disco_baixo": grav.get("disco_baixo"),
                         "retencao_dias": int((self.conf.get("gravacao") or {}).get("retencao_dias", 14)),
                         "sessoes": self._gravacoes_tela()},
            "automacoes": {"kill": bool(self.motor and self.motor.kill),
                           "regras": [{"id": r["id"], "nome": r["nome"], "template": r.get("template"), "estado": r["estado"], "modo": r["modo"],
                                       "prioridade": r["prioridade"], "ultima": tempo.iso_utc(r.get("ultima")), "resultado": r.get("resultado"),
                                       "homologado": r.get("homologado"),
                                       "bruta": {k: r[k] for k in automacao.CAMPOS_REGRA if k in r},
                                       "gatilho": ", ".join(r["gatilho"]["tipos"]) + (" " + json.dumps(r["gatilho"].get("filtro"), ensure_ascii=False) if r["gatilho"].get("filtro") else ""),
                                       "condicoes": [c["tipo"] + (": " + ", ".join(c.get("caminhos", [])) if c.get("caminhos") else "") for c in r["condicoes"]],
                                       "acoes": [_descrever_acao(a) for a in r["acoes"]],
                                       "fim": "restaurar só o que ainda for da Ponte" if (r.get("fim") or {}).get("restaurar") else "—",
                                       "timeout_s": r["timeout_s"], "debounce_ms": r["debounce_ms"], "cooldown_s": r["cooldown_s"]} for r in regras],
                           "execucoes": [{"regra": e["regra"], "em": tempo.iso_utc(e.get("em")), "passos": e["passos"], "resultado": e["resultado"]}
                                         for e in (self.motor.execucoes() if self.motor else [])]},
            "ia": ia,
            "aprendizado": {"candidatos": apr["candidatos"], "perfis": [dict(p, promovido=tempo.iso_utc(p["promovido"])) for p in apr["perfis"]],
                            "holdout": "sessões sem correção usada no candidato"},
            "registro": {"eventos": reg["eventos"], "medicoes": reg["medicoes"], "fila": reg["fila"], "perdidos": reg["perdidos_agora"],
                         "bytes": reg["bytes"], "outbox_pendente": reg["outbox_pendente"], "ultimo_lote": reg["ultimo_lote"]},
            "relogio": self.relogio.qualidade(), "disco": disco,
            "replay": {"aberto": self._replay_tela()},
            "luz": self.luz.estado(),
            "alertas": [{"nivel": a["nivel"], "texto": a["texto"]} for a in self.alertas],
            "eventos": self.registro.consultar(limite=300, decrescente=True)[::-1],
        }

    def _estatisticas_cache(self):
        agora = time.monotonic()
        c = getattr(self, "_est_cache", None)
        if c is None or agora - c[0] > 5.0:
            c = (agora, self.registro.estatisticas())
            self._est_cache = c
        return c[1]

    def _gravacoes_tela(self):
        saida = []
        try:
            for g in self.retencao_gravacoes.listar():
                saida.append({"id": g.get("id"), "nome": g.get("nome") or g.get("id"), "inicio": g.get("inicio"),
                              "duracao_s": g.get("duracao_s") or 0, "canais": g.get("canais") or 0,
                              "gb": g.get("tamanho_gb") or 0, "lacunas": g.get("lacunas") or 0, "escopo": g.get("escopo"),
                              "pin": bool(g.get("pin")), "hash_ok": True, "em_andamento": g.get("em_andamento")})
        except Exception:
            pass
        return saida

    def _consentimento_atual(self):
        g = self.gravador
        m = getattr(g, "_manifesto", None) or {}
        return m.get("consentimento") if g.estado != "parado" else None

    def _replay_tela(self):
        r = self._replay
        if r is None:
            return None
        rel = r["relogio"]
        ini = r["rep"].indice_inicial or 0
        return {"id": r["id"], "posicao_s": round((rel.posicao - ini) / self.taxa, 1),
                "duracao_s": round(r["rep"].duracao_amostras / self.taxa, 1), "tocando": rel.tocando, "velocidade": rel.velocidade}

    # -- historico ---------------------------------------------------------------------------
    def historico(self, filtros):
        f = {k: v for k, v in (filtros or {}).items() if v not in (None, "")}
        familia = f.pop("familia", None)
        try:
            limite = max(1, min(20000, int(f.pop("limite", 2000) or 2000)))
        except (TypeError, ValueError):
            limite = 2000
        recurso = f.pop("recurso", None)
        evs = self.registro.consultar(sessao=f.get("sessao"), desde=f.get("desde"), ate=f.get("ate"),
                                      familias=[familia] if familia and familia != "x32" else None,
                                      recurso="x32/*" if familia == "x32" else recurso, origem=f.get("origem"),
                                      texto=f.get("texto"), correlacao=f.get("correlacao"), limite=limite, decrescente=True)[::-1]
        return {"eventos": evs, "lacunas": [e for e in evs if e["type"] == "telemetry.gap"],
                "sessoes": self.registro.sessoes(), "cobertura": "eventos observados pela Ponte; lacunas marcadas"}

    def exportar(self, formato, filtros, autor):
        f = {k: v for k, v in (filtros or {}).items() if v not in (None, "")}
        familia = f.pop("familia", None)
        texto, n = self.registro.exportar_texto("csv" if formato == "csv" else "ndjson", sessao=f.get("sessao"),
                                                desde=f.get("desde"), ate=f.get("ate"),
                                                familias=[familia] if familia and familia != "x32" else None,
                                                recurso="x32/*" if familia == "x32" else f.get("recurso"))
        self.registro.emitir("sistema.export.created", origin="operador_ponte", actor_id=str(autor)[:60], quality="observed",
                             payload={"formato": formato, "eventos": n, "filtros": filtros})
        return texto, n

    def monitor_cliente(self, fonte, autor):
        if not (self.flags["monitor"] or self.modo == "simulacao"):
            raise ErroEstudio("Monitor na LAN desligado (flag monitor, gate G2).", 409)
        cliente = self.monitor.novo_cliente(str(autor)[:40])
        self.registro.emitir("distribuicao.monitor.client", origin="operador_ponte", actor_id=str(autor)[:60],
                             quality="observed", payload={"fonte": fonte})
        return cliente

    # -- comandos --------------------------------------------------------------------------------
    def acao(self, rota, corpo, autor):
        try:
            partes = rota.split("/")
            if len(partes) == 3 and partes[0] == "acoes" and partes[2] in ("executar", "desfazer", "simular"):
                r = self._acao_de_mesa(partes[1], partes[2], corpo or {}, autor)
                r.setdefault("ok", True)
                return r, 200 if r.get("ok") else 409
            f = getattr(self, "_a_" + rota.replace("/", "_"), None) if "_" not in rota and "-" not in rota else None
            if f is None:
                return {"ok": False, "erro": "ação desconhecida: {}".format(rota)}, 404
            r = f(corpo or {}, autor) or {}
            r.setdefault("ok", True)
            return r, 200 if r.get("ok") else 409
        except ErroEstudio as erro:
            return {"ok": False, "erro": str(erro)}, erro.codigo
        except mod_acoes.ErroVersao as erro:
            return {"ok": False, "erro": str(erro), "conflito": True}, 409
        except mod_remoto.ErroRemoto as erro:
            return {"ok": False, "erro": str(erro)}, 400
        except acoes_execucao.ErroExecucao as erro:
            return {"ok": False, "erro": str(erro)}, erro.codigo
        except mod_mixer.ErroConflito as erro:
            return {"ok": False, "erro": "Outra pessoa mudou o mix antes (revisão diferente). Confira e tente de novo.",
                    "detalhe": str(erro)}, 409
        except (ErroParametro, ValueError, mod_acoes.ErroAcao, calibracao.ErroCalibracao, automacao.ErroRegra, assistente.ErroAssistente,
                luz_musical.ErroLuzMusical, eventos.ErroEvento, gravacao.ErroConsentimento, gravacao.ErroGravacao) as erro:
            return {"ok": False, "erro": str(erro)}, 400

    # acoes de mesa (acoes.py / acoes_execucao.py; contrato em CONTRATOS.md secao 9)
    def acoes_tela(self):
        ultimas = self.executor_acoes.ultimas()
        lista = []
        for a in self.acoes.listar():
            a["fisica"] = mod_acoes.fisica(a)
            a["resumo"] = [mod_acoes.descrever_passo(p) for p in a["passos"]]
            a["ultima"] = ultimas.get(a["id"])
            lista.append(a)
        return {"acoes": lista, "icones": list(mod_acoes.ICONES), "tipos": list(mod_acoes.TIPOS),
                "alvos": self._alvos_acoes(), "presets": [p["nome"] for p in self.presets.listar()],
                "escrita_x32": self.guarda is not None and self._escrita_autorizada("tela", "", None),
                "desfazer_s": acoes_execucao.DESFAZER_S, "canais": self.canais_operador()}

    def _alvos_acoes(self):
        """Canais que a allowlist deixa mexer agora (com o nome da mesa, se lido)."""
        if self.guarda is None:
            return []
        out = []
        for alvo in (["ch/{:02d}".format(n) for n in range(1, 33)] + ["auxin/{:02d}".format(n) for n in range(1, 9)]
                     + ["bus/{:02d}".format(n) for n in range(1, 17)] + ["mtx/{:02d}".format(n) for n in range(1, 7)]
                     + ["dca/{}".format(n) for n in range(1, 9)] + ["main/st"]):
            on, fader = mod_acoes.caminhos_do_alvo(alvo)
            if self.guarda.regra_para(on) is None and self.guarda.regra_para(fader) is None:
                continue
            nome = None
            if self.x32 is not None:
                nome = self.x32.valor(alvo + "/config/name")[0] or None
            regra = self.guarda.regra_para(fader)
            out.append({"alvo": alvo, "nome": nome, "liga": self.guarda.regra_para(on) is not None,
                        "fader": regra is not None,
                        "max_db": round(mod_catalogo.fader_para_db(regra["max"]), 1)
                        if regra and regra.get("max") is not None else None})
        return out

    # -- canais no painel do operador: liga/desliga e volume, pela mesma guarda ---------------
    PASSO_DB = 2.0

    def _linhas_operador(self, alvos):
        """Linhas do Som do operador: som.operador_canais (nome, alvos, icone) ou,
        sem isso, cada canal ch/ liberado e o par auxin/01+02 como "Som do PC"."""
        conf = self.conf.get("operador_canais")
        linhas = []
        if isinstance(conf, list):
            for item in conf:
                if not isinstance(item, dict):
                    continue
                lista = item.get("alvos") or ([item.get("alvo")] if item.get("alvo") else [])
                lista = [str(a).strip().strip("/").lower() for a in lista if str(a or "").strip()]
                lista = [a for a in lista if a in alvos]
                if lista:
                    linhas.append({"nome": str(item.get("nome") or alvos[lista[0]].get("nome") or lista[0])[:30],
                                   "alvos": lista, "icone": str(item.get("icone") or "mic")})
            return linhas
        for alvo, a in alvos.items():
            if alvo.startswith("ch/"):
                linhas.append({"nome": a.get("nome") or "Canal {}".format(int(alvo[3:])), "alvos": [alvo],
                               "icone": "mic"})
        pc = [a for a in ("auxin/01", "auxin/02") if a in alvos]
        if pc:
            linhas.append({"nome": "Som do PC", "alvos": pc, "icone": "pc"})
        return linhas

    def canais_operador(self):
        """Estado de cada linha (lido da mesa) e a transmissao. Nada escreve aqui."""
        saida = []
        if self.guarda is not None and self.x32 is not None:
            alvos = {a["alvo"]: a for a in self._alvos_acoes()}
            stale = bool(getattr(self.x32, "stale", False))
            for linha in self._linhas_operador(alvos):
                primeiro = linha["alvos"][0]
                on, fader = mod_acoes.caminhos_do_alvo(primeiro)
                v_on = self.x32.valor(on)[0]
                v_fader = self.x32.valor(fader)[0]
                db = None
                if isinstance(v_fader, (int, float)):
                    d = mod_catalogo.fader_para_db(v_fader)
                    db = None if d == float("-inf") else round(d, 1) + 0.0
                maximos = [alvos[a]["max_db"] for a in linha["alvos"] if alvos[a].get("max_db") is not None]
                saida.append({"id": "op" + re.sub(r"[^a-z0-9]", "", primeiro)[:30], "tipo": "canal",
                              "nome": linha["nome"], "icone": linha["icone"], "alvos": linha["alvos"],
                              "ligado": None if stale or v_on is None else bool(int(v_on)),
                              "db": None if stale else db,
                              "pode_ligar": all(alvos[a]["liga"] for a in linha["alvos"]),
                              "pode_volume": all(alvos[a]["fader"] for a in linha["alvos"]),
                              "max_db": min(maximos + [0.0])})
        if getattr(self, "mixer", None) is not None:
            v = self.mixer.estado()["master"].get("fader_db")
            saida.append({"id": "optx", "tipo": "transmissao", "nome": "Transmissão", "icone": "transmissao",
                          "ligado": None, "db": None if v is None else round(float(v), 1),
                          "pode_ligar": False, "pode_volume": True, "max_db": 6.0})
        return saida

    def _a_canal(self, c, autor):
        """Painel do operador: {id, verbo: ligar|desligar|mais|menos, idempotency_key}.
        Vira uma acao de mesa de um passo por canal e passa pelo mesmo executor
        (guarda, allowlist, limites, leitura de volta, prioridade humana, desfazer)."""
        linha = next((x for x in self.canais_operador() if x["id"] == c.get("id")), None)
        if linha is None:
            raise ErroEstudio("Canal fora da lista do painel (som.operador_canais ou permissões da mesa).", 404)
        verbo = c.get("verbo")
        if verbo not in ("ligar", "desligar", "mais", "menos"):
            raise ErroEstudio("Use ligar, desligar, mais ou menos.", 400)
        if verbo in ("ligar", "desligar"):
            if not linha["pode_ligar"]:
                raise ErroEstudio("A Ponte não tem permissão para ligar ou desligar {}.".format(linha["nome"]), 409)
            passos = [{"tipo": verbo, "alvo": a} for a in linha["alvos"]]
        elif linha["tipo"] == "transmissao":
            passos = [{"tipo": "transmissao", "delta_db": self.PASSO_DB if verbo == "mais" else -self.PASSO_DB}]
        else:
            if not linha["pode_volume"]:
                raise ErroEstudio("A Ponte não tem permissão para mexer no volume de {}.".format(linha["nome"]), 409)
            if linha["db"] is None and linha["ligado"] is None:
                raise ErroEstudio("Sem leitura atual da mesa: volume não mudou.", 409)
            atual = linha["db"]
            if atual is None or atual < -60:
                alvo = -40.0 if verbo == "mais" else -90.0
            else:
                alvo = atual + (self.PASSO_DB if verbo == "mais" else -self.PASSO_DB)
            alvo = round(max(-90.0, min(linha["max_db"], alvo)), 1)
            if atual is not None and abs(alvo - atual) < 0.05:
                return {"ok": True, "status": "sem_mudanca", "canal": linha,
                        "nota": "{} já está no {}.".format(linha["nome"], "máximo combinado" if verbo == "mais"
                                                             else "mínimo")}
            passos = [{"tipo": "fader", "alvo": a, "db": alvo, "fade_s": 0.3} for a in linha["alvos"]]
        acao = mod_acoes.validar({"id": linha["id"], "nome": linha["nome"][:40], "icone": "mic",
                                  "passos": passos, "confirmar": False})
        r = self.executor_acoes.executar(acao, autor, c.get("idempotency_key"), "painel do operador")
        r["canal"] = next((x for x in self.canais_operador() if x["id"] == linha["id"]), linha)
        return r

    def _a_acoes(self, c, autor):
        """Cria ou edita (corpo: {acao, expected_versao})."""
        a = self.acoes.salvar(c.get("acao") or {}, autor, c.get("expected_versao"))
        self.registro.emitir("comando.acao.saved", resource="acao/" + a["id"], origin="operador_ponte",
                             actor_id=str(autor)[:60], quality="commanded",
                             payload={"nome": a["nome"], "versao": a["versao"],
                                      "passos": [mod_acoes.descrever_passo(p) for p in a["passos"]]})
        return {"acao": a, "nota": "Ação salva (versão {}).".format(a["versao"])}

    def _a_acoes_apagar(self, c, autor):
        a = self.acoes.apagar(c.get("id"), c.get("expected_versao"))
        self.registro.emitir("comando.acao.deleted", resource="acao/" + a["id"], origin="operador_ponte",
                             actor_id=str(autor)[:60], quality="commanded", payload={"nome": a["nome"],
                                                                                    "versao": a["versao"]})
        return {"nota": "Ação apagada."}

    def _a_acoes_duplicar(self, c, autor):
        a = self.acoes.duplicar(c.get("id"), autor)
        return {"acao": a, "nota": "Cópia criada."}

    def _a_acoes_previa(self, c, autor):
        """O que muda na mesa e no mix, sem mexer em nada (acao salva ou ainda em edicao)."""
        acao = c.get("acao") or self.acoes.obter(c.get("id"))
        if acao is None:
            raise ErroEstudio("Ação não encontrada.", 404)
        return self.executor_acoes.previa(acao)

    def _acao_de_mesa(self, ident, verbo, c, autor, origem="operador_ponte", via=None):
        acao = self.acoes.obter(ident)
        if acao is None and verbo != "desfazer":
            raise ErroEstudio("Ação não encontrada: {}.".format(ident), 404)
        if verbo == "executar":
            if acao["confirmar"] and c.get("confirmado") is not True:
                raise ErroEstudio("Esta ação pede confirmação (confirmado: true).", 400)
            return self.executor_acoes.executar(acao, autor, c.get("idempotency_key"), c.get("motivo") or "",
                                                origem=origem, via=via)
        if verbo == "desfazer":
            exec_id = c.get("execucao_id") or ((self.executor_acoes.ultimas().get(ident) or {}).get("execucao_id"))
            return self.executor_acoes.desfazer(exec_id, autor, origem=origem, via=via)
        return self.simular_acao(acao, autor)

    def executar_acao_remota(self, ident, autor, idempotency_key, via):
        """Para o controle de longe (remoto.py): mesma execucao, com `via` no RT01."""
        r, codigo = self.acao("acoes/{}/executar".format(ident),
                              {"idempotency_key": idempotency_key, "confirmado": True, "motivo": "pedido " + via},
                              autor)
        return r, codigo

    # controle de longe (remoto.py; CONTRATOS.md secao 10)
    def remoto_tela(self):
        return dict(self.remoto.tela(), ativo=bool(self.flags.get("controle_longe")))

    def remoto_web(self):
        return self.remoto.resumo_para_web(self)

    def _a_remoto_codigo(self, c, autor):
        return self.remoto.gerar_codigo(c.get("nome"), c.get("perfil") or "operador", autor)

    def _a_remoto_esquecer(self, c, autor):
        return self.remoto.esquecer(str(c.get("id") or ""), autor)

    def _a_remoto_intervencao(self, c, autor):
        return self.remoto.liberar_intervencao(c.get("minutos"), autor)

    def _a_remoto_pedido(self, c, autor):
        """Pedido da web trazido pela principal. O autor e o aparelho pareado
        (o token), nunca quem repassou."""
        r = self.remoto.pedido(self, c)
        return dict(r, ok=True, resultado_ok=r.get("ok"))

    def simular_acao(self, acao, autor):
        """Roda a acao numa areia (X32 simulada propria + copia do mix). Nada real muda."""
        regras = list(self.guarda._regras) if self.guarda is not None else ALLOWLIST_SIMULACAO
        areia = AreiaX32(self.registro, allowlist=regras)
        try:
            mix = mod_mixer.Mixer(taxa=self.taxa, canais=self.canais, mapa=self._mapa_mixer(), bloco=self.bloco)
            try:
                mix.aplicar_estado(self.mixer.estado(), ator="areia", motivo="cópia para simular")
            except Exception:
                pass

            class _Areia:
                guarda = areia.guarda
                x32 = areia.obs
                registro = None
                presets = self.presets
                mixer = mix

            exe = acoes_execucao.Executor(_Areia(), dormir=lambda s: None)
            r = exe.executar(acao, autor, uuid.uuid4().hex, motivo="simulação")
            desfeito = exe.desfazer(r["execucao_id"], autor) if r.get("desfazer") else None
        finally:
            areia.fechar()
        self.registro.emitir("comando.acao.simulated", resource="acao/" + acao["id"], origin="simulacao",
                             actor_id=str(autor)[:60], quality="simulated",
                             payload={"nome": acao["nome"], "status": r["status"],
                                      "passos": [{k: p.get(k) for k in ("passo", "status", "motivo")}
                                                 for p in r["passos"]]})
        return {"ok": True, "simulado": True, "status": r["status"], "erro": r.get("erro"), "passos": r["passos"],
                "desfazer": desfeito, "nota": "Simulação numa mesa de mentira: nada foi enviado à mesa do estúdio."}

    # mix digital
    def _a_mix_ajuste(self, c, autor):
        alvo, param, valor = c.get("alvo"), str(c.get("parametro") or ""), c.get("valor")
        param = _param_mixer(param)
        if param == "fader_db" and valor is None:
            valor = float("-inf")
        if param == "gate_range" and isinstance(valor, (int, float)):
            valor = -abs(float(valor))
        r = self.mixer.ajustar(alvo, param, valor, ator=autor, motivo=c.get("motivo") or "painel /som",
                               expected_revision=c.get("expected_revision"))
        return {"ok": True, "antes": _db(r["antes"]) if isinstance(r["antes"], float) else r["antes"],
                "depois": _db(r["depois"]) if isinstance(r["depois"], float) else r["depois"], "revisao": r["revisao"],
                "nota": "Só o mix digital mudou. Nenhum comando foi para a X32."}

    def _a_mix_desfazer(self, c, autor):
        self.mixer.desfazer(ator=autor)
        return {"nota": "Último ajuste digital desfeito."}

    def _a_presets(self, c, autor):
        nome = str(c.get("nome") or "").strip()
        r = self.presets.salvar(nome, self.mixer.estado(), contexto=c.get("contexto") or (self.ctx.atual() if self.ctx else None), autor=autor)
        self.registro.emitir("mixer.preset.saved", resource="digital/presets/" + nome, origin="operador_ponte",
                             actor_id=str(autor)[:60], quality="commanded", payload={"versao": r.get("versao") if isinstance(r, dict) else r})
        return {"nota": "Preset digital salvo.", "resultado": r}

    def _a_presets_restaurar(self, c, autor):
        estado = self.presets.restaurar(c.get("nome"), c.get("versao"))
        self.mixer.aplicar_estado(estado, ator=autor, motivo="restaurar preset {}".format(c.get("nome")))
        self.registro.emitir("mixer.preset.restored", resource="digital/presets/" + str(c.get("nome")), origin="operador_ponte",
                             actor_id=str(autor)[:60], quality="commanded", payload={"versao": c.get("versao")})
        return {"nota": "Preset digital aplicado. Nenhuma cena da X32 foi tocada."}

    def _a_presets_comparar(self, c, autor):
        a = c.get("a")
        if c.get("versao") is not None:
            a = (a, int(c["versao"]))
        b = c.get("b") or self.mixer.estado()
        return {"diferencas": self.presets.comparar(a, b)}

    # X32
    def _a_x32_comando(self, c, autor):
        if self.guarda is None:
            raise ErroEstudio("Leitura/escrita da X32 desligada neste modo.", 409)
        caminho = mod_catalogo.normalizar(str(c.get("caminho") or ""))
        valor = c.get("valor")
        if valor in ("ON", "OFF"):
            valor = 1 if valor == "ON" else 0
        elif caminho.endswith("fader") and c.get("unidade") == "db" and isinstance(valor, (int, float)):
            valor = mod_catalogo.db_para_fader(float(valor))
        r = self.guarda.comandar(caminho, valor, str(autor)[:60], c.get("motivo") or "painel /som",
                                 c.get("idempotency_key") or uuid.uuid4().hex, expected_revision=c.get("expected_revision"),
                                 humano=True)
        ok = r.get("status") in ("confirmado", "duplicado")
        return {"ok": ok, "status": r.get("status"), "erro": None if ok else r.get("motivo"), "correlation_id": r.get("correlation_id"),
                "valor_lido": r.get("valor_lido")}

    def _a_x32_conectar(self, c, autor):
        if self.x32 is None:
            raise ErroEstudio("Leitura da X32 desligada (flag x32_leitura).", 409)
        self.x32.reconciliar()
        snap = self.registro.salvar_snapshot(self.x32.device_id if hasattr(self.x32, "device_id") else "x32-local",
                                             self.x32.snapshot_atual(), revision=self.x32.revisao, motivo="pedido do operador")
        return {"nota": "Releitura pedida e snapshot salvo.", "snapshot": snap}

    # calibracao
    def _a_calibracao_canal(self, c, autor):
        self.calibracao.alterar_canal(int(c.get("canal")), c.get("campos") or {}, autor)
        campos = c.get("campos") or {}
        n = int(c.get("canal"))
        if "nome" in campos:
            self.mixer.ajustar("canal:{}".format(n), "nome", campos["nome"], ator=autor, motivo="calibração")
        if "categoria" in campos:
            cat = CAT_MIXER.get(campos["categoria"], campos["categoria"])
            self.mixer.ajustar("canal:{}".format(n), "categoria", cat if cat in mod_mixer.CATEGORIAS else "outro", ator=autor, motivo="calibração")
        if "no_master" in campos:
            self.mixer.ajustar("canal:{}".format(n), "incluir_no_master", bool(campos["no_master"]), ator=autor, motivo="calibração")
        return {"nota": "Canal atualizado no rascunho da calibração."}

    def _a_calibracao_salvar(self, c, autor):
        r = self.calibracao.salvar(c.get("nota") or "", autor)
        self.gravador.mapa_canais = self._mapa_gravacao() if hasattr(self.gravador, "mapa_canais") else None
        return {"versao": r["versao"], "nota": "Calibração salva na versão {}.".format(r["versao"])}

    # distribuicao
    def _a_distribuicao(self, c, autor):
        if self.modo == "simulacao":
            raise ErroEstudio("Na simulação nada sai para a rede.", 409)
        if c.get("estado") == "parado" and self.srt is not None:
            self.srt.parar()
            self.srt = None
        elif c.get("estado") == "conectando" and self.srt is None:
            if not self.flags["srt"]:
                raise ErroEstudio("Envio SRT desligado (flag srt, gate G2).", 409)
            self._remontar()
        return {}

    def _a_distribuicao_fallback(self, c, autor):
        fonte = c.get("fonte")
        if fonte not in ("mix_digital", "par_31_32", "manual", None):
            raise ErroEstudio("fonte desconhecida")
        self._persistido["fallback"] = None if fonte == "mix_digital" else fonte
        self._gravar_estado()
        self.registro.emitir("distribuicao.source.changed", resource="distribuicao/srt", new=fonte, origin="operador_ponte",
                             actor_id=str(autor)[:60], quality="commanded", payload={"roteamento_x32_alterado": False})
        return {"nota": "Fonte da transmissão: {}. O roteamento da mesa não foi alterado.".format(fonte)}

    # gravacao
    def _a_gravacoes_iniciar(self, c, autor):
        if self.modo != "simulacao" and not self.flags["gravacao"]:
            raise ErroEstudio("Gravação desligada (flag gravacao, gate G5).", 409)
        if self.captura is None:
            raise ErroEstudio("Sem captura de áudio ligada.", 409)
        cons = dict(c.get("consentimento") or {})
        cons.setdefault("validade", tempo.iso_utc(time.time() + 6 * 3600))
        self.gravador.iniciar(cons, canais=c.get("canais"), incluir_master=True, nome=c.get("nome"))
        return {"nota": "Gravando, com consentimento registrado."}

    def _a_gravacoes_pausar(self, c, autor):
        self.gravador.pausar(autor=autor, motivo=c.get("motivo"))
        return {}

    def _a_gravacoes_retomar(self, c, autor):
        self.gravador.retomar(autor=autor)
        return {}

    def _a_gravacoes_parar(self, c, autor):
        m = self.gravador.parar()
        return {"nota": "Gravação encerrada e manifesto gerado.", "manifesto": (m or {}).get("id") if isinstance(m, dict) else None}

    def _a_gravacoes_pin(self, c, autor):
        if c.get("pin", True):
            self.retencao_gravacoes.pinar(c.get("id"), autor, c.get("motivo") or "fixada pelo operador")
        else:
            self.retencao_gravacoes.despinar(c.get("id"), autor, c.get("motivo") or "solta pelo operador")
        return {}

    def _a_gravacoes_apagar(self, c, autor):
        self.retencao_gravacoes.apagar(c.get("id"), autor, c.get("motivo") or "")
        return {}

    # replay
    def _a_replay_abrir(self, c, autor):
        gid = str(c.get("id") or "")
        if not gravacao.ID_VALIDO.match(gid):
            raise ErroEstudio("Gravação inválida.", 400)
        caminho = os.path.join(self.pasta, "gravacoes", gid, "manifesto.json")
        if not os.path.exists(caminho):
            raise ErroEstudio("Gravação não encontrada.", 404)
        rep = gravacao.Reprodutor(caminho)
        rel = gravacao.RelogioVirtual(rep)
        self._fechar_replay()
        self._replay = {"id": gid, "rep": rep, "relogio": rel, "mixer": None, "medidores": None, "parar": threading.Event()}
        threading.Thread(target=self._laco_replay, args=(self._replay,), name="som-replay", daemon=True).start()
        self.registro.emitir("replay.opened", resource="replay/" + gid, origin="operador_ponte", actor_id=str(autor)[:60],
                             quality="observed", payload={"hardware": "nenhum: replay não escreve em equipamento"})
        return {"nota": "Replay aberto num mix separado. Nada vai à mesa, à luz ou ao OBS."}

    def _laco_replay(self, r):
        while not r["parar"].is_set():
            for blk in r["relogio"].blocos(self.bloco):
                if r["parar"].is_set():
                    return
                self._replay_bloco(r, blk.dados)
            time.sleep(0.1)

    def _replay_bloco(self, r, dados):
        """Mix e medidores do replay: mixer proprio, nada vai a hardware."""
        if dados is None or len(dados) == 0:
            return
        if r["mixer"] is None or r["mixer"].canais != dados.shape[1]:
            r["mixer"] = mod_mixer.Mixer(taxa=self.taxa, canais=dados.shape[1],
                                         mapa=self._mapa_mixer() if dados.shape[1] == self.canais else None)
        if True:
            try:
                _, med = r["mixer"].processar(dados)
                r["medidores"] = {"t": int(time.time() * 1000),
                                  "pre": [[_db(a), _db(b)] for a, b in zip(med["pre"]["rms_db"], med["pre"]["pico_db"])],
                                  "pos": [[_db(a), _db(b)] for a, b in zip(med["pos"]["rms_db"], med["pos"]["pico_db"])],
                                  "master": [_db(med["master"]["rms_db"]), _db(med["master"]["pico_db"]), 0],
                                  "ativo": [], "clip": [], "replay": True}
            except Exception:
                pass

    def _fechar_replay(self):
        if self._replay is not None:
            self._replay["parar"].set()
            try:
                self._replay["relogio"].encerrar()
            except Exception:
                pass
            self._replay = None

    def _a_replay_transporte(self, c, autor):
        r = self._replay
        if r is None:
            raise ErroEstudio("Nenhum replay aberto.", 409)
        if "posicao_s" in c:
            r["relogio"].seek(int(float(c["posicao_s"]) * self.taxa))
        if "tocando" in c:
            (r["relogio"].play if c["tocando"] else r["relogio"].pause)()
        return {}

    def _a_replay_fechar(self, c, autor):
        self._fechar_replay()
        return {}

    # automacoes
    def _a_automacoes(self, c, autor):
        regra = {k: v for k, v in c.items() if k in automacao.CAMPOS_REGRA and k != "homologado"}
        if not regra.get("id"):
            return {"regra": self.motor.duplicar(c.get("origem_template") or c.get("duplicar") or "video-holyrics", autor)["id"]} \
                if (c.get("duplicar") or c.get("origem_template")) else {"regra": self.motor.salvar_regra(regra, autor)["id"]}
        return {"regra": self.motor.salvar_regra(regra, autor)["id"]}

    def _a_automacoes_homologar(self, c, autor):
        if not str(c.get("tecnico") or "").strip() or not str(c.get("evidencia") or "").strip():
            raise ErroEstudio("Homologar uma regra precisa do técnico presente e da evidência.")
        self.motor.homologar(c.get("id"), bool(c.get("homologado", True)), autor,
                             {"tecnico": str(c["tecnico"])[:80], "evidencia": str(c["evidencia"])[:500]})
        return {"nota": "Regra marcada como homologada para ao vivo."}

    def _a_automacoes_duplicar(self, c, autor):
        return {"regra": self.motor.duplicar(c.get("id"), autor)["id"]}

    def _a_automacoes_ativar(self, c, autor):
        if not self.flags["automacoes"] and self.modo != "simulacao":
            raise ErroEstudio("Automações desligadas (flag automacoes, gate G3).", 409)
        self.motor.ativar(c.get("id"), autor)
        return {}

    def _a_automacoes_suspender(self, c, autor):
        self.motor.suspender(c.get("id") or "*", autor, c.get("motivo") or "operador")
        return {"nota": "Automação suspensa." if c.get("id") != "*" else "Todas as automações pausadas. Você está no controle."}

    def _a_automacoes_simular(self, c, autor):
        """Roda a regra numa areia com X32 simulada propria. Nada real."""
        rid = c.get("id")
        cenario = c.get("cenario") or "normal"
        areia = AreiaX32(self.registro)
        try:
            eventos_sim = cenario_de_video(cenario)
            res = self.motor.simular(rid, eventos_sim, areia.executores(cenario), areia, modo="ensaio")
        finally:
            areia.fechar()
        passos = res[0]["passos"] if res else ["a regra não disparou (confira o gatilho)"]
        return {"passos": passos, "execucoes": res, "nota": "Simulação: nenhum comando real."}

    def _a_simulacao_video(self, c, autor):
        if self.modo != "simulacao" or self.player is None:
            raise ErroEstudio("Só na simulação.", 409)
        acao = c.get("acao") or "tocar"
        if acao == "tocar":
            self.player.tocar(c.get("nome") or "video-de-teste.mp4", int(c.get("duracao_ms") or 15000))
        elif acao == "terminar":
            self.player.terminar()
        elif acao == "pausar":
            self.player.pausar()
        return {"nota": "Player simulado: {}".format(acao)}

    def _a_simulacao_superficie(self, c, autor):
        if self.modo != "simulacao" or self.simulador_x32 is None:
            raise ErroEstudio("Só na simulação.", 409)
        self.simulador_x32.mexer_na_superficie(str(c.get("caminho")), c.get("valor"))
        return {"nota": "Mudança feita na mesa simulada (como se fosse na superfície)."}

    # luz
    def _a_luz_animacao(self, c, autor):
        if c.get("ativo") and not self.flags["luz_musical"] and not self.conf.get("forcar_simulacao"):
            raise ErroEstudio("Luz musical desligada (flag luz_musical, gate G4).", 409)
        self.luz.configurar(c, ator=autor)
        return {}

    # assistente
    def _a_ia_modo(self, c, autor):
        self.assistente.definir_modo(c.get("modo"), autor)
        return {}

    def _a_ia_aprovar(self, c, autor):
        self.assistente.aprovar(c.get("id"), autor)
        return {"nota": "Aplicado no mix digital."}

    def _a_ia_rejeitar(self, c, autor):
        self.assistente.rejeitar(c.get("id"), autor, c.get("motivo") or "")
        return {}

    def _a_ia_desfazer(self, c, autor):
        self.assistente.desfazer(c.get("id"), autor)
        return {}

    def _a_ia_feedback(self, c, autor):
        self.assistente.feedback(c.get("id"), c.get("nota"), autor, c.get("comentario") or "")
        return {"nota": "Registrado."}

    def _a_aprendizado_avaliar(self, c, autor):
        return {"ab": self.aprendizado.avaliar(c.get("id"), self._medidas_para_ab())}

    def _a_aprendizado_promover(self, c, autor):
        return {"perfil": self.aprendizado.promover(c.get("id"), c.get("revisor"), c.get("perfil") or "Perfil")}

    def _medidas_para_ab(self):
        """Janelas de 1 s persistidas -> medidas por sessao para o A/B."""
        saida = {}
        mapa = self.calibracao.mapa()
        for m in self.registro.consultar(medicoes=True, limite=50000):
            sess = m.get("session_id")
            pos = (m.get("payload") or {}).get("pos_rms_db") or []
            ctx = m.get("context") or {}
            parte = str(ctx.get("parte") or "").lower()
            trecho = "refrão" if "refr" in parte else "verso" if "verso" in parte else (ctx.get("momento") or "geral")
            for i, v in enumerate(pos):
                if v is None or v < -70:
                    continue
                saida.setdefault(sess, []).append({"alvo": "canal:{}".format(i + 1), "trecho": trecho, "nivel_db": v,
                                                   "referencia_db": mapa[i]["calibracao"]["referencia_db"]})
        return saida

    # historico / governanca
    def _a_historico_exportar(self, c, autor):
        texto, n = self.exportar(c.get("formato") or "ndjson", c, autor)
        return {"eventos": n, "nota": "Use o botão de exportar para baixar o arquivo."}

    def _a_historico_preservar(self, c, autor):
        self.registro.preservar_sessao(c.get("session_id"), bool(c.get("preservar", True)))
        return {}

    def _a_historico_apagar(self, c, autor):
        return {"apagados": self.registro.apagar_sessao(c.get("session_id"), autor, c.get("motivo"))}

    def _a_historico_sessao(self, c, autor):
        s = self.registro.iniciar_sessao(c.get("tipo") or "ensaio", c.get("nome"))
        return {"sessao": s}

    def _a_modo(self, c, autor):
        novo = c.get("modo")
        if novo not in ("simulacao", "ensaio", "ao_vivo"):
            raise ErroEstudio("modo inválido")
        if self.conf.get("forcar_simulacao") and novo != "simulacao":
            raise ErroEstudio("Esta Ponte está em treino/simulação: o estúdio não sai da simulação.", 409)
        if novo == "ao_vivo" and not self._gate_ok("G7"):
            raise ErroEstudio("AO VIVO só com o gate G7 homologado (técnico presente, evidência registrada).", 409)
        antes = self.modo
        self.modo = novo
        self._gravar_estado()
        self.registro.emitir("sistema.mode.changed", resource="som/modo", old=antes, new=novo, origin="operador_ponte",
                             actor_id=str(autor)[:60], quality="commanded")
        self._remontar()
        return {"nota": "Modo {}.".format(novo)}

    def _a_config_flag(self, c, autor):
        flag = c.get("flag")
        if flag not in FLAGS:
            raise ErroEstudio("flag desconhecida")
        valor = bool(c.get("valor"))
        if valor and flag == "ia_autonomo" and not self._gate_ok("G6"):
            raise ErroEstudio("Autonomia do assistente só com o gate G6 homologado e autorização separada.", 409)
        if valor and self.modo == "ao_vivo" and not self._gate_ok(GATE_DA_FLAG[flag]):
            raise ErroEstudio("Ao vivo, {} exige o gate {} homologado.".format(flag, GATE_DA_FLAG[flag]), 409)
        antes = self.flags[flag]
        self.flags[flag] = valor
        self._gravar_estado()
        self.registro.emitir("sistema.flag.changed", resource="som/flags/" + flag, old=antes, new=valor,
                             origin="operador_ponte", actor_id=str(autor)[:60], quality="commanded",
                             payload={"gate": GATE_DA_FLAG[flag]})
        if flag in ("captura", "x32_leitura", "srt") and self.modo != "simulacao":
            self._remontar()
        return {"nota": "{} {}.".format(flag, "ligada" if valor else "desligada")}

    def _a_homologacao(self, c, autor):
        gate = c.get("gate")
        if gate not in GATES:
            raise ErroEstudio("gate desconhecido")
        if not str(c.get("tecnico") or "").strip() or not str(c.get("evidencia") or "").strip():
            raise ErroEstudio("Registro de gate precisa do técnico presente e da evidência.")
        decisao = c.get("estado")
        if decisao not in ("homologado", "reprovado", "pendente"):
            raise ErroEstudio("estado: homologado, reprovado ou pendente")
        reg = {"estado": decisao, "data": tempo.iso_utc(time.time()), "tecnico": str(c["tecnico"])[:80],
               "evidencia": str(c["evidencia"])[:1000], "pendencias": str(c.get("pendencias") or "")[:1000],
               "versao": c.get("versao"), "registrado_por": str(autor)[:60]}
        self._persistido.setdefault("homologacao", {})[gate] = reg
        self._gravar_estado()
        self.registro.emitir("sistema.gate.recorded", resource="som/gates/" + gate, new=decisao, origin="operador_ponte",
                             actor_id=str(autor)[:60], quality="commanded", payload=reg)
        return {"nota": "Gate {} registrado como {}.".format(gate, decisao)}


def _aceita(funcao, parametro):
    try:
        import inspect
        return parametro in inspect.signature(funcao).parameters
    except (TypeError, ValueError):
        return False


def _descrever_acao(a):
    t = a.get("tipo")
    if t == "x32_aux_estereo":
        return "{} e {}: fade até {} dB em {} s{}".format(a["canais"][0], a["canais"][1], a.get("nivel_db", -10),
                                                         a.get("fade_s", 1.5), ", desmutar e conferir por leitura" if a.get("desmutar", True) else "")
    if t == "preset_digital":
        return "preset digital \"{}\"".format(a.get("nome"))
    if t == "luz_modo":
        return "luz musical: {}".format(a.get("modo") or a.get("animacao"))
    if t == "alerta":
        return "alerta: {}".format(a.get("texto", ""))[:90]
    if t == "gravacao":
        return "gravação: {}".format(a.get("acao"))
    return t


def _param_mixer(p):
    """Parametro da tela (dsp.eq.2.ganho) -> parametro do mixer (eq3_ganho)."""
    mapa = {"dsp.bypass": "bypass_dsp", "dsp.hpf.on": "hpf_on", "dsp.hpf.freq": "hpf_freq"}
    if p in mapa:
        return mapa[p]
    partes = p.split(".")
    if len(partes) == 4 and partes[:2] == ["dsp", "eq"]:
        i = int(partes[2]) + 1
        campo = {"ganho": "ganho", "freq": "freq", "q": "q", "on": "bypass", "tipo": "tipo"}[partes[3]]
        return "eq{}_{}".format(i, campo)
    if len(partes) == 3 and partes[0] == "dsp" and partes[1] in ("gate", "comp"):
        campo = partes[2]
        campo = {"ataque": "ataque_ms", "release": "release_ms", "hold": "hold_ms"}.get(campo, campo)
        return "{}_{}".format(partes[1], campo)
    return p


# -- executor real do Aux estereo -----------------------------------------------------------
class ExecutorAuxX32:
    """Snapshot, lease, fade em passos, desmute conferido; no fim, restauracao
    condicional pela propria guarda (so o que ainda for da Ponte)."""

    def __init__(self, estudio, dormir=time.sleep):
        self.e = estudio
        self._dormir = dormir

    def recursos(self, acao):
        return ["x32/" + c for c in acao["canais"]]

    def iniciar(self, acao, ctx):
        guarda, obs = self.e.guarda, self.e.x32
        if guarda is None or obs is None:
            return False, None, ["X32 indisponível: nada foi feito"]
        dono = ctx["execucao"]
        faders = [c + "/mix/fader" for c in acao["canais"]]
        ons = [c + "/mix/on" for c in acao["canais"]]
        try:
            lease = guarda.adquirir_lease(faders + ons, dono, ttl_s=(ctx.get("timeout_s") or 600) + 60)
        except mod_escrita.ErroEscrita as erro:
            return False, None, ["sem controle do Aux: {}".format(erro)]
        passos = ["snapshot e lease de {}".format(", ".join(acao["canais"]))]
        estado = {"lease": lease}
        if ctx.get("parcial"):
            ctx["parcial"](estado)
        cancelado = ctx.get("cancelado")
        alvo = mod_catalogo.db_para_fader(float(acao.get("nivel_db", -10)))
        atual = [obs.valor(f)[0] for f in faders]
        atual = [v if isinstance(v, (int, float)) else alvo for v in atual]
        regra = guarda.regra_para(faders[0]) or {}
        passo_max = float(regra.get("passo_max") or 0.1)
        n = max(1, int(math.ceil(max(abs(alvo - a) for a in atual) / passo_max)))
        espera = float(acao.get("fade_s", 1.5)) / n
        for i in range(1, n + 1):
            if cancelado is not None and cancelado.is_set():
                passos.append("fade interrompido (pausa/intervenção)")
                return False, estado, passos
            v0 = atual[0] + (alvo - atual[0]) * i / n
            v1 = atual[1] + (alvo - atual[1]) * i / n
            r = guarda.comandar_par([(faders[0], v0), (faders[1], v1)], dono, "automação: fade do Aux",
                                    "{}-fade-{}".format(dono, i))
            if r.get("status") != "confirmado":
                passos.append("fade parou: {} ({})".format(r.get("status"), r.get("motivo") or ""))
                return False, estado, passos
            self._dormir(espera)
        passos.append("fade até {} dB confirmado".format(acao.get("nivel_db", -10)))
        if cancelado is not None and cancelado.is_set():
            passos.append("interrompido antes de desmutar")
            return False, estado, passos
        if acao.get("desmutar", True):
            r = guarda.comandar_par([(ons[0], 1), (ons[1], 1)], dono, "automação: desmutar Aux", "{}-on".format(dono))
            if r.get("status") != "confirmado":
                passos.append("desmute {}: {}".format(r.get("status"), r.get("motivo") or ""))
                return False, estado, passos
            passos.append("desmutado e confirmado por leitura")
        return True, estado, passos

    def revogado(self, estado):
        guarda = self.e.guarda
        l = guarda.lease(estado["lease"]) if guarda is not None else None
        return bool(l and l.get("revogado"))

    def finalizar(self, acao, estado, motivo, restaurar):
        guarda = self.e.guarda
        if guarda is None:
            return ["X32 indisponível: nada restaurado (sem escrita às cegas)"]
        try:
            r = guarda.liberar_lease(estado["lease"], restaurar=restaurar)
        except mod_escrita.ErroEscrita as erro:
            return ["lease: {}".format(erro)]
        passos = []
        for c, item in r.get("itens", {}).items():
            st = item.get("status")
            passos.append({"restaurado": "restaurado {}", "pulado": "restauração pulada {}: " + str(item.get("motivo")),
                           "sem_mudanca": "{} já estava como antes", "mantido": "{} mantido"}.get(st, st + " {}").format(c))
        return passos


# -- areia de simulacao das automacoes -----------------------------------------------------------
class AreiaX32:
    """X32 simulada + observador + guarda proprios, num registro de mentira,
    para simular uma regra sem tocar em nada real (nem na X32 da simulacao
    principal)."""

    def __init__(self, registro_real, allowlist=None):
        self.registro = _RegistroMudo()
        self.relogio = tempo.Relogio()
        self.catalogo = mod_catalogo.Catalogo()
        self.sim = mod_simulador.SimuladorX32(porta=0)
        self.sim.comecar()
        self.obs = mod_observador.ObservadorX32("127.0.0.1", self.sim.porta, self.registro, self.catalogo, self.relogio,
                                                stale_s=10.0, taxa_polling=3000, device_id="x32-areia")
        self.obs.comecar()
        regras = [dict(r, modos=["ensaio"]) for r in (allowlist or ALLOWLIST_SIMULACAO)]
        self.guarda = mod_escrita.GuardaDeEscrita(self.obs, self.catalogo, self.registro, allowlist=regras,
                                                  modo=lambda: "ensaio", relogio=self.relogio, device_id="x32-areia")
        self.x32 = self.obs
        try:
            self.obs.aguardar_baseline(timeout=30.0, minimo=1)
        except Exception:
            pass

    def executores(self, cenario):
        areia = self

        class _Estudio:
            guarda = areia.guarda
            x32 = areia.obs

        exe = ExecutorAuxX32(_Estudio(), dormir=lambda s: None)
        if cenario == "manual":
            original = exe.iniciar

            def iniciar(acao, ctx):
                ok, estado, passos = original(acao, ctx)
                areia.sim.mexer_na_superficie("auxin/02/mix/fader", 0.3)
                time.sleep(0.4)
                passos.append("ALTERAÇÃO MANUAL no Aux 2 durante o vídeo (simulada)")
                return ok, estado, passos
            exe.iniciar = iniciar
        if cenario == "rede":
            original2 = exe.iniciar

            def iniciar2(acao, ctx):
                areia.sim.mudo = True
                areia.obs.stale_s = 2.0          # perda de rede: leitura vence logo
                time.sleep(3.5)
                return original2(acao, ctx)
            exe.iniciar = iniciar2
        return {"x32_aux_estereo": exe, "alerta": automacao.ExecutorAlerta(lambda n, t: None)}

    # contexto para o motor de areia
    def sessao_ativa(self):
        return True

    def x32_fresca(self):
        return not self.obs.stale

    def permitido(self, caminho):
        return self.guarda.regra_para(caminho) is not None

    def fechar(self):
        for p in (self.obs, self.sim):
            try:
                p.parar()
            except Exception:
                pass


class _RegistroMudo:
    def __init__(self):
        self.eventos = []

    def emitir(self, tipo, **campos):
        self.eventos.append(dict(campos, type=tipo))
        return self.eventos[-1]

    def registrar_gap(self, motivo, **campos):
        return self.emitir("telemetry.gap", payload={"motivo": motivo})

    def salvar_snapshot(self, *a, **k):
        return {"snapshot_id": "areia"}

    def ouvir(self, f):
        pass


def cenario_de_video(cenario):
    play = {"type": "projecao.media.play", "payload": {"confirmado": True, "arquivo": "video-simulado.mp4"}}
    fim = {"type": "projecao.media.end", "payload": {"confirmado": True}}
    if cenario == "timeout":
        return [(0, play), (1, None), (1000, None)]
    if cenario == "manual":
        return [(0, play), (1, None), (2, None), (20, fim)]
    return [(0, play), (1, None), (20, fim)]
