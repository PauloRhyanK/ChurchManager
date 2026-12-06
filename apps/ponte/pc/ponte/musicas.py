"""Musicas: do mapa musical (PDF, texto colado) ate os slides do Holyrics.

Logica pura, sem rede e sem Holyrics: o que chega e texto, o que sai e uma
estrutura que a tela mostra para REVISAO. Nada aqui grava nada em lugar
nenhum; quem grava (e so depois de confirmar) e a camada de projecao.

Formato interno de uma musica ("mapa"):

    {"titulo", "artista", "tom",
     "partes": [{"id": "v1", "tipo": "verso", "nome": "Verso 1", "linhas": [...]}],
     "ordem": ["v1", "r", "v2", "r", "p", "r", "r"],   # com as repeticoes
     "avisos": [...]}                                   # o que a leitura nao teve certeza

O mapa combinado pela banda e a fonte preferida do arranjo (spec §5.3): a
ordem dele manda; as partes que ele repete viram slides repetidos.
"""

import difflib
import re
import unicodedata

TIPOS = ("intro", "verso", "pre_refrao", "refrao", "ponte", "instrumental", "final", "tag", "outro")
NOMES = {"intro": "Intro", "verso": "Verso", "pre_refrao": "Pré-refrão", "refrao": "Refrão",
         "ponte": "Ponte", "instrumental": "Instrumental", "final": "Final", "tag": "Tag", "outro": "Parte"}
SIGLAS = {"intro": "i", "verso": "v", "pre_refrao": "pr", "refrao": "r", "ponte": "p",
          "instrumental": "inst", "final": "f", "tag": "t", "outro": "x"}

# Rotulos que aparecem nos mapas (pt e en, com e sem acento, abreviados).
_ROTULOS = (
    ("pre_refrao", r"pr[eé][\s\-]?(?:refr[aã]o|coro|chorus)|pre[\s\-]?chorus|pr[eé]|pc"),
    ("refrao", r"refr[aã]o|coro|chorus|ref|r"),
    ("verso", r"verso|estrofe|verse|parte|v|e"),
    ("ponte", r"ponte|bridge|p|b"),
    ("intro", r"intro(?:du[cç][aã]o)?|in[ií]cio|i"),
    ("instrumental", r"instrumental|solo|inst|interl[uú]dio"),
    ("final", r"final|fim|outro|ending|encerramento|f"),
    ("tag", r"tag|ad[\s\-]?lib|vamp"),
)
_ROTULO = re.compile(
    r"^[\[\(]?\s*(?P<rot>" + "|".join(p for _, p in _ROTULOS) + r")\.?\s*(?P<num>\d+)?\s*[\]\)]?\s*"
    r"(?P<sep>[:\-–])?\s*(?P<resto>.*)$", re.IGNORECASE)
_REPETE = re.compile(r"\(?\s*(?:x\s*(\d+)|(\d+)\s*x|(\d+)\s*vezes)\s*\)?\s*$", re.IGNORECASE)
_ACORDE = re.compile(r"^[A-G](?:#|b)?(?:m|maj|min|dim|aug|sus|add|M)?\d*(?:\([^)]*\))?(?:/[A-G](?:#|b)?)?$")
_SO_TEMPO = re.compile(r"^\s*(?:tom|bpm|compasso|key|capo|andamento)\b.*$", re.IGNORECASE)


def sem_acento(texto):
    texto = unicodedata.normalize("NFKD", str(texto or ""))
    return "".join(c for c in texto if not unicodedata.combining(c)).lower()


def linha_de_acordes(linha):
    """'G  D/F#  Em7  C' e uma linha de cifra, nao de letra."""
    pedacos = [p for p in re.split(r"[\s|]+", linha.strip()) if p and p not in ("-", "–", "/", "%")]
    return bool(pedacos) and all(_ACORDE.match(p) for p in pedacos)


