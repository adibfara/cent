import datetime
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIX_DIR = ROOT / "fixtures"
FIX_DIR.mkdir(parents=True, exist_ok=True)

TODAY = datetime.date(2026, 12, 25)
NOW_MS = int(datetime.datetime(2026, 12, 25, 11, 0, 0, tzinfo=datetime.timezone.utc).timestamp() * 1000)
DAY_MS = 86_400_000

def date_key(offset_days: int) -> str:
    return (TODAY + datetime.timedelta(days=offset_days)).isoformat()

# 28 days of realistic activity (with 6-day active streak ending today)
daily_activity = []
pattern = [
    0, 1, 1, 0, 2, 1, 0,
    1, 2, 1, 0, 1, 2, 1,
    0, 1, 2, 2, 0, 1, 1,
    0, 2, 1, 2, 1, 3, 2,
]
for idx, cnt in enumerate(pattern):
    off = idx - 27
    if cnt == 0:
        continue
    daily_activity.append({
        "date": date_key(off),
        "sessionsCompleted": 1 if cnt >= 1 else 0,
        "sprintsCompleted": max(0, cnt - 1),
        "activeSeconds": cnt * 240 + (idx % 4) * 35,
    })

# Rating events across core features in both drill and live modes
features = [
    ("dark-l", ["clean", "clean", "shaky", "clean", "clean", "slipped"]),
    ("glottal-t", ["clean", "shaky", "slipped", "clean", "shaky", "clean"]),
    ("weak-forms", ["clean", "clean", "clean", "shaky", "clean", "clean"]),
    ("aspiration", ["shaky", "slipped", "shaky", "clean", "shaky", "slipped"]),
    ("linking-r", ["clean", "shaky", "clean", "clean", "shaky", "clean"]),
    ("clusters", ["slipped", "shaky", "clean", "shaky"]),
]
rating_events = []
rid = 1
for fi, (feat, ratings) in enumerate(features):
    for ri, r in enumerate(ratings):
        day_off = -20 + ((fi * 3 + ri * 3) % 21)
        ts = NOW_MS + day_off * DAY_MS + ri * 45_000
        mode = "live" if ri % 3 == 2 else "drill"
        rating_events.append({
            "id": rid,
            "clipId": "0m60QbT85Tc_162_169" if feat == "dark-l" else "0m60QbT85Tc_236_244",
            "feature": feat,
            "mode": mode,
            "rating": r,
            "durationSec": 14 + (rid % 18),
            "createdAt": ts,
        })
        rid += 1

# Logged slips (2 queued, 1 mastered)
logged_slips = [
    {
        "id": "slip-world",
        "wordOrPhrase": "world",
        "contextNote": "Kept /l/ too bright and rhotic on fast sentences.",
        "features": ["dark-l"],
        "status": "queued",
        "count": 3,
        "createdAt": NOW_MS - 3 * DAY_MS,
    },
    {
        "id": "slip-actually",
        "wordOrPhrase": "actually",
        "contextNote": "Dropped the schwa reduction slightly.",
        "features": ["weak-forms"],
        "status": "queued",
        "count": 2,
        "createdAt": NOW_MS - 1 * DAY_MS,
    },
    {
        "id": "slip-schedule",
        "wordOrPhrase": "schedule",
        "contextNote": "Practiced UK /ˈʃedjuːl/ onset.",
        "features": ["clusters"],
        "status": "mastered",
        "count": 1,
        "createdAt": NOW_MS - 7 * DAY_MS,
    },
]

