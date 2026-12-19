"""O cadastro de aparelhos (ponte/aparelhos_*): catalogo, mapa, ativacao. Offline."""

import os
import re
import sys

os.environ["PONTE_SIMULAR"] = "1"
RAIZ = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, RAIZ)

falhas = 0


def confere(nome, ok, detalhe=""):
    global falhas
    print(("  ok    " if ok else "  FALHA ") + nome + ("" if ok else "  -> " + str(detalhe)[:300]))
    falhas += 0 if ok else 1


print("[1] catalogo")
from ponte.aparelhos_catalogo import FUNCOES_CAMERA, FUNCOES_LUZ, MODELOS, SEMPRE_ZERO_POR_NATUREZA  # noqa: E402

st = MODELOS["st-710"]["modos"]
confere("st-710 14CH tem 14 canais", len(st["14CH"]) == 14, len(st["14CH"]))
ob = st["14CH"][5]
confere("st-710 14CH +5 e o obturador aberto em 255, estrobo 135-239 proibido",
        ob["funcao"] == "obturador" and ob["aberto"] == 255 and ob["proibido"] == [[135, 239]], ob)
confere("st-710 9CH tem 9 canais e obturador proibido 140-250",
        len(st["9CH"]) == 9 and st["9CH"][2]["proibido"] == [[140, 250]], st["9CH"][2])
confere("sog-1465 9CH: +5 a +8 sem uso",
        [c["funcao"] for c in MODELOS["sog-1465"]["modos"]["9CH"]][5:] == ["sem_uso"] * 4)
confere("sog-1465 e conferido", MODELOS["sog-1465"]["confianca"] == "conferido")
h = MODELOS["sog-h200rgb"]["modos"]["16CH"]
confere("sog-h200rgb 16CH: 4 cores e 12 a_medir sem rotulo",
        len(h) == 16 and [c["funcao"] for c in h][4:] == ["a_medir"] * 12 and not any("rotulo" in c for c in h[4:]))
confere("sog-h200rgb a_medir", MODELOS["sog-h200rgb"]["confianca"] == "a_medir")
hb = MODELOS["hb-230-7r"]
confere("hb-230-7r 20CH e motor beam", len(hb["modos"]["20CH"]) == 20 and hb["motor"] == "beam")
confere("hb-230-7r 16CH sao os 16 primeiros do 20CH", hb["modos"]["16CH"] == hb["modos"]["20CH"][:16])
confere("pls-propar 9CH", len(MODELOS["pls-propar"]["modos"]["9CH"]) == 9)
confere("modelos protegidos, ids esperados",
        set(MODELOS) == {"sog-h200rgb", "sog-1465", "st-710", "hb-230-7r", "pls-propar", "ptz-4k-conference",
                         "camera-generica"} and all(m["protegido"] is True for m in MODELOS.values()))
fora = [(i, c["funcao"]) for i, m in MODELOS.items() if m["categoria"] == "luz"
        for modo in m["modos"].values() for c in modo if c["funcao"] not in FUNCOES_LUZ]
confere("toda funcao de luz esta em FUNCOES_LUZ", not fora, fora)
faixas = [f for m in MODELOS.values() for modo in (m.get("modos") or {}).values()
          for c in modo for f in c.get("proibido", [])]
confere("toda faixa proibida esta em 0..255", faixas and all(0 <= a <= b <= 255 for a, b in faixas), faixas)
confere("sempre-zero por natureza",
        SEMPRE_ZERO_POR_NATUREZA == {"reset", "lampada", "macro", "programa", "vel_programa", "modo", "sem_uso",
                                     "gravar_preset"})
confere("funcoes de camera", {"zoom", "chamar_preset", "gravar_preset"} <= set(FUNCOES_CAMERA))
ptz = MODELOS["ptz-4k-conference"]
confere("ptz: 128 presets, sem modos, onvif",
        ptz["recursos"]["presets"] == 128 and "modos" not in ptz and ptz["protocolo"] == "onvif"
        and ptz["ligacao"] == ["sdi", "rede"], ptz)
from ponte import mapa_luz  # noqa: E402
for g, modelo, modo in (("cortina", "pls-propar", "9CH"), ("teto", "st-710", "14CH"), ("barra", "sog-1465", "9CH"),
                        ("frente", "sog-h200rgb", "16CH")):
    r = tuple(c["rotulo"] for c in MODELOS[modelo]["modos"][modo] if "rotulo" in c)
    confere("rotulos de " + modelo + " = mapa_luz.ROTULOS[" + g + "]", r == mapa_luz.ROTULOS[g], r)
