# Parity Roadmap Index: `main` (`03a4f09`) → Blood Desktop (`122e5af`)

Separated into three standalone stage plans based on the completed visual & non-visual audit ([report.md](file:///h:/Projects/Web/accent/parity-captures/report.md), [manifest.json](file:///h:/Projects/Web/accent/parity-captures/manifest.json), **60 captures: 55 paired, 4 old-only, 1 new-only, 0 blank**):

1. **[Stage 1 — Most Necessary](stage-1-most-necessary.md)** (12 items): Data loss bugs, broken core rendering/logic, count/sort mismatches, DPI/narrow-width overlap, CLS stability, secrets hygiene, `Escape` handling, and real duration tracking.
2. **[Stage 2 — Good](stage-2-good.md)** (11 items): Interactive charts & sparklines, `VideoDeliveryMapView`, full AI settings & cancelable HTTP, full 11-table Firestore sync, Library/Live Transfer/Dictionary/Clipper parity, preferences persistence, and SQLite decision.
3. **[Stage 3 — Low Priority](stage-3-low-priority.md)** (8 items): Icon & modal visual polish, embedded YouGlish in WebView2, seekable audio playback, `transcript_cli` port, live sync listener/file dialogs, accessibility metadata, narrow/mobile breakpoint, and legacy cleanup.

## Verification Note

For UI screenshot verification, use the offscreen headless screenshot tool documented in [AGENTS.md](file:///h:/Projects/Web/accent/AGENTS.md) (instead of slow interactive/Win32 capture), falling back to interactive capture / [capture_new_win32.py](file:///h:/Projects/Web/accent/parity-captures/scripts/capture_new_win32.py) only for live WebView2 checks.

- **Mobile capture baseline:** `main` (`03a4f09`) was captured at `390 × 844` ([09-shell-mobile-viewport.png](file:///h:/Projects/Web/accent/parity-captures/side-by-side/09-shell-mobile-viewport.png)); Blood is fixed desktop (`1160 × 820` DIPs).
