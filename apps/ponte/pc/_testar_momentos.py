"""Testes dos momentos automaticos (passos novos das cues, desfazer, servidor):

    python _testar_momentos.py
"""

import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)

from ponte import cues, momentos   # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def contexto_falso(vagas=None, falha_midia=None):
    """Contexto com funcoes que so gravam as chamadas."""
    chamadas = {"midia": [], "abrir": [], "play_pause": 0, "tela_preta": 0}
    vagas = vagas or {}

    def projetar_midia(tipo, ref, loop, contagem):
        if falha_midia:
            raise Exception(falha_midia)
        chamadas["midia"].append((tipo, ref, loop, contagem))
        return "{} projetado".format(tipo)

    def abrir_no_pc(endereco, tocar):
        chamadas["abrir"].append((endereco, tocar))
        return True, "aberto"

    def tecla_play_pause():
        chamadas["play_pause"] += 1

    def tela_preta():
        chamadas["tela_preta"] += 1

    ctx = {
        "vaga": lambda nome: vagas.get(nome),
        "projetar_midia": projetar_midia,
        "abrir_no_pc": abrir_no_pc,
        "tecla_play_pause": tecla_play_pause,
        "tela_preta": tela_preta,
    }
    return ctx, chamadas


def rodar(passos, ctx):
    return cues.executar({"passos": passos}, ctx)


print("\n== passos novos")

ctx, ch = contexto_falso()
r = rodar([{"midia": "video_pre_culto"}], ctx)
conferir("midia com vaga vazia fica pulado", r[0]["estado"] == "pulado" and r[0]["detalhe"] == "nada escolhido no Plano do dia", r[0])
conferir("rotulo da midia", r[0]["sistema"] == "Telão (mídia)", r[0]["sistema"])

ctx, ch = contexto_falso({"video_pre_culto": "video:Fundos/azul.mp4"})
r = rodar([{"midia": {"vaga": "video_pre_culto", "loop": True, "contagem": "culto"}}], ctx)
conferir("midia projeta tipo/ref/loop/contagem", ch["midia"] == [("video", "Fundos/azul.mp4", True, True)] and r[0]["estado"] == "ok", (ch["midia"], r[0]))

r = rodar([{"midia": "video_pre_culto"}], ctx)
conferir("loop e contagem padrao falsos", ch["midia"][-1] == ("video", "Fundos/azul.mp4", False, False), ch["midia"][-1])

ctx, ch = contexto_falso({"v": "imagem:Fundos/x.png", "ruim": "Fundos/x.png"})
rodar([{"midia": "v"}], ctx)
conferir("midia reconhece prefixo imagem", ch["midia"] == [("imagem", "Fundos/x.png", False, False)], ch["midia"])
r = rodar([{"midia": "ruim"}], ctx)
conferir("ref sem prefixo reconhecido da erro", r[0]["estado"] == "erro" and "formato" in r[0]["detalhe"], r[0])

ctx, ch = contexto_falso({"video_pre_culto": "video:a.mp4"}, falha_midia="arquivo não está na pasta do Holyrics")
r = rodar([{"midia": "video_pre_culto"}, {"abrir_painel": "plano"}], ctx)
conferir("falha da midia vira erro com o texto", r[0]["estado"] == "erro" and "arquivo não está na pasta do Holyrics" in r[0]["detalhe"], r[0])
conferir("passo seguinte ainda roda", r[1]["estado"] == "ok" and r[1].get("painel") == "plano", r[1])

r = rodar([{"abrir_painel": "foguete"}], ctx)
conferir("abrir_painel invalido da erro", r[0]["estado"] == "erro", r[0])
r = rodar([{"abrir_painel": "movimento"}], ctx)
conferir("abrir_painel movimento ok", r[0]["estado"] == "ok" and r[0]["painel"] == "movimento" and r[0]["sistema"] == "Painel", r[0])

ctx, ch = contexto_falso({"playlist_pos_culto": "spotify:playlist:abc"})
r = rodar([{"musica": {"vaga": "playlist_pos_culto", "acao": "tocar"}}], ctx)
conferir("musica tocar abre com tocar=True", ch["abrir"] == [("spotify:playlist:abc", True)] and r[0]["estado"] == "ok", (ch["abrir"], r[0]))
conferir("rotulo da musica", r[0]["sistema"] == "Música ambiente", r[0]["sistema"])
r = rodar([{"musica": {"vaga": "playlist_pos_culto", "acao": "pausar"}}], ctx)
conferir("musica pausar aperta play/pause uma vez", ch["play_pause"] == 1 and r[0]["estado"] == "ok", (ch["play_pause"], r[0]))
ctx2, ch2 = contexto_falso()
r = rodar([{"musica": {"vaga": "playlist_pos_culto", "acao": "tocar"}}], ctx2)
conferir("musica tocar com vaga vazia fica pulado", r[0]["estado"] == "pulado" and not ch2["abrir"], r[0])

ctx, ch = contexto_falso()
r = rodar([{"midia": {"vaga": "imagem_pos_culto", "senao": "tela_preta"}}], ctx)
conferir("midia vazia com senao tela_preta", ch["tela_preta"] == 1 and r[0]["estado"] == "ok" and r[0]["detalhe"] == "sem imagem: tela preta", (ch["tela_preta"], r[0]))

