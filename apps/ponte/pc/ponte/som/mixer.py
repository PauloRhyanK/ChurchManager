"""Mixer digital da transmissao: 32 slots, grupos, master e presets (M01, M03).

Mixagem estereo INDEPENDENTE da mesa fisica: entra o multicanal capturado,
sai o estereo para o OBS. Namespace digital/: nunca gera OSC e nunca importa
nada de ponte.som.x32.

Cadeia por canal: saneamento -> medidor pre -> HPF/EQ -> gate -> compressor
-> (bypass A/B com rampa) -> medidor pos -> fader x grupo (VCA) x mute x pan
-> soma no master (se incluido) -> fader do master -> limitador (sempre).
Solo so alimenta o barramento de MONITOR (pre-fader, pos-DSP); o master
nunca muda por causa de solo.

Threads: ajustar()/aplicar_estado()/desfazer() montam os parametros novos
fora e trocam referencias de uma vez. processar() le a referencia uma vez
por bloco e nunca espera trava.
"""

import collections
import json
import math
import os
import re
import tempfile
import threading
import time
import unicodedata

import numpy as np

from ponte.som.dsp import (BancoBiquad, Compressor, ErroParametro, Gate, Limitador, Suavizador, PISO_DB,
                           TIPOS_BANDA, coeficientes_eq, db_para_lin, ganhos_pan, lin_para_db, sanear,
                           validar, validar_bool)

CATEGORIAS = ("bateria", "instrumento", "voz", "pregacao", "midia", "click", "md", "retorno", "main_dup",
              "ambiente", "outro")
FORA_DO_MASTER = frozenset(("click", "md", "retorno", "main_dup"))
GRUPOS_PADRAO = (("bateria", "Bateria"), ("instrumentos", "Instrumentos"), ("vozes", "Vozes"),
                 ("pregacao", "Pregação"), ("midia", "Mídia"))
GRUPO_DA_CATEGORIA = {"bateria": "bateria", "instrumento": "instrumentos", "voz": "vozes",
                      "pregacao": "pregacao", "midia": "midia"}
# no par estereo, tudo anda junto menos nome, pan e o proprio par
NAO_LIGADOS_NO_PAR = frozenset(("nome", "pan", "par"))
RAMPA_MS = 10.0
_ID_GRUPO = re.compile(r"^[a-z0-9_]{1,24}$")
CHAVES_ESTADO = ("versao", "namespace", "revisao", "taxa", "canais", "grupos", "master", "monitor")


class ErroConflito(Exception):
    """expected_revision nao bate com a revisao atual."""


def _slot_padrao(n):
    s = {"canal": n, "nome": "Canal {}".format(n), "categoria": "outro", "par": None, "fader_db": 0.0,
         "pan": 0.0, "mute": False, "solo": False, "grupo": None, "incluir_no_master": None,
         "bypass_dsp": False, "hpf_on": False, "hpf_freq": 80.0}
    bandas = (("prateleira_grave", 100.0, 0.707), ("sino", 400.0, 1.0), ("sino", 2500.0, 1.0),
              ("prateleira_aguda", 8000.0, 0.707))
    for i, (tipo, freq, q) in enumerate(bandas, 1):
        s.update({"eq{}_tipo".format(i): tipo, "eq{}_freq".format(i): freq, "eq{}_ganho".format(i): 0.0,
                  "eq{}_q".format(i): q, "eq{}_bypass".format(i): False})
    s.update({"gate_on": False, "gate_limiar": -50.0, "gate_range": -40.0, "gate_ataque_ms": 0.5,
              "gate_release_ms": 150.0, "gate_hold_ms": 50.0,
              "comp_on": False, "comp_limiar": -20.0, "comp_razao": 3.0, "comp_ataque_ms": 10.0,
              "comp_release_ms": 150.0, "comp_joelho": 6.0, "comp_ganho": 0.0})
    return s


PARAMETROS_CANAL = tuple(k for k in _slot_padrao(1) if k != "canal")
_NUMERICOS_CANAL = {"pan": "pan", "hpf_freq": "freq",
                    "gate_limiar": "limiar", "gate_range": "range", "gate_ataque_ms": "ataque_ms",
                    "gate_release_ms": "release_ms", "gate_hold_ms": "hold_ms",
                    "comp_limiar": "limiar", "comp_razao": "razao", "comp_ataque_ms": "ataque_ms",
                    "comp_release_ms": "release_ms", "comp_joelho": "joelho", "comp_ganho": "ganho_comp"}
