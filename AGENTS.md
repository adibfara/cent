This repo is a native Windows desktop Blood workspace (`workspace.blood`). Before writing, testing, or debugging `.blood` code, `package.blood`, `workspace.blood`, or `@derive` usages, read and follow the vendored Blood skill at [.agents/skills/blood/SKILL.md](.agents/skills/blood/SKILL.md) and its references (`language.md`, `errors.md`, `traps.md`).

## Blood workflow
- **Toolchain (native Windows):** run Blood commands natively on Windows via `pwsh -File tools/blood.ps1 <args>` (e.g. `pwsh -File tools/blood.ps1 test apps/ssb_studio`) and build Windows `.exe` binaries with `pwsh -File tools/build-win.ps1`. (Legacy WSL wrappers `tools/blood-wsl.sh` and `tools/build-win.sh` remain as fallback.)
- **Inner loop:** edit, then run `blood test` on the affected package (e.g. `blood test pkg/domain`).
- **Finish gate:** run `blood test`, `blood check`, `blood lint`, and `blood build` for binaries (`apps/ssb_studio.main`, `apps/transcript_cli.main`).

## Headless UI screenshots (no Windows GUI)
Agents can drive the real UI (clicks, typing, keys, scrolling, modals) and capture PNGs completely offscreen in the background — without opening an OS window or touching `%APPDATA%\CentAccentTrainer\ssb-studio-data.json`:

```powershell
# Quick one-liner (Windows D3D12 offscreen; set $env:BLOOD_UI_PREFER_WARP="1" for software WARP)
.\target\ssb-studio.exe --fresh --headless-cmd "shot tmp/home.png; click_text Dictionary; click_text Look up any word; type water; click_text Look up; shot tmp/dict.png"

# Or with a seeded fixture and a multi-line script file
.\target\ssb-studio.exe --data parity-captures/fixtures/fixture-seeded.json --headless-script steps.txt
```

- **Flags:** `--headless-cmd "<cmd1>; <cmd2>"`, `--headless-script <file>`, `--data <fixture.json>`, `--fresh` (empty snapshot), `--size <WxH>` (default `1160x820`), `--scale <1x|2x>` (default `1x`). Also works on the Linux/WSL binary `./target/ssb-studio` (Vulkan / `lavapipe`).
- **Script commands:** `shot <out.png>`, `dump_ui [out.txt]` (lists visible controls with exact rects/centers), `click <x> <y>`, `hover <x> <y>`, `click_text <label>`, `click_text_nth <n> <label>`, `click_id <a/b/c>`, `focus_id <a/b/c>`, `type <text>`, `key <spec>` (e.g. `enter`, `escape`, `tab`, `ctrl+a`), `scroll <dy>` or `scroll <x> <y> <dy>`, `resize <w> <h>`, `wait <frames>`, `nav <home|session|library|clipper|dictionary|freespeech>`, `theme <dark|light>`.
- **Isolation:** Headless script mode skips auto-save and external side effects (Gemini/Firebase HTTP, audio recording, external browser opens).
- **WebView2 caveat:** Embedded YouTube **WebView2** is a native Win32 child window overlay and will **not** render in headless captures (the video slot stays blank). If you explicitly need to inspect or screenshot WebView2 video playback, you must run `target/ssb-studio.exe` interactively on Windows (or via `parity-captures/scripts/capture_new_win32.py`).

## UI & layout stability (avoid CLS)
- Never conditionally insert/remove status text or banners that push content down (e.g., "Recording (3s)..." appearing on start). Render a persistent `ui.Box` slot with fixed dimensions (`.Fixed(...)`), or put transient status in an existing fixed-height control (like the Record/Stop button label).
- Do not move controls on hover: avoid hover padding/margin/size/offset changes. Use `hover_bg`, `pressed_bg`, color, or opacity transitions only.
- Keep header rows single-line with stable fixed heights (`h: .Fixed(...)`): no wrapping that changes row count between states, and shrink/truncate flex children instead of letting controls wrap onto new lines.
- Menus, popovers, tooltips, and modals must use `ui.Style { overlay: true, blocks_input: true }`; they must not occupy layout space or shift surrounding content.
- Keep buttons and segmented controls the same dimensions across states (`Record` ↔ `Stop`, `Play` ↔ `Pause`, `Edit` ↔ `Save`) so rows never jump or reflow.
- Reserve space or overlay async/error/helper copy instead of inserting new lines that reflow the page; prefer fixed-height containers and `clip_children: true` where appropriate.
