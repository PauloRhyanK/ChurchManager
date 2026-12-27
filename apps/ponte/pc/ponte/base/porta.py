"""A porta da Base (Alicerce, passo B).

Fica entre cada modulo da Ponte e os seus dados. Para cada documento do
catalogo ela le e grava:

    arquivo  pelo arquivo de hoje (o comportamento do passo A: o importador
             leva a mudanca para a Base no PC principal);
    base     pela Base. A Base e a fonte, o arquivo antigo vira espelho (e por
             ele que da para voltar atras sem perder nada) e cada mudanca,
             inclusive a copia que chega do principal, avisa o modulo.

O modo de cada documento sai da marca do catalogo (`vale`), que o
maquina.yaml liga (`base_valendo`) ou desliga (`base_arquivo`, que sempre
vence) por PC. `config` e `chegada`, YAML escritos a mao com comentarios,
ficam sempre no arquivo neste passo. Num PC secundario um documento com
`onde="principal"` tambem: o config.yaml de um secundario e o do posto dele.

Num secundario, gravar no modo base manda ao principal so o que mudou
(`encaminhar`, ponte/base/copia.py) e devolve a revisao depois que a copia
volta.

A porta nasce sem Base (tudo no arquivo), para os modulos que o app.py cria
ao ser importado; `ligar` entrega a Base depois da partida, e as alcas ja
entregues passam a usa-la sem ser recriadas.
"""

import copy
import json
import os
import threading

import yaml

from ponte.base import catalogo, conferir, formas, importar
from ponte.base.loja import ErroDaBase

SO_ARQUIVO = ("config", "chegada")
SEM_AUTOR = {"pessoa": None, "aparelho": "a própria Ponte", "posto": None}


