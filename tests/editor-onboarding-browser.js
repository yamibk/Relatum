'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require(process.env.RELATUM_PLAYWRIGHT || 'playwright');

const scenes = [
  ['create', 'created-card', 750], ['connect', 'connection', 650],
  ['navigate', 'world', 600], ['canvas-mode', 'dragged', 1140],
  ['mindmap-mode', 'branch-1', 1240], ['decor-mode', 'section', 1300],
  ['panel-control', 'panel', 1060], ['color-block', 'color-block', 670],
  ['reader', 'reader', 790], ['group', 'group', 730], ['begin', 'second', 1410],
];

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function probeAnimations(page) {
  await page.evaluate(() => {
    const runtime = window.RelatumEditorOnboardingScenes;
    const mount = runtime.mount;
    const point = node => {
      const matrix = node.transform.baseVal.consolidate()?.matrix;
      return [matrix?.e || 0, matrix?.f || 0];
    };
    const box = node => {
      const surface = node.tagName === 'rect' ? node : node.querySelector('rect');
      const [x, y] = point(node);
      const bounds = surface.getBBox();
      return { x: x + bounds.x, y: y + bounds.y, w: bounds.width, h: bounds.height };
    };
    const near = (a, b) => Math.abs(a - b) < 0.035;
    const onBorder = ([x, y], b) => ((near(x, b.x) || near(x, b.x + b.w)) && y >= b.y - .035 && y <= b.y + b.h + .035)
      || ((near(y, b.y) || near(y, b.y + b.h)) && x >= b.x - .035 && x <= b.x + b.w + .035);
    const edgeEnds = edge => {
      const numbers = edge.getAttribute('d').match(/-?[\d.]+(?:e[+-]?\d+)?/gi).map(Number);
      return [numbers.slice(0, 2), numbers.slice(-2)];
    };
    const visible = node => node.getAttribute('opacity') !== '0';
    runtime.mount = (host, name, english) => {
      const demo = mount(host, name, english);
      const report = { name, duration: demo.duration, samples: 0, time: 0, frames: 0, bad: [] };
      window.onboardingProbe = report;
      const part = name => host.querySelector('[data-scene-part="' + name + '"]');
      const check = (condition, message) => { if (!condition) report.bad.push(message); };
      return { duration: demo.duration, paint(time) {
        demo.paint(time);
        report.time = time;
        report.frames++;
        const cursor = part('pointer');
        if (name === 'connect') {
          const edge = part('connection');
          if (visible(edge)) {
            const [from, to] = edgeEnds(edge);
            if (edge.dataset.preview === 'true') {
              const tip = point(cursor);
              check(near(to[0], tip[0]) && near(to[1], tip[1]), 'live edge tracks the cursor tip');
              report.samples++;
              if (part('target').querySelector('rect').dataset.selected === 'true') report.targetHit = true;
            } else {
              check(onBorder(from, box(part('source'))) && onBorder(to, box(part('target'))), 'released edge is attached');
            }
          }
        } else if (name === 'mindmap-mode') {
          const root = box(part('mindmap-node-0'));
          check(near(root.x + root.w / 2, 268) && near(root.y + root.h / 2, 168), 'root stays put');
          for (let index = 1; index <= 5; index++) {
            const [from, to] = edgeEnds(part('branch-' + index));
            check(onBorder(from, root) && onBorder(to, box(part('mindmap-node-' + index))), 'branch ' + index + ' stays attached');
          }
          if (time > 1090 && time < 1550) report.samples++;
        } else if (name === 'color-block' || name === 'group' || name === 'decor-mode') {
          const frame = part('frame');
          if (visible(frame) && (name !== 'group' || time < 840)) {
            const bounds = box(frame);
            const tip = point(cursor);
            check(near(bounds.x + bounds.w, tip[0]) && near(bounds.y + bounds.h, tip[1]), 'frame corner tracks cursor');
            report.samples++;
          }
          if (name === 'color-block' && time >= 1100) {
            check(JSON.stringify(box(frame)) === JSON.stringify(box(part('color-block'))), 'fill and draft use the same geometry');
          }
          if (name === 'group' && time >= 1390) {
            const [x, y] = point(part('group'));
            const member = box(part('member-0'));
            check(near(member.x, 92 + x) && near(member.y, 110 + y), 'group and member move together');
          }
        }
      } };
    };
  });
}

