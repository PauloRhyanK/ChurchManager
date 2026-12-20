"""Modo Apresentacao (teatro): projeto, versoes e a sessao de GO.

Um PROJETO e o roteiro de uma apresentacao (cues, looks, movimentos, midia e
microfones), importado do pacote que a direcao manda (ZIP com o JSON proposto,
os audios e o PDF). Ele vive nos dados da Ponte (`_apresentacoes/<id>/`), fora
do repositorio: audio e roteiro com nomes do elenco nao vao para o Git.

A SESSAO e uma passada do roteiro (ensaio ou ao vivo). Regras centrais:

  * so o GO executa. Abrir a tela, tocar numa linha do roteiro ou reconectar
    nunca dispara nada;
  * cada GO tem um id: repetido (duplo toque, nova tentativa da rede) devolve
    o resultado de antes, sem executar de novo. Um GO por vez; GO antigo nao
    entra na fila (409);
  * a cue leva um PACOTE (luz, movimento, audio, microfones, projecao). Cada
    parte devolve o proprio resultado; uma parte que falha nao derruba as
    outras, e a parte insegura e bloqueada sozinha;
  * fim de audio mantem a look e espera GO: nada avanca sozinho;
  * o estado mora no servidor (`sessao.json`) e volta igual depois de
    reiniciar ou de o celular cair.

Sem Flask aqui: o app.py liga as rotas e os adaptadores de equipamento.
"""

import copy
import datetime
import hashlib
import io
import json
import os
import re
import shutil
import threading
import time
import unicodedata
import uuid
import zipfile

from ponte import apresentacao_luz as luz
from ponte import beam
from ponte import mapa_luz

FORMATO = "ponte-apresentacao/1"
MODOS = ("simulacao", "ensaio_tecnico", "ao_vivo")
NOMES_MODOS = {"simulacao": "Treino", "ensaio_tecnico": "Ensaio de verdade", "ao_vivo": "Ao vivo"}
ACOES_AUDIO = ("manter", "start", "stop", "fade_stop", "hold_end")
FADE_PARADA_S = 3.0
TOCADOR_SEM_SINAL_S = 4.0
OPERADOR_SEM_SINAL_S = 90.0
TAMANHO_MAXIMO_PACOTE = 400 * 1024 * 1024
EXTENSOES = (".mp3", ".wav", ".m4a", ".ogg", ".pdf", ".json", ".md")
EXTENSOES_AUDIO = (".mp3", ".wav", ".m4a", ".ogg")
# Acoes de transmissao/gravacao (OBS) que uma cena pode pedir, e como falar delas.
TRANSMISSOES = {"iniciar_transmissao": "iniciar a transmissão", "parar_transmissao": "parar a transmissão",
                "iniciar_gravacao": "iniciar a gravação", "parar_gravacao": "parar a gravação"}
_ID_TEMPLO = re.compile(r"[A-Za-z0-9_-]{1,32}")
_ID_MESA = re.compile(r"[a-z0-9]{1,32}")
_ID_LOOK = re.compile(r"[A-Za-z0-9_.-]{1,40}")
_ID_ASSET = re.compile(r"[A-Za-z0-9_-]{1,40}")


# Telao fixo, sem mapear nada: a tela preta do Holyrics (F10). A proxima cena
# que mostra imagem, video ou slide tira a tela preta.
TELA_PRETA = "tela_preta"
# "Tirar do telao" (19/12/2026): para o video (e o som dele) e fecha o que o
# Holyrics mostra, sem escurecer. Fixo como a tela preta: nao se mapeia.
TIRAR = "tirar_telao"
FIXAS_DO_TELAO = ("manter", TELA_PRETA, TIRAR)


class ErroApresentacao(Exception):
    def __init__(self, mensagem, codigo=400, **extra):
        super().__init__(mensagem)
        self.codigo = codigo
        self.extra = extra


def agora_iso():
    return datetime.datetime.now().astimezone().isoformat(timespec="milliseconds")


def slug(texto):
    t = unicodedata.normalize("NFD", str(texto or ""))
    t = "".join(c for c in t if unicodedata.category(c) != "Mn").lower()
    t = re.sub(r"[^a-z0-9]+", "-", t).strip("-")
    return t[:60] or "apresentacao"


def _escrever_json(caminho, dados):
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    tmp = caminho + ".tmp"
    with open(tmp, "w", encoding="utf-8") as arq:
        json.dump(dados, arq, ensure_ascii=False, indent=1)
    os.replace(tmp, caminho)


def _ler_json(caminho, padrao=None):
    try:
        with open(caminho, encoding="utf-8") as arq:
            return json.load(arq)
    except (OSError, ValueError):
        return copy.deepcopy(padrao)


def sha256_arquivo(caminho):
    h = hashlib.sha256()
    with open(caminho, "rb") as arq:
        for bloco in iter(lambda: arq.read(1 << 20), b""):
            h.update(bloco)
    return h.hexdigest()


# -- normalizacao do pacote --------------------------------------------------


def normalizar_audio(texto):
    """Texto do pacote -> {"acao", "asset"}. Sinonimos viram um enum so."""
    original = str(texto or "manter").strip()
    t = original.lower()
    if t in ("", "manter", "keep"):
        return {"acao": "manter", "asset": None, "original": original}
    if t in ("parar_teatro", "stop_teatro", "stop", "parar"):
        return {"acao": "stop", "asset": None, "original": original}
    if t in ("fade_stop_teatro", "fade_stop", "fade_parar", "fade_stop_teatro"):
        return {"acao": "fade_stop", "asset": None, "original": original}
    if ":" in t:
        verbo, asset = t.split(":", 1)
        asset = original.split(":", 1)[1].strip()
        if verbo in ("start", "tocar", "play"):
            return {"acao": "start", "asset": asset, "original": original}
        if verbo in ("hold_end", "deixar_terminar"):
            return {"acao": "hold_end", "asset": asset, "original": original}
    raise ErroApresentacao("ação de áudio desconhecida: {!r}".format(original))


def _normalizar_templo(v):
    """None (manter como esta) ou {id_da_luz: ligada?}. Vazio vira None. O que
    nao da para entender fica como veio, e `validar` recusa."""
    if v in (None, {}, ""):
        return None
    if not isinstance(v, dict):
        return v
    saida = {}
    for k, val in v.items():
        if isinstance(val, int) and not isinstance(val, bool) and val in (0, 1):
            val = bool(val)
        saida[str(k).strip()] = val
    return saida


def _normalizar_mesa(v):
    """Lista de ids de acao do estudio de som, sem repetir, na ordem dada."""
    if v in (None, "", []):
        return []
    if not isinstance(v, (list, tuple)):
        return v
    saida = []
    for x in v:
        x = str(x).strip().lower()
        if x and x not in saida:
            saida.append(x)
    return saida


def _normalizar_transmissao(v):
    if v is None:
        return None
    t = str(v).strip()
    return t or None


def texto_confirmacao_transmissao(acao):
    return "Confirmar: " + TRANSMISSOES.get(acao, str(acao))


def _exigir_confirmacao_transmissao(cue):
    """Quem pede transmissao/gravacao sempre pede confirmacao antes do GO."""
    if cue.get("transmissao") in TRANSMISSOES and not cue.get("confirmacoes"):
        cue["confirmacoes"] = [texto_confirmacao_transmissao(cue["transmissao"])]


def _cue(bruta, indice):
    cid = str(bruta.get("id") or "").strip()
    if not cid:
        raise ErroApresentacao("cue {} sem id".format(indice + 1))
    subcue = bool(bruta.get("subcue"))
    try:
        tc = float(bruta["timecode_s"]) if bruta.get("timecode_s") is not None else None
    except (TypeError, ValueError):
        tc = None
    cue = {
        "id": cid,
        "nome": str(bruta.get("nome") or cid),
        "pagina": bruta.get("pagina_roteiro"),
        "gatilho": str(bruta.get("gatilho_operador") or ""),
        "look": bruta.get("look") or None,      # sem look = manter a luz como esta
        "movimento": bruta.get("movimento") or None,
        "mics_abertos": [int(m) for m in bruta.get("auriculares_abertos") or [] if str(m).isdigit()],
        "politica_mics": str(bruta.get("politica_mics") or ""),
        "maos": str(bruta.get("microfones_mao") or ""),
        "teclado": str(bruta.get("teclado") or ""),
        "audio": normalizar_audio(bruta.get("audio")),
        "projecao": str(bruta.get("projecao") or "manter"),
        "confirmacoes": [str(c) for c in bruta.get("confirmacoes") or [] if str(c).strip()],
        "observacao": str(bruta.get("observacao") or ""),
        "perfil_som": str(bruta.get("perfil_som") or ""),
        "disparo": str(bruta.get("disparo") or "GO"),
        "subcue": subcue,
        "pai": cid.split(".")[0] if subcue else None,
        "timecode_s": tc,
        "timecode_status": bruta.get("timecode_status"),
        "override_luz": bruta.get("override_luz") if isinstance(bruta.get("override_luz"), dict) else None,
        "templo": _normalizar_templo(bruta.get("templo")),
        "mesa": _normalizar_mesa(bruta.get("mesa")),
        "transmissao": _normalizar_transmissao(bruta.get("transmissao")),
    }
    _exigir_confirmacao_transmissao(cue)
    return cue


def projeto_do_pacote(dados, arquivos_presentes, pid=None):
    """JSON proposto (schema 1.0-proposta) -> projeto da Ponte.

    `arquivos_presentes` e {caminho_relativo_no_pacote: sha256}. Nada se perde:
    ids, gatilhos, estados, fades, movimento, confirmacoes e referencias de
    midia vao todos; o que o JSON traz e a Ponte nao usa fica em `extra`.
    """
    if not isinstance(dados, dict) or not isinstance(dados.get("cues"), list):
        raise ErroApresentacao("o JSON do pacote não tem a lista de cues")
    evento = dados.get("evento") or {}
    assets = {}
    for a in dados.get("assets") or []:
        aid = str(a.get("id") or "").strip()
        if not aid:
            continue
        caminho = a.get("path")
        estado = str(a.get("status") or "pendente")
        if caminho:
            sha = arquivos_presentes.get(caminho)
            if sha is None:
                estado = "ausente"
            elif a.get("sha256") and sha != a.get("sha256"):
                estado = "hash_diferente"
            else:
                estado = "presente"
        rotulo = a.get("label") or re.sub(r"(\(\d+\))?\.(mp3|wav|m4a|ogg)$", "", str(a.get("original") or aid), flags=re.I).strip()
        assets[aid] = {"id": aid, "rotulo": rotulo, "arquivo": caminho,
                       "original": a.get("original"), "duracao_s": a.get("duration_s"), "sha256": a.get("sha256"),
                       "estado": estado}
    looks = {}
    for l in dados.get("looks") or []:
        looks[str(l["id"])] = copy.deepcopy(l)
    movimentos = {}
    for m in dados.get("movimentos") or []:
        mm = copy.deepcopy(m)
        mm.setdefault("modo_ponte", None)       # modo do motor da Ponte, so com aprovacao tecnica
        mm.setdefault("aprovado", False)
        movimentos[str(m["id"])] = mm
    cues = [_cue(c, i) for i, c in enumerate(dados["cues"])]
    mics = [{"id": int(m["id"]), "usuarios": list(m.get("usuarios") or [])} for m in dados.get("mics") or []]
    patch = dict(dados.get("patch") or {})
    mapa_mic = patch.get("mic_logico_para_canal_x32") or {}
    projecoes = sorted({c["projecao"] for c in cues if c["projecao"] not in FIXAS_DO_TELAO})
    projeto = {
        "formato": FORMATO,
        "id": pid or slug(evento.get("nome")),
        "nome": evento.get("nome") or "Apresentação",
        "local": evento.get("local"),
        "status": "rascunho",
        "origem": {"schema": dados.get("schema_version"), "status": evento.get("status"),
                   "operacao_real_habilitada": bool(evento.get("operacao_real_habilitada"))},
        "evento": evento,
        "assets": assets,
        "looks": looks,
        "movimentos": movimentos,
        "cues": cues,
        "mics": mics,
        "patch": patch,
        "politicas": dados.get("politicas") or {},
        "audio": {"nivel_ensaio_db": -6.0, "fade_parada_s": FADE_PARADA_S},
        "mapeamento": {
            "zonas": {z: {"canais": [], "confirmado": False} for z in luz.ZONAS},
            "mics": {str(m["id"]): {"canal": (mapa_mic.get(str(m["id"])) if isinstance(mapa_mic, dict) else None),
                                     "confirmado": False} for m in mics},
            "projecao": {p: None for p in projecoes},
            "cena_segura": None,
            "servico_independente": False,
        },
        "divergencias": list(dados.get("divergencias") or []),
        "extra": {k: v for k, v in dados.items()
                  if k not in ("evento", "assets", "looks", "movimentos", "cues", "mics", "patch", "politicas",
                               "divergencias")},
    }
    return projeto


