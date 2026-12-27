"""Modelo digital configuravel do templo (spec §7).

Um modelo e um JSON versionado: o espaco (dimensoes, elementos fisicos), a
biblioteca de TIPOS de equipamento (com capacidades e canais), as INSTANCIAS
(onde cada refletor/camera esta), os GRUPOS (membros configuraveis) e os
VINCULOS de controle (id logico -> adaptador/universo/endereco). Nada aqui
fixa quantidade de luz, camera ou grupo: o modelo diz.

Contratos:
  * o modelo nao conhece DMX alem do endereco no vinculo; quem traduz
    intencao em canal e o adaptador (ponte/luz_ajustes.py, luzes.py);
  * o renderizador (templo.js) desenha o modelo e um estado VIRTUAL; nunca
    manda comando;
  * mexer no modelo (mover, duplicar, apagar objeto) nunca acende luz real
    nem altera cena salva;
  * edicao em RASCUNHO; so vira ATIVO depois de validar; cada ativacao
    guarda a versao anterior; exportar nao leva segredo.

O modelo FIEL depende das fotos, medidas e calibracao na igreja (pendente).
O que existe hoje e um modelo PROVISORIO montado a partir de grupos_de_luz.
"""

import copy
import datetime
import json
import math
import os
import re
import threading

from . import mapa_luz

FORMATO = 1
TIPOS_DE_ELEMENTO = ("palco", "parede", "teto", "telao", "pulpito", "tela", "porta", "plateia", "outro")
CATEGORIAS = ("luz", "camera", "outro")
CAPACIDADES = ("dimmer", "rgb", "branco", "ambar", "pan_tilt", "estrobo", "zoom", "foco")
ADAPTADORES = ("dmx", "nenhum")
_ID = re.compile(r"^[a-z0-9][a-z0-9_\-]{0,39}$")
CHAVES = ("formato", "id", "nome", "versao", "provisorio", "unidades", "dimensoes", "elementos",
          "tipos_de_equipamento", "equipamentos", "grupos", "vinculos", "vistas", "percursos", "movimentos",
          "observacoes", "atualizado_em", "mapa_dmx")
# Vistas que o renderizador conhece (templo-render.js). "2.5d" e a antiga.
TIPOS_DE_VISTA = ("2.5d", "palco", "geral", "superior")
# Movimentos do modelo: geometria no chao (metros), nao unidades DMX.
TIPOS_DE_MOVIMENTO = ("circulo", "pendulo", "varrer", "percurso")


class ErroModelo(Exception):
    pass


def _num(valor, padrao=0.0):
    try:
        n = float(valor)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def forma_valida(m):
    """A ESTRUTURA basica (antes de validar o conteudo): listas de objetos e
    dimensoes num objeto. Sem isto, um JSON torto derrubava a rota."""
    if not isinstance(m, dict) or not isinstance(m.get("dimensoes", {}), dict):
        return False
    for chave in ("elementos", "tipos_de_equipamento", "equipamentos", "grupos", "vinculos", "vistas", "percursos"):
        lista = m.get(chave, [])
        if not isinstance(lista, list) or any(not isinstance(x, dict) for x in lista):
            return False
    for g in m.get("grupos") or []:
        if not isinstance(g.get("membros", []), list):
            return False
    if not isinstance(m.get("movimentos", []), list) or any(not isinstance(x, dict) for x in m.get("movimentos", [])):
        return False
    for t in m.get("tipos_de_equipamento") or []:
        if not isinstance(t.get("canais", {}), dict) or not isinstance(t.get("capacidades", []), list):
            return False
    return True


