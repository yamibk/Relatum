'use strict';

// Optional browser checks use the test host's RELATUM_PLAYWRIGHT / RELATUM_EDGE_PATH:
// node tests/canvas-ink-regression.js --browser [--integration] [--webview2] [--benchmark] [--report <temporary JSON>]

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'assets/canvas.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'assets/styles.css'), 'utf8');

function functionSource(name, indent = '    ') {
  const start = source.indexOf(indent + 'function ' + name + '(');
  assert(start >= 0, 'missing actual source function: ' + name);
  const end = source.indexOf('\n' + indent + '}', start);
  assert(end > start, 'missing function end: ' + name);
  return source.slice(start, end + indent.length + 2);
}

function fixture() {
  return {
    version: 2, nodes: [], edges: [],
    ink: {
      strokes: [
        { id: 'pressure', color: '#111111', width: 3, pressure: true, pressureVersion: 2,
          points: [{ x: 100, y: 100, p: 0.2, tilt: 0.25 }, { x: 160, y: 100, p: 0.8, tilt: 0.5 }] },
        { id: 'legacy', color: '#111111', width: 3, points: [[700, 400], [760, 400]] },
        { id: 'area', color: '#111111', width: 3, pressure: true, pressureVersion: 2,
          points: Array.from({ length: 11 }, (_, i) => ({ x: 100 + i * 10, y: 300, p: 0.6, tilt: 0.4 })) },
      ],
      arrows: [
        { id: 'poly', kind: 'poly', arrowhead: 'none', color: '#111111', width: 3,
          start: [400, 200], end: [600, 200], waypoints: [{ x: 500, y: 260 }] },
        { id: 'free', color: '#111111', width: 3,
          start: { x: 700, y: 150 }, end: { x: 900, y: 150 }, control: { x: 800, y: 190 } },
      ],
    },
  };
}

function unitRegression() {
  // Run the production accessor and snapshot functions; no test-only production export.
  const helpers = source.slice(source.indexOf('  function clonePoint(p)'), source.indexOf('  // ── 几何'));
  const create = new Function('data', 'global', helpers + '\n'
    + functionSource('ensureInkData') + '\n' + functionSource('snapshotCanvasState')
    + '\nfunction snapshotTimers() { return []; }\n'
    + 'data.ink = cloneInk(data.ink);\n'
    + 'return { read: ensureInkData, snapshot: snapshotCanvasState, clone: cloneInk };');
  const data = fixture();
  const original = data.ink;
  const originalJson = JSON.stringify(original);
  const api = create(data, {});
  const ink = api.read(), stroke = ink.strokes[0], point = stroke.points[0], arrow = ink.arrows[0];
  assert.notEqual(ink, original, 'initial normalization must detach caller-owned ink');
  assert.deepEqual(ink.strokes[1].points[0], { x: 700, y: 400 });
  for (let i = 0; i < 20; i++) {
    assert.equal(api.read(), ink, 'ordinary access must retain live ink identity');
    assert.equal(api.read().strokes[0], stroke);
    assert.equal(api.read().strokes[0].points[0], point);
    assert.equal(api.read().arrows[0], arrow);
  }
  const snapshot = api.snapshot();
  point.x = 999; point.p = 0.9; point.tilt = 0.8;
  arrow.start.x = 999; arrow.end.y = 999; arrow.waypoints[0].x = 999;
  ink.arrows[1].control.x = 999;
  assert.deepEqual(snapshot.ink.strokes[0].points[0], { x: 100, y: 100, p: 0.2, tilt: 0.25 });
  assert.deepEqual(snapshot.ink.arrows[0].start, { x: 400, y: 200 });
  assert.deepEqual(snapshot.ink.arrows[0].end, { x: 600, y: 200 });
  assert.deepEqual(snapshot.ink.arrows[0].waypoints, [{ x: 500, y: 260 }]);
  assert.deepEqual(snapshot.ink.arrows[1].control, { x: 800, y: 190 });
  assert.equal(JSON.stringify(original), originalJson, 'live changes must not mutate input');
  data.ink = api.clone(snapshot.ink);
  data.ink.arrows[0].waypoints[0].x = 123;
  assert.equal(snapshot.ink.arrows[0].waypoints[0].x, 500, 'restored ink must not alias history');

  for (const invalid of [null, undefined, 3, {}, { version: 1, strokes: null, arrows: [] }]) {
    data.ink = invalid;
    const recovered = api.read();
    assert.deepEqual(recovered, { version: 1, strokes: [], arrows: [] });
    assert.equal(api.read(), recovered, 'malformed containers must normalize only once');
  }
  data.ink = { version: 0, strokes: [{ points: [['3', '4']] }], arrows: [] };
  assert.deepEqual(api.read().strokes[0].points[0], { x: 3, y: 4 });
  return { liveIdentity: true, inputIndependent: true, snapshotIndependent: true, malformedRecovery: true };
}

const html = `<!doctype html><body class="editor-page" data-mode="normal" data-mode-submode="clean"><div id="viewport" class="canvas-viewport"><div id="surface" class="canvas-surface"><svg id="edges" class="canvas-edges-layer"></svg><svg id="ink" class="canvas-ink-layer"></svg></div></div><div id="empty"></div><div id="tools">${['select', 'eraser', 'sketch-rounded-rect', 'sketch-diamond', 'sketch-ellipse', 'pen', 'lasso'].map((tool) => '<button data-canvas-tool="' + tool + '">' + tool + '</button>').join('')}</div>`;

