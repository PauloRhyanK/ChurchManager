"""Configuracoes feitas pela Ponte, sem reescrever o config.yaml (spec §5.6).

O config.yaml comentado continua sendo a documentacao da equipe e nao e
tocado. O que se muda pela tela vai para um arquivo de AJUSTES (JSON) que e
aplicado POR CIMA do config ao carregar e na hora de salvar. Cada salvamento
guarda a versao anterior; da para voltar.

So entram chaves de uma lista fechada (CAMPOS), cada uma validada. Segredo
nenhum passa por aqui (token, senha, chave ficam no config.yaml / cofre).
"""

import copy
import datetime
import ipaddress
import json
import os
import re
import threading
import time

TIPOS_DE_MOMENTO = ("preparacao", "louvor", "avisos", "ofertorio", "palavra", "encerramento", "geral")


def _lista_de_redes(valor):
    itens = [str(x).strip() for x in (valor if isinstance(valor, list) else str(valor or "").replace(",", " ").split()) if str(x).strip()]
    for item in itens:
        ipaddress.ip_network(item, strict=False)      # levanta ValueError se nao for IP/rede
    return itens


def _lista_de_ids(valor):
    itens = [str(x).strip() for x in (valor if isinstance(valor, list) else str(valor or "").replace(",", " ").split()) if str(x).strip()]
    if any(not re.fullmatch(r"[\w\-]{1,60}", i) for i in itens):
        raise ValueError("use só letras, números, _ e -")
    return itens


def _inteiro(minimo, maximo):
    def validar(valor):
        n = int(valor)
        if not minimo <= n <= maximo:
            raise ValueError("entre {} e {}".format(minimo, maximo))
        return n
    return validar


def _escolha(*opcoes):
    def validar(valor):
        if str(valor) not in opcoes:
            raise ValueError("use: " + ", ".join(opcoes))
        return str(valor)
    return validar


def _texto(maximo=120, padrao=None):
    def validar(valor):
        texto = str(valor or "").strip()
        if len(texto) > maximo:
            raise ValueError("até {} caracteres".format(maximo))
        if padrao and texto and not re.match(padrao, texto):
            raise ValueError("formato inválido")
        return texto
    return validar


def _booleano(valor):
    if isinstance(valor, bool):
        return valor
    if str(valor).lower() in ("true", "1", "sim"):
        return True
    if str(valor).lower() in ("false", "0", "nao", "não", ""):
        return False
    raise ValueError("sim ou não")


def _mapa_texto(valor):
    if not isinstance(valor, dict):
        raise ValueError("esperava pares nome: texto")
    return {str(k)[:80]: str(v)[:60] for k, v in valor.items() if str(k).strip()}


def _tipos_dos_momentos(valor):
    if not isinstance(valor, dict):
        raise ValueError("esperava momento: tipo")
    saida = {}
    for k, v in valor.items():
        if v in ("", None):
            continue
        if str(v) not in TIPOS_DE_MOMENTO:
            raise ValueError("tipo desconhecido: {}".format(v))
        saida[str(k)[:60]] = str(v)
    return saida


TIPOS_DE_PASSO = ("camera", "luz", "telao", "letras", "agenda", "abrir", "cronometro", "pix", "som", "templo", "ptz",
                  "midia", "movimento")
# "midia" e "movimento" (20/12/2026, culto montado; docs/api/ponte-acoes.md):
#   {"tipo": "midia", "de": "video"|"imagem"|"audio", "ref": "x.mp4" | "link": "https://…",
#    "loop": false, "som": true, "volume": 100}
#   Por momento: uma midia de telao (video ou imagem) e ate tres audios.
#   {"tipo": "movimento", "id": "ab12cd34"}   (id null para o movimento)
_LINK_DE_MIDIA = re.compile(r"^https://[^\s\"'<>]{1,292}$")
_ID_MOVIMENTO = re.compile(r"^[\w\-]{1,60}$")
TIPOS_DE_MIDIA = ("video", "imagem", "audio")
MAX_MIDIA_TELAO = 1
MAX_AUDIOS = 3


def _passo_midia(p):
    """Video ou imagem: do acervo do Holyrics (`ref`, como veio no catalogo) ou
    por `link`, que a Ponte baixa antes do culto. Exatamente um dos dois."""
    de = str(p.get("de") or "")
    if de not in TIPOS_DE_MIDIA:
        raise ValueError("mídia: vídeo, imagem ou áudio")
    ref = p.get("ref")
    link = p.get("link")
    tem_ref, tem_link = ref not in (None, ""), link not in (None, "")
    if tem_ref == tem_link:
        raise ValueError("mídia: escolha um arquivo ou cole um link (um dos dois)")
    limpo = {"tipo": "midia", "de": de}
    if tem_ref:
        ref = str(ref).strip()
        if not 1 <= len(ref) <= 200:
            raise ValueError("mídia: nome do arquivo de 1 a 200 caracteres")
        limpo["ref"] = ref
    else:
        link = str(link).strip()
        if len(link) > 300 or not _LINK_DE_MIDIA.match(link):
            raise ValueError("mídia: o link precisa começar com https://")
        limpo["link"] = link
    for campo, padrao in (("loop", False), ("som", True)):
        valor = p.get(campo, padrao)
        if valor is None:
            valor = padrao
        if not isinstance(valor, bool):
            raise ValueError("mídia: {} é sim ou não".format("repetir" if campo == "loop" else "som"))
        limpo[campo] = valor
    volume = p.get("volume", 100)
    if volume is None:
        volume = 100
    if isinstance(volume, bool) or not isinstance(volume, (int, float)) or volume != int(volume) or not 0 <= volume <= 100:
        raise ValueError("mídia: volume de 0 a 100")
    limpo["volume"] = int(volume)
    return limpo