for _i in range(1, 5):
    _NUMERICOS_CANAL.update({"eq{}_freq".format(_i): "freq", "eq{}_ganho".format(_i): "ganho_eq",
                             "eq{}_q".format(_i): "q"})
_BOOLEANOS_CANAL = {"mute", "solo", "bypass_dsp", "hpf_on", "gate_on", "comp_on"} | {
    "eq{}_bypass".format(i) for i in range(1, 5)}


def _eh_eq(param):
    return param.startswith("hpf_") or param.startswith("eq")


def _validar_fader(valor, nome="Fader"):
    """-inf..+10 dB. None, '-inf' ou -inf => None (fechado)."""
    if valor is None or (isinstance(valor, str) and valor.strip().lower() in ("-inf", "-infinito")):
        return None
    if isinstance(valor, (float, np.floating)) and math.isinf(valor) and valor < 0:
        return None
    return validar("fader", valor, nome)


def _copiar_cfg(cfg):
    return {"canais": [dict(s) for s in cfg["canais"]],
            "grupos": {k: dict(v) for k, v in cfg["grupos"].items()},
            "master": dict(cfg["master"]), "monitor": dict(cfg["monitor"])}


def _bandas(slot):
    return [{"tipo": slot["eq{}_tipo".format(i)], "freq": slot["eq{}_freq".format(i)],
             "ganho": slot["eq{}_ganho".format(i)], "q": slot["eq{}_q".format(i)],
             "bypass": slot["eq{}_bypass".format(i)]} for i in range(1, 5)]


class _Params:
    """Retrato imutavel do que o processar precisa (trocado inteiro)."""
    __slots__ = ("gl", "gr", "g_pos", "mon_l", "mon_r", "algum_solo", "dsp_mix", "master_g", "monitor_g")