def validar(m):
    """Lista de problemas (vazia = pode ativar). Nao altera o modelo."""
    p = []
    if not forma_valida(m):
        return ["a estrutura do modelo é inválida"]
    if m.get("formato") != FORMATO:
        p.append("formato desconhecido (esperava {})".format(FORMATO))
    dim = m.get("dimensoes") or {}
    for k in ("largura", "profundidade", "altura"):
        v = _num(dim.get(k))
        if v is None or not 0 < v <= 200:
            p.append("dimensão {} inválida".format(k))

    def ids(lista, nome):
        vistos = set()
        for item in lista:
            i = item.get("id") if isinstance(item, dict) else None
            if not i or not _ID.match(str(i)):
                p.append("{}: id inválido ({!r})".format(nome, i))
            elif i in vistos:
                p.append("{}: id repetido ({})".format(nome, i))
            vistos.add(i)
        return vistos

    elementos = m.get("elementos") or []
    tipos = m.get("tipos_de_equipamento") or []
    equips = m.get("equipamentos") or []
    grupos = m.get("grupos") or []
    vinculos = m.get("vinculos") or []
    ids(elementos, "elemento")
    ids_tipos = ids(tipos, "tipo de equipamento")
    ids_equip = ids(equips, "equipamento")
    ids(grupos, "grupo")
    ids_vinc = ids(vinculos, "vínculo")

    for e in elementos:
        if e.get("tipo") not in TIPOS_DE_ELEMENTO:
            p.append("elemento {}: tipo desconhecido".format(e.get("id")))
        for k in ("x", "y", "z", "largura", "profundidade", "altura"):
            if e.get(k) is not None and _num(e.get(k)) is None:
                p.append("elemento {}: {} não é número".format(e.get("id"), k))
    canais_por_tipo = {}
    for t in tipos:
        if t.get("categoria") not in CATEGORIAS:
            p.append("tipo {}: categoria desconhecida".format(t.get("id")))
        caps = t.get("capacidades") or []
        if any(c not in CAPACIDADES for c in caps):
            p.append("tipo {}: capacidade desconhecida".format(t.get("id")))
        canais = t.get("canais") or {}
        if any(not isinstance(v, int) or not 0 <= v < 64 for v in canais.values()):
            p.append("tipo {}: canal relativo fora de 0..63".format(t.get("id")))
        canais_por_tipo[t.get("id")] = (max(canais.values()) + 1) if canais else 1
    tipo_de = {}
    for e in equips:
        if e.get("tipo") not in ids_tipos:
            p.append("equipamento {}: tipo {} não existe".format(e.get("id"), e.get("tipo")))
        tipo_de[e.get("id")] = e.get("tipo")
        for k in ("x", "y", "z"):
            if _num(e.get(k)) is None:
                p.append("equipamento {}: posição {} inválida".format(e.get("id"), k))
        if e.get("vinculo") and e["vinculo"] not in ids_vinc:
            p.append("equipamento {}: vínculo {} não existe".format(e.get("id"), e["vinculo"]))
    for g in grupos:
        faltam = [x for x in (g.get("membros") or []) if x not in ids_equip]
        if faltam:
            p.append("grupo {}: membros que não existem ({})".format(g.get("id"), ", ".join(map(str, faltam))))
    for e in equips:
        lim = e.get("limites") or {}
        if not isinstance(lim, dict) or any(not isinstance(lim.get(k, [0, 255]), list) or len(lim.get(k, [0, 255])) != 2
                                            for k in ("pan", "tilt")):
            p.append("equipamento {}: limites inválidos".format(e.get("id")))
    # Pares: cabecas do mesmo `par` andam juntas; se uma tem vinculo, a outra
    # tem que ter o MESMO (senao o desenho promete um controle que nao existe).
    pares = {}
    for e in equips:
        if e.get("par"):
            pares.setdefault(str(e["par"]), set()).add(e.get("vinculo") or None)
    for par, vincs in sorted(pares.items()):
        if len(vincs) > 1:
            p.append("par {}: as cabeças estão em vínculos diferentes".format(par))
    for v in m.get("vistas") or []:
        if v.get("tipo") not in TIPOS_DE_VISTA:
            p.append("vista {}: tipo desconhecido".format(v.get("id")))
    ids(m.get("movimentos") or [], "movimento")
    for mv in m.get("movimentos") or []:
        if mv.get("tipo") not in TIPOS_DE_MOVIMENTO:
            p.append("movimento {}: tipo desconhecido".format(mv.get("id")))
        if not (_num(mv.get("segundos")) or 0) > 0:
            p.append("movimento {}: duração inválida".format(mv.get("id")))
        alvos_ok = ids_equip | {g.get("id") for g in grupos}
        if any(a not in alvos_ok for a in mv.get("alvos") or []):
            p.append("movimento {}: aparelho ou grupo que não existe".format(mv.get("id")))
    ids(m.get("percursos") or [], "percurso")
    for pc in m.get("percursos") or []:
        if any(x not in ids_equip for x in pc.get("equipamentos") or []):
            p.append("percurso {}: refletor que não existe".format(pc.get("id")))
        pontos = pc.get("pontos") or []
        if len(pontos) < 2 or any(not isinstance(pt, dict) or _num(pt.get("x")) is None or _num(pt.get("y")) is None for pt in pontos):
            p.append("percurso {}: precisa de 2 ou mais pontos".format(pc.get("id")))
        if not (_num(pc.get("segundos")) or 0) > 0:
            p.append("percurso {}: duração inválida".format(pc.get("id")))
    ocupados = {}
    for v in vinculos:
        if v.get("adaptador") not in ADAPTADORES:
            p.append("vínculo {}: adaptador desconhecido".format(v.get("id")))
            continue
        if v.get("adaptador") == "dmx":
            end = v.get("endereco")
            if not isinstance(end, int) or not 1 <= end <= 512:
                p.append("vínculo {}: endereço DMX fora de 1..512".format(v.get("id")))
                continue
            usados = [e for e in equips if e.get("vinculo") == v.get("id")]
            largura = max([canais_por_tipo.get(tipo_de.get(e["id"]), 1) for e in usados] or [1])
            if end + largura - 1 > 512:
                p.append("vínculo {}: os canais passam de 512".format(v.get("id")))
            chave = (v.get("universo", 1),)
            for c in range(end, end + largura):
                dono = ocupados.get(chave + (c,))
                if dono and dono != v.get("id"):
                    p.append("vínculos {} e {} usam o mesmo canal {}".format(dono, v.get("id"), c))
                    break
                ocupados[chave + (c,)] = v.get("id")
    return p


