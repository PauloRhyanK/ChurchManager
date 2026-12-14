"""Plano do dia: o que cada vaga do culto vai usar (video, playlist, luz...).

Cada vaga guarda uma referencia opaca (texto) que este modulo so armazena; quem
entende o que ela significa e quem executa o momento. Vagas "semanais" ficam de
um dia para o outro; as "do dia" (slides, versiculos) voltam a vazio na virada.

Persistencia: JSON por arquivo, gravacao atomica, uma tranca (como encerramento.py).
"""

import datetime
import json
import os
import re
import threading

TIPOS = ("video", "imagem", "playlist", "luz", "slides", "versiculos")


def _vaga(id_, rotulo, tipo, momento, obrigatoria, semanal):
    return {"id": id_, "rotulo": rotulo, "tipo": tipo, "momento": momento,
            "obrigatoria": obrigatoria, "semanal": semanal}


VAGAS_PADRAO = (
    _vaga("video_pre_culto", "Vídeo do pré-culto", "video", "pre_culto", True, True),
    _vaga("playlist_pre_culto", "Playlist do pré-culto", "playlist", "pre_culto", True, True),
    _vaga("luz_oracao", "Luz da oração", "luz", "pre_culto", True, True),
    _vaga("luz_do_culto", "Luz do culto", "luz", "abertura", True, True),
    _vaga("imagem_ofertorio", "Imagem do ofertório", "imagem", "ofertorio", True, True),
    _vaga("slides_pregacao", "Slides da pregação", "slides", "pregacao", False, False),
    _vaga("versiculos_pregacao", "Versículos da pregação", "versiculos", "pregacao", False, False),
    _vaga("playlist_pos_culto", "Playlist do pós-culto", "playlist", "pos_culto", True, True),
    _vaga("imagem_pos_culto", "Imagem do pós-culto", "imagem", "pos_culto", False, True),
)

_HORA = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def vagas_do_config(config):
    plano = (config or {}).get("plano")
    lista = plano.get("vagas") if isinstance(plano, dict) else None
    if not lista:
        return [dict(v) for v in VAGAS_PADRAO]
    return [dict(v) for v in lista if isinstance(v, dict) and v.get("id")]


# Vagas que nenhum passo de cue le: slides e versiculos ficam a mao na Palavra.
TIPOS_SEM_PASSO = ("slides", "versiculos")


def vagas_usadas(cue):
    """Ids de vaga que os passos da cue leem: `midia`/`musica` (vaga:) e `luzes: "@id"`."""
    usadas = set()
    passos = cue.get("passos") if isinstance(cue, dict) else None
    for passo in passos or []:
        if not isinstance(passo, dict):
            continue
        for tipo in ("midia", "musica"):
            dados = passo.get(tipo)
            if isinstance(dados, dict) and dados.get("vaga"):
                usadas.add(str(dados["vaga"]).strip())
            elif tipo == "midia" and isinstance(dados, str) and dados.strip():
                usadas.add(dados.strip())
        luz = passo.get("luzes")
        if isinstance(luz, str) and luz.startswith("@") and len(luz) > 1:
            usadas.add(luz[1:])
    return usadas


def vagas_do_plano(config, cues):
    """As vagas que o Plano mostra. As declaradas em plano.vagas valem todas;
    as do padrao, so as que a cue do proprio momento usa neste PC (um config
    antigo, sem passos de vaga, nao fica "falta" no Plano). Slides e versiculos
    nao sao lidos por passo e ficam. `cues`: {id: cue}."""
    plano = (config or {}).get("plano")
    if isinstance(plano, dict) and plano.get("vagas"):
        return vagas_do_config(config)
    cues = cues or {}
    return [v for v in vagas_do_config(config)
            if v.get("tipo") in TIPOS_SEM_PASSO or v["id"] in vagas_usadas(cues.get(v.get("momento")))]


def titulo_sugerido(data_iso, nome_do_culto="Culto", igreja="Igreja Paraíso"):
    d = datetime.date.fromisoformat(data_iso)
    return "{} · {} · {}".format(nome_do_culto, d.strftime("%d/%m/%Y"), igreja)