async function makePage(browser, script, data, renderInk = true, pointCount = 0) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce' });
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(error.message));
  // Every request is answered in memory; there is no HTTP server or persistent data root.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/canvas-import-source') {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: fixture(), revision: 'test' }) });
    }
    if (url.pathname === '/api/canvas-asset') {
      return route.fulfill({ contentType: 'text/markdown', body: '# Resize attachment\nFriendly test content.' });
    }
    if (url.pathname.startsWith('/api/')) {
      return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
    }
    if (url.pathname.startsWith('/fonts/')) {
      const font = path.join(root, 'assets/fonts', path.basename(url.pathname));
      if (fs.existsSync(font)) return route.fulfill({ contentType: 'font/woff2', body: fs.readFileSync(font) });
    }
    if (url.pathname.endsWith('/styles.css')) return route.fulfill({ contentType: 'text/css', body: styles });
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  await page.goto('http://127.0.0.1/canvas-ink-test');
  await page.addStyleTag({ content: styles
    + '\n#viewport{position:fixed;inset:0}#tools{position:fixed;bottom:0;z-index:10}' });
  for (const filename of ['canvas-changes.js', 'canvas-import.js', 'ruler.js', 'canvas-timer.js']) {
    await page.addScriptTag({ content: fs.readFileSync(path.join(root, 'assets', filename), 'utf8') });
  }
  await page.addScriptTag({ content: script });
  await page.evaluate(({ data, renderInk, pointCount }) => {
    localStorage.setItem('canvas:mode', 'normal');
    localStorage.setItem('canvas:eraserMode', 'stroke');
    if (pointCount) {
      data.ink.strokes = Array.from({ length: pointCount / 500 }, (_, s) => ({ id: 's' + s, width: 3,
        points: Array.from({ length: 500 }, (_, p) => ({ x: p, y: s * 12 + p % 7, p: 0.5 })) }));
    }
    window.testData = data;
    window.testChanges = 0;
    window.testApi = CanvasModule.init({
      viewport: document.getElementById('viewport'), surface: document.getElementById('surface'),
      edgesLayer: document.getElementById('edges'), inkLayer: renderInk ? document.getElementById('ink') : null,
      emptyHint: document.getElementById('empty'), drawToolbar: document.getElementById('tools'),
      initialViewport: { scale: 1, centerX: 600, centerY: 400 }, data, onChange() { window.testChanges++; },
    });
  }, { data, renderInk, pointCount });
  return page;
}

