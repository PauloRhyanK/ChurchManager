"""O importador: leva os arquivos de hoje para a Base (passo A do Alicerce).

No passo A os arquivos de hoje continuam sendo a fonte: o programa le e grava
neles como sempre. O importador so acompanha. Na partida, `importar_tudo()`
le todos os de destino `base` e `segredos` do catalogo; depois, a cada 5 s,
`acompanhar()` le de novo so os que mudaram e grava a mudanca na Base como
uma revisao, com autor.

COMO SABE QUE MUDOU. Pela assinatura do conteudo (SHA-256), nunca pela data
ou pelo tamanho: um arquivo salvo duas vezes no mesmo segundo, com o mesmo
tamanho, tem de ser visto. Arquivo de assinatura igual nem e interpretado.

QUEM MUDOU. Se uma tela acabou de pedir uma gravacao (menos de 10 s), o autor
e quem pediu (`autor_recente`, dado pelo app.py); senao, "arquivo editado a
mao".

SEGREDOS. Todo documento de destino `base` passa pelo
`formas.separar_segredos`: o limpo vira o documento `<nome>`, e a lista de
segredos vira o documento sensivel `<nome>_segredos`, que so mora em
`segredos.json`. Hoje so tem segredo o `config.yaml` (senha do OBS, token do
Holyrics) e o `_ajustes.json` (as mesmas chaves, planas: "obs.senha"), entao
os nomes sao `config_segredos` e `ajustes_segredos`. Documento sem segredo
nenhum nao ganha `_segredos`; o que ja tinha continua sendo gravado, para o
segredo apagado do arquivo sumir tambem da Base. Todo documento de destino
`segredos` (credenciais do YouTube, luzes do salao) e declarado sensivel
antes de ser gravado, inclusive o token de um canal novo criado com a Ponte
ja rodando.

ARQUIVO RUIM. Um `config.yaml` salvo pela metade nao muda nada: o documento
fica como estava, sai uma linha no registro (so o nome e o tipo do erro,
nunca a mensagem, que pode trazer um trecho do arquivo) e a assinatura e
guardada para a linha nao se repetir a cada 5 s. Os outros documentos seguem.
"""

import hashlib
import json
import os
import re
import shutil
import threading
import time

import yaml

from ponte.base import A_MAO, IMPORTACAO, catalogo, formas
from ponte.base.loja import MudouNaBase

DESTINOS_IMPORTADOS = ("base", "segredos")
SUFIXO_SEGREDOS = "_segredos"
PASTA_ORIGINAIS = "antes-da-base"
AVISO_DE_FALHA_A_CADA = 3600.0
_DATA = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class _Ruim(Exception):
    """Arquivo que nao abre ou nao interpreta. `motivo` vai para o retrato e
    `tipo` para o registro; nenhum dos dois leva conteudo do arquivo."""

    def __init__(self, motivo, tipo):
        Exception.__init__(self, motivo)
        self.motivo = motivo
        self.tipo = tipo


