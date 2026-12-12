'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { chromium } = require(process.env.RELATUM_PLAYWRIGHT || 'playwright');
const { installProbe, makePage, openCanvas, panFrames } = require('./canvas-browser-performance.js');

const repo = path.resolve(__dirname, '..');
const python = process.env.RELATUM_PYTHON || 'python';
const baseline = process.argv.find((arg) => arg.startsWith('--compare='))?.slice('--compare='.length);
const native = process.argv.includes('--webview2');
const realIme = process.argv.includes('--real-ime');
const runCount = process.argv.includes('--quick') ? 1 : 3;
const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeFixtures(root) {
  execFileSync(python, ['-B', 'tests/generate-performance-fixtures.py', root], { cwd: repo });
  const write = (name, nodes, edges = []) => fs.writeFileSync(path.join(root, 'canvases', name + '.canvas'),
    JSON.stringify({ version: 2, nodes, edges }));
  write('empty-window', []);
  const nodes = Array.from({ length: 3000 }, (_, i) => ({
    id: 'overview-' + i, kind: 'card', text: 'Card ' + i,
    x: (i % 60) * 115, y: Math.floor(i / 60) * 60,
  }));
  write('overview-window', nodes, nodes.slice(1).map((node, i) => ({
    id: 'line-' + i, from: nodes[i].id, to: node.id, arrow: 'end',
  })));
  const distant = Array.from({ length: 155 }, (_, i) => ({
    id: 'distant-' + i, kind: 'card', text: 'Distant card ' + i,
    x: 4200 + (i % 18) * 175, y: Math.floor(i / 18) * 100,
  }));
  write('window-edits', [{ id: 'local', kind: 'card', text: 'First card', x: 120, y: 130 }, ...distant], [
    { id: 'crossing', from: 'local', to: 'distant-0', text: 'Far connection', arrow: 'end' },
  ]);
  const stress = Array.from({ length: 10000 }, (_, i) => ({
    id: 'stress-' + i, kind: 'card', text: 'Stress card ' + i,
    x: (i % 100) * 245, y: Math.floor(i / 100) * 120,
  }));
  write('window-stress', stress, stress.slice(1).map((node, i) => ({
    id: 'line-' + i, from: stress[i].id, to: node.id, arrow: 'end',
  })));
  write('window-small', stress.slice(0, 150));
}

async function currentPage(browser, options, sources) {
  const page = await makePage(browser, { protectFixtures: true, ...options });
  if (sources) await page.context().route(/\/(?:canvas\.js|styles\.css)(?:\?|$)/, (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    return route.fulfill({ contentType: name === 'canvas.js' ? 'text/javascript' : 'text/css; charset=utf-8', body: sources[name] });
  });
  return page;
}

async function inspect(page) {
  return page.evaluate(() => ({
    scale: new DOMMatrix(document.querySelector('.canvas-surface').style.transform).a,
    model: __testData.nodes.length,
    mounted: document.querySelectorAll('.canvas-surface > .node').length,
    dots: document.querySelectorAll('.minimap-node').length,
    map: document.querySelectorAll('.minimap-nodes > canvas').length,
    overview: !!document.querySelector('.canvas-node-overview:not([hidden])'),
    backing: ['canvas-coordinate-canvas', 'canvas-edges-canvas'].map((role) => {
      const el = document.querySelector('[data-role="' + role + '"]');
      return [el.width, el.height];
    }),
  }));
}

