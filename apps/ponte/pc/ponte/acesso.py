"""Quem pode usar o painel do operador e as telas de conteudo (spec §6).

  * O proprio PC (loopback) e sempre o operador local.
  * Outro aparelho so entra PAREADO: no PC, o operador gera um codigo de 6
    digitos (vale 10 minutos, um uso, com o perfil escolhido); no aparelho,
    a pessoa digita o codigo e o nome. O aparelho recebe um cookie aleatorio;
    o servidor guarda so o hash. Funciona sem internet. Nao confia em IP nem
    em Wi-Fi.
  * Perfis: dono e tecnico (comandam, como o operador), operador (comanda),
    supervisor (comanda so enquanto o operador local liberar a intervencao),
    acompanhar (so olha) e pc (outro PC da Ponte; nunca comanda). Revogar e
    na hora.
  * Cada comando leva o nome do aparelho para o historico (autoria).

Alicerce, passo B (spec §8.1): pessoas e aparelhos pareados sao o documento
`pessoas` da Base, no `_aparelhos.json` de sempre:

    {"pessoas":   [{"id", "nome", "perfil"}],
     "aparelhos": [{"id", "nome", "perfil", "hash", "criado", "de", "posto"}]}

`de` e o id da pessoa dona do aparelho; `posto` so vale para o perfil pc (o
papel que o parear_este_pc.py mandou). O que so faz sentido NESTE PC fica em
`este-pc/acesso.json` e nunca vai a Base: os codigos de pareamento ainda nao
usados, o ultimo uso de cada aparelho (`visto`, que mudar a cada minuto nao
pode virar revisao) e a intervencao do supervisor.

Com a alca da porta (`documento`), parear, revogar e trocar perfil gravam
pela porta, e `quem` le dela: pareado num PC vale nos outros quando o
documento esta no modo base. Sem alca, o arquivo e lido e gravado direto.
"""

import copy
import hashlib
import hmac
import json
import os
import secrets
import threading
import time

PERFIS = {
    "operador": "Opera: comanda projeção, transmissão e luz",
    "tecnico": "Técnico: opera e ajusta os equipamentos",
    "dono": "Dono: tudo, inclusive pessoas e ajustes",
    "supervisor": "Acompanha e pode intervir quando o operador liberar",
    "acompanhar": "Só acompanha; não comanda nada",
    "pc": "PC da igreja: grava pela Base, não comanda",
}
# Comandam sempre (o supervisor so com a intervencao liberada).
COMANDAM = ("dono", "tecnico", "operador")
COOKIE = "ponte_aparelho"
VALIDADE_CODIGO = 600
TENTATIVAS = 5


def _hash(texto):
    return hashlib.sha256(str(texto).encode("utf-8")).hexdigest()


def _mesmo(a, b):
    """compare_digest em bytes: um hash torto no arquivo nao vira TypeError."""
    return hmac.compare_digest(str(a).encode("utf-8"), str(b).encode("utf-8"))


def _ler_json(caminho):
    try:
        with open(caminho, "r", encoding="utf-8") as arq:
            return json.load(arq)
    except (OSError, ValueError):
        return None


def _gravar_json(caminho, dados):
    """Arquivo provisorio e os.replace. OSError sobe."""
    pasta = os.path.dirname(caminho)
    if pasta:
        os.makedirs(pasta, exist_ok=True)
    provisorio = caminho + ".tmp"
    with open(provisorio, "w", encoding="utf-8") as arq:
        json.dump(dados, arq, ensure_ascii=False)
    os.replace(provisorio, caminho)


def _forma_antiga(lido):
    """O `_aparelhos.json` de antes do passo B: codigos, visto e intervencao
    no mesmo arquivo, sem `pessoas`."""
    return isinstance(lido, dict) and ("codigos" in lido or "intervencao_ate" in lido or "pessoas" not in lido)