class PlanoDoDia:
    def __init__(self, caminho, vagas, hoje=None):
        self._caminho = caminho
        self._vagas = [dict(v) for v in vagas if isinstance(v, dict) and v.get("id")]
        self._hoje = hoje or (lambda: datetime.date.today().isoformat())
        self._tranca = threading.Lock()
        self._dados = self._vazio()
        try:
            with open(caminho, "r", encoding="utf-8") as arq:
                lido = json.load(arq)
            if isinstance(lido, dict):
                self._dados = self._normalizar(lido)
        except (OSError, ValueError):
            pass
        self._em_dia()

    def _vazio(self):
        return {"dia": self._hoje(), "hora": "", "ordem": "", "titulo_youtube": "",
                "vagas": {v["id"]: None for v in self._vagas}, "conferidos": {}}

    def _normalizar(self, lido):
        dados = self._vazio()
        dados["dia"] = str(lido.get("dia") or dados["dia"])
        for chave in ("hora", "ordem", "titulo_youtube"):
            if isinstance(lido.get(chave), str):
                dados[chave] = lido[chave]
        guardadas = lido.get("vagas") if isinstance(lido.get("vagas"), dict) else {}
        for id_ in dados["vagas"]:
            if isinstance(guardadas.get(id_), str):
                dados["vagas"][id_] = guardadas[id_]
        conf = lido.get("conferidos") if isinstance(lido.get("conferidos"), dict) else {}
        dados["conferidos"] = {k: bool(v) for k, v in conf.items()}
        return dados

    def _gravar(self):
        try:
            pasta = os.path.dirname(self._caminho)
            if pasta:
                os.makedirs(pasta, exist_ok=True)
            temp = self._caminho + ".tmp"
            with open(temp, "w", encoding="utf-8") as arq:
                json.dump(self._dados, arq, ensure_ascii=False)
            os.replace(temp, self._caminho)
        except OSError as erro:
            print("  [plano] não consegui gravar o plano do dia: {}".format(str(erro)[:80]))

    def _em_dia(self):
        """Vira o dia: vagas do dia, hora, conferidos e titulo zeram; semanais e ordem ficam."""
        hoje = self._hoje()
        if self._dados.get("dia") == hoje:
            return
        for v in self._vagas:
            if not v.get("semanal"):
                self._dados["vagas"][v["id"]] = None
        self._dados.update(dia=hoje, hora="", conferidos={}, titulo_youtube="")
        self._gravar()

    def _exigir(self, vaga_id):
        if vaga_id not in self._dados["vagas"]:
            raise ValueError("vaga desconhecida")

    def retrato(self):
        with self._tranca:
            self._em_dia()
            d = self._dados
            return {"dia": d["dia"], "hora": d["hora"], "ordem": d["ordem"], "titulo_youtube": d["titulo_youtube"],
                    "vagas": dict(d["vagas"]), "conferidos": dict(d["conferidos"])}

    def vaga(self, vaga_id):
        with self._tranca:
            self._em_dia()
            return self._dados["vagas"].get(vaga_id)

    def definir_vaga(self, vaga_id, ref):
        with self._tranca:
            self._em_dia()
            self._exigir(vaga_id)
            self._dados["vagas"][vaga_id] = str(ref) if ref else None
            self._dados["conferidos"].pop(vaga_id, None)
            self._gravar()

    def definir_hora(self, hora):
        if not isinstance(hora, str) or not _HORA.match(hora):
            raise ValueError("hora deve ser HH:MM")
        with self._tranca:
            self._em_dia()
            self._dados["hora"] = hora
            self._gravar()

    def definir_ordem(self, ordem_id):
        with self._tranca:
            self._em_dia()
            self._dados["ordem"] = str(ordem_id or "")
            self._gravar()

    def definir_titulo(self, texto):
        with self._tranca:
            self._em_dia()
            self._dados["titulo_youtube"] = str(texto or "")[:100]
            self._gravar()

    def marcar_conferido(self, vaga_id, conferido=True):
        with self._tranca:
            self._em_dia()
            # aceita ids que nao sao vagas (conferencia manual do config)
            if conferido:
                self._dados["conferidos"][vaga_id] = True
            else:
                self._dados["conferidos"].pop(vaga_id, None)
            self._gravar()

    def prontos(self, momentos, vagas=None):
        """`vagas`: as que contam (padrao: todas as deste plano)."""
        vagas = self._vagas if vagas is None else vagas
        with self._tranca:
            self._em_dia()
            faltam = {}
            for m in momentos:
                ausentes = [v["id"] for v in vagas
                            if v.get("momento") == m and v.get("obrigatoria") and not self._dados["vagas"].get(v["id"])]
                if ausentes:
                    faltam[m] = ausentes
            return {"prontos": len(momentos) - len(faltam), "total": len(momentos), "faltam": faltam}
