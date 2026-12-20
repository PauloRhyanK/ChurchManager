"""Registro em arquivo (Alicerce, spec secao 8.2).

registro/AAAA-MM-DD.log, uma linha JSON por acontecimento: partida e parada,
equipamento que caiu ou voltou, cada comando (o que, quem, resultado e quanto
levou), cada revisao da Base e cada copia, e os erros com o rastro. E o
arquivo para investigar depois; o historico por culto, que as telas mostram,
continua sendo o `historico.py`.

Cada linha: {"quando", "nivel", "origem", "o_que", "quem", ...campos}. Todo
texto passa por `historico.limpar`, que tira o que parece segredo. Guarda
`reter_dias` (30) e apaga o resto na criacao e na virada do dia.

A linha e acrescentada ao arquivo do dia numa escrita so, como no historico e
no diario da Base: reescrever o arquivo inteiro a cada linha seria caro e nao
protege nada a mais.

NENHUM METODO LEVANTA EXCECAO. O registro e chamado de dentro de rotas, laços
e ganchos de erro: disco cheio, pasta sem permissao ou valor estranho nos
campos nunca derrubam quem anotou. No pior caso a linha se perde.
"""

import datetime
import json
import os
import re
import threading
import time
import traceback

from ponte import historico

RETER_DIAS = 30
LIMITE_DO_RASTRO = 4000
_DIA = re.compile(r"^(\d{4}-\d{2}-\d{2})\.log$")
# Campos que vem de fora (diferencas, quem, resultado) podem ser grandes ou
# aninhados: o registro guarda uma amostra limitada, nunca o objeto inteiro.
_FUNDO_MAXIMO = 6
_ITENS_MAXIMOS = 200


def _limpo(valor, fundo=0):
    """O valor pronto para JSON, com todo texto passado por `limpar`."""
    if valor is None or isinstance(valor, bool):
        return valor
    if isinstance(valor, (int, float)):
        return valor if valor == valor and valor not in (float("inf"), float("-inf")) else str(valor)
    if fundo < _FUNDO_MAXIMO:
        if isinstance(valor, dict):
            return {historico.limpar(k, 80): _limpo(v, fundo + 1)
                    for k, v in list(valor.items())[:_ITENS_MAXIMOS]}
        if isinstance(valor, (list, tuple, set, frozenset)):
            return [_limpo(v, fundo + 1) for v in list(valor)[:_ITENS_MAXIMOS]]
    return historico.limpar(valor)


class Registro:
    def __init__(self, pasta, agora=time.time, reter_dias=RETER_DIAS):
        self._pasta = pasta
        self._agora = agora
        self._reter_dias = reter_dias
        self._tranca = threading.Lock()
        self._limpo_em = None
        with self._tranca:
            self._apagar_velhos(self._dia())

    # -- o dia ---------------------------------------------------------------
    def _instante(self):
        try:
            return float(self._agora())
        except Exception:
            return time.time()

    def _dia(self, instante=None):
        return time.strftime("%Y-%m-%d", time.localtime(self._instante() if instante is None else instante))

    def caminho_de_hoje(self):
        try:
            return os.path.join(self._pasta, self._dia() + ".log")
        except Exception:
            return os.path.join(str(self._pasta), "registro.log")

    def _apagar_velhos(self, hoje):
        """Apaga os dias de mais de `reter_dias`. Chamado com a tranca."""
        self._limpo_em = hoje
        try:
            limite = datetime.date.fromisoformat(hoje) - datetime.timedelta(days=self._reter_dias)
            nomes = os.listdir(self._pasta)
        except Exception:
            return
        for nome in nomes:
            achado = _DIA.match(nome)
            try:
                if achado and datetime.date.fromisoformat(achado.group(1)) < limite:
                    os.remove(os.path.join(self._pasta, nome))
            except (ValueError, OSError):
                continue

    # -- anotar --------------------------------------------------------------
    def anotar(self, o_que, nivel="info", origem="ponte", quem=None, **campos):
        try:
            instante = self._instante()
            linha = {"quando": datetime.datetime.fromtimestamp(instante).astimezone().isoformat(timespec="seconds"),
                     "nivel": _limpo(nivel), "origem": _limpo(origem), "o_que": _limpo(o_que), "quem": _limpo(quem)}
            for chave, valor in campos.items():
                chave = historico.limpar(chave, 80)
                if chave not in linha:
                    # O rastro guarda o fim (tipo e mensagem do erro), ate
                    # LIMITE_DO_RASTRO; o resto corta em 300, como o historico.
                    linha[chave] = (historico.limpar(valor, None)[-LIMITE_DO_RASTRO:]
                                    if chave == "rastro" and isinstance(valor, str) else _limpo(valor))
            dados = (json.dumps(linha, ensure_ascii=False) + "\n").encode("utf-8", "replace")
            dia = self._dia(instante)
            with self._tranca:
                try:
                    os.makedirs(self._pasta, exist_ok=True)
                    with open(os.path.join(self._pasta, dia + ".log"), "ab") as arq:
                        arq.write(dados)
                except OSError:
                    return
                if self._limpo_em != dia:
                    self._apagar_velhos(dia)
        except Exception:
            return

    def erro(self, o_que, excecao=None, origem="ponte"):
        try:
            if excecao is not None:
                rastro = "".join(traceback.format_exception(type(excecao), excecao, excecao.__traceback__))
            else:
                rastro = traceback.format_exc()
                if rastro.strip() == "NoneType: None":
                    rastro = ""
            # O fim do rastro e o que importa (o tipo e a mensagem): o corte
            # guarda os ultimos caracteres, depois de limpar o texto inteiro.
            campos = {"rastro": historico.limpar(rastro, None)[-LIMITE_DO_RASTRO:]} if rastro else {}
            self.anotar(o_que, nivel="erro", origem=origem, **campos)
        except Exception:
            return