def projeto_novo(nome, local=""):
    """Projeto vazio e valido, para montar a apresentacao direto na Ponte.
    Mesmo formato de `projeto_do_pacote`; sem cenas, luzes nem midia."""
    nome = re.sub(r"\s+", " ", str(nome or "")).strip()[:80]
    if not nome:
        raise ErroApresentacao("dê um nome à apresentação")
    local = str(local or "").strip()[:80]
    return {
        "formato": FORMATO,
        "id": slug(nome),
        "nome": nome,
        "local": local or None,
        "status": "rascunho",
        "origem": {"schema": "criado-na-ponte", "status": "criado na Ponte", "criado_na_ponte": True,
                   "operacao_real_habilitada": False},
        "evento": {"nome": nome, "local": local or None},
        "assets": {},
        "looks": {},
        "movimentos": {},
        "cues": [],
        "mics": [],
        "patch": {},
        "politicas": {},
        "audio": {"nivel_ensaio_db": -6.0, "fade_parada_s": FADE_PARADA_S},
        "mapeamento": {
            "zonas": {z: {"canais": [], "confirmado": False} for z in luz.ZONAS},
            "mics": {},
            "projecao": {},
            "cena_segura": None,
            "servico_independente": False,
        },
        "divergencias": [],
        "extra": {},
    }


def validar(projeto):
    """Erros que impedem abrir uma sessao (referencia quebrada)."""
    erros = []
    vistos = set()
    looks, movs, assets = projeto.get("looks") or {}, projeto.get("movimentos") or {}, projeto.get("assets") or {}
    for c in projeto.get("cues") or []:
        if c["id"] in vistos:
            erros.append("cue {} repetida".format(c["id"]))
        vistos.add(c["id"])
        if c.get("look") not in (None, "") and c["look"] not in looks:
            erros.append("cue {}: look {} não existe".format(c["id"], c.get("look")))
        if c.get("movimento") and c["movimento"] not in movs:
            erros.append("cue {}: movimento {} não existe".format(c["id"], c["movimento"]))
        a = c.get("audio") or {}
        if a.get("acao") not in ACOES_AUDIO:
            erros.append("cue {}: ação de áudio inválida".format(c["id"]))
        if a.get("asset") and a["asset"] not in assets:
            erros.append("cue {}: mídia {} não existe".format(c["id"], a["asset"]))
        if c.get("subcue") and c.get("pai") not in vistos:
            erros.append("cue {}: subcue sem cena principal antes".format(c["id"]))
        erros.extend(_erros_dos_campos_novos(c))
    return erros


def _erros_dos_campos_novos(c):
    erros = []
    t = c.get("templo")
    if t is not None:
        if not isinstance(t, dict):
            erros.append("cue {}: luzes do templo inválidas".format(c["id"]))
        else:
            for k, v in t.items():
                if not _ID_TEMPLO.fullmatch(str(k)) or not isinstance(v, bool):
                    erros.append("cue {}: luz do templo {!r} inválida".format(c["id"], k))
    m = c.get("mesa")
    if m not in (None, []):
        if not isinstance(m, list):
            erros.append("cue {}: ações da mesa inválidas".format(c["id"]))
        else:
            for x in m:
                if not isinstance(x, str) or not _ID_MESA.fullmatch(x):
                    erros.append("cue {}: ação da mesa {!r} inválida".format(c["id"], x))
    tr = c.get("transmissao")
    if tr is not None:
        if tr not in TRANSMISSOES:
            erros.append("cue {}: transmissão {!r} desconhecida".format(c["id"], tr))
        elif not c.get("confirmacoes"):
            erros.append("cue {}: transmissão exige confirmação antes do GO".format(c["id"]))
    return erros


def contagem(projeto):
    cues = projeto.get("cues") or []
    sub = sum(1 for c in cues if c.get("subcue"))
    return {"cues": len(cues), "principais": len(cues) - sub, "subcues": sub,
            "looks": len(projeto.get("looks") or {}), "movimentos": len(projeto.get("movimentos") or {}),
            "assets": len(projeto.get("assets") or {}),
            "assets_presentes": sum(1 for a in (projeto.get("assets") or {}).values() if a.get("estado") == "presente")}


def pendencias(projeto, grupos=None, calibracao_validada=False):
    """Lista objetiva do que falta. `nivel`: "bloqueia_ao_vivo" ou "aviso"."""
    saida = []
    cues = projeto.get("cues") or []

    def usa(pred):
        return [c["id"] for c in cues if pred(c)]

    for a in (projeto.get("assets") or {}).values():
        if a.get("estado") != "presente":
            ids = usa(lambda c, aid=a["id"]: (c.get("audio") or {}).get("asset") == aid)
            saida.append({"tipo": "midia", "nivel": "bloqueia_ao_vivo", "cues": ids,
                          "texto": "Mídia {} ({}): {}. O GO avisa e só executa sem áudio se o operador decidir."
                          .format(a["id"], a.get("rotulo"), a.get("estado").replace("_", " "))})
    mapa = projeto.get("mapeamento") or {}
    sem_canal = [k for k, v in (mapa.get("mics") or {}).items() if not (v or {}).get("canal") or not (v or {}).get("confirmado")]
    if sem_canal:
        saida.append({"tipo": "microfones", "nivel": "bloqueia_ao_vivo", "cues": [],
                      "texto": "Microfones {} sem canal da X32 confirmado: os mutes do roteiro são só orientação."
                      .format(", ".join(sorted(sem_canal, key=int)))})
    # Avisos da luz logica (zonas, cortina, teto) so quando alguma cena usa uma
    # look que nao e cena do painel.
    looks = projeto.get("looks") or {}
    com_logica = any(c.get("look") and not (looks.get(c["look"]) or {}).get("painel") for c in cues)
    zonas = [z for z, v in (mapa.get("zonas") or {}).items() if not (v or {}).get("confirmado") or not (v or {}).get("canais")]
    if zonas and com_logica:
        saida.append({"tipo": "zonas", "nivel": "bloqueia_ao_vivo", "cues": [],
                      "texto": "Zonas sem aparelho confirmado ({}): a intensidade delas não sai. Hoje só barras e brilho da cortina."
                      .format(", ".join(luz.NOMES_ZONAS.get(z, z) for z in zonas))})
    if com_logica:
        saida.append({"tipo": "cortina", "nivel": "aviso", "cues": [],
                      "texto": "Cor da cortina sem mapa confirmado: só o brilho muda."})
        saida.append({"tipo": "teto", "nivel": "aviso", "cues": [],
                      "texto": "Teto: alvos lógicos e intensidade não saem (sem calibração validada e sem dimmer confirmado). Fachos ficam como estão."})
    for m in (projeto.get("movimentos") or {}).values():
        ids = usa(lambda c, mid=m["id"]: c.get("movimento") == mid)
        if not m.get("aprovado") or not m.get("modo_ponte"):
            motivo = "intenção artística sem trajetória aprovada"
        elif m.get("requires_calibration") and not calibracao_validada:
            motivo = "precisa de calibração validada"
        else:
            continue
        saida.append({"tipo": "movimento", "nivel": "aviso", "cues": ids,
                      "texto": "{} {}: {}; fica bloqueado e vale o fallback (fachos estáticos)."
                      .format(m["id"], m.get("nome"), motivo)})
    proj = [k for k, v in (mapa.get("projecao") or {}).items() if not v]
    if proj:
        saida.append({"tipo": "projecao", "nivel": "aviso", "cues": usa(lambda c: c.get("projecao") in proj),
                      "texto": "Projeção sem ação no Holyrics ({}): o operador troca à mão.".format(", ".join(proj))})
    com_templo = usa(lambda c: c.get("templo"))
    if com_templo:
        saida.append({"tipo": "templo", "nivel": "aviso", "cues": com_templo,
                      "texto": "Luzes do templo (Smart Life): só mudam no ensaio de verdade e ao vivo; no Treino ficam só anotadas."})
    com_mesa = usa(lambda c: c.get("mesa"))
    if com_mesa:
        saida.append({"tipo": "mesa", "nivel": "aviso", "cues": com_mesa,
                      "texto": "Ações da mesa de som: só no ensaio de verdade e ao vivo, e só pela guarda de escrita do estúdio; no Treino ficam só anotadas."})
    com_transmissao = usa(lambda c: c.get("transmissao"))
    if com_transmissao:
        saida.append({"tipo": "transmissao", "nivel": "aviso", "cues": com_transmissao,
                      "texto": "Transmissão/gravação (OBS): o GO pede confirmação e nunca roda no Treino."})
    sem_tc = usa(lambda c: c.get("subcue"))
    if sem_tc:
        saida.append({"tipo": "subcues", "nivel": "aviso", "cues": sem_tc,
                      "texto": "Subcues são manuais (GO). Timecode só depois de marcar no ensaio."})
    if not mapa.get("cena_segura"):
        saida.append({"tipo": "seguranca", "nivel": "bloqueia_ao_vivo", "cues": [],
                      "texto": "Cena segura (circulação + serviço) não definida: o botão Ambiente seguro só para movimentos."})
    if not mapa.get("servico_independente"):
        saida.append({"tipo": "servico", "nivel": "bloqueia_ao_vivo", "cues": [],
                      "texto": "Luz de circulação/serviço independente da cena não confirmada no templo."})
    if grupos is not None:
        for aviso in luz.conferir_patch(projeto.get("patch"), grupos):
            saida.append({"tipo": "patch", "nivel": "bloqueia_ao_vivo", "cues": [], "texto": "Patch divergente: " + aviso})
    for d in projeto.get("divergencias") or []:
        if not d.get("resolvida"):
            saida.append({"tipo": "roteiro", "nivel": "aviso", "cues": d.get("cues") or [],
                          "texto": "Roteiro: " + str(d.get("texto"))})
    if projeto.get("status") != "aprovada":
        saida.append({"tipo": "aprovacao", "nivel": "bloqueia_ao_vivo", "cues": [],
                      "texto": "Versão ainda não aprovada pela equipe técnica."})
    return saida


# -- repositorio (arquivos) -------------------------------------------------