def _qual_rotulo(texto):
    """(tipo, numero, repeticoes, resto) se a linha for um rotulo de parte."""
    t = texto.strip()
    if not t or len(t) > 60:
        return None
    reps = 1
    m = _REPETE.search(t)
    if m and m.start() > 0:
        reps = int(next(g for g in m.groups() if g))
        t = t[:m.start()].strip()
    casou = _ROTULO.match(t)
    if not casou:
        return None
    rot, resto = casou.group("rot"), (casou.group("resto") or "").strip()
    marcado = bool(casou.group("num") or casou.group("sep") or t.startswith(("[", "(")) or reps > 1)
    if resto and not casou.group("sep"):
        return None                  # "Verso que fala de amor" e letra
    if len(rot) <= 2 and not marcado:
        return None                  # "E", "P" soltos: so com numero, ":" ou []
    if resto and linha_de_acordes(resto):
        resto = ""                   # "Intro: G D Em C"
    tipo = next(tp for tp, padrao in _ROTULOS if re.fullmatch(padrao, rot, re.IGNORECASE))
    return tipo, (int(casou.group("num")) if casou.group("num") else None), reps, resto


_CIFRA_NA_LINHA = re.compile(r"\[(?:[A-G](?:#|b)?(?:m|maj|min|dim|aug|sus|add|M)?\d*(?:\([^)\]]*\))?(?:/[A-G](?:#|b)?)?)\]")


_INVISIVEIS = dict.fromkeys(map(ord, "\u200b\u200c\u200d\u2060\ufeff\u00ad"), None)


def _limpar(linha):
    # Letra copiada de site ou PDF traz "linhas em branco" com caractere
    # invisivel (espaco de largura zero): sem tirar, nada era dividido e a
    # musica inteira virava um Verso 1 (06/12/2026).
    linha = linha.translate(_INVISIVEIS).replace("\u00a0", " ").replace("\u2028", "\n").replace("\u2029", "\n")
    linha = _CIFRA_NA_LINHA.sub("", linha)       # "[G]Te amo [D/F#]Deus" -> "Te amo Deus"
    linha = linha.replace("\t", " ").rstrip()
    linha = re.sub(r"\s{2,}", " ", linha)
    return linha.strip()


def _rotular_sem_rotulo(partes, ordem, sem_rotulo):
    """Os blocos sem rotulo ja viraram versos (um por linha em branco) e a
    copia igual ja aponta para o primeiro. Aqui o bloco que MAIS repete (2 ou
    mais vezes, sem empate) vira o Refrao, e os versos sao renumerados na
    ordem em que aparecem. Devolve (ordem, rotulou)."""
    soltas = [p for p in partes if p["id"] in sem_rotulo]
    if len(soltas) < 2 or any(p["tipo"] == "refrao" for p in partes):
        return ordem, False
    vezes = {p["id"]: ordem.count(p["id"]) for p in soltas}
    maior = max(vezes.values())
    campeas = [pid for pid, n in vezes.items() if n == maior]
    if maior < 2 or len(campeas) != 1:
        return ordem, False
    novo, n = {}, 0
    ocupados = {p["id"] for p in partes if p["id"] not in sem_rotulo}
    for p in soltas:
        if p["id"] == campeas[0]:
            p.update(tipo="refrao", nome=NOMES["refrao"])
            alvo = "r"
        else:
            n += 1
            while SIGLAS["verso"] + str(n) in ocupados:
                n += 1
            alvo = SIGLAS["verso"] + str(n)
            p["nome"] = NOMES["verso"] + " " + str(n)
        novo[p["id"]] = alvo
    for p in soltas:
        p["id"] = novo[p["id"]]
    return [novo.get(pid, pid) for pid in ordem], True


