# Visual & Non-Visual Parity Report: `main` vs `migrate/blood-desktop`

- **Old app (`main`):** commit `03a4f09` (Vite / React 19 / Dexie / Firebase)
- **New app (`migrate/blood-desktop`):** commit `122e5af` (`target/ssb-studio.exe`, captured at 150% DPI = `1740x1230` physical → downsampled to `1160x820` logical DIPs)
- **Summary:** `55` paired · `4` old-only · `1` new-only · `0` blank old · `0` blank new

## Visual Screenshot Pairs

| Slug | Status | Diff % | Side-by-Side | Old Note | New Note |
|---|---|---:|---|---|---|
| `01-home-default-fresh` | paired | 99.8% | [01-home-default-fresh.png](side-by-side/01-home-default-fresh.png) | Fresh profile (defaults to Light theme) | 1740x1230->1160x820 (scale=1.50) · Fresh profile (defaults to Dark theme) |
| `02-home-seeded-dark` | paired | 22.0% | [02-home-seeded-dark.png](side-by-side/02-home-seeded-dark.png) | Seeded Home (Dark mode) | 1740x1230->1160x820 (scale=1.50) · Seeded Home (Dark mode) |
| `03-home-seeded-light` | paired | 27.2% | [03-home-seeded-light.png](side-by-side/03-home-seeded-light.png) | Seeded Home (Light mode) | 1740x1230->1160x820 (scale=1.50) · Seeded Home (Light mode) |
| `04-home-5m-express` | paired | 21.6% | [04-home-5m-express.png](side-by-side/04-home-5m-express.png) | Switched to 5m Express mode | 1740x1230->1160x820 (scale=1.50) · Switched to 5m Express mode |
| `05-home-dropdown-feature` | paired | 22.9% | [05-home-dropdown-feature.png](side-by-side/05-home-dropdown-feature.png) | Quick Focused Practice filter controls (native <select>) | 1740x1230->1160x820 (scale=1.50) · Overlay dropdown for feature filter |
| `06-home-dropdown-speaker` | paired | 24.3% | [06-home-dropdown-speaker.png](side-by-side/06-home-dropdown-speaker.png) | Speaker filter <select> (alphabetical sort) | 1740x1230->1160x820 (scale=1.50) · Overlay dropdown for speaker filter |
| `07-home-duration-by-card` | paired | 16.6% | [07-home-duration-by-card.png](side-by-side/07-home-duration-by-card.png) | Practice Duration toggled to By Card | 1740x1230->1160x820 (scale=1.50) · Practice Duration scrolled view |
| `08-home-chart-hover-tooltip` | old-only | — | [08-home-chart-hover-tooltip.png](side-by-side/08-home-chart-hover-tooltip.png) | Hover tooltip on SVG chart |  |
| `09-shell-mobile-viewport` | old-only | — | [09-shell-mobile-viewport.png](side-by-side/09-shell-mobile-viewport.png) | Mobile responsive layout with bottom nav |  |
| `10-session-card-default` | paired | 33.0% | [10-session-card-default.png](side-by-side/10-session-card-default.png) | Default Practice Card (Video tabMode default in main) | 1740x1230->1160x820 (scale=1.50) · Practice Card default (Rhythm + WebView2) |
| `11-session-card-mode-video` | paired | 33.0% | [11-session-card-mode-video.png](side-by-side/11-session-card-mode-video.png) | Video tab mode | 1740x1230->1160x820 (scale=1.50) · Video tab mode |
| `12-session-card-mode-plain` | paired | 31.9% | [12-session-card-mode-plain.png](side-by-side/12-session-card-mode-plain.png) | Plain tab mode | 1740x1230->1160x820 (scale=1.50) · Plain tab mode |
| `13-session-card-mode-cues` | paired | 34.2% | [13-session-card-mode-cues.png](side-by-side/13-session-card-mode-cues.png) | Cues tab mode | 1740x1230->1160x820 (scale=1.50) · Cues tab mode |
| `14-session-card-mode-rhythm` | paired | 34.2% | [14-session-card-mode-rhythm.png](side-by-side/14-session-card-mode-rhythm.png) | Rhythm tab mode | 1740x1230->1160x820 (scale=1.50) · Rhythm tab mode |
| `15-session-card-transport-state` | paired | 32.1% | [15-session-card-transport-state.png](side-by-side/15-session-card-transport-state.png) | Speed 0.75x + loop toggled | 1740x1230->1160x820 (scale=1.50) · Speed 0.75x + loop toggled |
| `16-session-card-copy-feedback` | paired | 32.1% | [16-session-card-copy-feedback.png](side-by-side/16-session-card-copy-feedback.png) | Copy button pressed state | 1740x1230->1160x820 (scale=1.50) · Copy clip link feedback |
| `17-session-card-guide-open` | paired | 32.2% | [17-session-card-guide-open.png](side-by-side/17-session-card-guide-open.png) | Reading Guide popover open | 1740x1230->1160x820 (scale=1.50) · Reading Guide popover pinned |
| `18-session-card-edit-transcript` | paired | 31.0% | [18-session-card-edit-transcript.png](side-by-side/18-session-card-edit-transcript.png) | Inline transcript editor open | 1740x1230->1160x820 (scale=1.50) · Inline transcript editor |
| `19-session-card-menu` | paired | 32.4% | [19-session-card-menu.png](side-by-side/19-session-card-menu.png) | Card actions menu open | 1740x1230->1160x820 (scale=1.50) · Card actions menu overlay |
| `20-session-card-ai-analysis` | paired | 29.8% | [20-session-card-ai-analysis.png](side-by-side/20-session-card-ai-analysis.png) | Seeded 4-axis AI analysis panel + sparkline | 1740x1230->1160x820 (scale=1.50) · Seeded 4-axis AI analysis panel |
| `21-session-card-slip-badge` | paired | 36.5% | [21-session-card-slip-badge.png](side-by-side/21-session-card-slip-badge.png) | Slip Buster queue card with slip badge | 1740x1230->1160x820 (scale=1.50) · Slip Buster card with slip badge |
| `22-session-word-popover` | paired | 35.5% | [22-session-word-popover.png](side-by-side/22-session-word-popover.png) | WordQuickPopover open | 1740x1230->1160x820 (scale=1.50) · WordQuickPopover modal |
| `23-session-card-graded-next` | paired | 31.3% | [23-session-card-graded-next.png](side-by-side/23-session-card-graded-next.png) | After rating Clean (advanced to Card 2) | 1740x1230->1160x820 (scale=1.50) · After rating Clean (advanced card) |
| `24-session-live-transfer` | paired | 7.0% | [24-session-live-transfer.png](side-by-side/24-session-live-transfer.png) | 60s Live Transfer step |  |
| `25-session-delayed-audit` | paired | 15.5% | [25-session-delayed-audit.png](side-by-side/25-session-delayed-audit.png) | Delayed Audit with previous-session WAV recording |  |
| `26-session-summary-standard` | paired | 5.6% | [26-session-summary-standard.png](side-by-side/26-session-summary-standard.png) | Standard session summary |  |
| `27-session-summary-single-sprint` | paired | 5.3% | [27-session-summary-single-sprint.png](side-by-side/27-session-summary-single-sprint.png) | 1-Card Sprint summary with Next Card | 1740x1230->1160x820 (scale=1.50) · 1-Card Sprint summary with Next Card |
| `30-dictionary-default` | paired | 99.8% | [30-dictionary-default.png](side-by-side/30-dictionary-default.png) | Default Dictionary landing (frequent words) | 1740x1230->1160x820 (scale=1.50) · Default Dictionary (pre-selects 'world') |
| `31-dictionary-suggest-dropdown` | paired | 12.2% | [31-dictionary-suggest-dropdown.png](side-by-side/31-dictionary-suggest-dropdown.png) | Autocomplete suggestion dropdown for "wat" | 1740x1230->1160x820 (scale=1.50) · Dictionary autocomplete for 'wat' |
| `32-dictionary-lookup-world` | paired | 30.3% | [32-dictionary-lookup-world.png](side-by-side/32-dictionary-lookup-world.png) | Dictionary entry for "world" | 1740x1230->1160x820 (scale=1.50) · Dictionary entry for 'world' |
| `33-dictionary-youglish` | paired | 33.6% | [33-dictionary-youglish.png](side-by-side/33-dictionary-youglish.png) | Embedded YouGlish UK widget section | 1740x1230->1160x820 (scale=1.50) · YouGlish UK static card |
| `34-dictionary-speaker-filter` | paired | 32.0% | [34-dictionary-speaker-filter.png](side-by-side/34-dictionary-speaker-filter.png) | Spoken examples + speaker filter | 1740x1230->1160x820 (scale=1.50) · Spoken examples + speaker filter |
| `35-dictionary-show-all` | old-only | — | [35-dictionary-show-all.png](side-by-side/35-dictionary-show-all.png) | Expanded spoken examples list |  |
| `36-dictionary-missing-word` | old-only | — | [36-dictionary-missing-word.png](side-by-side/36-dictionary-missing-word.png) | Nonexistent word lookup state |  |
| `40-freespeech-empty` | paired | 99.8% | [40-freespeech-empty.png](side-by-side/40-freespeech-empty.png) | Empty Free Speech history | 1740x1230->1160x820 (scale=1.50) · Empty Free Speech history |
| `41-freespeech-random-prompt` | paired | 22.0% | [41-freespeech-random-prompt.png](side-by-side/41-freespeech-random-prompt.png) | Random sentence prompt loaded | 1740x1230->1160x820 (scale=1.50) · Random sentence loaded |
| `42-freespeech-mode-cues` | paired | 22.1% | [42-freespeech-mode-cues.png](side-by-side/42-freespeech-mode-cues.png) | Free Speech preview in Full Cues mode | 1740x1230->1160x820 (scale=1.50) · Free Speech preview Full Cues |
| `43-freespeech-mode-plain` | paired | 22.1% | [43-freespeech-mode-plain.png](side-by-side/43-freespeech-mode-plain.png) | Free Speech preview in Plain mode | 1740x1230->1160x820 (scale=1.50) · Free Speech preview Plain |
| `44-freespeech-guide-open` | paired | 20.8% | [44-freespeech-guide-open.png](side-by-side/44-freespeech-guide-open.png) | Free Speech guide popover | 1740x1230->1160x820 (scale=1.50) · Free Speech guide popover |
| `45-freespeech-history-seeded` | paired | 19.8% | [45-freespeech-history-seeded.png](side-by-side/45-freespeech-history-seeded.png) | Seeded Free Speech 5-axis history + ScoreTrendChart | 1740x1230->1160x820 (scale=1.50) · Seeded Free Speech 5-axis history |
| `46-freespeech-history-nav` | paired | 20.3% | [46-freespeech-history-nav.png](side-by-side/46-freespeech-history-nav.png) | Cycled to older Free Speech attempt | 1740x1230->1160x820 (scale=1.50) · Cycled to older Free Speech attempt |
| `50-library-clips-all` | paired | 17.1% | [50-library-clips-all.png](side-by-side/50-library-clips-all.png) | Library default Clips tab (All Clips) | 1740x1230->1160x820 (scale=1.50) · Library default Clips tab (All Clips) |
| `51-library-clips-search` | paired | 14.4% | [51-library-clips-search.png](side-by-side/51-library-clips-search.png) | Filtered clips by query "medium" | 1740x1230->1160x820 (scale=1.50) · Filtered clips by query 'medium' |
| `52-library-clips-filter-dropdown` | paired | 23.6% | [52-library-clips-filter-dropdown.png](side-by-side/52-library-clips-filter-dropdown.png) | Library filter bar (native <select>) | 1740x1230->1160x820 (scale=1.50) · Library speaker filter overlay |
| `53-library-clips-custom` | paired | 10.0% | [53-library-clips-custom.png](side-by-side/53-library-clips-custom.png) | Custom Clips scope | 1740x1230->1160x820 (scale=1.50) · Library Custom Clips scope |
| `54-library-clips-hidden` | paired | 10.5% | [54-library-clips-hidden.png](side-by-side/54-library-clips-hidden.png) | Hidden Clips scope | 1740x1230->1160x820 (scale=1.50) · Library Hidden Clips scope |
| `55-library-accents-tab` | paired | 11.0% | [55-library-accents-tab.png](side-by-side/55-library-accents-tab.png) | Accents tab with ScoreTrendSparkline | 1740x1230->1160x820 (scale=1.50) · Library Accents tab (no sparkline) |
| `56-library-accents-practice-modal` | paired | 44.5% | [56-library-accents-practice-modal.png](side-by-side/56-library-accents-practice-modal.png) | Inline ClipPracticeCard modal in Accents tab | 1740x1230->1160x820 (scale=1.50) · Navigates to Session (no modal in Blood) |
| `57-library-slips-tab` | paired | 14.1% | [57-library-slips-tab.png](side-by-side/57-library-slips-tab.png) | Slip Log tab (queued + mastered) | 1740x1230->1160x820 (scale=1.50) · Library Slip Log tab |
| `58-library-progress-tab` | paired | 15.3% | [58-library-progress-tab.png](side-by-side/58-library-progress-tab.png) | Feature Progress Drill vs Live matrix | 1740x1230->1160x820 (scale=1.50) · Library Feature Progress matrix |
| `59-library-minimal-pairs-open` | paired | 15.2% | [59-library-minimal-pairs-open.png](side-by-side/59-library-minimal-pairs-open.png) | Expanded Minimal Pairs Quick Reference | 1740x1230->1160x820 (scale=1.50) · Minimal Pairs expanded |
| `60-clipper-empty` | paired | 99.9% | [60-clipper-empty.png](side-by-side/60-clipper-empty.png) | Empty Quick Clipper | 1740x1230->1160x820 (scale=1.50) · Empty Quick Clipper |
| `61-clipper-prefilled-from-dict` | paired | 32.3% | [61-clipper-prefilled-from-dict.png](side-by-side/61-clipper-prefilled-from-dict.png) | Clipper prefilled from Dictionary example |  |
| `62-clipper-edit-custom` | paired | 34.3% | [62-clipper-edit-custom.png](side-by-side/62-clipper-edit-custom.png) | Clipper editing custom clip |  |
| `63-clipper-feature-dropdown` | paired | 32.3% | [63-clipper-feature-dropdown.png](side-by-side/63-clipper-feature-dropdown.png) | Clipper primary & secondary feature controls | 1740x1230->1160x820 (scale=1.50) · Clipper feature dropdown overlay |
| `70-modal-log-slip` | paired | 16.5% | [70-modal-log-slip.png](side-by-side/70-modal-log-slip.png) | Log Slip modal open | 1740x1230->1160x820 (scale=1.50) · Log Slip modal open |
| `71-modal-log-slip-feature-dropdown` | new-only | — | [71-modal-log-slip-feature-dropdown.png](side-by-side/71-modal-log-slip-feature-dropdown.png) |  | 1740x1230->1160x820 (scale=1.50) · Feature dropdown inside Log Slip modal |
| `72-modal-log-slip-submitted` | paired | 29.4% | [72-modal-log-slip-submitted.png](side-by-side/72-modal-log-slip-submitted.png) | Post-submit confirmation with matching clips |  |
| `73-modal-account-sync` | paired | 23.9% | [73-modal-account-sync.png](side-by-side/73-modal-account-sync.png) | Cloud Sync & Account modal (includes AiSettingsForm) | 1740x1230->1160x820 (scale=1.50) · Cloud Sync modal |
| `74-modal-ai-settings` | paired | 24.9% | [74-modal-ai-settings.png](side-by-side/74-modal-ai-settings.png) | AI Settings form inside Cloud Sync modal | 1740x1230->1160x820 (scale=1.50) · AI Settings modal |

