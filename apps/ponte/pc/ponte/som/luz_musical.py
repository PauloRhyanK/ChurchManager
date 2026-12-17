"""Luz musical (L01, L02, L03).

O estudio de som NAO escreve DMX. Ele calcula, a partir dos eventos musicais
(onset/batida do canal fonte, energia, BPM/click e confianca, parte da musica,
momento do culto), um FATOR de brilho por par de cabecas (1+6, 2+3, 4+5) e
entrega ao motor de luz que ja existe (ponte/movimento.py, Movimento.
definir_musical). Quem compoe o quadro e manda para a interface continua
sendo o compositor da Ponte, com os limites dele: um escritor DMX so.

Seguranca, de proposito no codigo e nao no config:
  * o fator so ATENUA a cena (0..1): a musica nunca acende o que a cena
    deixou apagado nem passa do brilho da cena;
  * piso minimo (nunca apaga tudo) e no maximo 3 pulsos por segundo; sem
    estrobo nem flash rapido;
  * pan/tilt nao sao mexidos por esta camada (movimento continua sendo o dos
    modos ja calibrados);
  * confianca baixa, silencio, pregacao ou dado velho => fallback ambiente
    (fator fixo), nunca movimento indefinido;
  * o overlay vence em 0,5 s: se o estudio travar, a luz volta para a cena.
"""

import math
import threading
import time

PARES_PADRAO = {"1+6": [113, 193], "2+3": [129, 145], "4+5": [161, 177]}   # enderecos das cabecas (ponte/mapa_luz.py)
ANIMACOES = {
    "pulsacao-bumbo": {"nome": "Pulsação do bumbo", "fonte": "bumbo", "tipo": "pulso", "largura_s": 0.18},
    "acento-caixa": {"nome": "Acento da caixa", "fonte": "caixa", "tipo": "pulso", "largura_s": 0.14},
    "onda": {"nome": "Onda nos grupos", "fonte": "batida", "tipo": "onda"},
    "movimento-bpm": {"nome": "Respiração no BPM", "fonte": "batida", "tipo": "respirar"},
    "crescendo": {"nome": "Crescendo", "fonte": "energia", "tipo": "energia"},
    "cromatica": {"nome": "Transição de parte", "fonte": "parte", "tipo": "transicao"},
    "ambiente": {"nome": "Ambiente", "fonte": None, "tipo": "fixo"},
}
MODOS = ("manual", "reativo", "coreografado", "inteligente", "ambiente")
PISO = 0.35                 # nunca abaixo de 35% do brilho da cena
INTERVALO_MIN_PULSO = 0.34  # no maximo ~3 pulsos/s (limite usual de fotossensibilidade)
VALIDADE_OVERLAY = 0.5
CONFIANCA_MIN = 0.5
SILENCIO_S = 4.0


class ErroLuzMusical(ValueError):
    pass


def _lista(bases):
    """Um endereco ou varios (o config aceita os dois)."""
    return list(bases) if isinstance(bases, (list, tuple)) else [] if bases is None else [bases]


def validar_config(bruto, atual=None):
    cfg = dict(atual or {})
    for k, v in (bruto or {}).items():
        if k == "animacao":
            if v not in ANIMACOES:
                raise ErroLuzMusical("animação desconhecida")
            cfg[k] = v
        elif k == "modo":
            if v not in MODOS:
                raise ErroLuzMusical("modo desconhecido")
            cfg[k] = v
        elif k == "grupos":
            if not isinstance(v, list) or any(g not in PARES_PADRAO for g in v):
                raise ErroLuzMusical("grupos: use 1+6, 2+3 e 4+5")
            cfg[k] = list(dict.fromkeys(v))
        elif k in ("intensidade", "velocidade", "sensibilidade"):
            x = float(v)
            if not 0 <= x <= 1:
                raise ErroLuzMusical("{} entre 0 e 1".format(k))
            cfg[k] = x
        elif k == "paleta":
            cfg[k] = str(v)[:20]
        elif k == "ativo":
            cfg[k] = bool(v)
        elif k == "estrobo":
            if v:
                raise ErroLuzMusical("estrobo não é permitido na luz musical")
        elif k in ("idempotency_key", "motivo", "expected_revision"):
            continue
        else:
            raise ErroLuzMusical("campo desconhecido: {}".format(k))
    return cfg