confere("camera-generica sem modos", "modos" not in MODELOS["camera-generica"])


print("[2] ouro")
import copy  # noqa: E402

from ponte import beam  # noqa: E402
from ponte.aparelhos import (FORMATO, avisos, derivar, largura, mudancas, ocupacao, primeiro_livre,  # noqa: E402
                             semente, validar)

d = derivar(semente())
confere("FORMATO = 1", FORMATO == 1 and semente()["formato"] == 1)
confere("mesmos grupos que mapa_luz.GRUPOS", set(d["grupos"]) == set(mapa_luz.GRUPOS), sorted(d["grupos"]))
for g, dados in mapa_luz.GRUPOS.items():
    gerado = d["grupos"].get(g, {})
    for chave in sorted(set(dados) | set(gerado)):
        confere("grupo " + g + " chave " + chave, gerado.get(chave) == dados.get(chave),
                (gerado.get(chave), dados.get(chave)))
confere("grupos == mapa_luz.GRUPOS", d["grupos"] == mapa_luz.GRUPOS)
confere("tamanho == mapa_luz.TAMANHO", d["tamanho"] == mapa_luz.TAMANHO, d["tamanho"])
travas = {b + o for g, os_ in mapa_luz.TRAVAS.items() for b in mapa_luz.GRUPOS[g]["bases"] for o in os_}
confere("sempre_zero == mapa_luz.TRAVAS", set(d["sempre_zero"]) == travas,
        sorted(set(d["sempre_zero"]) ^ travas))
confere("sem repetir em sempre_zero", len(d["sempre_zero"]) == len(set(d["sempre_zero"])))
confere("estrobos da cortina", set(d["estrobos"]) == {242, 252, 262, 272}, d["estrobos"])
confere("proibidos: obturadores do teto 135-239",
        d["proibidos"] == {c: [[135, 239]] for c in (118, 134, 150, 166, 182, 198)}, d["proibidos"])
esperados = mapa_luz.rotulos()
confere("rotulos == mapa_luz.rotulos()", d["rotulos"] == esperados,
        sorted((c, d["rotulos"].get(c), esperados.get(c)) for c in set(d["rotulos"]) | set(esperados)
               if d["rotulos"].get(c) != esperados.get(c))[:5])
confere("beam em 209 com 20 canais", d["beam"] == {"base": beam.BASE, "canais": beam.CANAIS} == {"base": 209, "canais": 20},
        d["beam"])
confere("validar(semente()) == []", validar(semente()) == [], validar(semente()))
v = {x["equipamento"]: x for x in d["vinculos"]}
confere("vinculo teto-3 = dmx-145 da T3",
        v.get("teto-3") == {"id": "dmx-145", "adaptador": "dmx", "universo": 1, "endereco": 145, "nome": "T3",
                            "equipamento": "teto-3"}, v.get("teto-3"))
confere("vinculos: 19 luzes com equipamento (o HB1 nao tem)", len(d["vinculos"]) == 19, len(d["vinculos"]))
confere("hash e sha1 e estavel", len(d["hash"]) == 40 and derivar(semente())["hash"] == d["hash"], d["hash"])
cam = semente()["cameras"][0]
confere("camera cam-1 na semente",
        cam["id"] == "cam-1" and cam["modelo"] == "ptz-4k-conference" and cam["rede"] == {"ip": "192.168.1.189",
                                                                                          "porta": 8000}
        and cam["fonte_obs"] == "Blackmagic - Camera" and cam["equipamento"] == "camera-1", cam)
confere("semente nao muda o catalogo", copy.deepcopy(MODELOS) == MODELOS and derivar(semente()) == d)
confere("avisos da semente citam o modelo a medir", any("sog-h200rgb" in a or "SOG-H200RGB" in a for a in avisos(semente())),
        avisos(semente()))


def luz_de(cad, lid):
    return next(x for x in cad["luzes"] if x["id"] == lid)


def com(lid, **mudar):
    cad = copy.deepcopy(semente())
    luz_de(cad, lid).update(mudar)
    return cad


def problemas_com(cad, *partes):
    return [p for p in validar(cad) if all(t in p for t in partes)]


