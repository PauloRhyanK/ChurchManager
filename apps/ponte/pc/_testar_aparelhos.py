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
confere("avisos da semente nao pedem posicao do HB1 (motor proprio)",
        not any("HB1" in a for a in avisos(semente())), avisos(semente()))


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
    vs = rep.versoes()
    confere("primeiro ativo: a semente (v3) guardada como versao 0 (Ruling 20)",
            len(vs) == 1 and re.fullmatch(r"\d{8}-\d{6}-v0", vs[0]), vs)
    confere("versao 0 vira rascunho == semente()",
            rep.versao_para_rascunho(vs[0]) == [] and rep.rascunho() == semente())
    rep.descartar_rascunho()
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
    confere("versoes guarda a anterior com nome valido, e a semente continua",
            len(vs) == 2 and re.fullmatch(r"\d{8}-\d{6}-v1", vs[0]) and vs[1].endswith("-v0"), vs)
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

print("[6] em uso")
from ponte import templo  # noqa: E402

v3_rotulos = mapa_luz.rotulos()
confere("sem cadastro: grupos_em_uso() e GRUPOS", mapa_luz.grupos_em_uso() is mapa_luz.GRUPOS)
confere("sem cadastro: hash_em_uso() None", mapa_luz.hash_em_uso() is None)
confere("sem cadastro e sem v3: nada trava (como hoje)",
        not mapa_luz.ativo() and mapa_luz.seguro(150, 180) == 180 and mapa_luz.seguro(210, 50) == 0)
