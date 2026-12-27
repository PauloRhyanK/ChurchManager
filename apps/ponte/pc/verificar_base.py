"""Confere a Base da igreja com a configuracao deste PC. Nunca mostra valor.

    python verificar_base.py

No PC principal: monta uma Base numa pasta temporaria a partir dos arquivos
deste PC e confere se ela gera o mesmo config que a Ponte usa. Sai com 0 se
for igual e 1 se nao for.

Num PC secundario (com `principal` no maquina.yaml): lista os caminhos em que
o config.yaml daqui difere da copia da Base que veio do principal. Essa lista
e a entrada do passo B. Sai com 0.

    python verificar_base.py --historico [n]     # as n ultimas revisoes (padrao 20)
    python verificar_base.py --desfazer <rev>    # so no principal
    python verificar_base.py --sem-par [dias]    # comandos sem identificacao (padrao 7)

Esses dois falam com a Ponte aberta neste PC (http://127.0.0.1:<porta>; a
porta vem do servidor.porta do config, com PONTE_PORTA por cima). Segredo
nunca aparece: o diario so guarda o caminho dele.

`--sem-par` le o registro deste PC (registro/AAAA-MM-DD.log, sem abrir a
Ponte) e conta, por dia e rota, os comandos que chegaram sem dizer de que
aparelho vinham: sao os aparelhos que falta parear.
"""

import datetime
import json
import os
import re
import shutil
import sys
import tempfile
import urllib.error
import urllib.request

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

# O `quem` de um comando sem cookie de aparelho pareado (app.py, _quem_pediu).
SEM_IDENTIFICACAO = "sem identificação"
_DIA = re.compile(r"^(\d{4}-\d{2}-\d{2})\.log$")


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


def _porta_local():
    porta = os.environ.get("PONTE_PORTA")
    if not porta:
        try:
            import yaml
            caminho = os.environ.get("PONTE_CONFIG") or os.path.join(AQUI, "config.yaml")
            with open(caminho, "r", encoding="utf-8-sig") as arq:
                porta = ((yaml.safe_load(arq) or {}).get("servidor") or {}).get("porta")
        except (OSError, ValueError):
            porta = None
    return int(porta or 8700)


def _pedir(metodo, caminho, corpo=None):
    """(codigo, json) de um pedido a Ponte aberta neste PC."""
    url = "http://127.0.0.1:{}{}".format(_porta_local(), caminho)
    dados = json.dumps(corpo).encode("utf-8") if corpo is not None else None
    pedido = urllib.request.Request(url, data=dados, method=metodo,
                                    headers={"Content-Type": "application/json"} if dados else {})
    try:
        with urllib.request.urlopen(pedido, timeout=10) as resposta:
            return resposta.status, json.loads(resposta.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as erro:
        try:
            return erro.code, json.loads(erro.read().decode("utf-8") or "{}")
        except ValueError:
            return erro.code, {}


def _quem(linha):
    quem = linha.get("quem") or {}
    if not isinstance(quem, dict):
        return str(quem)
    partes = [quem.get("pessoa"), quem.get("aparelho"), quem.get("posto")]
    return " / ".join(str(p) for p in partes if p) or "?"


def _historico(n):
    try:
        codigo, dados = _pedir("GET", "/api/base/historico?n={}".format(n))
    except OSError:
        print("A Ponte não está aberta neste PC (porta {}).".format(_porta_local()))
        return 1
    if codigo != 200:
        print("Não deu: {}".format(dados.get("erro") or codigo))
        return 1
    for linha in dados.get("revisoes") or []:
        extra = " (desfaz {})".format(linha["desfaz"]) if linha.get("desfaz") else ""
        print("{:>6}  {}  {:<20}  {}{}".format(linha.get("rev"), linha.get("quando", "")[:19],
                                              linha.get("documento", ""), _quem(linha), extra))
    return 0


def _desfazer(rev):
    try:
        codigo, dados = _pedir("POST", "/api/base/desfazer", {"rev": rev})
    except OSError:
        print("A Ponte não está aberta neste PC (porta {}).".format(_porta_local()))
        return 1
    if codigo != 200:
        print("Não deu: {}".format(dados.get("erro") or codigo))
        return 1
    print("Revisão {} desfeita: revisão nova {}.".format(rev, dados.get("rev")))
    return 0


def _pasta_de_dados():
    """Igual ao DADOS do app.py, sem importar o app."""
    if os.environ.get("PONTE_SIMULAR") == "1":
        return os.environ.get("PONTE_ESTADO") or os.path.join(AQUI, "_treino")
    return AQUI


def _sem_par(dias):
    """Por dia e rota, quantos comandos chegaram sem identificacao nos
    ultimos `dias` dias (hoje incluido)."""
    pasta = os.path.join(_pasta_de_dados(), "registro")
    primeiro = datetime.date.today() - datetime.timedelta(days=dias - 1)
    contagem = {}
    try:
        nomes = sorted(os.listdir(pasta))
    except OSError:
        nomes = []
    for nome in nomes:
        achado = _DIA.match(nome)
        try:
            if not achado or datetime.date.fromisoformat(achado.group(1)) < primeiro:
                continue
        except ValueError:
            continue
        try:
            with open(os.path.join(pasta, nome), "r", encoding="utf-8", errors="replace") as arq:
                linhas = arq.readlines()
        except OSError:
            continue
        for texto in linhas:
            try:
                linha = json.loads(texto)
            except ValueError:
                continue
            if not isinstance(linha, dict) or linha.get("o_que") != "comando":
                continue
            quem = linha.get("quem")
            if (quem.get("aparelho") if isinstance(quem, dict) else quem) != SEM_IDENTIFICACAO:
                continue
            chave = (achado.group(1), str(linha.get("rota") or "?"))
            contagem[chave] = contagem.get(chave, 0) + 1
    if not contagem:
        print("Nenhum comando sem identificação nos últimos {} dia(s).".format(dias))
        return 0
    print("Comandos sem identificação nos últimos {} dia(s): pareie esses aparelhos.".format(dias))
    for (dia, rota), total in sorted(contagem.items()):
        print("  {}  {:<40} {}".format(dia, rota, total))
    return 0


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] == "--historico":
        try:
            n = int(argv[1]) if len(argv) > 1 else 20
        except ValueError:
            print("Uso: python verificar_base.py --historico [n]")
            return 2
        return _historico(n)
    if argv and argv[0] == "--desfazer":
        try:
            rev = int(argv[1])
        except (IndexError, ValueError):
            print("Uso: python verificar_base.py --desfazer <revisão>")
            return 2
        return _desfazer(rev)
    if argv and argv[0] == "--sem-par":
        try:
            dias = int(argv[1]) if len(argv) > 1 else 7
        except ValueError:
            dias = 0
        if dias < 1:
            print("Uso: python verificar_base.py --sem-par [dias]")
            return 2
        return _sem_par(dias)
    import app
    from ponte.base import Base, conferir, formas, importar
    app._carregar_maquina()
    if app._maquina["principal"] is None:
        return _principal(app, conferir, importar, Base)
    return _secundario(app, conferir, formas, Base)


if __name__ == "__main__":
    sys.exit(main())