def conferir_midias(passos):
    """O limite do contrato: uma midia de telao e ate tres audios por momento."""
    telao = sum(1 for p in passos if p.get("tipo") == "midia" and p.get("de") in ("video", "imagem"))
    audios = sum(1 for p in passos if p.get("tipo") == "midia" and p.get("de") == "audio")
    if telao > MAX_MIDIA_TELAO or audios > MAX_AUDIOS:
        raise ValueError("mídia: no máximo um vídeo ou imagem e três áudios por momento")


def _passo_movimento(p):
    """Um movimento de luz salvo (tela /movimentos) pelo id, ou None para parar."""
    ident = p.get("id")
    if ident is None:
        return {"tipo": "movimento", "id": None}
    ident = str(ident).strip()
    if not _ID_MOVIMENTO.match(ident):
        raise ValueError("movimento: escolha um movimento salvo")
    return {"tipo": "movimento", "id": ident}
# "ptz": a camera PTZ do teto (ponte/camera_ptz.py). "camera" aqui e a CENA do
# OBS (nome antigo da tela); no motor, o passo da PTZ e que se chama "camera".
ACOES_PTZ = ("seguir", "parar", "preset", "preset_seguir")


def _passo_ptz(p):
    acao = str(p.get("acao") or "")
    if acao not in ACOES_PTZ:
        raise ValueError("câmera PTZ: seguir, parar ou ir a uma posição")
    limpo = {"tipo": "ptz", "acao": acao}
    if acao.startswith("preset"):
        try:
            limpo["preset"] = int(p.get("preset"))
        except (TypeError, ValueError):
            limpo["preset"] = 0
        if not 1 <= limpo["preset"] <= 128:
            raise ValueError("câmera PTZ: posição de 1 a 128")
    return limpo
# "templo": luzes do templo (Tuya, ponte/luzes_templo.py); ids como T1..T8.
_ID_TEMPLO = re.compile(r"^[A-Za-z0-9_\-]{1,20}$")
TEMPLO_TODAS = ("todas_ligadas", "todas_desligadas")
# Cena das luzes do templo (ids que a tela de configurar gera). Nao precisa
# existir ao salvar: na hora de rodar, cena desconhecida vira passo com erro.
_ID_CENA_TEMPLO = re.compile(r"^[a-z0-9_\-]{1,24}$")


def _cena_do_templo(valor):
    ident = str(valor or "").strip()
    if not _ID_CENA_TEMPLO.match(ident):
        raise ValueError("luzes do templo: escolha a cena")
    return ident


def _passo_templo_tela(p):
    """{"tipo": "templo", "cena": id} ou {"tipo": "templo", "luzes": ...}."""
    if "cena" in p:
        return {"tipo": "templo", "cena": _cena_do_templo(p.get("cena"))}
    return {"tipo": "templo", "luzes": _luzes_do_templo(p.get("luzes"))}


def _luzes_do_templo(valor):
    """{"T1": true, "T2": false} ou "todas_ligadas"/"todas_desligadas". Levanta
    ValueError com texto para a tela."""
    if isinstance(valor, str) and valor.strip() in TEMPLO_TODAS:
        return valor.strip()
    if not isinstance(valor, dict) or not valor:
        raise ValueError("luzes do templo: escolha ao menos uma luz")
    if len(valor) > 16:
        raise ValueError("luzes do templo: até 16 luzes")
    limpas = {}
    for ident, ligada in valor.items():
        if not _ID_TEMPLO.match(str(ident)) or not isinstance(ligada, bool):
            raise ValueError("luzes do templo: cada luz é ligada ou desligada")
        limpas[str(ident)] = ligada
    return limpas


# "som": acao de mesa do estudio pelo id (ponte/som/acoes.py: [a-z0-9]{1,32}).
_ACAO_SOM = re.compile(r"^[a-z0-9]{1,32}$")
# "abrir no PC": so enderecos de musica e paginas (Spotify, YouTube, sites).
_ABRIR = re.compile(r"^(spotify:[A-Za-z0-9:]{1,120}|https://[^\s\"'<>]{1,300})$")


def endereco_para_abrir(texto):
    """Link do Spotify vira o endereco do aplicativo (spotify:playlist:ID): abre
    direto no Spotify do PC, sem passar pelo navegador."""
    texto = str(texto or "").strip()
    m = re.match(r"^https://open\.spotify\.com/(playlist|album|track|artist)/([A-Za-z0-9]+)", texto)
    if m:
        return "spotify:{}:{}".format(m.group(1), m.group(2))
    return texto