class Repositorio:
    """`base/<id>/` com `indice.json`, `versoes/vN.json`, `rascunho.json`,
    `arquivos/` (audios, originais, pacote), `sessao.json` e `log.jsonl`."""

    def __init__(self, base):
        self.base = base
        self._tranca = threading.RLock()

    def pasta(self, pid):
        if not re.fullmatch(r"[a-z0-9-]{1,60}", str(pid or "")):
            raise ErroApresentacao("apresentação inválida", 404)
        return os.path.join(self.base, pid)

    def listar(self):
        saida = []
        try:
            nomes = sorted(os.listdir(self.base))
        except OSError:
            return []
        for nome in nomes:
            ind = _ler_json(os.path.join(self.base, nome, "indice.json"))
            if ind:
                saida.append({"id": nome, "nome": ind.get("nome"), "atual": ind.get("atual"),
                              "aprovada": ind.get("aprovada")})
        return saida

    def indice(self, pid):
        ind = _ler_json(os.path.join(self.pasta(pid), "indice.json"))
        if not ind:
            raise ErroApresentacao("apresentação não encontrada", 404)
        return ind

    def carregar(self, pid, versao=None):
        ind = self.indice(pid)
        n = int(versao or ind["atual"])
        p = _ler_json(os.path.join(self.pasta(pid), "versoes", "v{}.json".format(n)))
        if not p:
            raise ErroApresentacao("versão {} não encontrada".format(n), 404)
        mapa_luz.adaptar_projeto(p)
        p["versao"] = n
        p["status"] = "aprovada" if ind.get("aprovada") == n else "rascunho"
        return p

    def rascunho(self, pid):
        r = _ler_json(os.path.join(self.pasta(pid), "rascunho.json"))
        if r:
            return mapa_luz.adaptar_projeto(r)
        return self.carregar(pid)

    def salvar_rascunho(self, pid, projeto):
        erros = validar(projeto)
        if erros:
            raise ErroApresentacao("; ".join(erros[:4]))
        _escrever_json(os.path.join(self.pasta(pid), "rascunho.json"), projeto)

    def descartar_rascunho(self, pid):
        try:
            os.remove(os.path.join(self.pasta(pid), "rascunho.json"))
        except OSError:
            pass

    def salvar_versao(self, pid, projeto, autor, nota=""):
        erros = validar(projeto)
        if erros:
            raise ErroApresentacao("; ".join(erros[:4]))
        with self._tranca:
            pasta = self.pasta(pid)
            ind = _ler_json(os.path.join(pasta, "indice.json"), {"historico": []}) or {"historico": []}
            n = int(ind.get("ultima") or 0) + 1
            limpo = copy.deepcopy(projeto)
            limpo.pop("versao", None)
            limpo["status"] = "rascunho"
            _escrever_json(os.path.join(pasta, "versoes", "v{}.json".format(n)), limpo)
            ind.update({"nome": projeto.get("nome"), "atual": n, "ultima": n})
            ind.setdefault("historico", []).append({"versao": n, "em": agora_iso(), "autor": str(autor)[:80],
                                                    "nota": str(nota)[:200]})
            _escrever_json(os.path.join(pasta, "indice.json"), ind)
            self.descartar_rascunho(pid)
            return n

    def aprovar(self, pid, versao, autor):
        with self._tranca:
            ind = self.indice(pid)
            n = int(versao)
            self.carregar(pid, n)
            ind["aprovada"] = n
            ind.setdefault("historico", []).append({"versao": n, "em": agora_iso(), "autor": str(autor)[:80],
                                                    "nota": "aprovada pela equipe técnica"})
            _escrever_json(os.path.join(self.pasta(pid), "indice.json"), ind)

    def caminho_asset(self, pid, asset):
        if not asset or not asset.get("arquivo"):
            return None
        rel = os.path.normpath(str(asset["arquivo"])).replace("\\", "/")
        if rel.startswith("..") or os.path.isabs(rel):
            return None
        caminho = os.path.join(self.pasta(pid), "arquivos", rel)
        return caminho if os.path.isfile(caminho) else None

    def importar(self, origem, autor="importação"):
        """`origem`: caminho de um ZIP ou de uma pasta. Aceita o pacote da
        direcao (JSON proposto) ou um pacote exportado por esta tela. Devolve
        (id, versao). Reimportar o mesmo espetaculo vira versao nova e mantem
        o mapeamento e as divergencias que o tecnico ja tinha preenchido."""
        arquivos = _ler_origem(origem)
        exportado = next((k for k in arquivos if k.endswith("projeto.json")), None)
        proposto = next((k for k in arquivos if k.endswith("02-cenas-e-cues.json")), None) or \
            next((k for k in arquivos if k.endswith(".json") and not k.endswith("projeto.json")), None)
        if exportado:
            raiz = exportado[:-len("projeto.json")]
            projeto = json.loads(arquivos[exportado].decode("utf-8"))
            if projeto.get("formato") != FORMATO:
                raise ErroApresentacao("projeto exportado num formato desconhecido")
        elif proposto:
            raiz = proposto.rsplit("/", 1)[0] + "/" if "/" in proposto else ""
            dados = json.loads(arquivos[proposto].decode("utf-8"))
            presentes = {}
            for nome, conteudo in arquivos.items():
                if nome.startswith(raiz):
                    presentes[nome[len(raiz):]] = hashlib.sha256(conteudo).hexdigest()
            projeto = projeto_do_pacote(dados, presentes)
        else:
            raise ErroApresentacao("o pacote não tem o JSON de cenas e cues")

        pid = projeto["id"]
        with self._tranca:
            pasta = self.pasta(pid)
            anterior = None
            try:
                anterior = self.carregar(pid)
            except ErroApresentacao:
                pass
            if anterior is not None and not exportado:
                projeto["mapeamento"] = _mesclar_mapeamento(projeto["mapeamento"], anterior.get("mapeamento") or {})
                projeto["divergencias"] = anterior.get("divergencias") or projeto["divergencias"]
                for mid, m in (anterior.get("movimentos") or {}).items():
                    if mid in projeto["movimentos"]:
                        projeto["movimentos"][mid]["modo_ponte"] = m.get("modo_ponte")
                        projeto["movimentos"][mid]["aprovado"] = bool(m.get("aprovado"))
                projeto["audio"] = anterior.get("audio") or projeto["audio"]
            destino = os.path.join(pasta, "arquivos")
            os.makedirs(destino, exist_ok=True)
            for nome, conteudo in arquivos.items():
                if not nome.startswith(raiz):
                    continue
                rel = nome[len(raiz):]
                if exportado and not rel.startswith("arquivos/"):
                    continue
                if exportado:
                    rel = rel[len("arquivos/"):]
                alvo = os.path.normpath(os.path.join(destino, rel))
                if not alvo.startswith(os.path.normpath(destino) + os.sep):
                    continue
                os.makedirs(os.path.dirname(alvo), exist_ok=True)
                with open(alvo, "wb") as arq:
                    arq.write(conteudo)
            # O estado de cada midia e conferido no disco, pelo sha256.
            for a in projeto["assets"].values():
                caminho = self.caminho_asset(pid, a)
                if a.get("arquivo"):
                    if caminho is None:
                        a["estado"] = "ausente"
                    elif a.get("sha256") and sha256_arquivo(caminho) != a["sha256"]:
                        a["estado"] = "hash_diferente"
                    else:
                        a["estado"] = "presente"
            n = self.salvar_versao(pid, projeto, autor, "importado do pacote" if not exportado else "importado de exportação")
            return pid, n

    def criar(self, nome, local="", autor="criada na Ponte"):
        """Apresentacao nova e vazia (v1, rascunho). O id sai do nome e nunca
        sobrescreve uma que ja exista: ganha -2, -3... Devolve (id, versao)."""
        projeto = projeto_novo(nome, local)
        base = slug(projeto["nome"])[:56].strip("-") or "apresentacao"
        with self._tranca:
            pid, n = base, 1
            while os.path.exists(self.pasta(pid)):
                n += 1
                pid = "{}-{}".format(base, n)
            projeto["id"] = pid
            versao = self.salvar_versao(pid, projeto, autor, "criada na Ponte")
            return pid, versao

    def exportar(self, pid):
        """ZIP com projeto.json (versao atual, com mapeamento) e os arquivos."""
        projeto = self.carregar(pid)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr(pid + "/projeto.json", json.dumps(projeto, ensure_ascii=False, indent=1))
            base = os.path.join(self.pasta(pid), "arquivos")
            for pasta_atual, _sub, nomes in os.walk(base):
                for nome in nomes:
                    caminho = os.path.join(pasta_atual, nome)
                    rel = os.path.relpath(caminho, base).replace("\\", "/")
                    z.write(caminho, pid + "/arquivos/" + rel)
        return buf.getvalue()


def _mesclar_mapeamento(novo, antigo):
    saida = copy.deepcopy(novo)
    for chave in ("zonas", "mics", "projecao"):
        for k, v in (antigo.get(chave) or {}).items():
            if k in saida.get(chave, {}) and v:
                saida[chave][k] = v
    for chave in ("cena_segura", "servico_independente", "mapa_dmx"):
        if antigo.get(chave):
            saida[chave] = antigo[chave]
    return saida


def _ler_origem(origem):
    """{caminho_com_barra: bytes} so com extensoes conhecidas e sem sair da raiz."""
    arquivos = {}
    total = 0
    if os.path.isdir(origem):
        for pasta_atual, _sub, nomes in os.walk(origem):
            for nome in nomes:
                if not nome.lower().endswith(EXTENSOES):
                    continue
                caminho = os.path.join(pasta_atual, nome)
                rel = os.path.relpath(caminho, origem).replace("\\", "/")
                with open(caminho, "rb") as arq:
                    arquivos[rel] = arq.read()
                total += len(arquivos[rel])
    else:
        try:
            z = zipfile.ZipFile(origem)
        except (zipfile.BadZipFile, OSError):
            raise ErroApresentacao("o arquivo não é um ZIP válido")
        with z:
            for info in z.infolist():
                nome = info.filename.replace("\\", "/")
                if info.is_dir() or "__MACOSX" in nome or nome.split("/")[-1].startswith("._"):
                    continue
                if ".." in nome.split("/") or nome.startswith("/") or not nome.lower().endswith(EXTENSOES):
                    continue
                total += info.file_size
                if total > TAMANHO_MAXIMO_PACOTE:
                    raise ErroApresentacao("pacote grande demais")
                arquivos[nome] = z.read(info)
    if total > TAMANHO_MAXIMO_PACOTE:
        raise ErroApresentacao("pacote grande demais")
    return arquivos


# -- sessao -------------------------------------------------------------------


def resumo_templo(estado, simulado=False):
    itens = ", ".join("{} {}".format(k, "ligada" if v else "desligada") for k, v in (estado or {}).items())
    return ("luzes do templo anotadas, nada foi ligado: " if simulado else "luzes do templo: ") + itens


def resumo_mesa(ids, simulado=False):
    return ("mesa de som anotada, nada foi enviado: " if simulado else "mesa de som: ") + ", ".join(ids or [])


def resumo_transmissao(acao, simulado=False):
    return ("transmissão anotada, nada foi enviado: " if simulado else "transmissão: ") + TRANSMISSOES.get(acao, str(acao))


class AdaptadoresSimulados:
    """Ensaio sem equipamento: a luz vai para um quadro virtual, os mutes e a
    projecao viram anotacao, o movimento nunca anda."""

    def __init__(self, grupos=None):
        self.grupos = grupos or {}
        self.quadro = {}
        self.esmaecedor = luz.Esmaecedor(lambda: dict(self.quadro), self._gravar, passo=0.05)

    def _gravar(self, canais):
        self.quadro.update(canais)

    def luz(self, plano, contexto):
        if not plano["canais"]:
            return {"estado": "pendente", "detalhe": "nenhum canal da look está confirmado"}
        self.esmaecedor.ir(plano["canais"], plano["fade_s"])
        return {"estado": "simulado", "detalhe": "{} canais no quadro virtual, fade {:g} s".format(
            len(plano["canais"]), plano["fade_s"])}

    def beam(self, pedido, contexto):
        return {"estado": "simulado", "detalhe": "beam: só no desenho" if pedido else "beam fechado"}

    def beam_parar(self):
        pass

    def parar_esmaecimento(self):
        self.esmaecedor.cancelar()

    def movimento(self, mov, contexto):
        if mov is None:
            return {"estado": "ok", "detalhe": "sem movimento"}
        return {"estado": "bloqueado", "detalhe": "{} não anda no ensaio sem equipamento; fachos estáticos".format(mov["id"])}

    def parar_movimento(self, contexto):
        return {"estado": "simulado", "detalhe": "nenhum movimento real ativo"}

    def mics(self, desejado, mapeamento, contexto):
        itens = {}
        for mic, aberto in desejado.items():
            m = (mapeamento or {}).get(str(mic)) or {}
            itens[str(mic)] = {"estado": "simulado" if m.get("canal") and m.get("confirmado") else "orientacao",
                               "aberto": aberto}
        return {"estado": "simulado", "detalhe": "mutes anotados, nada vai para a X32", "itens": itens}

    def projecao(self, valor, acao, contexto):
        if valor == "manter":
            return {"estado": "ok", "detalhe": "manter"}
        if isinstance(acao, dict) and acao.get("tipo"):
            return {"estado": "simulado", "detalhe": "{} no telão (virtual): {}".format(
                "vídeo" if acao["tipo"] == "video" else "imagem", acao.get("ref"))}
        if isinstance(acao, dict) and acao.get("tela_preta"):
            return {"estado": "simulado", "detalhe": "tela preta (virtual)"}
        if isinstance(acao, dict) and acao.get("tirar"):
            return {"estado": "simulado", "detalhe": "telão limpo, vídeo parado (virtual)"}
        if isinstance(acao, dict) and acao.get("acao"):
            return {"estado": "simulado", "detalhe": "Holyrics (virtual): {}".format(acao["acao"])}
        return {"estado": "manual", "detalhe": "trocar à mão: {}".format(valor)}

    def cena_do_painel(self, nome, contexto):
        return {"estado": "simulado", "detalhe": "cena do painel \"{}\" (Treino: nada foi para a luz)".format(nome)}

    def cena_segura(self, nome, contexto):
        if not nome:
            return {"estado": "pendente", "detalhe": "cena segura não definida: acender serviço à mão"}
        return {"estado": "simulado", "detalhe": "cena {} (virtual)".format(nome)}

    # Luzes do templo, mesa de som e transmissao: aqui so se anota, nunca se toca.
    def templo(self, estado, contexto):
        return {"estado": "simulado", "detalhe": resumo_templo(estado, simulado=True)}

    def mesa(self, ids, contexto):
        return {"estado": "simulado", "detalhe": resumo_mesa(ids, simulado=True)}

    def transmissao(self, acao, contexto):
        return {"estado": "simulado", "detalhe": resumo_transmissao(acao, simulado=True)}


