"""Estudio de som: linha do tempo RT01, calibracao, automacoes, luz musical,
assistente e contexto. Sem equipamento.   python _testar_som_nucleo.py"""
import io
import json
import os
import sqlite3
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import movimento  # noqa: E402
from ponte.som import assistente, automacao, calibracao, contexto, eventos, luz_musical, tempo  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def esperar_erro(nome, funcao, tipo=Exception):
    try:
        funcao()
        conferir(nome, False, "não levantou")
    except tipo as erro:
        conferir(nome, True, str(erro)[:70])


PASTA = tempfile.mkdtemp(prefix="som-nucleo-")


class RelogioFalso:
    def __init__(self):
        self.t = 1_800_000_000.0
        self.m = 1_000_000_000

    def agora(self):
        return self.t

    def mono(self):
        return self.m

    def andar(self, s):
        self.t += s
        self.m += int(s * 1e9)


# ---------------------------------------------------------------------------
print("\n1. Linha do tempo (RT01)")
rf = RelogioFalso()
rel = tempo.Relogio(agora=rf.agora, mono_ns=rf.mono)
reg = eventos.Registro(os.path.join(PASTA, "a.db"), "pc-som-teste", rel, contexto=lambda: {"musica": "M1"}, max_fila=50)
sessao = reg.iniciar_sessao("ensaio", "Ensaio de teste")
e1 = reg.emitir("x32.parameter.changed", resource="x32/ch/01/mix/fader", old=0.4, new=0.5, unit="osc_normalized",
                origin="externa_origem_indeterminada", quality="observed")
conferir("envelope tem os campos do contrato", all(k in e1 for k in eventos.CAMPOS_ENVELOPE))
conferir("autor externo não inventado", e1["actor_id"] is None and e1["origin"] == "externa_origem_indeterminada")
conferir("contexto entra no envelope", e1["context"] == {"musica": "M1"})
conferir("sessão no envelope", e1["session_id"] == sessao["session_id"])
esperar_erro("família desconhecida recusada", lambda: reg.emitir("bobagem.x"), eventos.ErroEvento)
esperar_erro("origem inválida recusada", lambda: reg.emitir("x32.a", origin="o técnico João"), eventos.ErroEvento)
esperar_erro("campo desconhecido recusado", lambda: reg.emitir("x32.a", autor="x"), eventos.ErroEvento)
for i in range(120):            # fila de 50: perde e registra lacuna
    reg.emitir("audio.onset", resource="digital/canal/1", quality="measured")
reg.descarregar()
gaps = reg.lacunas()
conferir("fila cheia vira telemetry.gap com contagem", gaps and gaps[-1]["payload"]["eventos_perdidos"] > 0, gaps[-1]["payload"] if gaps else None)
seqs = [e["seq"] for e in reg.consultar(limite=500)]
conferir("seq estável e crescente por produtor", seqs == sorted(seqs) and len(set(seqs)) == len(seqs))
rf.andar(0.5)
rf.t += 30          # relógio do Windows pulou 30 s
reg.emitir("sistema.teste", origin="sistema")
reg.descarregar()
conferir("salto de relógio detectado", any(e["type"] == "sistema.clock.jump" for e in reg.consultar()))
reg.emitir("audio.metrics.window", resource="digital/canal/1", quality="measured", payload={"rms_db": -20})
reg.descarregar()
conferir("janela de medição vai para tabela própria", len(reg.consultar(medicoes=True)) == 1 and
         not any(e["type"] == "audio.metrics.window" for e in reg.consultar()))