async function verifyBufferAndEdits(browser, config) {
  const page = await currentPage(browser, { dpr: 2, reduced: true });
  const node = (id) => page.locator('.canvas-surface > .node[data-id="' + id + '"]');
  try {
    await openCanvas(page, config, 'empty-window');
    assert.deepEqual((await inspect(page)).backing, [[1, 1], [1, 1]]);
    await page.locator('[data-role="coordinates-visible"]').evaluate((input) => {
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert((await inspect(page)).backing[0][0] > 2000);
    await page.locator('[data-role="coordinates-visible"]').evaluate((input) => {
      input.checked = false;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.deepEqual((await inspect(page)).backing, [[1, 1], [1, 1]]);
    await openCanvas(page, config, 'window-edits');
    assert((await inspect(page)).backing[1][0] > 2000);
    assert.equal(await node('distant-154').count(), 0);
    const exportInfo = await page.evaluate(async () => {
      const { blob } = await CanvasModule.exportImage({ scale: 0.25 });
      return { bytes: blob.size, text: __testExportXml.includes('Distant card 154'), edge: __testExportXml.includes('Far connection') };
    });
    assert(exportInfo.bytes > 1000 && exportInfo.text && exportInfo.edge, JSON.stringify(exportInfo));
    assert.equal(await node('distant-154').count(), 0, 'export uses an isolated surface');
    await page.evaluate(() => CanvasModule.revealNode('distant-154'));
    await node('distant-154').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('.canvas-surface > .node[data-id="local"]'));
    await node('distant-154').dblclick();
    await page.waitForFunction(() => document.activeElement.closest('.node')?.dataset.id === 'distant-154');
    await page.evaluate(() => CanvasModule.revealNode('local'));
    assert(await node('distant-154').evaluate((el) => el.contains(document.activeElement)), 'camera movement keeps the focused editor');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+a');
    assert.equal(await page.evaluate(() => CanvasModule.getSelectedCardIds().length), 156);
    assert((await inspect(page)).mounted < 60, 'selecting the model does not mount every node');
    assert.deepEqual(page.testErrors, []);
  } finally {
    await page.context().close();
  }
}

async function measure(browser, config, sources, kind, label) {
  const overview = kind === 'overview-window';
  const page = await currentPage(browser, { fitOpening: overview, dpr: overview ? 2 : 1, reduced: overview }, sources);
  try {
    const opening = await openCanvas(page, config, kind);
    await page.waitForTimeout(250);
    const scene = await inspect(page);
    const frames = overview ? await panFrames(page) : null;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.collectGarbage');
    const dom = await cdp.send('Memory.getDOMCounters');
    const heap = await cdp.send('Runtime.getHeapUsage');
    await cdp.detach();
    if (label === 'current') {
      assert.equal(scene.model, kind === 'window-stress' ? 10000 : kind === 'window-small' ? 150 : 3000);
      assert(scene.mounted < 180 && scene.dots === 0 && scene.map === 1, JSON.stringify(scene));
      if (kind === 'window-small') assert.equal(scene.mounted, 150);
      if (overview) {
        assert.equal(scene.scale, 0.25);
        assert(scene.overview);
        const id = await page.evaluate(() => {
          const surface = document.querySelector('.canvas-surface');
          const viewport = document.querySelector('.canvas-viewport').getBoundingClientRect();
          const camera = new DOMMatrix(surface.style.transform);
          const node = __testData.nodes.find((node) => {
            const x = camera.e + node.x * camera.a, y = camera.f + node.y * camera.a;
            return x > 200 && x < viewport.width - 200 && y > 170 && y < viewport.height - 120;
          });
          return { id: node.id, x: viewport.left + camera.e + (node.x + 12) * camera.a,
            y: viewport.top + camera.f + (node.y + 9) * camera.a };
        });
        await page.mouse.click(id.x, id.y);
        assert(await page.locator('.node.selected[data-id="' + id.id + '"]').count(), 'projected nodes retain hit testing');
        await page.mouse.dblclick(id.x, id.y);
        await page.waitForFunction((id) => document.activeElement.closest('.node')?.dataset.id === id, id.id);
        await page.keyboard.press('Escape');
        const target = await page.evaluate((source) => {
          const surface = document.querySelector('.canvas-surface');
          const viewport = document.querySelector('.canvas-viewport').getBoundingClientRect();
          const camera = new DOMMatrix(surface.style.transform);
          const node = CanvasModule.findNode('overview-' + (Number(source.split('-')[1]) + 180));
          return { id: node.id, x: viewport.left + camera.e + (node.x + 12) * camera.a,
            y: viewport.top + camera.f + (node.y + 9) * camera.a };
        }, id.id);
        assert.equal(await page.locator('.node[data-id="' + target.id + '"]').count(), 0);
        await page.keyboard.down('Alt');
        await page.mouse.move(id.x, id.y);
        await page.mouse.down();
        await page.mouse.move(target.x, target.y, { steps: 8 });
        await page.mouse.up();
        await page.keyboard.up('Alt');
        assert(await page.evaluate(({ from, to }) => __testData.edges.some((edge) => edge.from === from && edge.to === to),
          { from: id.id, to: target.id }), 'a projected card is a valid connection target');
        await page.keyboard.press('Control+0');
        await page.waitForFunction(() => {
          const bitmap = document.querySelector('.canvas-node-overview');
          return bitmap.hidden && bitmap.width === 1 && bitmap.height === 1;
        });
      }
    }
    assert.deepEqual(page.testErrors, []);
    return { kind, label, opening, scene, frames, domNodes: dom.nodes, jsHeapBytes: heap.usedSize };
  } finally {
    await page.context().close();
  }
}

function typeIntoNativeTestWindow(pid, text) {
  const script = `import ctypes as c, sys, time
from ctypes import wintypes as w
api = c.windll.user32
api.GetForegroundWindow.restype = w.HWND
for char in sys.argv[2]:
    owner = w.DWORD()
    thread = api.GetWindowThreadProcessId(api.GetForegroundWindow(), c.byref(owner))
    if owner.value != int(sys.argv[1]) or api.GetKeyboardLayout(thread) & 0xffff != 0x0804:
        raise SystemExit('The isolated WebView2 window must have foreground focus and a Chinese keyboard layout')
    key = ord(char.upper())
    api.keybd_event(key, 0, 0, 0)
    api.keybd_event(key, 0, 2, 0)
    time.sleep(0.04)
`;
  execFileSync(python, ['-B', '-c', script, String(pid), text], { windowsHide: true });
}

async function nativeSmoke(browser, root, pid) {
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    page = browser.contexts()[0]?.pages().find((item) => item.url().includes('/editor.html'));
    if (!page) await delay(100);
  }
  assert(page, 'desktop opens the isolated editor');
  const url = new URL(page.url());
  url.searchParams.set('perf', '1');
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(installProbe, {});
  await page.waitForFunction(() => !!window.CanvasModule?.findNode);
  await page.goto(url.href);
  await page.waitForFunction(() => __testApi && __relatumOpeningPerf?.interactiveMs > 0);
  assert((await inspect(page)).mounted < 180);
  const first = page.locator('.canvas-surface > .node[data-id="large-0"]');
  const box = await first.boundingBox();
  assert(box);
  const original = await page.evaluate(() => {
    const { x, y, text } = CanvasModule.findNode('large-0');
    return { x, y, text };
  });
  const startX = box.x + box.width / 2, startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 75, startY + 45, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction((x) => CanvasModule.findNode('large-0').x > x, original.x);
  await page.keyboard.press('Control+z');
  await page.waitForFunction((x) => CanvasModule.findNode('large-0').x === x, original.x);
  await page.keyboard.press('Control+y');
  await page.waitForFunction((x) => CanvasModule.findNode('large-0').x > x, original.x);
  await first.dblclick();
  const cdp = await page.context().newCDPSession(page);
  await page.keyboard.press('Control+a');
  const expected = realIme ? '你好' : '中文输入';
  if (realIme) {
    await page.evaluate(() => {
      window.__nativeComposition = false;
      document.activeElement.addEventListener('compositionstart', () => { window.__nativeComposition = true; }, { once: true });
    });
    typeIntoNativeTestWindow(pid, 'nihao');
    await page.waitForFunction(() => window.__nativeComposition, null, { timeout: 2500 });
  } else {
    await cdp.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 });
  }
  assert.equal(await page.evaluate(() => CanvasModule.findNode('large-0').text), original.text);
  if (realIme) {
    typeIntoNativeTestWindow(pid, ' ');
    await page.waitForFunction((text) => document.activeElement.textContent === text, expected);
  } else {
    await cdp.send('Input.insertText', { text: expected });
  }
  await page.evaluate(() => CanvasModule.commitPendingEdits());
  assert.equal(await page.evaluate(() => CanvasModule.findNode('large-0').text), expected);
  assert(await page.evaluate(() => EditorShell.saveNow()));
  await cdp.detach();
  await page.evaluate(() => pywebview.api.minimize());
  await page.waitForFunction(() => document.documentElement.dataset.desktopMinimized === '1');
  await page.evaluate(() => pywebview.api.toggle_maximize());
  await page.waitForFunction(() => document.documentElement.dataset.desktopMinimized === '0');
  assert((await inspect(page)).mounted < 180);
  assert.deepEqual(errors, []);
  const saved = JSON.parse(fs.readFileSync(path.join(root, 'canvases', 'perf-3000.canvas'), 'utf8'));
  assert.equal(saved.nodes.find((node) => node.id === 'large-0').text, expected);
  console.log('WebView2 canvas window: drag, history, ' + (realIme ? 'Windows IME' : 'CDP composition')
    + ', save, minimize, restore and resize passed');
  await page.evaluate(() => { setTimeout(() => pywebview.api.close_window(), 100); }).catch(() => {});
}

