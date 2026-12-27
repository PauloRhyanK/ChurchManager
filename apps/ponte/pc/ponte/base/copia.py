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

`buscar(rev, id_da_base, marca)` e de quem cria a Copia (o app.py) e devolve
(corpo, codigo HTTP). `marca` e a da revisao em que esta copia esta
(`Base.marca()`, ou None): com ela o principal ve se esta copia gravou
sozinha enquanto ele estava fora (`pacote_desde`). Sem `par.json` ele pode devolver
({"erro": ..., "nao_autorizado": True}, 403) sem ir a rede: o retrato passa a
dizer que este PC ainda nao foi pareado, que e a verdade.

Passo B: num secundario, o que uma tela grava no modo base vai ao principal
pelo `Encaminhador` (so as mudancas, `POST /api/base/gravar`), e a gravacao
so termina quando a copia volta (`Copia.esperar`). O pareamento precisa ter
o perfil `pc`.

Quando o principal volta e esta copia tinha mudancas que ele nao tem, o
pacote vem inteiro com "divergiu": as mudancas so daqui vao para
base/conflito/ (`Base.guardar_conflito`), a copia passa a ser a do principal
e o registro avisa. A Ponte nao mistura sozinha.
"""

import json
import os
import tempfile
import threading
import time

from . import formas
from .loja import ErroDaBase

PASTA_DO_PC = "este-pc"
ARQUIVO_DO_PAR = "par.json"
AVISO_DE_FALHA_A_CADA = 3600.0
COOKIE = "ponte_aparelho"    # o mesmo de ponte/acesso.py
PAUSA_AO_ESPERAR = 0.2

ERRO_SEM_PAR = "este PC ainda não foi pareado com o principal"
ERRO_BASE_DESLIGADA = "o principal está com a Base desligada"
ERRO_SEM_CONTATO = "sem contato com o PC principal; nada foi gravado"
AVISO_DE_CONFLITO = "a Base deste PC tinha mudanças que o principal não tem"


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
        self._conflito = None            # {"em", "pasta", "revisoes"} da ultima divergencia

    def uma_vez(self):
        """A revisao depois de aplicar o que veio do principal; None se falhou.
        Nunca levanta excecao."""
        rev, avisos = self._buscar_e_aplicar()
        for nomes, da_revisao in avisos:
            self._base.avisar_mudanca(nomes, da_revisao)
        return rev

    def _buscar_e_aplicar(self):
        """(rev ou None, avisos adiados). Os modulos sao avisados FORA da
        tranca: um modulo que esta salvando segura a tranca dele enquanto
        espera a copia, e avisar com a tranca da copia na mao pararia os dois."""
        avisos = []
        with self._tranca:
            try:
                return self._uma_vez(avisos), avisos
            except Exception as erro:
                return self._falhou("a cópia não foi gravada ({})".format(type(erro).__name__)), avisos

    def _uma_vez(self, avisos):
        rev_antes, id_antes, marca = self._base.rev(), self._base.id(), self._base.marca()
        try:
            corpo, codigo = self._buscar(rev_antes, id_antes, marca)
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
        divergiu, pasta = corpo.get("divergiu") is True, None
        if divergiu:
            try:
                pasta = self._base.guardar_conflito(corpo)
            except Exception as erro:
                # Sem guardar o que so daqui tinha, a copia nao troca nada.
                return self._falhou("as mudanças só deste PC não foram guardadas ({})".format(type(erro).__name__))
        try:
            rev = self._base.aplicar_de_fora(corpo, substituir=divergiu, adiar=avisos)
        except Exception as erro:
            return self._falhou("a cópia recebida não foi gravada ({})".format(type(erro).__name__))
        if pasta is not None:
            linhas = _linhas_em(os.path.join(pasta, "revisoes.jsonl"))
            self._conflito = {"em": time.time(), "pasta": pasta, "revisoes": linhas}
            self._anotar(AVISO_DE_CONFLITO, nivel="aviso", pasta=pasta, revisoes=linhas)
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

    def esperar(self, rev, ate=5.0, nome=None):
        """Busca no principal (`uma_vez`) ate a revisao daqui chegar a `rev`,
        ou ate passarem `ate` segundos. True se chegou. Busca pelo menos uma
        vez: a revisao daqui pode ja ter o numero `rev` e ser outra (uma Base
        que gravou sozinha enquanto o principal estava fora).

        `nome`: o documento que esta sendo gravado. Quem espera e o modulo
        dele, com a tranca do modulo na mao; os avisos dos outros documentos
        saem por outra linha, para nao esperar a tranca de outro modulo."""
        limite = time.monotonic() + max(0.0, float(ate))
        while True:
            _rev, avisos = self._buscar_e_aplicar()
            self._avisar_de_quem_espera(avisos, nome)
            atual = _rev_de(self._base)
            if atual is not None and atual >= rev:
                return True
            falta = limite - time.monotonic()
            if falta <= 0:
                return False
            time.sleep(min(PAUSA_AO_ESPERAR, falta))

    def _avisar_de_quem_espera(self, avisos, nome):
        outros = []
        for nomes, rev in avisos:
            daqui = [n for n in nomes if nome is None or n in (nome, nome + "_segredos")]
            if daqui:
                self._base.avisar_mudanca(daqui, rev)
            resto = [n for n in nomes if n not in daqui]
            if resto:
                outros.append((resto, rev))
        if outros:
            threading.Thread(target=lambda: [self._base.avisar_mudanca(n, r) for n, r in outros],
                             name="avisos-da-copia", daemon=True).start()

    def retrato(self):
        """{"ok": True/False/None, "em": instante da ultima copia boa ou None,
        "rev": revisao desta copia, "erro": texto em pt-BR ou None,
        "conflito": {"em", "pasta", "revisoes"} da ultima vez que esta copia
        divergiu do principal, ou None}."""
        retrato = dict(self._estado)
        retrato["conflito"] = dict(self._conflito) if self._conflito else None
        return retrato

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


class Encaminhador:
    """Num PC secundario, leva ao principal o que uma tela gravou no modo
    base (a porta chama, ponte/base/porta.py) e espera a copia voltar.

    `pedir(metodo, caminho, corpo, timeout=, cabecalhos=) -> (corpo, codigo)`
    e o `_pedir_ao_principal` do app.py. `token`: o do pareamento, ou uma
    funcao que o le (`lambda: ler_token(dados)`), para um pareamento feito com
    a Ponte rodando valer sem reiniciar.

    Chamado como `(nome, mudancas, rev_da_copia, quem)`, devolve a revisao do
    principal. Recusa do principal ou principal fora: ErroDaBase, e nada muda
    aqui (a copia local so muda quando volta do principal)."""

    def __init__(self, pedir, copia, token, ate=5.0):
        self._pedir = pedir
        self._copia = copia
        self._token = token
        self.ate = ate

    def __call__(self, nome, mudancas, rev_da_copia, quem):
        token = self._token() if callable(self._token) else self._token
        if not token:
            raise ErroDaBase(ERRO_SEM_PAR + "; nada foi gravado")
        try:
            # Para a viagem: chave que nao e texto e data passam pelo JSON fiel.
            corpo = {"documento": nome, "mudancas": formas.para_json(mudancas),
                     "rev_da_copia": rev_da_copia, "quem": formas.para_json(quem or {})}
        except TypeError as erro:
            raise ErroDaBase("o documento '{}' tem um valor que a Base não guarda: {}".format(nome, erro)) from erro
        try:
            resposta, codigo = self._pedir("POST", "/api/base/gravar", corpo, timeout=10.0,
                                           cabecalhos={"Cookie": "{}={}".format(COOKIE, token)})
        except Exception:      # noqa: BLE001 (rede fora, tempo esgotado, resposta que nao e JSON)
            raise ErroDaBase(ERRO_SEM_CONTATO) from None
        resposta = resposta if isinstance(resposta, dict) else {}
        if codigo != 200:
            raise ErroDaBase(resposta.get("erro") or "o principal respondeu {}; nada foi gravado".format(codigo))
        rev = resposta.get("rev")
        if not isinstance(rev, int) or isinstance(rev, bool):
            raise ErroDaBase("o principal respondeu sem a revisão")
        if not self._copia.esperar(rev, self.ate, nome=nome):
            # Gravou la; a copia chega na volta seguinte do laco.
            self._copia._anotar("cópia ainda não voltou", nivel="aviso", documento=nome, rev=rev)
        return rev


def pacote_desde(base, rev, de_id=None, marca=None):
    """O que o principal responde a `GET /api/base/desde`, sem segredos.

    Com `marca` (a da revisao `rev` da copia, mesmo id), confere se a copia
    tem a mesma historia que esta Base. Se esta Base nao tem aquela revisao,
    ou tem outra marca para ela, a copia gravou sozinha (assumiu enquanto
    este PC estava fora): vai tudo (`desde(0)`) com "divergiu": true, e a
    copia guarda em conflito/ o que so ela tinha antes de trocar tudo."""
    if marca and (de_id is None or str(de_id) == base.id()):
        try:
            rev_da_copia = int(rev)
        except (TypeError, ValueError):
            raise ErroDaBase("revisão inválida: {!r}".format(rev)) from None
        if rev_da_copia > 0 and base.marca(rev_da_copia) != str(marca):
            pacote = base.desde(0, com_segredos=False)
            pacote["divergiu"] = True
            return pacote
    return base.desde(rev, com_segredos=False, de_id=de_id)


def _linhas_em(caminho):
    try:
        with open(caminho, "r", encoding="utf-8") as arquivo:
            return sum(1 for linha in arquivo if linha.strip())
    except OSError:
        return None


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
