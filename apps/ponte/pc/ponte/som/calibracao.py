"""Mapa de canais versionado (X04).

Cada canal da captura tem identidade (nome, categoria, par estereo, ponto de
captura), nivel de referencia, limiar de atividade, sensibilidade, latencia e
permissoes (digital e fisico). Toda gravacao vira VERSAO nova, com autor,
nota e diferencas; restaurar e criar outra versao igual a antiga.

Nomes reais de pessoas nunca vem do repositorio: o padrao e generico e cada
igreja renomeia na tela (fica em _som/calibracao.json, fora do Git).
Rotas a confirmar (USB 25-32) nascem `a_confirmar`: nada e presumido.
"""

import copy
import json
import os
import threading
import time

CATEGORIAS = ("bateria", "instrumento", "vs", "voz", "pregacao", "midia", "click", "md", "retorno",
              "main_dup", "ambiente", "livre", "outro")
# Fora do master da transmissao por padrao (so entram se alguem ligar no canal).
FORA_DO_MASTER = ("click", "md", "retorno", "main_dup", "livre")
ESTADOS = ("mapeado", "a_confirmar", "ignorado")
PERMISSOES_FISICAS = ("bloqueado", "leitura", "allowlist")

_NOMES = ["Bumbo", "Caixa", "Esteira", "Tom 1", "Surdo 1", "Surdo 2", "Over L", "Over R", "VS L", "VS R",
          "Teclado 1", "Guitarra", "Teclado 2", "Teclado 3", "Violão", "Baixo", "Pastor", "Voz 1", "Voz 2",
          "Voz 3", "Voz 4", "Voz 5", "Livre 23", "Livre 24", "Livre 25", "Click", "MD", "Livre 28",
          "Livre 29", "Livre 30", "USB 31", "USB 32"]


def _categoria_padrao(n):
    if n <= 8:
        return "bateria"
    if n <= 10:
        return "vs"
    if n <= 16:
        return "instrumento"
    if n == 17:
        return "pregacao"
    if n <= 22:
        return "voz"
    if n == 26:
        return "click"
    if n == 27:
        return "md"
    if n >= 31:
        return "main_dup"
    return "livre"


def _tap_padrao(n):
    if n <= 24:
        return "USB {} · entrada analógica {} antes de fader e mute".format(n, n)
    if n <= 30:
        return "USB {} · entrada local {} (validar ponto de captura)".format(n, n)
    return "USB {} · fonte 171/172, provável Main L/R (NÃO confirmado)".format(n)


def mapa_padrao(canais=32):
    pares = {7: 8, 8: 7, 9: 10, 10: 9, 31: 32, 32: 31}
    mapa = []
    for n in range(1, canais + 1):
        cat = _categoria_padrao(n)
        mapa.append({
            "n": n, "nome": _NOMES[n - 1] if n <= len(_NOMES) else "Canal {}".format(n), "categoria": cat,
            "estereo_com": pares.get(n), "tap": _tap_padrao(n), "no_master": cat not in FORA_DO_MASTER,
            "calibracao": {"referencia_db": -18.0 if cat in ("voz", "pregacao") else -20.0, "limiar_db": -50.0,
                           "sensibilidade": 0.5, "latencia_ms": 0.0,
                           "estado": "a_confirmar" if n >= 25 else "mapeado"},
            "permissao": {"digital": True, "fisico": "bloqueado"},
        })
    return mapa


class ErroCalibracao(ValueError):
    pass


def _faixa(valor, minimo, maximo, nome):
    try:
        v = float(valor)
    except (TypeError, ValueError):
        raise ErroCalibracao("{}: número inválido".format(nome))
    if v != v or not minimo <= v <= maximo:
        raise ErroCalibracao("{} fora da faixa ({} a {})".format(nome, minimo, maximo))
    return v


def validar_campos(canal, campos, canais=32):
    """Devolve uma copia do canal com os campos aplicados, ou ErroCalibracao."""
    novo = copy.deepcopy(canal)
    for chave, valor in (campos or {}).items():
        if chave == "nome":
            texto = str(valor or "").strip()
            if not 1 <= len(texto) <= 24:
                raise ErroCalibracao("nome precisa ter de 1 a 24 caracteres")
            novo["nome"] = texto
        elif chave == "categoria":
            if valor not in CATEGORIAS:
                raise ErroCalibracao("categoria desconhecida: {}".format(valor))
            novo["categoria"] = valor
        elif chave == "estereo_com":
            if valor in (None, "", 0):
                novo["estereo_com"] = None
            else:
                par = int(valor)
                if not 1 <= par <= canais or par == canal["n"]:
                    raise ErroCalibracao("par estéreo inválido")
                novo["estereo_com"] = par
        elif chave == "tap":
            novo["tap"] = str(valor or "")[:120]
        elif chave == "no_master":
            novo["no_master"] = bool(valor)
        elif chave in ("referencia_db", "limiar_db", "sensibilidade", "latencia_ms", "estado"):
            cal = novo["calibracao"]
            if chave == "referencia_db":
                cal[chave] = _faixa(valor, -60, 0, "referência")
            elif chave == "limiar_db":
                cal[chave] = _faixa(valor, -90, 0, "limiar de atividade")
            elif chave == "sensibilidade":
                cal[chave] = _faixa(valor, 0, 1, "sensibilidade")
            elif chave == "latencia_ms":
                cal[chave] = _faixa(valor, 0, 500, "latência")
            else:
                if valor not in ESTADOS:
                    raise ErroCalibracao("estado inválido")
                cal[chave] = valor
        elif chave == "permissao_fisica":
            if valor not in PERMISSOES_FISICAS:
                raise ErroCalibracao("permissão física inválida")
            novo["permissao"]["fisico"] = valor
        else:
            raise ErroCalibracao("campo desconhecido: {}".format(chave))
    return novo


