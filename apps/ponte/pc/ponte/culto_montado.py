"""Culto montado no ChurchManager (docs/api/ponte-acoes.md, 20/12/2026).

Cada momento do culto pode chegar com uma lista de ACOES no formato da tela
/etapas (ponte/ajustes.py). Aqui mora o que nao depende do servidor:

  passos_do_culto     acoes do item -> passos do motor (ponte/cues.py), uma a
                      uma: a acao que nao vale vira passo com erro e as outras
                      rodam;
  ClienteChurchManager  os dois PUT da Ponte (catalogo e acoes de um momento),
                      com a chave da integracao (bloco `cultos` do config);
  MudancasDaPonte     o que o operador mudou na Ponte (/etapas, "Culto de
                      hoje"): guardado no PC, vale para rodar na hora e vai ao
                      ChurchManager quando a rede deixa. No 409 (mudado no
                      painel enquanto isso) espera o operador escolher.

Sem internet nada disto atrapalha o culto: o que foi mudado roda do disco.
"""

import copy
import json
import os
import threading
import time

from . import ajustes

ESPERA_SEM_REDE_S = 60
ESPERA_ERRO_S = 120
ESPERA_NAO_ATUALIZADO_S = 15 * 60
ESPERA_RECUSADO_S = 60 * 60
GUARDAR_ENVIADO_S = 2 * 24 * 3600
GUARDAR_PENDENTE_S = 14 * 24 * 3600


def passos_do_culto(acoes, origem=None):
    """(passos do motor, desfazer) das acoes de um item. Cada acao e conferida
    sozinha com as regras da /etapas; a que nao vale vira {"invalida": motivo}
    (passo com erro) no lugar dela. A midia alem do limite (uma de telao e tres
    audios) tambem. `origem` (o id do item) vai nos passos de midia: o tocador
    de audio (ponte/midias_ao_vivo.py) sabe de que momento e cada audio."""
    passos, desfazer = [], []
    contagem = {"telao": 0, "audio": 0}
    for numero, cru in enumerate(acoes or [], 1):
        try:
            limpa = ajustes.validar_acoes([cru])[0]
            if limpa["tipo"] == "midia":
                qual = "audio" if limpa["de"] == "audio" else "telao"
                contagem[qual] += 1
                if contagem[qual] > (ajustes.MAX_AUDIOS if qual == "audio" else ajustes.MAX_MIDIA_TELAO):
                    raise ValueError("mídia além do limite (um vídeo ou imagem e três áudios por momento)")
        except (ValueError, TypeError, IndexError) as erro:
            tipo = cru.get("tipo") if isinstance(cru, dict) else None
            passos.append({"invalida": "ação {}{}: {}".format(
                numero, " ({})".format(str(tipo)[:20]) if tipo else "", str(erro) or "inválida")})
            continue
        novos = ajustes.passos_da_cue([limpa])
        if origem is not None:
            for p in novos:
                if isinstance(p.get("midia"), dict):
                    p["midia"]["origem"] = str(origem)
        passos.extend(novos)
        volta = ajustes.desfazer_do_passo(limpa)
        if limpa.get("desfazer_min") and volta:
            desfazer.append({"min": limpa["desfazer_min"], "passo": volta})
    return passos, desfazer


def cue_do_item(item, acoes):
    """Uma cue (como as do config.yaml) para o item do roteiro montado."""
    passos, desfazer = passos_do_culto(acoes, origem=item.get("id"))
    return {"id": "item:" + str(item.get("id")), "nome": str(item.get("nome") or "Momento"),
            "passos": passos, "desfazer": desfazer, "_da_tela": True, "_montado": True}


def links_das_acoes(acoes):
    """[(de, link)] das acoes de midia por link."""
    saida = []
    for a in acoes or []:
        if isinstance(a, dict) and a.get("tipo") == "midia" and a.get("link") and a.get("de") in ("video", "imagem", "audio"):
            par = (str(a["de"]), str(a["link"]))
            if par not in saida:
                saida.append(par)
    return saida


# -- o ChurchManager -------------------------------------------------------------