async function browserRegression(browser) {
  const page = await makePage(browser, source, fixture());
  try {
    const result = await page.evaluate(async () => {
      const check = (ok, message) => { if (!ok) throw new Error(message); };
      const data = testApi.getData();
      const initial = JSON.stringify(data.ink);
      const live = data.ink, point = live.strokes[0].points[0], arrow = live.arrows[0];
      for (let i = 0; i < 20; i++) CanvasModule.notify();
      check(data.ink === live && live.strokes[0].points[0] === point && live.arrows[0] === arrow, 'notify replaced live ink');
      point.x = 110; point.p = 0.7; arrow.waypoints[0].x = 510;
      CanvasModule.pushHistory(); CanvasModule.notify();
      testApi.undo();
      check(JSON.stringify(data.ink) === initial, 'undo failed to restore initial ink');
      data.ink.strokes[0].points[0].x = 999; data.ink.arrows[0].waypoints[0].x = 999;
      testApi.redo();
      check(data.ink.strokes[0].points[0].x === 110 && data.ink.arrows[0].waypoints[0].x === 510, 'redo aliased live edits');
      testApi.undo();
      check(JSON.stringify(data.ink) === initial, 'live restored edits polluted initial history');

      await CanvasModule.importManagedCanvas('synthetic');
      check(data.ink.strokes.length === 6 && data.ink.arrows.length === 4, 'ink import did not merge');
      check(data.ink.strokes[3].points[0].p === 0.2 && data.ink.strokes[3].points[0].tilt === 0.25, 'import lost pressure or tilt');
      const imported = data.ink; CanvasModule.notify();
      check(data.ink === imported, 'post-import access replaced ink');
      testApi.undo(); check(JSON.stringify(data.ink) === initial, 'import undo failed');
      testApi.redo(); check(data.ink.strokes.length === 6, 'import redo failed');
      testApi.undo();

      const surface = document.getElementById('surface'), append = surface.appendChild;
      let failedOnce = false, rejected = false;
      surface.appendChild = function (element) {
        if (!failedOnce) { failedOnce = true; throw new Error('synthetic render failure'); }
        return append.call(this, element);
      };
      try { await CanvasModule.importManagedCanvas('synthetic'); } catch (_) { rejected = true; }
      finally { surface.appendChild = append; }
      check(rejected && JSON.stringify(data.ink) === initial, 'failed import did not roll back');

      const tool = (name) => document.querySelector('[data-canvas-tool="' + name + '"]').click();
      const erase = (x, y) => {
        const viewport = document.getElementById('viewport');
        for (const type of ['pointerdown', 'pointerup']) viewport.dispatchEvent(new PointerEvent(type,
          { bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse' }));
      };
      tool('eraser'); erase(130, 100);
      check(!data.ink.strokes.some((stroke) => stroke.id === 'pressure'), 'whole-stroke erase failed');
      testApi.undo(); check(JSON.stringify(data.ink) === initial, 'whole-stroke erase undo failed');
      tool('eraser');
      const area = document.querySelector('[data-eraser-mode="area"]');
      check(area?.getAttribute('aria-pressed') === 'false', 'eraser menu did not show the active option');
      area.click();
      erase(150, 300);
      const fragments = data.ink.strokes.filter((stroke) => !['pressure', 'legacy'].includes(stroke.id));
      check(fragments.length === 2 && fragments.every((stroke) => stroke.points.every((p) => p.p === 0.6 && p.tilt === 0.4)), 'area erase fragments lost geometry/attributes');
      testApi.undo(); check(JSON.stringify(data.ink) === initial, 'area erase undo failed');

      return { notifyIdentity: true, undoRedo: true, importUndoRedo: true, importRollback: true,
        strokeErase: true, areaErase: true };
    });
    assert.deepEqual(page.errors, []);
    return result;
  } finally { await page.close(); }
}

function drawingFixture() {
  const data = fixture();
  data.ink.strokes.push(
    { id: 'highlight', hl: true, width: 12, color: '#dd7e20', opacity: 0.4,
      points: [[210, 330], [280, 330], [350, 330]] },
    { color: '#222222', width: 4, points: [[570, 580], [630, 580], [680, 580]] },
    { id: 'calligraphy', calligraphy: true, nibAngle: 30, width: 6,
      points: [{ x: 730, y: 550, p: 0.6, tilt: 0.4 }, { x: 800, y: 550, p: 0.8, tilt: 0.5 }] });
  data.nodes = [
    { id: 'card', kind: 'card', x: 215, y: 245, text: 'Card' },
    { id: 'other', kind: 'card', x: 550, y: 270, text: 'Other' },
  ];
  data.edges = [{ id: 'link', from: 'card', to: 'other', curve: 'straight' }];
  return data;
}

function drawingMouse(page) {
  const screen = (x, y) => page.locator('[data-role="canvas-ink"], #ink').evaluate((svg, [x, y]) => {
    const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
    return { x: p.x, y: p.y };
  }, [x, y]);
  const click = async (x, y, count = 1) => {
    const p = await screen(x, y);
    await page.mouse.click(p.x, p.y, { clickCount: count });
  };
  const dragScreen = async (from, to, finish = true) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    if (finish) await page.mouse.up();
  };
  const drag = async (x, y, targetX, targetY, finish = true) => {
    await dragScreen(await screen(x, y), await screen(targetX, targetY), finish);
  };
  return { screen, click, dragScreen, drag };
}

function closeTo(actual, expected, message) {
  assert(Math.abs(actual - expected) < 1.1, message + ' (' + actual + ' vs ' + expected + ')');
}

async function afterPaint(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function frameDragRegression(browser) {
  const state = { version: 2, nodes: [], edges: [], ink: { arrows: [], strokes: [
    { id: 'left', width: 3, points: [[210, 190], [210, 310], [330, 310]] },
    { id: 'right', width: 3, points: [[470, 220], [470, 340], [545, 340]] },
  ] } };
  const page = await makePage(browser, source, state);
  const mouse = drawingMouse(page);
  const toolbar = page.locator('.canvas-drawing-toolbar');
  const frame = page.locator('.canvas-drawing-controls rect');
  const changed = () => page.evaluate(() => testChanges);
  const strokes = () => page.evaluate(() => structuredClone(testApi.getData().ink.strokes));
  try {
    const original = await strokes();
    await mouse.click(210, 230);
    const startBar = await toolbar.boundingBox();
    const startFrame = await frame.boundingBox();
    await page.evaluate(() => { window.widthField = document.querySelector('[data-drawing-field="width"] input'); });
    await mouse.click(270, 250);
    assert.equal(await page.locator('.drawing-selected').count(), 1, 'a click in empty frame space retains selection');
    await mouse.click(270, 250, 2);
    assert.equal(await page.locator('.node').count(), 0, 'an empty-frame double click does not create a card');
    await mouse.drag(270, 250, 318, 287, false);
    await afterPaint(page);
    const liveBar = await toolbar.boundingBox(), liveFrame = await frame.boundingBox();
    closeTo(liveBar.x - startBar.x, 48, 'toolbar moves with the preview horizontally');
    closeTo(liveBar.y - startBar.y, 37, 'toolbar moves with the preview vertically');
    closeTo(liveFrame.x - startFrame.x, 48, 'frame moves before release');
    assert.equal(await toolbar.evaluate((bar) => getComputedStyle(bar).pointerEvents), 'none');
    assert(await page.evaluate(() => widthField === document.querySelector('[data-drawing-field="width"] input')));
    assert.equal(await changed(), 0);
    assert.deepEqual(await strokes(), original);
    await page.mouse.up();
    assert.equal(await changed(), 1);
    assert.equal(await toolbar.evaluate((bar) => getComputedStyle(bar).pointerEvents), 'auto');

    await page.keyboard.down('Shift');
    await mouse.click(470, 263);
    await page.keyboard.up('Shift');
    assert.equal(await page.locator('.drawing-selected').count(), 2);
    const group = await strokes(), groupBar = await toolbar.boundingBox();
    await mouse.drag(399, 273, 451, 298, false);
    await afterPaint(page);
    closeTo((await toolbar.boundingBox()).x - groupBar.x, 52, 'mixed geometry shares one moving toolbar');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    closeTo((await toolbar.boundingBox()).x, groupBar.x, 'cancel restores the toolbar');
    assert.deepEqual(await strokes(), group);
    assert.equal(await changed(), 1);
    const rotate = await page.locator('[data-drawing-handle="rotate"]').boundingBox();
    const knob = { x: rotate.x + rotate.width / 2, y: rotate.y + rotate.height / 2 };
    await mouse.dragScreen(knob, { x: knob.x + 163, y: knob.y + 100 }, false);
    await afterPaint(page);
    assert(Math.abs((await toolbar.boundingBox()).y - groupBar.y) > 10, 'rotation updates toolbar before release');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    const scale = await page.locator('[data-drawing-handle="se"]').boundingBox();
    const corner = { x: scale.x + scale.width / 2, y: scale.y + scale.height / 2 };
    await mouse.dragScreen(corner, { x: corner.x + 95, y: corner.y + 45 }, false);
    await afterPaint(page);
    assert((await toolbar.boundingBox()).x - groupBar.x > 20, 'scaling updates toolbar before release');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await mouse.drag(399, 273, 451, 298);
    assert.equal(await changed(), 2, 'group move saves once');
    const moved = await strokes();
    for (let i = 0; i < group.length; i++) closeTo(moved[i].points[0].x - group[i].points[0].x, 52, 'each selected member moved');
    await page.evaluate(() => testApi.undo());
    assert.deepEqual(await strokes(), group);
    assert.deepEqual(page.errors, []);
    return { interiorMove: true, groupMove: true, toolbarPreview: true, cancelAndUndo: true };
  } finally { await page.close(); }
}

async function decorResizeRegression(browser) {
  const geometry = { x: 365, y: 255, width: 220, height: 130, rotation: 23 };
  const node = { id: 'sketch', kind: 'shape', shapeType: 'sketch-rounded-rect', layer: 'front', ...geometry };
  const attachment = { id: 'attachment', kind: 'md', name: 'Resize note', assetPath: 'attachments/note.md',
    layer: 'front', x: 675, y: 260, width: 270, height: 160, rotation: 0 };
  const page = await makePage(browser, source, { version: 2, nodes: [node, attachment], edges: [], ink: { strokes: [], arrows: [] } });
  const target = page.locator('.decor-object[data-id="sketch"]');
  const mouse = drawingMouse(page);
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      document.body.dataset.mode = 'decor';
      localStorage.setItem('canvas:mode', 'decor');
      CanvasModule.setMode('decor');
    });
    const state = () => page.evaluate(() => {
      const { x, y, width, height, rotation } = testApi.getData().nodes[0];
      return { x, y, width, height, rotation };
    });
    const anchor = (sx, sy) => target.evaluate((el, [x, y]) => {
      const p = new DOMPoint(50 - 50 * x, 50 - 50 * y).matrixTransform(el.querySelector('.decor-svg').getScreenCTM());
      return { x: p.x, y: p.y };
    }, [sx, sy]);
    const fixed = (before, after, message) => {
      assert(Math.hypot(after.x - before.x, after.y - before.y) < 1.1, message);
    };
    const move = (from, dx, dy) => {
      const angle = geometry.rotation * Math.PI / 180;
      return { x: from.x + Math.cos(angle) * dx - Math.sin(angle) * dy, y: from.y + Math.sin(angle) * dx + Math.cos(angle) * dy };
    };
    const handle = async (dir) => {
      const b = await target.locator('.decor-resize-' + dir).boundingBox();
      assert(b && b.width && b.height, 'visible ' + dir + ' handle');
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const directions = [['n', 0, -1], ['ne', 1, -1], ['e', 1, 0], ['se', 1, 1], ['s', 0, 1], ['sw', -1, 1], ['w', -1, 0], ['nw', -1, -1]];
    for (const [dir, sx, sy] of directions) {
      await target.click();
      const opposite = await anchor(sx, sy);
      const from = await handle(dir);
      const dx = dir === 'ne' ? -75 : sx * 27, dy = dir === 'ne' ? 0 : sy * 19;
      const before = await page.evaluate(() => testChanges);
      await mouse.dragScreen(from, move(from, dx, dy), false);
      await afterPaint(page);
      fixed(opposite, await anchor(sx, sy), dir + ' holds its opposite anchor while moving');
      const during = await state();
      closeTo(during.width, geometry.width + sx * dx, dir + ' horizontal direction');
      closeTo(during.height, geometry.height + sy * dy, dir + ' vertical direction');
      assert.equal(await target.evaluate((el) => getComputedStyle(el).transitionProperty), 'none');
      assert.equal(await page.evaluate(() => testChanges), before);
      await page.mouse.up();
      fixed(opposite, await anchor(sx, sy), dir + ' release is stable');
      assert.equal(await page.evaluate(() => testChanges), before + 1);
      await page.evaluate(() => testApi.undo());
      assert.deepEqual(await state(), geometry);
      await target.evaluate((el) => Promise.allSettled(el.getAnimations().map((motion) => motion.finished)));
    }
    await target.click();
    const from = await handle('ne'), opposite = await anchor(1, -1);
    await mouse.dragScreen(from, move(from, -260, 0), false);
    await afterPaint(page);
    assert.equal((await state()).width, 20);
    fixed(opposite, await anchor(1, -1), 'minimum width keeps the same anchor');
    const halfway = move(from, -160, 0);
    await page.mouse.move(halfway.x, halfway.y, { steps: 4 });
    await afterPaint(page);
    closeTo((await state()).width, 60, 'reversing after the limit resumes smoothly');
    fixed(opposite, await anchor(1, -1), 'returning from the minimum holds the anchor');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.deepEqual(await state(), geometry);
    assert.equal(await target.evaluate((el) => el.classList.contains('resizing')), false);

    const attached = page.locator('.decor-object[data-id="attachment"]');
    await attached.locator('.attach-head').click();
    const attachedCorner = await attached.locator('.decor-resize-nw').boundingBox();
    assert(attachedCorner);
    const attachStart = await attached.boundingBox();
    await attached.evaluate((el) => { window.resizeAttachmentBody = el.querySelector('.attach-body'); });
    const cornerCenter = { x: attachedCorner.x + attachedCorner.width / 2, y: attachedCorner.y + attachedCorner.height / 2 };
    await mouse.dragScreen(cornerCenter, { x: cornerCenter.x - 37, y: cornerCenter.y - 22 }, false);
    await afterPaint(page);
    const attachLive = await attached.boundingBox();
    fixed({ x: attachStart.x + attachStart.width, y: attachStart.y + attachStart.height },
      { x: attachLive.x + attachLive.width, y: attachLive.y + attachLive.height }, 'attachment resize holds opposite corner');
    await page.mouse.up();
    assert(await attached.evaluate((el) => el.querySelector('.attach-body') === resizeAttachmentBody));
    assert.deepEqual(page.errors, []);
    return { directions: 8, anchoredWithMotion: true, minimumAndReturn: true, cancel: true, attachment: true };
  } finally { await page.close(); }
}

async function drawingRegression(browser) {
  const page = await makePage(browser, source, drawingFixture());
  const data = () => page.evaluate(() => structuredClone(testApi.getData()));
  const stroke = async (id) => (await data()).ink.strokes.find((item) => item.id === id);
  const arrow = async (id) => (await data()).ink.arrows.find((item) => item.id === id);
  const choose = (tool) => page.locator('[data-canvas-tool="' + tool + '"]').click();
  const selectedInk = () => page.locator('.drawing-selected').evaluateAll((paths) => paths.map((p) => p.dataset.id).sort());
  const panel = page.locator('.canvas-drawing-toolbar');
  const mouse = drawingMouse(page);
  const handle = async (part) => {
    const box = await page.locator(part).boundingBox();
    assert(box, 'visible control ' + part);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  try {
    const original = await data();
    assert(original.ink.strokes.find((item) => item.points[0].x === 570).id, 'old stroke got a stable ID');
    await mouse.click(130, 100);
    assert.deepEqual(await selectedInk(), ['pressure']);
    assert(await panel.isVisible());
    assert.equal(await page.evaluate(() => testChanges), 0, 'point selection does not save');
    await page.evaluate(() => { window.unrelatedStroke = document.querySelector('[data-id="legacy"].canvas-ink-stroke'); });
    await mouse.drag(130, 100, 179, 129, false);
    assert.deepEqual(await stroke('pressure'), original.ink.strokes[0], 'preview has not mutated the model');
    await page.mouse.up();
    closeTo((await stroke('pressure')).points[0].x, 149, 'moved pressure stroke');
    assert.equal((await stroke('pressure')).points[0].tilt, 0.25);
    assert.equal(await page.evaluate(() => testChanges), 1, 'one save for one drag');
    await page.evaluate(() => testApi.undo());
    assert.deepEqual(await stroke('pressure'), original.ink.strokes[0]);
    await page.evaluate(() => testApi.redo());
    assert.equal(await page.evaluate(() => unrelatedStroke === document.querySelector('[data-id="legacy"].canvas-ink-stroke')), true,
      'editing and history preserve unrelated SVG paths');
    await mouse.drag(177, 129, 220, 178, false);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    closeTo((await stroke('pressure')).points[0].x, 149, 'Escape cancelled the live transform');
    await mouse.drag(177, 129, 240, 160, false);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.mouse.up();
    closeTo((await stroke('pressure')).points[0].x, 149, 'blur cancelled the transform');

    await mouse.drag(207, 225, 380, 362);
    assert.deepEqual(await selectedInk(), ['highlight']);
    assert.equal(await page.locator('.node[data-id="card"]').evaluate((el) => el.classList.contains('selected')), true);
    assert.equal(await panel.isVisible(), false, 'mixed selection has no drawing properties');
    const initialLink = await page.locator('.canvas-edge[data-id="link"]').getAttribute('d');
    await mouse.drag(271, 330, 318, 365);
    closeTo((await stroke('highlight')).points[0].x, 257, 'mixed move from ink');
    closeTo((await data()).nodes[0].x, 262, 'card moved with ink');
    assert.notEqual(await page.locator('.canvas-edge[data-id="link"]').getAttribute('d'), initialLink);
    await mouse.drag(290, 290, 315, 301);
    closeTo((await stroke('highlight')).points[0].x, 282, 'mixed move from card');
    closeTo((await data()).nodes[0].x, 287, 'second card move');
    await page.keyboard.press('Delete');
    assert.equal((await data()).nodes.some((node) => node.id === 'card'), false);
    assert.equal(await stroke('highlight'), undefined, 'mixed Delete removes drawing and card');
    await page.evaluate(() => testApi.undo());
    assert(await stroke('highlight'), 'one undo restores the ink');
    assert((await data()).nodes.some((node) => node.id === 'card'), 'one undo also restores the card');

    await mouse.drag(690, 379, 837, 579);
    assert.deepEqual(await selectedInk(), ['calligraphy', 'legacy']);
    const before = await data();
    const opposite = await handle('[data-drawing-handle="nw"]');
    const corner = await handle('[data-drawing-handle="se"]');
    await mouse.dragScreen(corner, { x: opposite.x + (corner.x - opposite.x) * 1.3, y: opposite.y + (corner.y - opposite.y) * 1.3 });
    const scaled = await stroke('calligraphy');
    closeTo(scaled.width, 7.8, 'uniform scale changes line width');
    assert.deepEqual(scaled.points.map(({ p, tilt }) => [p, tilt]), [[0.6, 0.4], [0.8, 0.5]]);
    const bounds = await page.locator('.canvas-drawing-controls rect').boundingBox();
    const rotator = await handle('[data-drawing-handle="rotate"]');
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const sweep = 86 * Math.PI / 180, arm = center.y - rotator.y;
    await page.keyboard.down('Shift');
    await mouse.dragScreen(rotator, { x: center.x + arm * Math.sin(sweep), y: center.y - arm * Math.cos(sweep) });
    await page.keyboard.up('Shift');
    closeTo((await stroke('calligraphy')).nibAngle, 120, 'rotation follows nib direction');
    const widthField = panel.locator('[data-drawing-field="width"] input');
    assert.equal(await widthField.inputValue(), '', 'differing line widths display mixed state');
    await widthField.fill('9');
    await widthField.press('Enter');
    assert.equal((await stroke('calligraphy')).width, 9);
    assert.equal((await stroke('legacy')).width, 9);
    assert.equal((await stroke('calligraphy')).color, before.ink.strokes.find((item) => item.id === 'calligraphy').color);
    assert.equal(await page.evaluate(() => localStorage.getItem('canvas:penDefaults')), null, 'changing selected stroke does not change the pen');

    await mouse.drag(450, 230, 483, 250);
    const moved = await arrow('poly');
    closeTo(moved.start.x, 433, 'move whole arrow');
    assert.equal(moved.waypoints.length, 1, 'dragging the body did not create a waypoint');
    closeTo(moved.waypoints[0].x, 533, 'waypoint was translated with the arrow');
    await panel.getByRole('button', { name: '编辑路径' }).click();
    const midpoint = page.locator('[data-drawing-point="midpoint"]').first();
    await midpoint.click();
    assert.equal((await arrow('poly')).waypoints.length, 2);
    await page.locator('[data-drawing-point="waypoint"]').first().dblclick();
    assert.equal((await arrow('poly')).waypoints.length, 1);
    const start = await handle('[data-drawing-point="start"]');
    await mouse.dragScreen(start, { x: start.x + 18, y: start.y + 15 });
    assert((await arrow('poly')).start.x > moved.start.x + 10);
    await page.evaluate(() => testApi.undo());
    closeTo((await arrow('poly')).start.x, moved.start.x, 'endpoint undo');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('[data-drawing-point]').count(), 0);
    assert.deepEqual(await selectedInk(), ['poly'], 'first Escape preserves selection');
    await page.keyboard.press('Escape');
    assert.deepEqual(await selectedInk(), []);
    await mouse.click(800, 170, 2);
    const control = await handle('[data-drawing-point="control"]');
    await mouse.dragScreen(control, { x: control.x + 15, y: control.y - 28 });
    assert((await arrow('free')).control.y < 175, 'curved arrow bend is independently editable');

    await choose('sketch-rounded-rect');
    await mouse.drag(360, 490, 470, 567);
    let shape = (await data()).nodes.find((node) => node.shapeType === 'sketch-rounded-rect');
    assert(shape);
    await mouse.click(60, 620);
    await mouse.drag(shape.x + shape.width / 2, shape.y + shape.height / 2, shape.x + shape.width / 2 + 62, shape.y + shape.height / 2);
    let updated = (await data()).nodes.find((node) => node.id === shape.id);
    closeTo(updated.x, shape.x + 62, 'shape can be selected after deselection in Canvas mode');
    const scale = await handle('[data-drawing-handle="se"]');
    await mouse.dragScreen(scale, { x: scale.x + 46, y: scale.y + 32 });
    updated = (await data()).nodes.find((node) => node.id === shape.id);
    assert(updated.width > shape.width + 20);
    await panel.locator('[data-drawing-field="fill"] input').fill('#228844');
    assert.equal((await data()).nodes.find((node) => node.id === shape.id).fillColor, '#228844');
    for (const [tool, x] of [['sketch-diamond', 190], ['sketch-ellipse', 915]]) {
      await choose(tool);
      await mouse.drag(x, 490, x + 95, 590);
      shape = (await data()).nodes.find((node) => node.shapeType === tool);
      assert(shape);
      await mouse.click(60, 620);
      const cx = shape.x + shape.width / 2, cy = shape.y + shape.height / 2;
      await mouse.drag(cx, cy, cx, cy + 25);
      closeTo((await data()).nodes.find((node) => node.id === shape.id).y, shape.y + 25, tool + ' can be picked again');
    }

    const persisted = JSON.parse(JSON.stringify(await data()));
    const reopened = await makePage(browser, source, persisted);
    try {
      await drawingMouse(reopened).click(updated.x + updated.width / 2, updated.y + updated.height / 2);
      assert(await reopened.locator('.canvas-drawing-toolbar').isVisible(), 'reopened shape can be selected in Canvas mode');
      await reopened.evaluate(() => {
        document.body.dataset.backgroundTone = 'dark';
        document.body.dataset.toolbarLanguage = 'en';
        document.dispatchEvent(new Event('editor:languagechange'));
      });
      await reopened.setViewportSize({ width: 410, height: 540 });
      await reopened.waitForFunction(() => {
        const box = document.querySelector('.canvas-drawing-toolbar')?.getBoundingClientRect();
        return box?.width && box.x >= 0 && box.right <= innerWidth + 1;
      });
      await reopened.getByRole('group', { name: 'Drawing properties' }).waitFor();
      assert.deepEqual(reopened.errors, []);
    } finally { await reopened.close(); }
    assert.deepEqual(page.errors, []);
    return { strokeSelect: true, mixedDrag: true, propertyIsolation: true, multiTransform: true, pathEdit: true, sketchReopen: true };
  } finally { await page.close(); }
}

async function largeDrawingRegression(browser) {
  const state = drawingFixture();
  state.ink.strokes.push(...Array.from({ length: 160 }, (_, index) => ({
    id: 'distant-' + index, width: 3, color: '#111111',
    points: Array.from({ length: 500 }, (_, point) => ({ x: 1500 + point, y: index * 9 })),
  })));
  state.ink.strokes.push({ id: 'upper', width: 3, color: '#333333', points: [[100, 100], [160, 100]] });
  const page = await makePage(browser, source, state);
  const mouse = drawingMouse(page);
  try {
    const at = await mouse.screen(130, 100);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => new DOMMatrix(document.querySelector('#surface').style.transform).a < 0.96);
    await mouse.click(130, 100);
    assert.deepEqual(await page.locator('.drawing-selected').evaluateAll((paths) => paths.map((p) => p.dataset.id)), ['upper']);
    await page.evaluate(() => {
      window.otherInkChanged = new Set();
      const layer = document.querySelector('#ink');
      new MutationObserver((entries) => {
        entries.forEach((entry) => {
          const id = entry.target.dataset.id;
          if (id !== 'upper' && id) otherInkChanged.add(id);
        });
      }).observe(layer, { attributes: true, subtree: true });
    });
    await mouse.drag(130, 100, 255, 150);
    await page.evaluate(() => testApi.undo());
    await page.evaluate(() => testApi.redo());
    assert.equal(await page.evaluate(() => otherInkChanged.size), 0, '80k-point canvas only updates the transformed path');
    const moved = await mouse.screen(255, 150);
    await page.mouse.move(moved.x, moved.y);
    for (let n = 0; n < 5; n++) await page.mouse.wheel(0, -200);
    await page.waitForFunction(() => new DOMMatrix(document.querySelector('#surface').style.transform).a > 1.2);
    await page.locator('[data-canvas-tool="eraser"]').click();
    await mouse.click(255, 150);
    const ids = await page.evaluate(() => testApi.getData().ink.strokes.map((item) => item.id));
    assert(!ids.includes('upper') && ids.includes('pressure'), 'eraser uses the transformed position at higher zoom');
    assert.deepEqual(page.errors, []);
    return { topmostHit: true, zoomedErase: true, unaffectedPaths: 160 };
  } finally { await page.close(); }
}