def avisos(m):
    """O que NAO impede ativar, mas a tela precisa dizer: posicao estimada,
    perfil de canais pendente, aparelho de luz sem vinculo (so desenho),
    calibracao que ainda nao foi conferida."""
    from . import geometria_luz
    saida = []
    if not forma_valida(m):
        return saida
    tipos = {t.get("id"): t for t in m.get("tipos_de_equipamento") or []}
    estimados = [e for e in m.get("equipamentos") or [] if e.get("posicao_estimada")]
    if estimados:
        saida.append("{} aparelho(s) com posição estimada (falta medir na igreja)".format(len(estimados)))
    for t in tipos.values():
        usados = sum(1 for e in m.get("equipamentos") or [] if e.get("tipo") == t.get("id"))
        if usados and t.get("categoria") == "luz" and not t.get("canais"):
            saida.append("{}: perfil de canais pendente ({} aparelho(s) só no desenho)".format(t.get("nome") or t.get("id"), usados))
    sem_vinculo = [e for e in m.get("equipamentos") or [] if (tipos.get(e.get("tipo")) or {}).get("categoria") == "luz"
                   and (tipos.get(e.get("tipo")) or {}).get("canais") and not e.get("vinculo")]
    if sem_vinculo:
        saida.append("{} luz(es) sem endereço DMX: aparecem e se ajustam só no desenho".format(len(sem_vinculo)))
    moveis = [e for e in m.get("equipamentos") or [] if "pan_tilt" in ((tipos.get(e.get("tipo")) or {}).get("capacidades") or [])]
    nao_validadas = [e for e in moveis if geometria_luz.estado(e.get("calibracao")) != "validado"]
    if nao_validadas:
        saida.append("{} cabeça(s) móvel(is) sem calibração validada: mira e movimento real ficam bloqueados".format(len(nao_validadas)))
    return saida


def mesclar_importacao(atual, novo):
    """Um modelo NOVO (ex.: o desenho v0.2) por cima do ATUAL sem perder o que
    so a igreja sabe: vinculos (enderecos), calibracoes e limites dos
    aparelhos que continuam com o mesmo id. Com o atual PROVISORIO nada e
    levado: os ids dele saem dos enderecos, nao dos aparelhos fisicos, e
    casar "teto-1" de um com o do outro seria inventar associacao."""
    novo = copy.deepcopy(novo or {})
    if not atual or atual.get("provisorio") and atual.get("id") == "templo" and not atual.get("versao"):
        return novo, []
    levados = []
    por_id = {e.get("id"): e for e in atual.get("equipamentos") or []}
    vinc_atual = {v.get("id"): v for v in atual.get("vinculos") or []}
    vinc_novo = {v.get("id") for v in novo.get("vinculos") or []}
    for e in novo.get("equipamentos") or []:
        velho = por_id.get(e.get("id"))
        if not velho:
            continue
        for k in ("vinculo", "calibracao", "limites"):
            if velho.get(k) and not e.get(k):
                e[k] = copy.deepcopy(velho[k])
                levados.append("{}: {}".format(e.get("id"), k))
        if e.get("vinculo") and e["vinculo"] not in vinc_novo and e["vinculo"] in vinc_atual:
            novo.setdefault("vinculos", []).append(copy.deepcopy(vinc_atual[e["vinculo"]]))
            vinc_novo.add(e["vinculo"])
    return novo, levados


