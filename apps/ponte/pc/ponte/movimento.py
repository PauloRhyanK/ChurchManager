"""Movimento da luz — a modulacao que corre por cima da cena.

A IDEIA CENTRAL, e e o que impede isso de virar um pesadelo: CENA E COR,
MODO E MOVIMENTO, e os dois sao independentes.

A cena diz onde cada canal fica parado. O modo diz como alguns desses canais
variam no tempo. Trocar de cena nao para o movimento; trocar de modo nao
muda a cor. E o modo "parado" devolve EXATAMENTE a cena, sem residuo, porque
a modulacao nunca e escrita no quadro base — e calculada na hora de enviar.

Sem essa separacao seria preciso uma cena para "louvor azul parado", outra
para "louvor azul animado", outra para "louvor roxo lento"... multiplicando
sem fim.

O QUE SE MEXE, E O QUE NAO
--------------------------
  teto (cabecas moveis)  pan e tilt de verdade — e a unica coisa que anda
  cortina (pares fixos)  so INTENSIDADE; par fixo nao se move
  barra                  so intensidade
  luz de frente          NADA. Ela ilumina quem esta no altar e e o que a
                         camera precisa. Movimento e sempre detalhe atras.

SOBRE PULSAR E ESTROBAR, que parecem a mesma coisa e nao sao
-----------------------------------------------------------
PULSAR e a intensidade subindo e descendo suave, pelo canal de brilho. A um
pulso por segundo, com bordas macias, e o que toda igreja usa no louvor.

ESTROBAR e o flash interno do refletor, pelo canal de obturador: rapido e
duro. E o que oferece risco a quem tem epilepsia fotossensivel.

Esta modulo faz os dois, mas eles NAO sao intercambiaveis: o estrobo so
existe num modo proprio, marcado, que ninguem liga sem querer — e nenhuma
cue do culto pode escolher um modo. Ver `perigoso` nos modos.
"""

import math
import re
import threading
import time

from . import linha_tempo


class ErroMovimento(Exception):
    pass


def _fracao(x):
    """Parte fracionaria, sempre em [0,1). Serve de relogio ciclico."""
    return x - math.floor(x)


def _seno01(fase):
    """Senoide deslocada para [0,1], comecando no minimo. Subida e descida
    suaves — e a diferenca entre pulsar e piscar."""
    return (1.0 - math.cos(2.0 * math.pi * fase)) / 2.0


def _dente(fase, largura):
    """Um pulso que sobe rapido e decai, dentro de uma janela da fase.

    Serve para 'batida': a luz bate e some, em vez de respirar. Fora da
    janela devolve 0.
    """
    if fase >= largura:
        return 0.0
    dentro = fase / largura
    # sobe nos primeiros 15%, decai no resto
    if dentro < 0.15:
        return dentro / 0.15
    return max(0.0, 1.0 - (dentro - 0.15) / 0.85)


# -- movimentos CRIADOS pela tela (06/12/2026) ---------------------------------
# Pecas prontas que viram efeitos do motor. A tela so escolhe peca, grupo,
# velocidade e forca; os numeros saem DAQUI (e do lado do PC do som tambem:
# ele recebe as pecas e monta os efeitos com as tabelas dele). Pan e tilt das
# cabecas ficam sempre na faixa segura do meio (64 a 192).
PECAS = {
    "girar": {"tipo": "circulo", "nome": "Girar (cabeças)", "mexe": True},
    "balancar": {"tipo": "pendulo", "nome": "Balançar (cabeças)", "mexe": True},
    "respirar": {"tipo": "respirar", "nome": "Respirar", "mexe": False},
    "onda": {"tipo": "onda", "nome": "Onda", "mexe": False},
    "batida": {"tipo": "batida", "nome": "Batida", "mexe": False},
}
VELOCIDADES = {"lento": 14.0, "medio": 7.0, "rapido": 3.0}
FORCA_BRILHO = {"suave": 0.6, "media": 0.35, "forte": 0.0}      # o minimo do brilho
FORCA_GIRO = {"suave": 24, "media": 48, "forte": 72}            # o raio, em passos de pan/tilt
FAIXA_SEGURA = {"pan_min": 64, "pan_max": 192, "tilt_min": 64, "tilt_max": 192}


def efeito_da_peca(peca, grupos):
    """Uma peca da tela -> um efeito do motor, ou ErroMovimento."""
    if not isinstance(peca, dict):
        raise ErroMovimento("peça mal escrita")
    tipo_peca = str(peca.get("peca") or "")
    if tipo_peca not in PECAS:
        raise ErroMovimento("peça desconhecida: {}".format(tipo_peca))
    grupo = str(peca.get("grupo") or "")
    g = grupos.get(grupo)
    if not g:
        raise ErroMovimento("grupo de luz desconhecido: {}".format(grupo))
    info = PECAS[tipo_peca]
    if info["mexe"] and (g.get("pan") is None or g.get("tilt") is None):
        raise ErroMovimento("{} não se move (só cabeças móveis giram)".format(grupo))
    if not info["mexe"] and g.get("brilho") is None and not g.get("cores"):
        raise ErroMovimento("{} não tem brilho para variar".format(grupo))
    periodo = VELOCIDADES.get(str(peca.get("velocidade") or "medio"), 7.0)
    forca = str(peca.get("forca") or "media")
    efeito = {"grupo": grupo, "tipo": info["tipo"], "periodo": periodo}
    if info["mexe"]:
        efeito.update(FAIXA_SEGURA)
        efeito["raio"] = FORCA_GIRO.get(forca, 48)
        efeito["defasagem"] = 1.0 / max(1, len(set(g.get("passos") or g.get("bases") or [1])))
    else:
        efeito["minimo"] = FORCA_BRILHO.get(forca, 0.35)
        if info["tipo"] == "onda":
            efeito["defasagem"] = 0.25
    return efeito


def validar_criado(criado, grupos):
    """{nome, pecas} -> {nome, pecas limpas, efeitos}. No maximo 6 pecas."""
    if not isinstance(criado, dict):
        raise ErroMovimento("movimento mal escrito")
    nome = str(criado.get("nome") or "").strip()[:30]
    if not nome:
        raise ErroMovimento("dê um nome ao movimento")
    pecas = criado.get("pecas") or []
    if not isinstance(pecas, list) or not 1 <= len(pecas) <= 6:
        raise ErroMovimento("de 1 a 6 peças")
    limpas, efeitos = [], []
    for p in pecas:
        efeitos.append(efeito_da_peca(p, grupos))
        limpas.append({k: str(p.get(k) or "") for k in ("peca", "grupo", "velocidade", "forca")})
    return {"nome": nome, "pecas": limpas, "efeitos": efeitos}


# -- CENAS DE MOVIMENTO (19/12/2026, ponte/trajetos.py) -------------------------
# Pontos com tempo. Do PC principal chegam os alvos JA em pan/tilt, por
# endereco; aqui so entra endereco de cabeca movel DESTE config, e tudo fica
# na faixa segura. Tempos limitados em ponte/linha_tempo.py.


