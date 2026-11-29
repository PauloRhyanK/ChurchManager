"""Depois do culto: musica ambiente e desligamento assistido (spec §3.3).

"Encerrar culto" (no painel) para transmissao e gravacao. Isto aqui e o que
vem DEPOIS, quando a igreja esvazia: conferir que a gravacao existe, parar a
musica, apagar a luz (com confirmacao), deixar o telao preto, e a lista do
que so gente faz (desligar na ordem certa, guardar notebook e camera).

Regras:
  * nada acontece sozinho; cada passo e um toque;
  * passo critico que falhou deixa o encerramento ambar, nunca verde;
  * a lista e configuravel (encerramento.passos no config), com estes
    padroes. O tipo diz o que a Ponte consegue fazer em cada um.

Musica ambiente: a igreja usa o Spotify Web no PC da projecao. Sem conta
Premium + autorizacao da API do Spotify, a Ponte NAO consegue dar play: ela
abre a playlist no navegador do PC e o operador toca. Alternativa manual
sempre vale. Nao testado com o roteamento de audio real.
"""

import datetime
import json
import os
import threading
import time
import webbrowser

# tipo: confere (a Ponte mede) | acao (a Ponte faz, com o botao) | manual
PADRAO = (
    {"id": "gravacao", "titulo": "Gravação parada e arquivo salvo", "tipo": "confere", "critico": True,
     "como": "Confira no notebook se o arquivo da gravação está na pasta de vídeos."},
    {"id": "musica", "titulo": "Música ambiente tocando", "tipo": "acao", "acao": "playlist", "rotulo": "Abrir playlist",
     "como": "Se não tocar: abra o Spotify no navegador do PC da projeção e dê play."},
    {"id": "musica_parar", "titulo": "Música ambiente parada", "tipo": "acao", "acao": "pausar", "rotulo": "Tocar/pausar",
     "como": "A tecla de mídia do Windows alterna: confira se parou. Ou pause no Spotify."},
    {"id": "telao", "titulo": "Telão preto", "tipo": "acao", "acao": "tela_preta", "rotulo": "Tela preta"},
    {"id": "luz", "titulo": "Luz apagada", "tipo": "acao", "acao": "apagar_luz", "rotulo": "Apagar luz", "confirmar": True,
     "critico": True},
    {"id": "obs", "titulo": "Notebook da transmissão desligado", "tipo": "manual",
     "como": "Só depois de conferir a gravação. Feche o OBS antes de desligar."},
    {"id": "projetor", "titulo": "Projetor desligado pelo controle", "tipo": "manual",
     "como": "Desligue pelo controle e espere a ventoinha parar antes de cortar a energia."},
    {"id": "pcs", "titulo": "PCs desligados", "tipo": "acao", "acao": "desligar_pc", "rotulo": "Desligar este PC em 2 min",
     "confirmar": True,
     "como": "PC da projeção por último. O PC do som é com a equipe do som. Notebook: só depois da gravação conferida."},
    {"id": "guardar", "titulo": "Notebook, câmera e cabos guardados", "tipo": "manual"},
    {"id": "sala", "titulo": "Nobreaks desligados e sala fechada", "tipo": "manual"},
)


class Encerramento:
    def __init__(self, caminho, passos=None, hoje=None):
        self._caminho = caminho
        self._passos = [dict(p) for p in (passos or PADRAO) if isinstance(p, dict) and p.get("id")]
        self._hoje = hoje or (lambda: datetime.date.today().isoformat())
        self._tranca = threading.Lock()
        self._dados = {"dia": self._hoje(), "feitos": {}, "gravacao": None}
        try:
            with open(caminho, "r", encoding="utf-8") as arq:
                lido = json.load(arq) or {}
            if lido.get("dia") == self._hoje():
                self._dados.update(lido)
        except (OSError, ValueError):
            pass

    def _gravar(self):
        try:
            pasta = os.path.dirname(self._caminho)
            if pasta:
                os.makedirs(pasta, exist_ok=True)
            with open(self._caminho, "w", encoding="utf-8") as arq:
                json.dump(self._dados, arq, ensure_ascii=False)
        except OSError:
            pass

    def _em_dia(self):
        if self._dados.get("dia") != self._hoje():
            self._dados = {"dia": self._hoje(), "feitos": {}, "gravacao": None}

    def guardar_gravacao(self, caminho_do_arquivo, ok, detalhe=""):
        with self._tranca:
            self._em_dia()
            self._dados["gravacao"] = {"arquivo": str(caminho_do_arquivo or ""), "ok": bool(ok),
                                       "detalhe": str(detalhe or "")[:160], "em": time.strftime("%H:%M")}
            self._gravar()

    def marcar(self, passo_id, ok=True, detalhe=""):
        with self._tranca:
            self._em_dia()
            if not any(p["id"] == passo_id for p in self._passos):
                raise ValueError("passo desconhecido")
            self._dados["feitos"][passo_id] = {"ok": bool(ok), "detalhe": str(detalhe or "")[:160],
                                               "em": time.strftime("%H:%M")}
            self._gravar()

    def passo(self, passo_id):
        return next((dict(p) for p in self._passos if p["id"] == passo_id), None)

    def retrato(self, gravando=None):
        with self._tranca:
            self._em_dia()
            gravacao = self._dados.get("gravacao")
            lista = []
            for p in self._passos:
                marca = self._dados["feitos"].get(p["id"])
                estado = "pendente"
                if p["tipo"] == "confere" and p["id"] == "gravacao":
                    if gravando:
                        estado, marca = "falha", {"detalhe": "o OBS ainda está gravando"}
                    elif gravacao and gravacao["ok"]:
                        estado, marca = "ok", {"detalhe": gravacao["arquivo"] or "parada (o OBS não disse o arquivo)"}
                    elif gravacao:
                        estado, marca = "falha", {"detalhe": gravacao["detalhe"]}
                    elif marca:
                        estado = "ok" if marca["ok"] else "falha"
                elif marca:
                    estado = "ok" if marca["ok"] else "falha"
                lista.append(dict(p, estado=estado, detalhe=(marca or {}).get("detalhe", ""), em=(marca or {}).get("em")))
            criticos_ruins = [p for p in lista if p.get("critico") and p["estado"] != "ok"]
            completo = all(p["estado"] == "ok" for p in lista)
            return {"passos": lista, "completo": completo, "critico_pendente": bool(criticos_ruins),
                    "resumo": "tudo feito" if completo else (
                        "{} de {} feitos".format(sum(1 for p in lista if p["estado"] == "ok"), len(lista)))}


def abrir_playlist(url, isolado=False):
    """(ok, texto). Abre no navegador DESTE PC; nao da play."""
    if isolado:
        return False, "simulação: nenhuma música toca"
    if not url or not str(url).startswith(("https://open.spotify.com/", "spotify:")):
        return False, "nenhuma playlist configurada (spotify.playlist no config)"
    try:
        aberto = webbrowser.open(str(url), new=2)
    except Exception as erro:
        return False, "não consegui abrir o navegador: {}".format(str(erro)[:80])
    if not aberto:
        return False, "não consegui abrir o navegador"
    return True, "playlist aberta no navegador deste PC: confira se começou a tocar"
