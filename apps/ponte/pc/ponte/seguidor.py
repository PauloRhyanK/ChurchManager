"""O seguidor — a metade do agente que roda na maquina que ALCANCA a luz.

Para que isto existe: a interface de luz da igreja esta atras de um roteador
com NAT. A maquina que conduz o culto (e que serve o painel que todo mundo
abre) nao alcanca a interface; esta aqui alcanca. E NAT so deixa passar
conexao de SAIDA.

Entao o sentido se inverte: em vez de a outra ponte empurrar comando, ESTA
aqui vai buscar. Quatro vezes por segundo pergunta "qual quadro e qual modo
deveriam estar no ar?" e aplica na luz local. Tudo de saida. Nenhuma mudanca
de rede.

O QUE VIAJA PELA REDE e so o quadro PARADO e o NOME do modo. O movimento e
calculado aqui, a 30 quadros por segundo, pelo mesmo ponte/movimento.py. Duas
razoes: mandar 30 quadros por segundo pela rede seria desperdicio, e qualquer
engasgo da rede apareceria como tremida na luz. Assim a rede so carrega
mudanca, e o movimento e local e suave.

QUANDO A OUTRA PONTE SOME, a luz FICA COMO ESTAVA. Nao apaga. Num culto, luz
que apaga sozinha porque a rede piscou e muito pior que luz parada no ultimo
estado — e o reenvio do ClienteArtNet continua segurando o quadro.
"""

import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from . import mapa_luz


