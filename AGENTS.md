This repo is a native Windows desktop Blood workspace (`workspace.blood`). Before writing, testing, or debugging `.blood` code, `package.blood`, `workspace.blood`, or `@derive` usages, read and follow the vendored Blood skill at [.agents/skills/blood/SKILL.md](.agents/skills/blood/SKILL.md) and its references (`language.md`, `errors.md`, `traps.md`).

## Blood workflow
- **Inner loop:** edit, then run `blood test` on the affected package (e.g. `blood test pkg/domain`).
- **Finish gate:** run `blood test`, `blood check`, `blood lint`, and `blood build` for binaries (`apps/ssb_studio.main`, `apps/transcript_cli.main`).

## UI & layout stability (avoid CLS)
- Never conditionally insert/remove status text or banners that push content down (e.g., "Recording (3s)..." appearing on start). Render a persistent `ui.Box` slot with fixed dimensions (`.Fixed(...)`), or put transient status in an existing fixed-height control (like the Record/Stop button label).
- Do not move controls on hover: avoid hover padding/margin/size/offset changes. Use `hover_bg`, `pressed_bg`, color, or opacity transitions only.
- Keep header rows single-line with stable fixed heights (`h: .Fixed(...)`): no wrapping that changes row count between states, and shrink/truncate flex children instead of letting controls wrap onto new lines.
- Menus, popovers, tooltips, and modals must use `ui.Style { overlay: true, blocks_input: true }`; they must not occupy layout space or shift surrounding content.
- Keep buttons and segmented controls the same dimensions across states (`Record` ↔ `Stop`, `Play` ↔ `Pause`, `Edit` ↔ `Save`) so rows never jump or reflow.
- Reserve space or overlay async/error/helper copy instead of inserting new lines that reflow the page; prefer fixed-height containers and `clip_children: true` where appropriate.