class MotorLuzMusical:
    """Recebe eventos musicais (thread do estudio) e responde overlay() para
    o Movimento (thread da luz). Leve e sem I/O."""

    def __init__(self, registro=None, pares=None, agora=time.monotonic):
        self._agora = agora
        self._registro = registro
        self.pares = dict(pares or PARES_PADRAO)
        self._tranca = threading.Lock()
        self.cfg = {"animacao": "pulsacao-bumbo", "modo": "reativo", "grupos": ["1+6", "4+5"], "intensidade": 0.6,
                    "velocidade": 0.5, "sensibilidade": 0.55, "paleta": "quente", "ativo": False, "fallback": "ambiente"}
        self._ultimo_pulso = -10.0
        self._pulso = {"t": -10.0, "forca": 0.0}
        self._energia = 0.0
        self._bpm = None
        self._confianca = 0.0
        self._click = False
        self._ultima_atividade = -10.0
        self._ultimo_dado = -10.0
        self._momento = None
        self._parte = None
        self._troca_parte = -10.0
        self._degradado = None
        self._ultimo_log = 0.0
        self._fatores_log = []

    # -- configuracao -----------------------------------------------------------
    def configurar(self, bruto, ator="operador"):
        with self._tranca:
            antes = dict(self.cfg)
            self.cfg = validar_config(bruto, self.cfg)
            depois = dict(self.cfg)
        if self._registro is not None:
            self._registro.emitir("luz.animation.configured", resource="luz/musical", old=antes, new=depois,
                                  origin="operador_ponte", actor_id=str(ator)[:60], quality="commanded")
            if antes.get("ativo") != depois.get("ativo"):
                self._registro.emitir("luz.animation.started" if depois["ativo"] else "luz.animation.stopped",
                                      resource="luz/musical/" + depois["animacao"], origin="operador_ponte",
                                      actor_id=str(ator)[:60], quality="commanded",
                                      payload={"grupos": depois["grupos"], "modo": depois["modo"]})
        return depois

    # -- entradas -----------------------------------------------------------------
    def alimentar(self, onset_bumbo=False, onset_caixa=False, energia=None, bpm=None, confianca=None,
                  click=None, atividade=None, momento=None, parte=None, forca=1.0):
        agora = self._agora()
        with self._tranca:
            self._ultimo_dado = agora
            fonte = ANIMACOES[self.cfg["animacao"]]["fonte"]
            disparo = (fonte == "bumbo" and onset_bumbo) or (fonte == "caixa" and onset_caixa) or \
                      (fonte == "batida" and (onset_bumbo or onset_caixa))
            limiar = 1.0 - self.cfg["sensibilidade"]
            if disparo and forca >= limiar * 0.8 and agora - self._ultimo_pulso >= INTERVALO_MIN_PULSO:
                self._ultimo_pulso = agora
                self._pulso = {"t": agora, "forca": max(0.0, min(1.0, forca))}
            if energia is not None:
                self._energia = 0.8 * self._energia + 0.2 * max(0.0, min(1.0, energia))
            if bpm is not None:
                self._bpm = bpm
            if confianca is not None:
                self._confianca = confianca
            if click is not None:
                self._click = bool(click)
            if atividade:
                self._ultima_atividade = agora
            if momento is not None:
                self._momento = momento
            if parte is not None and parte != self._parte:
                self._parte = parte
                self._troca_parte = agora

    # -- saida ----------------------------------------------------------------------
    def _motivo_fallback(self, agora):
        if self.cfg["modo"] == "ambiente" or self.cfg["animacao"] == "ambiente":
            return "ambiente escolhido"
        if self._momento and "prega" in str(self._momento).lower():
            return "pregação: sem efeitos"
        if agora - self._ultimo_dado > 2.0:
            return "sem dados de áudio"
        if agora - self._ultima_atividade > SILENCIO_S:
            return "silêncio"
        if self.cfg["modo"] != "manual" and self._confianca < CONFIANCA_MIN and \
                ANIMACOES[self.cfg["animacao"]]["fonte"] in ("batida",):
            return "ritmo com confiança baixa"
        return None

    def fatores(self):
        """{par: fator 0..1} no instante, ja com piso e fallback."""
        agora = self._agora()
        with self._tranca:
            cfg = dict(self.cfg)
            motivo = self._motivo_fallback(agora)
            intensidade = cfg["intensidade"]
            if motivo:
                base = 1.0 - 0.3 * intensidade
                saida = {g: max(PISO, base) for g in cfg["grupos"]}
            else:
                tipo = ANIMACOES[cfg["animacao"]]["tipo"]
                saida = {}
                periodo = 60.0 / self._bpm if self._bpm else 0.5
                for i, g in enumerate(cfg["grupos"]):
                    if tipo == "pulso":
                        dt = agora - self._pulso["t"]
                        largura = ANIMACOES[cfg["animacao"]]["largura_s"] * (1.5 - cfg["velocidade"])
                        env = math.exp(-max(0.0, dt) / max(0.05, largura)) * self._pulso["forca"]
                    elif tipo == "onda":
                        atraso = i * periodo / max(1, len(cfg["grupos"]))
                        dt = agora - self._pulso["t"] - atraso
                        env = math.exp(-dt / 0.2) if dt >= 0 else 0.0
                    elif tipo == "respirar":
                        fase = ((agora % (periodo * 4)) / (periodo * 4)) if periodo else 0.0
                        env = (1 - math.cos(2 * math.pi * fase)) / 2
                    elif tipo == "energia":
                        env = self._energia
                    elif tipo == "transicao":
                        dt = agora - self._troca_parte
                        env = 1.0 - min(1.0, dt / 2.0) if dt < 2.0 else 0.0
                    else:
                        env = 0.0
                    baixo = 1.0 - intensidade
                    saida[g] = max(PISO, min(1.0, baixo + intensidade * env))
            self._degradado = motivo
        self._talvez_logar(saida, motivo)
        return saida

    def overlay(self):
        """O que o Movimento consome: {"bases": {base: fator}, "ate": t} ou None.
        So quando ligado; nunca acende canal (o Movimento so multiplica)."""
        with self._tranca:
            ligado = self.cfg["ativo"]
        if not ligado:
            return None
        fat = self.fatores()
        return {"bases": {b: f for g, f in fat.items() for b in _lista(self.pares.get(g))},
                "ate": self._agora() + VALIDADE_OVERLAY}

    def _talvez_logar(self, saida, motivo):
        """Uma linha por segundo com o que foi pedido ao motor (intencao), e o
        fallback na hora em que muda. Nunca diz que a luz FICOU assim."""
        agora = self._agora()
        self._fatores_log.append(saida)
        if self._registro is None or agora - self._ultimo_log < 1.0:
            return
        self._ultimo_log = agora
        amostras, self._fatores_log = self._fatores_log, []
        media = {}
        for s in amostras:
            for g, f in s.items():
                media.setdefault(g, []).append(f)
        try:
            self._registro.emitir("luz.overlay.window", resource="luz/musical", quality="derived", origin="sistema",
                                  payload={"fatores_medios": {g: round(sum(v) / len(v), 3) for g, v in media.items()},
                                           "fatores_min": {g: round(min(v), 3) for g, v in media.items()},
                                           "fallback": motivo, "bpm": self._bpm, "confianca": round(self._confianca, 2),
                                           "ativo": self.cfg["ativo"], "observacao": "intenção enviada ao motor; posição física não observada"})
        except Exception:
            pass

    def estado(self):
        agora = self._agora()
        with self._tranca:
            cfg = dict(self.cfg)
            return dict(cfg, confianca=round(self._confianca, 2), bpm=self._bpm, click=self._click,
                        energia=round(self._energia, 2), fallback_motivo=self._degradado,
                        ultimo_pulso_ms=int((agora - self._pulso["t"]) * 1000) if self._pulso["t"] > 0 else None,
                        estrobo=False, pares=self.pares)