class Importador:
    def __init__(self, base, raiz, caminhos=None, autor_recente=None, registrar=None, pausa=5.0,
                 porta=None):
        self._base = base
        self._raiz = raiz
        self._caminhos = dict(caminhos or {})
        # autor_recente() devolve o `quem` de um pedido de escrita terminado ha
        # menos de 10 s, ou None. Publico: o app.py e os testes trocam.
        self.autor_recente = autor_recente
        self._registrar = registrar
        # A porta da Base (passo B). Um documento no modo base tem o arquivo
        # como espelho: so uma edicao a mao entra, nunca um espelho velho.
        self._porta = porta
        self.pausa = pausa
        self._tranca = threading.Lock()
        self._assinaturas = {}     # nome do documento de origem -> sha256 (ou marca de erro)
        self._avisados = {}        # nome -> tipo do erro ja anotado no registro
        self._falhas = {}          # nome -> motivo, em pt-BR, sem conteudo
        self._documentos = set()   # nomes que estao na Base vindos de um arquivo
        self._em = None
        self._linha = None
        self._parar = threading.Event()
        self._falha_do_laco_em = None

    # -- carga e acompanhamento ----------------------------------------------------
    def importar_tudo(self, quem=IMPORTACAO):
        """Le todos os arquivos, mudados ou nao. {"importados": [nomes],
        "falhas": {nome: motivo}}; um documento ruim nao para os outros."""
        importados, falhas, _mudados = self._passar(forcar=True, quem_fixo=quem)
        return {"importados": importados, "falhas": falhas}

    def acompanhar(self):
        """Os documentos que ganharam revisao nova nesta conferencia."""
        _importados, _falhas, mudados = self._passar(forcar=False, quem_fixo=None)
        return mudados

    def _passar(self, forcar, quem_fixo):
        importados, falhas, mudados = [], {}, []
        autor = {"valor": quem_fixo}

        def quem():
            if autor["valor"] is None:
                autor["valor"] = self._quem_agora()
            return autor["valor"]

        with self._tranca:
            vistos = set()
            for doc in catalogo.do_destino(*DESTINOS_IMPORTADOS):
                try:
                    achados = catalogo.arquivos(doc, self._raiz, self._caminhos)
                except OSError as erro:
                    # Pasta que nao abre (permissao): so este documento fica
                    # de fora; os outros seguem.
                    vistos.add(doc.nome)
                    tipo = type(erro).__name__
                    self._falhou(doc.nome, _Ruim("pasta não abre ({})".format(tipo), tipo), falhas)
                    continue
                for nome, caminho in achados:
                    vistos.add(nome)
                    se_rev = None
                    if self._porta is not None and self._porta.modo(nome) == "base":
                        se_rev = self._porta.espelho_em_dia(nome)
                        if se_rev is None:
                            continue    # espelho atrasado: a porta ja anotou; tenta na proxima volta
                    try:
                        conteudo = _ler_bytes(caminho)
                    except FileNotFoundError:
                        continue    # sumiu entre a lista e a leitura: fica como estava
                    except OSError as erro:
                        self._falhou(nome, _Ruim("arquivo não abre ({})".format(type(erro).__name__),
                                                 type(erro).__name__), falhas,
                                     assinatura="ilegivel:" + type(erro).__name__)
                        continue
                    assinatura = hashlib.sha256(conteudo).hexdigest()
                    if not forcar and self._assinaturas.get(nome) == assinatura:
                        continue
                    try:
                        gravados = self._gravar(doc, nome, conteudo, quem, se_rev)
                    except MudouNaBase:
                        continue    # uma tela gravou depois desta leitura: vale a dela
                    except _Ruim as ruim:
                        self._falhou(nome, ruim, falhas, assinatura=assinatura)
                        continue
                    except Exception as erro:
                        # A Base recusou ou o disco falhou: a assinatura NAO e
                        # guardada, para tentar de novo na proxima volta.
                        tipo = type(erro).__name__
                        self._falhou(nome, _Ruim("a Base recusou a gravação ({})".format(tipo), tipo), falhas)
                        continue
                    self._assinaturas[nome] = assinatura
                    self._falhas.pop(nome, None)
                    self._avisados.pop(nome, None)
                    for documento, rev in gravados:
                        self._documentos.add(documento)
                        if documento not in importados:
                            importados.append(documento)
                        if rev is not None:
                            mudados.append(documento)
                            self._anotar("revisão da Base", documento=documento, rev=rev, quem=quem())
            # Arquivo de origem que sumiu: o documento fica como estava, e uma
            # falha antiga dele deixa de valer.
            for nome in list(self._falhas):
                if nome not in vistos:
                    self._falhas.pop(nome, None)
                    self._avisados.pop(nome, None)
            self._em = time.time()
        return importados, falhas, mudados

    def _gravar(self, doc, nome, conteudo, quem, se_rev=None):
        """[(documento, rev nova ou None)]. Levanta _Ruim se o arquivo nao
        interpreta; outra excecao vem da Base."""
        dados = _interpretar(doc.formato, conteudo)
        return gravar_com_segredos(self._base, doc, nome, dados, quem(), se_rev)

    def _quem_agora(self):
        try:
            recente = self.autor_recente() if self.autor_recente else None
        except Exception:
            recente = None
        return recente or A_MAO

    def _falhou(self, nome, ruim, falhas, assinatura=None):
        if assinatura is not None:
            self._assinaturas[nome] = assinatura
        falhas[nome] = ruim.motivo
        self._falhas[nome] = ruim.motivo
        if self._avisados.get(nome) != ruim.tipo:
            self._avisados[nome] = ruim.tipo
            self._anotar("documento não importado", nivel="aviso", documento=nome, erro=ruim.tipo)

    # -- originais -----------------------------------------------------------------
    def guardar_originais(self):
        """Copia os arquivos de origem para <raiz>/antes-da-base/AAAA-MM-DD/,
        uma vez so. Devolve a pasta, ou None se ja existia uma copia."""
        destino_raiz = os.path.join(self._raiz, PASTA_ORIGINAIS)
        if os.path.isdir(destino_raiz) and any(
                _DATA.match(n) and os.path.isdir(os.path.join(destino_raiz, n)) for n in os.listdir(destino_raiz)):
            return None
        hoje = time.strftime("%Y-%m-%d")
        final = os.path.join(destino_raiz, hoje)
        # Copia numa pasta provisoria e troca no fim: uma copia pela metade
        # (falta de luz no meio) nao conta como "ja guardado".
        provisoria = os.path.join(destino_raiz, "." + hoje + ".parcial")
        if os.path.isdir(provisoria):
            shutil.rmtree(provisoria, ignore_errors=True)
        os.makedirs(provisoria, exist_ok=True)
        try:
            os.chmod(provisoria, 0o700)    # leva senhas e tokens
        except OSError:
            pass
        copiados = 0
        for doc in catalogo.do_destino(*DESTINOS_IMPORTADOS):
            for _nome, caminho in catalogo.arquivos(doc, self._raiz, self._caminhos):
                if doc.origem in self._caminhos:
                    relativo = doc.origem
                else:
                    relativo = os.path.relpath(caminho, self._raiz)
                alvo = os.path.join(provisoria, relativo)
                try:
                    os.makedirs(os.path.dirname(alvo), exist_ok=True)
                    shutil.copy2(caminho, alvo)
                    copiados += 1
                except OSError as erro:
                    self._anotar("original não guardado", nivel="aviso", arquivo=relativo,
                                 erro=type(erro).__name__)
        os.replace(provisoria, final)
        self._anotar("originais guardados", pasta=final, arquivos=copiados)
        return final

    # -- laco em linha de fundo ------------------------------------------------------
    def comecar(self):
        if self.vivo():
            return
        self._parar = threading.Event()
        self._linha = threading.Thread(target=self._laco, args=(self._parar,),
                                       name="importador-da-base", daemon=True)
        self._linha.start()

    def parar(self):
        self._parar.set()
        linha = self._linha
        if linha is not None and linha is not threading.current_thread():
            linha.join(timeout=10.0)

    def vivo(self):
        return bool(self._linha is not None and self._linha.is_alive())

    def _laco(self, parar):
        while not parar.is_set():
            try:
                self.acompanhar()
            except Exception as erro:
                agora = time.monotonic()
                if self._falha_do_laco_em is None or agora - self._falha_do_laco_em >= AVISO_DE_FALHA_A_CADA:
                    self._falha_do_laco_em = agora
                    self._anotar("importador falhou", nivel="erro", erro=type(erro).__name__,
                                 detalhe=str(erro)[:200])
            parar.wait(self.pausa)

    def retrato(self):
        """{"em": instante da ultima conferencia ou None, "documentos": [nomes
        na Base vindos de um arquivo], "falhas": {nome: motivo}}."""
        with self._tranca:
            return {"em": self._em, "documentos": sorted(self._documentos), "falhas": dict(self._falhas)}

    def _anotar(self, o_que, **campos):
        if not self._registrar:
            return
        campos.setdefault("origem", "importador")
        try:
            self._registrar(o_que, **campos)
        except Exception:
            pass    # o registro nunca derruba o importador


