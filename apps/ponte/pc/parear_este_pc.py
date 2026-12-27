"""Pareia este PC secundario com o PC principal, uma vez so.

    python parear_este_pc.py <codigo>

No PC principal: Configuracoes > Aparelhos, gerar um codigo com o perfil
pc (PC da igreja). Aqui: rodar este comando com o codigo. O principal devolve
o cookie `ponte_aparelho`, e o token dele fica em `este-pc/par.json`, na
pasta de dados desta Ponte, so para o dono do arquivo. E com ele que este PC
busca a copia da Base no principal e manda a ele o que grava pela Base (so o
perfil pc grava; um PC pareado antes com outro perfil so recebe a copia).

A pasta de dados e o endereco do principal saem do mesmo lugar que o app.py
usa: `maquina.yaml` na pasta do programa, com `PONTE_PAPEL`,
`PONTE_PRINCIPAL`, `PONTE_SIMULAR` e `PONTE_ESTADO` passando por cima. Este
comando nao importa o app (subir o app abriria OBS, Holyrics e luz).

O token nunca aparece na tela.
"""

import json
import os
import sys
import urllib.error
import urllib.request

RAIZ = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, RAIZ)

CAMINHO_MAQUINA = os.path.join(RAIZ, "maquina.yaml")
COOKIE = "ponte_aparelho"    # o mesmo de ponte/acesso.py
PAPEIS = {
    "holyrics": "PC do Holyrics",
    "transmissao": "Notebook da transmissão",
    "som": "PC do som",
}


def pasta_de_dados():
    """Igual ao DADOS do app.py."""
    dados = RAIZ
    if os.environ.get("PONTE_SIMULAR") == "1":
        dados = os.environ.get("PONTE_ESTADO") or os.path.join(dados, "_treino")
    return dados


def ler_maquina():
    """(papel, nome, principal), como o _carregar_maquina() do app.py."""
    import yaml
    dados = {}
    try:
        if os.path.exists(CAMINHO_MAQUINA):
            with open(CAMINHO_MAQUINA, "r", encoding="utf-8-sig") as arquivo:
                dados = yaml.safe_load(arquivo) or {}
    except Exception as erro:
        print("[aviso] maquina.yaml ignorado: {}".format(erro))
    papel = str(os.environ.get("PONTE_PAPEL") or dados.get("papel") or "holyrics").strip()
    if papel not in PAPEIS:
        print("[aviso] papel '{}' nao existe; usando 'holyrics'".format(papel))
        papel = "holyrics"
    principal = os.environ.get("PONTE_PRINCIPAL") or dados.get("principal")
    nome = str(dados.get("nome") or PAPEIS[papel])
    principal = str(principal).rstrip("/") if principal and papel != "holyrics" else None
    return papel, nome, principal


def token_do_cookie(cabecalhos):
    """O valor do cookie ponte_aparelho nos Set-Cookie da resposta, ou None."""
    for linha in cabecalhos.get_all("Set-Cookie") or []:
        nome, _, valor = linha.split(";", 1)[0].partition("=")
        if nome.strip() == COOKIE and valor.strip().strip('"'):
            return valor.strip().strip('"')
    return None


def parear(principal, codigo, nome, papel=None):
    """(token, None) ou (None, texto do erro em pt-BR). O `papel` vira o posto
    deste PC na lista de aparelhos do principal."""
    corpo = json.dumps({"codigo": codigo, "nome": "PC: " + nome, "papel": papel}).encode("utf-8")
    try:
        pedido = urllib.request.Request(principal + "/api/parear", data=corpo, method="POST",
                                        headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(pedido, timeout=10) as resposta:
            resposta.read()
            token = token_do_cookie(resposta.headers)
    except urllib.error.HTTPError as erro:
        try:
            texto = json.loads(erro.read().decode("utf-8")).get("erro")
        except Exception:
            texto = None
        return None, "O principal recusou o pareamento: {}".format(texto or "respondeu {}".format(erro.code))
    except urllib.error.URLError as erro:
        return None, "Não consegui falar com o principal em {}: {}".format(principal, erro.reason)
    except ValueError:
        return None, ("O endereço do principal no maquina.yaml não é válido ({}). "
                      "Ele precisa começar com http://".format(principal))
    except OSError as erro:
        return None, "Não consegui falar com o principal em {}: {}".format(principal, erro)
    if not token:
        return None, ("O principal aceitou o código, mas não devolveu o pareamento. "
                      "Atualize o principal e tente de novo com um código novo.")
    return token, None


def main(argumentos):
    if len(argumentos) != 1 or not "".join(argumentos[0].split()):
        print("Uso: python parear_este_pc.py <código>")
        print("Gere o código no PC principal: Configurações › Aparelhos, perfil pc.")
        return 2
    codigo = "".join(argumentos[0].split())
    papel, nome, principal = ler_maquina()
    if not principal:
        if papel == "holyrics":
            print("Este PC é o principal (papel holyrics no maquina.yaml): não há com quem parear.")
        else:
            print("Falta o endereço do principal: escreva 'principal: http://<endereço>:8700' no maquina.yaml.")
        return 1
    token, erro = parear(principal, codigo, nome, papel)
    if erro:
        print(erro)
        return 1
    from ponte.base.copia import caminho_do_par, gravar_token
    dados = pasta_de_dados()
    try:
        gravar_token(dados, token)
    except Exception as falha:
        print("O principal aceitou, mas não consegui guardar o pareamento em {}: {}".format(
            caminho_do_par(dados), type(falha).__name__))
        print("Gere outro código no principal e rode de novo.")
        return 1
    print("Este PC foi pareado com o principal.")
    print("Nome no principal: PC: {}".format(nome))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
