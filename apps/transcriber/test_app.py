import os

os.environ["TRANSCRIBER_FAKE"] = "1"
os.environ["TRANSCRIBER_TOKEN"] = "segredo"

from fastapi.testclient import TestClient  # noqa: E402

import app as app_module  # noqa: E402

client = TestClient(app_module.app)
AUTH = {"Authorization": "Bearer segredo"}


def test_health_responde():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"ok": True, "model": "small"}


def test_transcribe_sem_token_401():
    r = client.post("/transcribe", files={"audio": ("a.mp3", b"x")}, data={"prompt": ""})
    assert r.status_code == 401
    r = client.post(
        "/transcribe",
        headers={"Authorization": "Bearer errado"},
        files={"audio": ("a.mp3", b"x")},
        data={"prompt": ""},
    )
    assert r.status_code == 401


def test_transcribe_devolve_palavras_do_modelo_falso():
    r = client.post(
        "/transcribe",
        headers=AUTH,
        files={"audio": ("a.mp3", b"audio-falso")},
        data={"prompt": "eu te louvo"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["durationSeconds"] == 3.0
    assert body["words"] == [
        {"word": "eu", "start": 0.0, "end": 0.5},
        {"word": "te", "start": 0.5, "end": 1.0},
        {"word": "louvo", "start": 1.0, "end": 2.0},
    ]


def test_arquivo_grande_413(monkeypatch):
    monkeypatch.setattr(app_module, "MAX_BYTES", 10)
    r = client.post(
        "/transcribe",
        headers=AUTH,
        files={"audio": ("a.mp3", b"x" * 11)},
        data={"prompt": ""},
    )
    assert r.status_code == 413


def test_prompt_acima_de_4000_caracteres_422():
    r = client.post(
        "/transcribe",
        headers=AUTH,
        files={"audio": ("a.mp3", b"x")},
        data={"prompt": "a" * 4001},
    )
    assert r.status_code == 422
