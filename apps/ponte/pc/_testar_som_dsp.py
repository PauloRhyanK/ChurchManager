"""Church Audio Studio: DSP, mixer digital, analise e presets.
PONTE_SIMULAR=1 python _testar_som_dsp.py"""
import json
import os
import shutil
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

from ponte.som import dsp  # noqa: E402
from ponte.som.analise import Agregador, Analisador, DetectorClick, EstimadorBPM  # noqa: E402
from ponte.som.mixer import ErroConflito, Mixer, Presets  # noqa: E402

FALHAS = []
TAXA = 48000
BLOCO = 480
C = 32
RNG = np.random.default_rng(1234)


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, ("  " + str(detalhe)) if str(detalhe) else ""))
    if not condicao:
        FALHAS.append(nome)


def seno(freq, seg, amp=1.0, fase=0.0):
    t = np.arange(int(seg * TAXA)) / TAXA
    return amp * np.sin(2 * np.pi * freq * t + fase)


def rosa(n):
    f = np.fft.rfftfreq(n, 1.0 / TAXA)
    espec = np.fft.rfft(RNG.standard_normal(n))
    espec[1:] /= np.sqrt(f[1:])
    espec[0] = 0
    x = np.fft.irfft(espec, n)
    return x / np.sqrt(np.mean(x ** 2))


def bumbo(bpm, seg, amp=0.8):
    n = int(seg * TAXA)
    x = np.zeros(n)
    passo = int(round(60.0 / bpm * TAXA))
    t = np.arange(int(0.3 * TAXA)) / TAXA
    golpe = amp * np.sin(2 * np.pi * (55 + 60 * np.exp(-t * 30)) * t) * np.exp(-t * 12)
    for ini in range(0, n, passo):
        fim = min(n, ini + golpe.size)
        x[ini:fim] += golpe[:fim - ini]
    return x


def click(bpm, seg, inicio=1234, amp=0.5):
    n = int(seg * TAXA)
    x = np.zeros(n)
    passo = 60.0 / bpm * TAXA
    t = np.arange(int(0.004 * TAXA)) / TAXA
    pulso = amp * np.sin(2 * np.pi * 3000 * t) * np.exp(-t * 900)
    k = 0
    while True:
        ini = int(round(inicio + k * passo))
        if ini >= n:
            break
        fim = min(n, ini + pulso.size)
        x[ini:fim] += pulso[:fim - ini]
        k += 1
    return x


