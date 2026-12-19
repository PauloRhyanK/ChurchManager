"""O painel do operador (P0 do redesenho, /operador).

Regras que este arquivo protege, e que valem mais que qualquer tela:

  * MUDAR DE MOMENTO NAO MEXE EM EQUIPAMENTO. O momento e o contexto do
    culto (o que a tela destaca). Aplicar as acoes de um momento e um pedido
    separado, explicito, com a lista do que vai acontecer.
  * BUSCAR NUNCA PROJETA. Projetar e sempre um segundo toque.
  * Cada acao devolve o resultado dela. "Enviado" nao e "aceso": a luz por
    Art-Net nao confirma nada, e a tela diz isso.
  * Lista fechada de acoes, e so da rede autorizada (por padrao, o proprio PC).

Este arquivo nao importa o app.py nem fala com equipamento: e logica pura,
testada em _testar_operador.py. A cola com o servidor mora no app.py.
"""

import datetime
import ipaddress
import json
import os
import re
import time
import unicodedata

# -- tipos de momento ------------------------------------------------------------
#
# O tipo diz que ferramentas a tela poe em destaque. Nao dispara nada.
TIPOS = ("preparacao", "louvor", "avisos", "ofertorio", "palavra", "encerramento", "geral")

# Ultimo recurso, quando nem o `tipo:` da cue nem o bloco `painel` do config
# dizem nada. Casa pelo id da cue (que a equipe nao renomeia como o nome).
_PISTAS = (
    ("preparacao", ("pre_culto", "pre-culto", "preculto", "recepcao", "chegada")),
    ("louvor", ("louvor", "adoracao", "musica")),
    ("avisos", ("avisos", "aviso", "anuncios")),
    ("ofertorio", ("ofertorio", "oferta", "dizimos", "dizimo")),
    ("palavra", ("pregacao", "palavra", "mensagem", "sermao")),
    ("encerramento", ("encerrar", "encerramento", "fim", "bencao", "final")),
)


def sem_acento(texto):
    texto = unicodedata.normalize("NFKD", str(texto or ""))
    return "".join(c for c in texto if not unicodedata.combining(c)).lower()


def _lista(valor):
    if valor is None:
        return []
    if isinstance(valor, (list, tuple)):
        return [str(v) for v in valor]
    return [str(valor)]


def tipo_do_momento(cue_id, cue, config):
    """O tipo de um momento. Ordem: `tipo:` escrito na cue -> listas do bloco
    `painel` do config -> pista pelo id. Nunca pelo nome que aparece na tela."""
    cue = cue or {}
    escrito = str(cue.get("tipo") or "").strip().lower()
    if escrito in TIPOS:
        return escrito
    pela_tela = (((config or {}).get("operador") or {}).get("tipos_dos_momentos") or {}).get(str(cue_id))
    if pela_tela in TIPOS:
        return pela_tela
    painel = (config or {}).get("painel") or {}
    if str(cue_id) in _lista(painel.get("momento_do_louvor") or "louvor"):
        return "louvor"
    if str(cue_id) in _lista(painel.get("momento_da_palavra") or "pregacao"):
        return "palavra"
    chave = sem_acento(cue_id).replace(" ", "_")
    for tipo, pistas in _PISTAS:
        if chave in pistas or any(chave.startswith(p) for p in pistas):
            return tipo
    return "geral"


# Passos que tiram alguma coisa do ar ou apagam: aplicar um momento que tem
# um deles pede confirmacao na tela e no servidor.
def passo_critico(passo):
    if not isinstance(passo, dict):
        return False
    if "luzes" in passo and str(passo["luzes"]) == "apagar":
        return True
    if "obs" in passo:
        tipo = (passo["obs"] or {}).get("requestType")
        return tipo in ("StopStream", "StopRecord", "StartStream")
    return False