class Sessao:
    """Uma passada do roteiro. Thread-safe; persiste a cada mudanca."""

    def __init__(self, repo, pid, adaptadores_fn, grupos_fn=lambda: {}, relogio=time.time, achar_projecao=None):
        self.repo = repo
        self._achar_projecao = achar_projecao     # nome -> {tipo, ref} pela pasta do Holyrics
        self.pid = pid
        self._adaptadores_fn = adaptadores_fn      # modo -> adaptadores
        self._grupos_fn = grupos_fn
        self._agora = relogio
        self._tranca = threading.RLock()
        self._tranca_go = threading.Lock()
        self._log_tranca = threading.Lock()
        self.projeto = None
        self.estado = None
        self._carregar()

    # -- persistencia ---------------------------------------------------------
    def _caminho(self, nome):
        return os.path.join(self.repo.pasta(self.pid), nome)

    def _carregar(self):
        est = _ler_json(self._caminho("sessao.json"))
        if est and est.get("aberta"):
            try:
                self.projeto = self.repo.carregar(self.pid, est.get("versao"))
                self.estado = est
                self.registrar("sessao", "reidratada", origem="servidor")
                return
            except ErroApresentacao:
                pass
        self.estado = None

    def _salvar(self):
        if self.estado is not None:
            _escrever_json(self._caminho("sessao.json"), self.estado)

    def registrar(self, subsistema, acao, origem="painel", resultado=None, antes=None, depois=None,
                  latencia_ms=None, cue=None, go_id=None, detalhe=None):
        est = self.estado or {}
        pos = None
        rel = (est.get("playback") or {}).get("relato") or {}
        if rel.get("pos") is not None:
            pos = round(float(rel["pos"]), 2)
        linha = {"em": agora_iso(), "t": round(self._agora(), 3), "sessao": est.get("id"),
                 "versao": est.get("versao"), "modo": est.get("modo"),
                 "cue": cue if cue is not None else self._cue_id(est.get("atual")),
                 "pos_audio": pos, "asset": rel.get("asset"), "origem": str(origem)[:80], "subsistema": subsistema,
                 "acao": acao, "antes": antes, "depois": depois, "resultado": resultado, "latencia_ms": latencia_ms,
                 "go_id": go_id, "detalhe": detalhe}
        with self._log_tranca:
            with open(self._caminho("log.jsonl"), "a", encoding="utf-8") as arq:
                arq.write(json.dumps(linha, ensure_ascii=False) + "\n")
        return linha

    def log(self, limite=None):
        try:
            with open(self._caminho("log.jsonl"), encoding="utf-8") as arq:
                linhas = [json.loads(x) for x in arq if x.strip()]
        except (OSError, ValueError):
            return []
        return linhas[-limite:] if limite else linhas

    # -- ajudantes --------------------------------------------------------------
    def _cue_id(self, idx):
        try:
            return self.projeto["cues"][idx]["id"] if idx is not None and self.projeto else None
        except (IndexError, KeyError, TypeError):
            return None

    def _indice(self, cue_id):
        for i, c in enumerate(self.projeto["cues"]):
            if c["id"] == str(cue_id):
                return i
        raise ErroApresentacao("cue {} não existe".format(cue_id), 404)

    def _exigir_aberta(self):
        if not self.estado or not self.estado.get("aberta"):
            raise ErroApresentacao("nenhuma sessão aberta", 409)

    def _exigir_operador(self, operador_id):
        op = self.estado.get("operador") or {}
        if not op.get("id"):
            raise ErroApresentacao("ninguém está operando: toque em Assumir", 423)
        if op["id"] != operador_id:
            raise ErroApresentacao("outro aparelho está operando ({})".format(op.get("nome")), 423,
                                   operador=op.get("nome"))
        op["visto_em"] = self._agora()

    def _adaptadores(self):
        return self._adaptadores_fn(self.estado["modo"])

    def _alvo(self):
        """O que o GO executa agora: a selecionada, ou a proxima."""
        est = self.estado
        if est.get("selecionada") is not None:
            return est["selecionada"]
        return est.get("proxima")

    def _tocando(self):
        rel = (self.estado.get("playback") or {}).get("relato") or {}
        fresco = rel.get("recebido_em") and self._agora() - rel["recebido_em"] < TOCADOR_SEM_SINAL_S
        return bool(fresco and rel.get("estado") in ("tocando", "pausado", "parando"))

    def tocador_online(self):
        rel = (self.estado.get("playback") or {}).get("relato") or {}
        return bool(rel.get("recebido_em") and self._agora() - rel["recebido_em"] < TOCADOR_SEM_SINAL_S)

    def midia_pronta(self, asset_id):
        """(pronta, motivo). Pronta = arquivo presente E carregado no tocador."""
        a = (self.projeto.get("assets") or {}).get(asset_id)
        if a is None:
            return False, "mídia {} não existe no projeto".format(asset_id)
        if a.get("estado") != "presente":
            return False, "mídia {} ({}) {}".format(asset_id, a.get("rotulo"), a.get("estado").replace("_", " "))
        if not self.tocador_online():
            return False, "tocador sem sinal: abra /apresentacao/tocador no PC ligado ao som"
        rel = self.estado["playback"]["relato"]
        if asset_id not in (rel.get("prontos") or []):
            erro = (rel.get("erros") or {}).get(asset_id)
            return False, "mídia {} não carregou no tocador{}".format(asset_id, ": " + erro if erro else "")
        return True, None

    # -- abrir / encerrar ---------------------------------------------------------
    def abrir(self, versao=None, modo="simulacao", autor="painel"):
        if modo not in MODOS:
            raise ErroApresentacao("modo inválido")
        with self._tranca:
            if self.estado and self.estado.get("aberta"):
                raise ErroApresentacao("já há uma sessão aberta: encerre antes", 409)
            projeto = self.repo.carregar(self.pid, versao)
            erros = validar(projeto)
            if erros:
                raise ErroApresentacao("o projeto tem referências quebradas: " + "; ".join(erros[:3]))
            self.projeto = projeto
            self.estado = {
                "id": "{}-{}".format(time.strftime("%Y%m%d-%H%M%S"), uuid.uuid4().hex[:4]),
                "aberta": True, "aberta_em": agora_iso(), "versao": projeto["versao"], "modo": modo,
                "atual": None, "selecionada": None, "proxima": 0,
                "execucao": None, "gos": {}, "operador": None,
                "playback": {"n": 0, "comando": None, "relato": {}, "tocador": None, "trim_db": 0.0},
                "ajustes": {"frente": 0, "fundo": 0, "escopo": "cena"}, "mics_override": {},
                "luz_logica": None, "movimento": None, "mics": {}, "marcas": {}, "capturas": [],
            }
            self._salvar()
            self.registrar("sessao", "aberta", origem=autor, depois={"modo": modo, "versao": projeto["versao"]})
            return self.retrato()

    def encerrar(self, autor="painel"):
        with self._tranca:
            self._exigir_aberta()
            self.estado["aberta"] = False
            self.estado["encerrada_em"] = agora_iso()
            self._salvar()
            self.registrar("sessao", "encerrada", origem=autor)
            # Log e sessao ficam no disco; uma nova sessao comeca outro arquivo de estado.
            os.replace(self._caminho("sessao.json"), self._caminho("sessao-{}.json".format(self.estado["id"])))
            self.estado = None

    def trocar_modo(self, modo, autor):
        with self._tranca:
            self._exigir_aberta()
            if modo not in MODOS:
                raise ErroApresentacao("modo inválido")
            antes = self.estado["modo"]
            self.estado["modo"] = modo
            self._salvar()
            self.registrar("sessao", "modo", origem=autor, antes=antes, depois=modo)
            return self.retrato()

    # -- operador ---------------------------------------------------------------
    def assumir(self, operador_id, nome, forcar=False):
        with self._tranca:
            self._exigir_aberta()
            op = self.estado.get("operador") or {}
            livre = not op.get("id") or self._agora() - (op.get("visto_em") or 0) > OPERADOR_SEM_SINAL_S
            if op.get("id") and op["id"] != operador_id and not livre and not forcar:
                raise ErroApresentacao("{} está operando. Tomar o controle?".format(op.get("nome")), 409,
                                       precisa_forcar=True)
            antes = op.get("nome")
            self.estado["operador"] = {"id": str(operador_id)[:64], "nome": str(nome)[:80], "desde": agora_iso(),
                                       "visto_em": self._agora()}
            self._salvar()
            self.registrar("operador", "assumiu", origem=nome, antes=antes, depois=nome)
            return self.retrato()

    def sinal_do_operador(self, operador_id):
        with self._tranca:
            op = (self.estado or {}).get("operador") or {}
            if op.get("id") == operador_id:
                op["visto_em"] = self._agora()

    # -- selecao (nunca executa) ------------------------------------------------
    def selecionar(self, cue_id, operador_id, autor):
        with self._tranca:
            self._exigir_aberta()
            self._exigir_operador(operador_id)
            idx = None if cue_id in (None, "") else self._indice(cue_id)
            if idx is not None and idx == self.estado.get("proxima"):
                idx = None
            antes = self._cue_id(self.estado.get("selecionada"))
            self.estado["selecionada"] = idx
            self._salvar()
            self.registrar("roteiro", "selecionou", origem=autor, antes=antes, depois=self._cue_id(idx))
            return self.retrato()

    def requisitos(self, idx=None):
        """O que o GO do alvo pede ANTES de executar."""
        est = self.estado
        idx = self._alvo() if idx is None else idx
        if idx is None or idx >= len(self.projeto["cues"]):
            return {"alvo": None, "fim": True}
        cue = self.projeto["cues"][idx]
        salto = est.get("selecionada") is not None
        audio = cue["audio"]
        midia = None
        if audio["acao"] == "start":
            pronta, motivo = self.midia_pronta(audio["asset"])
            if not pronta:
                midia = {"asset": audio["asset"], "motivo": motivo}
        decidir_audio = salto and self._tocando() and audio["acao"] in ("manter", "hold_end")
        movimento = None
        if cue.get("movimento"):
            movimento = self._situacao_movimento(self.projeto["movimentos"][cue["movimento"]])
        # Transmissao/gravacao nunca sai por um toque so: pede a confirmacao do
        # operador (decisoes.confirmado). No Treino nada vai ao OBS, entao nao pede.
        confirmar_tx = bool(cue.get("transmissao")) and est["modo"] != "simulacao"
        return {"alvo": cue["id"], "indice": idx, "confirmacoes": cue["confirmacoes"], "salto": salto,
                "midia_indisponivel": midia, "decidir_audio_ativo": decidir_audio, "movimento": movimento,
                "transmissao": cue.get("transmissao"), "confirmar_transmissao": confirmar_tx,
                "fim": False}

    def _situacao_movimento(self, mov):
        if self.estado["modo"] == "simulacao":
            return {"id": mov["id"], "liberado": False, "motivo": "ensaio sem equipamento"}
        if not mov.get("aprovado") or not mov.get("modo_ponte"):
            return {"id": mov["id"], "liberado": False, "motivo": "sem trajetória aprovada pela equipe técnica"}
        return {"id": mov["id"], "liberado": True, "motivo": None}

    # -- GO -----------------------------------------------------------------------
    def go(self, go_id, alvo, operador_id, autor, decisoes=None):
        """Executa o pacote do alvo. Idempotente por `go_id`."""
        decisoes = decisoes or {}
        go_id = str(go_id or "").strip()[:64]
        if not go_id:
            raise ErroApresentacao("GO sem identificador")
        with self._tranca:
            self._exigir_aberta()
            visto = self.estado["gos"].get(go_id)
            if visto is not None:
                return dict(visto, duplicado=True)
        if not self._tranca_go.acquire(blocking=False):
            raise ErroApresentacao("um GO ainda está executando: nada foi enfileirado", 409, ocupado=True)
        try:
            with self._tranca:
                visto = self.estado["gos"].get(go_id)
                if visto is not None:
                    return dict(visto, duplicado=True)
                self._exigir_operador(operador_id)
                idx = self._alvo()
                if idx is None or idx >= len(self.projeto["cues"]):
                    raise ErroApresentacao("o roteiro acabou", 409)
                cue = self.projeto["cues"][idx]
                if str(alvo) != cue["id"]:
                    raise ErroApresentacao("o próximo mudou para {}: confira e toque GO de novo".format(cue["id"]),
                                           409, alvo=cue["id"])
                req = self.requisitos(idx)
                # O GO muda a cena direto (13/12/2026): os lembretes do roteiro
                # ("Microfone entregue") sao so texto no cartao, e o audio
                # que nao esta pronto e pulado sem perguntar, sem nunca tocar
                # outro arquivo no lugar. So pergunta o que nao tem resposta
                # certa: num salto com audio tocando, manter ou parar.
                faltam = {}
                if req["decidir_audio_ativo"] and decisoes.get("audio_ativo") not in ("manter", "parar"):
                    faltam["decidir_audio_ativo"] = True
                if req.get("confirmar_transmissao") and not decisoes.get("confirmado"):
                    faltam["confirmar_transmissao"] = cue["transmissao"]
                if faltam:
                    raise ErroApresentacao("confirme antes do GO", 428, requisitos=faltam)
                atual_antes = self._cue_id(self.estado.get("atual"))
                salto = req["salto"]
                self.estado["execucao"] = {"go_id": go_id, "cue": cue["id"], "inicio": agora_iso(), "estado": "executando"}
                self._salvar()
                # O pacote roda com a trava: quem le o retrato espera o GO
                # acabar e nunca ve meio estado.
                inicio = time.monotonic()
                resultados = self._executar_pacote(cue, idx, salto, decisoes, go_id, autor)
                estados = [r.get("estado") for r in resultados.values()]
                geral = "erro" if "erro" in estados else ("parcial" if any(
                    e in ("bloqueado", "pendente", "manual", "orientacao", "pulado") for e in estados) else "ok")
                self.estado["atual"] = idx
                self.estado["selecionada"] = None
                self.estado["proxima"] = idx + 1
                if self.estado["ajustes"].get("escopo") != "global":
                    self.estado["ajustes"].update({"frente": 0, "fundo": 0})
                resposta = {"go_id": go_id, "cue": cue["id"], "estado": geral, "resultados": resultados,
                            "latencia_ms": int((time.monotonic() - inicio) * 1000), "em": agora_iso(),
                            "salto": salto}
                self.estado["execucao"] = dict(resposta, fim=agora_iso())
                self.estado["gos"][go_id] = resposta
                if len(self.estado["gos"]) > 300:
                    for k in list(self.estado["gos"])[:-300]:
                        del self.estado["gos"][k]
                self._salvar()
                self.registrar("go", "executou", origem=autor, antes=atual_antes, depois=cue["id"], resultado=geral,
                               latencia_ms=resposta["latencia_ms"], cue=cue["id"], go_id=go_id,
                               detalhe={"salto": salto, "decisoes": decisoes})
                return dict(resposta, duplicado=False)
        finally:
            self._tranca_go.release()

    def _executar_pacote(self, cue, idx, salto, decisoes, go_id, autor):
        ad = self._adaptadores()
        ctx = {"go_id": go_id, "cue": cue["id"], "modo": self.estado["modo"], "autor": autor}
        res = {}

        def passo(nome, fn):
            t0 = time.monotonic()
            try:
                r = fn() or {"estado": "ok"}
            except Exception as erro:          # uma parte nao derruba as outras
                r = {"estado": "erro", "detalhe": str(erro)[:200]}
            r["ms"] = int((time.monotonic() - t0) * 1000)
            res[nome] = r
            self.registrar(nome, cue["id"], origem=autor, resultado=r.get("estado"), detalhe=r.get("detalhe"),
                           latencia_ms=r["ms"], cue=cue["id"], go_id=go_id, antes=r.get("antes"), depois=r.get("depois"))

        # 1. movimento: cancela o que estava andando antes de mudar a luz
        mov = self.projeto["movimentos"].get(cue["movimento"]) if cue.get("movimento") else None
        anterior = self.estado.get("movimento")

        def fazer_movimento():
            sit = self._situacao_movimento(mov) if mov is not None else None
            # Sem movimento liberado nesta cena, PARA o que estiver andando,
            # mesmo sem "anterior" do teatro: um movimento do culto deixado
            # ligado (batida, onda, ate o estrobo) pulsaria as barras e a
            # cortina por cima das cenas e a luz "piscaria" (13/12/2026).
            if mov is None and not cue.get("look") and (self.estado.get("luz_logica") or {}).get("painel"):
                # Cena so de audio depois de uma cena do painel: o movimento
                # dela (o pendulo, por exemplo) continua.
                return {"estado": "ok", "detalhe": "mantém o movimento da cena do painel"}
            if mov is None or not sit["liberado"] or (anterior and anterior.get("id") != mov["id"]):
                ad.parar_movimento(ctx)
            if mov is None:
                self.estado["movimento"] = None
                return {"estado": "ok", "detalhe": "sem movimento (o do culto fica parado)"}
            if not sit["liberado"]:
                self.estado["movimento"] = None
                return {"estado": "bloqueado", "detalhe": "{}: {}. Fallback: {}".format(
                    mov["id"], sit["motivo"], mov.get("fallback") or "fachos estáticos")}
            r = ad.movimento(mov, ctx)
            if r.get("estado") in ("enviado", "ok"):
                self.estado["movimento"] = {"id": mov["id"], "desde": agora_iso()}
            return r
        passo("movimento", fazer_movimento)

        # 2. luz: estado completo do teatro (look + override da cue + ajustes)
        def fazer_luz():
            if not cue.get("look"):
                # Cena sem look: a luz fica como esta (nada e escrito, nem o beam).
                return {"estado": "ok", "detalhe": "manter a luz como está",
                        "antes": (self.estado.get("luz_logica") or {}).get("look"), "depois": None}
            look = copy.deepcopy(self.projeto["looks"][cue["look"]])
            if look.get("painel"):
                antes = (self.estado.get("luz_logica") or {}).get("look")
                r = self._luz_do_painel(ad, look, cue["look"], cue["id"], ctx)
                r.setdefault("antes", antes)
                r.setdefault("depois", cue["look"])
                return r
            ov = cue.get("override_luz") or {}
            for zona in luz.ZONAS:
                if zona in ov:
                    look.setdefault("zonas", {})[zona] = ov[zona]
            if ov.get("fade_s") is not None:
                look["fade_s"] = ov["fade_s"]
            pl = luz.plano(look, self._grupos_fn(), self.projeto.get("mapeamento"), self.estado["ajustes"],
                           self.projeto.get("patch"))
            antes = (self.estado.get("luz_logica") or {}).get("look")
            self.estado["luz_logica"] = {"look": cue["look"], "cue": cue["id"], "itens": pl["itens"],
                                         "fade_s": pl["fade_s"], "canais": len(pl["canais"])}
            r = ad.luz(pl, ctx)
            r.setdefault("antes", antes)
            r.setdefault("depois", cue["look"])
            pend = [i["nome"] for i in pl["itens"] if i["estado"] == "pendente"]
            if pend and r.get("estado") in ("enviado", "simulado"):
                r["detalhe"] = (r.get("detalhe") or "") + "; sem mapa: " + ", ".join(pend[:4])
            return self._com_beam(ad, look, r, ctx)
        passo("luz", fazer_luz)

        # 3. audio
        passo("audio", lambda: self._audio_do_go(cue, salto, decisoes, autor))

        # 4. microfones do teatro: estado explicito so dos mapeados
        def fazer_mics():
            desejado = {}
            for m in self.projeto.get("mics") or []:
                aberto = m["id"] in cue["mics_abertos"]
                if self.estado["mics_override"].get(str(m["id"])) == "mudo":
                    aberto = False
                desejado[m["id"]] = aberto
            antes = dict(self.estado.get("mics") or {})
            r = ad.mics(desejado, (self.projeto.get("mapeamento") or {}).get("mics"), ctx)
            self.estado["mics"] = {str(k): v for k, v in desejado.items()}
            r.setdefault("antes", antes)
            r.setdefault("depois", self.estado["mics"])
            return r
        passo("microfones", fazer_mics)

        # 5. projecao
        def fazer_projecao():
            if cue["projecao"] == TELA_PRETA:
                return ad.projecao(TELA_PRETA, {"tela_preta": True}, ctx)
            if cue["projecao"] == TIRAR:
                return ad.projecao(TIRAR, {"tirar": True}, ctx)
            acao = ((self.projeto.get("mapeamento") or {}).get("projecao") or {}).get(cue["projecao"])
            if not acao and cue["projecao"] != "manter" and self._achar_projecao:
                # Ninguem escolheu na area tecnica: o arquivo de mesmo nome.
                try:
                    acao = self._achar_projecao(cue["projecao"])
                except Exception:
                    acao = None
            return ad.projecao(cue["projecao"], acao, ctx)
        passo("projecao", fazer_projecao)

        # 6. luzes do templo, mesa de som e transmissao: so se a cena pedir. Ficam
        # por ultimo porque falam com a rede/OBS (podem demorar) e nao devem
        # atrasar o audio. No Treino so se anota: o adaptador nem e chamado.
        treino = self.estado["modo"] == "simulacao"

        def externo(metodo, argumento, resumo):
            def fazer():
                if treino:
                    return {"estado": "simulado", "detalhe": resumo(argumento, simulado=True)}
                fn = getattr(ad, metodo, None)
                if fn is None:
                    return {"estado": "pendente", "detalhe": "esta Ponte ainda não liga essa parte ao equipamento"}
                return fn(argumento, ctx)
            return fazer
        if cue.get("templo"):
            passo("templo", externo("templo", dict(cue["templo"]), resumo_templo))
        if cue.get("mesa"):
            passo("mesa", externo("mesa", list(cue["mesa"]), resumo_mesa))
        if cue.get("transmissao"):
            passo("transmissao", externo("transmissao", cue["transmissao"], resumo_transmissao))
        return res

    def _audio_do_go(self, cue, salto, decisoes, autor):
        a = cue["audio"]
        pb = self.estado["playback"]
        if salto and decisoes.get("audio_ativo") == "parar" and a["acao"] in ("manter", "hold_end"):
            self._comandar("fade_parar", autor, fade_s=self.projeto["audio"].get("fade_parada_s", FADE_PARADA_S))
            return {"estado": "ok", "detalhe": "salto: áudio em andamento parado com fade (decisão do operador)"}
        if a["acao"] == "manter":
            return {"estado": "ok", "detalhe": "mantém a reprodução atual"}
        if a["acao"] == "hold_end":
            return {"estado": "ok", "detalhe": "deixa {} terminar; nada reinicia".format(a["asset"])}
        if a["acao"] == "stop":
            if not self._tocando():
                return {"estado": "ok", "detalhe": "nada tocando"}
            self._comandar("parar", autor)
            return {"estado": "enviado", "detalhe": "parar"}
        if a["acao"] == "fade_stop":
            if not self._tocando():
                return {"estado": "ok", "detalhe": "nada tocando"}
            self._comandar("fade_parar", autor, fade_s=self.projeto["audio"].get("fade_parada_s", FADE_PARADA_S))
            return {"estado": "enviado", "detalhe": "parar com fade"}
        pronta, motivo = self.midia_pronta(a["asset"])
        if not pronta:
            # Nunca toca outro arquivo no lugar: a cena segue sem audio.
            if self._tocando():
                self._comandar("fade_parar", autor, fade_s=FADE_PARADA_S)
            return {"estado": "pulado", "detalhe": "sem áudio: " + str(motivo)}
        self._comandar("tocar", autor, asset=a["asset"], pos=0.0, ganho_db=float(a.get("ganho_db") or 0.0))
        return {"estado": "enviado", "detalhe": "tocar {} do início".format(a["asset"]),
                "antes": pb["relato"].get("asset"), "depois": a["asset"]}

    # -- reproducao -----------------------------------------------------------------
    def _comandar(self, acao, autor, **campos):
        pb = self.estado["playback"]
        pb["n"] = int(pb.get("n") or 0) + 1
        pb["comando"] = dict(campos, n=pb["n"], acao=acao, em=agora_iso(), trim_db=pb.get("trim_db", 0.0))
        self._salvar()
        self.registrar("audio", "comando:" + acao, origem=autor, depois=campos or None)
        return pb["comando"]

    def audio(self, acao, operador_id, autor, **campos):
        """Botoes do painel: pausar, retomar, parar (fade), ir_para, volume."""
        with self._tranca:
            self._exigir_aberta()
            self._exigir_operador(operador_id)
            pb = self.estado["playback"]
            if acao == "volume":
                antes = pb.get("trim_db", 0.0)
                pb["trim_db"] = max(-24.0, min(6.0, float(campos.get("trim_db") or 0)))
                self._comandar("volume", autor, trim_db=pb["trim_db"])
                self.registrar("audio", "trim", origem=autor, antes=antes, depois=pb["trim_db"])
                return self.retrato()
            if acao in ("pausar", "retomar", "parar", "fade_parar"):
                if not self._tocando():
                    raise ErroApresentacao("nada tocando", 409)
                extra = {"fade_s": self.projeto["audio"].get("fade_parada_s", FADE_PARADA_S)} if acao == "fade_parar" else {}
                self._comandar(acao, autor, **extra)
                return self.retrato()
            if acao == "ir_para":
                if not self._tocando():
                    raise ErroApresentacao("nada tocando", 409)
                rel = pb["relato"]
                pos = float(campos.get("pos")) if campos.get("pos") is not None else \
                    float(rel.get("pos") or 0) + float(campos.get("delta") or 0)
                pos = max(0.0, min(float(rel.get("dur") or pos), pos))
                self._comandar("ir_para", autor, pos=round(pos, 2))
                # Saltar no audio nao dispara evento atrasado: so avisa.
                self.estado["recompor_luz"] = True
                self._salvar()
                return self.retrato()
            raise ErroApresentacao("ação de áudio desconhecida")

    def comando_do_tocador(self, tocador_id, nome):
        """O que o tocador deve fazer agora + o que carregar antes."""
        with self._tranca:
            if not self.estado or not self.estado.get("aberta"):
                return {"aberta": False}
            pb = self.estado["playback"]
            toc = pb.get("tocador") or {}
            ativo = not toc.get("id") or toc["id"] == tocador_id or \
                self._agora() - (pb["relato"].get("recebido_em") or 0) > TOCADOR_SEM_SINAL_S * 3
            if ativo and toc.get("id") != tocador_id:
                pb["tocador"] = {"id": str(tocador_id)[:64], "nome": str(nome)[:80], "desde": agora_iso()}
                self._salvar()
                self.registrar("tocador", "assumiu", origem=nome)
            assets = []
            for a in self.projeto["assets"].values():
                if a.get("estado") == "presente":
                    assets.append({"id": a["id"], "rotulo": a.get("rotulo"), "duracao_s": a.get("duracao_s")})
            return {"aberta": True, "ativo": ativo, "tocador": pb.get("tocador"), "comando": pb.get("comando"),
                    "assets": assets, "nivel_ensaio_db": self.projeto["audio"].get("nivel_ensaio_db", -6.0),
                    "trim_db": pb.get("trim_db", 0.0), "modo": self.estado["modo"]}

    def relato_do_tocador(self, tocador_id, dados):
        with self._tranca:
            if not self.estado or not self.estado.get("aberta"):
                return {"aberta": False}
            pb = self.estado["playback"]
            if (pb.get("tocador") or {}).get("id") != tocador_id:
                raise ErroApresentacao("outro tocador está ativo", 409)
            antes = (pb.get("relato") or {}).get("estado")
            rel = {"estado": str(dados.get("estado") or "parado")[:20], "asset": dados.get("asset"),
                   "pos": _num(dados.get("pos")), "dur": _num(dados.get("dur")),
                   "n_aplicado": dados.get("n_aplicado"),
                   "prontos": [str(x) for x in dados.get("prontos") or []][:50],
                   "erros": {str(k): str(v)[:120] for k, v in (dados.get("erros") or {}).items()},
                   "recebido_em": self._agora()}
            pb["relato"] = rel
            if antes != rel["estado"]:
                self.registrar("audio", "tocador:" + rel["estado"], origem="tocador", antes=antes, depois=rel["estado"])
                self._salvar()
            return {"ok": True}

    # -- ajustes rapidos ----------------------------------------------------------
    def ajuste(self, campos, operador_id, autor):
        with self._tranca:
            self._exigir_aberta()
            self._exigir_operador(operador_id)
            aj = self.estado["ajustes"]
            antes = dict(aj)
            for chave in ("frente", "fundo"):
                if chave in campos:
                    aj[chave] = max(-100, min(50, int(campos[chave])))
            if campos.get("escopo") in ("cena", "global"):
                aj["escopo"] = campos["escopo"]
            if "mic" in campos:
                mic = str(campos["mic"])
                if mic not in {str(m["id"]) for m in self.projeto.get("mics") or []}:
                    raise ErroApresentacao("microfone do teatro desconhecido")
                if campos.get("mudo"):
                    self.estado["mics_override"][mic] = "mudo"
                else:
                    self.estado["mics_override"].pop(mic, None)
            self._salvar()
            self.registrar("ajuste", "ajuste_rapido", origem=autor, antes=antes, depois=dict(aj, mics=self.estado["mics_override"]))
            return self.retrato()

    def _luz_do_painel(self, ad, look, look_id, cue_id, ctx):
        """Look que aponta para uma cena do painel: a cena entra inteira (o
        plano logico de barras/cortina/zonas nao roda)."""
        nome = str(look.get("painel"))
        fn = getattr(ad, "cena_do_painel", None)
        if fn is None:
            r = {"estado": "pendente", "detalhe": "esta Ponte ainda não aplica cena do painel no teatro"}
        else:
            r = fn(nome, ctx) or {"estado": "ok"}
        saiu = r.get("estado") in ("enviado", "simulado", "ok")
        item = {"area": "painel", "nome": "Cena do painel", "pedido": nome, "estado": "executavel" if saiu else "pendente"}
        if not saiu:
            item["motivo"] = r.get("detalhe")
        self.estado["luz_logica"] = {"look": look_id, "cue": cue_id, "itens": [item], "fade_s": 0, "canais": 0, "painel": nome}
        return r

    @staticmethod
    def _com_beam(ad, look, r, ctx):
        """O beam da cena vai junto com a luz dela; cena sem beam FECHA o beam.
        Fora do fade de proposito: ele fecha, anda no escuro e abre no lugar."""
        pedido = look.get("beam")
        rb = ad.beam(pedido, ctx)
        if pedido:
            r["detalhe"] = (r.get("detalhe") or "") + "; " + rb["detalhe"]
        return r

    def reaplicar_luz(self, operador_id, autor, motivo="ajuste"):
        """Recompoe a luz da cue atual (look + ajustes). Nao mexe em audio,
        microfone nem projecao: e a recomposicao explicita depois de um salto."""
        with self._tranca:
            self._exigir_aberta()
            self._exigir_operador(operador_id)
            idx = self.estado.get("atual")
            if idx is None:
                raise ErroApresentacao("nenhuma cue executada ainda", 409)
            cue = self.projeto["cues"][idx]
            # Cena sem look mantem a luz de antes: recompoe a ultima que tinha look.
            vigente = _cue_com_look(self.projeto["cues"], idx)
            if vigente is None:
                raise ErroApresentacao("nenhuma cena até aqui define a luz", 409)
            look = copy.deepcopy(self.projeto["looks"][vigente["look"]])
            if look.get("painel"):
                ctx = {"cue": cue["id"], "modo": self.estado["modo"], "autor": autor}
                r = self._luz_do_painel(self._adaptadores(), look, vigente["look"], cue["id"], ctx)
                self.estado["recompor_luz"] = False
                self._salvar()
                self.registrar("luz", "recompor:" + motivo, origem=autor, resultado=r.get("estado"), detalhe=r.get("detalhe"))
                return dict(self.retrato(), resultado=r)
            ov = vigente.get("override_luz") or {}
            for zona in luz.ZONAS:
                if zona in ov:
                    look.setdefault("zonas", {})[zona] = ov[zona]
            look["fade_s"] = min(float(look.get("fade_s") or 0), 1.0)
            pl = luz.plano(look, self._grupos_fn(), self.projeto.get("mapeamento"), self.estado["ajustes"],
                           self.projeto.get("patch"))
            ctx = {"cue": cue["id"], "modo": self.estado["modo"], "autor": autor}
            r = self._com_beam(self._adaptadores(), look, self._adaptadores().luz(pl, ctx), ctx)
            self.estado["recompor_luz"] = False
            self.estado["luz_logica"] = {"look": vigente["look"], "cue": cue["id"], "itens": pl["itens"],
                                         "fade_s": pl["fade_s"], "canais": len(pl["canais"])}
            self._salvar()
            self.registrar("luz", "recompor:" + motivo, origem=autor, resultado=r.get("estado"), detalhe=r.get("detalhe"))
            return dict(self.retrato(), resultado=r)

    def parar_movimento(self, operador_id, autor):
        with self._tranca:
            self._exigir_aberta()
            self._exigir_operador(operador_id)
            r = self._adaptadores().parar_movimento({"modo": self.estado["modo"], "autor": autor})
            self._adaptadores().beam_parar()
            antes = self.estado.get("movimento")
            self.estado["movimento"] = None
            self._salvar()
            self.registrar("movimento", "parar", origem=autor, antes=antes, resultado=r.get("estado"), detalhe=r.get("detalhe"))
            return dict(self.retrato(), resultado=r)

    def ambiente_seguro(self, operador_id, autor):
        """Para movimentos e esmaecimentos e aplica a cena segura aprovada.
        Nao mexe em PA, microfones, transmissao nem emergencia."""
        with self._tranca:
            self._exigir_aberta()
            self._exigir_operador(operador_id)
            ad = self._adaptadores()
            ctx = {"modo": self.estado["modo"], "autor": autor}
            ad.parar_esmaecimento()
            r_mov = ad.parar_movimento(ctx)
            r_luz = ad.cena_segura((self.projeto.get("mapeamento") or {}).get("cena_segura"), ctx)
            self.estado["movimento"] = None
            self.estado["seguro"] = {"em": agora_iso(), "luz": r_luz, "movimento": r_mov}
            self._salvar()
            self.registrar("seguranca", "ambiente_seguro", origem=autor, resultado=r_luz.get("estado"),
                           detalhe={"luz": r_luz, "movimento": r_mov})
            return dict(self.retrato(), resultado={"luz": r_luz, "movimento": r_mov})

    def marcar(self, cue_id, operador_id, autor):
        """Ensaio: grava a posicao atual do audio como ponto da subcue (rascunho)."""
        with self._tranca:
            self._exigir_aberta()
            self._exigir_operador(operador_id)
            idx = self._indice(cue_id)
            rel = self.estado["playback"]["relato"]
            if rel.get("pos") is None or not self._tocando():
                raise ErroApresentacao("nada tocando para marcar", 409)
            self.estado["marcas"][self.projeto["cues"][idx]["id"]] = {"pos": rel["pos"], "asset": rel.get("asset"),
                                                                       "em": agora_iso()}
            self._salvar()
            self.registrar("ensaio", "marcou", origem=autor, cue=cue_id, depois=rel["pos"])
            return self.retrato()

    def capturar(self, operador_id, autor):
        """Guarda a luz atual (look + ajustes) como RASCUNHO. Nunca muda a
        versao aprovada: o tecnico leva para o projeto se quiser."""
        with self._tranca:
            self._exigir_aberta()
            self._exigir_operador(operador_id)
            idx = self.estado.get("atual")
            if idx is None:
                raise ErroApresentacao("nenhuma cue executada ainda", 409)
            cue = self.projeto["cues"][idx]
            cap = {"cue": cue["id"], "look": cue["look"], "ajustes": dict(self.estado["ajustes"]), "em": agora_iso(),
                   "autor": autor}
            self.estado["capturas"].append(cap)
            self._salvar()
            self.registrar("ensaio", "capturou_look", origem=autor, depois=cap)
            return self.retrato()

    # -- modo Editar -------------------------------------------------------------------
    def exigir_edicao(self, operador_id):
        """Editar: sessao aberta, quem assumiu, e nunca ao vivo."""
        self._exigir_aberta()
        if self.estado["modo"] == "ao_vivo":
            raise ErroApresentacao("ao vivo não se edita: só a versão aprovada roda", 423)
        self._exigir_operador(operador_id)

    def usar_projeto(self, projeto, operador_id, autor, detalhe=None):
        """Simulacao e ensaio seguem o rascunho: a edicao vale do proximo GO.
        Os indices sao refeitos pelos ids (a ordem pode ter mudado)."""
        with self._tranca:
            self.exigir_edicao(operador_id)
            erros = validar(projeto)
            if erros:
                raise ErroApresentacao("; ".join(erros[:3]))
            ids_novos = [c["id"] for c in projeto["cues"]]
            atual_id = self._cue_id(self.estado.get("atual"))
            sel_id = self._cue_id(self.estado.get("selecionada"))
            prox_id = self._cue_id(self.estado.get("proxima"))
            prox_no_lugar = None
            if atual_id and atual_id not in ids_novos:
                # Fora do ao vivo (que nao se edita) a cena que foi a ultima do GO
                # pode sair: a luz fica como esta e o proximo GO e a que ficou no
                # lugar dela.
                antigos = [c["id"] for c in self.projeto.get("cues") or []]
                pos = antigos.index(atual_id) if atual_id in antigos else 0
                restantes = [i for i in antigos[pos + 1:] if i in ids_novos]
                prox_no_lugar = restantes[0] if restantes else None
                atual_id = None
            novo = copy.deepcopy(projeto)
            novo["versao"] = self.projeto.get("versao")
            novo["status"] = "rascunho"
            self.projeto = novo
            est = self.estado
            est["atual"] = ids_novos.index(atual_id) if atual_id else None
            est["selecionada"] = ids_novos.index(sel_id) if sel_id in ids_novos else None
            if est["atual"] is not None:
                est["proxima"] = est["atual"] + 1
            elif prox_no_lugar:
                est["proxima"] = ids_novos.index(prox_no_lugar)
            else:
                est["proxima"] = ids_novos.index(prox_id) if prox_id in ids_novos else 0
            if est["selecionada"] == est["proxima"]:
                est["selecionada"] = None
            est["segue_rascunho"] = True
            self._salvar()
            self.registrar("edicao", (detalhe or {}).get("op", "editar"), origem=autor, detalhe=detalhe)
            return self.retrato()

    def previa_luz(self, cue_id, mudancas, operador_id, autor):
        """Mostra no palco a luz que esta sendo montada, sem gravar. Passa pelo
        mesmo plano de luz (sem canais proibidos) e nunca liga movimento."""
        with self._tranca:
            self.exigir_edicao(operador_id)
            p = luz_da_cena(self.projeto, cue_id, mudancas)
            look = copy.deepcopy(p["looks"][look_propria_id(cue_id)])
            look["fade_s"] = 0.3
            pl = luz.plano(look, self._grupos_fn(), self.projeto.get("mapeamento"), None, self.projeto.get("patch"))
            ctx = {"cue": cue_id, "modo": self.estado["modo"], "autor": autor}
            r = self._com_beam(self._adaptadores(), look, self._adaptadores().luz(pl, ctx), ctx)
            self.estado["luz_previa"] = {"cue": cue_id, "em": agora_iso()}
            self.estado["recompor_luz"] = True
            self._salvar()
            self.registrar("luz", "previa", origem=autor, cue=cue_id, resultado=r.get("estado"), detalhe=r.get("detalhe"))
            return {"resultado": r, "itens": pl["itens"]}

    # -- retrato --------------------------------------------------------------------
    def retrato(self):
        with self._tranca:
            if not self.estado or not self.estado.get("aberta"):
                return {"aberta": False}
            est = copy.deepcopy(self.estado)
            pb = est["playback"]
            rel = pb.get("relato") or {}
            online = self.tocador_online()
            est["playback"] = {"comando": pb.get("comando"), "trim_db": pb.get("trim_db"),
                               "tocador": pb.get("tocador"), "online": online,
                               "estado": rel.get("estado") if online else "sem_sinal",
                               "asset": rel.get("asset"), "pos": rel.get("pos"), "dur": rel.get("dur"),
                               "prontos": rel.get("prontos") or [], "erros": rel.get("erros") or {}}
            est.pop("gos", None)
            cues = self.projeto["cues"]
            est["atual_id"] = self._cue_id(est["atual"])
            est["selecionada_id"] = self._cue_id(est["selecionada"])
            est["proxima_id"] = self._cue_id(est["proxima"])
            alvo = self._alvo()
            est["alvo_id"] = self._cue_id(alvo)
            est["requisitos"] = self.requisitos()
            # proximo ATO: a proxima cena principal depois da atual (subcues nao escondem o ato)
            prox_ato = None
            for i in range((est["atual"] if est["atual"] is not None else -1) + 1, len(cues)):
                if not cues[i]["subcue"]:
                    prox_ato = cues[i]["id"]
                    break
            est["proximo_ato_id"] = prox_ato
            if est.get("operador"):
                est["operador"].pop("id", None)
                est["operador"]["ativo"] = self._agora() - (self.estado["operador"].get("visto_em") or 0) < OPERADOR_SEM_SINAL_S
            if pb.get("tocador"):
                est["playback"]["tocador"] = {"nome": pb["tocador"].get("nome"), "desde": pb["tocador"].get("desde")}
            est["nome_modo"] = NOMES_MODOS.get(est["modo"])
            return est

    def eh_operador(self, operador_id):
        op = (self.estado or {}).get("operador") or {}
        return bool(op.get("id")) and op["id"] == operador_id


