"""Historico operacional por culto (spec §5.6).

Cada linha do "Aconteceu agora" tambem vai para um arquivo por dia
(historico/AAAA-MM-DD.jsonl), com o estado do culto e o momento. Assim o
historico sobrevive a reinicio e da para conferir depois: horarios, acoes,
autoria, falhas, intervencoes e encerramento.

Segredos nao entram: o texto passa por `limpar`, que tira o que parece
token, chave de transmissao ou senha. Retencao: RETER_DIAS (apaga o resto).
"""

import datetime
import json
import os
import re
import threading
import time

RETER_DIAS = 120
_SEGREDO = re.compile(r"(token|chave|key|senha|password|secret)\s*[=:]\s*\S+", re.IGNORECASE)
_LONGO = re.compile(r"\b[A-Za-z0-9_\-]{32,}\b")


def limpar(texto, limite=300):
    """Tira o que parece segredo e corta em `limite` caracteres (None: sem corte)."""
    texto = _SEGREDO.sub(lambda m: m.group(1) + "=***", str(texto or ""))
    return _LONGO.sub("***", texto)[:limite]


class Historico:
    def __init__(self, pasta, contexto=None, hoje=None):
        self._pasta = pasta
        self._contexto = contexto or (lambda: {})
        self._hoje = hoje or (lambda: datetime.date.today().isoformat())
        self._tranca = threading.Lock()
        self._limpo_em = None

    def _arquivo(self, dia):
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(dia)):
            raise ValueError("dia inválido")
        return os.path.join(self._pasta, "{}.jsonl".format(dia))

    def anotar(self, titulo, ok, detalhe, origem):
        try:
            ctx = self._contexto() or {}
        except Exception:
            ctx = {}
        linha = {"em": time.time(), "hora": time.strftime("%H:%M:%S"), "titulo": limpar(titulo), "ok": bool(ok),
                 "detalhe": limpar(detalhe), "autor": limpar(origem)[:60], "estado": ctx.get("estado"),
                 "momento": ctx.get("momento")}
        with self._tranca:
            try:
                os.makedirs(self._pasta, exist_ok=True)
                with open(self._arquivo(self._hoje()), "a", encoding="utf-8") as arq:
                    arq.write(json.dumps(linha, ensure_ascii=False) + "\n")
            except OSError:
                return
            if self._limpo_em != self._hoje():
                self._limpo_em = self._hoje()
                self._apagar_velhos()

    def _apagar_velhos(self):
        limite = datetime.date.fromisoformat(self._hoje()) - datetime.timedelta(days=RETER_DIAS)
        for nome in os.listdir(self._pasta):
            try:
                if nome.endswith(".jsonl") and datetime.date.fromisoformat(nome[:10]) < limite:
                    os.remove(os.path.join(self._pasta, nome))
            except (ValueError, OSError):
                continue

    def dias(self):
        try:
            return sorted((n[:10] for n in os.listdir(self._pasta) if n.endswith(".jsonl")), reverse=True)
        except OSError:
            return []

    def do_dia(self, dia):
        arquivo = self._arquivo(dia)        # ValueError se o dia nao for AAAA-MM-DD
        try:
            with open(arquivo, "r", encoding="utf-8") as arq:
                linhas = [json.loads(l) for l in arq if l.strip()]
        except (OSError, ValueError):
            return {"dia": dia, "linhas": [], "resumo": {}}
        falhas = [l for l in linhas if not l.get("ok")]
        resumo = {"acoes": len(linhas), "falhas": len(falhas),
                  "inicio": linhas[0]["hora"] if linhas else None, "fim": linhas[-1]["hora"] if linhas else None,
                  "autores": sorted({l.get("autor") or "" for l in linhas} - {""})}
        return {"dia": dia, "linhas": linhas, "resumo": resumo}