# -- referencia biblica ----------------------------------------------------------
#
# (numero, abreviacao, nome, apelidos sem acento). O numero e o do Holyrics e
# de quase toda Biblia (01 Genesis .. 66 Apocalipse).
LIVROS = (
    (1, "Gn", "Gênesis", ("gn", "gen", "genesis")),
    (2, "Êx", "Êxodo", ("ex", "exo", "exodo")),
    (3, "Lv", "Levítico", ("lv", "lev", "levitico")),
    (4, "Nm", "Números", ("nm", "num", "numeros")),
    (5, "Dt", "Deuteronômio", ("dt", "deut", "deuteronomio")),
    (6, "Js", "Josué", ("js", "jos", "josue")),
    (7, "Jz", "Juízes", ("jz", "juizes")),
    (8, "Rt", "Rute", ("rt", "rute")),
    (9, "1Sm", "1 Samuel", ("1sm", "1sam", "1samuel")),
    (10, "2Sm", "2 Samuel", ("2sm", "2sam", "2samuel")),
    (11, "1Rs", "1 Reis", ("1rs", "1re", "1reis")),
    (12, "2Rs", "2 Reis", ("2rs", "2re", "2reis")),
    (13, "1Cr", "1 Crônicas", ("1cr", "1cro", "1cronicas")),
    (14, "2Cr", "2 Crônicas", ("2cr", "2cro", "2cronicas")),
    (15, "Ed", "Esdras", ("ed", "esd", "esdras")),
    (16, "Ne", "Neemias", ("ne", "nee", "neemias")),
    (17, "Et", "Ester", ("et", "est", "ester")),
    (18, "Jó", "Jó", ("job",)),            # "jo" sem acento e Joao; "jó" com acento e tratado a parte
    (19, "Sl", "Salmos", ("sl", "sal", "salmo", "salmos")),
    (20, "Pv", "Provérbios", ("pv", "pr", "prov", "proverbios")),
    (21, "Ec", "Eclesiastes", ("ec", "ecl", "eclesiastes")),
    (22, "Ct", "Cânticos", ("ct", "cant", "canticos", "cantares")),
    (23, "Is", "Isaías", ("is", "isa", "isaias")),
    (24, "Jr", "Jeremias", ("jr", "jer", "jeremias")),
    (25, "Lm", "Lamentações", ("lm", "lam", "lamentacoes")),
    (26, "Ez", "Ezequiel", ("ez", "eze", "ezequiel")),
    (27, "Dn", "Daniel", ("dn", "dan", "daniel")),
    (28, "Os", "Oseias", ("os", "ose", "oseias")),
    (29, "Jl", "Joel", ("jl", "joel")),
    (30, "Am", "Amós", ("am", "amos")),
    (31, "Ob", "Obadias", ("ob", "obd", "obadias", "abdias")),
    (32, "Jn", "Jonas", ("jn", "jon", "jonas")),
    (33, "Mq", "Miqueias", ("mq", "miq", "miqueias")),
    (34, "Na", "Naum", ("na", "naum")),
    (35, "Hc", "Habacuque", ("hc", "hab", "habacuque")),
    (36, "Sf", "Sofonias", ("sf", "sof", "sofonias")),
    (37, "Ag", "Ageu", ("ag", "ageu")),
    (38, "Zc", "Zacarias", ("zc", "zac", "zacarias")),
    (39, "Ml", "Malaquias", ("ml", "mal", "malaquias")),
    (40, "Mt", "Mateus", ("mt", "mat", "mateus")),
    (41, "Mc", "Marcos", ("mc", "mar", "marcos")),
    (42, "Lc", "Lucas", ("lc", "luc", "lucas")),
    (43, "Jo", "João", ("jo", "joao")),
    (44, "At", "Atos", ("at", "atos")),
    (45, "Rm", "Romanos", ("rm", "rom", "romanos")),
    (46, "1Co", "1 Coríntios", ("1co", "1cor", "1corintios")),
    (47, "2Co", "2 Coríntios", ("2co", "2cor", "2corintios")),
    (48, "Gl", "Gálatas", ("gl", "gal", "galatas")),
    (49, "Ef", "Efésios", ("ef", "efe", "efesios")),
    (50, "Fp", "Filipenses", ("fp", "fil", "filipenses")),
    (51, "Cl", "Colossenses", ("cl", "col", "colossenses")),
    (52, "1Ts", "1 Tessalonicenses", ("1ts", "1tes", "1tessalonicenses")),
    (53, "2Ts", "2 Tessalonicenses", ("2ts", "2tes", "2tessalonicenses")),
    (54, "1Tm", "1 Timóteo", ("1tm", "1tim", "1timoteo")),
    (55, "2Tm", "2 Timóteo", ("2tm", "2tim", "2timoteo")),
    (56, "Tt", "Tito", ("tt", "tito")),
    (57, "Fm", "Filemom", ("fm", "flm", "filemom", "filemon")),
    (58, "Hb", "Hebreus", ("hb", "heb", "hebreus")),
    (59, "Tg", "Tiago", ("tg", "tiago")),
    (60, "1Pe", "1 Pedro", ("1pe", "1ped", "1pedro")),
    (61, "2Pe", "2 Pedro", ("2pe", "2ped", "2pedro")),
    (62, "1Jo", "1 João", ("1jo", "1joao")),
    (63, "2Jo", "2 João", ("2jo", "2joao")),
    (64, "3Jo", "3 João", ("3jo", "3joao")),
    (65, "Jd", "Judas", ("jd", "jud", "judas")),
    (66, "Ap", "Apocalipse", ("ap", "apo", "apoc", "apocalipse")),
)

