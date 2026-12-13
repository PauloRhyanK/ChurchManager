"""Estudio de som: captura, distribuicao (SRT/monitor) e gravacao/replay.

    PONTE_SIMULAR=1 python _testar_som_captura.py

Sem equipamento e sem rede externa. O sounddevice e um falso injetado; o
FFmpeg real desta maquina (se houver) so e usado em 127.0.0.1 ou para arquivo.
"""
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

from ponte.som import captura, gravacao, transporte  # noqa: E402
from ponte.som.eventos import Registro  # noqa: E402
from ponte.som.tempo import Relogio, iso_utc  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def esperar(cond, timeout=5.0, passo=0.01):
    fim = time.monotonic() + timeout
    while time.monotonic() < fim:
        if cond():
            return True
        time.sleep(passo)
    return cond()


def drenar(ass):
    saida = []
    while True:
        b = ass.obter(timeout=0)
        if b is None:
            return saida
        saida.append(b)


TMP = tempfile.mkdtemp(prefix="som-captura-")
reg = Registro(os.path.join(TMP, "eventos.db"), "pc-som-teste", Relogio()).comecar()


def eventos(tipo, **filtro):
    out = reg.consultar(tipos=[tipo], limite=5000)
    return [e for e in out if all(e["payload"].get(k) == v for k, v in filtro.items())]


# ----------------------------------------------------------------------------------
print("\n1. Captura simulada: 32 canais x 48 kHz x 10 ms, contagem exata")
cap = captura.CapturaSimulada(duracao_s=3, tempo_real=False, registro=reg, semente=7)
todos = cap.inscrever("todos", max_blocos=1000)
cap.comecar()
conferir("simulacao termina", cap.terminou.wait(30))
blocos = drenar(todos)
cap.parar()
conferir("formato do bloco (480, 32) float32",
         all(b.dados.shape == (480, 32) and b.dados.dtype == np.float32 for b in blocos), blocos[0].dados.shape)
conferir("3 s = 144000 quadros", sum(len(b.dados) for b in blocos) == 144000 and cap.quadros == 144000,
         (sum(len(b.dados) for b in blocos), cap.quadros))
conferir("indice continuo desde 0", [b.indice for b in blocos] == list(range(0, 144000, 480)))
conferir("taxa e flags", blocos[0].taxa == 48000 and blocos[0].flags["simulado"] and blocos[0].flags["novo_stream"]
         and not blocos[1].flags["novo_stream"])
tudo = np.concatenate([b.dados for b in blocos])
rms = np.sqrt(np.mean(tudo.astype(np.float64) ** 2, axis=0))
db = 20 * np.log10(np.maximum(rms, 1e-12))
conferir("canal 3 e ruido de fundo ~ -80 dBFS", -83 < db[2] < -77, round(db[2], 1))
conferir("bumbo, VS, vozes e main tem sinal", all(db[c - 1] > -40 for c in (1, 9, 10, 11, 18, 31, 32)),
         [round(db[c - 1], 1) for c in (1, 9, 18, 31)])
conferir("click (26) presente", db[25] > -40, round(db[25], 1))
cap2 = captura.CapturaSimulada(duracao_s=0.05, tempo_real=False, semente=7)
a2 = cap2.inscrever("x", 100)
cap2.comecar(); cap2.terminou.wait(5); b2 = drenar(a2); cap2.parar()
conferir("deterministico (mesma semente => mesmo audio)", np.array_equal(b2[0].dados, blocos[0].dados))
conferir("eventos audio.capture.started/stopped", len(eventos("audio.capture.started")) >= 1
         and len(eventos("audio.capture.stopped")) >= 1)
cap3 = captura.CapturaSimulada(tempo_real=False)
cap3.ajustar(bpm=128, energia=0.9, secao="refrao", click_presente=False)
conferir("parametros mutaveis", cap3.cenario()["bpm"] == 128 and cap3.cenario()["secao"] == "refrao")
cap3.silenciar([1]); cap3.injetar_clip(5, blocos=2)
x = cap3._gerar(0, 480)
conferir("silenciar canal e injetar clip", np.all(x[:, 0] == 0) and np.max(np.abs(x[:, 4])) == 1.0)
cap3.ajustar(click_presente=True, secao="palavra")
x = cap3._gerar(480 * 10, 480)
conferir("secao palavra: pregador fala, banda some", np.std(x[:, 16]) > 10 * np.std(x[:, 10]) + 1e-6,
         (float(np.std(x[:, 16])), float(np.std(x[:, 10]))))

