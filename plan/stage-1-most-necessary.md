# Stage 1 — Most Necessary

**Goal:** Fix data loss, broken core rendering/logic, count & sort mismatches, DPI/narrow-window overlap, CLS shifts, exposed secrets, `Escape` dismissal, and hardcoded duration tracking before adding new features.

**Navigation:** [Index](parity-roadmap.md) · **Stage 1** · [Stage 2 — Good](stage-2-good.md) · [Stage 3 — Low Priority](stage-3-low-priority.md)

---

## Checklist

| # | Area | Issue Verified in Audit | Target Files | Acceptance Check |
|---|---|---|---|---|
| 1.1 | **Data loss: Custom clips** | `export_snapshot_json` / `import_snapshot_json` omit custom `videoClips` — clips added in Quick Clipper vanish on restart. Also confirm/persist custom `clip_srs` state. | `pkg/storage/backup.blood`, `apps/ssb_studio/main.blood` | Round-trip test in `storage_tests.blood` + restart check preserves custom clips. |
| 1.2 | **Speech Tab word gaps** | Terracotta stress boxes insert wide padding gaps inside words (`med ium`, `A mong`, `fam ously`, `or gan ic`, `in stead`, `me chan ical`, `en tities`) in `21-session-card-slip-badge.png`. | `apps/ssb_studio/views.blood` (`draw_speech_tab_rich`) | Headless `shot` in `Rhythm` mode shows continuous words with no internal gap splits. |
| 1.3 | **Missing speaker-feature underlines** | `draw_session` passes `active_words: []` to `draw_speech_tab_rich`, so teal underlines never render even though the legend reads `"— Speaker feature"`. | `apps/ssb_studio/views.blood`, `pkg/phonetics/speech_tab.blood` | Headless `shot` of `0m60QbT85Tc_162_169` underlines `real-world`, `social`, `Werewolf`. |
| 1.4 | **Queued slip counter mismatch** | `main` sums `slip.count` (`5 slips` / `Slip Buster (5)` / `world 3 slips`); Blood counts rows (`2` / `1`). | `apps/ssb_studio/state.blood` (`queued_slip_count`), `views.blood` | Home, header `+ Log Slip`, `Slip Buster`, Dictionary, and Library `Slip Log` badge match `5` on `fixture-seeded.json`. |
| 1.5 | **Slip Log clip count & sort order** | Blood shows `world` (`11 clips`) above `actually` (`3 clips`); `main` sorts newest-first (`actually` above `world`) and counts `36` / `22` clips (verify exact matching logic: corpus/substring/word-boundary). | `apps/ssb_studio/views.blood`, `pkg/phonetics/corpus_index.blood` | Unit test + headless `shot` on Library `Slip Log` matches `main` ordering and counts. |
| 1.6 | **Header overlap / DPI narrow width** | Below `1160` logical DIPs (e.g., `1160×820` physical px at 150% DPI = `773×547` DIPs), `Library` overlaps `Clipper` and `+ Log Slip` clips off the right edge. | `apps/ssb_studio/views.blood` (`draw_header`) | Headless `resize 900 700; dump_ui; shot` confirms zero overlapping rects and fixed single-line height (`AGENTS.md` CLS rules). |
| 1.7 | **CLS: `Slip: <word>` badge & state stability** | `Slip: world` pill pushes the WebView2 slot downward on slip cards (`21-session-card-slip-badge.png`). Also audit `Record`↔`Stop`, `Play`↔`Pause`, `Edit`↔`Save` fixed dimensions and reserved status slots per `AGENTS.md`. | `apps/ssb_studio/views.blood` | Headless `dump_ui` compares `vid_slot.y` on slip vs non-slip card (`Δy == 0`). |
| 1.8 | **Persistent `AudioRecording` & real `Delayed Audit`** | Blood has no `AudioRecording` table; it overwrites a single `last-take.wav` and lacks per-feature self-check ratings + inline slip flagging inside Audit. | `pkg/domain/entities.blood`, `pkg/storage/backup.blood`, `apps/ssb_studio/state.blood`, `views.blood` | Audit loads previous session's recording, supports inline slip flag + `clean/shaky/slipped` ratings persisted to `rating_events`. |
| 1.9 | **Stale status & copy bugs** | Footer stays `"Drills complete — live transfer."` on Audit (`25`); Home reads `"3 AI analysis recorded"` (singular typo); `Avg AI` includes hidden clips and omits `"· N analyzed"`; `Clipper` edit mode keeps `"Save Clip to Vault"` and lacks Cancel. | `apps/ssb_studio/state.blood`, `views.blood` | Unit tests + headless `shot` verify Audit status, pluralization, hidden-clip exclusion, and Clipper edit Cancel/label. |
| 1.10 | **Secrets & staging file hygiene** | `gemini_api_key` is unmasked in UI, stored plaintext in `ssb-studio-data.json` and exported in JSON backups; `http-hdr.txt` / `http-body.json` / `http-prompt.txt` / `http-out.json` persist on disk in `%APPDATA%` after requests finish; repo root has leftover `ssb-gemini-*.txt/json` and `ssb-last-take.wav`. | `apps/ssb_studio/main.blood`, `views.blood`, `pkg/storage/backup.blood` | Mask API key input (with toggle), exclude key from JSON export by default (opt-in flag), delete HTTP temp files after `poll_async_http`, clean repo root. |
| 1.11 | **Keyboard `Escape` & modal close hygiene** | `Escape` should close modals, dropdowns, and pinned reading guide; `Log Slip` modal needs `×` close button and clean focus/reset. | `apps/ssb_studio/main.blood`, `views.blood` | Headless `key escape` tests dismiss every modal/dropdown/guide cleanly. |
| 1.12 | **Real duration tracking** | `RateCurrent` hardcodes `duration_sec = 15`; new daily rows start with `active_seconds: 0`. | `apps/ssb_studio/state.blood` | Track elapsed time per card/session and persist accurate `duration_sec` and `active_seconds`. |

---

## Verification

### Automated Blood Tests & Finish Gate
```bash
# Inner loop (run on affected package)
wsl bash -lc "cd /mnt/h/Projects/Web/accent && ./tools/blood-wsl.sh test pkg/storage"

# Finish gate before closing Stage 1
wsl bash -lc "cd /mnt/h/Projects/Web/accent && ./tools/blood-wsl.sh test && ./tools/blood-wsl.sh check && ./tools/blood-wsl.sh lint"
wsl bash -lc "cd /mnt/h/Projects/Web/accent && ./tools/build-win.sh"
```

### UI Screenshots
Use the offscreen headless UI screenshot tool documented in [AGENTS.md](file:///h:/Projects/Web/accent/AGENTS.md) to verify UI fixes and CLS/layout checks (use interactive capture / [capture_new_win32.py](file:///h:/Projects/Web/accent/parity-captures/scripts/capture_new_win32.py) only for live WebView2 video checks).
