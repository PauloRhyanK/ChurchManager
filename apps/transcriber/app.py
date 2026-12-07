"""Serviço interno de transcrição de louvores (faster-whisper) com tempo por palavra.

Só é acessível pela rede interna do Docker; a API do ChurchManager chama
POST /transcribe com o token em `Authorization: Bearer`.
"""
import hmac
import os
import tempfile
import time
from typing import Optional

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile

MODEL_NAME = "small"
MAX_BYTES = 60 * 1024 * 1024
MAX_PROMPT = 4000
FAKE = os.environ.get("TRANSCRIBER_FAKE") == "1"
# Só para testes: simula uma transcrição demorada no modelo falso.
FAKE_DELAY = 0.0

app = FastAPI(title="worship-transcriber")
_model = None


def get_model():
    """Carrega o modelo uma única vez (import tardio: o modo falso não precisa dele)."""
    global _model
    if _model is None:
        from faster_whisper import WhisperModel

        _model = WhisperModel(MODEL_NAME, device="cpu", compute_type="int8")
    return _model


def run_transcription(path: str, prompt: str):
    """Devolve (lista de palavras, duração em segundos)."""
    if FAKE:
        time.sleep(FAKE_DELAY)
        words = [
            {"word": "eu", "start": 0.0, "end": 0.5},
            {"word": "te", "start": 0.5, "end": 1.0},
            {"word": "louvo", "start": 1.0, "end": 2.0},
        ]
        return words, 3.0
    segments, info = get_model().transcribe(
        path,
        language="pt",
        initial_prompt=prompt or None,
        word_timestamps=True,
        vad_filter=False,
    )
    words = []
    for segment in segments:
        for w in segment.words or []:
            text = w.word.strip()
            if text:
                words.append({"word": text, "start": float(w.start), "end": float(w.end)})
    return words, float(info.duration)


def check_token(authorization: Optional[str]) -> None:
    token = os.environ.get("TRANSCRIBER_TOKEN", "")
    esperado = f"Bearer {token}".encode("utf-8")
    recebido = (authorization or "").encode("utf-8")
    if not token or not authorization or not hmac.compare_digest(recebido, esperado):
        raise HTTPException(status_code=401, detail="Não autorizado")


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL_NAME}


# `def` (não `async`): o FastAPI roda em thread e o /health segue respondendo durante o job.
@app.post("/transcribe")
def transcribe(
    audio: UploadFile = File(...),
    prompt: str = Form(""),
    authorization: Optional[str] = Header(None),
):
    check_token(authorization)
    if len(prompt) > MAX_PROMPT:
        raise HTTPException(status_code=422, detail="Prompt acima de 4000 caracteres")
    data = audio.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="Áudio acima de 60 MB")
    with tempfile.NamedTemporaryFile(suffix=".audio") as tmp:
        tmp.write(data)
        tmp.flush()
        words, duration = run_transcription(tmp.name, prompt)
    return {"words": words, "durationSeconds": duration}