txt, n = reg.exportar_texto("ndjson", sessao=sessao["session_id"])
linhas = [json.loads(l) for l in txt.strip().splitlines()]
conferir("export NDJSON preserva ordem por produtor", [l["seq"] for l in linhas] == sorted(l["seq"] for l in linhas) and n == len(linhas))
csv_txt, n_csv = reg.exportar_texto("csv")
conferir("export CSV com cabeçalho e horário local", csv_txt.startswith("observed_at,observado_local") and n_csv > 0)
# idempotencia na ingestao
outro = [dict(e1, event_id="remoto-1", producer_id="pc-holyrics", seq=7)]
reg.ingerir(outro)
reg.ingerir(outro)
conferir("ingestão idempotente", len(reg.consultar(produtor="pc-holyrics")) == 1)
pend = reg.pendentes(10)
reg.confirmar_envio([p["event_id"] for p in pend])
conferir("outbox só com eventos locais e confirmável", pend and all(p["producer_id"] == "pc-som-teste" for p in pend))
snap = reg.salvar_snapshot("x32-local", {"ch/01/mix/fader": 0.5}, revision=3, motivo="baseline")
conferir("snapshot guardado e lido", reg.snapshot(snap["snapshot_id"])["estado"] == {"ch/01/mix/fader": 0.5})
copia = reg.backup(os.path.join(PASTA, "backup.db"))
n_backup = sqlite3.connect(copia).execute("SELECT COUNT(*) FROM eventos").fetchone()[0]
conferir("backup consistente restaurável", n_backup == reg.estatisticas()["eventos"])
# retencao: evento velho some, sessao preservada fica
rf2 = RelogioFalso()
reg2 = eventos.Registro(os.path.join(PASTA, "r.db"), "p", tempo.Relogio(agora=rf2.agora, mono_ns=rf2.mono))
s_pres = reg2.iniciar_sessao("culto", "preservar")
reg2.emitir("x32.a", origin="sistema")
reg2.preservar_sessao(s_pres["session_id"])
reg2.encerrar_sessao()
reg2.emitir("x32.b", origin="sistema")
reg2.descarregar()
rf2.andar(100 * 86400)
r = reg2.aplicar_retencao(90, 30)
restam = [e["type"] for e in reg2.consultar()]
conferir("retenção apaga o velho e preserva sessão marcada", "x32.b" not in restam and "x32.a" in restam, r)
esperar_erro("exclusão sem motivo recusada", lambda: reg2.apagar_sessao(s_pres["session_id"], "x", ""), eventos.ErroEvento)
esperar_erro("exclusão de sessão preservada recusada", lambda: reg2.apagar_sessao(s_pres["session_id"], "adm", "pedido"), eventos.ErroEvento)
# disco com erro: perde, conta e registra lacuna quando voltar
class DbQuebrado:
    def __init__(self, real):
        self.real, self.quebrar = real, True

    def __getattr__(self, n):
        return getattr(self.real, n)

    def executemany(self, *a):
        if self.quebrar:
            raise sqlite3.OperationalError("database or disk is full")
        return self.real.executemany(*a)

reg3 = eventos.Registro(os.path.join(PASTA, "d.db"), "p", tempo.Relogio())
reg3._db = DbQuebrado(reg3._db)
reg3.emitir("audio.x", origin="sistema")
reg3.descarregar()
conferir("disco cheio não levanta e conta erro", reg3.estatisticas()["erros_disco"] == 1)
reg3._db.quebrar = False
reg3.emitir("audio.y", origin="sistema")
reg3.descarregar()
g3 = reg3.lacunas()
conferir("volta do disco registra lacuna de falha_de_disco", g3 and g3[-1]["payload"]["motivo"] == "falha_de_disco", g3[-1]["payload"] if g3 else None)

# ---------------------------------------------------------------------------
print("\n2. Calibração")
cal = calibracao.Calibracao(os.path.join(PASTA, "cal.json"), registro=reg)
m = cal.mapa()
conferir("32 canais, click/MD/livre/main fora do master", len(m) == 32 and not m[25]["no_master"] and not m[26]["no_master"]
         and not m[30]["no_master"] and m[0]["no_master"])
conferir("31/32 nascem a confirmar", m[30]["calibracao"]["estado"] == "a_confirmar")
conferir("controle físico bloqueado por padrão", all(c["permissao"]["fisico"] == "bloqueado" for c in m))
cal.alterar_canal(18, {"nome": "Voz principal", "referencia_db": -16, "estereo_com": 19})
conferir("par estéreo simétrico", cal.canal(19)["estereo_com"] == 18)
esperar_erro("referência fora da faixa recusada", lambda: cal.alterar_canal(1, {"referencia_db": 5}), calibracao.ErroCalibracao)
esperar_erro("categoria inventada recusada", lambda: cal.alterar_canal(1, {"categoria": "solista"}), calibracao.ErroCalibracao)
v = cal.salvar("teste", "técnico")
conferir("salvar cria versão com diferenças", v["versao"] == 2 and len(v["diferencas"]) >= 3, v["versao"])
cal.restaurar(1)
conferir("restaurar vira versão nova igual à antiga", cal.versao() == 3 and cal.canal(18)["nome"] == "Voz 1")
conferir("persistido em disco", calibracao.Calibracao(os.path.join(PASTA, "cal.json")).versao() == 3)