r = rodar([{"midia": "x"}, {"musica": {"vaga": "x", "acao": "tocar"}}], {})
conferir("sem vaga no contexto fica pulado", [p["estado"] for p in r] == ["pulado", "pulado"], r)

print("== criticos e desfazer")
obs = lambda t, **d: {"obs": {"requestType": t, "requestData": d}}
cena = obs("SetCurrentProgramScene", sceneName="x")
holy = {"holyrics": {"action": "SetF10", "payload": {"enable": True}}}
normais, criticos = momentos.separar([cena, obs("StartStream"), obs("StartRecord"), holy])
conferir("separar 2 normais e 2 criticos na ordem", normais == [cena, holy] and criticos == [obs("StartStream"), obs("StartRecord")], (normais, criticos))
conferir("pergunta de comecar", momentos.pergunta(criticos) == "Começar transmissão e gravação?", momentos.pergunta(criticos))
conferir("pergunta de parar", momentos.pergunta([obs("StopStream"), obs("StopRecord")]) == "Parar transmissão e gravação?")
conferir("pergunta da luz", momentos.pergunta([{"luzes": "apagar"}]) == "Apagar a luz?")
conferir("pergunta mista", momentos.pergunta([obs("StartStream"), {"luzes": "apagar"}, obs("StopRecord")]) == "Confirmar: Começar transmissão, Apagar a luz, Parar gravação", momentos.pergunta([obs("StartStream"), {"luzes": "apagar"}, obs("StopRecord")]))
conferir("fontes_tocadas", momentos.fontes_tocadas([{"obs_fonte": {"cena": "A", "fonte": "B", "visivel": True}}, cena]) == [("A", "B")])


def leitor(**sobre):
    def levanta():
        raise RuntimeError("sem OBS")
    base = {"obs_programa": lambda: "2. Louvor", "obs_previa": lambda: "3. Pregação",
            "obs_fonte": lambda c, f: True, "telao": lambda: {"preto": False, "apresentacao": False},
            "luz": lambda: "culto", "momento": lambda: "louvor"}
    for k, v in sobre.items():
        base[k] = levanta if v == "erro" else v
    return base


fonte_passo = {"obs_fonte": {"cena": "2. Louvor", "fonte": "Letras - Holyrics", "visivel": False}}
f = momentos.foto(leitor(obs_previa="erro"), [fonte_passo])
passos, avisos = momentos.passos_de_desfazer(f)
conferir("leitura que levanta vira None", f["obs_previa"] is None, f)
conferir("previa None gera aviso", "não voltou: a prévia do OBS" in avisos, avisos)
f2 = momentos.foto(leitor(obs_fonte="erro"), [fonte_passo])
_, av2 = momentos.passos_de_desfazer(f2)
conferir("fonte None gera aviso com o nome", "não voltou: a fonte Letras - Holyrics em 2. Louvor" in av2, av2)
f3 = momentos.foto(leitor(obs_programa="erro", telao="erro", luz="erro"), [])
_, av3 = momentos.passos_de_desfazer(f3)
conferir("programa, telao e luz None geram aviso", all(a in av3 for a in ("não voltou: a cena no ar do OBS", "não voltou: o telão", "não voltou: a luz")), av3)
conferir("sem previa nao restaura previa", not any(_p.get("obs", {}).get("requestType") == "SetCurrentPreviewScene" for _p in passos), passos)

f = {"obs_programa": "2. Louvor", "obs_previa": "3. Pregação", "fontes": {("2. Louvor", "Letras - Holyrics"): True},
     "telao": {"preto": False, "apresentacao": False}, "luz": "culto", "momento": "louvor"}
passos, avisos = momentos.passos_de_desfazer(f)
esperado = [obs("SetCurrentPreviewScene", sceneName="3. Pregação"), obs("SetCurrentProgramScene", sceneName="2. Louvor"),
            {"obs_fonte": {"cena": "2. Louvor", "fonte": "Letras - Holyrics", "visivel": True}},
            {"holyrics": {"action": "SetF10", "payload": {"enable": False}}},
            {"holyrics": {"action": "CloseCurrentPresentation"}}, {"luzes": "culto"}]
conferir("desfazer na ordem certa", passos == esperado, passos)
conferir("desfazer sem passo critico", not any(momentos.critico(_p) for _p in passos) and avisos == [])
f["telao"] = {"preto": True, "apresentacao": True}
passos, avisos = momentos.passos_de_desfazer(f)
conferir("telao com apresentacao avisa", avisos == ["não voltou: o que estava no telão"] and {"holyrics": {"action": "CloseCurrentPresentation"}} not in passos, (avisos, passos))
conferir("preto restaura SetF10 True", {"holyrics": {"action": "SetF10", "payload": {"enable": True}}} in passos)

print()
if FALHAS:
    print("{} FALHA(S): {}".format(len(FALHAS), "; ".join(FALHAS)))
    sys.exit(1)
print("tudo certo")
