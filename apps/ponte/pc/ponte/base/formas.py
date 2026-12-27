"""Formas da Base: funcoes puras sobre os documentos (Alicerce, passo A).

- JSON fiel: o YAML de hoje tem chave que nao e texto (`1: vermelho`) e data
  (`2026-12-20`). O JSON perderia as duas, e `como_config()` ficaria diferente
  do `carregar_config()` para sempre. `para_json` marca o que o JSON nao tem e
  `de_json` devolve exatamente o valor de antes.
- Diferencas: o que mudou entre duas versoes de um documento, caminho a
  caminho. E o que vai para o diario e o que o desfazer inverte.
- Segredos: o que nunca vai para o diario nem para um arquivo comum.

Sem estado e sem disco: testado em _testar_base_formas.py.
"""

import copy
import datetime
import hashlib
import json
import re

# Marcas do JSON fiel. Um dicionario de uma chave so, com uma destas, e marca.
CHAVES = "__chaves__"
DATA = "__data__"
DATAHORA = "__datahora__"
_MARCAS = (CHAVES, DATA, DATAHORA)


def para_json(valor):
    """Uma copia de `valor` que o json.dumps aceita sem perder nada.

    Dicionario com chave que nao e texto vira {"__chaves__": [[chave, valor]]};
    data vira {"__data__": "AAAA-MM-DD"}; data com hora vira
    {"__datahora__": isoformat}. Tupla vira lista. Outro tipo: TypeError."""
    if isinstance(valor, dict):
        so_texto = all(isinstance(chave, str) for chave in valor)
        # Um dicionario de verdade que se parece com uma marca tambem vai pela
        # forma de pares, para nao virar data na volta.
        if so_texto and not (len(valor) == 1 and next(iter(valor)) in _MARCAS):
            return {chave: para_json(item) for chave, item in valor.items()}
        return {CHAVES: [[para_json(chave), para_json(item)] for chave, item in valor.items()]}
    if isinstance(valor, (list, tuple)):
        return [para_json(item) for item in valor]
    if isinstance(valor, datetime.datetime):
        return {DATAHORA: valor.isoformat()}
    if isinstance(valor, datetime.date):
        return {DATA: valor.isoformat()}
    if valor is None or isinstance(valor, (bool, int, float, str)):
        return valor
    raise TypeError("a Base nao guarda {}".format(type(valor).__name__))


def de_json(valor):
    """O inverso de `para_json`: devolve chaves, datas e datas com hora."""
    if isinstance(valor, list):
        return [de_json(item) for item in valor]
    if isinstance(valor, dict):
        if len(valor) == 1:
            marca, conteudo = next(iter(valor.items()))
            if marca == CHAVES and isinstance(conteudo, list):
                return {_chave(de_json(chave)): de_json(item) for chave, item in conteudo}
            if marca == DATA and isinstance(conteudo, str):
                return datetime.date.fromisoformat(conteudo)
            if marca == DATAHORA and isinstance(conteudo, str):
                return datetime.datetime.fromisoformat(conteudo)
        return {chave: de_json(item) for chave, item in valor.items()}
    return valor


def _chave(valor):
    # Lista nao serve de chave; no YAML de hoje nao aparece, mas um arquivo
    # editado a mao nao pode derrubar a leitura.
    return tuple(_chave(v) for v in valor) if isinstance(valor, list) else valor


# ---------------------------------------------------------------------------
# Diferencas
# ---------------------------------------------------------------------------
def _igual(a, b):
    """Igual de verdade: 1 nao e True, e 4455 nao e 4455.0."""
    if type(a) is not type(b):
        return False
    if isinstance(a, dict):
        return len(a) == len(b) and all(chave in b and _igual(item, b[chave]) for chave, item in a.items())
    if isinstance(a, list):
        return len(a) == len(b) and all(_igual(x, y) for x, y in zip(a, b))
    return a == b