_POR_APELIDO = {}
for _livro in LIVROS:
    for _apelido in _livro[3]:
        _POR_APELIDO.setdefault(_apelido, _livro)

_REF = re.compile(
    r"^\s*(?:(?P<num>[123])\s*[ºª°]?\s*|(?P<rom>i{1,3})\s+)?(?P<livro>[a-zà-ú]+)\.?\s*"
    # "Mc 1:3", "Mc 1.3", "Mc 1,3" e tambem "marcos 1 3" (06/12/2026); ate: "-5", "a 5".
    r"(?P<cap>\d{1,3})(?:(?:\s*[:.,]\s*|\s+)(?P<vers>\d{1,3})(?:(?:\s*[-–]\s*|\s+a\s+)(?P<ate>\d{1,3}))?)?\s*$",
    re.IGNORECASE)
_ROMANOS = {"i": "1", "ii": "2", "iii": "3"}


def _achar_livro(numero, palavra):
    bruta = palavra.lower()
    if bruta in ("jó",) and not numero:
        return LIVROS[17]
    chave = (numero or "") + sem_acento(bruta)
    if chave in _POR_APELIDO:
        return _POR_APELIDO[chave]
    # Prefixo do nome inteiro, se so um livro comeca assim ("roma" -> Romanos).
    if len(sem_acento(bruta)) >= 3:
        achados = [livro for livro in LIVROS
                   if sem_acento(livro[2]).replace(" ", "").startswith(chave)]
        if len(achados) == 1:
            return achados[0]
    return None


def ler_referencia(texto):
    """'jo 3:16', 'Salmos 23', '1 Co 13.4-7', 'I Pedro 5:7' -> dict, ou None.

    Devolve {numero, livro, abreviacao, capitulo, versiculo, ate,
    referencia ("Jo 3:16"), texto ("João 3:16"), ids ("43003016")}.
    """
    casou = _REF.match(str(texto or ""))
    if not casou:
        return None
    numero = casou.group("num") or _ROMANOS.get((casou.group("rom") or "").lower())
    livro = _achar_livro(numero, casou.group("livro"))
    if livro is None:
        return None
    capitulo = int(casou.group("cap"))
    versiculo = int(casou.group("vers")) if casou.group("vers") else None
    ate = int(casou.group("ate")) if casou.group("ate") else None
    if capitulo < 1 or (versiculo is not None and versiculo < 1):
        return None
    if ate is not None and versiculo is not None and ate <= versiculo:
        ate = None
    fim = ""
    if versiculo is not None:
        fim = ":{}".format(versiculo) + ("-{}".format(ate) if ate else "")
    return {
        "numero": livro[0], "livro": livro[2], "abreviacao": livro[1],
        "capitulo": capitulo, "versiculo": versiculo, "ate": ate,
        "referencia": "{} {}{}".format(livro[1], capitulo, fim),
        "texto": "{} {}{}".format(livro[2], capitulo, fim),
        "ids": "{:02d}{:03d}{:03d}".format(livro[0], capitulo, versiculo or 1),
    }


def pedido_de_versiculo(ref, conf):
    """(acao, payload) do ShowVerse. A regra mora em ponte/projecao.py."""
    from . import projecao
    acao = str((conf or {}).get("acao") or "ShowVerse")
    return acao, projecao.pedido_de_versiculo(ref, conf)