try:
    mapa_luz.usar(dm)
    confere("cadastro em uso liga ativo()", mapa_luz.ativo())
    confere("seguro(150, 180) == 180: o canal antigo da T3 nao e obturador de ninguem",
            mapa_luz.seguro(150, 180) == 180, mapa_luz.seguro(150, 180))
    confere("seguro(286, 180) == 0 e seguro(286, 255) == 255",
            mapa_luz.seguro(286, 180) == 0 and mapa_luz.seguro(286, 255) == 255,
            (mapa_luz.seguro(286, 180), mapa_luz.seguro(286, 255)))
    confere("286: bordas da faixa 135-239",
            [mapa_luz.seguro(286, v) for v in (134, 135, 239, 240)] == [134, 0, 0, 240],
            [mapa_luz.seguro(286, v) for v in (134, 135, 239, 240)])
    confere("seguro(294, 200) == 0 (reset da T3)", mapa_luz.seguro(294, 200) == 0)
    confere("158 (reset antigo da T3) agora livre", mapa_luz.seguro(158, 200) == 200)
    confere("estrobo da cortina continua 0", mapa_luz.seguro(242, 100) == 0)
    confere("obturador da T1 continua travado", mapa_luz.seguro(118, 180) == 0 and mapa_luz.seguro(118, 255) == 255)
    confere("travas das outras luzes continuam", all(mapa_luz.seguro(c, 99) == 0 for c in (123, 126, 54, 57, 243, 244)))
    confere("beam continua 0", mapa_luz.seguro(210, 50) == 0)
    confere("proteger segue o cadastro", mapa_luz.proteger({286: 180, 281: 90, 150: 180}) == {286: 0, 281: 90, 150: 180})
    confere("rotulos()[281] == T3 pan", mapa_luz.rotulos().get(281) == "T3 pan" and 145 not in mapa_luz.rotulos())
    confere("rotulos() e uma copia", mapa_luz.rotulos() is not dm["rotulos"] and mapa_luz.rotulos() == dm["rotulos"])
    confere("grupos_em_uso() == grupos do cadastro", mapa_luz.grupos_em_uso() == dm["grupos"])
    confere("hash_em_uso() == hash do cadastro", mapa_luz.hash_em_uso() == dm["hash"])

    desenho = json.load(open(os.path.join(RAIZ, "modelos", "templo-paraiso.json"), encoding="utf-8"))
    antes = copy.deepcopy(desenho)
    eq = {e["id"]: e for e in desenho["equipamentos"]}
    confere("desenho: teto-3 em dmx-145", eq["teto-3"].get("vinculo") == "dmx-145", eq["teto-3"].get("vinculo"))
    novo = mapa_luz.adaptar_modelo(desenho)
    eq = {e["id"]: e for e in novo["equipamentos"]}
    vs = {v["id"]: v for v in novo["vinculos"]}
    confere("adaptar_modelo: teto-3 em dmx-281", eq["teto-3"].get("vinculo") == "dmx-281", eq["teto-3"].get("vinculo"))
    confere("vinculo dmx-281 no formato do desenho",
            vs.get("dmx-281") == {"id": "dmx-281", "adaptador": "dmx", "universo": 1, "endereco": 281, "nome": "T3"},
            vs.get("dmx-281"))
    confere("dmx-145 saiu (ninguem mais usa)", "dmx-145" not in vs, sorted(vs))
    confere("outras luzes no lugar", eq["teto-2"].get("vinculo") == "dmx-129" and eq["fixa-1"].get("vinculo") == "dmx-49")
    confere("modelo carimbado com o hash", novo.get("aparelhos") == dm["hash"], novo.get("aparelhos"))
    confere("desenho adaptado e valido", templo.validar(novo) == [], templo.validar(novo))
    confere("desenho original intacto", desenho == antes)
    confere("ja carimbado: nao refaz", mapa_luz.adaptar_modelo(novo) is novo)

    try:
        mapa_luz.usar({"lixo": 1})
        confere("derivado torto e recusado", False)
    except ValueError:
        confere("derivado torto e recusado sem mexer no que esta em uso",
                mapa_luz.hash_em_uso() == dm["hash"] and mapa_luz.seguro(286, 180) == 0)

    # PC no v3 (adaptar_config reconheceu o config): usar(None) nao desliga a trava.
    mapa_luz.adaptar_config({"grupos_de_luz": copy.deepcopy(mapa_luz.GRUPOS)})
    mapa_luz.usar(None)
    confere("usar(None): ativo() continua pelo v3", mapa_luz.ativo())
    confere("usar(None) devolve seguro(150, 180) == 0 (o v3)", mapa_luz.seguro(150, 180) == 0)
    confere("usar(None): 286 volta a ser livre", mapa_luz.seguro(286, 180) == 180)
    confere("usar(None): obturador v3 135 <= v < 240",
            [mapa_luz.seguro(150, v) for v in (134, 135, 239, 239.5, 240)] == [134, 0, 0, 0, 240])
    confere("usar(None): rotulos, grupos e hash do v3",
            mapa_luz.rotulos() == v3_rotulos and mapa_luz.grupos_em_uso() is mapa_luz.GRUPOS
            and mapa_luz.hash_em_uso() is None)

    beam.usar_endereco(300, 20)
    confere("Beam em 300: e_do_beam(300) e nao 209", beam.e_do_beam(300) and beam.e_do_beam(319)
            and not beam.e_do_beam(320) and not beam.e_do_beam(209))
    confere("Beam em 300: seguro zera 300 e solta 209", mapa_luz.seguro(300, 99) == 0 and mapa_luz.seguro(209, 99) == 99)
    confere("Beam em 300: proteger do beam", beam.proteger({300: 5, 209: 5}) == {300: 0, 209: 5})

    class _BeamFalso:
        def ativo(self):
            return True

        def canais(self):
            return [7] * 20

    q = beam.Saida(None, _BeamFalso()).aplicar(bytearray(512), 0.0)
    confere("Saida escreve no 300", len(q) == 512 and q[299:319] == bytes([7] * 20) and q[208] == 0 and q[319] == 0)
    beam.usar_endereco(300, 16)
    q = beam.Saida(None, _BeamFalso()).aplicar(bytearray(512), 0.0)
    confere("Saida com 16 canais e motor de 20: o quadro nao cresce", len(q) == 512 and q[299:315] == bytes([7] * 16)
            and q[315] == 0, len(q))
    for ruim in ((500, 20), (0, 20), (300, 5), ("300", 20), (True, 20)):
        try:
            beam.usar_endereco(*ruim)
            confere("usar_endereco{} recusado".format(ruim), False)
        except ValueError:
            pass
    confere("enderecos invalidos recusados sem mudar nada", beam.BASE == 300 and beam.CANAIS == 16)
finally:
    mapa_luz.usar(None)
    beam.usar_endereco(209, 20)
    mapa_luz.adaptar_config({})
confere("restaurado: sem cadastro, beam em 209/20, sem v3",
        mapa_luz.hash_em_uso() is None and beam.BASE == 209 and beam.CANAIS == 20 and not mapa_luz.ativo())


print("[7] aplicar")
import contextlib  # noqa: E402
import io  # noqa: E402

import yaml  # noqa: E402

from ponte import aparelhos  # noqa: E402
from ponte import movimento as mod_movimento  # noqa: E402