def diferencas(antes, depois):
    """[{"caminho": [chaves], "antes": x, "depois": y}] do que mudou.

    Desce so em dicionarios; lista e folha. Chave que some nao tem "depois";
    chave nova nao tem "antes". Raiz trocada de tipo: um item com caminho []."""
    saida = []
    _diferencas(antes, depois, [], saida)
    return saida


def _diferencas(antes, depois, caminho, saida):
    if isinstance(antes, dict) and isinstance(depois, dict):
        for chave, item in antes.items():
            if chave in depois:
                _diferencas(item, depois[chave], caminho + [chave], saida)
            else:
                saida.append({"caminho": caminho + [chave], "antes": copy.deepcopy(item)})
        for chave, item in depois.items():
            if chave not in antes:
                saida.append({"caminho": caminho + [chave], "depois": copy.deepcopy(item)})
        return
    if not _igual(antes, depois):
        saida.append({"caminho": list(caminho), "antes": copy.deepcopy(antes), "depois": copy.deepcopy(depois)})


def aplicar(documento, mudancas):
    """Uma copia de `documento` com as `mudancas` aplicadas, em ordem.

    Item sem "depois" tira a chave; na raiz (caminho []), devolve None.
    Caminho que passa por algo que nao e dicionario troca esse algo por um."""
    resultado = copy.deepcopy(documento)
    for mudanca in mudancas:
        caminho = list(mudanca.get("caminho") or [])
        tem_depois = "depois" in mudanca
        if not caminho:
            resultado = copy.deepcopy(mudanca["depois"]) if tem_depois else None
            continue
        if not isinstance(resultado, dict):
            if not tem_depois:
                continue
            resultado = {}
        alvo = resultado
        for chave in caminho[:-1]:
            proximo = alvo.get(chave)
            if not isinstance(proximo, dict):
                if not tem_depois:
                    alvo = None
                    break
                proximo = alvo[chave] = {}
            alvo = proximo
        if alvo is None:
            continue
        if tem_depois:
            alvo[caminho[-1]] = copy.deepcopy(mudanca["depois"])
        else:
            alvo.pop(caminho[-1], None)
    return resultado


def inverter(mudancas):
    """As mudancas que desfazem `mudancas` (de tras para frente)."""
    saida = []
    for mudanca in reversed(mudancas):
        item = {"caminho": list(mudanca.get("caminho") or [])}
        if "depois" in mudanca:
            item["antes"] = copy.deepcopy(mudanca["depois"])
        if "antes" in mudanca:
            item["depois"] = copy.deepcopy(mudanca["antes"])
        saida.append(item)
    return saida


# ---------------------------------------------------------------------------
# Segredos
# ---------------------------------------------------------------------------
# A ultima parte do nome: "senha", "token", e tambem "refresh_token",
# "obs_senha", "client_secret". Chave dos ajustes vem com ponto
# ("web.chave"): vale o que vem depois do ultimo ponto.
_SEGREDO = re.compile(r"^(?:.*[_\-])?(senha|token|chave|segredo|secret|password|api_?key)$")


def e_segredo(caminho):
    """True se a ultima chave de `caminho` e nome de segredo (senha, token,
    chave, segredo, secret, password, api_key, client_secret, e os mesmos com
    prefixo, como refresh_token), sem diferenciar maiusculas."""
    if not caminho:
        return False
    ultima = str(caminho[-1]).rsplit(".", 1)[-1].strip().lower()
    return bool(_SEGREDO.match(ultima))


def _sob_segredo(caminho):
    """Alguma chave do caminho e nome de segredo: o que esta abaixo tambem e."""
    return any(e_segredo(caminho[:i + 1]) for i in range(len(caminho)))


def _guarda_segredo(valor):
    """O valor tem, em algum lugar dentro, uma chave com nome de segredo."""
    if isinstance(valor, dict):
        return any(e_segredo([chave]) or _guarda_segredo(item) for chave, item in valor.items())
    if isinstance(valor, list):
        return any(_guarda_segredo(item) for item in valor)
    return False


