"""Motor de cues.

Uma cue e uma lista de passos. Clicar num botao do painel roda a cue.

Regra central: UM PASSO QUE FALHA NAO PARA A CUE. Se o OBS estiver fechado, a
luz ainda muda. Se a luz estiver fora, o OBS ainda troca de cena. Num culto ao
vivo, meia automacao e muito melhor que nenhuma, e quem esta operando precisa
ver o que foi e o que nao foi — por isso cada passo volta com seu proprio
resultado em vez de a cue inteira estourar.
"""

import os
import time

TEMPO_MAXIMO_DE_ESPERA = 5.0

ROTULOS = {
    "obs": "OBS",
    "obs_fonte": "OBS",
    "holyrics": "Holyrics",
    "luzes": "Luzes",
    "esperar": "Esperar",
    "agenda": "Agenda no projetor",
    "abrir": "Abrir no PC",
    "som": "Som (mesa)",
    "midia": "Telão (mídia)",
    "abrir_painel": "Painel",
    "musica": "Música ambiente",
    "templo": "Luzes do templo",
    "camera": "Câmera PTZ",
    "movimento": "Movimento de luz",
    "invalida": "Ação do culto",
}

PAINEIS = ("movimento", "palavra", "plano")
TIPOS_DE_MIDIA = ("video", "imagem")


def executar(cue, contexto):
    """Roda todos os passos da cue. Nunca levanta excecao.

    Devolve a lista de resultados, um por passo, na ordem.
    """
    resultados = []
    numero = 0
    nome = str(cue.get("nome") or cue.get("id") or "").strip()
    for passo in cue.get("passos") or []:
        if not isinstance(passo, dict):
            numero += 1
            resultados.append(
                _resultado(numero, "?", "erro", "passo mal escrito no config.yaml")
            )
            continue
        for tipo, dados in passo.items():
            numero += 1
            resultados.append(_um_passo(numero, tipo, dados, contexto, nome))
    return resultados


def _um_passo(numero, tipo, dados, contexto, nome_da_cue=""):
    rotulo = ROTULOS.get(tipo, tipo)
    try:
        if tipo == "obs":
            return _passo_obs(numero, rotulo, dados, contexto)
        if tipo == "obs_fonte":
            return _passo_obs_fonte(numero, rotulo, dados, contexto)
        if tipo == "holyrics":
            return _passo_holyrics(numero, rotulo, dados, contexto)
        if tipo == "luzes":
            return _passo_luzes(numero, rotulo, dados, contexto)
        if tipo == "esperar":
            return _passo_esperar(numero, rotulo, dados)
        if tipo == "agenda":
            return _passo_agenda(numero, rotulo, dados, contexto)
        if tipo == "abrir":
            return _passo_abrir(numero, rotulo, dados, contexto)
        if tipo == "som":
            return _passo_som(numero, rotulo, dados, contexto, nome_da_cue)
        if tipo == "midia":
            return _passo_midia(numero, rotulo, dados, contexto)
        if tipo == "abrir_painel":
            return _passo_abrir_painel(numero, rotulo, dados)
        if tipo == "musica":
            return _passo_musica(numero, rotulo, dados, contexto)
        if tipo == "templo":
            return _passo_templo(numero, rotulo, dados, contexto)
        if tipo == "camera":
            return _passo_camera(numero, rotulo, dados, contexto)
        if tipo == "movimento":
            return _passo_movimento(numero, rotulo, dados, contexto)
        if tipo == "invalida":
            # Acao do culto montado que nao vale neste PC (formato novo, campo
            # errado): so ela fica vermelha, as outras rodam.
            return _resultado(numero, rotulo, "erro", str(dados or "ação inválida")[:200])
        return _resultado(
            numero, rotulo, "erro", "tipo de passo desconhecido: {}".format(tipo)
        )
    except Exception as erro:
        # Rede de seguranca: qualquer coisa inesperada vira um passo com erro,
        # e a cue segue para o proximo passo.
        return _resultado(numero, rotulo, "erro", str(erro) or type(erro).__name__)


# Codigos do obs-websocket que NAO sao falha: sao "ja estava assim".
#
# Ligar uma saida que ja roda devolve 500 (OutputRunning); parar uma que esta
# parada devolve 501 (OutputNotRunning). Tratar isso como erro pinta o painel
# de vermelho quando o sistema esta exatamente no estado desejado — e e o que
# torna seguro entrar duas vezes no mesmo momento do culto.
#
# MEDIDO contra o OBS 33.0.1 da igreja em 08/11, nao copiado de documentacao:
# StopVirtualCam parado -> 501; StartVirtualCam ja ativo -> 500.
JA_ESTAVA = {
    500: "ja estava ligado",
    501: "ja estava desligado",
}