def _acoes_dos_momentos(valor):
    """{momento: [passo]} num formato de tela, com lista fechada de passos:
      {"tipo": "camera", "cena": "2. Louvor", "destino": "previa"|"ar"}
      {"tipo": "luz", "cena": "louvor"}
      {"tipo": "telao", "estado": "visivel"|"preto"|"fechar"}
      {"tipo": "letras", "cena": "2. Louvor", "fonte": "Letras - Holyrics", "visivel": true}
      {"tipo": "som", "acao": "micpastor"}   (acao de mesa do estudio de som)
      {"tipo": "templo", "luzes": {"T1": true, "T2": false}}  (ou "todas_ligadas"/"todas_desligadas")
      {"tipo": "templo", "cena": "louvor"}  (uma cena das luzes do templo)
    Estrobo, transmitir e gravar NAO entram por aqui (sao botoes proprios)."""
    if not isinstance(valor, dict):
        raise ValueError("esperava momento: [ações]")
    saida = {}
    for momento, passos in valor.items():
        if not re.fullmatch(r"[\w\-]{1,60}", str(momento)):
            raise ValueError("momento com id estranho")
        # Desde 06/12/2026 um momento pode ser {"antes_min": 20, "passos": [...]}:
        # roda sozinho X minutos antes do culto.
        antes = None
        if isinstance(passos, dict):
            if passos.get("antes_min") not in (None, ""):
                antes = int(passos["antes_min"])
                if not 1 <= antes <= 240:
                    raise ValueError("antes do culto: de 1 a 240 minutos")
            passos = passos.get("passos") or []
        if not isinstance(passos, list) or len(passos) > 12:
            raise ValueError("até 12 ações por momento")
        limpos = []
        for p in passos:
            if not isinstance(p, dict) or p.get("tipo") not in TIPOS_DE_PASSO:
                raise ValueError("ação desconhecida")
            if p["tipo"] == "camera":
                if p.get("destino", "previa") not in ("previa", "ar") or not str(p.get("cena") or "").strip():
                    raise ValueError("câmera precisa de cena e destino")
                limpos.append({"tipo": "camera", "cena": str(p["cena"])[:80], "destino": p.get("destino", "previa")})
            elif p["tipo"] == "luz":
                cena = str(p.get("cena") or "").strip()
                if not cena or "estrob" in cena.lower():
                    raise ValueError("cena de luz inválida")
                limpos.append({"tipo": "luz", "cena": cena[:60]})
            elif p["tipo"] == "telao":
                if p.get("estado") not in ("visivel", "preto", "fechar"):
                    raise ValueError("telão: visível, preto ou fechar")
                limpos.append({"tipo": "telao", "estado": p["estado"]})
            elif p["tipo"] == "agenda":
                if p.get("estado", "abrir") not in ("abrir", "fechar"):
                    raise ValueError("agenda: abrir ou fechar")
                limpos.append({"tipo": "agenda", "estado": p.get("estado", "abrir")})
            elif p["tipo"] == "abrir":
                endereco = endereco_para_abrir(p.get("endereco"))
                if not _ABRIR.match(endereco):
                    raise ValueError("abrir: link do Spotify ou página https://")
                limpos.append({"tipo": "abrir", "endereco": endereco, "tocar": bool(p.get("tocar"))})
            elif p["tipo"] == "cronometro":
                ate = str(p.get("ate") or "").strip()
                # "culto" (06/12/2026): ate a hora do culto de hoje, lida na hora de rodar.
                if ate != "culto" and not re.fullmatch(r"([01]?\d|2[0-3]):[0-5]\d", ate):
                    raise ValueError("cronômetro: hora assim 18:00, ou culto")
                limpos.append({"tipo": "cronometro", "ate": ate})
            elif p["tipo"] == "pix":
                limpos.append({"tipo": "pix", "ligar": p.get("ligar", True) is not False})
            elif p["tipo"] == "som":
                ident = str(p.get("acao") or "").strip()
                if not _ACAO_SOM.match(ident):
                    raise ValueError("som: escolha a ação de mesa")
                limpos.append({"tipo": "som", "acao": ident})
            elif p["tipo"] == "templo":
                limpos.append(_passo_templo_tela(p))
            elif p["tipo"] == "ptz":
                limpos.append(_passo_ptz(p))
            elif p["tipo"] == "midia":
                limpos.append(_passo_midia(p))
            elif p["tipo"] == "movimento":
                limpos.append(_passo_movimento(p))
            else:
                if not str(p.get("cena") or "").strip() or not str(p.get("fonte") or "").strip():
                    raise ValueError("letras na transmissão: cena e fonte do OBS")
                limpos.append({"tipo": "letras", "cena": str(p["cena"])[:80], "fonte": str(p["fonte"])[:80],
                               "visivel": bool(p.get("visivel", True))})
        for limpo, cru in zip(limpos, passos):
            # "desfazer depois de X min" (Pix, imagem, agenda, telao, letras)
            if cru.get("desfazer_min") not in (None, "", 0, "0") and limpo["tipo"] in DESFAZ:
                n = int(cru["desfazer_min"])
                if not 1 <= n <= 120:
                    raise ValueError("desfazer: de 1 a 120 minutos")
                limpo["desfazer_min"] = n
        conferir_midias(limpos)
        saida[str(momento)] = {"antes_min": antes, "passos": limpos} if antes else limpos
    return saida