def limpar(m):
    """So as chaves conhecidas (exportar/importar nao carrega lixo nem segredo)."""
    m = copy.deepcopy(m or {})
    limpo = {k: m[k] for k in CHAVES if k in m}
    for v in limpo.get("vinculos") or []:
        for k in list(v):
            if k not in ("id", "adaptador", "universo", "endereco", "nome"):
                v.pop(k, None)
    return limpo


def provisorio(config):
    """Modelo inicial a partir de grupos_de_luz (posicoes genericas!).

    Um equipamento por endereco base de cada grupo, espalhados na largura,
    na altura de um teto de 6 m. Serve para a tela funcionar ate chegarem as
    fotos e as medidas; o modelo diz que e provisorio."""
    grupos_luz = (config or {}).get("grupos_de_luz") or {}
    largura, profundidade, altura = 14.0, 22.0, 7.0
    modelo = {
        "formato": FORMATO, "id": "templo", "nome": "Templo (provisório)", "versao": 0, "provisorio": True,
        "unidades": "m", "dimensoes": {"largura": largura, "profundidade": profundidade, "altura": altura},
        "elementos": [
            {"id": "palco", "tipo": "palco", "nome": "Palco", "x": 2.0, "y": 0.0, "z": 0.0, "largura": 10.0, "profundidade": 5.0, "altura": 0.6},
            {"id": "telao", "tipo": "telao", "nome": "Telão", "x": 4.5, "y": 0.0, "z": 2.5, "largura": 5.0, "profundidade": 0.1, "altura": 2.8},
            {"id": "pulpito", "tipo": "pulpito", "nome": "Púlpito", "x": 6.6, "y": 3.2, "z": 0.6, "largura": 0.8, "profundidade": 0.6, "altura": 1.1},
            {"id": "plateia", "tipo": "plateia", "nome": "Nave", "x": 1.0, "y": 7.0, "z": 0.0, "largura": 12.0, "profundidade": 14.0, "altura": 0.0},
        ],
        "tipos_de_equipamento": [], "equipamentos": [], "grupos": [], "vinculos": [],
        "vistas": [{"id": "perspectiva", "tipo": "2.5d", "angulo": 32, "escala_profundidade": 0.45}],
        "percursos": [],
        "observacoes": "Posições genéricas. Substituir pelas medidas e fotos reais do templo.",
    }
    linha = 0
    for nome_grupo, g in grupos_luz.items():
        if not isinstance(g, dict):
            continue
        canais = {}
        for chave, cap in (("brilho", "dimmer"), ("obturador", "estrobo"), ("pan", "pan"), ("tilt", "tilt")):
            if isinstance(g.get(chave), int):
                canais[cap] = g[chave]
        cores = g.get("cores") or g.get("paleta") or []
        for nome_c, offset in zip(("r", "g", "b", "w", "a"), cores):
            canais[nome_c] = int(offset)
        caps = []
        if "dimmer" in canais:
            caps.append("dimmer")
        if all(c in canais for c in ("r", "g", "b")):
            caps.append("rgb")
        if "w" in canais:
            caps.append("branco")
        if "a" in canais:
            caps.append("ambar")
        if "pan" in canais and "tilt" in canais:
            caps.append("pan_tilt")
        if "estrobo" in canais:
            caps.append("estrobo")
        tipo_id = re.sub(r"[^a-z0-9_\-]", "-", str(nome_grupo).lower())[:30] + "-tipo"
        modelo["tipos_de_equipamento"].append({"id": tipo_id, "nome": "Refletor de " + str(g.get("nome") or nome_grupo), "categoria": "luz",
                                               "capacidades": caps, "canais": canais})
        if isinstance(g.get("aberto"), int):
            modelo["tipos_de_equipamento"][-1]["aberto"] = g["aberto"]
        bases = [b for b in (g.get("bases") or []) if isinstance(b, int)]
        membros = []
        nomes = [luz for luz, _ in mapa_luz.luzes_do_grupo(nome_grupo, g)]
        for n, base in enumerate(bases):
            eid = "{}-{}".format(re.sub(r"[^a-z0-9_\-]", "-", str(nome_grupo).lower())[:30], n + 1)
            vid = "dmx-{}".format(base)
            x = 1.5 + (largura - 3.0) * ((n + 0.5) / max(1, len(bases)))
            modelo["vinculos"].append({"id": vid, "adaptador": "dmx", "universo": 1, "endereco": base})
            modelo["equipamentos"].append({"id": eid, "tipo": tipo_id, "nome": nomes[n] if g.get("luzes") else "{} {}".format(str(nome_grupo).capitalize(), n + 1),
                                           "x": round(x, 2), "y": round(1.0 + linha * 2.5, 2), "z": 6.0,
                                           "mira": {"x": round(x, 2), "y": 2.5}, "vinculo": vid})
            membros.append(eid)
        modelo["grupos"].append({"id": re.sub(r"[^a-z0-9_\-]", "-", str(nome_grupo).lower())[:40],
                                 "nome": str(g.get("nome") or str(nome_grupo).capitalize()), "membros": membros})
        linha += 1
    if mapa_luz.ativo():
        modelo["mapa_dmx"] = mapa_luz.VERSAO
    return modelo