# ---------------------------------------------------------------------------
print("\n3. Automações")
esperar_erro("gatilho em comando recusado (laço)", lambda: automacao.validar_regra(
    {"nome": "x", "gatilho": {"tipos": ["comando.sent"]}, "acoes": [{"tipo": "alerta"}]}), automacao.ErroRegra)
esperar_erro("Aux acima de 0 dB recusado", lambda: automacao.validar_regra(
    {"nome": "x", "gatilho": {"tipos": ["projecao.media.play"]}, "acoes": [{"tipo": "x32_aux_estereo", "canais": ["auxin/01", "auxin/02"], "nivel_db": 3}]}), automacao.ErroRegra)


class ExecutorAux:
    """Imita o executor da X32: snapshot, lease, restauração condicional."""

    def __init__(self):
        self.mesa = {"auxin/01": -30.0, "auxin/02": -30.0}
        self.chamadas = []
        self.revogar = False
        self.humano = False

    def recursos(self, acao):
        return ["x32/" + c for c in acao["canais"]]

    def iniciar(self, acao, ctx):
        snap = {c: self.mesa[c] for c in acao["canais"]}
        for c in acao["canais"]:
            self.mesa[c] = acao["nivel_db"]
        self.chamadas.append("iniciar")
        return True, {"snap": snap, "ponte": {c: acao["nivel_db"] for c in acao["canais"]}}, ["snapshot ok", "fade ok", "confirmado"]

    def revogado(self, estado):
        return self.revogar

    def finalizar(self, acao, estado, motivo, restaurar):
        passos = []
        for c, antes in estado["snap"].items():
            if self.mesa[c] == estado["ponte"][c] and restaurar:
                self.mesa[c] = antes
                passos.append("restaurado " + c)
            else:
                passos.append("restauração pulada " + c)
        self.chamadas.append("finalizar:" + motivo)
        return passos


class Ctx:
    def sessao_ativa(self):
        return True

    def x32_fresca(self):
        return True

    def permitido(self, caminho):
        return True


exe = ExecutorAux()
modo = {"v": "ensaio"}
tempo_motor = {"t": 0.0}
motor = automacao.Motor(reg, {"x32_aux_estereo": exe, "alerta": automacao.ExecutorAlerta(lambda n, t: None)}, Ctx(),
                        caminho=os.path.join(PASTA, "auto.json"), modo=lambda: modo["v"], relogio=lambda: tempo_motor["t"],
                        sincrono=True)
motor.ativar("video-holyrics")


def play(eid="p1", confirmado=True):
    return {"type": "projecao.media.play", "event_id": eid, "payload": {"confirmado": confirmado}}


motor.receber(play("solicitado", confirmado=False))
conferir("play só solicitado não dispara", exe.chamadas == [])
motor.receber(play("p1"))
conferir("play confirmado dispara a regra", exe.chamadas == ["iniciar"] and exe.mesa["auxin/01"] == -10.0)
motor.receber(play("p1"))
conferir("evento duplicado ignorado (idempotência)", exe.chamadas == ["iniciar"])
tempo_motor["t"] = 5
motor.receber(play("p2"))
conferir("vídeo sobreposto renova prazo sem novo snapshot", exe.chamadas == ["iniciar"])
motor.receber({"type": "projecao.media.end", "event_id": "e1", "payload": {}})
conferir("fim restaura o que é da Ponte", exe.mesa == {"auxin/01": -30.0, "auxin/02": -30.0} and exe.chamadas[-1] == "finalizar:fim")
# intervencao humana durante o video
tempo_motor["t"] = 20
motor.receber(play("p3"))
exe.mesa["auxin/02"] = -5.0         # operador mexeu
exe.revogar = True
motor.vigiar_prazos()
conferir("override humano encerra e não sobrescreve o humano", exe.mesa["auxin/02"] == -5.0 and exe.mesa["auxin/01"] == -30.0
         and exe.chamadas[-1] == "finalizar:override")