# Acoes que sabem se desfazer sozinhas depois de X minutos.
DESFAZ = ("pix", "camera", "agenda", "telao", "letras")


def validar_acoes(passos):
    """Uma lista de acoes no formato de tela (a de um momento do culto montado,
    docs/api/ponte-acoes.md), com as regras de _acoes_dos_momentos. Devolve a
    lista limpa ou levanta ValueError com o texto para a tela."""
    if not isinstance(passos, list):
        raise ValueError("esperava uma lista de ações")
    return _acoes_dos_momentos({"culto": passos})["culto"]


def passos_do_momento(valor):
    """A lista de passos de tela, aceite o formato antigo (lista) ou o novo (dict)."""
    return valor.get("passos") or [] if isinstance(valor, dict) else (valor or [])


def antes_do_culto(valor):
    return valor.get("antes_min") if isinstance(valor, dict) else None


def desfazer_do_passo(p):
    """O passo do motor que desfaz `p` (formato de tela), ou None. A camera
    volta a cena que estava no ar ANTES (o app.py resolve "obs_voltar")."""
    if p["tipo"] == "pix":
        return {"holyrics": {"action": "SetAlert", "payload": {"show": not p.get("ligar", True)}}}
    if p["tipo"] == "agenda":
        return {"agenda": "fechar" if p.get("estado", "abrir") == "abrir" else "abrir"}
    if p["tipo"] == "telao":
        return {"holyrics": {"action": "SetF10", "payload": {"enable": False}}} if p["estado"] == "preto" else None
    if p["tipo"] == "letras":
        return {"obs_fonte": {"cena": p["cena"], "fonte": p["fonte"], "visivel": not p["visivel"]}}
    if p["tipo"] == "camera":
        return {"obs_voltar": p["destino"]}
    return None


def tela_da_cue(passos):
    """O caminho de volta de passos_da_cue (06/12/2026): os passos de uma cue do
    config.yaml no formato da tela, para o editor comecar do que o momento ja faz.
    Devolve (passos_da_tela, quantos_nao_deu_para_traduzir)."""
    tela, perdidos = [], 0
    for p in passos or []:
        if not isinstance(p, dict) or len(p) != 1:
            perdidos += 1
            continue
        tipo, dados = next(iter(p.items()))
        if tipo == "luzes":
            tela.append({"tipo": "luz", "cena": str(dados)})
        elif tipo == "obs" and isinstance(dados, dict) and dados.get("requestType") in ("SetCurrentProgramScene", "SetCurrentPreviewScene"):
            tela.append({"tipo": "camera", "cena": str((dados.get("requestData") or {}).get("sceneName") or ""),
                         "destino": "ar" if dados["requestType"] == "SetCurrentProgramScene" else "previa"})
        elif tipo == "obs_fonte" and isinstance(dados, dict):
            tela.append({"tipo": "letras", "cena": str(dados.get("cena") or ""), "fonte": str(dados.get("fonte") or ""),
                         "visivel": dados.get("visivel", True) is not False})
        elif tipo == "agenda":
            tela.append({"tipo": "agenda", "estado": "fechar" if str(dados) == "fechar" else "abrir"})
        elif tipo == "abrir" and isinstance(dados, dict):
            tela.append({"tipo": "abrir", "endereco": str(dados.get("endereco") or ""), "tocar": bool(dados.get("tocar"))})
        elif tipo == "som" and _ACAO_SOM.match(str((dados.get("acao") if isinstance(dados, dict) else dados) or "")):
            tela.append({"tipo": "som", "acao": str(dados.get("acao") if isinstance(dados, dict) else dados)})
        elif tipo == "templo":
            try:
                if isinstance(dados, dict) and isinstance(dados.get("cena"), str):
                    tela.append({"tipo": "templo", "cena": _cena_do_templo(dados["cena"])})
                else:
                    tela.append({"tipo": "templo", "luzes": _luzes_do_templo(dados)})
            except ValueError:
                perdidos += 1
        elif tipo == "midia" and isinstance(dados, dict) and "vaga" not in dados:
            try:
                tela.append(_passo_midia(dados))
            except ValueError:
                perdidos += 1
        elif tipo == "movimento":
            try:
                tela.append(_passo_movimento(dados if isinstance(dados, dict) else {"id": dados}))
            except ValueError:
                perdidos += 1
        elif tipo == "camera" and isinstance(dados, dict):
            if "preset" in dados:
                acao = "preset_seguir" if dados.get("seguir") is True else "preset"
                tela.append({"tipo": "ptz", "acao": acao, "preset": dados.get("preset")})
            elif dados.get("seguir") in (True, False):
                tela.append({"tipo": "ptz", "acao": "seguir" if dados["seguir"] else "parar"})
            else:
                perdidos += 1
        elif tipo == "holyrics" and isinstance(dados, dict):
            acao, carga = dados.get("action"), dados.get("payload") or {}
            if acao == "CloseCurrentPresentation":
                tela.append({"tipo": "telao", "estado": "fechar"})
            elif acao == "SetF10":
                tela.append({"tipo": "telao", "estado": "preto" if carga.get("enable") else "visivel"})
            elif acao == "ShowCountdown" and carga.get("exact_time"):
                tela.append({"tipo": "cronometro", "ate": str(carga.get("time") or "")})
            elif acao == "SetAlert" and "show" in carga and len(carga) == 1:
                tela.append({"tipo": "pix", "ligar": bool(carga.get("show"))})
            else:
                perdidos += 1
        else:
            perdidos += 1
    return tela, perdidos