def _passo_obs(numero, rotulo, dados, contexto):
    cliente = contexto.get("obs")
    if cliente is None:
        return _resultado(numero, rotulo, "pulado", "OBS desligado no config.yaml")
    if not isinstance(dados, dict) or not dados.get("requestType"):
        return _resultado(numero, rotulo, "erro", "falta requestType no config.yaml")

    tipo_req = dados["requestType"]
    try:
        cliente.pedir(tipo_req, dados.get("requestData"))
    except Exception as erro:
        # Sem importar ErroOBS: este modulo nao conhece os clientes de
        # proposito, e `codigo` e so um atributo. Quem nao tiver, nao casa.
        codigo = getattr(erro, "codigo", None)
        if codigo in JA_ESTAVA:
            return _resultado(
                numero, rotulo, "ok", "{} — {}".format(tipo_req, JA_ESTAVA[codigo])
            )
        raise

    detalhe = tipo_req
    cena = (dados.get("requestData") or {}).get("sceneName")
    if cena:
        detalhe = "{} → {}".format(tipo_req, cena)
    return _resultado(numero, rotulo, "ok", detalhe)


def _passo_obs_fonte(numero, rotulo, dados, contexto):
    """Mostra ou esconde uma fonte dentro de uma cena do OBS.

    Existe porque aqui o culto roda quase todo dentro de uma cena só, e o que
    muda entre um momento e outro é qual fonte está visível — não qual cena
    está no ar.
    """
    cliente = contexto.get("obs")
    if cliente is None:
        return _resultado(numero, rotulo, "pulado", "OBS desligado no config.yaml")
    if not isinstance(dados, dict):
        return _resultado(numero, rotulo, "erro", "passo obs_fonte mal escrito")
    cena = dados.get("cena")
    fonte = dados.get("fonte")
    if not cena or not fonte:
        return _resultado(numero, rotulo, "erro", "falta cena ou fonte no config.yaml")
    visivel = bool(dados.get("visivel"))
    cliente.definir_visibilidade(cena, fonte, visivel)
    return _resultado(
        numero, rotulo, "ok",
        "{} em '{}' -> {}".format(fonte, cena, "visivel" if visivel else "oculto"),
    )


# Respostas do Holyrics que NAO sao falha: sao "nao ha o que fazer".
#
# MEDIDO contra o Holyrics 2.30.0 da igreja em 08/11: com nenhuma apresentacao
# no ar, SetF8, SetF9 e SetF10 recusam SEMPRE — tanto para ligar quanto para
# desligar — com "No presentation available". Faz sentido: essas teclas
# escurecem uma apresentacao, e sem apresentacao nao ha o que escurecer. O
# telao ja esta sem conteudo, que e exatamente o que o passo queria garantir.
#
# FRAGIL DE PROPOSITO, e vale saber: isto casa por TEXTO, nao por codigo,
# porque a API do Holyrics nao devolve codigo numerico. Se uma versao futura
# mudar a frase, o passo volta a aparecer como erro vermelho — chato, mas
# visivel, que e melhor que falhar calado.
NADA_A_FAZER_HOLYRICS = ("no presentation available",)


def _passo_holyrics(numero, rotulo, dados, contexto):
    cliente = contexto.get("holyrics")
    if cliente is None:
        return _resultado(numero, rotulo, "pulado", "Holyrics desligado no config.yaml")
    if not isinstance(dados, dict) or not dados.get("action"):
        return _resultado(numero, rotulo, "erro", "falta action no config.yaml")

    acao = dados["action"]
    try:
        cliente.pedir(acao, dados.get("payload"))
    except Exception as erro:
        texto = str(erro).lower()
        if any(frase in texto for frase in NADA_A_FAZER_HOLYRICS):
            return _resultado(
                numero, rotulo, "ok", "{} — nao havia apresentacao no ar".format(acao)
            )
        raise

    return _resultado(numero, rotulo, "ok", acao)