with open(os.path.join(RAIZ, "config.exemplo.yaml"), encoding="utf-8") as arq:
    exemplo = yaml.safe_load(arq)
SEM_BEAM = "Sem Beam no cadastro: os canais 209–228 continuam reservados ao Beam."


def config_v3():
    cfg = mapa_luz.adaptar_config(copy.deepcopy(exemplo))
    cfg["grupos_de_luz"]["extra"] = {"nome": "Extra", "bases": [400], "brilho": 0}
    return cfg


class _MotorFalso:
    def __init__(self):
        self.trocas = []

    def trocar_grupos(self, grupos):
        self.trocas.append(copy.deepcopy(grupos))


# O primeiro modo do exemplo que move o teto.
modo_teto = next(k for k, m in exemplo["movimentos"].items()
                 if any(e.get("grupo") == "teto" and e.get("tipo") in ("circulo", "pendulo")
                        for e in m.get("efeitos") or []))


def quadro_do(motor):
    motor.escolher(modo_teto)
    return motor.aplicar(bytearray([128] * 512), 1.0)


try:
    cfg = config_v3()
    extra = copy.deepcopy(cfg["grupos_de_luz"]["extra"])
    motor = mod_movimento.Movimento(cfg["grupos_de_luz"], exemplo["movimentos"])
    q = quadro_do(motor)
    confere("antes: o modo {} move o pan em 145 e nao em 281".format(modo_teto), q[144] != 128 and q[280] == 128,
            (q[144], q[280]))
    devolvido = aparelhos.aplicar(cfg, movida, motor)
    confere("aplicar devolve o config", devolvido is cfg)
    confere("teto: T3 em 281 no config", cfg["grupos_de_luz"]["teto"]["bases"][2] == 281,
            cfg["grupos_de_luz"]["teto"]["bases"])
    confere("grupo extra do config continua igual", cfg["grupos_de_luz"].get("extra") == extra,
            cfg["grupos_de_luz"].get("extra"))
    confere("mapa_luz usa o cadastro", mapa_luz.hash_em_uso() == dm["hash"])
    confere("trocar_grupos parou o movimento em curso", motor.atual() is None and not motor.ativo())
    q = quadro_do(motor)
    confere("depois: o mesmo modo move o pan em 281 e nao em 145", q[280] != 128 and q[144] == 128,
            (q[144], q[280]))
    confere("config nao divide o dict com o mapa em uso",
            cfg["grupos_de_luz"]["teto"] is not mapa_luz.grupos_em_uso()["teto"])

    falso = _MotorFalso()
    aparelhos.aplicar(cfg, movida, falso)
    confere("mesmo cadastro de novo: o motor nao e trocado", falso.trocas == [], len(falso.trocas))
    renomeado_t = copy.deepcopy(movida)
    next(g for g in renomeado_t["grupos"] if g["id"] == "teto")["nome"] = "Cabeças"
    aparelhos.aplicar(cfg, renomeado_t, falso)
    confere("so o nome do grupo mudou: o motor nao e trocado", falso.trocas == [] and
            cfg["grupos_de_luz"]["teto"]["nome"] == "Cabeças", len(falso.trocas))
    aparelhos.aplicar(cfg, semente(), falso)
    confere("T3 volta ao 145: o motor recebe os grupos do config",
            len(falso.trocas) == 1 and falso.trocas[0]["teto"]["bases"][2] == 145
            and falso.trocas[0].get("extra") == extra, falso.trocas)

    beam.usar_endereco(300, 20)
    sem_beam = copy.deepcopy(semente())
    sem_beam["luzes"] = [x for x in sem_beam["luzes"] if x["modelo"] != "hb-230-7r"]
    confere("cadastro sem Beam e valido", validar(sem_beam) == [], validar(sem_beam))
    aparelhos.aplicar(config_v3(), sem_beam)
    confere("cadastro sem Beam: o Beam fica em 209/20", (beam.BASE, beam.CANAIS) == (209, 20),
            (beam.BASE, beam.CANAIS))
    confere("aviso: sem Beam no cadastro", SEM_BEAM in avisos(sem_beam), avisos(sem_beam))
    confere("semente nao avisa sem Beam", SEM_BEAM not in avisos(semente()))

    com_beam = com("HB1", endereco=300)
    confere("Beam movido para 300 e valido", validar(com_beam) == [], validar(com_beam))
    aparelhos.aplicar(config_v3(), com_beam)
    confere("cadastro com Beam em 300: beam.usar_endereco(300, 20)", (beam.BASE, beam.CANAIS) == (300, 20),
            (beam.BASE, beam.CANAIS))

    cfg = config_v3()
    antes_cfg = copy.deepcopy(cfg)
    confere("aplicar(cfg, None) devolve o config sem mudar",
            aparelhos.aplicar(cfg, None) is cfg and cfg == antes_cfg)
    confere("aplicar(cfg, None): hash_em_uso() None e Beam em 209/20",
            mapa_luz.hash_em_uso() is None and (beam.BASE, beam.CANAIS) == (209, 20))

    aparelhos.aplicar(config_v3(), None)
    cfg = config_v3()
    antes_cfg = copy.deepcopy(cfg)
    original = beam.usar_endereco
    try:
        def _so_209(base, canais):
            if base != 209:
                raise ValueError("endereço do beam inválido")
            original(base, canais)
        beam.usar_endereco = _so_209
        try:
            aparelhos.aplicar(cfg, com_beam)
            confere("aplicar com o Beam recusado levanta", False)
        except ValueError:
            confere("falha no meio: config intacto, mapa e Beam no v3",
                    cfg == antes_cfg and mapa_luz.hash_em_uso() is None and (beam.BASE, beam.CANAIS) == (209, 20))
    finally:
        beam.usar_endereco = original

    print("[7a] grupos que o cadastro nao gera saem do config (Ruling 19)")

    def canais_do_grupo(g):
        """Do primeiro ao ultimo canal que o motor escreve em cada luz do grupo."""
        desl = [g.get(k) for k in ("brilho", "obturador", "pan", "tilt")]
        desl += list(g.get("cores") or []) + list(g.get("paleta") or [])
        fim = max([x for x in desl if isinstance(x, int)] or [0])
        return {b + i for b in g.get("bases") or [] for i in range(fim + 1)}

    def quadros_de_todos_os_modos(motor):
        saida = {}
        for nome in exemplo["movimentos"]:
            motor.escolher(nome)
            saida[nome] = [motor.aplicar(bytearray([128] * 512), t) for t in (0.1, 0.35, 0.6, 1.0, 1.7, 2.5, 4.2)]
        motor.escolher(None)
        return saida

    # Caso 1 do revisor: C1-C4 tiradas e uma ST-710 9CH no 241.
    sem_cortina = copy.deepcopy(semente())
    sem_cortina["luzes"] = [x for x in sem_cortina["luzes"] if x["grupo"] != "cortina"]
    sem_cortina["luzes"].append({"id": "N1", "modelo": "st-710", "modo": "9CH", "endereco": 241})
    confere("sem C1-C4 e com a ST-710 no 241: valido", validar(sem_cortina) == [], validar(sem_cortina))
    cfg = config_v3()
    cfg["grupos_de_luz"]["torto"] = {"nome": "Torto", "bases": [380, 246], "brilho": 0}
    extra = copy.deepcopy(cfg["grupos_de_luz"]["extra"])
    motor = mod_movimento.Movimento(cfg["grupos_de_luz"], exemplo["movimentos"])
    antes_q = quadros_de_todos_os_modos(motor)
    confere("antes: o estrobo escreve no 242", any(q[241] != 128 for q in antes_q["estrobo"]),
            [q[241] for q in antes_q["estrobo"]])
    saida = io.StringIO()
    with contextlib.redirect_stdout(saida):
        aparelhos.aplicar(cfg, sem_cortina, motor)
    confere("cortina (v3 sem luz no cadastro) saiu do config", "cortina" not in cfg["grupos_de_luz"],
            sorted(cfg["grupos_de_luz"]))
    confere("grupo do config em cima da N1 saiu", "torto" not in cfg["grupos_de_luz"], sorted(cfg["grupos_de_luz"]))
    confere("grupo do config fora do cadastro e sem sobrepor fica", cfg["grupos_de_luz"].get("extra") == extra,
            cfg["grupos_de_luz"].get("extra"))
    confere("os grupos que o cadastro gera ficam", {"frente", "barra", "teto"} <= set(cfg["grupos_de_luz"]),
            sorted(cfg["grupos_de_luz"]))
    confere("o que saiu vai para o log", "cortina" in saida.getvalue() and "torto" in saida.getvalue(),
            saida.getvalue())
    tocam = {gid: sorted(canais_do_grupo(g) & set(range(241, 251))) for gid, g in cfg["grupos_de_luz"].items()}
    confere("nenhum grupo do config toca 241-250", not any(tocam.values()), tocam)
    depois_q = quadros_de_todos_os_modos(motor)
    mexem = {nome: [i + 1 for q in qs for i in range(240, 250) if q[i] != 128] for nome, qs in depois_q.items()}
    confere("nenhum modo (estrobo incluso) escreve em 241-250", not any(mexem.values()),
            {k: v[:5] for k, v in mexem.items() if v})
    confere("o teto continua se movendo", any(q[112] != 128 for q in depois_q[modo_teto]))
    falso = _MotorFalso()
    cfg = config_v3()
    with contextlib.redirect_stdout(io.StringIO()):
        aparelhos.aplicar(cfg, sem_cortina, falso)
    confere("so grupos tirados (o resto igual): o motor e trocado", len(falso.trocas) == 1
            and "cortina" not in falso.trocas[0], [sorted(t) for t in falso.trocas])

    # Caso 2 do revisor: teto renomeado para moveis, T1 e T2 movidas.
    renomeado = copy.deepcopy(semente())
    next(g for g in renomeado["grupos"] if g["id"] == "teto")["id"] = "moveis"
    for luz in renomeado["luzes"]:
        if luz["grupo"] == "teto":
            luz["grupo"] = "moveis"
    luz_de(renomeado, "T1")["endereco"] = 313
    luz_de(renomeado, "T2")["endereco"] = 329
    confere("teto renomeado e T1/T2 movidas: valido", validar(renomeado) == [], validar(renomeado))
    cfg = config_v3()
    motor = mod_movimento.Movimento(cfg["grupos_de_luz"], exemplo["movimentos"])
    with contextlib.redirect_stdout(io.StringIO()):
        aparelhos.aplicar(cfg, renomeado, motor)
    confere("teto saiu e moveis entrou", "teto" not in cfg["grupos_de_luz"]
            and cfg["grupos_de_luz"]["moveis"]["bases"] == [313, 329, 145, 161, 177, 193],
            sorted(cfg["grupos_de_luz"]))
    depois_q = quadros_de_todos_os_modos(motor)
    mexem = {nome: [i + 1 for q in qs for i in range(112, 142) if q[i] != 128] for nome, qs in depois_q.items()}
    confere("nenhum modo escreve onde T1/T2 estavam (113-142)", not any(mexem.values()),
            {k: v[:5] for k, v in mexem.items() if v})

    print("[7b] carregar_config")
    estado = tempfile.mkdtemp(prefix="ponte-estado-")
    os.environ["PONTE_ESTADO"] = estado
    os.environ["PONTE_CONFIG"] = os.path.join(RAIZ, "config.exemplo.yaml")
    try:
        rep = Repositorio(os.path.join(estado, "aparelhos"))
        rep.salvar_rascunho(movida)
        rep.ativar()
        import app  # noqa: E402
        confere("app._aparelhos mora em DADOS/aparelhos",
                isinstance(app._aparelhos, Repositorio) and app._aparelhos.ativo() is not None)
        saida = io.StringIO()
        with contextlib.redirect_stdout(saida):
            lido = app.carregar_config()
        confere("ao abrir com cadastro ativo: T3 em 281", lido["grupos_de_luz"]["teto"]["bases"][2] == 281,
                lido["grupos_de_luz"]["teto"]["bases"])
        confere("ao abrir com cadastro ativo: mapa_luz no cadastro", mapa_luz.hash_em_uso() == dm["hash"])
        confere("cadastro bom nao avisa", "Cadastro de aparelhos ignorado" not in saida.getvalue(), saida.getvalue())

        with open(os.path.join(estado, "aparelhos", "atual.json"), "w", encoding="utf-8") as arq:
            arq.write("{ torto")
        saida = io.StringIO()
        with contextlib.redirect_stdout(saida):
            lido = app.carregar_config()
        confere("arquivo torto: segue no v3", lido["grupos_de_luz"]["teto"]["bases"][2] == 145
                and mapa_luz.hash_em_uso() is None and (beam.BASE, beam.CANAIS) == (209, 20))
        confere("arquivo torto: avisa em pt-BR",
                "Cadastro de aparelhos ignorado (arquivo inválido); seguindo no mapa v3." in saida.getvalue(),
                saida.getvalue())

        with open(os.path.join(estado, "aparelhos", "atual.json"), "w", encoding="utf-8") as arq:
            json.dump(dict(movida, formato=99), arq)
        saida = io.StringIO()
        with contextlib.redirect_stdout(saida):
            lido = app.carregar_config()
        confere("formato desconhecido: segue no v3 e avisa", lido["grupos_de_luz"]["teto"]["bases"][2] == 145
                and "Cadastro de aparelhos ignorado" in saida.getvalue(), saida.getvalue())

        os.remove(os.path.join(estado, "aparelhos", "atual.json"))
        saida = io.StringIO()
        with contextlib.redirect_stdout(saida):
            lido = app.carregar_config()
        confere("sem arquivo: v3 e sem aviso", lido["grupos_de_luz"]["teto"]["bases"][2] == 145
                and "Cadastro de aparelhos" not in saida.getvalue(), saida.getvalue())
    finally:
        shutil.rmtree(estado, ignore_errors=True)
