"""Imagens e apresentacoes para o telao.

PowerPoint NUNCA abre no Holyrics (relato da igreja: causa falhas). A Ponte
converte a apresentacao em imagens ANTES, numa subpasta da pasta de imagens
do Holyrics, e o telao mostra imagem por imagem (ShowImage). O mesmo vale
para PDF de apresentacao.

Conversores, do preferido ao ultimo (o primeiro que existir no PC):
  PowerPoint (Windows, pelo proprio PowerPoint em segundo plano, via COM)
  LibreOffice (soffice --headless: pptx/odp -> pdf)
  PDF -> PNG: PyMuPDF (se instalado), pdftoppm (Poppler) ou Ghostscript
Nenhum deles vai no requirements.txt: e opcional, e a tela diz o que falta.
NADA DISTO FOI TESTADO NO PC DA IGREJA.
"""

import datetime
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import unicodedata
import zlib

IMAGENS = {b"\x89PNG": ".png", b"\xff\xd8\xff": ".jpg", b"GIF8": ".gif", b"BM": ".bmp"}
APRESENTACOES = (".pptx", ".ppt", ".odp", ".key")
LIMITE_BYTES = 80 * 1024 * 1024
LIMITE_VIDEO = 300 * 1024 * 1024
SUBPASTA = "Ponte"


class ErroMidia(Exception):
    pass


def tipo_da_imagem(dados):
    for assinatura, ext in IMAGENS.items():
        if dados[:len(assinatura)] == assinatura:
            return ext
    if dados[:4] == b"RIFF" and dados[8:12] == b"WEBP":
        return ".webp"
    return None


def nome_seguro(nome, padrao="arquivo"):
    base = os.path.basename(str(nome or "")).strip()
    base = re.sub(r"[^\w.\- ]+", "", base, flags=re.UNICODE).strip(" .")
    base = re.sub(r"\s+", "-", base)
    return (base or padrao)[:80]


def pasta_do_dia(raiz_imagens, hoje=None):
    """(pasta no disco, prefixo para o ShowImage) da subpasta de hoje."""
    dia = hoje or datetime.date.today().isoformat()
    relativo = SUBPASTA + "/" + dia
    return os.path.join(raiz_imagens, SUBPASTA, dia), relativo


# A tela preta do teatro quando nao ha nada no telao: o Holyrics recusa o F10
# sem apresentacao no ar ("No presentation available"), mas mostra uma imagem.
IMAGEM_PRETA = SUBPASTA + "/tela-preta.png"


def _png_preto(largura, altura):
    """Um PNG RGB todo preto, so com a biblioteca padrao."""
    def bloco(tipo, dados):
        return struct.pack(">I", len(dados)) + tipo + dados + struct.pack(">I", zlib.crc32(tipo + dados) & 0xFFFFFFFF)
    linha = b"\x00" * (1 + largura * 3)             # filtro 0 + os pixels
    return (b"\x89PNG\r\n\x1a\n" + bloco(b"IHDR", struct.pack(">IIBBBBB", largura, altura, 8, 2, 0, 0, 0))
            + bloco(b"IDAT", zlib.compress(linha * altura, 9)) + bloco(b"IEND", b""))


def imagem_preta(raiz_imagens, largura=1920, altura=1080):
    """Garante a imagem preta na pasta de imagens do Holyrics e devolve o
    caminho dela para o ShowImage ("Ponte/tela-preta.png"). None sem a pasta.
    So escreve no disco na primeira vez."""
    if not raiz_imagens or not os.path.isdir(raiz_imagens):
        return None
    destino = os.path.join(raiz_imagens, *IMAGEM_PRETA.split("/"))
    if not os.path.isfile(destino) or not os.path.getsize(destino):
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        provisorio = destino + ".tmp"
        with open(provisorio, "wb") as arq:
            arq.write(_png_preto(largura, altura))
        os.replace(provisorio, destino)
    return IMAGEM_PRETA