## Visual Differences Observed (From Captured Screenshots)

- **Mobile (`09-shell-mobile-viewport.png`):** `main` (`03a4f09`) **was** captured at `390 × 844` — cards stack to single column and quick-action buttons stack (note: `+ Log Slip` slightly clips on the right edge at `390px`). Blood has **no mobile layout** (fixed desktop Win32 window `1160 × 820` DIPs); below `1160` DIPs (`1160×820` physical px at 150% DPI), `Library` overlaps `Clipper` and `+ Log Slip` clips off-screen.
- **Header & Shell:** `main` has icons on all nav links/buttons, labels 4th tab **`Library & Progress`**, and has no footer bar. Blood is text-only, labels it **`Library`**, adds a top-level **`AI`** header button, and adds a persistent `26px` bottom status bar.
- **Home (`01`, `02`, `03`, `04`):** Fresh `main` opens in **Light** vs Blood **Dark**; matched Light mode tokens align closely (`27.2%` diff). `main` wraps the `28d` heatmap under pills, sums `slip.count` (`5 slips` vs Blood row count `2 queued slips`), shows `Avg 81/100 · 2 analyzed`, uses native `<select>` dropdowns, plural `"3 AI analyses recorded"`, and smooth SVG line charts with 7d/30d dashed lines + hover tooltips. Blood keeps `28d` single-line, shows `"3 AI analysis recorded"` (singular typo), omits `· 2 analyzed`, uses overlay modal dropdowns, and renders flat bar strips.
- **Session Card (`10`, `20`, `21`, `22`):** `main` defaults to **`Video`** tab mode with dotted teal underlines on speaker-feature words, grouped `[Sparkles | ? | Pencil]`, icon-only `Copy`, sparkle `AI Analyze` beside `Record`, waveform Download icon, and **`84/100 +13 Best 84 < 2 / 2 >`** sparkline + rubric deltas (`+1`). Blood defaults to **`Rhythm`**, renders wide gaps inside words around stressed syllable boxes (`med ium`, `A mong`, `fam ously`, `or gan ic`), passes `active_words: []` (missing teal underlines), pushes the WebView2 slot down on slip cards, uses a separate `AI Speech Analysis` card with no sparkline/pager/delta, and hides WebView2 cleanly behind `WordPopover`.
- **Live Transfer, Delayed Audit & Summary (`24`, `25`, `26`):** `main` renders the `Drills / Live / Audit` progress bar across all 3 steps, trigger pills + `0s / 60s` timer on Live, `<audio>` scrubber + Download + inline `"Heard a slip?"` + per-feature `clean/shaky/slipped` self-check rows on Audit, and centered checkmark + `"Session #14 Complete"` + `Open Library` on Summary. Blood renders minimal cards with plain buttons, no progress bar/scrubber/ratings/download, and leaves footer text stale (`"Drills complete — live transfer."`) on Audit.
- **Dictionary (`30`, `32`):** `main` lands on frequent words with search icon + `×` clear button, shows `world 3 slips`, and embeds a **live YouGlish UK widget**. Blood pre-selects `"world"`, shows `world 1 slip` + `"(65195 words)"`, and renders a static `"Open on YouGlish"` button.
- **Free Speech (`45`):** `main` renders a **`SCORE HISTORY` line chart**, attempt delta (`+11`), timestamp, and per-axis deltas (`+2`, `+3`, `+1`). Blood omits the chart/timestamp/deltas and shows inline `Rhythm | Full Cues | Plain | ?` toggles inside the empty Step 2 preview box.
- **Library (`55`, `57`, `58`):** `Accents` omits the `100 / 61` sparkline in Blood. `Slip Log` in `main` sorts `actually` first, shows `36 clips` / `22 clips`, inline `MATCHING PRACTICE CLIPS` with `▶ Play`, and trash icon; Blood sorts `world` first, shows `11 clips` / `3 clips`, no inline clip previews, and plain `"Del"`. `Feature Progress` matches almost pixel-for-pixel (`15.3%` diff, identical Drill/Live percentages).
- **Clipper & Modals (`60`, `70`, `73`):** Empty Clipper in `main` hides the form until a URL/video is chosen; Blood shows the full form immediately. `Log Slip` in `main` has blurred backdrop, `×`, subtitle, labels, multi-select chips (up to 2), and right-aligned orange `Queue Slip`; Blood has flat backdrop, no `×`/subtitle/labels, single dropdown, and left-aligned green `Save Slip`. `Cloud Sync` in `main` embeds `AI Speech Analysis (Gemini)` inside the modal; Blood splits AI settings out and shows email/password/token + JSON export/import.