def _passo_agenda(numero, rotulo, dados, contexto):
    agenda = contexto.get("agenda_projetor")
    if agenda is None:
        return _resultado(numero, rotulo, "pulado", "só o PC da projeção abre a agenda")
    if str(dados) == "fechar":
        agenda.fechar()
        return _resultado(numero, rotulo, "ok", "agenda fechada")
    tela = agenda.abrir()
    return _resultado(numero, rotulo, "ok", "aberta em {}".format(tela.get("monitor") or tela.get("nome")))


def _passo_abrir(numero, rotulo, dados, contexto):
    """Abre um endereco no PC (Spotify, uma pagina). `abrir_no_pc(endereco,
    tocar)` vem do app.py; na simulacao nao existe e o passo e pulado."""
    abrir = contexto.get("abrir_no_pc")
    dados = dados if isinstance(dados, dict) else {"endereco": str(dados)}
    if abrir is None:
        return _resultado(numero, rotulo, "pulado", "simulação: nada foi aberto")
    ok, texto = abrir(str(dados.get("endereco") or ""), bool(dados.get("tocar")))
    return _resultado(numero, rotulo, "ok" if ok else "erro", texto)


def _passo_som(numero, rotulo, dados, contexto, nome_da_cue):
    """Executa uma acao de mesa do estudio de som pelo id: {"som": "micpastor"}
    ou {"som": {"acao": "micpastor"}}. `som_acao(id, autor) -> (estado, detalhe)`
    vem do app.py: no PC do som chama o estudio direto; na principal repassa ao
    PC do som (som.dono) com a chave. A guarda da mesa decide o que pode."""
    executar_acao = contexto.get("som_acao")
    ident = dados.get("acao") if isinstance(dados, dict) else dados
    ident = str(ident or "").strip()
    if not ident:
        return _resultado(numero, rotulo, "erro", "falta o id da ação de mesa")
    if executar_acao is None:
        return _resultado(numero, rotulo, "pulado", "sem estúdio de som neste PC")
    autor = "momento {}".format(nome_da_cue) if nome_da_cue else "ações do momento"
    estado, detalhe = executar_acao(ident, autor)
    return _resultado(numero, rotulo, estado, detalhe)


def _passo_midia(numero, rotulo, dados, contexto):
    """Projeta no telao o video/imagem escolhido numa vaga do Plano do dia.
    A ref da vaga e "<tipo>:<caminho>" ("video:Fundos/azul.mp4"). Vaga vazia
    pula o passo; com `senao: tela_preta` escurece o telao em vez de pular.

    Sem vaga, com `ref` ou `link` (culto montado, 20/12/2026), projeta direto."""
    if isinstance(dados, dict) and "vaga" not in dados and ("ref" in dados or "link" in dados):
        return _passo_midia_direta(numero, rotulo, dados, contexto)
    vaga = contexto.get("vaga")
    projetar = contexto.get("projetar_midia")
    if vaga is None or projetar is None:
        return _resultado(numero, rotulo, "pulado", "sem Plano do dia neste PC")
    if not isinstance(dados, dict):
        dados = {"vaga": str(dados)}
    nome_da_vaga = str(dados.get("vaga") or "").strip()
    if not nome_da_vaga:
        return _resultado(numero, rotulo, "erro", "falta a vaga no config.yaml")
    ref = vaga(nome_da_vaga)
    if not ref:
        if dados.get("senao") == "tela_preta" and contexto.get("tela_preta"):
            contexto["tela_preta"]()
            return _resultado(numero, rotulo, "ok", "sem imagem: tela preta")
        return _resultado(numero, rotulo, "pulado", "nada escolhido no Plano do dia")
    tipo, _, caminho = str(ref).partition(":")
    if tipo not in TIPOS_DE_MIDIA or not caminho:
        return _resultado(
            numero, rotulo, "erro",
            "a vaga '{}' está num formato desconhecido".format(nome_da_vaga),
        )
    detalhe = projetar(
        tipo, caminho, dados.get("loop") is True, dados.get("contagem") == "culto"
    )
    return _resultado(numero, rotulo, "ok", detalhe or caminho)


