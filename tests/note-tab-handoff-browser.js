'use strict';

// Production workspace and local service, with a disposable vault and profile.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require(process.env.RELATUM_PLAYWRIGHT || 'playwright');
const native = process.argv.includes('--webview2');
const realIme = native && process.argv.includes('--real-ime');
const captureFrames = process.argv.includes('--capture-frames');
const baseline = process.argv.find(arg => arg.startsWith('--baseline='))?.slice(11);
const repository = path.resolve(__dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-note-handoff-'));
const notes = path.join(root, 'notes');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = { baseline, native, realIme, cases: [] };
const fixture = (name, size = 1) => Array.from({ length: size }, (_, index) =>
  `## ${name} ${index}\n\n${'这是一段用来检查正文行位置、分页和滚动的文字。'.repeat(16)}\n\n`).join('');
fs.mkdirSync(notes);
for (const name of ['Alpha', 'Beta', 'Gamma', 'Failure', 'Race', 'Close-target', 'Close-active', 'Minimize', 'Undo']) {
  fs.writeFileSync(path.join(notes, `${name}.md`), fixture(name, 32));
}
for (const mode of ['live', 'reading']) {
  fs.writeFileSync(path.join(notes, `Picture-${mode}.md`), `## 图前标题\n\n![Layout](slow.svg)\n\nPOSITION ${mode}\n`);
}
for (const mode of ['live', 'source', 'reading']) {
  fs.writeFileSync(path.join(notes, `Title-${mode}.md`),
    'POSITION first paragraph\n\n$$\n\\frac{(z-1)^2}{(z-1)^3(z+i)^2}\n$$\n\n' + fixture('Additional content', 32));
}
fs.writeFileSync(path.join(notes, 'slow.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#a9c2b8"/></svg>');

async function source(file) {
  return baseline ? execFileSync('git', ['show', baseline + ':assets/' + file],
    { cwd: repository, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true })
    : fs.promises.readFile(path.join(repository, 'assets', file), 'utf8');
}

function typeIntoNativeNote(python, pid, keys) {
  const script = `import ctypes as c, sys, time
from ctypes import wintypes as w
api = c.windll.user32
api.GetForegroundWindow.restype = w.HWND
def foreground():
    window = api.GetForegroundWindow()
    owner = w.DWORD()
    thread = api.GetWindowThreadProcessId(window, c.byref(owner))
    if owner.value != int(sys.argv[1]):
        raise SystemExit('The isolated Relatum window must have foreground focus')
    return window, thread
window, thread = foreground()
if api.GetKeyboardLayout(thread) & 0xffff != 0x0804:
    layouts = (c.c_void_p * 32)()
    available = (layout for layout in layouts[:api.GetKeyboardLayoutList(len(layouts), layouts)] if layout & 0xffff == 0x0804)
    chinese = next(available, None)
    if chinese:
        api.PostMessageW(w.HWND(window), 0x0050, 0, w.LPARAM(chinese))
        time.sleep(0.35)
for char in sys.argv[2]:
    _, thread = foreground()
    if api.GetKeyboardLayout(thread) & 0xffff != 0x0804:
        raise SystemExit('The isolated Relatum window must have a Chinese keyboard layout')
    key = ord(char.upper())
    api.keybd_event(key, 0, 0, 0)
    api.keybd_event(key, 0, 2, 0)
    time.sleep(0.04)
`;
  execFileSync(python, ['-B', '-c', script, String(pid), keys], { windowsHide: true });
}

async function main() {
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const endpoint = 'http://127.0.0.1:' + socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const port = new URL(endpoint).port;
  const python = (native && process.env.RELATUM_WEBVIEW_PYTHON) || process.env.RELATUM_PYTHON || 'python';
  const server = spawn(python, native ? ['-B', 'desktop.py'] : ['-B', 'app.py', '--no-browser', '--port', port], {
    cwd: repository, windowsHide: true, env: { ...process.env, RELATUM_DATA_ROOT: root,
      ...(native ? { LOCALAPPDATA: root, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port } : {}) },
  });
  let browser, logs = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { logs = (logs + data).slice(-6000); });
  try {
    let ready = false;
    for (let i = 0; !ready && i < 100 && server.exitCode == null; i++) {
      try { ready = (await fetch(endpoint + (native ? '/json/version' : '/api/runtime'))).ok; } catch (_) {}
      if (!ready) await pause(100);
    }
    assert(ready, 'isolated host is ready\n' + logs);
    browser = native ? await chromium.connectOverCDP(endpoint)
      : await chromium.launch({ headless: true, executablePath: process.env.RELATUM_EDGE_PATH });
    let page;
    if (native) for (let i = 0; !page && i < 100; i++) {
      page = browser.contexts()[0]?.pages().find(page => page.url().startsWith('http://127.0.0.1'));
      if (!page) await pause(100);
    } else page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    assert(page, 'isolated app opens its local workspace\n' + logs);
    if (native) await page.waitForLoadState('load');
    const origin = native ? new URL(page.url()).origin : endpoint;
    page.setDefaultTimeout(12000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = [], fileReads = [];
    page.on('pageerror', error => errors.push(error.stack || error.message));
    page.on('request', request => { const url = new URL(request.url()); if (url.pathname === '/api/note') fileReads.push(url.searchParams.get('path')); });
    await page.addInitScript(() => {
      localStorage.setItem('canvas:startWorkspace:v1', 'notes');
      localStorage.setItem('canvas:noteGraphPreload:v1', '0');
      localStorage.setItem('canvas:noteSystem:v1', JSON.stringify({ prefetch: false, cache: 'standard', animations: false }));
    });
    const workspace = (await source('note-workspace.js')).replace('  window.CanvasNoteWorkspace = {',
      '  window.H = { state, openNote, setViewMode, flushSave, get editor() { return liveEditor; } };\n  window.CanvasNoteWorkspace = {');
    await page.route('**/note-workspace.js*', route => route.fulfill({ contentType: 'text/javascript', body: workspace }));
    if (baseline) for (const [file, type] of [['styles.css', 'text/css'], ['note-live-editor.js', 'text/javascript']]) {
      const body = await source(file);
      await page.route('**/' + file + '*', route => route.fulfill({ contentType: type + ';charset=utf-8', body }));
    }
    if (baseline) {
      const index = await source('index.html');
      await page.route('**/index.html*', async route => {
        const response = await route.fetch();
        let body = await response.text();
        if (!index.includes('data-note-surface=')) {
          body = body.replace(/<div class="note-document-surface"[^>]*>([\s\S]*?aria-label="Markdown 阅读模式" hidden><\/div>)\s*<\/div>/, '$1');
        }
        if (!index.includes('note-inline-title-template')) {
          body = body.replace(/<template data-role="note-inline-title-template">([\s\S]*?)<\/template>/, '$1');
        }
        await route.fulfill({ response, body });
      });
    }
    await page.goto(native && !baseline ? page.url() : origin + '/index.html');
    await page.waitForFunction(() => window.H?.state.initialized && H.state.active && H.editor);
    await page.evaluate(() => document.fonts.ready);
    const open = name => page.evaluate(name => H.openNote(name, { reuseActiveTab: false }), name);
    const mode = name => page.evaluate(name => H.setViewMode(name), name);
    const active = name => page.waitForFunction(name => window.CanvasNoteWorkspace.currentPath === name, name);
    const nextPaint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    assert(await open('Alpha.md'));
    await mode('reading');
    const before = await page.evaluate(() => {
      window.oldTabSlot = document.querySelector('[data-role="note-tabs"] [role="tab"]');
      return document.querySelector('.note-tab-actions').getBoundingClientRect().left;
    });
    const replacement = url => url.pathname === '/api/note' && url.searchParams.get('path') === 'Beta.md';
    let finishRead;
    const pausedRead = new Promise(resolve => { finishRead = resolve; });
    const startedRead = page.waitForRequest(request => replacement(new URL(request.url())));
    await page.route(replacement, async route => { await pausedRead; await route.continue(); });
    try {
      await page.locator('[data-role="note-tree"] [data-note-path="Beta.md"]').click();
      await startedRead;
      const waiting = await page.evaluate(async () => {
        const frames = [];
        for (let index = 0; index < 6; index++) {
          await new Promise(requestAnimationFrame);
          const strip = document.querySelector('[data-role="note-tabs"]');
          frames.push({
            paths: [...strip.children].map(tab => tab.dataset.noteTabPath),
            selected: strip.querySelector('[aria-selected="true"]').dataset.noteTabPath,
            breadcrumb: document.querySelector('[data-role="note-current-path"] .is-file').textContent,
            path: CanvasNoteWorkspace.currentPath,
            shown: document.querySelector('[data-role="note-reading-view"]').textContent.includes('Alpha 0'),
            actionX: document.querySelector('.note-tab-actions').getBoundingClientRect().left,
          });
        }
        return frames;
      });
      finishRead();
      await active('Beta.md');
      const committed = await page.evaluate(() => {
        const strip = document.querySelector('[data-role="note-tabs"]');
        return { paths: [...strip.children].map(tab => tab.dataset.noteTabPath), sameSlot: strip.firstElementChild === window.oldTabSlot };
      });
      report.cases.push({ kind: 'replace-file-tree-tab', waiting, committed });
      if (!baseline) {
        for (const frame of waiting) assert.deepEqual(frame, {
          paths: ['Alpha.md'], selected: 'Alpha.md', breadcrumb: 'Alpha.md', path: 'Alpha.md', shown: true, actionX: before,
        }, 'each waiting frame keeps the same tab, actions and visible note');
        assert.deepEqual(committed, { paths: ['Beta.md'], sameSlot: true }, 'ordinary file click replaces the original slot in place');
      }
    } finally { finishRead(); await page.unroute(replacement); }

    for (const view of ['live', 'source', 'reading']) {
      assert(await open('Alpha.md')); await mode(view); assert(await open('Beta.md')); await nextPaint();
      const reads = fileReads.length;
      const samples = await page.evaluate(async () => {
        const surfaces = new Set([H.editor]);
        const results = [];
        for (let index = 0; index < 16; index++) {
          const name = index % 2 ? 'Beta.md' : 'Alpha.md';
          const started = performance.now();
          const tab = [...document.querySelectorAll('[data-note-tab-path]')].find(tab => tab.dataset.noteTabPath === name);
          tab.click();
          const pending = tab.getAttribute('aria-busy') === 'true';
          let frames = 0;
          do { await new Promise(requestAnimationFrame); frames++; }
          while (CanvasNoteWorkspace.currentPath !== name && frames < 120);
          surfaces.add(H.editor);
          results.push({ frames, ms: performance.now() - started, pending });
        }
        return { results, surfaces: surfaces.size };
      });
      assert.equal(fileReads.length, reads, 'hot tabs perform no body reads');
      const p95Frames = samples.results.map(row => row.frames).sort((a, b) => a - b)[Math.ceil(samples.results.length * .95) - 1];
      report.cases.push({ view, kind: 'hot', p95Frames, ...samples });
      if (!baseline) {
        assert.equal(samples.surfaces, 2, 'two alternating tabs reuse two editor surfaces');
        assert(samples.results.every(sample => sample.pending), 'the click provides synchronous pending feedback');
        assert(p95Frames <= 2, `${view} hot tab p95 stayed within two frames`);
      }
    }

    for (const view of ['live', 'source', 'reading']) {
      await mode(view); assert(await open('Beta.md')); await nextPaint();
      const name = `Title-${view}.md`;
      const recording = captureFrames ? await page.context().newCDPSession(page) : null;
      if (recording) {
        let index = 0;
        recording.on('Page.screencastFrame', ({ data, sessionId }) => {
          fs.writeFileSync(path.join(root, `${name}-${String(index++).padStart(3, '0')}.png`), data, 'base64');
          recording.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        });
        await recording.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
      }
      const frames = await page.evaluate(async name => {
        const frames = [];
        const sample = () => {
          const title = document.querySelector('[data-role="note-inline-title"]');
          const host = document.querySelector(H.state.viewMode === 'reading' ? '[data-role="note-reading-view"]' : '[data-role="note-editor"]');
          const scroller = host.querySelector('.cm-scroller') || host;
          const box = scroller.getBoundingClientRect(), titleBox = title.getBoundingClientRect();
          const marker = [...host.querySelectorAll('.cm-line, p')].find(line => line.textContent === 'POSITION first paragraph');
          const tabs = document.querySelector('[data-role="note-tabs"]');
          return { path: CanvasNoteWorkspace.currentPath, title: title.value,
            selected: tabs.querySelector('[aria-selected="true"]')?.dataset.noteTabPath,
            breadcrumb: document.querySelector('[data-role="note-current-path"] .is-file')?.textContent,
            shown: titleBox.height > 0 && titleBox.top >= box.top - 1 && titleBox.bottom <= box.bottom,
            titleY: titleBox.top, top: scroller.scrollTop, y: marker?.getBoundingClientRect().top,
            tabCount: tabs.childElementCount };
        };
        frames.push(sample());
        const row = [...document.querySelectorAll('[data-role="note-tree"] [data-note-path]')]
          .find(row => row.dataset.notePath === name);
        row.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
        let shown = 0;
        for (let index = 0; index < 180 && shown < 10; index++) {
          await new Promise(requestAnimationFrame);
          const frame = sample();
          frames.push(frame);
          if (frame.path === name) shown++;
        }
        return frames;
      }, name);
      if (recording) {
        await recording.send('Page.stopScreencast');
        await recording.detach();
      }
      const target = frames.filter(frame => frame.path === name);
      assert(target.length >= 2, 'capture the first and settled target frames');
      const drift = Math.max(...target.map(frame => Math.max(Math.abs(frame.y - target.at(-1).y), Math.abs(frame.titleY - target.at(-1).titleY))));
      report.cases.push({ view, kind: 'title-at-start', drift, frames });
      if (!baseline) {
        assert(frames.every(frame => frame.path === frame.selected && frame.path === frame.breadcrumb
          && frame.title === frame.path.slice(0, -3) && frame.tabCount === frames[0].tabCount), JSON.stringify(frames));
        assert(target.every(frame => frame.shown && frame.top === 0 && Number.isFinite(frame.y)),
          'the filename and first paragraph are visible at the saved top from the first frame: ' + JSON.stringify(target));
        assert(drift <= 2, 'the first paragraph and title keep their layout across the handoff');
      }
    }

    for (const view of ['live', 'reading']) {
      await mode(view); assert(await open('Beta.md')); await nextPaint();
      const asset = url => url.pathname === '/api/note-asset' && url.searchParams.get('note') === `Picture-${view}.md`;
      let release;
      const wait = new Promise(resolve => { release = resolve; });
      await page.route(asset, async route => { await wait; await route.continue().catch(() => {}); });
      const name = `Picture-${view}.md`;
      const tabCount = await page.locator('[data-role="note-tabs"] > [role="tab"]').count();
      const initiated = page.evaluate(name => {
        window.framesForHandoff = [];
        const start = performance.now();
        function sample() {
          const host = document.querySelector(H.state.viewMode === 'reading' ? '[data-role="note-reading-view"]' : '[data-role="note-editor"]');
          const line = [...host.querySelectorAll('.cm-line, p')].find(line => line.textContent.startsWith('POSITION '));
          const image = host.querySelector('img[alt="Layout"]');
          framesForHandoff.push({ path: CanvasNoteWorkspace.currentPath, ms: performance.now() - start,
            tabCount: document.querySelector('[data-role="note-tabs"]').childElementCount,
            y: line?.getBoundingClientRect().top, reserved: image?.getBoundingClientRect().height, visible: getComputedStyle(host).visibility });
          if (window.captureNoteHandoff) requestAnimationFrame(sample);
        }
        window.captureNoteHandoff = true;
        requestAnimationFrame(sample);
        const row = [...document.querySelectorAll('[data-note-path]')].find(row => row.dataset.notePath === name);
        row.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true, button: 0 }));
      }, name);
      try {
        await initiated; await active(name); await nextPaint();
        release();
        await page.waitForFunction(() => [...document.querySelectorAll('[data-role="note-editor"] img, [data-role="note-reading-view"] img')]
          .some(image => image.alt === 'Layout' && image.naturalHeight === 400));
        await nextPaint();
        const frames = await page.evaluate(() => { window.captureNoteHandoff = false; return framesForHandoff; });
        const target = frames.filter(frame => frame.path === name && Number.isFinite(frame.y));
        assert(target.length >= 2, 'capture first and decoded frames');
        const drift = Math.max(...target.map(frame => Math.abs(frame.y - target[0].y)));
        report.cases.push({ view, kind: 'cold-image', drift, frames });
        if (!baseline) {
          assert(frames.every(frame => ['Beta.md', name].includes(frame.path) && frame.visible === 'visible'), 'only the preceding or correctly committed note is visible');
          assert(frames.every(frame => frame.tabCount === tabCount + Number(frame.path === name)), 'Ctrl+click adds exactly one tab on commit');
          assert(Math.abs(target[0].reserved - target.at(-1).reserved) <= 1, 'first target frame already reserves the decoded height at this width');
          assert(drift <= 2, 'decoded image keeps text within 2 CSS px');
        }
      } finally { release(); await page.unroute(asset); }
    }

    if (!baseline) {
      for (const view of ['live', 'source', 'reading']) {
        await mode(view); assert(await open('Gamma.md'));
        const samples = await page.evaluate(async view => {
          const area = () => view === 'reading'
            ? document.querySelector('[data-role="note-reading-view"]') : H.editor.view.scrollDOM;
          H.editor.cancelViewportRestore();
          RelatumNoteLiveEditor.cancelViewportRestore(area());
          for (let frame = 0; frame < 4; frame++) {
            area().scrollTop = area().scrollHeight;
            await new Promise(requestAnimationFrame);
          }
          await H.openNote('Beta.md', { reuseActiveTab: false });
          const saved = H.state.documentCache.get('Gamma.md').viewport;
          const value = RelatumNoteSystem.read();
          window.dispatchEvent(new CustomEvent('relatum:note-system', { detail: { previous: value, value, clear: true } }));
          const opening = H.openNote('Gamma.md', { reuseActiveTab: false });
          const frames = [];
          for (let frame = 0; frame < 180 && frames.length < 8; frame++) {
            await new Promise(requestAnimationFrame);
            if (CanvasNoteWorkspace.currentPath === 'Gamma.md') {
              frames.push(area().scrollHeight - area().scrollTop - area().clientHeight);
            }
          }
          return { frames, saved: saved?.edge, opened: await opening };
        }, view);
        report.cases.push({ view, kind: 'reopen-at-end', ...samples });
        assert(samples.opened && samples.saved === 'end' && samples.frames.length === 8
          && samples.frames.every(distance => Math.abs(distance) <= 1),
        'the saved document end is shown from the first target frame: ' + JSON.stringify(samples));
      }
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const transitions = await page.evaluate(() => {
        RelatumNoteSystem.update({ animations: true });
        const tab = document.querySelector('.note-tab.active');
        return ['default', 'claude', 'sky', 'apple'].map(theme => {
          RelatumNoteTheme.apply(theme);
          return getComputedStyle(tab).transitionDuration;
        });
      });
      assert.deepEqual(transitions, ['0s', '0s', '0s', '0s'], 'selection colors switch immediately in every note theme');
      await page.evaluate(() => RelatumNoteTheme.apply('default'));
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await mode('live'); assert(await open('Gamma.md'));
      let release, started;
      const gate = new Promise(resolve => { release = resolve; }), read = new Promise(resolve => { started = resolve; });
      const race = url => url.pathname === '/api/note' && url.searchParams.get('path') === 'Race.md';
      await page.route(race, async route => { started(); await gate; await route.continue(); });
      const pending = open('Race.md');
      await read;
      assert.equal(await page.locator('[data-role="note-tabs"]').getAttribute('aria-busy'), 'true');
      assert.equal(await page.locator('[data-note-tab-path="Race.md"]').count(), 0, 'an unfinished open has no tab slot');
      assert.equal(await page.evaluate(() => CanvasNoteWorkspace.currentPath), 'Gamma.md');
      assert(await open('Beta.md')); release(); assert.equal(await pending, false);
      assert.equal(await page.evaluate(() => CanvasNoteWorkspace.currentPath), 'Beta.md');
      await page.unroute(race);
      await page.route(url => url.pathname === '/api/note' && url.searchParams.get('path') === 'Failure.md',
        route => route.fulfill({ status: 500, json: { error: 'isolated test failure' } }));
      assert.equal(await open('Failure.md'), false);
      assert.equal(await page.evaluate(() => CanvasNoteWorkspace.currentPath), 'Beta.md');
      assert.equal(await page.locator('[data-note-surface="preparing"], [data-role="note-tabs"][aria-busy="true"], .note-tab[aria-busy="true"], [data-note-tab-path="Failure.md"]').count(), 0);
      assert.equal(await page.locator('[data-note-surface="active"]').getAttribute('inert'), null);

      assert(await open('Close-target.md')); assert(await open('Close-active.md'));
      const clearUnused = () => page.evaluate(() => {
        const value = RelatumNoteSystem.read();
        window.dispatchEvent(new CustomEvent('relatum:note-system', { detail: { previous: value, value, clear: true } }));
      });
      await clearUnused();
      const closePath = url => url.pathname === '/api/note' && url.searchParams.get('path') === 'Close-target.md';
      const closingTab = page.locator('[data-note-tab-path="Close-active.md"]');
      const closer = closingTab.locator('[data-note-tab-close]');
      const failClose = route => route.fulfill({ status: 500, json: { error: 'isolated close target failure' } });
      await page.route(closePath, failClose);
      await Promise.all([page.waitForResponse(response => closePath(new URL(response.url()))), closer.click()]);
      await page.waitForFunction(() => !H.state.openingPath);
      assert.equal(await closingTab.getAttribute('aria-selected'), 'true', 'a failed adjacent open leaves the current tab selected');
      await page.unroute(closePath, failClose);
      let finishClose;
      const closeGate = new Promise(resolve => { finishClose = resolve; });
      const closeRead = page.waitForRequest(request => closePath(new URL(request.url())));
      await page.route(closePath, async route => { await closeGate; await route.continue(); });
      try {
        await closer.click();
        await closeRead;
        await nextPaint();
        assert.equal(await closingTab.getAttribute('aria-selected'), 'true');
        assert.equal(await page.locator('[data-role="note-inline-title"]').inputValue(), 'Close-active');
        finishClose();
        await active('Close-target.md');
        assert.equal(await closingTab.count(), 0);
        assert.equal(await page.locator('[data-role="note-inline-title"]').inputValue(), 'Close-target');
      } finally { finishClose(); await page.unroute(closePath); }

      const minimizePath = url => url.pathname === '/api/note' && url.searchParams.get('path') === 'Minimize.md';
      let finishMinimize;
      const minimizeGate = new Promise(resolve => { finishMinimize = resolve; });
      const minimizeRead = page.waitForRequest(request => minimizePath(new URL(request.url())));
      await page.route(minimizePath, async route => { await minimizeGate; await route.continue(); });
      try {
        const pending = open('Minimize.md');
        await minimizeRead;
        await page.evaluate(() => {
          document.documentElement.dataset.desktopMinimized = '1';
          dispatchEvent(new Event('canvasdesktop:visibility'));
        });
        finishMinimize();
        assert.equal(await pending, false);
        await page.evaluate(() => {
          delete document.documentElement.dataset.desktopMinimized;
          dispatchEvent(new Event('canvasdesktop:visibility'));
        });
        assert.equal(await page.locator('[data-role="note-inline-title"]').inputValue(), 'Close-target');
        assert.equal(await page.locator('[data-note-surface="preparing"], [data-note-tab-path="Minimize.md"]').count(), 0);
      } finally { finishMinimize(); await page.unroute(minimizePath); }

      assert(await open('Undo.md'));
      await page.evaluate(() => { window.undoEditor = H.editor; });
      const savePath = request => new URL(request.url()).pathname === '/api/note-save' && request.postDataJSON()?.path === 'Undo.md';
      let finishSave;
      const saveGate = new Promise(resolve => { finishSave = resolve; });
      const saveRead = page.waitForRequest(savePath);
      const holdSave = async route => { await saveGate; await route.continue(); };
      await page.route('**/api/note-save', holdSave);
      try {
        await page.keyboard.insertText('Undo marker ');
        const beforeRevision = await page.evaluate(() => H.state.current.revision);
        assert(await open('Gamma.md'));
        await saveRead;
        finishSave();
        await page.waitForFunction(revision => H.state.documentCache.get('Undo.md').revision !== revision, beforeRevision);
        assert(await open('Undo.md'));
        assert.equal(await page.evaluate(() => H.editor === window.undoEditor), true, 'saving a parked note retains its editor');
        await page.keyboard.press('Control+z');
        assert.equal(await page.evaluate(() => H.editor.snapshot().value), fixture('Undo', 32), 'undo survives a save completing in the background');
        await page.evaluate(() => H.flushSave());
      } finally { finishSave(); await page.unroute('**/api/note-save', holdSave); }
      assert(await open('Beta.md'));

      const cdp = await page.context().newCDPSession(page);
      await page.evaluate(() => {
        const view = H.editor.view;
        view.dispatch({ selection: { anchor: 0 }, scrollIntoView: true }); view.focus();
      });
      if (realIme) typeIntoNativeNote(python, server.pid, 'nihao');
      else await cdp.send('Input.imeSetComposition', { text: 'nihao', selectionStart: 5, selectionEnd: 5 });
      await page.waitForFunction(() => H.editor.inputPending);
      const switching = open('Alpha.md');
      await nextPaint();
      assert.equal(await page.evaluate(() => CanvasNoteWorkspace.currentPath), 'Beta.md', 'editor input settles before handoff');
      assert.equal(fs.readFileSync(path.join(notes, 'Beta.md'), 'utf8'), fixture('Beta', 32));
      if (realIme) typeIntoNativeNote(python, server.pid, ' ');
      else await cdp.send('Input.insertText', { text: '你好' });
      assert(await switching);
      await page.evaluate(() => H.flushSave(H.state.documentCache.get('Beta.md')));
      assert.equal(fs.readFileSync(path.join(notes, 'Beta.md'), 'utf8'), '你好' + fixture('Beta', 32));
      assert.equal(fs.readFileSync(path.join(notes, 'Alpha.md'), 'utf8'), fixture('Alpha', 32));
      await cdp.detach();
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(report.cases.map(({ view, kind, p95Frames, drift }) => ({ view, kind, p95Frames, drift }))));
  } finally {
    fs.writeFileSync(path.join(root, 'handoff-report.json'), JSON.stringify(report, null, 2));
    console.log('Note handoff report: ' + root);
    await browser?.close(); server.kill();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