def passos_da_cue(passos):
    """Formato de tela -> passos do motor de cues (ponte/cues.py)."""
    saida = []
    for p in passos:
        if p["tipo"] == "camera":
            saida.append({"obs": {"requestType": "SetCurrentProgramScene" if p["destino"] == "ar" else "SetCurrentPreviewScene",
                                  "requestData": {"sceneName": p["cena"]}}})
        elif p["tipo"] == "luz":
            saida.append({"luzes": p["cena"]})
        elif p["tipo"] == "telao":
            saida.append({"holyrics": {"action": "CloseCurrentPresentation"}} if p["estado"] == "fechar"
                         else {"holyrics": {"action": "SetF10", "payload": {"enable": p["estado"] == "preto"}}})
        elif p["tipo"] == "agenda":
            saida.append({"agenda": p["estado"]})
        elif p["tipo"] == "abrir":
            saida.append({"abrir": {"endereco": p["endereco"], "tocar": p.get("tocar", False)}})
        elif p["tipo"] == "cronometro":
            # Contagem regressiva do Holyrics ate a hora. NAO TESTADO na igreja
            # (06/12/2026): se o Holyrics recusar, so este passo fica vermelho.
            # Exige Holyrics 2.20.0 ou mais novo.
            # exact_time: sem ele o Holyrics le "18:00" como 18 MINUTOS (doc da
            # API Server, ShowCountdown v2.20.0); com ele, "ate as 18:00".
            saida.append({"holyrics": {"action": "ShowCountdown", "payload": {"time": p["ate"], "exact_time": True}}})
        elif p["tipo"] == "pix":
            saida.append({"holyrics": {"action": "SetAlert", "payload": {"show": bool(p.get("ligar", True))}}})
        elif p["tipo"] == "som":
            saida.append({"som": {"acao": p["acao"]}})
        elif p["tipo"] == "templo":
            saida.append({"templo": {"cena": p["cena"]}} if "cena" in p else {"templo": p["luzes"]})
        elif p["tipo"] == "ptz":
            if p["acao"] == "seguir":
                saida.append({"camera": {"seguir": True}})
            elif p["acao"] == "parar":
                saida.append({"camera": {"seguir": False}})
            else:
                saida.append({"camera": {"preset": p["preset"], "seguir": p["acao"] == "preset_seguir"}})
        elif p["tipo"] == "midia":
            # Passo "midia" direto (sem vaga do Plano do dia): ponte/cues.py.
            dados = {"de": p["de"], "loop": bool(p.get("loop")), "som": p.get("som", True) is not False,
                     "volume": int(p.get("volume", 100))}
            dados.update({"ref": p["ref"]} if p.get("ref") else {"link": p["link"]})
            saida.append({"midia": dados})
        elif p["tipo"] == "movimento":
            saida.append({"movimento": {"id": p.get("id")}})
        else:
            saida.append({"obs_fonte": {"cena": p["cena"], "fonte": p["fonte"], "visivel": p["visivel"]}})
    return saida


def _host(valor):
    texto = str(valor or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9.\-:\[\]]{1,100}", texto):
        raise ValueError("endereço inválido (ex.: 192.168.1.36 ou nome-do-pc)")
    return texto


def _segredo(valor):
    texto = str(valor or "")
    if not texto.strip() or len(texto) > 300:
        raise ValueError("vazio ou longo demais")
    return texto


def _url(valor):
    texto = str(valor or "").strip()
    if not re.match(r"^https?://[A-Za-z0-9.\-:]+(/.*)?$", texto) or len(texto) > 200:
        raise ValueError("endereço inválido (ex.: https://api.igrejaparaiso.com.br)")
    return texto


def _pasta(valor):
    texto = str(valor or "").strip()
    if not texto or len(texto) > 300 or "\0" in texto:
        raise ValueError("pasta inválida")
    return texto


# Senhas, tokens e chaves: a tela so ve "definida" e pode trocar; o valor
# nunca volta para o navegador.
SEGREDOS = {"obs.senha", "holyrics.token", "cultos.chave"}
# Conexoes: so valem ao reabrir a Ponte (os clientes nascem na partida).
REINICIO = {"obs.host", "obs.porta", "obs.senha", "holyrics.host", "holyrics.porta", "holyrics.token",
            "luzes.host", "cultos.url", "cultos.slug", "cultos.chave", "repertorio.fonte", "palavra.pasta_no_disco"}