def _passo_midia_direta(numero, rotulo, dados, contexto):
    """{"de": "video"|"imagem", "ref": "x.mp4"} (acervo do Holyrics) ou
    {"de": ..., "link": "https://…"} (baixado antes pela Ponte). Arquivo que
    sumiu, ou link que ainda nao baixou: so este passo da erro.
    `midia_do_link(link, de)` vem do app.py e levanta com o motivo quando o
    arquivo nao esta pronto."""
    tipo = str(dados.get("de") or "")
    if tipo == "audio":
        return _passo_audio(numero, dados, contexto)
    projetar = contexto.get("projetar_midia")
    if projetar is None:
        return _resultado(numero, rotulo, "pulado", "sem telão neste PC")
    if tipo not in TIPOS_DE_MIDIA:
        return _resultado(numero, rotulo, "erro", "mídia: vídeo, imagem ou áudio")
    if dados.get("link"):
        achar = contexto.get("midia_do_link")
        if achar is None:
            return _resultado(numero, rotulo, "pulado", "este PC não baixa mídia por link")
        caminho = achar(str(dados["link"]), tipo)
    else:
        caminho = str(dados.get("ref") or "").strip()
    if not caminho:
        return _resultado(numero, rotulo, "erro", "falta o arquivo da mídia")
    detalhe = projetar(tipo, caminho, dados.get("loop") is True, False) or caminho
    if tipo == "video":
        # Volume e mudo do player do Holyrics (ponte/midias_ao_vivo.py, outra
        # sessao). Sem a funcao no contexto, o volume e so ignorado.
        volume_do_telao = contexto.get("volume_do_telao")
        volume, som = _volume(dados), dados.get("som") is not False
        if volume_do_telao is not None and (volume != 100 or not som):
            r = volume_do_telao(volume, som) or {}
            if r.get("ok") is False:
                detalhe += " (o volume não mudou: {})".format(str(r.get("erro") or "erro")[:80])
            else:
                detalhe += " (sem som)" if not som else " (volume {})".format(volume)
    return _resultado(numero, rotulo, "ok", detalhe)


def _volume(dados):
    try:
        return max(0, min(100, int(dados.get("volume", 100))))
    except (TypeError, ValueError):
        return 100


def _passo_audio(numero, dados, contexto):
    """Um audio por cima do que estiver no telao (contrato: ate tres por
    momento). Quem toca e `tocar_audio` (ponte/midias_ao_vivo.py, outra
    sessao); sem ele, so este passo da erro. Audio por link: o arquivo baixado
    antes vem de `midia_do_link(link, "audio")` como caminho completo."""
    rotulo = "Áudio"
    tocar = contexto.get("tocar_audio")
    if tocar is None:
        return _resultado(numero, rotulo, "erro", "tocador de áudio ainda não disponível")
    pedido = {"volume": _volume(dados), "som": dados.get("som") is not False, "loop": dados.get("loop") is True,
              "origem": dados.get("origem")}
    if dados.get("link"):
        achar = contexto.get("midia_do_link")
        if achar is None:
            return _resultado(numero, rotulo, "pulado", "este PC não baixa mídia por link")
        pedido["caminho"] = achar(str(dados["link"]), "audio")
    else:
        pedido["ref"] = str(dados.get("ref") or "").strip()
        if not pedido["ref"]:
            return _resultado(numero, rotulo, "erro", "falta o arquivo do áudio")
    r = tocar(**pedido) or {}
    if not r.get("ok"):
        return _resultado(numero, rotulo, "erro", str(r.get("erro") or "o áudio não tocou")[:200])
    nome = os.path.basename(str(pedido.get("ref") or pedido.get("caminho") or ""))[:60]
    return _resultado(numero, rotulo, "ok", "tocando {}{}".format(
        nome, " (sem som)" if not pedido["som"] else " (volume {})".format(pedido["volume"])))


def _passo_movimento(numero, rotulo, dados, contexto):
    """Toca um movimento de luz salvo (tela /movimentos) pelo id, ou para o
    movimento com id null. `movimento_salvo(id_ou_None) -> texto` vem do
    app.py, com as mesmas travas da tela (calibracao aberta, beam)."""
    tocar = contexto.get("movimento_salvo")
    if tocar is None:
        return _resultado(numero, rotulo, "pulado", "sem movimentos de luz neste PC")
    ident = dados.get("id") if isinstance(dados, dict) else dados
    ident = None if ident in (None, "") else str(ident)
    return _resultado(numero, rotulo, "ok", tocar(ident) or ("movimento parado" if ident is None else ident))


def _passo_abrir_painel(numero, rotulo, dados):
    """Pede ao painel do operador para mostrar uma tela. O passo so registra
    qual (`painel` no resultado); quem abre e o navegador do operador."""
    nome = str(dados or "").strip()
    if nome not in PAINEIS:
        return _resultado(numero, rotulo, "erro", "painel desconhecido: {}".format(nome))
    return _resultado(numero, rotulo, "ok", nome, painel=nome)