class Mixer:
    def __init__(self, taxa=48000, canais=32, mapa=None, bloco=480, usar_scipy=None, ao_ajustar=None,
                 historico_max=200):
        self.taxa = int(taxa)
        self.canais = int(canais)
        self.revisao = 0
        self.ao_ajustar = ao_ajustar
        self._tranca = threading.Lock()   # so entre threads que ajustam
        self._historico = collections.deque(maxlen=int(historico_max))
        c = self.canais
        self._banco = BancoBiquad(c, bloco=bloco, usar_scipy=usar_scipy)
        self._gate = Gate(c, self.taxa)
        self._comp = Compressor(c, self.taxa)
        self._lim = Limitador(self.taxa, teto_db=-1.0)
        self._lim_monitor = Limitador(self.taxa, teto_db=-1.0)
        rampa = int(round(self.taxa * RAMPA_MS / 1000.0))
        self._s_l = Suavizador(c, rampa)
        self._s_r = Suavizador(c, rampa)
        self._s_ml = Suavizador(c, rampa)
        self._s_mr = Suavizador(c, rampa)
        self._s_dsp = Suavizador(c, rampa, 1.0)
        self._s_master = Suavizador(1, rampa, 1.0)
        self._s_monitor = Suavizador(1, rampa, 1.0)
        self.saneados_total = 0
        self._ultimo_monitor = None
        cfg = {"canais": [_slot_padrao(n) for n in range(1, c + 1)],
               "grupos": {gid: {"nome": nome, "fader_db": 0.0, "mute": False, "padrao": True}
                          for gid, nome in GRUPOS_PADRAO},
               "master": {"fader_db": 0.0, "mute": False, "teto_db": -1.0, "release_ms": 150.0},
               "monitor": {"fader_db": 0.0, "mute": False}}
        if mapa:
            self._ler_mapa(cfg, mapa)
        self._cfg = cfg
        self._publicar(cfg, eq_canais=None, inicial=True)
        # comeca parado no alvo (sem fade-in)
        for s in (self._s_l, self._s_r, self._s_ml, self._s_mr, self._s_dsp, self._s_master, self._s_monitor):
            s.atual = s.alvo.copy()

    # ------------------------------------------------------------ configuracao

    def _ler_mapa(self, cfg, mapa):
        itens = mapa.get("canais", mapa) if isinstance(mapa, dict) else mapa
        if isinstance(itens, dict):
            pares = [(int(k), v) for k, v in itens.items()]
        else:
            pares = [(int(v.get("canal")), v) for v in itens]
        for n, d in pares:
            self._validar_n(n)
            for chave in ("categoria", "nome", "grupo", "fader_db", "pan", "mute", "incluir_no_master"):
                if chave in d:
                    self._definir_canal(cfg, n, chave, d[chave])
        for n, d in pares:
            if d.get("par") is not None and cfg["canais"][n - 1]["par"] is None:
                self._definir_canal(cfg, n, "par", d["par"])

    def _validar_n(self, n):
        if isinstance(n, bool) or not isinstance(n, (int, np.integer)) or not 1 <= n <= self.canais:
            raise ErroParametro("Canal inexistente: {!r} (use 1 a {}).".format(n, self.canais))
        return int(n)

    def _validar_canal(self, cfg, n, param, valor):
        """Valida e normaliza um parametro de canal (sem mudar nada)."""
        if param not in PARAMETROS_CANAL:
            raise ErroParametro("Parâmetro de canal desconhecido: {!r}.".format(param))
        if param == "nome":
            if not isinstance(valor, str) or len(valor.strip()) > 40:
                raise ErroParametro("Nome do canal: use um texto de até 40 caracteres.")
            return valor.strip() or "Canal {}".format(n)
        if param == "categoria":
            if valor not in CATEGORIAS:
                raise ErroParametro("Categoria desconhecida: {!r} (use {}).".format(valor, ", ".join(CATEGORIAS)))
            return valor
        if param == "par":
            if valor is None:
                return None
            m = self._validar_n(valor)
            if m == n:
                raise ErroParametro("Um canal não pode fazer par estéreo com ele mesmo.")
            return m
        if param == "fader_db":
            return _validar_fader(valor)
        if param == "grupo":
            if valor is None or valor == "":
                return None
            if valor not in cfg["grupos"]:
                raise ErroParametro("Grupo inexistente: {!r}.".format(valor))
            return valor
        if param == "incluir_no_master":
            return None if valor is None else validar_bool(valor, "Incluir no master")
        if param in _BOOLEANOS_CANAL:
            return validar_bool(valor, param)
        if param.endswith("_tipo"):
            if valor not in TIPOS_BANDA:
                raise ErroParametro("Tipo de banda desconhecido: {!r} (use {}).".format(valor, ", ".join(TIPOS_BANDA)))
            return valor
        return validar(_NUMERICOS_CANAL[param], valor)

    def _definir_canal(self, cfg, n, param, valor):
        """Valida, aplica (com o par) e devolve (antes, depois)."""
        v = self._validar_canal(cfg, n, param, valor)
        slot = cfg["canais"][n - 1]
        antes = slot[param]
        if param == "par":
            self._definir_par(cfg, n, v)
            return antes, slot["par"]
        alvos = [slot]
        if slot["par"] is not None and param not in NAO_LIGADOS_NO_PAR:
            alvos.append(cfg["canais"][slot["par"] - 1])
        for s in alvos:
            if param == "categoria":
                velho = GRUPO_DA_CATEGORIA.get(s["categoria"])
                if s["grupo"] is None or s["grupo"] == velho:
                    novo = GRUPO_DA_CATEGORIA.get(v)
                    s["grupo"] = novo if novo in cfg["grupos"] else None
            s[param] = v
        return antes, v

    def _definir_par(self, cfg, n, m):
        slot = cfg["canais"][n - 1]
        if m is None:
            if slot["par"] is not None:
                cfg["canais"][slot["par"] - 1]["par"] = None
            slot["par"] = None
            return
        outro = cfg["canais"][m - 1]
        if slot["par"] not in (None, m):
            raise ErroParametro("Canal {} já faz par com o {}; desfaça o par antes.".format(n, slot["par"]))
        if outro["par"] not in (None, n):
            raise ErroParametro("Canal {} já faz par com o {}; desfaça o par antes.".format(m, outro["par"]))
        for k, v in slot.items():   # o par passa a seguir o canal que pediu
            if k not in NAO_LIGADOS_NO_PAR and k != "canal":
                outro[k] = v
        slot["par"], outro["par"] = m, n
        esq, dir_ = (slot, outro) if n < m else (outro, slot)
        esq["pan"], dir_["pan"] = -1.0, 1.0

    def _incluido(self, slot):
        if slot["incluir_no_master"] is not None:
            return slot["incluir_no_master"]
        return slot["categoria"] not in FORA_DO_MASTER

    def _publicar(self, cfg, eq_canais, inicial=False):
        """Monta e troca de uma vez tudo o que o processar le."""
        canais = cfg["canais"]
        c = self.canais
        if eq_canais is None or eq_canais:
            sos = np.array(self._banco.sos, copy=True)
            lista = range(c) if eq_canais is None else sorted(eq_canais)
            for i in lista:
                s = canais[i]
                sos[i] = coeficientes_eq(s["hpf_on"], s["hpf_freq"], _bandas(s), self.taxa)
            self._banco.definir(sos, canais=None if eq_canais is None else lista)
        col = lambda k: np.array([s[k] for s in canais], dtype=np.float64)  # noqa: E731
        self._gate.configurar(col("gate_limiar"), col("gate_range"), col("gate_ataque_ms"),
                              col("gate_release_ms"), col("gate_hold_ms"), col("gate_on").astype(bool))
        self._comp.configurar(col("comp_limiar"), col("comp_razao"), col("comp_ataque_ms"),
                              col("comp_release_ms"), col("comp_joelho"), col("comp_ganho"),
                              col("comp_on").astype(bool))
        self._lim.configurar(cfg["master"]["teto_db"], cfg["master"]["release_ms"])
        fader = np.array([db_para_lin(s["fader_db"]) for s in canais])
        mute = np.array([0.0 if s["mute"] else 1.0 for s in canais])
        grp = np.ones(c)
        for i, s in enumerate(canais):
            g = cfg["grupos"].get(s["grupo"]) if s["grupo"] else None
            if g is not None:
                grp[i] = 0.0 if g["mute"] else db_para_lin(g["fader_db"])
        pl, pr = ganhos_pan(col("pan"))
        incl = np.array([1.0 if self._incluido(s) else 0.0 for s in canais])
        solo = col("solo")
        p = _Params()
        p.g_pos = fader * mute * grp
        p.gl = p.g_pos * pl * incl
        p.gr = p.g_pos * pr * incl
        p.mon_l = pl * solo
        p.mon_r = pr * solo
        p.algum_solo = bool(solo.any())
        p.dsp_mix = 1.0 - col("bypass_dsp")
        m = cfg["master"]
        p.master_g = np.array([0.0 if m["mute"] else db_para_lin(m["fader_db"])])
        mo = cfg["monitor"]
        p.monitor_g = np.array([0.0 if mo["mute"] else db_para_lin(mo["fader_db"])])
        self._p = p
        if inicial:
            for s, alvo in ((self._s_l, p.gl), (self._s_r, p.gr), (self._s_ml, p.mon_l), (self._s_mr, p.mon_r),
                            (self._s_dsp, p.dsp_mix), (self._s_master, p.master_g),
                            (self._s_monitor, p.monitor_g)):
                s.definir_alvo(alvo)

    # ------------------------------------------------------------ ajustes

    def _alvo(self, alvo):
        a = str(alvo or "")
        if a in ("master", "monitor"):
            return a, None
        if a.startswith("canal:"):
            try:
                n = int(a[6:])
            except ValueError:
                raise ErroParametro("Alvo inválido: {!r}.".format(alvo))
            return "canal", self._validar_n(n)
        if a.startswith("grupo:") and len(a) > 6:
            return "grupo", a[6:]
        raise ErroParametro("Alvo desconhecido: {!r} (use canal:N, grupo:<id>, master ou monitor).".format(alvo))

    def _ajustar_grupo(self, cfg, gid, parametro, valor):
        grupos = cfg["grupos"]
        if parametro == "criar":
            if not _ID_GRUPO.match(gid):
                raise ErroParametro("Identificador de grupo inválido: {!r} (use a-z, 0-9 e _).".format(gid))
            if gid in grupos:
                raise ErroParametro("O grupo {!r} já existe.".format(gid))
            nome = valor if isinstance(valor, str) and valor.strip() else gid
            grupos[gid] = {"nome": nome.strip()[:40], "fader_db": 0.0, "mute": False, "padrao": False}
            return None, grupos[gid]["nome"]
        if gid not in grupos:
            raise ErroParametro("Grupo inexistente: {!r}.".format(gid))
        g = grupos[gid]
        if parametro == "remover":
            if g.get("padrao"):
                raise ErroParametro("O grupo padrão {!r} não pode ser removido.".format(gid))
            del grupos[gid]
            for s in cfg["canais"]:
                if s["grupo"] == gid:
                    s["grupo"] = None
            return g["nome"], None
        if parametro == "fader_db":
            v = _validar_fader(valor, "Fader do grupo")
        elif parametro == "mute":
            v = validar_bool(valor, "Mute do grupo")
        elif parametro == "nome":
            if not isinstance(valor, str) or not valor.strip() or len(valor.strip()) > 40:
                raise ErroParametro("Nome do grupo: use um texto de 1 a 40 caracteres.")
            v = valor.strip()
        else:
            raise ErroParametro("Parâmetro de grupo desconhecido: {!r}.".format(parametro))
        antes = g[parametro]
        g[parametro] = v
        return antes, v

    def _ajustar_master(self, cfg, parametro, valor):
        m = cfg["master"]
        if parametro in ("limitador", "limitador_on", "limitador_ligado"):
            if valor is True:
                return True, True
            raise ErroParametro("O limitador do master não pode ser desligado; só o teto pode mudar "
                                "(de -6 a -0,1 dBFS).")
        if parametro == "fader_db":
            v = _validar_fader(valor, "Fader do master")
        elif parametro == "mute":
            v = validar_bool(valor, "Mute do master")
        elif parametro == "teto_db":
            v = validar("teto", valor)
        elif parametro == "release_ms":
            v = validar("release_lim_ms", valor)
        else:
            raise ErroParametro("Parâmetro do master desconhecido: {!r}.".format(parametro))
        antes = m[parametro]
        m[parametro] = v
        return antes, v

    def _ajustar_monitor(self, cfg, parametro, valor):
        m = cfg["monitor"]
        if parametro == "fader_db":
            v = _validar_fader(valor, "Fader do monitor")
        elif parametro == "mute":
            v = validar_bool(valor, "Mute do monitor")
        else:
            raise ErroParametro("Parâmetro do monitor desconhecido: {!r}.".format(parametro))
        antes = m[parametro]
        m[parametro] = v
        return antes, v

    def _conferir_revisao(self, expected_revision):
        if expected_revision is None:
            return
        try:
            esperada = int(expected_revision)
        except (TypeError, ValueError):
            raise ErroParametro("expected_revision inválida: {!r}.".format(expected_revision))
        if esperada != self.revisao:
            raise ErroConflito("O mixer mudou enquanto você ajustava (revisão {} esperada, atual {}). "
                               "Recarregue e tente de novo.".format(esperada, self.revisao))

    def _registrar(self, alvo, parametro, antes, depois, ator, motivo, cfg_antes, extra=None):
        self.revisao += 1
        ev = {"alvo": alvo, "parametro": parametro, "antes": antes, "depois": depois, "revisao": self.revisao,
              "ator": ator, "motivo": motivo, "em": time.time(), "namespace": "digital"}
        if extra:
            ev.update(extra)
        if cfg_antes is not None:
            self._historico.append(dict(ev, _antes=cfg_antes))
        return ev

    def _avisar(self, ev):
        cb = self.ao_ajustar
        if cb is not None:
            try:
                cb(dict(ev))
            except Exception:
                pass

    def ajustar(self, alvo, parametro, valor, ator="operador", motivo="", expected_revision=None):
        """Valida e aplica. Devolve {alvo, parametro, antes, depois, revisao}."""
        with self._tranca:
            self._conferir_revisao(expected_revision)
            tipo, ident = self._alvo(alvo)
            cfg = _copiar_cfg(self._cfg)
            eq = set()
            if tipo == "canal":
                antes, depois = self._definir_canal(cfg, ident, parametro, valor)
                if _eh_eq(parametro) or parametro == "par":
                    eq = {ident - 1}
                    par = cfg["canais"][ident - 1]["par"]
                    if par is not None:
                        eq.add(par - 1)
            elif tipo == "grupo":
                antes, depois = self._ajustar_grupo(cfg, ident, parametro, valor)
            elif tipo == "master":
                antes, depois = self._ajustar_master(cfg, parametro, valor)
            else:
                antes, depois = self._ajustar_monitor(cfg, parametro, valor)
            cfg_antes = self._cfg
            self._publicar(cfg, eq)
            self._cfg = cfg
            ev = self._registrar(str(alvo), parametro, antes, depois, ator, motivo, cfg_antes)
        self._avisar(ev)
        return {k: ev[k] for k in ("alvo", "parametro", "antes", "depois", "revisao")}

    def desfazer(self, ator="operador", motivo="desfazer"):
        """Volta o ultimo ajuste (ou aplicar_estado). Nao entra no historico."""
        with self._tranca:
            if not self._historico:
                raise ErroParametro("Nada para desfazer.")
            ult = self._historico.pop()
            cfg = _copiar_cfg(ult["_antes"])
            self._publicar(cfg, None)
            self._cfg = cfg
            ev = self._registrar(ult["alvo"], ult["parametro"], ult["depois"], ult["antes"], ator, motivo, None,
                                 {"desfeito_revisao": ult["revisao"]})
        self._avisar(ev)
        return {k: ev[k] for k in ("alvo", "parametro", "antes", "depois", "revisao")}

    def historico(self, limite=50):
        return [{k: v for k, v in e.items() if k != "_antes"} for e in list(self._historico)[-limite:]]

    def estado(self):
        """Estado digital serializavel (JSON estrito: -inf vira None)."""
        cfg = self._cfg
        return {"versao": 1, "namespace": "digital", "revisao": self.revisao, "taxa": self.taxa,
                "canais": [dict(s) for s in cfg["canais"]],
                "grupos": {k: dict(v) for k, v in cfg["grupos"].items()},
                "master": dict(cfg["master"]), "monitor": dict(cfg["monitor"])}

    def aplicar_estado(self, estado, ator="operador", motivo="aplicar estado", expected_revision=None):
        """Aplica um estado inteiro (preset). Valida tudo antes de mudar."""
        if not isinstance(estado, dict):
            raise ErroParametro("Estado inválido: esperado um objeto.")
        validar_estado_digital(estado)
        with self._tranca:
            self._conferir_revisao(expected_revision)
            cfg = _copiar_cfg(self._cfg)
            grupos = estado.get("grupos")
            if grupos is not None:
                novos = {gid: dict(g) for gid, g in cfg["grupos"].items() if g.get("padrao")}
                for gid, g in grupos.items():
                    if gid not in novos:
                        if not _ID_GRUPO.match(str(gid)):
                            raise ErroParametro("Identificador de grupo inválido: {!r}.".format(gid))
                        novos[gid] = {"nome": str(gid), "fader_db": 0.0, "mute": False, "padrao": False}
                    tmp = {"grupos": novos, "canais": []}
                    for k in ("nome", "fader_db", "mute"):
                        if k in g:
                            self._ajustar_grupo(tmp, gid, k, g[k])
                cfg["grupos"] = novos
            for k, v in (estado.get("master") or {}).items():
                if k in ("fader_db", "mute", "teto_db", "release_ms"):
                    self._ajustar_master(cfg, k, v)
            for k, v in (estado.get("monitor") or {}).items():
                if k in ("fader_db", "mute"):
                    self._ajustar_monitor(cfg, k, v)
            canais = estado.get("canais") or []
            pares = {}
            for item in canais:
                n = self._validar_n(item.get("canal"))
                slot = cfg["canais"][n - 1]
                for k, v in item.items():
                    if k == "canal":
                        continue
                    if k == "par":
                        pares[n] = self._validar_canal(cfg, n, "par", v)
                        continue
                    slot[k] = self._validar_canal(cfg, n, k, v)
            for n, m in pares.items():
                cfg["canais"][n - 1]["par"] = m
            for s in cfg["canais"]:
                if s["par"] is not None and cfg["canais"][s["par"] - 1]["par"] != s["canal"]:
                    raise ErroParametro("Par estéreo incoerente no canal {}.".format(s["canal"]))
                if s["grupo"] is not None and s["grupo"] not in cfg["grupos"]:
                    s["grupo"] = None
            cfg_antes = self._cfg
            self._publicar(cfg, None)
            self._cfg = cfg
            ev = self._registrar("mixer", "estado", None, None, ator, motivo, cfg_antes)
        self._avisar(ev)
        return {k: ev[k] for k in ("alvo", "parametro", "antes", "depois", "revisao")}

    # ------------------------------------------------------------ audio

    def processar(self, dados):
        """dados (quadros, canais) -> (estereo float32 (quadros,2), medidores)."""
        p = self._p
        x = np.array(dados, dtype=np.float64)
        if x.ndim != 2 or x.shape[1] != self.canais:
            raise ValueError("bloco com formato {} (esperado (quadros, {}))".format(x.shape, self.canais))
        x, ruins = sanear(x)
        self.saneados_total += ruins
        n_l = x.shape[0]
        pre_rms = np.sqrt(np.einsum("lc,lc->c", x, x) / max(n_l, 1))
        pre_pico = np.abs(x).max(axis=0) if n_l else np.zeros(self.canais)

        y = self._banco.processar(x)
        y = self._gate.processar(y)
        y = self._comp.processar(y)
        self._s_dsp.definir_alvo(p.dsp_mix)
        mix = self._s_dsp.rampa_bloco(n_l)
        if mix is not None:
            y = x + (y - x) * mix
        elif not np.all(self._s_dsp.atual == 1.0):
            y = x + (y - x) * self._s_dsp.atual

        pos_rms = np.sqrt(np.einsum("lc,lc->c", y, y) / max(n_l, 1)) * p.g_pos
        pos_pico = (np.abs(y).max(axis=0) if n_l else np.zeros(self.canais)) * p.g_pos

        lado = []
        for suav, alvo in ((self._s_l, p.gl), (self._s_r, p.gr)):
            suav.definir_alvo(alvo)
            g = suav.rampa_bloco(n_l)
            lado.append(y @ suav.atual if g is None else np.einsum("lc,lc->l", y, g))
        master = np.column_stack(lado)
        self._s_master.definir_alvo(p.master_g)
        g = self._s_master.rampa_bloco(n_l)
        master = master * (self._s_master.atual[0] if g is None else g)
        master = self._lim.processar(master)

        self._s_ml.definir_alvo(p.mon_l)
        self._s_mr.definir_alvo(p.mon_r)
        if p.algum_solo or not (self._s_ml.parado() and self._s_mr.parado()):
            lado = []
            for suav in (self._s_ml, self._s_mr):
                g = suav.rampa_bloco(n_l)
                lado.append(y @ suav.atual if g is None else np.einsum("lc,lc->l", y, g))
            monitor = np.column_stack(lado)
        else:
            monitor = master.copy()
        self._s_monitor.definir_alvo(p.monitor_g)
        g = self._s_monitor.rampa_bloco(n_l)
        monitor = monitor * (self._s_monitor.atual[0] if g is None else g)
        monitor = self._lim_monitor.processar(monitor)
        self._ultimo_monitor = monitor.astype(np.float32)

        med = {
            "pre": {"rms_db": _lista_db(pre_rms), "pico_db": _lista_db(pre_pico)},
            "pos": {"rms_db": _lista_db(pos_rms), "pico_db": _lista_db(pos_pico)},
            "master": _medir_estereo(master, self._lim),
            "monitor": _medir_estereo(monitor, self._lim_monitor),
            "solo": p.algum_solo,
            "saneados": ruins,
            "gate_db": _lista_db(10.0 ** (self._gate.ganho_db / 20.0)),
            "comp_reducao_db": np.round(self._comp.reducao_db, 2).tolist(),
        }
        return master.astype(np.float32), med

    def ultimo_monitor(self):
        m = self._ultimo_monitor
        return None if m is None else m.copy()


