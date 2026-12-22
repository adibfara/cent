This repo is indexed by SpannerCG (`.spannercg/`). Before any lookup under `src/` — files, symbols, screens, UI copy or button labels, config keys, even a one-line string search, and even when you think you already know the file — call the `spannercg_explore` MCP tool with a query naming the symbol, file, UI text, or question (if it is listed as deferred, load it by name via tool search first). If MCP is unavailable, run `spannercg explore "<query>"` in the shell. One call returns verbatim source, call paths and blast radius; only fall back to grep/Read/glob for things SpannerCG did not cover.

## UI & layout stability (avoid CLS)
- Never conditionally insert/remove status text or banners that push content down (e.g., "Recording (3s)..." appearing on start). Render a persistent slot with reserved size, or put transient status in an existing fixed-height control (like the Record/Stop button label).
- Do not move controls on hover: avoid `hover:-translate-y-*`, hover `scale`, or margin/height changes. Use background/brightness/color transitions only.
- Keep header rows single-line with stable heights: no wrapping that changes row count between states, and truncate/shrink flex children instead of letting controls wrap onto new lines.
- Menus, popovers, tooltips, and dropdowns must be absolutely positioned overlays; they must not occupy layout space or shift surrounding content.
- Keep buttons/segmented controls the same dimensions across states (Record ↔ Stop, Play ↔ Pause, Edit ↔ Save) so rows never jump or reflow.
- Reserve space or overlay async/error/helper copy instead of inserting new lines that reflow the page; prefer fixed-height containers and `overflow-hidden`/truncation where appropriate.