# ----------------------------------------------------------------------------------
print("\n2. Consumidor lento perde os mais antigos, sem atrasar ninguem")
cap = captura.CapturaSimulada(duracao_s=1, tempo_real=False, registro=reg)
lento = cap.inscrever("lento", max_blocos=8)
rapido = cap.inscrever("rapido", max_blocos=1000)
t0 = time.monotonic()
cap.comecar()
cap.terminou.wait(30)
dt_produtor = time.monotonic() - t0
br = drenar(rapido)
bl = drenar(lento)
cap.parar()
conferir("rapido recebe os 100 blocos em ordem", [b.indice for b in br] == list(range(0, 48000, 480)))
conferir("lento perdeu 92 e contou", lento.perdidos == 92 and lento.quadros_perdidos == 92 * 480, lento.perdidos)
conferir("lento ficou com os 8 MAIS NOVOS", [b.indice for b in bl] == list(range(92 * 480, 48000, 480)))
conferir("produtor nao esperou o lento", dt_produtor < 5.0, round(dt_produtor, 3))
gaps = [e for e in eventos("telemetry.gap") if e["payload"].get("consumidor") == "lento"]
conferir("perda virou telemetry.gap agregada com indices",
         1 <= len(gaps) <= 2 and sum(g["payload"]["quadros_perdidos"] for g in gaps) == 92 * 480
         and gaps[0]["payload"]["indice_inicial"] == 0, [(g["payload"]["indice_inicial"], g["payload"]["quadros_perdidos"]) for g in gaps])
conferir("rapido nao tem lacuna", not [e for e in eventos("telemetry.gap") if e["payload"].get("consumidor") == "rapido"])
# limite de 1 lacuna por consumidor a cada 5 s
dist = captura.Distribuidor(registro=None, intervalo_lacuna=5.0)
a = dist.inscrever("a", max_blocos=1)
z = np.zeros((480, 2), np.float32)
for i in range(3):
    dist.publicar(captura.Bloco(i * 480, 48000, z, 0.0, 0, {}))
n1 = dist.revisar(agora=100.0)
dist.publicar(captura.Bloco(3 * 480, 48000, z, 0.0, 0, {}))
n2 = dist.revisar(agora=101.0)
n3 = dist.revisar(agora=105.5)
conferir("no maximo 1 lacuna a cada 5 s por consumidor", (n1, n2, n3) == (1, 0, 1) and a.lacunas == 2, (n1, n2, n3))
a.cancelar()
conferir("cancelar libera obter()", a.obter(timeout=0.01) is None)

# ----------------------------------------------------------------------------------
print("\n3. Falha USB simulada: sem_dispositivo -> reconecta com stream novo e lacuna")
cap = captura.CapturaSimulada(tempo_real=True, registro=reg, intervalo_saude=0.2)
ass = cap.inscrever("mixer", max_blocos=1000)
cap.comecar()
esperar(lambda: cap.quadros >= 48000 * 0.3)
stream1 = cap.stream_id
cap.falhar_usb(0.5)
viu_sem = esperar(lambda: cap.estado == "sem_dispositivo", 1.0)
erro_legivel = cap.status()["erro"]
voltou = esperar(lambda: cap.estado == "capturando" and cap.reconexoes == 1, 3.0)
esperar(lambda: cap.status()["ultimo_bloco_idade_ms"] is not None and cap.quadros > 0, 1.0)
time.sleep(0.3)
st = cap.status()
cap.parar()
bs = drenar(ass)
conferir("estado sem_dispositivo com erro legivel", viu_sem and "desconectada" in (erro_legivel or ""), erro_legivel)
conferir("reconectou com stream_id novo", voltou and cap.stream_id != stream1)
salto = [(bs[i - 1], bs[i]) for i in range(1, len(bs)) if bs[i].indice != bs[i - 1].indice + 480]
conferir("indice salta o tempo sem dados (~0,5 s) e marca novo_stream",
         len(salto) == 1 and 0.45 * 48000 <= salto[0][1].indice - salto[0][0].indice - 480 <= 1.5 * 48000
         and salto[0][1].flags["novo_stream"], [(b.indice - a.indice - 480) for a, b in salto])
g = eventos("telemetry.gap", motivo="reconexao_usb")
conferir("lacuna registrada com intervalo", len(g) == 1 and g[0]["payload"]["quadros_perdidos"] > 0
         and g[0]["payload"]["inicio"] and g[0]["payload"]["fim"], g[0]["payload"] if g else None)
conferir("audio.capture.error emitido", any(e["payload"]["estado"] == "sem_dispositivo" for e in eventos("audio.capture.error")))
conferir("audio.capture.health emitido pela supervisao", len(eventos("audio.capture.health")) >= 2)
conferir("status: idade do ultimo bloco em ms", st["ultimo_bloco_idade_ms"] is not None
         and st["ultimo_bloco_idade_ms"] < 500, st["ultimo_bloco_idade_ms"])
conferir("estado final parado", cap.estado == "parado")

# ----------------------------------------------------------------------------------
print("\n4. Dispositivo real com sounddevice falso")


class Flags:
    def __init__(self, ov):
        self.input_overflow = ov


class StreamFalso:
    def __init__(self, sd, kw, blocos_ate_cair):
        self.sd, self.kw, self.limite = sd, kw, blocos_ate_cair
        self.active = False
        self._parar = threading.Event()

    def start(self):
        self.active = True

        def rodar():
            k = 0
            while not self._parar.is_set() and (self.limite is None or k < self.limite):
                dados = np.full((480, self.kw["channels"]), (self.sd.valor % 1000) / 1000.0, np.float32)
                self.sd.valor += 1
                self.kw["callback"](dados, 480, None, Flags(k == 3))
                k += 1
                time.sleep(0.001)
            self.active = False
        threading.Thread(target=rodar, daemon=True).start()

    def abort(self):
        self._parar.set()
        self.active = False

    def close(self):
        self.abort()


