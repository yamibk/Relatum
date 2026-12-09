'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.RELATUM_PLAYWRIGHT || 'playwright');
const { installProbe } = require('./canvas-browser-performance.js');

const repo = path.resolve(__dirname, '..');
const native = process.argv.includes('--webview2');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makePdf(total) {
  const contents = total + 3;
  const kids = Array.from({ length: total }, (_, i) => (i + 3) + ' 0 R').join(' ');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${total} /Kids [${kids}] >>`];
  for (let i = 1; i <= total; i++) {
    const rotation = i % 3 === 0 ? '/Rotate 90' : '';
    const box = i % 7 === 0 ? '0 0 680 820' : '0 0 612 792';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [${box}] ${rotation} /Resources << >> /Contents ${contents} 0 R >>`);
  }
  objects.push('<< /Length 0 >>\nstream\n\nendstream');
  let pdf = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((item, i) => { offsets.push(pdf.length); pdf += (i + 1) + ' 0 obj\n' + item + '\nendobj\n'; });
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
  return Buffer.from(pdf + `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

function writeFixtures(root) {
  const write = (base, name, content) => {
    const target = path.join(root, 'canvases', base, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    return target;
  };
  const canvas = (name, nodes) => write('', name + '.canvas', JSON.stringify({ version: 2, nodes, edges: [] }));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mOIbVoBAALHAYih0R41AAAAAElFTkSuQmCC', 'base64');
  const short = makePdf(120);
  const selection = [];
  for (const [kind, extension, content] of [['pdf', 'pdf', short], ['md', 'md', '# Markdown fixture'], ['image', 'png', png]]) {
    const column = selection.length / 12;
    for (let i = 0; i < 12; i++) {
      const id = kind + '-' + i;
      const assetPath = `attachments/${id}.${extension}`;
      write('asset-selection.assets', assetPath, content);
      const x = i ? 50000 + selection.length * 10000 : column * 310;
      selection.push({ id, kind, name: id, assetPath, x, y: 115, width: 250, height: 202 });
    }
  }
  const first = canvas('asset-selection', selection);
  const longAsset = write('long-pdfs.assets', 'attachments/long.pdf', makePdf(1200));
  canvas('long-pdfs', Array.from({ length: 6 }, (_, i) => ({
    id: 'pdf-' + i, kind: 'pdf', name: 'Long PDF ' + i, assetPath: 'attachments/long.pdf',
    x: (i % 3) * 315, y: Math.floor(i / 3) * 285, width: 255, height: 220,
  })));
  return { first, longAsset };
}

async function open(page, origin, root, name) {
  const query = new URLSearchParams({ perf: '1', file: path.join(root, 'canvases', name + '.canvas') });
  if (native) query.set('desktop', '1');
  await page.goto(origin + '/editor.html?' + query);
  await page.waitForFunction(() => window.__testApi && window.__relatumOpeningPerf?.interactiveMs > 0);
  if (native) await page.waitForFunction(() => typeof window.pywebview?.api?.minimize === 'function');
}

const node = (page, id) => page.locator(`.canvas-surface > .node[data-id="${id}"]`);
const body = (page, id) => node(page, id).locator('.attach-body');

async function setMinimized(page, value) {
  if (native) await page.evaluate((hide) => hide ? pywebview.api.minimize() : pywebview.api.toggle_maximize(), value);
  else await page.evaluate((hide) => {
    document.documentElement.dataset.desktopMinimized = hide ? '1' : '0';
    window.dispatchEvent(new Event('canvasdesktop:visibility'));
  }, value);
  await page.waitForFunction((hide) => document.documentElement.dataset.desktopMinimized === (hide ? '1' : '0'), value);
}

async function checkSelection(page, origin, root) {
  const requests = [];
  const read = (request) => {
    const url = new URL(request.url());
    const asset = url.searchParams.get('asset');
    if (asset) requests.push(asset);
  };
  page.on('request', read);
  try {
    await open(page, origin, root, 'asset-selection');
    await node(page, 'pdf-0').locator('canvas.attach-page-canvas').first().waitFor();
    await node(page, 'md-0').locator('.attach-md-body').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-id="image-0"] img')?.naturalWidth === 1);
    const initialRequestCount = requests.length;
    await page.keyboard.press('Control+a');
    assert.equal(await page.locator('.canvas-surface > .node.selected').count(), 36);
    await sleep(350);
    assert.deepEqual(requests.slice(initialRequestCount), [], 'selecting distant cards does not start asset reads');
    const activation = await page.evaluate(() => {
      const stats = __relatumPerfSnapshot();
      return [stats.attachments.pdfDocuments, stats.attachments.markdown, stats.images.active];
    });
    assert.deepEqual(activation, [1, 1, 1]);

    await page.evaluate(() => CanvasModule.revealNode('pdf-11'));
    await node(page, 'pdf-11').locator('canvas.attach-page-canvas').first().waitFor();
    await page.evaluate(() => { window.releasedBitmap = document.querySelector('[data-id="pdf-11"] .attach-page-canvas'); });
    await setMinimized(page, true);
    assert(await page.evaluate(() => {
      const stats = __relatumPerfSnapshot();
      return stats.attachments.active === 0 && stats.attachments.pdfDocuments === 0 && stats.images.active === 0
        && releasedBitmap.width === 0 && !releasedBitmap.isConnected;
    }), 'minimizing clears decoded assets and cancels work');
    const resumeRequestCount = requests.length;
    await setMinimized(page, false);
    await node(page, 'pdf-11').locator('canvas.attach-page-canvas').first().waitFor();
    assert(requests.slice(resumeRequestCount).length);
    assert(requests.slice(resumeRequestCount).every((asset) => asset === 'attachments/pdf-11.pdf'));
    await page.evaluate(() => CanvasModule.revealNode('image-8'));
    await page.waitForFunction(() => document.querySelector('[data-id="image-8"] img')?.naturalWidth === 1);
    console.log('36-card selection: 0 extra asset reads; locate, minimize and viewport-only resume passed');
  } finally {
    page.off('request', read);
  }
}

async function resizePdf(page, id) {
  await page.locator('.editor-mode-btn[data-mode="decor"]').click();
  await node(page, id).locator('.attach-head').click();
  const handle = node(page, id).locator('.decor-resize-e');
  await handle.waitFor({ state: 'visible' });
  const box = await handle.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y, { steps: 7 });
  await page.mouse.up();
}

async function checkLongPdfs(page, origin, root, longAsset) {
  await open(page, origin, root, 'long-pdfs');
  await page.waitForFunction(() => [...document.querySelectorAll('.node[data-attach-kind="pdf"]')]
    .filter((card) => card.querySelector('canvas.attach-page-canvas')).length === 6);
  const mounted = await page.locator('.canvas-surface .attach-page').count();
  assert(mounted > 0 && mounted <= 36, 'six 1,200-page PDFs mount at most 36 page elements');
  const card = body(page, 'pdf-0');
  await card.evaluate((stage) => {
    window.firstBitmap = stage.querySelector('canvas');
    stage.scrollTop = stage.scrollHeight;
  });
  const last = card.locator('.attach-page[data-page="1200"] canvas');
  await last.waitFor();
  assert(await page.evaluate(() => !firstBitmap.isConnected && firstBitmap.width === 0));
  const before = await last.evaluate((canvas) => canvas.width);
  await resizePdf(page, 'pdf-0');
  await page.waitForFunction((oldWidth) => (document.querySelector('[data-id="pdf-0"] [data-page="1200"] canvas')?.width || 0) > oldWidth, before);
  assert(await card.evaluate((stage) => {
    const last = stage.querySelector('[data-page="1200"]');
    return Math.abs(last.offsetTop - stage.scrollTop) < 18;
  }), 'the rotated final page remains at the same anchor after resize');
  await setMinimized(page, true);
  assert.equal(await page.locator('.canvas-surface .attach-page').count(), 0);
  await setMinimized(page, false);
  await last.waitFor();
  await card.evaluate(async (stage) => {
    for (const fraction of [.08, .94, .15, .76, 0]) {
      stage.scrollTop = stage.scrollHeight * fraction;
      await new Promise(requestAnimationFrame);
    }
  });
  await card.locator('.attach-page[data-page="1"] canvas').waitFor();
  assert.equal(await last.count(), 0);
  assert(await page.locator('.canvas-surface .attach-page').count() <= 36);

  fs.writeFileSync(longAsset, makePdf(4));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(() => {
    const stage = document.querySelector('[data-id="pdf-0"] .attach-body');
    return stage?.scrollHeight < 5000 && stage.querySelector('.attach-page[data-page="1"] canvas');
  });
  await card.evaluate((stage) => { stage.scrollTop = stage.scrollHeight; });
  await card.locator('.attach-page[data-page="4"] canvas').waitFor();
  await node(page, 'pdf-0').locator('.attach-head').dblclick();
  const reader = page.locator('.canvas-reader-overlay[data-kind="pdf"]');
  await reader.locator('.note-pdf-page[data-page="1"] canvas').first().waitFor();
  await reader.getByRole('button', { name: /^(Annotate|批注)$/ }).click();
  await reader.getByRole('button', { name: /^(Sticky note|便签)$/ }).click();
  await reader.locator('.note-pdf-page[data-page="1"] .note-pdf-annotations').click({ position: { x: 65, y: 100 } });
  await reader.getByRole('textbox', { name: /^(Sticky note text|便签内容)$/ }).fill('Windowed PDF annotation');
  await reader.getByRole('button', { name: /^(Close|关闭)$/ }).click();
  await reader.waitFor({ state: 'hidden' });
  const annotations = JSON.parse(fs.readFileSync(longAsset + '.reader-pdf.json', 'utf8')).annotations;
  assert(annotations.some((entry) => entry.text === 'Windowed PDF annotation'));
  console.log(`Long PDFs: ${mounted} initial page elements; last page, fast scrolling, resize, replacement and annotations passed`);
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-canvas-asset-window-'));
  let child, browser, page, logs = '';
  try {
    const fixtures = writeFixtures(root);
    const socket = net.createServer();
    await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
    const { port } = socket.address();
    await new Promise((resolve) => socket.close(resolve));
    const address = 'http://127.0.0.1:' + port;
    const command = native ? ['-B', 'desktop.py', fixtures.first] : ['-B', 'app.py', '--no-browser', '--port', String(port)];
    child = spawn(process.env[native ? 'RELATUM_WEBVIEW_PYTHON' : 'RELATUM_PYTHON'] || 'python', command, {
      cwd: repo, windowsHide: true, env: { ...process.env, RELATUM_DATA_ROOT: root, ...(native && {
        LOCALAPPDATA: root, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port,
      }) },
    });
    let launchError;
    child.on('error', (error) => { launchError = error; });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { logs = (logs + chunk).slice(-5000); });
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      if (launchError) throw launchError;
      if (child.exitCode !== null) break;
      try { ready = (await fetch(address + (native ? '/json/version' : '/api/runtime'))).ok; } catch { /* retry */ }
      if (!ready) await sleep(100);
    }
    assert(ready, 'isolated service starts');
    browser = native ? await chromium.connectOverCDP(address) : await chromium.launch({
      headless: true, executablePath: process.env.RELATUM_EDGE_PATH,
    });
    if (native) {
      for (let i = 0; i < 100 && !page; i++) {
        page = browser.contexts()[0]?.pages().find((item) => item.url().includes('/editor.html'));
        if (!page) await sleep(100);
      }
      assert(page, 'WebView2 opens isolated canvas');
    } else {
      page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    }
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(12000);
    await page.addInitScript(installProbe, {});
    const origin = native ? new URL(page.url()).origin : address;
    await checkSelection(page, origin, root);
    await checkLongPdfs(page, origin, root, fixtures.longAsset);
    assert.deepEqual(errors, []);
    console.log(native ? 'WebView2 passed' : 'Edge passed');
  } catch (error) {
    if (logs) console.error(logs);
    throw error;
  } finally {
    if (native && page) {
      await page.evaluate(() => { setTimeout(() => window.pywebview?.api?.close_window(), 100); }).catch(() => {});
      if (child.exitCode === null && child.signalCode === null) {
        await Promise.race([new Promise((resolve) => child.once('close', resolve)), sleep(3000)]);
      }
    }
    if (browser) await browser.close().catch(() => {});
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => { child.once('close', resolve); child.kill(); });
    }
    const target = fs.realpathSync(root);
    assert(path.dirname(target) === fs.realpathSync(os.tmpdir()) && path.basename(target).startsWith('relatum-canvas-asset-window-'));
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
