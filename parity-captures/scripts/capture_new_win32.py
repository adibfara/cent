"""Win32 ctypes screenshot & UI driver for target/ssb-studio.exe (zero repo changes)."""

from __future__ import annotations

import ctypes
from ctypes import wintypes
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from typing import Optional

from PIL import Image, ImageGrab
import numpy as np

# ─── DPI awareness BEFORE any window/screen metric calls ─────────────────────
user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
kernel32 = ctypes.windll.kernel32
try:
    user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))  # PER_MONITOR_AWARE_V2
except Exception:
    try:
        user32.SetProcessDPIAware()
    except Exception:
        pass

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
EXE = REPO / "target" / "ssb-studio.exe"
OUT_DIR = ROOT / "new"
FIX_DIR = ROOT / "fixtures"
APPDATA_DIR = Path(os.environ["APPDATA"]) / "CentAccentTrainer"
BACKUP_DIR = Path(os.environ["APPDATA"]) / "CentAccentTrainer.__parity_backup"
DATA_FILE = APPDATA_DIR / "ssb-studio-data.json"
OUT_DIR.mkdir(parents=True, exist_ok=True)

SW_RESTORE = 9
WM_CLOSE = 0x0010
WM_MOUSEWHEEL = 0x020A
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_WHEEL = 0x0800
INPUT_MOUSE = 0
INPUT_KEYBOARD = 1
KEYEVENTF_UNICODE = 0x0004
KEYEVENTF_KEYUP = 0x0002
VK_CONTROL = 0x11
VK_A = 0x41
VK_BACK = 0x08
VK_RETURN = 0x0D
VK_ESCAPE = 0x1B

PW_RENDERFULLCONTENT = 0x00000002
SRCCOPY = 0x00CC0020
DIB_RGB_COLORS = 0

LOG: list[dict] = []


def record(slug: str, status: str, note: str = ""):
    LOG.append({"slug": slug, "app": "new", "status": status, "note": note})
    print(f"[NEW] {status.ljust(7)} {slug}" + (f" — {note}" if note else ""), flush=True)


def sha256_file(p: Path) -> Optional[str]:
    if not p.exists():
        return None
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


class POINT(ctypes.Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]


class RECT(ctypes.Structure):
    _fields_ = [
        ("left", ctypes.c_long),
        ("top", ctypes.c_long),
        ("right", ctypes.c_long),
        ("bottom", ctypes.c_long),
    ]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.POINTER(wintypes.ULONG)),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.POINTER(wintypes.ULONG)),
    ]


class INPUT_UNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", INPUT_UNION)]


def find_hwnd(title_sub: str = "Cent - Accent Trainer", timeout: float = 15.0) -> int:
    deadline = time.time() + timeout
    found: list[int] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def enum_cb(hwnd, _):
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        if title_sub in buf.value:
            found.append(hwnd)
            return False
        return True

    while time.time() < deadline:
        found.clear()
        user32.EnumWindows(enum_cb, 0)
        if found:
            return found[0]
        time.sleep(0.2)
    raise RuntimeError(f"Window containing '{title_sub}' not found within {timeout}s")


def get_client_screen_rect(hwnd: int) -> tuple[int, int, int, int]:
    cr = RECT()
    user32.GetClientRect(hwnd, ctypes.byref(cr))
    tl = POINT(0, 0)
    br = POINT(cr.right, cr.bottom)
    user32.ClientToScreen(hwnd, ctypes.byref(tl))
    user32.ClientToScreen(hwnd, ctypes.byref(br))
    return tl.x, tl.y, br.x, br.y


DPI_SCALE = 1.0


def get_scale(hwnd: int) -> float:
    try:
        dpi = user32.GetDpiForWindow(hwnd)
        if dpi and dpi > 0:
            return dpi / 96.0
    except Exception:
        pass
    return 1.0