def _forma_nova(lido):
    """O documento `pessoas` a partir do que foi lido, na forma nova. Aceita a
    forma antiga (tira o que e deste PC) e ignora o que nao serve."""
    lido = lido if isinstance(lido, dict) else {}
    pessoas = [copy.deepcopy(p) for p in (lido.get("pessoas") or []) if isinstance(p, dict) and p.get("id")]
    aparelhos = []
    for a in lido.get("aparelhos") or []:
        if not isinstance(a, dict) or not a.get("id") or not a.get("hash"):
            continue
        novo = {"id": str(a["id"]), "nome": str(a.get("nome") or "Aparelho"),
                "perfil": str(a.get("perfil") or "acompanhar"), "hash": str(a["hash"]),
                "criado": a.get("criado"), "de": a.get("de"), "posto": a.get("posto")}
        # Campo que um programa mais novo tenha posto fica; o `visto` e deste PC.
        for chave, valor in a.items():
            if chave not in novo and chave != "visto":
                novo[chave] = copy.deepcopy(valor)
        aparelhos.append(novo)
    return {"pessoas": pessoas, "aparelhos": aparelhos}


def _numero(valor):
    try:
        return float(valor or 0)
    except (TypeError, ValueError):
        return 0.0


class Acesso:
    def __init__(self, caminho, agora=time.time, documento=None, caminho_local=None):
        """`caminho`: o `_aparelhos.json` (documento `pessoas`). `documento`:
        a alca da porta para ele (ponte/base/porta.py), ou None. `caminho_local`:
        o que e so deste PC; padrao `<pasta de caminho>/este-pc/acesso.json`."""
        self._caminho = caminho
        self._agora = agora
        self._doc = documento
        self._caminho_local = caminho_local or os.path.join(os.path.dirname(caminho), "este-pc", "acesso.json")
        # Duas trancas. `_tranca` faz uma gravacao da lista por vez (ler, mudar e
        # gravar); num secundario no modo base ela vai pela rede ao principal.
        # RLock: gravar pela porta avisa quem acompanha a Base, que pode
        # perguntar de novo a este objeto. `_tranca_local` guarda o que e deste
        # PC e a ultima leitura, e e sempre curta: `quem`, que todo pedido
        # chama, nunca espera uma gravacao da lista.
        self._tranca = threading.RLock()
        self._tranca_local = threading.Lock()
        self._erros = {}           # endereco -> [instantes]
        self._local = {"codigos": [], "visto": {}, "intervencao_ate": 0}
        self._partilhado = {"pessoas": [], "aparelhos": []}     # a ultima leitura boa
        self._versao = 0           # sobe a cada gravacao: leitura velha nao entra em _partilhado
        lido = _ler_json(self._caminho_local)
        if isinstance(lido, dict):
            self._local["codigos"] = [c for c in lido.get("codigos") or [] if isinstance(c, dict) and c.get("hash")]
            self._local["visto"] = {str(k): v for k, v in (lido.get("visto") or {}).items()} \
                if isinstance(lido.get("visto"), dict) else {}
            self._local["intervencao_ate"] = _numero(lido.get("intervencao_ate"))
        bruto = self._ler_bruto()
        if _forma_antiga(bruto):
            self._separar(bruto)
        elif bruto is not None:
            self._partilhado = _forma_nova(bruto)

    # -- os dois arquivos -------------------------------------------------------------
    def _ler_bruto(self):
        try:
            if self._doc is not None:
                return self._doc.ler(None)
            return _ler_json(self._caminho)
        except Exception:      # noqa: BLE001 — a leitura nunca derruba quem pergunta
            return None

    def _ler_partilhado(self, para_gravar=False):
        """O documento `pessoas`, na forma nova. Arquivo que existe mas nao
        abre agora (o Windows trocando o arquivo, por exemplo): a ultima
        leitura boa, so para consultar; para gravar, ValueError (gravar em
        cima de uma lista velha desfaria uma revogacao)."""
        versao = self._versao
        bruto = self._ler_bruto()
        if bruto is None:
            if os.path.exists(self._caminho):
                if para_gravar:
                    raise ValueError("não consegui ler a lista de aparelhos agora; tente de novo")
                with self._tranca_local:
                    return copy.deepcopy(self._partilhado)
            return {"pessoas": [], "aparelhos": []}
        novo = _forma_nova(bruto)
        with self._tranca_local:
            if self._versao == versao:
                self._partilhado = copy.deepcopy(novo)
        return novo

    def _gravar_partilhado(self, novo):
        """Pela alca (modo arquivo ou base) ou direto no arquivo. Levanta
        ErroDaBase ou OSError, e nada muda. Chamado com `_tranca`."""
        if self._doc is not None:
            self._doc.gravar(novo)
        else:
            _gravar_json(self._caminho, novo)
        with self._tranca_local:
            self._versao += 1
            self._partilhado = copy.deepcopy(novo)

    def _gravar_local(self):
        """Chamado com `_tranca_local`. False se o disco recusou (fica na
        memoria)."""
        try:
            _gravar_json(self._caminho_local, self._local)
            return True
        except OSError:
            return False

    def _separar(self, antigo):
        """Primeira abertura com a forma antiga: o que e deste PC vai para o
        arquivo local, e so depois o compartilhado vai para a forma nova. Se
        o compartilhado nao gravar, a proxima abertura separa de novo (o local
        junta, nao perde nada)."""
        codigos = [c for c in antigo.get("codigos") or [] if isinstance(c, dict) and c.get("hash")]
        visto = {str(a["id"]): a["visto"] for a in antigo.get("aparelhos") or []
                 if isinstance(a, dict) and a.get("id") and isinstance(a.get("visto"), (int, float))}
        with self._tranca_local:
            conhecidos = {c["hash"] for c in self._local["codigos"]}
            self._local["codigos"] += [copy.deepcopy(c) for c in codigos if c["hash"] not in conhecidos]
            for aparelho_id, instante in visto.items():
                self._local["visto"][aparelho_id] = max(_numero(self._local["visto"].get(aparelho_id)), instante)
            self._local["intervencao_ate"] = max(self._local["intervencao_ate"], _numero(antigo.get("intervencao_ate")))
            local_ok = self._gravar_local()
            novo = _forma_nova(antigo)
            self._partilhado = copy.deepcopy(novo)
        if not local_ok:
            return
        with self._tranca:
            try:
                self._gravar_partilhado(novo)
            except Exception:      # noqa: BLE001 — fica na memoria; a proxima partida tenta de novo
                pass

    # -- codigo de pareamento (so o PC local gera) -----------------------------
    def gerar_codigo(self, perfil):
        if perfil not in PERFIS:
            raise ValueError("perfil desconhecido")
        codigo = "{:06d}".format(secrets.randbelow(1000000))
        with self._tranca_local:
            agora = self._agora()
            self._local["codigos"] = [c for c in self._local["codigos"] if _numero(c.get("expira")) > agora]
            self._local["codigos"].append({"hash": _hash(codigo), "perfil": perfil, "expira": agora + VALIDADE_CODIGO})
            self._gravar_local()
        return codigo

    def parear(self, codigo, nome, endereco="", posto=None):
        """Devolve (token, aparelho) ou levanta ValueError. `posto` so fica
        num aparelho com o perfil pc. O codigo so e gasto depois que o
        aparelho foi gravado."""
        with self._tranca:
            agora = self._agora()
            recentes = [t for t in self._erros.get(endereco, []) if agora - t < 300]
            if len(recentes) >= TENTATIVAS:
                raise ValueError("muitas tentativas erradas. Espere alguns minutos.")
            alvo = _hash(str(codigo).strip())
            with self._tranca_local:
                achado = next((c for c in self._local["codigos"]
                               if _numero(c.get("expira")) > agora and _mesmo(c["hash"], alvo)), None)
            if achado is None:
                self._erros[endereco] = recentes + [agora]
                raise ValueError("código errado ou vencido")
            token = secrets.token_urlsafe(32)
            perfil = achado.get("perfil") if achado.get("perfil") in PERFIS else "acompanhar"
            aparelho = {"id": secrets.token_hex(4), "nome": str(nome or "Aparelho").strip()[:40] or "Aparelho",
                        "perfil": perfil, "hash": _hash(token), "criado": agora, "de": None,
                        "posto": (str(posto)[:40] or None) if posto and perfil == "pc" else None}
            novo = self._ler_partilhado(para_gravar=True)
            novo["aparelhos"].append(aparelho)
            try:
                self._gravar_partilhado(novo)
            except Exception as erro:      # noqa: BLE001 — o codigo continua valendo
                raise ValueError("não consegui guardar o pareamento ({}); tente de novo".format(
                    str(erro) or type(erro).__name__))
            with self._tranca_local:
                self._local["codigos"] = [c for c in self._local["codigos"] if c is not achado]
                self._local["visto"][aparelho["id"]] = agora
                self._gravar_local()
            return token, self._publico(aparelho)

    # -- quem e este pedido --------------------------------------------------------
    def quem(self, token):
        if not token:
            return None
        alvo = _hash(token)
        for a in self._ler_partilhado()["aparelhos"]:
            if _mesmo(a["hash"], alvo):
                with self._tranca_local:
                    agora = self._agora()
                    if agora - _numero(self._local["visto"].get(a["id"])) > 60:
                        # So no arquivo deste PC: o uso frequente nao vira revisao.
                        self._local["visto"][a["id"]] = agora
                        self._gravar_local()
                return self._publico(a)
        return None

    def pode_comandar(self, aparelho):
        if aparelho is None:
            return False
        if aparelho["perfil"] in COMANDAM:
            return True
        if aparelho["perfil"] == "supervisor":
            return self._agora() < _numero(self._local.get("intervencao_ate"))
        return False

    # -- gestao (so o PC local) ----------------------------------------------------
    def liberar_intervencao(self, minutos):
        with self._tranca_local:
            self._local["intervencao_ate"] = self._agora() + max(0, int(minutos)) * 60 if minutos else 0
            self._gravar_local()
            return self._local["intervencao_ate"]

    def revogar(self, aparelho_id):
        """True se o aparelho saiu. False se nao existia ou se nao deu para
        gravar (ele continua pareado)."""
        with self._tranca:
            try:
                novo = self._ler_partilhado(para_gravar=True)
            except ValueError:
                return False
            antes = len(novo["aparelhos"])
            novo["aparelhos"] = [a for a in novo["aparelhos"] if a["id"] != aparelho_id]
            if len(novo["aparelhos"]) == antes:
                return False
            try:
                self._gravar_partilhado(novo)
            except Exception:      # noqa: BLE001
                return False
            with self._tranca_local:
                if self._local["visto"].pop(aparelho_id, None) is not None:
                    self._gravar_local()
            return True

    def mudar_perfil(self, aparelho_id, perfil):
        """Troca o perfil de um aparelho pareado. True se mudou; ValueError
        com perfil desconhecido ou se nao deu para gravar."""
        if perfil not in PERFIS:
            raise ValueError("perfil desconhecido")
        with self._tranca:
            novo = self._ler_partilhado(para_gravar=True)
            alvo = next((a for a in novo["aparelhos"] if a["id"] == aparelho_id), None)
            if alvo is None or alvo["perfil"] == perfil:
                return False
            alvo["perfil"] = perfil
            if perfil != "pc":
                alvo["posto"] = None
            try:
                self._gravar_partilhado(novo)
            except Exception as erro:      # noqa: BLE001
                raise ValueError("não consegui guardar o perfil ({})".format(str(erro) or type(erro).__name__))
            return True

    def retrato(self):
        partilhado = self._ler_partilhado()
        with self._tranca_local:
            agora = self._agora()
            intervencao = self._local.get("intervencao_ate") or 0
            codigos = sum(1 for c in self._local["codigos"] if _numero(c.get("expira")) > agora)
        return {"aparelhos": [self._publico(a) for a in partilhado["aparelhos"]],
                "pessoas": partilhado["pessoas"],
                "codigos_ativos": codigos,
                "intervencao_ate": intervencao if intervencao > agora else None,
                "perfis": PERFIS}

    def _publico(self, a):
        return {"id": a["id"], "nome": a["nome"], "perfil": a["perfil"], "criado": a.get("criado"),
                "visto": self._local["visto"].get(a["id"]), "de": a.get("de"), "posto": a.get("posto")}