def ler_mapa(texto, titulo=""):
    """Le letra/mapa em texto e devolve o mapa (ver o topo do arquivo).

    Entende: rotulos ("Verso 1", "[Refrão]", "Ponte:", "PRÉ-REFRÃO 2x"),
    referencia a parte ja escrita (um "Refrão" sozinho repete o refrao),
    repeticoes ("(2x)", "x2", "3 vezes"), linhas de cifra (ignoradas),
    recados para a banda com // (ignorados no telao) e blocos sem rotulo
    (viram versos, com aviso)."""
    avisos = []
    partes, ordem, por_chave = [], [], {}
    contagem = {}
    sem_rotulo = set()
    recados = []          # "//..." antes de qualquer parte: entra na proxima
    atual = None
    linhas_cruas = (str(texto or "").replace("\r\n", "\n").replace("\r", "\n")
                    .replace("\u2028", "\n").replace("\u2029", "\n").split("\n"))
    meta = {"titulo": titulo.strip(), "artista": "", "tom": ""}

    def nova_parte(tipo, numero, nome=None):
        # Recado no FIM da parte anterior ("// bateria entra") fala do que vem
        # depois: passa para o comeco desta.
        if partes:
            anterior, fim = partes[-1]["linhas"], []
            while anterior and (anterior[-1] == "" or _recado(anterior[-1])):
                linha = anterior.pop()
                if linha:
                    fim.insert(0, linha)
            recados[:0] = fim
        contagem[tipo] = contagem.get(tipo, 0) + 1
        n = numero if numero is not None else (contagem[tipo] if tipo in ("verso", "outro") else None)
        sigla = SIGLAS[tipo] + (str(n) if n is not None else "")
        while sigla in por_chave:
            n = (n or 1) + 1
            sigla = SIGLAS[tipo] + str(n)
        parte = {"id": sigla, "tipo": tipo, "nome": nome or (NOMES[tipo] + (" " + str(n) if n and tipo != "refrao" else "")),
                 "linhas": []}
        partes.append(parte)
        por_chave[sigla] = parte
        return parte

    def chave_de(tipo, numero):
        if numero is not None:
            return SIGLAS[tipo] + str(numero)
        candidatas = [p for p in partes if p["tipo"] == tipo]
        return candidatas[-1]["id"] if candidatas else None

    for i, crua in enumerate(linhas_cruas):
        linha = _limpar(crua)
        if not linha:
            atual = None if atual is not None and atual.get("_sem_rotulo") else atual
            if atual is not None and atual["linhas"] and atual["linhas"][-1] != "":
                atual["linhas"].append("")       # quebra de slide sugerida pelo proprio mapa
            continue
        if linha.startswith("#"):
            continue
        if linha.startswith("//"):
            # Recado para quem canta: vale para o que vem DEPOIS. Fica na parte
            # aberta (o montador de slides o poe no inicio do proximo slide)
            # ou espera a proxima parte comecar.
            if atual is not None:
                atual["linhas"].append(linha)
            else:
                recados.append(linha)
            continue
        if linha_de_acordes(linha) or _SO_TEMPO.match(linha):
            m = re.match(r"^\s*tom\s*[:\-]?\s*([A-G][#b]?m?)\b", linha, re.IGNORECASE)
            if m:
                meta["tom"] = m.group(1)
            continue
        seguinte_vazia = i + 1 >= len(linhas_cruas) or not _limpar(linhas_cruas[i + 1])
        # "ÚNICO" / "FERNANDINHO" / linha em branco: titulo e artista em duas
        # linhas no topo (como o Holyrics e muitos sites copiam).
        if (not meta["titulo"] and not partes and i == 0 and i + 2 < len(linhas_cruas)
                and _limpar(linhas_cruas[1]) and not _limpar(linhas_cruas[2])
                and len(linha) <= 40 and len(_limpar(linhas_cruas[1])) <= 40
                and not _qual_rotulo(linha) and not _qual_rotulo(_limpar(linhas_cruas[1]))
                and not _SO_TEMPO.match(_limpar(linhas_cruas[1]))):
            meta["titulo"] = linha
            meta["artista"] = _limpar(linhas_cruas[1])
            linhas_cruas[1] = ""
            continue
        if (not meta["titulo"] and not partes and i < 3 and not _qual_rotulo(linha)
                and (seguinte_vazia or re.search(r"\s[\-–|]\s", linha)
                     or _SO_TEMPO.match(linhas_cruas[i + 1] if i + 1 < len(linhas_cruas) else ""))):
            # Primeira linha "Titulo - Artista" de quase todo mapa.
            pedacos = re.split(r"\s+[\-–|]\s+", linha, maxsplit=1)
            meta["titulo"] = pedacos[0].strip()
            if len(pedacos) > 1:
                meta["artista"] = pedacos[1].strip()
            continue
        rot = _qual_rotulo(linha)
        if rot:
            tipo, numero, reps, resto = rot
            chave = chave_de(tipo, numero)
            # Rotulo sozinho de uma parte que ja existe = repetir essa parte.
            if chave and chave in por_chave and por_chave[chave]["linhas"] and not resto:
                proxima = next((_limpar(x) for x in linhas_cruas[i + 1:] if _limpar(x)), "")
                if not proxima or _qual_rotulo(proxima) or linha_de_acordes(proxima):
                    ordem.extend([chave] * reps)
                    atual = None
                    continue
            atual = nova_parte(tipo, numero)
            ordem.extend([atual["id"]] * reps)
            atual["linhas"].extend(recados)
            recados = []
            if resto:
                atual["linhas"].append(resto)
            continue
        if atual is None:
            atual = nova_parte("verso", None)
            atual["_sem_rotulo"] = True
            sem_rotulo.add(atual["id"])
            ordem.append(atual["id"])
            atual["linhas"].extend(recados)
            recados = []
        rep = _REPETE.search(linha)
        if rep and len(linha) > 6:
            vezes = int(next(g for g in rep.groups() if g))
            linha = _REPETE.sub("", linha).strip()
            atual["linhas"].append(linha)
            for _ in range(vezes - 1):
                atual["linhas"].append(linha)
            continue
        atual["linhas"].append(linha)

    for parte in partes:
        parte.pop("_sem_rotulo", None)
        while parte["linhas"] and parte["linhas"][-1] == "":
            parte["linhas"].pop()
    # A mesma parte escrita de novo, igualzinha ("Refrão" com a letra toda
    # outra vez), e repeticao: some a copia e a ordem aponta para a primeira.
    vistas, trocar = {}, {}
    for parte in list(partes):
        assinatura = (parte["tipo"], tuple(x for x in parte["linhas"] if x))
        if parte["linhas"] and assinatura in vistas:
            trocar[parte["id"]] = vistas[assinatura]
            partes.remove(parte)
        else:
            vistas.setdefault(assinatura, parte["id"])
    ordem = [trocar.get(pid, pid) for pid in ordem]
    if sem_rotulo:
        ordem, rotulou = _rotular_sem_rotulo(partes, ordem, sem_rotulo)
        if rotulou:
            avisos.append("Sem rótulos: dividi pelas linhas em branco e o trecho que mais repete virou Refrão. Confira.")
        else:
            avisos.append("Trechos sem rótulo viraram versos. Confira.")
    vazias = [p["id"] for p in partes if not p["linhas"]]
    if vazias:
        avisos.append("Partes sem letra: {} (instrumental?)".format(", ".join(vazias)))
    if not partes:
        avisos.append("Não achei letra neste texto.")
    if not meta["titulo"]:
        avisos.append("Sem título: escreva antes de salvar.")
    return {"titulo": meta["titulo"], "artista": meta["artista"], "tom": meta["tom"],
            "partes": partes, "ordem": ordem, "avisos": avisos}


