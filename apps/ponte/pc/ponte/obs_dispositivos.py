"""Reativar os dispositivos do OBS (06/12/2026).

Na igreja, a captura de video e o audio do OBS "travam" de vez em quando: a
fonte fica preta ou muda, e o remedio e abrir as propriedades, escolher outro
dispositivo (ou nenhum) e escolher de novo o certo. Aqui a Ponte faz o mesmo
pelo obs-websocket: para cada fonte de dispositivo, apaga o dispositivo
escolhido e poe de volta o mesmo. Nada mais muda (cena, filtros, volume).

Enquanto a fonte reinicia, ela pisca (uns 1 a 3 segundos de imagem preta ou
silencio). Por isso a tela pede confirmacao com a transmissao no ar.
"""

import time

# Tipo de fonte do OBS -> a configuracao que guarda o dispositivo escolhido.
CAMPOS = {
    "dshow_input": "video_device_id",            # Dispositivo de captura de video (Windows)
    "decklink-input": "device_hash",             # Blackmagic DeckLink / UltraStudio
    "wasapi_input_capture": "device_id",         # Captura de entrada de audio (Windows)
    "wasapi_output_capture": "device_id",        # Captura de saida de audio (Windows)
    "ndi_source": "ndi_source_name",             # NDI (o som do Reaper, por exemplo)
    "av_capture_input": "device",                # Mac
    "av_capture_input_v2": "device",             # Mac
    "coreaudio_input_capture": "device_id",      # Mac
    "v4l2_input": "device_id",                   # Linux
}

NOMES_DO_TIPO = {
    "dshow_input": "vídeo", "decklink-input": "Blackmagic", "wasapi_input_capture": "áudio",
    "wasapi_output_capture": "áudio do PC", "ndi_source": "NDI",
}


def dispositivos(cliente):
    """[{nome, tipo, campo}] das fontes de dispositivo do OBS."""
    entradas = (cliente.pedir("GetInputList") or {}).get("inputs") or []
    saida = []
    for e in entradas:
        tipo = e.get("inputKind") or e.get("unversionedInputKind") or ""
        base = e.get("unversionedInputKind") or tipo
        campo = CAMPOS.get(base) or CAMPOS.get(tipo)
        if campo and e.get("inputName"):
            saida.append({"nome": e["inputName"], "tipo": base, "campo": campo})
    return saida


def reativar(cliente, so=None, dormir=time.sleep, pausa=0.6):
    """Desmarca e marca de novo o dispositivo de cada fonte. `so`: nome de uma
    fonte (None = todas). Devolve [{nome, ok, texto}]."""
    resultado = []
    for d in dispositivos(cliente):
        if so and d["nome"] != so:
            continue
        try:
            conf = (cliente.pedir("GetInputSettings", {"inputName": d["nome"]}) or {}).get("inputSettings") or {}
            valor = conf.get(d["campo"])
            if valor in (None, ""):
                continue        # fonte sem dispositivo escolhido: nao ha o que reativar
            cliente.pedir("SetInputSettings", {"inputName": d["nome"], "inputSettings": {d["campo"]: ""}})
            dormir(pausa)
            cliente.pedir("SetInputSettings", {"inputName": d["nome"], "inputSettings": {d["campo"]: valor}})
            # A captura de video do Windows tambem tem o botao Desativar/Ativar.
            # Depois de escolher de novo ela ja sobe ativa; nada a fazer.
            resultado.append({"nome": d["nome"], "ok": True, "texto": "reativado"})
        except Exception as erro:
            resultado.append({"nome": d["nome"], "ok": False, "texto": str(erro)[:120]})
    return resultado
