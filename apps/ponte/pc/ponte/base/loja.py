"""A Base no disco: documentos, revisao, diario e desfazer (Alicerce, passo A).

    base/
      <documento>.json           um por documento, na forma de formas.para_json
      <documento>.anterior.json  a versao de antes da ultima gravacao
      segredos.json              {documento: dados} de todos os documentos sensiveis
      _rev.json                  {"id", "rev", "documentos": {nome: rev}, "sensiveis": [nomes]}
      revisoes/AAAA-MM.jsonl     o diario: uma linha por revisao
      revisoes/antes/<rev>-<documento>.json  o documento inteiro de antes, quando
                                             a mudanca nao cabe numa linha
      conflito/AAAA-MM-DD-HHMMSS/  mudancas que so esta copia tinha quando o
                                   principal voltou (guardar_conflito)

Cada gravacao soma um a revisao e escreve uma linha no diario com quem pediu.
O diario nunca guarda valor de segredo: em documento sensivel ficam so os
caminhos; nos outros, `formas.ocultar` tira o valor de todo caminho com nome
de segredo. Desfazer e uma revisao nova com o valor de antes.

Gravacao em dois tempos: primeiro todos os arquivos provisorios (o documento,
a versao anterior e o _rev.json); se qualquer um falhar (disco cheio, pasta
sem permissao), nada e trocado e a gravacao levanta ErroDaBase. So depois os
provisorios vao para o lugar com os.replace, e a linha entra no diario.

Documento que nao abre: a Base usa o .anterior.json e avisa (`avisar`).
Nunca troca um documento que existia por um vazio.

Uma Base por pasta em cada processo: o indice e o diario ficam em memoria e
so esta instancia escreve neles. Testado em _testar_base.py.
"""

import copy
import datetime
import glob
import json
import os
import re
import secrets
import shutil
import tempfile
import threading
import time

from . import formas

IMPORTACAO = {"pessoa": "importação"}
A_MAO = {"pessoa": "arquivo editado à mão"}

_NOME = re.compile(r"[a-z0-9_]{1,60}")
_RESERVADOS = ("segredos",)            # segredos.json e da Base
_ID = re.compile(r"[0-9A-Za-z_\-]{1,64}")
_MES = re.compile(r"(\d{4})-(\d{2})\.jsonl")

MAX_MUDANCAS = 200                     # acima disto a linha leva "inteiro": true
MAX_LINHA = 64 * 1024                  # bytes de uma linha do diario
MESES_DE_DIARIO = 12
LIMITE_DO_PACOTE = 500                 # linhas do diario num pacote de `desde`
PASTA_DE_CONFLITO = "conflito"


class ErroDaBase(ValueError):
    """A Base recusou o pedido ou nao conseguiu gravar. Nada foi gravado."""


class MudouNaBase(ErroDaBase):
    """O documento mudou entre a leitura e a gravacao (`gravar(se_rev=)`)."""


class _Lote:
    """Arquivos provisorios prontos para ir ao lugar juntos.

    `escrever` cria o provisorio na pasta do destino (mesmo disco, para o
    os.replace ser atomico) e levanta OSError se nao der. `trocar` poe todos
    no lugar, na ordem em que foram escritos. `descartar` apaga os que
    sobraram."""

    def __init__(self):
        self._itens = []

    def escrever(self, destino, valor):
        self.escrever_texto(destino, json.dumps(valor, ensure_ascii=False, indent=1))

    def escrever_texto(self, destino, texto):
        descritor, provisorio = tempfile.mkstemp(prefix=".", suffix=".tmp", dir=os.path.dirname(destino))
        self._itens.append((provisorio, destino))
        with os.fdopen(descritor, "w", encoding="utf-8") as arq:
            arq.write(texto)
            arq.flush()
            os.fsync(arq.fileno())

    def trocar(self):
        while self._itens:
            provisorio, destino = self._itens[0]
            os.replace(provisorio, destino)
            self._itens.pop(0)

    def descartar(self):
        for provisorio, _destino in self._itens:
            try:
                os.unlink(provisorio)
            except OSError:
                pass
        self._itens = []


def _carregar(caminho):
    """O JSON do arquivo, conferido: levanta se nao abre, nao e JSON ou nao
    volta pelo `formas.de_json`. "utf-8-sig" aceita o arquivo salvo pelo Bloco
    de Notas (com BOM)."""
    with open(caminho, "r", encoding="utf-8-sig") as arq:
        bruto = json.load(arq)
    formas.de_json(bruto)
    return bruto


def _tipo(valor):
    if isinstance(valor, dict):
        return "dicionário"
    if isinstance(valor, (list, tuple)):
        return "lista"
    if isinstance(valor, bool):
        return "sim/não"
    if isinstance(valor, (int, float)):
        return "número"
    if isinstance(valor, str):
        return "texto"
    if valor is None:
        return "vazio"
    return type(valor).__name__


def _vazio_como(valor):
    """O documento vazio do mesmo tipo (desfazer a criacao), ou None."""
    if isinstance(valor, dict):
        return {}
    if isinstance(valor, list):
        return []
    return None


