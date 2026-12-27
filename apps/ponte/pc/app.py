"""Ponte do culto — servidor do painel.

Sobe um servidor local que serve o painel de botoes e, a cada clique, roda a
cue correspondente contra OBS, Holyrics e luzes.

Rode pelo INICIAR.bat. Para parar, feche a janela.
"""

import collections
import copy
import hashlib
import json
import os
import re
import socket
import subprocess
import sys
import threading
import time

import yaml
from flask import Flask, Response, g, has_request_context, jsonify, redirect, request, send_from_directory

from ponte import agenda as mod_agenda
from ponte import apresentacao as mod_apresentacao
from ponte import apresentacao_luz as mod_apres_luz
from ponte import letras_cm as mod_letras_cm
from ponte import achar_principal as mod_achar
from ponte import atualizar as mod_atualizar
from ponte import condutor as mod_condutor
from ponte import obs_imagem as mod_obs_imagem
from ponte import rastreio as mod_rastreio
from ponte import camera_ptz as mod_camera
from ponte import obs_ouvinte as mod_obs_ouvinte
from ponte import painel_ao_vivo as mod_ao_vivo
from ponte import operador as mod_operador
from ponte import avisos as mod_avisos
from ponte import beam as mod_beam
from ponte import isolamento as mod_isolamento
from ponte import acesso as mod_acesso
from ponte import historico as mod_historico
from ponte import encerramento as mod_encerramento
from ponte import ajustes as mod_ajustes
from ponte import luz_ajustes as mod_luz_ajustes
from ponte import mapa_luz as mod_mapa_luz
from ponte import aparelhos as mod_aparelhos
from ponte import templo as mod_templo
from ponte import luz_memoria as mod_luz_memoria
from ponte import qr as mod_qr
from ponte import preparadas as mod_preparadas
from ponte import adaptador_luz as mod_adaptador_luz
from ponte import calibracao as mod_calibracao
from ponte import linha_tempo as mod_linha_tempo
from ponte import trajetos as mod_trajetos
from ponte import doc_na_memoria as mod_doc_na_memoria
from ponte import geometria_luz as mod_geometria_luz
from ponte import luz_virtual as mod_luz_virtual
from ponte import sistema as mod_sistema
from ponte import lista_do_culto as mod_lista
from ponte import midia as mod_midia
from ponte import midias_ao_vivo as mod_midias_ao_vivo
from ponte import momentos as mod_momentos
from ponte import plano_do_dia as mod_plano
from ponte import musicas as mod_musicas
from ponte import projecao as mod_projecao
from ponte import palavra as mod_palavra
from ponte import slides_da_palavra as mod_slides
from ponte import musico as mod_musico
from ponte import passador as mod_passador
from ponte import roteiro as mod_roteiro
from ponte import vs as mod_vs
from ponte import vs_reaper as mod_vs_reaper
from ponte import recepcao as mod_recepcao
from ponte import telao as mod_telao
from ponte import telas as mod_telas
from ponte import agenda_projetor as mod_agenda_projetor
from ponte import biblia as mod_biblia
from ponte import sensor_obs as mod_sensor_obs
from ponte import relogio as mod_relogio
from ponte import repertorio as mod_repertorio
from ponte import saude_envio as mod_saude_envio
from ponte import chegada as mod_chegada
from ponte import cofre as mod_cofre
from ponte import espelho as mod_espelho
from ponte import luzes as mod_luzes
from ponte import luzes_templo as mod_luzes_templo
from ponte import templo_fiel as mod_templo_fiel
from ponte import templo_fiel_rotas as mod_templo_fiel_rotas
from ponte import mesa as mod_mesa
from ponte import movimento as mod_movimento
from ponte import seguidor as mod_seguidor
from ponte import dependencias as mod_dependencias
from ponte import erros as mod_erros
from ponte import versao as mod_versao
from ponte import catalogo as mod_catalogo
from ponte import culto_montado as mod_culto_montado
from ponte import culto_rotas as mod_culto_rotas
from ponte import midia_link as mod_midia_link
from ponte import vigia_tv as mod_vigia_tv
from ponte import youtube as mod_youtube
from ponte.cues import NADA_A_FAZER_HOLYRICS, executar
from ponte.holyrics import ClienteHolyrics
from ponte.obs import ClienteOBS
from ponte import registro as mod_registro

# A Base da igreja (passo A do Alicerce) anda ao lado dos arquivos de hoje.
# Se o pacote nao abrir, a Ponte sobe igual, sem ela.
try:
    from ponte import base as mod_base
    from ponte.base import conferir as mod_base_conferir
    from ponte.base import copia as mod_base_copia
    from ponte.base import importar as mod_base_importar
except Exception as _erro_da_base:      # noqa: BLE001
    mod_base = mod_base_conferir = mod_base_copia = mod_base_importar = None
    print("[aviso] Base da igreja desligada: {}".format(_erro_da_base))
# A porta (passo B) le e grava cada documento pelo arquivo ou pela Base. Sem
# ela (pacote que nao abre), _ler_doc e _gravar_doc caem no arquivo de hoje.
try:
    from ponte.base import porta as mod_base_porta
except Exception as _erro_da_porta:      # noqa: BLE001
    mod_base_porta = None
    print("[aviso] porta da Base desligada: {}".format(_erro_da_porta))

RAIZ = os.path.dirname(os.path.abspath(__file__))

# PONTE_CONFIG permite subir uma SEGUNDA instancia da mesma pasta, com outro
# config. E o que torna possivel testar o par agente/seguidor numa maquina so,
# sem hardware e sem a outra maquina: uma instancia guarda o quadro, a outra
# busca e manda Art-Net. Sem isto, o caminho inteiro so poderia ser conferido
# na igreja, com a luz ligada.
CAMINHO_CONFIG = os.environ.get("PONTE_CONFIG") or os.path.join(RAIZ, "config.yaml")
# Onde ficam os arquivos de ESTADO (_*.json). Na simulacao/treino, numa pasta
# propria: um ensaio no PC da igreja nao pode mexer no momento, no guia, nas
# marcas ou na chave guardada do culto de verdade.
DADOS = RAIZ
if os.environ.get("PONTE_SIMULAR") == "1":
    DADOS = os.environ.get("PONTE_ESTADO") or os.path.join(DADOS, "_treino")
    os.makedirs(DADOS, exist_ok=True)

app = Flask(__name__, static_folder=None)

# Duas pessoas podem ter o painel aberto ao mesmo tempo. Uma cue por vez evita
# que dois cliques simultaneos embaralhem cenas de OBS e luz.
_tranca_de_cue = threading.Lock()

_config = {}
_contexto = {}
_cues_por_id = {}
_ordens_por_id = {}


# -- carga -------------------------------------------------------------------


def _morrer(mensagem):
    print("\n" + "=" * 70)
    print("A ponte nao conseguiu subir:\n")
    print(mensagem)
    print("=" * 70 + "\n")
    input("Pressione Enter para fechar...")
    sys.exit(1)


# Simulacao/treino: as cenas de luz e os rotulos de canal sao LIDOS da copia
# da igreja, mas gravados numa copia em _treino. Treinar nao muda cena real.
if DADOS != RAIZ:
    import shutil as _shutil
    for _nome in ("looks_salvas.yaml", "patch.yaml"):
        _copia = os.path.join(DADOS, _nome)
        if not os.path.exists(_copia) and os.path.exists(os.path.join(RAIZ, _nome)):
            _shutil.copyfile(os.path.join(RAIZ, _nome), _copia)
    mod_mesa.CAMINHO_LOOKS = os.path.join(DADOS, "looks_salvas.yaml")
    mod_mesa.CAMINHO_PATCH = os.path.join(DADOS, "patch.yaml")

_config_base = {"valor": {}}
# Nasce sem Base (todo documento no arquivo); _ligar_base liga a Base depois
# da partida. Os modulos recebem `_doc(nome)` e ja ficam prontos para os dois.
_porta_base = (mod_base_porta.Porta(DADOS, caminhos={"config.yaml": CAMINHO_CONFIG},
                               registrar=lambda o_que, **campos: _registro.anotar(o_que, **campos))
          if mod_base_porta is not None else None)


def _doc(nome):
    """A alca do documento `nome` na porta, ou None sem a porta (o modulo usa
    o arquivo de hoje)."""
    return _porta_base.documento(nome) if _porta_base is not None else None


def _pela_porta(nome, caminho):
    """A porta cuida de `nome`: no modo base, sempre; no modo arquivo, so
    quando `caminho` e o arquivo dela. Quem trocou a constante do caminho (um
    teste com CAMINHO_MARCAS na pasta dele) continua com o arquivo que pediu."""
    if _porta_base is None:
        return False
    if _porta_base.modo(nome) == "base":
        return True
    doc = mod_base_porta.catalogo.documento(nome)
    return doc is not None and os.path.abspath(caminho) == os.path.abspath(os.path.join(DADOS, *doc.origem.split("/")))


def _doc_em(nome, caminho):
    """A alca de `nome` para um modulo que recebe `caminho`, ou None quando o
    caminho nao e o arquivo da porta (o modulo fica no arquivo que pediu)."""
    return _doc(nome) if _pela_porta(nome, caminho) else None


def _ler_doc(nome, caminho, padrao=None):
    """O documento `nome` pela porta; sem ela, o JSON ou YAML em `caminho`."""
    if _pela_porta(nome, caminho):
        return _porta_base.ler(nome, padrao)
    try:
        with open(caminho, "r", encoding="utf-8-sig") as arq:
            lido = yaml.safe_load(arq) if caminho.endswith(".yaml") else json.load(arq)
    except (OSError, ValueError, yaml.YAMLError):
        return copy.deepcopy(padrao)
    return copy.deepcopy(padrao) if lido is None else lido


def _gravar_doc(nome, caminho, dados, quem=None):
    """Grava o documento `nome` pela porta (revisao ou None); sem ela, no
    arquivo `caminho`. Recusa ou falha: ErroDaBase ou OSError, e nada muda."""
    if _pela_porta(nome, caminho):
        return _porta_base.gravar(nome, dados, quem)
    provisorio = caminho + ".novo"
    with open(provisorio, "w", encoding="utf-8", newline="") as arq:
        if caminho.endswith(".yaml"):
            yaml.safe_dump(dados, arq, allow_unicode=True, sort_keys=False)
        else:
            json.dump(dados, arq, ensure_ascii=False)
    os.replace(provisorio, caminho)
    return None


# Alicerce, passo B: as looks e o patch da mesa pela porta. O espelho sai com o
# cabecalho de hoje; uma cena que muda na Base (copia do principal, desfazer)
# entra nas looks em memoria como depois de salvar na mesa.
def _recarregar_looks_da_mesa():
    if "looks" not in _contexto:
        return
    looks = dict(_config.get("looks") or {})
    try:
        looks.update(mod_mesa.carregar_looks())
    except mod_mesa.ErroMesa:
        return
    _contexto["looks"] = looks


mod_mesa.usar_documentos(_doc("looks_salvas"), _doc("patch"))
if _porta_base is not None:
    _porta_base.escritor("looks_salvas", mod_mesa.escrever_looks)
    _porta_base.escritor("patch", mod_mesa.escrever_patch)
    _porta_base.ao_mudar("looks_salvas", lambda: _recarregar_looks_da_mesa())

_ajustes = mod_ajustes.Ajustes(DADOS, _doc("ajustes"))
if _porta_base is not None:
    # Modo base: um desfazer ou o _ajustes.json editado a mao valem sem reiniciar.
    _porta_base.ao_mudar("ajustes", lambda: _ajustes_de_fora())
    # O cadastro de aparelhos desfeito ou vindo da copia tambem.
    _porta_base.ao_mudar("aparelhos", lambda: _cadastro_de_fora())


# So a `paleta` (onde ficam os canais de cor): segundo o config.exemplo, nenhum
# modo do culto olha para ela, entao completar nao muda comando nenhum.
_CHAVES_DO_PATCH = ("paleta",)


def completar_grupos_de_luz(config, exemplo=None):
    """O config.yaml e de cada PC e nao vem na atualizacao. Os PCs da igreja
    ficaram com o grupos_de_luz antigo, sem `paleta` (os canais de cor), e a
    mesa de luz (/templo) desenhava a cortina so branca e o teto apagado
    (06/12/2026). Aqui o que FALTA num grupo vem do patch da igreja escrito no
    config.exemplo.yaml, so quando o grupo tem o mesmo nome e os MESMOS
    enderecos (bases). O que o PC ja tem nunca e trocado."""
    grupos = (config or {}).get("grupos_de_luz")
    if not isinstance(grupos, dict) or not grupos:
        return config
    if exemplo is None:
        try:
            with open(os.path.join(RAIZ, "config.exemplo.yaml"), "r", encoding="utf-8") as arq:
                exemplo = (yaml.safe_load(arq) or {}).get("grupos_de_luz") or {}
        except (OSError, yaml.YAMLError):
            return config
    completados = []
    for nome, grupo in grupos.items():
        modelo = exemplo.get(nome)
        if not isinstance(grupo, dict) or not isinstance(modelo, dict):
            continue
        if list(grupo.get("bases") or []) != list(modelo.get("bases") or []):
            continue
        faltam = [k for k in _CHAVES_DO_PATCH if k in modelo and k not in grupo]
        for k in faltam:
            grupo[k] = modelo[k]
        if faltam:
            completados.append("{} ({})".format(nome, ", ".join(faltam)))
    if completados:
        print("  [luz] grupos_de_luz completados pelo patch da igreja: " + "; ".join(completados))
    return config


# Cadastro de aparelhos (ponte/aparelhos.py): atual.json, rascunho e versoes.
_aparelhos = mod_aparelhos.Repositorio(os.path.join(DADOS, "aparelhos"), _doc("aparelhos"))


def _aplicar_ativo(cad):
    """Ativar sem reiniciar (spec §4.2): o config de base (de onde os ajustes
    da tela refazem o _config), o _config e o motor de movimento.

    No principal, as cenas de movimento (trajetos) sao montadas de novo com os
    grupos novos: o motor guardava as de antes, presas aos enderecos velhos.
    O PC do som recebe as dele pelo quadro, ja nos enderecos do principal."""
    mod_aparelhos.aplicar(_config_base["valor"], cad)
    mod_aparelhos.aplicar(_config, cad, _contexto.get("movimento"))
    _aparelhos_quadro.clear()
    if _contexto.get("seguidor") is None:
        try:
            _registrar_trajetos()
        except Exception as erro:
            print("[aviso] cenas de movimento não remontadas depois de ativar o cadastro: {}".format(erro))


def _cadastro_de_fora():
    """A Base mudou o cadastro de aparelhos por outro caminho (desfazer, copia
    do principal, Base do instalador): aplica como o Ativar. Aplicar de novo o
    que ja vale nao mexe no motor. Sem cadastro valido (desfeito o primeiro),
    os grupos do config.yaml so voltam ao reiniciar: aqui nada muda no ar."""
    if not _config_base["valor"]:
        return      # antes de a Ponte carregar o config, que ja le o cadastro
    lido = _porta_base.ler("aparelhos")
    if lido is None:
        return      # esta igreja ainda nao tem cadastro
    cadastro = mod_aparelhos.ativo_de(lido)
    if cadastro is None:
        print("[aviso] a Base ficou sem cadastro de aparelhos válido: vale ao reiniciar a Ponte")
        return
    _aplicar_ativo(cadastro)


def _receber_cadastro(cad):
    """O PC do som recebeu o cadastro do principal (spec §4.3): guarda a copia
    e aplica como o Ativar daqui. Copia recusada: False.

    O seguidor nasce dentro de montar_contexto, antes de main() pôr o
    _contexto no ar. Ate la o motor de movimento nao e alcancavel daqui e
    ficaria nos grupos velhos para sempre: recusa, e o seguidor tenta de novo
    em 30 s."""
    if _contexto.get("seguidor") is None:
        print("[seguidor] a Ponte ainda está abrindo: o cadastro do principal entra na próxima tentativa")
        return False
    return bool(_aparelhos.guardar_copia(cad) and (_aplicar_ativo(cad) or True))


def _cadastro_ativo(avisar=True):
    """O cadastro de aparelhos ativo deste PC, ou None. Um arquivo torto ou
    de versao desconhecida nunca derruba a Ponte: avisa e segue no mapa v3."""
    try:
        cadastro = _aparelhos.ativo()
    except Exception as erro:
        if avisar:
            print("[aviso] Cadastro de aparelhos ignorado ({}); seguindo no mapa v3.".format(erro))
        return None
    if avisar and cadastro is None and os.path.exists(os.path.join(DADOS, "aparelhos", "atual.json")):
        print("[aviso] Cadastro de aparelhos ignorado (arquivo inválido); seguindo no mapa v3.")
    return cadastro


def _config_sem_ajustes(lido, cadastro):
    """Do config.yaml lido ate o config de base (antes dos ajustes da tela)."""
    lido = mod_mapa_luz.adaptar_config(completar_grupos_de_luz(lido))
    # O cadastro de aparelhos ativo troca os grupos de mesmo id. O motor de
    # movimento ainda nao existe aqui: ele nasce dos grupos ja trocados.
    try:
        lido = mod_aparelhos.aplicar(lido, mod_aparelhos.ativo_de(cadastro))
    except Exception as erro:
        print("[aviso] Cadastro de aparelhos ignorado ({}); seguindo no mapa v3.".format(erro))
        lido = mod_aparelhos.aplicar(lido, None)
    # Simulacao/treino: nada que alcance luz, web ou YouTube de verdade.
    if os.environ.get("PONTE_SIMULAR") == "1":
        lido = mod_isolamento.isolar(lido)
    return lido


def _derivar_config(lido, ajustes, cadastro):
    """O _config que sai de um config.yaml lido, dos ajustes da tela e do
    cadastro de aparelhos: o mesmo caminho de carregar_config(), sem mexer
    em variavel global nem nos argumentos. A Base da igreja refaz o _config
    por aqui para provar que guarda tudo (ponte/base/conferir.py)."""
    base = _config_sem_ajustes(copy.deepcopy(lido or {}), copy.deepcopy(cadastro))
    return mod_ajustes.aplicar(base, ajustes or {})


def carregar_config():
    if not os.path.exists(CAMINHO_CONFIG):
        _morrer("Nao encontrei o config.yaml em:\n  {}".format(CAMINHO_CONFIG))
    try:
        with open(CAMINHO_CONFIG, "r", encoding="utf-8") as arquivo:
            lido = yaml.safe_load(arquivo) or {}
        lido = _config_sem_ajustes(lido, _cadastro_ativo())
        # Ajustes feitos pela tela (ponte/ajustes.py) por cima do arquivo,
        # sem reescrever o YAML comentado.
        _config_base["valor"] = lido
        return mod_ajustes.aplicar(lido, _ajustes.atuais())
    except yaml.YAMLError as erro:
        _morrer(
            "O config.yaml tem um erro de formatacao. Costuma ser indentacao\n"
            "ou dois-pontos faltando. Detalhe:\n\n{}".format(erro)
        )
    except OSError as erro:
        _morrer("Nao consegui ler o config.yaml ({})".format(erro))


# Musica ambiente aberta pela Ponte (passo `musica`, ponte/cues.py). A tecla
# do Windows e um ALTERNAR: pausar so manda a tecla se a Ponte abriu a musica.
_musica_ambiente = {"tocando": False, "endereco": None, "dia": None}


def _esquecer_musica_ambiente():
    """Culto novo ou volta para a preparacao: a Ponte esquece a
    musica que abriu. Sem isso, o Pos-culto deixava a marca e no culto seguinte
    o Pre-culto pulava a playlist e a Abertura podia DAR PLAY com a tecla."""
    _musica_ambiente.update(tocando=False, endereco=None, dia=None)


def _musica_ambiente_do_dia():
    """A marca de musica tocando so vale no dia em que foi posta."""
    hoje = _hoje_str()
    if _musica_ambiente.get("tocando") and _musica_ambiente.get("dia") not in (None, hoje):
        _esquecer_musica_ambiente()
    if not _musica_ambiente.get("tocando"):
        # Sem musica tocando a data acompanha o dia: o que tocar agora e de hoje.
        _musica_ambiente["dia"] = hoje


def montar_contexto(config):
    """Cria os clientes. Secao desligada ou mal configurada vira None.

    Cada sistema ganha DOIS clientes: um para as cues e outro, com tempo de
    espera curto, so para o status do painel.

    Nao e desperdicio, e o contrario. Com um cliente so, um teste de status
    pendurado segura a trava interna, e o operador que aperta um botao fica
    esperando o status terminar. Oito segundos de botao morto no meio de um
    culto. Separando, uma coisa nunca atrasa a outra.
    """
    contexto = {
        "obs": None, "obs_saude": None,
        "holyrics": None, "holyrics_saude": None,
        "luzes": None, "looks": {},
    }

    conf_obs = config.get("obs") or {}
    if conf_obs.get("ativo"):
        argumentos = (
            conf_obs.get("host", "127.0.0.1"),
            conf_obs.get("porta", 4455),
            conf_obs.get("senha", ""),
        )
        contexto["obs"] = ClienteOBS(*argumentos)
        # 3,5s e nao 2s de proposito. Uma conexao recusada leva ~2s pra voltar
        # no Windows; com timeout de 2s o teste de status corria com a recusa e
        # dizia "nao respondeu a tempo" enquanto a cue dizia "nao esta aberto".
        # Duas explicacoes pro mesmo problema, na mesma tela.
        contexto["obs_saude"] = ClienteOBS(*argumentos, timeout=3.5, tentativas=1)

    conf_holy = config.get("holyrics") or {}
    if conf_holy.get("ativo"):
        argumentos = (
            conf_holy.get("host", "127.0.0.1"),
            conf_holy.get("porta", 8091),
            conf_holy.get("token", ""),
        )
        contexto["holyrics"] = ClienteHolyrics(*argumentos)
        contexto["holyrics_saude"] = ClienteHolyrics(*argumentos, timeout=2.0)

    # O motor de movimento nasce antes do cliente de luz, porque o cliente
    # chama ele na hora de enviar cada quadro.
    try:
        contexto["movimento"] = mod_movimento.Movimento(
            config.get("grupos_de_luz") or {}, config.get("movimentos") or {}
        )
        # Os limites do SEGUIR sao sempre os DESTA maquina (ver movimento.py).
        conf_seguir = config.get("seguir") or {}
        contexto["movimento"].configurar_seguir(conf_seguir.get("cerca"),
                                                conf_seguir.get("velocidade"))
        # A caixinha "Transição suave", como ficou da ultima vez.
        contexto["movimento"].definir_suave(_luz_suave_gravada())
        # Os movimentos criados pela tela (06/12/2026).
        contexto["movimento"].definir_criados(_movimentos_criados_gravados())
        # As cenas de movimento (/movimentos, 19/12/2026).
        contexto["movimento"].definir_trajetos(_trajetos_para_motor(config.get("grupos_de_luz") or {}))
    except Exception as erro:
        print("[aviso] movimento desligado: {}".format(erro))
        contexto["movimento"] = None

    # O beam (HB 230 7R) entra por cima do movimento, so nos canais dele. O
    # motor roda em quem manda a luz; o Controle, em quem tem a tela.
    mod_beam.configurar(config.get("beam"))
    contexto["beam_motor"] = mod_beam.MotorBeam()
    contexto["beam_fio_antigo"] = mod_beam.MotorBeam()     # ver _beam_no_quadro
    contexto["beam"] = None if (config.get("seguidor") or {}).get("ativo") else mod_beam.Controle(
        os.path.join(DADOS, "_beam.json"), contexto["beam_motor"], documento=_doc("beam"))
    contexto["beam_da_cena"] = _beam_da_cena
    try:
        contexto["luzes"] = mod_luzes.montar(
            config.get("luzes") or {}, modulador=mod_beam.Saida(contexto.get("movimento"), contexto["beam_motor"])
        )
    except Exception as erro:
        # Config de luz ruim nao pode impedir o culto de usar OBS e Holyrics.
        print("[aviso] luzes desligadas: {}".format(erro))

    # O SEGUIDOR e a outra metade do modo agente, e so roda na maquina que
    # ALCANCA a luz. Ela vai buscar o quadro na ponte que conduz o culto e
    # aplica aqui. Ver ponte/seguidor.py para o porque do sentido invertido.
    conf_seg = config.get("seguidor") or {}
    contexto["seguidor"] = None
    if conf_seg.get("ativo") and contexto.get("luzes") is not None:
        try:
            contexto["seguidor"] = mod_seguidor.Seguidor(
                conf_seg["url"],
                contexto["luzes"],
                movimento=contexto.get("movimento"),
                intervalo=float(conf_seg.get("intervalo", 0.25)),
                saneamento=conf_seg.get("saneamento") or {},
                beam=contexto["beam_motor"],
                # Segue o cadastro de aparelhos do principal (spec §4.3): guarda
                # a copia e aplica como o Ativar daqui. Copia recusada: False.
                aparelhos=__import__("types").SimpleNamespace(hash=mod_mapa_luz.hash_em_uso, receber=_receber_cadastro),
            )
            # Se apresenta ao principal (nome, papel, versao), como os outros pedidos.
            contexto["seguidor"].apresentar = lambda: {
                "X-Ponte-Maquina": __import__("urllib.parse").parse.quote(_maquina.get("nome") or "PC do som"),
                "X-Ponte-Papel": _maquina.get("papel") or "som",
                "X-Ponte-Versao": _atualizacao.get("aqui") or ""}
            contexto["seguidor"].comecar()
            print("[seguidor] buscando o quadro em {}".format(conf_seg["url"]))
        except Exception as erro:
            print("[aviso] seguidor desligado: {}".format(erro))
    elif conf_seg.get("ativo"):
        print("[aviso] seguidor pedido mas as luzes estao desligadas")

    # UM CLIENTE DE YOUTUBE POR CANAL. Nao e exagero: o Google amarra o
    # consentimento a um canal, entao canais diferentes sao autorizacoes
    # diferentes, com arquivos de token diferentes. Nas sextas a igreja
    # transmite noutro canal, e era isso que exigia o desenho assim.
    contexto["youtube"] = {}
    conf_yt = config.get("youtube") or {}
    if conf_yt.get("ativo"):
        credencial = os.path.join(RAIZ, conf_yt.get("credencial", "_google_oauth.json"))
        destino = conf_yt.get("redirect_uri", "http://localhost:8765/")
        for canal in conf_yt.get("canais") or []:
            if not isinstance(canal, dict) or not canal.get("id"):
                print("[aviso] um canal de youtube sem 'id' foi ignorado")
                continue
            contexto["youtube"][str(canal["id"])] = {
                "nome": canal.get("nome", canal["id"]),
                "cliente": mod_youtube.ClienteYouTube(
                    credencial,
                    os.path.join(RAIZ, canal.get("token",
                                                 "_youtube_token_{}.json".format(canal["id"]))),
                    redirect_uri=destino,
                ),
            }

    # As looks do config.yaml sao a base; as desenhadas na mesa de teste
    # entram por cima. Quem salvou uma look chamada "louvor" na mesa quis
    # dizer que a de agora e aquela, nao a que alguem escreveu em outubro.
    contexto["looks"] = dict(config.get("looks") or {})
    try:
        contexto["looks"].update(mod_mesa.carregar_looks())
    except mod_mesa.ErroMesa as erro:
        print("[aviso] looks salvas ignoradas: {}".format(erro))
    # Passo "som" das acoes dos momentos: acao de mesa pelo id, neste PC ou no
    # PC do som (som.dono, repasse com chave). Ver _som_executar_acao.
    contexto["som_acao"] = lambda ident, autor: _som_executar_acao(ident, autor)
    # Passos dos momentos automaticos (ponte/cues.py): vagas do Plano do dia,
    # midia no telao, tela preta e a tecla de musica. Na simulacao, sem tecla.
    contexto["vaga"] = lambda vaga_id: _plano.vaga(vaga_id)
    contexto["projetar_midia"] = lambda tipo, ref, loop, contagem: _projetar_midia(tipo, ref, loop, contagem)
    # Culto montado (20/12/2026): midia por link (baixada antes) e movimento de luz salvo.
    contexto["midia_do_link"] = lambda link, de: _midia_do_link(link, de)
    contexto["movimento_salvo"] = lambda ident: _tocar_movimento_do_culto(ident)
    contexto["tela_preta"] = _tela_preta
    # Midias ao vivo (ponte/midias_ao_vivo.py): audio no tocador do PC e o
    # volume do video do telao, para a acao "midia" do culto montado.
    contexto["tocar_audio"] = mod_midias_ao_vivo.tocar_audio
    contexto["volume_do_telao"] = mod_midias_ao_vivo.volume_do_telao
    contexto["parar_audios"] = mod_midias_ao_vivo.parar_audios
    contexto["tecla_play_pause"] = None if SIMULAR else (
        lambda: mod_sistema.tecla_play_pause(bool(_config.get("_isolado"))))
    contexto["musica_ambiente"] = _musica_ambiente
    # As luzes do templo (Tuya, liga/desliga; ponte/luzes_templo.py). Passo
    # "templo" das cues e parte "templo" da cena do teatro usam so aplicar() e
    # ids(). Falha ao montar nao pode derrubar o culto: vira None.
    contexto["luzes_templo"] = _montar_luzes_templo(config)
    # A camera PTZ (passo "camera": seguir o pastor e presets). Montada no
    # main(), so no PC principal; aqui so a porta para as cues.
    contexto["camera"] = _CameraDasCues()
    return contexto


class _CameraDasCues:
    """O que o passo "camera" das cues ve: ligar o seguir e ir a um preset."""

    def disponivel(self):
        return _pecas.get("camera") is not None

    def seguir(self, ligar):
        _camera_seguir(ligar)

    def preset(self, numero):
        camera = _pecas.get("camera")
        if camera is None:
            raise mod_camera.ErroCamera("sem câmera PTZ neste PC")
        camera.camera.ir_preset(int(numero))


def _montar_luzes_templo(config):
    """Simulacao/treino/isolado: driver SIMULADO (memoria), sem ler as
    credenciais do Smart Life nem falar com a nuvem. Fora disso, o driver que o
    luzes_templo.json do PC escolher."""
    try:
        simulado = bool(os.environ.get("PONTE_SIMULAR") == "1" or (config or {}).get("_isolado"))
        if simulado:
            return mod_luzes_templo.LuzesTemplo(
                DADOS, fabrica_driver=lambda nome, conf: mod_luzes_templo.DriverSimulado())
        return mod_luzes_templo.LuzesTemplo(DADOS)
    except Exception as erro:
        print("[aviso] luzes do templo desligadas: {}".format(erro))
        return None


def indexar_cues(config):
    indice = {}
    for cue in config.get("cues") or []:
        if not isinstance(cue, dict) or not cue.get("id"):
            print("[aviso] uma cue sem 'id' foi ignorada")
            continue
        indice[str(cue["id"])] = cue
    if not indice:
        print("[aviso] nenhuma cue valida no config.yaml — o painel vai abrir vazio")
    return indice


# -- rotas -------------------------------------------------------------------


@app.get("/")
def painel():
    """No PC principal, o painel do operador (redesenho, 29/11/2026). O painel
    ao vivo de antes continua em /painel-ao-vivo e o mais antigo em
    /painel-antigo, para o domingo em que este der problema. Num PC
    secundario (notebook, PC do som) a raiz continua sendo o painel ao vivo."""
    if _maquina.get("principal") is None:
        return send_from_directory(RAIZ, "operador.html")
    return send_from_directory(RAIZ, "ao-vivo.html")


@app.get("/painel-ao-vivo")
def painel_ao_vivo():
    return send_from_directory(RAIZ, "ao-vivo.html")


@app.get("/painel-antigo")
def painel_antigo():
    return send_from_directory(RAIZ, "painel.html")


@app.get("/ao-vivo.css")
def ao_vivo_css():
    return send_from_directory(RAIZ, "ao-vivo.css")


@app.get("/ao-vivo.js")
def ao_vivo_js():
    return send_from_directory(RAIZ, "ao-vivo.js")


@app.get("/api/cues")
def listar_cues():
    return jsonify(
        [
            {
                "id": cue["id"],
                "nome": cue.get("nome", cue["id"]),
                "cor": cue.get("cor", "#334155"),
                "confirmar": bool(cue.get("confirmar")),
            }
            for cue in _cues_por_id.values()
        ]
    )


@app.post("/api/cue/<cue_id>")
def rodar_cue(cue_id):
    cue = _cues_por_id.get(cue_id)
    if cue is None:
        return jsonify({"erro": "cue '{}' nao existe".format(cue_id)}), 404

    # NAO bloqueia esperando a trava: recusa na hora com 409.
    #
    # Antes isso era `with _tranca_de_cue:`, que ENFILEIRA o clique em vez de
    # recusar. Com o OBS morto, uma cue de quatro passos leva ~30s segurando a
    # trava; nesse intervalo cada clique nao falha — espera e dispara depois.
    # O operador, vendo nada acontecer, clica de novo. E de novo. Meio minuto
    # depois tres cues disparam em sequencia e ninguem entende por que.
    #
    # Recusar na hora e honesto: o painel mostra "ja esta rodando" e a pessoa
    # sabe que o sistema a ouviu.
    if not _tranca_de_cue.acquire(blocking=False):
        return jsonify({
            "erro": "uma cue ja esta rodando",
            "ocupado": True,
        }), 409
    # Os passos criticos (transmissao, gravacao, apagar a luz) so rodam em
    # cue com `confirmar: true` E pedido com {"confirmado": true}. Nenhuma tela
    # usa mais esta rota (o painel antigo vai por /api/painel/acao).
    dados = request.get_json(silent=True)
    confirmado = isinstance(dados, dict) and dados.get("confirmado") is True
    try:
        pronta, aviso = _sem_luz(cue), None
        if not (confirmado and cue.get("confirmar") is True):
            pronta, aviso = _sem_criticos(pronta)
        resultados = executar(pronta, _contexto)
    finally:
        _tranca_de_cue.release()

    return jsonify(
        {
            "id": cue_id,
            "nome": cue.get("nome", cue_id),
            "passos": resultados,
            "tudo_ok": all(p["estado"] != "erro" for p in resultados),
            "aviso": aviso,
        }
    )


# ---------------------------------------------------------------------------
#  ORDEM DE CULTO
#
#  Uma ordem e uma lista de ids de cue. O que a ponte guarda e onde o operador
#  esta nessa lista — e isso mora no SERVIDOR, nao no navegador. E o que faz
#  recarregar a pagina nao perder o lugar, e o que faz o celular e o PC verem
#  a mesma coisa.
# ---------------------------------------------------------------------------
_ordem = {"id": None, "nome": None, "momentos": [], "atual": None, "versao": 0,
          # momento -> instante em que o operador entrou nele. E o que deixa o
          # painel dizer "2 min atrasado" e quanto falta do momento atual.
          "entradas": {}}
_tranca_ordem = threading.Lock()
CAMINHO_PONTEIRO = os.path.join(DADOS, "_ordem_atual.json")


def indexar_ordens(config):
    """Indexa as ordens, avisando sobre id de cue que nao existe."""
    indice = {}
    for ordem in config.get("ordens") or []:
        if not isinstance(ordem, dict) or not ordem.get("id"):
            print("[aviso] uma ordem sem 'id' foi ignorada")
            continue
        momentos = [str(m) for m in (ordem.get("momentos") or [])]
        faltando = [m for m in momentos if m not in _cues_por_id]
        if faltando:
            print("[aviso] ordem '{}' cita cue que nao existe: {}".format(
                ordem["id"], ", ".join(faltando)))
        indice[str(ordem["id"])] = {
            "id": str(ordem["id"]),
            "nome": ordem.get("nome", ordem["id"]),
            "momentos": [m for m in momentos if m in _cues_por_id],
        }
    return indice


def _salvar_ponteiro():
    """Grava onde o culto parou. Best-effort: falhar aqui nao pode atrapalhar.

    Existe porque, se a ponte morrer no meio do culto, o voluntario nao sabe
    recuperar o lugar sozinho.
    """
    # O ponteiro foi para outro momento (por qualquer caminho): a pergunta e o
    # Desfazer do momento tocado antes deixam de valer.
    pendente = _momento_pendente["valor"]
    if pendente is not None:
        atual = _ordem.get("atual")
        momentos = _ordem.get("momentos") or []
        if atual is None or not 0 <= atual < len(momentos) or momentos[atual] != pendente["momento"]:
            _momento_pendente["valor"] = None
    try:
        with open(CAMINHO_PONTEIRO, "w", encoding="utf-8") as arquivo:
            json.dump({"ordem": _ordem["id"], "atual": _ordem["atual"],
                       "entradas": _ordem.get("entradas") or {}}, arquivo)
    except Exception:
        pass


def _carregar_ordem(ordem_id, atual=None):
    """Troca a ordem ativa. Chamar sob _tranca_ordem."""
    ordem = _ordens_por_id.get(ordem_id)
    if ordem is None:
        return False
    _ordem.update({
        "id": ordem["id"],
        "nome": ordem["nome"],
        "momentos": list(ordem["momentos"]),
        "atual": atual,
        "versao": _ordem["versao"] + 1,
        "entradas": {},
    })
    # Trocar ou recomecar a ordem e comecar outro culto: o link do celular do
    # pregador valia so para o anterior.
    if _pecas.get("palavra") is not None:
        _pecas["palavra"].encerrar_link()
    if _pecas.get("musico") is not None:
        _pecas["musico"].link.encerrar()
    return True


def _retrato_da_ordem():
    """Como a ordem aparece para quem pergunta. Chamar sob _tranca_ordem."""
    atual = _ordem["atual"]
    momentos = _ordem["momentos"]
    return {
        "id": _ordem["id"],
        "nome": _ordem["nome"],
        "versao": _ordem["versao"],
        "atual": atual,
        "atual_id": momentos[atual] if atual is not None and atual < len(momentos) else None,
        "proximo_id": momentos[atual + 1] if atual is not None and atual + 1 < len(momentos)
                      else (momentos[0] if atual is None and momentos else None),
        "momentos": [
            {
                "id": m,
                "nome": _cues_por_id.get(m, {}).get("nome", m),
                "cor": _cues_por_id.get(m, {}).get("cor", "#334155"),
                "confirmar": bool(_cues_por_id.get(m, {}).get("confirmar")),
            }
            for m in momentos
        ],
    }


def _transicionar(indice_alvo, versao_cliente=None, confirmado_no_painel=False):
    """Move o ponteiro e dispara o momento. Devolve (corpo, codigo_http).

    ORDEM DAS TRAVAS, e so se erra uma vez:
      1. _tranca_de_cue SEM bloquear  (recusa se ja ha cue rodando)
      2. sob _tranca_ordem: valida e GRAVA o ponteiro
      3. solta _tranca_ordem
      4. executa os passos
      5. solta _tranca_de_cue
    Nunca segurar _tranca_ordem atravessando executar(): um momento contra um
    OBS morto leva dezenas de segundos, e nesse intervalo ninguem conseguiria
    nem LER onde o culto esta.
    """
    if not _tranca_de_cue.acquire(blocking=False):
        with _tranca_ordem:
            return {"erro": "uma cue ja esta rodando", "ocupado": True,
                    "ordem": _retrato_da_ordem()}, 409
    try:
        with _tranca_ordem:
            momentos = _ordem["momentos"]
            if not momentos:
                return {"erro": "nenhuma ordem carregada"}, 409
            if versao_cliente is not None and versao_cliente != _ordem["versao"]:
                # Outro operador mexeu entre a leitura e o clique.
                return {"erro": "a ordem mudou enquanto voce decidia",
                        "conflito": True, "ordem": _retrato_da_ordem()}, 409
            if not 0 <= indice_alvo < len(momentos):
                return {"erro": "momento fora da ordem",
                        "ordem": _retrato_da_ordem()}, 400

            # O ponteiro e gravado ANTES de executar, de proposito: ele diz
            # onde o operador esta no culto, nao o que o hardware confirmou.
            _ordem["atual"] = indice_alvo
            _ordem["versao"] += 1
            momento_id = momentos[indice_alvo]
            _ordem.setdefault("entradas", {})[momento_id] = time.time()
            retrato = _retrato_da_ordem()

        _salvar_ponteiro()
        if _ao_vivo["valor"] is not None:
            try:
                _ao_vivo["valor"].momento_mudou(momento_id)
            except Exception as erro:
                print("  [painel] nao consegui encerrar o louvor: {}".format(erro))
        cue = _cues_por_id.get(momento_id) or {}
        # Os passos criticos so rodam se alguem confirmou: no painel antigo, a
        # cue com `confirmar: true` ja perguntou (confirmado_no_painel). Roteiro
        # e pedido pela web nunca rodam criticos (so o /operador pergunta).
        pronta, aviso = _sem_luz(cue), None
        if not (confirmado_no_painel and cue.get("confirmar") is True):
            pronta, aviso = _sem_criticos(pronta)
        _parar_audios_dos_momentos()
        resultados = executar(pronta, _contexto)
    finally:
        _tranca_de_cue.release()

    return {
        "id": momento_id,
        "nome": cue.get("nome", momento_id),
        "passos": resultados,
        "tudo_ok": all(p["estado"] != "erro" for p in resultados),
        "aviso": aviso,
        "ordem": retrato,
    }, 200


def _sem_criticos(cue):
    """(cue sem os passos criticos, aviso do que ficou de fora ou None)."""
    if not isinstance(cue, dict):
        return cue, None
    normais, criticos = mod_momentos.separar(cue.get("passos") or [])
    if not criticos:
        return cue, None
    avisos = []
    if any(isinstance(p, dict) and "obs" in p for p in criticos):
        avisos.append("transmissão/gravação ficam no botão próprio")
    if any(isinstance(p, dict) and "luzes" in p for p in criticos):
        avisos.append("apagar a luz fica no botão da luz")
    return dict(cue, passos=normais), "; ".join(avisos)


def _com_aviso(detalhe, aviso):
    return detalhe + "; " + aviso if aviso else detalhe


@app.get("/api/ordens")
def listar_ordens():
    with _tranca_ordem:
        atual = _retrato_da_ordem()
    return jsonify({
        "carregada": atual,
        "disponiveis": [
            {"id": o["id"], "nome": o["nome"], "quantos": len(o["momentos"])}
            for o in _ordens_por_id.values()
        ],
    })


@app.post("/api/ordem/carregar/<ordem_id>")
def carregar_ordem_rota(ordem_id):
    with _tranca_ordem:
        if not _carregar_ordem(ordem_id):
            return jsonify({"erro": "ordem '{}' nao existe".format(ordem_id)}), 404
        retrato = _retrato_da_ordem()
    _salvar_ponteiro()
    return jsonify({"ordem": retrato})


@app.post("/api/ordem/ir/<momento_id>")
def ir_para_momento(momento_id):
    """Rota PRIMARIA. Alvo absoluto: clicar duas vezes leva ao mesmo lugar."""
    dados = request.get_json(silent=True) or {}
    with _tranca_ordem:
        try:
            indice = _ordem["momentos"].index(momento_id)
        except ValueError:
            return jsonify({"erro": "'{}' nao esta na ordem carregada".format(
                momento_id)}), 404
    corpo, codigo = _transicionar(indice, dados.get("versao"), confirmado_no_painel=True)
    return jsonify(corpo), codigo


@app.post("/api/ordem/proximo")
def proximo_momento():
    dados = request.get_json(silent=True) or {}
    with _tranca_ordem:
        atual = _ordem["atual"]
        alvo = 0 if atual is None else atual + 1
        if alvo >= len(_ordem["momentos"]):
            return jsonify({"erro": "a ordem ja terminou",
                            "ordem": _retrato_da_ordem()}), 409
    corpo, codigo = _transicionar(alvo, dados.get("versao"))
    return jsonify(corpo), codigo


@app.post("/api/ordem/anterior")
def momento_anterior():
    dados = request.get_json(silent=True) or {}
    with _tranca_ordem:
        atual = _ordem["atual"]
        if atual is None or atual == 0:
            return jsonify({"erro": "ja esta no comeco",
                            "ordem": _retrato_da_ordem()}), 409
        alvo = atual - 1
    corpo, codigo = _transicionar(alvo, dados.get("versao"))
    return jsonify(corpo), codigo


@app.get("/api/status")
def status():
    sistemas = []

    # Sempre pelos clientes de saude: o painel pergunta de 15 em 15 segundos,
    # e isso nunca pode atrasar um botao.
    if _contexto.get("obs_saude") is None:
        sistemas.append(_sistema("OBS", "desligado", "ativo: false no config.yaml"))
    else:
        try:
            versao = _contexto["obs_saude"].versao()
            sistemas.append(
                _sistema("OBS", "ok", "versao {}".format(versao.get("obsVersion", "?")))
            )
        except Exception as erro:
            sistemas.append(_sistema("OBS", "erro", str(erro)))

    conf_holy = _config.get("holyrics") or {}
    if _contexto.get("holyrics_saude") is None:
        sistemas.append(
            _sistema("Holyrics", "desligado", "ativo: false no config.yaml")
        )
    else:
        acao = conf_holy.get("acao_de_teste") or "GetCurrentPresentation"
        try:
            _contexto["holyrics_saude"].pedir(acao)
            sistemas.append(_sistema("Holyrics", "ok", "respondeu a {}".format(acao)))
        except Exception as erro:
            sistemas.append(_sistema("Holyrics", "erro", str(erro)))

    # Na maquina que SEGUE, o que importa saber nao e "o Art-Net esta
    # saindo?" — e "eu ainda estou ouvindo a ponte que conduz o culto?". Se
    # ela some, a luz fica congelada no ultimo quadro e ninguem percebe sem
    # isto aqui.
    seg = _contexto.get("seguidor")
    if seg is not None:
        r = seg.retrato()
        if r["ligado"]:
            sistemas.append(_sistema(
                "Seguidor", "ok",
                "ouvindo a ponte do culto — modo {}".format(r.get("modo") or "parado")))
        else:
            sistemas.append(_sistema(
                "Seguidor", "erro",
                "perdi a ponte do culto: {}".format(r.get("erro") or "sem resposta")))

    if _contexto.get("luzes") is None:
        sistemas.append(_sistema("Luzes", "desligado", "driver: nenhum"))
    else:
        # Art-Net nao tem resposta: so da pra dizer para onde esta mandando.
        sistemas.append(
            _sistema("Luzes", "enviando", _contexto["luzes"].descrever())
        )

    return jsonify(sistemas)


# Estado ao vivo: o que esta no ar AGORA, nos dois programas.
#
# Um painel que so dispara comando e nao mostra nada deixa quem opera no
# escuro: ele clica e torce. Com o estado na tela, a pessoa ve a consequencia
# do que fez, e percebe quando alguem mexeu por outro caminho.
#
# Fica num cache alimentado por uma thread de fundo, nunca lido sob demanda.
# Assim a tela responde na hora, e uma consulta lenta ao OBS nunca segura o
# navegador nem concorre com uma cue.
_estado = {"holyrics": None, "obs": None, "em": None}
_tranca_estado = threading.Lock()
PAUSA_ESTADO = 3.0


def _ler_estado_holyrics():
    cliente = _contexto.get("holyrics_saude")
    if cliente is None:
        return None
    try:
        atual = cliente.pedir("GetCurrentPresentation").get("data")
    except Exception:
        return None
    dados = {"preta": None, "alerta": None}
    try:
        dados["preta"] = bool(cliente.pedir("GetF10").get("data"))
    except Exception:
        pass
    try:
        # O Alerta do Holyrics: a faixa embaixo da tela. E nele que mora o Pix
        # do ofertorio.
        alerta = cliente.pedir("GetAlert").get("data") or {}
        dados["alerta"] = {"mostrando": bool(alerta.get("show")),
                           "tem_texto": bool(str(alerta.get("text") or "").strip())}
        # O aviso da Ponte esta na tarja (e nao o Pix)? A tela troca o botao.
        tarja = _aviso_na_tarja.get("texto")
        if tarja and str(alerta.get("text") or "").strip() == tarja.strip() and alerta.get("show"):
            dados["alerta"]["aviso"] = tarja
    except Exception:
        pass
    if not atual:
        dados["vazio"] = True
        return dados
    dados.update({
        "vazio": False,
        "tipo": atual.get("type"),
        "nome": atual.get("name") or "",
        "slide": atual.get("slide_number"),
        "total": atual.get("total_slides"),
    })
    return dados


def _ler_estado_obs():
    cliente = _contexto.get("obs_saude")
    if cliente is None:
        return None
    try:
        cenas = cliente.pedir("GetSceneList")
        gravacao = cliente.pedir("GetRecordStatus")
        transmissao = cliente.pedir("GetStreamStatus")
    except Exception:
        return None
    dados = {
        "no_ar": cenas.get("currentProgramSceneName"),
        "preview": cenas.get("currentPreviewSceneName"),
        "gravando": bool(gravacao.get("outputActive")),
        "transmitindo": bool(transmissao.get("outputActive")),
        "tempo_ms": transmissao.get("outputDuration") if transmissao.get("outputActive") else None,
        # O OBS lista as cenas de baixo para cima; a tela mostra como no OBS.
        "cenas": [c.get("sceneName") for c in reversed(cenas.get("scenes") or [])
                  if c.get("sceneName")],
        "gravacao_ms": gravacao.get("outputDuration") if gravacao.get("outputActive") else None,
        "disco_mb": None,
    }
    try:
        # Separado de proposito: se esta chamada falhar numa versao do OBS,
        # a tela perde so o espaco no disco, nao o estado inteiro.
        dados["disco_mb"] = cliente.pedir("GetStats").get("availableDiskSpace")
    except Exception:
        pass
    try:
        _saude_do_envio.ler(
            time.time(), dados["transmitindo"],
            perdidos=transmissao.get("outputSkippedFrames"),
            total=transmissao.get("outputTotalFrames"),
            bytes_=transmissao.get("outputBytes"),
            congestao=transmissao.get("outputCongestion"),
            reconectando=transmissao.get("outputReconnecting"))
    except Exception:
        pass
    return dados


def _atualizar_estado():
    """Roda sozinha, de fundo, enquanto a ponte estiver no ar."""
    while True:
        try:
            novo = {
                "holyrics": _ler_estado_holyrics(),
                "obs": _ler_estado_obs(),
                "em": time.strftime("%H:%M:%S"),
            }
            with _tranca_estado:
                _estado.update(novo)
            if _ao_vivo["valor"] is not None:
                _ao_vivo["valor"].vigiar_viradas(_sistemas_do_painel())
        except Exception:
            # Esta thread nao pode morrer: se ela cair, o painel congela
            # mostrando um estado velho como se fosse atual, que e pior que
            # nao mostrar nada.
            pass
        time.sleep(PAUSA_ESTADO)


@app.get("/api/estado")
def estado():
    # A ordem entra AQUI, e nao numa rota propria: o painel ja consulta este
    # endereco a cada 3 segundos, e "em que momento o culto esta" e a mesma
    # preocupacao que ele ja serve. Um quarto poller seria desperdicio.
    with _tranca_estado:
        corpo = dict(_estado)
    with _tranca_ordem:
        corpo["ordem"] = _retrato_da_ordem()
    corpo["retorno_tv"] = _vigia["valor"].retrato() if _vigia["valor"] else None
    return jsonify(corpo)


@app.get("/api/cenas-obs")
def cenas_obs():
    """Lista as cenas do OBS — util pra preencher o config.yaml sem errar nome."""
    if _contexto.get("obs") is None:
        return jsonify({"erro": "OBS desligado no config.yaml"}), 400
    try:
        return jsonify({"cenas": _contexto["obs"].cenas()})
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 502


# -- mesa de teste de luz ----------------------------------------------------
#
# Serve pra DESENHAR look, que e uma coisa diferente de rodar cue. Desenhar e
# mexer e olhar: arrasta o fader, a luz responde, decide. Por isso estas rotas
# mandam Art-Net na hora, sem passar pelo motor de cues e sem a trava de cue —
# ela existe pra impedir duas cues ao mesmo tempo, e aqui nao ha cue nenhuma.
#
# Se uma cue rodar enquanto alguem mexe na mesa, as duas escrevem no mesmo
# quadro DMX e a ultima vence. E o comportamento certo, e e o mesmo de uma
# mesa de luz fisica — mas e bom saber antes de achar que a mesa "perdeu" o
# valor.


@app.get("/louvor")
def pagina_louvor():
    """O nivel 2: durante o louvor, quem conduz e a musica.

    POR ENQUANTO E SIMULACAO, e a pagina diz isso em letras grandes. Falta
    uma peca so para virar real: algo que diga onde a musica esta AGORA.
    Hoje o playback roda num iPad, que nao conta isso para ninguem.
    """
    return send_from_directory(RAIZ, "louvor.html")


@app.get("/api/louvores")
def listar_louvores():
    return jsonify({"louvores": _config.get("louvores") or []})


# As secoes de uma musica NAO precisam ser inventadas: a banda ja as escreve.
# Descoberto em 08/11 lendo os slides do acervo — eles vem com marcadores no
# proprio texto, em linhas que comecam com "//":
#
#   //Solo: masculino      //Todos: unissono      //instrumental...
#   //cai a cancao...      //sobe a voz...        //marcacao mais alta
#
# Sao anotacoes de quem canta, para quem canta. Usar isso em vez de uma
# divisao minha tem tres vantagens, e a terceira e a que importa: os nomes
# sao os que a banda USA, a divisao ja esta certa, e ninguem precisa manter
# uma segunda lista em lugar nenhum. Quando a banda muda o arranjo, a
# estrutura muda junto, sozinha.
MARCADOR = "//"


def _secoes_dos_slides(slides):
    """Agrupa os slides em secoes, usando os marcadores // como fronteira.

    Um slide que comeca com marcador abre secao nova; os seguintes, sem
    marcador, continuam nela. Slides antes do primeiro marcador viram uma
    secao "Inicio", para nenhuma letra ficar orfa.
    """
    secoes = []
    for indice, slide in enumerate(slides):
        texto = (slide.get("text") or "").strip()
        primeira = texto.split("\n", 1)[0].strip()
        if primeira.startswith(MARCADOR):
            nome = primeira[len(MARCADOR):].strip().rstrip(".").strip()
            secoes.append({"nome": nome or "parte", "slide": indice, "slides": 1})
        elif secoes:
            secoes[-1]["slides"] += 1
        else:
            secoes.append({"nome": "Início", "slide": indice, "slides": 1})
    return secoes


@app.get("/api/louvor/musica/<identificador>")
def louvor_musica(identificador):
    """A estrutura REAL de uma musica, lida do Holyrics."""
    cliente = _contexto.get("holyrics")
    if cliente is None:
        return jsonify({"erro": "Holyrics desligado no config.yaml"}), 400
    try:
        corpo = cliente.pedir("GetSong", {"id": str(identificador)})
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 502

    # O cliente devolve o ENVELOPE do Holyrics ({"status": ..., "data": ...}),
    # nao o conteudo. Procurar "slides" na raiz devolvia vazio, e o 404 que
    # saia daqui parecia "musica sem slides" quando na verdade era eu olhando
    # no lugar errado. Aceita os dois formatos, para o dia em que o cliente
    # passar a desembrulhar.
    dados = corpo.get("data") if isinstance(corpo, dict) and "data" in corpo else corpo
    dados = dados or {}

    slides = dados.get("slides") or []
    if not slides:
        return jsonify({"erro": "essa musica nao tem slides no Holyrics"}), 404

    return jsonify({
        "id": str(identificador),
        "titulo": dados.get("title"),
        "bpm": dados.get("bpm"),
        "total_slides": len(slides),
        "secoes": _secoes_dos_slides(slides),
    })


@app.post("/api/louvor/mostrar/<identificador>")
def louvor_mostrar(identificador):
    """Poe a musica no telao."""
    cliente = _contexto.get("holyrics")
    if cliente is None:
        return jsonify({"erro": "Holyrics desligado no config.yaml"}), 400
    try:
        cliente.pedir("ShowLyrics", {"id": str(identificador)})
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 502
    return jsonify({"mostrando": str(identificador)})


@app.post("/api/louvor/slide/<int:indice>")
def louvor_slide(indice):
    """Salta para um slide da apresentacao que esta no ar."""
    cliente = _contexto.get("holyrics")
    if cliente is None:
        return jsonify({"erro": "Holyrics desligado no config.yaml"}), 400
    try:
        cliente.pedir("ActionGoToIndex", {"index": int(indice)})
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 502
    return jsonify({"slide": int(indice)})


# -- o relogio da musica -----------------------------------------------------
#
# ISTO SUBSTITUI UM MODELO ERRADO, e vale ficar escrito porque a tentacao de
# voltar ao errado e grande: a primeira versao calculava a linha do tempo a
# partir do BPM, multiplicando compassos por segundos-por-compasso. Parece
# certo e e falso, porque gravacao moderna de louvor VARIA DE ANDAMENTO — o
# proprio MultiTracks avisa isso nas musicas que olhamos em 09/11 e recomenda
# usar o click que vem no pacote.
#
# Entao o relogio nao e um cronometro nosso: e o AUDIO. Quem manda no tempo e
# o `currentTime` do arquivo que esta tocando, e cada secao guarda o SEGUNDO
# em que entra naquela gravacao. Isso funciona com musica que varia e com
# musica que nao varia, e e o unico modelo que sobrevive ao VS de verdade
# chegar — troca-se o arquivo, remarcam-se os segundos, nada de codigo muda.

EXTENSOES_DE_AUDIO = {".wav", ".mp3", ".ogg", ".m4a", ".flac"}
CAMINHO_MARCAS = os.path.join(DADOS, "_marcas_louvor.json")
CAMINHO_SEGUIR = os.path.join(DADOS, "_seguir_calibracao.json")
# Se o Seguir esta ligado neste PC (o botao do painel). Vale depois de religar.
CAMINHO_SEGUIR_LIGADO = os.path.join(DADOS, "_seguir.json")
# A caixinha "Transição suave" do cartao da Luz. Vale depois de religar.
CAMINHO_LUZ_SUAVE = os.path.join(DADOS, "_luz_suave.json")

# Alicerce, passo B: os documentos que este arquivo grava direto (luzes, palco
# e culto) leem e gravam pela porta (_ler_doc/_gravar_doc). Falha ao gravar
# chega como OSError ou ErroDaBase, e nada muda. No modo arquivo o arquivo sai
# igual ao de antes: quando o json.dump de antes nao era o da porta
# (ensure_ascii=False, sem recuo), _escrever_como_antes o repete.
_FALHA_AO_GRAVAR = (OSError, mod_base_porta.ErroDaBase) if mod_base_porta is not None else (OSError,)


def _escrever_como_antes(nome, **opcoes):
    """O arquivo do documento `nome` gravado com as `opcoes` do json.dump de
    antes (no modo arquivo e no espelho)."""
    def escrever(caminho, dados):
        provisorio = caminho + ".tmp"
        with open(provisorio, "w", encoding="utf-8") as arq:
            json.dump(dados, arq, **opcoes)
        os.replace(provisorio, caminho)
    if _porta_base is not None:
        _porta_base.escritor(nome, escrever)


def _luz_suave_gravada():
    dados = _ler_doc("luz_suave", CAMINHO_LUZ_SUAVE)
    if not isinstance(dados, dict):
        # Sem escolha gravada: SUAVE ligada de fabrica (06/12/2026). Trocar
        # de movimento sem esmaecer da um tranco visivel no palco.
        return True
    return bool(dados.get("ligada"))


def _luz_suave_de_fora():
    """A Base mudou a Transicao suave por outro caminho: o motor fica sabendo."""
    motor = _contexto.get("movimento")
    if motor is not None:
        motor.definir_suave(_luz_suave_gravada())


if _porta_base is not None:
    _porta_base.ao_mudar("luz_suave", _luz_suave_de_fora)
_escrever_como_antes("marcas_louvor", ensure_ascii=False, indent=2)
_escrever_como_antes("seguir_calibracao", ensure_ascii=False, indent=1)


def _arquivo_movimentos():
    return os.path.join(DADOS, "_movimentos_criados.json")


def _movimentos_criados_gravados():
    dados = _ler_doc("movimentos_criados", _arquivo_movimentos())
    return dados if isinstance(dados, dict) else {}


def _gravar_movimentos_criados(dados):
    _gravar_doc("movimentos_criados", _arquivo_movimentos(), dados)


def _movimentos_criados_de_fora():
    """A Base mudou os movimentos criados por outro caminho: o motor fica sabendo."""
    motor = _contexto.get("movimento")
    if motor is not None:
        motor.definir_criados(_movimentos_criados_gravados())


if _porta_base is not None:
    _porta_base.ao_mudar("movimentos_criados", _movimentos_criados_de_fora)


def _luz_suave_definir(ligar):
    motor = _contexto.get("movimento")
    if motor is None:
        raise RuntimeError("o movimento de luz não está disponível neste PC")
    _gravar_doc("luz_suave", CAMINHO_LUZ_SUAVE, {"ligada": bool(ligar)})
    motor.definir_suave(ligar)


@app.get("/api/louvor/audio/<nome>")
def louvor_audio(nome):
    """Entrega o arquivo de audio da musica para o <audio> da pagina.

    `send_from_directory` ja barra caminho pra fora da pasta, mas a checagem
    de extensao esta aqui de proposito: sem ela esta rota serviria o
    config.yaml — que tem o token do Holyrics e a senha do OBS — a quem
    pedisse /api/louvor/audio/config.yaml. A pagina nao tem senha.
    """
    if os.path.splitext(nome)[1].lower() not in EXTENSOES_DE_AUDIO:
        return jsonify({"erro": "isso nao e arquivo de audio"}), 400
    if not os.path.exists(os.path.join(RAIZ, nome)):
        return jsonify({"erro": "nao achei {}".format(nome)}), 404
    # conditional=True da suporte a Range, que e o que deixa o navegador
    # buscar no meio do arquivo sem baixar os 20 MB inteiros antes.
    return send_from_directory(RAIZ, nome, conditional=True)


def _ler_marcas():
    """Le as marcas (pela porta da Base), tolerando BOM e NUNCA falhando calado.

    "utf-8-sig" e de proposito, e custou uma hora: o PowerShell 5.1 escreve
    UTF-8 COM BOM por padrao, e `json.load` com "utf-8" rejeita o BOM. Como
    aqui ha um except largo — que precisa existir, porque arquivo de marcas
    corrompido nao pode derrubar a ponte no meio do culto — o resultado era
    a ponte devolver "nenhuma marca" com as marcas intactas no disco. Perda
    de dado silenciosa, que e a pior especie.

    "utf-8-sig" aceita os dois: com BOM e sem (a porta tambem le assim). E o
    aviso impresso e o que transforma "sumiu" em "da para procurar".
    """
    dados = _ler_doc("marcas_louvor", CAMINHO_MARCAS)
    if dados is None and os.path.exists(CAMINHO_MARCAS):
        print("  AVISO: nao consegui ler {}: arquivo com erro de formatação".format(CAMINHO_MARCAS))
    return dados if isinstance(dados, dict) else {}


def _gravar_marcas(todas):
    """Grava as marcas de todas as musicas. Fora de um pedido (um laco que
    sincroniza sozinho) o autor na Base e a propria Ponte (_quem_da_gravacao)."""
    _gravar_doc("marcas_louvor", CAMINHO_MARCAS, todas)


@app.get("/api/louvor/marcas/<identificador>")
def louvor_marcas_ler(identificador):
    return jsonify({"marcas": _ler_marcas().get(str(identificador)) or []})


@app.post("/api/louvor/marcas/<identificador>")
def louvor_marcas_gravar(identificador):
    """Grava os segundos marcados ao vivo, ouvindo a gravacao.

    Chega uma lista [{nome, segundo, cena, modo, slide}]. O servidor ORDENA
    por segundo antes de gravar: quem marca ao vivo erra e remarca, e uma
    lista fora de ordem quebraria a busca da secao atual na pagina.
    """
    corpo = request.get_json(silent=True) or {}
    cruas = corpo.get("marcas")
    if not isinstance(cruas, list):
        return jsonify({"erro": "manda marcas: [...]"}), 400

    limpas = []
    for marca in cruas:
        if not isinstance(marca, dict):
            continue
        try:
            segundo = float(marca.get("segundo"))
        except (TypeError, ValueError):
            continue
        if segundo < 0:
            continue
        item = {"nome": str(marca.get("nome") or "parte"),
                "segundo": round(segundo, 3)}
        for chave in ("cena", "modo"):
            if marca.get(chave):
                item[chave] = str(marca[chave])
        if marca.get("slide") is not None:
            try:
                item["slide"] = int(marca["slide"])
            except (TypeError, ValueError):
                pass
        limpas.append(item)
    limpas.sort(key=lambda m: m["segundo"])

    todas = _ler_marcas()
    todas[str(identificador)] = limpas
    try:
        _gravar_marcas(todas)
    except _FALHA_AO_GRAVAR as erro:
        return jsonify({"erro": "nao consegui gravar: {}".format(erro)}), 500
    return jsonify({"marcas": limpas})


@app.get("/luzes")
def pagina_luzes():
    return send_from_directory(RAIZ, "luzes.html")


@app.get("/cenas")
def pagina_cenas():
    """O painel do dia a dia: cor e intensidade por GRUPO de refletor.

    /luzes e canal por canal, para quem esta descobrindo o patch. Aqui e para
    quem esta montando o culto e nao precisa saber que o canal 53 e o vermelho
    do C1. Usa so as rotas /api/luz/* que ja existem.
    """
    return send_from_directory(RAIZ, "cenas.html")


def _cliente_de_luz():
    cliente = _contexto.get("luzes")
    if cliente is None:
        return None, (jsonify({
            "erro": "as luzes estao em driver: nenhum no config.yaml",
            "dica": "troque para driver: artnet e ponha o host da interface",
        }), 400)
    return cliente, None


@app.post("/api/luz/canais")
def luz_canais():
    """Acende canais AGORA. Com exclusivo=true, apaga todo o resto antes.

    O exclusivo e o que faz a varredura funcionar: acender o canal 7 sozinho
    so diz alguma coisa se os outros 511 estiverem em zero.
    """
    cliente, falha = _cliente_de_luz()
    if falha:
        return falha

    corpo = request.get_json(silent=True) or {}
    pedidos = corpo.get("canais") or {}
    if not isinstance(pedidos, dict):
        return jsonify({"erro": "canais precisa ser um objeto {canal: valor}"}), 400

    canais = {}
    if corpo.get("exclusivo"):
        canais = {numero: 0 for numero in range(1, 513)}
    try:
        for canal, valor in pedidos.items():
            canais[int(canal)] = int(valor)
    except (TypeError, ValueError):
        return jsonify({"erro": "canal ou valor nao numerico"}), 400

    try:
        cliente.aplicar(canais)
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 400
    if corpo.get("exclusivo"):
        _beam_fechar()

    # Art-Net e UDP: o pacote saiu, ninguem confirma. Dizer "enviado" e nao
    # "aceso" e proposital — quem confere luz e o olho.
    return jsonify({"enviado": True, "canais_tocados": len(pedidos)})


@app.post("/api/luz/apagar")
def luz_apagar():
    cliente, falha = _cliente_de_luz()
    if falha:
        return falha
    try:
        cliente.aplicar({numero: 0 for numero in range(1, 513)})
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 400
    _beam_fechar()
    return jsonify({"enviado": True})


@app.get("/api/luz/mesa")
def luz_mesa():
    """Tudo que a mesa precisa pra desenhar a tela."""
    try:
        salvas = mod_mesa.carregar_looks()
        patch = mod_mesa.carregar_patch()
    except mod_mesa.ErroMesa as erro:
        return jsonify({"erro": str(erro)}), 500

    motor = _contexto.get("movimento")
    do_config = {nome: canais for nome, canais in (_config.get("looks") or {}).items()}
    return jsonify({
        "ligado": _contexto.get("luzes") is not None,
        "driver": (_config.get("luzes") or {}).get("driver", "nenhum"),
        "descricao": _contexto["luzes"].descrever() if _contexto.get("luzes") else None,
        "modos": motor.catalogo() if motor else [],
        "modo_atual": (motor.atual() if motor else None) or "parado",
        "patch": {str(c): t for c, t in patch.items()},
        "looks_salvas": {n: {str(c): v for c, v in ch.items()} for n, ch in salvas.items()},
        "looks_config": {n: {str(c): v for c, v in (ch or {}).items()} for n, ch in do_config.items()},
    })


@app.post("/api/luz/cena/<nome>")
def luz_cena(nome):
    """Aplica uma cena pelo NOME, em vez de mandar os canais um a um.

    Existe porque quem chama de fora — a tela de louvor, por exemplo — sabe
    o nome da cena que o momento pede, nao os 75 canais dela. Guardar os
    canais em quem chama seria duplicar o patch em dois lugares, e um deles
    iria envelhecer.

    SEMPRE exclusivo: cena e estado absoluto, nao ajuste sobre a anterior.
    """
    cliente, falha = _cliente_de_luz()
    if falha:
        return falha

    look = (_contexto.get("looks") or {}).get(str(nome))
    if look is None:
        return jsonify({"erro": "nao existe a cena {!r}".format(nome)}), 404

    canais = {numero: 0 for numero in range(1, 513)}
    try:
        for canal, valor in look.items():
            canais[int(canal)] = int(valor)
        cliente.aplicar(canais)
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 400
    _beam_da_cena(nome)

    return jsonify({"cena": str(nome), "canais": len(look)})


_relatos_da_luz = []
_aviso_na_tarja = {"texto": None, "antes": None}    # o aviso na tarja e o que ela tinha antes
# O recado que a Ponte pos no retorno do palco (SetTextCommunicationPanel): o
# Holyrics nao conta, entao a Ponte guarda para mostrar no painel (06/12/2026).
_recado_no_palco = {"texto": None}


@app.post("/api/luz/relato")
def luz_relato():
    """A caixa-preta do PC do som (06/12/2026): os maiores saltos de canal nos
    4 s depois de uma troca de movimento. Vai para o "Aconteceu agora": se a
    luz piscou, diz qual canal pulou."""
    dados = request.get_json(silent=True) or {}
    saltos = [x for x in (dados.get("saltos") or []) if isinstance(x, dict)][:6]
    rotulo = str(dados.get("rotulo") or "")[:60]
    _relatos_da_luz.append({"em": time.time(), "rotulo": rotulo, "saltos": saltos, "quadros": dados.get("quadros")})
    del _relatos_da_luz[:-10]
    if saltos:
        texto = "; ".join("canal {} {}→{} ({} ms)".format(x.get("canal"), x.get("de"), x.get("para"), x.get("ms")) for x in saltos[:4])
        _anotar("Troca de movimento " + rotulo + ": salto na luz", False, texto, "luz")
    else:
        _anotar("Troca de movimento " + rotulo, True, "sem salto na luz (caixa-preta do PC do som)", "luz")
    return jsonify({"ok": True})


@app.get("/api/luz/quadro")
def luz_quadro():
    """O que DEVERIA estar no ar. Quem busca isto e o PC do som.

    Esta maquina nao alcanca a interface de luz — ela esta atras de um
    roteador com NAT. Como NAT so deixa passar conexao de saida, quem pergunta
    e o outro lado, e nao o contrario.

    Vai o quadro PARADO e o NOME do modo. O movimento e calculado la, a 30
    quadros por segundo, localmente: mandar 30 quadros por segundo pela rede
    seria desperdicio e ainda ficaria tremido. Com `versao`, quem busca so age
    quando o numero muda — perguntar quatro vezes por segundo fica barato.
    """
    if _config.get("_isolado"):
        # Simulacao/treino: o PC do som nunca recebe quadro daqui.
        return jsonify({"erro": "esta ponte está em simulação: a luz não sai daqui"}), 503
    cliente = _contexto.get("luzes")
    if cliente is None or not hasattr(cliente, "retrato"):
        return jsonify({
            "erro": "esta ponte nao esta no modo agente",
            "dica": "ponha luzes.driver: agente no config.yaml",
        }), 400

    # Anota QUEM buscou e QUANDO. E a unica prova que esta maquina tem de que
    # a luz esta sendo levada ate os refletores: Art-Net nao responde, e a
    # interface fica atras de um roteador que daqui nao se enxerga. Em 12/11 o
    # PC do som caiu no meio do culto e o painel continuou dizendo "enviando"
    # — porque dizia o que mandava, nao o que alguem buscava.
    # Pedido deste proprio PC nao conta: e o navegador ou um teste.
    quem = request.remote_addr or ""
    if quem not in ("127.0.0.1", "::1"):
        _luz_vista["em"] = time.time()
        _luz_vista["de"] = quem

    motor = _contexto.get("movimento")
    corpo = cliente.retrato()
    corpo["modo"] = (motor.atual() if motor else None) or "parado"
    # A transicao suave e calculada LA, junto com o movimento. Um seguidor
    # antigo ignora a chave e continua trocando seco, como antes.
    corpo["suave"] = bool(motor.suave()) if motor else False
    # Movimentos criados pela tela que estao no ar: vao as PECAS, e o PC do
    # som monta os efeitos com os grupos e limites dele (06/12/2026).
    criados = motor.criados_em_uso(corpo["modo"]) if motor else {}
    if criados:
        corpo["criados"] = criados
    trajetos_no_ar = motor.trajetos_em_uso(corpo["modo"]) if motor else {}
    if trajetos_no_ar:
        corpo["trajetos"] = trajetos_no_ar  # a cena de movimento, ja em pan/tilt por endereco
    _estudio_no_quadro(corpo, motor)    # so acrescenta algo com o estudio em uso
    seguir = motor.seguir() if motor else None
    if seguir is not None:
        corpo["seguir"] = seguir        # o alvo de cada cabeca, vindo da camera
    _beam_no_quadro(corpo)
    if mod_mapa_luz.ativo():
        corpo["mapa"] = mod_mapa_luz.VERSAO
        if quem not in ("127.0.0.1", "::1") and not _estudio_visto["mapa3"]:
            # PC do som na versao antiga: ele mexeria nos enderecos de antes.
            corpo["modo"] = "parado"
            for chave in ("estudio", "seguir", "criados", "trajetos"):
                corpo.pop(chave, None)
    aparelhos = _aparelhos_no_ar()
    if aparelhos and "aparelhos" in str(request.args.get("sabe") or "").split(","):
        corpo["aparelhos"] = {"versao": aparelhos["versao"], "hash": aparelhos["hash"]}
    if quem not in ("127.0.0.1", "::1") and _som_sem_cadastro():
        # PC do som sem o cadastro, que mudou um endereco: como o mapa3.
        corpo["modo"] = "parado"
        for chave in ("estudio", "seguir", "criados", "trajetos"):
            corpo.pop(chave, None)
    return jsonify(corpo)


@app.post("/api/luz/modo/<nome>")
def luz_modo(nome):
    """Liga um modo de movimento. 'parado' desliga.

    NAO EXISTE PASSO DE CUE QUE FACA ISTO, e e de proposito: o modo e escolha
    de quem esta operando, no momento. Uma cue que ligasse movimento sozinha
    poderia pos o estrobo no ar sem ninguem decidir.
    """
    motor = _contexto.get("movimento")
    if motor is None:
        return jsonify({"erro": "o motor de movimento nao carregou"}), 400
    try:
        escolhido = _escolher_modo(nome)
    except mod_movimento.ErroMovimento as erro:
        return jsonify({"erro": str(erro)}), 404
    _seguir_cede()

    # Com o modo desligado, o proximo envio ja leva a cena pura — mas ele so
    # sai no proximo batimento, que pode demorar 1 segundo. Um envio imediato
    # faz o "Parado" responder na hora, que e o que se espera de um botao
    # que existe para abortar.
    cliente = _contexto.get("luzes")
    if cliente is not None:
        try:
            cliente.reenviar()
        except Exception:
            pass

    return jsonify({"modo": escolhido or "parado"})


@app.post("/api/luz/patch")
def luz_patch():
    corpo = request.get_json(silent=True) or {}
    try:
        texto = mod_mesa.salvar_rotulo(corpo.get("canal"), corpo.get("rotulo"))
    except mod_mesa.ErroMesa as erro:
        return jsonify({"erro": str(erro)}), 400
    return jsonify({"salvo": True, "rotulo": texto})


@app.post("/api/luz/look")
def luz_salvar_look():
    corpo = request.get_json(silent=True) or {}
    try:
        canais = mod_mesa.salvar_look(corpo.get("nome"), corpo.get("canais"))
    except mod_mesa.ErroMesa as erro:
        return jsonify({"erro": str(erro)}), 400

    # Recarrega as looks em memoria na hora: salvar e nao poder usar antes de
    # reiniciar seria inutil justamente na reuniao em que se desenha look.
    _contexto["looks"] = dict(_config.get("looks") or {})
    try:
        _contexto["looks"].update(mod_mesa.carregar_looks())
    except mod_mesa.ErroMesa:
        pass

    return jsonify({"salvo": True, "nome": str(corpo.get("nome")).strip(),
                    "canais": {str(c): v for c, v in canais.items()}})


@app.post("/api/luz/look/<nome>/remover")
def luz_remover_look(nome):
    try:
        mod_mesa.remover_look(nome)
    except mod_mesa.ErroMesa as erro:
        return jsonify({"erro": str(erro)}), 400
    _contexto["looks"] = dict(_config.get("looks") or {})
    try:
        _contexto["looks"].update(mod_mesa.carregar_looks())
    except mod_mesa.ErroMesa:
        pass
    return jsonify({"removido": True})


# -- Estudio de luz ----------------------------------------------------------
#
# A tela /estudio e para testar ideias FORA do culto: cor e direcao por luz,
# e uma animacao com velocidade, tamanho e atraso. Tudo aqui e isolado:
#
#   - nenhuma cue, momento ou botao do painel chama estas rotas;
#   - a cor e a direcao continuam indo por /api/luz/canais, como em /cenas;
#   - a animacao vai para o motor (ponte/movimento.py), que confere e LIMITA
#     tudo de novo — daqui so saem numeros de 0 a 100;
#   - "Parado" no painel (/api/luz/modo/parado) desliga tambem o que o estudio
#     tiver deixado rodando.
#
# E O PC DO SOM? Ele calcula o movimento la, e pode estar numa versao antiga.
# Por isso a animacao NAO vai no campo "modo" do quadro: vai numa chave nova,
# "estudio", que a versao antiga ignora. Para ela o modo segue "parado" e a
# luz fica quieta, na cor certa. Ver ponte/seguidor.py.
_estudio_visto = {"em": None, "sabe": False, "seguir": False, "beam": False, "mapa3": False, "trajeto": False, "aparelhos": False, "aplicado": None}


def _som_com_mapa_antigo():
    """O PC do som esta buscando a luz agora, mas nao conhece o mapa DMX v3?"""
    recente = _estudio_visto["em"] is not None and time.time() - _estudio_visto["em"] < 10
    return bool(recente and mod_mapa_luz.ativo() and not _estudio_visto["mapa3"])


# O cadastro de aparelhos em uso, para a chave "aparelhos" do quadro. Guardado
# pelo hash do mapa em uso: o quadro e buscado 4 vezes por segundo.
_aparelhos_quadro = {}


def _aparelhos_no_ar():
    """{"versao", "hash", "difere"} do cadastro em uso, ou None sem cadastro."""
    h = mod_mapa_luz.hash_em_uso()
    if h is None:
        return None
    if _aparelhos_quadro.get("hash") != h:
        ativo = _aparelhos.ativo()
        _aparelhos_quadro.clear()
        _aparelhos_quadro.update(hash=h, versao=int((ativo or {}).get("versao") or 0),
                                 difere=mod_aparelhos.difere_do_v3(ativo))
    return dict(_aparelhos_quadro)


def _som_conhece_cadastro():
    """None: o PC do som nao buscou o quadro ha pouco. Senao: ele pede aparelhos?"""
    recente = _estudio_visto["em"] is not None and time.time() - _estudio_visto["em"] < 10
    return bool(_estudio_visto["aparelhos"]) if recente else None


def _som_sem_cadastro():
    """O PC do som busca a luz agora e nao esta no cadastro ativo daqui: ele
    mexeria nos enderecos de antes. Sem cadastro ativo, sempre False.

    O PC do som que diz qual cadastro aplicou (aplicado=<hash>) esta fora
    quando o hash e outro: recusou, falhou ao aplicar ou ficou num cadastro
    velho. "" (nenhum, o v3) so vale se o ativo daqui poe luz fora do v3. O
    que conhece o cadastro mas nao diz o hash (versao de 19/12/2026) e
    tratado como antes: confia."""
    no_ar = _aparelhos_no_ar()
    if not no_ar:
        return False
    sabe = _som_conhece_cadastro()
    aplicado = _estudio_visto["aplicado"]
    if sabe and aplicado is not None:
        return aplicado != no_ar["hash"] and bool(aplicado or no_ar["difere"])
    return bool(sabe is False and no_ar["difere"])


def _som_cadastro_falhou():
    """O PC do som conhece o cadastro, mas o hash que ele aplicou e outro."""
    return bool(_som_conhece_cadastro() and _som_sem_cadastro())


def _estudio_no_quadro(corpo, motor):
    """Chamado por /api/luz/quadro. Sem estudio em uso, NAO muda o quadro."""
    quem = request.remote_addr or ""
    if quem not in ("127.0.0.1", "::1"):
        _estudio_visto["em"] = time.time()
        sabe = str(request.args.get("sabe") or "").split(",")
        _estudio_visto["sabe"] = "estudio" in sabe
        _estudio_visto["seguir"] = "seguir" in sabe
        _estudio_visto["beam"] = "beam" in sabe
        _estudio_visto["mapa3"] = "mapa3" in sabe
        _estudio_visto["trajeto"] = "trajeto" in sabe
        _estudio_visto["aparelhos"] = "aparelhos" in sabe
        _estudio_visto["aplicado"] = request.args.get("aplicado")
    espec = motor.estudio() if motor else None
    if espec is not None:
        corpo["estudio"] = espec


# -- o beam HB 230 7R (ponte/beam.py) ------------------------------------------------


def _beam_no_quadro(corpo):
    """A chave "beam" do /api/luz/quadro. O PC do som que ainda nao conhece o
    beam recebe o feixe PARADO dentro dos canais da cena, calculado aqui: abre
    no lugar certo, mas sem movimento e sem ajuste ao vivo suave."""
    controle = _contexto.get("beam")
    pedido = controle.para_o_fio() if controle is not None else None
    if "beam" in str(request.args.get("sabe") or "").split(","):
        if pedido is not None:
            corpo["beam"] = pedido
        return
    motor = _contexto.get("beam_fio_antigo")
    if motor is None or (pedido is None and not motor.ativo()):
        return
    if pedido is not None:
        pedido["estado"]["mov"] = "parado"
    motor.definir(pedido)
    valores = motor.canais()
    corpo["canais"].update({str(mod_beam.BASE + i): v for i, v in enumerate(valores) if v})
    # O seguidor antigo so age quando a versao muda.
    corpo["versao"] = "{}.{}".format(corpo["versao"], bytes(valores).hex())


def _beam_pedido(pedido):
    """Poe no ar o beam de uma cena, ou fecha. Nunca levanta: a cena entra de
    qualquer jeito. Devolve o motivo quando o beam nao saiu."""
    controle = _contexto.get("beam")
    if controle is None:
        return None
    try:
        return controle.da_cena(mod_beam.pedido_de_cena(pedido))
    except Exception as erro:
        print("[aviso] beam: {}".format(erro))
        return "erro no beam"


def _beam_da_cena(nome):
    controle = _contexto.get("beam")
    if controle is None or not controle.d["ligado"]:
        return
    motivo = _beam_pedido((_cenas_meta().get(str(nome)) or {}).get("beam"))
    if motivo:
        _anotar("Beam não abriu na cena " + str(nome), False, motivo, "ponte")


def _beam_fechar():
    _beam_pedido(None)


def _beam_resumo():
    controle = _contexto.get("beam")
    return controle.resumo() if controle is not None else {"ligado": False, "efeitos": []}


@app.get("/beam")
def pagina_beam():
    return send_from_directory(RAIZ, "beam.html")


@app.get("/beam.js")
def beam_js():
    return send_from_directory(RAIZ, "beam.js")


@app.get("/beam.css")
def beam_css():
    return send_from_directory(RAIZ, "beam.css")


def _beam_retrato():
    controle = _contexto["beam"]
    agente = hasattr(_contexto.get("luzes"), "retrato")
    recente = _estudio_visto["em"] is not None and time.time() - _estudio_visto["em"] < 10
    # Com zonas escuras, o PC do som precisa entender o fio novo (vem junto
    # com as cenas de movimento, "trajeto"); o antigo so deixa o feixe fechado.
    novo = _estudio_visto["beam"] and (controle.zonas is None or _estudio_visto["trajeto"])
    som = None if not agente else ("sem_contato" if not recente else "pronto" if novo else "antigo")
    return dict(controle.retrato(), som=som, tem_luz=_contexto.get("luzes") is not None,
                simulacao=bool(SIMULAR or _config.get("_isolado")), calibrando=_sessao_calibracao().ativa(),
                # O endereco em uso (o cadastro de aparelhos pode mover o Beam).
                base=mod_beam.BASE, canais=mod_beam.CANAIS)


@app.get("/api/beam")
def api_beam():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    if _contexto.get("beam") is None:
        return jsonify({"erro": "o beam se controla no PC principal"}), 409
    return jsonify(_beam_retrato())


@app.post("/api/beam/<acao>")
def api_beam_acao(acao):
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    controle = _contexto.get("beam")
    if controle is None:
        return jsonify({"erro": "o beam se controla no PC principal"}), 409
    dados = request.get_json(silent=True)
    dados = dados if isinstance(dados, dict) else {}
    ident = dados.get("id")
    # A calibracao das cabecas e um emissor por vez; fechar sempre pode.
    if _sessao_calibracao().ativa() and acao in ("mudar", "ir", "usar", "mirar") and dados.get("aberto") is not False:
        return jsonify({"erro": "calibração aberta em /calibrar: termine lá antes"}), 409
    lista = {"posicao": "posicoes", "efeito": "efeitos"}.get(str(dados.get("tipo")))
    try:
        if acao == "mudar":
            mudancas = dados.get("estado") if isinstance(dados.get("estado"), dict) else {}
            controle.mudar(mudancas, dados["aberto"] is True if "aberto" in dados else None, dados.get("escuro") is True)
        elif acao == "fechar":
            controle.fechar()
        elif acao == "ligar":
            controle.ligar(dados.get("ligar") is True)
            _anotar("Beam " + ("ligado" if dados.get("ligar") is True else "desligado") + " na Ponte", True, "", _autor())
        elif acao == "ir":
            controle.ir(ident)
        elif acao == "usar":
            controle.usar(ident)
            _anotar("Beam: " + controle.efeito_de(ident)["nome"], True, "", _autor())
        elif acao == "salvar" and lista:
            controle.salvar(lista, dados.get("nome"), ident, dados.get("so_nome") is not True)
        elif acao == "apagar" and lista:
            controle.apagar(lista, ident)
        elif acao == "criar-efeito":
            x = controle.criar_efeito(dados.get("nome"), dados.get("estado"), ident or None, dados.get("posicao") or None)
            _anotar("Beam: efeito \"{}\" salvo na Mesa de luz".format(x["nome"]), True, "", _autor())
            return jsonify(dict(_beam_resumo(), criado=x["id"]))
        elif acao == "mirar":
            controle.mirar(dados.get("pan"), dados.get("tilt"), dados.get("forca"))
        elif acao == "sair-da-mira":
            controle.sair_da_mira()
        elif acao == "area":
            controle.guardar_area(dados.get("lados"))
            _anotar("Beam: área liberada marcada", True, "", _autor())
        elif acao == "marcar-zona":
            controle.marcar_zona(str(dados.get("zona") or ""), str(dados.get("borda") or ""))
        elif acao == "apagar-zona":
            controle.apagar_zona(str(dados.get("zona") or ""))
        elif acao == "zonas":
            controle.guardar_zonas()
            _anotar("Beam: zonas escuras marcadas (livre 360°)", True, "", _autor())
        elif acao == "conferir":
            controle.conferir(dados.get("item"), dados.get("certo"))
        elif acao == "foco":
            controle.focar(dados.get("indice"), dados.get("valor"))
        elif acao == "rotular":
            controle.rotular(dados.get("roda"), dados.get("numero"), dados)
        else:
            return jsonify({"erro": "não sei fazer isso"}), 400
    except mod_beam.ErroBeam as erro:
        return jsonify({"erro": str(erro)}), 409
    except _FALHA_AO_GRAVAR as erro:
        return jsonify({"erro": "não deu para gravar: {}".format(erro)}), 500
    return jsonify(_beam_retrato())


# -- cenas de movimento (/movimentos) e calibracao simples (/calibrar) ---------------
#
# Quem opera toca no desenho do palco e diz o tempo entre os pontos; aqui isso
# vira pan/tilt por endereco (ponte/trajetos.py) e um modo "t_<id>" do motor.
# O modo vai ao PC do som na chave "trajetos" do /api/luz/quadro, como os
# movimentos criados. Um PC do som antigo nao conhece o modo e fica parado.
_trajetos = {"cenas": None, "marcas": None}


def _cenas_mov():
    if _trajetos["cenas"] is None:
        _trajetos["cenas"] = mod_trajetos.Cenas(os.path.join(DADOS, "_trajetos.json"), documento=_doc("trajetos"))
        if _porta_base is not None:      # depois do objeto: ele recarrega antes
            _porta_base.ao_mudar("trajetos", _trajetos_de_fora)
    return _trajetos["cenas"]


def _marcas_palco():
    if _trajetos["marcas"] is None:
        _trajetos["marcas"] = mod_trajetos.Marcas(os.path.join(DADOS, "_marcas_palco.json"), documento=_doc("marcas_palco"))
        _trajetos["marcas"].geometria = mod_templo_fiel_rotas.geometria_para_movimentos(_fiel, _templo, _unidades_moveis)
        if _porta_base is not None:
            _porta_base.ao_mudar("marcas_palco", _trajetos_de_fora)
    return _trajetos["marcas"]


def _trajetos_de_fora():
    """A Base mudou as cenas de movimento ou as marcas do palco por outro
    caminho. O objeto ja recarregou; o motor recebe os modos de novo."""
    _registrar_trajetos()


def _unidades_moveis(grupos=None):
    return mod_trajetos.unidades(grupos if grupos is not None else (_config.get("grupos_de_luz") or {}))


def _trajetos_para_motor(grupos=None, extra=None):
    """{"t_<id>": modo} de todas as cenas salvas (e da que se testa agora)."""
    us = _unidades_moveis(grupos)
    saida = {}
    for c in _cenas_mov().todas() + ([extra] if extra else []):
        modo, _ = mod_trajetos.modo_de(c, us, _marcas_palco())
        if modo["pontos"]:
            saida["t_" + c["id"]] = modo
    return saida


def _registrar_trajetos(extra=None):
    motor = _contexto.get("movimento")
    if motor is not None:
        motor.definir_trajetos(_trajetos_para_motor(extra=extra))


def _escolher_modo(nome):
    """Escolhe um modo do motor. Uma cena de movimento pedida de novo
    recomeca, e o beam dela (se houver) entra junto."""
    motor = _contexto["movimento"]
    nome = None if nome in (None, "", "parado") else str(nome)
    if nome and nome.startswith("t_") and motor.atual() == nome:
        motor.recomecar_trajeto(nome)
    escolhido = motor.escolher(nome)
    if nome and nome.startswith("t_"):
        _beam_do_movimento(_cenas_mov().achar(nome[2:]))
    return escolhido


def _beam_do_movimento(cena):
    """Abre o beam escolhido no movimento. Devolve o motivo quando nao abriu
    (19/12/2026: o Testar nao abria o beam; agora diz por que)."""
    if not cena or not cena.get("beam"):
        return None
    controle = _contexto.get("beam")
    if controle is None or not controle.d["ligado"]:
        motivo = "o beam está desligado na Ponte (Beam › Configurar)"
    elif _sessao_calibracao().ativa():
        motivo = "calibração aberta"
    else:
        efeito = controle.efeito_de(cena["beam"]) or {}
        motivo = _beam_pedido({"efeito": cena["beam"], "forca": (efeito.get("estado") or {}).get("forca")})
    if motivo:
        _anotar("Beam não abriu no movimento " + str(cena.get("nome") or ""), False, motivo, "ponte")
    return motivo


def _reenviar_luz():
    cliente = _contexto.get("luzes")
    if cliente is not None:
        try:
            cliente.reenviar()
        except Exception:
            pass


def _movimentos_retrato():
    us = _unidades_moveis()
    marcas = _marcas_palco()
    motor = _contexto.get("movimento")
    controle = _contexto.get("beam")
    cenas = []
    for c in _cenas_mov().todas():
        _, estimadas = mod_trajetos.modo_de(c, us, marcas)
        tp = mod_linha_tempo.tempos(c["pontos"])
        cenas.append(dict(c, luzes=mod_trajetos.expandir(c.get("luzes"), {u["id"] for u in us}), estimadas=estimadas,
                          duracao=mod_linha_tempo.duracao(tp, c["fim"]) if tp else 0))
    agente = hasattr(_contexto.get("luzes"), "retrato")
    recente = _estudio_visto["em"] is not None and time.time() - _estudio_visto["em"] < 10
    return {"cenas": cenas, "no_ar": (motor.atual() if motor else None),
            "unidades": [{"id": u["id"], "nome": u["nome"], "bases": u["bases"], "calibrada": marcas.pronta(u["id"])} for u in us],
            "beam": {"ligado": bool(controle and controle.d["ligado"]),
                     "efeitos": [{"id": x["id"], "nome": x["nome"]} for x in (controle.d["efeitos"] if controle else [])]},
            "marcas": {k: list(v) for k, v in mod_trajetos.MARCAS.items()},
            "som": None if not agente else ("sem_contato" if not recente else "pronto" if _estudio_visto["trajeto"] else "antigo"),
            "simulacao": bool(SIMULAR or _config.get("_isolado")), "tem_luz": _contexto.get("luzes") is not None,
            "calibrando": _sessao_calibracao().ativa(), "limites": {"tempo": [mod_linha_tempo.TEMPO_MIN, mod_linha_tempo.TEMPO_MAX],
                                                                   "pontos": mod_linha_tempo.PONTOS_MAX}}


@app.get("/movimentos")
def pagina_movimentos():
    return send_from_directory(RAIZ, "movimentos.html")


@app.get("/movimentos.js")
def movimentos_js():
    return send_from_directory(RAIZ, "movimentos.js")


@app.get("/movimentos.css")
def movimentos_css():
    return send_from_directory(RAIZ, "movimentos.css")


@app.get("/api/movimentos")
def api_movimentos():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    return jsonify(_movimentos_retrato())


def _afins_por_vinculo():
    """{"dmx-<base>": afim} das cabecas calibradas no /calibrar (19/12/2026: o
    3D da Mesa desenhava duas cabecas no mesmo ponto divergindo)."""
    saida = {}
    try:
        for u in _unidades_moveis():
            f = _marcas_palco().afim_proprio(u["id"])
            if f:
                for b in u["bases"]:
                    saida["dmx-{}".format(b)] = f
    except Exception:
        return {}
    return saida


@app.get("/api/movimentos/templo")
def api_movimentos_templo():
    """O modelo do templo (so para o desenho 3D da tela de movimentos). Uma
    vez ao abrir o editor; a lista de 2,5 em 2,5 s nao leva isto."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    _semear_modelo_da_igreja()
    m = _templo.rascunho() or {}      # o mesmo desenho que a Mesa de luz mostra
    return jsonify({"modelo": {k: m.get(k) for k in ("dimensoes", "elementos", "equipamentos", "tipos_de_equipamento")}})


@app.post("/api/movimentos/<acao>")
def api_movimentos_acao(acao):
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    motor = _contexto.get("movimento")
    if motor is None:
        return jsonify({"erro": "o motor de movimento não carregou"}), 409
    dados = request.get_json(silent=True)
    dados = dados if isinstance(dados, dict) else {}
    ids_beam = {x["id"] for x in (_contexto["beam"].d["efeitos"] if _contexto.get("beam") else [])}
    ids_unidades = {u["id"] for u in _unidades_moveis()}
    try:
        if acao in ("tocar", "testar") and _sessao_calibracao().ativa():
            return jsonify({"erro": "calibração aberta em /calibrar: termine lá antes"}), 409
        if acao == "salvar":
            cena = _cenas_mov().salvar(dados.get("cena"), ids_unidades, ids_beam)
            testando = motor.atual() == "t_ffffffff"
            _registrar_trajetos()
            if testando:                  # o teste que estava no palco segue, agora com o nome
                motor.escolher("t_" + cena["id"])
            _anotar("Movimento salvo: " + cena["nome"], True, "", _autor())
            return jsonify(dict(_movimentos_retrato(), salvo=cena["id"]))
        if acao == "apagar":
            ident = str(dados.get("id") or "")
            if motor.atual() == "t_" + ident:
                motor.escolher(None)
                _reenviar_luz()
            _cenas_mov().apagar(ident)
            _registrar_trajetos()
        elif acao == "tocar":
            ident = str(dados.get("id") or "")
            if _cenas_mov().achar(ident) is None:
                return jsonify({"erro": "esse movimento não existe mais"}), 404
            _registrar_trajetos()
            _escolher_modo("t_" + ident)
            _seguir_cede()
            _reenviar_luz()
            _anotar("Movimento no ar: " + _cenas_mov().achar(ident)["nome"], True, "", _autor())
        elif acao == "testar":
            # O que esta na tela, sem salvar: entra como "ffffffff" ate ser salvo.
            bruto = dict(dados.get("cena") or {}, nome=(dados.get("cena") or {}).get("nome") or "Teste", usos=["culto"])
            cena = dict(mod_trajetos.normalizar(bruto, ids_unidades, ids_beam), id="ffffffff")
            _registrar_trajetos(extra=cena)
            if motor.atual() == "t_ffffffff":
                motor.recomecar_trajeto("t_ffffffff")
            motor.escolher("t_ffffffff")
            motivo = _beam_do_movimento(cena)
            _seguir_cede()
            _reenviar_luz()
            if motivo:
                return jsonify(dict(_movimentos_retrato(), aviso="Beam não abriu: " + motivo))
        elif acao == "parar":
            motor.escolher(None)
            if _contexto.get("beam") is not None:
                _contexto["beam"].parar_movimento()
            _reenviar_luz()
        else:
            return jsonify({"erro": "não sei fazer isso"}), 400
    except (mod_trajetos.ErroTrajeto, mod_movimento.ErroMovimento) as erro:
        return jsonify({"erro": str(erro)}), 400
    except _FALHA_AO_GRAVAR as erro:
        return jsonify({"erro": "não deu para gravar: {}".format(erro)}), 500
    return jsonify(_movimentos_retrato())


CERCA_SIMPLES = {"pan": [64, 192], "tilt": [64, 192]}      # a faixa segura dos movimentos


@app.get("/calibrar/avancado")
def pagina_calibrar_avancado():
    return send_from_directory(RAIZ, "calibrar.html")


@app.get("/calibrar-palco.js")
def calibrar_palco_js():
    return send_from_directory(RAIZ, "calibrar-palco.js")


@app.get("/api/marcas-palco")
def api_marcas_palco():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    marcas = _marcas_palco().retrato()
    return jsonify({"unidades": [dict(u, marcas=sorted((marcas.get(u["id"]) or {}).keys()), calibrada=_marcas_palco().pronta(u["id"]))
                                 for u in _unidades_moveis()],
                    "marcas": {k: list(v) for k, v in mod_trajetos.MARCAS.items()},
                    "sessao": _sessao_calibracao().retrato(), "bloqueio": _bloqueio_da_calibracao(),
                    "simulacao": bool(SIMULAR or _config.get("_isolado")), "pode_mudar": _pode_calibrar()})


@app.post("/api/marcas-palco/<acao>")
def api_marcas_palco_acao(acao):
    """PC local ou celular do operador: a sessao (ponte/calibracao.py)
    guarda a cena de antes e a devolve sozinha."""
    barrado = _barrar_calibracao()
    if barrado:
        return barrado
    dados = request.get_json(silent=True)
    dados = dados if isinstance(dados, dict) else {}
    sessao = _sessao_calibracao()
    unidade = next((u for u in _unidades_moveis() if u["id"] == str(dados.get("unidade") or "")), None)
    try:
        if acao == "iniciar":
            ok = dados.get("confirmado") is True
            sessao.iniciar({c: ok for c in mod_calibracao.CONFIRMACOES}, CERCA_SIMPLES)
        elif acao == "terminar":
            sessao.terminar("terminada pela tela")
        elif acao == "batimento":
            sessao.batimento()
        elif acao == "acender":
            if unidade is None:
                return jsonify({"erro": "escolha o par"}), 400
            sessao.acender(unidade["bases"])
        elif acao == "desmarcar":
            if unidade is None:
                return jsonify({"erro": "escolha o par"}), 400
            _marcas_palco().desmarcar(unidade["id"], str(dados.get("marca") or ""))
            _registrar_trajetos()
        elif acao == "mover":
            if unidade is None:
                return jsonify({"erro": "escolha o par"}), 400
            sessao.mover_juntos(unidade["bases"], dados.get("dpan") or 0, dados.get("dtilt") or 0, dados.get("id_comando"))
        elif acao == "marcar":
            if unidade is None:
                return jsonify({"erro": "escolha o par"}), 400
            retrato = sessao.retrato()
            pos = (retrato.get("posicoes") or {}).get(str(unidade["bases"][0])) if retrato.get("ativa") else None
            if pos is None:
                return jsonify({"erro": "abra a calibração e mire antes de marcar"}), 409
            # O ponto e a POSICAO REAL da sessao, nunca um numero digitado.
            _marcas_palco().marcar(unidade["id"], str(dados.get("marca") or ""), pos["pan"], pos["tilt"])
            _registrar_trajetos()
            if _marcas_palco().pronta(unidade["id"]):
                _anotar("Par " + unidade["id"] + " calibrado no palco", True, retrato.get("origem") or "", "calibração")
        elif acao == "apagar":
            if unidade is None:
                return jsonify({"erro": "escolha o par"}), 400
            _marcas_palco().apagar(unidade["id"])
            _registrar_trajetos()
        else:
            return jsonify({"erro": "não sei fazer isso"}), 400
    except (mod_calibracao.ErroCalibracao, mod_trajetos.ErroTrajeto) as erro:
        return jsonify({"erro": str(erro)}), 409
    except _FALHA_AO_GRAVAR as erro:
        return jsonify({"erro": "não deu para gravar: {}".format(erro)}), 500
    return api_marcas_palco()


# -- as luzes do templo (ponte/luzes_templo.py) --------------------------------


@app.get("/luzes-templo")
def pagina_luzes_templo():
    return send_from_directory(RAIZ, "luzes-templo.html")


@app.get("/luzes-templo.js")
def luzes_templo_js():
    return send_from_directory(RAIZ, "luzes-templo.js")


@app.get("/luzes-templo.css")
def luzes_templo_css():
    return send_from_directory(RAIZ, "luzes-templo.css")


@app.get("/luzes-templo/configurar")
def pagina_luzes_templo_configurar():
    return send_from_directory(RAIZ, "luzes-templo-configurar.html")


@app.get("/luzes-templo-configurar.js")
def luzes_templo_configurar_js():
    return send_from_directory(RAIZ, "luzes-templo-configurar.js")


# -- etapas do culto (/etapas): as acoes de cada momento, numa tela propria ------
# Usa as rotas que ja existem: GET/POST /api/configuracoes e /api/operador/acao.


@app.get("/etapas")
def pagina_etapas():
    return send_from_directory(RAIZ, "etapas.html")


@app.get("/etapas.js")
def etapas_js():
    return send_from_directory(RAIZ, "etapas.js")


@app.get("/etapas.css")
def etapas_css():
    return send_from_directory(RAIZ, "etapas.css")


def _templo_ou_409():
    adaptador = _contexto.get("luzes_templo")
    if adaptador is None:
        return None, (jsonify({"erro": "as luzes do templo não estão disponíveis neste PC"}), 409)
    return adaptador, None


def _templo_retrato(adaptador):
    luzes = adaptador.listar()
    driver = getattr(adaptador, "driver_nome", None)
    driver = driver() if callable(driver) else driver
    config = dict(adaptador.retrato_config())
    # A tela quer o "tem_segredo" no topo da config (o segredo nunca sai daqui).
    config["tem_segredo"] = bool((config.get("tuya") or {}).get("tem_segredo", config.get("tem_segredo")))
    # Grupos e cenas (desde 19/12/2026). Adaptador sem eles: listas vazias.
    grupos = adaptador.retrato_grupos() if hasattr(adaptador, "retrato_grupos") else {}
    valendo = adaptador.cena_valendo(luzes) if hasattr(adaptador, "cena_valendo") else None
    return {"driver": driver, "configurado": any(l.get("configurada") for l in luzes),
            "local": bool(_e_local()), "luzes": luzes, "config": config,
            "grupos": list(grupos.get("grupos") or []), "cenas": list(grupos.get("cenas") or []),
            "cena_valendo": valendo}


def _templo_ok(resultado, ident=None):
    """O 'ok' de uma resposta do adaptador: {"ok":..} ou {id: {"ok":..}}."""
    if not isinstance(resultado, dict):
        return bool(resultado)
    if "ok" in resultado:
        return bool(resultado["ok"])
    itens = [resultado.get(ident)] if ident is not None else list(resultado.values())
    return bool(itens) and all(isinstance(i, dict) and i.get("ok") for i in itens)


@app.get("/api/luzes-templo")
def api_luzes_templo():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    adaptador, falha = _templo_ou_409()
    if falha:
        return falha
    return jsonify(_templo_retrato(adaptador))


@app.post("/api/luzes-templo/aplicar")
def api_luzes_templo_aplicar():
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    adaptador, falha = _templo_ou_409()
    if falha:
        return falha
    dados = request.get_json(silent=True)
    pedido = dados.get("luzes") if isinstance(dados, dict) else None
    if not isinstance(pedido, dict) or not pedido or not all(isinstance(v, bool) for v in pedido.values()):
        return jsonify({"erro": "mande as luzes assim: {\"T1\": true, \"T2\": false}"}), 400
    conhecidas = {str(i) for i in adaptador.ids()}
    desconhecidas = [str(i) for i in pedido if str(i) not in conhecidas]
    if desconhecidas:
        return jsonify({"erro": "luz desconhecida: {}".format(", ".join(desconhecidas))}), 400
    resultado = adaptador.aplicar({str(i): v for i, v in pedido.items()})
    resultado = resultado if isinstance(resultado, dict) else {}
    falhas = [i for i in pedido if not _templo_ok(resultado, str(i))]
    resumo = ", ".join("{} {}".format(i, "ligada" if v else "desligada") for i, v in pedido.items())
    _anotar("Luzes do templo: " + resumo, not falhas,
            "" if not falhas else "falhou: " + ", ".join(str(i) for i in falhas), _autor())
    # Como o modulo: {id: {"ok", "detalhe"}}.
    return jsonify(resultado)


@app.post("/api/luzes-templo/config")
def api_luzes_templo_config():
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    adaptador, falha = _templo_ou_409()
    if falha:
        return falha
    dados = request.get_json(silent=True)
    if not isinstance(dados, dict):
        return jsonify({"erro": "pedido sem dados"}), 400
    # O modulo nunca levanta: devolve {"ok", "erro", "config"}.
    gravou = adaptador.salvar_config(dados)
    if isinstance(gravou, dict) and gravou.get("ok") is False:
        return jsonify({"erro": gravou.get("erro") or "não deu para salvar"}), 400
    # Nada do segredo vai para o historico.
    _anotar("Luzes do templo: ligação ao Smart Life atualizada", True, "", _autor())
    return jsonify(_templo_retrato(adaptador))


@app.post("/api/luzes-templo/grupos")
def api_luzes_templo_grupos():
    """Grava grupos e cenas: {"grupos": [...], "cenas": [...]}. So no PC da
    projecao, como a ligacao (e como as Configurações)."""
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    adaptador, falha = _templo_ou_409()
    if falha:
        return falha
    if not hasattr(adaptador, "salvar_grupos"):
        return jsonify({"erro": "a Ponte neste PC ainda não tem grupos de luzes"}), 409
    dados = request.get_json(silent=True)
    if not isinstance(dados, dict) or not ("grupos" in dados or "cenas" in dados):
        return jsonify({"erro": "mande os grupos e as cenas"}), 400
    gravou = adaptador.salvar_grupos({k: dados[k] for k in ("grupos", "cenas") if k in dados})
    if not gravou.get("ok"):
        return jsonify({"erro": gravou.get("erro") or "não deu para salvar"}), 400
    _anotar("Luzes do templo: grupos e cenas atualizados", True,
            "{} grupos, {} cenas".format(len(gravou.get("grupos") or []), len(gravou.get("cenas") or [])), _autor())
    return jsonify(_templo_retrato(adaptador))


@app.post("/api/luzes-templo/cena")
def api_luzes_templo_cena():
    """Aplica uma cena salva: {"cena": "louvor"}. Mesma guarda do /aplicar."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    adaptador, falha = _templo_ou_409()
    if falha:
        return falha
    if not hasattr(adaptador, "aplicar_cena"):
        return jsonify({"erro": "a Ponte neste PC ainda não tem cenas das luzes"}), 409
    dados = request.get_json(silent=True)
    ident = (dados or {}).get("cena") if isinstance(dados, dict) else None
    if not isinstance(ident, str) or not ident.strip():
        return jsonify({"erro": "diga qual cena: {\"cena\": \"louvor\"}"}), 400
    ident = ident.strip()[:24]
    r = adaptador.aplicar_cena(ident)
    if not r.get("nome"):
        return jsonify({"erro": r.get("erro") or "cena {} não existe".format(ident)}), 404
    if not r.get("luzes"):
        return jsonify({"erro": r.get("erro") or "a cena não tem luzes para mexer"}), 400
    _anotar("Luzes do templo: cena “{}”".format(r["nome"]), bool(r.get("ok")),
            "" if r.get("ok") else str(r.get("erro") or "")[:160], _autor())
    return jsonify({"ok": bool(r.get("ok")), "cena": ident, "nome": r["nome"], "erro": r.get("erro"),
                    "luzes": r.get("luzes") or {}})


@app.post("/api/luzes-templo/descobrir")
def api_luzes_templo_descobrir():
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    adaptador, falha = _templo_ou_409()
    if falha:
        return falha
    dispositivos = adaptador.descobrir()
    # O modulo nunca levanta: lista vazia + o motivo em ultimo_erro (texto sem segredo).
    erro = getattr(adaptador, "ultimo_erro", None)
    if not dispositivos and erro:
        return jsonify({"erro": erro, "dispositivos": []}), 400
    return jsonify({"dispositivos": dispositivos})


@app.post("/api/luzes-templo/<ident>/testar")
def api_luzes_templo_testar(ident):
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    adaptador, falha = _templo_ou_409()
    if falha:
        return falha
    if str(ident) not in {str(i) for i in adaptador.ids()}:
        return jsonify({"erro": "luz desconhecida: {}".format(ident)}), 404
    dados = request.get_json(silent=True)
    ligada = (dados or {}).get("ligada") if isinstance(dados, dict) else None
    if not isinstance(ligada, bool):
        return jsonify({"erro": "diga se é para ligar (true) ou desligar (false)"}), 400
    resultado = adaptador.testar(str(ident), ligada)
    ok = _templo_ok(resultado, str(ident))
    detalhe = resultado.get("detalhe") if isinstance(resultado, dict) else ""
    if isinstance(resultado, dict) and "detalhe" not in resultado:
        detalhe = (resultado.get(str(ident)) or {}).get("detalhe", "") if isinstance(resultado.get(str(ident)), dict) else ""
    _anotar("Teste da luz do templo {} ({})".format(ident, "ligar" if ligada else "desligar"), ok, str(detalhe or "")[:160], _autor())
    return jsonify(resultado if isinstance(resultado, dict) else {"ok": ok})


@app.get("/estudio")
def pagina_estudio():
    return send_from_directory(RAIZ, "estudio.html")


def _retrato_do_estudio(motor):
    cliente = _contexto.get("luzes")
    # Quem leva a luz ate os refletores? Com driver agente e o PC do som, e a
    # tela precisa saber se ele entende animacao do estudio.
    busca = None
    if cliente is not None and hasattr(cliente, "retrato"):
        recente = (_estudio_visto["em"] is not None
                   and time.time() - _estudio_visto["em"] < 10)
        busca = {"recente": recente, "sabe_animar": bool(recente and _estudio_visto["sabe"])}
    perigoso = next((m for m in (motor.catalogo() if motor else []) if m["perigoso"]), None)
    return {
        "ligado": cliente is not None,
        "motor": motor is not None,
        "busca": busca,
        "animaveis": motor.capacidades_estudio() if motor else {},
        "limites": motor.limites_estudio() if motor else {},
        "animacao": motor.estudio() if motor else None,
        "detalhe": motor.estudio_detalhe() if motor else None,
        "modo_do_culto": (motor.atual() if motor else None) or "parado",
        "piscar_forte": perigoso["id"] if perigoso else None,
    }


@app.get("/api/luz/estudio")
def luz_estudio():
    return jsonify(_retrato_do_estudio(_contexto.get("movimento")))


@app.post("/api/luz/estudio")
def luz_estudio_animar():
    """Liga, troca ou para a animacao do estudio. {"tipo": "parado"} para.

    O corpo traz o tipo, as luzes e tres numeros de 0 a 100. O que esses
    numeros viram (periodo, raio, cerca de pan/tilt) e decidido pelo motor.
    O estrobo NAO passa por aqui: tipo desconhecido e recusado.
    """
    motor = _contexto.get("movimento")
    if motor is None:
        return jsonify({"erro": "o motor de movimento nao carregou"}), 400
    if _contexto.get("luzes") is None:
        return jsonify({"erro": "as luzes estao desligadas neste computador"}), 400
    corpo = request.get_json(silent=True)
    if not isinstance(corpo, dict):
        return jsonify({"erro": "a animacao veio num formato estranho"}), 400
    try:
        motor.definir_estudio(corpo)
    except mod_movimento.ErroMovimento as erro:
        return jsonify({"erro": str(erro)}), 400
    _seguir_cede()

    # Mesmo motivo do /api/luz/modo: parar tem que valer na hora.
    try:
        _contexto["luzes"].reenviar()
    except Exception:
        pass
    return jsonify(_retrato_do_estudio(motor))


# -- YouTube -----------------------------------------------------------------
#
# O OBS comeca e para a transmissao. O que ele NAO alcanca e o que pertence
# ao YouTube: titulo, visibilidade, miniatura — e para onde a transmissao vai.
#
# CADA CANAL TEM SUA PROPRIA AUTORIZACAO, porque o Google amarra o
# consentimento a um canal. Por isso um cliente por canal, e nao um so.
#
# A CHAVE DE TRANSMISSAO NUNCA CHEGA AO NAVEGADOR. O painel escolhe uma chave
# PELO ID; quem busca o valor e grava no OBS e o servidor. Chave na tela e
# chave num print de tela, numa foto, num grupo de WhatsApp.


def _canal_yt(cid):
    canal = (_contexto.get("youtube") or {}).get(str(cid))
    if canal is None:
        return None, (jsonify({"erro": "nao existe canal {!r} no config".format(cid)}), 404)
    return canal, None


def _retrato_canal(cid, canal):
    """O que o painel precisa de um canal. Tolera o canal fora do ar."""
    corpo = {"id": cid, "nome": canal["nome"], "autorizado": False}
    cliente = canal["cliente"]
    if not cliente.autorizado():
        return corpo
    corpo["autorizado"] = True
    try:
        real = cliente.canal()
        corpo["canal_real"] = real
        # Confere o que foi autorizado contra o que o config diz esperar. Ja
        # aconteceu de autorizar o canal errado duas vezes seguidas; com isto
        # na tela, o erro aparece na hora em vez de no domingo.
        if real and canal.get("nome") and real.get("nome") != canal["nome"]:
            corpo["aviso"] = ("o config chama este canal de {!r}, mas quem "
                              "autorizou foi {!r}".format(canal["nome"], real.get("nome")))
    except Exception as erro:
        corpo["erro"] = str(erro)
        return corpo

    for estado in ("active", "upcoming"):
        try:
            t = cliente.transmissao(estado)
        except Exception:
            t = None
        if t:
            corpo["transmissao"] = {
                "estado": estado,
                "id": t["id"],
                "titulo": (t.get("snippet") or {}).get("title"),
                "descricao": (t.get("snippet") or {}).get("description") or "",
                "privacidade": (t.get("status") or {}).get("privacyStatus"),
                "link": cliente.link(t),
                "chave_presa": (t.get("contentDetails") or {}).get("boundStreamId"),
                "entra_sozinha": bool((t.get("contentDetails") or {}).get("enableAutoStart")),
            }
            break
    if "transmissao" not in corpo:
        # Para o formulario de preparar: o titulo da ultima serve de modelo
        # ("Sermao || Pr. Fulano"), e a pessoa so troca o que mudou.
        try:
            ultima = cliente.ultima_concluida()
        except Exception:
            ultima = None
        if ultima:
            corpo["ultima_titulo"] = (ultima.get("snippet") or {}).get("title") or ""
    return corpo


def _chave_do_obs_no_youtube(cliente):
    """Qual chave do YouTube o OBS esta usando. Devolve o id (nunca o valor).

    Primeiro pergunta ao OBS. Se o OBS nao responde, usa a chave da ultima
    transmissao do canal — que em 12/11 era a mesma ("Culto") em todas as
    oito ultimas.
    """
    obs = _contexto.get("obs")
    if obs is not None:
        try:
            atual = (obs.pedir("GetStreamServiceSettings")
                     .get("streamServiceSettings") or {}).get("key")
            if atual:
                for k in cliente.chaves():
                    if cliente.chave_de(k["id"])["chave"] == atual:
                        return k["id"], "a chave que o OBS esta usando"
        except Exception:
            pass
    ultima = cliente.ultima_concluida()
    presa = ((ultima or {}).get("contentDetails") or {}).get("boundStreamId")
    if presa:
        return presa, "a chave da ultima transmissao (o OBS nao respondeu)"
    return None, None


@app.post("/api/youtube/<cid>/preparar")
def youtube_preparar(cid):
    """Cria a transmissao de hoje antes de o OBS comecar. Ver ClienteYouTube.preparar."""
    canal, falha = _canal_yt(cid)
    if falha:
        return falha
    corpo = request.get_json(silent=True) or {}
    cliente = canal["cliente"]

    # Com o OBS no ar, a chave ja esta presa a uma transmissao AO VIVO. Prender
    # outra na mesma chave nesse momento e mexer no que o publico esta vendo.
    obs = _contexto.get("obs")
    if obs is not None:
        try:
            if obs.pedir("GetStreamStatus").get("outputActive"):
                return jsonify({"erro": "o OBS esta transmitindo agora. Prepare a "
                                        "proxima depois de parar esta."}), 409
        except Exception:
            pass

    try:
        id_stream, de_onde = _chave_do_obs_no_youtube(cliente)
        if not id_stream:
            return jsonify({"erro": "nao consegui saber qual chave o OBS usa"}), 409
        ultima = cliente.ultima_concluida()
        b, criada = cliente.preparar(
            corpo.get("titulo"), id_stream,
            privacidade=corpo.get("privacidade") or "unlisted",
            descricao=((ultima or {}).get("snippet") or {}).get("description"))
    except mod_youtube.ErroYouTube as erro:
        return jsonify({"erro": str(erro)}), 400
    print("  [youtube] transmissao {} ({}) presa a {}".format(
        "criada" if criada else "ja existia", b.get("id"), de_onde))
    retrato = _retrato_canal(cid, canal)
    retrato["criada"] = criada
    return jsonify(retrato)


@app.get("/youtube")
def pagina_youtube():
    return send_from_directory(RAIZ, "youtube.html")


@app.get("/api/youtube")
def youtube_estado():
    canais = _contexto.get("youtube") or {}
    if not canais:
        return jsonify({"erro": "o bloco youtube do config.yaml esta desligado "
                                "ou sem canais"}), 400
    return jsonify({"canais": [_retrato_canal(cid, c) for cid, c in canais.items()]})


@app.get("/api/youtube/<cid>/autorizacao")
def youtube_url_autorizacao(cid):
    """A URL para autorizar este canal. Quem abre e a pessoa, no navegador."""
    canal, falha = _canal_yt(cid)
    if falha:
        return falha
    try:
        return jsonify({"url": canal["cliente"].url_de_autorizacao(
            conta=request.args.get("conta") or None)})
    except mod_youtube.ErroYouTube as erro:
        return jsonify({"erro": str(erro)}), 400


@app.post("/api/youtube/<cid>/codigo")
def youtube_trocar_codigo(cid):
    """Troca por token um codigo obtido noutra maquina.

    O retorno da autorizacao vai para localhost, e localhost e sempre a
    maquina de quem abriu o navegador. Autorizando do celular ou de outro
    PC, o codigo precisa voltar por aqui.
    """
    canal, falha = _canal_yt(cid)
    if falha:
        return falha
    corpo = request.get_json(silent=True) or {}
    try:
        canal["cliente"].trocar_codigo(corpo.get("codigo") or "")
    except mod_youtube.ErroYouTube as erro:
        return jsonify({"erro": str(erro)}), 400
    return jsonify(_retrato_canal(cid, canal))


@app.post("/api/youtube/<cid>/transmissao")
def youtube_atualizar(cid):
    """Muda titulo e/ou visibilidade da transmissao atual."""
    canal, falha = _canal_yt(cid)
    if falha:
        return falha
    corpo = request.get_json(silent=True) or {}
    cliente = canal["cliente"]
    try:
        atual = cliente.transmissao("active") or cliente.transmissao("upcoming")
        if not atual:
            return jsonify({"erro": "nao ha transmissao ativa nem agendada neste "
                                    "canal — crie uma no YouTube primeiro"}), 404
        cliente.atualizar(atual,
                          titulo=corpo.get("titulo"),
                          descricao=corpo.get("descricao"),
                          privacidade=corpo.get("privacidade"))
    except mod_youtube.ErroYouTube as erro:
        return jsonify({"erro": str(erro)}), 400
    return jsonify(_retrato_canal(cid, canal))


@app.get("/api/youtube/<cid>/chaves")
def youtube_chaves(cid):
    """As chaves do canal, SEM VALOR, e qual delas o OBS esta usando."""
    canal, falha = _canal_yt(cid)
    if falha:
        return falha
    cliente = canal["cliente"]
    try:
        chaves = cliente.chaves()
    except mod_youtube.ErroYouTube as erro:
        return jsonify({"erro": str(erro)}), 400

    # Compara sem revelar: so diz qual BATE com a que esta no OBS.
    em_uso = None
    obs = _contexto.get("obs")
    if obs is not None:
        try:
            atual = (obs.pedir("GetStreamServiceSettings")
                     .get("streamServiceSettings") or {}).get("key")
            for k in chaves:
                if atual and cliente.chave_de(k["id"])["chave"] == atual:
                    em_uso = k["id"]
                    break
        except Exception:
            pass
    return jsonify({"chaves": chaves, "no_obs": em_uso})


@app.post("/api/youtube/<cid>/chave/<id_chave>")
def youtube_aplicar_chave(cid, id_chave):
    """Grava no OBS a chave escolhida. O valor nao passa pelo navegador.

    NAO EXISTE PASSO DE CUE QUE FACA ISTO, de proposito: trocar o destino da
    transmissao no meio de um culto por acidente e o tipo de erro que a
    equipe so descobre quando alguem avisa que o video saiu no canal errado.
    """
    canal, falha = _canal_yt(cid)
    if falha:
        return falha
    obs = _contexto.get("obs")
    if obs is None:
        return jsonify({"erro": "OBS desligado no config.yaml"}), 400

    try:
        dados = canal["cliente"].chave_de(id_chave)
    except mod_youtube.ErroYouTube as erro:
        return jsonify({"erro": str(erro)}), 400

    try:
        _gravar_chave_no_obs(obs, dados)
    except Exception as erro:
        return jsonify({"erro": "nao consegui gravar no OBS: {}".format(erro)}), 502

    return jsonify({"aplicado": True, "canal": canal["nome"]})


def _gravar_chave_no_obs(obs, dados):
    """Poe no OBS uma chave do YouTube ({"chave", "servidor"}). O valor nunca
    passa pelo navegador nem por log."""
    atual = obs.pedir("GetStreamServiceSettings")
    cfg_atual = dict(atual.get("streamServiceSettings") or {})
    # Guarda o que estava la antes de sobrescrever. Se a chave anterior
    # for de outro canal, ela pode nao estar a mao na hora de voltar.
    guarda = os.path.join(DADOS, "_obs_stream_anterior.json")
    if not os.path.exists(guarda):
        with open(guarda, "w", encoding="utf-8") as arquivo:
            json.dump({"streamServiceType": atual.get("streamServiceType"),
                       "streamServiceSettings": cfg_atual}, arquivo)
    novo = dict(cfg_atual)
    novo["key"] = dados["chave"]
    if dados.get("servidor"):
        novo["server"] = dados["servidor"]
    obs.pedir("SetStreamServiceSettings", {
        "streamServiceType": atual.get("streamServiceType") or "rtmp_common",
        "streamServiceSettings": novo,
    })


# -- o YouTube esta recebendo? (ponte/recepcao.py) -----------------------------
_recepcao = {"valor": None}


def _chave_que_esta_no_obs():
    """So para comparar com as chaves do canal. Nunca e guardada nem escrita."""
    obs = _contexto.get("obs_saude")
    if obs is None:
        return None
    try:
        return (obs.pedir("GetStreamServiceSettings").get("streamServiceSettings") or {}).get("key")
    except Exception:
        return None


def _enviando_ha():
    obs = _estado.get("obs") or {}
    if not obs.get("transmitindo") or obs.get("tempo_ms") is None:
        return None
    return obs["tempo_ms"] / 1000.0


def _montar_recepcao():
    def clientes():
        return [(canal["nome"], canal["cliente"]) for canal in (_contexto.get("youtube") or {}).values()
                if canal["cliente"].autorizado()]
    return mod_recepcao.VigiaDaRecepcao(
        clientes, _chave_que_esta_no_obs, _enviando_ha,
        lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "ponte"))


def _acao_da_recepcao(tipo):
    """As tres saidas de um toque para quando o YouTube nao recebe. Devolve
    (corpo, codigo). So a pedido de alguem; nada disto acontece sozinho."""
    vigia = _recepcao["valor"]
    obs = _contexto.get("obs")
    if vigia is None:
        return {"erro": "este PC não confere o YouTube"}, 400
    if tipo == "yt_iniciar":
        return vigia.iniciar_no_youtube()
    if obs is None:
        return {"erro": "a transmissão está desligada neste PC"}, 400
    if tipo == "yt_usar_chave":
        cliente, id_stream = vigia.stream_da_transmissao()
        if cliente is None:
            return {"erro": "não achei a chave da transmissão de hoje. Espere a próxima conferência."}, 409
        _gravar_chave_no_obs(obs, cliente.chave_de(id_stream))
        vigia.conferir_ja()
        return {"ok": True, "titulo": "Chave da transmissão de hoje posta no OBS",
                "detalhe": "toque em Reconectar o OBS para ela valer"}, 200
    if tipo == "yt_reconectar":
        # Parar e comecar de novo: o OBS so usa uma chave nova, ou refaz uma
        # ligacao morta, num envio novo. Quem assiste ve alguns segundos fora.
        try:
            obs.pedir("StopStream")
        except Exception:
            pass
        for _ in range(20):
            time.sleep(0.5)
            try:
                if not obs.pedir("GetStreamStatus").get("outputActive"):
                    break
            except Exception:
                break
        obs.pedir("StartStream")
        vigia.conferir_ja()
        _pedir_estado_ja()
        return {"ok": True, "titulo": "OBS reconectado ao YouTube", "detalhe": "conferindo se chegou"}, 200
    return {"erro": "o painel não sabe fazer isso"}, 400


def _sistema(nome, estado, detalhe):
    return {"nome": nome, "estado": estado, "detalhe": detalhe}


# ---------------------------------------------------------------------------
#  CHEGADA — o guia de quem chega para o culto
#
#  O conteudo e a logica moram em chegada.yaml e ponte/chegada.py. Aqui fica
#  so a cola: as rotas, e as funcoes que o guia precisa desta casa (rodar uma
#  cue respeitando a trava, trocar a ordem, refazer os clientes do OBS quando
#  o notebook muda de endereco).
# ---------------------------------------------------------------------------
_chegada = None
_luz_vista = {"em": None, "de": None}
_obs_host = {"valor": None}


def _args_obs(host=None):
    conf = _config.get("obs") or {}
    return (host or _obs_host["valor"] or conf.get("host", "127.0.0.1"),
            conf.get("porta", 4455), conf.get("senha", ""))


def _trocar_host_obs(host):
    """Refaz os clientes do OBS apontando para outro endereco.

    So em memoria, de proposito: escrever o config.yaml por codigo apagaria os
    comentarios dele. No proximo reinicio a ponte parte do endereco do config
    e, se ele estiver velho, reacha de novo pelo MAC em alguns segundos.
    """
    if not (_config.get("obs") or {}).get("ativo"):
        return
    _obs_host["valor"] = host
    argumentos = _args_obs()
    _contexto["obs"] = ClienteOBS(*argumentos)
    _contexto["obs_saude"] = ClienteOBS(*argumentos, timeout=3.5, tentativas=1)
    if _pecas.get("imagem") is not None:
        _pecas["imagem"].trocar_cliente(ClienteOBS(*argumentos, timeout=3.5, tentativas=1))
    if _pecas.get("imagem_previa") is not None:
        _pecas["imagem_previa"].trocar_cliente(ClienteOBS(*argumentos, timeout=3.5, tentativas=1))
    if _pecas.get("seguir") is not None:
        _pecas["seguir"].trocar_cliente(ClienteOBS(*argumentos, timeout=2.0, tentativas=1))


def _cue_interna(cue_id):
    """Roda uma cue a pedido do guia, com a MESMA trava dos botoes do painel."""
    cue = _cues_por_id.get(cue_id)
    if cue is None:
        return False, "a cue '{}' nao existe no config.yaml".format(cue_id)
    if not _tranca_de_cue.acquire(blocking=False):
        return False, "outra cue esta rodando — tente de novo em instantes"
    try:
        resultados = executar(_sem_luz(cue), _contexto)
    finally:
        _tranca_de_cue.release()
    ruins = [p for p in resultados if p.get("estado") == "erro"]
    if ruins:
        return False, "; ".join(str(p.get("detalhe") or p.get("erro") or p) for p in ruins)
    return True, "{}: feito".format(cue.get("nome", cue_id))


def _ordem_interna(ordem_id):
    with _tranca_ordem:
        if not _carregar_ordem(ordem_id):
            return False, "a ordem '{}' nao existe".format(ordem_id)
        nome = _ordem["nome"]
    _salvar_ponteiro()
    return True, "ordem de hoje: {}".format(nome)


def _ordens_para_o_guia():
    with _tranca_ordem:
        carregada = _retrato_da_ordem()
    return {"carregada": carregada,
            "disponiveis": [{"id": o["id"], "nome": o["nome"]}
                            for o in _ordens_por_id.values()]}


def _estado_para_o_guia():
    with _tranca_estado:
        return dict(_estado)


def _montar_chegada():
    def novo_obs():
        if not (_config.get("obs") or {}).get("ativo"):
            return None
        return ClienteOBS(*_args_obs(), timeout=3.5, tentativas=1)

    def novo_holyrics():
        conf = _config.get("holyrics") or {}
        if not conf.get("ativo"):
            return None
        return ClienteHolyrics(conf.get("host", "127.0.0.1"), conf.get("porta", 8091),
                               conf.get("token", ""), timeout=3.0)

    return mod_chegada.Chegada(RAIZ, dados=DADOS, servicos={
        "contexto": lambda: _contexto,
        "estado": _estado_para_o_guia,
        "luz_vista": lambda: (_luz_vista["em"], _luz_vista["de"]),
        "rodar_cue": _cue_interna,
        "carregar_ordem": _ordem_interna,
        "ordens": _ordens_para_o_guia,
        "trocar_host_obs": _trocar_host_obs,
        "host_obs": lambda: _args_obs()[0],
        "novo_obs": novo_obs,
        "novo_holyrics": novo_holyrics,
    })


@app.get("/chegada")
def pagina_chegada():
    return send_from_directory(RAIZ, "chegada.html")


@app.get("/api/chegada")
def chegada_retrato():
    return jsonify(_chegada.retrato())


@app.post("/api/chegada/feito/<passo_id>")
def chegada_marcar(passo_id):
    corpo = request.get_json(silent=True) or {}
    try:
        _chegada.marcar(passo_id, feito=bool(corpo.get("feito", True)),
                        forcado=bool(corpo.get("forcado")))
    except mod_chegada.ErroChegada as erro:
        return jsonify({"erro": str(erro)}), 400
    return jsonify(_chegada.retrato())


@app.post("/api/chegada/acao/<passo_id>")
def chegada_agir(passo_id):
    try:
        resultado = _chegada.agir(passo_id, request.get_json(silent=True) or {})
    except mod_chegada.ErroChegada as erro:
        return jsonify({"ok": False, "texto": str(erro)}), 400
    resultado["chegada"] = _chegada.retrato()
    return jsonify(resultado)


@app.post("/api/chegada/recomecar")
def chegada_recomecar():
    _chegada.recomecar()
    return jsonify(_chegada.retrato())


@app.get("/api/chegada/imagem")
def chegada_imagem():
    try:
        dados, tipo = _chegada.imagem_do_obs()
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 502
    resposta = Response(dados, mimetype=tipo)
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


@app.post("/api/chegada/culto")
def chegada_culto():
    corpo = request.get_json(silent=True) or {}
    try:
        _chegada.definir_culto(corpo.get("ordem"), corpo.get("hora"), corpo.get("presentes"))
    except mod_chegada.ErroChegada as erro:
        return jsonify({"erro": str(erro)}), 400
    return jsonify(_chegada.retrato())


# ---------------------------------------------------------------------------
#  A MAQUINA E O SEU PAPEL
#
#  O projeto e UM SO, instalado igual em todo PC. O que muda de uma maquina
#  para outra e o PAPEL, escrito num arquivo pequeno ao lado (maquina.yaml):
#
#      papel: holyrics | transmissao | som
#      principal: http://192.168.1.143:8700     (so nas que nao sao a principal)
#
#  O papel decide duas coisas: QUAL PAGINA abre quando o PC liga (/aqui), e
#  QUEM RESPONDE as perguntas do guia. A maquina "holyrics" e a principal:
#  mede, guarda o progresso e executa. As outras sao janelas para ela — a
#  pagina e servida daqui, mas o estado vem de la, e uma marca feita aqui e
#  entregue la. Assim o celular, o notebook e o PC do som veem a mesma coisa.
#
#  Por que o projeto inteiro em toda maquina, e nao um "cliente leve" nas
#  secundarias: e o que deixa qualquer uma ASSUMIR o papel de principal no dia
#  em que a principal morrer — troca-se uma linha do maquina.yaml. Isso ainda
#  e manual; a troca automatica nao existe.
#
#  PONTE_PAPEL e PONTE_PRINCIPAL, no ambiente, passam por cima do arquivo:
#  servem para subir os tres papeis numa maquina so e testar a conversa.
# ---------------------------------------------------------------------------
CAMINHO_MAQUINA = os.path.join(RAIZ, "maquina.yaml")
PAPEIS = {
    "holyrics": "PC do Holyrics",
    "transmissao": "Notebook da transmissão",
    "som": "PC do som",
}
_maquina = {"papel": "holyrics", "nome": PAPEIS["holyrics"], "principal": None}
_porta = {"valor": 8700}
_fatos = {"em": 0.0, "dados": {}}


def _carregar_maquina():
    dados = {}
    try:
        if os.path.exists(CAMINHO_MAQUINA):
            with open(CAMINHO_MAQUINA, "r", encoding="utf-8-sig") as arquivo:
                dados = yaml.safe_load(arquivo) or {}
    except Exception as erro:
        print("[aviso] maquina.yaml ignorado: {}".format(erro))
    papel = str(os.environ.get("PONTE_PAPEL") or dados.get("papel") or "holyrics").strip()
    if papel not in PAPEIS:
        print("[aviso] papel '{}' nao existe; usando 'holyrics'".format(papel))
        papel = "holyrics"
    principal = os.environ.get("PONTE_PRINCIPAL") or dados.get("principal")
    # `base: desligada` no maquina.yaml (ou PONTE_BASE=desligada) tira a Base
    # da igreja deste PC. O registro em arquivo continua.
    base = os.environ.get("PONTE_BASE")
    if base is None:
        base = dados.get("base", "ligada")
    _maquina["base"] = not (base is False or str(base).strip().lower() in
                            ("desligada", "desligado", "false", "nao", "não", "off", "0"))
    # Passo B: `base_valendo` liga a Base como fonte de documentos neste PC,
    # `base_arquivo` desliga (e vence). Lista de nomes ou "todos".
    for chave, variavel in (("base_valendo", "PONTE_BASE_VALENDO"), ("base_arquivo", "PONTE_BASE_ARQUIVO")):
        valor = os.environ[variavel] if variavel in os.environ else dados.get(chave)
        _maquina[chave] = _lista_de_documentos(valor)
    _maquina.update({
        # `atualizar: nunca` no maquina.yaml: este PC nao se atualiza sozinho
        # nem mostra o aviso (e o PC de quem desenvolve o projeto).
        "atualizar": str(dados.get("atualizar") or "").strip().lower(),
        "papel": papel,
        "nome": str(dados.get("nome") or PAPEIS[papel]),
        # A principal nao tem principal: ela e a ponta da linha.
        "principal": str(principal).rstrip("/") if principal and papel != "holyrics" else None,
    })
    if papel != "holyrics" and not _maquina["principal"]:
        print("[aviso] papel '{}' sem 'principal' no maquina.yaml: a pagina deste PC "
              "nao vai ter de onde ler o estado do culto".format(papel))


def _lista_de_documentos(valor):
    """("nome", ...) de um texto separado por virgula ou de uma lista YAML."""
    if isinstance(valor, str):
        itens = valor.split(",")
    elif isinstance(valor, (list, tuple)):
        itens = valor
    else:
        return ()
    return tuple(sorted({str(i).strip() for i in itens if str(i).strip()}))


def _pedir_ao_principal(metodo, caminho, corpo=None, timeout=4.0, cru=False, cabecalhos=None):
    """Fala com a maquina principal. Devolve (corpo, codigo_http).
    `cabecalhos` se soma aos de sempre (a copia da Base leva o pareamento)."""
    import urllib.error
    import urllib.parse
    import urllib.request
    dados = json.dumps(corpo or {}).encode("utf-8") if metodo == "POST" else None
    pedido = urllib.request.Request(
        _maquina["principal"] + caminho, data=dados, method=metodo,
        headers=dict({"Content-Type": "application/json",
                      # A principal anota quem falou com ela: e assim que o painel
                      # (e a versao web) sabem quais PCs estao vivos e em que versao.
                      "X-Ponte-Maquina": urllib.parse.quote(_maquina["nome"]),
                      "X-Ponte-Papel": _maquina["papel"],
                      "X-Ponte-Versao": _atualizacao["aqui"] or ""}, **(cabecalhos or {})))
    try:
        with urllib.request.urlopen(pedido, timeout=timeout) as resposta:
            bruto = resposta.read()
            if cru:
                return (bruto, resposta.headers.get("Content-Type", "")), resposta.status
            return json.loads(bruto.decode("utf-8")), resposta.status
    except urllib.error.HTTPError as erro:
        try:
            return json.loads(erro.read().decode("utf-8")), erro.code
        except Exception:
            return {"erro": "a principal respondeu {}".format(erro.code)}, erro.code


def _fatos_locais():
    """O que da para saber SO olhando para este PC: que programas estao abertos.

    E o que deixa a pagina do notebook dizer "OBS aberto" mesmo se a rede ate
    a principal estiver ruim. Guardado por 5 segundos: `tasklist` nao e de
    graca, e a pagina pergunta a cada 3.
    """
    if time.time() - _fatos["em"] > 5:
        try:
            saida = subprocess.run(
                ["tasklist", "/FO", "CSV", "/NH"], capture_output=True, timeout=6,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            ).stdout.decode("cp850", errors="ignore").lower()
        except Exception:
            saida = ""
        _fatos["dados"] = {
            "obs_aberto": "obs64.exe" in saida or "obs32.exe" in saida,
            "reaper_aberto": "reaper.exe" in saida,
            "holyrics_aberto": "holyrics.exe" in saida,
        }
        _fatos["em"] = time.time()
    return dict(_fatos["dados"])


# -- o espelho na versao web -------------------------------------------------
_espelho = {"valor": None}


def _pedido_da_web(comando):
    """Executa aqui um pedido que alguem fez na versao web.

    So aceita os quatro tipos que a tela do guia sabe fazer. Qualquer outra
    coisa e ignorada: a web e uma maquina na internet, e o que ela pode pedir
    para a igreja tem que caber numa lista curta e conhecida.
    """
    tipo = comando.get("tipo")
    passo = str(comando.get("passo") or "")
    corpo = comando.get("corpo") or {}
    # O guia pela web tambem respeita "aceitar comandos pela web" (contexto
    # §9.3: com "so mostra", dava para iniciar a transmissao pelo guia).
    if tipo in ("feito", "acao", "culto", "recomecar") and not _remoto_aceita():
        _anotar("Pedido do guia pela web recusado", False, "os comandos pela web estão desligados", "web")
        return
    if tipo == "feito":
        _chegada.marcar(passo, feito=bool(corpo.get("feito", True)),
                        forcado=bool(corpo.get("forcado")))
    elif tipo == "acao":
        _chegada.agir(passo, corpo)
    elif tipo == "culto":
        _chegada.definir_culto(corpo.get("ordem"), corpo.get("hora"), corpo.get("presentes"))
    elif tipo == "recomecar":
        _chegada.recomecar()
    elif tipo == "painel":
        # O painel do culto, pela web. A lista do que pode ser pedido e a
        # mesma do painel local (_acao_do_painel), e a chave "aceitar comandos
        # pela web" e conferida la dentro. O resultado volta para a web.
        ident = str(corpo.pop("id_pedido", "") or "")[:20]
        resultado, codigo = _acao_do_painel(corpo, "web")
        if ident:
            _resultados_web.appendleft({"id": ident, "ok": codigo == 200 and resultado.get("ok", True) is not False,
                                        "titulo": resultado.get("titulo") or resultado.get("erro") or "",
                                        "detalhe": resultado.get("detalhe") or "", "em": time.time()})
    elif tipo == "som":
        # Acao de mesa (ou pareamento) pedida de longe. Quem decide e o PC do
        # som (ponte/som/remoto.py): aparelho pareado, perfil, flag
        # controle_longe, validade e repeticao. Nao passa pela chave "aceitar
        # comandos pela web": o som tem a chave dele, no PC do som.
        ident = str(corpo.get("id_pedido") or "")[:20]
        r = _som_remoto_pedir(corpo)
        if ident:
            _resultados_web.appendleft({"id": ident, "ok": bool(r.get("ok")), "titulo": r.get("titulo") or "",
                                        "detalhe": r.get("detalhe") or "", "em": time.time()})
        _som_web["em"] = 0          # o retrato do som segue no proximo envio
    elif tipo == "musico":
        # O toque do musico pelo celular, vindo pela internet. Como o do
        # pregador: o link e a autorizacao, e o codigo e conferido aqui.
        if _ao_vivo["valor"] is not None:
            _ao_vivo["valor"].musico_agir(str(corpo.get("codigo") or ""), str(corpo.get("acao") or ""), corpo)
    elif tipo == "pregador":
        # O toque do pregador pelo celular, vindo pela internet. Nao passa
        # pela chave "aceita comandos": o link dele e uma autorizacao a parte,
        # dada neste culto, e o codigo e conferido de novo aqui.
        if _ao_vivo["valor"] is not None:
            _ao_vivo["valor"].pregador_passar(
                str(corpo.get("codigo") or ""), corpo.get("para"), corpo.get("visto"))
    else:
        print("  [espelho] pedido desconhecido ignorado: {!r}".format(tipo))


def _conteudo_para_a_web():
    if _ao_vivo["valor"] is None:
        return None, None
    conteudo = _ao_vivo["valor"].conteudo()
    return conteudo["versao"], conteudo


def _montar_espelho():
    conf = _config.get("web") or {}
    if _config.get("_isolado"):
        return None
    # PONTE_WEB_URL / PONTE_WEB_CHAVE no ambiente servem para testar contra
    # uma versao web rodando nesta propria maquina, sem tocar no config.
    url = os.environ.get("PONTE_WEB_URL") or (conf.get("url") if conf.get("ativo") else None)
    chave = os.environ.get("PONTE_WEB_CHAVE") or conf.get("chave")
    if not url or _maquina["principal"] is not None:
        return None
    if not chave or str(chave).startswith("COLE-AQUI"):
        print("[aviso] versao web ligada no config, mas sem chave: espelho desligado")
        return None
    return mod_espelho.Espelho(url, chave, _chegada.retrato, _pedido_da_web,
                               nome=_maquina["nome"],
                               # `rede`: onde este PC atende na rede da igreja.
                               # E o que deixa o PC do som achar este aqui
                               # quando o roteador troca o endereco.
                               extra=lambda: {"painel": _retrato_do_painel(), "som": _som_para_a_web(),
                                              "rede": {"enderecos": mod_achar.enderecos_locais(
                                                  _porta["valor"])}},
                               conteudo=_conteudo_para_a_web)


# -- o som de longe (ponte/som/remoto.py) -------------------------------------
# A principal leva o retrato curto do som para a web e traz os pedidos de la.
# Com o estudio aqui mesmo, fala direto; senao, com o PC do som (som.dono),
# pela chave do repasse (CONTRATOS.md 9.4). Sem chave nao ha som de longe.
_som_web = {"em": 0, "dados": None}


def _som_dono_e_chave():
    return _som_dono(), _som_chave()


def _som_ao_dono(metodo, caminho, corpo=None, timeout=5.0):
    """Pede ao PC do som com a chave (o mesmo repasse de _som_pedir). -> (corpo, codigo)."""
    if not all(_som_dono_e_chave()):
        return {"erro": "sem PC do som com chave de repasse"}, 503
    return _som_pedir(metodo, caminho.replace("/api/som/", "", 1), corpo, autor="pedido de longe", timeout=timeout)


def _som_remoto_pedir(corpo):
    est = _som["estudio"]
    if est is not None:
        return est.remoto.pedido(est, corpo)
    resposta, codigo = _som_ao_dono("POST", "/api/som/remoto/pedido", corpo, timeout=60.0)
    if codigo != 200:
        return {"ok": False, "titulo": "Recusado", "detalhe": resposta.get("erro") or "o PC do som recusou"}
    return {"ok": bool(resposta.get("resultado_ok")), "titulo": resposta.get("titulo") or "",
            "detalhe": resposta.get("detalhe") or ""}


def _som_para_a_web():
    """Retrato curto do som (so hashes, sem audio), guardado por 5 s."""
    if time.time() - _som_web["em"] < 5:
        return _som_web["dados"]
    dados = None
    try:
        est = _som["estudio"]
        if est is not None:
            dados = est.remoto_web()
        elif all(_som_dono_e_chave()):
            resposta, codigo = _som_ao_dono("GET", "/api/som/remoto/web", timeout=3.0)
            if codigo == 200:
                dados = {k: resposta.get(k) for k in ("versao", "ativo", "em", "codigos", "aparelhos", "acoes",
                                                      "estado")}
    except Exception as erro:
        print("  [som] retrato para a web falhou: {}".format(erro))
    _som_web.update(em=time.time(), dados=dados)
    return dados


# -- o cofre na versao web ----------------------------------------------------
_cofre = {"valor": None}


def _montar_cofre():
    """So a principal guarda, e so se a versao web estiver ligada. `cofre:
    false` no bloco `web` do config desliga, para quem nao quer a
    configuracao fora da igreja."""
    conf = _config.get("web") or {}
    url = os.environ.get("PONTE_WEB_URL") or (conf.get("url") if conf.get("ativo") else None)
    chave = os.environ.get("PONTE_WEB_CHAVE") or conf.get("chave")
    if not url or not chave or str(chave).startswith("COLE-AQUI"):
        return None
    if _maquina["principal"] is not None or conf.get("cofre") is False:
        return None
    # A Base vai junto, num pacote so (base.json), quando a revisao muda.
    return mod_cofre.Cofre(url, chave, RAIZ, nome=_maquina["nome"], base=_base, registrar=_registro.anotar)


@app.get("/aqui")
def pagina_aqui():
    """A pagina DESTE PC: a que abre sozinha quando ele liga.

    No PC principal (o do Holyrics), quando quem abre e o LANCADOR
    (iniciar-ponte.ps1 abre /aqui?inicio=1), a Ponte vai direto ao painel do
    operador, com o tour rapido e a aba de preparacao. Os links de /aqui do
    painel antigo (sem ?inicio) continuam abrindo o passo a passo."""
    if _maquina["principal"] is None and _maquina["papel"] == "holyrics" and request.args.get("inicio"):
        return redirect("/?inicio=1")
    return send_from_directory(RAIZ, "aqui.html")


@app.get("/luz-paleta.js")
def luz_paleta_js():
    return send_from_directory(RAIZ, "luz-paleta.js")


@app.get("/guia.js")
def guia_js():
    return send_from_directory(RAIZ, "guia.js")


@app.get("/guia.css")
def guia_css():
    return send_from_directory(RAIZ, "guia.css")


@app.get("/api/aqui")
def aqui_retrato():
    corpo = {
        "papel": _maquina["papel"], "nome": _maquina["nome"],
        "e_principal": _maquina["principal"] is None,
        "local": _fatos_locais(),
        # O endereco que o voluntario abre no celular e sempre o da PRINCIPAL.
        "painel_local": _maquina["principal"]
                        or "http://{}:{}".format(_ip_da_rede(), _porta["valor"]),
        "principal_ok": True, "chegada": None,
        "web": _espelho["valor"].retrato() if _espelho["valor"] else None,
        "cofre": _cofre["valor"].retrato() if _cofre["valor"] else None,
        "atualizacao": _retrato_da_atualizacao(),
    }
    if _maquina["principal"] is None:
        corpo["chegada"] = _chegada.retrato()
        return jsonify(corpo)
    try:
        dados, codigo = _pedir_ao_principal("GET", "/api/chegada")
        if codigo != 200:
            raise RuntimeError(dados.get("erro") or codigo)
        corpo["chegada"] = dados
    except Exception as erro:
        corpo["principal_ok"] = False
        corpo["erro"] = "sem contato com o PC do Holyrics: {}".format(erro)
        explicacao = _procurador["valor"].explicar() if _procurador["valor"] else None
        if explicacao:
            corpo["erro"] = explicacao
    return jsonify(corpo)


# -- achar o principal quando o endereco dele muda -----------------------------
_procurador = {"valor": None}


def _gravar_texto(nome, transformar):
    caminho = os.path.join(RAIZ, nome)
    try:
        with open(caminho, encoding="utf-8") as arq:
            antes = arq.read()
    except OSError:
        return
    depois = transformar(antes)
    if depois == antes:
        return
    provisorio = caminho + ".novo"
    with open(provisorio, "w", encoding="utf-8", newline="") as arq:
        arq.write(depois)
    os.replace(provisorio, caminho)


def _trocar_principal(url):
    """Passa a falar com o principal em `url`, agora e nos proximos boots."""
    _maquina["principal"] = url
    seguidor = _contexto.get("seguidor")
    if seguidor is not None:
        seguidor.trocar_url(url)
    try:
        _gravar_texto("maquina.yaml", lambda t: mod_achar.com_principal(t, url))
        _gravar_texto("config.yaml", lambda t: mod_achar.com_url_do_seguidor(t, url))
    except OSError as erro:
        print("  [principal] troquei o endereco, mas nao consegui gravar: {}".format(erro))


def _local_ou_principal(caminho, local, timeout=4.0):
    """Executa aqui, se esta maquina e a principal; senao entrega a ela.

    `caminho` e o mesmo nos dois lados (/api/chegada/...). E isso que faz uma
    marca feita no PC do som aparecer no celular: ela nunca fica aqui.
    """
    corpo = request.get_json(silent=True) or {}
    if _maquina["principal"] is None:
        return local(corpo)
    try:
        dados, codigo = _pedir_ao_principal("POST", caminho, corpo, timeout=timeout)
    except Exception as erro:
        return jsonify({"ok": False, "erro": "sem contato com o PC do Holyrics: {}".format(erro),
                        "texto": "sem contato com o PC do Holyrics"}), 502
    return jsonify(dados), codigo


@app.post("/api/aqui/feito/<passo_id>")
def aqui_marcar(passo_id):
    return _local_ou_principal("/api/chegada/feito/" + passo_id,
                               lambda corpo: chegada_marcar(passo_id))


@app.post("/api/aqui/acao/<passo_id>")
def aqui_agir(passo_id):
    # 130s: abrir o retorno na TV leva uns 20 e o script tem ate 120.
    return _local_ou_principal("/api/chegada/acao/" + passo_id,
                               lambda corpo: chegada_agir(passo_id), timeout=130.0)


@app.post("/api/aqui/culto")
def aqui_culto():
    return _local_ou_principal("/api/chegada/culto", lambda corpo: chegada_culto())


@app.post("/api/aqui/recomecar")
def aqui_recomecar():
    return _local_ou_principal("/api/chegada/recomecar", lambda corpo: chegada_recomecar())


@app.get("/api/aqui/imagem")
def aqui_imagem():
    if _maquina["principal"] is None:
        return chegada_imagem()
    try:
        (dados, tipo), codigo = _pedir_ao_principal(
            "GET", "/api/chegada/imagem", timeout=15.0, cru=True)
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 502
    resposta = Response(dados, mimetype=(tipo or "image/jpeg").split(";")[0], status=codigo)
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


# -- o pacote para instalar em outro PC --------------------------------------
#
# A versao web tem o seu /baixar, mas ela depende de VPS e de internet. Este
# aqui entrega o MESMO pacote pela rede da igreja: o notebook abre o painel,
# clica em "Instalar em outro PC" e recebe o projeto.
#
# E UMA LISTA DO QUE ENTRA, nao do que fica de fora — e a diferenca importa.
# Esta pasta tem o token do Holyrics, a senha do OBS, as credenciais do
# YouTube, um backup do OBS com a chave de transmissao e o acervo de letras.
# Com lista de exclusao, o proximo arquivo sensivel que alguem criar aqui
# viajaria junto sem ninguem perceber. Com lista de inclusao, arquivo novo so
# viaja se alguem escrever o nome dele abaixo.
PACOTE = (
    "app.py", "requirements.txt", "INSTALAR.md",
    "painel.html", "ao-vivo.html", "ao-vivo.css", "ao-vivo.js", "operador.html", "operador.css", "operador.js", "letra.js", "letra.css", "conteudo.html", "conteudo.js", "parear.html", "historico.html", "configuracoes.html", "templo.html", "templo.js", "templo-render.js", "templo.css", "beam.html", "beam.js", "beam.css", "calibrar.html", "calibrar.js", "calibrar-palco.html", "calibrar-palco.js", "movimentos.html", "movimentos.js", "movimentos.css", "guia-impresso.html", "pregador.html", "musico.html", "louvor.html", "luzes.html", "cenas.html", "youtube.html",
    "luzes-templo.html", "luzes-templo.js", "luzes-templo.css", "luzes-templo-configurar.html", "luzes-templo-configurar.js",
    "chegada.html", "aqui.html", "letras.html", "guia.js", "guia.css",
    "estudio.html", "camera.html",
    "chegada.yaml", "looks_salvas.yaml", "patch.yaml",
    "config.exemplo.yaml", "maquina.exemplo.yaml", "config.secundaria.yaml",
    "configurar-este-pc.bat", "configurar-este-pc.ps1",
    "iniciar-ponte.bat", "iniciar-ponte.ps1", "iniciar-treino.bat", "iniciar.py", "instalar-do-zero.ps1",
    "ligar-web.py", "ligar-web.bat",
    "gerar_click.py",
    "verificar.py", "verificar_obs.py", "verificar_palavra.py", "descobrir_passador.py", "descobrir_holyrics.py", "descobrir_luzes.py",
)


@app.get("/baixar")
def baixar_pacote():
    import io
    import zipfile
    memoria = io.BytesIO()
    faltando = []
    with zipfile.ZipFile(memoria, "w", zipfile.ZIP_DEFLATED) as pacote:
        for nome in PACOTE:
            caminho = os.path.join(RAIZ, nome)
            if os.path.exists(caminho):
                pacote.write(caminho, os.path.join("ponte-do-culto", nome))
            else:
                faltando.append(nome)
        pasta = os.path.join(RAIZ, "ponte")
        for nome in sorted(os.listdir(pasta)):
            if nome.endswith(".py"):
                pacote.write(os.path.join(pasta, nome), os.path.join("ponte-do-culto", "ponte", nome))
    if faltando:
        print("  [baixar] ficaram de fora por nao existirem aqui: {}".format(", ".join(faltando)))
    memoria.seek(0)
    resposta = Response(memoria.getvalue(), mimetype="application/zip")
    resposta.headers["Content-Disposition"] = 'attachment; filename="ponte-do-culto-pc.zip"'
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


# -- letras do dia -----------------------------------------------------------
#
# Musica que JA ESTA no acervo entra na lista do dia por aqui. Musica nova
# nao: criar musica no acervo pela API exige o Holyrics Plan, que a igreja nao
# tem (conferido em 12/11 — o token nao tem CreateItem). Para musica nova a
# tela formata a letra e a pessoa cola no Holyrics, como sempre fez.
_acervo = {"em": 0.0, "lista": []}


def _sem_acento(texto):
    import unicodedata
    texto = unicodedata.normalize("NFD", str(texto or ""))
    return "".join(c for c in texto if unicodedata.category(c) != "Mn").upper()


def _desembrulhar(corpo):
    return corpo.get("data") if isinstance(corpo, dict) and "data" in corpo else corpo


@app.get("/letras")
def pagina_letras():
    return send_from_directory(RAIZ, "letras.html")


@app.get("/api/letras/acervo")
def letras_acervo():
    cliente = _contexto.get("holyrics")
    if cliente is None:
        return jsonify({"erro": "Holyrics desligado no config.yaml"}), 400
    # 630 musicas a cada tecla digitada seria abuso: guarda por dois minutos.
    if time.time() - _acervo["em"] > 120:
        try:
            _acervo["lista"] = _desembrulhar(cliente.pedir("GetSongs", {})) or []
            _acervo["em"] = time.time()
        except Exception as erro:
            return jsonify({"erro": str(erro)}), 502
    alvo = _sem_acento(request.args.get("q", "")).strip()
    if len(alvo) < 2:
        return jsonify({"total": len(_acervo["lista"]), "musicas": []})
    achadas = [{"id": str(m.get("id")), "titulo": m.get("title") or "",
                "artista": m.get("artist") or ""}
               for m in _acervo["lista"]
               if isinstance(m, dict) and alvo in _sem_acento(m.get("title"))]
    return jsonify({"total": len(_acervo["lista"]), "musicas": achadas[:30]})


@app.get("/api/letras/lista")
def letras_lista():
    cliente = _contexto.get("holyrics")
    if cliente is None:
        return jsonify({"erro": "Holyrics desligado no config.yaml"}), 400
    try:
        lista = _desembrulhar(cliente.pedir("GetLyricsPlaylist", {})) or []
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 502
    return jsonify({"musicas": [{"id": str(m.get("id")), "titulo": m.get("title") or ""}
                                for m in lista if isinstance(m, dict)]})


@app.post("/api/letras/lista/<identificador>")
def letras_por_na_lista(identificador):
    cliente = _contexto.get("holyrics")
    if cliente is None:
        return jsonify({"erro": "Holyrics desligado no config.yaml"}), 400
    try:
        cliente.pedir("AddLyricsToPlaylist", {"id": str(identificador)})
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 502
    return letras_lista()


# -- inicializacao -----------------------------------------------------------


def _ip_da_rede():
    """Descobre o IP desta maquina na rede, pra mostrar no console."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        # Nao conecta de verdade (UDP), so faz o SO escolher a interface de saida.
        sock.connect(("8.8.8.8", 80))
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


# Quanto tempo depois um culto "em andamento" ainda vale ser retomado ao ligar a
# ponte. Passou disso, quem liga esta CHEGANDO para um culto novo (mesmo valor do
# iniciar.py, que tambem nao atualiza no meio de um culto).
RETOMAR_ATE_S = 6 * 3600


def _retomar_ordem(config):
    """Volta para onde o culto estava, se a ponte tiver sido reiniciada NO MEIO dele.

    So retoma se o ponteiro e recente e ha um momento em andamento. Antes retomava
    qualquer ponteiro, de qualquer dia: quem chegava para o culto de domingo via
    a ordem e o momento onde a sexta tinha parado. Devolve True se retomou; senao
    carrega a ordem padrao do zero e devolve False. Nunca estoura: perder o
    ponteiro e chato, mas nao pode impedir a ponte de subir.
    """
    salvo = {}
    try:
        if os.path.exists(CAMINHO_PONTEIRO):
            if time.time() - os.path.getmtime(CAMINHO_PONTEIRO) <= RETOMAR_ATE_S:
                with open(CAMINHO_PONTEIRO, "r", encoding="utf-8") as arquivo:
                    salvo = json.load(arquivo) or {}
    except Exception:
        salvo = {}
    if not isinstance(salvo.get("atual"), int):
        salvo = {}

    with _tranca_ordem:
        if salvo.get("ordem") in _ordens_por_id:
            atual = salvo.get("atual")
            quantos = len(_ordens_por_id[salvo["ordem"]]["momentos"])
            if not (isinstance(atual, int) and 0 <= atual < quantos):
                atual = None
            _carregar_ordem(salvo["ordem"], atual)
            # As horas de entrada so valem para o culto de hoje.
            entradas = salvo.get("entradas")
            if isinstance(entradas, dict):
                _ordem["entradas"] = {
                    str(m): float(quando) for m, quando in entradas.items()
                    if isinstance(quando, (int, float)) and time.time() - quando < 12 * 3600}
            if atual is not None:
                print("  retomando: {} no momento {}".format(
                    _ordem["nome"], _ordem["momentos"][atual]))
            return atual is not None
        padrao = config.get("ordem_padrao")
        if padrao in _ordens_por_id:
            _carregar_ordem(padrao)
        elif _ordens_por_id:
            _carregar_ordem(next(iter(_ordens_por_id)))
    return False


# ---------------------------------------------------------------------------
#  O PAINEL DO CULTO
#
#  Uma rota para LER (/api/painel) e uma para AGIR (/api/painel/acao). E o
#  mesmo retrato e a mesma lista de acoes para a tela do PC, a do celular e a
#  da versao web: a web recebe o retrato pelo espelho e devolve as acoes pela
#  fila de pedidos. Por isso tudo aqui funciona SEM requisicao em curso (a
#  acao que vem da web roda numa thread do espelho).
#
#  O QUE A TELA PODE PEDIR cabe na lista de _acao_do_painel. Nao ha rota
#  generica "rode esta cue": o painel na internet nao pode virar um jeito de
#  rodar qualquer coisa do config.
# ---------------------------------------------------------------------------
_historico = collections.deque(maxlen=40)
_vigia = {"valor": None}      # o vigia do retorno na TV (ponte/vigia_tv.py)
_telas = {"valor": None}      # o vigia das telas deste PC (ponte/telas.py)
_resultados_web = collections.deque(maxlen=20)   # o que aconteceu com cada pedido feito pela web
_remoto = {"aceita": True, "ate": None}   # ate: instante em que o controle pela web desliga sozinho (None = sem prazo)


def _remoto_aceita():
    """Comandos pela web valem? Com prazo vencido, desliga e guarda."""
    if _remoto.get("aceita") and _remoto.get("ate") and time.time() > float(_remoto["ate"]):
        _remoto.update({"aceita": False, "ate": None})
        try:
            with open(CAMINHO_REMOTO, "w", encoding="utf-8") as arq:
                json.dump(_remoto, arq)
        except OSError:
            pass
        _anotar("Controle pela web desligado (prazo venceu)", True, "", "ponte")
    return bool(_remoto.get("aceita"))
_luz_escolhida = {"cena": None}
_ao_vivo = {"valor": None}    # ponte/painel_ao_vivo.py, montado no main()
_saude_do_envio = mod_saude_envio.SaudeDoEnvio()
# PONTE_SIMULAR=1 troca OBS e Holyrics pelos de ponte/simulados.py. So pelo
# ambiente, nunca pelo config: um culto nao pode ir ao ar contra um OBS
# inventado porque alguem esqueceu uma linha ligada.
SIMULAR = os.environ.get("PONTE_SIMULAR") == "1"
# O que o painel ao vivo precisa desta casa, como funcoes (ele nao importa o
# app.py). As pecas que so existem depois do main() entram la.
_pecas = {
    "config": lambda: _config,
    "simulacao": SIMULAR,
    "estado_obs": lambda: _estado.get("obs"),
    "obs": lambda: _contexto.get("obs"),
    "luz": lambda: _contexto.get("luzes"),
    "looks": lambda: _contexto.get("looks"),
    "motor": lambda: _contexto.get("movimento"),
    "cues": lambda: _cues_por_id,
    "entradas": lambda: dict(_ordem.get("entradas") or {}),
    "hora_do_culto": lambda: _hora_do_culto(),
    "luz_vista": lambda: _luz_vista.get("em"),
    "espelho": lambda: _espelho["valor"].retrato() if _espelho["valor"] else None,
    "saude": _saude_do_envio,
    "nome_de_cena": lambda nome: _nome_de_cena(nome),
    "luz_escolhida": lambda cena: _escolher_luz(cena),
    "beam_da_cena": lambda cena: _beam_da_cena(cena),
    "reler_obs": lambda: _pedir_estado_ja(),
    "anotar": lambda titulo, ok, detalhe, origem: _anotar(titulo, ok, detalhe, origem),
    "ordem_agora": lambda: _ordem_agora(),
    "ir_para_cue": lambda cue_id: _ir_para_cue(cue_id),
}
_maquinas_vistas = {}
_yt_painel = {"em": 0.0, "dados": None, "pedir": True}
_atualizacao = {"aqui": None, "la": None, "em": None, "erro": None, "aplicando": False,
                "faltam": None, "aplicando_desde": None}
# Uma atualizacao leva menos de um minuto. Se passar disto sem a Ponte religar,
# algo travou: o painel volta a oferecer o botao, com o motivo (06/12/2026).
ATUALIZACAO_TRAVADA_S = 180
CAMINHO_REMOTO = os.path.join(DADOS, "_remoto.json")

# controle do painel -> (cue que liga, cue que desliga). Se a igreja nao tem
# as duas no config, o controle simplesmente nao aparece.
PARES = {
    "gravar": ("gravar", "parar_gravacao"),
    "transmitir": ("transmitir", "parar_transmissao"),
    "tela_preta": ("tela_preta", "tela_volta"),
}


def _nome_de_cena(nome):
    """'2. Louvor' -> 'Louvor'. Ou o apelido que a igreja deu em obs.apelidos."""
    if not nome:
        return None
    apelidos = (_config.get("obs") or {}).get("apelidos") or {}
    if nome in apelidos:
        return str(apelidos[nome])
    return re.sub(r"^\s*\d+\s*[.\-)]\s*", "", str(nome)) or str(nome)


# Os nomes das cenas sao ids, sem acento (e o que as cues usam). Na tela, os
# mais comuns voltam a ter acento; os outros, a igreja nomeia em luzes.nomes.
_ACENTOS = {"pregacao": "Pregação", "celebracao": "Celebração", "oracao": "Oração",
            "servico": "Serviço", "adoracao": "Adoração", "comunhao": "Comunhão",
            "ofertorio": "Ofertório", "transmissao": "Transmissão"}


def _nome_de_luz(nome):
    chave = str(nome)
    # O nome que o operador deu pela Ponte (Organizar luz) vale mais (06/12/2026).
    proprio = _luz_nomes_proprios()["cenas"].get(chave)
    if proprio:
        return proprio
    nomes = (_config.get("luzes") or {}).get("nomes") or {}
    if chave in nomes:
        return str(nomes[chave])
    return _ACENTOS.get(chave) or chave.replace("_", " ").strip().capitalize()


def _resumo_do_momento(cue):
    """O que o momento faz, em palavras de gente. Sai dos proprios passos."""
    if cue.get("descricao"):
        return str(cue["descricao"])
    frases = []
    for passo in cue.get("passos") or []:
        if not isinstance(passo, dict):
            continue
        frase = None
        if "luzes" in passo:
            alvo = str(passo["luzes"])
            frase = "apaga a luz" if alvo == "apagar" else "luz de " + _nome_de_luz(alvo).lower()
        elif "obs" in passo:
            dados = passo["obs"] or {}
            tipo = dados.get("requestType")
            cena = (dados.get("requestData") or {}).get("sceneName")
            if tipo in ("SetCurrentPreviewScene", "SetCurrentProgramScene") and cena:
                frase = "prepara a imagem " + _nome_de_cena(cena)
            else:
                frase = {"StartStream": "inicia a transmissão", "StopStream": "para a transmissão",
                         "StartRecord": "inicia a gravação", "StopRecord": "para a gravação"}.get(tipo)
        elif "obs_fonte" in passo:
            dados = passo["obs_fonte"] or {}
            if "letra" in str(dados.get("fonte", "")).lower():
                frase = ("mostra as letras na transmissão" if dados.get("visivel")
                         else "tira as letras da transmissão")
        elif "holyrics" in passo:
            dados = passo["holyrics"] or {}
            acao = dados.get("action")
            if acao == "SetF10":
                frase = ("deixa o telão preto" if (dados.get("payload") or {}).get("enable")
                         else "mostra o telão")
            elif acao == "CloseCurrentPresentation":
                frase = "fecha o que está no telão"
            elif acao == "ShowCountdown":
                ate = str((dados.get("payload") or {}).get("time") or "")
                frase = "cronômetro até a hora do culto" if ate == "culto" else "cronômetro até " + ate
            elif acao == "SetAlert":
                frase = "mostra o Pix no telão" if (dados.get("payload") or {}).get("show") else "tira o Pix do telão"
        elif "agenda" in passo:
            frase = "abre a agenda no projetor" if str(passo["agenda"]) != "fechar" else "fecha a agenda do projetor"
        elif "som" in passo:
            dados = passo["som"]
            frase = "ação de mesa " + str((dados.get("acao") if isinstance(dados, dict) else dados) or "?")
        elif "abrir" in passo:
            alvo = str((passo["abrir"] or {}).get("endereco") or "")
            frase = ("abre o Spotify" if alvo.startswith("spotify:") else "abre " + alvo.split("/")[2] if alvo.count("/") >= 2 else "abre " + alvo) + \
                (" e toca" if (passo["abrir"] or {}).get("tocar") else "")
        elif "midia" in passo and isinstance(passo["midia"], dict) and "vaga" not in passo["midia"]:
            dados = passo["midia"]
            qual = {"video": "o vídeo", "audio": "o áudio"}.get(dados.get("de"), "a imagem")
            frase = (qual + " " + os.path.basename(str(dados["ref"]))) if dados.get("ref") else qual + " do link"
            frase = ("toca " + frase) if dados.get("de") == "audio" else "põe " + frase + " no telão"
        elif "movimento" in passo:
            ident = (passo["movimento"] or {}).get("id") if isinstance(passo["movimento"], dict) else passo["movimento"]
            achado = _cenas_mov().achar(ident) if ident else None
            frase = ("toca o movimento " + str((achado or {}).get("nome") or ident)) if ident else "para o movimento de luz"
        elif "invalida" in passo:
            frase = "uma ação que não vale aqui"
        if frase and frase not in frases:
            frases.append(frase)
    if not frases:
        return ""
    texto = ", ".join(frases)
    return texto[0].upper() + texto[1:] + "."


def _cena_de_luz_atual():
    """O nome da cena que esta acesa, quando da para saber."""
    cliente = _contexto.get("luzes")
    if cliente is None:
        return None
    if hasattr(cliente, "retrato"):
        try:
            acesos = {int(c): int(v) for c, v in (cliente.retrato().get("canais") or {}).items()}
        except Exception:
            acesos = None
        if acesos is not None:
            if not acesos:
                return "apagar"
            for nome, canais in (_contexto.get("looks") or {}).items():
                try:
                    if {int(c): int(v) for c, v in (canais or {}).items() if int(v)} == acesos:
                        return str(nome)
                except (TypeError, ValueError):
                    continue
            return None
    return _luz_escolhida["cena"]


def _sistemas_do_painel():
    """Quatro luzinhas, sem jargao e sem chamar ninguem na rede: sai do que a
    thread de estado ja leu."""
    with _tranca_estado:
        obs, holyrics = _estado.get("obs"), _estado.get("holyrics")
    itens = []

    def por(nome, ligado, ok, falha):
        if not ligado:
            itens.append({"nome": nome, "estado": "desligado", "detalhe": "desligado neste PC"})
        else:
            itens.append({"nome": nome, "estado": "ok" if ok else "erro",
                          "detalhe": "" if ok else falha})

    por("Transmissão", _contexto.get("obs_saude") is not None, obs is not None,
        "o OBS não responde. O notebook da transmissão está ligado, com o OBS aberto?")
    por("Telão", _contexto.get("holyrics_saude") is not None, holyrics is not None,
        "o Holyrics não responde. Ele está aberto neste PC?")
    luz = _contexto.get("luzes")
    if luz is not None and hasattr(luz, "retrato"):
        visto = _luz_vista.get("em")
        por("Luz", True, bool(visto and time.time() - visto < 12),
            "o PC do som não está buscando a luz. Ele está ligado, com a ponte aberta?")
    else:
        por("Luz", luz is not None, True, "")
    if _vigia["valor"] is not None:
        r = _vigia["valor"].retrato()
        if r["estado"] in ("caiu", "reconectando", "desistiu", "fora_da_janela"):
            itens.append({"nome": "Retorno na TV", "estado": "erro", "rotulo": r["texto"],
                          "detalhe": r["texto"] + ". A letra não está aparecendo na TV do altar."})
        elif r["estado"] == "no_ar":
            itens.append({"nome": "Retorno na TV", "estado": "ok", "detalhe": ""})
    espelho = _espelho["valor"].retrato() if _espelho["valor"] else None
    if espelho is not None:
        por("Painel na web", True, espelho.get("ok") is not False,
            "sem contato com a versão web. A internet caiu?")
    return itens


def _retrato_da_atualizacao():
    a = _atualizacao
    if a["aplicando"] and a.get("aplicando_desde") and time.time() - a["aplicando_desde"] > ATUALIZACAO_TRAVADA_S:
        a["aplicando"] = False
        a["erro"] = "a atualização não terminou em 3 minutos. Tente de novo; se repetir, feche e abra a Ponte."
    # `faltam` e a lista dos arquivos que a web tem e este PC nao tem igual.
    # Quando a web manda essa lista, e ELA que decide; a comparacao das duas
    # impressoes da pasta inteira so vale contra uma web antiga.
    if a["faltam"] is not None:
        disponivel = bool(a["faltam"])
    else:
        disponivel = bool(a["aqui"] and a["la"] and a["aqui"] != a["la"])
    # Num PC com `atualizar: nunca` o aviso nao aparece. "Diferente da web"
    # nao quer dizer "atras da web": o PC de quem desenvolve esta A FRENTE, e
    # o botao Atualizar ali traria o codigo antigo por cima do novo.
    desligada = _maquina.get("atualizar") in ("nunca", "false", "nao", "manual")
    return {"aqui": a["aqui"], "codigo": a.get("codigo"), "la": a["la"], "erro": a["erro"], "aplicando": a["aplicando"],
            "disponivel": disponivel and not desligada, "desligada": desligada,
            "faltam": (a["faltam"] or [])[:8]}


def _maquinas_do_painel():
    agora = time.time()
    lista = [{"nome": _maquina["nome"], "papel": _maquina["papel"],
              "versao": _atualizacao["aqui"], "viva": True, "esta": True}]
    for nome, m in sorted(_maquinas_vistas.items()):
        lista.append({"nome": nome, "papel": m["papel"], "versao": m["versao"],
                      "viva": agora - m["em"] < 30, "esta": False})
    return lista


def _retrato_do_painel():
    with _tranca_estado:
        obs, holyrics = _estado.get("obs"), _estado.get("holyrics")
    with _tranca_ordem:
        ordem = _retrato_da_ordem()
    for momento in ordem["momentos"]:
        momento["resumo"] = _resumo_do_momento(_cues_por_id.get(momento["id"]) or {})

    transmissao = None
    if obs is not None:
        preparada = obs.get("preview") if obs.get("preview") != obs.get("no_ar") else None
        transmissao = {
            "imagem": _nome_de_cena(obs.get("no_ar")),
            "preparada": _nome_de_cena(preparada),
            "no_ar": bool(obs.get("transmitindo")),
            "gravando": bool(obs.get("gravando")),
            "tempo_ms": obs.get("tempo_ms"),
            "youtube": _yt_painel["dados"],
            # O YouTube esta recebendo o que o OBS manda? (ponte/recepcao.py).
            # None quando este PC nao tem YouTube autorizado.
            "recepcao": _recepcao["valor"].retrato() if _recepcao["valor"] is not None else None,
            # A camera PTZ seguindo o pastor. None: este PC nao tem a camera.
            "camera": _estado_da_camera(),
        }
    telao = None
    if holyrics is not None:
        telao = {"vazio": bool(holyrics.get("vazio")), "nome": holyrics.get("nome") or "",
                 "slide": holyrics.get("slide"), "total": holyrics.get("total"),
                 "preta": holyrics.get("preta"), "alerta": holyrics.get("alerta")}
    luz = None
    if _contexto.get("luzes") is not None:
        motor = _contexto.get("movimento")
        nomes = [str(n) for n in (_contexto.get("looks") or {}) if str(n) != "apagar"]
        ocultas, salvas, teatro = _luz_ocultas(), _cenas_salvas_na_mesa(), _luz_teatro()
        luz = {
            "cena": _cena_de_luz_atual(),
            "cenas": [{"id": n, "nome": _nome_de_luz(n), "oculta": n in ocultas["cenas"], "salva": n in salvas,
                       "teatro": n in teatro}
                      for n in sorted(nomes)],
            "modo": (motor.atual() if motor else None) or "parado",
            "suave": bool(motor.suave()) if motor else False,
            # Os perigosos (estrobo) nao entram no painel do culto.
            "modos": [{"id": m["id"], "nome": _luz_nomes_proprios()["modos"].get(m["id"]) or m["nome"], "descricao": m["descricao"],
                       "criado": m.get("criado", False), "pecas": m.get("pecas", []),
                       "oculto": m["id"] in ocultas["modos"]}
                      for m in (motor.catalogo() if motor else []) if not m["perigoso"] and "culto" in m.get("usos", ["culto"])],
            "pecas": {"grupos": motor.grupos_para_pecas() if motor else [],
                      "tipos": [{"id": k, "nome": v["nome"], "mexe": v["mexe"]} for k, v in mod_movimento.PECAS.items()]},
        }
        # A luz do teto seguindo ALGUEM pela camera (/seguir). Nao confundir
        # com "seguindo", que e a luz seguindo a MUSICA.
        seguir = _estado_do_seguir()
        if seguir is not None:
            luz["seguir_pessoa"] = seguir
    controles = {nome: all(c in _cues_por_id for c in par) for nome, par in PARES.items()}
    controles["cortar"] = _contexto.get("obs") is not None
    recados = [{"id": c["id"], "nome": c.get("nome", c["id"])} for c in _cues_por_id.values()
               if str(c["id"]).startswith("recado_") and c["id"] != "recado_limpar"]
    corpo = {
        "maquina": _maquina["nome"],
        "papel": _maquina["papel"],
        "hora": time.strftime("%H:%M"),
        "ordem": ordem,
        "ordens": [{"id": o["id"], "nome": o["nome"]} for o in _ordens_por_id.values()],
        "sistemas": _sistemas_do_painel(),
        "transmissao": transmissao,
        "telao": telao,
        "luz": luz,
        "controles": controles,
        "recados": recados,
        "tem_recado_limpar": "recado_limpar" in _cues_por_id,
        "retorno_tv": _vigia["valor"].retrato() if _vigia["valor"] else None,
        # As telas deste PC (ponte/telas.py): mudaram desde a disposicao guardada?
        "telas": _telas["valor"].retrato() if _telas["valor"] else None,
        "live": {"titulo": _titulo_da_live(),
                 "pode": any(c["cliente"].autorizado() for c in (_contexto.get("youtube") or {}).values())},
        "historico": list(_historico)[:12],
        "remoto": (_remoto_aceita(), dict(_remoto))[1],   # confere o prazo antes de mostrar
        "resultados_web": list(_resultados_web),
        "atualizacao": _retrato_da_atualizacao(),
        "maquinas": _maquinas_do_painel(),
        "luz_mapa_antigo": _som_com_mapa_antigo(),
        # O PC do som nao conhece o cadastro de aparelhos ativo (Ruling 22).
        "luz_sem_cadastro": _som_sem_cadastro(),
        # ...porque ele baixou e nao aplicou (o hash dele e outro): ver o log dele.
        "luz_cadastro_falhou": _som_cadastro_falhou(),
    }
    # Daqui para baixo so se ACRESCENTA: o painel antigo e uma versao web
    # antiga leem as chaves de cima e ignoram o resto.
    if _ao_vivo["valor"] is not None:
        try:
            _ao_vivo["valor"].completar(corpo)
        except Exception as erro:
            print("  [painel] a parte nova do retrato falhou: {}".format(erro))
    return corpo


def _anotar(titulo, ok, detalhe, origem):
    _historico.appendleft({"hora": time.strftime("%H:%M"), "titulo": titulo, "ok": bool(ok),
                           "detalhe": detalhe, "origem": origem})
    # E vai para o arquivo do dia (ponte/historico.py), que sobrevive a reinicio.
    try:
        _historico_do_culto.anotar(titulo, ok, detalhe, origem)
    except Exception:
        pass


def _contexto_do_historico():
    try:
        estado = _estado_do_culto.retrato()["estado"]
    except Exception:
        estado = None
    return {"estado": estado, "momento": _ordem.get("momentos")[_ordem["atual"]]
            if _ordem.get("atual") is not None and _ordem["atual"] < len(_ordem.get("momentos") or []) else None}


_historico_do_culto = mod_historico.Historico(os.path.join(DADOS, "historico"), _contexto_do_historico)


def _o_que_falhou(passos):
    falhas = [p for p in passos if p.get("estado") == "erro"]
    if not falhas:
        return "tudo certo"
    return "{} de {} passos falharam: {}".format(
        len(falhas), len(passos),
        "; ".join("{} ({})".format(p.get("rotulo") or p.get("sistema") or "passo",
                                   str(p.get("detalhe") or "")[:80]) for p in falhas[:3]))


def _ir_para_cue(cue_id):
    """Entra num momento pelo roteiro: se ele esta na ordem carregada, anda o
    ponteiro dela (e o painel antigo acompanha); senao, so executa o que o
    momento pede. Devolve {"ok", "detalhe"}."""
    with _tranca_ordem:
        indice = _ordem["momentos"].index(cue_id) if cue_id in _ordem["momentos"] else None
    if indice is not None:
        corpo, codigo = _transicionar(indice)
        if codigo != 200:
            return {"ok": False, "detalhe": corpo.get("erro") or "o momento não entrou"}
        return {"ok": corpo["tudo_ok"], "detalhe": _com_aviso(_o_que_falhou(corpo["passos"]), corpo.get("aviso"))}
    corpo, codigo = _rodar_cue_do_painel(cue_id, sem_criticos=True)
    return {"ok": codigo == 200 and bool(corpo.get("ok")), "detalhe": corpo.get("detalhe") or corpo.get("erro") or ""}


# -- luz fixa no culto (06/12/2026) ------------------------------------------------
# A igreja usa a mesma luz o culto inteiro: com a luz fixa ligada (o padrao), os
# momentos (e o automatico dos horarios) nao trocam a cena de luz. O operador
# troca na mao, pela Luz do painel. Nas acoes em lote o passo de luz vem
# desmarcado, mas quem marcar roda.
CAMINHO_LUZ_FIXA = os.path.join(DADOS, "_luz_fixa.json")


def _luz_fixa():
    try:
        with open(CAMINHO_LUZ_FIXA, "r", encoding="utf-8") as arq:
            return bool((json.load(arq) or {}).get("ligada", True))
    except (OSError, ValueError, AttributeError):
        return True


def _definir_luz_fixa(ligar):
    with open(CAMINHO_LUZ_FIXA, "w", encoding="utf-8") as arq:
        json.dump({"ligada": bool(ligar)}, arq)


# -- organizar a luz (06/12/2026) ----------------------------------------------------
# O que o operador escondeu do painel. Esconder nao apaga: momento que usa uma
# cena escondida continua funcionando. Excluir de verdade so vale para cena salva
# na mesa (looks_salvas.yaml) e movimento criado; as do config.yaml so escondem.
CAMINHO_LUZ_OCULTAS = os.path.join(DADOS, "_luz_ocultas.json")
_escrever_como_antes("luz_ocultas")      # json.dump(dados, arq): ensure_ascii de fabrica


def _luz_ocultas():
    try:
        dados = _ler_doc("luz_ocultas", CAMINHO_LUZ_OCULTAS) or {}
        return {"cenas": [str(x) for x in dados.get("cenas") or []], "modos": [str(x) for x in dados.get("modos") or []]}
    except AttributeError:
        return {"cenas": [], "modos": []}


def _definir_luz_oculta(qual, ident, esconder):
    dados = _luz_ocultas()
    lista = [x for x in dados[qual] if x != ident]
    if esconder:
        lista.append(ident)
    dados[qual] = lista
    _gravar_doc("luz_ocultas", CAMINHO_LUZ_OCULTAS, dados)


# Cenas do teatro (19/12/2026): cena marcada "teatro" sai do painel do culto e
# da escolha das acoes dos momentos, mas continua funcionando (momento que ja
# usa continua usando). O painel mostra as do teatro so quando pedem.
CAMINHO_LUZ_TEATRO = os.path.join(DADOS, "_luz_teatro.json")


def _luz_teatro():
    try:
        return set(str(x) for x in (_ler_doc("luz_teatro", CAMINHO_LUZ_TEATRO) or {}).get("cenas") or [])
    except AttributeError:
        return set()


def _definir_luz_teatro(idents, teatro):
    atuais = _luz_teatro()
    atuais = (atuais | set(idents)) if teatro else (atuais - set(idents))
    _gravar_doc("luz_teatro", CAMINHO_LUZ_TEATRO, {"cenas": sorted(atuais)})


def _cenas_luz_do_culto(usadas=()):
    """As cenas para escolher no culto: todas menos as do teatro (a nao ser
    as que ja estao em uso, para a escolha atual nao sumir)."""
    teatro, usadas = _luz_teatro(), set(str(u) for u in usadas)
    return sorted(str(n) for n in (_contexto.get("looks") or {})
                  if str(n) != "apagar" and (str(n) not in teatro or str(n) in usadas))


# Nomes proprios de cena e de movimento (so o rotulo; o id continua o mesmo, entao
# momento e config.yaml seguem funcionando).
CAMINHO_LUZ_NOMES = os.path.join(DADOS, "_luz_nomes.json")


def _luz_nomes_proprios():
    try:
        dados = _ler_doc("luz_nomes", CAMINHO_LUZ_NOMES) or {}
        return {"cenas": {str(k): str(v) for k, v in (dados.get("cenas") or {}).items()},
                "modos": {str(k): str(v) for k, v in (dados.get("modos") or {}).items()}}
    except AttributeError:
        return {"cenas": {}, "modos": {}}


def _renomear_luz(qual, ident, nome):
    dados = _luz_nomes_proprios()
    if nome:
        dados[qual][ident] = nome
    else:
        dados[qual].pop(ident, None)       # nome vazio volta ao nome de fabrica
    _gravar_doc("luz_nomes", CAMINHO_LUZ_NOMES, dados)


def _cenas_salvas_na_mesa():
    try:
        return set(str(n) for n in mod_mesa.carregar_looks())
    except mod_mesa.ErroMesa:
        return set()


def _com_hora_do_culto(cue):
    """Cronometro "ate o culto" (ShowCountdown com time "culto") ganha a hora do
    culto de hoje. Sem hora conhecida, o passo sai (nao ha ate quando contar)."""
    if not isinstance(cue, dict):
        return cue
    passos, mudou = [], False
    for p in cue.get("passos") or []:
        h = p.get("holyrics") if isinstance(p, dict) else None
        if isinstance(h, dict) and h.get("action") == "ShowCountdown" and (h.get("payload") or {}).get("time") == "culto":
            mudou = True
            hora = _hora_do_culto()
            if hora:
                passos.append({"holyrics": dict(h, payload=dict(h["payload"], time=hora))})
            continue
        passos.append(p)
    return dict(cue, passos=passos) if mudou else cue


def _com_luz_do_plano(cue):
    """Passo `luzes: "@<vaga>"` vira a cena escolhida naquela vaga do Plano do
    dia. Vaga vazia: o passo sai (nao ha cena para mandar)."""
    if not isinstance(cue, dict):
        return cue
    passos, mudou = [], False
    for p in cue.get("passos") or []:
        luz = p.get("luzes") if isinstance(p, dict) else None
        if isinstance(luz, str) and luz.startswith("@"):
            mudou = True
            cena = _plano.vaga(luz[1:])
            if cena:
                passos.append(dict(p, luzes=cena))
            continue
        passos.append(p)
    return dict(cue, passos=passos) if mudou else cue


def _sem_luz(cue):
    """A cue sem os passos de luz, se a luz fixa estiver ligada (e com a hora do
    culto no cronometro e a luz do Plano do dia nos passos "@vaga"). Cue com
    `luz_do_momento: true` (Pre-culto, Abertura) troca a luz mesmo assim."""
    cue = _com_luz_do_plano(_com_hora_do_culto(cue))
    if not isinstance(cue, dict) or not _luz_fixa() or cue.get("luz_do_momento") is True:
        return cue
    # O movimento de luz (culto montado) conta como luz: com a luz fixa, sai junto.
    passos = [p for p in (cue.get("passos") or []) if not (isinstance(p, dict) and ("luzes" in p or "movimento" in p))]
    if not passos and not cue.get("_montado"):
        return cue      # a cue e SO de luz (um botao de cena): e pedido explicito, roda
    return dict(cue, passos=passos)


def _rodar_cue_do_painel(cue_id, sem_criticos=False):
    """`sem_criticos`: quem chama nao pergunta nada (roteiro), entao os passos
    criticos ficam de fora. Os botoes proprios (Transmitir, Gravar) rodam tudo."""
    cue = _cues_por_id.get(cue_id)
    if cue is None:
        return {"erro": "este PC não tem essa ação configurada"}, 404
    if not _tranca_de_cue.acquire(blocking=False):
        return {"erro": "outra ação ainda está rodando. Espere um instante.", "ocupado": True}, 409
    aviso = None
    try:
        pronta = _sem_luz(cue)
        if sem_criticos:
            pronta, aviso = _sem_criticos(pronta)
        passos = executar(pronta, _contexto)
    finally:
        _tranca_de_cue.release()
    ok = all(p["estado"] != "erro" for p in passos)
    return {"ok": ok, "titulo": cue.get("nome", cue_id), "detalhe": _com_aviso(_o_que_falhou(passos), aviso)}, 200


def _luz_do_momento(cue):
    for passo in cue.get("passos") or []:
        if isinstance(passo, dict) and "luzes" in passo:
            return str(passo["luzes"])
    return None


def _acao_do_painel(dados, origem):
    """Executa UMA acao do painel. Devolve (corpo, codigo_http).

    `origem` e "local" (alguem na rede da igreja) ou "web". Tudo que passa
    por aqui fica anotado no historico, com a origem.
    """
    dados = dados if isinstance(dados, dict) else {}
    tipo = str(dados.get("tipo") or "")
    if origem == "web" and not _remoto_aceita():
        _anotar("Pedido pela web recusado", False,
                "os comandos pela web estão desligados neste PC", origem)
        return {"erro": "os comandos pela web estão desligados na igreja"}, 403
    titulo = tipo
    try:
        if tipo == "ir":
            momento = str(dados.get("momento") or "")
            with _tranca_ordem:
                if momento not in _ordem["momentos"]:
                    return {"erro": "esse momento não está na ordem de hoje"}, 404
                indice = _ordem["momentos"].index(momento)
            corpo, codigo = _transicionar(indice, dados.get("versao"), confirmado_no_painel=origem != "web")
            cue = _cues_por_id.get(momento) or {}
            titulo = cue.get("nome", momento)
            if codigo != 200:
                if corpo.get("conflito"):
                    corpo["erro"] = "alguém mudou o momento agora há pouco. Confira a tela e toque de novo."
                elif corpo.get("ocupado"):
                    corpo["erro"] = "outra ação ainda está rodando. Espere um instante."
                return corpo, codigo
            _luz_escolhida["cena"] = _luz_do_momento(cue) or _luz_escolhida["cena"]
            resultado = {"ok": corpo["tudo_ok"], "titulo": titulo,
                         "detalhe": _com_aviso(_o_que_falhou(corpo["passos"]), corpo.get("aviso"))}
        elif tipo in PARES:
            liga, desliga = PARES[tipo]
            resultado, codigo = _rodar_cue_do_painel(liga if dados.get("ligar") else desliga)
            if codigo != 200:
                return resultado, codigo
            titulo = resultado["titulo"]
            if tipo == "transmitir":
                _yt_painel["pedir"] = True
        elif tipo == "recado":
            alvo = str(dados.get("id") or "")
            if not alvo.startswith("recado_"):
                return {"erro": "recado desconhecido"}, 400
            resultado, codigo = _rodar_cue_do_painel(alvo)
            if codigo != 200:
                return resultado, codigo
            titulo = resultado["titulo"]
        elif tipo in ("cena_luz", "apagar_luz"):
            cliente = _contexto.get("luzes")
            if cliente is None:
                return {"erro": "a luz está desligada neste PC"}, 400
            canais = {numero: 0 for numero in range(1, 513)}
            nome = "apagar"
            if tipo == "cena_luz":
                nome = str(dados.get("cena") or "")
                look = (_contexto.get("looks") or {}).get(nome)
                if look is None:
                    return {"erro": "essa cena de luz não existe mais"}, 404
                for canal, valor in look.items():
                    canais[int(canal)] = int(valor)
            _parar_percurso()          # antes de escrever: o percurso nao pode gravar por cima
            cliente.aplicar(canais)
            _beam_da_cena(nome)
            _luz_escolhida["cena"] = nome
            # A cena mudou: o ajuste/estudio anterior deixa de valer.
            _luz_ajuste.update({"cena": nome, "ajustes": {}, "quadro": None, "estudio": False})
            if _ao_vivo["valor"] is not None:
                _ao_vivo["valor"].luz_mexida()
            titulo = "Luz apagada" if tipo == "apagar_luz" else "Luz: " + _nome_de_luz(nome)
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo == "modo_luz":
            motor = _contexto.get("movimento")
            if motor is None:
                return {"erro": "o movimento de luz não está disponível neste PC"}, 400
            nome = str(dados.get("modo") or "parado")
            if motor.e_perigoso(nome):
                return {"erro": "esse movimento só pode ser ligado no estúdio de luz"}, 403
            try:
                escolhido = motor.escolher(None if nome == "parado" else nome)
            except mod_movimento.ErroMovimento:
                return {"erro": "esse movimento não existe"}, 404
            _seguir_cede()
            if nome == "parado":
                _beam_fechar()
            cliente = _contexto.get("luzes")
            if cliente is not None:
                try:
                    cliente.reenviar()
                except Exception:
                    pass
            if _ao_vivo["valor"] is not None:
                _ao_vivo["valor"].luz_mexida()
            titulo = "Movimento da luz: " + (escolhido or "parado")
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo == "luz_esconder":
            qual = {"cena": "cenas", "modo": "modos"}.get(str(dados.get("qual") or ""))
            ident = str(dados.get("id") or "").strip()
            if qual is None or not ident or ident == "parado":
                return {"erro": "escolha uma cena ou um movimento"}, 400
            esconder = bool(dados.get("esconder"))
            _definir_luz_oculta(qual, ident, esconder)
            titulo = ("Escondido do painel: " if esconder else "De volta ao painel: ") + ident
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo == "luz_teatro":
            # Uma cena (id) ou varias (ids) de uma vez: Organizar > marcar do teatro.
            pedidas = dados.get("ids") if isinstance(dados.get("ids"), list) else [dados.get("id")]
            looks = _contexto.get("looks") or {}
            idents = [str(x).strip() for x in pedidas[:300] if str(x or "").strip() in looks and str(x).strip() != "apagar"]
            if not idents:
                return {"erro": "escolha uma cena"}, 400
            teatro = bool(dados.get("teatro"))
            _definir_luz_teatro(idents, teatro)
            qtd = "{} cenas".format(len(idents)) if len(idents) > 1 else idents[0]
            titulo = ("Do teatro: " if teatro else "De volta ao culto: ") + qtd
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo == "luz_renomear":
            qual = {"cena": "cenas", "modo": "modos"}.get(str(dados.get("qual") or ""))
            ident = str(dados.get("id") or "").strip()
            nome = " ".join(str(dados.get("nome") or "").split())[:30]
            if qual is None or not ident or ident == "parado":
                return {"erro": "escolha uma cena ou um movimento"}, 400
            _renomear_luz(qual, ident, nome)
            titulo = ("Renomeado: " + nome) if nome else "Nome de fábrica de volta"
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo == "luz_cena_excluir":
            ident = str(dados.get("id") or "").strip()
            if ident not in _cenas_salvas_na_mesa():
                return {"erro": "essa cena vem do config.yaml: dá só para esconder do painel"}, 400
            try:
                mod_mesa.remover_look(ident)
            except mod_mesa.ErroMesa as erro:
                return {"erro": str(erro)}, 400
            _contexto["looks"] = dict(_config.get("looks") or {})
            try:
                _contexto["looks"].update(mod_mesa.carregar_looks())
            except mod_mesa.ErroMesa:
                pass
            _definir_luz_oculta("cenas", ident, False)
            _definir_luz_teatro([ident], False)
            titulo = "Cena excluída: " + ident
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo in ("movimento_salvar", "movimento_apagar", "movimento_previa"):
            # Criar movimento (06/12/2026): pecas prontas, prévia ao vivo, salvar.
            motor = _contexto.get("movimento")
            if motor is None:
                return {"erro": "o movimento de luz não está disponível neste PC"}, 400
            criados = _movimentos_criados_gravados()
            if tipo == "movimento_apagar":
                ident = str(dados.get("id") or "")
                if ident not in criados:
                    return {"erro": "esse movimento não existe"}, 404
                del criados[ident]
                _gravar_movimentos_criados(criados)
                motor.definir_criados(criados)
                if ident in str(motor.atual() or "").split("+"):
                    motor.escolher(None)
                titulo = "Movimento apagado"
            else:
                pedido = {"nome": str(dados.get("nome") or "Prévia"), "pecas": dados.get("pecas") or []}
                try:
                    limpo = mod_movimento.validar_criado(pedido, {g["id"]: motor._grupos[g["id"]] for g in motor.grupos_para_pecas()})
                except mod_movimento.ErroMovimento as erro:
                    return {"erro": str(erro)}, 400
                if tipo == "movimento_previa":
                    motor.definir_criados(dict(criados, c__previa={"nome": "Prévia", "pecas": limpo["pecas"]}))
                    motor.escolher("c__previa")
                    titulo = "Prévia do movimento na luz"
                else:
                    ident = str(dados.get("id") or "")
                    if ident not in criados:
                        base = "c_" + re.sub(r"[^a-z0-9]+", "_", mod_musicas.sem_acento(limpo["nome"]))[:24].strip("_")
                        ident, n = base or "c_mov", 2
                        while ident in criados:
                            ident, n = "{}_{}".format(base, n), n + 1
                    criados[ident] = {"nome": limpo["nome"], "pecas": limpo["pecas"]}
                    _gravar_movimentos_criados(criados)
                    motor.definir_criados(criados)
                    motor.escolher(ident)
                    titulo = "Movimento salvo: " + limpo["nome"]
            cliente = _contexto.get("luzes")
            if cliente is not None:
                try:
                    cliente.reenviar()
                except Exception:
                    pass
            if _ao_vivo["valor"] is not None:
                _ao_vivo["valor"].luz_mexida()
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo == "luz_suave":
            # A caixinha "Transição suave": trocar de movimento esmaece em vez
            # de saltar. Nao muda a luz no ar, so a proxima troca.
            ligar = bool(dados.get("ligar"))
            try:
                _luz_suave_definir(ligar)
            except (RuntimeError,) + _FALHA_AO_GRAVAR as erro:
                return {"erro": str(erro)}, 400
            titulo = "Transição suave " + ("ligada" if ligar else "desligada")
            resultado = {"ok": True, "titulo": titulo,
                         "detalhe": "a troca de movimento agora " + ("esmaece devagar" if ligar else "é na hora")}
        elif tipo in ("seguir_ligar", "parar_seguir"):
            # O botao "Seguir uma pessoa" / "Parar de seguir" do cartao da Luz.
            # Ligar prepara o que faltar; a luz so anda com tudo pronto.
            ligar = tipo == "seguir_ligar"
            try:
                _seguir_definir(ligar)
            except mod_rastreio.ErroRastreio as erro:
                return {"erro": str(erro)}, 400
            titulo = "Seguir ligado" if ligar else "Luz parou de seguir"
            resultado = {"ok": True, "titulo": titulo,
                         "detalhe": "a luz anda quando estiver pronto" if ligar else "as luzes voltaram para a cena"}
        elif tipo == "camera_seguir":
            # O botao "Seguir o pastor" do cartao da Transmissao (camera PTZ).
            ligar = bool(dados.get("ligar"))
            try:
                _camera_seguir(ligar)
            except mod_camera.ErroCamera as erro:
                return {"erro": str(erro)}, 400
            titulo = "Câmera seguindo o pastor" if ligar else "Câmera parou de seguir"
            resultado = {"ok": True, "titulo": titulo,
                         "detalhe": "pega quem está mais perto do centro da imagem" if ligar else "a câmera fica onde está"}
        elif tipo == "cortar":
            cliente = _contexto.get("obs")
            if cliente is None:
                return {"erro": "a transmissão está desligada neste PC"}, 400
            cliente.pedir("TriggerStudioModeTransition")
            titulo = "Imagem preparada posta no ar"
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo in ("telas_guardar", "telas_restaurar"):
            # A disposicao das telas deste PC. So na igreja, e so a pedido.
            if origem == "web":
                return {"erro": "isso só pode ser feito na igreja"}, 403
            if _telas["valor"] is None:
                return {"erro": "este PC não vigia as telas"}, 400
            resultado, codigo = (_telas["valor"].guardar() if tipo == "telas_guardar"
                                 else _telas["valor"].restaurar())
            if codigo != 200:
                return resultado, codigo
        elif tipo in ("yt_iniciar", "yt_usar_chave", "yt_reconectar"):
            if origem == "web":
                return {"erro": "isso só pode ser feito na igreja"}, 403
            resultado, codigo = _acao_da_recepcao(tipo)
            if codigo != 200:
                return resultado, codigo
            _yt_painel["pedir"] = True
        elif tipo == "visibilidade":
            valor = str(dados.get("valor") or "")
            if valor not in ("public", "unlisted"):
                return {"erro": "visibilidade desconhecida"}, 400
            feito = False
            for canal in (_contexto.get("youtube") or {}).values():
                cliente = canal["cliente"]
                if not cliente.autorizado():
                    continue
                atual = cliente.transmissao("active") or cliente.transmissao("upcoming")
                if atual:
                    cliente.atualizar(atual, privacidade=valor)
                    feito = True
                    break
            if not feito:
                return {"erro": "não achei uma transmissão no YouTube para mudar. "
                                "Ela já foi preparada?"}, 409
            _yt_painel["pedir"] = True
            titulo = ("Transmissão aberta ao público" if valor == "public"
                      else "Transmissão só para quem tem o link")
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo == "pix":
            # O texto do Pix fica no Alerta do Holyrics. Mostrar e so ligar o
            # alerta; `ofertorio.pix_texto` no config.yaml, se existir, escreve
            # o texto antes (a API nao escolhe um alerta salvo pelo nome).
            cliente = _contexto.get("holyrics")
            if cliente is None:
                return {"erro": "o telão está desligado neste PC"}, 400
            ligar = bool(dados.get("ligar"))
            pedido = {"show": ligar}
            texto_pix = str(((_config.get("ofertorio") or {}).get("pix_texto")) or "").strip()
            if ligar and texto_pix:
                pedido["text"] = texto_pix
            cliente.pedir("SetAlert", pedido)
            _aviso_na_tarja.update({"texto": None, "antes": None})    # a tarja agora e do Pix
            titulo = "Pix no telão" if ligar else "Pix tirado do telão"
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo == "slides_palavra":
            # Poe no telao o slide da palavra em que o culto esta (o primeiro,
            # se nenhum foi ainda). A imagem pronta quando ela ja esta na
            # pasta do Holyrics (ponte/slides_da_palavra.py); senao, o texto.
            # ANTES isto pedia ao Holyrics a pasta "Pregação" inteira, que
            # ninguem enchia: dai o "file not allowed" de 19/11/2026.
            if _contexto.get("holyrics") is None:
                return {"erro": "o telão está desligado neste PC"}, 400
            palavra = _pecas.get("palavra")
            dela = palavra.retrato() if palavra is not None else {}
            if not dela.get("ativa") or not dela.get("total"):
                return {"erro": "não há slides da Palavra para o culto de hoje. Confira no ChurchManager "
                                "se a palavra está ligada ao culto e tem slides."}, 409
            atual = dela.get("slide")
            resultado, codigo = palavra.ir(0 if atual is None else atual, None, dados.get("quem"))
            if codigo != 200:
                return resultado, codigo
            resultado.pop("aviso", None)
            titulo = "Slides da Palavra no telão" if resultado.get("ok") else "Slides da Palavra: não chegou ao telão"
            resultado["titulo"] = titulo
        elif tipo == "live":
            titulo = "Live configurada no YouTube"
            resultado = _configurar_live(str(dados.get("titulo") or ""))
            titulo = resultado["titulo"]
        elif tipo == "retorno":
            vigia = _vigia["valor"]
            if vigia is None:
                return {"erro": "este PC não cuida do retorno na TV"}, 400
            oque = str(dados.get("acao") or "")
            if oque == "pausar":
                vigia.pausar(dados.get("minutos"))
                titulo = "Vigia do retorno pausado"
            elif oque == "retomar":
                vigia.retomar()
                titulo = "Vigia do retorno retomado"
            elif oque == "tentar":
                # O ciclo inteiro, agora: ligar a TV pela rede, esperar ela
                # aparecer, abrir o retorno, conferir no Sunshine.
                vigia.tentar_agora()
                return {"ok": True, "titulo": "Tentando abrir o retorno na TV",
                        "detalhe": "ligar a TV, abrir e conferir: leva até um minuto"}, 200
            elif oque == "reabrir":
                # Abrir o retorno leva uns 20 segundos: vai numa thread, e a
                # tela acompanha pelo estado do vigia.
                def reabrir():
                    ok, texto = _chegada.reabrir_retorno()
                    _anotar("Retorno na TV", ok, texto, origem)
                threading.Thread(target=reabrir, daemon=True).start()
                return {"ok": True, "titulo": "Reabrindo o retorno na TV",
                        "detalhe": "leva uns 20 segundos"}, 200
            else:
                return {"erro": "o painel não sabe fazer isso"}, 400
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif tipo == "ordem":
            with _tranca_ordem:
                if not _carregar_ordem(str(dados.get("id") or "")):
                    return {"erro": "essa ordem de culto não existe"}, 404
            _salvar_ponteiro()
            titulo = "Ordem do culto: " + (_ordem["nome"] or "")
            resultado = {"ok": True, "titulo": titulo, "detalhe": "tudo certo"}
        elif _ao_vivo["valor"] is not None and tipo in mod_ao_vivo.ACOES:
            # As acoes do painel ao vivo (ponte/painel_ao_vivo.py). Continua
            # sendo lista fechada: so entra aqui o que esta em ACOES.
            resultado, codigo = _ao_vivo["valor"].acao(tipo, dados, origem)
            if codigo != 200:
                return resultado, codigo
            if resultado.pop("silencioso", False):
                return resultado, 200
        else:
            return {"erro": "o painel não sabe fazer isso"}, 400
    except Exception as erro:
        _anotar(titulo, False, str(erro)[:160], origem)
        return {"erro": "não deu certo: " + str(erro)[:160]}, 502
    _anotar(resultado["titulo"], resultado["ok"], resultado["detalhe"], origem)
    return resultado, 200


# Rotas antigas que COMANDAM (painel /, luz, cues, YouTube...). Com
# operador.proteger_rotas_antigas: true, so o proprio PC ou um aparelho
# pareado que pode comandar. Desligado de fabrica: o painel antigo e os
# celulares de hoje continuam funcionando ate a igreja parear os aparelhos.
ROTAS_ANTIGAS = ("/api/cue/", "/api/ordem/", "/api/louvor/", "/api/luz/", "/api/youtube/", "/api/letras/",
                 "/api/retorno/", "/api/painel/", "/api/seguir/", "/api/camera/", "/api/relogio", "/api/atualizacao/")
ROTAS_DO_GUIA = ("/api/chegada/", "/api/aqui/")


@app.before_request
def _proteger_rotas():
    if request.method == "GET" and request.path in ("/api/painel/pregador", "/api/painel/musico"):
        # Os enderecos dos links dos celulares levam o codigo: com a protecao
        # ligada, so o proprio PC ou um aparelho pareado ve.
        if (_config.get("operador") or {}).get("proteger_rotas_antigas") and not _e_local():
            aparelho = _acesso.quem(request.cookies.get(mod_acesso.COOKIE))
            if aparelho is None or not _acesso.pode_comandar(aparelho):
                return jsonify({"erro": "pareie este aparelho para ver os links", "nao_autorizado": True}), 403
        return None
    if request.method != "POST":
        return None
    # Outro site aberto no navegador deste PC nao pode mandar comando para a
    # Ponte (CSRF): se o navegador diz de onde veio, tem que ser daqui mesmo.
    origem = request.headers.get("Origin")
    if origem is not None:
        import urllib.parse
        if origem == "null" or urllib.parse.urlsplit(origem).netloc != request.host:
            return jsonify({"erro": "pedido de outra origem recusado"}), 403
    conf = _config.get("operador") or {}
    caminho = request.path
    protegidas = ROTAS_ANTIGAS + (ROTAS_DO_GUIA if conf.get("proteger_guia") else ())
    if not conf.get("proteger_rotas_antigas") or not caminho.startswith(protegidas):
        return None
    if request.headers.get("X-Ponte-Maquina") and caminho.startswith(ROTAS_DO_GUIA):
        return None      # PC secundario repassando o guia
    if _e_local():
        return None
    aparelho = _acesso.quem(request.cookies.get(mod_acesso.COOKIE))
    if aparelho is not None and _acesso.pode_comandar(aparelho):
        return None
    return jsonify({"erro": "Este aparelho não pode comandar. Pareie em /parear (o PC da projeção gera o código).",
                    "nao_autorizado": True}), 403


@app.before_request
def _anotar_quem_falou():
    """Uma maquina secundaria se apresenta em cada pedido (ver
    _pedir_ao_principal). Guardar isso custa nada e responde 'o notebook esta
    vivo? em que versao?' sem ninguem ir ate la."""
    nome = request.headers.get("X-Ponte-Maquina")
    if nome:
        import urllib.parse
        _maquinas_vistas[urllib.parse.unquote(nome)[:60]] = {
            "papel": request.headers.get("X-Ponte-Papel", "")[:20],
            "versao": request.headers.get("X-Ponte-Versao", "")[:20] or None,
            "em": time.time()}
    return None


# -- configurar a live com um botao ---------------------------------------------

_TITULO_DE_PASTOR = re.compile(
    r"(?i)^(pr|pra|pastor|pastora|ap|ap[oó]stolo|ap[oó]stola|bispo|bispa|ev|evangelista|"
    r"miss|mission[aá]rio|mission[aá]ria|dc|di[aá]cono|presb|presb[ií]tero|rev|reverendo)\b\.?")
TITULO_PADRAO_DA_LIVE = "Culto de Celebração"


def _titulo_da_live():
    """'Titulo || Pr. Nome' da palavra de hoje, ou o titulo padrao."""
    palavra = None
    try:
        if _pecas.get("palavra") is not None:
            palavra = _pecas["palavra"].retrato()
    except Exception:
        palavra = None
    if not palavra or not palavra.get("ativa") or not str(palavra.get("titulo") or "").strip():
        return TITULO_PADRAO_DA_LIVE
    titulo = str(palavra["titulo"]).strip()
    pregador = str(palavra.get("pregador") or "").strip()
    if pregador and not _TITULO_DE_PASTOR.match(pregador):
        pregador = "Pr. " + pregador
    completo = "{} || {}".format(titulo, pregador) if pregador else titulo
    return completo[:100]


def _miniatura_padrao():
    """(bytes, de_onde) da imagem padrao da live, ou (None, motivo).

    A imagem mora na versao web (ponte.igrejaparaiso.com.br/miniatura), onde
    qualquer um da equipe troca. Sem web, vale `youtube.miniatura` do config."""
    import urllib.error
    import urllib.request
    conf = _config.get("web") or {}
    url = os.environ.get("PONTE_WEB_URL") or conf.get("url") or mod_atualizar.ENDERECO_PADRAO
    chave = os.environ.get("PONTE_WEB_CHAVE") or conf.get("chave")
    if chave and not str(chave).startswith("COLE-AQUI"):
        try:
            pedido = urllib.request.Request(str(url).rstrip("/") + "/api/miniatura",
                                            headers={"X-Ponte-Chave": str(chave)})
            with urllib.request.urlopen(pedido, timeout=15) as resposta:
                return resposta.read(3 * 1024 * 1024), "web"
        except urllib.error.HTTPError as erro:
            if erro.code != 404:
                return None, "a versão web não entregou a imagem ({})".format(erro.code)
        except Exception as erro:
            return None, "não consegui falar com a versão web: {}".format(type(erro).__name__)
    local = (_config.get("youtube") or {}).get("miniatura")
    if local:
        caminho = local if os.path.isabs(local) else os.path.join(RAIZ, local)
        try:
            with open(caminho, "rb") as arq:
                return arq.read(), "este PC"
        except OSError:
            pass
    return None, "não há imagem padrão: suba uma em ponte.igrejaparaiso.com.br/miniatura"


def _configurar_live(titulo):
    """Um botao: titulo e imagem padrao na transmissao de hoje.

    Se a transmissao ja existe (agendada ou no ar), troca o titulo dela. Se
    nao, prepara uma presa a chave do OBS (ver ClienteYouTube.preparar), so
    com o link, como sempre. A visibilidade se troca depois, no cartao."""
    titulo = titulo.strip()[:100]
    if not titulo:
        return {"ok": False, "titulo": "Live não configurada", "detalhe": "o título está vazio"}
    canal = next((c for c in (_contexto.get("youtube") or {}).values() if c["cliente"].autorizado()), None)
    if canal is None:
        return {"ok": False, "titulo": "Live não configurada",
                "detalhe": "nenhum canal do YouTube autorizado neste PC (veja Transmissão no YouTube)"}
    cliente = canal["cliente"]
    try:
        atual = cliente.transmissao("active") or cliente.transmissao("upcoming")
        if atual:
            cliente.atualizar(atual, titulo=titulo)
            video, como = atual["id"], "título trocado na transmissão de hoje"
        else:
            id_stream, _de_onde = _chave_do_obs_no_youtube(cliente)
            if not id_stream:
                return {"ok": False, "titulo": "Live não configurada",
                        "detalhe": "não consegui saber qual chave o OBS usa"}
            ultima = cliente.ultima_concluida()
            nova, _criada = cliente.preparar(
                titulo, id_stream, privacidade="unlisted",
                descricao=((ultima or {}).get("snippet") or {}).get("description"))
            video, como = nova["id"], "transmissão preparada, só com o link"
    except mod_youtube.ErroYouTube as erro:
        return {"ok": False, "titulo": "Live não configurada", "detalhe": str(erro)[:200]}
    _yt_painel["pedir"] = True
    imagem, de_onde = _miniatura_padrao()
    if imagem is None:
        return {"ok": False, "titulo": "Live configurada sem imagem", "detalhe": como + "; " + de_onde}
    try:
        cliente.definir_miniatura_bytes(video, imagem)
    except mod_youtube.ErroYouTube as erro:
        return {"ok": False, "titulo": "Live configurada sem imagem",
                "detalhe": como + "; a imagem falhou: " + str(erro)[:160]}
    return {"ok": True, "titulo": "Live configurada", "detalhe": como + ", com a imagem padrão"}


@app.post("/api/retorno/pausar")
def retorno_pausar():
    """Corpo opcional {"minutos": 30}; sem corpo, pausa ate o fim do dia."""
    corpo, codigo = _acao_do_painel(
        {"tipo": "retorno", "acao": "pausar",
         "minutos": (request.get_json(silent=True) or {}).get("minutos")}, "local")
    return jsonify(corpo), codigo


@app.post("/api/retorno/retomar")
def retorno_retomar():
    corpo, codigo = _acao_do_painel({"tipo": "retorno", "acao": "retomar"}, "local")
    return jsonify(corpo), codigo


@app.get("/api/painel")
def painel_retrato():
    corpo = _retrato_do_painel()
    corpo["local"] = True
    return jsonify(corpo)


@app.post("/api/painel/acao")
def painel_acao():
    corpo, codigo = _acao_do_painel(request.get_json(silent=True) or {}, "local")
    return jsonify(corpo), codigo


@app.post("/api/painel/remoto")
def painel_remoto():
    """Liga e desliga 'aceitar comandos pela web'. So existe AQUI, na rede da
    igreja: a versao web nao tem como religar a si mesma."""
    if not _e_local():
        return jsonify({"erro": "só o PC da projeção liga ou desliga o controle pela web"}), 403
    _remoto["aceita"] = bool((request.get_json(silent=True) or {}).get("aceita"))
    # Ligar sempre tem prazo (spec §6): 3 h, como no painel do operador.
    _remoto["ate"] = time.time() + 3 * 3600 if _remoto["aceita"] else None
    try:
        with open(CAMINHO_REMOTO, "w", encoding="utf-8") as arq:
            json.dump(_remoto, arq)
    except OSError:
        pass
    _anotar("Comandos pela web " + ("ligados" if _remoto["aceita"] else "desligados"),
            True, "tudo certo", "local")
    return jsonify(_remoto)


# -- o painel ao vivo ----------------------------------------------------------
#
# As pecas moram em ponte/ (condutor, relogio, repertorio, obs_imagem,
# obs_ouvinte, saude_envio, painel_ao_vivo). Aqui fica so a cola.

@app.get("/api/painel/conteudo")
def painel_conteudo():
    """O que e grande e muda pouco: a letra das musicas do dia. A tela so
    busca de novo quando `conteudo_versao` do retrato muda."""
    if _ao_vivo["valor"] is None:
        return jsonify({"versao": None, "musicas": []})
    return jsonify(_ao_vivo["valor"].conteudo())


@app.get("/api/painel/imagem")
def painel_imagem():
    """A imagem ao vivo do OBS. So existe aqui, na rede da igreja: a versao
    web nao a recebe, para nao pesar a internet durante a transmissao."""
    imagem = _pecas.get("imagem")
    dados, tipo, idade = imagem.pegar() if imagem is not None else (None, "", None)
    if not dados or idade is None or idade > 5:
        return Response(status=204)
    resposta = Response(dados, mimetype=tipo)
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


@app.get("/api/painel/video")
def painel_video():
    """A mesma imagem, em FLUXO (MJPEG): a tela abre uma conexao e as fotos
    vao chegando. Ver ponte/obs_imagem.py. Some sozinho em 5 minutos; a tela
    reabre."""
    imagem = _pecas.get("imagem")
    if imagem is None or not imagem.ativo:
        return Response(status=204)
    return _resposta_mjpeg(imagem.pegar, max(0.1, imagem._intervalo / 2))


def _cena_da_previa():
    obs = _estado.get("obs") or {}
    previa = obs.get("preview")
    return previa if previa and previa != obs.get("no_ar") else None


@app.get("/api/painel/video-previa")
def painel_video_previa():
    """A prévia do Modo Estúdio, em fluxo, como a do ar. Liga e desliga junto
    com a imagem do ar (o mesmo botão), e só na rede da igreja."""
    imagem, do_ar = _pecas.get("imagem_previa"), _pecas.get("imagem")
    if imagem is None or do_ar is None or not do_ar.ativo or _cena_da_previa() is None:
        return Response(status=204)
    return _resposta_mjpeg(imagem.pegar, max(0.2, imagem._intervalo / 2))


def _resposta_mjpeg(pegar, intervalo):
    resposta = Response(mod_obs_imagem.fluxo_mjpeg(pegar, intervalo),
                        mimetype="multipart/x-mixed-replace; boundary=" + mod_obs_imagem.FRONTEIRA)
    resposta.headers["Cache-Control"] = "no-store"
    resposta.headers["X-Accel-Buffering"] = "no"
    return resposta


# -- seguir: as cabecas do teto acompanhando alguem, pela camera -----------------
#
# Tela /seguir. Tudo aqui so existe na maquina principal e na rede da igreja.
# A luz so anda com "Seguir" ligado; escolher a pessoa e calibrar nao mexem
# em nada sozinhos (calibrar mira a cabeca, a pedido, como o ajuste fino).

@app.get("/seguir")
def pagina_seguir():
    return send_from_directory(RAIZ, "seguir.html")


def _seguir_ou_erro():
    rastreador = _pecas.get("seguir")
    if rastreador is None:
        motivo = _pecas.get("seguir_motivo") or "o seguir nao roda neste PC"
        return None, (jsonify({"erro": motivo}), 400)
    return rastreador, None


def _cabecas_do_seguir():
    conf = _config.get("seguir") or {}
    grupo = ((_config.get("grupos_de_luz") or {}).get(str(conf.get("grupo") or "teto")) or {})
    nomes = conf.get("nomes") or {}
    return grupo, [{"endereco": int(b), "nome": str(nomes.get(b) or nomes.get(str(b)) or (grupo.get("luzes") or {i: "Luz {}".format(i + 1)})[i])}
                   for i, b in enumerate(grupo.get("bases") or [])]


@app.get("/api/seguir")
def seguir_estado():
    rastreador = _pecas.get("seguir")
    _, cabecas = _cabecas_do_seguir()
    if rastreador is None:
        estado = _estado_do_seguir() or {}
        return jsonify({"disponivel": False,
                        "motivo": _pecas.get("seguir_motivo") or "o seguir nao roda neste PC",
                        "pode_ligar": not _seguir_bloqueado() and estado.get("estado") in ("desligado", "erro"),
                        "preparando": estado.get("estado") == "preparando",
                        "luzes": cabecas})
    rastreador.olhar()
    mapas = rastreador.mapas()
    for cabeca in cabecas:
        pontos = rastreador.calibracao.pontos(cabeca["endereco"])
        mapa = mapas.get(cabeca["endereco"])
        cabeca.update({"pontos": pontos, "calibrada": mapa is not None,
                       "conta": mapa.tipo if mapa else None,
                       "erro": round(mapa.erro, 1) if mapa else None})
    corpo = rastreador.retrato()
    corpo.update({"disponivel": True, "luzes": cabecas, "cameras": rastreador.cameras()})
    # Com driver agente, quem leva a luz e o PC do som. Ponte antiga la ignora
    # o alvo, e a luz nao segue: a tela precisa dizer isso.
    cliente = _contexto.get("luzes")
    if cliente is not None and hasattr(cliente, "retrato"):
        recente = _estudio_visto["em"] is not None and time.time() - _estudio_visto["em"] < 10
        corpo["pc_da_luz"] = {"recente": recente, "entende": bool(recente and _estudio_visto["seguir"])}
    return jsonify(corpo)


@app.get("/api/seguir/video")
def seguir_video():
    rastreador, falha = _seguir_ou_erro()
    if falha:
        return Response(status=204)
    return _resposta_mjpeg(rastreador.imagem, 0.05)


def _numero(corpo, chave, lo, hi):
    valor = float(corpo.get(chave))
    if not (lo <= valor <= hi):
        raise ValueError(chave)
    return valor


@app.post("/api/seguir/escolher")
def seguir_escolher():
    """Quem operou clicou numa pessoa da imagem (x, y de 0 a 1)."""
    rastreador, falha = _seguir_ou_erro()
    if falha:
        return falha
    corpo = request.get_json(silent=True) or {}
    try:
        x, y = _numero(corpo, "x", 0, 1), _numero(corpo, "y", 0, 1)
    except (TypeError, ValueError):
        return jsonify({"erro": "x e y vao de 0 a 1"}), 400
    if not rastreador.escolher(x, y):
        return jsonify({"erro": "nao achei uma pessoa ai — clique em cima dela"}), 404
    return jsonify({"ok": True})


@app.post("/api/seguir/camera")
def seguir_camera():
    """Qual camera do OBS olha o palco. Trocar APAGA a calibracao."""
    rastreador, falha = _seguir_ou_erro()
    if falha:
        return falha
    nome = str((request.get_json(silent=True) or {}).get("nome") or "")
    try:
        rastreador.escolher_camera(nome)
    except mod_rastreio.ErroRastreio as erro:
        return jsonify({"erro": str(erro)}), 400
    _reenviar_luz()
    _anotar("Seguir: câmera " + nome, True, "", "local")
    return jsonify({"fonte": rastreador.fonte})


@app.post("/api/seguir/soltar")
def seguir_soltar():
    rastreador, falha = _seguir_ou_erro()
    if falha:
        return falha
    rastreador.soltar()
    return jsonify({"ok": True})


@app.post("/api/seguir/ligar")
def seguir_ligar():
    """O mesmo botao do painel, pela tela /seguir. Funciona antes de o
    rastreador existir: ligar e justamente o que prepara tudo."""
    ligar = bool((request.get_json(silent=True) or {}).get("ligar"))
    try:
        _seguir_definir(ligar)
    except mod_rastreio.ErroRastreio as erro:
        return jsonify({"erro": str(erro)}), 400
    _anotar("Seguir " + ("ligado" if ligar else "desligado"), True, "", "local")
    rastreador = _pecas.get("seguir")
    return jsonify({"seguindo": bool(rastreador and rastreador.seguindo), "estado": _estado_do_seguir()})


def _reenviar_luz():
    cliente = _contexto.get("luzes")
    if cliente is not None:
        try:
            cliente.reenviar()
        except Exception:
            pass


@app.post("/api/seguir/mirar")
def seguir_mirar():
    """Calibracao: aponta UMA cabeca para pan/tilt dados. Desliga o seguir,
    senao o seguir passaria por cima da mira."""
    rastreador, falha = _seguir_ou_erro()
    if falha:
        return falha
    cliente, falha = _cliente_de_luz()
    if falha:
        return falha
    grupo, cabecas = _cabecas_do_seguir()
    corpo = request.get_json(silent=True) or {}
    try:
        base = int(corpo.get("endereco"))
        pan, tilt = int(_numero(corpo, "pan", 0, 255)), int(_numero(corpo, "tilt", 0, 255))
    except (TypeError, ValueError):
        return jsonify({"erro": "endereco, pan e tilt (0-255) sao obrigatorios"}), 400
    if base not in [c["endereco"] for c in cabecas] or grupo.get("pan") is None or grupo.get("tilt") is None:
        return jsonify({"erro": "essa luz nao e do grupo do seguir"}), 400
    if rastreador.seguindo:
        # Mirar na mao e seguir brigariam pela mesma cabeca: calibrar DESLIGA
        # o Seguir. Liga-se de novo depois, pelo painel ou por esta tela.
        _seguir_definir(False)
    try:
        cliente.aplicar({base + int(grupo["pan"]): pan, base + int(grupo["tilt"]): tilt})
    except Exception as erro:
        return jsonify({"erro": str(erro)}), 400
    return jsonify({"ok": True})


@app.post("/api/seguir/ponto")
def seguir_ponto():
    """Calibracao: grava (onde a pessoa esta na imagem) -> (pan, tilt atuais).
    Se o clique cai numa pessoa detectada, vale o PE dela."""
    rastreador, falha = _seguir_ou_erro()
    if falha:
        return falha
    _, cabecas = _cabecas_do_seguir()
    corpo = request.get_json(silent=True) or {}
    try:
        base = int(corpo.get("endereco"))
        x, y = _numero(corpo, "x", 0, 1), _numero(corpo, "y", 0, 1)
        pan, tilt = int(_numero(corpo, "pan", 0, 255)), int(_numero(corpo, "tilt", 0, 255))
    except (TypeError, ValueError):
        return jsonify({"erro": "endereco, x, y, pan e tilt sao obrigatorios"}), 400
    if base not in [c["endereco"] for c in cabecas]:
        return jsonify({"erro": "essa luz nao e do grupo do seguir"}), 400
    for pessoa in rastreador.retrato()["pessoas"]:
        x1, y1, x2, y2 = pessoa["caixa"]
        if x1 <= x <= x2 and y1 <= y <= y2:
            x, y = (x1 + x2) / 2.0, y2
            break
    try:
        rastreador.calibracao.acrescentar(base, x, y, pan, tilt)
    except mod_rastreio.ErroRastreio as erro:
        return jsonify({"erro": str(erro)}), 400
    except _FALHA_AO_GRAVAR as erro:
        return jsonify({"erro": "não deu para gravar: {}".format(erro)}), 500
    rastreador.recalibrou()
    return jsonify({"ok": True, "ponto": {"x": round(x, 4), "y": round(y, 4)}})


@app.post("/api/seguir/limpar")
def seguir_limpar():
    rastreador, falha = _seguir_ou_erro()
    if falha:
        return falha
    try:
        base = int((request.get_json(silent=True) or {}).get("endereco"))
    except (TypeError, ValueError):
        return jsonify({"erro": "endereco obrigatorio"}), 400
    try:
        rastreador.calibracao.limpar(base)
    except _FALHA_AO_GRAVAR as erro:
        return jsonify({"erro": "não deu para gravar: {}".format(erro)}), 500
    rastreador.recalibrou()
    _reenviar_luz()
    return jsonify({"ok": True})


# -- camera PTZ: seguir o pastor e presets (ponte/camera_ptz.py) ---------------
#
# So no PC principal e so com `camera_ptz.ativo: true`. O seguir VEM DESLIGADO
# e NAO volta ligado depois de reiniciar a ponte (no teatro, nao pode).

def _montar_camera():
    conf = _config.get("camera_ptz") or {}
    _pecas["camera"] = None
    if not conf.get("ativo") or _maquina.get("principal") is not None:
        return
    try:
        cliente = None
        if str(conf.get("imagem") or "").startswith("obs:") and (_config.get("obs") or {}).get("ativo"):
            cliente = ClienteOBS(*_args_obs(), timeout=2.0, tentativas=1)
        _pecas["camera"] = mod_camera.montar(conf, cliente, RAIZ)
        print("  Câmera PTZ em {} (seguir o pastor desligado)".format(_pecas["camera"].camera.host))
    except Exception as erro:
        print("[aviso] câmera PTZ desligada: {}".format(erro))


def _camera_seguir(ligar):
    camera = _pecas.get("camera")
    if camera is None:
        raise mod_camera.ErroCamera("sem câmera PTZ neste PC (camera_ptz no config.yaml)")
    camera.ligar(bool(ligar))


def _estado_da_camera():
    """O que o painel mostra. None = este PC nao tem a camera."""
    camera = _pecas.get("camera")
    if camera is None:
        return None
    corpo = {"estado": camera.situacao()}
    if corpo["estado"] == "erro":
        corpo["motivo"] = camera.retrato()["erro"]
    return corpo


def _camera_ou_erro():
    camera = _pecas.get("camera")
    if camera is None:
        return None, (jsonify({"erro": "sem câmera PTZ neste PC (camera_ptz no config.yaml)"}), 400)
    return camera, None


# Nomes das posicoes da camera (19/12/2026): a camera so guarda o numero; o
# nome ("Pulpito", "Altar") fica aqui, para a tela e as etapas mostrarem.
CAMINHO_CAMERA_NOMES = os.path.join(DADOS, "_camera_posicoes.json")
POSICOES_NA_TELA = 8


def _nomes_da_camera():
    try:
        bruto = _ler_doc("camera_posicoes", CAMINHO_CAMERA_NOMES) or {}
        return {str(k): str(v)[:30] for k, v in bruto.items()
                if str(k).isdigit() and 1 <= int(k) <= 128 and str(v).strip()}
    except (ValueError, AttributeError):
        return {}


@app.get("/camera")
def pagina_camera():
    return send_from_directory(RAIZ, "camera.html")


@app.get("/api/camera")
def camera_estado():
    camera, falha = _camera_ou_erro()
    if falha:
        return jsonify({"disponivel": False, "motivo": falha[0].get_json()["erro"], "nomes": _nomes_da_camera()})
    camera.olhar()
    return jsonify(dict(camera.retrato(), disponivel=True, nomes=_nomes_da_camera()))


@app.post("/api/camera/nome")
def camera_nome():
    """{"numero": 1-8, "nome": "Púlpito"}. Nome vazio apaga."""
    corpo = request.get_json(silent=True) or {}
    try:
        numero = int(corpo.get("numero"))
        if not 1 <= numero <= POSICOES_NA_TELA:
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({"erro": "posição de 1 a {}".format(POSICOES_NA_TELA)}), 400
    nome = " ".join(str(corpo.get("nome") or "").split())[:30]
    nomes = _nomes_da_camera()
    if nome:
        nomes[str(numero)] = nome
    else:
        nomes.pop(str(numero), None)
    try:
        _gravar_doc("camera_posicoes", CAMINHO_CAMERA_NOMES, nomes)
    except _FALHA_AO_GRAVAR as erro:
        return jsonify({"erro": "não deu para gravar: {}".format(erro)}), 500
    return jsonify({"ok": True, "nomes": nomes})


@app.get("/api/camera/video")
def camera_video():
    camera, falha = _camera_ou_erro()
    if falha:
        return Response(status=204)
    return _resposta_mjpeg(camera.imagem, 0.08)


@app.post("/api/camera/seguir")
def camera_seguir():
    ligar = bool((request.get_json(silent=True) or {}).get("ligar"))
    try:
        _camera_seguir(ligar)
    except mod_camera.ErroCamera as erro:
        return jsonify({"erro": str(erro)}), 400
    _anotar("Câmera " + ("seguindo o pastor" if ligar else "parou de seguir"), True, "", "local")
    return jsonify({"estado": _estado_da_camera()})


@app.post("/api/camera/escolher")
def camera_escolher():
    """Quem opera tocou numa pessoa da imagem (x, y de 0 a 1)."""
    camera, falha = _camera_ou_erro()
    if falha:
        return falha
    corpo = request.get_json(silent=True) or {}
    try:
        x, y = _numero(corpo, "x", 0, 1), _numero(corpo, "y", 0, 1)
    except (TypeError, ValueError):
        return jsonify({"erro": "x e y vão de 0 a 1"}), 400
    if not camera.escolher(x, y):
        return jsonify({"erro": "não achei uma pessoa aí — toque em cima dela"}), 404
    return jsonify({"ok": True})


@app.post("/api/camera/preset")
def camera_preset():
    """{"numero": 1-128, "salvar": false}. Ir a um preset desliga o seguir
    (senao ele puxaria a camera de volta para a pessoa)."""
    camera, falha = _camera_ou_erro()
    if falha:
        return falha
    corpo = request.get_json(silent=True) or {}
    try:
        numero = int(corpo.get("numero"))
        if not 1 <= numero <= 128:
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({"erro": "preset de 1 a 128"}), 400
    try:
        if corpo.get("salvar"):
            camera.camera.salvar_preset(numero)
            _anotar("Câmera: posição {} salva".format(numero), True, "", "local")
        else:
            if camera.seguindo:
                camera.ligar(False)
            camera.camera.ir_preset(numero)
            _anotar("Câmera: posição {}".format(numero), True, "", "local")
    except mod_camera.ErroCamera as erro:
        return jsonify({"erro": str(erro)}), 502
    return jsonify({"ok": True, "estado": _estado_da_camera()})


@app.post("/api/relogio")
def relogio_avisar():
    """Uma FONTE dizendo em que segundo a musica esta (ver ponte/relogio.py).

    Hoje quem avisa e a tela tocando o audio no ensaio; depois sera a ponte do
    PC do som, lendo o Reaper. A rota e a mesma.
    """
    relogio = _pecas.get("relogio")
    if relogio is None:
        return jsonify({"erro": "este PC não conduz o louvor"}), 400
    corpo = request.get_json(silent=True) or {}
    aceito = relogio.avisar(str(corpo.get("fonte") or ""), corpo.get("musica"),
                            corpo.get("posicao"), bool(corpo.get("tocando")))
    return jsonify({"aceito": aceito})


@app.post("/api/tv/simular")
def tv_simular():
    """So existe com PONTE_SIMULAR=1: liga e desliga a TV de mentira, e muda
    as telas de mentira deste PC."""
    if not SIMULAR:
        return jsonify({"erro": "só na simulação"}), 404
    corpo = request.get_json(silent=True) or {}
    tv, telas = _pecas.get("tv_simulada"), _pecas.get("telas_simuladas")
    if tv is not None and "ligada" in corpo:
        tv.ligar() if corpo["ligada"] else tv.desligar()
    if tv is not None and "app" in corpo:
        tv.app = corpo["app"]
    if telas is not None and corpo.get("telas"):
        telas.mudar(str(corpo["telas"]))
    return jsonify({"tv": bool(tv and tv.ligada), "telas": corpo.get("telas")})


@app.post("/api/recepcao/simular")
def recepcao_simular():
    """So existe com PONTE_SIMULAR=1: escolhe o que o YouTube de mentira
    responde ("ok", "nao_recebe", "outra_chave", "nao_iniciada")."""
    canal = (_contexto.get("youtube") or {}).get("simulado")
    if not SIMULAR or canal is None:
        return jsonify({"erro": "só na simulação"}), 404
    canal["cliente"].cenario = str((request.get_json(silent=True) or {}).get("caso") or "ok")
    # "outra_chave" e o OBS com a chave de uma transmissao antiga.
    _contexto["obs"].chave = ("chave-de-mentira-antiga" if canal["cliente"].cenario == "outra_chave"
                              else "chave-de-mentira-de-hoje")
    if _recepcao["valor"] is not None:
        _recepcao["valor"].conferir_ja()
    return jsonify({"caso": canal["cliente"].cenario})


@app.post("/api/passador/simular")
def passador_simular():
    """So existe com PONTE_SIMULAR=1: faz de conta que o passador mandou uma
    tecla, para ver o painel reagir sem o aparelho e sem Windows."""
    if not SIMULAR or _pecas.get("passador") is None:
        return jsonify({"erro": "só na simulação"}), 404
    corpo = request.get_json(silent=True) or {}
    codigo = mod_passador.TECLAS.get(str(corpo.get("tecla") or "PageDown"))
    feito = _pecas["passador"].tecla(
        str(corpo.get("dispositivo") or "\\\\?\\HID#VID_046D&PID_C53E&MI_00#simulado"), codigo or 0)
    return jsonify({"feito": feito})


CAMINHO_LOUVOR = os.path.join(DADOS, "_louvor_atual.json")
# A palavra de hoje, no formato que o modulo Palavras do ChurchManager propos
# (ver ponte/palavra.py). Enquanto a rota de la nao existe, e este arquivo.
CAMINHO_PALAVRA = os.path.join(DADOS, "_palavra_do_dia.json")
CAMINHO_SLIDES_DA_PALAVRA = os.path.join(DADOS, "_slides_da_palavra.json")


def _ordem_agora():
    with _tranca_ordem:
        return _retrato_da_ordem()


# -- o celular do pregador ----------------------------------------------------
#
# Uma pagina que so sabe passar os slides da palavra, aberta por um link que
# vale so naquele culto. Aqui e o caminho pelo Wi-Fi da igreja: o celular fala
# direto com este PC, sem atraso e sem internet. O caminho pela internet passa
# pela versao web, que entrega o toque na fila de pedidos (tipo "pregador").

def _pregador(codigo):
    ao_vivo = _ao_vivo["valor"]
    return ao_vivo.pregador_retrato(codigo) if ao_vivo is not None else None


@app.get("/pregador/<codigo>")
def pagina_pregador(codigo):
    if _pregador(codigo) is None:
        return Response("Este link não vale mais. Peça outro à equipe de multimídia.",
                        status=404, mimetype="text/plain; charset=utf-8")
    return send_from_directory(RAIZ, "pregador.html")


@app.get("/api/pregador/<codigo>")
def pregador_retrato(codigo):
    retrato = _pregador(codigo)
    if retrato is None:
        return jsonify({"erro": "este link não vale mais. Peça outro à equipe."}), 404
    retrato["local"] = True
    return jsonify(retrato)


@app.post("/api/pregador/<codigo>")
def pregador_passar(codigo):
    if _ao_vivo["valor"] is None:
        return jsonify({"erro": "este PC não conduz a palavra"}), 400
    corpo = request.get_json(silent=True) or {}
    resultado, status = _ao_vivo["valor"].pregador_passar(codigo, corpo.get("para"), corpo.get("visto"))
    return jsonify(resultado), status


# -- o celular do musico -------------------------------------------------------
#
# O mesmo desenho do celular do pregador: link com codigo que vale so neste
# culto, direto pelo Wi-Fi da igreja ou pela fila da versao web (tipo "musico").

@app.get("/musico/<codigo>")
def pagina_musico(codigo):
    if _ao_vivo["valor"] is None or _ao_vivo["valor"].musico_retrato(codigo) is None:
        return Response("Este link não vale mais. Peça outro à equipe de multimídia.",
                        status=404, mimetype="text/plain; charset=utf-8")
    return send_from_directory(RAIZ, "musico.html")


@app.get("/api/musico/<codigo>")
def musico_retrato(codigo):
    tela = _ao_vivo["valor"].musico_retrato(codigo) if _ao_vivo["valor"] is not None else None
    if tela is None:
        return jsonify({"erro": "este link não vale mais. Peça outro à equipe."}), 404
    tela["local"] = True
    return jsonify(tela)


@app.post("/api/musico/<codigo>")
def musico_agir(codigo):
    if _ao_vivo["valor"] is None:
        return jsonify({"erro": "este PC não conduz o louvor"}), 400
    corpo = request.get_json(silent=True) or {}
    resultado, status = _ao_vivo["valor"].musico_agir(codigo, str(corpo.get("acao") or ""), corpo)
    return jsonify(resultado), status


@app.get("/api/painel/musico")
def painel_musico():
    """Os enderecos do link do musico. So existe AQUI, como o do pregador."""
    musico = _pecas.get("musico")
    codigo = musico.link.codigo() if musico is not None else None
    if codigo is None:
        return jsonify({"ativo": False})
    web = (_config.get("web") or {})
    return jsonify({
        "ativo": True,
        "local": "http://{}:{}/musico/{}".format(_ip_da_rede(), _porta["valor"], codigo),
        "web": ("{}/musico/{}".format(str(web.get("url")).rstrip("/"), codigo)
                if _espelho["valor"] is not None and web.get("url") else None),
    })


@app.get("/api/vs/pedido")
def vs_pedido():
    """O ultimo pedido para o VS (ponte/vs.py). Quem toca o audio pergunta:
    a tela em ensaio, ou a ponte do PC do som. Com o VS desligado no config,
    a resposta e sempre "nada"."""
    transporte = _pecas.get("transporte")
    if transporte is None:
        return jsonify({"pedido": None, "ativo": False})
    return jsonify({"pedido": transporte.pedido(request.args.get("quem")), "ativo": transporte.ativo,
                    "driver": transporte.driver})


@app.get("/api/painel/pregador")
def painel_pregador():
    """Os enderecos do link do pregador, para o operador mostrar ou copiar.
    So existe AQUI: o codigo nunca viaja para a versao web por esta rota."""
    palavra = _pecas.get("palavra")
    codigo = palavra.codigo() if palavra is not None else None
    if codigo is None:
        return jsonify({"ativo": False})
    web = (_config.get("web") or {})
    return jsonify({
        "ativo": True,
        "local": "http://{}:{}/pregador/{}".format(_ip_da_rede(), _porta["valor"], codigo),
        "web": ("{}/pregador/{}".format(str(web.get("url")).rstrip("/"), codigo)
                if _espelho["valor"] is not None and web.get("url") else None),
    })


def _guardar_louvor(musica_id):
    try:
        with open(CAMINHO_LOUVOR, "w", encoding="utf-8") as arquivo:
            json.dump({"musica": musica_id, "dia": time.strftime("%Y-%m-%d")}, arquivo)
    except OSError:
        pass


def _louvor_lembrado():
    try:
        with open(CAMINHO_LOUVOR, "r", encoding="utf-8-sig") as arquivo:
            dados = json.load(arquivo) or {}
    except (OSError, ValueError):
        return None
    return dados.get("musica") if dados.get("dia") == time.strftime("%Y-%m-%d") else None


def _lembrar_se_ainda_e_louvor(ao_vivo):
    """A musica em que o louvor estava, se a ponte reiniciou NO MEIO dele. Se
    o culto ja esta em outro momento, nao ha o que retomar."""
    with _tranca_ordem:
        momentos, atual = _ordem["momentos"], _ordem["atual"]
        momento = momentos[atual] if atual is not None and atual < len(momentos) else None
    if momento not in ao_vivo.momentos_do_louvor():
        return None
    return _louvor_lembrado()


def _slides_do_holyrics(identificador):
    """O texto dos slides de uma musica. None se o Holyrics nao respondeu."""
    cliente = _contexto.get("holyrics_saude")
    if cliente is None:
        return None
    corpo = cliente.pedir("GetSong", {"id": str(identificador)})
    dados = corpo.get("data") if isinstance(corpo, dict) and "data" in corpo else corpo
    return (dados or {}).get("slides") or None


_musicas_do_holyrics = {"em": 0.0, "acervo": []}


def _achar_no_holyrics(titulo):
    """O id, no Holyrics, da musica que tem este titulo. None se nao achar.

    As musicas do ChurchManager nao trazem o id do Holyrics, e e por ele que a
    letra vai ao telao. A lista do Holyrics e lida uma vez a cada 10 minutos.
    NAO TESTADO NA IGREJA: supoe que GetSongs devolve [{id, title}] e que o
    token tem permissao para ela.
    """
    cliente = _contexto.get("holyrics_saude")
    if cliente is None:
        return None
    if time.time() - _musicas_do_holyrics["em"] > 600:
        _musicas_do_holyrics["em"] = time.time()
        corpo = cliente.pedir("GetSongs")
        lista = corpo.get("data") if isinstance(corpo, dict) else corpo
        _musicas_do_holyrics["acervo"] = lista or []
    return mod_repertorio.achar_no_acervo(_musicas_do_holyrics["acervo"], titulo)


def _imagem_do_slide(fonte, slide):
    """O nome, no Holyrics, da imagem pronta deste slide. None = vai como texto."""
    slides = _pecas.get("slides_da_palavra")
    palavra = fonte()
    if slides is None or palavra is None:
        return None
    return slides.arquivo(palavra["versao"], slide["indice"])


def _fonte_da_palavra(fonte_cultos):
    """O arquivo local vale primeiro (e o que a equipe consegue corrigir a
    mao na hora); sem ele, a palavra que veio do ChurchManager."""
    local = mod_palavra.FontePalavraLocal(CAMINHO_PALAVRA).palavra

    def palavra():
        dela = local()
        if dela is None and fonte_cultos is not None:
            dela = fonte_cultos.palavra()
        return dela
    return palavra


def _musica_no_telao(musica):
    cliente = _contexto.get("holyrics")
    if cliente is None:
        raise RuntimeError("o telão está desligado neste PC")
    if not musica.get("holyrics_id"):
        raise RuntimeError("esta música não tem letra no Holyrics")
    cliente.pedir("ShowLyrics", {"id": musica["holyrics_id"]})


def _letra_fora_do_telao():
    cliente = _contexto.get("holyrics")
    if cliente is None:
        raise RuntimeError("o telão está desligado neste PC")
    cliente.pedir("CloseCurrentPresentation")


def _slide_no_telao(musica, slide):
    cliente = _contexto.get("holyrics")
    if cliente is None:
        raise RuntimeError("o telão está desligado neste PC")
    cliente.pedir("ActionGoToIndex", {"index": int(slide["indice"])})


def _na_janela_do_culto(agora):
    """Estamos na janela do culto? E dentro dela que o vigia da TV liga a TV
    e abre o retorno sozinho (ponte/vigia_tv.py).

    Vale, nesta ordem: a janela escrita em `vigia_tv.janela_do_culto`; a hora
    do culto de hoje (a do ChurchManager, ou a que o voluntario informou no
    guia de chegada), de `antes_min` antes ate o fim dos momentos mais
    `depois_min`. Sem nenhuma das duas, nao ha janela: vale a regra antiga.
    """
    conf = _config.get("vigia_tv") or {}
    # Desde 06/12/2026: com a Ponte ligada, o vigia liga a TV e abre o retorno
    # o tempo todo (sem depender da hora do culto). `sempre: false` volta a
    # usar a janela do culto.
    if conf.get("sempre", True) is not False:
        return True
    if conf.get("janela_do_culto"):
        return mod_vigia_tv._dentro_da_janela(conf["janela_do_culto"], agora)
    # A janela pode atravessar a meia-noite: um culto as 00:10 tem a janela
    # comecando as 23:10 da vespera; uma vigilia as 23:00 termina no dia
    # seguinte. Por isso o inicio e procurado na data certa (a do culto, quando
    # o ChurchManager diz) ou, so com a hora, em ontem, hoje e amanha.
    dias = (-1, 0, 1)
    hora = None
    repertorio = _pecas.get("repertorio")
    culto = repertorio.culto() if repertorio is not None and hasattr(repertorio, "culto") else None
    if culto and culto.get("date") and culto.get("startTime"):
        for d in dias:
            if culto["date"] == time.strftime("%Y-%m-%d", time.localtime(agora + d * 86400)):
                hora, dias = culto["startTime"], (d,)
                break
    if hora is None:
        hora = _hora_do_culto()
    try:
        horas, minutos = [int(p) for p in str(hora).split(":")[:2]]
    except (TypeError, ValueError):
        return False
    with _tranca_ordem:
        momentos = list(_ordem["momentos"])
    duracao = sum(m or 0 for m, antes in (mod_agenda.minutos_de(i, _cues_por_id.get(i)) for i in momentos) if not antes)
    antes = float(conf.get("antes_min", 60)) * 60
    depois = (duracao or 120) * 60 + float(conf.get("depois_min", 30)) * 60
    for d in dias:
        dia = time.localtime(agora + d * 86400)
        inicio = time.mktime((dia.tm_year, dia.tm_mon, dia.tm_mday, horas, minutos, 0, 0, 0, -1))
        if inicio - antes <= agora <= inicio + depois:
            return True
    return False


def _hora_do_culto():
    return _hora_do_culto_hoje()[0]


def _escolher_luz(cena):
    _luz_escolhida["cena"] = cena


def _pedir_estado_ja():
    """Depois de trocar de cena, nao esperar 3 segundos para a tela saber."""
    def ler():
        novo = _ler_estado_obs()
        if novo is not None:
            with _tranca_estado:
                _estado["obs"] = novo
    threading.Thread(target=ler, daemon=True).start()


def _alimentar_medidor_simulado():
    while True:
        try:
            _pecas["medidor"].receber(_contexto["obs"].niveis())
        except Exception:
            pass
        time.sleep(0.1)


def _montar_ao_vivo():
    """Monta as pecas do painel ao vivo. So na maquina principal: e ela que
    fala com o Holyrics e conduz a ordem do culto."""
    if _maquina["principal"] is not None:
        return None
    conf_painel = _config.get("painel") or {}
    conf_relogio = _config.get("relogio") or {}
    conf_imagem = conf_painel.get("imagem") or {}

    _pecas["relogio"] = mod_relogio.Relogio(
        str(conf_relogio.get("fonte") or "navegador"), conf_relogio.get("adiantar_ms") or 0)
    _pecas["medidor"] = mod_obs_ouvinte.Medidor()
    ao_vivo = mod_ao_vivo.PainelAoVivo(_pecas)
    conf_rep = dict(_config.get("repertorio") or {})
    # Endereco, slug e chave moram no bloco `cultos`; `repertorio.fonte` diz
    # de onde ler.
    for chave, valor in (_config.get("cultos") or {}).items():
        conf_rep.setdefault(chave, valor)
    fonte_cultos = None
    if conf_rep.get("fonte") == "cultos" and conf_rep.get("arquivo"):
        # O culto lido de um ARQUIVO desta pasta, no formato do ChurchManager
        # (ver roteiro.exemplo.json). Serve para ensaiar e testar sem internet.
        def do_arquivo(caminho=os.path.join(RAIZ, str(conf_rep["arquivo"]))):
            with open(caminho, "r", encoding="utf-8-sig") as arquivo:
                return json.load(arquivo)
        fonte_cultos = mod_repertorio.FonteCultos(
            "arquivo", "local", None, os.path.join(DADOS, "_culto_do_dia.json"), ao_vivo.tabela,
            _achar_no_holyrics, buscar=do_arquivo)
    elif conf_rep.get("fonte") == "cultos" and conf_rep.get("url") and conf_rep.get("slug"):
        # As musicas montadas no ChurchManager; ver o fim de ponte/repertorio.py.
        fonte_cultos = mod_repertorio.FonteCultos(
            conf_rep["url"], conf_rep["slug"], conf_rep.get("chave"),
            os.path.join(DADOS, "_culto_do_dia.json"), ao_vivo.tabela, _achar_no_holyrics)
        # Letras e slides: o padrao de slide da igreja vem do ChurchManager (ponte/letras_cm.py).
        _pecas["letras_cm"] = mod_letras_cm.LetrasChurchManager(conf_rep["url"], conf_rep["slug"], conf_rep.get("chave"))
    if fonte_cultos is not None:
        # Durante o culto, versao nova do ChurchManager fica pendente: o
        # operador aplica quando quiser (spec §4 / §8).
        fonte_cultos.congelar = lambda: _estado_do_culto.retrato()["estado"] == "culto"
        fonte_cultos.comecar()
        _pecas["repertorio"] = fonte_cultos
        print("  [louvor] musicas vindas do ChurchManager")
    else:
        _pecas["repertorio"] = mod_repertorio.FonteLocal(
            _config, _ler_marcas, _slides_do_holyrics, ao_vivo.tabela)
    _pecas["condutor"] = mod_condutor.Condutor(
        _pecas["relogio"], _pecas["repertorio"].musicas, _musica_no_telao, _slide_no_telao,
        ao_vivo.luz_da_parte, lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "local"),
        lembrado=_lembrar_se_ainda_e_louvor(ao_vivo), guardar=_guardar_louvor, tirar=_letra_fora_do_telao)
    _pecas["condutor"].comecar()
    # O roteiro (momentos e musicas intercalados), o VS e o celular do musico.
    _pecas["roteiro"] = mod_roteiro.Roteiro()
    _pecas["transporte"] = mod_vs.Transporte(_config.get("vs") or {}, _pecas["relogio"])
    _pecas["musico"] = mod_musico.Musico(
        _pecas["condutor"], _pecas["roteiro"], _pecas["transporte"], _pecas["relogio"],
        _pecas["repertorio"].musicas, ao_vivo.entrar_no_item,
        lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "músico"),
        sincronizar=ao_vivo._roteiro_em_dia,
        no_ar=lambda: bool((_estado.get("obs") or {}).get("transmitindo")))
    _pecas["musico"].comecar()
    if _pecas["transporte"].ativo:
        print("  [vs] ligado: os pedidos do músico vão para quem toca o áudio ({})".format(
            _pecas["transporte"].driver))
    # O que esta aberto no Holyrics, slide a slide (ponte/telao.py), e o
    # passador de slides que funciona com qualquer janela em foco
    # (ponte/passador.py). Os dois so na maquina principal.
    _pecas["telao"] = mod_telao.Telao(lambda: _contexto.get("holyrics"))
    _pecas["telao"].comecar()
    _pecas["passador"] = mod_passador.Passador(
        _config.get("passador") or {},
        lambda para: ao_vivo.passar(para, "Passador"),
        mod_passador.holyrics_em_foco, suportado=mod_passador.no_windows() or SIMULAR)
    if _pecas["passador"].ativo:
        if mod_passador.OuvinteDoTeclado(_pecas["passador"].tecla, _pecas["passador"].presentes).comecar():
            print("  [passador] ouvindo o passador de slides, com qualquer janela em foco")
    fonte_da_palavra = _fonte_da_palavra(fonte_cultos)
    # As imagens prontas dos slides, baixadas para a pasta de imagens do
    # Holyrics. So faz sentido no PC que tem o Holyrics.
    config_da_palavra = _config.get("palavra") or {}
    if SIMULAR:
        import tempfile
        from ponte import simulados
        # Como o Holyrics: files/media/image, com video e audio ao lado.
        pasta_simulada = os.path.join(tempfile.mkdtemp(prefix="ponte-imagens-"), "image")
        for irma in ("image", "video", "audio"):
            os.makedirs(os.path.join(os.path.dirname(pasta_simulada), irma), exist_ok=True)
        if _contexto.get("holyrics") is not None:
            _contexto["holyrics"].pasta_de_imagens = pasta_simulada
        achar_pasta, baixar_imagem = (lambda: pasta_simulada), simulados.imagem_de_slide
    else:
        achar_pasta = lambda: (mod_slides.pasta_de_imagens_do_holyrics(_config, _contexto.get("holyrics"))
                               if _contexto.get("holyrics") is not None else None)
        baixar_imagem = mod_slides.baixar_pela_rede
    _pecas["pasta_imagens"] = achar_pasta
    _pecas["slides_da_palavra"] = mod_slides.SlidesDaPalavra(
        fonte_da_palavra, achar_pasta, config_da_palavra.get("pasta_de_imagens") or "Palavra",
        os.path.join(pasta_simulada, "_lista.json") if SIMULAR else CAMINHO_SLIDES_DA_PALAVRA, baixar_imagem,
        lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "local"))
    if _contexto.get("holyrics") is not None and config_da_palavra.get("baixar_imagens", True):
        _pecas["slides_da_palavra"].comecar()
    telao = mod_palavra.TelaoDaPalavra(
        lambda: _contexto.get("holyrics"), lambda: _config,
        lambda slide: _imagem_do_slide(fonte_da_palavra, slide))
    _pecas["palavra"] = mod_palavra.Palavra(
        fonte_da_palavra, telao.mostrar, telao.tirar,
        lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "local"),
        aviso=lambda: telao.aviso, imagens=_pecas["slides_da_palavra"].retrato)

    if _contexto.get("obs") is not None:
        if SIMULAR:
            cliente_da_imagem = _contexto["obs"]
            threading.Thread(target=_alimentar_medidor_simulado, daemon=True).start()
        else:
            cliente_da_imagem = ClienteOBS(*_args_obs(), timeout=3.5, tentativas=1)
            mod_obs_ouvinte.OuvinteOBS(_args_obs, _pecas["medidor"]).comecar()
        _pecas["imagem"] = mod_obs_imagem.ImagemDoOBS(
            cliente_da_imagem, lambda: (_estado.get("obs") or {}).get("no_ar"),
            intervalo=conf_imagem.get("intervalo", 0.25), largura=conf_imagem.get("largura", 480))
        _pecas["imagem"].ativo = conf_imagem.get("ativo", True) is not False
        # A PREVIA (Modo Estudio): a cena preparada, quando difere da que esta no ar.
        _pecas["imagem_previa"] = mod_obs_imagem.ImagemDoOBS(
            cliente_da_imagem, _cena_da_previa,
            intervalo=max(0.5, float(conf_imagem.get("intervalo", 0.25) or 0.25) * 2), largura=conf_imagem.get("largura", 480))
        _montar_seguir(cliente_da_imagem if SIMULAR else None)
    return ao_vivo


_instalando_opencv = {"tentou": False, "rodando": False}


def _seguir_bloqueado():
    return (_config.get("seguir") or {}).get("ativo") is False


def _seguir_quer():
    """O botao do painel: o Seguir esta ligado neste PC?"""
    try:
        with open(CAMINHO_SEGUIR_LIGADO, encoding="utf-8") as arquivo:
            return bool(json.load(arquivo).get("ligado"))
    except (OSError, ValueError, AttributeError):
        return False


def _seguir_definir(ligar, cliente=None):
    """Liga ou desliga o Seguir (botao do painel, da tela /seguir ou da web).

    Ligar a primeira vez PREPARA: monta o rastreador e, sem OpenCV, instala em
    segundo plano. A luz so anda quando estiver tudo pronto: OpenCV, camera
    escolhida, luz calibrada e uma pessoa na mira. Desligar volta as cabecas
    para a cena na hora."""
    if ligar and _seguir_bloqueado():
        raise mod_rastreio.ErroRastreio("o Seguir está desligado no config deste PC (seguir.ativo: false)")
    temporario = CAMINHO_SEGUIR_LIGADO + ".tmp"
    with open(temporario, "w", encoding="utf-8") as arquivo:
        json.dump({"ligado": bool(ligar)}, arquivo)
    os.replace(temporario, CAMINHO_SEGUIR_LIGADO)
    rastreador = _pecas.get("seguir")
    if not ligar:
        if rastreador is not None:
            rastreador.ligar(False)
        _reenviar_luz()
        return
    if rastreador is None:
        if not _instalando_opencv["rodando"]:
            _instalando_opencv["tentou"] = False     # clicar de novo tenta de novo
            _montar_seguir(cliente)
        rastreador = _pecas.get("seguir")
    if rastreador is not None:
        rastreador.ligar(True)


def _seguir_cede():
    """Alguem escolheu um modo, o Parado ou uma animacao do estudio: o Seguir
    DESLIGA de verdade. So limpar o motor nao basta — o rastreador mandaria um
    alvo novo na foto seguinte e a luz voltaria a seguir sozinha."""
    rastreador = _pecas.get("seguir")
    if rastreador is not None and rastreador.seguindo:
        _seguir_definir(False)


def _estado_do_seguir():
    """O que o cartao da Luz mostra. None = este PC nao tem Seguir."""
    if _seguir_bloqueado() or _maquina.get("principal") is not None:
        return None
    rastreador = _pecas.get("seguir")
    if not _seguir_quer():
        return {"estado": "desligado"}
    if _instalando_opencv["rodando"]:
        return {"estado": "preparando"}
    if rastreador is None:
        return {"estado": "erro", "motivo": _pecas.get("seguir_motivo") or "o Seguir não conseguiu começar"}
    estado = rastreador.situacao()
    corpo = {"estado": estado}
    if estado == "erro":
        corpo["motivo"] = rastreador.retrato()["erro"]
    return corpo


def _montar_seguir(cliente=None):
    """O SEGUIR (ponte/rastreio.py). So nesta maquina, que fala com o OBS.

    VEM DESLIGADO. Liga-se pelo botao "Seguir uma pessoa" no painel (ou na
    tela /seguir), e a escolha fica gravada em _seguir.json. `seguir.ativo:
    false` no config bloqueia de vez. Desligado, nao instala nada e nao
    captura nada.

    Sem OpenCV, INSTALA SOZINHO, em segundo plano, uma vez por partida (ver
    _instalar_opencv). Enquanto isso, ou se falhar, o cartao da Luz diz o
    motivo e o resto da ponte segue igual."""
    conf = _config.get("seguir") or {}
    _pecas["seguir"] = None
    _pecas["seguir_motivo"] = None
    if _seguir_bloqueado():
        _pecas["seguir_motivo"] = "desligado no config deste PC (seguir.ativo: false)"
        return
    if not _seguir_quer():
        _pecas["seguir_motivo"] = "desligado: ligue em \u201cSeguir uma pessoa\u201d, no cartão da Luz do painel"
        return
    try:
        detector = _pecas.get("seguir_detector") or mod_rastreio.montar_detector(conf, RAIZ)
    except mod_rastreio.FaltaOpenCV as erro:
        if SIMULAR or _instalando_opencv["tentou"]:
            _pecas["seguir_motivo"] = _pecas.get("seguir_motivo_instalacao") or str(erro)
            return
        _instalando_opencv["tentou"] = True
        _instalando_opencv["rodando"] = True
        _pecas["seguir_motivo"] = "preparando o Seguir (instalando, só na primeira vez)…"
        threading.Thread(target=_instalar_opencv, args=(cliente,), daemon=True).start()
        return
    except mod_rastreio.ErroRastreio as erro:
        _pecas["seguir_motivo"] = str(erro)
        print("[aviso] seguir desligado: {}".format(erro))
        return
    grupo = ((_config.get("grupos_de_luz") or {}).get(str(conf.get("grupo") or "teto")) or {})
    rastreador = mod_rastreio.Rastreador(
        cliente or (_contexto.get("obs") if SIMULAR else None)
        or ClienteOBS(*_args_obs(), timeout=2.0, tentativas=1),
        conf.get("fonte"), detector, _contexto.get("movimento"),
        mod_rastreio.Calibracao(CAMINHO_SEGUIR, documento=_doc_em("seguir_calibracao", CAMINHO_SEGUIR)), grupo.get("bases") or [],
        fps=conf.get("fps", 6), largura=conf.get("largura", 416))
    if _doc_em("seguir_calibracao", CAMINHO_SEGUIR) is not None:
        # Depois da calibracao (que recarrega antes): pontos mudados por outro
        # caminho valem no Seguir sem religar.
        mod_doc_na_memoria.inscrever(_doc("seguir_calibracao"), rastreador, "recalibrou")
    rastreador.comecar()
    _pecas["seguir"] = rastreador
    if getattr(rastreador.detector, "nome", "") == "hog":
        print("[aviso] seguir sem o modelo em modelos/: usando o detector simples")
    rastreador.ligar(True)


_deps = {"instalador": mod_dependencias.Instalador(RAIZ), "grupos": []}


def _depois_de_instalar(nome, ok):
    """O estudio sobe sem reiniciar a Ponte assim que o numpy chegar. A
    SL3000 pega o pyserial sozinha no proximo quadro (dmx_usb reabre a porta)."""
    if nome == "som" and ok and _som["estudio"] is None and (_config.get("som") or {}).get("ativo"):
        _som_ligar()


@app.get("/api/dependencias")
def dependencias():
    """O que a Ponte instalou (ou tentou) sozinha neste PC."""
    return jsonify({"grupos": _deps["grupos"], "estado": _deps["instalador"].retrato()})


def _instalar_opencv(cliente=None):
    """pip install -r requirements-seguir.txt, em segundo plano.

    POR QUE NAO VAI NO requirements.txt: o atualizador DESFAZ a atualizacao
    inteira se o pip falhar. Com o OpenCV la, uma internet ruim ou uma versao
    de Python sem pacote travaria a atualizacao de TODOS os PCs — inclusive a
    do PC do som, que leva a luz. Aqui, falhar so deixa o seguir desligado,
    com o motivo na tela, e a proxima partida da ponte tenta de novo."""
    print("[seguir] instalando o OpenCV (so na primeira vez)...")
    try:
        saida = subprocess.run(
            [sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "-q",
             "-r", os.path.join(RAIZ, "requirements-seguir.txt")],
            capture_output=True, text=True, timeout=900)
        ok = saida.returncode == 0
        detalhe = (saida.stderr or saida.stdout or "").strip().splitlines()[-1:] if not ok else []
    except Exception as erro:
        ok, detalhe = False, [str(erro)]
    _instalando_opencv["rodando"] = False
    if not ok:
        motivo = "não consegui instalar o reconhecimento de pessoas ({}). Tento de novo quando a ponte reiniciar.".format(
            (detalhe[0] if detalhe else "erro desconhecido")[:160])
        _pecas["seguir_motivo_instalacao"] = motivo
        _pecas["seguir_motivo"] = motivo
        print("[seguir] " + motivo)
        return
    import importlib
    importlib.invalidate_caches()
    print("[seguir] OpenCV instalado")
    _montar_seguir(cliente)


# -- atualizacao ---------------------------------------------------------------

def _endereco_de_atualizacao():
    return ((_config.get("atualizacao") or {}).get("url")
            or (_config.get("web") or {}).get("url") or mod_atualizar.ENDERECO_PADRAO)


def _perguntar_a_versao():
    try:
        dela = mod_atualizar.consultar(_endereco_de_atualizacao())
        _atualizacao["la"] = dela["versao"]
        if isinstance(dela.get("arquivos"), dict):
            _atualizacao["faltam"] = mod_versao.diferentes(RAIZ, dela["arquivos"])
            if not _atualizacao["faltam"]:
                # Em dia: este PC passa a se apresentar com a versao da web,
                # mesmo que a pasta dele tenha mais coisa que o projeto.
                _atualizacao["aqui"] = dela["versao"]
        else:
            _atualizacao["faltam"] = None
        _atualizacao["erro"] = None
    except Exception as erro:
        _atualizacao["erro"] = type(erro).__name__
    _atualizacao["em"] = time.time()


@app.post("/api/atualizacao/conferir")
def atualizacao_conferir():
    """O botao 'Procurar atualizacao' do menu Mais: pergunta agora, em vez de
    esperar a proxima volta."""
    _perguntar_a_versao()
    return jsonify(_retrato_da_atualizacao())


def _vigiar_atualizacao():
    """De 2 em 2 minutos pergunta a versao web se ha projeto mais novo. So
    PERGUNTA: quem decide trazer e uma pessoa, pelo botao. (Eram 10 minutos;
    quem acabou de saber que saiu uma versao nao quer esperar tanto.)"""
    try:
        _atualizacao["aqui"] = mod_versao.calcular(RAIZ)
        # A impressao do codigo NESTA partida: so muda quando a Ponte religa
        # com outro codigo. E por ela que o painel sabe que deve recarregar.
        _atualizacao["codigo"] = _atualizacao["aqui"]
    except Exception as erro:
        _atualizacao["erro"] = str(erro)[:120]
        return
    # Chegou ate aqui e ficou no ar: a versao nova, se era nova, presta.
    threading.Timer(60.0, mod_atualizar.confirmar, args=(RAIZ,)).start()
    time.sleep(15)
    while True:
        _perguntar_a_versao()
        time.sleep(120)


@app.get("/api/atualizacao")
def atualizacao_retrato():
    return jsonify(_retrato_da_atualizacao())


@app.post("/api/painel/atualizar")
def painel_atualizar():
    """Traz o projeto novo e religa a ponte. A ponte some por alguns segundos:
    por isso e um botao, e nunca acontece sozinho com o PC ja ligado."""
    if _atualizacao["aplicando"]:
        return jsonify({"erro": "a atualização já está em andamento"}), 409
    if not os.environ.get("PONTE_INICIADA_PELO_LANCADOR"):
        return jsonify({"erro": "esta ponte foi aberta do jeito antigo e não sabe se religar. "
                                "Feche a janela preta e abra pelo atalho Ponte do Culto."}), 409
    if not _tranca_de_cue.acquire(blocking=False):
        return jsonify({"erro": "uma ação do culto está rodando. Espere e tente de novo."}), 409
    _tranca_de_cue.release()
    # Atualizar reinicia a Ponte: nunca com gravacao ou transmissao no ar, nem
    # com o culto marcado como em andamento no painel do operador.
    with _tranca_estado:
        obs_agora = _estado.get("obs") or {}
    if obs_agora.get("gravando") or obs_agora.get("transmitindo"):
        return jsonify({"erro": "o OBS está gravando ou transmitindo. Atualize depois do culto."}), 409
    if _estado_do_culto.retrato()["estado"] == "culto":
        return jsonify({"erro": "o culto está em andamento. Atualize depois de encerrar."}), 409
    _atualizacao["aplicando"] = True
    _atualizacao["aplicando_desde"] = time.time()
    _atualizacao["erro"] = None

    def trabalhar():
        try:
            feito = mod_atualizar.aplicar(_endereco_de_atualizacao(), RAIZ)
            print("  [atualizacao] {} -> {}. Religando a ponte...".format(feito["de"], feito["para"]))
            time.sleep(1.0)
            os._exit(42)       # o iniciar.py entende 42 como "suba de novo"
        except Exception as erro:
            _atualizacao["erro"] = str(erro)[:160]
            _atualizacao["aplicando"] = False
            _anotar("Atualização", False, str(erro)[:160], "local")

    threading.Thread(target=trabalhar, daemon=True).start()
    return jsonify({"ok": True})


def _vigiar_youtube():
    """O titulo, o link e quem pode assistir. O YouTube cobra por consulta,
    entao isto roda de 2 em 2 minutos, ou logo depois de alguem mexer."""
    while True:
        if _yt_painel["pedir"] or time.time() - _yt_painel["em"] > 120:
            _yt_painel["pedir"] = False
            dados = None
            try:
                for cid, canal in (_contexto.get("youtube") or {}).items():
                    retrato = _retrato_canal(cid, canal)
                    if retrato.get("transmissao"):
                        t = retrato["transmissao"]
                        dados = {"titulo": t.get("titulo"), "link": t.get("link"),
                                 "publica": t.get("privacidade") == "public",
                                 "estado": t.get("estado"),
                                 "assistindo": None, "saude": None,
                                 "lido_em": time.strftime("%H:%M")}
                        if t.get("estado") == "active":
                            # Duas consultas a mais, so com a transmissao no
                            # ar. Falhar aqui nao pode apagar titulo e link.
                            try:
                                dados["assistindo"] = canal["cliente"].espectadores(t["id"])
                            except Exception:
                                pass
                            try:
                                if t.get("chave_presa"):
                                    dados["saude"] = canal["cliente"].saude_do_envio(t["chave_presa"])
                            except Exception:
                                pass
                        break
            except Exception:
                dados = _yt_painel["dados"]
            _yt_painel.update({"dados": dados, "em": time.time()})
        time.sleep(5)



# =============================================================================
#  PAINEL DO OPERADOR (/operador) — P0 do redesenho
#
#  Convive com o painel ao vivo (/) e o antigo (/painel-antigo), que seguem
#  iguais: se este falhar no culto, a equipe volta para eles.
#
#  O que muda aqui, de proposito:
#    * trocar de momento NAO mexe em equipamento (so o contexto da tela);
#      aplicar as acoes do momento e outro pedido, com a lista do que faz;
#    * a camera do OBS vai direto ao ar ou para a previa, como o operador
#      escolher na tela;
#    * a luz nao apaga ao encerrar o culto;
#    * so o proprio PC comanda (operador.permitir acrescenta enderecos), e a
#      versao web nao repassa nada disto.
# =============================================================================
CAMINHO_OPERADOR = os.path.join(DADOS, "_operador.json")
_estado_do_culto = mod_operador.EstadoDoCulto(CAMINHO_OPERADOR)
_escrever_como_antes("avisos", ensure_ascii=False, indent=1)
_avisos = mod_avisos.Avisos(os.path.join(DADOS, "_avisos.json"), documento=_doc("avisos"))
_canal = {"valor": None}
_tranca_canal = threading.Lock()


def _conf_operador():
    return _config.get("operador") or {}


# Pessoas e aparelhos pareados: o documento `pessoas` da Base (pela porta);
# codigos, ultimo uso e intervencao ficam em este-pc/acesso.json.
_acesso = mod_acesso.Acesso(os.path.join(DADOS, "_aparelhos.json"), documento=_doc("pessoas"))


def _e_local():
    return mod_operador.origem_permitida(request.remote_addr, _conf_operador().get("permitir"))


def _autor():
    return getattr(g, "autor", None) or "operador"


def _barrar_operador(escrita):
    """None quando pode; senao a resposta de recusa. Guarda em g.autor quem
    pediu (vai para o historico)."""
    local = _e_local()
    aparelho = None if local else _acesso.quem(request.cookies.get(mod_acesso.COOKIE))
    if not local and aparelho is None:
        return jsonify({"erro": "Este aparelho não está autorizado. No PC da projeção, gere um código em "
                                "Configurações › Aparelhos e digite-o em /parear.", "nao_autorizado": True}), 403
    # Um formulario de outro site nao consegue mandar este cabecalho sem
    # pedir licenca ao navegador antes (CORS). E o que barra o CSRF.
    if escrita and request.headers.get("X-Ponte-Operador") != "1":
        return jsonify({"erro": "pedido sem a marca do painel do operador"}), 403
    if escrita and not local and not _acesso.pode_comandar(aparelho):
        texto = {"acompanhar": "este aparelho só acompanha",
                 "pc": "este é outro PC da Ponte: ele grava pela Base, mas não comanda. Para comandar, "
                       "pareie o navegador como operador"}.get(
                     aparelho["perfil"], "a intervenção do supervisor não está liberada no PC da projeção")
        return jsonify({"erro": texto, "so_acompanha": True}), 403
    g.autor = "PC da projeção" if local else "{} ({})".format(aparelho["nome"], aparelho["perfil"])
    g.local = local
    return None


def _pode_ao_vivo():
    """PC da projecao ou aparelho pareado como operador, tecnico ou dono
    (Celular, PC do som). Supervisor, quem so acompanha e outro PC da Ponte
    nao mexem nas luzes de verdade."""
    if _e_local():
        return True
    aparelho = _acesso.quem(request.cookies.get(mod_acesso.COOKIE))
    return bool(aparelho and aparelho["perfil"] in mod_acesso.COMANDAM)


def _barrar_nao_local():
    if not _e_local():
        return jsonify({"erro": "isso só pode ser feito no PC da projeção"}), 403
    if request.method == "POST" and request.headers.get("X-Ponte-Operador") != "1":
        return jsonify({"erro": "pedido sem a marca do painel do operador"}), 403
    return None


# -- Base da igreja e registro (Alicerce, passo A) -------------------------------
# A Base anda AO LADO dos arquivos de hoje: o programa continua lendo os
# arquivos; a Base acompanha, prova que gera o mesmo config e viaja para os
# outros PCs e para a web. Nada daqui pode derrubar a Ponte: toda falha vai
# para o registro e a Ponte segue.

_registro = mod_registro.Registro(os.path.join(DADOS, "registro"))
_base = None            # ponte.base.Base deste PC, ou None (desligada ou sem pacote)
_importador = None      # so no principal: leva os arquivos de hoje para a Base
_copia = None           # so nos secundarios: busca a Base no principal
_conferencia = {"em": None, "diferencas": []}
_ultimo_autor = {"quem": None, "em": 0.0}
_registro_ligado = {"sim": False}
_POSTO_DO_PAPEL = {"holyrics": "Projeção", "transmissao": "Transmissão", "som": "Som e luz"}
_ESCRITAS = ("POST", "PUT", "PATCH", "DELETE")


def _quem_pediu():
    """Quem fez o pedido em andamento, no formato do diario da Base."""
    import urllib.parse
    maquina = request.headers.get("X-Ponte-Maquina")
    if maquina:
        aparelho = urllib.parse.unquote(maquina)[:60]
    elif _e_local():
        aparelho = "este PC"
    elif getattr(g, "autor", None):
        aparelho = g.autor
    else:
        pareado = _acesso.quem(request.cookies.get(mod_acesso.COOKIE))
        aparelho = pareado["nome"] if pareado else "sem identificação"
    papel = request.headers.get("X-Ponte-Papel") if maquina else _maquina["papel"]
    return {"pessoa": None, "aparelho": aparelho, "posto": _POSTO_DO_PAPEL.get(papel)}


def _quem_da_gravacao():
    """O autor de uma gravacao pela porta: quem fez o pedido em andamento, ou
    a propria Ponte (um laco, a partida)."""
    if has_request_context():
        try:
            return _quem_pediu()
        except Exception:      # noqa: BLE001
            pass
    return {"pessoa": None, "aparelho": "a própria Ponte", "posto": _POSTO_DO_PAPEL.get(_maquina.get("papel"))}


def _ligar_porta(principal, encaminhar=None):
    if _porta_base is None:
        return
    _porta_base.ligar(_base, principal, valendo=_maquina.get("base_valendo") or (),
                 arquivo=_maquina.get("base_arquivo") or (), encaminhar=encaminhar,
                 quem_agora=_quem_da_gravacao)


def _autor_recente():
    """O autor do ultimo pedido de escrita, se terminou ha menos de 10 s: e a
    ele que o importador atribui a mudanca que acabou de ver num arquivo."""
    if _ultimo_autor["quem"] is not None and time.time() - _ultimo_autor["em"] < 10:
        return _ultimo_autor["quem"]
    return None


@app.before_request
def _marcar_inicio_do_pedido():
    g.inicio_do_pedido = time.time()
    return None


@app.after_request
def _anotar_comando(resposta):
    """Todo pedido de escrita vira uma linha no registro, com quem pediu. A
    conversa entre os PCs (X-Ponte-Maquina) so entra quando da erro."""
    if request.method not in _ESCRITAS:
        return resposta
    try:
        quem = _quem_pediu()
        if resposta.status_code < 400:
            _ultimo_autor.update(quem=quem, em=time.time())
        if not request.headers.get("X-Ponte-Maquina") or resposta.status_code >= 500:
            inicio = getattr(g, "inicio_do_pedido", None)
            _registro.anotar("comando", origem="rota", quem=quem["aparelho"], rota=request.path,
                             metodo=request.method, resultado=resposta.status_code,
                             ms=int((time.time() - inicio) * 1000) if inicio else None)
    except Exception:      # noqa: BLE001 — o registro nunca muda a resposta
        pass
    return resposta


def _anotar_excecao(_remetente, exception=None, **_extra):
    try:
        _registro.erro("erro na rota {}".format(request.path), exception, origem="rota")
    except Exception:      # noqa: BLE001
        pass


def _ligar_registro():
    """Partida, parada e erros (das rotas e das linhas de fundo) vao para o
    registro em arquivo. Chamado uma vez, na partida."""
    if _registro_ligado["sim"]:
        return
    _registro_ligado["sim"] = True
    try:
        from flask import got_request_exception
        got_request_exception.connect(_anotar_excecao, app)
    except Exception as erro:      # noqa: BLE001
        print("[aviso] erros das rotas fora do registro: {}".format(erro))
    anterior = threading.excepthook

    def _gancho(args):
        try:
            _registro.erro("erro numa linha de fundo", args.exc_value,
                           origem=getattr(args.thread, "name", None) or "linha")
        except Exception:      # noqa: BLE001
            pass
        anterior(args)

    threading.excepthook = _gancho
    import atexit
    def _anotar_parada():
        try:
            _registro.anotar("parada")
        except Exception:      # noqa: BLE001
            pass

    atexit.register(_anotar_parada)
    try:
        versao = mod_versao.calcular(RAIZ)
    except Exception:      # noqa: BLE001
        versao = None
    _registro.anotar("partida", versao=versao, papel=_maquina["papel"], maquina=_maquina["nome"],
                     simulacao=SIMULAR, base=bool(_maquina.get("base", True)))


def _conferir_base():
    """A prova do passo A: o config que a Base gera e o que sai dos arquivos.
    So os caminhos que diferem vao para o registro, nunca o valor."""
    try:
        with open(CAMINHO_CONFIG, "r", encoding="utf-8") as arq:
            lido = yaml.safe_load(arq) or {}
        hoje = _derivar_config(lido, _ajustes.atuais(), _cadastro_ativo(avisar=False))
        diferencas = mod_base_conferir.comparar(hoje, mod_base_conferir.como_config(_base, _derivar_config))
    except Exception as erro:      # noqa: BLE001
        _registro.erro("conferência da Base falhou", erro, origem="base")
        return None
    _conferencia.update(em=time.time(), diferencas=diferencas)
    _registro.anotar("conferência da Base", origem="base", total=len(diferencas), diferencas=diferencas[:50])
    if diferencas:
        print("  [base] a Base difere da configuração em {} caminho(s): veja o registro".format(len(diferencas)))
    return diferencas


def _buscar_base(rev, id_da_base, marca=None):
    """A copia da Base no principal (so o que mudou depois de `rev`). `marca`
    (a da revisao daqui) deixa o principal ver se esta copia divergiu."""
    import urllib.parse
    token = mod_base_copia.ler_token(DADOS)
    cabecalhos = {"Cookie": "{}={}".format(mod_acesso.COOKIE, token)} if token else None
    consulta = {"rev": int(rev or 0), "id": id_da_base or ""}
    if marca:
        consulta["marca"] = marca
    caminho = "/api/base/desde?" + urllib.parse.urlencode(consulta)
    return _pedir_ao_principal("GET", caminho, timeout=15.0, cabecalhos=cabecalhos)


def _guardar_antes_do_instalador(destinos, exceto):
    """Copia os arquivos que a Base do instalador vai trocar para
    antes-da-base/instalador-<quando>/: num secundario, e numa nova tentativa
    do principal (a pasta do dia de guardar_originais ja existia). A pasta,
    ou None sem nada a copiar. Falha sobe: sem a copia, nada e trocado."""
    import secrets
    import shutil
    pasta = os.path.join(DADOS, "antes-da-base", "instalador-" + time.strftime("%Y-%m-%d-%H%M%S"))
    if os.path.exists(pasta):
        pasta += "-" + secrets.token_hex(2)
    copiados = []
    for doc in mod_base.CATALOGO:
        if doc.destino not in destinos or "*" in doc.origem or doc.nome in exceto:
            continue
        origem = os.path.join(DADOS, *doc.origem.split("/"))
        if not os.path.isfile(origem):
            continue
        destino = os.path.join(pasta, *doc.origem.split("/"))
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        shutil.copy2(origem, destino)
        copiados.append(doc.origem)
    if not copiados:
        return None
    _registro.anotar("arquivos guardados antes da Base do instalador", origem="base", pasta=pasta,
                     arquivos=copiados)
    return pasta


def _receber_base_do_instalador():
    """PC novo: o instalador da web deixa a Base da igreja em
    _do_instalador/base.json (sem segredos, fora do principal). Com a Base
    daqui ainda na revisao 0, ela vale: os arquivos de antes vao para
    antes-da-base/ e dao lugar aos da igreja, menos o config.yaml e o
    chegada.yaml (YAML escritos a mao, com comentarios: o cofre ja os
    entrega). Depois o importador confere os arquivos, e o exemplo do pacote
    nao volta a Base.

    Num secundario com `pessoas` no modo arquivo, o _aparelhos.json fica: e a
    lista deste PC, e uma copia da do principal nao veria as revogacoes de
    depois.

    Falha com o pacote legivel: anota, deixa o arquivo para a proxima partida
    (mesma revisao: tenta de novo) e a excecao sobe, para o _ligar_base parar
    antes do importador, que levaria o exemplo do pacote de volta a Base."""
    caminho = os.path.join(DADOS, "_do_instalador", "base.json")
    if _base is None or not os.path.isfile(caminho):
        return
    principal = _maquina["principal"] is None
    try:
        with open(caminho, "r", encoding="utf-8") as arq:
            pacote = json.load(arq)
        do_pacote = (str(pacote["id"]), int(pacote["rev"]))
    except Exception as erro:      # noqa: BLE001
        _registro.erro("Base do instalador não abre", erro, origem="base")
        return
    if _base.rev() != 0 and (_base.id(), _base.rev()) != do_pacote:
        # Este PC ja tem a sua Base: a do instalador ficou para tras, e
        # no principal leva os segredos. Sai daqui.
        try:
            os.remove(caminho)
        except OSError:
            pass
        _registro.anotar("Base do instalador ignorada: este PC já tem a Base", origem="base",
                         rev=_base.rev(), rev_do_instalador=do_pacote[1])
        return
    try:
        if _porta_base is None:
            raise RuntimeError("porta da Base desligada")
        _base.aplicar_de_fora(pacote)
        exceto = set(mod_base_porta.SO_ARQUIVO)
        if not principal and _porta_base.modo("pessoas") != "base":
            exceto.add("pessoas")
        guardados = None
        if principal:
            importador = mod_base_importar.Importador(_base, DADOS, caminhos={"config.yaml": CAMINHO_CONFIG},
                                                      registrar=_registro.anotar)
            guardados = importador.guardar_originais()
        if guardados is None:
            _guardar_antes_do_instalador(("base", "segredos") if principal else ("base",), exceto)
        feitos = _porta_base.materializar(sobrescrever=True, exceto=tuple(sorted(exceto)))
        # Quem ja leu o exemplo ao subir le de novo (os modulos com ao_mudar).
        _porta_base.avisar(feitos)
        if principal:
            importador.importar_tudo()
    except Exception as erro:      # noqa: BLE001
        _registro.erro("Base do instalador não aplicada", erro, origem="base")
        print("  [aviso] Base do instalador não aplicada: {}".format(erro))
        raise
    _registro.anotar("Base recebida do instalador", origem="base", rev=_base.rev(), documentos=len(feitos))
    print("  [base] Base da igreja recebida do instalador: revisão {}".format(_base.rev()))
    try:
        os.remove(caminho)
    except OSError as erro:
        _registro.anotar("arquivo da Base do instalador não apagado", nivel="aviso", origem="base",
                         erro=type(erro).__name__)


_ligando_a_base = {"valor": False}


def _reler_da_base():
    """Os objetos criados antes de a Base ligar (beam, avisos, preparadas,
    ajustes...) leram o arquivo. Os documentos que valem pela Base sao lidos
    de novo; quem ja tem o mesmo conteudo nao muda nada. Com tudo no modo
    arquivo, nao faz nada."""
    if _porta_base is not None:
        _porta_base.avisar(sorted(nome for nome, modo in _porta_base.modos().items() if modo == "base"))


def _ligar_base(lacos=True):
    """Ver _ligar_base_deste_pc. Enquanto liga, o estudio de som nao reinicia:
    na partida ele sobe depois, ja com o config certo."""
    _ligando_a_base["valor"] = True
    try:
        _ligar_base_deste_pc(lacos)
    finally:
        _ligando_a_base["valor"] = False


def _ligar_base_deste_pc(lacos):
    """Liga a Base deste PC. No principal: guarda os originais, importa os
    arquivos, confere com o config e passa a acompanha-los. Num secundario:
    busca a copia no principal. `lacos=False` (testes) nao liga as linhas
    de fundo."""
    global _base, _importador, _copia
    if mod_base is None or not _maquina.get("base", True):
        _base = None
        _ligar_porta(_maquina["principal"] is None)
        _registro.anotar("Base da igreja desligada neste PC", origem="base")
        return
    try:
        _base = mod_base.Base(os.path.join(DADOS, "base"),
                              avisar=lambda texto: _registro.anotar("aviso da Base", nivel="aviso",
                                                                    origem="base", detalhe=texto))
        _ligar_porta(_maquina["principal"] is None)
        _receber_base_do_instalador()
        if _maquina["principal"] is None:
            _importador = mod_base_importar.Importador(
                _base, DADOS, caminhos={"config.yaml": CAMINHO_CONFIG},
                autor_recente=_autor_recente, registrar=_registro.anotar, porta=_porta_base)
            _importador.guardar_originais()
            feito = _importador.importar_tudo()
            _registro.anotar("Base importada", origem="base", rev=_base.rev(),
                             documentos=len(feito.get("importados") or []),
                             falhas=sorted((feito.get("falhas") or {}).keys()))
            _reler_da_base()
            _conferir_base()
            if lacos:
                _importador.comecar()
            print("  [base] Base da igreja em paralelo: revisão {}".format(_base.rev()))
        else:
            _copia = mod_base_copia.Copia(_base, _buscar_base, registrar=_registro.anotar)
            # Passo B: o que uma tela grava aqui no modo base vai ao principal.
            _ligar_porta(False, encaminhar=mod_base_copia.Encaminhador(
                _pedir_ao_principal, _copia, lambda: mod_base_copia.ler_token(DADOS)))
            _reler_da_base()
            if lacos:
                _copia.comecar()
            print("  [base] cópia da Base buscada no principal")
    except Exception as erro:      # noqa: BLE001
        _registro.erro("a Base da igreja não ligou", erro, origem="base")
        print("  [aviso] Base da igreja desligada: {}".format(erro))
        if _base is None:
            _ligar_porta(_maquina["principal"] is None)


def _vigiar_equipamentos():
    """Principal: cada equipamento que cai ou volta vira uma linha no registro.
    A primeira leitura so guarda o estado."""
    antes = None
    while True:
        try:
            agora = {item["nome"]: (item["estado"], item.get("detalhe") or "") for item in _sistemas_do_painel()}
            if antes is not None:
                for nome, (estado, detalhe) in agora.items():
                    de = antes.get(nome, (None, ""))[0]
                    if de != estado:
                        _registro.anotar("equipamento", origem="ponte", nome=nome, de=de, para=estado,
                                         detalhe=detalhe)
            antes = agora
        except Exception:      # noqa: BLE001 — some na proxima volta
            pass
        time.sleep(5)


def _barrar_base():
    """Estado e copia da Base: o proprio PC ou um aparelho pareado."""
    if _e_local() or _acesso.quem(request.cookies.get(mod_acesso.COOKIE)) is not None:
        return None
    return jsonify({"erro": "pareie este aparelho para ver a Base da igreja", "nao_autorizado": True}), 403


@app.get("/api/base/estado")
def api_base_estado():
    barrado = _barrar_base()
    if barrado:
        return barrado
    if _base is None:
        return jsonify({"ligada": False})
    try:
        retrato = {"ligada": True, "id": _base.id(), "rev": _base.rev(), "documentos": sorted(_base.nomes()),
                   "falhas": ((_importador.retrato() or {}).get("falhas") if _importador else None) or {},
                   "diferencas": _conferencia["diferencas"], "conferida_em": _conferencia["em"],
                   "modos": _porta_base.modos() if _porta_base is not None else {}}
        if _copia is not None:
            retrato["copia"] = _copia.retrato()
    except Exception as erro:      # noqa: BLE001
        _registro.erro("estado da Base falhou", erro, origem="base")
        return jsonify({"ligada": True, "erro": "a Base não respondeu"}), 500
    return jsonify(retrato)


@app.get("/api/base/desde")
def api_base_desde():
    """O principal entrega aos secundarios o que mudou na Base. Sem segredos.
    Com `marca`, a copia que divergiu recebe tudo com "divergiu": true
    (ponte/base/copia.py, pacote_desde)."""
    barrado = _barrar_base()
    if barrado:
        return barrado
    if _base is None or _maquina["principal"] is not None:
        return jsonify({"erro": "a Base está desligada neste PC"}), 404
    try:
        rev = max(0, int(request.args.get("rev") or 0))
    except ValueError:
        return jsonify({"erro": "revisão inválida"}), 400
    return jsonify(mod_base_copia.pacote_desde(_base, rev, de_id=request.args.get("id") or None,
                                               marca=request.args.get("marca") or None))


@app.get("/api/base/historico")
def api_base_historico():
    """As ultimas `n` linhas do diario (1 a 500). Segredo nunca tem valor."""
    barrado = _barrar_base()
    if barrado:
        return barrado
    if _base is None:
        return jsonify({"erro": "a Base está desligada neste PC"}), 404
    try:
        n = min(500, max(1, int(request.args.get("n") or 50)))
    except ValueError:
        return jsonify({"erro": "número de linhas inválido"}), 400
    return jsonify({"rev": _base.rev(), "revisoes": _base.revisoes(desde=max(0, _base.rev() - n), limite=n)})


@app.post("/api/base/desfazer")
def api_base_desfazer():
    """Desfaz uma revisao: uma revisao nova com o valor de antes. So no
    principal e so do proprio PC (verificar_base.py --desfazer)."""
    if not _e_local():
        return jsonify({"erro": "desfazer só no próprio PC principal"}), 403
    if _base is None or _maquina["principal"] is not None:
        return jsonify({"erro": "desfazer só no PC principal, com a Base ligada"}), 409
    corpo = request.get_json(silent=True) or {}
    rev = corpo.get("rev")
    if not isinstance(rev, int) or isinstance(rev, bool):
        return jsonify({"erro": "diga qual revisão desfazer"}), 400
    try:
        nova = _base.desfazer(rev, _quem_pediu())
    except mod_base.ErroDaBase as erro:
        return jsonify({"erro": str(erro)}), 400
    _registro.anotar("desfazer na Base", origem="base", rev=rev, nova=nova, quem=_quem_pediu())
    return jsonify({"ok": True, "rev": nova})


_tranca_de_gravar_de_fora = threading.Lock()


def _texto_do_autor(valor):
    """Um campo do autor que veio de outro PC: texto de ate 60 letras, ou None."""
    if isinstance(valor, bool) or not isinstance(valor, (str, int, float)):
        return None
    return str(valor).strip()[:60] or None


@app.post("/api/base/gravar")
def api_base_gravar():
    """Um PC secundario grava pela Base do principal (Encaminhador, em
    ponte/base/copia.py). Ele manda so o que mudou, e as mudancas entram
    sobre a versao atual daqui: duas pessoas salvando o mesmo documento em
    PCs diferentes ficam as duas (uma lista e trocada inteira). So um
    aparelho pareado com o perfil pc."""
    if _base is None or _porta_base is None or _maquina["principal"] is not None:
        return jsonify({"erro": "só o PC principal, com a Base ligada, grava pela Base"}), 409
    aparelho = _acesso.quem(request.cookies.get(mod_acesso.COOKIE))
    if aparelho is None or aparelho.get("perfil") != "pc":
        return jsonify({"erro": "só um PC pareado como PC grava pela Base"}), 403
    from ponte.base import catalogo as _catalogo
    from ponte.base import formas as _formas
    corpo = request.get_json(silent=True)
    nome = corpo.get("documento") if isinstance(corpo, dict) else None
    if not isinstance(nome, str) or _catalogo.documento(nome) is None:
        return jsonify({"erro": "documento desconhecido"}), 400
    if _porta_base.modo(nome) != "base":
        return jsonify({"erro": "esse documento ainda vale pelo arquivo no PC principal"}), 409
    if _catalogo.documento(nome).onde != "todos":
        # Um secundario nunca tem esse documento no modo base: ele e do posto.
        return jsonify({"erro": "esse documento só se grava no próprio PC principal"}), 409
    try:
        mudancas = _formas.de_json(corpo.get("mudancas"))
        de_fora = _formas.de_json(corpo.get("quem"))
    except (TypeError, ValueError):
        return jsonify({"erro": "mudanças inválidas"}), 400
    if not isinstance(mudancas, list) or not all(
            isinstance(m, dict) and isinstance(m.get("caminho", []), list) for m in mudancas):
        return jsonify({"erro": "mudanças inválidas"}), 400
    de_fora = de_fora if isinstance(de_fora, dict) else {}
    quem = {campo: _texto_do_autor(de_fora.get(campo)) for campo in ("pessoa", "aparelho", "posto")}
    quem["via"] = aparelho["nome"]
    with _tranca_de_gravar_de_fora:
        try:
            novo = _formas.aplicar(_porta_base.ler(nome), mudancas)
        except (TypeError, ValueError, KeyError, IndexError):
            return jsonify({"erro": "mudanças inválidas"}), 400
        try:
            rev = _porta_base.gravar(nome, novo, quem)
        except mod_base.ErroDaBase as erro:
            return jsonify({"erro": str(erro)}), 400
    if rev is None:
        rev = _base.rev()
    _registro.anotar("gravação de outro PC", origem="base", documento=nome, rev=rev, via=aparelho["nome"],
                     quem=quem, rev_da_copia=corpo.get("rev_da_copia"))
    return jsonify({"ok": True, "rev": rev})


def _barrar_calibracao():
    """Calibrar e andar no palco com o celular: PC da projecao ou aparelho
    pareado como operador. A sessao (ponte/calibracao.py) para sozinha e
    devolve a cena de antes se o aparelho sumir (sem batimento)."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    if not _pode_ao_vivo():
        return jsonify({"erro": "calibrar só no PC da projeção ou num aparelho pareado como operador"}), 403
    return None


def _pode_calibrar():
    return _pode_ao_vivo()


@app.get("/configuracoes")
def pagina_configuracoes():
    return send_from_directory(RAIZ, "configuracoes.html")


@app.get("/api/configuracoes")
def api_configuracoes():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    ordem = _ordem_agora()
    return jsonify({"campos": mod_ajustes.descrever(_config_base["valor"], _ajustes.atuais()),
                    "equipamentos": _estado_dos_equipamentos(),
                    "versoes": _ajustes.versoes()[:15], "pode_mudar": bool(getattr(g, "local", False)),
                    "momentos": [{"id": m["id"], "nome": m["nome"]} for m in (ordem.get("momentos") or [])],
                    "tipos": list(mod_ajustes.TIPOS_DE_MOMENTO),
                    "cenas_obs": list(((_estado.get("obs") or {}).get("cenas")) or []),
                    "cenas_luz": _cenas_luz_do_culto(_cenas_usadas_nos_momentos(ordem)),
                    "acoes_atuais": {m["id"]: _acoes_atuais_do_momento(m["id"]) for m in (ordem.get("momentos") or [])}})


def _cenas_usadas_nos_momentos(ordem):
    usadas = set()
    for m in ordem.get("momentos") or []:
        for p in _acoes_atuais_do_momento(m["id"])["passos_tela"] or []:
            if isinstance(p, dict) and p.get("tipo") == "luz" and p.get("cena"):
                usadas.add(str(p["cena"]))
    return usadas


def _acoes_atuais_do_momento(ident):
    cue = _cues_por_id.get(ident) or {}
    tela, perdidos = mod_ajustes.tela_da_cue(cue.get("passos"))
    return {"resumo": _resumo_do_momento(cue), "da_tela": bool(cue.get("_da_tela")),
            "passos_tela": tela, "nao_traduzidos": perdidos}


def _reindexar_cues():
    """As acoes dos momentos mudaram pela tela: o motor de cues passa a usar
    as novas na proxima vez que alguem PEDIR (nada roda aqui)."""
    global _cues_por_id
    _cues_por_id = indexar_cues(_config)


def _estado_dos_equipamentos():
    """Como cada conexao esta AGORA (para a tela de configuracoes)."""
    with _tranca_estado:
        obs, holy = _estado.get("obs"), _estado.get("holyrics")
    conf = _config
    luz_cliente = _contexto.get("luzes")
    visto = _luz_vista.get("em")
    fonte = _pecas.get("repertorio")
    cultos = None
    if isinstance(fonte, mod_repertorio.FonteCultos):
        try:
            cultos = fonte.estado()
        except Exception:
            cultos = None
    return {
        "obs": {"ligado": bool((conf.get("obs") or {}).get("ativo")), "responde": obs is not None,
                "cenas": len((obs or {}).get("cenas") or [])},
        "holyrics": {"ligado": bool((conf.get("holyrics") or {}).get("ativo")), "responde": holy is not None},
        "luz": {"driver": str((conf.get("luzes") or {}).get("driver") or "nenhum"),
                "pc_do_som_busca": bool(visto and time.time() - visto < 12) if hasattr(luz_cliente, "retrato") else None,
                "descricao": luz_cliente.descrever() if luz_cliente is not None else "desligada"},
        "youtube": [{"id": cid, "nome": c["nome"], "autorizado": bool(c["cliente"].autorizado())}
                    for cid, c in (_contexto.get("youtube") or {}).items()],
        "cultos": {"fonte": str((conf.get("repertorio") or {}).get("fonte") or "local"), "estado": cultos},
        "pasta_imagens": _pasta_imagens(),
        "pode_reabrir": bool(os.environ.get("PONTE_INICIADA_PELO_LANCADOR")),
    }


@app.get("/api/configuracoes/chaves-youtube")
def api_configuracoes_chaves():
    """As chaves de transmissao de um canal, SEM o valor (para escolher numa lista)."""
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    canal = (_contexto.get("youtube") or {}).get(request.args.get("canal") or "")
    if canal is None or not canal["cliente"].autorizado():
        return jsonify({"chaves": [], "erro": "canal não autorizado neste PC (tela YouTube)"})
    try:
        return jsonify({"chaves": [{"id": k["id"], "nome": k.get("nome") or k["id"]} for k in canal["cliente"].chaves()]})
    except Exception as erro:
        return jsonify({"chaves": [], "erro": "o YouTube não respondeu: " + str(erro)[:80]})


@app.post("/api/ponte/reabrir")
def api_ponte_reabrir():
    """Fecha e abre a Ponte (para valer uma conexao nova). Nunca com gravacao
    ou transmissao no ar, nem com o culto em andamento."""
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    if not os.environ.get("PONTE_INICIADA_PELO_LANCADOR"):
        return jsonify({"erro": "esta Ponte foi aberta do jeito antigo e não sabe se reabrir: feche a janela preta e abra pelo atalho"}), 409
    with _tranca_estado:
        obs_agora = _estado.get("obs") or {}
    if obs_agora.get("gravando") or obs_agora.get("transmitindo"):
        return jsonify({"erro": "o OBS está gravando ou transmitindo: reabra depois"}), 409
    if _estado_do_culto.retrato()["estado"] == "culto":
        return jsonify({"erro": "o culto está em andamento: reabra depois"}), 409
    if not (request.get_json(silent=True) or {}).get("confirmado"):
        return jsonify({"erro": "a Ponte fecha e abre de novo (uns 10 segundos)", "confirmar": True}), 409
    _anotar("Ponte reaberta pela tela de configurações", True, "", "PC da projeção")

    def sair():
        time.sleep(1.0)
        os._exit(42)           # o iniciar.py entende 42 como "suba de novo"
    threading.Thread(target=sair, daemon=True).start()
    return jsonify({"ok": True})


def _refazer_config_com_ajustes(novos=None):
    """O _config de novo com os ajustes (`novos`, ou os de agora): depois de
    salvar na tela de Configuracoes e quando a Base muda os ajustes (um
    desfazer, a edicao a mao levada pelo importador)."""
    global _config
    if novos is None and not _config_base["valor"]:
        return      # aviso da Base antes de a Ponte carregar o config
    som_antes = copy.deepcopy(_config.get("som") or {})
    _config = mod_ajustes.aplicar(_config_base["valor"], _ajustes.atuais() if novos is None else novos)
    _reindexar_cues()
    if not _ligando_a_base["valor"]:
        _som_reaplicar(som_antes)


def _ajustes_de_fora():
    """O _ajustes.json ou os ajustes da Base mudaram sem passar pela tela."""
    _ajustes.recarregar()
    _refazer_config_com_ajustes()


@app.post("/api/configuracoes")
def api_configuracoes_salvar():
    global _config
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    if _estado_do_culto.retrato()["estado"] == "culto" and not (request.get_json(silent=True) or {}).get("durante_culto"):
        return jsonify({"erro": "o culto está em andamento: salve depois, ou confirme que quer mudar agora",
                        "confirmar": True, "durante_culto": True}), 409
    dados = request.get_json(silent=True) or {}
    if not isinstance(dados.get("mudancas") or {}, dict):
        return jsonify({"erro": "pedido inválido"}), 400
    limpos, erros = _ajustes.validar(dados.get("mudancas") or {})
    if erros:
        return jsonify({"erro": "alguns valores não valem", "campos": erros}), 400
    sensiveis = [c for c in limpos if mod_ajustes.CAMPOS[c][4]]
    if sensiveis and not dados.get("confirmado"):
        return jsonify({"erro": "estas mudanças mexem em acesso ou no acervo: confirme",
                        "confirmar": True, "sensiveis": sensiveis}), 409
    try:
        novos = _ajustes.salvar(limpos)
    except ValueError as erro:      # modo base: a Base recusou e nada foi gravado
        return jsonify({"erro": str(erro)}), 400
    _refazer_config_com_ajustes(novos)
    _anotar("Configurações salvas", True, ", ".join(sorted(limpos)) or "nada mudou", _autor() if hasattr(g, "autor") else "PC da projeção")
    return jsonify({"ok": True, "campos": mod_ajustes.descrever(_config_base["valor"], novos)})


@app.post("/api/configuracoes/restaurar")
def api_configuracoes_restaurar():
    global _config
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    try:
        novos = _ajustes.restaurar(str((request.get_json(silent=True) or {}).get("versao") or ""))
    except (ValueError, OSError) as erro:
        return jsonify({"erro": "não consegui voltar a essa versão: " + str(erro)[:80]}), 400
    som_antes = copy.deepcopy(_config.get("som") or {})
    _config = mod_ajustes.aplicar(_config_base["valor"], novos)
    _reindexar_cues()
    _som_reaplicar(som_antes)
    _anotar("Configurações restauradas", True, "", "PC da projeção")
    return jsonify({"ok": True})


_fiel = mod_templo_fiel.Fiel(os.path.join(DADOS, "templo", "fiel.json"))
# O modelo sempre com a calibracao do salao por cima (ponte/templo_fiel_rotas.py).
_templo = mod_templo_fiel_rotas.ComCalibracao(mod_templo.Repositorio(os.path.join(DADOS, "templo"), lambda: _config,
                                                                       _doc("templo")),
                                               _fiel, lambda: _unidades_moveis(), lambda: _apres_luzes_templo())


@app.get("/templo")
def pagina_templo():
    return send_from_directory(RAIZ, "templo.html")


@app.get("/templo.js")
def templo_js():
    return send_from_directory(RAIZ, "templo.js")


@app.get("/api/templo")
def api_templo():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    _semear_modelo_da_igreja()
    rascunho = _templo.rascunho()
    luz = {}
    looks, grupos = _contexto.get("looks") or {}, _config.get("grupos_de_luz") or {}
    cena = _luz_ajuste.get("cena") or _luz_escolhida.get("cena")
    if cena and cena in looks:
        for item in mod_repertorio.cores_da_cena(looks[cena], grupos):
            luz[item["grupo"]] = item["cor"]
    return jsonify({"ativo": _templo.ativo(), "rascunho": rascunho, "tem_rascunho": _templo.tem_rascunho(),
                    "problemas": mod_templo.validar(rascunho), "avisos": mod_templo.avisos(rascunho),
                    "atualizacao": _retrato_da_atualizacao(),
                    "calibrando": _sessao_calibracao().ativa(), "versoes": _templo.versoes()[:20],
                    "pode_mudar": bool(getattr(g, "local", False)),
                    "pode_ao_vivo": _pode_ao_vivo(),
                    "virtual": {"cena": cena, "cor_por_grupo": luz},
                    "beam": _beam_resumo(),
                    "cores_salvas": _cores_salvas(),
                    "marcas_palco": _afins_por_vinculo(),
                    "estudio": {"real": _estudio_real(), "ate": _estudio["real_ate"] or None, "percurso": _percurso.get("id")},
                    "cenas_luz": sorted(str(n) for n in looks if str(n) != "apagar"),
                    # Os grupos do config (cortina, teto, barra...): a mesa edita a
                    # cena por eles. `no_modelo` so quando o modelo tem um grupo com
                    # o MESMO id: o desenho pinta o grupo inteiro, sem dizer qual
                    # endereco e qual aparelho.
                    "grupos_luz": [dict(c, no_modelo=c["id"] if any(x.get("id") == c["id"] for x in rascunho.get("grupos") or []) else None)
                                   for c in mod_luz_ajustes.capacidades(grupos)],
                    "cenas_meta": _cenas_meta(),
                    "movimentos": [{"id": m["id"], "nome": m["nome"]} for m in
                                   ((_contexto.get("movimento").catalogo() if _contexto.get("movimento") else []))
                                   if not m["perigoso"]],
                    "catalogo": {"elementos": list(mod_templo.TIPOS_DE_ELEMENTO), "capacidades": list(mod_templo.CAPACIDADES),
                                 "categorias": list(mod_templo.CATEGORIAS)}})


# Cores salvas da Mesa de luz (19/12/2026): as cores feitas no "Outra cor"
# ganham nome e ficam na paleta de todos os grupos. Ficam neste PC.
_COR_HEX = re.compile(r"^#[0-9a-f]{6}$")


def _cores_salvas():
    lido = _ler_doc("cores_salvas", os.path.join(DADOS, "_cores_salvas.json"))
    return [{"hex": str(c["hex"]).lower(), "nome": str(c.get("nome") or "")[:24]}
            for c in (lido if isinstance(lido, list) else [])
            if isinstance(c, dict) and _COR_HEX.match(str(c.get("hex") or "").lower())][:24]


@app.post("/api/templo/cores")
def api_templo_cores():
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    dados = request.get_json(silent=True)
    dados = dados if isinstance(dados, dict) else {}
    hexa = str(dados.get("hex") or "").strip().lower()
    if not _COR_HEX.match(hexa):
        return jsonify({"erro": "cor inválida"}), 400
    cores = [c for c in _cores_salvas() if c["hex"] != hexa]
    acao = dados.get("acao")
    if acao == "salvar":
        nome = " ".join(str(dados.get("nome") or "").split())[:24]
        antes = int(dados["antes"]) if isinstance(dados.get("antes"), int) else len(cores)
        if len(cores) >= 24:
            return jsonify({"erro": "chegou ao limite de 24 cores: apague alguma antes"}), 409
        cores.insert(max(0, min(len(cores), antes)), {"hex": hexa, "nome": nome})
    elif acao != "apagar":
        return jsonify({"erro": "não sei fazer isso"}), 400
    try:
        _gravar_doc("cores_salvas", os.path.join(DADOS, "_cores_salvas.json"), cores)
    except _FALHA_AO_GRAVAR as erro:
        return jsonify({"erro": "não deu para gravar: {}".format(erro)}), 500
    return jsonify({"ok": True, "cores_salvas": cores})


@app.post("/api/templo/<oque>")
def api_templo_mudar(oque):
    """Mexer no MODELO nunca manda luz: so grava arquivo."""
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    try:
        if oque in ("rascunho", "importar") and not mod_templo.forma_valida(dados.get("modelo")):
            return jsonify({"erro": "arquivo de modelo inválido (estrutura)"}), 400
        if oque == "rascunho":
            problemas = _templo.salvar_rascunho(dados.get("modelo") or {})
            return jsonify({"ok": True, "problemas": problemas})
        if oque == "importar":
            problemas, levados = _templo.importar_mesclando(dados.get("modelo"))
            _anotar("Modelo do templo importado (rascunho)", True, "{} problemas, {} dado(s) preservado(s)".format(len(problemas), len(levados)), _autor())
            return jsonify({"ok": True, "problemas": problemas, "preservados": levados})
        if oque == "descartar":
            _templo.descartar_rascunho()
            return jsonify({"ok": True})
        if oque == "ativar":
            if not dados.get("confirmado"):
                return jsonify({"erro": "ativar substitui o modelo em uso (a versão atual fica guardada)", "confirmar": True}), 409
            novo = _templo.ativar()
            _anotar("Modelo do templo ativado", True, "versão {}".format(novo["versao"]), _autor())
            return jsonify({"ok": True, "versao": novo["versao"]})
        if oque == "versao":
            return jsonify({"ok": True, "problemas": _templo.versao_para_rascunho(dados.get("versao"))})
        if oque == "duplicar":
            modelo = mod_templo.duplicar_equipamento(_templo.rascunho(), str(dados.get("id") or ""), str(dados.get("novo_id") or ""))
            return jsonify({"ok": True, "problemas": _templo.salvar_rascunho(modelo)})
        if oque == "remover":
            modelo = mod_templo.remover_equipamento(_templo.rascunho(), str(dados.get("id") or ""), bool(dados.get("apagar_vinculo")))
            return jsonify({"ok": True, "problemas": _templo.salvar_rascunho(modelo)})
    except mod_templo.ErroModelo as erro:
        return jsonify({"erro": str(erro)}), 400
    return jsonify({"erro": "não sei fazer isso"}), 400


def _semear_modelo_da_igreja():
    """Depois de uma atualizacao, o desenho da igreja (modelos/) aparece
    sozinho como RASCUNHO no /templo. So quando o PC ainda usa o modelo
    provisorio e nao ha rascunho em edicao; nunca vira ativo sozinho.
    Uma marca (sha do arquivo) impede reimportar o que alguem descartou;
    uma versao nova do modelo e oferecida de novo."""
    caminho = os.path.join(RAIZ, "modelos", "templo-paraiso.json")
    marca = os.path.join(DADOS, "templo", "_modelo_da_igreja.txt")
    try:
        with open(caminho, "rb") as arq:
            bruto = arq.read()
    except OSError:
        return False
    sha = hashlib.sha256(bruto).hexdigest()[:16]
    try:
        with open(marca, "r", encoding="utf-8") as arq:
            if arq.read().strip() == sha:
                return False
    except OSError:
        pass
    ativo = _templo.ativo()
    if _templo.tem_rascunho() or not (ativo.get("provisorio") and ativo.get("id") == "templo"):
        return False
    try:
        problemas, _ = _templo.importar_mesclando(json.loads(bruto.decode("utf-8")))
    except (ValueError, mod_templo.ErroModelo):
        return False
    try:
        os.makedirs(os.path.dirname(marca), exist_ok=True)
        with open(marca, "w", encoding="utf-8") as arq:
            arq.write(sha)
    except OSError:
        pass
    _anotar("Modelo da igreja posto no rascunho do templo", not problemas, "veio com a atualização; ative em /templo", "ponte")
    return True


@app.get("/api/templo/modelo-da-igreja")
def api_templo_modelo_da_igreja():
    """O desenho da Igreja Paraiso que vem com a Ponte (modelos/), para a
    tela importar como RASCUNHO com um toque. So le."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        with open(os.path.join(RAIZ, "modelos", "templo-paraiso.json"), "r", encoding="utf-8") as arq:
            return jsonify(json.load(arq))
    except (OSError, ValueError):
        return jsonify({"erro": "o modelo da igreja não veio com esta Ponte"}), 404


@app.get("/api/templo/cena/<nome>")
def api_templo_cena(nome):
    """Uma cena salva lida pelo modelo, para DESENHAR (miniaturas e prévia).
    So le: nada vai para as luzes."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    look = (_contexto.get("looks") or {}).get(nome)
    if look is None:
        return jsonify({"erro": "cena desconhecida"}), 404
    modelo = _templo.rascunho() if request.args.get("modelo") != "ativo" else _templo.ativo()
    meta = _cenas_meta().get(nome) or {}
    return jsonify({"cena": nome, "estado": mod_luz_virtual.estado_do_quadro(modelo, look),
                    "grupos": mod_luz_ajustes.ler(look, _config.get("grupos_de_luz") or {}),
                    "intencoes": meta.get("intencoes") or {}, "movimento": meta.get("movimento") or "",
                    "beam": mod_beam.pedido_de_cena(meta.get("beam"))})


@app.post("/api/templo/virtual")
def api_templo_virtual():
    """Intencoes da tela -> estado virtual (com pares e conflitos), sem enviar."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    try:
        return jsonify({"estado": mod_luz_virtual.estado(_templo.rascunho(), dados.get("intencoes") or {})})
    except mod_luz_virtual.ErroConflito as erro:
        return jsonify({"erro": str(erro), "conflito": True}), 409


# -- calibracao assistida (/calibrar) ------------------------------------------------
#
# A sessao (ponte/calibracao.py) guarda o quadro de antes NO SERVIDOR e o
# devolve sozinha em cancelamento, erro, perda de contato ou fim do prazo.
_calibracao = {"sessao": None}
CAMINHO_MEDICOES = os.path.join(DADOS, "templo", "calibracao.json")


def _enderecos_moveis():
    """Os enderecos de cabeca movel que o CONFIG conhece (grupos_de_luz com
    pan e tilt). E a unica fonte de endereco da calibracao: nada inventado."""
    saida = []
    for nome, g in (_config.get("grupos_de_luz") or {}).items():
        if isinstance(g, dict) and isinstance(g.get("pan"), int) and isinstance(g.get("tilt"), int):
            # Para VER o feixe ao calibrar: obturador aberto e a paleta em branco.
            acender = {}
            if isinstance(g.get("obturador"), int) and isinstance(g.get("aberto"), int):
                acender[g["obturador"]] = g["aberto"]
            for c in (g.get("paleta") or g.get("cores") or []):
                if isinstance(c, int):
                    acender[c] = 255
            if isinstance(g.get("brilho"), int):
                acender[g["brilho"]] = 255
            for b in g.get("bases") or []:
                if isinstance(b, int):
                    saida.append({"endereco": b, "pan": g["pan"], "tilt": g["tilt"], "grupo": str(nome), "acender": acender,
                                  "universo": int((_config.get("luzes") or {}).get("universo") or 1)})
    return saida


def _bloqueio_da_calibracao():
    if _contexto.get("luzes") is None:
        return "a luz está desligada neste PC"
    if _estado_do_culto.retrato()["estado"] == "culto":
        return "o culto está em andamento: calibre só fora do culto"
    with _tranca_estado:
        obs = dict(_estado.get("obs") or {})
    if obs.get("gravando") or obs.get("transmitindo"):
        return "há gravação ou transmissão no ar"
    return None


def _origem_da_calibracao():
    driver = str((_config.get("luzes") or {}).get("driver") or "nenhum")
    return "simulado" if SIMULAR or _config.get("_isolado") or driver == "nenhum" else "real"


def _parar_movimento_para_calibrar():
    _parar_percurso()
    motor = _contexto.get("movimento")
    if motor is not None:
        for f in (lambda: motor.definir_estudio(None), lambda: motor.escolher(None)):
            try:
                f()
            except Exception:
                pass
    _seguir_cede()
    _estudio["real_ate"] = 0.0


def _sessao_calibracao():
    if _calibracao["sessao"] is None:
        _calibracao["sessao"] = mod_calibracao.Sessao({
            "aplicar": lambda canais: _contexto["luzes"].aplicar(canais),
            "quadro_atual": _quadro_no_ar,
            "parar_movimento": _parar_movimento_para_calibrar,
            "bloqueio": _bloqueio_da_calibracao,
            "origem": _origem_da_calibracao,
            "enderecos": _enderecos_moveis,
            "anotar": lambda t, ok, d: _anotar(t, ok, d, "calibração"),
        })
    return _calibracao["sessao"]


def _medicoes():
    return mod_calibracao.Medicoes(CAMINHO_MEDICOES, documento=_doc("templo_calibracao"))


@app.get("/calibrar/palco")
def pagina_calibrar():
    # 19/12/2026: a calibracao simples (3 marcas por par). Desde 20/12/2026 o
    # /calibrar e o do salao inteiro (ponte/templo_fiel_rotas.py); o assistente
    # completo do modelo do templo continua em /calibrar/avancado.
    return send_from_directory(RAIZ, "calibrar-palco.html")


@app.get("/calibrar.js")
def calibrar_js():
    return send_from_directory(RAIZ, "calibrar.js")


@app.get("/templo-render.js")
def templo_render_js():
    return send_from_directory(RAIZ, "templo-render.js")


@app.get("/templo.css")
def templo_css():
    return send_from_directory(RAIZ, "templo.css")


@app.get("/api/calibracao")
def api_calibracao():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    _semear_modelo_da_igreja()
    modelo = _templo.rascunho()
    med = _medicoes().ler()
    tipos = {t["id"]: t for t in modelo.get("tipos_de_equipamento") or []}
    cabecas = [{"id": e["id"], "nome": e.get("nome") or e["id"], "x": e.get("x"), "y": e.get("y"), "z": e.get("z"),
                "par": e.get("par"), "vinculo": e.get("vinculo"), "estado": mod_geometria_luz.estado(e.get("calibracao")),
                "posicao_estimada": bool(e.get("posicao_estimada")),
                "avisos": mod_calibracao.avisos_dos_pontos((med["pontos"].get(e["id"]) or []), e.get("unidades_por_volta"))}
               for e in modelo.get("equipamentos") or []
               if "pan_tilt" in ((tipos.get(e.get("tipo")) or {}).get("capacidades") or [])]
    _, previa = mod_calibracao.aplicar_no_modelo(modelo, med, _enderecos_moveis())
    # O desenho ja sabe o endereco de cada cabeca: o passo 1 vem pronto, e so
    # se refaz o que alguem quiser corrigir.
    ends = {v.get("id"): v.get("endereco") for v in modelo.get("vinculos") or []}
    moveis = {e["endereco"] for e in _enderecos_moveis()}
    marcadas = {c for p in med["pares"].values() for c in p.get("cabecas") or []}
    for c in cabecas:
        fim = ends.get(c["vinculo"])
        if fim in moveis and str(fim) not in med["pares"] and c["id"] not in marcadas:
            med["pares"][str(fim)] = {"cabecas": [c["id"]], "mesmo_lado": True, "origem": "modelo"}
    return jsonify({"sessao": _sessao_calibracao().retrato(), "medicoes": med, "enderecos": _enderecos_moveis(),
                    "cabecas": cabecas, "previa": previa, "bloqueio": _bloqueio_da_calibracao(),
                    "origem": _origem_da_calibracao(), "pode_mudar": _pode_calibrar(),
                    "modelo": {"dimensoes": modelo.get("dimensoes"), "elementos": modelo.get("elementos"),
                               "equipamentos": modelo.get("equipamentos"), "grupos": modelo.get("grupos"),
                               "tipos_de_equipamento": modelo.get("tipos_de_equipamento"), "vinculos": modelo.get("vinculos")}})


@app.get("/api/calibracao/exportar")
def api_calibracao_exportar():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    resposta = jsonify(_medicoes().ler())
    resposta.headers["Content-Disposition"] = "attachment; filename=calibracao-{}.json".format(time.strftime("%Y%m%d-%H%M"))
    return resposta


@app.post("/api/calibracao/<acao>")
def api_calibracao_acao(acao):
    """PC local ou celular do operador (importar so no PC local). Mexer na luz
    so com a sessao aberta."""
    barrado = _barrar_nao_local() if acao == "importar" else _barrar_calibracao()
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    sessao = _sessao_calibracao()
    try:
        if acao == "iniciar":
            return jsonify(sessao.iniciar(dados.get("confirmacoes") or {}, dados.get("cerca")))
        if acao == "terminar":
            sessao.terminar(str(dados.get("motivo") or "terminada pela tela")[:60])
            return jsonify(sessao.retrato())
        if acao == "batimento":
            return jsonify(sessao.batimento())
        if acao == "parar":
            return jsonify(sessao.parar())
        if acao == "mover":
            return jsonify(sessao.mover(dados.get("endereco"), dados.get("dpan") or 0, dados.get("dtilt") or 0, dados.get("id_comando")))
        if acao == "ir":
            return jsonify(sessao.ir_para(dados.get("endereco"), dados.get("pan"), dados.get("tilt"), dados.get("id_comando")))
        if acao == "balancar":
            return jsonify(sessao.balancar(dados.get("endereco"), dados.get("id_comando")))
        if acao == "registrar":
            tipo = str(dados.get("tipo") or "")
            corpo = dict(dados.get("medida") or {})
            origem = "simulado"
            if tipo in ("ponto", "validacao"):
                # O pan/tilt de um ponto vem da POSICAO ATUAL da sessao (o que a
                # luz esta fazendo), nunca de um numero digitado na tela.
                retrato = sessao.retrato()
                if not retrato.get("ativa"):
                    return jsonify({"erro": "abra a calibração e mire antes de gravar o ponto"}), 409
                pos = retrato["posicoes"].get(str(int(corpo.get("endereco"))))
                if pos is None:
                    return jsonify({"erro": "endereço que não está na calibração"}), 400
                corpo.update(pos)
                origem = retrato["origem"]
            elif tipo in ("par", "volta", "faixa"):
                retrato = sessao.retrato()
                origem = retrato.get("origem") if retrato.get("ativa") else "manual"
            else:
                origem = "manual"
            return jsonify({"ok": True, "medicoes": _medicoes().registrar(tipo, corpo, origem)})
        if acao == "importar":
            return jsonify({"ok": True, "medicoes": _medicoes().importar(dados.get("dados"))})
        if acao == "aplicar_rascunho":
            modelo, relatorio = mod_calibracao.aplicar_no_modelo(_templo.rascunho(), _medicoes().ler(), _enderecos_moveis())
            problemas = _templo.salvar_rascunho(modelo)
            _anotar("Calibração levada ao rascunho do templo", not problemas, "; ".join(relatorio)[:160], _autor())
            return jsonify({"ok": True, "relatorio": relatorio, "problemas": problemas})
    except mod_calibracao.ErroCalibracao as erro:
        return jsonify({"erro": str(erro)}), 409
    except (TypeError, ValueError) as erro:
        return jsonify({"erro": "pedido inválido: " + str(erro)[:80]}), 400
    return jsonify({"erro": "não sei fazer isso"}), 400


# -- estudio de luz sobre o modelo (prévia virtual por padrao) ---------------------
_estudio = {"real_ate": 0.0}
CAMINHO_CENAS_META = os.path.join(DADOS, "_cenas_meta.json")
ESTUDIO_REAL_MINUTOS = 30


def _cenas_meta():
    return _ler_doc("cenas_meta", CAMINHO_CENAS_META) or {}


def _quadro_no_ar():
    cliente = _contexto.get("luzes")
    if cliente is not None and hasattr(cliente, "retrato"):
        try:
            return {int(c): int(v) for c, v in (cliente.retrato().get("canais") or {}).items()}
        except Exception:
            pass
    cena = _luz_escolhida.get("cena")
    # O quadro do ultimo ajuste so vale se a cena ainda e a mesma (uma cue,
    # o painel antigo ou o condutor podem ter trocado a luz depois).
    if _luz_ajuste.get("quadro") and _luz_ajuste.get("cena") == cena:
        return dict(_luz_ajuste["quadro"])
    return dict((_contexto.get("looks") or {}).get(cena) or {}) if cena else None


def _estudio_real():
    return time.time() < _estudio["real_ate"]


# -- percurso tocando no palco (so no modo real, so refletor calibrado) ------------
#
# Regras (achados da revisao de 29/11):
#   * o percurso so escreve os canais de pan/tilt dos refletores dele, nunca o
#     quadro inteiro (nao desfaz cena, apagao nem ajuste de ninguem);
#   * QUALQUER outra escrita na luz para o percurso ANTES de escrever (a guarda
#     fica no proprio cliente de luz: cues, painel antigo, /api/luz/*, seguir);
#   * parar espera a thread terminar; a thread so limpa o registro se ainda
#     for o dela.
_percurso = {"parar": None, "id": None, "thread": None}
_tranca_percurso = threading.Lock()
PERCURSO_MAX_S = 600
PERCURSO_HZ = 10.0


def _parar_percurso():
    with _tranca_percurso:
        evento, thread = _percurso.get("parar"), _percurso.get("thread")
        if evento is not None:
            evento.set()
        _percurso.update({"parar": None, "id": None, "thread": None})
    if thread is not None and thread is not threading.current_thread():
        thread.join(timeout=0.5)


def _guardar_luz_do_percurso(cliente):
    """Envolve o aplicar() do cliente de luz: quem nao e o percurso, para o
    percurso antes de escrever. Instalado uma vez, quando um percurso comeca."""
    if cliente is None or getattr(cliente, "_guarda_percurso", False):
        return
    original = cliente.aplicar

    def aplicar(canais):
        if _percurso.get("thread") is not threading.current_thread():
            if _percurso.get("parar") is not None:
                _parar_percurso()
        return original(canais)

    cliente.aplicar = aplicar
    cliente._aplicar_do_percurso = original
    cliente._guarda_percurso = True


def _ponto_do_percurso(pontos, fracao):
    t = (fracao % 1.0) * (len(pontos) - 1)
    i = min(len(pontos) - 2, int(t))
    f = t - i
    return {"x": pontos[i]["x"] + (pontos[i + 1]["x"] - pontos[i]["x"]) * f,
            "y": pontos[i]["y"] + (pontos[i + 1]["y"] - pontos[i]["y"]) * f}


def _tocar_percurso(percurso, modelo, parar):
    inicio = time.time()
    duracao = float(percurso.get("segundos") or 8)
    canais_pos = mod_adaptador_luz.canais_de_posicao(modelo, percurso["equipamentos"])
    cliente = _contexto.get("luzes")
    try:
        while time.time() - inicio < PERCURSO_MAX_S and _estudio_real():
            alvo = _ponto_do_percurso(percurso["pontos"], (time.time() - inicio) / duracao)
            quadro, _avisos = mod_adaptador_luz.quadro(modelo, {}, {e: {"alvo": alvo} for e in percurso["equipamentos"]})
            so_posicao = {c: quadro[c] for c in canais_pos}
            with _tranca_percurso:
                if parar.is_set():
                    break
                cliente.aplicar(so_posicao)
            if parar.wait(1.0 / PERCURSO_HZ):
                break
    except Exception as erro:
        _anotar("Percurso parou", False, str(erro)[:120], "ponte")
    finally:
        with _tranca_percurso:
            if _percurso.get("parar") is parar:
                _percurso.update({"parar": None, "id": None, "thread": None})


def _quadro_da_mesa(dados, exigir_validada=False):
    """O quadro da cena da mesa: cena de partida (ou tudo apagado), mais os
    ajustes por grupo do config, mais as intencoes do modelo. Usado pelo
    Salvar e pelo ao vivo, para o palco mostrar exatamente o que sera salvo.
    Devolve (canais, avisos, erro)."""
    base = str(dados.get("base") or "")
    # do_zero: cena nova a partir de tudo apagado (nunca do quadro no ar).
    look = {} if dados.get("do_zero") else ((_contexto.get("looks") or {}).get(base) if base else _quadro_no_ar())
    if look is None:
        return None, None, "escolha a cena de partida"
    try:
        ajustes = dados.get("ajustes") or {}
        if not isinstance(ajustes, dict):
            raise TypeError("ajustes precisa ser um objeto")
        grupos = _config.get("grupos_de_luz") or {}
        if ajustes:
            look = mod_luz_ajustes.quadro(look, grupos, mod_luz_ajustes.completar(look, grupos, ajustes))
        canais, avisos = mod_adaptador_luz.quadro(_templo.ativo(), look, dados.get("intencoes") or {}, exigir_validada=exigir_validada)
    except (mod_adaptador_luz.ErroAdaptador, mod_luz_ajustes.ErroAjuste, TypeError, ValueError, AttributeError) as erro:
        return None, None, "pedido inválido: " + str(erro)[:120]
    return canais, avisos, None


@app.post("/api/templo/estudio/<oque>")
def api_templo_estudio(oque):
    """O estudio desenha por padrao (prévia virtual). Mandar para as luzes de
    verdade e um modo EXPLICITO, confirmado, com prazo, so do PC local; no
    culto em andamento pede outra confirmacao. Comeca do quadro no ar, nunca
    de um quadro vazio. Ao vivo e teste de cabecas tambem do aparelho pareado
    como operador (17/12/2026); salvar a cena tambem (19/12/2026: editar as
    cenas do teatro pelo celular); calibrar, so no PC local."""
    if oque in ("real", "aplicar", "ao-vivo", "percurso", "salvar-cena") and _pode_ao_vivo():
        barrado = _barrar_operador(True)
    else:
        barrado = _barrar_nao_local()
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    # Um emissor por vez: com a calibracao aberta, o estudio nao manda nada
    # (desligar o modo real e parar o percurso continuam valendo).
    if (oque in ("aplicar", "ao-vivo") or (oque == "real" and dados.get("ligar")) or (oque == "percurso" and dados.get("acao") != "parar")) \
            and _sessao_calibracao().ativa():
        return jsonify({"erro": "a calibração está aberta: termine-a antes (um emissor por vez)"}), 409
    if oque == "percurso":
        if dados.get("acao") == "parar":
            _parar_percurso()
            return jsonify({"ok": True})
        if not _estudio_real():
            return jsonify({"erro": "o modo real está desligado: o percurso só roda no desenho"}), 409
        modelo = _templo.ativo()
        pc = next((p for p in modelo.get("percursos") or [] if p.get("id") == dados.get("id")), None)
        if pc is None:
            return jsonify({"erro": "percurso desconhecido (ative o rascunho antes)"}), 404
        por_id = {e["id"]: e for e in modelo.get("equipamentos") or []}
        sem = [por_id.get(e, {}).get("nome", e) for e in pc.get("equipamentos") or []
               if mod_geometria_luz.estado(por_id.get(e, {}).get("calibracao")) != "validado" or por_id.get(e, {}).get("fixo")]
        if sem:
            return jsonify({"erro": "movimento real só com calibração validada na igreja; falta: " + ", ".join(sem)}), 409
        if _estado_do_culto.retrato()["estado"] == "culto" and not dados.get("durante_culto"):
            return jsonify({"erro": "o culto está em andamento: mover as luzes agora?", "confirmar": True,
                            "durante_culto": True}), 409
        if not mod_adaptador_luz.canais_de_posicao(modelo, pc.get("equipamentos") or []):
            return jsonify({"erro": "esses refletores não têm canais de posição"}), 409
        _parar_percurso()
        _guardar_luz_do_percurso(_contexto.get("luzes"))
        parar = threading.Event()
        thread = threading.Thread(target=_tocar_percurso, args=(pc, modelo, parar), daemon=True)
        with _tranca_percurso:
            _percurso.update({"parar": parar, "id": pc["id"], "thread": thread})
        thread.start()
        _anotar("Percurso no palco: " + str(pc.get("nome") or pc["id"]), True, "até parar (máx. 10 min)", _autor())
        return jsonify({"ok": True, "tocando": pc["id"]})
    if oque == "real":
        ligar = bool(dados.get("ligar"))
        if not ligar:
            _parar_percurso()
        if ligar:
            if not dados.get("confirmado"):
                return jsonify({"erro": "as mudanças do estúdio vão para as luzes de verdade", "confirmar": True}), 409
            if _estado_do_culto.retrato()["estado"] == "culto" and not dados.get("durante_culto"):
                return jsonify({"erro": "o culto está em andamento: mexer nas luzes pelo estúdio agora?",
                                "confirmar": True, "durante_culto": True}), 409
            if _contexto.get("luzes") is None:
                return jsonify({"erro": "a luz está desligada neste PC"}), 400
        _estudio["real_ate"] = time.time() + ESTUDIO_REAL_MINUTOS * 60 if ligar else 0.0
        _anotar("Estúdio de luz: modo real " + ("ligado" if ligar else "desligado"), True, "", _autor())
        return jsonify({"ok": True, "real": _estudio_real(), "ate": _estudio["real_ate"] or None})
    if oque == "aplicar":
        if not _estudio_real():
            return jsonify({"erro": "o modo real está desligado: isto é só prévia"}), 409
        atual = _quadro_no_ar()
        if atual is None:
            return jsonify({"erro": "não sei o que está aceso: escolha uma cena antes"}), 409
        try:
            canais, avisos = mod_adaptador_luz.quadro(_templo.ativo(), atual, dados.get("intencoes") or {}, exigir_validada=True)
        except (mod_adaptador_luz.ErroAdaptador, TypeError, ValueError, AttributeError) as erro:
            return jsonify({"erro": str(erro)[:160]}), 409 if "mesmo controle" in str(erro) else 400
        _contexto["luzes"].aplicar(canais)
        _luz_ajuste.update({"cena": _luz_ajuste.get("cena") or _luz_escolhida.get("cena"), "ajustes": {},
                            "quadro": canais, "estudio": True})
        if _ao_vivo["valor"] is not None:
            _ao_vivo["valor"].luz_mexida()
        return jsonify({"ok": True, "avisos": avisos})
    if oque == "ao-vivo":
        # A cena aberta na mesa, com as mudancas, NO PALCO: o mesmo quadro que
        # o Salvar gravaria. So com o modo real ligado (confirmado, com prazo).
        if not _estudio_real():
            return jsonify({"erro": "ligue o ao vivo antes: isto é só prévia"}), 409
        canais, avisos, erro = _quadro_da_mesa(dados, exigir_validada=True)
        if erro:
            return jsonify({"erro": erro}), 400
        _contexto["luzes"].aplicar(canais)
        if "beam" in dados:
            _beam_pedido(dados.get("beam"))
        base = str(dados.get("base") or "") or None
        _luz_ajuste.update({"cena": base or _luz_ajuste.get("cena") or _luz_escolhida.get("cena"), "ajustes": {},
                            "quadro": canais, "estudio": True})
        if _ao_vivo["valor"] is not None:
            _ao_vivo["valor"].luz_mexida()
        return jsonify({"ok": True, "avisos": avisos})
    if oque == "salvar-cena":
        nome = str(dados.get("nome") or "").strip()
        if nome == "apagar":
            return jsonify({"erro": "\"apagar\" é a cena do apagão: escolha outro nome"}), 400
        canais, avisos, erro = _quadro_da_mesa(dados)
        if erro:
            return jsonify({"erro": erro}), 400
        movimento = str(dados.get("movimento") or "")
        motor = _contexto.get("movimento")
        if movimento and (motor is None or not any(m["id"] == movimento and not m["perigoso"] for m in motor.catalogo())):
            return jsonify({"erro": "movimento desconhecido ou proibido em cena"}), 400
        existe = nome in (_contexto.get("looks") or {})
        if existe and not dados.get("confirmado"):
            return jsonify({"erro": "já existe a cena \"{}\": sobrescrever?".format(nome), "confirmar": True}), 409
        try:
            mod_mesa.salvar_look(nome, {c: v for c, v in canais.items() if v})
        except mod_mesa.ErroMesa as erro:
            return jsonify({"erro": str(erro)}), 400
        _contexto["looks"] = dict(_config.get("looks") or {})
        _contexto["looks"].update(mod_mesa.carregar_looks())
        meta = _cenas_meta()
        # A cena e o quadro (cor e posicao); o meta guarda o que a tela pediu,
        # para reabrir e editar depois (inclusive aparelhos so do desenho).
        intencoes = dados.get("intencoes") if isinstance(dados.get("intencoes"), dict) else {}
        # Uma tela antiga (sem a chave) nao apaga o beam que a cena ja tinha.
        feixe = mod_beam.pedido_de_cena(dados["beam"] if "beam" in dados else (meta.get(nome) or {}).get("beam"))
        if movimento or intencoes or feixe:
            meta[nome] = {k: v for k, v in (("movimento", movimento), ("intencoes", intencoes), ("beam", feixe)) if v}
        else:
            meta.pop(nome, None)
        try:
            _gravar_doc("cenas_meta", CAMINHO_CENAS_META, meta)
        except _FALHA_AO_GRAVAR as erro:
            # O meta que nao grava nao desfaz a cena salva na mesa. No modo
            # base a tela fica sabendo: nada do meta foi gravado.
            if _doc("cenas_meta") is not None and _doc("cenas_meta").modo() == "base":
                return jsonify({"erro": "a cena foi salva, mas o movimento e o beam dela não: {}".format(erro)}), 500
        _anotar("Cena salva no estúdio: " + nome, True, ("sobrescrita" if existe else "nova") + (", movimento " + movimento if movimento else ""), _autor())
        return jsonify({"ok": True, "avisos": avisos})
    if oque == "calibrar":
        modelo = _templo.rascunho()
        equip = next((e for e in modelo.get("equipamentos") or [] if e["id"] == dados.get("id")), None)
        if equip is None:
            return jsonify({"erro": "refletor desconhecido"}), 404
        try:
            pontos = [{k: float(p[k]) for k in ("x", "y", "pan", "tilt")} for p in dados.get("pontos") or []]
            coef = mod_adaptador_luz.calibrar(pontos)
        except (mod_adaptador_luz.ErroAdaptador, KeyError, TypeError, ValueError) as erro:
            return jsonify({"erro": str(erro) or "pontos inválidos"}), 400
        equip["calibracao"] = dict(coef, pontos=pontos)
        problemas = _templo.salvar_rascunho(modelo)
        return jsonify({"ok": True, "erro_max": coef["erro_max"], "problemas": problemas,
                        "nota": "vale depois de ativar o rascunho"})
    return jsonify({"erro": "não sei fazer isso"}), 400


@app.get("/api/templo/exportar")
def api_templo_exportar():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    resposta = jsonify(_templo.exportar())
    resposta.headers["Content-Disposition"] = "attachment; filename=templo-v{}.json".format(_templo.ativo().get("versao", 0))
    return resposta


@app.get("/api/qr")
def api_qr():
    """QR (SVG) de um endereco que a PROPRIA Ponte gera: o link do celular do
    pregador ou do musico, ou a pagina de parear. Nao gera QR de texto
    qualquer. So para quem ja pode ver o painel do operador."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    quem = request.args.get("quem", "")
    endereco = None
    if quem in ("pregador", "musico"):
        if quem == "pregador":
            peca = _pecas.get("palavra")
            codigo = peca.codigo() if peca is not None else None
        else:
            peca = _pecas.get("musico")
            codigo = peca.link.codigo() if peca is not None and hasattr(peca.link, "codigo") else None
        if codigo:
            endereco = "http://{}:{}/{}/{}".format(_ip_da_rede(), _porta["valor"], quem, codigo)
    elif quem == "parear":
        endereco = "http://{}:{}/parear".format(_ip_da_rede(), _porta["valor"])
    if not endereco:
        return jsonify({"erro": "não há link ativo para esse QR"}), 404
    try:
        tamanho = max(60, min(800, int(request.args.get("tamanho") or 220)))
    except ValueError:
        tamanho = 220
    resposta = Response(mod_qr.svg(endereco, tamanho), mimetype="image/svg+xml")
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


@app.get("/guia-impresso")
def pagina_guia_impresso():
    return send_from_directory(RAIZ, "guia-impresso.html")


@app.get("/api/guia-impresso")
def api_guia_impresso():
    """O que vai no papel: a rotina de chegada (chegada.yaml), o depois do
    culto e a contingencia. So leitura; nada de segredo (sem MAC nem
    caminho de script)."""
    try:
        guia = _chegada.retrato()
    except Exception:
        guia = {"ilhas": [], "passos": []}
    passos = [{"ilha": p["ilha"], "titulo": p["titulo"], "frase": p["frase"], "como": p["como"],
               "se_falhar": p.get("se_falhar")} for p in guia.get("passos") or []]
    return jsonify({"ilhas": [{"id": i["id"], "nome": i["nome"], "onde": i.get("onde")} for i in guia.get("ilhas") or []],
                    "passos": passos,
                    "encerramento": [{"titulo": p["titulo"], "como": p.get("como") or ""} for p in mod_encerramento.PADRAO],
                    "igreja": time.strftime("%d/%m/%Y")})


@app.get("/api/historico.csv")
def api_historico_csv():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    import csv
    import io as _io
    dia = request.args.get("dia") or time.strftime("%Y-%m-%d")
    try:
        corpo = _historico_do_culto.do_dia(dia)
    except ValueError:
        return jsonify({"erro": "dia inválido"}), 400
    saida = _io.StringIO()
    w = csv.writer(saida, delimiter=";")
    w.writerow(["hora", "o que", "resultado", "detalhe", "quem", "momento", "estado"])
    for l in corpo["linhas"]:
        w.writerow([l.get("hora"), l.get("titulo"), "ok" if l.get("ok") else "falhou", l.get("detalhe"),
                    l.get("autor"), l.get("momento") or "", l.get("estado") or ""])
    resposta = Response("\ufeff" + saida.getvalue(), mimetype="text/csv")
    resposta.headers["Content-Disposition"] = "attachment; filename=historico-{}.csv".format(dia)
    return resposta


@app.get("/api/luz/usb")
def api_luz_usb():
    """Portas USB/serie deste PC, para identificar a interface USB-DMX."""
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    try:
        return jsonify({"portas": mod_sistema.portas_usb()})
    except RuntimeError as erro:
        return jsonify({"erro": str(erro), "portas": []}), 200


@app.post("/api/treino/zerar")
def api_treino_zerar():
    """So no treino: apaga o estado do treino (lista, historico, culto...)."""
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    if not _config.get("_isolado") or DADOS == RAIZ:
        return jsonify({"erro": "isso só existe no modo treinamento"}), 403
    import shutil as _sh
    for nome in os.listdir(DADOS):
        if nome in ("looks_salvas.yaml", "patch.yaml"):
            continue
        caminho = os.path.join(DADOS, nome)
        try:
            _sh.rmtree(caminho) if os.path.isdir(caminho) else os.remove(caminho)
        except OSError:
            pass
    return jsonify({"ok": True, "texto": "treino zerado: feche e abra o treino de novo"})


@app.get("/historico")
def pagina_historico():
    return send_from_directory(RAIZ, "historico.html")


@app.get("/api/historico")
def api_historico():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    dias = _historico_do_culto.dias()
    dia = request.args.get("dia") or (dias[0] if dias else time.strftime("%Y-%m-%d"))
    try:
        corpo = _historico_do_culto.do_dia(dia)
    except ValueError:
        return jsonify({"erro": "dia inválido"}), 400
    corpo["dias"] = dias[:60]
    return jsonify(corpo)


@app.get("/parear")
def pagina_parear():
    return send_from_directory(RAIZ, "parear.html")


@app.post("/api/parear")
def api_parear():
    dados = request.get_json(silent=True) or {}
    try:
        # `papel` vem do parear_este_pc.py: o posto de um aparelho com o perfil pc.
        token, aparelho = _acesso.parear(dados.get("codigo"), dados.get("nome"), request.remote_addr or "",
                                         posto=_POSTO_DO_PAPEL.get(str(dados.get("papel") or "")))
    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 403
    _anotar("Aparelho pareado: " + aparelho["nome"], True, aparelho["perfil"], "acesso")
    resposta = jsonify({"ok": True, "aparelho": aparelho})
    resposta.set_cookie(mod_acesso.COOKIE, token, max_age=180 * 86400, httponly=True, samesite="Strict")
    return resposta


def _abrir_no_pc(endereco, tocar=False):
    """(ok, texto). Abre um link do Spotify (no aplicativo) ou uma pagina neste
    PC. Com `tocar`, manda a tecla tocar/pausar alguns segundos depois: o
    Spotify abre a playlist parado. So enderecos que a tela de ajustes aceita."""
    from ponte import ajustes as _aj
    endereco = _aj.endereco_para_abrir(endereco)
    if not _aj._ABRIR.match(endereco):
        return False, "endereço não permitido"
    try:
        if sys.platform.startswith("win"):
            os.startfile(endereco)        # noqa: S606 - so spotify: e https:, validados acima
        else:
            import webbrowser
            webbrowser.open(endereco)
    except Exception as erro:
        return False, "não abriu: " + str(erro)[:100]
    if tocar:
        isolado = bool(_config.get("_isolado"))
        threading.Timer(6.0, lambda: mod_sistema.tecla_play_pause(isolado)).start()
        return True, "aberto; a música começa em alguns segundos"
    return True, "aberto"


_biblia = mod_biblia.Biblia()


def _nomes_do_livro(numero):
    livro = mod_operador.LIVROS[int(numero) - 1]
    return livro[1], livro[2]


# -- versao da Biblia no painel (06/12/2026) ---------------------------------------
# As Biblias instaladas no Holyrics (GetBibleVersionsV2; a V1 e reserva) e a
# escolhida, que vai no "version" do ShowVerse. A escolha e o mesmo ajuste de
# Configuracoes > Projecao (operador.versiculo.versao): os dois ficam iguais.
_versoes_biblia = {"lista": None, "em": 0.0}


def _ler_ref_tolerante(texto):
    """ler_referencia, aceitando o nome que o Holyrics da ao versiculo no ar com a
    versao no fim ("João 3:16 (NVI)"): o que vem depois do ultimo numero sai."""
    texto = str(texto or "")[:60]
    return mod_operador.ler_referencia(texto) or mod_operador.ler_referencia(re.sub(r"^(.*\d)\D*$", r"\1", texto))


def _ler_versoes_biblia():
    if _versoes_biblia["lista"] is not None and time.time() - _versoes_biblia["em"] < 300:
        return _versoes_biblia["lista"]
    cliente = _contexto.get("holyrics")
    if cliente is None:
        return []
    cru = []
    for acao in ("GetBibleVersionsV2", "GetBibleVersions"):
        try:
            cru = _desembrulhar(cliente.pedir(acao, {})) or []
        except Exception:
            cru = []
        if cru:
            break
    lista, vistos = [], set()
    for v in cru if isinstance(cru, list) else []:
        if not isinstance(v, dict):
            continue
        ident = str(v.get("version") or v.get("key") or "").strip()
        if not ident or ident.startswith("#") or ident in vistos:
            continue
        vistos.add(ident)
        lingua = v.get("language") if isinstance(v.get("language"), dict) else {}
        lista.append({"id": ident, "titulo": str(v.get("title") or ident),
                      "lingua": str(lingua.get("iso") or ident.split("_")[0])})
    # So as versoes em portugues (13/12/2026: a lista do Holyrics vinha com
    # varios idiomas misturados). Sem nenhuma em portugues, fica a lista toda.
    em_portugues = [x for x in lista if x["lingua"].lower().replace("_", "-").split("-")[0] == "pt"]
    lista = em_portugues or lista
    lista.sort(key=lambda x: x["titulo"].lower())
    _versoes_biblia.update({"lista": lista, "em": time.time()})
    return lista


def _definir_versao_biblia(versao):
    global _config
    limpos, erros = _ajustes.validar({"operador.versiculo.versao": versao})
    if erros:
        raise ValueError("versão inválida")
    novos = _ajustes.salvar(limpos)
    _config = mod_ajustes.aplicar(_config_base["valor"], novos)
    _reindexar_cues()


@app.get("/api/biblia/versoes")
def api_biblia_versoes():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    return jsonify({"versoes": _ler_versoes_biblia(),
                    "atual": str((_conf_operador().get("versiculo") or {}).get("versao") or "")})


@app.get("/api/biblia")
def api_biblia():
    """O versiculo de `ref` (ex.: "Mc 1.31", "Jo 3:16-18") com o anterior e o
    proximo, da Biblia da Ponte. Para o painel ver o que o Holyrics nao conta."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    if not _biblia.existe():
        return jsonify({"erro": "a Bíblia não está nesta Ponte"}), 404
    ref = _ler_ref_tolerante(request.args.get("ref"))
    if ref is None:
        return jsonify({"erro": "não entendi a referência"}), 400
    trecho = _biblia.trecho(ref, _nomes_do_livro)
    if trecho is None:
        return jsonify({"erro": "esse versículo não está na Bíblia da Ponte"}), 404
    resposta = jsonify(trecho)
    resposta.headers["Cache-Control"] = "max-age=3600"
    return resposta


def _agenda_projetor():
    return _pecas.get("agenda_projetor")


@app.get("/api/agenda/telas")
def agenda_telas():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    agenda = _agenda_projetor()
    if agenda is None:
        return jsonify({"erro": "só o PC da projeção abre a agenda no projetor"}), 400
    try:
        return jsonify({"telas": agenda.telas(), **agenda.retrato()})
    except mod_agenda_projetor.ErroAgenda as erro:
        return jsonify({"erro": str(erro)}), 502


@app.post("/api/acesso/celular")
def api_acesso_celular():
    """"Abrir no celular" (06/12/2026): um codigo de pareamento de uso unico,
    ja dentro do endereco do QR. O celular que ler o QR abre /parear, que
    pareia sozinho e vai para o painel. So o PC da projeção gera (como os
    codigos de Configurações › Aparelhos): ninguem da rede se libera sozinho."""
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    perfil = str(dados.get("perfil") or "operador")
    try:
        codigo = _acesso.gerar_codigo(perfil)
    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400
    endereco = "http://{}:{}".format(_ip_da_rede(), _porta["valor"])
    url = "{}/parear?codigo={}".format(endereco, codigo)
    _anotar("Código para celular gerado", True, perfil, "acesso")
    return jsonify({"url": url, "endereco": endereco, "codigo": codigo, "perfil": perfil,
                    "validade_s": mod_acesso.VALIDADE_CODIGO, "qr": mod_qr.svg(url, 260)})


@app.get("/api/aqui/qr")
def aqui_qr():
    """QR do endereco do painel no Wi-Fi da igreja (o mesmo texto que /aqui
    mostra), apontando para /parear da PRINCIPAL. Nao leva codigo: o codigo
    que ja pareia so o PC da projeção gera ("Abrir no celular")."""
    base = _maquina["principal"] or "http://{}:{}".format(_ip_da_rede(), _porta["valor"])
    resposta = Response(mod_qr.svg(base.rstrip("/") + "/parear", 200), mimetype="image/svg+xml")
    resposta.headers["Cache-Control"] = "no-store"
    return resposta


@app.get("/api/acesso")
def api_acesso():
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    return jsonify(_acesso.retrato())


@app.post("/api/acesso/<oque>")
def api_acesso_mudar(oque):
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    if oque == "codigo":
        try:
            codigo = _acesso.gerar_codigo(str(dados.get("perfil") or ""))
        except ValueError as erro:
            return jsonify({"erro": str(erro)}), 400
        return jsonify({"codigo": codigo, "validade_s": mod_acesso.VALIDADE_CODIGO})
    if oque == "revogar":
        ok = _acesso.revogar(str(dados.get("id") or ""))
        _anotar("Aparelho revogado", ok, str(dados.get("id") or ""), "acesso")
        return jsonify({"ok": ok})
    if oque == "intervencao":
        try:
            ate = _acesso.liberar_intervencao(int(dados.get("minutos") or 0))
        except (TypeError, ValueError):
            return jsonify({"erro": "minutos inválidos"}), 400
        _anotar("Intervenção do supervisor " + ("liberada" if ate else "encerrada"), True, "", "acesso")
        return jsonify({"ok": True, "ate": ate or None})
    return jsonify({"erro": "não sei fazer isso"}), 400


@app.get("/operador")
def pagina_operador():
    return send_from_directory(RAIZ, "operador.html")


@app.get("/operador.css")
def operador_css():
    return send_from_directory(RAIZ, "operador.css")


@app.get("/operador.js")
def operador_js():
    return send_from_directory(RAIZ, "operador.js")


@app.get("/letra.js")
def letra_js():
    return send_from_directory(RAIZ, "letra.js")


@app.get("/letra.css")
def letra_css():
    return send_from_directory(RAIZ, "letra.css")


def _momentos_do_operador(ordem):
    lista = []
    for indice, momento in enumerate(ordem.get("momentos") or []):
        cue = _cues_por_id.get(momento["id"]) or {}
        passos = [p for p in (cue.get("passos") or []) if isinstance(p, dict)]
        lista.append({
            "indice": indice, "id": momento["id"], "nome": momento["nome"],
            "tipo": mod_operador.tipo_do_momento(momento["id"], cue, _config),
            "resumo": _resumo_do_momento(cue),
            "acoes": [{"indice": i, "texto": _resumo_do_momento({"passos": [p]}) or "passo " + str(i + 1),
                       "critico": mod_operador.passo_critico(p), "luz": "luzes" in p} for i, p in enumerate(passos)],
        })
    return lista


_TIPO_DO_KIND = {"pre_service": "preparacao", "worship": "louvor", "sermon": "palavra"}


def _acoes_da_cue(cue_id):
    return _acoes_dos_passos((_cues_por_id.get(cue_id) or {}).get("passos"))


def _acoes_dos_passos(passos):
    passos = [p for p in (passos or []) if isinstance(p, dict)]
    return [{"indice": i, "texto": _resumo_do_momento({"passos": [p]}) or "passo " + str(i + 1),
             "critico": mod_operador.passo_critico(p), "luz": "luzes" in p or "movimento" in p}
            for i, p in enumerate(passos)]


def _programacao():
    """A faixa de momentos a partir do ROTEIRO do ChurchManager, quando ha
    (spec §4: identidade estavel do item e tipo vindo do item, nao do nome).
    Cada momento aponta, quando casa, para a cue local que tem as acoes.
    Sem roteiro do ChurchManager: None (a faixa usa a ordem local)."""
    rot = _pecas.get("roteiro")
    ao = _ao_vivo["valor"]
    if rot is None or ao is None or rot.origem != "cultos":
        return None
    itens, atual = rot.itens(), rot.atual()
    saida, atual_prog = [], None
    for idx, item in enumerate(itens):
        if item["tipo"] != "momento":
            continue
        cue = ao._cue_do_item(item)
        kind = mod_operador.sem_acento(item.get("momento") or "").replace(" ", "_")
        tipo = _TIPO_DO_KIND.get(kind)
        if not tipo:
            tipo = (mod_operador.tipo_do_momento(cue, _cues_por_id.get(cue), _config) if cue else
                    mod_operador.tipo_do_momento(mod_operador.sem_acento(item["nome"]).replace(" ", "_"), {}, {}))
        if idx == atual:
            atual_prog = len(saida)
        # Culto montado: o item com `acoes` aponta para a cue dele ("item:<id>"),
        # que o "Ações do momento" e o momento_aplicar entendem. `cue_padrao`
        # e o momento da ordem que casa (so para o ponteiro andar).
        acoes = _acoes_do_item(item)
        montada = mod_culto_montado.cue_do_item(item, acoes) if isinstance(acoes, list) else None
        saida.append({"indice": len(saida), "roteiro": idx, "id": item["id"], "nome": item["nome"], "tipo": tipo,
                      "cue": montada["id"] if montada else cue, "cue_padrao": cue, "montado": montada is not None,
                      "hora": item.get("inicio"),
                      "resumo": _resumo_do_momento(montada or _cues_por_id.get(cue) or {}) if (montada or cue) else "",
                      "acoes": _acoes_dos_passos(montada["passos"]) if montada else (_acoes_da_cue(cue) if cue else [])})
    if atual is not None and atual_prog is None:
        # O item atual e uma musica: vale o momento de antes dela (o louvor).
        antes = [p for p in saida if p["roteiro"] < atual]
        atual_prog = antes[-1]["indice"] if antes else None
    return {"origem": "churchmanager", "itens": saida, "atual": atual_prog}


def _marcar_item_do_roteiro(item_id):
    """Muda o momento pelo roteiro: o ponteiro do roteiro anda e, se o item
    casa com uma cue da ordem local, o ponteiro da ordem tambem (os paineis
    antigos acompanham). Com operador.momento_executa (padrao) a cue roda como
    ao tocar no momento; sem ela, ou sem cue, nada e acionado."""
    prog = _programacao()
    if prog is None:
        return {"erro": "não há roteiro do ChurchManager"}, 409
    alvo = next((p for p in prog["itens"] if p["id"] == item_id), None)
    if alvo is None:
        return {"erro": "esse item não está mais no roteiro"}, 404
    cue = alvo["cue_padrao"] if "cue_padrao" in alvo else alvo.get("cue")
    if alvo.get("montado") and _conf_operador().get("momento_executa", True):
        # Culto montado: as acoes do item no lugar das da cue (docs/api/ponte-acoes.md).
        item = _pecas["roteiro"].item(alvo["roteiro"])
        acoes = _acoes_do_item(item)
        corpo, codigo = _entrar_no_item_montado(item, acoes if isinstance(acoes, list) else [], cue)
        if codigo == 200:
            _pecas["roteiro"].ir(alvo["roteiro"])
        return corpo, codigo
    if cue and cue in _ordem["momentos"]:
        if _conf_operador().get("momento_executa", True):
            corpo, codigo = _entrar_no_momento(cue, None)    # tocar no momento executa (spec 4.1)
        else:
            corpo, codigo = _marcar_momento(cue)
        if codigo != 200:
            return corpo, codigo         # recusado: o roteiro nao anda
        _pecas["roteiro"].ir(alvo["roteiro"])
        if corpo.get("desfazer_ate") is not None:
            return corpo, codigo
    else:
        _pecas["roteiro"].ir(alvo["roteiro"])
    return {"ok": True, "titulo": "Momento: " + alvo["nome"], "detalhe": "nenhum equipamento foi acionado"}, 200


def _cores_das_cenas():
    looks, grupos = _contexto.get("looks") or {}, _config.get("grupos_de_luz") or {}
    saida = {}
    for nome, look in looks.items():
        if str(nome) == "apagar":
            continue
        try:
            saida[str(nome)] = mod_repertorio.cores_da_cena(look, grupos)
        except Exception:
            saida[str(nome)] = []
    return saida


def _retrato_do_operador():
    painel = _retrato_do_painel()
    ordem = painel.get("ordem") or {}
    momentos = _momentos_do_operador(ordem)
    atual = next((m for m in momentos if m["id"] == ordem.get("atual_id")), None)
    try:
        programacao = _programacao()
    except Exception:
        programacao = None
    contexto = atual["tipo"] if atual else "preparacao"
    if programacao and programacao["atual"] is not None:
        contexto = programacao["itens"][programacao["atual"]]["tipo"]
    with _tranca_estado:
        obs = dict(_estado.get("obs") or {})
    conf = _conf_operador()
    with _tranca_canal:
        canal = dict(_canal["valor"]) if _canal["valor"] else None
    return {
        "painel": painel,
        "operador": {
            "culto": _estado_do_culto.retrato(),
            "momentos": momentos,
            "contexto": contexto,
            "programacao": programacao,
            "cenas_obs": [{"id": c, "nome": _nome_de_cena(c), "no_ar": c == obs.get("no_ar"),
                           "previa": c == obs.get("preview") and c != obs.get("no_ar"),
                           "audio": str((conf.get("audio_das_cenas") or {}).get(c) or "")}
                          for c in (obs.get("cenas") or [])],
            "modo_estudio": obs.get("preview") is not None,
            "canal": canal,
            "luz_driver": str((_config.get("luzes") or {}).get("driver") or "nenhum"),
            "lista": _lista_do_culto.retrato(),
            "luz_grupos": mod_luz_ajustes.capacidades(_config.get("grupos_de_luz") or {}),
            # Cor de cada grupo em cada cena salva: as amostras dos botoes e o
            # painel de detalhes da luz (que so MOSTRA, nao manda nada).
            "luz_cores": _cores_das_cenas(),
            "avisos": _avisos.lista(),
            "luz_ajustes": {"cena": _luz_ajuste.get("cena"), "ajustes": _luz_ajuste.get("ajustes") or {},
                            "ajustado": bool(_luz_ajuste.get("ajustes") or _luz_ajuste.get("estudio"))},
            "encerramento": _encerramento.retrato(gravando=bool(obs.get("gravando"))),
            "autor": _autor(),
            "remoto": {"aceita": _remoto_aceita(), "ate": _remoto.get("ate")},
            "so_acompanha": not getattr(g, "local", True) and not _acesso.pode_comandar(
                _acesso.quem(request.cookies.get(mod_acesso.COOKIE))),
            "anterior": _projecao.anterior(),
            "agenda": _agenda_projetor().retrato() if _agenda_projetor() is not None else None,
            "fonte_culto": _resumo_da_fonte_do_culto(),
            "automatico": _retrato_automatico(),
            "pastas_palavra": _pastas_da_palavra(),
            "recado_palco": _recado_no_palco["texto"],
            "luz_fixa": _luz_fixa(),
            "momento_executa": bool(conf.get("momento_executa", True)),
            "pendente": _retrato_do_pendente(ordem.get("atual_id")),
        },
    }


def _resumo_da_fonte_do_culto():
    """De onde vem o louvor e a palavra, para as abas dizerem POR QUE estao
    vazias (sem culto cadastrado, erro de rede). Nao vai a rede: e o ultimo
    estado lido pela thread do repertorio."""
    fonte = _fonte_cultos()
    if fonte is None:
        return {"fonte": "local"}
    try:
        e = fonte.estado()
    except Exception:
        return {"fonte": "cultos"}
    return {"fonte": "cultos", "erro": e.get("erro"), "sem_culto": bool(e.get("sem_culto")) and not e.get("culto"),
            "culto": e.get("culto"), "fixo": e.get("fixo")}


@app.get("/api/operador")
def operador_retrato():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    return jsonify(_retrato_do_operador())


@app.get("/api/operador/busca")
def operador_busca():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    consulta = request.args.get("q", "")
    acervo, aviso = [], None
    cliente = _contexto.get("holyrics")
    if cliente is not None and len(consulta.strip()) >= 2:
        if time.time() - _acervo["em"] > 120:
            try:
                _acervo["lista"] = _desembrulhar(cliente.pedir("GetSongs", {})) or []
                _acervo["em"] = time.time()
            except Exception as erro:
                aviso = "o acervo do Holyrics não respondeu: " + str(erro)[:80]
        acervo = _acervo["lista"]
    elif cliente is None:
        aviso = "o Holyrics está desligado neste PC"
    repertorio = _pecas.get("repertorio")
    do_dia = []
    try:
        do_dia = repertorio.musicas() if repertorio is not None else []
    except Exception:
        do_dia = []
    corpo = mod_operador.buscar(consulta, acervo, do_dia)
    # O texto do versiculo achado, da Biblia da Ponte (06/12/2026).
    if corpo.get("versiculo"):
        try:
            trecho = _biblia.trecho(corpo["versiculo"], _nomes_do_livro) if _biblia.existe() else None
        except Exception:
            trecho = None
        if trecho:
            corpo["versiculo"]["trecho"] = trecho["atual"]["texto"][:240]
    corpo["aviso"] = aviso
    return jsonify(corpo)


_encerramento = mod_encerramento.Encerramento(os.path.join(DADOS, "_encerramento.json"))
_luz_ajuste = {"cena": None, "ajustes": {}, "quadro": None}


def _parar_gravacao_guardando_arquivo():
    """StopRecord, guardando o caminho do arquivo (o OBS 28+ devolve
    outputPath). 'Ja estava parada' nao e erro."""
    obs = _contexto.get("obs")
    if obs is None:
        return {"rotulo": "Gravação", "estado": "erro", "detalhe": "a transmissão está desligada neste PC"}
    try:
        resposta = obs.pedir("StopRecord") or {}
        arquivo = resposta.get("outputPath") if isinstance(resposta, dict) else None
        _encerramento.guardar_gravacao(arquivo, True, "parada")
        return {"rotulo": "Gravação", "estado": "ok", "detalhe": "parada" + (": " + arquivo if arquivo else "")}
    except Exception as erro:
        if getattr(erro, "codigo", None) == 501:
            _encerramento.guardar_gravacao(None, True, "já estava parada")
            return {"rotulo": "Gravação", "estado": "ok", "detalhe": "já estava parada"}
        _encerramento.guardar_gravacao(None, False, str(erro)[:120])
        return {"rotulo": "Gravação", "estado": "erro", "detalhe": str(erro)[:120]}


def _passos_de_obs(*tipos):
    """Roda pedidos ao OBS como passos de cue: herda o 'ja estava assim'."""
    if _contexto.get("obs") is None:
        return [{"estado": "erro", "detalhe": "a transmissão está desligada neste PC"}]
    return executar({"passos": [{"obs": {"requestType": t}} for t in tipos]}, _contexto)


def _tipo_obs(passo):
    if isinstance(passo, dict) and isinstance(passo.get("obs"), dict):
        return passo["obs"].get("requestType")
    return None


def _rodar_com_salvaguardas(passos, nome, mesmo_assim=False):
    """(resultados, recusa). Roda passos (os criticos inclusive) com as mesmas
    salvaguardas dos botoes Transmitir e Encerrar do /operador:
      * StartStream confere antes se a chave do OBS e do canal da igreja;
        chave de outro canal recusa com 409 `canal_errado` (nada roda), a nao
        ser com `mesmo_assim`;
      * StopRecord guarda o arquivo da gravacao (_parar_gravacao_guardando_arquivo);
      * depois de mexer no OBS, o painel do YouTube se atualiza.
    Os outros passos rodam como numa cue, na ordem."""
    tipos = [_tipo_obs(p) for p in passos]
    if "StartStream" in tipos:
        canal = _conferir_canal()
        if canal.get("estado") == "outro" and not mesmo_assim:
            return None, ({"erro": canal["texto"], "canal_errado": True}, 409)
    resultados = []
    for passo, tipo in zip(passos, tipos):
        if tipo is not None and _contexto.get("obs") is None:
            resultados.append({"sistema": "OBS", "estado": "erro", "detalhe": "a transmissão está desligada neste PC"})
        elif tipo == "StopRecord":
            resultados.append(dict(_parar_gravacao_guardando_arquivo(), sistema="OBS"))
        else:
            resultados += executar({"passos": [passo], "nome": nome}, _contexto)
    for numero, r in enumerate(resultados, 1):
        r["passo"] = numero
    if any(tipos):
        _yt_painel["pedir"] = True
    return resultados, None


def _resultado_de(passos, titulo):
    ok = all(p.get("estado") != "erro" for p in passos)
    return {"ok": ok, "titulo": titulo, "detalhe": _o_que_falhou(passos),
            "passos": [{"rotulo": p.get("rotulo"), "estado": p.get("estado"),
                        "detalhe": str(p.get("detalhe") or "")[:120]} for p in passos]}


def _recusa_de_momento(momento_id, versao):
    """(corpo, codigo) se o momento nao pode ser marcado, senao None. Chamar sob _tranca_ordem."""
    if momento_id not in _ordem["momentos"]:
        return {"erro": "esse momento não está na ordem de hoje"}, 404
    if versao is not None and versao != _ordem["versao"]:
        return {"erro": "alguém mudou o momento agora há pouco. Confira e toque de novo.",
                "conflito": True}, 409
    return None


def _marcar_momento(momento_id, versao=None):
    """Muda o momento do culto SEM mexer em equipamento. Move o mesmo
    ponteiro da ordem (o painel antigo e o atual acompanham)."""
    with _tranca_ordem:
        recusa = _recusa_de_momento(momento_id, versao)
        if recusa is not None:
            return recusa
        _ordem["atual"] = _ordem["momentos"].index(momento_id)
        _ordem["versao"] += 1
        _ordem.setdefault("entradas", {})[momento_id] = time.time()
    _salvar_ponteiro()
    # Saindo do louvor, o condutor larga a musica (senao uma musica com tempo
    # marcado seguiria trocando a luz no meio da pregacao). Nao manda nada
    # ao Holyrics: a letra no telao fica como esta.
    if _ao_vivo["valor"] is not None:
        try:
            _ao_vivo["valor"].momento_mudou(momento_id)
        except Exception:
            pass
    nome = (_cues_por_id.get(momento_id) or {}).get("nome", momento_id)
    return {"ok": True, "titulo": "Momento: " + str(nome),
            "detalhe": "nenhum equipamento foi acionado"}, 200


# -- momentos automaticos (13/12/2026) -----------------------------------------
# Tocar num momento no /operador roda a cue dele (operador.momento_executa,
# padrao true). Os passos criticos ficam esperando o "Sim"; antes de rodar, a
# Ponte tira uma foto do estado para o Desfazer (8 s, um nivel so). A logica
# pura mora em ponte/momentos.py; aqui so os leitores e as travas.
_plano = mod_plano.PlanoDoDia(os.path.join(DADOS, "_plano_do_dia.json"), mod_plano.vagas_do_config(_config))
_agora = time.time                  # o teste troca, para o Desfazer nao esperar 8 s
_momento_pendente = {"valor": None}  # {momento, nome, criticos, pergunta, foto, desfazer_ate}


class _MidiaRecusada(Exception):
    def __init__(self, mensagem, codigo):
        super().__init__(mensagem)
        self.codigo = codigo


def _projetar_midia(tipo, ref, loop=False, contagem=False):
    """Video ou imagem da pasta do Holyrics no telao. Devolve o texto do que foi
    feito; recusa com _MidiaRecusada (mensagem e codigo HTTP). `contagem` poe o
    cronometro ate a hora do culto depois do video (spec §8: a conferir se o
    Holyrics mostra a contagem por cima do video)."""
    if _contexto.get("holyrics") is None:
        raise _MidiaRecusada("o telão está desligado neste PC", 400)
    raiz = _pasta_imagens()
    raiz_tipo = raiz if tipo == "imagem" else mod_midia.pasta_de_videos(raiz)
    extensoes = mod_midia.EXT_IMAGENS if tipo == "imagem" else mod_midia.VIDEOS
    if mod_midia.arquivo_de_midia(raiz_tipo, ref, extensoes) is None:
        raise _MidiaRecusada("esse arquivo não está na pasta do Holyrics", 404)
    item = {"tipo": tipo, "ref": ref, "titulo": os.path.basename(ref)}
    if loop:
        item["loop"] = True
    mod_midias_ao_vivo.antes_de_projetar(tipo)
    try:
        _projecao.mostrar(item)
    except Exception as erro:
        raise _MidiaRecusada("o Holyrics não abriu: " + str(erro)[:120], 502)
    mod_midias_ao_vivo.telao_mostrou(tipo, ref, loop)
    texto = ("vídeo" if tipo == "video" else "imagem") + " no telão: " + os.path.basename(ref)[:50]
    if contagem:
        hora = _hora_do_culto()
        if hora:
            _contexto["holyrics"].pedir("ShowCountdown", {"time": hora, "exact_time": True})
            texto += "; contagem até " + hora
        else:
            texto += "; sem hora do culto, sem contagem"
    return texto


def _recusa_sem_apresentacao(erro):
    """O Holyrics recusa o F10 sem nada no telao ("No presentation available")."""
    return any(frase in str(erro).lower() for frase in NADA_A_FAZER_HOLYRICS)


def _mostrar_imagem_preta():
    """Tela preta sem o F10 (20/12/2026): a imagem preta da pasta de imagens do
    Holyrics, criada na primeira vez. Devolve (ok, detalhe)."""
    try:
        ref = mod_midia.imagem_preta(_pasta_imagens())
    except OSError as erro:
        return False, "não consegui criar a imagem preta ({}): tela preta à mão".format(type(erro).__name__)
    if ref is None:
        return False, "sem a pasta de imagens do Holyrics: tela preta à mão"
    _projecao.mostrar({"tipo": "imagem", "ref": ref, "titulo": "Tela preta"}, guardar=False)
    return True, "tela preta (imagem preta: não havia nada no telão)"


def _f10_ou_imagem_preta(cliente):
    """Escurece o telao: F10 quando ha apresentacao no ar; sem nada no telao o
    Holyrics recusa o F10 e entra a imagem preta. Outra falha continua erro.
    Devolve (ok, detalhe, f10_ligado)."""
    try:
        cliente.pedir("SetF10", {"enable": True})
    except Exception as erro:
        if not _recusa_sem_apresentacao(erro):
            raise
        ok, detalhe = _mostrar_imagem_preta()
        return ok, detalhe, False
    return True, "aceito pelo Holyrics", True


def _tela_preta():
    cliente = _contexto.get("holyrics")
    if cliente is None:
        raise RuntimeError("o telão está desligado neste PC")
    ok, detalhe, _ = _f10_ou_imagem_preta(cliente)
    if not ok:
        raise RuntimeError(detalhe)


def _leitores_da_foto(leitura=None):
    """O estado de agora, lido na hora (o _estado de fundo pode ter 3 s de
    atraso, e dois toques seguidos fotografariam o antes do primeiro).
    `leitura["sem_estudio"]` fica True quando o OBS respondeu sem previa: Modo
    Estudio desligado (como o painel ja deduz em "modo_estudio")."""
    cenas = {}
    leitura = leitura if leitura is not None else {}

    def lista_de_cenas():
        if "dados" not in cenas:
            cenas["dados"] = None       # OBS fora: uma espera so, nao uma por leitura
            cliente = _contexto.get("obs_saude") or _contexto.get("obs")
            if cliente is not None:
                cenas["dados"] = cliente.pedir("GetSceneList")
                leitura["sem_estudio"] = bool(cenas["dados"]) and cenas["dados"].get("currentPreviewSceneName") is None
        return cenas["dados"] or {}

    def fonte_visivel(cena, fonte):
        # Falha na leitura vira None (foto): o Desfazer avisa "nao voltou".
        cliente = _contexto.get("obs_saude") or _contexto.get("obs")
        if cliente is None:
            return None
        item = cliente.pedir("GetSceneItemId", {"sceneName": cena, "sourceName": fonte})["sceneItemId"]
        return bool(cliente.pedir("GetSceneItemEnabled", {"sceneName": cena, "sceneItemId": item})["sceneItemEnabled"])

    def telao():
        cliente = _contexto.get("holyrics_saude") or _contexto.get("holyrics")
        if cliente is None:
            return None
        atual = (cliente.pedir("GetCurrentPresentation") or {}).get("data")
        preto = bool((cliente.pedir("GetF10") or {}).get("data"))
        return {"preto": preto, "apresentacao": bool(atual)}

    return {
        "obs_programa": lambda: lista_de_cenas().get("currentProgramSceneName"),
        "obs_previa": lambda: lista_de_cenas().get("currentPreviewSceneName"),
        "obs_fonte": fonte_visivel,
        "telao": telao,
        "luz": lambda: _luz_escolhida.get("cena"),
        "momento": lambda: _ordem_agora().get("atual_id"),
    }


def _avisos_deste_pc(avisos):
    """Sem o sistema neste PC, nao ha o que voltar: o aviso some."""
    sem = []
    if _contexto.get("luzes") is None:
        sem.append("não voltou: a luz")
    if _contexto.get("obs") is None:
        sem += ["não voltou: a prévia do OBS", "não voltou: a cena no ar do OBS"]
    if _contexto.get("holyrics") is None:
        sem.append("não voltou: o telão")
    return [a for a in avisos if a not in sem]


def _paineis_de(resultados):
    return [p["painel"] for p in resultados if p.get("painel") and p.get("estado") == "ok"]


def _entrar_no_momento(momento_id, versao=None):
    """Muda o momento E roda a cue dele, menos os criticos (que esperam o Sim).
    Devolve (corpo, codigo)."""
    if not _tranca_de_cue.acquire(blocking=False):
        return {"erro": "outra ação ainda está rodando. Espere um instante.", "ocupado": True}, 409
    try:
        with _tranca_ordem:
            recusa = _recusa_de_momento(momento_id, versao)
        if recusa is not None:
            return recusa
        cue = _cues_por_id.get(momento_id) or {}
        if momento_id == "plano_do_dia":
            _esquecer_musica_ambiente()
        _musica_ambiente_do_dia()
        pronta = _sem_luz(cue)
        passos = [p for p in (pronta.get("passos") or []) if isinstance(p, dict)]
        if cue.get("confirmar") is True:
            # Cue que pede confirmacao (Pos-culto, Encerrar): do primeiro passo
            # critico em diante tudo espera o Sim e roda na ordem escrita.
            normais, criticos = mod_momentos.segurar_do_primeiro_critico(passos)
        else:
            normais, criticos = mod_momentos.separar(passos)
        leitura = {}
        foto = mod_momentos.foto(_leitores_da_foto(leitura), normais)
        foto["sem_estudio"] = bool(leitura.get("sem_estudio"))
        corpo, codigo = _marcar_momento(momento_id, versao)
        if codigo != 200:
            return corpo, codigo
        nome = str(cue.get("nome", momento_id))
        _parar_audios_dos_momentos()
        resultados = executar(dict(pronta, passos=normais, nome=nome), _contexto)
        _luz_escolhida["cena"] = _luz_do_momento({"passos": normais}) or _luz_escolhida["cena"]
        pergunta = mod_momentos.pergunta(criticos) if criticos else None
        desfazer_ate = _agora() + mod_momentos.JANELA_DESFAZER_S
        _momento_pendente["valor"] = {"momento": momento_id, "nome": nome, "criticos": criticos,
                                      "pergunta": pergunta, "foto": foto, "desfazer_ate": desfazer_ate,
                                      "normais": normais}
    finally:
        _tranca_de_cue.release()
    _pedir_estado_ja()
    return {"ok": all(p["estado"] != "erro" for p in resultados), "momento": momento_id, "titulo": "Momento: " + nome,
            "detalhe": _o_que_falhou(resultados), "passos": resultados,
            "paineis": _paineis_de(resultados), "pergunta": pergunta, "desfazer_ate": desfazer_ate}, 200


def _confirmar_criticos(momento_id, confirmado, mesmo_assim=False):
    """O Sim da pergunta: roda os passos que esperavam (os criticos; numa cue
    com `confirmar: true`, tudo do primeiro critico em diante), com as
    salvaguardas dos botoes Transmitir/Encerrar. Chave de outro canal: 409
    `canal_errado` e a pergunta continua pendente."""
    pendente = _momento_pendente["valor"]
    if not pendente or pendente["momento"] != momento_id or not _momento_vigente(momento_id):
        return {"erro": "o momento mudou; toque nele de novo"}, 409
    if not pendente.get("criticos"):
        return {"erro": "não há nada esperando confirmação"}, 409
    if not confirmado:
        return {"erro": pendente["pergunta"], "confirmar": True}, 409
    if not _tranca_de_cue.acquire(blocking=False):
        return {"erro": "outra ação ainda está rodando. Espere um instante.", "ocupado": True}, 409
    try:
        if _momento_pendente["valor"] is not pendente:
            return {"erro": "o momento mudou; toque nele de novo"}, 409
        criticos = pendente["criticos"]
        resultados, recusa = _rodar_com_salvaguardas(criticos, pendente["nome"], mesmo_assim)
        if recusa is not None:
            return recusa
        pendente.update(criticos=[], pergunta=None)
        if any(isinstance(p, dict) and "luzes" in p for p in criticos):
            _luz_escolhida["cena"] = _luz_do_momento({"passos": criticos}) or _luz_escolhida["cena"]
    finally:
        _tranca_de_cue.release()
    _pedir_estado_ja()
    return {"ok": all(p["estado"] != "erro" for p in resultados), "titulo": pendente["nome"] + ": confirmado",
            "detalhe": _o_que_falhou(resultados), "passos": resultados}, 200


def _desfazer_momento(momento_id):
    """Reaplica a foto de antes do momento (OBS, fontes, telao, luz) e volta o
    ponteiro. Nao desfaz transmissao, gravacao nem musica."""
    pendente = _momento_pendente["valor"]
    if (not pendente or pendente["momento"] != momento_id or _agora() > pendente["desfazer_ate"]
            or not _momento_vigente(momento_id)):
        return {"erro": "o tempo para desfazer passou"}, 409
    if not _tranca_de_cue.acquire(blocking=False):
        return {"erro": "outra ação ainda está rodando. Espere um instante.", "ocupado": True}, 409
    try:
        if _momento_pendente["valor"] is not pendente:
            return {"erro": "o tempo para desfazer passou"}, 409
        _momento_pendente["valor"] = None
        foto = pendente["foto"]
        passos, avisos = mod_momentos.passos_de_desfazer(foto, pendente.get("normais") or [])
        if any("luzes" in p for p in passos):
            _parar_percurso()      # como os botoes de luz: o percurso nao grava por cima
        resultados = executar({"passos": passos, "nome": "Desfazer " + pendente["nome"]}, _contexto)
        if foto.get("luz") and any(p.get("sistema") == "Luzes" and p["estado"] == "ok" for p in resultados):
            _luz_escolhida["cena"] = foto["luz"]
            _luz_ajuste.update({"cena": foto["luz"], "ajustes": {}, "quadro": None, "estudio": False})
            if _ao_vivo["valor"] is not None:
                _ao_vivo["valor"].luz_mexida()
        anterior = foto.get("momento")
        with _tranca_ordem:
            existe = anterior in _ordem["momentos"]
        if existe:
            _marcar_momento(anterior)
        else:
            with _tranca_ordem:
                _ordem["atual"] = None
                _ordem["versao"] += 1
            _salvar_ponteiro()
    finally:
        _tranca_de_cue.release()
    _pedir_estado_ja()
    avisos = _avisos_deste_pc(avisos)
    if foto.get("sem_estudio"):
        avisos = [a for a in avisos if a != "não voltou: a prévia do OBS"]   # nao havia previa
    falhou = _o_que_falhou(resultados)
    detalhe = "; ".join(avisos + ([falhou] if falhou != "tudo certo" else [])) or "tudo voltou"
    return {"ok": all(p["estado"] != "erro" for p in resultados), "titulo": "Desfeito: " + pendente["nome"],
            "detalhe": detalhe, "passos": resultados}, 200


def _plano_ja_passou(momento_id):
    """Tocar no Plano do dia depois dele (ponteiro adiante ou culto em
    andamento) so abre a tela do Plano."""
    if momento_id != "plano_do_dia":
        return False
    if _estado_do_culto.retrato()["estado"] == "culto":
        return True
    with _tranca_ordem:
        if momento_id not in _ordem["momentos"]:
            return False
        atual = _ordem.get("atual")
        return atual is not None and atual > _ordem["momentos"].index(momento_id)


def _retrato_do_pendente(atual_id):
    """Pergunta e prazo do Desfazer do ultimo momento tocado, enquanto valem."""
    pendente = _momento_pendente["valor"]
    if not pendente or (pendente["momento"] != atual_id and not (
            str(pendente["momento"]).startswith("item:") and _momento_vigente(pendente["momento"]))):
        return None
    desfazer_ate = pendente["desfazer_ate"] if _agora() <= pendente["desfazer_ate"] else None
    if pendente.get("pergunta") is None and desfazer_ate is None:
        return None
    return {"momento": pendente["momento"], "pergunta": pendente.get("pergunta"), "desfazer_ate": desfazer_ate}


# -- culto montado no ChurchManager (20/12/2026) --------------------------------------
# docs/api/ponte-acoes.md e apps/ponte/docs/CULTO-MONTADO.md. O item do roteiro
# que chega com `acoes` roda essas acoes no lugar das do momento padrao que
# casaria (mesmo motor da /etapas: ajustes -> cues -> momentos). O operador
# muda na /etapas ("Culto de hoje"); a mudanca vale na hora, fica no disco e
# volta ao ChurchManager quando a rede deixa. So no PC principal.
_culto = {"mudancas": None, "catalogo": None, "links": None, "cliente": None, "versao": None}


def _culto_servico():
    """O id do culto lido do ChurchManager, ou None."""
    fonte = _fonte_cultos()
    culto = fonte.culto() if fonte is not None else None
    return str(culto["id"]) if isinstance(culto, dict) and culto.get("id") else None


def _acoes_do_item(item):
    """As acoes que valem para um item do roteiro: a mudanca feita na Ponte
    (enquanto o ChurchManager nao devolve a versao aceita) ou as que vieram.
    None = item nao montado (roda o momento padrao, como sempre)."""
    if not isinstance(item, dict):
        return None
    mudancas, servico = _culto["mudancas"], _culto_servico()
    if mudancas is not None and servico:
        tem, acoes = mudancas.acoes(servico, item)
        if tem:
            return acoes
    return item.get("acoes")


def _item_do_roteiro(item_id):
    roteiro = _pecas.get("roteiro")
    if roteiro is None:
        return None
    return next((i for i in roteiro.itens() if str(i.get("id")) == str(item_id)), None)


def _cue_montada(item_id):
    """A cue ("item:<id>") de um item montado do roteiro, ou None."""
    item = _item_do_roteiro(item_id)
    acoes = _acoes_do_item(item)
    return mod_culto_montado.cue_do_item(item, acoes) if isinstance(acoes, list) else None


def _momento_vigente(chave):
    """O momento do Desfazer/pergunta ainda e o de agora? "item:<id>" (item
    montado sem momento na ordem) olha o ponteiro do roteiro."""
    chave = str(chave or "")
    if chave.startswith("item:"):
        roteiro = _pecas.get("roteiro")
        atual = roteiro.item() if roteiro is not None else None
        return bool(atual) and str(atual.get("id")) == chave[5:]
    return _ordem_agora().get("atual_id") == chave


def _entrar_no_item_montado(item, acoes, cue_id=None):
    """Como _entrar_no_momento, com as acoes do item no lugar das da cue: luz
    fixa, criticos esperando o Sim, foto para o Desfazer. Se o item casa com
    um momento da ordem (`cue_id`), o ponteiro dela anda (sem rodar a cue).
    Devolve (corpo, codigo)."""
    if not _tranca_de_cue.acquire(blocking=False):
        return {"erro": "outra ação ainda está rodando. Espere um instante.", "ocupado": True}, 409
    try:
        montada = mod_culto_montado.cue_do_item(item, acoes)
        with _tranca_ordem:
            na_ordem = bool(cue_id) and cue_id in _ordem["momentos"]
        chave = cue_id if na_ordem else montada["id"]
        if cue_id == "plano_do_dia":
            _esquecer_musica_ambiente()
        _musica_ambiente_do_dia()
        pronta = _sem_luz(montada)
        sem_luz = len(pronta.get("passos") or []) < len(montada["passos"])
        passos = [p for p in (pronta.get("passos") or []) if isinstance(p, dict)]
        normais, criticos = mod_momentos.separar(passos)
        leitura = {}
        foto = mod_momentos.foto(_leitores_da_foto(leitura), normais)
        foto["sem_estudio"] = bool(leitura.get("sem_estudio"))
        if na_ordem and _ordem_agora().get("atual_id") != cue_id:
            corpo, codigo = _marcar_momento(cue_id)
            if codigo != 200:
                return corpo, codigo
        nome = montada["nome"]
        cena_antes = _cena_no_ar()
        _parar_audios_dos_momentos()
        resultados = executar(dict(pronta, passos=normais, nome=nome), _contexto) if normais else []
        _luz_escolhida["cena"] = _luz_do_momento({"passos": normais}) or _luz_escolhida["cena"]
        pergunta = mod_momentos.pergunta(criticos) if criticos else None
        desfazer_ate = _agora() + mod_momentos.JANELA_DESFAZER_S
        _momento_pendente["valor"] = {"momento": chave, "nome": nome, "criticos": criticos, "pergunta": pergunta,
                                      "foto": foto, "desfazer_ate": desfazer_ate, "normais": normais}
    finally:
        _tranca_de_cue.release()
    # "Desfazer depois de X min" (pix, camera, agenda, telao, letras): o contrato promete.
    _agendar_desfazer(montada, cena_antes)
    _pedir_estado_ja()
    detalhe = _o_que_falhou(resultados) if resultados else ("nada a fazer" if not criticos else "esperando o Sim")
    if sem_luz:
        detalhe += "; luz fixa ligada: as ações de luz não rodaram"
    return {"ok": all(p["estado"] != "erro" for p in resultados), "momento": chave, "titulo": "Momento: " + nome,
            "detalhe": detalhe, "passos": resultados, "paineis": _paineis_de(resultados), "pergunta": pergunta,
            "desfazer_ate": desfazer_ate, "montado": True}, 200


def _rodar_item_montado(item, cue_id):
    """Gancho do painel ao vivo (ponte/painel_ao_vivo.py) e do musico. None =
    item nao montado (segue o momento padrao); senao {"ok", "detalhe"}."""
    acoes = _acoes_do_item(item)
    if not isinstance(acoes, list):
        return None
    corpo, codigo = _entrar_no_item_montado(item, acoes, cue_id)
    if codigo != 200:
        return {"ok": False, "detalhe": corpo.get("erro") or "o momento não entrou"}
    return {"ok": bool(corpo.get("ok")), "detalhe": corpo.get("detalhe") or ""}


_pecas["rodar_item_montado"] = _rodar_item_montado


def _tocar_movimento_do_culto(ident):
    """Passo "movimento" (ponte/cues.py): como Tocar/Parar da /movimentos,
    com as mesmas travas (calibracao aberta recusa; o beam passa por
    _beam_do_movimento, que confere zonas e lampada)."""
    motor = _contexto.get("movimento")
    if motor is None:
        raise RuntimeError("o motor de movimento não carregou neste PC")
    if ident is None:
        motor.escolher(None)
        if _contexto.get("beam") is not None:
            _contexto["beam"].parar_movimento()
        _reenviar_luz()
        return "movimento parado"
    if _sessao_calibracao().ativa():
        raise RuntimeError("calibração aberta em /calibrar: termine lá antes")
    cena = _cenas_mov().achar(ident)
    if cena is None:
        raise RuntimeError("esse movimento não existe mais neste PC")
    _registrar_trajetos()
    _escolher_modo("t_" + ident)
    _seguir_cede()
    _reenviar_luz()
    return "movimento no ar: " + str(cena.get("nome") or ident)


def _midia_do_link(link, de):
    """O arquivo baixado de um link: ref na pasta do Holyrics (video, imagem)
    ou o caminho completo (audio, para o tocador de ponte/midias_ao_vivo.py)."""
    if _culto["links"] is None:
        raise RuntimeError("este PC não baixa mídia por link")
    return _culto["links"].caminho(link, de) if de == "audio" else _culto["links"].ref(link, de)


def _parar_audios_dos_momentos():
    """Contrato: ao entrar em outro momento, os audios que um momento comecou
    param (os tocados a mao pelo operador seguem). Sem o tocador, nada."""
    parar = _contexto.get("parar_audios")
    if parar is None:
        return
    try:
        parar()
    except Exception as erro:
        print("  [midias] não parei os áudios do momento anterior: {}".format(erro))


def _acervo_de_audio():
    """[{ref, nome}] dos audios que o tocador conhece (ponte/midias_ao_vivo.py,
    de outra sessao). Sem o modulo, nenhum: o catalogo nao publica audio."""
    try:
        from ponte import midias_ao_vivo
    except ImportError:
        return []
    acervo = getattr(midias_ao_vivo, "acervo_de_audio", None)
    try:
        return [{"ref": str(a["ref"]), "nome": str(a.get("nome") or a["ref"])} for a in (acervo() if acervo else [])
                if isinstance(a, dict) and a.get("ref")]
    except Exception as erro:
        print("  [midias] acervo de áudio: {}".format(erro))
        return []


def _links_do_culto():
    """[(de, link)] que o culto de hoje e as etapas deste PC usam."""
    pares = []
    roteiro = _pecas.get("roteiro")
    for item in (roteiro.itens() if roteiro is not None else []):
        acoes = _acoes_do_item(item)
        if isinstance(acoes, list):
            pares += mod_culto_montado.links_das_acoes(acoes)
    for cue in list(_cues_por_id.values()):
        for p in cue.get("passos") or []:
            dados = p.get("midia") if isinstance(p, dict) else None
            if isinstance(dados, dict) and dados.get("link") and dados.get("de") in ("video", "imagem", "audio"):
                pares.append((dados["de"], str(dados["link"])))
    vistos, saida = set(), []
    for par in pares:
        if par not in vistos:
            vistos.add(par)
            saida.append(par)
    return saida[:40]


def _dados_do_catalogo():
    """O que a Ponte tem para os momentos do culto (secao 2 do contrato).
    Roda na thread do catalogo: pode esperar o OBS e o estudio de som."""
    looks = _contexto.get("looks") or {}
    teatro, cores = _luz_teatro(), _cores_das_cenas()
    luz = [{"id": str(n), "nome": _nome_de_luz(n), "cor": ((cores.get(str(n)) or [{}])[0] or {}).get("cor"),
            "teatro": str(n) in teatro} for n in sorted(looks, key=str) if str(n) != "apagar"]
    templo = {"luzes": [], "grupos": [], "cenas": []}
    adaptador = _contexto.get("luzes_templo")
    if adaptador is not None:
        try:
            templo["luzes"] = [{"id": l.get("id"), "nome": l.get("nome")} for l in adaptador.listar() if isinstance(l, dict)]
            grupos = adaptador.retrato_grupos() if hasattr(adaptador, "retrato_grupos") else {}
            templo["grupos"] = [{"id": x.get("id"), "nome": x.get("nome")} for x in grupos.get("grupos") or []]
            templo["cenas"] = [{"id": x.get("id"), "nome": x.get("nome")} for x in grupos.get("cenas") or []]
        except Exception as erro:
            print("  [catalogo] luzes do templo: {}".format(erro))
    with _tranca_estado:
        cenas_obs = list((_estado.get("obs") or {}).get("cenas") or [])
    fontes = []
    cliente = _contexto.get("obs_saude") or _contexto.get("obs")
    if cliente is not None:
        try:
            fontes = [str(i.get("inputName")) for i in (cliente.pedir("GetInputList") or {}).get("inputs") or []
                      if isinstance(i, dict) and i.get("inputName")]
        except Exception:
            fontes = []
    for cue in list(_cues_por_id.values()):
        for p in cue.get("passos") or []:
            if isinstance(p, dict) and isinstance(p.get("obs_fonte"), dict) and p["obs_fonte"].get("fonte"):
                fontes.append(str(p["obs_fonte"]["fonte"]))
    fontes = sorted(set(fontes), key=lambda f: (0 if "letra" in f.lower() else 1, f.lower()))
    som = []
    if _som_dono() or _som["estudio"] is not None:
        corpo, codigo = _som_pedir("GET", "acoes", timeout=3.0)
        liberadas = _som_acoes_do_operador()
        if codigo == 200 and isinstance(corpo, dict):
            som = [{"id": a.get("id"), "nome": a.get("nome")} for a in corpo.get("acoes") or []
                   if isinstance(a, dict) and a.get("id") in liberadas]
    raiz = _pasta_imagens()
    acervo = mod_midia.acervo_do_holyrics(raiz) if raiz else {}
    midias = [{"ref": v["ref"], "nome": os.path.splitext(v["nome"])[0], "de": "video"} for v in acervo.get("videos") or []] + \
             [{"ref": i["ref"], "nome": os.path.splitext(i["nome"])[0], "de": "imagem"} for i in acervo.get("imagens") or []] + \
             [{"ref": a["ref"], "nome": a["nome"], "de": "audio"} for a in _acervo_de_audio()]
    momentos = [{"id": m["id"], "nome": m["nome"], "acoes": _acoes_atuais_do_momento(m["id"])["passos_tela"]}
                for m in _ordem_agora().get("momentos") or [] if m.get("id") != "plano_do_dia"]
    if _culto["versao"] is None:
        _culto["versao"] = mod_versao.calcular(RAIZ)
    return {"ponteVersao": _culto["versao"], "luz": luz, "templo": templo,
            "camera": [{"id": c, "nome": _nome_de_cena(c) or c} for c in cenas_obs], "letras": fontes,
            "ptz": _nomes_da_camera(), "som": som, "midias": midias,
            "movimentos": [{"id": c["id"], "nome": c.get("nome") or c["id"]} for c in _cenas_mov().todas()],
            "momentos": momentos}


def _culto_opcoes():
    """O que a /etapas oferece nos tipos novos (midia e movimento)."""
    raiz = _pasta_imagens()
    acervo = mod_midia.acervo_do_holyrics(raiz) if raiz else {}
    return {"midia_pasta": bool(raiz),
            "videos": [{"ref": v["ref"], "nome": v["nome"]} for v in (acervo.get("videos") or [])[:300]],
            "imagens": [{"ref": i["ref"], "nome": i["nome"]} for i in (acervo.get("imagens") or [])[:300]],
            "audios": _acervo_de_audio()[:300], "tocador_audio": _contexto.get("tocar_audio") is not None,
            "movimentos": [{"id": c["id"], "nome": c.get("nome") or c["id"]} for c in _cenas_mov().todas()]}


def _culto_retrato():
    """GET /api/culto-montado: os itens do culto carregado e o que cada um faz."""
    base = {"opcoes": _culto_opcoes(), "pode_mudar": bool(getattr(g, "local", False)),
            "catalogo": _culto["catalogo"].retrato() if _culto["catalogo"] is not None else None,
            "links": _culto["links"].retrato() if _culto["links"] is not None else []}
    fonte, ao = _fonte_cultos(), _ao_vivo["valor"]
    if _maquina["principal"] is not None:
        return dict(base, ligado=False, texto="O culto montado mora no PC da projeção.")
    if fonte is None or ao is None:
        return dict(base, ligado=False, texto="Esta Ponte não lê o ChurchManager (repertorio.fonte: cultos no config).")
    roteiro = ao._roteiro_em_dia()
    servico = _culto_servico()
    if roteiro is None or roteiro.origem != "cultos" or not servico:
        return dict(base, ligado=False, texto="O ChurchManager ainda não mandou o roteiro do culto.")
    envios = _culto["mudancas"].retrato(servico) if _culto["mudancas"] is not None else {}
    louvor = next((c for c in ao.momentos_do_louvor() if c in _cues_por_id), None)
    atual = roteiro.atual()
    itens = []
    for indice, item in enumerate(roteiro.itens()):
        cue = ao._cue_do_item(item) if item["tipo"] == "momento" else louvor
        padrao = _acoes_atuais_do_momento(cue) if cue else {"passos_tela": [], "nao_traduzidos": 0}
        acoes = _acoes_do_item(item)
        envio = envios.get(str(item["id"]))
        erros = []
        for a in acoes if isinstance(acoes, list) else []:
            try:
                mod_ajustes.validar_acoes([a])
                erros.append(None)
            except (ValueError, TypeError) as erro:
                erros.append(str(erro) or "inválida")
        itens.append({"id": item["id"], "tipo": item["tipo"], "nome": item["nome"], "hora": item.get("inicio"),
                      "atual": indice == atual, "acoes": acoes, "erros": erros, "montado": isinstance(acoes, list),
                      "acoes_versao": item.get("acoes_versao"), "origem": "ponte" if envio else ("churchmanager" if isinstance(item.get("acoes"), list) else None),
                      "padrao": {"cue": cue, "nome": (_cues_por_id.get(cue) or {}).get("nome", cue) if cue else None,
                                 "passos_tela": padrao["passos_tela"], "nao_traduzidos": padrao["nao_traduzidos"]},
                      "envio": envio})
    estado = fonte.estado()
    return dict(base, ligado=True, servico=estado.get("culto"), itens=itens, envia=_culto["cliente"] is not None,
                congelado=_estado_do_culto.retrato()["estado"] == "culto", pendente_versao=bool(estado.get("pendente")))


def _culto_salvar(itens, bases, confirmado):
    """POST /api/culto-montado/salvar (ja validado em ponte/culto_rotas.py)."""
    servico, mudancas = _culto_servico(), _culto["mudancas"]
    if not servico or mudancas is None:
        return {"erro": "não há culto do ChurchManager carregado neste PC"}, 409
    por_id = {str(i["id"]): i for i in (_pecas["roteiro"].itens() if _pecas.get("roteiro") is not None else [])}
    if any(k not in por_id for k in itens):
        return {"erro": "esse momento não está mais no culto: recarregue a tela"}, 404
    if _estado_do_culto.retrato()["estado"] == "culto" and not confirmado:
        return {"erro": "O culto está em andamento: a mudança vale na hora.", "confirmar": True, "durante_culto": True}, 409
    for ident, acoes in itens.items():
        item = por_id[ident]
        mudancas.guardar(servico, ident, item["nome"], acoes, bases.get(ident) or item.get("acoes_versao"))
    _anotar("Ações do culto mudadas na Ponte", True, ", ".join(por_id[k]["nome"] for k in itens)[:200], _autor())
    return {"ok": True, "envia": _culto["cliente"] is not None}, 200


def _culto_resolver(item_id, escolha):
    """POST /api/culto-montado/conflito: depois de um 409, o operador escolhe."""
    servico, mudancas = _culto_servico(), _culto["mudancas"]
    if not servico or mudancas is None:
        return {"erro": "não há culto do ChurchManager carregado neste PC"}, 409
    conflito = mudancas.resolver(servico, item_id, escolha)
    if conflito is None:
        return {"erro": "não há conflito neste momento"}, 409
    if escolha == "ficar":
        fonte = _fonte_cultos()
        if fonte is not None:
            fonte.acoes_aceitas(item_id, conflito.get("acoes"), conflito.get("acoesVersao"))
        return {"ok": True, "titulo": "Ficou o que veio do ChurchManager"}, 200
    return {"ok": True, "titulo": "Mandando de novo"}, 200


def _culto_ligar():
    """No main(), depois do painel ao vivo: o envio das mudancas, o catalogo
    e a midia por link. So no PC principal."""
    if _maquina["principal"] is not None:
        return
    _culto["links"] = mod_midia_link.MidiaPorLink(os.path.join(DADOS, "_midia_links.json"), _pasta_imagens,
                                                  raiz_audio=lambda: os.path.join(DADOS, "_midia_audio"))
    _culto["links"].comecar(_links_do_culto)
    fonte = _fonte_cultos()
    if fonte is None:
        return
    conf = dict(_config.get("repertorio") or {})
    for chave, valor in (_config.get("cultos") or {}).items():
        conf.setdefault(chave, valor)
    cliente = None
    if conf.get("url") and conf.get("slug") and not conf.get("arquivo"):
        cliente = mod_culto_montado.ClienteChurchManager(conf["url"], conf["slug"], conf.get("chave"))
    _culto["cliente"] = cliente

    def aceito(servico, momento, acoes, acoes_versao, versao):
        if _culto_servico() == str(servico):
            fonte.acoes_aceitas(momento, acoes, acoes_versao, versao)

    _culto["mudancas"] = mod_culto_montado.MudancasDaPonte(
        os.path.join(DADOS, "_culto_acoes.json"),
        cliente.enviar_acoes if cliente is not None else (lambda *_: (0, {})), aceito=aceito,
        anotar=lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "ponte"))
    if cliente is None:
        print("  [culto montado] culto lido de arquivo: as mudanças ficam só neste PC")
        return
    _culto["mudancas"].comecar()
    _culto["catalogo"] = mod_catalogo.Publicador(
        cliente, lambda: mod_catalogo.montar(_dados_do_catalogo()), pode=lambda: _maquina["principal"] is None)
    _culto["catalogo"].comecar()
    print("  [culto montado] catálogo e mudanças vão para o ChurchManager")


app.register_blueprint(mod_culto_rotas.criar(
    _barrar_operador, _barrar_nao_local, _culto_retrato, _culto_salvar, _culto_resolver))


def _canal_da_igreja():
    """(id, canal) do canal do YouTube da igreja, ou (None, None)."""
    canais = _contexto.get("youtube") or {}
    escolhido = str(_conf_operador().get("canal_youtube") or "")
    if escolhido and escolhido in canais:
        return escolhido, canais[escolhido]
    for cid, canal in canais.items():
        return cid, canal
    return None, None


def _conferir_canal():
    cid, canal = _canal_da_igreja()
    with _tranca_estado:
        transmitindo = bool((_estado.get("obs") or {}).get("transmitindo"))
    if canal is None:
        valor = {"estado": "desconhecido", "canal": None, "transmitindo": transmitindo, "em": time.time(),
                 "texto": "Nenhum canal do YouTube configurado neste PC: confira a chave no OBS à mão."}
    elif not canal["cliente"].autorizado():
        valor = {"estado": "desconhecido", "canal": canal["nome"], "transmitindo": transmitindo,
                 "em": time.time(), "texto": "O canal da igreja não está autorizado neste PC (tela YouTube)."}
    else:
        chaves = None
        try:
            chaves = [{"id": k["id"], "nome": k.get("nome") or k.get("titulo") or k["id"],
                       "valor": canal["cliente"].chave_de(k["id"])["chave"]}
                      for k in canal["cliente"].chaves()]
        except Exception:
            chaves = None
        valor = mod_operador.conferir_canal(_chave_que_esta_no_obs(), chaves, canal["nome"], transmitindo)
        valor["canal_id"] = cid
    with _tranca_canal:
        _canal["valor"] = valor
    return valor


def _corrigir_canal():
    with _tranca_estado:
        obs_estado = _estado.get("obs") or {}
    if obs_estado.get("transmitindo"):
        return {"erro": "O OBS está transmitindo. Pare a transmissão antes de trocar a chave."}, 409
    obs = _contexto.get("obs")
    cid, canal = _canal_da_igreja()
    if obs is None or canal is None or not canal["cliente"].autorizado():
        return {"erro": "não dá para corrigir daqui: confira a chave no OBS à mão"}, 409
    cliente = canal["cliente"]
    try:
        ids = [k["id"] for k in cliente.chaves()]
        agendada = cliente.transmissao("upcoming") or {}
        ultima = cliente.ultima_concluida() or {}
        alvo = mod_operador.escolher_chave_certa(
            ids, _conf_operador().get("chave_youtube"),
            agendada.get("chave_presa") or ((agendada.get("contentDetails") or {}).get("boundStreamId")),
            (ultima.get("contentDetails") or {}).get("boundStreamId"))
        if alvo is None:
            return {"erro": "o canal tem mais de uma chave e não sei qual usar. "
                            "Escolha na tela YouTube ou em operador.chave_youtube."}, 409
        _gravar_chave_no_obs(obs, cliente.chave_de(alvo))
    except Exception as erro:
        return {"erro": "não consegui trocar a chave: " + str(erro)[:120]}, 502
    valor = _conferir_canal()
    return {"ok": valor.get("estado") == "certo", "titulo": "Chave do canal da igreja no OBS",
            "detalhe": valor.get("texto") or ""}, 200


# =============================================================================
#  HORARIOS DO CULTO (06/12/2026): acoes que rodam X minutos antes, o pedido de
#  "Iniciar transmissao agora?", a janela da live e o desfazer depois de X min.
#  Nada aqui inicia transmissao, grava ou apaga a luz sozinho: esses passos sao
#  sempre de uma pessoa (mod_operador.passo_critico).
# =============================================================================
CAMINHO_HORA_CULTO = os.path.join(DADOS, "_hora_do_culto.json")
_escrever_como_antes("hora_do_culto")      # json.dump(dados, arq): ensure_ascii de fabrica
_automatico = {"feitos": set(), "cancelados": set(), "avisados": set(),
               "transmissao_dispensada": None, "live_dispensada": None}
LIVE_ANTES_MIN = 20
ATRASO_MAXIMO_S = 15 * 60       # Ponte aberta tarde: so roda o que passou ha menos que isto


def _hoje_str():
    return time.strftime("%Y-%m-%d")


def _chave_auto(cue_id):
    return _hoje_str() + "|" + str(cue_id)


def _ler_hora_guardada():
    return _ler_doc("hora_do_culto", CAMINHO_HORA_CULTO) or {}


def _guardar_hora_do_culto(hora):
    try:
        _gravar_doc("hora_do_culto", CAMINHO_HORA_CULTO, {"dia": _hoje_str(), "hora": hora, "ultima": hora})
    except OSError:
        # Como antes: no arquivo, a hora que nao grava nao impede o painel.
        # No modo base a tela fica sabendo (ErroDaBase tambem sobe).
        if _doc("hora_do_culto") is not None and _doc("hora_do_culto").modo() == "base":
            raise


def _hora_do_churchmanager_hoje():
    repertorio = _pecas.get("repertorio")
    try:
        culto = repertorio.culto() if repertorio is not None and hasattr(repertorio, "culto") else None
    except Exception:
        culto = None
    if culto and str(culto.get("date") or "")[:10] == _hoje_str() and culto.get("startTime"):
        return str(culto["startTime"])[:5]
    return None


def _hora_do_culto_hoje():
    """(hora, de_onde): a informada hoje na janela, a do ChurchManager, a da chegada."""
    guardada = _ler_hora_guardada()
    if guardada.get("dia") == _hoje_str() and guardada.get("hora"):
        return guardada["hora"], "painel"
    cm = _hora_do_churchmanager_hoje()
    if cm:
        return cm, "ChurchManager"
    culto = _chegada.culto() if _chegada is not None else None
    if (culto or {}).get("hora"):
        return culto["hora"], "chegada"
    return None, None


def _inicio_do_culto_ts():
    hora, _ = _hora_do_culto_hoje()
    if not hora:
        return None
    try:
        h, m = [int(x) for x in hora.split(":")[:2]]
    except ValueError:
        return None
    agora = time.localtime()
    return time.mktime((agora.tm_year, agora.tm_mon, agora.tm_mday, h, m, 0, 0, 0, -1))


def _cena_no_ar():
    with _tranca_estado:
        return (_estado.get("obs") or {}).get("no_ar")


def _agendar_desfazer(cue, cena_antes):
    """Os passos com "desfazer depois de X min" voltam sozinhos (Pix some, a
    camera volta a cena de antes, a agenda fecha)."""
    for item in cue.get("desfazer") or []:
        passo = item.get("passo") or {}
        minutos = float(item.get("min") or 0)
        if not passo or minutos <= 0:
            continue

        def desfazer(passo=passo, nome=str(cue.get("nome") or cue.get("id"))):
            if "obs_voltar" in passo:
                if not cena_antes:
                    return
                tipo = "SetCurrentProgramScene" if passo["obs_voltar"] == "ar" else "SetCurrentPreviewScene"
                passo = {"obs": {"requestType": tipo, "requestData": {"sceneName": cena_antes}}}
            feitos = executar({"passos": [passo]}, _contexto)
            ok = all(f.get("estado") != "erro" for f in feitos)
            _anotar("Desfeito sozinho: " + nome, ok, _o_que_falhou(feitos) if not ok else "", "ponte")
        threading.Timer(minutos * 60, desfazer).start()


def _rodar_automatico(cue):
    """Roda os passos de um momento na hora marcada. Passos criticos (iniciar
    ou parar transmissao/gravacao, apagar a luz) ficam de fora: sao de uma pessoa."""
    pronta = _sem_luz(cue)
    passos = [p for p in (pronta.get("passos") or []) if isinstance(p, dict) and not mod_momentos.critico(p)]
    if not passos:
        return
    if not _tranca_de_cue.acquire(timeout=20):
        _anotar("Automático: " + str(cue.get("nome")), False, "outra ação estava rodando", "ponte")
        return
    cena_antes = _cena_no_ar()
    try:
        feitos = executar({"passos": passos, "nome": cue.get("nome") or cue.get("id")}, _contexto)
    finally:
        _tranca_de_cue.release()
    _agendar_desfazer(cue, cena_antes)
    # O ponteiro do culto anda para o momento, se ele ainda esta para tras.
    with _tranca_ordem:
        momentos = list(_ordem["momentos"])
        atual = _ordem.get("atual")
    if cue.get("id") in momentos and (atual is None or momentos.index(cue["id"]) > atual):
        _marcar_momento(cue["id"])
    ok = all(f.get("estado") != "erro" for f in feitos)
    _anotar("Automático: " + str(cue.get("nome") or cue.get("id")), ok, _o_que_falhou(feitos) if not ok else "na hora marcada", "ponte")


def _olhar_horarios(agora=None):
    """Uma volta do agendador. Devolve o que fez (para os testes)."""
    agora = agora or time.time()
    inicio = _inicio_do_culto_ts()
    feito = []
    if inicio is None or _estado_do_culto.retrato()["estado"] in ("pos", "finalizado"):
        return feito
    for cue in list(_cues_por_id.values()):
        antes = cue.get("antes_min")
        if not antes:
            continue
        chave = _chave_auto(cue.get("id"))
        alvo = inicio - float(antes) * 60
        if chave in _automatico["feitos"] or chave in _automatico["cancelados"]:
            continue
        if agora >= alvo - 60 and chave not in _automatico["avisados"]:
            _automatico["avisados"].add(chave)
        if alvo <= agora <= alvo + ATRASO_MAXIMO_S:
            _automatico["feitos"].add(chave)
            threading.Thread(target=_rodar_automatico, args=(cue,), daemon=True).start()
            feito.append(cue.get("id"))
    return feito


def _vigiar_horarios():
    while True:
        try:
            _olhar_horarios()
        except Exception as erro:
            print("  [horarios] tropecou: {}".format(str(erro)[:120]))
        time.sleep(10)


def _retrato_automatico():
    """O que o painel mostra: a hora do culto, o que roda no proximo minuto
    (com Cancelar), o pedido da transmissao e a janela da live."""
    hora, de_onde = _hora_do_culto_hoje()
    guardada = _ler_hora_guardada()
    inicio = _inicio_do_culto_ts()
    agora = time.time()
    em_breve = []
    if inicio is not None:
        for cue in _cues_por_id.values():
            antes = cue.get("antes_min")
            chave = _chave_auto(cue.get("id"))
            if not antes or chave in _automatico["feitos"] or chave in _automatico["cancelados"]:
                continue
            alvo = inicio - float(antes) * 60
            if alvo - 60 <= agora < alvo:
                em_breve.append({"id": cue.get("id"), "nome": cue.get("nome") or cue.get("id"), "em_s": int(alvo - agora)})
    conf = _conf_operador()
    with _tranca_estado:
        obs = dict(_estado.get("obs") or {})
    antes_tx = int(conf.get("transmissao_antes_min") or 0)
    pedir_tx = bool(inicio is not None and antes_tx > 0 and obs and not obs.get("transmitindo")
                    and inicio - antes_tx * 60 <= agora <= inicio + 30 * 60
                    and _automatico["transmissao_dispensada"] != _hoje_str()
                    and _estado_do_culto.retrato()["estado"] != "pos")
    _, canal = _canal_da_igreja()
    yt = _yt_painel.get("dados") or {}
    pedir_live = bool(inicio is not None and canal is not None and inicio - LIVE_ANTES_MIN * 60 <= agora <= inicio
                      and _automatico["live_dispensada"] != _hoje_str() and not obs.get("transmitindo"))
    repertorio = _pecas.get("repertorio")
    try:
        culto = repertorio.culto() if repertorio is not None and hasattr(repertorio, "culto") else None
    except Exception:
        culto = None
    sugestao_titulo = yt.get("titulo") or ""
    if culto and str(culto.get("date") or "")[:10] == _hoje_str() and culto.get("name"):
        sugestao_titulo = "{} · {}".format(culto["name"], time.strftime("%d/%m/%Y"))
    return {"hora": hora, "de_onde": de_onde,
            "sugestao_hora": hora or _hora_do_churchmanager_hoje() or guardada.get("ultima") or "",
            "em_breve": em_breve, "pedir_transmissao": pedir_tx,
            "live": {"pedir": pedir_live, "titulo": sugestao_titulo, "atual": yt.get("titulo"),
                     "publica": yt.get("publica")}}


def _preparar_live(titulo, descricao, privacidade):
    """(corpo, codigo). Muda a live de hoje (ativa ou agendada) ou cria uma."""
    if privacidade not in ("public", "unlisted", "private"):
        privacidade = "unlisted"
    if not titulo:
        return {"erro": "escreva o título da live"}, 400
    _, canal = _canal_da_igreja()
    if canal is None or not canal["cliente"].autorizado():
        return {"erro": "o canal do YouTube não está autorizado neste PC (tela YouTube)"}, 409
    cliente = canal["cliente"]
    try:
        atual = cliente.transmissao("active") or cliente.transmissao("upcoming")
        if atual:
            cliente.atualizar(atual, titulo=titulo, descricao=descricao or None, privacidade=privacidade)
            feito = "atualizada"
        else:
            id_stream, _ = _chave_do_obs_no_youtube(cliente)
            if not id_stream:
                return {"erro": "não consegui saber qual chave o OBS usa"}, 409
            cliente.preparar(titulo, id_stream, privacidade=privacidade, descricao=descricao or None)
            feito = "criada"
    except mod_youtube.ErroYouTube as erro:
        return {"erro": "o YouTube recusou: " + str(erro)[:140]}, 400
    _yt_painel["pedir"] = True
    return {"ok": True, "titulo": "Live " + feito + ": " + titulo,
            "detalhe": {"public": "pública", "unlisted": "não listada", "private": "privada"}[privacidade]}, 200


def _vigiar_dispositivos():
    sensor = mod_sensor_obs.Sensor(lambda: _contexto.get("obs"), lambda: _pecas.get("medidor"),
                                   lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "ponte"))
    while True:
        time.sleep(5)
        try:
            if _conf_operador().get("reativar_sozinho", True) is not False:
                sensor.olhar()
        except Exception as erro:
            print("  [sensor] tropecou: {}".format(str(erro)[:120]))


def _vigiar_chave_do_youtube():
    """A chave do OBS e conferida sozinha de 2 em 2 minutos e, se estiver
    errada, corrigida — SO com o OBS fora do ar (06/12/2026). Com a live no ar
    nunca troca: so o painel avisa. `operador.chave_automatica: false` desliga."""
    ultimo = {"estado": None}
    while True:
        time.sleep(120)
        try:
            if _conf_operador().get("chave_automatica", True) is False or _contexto.get("obs") is None:
                continue
            with _tranca_estado:
                obs = dict(_estado.get("obs") or {})
            if not obs or obs.get("transmitindo"):
                continue
            valor = _conferir_canal()
            if valor.get("estado") == "outro" and valor.get("pode_corrigir"):
                corpo, codigo = _corrigir_canal()
                _anotar("Chave do YouTube corrigida sozinha", codigo == 200 and bool(corpo.get("ok")),
                        corpo.get("detalhe") or corpo.get("erro") or "", "ponte")
            elif valor.get("estado") != ultimo["estado"] and valor.get("estado") == "certo":
                _anotar("Chave do YouTube conferida", True, valor.get("texto") or "", "ponte")
            ultimo["estado"] = valor.get("estado")
        except Exception as erro:
            print("  [youtube] conferir a chave tropecou: {}".format(str(erro)[:120]))


# -- Plano do dia (13/12/2026) -------------------------------------------------
# A tela do primeiro momento da ordem: o que cada vaga vai usar, a hora e a
# ordem do culto, o titulo da live e a conferencia (medidos + itens manuais).
# Os dados moram em ponte/plano_do_dia.py; aqui so a leitura e as acoes.
CONFERENCIA_MANUAL_PADRAO = [{"id": "microfones", "rotulo": "Microfones"}]
YOUTUBE_SEM_AUTORIZACAO = "YouTube não autorizado neste PC: confira o título à mão"


def _conferencia_manual():
    lista = ((_config.get("plano") or {}).get("conferencia_manual")
             if isinstance(_config.get("plano"), dict) else None)
    if not isinstance(lista, list) or not lista:
        lista = CONFERENCIA_MANUAL_PADRAO
    return [{"id": str(i["id"]), "rotulo": str(i.get("rotulo") or i["id"])}
            for i in lista if isinstance(i, dict) and i.get("id")]


def _conferencia_do_plano(conferidos):
    """Pontos da conferencia: o que a Ponte mede (sem ir a rede: sai do que as
    threads ja leram) e os itens manuais, que se marcam com um toque."""
    sistemas = {s["nome"]: s for s in _sistemas_do_painel()}
    itens = []

    def do_sistema(id_, rotulo, nome, ok_dica):
        s = sistemas.get(nome) or {"estado": "desligado"}
        if s["estado"] == "desligado":
            itens.append({"id": id_, "rotulo": rotulo, "estado": "atencao", "dica": rotulo + ": desligado neste PC", "manual": False})
        else:
            itens.append({"id": id_, "rotulo": rotulo, "estado": "ok" if s["estado"] == "ok" else "erro",
                          "dica": rotulo + ": " + (ok_dica if s["estado"] == "ok" else s.get("detalhe") or "com problema"),
                          "manual": False})

    do_sistema("obs", "OBS", "Transmissão", "conectado")
    do_sistema("holyrics", "Holyrics", "Telão", "conectado")
    do_sistema("luz", "Luz", "Luz", "envio ativo")
    som = next((m for m in _maquinas_do_painel() if m["papel"] == "som"), None)
    if som is None:
        itens.append({"id": "som", "rotulo": "Som", "estado": "atencao", "dica": "Som: o PC do som não apareceu", "manual": False})
    else:
        itens.append({"id": "som", "rotulo": "Som", "estado": "ok" if som["viva"] else "erro",
                      "dica": "Som: " + ("PC do som ligado" if som["viva"] else "o PC do som parou de responder"), "manual": False})
    with _tranca_canal:
        canal = dict(_canal["valor"]) if _canal["valor"] else None
    if canal is None:
        itens.append({"id": "canal", "rotulo": "Canal", "estado": "atencao", "dica": "Canal: chave ainda não conferida", "manual": False})
    else:
        estado = {"certo": "ok", "outro": "erro"}.get(canal.get("estado"), "atencao")
        itens.append({"id": "canal", "rotulo": "Canal", "estado": estado, "dica": "Canal: " + str(canal.get("texto") or canal.get("estado")), "manual": False})
    with _tranca_estado:
        disco = (_estado.get("obs") or {}).get("disco_mb")
    if not isinstance(disco, (int, float)):
        itens.append({"id": "disco", "rotulo": "Disco", "estado": "atencao", "dica": "Disco do notebook: sem leitura do OBS", "manual": False})
    else:
        gb = int(disco / 1024)
        estado = "erro" if gb < mod_ao_vivo.DISCO_VERMELHO_GB else ("atencao" if gb < mod_ao_vivo.DISCO_AMARELO_GB else "ok")
        itens.append({"id": "disco", "rotulo": "Disco", "estado": estado, "dica": "Disco do notebook: {} GB livres".format(gb), "manual": False})
    # Midia por link do culto montado: baixada antes do culto (so aparece quando ha).
    links = _culto["links"].retrato() if _culto["links"] is not None else []
    if links:
        prontos = sum(1 for x in links if x["estado"] == "pronto")
        com_erro = [x for x in links if x["estado"] == "erro"]
        estado = "erro" if com_erro else ("ok" if prontos == len(links) else "atencao")
        dica = "Mídia por link: {} de {} pronta{}".format(prontos, len(links), "s" if len(links) > 1 else "")
        if com_erro:
            dica += " · " + str(com_erro[0]["nome"]) + ": " + str(com_erro[0].get("erro") or "não baixou")
        elif prontos < len(links):
            dica += " · baixando"
        itens.append({"id": "midia_link", "rotulo": "Mídia", "estado": estado, "dica": dica, "manual": False})
    for m in _conferencia_manual():
        feito = bool(conferidos.get(m["id"]))
        itens.append({"id": m["id"], "rotulo": m["rotulo"], "estado": "ok" if feito else "manual",
                      "dica": m["rotulo"] + (": conferido" if feito else ": toque quando conferir"), "manual": True})
    return itens


def _hora_prevista(cue, inicio):
    antes = cue.get("antes_min")
    if inicio is None or not antes:
        return None
    try:
        return time.strftime("%H:%M", time.localtime(inicio - float(antes) * 60))
    except (TypeError, ValueError):
        return None


def _retrato_do_plano():
    plano = _plano.retrato()
    vagas = mod_plano.vagas_do_plano(_config, _cues_por_id)   # so as que as cues deste PC usam
    with _tranca_ordem:
        ids = [m for m in _ordem["momentos"] if m != "plano_do_dia"]
    inicio = _inicio_do_culto_ts()
    momentos = []
    for m in ids:
        cue = _cues_por_id.get(m) or {}
        dela = [v for v in vagas if v.get("momento") == m]
        if any(v.get("obrigatoria") and not plano["vagas"].get(v["id"]) for v in dela):
            estado = "falta"
        elif dela and all(not v.get("obrigatoria") and not plano["vagas"].get(v["id"]) for v in dela):
            estado = "opcional"
        else:
            estado = "pronto"
        momentos.append({"id": m, "nome": cue.get("nome", m), "tipo": mod_operador.tipo_do_momento(m, cue, _config),
                         "hora_prevista": _hora_prevista(cue, inicio), "vagas": [v["id"] for v in dela], "estado": estado})
    repertorio = _pecas.get("repertorio")
    try:
        do_dia = repertorio.musicas() if repertorio is not None else []
    except Exception:
        do_dia = []
    musicas = [{"titulo": str(m.get("titulo") or ""), "falta_letra": not m.get("holyrics_id")} for m in do_dia or []]
    try:
        culto = repertorio.culto() if repertorio is not None and hasattr(repertorio, "culto") else None
    except Exception:
        culto = None
    nome = culto.get("name") if culto and str(culto.get("date") or "")[:10] == plano["dia"] and culto.get("name") else "Culto"
    return {"plano": plano, "vagas": vagas, "momentos": momentos, "prontos": _plano.prontos(ids, vagas),
            "musicas": musicas, "conferencia": _conferencia_do_plano(plano["conferidos"]),
            "titulo_sugerido": mod_plano.titulo_sugerido(plano["dia"], nome), "hora_do_culto": _hora_do_culto()}


@app.get("/api/operador/plano")
def operador_plano():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    return jsonify(_retrato_do_plano())


def _ref_de_vaga_valida(vaga, ref):
    """(ref normalizada, erro). Ref vazia limpa a vaga."""
    ref = str(ref or "").strip()
    if not ref:
        return None, None
    tipo = vaga.get("tipo")
    if len(ref) > (300 if tipo in ("playlist", "video", "imagem") else 200):
        return None, "texto longo demais"
    if tipo == "playlist":
        if not mod_ajustes._ABRIR.match(mod_ajustes.endereco_para_abrir(ref)):
            return None, "link de playlist não aceito: use https://open.spotify.com/… ou spotify:…"
    elif tipo in ("video", "imagem"):
        rel = ref[len(tipo) + 1:] if ref.startswith(tipo + ":") else ""
        partes = rel.replace("\\", "/").split("/")
        if not rel or rel.startswith("/") or ":" in rel or any(x in ("", ".", "..") for x in partes):
            return None, "escolha um arquivo da pasta de mídia do Holyrics"
    elif tipo == "luz":
        cenas = {str(n) for n in (_contexto.get("looks") or {}) if str(n) != "apagar"}
        if cenas and ref not in cenas:
            return None, "essa cena de luz não existe"
    return ref, None


def _acao_do_plano(tipo, dados):
    """(corpo, codigo) das acoes da tela do Plano do dia."""
    if tipo == "plano_vaga":
        vaga = next((v for v in mod_plano.vagas_do_config(_config) if v["id"] == str(dados.get("vaga") or "")), None)
        if vaga is None:
            return {"erro": "vaga desconhecida"}, 400
        ref, erro = _ref_de_vaga_valida(vaga, dados.get("ref"))
        if erro:
            return {"erro": erro}, 400
        _plano.definir_vaga(vaga["id"], ref)
        return {"ok": True, "titulo": vaga.get("rotulo") or vaga["id"], "detalhe": "escolhida" if ref else "vazia"}, 200
    if tipo == "plano_hora":
        hora = str(dados.get("hora") or "").strip()
        if not mod_plano._HORA.match(hora):
            return {"erro": "a hora tem que ser assim: 18:00"}, 400
        try:      # a Base primeiro: recusada, o Plano do dia tambem nao muda
            _guardar_hora_do_culto(hora)
        except _FALHA_AO_GRAVAR as erro:
            return {"erro": "não deu para gravar: {}".format(erro)}, 500
        _plano.definir_hora(hora)
        return {"ok": True, "titulo": "Culto às " + hora, "detalhe": "os horários automáticos contam a partir daqui"}, 200
    if tipo == "plano_ordem":
        ordem_id = str(dados.get("ordem") or "")
        if ordem_id not in _ordens_por_id:
            return {"erro": "essa ordem não existe"}, 400
        # So antes de o culto andar: com o ponteiro num momento depois do Plano
        # (ou o culto em andamento), trocar a ordem zeraria onde o culto esta.
        with _tranca_ordem:
            atual = _retrato_da_ordem()["atual_id"]
        if _estado_do_culto.retrato()["estado"] == "culto" or (atual is not None and atual != "plano_do_dia"):
            return {"erro": "o culto já começou: troque a ordem antes do pré-culto"}, 409
        with _tranca_ordem:
            trocou = False
            if _ordem["id"] != ordem_id:
                novos = _ordens_por_id[ordem_id]["momentos"]
                # Estava no Plano do dia: continua nele, na ordem nova.
                volta = novos.index("plano_do_dia") if atual == "plano_do_dia" and "plano_do_dia" in novos else None
                trocou = _carregar_ordem(ordem_id, atual=volta)
        if trocou:
            _salvar_ponteiro()
        _plano.definir_ordem(ordem_id)
        return {"ok": True, "titulo": "Ordem: " + _ordens_por_id[ordem_id]["nome"], "detalhe": ""}, 200
    if tipo == "plano_titulo":
        _plano.definir_titulo(str(dados.get("titulo") or "").strip())
        return {"ok": True, "titulo": "Título guardado", "detalhe": "toque Aplicar para mandar ao YouTube"}, 200
    if tipo == "plano_titulo_aplicar":
        titulo = str(dados.get("titulo") or _plano.retrato()["titulo_youtube"]).strip()[:100]
        if not titulo:
            return {"erro": "escreva o título da live"}, 400
        _plano.definir_titulo(titulo)
        if not any(c["cliente"].autorizado() for c in (_contexto.get("youtube") or {}).values()):
            return {"erro": YOUTUBE_SEM_AUTORIZACAO}, 409
        feito = _configurar_live(titulo)
        if not feito.get("ok"):
            # Falha (ou so em parte): a tela mostra como erro, e fica no historico.
            _anotar(feito.get("titulo") or "Live não configurada", False, feito.get("detalhe") or "", _autor())
            return {"erro": "{}: {}".format(feito.get("titulo") or "Live não configurada", feito.get("detalhe") or "")}, 502
        return feito, 200
    if tipo == "plano_conferido":
        ident = str(dados.get("id") or "")
        validos = {m["id"]: m["rotulo"] for m in _conferencia_manual()}
        validos.update({v["id"]: v.get("rotulo") or v["id"] for v in mod_plano.vagas_do_config(_config)})
        if ident not in validos:
            return {"erro": "item de conferência desconhecido"}, 400
        feito = bool(dados.get("conferido"))
        _plano.marcar_conferido(ident, feito)
        return {"ok": True, "titulo": validos[ident], "detalhe": "conferido" if feito else "a conferir"}, 200
    return {"erro": "o painel do operador não sabe fazer isso"}, 400


def _acao_do_operador(dados):
    dados = dados if isinstance(dados, dict) else {}
    tipo = str(dados.get("tipo") or "")
    if tipo in mod_operador.DO_PAINEL:
        if tipo == "recado" and not str(dados.get("id") or "").startswith("recado_"):
            return {"erro": "recado desconhecido"}, 400
        # Abrir a live ao publico e uma mudanca sensivel (spec §6).
        if tipo == "visibilidade" and dados.get("valor") == "public" and not dados.get("confirmado"):
            return {"erro": "abrir a transmissão para o público precisa de confirmação", "confirmar": True}, 409
        return _acao_do_painel(dados, _autor())
    if tipo not in mod_operador.ACOES:
        return {"erro": "o painel do operador não sabe fazer isso"}, 400
    titulo = tipo
    try:
        if tipo == "momento" and dados.get("item"):
            corpo, codigo = _marcar_item_do_roteiro(str(dados["item"]))
            if codigo != 200:
                return corpo, codigo
            resultado = corpo
        elif tipo == "momento" and _plano_ja_passou(str(dados.get("momento") or "")):
            # Com o culto andando, o Plano do dia so abre a tela: o ponteiro
            # fica onde esta e o condutor nao fica sabendo de troca nenhuma.
            resultado = {"ok": True, "momento": "plano_do_dia", "titulo": "Plano do dia",
                         "detalhe": "o momento do culto não mudou", "paineis": ["plano"]}
        elif tipo == "momento":
            if _conf_operador().get("momento_executa", True):
                corpo, codigo = _entrar_no_momento(str(dados.get("momento") or ""), dados.get("versao"))
            else:
                corpo, codigo = _marcar_momento(str(dados.get("momento") or ""), dados.get("versao"))
            if codigo != 200:
                return corpo, codigo
            resultado = corpo
        elif tipo.startswith("plano_"):
            corpo, codigo = _acao_do_plano(tipo, dados)
            if codigo != 200:
                return corpo, codigo
            resultado = corpo
        elif tipo == "momento_criticos":
            corpo, codigo = _confirmar_criticos(str(dados.get("momento") or ""), bool(dados.get("confirmado")),
                                                bool(dados.get("mesmo_assim")))
            if codigo != 200:
                return corpo, codigo
            resultado = corpo
        elif tipo == "momento_desfazer":
            corpo, codigo = _desfazer_momento(str(dados.get("momento") or ""))
            if codigo != 200:
                return corpo, codigo
            resultado = corpo
        elif tipo == "biblia_versao":
            versao = str(dados.get("versao") or "").strip()
            conhecidas = {v["id"] for v in _ler_versoes_biblia()}
            if versao and conhecidas and versao not in conhecidas:
                return {"erro": "essa Bíblia não está instalada no Holyrics"}, 400
            try:
                _definir_versao_biblia(versao)
            except ValueError as erro:
                return {"erro": str(erro)}, 400
            resultado = {"ok": True, "titulo": "Bíblia: " + (versao or "a padrão do Holyrics"),
                         "detalhe": "vale a partir do próximo versículo"}
        elif tipo == "luz_fixa":
            _definir_luz_fixa(bool(dados.get("ligar")))
            resultado = {"ok": True, "titulo": "Luz fixa " + ("ligada" if dados.get("ligar") else "desligada"),
                         "detalhe": "os momentos não trocam a luz" if dados.get("ligar") else "os momentos voltam a trocar a luz"}
        elif tipo == "momento_aplicar":
            momento = str(dados.get("momento") or "")
            # "item:<id>": as acoes de um item do culto montado (Ações do momento, Testar da /etapas).
            cue = _cue_montada(momento[5:]) if momento.startswith("item:") else _cues_por_id.get(momento)
            if cue is None:
                return {"erro": "esse momento não existe"}, 404
            passos = [p for p in (cue.get("passos") or []) if isinstance(p, dict)]
            escolhidos = dados.get("passos")
            if isinstance(escolhidos, list):
                passos = [p for i, p in enumerate(passos) if i in {int(x) for x in escolhidos if str(x).isdigit()}]
            if not passos:
                return {"erro": "nenhuma ação escolhida"}, 400
            if any(mod_operador.passo_critico(p) for p in passos) and not dados.get("confirmado"):
                return {"erro": "estas ações tiram algo do ar ou apagam a luz: confirme antes",
                        "confirmar": True}, 409
            if not _tranca_de_cue.acquire(blocking=False):
                return {"erro": "outra ação ainda está rodando. Espere um instante.", "ocupado": True}, 409
            cena_antes = _cena_no_ar()
            try:
                feitos = executar(_com_luz_do_plano(_com_hora_do_culto({"passos": passos, "nome": cue.get("nome", momento)})), _contexto)
            finally:
                _tranca_de_cue.release()
            _agendar_desfazer(cue, cena_antes)
            resultado = _resultado_de(feitos, "Ações de " + str(cue.get("nome", momento)))
        elif tipo == "hora_culto":
            hora = str(dados.get("hora") or "").strip()
            if not re.fullmatch(r"([01]?\d|2[0-3]):[0-5]\d", hora):
                return {"erro": "a hora tem que ser assim: 18:00"}, 400
            hora = hora.zfill(5)
            _guardar_hora_do_culto(hora)
            _plano.definir_hora(hora)      # o Plano do dia mostra a mesma hora
            resultado = {"ok": True, "titulo": "Culto às " + hora, "detalhe": "os horários automáticos contam a partir daqui"}
        elif tipo == "automatico_cancelar":
            _automatico["cancelados"].add(_chave_auto(str(dados.get("id") or "")))
            resultado = {"ok": True, "titulo": "Ação automática cancelada", "detalhe": "não roda hoje"}
        elif tipo == "transmissao_dispensar":
            _automatico["transmissao_dispensada"] = _hoje_str()
            resultado = {"ok": True, "titulo": "Aviso da transmissão dispensado", "detalhe": "inicie pelo botão Transmitir"}
        elif tipo == "live_dispensar":
            _automatico["live_dispensada"] = _hoje_str()
            resultado = {"ok": True, "titulo": "Dados da live", "detalhe": "dá para mudar na tela YouTube"}
        elif tipo == "live_dados":
            corpo, codigo = _preparar_live(str(dados.get("titulo") or "").strip()[:100],
                                           str(dados.get("descricao") or "")[:4800],
                                           str(dados.get("privacidade") or "unlisted"))
            if codigo != 200:
                return corpo, codigo
            _automatico["live_dispensada"] = _hoje_str()
            resultado = corpo
        elif tipo == "culto_novo":
            # Ao abrir a Ponte: deixa o painel pronto para um culto novo. Nunca
            # no meio de um culto: com gravacao ou transmissao no ar, ou com o
            # culto em andamento, nao mexe em nada.
            with _tranca_estado:
                obs = dict(_estado.get("obs") or {})
            antes = _estado_do_culto.retrato()["estado"]
            if obs.get("gravando") or obs.get("transmitindo") or antes == "culto":
                return {"ok": True, "titulo": "Culto em andamento" if antes == "culto" else "Gravação ou live no ar",
                        "detalhe": "o painel continua onde estava", "mantido": True}, 200
            if antes == "preparacao":
                # Ja em preparacao (reabriu a Ponte, ou o dia virou): nada a
                # zerar, e o momento que o operador ja marcou fica.
                return {"ok": True, "titulo": "Preparação", "detalhe": "o painel continua onde estava", "mantido": True}, 200
            # Pos-culto ou finalizado: e o segundo culto do dia.
            _estado_do_culto.ir("preparacao")
            _esquecer_musica_ambiente()
            if _chegada is not None:
                _chegada.recomecar()
            with _tranca_ordem:
                primeiro = _ordem["momentos"][0] if _ordem.get("momentos") else None
            if primeiro is not None:
                _marcar_momento(primeiro)
            resultado = {"ok": True, "titulo": "Culto novo", "detalhe": "painel na preparação; nenhum equipamento foi acionado"}
        elif tipo == "estado":
            novo = str(dados.get("estado") or "")
            if novo not in mod_operador.ESTADOS:
                return {"erro": "estado desconhecido"}, 400
            # Reabrir um culto encerrado: so com confirmacao, e sem religar
            # transmissao nem gravacao (isso continua sendo botao proprio).
            if novo == "culto" and _estado_do_culto.retrato()["estado"] in ("pos", "finalizado") and not dados.get("confirmado"):
                return {"erro": "reabrir o culto encerrado? A transmissão e a gravação não voltam sozinhas", "confirmar": True}, 409
            culto = _estado_do_culto.ir(novo)
            if novo == "preparacao":
                # Culto novo: a musica do culto anterior nao vale mais. Em
                # "culto" a marca fica: a Abertura ainda precisa pausar.
                _esquecer_musica_ambiente()
            resultado = {"ok": True, "titulo": culto["nome"], "detalhe": "nenhum equipamento foi acionado"}
        elif tipo == "obs_cena":
            cliente = _contexto.get("obs")
            if cliente is None:
                return {"erro": "a transmissão está desligada neste PC"}, 400
            cena = str(dados.get("cena") or "")
            with _tranca_estado:
                cenas = (_estado.get("obs") or {}).get("cenas") or []
            if cena not in cenas:
                return {"erro": "essa cena não existe no OBS"}, 404
            previa = dados.get("destino") == "previa"
            if previa:
                cliente.pedir("SetCurrentPreviewScene", {"sceneName": cena})
            else:
                cliente.pedir("SetCurrentProgramScene", {"sceneName": cena})
            _pedir_estado_ja()
            titulo = ("Prévia: " if previa else "No ar: ") + (_nome_de_cena(cena) or cena)
            resultado = {"ok": True, "titulo": titulo, "detalhe": "confirmado pelo OBS"}
        elif tipo == "agenda_projetor":
            agenda = _agenda_projetor()
            if agenda is None:
                return {"erro": "só o PC da projeção abre a agenda no projetor"}, 400
            if dados.get("ligar") is False:
                agenda.fechar()
                resultado = {"ok": True, "titulo": "Agenda tirada do projetor", "detalhe": "a janela da agenda foi fechada"}
            else:
                try:
                    tela = agenda.abrir(str(dados.get("tela") or "") or None)
                except mod_agenda_projetor.ErroAgenda as erro:
                    return {"erro": str(erro)}, 400
                resultado = {"ok": True, "titulo": "Agenda no projetor",
                             "detalhe": "aberta em {} ({}x{})".format(tela.get("monitor") or tela.get("nome"),
                                                                    tela.get("largura"), tela.get("altura"))}
        elif tipo == "consertar":
            # O botao da chave de fenda (06/12/2026): tenta resolver o que costuma
            # travar — cameras e audio do OBS, o retorno da TV e a chave do
            # YouTube (esta so fora do ar). O sensor ja faz sozinho; isto e o
            # "faz agora" de quem esta vendo o problema.
            with _tranca_estado:
                obs = dict(_estado.get("obs") or {})
            no_ar = bool(obs.get("transmitindo") or obs.get("gravando"))
            if no_ar and not dados.get("confirmado"):
                return {"erro": "As câmeras e o áudio piscam por 1 a 3 segundos enquanto reiniciam.", "confirmar": True}, 409
            partes, ok = [], True
            cliente = _contexto.get("obs")
            if cliente is not None:
                from ponte import obs_dispositivos
                try:
                    feitos = obs_dispositivos.reativar(cliente)
                    bons = [f["nome"] for f in feitos if f["ok"]]
                    ruins = [f["nome"] for f in feitos if not f["ok"]]
                    if not feitos:
                        partes.append("nenhuma câmera ou áudio de dispositivo no OBS")
                    if bons:
                        partes.append("reativei " + ", ".join(bons))
                    if ruins:
                        partes.append("não consegui reativar " + ", ".join(ruins))
                    ok = ok and all(f["ok"] for f in feitos)
                except Exception as erro:
                    partes.append("OBS: " + str(erro)[:80]); ok = False
            else:
                partes.append("OBS não responde"); ok = False
            vigia = _vigia.get("valor")
            if vigia is not None:
                vigia.tentar_agora()
                partes.append("TV: tentando abrir o retorno")
            if not obs.get("transmitindo") and _canal_da_igreja()[1] is not None:
                try:
                    valor = _conferir_canal()
                    if valor.get("estado") == "outro" and valor.get("pode_corrigir"):
                        corpo_c, _ = _corrigir_canal()
                        partes.append("chave do YouTube corrigida" if corpo_c.get("ok") else "chave do YouTube: " + str(corpo_c.get("erro") or ""))
                    elif valor.get("estado") == "certo":
                        partes.append("chave do YouTube certa")
                except Exception:
                    pass
            resultado = {"ok": ok, "titulo": "Consertar", "detalhe": "; ".join(partes)}
        elif tipo == "obs_reativar":
            cliente = _contexto.get("obs")
            if cliente is None:
                return {"erro": "a transmissão está desligada neste PC"}, 400
            with _tranca_estado:
                obs = dict(_estado.get("obs") or {})
            if (obs.get("transmitindo") or obs.get("gravando")) and not dados.get("confirmado"):
                return {"erro": "As câmeras e o áudio piscam por 1 a 3 segundos enquanto reiniciam.", "confirmar": True}, 409
            from ponte import obs_dispositivos
            feitos = obs_dispositivos.reativar(cliente, so=str(dados.get("fonte") or "") or None)
            if not feitos:
                return {"erro": "não achei fonte de câmera ou de áudio no OBS"}, 404
            certos = [f["nome"] for f in feitos if f["ok"]]
            errados = [f["nome"] + " (" + f["texto"] + ")" for f in feitos if not f["ok"]]
            resultado = {"ok": not errados, "titulo": "Câmeras e áudio reativados" if not errados else "Reativei parte das fontes",
                         "detalhe": ", ".join(certos) + ("; não deu: " + ", ".join(errados) if errados else "")}
        elif tipo == "obs_cortar":
            cliente = _contexto.get("obs")
            if cliente is None:
                return {"erro": "a transmissão está desligada neste PC"}, 400
            cliente.pedir("TriggerStudioModeTransition")
            _pedir_estado_ja()
            resultado = {"ok": True, "titulo": "Prévia posta no ar", "detalhe": "confirmado pelo OBS"}
        elif tipo == "gravar":
            ligar = bool(dados.get("ligar"))
            if not ligar and not dados.get("confirmado"):
                return {"erro": "parar a gravação precisa de confirmação", "confirmar": True}, 409
            resultado = _resultado_de(_passos_de_obs("StartRecord" if ligar else "StopRecord"),
                                      "Gravação iniciada" if ligar else "Gravação parada")
            _pedir_estado_ja()
        elif tipo == "transmitir":
            ligar = bool(dados.get("ligar"))
            if not dados.get("confirmado"):
                return {"erro": "confirme antes", "confirmar": True}, 409
            passos, recusa = _rodar_com_salvaguardas(
                [{"obs": {"requestType": "StartStream" if ligar else "StopStream"}}],
                "Transmissão", bool(dados.get("mesmo_assim")))
            if recusa is not None:
                return recusa
            resultado = _resultado_de(passos, "Transmissão iniciada" if ligar else "Transmissão parada")
            _pedir_estado_ja()
        elif tipo == "encerrar_culto":
            # Transmissao e gravacao juntas, cada uma com seu resultado. A luz
            # e o telao ficam como estao. A musica ambiente tenta tocar.
            if not dados.get("confirmado"):
                return {"erro": "confirme antes", "confirmar": True}, 409
            passos, _ = _rodar_com_salvaguardas(
                [{"obs": {"requestType": "StopStream"}}, {"obs": {"requestType": "StopRecord"}}], "Encerrar")
            ok_musica, texto_musica = mod_encerramento.abrir_playlist(
                (_config.get("spotify") or {}).get("playlist") if (_config.get("spotify") or {}).get("ativo", True) else None,
                isolado=bool(_config.get("_isolado")))
            passos.append({"rotulo": "Música ambiente", "estado": "ok" if ok_musica else "pulado", "detalhe": texto_musica})
            if ok_musica:
                _encerramento.marcar("musica", True, texto_musica)
            resultado = _resultado_de(passos, "Culto encerrado")
            _estado_do_culto.ir("pos")
            _pedir_estado_ja()
        elif tipo == "musica":
            cliente = _contexto.get("holyrics")
            if cliente is None:
                return {"erro": "o telão está desligado neste PC"}, 400
            condutor = _pecas.get("condutor")
            do_dia = str(dados.get("do_dia") or "")
            if do_dia and condutor is not None:
                # Musica do dia: entra pelo condutor (o resto do painel sabe
                # qual e), mas a luz continua na mao do operador.
                _projecao._guardar_anterior()
                corpo, codigo = condutor.ir_musica(do_dia)
                if codigo != 200:
                    return corpo, codigo
                try:
                    condutor.luz_na_mao()
                except Exception:
                    pass
                if dados.get("slide"):
                    # Da previa: a partir deste slide.
                    try:
                        _projecao.adaptador.passar(int(dados["slide"]))
                    except Exception:
                        pass
                # Musica do dia e louvor: o contexto acompanha, sem acionar nada.
                if _ao_vivo["valor"] is not None:
                    louvor = next((c for c in _ao_vivo["valor"].momentos_do_louvor()
                                   if c in _ordem["momentos"]), None)
                    if louvor is not None and _ordem_agora().get("atual_id") != louvor:
                        _marcar_momento(louvor)
                resultado = {"ok": corpo.get("ok", True) is not False, "titulo": corpo.get("titulo") or "Música",
                             "detalhe": corpo.get("detalhe") or "no telão"}
            else:
                hid = str(dados.get("holyrics_id") or "")
                if not hid:
                    return {"erro": "essa música não tem letra no Holyrics"}, 400
                if condutor is not None and condutor.tem_musica():
                    condutor.encerrar()
                item = {"tipo": "musica", "ref": hid, "titulo": str(dados.get("titulo") or hid)[:60]}
                try:
                    if int(dados.get("slide") or 0) > 0:
                        item["slide"] = int(dados["slide"])      # da previa: a partir deste slide
                except (TypeError, ValueError):
                    pass
                _projecao.mostrar(item)
                resultado = {"ok": True, "titulo": "Música: " + str(dados.get("titulo") or hid)[:60],
                             "detalhe": "aceito pelo Holyrics"}
        elif tipo == "versiculo":
            cliente = _contexto.get("holyrics")
            if cliente is None:
                return {"erro": "o telão está desligado neste PC"}, 400
            ref = _ler_ref_tolerante(dados.get("referencia"))
            if ref is None:
                return {"erro": "não entendi a referência. Ex.: Jo 3:16, Sl 23, 1Co 13:4-7"}, 400
            condutor = _pecas.get("condutor")
            if condutor is not None and condutor.tem_musica():
                condutor.encerrar()
            conf_v = dict(_conf_operador().get("versiculo") or {})
            # Versao so desta vez (06/12/2026): os botoes ACF/NVI... do versiculo no
            # ar reprojetam nele, sem mudar a padrao (a caixinha da busca).
            versao = str(dados.get("versao") or "").strip()
            if versao:
                conhecidas = {v["id"] for v in _ler_versoes_biblia()}
                if not re.fullmatch(r"[\w\-]{1,30}", versao) or (conhecidas and versao not in conhecidas):
                    return {"erro": "essa Bíblia não está instalada no Holyrics"}, 400
                conf_v["versao"] = versao
            _projecao.mostrar({"tipo": "versiculo", "ref": ref, "titulo": ref["texto"]}, conf_versiculo=conf_v)
            resultado = {"ok": True, "titulo": "Versículo: " + ref["texto"] + (" (" + versao + ")" if versao else ""),
                         "detalhe": "aceito pelo Holyrics"}
        elif tipo == "aviso":
            # Texto digitado na hora, ou um pre-set salvo (preset: id).
            preset = _avisos.pegar(dados.get("preset")) if dados.get("preset") else None
            if dados.get("preset") and preset is None:
                return {"erro": "esse aviso salvo não existe mais"}, 404
            texto = preset["texto"] if preset else mod_avisos.limpar_texto(dados.get("texto"))
            destino = preset["destino"] if preset else str(dados.get("destino") or "")
            if not texto:
                return {"erro": "escreva o texto do aviso"}, 400
            if destino not in mod_avisos.DESTINOS:
                return {"erro": "escolha onde o aviso aparece: palco ou telão"}, 400
            cliente = _contexto.get("holyrics")
            if cliente is None:
                return {"erro": "o telão está desligado neste PC"}, 400
            if destino == "palco":
                cliente.pedir("SetTextCommunicationPanel", {"text": texto, "show": True})
                _recado_no_palco["texto"] = texto
                resultado = {"ok": True, "titulo": "Recado no palco: " + texto.split("\n")[0][:40],
                             "detalhe": "só o retorno do palco vê"}
            else:
                # Desde 06/12/2026 o aviso do telao vai na TARJA (o Alerta do
                # Holyrics), por cima da projecao, sem tapar a letra. A tarja e
                # a mesma do Pix: guarda o que estava nela para devolver ao tirar.
                if not _aviso_na_tarja.get("texto"):
                    try:
                        antes = cliente.pedir("GetAlert").get("data") or {}
                        _aviso_na_tarja["antes"] = {"text": str(antes.get("text") or ""), "show": bool(antes.get("show"))}
                    except Exception:
                        _aviso_na_tarja["antes"] = None
                linha = " · ".join(x.strip() for x in texto.split("\n") if x.strip())
                cliente.pedir("SetAlert", {"text": linha, "show": True})
                _aviso_na_tarja["texto"] = linha
                volta = (_aviso_na_tarja.get("antes") or {}).get("show")
                resultado = {"ok": True, "titulo": "Aviso na tarja do telão: " + linha[:40],
                             "detalhe": "ao tirar, o Pix volta" if volta else "aceito pelo Holyrics"}
        elif tipo == "midia_projetar":
            # Algo da aba Midia (ou da previa): uma pasta de imagens a partir
            # de um slide, uma imagem solta ou um video da pasta do Holyrics.
            if _contexto.get("holyrics") is None:
                return {"erro": "o telão está desligado neste PC"}, 400
            qual, ref = str(dados.get("qual") or ""), str(dados.get("ref") or "")
            raiz = _pasta_imagens()
            if qual == "pasta":
                arquivos = mod_midia.imagens_da_pasta(raiz, ref)
                if not arquivos:
                    return {"erro": "essa pasta não está nas imagens do Holyrics"}, 404
                try:
                    slide = max(0, min(int(dados.get("slide") or 0), len(arquivos) - 1))
                except (TypeError, ValueError):
                    slide = 0
                try:
                    _projecao.mostrar({"tipo": "imagem", "ref": ref, "titulo": ref})
                    if slide:
                        _projecao.adaptador.passar(slide)
                except Exception as erro:
                    return {"erro": "o Holyrics não abriu a pasta: " + str(erro)[:120]}, 502
                resultado = {"ok": True, "titulo": "No telão: " + ref + (" (imagem {})".format(slide + 1) if slide else ""),
                             "detalhe": "use Avançar e Voltar"}
            elif qual in ("imagem", "video"):
                try:
                    _projetar_midia(qual, ref)
                except _MidiaRecusada as erro:
                    return {"erro": str(erro)}, erro.codigo
                resultado = {"ok": True, "titulo": ("Vídeo" if qual == "video" else "Imagem") + " no telão: " + os.path.basename(ref)[:50],
                             "detalhe": "aceito pelo Holyrics"}
            else:
                return {"erro": "não sei projetar isso"}, 400
        elif tipo == "pasta_palavra":
            # Abre no telao uma pasta de imagens do Holyrics (os slides do
            # pregador) como apresentacao: Avancar e Voltar passam por elas.
            nome = str(dados.get("pasta") or "")
            if nome not in {x["nome"] for x in _pastas_da_palavra()}:
                return {"erro": "essa pasta não está nas imagens do Holyrics"}, 404
            try:
                _projecao.mostrar({"tipo": "imagem", "ref": nome, "titulo": "Palavra: " + nome})
            except Exception as erro:
                return {"erro": "o Holyrics não abriu a pasta: " + str(erro)[:120]}, 502
            resultado = {"ok": True, "titulo": "Palavra no telão: " + nome, "detalhe": "use Avançar e Voltar"}
        elif tipo == "aviso_tirar_telao":
            cliente = _contexto.get("holyrics")
            if cliente is None:
                return {"erro": "o telão está desligado neste PC"}, 400
            antes = _aviso_na_tarja.get("antes") or {}
            if antes.get("show") and antes.get("text"):
                cliente.pedir("SetAlert", {"text": antes["text"], "show": True})
                detalhe = "a tarja voltou ao que estava (o Pix)"
            else:
                cliente.pedir("SetAlert", {"text": antes.get("text") or "", "show": False})
                detalhe = "tarja escondida"
            _aviso_na_tarja.update({"texto": None, "antes": None})
            resultado = {"ok": True, "titulo": "Aviso tirado do telão", "detalhe": detalhe}
        elif tipo == "aviso_limpar_palco":
            cliente = _contexto.get("holyrics")
            if cliente is None:
                return {"erro": "o telão está desligado neste PC"}, 400
            cliente.pedir("SetTextCommunicationPanel", {"text": "", "show": False})
            _recado_no_palco["texto"] = None
            resultado = {"ok": True, "titulo": "Recado do palco limpo", "detalhe": "tudo certo"}
        elif tipo == "aviso_salvar":
            # So grava o pre-set: nao mostra nada em lugar nenhum.
            try:
                novo = _avisos.salvar(dados.get("nome"), dados.get("texto"), str(dados.get("destino") or ""))
            except ValueError as erro:
                return {"erro": str(erro)}, 400
            resultado = {"ok": True, "titulo": "Aviso salvo: " + novo["nome"], "detalhe": "nada foi mostrado"}
        elif tipo == "aviso_apagar":
            if not _avisos.apagar(dados.get("preset")):
                return {"erro": "esse aviso salvo não existe mais"}, 404
            resultado = {"ok": True, "titulo": "Aviso salvo apagado", "detalhe": "nada foi mostrado"}
        elif tipo == "telao_preta":
            cliente = _contexto.get("holyrics")
            if cliente is None:
                return {"erro": "o telão está desligado neste PC"}, 400
            ligar = bool(dados.get("ligar"))
            if ligar:
                ok, detalhe, _ = _f10_ou_imagem_preta(cliente)
                if not ok:
                    return {"erro": detalhe}, 409
            else:
                detalhe = "aceito pelo Holyrics"
                try:
                    cliente.pedir("SetF10", {"enable": False})
                except Exception as erro:
                    if not _recusa_sem_apresentacao(erro):
                        raise
                    detalhe = "não havia nada no telão"
            resultado = {"ok": True, "titulo": "Telão preto" if ligar else "Telão de volta", "detalhe": detalhe}
        elif tipo == "luz_cena":
            corpo, codigo = _acao_do_painel({"tipo": "cena_luz", "cena": dados.get("cena")}, _autor())
            if codigo != 200:
                return corpo, codigo
            _luz_ajuste.update({"cena": str(dados.get("cena") or ""), "ajustes": {}, "estudio": False})
            corpo["detalhe"] = "enviado; a luz não confirma se acendeu"
            # Cena com movimento padrao (salvo no estudio): entra junto.
            padrao = (_cenas_meta().get(str(dados.get("cena") or "")) or {}).get("movimento")
            if padrao:
                corpo_m, cod_m = _acao_do_painel({"tipo": "modo_luz", "modo": padrao}, _autor())
                corpo["detalhe"] += "; movimento " + padrao if cod_m == 200 else "; movimento não entrou"
            return corpo, 200
        elif tipo == "luz_apagar":
            if not dados.get("confirmado"):
                return {"erro": "apagar a luz precisa de confirmação", "confirmar": True}, 409
            return _acao_do_painel({"tipo": "apagar_luz"}, _autor())
        elif tipo == "canal_conferir":
            valor = _conferir_canal()
            resultado = {"ok": valor["estado"] == "certo", "titulo": "Canal da transmissão",
                         "detalhe": valor.get("texto") or ""}
        elif tipo == "canal_corrigir":
            corpo, codigo = _corrigir_canal()
            if codigo != 200:
                return corpo, codigo
            resultado = corpo
        elif tipo in ("luz_ajustar", "luz_desfazer"):
            cliente = _contexto.get("luzes")
            if cliente is None:
                return {"erro": "a luz está desligada neste PC"}, 400
            # Qual cena esta NO AR agora. O ajuste anterior so continua valendo
            # se o quadro no ar ainda e o que ele mandou; se a luz mudou por
            # outro caminho (painel antigo, cue, condutor, mesa), comeca do zero
            # sobre a cena atual. Sem saber a cena, recusa: ajustar "do nada"
            # apagaria os outros grupos.
            no_ar = None
            if hasattr(cliente, "retrato"):
                try:
                    no_ar = {int(c): int(v) for c, v in (cliente.retrato().get("canais") or {}).items() if int(v)}
                except Exception:
                    no_ar = None
            nosso = _luz_ajuste.get("quadro")
            continua = bool(_luz_ajuste.get("ajustes") or _luz_ajuste.get("estudio")) and bool(_luz_ajuste.get("cena")) and nosso is not None and (
                ({c: v for c, v in nosso.items() if v} == no_ar) if no_ar is not None
                else _luz_escolhida.get("cena") == _luz_ajuste.get("cena"))
            if continua:
                cena, ajustes = _luz_ajuste["cena"], dict(_luz_ajuste.get("ajustes") or {})
            else:
                cena, ajustes = _cena_de_luz_atual(), {}
            if not cena:
                return {"erro": "não sei qual cena está acesa: escolha uma cena antes de ajustar"}, 409
            look = {} if cena == "apagar" else (_contexto.get("looks") or {}).get(cena)
            if look is None:
                return {"erro": "a cena acesa não existe mais: escolha uma cena antes de ajustar"}, 409
            if tipo == "luz_desfazer":
                ajustes = {}
            else:
                grupo = str(dados.get("grupo") or "")
                ajustes = mod_luz_ajustes.juntar(ajustes, _config.get("grupos_de_luz") or {}, grupo,
                                                 {k: dados[k] for k in ("intensidade", "cor", "pan", "tilt") if k in dados})
            try:
                grupos = _config.get("grupos_de_luz") or {}
                canais = mod_luz_ajustes.quadro(look, grupos, mod_luz_ajustes.completar(look, grupos, ajustes))
            except mod_luz_ajustes.ErroAjuste as erro:
                return {"erro": str(erro)}, 400
            cliente.aplicar(canais)
            _luz_ajuste.update({"cena": cena, "ajustes": ajustes, "quadro": canais, "estudio": False})
            _luz_escolhida["cena"] = cena
            if _ao_vivo["valor"] is not None:
                _ao_vivo["valor"].luz_mexida()
            resultado = {"ok": True, "titulo": "Luz: cena salva de volta" if tipo == "luz_desfazer" else
                         "Luz ajustada: " + str(dados.get("grupo") or ""), "detalhe": "enviado; a luz não confirma se acendeu"}
        elif tipo == "luz_salvar_cena":
            nome = str(dados.get("nome") or "").strip()
            canais = _luz_ajuste.get("quadro")
            if not canais or not (_luz_ajuste.get("ajustes") or _luz_ajuste.get("estudio")):
                return {"erro": "não há ajuste para salvar"}, 409
            existe = nome in (_contexto.get("looks") or {})
            if existe and not dados.get("confirmado"):
                return {"erro": "já existe a cena \"{}\": confirme para sobrescrever".format(nome), "confirmar": True}, 409
            try:
                mod_mesa.salvar_look(nome, {c: v for c, v in canais.items() if v})
            except mod_mesa.ErroMesa as erro:
                return {"erro": str(erro)}, 400
            _contexto["looks"] = dict(_config.get("looks") or {})
            _contexto["looks"].update(mod_mesa.carregar_looks())
            _luz_ajuste.update({"cena": nome, "ajustes": {}})
            resultado = {"ok": True, "titulo": "Cena salva: " + nome, "detalhe": "sobrescrita" if existe else "nova"}
        elif tipo == "cancelar_desligamento":
            ok, texto = mod_sistema.cancelar_desligamento(isolado=bool(_config.get("_isolado")))
            resultado = {"ok": ok, "titulo": "Desligamento", "detalhe": texto}
        elif tipo == "musica_ambiente":
            ok, texto = mod_sistema.tecla_play_pause(isolado=bool(_config.get("_isolado")))
            resultado = {"ok": ok, "titulo": "Música ambiente", "detalhe": texto}
        elif tipo == "remoto":
            # Controle pela web: so o PC local liga, sempre com prazo.
            if not getattr(g, "local", False):
                return {"erro": "só o PC da projeção liga o controle pela web"}, 403
            ligar = bool(dados.get("ligar"))
            horas = max(0.5, min(12.0, float(dados.get("horas") or 3)))
            _remoto.update({"aceita": ligar, "ate": time.time() + horas * 3600 if ligar else None})
            try:
                with open(CAMINHO_REMOTO, "w", encoding="utf-8") as arq:
                    json.dump(_remoto, arq)
            except OSError:
                pass
            resultado = {"ok": True, "titulo": "Controle pela web " + ("ligado por {:g} h".format(horas) if ligar else "desligado"),
                         "detalhe": "a web só pede; quem executa é este PC"}
        elif tipo == "encerramento_passo":
            passo = _encerramento.passo(str(dados.get("id") or ""))
            if passo is None:
                return {"erro": "passo desconhecido"}, 404
            if passo["tipo"] == "acao" and dados.get("fazer"):
                if passo.get("acao") == "apagar_luz":
                    if not dados.get("confirmado"):
                        return {"erro": "apagar a luz precisa de confirmação", "confirmar": True}, 409
                    corpo, codigo = _acao_do_painel({"tipo": "apagar_luz"}, _autor())
                    ok, texto = codigo == 200, corpo.get("detalhe") or corpo.get("erro") or ""
                elif passo.get("acao") == "tela_preta":
                    cliente = _contexto.get("holyrics")
                    if cliente is None:
                        return {"erro": "o telão está desligado neste PC"}, 400
                    ok, texto, _ = _f10_ou_imagem_preta(cliente)
                elif passo.get("acao") == "pausar":
                    ok, texto = mod_sistema.tecla_play_pause(isolado=bool(_config.get("_isolado")))
                elif passo.get("acao") == "desligar_pc":
                    if not getattr(g, "local", False):
                        return {"erro": "só o próprio PC pode se desligar"}, 403
                    if _estado_do_culto.retrato()["estado"] not in ("pos", "finalizado"):
                        return {"erro": "encerre o culto antes de desligar"}, 409
                    with _tranca_estado:
                        obs_agora = _estado.get("obs") or {}
                    if obs_agora.get("gravando") or obs_agora.get("transmitindo"):
                        return {"erro": "o OBS ainda está gravando ou transmitindo: pare antes"}, 409
                    if not dados.get("confirmado"):
                        return {"erro": "desligar este PC em 2 minutos? A Ponte também fecha", "confirmar": True}, 409
                    ok, texto = mod_sistema.desligar(120, isolado=bool(_config.get("_isolado")))
                elif passo.get("acao") == "playlist":
                    conf_sp = _config.get("spotify") or {}
                    ok, texto = mod_encerramento.abrir_playlist(conf_sp.get("playlist") if conf_sp.get("ativo", True) else None,
                                                                isolado=bool(_config.get("_isolado")))
                else:
                    return {"erro": "a Ponte não sabe fazer esse passo"}, 400
            else:
                ok, texto = bool(dados.get("ok", True)), "marcado à mão"
            _encerramento.marcar(passo["id"], ok, texto)
            resultado = {"ok": ok, "titulo": passo["titulo"], "detalhe": texto}
        elif tipo == "voltar_anterior":
            condutor = _pecas.get("condutor")
            if condutor is not None and condutor.tem_musica():
                condutor.encerrar()
            try:
                voltou = _projecao.voltar(_conf_operador().get("versiculo"))
            except mod_projecao.NaoSuportado as erro:
                return {"erro": str(erro) + ". " + erro.alternativa}, 409
            if voltou is None:
                return {"erro": "não há nada anterior para reabrir"}, 409
            resultado = {"ok": True, "titulo": "De volta: " + str(voltou.get("titulo") or "")[:60],
                         "detalhe": "aceito pelo Holyrics"}
        elif tipo.startswith("lista_"):
            corpo, codigo = _acao_da_lista(tipo, dados)
            if codigo != 200:
                return corpo, codigo
            resultado = corpo
        else:
            return {"erro": "o painel do operador não sabe fazer isso"}, 400
    except Exception as erro:
        _anotar(titulo, False, str(erro)[:160], _autor())
        return {"erro": "não deu certo: " + str(erro)[:160]}, 502
    _anotar(resultado["titulo"], resultado["ok"], resultado.get("detalhe") or "", _autor())
    return resultado, 200


_comandos_vistos = collections.OrderedDict()   # id do comando -> (instante, corpo, codigo)
_tranca_comandos = threading.Lock()


@app.post("/api/operador/acao")
def operador_acao():
    """Cada toque leva um id (operador.js). O mesmo id de novo (clique duplo,
    rede que repetiu o pedido) devolve o resultado do primeiro e NAO executa
    outra vez. Sem fila: o que chegar atrasado e repetido e ignorado."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    dados = request.get_json(silent=True)
    if not isinstance(dados, dict):
        return jsonify({"erro": "pedido inválido"}), 400
    ident = str(dados.pop("id_comando", "") or "")[:40]
    if ident:
        with _tranca_comandos:
            agora = time.time()
            while _comandos_vistos and agora - next(iter(_comandos_vistos.values()))[0] > 120:
                _comandos_vistos.popitem(last=False)
            visto = _comandos_vistos.get(ident)
            if visto is not None:
                corpo = dict(visto[1], repetido=True)
                return jsonify(corpo), visto[2]
            _comandos_vistos[ident] = (agora, {"erro": "este comando ainda está rodando"}, 409)
    corpo, codigo = _acao_do_operador(dados)
    if ident:
        with _tranca_comandos:
            # Pedido de confirmacao nao "gasta" o id: o mesmo toque volta confirmado.
            if codigo == 409 and corpo.get("confirmar"):
                _comandos_vistos.pop(ident, None)
            else:
                _comandos_vistos[ident] = (time.time(), corpo, codigo)
    return jsonify(corpo), codigo


# =============================================================================
#  CONTEUDO DE PROJECAO (/conteudo) — etapa 3 do redesenho
#
#  Acervo do Holyrics (buscar, ver letra), musica nova ou atualizada a partir
#  do mapa (texto ou PDF), duplicidade, comparacao, lista do culto, imagens e
#  apresentacoes convertidas. Tudo passa por ponte/projecao.py: as telas nao
#  sabem como o Holyrics e acessado. Mesma regra do operador: so o proprio PC.
# =============================================================================
_projecao = mod_projecao.Projecao(
    mod_projecao.AdaptadorHolyricsAPI(lambda: _contexto.get("holyrics"), lambda: _config),
    anotar=lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, _autor()))
_lista_do_culto = mod_lista.ListaDoCulto(os.path.join(DADOS, "_lista_do_culto.json"))


def _conf_musicas():
    return (_config.get("conteudo") or {}).get("musicas") or {}


def _pasta_imagens():
    achar = _pecas.get("pasta_imagens")
    try:
        return achar() if achar else None
    except Exception:
        return None


_PASTAS_PALAVRA = {"em": 0.0, "lista": []}
_IMAGENS = (".jpg", ".jpeg", ".png", ".bmp", ".gif", ".webp")


def _pastas_da_palavra():
    """As pastas de imagens do Holyrics com "prega" ou "palavra" no nome (a
    pasta que a equipe enche com os slides do pregador), com quantas imagens
    cada uma tem. Lido de 30 em 30 s (06/12/2026)."""
    if time.time() - _PASTAS_PALAVRA["em"] < 30:
        return _PASTAS_PALAVRA["lista"]
    lista = []
    raiz = _pasta_imagens()
    try:
        if raiz and os.path.isdir(raiz):
            for nome in sorted(os.listdir(raiz)):
                caminho = os.path.join(raiz, nome)
                if not os.path.isdir(caminho) or not re.search(r"prega|palavra|serm", mod_musicas.sem_acento(nome)):
                    continue
                n = sum(1 for f in os.listdir(caminho) if f.lower().endswith(_IMAGENS))
                if n:
                    lista.append({"nome": nome, "imagens": n,
                                  "mudou": int(max(os.path.getmtime(os.path.join(caminho, f)) for f in os.listdir(caminho)))})
    except OSError:
        pass
    lista.sort(key=lambda x: -x["mudou"])       # a mexida por ultimo primeiro
    _PASTAS_PALAVRA.update({"em": time.time(), "lista": lista})
    return lista


def _acao_da_lista(tipo, dados):
    try:
        if tipo == "lista_adicionar":
            item = _lista_do_culto.adicionar(dados.get("item") or {}, dados.get("posicao"), dados.get("versao"))
            return {"ok": True, "titulo": "Na lista: " + item["titulo"], "detalhe": "a lista é da Ponte; nada foi projetado"}, 200
        if tipo == "lista_remover":
            _lista_do_culto.remover(str(dados.get("uid") or ""), dados.get("versao"))
            return {"ok": True, "titulo": "Saiu da lista", "detalhe": "nada foi projetado"}, 200
        if tipo == "lista_mover":
            _lista_do_culto.mover(str(dados.get("uid") or ""), dados.get("para", 0), dados.get("versao"))
            return {"ok": True, "titulo": "Lista reorganizada", "detalhe": "nada foi projetado"}, 200
        if tipo == "lista_limpar":
            if not dados.get("confirmado"):
                return {"erro": "limpar a lista precisa de confirmação", "confirmar": True}, 409
            _lista_do_culto.limpar(dados.get("versao"))
            return {"ok": True, "titulo": "Lista limpa", "detalhe": "nada foi projetado"}, 200
        if tipo == "lista_projetar":
            item = _lista_do_culto.item(str(dados.get("uid") or ""))
            if item is None:
                return {"erro": "esse item não está mais na lista"}, 404
            if dados.get("slide") is not None:
                try:
                    item["slide"] = max(0, int(dados.get("slide")))
                except (TypeError, ValueError):
                    return {"erro": "slide desconhecido"}, 400
                if item["tipo"] == "apresentacao":
                    total = len((item.get("ref") or {}).get("arquivos") or [])
                    if item["slide"] >= total:
                        return {"erro": "esta é a última imagem"}, 409
            condutor = _pecas.get("condutor")
            if condutor is not None and condutor.tem_musica():
                condutor.encerrar()
            titulo = _projecao.mostrar(item, conf_versiculo=_conf_operador().get("versiculo"))
            _lista_do_culto.marcar_atual(item["uid"], item.get("slide"))
            return {"ok": True, "titulo": "No telão: " + str(titulo)[:60], "detalhe": "aceito pelo Holyrics"}, 200
    except mod_lista.ErroLista as erro:
        return {"erro": str(erro)}, 409
    except mod_projecao.NaoSuportado as erro:
        return {"erro": str(erro) + ". " + erro.alternativa}, 409
    return {"erro": "a lista não sabe fazer isso"}, 400


@app.get("/conteudo")
def pagina_conteudo():
    return send_from_directory(RAIZ, "conteudo.html")


@app.get("/conteudo.js")
def conteudo_js():
    return send_from_directory(RAIZ, "conteudo.js")


@app.get("/api/conteudo/capacidades")
def conteudo_capacidades():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    return jsonify({"projecao": _projecao.adaptador.capacidades(), "adaptador": _projecao.adaptador.nome,
                    "conversores": mod_midia.conversores(), "pasta_imagens": bool(_pasta_imagens()),
                    "simulacao": SIMULAR})


@app.get("/api/conteudo/lista")
def conteudo_lista():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    corpo = _lista_do_culto.retrato()
    corpo["anterior"] = _projecao.anterior()
    return jsonify(corpo)


@app.get("/api/conteudo/acervo")
def conteudo_acervo():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        acervo = _projecao.adaptador.acervo(forcar=request.args.get("recarregar") == "1")
    except mod_projecao.NaoSuportado as erro:
        return jsonify({"erro": str(erro), "alternativa": erro.alternativa}), 409
    except Exception as erro:
        return jsonify({"erro": "o acervo não respondeu: " + str(erro)[:120]}), 502
    q = mod_musicas.sem_acento(request.args.get("q", "")).strip()
    if q:
        palavras = q.split()
        acervo = [m for m in acervo if all(p in mod_musicas.sem_acento(m["titulo"] + " " + m["artista"]) for p in palavras)]
    return jsonify({"total": len(acervo), "musicas": acervo[:200]})


@app.get("/api/conteudo/musica/<identificador>")
def conteudo_musica(identificador):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        return jsonify(_projecao.adaptador.musica(identificador))
    except mod_projecao.NaoSuportado as erro:
        return jsonify({"erro": str(erro), "alternativa": erro.alternativa}), 409
    except Exception as erro:
        return jsonify({"erro": "o Holyrics não entregou a música: " + str(erro)[:120]}), 502


def _parecidas_com_letra(mapa, acervo):
    """Pelo titulo (acervo em cache) e, quando o token deixa, pela LETRA:
    um trecho do refrao/primeiro verso procurado no Holyrics (SearchSong)."""
    achadas = mod_musicas.parecidas(mapa.get("titulo"), mod_musicas.letra_corrida(mapa), acervo)
    vistos = {a["id"] for a in achadas}
    trechos = []
    for parte in sorted(mapa.get("partes") or [], key=lambda p: p.get("tipo") != "refrao"):
        linha = next((l for l in parte.get("linhas") or [] if len(l.strip()) >= 12), None)
        if linha:
            trechos.append(linha.strip()[:60])
        if len(trechos) >= 2:
            break
    for trecho in trechos:
        for m in _projecao.adaptador.buscar_letra(trecho)[:5]:
            if m["id"] not in vistos:
                vistos.add(m["id"])
                achadas.append({"id": m["id"], "titulo": m["titulo"], "nota": 0.8, "motivo": "trecho da letra igual"})
    return achadas[:8]


_preparadas = mod_preparadas.Preparadas(os.path.join(DADOS, "_musicas_preparadas.json"),
                                        documento=_doc("musicas_preparadas"))


def _guardar_preparada(mapa, texto, substitui=None, conf=None):
    slides, _ordem = mod_projecao.slides_unicos(mapa, conf or _conf_musicas())
    return _preparadas.guardar(mapa, slides, texto, substitui)


def _tentar_guardar_preparada(mapa, texto, substitui, conf):
    """"" se ficou em Preparadas; senao, o aviso para a tela. A musica ja foi
    ao Holyrics (ou o texto esta na resposta): a recusa nao derruba o pedido."""
    try:
        _guardar_preparada(mapa, texto, substitui, conf)
        return ""
    except _FALHA_AO_GRAVAR as erro:
        return "Não ficou em Preparadas: {}.".format(erro)


def _letras_cm():
    cm = _pecas.get("letras_cm")
    return cm if isinstance(cm, mod_letras_cm.LetrasChurchManager) else None


def _padronizar(mapa):
    """(mapa, conf, padrao): com o ChurchManager ligado, as linhas de cada
    parte saem no padrao de slide da igreja (o mesmo do painel). Sem ele, ou
    sem rede, fica o padrao local do config.yaml, e `padrao` diz por que."""
    conf = _conf_musicas()
    local = {"origem": "local", "linhas": int(conf.get("linhas_por_slide") or 2),
             "caracteres": int(conf.get("caracteres_por_linha") or 40)}
    cm = _letras_cm()
    if cm is None:
        return mapa, conf, local
    try:
        novo, formato = cm.padronizar(mapa)
    except (mod_letras_cm.ErroCM, ValueError) as erro:
        local["aviso"] = "Slides no padrão local deste PC: " + str(erro)[:160]
        return mapa, conf, local
    if not formato:
        return mapa, conf, local
    return novo, mod_letras_cm.conf_do_padrao(formato, conf), {
        "origem": "churchmanager", "linhas": int(formato.get("maxLines") or 3),
        "caracteres": int(formato.get("maxChars") or 28)}


def _analisar(mapa):
    mapa, conf, padrao = _padronizar(mapa)
    lps, cpl = int(conf.get("linhas_por_slide") or 2), int(conf.get("caracteres_por_linha") or 40)
    try:
        acervo = _projecao.adaptador.acervo()
    except Exception:
        acervo = []
    return {"mapa": mapa,
            "slides": mod_musicas.montar_slides(mapa, lps, cpl, expandir=True),
            "texto": mod_projecao.texto_da_musica(mapa, conf),
            "parecidas": _parecidas_com_letra(mapa, acervo),
            "problemas": mod_musicas.validar_mapa(mapa),
            "padrao": padrao}


@app.post("/api/conteudo/mapa")
def conteudo_mapa():
    """Texto colado (ou o mapa ja revisado na tela) -> mapa + slides + parecidas.
    So le e calcula: nao grava nada."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    if isinstance(dados.get("mapa"), dict):
        mapa = _mapa_seguro(dados["mapa"])
        if mapa is None:
            return jsonify({"erro": "mapa inválido"}), 400
    else:
        mapa = mod_musicas.ler_mapa(str(dados.get("texto") or "")[:60000], str(dados.get("titulo") or ""))
    return jsonify(_analisar(mapa))


def _mapa_seguro(mapa):
    """O mapa que veio da tela, no formato certo, ou None."""
    if not isinstance(mapa, dict) or not isinstance(mapa.get("partes", []), list) or not isinstance(mapa.get("ordem", []), list):
        return None
    partes = []
    for p in mapa.get("partes") or []:
        if not isinstance(p, dict) or not isinstance(p.get("linhas", []), list):
            return None
        partes.append({"id": str(p.get("id") or "")[:20], "tipo": str(p.get("tipo") or "outro"),
                       "nome": str(p.get("nome") or "")[:40], "linhas": [str(x)[:200] for x in p.get("linhas") or []][:200]})
    return {"titulo": str(mapa.get("titulo") or "")[:120], "artista": str(mapa.get("artista") or "")[:120],
            "tom": str(mapa.get("tom") or "")[:8], "partes": partes[:60],
            "ordem": [str(x)[:20] for x in mapa.get("ordem") or []][:200], "avisos": []}


@app.post("/api/conteudo/pdf")
def conteudo_pdf():
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    arquivo = request.files.get("arquivo")
    if arquivo is None:
        return jsonify({"erro": "nenhum arquivo"}), 400
    dados = arquivo.read(mod_midia.LIMITE_BYTES + 1)
    try:
        # PDF, .docx ou .txt (06/12/2026: varios arquivos de uma vez na tela).
        texto, aviso = mod_midia.texto_de_arquivo(arquivo.filename, dados)
    except mod_midia.ErroMidia as erro:
        return jsonify({"erro": str(erro)}), 400
    titulo = os.path.splitext(mod_midia.nome_seguro(arquivo.filename, ""))[0].replace("-", " ")
    corpo = _analisar(mod_musicas.ler_mapa(texto, ""))
    if not corpo["mapa"]["titulo"]:
        corpo["mapa"]["titulo"] = titulo
    corpo["texto_lido"] = texto[:60000]
    corpo["aviso"] = aviso
    return jsonify(corpo)


@app.post("/api/conteudo/link")
def conteudo_link():
    """Mapa musical por link do Google Drive (PDF) ou Google Docs (texto)."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    url = str((request.get_json(silent=True) or {}).get("url") or "")
    try:
        dados, tipo = mod_midia.baixar_do_drive(url)
        if tipo == "texto":
            texto, aviso = dados.decode("utf-8-sig", "replace"), None
        else:
            texto, aviso = mod_midia.texto_do_pdf(dados)
    except mod_midia.ErroMidia as erro:
        return jsonify({"erro": str(erro)}), 400
    except Exception as erro:
        return jsonify({"erro": "não consegui baixar: " + type(erro).__name__}), 502
    corpo = _analisar(mod_musicas.ler_mapa(texto[:60000], ""))
    corpo["texto_lido"] = texto[:60000]
    corpo["aviso"] = aviso
    return jsonify(corpo)


@app.post("/api/conteudo/comparar")
def conteudo_comparar():
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    mapa = _mapa_seguro(dados.get("mapa"))
    if mapa is None or mod_musicas.validar_mapa(mapa):
        return jsonify({"erro": "mapa inválido ou incompleto"}), 400
    try:
        atual = _projecao.adaptador.musica(str(dados.get("holyrics_id") or ""))
    except Exception as erro:
        return jsonify({"erro": "não consegui ler a música no Holyrics: " + str(erro)[:120]}), 502
    mapa, conf, _padrao = _padronizar(mapa)
    novos = ["\n".join(s["linhas"]) for s in mod_musicas.montar_slides(
        mapa, int(conf.get("linhas_por_slide") or 2), int(conf.get("caracteres_por_linha") or 40),
        expandir=bool(conf.get("expandir_repeticoes")))]
    corpo = mod_musicas.comparar([s["texto"] for s in atual["slides"]], novos)
    corpo["titulo_atual"] = atual["titulo"]
    return jsonify(corpo)


@app.post("/api/conteudo/salvar")
def conteudo_salvar():
    """Grava a musica no Holyrics: nova, atualizar uma existente ou versao
    alternativa. SO com confirmacao; quando o Holyrics nao deixa (API sem a
    acao, token sem permissao, escrita desligada), devolve o texto pronto
    para colar e o passo a passo — nunca escreve no banco por fora."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    mapa = _mapa_seguro(dados.get("mapa"))
    if mapa is None:
        return jsonify({"erro": "mapa inválido"}), 400
    modo = str(dados.get("modo") or "nova")
    problemas = mod_musicas.validar_mapa(mapa)
    if problemas:
        return jsonify({"erro": "Antes de salvar: " + "; ".join(problemas)}), 400
    if modo not in ("nova", "atualizar", "versao", "guardar"):
        return jsonify({"erro": "modo desconhecido"}), 400
    mapa, conf, _padrao = _padronizar(mapa)
    if modo == "guardar":
        # So prepara na Ponte (nada vai ao Holyrics agora).
        try:
            item = _guardar_preparada(mapa, mod_projecao.texto_da_musica(mapa, conf), dados.get("holyrics_id"), conf)
        except _FALHA_AO_GRAVAR as erro:
            return jsonify({"erro": "não deu para gravar: {}".format(erro)}), 500
        return jsonify({"ok": True, "preparada": item["id"], "titulo": item["titulo"]})
    if not dados.get("confirmado"):
        return jsonify({"erro": "confirme antes de gravar no acervo do Holyrics", "confirmar": True}), 409
    if modo == "versao":
        mapa["titulo"] = "{} ({})".format(mapa["titulo"], str(dados.get("nome_versao") or "versão " + time.strftime("%d/%m")))[:120]
    texto = mod_projecao.texto_da_musica(mapa, conf)
    adaptador = _projecao.adaptador
    try:
        if modo == "atualizar":
            alvo = str(dados.get("holyrics_id") or "")
            if not alvo:
                return jsonify({"erro": "qual música atualizar?"}), 400
            feito = adaptador.editar_musica(alvo, mapa, texto, conf=conf)
        else:
            feito = adaptador.criar_musica(mapa, texto, conf=conf)
    except mod_projecao.NaoSuportado as erro:
        faltou = _tentar_guardar_preparada(mapa, texto, dados.get("holyrics_id") if modo == "atualizar" else None, conf)
        _anotar("Música: " + mapa["titulo"], True, "preparada para colar no Holyrics", _autor())
        return jsonify({"ok": True, "assistido": True, "texto": texto, "titulo": mapa["titulo"],
                        "churchmanager": _espelhar_no_cm(mapa, dados.get("holyrics_id") if modo == "atualizar" else None, modo),
                        "motivo": str(erro), "instrucao": erro.alternativa + " " + (faltou or "Ela também ficou em Conteúdo › Preparadas "
                        "(pesquisa web do Holyrics ou arquivo de importação).")}), 200
    except Exception as erro:
        return jsonify({"erro": "o Holyrics não gravou: " + str(erro)[:160]}), 502
    if feito["via"] == "editor":
        faltou = _tentar_guardar_preparada(mapa, texto, None, conf)
        _anotar("Música aberta no editor do Holyrics: " + mapa["titulo"], True, "falta salvar no Holyrics", _autor())
        return jsonify({"ok": True, "assistido": False, "editor": True, "texto": texto, "titulo": mapa["titulo"],
                        "churchmanager": _espelhar_no_cm(mapa, dados.get("holyrics_id") if modo == "atualizar" else None, modo),
                        "instrucao": ("O Holyrics abriu o editor de música já preenchido. Confira e clique em Salvar lá. "
                                       + faltou).strip()})
    _anotar("Música gravada: " + mapa["titulo"], True, modo, _autor())
    return jsonify({"ok": True, "assistido": False, "holyrics_id": feito["id"], "titulo": mapa["titulo"],
                    "churchmanager": _espelhar_no_cm(mapa, feito.get("id"), modo)})


def _espelhar_no_cm(mapa, holyrics_id, modo):
    """A mesma letra vai para a base de musicas do ChurchManager (06/12/2026):
    atualiza a musica de mesmo titulo, ou cria. Nunca passa por cima de uma
    musica que ja tem tempos marcados la (o ChurchManager pede confirmacao):
    so avisa. Falha aqui nunca desfaz o que foi para o Holyrics.
    Devolve {ok, texto} para a tela, ou None quando a Ponte nao le o ChurchManager."""
    cm = _letras_cm()
    if cm is None or modo not in ("nova", "atualizar"):
        return None
    titulo = mod_musicas.titulo_normal(mapa.get("titulo"))
    try:
        achada = next((m for m in cm.buscar(mapa.get("titulo") or "")
                       if mod_musicas.titulo_normal(m.get("title")) == titulo), None)
        if achada:
            cm.atualizar(achada.get("id"), mapa, False, holyrics_id)
            texto = "atualizada no ChurchManager"
        else:
            cm.criar(mapa, holyrics_id)
            texto = "criada no ChurchManager"
    except mod_letras_cm.ErroCM as falha:
        if falha.status == 409:
            texto = "no ChurchManager ela já tem tempos marcados: não troquei a letra lá (atualize pelo ChurchManager)"
        else:
            texto = "não foi para o ChurchManager: " + str(falha)[:120]
        _anotar("Letra no ChurchManager: " + str(mapa.get("titulo")), False, texto, _autor())
        return {"ok": False, "texto": texto}
    except Exception as falha:
        return {"ok": False, "texto": "não foi para o ChurchManager: " + str(falha)[:120]}
    _anotar("Letra no ChurchManager: " + str(mapa.get("titulo")), True, texto, _autor())
    return {"ok": True, "texto": texto}


def _fonte_cultos():
    fonte = _pecas.get("repertorio")
    return fonte if isinstance(fonte, mod_repertorio.FonteCultos) else None


@app.get("/api/conteudo/churchmanager")
def conteudo_churchmanager():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    fonte = _fonte_cultos()
    if fonte is None:
        return jsonify({"ligado": False, "texto": "Esta Ponte não lê o ChurchManager (repertorio.fonte: cultos no config)."})
    corpo = fonte.estado()
    corpo["ligado"] = True
    return jsonify(corpo)


@app.get("/api/conteudo/churchmanager/cultos")
def conteudo_churchmanager_cultos():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    fonte = _fonte_cultos()
    if fonte is None:
        return jsonify({"erro": "esta Ponte não lê o ChurchManager", "cultos": []}), 200
    try:
        return jsonify({"cultos": fonte.listar(int(request.args.get("dias") or 21))})
    except Exception as erro:
        texto = str(erro)[:160].replace(str(getattr(fonte, "_chave", "") or "\0"), "***")
        return jsonify({"erro": texto, "cultos": []}), 200


def _itens_do_culto(fonte):
    """Itens da lista a partir do culto do ChurchManager: as musicas na ordem
    do roteiro (ou da lista de musicas), com o id do Holyrics quando achado."""
    musicas = {m["id"]: m for m in fonte.musicas()}
    itens, faltam = [], []
    roteiro = fonte.roteiro() or []
    ids = [i["musica"]["id"] for i in roteiro if i.get("tipo") == "musica" and i.get("musica")] if roteiro else list(musicas)
    for mid in ids:
        m = musicas.get(mid)
        if m is None:
            continue
        if m.get("holyrics_id"):
            itens.append({"tipo": "musica", "ref": str(m["holyrics_id"]), "titulo": m["titulo"], "origem": "dia",
                          "detalhe": "ChurchManager"})
        else:
            faltam.append(m["titulo"])
    return itens, faltam


@app.post("/api/conteudo/churchmanager")
def conteudo_churchmanager_agir():
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    fonte = _fonte_cultos()
    if fonte is None:
        return jsonify({"erro": "esta Ponte não lê o ChurchManager"}), 400
    dados = request.get_json(silent=True) or {}
    acao = str(dados.get("acao") or "")
    try:
        if acao == "atualizar":
            fonte.atualizar()
        elif acao in ("escolher", "proximo"):
            if _estado_do_culto.retrato()["estado"] == "culto" and not dados.get("confirmado"):
                return jsonify({"erro": "o culto está em andamento: trocar o culto muda músicas e roteiro agora",
                                "confirmar": True}), 409
            fonte.escolher(str(dados.get("id") or "").strip() if acao == "escolher" else None)
        elif acao == "aplicar":
            if not fonte.aplicar_pendente():
                return jsonify({"erro": "não há atualização esperando"}), 409
        elif acao == "importar":
            itens, faltam = _itens_do_culto(fonte)
            if not itens:
                return jsonify({"erro": "nenhuma música do culto tem letra no Holyrics" if faltam else "o culto não tem músicas"}), 409
            atual = _lista_do_culto.retrato()
            substituir = dados.get("modo") == "substituir"
            if substituir and atual["itens"] and not dados.get("confirmado"):
                return jsonify({"erro": "a lista do culto já tem {} itens: substituir?".format(len(atual["itens"])),
                                "confirmar": True}), 409
            if substituir:
                _lista_do_culto.limpar()
            for item in itens:
                _lista_do_culto.adicionar(item)
            _anotar("Músicas do ChurchManager na lista", True,
                    "{} músicas{}".format(len(itens), "; sem letra no Holyrics: " + ", ".join(faltam[:5]) if faltam else ""), _autor())
            return jsonify({"ok": True, "importadas": len(itens), "faltam": faltam})
        else:
            return jsonify({"erro": "não sei fazer isso"}), 400
    except (ValueError, RuntimeError, mod_lista.ErroLista) as erro:
        return jsonify({"erro": str(erro)[:160]}), 400
    corpo = fonte.estado()
    corpo["ok"] = True
    _anotar("ChurchManager: " + acao, not fonte.erro, fonte.erro or "", _autor())
    return jsonify(corpo)


def _cm_letras_ou_erro():
    cm = _letras_cm()
    if cm is None:
        return None, (jsonify({"ligado": False, "erro": "Esta Ponte não lê o ChurchManager (repertorio.fonte: cultos no config)."}), 200)
    return cm, None


@app.get("/api/conteudo/churchmanager/letras")
def conteudo_cm_letras():
    """Busca de letras no ChurchManager (por titulo ou artista)."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    cm, erro = _cm_letras_ou_erro()
    if erro:
        return erro
    try:
        return jsonify({"ligado": True, "musicas": cm.buscar(request.args.get("q", ""))})
    except mod_letras_cm.ErroCM as falha:
        return jsonify({"ligado": True, "erro": str(falha), "musicas": []}), 502


@app.get("/api/conteudo/churchmanager/letras/<musica_id>")
def conteudo_cm_letra(musica_id):
    """Abre uma letra do ChurchManager como mapa, pronta para o editor."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    cm, erro = _cm_letras_ou_erro()
    if erro:
        return erro
    try:
        musica = cm.abrir(musica_id)
    except ValueError as falha:
        return jsonify({"erro": str(falha)}), 400
    except mod_letras_cm.ErroCM as falha:
        return jsonify({"erro": str(falha)}), 404 if falha.status == 404 else 502
    corpo = _analisar(mod_letras_cm.mapa_da_musica(musica))
    corpo["churchmanager"] = {"id": musica.get("id"), "situacao": musica.get("status"),
                              "tem_tempos": bool(musica.get("hasTimes")), "holyrics_id": musica.get("holyricsId")}
    return jsonify(corpo)


@app.post("/api/conteudo/churchmanager/letras")
def conteudo_cm_letra_salvar():
    """Grava a letra no ChurchManager: nova (sem `id`) ou trocando a de uma
    musica existente. Musica com tempos marcados la so com `confirmado`."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    cm, erro = _cm_letras_ou_erro()
    if erro:
        return erro
    dados = request.get_json(silent=True) or {}
    mapa = _mapa_seguro(dados.get("mapa"))
    if mapa is None:
        return jsonify({"erro": "mapa inválido"}), 400
    problemas = mod_musicas.validar_mapa(mapa)
    if problemas:
        return jsonify({"erro": "Antes de salvar: " + "; ".join(problemas)}), 400
    alvo = str(dados.get("id") or "").strip()
    holyrics_id = str(dados.get("holyrics_id") or "").strip() or None
    try:
        if alvo:
            musica = cm.atualizar(alvo, mapa, bool(dados.get("confirmado")), holyrics_id)
        else:
            musica = cm.criar(mapa, holyrics_id)
    except ValueError as falha:
        return jsonify({"erro": str(falha)}), 400
    except mod_letras_cm.ErroCM as falha:
        if falha.status == 409:
            return jsonify({"erro": str(falha), "confirmar": True}), 409
        return jsonify({"erro": str(falha)}), 400 if falha.status in (400, 404) else 502
    _anotar("Letra no ChurchManager: " + mapa["titulo"], True, "atualizada" if alvo else "nova", _autor())
    return jsonify({"ok": True, "id": musica.get("id"), "titulo": musica.get("title"),
                    "situacao": musica.get("status"), "mapa": mod_letras_cm.mapa_da_musica(musica)})


@app.get("/holyrics/busca")
def holyrics_busca():
    """Chamado pelo PROPRIO Holyrics (script de pesquisa web, mesmo PC)."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    return jsonify([{"id": i["id"], "title": i["titulo"], "artist_or_author": i["artista"]}
                    for i in _preparadas.buscar(request.args.get("q", ""))][:50])


@app.get("/holyrics/musica/<ident>")
def holyrics_musica(ident):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    item = _preparadas.item(ident)
    if item is None:
        return jsonify({"erro": "não existe"}), 404
    return jsonify(mod_preparadas.para_pesquisa_web(item))


@app.get("/holyrics/script.js")
def holyrics_script():
    """O script para colar no Holyrics (pesquisa web). Aponta para este PC."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    resposta = Response(mod_preparadas.script("http://127.0.0.1:{}".format(_porta["valor"])), mimetype="text/plain")
    resposta.headers["Content-Disposition"] = "attachment; filename=ponte-pesquisa-holyrics.js"
    return resposta


@app.get("/api/conteudo/preparadas")
def conteudo_preparadas():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    return jsonify({"itens": _preparadas.listar()})


@app.post("/api/conteudo/preparadas")
def conteudo_preparadas_marcar():
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    try:
        ok = _preparadas.marcar(str(dados.get("id") or ""), str(dados.get("estado") or ""))
    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400
    return jsonify({"ok": ok})


@app.post("/api/conteudo/preparadas/editor")
def conteudo_preparada_editor():
    """Abre a preparada no editor de musica do Holyrics (popup-createsong)."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    item = _preparadas.item(str((request.get_json(silent=True) or {}).get("id") or ""))
    if item is None:
        return jsonify({"erro": "essa música não está mais nas preparadas"}), 404
    try:
        _projecao.adaptador.abrir_editor(None, mod_preparadas.para_editor(item))
    except mod_projecao.NaoSuportado as erro:
        return jsonify({"erro": str(erro) + ". " + erro.alternativa}), 409
    return jsonify({"ok": True})


@app.get("/api/conteudo/exportar-holyrics")
def conteudo_exportar_holyrics():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    itens = _preparadas.listar(True)
    resposta = Response(json.dumps(mod_preparadas.para_json_do_holyrics(itens), ensure_ascii=False, indent=1),
                        mimetype="application/json")
    resposta.headers["Content-Disposition"] = "attachment; filename=ponte-musicas-{}.json".format(time.strftime("%Y%m%d-%H%M"))
    return resposta


@app.post("/api/conteudo/sincronizar-holyrics")
def conteudo_sincronizar_holyrics():
    """A lista de MUSICAS do Holyrics fica igual as musicas da lista do culto."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    if not (request.get_json(silent=True) or {}).get("confirmado"):
        return jsonify({"erro": "isso troca a lista de músicas aberta no Holyrics pela ordem da lista do culto",
                        "confirmar": True}), 409
    ids = [i["ref"] for i in _lista_do_culto.retrato()["itens"] if i["tipo"] == "musica"]
    if not ids:
        return jsonify({"erro": "a lista do culto não tem músicas"}), 409
    try:
        n = _projecao.adaptador.sincronizar_lista_de_musicas(ids)
    except mod_projecao.NaoSuportado as erro:
        return jsonify({"erro": str(erro) + ". " + erro.alternativa}), 409
    except Exception as erro:
        return jsonify({"erro": "o Holyrics não aceitou: " + str(erro)[:120]}), 502
    _anotar("Lista de músicas do Holyrics organizada", True, "{} músicas".format(n), _autor())
    return jsonify({"ok": True, "musicas": n})


@app.get("/api/conteudo/biblioteca")
def conteudo_biblioteca():
    """O que a Ponte ja importou nos ultimos dias (imagens, apresentacoes,
    videos), para pôr de novo na lista sem importar outra vez."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    return jsonify({"itens": mod_midia.biblioteca(_pasta_imagens())})


@app.get("/api/midia")
def midia_acervo():
    """Tudo da pasta de midia do Holyrics (pastas de imagens, imagens soltas,
    videos), para a aba Midia do painel. So lista; nada vai para o telao."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    raiz = _pasta_imagens()
    if not raiz:
        return jsonify({"erro": "não achei a pasta de imagens do Holyrics", "pastas": [], "imagens": [], "videos": []})
    corpo = mod_midia.acervo_do_holyrics(raiz)
    nomes = [n for n in str(request.args.get("achar") or "").split(",") if n][:40]
    if nomes:
        # As telas do teatro: o arquivo que a Ponte usa se ninguem escolher.
        corpo["achados"] = {n: mod_midia.achar_pelo_nome(raiz, n) for n in nomes}
    return jsonify(corpo)


@app.get("/api/midia/pasta")
def midia_pasta():
    """As imagens de uma pasta, na ordem, para a previa."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    arquivos = mod_midia.imagens_da_pasta(_pasta_imagens(), str(request.args.get("nome") or ""))
    if arquivos is None:
        return jsonify({"erro": "essa pasta não está nas imagens do Holyrics"}), 404
    return jsonify({"nome": request.args.get("nome"), "arquivos": arquivos})


@app.get("/api/midia/arquivo")
def midia_arquivo():
    """Uma imagem (ou video, com de=video) da pasta do Holyrics, para a
    miniatura da previa. So le de dentro da pasta de midia."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    raiz = _pasta_imagens()
    if request.args.get("de") == "video":
        raiz, extensoes = mod_midia.pasta_de_videos(raiz), mod_midia.VIDEOS
    else:
        extensoes = mod_midia.EXT_IMAGENS
    caminho = mod_midia.arquivo_de_midia(raiz, request.args.get("ref"), extensoes)
    if caminho is None:
        return jsonify({"erro": "arquivo não encontrado"}), 404
    resposta = send_from_directory(os.path.dirname(caminho), os.path.basename(caminho), conditional=True)
    resposta.headers["Cache-Control"] = "max-age=300"
    return resposta


@app.get("/api/conteudo/diagnostico")
def conteudo_diagnostico():
    """Versao, plano e permissoes do token do Holyrics. So leitura (nunca
    CheckPermissions: ele abre um pedido de permissao na tela do Holyrics)."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    return jsonify(_projecao.adaptador.diagnostico())


@app.post("/api/conteudo/enviar-lista")
def conteudo_enviar_lista():
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    if not (request.get_json(silent=True) or {}).get("confirmado"):
        return jsonify({"erro": "isso acrescenta itens à lista de mídia aberta no Holyrics", "confirmar": True}), 409
    try:
        n = _projecao.adaptador.lista_enviar(_lista_do_culto.retrato()["itens"])
    except mod_projecao.NaoSuportado as erro:
        return jsonify({"erro": str(erro) + ". " + erro.alternativa}), 409
    except Exception as erro:
        return jsonify({"erro": "o Holyrics não aceitou: " + str(erro)[:120]}), 502
    _anotar("Lista enviada ao Holyrics", True, "{} itens".format(n), _autor())
    return jsonify({"ok": True, "itens": n})


@app.post("/api/conteudo/midia")
def conteudo_midia():
    """Imagem -> pasta do Holyrics; apresentacao (pptx/pdf) -> imagens. O
    resultado entra na lista do culto. Nao projeta."""
    barrado = _barrar_operador(True)
    if barrado:
        return barrado
    arquivo = request.files.get("arquivo")
    if arquivo is None:
        return jsonify({"erro": "nenhum arquivo"}), 400
    dados = arquivo.read(mod_midia.LIMITE_VIDEO + 1)
    raiz = _pasta_imagens()
    if mod_midias_ao_vivo.eh_audio(dados, arquivo.filename):
        # Audio vai para o acervo de audio (midias ao vivo), nao para a lista do telao.
        try:
            ref = mod_midias_ao_vivo.importar_audio(dados, arquivo.filename, mod_midias_ao_vivo.midias().pasta())
        except mod_midia.ErroMidia as erro:
            return jsonify({"erro": str(erro)}), 400
        _anotar("Áudio importado: " + mod_midias_ao_vivo.nome_de(ref), True, "no acervo de áudio", _autor())
        return jsonify({"ok": True, "audio": True, "item": {"tipo": "audio", "ref": ref, "titulo": mod_midias_ao_vivo.nome_de(ref)}})
    try:
        if mod_midia.tipo_da_imagem(dados):
            nome = mod_midia.importar_imagem(dados, arquivo.filename, raiz)
            item = {"tipo": "imagem", "ref": nome, "titulo": os.path.basename(nome), "origem": "importado"}
        elif mod_midia.tipo_do_video(dados, arquivo.filename):
            nome = mod_midia.importar_video(dados, arquivo.filename, mod_midia.pasta_de_videos(raiz))
            item = {"tipo": "video", "ref": nome, "titulo": os.path.basename(nome), "origem": "importado"}
        else:
            convertido = mod_midia.converter(dados, arquivo.filename, raiz)
            item = {"tipo": "apresentacao", "ref": convertido, "origem": "importado",
                    "titulo": os.path.splitext(mod_midia.nome_seguro(arquivo.filename))[0],
                    "detalhe": "{} imagens".format(len(convertido["arquivos"]))}
        novo = _lista_do_culto.adicionar(item)
    except (mod_midia.ErroMidia, mod_lista.ErroLista) as erro:
        return jsonify({"erro": str(erro)}), 400
    except Exception as erro:
        return jsonify({"erro": "não consegui importar: " + str(erro)[:160]}), 502
    _anotar("Importado: " + novo["titulo"], True, "na lista do culto", _autor())
    return jsonify({"ok": True, "item": novo})



# -- estudio de som (/som, Church Audio Studio) ----------------------------------
# Tudo em ponte/som/. Aqui so os ganchos: contexto do culto, Holyrics, motor de
# luz e a autenticacao da Ponte. Sem `som.ativo` (ou sem numpy) o estudio nao
# sobe e o /som explica o motivo; o resto da Ponte nao muda em nada.
_som = {"estudio": None, "motivo": None}


def _som_estudio():
    return _som["estudio"]


def _som_leitor_contexto():
    """O retrato do culto para a linha do tempo do som. Na principal, o que ela
    ja sabe; num secundario (o PC do som), perguntando a principal."""
    if _maquina["principal"] is None:
        with _tranca_estado:
            est = dict(_estado)
        with _tranca_ordem:
            ordem = _retrato_da_ordem()
    else:
        est, codigo = _pedir_ao_principal("GET", "/api/estado", timeout=1.5)
        if codigo != 200:
            raise RuntimeError("a principal respondeu {}".format(codigo))
        ordem = est.get("ordem") or {}
    momento = None
    atual = ordem.get("atual")
    if atual is not None and atual < len(ordem.get("momentos") or []):
        momento = ordem["momentos"][atual].get("nome")
    hol = est.get("holyrics") or {}
    try:
        estado_culto = _estado_do_culto.retrato()["estado"] if _maquina["principal"] is None else None
    except Exception:
        estado_culto = None
    musica = hol.get("nome") if str(hol.get("tipo") or "").lower() in ("song", "music", "musica", "música") else None
    return {"momento": momento, "estado_culto": estado_culto, "holyrics": hol, "obs": est.get("obs") or {},
            "musica": musica, "parte": None}


class _HolyricsPelaPrincipal:
    """O PC do som nao fala com o Holyrics: pede a principal (so leitura)."""

    def pedir(self, acao, dados=None):
        if acao != "GetMediaPlayerInfo":
            raise RuntimeError("só leitura do player")
        corpo, codigo = _pedir_ao_principal("GET", "/api/som/midia-holyrics", timeout=1.5)
        if codigo != 200 or not corpo.get("ok"):
            raise RuntimeError(corpo.get("erro") or "principal sem Holyrics")
        return {"data": corpo.get("data")}


def _som_so_local():
    if not _e_local():
        return jsonify({"erro": "Isso só pode ser feito no próprio PC do estúdio (técnico presente)."}), 403
    if request.method == "POST" and request.headers.get("X-Ponte-Operador") != "1":
        return jsonify({"erro": "pedido sem a marca do painel do operador"}), 403
    return None


def _som_autorizar(nivel):
    """False = leitura; True = comando (com a marca do painel); "sensivel" =
    audio ao vivo e exportacao: so quem pode comandar, sem exigir a marca
    (o navegador nao manda cabecalho num <audio> nem num download)."""
    if nivel != "sensivel":
        return _barrar_operador(bool(nivel))
    if _e_local():
        g.autor = "PC local"
        return None
    aparelho = _acesso.quem(request.cookies.get(mod_acesso.COOKIE))
    if aparelho is None or not _acesso.pode_comandar(aparelho):
        return jsonify({"erro": "Este aparelho não pode ouvir o áudio nem exportar a linha do tempo."}), 403
    g.autor = "{} ({})".format(aparelho["nome"], aparelho["perfil"])
    return None


def _som_player_holyrics():
    cliente = _contexto.get("holyrics_saude")
    if cliente is None:
        raise RuntimeError("Holyrics desligado neste PC")
    return (cliente.pedir("GetMediaPlayerInfo") or {}).get("data")


def _som_dono():
    """Endereco do PC do som quando ESTE PC repassa a ele: som.dono no config
    (escrito a mao) ou, sem ele, o que o PC do som anunciou sozinho."""
    conf = str(((_config.get("som") or {}).get("dono")) or "").strip()
    if conf:
        return conf
    return _som_pareamento_ler().get("dono") or None


def _som_chave():
    """Chave do repasse entre os PCs da igreja. som.chave_repasse no config
    vale primeiro; sem ela a chave e automatica: o PC do som sorteia a sua
    e a anuncia a principal (ver _som_anunciar)."""
    conf = str(((_config.get("som") or {}).get("chave_repasse")) or "").strip()
    if conf:
        return conf
    dados = _som_pareamento_ler()
    if _maquina["principal"] is None:
        return dados.get("chave") or None
    return dados.get("minha_chave") or None


# -- pareamento automatico entre a principal e o PC do som --------------------
#
# Ninguem precisa copiar chave de um PC para o outro:
# - o PC do som (estudio ligado e com principal no maquina.yaml) sorteia uma
#   chave uma vez, guarda em DADOS/som_pareamento.json e se anuncia a
#   principal a cada minuto (o IP dele pode mudar);
# - a principal guarda a primeira chave que chegar e o endereco de quem
#   anunciou (o IP vem da conexao, nunca do corpo). Depois so aceita a MESMA
#   chave (so o endereco muda). Chave nova so do mesmo IP (o PC do som foi
#   reinstalado) ou quando o PC do som antigo nao responde mais.
# A chave nunca sai da principal: nenhuma rota a devolve.
_SOM_PAREAMENTO = os.path.join(DADOS, "som_pareamento.json")
_som_par_tranca = threading.Lock()
_som_par_avisos = {"ultimo": ""}


def _som_pareamento_ler():
    try:
        with open(_SOM_PAREAMENTO, encoding="utf-8") as arq:
            dados = json.load(arq)
        return dados if isinstance(dados, dict) else {}
    except (OSError, ValueError):
        return {}


def _som_pareamento_gravar(dados):
    os.makedirs(os.path.dirname(_SOM_PAREAMENTO), exist_ok=True)
    temp = _SOM_PAREAMENTO + ".tmp"
    with open(temp, "w", encoding="utf-8") as arq:
        json.dump(dados, arq)
    try:
        os.chmod(temp, 0o600)
    except OSError:
        pass
    os.replace(temp, _SOM_PAREAMENTO)


def _som_minha_chave():
    """PC do som: a chave dele, sorteada na primeira vez."""
    import secrets
    with _som_par_tranca:
        dados = _som_pareamento_ler()
        if not dados.get("minha_chave"):
            dados["minha_chave"] = secrets.token_urlsafe(32)
            _som_pareamento_gravar(dados)
        return dados["minha_chave"]


def _som_anunciar_uma_vez():
    """PC do som -> principal. -> (ok, texto)."""
    if _maquina["principal"] is None or not (_config.get("som") or {}).get("ativo"):
        return False, "não é o PC do som"
    if str(((_config.get("som") or {}).get("chave_repasse")) or "").strip():
        return False, "chave escrita à mão no config"
    try:
        corpo, codigo = _pedir_ao_principal("POST", "/api/som/anunciar",
                                            {"porta": _porta["valor"], "chave": _som_minha_chave()}, timeout=4.0)
    except Exception as erro:
        return False, "principal fora do ar ({})".format(str(erro)[:60])
    return codigo == 200, corpo.get("nota") or corpo.get("erro") or "HTTP {}".format(codigo)


def _som_anunciar():
    ultimo = None
    while True:
        ok, texto = _som_anunciar_uma_vez()
        if (ok, texto) != ultimo and texto != "não é o PC do som":
            print("  [som] pareamento com a principal: " + texto)
            if not ok and "principal fora do ar" not in texto:
                _anotar("Pareamento do som com a principal", False, texto, "som")
            ultimo = (ok, texto)
        time.sleep(60)


def _som_dono_responde(url):
    import urllib.error
    import urllib.request
    if not url:
        return False
    try:
        with urllib.request.urlopen(url.rstrip("/") + "/api/som/estado", timeout=3):
            return True
    except urllib.error.HTTPError:
        return True   # respondeu, mesmo que com erro: o PC esta la
    except Exception:
        return False


@app.post("/api/som/anunciar")
def som_anunciar():
    import hmac
    import ipaddress
    if _maquina["principal"] is not None:
        return jsonify({"ok": False, "erro": "este PC não é a principal"}), 409
    if str(((_config.get("som") or {}).get("dono")) or "").strip() or \
            str(((_config.get("som") or {}).get("chave_repasse")) or "").strip():
        return jsonify({"ok": False, "erro": "PC do som escrito à mão no config da principal"}), 409
    if (_config.get("som") or {}).get("ativo"):
        return jsonify({"ok": False, "erro": "o estúdio de som roda na própria principal"}), 409
    ip = request.remote_addr or ""
    try:
        endereco = ipaddress.ip_address(ip)
    except ValueError:
        return jsonify({"ok": False, "erro": "endereço inválido"}), 400
    if not (endereco.is_private or endereco.is_loopback) or request.headers.get("X-Forwarded-For"):
        return jsonify({"ok": False, "erro": "só PCs da rede da igreja"}), 403
    corpo = request.get_json(silent=True) or {}
    chave = str(corpo.get("chave") or "")
    try:
        porta = int(corpo.get("porta") or 8700)
    except (TypeError, ValueError):
        porta = 0
    if not (32 <= len(chave) <= 128) or not re.fullmatch(r"[A-Za-z0-9_-]+", chave) or not (1 <= porta <= 65535):
        return jsonify({"ok": False, "erro": "anúncio inválido"}), 400
    dono = "http://{}:{}".format("[{}]".format(ip) if endereco.version == 6 else ip, porta)
    nome = re.sub(r"[\x00-\x1f]", "", __import__("urllib.parse").parse.unquote(request.headers.get("X-Ponte-Maquina") or ""))[:60] or "PC do som"
    with _som_par_tranca:
        dados = _som_pareamento_ler()
        antiga = dados.get("chave") or ""
        if antiga and not hmac.compare_digest(antiga.encode("utf-8"), chave.encode("utf-8")):
            mesmo_ip = (dados.get("dono") or "").startswith("http://{}:".format(ip)) or \
                (dados.get("dono") or "").startswith("http://[{}]:".format(ip))
            if not mesmo_ip and _som_dono_responde(dados.get("dono") or ""):
                texto = "{} ({}) se anunciou como PC do som, mas o PC do som pareado ({}) continua respondendo".format(
                    nome, ip, dados.get("nome") or dados.get("dono"))
                if _som_par_avisos["ultimo"] != texto:
                    _som_par_avisos["ultimo"] = texto
                    _anotar("Pareamento do som recusado", False, texto, "som")
                return jsonify({"ok": False, "erro": "já existe outro PC do som pareado e ele está respondendo"}), 409
        novo = not antiga or dados.get("chave") != chave
        mudou = novo or dados.get("dono") != dono
        if mudou:
            dados.update({"chave": chave, "dono": dono, "nome": nome, "em": time.time()})
            _som_pareamento_gravar(dados)
    if mudou:
        _anotar("PC do som pareado" if novo else "PC do som mudou de endereço", True, "{} em {}".format(nome, dono), "som")
        print("  [som] {} em {}".format("PC do som pareado" if novo else "PC do som mudou de endereço", dono))
    return jsonify({"ok": True, "nota": "pareado com a principal" if novo else "pareamento em dia"})


def _som_registrar_rotas():
    from ponte.som import rotas as som_rotas
    _som_estudio.motivo = None
    _som_estudio.player_holyrics = _som_player_holyrics
    app.register_blueprint(som_rotas.criar(_som_estudio, RAIZ, _som_autorizar, _som_so_local, _autor,
                                           dono=_som_dono, chave_repasse=_som_chave))


def _aparelhos_registrar_rotas():
    """O cadastro de aparelhos (ponte/aparelhos_rotas.py): /aparelhos e /api/aparelhos/*."""
    from ponte import aparelhos_rotas
    app.register_blueprint(aparelhos_rotas.criar(
        _aparelhos, RAIZ, _barrar_operador, _aplicar_ativo, lambda: _contexto.get("luzes"),
        lambda: bool(SIMULAR or _config.get("_isolado")), lambda: _sessao_calibracao().ativa(),
        som_sabe=_som_conhece_cadastro, som_falhou=_som_cadastro_falhou))


def _obs_da_calibracao():
    """Um cliente do OBS so para a camera do /calibrar (como o do Seguir):
    uma foto lenta nunca segura os botoes do painel."""
    if SIMULAR:
        return _contexto.get("obs")
    args = _args_obs()
    atual = _pecas.get("obs_calibrar")
    if atual is None or atual[0] != args:
        atual = (args, ClienteOBS(*args, timeout=3.0, tentativas=1))
        _pecas["obs_calibrar"] = atual
    return atual[1]


def _preparar_camera_calibracao():
    """None se o OpenCV ja esta aqui. Sem ele, instala em segundo plano (uma
    vez) e devolve o motivo para a tela."""
    if not mod_dependencias.faltando("camera"):
        return None
    if SIMULAR:
        return "a câmera precisa do OpenCV (requirements-seguir.txt)"
    estado = (_deps["instalador"].retrato().get("camera") or {}).get("estado")
    if estado == "falhou":
        return "não consegui instalar o OpenCV: " + str(_deps["instalador"].retrato()["camera"].get("detalhe") or "")[:140]
    if estado not in ("na_fila", "instalando"):
        _deps["instalador"].em_segundo_plano(["camera"])
    return "preparando a câmera (instalando, só na primeira vez)…"


_aparelhos_registrar_rotas()
app.register_blueprint(mod_templo_fiel_rotas.criar(
    RAIZ, _fiel, _templo, lambda: _unidades_moveis(), _sessao_calibracao, _barrar_operador, _barrar_calibracao,
    _bloqueio_da_calibracao, _pode_calibrar, lambda: bool(SIMULAR or _config.get("_isolado")),
    lambda t, ok, d: _anotar(t, ok, d, "calibração"), lambda: _registrar_trajetos(),
    obs=lambda: _obs_da_calibracao(), preparar_camera=lambda: _preparar_camera_calibracao(),
    caminho_camera=os.path.join(DADOS, "templo", "camera.json")))


def _midias_registrar_rotas():
    """Midias ao vivo (ponte/midias_ao_vivo.py e midias_rotas.py): audio no
    tocador do PC ligado a mesa, volume do video do telao e /api/midias/*."""
    from ponte import midias_rotas
    mod_midias_ao_vivo.configurar(
        pasta_audio=lambda: mod_midias_ao_vivo.pasta_de_audios(_pasta_imagens(), os.path.join(DADOS, "_audios")),
        holyrics=lambda: _contexto.get("holyrics"), holyrics_leitura=lambda: _contexto.get("holyrics_saude"),
        abrir_tocador=lambda: _abrir_tocador_no_pc(),
        anotar=lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "midias"))
    app.register_blueprint(midias_rotas.criar(mod_midias_ao_vivo.midias, RAIZ, _barrar_operador, _autor))


_midias_registrar_rotas()


def _som_pedir(metodo, caminho, corpo=None, autor="operador", timeout=4.0):
    """Fala com o estudio sem passar pelo navegador: neste PC, ou no PC do som
    (som.dono) pelo mesmo repasse com chave das rotas. Nunca levanta excecao.
    caminho: "acoes" (GET) ou "acoes/<id>/executar" (POST). -> (json, codigo)."""
    dono = _som_dono()
    if dono:
        import urllib.error
        import urllib.parse
        import urllib.request
        from ponte.som import rotas as som_rotas
        cab = {"Content-Type": "application/json", "X-Ponte-Operador": "1"}
        chave = _som_chave()
        if chave:
            cab[som_rotas.CAB_CHAVE] = chave
            cab[som_rotas.CAB_AUTOR] = urllib.parse.quote(str(autor or "")[:60])
        dados = json.dumps(corpo or {}).encode("utf-8") if metodo == "POST" else None
        pedido = urllib.request.Request(dono.rstrip("/") + "/api/som/" + caminho, data=dados, method=metodo, headers=cab)
        try:
            with urllib.request.urlopen(pedido, timeout=timeout) as r:
                return json.loads(r.read() or b"{}"), r.status
        except urllib.error.HTTPError as erro:
            try:
                resposta = json.loads(erro.read() or b"{}")
            except Exception:
                resposta = {}
            return (resposta if isinstance(resposta, dict) else {}), erro.code
        except Exception as erro:
            return {"ok": False, "erro": "O PC do som não respondeu ({}).".format(str(erro)[:80])}, 502
    est = _som["estudio"]
    if est is None:
        return {"ok": False, "indisponivel": _som_estudio.motivo or "Estúdio de som desligado neste PC."}, 503
    try:
        if metodo == "GET" and caminho == "acoes":
            return est.acoes_tela(), 200
        return est.acao(caminho, corpo or {}, autor)
    except Exception as erro:
        return {"ok": False, "erro": "O estúdio de som falhou: {}".format(str(erro)[:120])}, 500


def _som_acoes_do_operador():
    """Acoes de mesa que aparecem no /operador e podem ir nos momentos do culto
    (config som.operador_acoes). Padrao: so "Som do PC". O /som tem todas."""
    lista = (_config.get("som") or {}).get("operador_acoes")
    if not isinstance(lista, list):
        return ["sompc"]
    return [str(x).strip() for x in lista if str(x).strip()]


def _som_executar_acao(ident, autor):
    """Passo "som" das acoes dos momentos (ponte/cues.py): executa uma acao de
    mesa pelo id. -> (estado, detalhe) com estado ok | erro | pulado."""
    if ident not in _som_acoes_do_operador():
        return "pulado", "ação de mesa {} não está liberada para os momentos (som.operador_acoes)".format(ident)
    if not _som_dono() and _som["estudio"] is None and not (_config.get("som") or {}).get("ativo"):
        return "pulado", "sem estúdio de som neste PC (som.ativo ou som.dono)"
    corpo, codigo = _som_pedir("POST", "acoes/{}/executar".format(ident),
                               {"idempotency_key": os.urandom(16).hex(), "confirmado": True,
                                "motivo": str(autor)[:60]}, autor=autor, timeout=20.0)
    status = corpo.get("status")
    if codigo == 200 and status == "confirmado":
        return "ok", "ação de mesa {}: feita".format(ident)
    motivo = corpo.get("erro") or corpo.get("indisponivel")
    if not motivo:
        ruins = [p for p in (corpo.get("passos") or []) if p.get("status") not in ("confirmado", "nao_executado")]
        motivo = (ruins[0].get("motivo") or ruins[0].get("status")) if ruins else (status or "HTTP {}".format(codigo))
    return "erro", "ação de mesa {}: {}".format(ident, str(motivo)[:160])


@app.get("/api/operador/som")
def operador_som():
    """Faixa "Som" do /operador: as acoes de mesa deste PC ou do PC do som.
    Sempre 200 (o motivo vai no corpo): estudio desligado ou PC do som fora
    nao pode sujar o painel com erro."""
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    corpo, codigo = _som_pedir("GET", "acoes", autor=_autor(), timeout=3.0)
    if codigo != 200 or not isinstance(corpo, dict) or corpo.get("ok") is False:
        motivo = (corpo or {}).get("indisponivel") or (corpo or {}).get("erro") or "o estúdio de som respondeu {}".format(codigo)
        return jsonify({"ok": True, "disponivel": False, "motivo": str(motivo)[:200], "acoes": []})
    # So as acoes liberadas para o operador e os momentos (som.operador_acoes);
    # o /som continua com todas.
    liberadas = _som_acoes_do_operador()
    acoes = [{"id": a.get("id"), "nome": a.get("nome"), "icone": a.get("icone"), "favorita": True,
              "confirmar": bool(a.get("confirmar")), "resumo": a.get("resumo") or [], "ultima": a.get("ultima")}
             for a in corpo.get("acoes") or [] if isinstance(a, dict) and a.get("id") in liberadas]
    acoes.sort(key=lambda a: liberadas.index(a["id"]))
    return jsonify({"ok": True, "disponivel": True, "escrita_x32": bool(corpo.get("escrita_x32")),
                    "pelo_pc_do_som": bool(_som_dono()), "acoes": acoes,
                    "canais": [c for c in corpo.get("canais") or [] if isinstance(c, dict)],
                    "desfazer_s": corpo.get("desfazer_s")})


_LOCAIS = ("", "127.0.0.1", "localhost", "::1", "0.0.0.0")


def _obs_do_culto():
    """Endereco do notebook do OBS que a Ponte principal ja usa."""
    conf = _config.get("obs") or {}
    host = str(conf.get("host") or "").strip()
    if conf.get("ativo") and host not in _LOCAIS:
        return host
    return None


@app.get("/api/som/descoberta")
def som_descoberta():
    """So leitura, como /api/estado: o PC do som pergunta a principal onde
    fica o notebook do OBS, para preencher o estudio sozinho."""
    return jsonify({"obs_host": _obs_do_culto()})


def _som_preencher():
    """IP do notebook do OBS e da X32 preenchidos SOZINHOS quando estiverem
    vazios (nunca troca o que alguem escreveu). O OBS vem da principal; a X32
    e achada na rede com /xinfo (so leitura). Grava como ajuste: aparece
    preenchido em Configuracoes › Estudio de som."""
    global _config
    if SIMULAR:
        return
    conf = _config.get("som") or {}
    mudancas, notas = {}, []
    if not str((conf.get("srt") or {}).get("destino") or "").strip():
        obs = _obs_do_culto()
        if obs is None and _maquina["principal"] is not None:
            try:
                corpo, codigo = _pedir_ao_principal("GET", "/api/som/descoberta", timeout=3.0)
                obs = corpo.get("obs_host") if codigo == 200 else None
            except Exception:
                obs = None
        if obs:
            mudancas["som.srt.destino"] = obs
            notas.append("notebook do OBS em {}".format(obs))
    if not str((conf.get("x32") or {}).get("host") or "").strip():
        try:
            from ponte.som.x32 import descoberta
            mesas = descoberta.descobrir()
        except Exception:
            mesas = []
        if len(mesas) == 1:
            mudancas["som.x32.host"] = mesas[0]["ip"]
            notas.append("{} {} em {}".format(mesas[0]["modelo"], mesas[0]["nome"], mesas[0]["ip"]))
        elif len(mesas) > 1:
            notas.append("{} mesas responderam; escolha em Configurações".format(len(mesas)))
            _som["mesas_achadas"] = mesas
    if not mudancas:
        if notas:
            _anotar("Estúdio de som", True, "; ".join(notas), "som")
        return
    antes = copy.deepcopy(_config.get("som") or {})
    try:
        novos = _ajustes.salvar(mudancas)
    except _FALHA_AO_GRAVAR as erro:      # nada foi gravado: tenta de novo na proxima partida
        _anotar("Estúdio de som", False, "não deu para gravar o que foi achado: {}".format(erro), "som")
        return
    _config = mod_ajustes.aplicar(_config_base["valor"], novos)
    _anotar("Estúdio de som preenchido sozinho", True, "; ".join(notas), "som")
    print("  [som] preenchido sozinho: " + "; ".join(notas))
    if _som["estudio"] is not None:
        _som_reaplicar(antes)


def _som_reaplicar(antes):
    """Configurações salvas: liga, desliga ou reinicia o estúdio na hora."""
    conf = _config.get("som") or {}
    if conf == antes:
        return
    if _som["estudio"] is not None:
        try:
            _som["estudio"].parar()
        except Exception as erro:
            print("[som] ao parar: {}".format(erro))
        _som["estudio"] = None
    if not conf.get("ativo"):
        _som_estudio.motivo = "Estúdio de som desligado neste PC (Configurações › Estúdio de som)."
        _anotar("Estúdio de som desligado", True, "", "som")
        return
    if "som" not in _deps["grupos"] and not SIMULAR:
        # ligado agora pela tela: instala o que faltar e sobe quando chegar
        _deps["grupos"].append("som")
        _deps["instalador"].em_segundo_plano(["som"], depois=_depois_de_instalar)
    _som_ligar()
    _anotar("Estúdio de som ligado", _som["estudio"] is not None, _som_estudio.motivo or "", "som")
    if not antes.get("ativo"):
        threading.Thread(target=_som_preencher, daemon=True).start()


def _som_ligar():
    """Sobe o estudio se o config pedir. Qualquer falha so desliga o estudio."""
    conf = _config.get("som") or {}
    if not conf.get("ativo"):
        _som_estudio.motivo = "Estúdio de som desligado neste PC (som.ativo no config.yaml). Ver docs/som/INSTALAR.md."
        return
    try:
        from ponte.som import servico as som_servico
    except ImportError as erro:
        if "som" in _deps["grupos"]:
            _som_estudio.motivo = "Preparando o estúdio: instalando numpy/scipy/sounddevice (só na primeira vez)…"
        else:
            _som_estudio.motivo = "Faltam dependências do estúdio ({}). Instale requirements-som.txt.".format(erro)
        print("  [som] " + _som_estudio.motivo)
        return
    try:
        principal = _maquina["principal"] is None
        ganchos = {"leitor_contexto": _som_leitor_contexto, "movimento": _contexto.get("movimento"),
                   "hora_da_referencia": None if principal else
                   (lambda: _pedir_ao_principal("GET", "/api/som/hora", timeout=1.5)[0]["agora"]),
                   "anotar": _anotar, "fatos": _fatos_locais,
                   "cliente_holyrics": _contexto.get("holyrics_saude") if principal else _HolyricsPelaPrincipal()}
        if SIMULAR:
            conf = dict(conf, modo="simulacao", forcar_simulacao=True)   # treino nunca sai da simulacao
        _som["estudio"] = som_servico.Estudio(conf, os.path.join(DADOS, "_som"), maquina=_maquina,
                                              ganchos=ganchos).comecar()
        print("  [som] estúdio no ar em /som ({})".format(_som["estudio"].modo))
    except Exception as erro:
        _som["estudio"] = None
        _som_estudio.motivo = "O estúdio de som não subiu: {}".format(str(erro)[:160])
        print("  [som] " + _som_estudio.motivo)



# -- Modo Apresentacao (teatro) ------------------------------------------------
#
# Roteiro de uma apresentacao com GO pelo celular/tablet. Ver
# ponte/apresentacao.py (regras) e docs/MODO-APRESENTACAO.md. Tres modos:
#
#   simulacao       padrao: nada sai para equipamento (quadro virtual)
#   ensaio_tecnico  equipamento real, so no PC da projecao, fora do culto e
#                   de transmissao, com as tres confirmacoes da equipe
#   ao_vivo         so com `apresentacao.ao_vivo_autorizado: true` no
#                   config.yaml (decisao da equipe tecnica) e versao aprovada
#
# A luz sai pelo MESMO cliente de luz do culto (um emissor so), so nos canais
# confirmados; mutes so pela guarda da X32 do estudio de som (allowlist,
# lease e leitura de volta); audio toca no PC que abrir /apresentacao/tocador.

_apres = {"repo": mod_apresentacao.Repositorio(os.path.join(DADOS, "_apresentacoes")), "sessoes": {},
          "sim": None, "real": None, "tranca": threading.Lock()}


class _AdaptadoresReais:
    def __init__(self):
        self.esmaecedor = mod_apres_luz.Esmaecedor(self._ler, self._aplicar, passo=0.1)

    @staticmethod
    def _cliente():
        return _contexto.get("luzes")

    def _ler(self):
        cliente = self._cliente()
        if cliente is None:
            return {}
        if hasattr(cliente, "retrato"):
            return {int(k): int(v) for k, v in (cliente.retrato().get("canais") or {}).items()}
        quadro = getattr(cliente, "_quadro", None)
        return {i + 1: int(v) for i, v in enumerate(quadro)} if quadro is not None else {}

    def _aplicar(self, canais):
        cliente = self._cliente()
        if cliente is not None and not _sessao_calibracao().ativa():
            cliente.aplicar(canais)

    def luz(self, plano, ctx):
        if self._cliente() is None:
            return {"estado": "pendente", "detalhe": "luz desligada neste PC (luzes.driver: nenhum)"}
        if _sessao_calibracao().ativa():
            return {"estado": "bloqueado", "detalhe": "calibração aberta: um emissor por vez"}
        if not plano["canais"]:
            return {"estado": "pendente", "detalhe": "nenhum canal da look está confirmado"}
        self.esmaecedor.ir(plano["canais"], plano["fade_s"])
        return {"estado": "enviado", "detalhe": "{} canais, fade {:g} s (Art-Net não confirma: sem retorno)".format(
            len(plano["canais"]), plano["fade_s"])}

    def beam(self, pedido, ctx):
        """O beam da cena ({"efeito", "forca"}) ou None: fecha."""
        controle = _contexto.get("beam")
        if controle is None or not controle.d["ligado"]:
            return {"estado": "pendente", "detalhe": "beam desligado"} if pedido else {"estado": "ok", "detalhe": "sem beam"}
        if _sessao_calibracao().ativa():
            return {"estado": "bloqueado", "detalhe": "calibração aberta: um emissor por vez"}
        motivo = _beam_pedido(pedido)
        if motivo:
            return {"estado": "pendente", "detalhe": "beam fechado: " + motivo}
        return {"estado": "enviado", "detalhe": "beam: " + ((controle.efeito_de(pedido["efeito"]) or {}).get("nome") or "")
                if pedido else "beam fechado"}

    def beam_parar(self):
        if _contexto.get("beam") is not None:
            _contexto["beam"].parar_movimento()

    def parar_esmaecimento(self):
        self.esmaecedor.cancelar()

    def movimento(self, mov, ctx):
        motor = _contexto.get("movimento")
        if motor is None:
            return {"estado": "erro", "detalhe": "o motor de movimento não carregou"}
        if mov.get("requires_calibration") and not _apres_calibracao_validada():
            return {"estado": "bloqueado", "detalhe": "{}: sem calibração validada; fachos estáticos".format(mov["id"])}
        perigosos = {m["id"] for m in motor.catalogo() if m.get("perigoso")}
        if mov["modo_ponte"] in perigosos:
            return {"estado": "bloqueado", "detalhe": "modo perigoso (estrobo) nunca roda no teatro"}
        try:
            _escolher_modo(mov["modo_ponte"])
        except mod_movimento.ErroMovimento as erro:
            return {"estado": "erro", "detalhe": str(erro)}
        return {"estado": "enviado", "detalhe": "{} → modo {}".format(mov["id"], mov["modo_ponte"])}

    def parar_movimento(self, ctx):
        motor = _contexto.get("movimento")
        if motor is None:
            return {"estado": "pendente", "detalhe": "sem motor de movimento"}
        for f in (lambda: motor.definir_estudio(None), lambda: motor.escolher(None)):
            try:
                f()
            except Exception:
                pass
        _seguir_cede()
        cliente = self._cliente()
        if cliente is not None:
            try:
                cliente.reenviar()
            except Exception:
                pass
        return {"estado": "enviado", "detalhe": "movimentos parados (fachos na posição da cena)"}

    def mics(self, desejado, mapa, ctx):
        itens, erros = {}, 0
        for mic, aberto in desejado.items():
            m = (mapa or {}).get(str(mic)) or {}
            if not m.get("canal") or not m.get("confirmado"):
                itens[str(mic)] = {"estado": "orientacao", "aberto": aberto, "detalhe": "sem canal confirmado"}
                continue
            r = _apres_x32(m["canal"], aberto, "{}-mic{}".format(ctx.get("go_id"), mic), ctx.get("autor"))
            itens[str(mic)] = dict(r, aberto=aberto)
            erros += r["estado"] == "erro"
        mapeados = [k for k, v in itens.items() if v["estado"] != "orientacao"]
        if not mapeados:
            return {"estado": "orientacao", "detalhe": "nenhum microfone do teatro mapeado: mutes à mão", "itens": itens}
        return {"estado": "erro" if erros else "enviado", "itens": itens,
                "detalhe": "{} canais comandados, {} com erro".format(len(mapeados), erros)}

    def projecao(self, valor, acao, ctx):
        if valor == "manter":
            return {"estado": "ok", "detalhe": "manter"}
        cliente = _contexto.get("holyrics")
        if isinstance(acao, dict) and acao.get("tirar"):
            if cliente is None:
                return {"estado": "erro", "detalhe": "Holyrics desligado: tirar do telão à mão"}
            self._parar_video(cliente, sempre=True)
            if getattr(self, "tela_preta", False):
                try:
                    cliente.pedir("SetF10", {"enable": False})
                except Exception:
                    pass
                self.tela_preta = False
            return {"estado": "enviado", "detalhe": "telão limpo, vídeo parado"}
        if isinstance(acao, dict) and acao.get("tela_preta"):
            if cliente is None:
                return {"estado": "erro", "detalhe": "Holyrics desligado: tela preta à mão"}
            if getattr(self, "tela_preta", False):
                return {"estado": "ok", "detalhe": "a tela preta já estava no telão"}
            if self._imagem_no_telao(cliente, mod_midia.IMAGEM_PRETA):
                return {"estado": "ok", "detalhe": "a imagem preta já estava no telão"}
            if getattr(self, "video", None):
                # 20/12/2026: parar e fechar o video antes deixava o telao vazio
                # e o Holyrics mostrava o papel de parede no meio. A imagem preta
                # entra por cima do video, e so depois o player para (sem fechar).
                r = self._imagem_preta()
                if r["estado"] == "enviado":
                    self._parar_player(cliente)
                    return r
                self._parar_video(cliente)
            try:
                cliente.pedir("SetF10", {"enable": True})
            except Exception as erro:
                # 20/12/2026: sem nada no telao o Holyrics recusa o F10 ("No
                # presentation available"), e e assim que o telao fica depois de
                # parar o video da cena anterior. Ai quem escurece e uma imagem preta.
                if not _recusa_sem_apresentacao(erro):
                    raise
                return self._imagem_preta()
            self.tela_preta = True
            return {"estado": "enviado", "detalhe": "tela preta"}
        if not isinstance(acao, dict) or not (acao.get("acao") or acao.get("tipo")):
            return {"estado": "manual", "detalhe": "trocar à mão: {}".format(valor)}
        imagem = acao.get("tipo") == "imagem"
        if imagem and cliente is not None and not getattr(self, "tela_preta", False) \
                and self._imagem_no_telao(cliente, acao.get("ref")):
            # 20/12/2026: cada ShowImage abre uma apresentacao nova, e na troca o
            # Holyrics mostra o papel de parede por um instante: entre duas cenas
            # pretas o telao piscava. A mesma imagem ja no telao nao e reenviada.
            return {"estado": "ok", "detalhe": "{} já estava no telão".format(os.path.basename(str(acao.get("ref"))))}
        video_antes = cliente is not None and bool(getattr(self, "video", None))
        if cliente is not None and not imagem:
            # 19/12/2026: o video de uma cena (o dos pastores, com o grilo) nao
            # parava nunca. Qualquer outra coisa no telao para ele antes.
            # (Imagem: o video para DEPOIS que ela entra, para nao abrir buraco.)
            self._parar_video(cliente)
        if getattr(self, "tela_preta", False) and cliente is not None:
            # A cena anterior escureceu o telao: tira a tela preta antes de mostrar.
            try:
                cliente.pedir("SetF10", {"enable": False})
            except Exception:
                pass
            self.tela_preta = False
        if acao.get("tipo") in ("video", "imagem"):
            # Arquivo da pasta de midia do Holyrics, pelo mesmo caminho da aba
            # Midia do operador. Arquivo que falta NAO e trocado por outro.
            raiz = _pasta_imagens()
            if acao["tipo"] == "video":
                raiz, extensoes = mod_midia.pasta_de_videos(raiz), mod_midia.VIDEOS
            else:
                extensoes = mod_midia.EXT_IMAGENS
            if mod_midia.arquivo_de_midia(raiz, acao.get("ref"), extensoes) is None:
                return {"estado": "erro", "detalhe": "{} não está na pasta do Holyrics: trocar à mão".format(acao.get("ref"))}
            # Pelo mesmo caminho das midias do operador (20/12/2026): o player
            # volta a 100 antes de um video novo, e o video aparece no Tocando agora.
            mod_midias_ao_vivo.antes_de_projetar(acao["tipo"])
            _projecao.mostrar({"tipo": acao["tipo"], "ref": acao["ref"], "titulo": os.path.basename(str(acao["ref"]))})
            mod_midias_ao_vivo.telao_mostrou(acao["tipo"], acao["ref"])
            volume = acao.get("volume") if acao["tipo"] == "video" else None
            nota_volume = ""
            if volume is not None and volume != 100:
                r_vol = mod_midias_ao_vivo.volume_do_telao(volume, True)
                nota_volume = " (volume {})".format(volume) if r_vol.get("ok") else \
                    " (volume {} não entrou: {})".format(volume, r_vol.get("erro"))
            if imagem and video_antes:
                # A imagem ja cobre o video: so para o player, sem fechar (fecharia a imagem).
                self._parar_player(cliente)
            if acao["tipo"] == "video":
                self.video = acao["ref"]
            return {"estado": "enviado", "detalhe": "{} no telão: {}{}".format(
                "Vídeo" if acao["tipo"] == "video" else "Imagem", acao["ref"], nota_volume)}
        cliente = _contexto.get("holyrics")
        if cliente is None:
            return {"estado": "erro", "detalhe": "Holyrics desligado"}
        cliente.pedir(str(acao["acao"]), acao.get("dados") or {})
        return {"estado": "enviado", "detalhe": "Holyrics: {}".format(acao["acao"])}

    def _parar_video(self, cliente, sempre=False):
        """Para o player de midia do Holyrics e fecha o que esta no telao, se
        uma cena pos video (ou sempre, no Tirar do telao). Nunca levanta erro."""
        if not sempre and not getattr(self, "video", None):
            return
        for verbo, dados in (("MediaPlayerAction", {"action": "stop"}), ("CloseCurrentPresentation", {})):
            try:
                cliente.pedir(verbo, dados)
            except Exception:
                pass
        self.video = None

    def _parar_player(self, cliente):
        """So para o player do Holyrics, sem fechar o que esta no telao."""
        try:
            cliente.pedir("MediaPlayerAction", {"action": "stop"})
        except Exception:
            pass
        self.video = None

    @staticmethod
    def _imagem_no_telao(cliente, ref):
        """True so quando o Holyrics diz que a imagem `ref` ja esta no telao.
        Sem resposta ou com outra coisa (alguem mexeu a mao): False, e a cena manda."""
        if not ref:
            return False
        try:
            atual = (cliente.pedir("GetCurrentPresentation", {}) or {}).get("data")
        except Exception:
            return False
        if not isinstance(atual, dict) or str(atual.get("type") or "").lower() != "image":
            return False
        nome = os.path.basename(str(atual.get("name") or "").replace("\\", "/")).lower()
        return bool(nome) and nome == os.path.basename(str(ref).replace("\\", "/")).lower()

    def _imagem_preta(self):
        """Tela preta sem o F10: uma imagem preta da pasta de imagens do
        Holyrics (criada na primeira vez). A cena seguinte que mostra outra
        coisa troca a imagem; Tirar do telao e CloseCurrentPresentation fecham."""
        ok, detalhe = _mostrar_imagem_preta()
        return {"estado": "enviado" if ok else "erro", "detalhe": detalhe}

    def cena_do_painel(self, nome, ctx):
        """A cena inteira do painel (looks_salvas.yaml), pelo mesmo caminho do
        botao dela: quadro absoluto, beam da cena e o movimento padrao."""
        nome = str(nome or "")
        if self._cliente() is None:
            return {"estado": "pendente", "detalhe": "luz desligada neste PC (luzes.driver: nenhum)"}
        if _sessao_calibracao().ativa():
            return {"estado": "bloqueado", "detalhe": "calibração aberta: um emissor por vez"}
        if nome not in (_contexto.get("looks") or {}):
            return {"estado": "erro", "detalhe": "a cena \"{}\" não existe mais no painel: a luz ficou como estava".format(nome)}
        self.esmaecedor.cancelar()
        corpo, codigo = _acao_do_painel({"tipo": "cena_luz", "cena": nome}, "local")
        if codigo != 200:
            return {"estado": "erro", "detalhe": "cena {}: {}".format(nome, (corpo or {}).get("erro") or codigo)}
        detalhe = "cena do painel \"{}\" (Art-Net não confirma: sem retorno)".format(nome)
        padrao = (_cenas_meta().get(nome) or {}).get("movimento")
        if padrao:
            _corpo_m, codigo_m = _acao_do_painel({"tipo": "modo_luz", "modo": padrao}, "local")
            detalhe += "; movimento " + padrao if codigo_m == 200 else "; o movimento {} não entrou".format(padrao)
        return {"estado": "enviado", "detalhe": detalhe}

    def cena_segura(self, nome, ctx):
        if not nome:
            return {"estado": "pendente", "detalhe": "cena segura não definida: acender serviço à mão"}
        look = (_contexto.get("looks") or {}).get(str(nome))
        cliente = self._cliente()
        if look is None or cliente is None:
            return {"estado": "erro", "detalhe": "cena segura {} indisponível neste PC".format(nome)}
        canais = {n: 0 for n in range(1, 513)}
        for canal, valor in look.items():
            canais[int(canal)] = int(valor)
        cliente.aplicar(canais)
        _beam_fechar()
        return {"estado": "enviado", "detalhe": "cena {} (sem retorno do Art-Net)".format(nome)}

    def templo(self, estado, ctx):
        """Luzes do templo (liga/desliga, Smart Life) da cena: {id: bool}. So
        as citadas mudam. Sem o modulo das luzes, nada acontece."""
        luzes = _contexto.get("luzes_templo")
        if luzes is None:
            return {"estado": "indisponivel", "detalhe": "luzes do templo não configuradas neste PC"}
        if not estado:
            return {"estado": "ok", "detalhe": "luzes do templo: manter"}
        try:
            r = luzes.aplicar({str(k): bool(v) for k, v in estado.items()}) or {}
        except Exception as erro:
            return {"estado": "erro", "detalhe": "luzes do templo: {}".format(str(erro)[:120])}
        itens = {k: dict(v) if isinstance(v, dict) else {"ok": bool(v), "detalhe": ""} for k, v in r.items()}
        ruins = [k for k, v in itens.items() if not v.get("ok")]
        if ruins:
            motivo = "; ".join("{}: {}".format(k, str(itens[k].get("detalhe") or "sem resposta")[:60]) for k in ruins[:3])
            return {"estado": "erro", "itens": itens,
                    "detalhe": "{} de {} luzes sem resposta ({})".format(len(ruins), len(itens), motivo)}
        return {"estado": "enviado", "itens": itens, "detalhe": "{} luzes do templo comandadas".format(len(itens))}

    def mesa(self, ids, ctx):
        """Acoes de mesa do estudio de som, pelo MESMO caminho dos momentos do
        culto (`_som_executar_acao`): so as liberadas em som.operador_acoes e
        so passando pela guarda de escrita da X32 (allowlist, lease, leitura
        de volta). Nada novo fala com a mesa."""
        itens, ruins, bloqueadas = {}, 0, 0
        for ident in ids or []:
            estado, detalhe = _som_executar_acao(str(ident), str(ctx.get("autor") or "apresentação"))
            if estado == "ok":
                itens[str(ident)] = {"estado": "enviado", "detalhe": detalhe}
            elif estado == "pulado":
                itens[str(ident)] = {"estado": "bloqueado", "detalhe": detalhe}
                bloqueadas += 1
            else:
                itens[str(ident)] = {"estado": "erro", "detalhe": detalhe}
                ruins += 1
        if not itens:
            return {"estado": "ok", "detalhe": "mesa de som: manter"}
        if ruins:
            estado_geral = "erro"
        elif bloqueadas == len(itens):
            estado_geral = "bloqueado"
        else:
            estado_geral = "enviado"
        detalhe = "; ".join(v["detalhe"] for v in itens.values())[:240]
        return {"estado": estado_geral, "itens": itens, "detalhe": detalhe}

    def transmissao(self, acao, ctx):
        """Transmissao/gravacao pelo OBS ja conectado, com as mesmas
        salvaguardas dos botoes do /operador (canal certo do YouTube; guardar o
        arquivo da gravacao). Entrar duas vezes e "ja estava assim"
        (JA_ESTAVA em ponte/cues.py)."""
        tipo = _APRES_TRANSMISSAO.get(str(acao or ""))
        if tipo is None:
            return {"estado": "erro", "detalhe": "ação de transmissão desconhecida: {}".format(acao)}
        if _contexto.get("obs") is None:
            return {"estado": "indisponivel", "detalhe": "a transmissão está desligada neste PC (OBS)"}
        try:
            resultados, recusa = _rodar_com_salvaguardas([{"obs": {"requestType": tipo}}], "Apresentação")
        except Exception as erro:
            return {"estado": "erro", "detalhe": "OBS: {}".format(str(erro)[:140])}
        if recusa is not None:
            return {"estado": "bloqueado", "detalhe": str(recusa[0].get("erro") or "recusado")[:200]}
        r = (resultados or [{}])[0]
        if r.get("estado") == "erro":
            return {"estado": "erro", "detalhe": str(r.get("detalhe") or "o OBS recusou")[:200]}
        if r.get("estado") == "pulado":
            return {"estado": "indisponivel", "detalhe": str(r.get("detalhe") or "OBS desligado")[:200]}
        _pedir_estado_ja()
        return {"estado": "enviado", "detalhe": str(r.get("detalhe") or tipo)[:200]}


_APRES_TRANSMISSAO = {"iniciar_transmissao": "StartStream", "parar_transmissao": "StopStream",
                      "iniciar_gravacao": "StartRecord", "parar_gravacao": "StopRecord"}


def _apres_adaptadores(modo):
    if modo == "simulacao" or SIMULAR or _config.get("_isolado"):
        if _apres["sim"] is None:
            _apres["sim"] = mod_apresentacao.AdaptadoresSimulados(_config.get("grupos_de_luz") or {})
        return _apres["sim"]
    if _apres["real"] is None:
        _apres["real"] = _AdaptadoresReais()
    return _apres["real"]


def _apres_calibracao_validada():
    try:
        modelo = _templo.ativo()
    except Exception:
        return False
    tipos = {t["id"]: t for t in modelo.get("tipos_de_equipamento") or []}
    moveis = [e for e in modelo.get("equipamentos") or []
              if "pan_tilt" in ((tipos.get(e.get("tipo")) or {}).get("capacidades") or [])]
    return bool(moveis) and all(mod_geometria_luz.estado(e.get("calibracao")) == "validado" for e in moveis)


def _apres_x32(canal, aberto, chave, autor):
    import urllib.error
    import urllib.request
    corpo = {"caminho": "ch/{:02d}/mix/on".format(int(canal)), "valor": 1 if aberto else 0,
             "idempotency_key": str(chave)[:80], "motivo": "Modo Apresentação"}
    dono = str(((_config.get("som") or {}).get("dono")) or "").strip()
    try:
        if dono:
            pedido = urllib.request.Request(dono.rstrip("/") + "/api/som/x32/comando", data=json.dumps(corpo).encode(),
                                            method="POST", headers={"Content-Type": "application/json",
                                                                    "X-Ponte-Operador": "1"})
            try:
                with urllib.request.urlopen(pedido, timeout=4) as r:
                    resposta = json.loads(r.read().decode("utf-8"))
            except urllib.error.HTTPError as erro:
                resposta = json.loads(erro.read().decode("utf-8") or "{}")
        else:
            est = _som.get("estudio")
            if est is None:
                return {"estado": "erro", "detalhe": "estúdio de som desligado: a X32 não é comandada daqui"}
            resposta, _codigo = est.acao("x32/comando", corpo, str(autor or "apresentação")[:60])
    except Exception as erro:
        return {"estado": "erro", "detalhe": "X32: {}".format(str(erro)[:100])}
    if resposta.get("ok"):
        return {"estado": "enviado", "detalhe": "canal {} {} (lido de volta)".format(canal, "aberto" if aberto else "mudo")}
    return {"estado": "erro", "detalhe": "canal {}: {}".format(canal, resposta.get("erro") or resposta.get("status"))}


def _apres_sessao(pid):
    with _apres["tranca"]:
        sessao = _apres["sessoes"].get(pid)
        if sessao is None:
            _apres["repo"].indice(pid)          # 404 se nao existe
            sessao = mod_apresentacao.Sessao(_apres["repo"], pid, _apres_adaptadores,
                                             lambda: _config.get("grupos_de_luz") or {},
                                             achar_projecao=_apres_achar_projecao)
            _apres["sessoes"][pid] = sessao
        return sessao


def _apres_achar_projecao(nome):
    """A tela do teatro sem arquivo escolhido: o video ou imagem do Holyrics
    com o mesmo nome (sem acento, maiuscula nem _)."""
    return mod_midia.achar_pelo_nome(_pasta_imagens(), nome)


def _apres_erro(erro):
    corpo = {"erro": str(erro)}
    corpo.update(getattr(erro, "extra", {}) or {})
    return jsonify(corpo), getattr(erro, "codigo", 400)


def _apres_bloqueio_modo(pid, modo, dados):
    """None quando pode abrir/trocar para `modo`; senao o motivo."""
    if modo == "simulacao":
        return None
    if SIMULAR or _config.get("_isolado"):
        return "esta Ponte está em simulação/treino: só o ensaio sem equipamento"
    # Ensaio e ao vivo abrem do PC da projecao ou do aparelho pareado como
    # OPERADOR (o dono opera a peca pelo celular, 19/12/2026).
    if not _pode_ao_vivo():
        return "só o PC da projeção ou um aparelho pareado como operador"
    if _sessao_calibracao().ativa():
        return "a calibração está aberta: um emissor por vez"
    if modo == "ensaio_tecnico":
        bloqueio = _bloqueio_da_calibracao()
        if bloqueio and "luz está desligada" not in bloqueio:
            return bloqueio
        conf = dados.get("confirmacoes") or {}
        if not all(conf.get(k) for k in ("equipe_tecnica", "salao_em_ensaio", "emissor_unico")):
            return "confirme: equipe técnica presente, salão em ensaio e um emissor de luz só"
        return None
    if modo == "ao_vivo":
        # A autorizacao tecnica do config.yaml virou as tres confirmacoes, as
        # mesmas do ensaio (19/12/2026): quem opera confirma na hora.
        if not (_config.get("apresentacao") or {}).get("ao_vivo_autorizado"):
            conf = dados.get("confirmacoes") or {}
            if not all(conf.get(k) for k in ("equipe_tecnica", "salao_em_ensaio", "emissor_unico")):
                return "confirme: equipe técnica presente, salão pronto e um emissor de luz só"
        if not dados.get("aprovar_agora"):
            projeto = _apres["repo"].carregar(pid, dados.get("versao"))
            if projeto.get("status") != "aprovada":
                return "ao vivo só com a versão aprovada pela equipe técnica"
        else:
            projeto = _apres["repo"].carregar(pid)
        bloqueios = [p for p in mod_apresentacao.pendencias(projeto, _config.get("grupos_de_luz") or {},
                                                            _apres_calibracao_validada())
                     if p["nivel"] == "bloqueia_ao_vivo" and p["tipo"] != "aprovacao"]
        if bloqueios and not dados.get("confirmo_pendencias"):
            return "há {} pendências que pedem decisão da equipe técnica antes do ao vivo".format(len(bloqueios))
        return None
    return "modo inválido"


def _apres_aprovar_agora(pid, autor):
    """Ao vivo pelo celular: o rascunho (o que foi editado no lapis) vira
    versao nova se mudou, e a ultima versao fica aprovada. Devolve o numero."""
    repo = _apres["repo"]
    n = repo.indice(pid).get("atual")
    try:
        rascunho = repo.rascunho(pid)
    except mod_apresentacao.ErroApresentacao:
        rascunho = None
    if rascunho and mod_apresentacao.comparar(repo.carregar(pid), rascunho):
        n = repo.salvar_versao(pid, rascunho, autor, "ao vivo: mudanças do rascunho")
    repo.aprovar(pid, n, autor)
    _anotar("Apresentação: versão aprovada para o ao vivo", True, "{} v{}".format(pid, n), "apresentacao")
    return n


_tocador_no_pc = {"em": 0.0}


def _abrir_tocador_no_pc(forcar=False):
    """(ok, texto). O audio da peca toca no PC da projecao: abre o tocador
    AQUI, num navegador que toca som sem toque na tela (como a agenda do
    projetor), e ele liga sozinho (?auto=1). Quem opera fica no celular."""
    if SIMULAR or _config.get("_isolado"):
        return False, "Ponte de treino: o tocador não abre sozinho"
    if not forcar and time.time() - _tocador_no_pc["em"] < 30:
        return True, "o tocador já está abrindo"
    try:
        navegador = mod_agenda_projetor.achar_navegador()
    except mod_agenda_projetor.ErroAgenda as erro:
        return False, str(erro)
    url = "http://127.0.0.1:{}/apresentacao/tocador?auto=1".format(_porta.get("valor") or 8700)
    args = [navegador, "--app=" + url, "--new-window", "--user-data-dir=" + os.path.join(DADOS, "_navegador_tocador"),
            "--no-first-run", "--no-default-browser-check", "--disable-session-crashed-bubble",
            "--autoplay-policy=no-user-gesture-required"]
    try:
        subprocess.Popen(args, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception as erro:
        return False, "não abriu o tocador: " + str(erro)[:100]
    _tocador_no_pc["em"] = time.time()
    _anotar("Teatro: tocador aberto no PC da projeção", True, "", "apresentacao")
    return True, "tocador aberto no PC da projeção"


def _apres_pronto(pid):
    """O quadro "Pronto?" da entrada do teatro: o que vai e o que nao vai
    funcionar no ensaio de verdade, uma linha por area, com o que fazer."""
    projeto = _apres["repo"].carregar(pid)
    linhas = []

    def linha(area, estado, texto, acao=None):
        linhas.append({"area": area, "estado": estado, "texto": texto, "acao": acao})

    treino = bool(SIMULAR or _config.get("_isolado"))
    # luz
    cliente = _contexto.get("luzes")
    if treino:
        linha("luz", "aviso", "esta Ponte é de treino: a luz da igreja não sai daqui")
    elif cliente is None:
        linha("luz", "erro", "luz desligada neste PC (luzes.driver: nenhum)")
    else:
        grupos = _config.get("grupos_de_luz") or {}
        # A primeira cena pode nao ter luz (manter): olha as looks usadas.
        usadas = [(projeto.get("looks") or {}).get(c.get("look")) or {} for c in projeto.get("cues") or [] if c.get("look")]
        do_painel = sorted({str(l["painel"]) for l in usadas if l.get("painel")})
        sumiram = [nome for nome in do_painel if nome not in (_contexto.get("looks") or {})]
        primeira = next((l for l in usadas if not l.get("painel")), None)
        n = len(mod_apres_luz.plano(primeira, grupos, projeto.get("mapeamento"), None,
                                    projeto.get("patch"))["canais"]) if primeira else 0
        som = next((m for m in _maquinas_do_painel() if m["papel"] == "som" and not m["esta"] and m["viva"]), None)
        at = _atualizacao
        visto = _luz_vista.get("em")
        if hasattr(cliente, "retrato") and not (visto and time.time() - visto < 12):
            linha("luz", "erro", "o PC do som não está buscando a luz: ligue a Ponte lá")
        elif som and som.get("versao") and at.get("la") and at.get("aqui") == at.get("la") and som["versao"] != at["la"]:
            linha("luz", "aviso", "PC do som desatualizado: atualize a Ponte lá (a troca de cena pode piscar)")
        elif sumiram:
            linha("luz", "erro", "cenas do painel que não existem mais: " + ", ".join(sumiram[:4]), "tecnica")
        elif do_painel and not primeira:
            linha("luz", "ok", "{} cenas do painel no roteiro".format(len(do_painel)))
        elif not n:
            linha("luz", "erro", "nenhum canal de luz confirmado para as cenas", "tecnica")
        else:
            linha("luz", "ok", "{} canais por cena (barras e cortina)".format(n)
                  + (" + {} cenas do painel".format(len(do_painel)) if do_painel else ""))
    # telao
    usados = {}
    for c in projeto.get("cues") or []:
        if c.get("projecao") and c["projecao"] not in mod_apresentacao.FIXAS_DO_TELAO:
            usados.setdefault(c["projecao"], []).append(c["id"])
    mapa = (projeto.get("mapeamento") or {}).get("projecao") or {}
    achados = {n: _apres_achar_projecao(n) for n in usados if not mapa.get(n)}
    faltam = ["{} (cena {})".format(n, ", ".join(cs[:3])) for n, cs in sorted(usados.items()) if not mapa.get(n) and not achados.get(n)]
    if not usados:
        linha("telao", "ok", "o roteiro não troca o telão")
    elif _contexto.get("holyrics") is None and not treino:
        linha("telao", "erro", "Holyrics desligado neste PC: o telão troca à mão")
    elif faltam:
        linha("telao", "aviso", "troca à mão: " + "; ".join(faltam[:3]), "tecnica")
    else:
        sozinhas = sum(1 for a in achados.values() if a)
        linha("telao", "ok", "{} telas prontas".format(len(usados)) + (" ({} achadas pelo nome no Holyrics)".format(sozinhas) if sozinhas else ""))
    # som
    usados_audio = {(c.get("audio") or {}).get("asset") for c in projeto.get("cues") or []} - {None}
    faltando = [a for a in sorted(usados_audio) if (projeto["assets"].get(a) or {}).get("estado") != "presente"]
    sessao = _apres_sessao(pid)
    online = bool(sessao.estado and sessao.tocador_online())
    if not online:
        linha("som", "aviso", "o tocador do PC da projeção está desligado: ele abre sozinho no ensaio e no ao vivo", "tocador")
    elif faltando:
        linha("som", "aviso", "{} áudio(s) do roteiro faltando: essas cenas seguem sem som".format(len(faltando)), "tecnica")
    else:
        linha("som", "ok", "tocador ligado")
    if faltando and not online:
        linhas[-1]["texto"] += " · {} áudio(s) faltando".format(len(faltando))
    todas = {"equipe_tecnica": True, "salao_em_ensaio": True, "emissor_unico": True}
    return {"linhas": linhas, "treino": treino,
            "ensaio": _apres_bloqueio_modo(pid, "ensaio_tecnico", {"confirmacoes": todas}),
            # o botao Ao vivo pede as confirmacoes, aprova a ultima versao e
            # assume as pendencias: aqui so sobra o que ninguem resolve na hora
            "ao_vivo": _apres_bloqueio_modo(pid, "ao_vivo", {"confirmacoes": todas, "aprovar_agora": True,
                                                            "confirmo_pendencias": True})}


@app.get("/api/apresentacao/<pid>/pronto")
def api_apresentacao_pronto(pid):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        return jsonify(_apres_pronto(pid))
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)


def _apres_operador(dados):
    return str(dados.get("operador_id") or request.headers.get("X-Ponte-Aparelho") or "")[:64]


@app.get("/apresentacao")
def pagina_apresentacao():
    return send_from_directory(RAIZ, "apresentacao.html")


@app.get("/apresentacao/tocador")
def pagina_apresentacao_tocador():
    return send_from_directory(RAIZ, "apresentacao-tocador.html")


@app.get("/apresentacao/tecnica")
def pagina_apresentacao_tecnica():
    return send_from_directory(RAIZ, "apresentacao-tecnica.html")


@app.get("/apresentacao/montar")
def pagina_apresentacao_montar():
    resposta = send_from_directory(RAIZ, "apresentacao-montar.html")
    resposta.headers["Cache-Control"] = "no-cache"
    return resposta


@app.get("/apresentacao-<parte>.<ext>")
@app.get("/apresentacao.<ext>")
def apresentacao_estatico(ext, parte=None):
    if ext not in ("css", "js") or (parte is not None and parte not in ("tocador", "tecnica", "editar", "montar")):
        return jsonify({"erro": "não encontrado"}), 404
    nome = "apresentacao{}.{}".format("-" + parte if parte else "", ext)
    resposta = send_from_directory(RAIZ, nome)
    resposta.headers["Cache-Control"] = "no-cache"
    return resposta


@app.get("/api/apresentacao")
def api_apresentacao_lista():
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    lista = _apres["repo"].listar()
    for item in lista:
        try:
            item["sessao_aberta"] = bool(_apres_sessao(item["id"]).estado)
        except mod_apresentacao.ErroApresentacao:
            item["sessao_aberta"] = False
    return jsonify({"apresentacoes": lista, "local": bool(getattr(g, "local", False)),
                    "simulacao": bool(SIMULAR or _config.get("_isolado")), "autor": _autor(),
                    "ao_vivo_autorizado": bool((_config.get("apresentacao") or {}).get("ao_vivo_autorizado"))})


@app.post("/api/apresentacao/importar")
def api_apresentacao_importar():
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    arquivo = request.files.get("pacote")
    if arquivo is None:
        return jsonify({"erro": "envie o ZIP no campo pacote"}), 400
    pasta = os.path.join(DADOS, "_apresentacoes")
    os.makedirs(pasta, exist_ok=True)
    temporario = os.path.join(pasta, "_upload-{}.zip".format(os.getpid()))
    try:
        arquivo.save(temporario)
        pid, versao = _apres["repo"].importar(temporario, autor=_autor())
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    finally:
        try:
            os.remove(temporario)
        except OSError:
            pass
    projeto = _apres["repo"].carregar(pid)
    _anotar("Apresentação importada", True, "{} — versão {}".format(projeto.get("nome"), versao), "apresentacao")
    return jsonify({"id": pid, "versao": versao, "contagem": mod_apresentacao.contagem(projeto),
                    "erros": mod_apresentacao.validar(projeto)})


# -- construtor de apresentacao (criar do zero, cenas novas, audio) -------------
#
# As edicoes do construtor vao no RASCUNHO, como as do modo Editar. Com a sessao
# aberta valem as mesmas regras do modo Editar (so o operador, nunca ao vivo) e
# a sessao passa a seguir o rascunho; sem sessao, qualquer aparelho que possa
# comandar monta (o ao vivo so roda a versao aprovada, nunca o rascunho).

_APRES_AUDIOS = tuple(e for e in mod_apresentacao.EXTENSOES if e in (".mp3", ".wav", ".m4a", ".ogg"))
_apres_feitos = collections.OrderedDict()
_apres_feitos_tranca = threading.Lock()


def _apres_ja_feito(pid, acao, req_id):
    """Pedido repetido por falha de rede (mesmo `req_id`): devolve a resposta
    de antes em vez de fazer de novo. None quando e novo ou sem `req_id`."""
    if not req_id:
        return None
    with _apres_feitos_tranca:
        return _apres_feitos.get((pid, acao, str(req_id)[:64]))


def _apres_lembrar(pid, acao, req_id, corpo):
    if req_id:
        with _apres_feitos_tranca:
            _apres_feitos[(pid, acao, str(req_id)[:64])] = corpo
            while len(_apres_feitos) > 200:
                _apres_feitos.popitem(last=False)
    return corpo


def _apres_luzes_templo():
    """[{id, nome}] das luzes do templo (frente A); vazio se o modulo nao existe."""
    luzes = _contexto.get("luzes_templo")
    if luzes is None:
        return []
    try:
        if hasattr(luzes, "listar"):
            return [{"id": str(l["id"]), "nome": str(l.get("nome") or l["id"])} for l in luzes.listar()]
        return [{"id": str(i), "nome": str(i)} for i in luzes.ids()]
    except Exception:
        return []


def _apres_acoes_som():
    """Acoes de mesa do estudio de som (neste PC ou no PC do som): [{id, nome,
    liberada}]. `liberada` = pode ir numa cena (som.operador_acoes). Vazio se o
    estudio esta desligado ou fora do ar."""
    try:
        corpo, codigo = _som_pedir("GET", "acoes", autor=_autor(), timeout=3.0)
    except Exception:
        return []
    if codigo != 200 or not isinstance(corpo, dict) or corpo.get("ok") is False:
        return []
    liberadas = set(_som_acoes_do_operador())
    return [{"id": str(a["id"]), "nome": str(a.get("nome") or a["id"]), "liberada": str(a["id"]) in liberadas}
            for a in corpo.get("acoes") or [] if isinstance(a, dict) and a.get("id")]


def _apres_contexto(projeto):
    motor = _contexto.get("movimento")
    modos = [{"id": m["id"], "nome": m["nome"]} for m in (motor.catalogo() if motor else [])
             if not m.get("perigoso") and "teatro" in m.get("usos", ["teatro"])]
    projecoes = sorted({c.get("projecao") for c in projeto.get("cues") or [] if c.get("projecao") not in (None, "", *mod_apresentacao.FIXAS_DO_TELAO)}
                       | set(((projeto.get("mapeamento") or {}).get("projecao") or {}).keys()))
    return {"looks": projeto.get("looks") or {}, "movimentos": projeto.get("movimentos") or {},
            "assets": projeto.get("assets") or {}, "projecoes": projecoes,
            "modos_ponte": modos, "cenas_luz": sorted((_contexto.get("looks") or {}).keys()),
            "acoes_som": _apres_acoes_som(), "luzes_templo": _apres_luzes_templo(),
            "mics": [int(m["id"]) for m in projeto.get("mics") or []]}


def _apres_opcoes(projeto):
    contexto = _apres_contexto(projeto)
    corpo = mod_apresentacao.opcoes(projeto, contexto)
    # a marca `liberada` vem do app (som.operador_acoes), nao do projeto
    liberada = {a["id"]: a["liberada"] for a in contexto["acoes_som"]}
    corpo["acoes_som"] = [dict(a, liberada=liberada.get(a.get("id"), False)) for a in corpo.get("acoes_som") or []]
    corpo["modos_ponte"] = contexto["modos_ponte"]       # movimentos novos: escolher um modo da Ponte
    return corpo


def _apres_validar_campos_novos(campos):
    """templo e mesa so com ids que existem neste PC (quando da para saber)."""
    campos = campos or {}
    templo = campos.get("templo")
    if isinstance(templo, dict):
        conhecidas = {l["id"] for l in _apres_luzes_templo()}
        if conhecidas and any(str(k) not in conhecidas for k in templo):
            raise mod_apresentacao.ErroApresentacao("luz do templo desconhecida: {}".format(
                ", ".join(sorted(str(k) for k in templo if str(k) not in conhecidas))))
    mesa = campos.get("mesa")
    if isinstance(mesa, list):
        conhecidas = {a["id"] for a in _apres_acoes_som()}
        if conhecidas and any(str(i) not in conhecidas for i in mesa):
            raise mod_apresentacao.ErroApresentacao("ação de mesa desconhecida: {}".format(
                ", ".join(sorted(str(i) for i in mesa if str(i) not in conhecidas))))


def _apres_editar_rascunho(pid, dados, autor, rotulo, fn):
    """`fn(rascunho) -> (projeto novo, cena em foco, extras)`. Grava no rascunho
    e, com a sessao aberta, faz a sessao seguir o rascunho (vale do proximo GO)."""
    repo = _apres["repo"]
    sessao = _apres_sessao(pid)
    op = _apres_operador(dados)
    aberta = bool(sessao.estado and sessao.estado.get("aberta"))
    if aberta:
        sessao.exigir_edicao(op)
    projeto, foco, extras = fn(repo.rascunho(pid))
    # 19/12/2026: a sessao aceita ANTES de gravar. Gravando antes, uma recusa
    # deixava o rascunho sem a cena e a lista com ela: nao se apagava mais.
    estado_sessao = sessao.usar_projeto(projeto, op, autor, {"op": rotulo, "cue": foco, "foco": foco}) if aberta else None
    repo.salvar_rascunho(pid, projeto)
    corpo = {"foco": foco, "rascunho": projeto,
             "pendencias": mod_apresentacao.pendencias(projeto, _config.get("grupos_de_luz") or {},
                                                       _apres_calibracao_validada())}
    corpo.update(extras or {})
    if aberta:
        corpo["estado_sessao"] = estado_sessao
    else:
        sessao.registrar("edicao", rotulo, origem=autor, cue=foco, detalhe={"op": rotulo, "foco": foco})
    return corpo


def _apres_audio_enviar(pid, dados, autor):
    """Envio de um audio (multipart, campo `arquivo`) para o projeto: grava em
    arquivos/audio/, confere o sha256 e registra o asset no rascunho."""
    arquivo = request.files.get("arquivo") or request.files.get("audio")
    if arquivo is None:
        raise mod_apresentacao.ErroApresentacao("envie o áudio no campo arquivo")
    original = os.path.basename(str(arquivo.filename or "").replace("\\", "/"))
    base_nome, ext = os.path.splitext(original)
    ext = ext.lower()
    if ext not in _APRES_AUDIOS:
        raise mod_apresentacao.ErroApresentacao("formato não aceito: use {}".format(", ".join(_APRES_AUDIOS)))
    repo = _apres["repo"]
    pasta = os.path.join(repo.pasta(pid), "arquivos", "audio")
    os.makedirs(pasta, exist_ok=True)
    tmp = os.path.join(pasta, ".envio-{}.tmp".format(os.urandom(6).hex()))
    h, total = hashlib.sha256(), 0
    try:
        with open(tmp, "wb") as saida:
            for bloco in iter(lambda: arquivo.stream.read(1 << 20), b""):
                total += len(bloco)
                if total > mod_apresentacao.TAMANHO_MAXIMO_PACOTE:
                    raise mod_apresentacao.ErroApresentacao("arquivo grande demais")
                h.update(bloco)
                saida.write(bloco)
        if total == 0:
            raise mod_apresentacao.ErroApresentacao("o arquivo está vazio")
        duracao = None
        if ext == ".wav":
            try:
                import wave
                with wave.open(tmp, "rb") as w:
                    duracao = round(w.getnframes() / float(w.getframerate()), 2)
            except Exception:
                duracao = None
        if duracao is None and dados.get("duracao_s") not in (None, ""):
            try:
                duracao = max(0.0, min(6 * 3600.0, round(float(dados["duracao_s"]), 2)))
            except (TypeError, ValueError):
                duracao = None
        rotulo = str(dados.get("rotulo") or "").strip()[:80] or base_nome.strip()[:80] or "Áudio"
        sha = h.hexdigest()
        resultado = {}

        def aplicar(projeto):
            assets = projeto.get("assets") or {}
            ident = str(dados.get("asset_id") or "").strip()
            if ident and ident not in assets:
                raise mod_apresentacao.ErroApresentacao("o áudio {} não existe neste projeto".format(ident), 404)
            if not ident:
                raiz = mod_apresentacao.slug(rotulo) or "audio"
                ident, n = raiz, 2
                while ident in assets:
                    ident, n = "{}-{}".format(raiz, n), n + 1
            relativo = "audio/{}{}".format(re.sub(r"[^A-Za-z0-9_-]", "_", ident), ext)
            novo = mod_apresentacao.definir_asset(projeto, ident, rotulo, relativo, sha, duracao)
            os.replace(tmp, os.path.join(repo.pasta(pid), "arquivos", relativo))
            resultado.update({"asset": novo["assets"][ident], "bytes": total})
            return novo, None, {"asset": novo["assets"][ident]}

        corpo = _apres_editar_rascunho(pid, dados, autor, "audio-enviar", aplicar)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    _apres_sessao(pid).registrar("audio", "enviado", origem=autor, resultado="ok", depois={
        "asset": resultado["asset"]["id"], "arquivo": original, "sha256": sha, "bytes": total})
    _anotar("Apresentação: áudio enviado", True, "{} — {}".format(pid, original), "apresentacao")
    return corpo


@app.post("/api/apresentacao/criar")
def api_apresentacao_criar():
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    dados = request.get_json(silent=True) or {}
    nome = str(dados.get("nome") or "").strip()[:80]
    if not nome:
        return jsonify({"erro": "dê um nome à apresentação"}), 400
    antes = _apres_ja_feito("", "criar", dados.get("req_id"))
    if antes is not None:
        return jsonify(antes)
    try:
        pid, versao = _apres["repo"].criar(nome, str(dados.get("local") or "").strip()[:80], _autor())
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    _anotar("Apresentação criada", True, "{} — versão {}".format(nome, versao), "apresentacao")
    return jsonify(_apres_lembrar("", "criar", dados.get("req_id"), {"id": pid, "versao": versao}))


@app.get("/api/apresentacao/<pid>/opcoes")
def api_apresentacao_opcoes(pid):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        return jsonify(_apres_opcoes(_apres["repo"].rascunho(pid)))
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)


@app.get("/api/apresentacao/<pid>")
def api_apresentacao_projeto(pid):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        repo = _apres["repo"]
        sessao = _apres_sessao(pid)
        projeto = sessao.projeto if sessao.estado else repo.carregar(pid, request.args.get("versao"))
        indice = repo.indice(pid)
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    grupos = _config.get("grupos_de_luz") or {}
    previas = {lid: mod_apres_luz.plano(l, grupos, projeto.get("mapeamento"), None, projeto.get("patch"))["itens"]
               for lid, l in (projeto.get("looks") or {}).items()}
    return jsonify({"projeto": projeto, "contagem": mod_apresentacao.contagem(projeto),
                    "erros": mod_apresentacao.validar(projeto),
                    "pendencias": mod_apresentacao.pendencias(projeto, grupos, _apres_calibracao_validada()),
                    "previas": previas, "indice": indice, "local": bool(getattr(g, "local", False)),
                    "modos_luz": (_contexto["movimento"].catalogo() if _contexto.get("movimento") else []),
                    "cenas_luz": sorted((_contexto.get("looks") or {}).keys())})


@app.get("/api/apresentacao/<pid>/estado")
def api_apresentacao_estado(pid):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        sessao = _apres_sessao(pid)
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    operador = str(request.args.get("operador") or "")[:64]
    if operador:
        sessao.sinal_do_operador(operador)
    corpo = sessao.retrato()
    corpo["sou_operador"] = sessao.eh_operador(operador)
    corpo["pode_comandar"] = getattr(g, "local", False) or _acesso.pode_comandar(
        _acesso.quem(request.cookies.get(mod_acesso.COOKIE)))
    return jsonify(corpo)


@app.get("/api/apresentacao/<pid>/arquivo/<asset>")
def api_apresentacao_arquivo(pid, asset):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        # A sessao aberta (que segue o rascunho) ou o rascunho: um audio recem
        # enviado ainda nao esta em nenhuma versao salva e o tocador precisa dele.
        sessao = _apres["sessoes"].get(pid)
        projeto = sessao.projeto if sessao is not None and sessao.estado and sessao.projeto else _apres["repo"].rascunho(pid)
        a = (projeto.get("assets") or {}).get(asset)
        if a is None:
            a = (_apres["repo"].carregar(pid).get("assets") or {}).get(asset)
        caminho = _apres["repo"].caminho_asset(pid, a)
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    if caminho is None:
        return jsonify({"erro": "mídia indisponível"}), 404
    return send_from_directory(os.path.dirname(caminho), os.path.basename(caminho), conditional=True)


@app.get("/api/apresentacao/<pid>/roteiro.pdf")
def api_apresentacao_pdf(pid):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        pasta = os.path.join(_apres["repo"].pasta(pid), "arquivos", "originais")
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    pdfs = sorted(n for n in (os.listdir(pasta) if os.path.isdir(pasta) else []) if n.lower().endswith(".pdf"))
    if not pdfs:
        return jsonify({"erro": "o pacote não trouxe o PDF"}), 404
    return send_from_directory(pasta, pdfs[0])


@app.post("/api/apresentacao/<pid>/<acao>")
def api_apresentacao_acao(pid, acao):
    """Comandos do painel GO. Escrita: aparelho que pode comandar + marca do
    painel. O operador ativo e o aparelho que assumiu (`operador_id`)."""
    dados = request.get_json(silent=True) or {}
    if not dados and request.form:                  # audio-enviar vai em multipart
        dados = request.form.to_dict()
    if acao in ("versao", "aprovar", "rascunho"):
        barrado = _barrar_nao_local()
    else:
        barrado = _barrar_operador(True)
    if barrado:
        return barrado
    autor = _autor()
    op = _apres_operador(dados)
    try:
        sessao = _apres_sessao(pid)
        if acao == "abrir":
            modo = str(dados.get("modo") or "simulacao")
            for outro, s in list(_apres["sessoes"].items()):
                if outro != pid and s.estado:
                    raise mod_apresentacao.ErroApresentacao("outra apresentação está com a sessão aberta", 409)
            motivo = _apres_bloqueio_modo(pid, modo, dados)
            if motivo:
                return jsonify({"erro": motivo, "bloqueado": True}), 403
            if modo == "ao_vivo" and dados.get("aprovar_agora"):
                dados["versao"] = _apres_aprovar_agora(pid, autor)
            corpo = sessao.abrir(dados.get("versao"), modo, autor)
            if op:
                corpo = sessao.assumir(op, autor)
                # simulacao e ensaio retomam o que estava sendo editado
                if modo != "ao_vivo" and not dados.get("versao") and \
                        os.path.exists(os.path.join(_apres["repo"].pasta(pid), "rascunho.json")):
                    corpo = sessao.usar_projeto(_apres["repo"].rascunho(pid), op, autor, {"op": "abrir_com_rascunho"})
            _anotar("Apresentação aberta", True, "{} — {}".format(mod_apresentacao.NOMES_MODOS[modo], pid), "apresentacao")
            if modo != "simulacao" and not sessao.tocador_online():
                # O audio da peca toca no PC da projecao: abre o tocador la.
                ok_toc, texto_toc = _abrir_tocador_no_pc()
                corpo = dict(corpo, tocador={"ok": ok_toc, "texto": texto_toc})
            return jsonify(corpo)
        if acao == "modo":
            modo = str(dados.get("modo") or "")
            motivo = _apres_bloqueio_modo(pid, modo, dict(dados, versao=(sessao.estado or {}).get("versao")))
            if motivo:
                return jsonify({"erro": motivo, "bloqueado": True}), 403
            corpo = sessao.trocar_modo(modo, autor)
            if modo != "simulacao" and not sessao.tocador_online():
                _abrir_tocador_no_pc()
            return jsonify(corpo)
        if acao == "parar-video":
            # 19/12/2026: o video de uma cena nao parava. Para o player do
            # Holyrics e limpa o telao, a qualquer momento do GO.
            if not _pode_ao_vivo():
                raise mod_apresentacao.ErroApresentacao("só o operador para o vídeo", 403)
            modo = (sessao.estado or {}).get("modo") or "simulacao"
            ad = _apres_adaptadores(modo)
            if not isinstance(ad, _AdaptadoresReais):
                return jsonify({"ok": True, "texto": "No Treino nenhum vídeo toca no telão"})
            r = ad.projecao(mod_apresentacao.TIRAR, {"tirar": True}, {})
            _anotar("Teatro: vídeo parado pelo operador", r.get("estado") == "enviado", r.get("detalhe") or "", autor)
            return jsonify({"ok": r.get("estado") == "enviado", "texto": r.get("detalhe")}), (200 if r.get("estado") == "enviado" else 409)
        if acao == "abrir-tocador":
            if not _pode_ao_vivo():
                raise mod_apresentacao.ErroApresentacao("só o operador abre o tocador", 403)
            ok_toc, texto_toc = _abrir_tocador_no_pc(forcar=True)
            return jsonify({"ok": ok_toc, "texto": texto_toc}), (200 if ok_toc else 409)
        if acao == "encerrar":
            if sessao.estado and sessao.estado.get("modo") != "simulacao" and not getattr(g, "local", False) \
                    and not sessao.eh_operador(op):
                raise mod_apresentacao.ErroApresentacao("só o operador ou o PC da projeção encerra", 403)
            sessao.encerrar(autor)
            return jsonify({"aberta": False})
        if acao == "assumir":
            return jsonify(sessao.assumir(op, autor, bool(dados.get("forcar"))))
        if acao == "selecionar":
            return jsonify(sessao.selecionar(dados.get("cue"), op, autor))
        if acao == "go":
            resultado = sessao.go(dados.get("go_id"), dados.get("alvo"), op, autor, dados.get("decisoes") or {})
            return jsonify(dict(resultado, estado_sessao=sessao.retrato()))
        if acao == "audio":
            campos = {k: dados.get(k) for k in ("pos", "delta", "trim_db")}
            return jsonify(sessao.audio(str(dados.get("acao") or ""), op, autor, **campos))
        if acao == "ajuste":
            corpo = sessao.ajuste(dados, op, autor)
            if dados.get("reaplicar") and sessao.estado.get("atual") is not None:
                corpo = sessao.reaplicar_luz(op, autor, "ajuste")
            return jsonify(corpo)
        if acao == "recompor":
            return jsonify(sessao.reaplicar_luz(op, autor, "recompor"))
        if acao == "parar-movimento":
            return jsonify(sessao.parar_movimento(op, autor))
        if acao == "seguro":
            corpo = sessao.ambiente_seguro(op, autor)
            _anotar("Apresentação: ambiente seguro", True, str((corpo.get("resultado") or {}).get("luz", {}).get("detalhe")),
                    "apresentacao")
            return jsonify(corpo)
        if acao == "marcar":
            return jsonify(sessao.marcar(dados.get("cue"), op, autor))
        if acao == "capturar":
            return jsonify(sessao.capturar(op, autor))
        if acao == "tocador":
            return jsonify(sessao.relato_do_tocador(str(dados.get("id") or "")[:64], dados))
        if acao == "editar":
            # Modo Editar da tela do GO e construtor: grava no rascunho. Com a
            # sessao aberta so o operador edita (nunca ao vivo) e a sessao passa
            # a seguir o rascunho (vale do proximo GO); sem sessao, monta direto.
            if dados.get("op") == "campos":
                _apres_validar_campos_novos(dados.get("campos"))
            if dados.get("op") == "cena_painel" and str(dados.get("painel") or "") not in (_contexto.get("looks") or {}):
                raise mod_apresentacao.ErroApresentacao("essa cena não existe no painel")

            def aplicar(projeto):
                novo, foco = mod_apresentacao.aplicar_edicao(projeto, str(dados.get("op") or ""), dados)
                return novo, foco, None
            return jsonify(_apres_editar_rascunho(pid, dados, autor, dados.get("op"), aplicar))
        if acao == "cena-nova":
            repetido = _apres_ja_feito(pid, acao, dados.get("req_id"))
            if repetido is not None:
                return jsonify(dict(repetido, repetido=True))

            def aplicar(projeto):
                antes = {c["id"] for c in projeto["cues"]}
                apos = str(dados.get("cue") or dados.get("apos") or "") or None
                novo = mod_apresentacao.nova_cena(projeto, apos_id=apos, nome=str(dados.get("nome") or "").strip() or None)
                if isinstance(novo, tuple):
                    novo = novo[0]
                criadas = [c["id"] for c in novo["cues"] if c["id"] not in antes]
                return novo, (criadas[0] if criadas else None), None
            corpo = _apres_editar_rascunho(pid, dados, autor, "cena-nova", aplicar)
            _anotar("Apresentação: cena nova", True, "{} — {}".format(pid, corpo.get("foco")), "apresentacao")
            _apres_lembrar(pid, acao, dados.get("req_id"), {"foco": corpo["foco"], "id": corpo["foco"]})
            return jsonify(dict(corpo, id=corpo["foco"]))
        if acao == "look-salvar":
            repetido = _apres_ja_feito(pid, acao, dados.get("req_id"))
            if repetido is not None:
                return jsonify(dict(repetido, repetido=True))

            def aplicar(projeto):
                luz = dados.get("luz")
                if not isinstance(luz, dict):
                    raise mod_apresentacao.ErroApresentacao("envie a luz no campo luz")
                novo, lid = mod_apresentacao.salvar_look(projeto, str(dados.get("id") or "").strip(),
                                                         str(dados.get("nome") or ""), luz)
                cue = str(dados.get("cue") or "").strip()
                if cue:                      # usar esta luz nessa cena
                    novo = mod_apresentacao.editar_cue(novo, cue, {"look": lid})
                return novo, cue or None, {"look": lid}
            corpo = _apres_editar_rascunho(pid, dados, autor, "look-salvar", aplicar)
            _anotar("Apresentação: luz salva", True, "{} — {}".format(pid, corpo.get("look") or corpo.get("foco")), "apresentacao")
            _apres_lembrar(pid, acao, dados.get("req_id"), {"foco": corpo["foco"], "look": corpo.get("look")})
            return jsonify(corpo)
        if acao == "audio-enviar":
            repetido = _apres_ja_feito(pid, acao, dados.get("req_id"))
            if repetido is not None:
                return jsonify(dict(repetido, repetido=True))
            corpo = _apres_audio_enviar(pid, dados, autor)
            _apres_lembrar(pid, acao, dados.get("req_id"), {"asset": corpo.get("asset")})
            return jsonify(corpo)
        if acao == "movimento-escolher":
            cue = str(dados.get("cue") or "")
            movimento = str(dados.get("movimento") or "") or None

            modo = str(dados.get("modo_ponte") or "").strip() or None

            def aplicar(projeto):
                if modo:
                    # Movimento novo a partir de um modo do motor da Ponte. Nasce
                    # SEM aprovacao: so anda depois que a equipe tecnica aprova
                    # (tela tecnica), com calibracao validada e fora do Treino.
                    catalogo = {m["id"]: m for m in (_contexto["movimento"].catalogo() if _contexto.get("movimento") else [])}
                    if modo not in catalogo:
                        raise mod_apresentacao.ErroApresentacao("modo de movimento {} não existe na Ponte".format(modo))
                    if catalogo[modo].get("perigoso"):
                        raise mod_apresentacao.ErroApresentacao("o teatro não usa estrobo nem modo marcado como perigoso")
                    projeto = copy.deepcopy(projeto)
                    ident = "P_" + re.sub(r"[^A-Za-z0-9]", "_", modo)
                    # Cena de movimento: os pontos foram escolhidos e testados no
                    # palco pela equipe (/movimentos); nao depende do modelo do templo.
                    projeto.setdefault("movimentos", {}).setdefault(ident, {
                        "id": ident, "nome": catalogo[modo]["nome"], "modo_ponte": modo, "aprovado": False,
                        "requires_calibration": not catalogo[modo].get("trajeto"), "fallback": "fachos estáticos"})
                    return mod_apresentacao.editar_cue(projeto, cue, {"movimento": ident}), cue, {"movimento": ident}
                if movimento and movimento not in (projeto.get("movimentos") or {}):
                    raise mod_apresentacao.ErroApresentacao("movimento {} não existe neste projeto".format(movimento), 404)
                return mod_apresentacao.editar_cue(projeto, cue, {"movimento": movimento}), cue, None
            return jsonify(_apres_editar_rascunho(pid, dados, autor, "movimento-escolher", aplicar))
        if acao == "previa-luz":
            return jsonify(sessao.previa_luz(str(dados.get("cue") or ""), dados.get("luz") or {}, op, autor))
        if acao == "concluir":
            repo = _apres["repo"]
            sessao.exigir_edicao(op)
            rascunho = repo.rascunho(pid)
            base = repo.carregar(pid)
            dif = mod_apresentacao.comparar(base, rascunho)
            if not dif:
                return jsonify({"versao": None, "mudancas": 0})
            cenas = sorted({d["cue"] for d in dif if d.get("cue")})
            mapas = sorted({d["mapeamento"] for d in dif if d.get("mapeamento")})
            nota = "modo Editar: " + (("cenas " + ", ".join(cenas[:12])) if cenas else
                                      ("mapeamento: " + ", ".join(mapas)) if mapas and len(mapas) == len(dif) else "ordem e luz")
            n = repo.salvar_versao(pid, rascunho, autor, nota)
            sessao.usar_projeto(repo.carregar(pid, n), op, autor, {"op": "concluir", "versao": n})
            with sessao._tranca:
                sessao.estado["versao"] = n
                sessao.projeto["versao"] = n
                sessao.estado["segue_rascunho"] = False
                sessao._salvar()
            return jsonify({"versao": n, "mudancas": len(dif), "nota": nota})
        if acao == "rascunho":
            return jsonify(_apres_editar(pid, dados, autor))
        if acao == "versao":
            repo = _apres["repo"]
            n = repo.salvar_versao(pid, repo.rascunho(pid), autor, str(dados.get("nota") or ""))
            return jsonify({"versao": n})
        if acao == "aprovar":
            _apres["repo"].aprovar(pid, dados.get("versao"), autor)
            _anotar("Apresentação: versão aprovada", True, "{} v{}".format(pid, dados.get("versao")), "apresentacao")
            return jsonify(_apres["repo"].indice(pid))
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    except (TypeError, ValueError) as erro:
        return jsonify({"erro": "dado inválido: {}".format(erro)}), 400
    return jsonify({"erro": "ação desconhecida"}), 404


def _apres_editar(pid, dados, autor):
    """Edicao simples no RASCUNHO (nunca na versao aprovada)."""
    repo = _apres["repo"]
    projeto = repo.rascunho(pid)
    op = str(dados.get("op") or "")
    if op == "descartar":
        repo.descartar_rascunho(pid)
        return {"rascunho": repo.rascunho(pid)}
    if op == "editar":
        _apres_validar_campos_novos(dados.get("campos"))
        projeto = mod_apresentacao.editar_cue(projeto, str(dados.get("cue")), dados.get("campos") or {})
    elif op == "mover":
        projeto = mod_apresentacao.mover_cue(projeto, str(dados.get("cue")), dados.get("direcao"))
    elif op == "duplicar":
        projeto = mod_apresentacao.duplicar_cue(projeto, str(dados.get("cue")))
    elif op == "mapeamento":
        mapa = projeto.setdefault("mapeamento", {})
        campos = dados.get("campos") or {}
        for zona, v in (campos.get("zonas") or {}).items():
            if zona in mod_apres_luz.ZONAS and isinstance(v, dict):
                mapa["zonas"][zona] = {"canais": [int(c) for c in v.get("canais") or [] if 1 <= int(c) <= 512],
                                       "confirmado": bool(v.get("confirmado"))}
        for mic, v in (campos.get("mics") or {}).items():
            if mic in mapa.get("mics", {}) and isinstance(v, dict):
                canal = v.get("canal")
                canal = int(canal) if canal not in (None, "") else None
                if canal is not None and not 1 <= canal <= 32:
                    raise mod_apresentacao.ErroApresentacao("canal da X32 entre 1 e 32")
                mapa["mics"][mic] = {"canal": canal, "confirmado": bool(v.get("confirmado")) and canal is not None}
        for nome, v in (campos.get("projecao") or {}).items():
            if nome in mapa.get("projecao", {}):
                mapa["projecao"][nome] = mod_apresentacao.projecao_mapeada(v)
        if "cena_segura" in campos:
            nome = campos["cena_segura"] or None
            if nome and nome not in (_contexto.get("looks") or {}):
                raise mod_apresentacao.ErroApresentacao("a cena {} não existe neste PC".format(nome))
            mapa["cena_segura"] = nome
        if "servico_independente" in campos:
            mapa["servico_independente"] = bool(campos["servico_independente"])
    elif op == "movimento":
        mov = projeto["movimentos"].get(str(dados.get("id")))
        if mov is None:
            raise mod_apresentacao.ErroApresentacao("movimento não existe", 404)
        modo = dados.get("modo_ponte") or None
        catalogo = {m["id"]: m for m in (_contexto["movimento"].catalogo() if _contexto.get("movimento") else [])}
        if modo and modo not in catalogo:
            raise mod_apresentacao.ErroApresentacao("modo de movimento {} não existe na Ponte".format(modo))
        if modo and catalogo[modo].get("perigoso"):
            raise mod_apresentacao.ErroApresentacao("o teatro não usa estrobo nem modo marcado como perigoso")
        mov["modo_ponte"] = modo
        mov["aprovado"] = bool(dados.get("aprovado")) and bool(modo)
    elif op == "divergencia":
        lista = projeto.setdefault("divergencias", [])
        if dados.get("indice") is not None:
            lista[int(dados["indice"])]["resolvida"] = bool(dados.get("resolvida"))
            lista[int(dados["indice"])]["decisao"] = str(dados.get("decisao") or "")[:300]
        elif dados.get("texto"):
            lista.append({"texto": str(dados["texto"])[:400], "cues": [str(c) for c in dados.get("cues") or []],
                          "resolvida": False, "autor": autor, "em": mod_apresentacao.agora_iso()})
    elif op == "audio":
        projeto.setdefault("audio", {})["nivel_ensaio_db"] = max(-40.0, min(0.0, float(dados.get("nivel_ensaio_db"))))
    else:
        raise mod_apresentacao.ErroApresentacao("edição desconhecida")
    repo.salvar_rascunho(pid, projeto)
    return {"rascunho": projeto, "pendencias": mod_apresentacao.pendencias(projeto, _config.get("grupos_de_luz") or {},
                                                                         _apres_calibracao_validada())}


@app.get("/api/apresentacao/<pid>/tocador")
def api_apresentacao_tocador(pid):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        sessao = _apres_sessao(pid)
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    return jsonify(sessao.comando_do_tocador(str(request.args.get("id") or "")[:64], _autor()))


@app.get("/api/apresentacao/<pid>/rascunho")
def api_apresentacao_rascunho(pid):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        repo = _apres["repo"]
        rascunho = repo.rascunho(pid)
        atual = repo.carregar(pid)
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    return jsonify({"rascunho": rascunho, "diferencas": mod_apresentacao.comparar(atual, rascunho),
                    "indice": repo.indice(pid),
                    "pendencias": mod_apresentacao.pendencias(rascunho, _config.get("grupos_de_luz") or {},
                                                              _apres_calibracao_validada())})


@app.get("/api/apresentacao/<pid>/comparar")
def api_apresentacao_comparar(pid):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        a = _apres["repo"].carregar(pid, request.args.get("a"))
        b = _apres["repo"].carregar(pid, request.args.get("b"))
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    return jsonify({"diferencas": mod_apresentacao.comparar(a, b)})


@app.get("/api/apresentacao/<pid>/log")
def api_apresentacao_log(pid):
    barrado = _barrar_operador(False)
    if barrado:
        return barrado
    try:
        sessao = _apres_sessao(pid)
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    formato = request.args.get("formato")
    if formato == "csv":
        resposta = Response(mod_apresentacao.log_csv(sessao.log()), mimetype="text/csv; charset=utf-8")
        resposta.headers["Content-Disposition"] = "attachment; filename={}-log.csv".format(pid)
        return resposta
    if formato == "jsonl":
        texto = "".join(json.dumps(l, ensure_ascii=False) + "\n" for l in sessao.log())
        resposta = Response(texto, mimetype="application/x-ndjson; charset=utf-8")
        resposta.headers["Content-Disposition"] = "attachment; filename={}-log.jsonl".format(pid)
        return resposta
    return jsonify({"log": sessao.log(int(request.args.get("limite") or 60))})


@app.get("/api/apresentacao/<pid>/exportar")
def api_apresentacao_exportar(pid):
    barrado = _barrar_nao_local()
    if barrado:
        return barrado
    try:
        dados = _apres["repo"].exportar(pid)
    except mod_apresentacao.ErroApresentacao as erro:
        return _apres_erro(erro)
    resposta = Response(dados, mimetype="application/zip")
    resposta.headers["Content-Disposition"] = "attachment; filename={}.zip".format(pid)
    return resposta



def main():
    global _config, _contexto, _cues_por_id, _ordens_por_id, _chegada, _plano

    _config = carregar_config()
    # Erros ao GlitchTip: SENTRY_DSN do Windows ou `erros: dsn:` do config.yaml.
    # Sem nenhum dos dois, nada e enviado.
    try:
        versao_para_erros = mod_versao.calcular(RAIZ)
    except Exception:
        # 20/12/2026: a versao so etiqueta os erros; nunca impede a Ponte de subir.
        versao_para_erros = "desconhecida"
    if mod_erros.ligar(mod_erros.qual_dsn(os.environ, _config),
                       "simulacao" if SIMULAR else "pc",
                       versao_para_erros):
        print("  Erros vao para o GlitchTip.")
    _plano = mod_plano.PlanoDoDia(os.path.join(DADOS, "_plano_do_dia.json"), mod_plano.vagas_do_config(_config))
    _contexto = montar_contexto(_config)
    # A luz nao apaga ao reiniciar (ponte/luz_memoria.py). So no agente, que
    # e o modo da igreja, e nunca na simulacao.
    if hasattr(_contexto.get("luzes"), "retrato") and not _config.get("_isolado"):
        voltaram = mod_luz_memoria.ligar(_contexto["luzes"], mod_luz_memoria.MemoriaDaLuz(
            os.path.join(DADOS, "_luz_ultimo_quadro.json")))
        if voltaram:
            print("  [luz] o ultimo quadro voltou ({} canais): o palco nao apaga no reinicio".format(voltaram))
    if SIMULAR:
        from ponte import simulados
        _contexto["obs"] = _contexto["obs_saude"] = simulados.ObsSimulado()
        _contexto["holyrics"] = _contexto["holyrics_saude"] = simulados.HolyricsSimulado()
        _contexto["youtube"] = {"simulado": {"nome": "Canal de mentira",
                                             "cliente": simulados.YouTubeSimulado(_contexto["obs"])}}
        print("\n  *** SIMULACAO: o OBS e o Holyrics deste painel sao de mentira ***")
    _cues_por_id = indexar_cues(_config)
    _ordens_por_id = indexar_ordens(_config)
    retomou = _retomar_ordem(_config)
    _chegada = _montar_chegada()
    if not retomou:
        # Ligou sem culto em andamento: e um culto NOVO. O formulario e os passos
        # marcados de antes (mesmo do mesmo dia) nao valem mais.
        _chegada.recomecar()
    _carregar_maquina()
    _ligar_registro()
    _ligar_base()
    _montar_camera()
    # A agenda da semana direto no projetor (so no PC principal, o do Holyrics).
    if _maquina["principal"] is None:
        _telas_falsas = [{"nome": "\\\\.\\DISPLAY1", "monitor": "Monitor do operador", "x": 0, "y": 0, "largura": 1600, "altura": 900, "principal": True},
                         {"nome": "\\\\.\\DISPLAY2", "monitor": "Projetor", "x": 1600, "y": 0, "largura": 1920, "altura": 1080, "principal": False}]
        _pecas["agenda_projetor"] = mod_agenda_projetor.AgendaNoProjetor(
            DADOS, (lambda: _telas_falsas) if SIMULAR else mod_telas.ler_disposicao, simular=SIMULAR)
        # As acoes dos momentos tambem abrem a agenda (ponte/cues.py, passo "agenda").
        _contexto["agenda_projetor"] = _pecas["agenda_projetor"]
        # ...e abrem Spotify ou paginas neste PC (passo "abrir"). Na simulacao, nao.
        _contexto["abrir_no_pc"] = None if SIMULAR else _abrir_no_pc
    # Sensor de camera e audio travados: reativa sozinho, inclusive no ar
    # (so no principal, que e quem fala com o OBS). operador.reativar_sozinho: false desliga.
    if _maquina["principal"] is None and not SIMULAR:
        threading.Thread(target=_vigiar_dispositivos, daemon=True).start()
    # Horarios do culto: acoes X minutos antes (so no principal).
    if _maquina["principal"] is None:
        threading.Thread(target=_vigiar_horarios, daemon=True).start()
    # Dependencias extras, sozinhas e em segundo plano (ponte/dependencias.py):
    # PDF no principal, pyserial da SL3000 e o estudio de som no PC do som.
    _deps["grupos"] = mod_dependencias.grupos_para(_maquina["papel"], _maquina["principal"] is None, _config, SIMULAR)
    # Estudio de som (/som): as rotas sempre; o estudio so com som.ativo.
    _som_registrar_rotas()
    _som_ligar()
    if _maquina["papel"] == "som" or (_config.get("som") or {}).get("ativo"):
        threading.Thread(target=_som_preencher, daemon=True).start()
    if _deps["grupos"]:
        _deps["instalador"].em_segundo_plano(_deps["grupos"], depois=_depois_de_instalar)

    servidor = _config.get("servidor") or {}
    host = servidor.get("host", "127.0.0.1")
    # PONTE_PORTA deixa subir uma SEGUNDA copia, em outra porta, sem um config
    # separado. Existe para testar mudanca com o culto no ar: a copia de teste
    # le o mesmo OBS e o mesmo Holyrics, mas ninguem a esta usando, e a ponte
    # de verdade nao e reiniciada no meio da pregacao.
    porta = int(os.environ.get("PONTE_PORTA") or servidor.get("porta", 8700))
    _porta["valor"] = porta
    if _maquina["principal"] is not None:
        # depois de saber a porta: e ela que o PC do som anuncia a principal
        threading.Thread(target=_som_anunciar, daemon=True).start()

    print("\n" + "=" * 70)
    print("  PONTE DO CULTO — no ar")
    print("=" * 70)
    print("  Neste PC:        http://127.0.0.1:{}".format(porta))
    if host == "0.0.0.0":
        print("  Celular/tablet:  http://{}:{}".format(_ip_da_rede(), porta))
    print("  Este PC e:       {}{}".format(
        _maquina["nome"],
        "" if _maquina["principal"] is None
        else "  (principal: {})".format(_maquina["principal"])))
    print("  Cues carregadas: {}".format(len(_cues_por_id)))
    print("  Ordem do dia:    {} ({} momentos)".format(
        _ordem["nome"] or "nenhuma", len(_ordem["momentos"])))
    print("\n  Para parar, feche esta janela.")
    print("=" * 70 + "\n")

    # daemon: morre junto com a ponte, sem segurar o fechamento da janela
    threading.Thread(target=_atualizar_estado, daemon=True).start()
    if _maquina["principal"] is None:
        threading.Thread(target=_vigiar_equipamentos, daemon=True, name="equipamentos").start()
    _chegada.comecar()
    _espelho["valor"] = _montar_espelho()
    if _espelho["valor"] is not None:
        _espelho["valor"].comecar()
        # Enquanto houver link de pregador valendo, um segundo pedido fica
        # pendurado na web para o toque dele chegar na hora, e nao em ate 2 s.
        _espelho["valor"].comecar_espera_longa(
            lambda: (_pecas.get("palavra") is not None and _pecas["palavra"].tem_link())
            or (_pecas.get("musico") is not None and _pecas["musico"].link.codigo() is not None))
        print("  [espelho] ligado: entregando o estado para a versao web")
    # O vigia do retorno na TV: so no PC principal, e so se o chegada.yaml
    # diz onde esta o script que fala com a TV.
    conf_vigia = _config.get("vigia_tv") or {}
    if (_maquina["principal"] is None and conf_vigia.get("ativo", True) is not False
            and _chegada.tem_tv() and not SIMULAR):
        ligar = None
        if conf_vigia.get("ligar_pela_rede", True) is not False and _chegada.mac_da_tv():
            ligar = lambda: mod_vigia_tv.ligar_pela_rede(_chegada.mac_da_tv(), _chegada.palpite_do_ip_da_tv())
        _vigia["valor"] = mod_vigia_tv.VigiaDaTV(
            conf_vigia, ip_da_tv=_chegada.ip_da_tv, na_tela=_chegada.tela_da_tv,
            reabrir=lambda: _chegada.reabrir_retorno(do_vigia=True),
            janela_do_culto=_na_janela_do_culto, ligar=ligar,
            anotar=lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "ponte"))
        _chegada.ligar_vigia(_vigia["valor"])
        _vigia["valor"].comecar()
        print("  [retorno] vigia ligado: liga a TV e abre o retorno sozinho, e insiste se cair")
    elif SIMULAR and _maquina["principal"] is None:
        # Uma TV de mentira, para ver o ciclo inteiro sem a TV da igreja.
        from ponte import simulados
        tv = simulados.TvSimulada()
        _pecas["tv_simulada"] = tv
        _vigia["valor"] = mod_vigia_tv.VigiaDaTV(
            dict(conf_vigia, log=tv.log, assentar_s=4, entre_aberturas_s=10), ip_da_tv=tv.ip, na_tela=tv.na_tela,
            reabrir=tv.abrir_retorno, janela_do_culto=lambda agora: True, ligar=tv.ligar_pela_rede,
            anotar=lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "ponte"))
        _chegada.ligar_vigia(_vigia["valor"])
        _vigia["valor"].comecar()
    # As telas deste PC: so no principal, que e quem transmite para a TV.
    if _maquina["principal"] is None and (_config.get("telas") or {}).get("ativo", True) is not False:
        conf_telas = _config.get("telas") or {}
        argumentos = {"sunshine_conf": conf_telas.get("sunshine_conf") or mod_telas.SUNSHINE_CONF,
                      "anotar": lambda titulo, ok, detalhe: _anotar(titulo, ok, detalhe, "ponte")}
        if SIMULAR:
            from ponte import simulados
            _pecas["telas_simuladas"] = simulados.TelasSimuladas()
            argumentos.update({"ler": _pecas["telas_simuladas"].ler, "restaurar": _pecas["telas_simuladas"].restaurar,
                               "suportado": True, "sunshine_conf": _pecas["telas_simuladas"].conf})
        _telas["valor"] = mod_telas.VigiaDasTelas(os.path.join(DADOS, "_telas_boas.json"), **argumentos)
        _telas["valor"].comecar()
    try:
        with open(CAMINHO_REMOTO, encoding="utf-8") as arq:
            lido = json.load(arq) or {}
            _remoto["aceita"] = bool(lido.get("aceita", True))
            _remoto["ate"] = lido.get("ate")
    except (OSError, ValueError):
        pass
    # No PC do som, com o VS ligado para o Reaper: buscar os pedidos na
    # principal e mandar no Reaper (ponte/vs_reaper.py). Nunca rodou com um.
    conf_vs = _config.get("vs") or {}
    if (_maquina["principal"] is not None and _maquina["papel"] == "som"
            and conf_vs.get("ativo") and conf_vs.get("driver") == "reaper"):
        mod_vs_reaper.AgenteDoReaper(_maquina["principal"], conf_vs.get("reaper") or {}).comecar()
        print("  [vs] este PC obedece aos pedidos do VS e manda no Reaper")
    try:
        _ao_vivo["valor"] = _montar_ao_vivo()
    except Exception as erro:
        # O painel antigo nao depende de nada disto: se a parte nova nao
        # montar, a ponte sobe mesmo assim e /painel-antigo continua valendo.
        print("  [aviso] painel ao vivo desligado: {}".format(erro))
    try:
        _culto_ligar()      # culto montado no ChurchManager (docs/CULTO-MONTADO.md)
    except Exception as erro:
        print("  [aviso] culto montado desligado: {}".format(erro))
    threading.Thread(target=_vigiar_atualizacao, daemon=True).start()
    # Na simulacao nao: um treino nunca vai procurar o principal de verdade
    # (a web conta onde ele esta para quem estiver na rede da igreja).
    if _maquina["principal"] is not None and not SIMULAR:
        _procurador["valor"] = mod_achar.Procurador(
            atual=lambda: _maquina["principal"], trocar=_trocar_principal,
            web=_endereco_de_atualizacao)
        _procurador["valor"].comecar()
    if _contexto.get("youtube"):
        threading.Thread(target=_vigiar_youtube, daemon=True).start()
        threading.Thread(target=_vigiar_chave_do_youtube, daemon=True).start()
        if _maquina["principal"] is None:
            _recepcao["valor"] = _montar_recepcao()
            _recepcao["valor"].comecar()
    _cofre["valor"] = _montar_cofre()
    if _cofre["valor"] is not None:
        _cofre["valor"].comecar()
        print("  [cofre] ligado: guardando a configuracao na versao web")

    app.run(host=host, port=porta, threaded=True, debug=False)


if __name__ == "__main__":
    main()