class Repositorio:
    """atual.json (ativo), rascunho.json e versoes/ numa pasta propria.

    Alicerce, passo B: com `documento` (a alca "templo" da porta da Base) no
    modo base, o atual.json vai pela Base e o arquivo vira espelho. O
    rascunho e as versoes continuam arquivos deste PC."""

    VERSOES = 40

    def __init__(self, pasta, config=None, documento=None):
        self._pasta = pasta
        self._config = config or (lambda: {})
        self._documento = documento
        self._tranca = threading.Lock()

    def _caminho(self, nome):
        return os.path.join(self._pasta, nome)

    def _na_base(self, nome):
        return nome == "atual.json" and self._documento is not None and self._documento.modo() == "base"

    def _ler(self, nome):
        if self._na_base(nome):
            dados = self._documento.ler(None)
            return self._no_mapa(dados) if isinstance(dados, dict) else None
        try:
            with open(self._caminho(nome), "r", encoding="utf-8") as arq:
                return self._no_mapa(json.load(arq))
        except (OSError, ValueError):
            return None

    def _no_mapa(self, modelo):
        """Modelo de antes do mapa DMX v3: enderecos por aparelho. O provisorio
        saia dos enderecos antigos, entao e refeito."""
        if mapa_luz.ativo() and isinstance(modelo, dict) and modelo.get("mapa_dmx") != mapa_luz.VERSAO \
                and modelo.get("provisorio") and modelo.get("id") == "templo":
            return provisorio(self._config())
        return mapa_luz.adaptar_modelo(modelo)

    def _escrever(self, nome, dados):
        if self._na_base(nome):
            try:
                self._documento.gravar(copy.deepcopy(dados))
            except (ValueError, TypeError, OSError) as erro:
                # ErroDaBase e um ValueError, com a mensagem em portugues.
                raise ErroModelo("nada foi gravado: {}".format(erro))
            return
        os.makedirs(self._pasta, exist_ok=True)
        temp = self._caminho(nome + ".tmp")
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump(dados, arq, ensure_ascii=False, indent=1)
        os.replace(temp, self._caminho(nome))

    def ativo(self):
        with self._tranca:
            return self._ler("atual.json") or provisorio(self._config())

    def rascunho(self):
        with self._tranca:
            return self._ler("rascunho.json") or self._ler("atual.json") or provisorio(self._config())

    def tem_rascunho(self):
        return os.path.exists(self._caminho("rascunho.json"))

    def salvar_rascunho(self, modelo):
        modelo = self._no_mapa(limpar(modelo))
        modelo["formato"] = FORMATO
        with self._tranca:
            self._escrever("rascunho.json", modelo)
        return validar(modelo)

    def descartar_rascunho(self):
        with self._tranca:
            try:
                os.remove(self._caminho("rascunho.json"))
            except OSError:
                pass

    def ativar(self):
        """Rascunho -> ativo, se valido. Guarda o ativo anterior."""
        with self._tranca:
            rascunho = self._ler("rascunho.json")
            if rascunho is None:
                raise ErroModelo("não há rascunho para ativar")
            problemas = validar(rascunho)
            if problemas:
                raise ErroModelo("o rascunho tem problemas: " + "; ".join(problemas[:5]))
            anterior = self._ler("atual.json")

            def guardar_anterior():
                if anterior is not None:
                    os.makedirs(self._caminho("versoes"), exist_ok=True)
                    nome = "versoes/{}-v{}.json".format(datetime.datetime.now().strftime("%Y%m%d-%H%M%S"), anterior.get("versao", 0))
                    self._escrever(nome, anterior)
                    self._podar()

            rascunho["versao"] = int((anterior or {}).get("versao") or 0) + 1
            rascunho["atualizado_em"] = datetime.datetime.now().isoformat(timespec="seconds")
            if self._na_base("atual.json"):
                # A Base primeiro: recusada (ErroModelo), nada muda, nem as
                # versoes; aceita, a versao de antes e so um guardado a mais.
                self._escrever("atual.json", rascunho)
                try:
                    guardar_anterior()
                except OSError:
                    pass
            else:
                guardar_anterior()
                self._escrever("atual.json", rascunho)
            os.remove(self._caminho("rascunho.json"))
            return rascunho

    def _podar(self):
        pasta = self._caminho("versoes")
        for velha in sorted(os.listdir(pasta))[:-self.VERSOES]:
            try:
                os.remove(os.path.join(pasta, velha))
            except OSError:
                pass

    def versoes(self):
        try:
            return sorted((n[:-5] for n in os.listdir(self._caminho("versoes")) if n.endswith(".json")), reverse=True)
        except OSError:
            return []

    def versao_para_rascunho(self, versao):
        if not re.fullmatch(r"\d{8}-\d{6}-v\d+", str(versao)):
            raise ErroModelo("versão inválida")
        antigo = self._ler("versoes/{}.json".format(versao))
        if antigo is None:
            raise ErroModelo("versão não encontrada")
        return self.salvar_rascunho(antigo)

    def importar(self, dados):
        """Importa como RASCUNHO (nunca direto no ativo). Devolve problemas."""
        if not isinstance(dados, dict):
            raise ErroModelo("arquivo de modelo inválido")
        return self.salvar_rascunho(dados)

    def importar_mesclando(self, dados):
        """Importa como rascunho preservando vinculos, calibracoes e limites
        do ativo (mesclar_importacao). Devolve (problemas, o que foi levado)."""
        if not isinstance(dados, dict):
            raise ErroModelo("arquivo de modelo inválido")
        novo, levados = mesclar_importacao(self.ativo(), dados)
        return self.salvar_rascunho(novo), levados

    def exportar(self):
        return limpar(self.ativo())


