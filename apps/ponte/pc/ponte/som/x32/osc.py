"""OSC 1.0 para a X32 (X01): codificar e decodificar sem biblioteca externa.

Tipos: i (int32), f (float32), s (string), b (blob). T, F e N (sem dado) sao
tolerados na leitura e na escrita. Bundles (#bundle) viram lista de mensagens.

Robustez: qualquer pacote truncado ou malformado levanta ErroOSC (nunca
IndexError/struct.error soltos). A X32 manda tudo alinhado em 4 bytes; aqui
o alinhamento e exigido.

Medidores (/meters/...): o blob da X32 traz um int32 LITTLE-endian com a
contagem e depois float32 LITTLE-endian (o resto do OSC e big-endian).
"""

import struct
from collections import namedtuple

Mensagem = namedtuple("Mensagem", "endereco tipos args")

MAX_PACOTE = 65536
MAX_PROFUNDIDADE = 4
MAX_MEDIDORES = 1024
_INT32_MIN, _INT32_MAX = -(2 ** 31), 2 ** 31 - 1


class ErroOSC(ValueError):
    pass


def _pad(n):
    return (-n) % 4


# -- codificar ------------------------------------------------------------------
def _cod_string(texto):
    if not isinstance(texto, str):
        raise ErroOSC("string OSC precisa ser texto")
    b = texto.encode("utf-8")
    if b"\x00" in b:
        raise ErroOSC("string OSC nao pode ter byte nulo")
    b += b"\x00"
    return b + b"\x00" * _pad(len(b))


def _cod_blob(dados):
    dados = bytes(dados)
    return struct.pack(">i", len(dados)) + dados + b"\x00" * _pad(len(dados))


def _tipo_de(valor):
    if valor is True:
        return "T"
    if valor is False:
        return "F"
    if valor is None:
        return "N"
    if isinstance(valor, int):
        return "i"
    if isinstance(valor, float):
        return "f"
    if isinstance(valor, str):
        return "s"
    if isinstance(valor, (bytes, bytearray, memoryview)):
        return "b"
    raise ErroOSC("tipo sem representacao OSC: {}".format(type(valor).__name__))


def codificar(endereco, *args, tipos=None):
    """codificar('/ch/01/mix/fader', 0.75) -> bytes. tipos='f' forca o tipo
    (ex.: tipos='i' com 1.0 manda int)."""
    if not isinstance(endereco, str) or not endereco:
        raise ErroOSC("endereco vazio")
    if tipos is None:
        tipos = "".join(_tipo_de(a) for a in args)
    tipos = tipos.lstrip(",")
    if len(tipos) != len(args):
        raise ErroOSC("quantidade de tipos diferente da de argumentos")
    corpo = []
    for t, v in zip(tipos, args):
        if t == "i":
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                raise ErroOSC("argumento i precisa ser numero")
            v = int(round(v))
            if not _INT32_MIN <= v <= _INT32_MAX:
                raise ErroOSC("int fora de 32 bits")
            corpo.append(struct.pack(">i", v))
        elif t == "f":
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                raise ErroOSC("argumento f precisa ser numero")
            corpo.append(struct.pack(">f", float(v)))
        elif t == "s":
            corpo.append(_cod_string(v))
        elif t == "b":
            corpo.append(_cod_blob(v))
        elif t in "TFN":
            pass
        else:
            raise ErroOSC("tipo OSC nao suportado: {}".format(t))
    return _cod_string(endereco) + _cod_string("," + tipos) + b"".join(corpo)


def codificar_bundle(mensagens, timetag=1):
    """mensagens: lista de bytes ja codificados (mensagens ou bundles)."""
    partes = [_cod_string("#bundle"), struct.pack(">Q", int(timetag))]
    for m in mensagens:
        m = bytes(m)
        if len(m) % 4:
            raise ErroOSC("elemento de bundle desalinhado")
        partes.append(struct.pack(">i", len(m)) + m)
    return b"".join(partes)


