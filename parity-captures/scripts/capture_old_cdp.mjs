import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'old');
const FIX_DIR = path.join(ROOT, 'fixtures');
const WORKTREE = path.resolve(ROOT, '..', '.tmp-main-worktree');
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

if (!CHROME) throw new Error('Neither Chrome nor Edge found.');
fs.mkdirSync(OUT_DIR, { recursive: true });

const seeded = JSON.parse(fs.readFileSync(path.join(FIX_DIR, 'fixture-seeded.json'), 'utf8'));
const PORT = 4173;
const CDP_PORT = 9229;
const BASE_URL = `http://127.0.0.1:${PORT}/`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];

function record(slug, status, note = '') {
  log.push({ slug, app: 'old', status, note });
  console.log(`[OLD] ${status.padEnd(7)} ${slug}${note ? ' — ' + note : ''}`);
}

async function waitForHttp(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
  }
  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }
  async setViewport(width, height, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
  }
  async goto(url, waitMs = 900) {
    await this.send('Page.navigate', { url });
    await sleep(waitMs);
  }
  async shot(slug, note = '', fullPage = false) {
    await sleep(220);
    const { data } = await this.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: fullPage,
    });
    fs.writeFileSync(path.join(OUT_DIR, `${slug}.png`), Buffer.from(data, 'base64'));
    record(slug, 'ok', note);
  }
  async clickText(selector, textRegex, exact = false) {
    return await this.eval(`(() => {
      const re = new RegExp(${JSON.stringify(textRegex)}, 'i');
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const t = (el.innerText || el.textContent || el.getAttribute('aria-label') || '').trim();
        if (${exact ? 't.toLowerCase() === ' + JSON.stringify(textRegex.toLowerCase()) : 're.test(t)'}) {
          el.scrollIntoView({ block: 'center' });
          el.click();
          return { ok: true, text: t };
        }
      }
      return { ok: false };
    })()`);
  }
  async clickAttr(selector) {
    return await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return { ok: false };
      el.scrollIntoView({ block: 'center' });
      el.click();
      return { ok: true };
    })()`);
  }
  async setInput(selector, value) {
    return await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return { ok: false };
      el.focus();
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true };
    })()`);
  }
  async scrollToTop() {
    await this.eval('window.scrollTo(0, 0)');
    await sleep(150);
  }
  async scrollToText(selector, textRegex) {
    return await this.eval(`(() => {
      const re = new RegExp(${JSON.stringify(textRegex)}, 'i');
      for (const el of document.querySelectorAll(${JSON.stringify(selector)})) {
        const t = (el.innerText || el.textContent || '').trim();
        if (re.test(t)) { el.scrollIntoView({ block: 'center' }); return true; }
      }
      return false;
    })()`);
  }
  async mouseMoveTo(selector) {
    const pt = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!pt) return false;
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
    await sleep(250);
    return true;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function seedDatabase(cdp, fixture, theme = 'dark') {
  await cdp.eval(`(async () => {
    const f = ${JSON.stringify(fixture)};
    localStorage.setItem('accent-trainer-theme', ${JSON.stringify(theme)});
    localStorage.setItem('ssb-studio:clip-loop-enabled', 'true');
    localStorage.setItem('ssb-studio:session-mode', 'standard');

    // Open existing Dexie DB without changing version
    const openReq = indexedDB.open('ModernRPAccentTrainerDB');
    const db = await new Promise((resolve, reject) => {
      openReq.onsuccess = () => resolve(openReq.result);
      openReq.onerror = () => reject(openReq.error);
    });

    const names = [...db.objectStoreNames];
    const clearTx = db.transaction(names, 'readwrite');
    for (const n of names) clearTx.objectStore(n).clear();
    await new Promise((res, rej) => { clearTx.oncomplete = res; clearTx.onerror = () => rej(clearTx.error); });

    const putAll = (store, items) => {
      if (!names.includes(store) || !items || !items.length) return;
      const tx = db.transaction([store], 'readwrite');
      const os = tx.objectStore(store);
      for (const it of items) os.put(it);
      return new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    };

    await putAll('userProgress', [{ id: 'singleton', ...f.userProgress }]);
    await putAll('dailyActivity', f.dailyActivity);
    await putAll('loggedSlips', f.loggedSlips);
    await putAll('ratingEvents', f.ratingEvents);
    await putAll('hiddenClips', f.hiddenClips.map((cid) => ({ clipId: cid, hiddenAt: f.updatedAt })));
    await putAll('clipBestScores', f.clipBestScores);
    await putAll('clipAnalyses', f.clipAnalyses);
    await putAll('freeSpeechAnalyses', f.freeSpeechAnalyses);
    await putAll('clipTextOverrides', f.clipTextOverrides);
    if (f._mainOnlyCustomClips) {
      await putAll('videoClips', f._mainOnlyCustomClips);
    }

    // Create a minimal valid 1-second silent WAV Blob for Delayed Audit state
    const sr = 16000;
    const len = sr * 2;
    const buf = new ArrayBuffer(44 + len);
    const dv = new DataView(buf);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, 'RIFF'); dv.setUint32(4, 36 + len, true); ws(8, 'WAVEfmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true);
    dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    ws(36, 'data'); dv.setUint32(40, len, true);
    const wavBlob = new Blob([buf], { type: 'audio/wav' });
    if (names.includes('recordings')) {
      const tx = db.transaction(['recordings'], 'readwrite');
      tx.objectStore('recordings').put({
        id: 'rec-parity-audit',
        promptText: 'Describe what you worked on today and one thing you want to finish tomorrow.',
        features: ['dark-l', 'weak-forms'],
        blob: wavBlob,
        mimeType: 'audio/wav',
        durationSec: 12,
        createdAt: f.updatedAt - 86400000,
      });
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
    }
    db.close();
  })()`);
}

