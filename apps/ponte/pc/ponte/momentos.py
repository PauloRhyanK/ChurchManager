"""Logica pura dos momentos automaticos: separa os passos criticos, tira a
foto do estado antes de aplicar e monta os passos para desfazer. Sem servidor."""

from . import operador

JANELA_DESFAZER_S = 8

_ROTULOS = {
    "StartStream": "Começar transmissão",
    "StopStream": "Parar transmissão",
    "StartRecord": "Começar gravação",
    "StopRecord": "Parar gravação",
}


def _tipo_obs(passo):
    if isinstance(passo, dict) and "obs" in passo:
        return (passo["obs"] or {}).get("requestType")
    return None


def critico(passo):
    return operador.passo_critico(passo) or _tipo_obs(passo) == "StartRecord"


def separar(passos):
    """(normais, criticos), cada lista na ordem original."""
    normais, criticos = [], []
    for p in passos:
        (criticos if critico(p) else normais).append(p)
    return normais, criticos


def segurar_do_primeiro_critico(passos):
    """(antes, segurados): para cue com `confirmar: true`, tudo a partir do
    primeiro passo critico espera o Sim e roda depois na ordem de quem escreveu."""
    for i, p in enumerate(passos):
        if critico(p):
            return list(passos[:i]), list(passos[i:])
    return list(passos), []


def _rotulo(passo):
    if isinstance(passo, dict) and "luzes" in passo:
        return "Apagar a luz"
    return _ROTULOS.get(_tipo_obs(passo), "Confirmar")


def pergunta(criticos):
    criticos = [p for p in criticos if critico(p)]
    tipos = [_tipo_obs(p) for p in criticos]
    if tipos and all(t in ("StartStream", "StartRecord") for t in tipos):
        return "Começar transmissão e gravação?"
    if tipos and all(t in ("StopStream", "StopRecord") for t in tipos):
        return "Parar transmissão e gravação?"
    if criticos and all(isinstance(p, dict) and "luzes" in p for p in criticos):
        return "Apagar a luz?"
    return "Confirmar: " + ", ".join(_rotulo(p) for p in criticos)


def fontes_tocadas(passos):
    """Pares (cena, fonte) dos passos obs_fonte, sem repetir, na ordem."""
    pares = []
    for p in passos:
        if isinstance(p, dict) and isinstance(p.get("obs_fonte"), dict):
            par = (p["obs_fonte"].get("cena"), p["obs_fonte"].get("fonte"))
            if par not in pares:
                pares.append(par)
    return pares


def _ler(funcao, *args):
    try:
        return funcao(*args)
    except Exception:
        return None


def foto(ler, passos):
    """Estado de antes do momento. Leitura que falha vira None: aquilo nao e restaurado."""
    return {
        "obs_programa": _ler(ler["obs_programa"]),
        "obs_previa": _ler(ler["obs_previa"]),
        "fontes": {par: _ler(ler["obs_fonte"], *par) for par in fontes_tocadas(passos)},
        "telao": _ler(ler["telao"]),
        "luz": _ler(ler["luz"]),
        "momento": _ler(ler["momento"]),
    }


def _mexeu(passos, *tipos):
    return passos is None or any(isinstance(p, dict) and any(t in p for t in tipos) for p in passos)


def passos_de_desfazer(f, passos_do_momento=None):
    """(passos no formato das cues, avisos). Nao desfaz transmissao, gravacao nem musica.
    Com `passos_do_momento`, so volta o que o momento mexeu: OBS (obs, obs_fonte),
    telao (holyrics, midia) e luz (luzes). Sem eles, volta tudo da foto."""
    passos, avisos = [], []
    if _mexeu(passos_do_momento, "obs", "obs_fonte"):
        # O programa antes da previa: trocar o programa pode mexer na previa
        # (OBS com "trocar cenas" ligado, e o OBS simulado); a previa por ultimo fica.
        if f.get("obs_programa"):
            passos.append({"obs": {"requestType": "SetCurrentProgramScene",
                                   "requestData": {"sceneName": f["obs_programa"]}}})
        else:
            avisos.append("não voltou: a cena no ar do OBS")
        if f.get("obs_previa"):
            passos.append({"obs": {"requestType": "SetCurrentPreviewScene",
                                   "requestData": {"sceneName": f["obs_previa"]}}})
        else:
            avisos.append("não voltou: a prévia do OBS")
    for (cena, fonte), visivel in (f.get("fontes") or {}).items():
        if visivel is None:
            avisos.append("não voltou: a fonte {} em {}".format(fonte, cena))
        else:
            passos.append({"obs_fonte": {"cena": cena, "fonte": fonte, "visivel": bool(visivel)}})
    if _mexeu(passos_do_momento, "holyrics", "midia"):
        telao = f.get("telao")
        if isinstance(telao, dict):
            passos.append({"holyrics": {"action": "SetF10", "payload": {"enable": bool(telao.get("preto"))}}})
            if telao.get("apresentacao"):
                avisos.append("não voltou: o que estava no telão")
            else:
                passos.append({"holyrics": {"action": "CloseCurrentPresentation"}})
        else:
            avisos.append("não voltou: o telão")
    if _mexeu(passos_do_momento, "luzes"):
        if f.get("luz"):
            passos.append({"luzes": f["luz"]})
        else:
            avisos.append("não voltou: a luz")
    return passos, avisos
