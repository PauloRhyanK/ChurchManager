"""Controle do som de longe, pela URL oficial (CONTRATOS.md secao 10).

O caminho e o de sempre da Ponte: a igreja LIGA para a VPS. A versao web so
guarda o pedido numa fila; a principal busca (espelho) e repassa ao PC do som
(chave do repasse); este modulo, no PC do som, decide. Nenhuma porta aberta na
igreja, nenhum OSC fora da rede local, nenhum audio vai para a VPS.

Quem pode pedir:
  * so APARELHO PAREADO: no PC, alguem gera um codigo de uso unico (10 min) com
    nome e perfil; na web, logado com a senha da equipe, a pessoa digita o
    codigo. O aparelho cria um segredo aleatorio (cookie na web) e o PC guarda
    so o hash dele;
  * perfil operador comanda; supervisor so enquanto a intervencao estiver
    liberada no PC; acompanhar so olha;
  * a flag `controle_longe` do estudio (desligada de fabrica, so muda no PC do
    som) precisa estar ligada para executar ou desfazer;
  * pedido vale VALIDADE_S segundos e cada id_pedido so roda uma vez.

Cada recusa e cada pedido aceito vao para o RT01 com o nome e o perfil do
aparelho (`comando.remoto.*`); a execucao da acao leva o mesmo autor.
"""

import collections
import hashlib
import hmac
import json
import os
import secrets
import tempfile
import threading
import time

PERFIS = ("operador", "supervisor", "acompanhar")
VALIDADE_CODIGO = 600
VALIDADE_S = 45.0
MAX_APARELHOS = 20
_ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"     # sem 0/O e 1/I


def resumo(texto):
    return hashlib.sha256(str(texto).encode("utf-8")).hexdigest()


class ErroRemoto(ValueError):
    pass


