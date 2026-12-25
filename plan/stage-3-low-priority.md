# Stage 3 — Low Priority

**Goal:** Polish visual details/icons, optionally embed YouGlish in WebView2, upgrade audio playback to support scrubbing, port the transcript ingestion CLI, and clean up dead/legacy code once Stages 1–2 are complete.

**Navigation:** [Index](parity-roadmap.md) · [Stage 1 — Most Necessary](stage-1-most-necessary.md) · [Stage 2 — Good](stage-2-good.md) · **Stage 3**

---

## Checklist

| # | Area | Item | Notes |
|---|---|---|---|
| 3.1 | **Visual & icon polish** | Add icons to nav links/toolbar/buttons/delete actions; match `Library & Progress` nav label; align modal styling (blurred backdrop, subtitles, field labels, orange `Queue Slip` CTA alignment); align `28d` heatmap wrap & header `[Sparkles \| ? \| Pencil]` tray; decide whether to keep top-level `AI` button or embed inside Sync modal; add crisp scrollbar track styling. | Compare via headless `shot` pairs against `parity-captures/old/*.png`. |
| 3.2 | **Embedded YouGlish widget** | Render live YouGlish UK widget inside a WebView2 view instead of opening the external browser. | Requires WebView2 interactive verification (`capture_new_win32.py`). |
| 3.3 | **Seekable audio playback** | Replace Win32 `PlaySoundA` with a seekable backend (e.g., Media Foundation / WASAPI) so takes can be scrubbed like HTML `<audio>`. | Currently `Play`/`Stop` only. |
| 3.4 | **`apps/transcript_cli` full port** | Port `scripts/process-transcripts.ts`, `clip-selector.ts`, `ipa-dictionary.ts`, `phonetic-rules.ts`, and `build-ssb-lexicon.py` (currently `transcript_cli` only prints file/clip/segment counts); decide fate of `transcript-to-json.html`. | Only needed when ingesting new videos natively without Node. |
| 3.5 | **Live Firestore listener & file dialogs** | Add polling/realtime sync listener + native Windows Save/Open file dialog for `Export JSON` / `Import JSON`. | Currently manual `Pull`/`Sync` and fixed `backup_path`. |
| 3.6 | **Accessibility / keyboard focus** | Add focus rings, tab order, and UIA/ARIA metadata when supported by `pkg/ui`. | `main` has semantic HTML/ARIA. |
| 3.7 | **Narrow / mobile layout** | Add responsive breakpoint for narrow panes if ever needed; optionally fix `main`'s `+ Log Slip` right-edge clipping at `390px` (`09-shell-mobile-viewport.png`) if keeping web alive. | Desktop-only target today. |
| 3.8 | **Dead/legacy cleanup** | Remove or wire unreachable `ModalKind.Backup`; decide whether to delete untracked web artifacts (`dist/`, `node_modules/`, `tsconfig.app.tsbuildinfo`) once parity is reached; audit `curl.exe` command-line quoting in `win_media.c` against untrusted URLs. | Run after web parity sign-off. |

---

## Verification

### Automated Blood Tests & Finish Gate
```bash
wsl bash -lc "cd /mnt/h/Projects/Web/accent && ./tools/blood-wsl.sh test && ./tools/blood-wsl.sh check && ./tools/blood-wsl.sh lint"
wsl bash -lc "cd /mnt/h/Projects/Web/accent && ./tools/build-win.sh"
```

### UI Screenshots
Use the offscreen headless UI screenshot tool documented in [AGENTS.md](file:///h:/Projects/Web/accent/AGENTS.md) to verify visual polish and themes (use interactive capture / [capture_new_win32.py](file:///h:/Projects/Web/accent/parity-captures/scripts/capture_new_win32.py) only for live WebView2 checks such as item `3.2`).