class SdFalso:
    class PortAudioError(Exception):
        pass

    def __init__(self, ocupado=0, quedas=(20,)):
        self.ocupado = ocupado
        self.quedas = list(quedas)
        self.aberturas = []
        self.valor = 0

    def query_devices(self):
        return [{"name": "Microfone embutido", "max_input_channels": 2, "hostapi": 0, "default_samplerate": 44100.0},
                {"name": "X-USB (MME)", "max_input_channels": 32, "hostapi": 0, "default_samplerate": 48000.0},
                {"name": "X-USB", "max_input_channels": 32, "hostapi": 1, "default_samplerate": 48000.0}]

    def query_hostapis(self, i):
        return [{"name": "MME"}, {"name": "Windows WDM-KS"}][i]

    def InputStream(self, **kw):
        self.aberturas.append({k: v for k, v in kw.items() if k != "callback"})
        if self.ocupado > 0:
            self.ocupado -= 1
            raise self.PortAudioError("Error opening InputStream: Device unavailable [PaErrorCode -9985]")
        return StreamFalso(self, kw, self.quedas.pop(0) if self.quedas else None)


sd = SdFalso(ocupado=2, quedas=(20,))
cap = captura.CapturaDispositivo(registro=reg, modulo_sd=sd, backoff=(0.05, 0.1), silencio_max_s=0.5)
ass = cap.inscrever("mixer", max_blocos=1000)
estados = []
cap.comecar()
fim = time.monotonic() + 5
while time.monotonic() < fim and not (cap.reconexoes >= 1 and cap.blocos >= 40):
    if not estados or estados[-1] != cap.estado:
        estados.append(cap.estado)
    time.sleep(0.002)
st = cap.status()
cap.parar()
bs = drenar(ass)
conferir("ocupado (Reaper) -> espera e tenta de novo, sem excecao", "ocupado" in estados and "capturando" in estados, estados)
conferir("3 aberturas ate conseguir e depois reabre", len(sd.aberturas) >= 4 and st["tentativas"] >= 4, len(sd.aberturas))
conferir("escolheu WDM-KS antes de MME", sd.aberturas[0]["device"] == 2 and st["api"] == "Windows WDM-KS", st["api"])
conferir("nunca pede exclusividade (sem extra_settings)", all("extra_settings" not in a for a in sd.aberturas))
conferir("abre 32 canais, 48 kHz, bloco 480, float32",
         sd.aberturas[0]["channels"] == 32 and sd.aberturas[0]["samplerate"] == 48000
         and sd.aberturas[0]["blocksize"] == 480 and sd.aberturas[0]["dtype"] == "float32")
conferir("overflow do driver contado e marcado no bloco", st["overflows"] >= 1 and any(b.flags["overflow"] for b in bs),
         st["overflows"])
vals = [round(float(b.dados[0, 0]) * 1000) for b in bs[:20]]
conferir("buffer do pool copiado (dado de cada bloco preservado)", vals == list(range(20)), vals[:6])
conferir("indice continuo no 1o stream", [b.indice for b in bs[:20]] == list(range(0, 20 * 480, 480)))
conferir("queda do stream -> reconexao com lacuna", st["reconexoes"] >= 1 and len(eventos("telemetry.gap", motivo="reconexao")) >= 1)
conferir("evento de erro 'ocupado'", any(e["payload"]["estado"] == "ocupado" for e in eventos("audio.capture.error")))
conferir("classifica erros do PortAudio",
         captura.classificar_erro_abertura("Device unavailable [PaErrorCode -9985]") == "ocupado"
         and captura.classificar_erro_abertura("Invalid device [PaErrorCode -9996]") == "sem_dispositivo"
         and captura.classificar_erro_abertura("Invalid sample rate [PaErrorCode -9997]") == "erro")
lst = captura.listar_dispositivos(modulo_sd=sd)
conferir("listar_dispositivos com sd falso", len(lst["dispositivos"]) == 3 and lst["motivo"] is None
         and lst["dispositivos"][2]["api"] == "Windows WDM-KS")
sd_sem = SdFalso()
sd_sem.query_devices = lambda: [{"name": "Microfone", "max_input_channels": 2, "hostapi": 0}]
cap = captura.CapturaDispositivo(modulo_sd=sd_sem, backoff=(0.05,))
cap.comecar()
esperar(lambda: cap.estado == "sem_dispositivo", 1.0)
conferir("sem X-USB => sem_dispositivo com motivo", cap.estado == "sem_dispositivo" and "X-USB" in cap.status()["erro"],
         cap.status()["erro"])
cap.parar()

