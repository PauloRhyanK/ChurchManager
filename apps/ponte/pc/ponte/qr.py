"""QR code sem dependencia e sem internet (para os links dos celulares).

Modo byte, correcao M, versoes 1 a 10 (ate 213 bytes: sobra para um
endereco da Ponte). Segue a especificacao do QR Model 2 (ISO/IEC 18004),
na organizacao do gerador de referencia de Nayuki. Conferido em teste contra
a biblioteca `qrcode` (so no ambiente de teste; a Ponte nao depende dela).
"""

# versao -> (codewords no total, codewords de correcao por bloco, blocos), nivel M
_TABELA_M = {1: (26, 10, 1), 2: (44, 16, 1), 3: (70, 26, 1), 4: (100, 18, 2), 5: (134, 24, 2),
             6: (172, 16, 4), 7: (196, 18, 4), 8: (242, 22, 4), 9: (292, 22, 5), 10: (346, 26, 5)}
_ALINHAMENTO = {1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
                7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50]}
_RESTO_BITS = {1: 0, 2: 7, 3: 7, 4: 7, 5: 7, 6: 7, 7: 0, 8: 0, 9: 0, 10: 0}
_NIVEL_M = 0      # bits de formato: L=1, M=0, Q=3, H=2


class ErroQR(Exception):
    pass


def _mul(x, y):
    z = 0
    for i in reversed(range(8)):
        z = (z << 1) ^ ((z >> 7) * 0x11D)
        z ^= ((y >> i) & 1) * x
    return z


def _divisor(grau):
    resultado = [0] * (grau - 1) + [1]
    raiz = 1
    for _ in range(grau):
        for j in range(len(resultado)):
            resultado[j] = _mul(resultado[j], raiz)
            if j + 1 < len(resultado):
                resultado[j] ^= resultado[j + 1]
        raiz = _mul(raiz, 0x02)
    return resultado


def _resto(dados, divisor):
    resultado = [0] * len(divisor)
    for b in dados:
        fator = b ^ resultado.pop(0)
        resultado.append(0)
        for i, coef in enumerate(divisor):
            resultado[i] ^= _mul(coef, fator)
    return resultado


def _versao_para(n_bytes):
    for v in range(1, 11):
        total, ecc, blocos = _TABELA_M[v]
        capacidade_bits = (total - ecc * blocos) * 8
        precisa = 4 + (8 if v <= 9 else 16) + 8 * n_bytes
        if precisa <= capacidade_bits:
            return v
    raise ErroQR("texto longo demais para o QR (máximo ~210 caracteres)")


def _codewords(dados, v):
    total, ecc, blocos = _TABELA_M[v]
    capacidade = total - ecc * blocos
    bits = []

    def por(valor, n):
        for i in reversed(range(n)):
            bits.append((valor >> i) & 1)
    por(0b0100, 4)
    por(len(dados), 8 if v <= 9 else 16)
    for b in dados:
        por(b, 8)
    por(0, min(4, capacidade * 8 - len(bits)))
    por(0, (-len(bits)) % 8)
    palavras = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]
    pad = 0xEC
    while len(palavras) < capacidade:
        palavras.append(pad)
        pad ^= 0xEC ^ 0x11
    # blocos + correcao, intercalados
    curtos = blocos - total % blocos
    tam_curto = total // blocos
    divisor = _divisor(ecc)
    lista, k = [], 0
    for i in range(blocos):
        n = tam_curto - ecc + (0 if i < curtos else 1)
        dado = palavras[k:k + n]
        k += n
        bloco = dado + _resto(dado, divisor)
        if i < curtos:
            bloco.insert(tam_curto - ecc, 0)
        lista.append(bloco)
    saida = []
    for i in range(len(lista[0])):
        for j, bloco in enumerate(lista):
            if i != tam_curto - ecc or j >= curtos:
                saida.append(bloco[i])
    return saida


