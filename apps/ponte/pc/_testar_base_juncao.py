"""Os pontos que so aparecem com as frentes do passo B juntas (Alicerce):
trancas da copia, importador x espelho, objetos criados antes de a Base ligar,
Base do instalador com os ajustes, recusas e o perfil pc. Sem equipamento:

    python _testar_base_juncao.py
"""

import json
import os
import sys
import tempfile
import threading
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
os.environ["PONTE_SIMULAR"] = "1"
os.environ.setdefault("PONTE_ESTADO", tempfile.mkdtemp())
os.environ.setdefault("PONTE_CONFIG", os.path.join(AQUI, "config.exemplo.yaml"))
for _v in ("PONTE_BASE", "PONTE_BASE_ARQUIVO", "PONTE_BASE_VALENDO"):
    os.environ.pop(_v, None)

from ponte import avisos as mod_avisos                       # noqa: E402
from ponte import simulados                                  # noqa: E402
from ponte.base import Base, ErroDaBase                      # noqa: E402
from ponte.base import copia as mod_copia                    # noqa: E402
from ponte.base import importar as mod_importar              # noqa: E402
from ponte.base.porta import Porta                           # noqa: E402

FALHAS = []


def conferir(nome, condicao, detalhe=""):
    print("  {}  {}{}".format("OK    " if condicao else "FALHA ", nome, "  " + str(detalhe)[:200] if detalhe else ""))
    if not condicao:
        FALHAS.append(nome)


def _json(caminho):
    try:
        with open(caminho, encoding="utf-8") as arq:
            return json.load(arq)
    except (OSError, ValueError):
        return None


def _por(caminho, dados):
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    with open(caminho, "w", encoding="utf-8") as arq:
        json.dump(dados, arq, ensure_ascii=False)


print("\n== a cópia e um módulo que está salvando não se travam")
p, s = tempfile.mkdtemp(), tempfile.mkdtemp()
principal, copia_local = Base(os.path.join(p, "base")), Base(os.path.join(s, "base"))
PRESET = {"id": "a", "nome": "A", "texto": "Texto A", "destino": sorted(mod_avisos.DESTINOS)[0]}
principal.gravar("avisos", {"presets": [PRESET]}, {"aparelho": "x"})
porta_p, porta_s = Porta(p), Porta(s)
porta_p.ligar(principal, True, valendo=("todos",))
copia = mod_copia.Copia(copia_local, lambda rev, id_, marca: (
    mod_copia.pacote_desde(principal, rev, de_id=id_, marca=marca), 200))
gravou_la, laco_aplicou = threading.Event(), threading.Event()


def pedir(metodo, caminho, corpo, timeout=None, cabecalhos=None):
    """O principal grava, e o laco da copia busca antes de a resposta chegar."""
    from ponte.base import formas
    novo = formas.aplicar(porta_p.ler(corpo["documento"]), formas.de_json(corpo["mudancas"]))
    rev = porta_p.gravar(corpo["documento"], novo, {"aparelho": "x"})
    gravou_la.set()
    laco_aplicou.wait(5)
    return {"ok": True, "rev": rev}, 200


porta_s.ligar(copia_local, False, valendo=("todos",), encaminhar=mod_copia.Encaminhador(pedir, copia, "t"))
copia.uma_vez()
avisos = mod_avisos.Avisos(os.path.join(s, "_avisos.json"), documento=porta_s.documento("avisos"))
_aplicar = copia_local.aplicar_de_fora


def _aplicar_e_contar(*a, **k):
    rev = _aplicar(*a, **k)
    laco_aplicou.set()
    return rev


copia_local.aplicar_de_fora = _aplicar_e_contar
feito = {}
salvar = threading.Thread(target=lambda: feito.update(r=avisos.salvar("B", "Texto B", PRESET["destino"])), daemon=True)
laco = threading.Thread(target=lambda: (gravou_la.wait(5), copia.uma_vez()), daemon=True)
salvar.start(); laco.start()
salvar.join(20); laco.join(20)
conferir("os dois terminam", not salvar.is_alive() and not laco.is_alive() and "r" in feito)
if not salvar.is_alive():
    conferir("o aviso novo ficou nos dois PCs", len(avisos.lista()) == 2
             and len(principal.ler("avisos")["presets"]) == 2 and len(copia_local.ler("avisos")["presets"]) == 2)