def position_window_exact(hwnd: int, logical_w: int = 1160, logical_h: int = 820):
    global DPI_SCALE
    DPI_SCALE = get_scale(hwnd)
    phys_w = round(logical_w * DPI_SCALE)
    phys_h = round(logical_h * DPI_SCALE)
    user32.ShowWindow(hwnd, SW_RESTORE)
    wr = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(wr))
    cr = RECT()
    user32.GetClientRect(hwnd, ctypes.byref(cr))
    extra_w = (wr.right - wr.left) - (cr.right - cr.left)
    extra_h = (wr.bottom - wr.top) - (cr.bottom - cr.top)
    user32.SetWindowPos(hwnd, 0, 10, 10, phys_w + extra_w, phys_h + extra_h, 0x0004)  # SWP_NOZORDER
    focus_window(hwnd)
    time.sleep(0.35)


def focus_window(hwnd: int):
    # Force foreground reliably on Windows
    cur = kernel32.GetCurrentThreadId()
    fg = user32.GetForegroundWindow()
    fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    if fg_tid and fg_tid != cur:
        user32.AttachThreadInput(fg_tid, cur, True)
    user32.SetForegroundWindow(hwnd)
    user32.BringWindowToTop(hwnd)
    if fg_tid and fg_tid != cur:
        user32.AttachThreadInput(fg_tid, cur, False)


def grab_client(hwnd: int) -> Image.Image:
    """Capture exact client area via ImageGrab (captures WebView2 hardware surface accurately)."""
    focus_window(hwnd)
    time.sleep(0.08)
    l, t, r, b = get_client_screen_rect(hwnd)
    return ImageGrab.grab(bbox=(l, t, r, b), all_screens=True)


def shot(hwnd: int, slug: str, note: str = "", wait: float = 0.35):
    time.sleep(wait)
    img = grab_client(hwnd)
    raw_sz = f"{img.width}x{img.height}"
    if (img.width, img.height) != (1160, 820):
        img = img.resize((1160, 820), Image.Resampling.LANCZOS)
    img.save(OUT_DIR / f"{slug}.png")
    record(slug, "ok", f"{raw_sz}->1160x820 (scale={DPI_SCALE:.2f})" + (f" · {note}" if note else ""))


def move_mouse(hwnd: int, lx: int, ly: int):
    l, t, _, _ = get_client_screen_rect(hwnd)
    user32.SetCursorPos(int(l + round(lx * DPI_SCALE)), int(t + round(ly * DPI_SCALE)))
    time.sleep(0.06)


def click(hwnd: int, cx: int, cy: int, wait: float = 0.25):
    focus_window(hwnd)
    move_mouse(hwnd, cx, cy)
    down = INPUT(type=INPUT_MOUSE, u=INPUT_UNION(mi=MOUSEINPUT(0, 0, 0, MOUSEEVENTF_LEFTDOWN, 0, None)))
    up = INPUT(type=INPUT_MOUSE, u=INPUT_UNION(mi=MOUSEINPUT(0, 0, 0, MOUSEEVENTF_LEFTUP, 0, None)))
    user32.SendInput(1, ctypes.byref(down), ctypes.sizeof(INPUT))
    time.sleep(0.04)
    user32.SendInput(1, ctypes.byref(up), ctypes.sizeof(INPUT))
    time.sleep(wait)


def scroll_at(hwnd: int, cx: int, cy: int, delta_notches: int, wait: float = 0.3):
    """Positive delta scrolls UP, negative scrolls DOWN."""
    focus_window(hwnd)
    move_mouse(hwnd, cx, cy)
    inp = INPUT(
        type=INPUT_MOUSE,
        u=INPUT_UNION(mi=MOUSEINPUT(0, 0, int(delta_notches * 120), MOUSEEVENTF_WHEEL, 0, None)),
    )
    user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))
    time.sleep(wait)


def press_vk(vk: int, wait: float = 0.08):
    down = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(vk, 0, 0, 0, None)))
    up = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(vk, 0, KEYEVENTF_KEYUP, 0, None)))
    user32.SendInput(1, ctypes.byref(down), ctypes.sizeof(INPUT))
    time.sleep(0.02)
    user32.SendInput(1, ctypes.byref(up), ctypes.sizeof(INPUT))
    time.sleep(wait)


