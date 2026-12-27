"""Armazenamento da mesa de teste de luz.

Duas coisas que a mesa precisa guardar e que NAO pertencem ao config.yaml:

  looks_salvas.yaml  as looks desenhadas na mesa, com nome
  patch.yaml         o que cada canal DMX e, em portugues

Por que arquivos separados, e isto importa: o config.yaml e escrito a mao e
esta cheio de comentarios que explicam decisoes. Toda biblioteca de YAML
perde comentario ao reescrever um arquivo. Se a mesa gravasse direto no
config.yaml, a primeira look salva apagaria meses de explicacao — em
silencio, e sem ninguem notar ate precisar ler.

Entao: arquivo escrito por humano fica escrito por humano; arquivo escrito
por maquina fica separado e pode ser reescrito a vontade.

Alicerce, passo B: com `usar_documentos`, os dois passam pela porta da Base
(ponte/base/porta.py). No modo arquivo (o de hoje) nada muda; no modo base a
Base e a fonte, e o arquivo vira espelho, escrito por `escrever_looks` e
`escrever_patch` com o mesmo cabecalho.
"""

import os
import shutil
import tempfile

import yaml

from . import mapa_luz

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAMINHO_LOOKS = os.path.join(RAIZ, "looks_salvas.yaml")
CAMINHO_PATCH = os.path.join(RAIZ, "patch.yaml")

CABECALHO_LOOKS = """\
# Escrito pela MESA DE TESTE do painel (/luzes). Pode editar a mao, mas
# qualquer comentario que voce puser aqui some quando a mesa salvar de novo.
# Comentario que precisa durar vai no config.yaml.
#
# Uma look com o mesmo nome de uma do config.yaml SUBSTITUI aquela.
"""

CABECALHO_PATCH = """\
# O que cada canal DMX e, em portugues. Escrito pela mesa de teste.
#
# Isto nao muda o comportamento de nada — serve para quem esta montando uma
# look saber que o canal 7 e o par da esquerda e nao ter que adivinhar.
# Um canal pode ter mais de um refletor; e so escrever isso no texto.
"""


class ErroMesa(Exception):
    pass


# Alicerce, passo B: a alca de cada arquivo na porta da Base, ou None (o
# arquivo de hoje). O app.py entrega as duas em `usar_documentos`.
_DOCUMENTOS = {"looks": None, "patch": None}


def usar_documentos(looks=None, patch=None):
    """Liga as looks e o patch as alcas da porta da Base (ponte/base/porta.py).
    Com None, volta aos arquivos de hoje. A mesa nao guarda nada em memoria:
    cada leitura pergunta a alca, que ja devolve o que a copia trouxe."""
    _DOCUMENTOS["looks"] = looks
    _DOCUMENTOS["patch"] = patch


def _documento(caminho):
    """A alca que vale para este arquivo agora, ou None (modo arquivo)."""
    if caminho == CAMINHO_LOOKS:
        alca = _DOCUMENTOS["looks"]
    elif caminho == CAMINHO_PATCH:
        alca = _DOCUMENTOS["patch"]
    else:
        alca = None
    if alca is None or alca.modo() != "base":
        return None
    return alca


def _interpretar(dados, chave):
    if not isinstance(dados, dict):
        dados = {}
    valor = dados.get(chave)
    atual = not mapa_luz.ativo() or dados.get("mapa_dmx") == mapa_luz.VERSAO
    return (valor if isinstance(valor, dict) else {}), atual


def _ler(caminho, chave):
    """(valor, esta no mapa DMX atual?). O arquivo antigo nao tem a marca."""
    alca = _documento(caminho)
    if alca is not None:
        return _interpretar(alca.ler({}), chave)
    if not os.path.exists(caminho):
        return {}, True
    try:
        with open(caminho, "r", encoding="utf-8") as arquivo:
            dados = yaml.safe_load(arquivo) or {}
    except (OSError, yaml.YAMLError) as erro:
        raise ErroMesa("nao consegui ler {}: {}".format(os.path.basename(caminho), erro))
    return _interpretar(dados, chave)


def _escrever(caminho, dados, cabecalho):
    """Grava num arquivo temporario e so entao troca pelo definitivo.

    Sem isso, uma queda de energia no meio da escrita deixaria o arquivo pela
    metade — e um YAML pela metade impede a ponte de subir no domingo. Com a
    troca atomica, ou o arquivo novo esta inteiro, ou o antigo continua la.
    Falha de disco: OSError.
    """
    pasta = os.path.dirname(caminho)
    temporario = None
    try:
        descritor, temporario = tempfile.mkstemp(dir=pasta, suffix=".tmp")
        with os.fdopen(descritor, "w", encoding="utf-8") as arquivo:
            arquivo.write(cabecalho)
            yaml.safe_dump(dados, arquivo, allow_unicode=True,
                           default_flow_style=False, sort_keys=True)
        os.replace(temporario, caminho)
        temporario = None
    finally:
        if temporario and os.path.exists(temporario):
            try:
                os.remove(temporario)
            except OSError:
                pass


def escrever_looks(caminho, dados):
    """O escritor do looks_salvas.yaml na porta da Base (modo arquivo e
    espelho): o mesmo arquivo de hoje, com o cabecalho."""
    _escrever(caminho, dados, CABECALHO_LOOKS)