def _cue_com_look(cues, idx):
    """A cena em `idx` ou a mais proxima antes dela que define a luz (cena sem
    look mantem a luz de antes)."""
    for i in range(min(idx, len(cues) - 1), -1, -1):
        if cues[i].get("look"):
            return cues[i]
    return None


def _num(v):
    try:
        return round(float(v), 3)
    except (TypeError, ValueError):
        return None


def log_csv(linhas):
    import csv
    buf = io.StringIO()
    campos = ["em", "sessao", "versao", "modo", "cue", "pos_audio", "asset", "origem", "subsistema", "acao",
              "antes", "depois", "resultado", "latencia_ms", "go_id", "detalhe"]
    w = csv.DictWriter(buf, fieldnames=campos, extrasaction="ignore")
    w.writeheader()
    for l in linhas:
        w.writerow({k: (json.dumps(l.get(k), ensure_ascii=False) if isinstance(l.get(k), (dict, list)) else l.get(k))
                    for k in campos})
    return buf.getvalue()


def comparar(a, b):
    """Diferencas cue a cue (e looks) entre duas versoes."""
    dif = []
    ca = {c["id"]: c for c in a.get("cues") or []}
    cb = {c["id"]: c for c in b.get("cues") or []}
    for cid in list(ca) + [x for x in cb if x not in ca]:
        if cid not in cb:
            dif.append({"cue": cid, "mudou": "removida"})
        elif cid not in ca:
            dif.append({"cue": cid, "mudou": "nova"})
        else:
            campos = [k for k in set(ca[cid]) | set(cb[cid]) if ca[cid].get(k) != cb[cid].get(k)]
            if campos:
                dif.append({"cue": cid, "mudou": sorted(campos)})
    if [c["id"] for c in a.get("cues") or []] != [c["id"] for c in b.get("cues") or []]:
        dif.append({"cue": None, "mudou": "ordem"})
    for lid in set(a.get("looks") or {}) | set(b.get("looks") or {}):
        if (a.get("looks") or {}).get(lid) != (b.get("looks") or {}).get(lid):
            dif.append({"look": lid, "mudou": "valores"})
    # 20/12/2026: mudar so o mapeamento (canais dos microfones, teloes) nao
    # virava versao pelo Concluir, e a sessao seguia com o mapeamento velho.
    ma, mb = a.get("mapeamento") or {}, b.get("mapeamento") or {}
    for parte in sorted(set(ma) | set(mb)):
        if ma.get(parte) != mb.get(parte):
            dif.append({"mapeamento": parte, "mudou": "valores"})
    return dif


