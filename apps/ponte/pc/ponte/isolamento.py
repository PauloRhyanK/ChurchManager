"""Simulacao e modo treinamento: NADA de verdade sai daqui.

Com PONTE_SIMULAR=1 o app.py ja troca OBS, Holyrics, YouTube e TV por
equipamentos de mentira. O que faltava (contexto §4.10): a luz e a web
continuavam reais — com o config.yaml da igreja, um ensaio mexia nos
refletores e espelhava na VPS. Esta funcao devolve uma COPIA do config com
tudo que alcanca o mundo fisico ou a internet desligado ou neutralizado.

Regra: na duvida, desliga. Treino que nao comanda nada e chato; treino que
acende o palco no meio da semana (ou durante um culto) e perigoso.
"""

import copy

# O que a simulacao desliga, e por que (aparece no console e no retrato).
NEUTRALIZADO = (
    ("luzes", "a luz fica só na memória: nenhum quadro vai para Art-Net ou para o PC do som"),
    ("seguidor", "este PC não leva luz a refletor nenhum"),
    ("web", "nada é espelhado na versão web nem enviado ao cofre"),
    ("youtube", "o YouTube é de mentira"),
    ("vs", "nenhum pedido ao Reaper"),
    ("telas", "as telas do PC não são mexidas"),
    ("spotify", "nenhuma música toca"),
    ("som", "o estúdio de som roda só em simulação: captura sintética, X32 simulada, nada sai para a rede"),
)


def isolar(config):
    """Copia do config sem nada que alcance equipamento real ou a internet
    (exceto LER o ChurchManager, que e so leitura)."""
    novo = copy.deepcopy(config or {})
    luzes = dict(novo.get("luzes") or {})
    luzes["driver"] = "agente"          # guarda o quadro; ninguem busca (ver luz_quadro)
    luzes.pop("host", None)
    novo["luzes"] = luzes
    for secao in ("seguidor", "web", "vs", "telas", "spotify"):
        bloco = dict(novo.get(secao) or {})
        bloco["ativo"] = False
        if secao == "web":
            bloco["cofre"] = False
            bloco.pop("chave", None)
        novo[secao] = bloco
    yt = dict(novo.get("youtube") or {})
    yt["ativo"] = False
    novo["youtube"] = yt
    vigia = dict(novo.get("vigia_tv") or {})
    vigia["abrir_sozinho"] = False
    novo["vigia_tv"] = vigia
    if isinstance(novo.get("som"), dict):
        som = dict(novo["som"])
        som["modo"] = "simulacao"
        som["forcar_simulacao"] = True
        som.pop("dono", None)
        som["srt"] = dict(som.get("srt") or {}, destino=None)
        novo["som"] = som
    novo["_isolado"] = True
    return novo


def resumo():
    return [texto for _, texto in NEUTRALIZADO]