async function verifyOpeningIsolation(browser, config) {
  const page = await makePage(browser);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  try {
    await page.route('**/api/background-preference', async route => {
      await pending;
      await route.fulfill({ json: { configured: true, background: null, guide: { type: 'dots' } } });
    }, { times: 1 });
    await openCanvas(page, config, 'perf-edges');
    assert((await inspect(page)).mounted < 200, 'legacy text nodes must be windowed');
    assert(await page.locator('[data-action="background"]').isDisabled());
    release();
    await page.waitForFunction(() => document.querySelector('.canvas-viewport').dataset.guideType === 'dots');
    assert.equal(await page.evaluate(() => !!window.RelatumNodeMatrix), false);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('editor:open-node-matrix')));
    await page.locator('[data-role="node-matrix-dialog"]').waitFor({ state: 'visible' });
    assert(await page.evaluate(() => !!window.RelatumNodeMatrix));
    await page.keyboard.press('Escape');
    const cdp = await page.context().newCDPSession(page);
    const heaps = [];
    for (let run = 0; run < 4; run++) {
      await openCanvas(page, config, 'perf-interactions');
      assert.equal(await page.evaluate(() => !!CanvasModule.findNode('large-0')), false);
      await openCanvas(page, config, 'perf-3000');
      assert.equal(await page.evaluate(() => !!CanvasModule.findNode('a')), false);
      await cdp.send('HeapProfiler.collectGarbage');
      heaps.push(Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576));
    }
    console.log('Alternating sessions, post-GC JS heap MiB:', heaps);
    await cdp.detach();
    await page.goto(config.url + '/editor.html?file=' + encodeURIComponent(path.join(config.root, 'canvases', 'absent.canvas')));
    await page.waitForFunction(() => document.body.classList.contains('editor-opening-ready'));
    assert.match(await page.locator('[data-role="empty-hint"]').textContent(), /不存在|移动/);
    assert.deepEqual(page.testErrors, []);
  } finally {
    release();
    await page.context().close();
  }
}