def _passo_musica(numero, rotulo, dados, contexto):
    """Musica ambiente: `tocar` abre a playlist da vaga e da play; `pausar`
    aperta a tecla play/pause do PC. A tecla e um ALTERNAR: so e enviada se foi
    a Ponte que abriu a musica (`musica_ambiente["tocando"]`), senao pausar
    poderia dar play e tocar de novo poderia pausar."""
    if not isinstance(dados, dict):
        return _resultado(numero, rotulo, "erro", "passo musica mal escrito")
    acao = str(dados.get("acao") or "").strip()
    estado = contexto.get("musica_ambiente")
    if not isinstance(estado, dict):
        estado = {}
    if acao == "pausar":
        if not estado.get("tocando"):
            return _resultado(numero, rotulo, "pulado", "a música não foi aberta pela Ponte")
        tecla = contexto.get("tecla_play_pause")
        if tecla is None:
            return _resultado(numero, rotulo, "pulado", "simulação: nada foi pausado")
        ok, texto = tecla()
        if ok:
            estado["tocando"] = False
            estado["endereco"] = None
        return _resultado(numero, rotulo, "ok" if ok else "erro", texto)
    if acao != "tocar":
        return _resultado(numero, rotulo, "erro", "ação de música desconhecida: {}".format(acao))
    vaga = contexto.get("vaga")
    abrir = contexto.get("abrir_no_pc")
    if vaga is None or abrir is None:
        return _resultado(numero, rotulo, "pulado", "simulação: nada foi aberto")
    endereco = vaga(str(dados.get("vaga") or "").strip())
    if not endereco:
        return _resultado(numero, rotulo, "pulado", "nada escolhido no Plano do dia")
    endereco = str(endereco)
    if estado.get("tocando"):
        if estado.get("endereco") == endereco:
            return _resultado(numero, rotulo, "pulado", "a música já está tocando")
        # Outra playlist com musica tocando: so abre, SEM a tecla (ela
        # alternaria e pausaria o que esta tocando).
        ok, texto = abrir(endereco, False)
        if ok:
            estado["endereco"] = endereco
            texto = "playlist aberta; a música que já tocava continua"
        return _resultado(numero, rotulo, "ok" if ok else "erro", texto)
    ok, texto = abrir(endereco, True)
    if ok:
        estado["tocando"] = True
        estado["endereco"] = endereco
        # O dia vai junto da marca, venha o passo do agendador, do painel
        # antigo ou do toque no momento.
        estado["dia"] = time.strftime("%Y-%m-%d")
    return _resultado(numero, rotulo, "ok" if ok else "erro", texto)


def _passo_camera(numero, rotulo, dados, contexto):
    """A camera PTZ (ponte/camera_ptz.py). Dados, no config.yaml:
        camera: {seguir: true}            liga o seguir o pastor
        camera: {seguir: false}           desliga (a camera fica onde esta)
        camera: {preset: 3}               vai a posicao 3 (e desliga o seguir)
        camera: {preset: 2, seguir: true} vai a 2 e, de la, segue
    `camera` (disponivel(), seguir(bool), preset(n)) vem do app.py."""
    camera = contexto.get("camera")
    if camera is None or not camera.disponivel():
        return _resultado(numero, rotulo, "pulado", "sem câmera PTZ neste PC")
    if not isinstance(dados, dict) or not ("seguir" in dados or "preset" in dados):
        return _resultado(numero, rotulo, "erro", "passo camera mal escrito (use seguir e/ou preset)")
    feito = []
    if "preset" in dados:
        try:
            preset = int(dados["preset"])
        except (TypeError, ValueError):
            preset = 0
        if not 1 <= preset <= 128:
            return _resultado(numero, rotulo, "erro", "preset da câmera vai de 1 a 128")
        camera.seguir(False)
        camera.preset(preset)
        feito.append("posição {}".format(preset))
    if dados.get("seguir") is True:
        camera.seguir(True)
        feito.append("seguindo o pastor")
    elif dados.get("seguir") is False and "preset" not in dados:
        camera.seguir(False)
        feito.append("parou de seguir")
    return _resultado(numero, rotulo, "ok", ", ".join(feito))


