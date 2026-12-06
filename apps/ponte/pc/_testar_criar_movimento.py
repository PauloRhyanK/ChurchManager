"""Criar movimento com pecas (06/12/2026): python _testar_criar_movimento.py"""
import os
import sys
import tempfile

os.environ["PONTE_SIMULAR"] = "1"
os.environ["PONTE_ESTADO"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ponte import movimento, seguidor  # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe) if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


GRUPOS = {"cortina": {"bases": [49, 65], "brilho": 0}, "teto": {"bases": [113, 129], "pan": 0, "tilt": 1}}
m = movimento.Movimento(GRUPOS, {"respiro": {"nome": "Respiro", "efeitos": []}})

print("\n1. Pecas")
c = movimento.validar_criado({"nome": "Giro com onda", "pecas": [
    {"peca": "girar", "grupo": "teto", "velocidade": "lento", "forca": "forte"},
    {"peca": "onda", "grupo": "cortina", "velocidade": "rapido", "forca": "suave"}]}, m._grupos)
giro, onda = c["efeitos"]
conferir("girar vira circulo na faixa segura", giro["tipo"] == "circulo" and giro["pan_min"] == 64 and giro["tilt_max"] == 192 and giro["raio"] == 72, giro)
conferir("onda: periodo rapido e brilho suave", onda["periodo"] == 3.0 and onda["minimo"] == 0.6, onda)
for ruim, nome in (({"peca": "girar", "grupo": "cortina"}, "girar a cortina (nao se move) e recusado"),
                   ({"peca": "estrobo", "grupo": "teto"}, "estrobo nao e peca"),
                   ({"peca": "onda", "grupo": "fantasma"}, "grupo que nao existe")):
    try:
        movimento.validar_criado({"nome": "x", "pecas": [ruim]}, m._grupos)
        conferir(nome, False)
    except movimento.ErroMovimento:
        conferir(nome, True)

print("\n2. No motor")
m.definir_criados({"c_giro_onda": {"nome": "Giro com onda", "pecas": c["pecas"]}})
cat = {x["id"]: x for x in m.catalogo()}
conferir("aparece no catalogo como criado", cat.get("c_giro_onda", {}).get("criado") is True)
conferir("soma com os do config", m.escolher("respiro+c_giro_onda") == "respiro+c_giro_onda")
q = bytearray(512); q[48] = 255; q[112] = 128; q[113] = 128
saida = m.aplicar(bytearray(q), 1.3)
conferir("mexe as cabecas e a cortina", (saida[112], saida[113]) != (128, 128) and saida[48] != 255, (saida[48], saida[112], saida[113]))
conferir("vai no fio so o criado em uso", list(m.criados_em_uso("respiro+c_giro_onda")) == ["c_giro_onda"])
m.definir_criados({})
conferir("substituir tira os criados antigos", "c_giro_onda" not in {x["id"] for x in m.catalogo()})

print("\n3. PC do som monta do lado dele")


class Cli:
    def __init__(self): self.n = 0
    def aplicar(self, q): self.n += 1


som = movimento.Movimento(GRUPOS, {})
s = seguidor.Seguidor("http://x", Cli(), movimento=som)
s._aplicar({"versao": 1, "canais": {"49": 255}, "modo": "c_giro_onda",
            "criados": {"c_giro_onda": {"nome": "Giro com onda", "pecas": c["pecas"]}}})
conferir("recebeu as pecas e esta rodando", som.atual() == "c_giro_onda", som.atual())

print("\n4. Pelo painel")
import app as ponte  # noqa: E402
ponte._contexto["movimento"] = movimento.Movimento(GRUPOS, {})
corpo, codigo = ponte._acao_do_painel({"tipo": "movimento_previa", "pecas": c["pecas"]}, "local")
conferir("previa liga na luz", codigo == 200 and ponte._contexto["movimento"].atual() == "c__previa", corpo)
corpo, codigo = ponte._acao_do_painel({"tipo": "movimento_salvar", "nome": "Giro com onda", "pecas": c["pecas"]}, "local")
gravados = ponte._movimentos_criados_gravados()
conferir("salvar grava e escolhe", codigo == 200 and list(gravados) == ["c_giro_com_onda"] and ponte._contexto["movimento"].atual() == "c_giro_com_onda", (corpo, gravados))
corpo, codigo = ponte._acao_do_painel({"tipo": "movimento_salvar", "nome": "Giro com onda", "pecas": c["pecas"]}, "local")
conferir("mesmo nome de novo vira outro id", sorted(ponte._movimentos_criados_gravados()) == ["c_giro_com_onda", "c_giro_com_onda_2"])
corpo, codigo = ponte._acao_do_painel({"tipo": "movimento_apagar", "id": "c_giro_com_onda_2"}, "local")
conferir("apagar", codigo == 200 and list(ponte._movimentos_criados_gravados()) == ["c_giro_com_onda"])

print("\n" + "-" * 58)
print("FALHAS: {}".format(len(FALHAS)))
sys.exit(1 if FALHAS else 0)