def _lista_db(v):
    return np.round(lin_para_db(v), 2).tolist()


def _medir_estereo(st, lim):
    n_l = st.shape[0]
    rms = math.sqrt(float(np.einsum("lc,lc->", st, st)) / max(2 * n_l, 1))
    pico = float(np.abs(st).max()) if n_l else 0.0
    return {"rms_db": round(float(lin_para_db(rms)), 2), "pico_db": round(float(lin_para_db(pico)), 2),
            "reducao_limitador_db": round(lim.reducao_db, 2), "clip_evitado": lim.acima_bloco,
            "clamps": lim.clamps_bloco, "teto_db": lim.teto_db}


# ---------------------------------------------------------------- presets

def validar_estado_digital(estado):
    """Preset so guarda estado DIGITAL: nada de cena da X32."""
    if not isinstance(estado, dict):
        raise ErroParametro("Estado inválido: esperado um objeto.")
    if estado.get("namespace", "digital") != "digital":
        raise ErroParametro("Preset só guarda o mixer digital (namespace digital), não cena da X32.")
    estranhas = [k for k in estado if k not in CHAVES_ESTADO]
    if estranhas:
        raise ErroParametro("Estado com chaves não permitidas: {} (preset não guarda cena da X32).".format(
            ", ".join(sorted(map(str, estranhas)))))
    if "canais" in estado and not isinstance(estado["canais"], list):
        raise ErroParametro("Estado inválido: 'canais' deve ser uma lista.")