async function waitUntil(read, message, child) {
  for (let i = 0; i < 180; i++) {
    if (child?.exitCode != null) break;
    const result = await read();
    if (result) return result;
    await delay(100);
  }
  assert.fail(message);
}

async function unusedPort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

async function decorCategoryRegression(page, native) {
  await page.locator('[data-role="mode-switch"] [data-mode="decor"]').click();
  const panel = page.locator('[data-role="decor-panel"]');
  const trigger = panel.locator('.decor-category-picker .review-choice-trigger');
  const select = panel.locator('[data-role="decor-category"]');
  const popup = page.locator('.editor-decor-popovers .review-choice-popup');
  await trigger.waitFor();
  assert.equal(await select.inputValue(), 'default');
  await trigger.click();
  assert.equal(await popup.getByRole('option', { name: '默认', exact: true }).getAttribute('aria-selected'), 'true');
  await popup.getByRole('option', { name: '学术', exact: true }).click();
  assert.equal(await select.inputValue(), 'academic');
  assert(await panel.locator('[data-decor-category-section="academic"]').isVisible());
  assert.equal(await panel.locator('[data-decor-category-section="default"]').isVisible(), false);
  await trigger.press('ArrowDown');
  await popup.waitFor();
  await trigger.press('End');
  await trigger.press('Enter');
  assert.equal(await select.inputValue(), 'handdrawn');

  await page.evaluate(() => {
    RelatumI18n.setLanguage('en');
    document.body.dataset.backgroundTone = 'dark';
  });
  assert.equal(await trigger.getAttribute('aria-label'), 'Category');
  assert.equal(await trigger.locator('.review-choice-value').textContent(), 'Hand-drawn');
  if (!native) await page.setViewportSize({ width: 640, height: 540 });
  await trigger.click();
  await popup.getByRole('option', { name: 'Hand-drawn', exact: true }).waitFor();
  const bounds = await popup.boundingBox();
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width && bounds.y + bounds.height <= viewport.height);
  assert.equal(await popup.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(35, 39, 37)');
  await trigger.press('Escape');
  await popup.waitFor({ state: 'detached' });
  assert(await trigger.evaluate((el) => document.activeElement === el));

  await trigger.click();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('editor:toggle-side-panel', { cancelable: true })));
  await popup.waitFor({ state: 'detached' });
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('editor:toggle-side-panel', { cancelable: true })));
  await trigger.click();
  await panel.locator('.side-panel-body').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await popup.waitFor({ state: 'detached' });
  await panel.locator('.side-panel-body').evaluate((el) => { el.scrollTop = 0; });
  await trigger.click();
  await page.evaluate(() => window.EditorShell.setMode('normal'));
  await popup.waitFor({ state: 'detached' });
}

