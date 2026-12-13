"""Acoes de mesa: botoes nomeados que fazem varias coisas de uma vez na X32 e
no mix digital da transmissao (contrato em docs/som/CONTRATOS.md, secao 9).

Uma acao de mesa NAO e cena da X32. E uma lista curta de passos permitidos:

  {"tipo": "ligar",    "alvo": "ch/17"}                 canal/aux/bus/DCA ligado
  {"tipo": "desligar", "alvo": "ch/17"}                 canal/aux/bus/DCA mudo
  {"tipo": "fader",    "alvo": "ch/17", "db": -5, "fade_s": 1.5}   fader ate X dB (X <= 0)
  {"tipo": "preset",   "nome": "Louvor"}                preset do mix DIGITAL
  {"tipo": "transmissao", "delta_db": 3}                volume do mix digital (+-6 dB)

Cena, roteamento, ganho, nomes e links sao recusados aqui (texto claro) e de
novo na guarda (x32/escrita.py: PROIBIDOS e allowlist). Este arquivo so
valida e guarda; quem executa e acoes_execucao.py.

Persistencia: _som/acoes.json, gravacao atomica, cada acao com `versao` que
sobe a cada mudanca e as ultimas versoes guardadas (desfazer uma edicao).
"""

import copy
import json
import os
import re
import tempfile
import threading
import time

SCHEMA = 1
MAX_ACOES = 60
MAX_PASSOS = 12
MAX_VERSOES = 10
ICONES = ("mic", "mic-off", "pc", "pc-off", "vozes", "silencio", "mais", "menos", "musica", "palavra",
          "transmissao", "estrela", "luz", "sino")
TIPOS = ("ligar", "desligar", "fader", "preset", "transmissao")
FISICOS = ("ligar", "desligar", "fader")
# Palavras que denunciam o que a Ponte nunca faz na mesa (resposta clara antes da guarda).
PROIBIDOS = ("cena", "scene", "roteamento", "routing", "patch", "ganho", "gain", "trim", "headamp", "preamp",
             "nome", "name", "link", "config", "load", "save", "snapshot", "show")
MOTIVO_PROIBIDO = "A Ponte nunca mexe em cena, roteamento, ganho de entrada, nomes ou links da mesa."
ID_RE = re.compile(r"[a-z0-9]{1,32}")
# alvo -> (caminho do liga/desliga, caminho do fader)
_ALVO_RE = re.compile(r"(ch)/(0[1-9]|[12][0-9]|3[0-2])|(auxin)/0[1-8]|(bus)/(0[1-9]|1[0-6])|(mtx)/0[1-6]"
                      r"|(dca)/[1-8]|main/st")


class ErroAcao(ValueError):
    pass


class ErroVersao(ErroAcao):
    """Outra pessoa salvou a acao antes (versao diferente)."""


def caminhos_do_alvo(alvo):
    """'ch/17' -> ('ch/17/mix/on', 'ch/17/mix/fader'); 'dca/2' -> ('dca/2/on', 'dca/2/fader')."""
    a = str(alvo or "").strip().strip("/").lower()
    if not _ALVO_RE.fullmatch(a):
        raise ErroAcao("Alvo desconhecido: {!r}. Use ch/01–32, auxin/01–08, bus/01–16, mtx/01–06, dca/1–8 ou "
                       "main/st.".format(alvo))
    if a.startswith("dca/"):
        return a + "/on", a + "/fader"
    return a + "/mix/on", a + "/mix/fader"


def caminho_do_passo(passo):
    """Caminho da X32 que um passo fisico mexe (ou None para passo digital)."""
    t = passo.get("tipo")
    if t not in FISICOS:
        return None
    on, fader = caminhos_do_alvo(passo.get("alvo"))
    return fader if t == "fader" else on


def _proibido(texto):
    t = str(texto or "").lower()
    return any(p in t for p in PROIBIDOS)