# caminho -> (rotulo, grupo, validador, ajuda, sensivel)
CAMPOS = {
    "obs.host": ("Endereço do notebook do OBS", "Equipamentos", _host, "IP do notebook da transmissão na rede.", False),
    "obs.porta": ("Porta do OBS", "Equipamentos", _inteiro(1, 65535), "No OBS: Ferramentas › Configurações do servidor WebSocket (padrão 4455).", False),
    "obs.senha": ("Senha do OBS", "Equipamentos", _segredo, "A senha do servidor WebSocket do OBS.", True),
    "holyrics.host": ("Endereço do Holyrics", "Equipamentos", _host, "Normalmente 127.0.0.1 (este PC).", False),
    "holyrics.porta": ("Porta do Holyrics", "Equipamentos", _inteiro(1, 65535), "No Holyrics: Arquivo › Configurações › API Server (padrão 8091).", False),
    "holyrics.token": ("Token do Holyrics", "Equipamentos", _segredo, "O token do API Server do Holyrics.", True),
    "luzes.host": ("Endereço da interface de luz", "Equipamentos", _host, "IP da Lumikit (só no modo Art-Net direto).", True),
    "palavra.pasta_no_disco": ("Pasta de imagens do Holyrics", "Equipamentos", _pasta,
                               "Ex.: C:\\Holyrics\\Holyrics\\files\\media\\image. Vazio = a Ponte procura sozinha.", False),
    "repertorio.fonte": ("De onde vêm as músicas do dia", "ChurchManager", _escolha("local", "cultos"),
                         "cultos = do ChurchManager; local = do config.yaml.", False),
    "cultos.url": ("Endereço da API do ChurchManager", "ChurchManager", _url, "Ex.: https://api.igrejaparaiso.com.br", False),
    "cultos.slug": ("Igreja no ChurchManager", "ChurchManager", _texto(60, r"^[a-z0-9\-]+$"), "Ex.: igreja-paraiso", False),
    "cultos.chave": ("Chave da Ponte no ChurchManager", "ChurchManager", _segredo,
                     "Gerada em ChurchManager › Cultos › Roteiro › Ponte do Culto.", True),
    "operador.permitir": ("Computadores autorizados por endereço", "Acesso", _lista_de_redes,
                          "Endereços ou redes extras que comandam sem parear (ex.: 192.168.0.20). Prefira parear.", True),
    "operador.proteger_rotas_antigas": ("Painel antigo só com aparelho pareado", "Acesso", _booleano,
                                        "Liga a exigência de pareamento também no painel / e nas rotas de luz, cues e YouTube. "
                                        "Pareie os celulares que usam o painel antes de ligar.", True),
    "operador.proteger_guia": ("Guia de chegada só com aparelho pareado", "Acesso", _booleano,
                               "Os celulares dos voluntários precisam estar pareados.", True),
    "operador.canal_youtube": ("Canal do YouTube da igreja", "Transmissão", _texto(60),
                               "Escolha o canal da igreja. Vazio = o primeiro autorizado.", False),
    "operador.chave_youtube": ("Chave de transmissão da igreja (id)", "Transmissão", _texto(80),
                               "Escolha a chave de transmissão da igreja. Vazio = a da transmissão agendada.", False),
    "operador.audio_das_cenas": ("Aviso de áudio por cena do OBS", "Transmissão", _mapa_texto,
                                 "Cena → texto curto mostrado no botão (ex.: \"áudio de voz\").", False),
    "operador.tipos_dos_momentos": ("Tipo de cada momento", "Culto", _tipos_dos_momentos,
                                    "Diz que ferramentas a tela destaca em cada momento. Não aciona nada.", False),
    "operador.versiculo.formato": ("Como o versículo vai ao Holyrics", "Projeção", _escolha("auto", "referencia", "texto", "ids"),
                                   "referencia (padrão) = \"Jo 3:16\"; auto = pelo número BBCCCVVV, que não depende das siglas.", False),
    "operador.versiculo.versao": ("Versão da Bíblia", "Projeção", _texto(30, r"^[\w\-]+$"),
                                  "Sigla do Holyrics (ex.: pt_acf). Vazio = a que estiver aberta.", False),
    "operador.versiculo.rapido": ("Versículo sem fechar o que está no telão", "Projeção", _booleano,
                                  "Usa a apresentação rápida do Holyrics: ao fechar, volta ao que estava.", False),
    "conteudo.musicas.linhas_por_slide": ("Linhas por slide", "Projeção", _inteiro(1, 6), "Ao montar slides de música nova.", False),
    "conteudo.musicas.caracteres_por_linha": ("Caracteres por linha", "Projeção", _inteiro(16, 80), "Quebra linhas maiores.", False),
    "holyrics.permitir_escrita_no_acervo": ("Gravar músicas no acervo pela API", "Projeção", _booleano,
                                            "Só funciona com Holyrics Plan. Sem ele, a Ponte abre o editor do Holyrics.", True),
    "spotify.ativo": ("Música ambiente ao encerrar", "Encerramento", _booleano, "Abre a playlist ao encerrar o culto.", False),
    "spotify.playlist": ("Playlist do Spotify", "Encerramento", _texto(200, r"^(https://open\.spotify\.com/|spotify:)"),
                         "Link da playlist (https://open.spotify.com/playlist/…).", False),
    "operador.acoes_dos_momentos": ("Ações de cada momento", "Culto", _acoes_dos_momentos,
                                    "Câmera, luz, telão, letras e som (ações de mesa) que \"Ações do momento\" aplica. Mudar de momento não aciona nada.", False),
    "operador.reativar_sozinho": ("Reativar câmeras e áudio sozinho", "Culto", _booleano,
                                  "Câmera parada 15 s ou áudio em silêncio absoluto 10 s: a Ponte reativa a fonte (até 3 vezes), inclusive com a live no ar.", False),
    "operador.chave_automatica": ("Corrigir a chave do YouTube sozinho", "Culto", _booleano,
                                  "Confere de 2 em 2 min e corrige só com o OBS fora do ar.", False),
    "operador.transmissao_antes_min": ("Pedir para iniciar a transmissão (min antes do culto)", "Culto", _inteiro(0, 60),
                                       "A Ponte mostra um aviso grande \"Iniciar transmissão agora?\" esse tanto de minutos antes do culto. 0 desliga. Nunca inicia sozinha.", False),
    "painel.momento_do_louvor": ("Momentos de louvor (ids)", "Culto", _lista_de_ids, "Separados por espaço.", False),
    "painel.momento_da_palavra": ("Momentos da Palavra (ids)", "Culto", _lista_de_ids, "Separados por espaço.", False),
    # Estudio de som (/som). Liga e desliga na hora, sem reabrir a Ponte.
    # "ao_vivo" nao aparece aqui de proposito: so com o gate G7 (docs/som/HOMOLOGACAO.md).
    "som.ativo": ("Ligar o estúdio de som neste PC", "Estúdio de som", _booleano,
                  "Só no PC do som. Liga o /som; as dependências instalam sozinhas na primeira vez.", False),
    "som.modo": ("Modo do estúdio", "Estúdio de som", _escolha("simulacao", "ensaio"),
                 "simulacao = nada real (som sintético e mesa simulada); ensaio = equipamento escolhido em /som › Segurança.", False),
    "som.x32.host": ("Endereço da mesa X32", "Estúdio de som", _host,
                     "Achado sozinho na rede (a X32 responde). Só leitura até liberar a escrita com o técnico.", False),
    "som.srt.destino": ("Notebook do OBS (áudio do estúdio)", "Estúdio de som", _host,
                        "Vem sozinho do OBS que a Ponte já usa. No OBS: fonte de mídia srt://0.0.0.0:9000?mode=listener.", False),
}