guardado = sys.modules.get("sounddevice", "ausente")
sys.modules["sounddevice"] = None          # import sounddevice => ImportError
try:
    cap = captura.CapturaDispositivo(registro=reg)
    cap.comecar()
    conferir("sem sounddevice => indisponivel com motivo", cap.estado == "indisponivel"
             and "requirements-som.txt" in cap.status()["erro"], cap.status()["erro"])
    cap.parar()
    lst = captura.listar_dispositivos()
    conferir("listar_dispositivos sem sounddevice: vazio + motivo", lst["dispositivos"] == [] and "requirements-som.txt" in lst["motivo"])
finally:
    if guardado == "ausente":
        sys.modules.pop("sounddevice", None)
    else:
        sys.modules["sounddevice"] = guardado

# ----------------------------------------------------------------------------------
print("\n5. SRT")
for destino, ok in (("8.8.8.8", False), ("200.150.10.1", False), ("192.168.0.50", True), ("10.1.2.3", True),
                    ("127.0.0.1", True), ("notebook-transmissao", False)):
    try:
        transporte.SaidaSRT(destino, 9000)
        conferir("destino {} {}".format(destino, "aceito" if ok else "recusado"), ok)
    except transporte.ErroDestino as erro:
        conferir("destino {} {}".format(destino, "aceito" if ok else "recusado"), not ok, erro)
try:
    transporte.SaidaSRT("notebook-transmissao", 9000, nomes_locais=("notebook-transmissao",))
    conferir("nome local configurado aceito", True)
except transporte.ErroDestino as erro:
    conferir("nome local configurado aceito", False, erro)
try:
    transporte.SaidaSRT("8.8.8.8", 9000)
except transporte.ErroDestino as erro:
    conferir("mensagem de IP publico legivel", "IP público" in str(erro), erro)

vazio = os.path.join(TMP, "sem_path")
os.makedirs(vazio)
path_antes = os.environ.get("PATH", "")
os.environ["PATH"] = vazio
try:
    conferir("localizar sem ffmpeg devolve motivo", transporte.localizar_ffmpeg("/nao/existe/ffmpeg")["caminho"] is None)
    srt = transporte.SaidaSRT("127.0.0.1", 9000, ffmpeg="/nao/existe/ffmpeg", backoff=(0.05,), registro=reg).comecar()
    esperar(lambda: srt.estado == "sem_ffmpeg", 2.0)
    conferir("sem ffmpeg => sem_ffmpeg com motivo", srt.estado == "sem_ffmpeg" and "não" in (srt.status()["ultimo_erro"] or ""),
             srt.status()["ultimo_erro"])
    conferir("enviar sem ffmpeg nao bloqueia nem acumula", srt.enviar(np.zeros((480, 2))) is False and srt.status()["na_fila"] == 0)
    srt.parar()
finally:
    os.environ["PATH"] = path_antes

estereo = (np.sin(np.arange(480) / 10.0)[:, None] * np.ones((1, 2)) * 0.5).astype(np.float32)
if os.name == "nt":
    # os FFmpeg falsos abaixo sao scripts /bin/sh: no Windows nao rodam
    print("  PULADO  FFmpeg falso (script sh): nao roda no Windows")
