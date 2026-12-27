"""O objeto que guarda na memoria um documento da Base (Alicerce, passo B).

O beam, as cenas de movimento, as marcas do palco, os avisos, a calibracao do
Seguir e as musicas preparadas leem o documento uma vez e trabalham na memoria.
Com a alca do documento (`porta.documento(nome)`), eles leem e gravam por ela e
sao avisados quando a Base muda o documento por outro caminho: desfazer, copia
que chega do principal, edicao a mao levada pelo importador. Sem alca, cada um
continua no arquivo de hoje.

Sem dependencia do pacote ponte.base: um modulo que importa este continua
abrindo mesmo quando a Base nao abre.
"""

import json
import weakref


def assinatura(dados):
    """Texto que so muda quando o conteudo muda (lista e tupla iguais, ordem
    das chaves nao importa)."""
    try:
        return json.dumps(dados, sort_keys=True, ensure_ascii=False, default=repr)
    except (TypeError, ValueError):
        return repr(dados)


def inscrever(documento, objeto, metodo="_de_fora"):
    """`objeto.metodo()` a cada mudanca do documento na Base. Nao prende o
    objeto na memoria: o que a Ponte trocou por outro deixa de ser avisado."""
    ref = weakref.ref(objeto)

    def avisar():
        vivo = ref()
        if vivo is not None:
            getattr(vivo, metodo)()

    documento.ao_mudar(avisar)


def gravar(documento, dados, voltar):
    """Grava pela alca. No modo base uma gravacao que falha nao muda nada:
    `voltar()` devolve a memoria ao que a Base tem, e o erro sobe para a tela."""
    try:
        return documento.gravar(dados)
    except Exception:
        if documento.modo() == "base":
            try:
                voltar()
            except Exception:      # noqa: BLE001 (o erro que vale e o da gravacao)
                pass
        raise