def ler_caminho(config, caminho):
    atual = config
    for parte in caminho.split("."):
        if not isinstance(atual, dict) or parte not in atual:
            return None
        atual = atual[parte]
    return atual


def _por(destino, caminho, valor):
    partes = caminho.split(".")
    atual = destino
    for parte in partes[:-1]:
        if not isinstance(atual.get(parte), dict):
            atual[parte] = {}
        atual = atual[parte]
    if valor is None:
        atual.pop(partes[-1], None)
    else:
        atual[partes[-1]] = valor


def aplicar(config, ajustes):
    """Copia do config com os ajustes por cima. As acoes dos momentos feitas
    pela tela trocam os passos das cues de mesmo id (o YAML nao e tocado)."""
    novo = copy.deepcopy(config or {})
    for caminho, valor in (ajustes or {}).items():
        if caminho in CAMPOS:
            _por(novo, caminho, copy.deepcopy(valor))
    acoes = (ajustes or {}).get("operador.acoes_dos_momentos") or {}
    for cue in novo.get("cues") or []:
        if isinstance(cue, dict) and str(cue.get("id")) in acoes:
            valor = acoes[str(cue["id"])]
            passos = passos_do_momento(valor)
            cue["passos"] = passos_da_cue(passos)
            cue["antes_min"] = antes_do_culto(valor)
            cue["desfazer"] = [{"min": p["desfazer_min"], "passo": desfazer_do_passo(p)}
                               for p in passos if p.get("desfazer_min") and desfazer_do_passo(p)]
            cue["_da_tela"] = True
    return novo