# -- busca --------------------------------------------------------------------------

def buscar(consulta, acervo, musicas_do_dia, limite=12):
    """Busca unificada. NAO PROJETA NADA: so devolve o que existe.

    `acervo`: [{id, title, artist}] do Holyrics. `musicas_do_dia`: as do
    repertorio ({id, titulo, holyrics_id}). Devolve {versiculo, musicas}."""
    consulta = str(consulta or "").strip()
    resultado = {"consulta": consulta, "versiculo": ler_referencia(consulta), "musicas": []}
    alvo = sem_acento(consulta)
    if len(alvo) < 2:
        return resultado
    palavras = alvo.split()
    vistos = set()
    for m in musicas_do_dia or []:
        titulo = str(m.get("titulo") or "")
        if all(p in sem_acento(titulo) for p in palavras):
            chave = str(m.get("holyrics_id") or "") or "dia:" + str(m.get("id"))
            vistos.add(chave)
            resultado["musicas"].append({"id": str(m.get("id")), "titulo": titulo,
                                         "holyrics_id": m.get("holyrics_id"), "do_dia": True,
                                         "artista": ""})
    for m in acervo or []:
        if not isinstance(m, dict):
            continue
        titulo = str(m.get("title") or m.get("titulo") or "")
        artista = str(m.get("artist") or "")
        if not all(p in sem_acento(titulo + " " + artista) for p in palavras):
            continue
        hid = str(m.get("id"))
        if hid in vistos:
            continue
        vistos.add(hid)
        resultado["musicas"].append({"id": hid, "titulo": titulo, "holyrics_id": hid,
                                     "do_dia": False, "artista": artista})
        if len(resultado["musicas"]) >= limite:
            break
    # Comeca com a palavra digitada primeiro; as do dia na frente.
    resultado["musicas"].sort(key=lambda m: (not m["do_dia"],
                                             not sem_acento(m["titulo"]).startswith(alvo)))
    resultado["musicas"] = resultado["musicas"][:limite]
    return resultado


# -- o canal da transmissao ----------------------------------------------------------

def conferir_canal(chave_no_obs, chaves_do_canal, nome_do_canal, transmitindo):
    """A chave que esta no OBS e do canal da igreja?

    `chaves_do_canal`: [{id, nome, valor}] ou None quando nao deu para ler.
    O valor da chave fica so no servidor: o retrato nunca o leva."""
    base = {"canal": nome_do_canal, "transmitindo": bool(transmitindo), "em": time.time()}
    if chaves_do_canal is None:
        base.update(estado="desconhecido",
                    texto="Não consegui ler as chaves do canal da igreja no YouTube.")
        return base
    if not chave_no_obs:
        base.update(estado="desconhecido", texto="Não consegui ler a chave que está no OBS.")
        return base
    for chave in chaves_do_canal:
        if chave.get("valor") and chave["valor"] == chave_no_obs:
            base.update(estado="certo", chave=chave.get("nome") or chave.get("id"),
                        texto="O OBS está com a chave do canal da igreja.")
            return base
    base.update(estado="outro",
                texto=("O OBS está com uma chave que NÃO é do canal da igreja. "
                       + ("Ele está transmitindo: corrija só depois de parar."
                          if transmitindo else "Corrija antes de transmitir.")))
    base["pode_corrigir"] = not transmitindo
    return base


def escolher_chave_certa(ids_do_canal, configurada=None, presa_na_agendada=None, presa_na_ultima=None):
    """Qual chave do canal da igreja por no OBS. None se nao da para saber."""
    ids = [str(i) for i in ids_do_canal or []]
    for candidata in (configurada, presa_na_agendada, presa_na_ultima):
        if candidata and str(candidata) in ids:
            return str(candidata)
    return ids[0] if len(ids) == 1 else None


# -- quem pode mandar ----------------------------------------------------------------

def origem_permitida(endereco, permitidos):
    """Por padrao so o proprio PC comanda pelo painel do operador. A igreja
    pode acrescentar enderecos ou redes (operador.permitir no config)."""
    try:
        ip = ipaddress.ip_address(str(endereco or "").split("%")[0])
    except ValueError:
        return False
    if ip.is_loopback:
        return True
    if getattr(ip, "ipv4_mapped", None) is not None and ip.ipv4_mapped.is_loopback:
        return True
    for item in permitidos or []:
        try:
            if ip in ipaddress.ip_network(str(item), strict=False):
                return True
        except ValueError:
            continue
    return False