_NOME_PRESET = re.compile(r"^[\w ()+,.'-]{1,60}$", re.UNICODE)


def _arquivo_seguro(nome):
    if not isinstance(nome, str):
        raise ErroParametro("Nome do preset inválido.")
    n = nome.strip()
    if (not n or not _NOME_PRESET.match(n) or ".." in n or n.startswith(".") or "/" in n or "\\" in n
            or "\x00" in n):
        raise ErroParametro("Nome de preset inválido: {!r}. Use letras, números, espaço, ( ) + , . ' - "
                            "(até 60 caracteres, sem '..' nem barras).".format(nome))
    slug = unicodedata.normalize("NFKD", n).encode("ascii", "ignore").decode("ascii").lower()
    slug = re.sub(r"[^a-z0-9]+", "-", slug).strip("-")
    if not slug:
        raise ErroParametro("Nome de preset inválido: {!r}.".format(nome))
    return n, slug + ".json"


def _achatar(estado):
    """estado -> {(alvo, parametro): valor}."""
    plano = collections.OrderedDict()
    for s in estado.get("canais") or []:
        alvo = "canal:{}".format(s.get("canal"))
        for k, v in s.items():
            if k != "canal":
                plano[(alvo, k)] = v
    for gid, g in sorted((estado.get("grupos") or {}).items()):
        for k, v in g.items():
            plano[("grupo:{}".format(gid), k)] = v
    for bloco in ("master", "monitor"):
        for k, v in (estado.get(bloco) or {}).items():
            plano[(bloco, k)] = v
    return plano