def _passo_templo(numero, rotulo, dados, contexto):
    """Liga/desliga as luzes do templo (Tuya, ponte/luzes_templo.py). Dados:
    {"T1": true, "T2": false} (so as citadas mudam), "todas_ligadas" /
    "todas_desligadas" ou {"cena": "louvor"} (uma cena salva na tela das luzes).
    `luzes_templo` (aplicar(estado), ids(), estado_da_cena(id)) vem do app.py;
    sem ele o passo e pulado com aviso, e a cue segue."""
    adaptador = contexto.get("luzes_templo")
    if adaptador is None:
        return _resultado(numero, rotulo, "pulado", "sem luzes do templo neste PC")
    prefixo = ""
    if isinstance(dados, dict) and isinstance(dados.get("cena"), str):
        ident = dados["cena"].strip()
        if not hasattr(adaptador, "estado_da_cena"):
            return _resultado(numero, rotulo, "erro", "este PC não tem cenas das luzes do templo")
        estado = adaptador.estado_da_cena(ident)
        if estado is None:
            return _resultado(numero, rotulo, "erro", "cena {} não existe".format(ident or "(vazia)"))
        nome = ident
        try:
            nome = next((c.get("nome") or ident for c in (adaptador.retrato_grupos() or {}).get("cenas") or []
                         if c.get("id") == ident), ident)
        except Exception:
            pass
        if not estado:
            return _resultado(numero, rotulo, "pulado", "a cena “{}” não tem luzes para mexer".format(nome))
        prefixo = "cena “{}”: ".format(nome)
    elif isinstance(dados, str):
        texto = dados.strip()
        if texto not in ("todas_ligadas", "todas_desligadas"):
            return _resultado(numero, rotulo, "erro", "passo templo mal escrito: {}".format(texto))
        ids = [str(i) for i in (adaptador.ids() or [])]
        if not ids:
            return _resultado(numero, rotulo, "pulado", "nenhuma luz do templo cadastrada")
        estado = {i: texto == "todas_ligadas" for i in ids}
    elif isinstance(dados, dict):
        estado = {str(k): v for k, v in dados.items() if isinstance(v, bool)}
        if not estado:
            return _resultado(numero, rotulo, "erro", "passo templo sem nenhuma luz (use true ou false)")
    else:
        return _resultado(numero, rotulo, "erro", "passo templo mal escrito")
    resposta = adaptador.aplicar(estado)
    resposta = resposta if isinstance(resposta, dict) else {}
    falhas = [i for i in estado if not (resposta.get(i) or {}).get("ok")]
    resumo = ", ".join("{} {}".format(i, "ligada" if v else "desligada") for i, v in estado.items())
    if falhas:
        motivos = "; ".join("{}: {}".format(i, (resposta.get(i) or {}).get("detalhe") or "sem resposta") for i in falhas)
        return _resultado(numero, rotulo, "erro", prefixo + "{} de {} luzes falharam ({})".format(len(falhas), len(estado), motivos))
    return _resultado(numero, rotulo, "ok", prefixo + resumo)


def _passo_luzes(numero, rotulo, dados, contexto):
    cliente = contexto.get("luzes")
    if cliente is None:
        return _resultado(numero, rotulo, "pulado", "luzes em driver: nenhum")
    looks = contexto.get("looks") or {}
    nome = str(dados)
    look = looks.get(nome)
    if look is None:
        return _resultado(
            numero, rotulo, "erro", "a look '{}' nao existe no config.yaml".format(nome)
        )
    cliente.aplicar(look)
    if contexto.get("beam_da_cena"):
        contexto["beam_da_cena"](nome)      # sem beam na cena: fecha
    # Art-Net e UDP: o pacote saiu, mas ninguem confirma. Ver luzes.py.
    return _resultado(numero, rotulo, "ok", "look {} enviada".format(nome))


def _passo_esperar(numero, rotulo, dados):
    try:
        segundos = float(dados)
    except (TypeError, ValueError):
        return _resultado(numero, rotulo, "erro", "tempo invalido: {}".format(dados))
    segundos = max(0.0, min(segundos, TEMPO_MAXIMO_DE_ESPERA))
    time.sleep(segundos)
    return _resultado(numero, rotulo, "ok", "{:g}s".format(segundos))


def _resultado(numero, rotulo, estado, detalhe, **extra):
    resultado = {"passo": numero, "sistema": rotulo, "estado": estado, "detalhe": detalhe}
    resultado.update(extra)
    return resultado