exe.revogar = False
exe.mesa["auxin/02"] = -30.0
# timeout
tempo_motor["t"] = 40
motor.receber(play("p4"))
tempo_motor["t"] = 40 + 901
motor.vigiar_prazos()
conferir("sem fim do vídeo: timeout restaura", exe.chamadas[-1] == "finalizar:timeout" and exe.mesa["auxin/01"] == -30.0)
# modo
modo["v"] = "simulacao"
tempo_motor["t"] = 2000
n_antes = len(exe.chamadas)
motor.receber(play("p5"))
conferir("regra de ensaio não roda em simulação", len(exe.chamadas) == n_antes)
modo["v"] = "ao_vivo"
motor.receber(play("p6"))
conferir("regra não homologada não roda ao vivo", len(exe.chamadas) == n_antes)
modo["v"] = "ensaio"
# kill switch encerra com restauracao
tempo_motor["t"] = 3000
motor.receber(play("p7"))
motor.suspender("*")
conferir("kill switch encerra e restaura", exe.chamadas[-1] == "finalizar:suspensa" and exe.mesa["auxin/01"] == -30.0 and motor.kill)
motor.receber(play("p8"))
conferir("com kill nada dispara", exe.chamadas[-1] == "finalizar:suspensa")
# simulacao em areia
exe2 = ExecutorAux()
r = motor.simular("video-holyrics", [(0, play("s1")), (2, None), (30, {"type": "projecao.media.end", "payload": {}})],
                  {"x32_aux_estereo": exe2}, Ctx())
conferir("simulação roda na areia e não toca o executor real", r and r[0]["resultado"] == "fim" and exe.mesa["auxin/01"] == -30.0
         and exe2.chamadas == ["iniciar", "finalizar:fim"], r[0]["passos"] if r else None)
esperar_erro("modelo não é sobrescrito", lambda: motor.salvar_regra(dict(automacao.TEMPLATES[0], nome="mudei")), automacao.ErroRegra)
copia = motor.duplicar("video-holyrics")
conferir("duplicar cria regra própria suspensa", copia["estado"] == "suspensa" and not copia["template"])
conferir("todo passo foi para o RT01", len(reg.consultar(familias=["automacao"])) >= 10)

# ---------------------------------------------------------------------------
print("\n4. Luz musical e motor DMX")
t = {"v": 100.0}
lm = luz_musical.MotorLuzMusical(registro=reg, agora=lambda: t["v"])
esperar_erro("estrobo recusado", lambda: lm.configurar({"estrobo": True}), luz_musical.ErroLuzMusical)
esperar_erro("grupo inventado recusado", lambda: lm.configurar({"grupos": ["7+8"]}), luz_musical.ErroLuzMusical)
lm.configurar({"animacao": "pulsacao-bumbo", "grupos": ["1+6", "4+5"], "intensidade": 0.8, "ativo": True})
lm.alimentar(onset_bumbo=True, atividade=True, bpm=120, confianca=0.9, forca=1.0)
f0 = lm.fatores()
t["v"] += 0.4
lm.alimentar(atividade=True)
f1 = lm.fatores()
conferir("pulso sobe na batida e decai", f0["1+6"] > f1["1+6"], (f0, f1))
conferir("nunca abaixo do piso", min(f1.values()) >= luz_musical.PISO)
for _ in range(20):            # 20 onsets em 1 s: no maximo 4 pulsos
    t["v"] += 0.05
    lm.alimentar(onset_bumbo=True, atividade=True, forca=1.0)
conferir("no máximo 4 pulsos por segundo", t["v"] - lm._ultimo_pulso < 0.25 + 1e-9 and lm._ultimo_pulso >= t["v"] - 0.25)
lm.alimentar(momento="Pregação", atividade=True)
conferir("pregação = fallback ambiente", lm.estado()["fallback_motivo"] is None and lm.fatores() and lm.estado()["fallback_motivo"].startswith("pregação"))
lm.alimentar(momento="Louvor", atividade=True)
t["v"] += 10
conferir("sem dados = fallback", lm.fatores() and lm.estado()["fallback_motivo"] in ("sem dados de áudio", "silêncio"))
# overlay no motor de luz real: so atenua
GRUPOS = {"teto": {"bases": [113, 129, 145], "pan": 0, "tilt": 1, "paleta": [3, 4, 5, 6]}}
mov = movimento.Movimento(GRUPOS, {})
quadro = bytearray(512)
quadro[129 + 3 - 1] = 200
quadro[129 + 6 - 1] = 0
mov.definir_musical(lambda: {"bases": {129: 0.5}, "ate": __import__("time").monotonic() + 0.5})
saida = mov.aplicar(bytearray(quadro), 1.0)
conferir("overlay atenua a cor da cena (200 → 100)", saida[129 + 3 - 1] == 100, saida[129 + 3 - 1])
conferir("overlay nunca acende canal apagado", saida[129 + 6 - 1] == 0)
conferir("motor fica ativo com overlay válido", mov.ativo())
mov.definir_musical(lambda: {"bases": {129: 0.5}, "ate": __import__("time").monotonic() - 1})
conferir("overlay vencido é ignorado (volta à cena)", mov.aplicar(bytearray(quadro), 1.0)[129 + 3 - 1] == 200 and not mov.ativo())
mov.definir_musical(lambda: {"bases": {129: 7.0}, "ate": __import__("time").monotonic() + 1})
conferir("fator acima de 1 não passa da cena", mov.aplicar(bytearray(quadro), 1.0)[129 + 3 - 1] == 200)
mov.definir_musical(None)
conferir("desligado = motor exatamente como antes", mov.aplicar(bytearray(quadro), 1.0) == quadro)