print("\n== importador não põe um espelho velho por cima da tela")
t = tempfile.mkdtemp()
base = Base(os.path.join(t, "base"))
porta = Porta(t)
porta.ligar(base, True, valendo=("cores_salvas",))
imp = mod_importar.Importador(base, t, porta=porta)
arquivo = os.path.join(t, "_cores_salvas.json")
porta.gravar("cores_salvas", ["v1"])
_ler_bytes = mod_importar._ler_bytes


def _ler_e_gravar_no_meio(caminho):
    conteudo = _ler_bytes(caminho)
    if caminho == arquivo and porta.ler("cores_salvas") != ["v2"]:
        porta.gravar("cores_salvas", ["v2"])       # a tela grava entre a leitura e a gravacao
    return conteudo


mod_importar._ler_bytes = _ler_e_gravar_no_meio
imp.acompanhar()
mod_importar._ler_bytes = _ler_bytes
conferir("vale o que a tela gravou", base.ler("cores_salvas") == ["v2"] and _json(arquivo) == ["v2"], base.ler("cores_salvas"))
conferir("corrida não vira falha do importador", not imp.retrato()["falhas"], imp.retrato()["falhas"])
imp.acompanhar()
_por(arquivo, ["a mão"])
imp.acompanhar()
conferir("edição à mão continua entrando", base.ler("cores_salvas") == ["a mão"], base.ler("cores_salvas"))

_escrever = porta._escrever_arquivo
porta._escrever_arquivo = lambda *a: (_ for _ in ()).throw(OSError("disco"))
porta.gravar("cores_salvas", ["v3"])
imp._assinaturas.clear()
imp.acompanhar()
conferir("espelho que não gravou não volta à Base", base.ler("cores_salvas") == ["v3"], base.ler("cores_salvas"))
porta._escrever_arquivo = _escrever
imp.acompanhar()
conferir("o espelho atrasado é refeito", _json(arquivo) == ["v3"] and base.ler("cores_salvas") == ["v3"], _json(arquivo))

print("\n== objetos criados antes de a Base ligar")
import app   # noqa: E402
app._config = app.carregar_config()
app._contexto = app.montar_contexto(app._config)
app._contexto["obs"] = app._contexto["obs_saude"] = simulados.ObsSimulado()
app._contexto["holyrics"] = app._contexto["holyrics_saude"] = simulados.HolyricsSimulado()
app._cues_por_id = app.indexar_cues(app._config)
app._ordens_por_id = app.indexar_ordens(app._config)
app._carregar_maquina()
app._ligar_registro()
CAMPO = "operador.versiculo.formato"
de_fabrica = app.mod_ajustes.ler_caminho(app._config, CAMPO)
novo = "texto" if de_fabrica != "texto" else "ids"
# Uma Base com valor diferente do que os objetos leram do arquivo. A Ponte e
# aberta como secundaria, para o importador nao entrar na conta.
antes = Base(os.path.join(app.DADOS, "base"))
antes.gravar("avisos", {"presets": [PRESET]}, {"aparelho": "x"})
antes.gravar("musicas_preparadas", [{"id": "m1", "titulo": "Da Base", "estado": "aguardando"}], {"aparelho": "x"})
antes.gravar("beam", {"ligado": True}, {"aparelho": "x"})
os.environ["PONTE_BASE_VALENDO"] = "todos"
app._carregar_maquina()
app._maquina["principal"] = "http://127.0.0.1:9"
conferir("antes de ligar, o que estava no arquivo", app._avisos.lista() == [] and app._preparadas.listar() == [])
app._ligar_base(lacos=False)
conferir("avisos relidos", [a["nome"] for a in app._avisos.lista()] == ["A"], app._avisos.lista())
conferir("preparadas relidas", [m["titulo"] for m in app._preparadas.listar()] == ["Da Base"])
conferir("beam relido", app._contexto["beam"].d["ligado"] is True)