# Clip analyses (3 records across 2 clips so trend sparkline + BEST badge render)
clip_analyses = [
    {
        "id": "ca-101",
        "clipId": "0m60QbT85Tc_162_169",
        "transcript": "We could move a game into a different medium - Among Us, famously, is based on real-world social games like Werewolf.",
        "modelId": "gemini-helium",
        "overallScore": 71,
        "verdict": "Solid rhythm and weak forms; darken the final /l/ in real-world and social.",
        "nailed": "Clean schwa reduction on 'could' and 'a', crisp /t/ release.",
        "createdAt": NOW_MS - 6 * DAY_MS,
        "rubric": {
            "vowels": 4,
            "consonantsAndNonRhoticity": 3,
            "rhythmStressLinking": 4,
            "intonation": 3,
        },
        "tips": [
            {
                "word": "real-world",
                "speakerDid": "Velarised dark /ɫ/ with non-rhotic /ɜː/",
                "youDid": "Light alveolar /l/ with slight rhotic colour",
                "fix": "Pull tongue back toward soft palate and drop the /r/.",
                "severity": "major",
            },
            {
                "word": "like",
                "speakerDid": "Clipped pre-fortis /aɪ/ before /k/",
                "youDid": "Slightly lengthened diphthong",
                "fix": "Shorten the vowel cleanly before the voiceless stop.",
                "severity": "minor",
            },
        ],
    },
    {
        "id": "ca-102",
        "clipId": "0m60QbT85Tc_162_169",
        "transcript": "We could move a game into a different medium - Among Us, famously, is based on real-world social games like Werewolf.",
        "modelId": "gemini-helium",
        "overallScore": 84,
        "verdict": "Clear step up in Modern RP flow — dark /ɫ/ landed consistently and phrasing matched the speaker.",
        "nailed": "Non-rhotic 'world' and natural weak form on 'could move'.",
        "createdAt": NOW_MS - 1 * DAY_MS,
        "rubric": {
            "vowels": 4,
            "consonantsAndNonRhoticity": 4,
            "rhythmStressLinking": 5,
            "intonation": 4,
        },
        "tips": [
            {
                "word": "move",
                "speakerDid": "Fronted GOOSE /ʉw/",
                "youDid": "Slightly back /uː/",
                "fix": "Keep lips relaxed and tongue forward.",
                "severity": "minor",
            },
        ],
    },
    {
        "id": "ca-103",
        "clipId": "0m60QbT85Tc_236_244",
        "transcript": "And look - Hotline Miami is obviously inspired by Ikiki's games. But it also feels completely separate, thanks to that unique style.",
        "modelId": "gemini-helium",
        "overallScore": 78,
        "verdict": "Natural pace with strong consonant clusters; tighten the glottal/unreleased /t/ in Hotline.",
        "nailed": "Crisp /kʰ/ aspiration in 'completely' and 'unique'.",
        "createdAt": NOW_MS - 3 * DAY_MS,
        "rubric": {
            "vowels": 4,
            "consonantsAndNonRhoticity": 4,
            "rhythmStressLinking": 4,
            "intonation": 4,
        },
        "tips": [
            {
                "word": "Hotline",
                "speakerDid": "Glottal reinforcement before /l/",
                "youDid": "Fully aspirated /t/",
                "fix": "Cut off the vowel briefly at the glottis before releasing /l/.",
                "severity": "minor",
            },
        ],
    },
]

clip_best_scores = [
    {
        "clipId": "0m60QbT85Tc_162_169",
        "bestScore": 84,
        "bestAnalysisId": "ca-102",
        "attemptsCount": 2,
        "updatedAt": NOW_MS - 1 * DAY_MS,
    },
    {
        "clipId": "0m60QbT85Tc_236_244",
        "bestScore": 78,
        "bestAnalysisId": "ca-103",
        "attemptsCount": 1,
        "updatedAt": NOW_MS - 3 * DAY_MS,
    },
]