class Ajustes:
    """Os ajustes da tela de Configuracoes, por cima do config.yaml.

    Alicerce, passo B: com `documento` (a alca "ajustes" da porta da Base) no
    modo base, `atuais()` le e `salvar`/`restaurar` gravam pela Base, com o
    autor do pedido; o _ajustes.json vira espelho. No modo arquivo, ou sem
    documento, tudo e como antes. `versoes()` e `restaurar()` usam sempre a
    pasta ajustes_versoes/ deste PC."""

    VERSOES = 30

    def __init__(self, pasta, documento=None):
        self._pasta = pasta
        self._arquivo = os.path.join(pasta, "_ajustes.json")
        self._documento = documento
        # RLock: gravar pela Base avisa quem acompanha (o app refaz o _config
        # chamando atuais()) ainda dentro de salvar.
        self._tranca = threading.RLock()
        self._dados = {}
        self.recarregar()

    def recarregar(self):
        """Le de novo o _ajustes.json: na partida, e quando ele foi trocado por
        fora (a Base que veio no instalador). Sem isso, o proximo salvar
        gravaria por cima dele o que estava na memoria. Arquivo que nao abre
        nao muda nada."""
        try:
            with open(self._arquivo, "r", encoding="utf-8") as arq:
                lido = json.load(arq) or {}
            novos = {k: v for k, v in lido.items() if k in CAMPOS}
        except (OSError, ValueError, AttributeError):
            return
        with self._tranca:
            self._dados = novos

    def _na_base(self):
        return self._documento is not None and self._documento.modo() == "base"

    def atuais(self):
        if self._na_base():
            lido = self._documento.ler(None)
            if isinstance(lido, dict):
                return {k: v for k, v in lido.items() if k in CAMPOS}
        with self._tranca:
            return copy.deepcopy(self._dados)

    def validar(self, mudancas):
        """(limpos, erros). None/"" num campo = voltar ao config.yaml."""
        limpos, erros = {}, {}
        for caminho, valor in (mudancas or {}).items():
            if caminho not in CAMPOS:
                erros[caminho] = "não pode ser mudado por aqui"
                continue
            if valor is None:
                limpos[caminho] = None
                continue
            try:
                limpos[caminho] = CAMPOS[caminho][2](valor)
            except (ValueError, TypeError) as erro:
                erros[caminho] = str(erro) or "valor inválido"
        return limpos, erros

    def _guardar_versao(self, dados=None):
        pasta = os.path.join(self._pasta, "ajustes_versoes")
        os.makedirs(pasta, exist_ok=True)
        nome = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f") + ".json"
        with open(os.path.join(pasta, nome), "w", encoding="utf-8") as arq:
            json.dump(self._dados if dados is None else dados, arq, ensure_ascii=False)
        velhas = sorted(os.listdir(pasta))
        for velha in velhas[:-self.VERSOES]:
            try:
                os.remove(os.path.join(pasta, velha))
            except OSError:
                pass

    def salvar(self, limpos):
        if self._na_base():
            with self._tranca:
                novos = self.atuais()
                for caminho, valor in limpos.items():
                    if valor is None:
                        novos.pop(caminho, None)
                    else:
                        novos[caminho] = valor
                return self._gravar_na_base(novos)
        with self._tranca:
            self._guardar_versao()
            for caminho, valor in limpos.items():
                if valor is None:
                    self._dados.pop(caminho, None)
                else:
                    self._dados[caminho] = valor
            self._escrever()
            return copy.deepcopy(self._dados)

    def _gravar_na_base(self, novos):
        """Modo base: a Base primeiro (recusa ou principal fora: ErroDaBase, e
        nada muda, nem a pasta de versoes); depois a versao de antes."""
        with self._tranca:
            antes = self.atuais()
            self._documento.gravar(copy.deepcopy(novos))
            self._dados = copy.deepcopy(novos)
            try:
                self._guardar_versao(antes)
            except OSError:
                pass      # a Base ja guardou a mudanca e o historico dela
            return copy.deepcopy(novos)

    def _escrever(self):
        os.makedirs(self._pasta, exist_ok=True)
        temp = self._arquivo + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump(self._dados, arq, ensure_ascii=False, indent=1)
        os.replace(temp, self._arquivo)

    def versoes(self):
        pasta = os.path.join(self._pasta, "ajustes_versoes")
        try:
            return sorted((n[:-5] for n in os.listdir(pasta) if n.endswith(".json")), reverse=True)
        except OSError:
            return []

    def restaurar(self, versao):
        if not re.fullmatch(r"\d{8}-\d{6}-\d{6}", str(versao)):
            raise ValueError("versão inválida")
        caminho = os.path.join(self._pasta, "ajustes_versoes", versao + ".json")
        with open(caminho, "r", encoding="utf-8") as arq:
            antigo = {k: v for k, v in (json.load(arq) or {}).items() if k in CAMPOS}
        if self._na_base():
            return self._gravar_na_base(antigo)
        with self._tranca:
            self._guardar_versao()
            self._dados = antigo
            self._escrever()
            return copy.deepcopy(self._dados)


def _sem_segredo(caminho, valor):
    if caminho not in SEGREDOS:
        return valor
    texto = str(valor or "")
    return bool(texto) and not texto.startswith(("TROQUE", "COLE-AQUI"))


def descrever(config_base, ajustes):
    """Os campos para a tela: valor do config.yaml, valor ajustado, efetivo.
    Segredo vira so True/False ("definida")."""
    efetivo = aplicar(config_base, ajustes)
    saida = []
    for caminho, (rotulo, grupo, _v, ajuda, sensivel) in CAMPOS.items():
        saida.append({"caminho": caminho, "rotulo": rotulo, "grupo": grupo, "ajuda": ajuda, "sensivel": sensivel,
                      "segredo": caminho in SEGREDOS, "reinicio": caminho in REINICIO,
                      "do_arquivo": _sem_segredo(caminho, ler_caminho(config_base, caminho)),
                      "ajustado": caminho in (ajustes or {}),
                      "valor": _sem_segredo(caminho, ler_caminho(efetivo, caminho))})
    return saida


def agora():
    return time.time()
