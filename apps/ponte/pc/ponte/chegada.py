"""O guia de chegada: o passo a passo de quem chega para o culto.

O conteudo mora em chegada.yaml. Este modulo faz tres coisas com ele:

  1. MEDE, de fundo, tudo que da para medir (OBS responde? a TV esta na rede?
     o PC do som esta buscando a luz?) e guarda o resultado com a hora.
  2. EXECUTA os passos de um clique (abrir o retorno na TV, trocar a colecao
     do OBS, iniciar a transmissao).
  3. GUARDA o que foi marcado como feito, num arquivo ao lado — para o
     celular e o PC verem o mesmo, e para um reinicio da ponte nao zerar o
     progresso no meio da preparacao.

A REGRA QUE SUSTENTA O RESTO: passo com medida so fica verde pela medida.
"Feito" marcado a mao em cima de algo mensuravel e exatamente como um
checklist de papel mente — a pessoa marca "OBS aberto" de memoria e o OBS
esta fechado. Existe um "marcar mesmo assim", porque medida tambem erra e
ninguem pode ficar preso; mas ele aparece em ambar, nunca em verde.

E a segunda regra: SEM MEDIDA NAO E VERDE. Uma medida que ainda nao rodou,
ou que estourou, devolve ok=None e a tela mostra cinza.
"""

import base64
import json
import os
import re
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import yaml

PAUSA_MEDIDAS = 4.0

# Quanto tempo sem o PC do som buscar o quadro ate chamar de "parou". Ele
# busca 4 vezes por segundo; 6 segundos sao 24 buscas perdidas seguidas, o que
# nao acontece por soluço de rede.
LUZ_SILENCIO_MAXIMO = 6.0

# Entre uma varredura da rede e outra, quando a TV nao aparece (desligada).
VARREDURA_INTERVALO = 20.0


class ErroChegada(Exception):
    """Algo que quem opera consegue entender e resolver."""


def _hoje():
    return time.strftime("%Y-%m-%d")


def _porta_aberta(host, porta, timeout=1.0):
    try:
        with socket.create_connection((host, int(porta)), timeout=timeout):
            return True
    except OSError:
        return False


def _ip_pelo_mac(mac):
    """Procura um MAC na tabela de vizinhos do Windows. Devolve o IPv4 ou None.

    Usa `arp -a` e nao PowerShell: sobe em milissegundos, e isto roda de fundo
    a cada poucos segundos quando algo esta fora do ar.

    So acha quem ja trocou algum pacote com esta maquina desde o boot — o que,
    numa rede de igreja cheia de broadcast, e quase todo mundo em um minuto.
    Nao achar NAO prova que a maquina esta desligada.
    """
    alvo = _so_hex(mac)
    if len(alvo) != 12:
        return None
    for ip, mac_da_linha in _tabela_arp():
        if mac_da_linha == alvo and not ip.endswith(".255") and not ip.startswith("224."):
            return ip
    return None


def _so_hex(mac):
    return re.sub(r"[^0-9a-f]", "", str(mac or "").lower())