else:
    falso = os.path.join(TMP, "ffmpeg_falso.sh")
    with open(falso, "w") as f:
        f.write("#!/bin/sh\n"
                "for a in \"$@\"; do\n"
                "  if [ \"$a\" = \"-version\" ]; then echo 'ffmpeg version 0.0-falso'; exit 0; fi\n"
                "  if [ \"$a\" = \"-protocols\" ]; then echo 'Input:'; echo '  srt'; exit 0; fi\n"
                "done\n"
                "head -c 2000 > /dev/null\n"
                "sleep 0.3\n"
                "echo 'Connection to srt://127.0.0.1:9000 failed: Connection refused' >&2\n"
                "exit 1\n")
    os.chmod(falso, 0o755)
    info = transporte.localizar_ffmpeg(falso)
    conferir("localizar_ffmpeg: versao, sha256 e origem", info["versao"] == "0.0-falso" and len(info["sha256"]) == 64
             and info["origem"] == "configurado" and info["srt"] is True, info)
    srt = transporte.SaidaSRT("127.0.0.1", 9000, ffmpeg=falso, backoff=(0.2, 0.4), registro=reg, max_blocos=50)
    srt.comecar()
    esperar(lambda: srt.estado == "conectando", 2.0)
    estereo = (np.sin(np.arange(480) / 10.0)[:, None] * np.ones((1, 2)) * 0.5).astype(np.float32)
    parar_envio = threading.Event()


    def alimentar():
        # mais rapido que o tempo real: enche pipe e fila enquanto o falso
        # (le 2 KB, espera 0,3 s e morre) nao le
        while not parar_envio.is_set():
            for _ in range(20):
                srt.enviar(estereo)
            time.sleep(0.001)


    th = threading.Thread(target=alimentar, daemon=True)
    th.start()
    caiu = esperar(lambda: srt.status()["tentativas"] >= 2, 5.0)
    st_caiu = srt.status()
    esperar(lambda: srt.status()["reconexoes"] >= 1, 5.0)
    parar_envio.set(); th.join()
    st = srt.status()
    t0 = time.monotonic()
    srt.parar()
    dt_parar = time.monotonic() - t0
    conferir("ffmpeg morreu => reconecta com backoff", caiu and st["tentativas"] >= 2 and st["reconexoes"] >= 1,
             (st["tentativas"], st["reconexoes"]))
    conferir("fila esvaziada na queda (nao acumula atraso)", st["esvaziados"] > 0, st["esvaziados"])
    conferir("fila cheia descarta e conta", st["descartados"] > 0, st["descartados"])
    conferir("stderr do ffmpeg no diagnostico", "Connection refused" in (st_caiu["ultimo_erro"] or "") or
             "Connection refused" in (st["ultimo_erro"] or ""), st_caiu["ultimo_erro"])
    conferir("status nao finge que o OBS recebeu", st["receptor_confirmado"] is None)
    conferir("parar() rapido", dt_parar < 3.0 and srt.estado == "parado", round(dt_parar, 2))
    conferir("eventos distribuicao.srt.*", all(eventos("distribuicao.srt." + k) for k in
                                               ("started", "disconnected", "reconnected", "stopped")))

    travado = os.path.join(TMP, "ffmpeg_travado.sh")
    with open(travado, "w") as f:
        f.write("#!/bin/sh\n"
                "for a in \"$@\"; do if [ \"$a\" = \"-version\" ]; then echo 'ffmpeg version 0.0-travado'; exit 0; fi; done\n"
                "trap '' TERM\n"
                "while true; do sleep 0.1; done\n")
    os.chmod(travado, 0o755)
    srt = transporte.SaidaSRT("127.0.0.1", 9000, ffmpeg=travado, timeout_parar=0.5)
    srt.comecar()
    esperar(lambda: srt.estado == "conectando", 2.0)
    for _ in range(100):                       # > 64 KB: a escrita bloqueia no pipe
        srt.enviar(estereo)
    time.sleep(0.5)
    t0 = time.monotonic()
    srt.parar()
    conferir("ffmpeg travado (ignora TERM): parar() mata com timeout", time.monotonic() - t0 < 4.0 and srt.estado == "parado",
             round(time.monotonic() - t0, 2))

real = transporte.localizar_ffmpeg()
if real.get("caminho") is None:
    print("  PULADO  FFmpeg real: nao ha ffmpeg nesta maquina ({})".format(real.get("motivo")))
