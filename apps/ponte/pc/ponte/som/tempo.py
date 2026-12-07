"""Relogio do estudio (T02).

Tres relogios, cada um para uma coisa:
  * UTC (time.time): data e hora para pessoas e para juntar PCs. Pode SALTAR
    (NTP, alguem acerta o relogio do Windows).
  * monotonico (time.monotonic_ns): intervalos. Nunca volta, mas so vale
    dentro de um boot da Ponte; por isso todo evento leva boot_id.
  * amostras de audio: o indice absoluto da captura (ver captura.py).

Entre PCs nao ha relogio comum: guardamos o offset medido ate a principal e a
incerteza. Ninguem promete ordem total entre maquinas.
"""

import datetime
import threading
import time
import uuid

# Brasil sem horario de verao desde 2019. zoneinfo no Windows precisa do
# pacote tzdata, que os PCs da igreja nao tem: na falta, -03:00 fixo.
try:
    from zoneinfo import ZoneInfo
    FUSO_LOCAL = ZoneInfo("America/Sao_Paulo")
except Exception:  # pragma: no cover - depende da maquina
    FUSO_LOCAL = datetime.timezone(datetime.timedelta(hours=-3), "BRT")

SALTO_SUSPEITO_S = 1.0


def iso_utc(segundos):
    """time.time() -> '2026-12-06T23:10:04.328Z'."""
    if segundos is None:
        return None
    dt = datetime.datetime.fromtimestamp(float(segundos), tz=datetime.timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + "{:03d}Z".format(dt.microsecond // 1000)


def ler_iso(texto):
    """'...Z' ou com offset -> segundos UTC. ValueError se nao for data."""
    if texto is None or texto == "":
        return None
    t = str(texto).strip()
    if t.endswith("Z"):
        t = t[:-1] + "+00:00"
    dt = datetime.datetime.fromisoformat(t)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.timezone.utc)
    return dt.timestamp()


def hora_local(segundos):
    """Para mostrar a pessoas: '06/12/2026 20:10:04' no horario de Brasilia."""
    if segundos is None:
        return None
    dt = datetime.datetime.fromtimestamp(float(segundos), tz=FUSO_LOCAL)
    return dt.strftime("%d/%m/%Y %H:%M:%S")


class Relogio:
    """Um por processo. Thread-safe."""

    def __init__(self, agora=time.time, mono_ns=time.monotonic_ns):
        self._agora = agora
        self._mono_ns = mono_ns
        self.boot_id = str(uuid.uuid4())
        self._tranca = threading.Lock()
        self._base_utc = agora()
        self._base_mono = mono_ns()
        self._nascimento = self._base_mono
        self.offset_ms = 0.0            # quanto este PC esta adiantado em relacao a referencia
        self.incerteza_ms = None        # None = nunca medido (so este PC)
        self.referencia = "local"
        self._saltos = []               # [(utc_antes, utc_depois, delta_s)]

    def agora(self):
        return self._agora()

    def mono_ns(self):
        """Nanossegundos desde que este Relogio nasceu (por boot)."""
        return self._mono_ns() - self._nascimento

    def carimbo(self):
        """(utc_s, mono_ns, salto_detectado_s ou None)."""
        utc = self._agora()
        mono = self._mono_ns()
        with self._tranca:
            esperado = self._base_utc + (mono - self._base_mono) / 1e9
            delta = utc - esperado
            salto = None
            if abs(delta) > SALTO_SUSPEITO_S:
                salto = delta
                self._saltos.append((esperado, utc, delta))
                self._saltos = self._saltos[-20:]
                # nova ancora: o salto e registrado uma vez so
                self._base_utc = utc
                self._base_mono = mono
        # o monotonico do envelope conta desde o nascimento, nao desde a
        # ultima ancora: intervalos entre eventos do mesmo boot ficam corretos
        return utc, mono - self._nascimento, salto

    def medir_offset(self, t0, servidor, t1):
        """Estimativa NTP simples: t0/t1 locais antes/depois, servidor = hora
        da referencia no meio. Guarda offset e incerteza (metade do RTT)."""
        rtt = max(0.0, t1 - t0)
        offset = ((t0 + t1) / 2.0) - servidor
        with self._tranca:
            self.offset_ms = round(offset * 1000.0, 2)
            self.incerteza_ms = round(rtt * 500.0, 2)
            self.referencia = "principal"
        return self.offset_ms, self.incerteza_ms

    def qualidade(self):
        with self._tranca:
            return {"boot_id": self.boot_id, "referencia": self.referencia,
                    "offset_ms": self.offset_ms, "incerteza_ms": self.incerteza_ms,
                    "saltos": [{"de": iso_utc(a), "para": iso_utc(b), "delta_s": round(d, 3)}
                               for a, b, d in self._saltos]}