# -- estado do culto ------------------------------------------------------------------

ESTADOS = ("preparacao", "culto", "pos", "finalizado")
NOMES_DOS_ESTADOS = {"preparacao": "Preparação", "culto": "Culto em andamento", "pos": "Pós-culto",
                     "finalizado": "Finalizado"}


class EstadoDoCulto:
    """Preparação -> culto -> pós-culto, separado do momento e dos equipamentos.

    So muda por acao explicita. Guardado em disco: reiniciar a Ponte nao
    perde onde o culto esta, e nao repete comando nenhum. Num dia novo volta
    a preparacao."""

    def __init__(self, caminho, hoje=None):
        self._caminho = caminho
        self._hoje = hoje or (lambda: datetime.date.today().isoformat())
        self._dados = {"estado": "preparacao", "desde": time.time(), "dia": self._hoje()}
        try:
            with open(caminho, "r", encoding="utf-8") as arq:
                lido = json.load(arq) or {}
            if lido.get("estado") in ESTADOS and lido.get("dia") == self._hoje():
                self._dados.update(lido)
        except (OSError, ValueError):
            pass

    def retrato(self):
        if self._dados.get("dia") != self._hoje():
            self._dados = {"estado": "preparacao", "desde": time.time(), "dia": self._hoje()}
        estado = self._dados["estado"]
        return {"estado": estado, "nome": NOMES_DOS_ESTADOS[estado], "desde": self._dados["desde"]}

    def ir(self, estado):
        if estado not in ESTADOS:
            raise ValueError("estado desconhecido")
        self._dados = {"estado": estado, "desde": time.time(), "dia": self._hoje()}
        try:
            pasta = os.path.dirname(self._caminho)
            if pasta:
                os.makedirs(pasta, exist_ok=True)
            with open(self._caminho, "w", encoding="utf-8") as arq:
                json.dump(self._dados, arq)
        except OSError:
            pass
        return self.retrato()


# -- a lista fechada ---------------------------------------------------------------------

# Acoes proprias do painel do operador (moram no app.py, _acao_do_operador).
ACOES = (
    "momento", "momento_aplicar", "momento_criticos", "momento_desfazer", "estado", "culto_novo", "hora_culto", "automatico_cancelar",
    "transmissao_dispensar", "live_dispensar", "live_dados",
    "obs_cena", "obs_cortar", "obs_reativar", "consertar", "agenda_projetor", "gravar", "transmitir", "encerrar_culto",
    "musica", "versiculo", "telao_preta",
    "luz_cena", "luz_apagar",
    "canal_conferir", "canal_corrigir",
    "voltar_anterior", "encerramento_passo", "remoto", "cancelar_desligamento", "musica_ambiente", "luz_ajustar", "luz_desfazer", "luz_salvar_cena",
    "lista_adicionar", "lista_remover", "lista_mover", "lista_projetar", "lista_limpar",
    "aviso", "aviso_salvar", "aviso_apagar", "aviso_limpar_palco", "aviso_tirar_telao", "pasta_palavra", "midia_projetar", "luz_fixa", "biblia_versao",
    "plano_vaga", "plano_hora", "plano_ordem", "plano_titulo", "plano_titulo_aplicar", "plano_conferido",
)

# Acoes que ja existiam no painel ao vivo e que o operador reaproveita como
# estao (passam por _acao_do_painel, com o mesmo historico).
DO_PAINEL = (
    "telao_slide", "telao_tirar", "imagem", "pix", "recado", "slides_palavra",
    "palavra_slide", "palavra_tirar", "palavra_assumir",
    "louvor_tirar", "louvor_voltar", "louvor_slide", "louvor_parte",
    "modo_luz", "luz_suave", "movimento_salvar", "movimento_apagar", "movimento_previa", "luz_esconder", "luz_teatro", "luz_cena_excluir", "luz_renomear",
    "pregador_link", "musico_link", "live", "visibilidade",
    "camera_seguir",        # camera PTZ seguindo o pastor (ponte/camera_ptz.py)
)