async function routeBenchmark(browser, config) {
  const directory = path.join(config.root, 'canvases');
  const read = name => JSON.parse(fs.readFileSync(path.join(directory, name + '.canvas'), 'utf8'));
  const small = read('perf-3000');
  small.nodes = small.nodes.slice(0, 95);
  small.edges = small.edges.slice(0, 94);
  fs.writeFileSync(path.join(directory, 'daily-95.canvas'), JSON.stringify(small));
  const mixed = read('perf-images');
  mixed.nodes.slice(0, 12).forEach((node, index) => {
    Object.assign(node, { x: (index % 4) * 260 - 300, y: Math.floor(index / 4) * 205 - 60, width: 245, height: 190 });
  });
  for (const [source, left] of [['perf-pdf', 755], ['perf-markdown', -320]]) {
    const node = read(source).nodes[0];
    fs.cpSync(path.join(directory, source + '.assets'), path.join(directory, 'perf-images.assets'), { recursive: true });
    mixed.nodes.push({ ...node, x: left, y: 560, width: 300 });
  }
  fs.writeFileSync(path.join(directory, 'perf-images.canvas'), JSON.stringify(mixed));
  const names = ['daily-95', 'perf-images', 'perf-edges', 'perf-3000', 'window-stress'];
  const files = names.map(name => ({
    path: path.join(config.root, 'canvases', name + '.canvas'), title: name,
    lastOpenedAt: new Date().toISOString(),
  }));
  fs.writeFileSync(path.join(config.root, 'data', 'recent.json'), JSON.stringify({ version: 3, files, groups: [] }));
  for (const name of names) {
    const samples = { cold: [], warm: [] };
    for (let run = 0; run < (process.argv.includes('--quick') ? 1 : 5); run++) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.setDefaultTimeout(12000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        if (location.pathname.endsWith('/index.html')) {
          sessionStorage.removeItem('relatum:globalSystemBoot:v1');
          localStorage.setItem('canvas:globalSystem:v1', JSON.stringify({ preload: !!sessionStorage.routeStart }));
        }
        window.addEventListener('click', event => {
          if (event.target.closest('.recent-item')) sessionStorage.routeStart = performance.timeOrigin + event.timeStamp;
        }, true);
        if (!location.pathname.endsWith('/editor.html')) return;
        const elapsed = () => performance.timeOrigin + performance.now() - Number(sessionStorage.routeStart);
        window.routeTimes = { longest: 0 };
        new PerformanceObserver(list => {
          for (const task of list.getEntries()) routeTimes.longest = Math.max(routeTimes.longest, task.duration);
        }).observe({ type: 'longtask', buffered: true });
        document.addEventListener('editor:ready', () => {
          const surface = document.querySelector('.canvas-surface');
          window.originalCamera = surface.style.transform;
          requestAnimationFrame(() => { routeTimes.visible = elapsed(); });
          const observer = new MutationObserver(() => {
            if (!window.wheelSent || surface.style.transform === originalCamera) return;
            observer.disconnect();
            requestAnimationFrame(() => { routeTimes.zoom = elapsed(); });
          });
          observer.observe(surface, { attributes: true, attributeFilter: ['style'] });
          window.addEventListener('wheel', event => { if (event.isTrusted) window.wheelSent = true; }, true);
          if (location.search.includes('perf-images')) {
            const check = () => {
              const images = [...document.querySelectorAll('.canvas-surface .node[data-kind="image"]')].filter(element => {
                const rect = element.getBoundingClientRect();
                return rect.right > 0 && rect.left < innerWidth && rect.bottom > 60 && rect.top < innerHeight;
              }).map(element => element.querySelector('img.decor-image'));
              if (images.length >= 12 && images.every(image => image?.naturalWidth)) {
                Promise.all(images.map(image => image.decode())).then(() => { routeTimes.images = elapsed(); });
              } else requestAnimationFrame(check);
            };
            check();
          }
        }, { once: true });
      });
      for (const phase of ['cold', 'warm']) {
        await page.goto(config.url + '/index.html');
        const reset = await page.request.post(config.url + '/api/viewport', {
          data: { path: path.join(directory, name + '.canvas'), viewport: { scale: 1, centerX: 330, centerY: 280 } },
        });
        assert.equal(reset.status(), 200);
        if (phase === 'warm') await page.waitForTimeout(700);
        await page.locator('.recent-item').filter({ hasText: name }).first().click();
        await page.waitForFunction(() => window.routeTimes?.visible > 0);
        await page.mouse.move(720, 420);
        await page.mouse.wheel(0, 120);
        await page.waitForFunction(() => routeTimes.zoom && (!location.search.includes('perf-images') || routeTimes.images));
        samples[phase].push(await page.evaluate(() => ({
          ...routeTimes, heapMiB: performance.memory.usedJSHeapSize / 1048576,
          mounted: document.querySelectorAll('.canvas-surface > .node').length,
          cached: performance.getEntriesByType('resource').filter(entry => /\/(canvas\.js|editor\.js|styles\.css)(\?|$)/.test(entry.name) && !entry.transferSize).length,
        })));
        assert.deepEqual(errors, []);
      }
      await page.close();
    }
    for (const [phase, rows] of Object.entries(samples)) {
      const summary = Object.fromEntries(Object.keys(rows[0]).map(key => [key, Math.round(median(rows.map(row => row[key])))]));
      console.log(JSON.stringify({ name, phase, runs: rows.length, ...summary }));
    }
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-node-window-'));
  let server, browser, logs = '';
  try {
    makeFixtures(root);
    const route = process.argv.includes('--route');
    let serverRoot = repo;
    if (route && baseline) {
      assert(/^[0-9a-f]{7,40}$/.test(baseline));
      serverRoot = path.join(root, 'baseline');
      fs.mkdirSync(serverRoot);
      const archive = path.join(root, 'snapshot.tar');
      execFileSync('git', ['archive', '--output', archive, baseline, 'assets', '*.py'], { cwd: repo });
      execFileSync('tar', ['-xf', archive, '-C', serverRoot]);
    }
    const socket = net.createServer();
    await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
    const { port } = socket.address();
    await new Promise((resolve) => socket.close(resolve));
    const url = 'http://127.0.0.1:' + port;
    const command = native ? ['-B', 'desktop.py', path.join(root, 'canvases', 'perf-3000.canvas')]
      : ['-B', 'app.py', '--no-browser', '--port', String(port)];
    const packaged = native && process.env.RELATUM_TEST_PACKAGE;
    server = spawn(packaged || (native ? process.env.RELATUM_WEBVIEW_PYTHON || python : python), packaged ? command.slice(2) : command, {
      cwd: serverRoot, env: { ...process.env, RELATUM_DATA_ROOT: root, ...(native && {
        LOCALAPPDATA: root, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port,
      }) }, windowsHide: true, stdio: native ? ['ignore', 'pipe', 'pipe'] : 'ignore',
    });
    if (native) for (const stream of [server.stdout, server.stderr]) {
      stream.on('data', (chunk) => { logs = (logs + chunk).slice(-7000); });
    }
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      try { ready = (await fetch(url + (native ? '/json/version' : '/api/runtime'))).ok; } catch (_) { await delay(100); }
    }
    assert(ready, 'isolated service starts');
    if (native) {
      browser = await chromium.connectOverCDP(url);
      await nativeSmoke(browser, root, server.pid);
      if (server.exitCode === null && server.signalCode === null) {
        await Promise.race([new Promise((resolve) => server.once('close', resolve)), delay(3000)]);
      }
      return;
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.RELATUM_EDGE_PATH });
    const config = { root, url };
    if (route) return await routeBenchmark(browser, config);
    if (process.argv.includes('--regression')) {
      await verifyOpeningIsolation(browser, config);
      execFileSync(process.execPath, ['tests/canvas-browser-performance.js', url, root, path.join(root, 'report.json'), 'regression'],
        { cwd: repo, stdio: 'inherit' });
      return;
    }
    await verifyBufferAndEdits(browser, config);
    const sources = (ref) => Object.fromEntries(['canvas.js', 'styles.css'].map((name) => [name,
      ref ? execFileSync('git', ['show', ref + ':assets/' + name], { cwd: repo, maxBuffer: 4 * 1024 * 1024 })
        : fs.readFileSync(path.join(repo, 'assets', name)),
    ]));
    const variants = baseline ? [['baseline', sources(baseline)], ['current', sources()]] : [['current', null]];
    for (const kind of ['window-small', 'perf-3000', 'overview-window', 'window-stress']) {
      const rows = [];
      for (let run = 0; run < runCount; run++) for (const [label, content] of variants) {
        const result = await measure(browser, config, content, kind, label);
        rows.push(result);
        console.log(JSON.stringify(result));
      }
      for (const [label] of variants) {
        const samples = rows.filter((row) => row.label === label);
        console.log(JSON.stringify({ kind, label, interactiveMedianMs: median(samples.map((row) => row.opening.interactiveMs)),
          frameP95MedianMs: median(samples.map((row) => row.frames?.p95 || 0)),
          domNodes: median(samples.map((row) => row.domNodes)), jsHeapBytes: median(samples.map((row) => row.jsHeapBytes)) }));
      }
    }
  } catch (error) {
    if (logs) console.error(logs);
    throw error;
  } finally {
    if (browser) await browser.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      await new Promise((resolve) => { server.once('close', resolve); server.kill(); });
    }
    const target = fs.realpathSync(root);
    assert(path.dirname(target) === fs.realpathSync(os.tmpdir()) && path.basename(target).startsWith('relatum-node-window-'));
    if (native) await delay(1500);
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
