"""Pydantic v2 request/response schemas for the pronunciation scoring API."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class ClipInput(BaseModel):
    videoId: str
    id: str
    startSec: float
    endSec: float
    text: str
    primaryFeat: Optional[str] = None
    matches: Dict[str, List[str]] = Field(default_factory=dict)
    triggerWords: List[str] = Field(default_factory=list)


class Subscores(BaseModel):
    phonemeAccuracy: float
    featureChecks: float
    prosodyRhythm: float
    completeness: float


class GatekeeperInfo(BaseModel):
    capped: bool
    capValue: Optional[float] = None
    reason: Optional[str] = None
    rawOverallScore: float
    phonemeCoverage: float
    wordCoverage: float


class PhonemeScore(BaseModel):
    phoneme: str
    startSec: float
    endSec: float
    gopScore: float
    margin: float
    topAlternative: Optional[str] = None
    whitelisted: bool = False


class WordScore(BaseModel):
    word: str
    index: int
    score: float
    gopScore: float
    startSec: float
    endSec: float
    expectedIpa: str
    decodedIpa: str
    features: List[str] = Field(default_factory=list)
    isTriggerWord: bool = False
    phonemes: List[PhonemeScore] = Field(default_factory=list)


class FeatureWordCheck(BaseModel):
    word: str
    wordIndex: int
    score: float
    passed: bool
    isTriggerWord: bool = False
    method: str
    metrics: Dict[str, Any] = Field(default_factory=dict)


class FeatureScore(BaseModel):
    feature: str
    score: float
    weight: float
    isPrimary: bool
    passed: bool
    checks: List[FeatureWordCheck] = Field(default_factory=list)


class HintItem(BaseModel):
    feature: str
    word: str
    severity: str  # "major" | "minor"
    message: str


class ScoreResponse(BaseModel):
    clipId: str
    overallScore: int  # 0-100 rounded int
    subscores: Subscores
    gatekeeper: GatekeeperInfo
    words: List[WordScore]
    features: List[FeatureScore]
    hints: List[HintItem]
    debug: Dict[str, Any]