# -- edicao simples (tecnica) ------------------------------------------------

CAMPOS_EDITAVEIS = ("nome", "gatilho", "look", "movimento", "mics_abertos", "projecao", "confirmacoes", "observacao",
                    "templo", "mesa", "transmissao")


def editar_cue(projeto, cue_id, campos):
    p = copy.deepcopy(projeto)
    for c in p["cues"]:
        if c["id"] == cue_id:
            for k, v in (campos or {}).items():
                if k in CAMPOS_EDITAVEIS:
                    if k == "mics_abertos":
                        v = sorted({int(x) for x in v or [] if str(x).isdigit()})
                    if k == "confirmacoes":
                        v = [str(x).strip() for x in v or [] if str(x).strip()]
                    if k in ("movimento", "look"):
                        v = v or None
                    if k == "templo":
                        v = _normalizar_templo(v)
                    if k == "mesa":
                        v = _normalizar_mesa(v)
                    if k == "transmissao":
                        v = _normalizar_transmissao(v)
                    c[k] = v
                elif k == "audio":
                    c["audio"] = normalizar_audio(v)
                elif k == "fade_s":
                    ov = dict(c.get("override_luz") or {})
                    if v in (None, ""):
                        ov.pop("fade_s", None)
                    else:
                        ov["fade_s"] = max(0.0, min(30.0, float(v)))
                    c["override_luz"] = ov or None
            _exigir_confirmacao_transmissao(c)
            erros = validar(p)
            if erros:
                raise ErroApresentacao("; ".join(erros[:3]))
            return p
    raise ErroApresentacao("cue {} não existe".format(cue_id), 404)