async function runtimeRegression(chromium, headless, native) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-ink-runtime-'));
  const files = path.join(temp, 'data-root', 'canvases');
  fs.mkdirSync(files, { recursive: true });
  const file = path.join(files, 'editable-ink.canvas');
  fs.writeFileSync(file, JSON.stringify(drawingFixture()));
  const port = await unusedPort();
  const host = 'http://127.0.0.1:' + port;
  const python = process.env[native ? 'RELATUM_WEBVIEW_PYTHON' : 'RELATUM_PYTHON'] || (process.platform === 'win32' ? 'py' : 'python');
  const child = spawn(python, native ? ['-B', 'desktop.py', file] : ['-B', 'app.py', '--no-browser', '--port', String(port)], {
    cwd: root,
    windowsHide: true,
    env: { ...process.env, RELATUM_DATA_ROOT: path.dirname(files), ...(native && {
      LOCALAPPDATA: path.join(temp, 'profile'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port,
    }) },
  });
  let logs = '', browser, page, png;
  child.on('error', (error) => { logs += String(error); });
  child.stdout.on('data', (data) => { logs = (logs + data).slice(-5000); });
  child.stderr.on('data', (data) => { logs = (logs + data).slice(-5000); });
  try {
    await waitUntil(async () => {
      try { return (await fetch(host + (native ? '/json/version' : '/api/runtime'))).ok; }
      catch (_) { return false; }
    }, 'the isolated ' + (native ? 'WebView2 runtime' : 'canvas server') + ' starts', child);
    if (native) {
      browser = await chromium.connectOverCDP(host);
      page = await waitUntil(() => browser.contexts()[0].pages().find((tab) => tab.url().includes('editor.html')),
        'the desktop runtime opens the fixture', child);
    } else {
      page = await headless.newPage({ viewport: { width: 1320, height: 850 }, reducedMotion: 'reduce' });
      await page.goto(host + '/editor.html?file=' + encodeURIComponent(file));
    }
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('.canvas-viewport.canvas-drawing-select .canvas-ink-stroke[data-id="pressure"]').waitFor();
    const mouse = drawingMouse(page);
    await mouse.click(130, 100);
    const frame = page.locator('.canvas-drawing-controls rect');
    const toolbar = page.locator('.canvas-drawing-toolbar');
    const insideFrame = async () => {
      const box = await frame.boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height - 2 };
    };
    const p1 = await mouse.screen(130, 100), p2 = await mouse.screen(163, 117);
    const blank = await insideFrame();
    const barBefore = await toolbar.boundingBox();
    await mouse.dragScreen(blank, { x: blank.x + p2.x - p1.x, y: blank.y + p2.y - p1.y }, false);
    await afterPaint(page);
    closeTo((await toolbar.boundingBox()).x - barBefore.x, p2.x - p1.x, 'the runtime toolbar follows an interior mouse drag');
    await page.mouse.up();
    const readDisk = () => JSON.parse(fs.readFileSync(file, 'utf8'));
    const readStroke = () => readDisk().ink.strokes.find((item) => item.id === 'pressure');
    const viewport = await page.locator('[data-role="canvas-viewport"]').boundingBox();
    await page.mouse.move(viewport.x + 20, viewport.y + 94);
    await page.locator('.canvas-toolbox.revealed [data-canvas-tool="sketch-rounded-rect"]').click();
    await mouse.drag(360, 490, 470, 565);
    await page.keyboard.press('Control+s');
    await waitUntil(() => readStroke().points[0].x > 120, 'mouse move is saved to the real canvas file');
    const moved = readStroke().points[0];
    const sketch = await waitUntil(() => readDisk().nodes.find((node) => node.shapeType === 'sketch-rounded-rect'),
      'the new geometric drawing is saved to the real canvas file');
    closeTo(moved.x, 133, 'real runtime moved the stroke');
    await page.reload();
    await page.locator('.canvas-viewport.canvas-drawing-select .canvas-ink-stroke[data-id="pressure"]').waitFor();
    await mouse.click(sketch.x + sketch.width / 2, sketch.y + sketch.height / 2);
    await page.locator('.canvas-drawing-toolbar [data-drawing-field="fill"]').waitFor();
    await mouse.click(moved.x + 30, moved.y);
    await page.locator('.canvas-drawing-toolbar').waitFor();
    const exportPng = () => page.evaluate(async () => {
      const result = await window.CanvasModule.exportImage({ scale: 1 });
      return { png: [...new Uint8Array(await result.blob.arrayBuffer())], width: result.width, height: result.height };
    });
    png = await exportPng();
    assert.deepEqual(png.png.slice(0, 8), [137, 80, 78, 71, 13, 10, 26, 10]);
    await page.keyboard.press('Escape');
    assert.deepEqual(await exportPng(), png, 'selection decorations are excluded from the exported PNG');

    // WebView2 and Edge dispatch a genuine Chromium pen pointer sequence via CDP.
    const cdp = await page.context().newCDPSession(page);
    try {
      await mouse.click(moved.x + 30, moved.y);
      await page.keyboard.down('Shift');
      await mouse.click(150, 300);
      await page.keyboard.up('Shift');
      assert.equal(await page.locator('.drawing-selected').count(), 2);
      const a = await mouse.screen(180, 215);
      const b = await mouse.screen(214, 230);
      for (const [type, point, buttons] of [['mousePressed', a, 1], ['mouseMoved', b, 1], ['mouseReleased', b, 0]]) {
        await cdp.send('Input.dispatchMouseEvent', {
          type, ...point, pointerType: 'pen', button: type === 'mouseMoved' ? 'none' : 'left',
          buttons, clickCount: 1, force: buttons ? 0.65 : 0, tiltX: 12, tiltY: 8,
        });
      }
      await page.keyboard.press('Control+s');
      await waitUntil(() => readStroke().points[0].x > 150, 'pen pointer move is saved');
      assert.equal(readStroke().points[0].p, 0.2, 'stored pressure survived pen transform');
      closeTo(readDisk().ink.strokes.find((item) => item.id === 'area').points[0].x, 134, 'pen also moved the second selected stroke');
    } finally { await cdp.detach(); }
    await decorCategoryRegression(page, native);
    assert.deepEqual(errors, []);
    return { savedAndReopened: true, pngWithoutControls: true, penPointer: true, categoryChoice: true };
  } catch (error) {
    if (logs) console.error(logs);
    throw error;
  } finally {
    if (native && page) {
      await page.evaluate(() => setTimeout(() => window.pywebview?.api?.close_window(), 100)).catch(() => {});
      if (child.exitCode === null && child.signalCode === null) await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)), delay(3000, undefined, { ref: false }),
      ]);
    }
    if (browser) await browser.close().catch(() => {});
    else if (page) await page.close();
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = new Promise((resolve) => child.once('close', resolve));
      child.kill();
      await stopped;
    }
    const resolved = fs.realpathSync(temp);
    assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
    assert(path.basename(resolved).startsWith('relatum-ink-runtime-'));
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
}

