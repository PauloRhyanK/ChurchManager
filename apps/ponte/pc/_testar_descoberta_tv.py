"""Testes da descoberta da TV na rede. Rodam sem TV e sem Windows:

    python _testar_descoberta_tv.py
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import chegada

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


MAC = "64-CC-22-04-06-EC"
HEX = "64cc220406ec"

# varredura em paralelo acha so quem tem a porta aberta
abertos = {"10.0.0.7", "10.0.0.9"}
achou = chegada._varrer(chegada._mesma_faixa("10.0.0.50"), 3000, testar=lambda ip, p, t: ip in abertos)
conferir("varredura cobre a /24 e acha os dois", sorted(achou) == sorted(abertos), achou)
conferir("faixa tem 254 enderecos", len(chegada._mesma_faixa("10.0.0.50")) == 254)

# conferencia de MAC
tab = [("192.168.1.53", "aa1c5d000000"), ("192.168.1.186", HEX)]
conferir("MAC de outro aparelho reprova o IP velho", not chegada._mac_confere("192.168.1.53", MAC, tab))
conferir("MAC certo aprova", chegada._mac_confere("192.168.1.186", MAC, tab))
conferir("sem entrada no ARP nao nega", chegada._mac_confere("192.168.1.99", MAC, tab))
conferir("sem MAC configurado nao nega", chegada._mac_confere("192.168.1.53", None, tab))
conferir("ARP acha o IP pelo MAC", chegada._ip_pelo_mac_na(MAC, tab) == "192.168.1.186")


def nova(tv_em, tabela, local="192.168.1.20", yaml_ip="192.168.1.53"):
    """Uma Chegada com a rede de mentira: so `tv_em` abre a 3000."""
    pasta = tempfile.mkdtemp()
    c = chegada.Chegada(pasta, {})
    c._roteiro["rede"] = {"tv": {"ip": yaml_ip, "mac": MAC}}
    chegada._porta_aberta = lambda ip, porta, timeout=1.0: ip == tv_em["ip"]
    chegada._tabela_arp = lambda: tabela
    chegada._ip_local = lambda: local
    chegada._tvs_webos = lambda espera=2.0: list(tv_em.get("webos", []))
    return c, pasta


# 1) IP do yaml velho, ARP sabe: acha pelo ARP sem varrer
tv = {"ip": "192.168.1.186"}
c, _ = nova(tv, [("192.168.1.186", HEX)])
conferir("acha pelo ARP com yaml velho", c._ip_da_tv() == "192.168.1.186")
conferir("nao precisou varrer", c._tv_varrida_em == 0.0)

# 2) ARP vazio: varre a /24 e acha, confirmando pelo MAC
tabela = []
tv = {"ip": "192.168.1.186"}
c, pasta = nova(tv, tabela)
chegada._varrer_orig = chegada._varrer


def varrer_e_preencher(ips, porta, timeout=0.4, testar=None, trabalhadores=64):
    r = chegada._varrer_orig(ips, porta, timeout, testar, trabalhadores)
    if tv["ip"] in r and not tabela:
        tabela.append((tv["ip"], HEX))   # a varredura enche o ARP
    return r


chegada._varrer = varrer_e_preencher
conferir("ARP vazio: varre e acha", c._ip_da_tv() == "192.168.1.186", c._tv_ip)
conferir("ultimo IP bom foi gravado", os.path.exists(os.path.join(pasta, "_tv_ip.json")))
c2 = chegada.Chegada(pasta, {})
conferir("ponte reiniciada lembra o IP", c2._tv_ip == "192.168.1.186")

# 3) outro aparelho no IP do yaml com a 3000 aberta e MAC errado: nao serve
tv = {"ip": "192.168.1.53"}
c, _ = nova(tv, [("192.168.1.53", "aa1c5d000000")])
conferir("MAC errado no IP do yaml e rejeitado", c._ip_da_tv() is None)

# 4) TV desligada: devolve None e nao varre de novo antes do intervalo
tv = {"ip": None}
c, _ = nova(tv, [])
conferir("TV desligada: None", c._ip_da_tv() is None)
primeira = c._tv_varrida_em
c._ip_da_tv()
conferir("nao varre de novo dentro do intervalo", c._tv_varrida_em == primeira and primeira > 0)


# 3b) 20/12/2026: a TV no Wi-Fi (MAC diferente do cabo) se anuncia como webOS: serve
tv = {"ip": "192.168.1.90", "webos": ["192.168.1.90"]}
c, pasta = nova(tv, [("192.168.1.90", "a8235a112233")])
conferir("TV no Wi-Fi (outro MAC) achada pelo anúncio webOS", c._ip_da_tv() == "192.168.1.90", c._tv_busca)
conferir("o MAC do Wi-Fi fica guardado", c._tv_mac_visto == "a8235a112233")
c._tv_varrida_em = 0.0
tv["webos"] = []   # na volta seguinte o palpite (ultimo IP bom) ja basta, mesmo com outro MAC
conferir("na volta seguinte o último IP com o MAC visto vale", c._ip_da_tv() == "192.168.1.90" and c._tv_varrida_em == 0.0)
c2 = chegada.Chegada(pasta, {})
conferir("ponte reiniciada lembra o MAC visto", c2._tv_mac_visto == "a8235a112233")

# 3c) duas TVs LG, nenhuma com o MAC conhecido: nao escolhe no chute
tv = {"ip": "192.168.1.91", "webos": ["192.168.1.90", "192.168.1.91"]}
chegada._porta_aberta = lambda ip, porta, timeout=1.0: ip in ("192.168.1.90", "192.168.1.91")
c, _ = nova(tv, [("192.168.1.90", "a8235a000001"), ("192.168.1.91", "a8235a000002")])
chegada._porta_aberta = lambda ip, porta, timeout=1.0: ip in ("192.168.1.90", "192.168.1.91")
conferir("duas TVs LG sem MAC conhecido: não chuta", c._ip_da_tv() is None)
conferir("e o painel diz o que achou", "outro MAC" in c._tv_busca and "192.168.1.90" in c._tv_busca, c._tv_busca)
c._tv_varrida_em = 0.0
chegada._tabela_arp = lambda: [("192.168.1.90", "a8235a000001"), ("192.168.1.91", HEX)]
conferir("com o MAC do yaml numa delas: escolhe essa", c._ip_da_tv() == "192.168.1.91")

# 3d) nada na rede: a mensagem diz onde procurou
c, _ = nova({"ip": None}, [])
c._ip_da_tv()
conferir("nada achado: diz onde procurou", "192.168.1.x" in c._tv_busca and "nenhum aparelho" in c._tv_busca, c._tv_busca)
conferir("e isso aparece no item da TV", "nenhum aparelho" in c._mede_tv()[1], c._mede_tv()[1])

# 5) projetando (Sunshine confirma) sem IP achado: os itens da chegada ficam verdes
class VigiaFalso:
    def __init__(self, estado, ip):
        self.estado, self.ip = estado, ip
    def tv(self):
        return self.ip is not None, self.ip
    def retrato(self):
        return {"estado": self.estado, "texto": self.estado, "motivo": "", "desde": 1}


c, _ = nova({"ip": None}, [])
c.ligar_vigia(VigiaFalso("no_ar", None))
conferir("projetando sem IP: 'mostrando o retorno' verde", c._mede_tv_mostrando_retorno()[0] is True)
conferir("projetando sem IP: 'TV ligada' verde", c._mede_tv()[0] is True)
c.ligar_vigia(VigiaFalso("abrindo", None))
conferir("sem IP e sem sessao: segue vermelho", c._mede_tv_mostrando_retorno()[0] is False and c._mede_tv()[0] is False)

print("\n{} falha(s)".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
