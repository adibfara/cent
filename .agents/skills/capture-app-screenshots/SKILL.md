---
name: capture-app-screenshots
description: >-
  Use this skill when the user asks to take screenshots, capture showcase visuals,
  or visually verify rendered screens of the SSB Studio web app.
---

# Capture App Screenshots (SSB Studio)

Reliable workflow to serve **SSB Studio** locally, seed realistic progress data
without `page.evaluate`, and capture sharp 1440×900 desktop screenshots.

## Steps

### 1. Start Vite outside the sandbox
Run Vite directly (do **not** use `npm run dev -- ...`, which strips `--` on Windows
and treats the port number as the root directory):

- Command: `.\node_modules\.bin\vite.cmd --port 5173 --strictPort --host 127.0.0.1`
- Options: `BypassSandbox: true`, `IsDaemon: true`, `WaitMsBeforeAsync: 5000`
- Confirm the task log prints `Local: http://127.0.0.1:5173/`. Do not probe the port with `curl` or `netstat`.

### 2. Generate the date-aligned showcase backup JSON
Run the helper script to print a compact `FullBackupPayload` JSON anchored to today's local date:

```powershell
New-Item -ItemType Directory -Force -Path "screenshots" | Out-Null
node .agents/skills/capture-app-screenshots/scripts/generate-showcase-backup.mjs
```

- Pass `--boss-fight` only when you specifically want `sessionCounter: 14` (Boss Fight #15). Default is `sessionCounter: 13` (`Daily Session #14`, which keeps the 3-button duration selector on Home and enables Motor Drills on `/#/session`).

### 3. Seed & capture via the `browser` subagent (one turn per screenshot)
`webview_browser` does not support `page.evaluate` or direct `IndexedDB`/`localStorage` access, and `BROWSER_HOST_FACTS` exposes one `latest_screenshot` per subagent turn.

1. Launch a single `browser` subagent (`Model: "flash"`, 1440×900 desktop viewport) for Shot 1:
   - Open `http://127.0.0.1:5173/#/vault` and wait for the `SSB Studio` sidebar.
   - Click `Import / Export`, ensure `Full Backup JSON` is active, paste the generated JSON into `textarea[aria-label="JSON import input"]`, and click `Import JSON`.
   - Click `button[aria-label^="Toggle theme"]` until its `aria-label` is `Toggle theme (light)` (or `Toggle theme (dark)` for dark mode).
   - Navigate to the target `/#/...` route and finish the turn.
2. Copy `latest_screenshot` from `BROWSER_HOST_FACTS` to `screenshots/<name>.png`.
3. For each additional screenshot, reuse the **same** `browser` subagent via `send_message` (preserving IndexedDB, open state, and theme) and copy `latest_screenshot` after each turn.

### 4. Showcase routes & reliable states

| Screen | Route / Action | Notes |
| :----- | :------------- | :---- |
| Home Dashboard | `/#/` | Shows `Daily Session #14`, `12d streak`, `2/2 freezes`, `50% ready`, `15m /20m` ring |
| Guided Session Drills | `/#/session?duration=20` | Click `Start Speaking` on Posture Reset to reach **SRS Motor Drills** |
| Shadow Studio | `/#/focused?preset=shadow&clipId=seed-clip-demo-1` | Uses built-in offline WAV clip (avoids YouTube iframe issues) |
| Focused & Word Bank | `/#/focused` | Scroll ~320px to frame Custom Filter Builder + Top 1,000 SSB Words |
| Quick Clipper | `/#/clipper?clipId=seed-clip-demo-1` | Uses built-in offline WAV clip + SpeechTab editor |
| Transcript Importer | `/#/clipper?mode=import` | Fill URL, Speaker, and timestamped lines to show `Parsed Preview` |
| Progress & Diagnostics | `/#/analytics` | 16-week Consistency Heatmap + Skill × Load Matrix |
| Vault Corpus Search | `/#/vault` | Type `actually` in Corpus Search for highlighted matches |
| Log Slip Modal | `/#/` → click `+ Log Slip` | Fill word, notes, select up to 2 `#feat:*` chips; capture before submit |
| Dark Mode Home | `/#/` | Click `button[aria-label^="Toggle theme"]` until `Toggle theme (dark)` |

### 5. Verify & clean up
1. Inspect every saved PNG in `screenshots/` using `read_file` to verify framing, theme, and absence of errors.
2. Stop the Vite daemon with `manage_task` (`Action: "kill"`). Leave the `browser` subagent idle.