def validar_passo(p, i=0):
    rotulo = "Passo {}".format(i + 1)
    if not isinstance(p, dict):
        raise ErroAcao("{}: formato inválido.".format(rotulo))
    t = str(p.get("tipo") or "").strip().lower()
    if t not in TIPOS:
        if _proibido(t) or any(_proibido(k) for k in p):
            raise ErroAcao("{}: {}".format(rotulo, MOTIVO_PROIBIDO))
        raise ErroAcao("{}: tipo desconhecido {!r} (use ligar, desligar, fader, preset ou transmissão).".format(
            rotulo, p.get("tipo")))
    if "caminho" in p:
        raise ErroAcao("{}: use 'alvo' (ex.: ch/17), não caminho OSC.".format(rotulo))
    if t in FISICOS:
        alvo = str(p.get("alvo") or "").strip().strip("/").lower()
        if _proibido(alvo):
            raise ErroAcao("{}: {}".format(rotulo, MOTIVO_PROIBIDO))
        caminhos_do_alvo(alvo)
        limpo = {"tipo": t, "alvo": alvo}
        if t == "fader":
            try:
                db = float(p.get("db"))
            except (TypeError, ValueError):
                raise ErroAcao("{}: informe o nível em dB (de -90 a 0).".format(rotulo))
            if db != db or db > 0 or db < -90:
                raise ErroAcao("{}: o nível do fader vai de -90 a 0 dB (nunca acima de 0).".format(rotulo))
            try:
                fade = float(p.get("fade_s", 1.5))
            except (TypeError, ValueError):
                raise ErroAcao("{}: fade inválido.".format(rotulo))
            if fade < 0 or fade > 10:
                raise ErroAcao("{}: o fade vai de 0 a 10 segundos.".format(rotulo))
            limpo.update(db=round(db, 1), fade_s=round(fade, 1))
        return limpo
    if t == "preset":
        nome = str(p.get("nome") or "").strip()
        if not nome or len(nome) > 60:
            raise ErroAcao("{}: informe o nome do preset digital.".format(rotulo))
        return {"tipo": t, "nome": nome}
    try:
        delta = float(p.get("delta_db"))
    except (TypeError, ValueError):
        raise ErroAcao("{}: informe quantos dB (de -6 a +6).".format(rotulo))
    if delta != delta or delta == 0 or abs(delta) > 6:
        raise ErroAcao("{}: o volume da transmissão muda de -6 a +6 dB por vez.".format(rotulo))
    return {"tipo": t, "delta_db": round(delta, 1)}


def validar(acao):
    """Devolve a acao limpa (so campos conhecidos) ou levanta ErroAcao em pt-BR."""
    if not isinstance(acao, dict):
        raise ErroAcao("Ação inválida.")
    ident = str(acao.get("id") or "").strip().lower()
    if not ID_RE.fullmatch(ident):
        raise ErroAcao("Identificador inválido: só letras minúsculas e números, até 32.")
    nome = re.sub(r"\s+", " ", str(acao.get("nome") or "")).strip()
    if not nome or len(nome) > 40:
        raise ErroAcao("Dê um nome curto à ação (até 40 letras).")
    icone = str(acao.get("icone") or "estrela")
    if icone not in ICONES:
        raise ErroAcao("Ícone desconhecido: {!r}.".format(icone))
    passos = acao.get("passos")
    if not isinstance(passos, list) or not passos:
        raise ErroAcao("A ação precisa de pelo menos um passo.")
    if len(passos) > MAX_PASSOS:
        raise ErroAcao("No máximo {} passos por ação.".format(MAX_PASSOS))
    limpos = [validar_passo(p, i) for i, p in enumerate(passos)]
    fisica = any(p["tipo"] in FISICOS for p in limpos)
    confirmar = acao.get("confirmar")
    return {"id": ident, "nome": nome, "icone": icone, "passos": limpos,
            "confirmar": fisica if confirmar is None else bool(confirmar),
            "desfazer": acao.get("desfazer") is not False,
            "favorita": bool(acao.get("favorita"))}


def fisica(acao):
    return any(p.get("tipo") in FISICOS for p in acao.get("passos") or [])


def descrever_passo(p):
    t = p.get("tipo")
    if t == "ligar":
        return "ligar {}".format(p["alvo"])
    if t == "desligar":
        return "desligar {}".format(p["alvo"])
    if t == "fader":
        return "{} até {} dB em {} s".format(p["alvo"], p["db"], p.get("fade_s", 1.5))
    if t == "preset":
        return "preset digital \"{}\"".format(p["nome"])
    if t == "transmissao":
        return "transmissão {:+g} dB".format(p["delta_db"])
    return str(t)


def gerar_id(nome, existentes):
    base = re.sub(r"[^a-z0-9]", "", _sem_acento(str(nome).lower()))[:24] or "acao"
    ident, n = base, 2
    while ident in existentes:
        ident = "{}{}".format(base, n)[:32]
        n += 1
    return ident


def _sem_acento(t):
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")


# Sugestoes iniciais (plano, etapa 1). Ajustar os canais com o tecnico no D0:
# so funcionam fisicamente se a allowlist (som.x32.escrita) permitir.
SUGERIDAS = [
    {"id": "micpastor", "nome": "Microfone do pastor", "icone": "mic", "favorita": True,
     "passos": [{"tipo": "ligar", "alvo": "ch/17"}, {"tipo": "fader", "alvo": "ch/17", "db": -5, "fade_s": 1.5}]},
    {"id": "micpastoroff", "nome": "Desligar microfone do pastor", "icone": "mic-off", "favorita": True,
     "passos": [{"tipo": "desligar", "alvo": "ch/17"}]},
    {"id": "sompc", "nome": "Som do PC (vídeo)", "icone": "pc", "favorita": True,
     "passos": [{"tipo": "ligar", "alvo": "auxin/01"}, {"tipo": "ligar", "alvo": "auxin/02"},
                {"tipo": "fader", "alvo": "auxin/01", "db": -10, "fade_s": 1.5},
                {"tipo": "fader", "alvo": "auxin/02", "db": -10, "fade_s": 1.5}]},
    {"id": "sompcoff", "nome": "Tirar som do PC", "icone": "pc-off", "favorita": True,
     "passos": [{"tipo": "desligar", "alvo": "auxin/01"}, {"tipo": "desligar", "alvo": "auxin/02"}]},
    {"id": "vozes", "nome": "Vozes ligadas", "icone": "vozes",
     "passos": [{"tipo": "ligar", "alvo": "ch/{:02d}".format(n)} for n in range(18, 23)]},
    {"id": "silencio", "nome": "Silêncio no palco", "icone": "silencio",
     "passos": [{"tipo": "desligar", "alvo": "ch/{:02d}".format(n)} for n in range(18, 23)]},
    {"id": "transmais", "nome": "Transmissão +3 dB", "icone": "mais", "confirmar": False,
     "passos": [{"tipo": "transmissao", "delta_db": 3}]},
    {"id": "transmenos", "nome": "Transmissão −3 dB", "icone": "menos", "confirmar": False,
     "passos": [{"tipo": "transmissao", "delta_db": -3}]},
]


