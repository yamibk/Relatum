'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require(process.env.RELATUM_PLAYWRIGHT || 'playwright');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function verifySettings(page, editorUrl, native) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    if (sessionStorage.getItem('editor-settings-test-seeded')) return;
    sessionStorage.setItem('editor-settings-test-seeded', '1');
    const preferences = {
      'canvas:toolbarLanguage': 'zh-CN',
      'canvas:editorOnboarding:v2': 'completed',
      'canvas:normalSubmode': 'clean',
      'canvas:panSpeed': '14',
      'canvas:zoomSpeed': '2.1',
      'canvas:readerFontScale:v1': '125',
      'canvas:coordinatesVisible:v1': '1',
      'canvas:axisOpacity:v1': '0.35',
      'canvas:coordinateLabelsVisible:v1': '1',
      'canvas:spaceLocateEnabled': '1',
      'canvas:autosaveEnabled': '0',
      'canvas:inspectorEnabled': '0',
      'canvas:taskbookArchiveSnapshotEnabled': '0',
    };
    Object.entries(preferences).forEach(([key, value]) => localStorage.setItem(key, value));
  });
  const trigger = page.locator('[data-role="settings-btn"]');
  const dialog = page.locator('#editor-settings-dialog');
  const category = id => dialog.locator('nav button[data-settings-category="' + id + '"]');
  const control = role => dialog.locator('[data-role="' + role + '"]');
  const action = name => dialog.locator('[data-settings-action="' + name + '"]');
  const search = dialog.getByRole('searchbox');
  const title = dialog.locator('[data-settings-title]');
  const wheelArea = dialog.locator('.relatum-settings-scroll');
  const open = async () => { await trigger.click(); await dialog.waitFor(); };
  const camera = () => page.locator('[data-role="canvas-surface"]').evaluate(el => el.style.transform);
  const preference = key => page.evaluate(key => localStorage.getItem(key), key);
  const waitForTitle = name => dialog.getByRole('heading', { name, exact: true }).waitFor();
  const waitForEditor = () => page.waitForFunction(() => typeof window.CanvasModule?.describeCanvas === 'function');
  const afterFrames = () => page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  await page.goto(editorUrl, { waitUntil: 'domcontentloaded' });
  await waitForEditor();
  assert.equal(await dialog.count(), 0, 'the editor creates the shared shell on demand');
  await open();
  assert.equal(await dialog.evaluate(el => el.matches(':modal')), true);
  assert.equal(await trigger.getAttribute('aria-controls'), 'editor-settings-dialog');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  await waitForTitle('常规');
  assert.deepEqual(await dialog.locator('nav button').allTextContents(), ['常规', '画布操作', '节点与提示', '编辑', '视图', '杂项']);
  assert.equal(await control('enable-autosave').isChecked(), false);

  const names = ['拖动文本框时辅助对齐', '左键框选空白时创建盒子', '左键框选一组节点创建分组', '左键框选一组节点生成索引目录'];
  await category('interaction').click();
  for (const name of names) await dialog.getByRole('checkbox', { name, exact: true }).waitFor();
  await dialog.getByRole('slider', { name: '方向键平移速度', exact: true }).waitFor();
  assert.equal(await control('pan-speed').inputValue(), '14');
  assert.equal(await control('zoom-speed').inputValue(), '2.1');
  await category('nodes').click();
  for (const name of ['悬停在节点时显示子节点按钮', '悬停在节点时显示目录']) {
    await dialog.getByRole('checkbox', { name, exact: true }).waitFor();
  }
  await category('miscellaneous').click();
  assert.equal(await dialog.getByRole('checkbox').count(), 5);
  assert.equal(await control('enable-inspector').isChecked(), false);
  assert.equal(await control('taskbook-archive-snapshot').isChecked(), false);

  await search.fill('文本框拖动吸附节点');
  await dialog.getByRole('button', { name: '拖动文本框时辅助对齐 画布操作' }).click();
  await waitForTitle('画布操作');
  assert.equal(await control('enable-text-snap').evaluate(el => el === document.activeElement), true);
  const unchangedCamera = await camera();
  await page.keyboard.press('Space');
  assert.equal(await control('enable-text-snap').isChecked(), true);
  assert.equal(await preference('canvas:textSnapEnabled'), '1');
  await category('interaction').focus();
  await page.keyboard.press('ArrowDown');
  await waitForTitle('节点与提示');
  await afterFrames();
  assert.equal(await camera(), unchangedCamera, 'modal arrow keys and space never move the canvas');

  await page.setViewportSize({ width: 500, height: 680 });
  assert.equal(await dialog.evaluate(el => getComputedStyle(el).gridTemplateAreas), '"sidebar" "main"');
  assert.equal(await wheelArea.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await wheelArea.hover();
  await page.mouse.wheel(0, 350);
  await page.waitForFunction(() => document.querySelector('.relatum-settings-scroll').scrollTop > 0);
  assert.equal(await camera(), unchangedCamera, 'scrolling a category never zooms the canvas');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
  await open();
  await waitForTitle('节点与提示');
  await category('general').click();
  await dialog.locator('.review-choice-trigger').and(dialog.getByRole('combobox', { name: '界面语言' })).click();
  await dialog.getByRole('option', { name: 'English' }).click();
  await waitForTitle('General');
  assert.equal(await dialog.locator('aside h2').textContent(), 'Canvas Settings');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForEditor();
  await open();
  await waitForTitle('General');
  await category('interaction').click();
  await dialog.getByRole('checkbox', { name: 'Help align text boxes while dragging', exact: true }).waitFor();
  assert.equal(await control('enable-text-snap').isChecked(), true, 'updated preferences survive reload');

  await category('view').click();
  assert.equal(await dialog.evaluate(el => getComputedStyle(el).colorScheme), 'dark');
  await control('enable-dark-semantic-ui').uncheck();
  assert.notEqual(await dialog.evaluate(el => getComputedStyle(el).colorScheme), 'dark');
  assert.equal(await control('coordinates-visible').isChecked(), true);
  assert.equal(await control('coordinate-labels-visible').isChecked(), true);
  assert.equal(await control('axis-opacity').inputValue(), '0.35');
  await action('reset-category').click();
  await action('accept-reset').click();
  await dialog.getByText('Defaults restored', { exact: true }).waitFor();
  assert.equal(await control('coordinates-visible').isChecked(), false);
  assert.equal(await control('coordinate-labels-visible').isChecked(), false);
  assert.equal(await control('coordinate-labels-visible').isDisabled(), true);
  assert.equal(await control('axis-opacity').inputValue(), '1');
  assert.equal(await control('axis-opacity').isDisabled(), true);
  assert.equal(await dialog.evaluate(el => getComputedStyle(el).colorScheme), 'dark');
  for (const key of ['canvas:coordinatesVisible:v1', 'canvas:axisOpacity:v1', 'canvas:coordinateLabelsVisible:v1']) {
    assert.equal(await preference(key), null);
  }
  assert.equal(await preference('canvas:autosaveEnabled'), '0', 'resetting View does not touch General');
  await category('edit').click();
  await waitForTitle('Editing');
  assert.equal(await control('reader-font-scale').inputValue(), '125', 'the reader text size survives reload');
  await control('reader-font-scale').press('End');
  assert.equal(await control('reader-font-scale-val').textContent(), '150%');
  assert.equal(await preference('canvas:readerFontScale:v1'), '150');
  assert.equal(await page.locator('html').evaluate(el => el.style.getPropertyValue('--canvas-reader-font-scale')), '1.5');
  await action('reset-category').click();
  await action('accept-reset').click();
  await dialog.getByText('Defaults restored', { exact: true }).waitFor();
  assert.equal(await control('reader-font-scale').inputValue(), '110');
  assert.equal(await preference('canvas:readerFontScale:v1'), null);
  await action('reset-all').click();
  await page.keyboard.press('Escape');
  assert.equal(await action('reset-all').evaluate(el => el === document.activeElement), true);
  assert.equal(await preference('canvas:inspectorEnabled'), '0');
  await action('reset-all').click();
  await action('accept-reset').click();
  await dialog.getByText('Defaults restored', { exact: true }).waitFor();
  for (const key of ['canvas:autosaveEnabled', 'canvas:inspectorEnabled', 'canvas:textSnapEnabled', 'canvas:panSpeed']) {
    assert.equal(await preference(key), null);
  }
  assert.equal(await preference('canvas:toolbarLanguage'), 'en');
  assert.equal(await preference('canvas:editorOnboarding:v2'), 'completed');
  await category('general').click();
  assert.equal(await control('enable-autosave').isChecked(), true);
  await category('miscellaneous').click();
  assert.equal(await control('enable-inspector').isChecked(), true);
  assert.equal(await control('enable-mindmap-inspector').isChecked(), false);
  await category('view').click();
  await action('close').click();
  await dialog.waitFor({ state: 'hidden' });
  const beforePan = await camera();
  await page.keyboard.down('ArrowLeft');
  try {
    await page.waitForFunction(before => document.querySelector('[data-role="canvas-surface"]').style.transform !== before, beforePan);
  } finally {
    await page.keyboard.up('ArrowLeft');
  }
  const pannedCamera = await camera();
  await open();
  await control('locate-recent').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(before => document.querySelector('[data-role="canvas-surface"]').style.transform !== before, pannedCamera);
  await open();
  if (native) {
    await page.waitForFunction(() => typeof window.pywebview?.api?.minimize === 'function');
    await page.evaluate(() => { window.pywebview.api.minimize(); });
    await page.waitForFunction(() => document.documentElement.dataset.desktopMinimized === '1', null, { polling: 100 });
    await dialog.waitFor({ state: 'hidden' });
  } else {
    const rect = await dialog.boundingBox();
    await page.mouse.click(rect.x / 2, rect.y / 2);
    await dialog.waitFor({ state: 'hidden' });
  }
  assert.equal(await title.textContent(), 'View');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(errors, []);
}