def select_all_clear():
    d_ctrl = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(VK_CONTROL, 0, 0, 0, None)))
    d_a = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(VK_A, 0, 0, 0, None)))
    u_a = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(VK_A, 0, KEYEVENTF_KEYUP, 0, None)))
    u_ctrl = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0, None)))
    for inp in (d_ctrl, d_a, u_a, u_ctrl):
        user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))
        time.sleep(0.02)
    press_vk(VK_BACK, 0.1)


def type_text(text: str, wait: float = 0.15):
    for ch in text:
        code = ord(ch)
        down = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(0, code, KEYEVENTF_UNICODE, 0, None)))
        up = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(0, code, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, None)))
        user32.SendInput(1, ctypes.byref(down), ctypes.sizeof(INPUT))
        user32.SendInput(1, ctypes.byref(up), ctypes.sizeof(INPUT))
        time.sleep(0.015)
    time.sleep(wait)


def launch_app() -> tuple[subprocess.Popen, int]:
    proc = subprocess.Popen([str(EXE)], cwd=str(REPO))
    hwnd = find_hwnd("Cent - Accent Trainer", timeout=15.0)
    position_window_exact(hwnd, 1160, 820)
    time.sleep(0.9)
    return proc, hwnd


def close_app(proc: Optional[subprocess.Popen], hwnd: Optional[int]):
    if hwnd:
        try:
            user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
        except Exception:
            pass
    if proc:
        try:
            proc.wait(timeout=4)
        except Exception:
            proc.kill()
            proc.wait(timeout=4)
    time.sleep(0.4)


def backup_appdata() -> Optional[str]:
    if BACKUP_DIR.exists():
        shutil.rmtree(BACKUP_DIR)
    orig_hash = sha256_file(DATA_FILE)
    if APPDATA_DIR.exists():
        shutil.copytree(APPDATA_DIR, BACKUP_DIR)
    return orig_hash


def restore_appdata(orig_hash: Optional[str]):
    if APPDATA_DIR.exists():
        for _ in range(5):
            try:
                shutil.rmtree(APPDATA_DIR)
                break
            except Exception:
                time.sleep(0.5)
    if BACKUP_DIR.exists():
        shutil.copytree(BACKUP_DIR, APPDATA_DIR)
        shutil.rmtree(BACKUP_DIR)
    restored_hash = sha256_file(DATA_FILE)
    assert orig_hash == restored_hash, f"AppData hash mismatch! orig={orig_hash} restored={restored_hash}"
    print(f"[NEW] Restored AppData verbatim (SHA-256 verified: {str(restored_hash)[:12]}...)", flush=True)


def write_fixture(name: str):
    APPDATA_DIR.mkdir(parents=True, exist_ok=True)
    raw = json.loads((FIX_DIR / name).read_text(encoding="utf-8"))
    raw.pop("_mainOnlyCustomClips", None)
    DATA_FILE.write_text(json.dumps(raw, indent=2), encoding="utf-8")


# Header button centers for exact 1160x820 client width (computed from views.blood)
# header_in: x=20..1140 (w=1120), y center = 29
# brand ~155px (x=20..175), nav_grp = 358px, tb_grp = 368px
HDR = {
    "home": (330, 29),
    "dict": (426, 29),
    "speak": (521, 29),
    "library": (606, 29),
    "clipper": (806, 29),
    "sync": (880, 29),
    "ai": (940, 29),
    "theme": (996, 29),
    "log_slip": (1086, 29),
}


def run_probe():
    """Quick single-shot probe so we can verify header coords visually if needed."""
    orig_hash = backup_appdata()
    proc = hwnd = None
    try:
        write_fixture("fixture-seeded.json")
        proc, hwnd = launch_app()
        shot(hwnd, "_probe-home", "Header coordinate probe", wait=0.8)
    finally:
        close_app(proc, hwnd)
        restore_appdata(orig_hash)


def close_overlay(hwnd: int):
    # Clicking top-left backdrop outside centered overlay closes dropdowns cleanly
    click(hwnd, 40, 120, wait=0.25)


