"""Cadastro de aparelhos: luzes e cameras por modelo, modo e endereco.

O nucleo puro: nada de disco nem de rede. O cadastro (spec §3) vira o que os
drivers ja leem hoje (spec §4): os grupos no formato de `mapa_luz.GRUPOS`, as
travas, os rotulos da mesa por canal, o endereco do Beam e os vinculos do
desenho do templo.

  semente   o mapa DMX v3 de 16/12/2026 em forma de cadastro
  validar   os problemas que bloqueiam Ativar (spec §8)
  avisos    o que nao bloqueia
  derivar   o cadastro -> grupos, travas, rotulos, Beam, vinculos e hash
  mudancas  as linhas da revisao antes de Ativar
  aplicar   o cadastro em uso: config, mapa_luz, Beam e motor de movimento

O teste de ouro (`_testar_aparelhos.py` [2]) garante que a semente gera
exatamente o v3 fixo de `mapa_luz` e `beam`. Por isso os enderecos da semente
moram aqui, e nao sao lidos de `mapa_luz`: la eles vao passar a sair do
cadastro em uso.

Os dados do catalogo sao compartilhados entre modos (o 16CH do Beam usa os
dicts do 20CH): nada aqui muda o que vem de `modelo_de`.
"""

import copy
import datetime
import hashlib
import json
import os
import re
import threading

from . import beam, mapa_luz
from .aparelhos_catalogo import FUNCOES_CAMERA, FUNCOES_LUZ, MODELOS, SEMPRE_ZERO_POR_NATUREZA

FORMATO = 1
ULTIMO_CANAL = 512
ROTULO_BEAM = "Beam (só pela tela Beam)"
# Sem Beam no cadastro, o beam.py continua no 209/20 (o padrao): ninguem mais
# escreve nesses canais.
AVISO_SEM_BEAM = "Sem Beam no cadastro: os canais 209–228 continuam reservados ao Beam."
BEAM_PADRAO = (209, 20)

_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$")
_CORES = ("vermelho", "verde", "azul", "branco", "ambar")

# O nome de uma funcao na mesa por canal, quando o canal nao tem `rotulo`.
NOMES_FUNCAO = {
    "forca": "força", "ambar": "âmbar", "pan_fino": "pan fino", "tilt_fino": "tilt fino",
    "vel_pan_tilt": "velocidade do pan/tilt", "cor_pronta": "cor pronta", "vel_cor": "velocidade da cor",
    "prisma_giro": "giro do prisma", "vel_foco": "velocidade do foco", "vel_gobo": "velocidade do gobo",
    "vel_programa": "velocidade do programa", "lampada": "lâmpada", "sem_uso": "sem uso", "a_medir": "a medir",
    "iris": "íris", "chamar_preset": "chamar posição", "gravar_preset": "gravar posição",
}

# -- semente: o v3 de 16/12/2026 ------------------------------------------------------
# (grupo, prefixo do id, modelo, modo, enderecos, prefixo do equipamento)
_SEMENTE_LUZES = (
    ("frente", "FR", "sog-h200rgb", "16CH", (1, 17, 33), "frente"),
    ("barra", "F", "sog-1465", "9CH", (49, 59, 69, 79, 89, 99), "fixa"),
    ("teto", "T", "st-710", "14CH", (113, 129, 145, 161, 177, 193), "teto"),
    ("beam", "HB", "hb-230-7r", "20CH", (209,), None),
    ("cortina", "C", "pls-propar", "9CH", (241, 251, 261, 271), "cortina"),
)
_SEMENTE_GRUPOS = (
    {"id": "frente", "nome": "Frente", "sem_movimento": True},
    {"id": "barra", "nome": "Fixas do teto"},
    {"id": "teto", "nome": "Móveis", "passos": [1, 0, 0, 2, 2, 1]},
    {"id": "beam", "nome": "Beam"},
    {"id": "cortina", "nome": "Cortina"},
)
_SEMENTE_CAMERAS = (
    {"id": "cam-1", "nome": "Câmera 1", "modelo": "ptz-4k-conference",
     "rede": {"ip": "192.168.1.189", "porta": 8000}, "fonte_obs": "Blackmagic - Camera", "equipamento": "camera-1"},
)


def semente():
    """O cadastro do mapa v3 de hoje. Ativa-lo nao muda nenhum canal."""
    luzes = []
    for grupo, prefixo, modelo, modo, enderecos, equip in _SEMENTE_LUZES:
        for n, endereco in enumerate(enderecos, 1):
            luz = {"id": "{}{}".format(prefixo, n), "modelo": modelo, "modo": modo, "endereco": endereco,
                   "grupo": grupo}
            if equip:
                luz["equipamento"] = "{}-{}".format(equip, n)
            luzes.append(luz)
    return {"formato": FORMATO, "versao": 0, "atualizado_em": None, "modelos": {},
            "grupos": copy.deepcopy(list(_SEMENTE_GRUPOS)), "luzes": luzes,
            "cameras": copy.deepcopy(list(_SEMENTE_CAMERAS))}


# -- leitura tolerante -------------------------------------------------------------------

def _lista(cad, chave):
    valor = cad.get(chave) if isinstance(cad, dict) else None
    return [x for x in valor if isinstance(x, dict)] if isinstance(valor, list) else []


def _modelos_do_usuario(cad):
    valor = cad.get("modelos") if isinstance(cad, dict) else None
    return valor if isinstance(valor, dict) else {}


def _inteiro(valor):
    return valor if isinstance(valor, int) and not isinstance(valor, bool) else None


def modelo_de(cad, mid):
    """O modelo pelo id: primeiro no catalogo protegido, depois nos do usuario.
    Nao mude o que volta: e o dado do catalogo."""
    if not isinstance(mid, str):
        return None
    if mid in MODELOS:
        return MODELOS[mid]
    m = _modelos_do_usuario(cad).get(mid)
    return m if isinstance(m, dict) else None