async function main() {
  const native = process.argv.includes('--webview2');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-editor-settings-'));
  const file = path.join(root, 'canvases', 'settings.canvas');
  const fixture = JSON.stringify({ version: 2, nodes: [{ id: 'target', kind: 'card', text: '定位目标', x: 200, y: 350 }],
    edges: [], background: { type: 'solid', color: '#242a28', tone: 'dark' } });
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, fixture);
  const port = await freePort(), endpoint = 'http://127.0.0.1:' + port;
  const args = native ? ['-B', 'desktop.py', file] : ['-B', 'app.py', '--no-browser', '--port', String(port)];
  const python = process.env[native ? 'RELATUM_WEBVIEW_PYTHON' : 'RELATUM_PYTHON'] || 'python';
  const child = spawn(python, args, {
    cwd: path.resolve(__dirname, '..'), windowsHide: true,
    env: { ...process.env, RELATUM_DATA_ROOT: root, ...(native && {
      LOCALAPPDATA: path.join(root, 'local-app-data'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port,
    }) },
  });
  let logs = '', browser, page;
  child.stdout.on('data', data => { logs = (logs + data).slice(-5000); });
  child.stderr.on('data', data => { logs = (logs + data).slice(-5000); });
  child.once('error', error => { logs += '\n' + error.message; });
  const exited = new Promise(resolve => { child.once('close', resolve); child.once('error', resolve); });
  try {
    const readyUrl = endpoint + (native ? '/json/version' : '/api/runtime');
    let ready = false;
    for (let i = 0; i < 150 && child.exitCode === null; i++) {
      try { ready = (await fetch(readyUrl)).ok; } catch (_) {}
      if (ready) break;
      await delay(100);
    }
    assert(ready, 'isolated editor starts');
    if (native) {
      browser = await chromium.connectOverCDP(endpoint);
      const context = browser.contexts()[0];
      page = context.pages()[0] || await context.waitForEvent('page');
      await page.waitForURL('**/editor.html?**');
    } else {
      browser = await chromium.launch({ headless: true, executablePath: process.env.RELATUM_EDGE_PATH });
      page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    }
    const editorUrl = native ? page.url() : endpoint + '/editor.html?file=' + encodeURIComponent(file);
    await verifySettings(page, editorUrl, native);
    assert.equal(fs.readFileSync(file, 'utf8'), fixture, 'settings and resets preserve canvas content');
  } catch (error) {
    if (logs) console.error(logs);
    throw error;
  } finally {
    if (native && page) {
      await page.evaluate(() => setTimeout(() => window.pywebview?.api?.close_window(), 100)).catch(() => {});
      await Promise.race([exited, delay(4000, undefined, { ref: false })]);
    }
    if (browser) await browser.close().catch(() => {});
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    const target = fs.realpathSync(root);
    assert.equal(path.dirname(target), fs.realpathSync(os.tmpdir()));
    assert(path.basename(target).startsWith('relatum-editor-settings-'));
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  }
  console.log('Editor settings browser regression passed in ' + (native ? 'WebView2' : 'Chromium') + '.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
