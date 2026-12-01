'use strict';
// Real Edge + disposable service/profile. Never reads personal images or libraries.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.RELATUM_PLAYWRIGHT || 'playwright');
const repo = path.resolve(__dirname, '..'), pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const catalog = JSON.parse(fs.readFileSync(path.join(repo, 'assets/feature-catalog.json'), 'utf8'));
const artifacts = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-image-markup-'));
const native = process.argv.includes('--native');
const turnsOnly = process.argv.includes('--turns-only');
async function freePort() {
  const socket = net.createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve)); return port;
}
async function fixture({ only = false, dpr = 1 } = {}) {
  const directory = fs.mkdtempSync(path.join(artifacts, 'run-')), port = await freePort(), debug = native ? await freePort() : 0;
  const choices = Object.fromEntries(catalog.features.map(item => [item.id, only ? ['daily', 'daily.images'].includes(item.id) : item.id !== 'runtime.preload']));
  const args = ['-B', native ? 'desktop.py' : 'app.py', ...(!native ? ['--no-browser', '--port', String(port)] : []), '--launch-profile', JSON.stringify({ version: 1, features: choices })];
  const server = spawn(native ? process.env.RELATUM_NATIVE_PYTHON || process.env.RELATUM_PYTHON || 'python' : process.env.RELATUM_PYTHON || 'python', args,
    { cwd: repo, windowsHide: true, env: { ...process.env, RELATUM_DATA_ROOT: directory, ...(native ? { LOCALAPPDATA: directory, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + debug } : {}) } });
  let logs = '', browser, context;
  server.stdout.on('data', chunk => logs += chunk); server.stderr.on('data', chunk => logs += chunk);
  try {
    const base = 'http://127.0.0.1:' + (native ? debug : port);
    let ready = false;
    for (let i = 0; i < 240; i++) {
      if (server.exitCode !== null) throw Error(logs);
      try { if ((await fetch(base + (native ? '/json/version' : ''))).ok) { ready = true; break; } } catch (_) {}
      await pause(100);
    }
    assert(ready, 'isolated service starts: ' + logs);
    browser = native ? await chromium.connectOverCDP(base) : await chromium.launch({ executablePath: process.env.RELATUM_EDGE_PATH, headless: true });
    context = native ? browser.contexts()[0] : await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: dpr, permissions: ['clipboard-read', 'clipboard-write'], reducedMotion: 'reduce' });
    const page = native ? context.pages()[0] || await context.newPage() : await context.newPage(), errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message)); page.on('request', request => requests.push(new URL(request.url()).pathname));
    if (!native) await page.goto(base);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => !!window.RelatumStartWorkspace && !!window.RelatumPageLayout);
    if (native) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
    await page.evaluate(async () => {
      const layout = RelatumStartWorkspace.layout; layout.hidden = layout.hidden.filter(id => id !== 'daily'); await RelatumStartWorkspace.applyLayout(layout);
      await RelatumStartWorkspace.set('daily', { animate: false }); await RelatumDailyWorkspace.navigate('images');
    });
    await page.waitForSelector('.images-empty:visible');
    assert.equal(await page.locator('.images-head h1').textContent(), '图片编辑');
    assert.equal(await page.locator('[data-daily-page="images"]').textContent(), '图片编辑');
    assert.equal(await page.locator('.images-viewport').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
    return { page, errors, requests, directory, async close() { if (native) { try { await page.evaluate(() => pywebview.api.close_window()); } catch (_) {} } await browser.close(); server.kill(); }, logs: () => logs };
  } catch (error) { await browser?.close(); server.kill(); throw error; }
}
async function imageFile(page, { width = 800, height = 500, color = null } = {}) {
  const data = await page.evaluate(async ({ width, height, color }) => {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const c = canvas.getContext('2d');
    if (color) { c.fillStyle = color; c.fillRect(0, 0, width, height); }
    else {
      c.fillStyle = '#f6f7f8'; c.fillRect(0, 0, width, height);
      for (let x = 400; x < 700; x += 4) { c.fillStyle = x % 8 ? '#191919' : '#fafafa'; c.fillRect(x, 40, 4, 100); }
      c.clearRect(0, 0, 32, 32);
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, { width, height, color });
  return { name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from(data) };
}
async function load(page, image) {
  await page.locator('.images-file-input').setInputFiles(image);
  await page.waitForFunction(() => document.querySelector('.images-empty').hidden && !document.querySelector('[data-images-action="copy"]').disabled && document.querySelector('.images-loading').hidden);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function pageTurnChecks(page) {
  await load(page, await imageFile(page, { color: '#2466bb' }));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const result = await page.evaluate(async () => {
    const workspace = RelatumDailyWorkspace;
    const root = document.querySelector('.daily-page-images');
    const canvas = root.querySelector('.images-canvas');
    const nav = document.querySelector('.daily-navigation');
    const turn = deltaY => nav.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
    const tell = node => {
      const style = getComputedStyle(node);
      return { opacity: Number(style.opacity), x: new DOMMatrix(style.transform === 'none' ? undefined : style.transform).m41 };
    };
    const paint = () => [...canvas.getContext('2d').getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data];
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const finish = async node => {
      const animations = node.getAnimations();
      await Promise.all(animations.map(animation => animation.ready));
      animations.forEach(animation => animation.finish());
    };
    const visits = [];
    const observe = event => visits.push(event.detail.page);
    document.addEventListener('daily:pagechange', observe);
    const style = document.documentElement.style;
    style.setProperty('--start-turn-ms', '500ms');
    style.setProperty('--start-turn-leave-ms', '460ms');
    const startColor = paint();
    await workspace.navigate('ledger');
    const exit = root.getAnimations()[0];
    await exit.ready;
    exit.pause(); exit.currentTime = 155;
    const exiting = { ...tell(root), pixels: paint(), hidden: root.hidden, inert: root.inert, a11y: root.getAttribute('aria-hidden'), duration: exit.effect.getTiming().duration };
    const backward = document.querySelector('.daily-page-ledger').getAnimations().find(animation => animation.animationName === 'startViewEnterBack');
    const backwardX = new DOMMatrix(backward.effect.getKeyframes()[0].transform).m41;
    const returning = workspace.navigate('images');
    await returning;
    const returned = { ...tell(root), width: canvas.width, first: root.getAnimations()[0].effect.getKeyframes()[0], current: nav.querySelector('[aria-current="page"]').dataset.dailyPage };
    const suspended = document.querySelector('.daily-page-ledger');
    await Promise.all([finish(root), finish(suspended)]);
    await nextFrame(); await nextFrame();
    const settled = document.querySelectorAll('.daily-page:not([hidden])').length;
    visits.length = 0;
    turn(-60); turn(-60); turn(-60); turn(60);
    await new Promise(resolve => document.addEventListener('daily:pagechange', resolve, { once: true }));
    const batched = [...visits];
    const focus = document.querySelector('.daily-page-focus');
    const direct = { ...tell(focus), inert: focus.inert, motion: !!focus.dataset.dailyMotion };
    await finish(root); await nextFrame();
    const cleared = canvas.width === 0 && root.querySelector('.images-mark-canvas').width === 0 && root.hidden;
    const forward = await workspace.navigate('images');
    const forwardX = new DOMMatrix((root.getAnimations()[0].effect.getKeyframes()[0].transform)).m41;
    const retiring = focus.getAnimations()[0]; await retiring.ready; retiring.finish();
    await nextFrame(); await nextFrame();
    await finish(root); await nextFrame();
    const beforeMinimum = workspace.current;
    turn(-60);
    document.documentElement.dataset.desktopMinimized = '1';
    window.dispatchEvent(new Event('canvasdesktop:visibility'));
    await new Promise(resolve => setTimeout(resolve, 90));
    const minimized = { current: workspace.current, width: canvas.width, motions: document.querySelectorAll('[data-daily-motion],.daily-motion-frozen').length };
    document.documentElement.dataset.desktopMinimized = '0';
    window.dispatchEvent(new Event('canvasdesktop:visibility'));
    document.removeEventListener('daily:pagechange', observe);
    style.setProperty('--start-turn-ms', '210ms');
    style.setProperty('--start-turn-leave-ms', '193ms');
    return { startColor, exiting, backwardX, returned, settled, batched, direct, cleared, forward, forwardX, beforeMinimum, minimized };
  });
  assert.deepEqual(result.startColor, [36, 102, 187, 255]);
  assert.deepEqual(result.exiting.pixels, result.startColor, 'retiring image keeps its painted pixels');
  assert(result.exiting.inert && !result.exiting.hidden && result.exiting.a11y === 'true');
  assert(result.exiting.opacity > 0 && result.exiting.opacity < 1 && result.exiting.x > 0);
  assert.equal(result.exiting.duration, 460);
  assert.equal(result.backwardX, -42);
  assert.equal(result.returned.current, 'images');
  assert(result.returned.width > 0);
  assert(Math.abs(result.returned.first.opacity - result.exiting.opacity) < .01);
  assert(Math.abs(result.returned.x - result.exiting.x) < 1, 'reversal begins at the displayed position');
  assert.equal(result.settled, 1);
  assert.deepEqual(result.batched, ['focus'], 'wheel burst commits only its last intended page');
  assert.deepEqual(result.direct, { opacity: 1, x: 0, inert: false, motion: false }, 'wheel reveals an interactive, stationary page');
  assert(result.cleared, 'completed image exit releases the backing canvas');
  assert.equal(result.forward, true);
  assert.equal(result.forwardX, 42);
  assert.equal(result.beforeMinimum, 'images');
  assert.deepEqual(result.minimized, { current: 'images', width: 0, motions: 0 });
  await page.evaluate(() => RelatumDailyWorkspace.navigate('ledger'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await frames(page);
  assert.equal(await page.locator('.daily-page:not([hidden])').count(), 1);
  assert.equal(await page.locator('[data-daily-motion],.daily-motion-frozen').count(), 0);
  await page.evaluate(() => RelatumDailyWorkspace.navigate('tasks'));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const directions = await page.evaluate(async () => {
    const order = ['tasks', 'calendar', 'focus', 'ledger', 'images'];
    const sequence = [...order.slice(1), ...order.slice(0, -1).reverse()];
    const directions = [];
    for (const id of sequence) {
      const previous = document.querySelector('.daily-page-' + RelatumDailyWorkspace.current);
      await RelatumDailyWorkspace.navigate(id);
      const incoming = document.querySelector('.daily-page-' + id);
      directions.push([id, incoming.dataset.dailyMotion, previous.inert && !previous.hidden]);
      await Promise.all([...previous.getAnimations(), ...incoming.getAnimations()].map(async animation => {
        await animation.ready; animation.finish();
      }));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    return directions;
  });
  assert.deepEqual(directions, [
    ['calendar', 'forward', true], ['focus', 'forward', true], ['ledger', 'forward', true], ['images', 'forward', true],
    ['ledger', 'back', true], ['focus', 'back', true], ['calendar', 'back', true], ['tasks', 'back', true],
  ]);
  const warmWheel = await page.evaluate(async () => {
    const nav = document.querySelector('.daily-navigation');
    for (let i = 0; i < 4; i++) nav.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const page = document.querySelector('.daily-page-images');
    return { current: RelatumDailyWorkspace.current, visible: !page.hidden && !page.inert,
      opacity: getComputedStyle(page).opacity, entering: page.classList.contains('images-entering') };
  });
  assert.deepEqual(warmWheel, { current: 'images', visible: true, opacity: '1', entering: false });
  console.log('Daily page turns: frozen image, reversible layers, wheel batching and minimize passed');
}
async function point(page, x, y, width = 800, height = 500) {
  return page.locator('.images-viewport').evaluate((node, { x, y, width, height }) => {
    const rect = node.getBoundingClientRect(), scale = Math.min(1, (node.clientWidth - 64) / width, (node.clientHeight - 64) / height);
    return { x: rect.left + node.clientLeft + (node.clientWidth - width * scale) / 2 + x * scale, y: rect.top + node.clientTop + (node.clientHeight - height * scale) / 2 + y * scale };
  }, { x, y, width, height });
}
async function drag(page, tool, x, y, x2, y2) {
  if (tool) await page.locator('[data-images-tool="' + tool + '"]').click();
  const start = await point(page, x, y), end = await point(page, x2, y2);
  await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 8 }); await page.mouse.up(); await frames(page);
}
async function copy(page) {
  await page.locator('[data-images-action="copy"]').click();
  await page.waitForFunction(() => document.querySelector('[data-images-action="copy"]').getAttribute('aria-busy') === 'false');
  return page.evaluate(async () => {
    const items = await navigator.clipboard.read(), item = items.find(item => item.types.includes('image/png')); const blob = await item.getType('image/png');
    const bitmap = await createImageBitmap(blob), canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
    const c = canvas.getContext('2d'); c.drawImage(bitmap, 0, 0); bitmap.close();
    return { width: canvas.width, height: canvas.height, bytes: Array.from(c.getImageData(0, 0, canvas.width, canvas.height).data) };
  });
}
function pixel(image, x, y) { const i = (Math.round(y) * image.width + Math.round(x)) * 4; return image.bytes.slice(i, i + 4); }
function red(pixel) { return pixel[0] > 180 && pixel[1] < 140 && pixel[2] < 140 && pixel[3] > 200; }
const frames = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const setting = (page, key) => page.locator('[data-images-setting="' + key + '"]').locator('..').locator('.review-choice-trigger');
async function digest(page) {
  await page.locator('[data-images-action="copy"]').click();
  await page.waitForFunction(() => document.querySelector('[data-images-action="copy"]').getAttribute('aria-busy') === 'false');
  return page.evaluate(async () => {
    const item = (await navigator.clipboard.read()).find(item => item.types.includes('image/png')), blob = await item.getType('image/png');
    const image = await createImageBitmap(blob), canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0); image.close(); const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    return { width: canvas.width, height: canvas.height, alpha: pixels[3], hash: [...new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))].join(',') };
  });
}
async function tap(page, tool, dx = 0, dy = 0) {
  await page.locator('[data-images-tool="' + tool + '"]').click();
  const p = await point(page, 250, 190);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + dx, p.y + dy, { steps: 2 }); await page.mouse.up(); await frames(page);
}
async function trackImageLayers(page) {
  await page.evaluate(() => {
    const base = document.querySelector('.images-canvas').getContext('2d');
    const marks = document.querySelector('.images-mark-canvas').getContext('2d');
    const drawImage = base.drawImage, clearRect = marks.clearRect;
    const outline = document.querySelector('.images-selection');
    const counts = { base: 0, marks: 0 };
    base.drawImage = function (...args) { counts.base++; return drawImage.apply(this, args); };
    marks.clearRect = function (...args) { counts.marks++; return clearRect.apply(this, args); };
    window.readImageLayers = () => ({ ...counts, sameOutline: outline === document.querySelector('.images-selection') });
    window.stopImageLayers = () => { delete base.drawImage; delete marks.clearRect; delete window.readImageLayers; delete window.stopImageLayers; };
  });
}

