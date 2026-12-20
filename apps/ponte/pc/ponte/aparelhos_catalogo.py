"""Catalogo embutido (protegido) de modelos de aparelhos do cadastro.

So dados. Vem do catalogo e mapa DMX v3 de 16/12/2026 (luzes) e da ficha
`cameras-ponte.md` de 19/12/2026 (a PTZ do teto). O `rotulo` de um canal copia
o texto exato de `mapa_luz.ROTULOS`; o teste de ouro compara os dois.

Formato de um canal:
  {"funcao", "rotulo"?, "sempre_zero"?, "proibido"?: [[a, b]], "aberto"?, "nota"?}
Formato de um modelo:
  {"id", "nome", "categoria": "luz"|"camera", "confianca", "fonte", "protegido",
   "motor"?, "modos"?: {nome: [canal]}, "recursos"?, "controles"?, "protocolo"?, "ligacao"?}
"""

FUNCOES_LUZ = (
    "forca", "vermelho", "verde", "azul", "branco", "ambar",
    "pan", "pan_fino", "tilt", "tilt_fino", "vel_pan_tilt",
    "obturador", "estrobo", "cor_pronta", "vel_cor", "gobo", "prisma", "prisma_giro", "frost",
    "foco", "vel_foco", "vel_gobo", "macro", "programa", "vel_programa", "modo", "reset", "lampada",
    "sem_uso", "a_medir",
)

FUNCOES_CAMERA = (
    "pan", "pan_fino", "tilt", "tilt_fino", "zoom", "foco", "iris", "velocidade",
    "chamar_preset", "gravar_preset", "reset", "sem_uso",
)

# Funcoes que saem sempre 0: a tela nao deixa destravar.
SEMPRE_ZERO_POR_NATUREZA = frozenset(
    {"reset", "lampada", "macro", "programa", "vel_programa", "modo", "sem_uso", "gravar_preset"})


def _c(funcao, rotulo=None, **extra):
    canal = {"funcao": funcao}
    if rotulo is not None:
        canal["rotulo"] = rotulo
    canal.update(extra)
    return canal


# -- PLS Super ProPar (cortina), 9CH ---------------------------------------------------
_PROPAR = [
    _c("forca", "força"), _c("estrobo", "estrobo"),
    _c("programa", "programa (travado)"), _c("vel_programa", "velocidade do programa (travado)"),
    _c("vermelho", "vermelho"), _c("verde", "verde"), _c("azul", "azul"), _c("branco", "branco"),
    _c("ambar", "âmbar"),
]

# -- ShowTech ST-710 (cabeca movel do teto) ----------------------------------------------
# Obturador: 0-7 apaga, 8-134 dimmer, 135-239 ESTROBO, 240-255 aceso.
_ST710_14 = [
    _c("pan", "pan"), _c("pan_fino", "pan fino"), _c("tilt", "tilt"), _c("tilt_fino", "tilt fino"),
    _c("vel_pan_tilt", "velocidade do pan/tilt"),
    _c("obturador", "obturador", aberto=255, proibido=[[135, 239]], nota="135–239 = estrobo"),
    _c("vermelho", "vermelho"), _c("verde", "verde"), _c("azul", "azul"), _c("branco", "branco"),
    _c("cor_pronta", "cor pronta (travado)", sempre_zero=True),
    _c("vel_cor", "velocidade da cor (travado)", sempre_zero=True),
    _c("modo", "modo (travado)"), _c("reset", "reset (travado)"),
]
_ST710_9 = [
    _c("pan"), _c("tilt"),
    _c("obturador", proibido=[[140, 250]], nota="140–250 = estrobo (modo antigo)"),
    _c("vermelho"), _c("verde"), _c("azul"), _c("branco"), _c("sem_uso"), _c("reset"),
]

# -- SOG-1465 (fixas do teto), 9CH conferido na igreja em 17/12/2026 -----------------------
_SOG1465 = [
    _c("vermelho", "vermelho"), _c("verde", "verde"), _c("azul", "azul"), _c("branco", "branco"),
    _c("ambar", "âmbar"),
] + [_c("sem_uso", "sem uso (travado)") for _ in range(4)]

# -- SOG-H200RGB (frente), 16CH: so as 4 cores sao conhecidas ------------------------------
_SOGH200 = [
    _c("vermelho", "vermelho (a confirmar)"), _c("verde", "verde (a confirmar)"),
    _c("azul", "azul (a confirmar)"), _c("branco", "branco (a confirmar)"),
] + [_c("a_medir") for _ in range(12)]

