"""Sensor de camera e audio travados no OBS (06/12/2026).

Na igreja, a captura de video e o audio "travam": a fonte fica preta, parada
ou muda, e o remedio era abrir as propriedades e escolher o dispositivo de
novo. O botao "Reativar cameras e audio" faz isso; este sensor faz SOZINHO,
inclusive com a live no ar (pedido do usuario: e quando mais importa).

  AUDIO   silencio digital absoluto na entrada CRUA (antes do volume e dos
          filtros) por SILENCIO_S segundos. Mesa e microfone ligados sempre
          tem ruido: zero exato e dispositivo travado. Fonte silenciada de
          proposito no OBS (mute) nao conta.
  VIDEO   a mesma imagem (foto pequena, a cada volta) por CONGELADA_S
          segundos, so nas cameras que aparecem em alguma cena. Camera de
          verdade tem ruido de sensor: imagem identica e captura parada
          (inclusive preta).

No maximo TENTATIVAS por fonte, com ESPERA_S entre elas; tudo vai para o
"Aconteceu agora". Reativar faz a fonte piscar 1 a 3 segundos.
"""

import hashlib
import time

from . import obs_dispositivos

SILENCIO_S = 10.0
CONGELADA_S = 15.0
ESPERA_S = 120.0
TENTATIVAS = 3
VIDEO = ("dshow_input", "decklink-input", "av_capture_input", "av_capture_input_v2", "v4l2_input")


class Sensor:
    def __init__(self, cliente, medidor, anotar, agora=time.monotonic):
        self._cliente = cliente          # funcao -> cliente do OBS (ou None)
        self._medidor = medidor          # funcao -> Medidor (ou None)
        self._anotar = anotar
        self._agora = agora
        self._fotos = {}                 # fonte -> (hash, desde)
        self._tentativas = {}            # fonte -> [instantes]

    def _pode_tentar(self, nome, agora):
        feitas = [t for t in self._tentativas.get(nome, []) if agora - t < 30 * 60]
        self._tentativas[nome] = feitas
        return len(feitas) < TENTATIVAS and (not feitas or agora - feitas[-1] >= ESPERA_S)

    def _reativar(self, cliente, nome, motivo, agora):
        self._tentativas.setdefault(nome, []).append(agora)
        feito = obs_dispositivos.reativar(cliente, so=nome)
        ok = any(f["ok"] for f in feito)
        n = len(self._tentativas[nome])
        self._anotar("Reativei sozinho: " + nome, ok,
                     "{} ({} de {})".format(motivo, n, TENTATIVAS) if ok else "não deu: " + "; ".join(f["texto"] for f in feito))
        return ok

    def olhar(self):
        """Uma volta. Devolve [(fonte, motivo)] do que reativou."""
        cliente = self._cliente()
        if cliente is None:
            return []
        agora = self._agora()
        feitos = []
        try:
            fontes = obs_dispositivos.dispositivos(cliente)
        except Exception:
            return []
        medidor = self._medidor()
        mudas = set(medidor.mudas(SILENCIO_S)) if medidor is not None else set()
        for f in fontes:
            nome = f["nome"]
            if f["tipo"] in VIDEO:
                motivo = self._video_parado(cliente, nome, agora)
            elif nome in mudas:
                try:
                    calada = cliente.pedir("GetInputMute", {"inputName": nome}).get("inputMuted")
                except Exception:
                    calada = False
                motivo = None if calada else "sem som nenhum há {:.0f} s".format(SILENCIO_S)
            else:
                motivo = None
            if motivo and self._pode_tentar(nome, agora):
                if self._reativar(cliente, nome, motivo, agora):
                    feitos.append((nome, motivo))
                    self._fotos.pop(nome, None)
                    if medidor is not None:
                        medidor.voltou(nome)
        return feitos

    def _video_parado(self, cliente, nome, agora):
        try:
            if not cliente.pedir("GetSourceActive", {"sourceName": nome}).get("videoActive"):
                self._fotos.pop(nome, None)
                return None
            foto = cliente.pedir("GetSourceScreenshot", {"sourceName": nome, "imageFormat": "jpg",
                                                        "imageWidth": 96, "imageCompressionQuality": 60})
        except Exception:
            return None
        marca = hashlib.sha1(str(foto.get("imageData") or "").encode("ascii", "ignore")).hexdigest()
        antes = self._fotos.get(nome)
        if antes is None or antes[0] != marca:
            self._fotos[nome] = (marca, agora)
            return None
        if agora - antes[1] >= CONGELADA_S:
            return "imagem parada há {:.0f} s".format(agora - antes[1])
        return None