## Additional Differences Discovered During Capture (Not Previously Listed)

1. **Custom clips are NOT persisted across restarts in Blood:** `pkg/storage/backup.blood` (`export_snapshot_json` / `import_snapshot_json`) does **not** serialize custom `videoClips`. Any clip saved via Quick Clipper vanishes after restarting `ssb-studio.exe`.
2. **Queued slip counter semantics differ:** `main` sums `slip.count` (`3 + 2 = 5 slips`); Blood counts slip rows (`2 queued slips`, `+ Log Slip (2)`, `Slip Buster (2)`).
3. **DPI / narrow-window header overlap in Blood:** When `ssb-studio.exe`'s client area is smaller than `1160` logical DIPs (e.g. `1160×820` physical pixels at 150% Windows DPI = `773×547` DIPs), `Library` overlaps `Clipper` and `+ Log Slip` clips off the right edge with no wrapping or horizontal scroll.
4. **Minor UI copy & layout diffs:**
   - Blood Home shows `"3 AI analysis recorded"` (singular typo) vs `"3 AI analyses recorded"` in `main`.
   - Blood Avg AI pill shows `"Avg AI: 81/100"` (includes hidden clips, omits analyzed count) vs `"Avg 81/100 · 2 analyzed"` in `main` (excludes hidden clips).
   - `main` (`03a4f09`) places the icon-only sparkle AI Analyze button right beside `Record`/`Re-record` and adds a Recording Download button next to `0:00 / 0:00`.
   - `main` wraps the 28d heatmap beneath the streak pills at `max-w-3xl`; Blood keeps it on one horizontal row.
   - `main` nav label says `Library & Progress`; Blood says `Library`.