def _quebrar_linha(linha, max_chars):
    if len(linha) <= max_chars:
        return [linha]
    palavras, saida, atual = linha.split(), [], ""
    for p in palavras:
        if atual and len(atual) + 1 + len(p) > max_chars:
            saida.append(atual)
            atual = p
        else:
            atual = (atual + " " + p).strip()
    if atual:
        saida.append(atual)
    return saida


def slides_da_parte(parte, linhas_por_slide=2, max_chars=40):
    """Os slides de uma parte. Respeita a linha em branco do mapa como quebra
    preferida; dentro de cada bloco, agrupa `linhas_por_slide` linhas."""
    blocos, bloco = [], []
    for linha in parte["linhas"]:
        if linha == "":
            if bloco:
                blocos.append(bloco)
            bloco = []
            continue
        # "//recado" e instrucao para a banda: nao quebra nem conta como linha do telao.
        bloco.extend([linha] if _recado(linha) else _quebrar_linha(linha, max_chars))
    if bloco:
        blocos.append(bloco)
    slides = []
    for b in blocos:
        atual, letra = [], 0
        for linha in b:
            # O recado abre o slide seguinte (vale para o que vem depois),
            # e a letra cheia tambem.
            if (_recado(linha) and letra > 0) or (not _recado(linha) and letra == linhas_por_slide):
                slides.append(atual)
                atual, letra = [], 0
            atual.append(linha)
            letra += 0 if _recado(linha) else 1
        if atual:
            slides.append(atual)
    return slides