def _tabela_arp():
    """A tabela de vizinhos do Windows como lista de (ip, mac so em hex)."""
    try:
        saida = subprocess.run(
            ["arp", "-a"], capture_output=True, timeout=5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout.decode("cp850", errors="ignore")
    except Exception:
        return []
    linhas = []
    for linha in saida.splitlines():
        achado = re.match(r"\s*(\d+\.\d+\.\d+\.\d+)\s+([0-9a-fA-F:-]{17})\s", linha)
        if achado:
            linhas.append((achado.group(1), _so_hex(achado.group(2))))
    return linhas


def _ip_local():
    """O IP deste PC na rede (sem mandar nenhum pacote), ou None."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 9))
            return s.getsockname()[0]
    except OSError:
        return None


def _mesma_faixa(ip):
    """Os 254 enderecos da /24 de `ip`."""
    base = ip.rsplit(".", 1)[0]
    return ["{}.{}".format(base, n) for n in range(1, 255)]


def _varrer(ips, porta, timeout=0.4, testar=None, trabalhadores=64):
    """Quem, entre `ips`, tem a porta aberta. Em paralelo: uma /24 inteira
    leva cerca de 1 s, e de quebra a varredura enche a tabela ARP."""
    testar = testar or _porta_aberta
    ips = list(ips)
    if not ips:
        return []
    with ThreadPoolExecutor(max_workers=min(trabalhadores, len(ips))) as pool:
        respostas = list(pool.map(lambda ip: testar(ip, porta, timeout), ips))
    return [ip for ip, ok in zip(ips, respostas) if ok]


def _ip_pelo_mac_na(mac, tabela):
    alvo = _so_hex(mac)
    if len(alvo) != 12:
        return None
    for ip, mac_da_linha in tabela:
        if mac_da_linha == alvo and not ip.endswith(".255") and not ip.startswith("224."):
            return ip
    return None


def _mac_confere(ip, mac, tabela):
    """False so quando SEI que o IP e de outra maquina. Sem MAC configurado ou
    sem entrada no ARP nao da para negar, e a porta aberta ja diz bastante."""
    alvo = _so_hex(mac)
    if len(alvo) != 12:
        return True
    for ip_da_linha, mac_da_linha in tabela:
        if ip_da_linha == ip:
            return mac_da_linha == alvo
    return True


SSDP_GRUPO = ("239.255.255.250", 1900)
# A TV LG (webOS) se anuncia como "segunda tela": e o mesmo anuncio que os
# aplicativos de celular da LG usam para achar a TV, sem depender do MAC.
SSDP_BUSCA = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\n"
              "MX: 2\r\nST: urn:lge-com:service:webos-second-screen:1\r\n\r\n").encode("ascii")


def _tvs_webos(espera=2.0):
    """Os IPs que responderam ao anuncio SSDP como TV webOS. Lista vazia se a
    rede nao deixar (o anuncio e multicast: so alcanca a mesma rede)."""
    achados = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP) as s:
            s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
            s.settimeout(0.3)
            s.sendto(SSDP_BUSCA, SSDP_GRUPO)
            fim = time.time() + espera
            while time.time() < fim:
                try:
                    dados, (ip, _porta) = s.recvfrom(4096)
                except socket.timeout:
                    continue
                texto = dados.decode("utf-8", errors="ignore").lower()
                if ("webos" in texto or "lge" in texto) and ip not in achados:
                    achados.append(ip)
    except OSError:
        pass
    return achados


class Chegada:
    """Tudo do guia. Uma instancia por ponte.

    `servicos` e um dicionario de funcoes que o app.py entrega — o guia nao
    importa o app (seria circular) e nao conhece Flask:

      contexto()            -> o dict vivo de clientes
      estado()              -> copia do cache de estado (holyrics/obs)
      luz_vista()           -> (epoch da ultima busca de fora, ip) ou (None, None)
      rodar_cue(id)         -> (ok, texto)
      carregar_ordem(id)    -> (ok, texto)
      ordens()              -> {"carregada": {...}, "disponiveis": [...]}
      trocar_host_obs(host) -> refaz os clientes do OBS apontando para `host`
      host_obs()            -> o host atual do OBS
      novo_obs() / novo_holyrics() -> clientes SO do guia (ou None)
    """

    def __init__(self, raiz, servicos, dados=None):
        self._raiz = raiz
        self._s = servicos
        self._caminho_yaml = os.path.join(raiz, "chegada.yaml")
        # O estado pode morar em outra pasta (simulacao/treino: _treino/).
        self._caminho_estado = os.path.join(dados or raiz, "_chegada.json")
        self._tranca = threading.RLock()
        self._roteiro = {"rede": {}, "obs": {}, "ilhas": [], "passos": [],
                         "endereco": "", "letras_modo": "manual"}
        self._culto = None
        self._lido_em = None
        self._erro_do_roteiro = None
        self._medidas = {}
        self._feitos = {}
        self._dia = _hoje()
        self._tv_ip = None
        self._tv_varrida_em = 0.0   # quando varri a rede atras da TV pela ultima vez
        self._caminho_ip_tv = os.path.join(raiz, "_tv_ip.json")
        self._tv_mac_visto = None   # o MAC em que a TV ja respondeu (no Wi-Fi e outro)
        self._tv_ip = self._ler_ip_da_tv()
        self._tv_busca = ""         # o que a ultima busca achou na rede, para o painel
        self._vigia = None      # o vigia do retorno na TV, quando este PC tem um
        self._app_da_tv = (0.0, None)   # (quando perguntei, o que a TV disse que esta na tela)
        self._obs = None
        self._holyrics = None
        self._agindo = set()
        self._abrindo_retorno = threading.Lock()
        self._ler_roteiro()
        self._ler_estado()

    # -- roteiro ------------------------------------------------------------

    def _ler_roteiro(self):
        """Le o chegada.yaml se ele mudou. Roteiro quebrado NAO derruba nada:
        fica valendo o ultimo que funcionou, e a tela mostra o erro."""
        try:
            mudou_em = os.path.getmtime(self._caminho_yaml)
        except OSError:
            self._erro_do_roteiro = "nao achei o chegada.yaml"
            return
        if mudou_em == self._lido_em:
            return
        try:
            with open(self._caminho_yaml, "r", encoding="utf-8-sig") as arquivo:
                dados = yaml.safe_load(arquivo) or {}
            passos, vistos = [], set()
            for passo in dados.get("passos") or []:
                if not isinstance(passo, dict) or not passo.get("id"):
                    continue
                if passo["id"] in vistos:
                    raise ErroChegada("id repetido: {}".format(passo["id"]))
                vistos.add(passo["id"])
                passos.append(passo)
            ilhas = [i for i in (dados.get("ilhas") or []) if isinstance(i, dict) and i.get("id")]
            conhecidas = {i["id"] for i in ilhas}
            for passo in passos:
                if passo.get("ilha") not in conhecidas:
                    raise ErroChegada("o passo {} cita uma ilha que nao existe: {}".format(
                        passo["id"], passo.get("ilha")))
            with self._tranca:
                self._roteiro = {
                    "rede": dados.get("rede") or {},
                    "obs": dados.get("obs") or {},
                    "ilhas": ilhas,
                    "passos": passos,
                    "endereco": str(dados.get("endereco") or "")
                                if dados.get("endereco_no_ar") else "",
                    "letras_modo": str((dados.get("letras") or {}).get("modo") or "manual"),
                }
                self._lido_em = mudou_em
                self._erro_do_roteiro = None
        except Exception as erro:
            self._lido_em = mudou_em     # nao reler o mesmo arquivo ruim em laco
            self._erro_do_roteiro = "chegada.yaml com erro: {}".format(erro)
            print("  AVISO: {}".format(self._erro_do_roteiro))

    # -- progresso ----------------------------------------------------------

    def _ler_estado(self):
        """utf-8-sig de proposito: editor do Windows grava BOM, e BOM ja fez
        esta ponte perder dado calada uma vez (ver _ler_marcas no app.py)."""
        if not os.path.exists(self._caminho_estado):
            return
        try:
            with open(self._caminho_estado, "r", encoding="utf-8-sig") as arquivo:
                dados = json.load(arquivo) or {}
            if dados.get("dia") == _hoje() and isinstance(dados.get("feitos"), dict):
                self._feitos = dados["feitos"]
                if isinstance(dados.get("culto"), dict):
                    self._culto = dados["culto"]
        except Exception as erro:
            print("  AVISO: nao consegui ler {}: {}".format(self._caminho_estado, erro))

    def _gravar_estado(self):
        try:
            with open(self._caminho_estado, "w", encoding="utf-8") as arquivo:
                json.dump({"dia": self._dia, "feitos": self._feitos, "culto": self._culto},
                          arquivo, ensure_ascii=False, indent=2)
        except OSError as erro:
            print("  AVISO: nao consegui gravar o progresso da chegada: {}".format(erro))

    def _virar_o_dia(self):
        """Progresso e por dia. Ontem todo mundo marcou "nobreak ligado"; isso
        nao diz nada sobre hoje."""
        if self._dia != _hoje():
            self._dia = _hoje()
            self._feitos = {}
            self._culto = None
            self._gravar_estado()

    def recomecar(self):
        """Para o segundo culto do mesmo dia."""
        with self._tranca:
            self._feitos = {}
            self._culto = None
            self._gravar_estado()

    def definir_culto(self, ordem, hora, presentes):
        """O formulario da primeira tela: qual culto, que horas, quem veio.

        E a primeira coisa que o PC principal pergunta, e nao e burocracia:
        as tres respostas mudam o que o guia faz. O culto escolhe a ordem (os
        botoes do painel); a hora vira o "faltam 40 minutos" de cada tela; e
        quem veio decide de quem sao os passos — funcao sem ninguem cai para
        quem esta no PC principal, em vez de ficar esquecida.
        """
        hora = str(hora or "").strip()
        if not re.match(r"^([01]?\d|2[0-3]):[0-5]\d$", hora):
            raise ErroChegada("a hora tem que ser assim: 19:30")
        conhecidas = [i["id"] for i in self._roteiro["ilhas"]]
        presentes = [p for p in (presentes or []) if p in conhecidas]
        # So troca a ordem se ela MUDOU. Carregar uma ordem zera o ponteiro
        # ("em que momento do culto estamos"); recarregar a mesma, so porque
        # alguem corrigiu a hora no meio do culto, faria o painel perder o
        # lugar com a pregacao no ar.
        carregada = (self._s["ordens"]().get("carregada") or {}).get("id")
        if str(ordem or "") != str(carregada or ""):
            ok, texto = self._s["carregar_ordem"](str(ordem or ""))
            if not ok:
                raise ErroChegada(texto)
        with self._tranca:
            self._virar_o_dia()
            self._culto = {"ordem": str(ordem), "hora": hora, "presentes": presentes,
                           "em": time.strftime("%H:%M")}
            self._gravar_estado()

    def marcar(self, passo_id, feito=True, forcado=False):
        with self._tranca:
            passo = self._passo(passo_id)
            if feito:
                # Passo com medida so aceita marca a mao como FORCADA, e ela
                # fica registrada como tal.
                como = "forcado" if passo.get("confere") else "mao"
                if passo.get("confere") and not forcado:
                    raise ErroChegada("este passo e conferido pelo sistema")
                self._feitos[passo_id] = {"em": time.strftime("%H:%M"), "como": como}
            else:
                self._feitos.pop(passo_id, None)
            self._gravar_estado()

    def _passo(self, passo_id):
        for passo in self._roteiro["passos"]:
            if passo["id"] == passo_id:
                return passo
        raise ErroChegada("nao existe o passo {!r}".format(passo_id))

    # -- medidas ------------------------------------------------------------

    def comecar(self):
        threading.Thread(target=self._medir_sempre, daemon=True).start()

    def _medir_sempre(self):
        while True:
            try:
                self._ler_roteiro()
                with self._tranca:
                    nomes = {p["confere"] for p in self._roteiro["passos"] if p.get("confere")}
                for nome in sorted(nomes):
                    self._medidas[nome] = self._medir(nome)
            except Exception:
                # Esta thread nao pode morrer: tela com medida velha parecendo
                # nova e pior do que tela sem medida.
                pass
            time.sleep(PAUSA_MEDIDAS)

    def _medir(self, nome):
        funcao = getattr(self, "_mede_" + nome, None)
        if funcao is None:
            return {"ok": None, "detalhe": "nao sei medir '{}'".format(nome), "em": time.time()}
        # Uma medida devolve (ok, detalhe) ou (ok, detalhe, desde).
        #
        # O DETALHE TEM QUE SER ESTAVEL: nada de "parou ha 12 segundos" no
        # texto. A tela se redesenha quando o texto muda, e um texto que muda
        # a cada medida refaz os botoes debaixo do dedo de quem esta tocando —
        # foi assim que um clique de teste se perdeu em 12/11. O "ha quanto
        # tempo" vai em `desde`, e a tela conta sozinha sem se redesenhar.
        desde = None
        try:
            resultado = funcao()
            ok, detalhe = resultado[0], resultado[1]
            if len(resultado) > 2:
                desde = resultado[2]
        except Exception as erro:
            ok, detalhe = None, "a medida falhou: {}".format(erro)
        return {"ok": ok, "detalhe": detalhe, "desde": desde, "em": time.time()}

    def _cliente_obs(self):
        if self._obs is None:
            self._obs = self._s["novo_obs"]()
        return self._obs

    def _cliente_holyrics(self):
        if self._holyrics is None:
            self._holyrics = self._s["novo_holyrics"]()
        return self._holyrics

    def _mede_holyrics(self):
        dados = (self._s["estado"]() or {}).get("holyrics")
        if dados is None:
            return False, "o Holyrics nao respondeu"
        # SO "respondendo", sem dizer o que esta no telao. Dizia, e era um erro
        # com consequencia: no meio da pregacao o slide muda a cada minuto, o
        # texto da medida mudava junto, e a tela do guia se refazia inteira
        # debaixo do dedo de quem estava tocando. O detalhe de uma medida tem
        # que ser tao estavel quanto o estado que ela mede.
        return True, "respondendo"

    def _mede_obs(self):
        dados = (self._s["estado"]() or {}).get("obs")
        if dados is not None:
            return True, "conectado em {}".format(self._s["host_obs"]())
        # Nao respondeu. Antes de dizer "esta fechado", ver se o notebook so
        # mudou de endereco — foi exatamente o que aconteceu em 12/11.
        mudou = self._reachar_obs()
        if mudou:
            return None, "o notebook mudou para {} · reconectando".format(mudou)
        ip = _ip_pelo_mac((self._roteiro["rede"].get("obs") or {}).get("mac"))
        if ip:
            return False, "o notebook esta na rede ({}), mas o OBS nao responde".format(ip)
        return False, "nao achei o notebook na rede, nem pelo MAC"

    def _reachar_obs(self):
        mac = (self._roteiro["rede"].get("obs") or {}).get("mac")
        ip = _ip_pelo_mac(mac)
        if not ip or ip == self._s["host_obs"]():
            return None
        if not _porta_aberta(ip, 4455, timeout=1.5):
            return None
        self._s["trocar_host_obs"](ip)
        self._obs = None            # o cliente do guia apontava para o antigo
        print("  [chegada] OBS reachado pelo MAC em {}".format(ip))
        return ip

    def _mede_obs_colecao(self):
        cliente = self._cliente_obs()
        if cliente is None:
            return None, "OBS desligado no config.yaml"
        esperada = str((self._roteiro["obs"] or {}).get("colecao") or "")
        atual = cliente.pedir("GetSceneCollectionList").get("currentSceneCollectionName")
        if not esperada:
            return None, "falta dizer a colecao em chegada.yaml (obs: colecao:)"
        if atual == esperada:
            return True, "colecao: {}".format(atual)
        return False, "o OBS esta em \"{}\" · o culto usa \"{}\"".format(atual, esperada)

    def _mede_obs_estudio(self):
        cliente = self._cliente_obs()
        if cliente is None:
            return None, "OBS desligado no config.yaml"
        ligado = bool(cliente.pedir("GetStudioModeEnabled").get("studioModeEnabled"))
        return (True, "Modo Estudio ligado") if ligado else (False, "o Modo Estudio esta desligado")

    def _mede_transmitindo(self):
        dados = (self._s["estado"]() or {}).get("obs")
        if dados is None:
            return None, "sem resposta do OBS"
        if dados.get("transmitindo"):
            return True, "transmitindo" + (" e gravando" if dados.get("gravando") else "")
        return False, "o OBS nao esta transmitindo"

    def _mede_luz(self):
        visto, de = self._s["luz_vista"]()
        if visto is None:
            return False, "o PC do som ainda nao buscou a luz desde que a ponte subiu"
        if time.time() - visto <= LUZ_SILENCIO_MAXIMO:
            return True, "o PC do som esta buscando a luz"
        return False, "o PC do som parou de buscar a luz", visto

    def _ler_ip_da_tv(self):
        try:
            with open(self._caminho_ip_tv, encoding="utf-8") as arquivo:
                dados = json.load(arquivo)
            mac = dados.get("mac")
            self._tv_mac_visto = mac if isinstance(mac, str) and len(_so_hex(mac)) == 12 else None
            ip = dados.get("ip")
            return ip if isinstance(ip, str) else None
        except (OSError, ValueError, AttributeError):
            return None

    def _guardar_ip_da_tv(self, ip, tabela=None):
        """O ultimo IP bom (e o MAC visto nele) sobrevive a reinicio da ponte."""
        self._tv_ip = ip
        self._tv_busca = ""
        for ip_da_linha, mac_da_linha in (tabela if tabela is not None else _tabela_arp()):
            if ip_da_linha == ip and len(mac_da_linha) == 12:
                self._tv_mac_visto = mac_da_linha
        try:
            with open(self._caminho_ip_tv, "w", encoding="utf-8") as arquivo:
                json.dump({"ip": ip, "mac": self._tv_mac_visto}, arquivo)
        except OSError:
            pass

    def _e_a_tv(self, ip, mac, tabela):
        """O MAC do IP e o do chegada.yaml ou o que a TV ja mostrou (o do Wi-Fi
        e diferente do do cabo); sem entrada no ARP nao da para negar."""
        return _mac_confere(ip, mac, tabela) or (
            bool(self._tv_mac_visto) and _mac_confere(ip, self._tv_mac_visto, tabela))

    def _ip_da_tv(self):
        """Onde a TV esta agora, ou None. A rede da igreja muda o IP dela, entao:
        1) os palpites (ultimo IP bom, IP do chegada.yaml e o do ARP pelo MAC)
        sao testados JUNTOS na 3000 (porta do SSAP, que o script do retorno
        usa) e conferidos pelo MAC; 2) se nenhum serve, varre a /24 em
        paralelo, no maximo uma vez a cada VARREDURA_INTERVALO segundos."""
        conf = self._roteiro["rede"].get("tv") or {}
        mac = conf.get("mac")
        tabela = _tabela_arp()
        palpites = []
        for ip in (self._tv_ip, _ip_pelo_mac_na(mac, tabela), conf.get("ip")):
            if ip and ip not in palpites:
                palpites.append(ip)
        for ip in _varrer(palpites, 3000, timeout=1.0):
            if self._e_a_tv(ip, mac, tabela):
                self._guardar_ip_da_tv(ip, tabela)
                return ip
        agora = time.time()
        if agora - self._tv_varrida_em < VARREDURA_INTERVALO:
            return None
        self._tv_varrida_em = agora
        # 20/12/2026: "nao achei a TV na rede" com a TV ligada. A busca so
        # aceitava o MAC do cabo; no Wi-Fi a TV tem outro e era descartada. Agora
        # a propria TV diz quem e (SSDP do webOS), e o MAC dela fica guardado.
        webos = [ip for ip in _tvs_webos() if _porta_aberta(ip, 3000, timeout=1.0)]
        tabela = _tabela_arp()
        if webos:
            conhecidos = [m for m in (_so_hex(mac), self._tv_mac_visto) if m and len(m) == 12]
            certo = [ip for ip in webos if any(i == ip and m in conhecidos for i, m in tabela)]
            if certo or len(webos) == 1:
                ip = (certo or webos)[0]
                self._guardar_ip_da_tv(ip, tabela)
                return ip
        faixas = []
        for base in (_ip_local(), conf.get("ip")):
            if base and base.rsplit(".", 1)[0] not in [f.rsplit(".", 1)[0] for f in faixas]:
                faixas.append(base)
        achados = []
        for base in faixas:
            achados += _varrer(_mesma_faixa(base), 3000, timeout=0.8)
        tabela = _tabela_arp()      # a varredura acabou de preenche-la
        alvos = [m for m in (_so_hex(mac), self._tv_mac_visto) if m and len(m) == 12]
        for ip in achados:
            if any(i == ip and m in alvos for i, m in tabela):
                self._guardar_ip_da_tv(ip, tabela)
                return ip
        if not alvos and len(achados) == 1:
            self._guardar_ip_da_tv(achados[0], tabela)
            return achados[0]
        redes = ", ".join(f.rsplit(".", 1)[0] + ".x" for f in faixas) or "nenhuma rede"
        if achados:
            self._tv_busca = "procurei em {}: {} com a porta da TV, mas com outro MAC (o do chegada.yaml e {})".format(
                redes, ", ".join(achados[:4]), mac)
        else:
            self._tv_busca = "procurei em {}: nenhum aparelho com a porta da TV (3000) e nenhuma TV LG respondeu".format(redes)
        return None

    def _mede_tv(self):
        # Com o vigia ligado, quem bate na TV e so ele, de 5 em 5 segundos.
        # Antes esta medida abria uma conexao propria a cada volta, e a TV
        # ficava com varias conexoes penduradas.
        if self._vigia is not None:
            ligada, ip = self._vigia.tv()
            if not ligada and self._vigia.retrato()["estado"] == "no_ar":
                return True, "TV recebendo o retorno (IP nao achado)"
        else:
            ip = self._ip_da_tv()
            ligada = bool(ip)
        if ligada:
            return True, "TV ligada e na rede ({})".format(ip)
        return False, "nao achei a TV na rede (desligada ou em outro IP)" + (
            ": " + self._tv_busca if self._tv_busca else "")

    def _mede_retorno_tv(self):
        """O retorno esta NO AR? Quem responde e o Sunshine (a TV esta
        recebendo a tela), nao o script ter rodado sem erro."""
        if self._vigia is None:
            return None, "este PC nao vigia o retorno na TV"
        r = self._vigia.retrato()
        if r["estado"] == "sem_sinal":
            return None, r["texto"]
        return r["estado"] == "no_ar", r["texto"], r["desde"]

    # -- a TV, para o vigia (ponte/vigia_tv.py) -------------------------------

    def culto(self):
        """O que o voluntario respondeu no formulario de hoje, ou None."""
        with self._tranca:
            self._virar_o_dia()
            return dict(self._culto) if self._culto else None

    def tem_tv(self):
        conf = self._roteiro["rede"].get("tv") or {}
        return bool(conf.get("script"))

    def ligar_vigia(self, vigia):
        self._vigia = vigia

    def ip_da_tv(self):
        return self._ip_da_tv()

    def _mede_tv_mostrando_retorno(self):
        """O item automatico da chegada: verde so com a TV ligada, o
        Moonlight na tela e a sessao no Sunshine. As tres coisas."""
        if self._vigia is None:
            return None, "este PC nao vigia o retorno na TV"
        r = self._vigia.retrato()
        if r["estado"] == "sem_sinal":
            return None, r["texto"]
        ligada, ip = self._vigia.tv()
        if not ligada and r["estado"] == "no_ar":
            # O Sunshine tem a TV recebendo: ela esta ligada e projetando, mesmo
            # que a ponte nao tenha achado o IP dela (rede que troca de IP).
            return True, "TV recebendo o retorno (a ponte nao achou o IP dela, mas o Sunshine confirma)", r["desde"]
        if not ligada:
            return False, "a TV nao esta na rede" + (": " + r["motivo"] if r.get("motivo") else ""), r["desde"]
        if r["estado"] != "no_ar":
            return False, r["texto"] + (": " + r["motivo"] if r.get("motivo") else ""), r["desde"]
        # Perguntar o aplicativo a TV custa um PowerShell: no maximo de 30 em 30 s.
        agora = time.time()
        if agora - self._app_da_tv[0] > 30:
            self._app_da_tv = (agora, self.tela_da_tv(ip))
        app = self._app_da_tv[1]
        if app and app != "com.limelight.webos":
            return False, "a TV recebe o retorno, mas esta com outro aplicativo na tela ({})".format(app), r["desde"]
        return True, "TV ligada, retorno na tela e o Sunshine transmitindo" + (
            "" if app else " (a TV nao disse o que esta na tela)"), r["desde"]

    def _faz_retorno_protocolo(self, dados):
        """"Tentar de novo": o ciclo inteiro do vigia, agora (ligar a TV pela
        rede, esperar ela aparecer, abrir o retorno, conferir no Sunshine)."""
        if self._vigia is None:
            raise ErroChegada("este PC nao vigia o retorno na TV")
        self._vigia.tentar_agora()
        return True, "tentando: ligar a TV, abrir o retorno e conferir. Leva ate um minuto; acompanhe aqui."

    def mac_da_tv(self):
        return (self._roteiro["rede"].get("tv") or {}).get("mac")

    def palpite_do_ip_da_tv(self):
        """O ultimo IP em que a TV respondeu, ou o do chegada.yaml: para onde
        mandar o "ligar pela rede" quando ela esta desligada."""
        return self._tv_ip or (self._roteiro["rede"].get("tv") or {}).get("ip")

    def tela_da_tv(self, ip):
        """O id do aplicativo que esta na tela da TV, ou None se nao deu para
        saber. Pergunta pelo mesmo script do retorno (-Action Status)."""
        conf = self._roteiro["rede"].get("tv") or {}
        script = conf.get("script")
        if not script or not os.path.exists(script) or not ip:
            return None
        try:
            resultado = subprocess.run(
                ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
                 "-File", script, "-Action", "Status", "-TvIp", ip],
                capture_output=True, timeout=20,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except Exception:
            return None
        saida = (resultado.stdout or b"").decode("cp850", errors="ignore")
        if "com.limelight.webos" in saida:
            return "com.limelight.webos"
        # Um id de aplicativo do webOS tem cara de "com.webos.app.hdmi1" ou
        # "youtube.leanback.v4": tres pedacos ou mais, separados por ponto.
        import re
        achado = re.search(r"\b[a-z][a-z0-9\-]*(?:\.[a-z0-9_\-]+){2,}\b", saida)
        return achado.group(0) if achado else None

    def reabrir_retorno(self, do_vigia=False):
        """(ok, texto). Abre o retorno agora, pelo script de `rede.tv`. Nao
        depende de nenhum passo do chegada.yaml: o botao de la pode mudar de
        nome sem o vigia perder o comando."""
        try:
            return self._faz_retorno_tv({"do_vigia": bool(do_vigia)})
        except ErroChegada as erro:
            return False, str(erro)
        except Exception as erro:
            return False, "nao deu certo: {}".format(erro)

    def _mede_lista_do_dia(self):
        cliente = self._cliente_holyrics()
        if cliente is None:
            return None, "Holyrics desligado no config.yaml"
        corpo = cliente.pedir("GetLyricsPlaylist")
        lista = corpo.get("data") if isinstance(corpo, dict) and "data" in corpo else corpo
        lista = lista or []
        if not lista:
            return False, "a lista de musicas do Holyrics esta vazia"
        nomes = [str(m.get("title") or "?") for m in lista if isinstance(m, dict)]
        resumo = ", ".join(nomes[:3]) + ("…" if len(nomes) > 3 else "")
        return True, "{} musica(s) na lista: {}".format(len(lista), resumo)

    # -- acoes --------------------------------------------------------------

    def agir(self, passo_id, dados=None):
        """Executa o clique de um passo. Devolve {"ok", "texto"}.

        Um clique por passo de cada vez: abrir o retorno na TV leva 20
        segundos, e um segundo clique impaciente mandaria as teclas em dobro
        para a TV, parando na tela errada.
        """
        dados = dados or {}
        with self._tranca:
            passo = self._passo(passo_id)
            nome = passo.get("acao")
            if not nome:
                raise ErroChegada("este passo nao tem botao")
            if passo_id in self._agindo:
                return {"ok": False, "texto": "ja estou fazendo isso — espere terminar"}
            self._agindo.add(passo_id)
        try:
            funcao = getattr(self, "_faz_" + nome, None)
            if funcao is None:
                raise ErroChegada("nao sei fazer '{}'".format(nome))
            ok, texto = funcao(dados)
        except ErroChegada as erro:
            ok, texto = False, str(erro)
        except Exception as erro:
            ok, texto = False, "nao deu certo: {}".format(erro)
        finally:
            with self._tranca:
                self._agindo.discard(passo_id)

        # UM CLIQUE QUE DEU CERTO NAO MARCA O PASSO COMO FEITO. Marcava, na
        # primeira versao — e ai "abrir o retorno na TV" ficava verde porque o
        # comando saiu, nao porque a letra apareceu. Quem tem medida, fica
        # verde pela medida; quem nao tem, espera a pessoa olhar e dizer Feito.
        if ok and passo.get("confere"):
            # Medir de novo JA, para a tela nao ficar 4 segundos vermelha
            # depois de um clique que funcionou.
            self._medidas[passo["confere"]] = self._medir(passo["confere"])
        return {"ok": bool(ok), "texto": texto}

    def _faz_abrir_holyrics(self, dados):
        exe = self._roteiro["rede"].get("holyrics_exe")
        if not exe or not os.path.exists(exe):
            raise ErroChegada("nao achei o Holyrics em {}".format(exe))
        if (self._s["estado"]() or {}).get("holyrics") is not None:
            return True, "o Holyrics ja esta aberto"
        subprocess.Popen([exe], cwd=os.path.dirname(exe))
        return True, "abrindo o Holyrics — fica verde quando ele responder, uns 30 segundos"

    def _faz_retorno_tv(self, dados):
        # Uma guarda so para o botao e o vigia: duas aberturas juntas mandam as
        # teclas em dobro para a TV, que para na tela errada.
        if not self._abrindo_retorno.acquire(blocking=False):
            return False, "ja estou fazendo isso — espere terminar"
        try:
            return self._mandar_retorno(dados)
        finally:
            self._abrindo_retorno.release()

    def _mandar_retorno(self, dados):
        conf = self._roteiro["rede"].get("tv") or {}
        script = conf.get("script")
        if not script or not os.path.exists(script):
            raise ErroChegada("nao achei o script do retorno em {}".format(script))
        ip = self._ip_da_tv()
        if not ip:
            raise ErroChegada("nao achei a TV na rede. Ela esta ligada e na mesma rede deste PC?")
        resultado = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
             "-File", script, "-Action", "Retorno", "-TvIp", ip],
            capture_output=True, timeout=120,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        saida = (resultado.stdout or b"").decode("cp850", errors="ignore").strip()
        ultima = [l.strip() for l in saida.splitlines() if l.strip()][-1:] or [""]
        if resultado.returncode != 0:
            raise ErroChegada("o script do retorno falhou: {}".format(ultima[0] or "sem detalhe"))
        # Uma PESSOA abriu: o vigia passa a cuidar do retorno. Quando quem
        # chamou foi o proprio vigia, ele nao pode zerar a conta das falhas.
        if self._vigia is not None and not dados.get("do_vigia"):
            self._vigia.abriram_na_mao()
        return True, "comando enviado para a TV. Olhe para ela: apareceu a letra?"

    def _faz_obs_colecao(self, dados):
        cliente = self._s["contexto"]().get("obs")
        if cliente is None:
            raise ErroChegada("OBS desligado no config.yaml")
        esperada = str((self._roteiro["obs"] or {}).get("colecao") or "")
        if not esperada:
            raise ErroChegada("falta dizer a colecao em chegada.yaml")
        # Trocar de colecao derruba e recarrega todas as fontes. Com o culto
        # no ar, isso e tela preta no YouTube.
        if cliente.pedir("GetStreamStatus").get("outputActive") or \
           cliente.pedir("GetRecordStatus").get("outputActive"):
            raise ErroChegada("o OBS esta transmitindo ou gravando — nao troco de colecao agora")
        cliente.pedir("SetCurrentSceneCollection", {"sceneCollectionName": esperada})
        return True, "colecao trocada para {}".format(esperada)

    def _faz_obs_estudio(self, dados):
        cliente = self._s["contexto"]().get("obs")
        if cliente is None:
            raise ErroChegada("OBS desligado no config.yaml")
        cliente.pedir("SetStudioModeEnabled", {"studioModeEnabled": True})
        return True, "Modo Estudio ligado"

    def _faz_transmitir(self, dados):
        return self._s["rodar_cue"]("transmitir")

    def _faz_carregar_ordem(self, dados):
        opcao = dados.get("opcao")
        if not opcao:
            raise ErroChegada("escolha uma das ordens")
        return self._s["carregar_ordem"](str(opcao))

    # -- imagem -------------------------------------------------------------

    def imagem_do_obs(self):
        """Uma foto do que o OBS esta pondo no ar. Devolve (bytes, mime).

        E so leitura: pedir captura nao mexe em cena nem em transmissao.
        """
        cliente = self._cliente_obs()
        if cliente is None:
            raise ErroChegada("OBS desligado no config.yaml")
        cena = cliente.pedir("GetCurrentProgramScene")
        nome = cena.get("sceneName") or cena.get("currentProgramSceneName")
        if not nome:
            raise ErroChegada("o OBS nao disse qual cena esta no ar")
        foto = cliente.pedir("GetSourceScreenshot", {
            "sourceName": nome, "imageFormat": "jpg",
            "imageWidth": 960, "imageCompressionQuality": 70,
        })
        dados = str(foto.get("imageData") or "")
        if "," not in dados:
            raise ErroChegada("o OBS nao devolveu a imagem")
        return base64.b64decode(dados.split(",", 1)[1]), "image/jpeg"

    # -- retrato ------------------------------------------------------------

    def retrato(self):
        """Tudo que a tela precisa, de uma vez."""
        with self._tranca:
            self._virar_o_dia()
            ordens = self._s["ordens"]()
            passos = []
            for passo in self._roteiro["passos"]:
                medida = self._medidas.get(passo["confere"]) if passo.get("confere") else None
                marca = self._feitos.get(passo["id"])
                if passo.get("confere"):
                    tipo = "confere"
                    medido = bool(medida and medida.get("ok") is True)
                    feito = medido or bool(marca)
                    como = "medido" if medido else (marca or {}).get("como")
                else:
                    tipo = "clique" if passo.get("acao") else "manual"
                    feito = bool(marca)
                    como = (marca or {}).get("como")
                acao = None
                if passo.get("acao"):
                    acao = {"rotulo": passo.get("rotulo_acao") or "Fazer",
                            "confirmar": bool(passo.get("confirmar")),
                            "ocupado": passo["id"] in self._agindo}
                    if passo["acao"] == "carregar_ordem":
                        acao["opcoes"] = [{"id": o["id"], "nome": o["nome"]}
                                          for o in ordens.get("disponiveis") or []]
                        acao["atual"] = (ordens.get("carregada") or {}).get("id")
                passos.append({
                    "id": passo["id"], "ilha": passo["ilha"],
                    "titulo": passo.get("titulo") or passo["id"],
                    "frase": passo.get("frase") or passo.get("titulo") or passo["id"],
                    "apoio": passo.get("apoio"),
                    "desenho": passo.get("desenho"),
                    "confere": passo.get("confere"),
                    "tipo": tipo,
                    "como": [str(x) for x in (passo.get("como") or [])],
                    "porque": passo.get("porque"),
                    "se_falhar": passo.get("se_falhar"),
                    "link": passo.get("link"),
                    "imagem": passo.get("imagem"),
                    "acao": acao,
                    "medida": medida,
                    "feito": feito, "como_feito": como,
                    "feito_em": (marca or {}).get("em"),
                })
            ilhas = []
            for ilha in self._roteiro["ilhas"]:
                dela = [p for p in passos if p["ilha"] == ilha["id"]]
                ilhas.append({
                    "id": ilha["id"], "nome": ilha.get("nome") or ilha["id"],
                    "onde": ilha.get("onde"), "papel": ilha.get("papel"),
                    "total": len(dela), "feitos": sum(1 for p in dela if p["feito"]),
                    "falhando": sum(1 for p in dela
                                    if p["medida"] and p["medida"].get("ok") is False
                                    and not p["feito"]),
                })
            return {
                "dia": self._dia, "agora": time.time(),
                "erro_do_roteiro": self._erro_do_roteiro,
                "ordem": ordens.get("carregada"),
                "ordens": [{"id": o["id"], "nome": o["nome"]}
                           for o in ordens.get("disponiveis") or []],
                "culto": self._culto,
                "endereco": self._roteiro.get("endereco"),
                "letras_modo": self._roteiro.get("letras_modo"),
                "ilhas": ilhas, "passos": passos,
            }