def _canais(cad, item):
    modelo = modelo_de(cad, item.get("modelo"))
    modos = modelo.get("modos") if modelo else None
    lista = modos.get(item.get("modo")) if isinstance(modos, dict) and isinstance(item.get("modo"), str) else None
    return lista if isinstance(lista, list) and lista else None


def largura(cad, luz):
    """Quantos canais a luz (ou camera DMX) ocupa. 0 se modelo ou modo nao existem."""
    canais = _canais(cad, luz) if isinstance(luz, dict) else None
    return len(canais) if canais else 0


def _camera_dmx(cad, camera):
    modelo = modelo_de(cad, camera.get("modelo"))
    return bool(modelo) and modelo.get("protocolo") == "dmx"


def _ocupantes(cad):
    """[(id, endereco, canais, modelo)] das luzes e cameras DMX que se pode medir."""
    itens = _lista(cad, "luzes") + [c for c in _lista(cad, "cameras") if _camera_dmx(cad, c)]
    saida = []
    for item in itens:
        endereco, canais = _inteiro(item.get("endereco")), _canais(cad, item)
        if isinstance(item.get("id"), str) and endereco is not None and canais:
            saida.append((item["id"], endereco, canais, modelo_de(cad, item.get("modelo"))))
    return saida


def ocupacao(cad):
    """{canal: [ids]} de 1 a 512, com as luzes e as cameras DMX."""
    mapa = {}
    for iid, endereco, canais, _ in _ocupantes(cad):
        for canal in range(max(1, endereco), min(ULTIMO_CANAL, endereco + len(canais) - 1) + 1):
            mapa.setdefault(canal, []).append(iid)
    return mapa


def primeiro_livre(cad, n, ignorar=None):
    """O menor endereco com `n` canais livres seguidos, sem contar a luz `ignorar`."""
    if not isinstance(n, int) or not 1 <= n <= ULTIMO_CANAL:
        return None
    usados = {c for c, ids in ocupacao(cad).items() if any(i != ignorar for i in ids)}
    inicio = 1
    while inicio + n - 1 <= ULTIMO_CANAL:
        bate = [c for c in range(inicio, inicio + n) if c in usados]
        if not bate:
            return inicio
        inicio = bate[-1] + 1
    return None


# -- validacao (spec §8) --------------------------------------------------------------------

def _faixa_ok(f):
    return (isinstance(f, (list, tuple)) and len(f) == 2 and all(_inteiro(x) is not None for x in f)
            and 0 <= f[0] <= f[1] <= 255)


def _validar_modelo(mid, m, problemas):
    if not _ID.match(mid):
        problemas.append("O modelo {!r} tem um id inválido (letras, números, - e _, até 32).".format(mid))
    if mid in MODELOS:
        problemas.append("O modelo {} tem o id de um modelo do catálogo: duplique com outro id.".format(mid))
    if not isinstance(m, dict):
        problemas.append("O modelo {} não é um objeto.".format(mid))
        return
    if m.get("id") != mid:
        problemas.append("O modelo {} traz o id {!r} por dentro.".format(mid, m.get("id")))
    if "motor" in m:
        # Motor proprio (o Beam) so existe no catalogo protegido: num modelo do
        # usuario ele tiraria todas as travas da luz. Duplicar o HB tira o motor.
        problemas.append("O modelo {} não pode ter motor: só os modelos do catálogo têm motor próprio.".format(mid))
    categoria = m.get("categoria")
    if categoria not in ("luz", "camera"):
        problemas.append("O modelo {} tem a categoria {!r}: use luz ou camera.".format(mid, categoria))
        return
    funcoes = FUNCOES_LUZ if categoria == "luz" else FUNCOES_CAMERA
    modos = m.get("modos")
    if modos is None and categoria == "camera":
        return
    if not isinstance(modos, dict) or not modos:
        problemas.append("O modelo {} não tem modos com canais.".format(mid))
        return
    for modo, canais in modos.items():
        if not isinstance(canais, list) or not canais:
            problemas.append("O modelo {}, modo {}, não tem canais.".format(mid, modo))
            continue
        for i, c in enumerate(canais):
            onde = "O modelo {}, modo {}, canal +{}".format(mid, modo, i)
            if not isinstance(c, dict):
                problemas.append(onde + " não é um objeto.")
                continue
            if c.get("funcao") not in funcoes:
                problemas.append(onde + " tem a função desconhecida {!r}.".format(c.get("funcao")))
            proibido = c.get("proibido", [])
            if not isinstance(proibido, list) or not all(_faixa_ok(f) for f in proibido):
                problemas.append(onde + " tem faixa proibida fora de 0 a 255: {!r}.".format(proibido))
            if "aberto" in c and not (_inteiro(c["aberto"]) is not None and 0 <= c["aberto"] <= 255):
                problemas.append(onde + " tem aberto fora de 0 a 255: {!r}.".format(c["aberto"]))


def _validar_endereco(cad, item, quem, problemas):
    modelo = modelo_de(cad, item.get("modelo"))
    modos = modelo.get("modos") if modelo else None
    if not isinstance(modos, dict) or item.get("modo") not in modos:
        problemas.append("{} usa o modo {!r}, que o modelo {} não tem.".format(quem, item.get("modo"),
                                                                              item.get("modelo")))
        return
    endereco, n = _inteiro(item.get("endereco")), largura(cad, item)
    if endereco is None or not 1 <= endereco <= ULTIMO_CANAL:
        problemas.append("{} tem o endereço {!r}: use de 1 a 512.".format(quem, item.get("endereco")))
    elif n and endereco + n - 1 > ULTIMO_CANAL:
        problemas.append("{} em {} usa {} canais e passa do 512 (vai até o {}).".format(
            quem, endereco, n, endereco + n - 1))