print("[3] validacao")
cad = com("T3", endereco=140)
confere("T3 em 140: conflito com T2", problemas_com(cad, "T2", "T3"), validar(cad))
cad = com("T3", endereco=500)
confere("T3 em 500: passa do 512", problemas_com(cad, "passa do 512"), validar(cad))
cad = com("C1", endereco=215)
confere("C1 em 215: conflito com o HB1", problemas_com(cad, "C1", "HB1"), validar(cad))
cad = com("T3", modelo="st-710", modo="9CH")
confere("T3 no 9CH: grupo teto misturado", problemas_com(cad, "grupo teto"), validar(cad))
cad = copy.deepcopy(semente())
cad["luzes"].append({"id": "HB2", "modelo": "hb-230-7r", "modo": "20CH", "endereco": 300, "grupo": "beam"})
confere("dois Beams: problema", problemas_com(cad, "HB2") or problemas_com(cad, "Beam"), validar(cad))
cad = com("T3", modo="30CH")
confere("modo 30CH: problema", problemas_com(cad, "30CH"), validar(cad))
cad = copy.deepcopy(semente())
cad["modelos"]["meu-mov"] = {"id": "meu-mov", "nome": "Meu móvel", "categoria": "luz", "confianca": "manual",
                             "fonte": "teste", "protegido": False,
                             "modos": {"2CH": [{"funcao": "forca"}, {"funcao": "reset", "sempre_zero": False}]}}
cad["luzes"].append({"id": "M1", "modelo": "meu-mov", "modo": "2CH", "endereco": 300})
confere("modelo do usuario valido", validar(cad) == [], validar(cad))
confere("reset com sempre_zero false continua travado", 301 in derivar(cad)["sempre_zero"], derivar(cad)["sempre_zero"])
confere("rotulo do reset sem rotulo: reset (travado)", derivar(cad)["rotulos"].get(301) == "M1 reset (travado)",
        derivar(cad)["rotulos"].get(301))
del cad["modelos"]["meu-mov"]
confere("luz com modelo do usuario ausente: problema", problemas_com(cad, "M1", "meu-mov"), validar(cad))
cad = copy.deepcopy(semente())
cad["modelos"]["st-710"] = dict(copy.deepcopy(MODELOS["st-710"]), protegido=False)
confere("modelo do usuario com id de um protegido: problema", problemas_com(cad, "st-710"), validar(cad))
cad = copy.deepcopy(semente())
cad["modelos"]["ruim"] = {"id": "ruim", "nome": "Ruim", "categoria": "luz", "confianca": "manual", "fonte": "teste",
                          "protegido": False, "modos": {"1CH": [{"funcao": "voar", "proibido": [[0, 300]]}]}}
confere("funcao desconhecida e faixa fora de 0-255", problemas_com(cad, "voar") and problemas_com(cad, "300"),
        validar(cad))
cad = copy.deepcopy(semente())
cad["luzes"] = [x for x in cad["luzes"] if x["id"] != "HB1"]
cad["modelos"]["meu-beam"] = {"id": "meu-beam", "nome": "Meu Beam", "categoria": "luz", "confianca": "manual",
                              "fonte": "teste", "protegido": False, "motor": "beam",
                              "modos": {"2CH": [{"funcao": "forca"}, {"funcao": "reset"}]}}
cad["luzes"].append({"id": "MB1", "modelo": "meu-beam", "modo": "2CH", "endereco": 300})
confere("modelo do usuario com motor: problema", problemas_com(cad, "meu-beam", "motor"), validar(cad))
cad = copy.deepcopy(semente())
cad["grupos"].append({"id": "teto", "nome": "De novo"})
confere("grupo repetido: problema", problemas_com(cad, "teto"), validar(cad))
cad = com("T3", grupo="nao-existe")
confere("luz num grupo que nao existe: problema", problemas_com(cad, "T3", "nao-existe"), validar(cad))
cad = com("T3", id="T2")
confere("id de luz repetido: problema", problemas_com(cad, "T2"), validar(cad))
confere("formato desconhecido: problema", validar({"formato": 99}) != [], validar({"formato": 99}))
confere("lixo nao derruba validar", validar({"formato": 1, "luzes": [None, 3, {"id": 5}], "grupos": "x"}) != [])
minha = copy.deepcopy(MODELOS["pls-propar"])
minha.update(id="minha-par", nome="Minha PAR", protegido=False)
minha["modos"]["9CH"].append({"funcao": "sem_uso"})
cad = copy.deepcopy(semente())
cad["modelos"]["minha-par"] = minha
luz_de(cad, "C1")["modelo"] = "minha-par"
confere("minha-par com 10 canais: largura 10", largura(cad, luz_de(cad, "C1")) == 10, largura(cad, luz_de(cad, "C1")))
confere("minha-par: catalogo intacto", len(MODELOS["pls-propar"]["modos"]["9CH"]) == 9)
confere("C1 em 241 com 10 canais nao bate na C2", not problemas_com(cad, "C1", "C2"), validar(cad))
luz_de(cad, "C1")["endereco"] = 242
confere("C1 em 242 com 10 canais bate na C2 em 251", problemas_com(cad, "C1", "C2"), validar(cad))
confere("ocupacao do 251 tem C1 e C2", sorted(ocupacao(cad).get(251, [])) == ["C1", "C2"], ocupacao(cad).get(251))