free_speech_analyses = [
    {
        "id": "fsa-201",
        "transcript": "I spent most of the morning testing our new desktop app and listening closely to dark L endings.",
        "modelId": "gemini-helium",
        "overallScore": 72,
        "verdict": "Good natural cadence; soften final /t/ releases and reduce function words further.",
        "createdAt": NOW_MS - 4 * DAY_MS,
        "rubric": {
            "vowels": 15,
            "consonantsAndNonRhoticity": 14,
            "stressAndWeakForms": 15,
            "linkingAndRhythm": 14,
            "intonation": 14,
        },
        "tips": [
            {
                "word": "morning",
                "youDid": "Rhotic /r/ crept in before /n/",
                "fix": "Hold a steady /ɔː/ straight into /n/.",
            },
        ],
    },
    {
        "id": "fsa-202",
        "transcript": "We could move a game into a different medium and compare every vowel against native British speakers.",
        "modelId": "gemini-helium",
        "overallScore": 83,
        "verdict": "Confident Modern RP rhythm with smooth linking across vowel boundaries.",
        "createdAt": NOW_MS - 1 * DAY_MS,
        "rubric": {
            "vowels": 17,
            "consonantsAndNonRhoticity": 17,
            "stressAndWeakForms": 16,
            "linkingAndRhythm": 17,
            "intonation": 16,
        },
        "tips": [
            {
                "word": "different",
                "youDid": "Pronounced all three syllables evenly",
                "fix": "Syncopate gently to /ˈdɪfrənt/.",
            },
        ],
    },
]

seeded = {
    "schemaVersion": 1,
    "updatedAt": NOW_MS,
    "userProgress": {
        "sessionCounter": 14,
        "streakCount": 6,
        "lastActiveDate": date_key(0),
    },
    "preferences": {
        "theme": "dark",
        "loopEnabled": True,
        "playbackRate": 1.0,
        "defaultSpeechTabMode": "rhythm",
        "geminiApiKey": "",
        "geminiModelId": "gemini-flash-latest",
        "geminiEvalModelId": "gemini-helium",
        "geminiTranscriptionModelId": "gemini-flash-lite-latest",
    },
    "dailyActivity": daily_activity,
    "loggedSlips": logged_slips,
    "ratingEvents": rating_events,
    "hiddenClips": ["0m60QbT85Tc_272_280"],
    "clipBestScores": clip_best_scores,
    "clipAnalyses": clip_analyses,
    "freeSpeechAnalyses": free_speech_analyses,
    "clipTextOverrides": [],
    # Extra custom clip metadata used only when seeding main's IndexedDB videoClips table
    # (Blood snapshot JSON does not serialize custom videoClips!)
    "_mainOnlyCustomClips": [
        {
            "id": "custom-parity-01",
            "source": "custom",
            "videoUrl": "https://www.youtube.com/watch?v=0m60QbT85Tc",
            "videoId": "0m60QbT85Tc",
            "startSec": 120,
            "endSec": 128,
            "speaker": "Mark",
            "chapter": "Custom Demo",
            "transcript": "People actually notice dark L right at the end of world.",
            "primaryFeat": "dark-l",
            "secondaryFeats": ["weak-forms"],
            "matches": {},
            "listenFor": "Dark L on people and world",
            "srs": {
                "intervalDays": 0,
                "ease": 2.5,
                "repetitions": 0,
                "dueAt": NOW_MS - 1000,
                "history": [],
            },
            "createdAt": NOW_MS - 2 * DAY_MS,
            "updatedAt": NOW_MS - 2 * DAY_MS,
        }
    ],
}

empty = {
    "schemaVersion": 1,
    "updatedAt": NOW_MS,
    "userProgress": {
        "sessionCounter": 0,
        "streakCount": 0,
        "lastActiveDate": None,
    },
    "preferences": {
        "theme": "dark",
        "loopEnabled": True,
        "playbackRate": 1.0,
        "defaultSpeechTabMode": "rhythm",
        "geminiApiKey": "",
        "geminiModelId": "gemini-flash-latest",
        "geminiEvalModelId": "gemini-helium",
        "geminiTranscriptionModelId": "gemini-flash-lite-latest",
    },
    "dailyActivity": [],
    "loggedSlips": [],
    "ratingEvents": [],
    "hiddenClips": [],
    "clipBestScores": [],
    "clipAnalyses": [],
    "freeSpeechAnalyses": [],
    "clipTextOverrides": [],
}

(FIX_DIR / "fixture-seeded.json").write_text(json.dumps(seeded, indent=2), encoding="utf-8")
(FIX_DIR / "fixture-empty.json").write_text(json.dumps(empty, indent=2), encoding="utf-8")
print("Wrote fixtures to", FIX_DIR)