async function run() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accent-cdp-'));
  let viteProc = null;
  let browserProc = null;
  let cdp = null;

  try {
    console.log('[OLD] Starting vite dev server in', WORKTREE);
    const viteBin = path.join(WORKTREE, 'node_modules', 'vite', 'bin', 'vite.js');
    viteProc = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
      cwd: WORKTREE,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    viteProc.stderr.on('data', () => {});
    await waitForHttp(BASE_URL);

    console.log('[OLD] Launching browser:', CHROME);
    browserProc = spawn(CHROME, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--autoplay-policy=no-user-gesture-required',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1160,820',
      'about:blank',
    ], { stdio: 'ignore' });

    await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/version`);
    const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    cdp = new CDP(pageTarget.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.setViewport(1160, 820, false);

    // ─── EMPTY / FRESH STATE ───────────────────────────────────────────
    await cdp.goto(BASE_URL, 1800);
    await cdp.shot('01-home-default-fresh', 'Fresh profile (defaults to Light theme)');

    await cdp.goto(BASE_URL + '#/free-speech', 900);
    await cdp.shot('40-freespeech-empty', 'Empty Free Speech history');

    await cdp.goto(BASE_URL + '#/dictionary', 1200);
    await cdp.shot('30-dictionary-default', 'Default Dictionary landing (frequent words)');

    await cdp.goto(BASE_URL + '#/clipper', 900);
    await cdp.shot('60-clipper-empty', 'Empty Quick Clipper');

    // ─── SEED RICH FIXTURE (DARK THEME) ────────────────────────────────
    await cdp.goto(BASE_URL, 1200);
    await seedDatabase(cdp, seeded, 'dark');
    await cdp.goto(BASE_URL, 1600);
    await cdp.scrollToTop();
    await cdp.shot('02-home-seeded-dark', 'Seeded Home (Dark mode)');

    // Home 5m Express
    await cdp.clickText('button', '5m Express');
    await sleep(200);
    await cdp.shot('04-home-5m-express', 'Switched to 5m Express mode');
    await cdp.clickText('button', '10m Standard');

    // Scroll to Quick Focused Practice & open select notes (native selects can't stay visually popped in headless)
    await cdp.scrollToText('h2,h3', 'Quick Focused Practice');
    await sleep(200);
    await cdp.shot('05-home-dropdown-feature', 'Quick Focused Practice filter controls (native <select>)');
    await cdp.shot('06-home-dropdown-speaker', 'Speaker filter <select> (alphabetical sort)');

    // Duration By Card
    await cdp.scrollToText('h2,h3', 'Practice Duration');
    await cdp.clickText('button', 'By Card');
    await sleep(250);
    await cdp.shot('07-home-duration-by-card', 'Practice Duration toggled to By Card');

    // Chart hover tooltip
    const hovered = await cdp.mouseMoveTo('svg[aria-label*="duration"] circle[r="9"], svg[aria-label*="Duration"] circle[r="9"]');
    if (!hovered) await cdp.mouseMoveTo('svg circle[r="9"]');
    await cdp.shot('08-home-chart-hover-tooltip', hovered ? 'Hover tooltip on SVG chart' : 'Tooltip selector not matched');

    // Home Light theme
    await cdp.eval(`localStorage.setItem('accent-trainer-theme', 'light')`);
    await cdp.goto(BASE_URL, 1200);
    await cdp.scrollToTop();
    await cdp.shot('03-home-seeded-light', 'Seeded Home (Light mode)');
    await cdp.eval(`localStorage.setItem('accent-trainer-theme', 'dark')`);

    // Mobile viewport check
    await cdp.setViewport(390, 844, true);
    await cdp.goto(BASE_URL, 1200);
    await cdp.shot('09-shell-mobile-viewport', 'Mobile responsive layout with bottom nav');
    await cdp.setViewport(1160, 820, false);

    // ─── PRACTICE SESSION ──────────────────────────────────────────────
    await cdp.goto(BASE_URL + '#/session?mode=sprint&clipId=0m60QbT85Tc_162_169', 3200);
    await cdp.scrollToTop();
    await cdp.shot('10-session-card-default', 'Default Practice Card (Video tabMode default in main)');

    await cdp.clickText('button', '^Video$');
    await sleep(300);
    await cdp.shot('11-session-card-mode-video', 'Video tab mode');

    await cdp.clickText('button', '^Plain$');
    await sleep(250);
    await cdp.shot('12-session-card-mode-plain', 'Plain tab mode');

    await cdp.clickText('button', '^Cues$');
    await sleep(250);
    await cdp.shot('13-session-card-mode-cues', 'Cues tab mode');

    await cdp.clickText('button', '^Rhythm$');
    await sleep(250);
    await cdp.shot('14-session-card-mode-rhythm', 'Rhythm tab mode');

    // Loop + speed 0.75x
    await cdp.clickText('button', '0.75');
    await cdp.clickAttr('button[aria-label*="Loop"], button[title*="Loop"]');
    await sleep(200);
    await cdp.shot('15-session-card-transport-state', 'Speed 0.75x + loop toggled');

    // Copy clip link feedback
    const copied = await cdp.clickAttr('button[aria-label*="Copy"], button[title*="Copy"]');
    await sleep(200);
    await cdp.shot('16-session-card-copy-feedback', copied ? 'Copy button pressed state' : 'Copy button not found');

    // Reading Guide popover
    const guideBtn = await cdp.clickAttr('button[aria-label*="guide" i], button[title*="guide" i]');
    await sleep(250);
    await cdp.shot('17-session-card-guide-open', guideBtn ? 'Reading Guide popover open' : 'Guide btn not found');
    if (guideBtn) await cdp.clickAttr('button[aria-label*="guide" i], button[title*="guide" i]');

    // Edit transcript
    const editBtn = await cdp.clickAttr('button[aria-label="Edit text"], button[title="Edit text"]');
    await sleep(250);
    await cdp.shot('18-session-card-edit-transcript', editBtn ? 'Inline transcript editor open' : 'Edit btn not found');
    if (editBtn) await cdp.clickText('button', 'Cancel');

    // Card menu (⋮)
    const menuBtn = await cdp.clickAttr('button[aria-label*="menu" i], button[aria-label*="actions" i], button[aria-haspopup="menu"]');
    await sleep(200);
    await cdp.shot('19-session-card-menu', menuBtn ? 'Card actions menu open' : 'Menu btn not found');
    if (menuBtn) await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });

    // AI analysis panel visible (scroll down left col if needed)
    await cdp.scrollToText('h3,div,span', 'AI Speech Analysis|Score|rubric|Nailed');
    await sleep(250);
    await cdp.shot('20-session-card-ai-analysis', 'Seeded 4-axis AI analysis panel + sparkline');

    // Word popover
    await cdp.scrollToTop();
    await sleep(200);
    const wordClicked = await cdp.clickText('button,span[role="button"]', '^world$|^real-world$|^social$');
    await sleep(350);
    await cdp.shot('22-session-word-popover', wordClicked ? 'WordQuickPopover open' : 'Word click not matched');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
    await sleep(150);

    // Slip-buster card
    await cdp.goto(BASE_URL + '#/session?mode=sprint&slipBuster=1', 2600);
    await cdp.shot('21-session-card-slip-badge', 'Slip Buster queue card with slip badge');

    // Standard daily session: graded next -> live -> audit -> summary
    await cdp.goto(BASE_URL + '#/session?mode=standard', 2600);
    await cdp.clickText('button', '^Clean$');
    await sleep(600);
    await cdp.shot('23-session-card-graded-next', 'After rating Clean (advanced to Card 2)');

    await cdp.goto(BASE_URL + '#/session?mode=standard&step=live', 800);
    await cdp.shot('24-session-live-transfer', '60s Live Transfer step');

    await cdp.goto(BASE_URL + '#/session?mode=standard&step=audit', 800);
    await cdp.shot('25-session-delayed-audit', 'Delayed Audit with previous-session WAV recording');

    await cdp.goto(BASE_URL + '#/session?mode=standard&step=summary', 800);
    await cdp.shot('26-session-summary-standard', 'Standard session summary');

    // 1-Card Sprint summary
    await cdp.goto(BASE_URL + '#/session?mode=sprint&count=1', 2200);
    await cdp.clickText('button', '^Clean$');
    await sleep(600);
    await cdp.shot('27-session-summary-single-sprint', '1-Card Sprint summary with Next Card');

    // ─── DICTIONARY ────────────────────────────────────────────────────
    await cdp.goto(BASE_URL + '#/dictionary', 1200);
    await cdp.setInput('input[type="search"], input[type="text"]', 'wat');
    await sleep(400);
    await cdp.shot('31-dictionary-suggest-dropdown', 'Autocomplete suggestion dropdown for "wat"');

    await cdp.setInput('input[type="search"], input[type="text"]', 'world');
    await cdp.clickText('button', 'Look up');
    await sleep(900);
    await cdp.shot('32-dictionary-lookup-world', 'Dictionary entry for "world"');

    await cdp.scrollToText('h2,h3,span,div', 'YouGlish');
    await sleep(1600);
    await cdp.shot('33-dictionary-youglish', 'Embedded YouGlish UK widget section');

    await cdp.scrollToText('h2,h3,span,div', 'SPOKEN EXAMPLES|Spoken Examples');
    await sleep(250);
    await cdp.shot('34-dictionary-speaker-filter', 'Spoken examples + speaker filter');

    await cdp.clickText('button', 'Show all');
    await sleep(300);
    await cdp.shot('35-dictionary-show-all', 'Expanded spoken examples list');

    await cdp.scrollToTop();
    await cdp.setInput('input[type="search"], input[type="text"]', 'zzznope');
    await cdp.clickText('button', 'Look up');
    await sleep(500);
    await cdp.shot('36-dictionary-missing-word', 'Nonexistent word lookup state');

    // ─── FREE SPEECH ───────────────────────────────────────────────────
    await cdp.goto(BASE_URL + '#/free-speech', 1000);
    await cdp.shot('45-freespeech-history-seeded', 'Seeded Free Speech 5-axis history + ScoreTrendChart');

    await cdp.clickAttr('button[aria-label*="Random" i], button[title*="Random" i], button[title*="sentence" i]');
    await sleep(300);
    await cdp.shot('41-freespeech-random-prompt', 'Random sentence prompt loaded');

    await cdp.clickText('button', 'Full Cues|Cues');
    await sleep(250);
    await cdp.shot('42-freespeech-mode-cues', 'Free Speech preview in Full Cues mode');

    await cdp.clickText('button', '^Plain$');
    await sleep(250);
    await cdp.shot('43-freespeech-mode-plain', 'Free Speech preview in Plain mode');

    const fsGuide = await cdp.clickAttr('button[aria-label*="guide" i], button[title*="guide" i]');
    await sleep(250);
    await cdp.shot('44-freespeech-guide-open', fsGuide ? 'Free Speech guide popover' : 'Guide btn not found');
    if (fsGuide) await cdp.clickAttr('button[aria-label*="guide" i], button[title*="guide" i]');

    const prevClicked = await cdp.clickAttr('button[aria-label*="previous" i], button[aria-label*="older" i]');
    await sleep(250);
    await cdp.shot('46-freespeech-history-nav', prevClicked ? 'Cycled to older Free Speech attempt' : 'Prev btn not matched');

    // ─── LIBRARY ───────────────────────────────────────────────────────
    await cdp.goto(BASE_URL + '#/library', 1000);
    await cdp.shot('50-library-clips-all', 'Library default Clips tab (All Clips)');

    await cdp.setInput('input[placeholder*="Filter" i], input[placeholder*="Search" i], input[type="search"]', 'medium');
    await sleep(300);
    await cdp.shot('51-library-clips-search', 'Filtered clips by query "medium"');
    await cdp.setInput('input[placeholder*="Filter" i], input[placeholder*="Search" i], input[type="search"]', '');
    await sleep(250);
    await cdp.shot('52-library-clips-filter-dropdown', 'Library filter bar (native <select>)');

    await cdp.clickText('button', 'Custom Clips');
    await sleep(250);
    await cdp.shot('53-library-clips-custom', 'Custom Clips scope');

    await cdp.clickText('button', 'Hidden Clips');
    await sleep(250);
    await cdp.shot('54-library-clips-hidden', 'Hidden Clips scope');

    await cdp.clickText('button', '^Accents');
    await sleep(350);
    await cdp.shot('55-library-accents-tab', 'Accents tab with ScoreTrendSparkline');

    const accPr = await cdp.clickText('button', '^Practice$');
    await sleep(900);
    await cdp.shot('56-library-accents-practice-modal', accPr ? 'Inline ClipPracticeCard modal in Accents tab' : 'Practice btn missing');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
    await sleep(200);

    await cdp.clickText('button', 'Slip Log');
    await sleep(250);
    await cdp.shot('57-library-slips-tab', 'Slip Log tab (queued + mastered)');

    await cdp.clickText('button', 'Feature Progress');
    await sleep(250);
    await cdp.shot('58-library-progress-tab', 'Feature Progress Drill vs Live matrix');

    await cdp.scrollToText('button,h3,div', 'Minimal Pairs');
    await cdp.clickText('button,summary', 'Minimal Pairs');
    await sleep(250);
    await cdp.shot('59-library-minimal-pairs-open', 'Expanded Minimal Pairs Quick Reference');

    // ─── CLIPPER ───────────────────────────────────────────────────────
    await cdp.goto(BASE_URL + '#/clipper?videoUrl=https://www.youtube.com/watch?v=0m60QbT85Tc&startSec=162&endSec=169&speaker=Mark&transcript=We+could+move+a+game', 1800);
    await cdp.shot('61-clipper-prefilled-from-dict', 'Clipper prefilled from Dictionary example');

    await cdp.goto(BASE_URL + '#/clipper?clipId=custom-parity-01', 1500);
    await cdp.shot('62-clipper-edit-custom', 'Clipper editing custom clip');

    await cdp.scrollToText('label,span,div', 'Primary');
    await cdp.shot('63-clipper-feature-dropdown', 'Clipper primary & secondary feature controls');

    // ─── MODALS ────────────────────────────────────────────────────────
    await cdp.goto(BASE_URL, 900);
    await cdp.clickAttr('header button[aria-label="+ Log Slip"]');
    await sleep(250);
    await cdp.shot('70-modal-log-slip', 'Log Slip modal open');

    await cdp.setInput('#slip-word-input', 'world');
    await cdp.clickText('button', 'Queue Slip');
    await sleep(500);
    await cdp.shot('72-modal-log-slip-submitted', 'Post-submit confirmation with matching clips');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
    await sleep(200);

    await cdp.clickAttr('header button[aria-label*="sync" i]');
    await sleep(250);
    await cdp.shot('73-modal-account-sync', 'Cloud Sync & Account modal (includes AiSettingsForm)');
    await cdp.scrollToText('label,div', 'Gemini API Key');
    await sleep(200);
    await cdp.shot('74-modal-ai-settings', 'AI Settings form inside Cloud Sync modal');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });

    fs.writeFileSync(path.join(OUT_DIR, '_log.json'), JSON.stringify(log, null, 2));
    console.log(`[OLD] Done! Captured ${log.filter((x) => x.status === 'ok').length} screenshots.`);
  } finally {
    if (cdp) cdp.close();
    if (browserProc) try { browserProc.kill(); } catch {}
    if (viteProc) try { viteProc.kill(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error('[OLD] FAILED:', err);
  process.exit(1);
});