class Porta:
    def __init__(self, raiz, caminhos=None, registrar=None):
        """`raiz`: a pasta de dados. `caminhos` ({origem: caminho absoluto})
        troca o arquivo de um documento, como no importador (o config.yaml do
        PONTE_CONFIG). `registrar(o_que, **campos)` recebe as revisoes que a
        porta grava e os avisos."""
        self._raiz = raiz
        self._caminhos = dict(caminhos or {})
        self._registrar = registrar
        self._tranca = threading.Lock()
        self._base = None
        self._principal = True
        self._valendo = ()
        self._arquivo = ()
        self._encaminhar = None
        self._quem_agora = None
        self._memoria = {}          # nome -> dados lidos da Base (modo base)
        self._geracao = 0           # sobe a cada mudanca: leitura velha nao entra na memoria
        self._escritores = {}       # nome -> fn(caminho, dados)
        self._ouvintes = {}         # nome -> [fn()]
        self._ouvidas = set()       # id das Bases em que a porta ja se inscreveu
        # Um espelho por vez, sempre com o que a Base tem agora. Com ela na mao
        # nenhum modulo e avisado.
        self._tranca_do_espelho = threading.Lock()
        self._espelhado = {}        # nome -> revisoes do documento que o arquivo ja tem

    # -- ligar ---------------------------------------------------------------------
    def ligar(self, base, principal, valendo=(), arquivo=(), encaminhar=None, quem_agora=None):
        """Liga (ou troca) a Base. `valendo`/`arquivo`: nomes de documento, ou
        "todos". `encaminhar(nome, mudancas, rev_da_copia, quem) -> rev` so num
        secundario. `quem_agora()` da o autor quando quem grava nao diz."""
        espelhado = {doc.nome: _versao(base, doc.nome) for doc in catalogo.do_destino("base")} if base else {}
        with self._tranca_do_espelho:
            self._espelhado = espelhado
        with self._tranca:
            self._base = base
            self._principal = bool(principal)
            self._valendo = tuple(valendo or ())
            self._arquivo = tuple(arquivo or ())
            self._encaminhar = encaminhar
            self._quem_agora = quem_agora
            self._memoria.clear()
            self._geracao += 1
            inscrever = base is not None and id(base) not in self._ouvidas
            if inscrever:
                self._ouvidas.add(id(base))
        if inscrever:
            base.ao_mudar(lambda nomes, rev, b=base: self._mudou(b, nomes, rev))

    # -- modo ------------------------------------------------------------------------
    def modo(self, nome):
        """"base" ou "arquivo" (ver a explicacao no topo)."""
        doc = catalogo.documento(nome)
        with self._tranca:
            base, principal = self._base, self._principal
            valendo, arquivo = self._valendo, self._arquivo
        if base is None or doc is None or doc.destino != "base" or doc.nome in SO_ARQUIVO:
            return "arquivo"
        if not (doc.vale == "base" or nome in valendo or "todos" in valendo):
            return "arquivo"
        if nome in arquivo or "todos" in arquivo:
            return "arquivo"
        if not principal and doc.onde != "todos":
            return "arquivo"
        return "base"

    def modos(self):
        """{nome: modo} de todo documento de destino base."""
        return {doc.nome: self.modo(doc.nome) for doc in catalogo.do_destino("base")}

    # -- ler e gravar ----------------------------------------------------------------
    def ler(self, nome, padrao=None):
        """Uma copia do documento, ou uma copia de `padrao` se ele nao existe
        ou nao abre."""
        if self.modo(nome) != "base":
            dados = self._ler_arquivo(nome)
            return copy.deepcopy(padrao) if dados is None else dados
        with self._tranca:
            if nome in self._memoria:
                return copy.deepcopy(self._memoria[nome])
            base, geracao = self._base, self._geracao
        dados = conferir.documento_com_segredos(base, nome)
        if dados is None:
            # Documento que a Base ainda nao tem: o arquivo de hoje vale.
            dados = self._ler_arquivo(nome)
        if dados is None:
            return copy.deepcopy(padrao)
        with self._tranca:
            if self._geracao == geracao and self._base is base:
                self._memoria[nome] = copy.deepcopy(dados)
        return dados

    def gravar(self, nome, dados, quem=None):
        """Modo arquivo: grava o arquivo e devolve None. Modo base: grava na
        Base (no principal) ou manda ao principal (num secundario) e devolve a
        revisao. Recusa da Base ou principal fora: ErroDaBase, e nada muda."""
        if self.modo(nome) != "base":
            self._escrever_arquivo(nome, dados)
            return None
        with self._tranca:
            base, principal, encaminhar = self._base, self._principal, self._encaminhar
        quem = copy.deepcopy(quem) if quem else self._autor()
        if principal:
            importar.gravar_com_segredos(base, catalogo.documento(nome), nome, copy.deepcopy(dados), quem)
            rev = base.rev()
            self._anotar("revisão da Base", documento=nome, rev=rev, quem=quem)
            return rev
        atual = conferir.documento_com_segredos(base, nome)
        mudancas = formas.diferencas(atual, copy.deepcopy(dados))
        if not mudancas:
            return base.rev()
        if encaminhar is None:
            raise ErroDaBase("este PC ainda não grava pela Base")
        rev = encaminhar(nome, mudancas, base.rev(), quem)
        with self._tranca:      # a copia pode ter voltado por outra linha
            self._geracao += 1
            self._memoria.pop(nome, None)
        return rev

    def escritor(self, nome, fn):
        """`fn(caminho, dados)` grava o arquivo deste documento (no modo
        arquivo e no espelho). Sem escritor: JSON ou YAML padrao."""
        with self._tranca:
            self._escritores[nome] = fn

    def ao_mudar(self, nome, fn):
        """`fn()` quando a Base muda este documento no modo base: gravacao
        daqui, desfazer, edicao a mao levada pelo importador ou copia vinda do
        principal. Excecao de `fn` vai ao registro e nao desfaz nada."""
        with self._tranca:
            self._ouvintes.setdefault(nome, []).append(fn)

    def documento(self, nome):
        return Alca(self, nome)

    def materializar(self, sobrescrever=False, exceto=()):
        """Grava o arquivo de cada documento que a Base tem e que vale neste PC
        (num secundario, so os de `onde="todos"` e nunca segredos). Sem
        `sobrescrever`, so os arquivos que ainda nao existem. Os nomes gravados.
        Documento de origem com `*` (os tokens do YouTube) fica de fora."""
        with self._tranca:
            base, principal = self._base, self._principal
        if base is None:
            return []
        feitos = []
        for doc in catalogo.CATALOGO:
            if doc.destino not in ("base", "segredos") or "*" in doc.origem or doc.nome in exceto:
                continue
            if not principal and (doc.destino == "segredos" or doc.onde != "todos"):
                continue
            if doc.destino == "base":
                dados = conferir.documento_com_segredos(base, doc.nome)
            else:
                dados = base.ler(doc.nome)
            if dados is None:
                continue
            if not sobrescrever and os.path.exists(self._caminho(doc)):
                continue
            self._escrever_arquivo(doc.nome, dados)
            feitos.append(doc.nome)
        return feitos

    def avisar(self, nomes):
        """Chama `ao_mudar` destes documentos em qualquer modo: para quando o
        arquivo foi trocado por fora do modulo, como a Base que veio no
        instalador (`materializar`). Excecao de um ouvinte vai ao registro."""
        for nome in nomes:
            with self._tranca:
                self._memoria.pop(nome, None)
                ouvintes = list(self._ouvintes.get(nome, ()))
            for fn in ouvintes:
                try:
                    fn()
                except Exception as erro:      # noqa: BLE001
                    self._anotar("módulo não recarregou a Base", nivel="aviso", documento=nome,
                                 erro=type(erro).__name__)

    # -- por dentro --------------------------------------------------------------------
    def _mudou(self, base, nomes, rev):
        """Ouvinte da Base: apaga a memoria, grava o espelho e avisa os
        modulos de cada documento mudado que esta no modo base."""
        with self._tranca:
            if base is not self._base:
                return
            self._geracao += 1
        vistos = []
        for nome in nomes:
            if nome.endswith(importar.SUFIXO_SEGREDOS):
                nome = nome[:-len(importar.SUFIXO_SEGREDOS)]
            if nome not in vistos and catalogo.documento(nome) is not None:
                vistos.append(nome)
        for nome in vistos:
            with self._tranca:
                self._memoria.pop(nome, None)
                ouvintes = list(self._ouvintes.get(nome, ()))
            if self.modo(nome) != "base":
                continue
            with self._tranca_do_espelho:
                self._espelhar(base, nome)
            for fn in ouvintes:
                try:
                    fn()
                except Exception as erro:      # noqa: BLE001
                    self._anotar("módulo não recarregou a Base", nivel="aviso", documento=nome,
                                 erro=type(erro).__name__)

    def _espelhar(self, base, nome):
        """O arquivo de `nome` igual ao que a Base tem agora. False se nao
        gravou. Com `_tranca_do_espelho` na mao."""
        try:
            versao = _versao(base, nome)
            dados = conferir.documento_com_segredos(base, nome)
            if dados is not None and self._ler_arquivo(nome) != dados:
                self._escrever_arquivo(nome, dados)
        except Exception as erro:      # noqa: BLE001
            self._anotar("espelho da Base não gravado", nivel="aviso", documento=nome,
                         erro=type(erro).__name__)
            return False
        self._espelhado[nome] = versao
        return True

    def espelho_em_dia(self, nome):
        """Para o importador, antes de ler o arquivo de um documento no modo
        base: as revisoes da Base que o arquivo ja tem ({documento: rev}, para
        `gravar(se_rev=)`), ou None se o espelho esta atrasado e nao grava.
        Sem isto, um espelho velho pareceria uma edicao a mao."""
        with self._tranca:
            base = self._base
        with self._tranca_do_espelho:
            if self._espelhado.get(nome) != _versao(base, nome) and not self._espelhar(base, nome):
                return None
            return dict(self._espelhado[nome])

    def _caminho(self, doc):
        return self._caminhos.get(doc.origem) or os.path.join(self._raiz, *doc.origem.split("/"))

    def _ler_arquivo(self, nome):
        doc = catalogo.documento(nome)
        if doc is None or "*" in doc.origem:
            return None
        try:
            with open(self._caminho(doc), "rb") as arq:
                conteudo = arq.read()
            return importar._interpretar(doc.formato, conteudo)
        except Exception:      # noqa: BLE001 (ausente, sem permissao, estragado ou vazio)
            return None

    def _escrever_arquivo(self, nome, dados):
        doc = catalogo.documento(nome)
        if doc is None or "*" in doc.origem:
            raise ErroDaBase("o documento '{}' não tem arquivo".format(nome))
        caminho = self._caminho(doc)
        pasta = os.path.dirname(caminho)
        if pasta:
            os.makedirs(pasta, exist_ok=True)
        with self._tranca:
            escritor = self._escritores.get(nome)
        if escritor is not None:
            escritor(caminho, copy.deepcopy(dados))
            return
        provisorio = caminho + ".novo"
        with open(provisorio, "w", encoding="utf-8", newline="") as arq:
            if doc.formato == "yaml":
                yaml.safe_dump(dados, arq, allow_unicode=True, sort_keys=False)
            else:
                json.dump(dados, arq, ensure_ascii=False)
        os.replace(provisorio, caminho)

    def _autor(self):
        if self._quem_agora is not None:
            try:
                quem = self._quem_agora()
                if quem:
                    return quem
            except Exception:      # noqa: BLE001
                pass
        return dict(SEM_AUTOR)

    def _anotar(self, o_que, **campos):
        if self._registrar is None:
            return
        campos.setdefault("origem", "base")
        try:
            self._registrar(o_que, **campos)
        except Exception:      # noqa: BLE001
            pass      # o registro nunca derruba a porta


def _versao(base, nome):
    return base.revisao_de(nome, nome + importar.SUFIXO_SEGREDOS)


class Alca:
    """Um documento da porta, para o modulo que so mexe nele."""

    def __init__(self, porta, nome):
        self._porta = porta
        self.nome = nome

    def modo(self):
        return self._porta.modo(self.nome)

    def ler(self, padrao=None):
        return self._porta.ler(self.nome, padrao)

    def gravar(self, dados, quem=None):
        return self._porta.gravar(self.nome, dados, quem)

    def ao_mudar(self, fn):
        self._porta.ao_mudar(self.nome, fn)