async function verifyGuide(page, url, fixture, native) {
  const errors = [];
  let writes = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/save') writes++; });
  await page.addInitScript(() => {
    if (sessionStorage.getItem('onboarding-test-seeded')) return;
    sessionStorage.setItem('onboarding-test-seeded', '1');
    localStorage.setItem('canvas:toolbarLanguage', 'zh-CN');
    localStorage.setItem('canvas:editorOnboarding:v2', 'completed');
  });
  await page.goto(url + '&fresh=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.RelatumEditorOnboarding));
  await probeAnimations(page);

  const help = page.locator('[data-role="help-btn"]');
  const shortcuts = page.locator('[data-role="shortcuts"]');
  const entry = shortcuts.locator('[data-role="onboarding-reset"]');
  const dialog = page.locator('.editor-onboarding:not(.editor-language-welcome) [role="dialog"]');
  const close = dialog.locator('.editor-onboarding-close');
  const stage = dialog.locator('.editor-onboarding-stage');
  const host = dialog.locator('[data-ob="scene"]');
  const next = dialog.locator('[data-ob="next"]');
  const replay = dialog.locator('[data-ob="replay"]');
  const go = index => dialog.locator('[data-ob-page="' + index + '"]').click();
  const afterFrames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await help.click();
  await entry.waitFor();
  assert.equal(await dialog.isVisible(), false, 'users with a saved state can choose when to replay');
  assert.equal(await entry.locator('small').textContent(), '11 个操作演示');
  assert.equal(await entry.locator('.shortcuts-replay-icon').count(), 1);
  const shotDir = process.env.RELATUM_ONBOARDING_SCREENSHOTS;
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    await shortcuts.locator('.shortcuts-card').screenshot({ path: path.join(shotDir, 'entry.png') });
  }
  await entry.click();
  await dialog.waitFor();
  assert.equal(await host.getAttribute('data-scene'), 'create');
  assert.equal(await close.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await next.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Tab');
  assert.equal(await close.evaluate(el => el === document.activeElement), true);

  for (let index = 0; index < scenes.length; index++) {
    const [name, terminalPart] = scenes[index];
    if (index > 0) await next.click();
    assert.equal(await host.getAttribute('data-scene'), name);
    assert.equal(await dialog.locator('[aria-current="step"]').textContent(), String(index + 1));
    await page.waitForFunction(name => window.onboardingProbe.name === name
      && window.onboardingProbe.time === window.onboardingProbe.duration, name);
    const report = await page.evaluate(() => window.onboardingProbe);
    assert(report.duration >= 1600 && report.duration <= 2700, name);
    assert(report.frames > 1, name + ' played');
    assert.deepEqual(report.bad, [], name);
    if (['connect', 'mindmap-mode', 'decor-mode', 'color-block', 'group'].includes(name)) assert(report.samples > 3, name);
    if (name === 'connect') assert(report.targetHit, 'the Alt drag shows target feedback');
    assert.equal(await host.locator('[data-scene-part="' + terminalPart + '"]').count(), 1);
    await afterFrames();
    assert.equal(await page.evaluate(() => window.onboardingProbe.frames), report.frames, name + ' stopped');
  }

  // Fast keyboard navigation replaces the scene immediately. Replaying twice restarts the current scene.
  await go(1);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await host.getAttribute('data-scene'), 'navigate');
  await page.waitForFunction(() => window.onboardingProbe.time > 700);
  await replay.click({ clickCount: 2 });
  assert(await page.evaluate(() => window.onboardingProbe.time) < 300);

  await page.evaluate(() => {
    document.documentElement.dataset.desktopMinimized = '1';
    window.dispatchEvent(new Event('canvasdesktop:visibility'));
  });
  const settled = await page.evaluate(() => window.onboardingProbe);
  assert.equal(settled.time, settled.duration);
  await afterFrames();
  assert.equal(await page.evaluate(() => window.onboardingProbe.frames), settled.frames);
  await page.evaluate(() => {
    delete document.documentElement.dataset.desktopMinimized;
    window.dispatchEvent(new Event('canvasdesktop:visibility'));
  });
  await afterFrames();
  assert.equal(await page.evaluate(() => window.onboardingProbe.frames), settled.frames, 'return keeps the completed frame');
  await replay.click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => window.onboardingProbe.time === window.onboardingProbe.duration);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await replay.click();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  assert.equal(await page.evaluate(() => window.onboardingProbe.time), settled.duration);
  await replay.click();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  const closed = await page.evaluate(() => window.onboardingProbe.frames);
  await afterFrames();
  assert.equal(await page.evaluate(() => window.onboardingProbe.frames), closed, 'closing cancels a running demo');
  assert.equal(await help.evaluate(el => el === document.activeElement), true);
  assert.equal(await entry.locator('.shortcuts-replay-icon').count(), 1, 'opening the guide preserves the entry markup');

  await page.evaluate(() => window.RelatumI18n.setLanguage('en'));
  await page.evaluate(() => { document.body.dataset.backgroundTone = 'dark'; });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 530, height: 560 });
  await help.click();
  await entry.waitFor();
  assert.equal(await entry.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(45, 45, 45)');
  await entry.click();
  await dialog.waitFor();
  assert.equal(await dialog.locator('h2').textContent(), 'Meet your canvas');
  assert.equal(await entry.locator('small').textContent(), '11 demos');
  await go(4);
  assert.equal(await page.evaluate(() => window.onboardingProbe.frames), 1, 'reduced motion paints only the finished state');
  assert.equal(await page.evaluate(() => window.onboardingProbe.time), 1910);
  const layout = await dialog.evaluate(el => {
    const button = el.querySelector('[data-ob="next"]');
    const body = el.querySelector('.editor-onboarding-body');
    const panel = getComputedStyle(el).backgroundColor;
    const primary = getComputedStyle(button).backgroundColor;
    return {
      panel, primary, columns: getComputedStyle(body).gridTemplateColumns.split(' ').length,
      fits: el.getBoundingClientRect().bottom <= window.innerHeight && el.scrollWidth <= el.clientWidth + 1,
      stageTopVisible: el.querySelector('.editor-onboarding-stage').getBoundingClientRect().top >= body.getBoundingClientRect().top,
    };
  });
  assert.deepEqual(layout, { panel: 'rgb(32, 32, 32)', primary: 'rgb(246, 246, 246)', columns: 1, fits: true, stageTopVisible: true });
  if (shotDir) await dialog.screenshot({ path: path.join(shotDir, 'narrow-dark.png') });

  await page.setViewportSize({ width: 1360, height: 850 });
  await page.evaluate(() => {
    window.RelatumI18n.setLanguage('zh-CN');
    document.body.dataset.backgroundTone = 'light';
  });
  if (shotDir) {
    await dialog.screenshot({ path: path.join(shotDir, 'guide.png') });
    for (let index = 0; index < scenes.length; index++) {
      const [name, , middle] = scenes[index];
      await go(index);
      await page.evaluate(name => {
        window.onboardingCapture = window.RelatumEditorOnboardingScenes.mount(document.querySelector('[data-ob="scene"]'), name, false);
      }, name);
      for (const [phase, time] of [['start', 0], ['middle', middle], ['end', 3000]]) {
        await page.evaluate(t => window.onboardingCapture.paint(Math.min(t, window.onboardingCapture.duration)), time);
        await stage.screenshot({ path: path.join(shotDir, String(index + 1).padStart(2, '0') + '-' + phase + '.png') });
      }
    }
  }

  assert.equal(writes, 0, 'guide demos cause no file saves');
  assert.equal(fs.readFileSync(fixture.file, 'utf8'), fixture.source);
  await go(10);
  assert.match(await next.textContent(), /开始练习/);
  await next.click();
  const practice = page.locator('.editor-practice');
  await practice.waitFor();
  assert.equal(await practice.getAttribute('data-step'), '0');
  assert.equal(await page.evaluate(() => localStorage.getItem('canvas:editorOnboarding:v2')), 'in-progress');
  const centerOf = async locator => {
    const bounds = await locator.boundingBox();
    assert(bounds, 'practice target is visible');
    return [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2];
  };
  const target = practice.locator('.editor-practice-target');
  await page.mouse.dblclick(...await centerOf(target));
  await page.locator('.editor-practice[data-step="1"]').waitFor();
  await page.keyboard.insertText('练习想法');
  await page.mouse.click(210, 240);
  await page.locator('.editor-practice[data-step="2"]').waitFor();
  await page.mouse.dblclick(...await centerOf(target));
  await page.mouse.click(210, 240);
  await page.locator('.editor-practice[data-step="3"]').waitFor();
  const nodes = page.locator('[data-role="canvas-surface"] .node');
  assert.equal(await nodes.count(), 2);
  await page.mouse.move(...await centerOf(nodes.nth(0)));
  await page.keyboard.down('Alt');
  await page.mouse.down();
  const [targetX, targetY] = await centerOf(nodes.nth(1));
  await page.mouse.move(targetX, targetY, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await page.locator('.editor-practice.complete').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('canvas:editorOnboarding:v2')), 'completed');
  assert.equal(await page.evaluate(() => window.CanvasModule.describeCanvas().edges.length), 1);
  await practice.locator('[data-practice="done"]').click();
  await practice.waitFor({ state: 'detached' });

  await page.evaluate(() => {
    for (const key of ['canvas:editorOnboarding:v2', 'canvas:initialLanguageChosen:v1', 'canvas:toolbarLanguage']) {
      localStorage.removeItem(key);
    }
  });
  await page.goto(url + '&fresh=1', { waitUntil: 'domcontentloaded' });
  const picker = page.locator('.editor-language-welcome');
  await picker.locator('[data-language-choice="zh-CN"]').click();
  await dialog.waitFor();
  assert.equal(await host.getAttribute('data-scene'), 'create');
  assert.equal(await page.evaluate(() => localStorage.getItem('canvas:initialLanguageChosen:v1')), 'zh-CN');
  await close.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, [], native ? 'WebView2' : 'Edge');
}