def _ler_bytes(caminho):
    with open(caminho, "rb") as arquivo:
        return arquivo.read()


def _interpretar(formato, conteudo):
    try:
        texto = conteudo.decode("utf-8-sig")
        if formato == "yaml":
            dados = yaml.safe_load(texto)
            # Como o carregar_config(): YAML vazio e um dicionario vazio.
            return {} if dados is None else dados
        dados = json.loads(texto)
    except (ValueError, yaml.YAMLError) as erro:
        # UnicodeDecodeError e JSONDecodeError sao ValueError. So o tipo sai
        # daqui: a mensagem de um YAML quebrado traz um trecho do arquivo.
        raise _Ruim("arquivo com erro de formatação ({})".format(type(erro).__name__), type(erro).__name__)
    if dados is None:
        raise _Ruim("arquivo vazio", "vazio")
    return dados


def gravar_com_segredos(base, doc, nome, dados, quem, se_rev=None):
    """Grava `dados` (ja na forma JSON) no documento `nome`, com os segredos a
    parte, e devolve [(documento, rev nova ou None)]. E o caminho unico de
    gravacao de um documento do catalogo: o importador e a porta usam este.

    Documento de destino `segredos` vai inteiro para segredos.json. Os outros:
    `formas.separar_segredos`; o limpo vira `nome`, os segredos `nome_segredos`.
    Os segredos primeiro: se a gravacao do limpo falhar depois, o segredo novo
    ja esta guardado e nada se perde. Lista vazia so e gravada se o documento
    de segredos ja existia (o ultimo segredo foi apagado).

    `se_rev` ({documento: revisao}): so grava se nenhum deles mudou desde
    entao; senao MudouNaBase."""
    se_rev = se_rev or {}
    if doc.destino == "segredos":
        return [(nome, _gravar_um(base, nome, dados, quem, sensivel=True))]
    limpo, segredos = formas.separar_segredos(dados)
    gravados = []
    do_segredo = nome + SUFIXO_SEGREDOS
    if segredos or base.ler(do_segredo) is not None:
        gravados.append((do_segredo, _gravar_um(base, do_segredo, segredos, quem, sensivel=True,
                                                se_rev=se_rev.get(do_segredo))))
    gravados.append((nome, _gravar_um(base, nome, limpo, quem, se_rev=se_rev.get(nome))))
    return gravados


def _gravar_um(base, documento, dados, quem, sensivel=False, se_rev=None):
    if sensivel and documento not in base.sensiveis():
        base.declarar_sensivel(documento)
    antes = base.rev()
    rev = base.gravar(documento, dados, quem) if se_rev is None else base.gravar(documento, dados, quem, se_rev=se_rev)
    return rev if rev > antes else None