async function interactionChecks(page) {
  await load(page, await imageFile(page));
  await drag(page, 'rect', 100, 100, 300, 220); const rectangle = await digest(page);
  await drag(page, 'ellipse', 180, 140, 360, 280); const original = await digest(page);
  await trackImageLayers(page);
  await tap(page, 'select');
  assert.deepEqual(await page.evaluate(() => readImageLayers()), { base: 0, marks: 0, sameOutline: true });
  await drag(page, 'select', 250, 190, 280, 215);
  const layerDraws = await page.evaluate(() => { const result = readImageLayers(); stopImageLayers(); return result; });
  assert(layerDraws.marks > 0 && layerDraws.base === 0 && layerDraws.sameOutline, JSON.stringify(layerDraws));
  await page.keyboard.press('Control+z'); assert.deepEqual(await digest(page), original);
  for (const tool of ['rect', 'ellipse', 'arrow', 'line', 'pen', 'mosaic', 'text', 'crop', 'select']) {
    for (const jitter of [0, 3, 4]) {
      await tap(page, tool, jitter);
      assert.equal(await page.locator('[data-images-tool="' + tool + '"]').getAttribute('aria-pressed'), 'true', 'tap retains ' + tool);
      assert.equal(await page.locator('.images-text-editor').isVisible(), false, 'tap on an old annotation does not start text input');
      const selected = await page.locator('.images-selection').boundingBox(), image = await page.locator('.images-image-frame').boundingBox();
      assert(selected && Math.abs(selected.width - image.width * 180 / 800) < 2, 'tap selects topmost ellipse: ' + tool + '/' + jitter + ' ' + JSON.stringify({ selected, image }));
    }
  }
  assert.deepEqual(await digest(page), original, 'taps never alter image pixels');
  await page.keyboard.press('Control+z'); assert.deepEqual(await digest(page), rectangle, 'taps do not append history');
  await page.keyboard.press('Control+Shift+z'); assert.deepEqual(await digest(page), original);
  await tap(page, 'pen'); await page.keyboard.press('Backspace'); assert.deepEqual(await digest(page), rectangle, 'Backspace deletes just selected annotation');
  await page.keyboard.press('Control+z'); await tap(page, 'arrow'); await page.keyboard.press('Delete'); assert.deepEqual(await digest(page), rectangle, 'Delete shares annotation deletion');
  await page.keyboard.press('Control+z');
  await page.locator('[data-images-tool="rect"]').click(); let p = await point(page, 250, 190);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + 5, p.y + 5, { steps: 2 }); await page.mouse.up();
  assert.notDeepEqual(await digest(page), original, 'drag beyond threshold draws even over old annotations');
  await page.keyboard.press('Control+z');
  await page.locator('[data-images-tool="pen"]').click(); p = await point(page, 250, 190);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + 35, p.y + 20, { steps: 5 }); await page.mouse.move(p.x, p.y, { steps: 5 }); await page.mouse.up();
  assert.notDeepEqual(await digest(page), original, 'out-and-back stroke is not classified using only its endpoint');
  await page.keyboard.press('Control+z');
  await page.locator('[data-images-tool="rect"]').click();
  for (const [key, tool, endValue] of [['width', 'rect', '8'], ['size', 'text', '42'], ['block', 'mosaic', '28']]) {
    await page.locator('[data-images-tool="' + tool + '"]').click(); const trigger = setting(page, key);
    assert(await page.locator('[data-images-setting="' + key + '"]').evaluate(node => node.hidden && node.classList.contains('review-select-native')));
    await trigger.focus(); await page.keyboard.press('ArrowDown'); await page.waitForSelector('.images-choice-popovers [role="listbox"]');
    await page.keyboard.press('End'); await page.keyboard.press('Enter');
    assert.equal(await page.locator('[data-images-setting="' + key + '"]').inputValue(), endValue, 'keyboard chooses one option, not two');
    assert.equal(await trigger.evaluate(node => getComputedStyle(node).outlineStyle), 'none', 'no outer black focus outline');
    await trigger.click(); await page.locator('.images-choice-popovers [role="option"]').nth(1).click();
    assert.equal(await page.locator('.images-choice-popovers [role="listbox"]').count(), 0);
  }
  await tap(page, 'pen'); await setting(page, 'width').click();
  await page.keyboard.press('Backspace'); assert(await page.locator('.images-choice-popovers [role="listbox"]').isVisible());
  await page.keyboard.press('Escape'); await page.keyboard.press('Backspace');
  assert.deepEqual(await digest(page), original, 'combobox keys cannot delete a selected annotation');
  await tap(page, 'text'); p = await point(page, 430, 300); await page.mouse.click(p.x, p.y);
  assert(await setting(page, 'size').isVisible(), 'new text switches property controls after selecting a different annotation type');
  await page.locator('.images-text-editor').fill('abc'); await page.keyboard.press('Backspace'); assert.equal(await page.locator('.images-text-editor').inputValue(), 'ab', 'Backspace edits native text');
  await page.keyboard.press('Control+Enter'); await page.locator('[data-images-tool="arrow"]').click(); await page.mouse.dblclick(p.x + 15, p.y + 15);
  assert(await page.locator('.images-text-editor').isVisible(), 'double-click can edit text under a drawing tool');
  await page.keyboard.press('Escape'); await page.keyboard.press('Control+z'); assert.deepEqual(await digest(page), original);
  // Deletion in an active, uncommitted drawing cancels it without a no-op undo entry.
  await page.locator('[data-images-tool="rect"]').click(); p = await point(page, 500, 350);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + 50, p.y + 30, { steps: 3 }); await page.keyboard.press('Backspace'); await page.mouse.up();
  assert.deepEqual(await digest(page), original); await page.keyboard.press('Control+z'); assert.deepEqual(await digest(page), rectangle); await page.keyboard.press('Control+Shift+z');
  await page.locator('[data-images-action="fit"]').click(); await frames(page);
  const beforeZoom = await page.locator('.images-image-frame').boundingBox();
  await page.locator('[data-images-action="in"]').click(); await frames(page);
  const zoomed = await page.locator('.images-image-frame').boundingBox(); assert(Math.abs(zoomed.width / beforeZoom.width - 1.25) < .01, 'edge frame follows zoom');
  await page.keyboard.down('Space'); await page.mouse.move(zoomed.x + zoomed.width / 2, zoomed.y + zoomed.height / 2); await page.mouse.down(); await page.mouse.move(zoomed.x + zoomed.width / 2 + 35, zoomed.y + zoomed.height / 2 + 20); await page.mouse.up(); await page.keyboard.up('Space'); await frames(page);
  const panned = await page.locator('.images-image-frame').boundingBox(); assert(Math.abs(panned.x - zoomed.x - 35) < 1 && Math.abs(panned.y - zoomed.y - 20) < 1, 'edge frame follows pan');
  assert.deepEqual(await digest(page), original, 'view transforms and image shadow do not affect export');
  await page.locator('.images-image-frame').evaluate(node => node.style.boxShadow = 'none'); assert.deepEqual(await digest(page), original, 'export ignores decorative frame');
  await page.locator('.images-image-frame').evaluate(node => node.style.removeProperty('box-shadow'));
  await page.locator('[data-images-action="fit"]').click(); await drag(page, 'crop', 110, 80, 650, 400);
  const cropBefore = await page.locator('.images-selection').boundingBox(); p = await point(page, 250, 190);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + 3, p.y); await page.mouse.up(); await frames(page);
  const cropAfter = await page.locator('.images-selection').boundingBox(); assert(Math.abs(cropAfter.width - cropBefore.width) < 1, 'pending crop takes priority over annotations');
  await page.locator('[data-images-action="apply"]').click(); const cropped = await digest(page); assert(Math.abs(cropped.width - 540) <= 1 && Math.abs(cropped.height - 320) <= 1);
  const croppedFrame = await page.locator('.images-image-frame').boundingBox(); assert(Math.abs(croppedFrame.width / croppedFrame.height - cropped.width / cropped.height) < .01, 'edge frame follows crop');
  await page.keyboard.press('Control+z'); assert.deepEqual(await digest(page), original);
  await page.evaluate(() => { document.body.dataset.startTheme = 'dark'; RelatumI18n.setLanguage('en'); });
  await page.locator('[data-images-tool="rect"]').click(); await setting(page, 'width').click();
  assert.deepEqual(await page.locator('.images-choice-popovers [role="option"]').allTextContents(), ['Thin', 'Medium', 'Thick']);
  const dark = await page.locator('.images-choice-popovers .review-choice-popup').evaluate(node => getComputedStyle(node).backgroundColor); assert.notEqual(dark, 'rgb(255, 255, 255)');
  await page.screenshot({ path: path.join(artifacts, 'editor-dropdown-dark.png') });
  await page.keyboard.press('Escape');
  await page.locator('[data-images-tool="rect"]').focus(); assert.equal(await page.locator('[data-images-tool="rect"]').evaluate(node => getComputedStyle(node).outlineStyle), 'none');
  await setting(page, 'width').click(); await page.evaluate(() => RelatumDailyWorkspace.navigate('ledger')); assert.equal(await page.locator('.images-choice-popovers [role="listbox"]').count(), 0);
  await page.evaluate(() => RelatumDailyWorkspace.navigate('images')); await page.waitForFunction(() => !document.querySelector('[data-images-action="copy"]').disabled);
  await frames(page); assert(await page.locator('.images-image-frame').isVisible(), 'edge frame restored after page switch');
  await page.evaluate(() => { document.body.dataset.startTheme = 'light'; RelatumI18n.setLanguage('zh-CN'); });
  console.log('Image editor: shared dropdowns, tap selection, deletion isolation and display-only edge frame passed');
}
(async () => {
  const f = await fixture(), { page } = f;
  try {
    if (turnsOnly) {
      await pageTurnChecks(page);
      assert.deepEqual(f.errors, []);
      return;
    }
    await interactionChecks(page);
    const original = await imageFile(page); await load(page, original);
    await drag(page, null, 100, 100, 300, 220);
    let result = await copy(page);
    assert.equal(result.width, 800); assert.equal(result.height, 500); assert.equal(pixel(result, 10, 10)[3], 0, 'PNG preserves alpha');
    assert(red(pixel(result, 200, 100)), 'rectangle exports at source coordinates');
    const firstHandle = await point(page, 300, 220), firstResize = await point(page, 340, 250);
    await page.mouse.move(firstHandle.x, firstHandle.y); await page.mouse.down(); await page.mouse.move(firstResize.x, firstResize.y, { steps: 5 }); await page.mouse.up();
    result = await copy(page); assert(red(pixel(result, 340, 180)), 'visible handles work without changing away from the drawing tool');
    await page.keyboard.press('Control+z');
    await drag(page, 'select', 180, 160, 260, 210);
    result = await copy(page); assert(red(pixel(result, 280, 150)), 'existing shape moves');
    // Resize via a selected corner, then undo it before checking the move history.
    const corner = await point(page, 380, 270), resized = await point(page, 430, 300);
    await page.mouse.move(corner.x, corner.y); await page.mouse.down(); await page.mouse.move(resized.x, resized.y, { steps: 5 }); await page.mouse.up();
    result = await copy(page); assert(red(pixel(result, 430, 220)), 'selection handles resize geometry');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z'); result = await copy(page); assert(red(pixel(result, 200, 100)), 'undo move');
    await page.keyboard.press('Control+Shift+z'); result = await copy(page); assert(red(pixel(result, 280, 150)), 'redo move');
    await page.locator('[data-images-tool="text"]').click(); const textPoint = await point(page, 420, 250); await page.mouse.click(textPoint.x, textPoint.y);
    await page.locator('.images-text-editor').fill('中文标记\nSecond line'); await page.keyboard.press('Control+Enter');
    result = await copy(page); assert(result.bytes.some((_, i, bytes) => i > (250 * 800 + 420) * 4 && i < (320 * 800 + 700) * 4 && i % 4 === 0 && bytes[i] > 180 && bytes[i + 1] < 140), 'multiline text exports');
    await page.locator('[data-images-tool="select"]').click(); await page.mouse.dblclick(textPoint.x + 15, textPoint.y + 15); await page.waitForSelector('.images-text-editor:visible');
    await page.locator('.images-text-editor').fill('修改后的文字'); await page.keyboard.press('Control+Enter');
    // Candidate input keeps Enter inside the textarea until composition ends.
    await page.mouse.dblclick(textPoint.x + 15, textPoint.y + 15);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: '候选中文', selectionStart: 4, selectionEnd: 4 });
    await page.keyboard.press('Enter'); assert(await page.locator('.images-text-editor').isVisible(), 'IME Enter does not finish the text box');
    await cdp.send('Input.insertText', { text: '候选中文' }); await page.keyboard.press('Control+Enter'); await cdp.detach();
    await drag(page, 'mosaic', 400, 40, 680, 140);
    result = await copy(page); assert.deepEqual(pixel(result, 420, 90), pixel(result, 423, 90), 'pixelation uses source pixels');
    const retained = result.bytes;
    await page.evaluate(() => RelatumDailyWorkspace.navigate('ledger')); await page.waitForSelector('.daily-page-ledger:visible');
    await page.evaluate(() => RelatumDailyWorkspace.navigate('images')); result = await copy(page); assert.deepEqual(result.bytes, retained, 'subpage switch preserves edits');
    await page.evaluate(() => RelatumStartWorkspace.set('canvas', { animate: false })); await page.waitForTimeout(350);
    assert.equal(await page.locator('.daily-page-images').count(), 0, 'view is actually released');
    await page.evaluate(() => RelatumStartWorkspace.set('daily', { animate: false })); await page.waitForSelector('.images-canvas');
    await page.waitForFunction(() => !document.querySelector('[data-images-action="copy"]').disabled);
    result = await copy(page); assert.deepEqual(result.bytes, retained, 'workspace teardown preserves only the session');
    await page.evaluate(() => { RelatumGlobalSystem.update({ dailyRetention: 'session' }); window.__retainedImages = document.querySelector('.daily-page-images'); });
    await page.evaluate(() => RelatumStartWorkspace.set('canvas', { animate: false }));
    assert.equal(await page.locator('.images-canvas').evaluate(node => node.width), 0, 'retention still releases decoded drawing resources');
    await page.evaluate(() => RelatumStartWorkspace.set('daily', { animate: false }));
    await page.waitForFunction(() => !document.querySelector('[data-images-action="copy"]').disabled);
    assert(await page.evaluate(() => __retainedImages === document.querySelector('.daily-page-images')), 'retention reuses the image view');
    result = await copy(page); assert.deepEqual(result.bytes, retained, 'retention preserves image edits');
    await page.evaluate(() => { RelatumGlobalSystem.update({ dailyRetention: 'immediate' }); delete window.__retainedImages; });
    await drag(page, 'crop', 110, 80, 650, 400); await page.locator('[data-images-action="apply"]').click();
    result = await copy(page); assert(Math.abs(result.width - 540) <= 1 && Math.abs(result.height - 320) <= 1, 'crop outputs native pixel dimensions');
    await page.keyboard.press('Control+z'); result = await copy(page); assert.deepEqual(result.bytes, retained, 'crop undo restores full image');
    for (const tool of ['ellipse', 'arrow', 'line', 'pen']) await drag(page, tool, 40, 300, 200, 400);
    await page.screenshot({ path: path.join(artifacts, 'workbench-light.png') });
    const blue = await imageFile(page, { width: 200, height: 120, color: '#0088cc' }); await load(page, blue);
    result = await copy(page); assert.equal(result.width, 200);
    await page.locator('.images-delete').click(); assert(await page.locator('.images-empty').isVisible());
    await page.keyboard.press('Control+z'); await page.waitForFunction(() => !document.querySelector('[data-images-action="copy"]').disabled);
    result = await copy(page); assert.equal(result.width, 200, 'delete is undoable');
    await page.keyboard.press('Control+z'); await page.waitForFunction(() => !document.querySelector('[data-images-action="copy"]').disabled);
    result = await copy(page); assert.equal(result.width, 800, 'replacement undo restores previous image and annotations');
    await page.locator('.images-file-input').setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('invalid') }); await page.waitForTimeout(100);
    result = await copy(page); assert.equal(result.width, 800, 'invalid import keeps old image');
    await page.evaluate(() => { window.__decode = createImageBitmap; window.createImageBitmap = (...args) => new Promise(resolve => { window.__releaseDecode = () => __decode(...args).then(resolve); }); });
    await page.locator('.images-file-input').setInputFiles(blue); await page.waitForFunction(() => !!window.__releaseDecode);
    await page.locator('.images-delete').click(); await page.evaluate(() => { __releaseDecode(); window.createImageBitmap = __decode; }); await page.waitForTimeout(150);
    assert(await page.locator('.images-empty').isVisible(), 'late import cannot resurrect deleted image');
    assert(await page.locator('.images-loading').isHidden(), 'delete also cancels loading feedback');
    await load(page, original);
    await page.evaluate(() => {
      window.__toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) { return __toBlob.call(this, blob => { window.__releaseEncode = () => callback(blob); }, ...args); };
    });
    await page.locator('[data-images-action="copy"]').click(); await page.waitForFunction(() => !!window.__releaseEncode);
    await page.locator('.images-delete').click();
    await page.evaluate(() => { __releaseEncode(); HTMLCanvasElement.prototype.toBlob = __toBlob; });
    await page.waitForTimeout(80); assert(await page.locator('.images-empty').isVisible(), 'late clipboard encoding cannot restore deleted content');
    await load(page, original);
    await page.locator('.images-viewport').click({ button: 'right' }); assert.equal(await page.locator('.images-context-menu button').count(), 3);
    await page.keyboard.press('Escape'); assert.equal(await page.locator('.images-context-menu').count(), 0);
    // Real clipboard source, keyboard paste, then keyboard copy.
    await page.evaluate(async bytes => { await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(bytes)], { type: 'image/png' }) })]); }, [...blue.buffer]);
    await page.locator('.images-viewport').click(); await page.keyboard.press('Control+v'); await page.waitForFunction(() => document.querySelector('.images-dimensions').textContent === '200 × 120');
    await page.keyboard.press('Control+c'); await page.waitForFunction(() => document.querySelector('[data-images-action="copy"]').getAttribute('aria-busy') === 'false');
    assert.equal((await copy(page)).width, 200, 'real clipboard paste/copy');
    await page.evaluate(() => { window.__write = navigator.clipboard.write; navigator.clipboard.write = () => Promise.reject(new DOMException('Denied', 'NotAllowedError')); });
    await page.locator('[data-images-action="copy"]').click(); await page.waitForFunction(() => document.querySelector('[data-images-action="copy"]').getAttribute('aria-busy') === 'false');
    assert(await page.locator('.images-empty').isHidden()); await page.evaluate(() => navigator.clipboard.write = __write);
    // File drag/drop uses the same importer and does not navigate away.
    await page.locator('.images-viewport').evaluate((node, bytes) => {
      const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array(bytes)], 'drop.png', { type: 'image/png' }));
      node.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }, [...original.buffer]);
    await page.waitForFunction(() => document.querySelector('.images-dimensions').textContent === '800 × 500');
    await page.waitForFunction(() => !document.querySelector('[data-images-action="copy"]').disabled);
    // Reject huge dimensions from just the header, without invoking a decoder.
    await page.evaluate(async () => {
      window.__decodeCalls = 0; const decode = window.createImageBitmap; window.createImageBitmap = (...args) => { __decodeCalls++; return decode(...args); };
      const bytes = new Uint8Array(24); bytes.set([137, 80, 78, 71, 13, 10, 26, 10]); bytes.set([73, 72, 68, 82], 12); const view = new DataView(bytes.buffer); view.setUint32(16, 20000); view.setUint32(20, 1);
      const transfer = new DataTransfer(); transfer.items.add(new File([bytes], 'huge.png', { type: 'image/png' }));
      document.querySelector('.images-viewport').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      await new Promise(resolve => setTimeout(resolve, 100)); window.createImageBitmap = decode;
    });
    assert.equal(await page.evaluate(() => __decodeCalls), 0, 'oversized header rejected before decoding');
    assert.equal((await copy(page)).width, 800);
    // Transparent GIF and a tiny BMP exercise both non-PNG header/decode paths.
    await load(page, { name: 'tiny.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') });
    assert.equal((await copy(page)).width, 1);
    const bmp = Buffer.alloc(70); bmp.write('BM'); bmp.writeUInt32LE(70, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(2, 18); bmp.writeInt32LE(2, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp.fill(128, 54);
    await load(page, { name: 'tiny.bmp', mimeType: 'image/bmp', buffer: bmp }); assert.equal((await copy(page)).height, 2);
    for (const type of ['image/jpeg', 'image/webp']) {
      const bytes = await page.evaluate(async type => { const c = document.createElement('canvas'); c.width = 20; c.height = 10; const blob = await new Promise(resolve => c.toBlob(resolve, type)); return [...new Uint8Array(await blob.arrayBuffer())]; }, type);
      await load(page, { name: 'tiny.' + type.split('/')[1], mimeType: type, buffer: Buffer.from(bytes) }); assert.equal((await copy(page)).width, 20);
    }
    await load(page, blue);
    await page.evaluate(() => { document.body.dataset.startTheme = 'dark'; RelatumI18n.setLanguage?.('en'); });
    assert.equal(await page.locator('.images-head h1').textContent(), 'Image editor');
    assert.equal(await page.locator('[data-daily-page="images"]').textContent(), 'Image editor');
    assert.equal(await page.locator('.images-viewport').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
    if (!native) await page.setViewportSize({ width: 720, height: 780 });
    await page.screenshot({ path: path.join(artifacts, 'workbench-dark-narrow.png') });
    await page.evaluate(() => { document.documentElement.dataset.desktopMinimized = '1'; window.dispatchEvent(new Event('canvasdesktop:visibility')); });
    assert.equal(await page.locator('.images-canvas').evaluate(node => node.width), 0, 'minimize releases backing canvas');
    await page.evaluate(() => { document.documentElement.dataset.desktopMinimized = '0'; window.dispatchEvent(new Event('canvasdesktop:visibility')); });
    await page.waitForFunction(() => !document.querySelector('[data-images-action="copy"]').disabled); assert.equal((await copy(page)).width, 200);
    if (!native) {
      await page.reload(); await page.waitForFunction(() => window.RelatumDailyWorkspace?.current === 'images');
      assert(await page.locator('.images-empty').isVisible(), 'refresh clears image session');
    }
    assert.deepEqual(f.errors, []); console.log('Image workbench browser passed:', artifacts);
  } finally { await f.close(); }
  if (!native) {
    const independent = await fixture({ only: true, dpr: 2 });
    try {
      assert.deepEqual(await independent.page.locator('[data-daily-page]:visible').evaluateAll(nodes => nodes.map(node => node.dataset.dailyPage)), ['images']);
      assert(!independent.requests.some(url => /\/(?:note-workspace|note-live-editor|canvas|mathjax-runtime|graph-engine)\.js$/.test(url)), 'standalone images does not load editors');
      await load(independent.page, await imageFile(independent.page)); await drag(independent.page, 'arrow', 30, 40, 250, 200);
      const result = await copy(independent.page); assert.equal(result.width, 800, 'DPR 2 does not multiply output pixels');
      const arrowOnly = await digest(independent.page);
      await drag(independent.page, 'rect', 340, 200, 460, 300);
      for (const direction of ['out', 'actual', 'in']) {
        for (let i = 0; i < (direction === 'actual' ? 1 : 6); i++) await independent.page.locator('[data-images-action="' + direction + '"]').click();
        await independent.page.locator('[data-images-tool="pen"]').click(); await frames(independent.page);
        const center = await independent.page.locator('.images-image-frame').evaluate(node => { const r = node.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        await independent.page.mouse.move(center.x, center.y); await independent.page.mouse.down(); await independent.page.mouse.move(center.x + 4, center.y); await independent.page.mouse.up(); await frames(independent.page);
        const selection = await independent.page.locator('.images-selection').boundingBox(), image = await independent.page.locator('.images-image-frame').boundingBox();
        assert(selection && Math.abs(selection.width - image.width * 120 / 800) < 2, '4 CSS px selects at DPR 2 and zoom ' + direction);
        await independent.page.keyboard.press('Backspace'); assert.deepEqual(await digest(independent.page), arrowOnly, 'DPR/zoom do not affect selection/deletion result'); await independent.page.keyboard.press('Control+z');
      }
      await independent.page.locator('[data-images-action="fit"]').click(); await frames(independent.page);
      const raf = await independent.page.evaluate(async () => {
        let calls = 0; const original = window.requestAnimationFrame; window.requestAnimationFrame = (...args) => { calls++; return original(...args); };
        await new Promise(resolve => setTimeout(resolve, 500)); window.requestAnimationFrame = original; return calls;
      });
      assert.equal(raf, 0, 'idle page has no animation loop'); assert.deepEqual(independent.errors, []);
      const cdp = await independent.page.context().newCDPSession(independent.page); await cdp.send('Performance.enable'); await cdp.send('HeapProfiler.collectGarbage');
      const count = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(item => [item.name, item.value])).JSEventListeners;
      const before = await count();
      for (let i = 0; i < 6; i++) {
        await independent.page.evaluate(() => RelatumStartWorkspace.applyLayout({ order: ['daily'], hidden: ['daily'] }));
        await independent.page.waitForFunction(() => !document.querySelector('.daily-page-images'));
        await independent.page.evaluate(() => RelatumStartWorkspace.applyLayout({ order: ['daily'], hidden: [] }));
        await independent.page.waitForFunction(() => document.querySelector('[data-images-action="copy"]')?.disabled === false);
      }
      await cdp.send('HeapProfiler.collectGarbage'); assert(await count() <= before + 8, 'workbench listeners do not accumulate after repeated teardown');
      assert.equal((await copy(independent.page)).width, 800, 'repeated teardown still restores image');
      await cdp.detach();
      const large = independent.page;
      await load(large, await imageFile(large, { width: 4096, height: 2560, color: '#eee' }));
      await trackImageLayers(large);
      await large.locator('[data-images-tool="pen"]').click();
      const from = await point(large, 800, 900, 4096, 2560);
      const to = await point(large, 2200, 1300, 4096, 2560);
      await large.mouse.move(from.x, from.y); await large.mouse.down();
      await large.mouse.move(to.x, to.y, { steps: 12 }); await large.mouse.up(); await frames(large);
      const draws = await large.evaluate(() => { const result = readImageLayers(); stopImageLayers(); return result; });
      assert(draws.marks > 0 && draws.base === 0 && draws.sameOutline, JSON.stringify(draws));
      const exported = await digest(large);
      assert.deepEqual([exported.width, exported.height], [4096, 2560]);
      console.log('DPR 2 large-image drag backing draws', draws);
    } finally { await independent.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
