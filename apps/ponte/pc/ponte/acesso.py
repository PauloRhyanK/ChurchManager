"""Quem pode usar o painel do operador e as telas de conteudo (spec §6).

  * O proprio PC (loopback) e sempre o operador local.
  * Outro aparelho so entra PAREADO: no PC, o operador gera um codigo de 6
    digitos (vale 10 minutos, um uso, com o perfil escolhido); no aparelho,
    a pessoa digita o codigo e o nome. O aparelho recebe um cookie aleatorio;
    o servidor guarda so o hash. Funciona sem internet. Nao confia em IP nem
    em Wi-Fi.
  * Perfis: operador (comanda), supervisor (comanda so enquanto o operador
    local liberar a intervencao), acompanhar (so olha). Revogar e na hora.
  * Cada comando leva o nome do aparelho para o historico (autoria).
"""

import hashlib
import hmac
import json
import os
import secrets
import threading
import time

PERFIS = {
    "operador": "Opera: comanda projeção, transmissão e luz",
    "supervisor": "Acompanha e pode intervir quando o operador liberar",
    "acompanhar": "Só acompanha; não comanda nada",
    "pc": "PC da igreja: grava pela Base, não comanda",
}
COOKIE = "ponte_aparelho"
VALIDADE_CODIGO = 600
TENTATIVAS = 5


def _hash(texto):
    return hashlib.sha256(str(texto).encode("utf-8")).hexdigest()


class Acesso:
    def __init__(self, caminho, agora=time.time):
        self._caminho = caminho
        self._agora = agora
        self._tranca = threading.Lock()
        self._erros = {}           # endereco -> [instantes]
        self._dados = {"codigos": [], "aparelhos": [], "intervencao_ate": 0}
        try:
            with open(caminho, "r", encoding="utf-8") as arq:
                lido = json.load(arq) or {}
            self._dados.update({k: lido.get(k, v) for k, v in self._dados.items()})
        except (OSError, ValueError):
            pass

    def _gravar(self):
        temp = self._caminho + ".tmp"
        try:
            pasta = os.path.dirname(self._caminho)
            if pasta:
                os.makedirs(pasta, exist_ok=True)
            with open(temp, "w", encoding="utf-8") as arq:
                json.dump(self._dados, arq)
            os.replace(temp, self._caminho)
        except OSError:
            pass

    # -- codigo de pareamento (so o PC local gera) -----------------------------
    def gerar_codigo(self, perfil):
        if perfil not in PERFIS:
            raise ValueError("perfil desconhecido")
        codigo = "{:06d}".format(secrets.randbelow(1000000))
        with self._tranca:
            agora = self._agora()
            self._dados["codigos"] = [c for c in self._dados["codigos"] if c["expira"] > agora]
            self._dados["codigos"].append({"hash": _hash(codigo), "perfil": perfil, "expira": agora + VALIDADE_CODIGO})
            self._gravar()
        return codigo

    def parear(self, codigo, nome, endereco=""):
        """Devolve (token, aparelho) ou levanta ValueError."""
        with self._tranca:
            agora = self._agora()
            recentes = [t for t in self._erros.get(endereco, []) if agora - t < 300]
            if len(recentes) >= TENTATIVAS:
                raise ValueError("muitas tentativas erradas. Espere alguns minutos.")
            alvo = _hash(str(codigo).strip())
            achado = next((c for c in self._dados["codigos"]
                           if c["expira"] > agora and hmac.compare_digest(c["hash"], alvo)), None)
            if achado is None:
                self._erros[endereco] = recentes + [agora]
                raise ValueError("código errado ou vencido")
            self._dados["codigos"].remove(achado)
            token = secrets.token_urlsafe(32)
            aparelho = {"id": secrets.token_hex(4), "nome": str(nome or "Aparelho").strip()[:40] or "Aparelho",
                        "perfil": achado["perfil"], "hash": _hash(token), "criado": agora, "visto": agora}
            self._dados["aparelhos"].append(aparelho)
            self._gravar()
            return token, self._publico(aparelho)

    # -- quem e este pedido --------------------------------------------------------
    def quem(self, token):
        if not token:
            return None
        alvo = _hash(token)
        with self._tranca:
            for a in self._dados["aparelhos"]:
                if hmac.compare_digest(a["hash"], alvo):
                    if self._agora() - a.get("visto", 0) > 60:
                        a["visto"] = self._agora()
                        self._gravar()
                    return self._publico(a)
        return None

    def pode_comandar(self, aparelho):
        if aparelho is None:
            return False
        if aparelho["perfil"] == "operador":
            return True
        if aparelho["perfil"] == "supervisor":
            return self._agora() < float(self._dados.get("intervencao_ate") or 0)
        return False

    # -- gestao (so o PC local) ----------------------------------------------------
    def liberar_intervencao(self, minutos):
        with self._tranca:
            self._dados["intervencao_ate"] = self._agora() + max(0, int(minutos)) * 60 if minutos else 0
            self._gravar()
            return self._dados["intervencao_ate"]

    def revogar(self, aparelho_id):
        with self._tranca:
            antes = len(self._dados["aparelhos"])
            self._dados["aparelhos"] = [a for a in self._dados["aparelhos"] if a["id"] != aparelho_id]
            self._gravar()
            return len(self._dados["aparelhos"]) != antes

    def retrato(self):
        with self._tranca:
            agora = self._agora()
            return {"aparelhos": [self._publico(a) for a in self._dados["aparelhos"]],
                    "codigos_ativos": sum(1 for c in self._dados["codigos"] if c["expira"] > agora),
                    "intervencao_ate": self._dados.get("intervencao_ate") if (self._dados.get("intervencao_ate") or 0) > agora else None,
                    "perfis": PERFIS}

    @staticmethod
    def _publico(a):
        return {"id": a["id"], "nome": a["nome"], "perfil": a["perfil"], "criado": a.get("criado"), "visto": a.get("visto")}