class ClienteChurchManager:
    """Os pedidos que a Ponte faz por conta propria a API publica. Devolve
    sempre (codigo, corpo); codigo 0 = sem rede (corpo {"erro": texto}). A
    chave nunca aparece num texto de erro."""

    def __init__(self, url, slug, chave, pedir=None, timeout=10.0):
        base = str(url or "").rstrip("/")
        if not base.endswith("/api"):
            base += "/api"
        self._base = "{}/public/tenants/{}/worship".format(base, slug)
        self._chave = str(chave or "")
        self._pedir = pedir
        self._timeout = timeout

    def _put(self, caminho, corpo):
        endereco = self._base + caminho
        dados = json.dumps(corpo, ensure_ascii=False).encode("utf-8")
        cabecalhos = {"Content-Type": "application/json", "x-ponte-key": self._chave}
        try:
            if self._pedir is not None:
                return self._pedir("PUT", endereco, dados, cabecalhos)
            import requests
            resposta = requests.put(endereco, data=dados, headers=cabecalhos, timeout=self._timeout)
            try:
                lido = resposta.json()
            except ValueError:
                lido = {}
            return resposta.status_code, lido if isinstance(lido, dict) else {}
        except Exception as erro:
            texto = (type(erro).__name__ + ": " + str(erro)[:160]).replace(self._chave or "\0", "***")
            return 0, {"erro": texto}

    def publicar_catalogo(self, corpo):
        return self._put("/ponte/catalog", corpo)

    def enviar_acoes(self, servico, momento, acoes, base):
        return self._put("/services/{}/moments/{}/actions".format(servico, momento),
                         {"acoes": acoes, "base": base})


def texto_do_codigo(codigo, corpo, o_que="a mudança"):
    """Frase para a tela a partir da resposta do ChurchManager."""
    if codigo == 0:
        return "sem contato com o ChurchManager (sem internet?)"   # o detalhe tecnico vai so para o log
    if codigo == 404 and (corpo or {}).get("codigo") == "momento_inexistente":
        return "o momento saiu do culto no ChurchManager: {} não foi guardada lá".format(o_que)
    if codigo == 404:
        return "o ChurchManager não recebeu {} (ainda não foi atualizado)".format(o_que)
    if codigo in (401, 403):
        return "o ChurchManager recusou a chave da Ponte (bloco cultos do config.yaml)"
    if codigo == 429:
        return "o ChurchManager pediu para esperar (muitos pedidos)"
    if codigo == 400:
        motivo = (corpo or {}).get("message")
        motivo = "; ".join(str(m) for m in motivo) if isinstance(motivo, list) else str(motivo or "formato recusado")
        return "o ChurchManager recusou {}: {}".format(o_que, motivo[:160])
    return "o ChurchManager respondeu {}".format(codigo)


# -- o que foi mudado na Ponte ---------------------------------------------------