class Base:
    def __init__(self, pasta, sensiveis=(), validadores=None, agora=time.time, avisar=None):
        """`pasta` e criada se nao existe, com um id novo de 12 hexadecimais.
        `sensiveis`: nomes de documento que ja nascem sensiveis (a lista fica
        guardada no _rev.json). `validadores`: {documento: f(dados) -> dados
        limpos, ou ValueError}. `avisar(texto)` recebe os avisos (documento
        ruim, diario velho apagado, copia de outra origem guardada)."""
        self._pasta = os.path.abspath(pasta)
        self._validadores = dict(validadores or {})
        self._agora = agora
        self._avisar_fora = avisar
        self._avisados = set()
        self._ouvintes = []            # ao_mudar: f(nomes, rev), chamadas fora da tranca
        self._diario = None            # cache das linhas do diario, em ordem de revisao
        self._tranca = threading.Lock()
        with self._tranca:
            for nome in sensiveis:
                self._conferir_nome(nome)
            try:
                os.makedirs(self._caminho_revisoes(), exist_ok=True)
            except OSError as erro:
                raise ErroDaBase("não consegui criar a pasta da Base: {}".format(erro)) from erro
            self._limpar_provisorios()
            self._indice = self._abrir_indice()
            for nome in sorted(set(self._indice["sensiveis"]) | set(sensiveis)):
                self._levar_para_segredos(nome)
            self._limpar_diario_velho()

    # ------------------------------------------------------------------
    # O que se pergunta
    # ------------------------------------------------------------------
    def id(self):
        with self._tranca:
            return self._indice["id"]

    def rev(self):
        with self._tranca:
            return self._indice["rev"]

    def nomes(self):
        with self._tranca:
            return sorted(self._indice["documentos"])

    def sensiveis(self):
        with self._tranca:
            return tuple(self._indice["sensiveis"])

    def revisao_de(self, *documentos):
        """{nome: a ultima revisao que mudou aquele documento, ou 0}."""
        with self._tranca:
            return {nome: self._indice["documentos"].get(nome, 0) for nome in documentos}

    def ler(self, documento):
        """Uma copia do documento, ou None se ele nao existe."""
        with self._tranca:
            self._conferir_nome(documento)
            return self._ler(documento)

    def marca(self, rev=None):
        """A marca (formas.marca_da_linha) da linha do diario da revisao `rev`
        (padrao: a atual), ou None se o diario nao tem essa linha."""
        with self._tranca:
            if rev is None:
                rev = self._indice["rev"]
            linha = self._linha_da_revisao(rev)
            return formas.marca_da_linha(linha) if linha is not None else None

    def _linha_da_revisao(self, rev):
        if not isinstance(rev, int) or isinstance(rev, bool) or rev <= 0:
            return None
        # De tras para frente: quase sempre se pergunta pela revisao atual.
        return next((linha for linha in reversed(self._linhas()) if linha["rev"] == rev), None)

    def revisoes(self, desde=0, limite=500):
        """As linhas do diario depois da revisao `desde`, as `limite` mais
        recentes, em ordem."""
        with self._tranca:
            linhas = [linha for linha in self._linhas() if linha["rev"] > desde]
            if limite is not None:
                linhas = linhas[-limite:] if limite > 0 else []
            return copy.deepcopy(linhas)

    # ------------------------------------------------------------------
    # Gravar
    # ------------------------------------------------------------------
    def gravar(self, documento, dados, quem, se_rev=None):
        """Valida, grava e devolve a revisao. Sem diferenca, nao grava nada e
        devolve a revisao atual. Recusa ou falha de disco: ErroDaBase.

        `se_rev`: so grava se a ultima revisao deste documento ainda e essa
        (0: ele ainda nao existe); senao MudouNaBase. E como o importador nao
        poe um arquivo lido antes por cima de uma gravacao mais nova."""
        with self._tranca:
            if se_rev is not None and self._indice["documentos"].get(documento, 0) != se_rev:
                raise MudouNaBase("o documento '{}' mudou na Base nesse meio-tempo".format(documento))
            antes = self._indice["rev"]
            rev = self._gravar(documento, dados, quem)
        self._emitir([documento], antes, rev)
        return rev

    def mudar(self, documento, caminho, valor, quem):
        """`gravar` de um valor so. Cria os dicionarios que faltam no caminho."""
        with self._tranca:
            antes = self._indice["rev"]
            rev = self._mudar(documento, caminho, valor, quem)
        self._emitir([documento], antes, rev)
        return rev

    def _mudar(self, documento, caminho, valor, quem):
        self._conferir_nome(documento)
        caminho = list(caminho or [])
        if not caminho:
            return self._gravar(documento, valor, quem)
        atual = self._ler(documento)
        novo = copy.deepcopy(atual) if atual is not None else {}
        if not isinstance(novo, dict):
            raise ErroDaBase("o documento '{}' é {}, não dicionário".format(documento, _tipo(novo)))
        alvo = novo
        for chave in caminho[:-1]:
            alvo = self._descer(alvo, chave, documento, caminho)
        self._por(alvo, caminho[-1], copy.deepcopy(valor), documento, caminho)
        return self._gravar(documento, novo, quem)

    def desfazer(self, rev, quem):
        """Revisao nova que repoe o que a revisao `rev` mudou."""
        with self._tranca:
            antes = self._indice["rev"]
            nome, nova = self._desfazer(rev, quem)
        self._emitir([nome], antes, nova)
        return nova

    def ao_mudar(self, fn):
        """`fn(nomes, rev)` depois de cada gravacao que mudou a revisao (gravar,
        mudar, desfazer, aplicar_de_fora), fora da tranca. Excecao de `fn` vira
        aviso e nao desfaz nada."""
        self._ouvintes.append(fn)

    def _emitir(self, nomes, antes, depois, sempre=False):
        if depois == antes and not sempre:
            return
        self.avisar_mudanca(nomes, depois)

    def avisar_mudanca(self, nomes, depois):
        """Chama quem se inscreveu em `ao_mudar` (ver `adiar` em
        aplicar_de_fora)."""
        for fn in list(self._ouvintes):
            try:
                fn(list(nomes), depois)
            except Exception as erro:      # noqa: BLE001
                self._avisar("quem acompanha a Base falhou ({})".format(type(erro).__name__))

    def _desfazer(self, rev, quem):
        try:
            rev = int(rev)
        except (TypeError, ValueError):
            raise ErroDaBase("revisão inválida: {!r}".format(rev))
        linha = next((l for l in self._linhas() if l["rev"] == rev), None)
        if linha is None:
            raise ErroDaBase("a revisão {} não está no diário".format(rev))
        nome = linha.get("documento")
        self._conferir_nome(nome)
        if nome in self._indice["sensiveis"]:
            raise ErroDaBase("o documento '{}' é de segredos: o diário não guarda os valores, "
                             "então não dá para desfazer".format(nome))
        atual = self._ler(nome)
        if linha.get("inteiro"):
            caminho = self._caminho_antes(rev, nome)
            try:
                novo = formas.de_json(_carregar(caminho))
            except (OSError, ValueError, TypeError):
                raise ErroDaBase("a versão de antes da revisão {} não está mais guardada".format(rev))
        else:
            try:
                mudancas = formas.de_json(linha.get("mudancas") or [])
            except (ValueError, TypeError):
                raise ErroDaBase("a linha da revisão {} no diário está estragada".format(rev))
            if any(not isinstance(m, dict) or ("antes" not in m and "depois" not in m) for m in mudancas):
                raise ErroDaBase("a revisão {} mexeu num segredo, e o diário não guarda o valor: "
                                 "não dá para desfazer".format(rev))
            novo = formas.aplicar(atual, formas.inverter(mudancas))
        if novo is None:
            novo = _vazio_como(atual)
            if novo is None:
                raise ErroDaBase("não dá para desfazer a revisão {}".format(rev))
        return nome, self._gravar(nome, novo, quem, desfaz=rev)

    def declarar_sensivel(self, documento):
        """Daqui em diante o documento mora em segredos.json e o diario guarda
        so os caminhos dele. Se ja existe como arquivo comum, o conteudo vai
        para segredos.json, o arquivo e o .anterior saem e o diario antigo
        perde os valores dele."""
        with self._tranca:
            self._conferir_nome(documento)
            self._levar_para_segredos(documento)

    # ------------------------------------------------------------------
    # Copia
    # ------------------------------------------------------------------
    def desde(self, rev, com_segredos=False, de_id=None):
        """O pacote do que mudou depois de `rev`:
        {"id", "rev", "documentos": {nome: dados na forma de para_json},
         "revisoes": [linhas do diario], "sensiveis": [nomes]}.

        Os documentos vao inteiros. Com `de_id` diferente do id desta Base,
        vai tudo, como se `rev` fosse 0. Sem `com_segredos`, os documentos
        sensiveis ficam de fora (so os nomes vao em "sensiveis")."""
        with self._tranca:
            try:
                rev = max(int(rev), 0)
            except (TypeError, ValueError):
                raise ErroDaBase("revisão inválida: {!r}".format(rev))
            if de_id is not None and str(de_id) != self._indice["id"]:
                rev = 0
            sensiveis = set(self._indice["sensiveis"])
            segredos = self._segredos() if com_segredos and sensiveis else {}
            documentos = {}
            for nome, rev_do_documento in sorted(self._indice["documentos"].items()):
                if rev_do_documento <= rev:
                    continue
                if nome in sensiveis:
                    if com_segredos and nome in segredos:
                        documentos[nome] = copy.deepcopy(segredos[nome])
                    continue
                bruto = self._ler_bruto(nome)
                if bruto is not None:
                    documentos[nome] = bruto
            linhas = [linha for linha in self._linhas() if linha["rev"] > rev][-LIMITE_DO_PACOTE:]
            return {"id": self._indice["id"], "rev": self._indice["rev"], "documentos": documentos,
                    "revisoes": copy.deepcopy(linhas), "sensiveis": sorted(sensiveis)}

    def aplicar_de_fora(self, pacote, substituir=False, adiar=None):
        """Grava o pacote que veio do principal (`desde` de la) e devolve a
        revisao daqui.

        Mesmo id e revisao maior: grava os documentos, acrescenta as linhas e
        adota a revisao. Revisao menor ou igual: nada. Id diferente: a pasta
        atual vai para <pasta>/../antes-da-base/copia-<AAAA-MM-DD-HHMMSS>/ e a
        Base recomeca do pacote; uma Base ainda na revisao 0 so adota o id.

        `substituir=True` (a copia divergiu do principal; o pacote e o
        `desde(0)` inteiro): troca tudo pelo pacote mesmo com revisao menor,
        pelo mesmo caminho do id diferente. A pasta conflito/ fica aqui.

        `adiar` (uma lista): em vez de avisar quem acompanha, guarda nela
        (nomes, rev), e quem chamou avisa depois com `avisar_mudanca`, ja sem
        a tranca que estiver segurando."""
        with self._tranca:
            antes, id_antes = self._indice["rev"], self._indice["id"]
            nomes_antes = set(self._indice["documentos"])
            rev = self._aplicar_de_fora(pacote, substituir)
            recomecou = substituir or self._indice["id"] != id_antes
            if recomecou:
                # Tambem os que sumiram: quem le volta ao arquivo de hoje.
                nomes = sorted(nomes_antes | set(self._indice["documentos"]))
            else:
                nomes = sorted(n for n, r in self._indice["documentos"].items() if r > antes)
        # Recomecar pode cair no mesmo numero de revisao com outro conteudo.
        if adiar is None:
            self._emitir(nomes, antes, rev, sempre=recomecou)
        elif rev != antes or recomecou:
            adiar.append((nomes, rev))
        return rev

    def _aplicar_de_fora(self, pacote, substituir=False):
        id_fora, rev_fora, documentos, linhas, sensiveis_fora = self._conferir_pacote(pacote)
        if id_fora != self._indice["id"]:
            if self._indice["rev"] > 0:
                self._guardar_e_recomecar(id_fora)
        elif substituir:
            if self._indice["rev"] > 0:
                self._guardar_e_recomecar(id_fora, divergiu=True)
        elif rev_fora <= self._indice["rev"]:
            return self._indice["rev"]
        for nome in sensiveis_fora:
            self._levar_para_segredos(nome)
        rev_antes = self._indice["rev"]
        indice = copy.deepcopy(self._indice)
        indice["id"], indice["rev"] = id_fora, rev_fora
        rev_de = {}
        for linha in linhas:
            if linha.get("documento") in documentos and linha["rev"] <= rev_fora:
                rev_de[linha["documento"]] = max(rev_de.get(linha["documento"], 0), linha["rev"])
        sensiveis = set(indice["sensiveis"])
        lote = _Lote()
        try:
            segredos_novos = None
            for nome, bruto in sorted(documentos.items()):
                if bruto is None:
                    continue
                if nome in sensiveis:
                    if segredos_novos is None:
                        segredos_novos = dict(self._segredos(para_gravar=True))
                    segredos_novos[nome] = bruto
                else:
                    atual = self._ler_bruto(nome)
                    if atual is not None:
                        lote.escrever(self._caminho_anterior(nome), atual)
                    lote.escrever(self._caminho_documento(nome), bruto)
                indice["documentos"][nome] = max(rev_de.get(nome, rev_fora), 1)
            if segredos_novos is not None:
                self._escrever_segredos(lote, segredos_novos)
            self._escrever_indice(lote, indice)
            lote.trocar()
        except OSError as erro:
            lote.descartar()
            raise ErroDaBase("não consegui gravar a cópia da Base: {}".format(erro)) from erro
        self._indice = indice
        self._acrescentar_ao_diario(sorted((l for l in linhas if rev_antes < l["rev"] <= rev_fora),
                                           key=lambda l: l["rev"]))
        return self._indice["rev"]

    def guardar_conflito(self, pacote):
        """Guarda as mudancas que so esta copia tem, antes de ela ser trocada
        pela do principal (`aplicar_de_fora(pacote, substituir=True)`).

        Sao as linhas do diario daqui cuja marca nao esta nas linhas do
        pacote. So conta o trecho que o pacote traz (ate LIMITE_DO_PACOTE
        linhas): uma linha daqui mais velha que a primeira do pacote conta
        como comum. Grava em <pasta>/conflito/AAAA-MM-DD-HHMMSS/ essas linhas
        (revisoes.jsonl) e a versao daqui de cada documento que elas tocaram
        (<documento>.json), sem documento sensivel. Devolve a pasta, ou None
        se nao havia nada so daqui. Falha de disco: ErroDaBase."""
        if not isinstance(pacote, dict) or not isinstance(pacote.get("revisoes") or [], list):
            raise ErroDaBase("pacote da Base inválido")
        de_la = [linha for linha in (pacote.get("revisoes") or []) if _linha_valida(linha)]
        marcas = {formas.marca_da_linha(linha) for linha in de_la}
        primeira = min((linha["rev"] for linha in de_la), default=None)
        with self._tranca:
            so_daqui = [copy.deepcopy(linha) for linha in self._linhas()
                        if (primeira is None or linha["rev"] >= primeira)
                        and formas.marca_da_linha(linha) not in marcas]
            if not so_daqui:
                return None
            pai = self._caminho(PASTA_DE_CONFLITO)
            carimbo = time.strftime("%Y-%m-%d-%H%M%S", time.localtime(self._agora()))
            pasta, n = os.path.join(pai, carimbo), 2
            while os.path.exists(pasta):
                pasta, n = os.path.join(pai, "{}-{}".format(carimbo, n)), n + 1
            lote = _Lote()
            try:
                os.makedirs(pasta)
                lote.escrever_texto(os.path.join(pasta, "revisoes.jsonl"),
                                    "".join(json.dumps(linha, ensure_ascii=False) + "\n" for linha in so_daqui))
                for nome in sorted({linha["documento"] for linha in so_daqui}):
                    if nome in self._indice["sensiveis"] or not _NOME.fullmatch(nome) or nome.startswith("_") \
                            or nome in _RESERVADOS:
                        continue
                    bruto = self._ler_bruto_comum(nome)
                    if bruto is not None:
                        lote.escrever(os.path.join(pasta, nome + ".json"), bruto)
                lote.trocar()
            except OSError as erro:
                lote.descartar()
                shutil.rmtree(pasta, ignore_errors=True)
                raise ErroDaBase("não consegui guardar as mudanças só deste PC: {}".format(erro)) from erro
            return pasta

    # ------------------------------------------------------------------
    # Por dentro (tudo daqui para baixo roda com a tranca na mao)
    # ------------------------------------------------------------------
    def _caminho(self, nome):
        return os.path.join(self._pasta, nome)

    def _caminho_documento(self, documento):
        return self._caminho(documento + ".json")

    def _caminho_anterior(self, documento):
        return self._caminho(documento + ".anterior.json")

    def _caminho_revisoes(self):
        return self._caminho("revisoes")

    def _caminho_antes(self, rev, documento):
        return os.path.join(self._caminho_revisoes(), "antes", "{}-{}.json".format(rev, documento))

    def _conferir_nome(self, nome):
        if (not isinstance(nome, str) or not _NOME.fullmatch(nome) or nome.startswith("_")
                or nome in _RESERVADOS):
            raise ErroDaBase("nome de documento inválido: {!r}".format(nome))

    def _avisar(self, texto):
        if self._avisar_fora is None:
            print("  AVISO: [base] {}".format(texto))
            return
        try:
            self._avisar_fora(texto)
        except Exception:
            pass    # quem recebe o aviso nunca derruba a Base

    def _avisar_uma_vez(self, caminho, texto):
        """O mesmo arquivo ruim avisa uma vez, ate ele mudar."""
        try:
            estado = os.stat(caminho)
            assinatura = (estado.st_mtime_ns, estado.st_size)
        except OSError:
            assinatura = None
        if (caminho, assinatura) in self._avisados:
            return
        self._avisados.add((caminho, assinatura))
        self._avisar(texto)

    def _carregar_com_reserva(self, rotulo, principal, reserva, avisar_se_falta=False):
        """O JSON de `principal`, ou o de `reserva` (a versao anterior) se o
        principal nao abrir. None se nenhum dos dois abre."""
        problema = None
        try:
            return _carregar(principal)
        except FileNotFoundError:
            if avisar_se_falta:
                problema = "sumiu"
        except (OSError, ValueError, TypeError) as erro:
            problema = "não abre ({})".format(type(erro).__name__)
        try:
            bruto = _carregar(reserva)
        except (OSError, ValueError, TypeError):
            bruto = None
        if bruto is not None:
            self._avisar_uma_vez(principal, "{} {}; usando a versão anterior".format(rotulo, problema or "sumiu"))
            return bruto
        if problema:
            self._avisar_uma_vez(principal, "{} {}, e a versão anterior também não abre".format(rotulo, problema))
        return None

    # --- indice ---------------------------------------------------------
    def _abrir_indice(self):
        principal, reserva = self._caminho("_rev.json"), self._caminho("_rev.anterior.json")
        bruto = self._carregar_com_reserva("_rev.json", principal, reserva)
        indice = self._indice_valido(bruto)
        if indice is not None:
            return indice
        indice = self._reconstruir_indice()
        if bruto is not None or os.path.exists(principal) or indice["documentos"]:
            self._avisar("o _rev.json não abre: índice refeito a partir do diário e dos arquivos, "
                         "com uma identidade nova (as cópias vão recomeçar)")
        lote = _Lote()
        try:
            self._escrever_indice(lote, indice, com_anterior=False)
            lote.trocar()
        except OSError as erro:
            lote.descartar()
            raise ErroDaBase("não consegui criar o _rev.json da Base: {}".format(erro)) from erro
        return indice

    @staticmethod
    def _indice_valido(bruto):
        if not isinstance(bruto, dict):
            return None
        id_, rev = bruto.get("id"), bruto.get("rev")
        documentos, sensiveis = bruto.get("documentos"), bruto.get("sensiveis", [])
        if (not isinstance(id_, str) or not _ID.fullmatch(id_) or not isinstance(rev, int) or isinstance(rev, bool)
                or rev < 0 or not isinstance(documentos, dict) or not isinstance(sensiveis, list)):
            return None
        if not all(isinstance(n, str) and isinstance(r, int) and not isinstance(r, bool) for n, r in documentos.items()):
            return None
        return {"id": id_, "rev": rev, "documentos": dict(documentos),
                "sensiveis": sorted({n for n in sensiveis if isinstance(n, str)})}

    def _reconstruir_indice(self):
        linhas = self._linhas()
        rev = max((l["rev"] for l in linhas), default=0)
        documentos = {}
        for linha in linhas:
            if isinstance(linha.get("documento"), str):
                documentos[linha["documento"]] = max(documentos.get(linha["documento"], 0), linha["rev"])
        nomes = []
        for caminho in glob.glob(os.path.join(glob.escape(self._pasta), "*.json")):
            nome = os.path.basename(caminho)[:-len(".json")]
            if not nome.endswith(".anterior") and _NOME.fullmatch(nome) and not nome.startswith("_") \
                    and nome not in _RESERVADOS:
                nomes.append(nome)
        segredos = self._segredos()
        nomes += [n for n in segredos if isinstance(n, str) and _NOME.fullmatch(n)]
        if nomes and rev == 0:
            rev = 1
        for nome in nomes:
            documentos.setdefault(nome, rev)
        return {"id": secrets.token_hex(6), "rev": rev, "documentos": documentos,
                "sensiveis": sorted(n for n in segredos if isinstance(n, str))}

    def _escrever_indice(self, lote, indice, com_anterior=True):
        if com_anterior:
            lote.escrever(self._caminho("_rev.anterior.json"), self._indice)
        lote.escrever(self._caminho("_rev.json"), indice)

    # --- documentos -----------------------------------------------------
    def _segredos(self, para_gravar=False):
        """{documento: dados} de segredos.json. Para gravar, segredos.json que
        existe e nao abre e ErroDaBase: gravar por cima perderia os outros."""
        principal, reserva = self._caminho("segredos.json"), self._caminho("segredos.anterior.json")
        guardados = any(n in self._indice_ou_vazio()["documentos"] for n in self._indice_ou_vazio()["sensiveis"])
        bruto = self._carregar_com_reserva("segredos.json", principal, reserva, avisar_se_falta=guardados)
        if isinstance(bruto, dict):
            return bruto
        if para_gravar and (os.path.exists(principal) or os.path.exists(reserva)):
            raise ErroDaBase("segredos.json não abre: nada foi gravado, para não perder os outros segredos")
        return {}

    def _indice_ou_vazio(self):
        return getattr(self, "_indice", None) or {"documentos": {}, "sensiveis": []}

    def _escrever_segredos(self, lote, segredos_novos):
        atuais = self._segredos()
        if atuais:
            lote.escrever(self._caminho("segredos.anterior.json"), atuais)
        lote.escrever(self._caminho("segredos.json"), segredos_novos)

    def _ler_bruto_comum(self, documento):
        return self._carregar_com_reserva("o documento '{}'".format(documento), self._caminho_documento(documento),
                                          self._caminho_anterior(documento),
                                          avisar_se_falta=documento in self._indice["documentos"])

    def _ler_bruto(self, documento):
        """O documento na forma de para_json (como esta no disco), ou None."""
        if documento in self._indice["sensiveis"]:
            return copy.deepcopy(self._segredos().get(documento))
        return self._ler_bruto_comum(documento)

    def _ler(self, documento):
        bruto = self._ler_bruto(documento)
        if bruto is None:
            return None
        try:
            return formas.de_json(bruto)
        except (ValueError, TypeError):
            self._avisar("o documento '{}' está estragado em segredos.json".format(documento))
            return None

    def _validar(self, documento, dados, atual):
        validador = self._validadores.get(documento)
        if validador is not None:
            try:
                return validador(copy.deepcopy(dados))
            except Exception as erro:
                raise ErroDaBase("o documento '{}' não passou na validação: {}".format(documento, erro)) from erro
        if atual is not None and _tipo(atual) != _tipo(dados):
            raise ErroDaBase("o documento '{}' era {} e viraria {}: nada foi gravado".format(
                documento, _tipo(atual), _tipo(dados)))
        return dados

    def _gravar(self, documento, dados, quem, desfaz=None):
        self._conferir_nome(documento)
        atual_bruto = self._ler_bruto(documento)
        atual = None
        if atual_bruto is not None:
            try:
                atual = formas.de_json(atual_bruto)
            except (ValueError, TypeError):
                atual_bruto = None
        dados = self._validar(documento, dados, atual)
        try:
            novo_bruto = formas.para_json(dados)
        except TypeError as erro:
            raise ErroDaBase("o documento '{}' tem um valor que a Base não guarda: {}".format(documento, erro)) from erro
        novo = formas.de_json(novo_bruto)
        if atual is None:
            if isinstance(novo, dict) and novo:
                mudancas = formas.diferencas({}, novo)
            else:
                mudancas = [{"caminho": [], "depois": novo}]
        else:
            mudancas = formas.diferencas(atual, novo)
            if not mudancas:
                return self._indice["rev"]
        return self._registrar(documento, atual_bruto, novo_bruto, mudancas, quem, desfaz)

    def _registrar(self, documento, atual_bruto, novo_bruto, mudancas, quem, desfaz):
        """Grava a revisao nova: arquivos em dois tempos, depois o diario."""
        sensivel = documento in self._indice["sensiveis"]
        rev = self._indice["rev"] + 1
        linha = {"rev": rev, "quando": self._quando(), "quem": self._quem(quem), "documento": documento}
        if desfaz is not None:
            linha["desfaz"] = desfaz
        if sensivel:
            visiveis = [{"caminho": m["caminho"]} for m in mudancas]
        else:
            visiveis = formas.ocultar(mudancas)
        linha["mudancas"] = formas.para_json(visiveis)
        inteiro = (len(mudancas) > MAX_MUDANCAS
                   or len(json.dumps(linha, ensure_ascii=False).encode("utf-8")) > MAX_LINHA)
        if inteiro:
            del linha["mudancas"]
            linha["inteiro"] = True
        indice = copy.deepcopy(self._indice)
        indice["rev"] = rev
        indice["documentos"][documento] = rev
        lote = _Lote()
        try:
            if inteiro and not sensivel:
                # Documento de segredos nunca vai para revisoes/antes: o
                # desfazer dele nao existe, e o segredo nao sai de segredos.json.
                os.makedirs(os.path.dirname(self._caminho_antes(rev, documento)), exist_ok=True)
                lote.escrever(self._caminho_antes(rev, documento), atual_bruto)
            if sensivel:
                segredos_novos = dict(self._segredos(para_gravar=True))
                segredos_novos[documento] = novo_bruto
                self._escrever_segredos(lote, segredos_novos)
            else:
                if atual_bruto is not None:
                    lote.escrever(self._caminho_anterior(documento), atual_bruto)
                lote.escrever(self._caminho_documento(documento), novo_bruto)
            self._escrever_indice(lote, indice)
            lote.trocar()
        except OSError as erro:
            lote.descartar()
            raise ErroDaBase("não consegui gravar o documento '{}' na Base: {}".format(documento, erro)) from erro
        self._indice = indice
        self._acrescentar_ao_diario([linha])
        return rev

    def _quem(self, quem):
        if quem is None:
            return {"pessoa": None}
        try:
            return formas.para_json(quem)
        except TypeError:
            return {"pessoa": str(quem)[:120]}

    def _quando(self):
        return datetime.datetime.fromtimestamp(self._agora()).astimezone().isoformat(timespec="seconds")

    def _descer(self, alvo, chave, documento, caminho):
        if isinstance(alvo, dict):
            proximo = alvo.get(chave)
            if proximo is None:
                proximo = alvo[chave] = {}
            if isinstance(proximo, (dict, list)):
                return proximo
        elif isinstance(alvo, list) and isinstance(chave, int) and -len(alvo) <= chave < len(alvo):
            if isinstance(alvo[chave], (dict, list)):
                return alvo[chave]
        raise ErroDaBase("o caminho {} do documento '{}' não existe".format(formas.texto_do_caminho(caminho), documento))

    def _por(self, alvo, chave, valor, documento, caminho):
        if isinstance(alvo, dict):
            alvo[chave] = valor
        elif isinstance(alvo, list) and isinstance(chave, int) and -len(alvo) <= chave < len(alvo):
            alvo[chave] = valor
        else:
            raise ErroDaBase("o caminho {} do documento '{}' não existe".format(
                formas.texto_do_caminho(caminho), documento))

    # --- sensiveis ------------------------------------------------------
    def _levar_para_segredos(self, documento):
        """Marca o documento como sensivel e tira o arquivo comum dele, se
        houver. Sem efeito se ja esta tudo no lugar."""
        ja = documento in self._indice["sensiveis"]
        arquivos = [c for c in (self._caminho_documento(documento), self._caminho_anterior(documento))
                    if os.path.exists(c)]
        if ja and not arquivos:
            return
        indice = copy.deepcopy(self._indice)
        indice["sensiveis"] = sorted(set(indice["sensiveis"]) | {documento})
        lote = _Lote()
        try:
            if arquivos:
                bruto = self._ler_bruto_comum(documento)
                segredos = self._segredos(para_gravar=True)
                if bruto is not None and (not ja or documento not in segredos):
                    segredos_novos = dict(segredos)
                    segredos_novos[documento] = bruto
                    self._escrever_segredos(lote, segredos_novos)
                    indice["documentos"].setdefault(documento, max(indice["rev"], 1))
            self._escrever_indice(lote, indice)
            lote.trocar()
        except OSError as erro:
            lote.descartar()
            raise ErroDaBase("não consegui guardar o documento '{}' em segredos.json: {}".format(documento, erro)) from erro
        self._indice = indice
        for caminho in arquivos:
            try:
                os.remove(caminho)
            except FileNotFoundError:
                pass
            except OSError as erro:
                self._avisar("não consegui apagar {}: {}".format(os.path.basename(caminho), erro))
        if arquivos:
            self._apagar_valores_do_diario(documento)

    def _apagar_valores_do_diario(self, documento):
        """Tira "antes" e "depois" das linhas de `documento` no diario e apaga
        as versoes inteiras dele em revisoes/antes/."""
        for caminho in sorted(glob.glob(os.path.join(glob.escape(self._caminho_revisoes()), "*.jsonl"))):
            try:
                with open(caminho, "r", encoding="utf-8-sig") as arq:
                    textos = arq.read().splitlines()
            except OSError as erro:
                self._avisar("não consegui limpar o diário {}: {}".format(os.path.basename(caminho), erro))
                continue
            mudou, saida = False, []
            for texto in textos:
                try:
                    linha = json.loads(texto)
                except ValueError:
                    saida.append(texto)
                    continue
                if isinstance(linha, dict) and linha.get("documento") == documento \
                        and isinstance(linha.get("mudancas"), list):
                    limpas = [{"caminho": m.get("caminho")} if isinstance(m, dict) else m for m in linha["mudancas"]]
                    if limpas != linha["mudancas"]:
                        linha["mudancas"] = limpas
                        texto = json.dumps(linha, ensure_ascii=False)
                        mudou = True
                saida.append(texto)
            if mudou:
                lote = _Lote()
                try:
                    lote.escrever_texto(caminho, "".join(t + "\n" for t in saida))
                    lote.trocar()
                except OSError as erro:
                    lote.descartar()
                    self._avisar("não consegui limpar o diário {}: {}".format(os.path.basename(caminho), erro))
        padrao = os.path.join(glob.escape(os.path.join(self._caminho_revisoes(), "antes")), "*-{}.json".format(documento))
        for caminho in glob.glob(padrao):
            try:
                os.remove(caminho)
            except OSError:
                pass
        self._diario = None

    # --- diario ---------------------------------------------------------
    def _linhas(self):
        """Todas as linhas do diario, em ordem de revisao (guardadas em
        memoria: so esta instancia escreve no diario)."""
        if self._diario is None:
            linhas = []
            for caminho in sorted(glob.glob(os.path.join(glob.escape(self._caminho_revisoes()), "*.jsonl"))):
                try:
                    with open(caminho, "r", encoding="utf-8-sig") as arq:
                        textos = arq.read().splitlines()
                except OSError:
                    continue
                for texto in textos:
                    try:
                        linha = json.loads(texto)
                    except ValueError:
                        continue    # linha cortada por uma queda de energia
                    if _linha_valida(linha):
                        linhas.append(linha)
            linhas.sort(key=lambda l: l["rev"])
            self._diario = linhas
        return self._diario

    def _acrescentar_ao_diario(self, linhas):
        if not linhas:
            return
        mes = time.strftime("%Y-%m", time.localtime(self._agora()))
        caminho = os.path.join(self._caminho_revisoes(), mes + ".jsonl")
        try:
            os.makedirs(self._caminho_revisoes(), exist_ok=True)
            with open(caminho, "a", encoding="utf-8") as arq:
                for linha in linhas:
                    arq.write(json.dumps(linha, ensure_ascii=False) + "\n")
                arq.flush()
                os.fsync(arq.fileno())
        except OSError as erro:
            # A revisao ja esta gravada; so a linha do diario se perdeu.
            self._avisar("não consegui escrever no diário da Base: {}".format(erro))
            self._diario = None
            return
        if self._diario is not None:
            self._diario.extend(copy.deepcopy(linhas))
            self._diario.sort(key=lambda l: l["rev"])

    def _limpar_diario_velho(self):
        agora = time.localtime(self._agora())
        este_mes = agora.tm_year * 12 + agora.tm_mon - 1
        for caminho in glob.glob(os.path.join(glob.escape(self._caminho_revisoes()), "*.jsonl")):
            casado = _MES.fullmatch(os.path.basename(caminho))
            if not casado:
                continue
            mes = int(casado.group(1)) * 12 + int(casado.group(2)) - 1
            if este_mes - mes > MESES_DE_DIARIO:
                try:
                    os.remove(caminho)
                    self._diario = None
                    self._avisar("diário de {} apagado: tinha mais de {} meses".format(
                        os.path.basename(caminho)[:-len(".jsonl")], MESES_DE_DIARIO))
                except OSError:
                    pass
        limite = self._agora() - (MESES_DE_DIARIO * 31 * 86400)
        for caminho in glob.glob(os.path.join(glob.escape(os.path.join(self._caminho_revisoes(), "antes")), "*.json")):
            try:
                if os.path.getmtime(caminho) < limite:
                    os.remove(caminho)
            except OSError:
                pass

    def _limpar_provisorios(self):
        """Provisorios que uma queda de energia deixou no meio do caminho."""
        for pasta in (self._pasta, self._caminho_revisoes(), os.path.join(self._caminho_revisoes(), "antes")):
            for caminho in glob.glob(os.path.join(glob.escape(pasta), ".*.tmp")):
                try:
                    os.remove(caminho)
                except OSError:
                    pass

    # --- copia ----------------------------------------------------------
    def _conferir_pacote(self, pacote):
        if not isinstance(pacote, dict):
            raise ErroDaBase("pacote da Base inválido")
        id_fora, rev_fora = pacote.get("id"), pacote.get("rev")
        if not isinstance(id_fora, str) or not _ID.fullmatch(id_fora):
            raise ErroDaBase("pacote da Base sem identidade válida")
        if not isinstance(rev_fora, int) or isinstance(rev_fora, bool) or rev_fora < 0:
            raise ErroDaBase("pacote da Base sem revisão válida")
        documentos = pacote.get("documentos") or {}
        linhas = pacote.get("revisoes") or []
        sensiveis = pacote.get("sensiveis") or []
        if not isinstance(documentos, dict) or not isinstance(linhas, list) or not isinstance(sensiveis, list):
            raise ErroDaBase("pacote da Base com formato inválido")
        for nome in list(documentos) + list(sensiveis):
            self._conferir_nome(nome)
        for nome, bruto in documentos.items():
            try:
                formas.de_json(bruto)
            except (ValueError, TypeError):
                raise ErroDaBase("o documento '{}' do pacote está estragado".format(nome))
        return id_fora, rev_fora, documentos, [l for l in linhas if _linha_valida(l)], sensiveis

    def _guardar_e_recomecar(self, id_novo, divergiu=False):
        """A Base daqui e de outra origem (ou divergiu do principal): guarda a
        pasta inteira em antes-da-base/ e recomeca vazia, com o id de la. A
        pasta conflito/ volta para ca: e onde se procura o que so daqui
        tinha."""
        pai = os.path.join(os.path.dirname(self._pasta), "antes-da-base")
        carimbo = time.strftime("%Y-%m-%d-%H%M%S", time.localtime(self._agora()))
        destino, n = os.path.join(pai, "copia-" + carimbo), 2
        while os.path.exists(destino):
            destino, n = os.path.join(pai, "copia-{}-{}".format(carimbo, n)), n + 1
        try:
            os.makedirs(pai, exist_ok=True)
            shutil.move(self._pasta, destino)
            os.makedirs(self._caminho_revisoes(), exist_ok=True)
        except OSError as erro:
            raise ErroDaBase("não consegui guardar a cópia antiga da Base: {}".format(erro)) from erro
        conflitos = os.path.join(destino, PASTA_DE_CONFLITO)
        if os.path.isdir(conflitos):
            try:
                shutil.move(conflitos, self._caminho(PASTA_DE_CONFLITO))
            except OSError as erro:
                self._avisar("as mudanças em conflito ficaram em {}: {}".format(conflitos, erro))
        self._indice = {"id": id_novo, "rev": 0, "documentos": {}, "sensiveis": list(self._indice["sensiveis"])}
        self._diario = None
        self._avisados.clear()
        lote = _Lote()
        try:
            self._escrever_indice(lote, self._indice, com_anterior=False)
            lote.trocar()
        except OSError as erro:
            lote.descartar()
            raise ErroDaBase("não consegui recomeçar a Base: {}".format(erro)) from erro
        if divergiu:
            self._avisar("a Base deste PC divergiu do principal: a cópia antiga foi guardada em {}".format(destino))
        else:
            self._avisar("a Base deste PC era de outra origem: a cópia antiga foi guardada em {}".format(destino))


def _linha_valida(linha):
    return (isinstance(linha, dict) and isinstance(linha.get("rev"), int) and not isinstance(linha.get("rev"), bool)
            and isinstance(linha.get("documento"), str))