def validar_trajeto(spec, grupos):
    """{nome, fim, usos, pontos: [{tempo, pausa, alvos: {base: [pan, tilt]}}]}
    -> {nome, usos, efeitos}. Endereco que nao e cabeca daqui fica de fora."""
    if not isinstance(spec, dict):
        raise ErroMovimento("movimento mal escrito")
    nome = str(spec.get("nome") or "").strip()[:30] or "Movimento"
    pontos = spec.get("pontos") if isinstance(spec.get("pontos"), list) else []
    if not 1 <= len(pontos) <= linha_tempo.PONTOS_MAX:
        raise ErroMovimento("de 1 a {} pontos".format(linha_tempo.PONTOS_MAX))
    fim = spec.get("fim") if spec.get("fim") in linha_tempo.FINS else "uma"
    tp = linha_tempo.tempos([p if isinstance(p, dict) else {} for p in pontos])
    efeitos = []
    for nome_g, g in grupos.items():
        if g.get("pan") is None or g.get("tilt") is None:
            continue
        alvos = {}
        for base in g["bases"]:
            serie = []
            for p in pontos:
                v = ((p if isinstance(p, dict) else {}).get("alvos") or {}).get(str(base))
                if not isinstance(v, (list, tuple)) or len(v) != 2:
                    serie = None
                    break
                pan, tilt = (linha_tempo.numero(x, 0, 255, None) for x in v)
                if pan is None or tilt is None:
                    serie = None
                    break
                serie.append((pan, tilt))
            if serie:
                alvos[base] = serie
        if alvos:
            efeitos.append(dict(FAIXA_SEGURA, grupo=nome_g, tipo="trajeto", fim=fim, tp=tp, alvos=alvos))
    if not efeitos:
        raise ErroMovimento("nenhuma cabeça móvel deste PC está no movimento")
    usos = [u for u in ("culto", "teatro") if u in (spec.get("usos") or [])]
    return {"nome": nome, "usos": usos, "efeitos": efeitos}