def validar(cad):
    """Os problemas que bloqueiam Ativar, em pt-BR. Lista vazia = pode ativar."""
    if not isinstance(cad, dict):
        return ["O cadastro não é um objeto JSON."]
    if cad.get("formato") != FORMATO:
        return ["O cadastro tem o formato {!r}, e esta Ponte só conhece o formato {}.".format(
            cad.get("formato"), FORMATO)]
    problemas = []
    if "modelos" in cad and not isinstance(cad["modelos"], dict):
        problemas.append("Os modelos do cadastro não são um objeto.")
    for mid, m in _modelos_do_usuario(cad).items():
        _validar_modelo(mid, m, problemas)

    for chave in ("grupos", "luzes", "cameras"):
        valor = cad.get(chave, [])
        if not isinstance(valor, list):
            problemas.append("O campo {} do cadastro não é uma lista.".format(chave))
        else:
            problemas.extend("O item {} de {} não é um objeto.".format(i + 1, chave)
                             for i, x in enumerate(valor) if not isinstance(x, dict))

    grupos = set()
    for g in _lista(cad, "grupos"):
        gid = g.get("id")
        if not isinstance(gid, str) or not _ID.match(gid):
            problemas.append("O grupo {!r} tem um id inválido.".format(gid))
        elif gid in grupos:
            problemas.append("O grupo {} aparece mais de uma vez.".format(gid))
        grupos.add(gid)

    vistos = set()

    def conferir_id(item, tipo):
        iid = item.get("id")
        if not isinstance(iid, str) or not _ID.match(iid):
            problemas.append("{} {!r} tem um id inválido.".format(tipo, iid))
            return False
        if iid in vistos:
            problemas.append("O id {} aparece mais de uma vez.".format(iid))
        vistos.add(iid)
        return True

    beams, por_grupo = [], {}
    for luz in _lista(cad, "luzes"):
        if not conferir_id(luz, "A luz"):
            continue
        quem = "A luz " + luz["id"]
        modelo = modelo_de(cad, luz.get("modelo"))
        if modelo is None:
            problemas.append("{} usa o modelo {!r}, que não existe.".format(quem, luz.get("modelo")))
            continue
        if modelo.get("categoria") != "luz":
            problemas.append("{} usa o modelo {}, que não é de luz.".format(quem, luz.get("modelo")))
            continue
        _validar_endereco(cad, luz, quem, problemas)
        if modelo.get("motor") == "beam":
            beams.append(luz["id"])
        gid = luz.get("grupo")
        if gid is not None:
            if gid not in grupos:
                problemas.append("{} está no grupo {!r}, que não existe.".format(quem, gid))
            else:
                por_grupo.setdefault(gid, {}).setdefault((luz.get("modelo"), luz.get("modo")), []).append(luz["id"])

    for cam in _lista(cad, "cameras"):
        if not conferir_id(cam, "A câmera"):
            continue
        quem = "A câmera " + cam["id"]
        if cam.get("modelo") is None:
            continue
        modelo = modelo_de(cad, cam.get("modelo"))
        if modelo is None:
            problemas.append("{} usa o modelo {!r}, que não existe.".format(quem, cam.get("modelo")))
        elif modelo.get("categoria") != "camera":
            problemas.append("{} usa o modelo {}, que não é de câmera.".format(quem, cam.get("modelo")))
        elif modelo.get("protocolo") == "dmx":
            _validar_endereco(cad, cam, quem, problemas)

    for gid, mistura in por_grupo.items():
        if len(mistura) > 1:
            tipos = ", ".join("{} {}".format(m, modo) for m, modo in mistura)
            problemas.append("O grupo {} mistura modelos ou modos ({}): as luzes de um grupo precisam do "
                             "mesmo modelo e modo.".format(gid, tipos))

    if len(beams) > 1:
        problemas.append("Há {} luzes com motor Beam ({}): o cadastro aceita no máximo uma.".format(
            len(beams), ", ".join(beams)))

    ocupa = sorted(_ocupantes(cad), key=lambda o: (o[1], o[0]))
    for i, (a, ea, ca, _) in enumerate(ocupa):
        fim_a = ea + len(ca) - 1
        for b, eb, cb, _ in ocupa[i + 1:]:
            if eb > fim_a:
                break
            fim_b = eb + len(cb) - 1
            problemas.append("{} ({}–{}) e {} ({}–{}) usam os mesmos canais: {}–{}.".format(
                a, ea, fim_a, b, eb, fim_b, eb, min(fim_a, fim_b)))
    return problemas


def avisos(cad):
    """O que a revisao mostra sem bloquear Ativar."""
    saida, a_medir = [], {}
    for luz in _lista(cad, "luzes"):
        modelo = modelo_de(cad, luz.get("modelo"))
        if modelo and modelo.get("confianca") == "a_medir":
            a_medir.setdefault(luz.get("modelo"), []).append(str(luz.get("id")))
        # O Beam (motor proprio) nao tem posicao no desenho: a tela Beam e dele.
        if not luz.get("equipamento") and not (modelo or {}).get("motor"):
            saida.append("{} sem posição no desenho do templo.".format(luz.get("id")))
    for mid, ids in a_medir.items():
        saida.append("O modelo {} ainda está a medir: {}.".format(modelo_de(cad, mid).get("nome") or mid,
                                                                 ", ".join(ids)))
    for cam in _lista(cad, "cameras"):
        if not cam.get("modelo"):
            saida.append("A câmera {} está sem modelo.".format(cam.get("id")))
    if not any((modelo_de(cad, luz.get("modelo")) or {}).get("motor") == "beam" for luz in _lista(cad, "luzes")):
        saida.append(AVISO_SEM_BEAM)
    return saida


# -- derivacao (spec §4) ---------------------------------------------------------------------

