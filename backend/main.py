"""FastAPI server for the local Modern RP pronunciation scoring backend."""

from __future__ import annotations

import backend.env_setup  # noqa: F401  # MUST be imported first

from contextlib import asynccontextmanager
from typing import AsyncIterator, Optional

import torch
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import ValidationError

from backend.config import get_config
from backend.schemas import ClipInput, ScoreResponse
from backend.scorer import PronunciationScorer

_config = get_config()
_scorer: Optional[PronunciationScorer] = None


def _get_scorer() -> PronunciationScorer:
    global _scorer
    if _scorer is None:
        _scorer = PronunciationScorer(config=_config, preload=True)
    return _scorer


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    global _scorer
    _scorer = PronunciationScorer(config=_config, preload=True)
    yield


app = FastAPI(
    title="Modern RP Pronunciation Scoring Backend",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(_config.server.get("corsOrigins", ["*"])),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    scorer = _get_scorer()
    assert scorer.aligner is not None
    return {
        "status": "ok",
        "device": str(scorer.aligner.device),
        "model": str(_config.model["wav2vec2ModelId"]),
        "cudaAvailable": bool(torch.cuda.is_available()),
    }


@app.post("/score", response_model=ScoreResponse)
async def score_endpoint(
    audio: UploadFile = File(...),
    clip: str = Form(...),
) -> ScoreResponse:
    try:
        clip_input = ClipInput.model_validate_json(clip)
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid clip JSON: {exc.errors()}") from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid clip JSON: {exc}") from exc

    audio_bytes = await audio.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Empty audio upload.")

    filename = audio.filename or "recording.webm"
    scorer = _get_scorer()

    try:
        return scorer.score(clip=clip_input, audio_bytes=audio_bytes, filename=filename)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Scoring failed: {exc}") from exc


@app.delete("/cache/{clip_id}")
def clear_cache(clip_id: str) -> dict:
    scorer = _get_scorer()
    cleared = scorer.ref_cache.clear(clip_id)
    return {"cleared": cleared, "clipId": clip_id}


if __name__ == "__main__":
    uvicorn.run(
        "backend.main:app",
        host=str(_config.server.get("host", "127.0.0.1")),
        port=int(_config.server.get("port", 8765)),
        reload=False,
    )