class Seguidor:
    def __init__(self, url, cliente, movimento=None, intervalo=0.25,
                 timeout=3.0, aviso=print, saneamento=None, beam=None, aparelhos=None):
        self._url = str(url).rstrip("/") + "/api/luz/quadro"
        self._cliente = cliente
        # Cadastro de aparelhos (spec §4.3): objeto com hash() e receber(cad).
        self._aparelhos = aparelhos
        self._aparelhos_falhou = (None, 0.0)    # (hash, quando) da ultima busca que falhou
        self._aparelhos_avisados = set()
        self._movimento = movimento
        self._beam = beam           # MotorBeam desta maquina (ponte/beam.py)
        self._agil = False          # alguem esta mexendo no beam agora
        self._intervalo = float(intervalo)
        self._timeout = float(timeout)
        self._aviso = aviso
        self._saneamento = self._ler_saneamento(saneamento or {})
        self._ja_reclamou = set()
        self.apresentar = None      # funcao -> cabecalhos X-Ponte-* (o app.py preenche)
        self._modo_visto = None
        # Caixa-preta (06/12/2026): o cliente grava os quadros logo depois de
        # cada troca de movimento e o resumo vai para o principal.
        if hasattr(cliente, "ao_gravar"):
            cliente.ao_gravar = self._relatar

        self._parar = threading.Event()
        self._thread = None
        self._visto = None          # (versao, modo) da ultima vez que agimos
        self._seguindo = False
        self._lock = threading.Lock()
        self._estado = {"ligado": False, "ultima": None, "erro": None,
                        "versao": None, "modo": None}

    # -- saneamento ---------------------------------------------------------
    #
    # ESTE E O PONTO EM QUE O DADO VIRA LUZ, e por isso e aqui que ele e
    # conferido. O quadro agora chega PELA REDE, de um painel SEM SENHA, numa
    # rede onde foram contados quase cem aparelhos — o wi-fi dos membros e o
    # mesmo segmento da producao. Qualquer um ali que ache a porta 8700 pode
    # mandar um quadro.
    #
    # Confiar em quem mandou seria errado por construcao. Entao o seguidor
    # sabe quais canais NUNCA devem sair do zero (estrobo, programa
    # automatico, reset das cabecas) e quais so aceitam valores seguros, e
    # aplica isso venha o quadro de onde vier.
    #
    # NAO HA EXCECAO, nem para o modo perigoso — e aqui houve uma correcao
    # que vale registrar, porque a primeira versao parecia certa e nao era.
    #
    # Ela abria uma brecha: com o modo perigoso ativo, o quadro do fio passava
    # INTEIRO. O nome do modo era validado localmente, mas o VALOR do estrobo
    # ainda vinha de fora. Bastava mandar o nome certo junto com o valor.
    #
    # Agora o quadro que chega e saneado SEMPRE. Quem escreve na faixa de
    # estrobo e so o motor local (movimento.py), depois, a partir do `valor`
    # que esta no config DESTA maquina. Assim a autorizacao E o valor sao
    # os dois locais, e a rede nao carrega estrobo em hipotese nenhuma.

    @staticmethod
    def _ler_saneamento(bruto):
        sempre_zero = set()
        for c in (bruto.get("sempre_zero") or []):
            try:
                sempre_zero.add(int(c))
            except (TypeError, ValueError):
                continue
        permitidos = {}
        for canal, valores in (bruto.get("so_estes_valores") or {}).items():
            try:
                permitidos[int(canal)] = {int(v) for v in valores}
            except (TypeError, ValueError):
                continue
        return {"sempre_zero": sempre_zero, "so_estes_valores": permitidos}

    def _sanear(self, quadro):
        barrados = []
        for canal in self._saneamento["sempre_zero"]:
            if quadro.get(canal):
                barrados.append((canal, quadro[canal]))
                quadro[canal] = 0
        for canal, permitidos in self._saneamento["so_estes_valores"].items():
            valor = quadro.get(canal)
            if valor is not None and valor not in permitidos:
                barrados.append((canal, valor))
                # Fecha, em vez de adivinhar o valor "proximo mais seguro":
                # refletor apagado e sempre uma escolha defensavel.
                quadro[canal] = 0
        return quadro, barrados

    # -- vida ---------------------------------------------------------------

    def comecar(self):
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._laco, daemon=True)
        self._thread.start()

    def parar(self):
        self._parar.set()
        if self._thread:
            self._thread.join(timeout=3.0)

    def retrato(self):
        with self._lock:
            return dict(self._estado)

    def trocar_url(self, url):
        """O principal mudou de endereco (ver ponte/achar_principal.py). A
        proxima busca ja vai no endereco novo, sem religar nada."""
        self._url = str(url).rstrip("/") + "/api/luz/quadro"

    # -- laco ---------------------------------------------------------------

    def _laco(self):
        falhas_seguidas = 0
        while not self._parar.is_set():
            try:
                corpo = self._buscar()
                self._aplicar(corpo)
                self._seguir_cadastro(corpo)
                if falhas_seguidas:
                    self._aviso("[seguidor] a ponte voltou")
                falhas_seguidas = 0
                with self._lock:
                    self._estado.update({"ligado": True, "ultima": time.time(),
                                         "erro": None,
                                         "versao": corpo.get("versao"),
                                         "modo": corpo.get("modo")})
            except Exception as erro:
                falhas_seguidas += 1
                # Reclama na PRIMEIRA falha e depois cala a boca. Repetir o
                # mesmo erro quatro vezes por segundo enche o registro e
                # esconde o que vier depois.
                if falhas_seguidas == 1:
                    self._aviso("[seguidor] perdi a ponte: {}".format(erro))
                with self._lock:
                    self._estado.update({"ligado": False, "erro": str(erro)})
                # A LUZ NAO APAGA. Fica no ultimo quadro, que o reenvio do
                # cliente continua mandando. Apagar sozinha por causa de um
                # engasgo de rede seria muito pior no meio do culto.

            # Com a ponte fora do ar, espaca as tentativas ate 2s: nao adianta
            # martelar, e assim o registro nao vira cachoeira. Seguindo alguem,
            # busca 10 vezes por segundo: o alvo muda o tempo todo, e cada
            # busca a menos e luz chegando atrasada na pessoa.
            normal = min(self._intervalo, 0.1) if self._seguindo or self._agil else self._intervalo
            espera = normal if not falhas_seguidas else min(
                2.0, self._intervalo * min(falhas_seguidas, 8))
            if self._parar.wait(espera):
                return

    def _buscar(self):
        # "sabe=estudio" so AVISA a outra ponte de que este seguidor entende
        # a chave "estudio" do quadro, para a tela de la poder dizer se a
        # animacao vai aparecer na igreja. Uma ponte antiga ignora o aviso.
        # Desde 06/12/2026 o seguidor se apresenta (nome, papel, versao): e
        # assim que o painel do principal sabe se o PC do som esta atualizado.
        cabecalhos = {}
        if self.apresentar is not None:
            try:
                cabecalhos = {k: str(v) for k, v in (self.apresentar() or {}).items() if v}
            except Exception:
                cabecalhos = {}
        requisicao = urllib.request.Request(self._url + "?sabe=estudio,seguir,trajeto" + (",beam" if self._beam is not None else "") + (",mapa3" if mapa_luz.ativo() else "") + (",aparelhos" if self._aparelhos is not None else "") + self._aplicado_na_url(), method="GET", headers=cabecalhos)
        with urllib.request.urlopen(requisicao, timeout=self._timeout) as resposta:
            return json.loads(resposta.read().decode("utf-8"))

    def _aplicado_na_url(self):
        """O "&aplicado=<hash>" do pedido: o cadastro de aparelhos em uso aqui, para o
        principal ver se o PC do som esta nos mesmos enderecos ("" = nenhum,
        o mapa v3). Sem aparelhos, ou sem saber o hash, nao manda nada."""
        if self._aparelhos is None:
            return ""
        try:
            h = self._aparelhos.hash()
        except Exception:
            return ""
        return "&aplicado=" + urllib.parse.quote(h if isinstance(h, str) else "", safe="")

    def _aplicar(self, corpo):
        if "erro" in corpo:
            raise RuntimeError(corpo["erro"])

        # O beam vai a cada busca, fora da assinatura: mexer nele nao reaplica
        # a cena. O motor daqui confere tudo de novo (faixas, area, obturador).
        if self._beam is not None:
            pedido = corpo.get("beam")
            self._agil = isinstance(pedido, dict) and pedido.get("agil") is True
            self._beam.definir(pedido)

        # A animacao do Estudio de luz viaja numa chave A PARTE, e nao no
        # "modo". De proposito: um seguidor antigo so le versao, canais e
        # modo — e nesse caso o modo diz "parado", que ele entende. Ele fica
        # com a luz certa e parada, em vez de receber um nome que nao conhece.
        estudio = corpo.get("estudio")
        # O SEGUIR muda o alvo varias vezes por segundo. Por isso o alvo NAO
        # entra na assinatura (senao a cena inteira seria reaplicada a cada
        # busca): entra so SE ha seguir. O alvo em si vai direto ao motor.
        seguir = corpo.get("seguir")
        # A caixinha "Transição suave" do painel. Vai a cada busca e fora da
        # assinatura: mudar so ela nao pode reaplicar a cena. E tem que entrar
        # ANTES do modo, para a troca que vem junto ja sair suave.
        if self._movimento is not None and "suave" in corpo:
            self._movimento.definir_suave(corpo.get("suave") is True)
        # Com o mapa DMX junto: se o principal atualizar, a cena entra de novo.
        versao = None if corpo.get("versao") is None else (corpo["versao"], corpo.get("mapa"))
        assinatura = (versao, corpo.get("modo"),
                      json.dumps(estudio, sort_keys=True) if estudio is not None else None,
                      seguir is not None,
                      json.dumps(corpo.get("criados"), sort_keys=True) if corpo.get("criados") else None,
                      json.dumps(corpo.get("trajetos"), sort_keys=True) if corpo.get("trajetos") else None)
        if assinatura == self._visto:
            self._passar_seguir(seguir)
            return      # nada mudou; o caso comum, e sai barato

        # SO O MOVIMENTO MUDOU (mesma cena, mesma versao): troca so o
        # movimento, sem reaplicar a cena. Reaplicar mandava um quadro da cena
        # PARADA antes do movimento novo — as cabecas voltavam ao centro e o
        # brilho subia por um instante: a "piscada" de 06/12/2026.
        if self._visto is not None and assinatura[0] == self._visto[0] and assinatura[0] is not None:
            self._trocar_movimento(corpo, estudio)
            self._passar_seguir(seguir)
            self._visto = assinatura
            return

        canais = corpo.get("canais") or {}
        if not isinstance(canais, dict):
            raise ValueError("canais veio num formato estranho")
        if mapa_luz.ativo() and corpo.get("mapa") != mapa_luz.VERSAO:
            # O principal ainda esta na versao antiga: a cena vem nos enderecos
            # de antes, que hoje sao de outras luzes.
            canais = mapa_luz.traduzir(canais)

        # ZERA TUDO ANTES. O retrato traz so os canais acesos — e assim deve
        # ser, senao viajam 512 numeros a cada mudanca. Mas entao aplicar
        # direto deixaria aceso o que a cena anterior acendeu e esta nao
        # menciona. Uma cena e estado absoluto, nao ajuste sobre o anterior.
        quadro = {numero: 0 for numero in range(1, 513)}
        descartados = 0
        for canal, valor in canais.items():
            # Canal ou valor fora da faixa e DESCARTADO aqui, em vez de deixar
            # o cliente levantar excecao. Com excecao, um unico numero errado
            # vindo do fio impediria a CENA INTEIRA de entrar — e, pior, como
            # a versao nao mudaria, nunca mais seria tentada. Uma cena quase
            # inteira e muito melhor que nenhuma.
            try:
                numero, nivel = int(canal), int(valor)
            except (TypeError, ValueError):
                descartados += 1
                continue
            if 1 <= numero <= 512 and 0 <= nivel <= 255:
                quadro[numero] = nivel
            else:
                descartados += 1
        if descartados:
            self._aviso("[seguidor] descartei {} canal(is) fora da faixa".format(descartados))

        quadro, barrados = self._sanear(quadro)
        if barrados:
            # Reclama uma vez por canal e cala. Se alguem estiver martelando
            # a porta, o registro nao pode virar cachoeira — mas o primeiro
            # aviso precisa aparecer, porque ele e a evidencia.
            novos = [b for b in barrados if b[0] not in self._ja_reclamou]
            for canal, _ in barrados:
                self._ja_reclamou.add(canal)
            if novos:
                self._aviso("[seguidor] barrei valor inseguro em {}".format(
                    ", ".join("canal {} = {}".format(c, v) for c, v in novos)))

        # Se isto levantar — rede caiu no meio do envio, por exemplo —, a
        # assinatura NAO e gravada, e a proxima volta tenta de novo. Marcar
        # como visto antes de aplicar deixaria a cena nova presa ate alguem
        # mexer no painel outra vez.
        # O movimento troca ANTES de a cena sair: o primeiro quadro da cena
        # nova ja vai com o movimento certo (sem um quadro parado no meio).
        self._trocar_movimento(corpo, estudio)
        self._cliente.aplicar(quadro)

        # Depois do modo, porque escolher("parado") desliga o seguir — e aqui
        # ele volta, se a outra ponte ainda esta seguindo.
        self._passar_seguir(seguir)
        self._visto = assinatura

    def _seguir_cadastro(self, corpo):
        """Depois do quadro: o principal ativou outro cadastro de aparelhos?
        Busca /api/aparelhos/ativo (timeout 3 s), guarda a copia e aplica. Uma
        falha nunca para a luz: avisa uma vez por hash, segue nas travas de
        agora e tenta o mesmo hash de novo so depois de 30 s."""
        info = corpo.get("aparelhos") if self._aparelhos is not None else None
        h = info.get("hash") if isinstance(info, dict) else None
        if not isinstance(h, str) or not h or h == self._aparelhos.hash():
            return
        if self._aparelhos_falhou[0] == h and time.time() - self._aparelhos_falhou[1] < 30:
            return
        antes = self._aparelhos.hash()
        try:
            cabecalhos = {}
            if self.apresentar is not None:
                cabecalhos = {k: str(v) for k, v in (self.apresentar() or {}).items() if v}
            pedido = urllib.request.Request(self._url.replace("/api/luz/quadro", "/api/aparelhos/ativo"),
                                            method="GET", headers=cabecalhos)
            with urllib.request.urlopen(pedido, timeout=3.0) as resposta:
                cad = json.loads(resposta.read().decode("utf-8"))
            if not self._aparelhos.receber(cad):
                raise ValueError("cadastro recusado")
            if self._aparelhos.hash() != h:
                raise ValueError("o cadastro recebido não bate com o do principal")
        except Exception as erro:
            self._aparelhos_falhou = (h, time.time())
            if h not in self._aparelhos_avisados:
                self._aparelhos_avisados.add(h)
                self._aviso(self._aviso_do_cadastro(h, antes, erro))
            return
        self._aparelhos_falhou = (None, 0.0)
        # A cena entra de novo, agora pelas travas do cadastro novo.
        self._visto = None
        self._aviso("[seguidor] cadastro de aparelhos do principal em uso")

    def _aviso_do_cadastro(self, h, antes, erro):
        """O aviso de uma tentativa que falhou, dizendo o que ficou em uso:
        o cadastro pode ter entrado (no todo ou em parte) antes do erro."""
        try:
            agora = self._aparelhos.hash()
        except Exception:
            agora = antes
        if agora == h:
            return ("[seguidor] o cadastro de aparelhos do principal entrou, mas com um erro no fim ({}); "
                    "as travas já são as dele".format(erro))
        if agora != antes:
            return ("[seguidor] o cadastro de aparelhos do principal entrou, mas o resultado aqui difere do "
                    "principal ({}): os catálogos das duas Pontes podem ser de versões diferentes; "
                    "atualize as duas. As travas em uso já são as do cadastro recebido".format(erro))
        return ("[seguidor] não consegui seguir o cadastro de aparelhos do principal "
                "({}); a luz segue com as travas de agora".format(erro))

    def _relatar(self, resumo):
        """Manda o resumo da caixa-preta ao principal (POST /api/luz/relato)."""
        import threading as _t

        def mandar():
            try:
                cab = {"Content-Type": "application/json"}
                if self.apresentar is not None:
                    cab.update({k: str(v) for k, v in (self.apresentar() or {}).items() if v})
                pedido = urllib.request.Request(self._url.replace("/api/luz/quadro", "/api/luz/relato"),
                                                data=json.dumps(resumo).encode("utf-8"), method="POST", headers=cab)
                with urllib.request.urlopen(pedido, timeout=self._timeout):
                    pass
            except Exception:
                pass        # a caixa-preta nunca atrapalha a luz
        _t.Thread(target=mandar, daemon=True).start()

    def _trocar_movimento(self, corpo, estudio):
        modo = corpo.get("modo") or "parado"
        if self._modo_visto is not None and modo != self._modo_visto and hasattr(self._cliente, "gravar_trecho"):
            try:
                self._cliente.gravar_trecho(4.0, "{} → {}".format(self._modo_visto, modo))
            except Exception:
                pass
        self._modo_visto = modo
        # Movimentos criados na tela da outra ponte: chegam as PECAS, e este
        # motor monta os efeitos com os grupos e limites DESTA maquina.
        if self._movimento is not None and corpo.get("criados") and hasattr(self._movimento, "definir_criados"):
            try:
                self._movimento.definir_criados(corpo["criados"], substituir=False)
            except Exception as erro:
                self._aviso("[seguidor] movimento criado recusado: {}".format(erro))
        # Cenas de movimento (/movimentos, 19/12/2026): chegam os alvos em
        # pan/tilt por endereco; este motor confere com o config DESTA maquina.
        if self._movimento is not None and corpo.get("trajetos") and hasattr(self._movimento, "definir_trajetos"):
            try:
                self._movimento.definir_trajetos(corpo["trajetos"], substituir=False)
            except Exception as erro:
                self._aviso("[seguidor] cena de movimento recusada: {}".format(erro))
        if self._movimento is not None and estudio is not None:
            # A especificacao que chega e conferida de novo AQUI, pelo motor
            # desta maquina: velocidade, raio e cerca de pan/tilt saem das
            # tabelas locais, nunca do fio. Se nao der para entender, PARADO.
            try:
                if self._movimento.definir_estudio(estudio) is None:
                    self._movimento.escolher(corpo.get("modo") or "parado")
            except Exception as erro:
                self._movimento.escolher("parado")
                self._aviso("[seguidor] animacao do estudio recusada: {}".format(erro))
        elif self._movimento is not None:
            try:
                self._movimento.escolher(corpo.get("modo") or "parado")
            except Exception as erro:
                # Modo que nao existe aqui (config diferente entre as duas
                # maquinas) nao pode impedir a CENA de entrar. Luz certa
                # parada e muito melhor que luz errada mexendo.
                self._aviso("[seguidor] modo recusado: {}".format(erro))

    def _passar_seguir(self, seguir):
        """O alvo da camera vai ao motor DESTA maquina, que confere tudo de
        novo com o config local (ver Movimento.normalizar_seguir)."""
        self._seguindo = seguir is not None
        if self._movimento is None or seguir is None:
            return
        try:
            if self._movimento.definir_seguir(seguir) is None:
                self._movimento.parar_seguir()
        except Exception as erro:
            self._movimento.parar_seguir()
            if "seguir" not in self._ja_reclamou:
                self._ja_reclamou.add("seguir")
                self._aviso("[seguidor] alvo do seguir recusado: {}".format(erro))