def _nome_funcao(funcao):
    return NOMES_FUNCAO.get(funcao, str(funcao).replace("_", " "))


def _primeiro(canais, funcao):
    return next((i for i, c in enumerate(canais) if isinstance(c, dict) and c.get("funcao") == funcao), None)


def _travar(prefixo, endereco, canais, saida):
    """Travas e rotulos de um aparelho, ja em endereco absoluto."""
    for i, c in enumerate(canais):
        canal = endereco + i
        if not isinstance(c, dict) or not 1 <= canal <= ULTIMO_CANAL:
            continue
        funcao = c.get("funcao")
        if funcao == "a_medir":
            continue            # nao testado: nao trava e nao ganha rotulo
        zero = funcao in SEMPRE_ZERO_POR_NATUREZA or c.get("sempre_zero") is True
        if zero:
            saida["sempre_zero"].add(canal)
        elif funcao == "estrobo":
            saida["estrobos"].add(canal)
        elif isinstance(c.get("proibido"), list):
            faixas = [[f[0], f[1]] for f in c["proibido"] if _faixa_ok(f)]
            if faixas:
                saida["proibidos"][canal] = faixas
        rotulo = c.get("rotulo") or (_nome_funcao(funcao) + (" (travado)" if zero else ""))
        saida["rotulos"][canal] = "{} {}".format(prefixo, rotulo)


def _grupo(dados, membros):
    """Um grupo no formato de mapa_luz.GRUPOS. Todos os membros tem o modelo e
    o modo do primeiro (validar garante); vale o primeiro."""
    _, _, canais, modelo = membros[0]
    g = {"nome": dados.get("nome") or dados["id"], "luzes": [m[0] for m in membros], "bases": [m[1] for m in membros]}
    forca, obturador = _primeiro(canais, "forca"), _primeiro(canais, "obturador")
    if obturador is None:
        obturador = _primeiro(canais, "estrobo")
    if forca is not None:
        g["brilho"] = forca
    if obturador is not None:
        g["obturador"] = obturador
        if "aberto" in canais[obturador]:
            g["aberto"] = canais[obturador]["aberto"]
    for funcao in ("pan", "tilt"):
        d = _primeiro(canais, funcao)
        if d is not None:
            g[funcao] = d
    cores = [d for d in (_primeiro(canais, f) for f in _CORES) if d is not None]
    if cores and modelo.get("confianca") != "a_medir":
        g["paleta"] = list(cores)
    if cores and forca is None and obturador is None:
        g["cores"] = list(cores)       # sem forca nem obturador: a cor e a intensidade
    if "passos" in dados:
        g["passos"] = copy.deepcopy(dados["passos"])
    if dados.get("sem_movimento"):
        g["sem_movimento"] = True
    return g


def _hash(cad):
    usados = sorted({i.get("modelo") for i in _lista(cad, "luzes") + _lista(cad, "cameras")
                     if modelo_de(cad, i.get("modelo")) is not None})
    corpo = {"luzes": _lista(cad, "luzes"), "grupos": _lista(cad, "grupos"),
             "modelos": {m: modelo_de(cad, m) for m in usados},
             "cameras_dmx": [c for c in _lista(cad, "cameras") if _camera_dmx(cad, c)]}
    texto = json.dumps(corpo, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str)
    return hashlib.sha1(texto.encode("utf-8")).hexdigest()


def derivar(cad):
    """O cadastro no formato que os drivers ja leem (spec §4). Puro: nao muda o
    cadastro nem o catalogo. Luz sem modelo ou modo conhecido fica de fora;
    quem ativa chama validar() antes."""
    travas = {"sempre_zero": set(), "estrobos": set(), "proibidos": {}, "rotulos": {}}
    grupos_cad = {}
    for g in _lista(cad, "grupos"):
        if isinstance(g.get("id"), str):
            grupos_cad.setdefault(g["id"], g)
    membros, beam, vinculos = {}, None, []
    for luz in _lista(cad, "luzes"):
        lid, endereco, canais = luz.get("id"), _inteiro(luz.get("endereco")), _canais(cad, luz)
        if not isinstance(lid, str) or endereco is None or not canais:
            continue
        modelo = modelo_de(cad, luz.get("modelo"))
        if modelo.get("motor") == "beam":
            # Os canais sao do MotorBeam: o beam.py zera tudo que vem de fora.
            if beam is None:
                beam = {"base": endereco, "canais": len(canais)}
            for i in range(len(canais)):
                if 1 <= endereco + i <= ULTIMO_CANAL:
                    travas["rotulos"][endereco + i] = ROTULO_BEAM
        else:
            _travar(lid, endereco, canais, travas)
            if luz.get("grupo") in grupos_cad:
                membros.setdefault(luz["grupo"], []).append((lid, endereco, canais, modelo))
        if isinstance(luz.get("equipamento"), str) and luz["equipamento"]:
            vinculos.append({"id": "dmx-{}".format(endereco), "adaptador": "dmx", "universo": 1,
                             "endereco": endereco, "nome": lid, "equipamento": luz["equipamento"]})
    for cam in _lista(cad, "cameras"):
        endereco, canais = _inteiro(cam.get("endereco")), _canais(cad, cam)
        if _camera_dmx(cad, cam) and isinstance(cam.get("id"), str) and endereco is not None and canais:
            _travar(cam["id"], endereco, canais, travas)

    grupos, tamanho = {}, {}
    for gid, dados in grupos_cad.items():
        if membros.get(gid):
            grupos[gid] = _grupo(dados, membros[gid])
            tamanho[gid] = len(membros[gid][0][2])
    return {
        "grupos": grupos,
        "tamanho": tamanho,
        "sempre_zero": sorted(travas["sempre_zero"]),
        "estrobos": sorted(travas["estrobos"]),
        "proibidos": dict(sorted(travas["proibidos"].items())),
        "rotulos": dict(sorted(travas["rotulos"].items())),
        "beam": beam,
        "vinculos": vinculos,
        "hash": _hash(cad),
    }