async function main() {
  const native = process.argv.includes('--webview2');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-onboarding-'));
  const file = path.join(root, 'canvases', 'guide-test.canvas');
  const source = JSON.stringify({ version: 2, nodes: [], edges: [] });
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, source);
  const port = await freePort();
  const endpoint = 'http://127.0.0.1:' + port;
  const args = native ? ['-B', 'desktop.py', file] : ['-B', 'app.py', '--no-browser', '--port', String(port)];
  const python = process.env[native ? 'RELATUM_WEBVIEW_PYTHON' : 'RELATUM_PYTHON'] || (process.platform === 'win32' ? 'py' : 'python');
  const child = spawn(python, args, {
    cwd: path.resolve(__dirname, '..'), windowsHide: true,
    env: { ...process.env, RELATUM_DATA_ROOT: root, ...(native && {
      LOCALAPPDATA: path.join(root, 'local-app-data'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port,
    }) },
  });
  let logs = '';
  let browser;
  let page;
  const exited = new Promise(resolve => { child.once('close', resolve); child.once('error', error => { logs += error.message; resolve(); }); });
  child.stdout.on('data', data => { logs = (logs + data).slice(-5000); });
  child.stderr.on('data', data => { logs = (logs + data).slice(-5000); });
  try {
    const ready = endpoint + (native ? '/json/version' : '/api/runtime');
    for (let attempt = 0; ; attempt++) {
      if (await fetch(ready).then(response => response.ok, () => false)) break;
      assert(attempt < 200 && child.exitCode === null, 'isolated editor starts');
      await delay(100);
    }
    if (native) {
      browser = await chromium.connectOverCDP(endpoint);
      const context = browser.contexts()[0];
      page = context.pages()[0] || await context.waitForEvent('page');
      await page.waitForURL('**/editor.html?**');
    } else {
      browser = await chromium.launch({ channel: process.env.RELATUM_EDGE_PATH ? undefined : 'msedge', executablePath: process.env.RELATUM_EDGE_PATH });
      page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
    }
    page.setDefaultTimeout(10000);
    const url = native ? page.url() : endpoint + '/editor.html?file=' + encodeURIComponent(file);
    await verifyGuide(page, url, { file, source }, native);
    console.log('editor onboarding (' + (native ? 'WebView2' : 'Edge') + '): ok');
  } catch (error) {
    if (logs) console.error(logs);
    throw error;
  } finally {
    if (native && page) {
      await page.evaluate(() => setTimeout(() => window.pywebview?.api?.close_window(), 100)).catch(() => {});
      await Promise.race([exited, delay(3500, undefined, { ref: false })]);
    }
    if (browser) await browser.close();
    if (child.exitCode === null) child.kill();
    await exited;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
