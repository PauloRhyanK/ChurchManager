"""Confere a Base da igreja com a configuracao deste PC. Nunca mostra valor.

    python verificar_base.py

No PC principal: monta uma Base numa pasta temporaria a partir dos arquivos
deste PC e confere se ela gera o mesmo config que a Ponte usa. Sai com 0 se
for igual e 1 se nao for.

Num PC secundario (com `principal` no maquina.yaml): lista os caminhos em que
o config.yaml daqui difere da copia da Base que veio do principal. Essa lista
e a entrada do passo B. Sai com 0.
"""

import os
import shutil
import sys
import tempfile

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)


def _principal(app, conferir, importar, Base):
    pasta = tempfile.mkdtemp(prefix="ponte-base-")
    try:
        base = Base(os.path.join(pasta, "base"))
        feito = importar.Importador(base, app.DADOS, caminhos={"config.yaml": app.CAMINHO_CONFIG}).importar_tudo()
        for nome, motivo in sorted((feito.get("falhas") or {}).items()):
            print("Documento não importado: {} ({})".format(nome, motivo))
        with open(app.CAMINHO_CONFIG, "r", encoding="utf-8") as arq:
            lido = app.yaml.safe_load(arq) or {}
        hoje = app._derivar_config(lido, app._ajustes.atuais(), app._cadastro_ativo(avisar=False))
        diferencas = conferir.comparar(hoje, conferir.como_config(base, app._derivar_config))
    finally:
        shutil.rmtree(pasta, ignore_errors=True)
    if not diferencas and not feito.get("falhas"):
        print("Base igual à configuração de hoje.")
        return 0
    if diferencas:
        print("A Base difere da configuração de hoje em {} caminho(s):".format(len(diferencas)))
        for caminho in diferencas:
            print("  " + caminho)
    return 1


def _secundario(app, conferir, formas, Base):
    base = Base(os.path.join(app.DADOS, "base"))
    copia = base.ler("config")
    if copia is None:
        print("Este PC ainda não tem a cópia da Base. Pareie com o principal (parear_este_pc.py) e espere 10 s.")
        return 0
    with open(app.CAMINHO_CONFIG, "r", encoding="utf-8") as arq:
        aqui, _segredos = formas.separar_segredos(app.yaml.safe_load(arq) or {})
    diferencas = conferir.comparar(aqui, copia)
    print("Caminhos em que este PC difere do principal: {}".format(len(diferencas)))
    for caminho in diferencas:
        print("  " + caminho)
    return 0


def main():
    import app
    from ponte.base import Base, conferir, formas, importar
    app._carregar_maquina()
    if app._maquina["principal"] is None:
        return _principal(app, conferir, importar, Base)
    return _secundario(app, conferir, formas, Base)


if __name__ == "__main__":
    sys.exit(main())
