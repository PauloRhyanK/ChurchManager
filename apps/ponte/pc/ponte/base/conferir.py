"""A prova do passo A: a Base da igreja refaz o _config de hoje.

`como_config` monta o config a partir dos documentos da Base pelo mesmo
caminho que o app usa com os arquivos (a funcao `derivar`, que o app.py da).
`comparar` diz ONDE dois configs diferem, nunca o valor: a lista vai para o
registro e para a tela de estado, e nela pode haver segredo.
"""

from ponte.base import formas


def comparar(a, b):
    """Caminhos em texto ("luz.frente.endereco") em que a e b diferem, em
    ordem. Desce em dicionarios; lista e folha."""
    saida = []
    _comparar(a, b, [], saida)
    return sorted(saida)


def _comparar(a, b, caminho, saida):
    if isinstance(a, dict) and isinstance(b, dict):
        for chave in set(a) | set(b):
            if chave not in a or chave not in b:
                saida.append(formas.texto_do_caminho(caminho + [chave]))
            else:
                _comparar(a[chave], b[chave], caminho + [chave], saida)
        return
    if type(a) is not type(b) or a != b:
        saida.append(formas.texto_do_caminho(caminho) if caminho else "(tudo)")


def documento_com_segredos(base, nome):
    """O documento como estava no arquivo: o limpo com os segredos de volta."""
    limpo = base.ler(nome)
    segredos = base.ler(nome + "_segredos")
    if limpo is None:
        return None
    return formas.juntar_segredos(limpo, segredos or [])


def como_config(base, derivar):
    """O _config que a Base gera: derivar(config, ajustes, cadastro de aparelhos)."""
    return derivar(documento_com_segredos(base, "config") or {},
                   documento_com_segredos(base, "ajustes") or {},
                   base.ler("aparelhos"))