# -- HB 230 7R (beam), catalogo v3 p. 6: 20CH; o 16CH sao os 16 primeiros ----------------------
_HB230_20 = [
    _c("cor_pronta", nota="0-4 branco; 5-149 cores 1-14 e meias posições; 150-255 roda girando"),
    _c("obturador", aberto=105, proibido=[[4, 103], [108, 207], [213, 251]],
       nota="0-3 escuro; 104-107 aberto (usar 105); 208-212 e 252-255 aberto; o resto é estrobo"),
    _c("forca", nota="dimmer"),
    _c("gobo", nota="0-4 aberto; 5-89 gobos 1-17; 90-129 gira; 130-134 aberto; 135-170 gira ao contrário; 171-255 tremendo"),
    _c("prisma", nota="0-127 sem; 128-255 com"),
    _c("prisma_giro", nota="0-127 ângulo; 128-190 gira; 191-192 para; 193-255 ao contrário"),
    _c("sem_uso", nota="sem função: manter 0"),
    _c("frost", nota="0-127 sem; 128-255 com"),
    _c("forca", nota="dimmer (2º)"),
    _c("pan", nota="0-255 = 0-540°"), _c("pan_fino"),
    _c("tilt", nota="0-255 = 0-270°"), _c("tilt_fino"),
    _c("macro", nota="16-255 programas automáticos: manter 0"),
    _c("reset", nota="128-255 por mais de 3 s reseta: manter 0"),
    _c("lampada", nota="26-100 por 3 s APAGA a lâmpada; ligar só pelo menu: manter 0"),
    _c("vel_pan_tilt", nota="só no 20CH; 0 = rápido, 255 = lento"),
    _c("vel_cor", nota="só no 20CH; 0 = rápido, 255 = lento"),
    _c("vel_foco", nota="só no 20CH; 0 = rápido, 255 = lento"),
    _c("vel_gobo", nota="só no 20CH; 0 = rápido, 255 = lento"),
]

_MANIAS_PTZ = (
    "AbsoluteMove só funciona sem <Speed>: com Speed a câmera trava a resposta. "
    "ContinuousMove ignora o Timeout e só para com Stop. "
    "MoveStatus do GetStatus vem sempre IDLE: não serve para saber se ela anda."
)

MODELOS = {
    "sog-h200rgb": {
        "id": "sog-h200rgb", "nome": "SOG-H200RGB (frente)", "categoria": "luz", "confianca": "a_medir",
        "fonte": "catálogo v3 de 16/12/2026: R G B W a confirmar; +4 a +15 ainda não testados",
        "protegido": True, "modos": {"16CH": _SOGH200},
    },
    "sog-1465": {
        "id": "sog-1465", "nome": "SOG-1465 (fixa)", "categoria": "luz", "confianca": "conferido",
        "fonte": "conferido na igreja em 17/12/2026: R G B W Âmbar no +0 a +4; +5 a +8 sem uso",
        "protegido": True, "modos": {"9CH": _SOG1465},
    },
    "st-710": {
        "id": "st-710", "nome": "ShowTech ST-710 (móvel)", "categoria": "luz", "confianca": "manual",
        "fonte": "catálogo v3 de 16/12/2026 (14CH atual) e mapa antigo (9CH)",
        "protegido": True, "modos": {"14CH": _ST710_14, "9CH": _ST710_9},
    },
    "hb-230-7r": {
        "id": "hb-230-7r", "nome": "HB 230 7R (Beam)", "categoria": "luz", "confianca": "manual",
        "fonte": "catálogo v3 de 16/12/2026, p. 6 (manual do fabricante; obturador, dimmers, pan e tilt testados)",
        "protegido": True, "motor": "beam", "modos": {"20CH": _HB230_20, "16CH": _HB230_20[:16]},
    },
    "pls-propar": {
        "id": "pls-propar", "nome": "PLS Super ProPar (cortina)", "categoria": "luz", "confianca": "conferido",
        "fonte": "catálogo v3 de 16/12/2026, medido na igreja",
        "protegido": True, "modos": {"9CH": _PROPAR},
    },
    "ptz-4k-conference": {
        "id": "ptz-4k-conference", "nome": "4K Conference Camera (PTZ do teto)", "categoria": "camera",
        "confianca": "conferido",
        "fonte": "ficha cameras-ponte.md de 19/12/2026, conferida na rede da igreja (ONVIF sem senha, porta 8000)",
        "protegido": True, "protocolo": "onvif", "ligacao": ["sdi", "rede"],
        "recursos": {"pan": True, "tilt": True, "zoom": True, "foco": True, "presets": 128, "home": True},
        "controles": [
            {"funcao": "pan", "min": -1, "max": 1},
            {"funcao": "tilt", "min": -0.33, "max": 1},
            {"funcao": "zoom", "min": 0, "max": 1},
            {"funcao": "foco", "opcoes": ["AUTO", "MANUAL"]},
            {"funcao": "exposicao", "opcoes": ["AUTO", "MANUAL"]},
            {"funcao": "goto_preset", "min": 1, "max": 128},
        ],
        "nota": _MANIAS_PTZ,
    },
    "camera-generica": {
        "id": "camera-generica", "nome": "Câmera (modelo a preencher)", "categoria": "camera",
        "confianca": "manual", "fonte": "modelo em branco para preencher à mão", "protegido": True,
    },
}