# -- revisao ----------------------------------------------------------------------------

def _por_id(cad, chave):
    saida = {}
    for item in _lista(cad, chave):
        if isinstance(item.get("id"), str):
            saida.setdefault(item["id"], item)
    return saida


def _texto(valor):
    if valor is None or valor == "":
        return "—"
    if isinstance(valor, dict) and "ip" in valor:
        return "{}:{}".format(valor.get("ip"), valor.get("porta")) if valor.get("porta") else str(valor["ip"])
    return str(valor)


def _sem_nomes(grupos):
    """O que o motor de movimento usa: mudar so o nome nao para nada."""
    return {gid: {k: v for k, v in g.items() if k not in ("nome", "luzes")} for gid, g in grupos.items()}


_CAMPOS_CAMERA = {"endereco": "endereço", "fonte_obs": "fonte no OBS", "equipamento": "posição no desenho"}


def mudancas(antes, depois):
    """As linhas da revisao ao Ativar. Sem cadastro ativo, `antes` e o v3 fixo,
    que e a semente."""
    if antes is None:
        antes = semente()
    linhas = []

    la, ld = _por_id(antes, "luzes"), _por_id(depois, "luzes")
    for lid, luz in ld.items():
        if lid not in la:
            linhas.append("Luz nova: {} ({} {}, endereço {}).".format(
                lid, _texto(luz.get("modelo")), _texto(luz.get("modo")), _texto(luz.get("endereco"))))
    for lid in la:
        if lid not in ld:
            linhas.append("{}: removida.".format(lid))
    calibrar = []
    for lid, d in ld.items():
        a = la.get(lid)
        if a is None:
            continue
        if a.get("endereco") != d.get("endereco"):
            linhas.append("{}: endereço {} → {}".format(lid, _texto(a.get("endereco")), _texto(d.get("endereco"))))
            canais = _canais(depois, d) or []
            if _primeiro(canais, "pan") is not None or _primeiro(canais, "tilt") is not None:
                calibrar.append(lid)
        if (a.get("modelo"), a.get("modo")) != (d.get("modelo"), d.get("modo")):
            linhas.append("{}: modelo {} {} → {} {}".format(lid, _texto(a.get("modelo")), _texto(a.get("modo")),
                                                           _texto(d.get("modelo")), _texto(d.get("modo"))))
        for campo, nome in (("grupo", "grupo"), ("equipamento", "posição no desenho"), ("nome", "nome")):
            if a.get(campo) != d.get(campo):
                linhas.append("{}: {} {} → {}".format(lid, nome, _texto(a.get(campo)), _texto(d.get(campo))))

    ga, gd = _por_id(antes, "grupos"), _por_id(depois, "grupos")
    for gid, g in gd.items():
        if gid not in ga:
            linhas.append("Grupo novo: {} ({}).".format(gid, _texto(g.get("nome"))))
    for gid in ga:
        if gid not in gd:
            linhas.append("Grupo {}: removido.".format(gid))
    for gid, d in gd.items():
        a = ga.get(gid)
        if a is None:
            continue
        for campo in ("nome", "passos", "sem_movimento"):
            if a.get(campo) != d.get(campo):
                linhas.append("Grupo {}: {} {} → {}".format(gid, campo.replace("_", " "), _texto(a.get(campo)),
                                                           _texto(d.get(campo))))

    ma, md = _modelos_do_usuario(antes), _modelos_do_usuario(depois)
    for mid in md:
        if mid not in ma:
            linhas.append("Modelo novo: {}.".format(mid))
        elif ma[mid] != md[mid]:
            mudou = isinstance(ma[mid], dict) and isinstance(md[mid], dict) and ma[mid].get("modos") != md[mid].get("modos")
            linhas.append("Modelo {}: {}.".format(mid, "os canais mudaram" if mudou else "os dados mudaram"))
    for mid in ma:
        if mid not in md:
            linhas.append("Modelo {}: removido.".format(mid))

    ca, cd = _por_id(antes, "cameras"), _por_id(depois, "cameras")
    for cid in cd:
        if cid not in ca:
            linhas.append("Câmera nova: {}.".format(cid))
    for cid in ca:
        if cid not in cd:
            linhas.append("Câmera {}: removida.".format(cid))
    for cid, d in cd.items():
        a = ca.get(cid)
        if a is None:
            continue
        for campo in ("nome", "modelo", "modo", "endereco", "rede", "fonte_obs", "equipamento"):
            if a.get(campo) != d.get(campo):
                linhas.append("{}: {} {} → {}".format(cid, _CAMPOS_CAMERA.get(campo, campo), _texto(a.get(campo)),
                                                      _texto(d.get(campo))))

    if _sem_nomes(derivar(antes)["grupos"]) != _sem_nomes(derivar(depois)["grupos"]):
        linhas.append("Um movimento no ar vai parar: os grupos de luz mudaram.")
    linhas.extend("Luz móvel em endereço novo: refaça a calibração de {}.".format(lid) for lid in calibrar)
    return linhas


# -- aplicar: config, travas, Beam e motor (spec §4.1 e §4.2) --------------------------------

def _para_o_motor(g):
    """O que o motor de movimento le de um grupo: nome e luzes nao contam."""
    return {k: v for k, v in g.items() if k not in ("nome", "luzes")} if isinstance(g, dict) else g


# Os grupos do mapa v3 que o cadastro gerencia (mapa_luz.GRUPOS).
_GRUPOS_V3 = ("frente", "barra", "teto", "cortina")
_DESLOCAMENTOS = ("brilho", "obturador", "pan", "tilt")


