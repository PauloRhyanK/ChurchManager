"""A copia da Base nos PCs secundarios (passo A do Alicerce).

O secundario BUSCA no principal, como o seguidor da luz: conexao de saida de
quem esta atras, a cada 5 s. Pede so o que mudou depois da revisao que ja
tem (`GET /api/base/desde?rev=N&id=X`) e grava com `Base.aplicar_de_fora`.
Sem o principal, segue com a ultima copia; o retrato diz desde quando a Base
nao chega (`em` e o instante da ultima copia boa).

Os segredos nao viajam entre PCs: o principal manda o pacote sem eles.

O PC secundario se identifica com um pareamento feito uma vez, pelo comando
`parear_este_pc.py`, que guarda o token do cookie `ponte_aparelho` em
`<dados>/este-pc/par.json`. `ler_token` e `gravar_token` sao o unico caminho
para esse arquivo.

`buscar(rev, id_da_base)` e de quem cria a Copia (o app.py) e devolve
(corpo, codigo HTTP). Sem `par.json` ele pode devolver
({"erro": ..., "nao_autorizado": True}, 403) sem ir a rede: o retrato passa a
dizer que este PC ainda nao foi pareado, que e a verdade.
"""

import json
import os
import tempfile
import threading
import time

PASTA_DO_PC = "este-pc"
ARQUIVO_DO_PAR = "par.json"
AVISO_DE_FALHA_A_CADA = 3600.0

ERRO_SEM_PAR = "este PC ainda não foi pareado com o principal"
ERRO_BASE_DESLIGADA = "o principal está com a Base desligada"


class Copia:
    def __init__(self, base, buscar, registrar=None, pausa=5.0, pausa_com_erro=30.0):
        self._base = base
        self._buscar = buscar
        self._registrar = registrar
        self.pausa = pausa
        self.pausa_com_erro = pausa_com_erro
        self._tranca = threading.Lock()
        self._falha_avisada_em = None    # None: nenhuma falha em curso
        self._linha = None
        self._parar = threading.Event()
        self._estado = {"ok": None, "em": None, "rev": _rev_de(base), "erro": None}

    def uma_vez(self):
        """A revisao depois de aplicar o que veio do principal; None se falhou.
        Nunca levanta excecao."""
        with self._tranca:
            try:
                return self._uma_vez()
            except Exception as erro:
                return self._falhou("a cópia não foi gravada ({})".format(type(erro).__name__))

    def _uma_vez(self):
        rev_antes, id_antes = self._base.rev(), self._base.id()
        try:
            corpo, codigo = self._buscar(rev_antes, id_antes)
        except Exception as erro:
            # Rede fora, principal desligado, tempo esgotado. O texto do erro
            # de rede nao leva o endereco nem o token.
            return self._falhou("o principal não respondeu ({}: {})".format(type(erro).__name__, str(erro)[:120]))
        if codigo == 403:
            return self._falhou(ERRO_SEM_PAR)
        if codigo == 404:
            return self._falhou(ERRO_BASE_DESLIGADA)
        if codigo != 200:
            return self._falhou("o principal respondeu {}".format(codigo))
        if not isinstance(corpo, dict) or not isinstance(corpo.get("rev"), int) or isinstance(corpo.get("rev"), bool):
            return self._falhou("o principal respondeu sem a Base")
        try:
            rev = self._base.aplicar_de_fora(corpo)
        except Exception as erro:
            return self._falhou("a cópia recebida não foi gravada ({})".format(type(erro).__name__))
        self._falha_avisada_em = None
        self._estado = {"ok": True, "em": time.time(), "rev": rev, "erro": None}
        if rev != rev_antes or _id_de(self._base) != id_antes:
            self._anotar("cópia da Base", rev=rev, antes=rev_antes)
        return rev

    def _falhou(self, motivo):
        self._estado = dict(self._estado, ok=False, erro=motivo, rev=_rev_de(self._base))
        # Na primeira falha, e depois no maximo uma vez por hora enquanto
        # durar: um principal desligado a tarde inteira nao enche o registro.
        agora = time.monotonic()
        if self._falha_avisada_em is None or agora - self._falha_avisada_em >= AVISO_DE_FALHA_A_CADA:
            self._falha_avisada_em = agora
            self._anotar("cópia da Base falhou", nivel="aviso", erro=motivo)
        return None

    def retrato(self):
        """{"ok": True/False/None, "em": instante da ultima copia boa ou None,
        "rev": revisao desta copia, "erro": texto em pt-BR ou None}."""
        return dict(self._estado)

    # -- laco em linha de fundo ------------------------------------------------------
    def comecar(self):
        if self.vivo():
            return
        self._parar = threading.Event()
        self._linha = threading.Thread(target=self._laco, args=(self._parar,),
                                       name="copia-da-base", daemon=True)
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
            rev = self.uma_vez()
            parar.wait(self.pausa if rev is not None else self.pausa_com_erro)

    def _anotar(self, o_que, **campos):
        if not self._registrar:
            return
        campos.setdefault("origem", "copia")
        try:
            self._registrar(o_que, **campos)
        except Exception:
            pass    # o registro nunca derruba a copia


def _rev_de(base):
    try:
        return base.rev()
    except Exception:
        return None


def _id_de(base):
    try:
        return base.id()
    except Exception:
        return None


# -- o pareamento deste PC com o principal ------------------------------------------
def caminho_do_par(dados):
    return os.path.join(dados, PASTA_DO_PC, ARQUIVO_DO_PAR)


def ler_token(dados):
    """O token guardado por `parear_este_pc.py`, ou None. Nunca levanta."""
    try:
        with open(caminho_do_par(dados), "r", encoding="utf-8") as arquivo:
            token = (json.load(arquivo) or {}).get("token")
    except Exception:
        return None
    return token.strip() if isinstance(token, str) and token.strip() else None


def gravar_token(dados, token):
    """Grava <dados>/este-pc/par.json ({"token": ...}), so o dono le onde o
    sistema permitir. Arquivo provisorio e troca: um par.json pela metade
    nunca fica no lugar do bom. Levanta OSError se o disco recusar."""
    if not isinstance(token, str) or not token.strip():
        raise ValueError("token vazio")
    pasta = os.path.join(dados, PASTA_DO_PC)
    os.makedirs(pasta, mode=0o700, exist_ok=True)
    # mkstemp ja cria o arquivo so para o dono (0600).
    descritor, provisorio = tempfile.mkstemp(dir=pasta, prefix=".par-", suffix=".tmp")
    try:
        with os.fdopen(descritor, "w", encoding="utf-8") as arquivo:
            json.dump({"token": token.strip()}, arquivo)
            arquivo.flush()
            os.fsync(arquivo.fileno())
        os.replace(provisorio, caminho_do_par(dados))
    except BaseException:
        try:
            os.remove(provisorio)
        except OSError:
            pass
        raise
    try:
        os.chmod(caminho_do_par(dados), 0o600)
    except OSError:
        pass