print("\n== Base do instalador num PC novo, com ajustes, sem reiniciar")
import shutil   # noqa: E402
shutil.rmtree(os.path.join(app.DADOS, "base"))
os.environ.pop("PONTE_BASE_VALENDO", None)
app._carregar_maquina()
app._maquina["principal"] = None
app._ajustes._dados = {}
da_igreja = Base(tempfile.mkdtemp())
da_igreja.gravar("ajustes", {CAMPO: novo, "igreja.fora": 1}, {"aparelho": "x"})
_por(os.path.join(app.DADOS, "_do_instalador", "base.json"), da_igreja.desde(0, com_segredos=True))
app._ligar_base(lacos=False)
conferir("ajustes no modo arquivo", app._porta_base.modo("ajustes") == "arquivo")
conferir("_config já usa o ajuste da igreja", app.mod_ajustes.ler_caminho(app._config, CAMPO) == novo)
app._ajustes.salvar({"operador.versiculo.versao": "pt_x"})
guardado = _json(os.path.join(app.DADOS, "_ajustes.json")) or {}
conferir("salvar um ajuste não apaga os da igreja", guardado.get(CAMPO) == novo, guardado)

print("\n== cadastro de aparelhos desfeito vale sem reiniciar")
os.environ["PONTE_BASE_VALENDO"] = "todos"
app._carregar_maquina()
app._ligar_base(lacos=False)
H = {"X-Ponte-Operador": "1"}
local = app.app.test_client()


def _ativar(nome):
    cad = app._aparelhos.rascunho()
    cad["grupos"][0]["nome"] = nome
    app._aparelhos.salvar_rascunho(cad)
    r = local.post("/api/aparelhos/ativar", json={"confirmado": True}, headers=H)
    return r.status_code, cad["grupos"][0]["id"]


codigo1, gid = _ativar("Grupo Um")
codigo2, _gid = _ativar("Grupo Dois")
no_config = lambda: ((app._config.get("grupos_de_luz") or {}).get(gid) or {}).get("nome")
conferir("Ativar pela Base", codigo1 == codigo2 == 200 and no_config() == "Grupo Dois", (codigo1, codigo2, no_config()))
r = local.post("/api/base/desfazer", json={"rev": app._base.revisoes()[-1]["rev"]})
conferir("desfazer volta os grupos no ar", r.status_code == 200 and no_config() == "Grupo Um", (r.status_code, no_config()))

print("\n== recusa da Base")
_gravar = app._base.gravar
hora_antes = app._plano._dados.get("hora") if app._plano is not None else None
app._plano = app._plano or app.mod_plano.PlanoDoDia(os.path.join(app.DADOS, "_plano_do_dia.json"),
                                                    app.mod_plano.vagas_do_config(app._config))
app._base.gravar = lambda *a, **k: (_ for _ in ()).throw(ErroDaBase("a Base recusou"))
corpo, codigo = app._acao_do_plano("plano_hora", {"hora": "19:47"})
conferir("hora recusada: erro, e o Plano do dia não muda",
         codigo == 500 and "recusou" in corpo["erro"] and app._plano._dados.get("hora") != "19:47", (codigo, corpo))
faltou = app._tentar_guardar_preparada({"titulo": "X", "partes": [], "ordem": []}, "texto", None, None)
conferir("preparada recusada vira aviso, não exceção", "recusou" in faltou, faltou)
app._base.gravar = _gravar
corpo, codigo = app._acao_do_plano("plano_hora", {"hora": "19:47"})
conferir("hora aceita grava nos dois", codigo == 200 and app._plano._dados.get("hora") == "19:47"
         and app._base.ler("hora_do_culto")["hora"] == "19:47")

print("\n== perfil pc")
rede = app.app.test_client()
fora = {"REMOTE_ADDR": "10.0.0.9"}
r = rede.post("/api/parear", json={"codigo": app._acesso.gerar_codigo("pc"), "nome": "PC: Transmissão",
                                   "papel": "transmissao"}, environ_base=fora)
aparelho = next(a for a in app._acesso.retrato()["aparelhos"] if a["nome"] == "PC: Transmissão")
conferir("posto guardado no pareamento", r.status_code == 200 and aparelho["posto"] == "Transmissão", aparelho)
r = rede.post("/api/operador/acao", json={"tipo": "plano_hora", "hora": "18:00"}, headers=H, environ_base=fora)
erro = (r.get_json(silent=True) or {}).get("erro", "")
conferir("comando recusado diz o motivo certo", r.status_code == 403 and "outro PC" in erro and "supervisor" not in erro,
         (r.status_code, erro))

print("\n{} falha(s)".format(len(FALHAS)))
sys.stdout.flush()
os._exit(1 if FALHAS else 0)      # uma linha travada nao segura o teste