# ---------------------------------------------------------------------------
print("\n5. Assistente e aprendizado")
mix = {"canal:17": -6.0, "master": 0.0}
ajustes = []


def ajustar(alvo, parametro, valor, ator, motivo):
    ajustes.append((alvo, valor, ator))
    mix[alvo] = valor


ta = {"v": 1000.0}
autonomia = {"v": False}
ia = assistente.Assistente(reg, ajustar, lambda a, p: mix.get(a), lambda n: ("pregacao", -18.0, "Pastor") if n == 17 else ("instrumento", -20.0, "x"),
                           autonomia_homologada=lambda: autonomia["v"], agora=lambda: ta["v"])
janela = {"canais": {17: {"rms_db": -24.0, "pico_db": -12, "ativo": True, "clip": False}}, "master": {"pico_db": -8}}
novas = []
for _ in range(16):
    ta["v"] += 1
    novas += ia.avaliar(janela, {"momento": "Pregação"})
conferir("voz abaixo da referência por 15 s gera sugestão", len(novas) == 1 and novas[0]["para"] - novas[0]["de"] <= 1.0, novas[0]["proposta"] if novas else None)
s = novas[0]
conferir("sugestão explicável (evidência, confiança, limites, contexto)", s["evidencia"] and s["confianca"] and s["limites"] and s["contexto"]["momento"] == "Pregação")
esperar_erro("observador não aplica", lambda: ia.aprovar(s["id"]), assistente.ErroAssistente)
conferir("observador: nenhuma escrita", ajustes == [])
esperar_erro("autônomo sem homologação recusado", lambda: ia.definir_modo("autonomo"), assistente.ErroAssistente)
ia.definir_modo("copiloto")
esperar_erro("dado velho não aplica", lambda: ia.aprovar(s["id"], stale=True), assistente.ErroAssistente)
ia.aprovar(s["id"], "técnico")
conferir("copiloto aplica após aprovação, no digital", ajustes and ajustes[-1][0] == "canal:17" and mix["canal:17"] == s["para"])
mix["canal:17"] = -1.0           # humano mexeu depois
esperar_erro("desfazer não sobrescreve ajuste humano", lambda: ia.desfazer(s["id"]), assistente.ErroAssistente)
ia.ajuste_humano("canal:17", "fader_db")
conferir("override humano contado e alvo suspenso", ia.metricas["overrides"] == 1)
ia.feedback(s["id"], "bom")
# limites acumulados
ia2 = assistente.Assistente(None, ajustar, lambda a, p: mix.get(a), lambda n: ("voz", -18.0, "v"), agora=lambda: ta["v"])
conferir("passo > 1 dB fora dos limites", ia2._limites_ok("canal:1", 1.5, ta["v"]) is not None)
ia2._aplicacoes = [(ta["v"] - 5, "canal:1", 1.0), (ta["v"] - 4, "canal:1", 1.0), (ta["v"] - 3, "canal:1", 1.0)]
conferir("mais de 3 dB em 30 s bloqueado", ia2._limites_ok("canal:1", 1.0, ta["v"]) is not None)
# autonomo: so com homologacao, suspende com stale
autonomia["v"] = True
ia3 = assistente.Assistente(reg, ajustar, lambda a, p: mix.get(a), lambda n: ("pregacao", -18.0, "Pastor"),
                            autonomia_homologada=lambda: True, agora=lambda: ta["v"])
ia3.definir_modo("autonomo")
mix["canal:17"] = -6.0
n0 = len(ajustes)
for _ in range(16):
    ta["v"] += 1
    ia3.avaliar(janela, {"momento": "Pregação"})