def escrever_patch(caminho, dados):
    """O escritor do patch.yaml na porta da Base, com o cabecalho."""
    _escrever(caminho, dados, CABECALHO_PATCH)


def _gravar(caminho, chave, valor, cabecalho):
    """Modo arquivo: o arquivo, como sempre. Modo base: a Base, que grava o
    espelho; recusa da Base ou principal fora vira ErroMesa e nada muda."""
    dados = {chave: valor}
    if mapa_luz.ativo():
        dados["mapa_dmx"] = mapa_luz.VERSAO
        if not _ler(caminho, chave)[1] and os.path.exists(caminho):
            # Primeira gravacao no mapa novo: o arquivo antigo fica guardado.
            raiz, ext = os.path.splitext(caminho)
            copia = raiz + ".antes-do-mapa-v3" + ext
            if not os.path.exists(copia):
                shutil.copyfile(caminho, copia)
    alca = _documento(caminho)
    if alca is not None:
        try:
            alca.gravar(dados)
        except (ValueError, TypeError, OSError) as erro:
            # ErroDaBase e um ValueError; a mensagem ja esta em portugues.
            raise ErroMesa("nao consegui gravar {}: {}".format(os.path.basename(caminho), erro))
        return
    try:
        _escrever(caminho, dados, cabecalho)
    except OSError as erro:
        raise ErroMesa("nao consegui gravar {}: {}".format(os.path.basename(caminho), erro))


# -- looks -------------------------------------------------------------------


def carregar_looks():
    """As looks salvas na mesa, com canais e valores como inteiros."""
    cruas, atual = _ler(CAMINHO_LOOKS, "looks")
    limpas = {}
    for nome, canais in cruas.items():
        if not isinstance(canais, dict):
            continue
        try:
            limpas[str(nome)] = {int(c): int(v) for c, v in canais.items()}
            if not atual:
                limpas[str(nome)] = mapa_luz.traduzir(limpas[str(nome)])
        except (TypeError, ValueError):
            continue
    return limpas


def salvar_look(nome, canais):
    nome = str(nome or "").strip()
    if not nome:
        raise ErroMesa("a look precisa de um nome")
    if len(nome) > 40:
        raise ErroMesa("nome longo demais (maximo 40 caracteres)")

    validos = {}
    for canal, valor in (canais or {}).items():
        try:
            numero, nivel = int(canal), int(valor)
        except (TypeError, ValueError):
            raise ErroMesa("canal ou valor nao numerico: {!r}".format(canal))
        if not 1 <= numero <= 512:
            raise ErroMesa("canal {} fora da faixa 1-512".format(numero))
        if not 0 <= nivel <= 255:
            raise ErroMesa("valor {} fora da faixa 0-255".format(nivel))
        # ZERO ENTRA, e isto ja esteve errado aqui. A versao anterior
        # descartava canal em zero, com o argumento de que "uma look e o que
        # eu ligo" e de que zeros so poluem o arquivo.
        #
        # So que o quadro DMX e PERSISTENTE: o que a look nao menciona fica
        # como estava. E entre os canais dos refletores da igreja ha um de
        # PROGRAMA AUTOMATICO e um de RESET. Um valor alto preso num deles
        # faz o refletor trocar de cor sozinho ou recalibrar no meio da
        # pregacao — e a look seguinte, sem mencionar o canal, nao conserta.
        #
        # Entao uma look guarda TODOS os canais da mesa, com os zeros. Zero
        # nao e ausencia: e a declaracao de que aquele canal fica apagado.
        validos[numero] = nivel

    todas = carregar_looks()
    todas[nome] = validos
    _gravar(CAMINHO_LOOKS, "looks", todas, CABECALHO_LOOKS)
    return validos


def remover_look(nome):
    todas = carregar_looks()
    if str(nome) not in todas:
        raise ErroMesa("nao existe look salva com o nome {!r}".format(nome))
    del todas[str(nome)]
    _gravar(CAMINHO_LOOKS, "looks", todas, CABECALHO_LOOKS)


# -- patch -------------------------------------------------------------------


def carregar_patch(so_salvos=False):
    """O nome de cada canal: o do mapa da igreja e, por cima, o que a pessoa
    escreveu. Anotacao feita no mapa antigo fica de fora: hoje e outra luz."""
    cru, atual = _ler(CAMINHO_PATCH, "canais")
    limpo = mapa_luz.rotulos() if mapa_luz.ativo() and not so_salvos else {}
    if not atual:
        cru = {}
    for canal, texto in cru.items():
        try:
            numero = int(canal)
        except (TypeError, ValueError):
            continue
        if 1 <= numero <= 512 and str(texto).strip():
            limpo[numero] = str(texto).strip()
    return limpo


def salvar_rotulo(canal, rotulo):
    try:
        numero = int(canal)
    except (TypeError, ValueError):
        raise ErroMesa("canal nao numerico: {!r}".format(canal))
    if not 1 <= numero <= 512:
        raise ErroMesa("canal {} fora da faixa 1-512".format(numero))

    texto = str(rotulo or "").strip()[:120]
    patch = carregar_patch(so_salvos=True)
    if texto:
        patch[numero] = texto
    else:
        patch.pop(numero, None)   # rotulo vazio apaga a anotacao
    _gravar(CAMINHO_PATCH, "canais", patch, CABECALHO_PATCH)
    return texto