def _canais_do_grupo(g):
    """Os canais que o motor pode escrever num grupo do config: de cada base
    ate o maior deslocamento que o grupo declara. Tolerante a config torto."""
    if not isinstance(g, dict):
        return set()
    desl = [g.get(k) for k in _DESLOCAMENTOS]
    for k in ("cores", "paleta"):
        if isinstance(g.get(k), list):
            desl.extend(g[k])
    fim = 0
    for x in desl:
        try:
            fim = max(fim, int(x))
        except (TypeError, ValueError):
            pass
    canais = set()
    for b in g.get("bases") or []:
        try:
            canais.update(range(int(b), int(b) + fim + 1))
        except (TypeError, ValueError):
            pass
    return canais


def _grupos_fora(grupos, d, cad):
    """Os ids de config["grupos_de_luz"] que saem com o cadastro em uso
    (Ruling 19): um grupo do v3 que o cadastro nao gera (sem nenhuma luz) e
    qualquer outro grupo do config que encosta em canais de luzes do cadastro.
    O motor escreve sem passar pelo seguro(): um grupo velho mexeria num canal
    que agora e de outra luz."""
    ocupados = set(ocupacao(cad))
    return [gid for gid, g in grupos.items()
            if gid not in d["grupos"] and (gid in _GRUPOS_V3 or _canais_do_grupo(g) & ocupados)]


def aplicar(config, cad, movimento=None):
    """Poe o cadastro em uso neste PC e devolve o proprio config.

    Com `cad`: os grupos gerados trocam os de mesmo id em
    config["grupos_de_luz"]; saem os grupos do v3 que o cadastro nao gera e os
    do config que encostam em canais das luzes do cadastro (Ruling 19); os
    outros grupos do config ficam. O mapa_luz e o Beam passam a seguir o
    cadastro e o motor de movimento, se existe, recebe os grupos novos quando
    eles mudaram para ele (so o nome nao conta).
    Sem `cad`: mapa v3 fixo e Beam no 209/20; o config nao muda.

    Quem chama passa um cadastro que passou por validar(). Se algo for
    recusado no meio, o mapa e o Beam voltam ao v3, o config fica como estava
    e a excecao sobe."""
    if cad is None:
        mapa_luz.usar(None)
        beam.usar_endereco(*BEAM_PADRAO)
        return config
    d = derivar(cad)
    try:
        mapa_luz.usar(d)
        if d["beam"]:
            beam.usar_endereco(**d["beam"])
        else:
            beam.usar_endereco(*BEAM_PADRAO)
    except Exception:
        mapa_luz.usar(None)
        beam.usar_endereco(*BEAM_PADRAO)
        raise
    grupos = config.get("grupos_de_luz")
    if not isinstance(grupos, dict):
        grupos = config["grupos_de_luz"] = {}
    fora = _grupos_fora(grupos, d, cad)
    mudou = bool(fora) or any(_para_o_motor(grupos.get(gid)) != _para_o_motor(g) for gid, g in d["grupos"].items())
    for gid in fora:
        del grupos[gid]
    if fora:
        print("  [aparelhos] grupos de luz fora do cadastro saíram do movimento: " + ", ".join(sorted(fora)))
    for gid, g in d["grupos"].items():
        grupos[gid] = copy.deepcopy(g)
    if movimento is not None and mudou:
        movimento.trocar_grupos(grupos)
    return config


# -- PC do som antigo (spec §4.3) --------------------------------------------------------

_V3 = {}


def _no_fio(d):
    """O que um PC do som que segue o v3 fixo faria diferente: grupos (sem os
    nomes), travas e Beam."""
    return (_sem_nomes(d["grupos"]), d["sempre_zero"], d["estrobos"], d["proibidos"],
            d["beam"] or {"base": BEAM_PADRAO[0], "canais": BEAM_PADRAO[1]})


def difere_do_v3(cad):
    """O cadastro poe alguma luz fora do lugar do v3 fixo? Um PC do som antigo
    segue o v3 e mexeria nos canais errados. Sem cadastro: nao."""
    if cad is None:
        return False
    if "v3" not in _V3:
        _V3["v3"] = _no_fio(derivar(semente()))
    return _no_fio(derivar(cad)) != _V3["v3"]


# -- corpo do PUT do rascunho (spec §7): campo a campo ------------------------------------

CAMPOS_CORPO = ("modelos", "grupos", "luzes", "cameras")
_CAMPOS_ITEM = {
    "luzes": ("id", "modelo", "modo", "endereco", "grupo", "equipamento", "nome"),
    "grupos": ("id", "nome", "passos", "sem_movimento"),
    "cameras": ("id", "modelo", "modo", "endereco", "equipamento", "nome", "rede", "fonte_obs"),
}
_ONDE_ITEM = {"luzes": "na luz", "grupos": "no grupo", "cameras": "na câmera"}
# O formato de aparelhos_catalogo. `motor` passa: quem recusa e o validar(),
# com a mensagem que explica o porque.
_CAMPOS_MODELO = ("id", "nome", "categoria", "confianca", "fonte", "protegido", "motor", "modos", "recursos",
                  "controles", "protocolo", "ligacao", "nota")
_CAMPOS_CANAL = ("funcao", "rotulo", "sempre_zero", "proibido", "aberto", "nota")
_CAMPOS_CONTROLE = ("funcao", "min", "max", "opcoes", "nota")
_CAMPOS_RECURSOS = ("pan", "tilt", "zoom", "foco", "iris", "presets", "tally", "home")
_CAMPOS_REDE = ("ip", "porta")


def _so_conhecidos(dado, permitidos, onde):
    if isinstance(dado, dict):
        extra = sorted(str(k) for k in dado if k not in permitidos)
        if extra:
            raise ErroCadastro("Campo desconhecido {}: {}.".format(onde, ", ".join(extra)))


def _nome_item(item, i):
    iid = item.get("id") if isinstance(item, dict) else None
    return str(iid) if isinstance(iid, str) and iid else "nº {}".format(i + 1)