def blocos(x):
    """x (N,) ou (N,C) -> lista de blocos (480, ...)."""
    n = (x.shape[0] // BLOCO) * BLOCO
    return [x[i:i + BLOCO] for i in range(0, n, BLOCO)]


def multicanal(**canais):
    """multicanal(c1=sinal, c5=sinal) -> (N, 32) float32."""
    n = max(len(v) for v in canais.values())
    x = np.zeros((n, C), dtype=np.float32)
    for k, v in canais.items():
        x[:len(v), int(k[1:]) - 1] = v
    return x


def rodar(mx, x):
    """Processa tudo; devolve master (N,2) e monitor (N,2) concatenados e os ultimos medidores."""
    ms, mon, med = [], [], None
    for b in blocos(x):
        st, med = mx.processar(b)
        ms.append(st)
        mon.append(mx.ultimo_monitor())
    return np.concatenate(ms), np.concatenate(mon), med


def rms_db(v):
    return 10 * np.log10(np.mean(np.asarray(v, dtype=np.float64) ** 2) + 1e-30)


def filtrar(banco, x):
    return np.concatenate([banco.processar(b) for b in blocos(x)])


print("\n1. Biquads RBJ e BancoBiquad")
hpf = dsp.coef_passa_altas(100, TAXA)
s50 = np.tile(seno(50, 1.0)[:, None], (1, 2))
s1k = np.tile(seno(1000, 1.0)[:, None], (1, 2))
for usar in (True, False):
    rot = "scipy" if usar else "numpy"
    if usar and not dsp.TEM_SCIPY:
        print("  (scipy ausente: caminho scipy pulado)")
        continue
    b = dsp.BancoBiquad(2, estagios=1, usar_scipy=usar)
    b.definir(np.tile(hpf, (2, 1, 1)))
    y50 = filtrar(b, s50)
    b.zerar()
    y1k = filtrar(b, s1k)
    a50 = rms_db(y50[TAXA // 2:, 0]) - rms_db(s50[TAXA // 2:, 0])
    a1k = rms_db(y1k[TAXA // 2:, 0]) - rms_db(s1k[TAXA // 2:, 0])
    conferir("[{}] HPF 100 Hz atenua 50 Hz (> 9 dB)".format(rot), a50 < -9.0, "{:.2f} dB".format(a50))
    conferir("[{}] HPF 100 Hz passa 1 kHz (±0,2 dB)".format(rot), abs(a1k) < 0.2, "{:.3f} dB".format(a1k))
    b = dsp.BancoBiquad(2, estagios=1, usar_scipy=usar)
    b.definir(np.tile(dsp.coef_sino(1000, 6.0, 1.0, TAXA), (2, 1, 1)))
    y = filtrar(b, s1k)
    g = rms_db(y[TAXA // 2:, 0]) - rms_db(s1k[TAXA // 2:, 0])
    conferir("[{}] sino +6 dB em 1 kHz dá ~+6 dB".format(rot), abs(g - 6.0) < 0.1, "{:.3f} dB".format(g))
conferir("resposta teórica do sino em 1 kHz = +6 dB",
         abs(dsp.resposta_db(dsp.coef_sino(1000, 6.0, 1.0, TAXA), 1000, TAXA) - 6.0) < 1e-6)
conferir("prateleiras: grave +4 dB em 30 Hz, aguda -4 dB em 15 kHz",
         abs(dsp.resposta_db(dsp.coef_prateleira_grave(150, 4, 0.707, TAXA), 30, TAXA) - 4) < 0.2
         and abs(dsp.resposta_db(dsp.coef_prateleira_aguda(5000, -4, 0.707, TAXA), 15000, TAXA) + 4) < 0.2)

if dsp.TEM_SCIPY:
    ruido = RNG.standard_normal((TAXA, C))
    eq = dsp.EQCanal()
    eq.definir_hpf(True, 90)
    eq.definir_banda(1, ganho=3)
    eq.definir_banda(2, ganho=-5, q=2)
    eq.definir_banda(3, ganho=4)
    eq.definir_banda(4, ganho=-2)
    sos = np.tile(eq.coeficientes(TAXA), (C, 1, 1))
    sos[::2, 0] = dsp.IDENTIDADE
    bs = dsp.BancoBiquad(C, usar_scipy=True)
    bn = dsp.BancoBiquad(C, usar_scipy=False)
    bs.definir(sos)
    bn.definir(sos)
    ys, yn = [], []
    for i, b in enumerate(blocos(ruido)):
        if i == 50:   # troca de coeficiente no meio, mantendo estado
            sos2 = sos.copy()
            sos2[3, 2] = dsp.coef_sino(700, 9, 3, TAXA)
            bs.definir(sos2, canais=[3])
            bn.definir(sos2, canais=[3])
        ys.append(bs.processar(b))
        yn.append(bn.processar(b))
    dif = float(np.max(np.abs(np.concatenate(ys) - np.concatenate(yn))))
    conferir("scipy e numpy dão o mesmo resultado (32 canais, troca de EQ no meio)", dif < 1e-9, "dif máx {:.2e}".format(dif))
    conferir("estado igual nos dois caminhos", float(np.max(np.abs(bs._z - bn._z))) < 1e-9)
    # tamanho de bloco diferente no caminho numpy
    b1 = dsp.BancoBiquad(C, usar_scipy=True)
    b2 = dsp.BancoBiquad(C, usar_scipy=False)
    b1.definir(sos)
    b2.definir(sos)
    pedaco = ruido[:777]
    conferir("bloco de tamanho diferente (777) também bate",
             float(np.max(np.abs(b1.processar(pedaco) - b2.processar(pedaco)))) < 1e-9)
else:
    print("  (scipy ausente: comparação scipy x numpy pulada)")

print("\n2. Limites e validação")
for nome, f in (("freq 5 Hz", lambda: dsp.coef_sino(5, 3, 1, TAXA)), ("Q 50", lambda: dsp.coef_sino(1000, 3, 50, TAXA)),
                ("ganho EQ +20", lambda: dsp.coef_sino(1000, 20, 1, TAXA)),
                ("razão 30", lambda: dsp.Compressor(2).configurar(razao=30)),
                ("limiar +3", lambda: dsp.Gate(2).configurar(limiar_db=3)),
                ("teto -10", lambda: dsp.Limitador(teto_db=-10))):
    try:
        f()
        conferir(nome + " recusado", False)
    except dsp.ErroParametro as e:
        conferir(nome + " recusado com mensagem legível", "limite" in str(e) or "inválido" in str(e), str(e))

print("\n3. Mixer: fader, pan, mute, solo, master")
mx = Mixer(TAXA, C)
x = multicanal(c1=seno(1000, 0.5, 0.1))
st, mon, med = rodar(mx, x)
ref_l = rms_db(st[-BLOCO * 10:, 0])
entrada = rms_db(x[-BLOCO * 10:, 0])
conferir("pan central: -3 dB em cada lado", abs(ref_l - entrada + 3.0103) < 0.02, "{:.3f} dB".format(ref_l - entrada))
conferir("L e R iguais no centro", abs(rms_db(st[-BLOCO * 10:, 1]) - ref_l) < 1e-6)
mx.ajustar("canal:1", "fader_db", -6.0)
st, _, _ = rodar(mx, x)
conferir("fader -6 dB reduz 6 dB", abs(rms_db(st[-BLOCO * 10:, 0]) - ref_l + 6.0) < 0.02,
         "{:.3f}".format(rms_db(st[-BLOCO * 10:, 0]) - ref_l))
mx.ajustar("canal:1", "fader_db", 0.0)
mx.ajustar("canal:1", "pan", -1.0)
st, _, _ = rodar(mx, x)
conferir("pan todo à esquerda: L = entrada, R = silêncio",
         abs(rms_db(st[-BLOCO * 10:, 0]) - entrada) < 0.02 and np.max(np.abs(st[-BLOCO * 10:, 1])) < 1e-7)
mx.ajustar("canal:1", "pan", 0.0)
mx.ajustar("canal:1", "mute", True)
st, _, med = rodar(mx, x)
conferir("mute zera o master", float(np.max(np.abs(st[-BLOCO * 10:]))) == 0.0)
conferir("medidor pré continua vendo o canal mudo", med["pre"]["rms_db"][0] > -25)
mx.ajustar("canal:1", "mute", False)

# solo: so no monitor
x2 = multicanal(c1=seno(1000, 0.5, 0.1), c2=seno(300, 0.5, 0.2))
st_a, mon_a, _ = rodar(mx, x2)
mx.ajustar("canal:2", "solo", True)
st_b, mon_b, med = rodar(mx, x2)
conferir("solo não altera o master", float(np.max(np.abs(st_a[-BLOCO * 10:] - st_b[-BLOCO * 10:]))) < 1e-6)
esperado = x2[-BLOCO * 10:, 1] * np.cos(np.pi / 4)
conferir("monitor com solo toca só o canal 2", float(np.max(np.abs(mon_b[-BLOCO * 10:, 0] - esperado))) < 1e-5)
conferir("sem solo o monitor acompanha o master", float(np.max(np.abs(mon_a[-BLOCO * 10:] - st_a[-BLOCO * 10:]))) < 1e-6)
mx.ajustar("canal:2", "solo", False)

# click / MD / retorno / duplicata fora do master
mapa = {"canais": [{"canal": 3, "categoria": "click", "nome": "Click"}, {"canal": 4, "categoria": "md"},
                   {"canal": 5, "categoria": "retorno"}, {"canal": 6, "categoria": "main_dup"},
                   {"canal": 9, "categoria": "instrumento", "nome": "Teclado L", "par": 10}]}
mx2 = Mixer(TAXA, C, mapa=mapa)
xc = multicanal(c3=seno(2000, 0.3, 0.3), c4=seno(500, 0.3, 0.3), c5=seno(700, 0.3, 0.3), c6=seno(900, 0.3, 0.3))
st, _, _ = rodar(mx2, xc)
conferir("click, MD, retorno e main_dup fora do master por padrão", float(np.max(np.abs(st))) == 0.0)
mx2.ajustar("canal:3", "solo", True)
_, mon, _ = rodar(mx2, xc)
conferir("click ainda pode ser ouvido no solo do monitor", rms_db(mon[-BLOCO * 5:, 0]) > -20)
mx2.ajustar("canal:3", "solo", False)
mx2.ajustar("canal:4", "incluir_no_master", True)
st, _, _ = rodar(mx2, xc)
conferir("MD entra no master só quando ligado explicitamente", rms_db(st[-BLOCO * 5:, 0]) > -20)
est = mx2.estado()
conferir("par estéreo 9/10: pan -1/+1 e grupo instrumentos",
         est["canais"][8]["par"] == 10 and est["canais"][9]["par"] == 9 and est["canais"][8]["pan"] == -1.0
         and est["canais"][9]["pan"] == 1.0 and est["canais"][9]["grupo"] == "instrumentos")
mx2.ajustar("canal:9", "fader_db", -12.0)
conferir("fader do par anda junto", mx2.estado()["canais"][9]["fader_db"] == -12.0)

# grupos (VCA)
mx3 = Mixer(TAXA, C, mapa={"1": {"categoria": "voz"}})
xv = multicanal(c1=seno(1000, 0.4, 0.1))
st0, _, _ = rodar(mx3, xv)
mx3.ajustar("grupo:vozes", "fader_db", -10.0)
st1, _, _ = rodar(mx3, xv)
conferir("fader do grupo vozes -10 dB", abs(rms_db(st1[-BLOCO * 5:, 0]) - rms_db(st0[-BLOCO * 5:, 0]) + 10) < 0.02)
mx3.ajustar("grupo:vozes", "mute", True)
st2, _, _ = rodar(mx3, xv)
conferir("mute do grupo zera", float(np.max(np.abs(st2[-BLOCO * 5:]))) == 0.0)
mx3.ajustar("grupo:coral", "criar", "Coral")
mx3.ajustar("canal:1", "grupo", "coral")
conferir("grupo criado e canal movido", mx3.estado()["canais"][0]["grupo"] == "coral")

print("\n4. Limitador, saneamento, dinâmica, bypass, rampa")
mx4 = Mixer(TAXA, C)
quente = np.zeros((TAXA, C), dtype=np.float32)
quente[:, :8] = (4.0 * np.sin(2 * np.pi * 220 * np.arange(TAXA) / TAXA))[:, None]   # +12 dBFS
quente[:, 8:16] = 4.0 * RNG.standard_normal((TAXA, 8))
quente[TAXA // 2:TAXA // 2 + 5, 20] = 4.0   # impulso no meio
st, _, med = rodar(mx4, quente)
teto = 10 ** (-1.0 / 20)
conferir("limitador: nenhuma amostra acima de -1 dBFS com entrada +12 dBFS", float(np.max(np.abs(st))) <= teto,
         "pico {:.5f} <= {:.5f}".format(float(np.max(np.abs(st))), teto))
conferir("medidor do limitador mostra redução e clip evitado",
         med["master"]["reducao_limitador_db"] > 10 and med["master"]["clip_evitado"] > 0, med["master"])
mx4.ajustar("master", "teto_db", -3.0)
st, _, _ = rodar(mx4, quente)
conferir("teto -3 dBFS respeitado", float(np.max(np.abs(st))) <= 10 ** (-3.0 / 20))
for ruim, val in (("teto_db", -10.0), ("teto_db", 0.0), ("limitador", False)):
    try:
        mx4.ajustar("master", ruim, val)
        conferir("master {}={} recusado".format(ruim, val), False)
    except dsp.ErroParametro as e:
        conferir("master {}={} recusado".format(ruim, val), True, str(e))

mx5 = Mixer(TAXA, C)
sujo = multicanal(c1=seno(1000, 0.2, 0.1))
sujo[100, 0] = np.nan
sujo[200, 0] = np.inf
sujo[300, 4] = -np.inf
st, _, _ = rodar(mx5, sujo[:BLOCO])
_, med = mx5.processar(sujo[:BLOCO])
conferir("NaN/inf viram 0 e são contados", med["saneados"] == 3 and mx5.saneados_total == 6)
st, _, med = rodar(mx5, sujo)
conferir("nada não finito sai no master", bool(np.all(np.isfinite(st))) and med["master"]["pico_db"] < 0)
conferir("estado dos filtros não fica com NaN", bool(np.all(np.isfinite(mx5._banco._z))))

# gate
mx6 = Mixer(TAXA, C)
for p, v in (("gate_on", True), ("gate_limiar", -40.0), ("gate_range", -60.0), ("gate_hold_ms", 20.0),
             ("gate_release_ms", 50.0)):
    mx6.ajustar("canal:1", p, v)
xg = multicanal(c1=np.concatenate([seno(1000, 0.5, 0.1), 1e-5 * RNG.standard_normal(TAXA // 2)]))
gs = []
for b in blocos(xg):
    _, med = mx6.processar(b)
    gs.append(med["gate_db"][0])
conferir("gate aberto com sinal (0 dB)", abs(gs[40]) < 0.01, gs[40])
conferir("gate fecha no silêncio (range -60 dB)", gs[-1] < -59.0, gs[-1])

# compressor
for razao, esperado in ((4.0, 10.5), (2.0, 7.0)):
    mx7 = Mixer(TAXA, C)
    for p, v in (("comp_on", True), ("comp_limiar", -20.0), ("comp_razao", razao), ("comp_joelho", 0.0),
                 ("comp_ataque_ms", 5.0), ("comp_release_ms", 100.0)):
        mx7.ajustar("canal:1", p, v)
    xs = multicanal(c1=seno(1000, 1.0, 0.5))   # -6 dBFS de pico
    for b in blocos(xs):
        _, med = mx7.processar(b)
    red = med["pre"]["rms_db"][0] - med["pos"]["rms_db"][0]
    conferir("compressor razão {:g}:1 reduz {:.1f} dB".format(razao, esperado), abs(red - esperado) < 0.3,
             "{:.2f} dB".format(red))

# bypass A/B
mx8 = Mixer(TAXA, C)
mx8.ajustar("canal:1", "eq2_tipo", "sino")
mx8.ajustar("canal:1", "eq2_freq", 1000.0)
mx8.ajustar("canal:1", "eq2_ganho", 6.0)
xb = multicanal(c1=seno(1000, 0.5, 0.1))
_, _, med_a = rodar(mx8, xb)
mx8.ajustar("canal:1", "bypass_dsp", True)
_, _, med_b = rodar(mx8, xb)
mx8.ajustar("canal:1", "bypass_dsp", False)
_, _, med_c = rodar(mx8, xb)
ganho_a = med_a["pos"]["rms_db"][0] - med_a["pre"]["rms_db"][0]
ganho_b = med_b["pos"]["rms_db"][0] - med_b["pre"]["rms_db"][0]
ganho_c = med_c["pos"]["rms_db"][0] - med_c["pre"]["rms_db"][0]
conferir("A/B: com DSP +6 dB, em bypass 0 dB, de volta +6 dB",
         abs(ganho_a - 6) < 0.1 and abs(ganho_b) < 0.02 and abs(ganho_c - 6) < 0.1, (ganho_a, ganho_b, ganho_c))

# rampa: fader brusco nao gera degrau
mx9 = Mixer(TAXA, C)
xr = multicanal(c1=seno(1000, 1.0, 0.5))
saida = []
for i, b in enumerate(blocos(xr)):
    if i == 30:
        mx9.ajustar("canal:1", "fader_db", None)       # 0 dB -> -inf de uma vez
    if i == 60:
        mx9.ajustar("canal:1", "fader_db", 0.0)
    if i == 80:
        mx9.ajustar("canal:1", "mute", True)
    st, _ = mx9.processar(b)
    saida.append(st[:, 0])
saida = np.concatenate(saida)
natural = 0.5 * np.cos(np.pi / 4) * 2 * np.pi * 1000 / TAXA
dmax = float(np.max(np.abs(np.diff(saida.astype(np.float64)))))
conferir("fader/mute bruscos sem degrau (dif. entre amostras <= natural + 2%)", dmax <= natural * 1.02,
         "{:.4f} (natural {:.4f})".format(dmax, natural))

print("\n5. Ajustes, revisão, estado, desfazer, threads")
eventos = []
mxa = Mixer(TAXA, C, ao_ajustar=eventos.append)
r = mxa.ajustar("canal:2", "fader_db", -3.0, ator="ana", motivo="teste")
conferir("ajustar devolve antes/depois/revisão", r == {"alvo": "canal:2", "parametro": "fader_db", "antes": 0.0,
                                                       "depois": -3.0, "revisao": 1}, r)
conferir("callback recebe o evento", len(eventos) == 1 and eventos[0]["ator"] == "ana")
try:
    mxa.ajustar("canal:2", "fader_db", -4.0, expected_revision=0)
    conferir("expected_revision divergente recusada", False)
except ErroConflito as e:
    conferir("expected_revision divergente recusada", True, str(e))
conferir("expected_revision certa aceita", mxa.ajustar("canal:2", "fader_db", -4.0, expected_revision=1)["revisao"] == 2)
for alvo, p, v in (("canal:99", "fader_db", 0.0), ("canal:1", "hpf_freq", 5.0), ("canal:1", "eq1_q", 50.0),
                   ("canal:1", "comp_razao", 30.0), ("canal:1", "fader_db", 20.0), ("canal:1", "categoria", "banda"),
                   ("canal:1", "pan", float("nan")), ("canal:1", "mute", "sim"), ("xyz", "fader_db", 0.0),
                   ("grupo:nao_existe", "fader_db", 0.0), ("grupo:vozes", "remover", None)):
    try:
        mxa.ajustar(alvo, p, v)
        conferir("{} {}={!r} recusado".format(alvo, p, v), False)
    except dsp.ErroParametro:
        conferir("{} {}={!r} recusado".format(alvo, p, v), True)
conferir("recusas não mexem na revisão", mxa.revisao == 2)
txt = json.dumps(mxa.estado(), allow_nan=False)
conferir("estado() é JSON estrito", len(txt) > 1000)
mxa.ajustar("canal:2", "fader_db", None)
conferir("fader -inf vira None no estado", mxa.estado()["canais"][1]["fader_db"] is None)
d = mxa.desfazer()
conferir("desfazer volta o último ajuste", mxa.estado()["canais"][1]["fader_db"] == -4.0 and d["depois"] == -4.0, d)
copia = mxa.estado()
mxb = Mixer(TAXA, C)
mxb.aplicar_estado(copia)
e1, e2 = mxb.estado(), copia
conferir("aplicar_estado reproduz o estado", e1["canais"] == e2["canais"] and e1["master"] == e2["master"])
try:
    mxb.aplicar_estado({"canais": [], "x32": {"ch": 1}})
    conferir("estado com cena X32 recusado", False)
except dsp.ErroParametro:
    conferir("estado com cena X32 recusado", True)

erros = []


def mexer():
    try:
        for i in range(200):
            mxb.ajustar("canal:{}".format(1 + i % C), "fader_db", float(-(i % 20)))
            mxb.ajustar("canal:1", "eq3_ganho", float(i % 10))
    except Exception as e:  # pragma: no cover
        erros.append(e)


th = threading.Thread(target=mexer)
th.start()
xt = RNG.standard_normal((BLOCO * 300, C)).astype(np.float32) * 0.05
for b in blocos(xt):
    st, _ = mxb.processar(b)
    if not np.all(np.isfinite(st)):
        erros.append("nao finito")
th.join()
conferir("ajustes em outra thread enquanto processa", not erros and mxb.revisao >= 400, erros[:1])
fonte = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ponte", "som", "mixer.py"), encoding="utf-8").read()
fonte += open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ponte", "som", "dsp.py"), encoding="utf-8").read()
conferir("mixer não importa ponte.som.x32 nem gera OSC",
         "ponte.som.x32" not in sys.modules and "import osc" not in fonte and "from ponte.som.x32" not in fonte
         and "from ponte.som import x32" not in fonte)

print("\n6. Carga: 32 canais com DSP ligado")


def bench(usar):
    mb = Mixer(TAXA, C, usar_scipy=usar)
    for n in range(1, C + 1):
        a = "canal:{}".format(n)
        for p, v in (("hpf_on", True), ("hpf_freq", 90.0), ("eq1_ganho", 2.0), ("eq2_ganho", -3.0), ("eq3_ganho", 2.0),
                     ("eq4_ganho", 1.5), ("gate_on", True), ("comp_on", True), ("pan", (n % 7 - 3) / 3.0)):
            mb.ajustar(a, p, v)
    dados = (RNG.standard_normal((BLOCO * 50, C)) * 0.1).astype(np.float32)
    bl = blocos(dados)
    for b in bl[:20]:
        mb.processar(b)
    parede, cpu = [], []
    for i in range(1000):
        t0 = time.perf_counter()
        c0 = time.thread_time()
        mb.processar(bl[i % len(bl)])
        cpu.append((time.thread_time() - c0) * 1000)
        parede.append((time.perf_counter() - t0) * 1000)
    return [float(v) for v in (np.percentile(cpu, 50), np.percentile(cpu, 95), np.percentile(parede, 50),
                               np.percentile(parede, 95))]


# tempo de CPU da thread (nao conta quando o SO tira a thread do processador)
# e tempo de parede (inclui a fila do SO; depende da carga da maquina)
try:
    print("  carga da máquina (load average 1 min): {:.1f} em {} núcleos".format(os.getloadavg()[0] if hasattr(os, "getloadavg") else float("nan"), os.cpu_count()))
except OSError:
    pass
resultados = {}
for usar in ((True, False) if dsp.TEM_SCIPY else (False,)):
    r = bench(usar)
    resultados[usar] = r
    print("  bloco 480x32 com {}: CPU p50 {:.3f} ms  p95 {:.3f} ms | parede p50 {:.3f} ms  p95 {:.3f} ms".format(
        "scipy" if usar else "numpy", *r))
# Tempo e medicao, nao regra: maquina lenta ou ocupada (verificacao da Fabrica,
# conteiner) so avisa. PONTE_BENCHMARK_ESTRITO=1 faz o tempo reprovar.
ESTRITO = os.environ.get("PONTE_BENCHMARK_ESTRITO") == "1"


def conferir_tempo(nome, condicao, detalhe):
    if ESTRITO:
        conferir(nome, condicao, detalhe)
    else:
        print("  {}  {}  {}".format("OK    " if condicao else "AVISO ", nome, detalhe))


if dsp.TEM_SCIPY:
    conferir_tempo("CPU p95 com scipy < 3 ms", resultados[True][1] < 3.0, "{:.3f} ms".format(resultados[True][1]))
conferir_tempo("CPU p95 sem scipy < 10 ms (cabe no bloco)", resultados[False][1] < 10.0,
               "{:.3f} ms".format(resultados[False][1]))

print("\n7. Analisador")
an = Analisador(TAXA, C)
xa = multicanal(c1=seno(1000, 1.0, 1.0), c2=seno(1000, 1.0, 0.5), c3=seno(60, 1.0, 0.5), c4=seno(300, 1.0, 0.5),
                c5=seno(3000, 1.0, 0.5), c6=seno(8000, 1.0, 0.5), c7=seno(15000, 1.0, 0.5),
                c8=1e-3 * RNG.standard_normal(TAXA))
for b in blocos(xa):
    m = an.processar(b)
conferir("seno amplitude 1: RMS -3,01 dB", abs(m["rms_db"][0] + 3.0103) < 0.01, "{:.4f}".format(m["rms_db"][0]))
conferir("seno amplitude 1: pico ~0 dB e clip contado", m["pico_db"][0] > -0.01 and m["clip"][0] > 0)
conferir("seno amplitude 0,5: RMS -9,03, pico -6,02, sem clip",
         abs(m["rms_db"][1] + 9.0309) < 0.01 and abs(m["pico_db"][1] + 6.0206) < 0.02 and m["clip"][1] == 0)
for canal, banda in ((2, 0), (3, 1), (1, 2), (4, 3), (5, 4), (6, 5)):
    bd = m["bandas_db"][canal]
    certo = int(np.argmax(bd)) == banda and abs(bd[banda] + 9.03) < 1.0 and np.sort(bd)[-2] < bd[banda] - 20
    conferir("bandas: canal {} cai na banda {}".format(canal + 1, banda), certo, np.round(bd, 1))
conferir("ativo: seno sim, silêncio não", bool(m["ativo"][0]) and not bool(m["ativo"][20]))
conferir("ruído estimado do canal com ruído -60 dB", abs(m["ruido_estimado_db"][7] + 60) < 3,
         "{:.1f}".format(m["ruido_estimado_db"][7]))
an.definir_limiar(0, -20.0, histerese_db=6.0)
m = an.processar(multicanal(c1=seno(1000, 0.01, 0.14))[:BLOCO])   # ~ -20 dB RMS -> ainda ativo? (-20.1)
conferir("histerese: -20,1 dB com limiar -20 segue ativo", bool(m["ativo"][0]), m["rms_db"][0])
m = an.processar(multicanal(c1=seno(1000, 0.01, 0.05))[:BLOCO])   # ~ -29 dB
conferir("abaixo do limiar - histerese desliga", not bool(m["ativo"][0]))

agg = Agregador(janela_s=1.0, taxa_blocos=100)
jan = None
for i in range(100):
    nivel = 0.1 if i < 50 else 0.01
    mm = {"rms_db": np.array([20 * np.log10(nivel)]), "pico_db": np.array([20 * np.log10(nivel * 1.41)]),
          "clip": np.array([1 if i == 3 else 0]), "ativo": np.array([i < 50]), "bandas_db": np.array([[-20.0] * 6])}
    jan = agg.adicionar(mm) or jan
conferir("agregador fecha a janela de 1 s", jan is not None and jan["blocos"] == 100)
conferir("agregador: RMS em potência, pico máximo, clip somado, fração ativa",
         abs(jan["rms_db"][0] - 10 * np.log10((0.01 + 0.0001) / 2)) < 0.01 and abs(jan["pico_db"][0] + 17.01) < 0.02
         and jan["clip"][0] == 1 and jan["fracao_ativa"][0] == 0.5, jan)

print("\n8. Onset e BPM")
an2 = Analisador(TAXA, 1)
bpm_est = EstimadorBPM(100)
kick = bumbo(120, 10.0) + 1e-3 * RNG.standard_normal(TAXA * 10)
onsets = 0
r = None
for i, b in enumerate(blocos(kick[:, None])):
    m = an2.processar(b)
    if 100 <= i < 500:
        onsets += int(m["onset"][0])
    r = bpm_est.alimentar(m["envelope"], m["onset"][0])
conferir("onset no bumbo: 8 golpes em 4 s", onsets == 8, onsets)
conferir("BPM 120 ± 2 com confiança alta", r["bpm"] is not None and abs(r["bpm"] - 120) <= 2 and r["confianca"] >= 0.7, r)
bpm_est = EstimadorBPM(100)
for b in blocos(bumbo(96, 10.0)[:, None]):
    r2 = bpm_est.alimentar(an2.processar(b)["envelope"])
conferir("BPM 96 ± 2 no bumbo", r2["bpm"] is not None and abs(r2["bpm"] - 96) <= 2, r2)
for nome, sinal in (("silêncio", np.zeros(TAXA * 8)), ("ruído rosa", 0.1 * rosa(TAXA * 8)),
                    ("seno contínuo", seno(440, 8.0, 0.3))):
    est = EstimadorBPM(100)
    a3 = Analisador(TAXA, 1)
    for b in blocos(sinal[:, None]):
        r3 = est.alimentar(a3.processar(b)["envelope"])
    conferir("{}: BPM com confiança baixa".format(nome), r3["confianca"] < 0.3, r3)
a4 = Analisador(TAXA, 1)
n_on = sum(int(a4.processar(b)["onset"][0]) for b in blocos(seno(440, 3.0, 0.3)[:, None])[1:])
conferir("seno contínuo não gera onset depois do início", n_on <= 1, n_on)

print("\n9. Click")
dc = DetectorClick(TAXA)
cl = click(96, 6.0) + 1e-4 * RNG.standard_normal(TAXA * 6)
for i, b in enumerate(blocos(cl)):
    rc = dc.alimentar(b, indice=i * BLOCO)
conferir("click 96 detectado", rc["presente"] and abs(rc["bpm"] - 96) < 0.3 and rc["confianca"] >= 0.8, rc)
ultimo_real = 1234 + int(round((6.0 * TAXA - 1234 - 1) // (60 / 96 * TAXA)) * (60 / 96 * TAXA))
conferir("fase: último pulso no lugar certo (± 1 ms)", abs(rc["ultimo_pulso_amostra"] - ultimo_real) < 48,
         (rc["ultimo_pulso_amostra"], ultimo_real))
dc = DetectorClick(TAXA)
for b in blocos(click(140, 5.0, inicio=100, amp=0.2)):
    rc = dc.alimentar(b)
conferir("click 140 detectado", rc["presente"] and abs(rc["bpm"] - 140) < 0.5, rc)
for nome, sinal in (("silêncio", np.zeros(TAXA * 5)), ("ruído branco", 0.05 * RNG.standard_normal(TAXA * 5)),
                    ("ruído rosa", 0.1 * rosa(TAXA * 5))):
    dc = DetectorClick(TAXA)
    for b in blocos(sinal):
        rc = dc.alimentar(b)
    conferir("sem click ({}) -> presente False".format(nome), rc["presente"] is False, rc)
dc = DetectorClick(TAXA)
for b in blocos(np.concatenate([click(96, 4.0), np.zeros(TAXA * 3)])):
    rc = dc.alimentar(b)
conferir("click parou -> presente False", rc["presente"] is False, rc)

print("\n10. Presets")
pasta = tempfile.mkdtemp(prefix="som-presets-")
try:
    pr = Presets(pasta)
    mxp = Mixer(TAXA, C)
    v1 = pr.salvar("Culto de Domingo", mxp.estado(), contexto={"culto": "domingo"}, autor="ana")
    mxp.ajustar("canal:1", "fader_db", -8.0)
    mxp.ajustar("master", "teto_db", -2.0)
    v2 = pr.salvar("Culto de Domingo", mxp.estado(), autor="ana")
    conferir("versões incrementais", v1["versao"] == 1 and v2["versao"] == 2)
    lst = pr.listar()
    conferir("listar mostra o preset com 2 versões", len(lst) == 1 and lst[0]["versoes"] == [1, 2], lst)
    conferir("carregar sem versão traz a última", pr.carregar("Culto de Domingo")["versao"] == 2)
    dif = pr.comparar(("Culto de Domingo", 1), ("Culto de Domingo", 2))
    chaves = {(d["alvo"], d["parametro"]) for d in dif if d["parametro"] != "revisao"}
    conferir("comparar acha fader do canal 1 e teto do master",
             chaves == {("canal:1", "fader_db"), ("master", "teto_db")}, dif)
    mxp.aplicar_estado(pr.restaurar("Culto de Domingo", 1))
    conferir("restaurar v1 volta o fader e o teto",
             mxp.estado()["canais"][0]["fader_db"] == 0.0 and mxp.estado()["master"]["teto_db"] == -1.0)
    for ruim in ("../fora", "a/b", "..", ".oculto", "c:\\x", "", "x" * 80, "nome\x00", "..\\..\\win"):
        try:
            pr.salvar(ruim, mxp.estado())
            conferir("nome malicioso {!r} recusado".format(ruim), False)
        except dsp.ErroParametro:
            conferir("nome malicioso {!r} recusado".format(ruim), True)
    conferir("nada escrito fora da pasta", sorted(os.listdir(pasta)) == ["culto-de-domingo.json"], os.listdir(pasta))
    try:
        pr.salvar("Cena X32", {"canais": [], "x32": {"cena": 3}})
        conferir("preset com cena X32 recusado", False)
    except dsp.ErroParametro:
        conferir("preset com cena X32 recusado", True)
finally:
    shutil.rmtree(pasta, ignore_errors=True)

print("\nFALHAS: {}".format(len(FALHAS)))
for f in FALHAS:
    print("  - " + f)
sys.exit(1 if FALHAS else 0)