print("[4] movida")
movida = com("T3", endereco=281)
confere("movida e valida", validar(movida) == [], validar(movida))
dm = derivar(movida)
confere("150 (obturador antigo da T3) saiu dos proibidos", 150 not in dm["proibidos"])
confere("286 (obturador novo da T3) e proibido 135-239", dm["proibidos"].get(286) == [[135, 239]], dm["proibidos"])
confere("294 (reset da T3, +13) sempre 0", 294 in dm["sempre_zero"] and 158 not in dm["sempre_zero"])
confere("T3 no grupo teto em 281", dm["grupos"]["teto"]["bases"] == [113, 129, 281, 161, 177, 193],
        dm["grupos"]["teto"]["bases"])
confere("rotulo do 281 e T3 pan", dm["rotulos"].get(281) == "T3 pan" and 145 not in dm["rotulos"])
confere("hash muda com a luz movida", dm["hash"] != d["hash"])
confere("primeiro_livre(semente(), 14) == 280", primeiro_livre(semente(), 14) == 280, primeiro_livre(semente(), 14))
confere("primeiro_livre de 4 canais cabe no 108 (a F6 vai ate o 107)", primeiro_livre(semente(), 4) == 108,
        primeiro_livre(semente(), 4))
confere("primeiro_livre ignorando a T3 cabe no 143 (a T2 vai ate o 142)",
        primeiro_livre(semente(), 14, ignorar="T3") == 143,
        primeiro_livre(semente(), 14, ignorar="T3"))
confere("primeiro_livre sem lugar: None", primeiro_livre(semente(), 300) is None)
linhas = mudancas(semente(), movida)
confere("mudancas: T3: endereço 145 → 281", "T3: endereço 145 → 281" in linhas, linhas)
confere("mudancas: refaça a calibração de T3", any("refaça a calibração de T3" in x for x in linhas), linhas)
confere("mudancas: movimento no ar vai parar", any("movimento no ar vai parar" in x for x in linhas), linhas)
confere("mudancas: sem cadastro ativo compara com a semente", mudancas(None, semente()) == [], mudancas(None, semente()))
renomeado = copy.deepcopy(semente())
next(g for g in renomeado["grupos"] if g["id"] == "teto")["nome"] = "Cabeças"
linhas = mudancas(semente(), renomeado)
confere("so o nome do grupo: nao para o movimento",
        linhas and not any("movimento no ar vai parar" in x for x in linhas), linhas)

print("[5] repositorio")
import json  # noqa: E402
import shutil  # noqa: E402
import tempfile  # noqa: E402

from ponte.aparelhos import ErroCadastro, Repositorio  # noqa: E402

