"""Achar a X32 na rede da igreja sozinho (so leitura).

Manda `/xinfo` em broadcast para a porta OSC 10023 e espera as respostas. A
X32 responde `/xinfo ,ssss <ip> <nome> <modelo> <firmware>`. Nao escreve
nada: e a mesma pergunta que o X32-Edit faz para listar as mesas.
"""

import socket
import time

from ponte.som.x32 import osc

PORTA = 10023


def descobrir(destinos=("255.255.255.255",), porta=PORTA, espera_s=1.5, socket_factory=socket.socket):
    """Lista de {ip, nome, modelo, firmware}, sem repetir. Nunca levanta."""
    achadas = {}
    try:
        s = socket_factory(socket.AF_INET, socket.SOCK_DGRAM)
    except OSError:
        return []
    try:
        try:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        except OSError:
            pass
        s.settimeout(0.2)
        pedido = osc.codificar("/xinfo")
        for d in destinos:
            try:
                s.sendto(pedido, (d, int(porta)))
            except OSError:
                continue
        fim = time.monotonic() + espera_s
        while time.monotonic() < fim:
            try:
                dados, origem = s.recvfrom(2048)
            except socket.timeout:
                continue
            except OSError:
                break
            try:
                m = osc.decodificar(dados)
            except osc.ErroOSC:
                continue
            if m.endereco != "/xinfo" or len(m.args) < 4:
                continue
            ip = str(m.args[0] or origem[0])
            if ip in ("0.0.0.0", ""):
                ip = origem[0]
            achadas[ip] = {"ip": ip, "nome": str(m.args[1]), "modelo": str(m.args[2]), "firmware": str(m.args[3]),
                           "respondeu_de": origem[0]}
    finally:
        try:
            s.close()
        except OSError:
            pass
    return list(achadas.values())