## Full Non-Visual Differences Catalog

| Category | Old App (`main` / `03a4f09`) | New Blood App (`migrate/blood-desktop` / `122e5af`) |
|---|---|---|
| **Storage engine** | IndexedDB via Dexie v7 (12 stores) + `localStorage` prefs | Single auto-saved JSON `%APPDATA%\CentAccentTrainer\ssb-studio-data.json` (SQLite `SCHEMA_V1` in `migrations.blood` is unused) |
| **Audio persistence** | `AudioRecording` Blobs stored in IndexedDB across sessions | No `AudioRecording` entity/table; overwrites single `last-take.wav` on disk |
| **Defaults** | `theme: 'light'`, `loopEnabled: false`, clip tabMode: `'video'` | `dark_mode: true`, `loop_enabled: true`, clip tabMode: `.Rhythm` |
| **Auto-save** | Immediate per-action Dexie transactions | Allowlist `should_auto_save(msg)` (`SetDurationByCard`, `SetFreeSpeechTabMode`, `SetActiveLens` not saved) |
| **Cloud Auth & Sync** | Google OAuth popup, real-time `onSnapshot`, **11 synced tables** + audio blobs (`≤700 KB`), conflict merge modal, persisted session | Email/Password + manual refresh-token REST; syncs **root `userProgress` only** (`sessionCounter`, `streakCount`, `lastActiveDate`); no real-time listener; no conflict dialog; in-memory tokens only |
| **Video Embed** | YouTube IFrame API with stall/first-play retry (`478b7b4`) | WebView2 child HWND + loopback HTTP server; auto-hides on modal/dropdown or scroll out of bounds |
| **Mic & Playback** | Browser `MediaRecorder` (WebM/Opus) + HTML `<audio>` seek/scrub + Download | Win32 `waveIn*` 16 kHz mono PCM WAV + `PlaySoundA` (no seek, no download) |
| **YouGlish** | Embedded live JS widget w/ play/pause/prev/next/speed | Static card launching external browser |
| **AI HTTP & Models** | `fetch` + `AbortController`, parallel cancelable requests, masked key input + model/eval model inputs + reset buttons | Single global `http_job_id` slot via `curl.exe` background thread, no cancel button, unmasked plain API key input, no model UI inputs |
| **Video Delivery Map** | Gemini-generated `ReferenceDeliveryMap` cached in Dexie | Structs exist in `pkg/domain/entities.blood`, not wired in `apps/ssb_studio` |
| **Live Transfer / Audit** | 6 rotating `LIVE_PROMPTS` + trigger pills; Audit loads *previous* session's unaudited recording + per-feature ratings + inline slip flag | Hardcoded single prompt; Audit plays current `last-take.wav` only; no per-feature self-check ratings or inline slip flag |
| **Duration Tracking** | Tracks elapsed `sessionStartedAt` | `RateCurrent` hardcodes `duration_sec = 15`; new daily rows start with `active_seconds: 0` |
| **Dictionary** | Inflections toggle, frequent words chips, unlimited Show all, Copy button | Exact matches only, `"world"` preselected, Show all capped at 25, no Copy button |
| **Clipper** | Video selector, auto-speaker, live preview/loop/Set Start/End, `secondaryFeats`, `listenFor` | Form-only (URL/speaker/start/end/transcript/single feature); edit mode keeps `"Save Clip to Vault"` label & lacks Cancel button |
| **Transcript CLI** | Full TS pipeline (`process-transcripts.ts`, `ipa-dictionary.ts`, `phonetic-rules.ts`) + `build-ssb-lexicon.py` + `transcript-to-json.html` | `apps/transcript_cli` only prints file/clip/segment counts |
| **Charts** | Smooth SVG spline charts with 7d/30d reference lines + hover tooltips + `ScoreTrendSparkline` | Static vertical bar strips (`draw_bar_strip`), no reference lines, no tooltips, no sparkline |
| **A11y / Keys / Responsive** | Semantic HTML/ARIA, `Escape` closes modals/menus/guide, mobile bottom nav | Custom `ui.View` (no ARIA), click-backdrop dismiss, fixed desktop layout (`1160×820`) + 26px footer status bar |
| **Secrets & Staging** | `localStorage` API key separate from Firestore; masked input | Plaintext `gemini_api_key` in JSON + exports; `http-hdr.txt`/`http-body.json`/`http-out.json` left on disk in `%APPDATA%\CentAccentTrainer`; repo root also had leftover `ssb-gemini-*.txt/json` |