pasta = tempfile.mkdtemp(prefix="aparelhos-")
try:
    rep = Repositorio(pasta)
    confere("sem arquivo: ativo() e None", rep.ativo() is None)
    confere("sem arquivo: rascunho() == semente()", rep.rascunho() == semente())
    confere("sem arquivo: tem_rascunho False", rep.tem_rascunho() is False)
    suja = copy.deepcopy(movida)
    suja["lixo"] = 1
    suja["token"] = "x"
    confere("salvar_rascunho valido: sem problemas", rep.salvar_rascunho(suja) == [])
    confere("rascunho salvo existe", rep.tem_rascunho() and "lixo" not in rep.rascunho()
            and "token" not in rep.rascunho(), rep.rascunho().keys())
    confere("rascunho() devolve o salvo", luz_de(rep.rascunho(), "T3")["endereco"] == 281)
    novo, linhas = rep.ativar()
    confere("ativar: versao 1 e atualizado_em", novo["versao"] == 1 and novo["atualizado_em"], novo.get("versao"))
    confere("ativo()['versao'] == 1", rep.ativo()["versao"] == 1)
    confere("ativar: mudancas contem a T3", "T3: endereço 145 → 281" in linhas or any("T3" in x for x in linhas), linhas)
    confere("ativar remove o rascunho", not rep.tem_rascunho())
    confere("sem rascunho: rascunho() == ativo", rep.rascunho() == rep.ativo())
    confere("primeiro ativo: sem versoes", rep.versoes() == [], rep.versoes())
    try:
        rep.ativar()
        confere("ativar sem rascunho levanta", False)
    except ErroCadastro:
        confere("ativar sem rascunho levanta", True)
    ruim = com("T3", endereco=1)
    ruim_p = rep.salvar_rascunho(ruim)
    confere("rascunho com conflito e salvo e devolve problemas", ruim_p and rep.tem_rascunho(), ruim_p)
    try:
        rep.ativar()
        confere("ativar com conflito levanta ErroCadastro", False)
    except ErroCadastro as erro:
        confere("ativar com conflito levanta ErroCadastro", str(erro) != "", str(erro))
    confere("ativo continua na versao 1", rep.ativo()["versao"] == 1)
    rep.descartar_rascunho()
    confere("descartar_rascunho", not rep.tem_rascunho())
    rep.salvar_rascunho(semente())
    novo2, linhas2 = rep.ativar()
    confere("segunda ativacao: versao 2", novo2["versao"] == 2, novo2["versao"])
    confere("segunda ativacao: mudancas voltam a T3", any("T3: endereço 281 → 145" in x for x in linhas2), linhas2)
    vs = rep.versoes()
    confere("versoes guarda a anterior com nome valido",
            len(vs) == 1 and re.fullmatch(r"\d{8}-\d{6}-v1", vs[0]), vs)
    confere("versao_para_rascunho devolve problemas vazios", rep.versao_para_rascunho(vs[0]) == [])
    confere("versao_para_rascunho: rascunho e a T3 movida", luz_de(rep.rascunho(), "T3")["endereco"] == 281)
    rep.descartar_rascunho()
    for ruim_nome in ("../x", "20261219-120000-v1/../../atual", "x", "", "20261219-120000-v1.json"):
        try:
            rep.versao_para_rascunho(ruim_nome)
            confere("versao_para_rascunho rejeita " + repr(ruim_nome), False)
        except ErroCadastro:
            confere("versao_para_rascunho rejeita " + repr(ruim_nome), True)
    try:
        rep.versao_para_rascunho("20200101-000000-v9")
        confere("versao_para_rascunho inexistente levanta", False)
    except ErroCadastro:
        confere("versao_para_rascunho inexistente levanta", True)
    # poda: so as 40 ultimas
    os.makedirs(os.path.join(pasta, "versoes"), exist_ok=True)
    for i in range(50):
        with open(os.path.join(pasta, "versoes", "2020010{}-000000-v{}.json".format(i % 9 + 1, i)), "w") as f:
            f.write("{}")
    rep.salvar_rascunho(movida)
    rep.ativar()
    confere("poda: no maximo 40 versoes", len(rep.versoes()) <= 40, len(rep.versoes()))
    # arquivos corrompidos (Review Focus 1)
    caminho = os.path.join(pasta, "atual.json")
    with open(caminho, "w") as f:
        f.write("{torto")
    confere("atual.json torto: ativo() None, sem excecao", rep.ativo() is None)
    with open(caminho, "w") as f:
        json.dump({"formato": 99}, f)
    confere("formato desconhecido: ativo() None", rep.ativo() is None)
    with open(caminho, "w") as f:
        json.dump([1, 2], f)
    confere("JSON que nao e objeto: ativo() None", rep.ativo() is None)
    editado = copy.deepcopy(semente())
    luz_de(editado, "T3")["endereco"] = 130  # em cima de outra luz
    with open(caminho, "w") as f:
        json.dump(editado, f)
    confere("atual.json editado com luz sobreposta: ativo() None", validar(editado) and rep.ativo() is None,
            validar(editado))
    with open(caminho, "w") as f:
        json.dump(semente(), f)
    confere("atual.json valido volta a valer", rep.ativo() is not None)
    # guardar_copia
    pasta2 = tempfile.mkdtemp(prefix="aparelhos-copia-")
    try:
        som = Repositorio(pasta2)
        confere("guardar_copia formato 99: False", som.guardar_copia({"formato": 99}) is False)
        confere("guardar_copia com problema: False e nada gravado",
                som.guardar_copia(com("T3", endereco=1)) is False and not os.path.exists(os.path.join(pasta2, "atual.json")))
        confere("guardar_copia valida: True", som.guardar_copia(movida) is True)
        confere("guardar_copia: vira o ativo, sem versao nova", som.ativo() == movida and som.versoes() == [])
    finally:
        shutil.rmtree(pasta2, ignore_errors=True)
finally:
    shutil.rmtree(pasta, ignore_errors=True)


sys.exit(1 if falhas else 0)