def mover_cue(projeto, cue_id, direcao):
    p = copy.deepcopy(projeto)
    ids = [c["id"] for c in p["cues"]]
    if cue_id not in ids:
        raise ErroApresentacao("cue {} não existe".format(cue_id), 404)
    i = ids.index(cue_id)
    j = i + (-1 if direcao == "subir" else 1)
    if not 0 <= j < len(ids):
        return p
    p["cues"][i], p["cues"][j] = p["cues"][j], p["cues"][i]
    erros = validar(p)
    if erros:
        raise ErroApresentacao("; ".join(erros[:3]))
    return p


def duplicar_cue(projeto, cue_id):
    p = copy.deepcopy(projeto)
    ids = [c["id"] for c in p["cues"]]
    if cue_id not in ids:
        raise ErroApresentacao("cue {} não existe".format(cue_id), 404)
    i = ids.index(cue_id)
    nova = copy.deepcopy(p["cues"][i])
    n = 2
    while "{}b{}".format(cue_id, "" if n == 2 else n) in ids:
        n += 1
    nova["id"] = "{}b{}".format(cue_id, "" if n == 2 else n)
    nova["nome"] = nova["nome"] + " (cópia)"
    nova["transmissao"] = None      # a copia nunca repete iniciar/parar a transmissao
    p["cues"].insert(i + 1, nova)
    return p


# -- modo Editar (tela do GO) ---------------------------------------------------
# Cada funcao recebe o projeto e devolve uma copia editada; quem chama grava no
# rascunho. Nada aqui fala com equipamento.

ACOES_DO_PAINEL = ("manter", "start", "stop", "fade_stop")


def _pct_limitado(v):
    try:
        return max(0, min(100, int(round(float(v)))))
    except (TypeError, ValueError):
        raise ErroApresentacao("força inválida")


def _cue_de(p, cue_id):
    for c in p["cues"]:
        if c["id"] == str(cue_id):
            return c
    raise ErroApresentacao("cena {} não existe".format(cue_id), 404)


def look_propria_id(cue_id):
    return "{}-luz".format(cue_id)


def luz_da_cena(projeto, cue_id, mudancas):
    """Muda a luz de UMA cena. A look do pacote e compartilhada; na primeira
    mudanca a cena ganha uma look propria ("<cue>-luz"), copiada da atual, e
    as outras cenas ficam como estavam.

    mudancas: {"partir_de": look_id} | {"barras": {"rgbw": [r,g,b,w], "cor", "forca_pct"}}
              | {"cortina": pct} | {"zonas": {zona: pct}} | {"fade_s": s}
              | {"beam": {"efeito": id, "forca": pct} ou None}
    """
    p = copy.deepcopy(projeto)
    cue = _cue_de(p, cue_id)
    mudancas = mudancas or {}
    lid = look_propria_id(cue["id"])
    if not mudancas.get("partir_de") and not cue.get("look"):
        # Cena sem luz propria (mantinha a de antes): parte da luz que estava no ar.
        vigente = _cue_com_look(p["cues"], p["cues"].index(cue))
        base_id = vigente["look"] if vigente else None
    else:
        base_id = str(mudancas.get("partir_de") or cue["look"])
    if base_id is not None and base_id not in p["looks"]:
        raise ErroApresentacao("cena de luz {} não existe".format(base_id))
    if base_id is None:
        look = _look_em_branco(lid)
        look["origem"] = None
        look["nome"] = "Cena {} · {}".format(cue["id"], cue["nome"])
    elif mudancas.get("partir_de") or cue.get("look") != lid:
        look = copy.deepcopy(p["looks"][base_id])
        look["id"] = lid
        look["nome"] = "Cena {} · {}".format(cue["id"], cue["nome"])
        look["origem"] = base_id
    else:
        look = p["looks"][lid]
    _aplicar_mudancas_de_look(look, mudancas)
    p["looks"][lid] = look
    cue["look"] = lid
    cue["override_luz"] = None       # a look propria ja e o estado completo
    return p


def audio_da_cena(projeto, cue_id, acao, asset=None, ganho_db=None):
    p = copy.deepcopy(projeto)
    cue = _cue_de(p, cue_id)
    if acao not in ACOES_DO_PAINEL:
        raise ErroApresentacao("ação de áudio inválida")
    anterior = cue.get("audio") or {}
    if acao == "start":
        a = (p.get("assets") or {}).get(str(asset or ""))
        if a is None:
            raise ErroApresentacao("áudio {} não existe".format(asset))
        if a.get("estado") != "presente":
            raise ErroApresentacao("o arquivo de {} ainda não chegou".format(a.get("rotulo") or asset))
        novo = {"acao": "start", "asset": a["id"], "original": "start:" + a["id"]}
    elif acao == "manter":
        # "Continua o que esta tocando": uma subcue que deixava terminar continua assim
        novo = dict(anterior) if anterior.get("acao") in ("manter", "hold_end") else \
            {"acao": "manter", "asset": None, "original": "manter"}
    else:
        novo = {"acao": acao, "asset": None, "original": acao}
    g = anterior.get("ganho_db") if ganho_db is None else ganho_db
    if g not in (None, ""):
        novo["ganho_db"] = max(-12.0, min(6.0, float(g)))
    cue["audio"] = novo
    return p


def inserir_cue(projeto, depois_de):
    """Nova cena logo depois de `depois_de`, copiando-a (o que muda e pouco).
    O audio nao e copiado: copiar um "tocar" reiniciaria a musica."""
    p = copy.deepcopy(projeto)
    ids = [c["id"] for c in p["cues"]]
    if str(depois_de) not in ids:
        raise ErroApresentacao("cena {} não existe".format(depois_de), 404)
    i = ids.index(str(depois_de))
    base = p["cues"][i]
    raiz = base["pai"] or base["id"]
    n = 1
    while "{}.{}".format(raiz, n) in ids:
        n += 1
    nova = copy.deepcopy(base)
    nova.update({"id": "{}.{}".format(raiz, n), "nome": "Nova cena", "gatilho": "", "observacao": "",
                 "audio": {"acao": "manter", "asset": None, "original": "manter"}, "confirmacoes": [],
                 "subcue": base["subcue"], "timecode_s": None, "timecode_status": None})
    nova.update({"mesa": [], "transmissao": None})    # ações de equipamento nunca se copiam
    if nova["look"] and nova["look"] == look_propria_id(base["id"]):
        lid = look_propria_id(nova["id"])
        p["looks"][lid] = dict(copy.deepcopy(p["looks"][base["look"]]), id=lid)
        nova["look"] = lid
    p["cues"].insert(i + 1, nova)
    return p, nova["id"]


def excluir_cue(projeto, cue_id):
    p = copy.deepcopy(projeto)
    cue = _cue_de(p, cue_id)
    if len(p["cues"]) <= 1:
        raise ErroApresentacao("o roteiro precisa de pelo menos uma cena")
    partes = [c["id"] for c in p["cues"] if c.get("pai") == cue["id"] and c["id"] != cue["id"]]
    if partes:
        raise ErroApresentacao("a cena {} tem partes ({}): apague as partes antes".format(cue["id"], ", ".join(partes[:4])))
    p["cues"] = [c for c in p["cues"] if c["id"] != cue["id"]]
    lid = look_propria_id(cue["id"])
    if lid in p["looks"] and not any(c.get("look") == lid for c in p["cues"]):
        del p["looks"][lid]
    return p


def mover_cue_para(projeto, cue_id, posicao):
    p = copy.deepcopy(projeto)
    cue = _cue_de(p, cue_id)
    p["cues"] = [c for c in p["cues"] if c["id"] != cue["id"]]
    pos = max(0, min(len(p["cues"]), int(posicao)))
    p["cues"].insert(pos, cue)
    return p