class Acoes:
    """As acoes de mesa deste PC, em _som/acoes.json. Thread-safe."""

    def __init__(self, caminho, agora=time.time, sugeridas=True):
        self.caminho = caminho
        self._agora = agora
        self._tranca = threading.Lock()
        self._doc = self._ler()
        if self._doc is None:
            self._doc = {"schema": SCHEMA, "acoes": {}}
            if sugeridas:
                for s in SUGERIDAS:
                    a = validar(s)
                    a.update(versao=1, em=self._agora(), autor="sugestão da Ponte")
                    self._doc["acoes"][a["id"]] = {"atual": a, "versoes": []}
            self._gravar()

    def _ler(self):
        try:
            with open(self.caminho, encoding="utf-8") as f:
                doc = json.load(f)
        except FileNotFoundError:
            return None
        except (OSError, ValueError):
            # arquivo estragado: guarda uma copia e comeca vazio (sem sugeridas por cima)
            try:
                os.replace(self.caminho, self.caminho + ".estragado-{}".format(int(time.time())))
            except OSError:
                pass
            return {"schema": SCHEMA, "acoes": {}}
        if not isinstance(doc, dict) or doc.get("schema") != SCHEMA or not isinstance(doc.get("acoes"), dict):
            return {"schema": SCHEMA, "acoes": {}}
        return doc

    def _gravar(self):
        pasta = os.path.dirname(os.path.abspath(self.caminho))
        os.makedirs(pasta, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=pasta, prefix=".acoes-", suffix=".json")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(self._doc, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self.caminho)

    def listar(self):
        with self._tranca:
            return [copy.deepcopy(d["atual"]) for d in self._doc["acoes"].values()]

    def obter(self, ident):
        with self._tranca:
            d = self._doc["acoes"].get(str(ident or ""))
            return copy.deepcopy(d["atual"]) if d else None

    def versoes(self, ident):
        with self._tranca:
            d = self._doc["acoes"].get(str(ident or ""))
            return copy.deepcopy(d["versoes"]) if d else []

    def salvar(self, acao, autor, expected_versao=None):
        """Cria (sem id ou id novo) ou edita. expected_versao: a versao que a
        tela leu; diferente da atual => ErroVersao (nada muda)."""
        acao = dict(acao or {})
        with self._tranca:
            if not acao.get("id"):
                acao["id"] = gerar_id(acao.get("nome") or "", self._doc["acoes"])
            limpa = validar(acao)
            atual = self._doc["acoes"].get(limpa["id"])
            if atual is None:
                if len(self._doc["acoes"]) >= MAX_ACOES:
                    raise ErroAcao("Limite de {} ações. Apague alguma antes.".format(MAX_ACOES))
                if expected_versao not in (None, 0):
                    raise ErroVersao("Esta ação foi apagada por outra pessoa.")
                versao = 1
                doc = {"atual": None, "versoes": []}
            else:
                if expected_versao is not None and int(expected_versao) != atual["atual"]["versao"]:
                    raise ErroVersao("Outra pessoa mudou esta ação (versão {}, você editou a {}). Abra de novo.".format(
                        atual["atual"]["versao"], expected_versao))
                versao = atual["atual"]["versao"] + 1
                doc = atual
                doc["versoes"] = (doc["versoes"] + [doc["atual"]])[-MAX_VERSOES:]
            limpa.update(versao=versao, em=self._agora(), autor=str(autor or "")[:60])
            doc["atual"] = limpa
            self._doc["acoes"][limpa["id"]] = doc
            self._gravar()
            return copy.deepcopy(limpa)

    def apagar(self, ident, expected_versao=None):
        with self._tranca:
            d = self._doc["acoes"].get(str(ident or ""))
            if d is None:
                raise ErroAcao("Ação não encontrada.")
            if expected_versao is not None and int(expected_versao) != d["atual"]["versao"]:
                raise ErroVersao("Outra pessoa mudou esta ação antes. Abra de novo.")
            del self._doc["acoes"][ident]
            self._gravar()
            return copy.deepcopy(d["atual"])

    def duplicar(self, ident, autor):
        a = self.obter(ident)
        if a is None:
            raise ErroAcao("Ação não encontrada.")
        a.pop("id")
        a["nome"] = (a["nome"] + " (cópia)")[:40]
        return self.salvar(a, autor)