def _conferir_modelo(mid, m):
    onde = "no modelo {}".format(mid)
    _so_conhecidos(m, _CAMPOS_MODELO, onde)
    if not isinstance(m, dict):
        return
    _so_conhecidos(m.get("recursos"), _CAMPOS_RECURSOS, "nos recursos do modelo {}".format(mid))
    controles = m.get("controles")
    for i, c in enumerate(controles if isinstance(controles, list) else []):
        _so_conhecidos(c, _CAMPOS_CONTROLE, "no controle {} do modelo {}".format(i + 1, mid))
    modos = m.get("modos")
    for modo, canais in (modos.items() if isinstance(modos, dict) else ()):
        for i, c in enumerate(canais if isinstance(canais, list) else []):
            _so_conhecidos(c, _CAMPOS_CANAL, "{}, modo {}, canal +{}".format(onde, modo, i))


def limpar_corpo(corpo):
    """O corpo do PUT do rascunho, conferido campo a campo: so `modelos`,
    `grupos`, `luzes` e `cameras`, e em cada item so os campos do formato.
    Campo desconhecido em qualquer nivel levanta ErroCadastro, que nomeia o
    campo. Tipo errado passa: o rascunho guarda o que a pessoa esta editando
    e o validar() aponta o problema. Devolve uma copia so com as chaves que
    vieram."""
    if not isinstance(corpo, dict):
        raise ErroCadastro("O cadastro não é um objeto JSON.")
    _so_conhecidos(corpo, CAMPOS_CORPO, "no cadastro")
    for chave in ("grupos", "luzes", "cameras"):
        lista = corpo.get(chave)
        for i, item in enumerate(lista if isinstance(lista, list) else []):
            onde = "{} {}".format(_ONDE_ITEM[chave], _nome_item(item, i))
            _so_conhecidos(item, _CAMPOS_ITEM[chave], onde)
            if chave == "cameras" and isinstance(item, dict):
                _so_conhecidos(item.get("rede"), _CAMPOS_REDE, "na rede da câmera " + _nome_item(item, i))
    modelos = corpo.get("modelos")
    for mid, m in (modelos.items() if isinstance(modelos, dict) else ()):
        _conferir_modelo(mid, m)
    return {k: copy.deepcopy(corpo[k]) for k in CAMPOS_CORPO if k in corpo}


# -- Identificar (spec §6) -----------------------------------------------------------------

IDENTIFICAR_COR = 77        # 30% de 255
IDENTIFICAR_FORCA = 255
# Ficam com o valor no ar: o Identificar nao move a cabeca.
IDENTIFICAR_MANTEM = frozenset({"pan", "pan_fino", "tilt", "tilt_fino", "vel_pan_tilt"})


def sobreposicao(cad, lid):
    """Os canais que acendem a luz `lid` para identificar: forca 255,
    obturador no `aberto`, branco 77 (sem branco: R, G e B 77) e todo o
    resto da luz em 0. Pan, tilt (e os finos) e a velocidade do pan/tilt nao
    entram: ficam como estao no ar. Canal sempre 0 ou valor numa faixa
    proibida sai 0, e tudo passa por mapa_luz.seguro().

    None: a luz nao existe. ErroCadastro: a luz nao pode ser identificada
    assim (o Beam, que tem o "conferir" da tela dele, ou modelo/modo/endereco
    que nao existem)."""
    luz = next((x for x in _lista(cad, "luzes") if x.get("id") == lid), None) if isinstance(lid, str) else None
    if luz is None:
        return None
    modelo = modelo_de(cad, luz.get("modelo"))
    if modelo is None or modelo.get("categoria") != "luz":
        raise ErroCadastro("A luz {} não tem um modelo de luz conhecido.".format(lid))
    if modelo.get("motor"):
        raise ErroCadastro("O Beam se confere pela tela Beam, não pelo Identificar.")
    canais, endereco = _canais(cad, luz), _inteiro(luz.get("endereco"))
    if not canais or endereco is None:
        raise ErroCadastro("A luz {} não tem modo ou endereço válido.".format(lid))
    funcoes = {c.get("funcao") for c in canais if isinstance(c, dict)}
    cores = ("branco",) if "branco" in funcoes else ("vermelho", "verde", "azul")
    saida = {}
    for i, c in enumerate(canais):
        canal = endereco + i
        if not isinstance(c, dict) or not 1 <= canal <= ULTIMO_CANAL:
            continue
        funcao = c.get("funcao")
        if funcao in IDENTIFICAR_MANTEM:
            continue
        if funcao == "forca":
            valor = IDENTIFICAR_FORCA
        elif funcao == "obturador":
            valor = c["aberto"] if _inteiro(c.get("aberto")) is not None else IDENTIFICAR_FORCA
        elif funcao in cores:
            valor = IDENTIFICAR_COR
        else:
            valor = 0
        proibido = c.get("proibido") if isinstance(c.get("proibido"), list) else []
        if c.get("sempre_zero") is True or any(_faixa_ok(f) and f[0] <= valor <= f[1] for f in proibido):
            valor = 0
        saida[canal] = mapa_luz.seguro(canal, valor)
    return saida


# -- disco: rascunho, ativo e versoes ----------------------------------------------------

_CHAVES = ("formato", "versao", "modelos", "grupos", "luzes", "cameras", "atualizado_em")
_NOME_VERSAO = re.compile(r"\d{8}-\d{6}-v\d+")


class ErroCadastro(Exception):
    """Operacao recusada; a mensagem esta em pt-BR e pode ir para a tela."""


def _limpo(cad):
    return {k: copy.deepcopy(cad[k]) for k in _CHAVES if k in cad}


def _problemas(cad):
    try:
        return validar(cad)
    except Exception:  # cadastro tao torto que nem o validar entende
        return ["O cadastro está malformado."]