finally:
    mapa_luz.usar(None)
    beam.usar_endereco(209, 20)
    mapa_luz.adaptar_config({})


print("[8] pc do som")
import http.server  # noqa: E402
import threading  # noqa: E402
import time  # noqa: E402

from ponte import seguidor as mod_seguidor  # noqa: E402

# O principal falso: o quadro diz o hash do cadastro dele, e /api/aparelhos/ativo
# devolve o cadastro (ou um corpo torto). Conta cada pedido.
principal = {"hash": None, "ativo": b"", "pedidos": [], "cabecalhos": []}


class Principal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        principal["pedidos"].append(self.path)
        principal["cabecalhos"].append((self.path, self.headers.get("X-Ponte-Papel")))
        if self.path.startswith("/api/luz/quadro"):
            corpo = {"versao": 1, "modo": "parado", "canais": {"286": 180}, "mapa": mapa_luz.VERSAO}
            if principal["hash"] is not None:
                corpo["aparelhos"] = {"versao": 2, "hash": principal["hash"]}
            dados = json.dumps(corpo).encode("utf-8")
        elif self.path == "/api/aparelhos/ativo":
            dados = principal["ativo"]
        else:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(dados)))
        self.end_headers()
        self.wfile.write(dados)


class Cliente:
    def __init__(self):
        self.quadros = []

    def aplicar(self, quadro):
        self.quadros.append(dict(quadro))


