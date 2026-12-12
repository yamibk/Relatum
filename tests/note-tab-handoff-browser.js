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
const longReading = process.argv.includes('--long-reading');
const baselineDirectory = longReading && process.argv.find(arg => arg.startsWith('--baseline-dir='))?.slice('--baseline-dir='.length);
const repository = path.resolve(__dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-note-handoff-'));
const notes = path.join(root, 'notes');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = { baseline: baseline || baselineDirectory || undefined, native, realIme, cases: [] };
const fixture = (name, size = 1) => Array.from({ length: size }, (_, index) =>
  `## ${name} ${index}\n\n${'这是一段用来检查正文行位置、分页和滚动的文字。'.repeat(16)}\n\n`).join('');
fs.mkdirSync(notes);
for (let i = 0; i < 36; i++) fs.writeFileSync(path.join(notes, 'Stress' + i + '.md'), fixture('Stress' + i, 8));
fs.writeFileSync(path.join(notes, 'HD.md'), '# Screenshots\n\n' +
  Array.from({ length: 3 }, (_, i) => '![Screenshot](HD-' + i + '.png)\n\nBelow ' + i).join('\n\n'));
for (const name of ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Failure', 'Race', 'Close-target', 'Close-active', 'Minimize', 'Undo']) {
  fs.writeFileSync(path.join(notes, `${name}.md`), fixture(name, 32));
}
for (const suffix of ['A', 'B']) {
  fs.writeFileSync(path.join(notes, `Cache-characters-${suffix}.md`), ('abcdefghij '.repeat(12) + '\n').repeat(1650));
  fs.writeFileSync(path.join(notes, `Cache-elements-${suffix}.md`), 'A paragraph with **bold** and *italic*.\n\n'.repeat(670));
}
for (const mode of ['live', 'reading']) {
  fs.writeFileSync(path.join(notes, `Picture-${mode}.md`), `## 图前标题\n\n![Layout](slow.svg)\n\nPOSITION ${mode}\n`);
}
for (const mode of ['live', 'source', 'reading']) {
  fs.writeFileSync(path.join(notes, `Title-${mode}.md`),
    'POSITION first paragraph\n\n$$\n\\frac{(z-1)^2}{(z-1)^3(z+i)^2}\n$$\n\n' + fixture('Additional content', 32));
}
fs.writeFileSync(path.join(notes, 'slow.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#a9c2b8"/></svg>');
for (const policy of ['fast', 'balanced', 'complete']) {
  fs.writeFileSync(path.join(notes, policy + '.md'), '# Image policy\n\n![Delayed](slow.svg)\n\nAfter image');
}

const readingFixtures = [['Alpha.md', 32], ['Reading-medium.md', 370], ['Reading-large.md', 1100]];
if (longReading) {
  for (const [name, sections] of readingFixtures.slice(1)) fs.writeFileSync(path.join(notes, name), fixture(name, sections));
  fs.writeFileSync(path.join(notes, 'Reading-state.md'), '## First heading\n\nFolding this section hides this paragraph.\n\n'
    + '## Second heading\n\n> [!note]+ Example\n>\n> Callout content.\n\nA footnote[^first].\n\n'
    + fixture('Scrollable text', 30) + '## Last heading\n\nUnique footer marker.\n\n[^first]: A note at the bottom.\n');
}

async function source(file) {
  if (baselineDirectory) {
    const snapshot = path.join(baselineDirectory, file);
    if (fs.existsSync(snapshot)) return fs.promises.readFile(snapshot, 'utf8');
  }
  return baseline ? execFileSync('git', ['show', baseline + ':assets/' + file],
    { cwd: repository, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true })
    : fs.promises.readFile(path.join(repository, 'assets', file), 'utf8');
}

async function measureReading(page, open, mode, nextPaint) {
  await mode('reading');
  for (const [name] of readingFixtures) {
    const samples = await page.evaluate(async name => {
      const timings = [];
      const renderer = window.RelatumNoteLiveEditor, prepare = renderer.prepareReadingMarkdown;
      let compilations = 0;
      if (prepare) renderer.prepareReadingMarkdown = function (...args) { compilations++; return prepare.apply(this, args); };
      const frame = () => new Promise(requestAnimationFrame);
      try {
        for (const cold of [true, false]) {
          for (let i = 0; i < 9; i++) {
            if (!await H.openNote('Delta.md', { reuseActiveTab: false })) throw Error('Cannot open comparison note');
            H.dropParkedViews();
            if (cold) H.state.documentCache.delete(name);
            await frame();
            compilations = 0;
            const started = performance.now();
            if (!await H.openNote(name, { reuseActiveTab: false })) throw Error(`Cannot open ${name}`);
            await frame();
            const area = document.querySelector('[data-role="note-reading-view"]');
            const height = area.scrollHeight, top = area.scrollTop;
            timings.push({ cold, ms: performance.now() - started, compilations, editor: !!H.editor, height, top });
          }
        }
      } finally { if (prepare) renderer.prepareReadingMarkdown = prepare; }
      return timings;
    }, name);
    const p50 = cold => {
      const times = samples.filter(sample => sample.cold === cold).slice(1).map(sample => sample.ms).sort((a, b) => a - b);
      return (times[3] + times[4]) / 2;
    };
    const timings = { kind: 'reading-latency', name, bytes: fs.statSync(path.join(notes, name)).size, coldMs: p50(true), reopenMs: p50(false), samples };
    report.cases.push(timings);
    assert(samples.every(sample => sample.height > 0 && sample.top === 0), 'the first target frame is laid out at the saved start');
    if (!baseline && !baselineDirectory) {
      assert(samples.every(sample => !sample.editor), 'opening Markdown in reading does not create an editor');
      const expected = Number(name === 'Alpha.md');
      assert(samples.filter(sample => !sample.cold).every(sample => sample.compilations === expected), 'only a retained long projection skips compilation');
    }
  }
  if (baseline || baselineDirectory) return;

  const editorTimings = await page.evaluate(async () => {
    const name = 'Reading-large.md', frame = () => new Promise(requestAnimationFrame);
    const fromReading = [], direct = [];
    for (let i = 0; i < 7; i++) {
      await H.setViewMode('reading');
      await H.openNote('Delta.md', { reuseActiveTab: false }); H.dropParkedViews();
      await H.openNote(name, { reuseActiveTab: false }); await frame();
      let started = performance.now();
      await H.setViewMode('live'); await frame();
      fromReading.push(performance.now() - started);
      if (H.editor?.view.state.doc.length !== H.state.current.content.length) throw Error('Deferred editor must load the whole document');
      await H.openNote('Delta.md', { reuseActiveTab: false }); H.dropParkedViews(); await frame();
      H.state.documentCache.delete(name);
      started = performance.now();
      await H.openNote(name, { reuseActiveTab: false }); await frame();
      direct.push(performance.now() - started);
    }
    const p50 = values => values.slice().sort((a, b) => a - b)[3];
    return { fromReading, direct, fromReadingMs: p50(fromReading), directMs: p50(direct) };
  });
  report.cases.push({ kind: 'first-edit', ...editorTimings });

  await mode('reading');
  assert(await open('Reading-state.md'));
  const paragraph = page.locator('[data-role="note-reading-view"] .note-reading-content > p').first();
  const drag = await paragraph.boundingBox();
  assert(drag);
  await page.mouse.move(drag.x + 3, drag.y + drag.height / 2);
  await page.mouse.down();
  await page.mouse.move(drag.x + 215, drag.y + drag.height / 2, { steps: 8 });
  await page.mouse.up();
  assert((await page.evaluate(() => window.getSelection().toString())).includes('Folding this section'), 'real mouse input selects reading text');
  const reader = await page.evaluate(() => {
    const article = document.querySelector('[data-role="note-reading-view"] .note-reading-content');
    const headings = [...article.children].filter(element => element.matches('h2'));
    const first = headings[0], callout = article.querySelector('.note-block[data-fold]');
    const selection = window.getSelection(), range = document.createRange();
    const firstText = first.nextElementSibling.firstChild;
    const lastText = [...article.querySelectorAll('p')].find(paragraph => paragraph.textContent === 'Unique footer marker.').firstChild;
    range.setStart(firstText, 0); range.setEnd(lastText, lastText.length);
    selection.removeAllRanges(); selection.addRange(range);
    const text = selection.toString(); selection.removeAllRanges();
    const found = window.find('Unique footer marker.'); selection.removeAllRanges();
    const expandedCopy = text.includes('Folding this section') && text.includes('Unique footer marker.');
    const jump = article.querySelector('a[data-note-jump]');
    jump.click();
    const footnote = article.contains(document.activeElement) && document.activeElement.classList.contains('note-footnote');
    first.querySelector('.note-heading-fold').click();
    callout.querySelector('.note-callout-fold').click();
    return { lazy: !H.editor, expandedCopy, found, footnote,
      heading: Number(first.dataset.noteHeadingFrom), headingFolded: first.nextElementSibling.hidden,
      calloutFolded: callout.querySelector('.md-callout-body').hidden };
  });
  assert(reader.lazy && reader.expandedCopy && reader.found && reader.footnote && reader.headingFolded && reader.calloutFolded, JSON.stringify(reader));
  await mode('live'); await nextPaint();
  const folded = await page.evaluate(heading => {
    const { editor } = H, view = editor.view;
    window.readingTestEditor = editor;
    const from = view.state.doc.toString().indexOf('> [!note]+');
    return editor.headingSession.positions().includes(heading) && editor.calloutSession.get(from, false);
  }, reader.heading);
  assert(folded, 'the first editor receives both kinds of reading fold');
  await page.evaluate(() => {
    const { view } = H.editor;
    window.readingBeforeEdit = view.state.doc.toString();
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nUndo after reading' }, userEvent: 'input.type' });
  });
  await mode('reading'); await mode('live');
  assert(await page.evaluate(() => H.editor === window.readingTestEditor), 'the existing editor survives a reading round trip');
  await page.evaluate(() => H.editor.focus());
  await page.keyboard.press('Control+z');
  assert(await page.evaluate(() => H.editor.view.state.doc.toString() === window.readingBeforeEdit), 'undo survives a reading round trip');
  await page.evaluate(() => H.flushSave());
  await mode('reading');
  await page.reload();
  await page.waitForFunction(() => window.H?.state.active && H.state.current?.path === 'Reading-state.md' && H.state.viewMode === 'reading');
  assert(await page.evaluate(() => {
    const heading = document.querySelector('[data-role="note-reading-view"] h2');
    return !H.editor && heading?.querySelector('.note-heading-fold')?.getAttribute('aria-expanded') === 'false'
      && heading.nextElementSibling.hidden;
  }), 'relaunch restores the saved heading fold directly in reading');
  report.cases.push({ kind: 'reader-state', ...reader });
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
    const workspace = (await source('note-workspace.js'))
      .replace('  window.CanvasNoteWorkspace = {',
        '  window.H = { state, openNote, setViewMode, flushSave, dropParkedViews: typeof dropParkedSurfaces === "function" ? dropParkedSurfaces : () => {}, get editor() { return liveEditor; } };\n  window.CanvasNoteWorkspace = {')
      .replace('const parsed = surface.editor.prepareViewport();',
        'const parsed = surface.editor.prepareViewport();\n        window.H.onPreparedViewport?.(documentState.path, parsed);');
    await page.route('**/note-workspace.js*', route => route.fulfill({ contentType: 'text/javascript', body: workspace }));
    if (baseline || baselineDirectory) for (const [file, type] of [['styles.css', 'text/css'], ['note-live-editor.js', 'text/javascript']]) {
      const body = await source(file);
      await page.route('**/' + file + '*', route => route.fulfill({ contentType: type + ';charset=utf-8', body }));
    }
    if (baselineDirectory && fs.existsSync(path.join(baselineDirectory, 'note-theme.css'))) {
      const body = await source('note-theme.css');
      await page.route('**/note-theme.css*', route => route.fulfill({ contentType: 'text/css;charset=utf-8', body }));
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

    if (longReading) {
      await measureReading(page, open, mode, nextPaint);
      assert.deepEqual(errors, []);
      console.log(JSON.stringify(report.cases.map(({ samples, ...entry }) => entry)));
      return;
    }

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

    await mode('live');
    const treeSamples = await page.evaluate(async () => {
      const results = [], surfaces = new Set();
      for (let i = 0; i < 44; i++) {
        const path = i % 2 ? 'Beta.md' : 'Alpha.md';
        await new Promise(requestAnimationFrame);
        const start = performance.now();
        document.querySelector('[data-role="note-tree"] [data-note-path="' + path + '"]').click();
        let frames = 0;
        do { await new Promise(requestAnimationFrame); frames++; }
        while (CanvasNoteWorkspace.currentPath !== path && frames < 120);
        if (CanvasNoteWorkspace.currentPath !== path || H.state.tabs.length !== 1) throw Error('tree replacement failed');
        if (i >= 4) {
          surfaces.add(H.editor.view.dom);
          const editor = H.editor.view;
          const ms = performance.now() - start;
          const top = editor.contentDOM.getBoundingClientRect().top;
          const editable = editor.contentDOM.isContentEditable && !editor.dom.closest('[inert]');
          await new Promise(requestAnimationFrame);
          results.push({ path, frames, ms, editable, drift: Math.abs(editor.contentDOM.getBoundingClientRect().top - top),
            heap: performance.memory?.usedJSHeapSize, nodes: document.querySelectorAll('[data-note-surface] *').length });
        }
      }
      return { results, surfaces: surfaces.size };
    });
    const p95Frames = treeSamples.results.map(row => row.frames).sort((a,b) => a-b)[37];
    const times = treeSamples.results.map(row => row.ms).sort((a,b) => a-b);
    treeSamples.p50Ms = times[19]; treeSamples.p95Ms = times[37];
    report.cases.push({ view: 'live', kind: 'tree-hot', p95Frames, ...treeSamples });
    if (!baseline) {
      assert.equal(treeSamples.surfaces, 2);
      assert(treeSamples.results.every(row => row.editable && row.drift <= 2));
      assert(p95Frames <= 2, 'reused file-tree slot switches in two frames');
    }
    async function sampleHotTabs(view, order, rounds, kind) {
      const reads = fileReads.length;
      const samples = await page.evaluate(async ({ order, rounds }) => {
        const activeSurface = () => document.querySelector('[data-note-surface="active"]') || H.editor;
        const surfaces = new Set([activeSurface()]);
        const results = [];
        for (let index = 0; index < order.length * rounds; index++) {
          const name = order[index % order.length];
          const started = performance.now();
          const tab = [...document.querySelectorAll('[data-note-tab-path]')].find(tab => tab.dataset.noteTabPath === name);
          tab.click();
          const pending = tab.getAttribute('aria-busy') === 'true';
          let frames = 0;
          do { await new Promise(requestAnimationFrame); frames++; }
          while (CanvasNoteWorkspace.currentPath !== name && frames < 120);
          surfaces.add(activeSurface());
          results.push({ frames, ms: performance.now() - started, pending, committed: CanvasNoteWorkspace.currentPath === name });
        }
        return { results, surfaces: surfaces.size };
      }, { order, rounds });
      assert.equal(fileReads.length, reads, 'hot tabs perform no body reads');
      const p95Frames = samples.results.map(row => row.frames).sort((a, b) => a - b)[Math.ceil(samples.results.length * .95) - 1];
      report.cases.push({ view, kind, p95Frames, ...samples });
      if (!baseline) {
        assert.equal(samples.surfaces, order.length, `${kind}: each tab keeps its view`);
        assert(samples.results.every(sample => sample.pending && sample.committed), 'every click provides immediate feedback and commits');
        assert(p95Frames <= 2, `${view} ${kind} p95 stayed within two frames`);
      }
    }
    for (const view of ['live', 'source', 'reading']) {
      assert(await open('Alpha.md')); await mode(view); assert(await open('Beta.md')); await nextPaint();
      await sampleHotTabs(view, ['Alpha.md', 'Beta.md'], 8, 'hot');
      assert(await open('Gamma.md')); await nextPaint();
      await sampleHotTabs(view, ['Alpha.md', 'Beta.md', 'Gamma.md'], 8, 'hot-three');
    }

    if (!baseline) {
      await mode('source');
      const eviction = await page.evaluate(async () => {
        const rootFor = () => H.editor.view.dom.closest('[data-note-surface]');
        const open = path => H.openNote(path, { reuseActiveTab: false });
        const surfaces = [];
        for (const name of ['Alpha', 'Beta', 'Gamma', 'Epsilon', 'Delta']) {
          if (!await open(`${name}.md`)) throw Error(`Cannot open ${name}`);
          surfaces.push(rootFor());
        }
        const states = surfaces.map(surface => surface.isConnected ? surface.dataset.noteSurface : 'released');
        const inert = surfaces.slice(1, 3).every(surface => surface.inert);
        const original = RelatumNoteSystem.read().cache;
        RelatumNoteSystem.update({ cache: 'small' });
        const trimmed = document.querySelectorAll('[data-note-surface="parked"]').length;
        await open('Alpha.md');
        const atSmall = document.querySelectorAll('[data-note-surface="parked"]').length;
        RelatumNoteSystem.update({ cache: original });
        return { states, inert, trimmed, atSmall };
      });
      assert.deepEqual(eviction, { states: ['released', 'parked', 'parked', 'parked', 'active'], inert: true, trimmed: 0, atSmall: 1 });
      report.cases.push({ kind: 'parked-limit', ...eviction });

      for (const [view, kind] of [['source', 'characters'], ['reading', 'elements']]) {
        await mode(view);
        const budget = await page.evaluate(async kind => {
          const open = path => H.openNote(path, { reuseActiveTab: false });
          const surfaces = [];
          for (const suffix of ['A', 'B']) {
            if (!await open(`Cache-${kind}-${suffix}.md`)) throw Error(`Cannot open ${kind}-${suffix}`);
            const surface = document.querySelector('[data-note-surface="active"]');
            surfaces.push({ surface, chars: H.state.current.content.length, elements: surface.getElementsByTagName('*').length });
          }
          if (!await open('Delta.md')) throw Error('Cannot open Delta');
          return surfaces.map(({ surface, ...costs }) => ({ ...costs, state: surface.isConnected ? surface.dataset.noteSurface : 'released' }));
        }, kind);
        const limit = kind === 'characters' ? 384 * 1024 : 3750, cost = kind === 'characters' ? 'chars' : 'elements';
        assert(budget.every(row => row.chars <= 384 * 1024 && row.elements <= 3750), 'each fixture fits on its own');
        assert(budget[0][cost] + budget[1][cost] > limit, 'the two fixtures exceed the shared budget');
        assert.deepEqual(budget.map(row => row.state), ['released', 'parked'], 'the shared budget evicts the older surface');
        report.cases.push({ kind: `parked-${kind}`, budget });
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
      if (!baseline) await page.evaluate(name => {
        const fetchOriginal = window.fetch, requests = [];
        let passes = 0;
        H.onPreparedViewport = (path, parsed) => { if (path === name && parsed) passes++; };
        window.fetch = function (input, options) {
          if (input === '/api/note-asset-layout') {
            const { path, images } = JSON.parse(options.body);
            if (path === name) requests.push({ passes, images });
          }
          return fetchOriginal.call(this, input, options);
        };
        window.finishLayoutProbe = () => {
          window.fetch = fetchOriginal;
          delete H.onPreparedViewport;
          delete window.finishLayoutProbe;
          return { passes, requests };
        };
      }, name);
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
          const layout = await page.evaluate(() => window.finishLayoutProbe());
          assert.equal(layout.requests.length, 1, 'the confirmed viewport reuses the first image dimension request');
          assert.deepEqual(layout.requests[0].images.map(image => image.src), ['slow.svg']);
          if (view === 'live') {
            assert.equal(layout.requests[0].passes, 1, 'request dimensions as soon as the first live viewport parses');
            assert(layout.passes >= 2, 'continue to verify the parsed viewport before showing it');
          }
          report.cases.at(-1).layout = layout;
          assert(frames.every(frame => ['Beta.md', name].includes(frame.path) && frame.visible === 'visible'), 'only the preceding or correctly committed note is visible');
          assert(frames.every(frame => frame.tabCount === tabCount + Number(frame.path === name)), 'Ctrl+click adds exactly one tab on commit');
          assert(Math.abs(target[0].reserved - target.at(-1).reserved) <= 1, 'first target frame already reserves the decoded height at this width');
          assert(drift <= 2, 'decoded image keeps text within 2 CSS px');
        }
      } finally {
        release();
        await page.evaluate(() => window.finishLayoutProbe?.());
        await page.unroute(asset);
      }
    }

    if (!baseline) {
      for (const view of ['live', 'source', 'reading']) {
        await mode(view); assert(await open('Gamma.md'));
        const samples = await page.evaluate(async view => {
          const area = () => view === 'reading'
            ? document.querySelector('[data-role="note-reading-view"]') : H.editor.view.scrollDOM;
          H.editor?.cancelViewportRestore();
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
      await mode('live');
      // Keep both the pixels and dimensions unavailable. No policy may
      // wait indefinitely, and a late load must not replace the editor.
      for (const policy of ['fast', 'balanced', 'complete']) {
        const name = policy + '.md';
        const match = url => url.pathname === '/api/note-asset' && url.searchParams.get('note') === name;
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const delayed = async route => { await gate; await route.continue().catch(() => {}); };
        await page.route(match, delayed);
        await page.route('**/api/note-asset-layout', delayed);
        try {
          const result = await page.evaluate(async ({ name, policy }) => {
            RelatumNoteSystem.update({ switchMode: policy });
            let requested = 0;
            const original = window.fetch;
            window.fetch = function(input, options) {
              if (input === '/api/note-asset-layout') requested = performance.now();
              return original.call(this, input, options);
            };
            try {
              if (!await H.openNote(name)) throw Error(name);
              window.policyEditor = H.editor;
              const image = H.editor.view.dom.querySelector('img[alt="Delayed"]');
              return { requested, elapsed: performance.now() - requested, loaded: image.complete, src: image.src, height: image.clientHeight };
            } finally { window.fetch = original; }
          }, { name, policy });
          assert(result.requested && !result.loaded && result.elapsed < 1500, JSON.stringify(result));
          if (policy === 'fast') assert(result.elapsed < 120);
          else assert(result.elapsed >= (policy === 'balanced' ? 115 : 295));
          report.cases.push({ kind: 'delayed-' + policy, ...result });
          release();
          await page.waitForFunction(() => H.editor.view.dom.querySelector('img[alt="Delayed"]')?.naturalHeight === 400);
          assert(await page.evaluate(() => H.editor === window.policyEditor));
        } finally {
          release();
          await page.unroute(match, delayed);
          await page.unroute('**/api/note-asset-layout', delayed);
        }
      }
      await page.evaluate(() => {
        RelatumNoteSystem.update({ prefetch: true, switchMode: 'balanced' });
        H.dropParkedViews();
        window.hoverRow = document.querySelector('[data-role="note-tree"] [data-note-path="Alpha.md"]');
        hoverRow.dispatchEvent(new PointerEvent('pointerenter'));
        hoverRow.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
      });
      await pause(400);
      assert.equal(await page.locator('[data-note-surface="parked"]').count(), 0);
      await page.evaluate(() => hoverRow.dispatchEvent(new PointerEvent('pointerenter')));
      await page.waitForSelector('[data-note-surface="parked"]', { state: 'attached' });
      assert(await page.evaluate(async () => {
        const parked = document.querySelector('[data-note-surface="parked"]');
        return CanvasNoteWorkspace.currentPath === 'complete.md' && parked.inert
          && await H.openNote('Alpha.md') && parked.contains(H.editor.view.dom);
      }), 'hover prepares a single inert view, click reuses it');
      report.cases.push({ kind: 'hover-layout' });
      const png = await page.evaluate(() => {
        RelatumNoteSystem.update({ prefetch: false });
        const canvas = document.createElement('canvas');
        canvas.width = 1920; canvas.height = 1080;
        const context = canvas.getContext('2d');
        context.fillStyle = '#e1ebdf'; context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL().split(',')[1];
      });
      for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(notes, 'HD-' + i + '.png'), Buffer.from(png, 'base64'));
      assert(await open('HD.md'));
      await page.waitForFunction(() => H.editor.view.dom.querySelector('img[alt="Screenshot"]')?.naturalWidth === 1920);
      await open('Alpha.md');
      const hd = url => url.pathname === '/api/note-asset' && url.searchParams.get('note') === 'HD.md';
      await page.evaluate(() => {
        // Keep the application's size hint key, force Edge to request fresh pixels.
        const proto = HTMLImageElement.prototype, src = Object.getOwnPropertyDescriptor(proto, 'src');
        window.restoreHD = () => Object.defineProperty(proto, 'src', src);
        Object.defineProperty(proto, 'src', { ...src, set(value) {
          const url = new URL(value, document.baseURI);
          if (url.pathname === '/api/note-asset' && url.searchParams.get('note') === 'HD.md') {
            url.searchParams.set('fixture', 'reopen');
            value = url.href;
          }
          src.set.call(this, value);
        } });
      });
      let releaseHD;
      const hdGate = new Promise(resolve => { releaseHD = resolve; });
      await page.route(hd, async route => { await hdGate; await route.continue().catch(() => {}); });
      try {
        assert(await open('HD.md'));
        const sample = () => page.evaluate(() => {
          const image = H.editor.view.dom.querySelector('img[alt="Screenshot"]');
          return { bottom: image.getBoundingClientRect().bottom, width: image.naturalWidth };
        });
        const before = await sample();
        releaseHD();
        await page.waitForFunction(() => H.editor.view.dom.querySelector('img[alt="Screenshot"]')?.naturalWidth === 1920);
        await nextPaint();
        const after = await sample(), drift = Math.abs(before.bottom - after.bottom);
        assert.equal(before.width, 0);
        assert(drift <= 2, JSON.stringify({ before, after }));
        report.cases.push({ kind: 'hd-reopen', drift });
      } finally { releaseHD(); await page.unroute(hd); await page.evaluate(() => { restoreHD(); }); }
      const usage = await page.evaluate(async () => {
        const samples = [];
        for (let i = 0; i < 36; i++) {
          if (!await H.openNote('Stress' + i + '.md')) throw Error('Stress navigation ' + i);
          const parked = document.querySelectorAll('[data-note-surface="parked"]');
          samples.push({ heap: performance.memory?.usedJSHeapSize, count: parked.length,
            elements: document.querySelectorAll('[data-note-surface="parked"] *').length, docs: H.state.documentCache.size });
        }
        return samples;
      });
      assert(usage.every(s => s.count <= 3 && s.elements <= 3750 && s.docs <= 24));
      report.cases.push({ kind: 'bounded-tree-views', usage });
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