def ativo_de(cad):
    """O cadastro que vale como ativo: o proprio dicionario, ou None se nao
    e do formato conhecido ou tem problema. Serve ao atual.json e a copia
    dele que a Base da igreja guarda."""
    if not isinstance(cad, dict) or cad.get("formato") != FORMATO or _problemas(cad):
        return None
    return cad


class Repositorio:
    """atual.json (ativo), rascunho.json e versoes/ numa pasta propria.

    Tudo o que chega a `derivar` passou por `validar`: o ativo lido do disco
    que falha vira None (a Ponte segue no v3 fixo), nunca excecao.

    Alicerce, passo B: com `documento` (a alca "aparelhos" da porta da Base)
    no modo base, o atual.json vai pela Base e o arquivo vira espelho. O
    rascunho e as versoes continuam arquivos deste PC."""

    VERSOES = 40

    def __init__(self, pasta, documento=None):
        self._pasta = pasta
        self._documento = documento
        # RLock: gravar pela Base avisa o app ainda dentro de ativar.
        self._tranca = threading.RLock()

    def _caminho(self, nome):
        return os.path.join(self._pasta, nome)

    def _na_base(self, nome):
        return nome == "atual.json" and self._documento is not None and self._documento.modo() == "base"

    def _ler(self, nome):
        if self._na_base(nome):
            dados = self._documento.ler(None)
            return dados if isinstance(dados, dict) else None
        try:
            with open(self._caminho(nome), "r", encoding="utf-8") as arq:
                dados = json.load(arq)
        except (OSError, ValueError):
            return None
        return dados if isinstance(dados, dict) else None

    def _escrever(self, nome, dados):
        if self._na_base(nome):
            try:
                self._documento.gravar(copy.deepcopy(dados))
            except (ValueError, TypeError, OSError) as erro:
                # ErroDaBase e um ValueError, com a mensagem em portugues.
                raise ErroCadastro("Nada foi gravado: {}".format(erro))
            return
        destino = self._caminho(nome)
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        temp = destino + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump(dados, arq, ensure_ascii=False, indent=1)
        os.replace(temp, destino)

    def _ativo(self):
        return ativo_de(self._ler("atual.json"))

    def ativo(self):
        with self._tranca:
            return self._ativo()

    def rascunho(self):
        with self._tranca:
            return self._ler("rascunho.json") or self._ativo() or semente()

    def tem_rascunho(self):
        return os.path.exists(self._caminho("rascunho.json"))

    def salvar_rascunho(self, cad):
        """Grava mesmo com problemas (o usuario esta editando) e os devolve."""
        if not isinstance(cad, dict):
            raise ErroCadastro("O cadastro não é um objeto JSON.")
        cad = _limpo(cad)
        with self._tranca:
            self._escrever("rascunho.json", cad)
        return _problemas(cad)

    def descartar_rascunho(self):
        with self._tranca:
            try:
                os.remove(self._caminho("rascunho.json"))
            except OSError:
                pass

    def ativar(self):
        """Rascunho -> ativo, se valido. Guarda o ativo anterior em versoes/."""
        with self._tranca:
            rascunho = self._ler("rascunho.json")
            if rascunho is None:
                raise ErroCadastro("Não há rascunho para ativar.")
            problemas = _problemas(rascunho)
            if problemas:
                raise ErroCadastro("O rascunho tem problemas: " + "; ".join(problemas[:5]))
            anterior = self._ativo()
            # O primeiro Ativar guarda a semente (o v3, versao 0) antes: "Voltar a
            # uma versao" sempre oferece o mapa v3 (Ruling 20).
            guardar = anterior if anterior is not None else semente()
            nome = "versoes/{}-v{}.json".format(datetime.datetime.now().strftime("%Y%m%d-%H%M%S"),
                                                int(guardar.get("versao") or 0))
            novo = _limpo(rascunho)
            novo["versao"] = int((anterior or {}).get("versao") or 0) + 1
            novo["atualizado_em"] = datetime.datetime.now().isoformat(timespec="seconds")
            if self._na_base("atual.json"):
                # A Base primeiro: recusada (ErroCadastro), nada muda, nem as
                # versoes; aceita, a versao de antes e so um guardado a mais.
                self._escrever("atual.json", novo)
                try:
                    self._escrever(nome, guardar)
                    self._podar()
                except OSError:
                    pass
            else:
                self._escrever(nome, guardar)
                self._podar()
                self._escrever("atual.json", novo)
            try:
                os.remove(self._caminho("rascunho.json"))
            except OSError:
                pass
            return novo, mudancas(anterior, novo)

    def _podar(self):
        pasta = self._caminho("versoes")
        for velha in sorted(os.listdir(pasta))[:-self.VERSOES]:
            try:
                os.remove(os.path.join(pasta, velha))
            except OSError:
                pass

    def versoes(self):
        try:
            return sorted((n[:-5] for n in os.listdir(self._caminho("versoes")) if n.endswith(".json")),
                          reverse=True)
        except OSError:
            return []

    def versao_para_rascunho(self, nome):
        if not isinstance(nome, str) or not _NOME_VERSAO.fullmatch(nome):
            raise ErroCadastro("Versão inválida.")
        antigo = self._ler("versoes/{}.json".format(nome))
        if antigo is None:
            raise ErroCadastro("Versão não encontrada.")
        return self.salvar_rascunho(antigo)

    def guardar_copia(self, cad):
        """Para o PC do som: valida e grava como ativo, sem criar versao. No
        modo base a copia da Base e que traz o cadastro do principal: nada e
        gravado aqui (gravar mandaria ao principal o que veio dele)."""
        if not isinstance(cad, dict) or cad.get("formato") != FORMATO or _problemas(cad):
            return False
        if self._na_base("atual.json"):
            return True
        with self._tranca:
            self._escrever("atual.json", _limpo(cad))
        return True