def _recado(linha):
    return linha.lstrip().startswith("//")


def montar_slides(mapa, linhas_por_slide=2, max_chars=40, expandir=True):
    """[{parte, nome, linhas}] na ordem do mapa (com as repeticoes, se
    `expandir`; senao cada parte uma vez, na ordem em que aparece)."""
    por_id = {p["id"]: p for p in mapa["partes"]}
    ordem = mapa["ordem"] if expandir else list(dict.fromkeys(mapa["ordem"]))
    saida = []
    for pid in ordem:
        parte = por_id.get(pid)
        if parte is None:
            continue
        for linhas in slides_da_parte(parte, linhas_por_slide, max_chars):
            saida.append({"parte": pid, "nome": parte["nome"], "linhas": linhas})
    return saida


def texto_para_holyrics(mapa, linhas_por_slide=2, max_chars=40, expandir=False):
    """Texto pronto para colar/importar no Holyrics: uma linha em branco entre
    slides. Sem repetir partes por padrao (o Holyrics repete pela ordem dele);
    com `expandir`, a letra sai na ordem do mapa, slide a slide."""
    blocos = []
    for slide in montar_slides(mapa, linhas_por_slide, max_chars, expandir):
        blocos.append("\n".join(slide["linhas"]))
    return "\n\n".join(blocos)


def mapa_de_slides(titulo, slides_textos):
    """Mapa a partir dos slides que ja estao no Holyrics (lista de textos):
    para comparar com um mapa novo. Sem rotulos, cada slide vira um bloco."""
    linhas = []
    for texto in slides_textos:
        linhas.extend([_limpar(x) for x in str(texto or "").split("\n") if _limpar(x)])
        linhas.append("")
    parte = {"id": "v1", "tipo": "verso", "nome": "Letra", "linhas": linhas[:-1] if linhas else []}
    return {"titulo": titulo, "artista": "", "tom": "", "partes": [parte], "ordem": ["v1"], "avisos": []}


# -- duplicidade e comparacao ------------------------------------------------------

def _normal(texto):
    texto = sem_acento(texto)
    texto = re.sub(r"\(.*?\)|\[.*?\]", " ", texto)
    texto = re.sub(r"[^a-z0-9 ]+", " ", texto)
    return re.sub(r"\s+", " ", texto).strip()


def titulo_normal(titulo):
    """'Bondade de Deus - Isaias Saad (Ao Vivo)' -> 'bondade de deus'."""
    base = re.split(r"\s+[\-–|]\s+", str(titulo or ""), maxsplit=1)[0]
    return _normal(base)


def _palavras(texto):
    return set(w for w in _normal(texto).split() if len(w) > 2)


def letra_corrida(mapa):
    return " ".join(" ".join(p["linhas"]) for p in mapa["partes"])