class Movimento:
    """Guarda os modos e sabe aplicar o modo atual sobre um quadro.

    Nao tem thread propria: quem chama e o cliente de luz, no momento de
    enviar. Assim o movimento e sempre coerente com o que vai no fio.
    """

    def __init__(self, grupos, modos):
        self._grupos = self._validar_grupos(grupos or {})
        self._modos = self._validar_modos(modos or {})
        self._atual = None
        self._t0 = None             # quando o modo atual comecou (cenas de movimento)
        self._decorrido = 0.0
        # A animacao do Estudio de luz (/estudio). None = nao ha. Ver o fim
        # deste arquivo. Enquanto ninguem usa o estudio, isto fica None e o
        # motor se comporta exatamente como antes de o estudio existir.
        self._estudio = None
        # O modo SEGUIR (ver ponte/rastreio.py e o fim deste arquivo): para
        # onde cada cabeca deve apontar, vindo da camera. None = nao ha.
        self._seguir = None
        # LUZ MUSICAL (estudio de som, ponte/som/luz_musical.py): uma funcao
        # que devolve {"bases": {base: fator 0..1}, "ate": monotonic} ou None.
        # So ATENUA o brilho que a cena e o modo ja puseram; vence sozinha em
        # 0,5 s. None (padrao) = o motor se comporta exatamente como antes.
        self._musical = None
        self.configurar_seguir()
        self._lock = threading.Lock()
        # TRANSICAO SUAVE (a caixinha do painel). Desligada, trocar de
        # movimento e instantaneo, como sempre foi. Ligada, a troca vira um
        # esmaecimento do que estava no ar ate o movimento novo.
        self._suave = False
        self._transicao = None      # {"de": bytes ou None, "t0": float, "criada": float}
        self._ultima_saida = None   # o ultimo quadro que aplicar() devolveu
        self._canais_suaves = self._canais_que_se_misturam(self._grupos)

    # -- configuracao --------------------------------------------------------

    @staticmethod
    def _validar_grupos(grupos):
        limpos = {}
        for nome, g in grupos.items():
            if not isinstance(g, dict):
                continue
            bases = [int(b) for b in (g.get("bases") or [])]
            # A luz da frente nunca entra em movimento (camera e rosto).
            if not bases or g.get("sem_movimento"):
                continue
            limpos[str(nome)] = {
                "bases": bases,
                "brilho": g.get("brilho"),
                # Refletor SEM canal de brilho (RGBW direto, como a barra): a
                # intensidade e a propria cor, entao modular quer dizer
                # escalar os quatro canais juntos, preservando a proporcao.
                "cores": [int(c) for c in (g.get("cores") or [])],
                # So o Estudio de luz le isto: ONDE ficam os canais de cor do
                # refletor. Os modos do culto nunca olham para ca.
                "paleta": [int(c) for c in (g.get("paleta") or [])],
                "pan": g.get("pan"),
                "tilt": g.get("tilt"),
                "obturador": g.get("obturador"),
                # O passo de cada cabeca nos giros (ver mapa_luz.GRUPOS): as de
                # um par andam juntas. Sem isto, cada luz tem o seu passo.
                "passos": [int(p) for p in (g.get("passos") or [])],
            }
        return limpos

    def _validar_modos(self, modos):
        limpos = {}
        for nome, m in modos.items():
            if not isinstance(m, dict):
                continue
            limpos[str(nome)] = {
                "nome": str(m.get("nome") or nome),
                "descricao": str(m.get("descricao") or ""),
                "energia": int(m.get("energia", 0)),
                "perigoso": bool(m.get("perigoso")),
                "efeitos": [e for e in (m.get("efeitos") or []) if isinstance(e, dict)],
            }
        return limpos

    def definir_criados(self, criados, substituir=True):
        """Os movimentos criados pela tela, {id: {nome, pecas}}. Cada um e
        montado AQUI, com os grupos desta maquina; o que nao der e ignorado.
        `substituir=False` so acrescenta (o PC do som recebendo os em uso)."""
        novos = {}
        for ident, criado in (criados or {}).items():
            ident = str(ident)
            if not ident.startswith("c_") or len(ident) > 40:
                continue
            try:
                limpo = validar_criado(criado, self._grupos)
            except ErroMovimento:
                continue
            novos[ident] = {"nome": limpo["nome"], "descricao": "criado na Ponte", "energia": 50,
                            "perigoso": False, "efeitos": limpo["efeitos"], "criado": True, "pecas": limpo["pecas"]}
        with self._lock:
            if substituir:
                for ident in [k for k, m in self._modos.items() if m.get("criado")]:
                    self._modos.pop(ident, None)
            self._modos.update(novos)
        return sorted(novos)

    def criados_em_uso(self, nome):
        """{id: {nome, pecas}} dos criados que estao em `nome` ("lento+c_x"):
        e o que vai no fio para o PC do som montar do lado dele."""
        saida = {}
        for parte in str(nome or "").split("+"):
            m = self._modos.get(parte)
            if m and m.get("criado"):
                saida[parte] = {"nome": m["nome"], "pecas": m["pecas"]}
        return saida

    def definir_trajetos(self, trajetos, substituir=True):
        """As cenas de movimento, {"t_<id>": spec}. Montadas AQUI, com os
        grupos desta maquina; o que nao der e ignorado."""
        novos = {}
        for ident, spec in (trajetos or {}).items():
            ident = str(ident)
            if not re.match(r"^t_[0-9a-f]{8}$", ident):
                continue
            try:
                limpo = validar_trajeto(spec, self._grupos)
            except ErroMovimento:
                continue
            novos[ident] = {"nome": limpo["nome"], "descricao": "cena de movimento", "energia": 40, "perigoso": False,
                            "efeitos": limpo["efeitos"], "trajeto": True, "usos": limpo["usos"], "spec": spec}
        with self._lock:
            for ident, m in novos.items():
                velho = self._modos.get(ident)
                if ident == self._atual and velho is not None and velho.get("spec") != m["spec"]:
                    self._t0 = None     # a mesma cena pedida de novo (ou mudada): recomeca
            if substituir:
                for ident in [k for k, m in self._modos.items() if m.get("trajeto")]:
                    if ident not in novos and ident == self._atual:
                        self._atual = None
                    self._modos.pop(ident, None)
            self._modos.update(novos)
        return sorted(novos)

    def recomecar_trajeto(self, ident):
        """Pedir de novo a cena que ja esta no ar: volta ao primeiro ponto, aqui
        e no PC do som (a "vez" muda e ele ve a cena como nova)."""
        with self._lock:
            m = self._modos.get(str(ident))
            if not m or not m.get("trajeto"):
                return
            m["spec"] = dict(m["spec"], vez=int(m["spec"].get("vez") or 0) + 1)
            if self._atual == str(ident):
                self._t0 = None

    def trajetos_em_uso(self, nome):
        """{id: spec} da cena de movimento no ar: vai no fio ao PC do som."""
        m = self._modos.get(str(nome or ""))
        return {str(nome): m["spec"]} if m and m.get("trajeto") else {}

    def canais_de_cabeca(self):
        """Os canais (indice 0-511) de pan e tilt: o freio das cabecas usa."""
        saida = []
        for g in self._grupos.values():
            for k in ("pan", "tilt"):
                if g.get(k) is None:
                    continue
                for base in g["bases"]:
                    c = base + int(g[k]) - 1
                    if 0 <= c < 512:
                        saida.append(c)
        return sorted(set(saida))

    def grupos_para_pecas(self):
        """[{id, mexe, brilho}] para a tela de criar movimento."""
        return [{"id": n, "mexe": g.get("pan") is not None and g.get("tilt") is not None,
                 "brilho": g.get("brilho") is not None or bool(g.get("cores"))} for n, g in self._grupos.items()]

    def catalogo(self):
        """Os modos, na ordem de energia — e isso e de proposito: o painel
        mostra do mais calmo ao mais agitado, entao a fileira de botoes vira
        uma regua em vez de uma lista."""
        itens = [
            {
                "id": chave,
                "nome": m["nome"],
                "descricao": m["descricao"],
                "energia": m["energia"],
                "perigoso": m["perigoso"],
                "criado": bool(m.get("criado")),
                "pecas": m.get("pecas") or [],
                "trajeto": bool(m.get("trajeto")),
                "usos": list(m.get("usos") or ("culto", "teatro")),
            }
            for chave, m in self._modos.items() if chave != "c__previa"
        ]
        return sorted(itens, key=lambda i: (i["energia"], i["nome"]))

    # -- transicao suave -----------------------------------------------------

    # Quanto dura o esmaecimento entre um movimento e outro, em segundos.
    DURACAO_SUAVE = 2.5

    @staticmethod
    def _canais_que_se_misturam(grupos):
        """Os canais (indice 0-511) que a transicao suave pode misturar: brilho,
        cor, pan e tilt dos grupos. O OBTURADOR FICA DE FORA DE PROPOSITO:
        misturar dois valores de obturador passa pelo meio da faixa, e no meio
        da faixa mora o estrobo. Canal fora da lista vai direto para o valor
        novo, como sem a transicao."""
        canais = set()
        for g in grupos.values():
            deslocamentos = list(g["cores"]) + list(g["paleta"])
            deslocamentos += [g[k] for k in ("brilho", "pan", "tilt") if g.get(k) is not None]
            for base in g["bases"]:
                for d in deslocamentos:
                    try:
                        canal = base + int(d)
                    except (TypeError, ValueError):
                        continue
                    if 1 <= canal <= 512:
                        canais.add(canal - 1)
        for g in grupos.values():
            if g.get("obturador") is None:
                continue
            for base in g["bases"]:
                canais.discard(base + int(g["obturador"]) - 1)
        return sorted(canais)

    def definir_suave(self, ligar):
        with self._lock:
            self._suave = bool(ligar)
            if not self._suave:
                self._transicao = None

    def suave(self):
        with self._lock:
            return self._suave

    def _assinatura(self):
        """O que conta como TROCA de movimento. Mexer na velocidade do estudio
        ou o alvo do seguir mudando nao e troca: so o tipo do que esta rodando."""
        return (self._atual,
                self._estudio["espec"]["tipo"] if self._estudio else None,
                self._seguir is not None)

    def _depois_da_troca(self, antes):
        """Chamado COM O LOCK, depois de mudar o estado. Comeca o esmaecimento
        se a caixinha esta ligada e o movimento de fato mudou."""
        depois = self._assinatura()
        if not self._suave or depois == antes:
            return
        # Estrobo nunca esmaece: e liga-desliga de proposito, e meio estrobo
        # nao existe.
        if any(m in self._modos and self._modos[m]["perigoso"] for m in (antes[0], depois[0])):
            self._transicao = None
            return
        estava_ativo = antes != (None, None, False) or self._transicao is not None
        # Se nada andava, o que estava no ar era a cena pura, e quem sabe a
        # cena e o quadro que chega no proximo aplicar() — "de" None quer
        # dizer isso. A ultima saida, nesse caso, poderia ser de horas atras.
        self._transicao = {
            "de": self._ultima_saida if estava_ativo else None,
            "t0": None,
            "criada": time.monotonic(),
        }

    def _misturar(self, quadro, base, t):
        with self._lock:
            trans = self._transicao
        if trans is None:
            return quadro
        if trans["t0"] is None or t < trans["t0"]:
            trans["t0"] = t
        fracao = (t - trans["t0"]) / self.DURACAO_SUAVE
        if fracao >= 1.0:
            with self._lock:
                if self._transicao is trans:
                    self._transicao = None
            return quadro
        de = trans["de"] if trans["de"] is not None else base
        # Curva em S: comeca e termina devagar, sem tranco nas pontas.
        peso = fracao * fracao * (3.0 - 2.0 * fracao)
        for i in self._canais_suaves:
            quadro[i] = int(round(de[i] + (quadro[i] - de[i]) * peso))
        return quadro

    # -- escolha -------------------------------------------------------------

    def escolher(self, nome):
        """None, "" ou "parado" desligam o movimento."""
        if nome in (None, "", "parado"):
            with self._lock:
                antes = self._assinatura()
                self._atual = None
                self._t0 = None
                # "Parado" para TUDO, inclusive o que o estudio deixou
                # rodando: e o botao de abortar, e nao pode sobrar movimento.
                self._estudio = None
                self._seguir = None
                self._depois_da_troca(antes)
            return None
        chave = str(nome)
        # SOMAR (06/12/2026): "lento+onda" roda os efeitos dos dois juntos.
        # Cada parte precisa existir aqui, e o estrobo (perigoso) nunca soma.
        partes = [p for p in chave.split("+") if p]
        if not partes or any(p not in self._modos for p in partes):
            raise ErroMovimento("nao existe o modo {!r}".format(chave))
        if len(partes) > 1 and any(self._modos[p]["perigoso"] for p in partes):
            raise ErroMovimento("o estrobo nao soma com outro movimento")
        if len(partes) > 1 and any(self._modos[p].get("trajeto") for p in partes):
            raise ErroMovimento("cena de movimento nao soma com outro movimento")
        if len(partes) > 4:
            raise ErroMovimento("no maximo 4 movimentos somados")
        chave = "+".join(dict.fromkeys(partes))
        with self._lock:
            antes = self._assinatura()
            if chave != self._atual:
                self._t0 = None     # a cena de movimento comeca do primeiro ponto
            self._atual = chave
            self._estudio = None    # modo do culto e estudio nao se somam
            self._seguir = None
            self._depois_da_troca(antes)
        return chave

    def atual(self):
        with self._lock:
            return self._atual

    def ativo(self):
        with self._lock:
            # Uma transicao em curso conta como movimento: e ela que faz o
            # cliente de luz mandar 30 quadros por segundo ate o fim do
            # esmaecimento, inclusive na volta para o Parado. O prazo existe
            # para quem nunca chama aplicar() (o modo agente) nao ficar
            # "ativo" para sempre.
            transitando = (self._transicao is not None and
                           time.monotonic() - self._transicao["criada"] < self.DURACAO_SUAVE + 1.0)
            ligado = (self._atual is not None or self._estudio is not None
                      or self._seguir is not None or transitando)
            musical = self._musical is not None
        return ligado or (musical and self._overlay_musical() is not None)

    # -- luz musical (estudio de som) --------------------------------------------
    def definir_musical(self, fonte):
        """fonte: funcao sem argumentos (ou None para desligar). Este motor
        continua sendo o unico escritor: a fonte so sugere fatores."""
        with self._lock:
            self._musical = fonte

    def _overlay_musical(self):
        fonte = self._musical
        if fonte is None:
            return None
        try:
            ov = fonte()
        except Exception:
            return None
        if not ov or time.monotonic() > float(ov.get("ate") or 0):
            return None
        return ov

    def _aplicar_musical(self, quadro):
        ov = self._overlay_musical()
        if ov is None:
            return quadro
        fatores = ov.get("bases") or {}
        for grupo in self._grupos.values():
            if grupo.get("brilho") is not None:
                desl = [int(grupo["brilho"])]
            elif grupo.get("cores"):
                desl = list(grupo["cores"])
            else:
                desl = list(grupo.get("paleta") or [])
            for base in grupo["bases"]:
                if base not in fatores:
                    continue
                fator = max(0.0, min(1.0, float(fatores[base])))
                for d in desl:
                    c = base + int(d)
                    if 1 <= c <= 512:
                        # so atenua: nunca acende nem passa da cena
                        quadro[c - 1] = max(0, min(quadro[c - 1], int(round(quadro[c - 1] * fator))))
        return quadro

    def e_perigoso(self, nome):
        """Se ESTE lado considera o modo perigoso.

        A pergunta e deliberadamente respondida com o config LOCAL, nunca com
        o que veio pela rede. O nome do modo chega de fora; a decisao sobre o
        que aquele nome autoriza fica aqui.
        """
        return any(bool((self._modos.get(p) or {}).get("perigoso")) for p in str(nome or "").split("+") if p)

    # -- aplicacao -----------------------------------------------------------

    def aplicar(self, quadro, t):
        """Modula `quadro` (bytearray de 512) no instante t, EM CIMA da cena.

        Recebe uma COPIA do quadro base e devolve ela modificada. Nunca mexe
        no original: e isso que faz "parado" voltar exatamente para a cena.
        """
        base = bytes(quadro)
        quadro = self._misturar(self._aplicar_musical(self._modular(quadro, t)), base, t)
        self._ultima_saida = bytes(quadro)
        return quadro

    def _modular(self, quadro, t):
        chave = self.atual()
        if chave is None:
            with self._lock:
                seguindo = self._seguir is not None
            if seguindo:
                return self._aplicar_seguir(quadro, t)
            return self._aplicar_estudio(quadro, t)
        efeitos = [e for parte in chave.split("+") for e in self._modos[parte]["efeitos"]]
        with self._lock:
            if self._t0 is None:
                self._t0 = t
            self._decorrido = t - self._t0
        for efeito in efeitos:
            try:
                self._um_efeito(quadro, t, efeito)
            except Exception:
                # Um efeito mal escrito no config nao pode derrubar a luz
                # inteira no meio do culto. Ele simplesmente nao acontece.
                continue
        return quadro

    def _um_efeito(self, quadro, t, efeito):
        grupo = self._grupos.get(str(efeito.get("grupo")))
        if not grupo:
            return
        tipo = str(efeito.get("tipo") or "")
        if tipo == "trajeto":
            self._trajeto(quadro, grupo, efeito)
            return
        periodo = float(efeito.get("periodo") or 0)
        if periodo <= 0:
            return
        defasagem = float(efeito.get("defasagem") or 0)
        bases = grupo["bases"]

        passos = grupo.get("passos") or []
        em_par = tipo in ("circulo", "pendulo") and len(passos) == len(bases)

        for indice, base in enumerate(bases):
            if em_par:
                indice = passos[indice]
            fase = _fracao(t / periodo + defasagem * indice)

            if tipo in ("respirar", "onda", "batida"):
                self._intensidade(quadro, grupo, base, tipo, fase, efeito)
            elif tipo == "circulo":
                self._circulo(quadro, grupo, base, fase, efeito, indice)
            elif tipo == "pendulo":
                self._pendulo(quadro, grupo, base, fase, efeito)
            elif tipo == "estrobo":
                self._estrobo(quadro, grupo, base, efeito)

    def _intensidade(self, quadro, grupo, base, tipo, fase, efeito):
        """Multiplica o brilho que a CENA definiu. A COR NUNCA MUDA — e por
        isso o mesmo modo serve para uma cena azul e uma cena ambar, sem
        precisar de um modo por cor."""
        minimo = float(efeito.get("minimo", 0.0))
        if tipo == "respirar":
            fator = minimo + (1.0 - minimo) * _seno01(fase)
        elif tipo == "onda":
            fator = minimo + (1.0 - minimo) * _dente(fase, float(efeito.get("largura", 0.45)))
        else:   # batida
            fator = minimo + (1.0 - minimo) * _dente(fase, float(efeito.get("largura", 0.25)))

        deslocamentos = []
        if grupo.get("brilho") is not None:
            deslocamentos = [int(grupo["brilho"])]
        elif grupo.get("cores"):
            deslocamentos = [int(c) for c in grupo["cores"]]
        if not deslocamentos:
            return

        canais = [base + d for d in deslocamentos]
        canais = [c for c in canais if 1 <= c <= 512]
        # Apagado na cena fica apagado: um modo nunca ACENDE o que a cena
        # deixou escuro. Ele so modula o que ja estava la.
        if not any(quadro[c - 1] for c in canais):
            return
        for c in canais:
            quadro[c - 1] = max(0, min(255, int(round(quadro[c - 1] * fator))))

    def _limites(self, efeito):
        return (int(efeito.get("pan_min", 0)), int(efeito.get("pan_max", 255)),
                int(efeito.get("tilt_min", 0)), int(efeito.get("tilt_max", 255)))

    @staticmethod
    def _centro(quadro, grupo, base, efeito):
        """Em volta de QUE PONTO o movimento gira.

        Por padrao, em volta de onde a CENA apontou a cabeca — nao de um
        numero fixo no config. Essa inversao importa: com o centro no
        config, quem quisesse corrigir a mira teria que editar YAML e
        reiniciar, e so eu sabia onde mexer. Com o centro vindo da cena,
        quem opera mira pelo ajuste fino do painel, olhando a luz, e o
        movimento passa a girar ali.

        centro_pan / centro_tilt no efeito ainda funcionam, para quando se
        quiser um ponto fixo independente da cena.
        """
        def de(nome, deslocamento, padrao=128):
            if efeito.get(nome) is not None:
                return float(efeito[nome])
            if deslocamento is None:
                return float(padrao)
            canal = base + int(deslocamento)
            if 1 <= canal <= 512:
                return float(quadro[canal - 1])
            return float(padrao)

        return (de("centro_pan", grupo.get("pan")),
                de("centro_tilt", grupo.get("tilt")))

    def _escrever_posicao(self, quadro, grupo, base, pan, tilt, efeito):
        # CABECA APAGADA NAO SE MEXE. Sem isto, deixar um modo ligado e
        # apagar a luz faz os motores continuarem girando no escuro: barulho
        # de motor durante a oracao, e desgaste a toa. O refletor so anda
        # quando ele esta de fato aceso.
        obturador = grupo.get("obturador")
        if obturador is not None:
            canal = base + int(obturador)
            if 1 <= canal <= 512 and quadro[canal - 1] == 0:
                return

        pmin, pmax, tmin, tmax = self._limites(efeito)
        for deslocamento, valor, lo, hi in (
            (grupo.get("pan"), pan, pmin, pmax),
            (grupo.get("tilt"), tilt, tmin, tmax),
        ):
            if deslocamento is None:
                continue
            canal = base + int(deslocamento)
            if not 1 <= canal <= 512:
                continue
            # O limite existe para o facho nao subir ate a camera nem varrer o
            # rosto das pessoas. E um cerco, nao uma sugestao.
            quadro[canal - 1] = max(0, min(255, max(lo, min(hi, int(round(valor))))))

    def _trajeto(self, quadro, grupo, efeito):
        """Uma cena de movimento: cada cabeca entre os pontos dela. A ida ao
        primeiro ponto parte de onde a CENA deixou a cabeca."""
        de, ate, k = linha_tempo.onde(efeito["tp"], efeito["fim"], self._decorrido)
        for base, serie in efeito["alvos"].items():
            if ate < 0:
                continue
            if de < 0:
                pan0, tilt0 = self._centro(quadro, grupo, base, {})
            else:
                pan0, tilt0 = serie[de]
            pan1, tilt1 = serie[ate]
            self._escrever_posicao(quadro, grupo, base, linha_tempo.misturar(pan0, pan1, k),
                                   linha_tempo.misturar(tilt0, tilt1, k), efeito)

    def _circulo(self, quadro, grupo, base, fase, efeito, indice):
        centro_pan, centro_tilt = self._centro(quadro, grupo, base, efeito)
        raio = float(efeito.get("raio", 25))
        inverter = indice in set(efeito.get("inverter") or [])
        angulo = 2.0 * math.pi * (-fase if inverter else fase)
        self._escrever_posicao(
            quadro, grupo, base,
            centro_pan + raio * math.cos(angulo),
            centro_tilt + raio * math.sin(angulo),
            efeito,
        )

    def _pendulo(self, quadro, grupo, base, fase, efeito):
        centro_pan, centro_tilt = self._centro(quadro, grupo, base, efeito)
        raio = float(efeito.get("raio", 30))
        self._escrever_posicao(
            quadro, grupo, base,
            centro_pan + raio * math.sin(2.0 * math.pi * fase),
            centro_tilt,
            efeito,
        )

    def _estrobo(self, quadro, grupo, base, efeito):
        """O UNICO lugar do projeto que escreve na faixa de estrobo.

        Nao calcula nada no tempo: poe o canal de obturador no valor pedido e
        deixa o proprio refletor piscar. Existe num modo marcado `perigoso`,
        que o painel desenha separado e nenhuma cue pode escolher.
        """
        deslocamento = grupo.get("obturador")
        if deslocamento is None:
            return
        canal = base + int(deslocamento)
        if not 1 <= canal <= 512:
            return

        # Refletor apagado na cena continua apagado. Onde olhar para saber
        # isso muda com o modelo: na cabeca movel e o proprio obturador, mas
        # na cortina o canal de estrobo vive em zero mesmo com o refletor
        # aceso — quem diz se ela esta ligada e o BRILHO. Por isso `guarda`
        # e configuravel; sem ela, a cortina nunca estrobaria.
        guarda = efeito.get("guarda", deslocamento)
        canal_guarda = base + int(guarda)
        if 1 <= canal_guarda <= 512 and quadro[canal_guarda - 1] == 0:
            return

        quadro[canal - 1] = max(0, min(255, int(efeito.get("valor", 180))))

    # ======================================================================
    #  ESTUDIO DE LUZ  (/estudio)
    #
    #  Uma animacao avulsa, montada na tela do estudio: UM tipo, com
    #  velocidade, tamanho e atraso, valendo so para as luzes escolhidas.
    #  Nao e um modo do culto, nao mora no config e nenhuma cue a alcanca.
    #
    #  TRES REGRAS QUE DESENHARAM ISTO
    #
    #  1. PELA REDE SO VIAJAM NUMEROS DE 0 A 100. Periodo, raio e limite de
    #     pan/tilt sao calculados AQUI, de cada lado, a partir das tabelas
    #     abaixo. Quem manda um quadro nao consegue pedir uma cabeca mais
    #     rapida ou mais longe do que estas tabelas deixam — mesma ideia do
    #     saneamento do seguidor: a decisao e sempre local.
    #
    #  2. NADA AQUI E MAIS SOLTO QUE OS MODOS DO CULTO. O circulo mais rapido
    #     do config (celebracao) e 3,5 s com raio 58; o pendulo, 6,5 s com
    #     raio 62; a cerca mais apertada de pan/tilt e 64-192. Os tetos
    #     abaixo ficam nesses numeros ou abaixo deles, ja contando a
    #     abertura gradual do raio.
    #
    #  3. O ESTROBO NAO EXISTE AQUI. "Piscar forte" na tela do estudio chama
    #     o modo perigoso que ja existia, pela mesma rota e com confirmacao.
    #     Este bloco nao escreve no canal de obturador em hipotese nenhuma.
    #
    #  E O SEGUIDOR ANTIGO? Ele nao conhece nada disto. A especificacao viaja
    #  numa chave nova do quadro ("estudio"), que ele ignora, e o campo
    #  "modo" continua dizendo "parado" — que ele entende. Resultado: do lado
    #  de la a luz fica PARADA na cor e na direcao certas. Ver seguidor.py.
    # ======================================================================

    ESTUDIO_INTENSIDADE = ("respirar", "onda", "batida")
    ESTUDIO_DIRECAO = ("vai_e_vem", "circulo", "varrer")
    ESTUDIO_TIPOS = ESTUDIO_INTENSIDADE + ESTUDIO_DIRECAO + ("trocar_cores",)

    # (periodo com a velocidade em 0, periodo com a velocidade em 100), em
    # segundos. O segundo numero e o TETO de velocidade de cada tipo.
    ESTUDIO_PERIODO = {
        "respirar": (10.0, 2.5),
        "onda": (4.0, 0.75),          # 0,75 s e a onda de "celebracao"
        "batida": (2.0, 0.55),        # 0,55 s e a batida de "batida"
        "circulo": (20.0, 3.5),       # 3,5 s e o circulo de "celebracao"
        "vai_e_vem": (20.0, 6.5),     # 6,5 s e o "pendulo"
        "varrer": (20.0, 6.5),
        "trocar_cores": (12.0, 1.5),  # por COR; nunca chega perto de piscar
    }
    # Quantas batidas da musica cabem num ciclo, quando o tempo foi batido.
    # Se ainda assim o ciclo ficar mais curto que o teto acima, ele dobra ate
    # caber: a musica acelera, a cabeca nao.
    ESTUDIO_BATIDAS = {"respirar": 4, "onda": 1, "batida": 1, "circulo": 8,
                       "vai_e_vem": 8, "varrer": 8, "trocar_cores": 4}
    ESTUDIO_BPM = (40, 200)
    # Raio maximo, em passos de pan/tilt, com o tamanho em 100. Um pouco
    # abaixo dos 58 e 62 do config, para sobrar folga para a abertura.
    ESTUDIO_RAIO = {"circulo": 56.0, "vai_e_vem": 58.0, "varrer": 56.0}
    # A cerca de pan/tilt. E a mais apertada que os modos do culto usam.
    ESTUDIO_CERCA = {"pan_min": 64, "pan_max": 192, "tilt_min": 64, "tilt_max": 192}
    # Ate onde a intensidade desce com o tamanho em 100 (fracao da cena).
    ESTUDIO_MINIMO = 0.2
    # Atraso em 100 = meia volta entre uma luz e a proxima (uma vai, a outra
    # volta). E a maior defasagem que os modos do culto usam.
    ESTUDIO_DEFASAGEM = 0.5
    # O raio nao aparece de uma vez: abre aos poucos, para a cabeca nao dar
    # um tranco quando a animacao liga ou o tamanho sobe. Passos por segundo.
    ESTUDIO_ABERTURA = 20.0
    # O freio: quantos passos de pan/tilt por segundo a saida pode andar, no
    # maximo, aconteca o que acontecer. 104 e o pico do circulo de
    # "celebracao" (2*pi*58/3,5); 60 e o pico do "pendulo" (2*pi*62/6,5).
    ESTUDIO_VELOCIDADE = {"circulo": 104.0, "vai_e_vem": 60.0, "varrer": 60.0}
    ESTUDIO_MAX_CORES = 6

    @staticmethod
    def _numero_0_100(bruto, nome, padrao):
        """Limita a 0-100. Recusa o que nem numero e."""
        if bruto is None:
            return padrao
        erro = ErroMovimento("{} precisa ser um numero de 0 a 100".format(nome))
        if isinstance(bruto, bool):
            raise erro
        try:
            valor = float(bruto)
        except (TypeError, ValueError):
            raise erro
        if not math.isfinite(valor):
            raise erro
        return int(round(max(0.0, min(100.0, valor))))

    def _bases_do_estudio(self):
        """{endereco: nome do grupo}. So o que esta em grupos_de_luz entra —
        e a luz de frente nao esta la, de proposito."""
        mapa = {}
        for nome, grupo in self._grupos.items():
            for base in grupo["bases"]:
                mapa.setdefault(base, nome)
        return mapa

    @staticmethod
    def _paleta_de(grupo):
        """Onde ficam os canais de cor do grupo, segundo o config LOCAL."""
        return list(grupo.get("paleta") or grupo.get("cores") or [])

    def capacidades_estudio(self):
        """O que da para animar em cada endereco, para a tela desenhar."""
        saida = {}
        for nome, grupo in self._grupos.items():
            paleta = self._paleta_de(grupo)
            for base in grupo["bases"]:
                saida.setdefault(str(base), {
                    "grupo": nome,
                    "intensidade": grupo.get("brilho") is not None or bool(paleta),
                    "direcao": grupo.get("pan") is not None or grupo.get("tilt") is not None,
                    "cores": len(paleta),
                })
        return saida

    def limites_estudio(self):
        """Os tetos, para a tela mostrar e os testes conferirem."""
        return {
            "periodo": {t: list(p) for t, p in self.ESTUDIO_PERIODO.items()},
            "raio": dict(self.ESTUDIO_RAIO),
            "cerca": dict(self.ESTUDIO_CERCA),
            "bpm": list(self.ESTUDIO_BPM),
            "minimo": self.ESTUDIO_MINIMO,
        }

    def normalizar_estudio(self, bruto):
        """Confere o pedido e devolve a especificacao LIMPA, ou None (parado).

        Levanta ErroMovimento para o que nao da para entender. Numero fora de
        0-100 e LIMITADO; tipo desconhecido, texto onde devia ter numero e
        lista vazia de luzes sao RECUSADOS. Luz que este lado nao conhece
        como animavel (a de frente, por exemplo) e simplesmente deixada de
        fora: ela nunca entra em animacao, peca quem pedir.
        """
        if bruto is None:
            return None
        if not isinstance(bruto, dict):
            raise ErroMovimento("a animacao veio num formato estranho")
        tipo = str(bruto.get("tipo") or "parado")
        if tipo == "parado":
            return None
        if tipo not in self.ESTUDIO_TIPOS:
            # Inclui "estrobo" e "piscar_forte": nao existem aqui.
            raise ErroMovimento("nao existe a animacao {!r}".format(tipo))

        conhecidas = self._bases_do_estudio()
        pedidas = bruto.get("luzes")
        if not isinstance(pedidas, (list, tuple)):
            raise ErroMovimento("faltou dizer em quais luzes")
        luzes = []
        for item in pedidas:
            if isinstance(item, bool):
                continue
            try:
                base = int(item)
            except (TypeError, ValueError):
                continue
            if base in conhecidas and base not in luzes:
                luzes.append(base)
        if not luzes:
            raise ErroMovimento("nenhuma das luzes escolhidas pode ser animada")

        limpo = {
            "tipo": tipo,
            "luzes": sorted(luzes),
            "velocidade": self._numero_0_100(bruto.get("velocidade"), "velocidade", 35),
            "tamanho": self._numero_0_100(bruto.get("tamanho"), "tamanho", 50),
            "atraso": self._numero_0_100(bruto.get("atraso"), "atraso", 0),
            "espelhar": bruto.get("espelhar") is True,
            "bpm": None,
        }

        bpm = bruto.get("bpm")
        if bpm is not None:
            erro = ErroMovimento("o tempo da musica precisa ser um numero")
            if isinstance(bpm, bool):
                raise erro
            try:
                bpm = float(bpm)
            except (TypeError, ValueError):
                raise erro
            if not math.isfinite(bpm):
                raise erro
            limpo["bpm"] = int(round(max(self.ESTUDIO_BPM[0], min(self.ESTUDIO_BPM[1], bpm))))

        if tipo == "trocar_cores":
            limpo["cores"] = self._normalizar_cores(bruto.get("cores"))
        return limpo

    def _normalizar_cores(self, bruto):
        """[{"4": [r,g,b,w], "5": [r,g,b,w,a]}, ...] — uma entrada por COR, e
        dentro dela os valores para refletor de 4 e de 5 canais de cor.

        Repare no que NAO vem: numero de canal. Onde escrever e decidido pela
        `paleta` do config deste lado; de fora chegam so os valores."""
        if not isinstance(bruto, (list, tuple)) or len(bruto) < 2:
            raise ErroMovimento("trocar cores precisa de pelo menos duas cores")
        if len(bruto) > self.ESTUDIO_MAX_CORES:
            raise ErroMovimento("cores demais (maximo {})".format(self.ESTUDIO_MAX_CORES))
        cores = []
        for item in bruto:
            if not isinstance(item, dict):
                raise ErroMovimento("uma das cores veio num formato estranho")
            cor = {}
            for tamanho, valores in item.items():
                if str(tamanho) not in ("3", "4", "5") or not isinstance(valores, (list, tuple)):
                    continue
                if len(valores) != int(tamanho):
                    raise ErroMovimento("uma das cores veio com valores de menos ou de mais")
                try:
                    cor[str(tamanho)] = [max(0, min(255, int(v))) for v in valores]
                except (TypeError, ValueError, OverflowError):
                    raise ErroMovimento("uma das cores tem valor que nao e numero")
            if not cor:
                raise ErroMovimento("uma das cores veio vazia")
            cores.append(cor)
        return cores

    def _periodo_estudio(self, limpo):
        tipo = limpo["tipo"]
        lento, rapido = self.ESTUDIO_PERIODO[tipo]
        if limpo.get("bpm"):
            periodo = 60.0 / limpo["bpm"] * self.ESTUDIO_BATIDAS[tipo]
            while periodo < rapido:
                periodo *= 2.0
            return periodo
        fracao = limpo["velocidade"] / 100.0
        return max(rapido, lento * (rapido / lento) ** fracao)

    def definir_estudio(self, bruto):
        """Liga (ou troca) a animacao do estudio. None ou tipo "parado" desliga.

        Devolve a especificacao limpa — a que de fato vale, ja com os
        limites — ou None. Ligar uma animacao do estudio DESLIGA o modo do
        culto que estivesse rodando: os dois nunca se somam.
        """
        limpo = self.normalizar_estudio(bruto)
        with self._lock:
            antes = self._assinatura()
            if limpo is None:
                self._estudio = None
                self._depois_da_troca(antes)
                return None
            anterior = self._estudio
            estado = {
                "espec": limpo,
                "periodo": self._periodo_estudio(limpo),
                "fase": 0.0,
                "raio": 0.0,
                "t": None,
                "posicao": {},      # {endereco: (pan, tilt)} da ultima saida
            }
            # Mexer num controle com a animacao rodando NAO recomeca nada: a
            # fase e o raio atual continuam de onde estavam. Sem isto, cada
            # toque na velocidade faria a cabeca saltar para outro ponto do
            # circulo. E a ultima posicao passa adiante SEMPRE, mesmo trocando
            # de animacao: e dela que o freio de velocidade parte.
            if anterior is not None:
                estado["t"] = anterior["t"]
                estado["posicao"] = dict(anterior["posicao"])
                if anterior["espec"]["tipo"] == limpo["tipo"]:
                    estado["fase"] = anterior["fase"]
                    estado["raio"] = anterior["raio"]
            self._estudio = estado
            self._atual = None
            self._seguir = None
            self._depois_da_troca(antes)
        return dict(limpo)

    def estudio(self):
        """A especificacao que esta valendo, ou None."""
        with self._lock:
            return dict(self._estudio["espec"]) if self._estudio else None

    def estudio_detalhe(self):
        """O que os numeros de 0 a 100 viraram de verdade. So para a tela."""
        with self._lock:
            if not self._estudio:
                return None
            espec = self._estudio["espec"]
            return {
                "periodo": round(self._estudio["periodo"], 3),
                "raio": round(self.ESTUDIO_RAIO.get(espec["tipo"], 0.0)
                              * espec["tamanho"] / 100.0, 1),
            }

    def _aplicar_estudio(self, quadro, t):
        with self._lock:
            estado = self._estudio
        if estado is None:
            return quadro
        try:
            self._passo_estudio(quadro, t, estado)
        except Exception:
            # Mesma regra dos modos: animacao com defeito nao derruba a luz.
            pass
        return quadro

    def _passo_estudio(self, quadro, t, estado):
        espec = estado["espec"]
        tipo = espec["tipo"]

        # O RELOGIO E ACUMULADO, nao t/periodo. Com t/periodo, trocar a
        # velocidade no meio muda a fase de repente — e fase de repente, numa
        # cabeca movel, e um tranco. Acumulando, a velocidade muda e a
        # posicao continua de onde estava.
        anterior = estado["t"]
        passo = 0.0 if anterior is None else max(0.0, min(0.25, t - anterior))
        estado["t"] = t
        estado["fase"] += passo / estado["periodo"]
        if tipo != "trocar_cores":
            # Na troca de cores a fase conta CORES e da a volta sozinha la.
            estado["fase"] = _fracao(estado["fase"])

        if tipo in self.ESTUDIO_DIRECAO:
            alvo = self.ESTUDIO_RAIO[tipo] * espec["tamanho"] / 100.0
            folga = self.ESTUDIO_ABERTURA * passo
            estado["raio"] += max(-folga, min(folga, alvo - estado["raio"]))

        defasagem = self.ESTUDIO_DEFASAGEM * espec["atraso"] / 100.0
        escolhidas = set(espec["luzes"])
        if tipo not in self.ESTUDIO_DIRECAO:
            escolhidas_que_andam = set()
        else:
            escolhidas_que_andam = escolhidas
        # Cabeca que estava andando e SAIU da animacao (trocaram as luzes, ou
        # a animacao virou uma de intensidade) nao salta de volta: caminha
        # ate onde a cena aponta, no mesmo freio, e so entao e esquecida.
        for base in [b for b in estado["posicao"] if b not in escolhidas_que_andam]:
            self._estudio_recolher(quadro, estado, base, passo)

        for grupo in self._grupos.values():
            indice = 0
            for base in grupo["bases"]:
                if base not in escolhidas:
                    continue
                fase = estado["fase"] + defasagem * indice
                if tipo in self.ESTUDIO_INTENSIDADE:
                    self._estudio_intensidade(quadro, grupo, base, tipo, _fracao(fase), espec)
                elif tipo in self.ESTUDIO_DIRECAO:
                    self._estudio_direcao(quadro, grupo, base, tipo, _fracao(fase),
                                          estado, passo, indice)
                else:
                    self._estudio_cores(quadro, grupo, base, fase, espec)
                indice += 1

    def _estudio_intensidade(self, quadro, grupo, base, tipo, fase, espec):
        minimo = 1.0 - (1.0 - self.ESTUDIO_MINIMO) * espec["tamanho"] / 100.0
        alvo = grupo
        if grupo.get("brilho") is None and not grupo.get("cores") and grupo.get("paleta"):
            # Refletor sem canal de brilho (o teto): escala a cor inteira.
            alvo = dict(grupo, cores=grupo["paleta"])
        self._intensidade(quadro, alvo, base, tipo, fase, {"minimo": minimo})

    def _estudio_recolher(self, quadro, estado, base, passo):
        grupo = self._grupos.get(self._bases_do_estudio().get(base))
        if grupo is None:
            del estado["posicao"][base]
            return
        casa = self._centro(quadro, grupo, base, {})
        folga = min(self.ESTUDIO_VELOCIDADE.values()) * passo
        ultima = estado["posicao"][base]
        pan = ultima[0] + max(-folga, min(folga, casa[0] - ultima[0]))
        tilt = ultima[1] + max(-folga, min(folga, casa[1] - ultima[1]))
        if abs(pan - casa[0]) < 0.5 and abs(tilt - casa[1]) < 0.5:
            del estado["posicao"][base]     # chegou: a cena volta a mandar
            return
        estado["posicao"][base] = (pan, tilt)
        self._escrever_posicao(quadro, grupo, base, pan, tilt, {})

    def _estudio_direcao(self, quadro, grupo, base, tipo, fase, estado, passo, indice):
        if grupo.get("pan") is None and grupo.get("tilt") is None:
            return      # par fixo nao se move
        espec, raio = estado["espec"], estado["raio"]
        centro_pan, centro_tilt = self._centro(quadro, grupo, base, {})
        # ESPELHAR: uma sim, uma nao, faz o contrario da vizinha.
        sinal = -1.0 if (espec["espelhar"] and indice % 2 == 1) else 1.0
        angulo = 2.0 * math.pi * fase
        if tipo == "circulo":
            pan = centro_pan + raio * math.cos(sinal * angulo)
            tilt = centro_tilt + raio * math.sin(sinal * angulo)
        elif tipo == "vai_e_vem":
            pan = centro_pan + sinal * raio * math.sin(angulo)
            tilt = centro_tilt
        else:   # varrer
            pan = centro_pan
            tilt = centro_tilt + sinal * raio * math.sin(angulo)

        # O FREIO. Seja qual for a conta acima, a posicao que sai daqui nunca
        # anda mais que ESTUDIO_VELOCIDADE passos por segundo. E o que segura
        # a cabeca quando alguem troca de animacao, mexe no atraso ou arrasta
        # a direcao com tudo rodando: em vez de saltar, ela vai ate la.
        cerca = self.ESTUDIO_CERCA
        pan = max(cerca["pan_min"], min(cerca["pan_max"], pan))
        tilt = max(cerca["tilt_min"], min(cerca["tilt_max"], tilt))
        ultima = estado["posicao"].get(base)
        if ultima is None:
            # Primeira vez: parte de onde a cena deixou a cabeca — mesmo que
            # seja fora da cerca (o forro, por exemplo). Dali ela CAMINHA
            # para dentro, em vez de saltar.
            ultima = (centro_pan, centro_tilt)
        folga = self.ESTUDIO_VELOCIDADE[tipo] * passo
        pan = ultima[0] + max(-folga, min(folga, pan - ultima[0]))
        tilt = ultima[1] + max(-folga, min(folga, tilt - ultima[1]))
        estado["posicao"][base] = (pan, tilt)

        # O ALVO ja foi posto dentro da cerca ali em cima, e a saida fica
        # sempre entre a posicao anterior e o alvo: nunca mais para fora do
        # que a propria cena ja tinha posto. Por isso aqui vai sem cerca (o
        # dicionario vazio = 0 a 255) — com ela, o caminho de volta do forro
        # viraria um salto. A outra protecao de _escrever_posicao continua
        # valendo: cabeca apagada nao se mexe.
        self._escrever_posicao(quadro, grupo, base, pan, tilt, {})

    def _estudio_cores(self, quadro, grupo, base, fase, espec):
        paleta = self._paleta_de(grupo)
        if not paleta:
            return      # este lado nao sabe onde fica a cor deste refletor
        canais = [base + int(d) for d in paleta]
        if not all(1 <= c <= 512 for c in canais):
            return
        # Apagado na cena fica apagado — vale para a cor, para o brilho e,
        # na cabeca movel, para o obturador.
        if not any(quadro[c - 1] for c in canais):
            return
        guardas = [grupo.get("brilho")]
        if grupo.get("pan") is not None or grupo.get("tilt") is not None:
            # So na cabeca movel: na cortina esse canal e o estrobo, e vive
            # em zero com o refletor aceso.
            guardas.append(grupo.get("obturador"))
        for deslocamento in guardas:
            if deslocamento is None:
                continue
            canal = base + int(deslocamento)
            if 1 <= canal <= 512 and quadro[canal - 1] == 0:
                return

        cores = [c.get(str(len(paleta))) for c in espec["cores"]]
        if any(c is None for c in cores):
            return
        total = len(cores)
        posicao = fase % total
        atual = int(posicao) % total
        dentro = posicao - int(posicao)
        # Fica 60% do tempo na cor e passa suave para a proxima nos 40%
        # finais. Sem corte seco: troca de cor nao pode parecer piscada.
        mistura = 0.0 if dentro < 0.6 else _seno01((dentro - 0.6) / 0.8)
        de, para = cores[atual], cores[(atual + 1) % total]
        for canal, a, b in zip(canais, de, para):
            quadro[canal - 1] = max(0, min(255, int(round(a + (b - a) * mistura))))


    # =======================================================================
    #  SEGUIR — as cabecas do teto acompanhando alguem, pela camera
    # =======================================================================
    #
    # QUEM DECIDE PARA ONDE e a ponte principal (ponte/rastreio.py), que olha
    # a camera. O que chega aqui e so o ALVO de cada cabeca: {endereco:
    # [pan, tilt]}. Quem decide COMO chegar la e este motor, com os limites
    # DESTA maquina — exatamente como no estudio:
    #
    #   - so endereco de grupo com pan/tilt no config local entra;
    #   - o alvo e preso na cerca do config local (seguir.cerca);
    #   - a cabeca nunca anda mais que SEGUIR_VELOCIDADE passos por segundo,
    #     e chega no alvo amaciando, sem tranco;
    #   - cabeca apagada nao se mexe (_escrever_posicao);
    #   - "Parado", qualquer modo do culto ou o estudio desligam o seguir.
    #
    # Se a camera perde a pessoa, o alvo para de mudar e a luz FICA onde
    # esta. Se a rede cai, a mesma coisa. Nada aqui apaga ou recentraliza.

    SEGUIR_VELOCIDADE = 60.0     # passos de pan/tilt por segundo, no maximo
    SEGUIR_AMACIAR = 5.0         # quanto do caminho anda por segundo (1/s)

    def configurar_seguir(self, cerca=None, velocidade=None):
        """Limites LOCAIS do seguir. Vem do config desta maquina."""
        limpa = {"pan_min": 0, "pan_max": 255, "tilt_min": 0, "tilt_max": 255}
        for chave in limpa:
            try:
                limpa[chave] = max(0, min(255, int((cerca or {})[chave])))
            except (KeyError, TypeError, ValueError):
                pass
        self._seguir_cerca = limpa
        try:
            v = float(velocidade)
            self._seguir_velocidade = max(5.0, min(self.SEGUIR_VELOCIDADE, v))
        except (TypeError, ValueError):
            self._seguir_velocidade = self.SEGUIR_VELOCIDADE

    def trocar_grupos(self, grupos):
        """Grupos novos sem reiniciar (cadastro de aparelhos, ponte/aparelhos.py).
        PARA o movimento em curso (modo, estudio, seguir e esmaecimento): ele
        foi montado nos enderecos antigos. A cena fica."""
        with self._lock:
            self._grupos = self._validar_grupos(grupos or {})
            self._canais_suaves = self._canais_que_se_misturam(self._grupos)
            self._atual = None
            self._estudio = None
            self._seguir = None
            self._transicao = None
            self._t0 = None
            specs = {k: m["spec"] for k, m in self._modos.items() if m.get("trajeto")}
        # Os trajetos (sessao ponte-movimentos-simples) sao montados em cima
        # dos grupos; definir_trajetos pega o lock sozinho.
        definir = getattr(self, "definir_trajetos", None)
        if definir:
            definir(specs)

    def _bases_moveis(self):
        mapa = {}
        for grupo in self._grupos.values():
            if grupo.get("pan") is None and grupo.get("tilt") is None:
                continue
            for base in grupo["bases"]:
                mapa.setdefault(base, grupo)
        return mapa

    def normalizar_seguir(self, bruto):
        """{"alvos": {endereco: [pan, tilt]}} limpo, ou None. Recusa o resto."""
        if not isinstance(bruto, dict):
            return None
        alvos = bruto.get("alvos")
        if not isinstance(alvos, dict):
            return None
        moveis = self._bases_moveis()
        cerca = self._seguir_cerca
        limpos = {}
        for endereco, par in alvos.items():
            try:
                base = int(endereco)
                pan, tilt = float(par[0]), float(par[1])
            except (TypeError, ValueError, IndexError, KeyError):
                continue
            if base not in moveis or not (math.isfinite(pan) and math.isfinite(tilt)):
                continue
            limpos[base] = (max(cerca["pan_min"], min(cerca["pan_max"], pan)),
                            max(cerca["tilt_min"], min(cerca["tilt_max"], tilt)))
        return limpos or None

    def definir_seguir(self, bruto):
        """Liga ou atualiza o seguir. Alvo invalido ou vazio DESLIGA.

        Atualizar NAO recomeca nada: a posicao atual de cada cabeca continua,
        e e dela que a cabeca anda ate o alvo novo. Ligar desliga o modo do
        culto e o estudio — os tres nunca se somam.
        """
        limpos = self.normalizar_seguir(bruto)
        with self._lock:
            antes = self._assinatura()
            if limpos is None:
                self._seguir = None
                self._depois_da_troca(antes)
                return None
            anterior = self._seguir or {"t": None, "posicao": {}}
            self._seguir = {"alvos": limpos, "t": anterior["t"],
                            "posicao": dict(anterior["posicao"])}
            self._atual = None
            self._estudio = None
            self._depois_da_troca(antes)
        return {str(b): [round(p, 1), round(t, 1)] for b, (p, t) in limpos.items()}

    def parar_seguir(self):
        with self._lock:
            antes = self._assinatura()
            self._seguir = None
            self._depois_da_troca(antes)

    def seguir(self):
        """O que esta valendo, no formato do fio, ou None."""
        with self._lock:
            if self._seguir is None:
                return None
            return {"alvos": {str(b): [round(p, 1), round(t, 1)]
                              for b, (p, t) in self._seguir["alvos"].items()}}

    def _aplicar_seguir(self, quadro, t):
        with self._lock:
            estado = self._seguir
        if estado is None:
            return quadro
        try:
            anterior = estado["t"]
            passo = 0.0 if anterior is None else max(0.0, min(0.25, t - anterior))
            estado["t"] = t
            moveis = self._bases_moveis()
            for base, (alvo_pan, alvo_tilt) in estado["alvos"].items():
                grupo = moveis.get(base)
                if grupo is None:
                    continue
                ultima = estado["posicao"].get(base)
                if ultima is None:
                    # Primeira vez: parte de onde a CENA deixou a cabeca.
                    ultima = self._centro(quadro, grupo, base, {})
                fracao = min(1.0, self.SEGUIR_AMACIAR * passo)
                folga = self._seguir_velocidade * passo
                pan = ultima[0] + max(-folga, min(folga, (alvo_pan - ultima[0]) * fracao))
                tilt = ultima[1] + max(-folga, min(folga, (alvo_tilt - ultima[1]) * fracao))
                estado["posicao"][base] = (pan, tilt)
                # Sem cerca aqui, pelo mesmo motivo do estudio: o alvo ja esta
                # dentro dela, e a saida fica sempre entre a posicao anterior
                # e o alvo. Cabeca apagada continua sem se mexer.
                self._escrever_posicao(quadro, grupo, base, pan, tilt, {})
        except Exception:
            pass
        return quadro