CAMPOS_DO_PAINEL = ("nome", "gatilho", "look", "mics_abertos", "projecao", "confirmacoes", "templo", "mesa",
                    "transmissao")
# Nome de telao novo criado pelo construtor: entra no mapa sem arquivo (a area
# tecnica escolhe o video/imagem; sem escolha o GO avisa "trocar a mao").
_NOME_DE_TELAO = re.compile(r"^[a-z0-9][a-z0-9_\-]{0,39}$")


def aplicar_edicao(projeto, op, dados):
    """Uma edicao do painel -> (projeto novo, cue em foco)."""
    cue = str(dados.get("cue") or "")
    if op == "campos":
        campos = {k: v for k, v in (dados.get("campos") or {}).items() if k in CAMPOS_DO_PAINEL}
        if "look" in campos:
            # vazio = manter a luz de antes; senao precisa ser uma luz do projeto
            campos["look"] = str(campos["look"]).strip() if campos["look"] else None
            if campos["look"] and campos["look"] not in (projeto.get("looks") or {}):
                raise ErroApresentacao("essa luz não existe neste projeto")
        if "projecao" in campos:
            nome = str(campos["projecao"] or "manter").strip()
            mapa = ((projeto.get("mapeamento") or {}).get("projecao") or {})
            if nome not in FIXAS_DO_TELAO and nome not in mapa:
                if not _NOME_DE_TELAO.match(nome):
                    raise ErroApresentacao("nome de telão: use letras minúsculas, números, _ e -")
                projeto = copy.deepcopy(projeto)
                projeto.setdefault("mapeamento", {}).setdefault("projecao", {})[nome] = None
            campos["projecao"] = nome
        if "nome" in campos and not str(campos["nome"]).strip():
            raise ErroApresentacao("a cena precisa de um nome")
        return editar_cue(projeto, cue, campos), cue
    if op == "luz":
        return luz_da_cena(projeto, cue, dados.get("luz") or {}), cue
    if op == "cena_painel":
        return usar_cena_do_painel(projeto, cue, dados.get("painel")), cue
    if op == "audio":
        return audio_da_cena(projeto, cue, str(dados.get("acao") or ""), dados.get("asset"), dados.get("ganho_db")), cue
    if op == "inserir":
        return inserir_cue(projeto, cue)
    if op == "duplicar":
        p = duplicar_cue(projeto, cue)
        ids = [c["id"] for c in p["cues"]]
        return p, ids[ids.index(cue) + 1]
    if op == "excluir":
        if cue not in [c["id"] for c in projeto.get("cues") or []]:
            # ja saiu do rascunho (a tela ainda mostrava): so sincroniza
            return copy.deepcopy(projeto), None
        return excluir_cue(projeto, cue), None
    if op == "mover":
        return mover_cue_para(projeto, cue, dados.get("posicao")), cue
    raise ErroApresentacao("edição desconhecida")


# -- construtor de apresentacao ---------------------------------------------------
# Mesmo estilo do modo Editar: recebem o projeto, devolvem uma copia editada.


def _look_em_branco(look_id, nome=""):
    return {"id": look_id, "nome": nome or look_id, "zonas": {}, "barras": {"rgbw_0_255": [0, 0, 0, 0]},
            "cortina": {"intensidade_pct": 0}, "fade_s": 0}


def nova_cena(projeto, apos_id=None, nome="Nova cena"):
    """Cena nova, sem luz (mantem a de antes), sem audio e sem partes, logo
    depois de `apos_id` (e das partes dela); sem `apos_id`, no fim do roteiro.
    O id e numerico, unico e nunca muda. Devolve (projeto, id_da_cena)."""
    p = copy.deepcopy(projeto)
    cues = p["cues"]
    nome = re.sub(r"\s+", " ", str(nome or "")).strip()[:80] or "Nova cena"
    ids = {c["id"] for c in cues}
    n = max([int(c["id"]) for c in cues if c["id"].isdigit()] or [0]) + 1
    while "{:02d}".format(n) in ids:
        n += 1
    cid = "{:02d}".format(n)
    if apos_id in (None, ""):
        pos = len(cues)
    else:
        base = _cue_de(p, apos_id)
        raiz = base["pai"] or base["id"]
        pos = cues.index(base) + 1
        while pos < len(cues) and cues[pos].get("subcue") and cues[pos].get("pai") == raiz:
            pos += 1
    cues.insert(pos, _cue({"id": cid, "nome": nome}, pos))
    return p, cid


def usar_cena_do_painel(projeto, cue_id, nome):
    """A cena `cue_id` passa a usar a cena `nome` do painel, inteira (19/12/2026:
    as cenas novas da Mesa de luz nao apareciam no teatro). Reusa a luz do
    projeto que ja aponta para ela; senao cria uma. Quem chama confere que a
    cena existe no painel."""
    nome = re.sub(r"\s+", " ", str(nome or "")).strip()[:80]
    if not nome or nome == "apagar":
        raise ErroApresentacao("escolha uma cena do painel")
    p = copy.deepcopy(projeto)
    looks = p.setdefault("looks", {})
    lid = next((k for k, l in looks.items() if isinstance(l, dict) and l.get("painel") == nome), None)
    if lid is None:
        base = "painel-" + (re.sub(r"[^a-z0-9]+", "-", nome.lower()).strip("-")[:40] or "cena")
        lid, n = base, 2
        while lid in looks:
            lid, n = "{}-{}".format(base, n), n + 1
        looks[lid] = {"id": lid, "nome": nome, "painel": nome}
    _cue_de(p, cue_id)["look"] = lid
    return p


def _aplicar_mudancas_de_look(look, m):
    """Escreve em `look` o que `m` pede (barras, cortina, zonas, fade, beam).
    Compartilhada pelo `Guardar nesta cena` e por `salvar_look`."""
    if look.get("painel") and any(m.get(k) is not None for k in ("barras", "cortina", "zonas", "beam")):
        # O ajuste nunca chegaria ao palco: a cena do painel entra inteira.
        raise ErroApresentacao("esta luz é a cena \"{}\" do painel: ajuste na aba Luz do painel e salve com o "
                               "mesmo nome (o teatro usa a cena como ela estiver lá)".format(look["painel"]))
    b = m.get("barras")
    if isinstance(b, dict):
        rgbw = [max(0, min(255, int(x))) for x in list(b.get("rgbw") or [0, 0, 0, 0])[:4]]
        rgbw += [0] * (4 - len(rgbw))
        barras = look.setdefault("barras", {})
        barras["rgbw_0_255"] = rgbw
        if b.get("cor"):
            barras["cor"] = str(b["cor"])[:30]
        if b.get("forca_pct") is not None:
            barras["forca_pct"] = _pct_limitado(b["forca_pct"])
    if m.get("cortina") is not None:
        look.setdefault("cortina", {})["intensidade_pct"] = _pct_limitado(m["cortina"])
    for zona, pct in (m.get("zonas") or {}).items():
        if zona not in luz.ZONAS:
            raise ErroApresentacao("área {} não existe".format(zona))
        look.setdefault("zonas", {})[zona] = _pct_limitado(pct)
    if m.get("fade_s") is not None:
        look["fade_s"] = max(0.0, min(30.0, float(m["fade_s"])))
    if "beam" in m:
        look["beam"] = beam.pedido_de_cena(m["beam"])


def salvar_look(projeto, look_id, nome, zonas_ou_canais):
    """Guarda uma luz com nome, para qualquer cena escolher. `zonas_ou_canais`
    e {area: %} (cafeteria, palco_principal, parte_inferior, foco_anjo,
    plateia) ou o mesmo dicionario da luz da cena ({"zonas", "barras",
    "cortina", "fade_s", "beam"}). Look que ja existe e atualizada no lugar
    (vale para todas as cenas que a usam). Canal DMX solto nao e aceito: a
    luz sempre passa pelo plano de luz e seus canais proibidos. Devolve
    (projeto, look_id)."""
    p = copy.deepcopy(projeto)
    nome = re.sub(r"\s+", " ", str(nome or "")).strip()[:80]
    if not isinstance(zonas_ou_canais, dict):
        raise ErroApresentacao("luz inválida")
    dados = zonas_ou_canais
    if any(str(k).isdigit() for k in dados):
        raise ErroApresentacao("canal solto não é aceito: monte a luz pelas áreas")
    chaves = {"zonas", "barras", "cortina", "fade_s", "beam"}
    mud = dict(dados) if set(dados) & chaves else {"zonas": dict(dados)}
    lid = str(look_id or "").strip()
    if not lid:
        if not nome:
            raise ErroApresentacao("dê um nome à luz")
        base, n = slug(nome)[:36], 1
        lid = base
        while lid in p["looks"]:
            n += 1
            lid = "{}-{}".format(base, n)
    if not _ID_LOOK.fullmatch(lid):
        raise ErroApresentacao("identificador de luz inválido")
    look = p["looks"].get(lid) or _look_em_branco(lid, nome)
    look["id"] = lid
    if nome:
        look["nome"] = nome
    _aplicar_mudancas_de_look(look, mud)
    p["looks"][lid] = look
    return p, lid


def definir_asset(projeto, asset_id, rotulo, arquivo, sha256, duracao_s):
    """Registra (ou troca) um audio enviado. O arquivo ja foi gravado em
    `arquivos/<arquivo>` por quem chama; aqui so vai para o projeto, como
    presente. Devolve o projeto."""
    p = copy.deepcopy(projeto)
    aid = str(asset_id or "").strip()
    if not _ID_ASSET.fullmatch(aid):
        raise ErroApresentacao("identificador de áudio inválido")
    rel = os.path.normpath(str(arquivo or "")).replace("\\", "/")
    if not arquivo or rel.startswith("..") or os.path.isabs(rel) or not rel.lower().endswith(EXTENSOES_AUDIO):
        raise ErroApresentacao("arquivo de áudio inválido")
    sha = str(sha256 or "").strip().lower() or None
    if sha and not re.fullmatch(r"[0-9a-f]{64}", sha):
        raise ErroApresentacao("assinatura do áudio inválida")
    try:
        dur = round(float(duracao_s), 2) if duracao_s not in (None, "") else None
    except (TypeError, ValueError):
        raise ErroApresentacao("duração do áudio inválida")
    if dur is not None and dur < 0:
        raise ErroApresentacao("duração do áudio inválida")
    rot = re.sub(r"\s+", " ", str(rotulo or "")).strip()[:80] or os.path.splitext(os.path.basename(rel))[0]
    p.setdefault("assets", {})[aid] = {"id": aid, "rotulo": rot, "arquivo": rel,
                                       "original": os.path.basename(rel), "duracao_s": dur, "sha256": sha,
                                       "estado": "presente"}
    return p


def opcoes(projeto, contexto=None):
    """O que a tela de montar oferece em cada bloco (rota `/opcoes`).
    `contexto` traz o que mora fora do projeto: `acoes_som` e `luzes_templo`
    ([{id, nome}]); falta de um deles vira lista vazia."""
    contexto = contexto or {}

    def lista(chave):
        return [{"id": str(i.get("id")), "nome": str(i.get("nome") or i.get("id"))}
                for i in contexto.get(chave) or [] if isinstance(i, dict) and i.get("id")]
    projecoes = ["manter"] + sorted(k for k in ((projeto.get("mapeamento") or {}).get("projecao") or {}) if k != "manter")
    return {
        "looks": [{"id": i, "nome": l.get("nome") or i} for i, l in (projeto.get("looks") or {}).items()],
        "movimentos": [{"id": i, "nome": m.get("nome") or i} for i, m in (projeto.get("movimentos") or {}).items()],
        "audios": [{"id": i, "rotulo": a.get("rotulo") or i, "estado": a.get("estado")}
                   for i, a in (projeto.get("assets") or {}).items()],
        "projecoes": projecoes,
        "acoes_som": lista("acoes_som"),
        "luzes_templo": lista("luzes_templo"),
        "mics": [int(m["id"]) for m in projeto.get("mics") or []],
    }


def projecao_mapeada(v):
    """O que um nome de projecao do roteiro faz no telao: um video ou imagem
    da pasta de midia do Holyrics ({tipo, ref}), uma acao da API do Holyrics
    ({acao, dados}) ou None (trocar a mao)."""
    if not isinstance(v, dict):
        return None
    if v.get("tipo") in ("video", "imagem"):
        ref = str(v.get("ref") or "").strip().replace("\\", "/")
        if not ref or ref.startswith("/") or ".." in ref.split("/"):
            return None
        saida = {"tipo": v["tipo"], "ref": ref}
        if v["tipo"] == "video" and v.get("volume") not in (None, ""):
            # 20/12/2026: volume do video por telao (os grilos dos pastores mais baixos)
            try:
                saida["volume"] = max(0, min(100, int(round(float(v["volume"])))))
            except (TypeError, ValueError):
                pass
        return saida
    if v.get("acao"):
        return {"acao": str(v["acao"]), "dados": v.get("dados") if isinstance(v.get("dados"), dict) else {}}
    return None