def run_full():
    orig_hash = backup_appdata()
    proc = hwnd = None
    try:
        # ─── 1. FRESH / EMPTY STATE ────────────────────────────────────
        if DATA_FILE.exists():
            DATA_FILE.unlink()
        proc, hwnd = launch_app()
        shot(hwnd, "01-home-default-fresh", "Fresh profile (defaults to Dark theme)", wait=0.7)

        click(hwnd, *HDR["speak"])
        shot(hwnd, "40-freespeech-empty", "Empty Free Speech history", wait=0.45)

        click(hwnd, *HDR["dict"])
        shot(hwnd, "30-dictionary-default", "Default Dictionary (pre-selects 'world')", wait=0.55)

        click(hwnd, *HDR["clipper"])
        shot(hwnd, "60-clipper-empty", "Empty Quick Clipper", wait=0.45)

        close_app(proc, hwnd)
        proc = hwnd = None

        # ─── 2. SEEDED STATE (DARK THEME) ──────────────────────────────
        write_fixture("fixture-seeded.json")
        proc, hwnd = launch_app()
        shot(hwnd, "02-home-seeded-dark", "Seeded Home (Dark mode)", wait=0.9)

        # Home 5m Express
        click(hwnd, 395, 268)
        shot(hwnd, "04-home-5m-express", "Switched to 5m Express mode", wait=0.3)
        click(hwnd, 765, 268)  # back to 10m Standard

        # Feature dropdown overlay
        click(hwnd, 395, 474)
        shot(hwnd, "05-home-dropdown-feature", "Overlay dropdown for feature filter", wait=0.35)
        close_overlay(hwnd)

        # Speaker dropdown overlay
        click(hwnd, 765, 474)
        shot(hwnd, "06-home-dropdown-speaker", "Overlay dropdown for speaker filter", wait=0.35)
        close_overlay(hwnd)

        # Scroll down to Practice Duration & toggle By Card
        scroll_at(hwnd, 580, 500, -10, wait=0.45)
        scroll_at(hwnd, 580, 500, -10, wait=0.45)
        click(hwnd, 912, 578)  # By Card toggle
        shot(hwnd, "07-home-duration-by-card", "Practice Duration scrolled view", wait=0.35)

        # Scroll back up & capture Light mode Home
        scroll_at(hwnd, 580, 500, 22, wait=0.45)
        click(hwnd, *HDR["theme"])
        shot(hwnd, "03-home-seeded-light", "Seeded Home (Light mode)", wait=0.45)
        click(hwnd, *HDR["theme"])  # back to Dark

        # ─── 3. CLIPPER: add a custom clip so Custom Clips tab matches main ─
        click(hwnd, *HDR["clipper"])
        click(hwnd, 360, 200)  # URL field
        type_text("https://www.youtube.com/watch?v=0m60QbT85Tc")
        click(hwnd, 360, 278)  # Speaker field
        type_text("Mark")
        click(hwnd, 360, 355)  # Transcript field
        type_text("People actually notice dark L right at the end of world.")
        click(hwnd, 260, 412)  # Feature dropdown
        shot(hwnd, "63-clipper-feature-dropdown", "Clipper feature dropdown overlay", wait=0.35)
        close_overlay(hwnd)
        click(hwnd, 910, 412)  # Save Clip to Vault
        time.sleep(0.35)

        # ─── 4. LIBRARY: all tabs & scopes ─────────────────────────────
        click(hwnd, *HDR["library"])
        shot(hwnd, "50-library-clips-all", "Library default Clips tab (All Clips)", wait=0.55)

        # Filter bar search
        click(hwnd, 360, 305)
        type_text("medium")
        shot(hwnd, "51-library-clips-search", "Filtered clips by query 'medium'", wait=0.35)
        select_all_clear()
        time.sleep(0.2)

        # Library speaker dropdown
        click(hwnd, 340, 354)
        shot(hwnd, "52-library-clips-filter-dropdown", "Library speaker filter overlay", wait=0.35)
        close_overlay(hwnd)

        # Custom Clips scope
        click(hwnd, 270, 240)
        shot(hwnd, "53-library-clips-custom", "Library Custom Clips scope", wait=0.35)

        # Hidden Clips scope
        click(hwnd, 412, 240)
        shot(hwnd, "54-library-clips-hidden", "Library Hidden Clips scope", wait=0.35)

        # Back to All Clips -> Practice first clip (0m60QbT85Tc_162_169 with 2 analyses!)
        click(hwnd, 138, 240)
        time.sleep(0.25)

        # Accents tab
        click(hwnd, 200, 198)
        shot(hwnd, "55-library-accents-tab", "Library Accents tab (no sparkline)", wait=0.4)

        # Slip Log tab
        click(hwnd, 700, 198)
        shot(hwnd, "57-library-slips-tab", "Library Slip Log tab", wait=0.4)

        # Feature Progress tab
        click(hwnd, 940, 198)
        shot(hwnd, "58-library-progress-tab", "Library Feature Progress matrix", wait=0.4)

        # Expand Minimal Pairs
        scroll_at(hwnd, 580, 500, -10, wait=0.35)
        click(hwnd, 300, 740)
        shot(hwnd, "59-library-minimal-pairs-open", "Minimal Pairs expanded", wait=0.35)

        # Go back to Accents tab -> click Practice on 0m60QbT85Tc_162_169
        scroll_at(hwnd, 580, 500, 12, wait=0.3)
        click(hwnd, 200, 198)
        time.sleep(0.25)
        click(hwnd, 1020, 285)
        shot(hwnd, "10-session-card-default", "Practice Card default (Rhythm + WebView2)", wait=3.5)
        shot(hwnd, "56-library-accents-practice-modal", "Navigates to Session (no modal in Blood)", wait=0.2)

        # Modes: Video / Plain / Cues / Rhythm
        click(hwnd, 875, 166)
        shot(hwnd, "11-session-card-mode-video", "Video tab mode", wait=0.35)
        click(hwnd, 930, 166)
        shot(hwnd, "12-session-card-mode-plain", "Plain tab mode", wait=0.35)
        click(hwnd, 984, 166)
        shot(hwnd, "13-session-card-mode-cues", "Cues tab mode", wait=0.35)
        click(hwnd, 1044, 166)
        shot(hwnd, "14-session-card-mode-rhythm", "Rhythm tab mode", wait=0.35)

        # Loop + 0.75x
        click(hwnd, 108, 412)
        click(hwnd, 326, 412)
        shot(hwnd, "15-session-card-transport-state", "Speed 0.75x + loop toggled", wait=0.3)

        # Copy clip link feedback
        click(hwnd, 168, 412)
        shot(hwnd, "16-session-card-copy-feedback", "Copy clip link feedback", wait=0.15)

        # Reading Guide button
        click(hwnd, 1094, 166)
        shot(hwnd, "17-session-card-guide-open", "Reading Guide popover pinned", wait=0.35)
        click(hwnd, 1094, 166)

        # Edit transcript
        click(hwnd, 1138, 166)
        shot(hwnd, "18-session-card-edit-transcript", "Inline transcript editor", wait=0.35)
        click(hwnd, 955, 315)  # Cancel

        # Card menu (⋮)
        click(hwnd, 240, 100)
        shot(hwnd, "19-session-card-menu", "Card actions menu overlay", wait=0.35)
        close_overlay(hwnd)

        # Scroll down left col to AI Speech Analysis
        scroll_at(hwnd, 240, 500, -8, wait=0.4)
        shot(hwnd, "20-session-card-ai-analysis", "Seeded 4-axis AI analysis panel", wait=0.4)
        scroll_at(hwnd, 240, 500, 10, wait=0.35)

        # Click a word for WordPopover
        click(hwnd, 580, 232)
        shot(hwnd, "22-session-word-popover", "WordQuickPopover modal", wait=0.35)
        close_overlay(hwnd)
        click(hwnd, 760, 480)  # dismiss if modal needs button

        # Slip Buster card from Home
        click(hwnd, *HDR["home"])
        time.sleep(0.25)
        click(hwnd, 877, 589)  # Slip Buster
        shot(hwnd, "21-session-card-slip-badge", "Slip Buster card with slip badge", wait=2.2)

        # Rate Clean -> card 2
        click(hwnd, 1092, 100)
        shot(hwnd, "23-session-card-graded-next", "After rating Clean (advanced card)", wait=1.5)

        # 1-Card Sprint -> Clean -> Summary
        click(hwnd, *HDR["home"])
        time.sleep(0.25)
        click(hwnd, 395, 524)  # Start 1-Card Sprint
        time.sleep(1.5)
        click(hwnd, 1092, 100)  # Clean
        shot(hwnd, "27-session-summary-single-sprint", "1-Card Sprint summary with Next Card", wait=0.5)

        # ─── 5. DICTIONARY ─────────────────────────────────────────────
        click(hwnd, *HDR["dict"])
        shot(hwnd, "32-dictionary-lookup-world", "Dictionary entry for 'world'", wait=0.5)
        click(hwnd, 450, 178)
        select_all_clear()
        type_text("wat")
        shot(hwnd, "31-dictionary-suggest-dropdown", "Dictionary autocomplete for 'wat'", wait=0.4)
        close_overlay(hwnd)

        scroll_at(hwnd, 580, 500, -8, wait=0.4)
        shot(hwnd, "33-dictionary-youglish", "YouGlish UK static card", wait=0.35)
        scroll_at(hwnd, 580, 500, -8, wait=0.4)
        shot(hwnd, "34-dictionary-speaker-filter", "Spoken examples + speaker filter", wait=0.35)

        # ─── 6. FREE SPEECH ────────────────────────────────────────────
        click(hwnd, *HDR["speak"])
        shot(hwnd, "45-freespeech-history-seeded", "Seeded Free Speech 5-axis history", wait=0.5)
        click(hwnd, 430, 186)  # Random button
        shot(hwnd, "41-freespeech-random-prompt", "Random sentence loaded", wait=0.35)
        click(hwnd, 338, 468)  # Full Cues
        shot(hwnd, "42-freespeech-mode-cues", "Free Speech preview Full Cues", wait=0.3)
        click(hwnd, 405, 468)  # Plain
        shot(hwnd, "43-freespeech-mode-plain", "Free Speech preview Plain", wait=0.3)
        click(hwnd, 448, 468)  # ? guide
        shot(hwnd, "44-freespeech-guide-open", "Free Speech guide popover", wait=0.3)
        click(hwnd, 448, 468)
        click(hwnd, 995, 198)  # history prev ‹
        shot(hwnd, "46-freespeech-history-nav", "Cycled to older Free Speech attempt", wait=0.35)

        # ─── 7. MODALS ─────────────────────────────────────────────────
        click(hwnd, *HDR["home"])
        time.sleep(0.25)
        click(hwnd, *HDR["log_slip"])
        shot(hwnd, "70-modal-log-slip", "Log Slip modal open", wait=0.35)
        click(hwnd, 580, 465)  # feature dropdown inside modal
        shot(hwnd, "71-modal-log-slip-feature-dropdown", "Feature dropdown inside Log Slip modal", wait=0.35)
        close_overlay(hwnd)
        click(hwnd, 480, 515)  # Cancel

        click(hwnd, *HDR["sync"])
        shot(hwnd, "73-modal-account-sync", "Cloud Sync modal", wait=0.35)
        click(hwnd, 792, 535)  # Close

        click(hwnd, *HDR["ai"])
        shot(hwnd, "74-modal-ai-settings", "AI Settings modal", wait=0.35)
        click(hwnd, 510, 460)  # Close

        (OUT_DIR / "_log.json").write_text(json.dumps(LOG, indent=2), encoding="utf-8")
        print(f"[NEW] Done! Captured {len([x for x in LOG if x['status'] == 'ok'])} screenshots.", flush=True)
    finally:
        close_app(proc, hwnd)
        restore_appdata(orig_hash)


if __name__ == "__main__":
    if "--probe" in sys.argv:
        run_probe()
    else:
        run_full()