VIDEOS = (".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".wmv", ".mpg", ".mpeg")


def tipo_do_video(dados, nome=""):
    """A extensao certa do video, olhando o conteudo (nao so o nome)."""
    if dados[4:8] == b"ftyp":
        return ".mov" if dados[8:10] == b"qt" else ".mp4"
    if dados[:4] == b"\x1a\x45\xdf\xa3":
        return ".webm" if str(nome).lower().endswith(".webm") else ".mkv"
    if dados[:4] == b"RIFF" and dados[8:12] == b"AVI ":
        return ".avi"
    if dados[:4] == b"\x30\x26\xb2\x75":
        return ".wmv"
    if dados[:4] in (b"\x00\x00\x01\xba", b"\x00\x00\x01\xb3"):
        return ".mpg"
    return None


def pasta_de_videos(raiz_imagens):
    """files/media/video ao lado de files/media/image."""
    if not raiz_imagens:
        return None
    irma = os.path.join(os.path.dirname(os.path.normpath(raiz_imagens)), "video")
    return irma if os.path.isdir(irma) else None


def _ordem_natural(nome):
    """"slide 2" antes de "slide 10", sem diferenca de maiuscula."""
    return [int(p) if p.isdigit() else p.lower() for p in re.split(r"(\d+)", nome)]


def imagens_da_pasta(raiz_imagens, pasta):
    """Os arquivos de imagem de uma pasta das imagens do Holyrics, na ordem
    natural do nome, relativos a raiz ("Avisos/01.jpg"). None se a pasta nao
    existe ou fica fora da raiz."""
    if not raiz_imagens or not pasta:
        return None
    raiz = os.path.realpath(raiz_imagens)
    caminho = os.path.realpath(os.path.join(raiz, pasta))
    if os.path.dirname(caminho) != raiz or not os.path.isdir(caminho):
        return None
    nomes = [f for f in os.listdir(caminho) if f.lower().endswith(EXT_IMAGENS) and not f.startswith(".")]
    return [pasta + "/" + f for f in sorted(nomes, key=_ordem_natural)]


EXT_IMAGENS = (".jpg", ".jpeg", ".png", ".bmp", ".gif", ".webp")


def acervo_do_holyrics(raiz_imagens):
    """Tudo o que a equipe pos na pasta de midia do Holyrics (12/12/2026):
    as pastas de imagens (menos a da Ponte, que e a biblioteca), as imagens
    soltas na raiz e os videos. A mexida por ultimo primeiro."""
    pastas, soltas, videos = [], [], []
    if raiz_imagens and os.path.isdir(raiz_imagens):
        for nome in os.listdir(raiz_imagens):
            if nome.startswith(".") or nome == SUBPASTA:
                continue
            caminho = os.path.join(raiz_imagens, nome)
            try:
                if os.path.isdir(caminho):
                    arquivos = [f for f in os.listdir(caminho) if f.lower().endswith(EXT_IMAGENS) and not f.startswith(".")]
                    if arquivos:
                        mudou = max(os.path.getmtime(os.path.join(caminho, f)) for f in arquivos)
                        pastas.append({"nome": nome, "imagens": len(arquivos), "mudou": int(mudou)})
                elif nome.lower().endswith(EXT_IMAGENS):
                    soltas.append({"nome": nome, "ref": nome, "mudou": int(os.path.getmtime(caminho))})
            except OSError:
                continue
    raiz_videos = pasta_de_videos(raiz_imagens)
    if raiz_videos:
        for pasta_atual, subpastas, arquivos in os.walk(raiz_videos):
            fundo = os.path.relpath(pasta_atual, raiz_videos).count(os.sep) + (0 if pasta_atual == raiz_videos else 1)
            subpastas[:] = [d for d in subpastas if not d.startswith(".")] if fundo < 2 else []
            for f in arquivos:
                if f.startswith(".") or not f.lower().endswith(VIDEOS):
                    continue
                relativo = os.path.relpath(os.path.join(pasta_atual, f), raiz_videos).replace(os.sep, "/")
                try:
                    mudou = int(os.path.getmtime(os.path.join(pasta_atual, f)))
                except OSError:
                    continue
                videos.append({"nome": f, "ref": relativo, "mudou": mudou})
    for lista in (pastas, soltas, videos):
        lista.sort(key=lambda x: -x["mudou"])
    return {"pastas": pastas, "imagens": soltas, "videos": videos}


def _palavras(texto):
    """'Céu_Estrelado (4K).mp4' -> ['ceu', 'estrelado', '4k'] (sem a extensao)."""
    texto = os.path.splitext(os.path.basename(str(texto or "")))[0] if "." in str(texto or "") else str(texto or "")
    texto = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode().lower()
    return re.findall(r"[a-z0-9]+", texto)


def achar_pelo_nome(raiz_imagens, nome):
    """O video ou a imagem do Holyrics com o nome de uma tela do teatro
    ('ceu_estrelado' acha 'Céu estrelado.mp4'), como {tipo, ref}. Primeiro o
    nome igual; senao, o arquivo que tem todas as palavras. Dois candidatos
    empatados: None, para ninguem projetar o arquivo errado."""
    alvo = _palavras(nome)
    if not alvo:
        return None
    acervo = acervo_do_holyrics(raiz_imagens)
    itens = [("video", v) for v in acervo["videos"]] + [("imagem", i) for i in acervo["imagens"]]
    for regra in (lambda p: p == alvo, lambda p: all(w in p for w in alvo)):
        achados = [{"tipo": t, "ref": i["ref"]} for t, i in itens if regra(_palavras(i["nome"]))]
        if len(achados) == 1:
            return achados[0]
        if achados:
            return None
    return None


def arquivo_de_midia(raiz, relativo, extensoes):
    """O caminho no disco de `relativo` dentro de `raiz`, so se existir, ficar
    dentro dela e tiver uma das extensoes. Para as miniaturas da previa."""
    if not raiz or not relativo:
        return None
    base = os.path.realpath(raiz)
    caminho = os.path.realpath(os.path.join(base, str(relativo)))
    if not caminho.startswith(base + os.sep) or not caminho.lower().endswith(extensoes) or not os.path.isfile(caminho):
        return None
    return caminho


def importar_video(dados, nome, raiz_videos, hoje=None):
    if not raiz_videos or not os.path.isdir(raiz_videos):
        raise ErroMidia("não achei a pasta de vídeos do Holyrics (files/media/video)")
    if len(dados) > LIMITE_VIDEO:
        raise ErroMidia("o vídeo é grande demais para importar por aqui (copie direto na pasta do Holyrics)")
    ext = tipo_do_video(dados, nome)
    if ext is None:
        raise ErroMidia("isso não parece um vídeo")
    return _gravar(dados, nome, raiz_videos, ext, "video", hoje)


def biblioteca(raiz_imagens, dias=14):
    """O que a Ponte ja importou (Ponte/<dia>/...), dos ultimos dias."""
    saida = []
    for raiz, tipo in ((raiz_imagens, "imagem"), (pasta_de_videos(raiz_imagens), "video")):
        base = os.path.join(raiz, SUBPASTA) if raiz else None
        if not base or not os.path.isdir(base):
            continue
        for dia in sorted(os.listdir(base), reverse=True)[:dias]:
            pasta = os.path.join(base, dia)
            if not os.path.isdir(pasta):
                continue
            for nome in sorted(os.listdir(pasta)):
                caminho = os.path.join(pasta, nome)
                relativo = SUBPASTA + "/" + dia + "/" + nome
                if os.path.isdir(caminho):
                    arquivos = sorted(f for f in os.listdir(caminho) if f.lower().endswith(".png"))
                    if arquivos:
                        saida.append({"tipo": "apresentacao", "dia": dia, "titulo": nome,
                                      "ref": {"pasta": relativo, "arquivos": [relativo + "/" + f for f in arquivos]},
                                      "detalhe": "{} imagens".format(len(arquivos))})
                elif not nome.startswith("."):
                    saida.append({"tipo": tipo, "dia": dia, "titulo": nome, "ref": relativo, "detalhe": ""})
    return saida


def _gravar(dados, nome, raiz, ext, padrao, hoje):
    pasta, relativo = pasta_do_dia(raiz, hoje)
    os.makedirs(pasta, exist_ok=True)
    base = os.path.splitext(nome_seguro(nome, padrao))[0]
    final = base + ext
    n = 2
    while os.path.exists(os.path.join(pasta, final)):
        final = "{}-{}{}".format(base, n, ext)
        n += 1
    temp = os.path.join(pasta, "." + final + ".tmp")
    with open(temp, "wb") as arq:
        arq.write(dados)
    os.replace(temp, os.path.join(pasta, final))
    return relativo + "/" + final


def importar_imagem(dados, nome, raiz_imagens, hoje=None):
    """Grava a imagem na pasta do Holyrics. Devolve o nome para o ShowImage."""
    if not raiz_imagens or not os.path.isdir(raiz_imagens):
        raise ErroMidia("não sei onde fica a pasta de imagens do Holyrics (palavra.pasta_no_disco)")
    if len(dados) > LIMITE_BYTES:
        raise ErroMidia("a imagem é grande demais")
    ext = tipo_da_imagem(dados)
    if ext is None:
        raise ErroMidia("isso não parece uma imagem (PNG, JPG, GIF, BMP ou WEBP)")
    return _gravar(dados, nome, raiz_imagens, ext, "imagem", hoje)


# -- conversores -------------------------------------------------------------------

def _no_windows():
    return sys.platform.startswith("win")


def _achar(programa, extras=()):
    caminho = shutil.which(programa)
    if caminho:
        return caminho
    for c in extras:
        if os.path.exists(c):
            return c
    return None


def _soffice():
    return _achar("soffice", (r"C:\Program Files\LibreOffice\program\soffice.exe",
                              r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
                              "/Applications/LibreOffice.app/Contents/MacOS/soffice"))


def _tem_pymupdf():
    try:
        import fitz  # noqa: F401
        return True
    except Exception:
        return False


def conversores():
    """O que este PC tem para converter. Nao abre nada: so procura."""
    return {
        "powerpoint": _no_windows() and bool(_achar("powershell")),
        "libreoffice": bool(_soffice()),
        "pymupdf": _tem_pymupdf(),
        "pdftoppm": bool(_achar("pdftoppm")),
        "ghostscript": bool(_achar("gswin64c") or _achar("gs")),
    }


_PS_EXPORTAR = r"""
$ErrorActionPreference = 'Stop'
$ppt = New-Object -ComObject PowerPoint.Application
try {
  $pres = $ppt.Presentations.Open($env:PONTE_ENTRADA, $true, $false, $false)
  $i = 1
  foreach ($s in $pres.Slides) {
    $s.Export((Join-Path $env:PONTE_SAIDA ('{0:D3}.png' -f $i)), 'PNG', 1920, 1080)
    $i++
  }
  $pres.Close()
} finally { $ppt.Quit() }
"""


def _rodar(comando, env=None, tempo=180):
    resultado = subprocess.run(comando, capture_output=True, timeout=tempo, env=env,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if resultado.returncode != 0:
        raise ErroMidia((resultado.stderr or resultado.stdout or b"").decode("utf-8", "replace")[-300:] or "falhou")


def _pptx_por_powerpoint(entrada, saida):
    env = dict(os.environ, PONTE_ENTRADA=os.path.abspath(entrada), PONTE_SAIDA=os.path.abspath(saida))
    _rodar(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", _PS_EXPORTAR], env=env)


def _para_pdf_por_libreoffice(entrada, pasta):
    _rodar([_soffice(), "--headless", "--convert-to", "pdf", "--outdir", pasta, entrada])
    pdf = os.path.join(pasta, os.path.splitext(os.path.basename(entrada))[0] + ".pdf")
    if not os.path.exists(pdf):
        raise ErroMidia("o LibreOffice não gerou o PDF")
    return pdf


def _pdf_para_png(pdf, saida, largura=1920):
    disp = conversores()
    if disp["pymupdf"]:
        import fitz
        doc = fitz.open(pdf)
        for n, pagina in enumerate(doc, start=1):
            escala = largura / float(pagina.rect.width or largura)
            pagina.get_pixmap(matrix=fitz.Matrix(escala, escala)).save(os.path.join(saida, "{:03d}.png".format(n)))
        return
    if disp["pdftoppm"]:
        _rodar([_achar("pdftoppm"), "-png", "-scale-to-x", str(largura), "-scale-to-y", "-1", pdf, os.path.join(saida, "p")])
        for n, nome in enumerate(sorted(f for f in os.listdir(saida) if f.startswith("p") and f.endswith(".png")), start=1):
            os.replace(os.path.join(saida, nome), os.path.join(saida, "{:03d}.png".format(n)))
        return
    if disp["ghostscript"]:
        gs = _achar("gswin64c") or _achar("gs")
        _rodar([gs, "-dSAFER", "-dBATCH", "-dNOPAUSE", "-sDEVICE=png16m", "-r144",
                "-sOutputFile=" + os.path.join(saida, "%03d.png"), pdf])
        return
    raise ErroMidia("não há conversor de PDF neste PC (instale o PyMuPDF, o Poppler ou o Ghostscript)")


def converter(dados, nome, raiz_imagens, hoje=None):
    """Apresentacao (pptx/ppt/odp/pdf) -> imagens na pasta do Holyrics.

    Devolve {"pasta": relativo, "arquivos": ["Ponte/<dia>/<nome>/001.png", ...]}.
    Converte numa pasta temporaria e so copia no fim: se falhar no meio,
    nada pela metade fica na pasta do Holyrics."""
    if not raiz_imagens or not os.path.isdir(raiz_imagens):
        raise ErroMidia("não sei onde fica a pasta de imagens do Holyrics (palavra.pasta_no_disco)")
    if len(dados) > LIMITE_BYTES:
        raise ErroMidia("o arquivo é grande demais")
    seguro = nome_seguro(nome, "apresentacao")
    ext = os.path.splitext(seguro)[1].lower()
    eh_pdf = dados[:5] == b"%PDF-"
    if not eh_pdf and ext not in APRESENTACOES:
        raise ErroMidia("formato não suportado: envie PPTX, PPT, ODP ou PDF")
    trabalho = tempfile.mkdtemp(prefix="ponte-conv-")
    try:
        entrada = os.path.join(trabalho, "entrada" + (".pdf" if eh_pdf else ext))
        with open(entrada, "wb") as arq:
            arq.write(dados)
        saida = os.path.join(trabalho, "png")
        os.makedirs(saida)
        disp = conversores()
        if eh_pdf:
            _pdf_para_png(entrada, saida)
        elif disp["powerpoint"]:
            try:
                _pptx_por_powerpoint(entrada, saida)
            except Exception as erro:
                if not disp["libreoffice"]:
                    raise ErroMidia("o PowerPoint não converteu: {}".format(str(erro)[:160]))
                _pdf_para_png(_para_pdf_por_libreoffice(entrada, trabalho), saida)
        elif disp["libreoffice"]:
            _pdf_para_png(_para_pdf_por_libreoffice(entrada, trabalho), saida)
        else:
            raise ErroMidia("este PC não tem PowerPoint nem LibreOffice para converter a apresentação")
        imagens = sorted(f for f in os.listdir(saida) if f.lower().endswith(".png"))
        if not imagens:
            raise ErroMidia("a conversão não gerou nenhuma imagem")
        pasta_dia, relativo_dia = pasta_do_dia(raiz_imagens, hoje)
        base = os.path.splitext(seguro)[0]
        final, n = base, 2
        while os.path.exists(os.path.join(pasta_dia, final)):
            final = "{}-{}".format(base, n)
            n += 1
        destino = os.path.join(pasta_dia, final)
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        shutil.copytree(saida, destino)
        relativo = relativo_dia + "/" + final
        return {"pasta": relativo, "arquivos": [relativo + "/" + f for f in imagens]}
    finally:
        shutil.rmtree(trabalho, ignore_errors=True)


# -- texto de PDF (mapa musical) ------------------------------------------------------

def texto_do_pdf(dados):
    """Texto de um PDF de mapa musical. (texto, aviso).

    PyPDF/PyMuPDF quando instalados; senao, uma leitura simples dos textos
    do PDF (funciona com PDF gerado por Word/Docs com fonte comum). PDF
    digitalizado (foto) nao tem texto: a tela pede para colar a letra."""
    if dados[:5] != b"%PDF-":
        raise ErroMidia("isso não é um PDF")
    if _tem_pymupdf():
        import fitz
        doc = fitz.open(stream=dados, filetype="pdf")
        # Por blocos: cada paragrafo (estrofe) separado por linha em branco.
        blocos = []
        for p in doc:
            for b in p.get_text("blocks"):
                if len(b) > 4 and str(b[4]).strip():
                    blocos.append(str(b[4]).strip())
        texto = "\n\n".join(blocos)
        return texto, None if texto.strip() else "o PDF não tem texto (digitalizado?): cole a letra"
    try:
        import pypdf
        import io
        leitor = pypdf.PdfReader(io.BytesIO(dados))
        paginas = []
        for p in leitor.pages:
            try:
                # "layout" guarda o espaco entre as estrofes como linha em
                # branco; sem ele a musica inteira vinha num bloco so.
                paginas.append(p.extract_text(extraction_mode="layout") or "")
            except TypeError:
                paginas.append(p.extract_text() or "")
        texto = "\n\n".join(paginas)
        texto = "\n".join(linha.strip() for linha in texto.splitlines())
        texto = re.sub(r"\n{3,}", "\n\n", texto).strip()
        if texto:
            return texto, None
    except ImportError:
        pass
    except Exception:
        pass        # PDF que o pypdf nao abre: tenta a leitura simples abaixo
    texto = _texto_simples(dados)
    if not texto.strip():
        return "", "não consegui ler o texto deste PDF aqui. Cole a letra, ou instale o PyMuPDF neste PC."
    return texto, "leitura simples do PDF: confira as quebras de linha"


def texto_do_docx(dados):
    """Texto de um .docx (Word/Google Docs exportado): um paragrafo por linha;
    paragrafo vazio vira linha em branco (a quebra entre estrofes)."""
    import io
    import zipfile
    from xml.etree import ElementTree
    try:
        with zipfile.ZipFile(io.BytesIO(dados)) as z:
            xml = z.read("word/document.xml")
    except (zipfile.BadZipFile, KeyError):
        raise ErroMidia("isso não é um .docx")
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    raiz = ElementTree.fromstring(xml)
    linhas = []
    for par in raiz.iter(w + "p"):
        pedacos = []
        for no in par.iter():
            if no.tag == w + "t" and no.text:
                pedacos.append(no.text)
            elif no.tag in (w + "br", w + "cr"):
                pedacos.append("\n")
            elif no.tag == w + "tab":
                pedacos.append(" ")
        linhas.append("".join(pedacos))
    texto = "\n".join(linhas)
    return texto, None if texto.strip() else "o documento não tem texto"


def texto_de_arquivo(nome, dados):
    """(texto, aviso) de um PDF, .docx ou .txt de letra."""
    ext = os.path.splitext(str(nome or "").lower())[1]
    if dados[:5] == b"%PDF-" or ext == ".pdf":
        return texto_do_pdf(dados)
    if ext == ".docx" or dados[:2] == b"PK":
        return texto_do_docx(dados)
    if ext in (".txt", ".text", ".md", "") :
        for cod in ("utf-8-sig", "cp1252", "latin-1"):
            try:
                return dados.decode(cod), None
            except UnicodeDecodeError:
                continue
    if ext == ".doc":
        raise ErroMidia(".doc antigo não dá para ler: salve como .docx ou PDF")
    raise ErroMidia("tipo de arquivo não suportado: use PDF, .docx ou .txt")


def _texto_simples(dados):
    import zlib
    saida = []
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", dados, re.S):
        bloco = m.group(1)
        try:
            bloco = zlib.decompress(bloco)
        except zlib.error:
            pass
        for linha in re.finditer(rb"(\[(?:.*?)\]\s*TJ|\((?:\\.|[^\\)])*\)\s*Tj|T\*|Td|TD|ET)", bloco, re.S):
            pedaco = linha.group(1)
            if pedaco in (b"T*", b"ET") or pedaco.endswith((b"Td", b"TD")):
                saida.append("\n")
                continue
            for s in re.finditer(rb"\(((?:\\.|[^\\)])*)\)", pedaco):
                bruto = re.sub(rb"\\([nrt()\\])", lambda x: {b"n": b"\n", b"r": b"", b"t": b" "}.get(x.group(1), x.group(1)), s.group(1))
                bruto = re.sub(rb"\\(\d{3})", lambda x: bytes([int(x.group(1), 8)]), bruto)
                saida.append(bruto.decode("latin-1"))
    texto = "".join(saida)
    texto = re.sub(r"\n{3,}", "\n\n", texto)
    return texto


# -- mapa por link do Google Drive / Docs ----------------------------------------------
_DRIVE_ID = re.compile(r"(?:/d/|[?&]id=)([A-Za-z0-9_-]{20,})")
LIMITE_LINK = 20 * 1024 * 1024


def baixar_do_drive(url, buscar=None):
    """Link de compartilhamento do Google Drive/Docs -> (bytes, tipo).

    So aceita drive.google.com e docs.google.com, e so arquivos com
    "qualquer pessoa com o link" (a Ponte nao entra na conta de ninguem).
    Documento do Google Docs vem como texto; arquivo do Drive, como PDF."""
    import urllib.parse
    partes = urllib.parse.urlsplit(str(url or "").strip())
    if partes.scheme != "https" or partes.netloc not in ("drive.google.com", "docs.google.com"):
        raise ErroMidia("use um link do Google Drive ou do Google Docs")
    achado = _DRIVE_ID.search(partes.path + "?" + partes.query)
    if not achado:
        raise ErroMidia("não achei o arquivo nesse link")
    ident = achado.group(1)
    if partes.netloc == "docs.google.com" and "/document/" in partes.path:
        destino, tipo = "https://docs.google.com/document/d/{}/export?format=txt".format(ident), "texto"
    else:
        destino, tipo = "https://drive.google.com/uc?export=download&id={}".format(ident), "pdf"
    if buscar is None:
        import requests

        def buscar(endereco):
            resposta = requests.get(endereco, timeout=20, stream=True)
            if resposta.status_code != 200:
                raise ErroMidia("o Google respondeu {} (o arquivo está compartilhado com o link?)".format(resposta.status_code))
            dados = resposta.raw.read(LIMITE_LINK + 1, decode_content=True)
            if len(dados) > LIMITE_LINK:
                raise ErroMidia("o arquivo é grande demais")
            return dados
    dados = buscar(destino)
    if tipo == "pdf" and dados[:5] != b"%PDF-":
        raise ErroMidia("o link não devolveu um PDF (o arquivo está compartilhado com \"qualquer pessoa com o link\"?)")
    return dados, tipo