class Remoto:
    def __init__(self, caminho, registro=None, agora=time.time):
        self.caminho = caminho
        self.registro = registro
        self._agora = agora
        self._tranca = threading.Lock()
        self._vistos = collections.OrderedDict()
        self._dados = {"codigos": [], "aparelhos": [], "intervencao_ate": 0}
        try:
            with open(caminho, encoding="utf-8") as f:
                lido = json.load(f) or {}
            for k in self._dados:
                if isinstance(lido.get(k), type(self._dados[k])):
                    self._dados[k] = lido[k]
        except (OSError, ValueError):
            pass

    def _gravar(self):
        pasta = os.path.dirname(os.path.abspath(self.caminho))
        os.makedirs(pasta, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=pasta, prefix=".remoto-", suffix=".json")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(self._dados, f, ensure_ascii=False)
        os.replace(tmp, self.caminho)

    def _limpar(self):
        agora = self._agora()
        self._dados["codigos"] = [c for c in self._dados["codigos"] if c["expira_em"] > agora]

    def _emitir(self, tipo, autor, **payload):
        if self.registro is None:
            return
        try:
            self.registro.emitir(tipo, resource="som/remoto", actor_id=str(autor)[:80], origin="operador_ponte",
                                 quality="requested", payload=dict(payload, via="web"))
        except Exception:
            pass

    # -- no PC: codigos, aparelhos, intervencao ------------------------------------
    def gerar_codigo(self, nome, perfil, autor):
        nome = " ".join(str(nome or "").split())[:40]
        if not nome:
            raise ErroRemoto("Dê um nome ao aparelho (ex.: Celular do Paulo).")
        if perfil not in PERFIS:
            raise ErroRemoto("Perfil desconhecido: use operador, supervisor ou acompanhar.")
        codigo = "".join(secrets.choice(_ALFABETO) for _ in range(8))
        with self._tranca:
            self._limpar()
            if len(self._dados["aparelhos"]) >= MAX_APARELHOS:
                raise ErroRemoto("Limite de {} aparelhos. Esqueça algum antes.".format(MAX_APARELHOS))
            self._dados["codigos"].append({"resumo": resumo(codigo), "nome": nome, "perfil": perfil,
                                           "expira_em": self._agora() + VALIDADE_CODIGO, "autor": str(autor)[:60]})
            self._gravar()
        if self.registro is not None:
            self.registro.emitir("comando.remoto.code_created", resource="som/remoto", actor_id=str(autor)[:60],
                                 origin="operador_ponte", quality="commanded", payload={"nome": nome, "perfil": perfil})
        return {"codigo": codigo, "expira_em": self._agora() + VALIDADE_CODIGO, "nome": nome, "perfil": perfil}

    def esquecer(self, aparelho_id, autor):
        with self._tranca:
            antes = len(self._dados["aparelhos"])
            self._dados["aparelhos"] = [a for a in self._dados["aparelhos"] if a["id"] != aparelho_id]
            if len(self._dados["aparelhos"]) == antes:
                raise ErroRemoto("Aparelho não encontrado.")
            self._gravar()
        if self.registro is not None:
            self.registro.emitir("comando.remoto.device_removed", resource="som/remoto", actor_id=str(autor)[:60],
                                 origin="operador_ponte", quality="commanded", payload={"aparelho": aparelho_id})
        return {"nota": "Aparelho esquecido: não comanda mais de longe."}

    def liberar_intervencao(self, minutos, autor):
        m = max(0, min(240, int(minutos or 0)))
        with self._tranca:
            self._dados["intervencao_ate"] = self._agora() + m * 60 if m else 0
            self._gravar()
        if self.registro is not None:
            self.registro.emitir("comando.remoto.intervention", resource="som/remoto", actor_id=str(autor)[:60],
                                 origin="operador_ponte", quality="commanded", payload={"minutos": m})
        return {"intervencao_ate": self._dados["intervencao_ate"] or None}

    def tela(self):
        """Para o /som (sem hash nenhum)."""
        with self._tranca:
            self._limpar()
            agora = self._agora()
            return {"aparelhos": [{k: a[k] for k in ("id", "nome", "perfil", "criado_em")}
                                  for a in self._dados["aparelhos"]],
                    "codigos": [{"nome": c["nome"], "perfil": c["perfil"], "expira_em": c["expira_em"]}
                                for c in self._dados["codigos"]],
                    "intervencao_ate": self._dados["intervencao_ate"] if self._dados["intervencao_ate"] > agora
                    else None, "perfis": list(PERFIS)}

    # -- o que vai para a versao web ------------------------------------------------
    def _pode(self, aparelho):
        if aparelho["perfil"] == "operador":
            return True, None
        if aparelho["perfil"] == "supervisor":
            if self._agora() < float(self._dados.get("intervencao_ate") or 0):
                return True, None
            return False, "Supervisor só comanda com a intervenção liberada no PC do som."
        return False, "Perfil acompanhar só olha."

    def resumo_para_web(self, estudio):
        """Retrato curto para a VPS: so hashes, nada de segredo; sem audio."""
        with self._tranca:
            self._limpar()
            codigos = [{"resumo": c["resumo"], "expira_em": c["expira_em"]} for c in self._dados["codigos"]]
            aparelhos = [{"resumo": a["resumo"], "nome": a["nome"], "perfil": a["perfil"], "pode": self._pode(a)[0]}
                         for a in self._dados["aparelhos"]]
        acoes = []
        ultimas = estudio.executor_acoes.ultimas()
        for a in estudio.acoes.listar():
            u = ultimas.get(a["id"]) or {}
            acoes.append({"id": a["id"], "nome": a["nome"], "icone": a["icone"], "confirmar": a["confirmar"],
                          "favorita": a["favorita"], "fisica": any(p["tipo"] in ("ligar", "desligar", "fader")
                                                                   for p in a["passos"]),
                          "ultima": {"status": u.get("status"), "desfazer": u.get("desfazer", False),
                                     "em": u.get("em")} if u else None})
        return {"versao": 1, "ativo": bool(estudio.flags.get("controle_longe")), "em": self._agora(),
                "codigos": codigos, "aparelhos": aparelhos, "acoes": acoes,
                "estado": {"modo": estudio.modo, "x32": estudio.x32_fresca(),
                           "escrita": estudio.guarda is not None and estudio._escrita_autorizada("web", "", None)}}

    # -- pedido vindo da web --------------------------------------------------------
    def _aparelho(self, token):
        if not isinstance(token, str) or len(token) < 32:
            return None
        h = resumo(token)
        with self._tranca:
            for a in self._dados["aparelhos"]:
                if hmac.compare_digest(a["resumo"], h):
                    return dict(a)
        return None

    def pedido(self, estudio, corpo):
        """corpo: {op: parear|executar|desfazer, id_pedido, em, token, codigo?, acao?, confirmado?}.
        -> {ok, titulo, detalhe, ...}. Nunca levanta."""
        try:
            return self._pedido(estudio, corpo if isinstance(corpo, dict) else {})
        except Exception as erro:
            return {"ok": False, "titulo": "Pedido de longe falhou", "detalhe": str(erro)[:160]}

    def _recusar(self, motivo, autor="aparelho não identificado", **extra):
        self._emitir("comando.remoto.denied", autor, motivo=motivo, **extra)
        return {"ok": False, "titulo": "Recusado pelo PC do som", "detalhe": motivo}

    def _pedido(self, estudio, c):
        op = c.get("op")
        ident = str(c.get("id_pedido") or "")[:20]
        if op not in ("parear", "executar", "desfazer"):
            return self._recusar("Pedido desconhecido.", op=str(op)[:20])
        if not ident:
            return self._recusar("Pedido sem identificador.", op=op)
        try:
            em = float(c.get("em"))
        except (TypeError, ValueError):
            return self._recusar("Pedido sem hora.", op=op)
        if abs(self._agora() - em) > VALIDADE_S:
            return self._recusar("Pedido vencido (mais de {} s).".format(int(VALIDADE_S)), op=op)
        with self._tranca:
            if ident in self._vistos:
                repetido = True
            else:
                repetido = False
                self._vistos[ident] = self._agora()
                while len(self._vistos) > 1000:
                    self._vistos.popitem(last=False)
        if repetido:
            return self._recusar("Pedido repetido: já foi tratado.", op=op)
        if op == "parear":
            return self._parear(c)
        aparelho = self._aparelho(c.get("token"))
        if aparelho is None:
            return self._recusar("Aparelho não pareado com o PC do som.", op=op)
        autor = "{} ({}, de longe)".format(aparelho["nome"], aparelho["perfil"])
        if not estudio.flags.get("controle_longe"):
            return self._recusar("Controle de longe desligado no PC do som.", autor, op=op)
        pode, motivo = self._pode(aparelho)
        if not pode:
            return self._recusar(motivo, autor, op=op)
        acao_id = str(c.get("acao") or "")[:32]
        self._emitir("comando.remoto.accepted", autor, op=op, acao=acao_id, id_pedido=ident)
        if op == "executar":
            r, codigo = estudio.acao("acoes/{}/executar".format(acao_id),
                                     {"idempotency_key": "web-" + ident, "confirmado": c.get("confirmado") is True,
                                      "motivo": "pedido de longe"}, autor)
        else:
            r, codigo = estudio.acao("acoes/{}/desfazer".format(acao_id), {}, autor)
        nome = (estudio.acoes.obter(acao_id) or {}).get("nome") or acao_id
        ok = codigo == 200 and r.get("ok") is not False
        if op == "executar":
            titulo = "{}: {}".format(nome, {"confirmado": "feito", "parcial": "feito em parte",
                                            "negado": "recusado"}.get(r.get("status"), r.get("status") or "falhou"))
        else:
            titulo = "{}: desfeito".format(nome) if ok else "{}: não desfez".format(nome)
        return {"ok": ok, "titulo": titulo, "detalhe": r.get("erro") or "", "status": r.get("status"),
                "execucao_id": r.get("execucao_id")}

    def _parear(self, c):
        codigo = str(c.get("codigo") or "").strip().upper().replace(" ", "").replace("-", "")
        token = c.get("token")
        if not isinstance(token, str) or len(token) < 32:
            return self._recusar("Pareamento sem segredo do aparelho.", op="parear")
        h = resumo(codigo)
        with self._tranca:
            self._limpar()
            achado = next((x for x in self._dados["codigos"] if hmac.compare_digest(x["resumo"], h)), None)
            if achado is None:
                pass
            else:
                self._dados["codigos"].remove(achado)          # uso unico
                aparelho = {"id": secrets.token_hex(6), "resumo": resumo(token), "nome": achado["nome"],
                            "perfil": achado["perfil"], "criado_em": self._agora(), "por": achado["autor"]}
                self._dados["aparelhos"].append(aparelho)
                self._gravar()
        if achado is None:
            return self._recusar("Código de pareamento errado ou vencido.", op="parear")
        self._emitir("comando.remoto.paired", "{} ({}, de longe)".format(aparelho["nome"], aparelho["perfil"]),
                     aparelho=aparelho["id"], perfil=aparelho["perfil"])
        return {"ok": True, "titulo": "Aparelho pareado", "detalhe": "{} · {}".format(aparelho["nome"],
                                                                                      aparelho["perfil"])}