async function benchmark(browser) {
  const refIndex = process.argv.indexOf('--baseline-ref');
  const ref = refIndex >= 0 ? process.argv[refIndex + 1] : 'HEAD';
  assert(ref, '--baseline-ref requires a Git revision');
  const baseline = execFileSync('git', ['show', ref + ':assets/canvas.js'], { cwd: root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  const results = [];
  for (const totalPoints of [50000, 200000, 500000]) {
    const data = { version: 2, nodes: [], edges: [], ink: { version: 1, arrows: [], strokes: [] } };
    const result = { totalPoints };
    for (const [name, script] of [['before', baseline], ['after', source]]) {
      const page = await makePage(browser, script, data, false, totalPoints);
      try {
        result[name] = await page.evaluate(() => {
          for (let i = 0; i < 3; i++) CanvasModule.notify();
          const ink = testData.ink, samples = [];
          for (let i = 0; i < 11; i++) { const t = performance.now(); CanvasModule.notify(); samples.push(performance.now() - t); }
          samples.sort((a, b) => a - b);
          return { medianMs: samples[5], p90Ms: samples[9], maxMs: samples[10], liveIdentity: testData.ink === ink };
        });
        assert.deepEqual(page.errors, []);
      } finally { await page.close(); }
    }
    assert.equal(result.after.liveIdentity, true);
    results.push(result);
  }
  return results;
}

async function main() {
  const report = { unit: unitRegression() };
  if (process.argv.includes('--browser')) {
    const playwright = require(process.env.RELATUM_PLAYWRIGHT || 'playwright');
    const browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.RELATUM_EDGE_PATH });
    try {
      report.browser = browser.version();
      report.functional = await browserRegression(browser);
      report.drawing = await drawingRegression(browser);
      report.frameDrag = await frameDragRegression(browser);
      report.decorResize = await decorResizeRegression(browser);
      report.largeDrawing = await largeDrawingRegression(browser);
      if (process.argv.includes('--integration')) report.editor = await runtimeRegression(playwright.chromium, browser, false);
      if (process.argv.includes('--webview2')) report.webview2 = await runtimeRegression(playwright.chromium, browser, true);
      if (process.argv.includes('--benchmark')) report.notifyBenchmark = await benchmark(browser);
    } finally { await browser.close(); }
  }
  const reportIndex = process.argv.indexOf('--report');
  if (reportIndex >= 0) fs.writeFileSync(process.argv[reportIndex + 1], JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}

if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
