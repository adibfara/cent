# Stage 2 — Good

**Goal:** Deliver high-value functional parity with `main` (`03a4f09`) after Stage 1 is complete — charts/sparklines, `VideoDeliveryMapView`, full AI settings & cancelable requests, 11-table Firestore sync, inline matching clips, Live Transfer workflow, Dictionary & Clipper parity, and storage decision.

**Navigation:** [Index](parity-roadmap.md) · [Stage 1 — Most Necessary](stage-1-most-necessary.md) · **Stage 2** · [Stage 3 — Low Priority](stage-3-low-priority.md)

---

## Checklist

| # | Area | Gap vs. `main` (`03a4f09`) | Target Files |
|---|---|---|---|
| 2.1 | **Interactive charts & sparklines** | Replace flat `draw_bar_strip` on Home (`British Proficiency`, `Practice Duration`) with smooth line charts + 7d dashed / 30d dotted average lines + hover tooltips; add `ScoreTrendSparkline` on Session AI card (`+13 Best 84 < 2 / 2 >`) and Library `Accents` tab (`100 / 61`); add `SCORE HISTORY` chart + timestamps + per-axis deltas (`+2`, `+3`) on `Free Speech`. | `apps/ssb_studio/views.blood`, `pkg/domain/analytics.blood` |
| 2.2 | **Wire `VideoDeliveryMapView`** | `ReferenceDeliveryMap` / `ClipReferenceMapRecord` structs exist in `pkg/domain/entities.blood` but are unwired. Add Gemini prompt/call, persistence cache, Sparkles trigger in toolbar, and linked/paused/no-link boundary UI. | `pkg/ai/`, `pkg/storage/backup.blood`, `apps/ssb_studio/main.blood`, `views.blood` |
| 2.3 | **Full AI Settings & cancelable HTTP** | Expose `model_id`, `evaluation_model_id`, `transcription_model_id` inputs + reset-to-default buttons + env/local source indicator; allow aborting in-flight HTTP jobs (and auto-cancel on clip switch or re-record); open AI Settings modal automatically on missing key and resume pending action. | `apps/ssb_studio/main.blood`, `state.blood`, `views.blood`, `pkg/media/win_media.c` |
| 2.4 | **Cloud Sync full-table parity** | `pkg/sync/firebase.blood` currently syncs root `userProgress` only (`sessionCounter`, `streakCount`, `lastActiveDate`). Expand to sync all 11 table docs, persist auth tokens across restarts, add conflict-resolution UI (`Merge` / `Local` / `Cloud`), and add loopback Google OAuth option. | `pkg/sync/firebase.blood`, `apps/ssb_studio/main.blood`, `state.blood`, `views.blood` |
| 2.5 | **Library `Slip Log` & `Accents` UX** | Show expandable inline `MATCHING PRACTICE CLIPS` with `▶ Play` on `Slip Log` cards; open `ClipPracticeCard` in a modal from `Accents` instead of navigating away. | `apps/ssb_studio/views.blood` |
| 2.6 | **Practice Card & `Live Transfer` parity** | Default tabMode (`Video` vs `Rhythm` preference), place sparkle AI Analyze beside `Record`/`Re-record` (`03a4f09`), add WAV Download/Export button; add 3-step `Drills / Live / Audit` progress bar, 6 rotating `LIVE_PROMPTS`, clickable trigger pills, and `0s / 60s` timer on `Live Transfer`. | `apps/ssb_studio/state.blood`, `views.blood` |
| 2.7 | **`Log Slip` multi-tag & post-submit preview** | Support up to 2 feature tag chips (replacing single dropdown) and display post-submit confirmation with up to 3 matching clips + playback. | `apps/ssb_studio/state.blood`, `views.blood` |
| 2.8 | **Dictionary parity** | Add inflections toggle (`filteredInflections`), frequent-word chips on empty landing, remove 25-example cap in `Show all`, add search clear `×` button and `Copy` clip button on examples. | `pkg/phonetics/corpus_index.blood`, `apps/ssb_studio/views.blood` |
| 2.9 | **Quick Clipper parity** | Add existing-video picker dropdown, auto-speaker naming, `secondaryFeats`, `listenFor` field, and live WebView2 preview with range loop + `Set Start` / `Set End` buttons. | `apps/ssb_studio/state.blood`, `views.blood` |
| 2.10 | **Defaults & preferences persistence** | Persist `duration_by_card` and `free_speech_tab_mode`; sort speakers alphabetically; align/document defaults (`theme`, `loop_enabled`, `default_speech_tab_mode`). | `apps/ssb_studio/state.blood`, `main.blood` |
| 2.11 | **SQLite decision** | Either wire the unused 13-table `SCHEMA_V1` in [migrations.blood](file:///h:/Projects/Web/accent/pkg/storage/migrations.blood) or remove the stub (`pkg/storage/lib.blood`) and standardize on atomic JSON writes. | `pkg/storage/` |

---

## Verification

### Automated Blood Tests & Finish Gate
```bash
# Inner loop (run on affected package)
wsl bash -lc "cd /mnt/h/Projects/Web/accent && ./tools/blood-wsl.sh test pkg/domain"

# Finish gate before closing Stage 2
wsl bash -lc "cd /mnt/h/Projects/Web/accent && ./tools/blood-wsl.sh test && ./tools/blood-wsl.sh check && ./tools/blood-wsl.sh lint"
wsl bash -lc "cd /mnt/h/Projects/Web/accent && ./tools/build-win.sh"
```

### UI Screenshots
Use the offscreen headless UI screenshot tool documented in [AGENTS.md](file:///h:/Projects/Web/accent/AGENTS.md) to verify updated screens and tooltips (use interactive capture / [capture_new_win32.py](file:///h:/Projects/Web/accent/parity-captures/scripts/capture_new_win32.py) only for live WebView2 checks such as item `2.9`).