def diferencas(a, b):
    """Lista {canal, campo, antes, depois} entre dois mapas."""
    saida = []
    for ca, cb in zip(a, b):
        for k in sorted(set(ca) | set(cb)):
            if k == "calibracao" or k == "permissao":
                for k2 in sorted(set(ca.get(k, {})) | set(cb.get(k, {}))):
                    if ca.get(k, {}).get(k2) != cb.get(k, {}).get(k2):
                        saida.append({"canal": ca["n"], "campo": k + "." + k2, "antes": ca.get(k, {}).get(k2),
                                      "depois": cb.get(k, {}).get(k2)})
            elif ca.get(k) != cb.get(k):
                saida.append({"canal": ca["n"], "campo": k, "antes": ca.get(k), "depois": cb.get(k)})
    return saida


class Calibracao:
    """O mapa vigente + rascunho + historico de versoes num JSON local."""

    def __init__(self, caminho, registro=None, canais=32, agora=time.time):
        self._caminho = caminho
        self._registro = registro
        self._canais = canais
        self._agora = agora
        self._tranca = threading.Lock()
        self._dados = {"versoes": []}
        try:
            with open(caminho, "r", encoding="utf-8") as arq:
                lido = json.load(arq)
            if isinstance(lido, dict) and lido.get("versoes"):
                self._dados = lido
        except (OSError, ValueError):
            pass
        if not self._dados["versoes"]:
            self._dados["versoes"].append({"versao": 1, "em": agora(), "autor": "sistema",
                                           "nota": "mapa padrão (genérico)", "mapa": mapa_padrao(canais)})
            self._gravar()
        self._rascunho = copy.deepcopy(self._dados["versoes"][-1]["mapa"])

    def _gravar(self):
        pasta = os.path.dirname(self._caminho)
        if pasta:
            os.makedirs(pasta, exist_ok=True)
        temp = self._caminho + ".tmp"
        with open(temp, "w", encoding="utf-8") as arq:
            json.dump(self._dados, arq, ensure_ascii=False, indent=1)
        os.replace(temp, self._caminho)

    def versao(self):
        return self._dados["versoes"][-1]["versao"]

    def mapa(self):
        """O mapa em uso (rascunho incluido: o operador ve na hora)."""
        with self._tranca:
            return copy.deepcopy(self._rascunho)

    def canal(self, n):
        with self._tranca:
            return copy.deepcopy(self._rascunho[int(n) - 1])

    def alterar_canal(self, n, campos, ator="operador"):
        n = int(n)
        if not 1 <= n <= self._canais:
            raise ErroCalibracao("canal inexistente")
        with self._tranca:
            antes = self._rascunho[n - 1]
            novo = validar_campos(antes, campos, self._canais)
            self._rascunho[n - 1] = novo
            # par estereo e simetrico
            if "estereo_com" in (campos or {}):
                if antes.get("estereo_com") and antes["estereo_com"] != novo.get("estereo_com"):
                    self._rascunho[antes["estereo_com"] - 1]["estereo_com"] = None
                if novo.get("estereo_com"):
                    self._rascunho[novo["estereo_com"] - 1]["estereo_com"] = n
            dif = diferencas([antes], [novo])
        if self._registro is not None:
            for d in dif:
                self._registro.emitir("calibracao.channel.changed", resource="som/calibracao/{}/{}".format(n, d["campo"]),
                                      old=d["antes"], new=d["depois"], origin="operador_ponte", actor_id=str(ator)[:60],
                                      quality="commanded", payload={"rascunho": True})
        return self.canal(n)

    def salvar(self, nota="", ator="operador"):
        with self._tranca:
            atual = self._dados["versoes"][-1]
            dif = diferencas(atual["mapa"], self._rascunho)
            nova = {"versao": atual["versao"] + 1, "em": self._agora(), "autor": str(ator)[:60],
                    "nota": str(nota or "")[:200], "mapa": copy.deepcopy(self._rascunho), "diferencas": len(dif)}
            self._dados["versoes"].append(nova)
            self._dados["versoes"] = self._dados["versoes"][-50:]
            self._gravar()
        if self._registro is not None:
            self._registro.emitir("calibracao.saved", resource="som/calibracao", new=nova["versao"],
                                  old=atual["versao"], origin="operador_ponte", actor_id=str(ator)[:60],
                                  quality="commanded", payload={"nota": nova["nota"], "diferencas": dif[:100]})
        return {"versao": nova["versao"], "diferencas": dif}

    def versoes(self):
        with self._tranca:
            return [{"versao": v["versao"], "em": v["em"], "autor": v["autor"], "nota": v["nota"],
                     "diferencas": v.get("diferencas")} for v in self._dados["versoes"]]

    def restaurar(self, versao, ator="operador"):
        with self._tranca:
            alvo = next((v for v in self._dados["versoes"] if v["versao"] == int(versao)), None)
            if alvo is None:
                raise ErroCalibracao("versão não encontrada")
            self._rascunho = copy.deepcopy(alvo["mapa"])
        return self.salvar("restaurada a versão {}".format(versao), ator)

    def descartar_rascunho(self):
        with self._tranca:
            self._rascunho = copy.deepcopy(self._dados["versoes"][-1]["mapa"])