def parecidas(titulo, letra, acervo, limite=0.6):
    """Musicas do acervo que podem ser a mesma: [{id, titulo, nota, motivo}].

    `acervo`: [{id, titulo|title, letra?}]. Titulo igual (sem acento, sem
    artista) ja conta; com letra, a sobreposicao de palavras decide."""
    alvo_t = titulo_normal(titulo)
    alvo_l = _palavras(letra)
    achadas = []
    for m in acervo or []:
        t = m.get("titulo") or m.get("title") or ""
        nota_t = difflib.SequenceMatcher(None, alvo_t, titulo_normal(t)).ratio() if alvo_t else 0.0
        nota_l = 0.0
        if alvo_l and m.get("letra"):
            outras = _palavras(m["letra"])
            if outras:
                nota_l = len(alvo_l & outras) / float(len(alvo_l | outras))
        nota = max(nota_t, nota_l if nota_l > 0.35 else 0.0, (nota_t + nota_l) / 2)
        if nota >= limite:
            motivo = "mesmo título" if nota_t > 0.92 else ("letra parecida" if nota_l >= nota_t else "título parecido")
            achadas.append({"id": str(m.get("id")), "titulo": t, "nota": round(nota, 2), "motivo": motivo})
    achadas.sort(key=lambda x: -x["nota"])
    return achadas[:8]


def comparar(atual_slides, novo_slides):
    """Diferenca slide a slide entre o que esta no Holyrics e o mapa novo.

    Recebe listas de textos (um por slide). Devolve {iguais, mudancas:
    [{tipo: igual|mudou|novo|saiu, antes, depois}], resumo}."""
    a = ["\n".join(_limpar(x) for x in str(s).split("\n") if _limpar(x)) for s in atual_slides or []]
    b = ["\n".join(_limpar(x) for x in str(s).split("\n") if _limpar(x)) for s in novo_slides or []]
    chave = lambda s: _normal(s)
    m = difflib.SequenceMatcher(None, [chave(x) for x in a], [chave(x) for x in b], autojunk=False)
    mudancas = []
    for op, i1, i2, j1, j2 in m.get_opcodes():
        if op == "equal":
            for k in range(i2 - i1):
                mudancas.append({"tipo": "igual", "antes": a[i1 + k], "depois": b[j1 + k]})
        elif op == "replace":
            for k in range(max(i2 - i1, j2 - j1)):
                antes = a[i1 + k] if i1 + k < i2 else None
                depois = b[j1 + k] if j1 + k < j2 else None
                tipo = "mudou" if antes is not None and depois is not None else ("saiu" if depois is None else "novo")
                mudancas.append({"tipo": tipo, "antes": antes, "depois": depois})
        elif op == "delete":
            for k in range(i1, i2):
                mudancas.append({"tipo": "saiu", "antes": a[k], "depois": None})
        elif op == "insert":
            for k in range(j1, j2):
                mudancas.append({"tipo": "novo", "antes": None, "depois": b[k]})
    conta = {t: sum(1 for x in mudancas if x["tipo"] == t) for t in ("igual", "mudou", "novo", "saiu")}
    iguais = conta["mudou"] == conta["novo"] == conta["saiu"] == 0
    resumo = "igual ao que está no Holyrics" if iguais else "{} iguais, {} mudaram, {} novos, {} saíram".format(
        conta["igual"], conta["mudou"], conta["novo"], conta["saiu"])
    return {"iguais": iguais, "mudancas": mudancas, "resumo": resumo, "conta": conta}


def validar_mapa(mapa):
    """Lista de problemas que impedem salvar (vazia = pode)."""
    problemas = []
    if not str(mapa.get("titulo") or "").strip():
        problemas.append("falta o título")
    ids = [p.get("id") for p in mapa.get("partes") or []]
    if not ids:
        problemas.append("não há partes com letra")
    if len(set(ids)) != len(ids):
        problemas.append("há partes com o mesmo id")
    if any(pid not in ids for pid in mapa.get("ordem") or []):
        problemas.append("a ordem cita uma parte que não existe")
    if not mapa.get("ordem"):
        problemas.append("a ordem está vazia")
    return problemas
