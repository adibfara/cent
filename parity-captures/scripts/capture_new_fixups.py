"""Surgical re-capture of Blood shots whose coordinates needed adjustment from visual inspection."""

from __future__ import annotations

import json
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture_new_win32 as c  # noqa: E402


def main():
    orig_hash = c.backup_appdata()
    proc = hwnd = None
    try:
        c.write_fixture("fixture-seeded.json")
        proc, hwnd = c.launch_app()

        # ─── 1. Library tabs & exact clip ──────────────────────────────
        c.click(hwnd, *c.HDR["library"], wait=0.5)
        c.click(hwnd, 205, 162, wait=0.45)
        c.shot(hwnd, "55-library-accents-tab", "Library Accents tab", wait=0.35)

        c.click(hwnd, 705, 162, wait=0.45)
        c.shot(hwnd, "57-library-slips-tab", "Library Slip Log tab", wait=0.35)

        c.click(hwnd, 955, 162, wait=0.45)
        c.shot(hwnd, "58-library-progress-tab", "Library Feature Progress matrix", wait=0.35)

        c.scroll_at(hwnd, 580, 500, -10, wait=0.35)
        c.click(hwnd, 320, 745, wait=0.35)
        c.scroll_at(hwnd, 580, 500, -6, wait=0.35)
        c.shot(hwnd, "59-library-minimal-pairs-open", "Minimal Pairs Quick Reference expanded", wait=0.3)

        c.scroll_at(hwnd, 580, 500, 18, wait=0.3)
        c.click(hwnd, 455, 162, wait=0.35)
        c.click(hwnd, 262, 212, wait=0.35)
        c.shot(hwnd, "53-library-clips-custom", "Custom Clips scope (0 — not persisted in JSON!)", wait=0.3)
        c.click(hwnd, 400, 212, wait=0.35)
        c.shot(hwnd, "54-library-clips-hidden", "Hidden Clips scope (1)", wait=0.3)
        c.click(hwnd, 128, 212, wait=0.35)
        c.click(hwnd, 360, 285, wait=0.2)
        c.type_text("medium")
        c.shot(hwnd, "51-library-clips-search", "Library search 'medium'", wait=0.3)
        c.select_all_clear()
        c.click(hwnd, 340, 330, wait=0.35)
        c.shot(hwnd, "52-library-clips-filter-dropdown", "Library speaker filter overlay", wait=0.3)
        c.close_overlay(hwnd)

        # Launch Practice directly from Accents tab on 0m60QbT85Tc_162_169 (has 2 AI analyses!)
        c.click(hwnd, 205, 162, wait=0.4)
        c.click(hwnd, 1020, 248, wait=0.4)
        c.shot(hwnd, "10-session-card-default", "Practice Card default (Rhythm + WebView2 + AI analysis)", wait=3.5)
        c.shot(hwnd, "56-library-accents-practice-modal", "Blood navigates to Session (no modal)", wait=0.2)

        # Modes
        c.click(hwnd, 805, 166, wait=0.3)
        c.shot(hwnd, "11-session-card-mode-video", "Video tab mode", wait=0.25)
        c.click(hwnd, 862, 166, wait=0.3)
        c.shot(hwnd, "12-session-card-mode-plain", "Plain tab mode", wait=0.25)
        c.click(hwnd, 918, 166, wait=0.3)
        c.shot(hwnd, "13-session-card-mode-cues", "Cues tab mode", wait=0.25)
        c.click(hwnd, 976, 166, wait=0.3)
        c.shot(hwnd, "14-session-card-mode-rhythm", "Rhythm tab mode", wait=0.25)

        # Transport controls + Copy
        c.click(hwnd, 104, 386, wait=0.2)
        c.click(hwnd, 320, 386, wait=0.2)
        c.shot(hwnd, "15-session-card-transport-state", "Speed 0.75x + loop off", wait=0.25)
        c.click(hwnd, 168, 386, wait=0.15)
        c.shot(hwnd, "16-session-card-copy-feedback", "Copy clip link pressed feedback", wait=0.15)

        # Guide popover
        c.click(hwnd, 1030, 166, wait=0.3)
        c.shot(hwnd, "17-session-card-guide-open", "Reading Guide popover pinned", wait=0.25)
        c.click(hwnd, 1030, 166, wait=0.25)

        # Edit transcript
        c.click(hwnd, 1076, 166, wait=0.3)
        c.shot(hwnd, "18-session-card-edit-transcript", "Inline transcript editor", wait=0.25)
        c.click(hwnd, 960, 326, wait=0.25)  # Cancel

        # Card menu (⋮)
        c.click(hwnd, 212, 100, wait=0.3)
        c.shot(hwnd, "19-session-card-menu", "Card actions menu overlay", wait=0.25)
        c.close_overlay(hwnd)

        # AI analysis scrolled into full view
        c.scroll_at(hwnd, 240, 500, -9, wait=0.4)
        c.shot(hwnd, "20-session-card-ai-analysis", "Seeded 4-axis AI analysis (rubric + Nailed + tips)", wait=0.3)
        c.scroll_at(hwnd, 240, 500, 12, wait=0.35)

        # Word popover
        c.click(hwnd, 630, 224, wait=0.35)
        c.shot(hwnd, "22-session-word-popover", "WordQuickPopover modal", wait=0.25)
        c.close_overlay(hwnd)
        # Close modal via Close button if still open (click X top-right of modal)
        c.click(hwnd, 812, 326, wait=0.25)

        # ─── 2. Standard Session -> Live -> Audit -> Summary ───────────
        c.click(hwnd, *c.HDR["home"], wait=0.3)
        c.click(hwnd, 580, 344, wait=1.5)  # Start Practice (10m Standard, 5 cards)
        for _ in range(5):
            c.click(hwnd, 1092, 100, wait=0.35)  # Clean
        c.shot(hwnd, "24-session-live-transfer", "60s Live Transfer step", wait=0.4)
        c.click(hwnd, 415, 218, wait=0.35)  # Proceed to Audit →
        c.shot(hwnd, "25-session-delayed-audit", "Delayed Audit step (no multi-session queue)", wait=0.35)
        c.click(hwnd, 275, 198, wait=0.35)  # Complete Session
        c.shot(hwnd, "26-session-summary-standard", "Standard session summary", wait=0.35)

        # ─── 3. Clipper: custom clip + edit + prefill from Dictionary ──
        c.click(hwnd, *c.HDR["dict"], wait=0.5)
        c.click(hwnd, 900, 588, wait=0.35)  # Clip button on first example
        c.shot(hwnd, "61-clipper-prefilled-from-dict", "Clipper prefilled from Dictionary example", wait=0.35)
        c.click(hwnd, 830, 386, wait=0.35)  # Save Clip to Vault

        c.click(hwnd, *c.HDR["library"], wait=0.4)
        c.click(hwnd, 455, 162, wait=0.3)
        c.click(hwnd, 262, 212, wait=0.35)
        c.shot(hwnd, "53-library-clips-custom", "Custom Clips scope (newly saved custom clip)", wait=0.35)
        c.click(hwnd, 955, 410, wait=0.35)  # Edit custom clip
        c.shot(hwnd, "62-clipper-edit-custom", "Clipper editing custom clip (no Cancel/title diff)", wait=0.35)

        # ─── 4. Log Slip modal -> submit + Free Speech history nav ─────
        c.click(hwnd, *c.HDR["log_slip"], wait=0.3)
        c.click(hwnd, 520, 355, wait=0.15)
        c.type_text("world")
        c.click(hwnd, 410, 505, wait=0.35)  # Save Slip
        c.shot(hwnd, "72-modal-log-slip-submitted", "Post-submit state (Blood closes modal immediately)", wait=0.25)

        c.click(hwnd, *c.HDR["speak"], wait=0.4)
        c.click(hwnd, 1020, 204, wait=0.3)  # prev ‹
        c.shot(hwnd, "46-freespeech-history-nav", "Free Speech older attempt (1 / 2)", wait=0.3)

        print("[FIXUPS] Completed cleanly!", flush=True)
    finally:
        c.close_app(proc, hwnd)
        c.restore_appdata(orig_hash)


if __name__ == "__main__":
    main()