def ativos():
    return sum(1 for p in principal["pedidos"] if p == "/api/aparelhos/ativo")


def esperar(condicao, limite=3.0):
    fim = time.time() + limite
    while time.time() < fim:
        if condicao():
            return True
        time.sleep(0.02)
    return condicao()


servidor = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Principal)
threading.Thread(target=servidor.serve_forever, daemon=True).start()
url = "http://127.0.0.1:{}".format(servidor.server_address[1])
pasta_som = tempfile.mkdtemp(prefix="aparelhos-som-")
seg = None
try:
    mapa_luz.usar(None)
    beam.usar_endereco(209, 20)
    rep_som = Repositorio(pasta_som)
    cfg_som = config_v3()
    recebidos = []

    def receber(cad):
        recebidos.append(cad)
        return rep_som.guardar_copia(cad) and (aparelhos.aplicar(cfg_som, cad) is not None)

    receptor = type("Receptor", (), {"hash": staticmethod(mapa_luz.hash_em_uso),
                                     "receber": staticmethod(receber)})()
    avisos_som = []
    cliente = Cliente()

    # Sem aparelhos: o pedido nao diz "aparelhos" (o PC do som antigo).
    sem = mod_seguidor.Seguidor(url, Cliente(), intervalo=0.05, aviso=avisos_som.append)
    principal["hash"] = dm["hash"]
    sem._aplicar(sem._buscar())
    confere("seguidor sem aparelhos: a URL nao tem aparelhos",
            principal["pedidos"] and "aparelhos" not in principal["pedidos"][-1], principal["pedidos"][-1:])
    confere("seguidor sem aparelhos: nao busca o cadastro", ativos() == 0)
    confere("seguidor sem aparelhos: nao diz aplicado", "aplicado" not in principal["pedidos"][-1],
            principal["pedidos"][-1:])
    del principal["pedidos"][:]

    # Hash novo: busca uma vez, guarda a copia e aplica. As travas seguem a luz.
    principal["ativo"] = json.dumps(movida).encode("utf-8")
    seg = mod_seguidor.Seguidor(url, cliente, intervalo=0.05, aviso=avisos_som.append, aparelhos=receptor)
    seg.apresentar = lambda: {"X-Ponte-Papel": "som"}
    seg.comecar()
    confere("hash novo: aplica o cadastro do principal", esperar(lambda: mapa_luz.hash_em_uso() == dm["hash"]),
            (mapa_luz.hash_em_uso(), avisos_som))
    confere("com aparelhos: o pedido do quadro diz aparelhos",
            any(p.startswith("/api/luz/quadro") and "aparelhos" in p for p in principal["pedidos"]),
            principal["pedidos"][:3])
    quadros_pedidos = [p for p in principal["pedidos"] if p.startswith("/api/luz/quadro")]
    confere("antes de aplicar: o quadro diz aplicado= vazio (nenhum cadastro aqui)",
            quadros_pedidos and quadros_pedidos[0].endswith("&aplicado="), quadros_pedidos[:1])
    confere("depois de aplicar: o quadro diz aplicado=<hash do principal>",
            esperar(lambda: any(p.endswith("&aplicado=" + dm["hash"]) for p in principal["pedidos"])),
            [p for p in principal["pedidos"] if p.startswith("/api/luz/quadro")][-1:])
    confere("depois disso, seguro(286, 180) == 0", mapa_luz.seguro(286, 180) == 0, mapa_luz.seguro(286, 180))
    confere("a copia ficou gravada como ativa no PC do som",
            rep_som.ativo() is not None and derivar(rep_som.ativo())["hash"] == dm["hash"])
    confere("o grupo teto do PC do som segue o cadastro (T3 em 281)",
            cfg_som["grupos_de_luz"]["teto"]["bases"][2] == 281, cfg_som["grupos_de_luz"]["teto"]["bases"])
    confere("a busca do cadastro leva os mesmos cabecalhos do quadro",
            ("/api/aparelhos/ativo", "som") in principal["cabecalhos"], principal["cabecalhos"][:4])
    quadros_antes = len(cliente.quadros)
    confere("a cena entra de novo com as travas novas", esperar(lambda: len(cliente.quadros) >= 2),
            len(cliente.quadros))

    # Mesmo hash: nao busca de novo.
    time.sleep(0.4)
    confere("mesmo hash: busca so uma vez", ativos() == 1, ativos())
    confere("mesmo hash: a cena nao fica reaplicando", len(cliente.quadros) <= quadros_antes + 1,
            (quadros_antes, len(cliente.quadros)))

    # JSON torto: nao aplica, nao levanta, a luz segue e o aviso sai uma vez.
    seg.parar()
    seg = None
    mapa_luz.usar(None)
    torto = mod_seguidor.Seguidor(url, cliente, intervalo=0.05, aviso=avisos_som.append, aparelhos=receptor)
    principal["ativo"] = b"{torto"
    del principal["pedidos"][:]
    del avisos_som[:]
    del recebidos[:]
    for _ in range(5):
        corpo = torto._buscar()
        torto._aplicar(corpo)
        torto._seguir_cadastro(corpo)
    confere("JSON torto: nao aplica", mapa_luz.hash_em_uso() is None and not recebidos)
    confere("JSON torto: tenta uma vez so (de novo em 30 s)", ativos() == 1, ativos())
    avisos_cad = [a for a in avisos_som if "cadastro" in a]
    confere("JSON torto: um aviso em pt-BR", len(avisos_cad) == 1, avisos_som)
    confere("JSON torto: a luz segue com as travas de agora", len(cliente.quadros) >= 1)

    # Passados 30 s, tenta o mesmo hash de novo; agora o principal acertou.
    principal["ativo"] = json.dumps(movida).encode("utf-8")
    torto._aparelhos_falhou = (torto._aparelhos_falhou[0], torto._aparelhos_falhou[1] - 31)
    corpo = torto._buscar()
    torto._aplicar(corpo)
    torto._seguir_cadastro(corpo)
    confere("depois de 30 s: tenta de novo e aplica", mapa_luz.hash_em_uso() == dm["hash"] and ativos() == 2,
            (mapa_luz.hash_em_uso(), ativos()))

    # Cadastro recusado (formato desconhecido): receber devolve False, nada muda.
    mapa_luz.usar(None)
    principal["hash"] = "outro"
    principal["ativo"] = json.dumps(dict(movida, formato=99)).encode("utf-8")
    del avisos_som[:]
    recusa = mod_seguidor.Seguidor(url, Cliente(), intervalo=0.05, aviso=avisos_som.append, aparelhos=receptor)
    corpo = recusa._buscar()
    recusa._aplicar(corpo)
    recusa._seguir_cadastro(corpo)
    confere("cadastro recusado: nada muda e avisa", mapa_luz.hash_em_uso() is None
            and any("cadastro" in a for a in avisos_som), avisos_som)

    confere("cadastro recusado: o aviso diz que segue com as travas de agora",
            any("segue com as travas de agora" in a for a in avisos_som), avisos_som)
    del principal["pedidos"][:]
    recusa._aplicar(recusa._buscar())
    confere("cadastro recusado: o proximo quadro conta ao principal (aplicado= vazio, nao o dele)",
            principal["pedidos"] and principal["pedidos"][-1].endswith("&aplicado=")
            and "outro" not in principal["pedidos"][-1], principal["pedidos"][-1:])

    # Hash ilegivel aqui: nao diz aplicado (o principal trata como antes).
    def hash_quebrado():
        raise RuntimeError("sem hash")

    cego = mod_seguidor.Seguidor(url, Cliente(), aviso=avisos_som.append, aparelhos=type(
        "R", (), {"hash": staticmethod(hash_quebrado), "receber": staticmethod(receber)})())
    del principal["pedidos"][:]
    cego._buscar()
    confere("hash ilegivel: o pedido nao diz aplicado e nao levanta",
            principal["pedidos"] and "aplicado" not in principal["pedidos"][-1]
            and "aparelhos" in principal["pedidos"][-1], principal["pedidos"][-1:])

    # Hash diferente do anunciado depois de aplicar (catalogos de versoes
    # diferentes): o aviso nao diz "travas de agora", que ja mudaram.
    mapa_luz.usar(None)
    principal["hash"] = "anunciado-pelo-principal"
    principal["ativo"] = json.dumps(movida).encode("utf-8")
    del avisos_som[:]
    difere = mod_seguidor.Seguidor(url, Cliente(), intervalo=0.05, aviso=avisos_som.append, aparelhos=receptor)
    corpo = difere._buscar()
    difere._seguir_cadastro(corpo)
    confere("hash difere: aplicou e avisa que entrou, sem dizer travas de agora",
            mapa_luz.hash_em_uso() == dm["hash"] and len(avisos_som) == 1
            and "entrou" in avisos_som[0] and "difere" in avisos_som[0]
            and "travas de agora" not in avisos_som[0], avisos_som)
    del principal["pedidos"][:]
    difere._buscar()
    confere("hash difere: o principal fica sabendo o hash daqui (diferente do dele)",
            principal["pedidos"] and principal["pedidos"][-1].endswith("&aplicado=" + dm["hash"]),
            principal["pedidos"][-1:])

    # Aplicou e falhou no fim (o hash local ja e o anunciado).
    mapa_luz.usar(None)
    principal["hash"] = dm["hash"]
    del avisos_som[:]

    def receber_e_quebrar(cad):
        aparelhos.aplicar(cfg_som, cad)
        raise RuntimeError("motor quebrou")

    meio = mod_seguidor.Seguidor(url, Cliente(), intervalo=0.05, aviso=avisos_som.append, aparelhos=type(
        "R", (), {"hash": staticmethod(mapa_luz.hash_em_uso), "receber": staticmethod(receber_e_quebrar)})())
    corpo = meio._buscar()
    meio._seguir_cadastro(corpo)
    confere("aplicou e quebrou no fim: avisa que as travas ja sao as do cadastro",
            len(avisos_som) == 1 and "entrou" in avisos_som[0] and "travas já são as dele" in avisos_som[0],
            avisos_som)
    mapa_luz.usar(None)

    # Principal fora do ar na busca: a luz continua, nada levanta.
    principal["hash"] = "mais-um"
    longe = mod_seguidor.Seguidor(url, Cliente(), aviso=avisos_som.append, aparelhos=receptor)
    longe._url = "http://127.0.0.1:1/api/luz/quadro"
    longe._seguir_cadastro({"aparelhos": {"versao": 3, "hash": "mais-um"}})
    confere("principal fora do ar: nao levanta e nada muda", mapa_luz.hash_em_uso() is None)
finally:
    if seg is not None:
        seg.parar()
    servidor.shutdown()
    shutil.rmtree(pasta_som, ignore_errors=True)
    mapa_luz.usar(None)
    beam.usar_endereco(209, 20)


sys.exit(1 if falhas else 0)