conferir("autônomo aplica dentro dos limites", len(ajustes) == n0 + 1 and abs(mix["canal:17"] + 5.0) < 0.01, mix["canal:17"])
ia3.avaliar(janela, stale=True)
conferir("dado velho suspende a autonomia", ia3.suspensao_global is not None)
# aprendizado
ap = assistente.Aprendizado(os.path.join(PASTA, "aprendizado.json"), registro=reg)
for sess in ("culto-a", "culto-b"):
    for _ in range(2):
        ap.registrar_correcao("canal:18", "fader_db", -6, -4.5, {"parte": "Refrão"}, sess)
cands = ap.candidatos()
conferir("correções recorrentes viram candidato", cands and cands[0]["correcoes"] == 4 and cands[0]["cultos"] == 2, cands[0]["descricao"] if cands else None)
esperar_erro("promover sem avaliação recusado", lambda: ap.promover(cands[0]["id"], "técnico"), assistente.ErroAssistente)
esperar_erro("avaliar sem holdout recusado", lambda: ap.avaliar(cands[0]["id"], {"culto-a": []}), assistente.ErroAssistente)
medidas = {"culto-c": [{"alvo": "canal:18", "trecho": "refrão", "nivel_db": -20.0, "referencia_db": -18.5}] * 5}
ab = ap.avaliar(cands[0]["id"], medidas)
ab2 = ap.avaliar(cands[0]["id"], medidas)
conferir("A/B no holdout é determinístico e mostra melhora", ab == ab2 and ab["melhorou"] and ab["holdout"] == ["culto-c"], ab)
esperar_erro("promover sem revisor recusado", lambda: ap.promover(cands[0]["id"], ""), assistente.ErroAssistente)
p = ap.promover(cands[0]["id"], "Técnico de teste", "Louvor")
conferir("promoção revisada gera versão de perfil", p["versao"] == 1 and p["por"] == "Técnico de teste")

# ---------------------------------------------------------------------------
print("\n6. Contexto do culto e mídia do Holyrics")
estado = {"momento": "Louvor", "holyrics": {"vazio": False, "nome": "Música A", "slide": 1, "total": 9, "texto": "letra"},
          "obs": {"no_ar": "Câmera 1", "transmitindo": False}}
ctx = contexto.Contexto(reg, lambda: dict(estado))
ctx.passo()
v0 = ctx.atual()["context_version"]
estado["holyrics"] = dict(estado["holyrics"], slide=2)
evs = ctx.passo()
conferir("troca de slide vira evento com versão nova", any(e[0] == "projecao.slide.changed" for e in evs) and ctx.atual()["context_version"] == v0 + 1)
reg.descarregar()
ult = reg.consultar(tipos=["projecao.slide.changed"])[-1]
conferir("texto da letra só como hash (sem autorização)", "texto" not in ult["payload"] and ult["payload"]["texto_hash"])
estado["obs"] = {"no_ar": "Câmera 1", "transmitindo": True}
conferir("OBS no ar vira evento", any(e[0] == "obs.stream.started" for e in ctx.passo()))
falhar = {"v": True}


def leitor_ruim():
    if falhar["v"]:
        raise RuntimeError("Holyrics fora")
    return dict(estado)


ctx2 = contexto.Contexto(reg, leitor_ruim)
ctx2.passo()
conferir("leitura falhou = contexto velho, sem inventar", ctx2.atual()["stale"] is True)
falhar["v"] = False
ctx2.passo()
reg.descarregar()
conferir("volta da leitura registra lacuna do contexto", any(g["resource"] == "contexto" for g in reg.lacunas()))
player = contexto.PlayerSimulado()
midia = contexto.MidiaHolyrics(player, reg)
midia.passo()
player.tocar("aviso.mp4", 20000)
conferir("play observado no player", midia.passo() == "projecao.media.play")
player.avancar(19000)
midia.passo()
player.terminar()
conferir("fim observado", midia.passo() == "projecao.media.end")
player.tocar("outro.mp4")
midia.passo()
player.pausar()
conferir("pausa no meio não é fim", midia.passo() == "projecao.media.pause")


class SemPlayer:
    def pedir(self, *a):
        raise RuntimeError("ação desconhecida")


m2 = contexto.MidiaHolyrics(SemPlayer(), reg)
m2.passo()
conferir("Holyrics sem a ação: indisponível e nada emitido", m2.estado == "indisponivel")

reg.parar()
print("\nFALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
