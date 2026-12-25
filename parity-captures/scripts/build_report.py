"""Combine old (main) and new (Blood) screenshots into side-by-side composites + manifest + report."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OLD_DIR = ROOT / "old"
NEW_DIR = ROOT / "new"
SBS_DIR = ROOT / "side-by-side"
SBS_DIR.mkdir(parents=True, exist_ok=True)


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for cand in (
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ):
        if Path(cand).exists():
            return ImageFont.truetype(cand, size)
    return ImageFont.load_default()


FONT_TITLE = load_font(17)
FONT_SUB = load_font(13)


def make_placeholder(w: int, h: int, label: str) -> Image.Image:
    im = Image.new("RGB", (w, h), (24, 26, 30))
    d = ImageDraw.Draw(im)
    d.rectangle([16, 16, w - 16, h - 16], outline=(70, 74, 82), width=2)
    bbox = d.textbbox((0, 0), label, font=FONT_TITLE)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text(((w - tw) // 2, (h - th) // 2), label, fill=(170, 174, 180), font=FONT_TITLE)
    return im


def img_stats(path: Path) -> dict:
    im = Image.open(path).convert("RGB")
    arr = np.asarray(im, dtype=np.float32)
    return {
        "width": im.width,
        "height": im.height,
        "bytes": path.stat().st_size,
        "std": round(float(arr.std()), 2),
        "mean": round(float(arr.mean()), 2),
        "is_blank": float(arr.std()) < 4.0,
    }


def make_composite(slug: str, old_p: Path | None, new_p: Path | None) -> tuple[str, float | None]:
    old_im = Image.open(old_p).convert("RGB") if old_p else None
    new_im = Image.open(new_p).convert("RGB") if new_p else None

    target_h = max(old_im.height if old_im else 820, new_im.height if new_im else 820)
    left_w = old_im.width if old_im else 1160
    right_w = new_im.width if new_im else 1160

    diff_pct: float | None = None
    if old_im and new_im and old_im.size == new_im.size:
        a = np.asarray(old_im, dtype=np.int16)
        b = np.asarray(new_im, dtype=np.int16)
        changed = np.any(np.abs(a - b) > 12, axis=2)
        diff_pct = round(float(changed.mean() * 100.0), 1)

    gap = 16
    hdr_h = 46
    canvas_w = left_w + gap + right_w
    canvas_h = hdr_h + target_h
    canvas = Image.new("RGB", (canvas_w, canvas_h), (14, 15, 18))
    d = ImageDraw.Draw(canvas)

    badge = f" · pixel diff {diff_pct:.1f}%" if diff_pct is not None else ""
    d.text((16, 12), f"{slug}{badge}", fill=(240, 238, 232), font=FONT_TITLE)
    d.text((left_w - 230, 15), "OLD · main (03a4f09)", fill=(224, 154, 108), font=FONT_SUB)
    d.text((left_w + gap + 12, 15), "NEW · Blood (122e5af)", fill=(96, 198, 174), font=FONT_SUB)

    if old_im:
        canvas.paste(old_im, (0, hdr_h))
    else:
        canvas.paste(make_placeholder(left_w, target_h, "NOT IN OLD (main)"), (0, hdr_h))

    if new_im:
        canvas.paste(new_im, (left_w + gap, hdr_h))
    else:
        canvas.paste(make_placeholder(right_w, target_h, "NOT IN NEW (Blood) / NOT CAPTURED"), (left_w + gap, hdr_h))

    out_path = SBS_DIR / f"{slug}.png"
    canvas.save(out_path, optimize=True)
    return str(out_path.relative_to(ROOT)).replace("\\", "/"), diff_pct


def main():
    old_files = {p.stem: p for p in OLD_DIR.glob("*.png") if not p.stem.startswith("_")}
    new_files = {p.stem: p for p in NEW_DIR.glob("*.png") if not p.stem.startswith("_")}
    all_slugs = sorted(set(old_files) | set(new_files))

    old_log = {}
    if (OLD_DIR / "_log.json").exists():
        for entry in json.loads((OLD_DIR / "_log.json").read_text(encoding="utf-8")):
            old_log[entry["slug"]] = entry.get("note", "")

    new_log = {}
    if (NEW_DIR / "_log.json").exists():
        for entry in json.loads((NEW_DIR / "_log.json").read_text(encoding="utf-8")):
            new_log[entry["slug"]] = entry.get("note", "")

    entries = []
    for slug in all_slugs:
        op = old_files.get(slug)
        np_ = new_files.get(slug)
        status = "paired" if (op and np_) else ("old-only" if op else "new-only")
        sbs_rel, diff_pct = make_composite(slug, op, np_)
        entries.append({
            "slug": slug,
            "status": status,
            "diff_pct": diff_pct,
            "old": img_stats(op) if op else None,
            "new": img_stats(np_) if np_ else None,
            "old_note": old_log.get(slug, ""),
            "new_note": new_log.get(slug, ""),
            "side_by_side": sbs_rel,
        })

    manifest = {
        "old_commit": "03a4f09 (main)",
        "new_commit": "122e5af (migrate/blood-desktop)",
        "logical_viewport": "1160x820",
        "counts": {
            "total": len(entries),
            "paired": sum(1 for e in entries if e["status"] == "paired"),
            "old_only": sum(1 for e in entries if e["status"] == "old-only"),
            "new_only": sum(1 for e in entries if e["status"] == "new-only"),
            "blank_old": sum(1 for e in entries if e["old"] and e["old"]["is_blank"]),
            "blank_new": sum(1 for e in entries if e["new"] and e["new"]["is_blank"]),
        },
        "entries": entries,
    }
    (ROOT / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    # Build Markdown parity report
    lines = [
        "# Visual & Non-Visual Parity Report: `main` vs `migrate/blood-desktop`",
        "",
        f"- **Old app (`main`):** commit `03a4f09` (Vite / React 19 / Dexie / Firebase)",
        f"- **New app (`migrate/blood-desktop`):** commit `122e5af` (`target/ssb-studio.exe`, captured at 150% DPI = `1740x1230` physical → downsampled to `1160x820` logical DIPs)",
        f"- **Summary:** `{manifest['counts']['paired']}` paired · `{manifest['counts']['old_only']}` old-only · `{manifest['counts']['new_only']}` new-only · `{manifest['counts']['blank_old']}` blank old · `{manifest['counts']['blank_new']}` blank new",
        "",
        "## Visual Screenshot Pairs",
        "",
        "| Slug | Status | Diff % | Side-by-Side | Old Note | New Note |",
        "|---|---|---:|---|---|---|",
    ]
    for e in entries:
        dp = f"{e['diff_pct']:.1f}%" if e["diff_pct"] is not None else "—"
        on = e["old_note"].replace("|", "/")
        nn = e["new_note"].replace("|", "/")
        lines.append(f"| `{e['slug']}` | {e['status']} | {dp} | [{e['slug']}.png]({e['side_by_side']}) | {on} | {nn} |")

    lines.extend([
        "",
        "## Additional Differences Discovered During Capture (Not Previously Listed)",
        "",
        "1. **Custom clips are NOT persisted across restarts in Blood:** `pkg/storage/backup.blood` (`export_snapshot_json` / `import_snapshot_json`) does **not** serialize custom `videoClips`. Any clip saved via Quick Clipper vanishes after restarting `ssb-studio.exe`.",
        "2. **Queued slip counter semantics differ:** `main` sums `slip.count` (`3 + 2 = 5 slips`); Blood counts slip rows (`2 queued slips`, `+ Log Slip (2)`, `Slip Buster (2)`).",
        "3. **DPI / narrow-window header overlap in Blood:** When `ssb-studio.exe`'s client area is smaller than `1160` logical DIPs (e.g. `1160×820` physical pixels at 150% Windows DPI = `773×547` DIPs), `Library` overlaps `Clipper` and `+ Log Slip` clips off the right edge with no wrapping or horizontal scroll.",
        "4. **Minor UI copy & layout diffs:**",
        "   - Blood Home shows `\"3 AI analysis recorded\"` (singular typo) vs `\"3 AI analyses recorded\"` in `main`.",
        "   - Blood Avg AI pill shows `\"Avg AI: 81/100\"` (includes hidden clips, omits analyzed count) vs `\"Avg 81/100 · 2 analyzed\"` in `main` (excludes hidden clips).",
        "   - `main` (`03a4f09`) places the icon-only sparkle AI Analyze button right beside `Record`/`Re-record` and adds a Recording Download button next to `0:00 / 0:00`.",
        "   - `main` wraps the 28d heatmap beneath the streak pills at `max-w-3xl`; Blood keeps it on one horizontal row.",
        "   - `main` nav label says `Library & Progress`; Blood says `Library`.",
        "",
        "## Full Non-Visual Differences Catalog",
        "",
        "| Category | Old App (`main` / `03a4f09`) | New Blood App (`migrate/blood-desktop` / `122e5af`) |",
        "|---|---|---|",
        "| **Storage engine** | IndexedDB via Dexie v7 (12 stores) + `localStorage` prefs | Single auto-saved JSON `%APPDATA%\\CentAccentTrainer\\ssb-studio-data.json` (SQLite `SCHEMA_V1` in `migrations.blood` is unused) |",
        "| **Audio persistence** | `AudioRecording` Blobs stored in IndexedDB across sessions | No `AudioRecording` entity/table; overwrites single `last-take.wav` on disk |",
        "| **Defaults** | `theme: 'light'`, `loopEnabled: false`, clip tabMode: `'video'` | `dark_mode: true`, `loop_enabled: true`, clip tabMode: `.Rhythm` |",
        "| **Auto-save** | Immediate per-action Dexie transactions | Allowlist `should_auto_save(msg)` (`SetDurationByCard`, `SetFreeSpeechTabMode`, `SetActiveLens` not saved) |",
        "| **Cloud Auth & Sync** | Google OAuth popup, real-time `onSnapshot`, **11 synced tables** + audio blobs (`≤700 KB`), conflict merge modal, persisted session | Email/Password + manual refresh-token REST; syncs **root `userProgress` only** (`sessionCounter`, `streakCount`, `lastActiveDate`); no real-time listener; no conflict dialog; in-memory tokens only |",
        "| **Video Embed** | YouTube IFrame API with stall/first-play retry (`478b7b4`) | WebView2 child HWND + loopback HTTP server; auto-hides on modal/dropdown or scroll out of bounds |",
        "| **Mic & Playback** | Browser `MediaRecorder` (WebM/Opus) + HTML `<audio>` seek/scrub + Download | Win32 `waveIn*` 16 kHz mono PCM WAV + `PlaySoundA` (no seek, no download) |",
        "| **YouGlish** | Embedded live JS widget w/ play/pause/prev/next/speed | Static card launching external browser |",
        "| **AI HTTP & Models** | `fetch` + `AbortController`, parallel cancelable requests, masked key input + model/eval model inputs + reset buttons | Single global `http_job_id` slot via `curl.exe` background thread, no cancel button, unmasked plain API key input, no model UI inputs |",
        "| **Video Delivery Map** | Gemini-generated `ReferenceDeliveryMap` cached in Dexie | Structs exist in `pkg/domain/entities.blood`, not wired in `apps/ssb_studio` |",
        "| **Live Transfer / Audit** | 6 rotating `LIVE_PROMPTS` + trigger pills; Audit loads *previous* session's unaudited recording + per-feature ratings + inline slip flag | Hardcoded single prompt; Audit plays current `last-take.wav` only; no per-feature self-check ratings or inline slip flag |",
        "| **Duration Tracking** | Tracks elapsed `sessionStartedAt` | `RateCurrent` hardcodes `duration_sec = 15`; new daily rows start with `active_seconds: 0` |",
        "| **Dictionary** | Inflections toggle, frequent words chips, unlimited Show all, Copy button | Exact matches only, `\"world\"` preselected, Show all capped at 25, no Copy button |",
        "| **Clipper** | Video selector, auto-speaker, live preview/loop/Set Start/End, `secondaryFeats`, `listenFor` | Form-only (URL/speaker/start/end/transcript/single feature); edit mode keeps `\"Save Clip to Vault\"` label & lacks Cancel button |",
        "| **Transcript CLI** | Full TS pipeline (`process-transcripts.ts`, `ipa-dictionary.ts`, `phonetic-rules.ts`) + `build-ssb-lexicon.py` + `transcript-to-json.html` | `apps/transcript_cli` only prints file/clip/segment counts |",
        "| **Charts** | Smooth SVG spline charts with 7d/30d reference lines + hover tooltips + `ScoreTrendSparkline` | Static vertical bar strips (`draw_bar_strip`), no reference lines, no tooltips, no sparkline |",
        "| **A11y / Keys / Responsive** | Semantic HTML/ARIA, `Escape` closes modals/menus/guide, mobile bottom nav | Custom `ui.View` (no ARIA), click-backdrop dismiss, fixed desktop layout (`1160×820`) + 26px footer status bar |",
        "| **Secrets & Staging** | `localStorage` API key separate from Firestore; masked input | Plaintext `gemini_api_key` in JSON + exports; `http-hdr.txt`/`http-body.json`/`http-out.json` left on disk in `%APPDATA%\\CentAccentTrainer`; repo root also had leftover `ssb-gemini-*.txt/json` |",
        "",
    ])

    (ROOT / "report.md").write_text("\n".join(lines), encoding="utf-8")
    print("Built report:", manifest["counts"])


if __name__ == "__main__":
    main()