def diferencas(a, b):
    pa, pb = _achatar(a), _achatar(b)
    chaves = list(pa) + [k for k in pb if k not in pa]
    falta = object()
    out = []
    for k in chaves:
        va, vb = pa.get(k, falta), pb.get(k, falta)
        if va != vb:
            out.append({"alvo": k[0], "parametro": k[1], "a": None if va is falta else va,
                        "b": None if vb is falta else vb})
    return out


class Presets:
    """Um JSON por preset, com todas as versoes. So estado digital."""

    def __init__(self, pasta, max_versoes=50):
        self.pasta = os.path.abspath(pasta)
        self.max_versoes = int(max_versoes)
        os.makedirs(self.pasta, exist_ok=True)
        self._tranca = threading.Lock()

    def _caminho(self, nome):
        n, arq = _arquivo_seguro(nome)
        caminho = os.path.abspath(os.path.join(self.pasta, arq))
        if os.path.dirname(caminho) != self.pasta:
            raise ErroParametro("Nome de preset inválido: {!r}.".format(nome))
        return n, caminho

    def _ler(self, caminho):
        try:
            with open(caminho, encoding="utf-8") as f:
                return json.load(f)
        except FileNotFoundError:
            return None

    def salvar(self, nome, estado, contexto=None, autor=None):
        validar_estado_digital(estado)
        n, caminho = self._caminho(nome)
        corpo_estado = json.loads(json.dumps(estado, allow_nan=False))
        with self._tranca:
            doc = self._ler(caminho) or {"nome": n, "versoes": []}
            versao = (doc["versoes"][-1]["versao"] + 1) if doc["versoes"] else 1
            doc["versoes"].append({"versao": versao, "em": time.time(), "autor": autor, "contexto": contexto,
                                   "estado": corpo_estado})
            doc["versoes"] = doc["versoes"][-self.max_versoes:]
            fd, tmp = tempfile.mkstemp(dir=self.pasta, prefix=".tmp-", suffix=".json")
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(doc, f, ensure_ascii=False, allow_nan=False)
            os.replace(tmp, caminho)
        return {"nome": doc["nome"], "versao": versao}

    def listar(self):
        out = []
        for arq in sorted(os.listdir(self.pasta)):
            if not arq.endswith(".json") or arq.startswith("."):
                continue
            try:
                doc = self._ler(os.path.join(self.pasta, arq))
                ult = doc["versoes"][-1]
            except Exception:
                continue
            out.append({"nome": doc["nome"], "versao": ult["versao"], "versoes": [v["versao"] for v in doc["versoes"]],
                        "em": ult["em"], "autor": ult.get("autor")})
        return out

    def carregar(self, nome, versao=None):
        n, caminho = self._caminho(nome)
        doc = self._ler(caminho)
        if not doc or not doc.get("versoes"):
            raise ErroParametro("Preset não encontrado: {!r}.".format(n))
        if versao is None:
            v = doc["versoes"][-1]
        else:
            achadas = [v for v in doc["versoes"] if v["versao"] == versao]
            if not achadas:
                raise ErroParametro("Versão {} do preset {!r} não existe.".format(versao, n))
            v = achadas[0]
        return dict(v, nome=doc["nome"])

    def _resolver(self, x):
        if isinstance(x, dict) and "canais" in x:
            return x
        if isinstance(x, (tuple, list)) and len(x) == 2:
            return self.carregar(x[0], x[1])["estado"]
        if isinstance(x, str):
            return self.carregar(x)["estado"]
        raise ErroParametro("Comparação inválida: use um estado, um nome ou (nome, versão).")

    def comparar(self, a, b):
        """a e b: estado, nome (ultima versao) ou (nome, versao)."""
        return diferencas(self._resolver(a), self._resolver(b))

    def restaurar(self, nome, versao):
        """Devolve o estado daquela versao (quem aplica e o Mixer.aplicar_estado)."""
        return json.loads(json.dumps(self.carregar(nome, versao)["estado"]))