class _Matriz:
    def __init__(self, v):
        self.v = v
        self.n = v * 4 + 17
        self.m = [[False] * self.n for _ in range(self.n)]
        self.funcao = [[False] * self.n for _ in range(self.n)]

    def por(self, x, y, escuro):
        self.m[y][x] = bool(escuro)
        self.funcao[y][x] = True

    def padroes(self):
        n = self.n
        for i in range(n):
            self.por(6, i, i % 2 == 0)
            self.por(i, 6, i % 2 == 0)
        for cx, cy in ((3, 3), (n - 4, 3), (3, n - 4)):
            for dy in range(-4, 5):
                for dx in range(-4, 5):
                    x, y = cx + dx, cy + dy
                    if 0 <= x < n and 0 <= y < n:
                        d = max(abs(dx), abs(dy))
                        self.por(x, y, d not in (2, 4))
        pos = _ALINHAMENTO[self.v]
        for i, a in enumerate(pos):
            for j, b in enumerate(pos):
                if (i == 0 and j == 0) or (i == 0 and j == len(pos) - 1) or (i == len(pos) - 1 and j == 0):
                    continue
                for dy in range(-2, 3):
                    for dx in range(-2, 3):
                        self.por(a + dx, b + dy, max(abs(dx), abs(dy)) != 1)
        self.formato(0)
        if self.v >= 7:
            resto = self.v
            for _ in range(12):
                resto = (resto << 1) ^ ((resto >> 11) * 0x1F25)
            bits = self.v << 12 | resto
            for i in range(18):
                bit = (bits >> i) & 1
                a, b = n - 11 + i % 3, i // 3
                self.por(a, b, bit)
                self.por(b, a, bit)

    def formato(self, mascara):
        dado = _NIVEL_M << 3 | mascara
        resto = dado
        for _ in range(10):
            resto = (resto << 1) ^ ((resto >> 9) * 0x537)
        bits = (dado << 10 | resto) ^ 0x5412
        bit = lambda i: (bits >> i) & 1  # noqa: E731
        n = self.n
        for i in range(6):
            self.por(8, i, bit(i))
        self.por(8, 7, bit(6))
        self.por(8, 8, bit(7))
        self.por(7, 8, bit(8))
        for i in range(9, 15):
            self.por(14 - i, 8, bit(i))
        for i in range(8):
            self.por(n - 1 - i, 8, bit(i))
        for i in range(8, 15):
            self.por(8, n - 15 + i, bit(i))
        self.por(8, n - 8, True)

    def dados(self, palavras):
        n, i = self.n, 0
        direita = n - 1
        while direita >= 1:
            if direita == 6:
                direita = 5
            for vert in range(n):
                for j in range(2):
                    x = direita - j
                    subindo = ((direita + 1) & 2) == 0
                    y = n - 1 - vert if subindo else vert
                    if not self.funcao[y][x] and i < len(palavras) * 8:
                        self.m[y][x] = bool((palavras[i >> 3] >> (7 - (i & 7))) & 1)
                        i += 1
            direita -= 2

    def mascarar(self, mascara):
        condicoes = (
            lambda x, y: (x + y) % 2 == 0, lambda x, y: y % 2 == 0, lambda x, y: x % 3 == 0,
            lambda x, y: (x + y) % 3 == 0, lambda x, y: (x // 3 + y // 2) % 2 == 0,
            lambda x, y: x * y % 2 + x * y % 3 == 0, lambda x, y: (x * y % 2 + x * y % 3) % 2 == 0,
            lambda x, y: ((x + y) % 2 + x * y % 3) % 2 == 0)
        c = condicoes[mascara]
        for y in range(self.n):
            for x in range(self.n):
                if not self.funcao[y][x] and c(x, y):
                    self.m[y][x] = not self.m[y][x]

    def penalidade(self):
        m, n, pontos = self.m, self.n, 0
        for linhas in (m, [list(col) for col in zip(*m)]):
            for linha in linhas:
                corrida, cor = 1, linha[0]
                for x in range(1, n):
                    if linha[x] == cor:
                        corrida += 1
                        if corrida == 5:
                            pontos += 3
                        elif corrida > 5:
                            pontos += 1
                    else:
                        corrida, cor = 1, linha[x]
                texto = "".join("1" if b else "0" for b in linha)
                pontos += 40 * (texto.count("10111010000") + texto.count("00001011101"))
        for y in range(n - 1):
            for x in range(n - 1):
                if m[y][x] == m[y][x + 1] == m[y + 1][x] == m[y + 1][x + 1]:
                    pontos += 3
        escuros = sum(sum(1 for b in linha if b) for linha in m)
        pontos += 10 * (abs(escuros * 20 - n * n * 10) // (n * n))
        return pontos


def matriz(texto, mascara=None):
    """Lista de listas de bool (True = modulo escuro), sem a margem."""
    dados = str(texto).encode("utf-8")
    v = _versao_para(len(dados))
    palavras = _codewords(dados, v)
    melhor = None
    for mk in ([mascara] if mascara is not None else range(8)):
        q = _Matriz(v)
        q.padroes()
        q.dados(palavras)
        q.mascarar(mk)
        q.formato(mk)
        pontos = q.penalidade()
        if melhor is None or pontos < melhor[0]:
            melhor = (pontos, q)
    return melhor[1].m


def svg(texto, tamanho=220, margem=4):
    """O QR como SVG (texto), pronto para pôr na tela ou imprimir."""
    m = matriz(texto)
    n = len(m) + 2 * margem
    caminhos = []
    for y, linha in enumerate(m):
        for x, escuro in enumerate(linha):
            if escuro:
                caminhos.append("M{},{}h1v1h-1z".format(x + margem, y + margem))
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n} {n}" width="{t}" height="{t}" '
            'shape-rendering="crispEdges"><rect width="{n}" height="{n}" fill="#fff"/>'
            '<path d="{d}" fill="#000"/></svg>').format(n=n, t=tamanho, d="".join(caminhos))