class MudancasDaPonte:
    """As acoes mudadas na Ponte, por momento do culto (secao 5 do contrato).

    Guardadas em `caminho` (JSON) para sobreviver a um reinicio sem internet.
    Cada entrada: {servico, momento, nome, acoes, base, estado, erro,
    conflito, versao_nova, mudado_em, tentar_em}. Estados:
      pendente  esperando a rede (ou o ChurchManager ser atualizado);
      conflito  o painel mudou o momento depois da `base`: o operador escolhe;
      enviado   o ChurchManager aceitou; vale ate o roteiro trazer a versao nova.

    `enviar(servico, momento, acoes, base) -> (codigo, corpo)` faz o PUT;
    `aceito(servico, momento, acoes, acoesVersao, version)` avisa quem guarda o
    culto lido (para nao parecer "versao nova" o que a propria Ponte mandou)."""

    def __init__(self, caminho, enviar, aceito=None, anotar=None, agora=time.time):
        self._caminho = caminho
        self._enviar = enviar
        self._aceito = aceito
        self._anotar = anotar
        self._agora = agora
        self._tranca = threading.RLock()
        self._acordar = threading.Event()
        self._itens = {}
        try:
            with open(caminho, "r", encoding="utf-8") as arq:
                lido = json.load(arq) or {}
            self._itens = {k: v for k, v in (lido.get("itens") or {}).items()
                           if isinstance(v, dict) and v.get("servico") and v.get("momento")}
        except (OSError, ValueError, AttributeError):
            pass

    @staticmethod
    def _chave(servico, momento):
        return "{}/{}".format(servico, momento)

    def _gravar(self):
        try:
            pasta = os.path.dirname(self._caminho)
            if pasta:
                os.makedirs(pasta, exist_ok=True)
            temp = self._caminho + ".tmp"
            with open(temp, "w", encoding="utf-8") as arq:
                json.dump({"itens": self._itens}, arq, ensure_ascii=False, indent=1)
            os.replace(temp, self._caminho)
        except OSError as erro:
            print("  [culto montado] não gravei as mudanças: {}".format(erro))

    # -- leitura --------------------------------------------------------------

    def acoes(self, servico, item):
        """(True, acoes) quando ha mudanca da Ponte valendo para o item; senao
        (False, None). Depois de aceita, vale ate o roteiro trazer a versao nova."""
        with self._tranca:
            dela = self._itens.get(self._chave(servico, item.get("id")))
            if dela is None:
                return False, None
            if dela.get("estado") == "enviado" and dela.get("versao_nova") and \
                    dela["versao_nova"] == item.get("acoes_versao"):
                return False, None
            return True, copy.deepcopy(dela.get("acoes"))

    def retrato(self, servico=None):
        """{momento: {estado, erro, conflito, mudado_em}} (do culto `servico`)."""
        with self._tranca:
            saida = {}
            for v in self._itens.values():
                if servico is not None and v.get("servico") != servico:
                    continue
                saida[v["momento"]] = {"estado": v.get("estado"), "erro": v.get("erro"),
                                       "conflito": copy.deepcopy(v.get("conflito")),
                                       "mudado_em": v.get("mudado_em"), "enviado_em": v.get("enviado_em")}
            return saida

    def pendentes(self):
        with self._tranca:
            return sum(1 for v in self._itens.values() if v.get("estado") == "pendente")

    # -- escrita --------------------------------------------------------------

    def guardar(self, servico, momento, nome, acoes, base):
        """Uma mudanca nova do operador. `base` e a acoesVersao que a Ponte
        tinha quando ele comecou a editar (a de uma mudanca ainda nao aceita
        continua valendo: ela e quem diz de onde a edicao partiu)."""
        with self._tranca:
            chave = self._chave(servico, momento)
            antes = self._itens.get(chave) or {}
            if antes.get("estado") == "pendente":
                base = antes.get("base")          # a primeira mudanca ainda nao foi: a base e a dela
            elif antes.get("estado") == "enviado" and antes.get("versao_nova"):
                base = antes["versao_nova"]       # o roteiro ainda nao trouxe a versao aceita
            self._itens[chave] = {"servico": str(servico), "momento": str(momento), "nome": str(nome or "")[:120],
                                  "acoes": copy.deepcopy(acoes), "base": base, "estado": "pendente", "erro": None,
                                  "conflito": None, "versao_nova": None, "mudado_em": self._agora(),
                                  "tentar_em": 0}
            self._gravar()
        self._acordar.set()

    def resolver(self, servico, momento, escolha):
        """O operador decide um conflito: "ficar" com o que veio do painel ou
        "mandar" o da Ponte de novo, agora com a base nova. Devolve o conflito
        (para quem guarda o culto aplicar o que veio) ou None."""
        with self._tranca:
            chave = self._chave(servico, momento)
            dela = self._itens.get(chave)
            if dela is None or dela.get("estado") != "conflito" or not dela.get("conflito"):
                return None
            conflito = copy.deepcopy(dela["conflito"])
            if escolha == "ficar":
                del self._itens[chave]
            else:
                dela.update(base=conflito.get("acoesVersao"), estado="pendente", erro=None, conflito=None, tentar_em=0)
            self._gravar()
        if escolha != "ficar":
            self._acordar.set()
        return conflito

    def esquecer(self, servico, momento):
        with self._tranca:
            if self._itens.pop(self._chave(servico, momento), None) is not None:
                self._gravar()

    # -- envio ----------------------------------------------------------------

    def enviar_pendentes(self):
        """Uma volta: manda o que esta pendente e na hora de tentar. Nunca levanta."""
        agora = self._agora()
        with self._tranca:
            fila = [copy.deepcopy(v) for v in self._itens.values()
                    if v.get("estado") == "pendente" and (v.get("tentar_em") or 0) <= agora]
            self._limpar(agora)
        for item in fila:
            codigo, corpo = self._enviar(item["servico"], item["momento"], item.get("acoes"), item.get("base"))
            corpo = corpo if isinstance(corpo, dict) else {}
            self._resposta(item, codigo, corpo)

    def _resposta(self, enviado, codigo, corpo):
        agora = self._agora()
        chave = self._chave(enviado["servico"], enviado["momento"])
        with self._tranca:
            atual = self._itens.get(chave)
            if atual is None or atual.get("mudado_em") != enviado.get("mudado_em"):
                return          # o operador mudou de novo enquanto ia: vale a nova
            if codigo == 200:
                atual.update(estado="enviado", erro=None, versao_nova=corpo.get("acoesVersao"), enviado_em=agora)
            elif codigo == 409:
                atual.update(estado="conflito", erro=str(corpo.get("message") or "mudado no painel do ChurchManager")[:200],
                             conflito={"acoes": corpo.get("acoes"), "acoesVersao": corpo.get("acoesVersao"),
                                       "message": str(corpo.get("message") or "")[:200]})
            else:
                if codigo == 404 and corpo.get("codigo") == "momento_inexistente":
                    codigo_espera = 400      # o momento nao volta: nao insiste como se fosse rede
                else:
                    codigo_espera = codigo
                espera = {0: ESPERA_SEM_REDE_S, 404: ESPERA_NAO_ATUALIZADO_S, 401: ESPERA_NAO_ATUALIZADO_S,
                          403: ESPERA_NAO_ATUALIZADO_S, 400: ESPERA_RECUSADO_S}.get(codigo_espera, ESPERA_ERRO_S)
                atual.update(erro=texto_do_codigo(codigo, corpo), tentar_em=agora + espera)
            self._gravar()
            estado = atual["estado"]
        if codigo == 200 and self._aceito is not None:
            try:
                self._aceito(enviado["servico"], enviado["momento"], enviado.get("acoes"),
                             corpo.get("acoesVersao"), corpo.get("version"))
            except Exception as erro:
                print("  [culto montado] não atualizei o culto lido: {}".format(erro))
        if self._anotar is not None and codigo in (200, 409):
            nome = enviado.get("nome") or "momento"
            if estado == "enviado":
                self._anotar("Ações de " + nome + " enviadas ao ChurchManager", True, "")
            else:
                self._anotar("Ações de " + nome + ": mudadas no painel também", False,
                             "escolha na tela Etapas › Culto de hoje")
        elif codigo not in (200, 409):
            print("  [culto montado] {}: {} {}".format(enviado.get("nome") or enviado["momento"], texto_do_codigo(codigo, corpo),
                                                     corpo.get("erro") or ""))

    def _limpar(self, agora):
        velhos = [k for k, v in self._itens.items()
                  if (v.get("estado") == "enviado" and agora - (v.get("enviado_em") or 0) > GUARDAR_ENVIADO_S)
                  or agora - (v.get("mudado_em") or 0) > GUARDAR_PENDENTE_S]
        for k in velhos:
            del self._itens[k]
        if velhos:
            self._gravar()

    def comecar(self, intervalo=20.0):
        def laco():
            while True:
                self._acordar.wait(intervalo)
                self._acordar.clear()
                try:
                    self.enviar_pendentes()
                except Exception as erro:
                    print("  [culto montado] envio falhou: {}".format(erro))
        threading.Thread(target=laco, daemon=True).start()

    def acordar(self):
        self._acordar.set()