def ocultar(mudancas):
    """As mudancas prontas para o diario: sem "antes" e "depois" quando o
    caminho e de segredo, quando esta abaixo de um caminho assim, ou quando o
    valor guarda um segredo dentro (um dicionario novo com uma senha)."""
    saida = []
    for mudanca in mudancas:
        caminho = list(mudanca.get("caminho") or [])
        if _sob_segredo(caminho) or any(_guarda_segredo(mudanca.get(lado)) for lado in ("antes", "depois")):
            saida.append({"caminho": caminho})
        else:
            saida.append(copy.deepcopy(mudanca))
    return saida


def separar_segredos(config):
    """(config sem os segredos, [[caminho, valor], ...]).

    Desce em dicionarios e em listas (o indice entra no caminho). Conta como
    segredo a folha de texto nao vazia ou numero com um nome de segredo no
    caminho (uma senha so de digitos, sem aspas no YAML, vira numero).
    Em dicionario a chave sai; em lista o lugar fica com None, para os
    indices nao andarem. `juntar_segredos` devolve o original."""
    segredos = []
    limpo = _separar(config, [], segredos)
    return limpo, segredos


def _separar(valor, caminho, segredos):
    if isinstance(valor, dict):
        limpo = {}
        for chave, item in valor.items():
            dentro = caminho + [chave]
            if _e_folha_secreta(item, dentro):
                segredos.append([dentro, item])
            else:
                limpo[chave] = _separar(item, dentro, segredos)
        return limpo
    if isinstance(valor, list):
        limpo = []
        for indice, item in enumerate(valor):
            dentro = caminho + [indice]
            if _e_folha_secreta(item, dentro):
                segredos.append([dentro, item])
                limpo.append(None)
            else:
                limpo.append(_separar(item, dentro, segredos))
        return limpo
    return copy.deepcopy(valor)


def _e_folha_secreta(valor, caminho):
    if isinstance(valor, bool) or not isinstance(valor, (str, int, float)):
        return False
    return valor != "" and _sob_segredo(caminho)


def juntar_segredos(limpo, segredos):
    """O config com os segredos de volta no lugar."""
    resultado = copy.deepcopy(limpo)
    for caminho, valor in segredos or []:
        caminho = list(caminho)
        if not caminho:
            continue
        if resultado is None:
            resultado = {}
        alvo = resultado
        for chave, seguinte in zip(caminho[:-1], caminho[1:]):
            alvo = _descer(alvo, chave, [] if isinstance(seguinte, int) else {})
            if alvo is None:
                break
        if alvo is not None:
            _por_no_lugar(alvo, caminho[-1], copy.deepcopy(valor))
    return resultado


def _descer(alvo, chave, vazio):
    if isinstance(alvo, dict):
        if not isinstance(alvo.get(chave), (dict, list)):
            alvo[chave] = vazio
        return alvo[chave]
    if isinstance(alvo, list) and isinstance(chave, int) and 0 <= chave:
        while len(alvo) <= chave:
            alvo.append(None)
        if not isinstance(alvo[chave], (dict, list)):
            alvo[chave] = vazio
        return alvo[chave]
    return None


def _por_no_lugar(alvo, chave, valor):
    if isinstance(alvo, dict):
        alvo[chave] = valor
    elif isinstance(alvo, list) and isinstance(chave, int) and 0 <= chave:
        while len(alvo) <= chave:
            alvo.append(None)
        alvo[chave] = valor


# ---------------------------------------------------------------------------
# Marca de uma linha do diario
# ---------------------------------------------------------------------------
def marca_da_linha(linha):
    """Os 16 primeiros hexadecimais do sha256 do JSON canonico de
    {"rev", "quando", "documento"} da linha. A copia leva as linhas do
    principal como estao: duas Bases com a mesma marca numa revisao tem a
    mesma historia ate ali (Base.marca, copia.pacote_desde)."""
    essencial = {chave: linha.get(chave) for chave in ("rev", "quando", "documento")}
    texto = json.dumps(essencial, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(texto.encode("utf-8")).hexdigest()[:16]


def texto_do_caminho(caminho):
    """["luz", "frente", "endereco"] -> "luz.frente.endereco"."""
    return ".".join(str(chave) for chave in caminho or [])