def duplicar_equipamento(modelo, equip_id, novo_id):
    """Copia uma instancia (sem vinculo: o novo refletor ainda nao tem endereco)."""
    m = copy.deepcopy(modelo)
    original = next((e for e in m.get("equipamentos") or [] if e["id"] == equip_id), None)
    if original is None:
        raise ErroModelo("equipamento não existe")
    if any(e["id"] == novo_id for e in m["equipamentos"]):
        raise ErroModelo("já existe um equipamento com esse id")
    novo = dict(original, id=novo_id, nome=original["nome"] + " (cópia)", vinculo=None)
    novo["x"] = round(float(novo["x"]) + 0.8, 2)
    m["equipamentos"].append(novo)
    return m


def remover_equipamento(modelo, equip_id, apagar_vinculo=False):
    """Tira o objeto do mapa. O VINCULO (endereco real) so some se pedido
    explicitamente — remover do desenho nao e desligar o refletor."""
    m = copy.deepcopy(modelo)
    alvo = next((e for e in m.get("equipamentos") or [] if e["id"] == equip_id), None)
    if alvo is None:
        raise ErroModelo("equipamento não existe")
    m["equipamentos"] = [e for e in m["equipamentos"] if e["id"] != equip_id]
    for g in m.get("grupos") or []:
        g["membros"] = [x for x in g.get("membros") or [] if x != equip_id]
    if apagar_vinculo and alvo.get("vinculo"):
        ainda = any(e.get("vinculo") == alvo["vinculo"] for e in m["equipamentos"])
        if not ainda:
            m["vinculos"] = [v for v in m.get("vinculos") or [] if v["id"] != alvo["vinculo"]]
    return m