else:
    # 1) o comando que a SaidaSRT monta, com o FFmpeg real, gravando em arquivo
    s = transporte.SaidaSRT("127.0.0.1", 9000, ffmpeg=real["caminho"])
    s.ffmpeg = real
    saida_ts = os.path.join(TMP, "teste.ts")
    tom = (0.5 * np.sin(2 * np.pi * 440 * np.arange(96000) / 48000.0))
    pcm = transporte.para_s16le(np.stack([tom, tom], axis=1))
    p = subprocess.run(s.comando(saida=saida_ts), input=pcm, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=30)
    dec = subprocess.run([real["caminho"], "-hide_banner", "-loglevel", "error", "-i", saida_ts, "-f", "s16le",
                          "-ac", "2", "-ar", "48000", "-"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    volta = np.frombuffer(dec.stdout, dtype="<i2").astype(np.float64) / 32767.0
    rms_volta = float(np.sqrt(np.mean(volta ** 2))) if len(volta) else 0.0
    conferir("FFmpeg real codifica o PCM em AAC/MPEG-TS (2 s, tom audivel)",
             p.returncode == 0 and abs(len(volta) / 2 / 48000.0 - 2.0) < 0.15 and 0.25 < rms_volta < 0.5,
             (p.returncode, round(len(volta) / 2 / 48000.0, 2), round(rms_volta, 3)))
    # 2) SRT de verdade em 127.0.0.1 (precisa do protocolo srt no FFmpeg)
    if not real.get("srt"):
        print("  PULADO  SRT real em 127.0.0.1: o FFmpeg desta maquina ({}, {}) nao tem o protocolo 'srt'"
              .format(real["caminho"], real["versao"]))
    else:
        porta = 18000 + os.getpid() % 1000
        recebido = os.path.join(TMP, "recebido.ts")
        ouvinte = subprocess.Popen([real["caminho"], "-hide_banner", "-loglevel", "error", "-y", "-i",
                                    "srt://127.0.0.1:{}?mode=listener".format(porta), "-c", "copy", "-t", "3", recebido],
                                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        time.sleep(0.5)
        s = transporte.SaidaSRT("127.0.0.1", porta, ffmpeg=real["caminho"], backoff=(0.3,)).comecar()
        esperar(lambda: s.estado == "conectando", 3.0)
        for i in range(400):
            s.enviar(np.stack([tom[i * 480 % 96000:(i * 480 % 96000) + 480]] * 2, axis=1))
            time.sleep(0.01)
        s.parar()
        try:
            ouvinte.wait(10)
        except subprocess.TimeoutExpired:
            ouvinte.kill()
        dec = subprocess.run([real["caminho"], "-hide_banner", "-loglevel", "error", "-i", recebido, "-f", "s16le",
                              "-ac", "2", "-"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        volta = np.frombuffer(dec.stdout, dtype="<i2").astype(np.float64) / 32767.0
        conferir("SRT real 127.0.0.1: listener recebeu audio", len(volta) > 48000 and np.sqrt(np.mean(volta ** 2)) > 0.1,
                 len(volta))

# ----------------------------------------------------------------------------------
print("\n6. Monitor na LAN")
mon = transporte.MonitorLAN(max_clientes=2, max_blocos=50, espera_s=0.05)
c1 = mon.novo_cliente("celular-1")
c2 = mon.novo_cliente("celular-2")
try:
    mon.novo_cliente("celular-3")
    conferir("terceiro cliente recusado", False)
except transporte.ErroMonitor as erro:
    conferir("terceiro cliente recusado com mensagem", "Limite" in str(erro), erro)
cab = next(c1)
riff, tam, wav_, fmt_, tfmt, pcm_, canais, taxa, bps, alinh, bits = struct.unpack("<4sI4s4sIHHIIHH", cab[:36])
conferir("cabecalho WAV PCM16 estereo 48 kHz, tamanho infinito",
         len(cab) == 44 and riff == b"RIFF" and wav_ == b"WAVE" and pcm_ == 1 and canais == 2 and taxa == 48000
         and bits == 16 and tam == 0xFFFFFFFF and cab[36:40] == b"data" and struct.unpack("<I", cab[40:44])[0] == 0xFFFFFFFF)
mon.alimentar(estereo)
conferir("cliente recebe o PCM16", next(c1) == transporte.para_s16le(estereo))
next(c2)
for _ in range(60):
    mon.alimentar(estereo)
conferir("cliente lento descarta o mais antigo e conta", c2.descartados == 61 - 50, c2.descartados)  # 1 antes + 60
conferir("banda estimada no status", mon.status()["banda_kbps"] == 2 * 1536.0, mon.status()["banda_kbps"])
c1.close()
conferir("fechar libera a vaga", len(mon.status()["clientes"]) == 1)
c3 = mon.novo_cliente("celular-3")
next(c3)
conferir("sem audio: manda silencio para manter conexao", len(next(c3)) == 4 * 480)
c3.close(); c2.close()

# ----------------------------------------------------------------------------------
print("\n7. Gravacao com consentimento, lacunas, disco e replay")
conferir("estimar 32 canais x 1 h = 16,59 GB", gravacao.Gravador.estimar(32, 1)["gb"] == 16.59,
         gravacao.Gravador.estimar(32, 1))
pasta = os.path.join(TMP, "gravacoes")
livre = {"bytes": 50 * 1024 ** 3}
bloqueio = threading.Event(); bloqueio.set()
dentro = threading.Event()


def espaco_livre(_caminho):
    if not bloqueio.is_set():
        dentro.set()
        bloqueio.wait(10)
    return livre["bytes"]


mapa = {"versao": "mapa-3", "roteamento": "rot-1",
        "canais": {1: {"nome": "Bumbo", "categoria": "bateria"}, 17: {"nome": "Pregador", "categoria": "voz"},
                   31: {"nome": "Main L", "categoria": "master"}}}
grav = gravacao.Gravador(pasta, reg, segmento_s=0.2, mapa_canais=mapa, max_blocos=20, espaco_livre=espaco_livre,
                         intervalo_disco_s=0, reserva_disco_mb=100)
cons = {"autor": "Operador de som", "proposito": "Ensaio de mixagem", "escopo": "ensaio",
        "validade": iso_utc(time.time() + 3600), "aviso_exibido": True}
for ruim, nome in ((None, "sem consentimento"), (dict(cons, aviso_exibido=False), "sem aviso exibido"),
                   (dict(cons, escopo="festa"), "escopo invalido"), (dict(cons, validade=iso_utc(time.time() - 60)), "vencido"),
                   (dict(cons, autor=""), "sem autor")):
    try:
        grav.iniciar(ruim)
        conferir("recusa " + nome, False)
    except gravacao.ErroConsentimento as erro:
        conferir("recusa " + nome, True, erro)
conferir("nada foi criado sem consentimento", not os.path.isdir(pasta) or not os.listdir(pasta))

cap = captura.CapturaSimulada(duracao_s=1.3, tempo_real=False, semente=3)
fonte = cap.inscrever("fonte", 1000)
cap.comecar(); cap.terminou.wait(30); B = drenar(fonte); cap.parar()
CANAIS = [1, 2, 17, 31, 32]
info = grav.iniciar(cons, canais=CANAIS, incluir_master=True, nome="Ensaio teste")


def mandar(i0, i1):
    for i in range(i0, i1):
        while grav.status()["na_fila"] >= 15:
            time.sleep(0.001)
        grav.escrever(B[i], master=B[i].dados[:, 30:32])


mandar(0, 40)
grav.pausar(autor="Operador de som", motivo="conversa")
mandar(40, 50)
grav.retomar()
esperar(lambda: grav.status()["na_fila"] == 0)
time.sleep(0.2)                             # escritora ociosa antes de prende-la
bloqueio.clear()
grav.escrever(B[50], master=B[50].dados[:, 30:32])
dentro.wait(5)                              # escritora presa: a fila vai encher
aceitos = [grav.escrever(B[i], master=B[i].dados[:, 30:32]) for i in range(51, 80)]
bloqueio.set()
conferir("fila cheia recusa sem bloquear", aceitos.count(True) == 20 and aceitos.count(False) == 9, aceitos.count(False))
esperar(lambda: grav.status()["na_fila"] == 0)
mandar(80, 100)
esperar(lambda: grav.status()["na_fila"] == 0)
livre["bytes"] = 10 * 1024 * 1024           # 10 MB < reserva de 100 MB
mandar(100, 110)
esperar(lambda: grav.status()["na_fila"] == 0)
conferir("disco baixo: para de gravar sem derrubar", grav.status()["disco_baixo"] and grav.estado == "gravando")
livre["bytes"] = 50 * 1024 ** 3
mandar(110, 130)
man = grav.parar()
conferir("manifesto salvo no disco", os.path.isfile(man["caminho_manifesto"]))
with open(man["caminho_manifesto"], encoding="utf-8") as f:
    man_disco = json.load(f)
lac = [(l["motivo"], l["indice_inicial"], l["quadros_perdidos"]) for l in man_disco["lacunas"]]
conferir("lacuna da pausa marcada como intencional",
         ("pausa", 40 * 480, 10 * 480) in lac and any(l["intencional"] for l in man_disco["lacunas"] if l["motivo"] == "pausa"), lac)
conferir("lacuna da fila cheia com indice", ("fila_cheia", 71 * 480, 9 * 480) in lac, lac)
conferir("lacuna de disco baixo", ("disco_baixo", 100 * 480, 10 * 480) in lac, lac)
conferir("so essas 3 lacunas", len(lac) == 3, lac)
conferir("pausa no manifesto", len(man_disco["pausas"]) == 1 and man_disco["pausas"][0]["indice_inicial"] == 40 * 480
         and man_disco["pausas"][0]["indice_final"] == 50 * 480, man_disco["pausas"])
segs = man_disco["segmentos"]
conferir("varios segmentos (rotacao por tamanho e por lacuna)", len(segs) >= 6 and all(s["quadros"] <= 9600 for s in segs),
         [(s["indice_inicial"], s["quadros"]) for s in segs])


def sha(caminho):
    return hashlib.sha256(open(caminho, "rb").read()).hexdigest()


d = os.path.dirname(man["caminho_manifesto"])
conferir("sha256 corretos (canais e master)", all(s["sha256"] == sha(os.path.join(d, s["arquivo"]))
                                                  and s["sha256_master"] == sha(os.path.join(d, s["arquivo_master"])) for s in segs))
conferir("manifesto: consentimento, mapa e versoes", man_disco["consentimento"]["autor"] == "Operador de som"
         and man_disco["consentimento"]["aviso_exibido"] is True and man_disco["versao_mapa"] == "mapa-3"
         and man_disco["versao_roteamento"] == "rot-1" and man_disco["mapa_canais"][2]["nome"] == "Pregador"
         and man_disco["mapa_canais"][2]["canal"] == 17 and man_disco["fim"] and man_disco["taxa"] == 48000)
conferir("descartes contados", man_disco["descartados_fila"] == 9)
conferir("sem lock depois de parar", not os.path.exists(os.path.join(d, "gravando.lock")))
for tipo in ("started", "paused", "resumed", "stopped", "segment.closed", "gap", "disk_low"):
    conferir("evento gravacao." + tipo, len(reg.consultar(tipos=["gravacao." + tipo], limite=100)) >= 1)
conferir("segment.closed por segmento", len(reg.consultar(tipos=["gravacao.segment.closed"], limite=100)) == len(segs))

rep = gravacao.Reprodutor(man["caminho_manifesto"], validar_hashes=True)
conferir("reprodutor: duracao", rep.duracao_amostras == 130 * 480 and rep.indice_inicial == 0)
dados, valido = rep.ler(0, 130 * 480)
orig = np.concatenate([b.dados for b in B])[:, [c - 1 for c in CANAIS]]
gravado = np.ones(130 * 480, bool)
for ini, n in ((40 * 480, 10 * 480), (71 * 480, 9 * 480), (100 * 480, 10 * 480)):
    gravado[ini:ini + n] = False
tol = 1.0 / 8388607.0 + 1e-7
conferir("valido=False exatamente nas lacunas", np.array_equal(valido, gravado))
conferir("amostras gravadas voltam iguais (tolerancia 24-bit)",
         np.max(np.abs(dados[gravado] - np.clip(orig[gravado], -1, 1))) <= tol,
         float(np.max(np.abs(dados[gravado] - orig[gravado]))))
conferir("lacunas voltam em silencio", np.all(dados[~gravado] == 0))
a0 = 19 * 480 + 123
d2, v2 = rep.ler(a0, 2000)                  # atravessa o fim do segmento 1
conferir("leitura atravessando segmentos", v2.all() and np.max(np.abs(d2 - orig[a0:a0 + 2000])) <= tol)
dm, vm = rep.ler(0, 40 * 480, master=True)
conferir("master estereo separado", vm.all() and np.max(np.abs(dm - np.concatenate([b.dados for b in B])[:40 * 480, 30:32])) <= tol)
dfora, vfora = rep.ler(130 * 480 - 100, 300)
conferir("fora da gravacao: silencio marcado", vfora[:100].all() and not vfora[100:].any())

rv = gravacao.RelogioVirtual(rep, tempo_real=False)
gen = rv.blocos(480)
rv.seek(60 * 480)
rv.play()
b = next(gen)
conferir("relogio virtual: seek + play entrega Bloco do replay", b.indice == 60 * 480 and b.flags["replay"]
         and not b.flags["lacuna"] and np.max(np.abs(b.dados - orig[60 * 480:61 * 480])) <= tol)
rv.seek(45 * 480)
b = next(gen)
conferir("bloco dentro da pausa vem marcado como lacuna", b.indice == 45 * 480 and b.flags["lacuna"] and np.all(b.dados == 0))
rv.seek(129 * 480)
restantes = list(gen)
conferir("termina no fim da gravacao", len(restantes) == 1 and restantes[0].indice == 129 * 480 and not rv.tocando)
try:
    rv.definir_velocidade(10)
    conferir("velocidade fora do limite recusada", False)
except ValueError:
    conferir("velocidade fora do limite recusada", True)
rv2 = gravacao.RelogioVirtual(rep, tempo_real=False)
g2 = rv2.blocos()
rv2.pause()
t = threading.Timer(0.2, rv2.play); t.start()
t0 = time.monotonic(); b = next(g2)
conferir("pause segura a entrega ate play", time.monotonic() - t0 >= 0.1 and b.indice == 0)
rv2.encerrar()

with open(os.path.join(d, segs[0]["arquivo"]), "r+b") as f:
    f.seek(-1, 2); ultimo = f.read(1); f.seek(-1, 2); f.write(bytes([ultimo[0] ^ 0xFF]))
problemas = gravacao.Reprodutor(man["caminho_manifesto"]).validar()
conferir("arquivo alterado e detectado pelo hash", any("hash diferente" in p for p in problemas), problemas)
try:
    gravacao.Reprodutor(man["caminho_manifesto"], validar_hashes=True)
    conferir("validar_hashes recusa gravacao alterada", False)
except gravacao.ErroReplay:
    conferir("validar_hashes recusa gravacao alterada", True)

livre["bytes"] = 1
try:
    grav.iniciar(cons)
    conferir("disco baixo ao iniciar recusa", False)
except gravacao.ErroGravacao as erro:
    conferir("disco baixo ao iniciar recusa com aviso", "pouco espaço" in str(erro), erro)
livre["bytes"] = 50 * 1024 ** 3

print("\n8. Retencao")
info2 = grav.iniciar(dict(cons, escopo="culto"), canais=[1, 2], incluir_master=False, nome="Culto curto")
for i in range(5):
    grav.escrever(B[i])
man2 = grav.parar()
ret = gravacao.Retencao(pasta, registro=reg)
lista = ret.listar()
conferir("lista as 2 gravacoes com tamanho e idade", len(lista) == 2 and all(g["tamanho_bytes"] > 0 for g in lista))
ret.pinar(info["id"], "Pastor", "culto de batismo")
try:
    ret.pinar(info["id"], "", "")
    conferir("pin exige autor e motivo", False)
except gravacao.ErroRetencao:
    conferir("pin exige autor e motivo", True)
apagadas = ret.aplicar(dias=14, agora=time.time() + 20 * 86400)
conferir("retencao apaga so a nao fixada", apagadas == [info2["id"]] and os.path.isdir(os.path.join(pasta, info["id"]))
         and not os.path.exists(os.path.join(pasta, info2["id"])), apagadas)
conferir("retencao nao apaga nada recente", ret.aplicar(dias=14) == [])
try:
    ret.apagar(info["id"], "Operador", "limpeza")
    conferir("nao apaga fixada", False)
except gravacao.ErroRetencao:
    conferir("nao apaga fixada", True)
try:
    ret.apagar("../eventos.db", "x", "y")
    conferir("id com caminho recusado", False)
except gravacao.ErroRetencao:
    conferir("id com caminho recusado", True)
ret.despinar(info["id"], "Pastor", "liberado")
ret.apagar(info["id"], "Operador", "pedido do pastor")
conferir("apagar autorizado remove", not os.path.exists(os.path.join(pasta, info["id"])))
conferir("eventos de retencao", all(reg.consultar(tipos=[t], limite=10) for t in
                                    ("gravacao.pinned", "gravacao.unpinned", "gravacao.retention.deleted", "gravacao.deleted")))

reg.parar()
shutil.rmtree(TMP, ignore_errors=True)
print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