# -- decodificar ----------------------------------------------------------------
def _ler_string(d, i):
    if i >= len(d):
        raise ErroOSC("string ausente (pacote truncado)")
    fim = d.find(b"\x00", i)
    if fim < 0:
        raise ErroOSC("string sem terminador")
    prox = i + ((fim - i + 1 + 3) // 4) * 4
    if prox > len(d):
        raise ErroOSC("string sem alinhamento (pacote truncado)")
    return d[i:fim].decode("utf-8", errors="replace"), prox


def _ler_4(d, i):
    if i + 4 > len(d):
        raise ErroOSC("argumento truncado")
    return d[i:i + 4], i + 4


def _endereco_valido(e):
    return bool(e) and all(0x21 <= ord(c) <= 0x7e for c in e)


def decodificar_mensagem(dados):
    d = bytes(dados)
    if len(d) < 4 or len(d) % 4:
        raise ErroOSC("tamanho invalido ({} bytes)".format(len(d)))
    if len(d) > MAX_PACOTE:
        raise ErroOSC("pacote grande demais")
    endereco, i = _ler_string(d, 0)
    if not _endereco_valido(endereco):
        raise ErroOSC("endereco invalido")
    if endereco == "#bundle":
        raise ErroOSC("bundle onde se esperava mensagem")
    if i == len(d):  # OSC antigo sem type tag: sem argumentos
        return Mensagem(endereco, "", ())
    tipos, i = _ler_string(d, i)
    if not tipos.startswith(","):
        raise ErroOSC("type tag sem virgula")
    tipos = tipos[1:]
    args = []
    for t in tipos:
        if t == "i":
            b, i = _ler_4(d, i)
            args.append(struct.unpack(">i", b)[0])
        elif t == "f":
            b, i = _ler_4(d, i)
            args.append(struct.unpack(">f", b)[0])
        elif t == "s":
            s, i = _ler_string(d, i)
            args.append(s)
        elif t == "b":
            b, i = _ler_4(d, i)
            n = struct.unpack(">i", b)[0]
            if n < 0 or i + n + _pad(n) > len(d):
                raise ErroOSC("blob truncado")
            args.append(d[i:i + n])
            i += n + _pad(n)
        elif t == "T":
            args.append(True)
        elif t == "F":
            args.append(False)
        elif t == "N":
            args.append(None)
        else:
            raise ErroOSC("tipo OSC desconhecido: {!r}".format(t))
    if i != len(d):
        raise ErroOSC("sobra de bytes depois dos argumentos")
    return Mensagem(endereco, tipos, tuple(args))


def decodificar(dados):
    """Uma mensagem (nao aceita bundle). Ver decodificar_pacote."""
    try:
        return decodificar_mensagem(dados)
    except ErroOSC:
        raise
    except (struct.error, IndexError, TypeError, ValueError) as erro:
        raise ErroOSC("pacote malformado: {}".format(erro))


def decodificar_pacote(dados, _prof=0):
    """Mensagem ou bundle -> lista de Mensagem (bundles aninhados achatados)."""
    try:
        d = bytes(dados)
        if not d.startswith(b"#bundle\x00"):
            return [decodificar_mensagem(d)]
        if _prof >= MAX_PROFUNDIDADE:
            raise ErroOSC("bundle aninhado demais")
        if len(d) < 16 or len(d) % 4:
            raise ErroOSC("bundle truncado")
        i, saida = 16, []
        while i < len(d):
            b, i = _ler_4(d, i)
            n = struct.unpack(">i", b)[0]
            if n <= 0 or n % 4 or i + n > len(d):
                raise ErroOSC("elemento de bundle invalido")
            saida.extend(decodificar_pacote(d[i:i + n], _prof + 1))
            i += n
        return saida
    except ErroOSC:
        raise
    except (struct.error, IndexError, TypeError, ValueError) as erro:
        raise ErroOSC("pacote malformado: {}".format(erro))


def decodificar_medidores(blob):
    """Blob de /meters/... da X32 -> lista de floats."""
    try:
        d = bytes(blob)
    except TypeError:
        raise ErroOSC("blob de medidores invalido")
    if len(d) < 4:
        raise ErroOSC("blob de medidores sem contagem")
    n = struct.unpack("<i", d[:4])[0]
    if n < 0 or n > MAX_MEDIDORES:
        raise ErroOSC("contagem de medidores invalida: {}".format(n))
    if len(d) < 4 + 4 * n:
        raise ErroOSC("blob de medidores truncado")
    return list(struct.unpack("<{}f".format(n), d[4:4 + 4 * n]))


def codificar_medidores(valores):
    """Inverso (simulador e testes)."""
    valores = list(valores)
    return struct.pack("<i", len(valores)) + struct.pack("<{}f".format(len(valores)), *valores)
