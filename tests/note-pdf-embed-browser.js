'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.RELATUM_PLAYWRIGHT || 'playwright');
const { features } = require('../assets/feature-catalog.json');

const args = process.argv.slice(2);
const native = args.includes('--webview2');
const notesOnly = args.includes('--notes-only');
const navigationOnly = args.includes('--navigation-memory');
const databaseOnly = args.includes('--database-attachment');
const saveOnly = args.includes('--save-attachment');
const canvasReaderOnly = args.includes('--canvas-reader');
const repo = path.join(__dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-note-pdf-embed-'));
const notes = path.join(root, 'notes');
const filename = '电路实验.pdf';
const fixture = path.join(root, filename);
const plainFilename = 'No outline.pdf';
const plainId = '30000000-0000-4000-8000-000000000000';
const annotatedOrphan = '40000000-0000-4000-8000-000000000000';
const referencedLater = '50000000-0000-4000-8000-000000000000';
const cleanupRoot = path.join(notes, 'Cleanup.assets', 'pdf');
const saveFiles = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const pageCount = 120;

function makePdf(withOutline = true, withLink = false) {
  const itemIds = Array.from({ length: pageCount }, (_, index) => 6 + 2 * index);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R' + (withOutline ? ' /Outlines 4 0 R' : '') + ' >>',
    '<< /Type /Pages /Kids [' + itemIds.map(id => id + ' 0 R').join(' ') + '] /Count ' + pageCount + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Outlines /First 5 0 R /Last 5 0 R /Count 1 >>',
    '<< /Title (Lab experiments) /Parent 4 0 R /Dest [20 0 R /Fit] >>',
  ];
  itemIds.forEach((id, index) => {
    const size = index % 2 ? '730 390' : '480 650';
    let content = index === 7 ? '32 32 50 50 re S\n'
      : 'BT /F 18 Tf ' + (index === 3 ? '68 66' : index % 2 ? '30 350' : '30 610') + ' Td (Circuit page ' + (index + 1) + ') Tj ET\n';
    const rotated = index === 3 ? ' /CropBox [40 20 690 365] /Rotate 90' : '';
    if (rotated) content += 'BT /F 18 Tf 50 140 Td (alpha) Tj /F 11 Tf 42 6 Td (2) Tj '
      + '/F 18 Tf 9 -6 Td (omega) Tj -51 -16 Td (second row) Tj ET\n';
    const link = withLink && index === 3 ? ' /Annots [' + (6 + 2 * pageCount) + ' 0 R]' : '';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + size + ']' + rotated + link + ' /Resources << /Font << /F 3 0 R >> >> /Contents ' + (id + 1) + ' 0 R >>');
    objects.push('<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream');
  });
  if (withLink) objects.push('<< /Type /Annot /Subtype /Link /Rect [61 64 190 86] /Border [0 0 0] /Dest [20 0 R /Fit] >>');
  let pdf = '%PDF-1.7\n' + ('%' + ' '.repeat(4095) + '\n').repeat(48);
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
    return offset;
  });
  const xref = pdf.length;
  pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  pdf += offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(pdf + 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
}

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitFor(check, description = 'the test host') {
  for (let count = 0; count < 120; count++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  assert.fail('Timed out waiting for ' + description);
}

(async () => {
  fs.mkdirSync(notes);
  const pdf = makePdf();
  fs.writeFileSync(fixture, pdf);
  fs.writeFileSync(path.join(notes, 'Lab.md'), 'Before PDF\n\nAfter PDF\n');
  fs.writeFileSync(path.join(notes, 'Other.md'), 'Other document\n');
  if (databaseOnly) fs.writeFileSync(path.join(notes, 'Database.md'), '```database main\n```\n\n```database second\n```\n');
  fs.writeFileSync(path.join(notes, 'Plain.md'), '```pdf-embed ' + plainId + '\n```\n');
  const plainDirectory = path.join(notes, 'Plain.assets', 'pdf', plainId);
  fs.mkdirSync(plainDirectory, { recursive: true });
  const plainPdf = makePdf(saveOnly, saveOnly);
  const plainPath = path.join(plainDirectory, plainFilename);
  fs.writeFileSync(plainPath, plainPdf);
  if (saveOnly && !databaseOnly) {
    const quad = [[68, 82], [180, 82], [180, 64], [68, 64]];
    const marks = [
      { kind: 'highlight', color: '#ffb600', quads: [quad], text: 'Circuit page 4' },
      { kind: 'underline', color: '#8d3387', quads: [quad], text: 'Circuit page 4' },
      { kind: 'pen', color: '#0b6989', points: [[130, 220, .5], [150, 240, .8], [170, 220, .5]], width: 6 },
      { kind: 'highlighter', color: '#38a450', points: [[230, 220, .5], [270, 220, .5]], width: 10 },
      { kind: 'box', color: '#d04448', quad: [[330, 240], [370, 240], [370, 210], [330, 210]] },
      { kind: 'note', color: '#ffd360', point: [430, 220], text: '旧便签' },
    ];
    fs.writeFileSync(path.join(plainDirectory, 'annotations.json'), JSON.stringify({
      version: 1, pdfHash: 'sha256:' + createHash('sha256').update(plainPdf).digest('hex'),
      annotations: marks.map(mark => ({ id: randomUUID(), page: 4, ...mark })),
    }));
  }
  if (native) {
    fs.writeFileSync(path.join(notes, 'Cleanup.md'), 'Cleanup fixture\n');
    for (const [identity, name] of [[annotatedOrphan, 'Marked.pdf'], [referencedLater, 'Plain.pdf']]) {
      const directory = path.join(cleanupRoot, identity);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, name), pdf);
    }
    fs.writeFileSync(path.join(cleanupRoot, annotatedOrphan, 'annotations.json'), JSON.stringify({
      version: 1, pdfHash: 'sha256:' + createHash('sha256').update(pdf).digest('hex'),
      annotations: [{ id: randomUUID(), page: 1, kind: 'note', color: '#f4b740', point: [50, 50], text: 'Keep with PDF' }],
    }));
  }
  const failedId = '10000000-0000-4000-8000-000000000000';
  const failedDirectory = path.join(notes, 'Failed.assets', 'pdf', failedId);
  fs.mkdirSync(failedDirectory, { recursive: true });
  fs.writeFileSync(path.join(failedDirectory, 'Damaged.pdf'), '%PDF-1.7\nInvalid content');
  fs.writeFileSync(path.join(notes, 'Failed.md'), '```pdf-embed ' + failedId + '\n```\n\n```pdf-embed 20000000-0000-4000-8000-000000000000\n```\n');
  for (let number = 1; number <= 52; number++) fs.writeFileSync(path.join(notes, 'Reading ' + number + '.md'), '');
  const canvasPath = path.join(root, 'canvases', 'Lab.canvas');
  const canvasAttachment = path.join(root, 'canvases', 'Lab.assets', 'attachments', 'lab.pdf');
  const canvasMarkdown = path.join(path.dirname(canvasAttachment), 'shared.md');
  const prose = '# Shared title\r\n\r\nA paragraph to annotate.\r\n\r\n' +
    '![](figure.png)\r\n\r\n| A | B |\r\n| --- | --- |\r\n| 1 | 2 |\r\n\r\n' +
    '$$\r\nx^2\r\n$$\r\n\r\n```mermaid\r\nflowchart LR\r\n  A --> B\r\n```\r\n\r\n' +
    Array.from({ length: 320 }, (_, i) => `## Heading ${i}\r\n\r\n${'Long document text. '.repeat(5)}\r\n`).join('\r\n');
  if (canvasReaderOnly || !notesOnly && !native) {
    fs.mkdirSync(path.dirname(canvasAttachment), { recursive: true });
    fs.writeFileSync(canvasAttachment, pdf);
    fs.writeFileSync(canvasMarkdown, '\ufeff' + prose);
    fs.writeFileSync(path.join(path.dirname(canvasAttachment), 'figure.png'), Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qV0AAAAASUVORK5CYII=', 'base64'));
    fs.writeFileSync(canvasPath, JSON.stringify({ version: 2, nodes: [
      { id: 'lab', kind: 'pdf', name: 'PDF fixture', assetPath: 'attachments/lab.pdf', x: 120, y: 120, width: 420, height: 320 },
      { id: 'text', kind: 'card', text: 'Node fixture', body: '# Node title\n\nNode body text.', x: 510, y: 110 },
      { id: 'shared', kind: 'md', name: 'Markdown fixture', assetPath: 'attachments/shared.md', x: 490, y: 280, width: 310, height: 180 },
      { id: 'duplicate', kind: 'md', name: 'Shared reference', assetPath: 'attachments/shared.md', x: 805, y: 280, width: 300, height: 180 },
      { id: 'code', kind: 'code', language: 'python', body: 'print(1)', text: 'Code fixture', x: 850, y: 95 },
      { id: 'code-c', kind: 'code', language: 'c', body: '/* C fixture */\nint i = 1;', x: 490, y: 490 },
      { id: 'code-matlab', kind: 'code', language: 'matlab', body: '% MATLAB fixture\nx = 2;', x: 805, y: 490 },
    ], edges: [] }));
  }
  const port = await freePort(), origin = 'http://127.0.0.1:' + port;
  const python = process.env[native ? 'RELATUM_WEBVIEW_PYTHON' : 'RELATUM_PYTHON'] || 'python';
  const recycled = path.join(root, 'recycled');
  fs.mkdirSync(recycled);
  const downloads = path.join(root, 'downloads');
  fs.mkdirSync(downloads);
  const saveDialog = saveOnly
    ? 'import json, note_database, webview.window\n'
      + 'root = Path(os.environ["RELATUM_DATA_ROOT"])\n'
      + 'note_database._downloads_directory = lambda: root / "downloads"\n'
      + 'def choose_save(self, *args, **kwargs):\n'
      + '    (root / "last-dialog.json").write_text(json.dumps(kwargs))\n'
      + '    return json.loads((root / "save-selection.json").read_text())\n'
      + 'webview.window.Window.create_file_dialog = choose_save\n'
    : '';
  const command = native
    ? ['-B', '-c', 'import app, desktop, os, sys; from pathlib import Path; '
      + 'app._move_paths_to_recycle_bin = lambda paths: [file.rename(Path(os.environ["RELATUM_DATA_ROOT"]) / "recycled" / file.name) for file in paths]\n'
      + saveDialog
      + 'sys.argv[0] = "desktop.py"; sys.exit(desktop.main())']
    : ['-B', 'app.py', '--no-browser', '--port', String(port)];
  if (notesOnly) command.push('--launch-profile', JSON.stringify({
    version: 1, features: Object.fromEntries(features.map(({ id }) => [id, id === 'notes'])),
  }));
  if (canvasReaderOnly) {
    command.push('--launch-profile', JSON.stringify({
      version: 1, features: Object.fromEntries(features.map(({ id }) => [id, id === 'canvas' || id === 'canvas.editor'])),
    }));
    command.push(canvasPath);
  }
  let host, exited, browser, page, logs = '';
  async function launch() {
    host = spawn(python, command, { cwd: repo, windowsHide: true, env: {
      ...process.env, RELATUM_DATA_ROOT: root,
      ...(native ? { LOCALAPPDATA: root, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port } : {}),
    } });
    exited = new Promise(resolve => host.once('exit', resolve));
    for (const stream of [host.stdout, host.stderr]) stream.on('data', data => { logs = (logs + data).slice(-12000); });
    await waitFor(async () => {
      try { return (await fetch(origin + (native ? '/json/version' : '/api/runtime'))).ok; } catch { return false; }
    });
    browser = native ? await chromium.connectOverCDP(origin) : await chromium.launch({
      executablePath: process.env.RELATUM_EDGE_PATH, headless: true,
    });
    page = native ? await waitFor(() => browser.contexts()[0].pages().find(item => item.url().startsWith('http://127.0.0.1')))
      : await browser.newPage({ viewport: { width: 1260, height: 820 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    page.on('pageerror', error => { logs = (logs + '\n' + error.stack).slice(-12000); });
    page.on('console', message => { if (message.type() === 'error') logs = (logs + '\n' + message.text()).slice(-12000); });
    page.setDefaultTimeout(12000);
  }

  async function checkCanvasPdf(canvasPage) {
    const node = canvasPage.locator('.node[data-id="lab"]');
    await node.locator('canvas').first().waitFor();
    await node.dblclick();
    const reader = canvasPage.locator('.canvas-reader-overlay[data-kind="pdf"]');
    const stage = reader.locator('.note-pdf-scroll');
    await stage.locator('canvas').first().waitFor();
    const pages = reader.getByRole('button', { name: /^(Pages|页面)$/ });
    const navigation = reader.locator('.note-pdf-navigation');
    const pageInput = reader.locator('.note-pdf-page-input');
    const position = () => stage.evaluate(el => [el.clientWidth, el.scrollLeft, el.scrollTop]);
    async function checkPageDrawer(narrow) {
      await stage.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const before = await position();
      await pages.click();
      await navigation.getByRole('button', { name: /^(Close page navigation|收起页面栏)$/ }).waitFor();
      await navigation.getByRole('button', { name: /^(Thumbnails|缩略图)$/ }).waitFor();
      assert.deepEqual(await position(), before, 'opening the page drawer preserves PDF geometry');
      assert.equal(await navigation.evaluate(el => getComputedStyle(el).position), 'absolute');
      const [drawerBox, stageBox] = await Promise.all([navigation.boundingBox(), stage.boundingBox()]);
      assert.equal(drawerBox.x + drawerBox.width > stageBox.x, narrow);
      await canvasPage.keyboard.press('Escape');
      assert.equal(await pages.getAttribute('aria-expanded'), 'false');
      assert.deepEqual(await position(), before, 'closing the page drawer preserves PDF geometry');
    }
    if (!native) {
      const originalSize = canvasPage.viewportSize();
      await checkPageDrawer(false);
      await canvasPage.setViewportSize({ width: 600, height: 760 });
      await checkPageDrawer(true);
      await canvasPage.setViewportSize(originalSize);
    }
    await pages.click();
    await navigation.locator('.note-pdf-thumb[data-page="1"][aria-current="page"]').waitFor();
    await navigation.locator('.note-pdf-thumb[data-page="2"]').click();
    await waitFor(async () => await pageInput.inputValue() === '2', 'PDF thumbnail jump');
    if (await pages.getAttribute('aria-expanded') === 'false') await pages.click();
    await navigation.getByRole('button', { name: /^(Outline|目录)$/ }).click();
    await navigation.getByRole('button', { name: 'Lab experiments' }).waitFor();
    await navigation.getByRole('button', { name: /^(Close page navigation|收起页面栏)$/ }).click();
    await pageInput.fill('1');
    await pageInput.press('Enter');
    await waitFor(async () => await pageInput.inputValue() === '1', 'PDF first page');
    await reader.getByRole('button', { name: /^(Annotate|批注)$/ }).click();
    await reader.getByRole('button', { name: /^(Sticky note|便签)$/ }).click();
    await reader.locator('.note-pdf-page[data-page="1"] .note-pdf-annotations').click({ position: { x: 65, y: 105 } });
    await reader.getByRole('textbox', { name: /^(Sticky note text|便签内容)$/ }).fill('Lab annotation');
    await reader.getByRole('button', { name: /^(Close|关闭)$/ }).click();
    await reader.waitFor({ state: 'hidden' });
    await waitFor(() => {
      const sidecar = canvasAttachment + '.reader-pdf.json';
      return fs.existsSync(sidecar) && JSON.parse(fs.readFileSync(sidecar)).annotations.some(item => item.text === 'Lab annotation');
    }, 'canvas PDF annotation');
    assert.deepEqual(fs.readFileSync(canvasAttachment), pdf);
  }

  async function checkCanvasMarkdown() {
    const overlay = page.locator('.canvas-reader-overlay');
    const host = overlay.locator('.note-live-editor-host');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      const original = Element.prototype.animate;
      window.readerMotions = [];
      Element.prototype.animate = function (frames, options) {
        if (this.matches('.canvas-reader-overlay')) readerMotions.push(frames.at(-1).opacity);
        return original.call(this, frames, options);
      };
    });
    const open = async id => {
      await page.locator(`.node[data-id="${id}"]`).click();
      await page.keyboard.press('f');
      await host.locator('.cm-editor').waitFor();
    };
    async function select(value) {
      await host.evaluate((el, text) => {
        const view = RelatumCodeMirror.EditorView.findFromDOM(el.querySelector('.cm-editor'));
        const from = view.state.doc.toString().indexOf(text);
        if (from < 0) throw new Error('Missing source: ' + text);
        view.dispatch({ selection: { anchor: from, head: from + text.length }, scrollIntoView: true });
        view.focus();
      }, value);
    }
    const read = () => host.evaluate(el => RelatumCodeMirror.EditorView.findFromDOM(el.querySelector('.cm-editor')).state.doc.toString());
    const close = async () => {
      await overlay.getByRole('button', { name: /^(Close|关闭)$/ }).click();
      await overlay.waitFor({ state: 'hidden' });
    };
    const geometry = () => host.locator('.cm-content').evaluate(content => {
      const rect = content.getBoundingClientRect();
      const shell = content.closest('.canvas-reader-surface').getBoundingClientRect();
      const style = getComputedStyle(content);
      return { left: rect.left - shell.left, width: rect.width, shellWidth: shell.width,
        top: rect.top + parseFloat(style.paddingTop) - shell.top,
        size: parseFloat(style.fontSize) };
    });
    const screenshot = process.env.RELATUM_ARTIFACT_DIR && !native
      ? name => page.screenshot({ path: path.join(process.env.RELATUM_ARTIFACT_DIR, name), scale: 'css', animations: 'disabled' }) : () => {};
    await open('text');
    await host.locator('.cm-content').getByText('Node title', { exact: true }).waitFor();
    await overlay.evaluate(async el => { await Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {}))); });
    const initial = await geometry();
    assert(initial.left >= 24 && initial.top >= 28 && initial.width <= 761 && initial.size > 17, JSON.stringify(initial));
    if (initial.shellWidth >= 1100) {
      assert((initial.shellWidth - initial.width) / 2 - initial.left >= 40, 'the reading column leaves extra room for the outline');
    }
    assert.equal(await page.evaluate(() => !!window.RelatumNoteOutline), false, 'opening Markdown keeps the outline module lazy');
    const cardSpace = await overlay.evaluate(el => {
      const card = el.querySelector('.canvas-reader-card');
      return el.clientHeight - card.offsetHeight;
    });
    assert(cardSpace <= 98, 'a short document should still fill the reader height');
    assert.equal(await overlay.evaluate(el => document.activeElement === el.querySelector('[role="dialog"]')), true);
    assert.equal(await overlay.locator('.canvas-reader-close').evaluate(el => el.matches(':focus-visible')), false);
    const palette = overlay.getByRole('combobox', { name: /^(Annotation color|批注颜色)$/ });
    await palette.press('ArrowDown');
    await overlay.getByRole('option', { name: /^(Green|绿色)$/ }).waitFor();
    assert.deepEqual(await geometry(), initial);
    await screenshot('canvas-reader-colors.png');
    await page.keyboard.press('Escape');
    assert.equal(await palette.getAttribute('aria-expanded'), 'false');
    assert(await overlay.isVisible());
    await palette.click();
    await overlay.getByRole('option', { name: /^(Green|绿色)$/ }).click();
    assert.equal(await palette.getAttribute('aria-expanded'), 'false');
    await select('Node body text.');
    await page.keyboard.insertText('**Node body** text.');
    await select('Node body');
    await overlay.getByRole('button', { name: /^(Highlight|高亮)$/ }).click();
    await overlay.locator('.canvas-reader-mark-highlight.canvas-reader-mark-green').waitFor();
    await close();
    assert.deepEqual(await page.evaluate(() => readerMotions), [1, 0]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert(await page.evaluate(() => EditorShell.saveNow()));
    const node = JSON.parse(fs.readFileSync(canvasPath)).nodes.find(item => item.id === 'text');
    assert.equal(node.bodyFormat, 'markdown');
    assert.match(node.body, /\*\*Node body\*\*/);
    assert.equal(node.bodyAnnotations.records.length, 1);

    await open('shared');
    const figure = host.locator('img[src*="figure.png"]');
    await figure.waitFor();
    assert(await figure.evaluate(image => image.naturalWidth > 0));
    await host.locator('table').first().waitFor();
    await host.locator('mjx-container').first().waitFor();
    await host.locator('.mermaid-diagram svg').first().waitFor();
    await select('paragraph to annotate');
    await overlay.getByRole('button', { name: /^(Underline|下划线)$/ }).click();
    await select('A ');
    await page.keyboard.press('ArrowLeft');
    const ime = await page.context().newCDPSession(page);
    await ime.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 });
    await ime.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    assert(!(await read()).includes('zhong'));
    await ime.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 });
    await ime.send('Input.insertText', { text: '中文 ' });
    await ime.detach();
    await select('paragraph to annotate');
    await page.keyboard.press('Backspace');
    assert.equal(await overlay.locator('.canvas-reader-mark-underline').count(), 0);
    await page.keyboard.press('Control+z');
    await overlay.locator('.canvas-reader-mark-underline').waitFor();
    const beforeOutline = await geometry();
    await overlay.getByRole('button', { name: /^(Outline|大纲)$/ }).click();
    assert.deepEqual(await geometry(), beforeOutline);
    const outlinePanel = overlay.locator('.canvas-reader-sidebar');
    assert.equal(await outlinePanel.evaluate(el => getComputedStyle(el).position), 'absolute');
    if (beforeOutline.shellWidth > 600) assert.equal(await outlinePanel.evaluate(el => el.offsetWidth), 284);
    await overlay.locator('.canvas-reader-outline').getByText('Heading 200', { exact: true }).click();
    await screenshot('canvas-reader-outline.png');
    await overlay.getByRole('button', { name: /^(Source|源码)$/ }).click();
    await host.locator('.cm-content').getByText(/Heading 200/).waitFor();
    await close();
    const source = fs.readFileSync(canvasMarkdown, 'utf8');
    assert(source.startsWith('\ufeff# Shared title\r\n'));
    assert(source.includes('中文 A paragraph to annotate.'));
    assert(!source.includes('zhong'));
    assert(source.includes('\r\n## Heading 319\r\n'));
    await open('duplicate');
    if (!native) {
      const size = page.viewportSize();
      await page.setViewportSize({ width: 540, height: 760 });
      const narrow = await geometry();
      await overlay.getByRole('button', { name: /^(Outline|大纲)$/ }).click();
      const covered = await geometry();
      assert.deepEqual([covered.left, covered.width], [narrow.left, narrow.width]);
      const sidebarBox = await overlay.locator('.canvas-reader-sidebar').boundingBox();
      const textBox = await host.locator('.cm-content').boundingBox();
      assert(sidebarBox.x < textBox.x + textBox.width, 'the narrow outline covers the right side of the document');
      await screenshot('canvas-reader-narrow.png');
      await overlay.getByRole('button', { name: /^(Close outline|收起大纲)$/ }).click();
      await page.setViewportSize(size);
    }
    await select('paragraph to annotate');
    await overlay.locator('.canvas-reader-mark-underline').waitFor();
    assert((await read()).includes('中文 A paragraph to annotate.'));
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    await overlay.waitFor({ state: 'hidden' });

  }

  async function checkCanvasCode() {
    const reader = page.locator('.canvas-reader-overlay[data-kind="code"]');
    const editor = reader.locator('.cm-content');
    const language = reader.getByRole('combobox', { name: /^(Code language|代码语言)$/ });
    const languageName = language.locator('.review-choice-value');
    const canvasCode = page.locator('.node[data-id="code"]');
    const inline = page.locator('.node[data-id="code-c"] > .node-text');
    const metrics = () => inline.evaluate(el => {
      const source = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
      const glyph = document.createRange();
      glyph.setStart(source, 0);
      glyph.setEnd(source, 1);
      const glyphBox = glyph.getBoundingClientRect();
      const box = el.closest('.node').getBoundingClientRect();
      return [glyphBox.left - box.left, glyphBox.top - box.top, glyphBox.width, glyphBox.height, box.height]
        .map(value => Math.round(value * 100) / 100);
    });
    await inline.locator('.canvas-code-comment').waitFor();
    const previewMetrics = await metrics();
    await inline.dblclick();
    assert.equal(await inline.getAttribute('contenteditable'), 'plaintext-only');
    assert.deepEqual(await metrics(), previewMetrics, 'opening inline code preserves text geometry');
    await inline.press('Control+End');
    await inline.press('Enter');
    await page.keyboard.insertText('/* 中文 */');
    await waitFor(() => inline.evaluate(el => Array.from(CSS.highlights.get('canvas-code-comment') || [])
      .some(range => el.contains(range.startContainer) && range.toString().includes('中文'))), 'inline code syntax color');
    assert.equal(await inline.locator('span').count(), 0, 'live color adds no token elements to the editable text');
    await inline.press('Control+z');
    assert(!(await inline.innerText()).includes('中文'));
    await inline.press('Escape');
    await inline.locator('.canvas-code-comment').waitFor();
    assert.deepEqual(await metrics(), previewMetrics, 'leaving inline code preserves text geometry');
    assert.equal(await page.locator('.node[data-id="code-c"]').evaluate(el => getComputedStyle(el).backgroundColor),
      'rgba(255, 249, 221, 0.88)');
    assert.notEqual(await canvasCode.evaluate(el => getComputedStyle(el).backgroundColor),
      await page.locator('.node[data-id="code-matlab"]').evaluate(el => getComputedStyle(el).backgroundColor));

    async function openCode(id, language) {
      await page.locator(`.node[data-id="${id}"]`).click();
      await page.keyboard.press('f');
      await editor.waitFor();
      assert.equal(await languageName.textContent(), language);
      await reader.locator('.cm-lineNumbers').waitFor();
    }
    for (const [id, label, comment] of [['code-c', 'C', '/* C fixture */'], ['code-matlab', 'MATLAB', '% MATLAB fixture']]) {
      await openCode(id, label);
      await editor.locator('.note-live-code-comment').filter({ hasText: comment }).waitFor();
      await page.keyboard.press('Escape');
      await reader.waitFor({ state: 'hidden' });
    }
    await openCode('code', 'Python');
    await editor.click();
    await editor.press('Control+a');
    await page.keyboard.insertText('def f():');
    await editor.locator('.note-live-code-keyword').filter({ hasText: 'def' }).waitFor();
    await editor.press('Enter');
    await editor.press('Tab');
    await editor.press('f');
    assert.equal(await editor.locator('.cm-line').last().textContent(), '  f');
    await editor.press('Control+z');
    assert(!((await editor.locator('.cm-line').last().textContent()).endsWith('f')));
    await editor.press('Control+y');
    assert.equal(await editor.locator('.cm-line').last().textContent(), '  f');
    assert.equal(await reader.getByRole('button', { name: /^(Save|保存)$/ }).count(), 0);
    await editor.press('Control+s');
    await waitFor(() => JSON.parse(fs.readFileSync(canvasPath)).nodes.find(node => node.id === 'code').body === 'def f():\n  f',
      'explicit code save');
    await editor.press('End');
    await page.keyboard.insertText(' = "实时" // language switch');
    await editor.locator('.note-live-code-string').filter({ hasText: '实时' }).waitFor();
    const editorState = () => reader.locator('.cm-editor').evaluate(el => {
      const view = RelatumCodeMirror.EditorView.findFromDOM(el);
      const { anchor, head } = view.state.selection.main;
      return [view.state.doc.toString(), anchor, head, view.scrollDOM.scrollLeft, view.scrollDOM.scrollTop];
    });
    const beforeLanguage = await editorState();
    const chooser = reader.getByRole('listbox', { name: /^(Code language|代码语言)$/ });
    await language.click();
    await chooser.getByRole('option', { name: 'Python' }).waitFor();
    await language.press('Escape');
    await chooser.waitFor({ state: 'hidden' });
    assert(await editor.isVisible());
    await language.press('ArrowDown');
    await chooser.getByRole('option', { name: 'C', exact: true }).click();
    assert.equal(await languageName.textContent(), 'C');
    assert.deepEqual(await editorState(), beforeLanguage, 'switching parsers preserves the editor document and caret');
    await editor.locator('.note-live-code-comment').filter({ hasText: 'language switch' }).waitFor();
    await editor.press('Control+z');
    assert(!((await editorState())[0]).includes('language switch'));
    assert.equal(await languageName.textContent(), 'C');
    await editor.press('Control+y');
    await editor.press('Escape');
    await reader.waitFor({ state: 'hidden' });
    assert.equal(await canvasCode.locator('pre code').textContent(), beforeLanguage[0]);
    assert.equal(await canvasCode.getAttribute('data-code-language'), 'c');
    await openCode('code', 'C');
    await editor.locator('.note-live-code-comment').filter({ hasText: 'language switch' }).waitFor();
    await page.keyboard.press('Escape');
    await reader.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+z');
    assert.equal(await canvasCode.getAttribute('data-code-language'), 'python');
    assert.equal(await canvasCode.locator('pre code').textContent(), 'def f():\n  f');
  }

  try {
    await launch();
    if (canvasReaderOnly) {
      const server = native ? new URL(page.url()).origin : origin;
      if (!native || !page.url().includes('/editor.html')) await page.goto(server + '/editor.html?file=' + encodeURIComponent(canvasPath));
      await checkCanvasMarkdown();
      await checkCanvasCode();
      await checkCanvasPdf(page);
      console.log('Canvas reader passed (' + (native ? 'WebView2' : 'Edge') + ', canvas-only)');
      return;
    }
    await page.addInitScript(() => {
      localStorage.setItem('canvas:toolbarLanguage', 'en');
      localStorage.setItem('canvas:startWorkspace:v1', 'notes');
      localStorage.setItem('canvas:noteView:v1', 'live');
    });
    const workspace = fs.readFileSync(path.join(repo, 'assets/note-workspace.js'), 'utf8');
    await page.route('**/note-workspace.js*', route => route.fulfill({ contentType: 'text/javascript', body: workspace.replace(
      '  window.CanvasNoteWorkspace = {',
      '  window.__pdfTest = { state, openNote, setViewMode, movePath, setSideOpen };\n  window.CanvasNoteWorkspace = {',
    ) }));
    const runtime = fs.readFileSync(path.join(repo, 'assets/pdf-runtime.js'), 'utf8');
    await page.route('**/pdf-runtime.js*', route => route.fulfill({ contentType: 'text/javascript', body: runtime.replace(
      '  return library.getDocument({', '  const task = library.getDocument({',
    ).replace(/\n  \}\);\n\}\s*$/, `
  });
  const pages = window.__pdfTestPages = new Map();
  task.promise.then(document => {
    const getPage = document.getPage.bind(document);
    document.getPage = async number => {
      const page = await getPage(number);
      pages.set(number, new WeakRef(page));
      return page;
    };
  }, () => {});
  return task;
}`) }));
    await page.goto(native ? page.url() : origin);
    await page.waitForFunction(() => window.__pdfTest?.state.initialized && __pdfTest.state.active);
    const open = note => page.evaluate(name => __pdfTest.openNote(name, { reuseActiveTab: false }), note);
    const mode = value => page.evaluate(view => __pdfTest.setViewMode(view), value);
    const block = page.locator('.note-pdf-embed:visible').first();
    const panel = page.locator('#note-pdf-tab-panel');
    const navigation = page.locator('#note-pdf-navigation');
    const stage = panel.locator('.note-pdf-scroll');
    const pageNumber = panel.getByRole('textbox', { name: 'Go to page' });
    const tree = page.locator('.note-sidebar-scroll');
    const tab = page.getByRole('tab', { name: filename });
    const plainTab = page.getByRole('tab', { name: plainFilename });
    const pagesButton = panel.getByRole('button', { name: 'Pages', exact: true });
    const outlineButton = navigation.getByRole('button', { name: 'Outline', exact: true });
    const filesButton = navigation.getByRole('button', { name: 'Files', exact: true });
    const openPlain = () => page.locator('[data-pdf-embed-id="' + plainId + '"]:visible')
      .getByRole('button', { name: 'Open in new tab' }).click();
    const waitForPdfTools = () => panel.locator('button[aria-controls="note-pdf-navigation"]:enabled').waitFor();
    async function checkSaving(source, bytes, pageIndex, subtypes, stickyText) {
      const save = panel.getByRole('combobox', { name: 'Save', exact: true });
      if (!native) {
        assert.equal(await save.count(), 0, 'native Save is absent in the local browser');
        return;
      }
      await save.waitFor();
      const toolbar = panel.getByRole('toolbar', { name: 'PDF reading tools' });
      assert.deepEqual(await toolbar.locator('.note-pdf-tool-group').last().locator('button').evaluateAll(
        buttons => buttons.map(button => button.getAttribute('aria-label'))), ['Annotate', 'Save', 'Find']);
      await save.press('ArrowDown');
      await page.getByRole('option', { name: 'Save original' }).waitFor();
      await save.press('Escape');
      assert.equal(await save.getAttribute('aria-expanded'), 'false');
      assert(await save.evaluate(node => document.activeElement === node));
      if (!databaseOnly) {
        const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
        await page.setViewportSize({ width: 460, height: 750 });
        await page.waitForFunction(() => {
          const toolbar = document.querySelector('.note-pdf-toolbar');
          const [, center, actions] = [...toolbar.children].map(child => child.getBoundingClientRect());
          return actions.bottom <= center.top && actions.right <= toolbar.getBoundingClientRect().right;
        });
        await save.click();
        assert(await page.getByRole('option', { name: 'Save PDF with annotations' }).isVisible());
        await save.press('Escape');
        await page.setViewportSize(size);
      }

      const destination = process.env.RELATUM_PDF_SAVE_FOLDER || root;
      const original = path.join(destination, path.basename(root) + '-original.pdf');
      const annotated = path.join(destination, path.basename(root) + '-annotated.pdf');
      saveFiles.push(original, annotated);
      const toast = page.locator('[data-role="note-toast"]');
      async function choose(option, target) {
        fs.writeFileSync(path.join(root, 'save-selection.json'), JSON.stringify(target ? [target] : null));
        await save.click();
        await page.getByRole('option', { name: option, exact: true }).click();
        await page.waitForFunction(() => document.querySelector('.note-pdf-save-button')?.getAttribute('aria-busy') === 'false');
      }
      await choose('Save original', null);
      assert(!fs.existsSync(original));
      await choose('Save original', source);
      assert.match(await toast.textContent(), /keep the library original/);
      await choose('Save original', path.join(root, 'missing', 'output.pdf'));
      assert.match(await toast.textContent(), /available folder/);
      fs.writeFileSync(original, 'previous PDF');
      await choose('Save original', original);
      assert.deepEqual(fs.readFileSync(original), bytes);
      const originalDialog = JSON.parse(fs.readFileSync(path.join(root, 'last-dialog.json'), 'utf8'));
      assert.equal(originalDialog.directory, downloads);
      assert.equal(originalDialog.save_filename, path.basename(source));

      if (stickyText) {
        await pageNumber.fill(String(pageIndex));
        await pageNumber.press('Enter');
        await panel.getByRole('button', { name: 'Annotate', exact: true }).click();
        await panel.locator('.note-pdf-sticky-pin').first().click();
        await panel.getByRole('textbox', { name: 'Sticky note text' }).fill(stickyText);
      }
      await choose('Save PDF with annotations', annotated);
      const saved = fs.readFileSync(annotated);
      assert.deepEqual(saved.subarray(0, bytes.length), bytes);
      assert.deepEqual(fs.readFileSync(source), bytes);
      const annotatedDialog = JSON.parse(fs.readFileSync(path.join(root, 'last-dialog.json'), 'utf8'));
      assert.equal(annotatedDialog.save_filename, path.parse(source).name + ' (annotated).pdf');

      // Read and paint the exported bytes independently of Relatum's annotation layer.
      const inspect = await page.evaluate(async ({ before, after, pageIndex }) => {
        async function render(encoded) {
          const data = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
          const task = window.pdfjsLib.getDocument({ data, isEvalSupported: false,
            standardFontDataUrl: new URL('vendor/pdfjs/standard_fonts/', document.baseURI).href });
          try {
            const doc = await task.promise;
            const pdfPage = await doc.getPage(pageIndex);
            const viewport = pdfPage.getViewport({ scale: 1 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width; canvas.height = viewport.height;
            const ctx = canvas.getContext('2d');
            await pdfPage.render({ canvasContext: ctx, viewport }).promise;
            const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            const marks = await pdfPage.getAnnotations();
            const outline = await doc.getOutline();
            const text = (await pdfPage.getTextContent()).items.map(item => item.str).join(' ');
            return { pixels, viewport, marks, title: outline?.[0]?.title, text, rotation: pdfPage.rotate, pages: doc.numPages };
          } finally { await task.destroy(); }
        }
        const original = await render(before), exported = await render(after);
        const { viewport, pixels } = exported;
        const changes = exported.marks.filter(mark => mark.subtype !== 'Link').map(mark => {
          const [left, bottom, right, top] = viewport.convertToViewportRectangle(mark.rect);
          let pixelsChanged = 0;
          for (let y = Math.max(0, Math.floor(Math.min(bottom, top))); y < Math.min(viewport.height, Math.ceil(Math.max(bottom, top))); y++) {
            for (let x = Math.max(0, Math.floor(Math.min(left, right))); x < Math.min(viewport.width, Math.ceil(Math.max(left, right))); x++) {
              const i = (y * viewport.width + x) * 4;
              if (pixels[i] !== original.pixels[i] || pixels[i + 1] !== original.pixels[i + 1] || pixels[i + 2] !== original.pixels[i + 2]) pixelsChanged++;
            }
          }
          return { subtype: mark.subtype, contents: mark.contentsObj?.str, pixelsChanged };
        });
        const links = result => result.marks.filter(mark => mark.subtype === 'Link').map(mark => mark.dest);
        return { changes, text: exported.text, rotation: exported.rotation, title: exported.title, pages: exported.pages,
          originalLinks: links(original), exportedLinks: links(exported) };
      }, { before: bytes.toString('base64'), after: saved.toString('base64'), pageIndex });
      assert.equal(inspect.pages, pageCount);
      assert.equal(inspect.title, 'Lab experiments');
      assert.match(inspect.text, new RegExp('Circuit page ' + pageIndex));
      assert.equal(inspect.rotation, pageIndex === 4 ? 90 : 0);
      assert.deepEqual(inspect.exportedLinks, inspect.originalLinks);
      if (pageIndex === 4) assert.equal(inspect.exportedLinks.length, 1);
      assert.deepEqual(inspect.changes.map(mark => mark.subtype), subtypes);
      assert.ok(inspect.changes.every(mark => mark.pixelsChanged > 5), JSON.stringify(inspect));
      if (stickyText) assert.equal(inspect.changes.find(mark => mark.subtype === 'Text').contents, stickyText);
    }

    if (saveOnly && !databaseOnly) {
      assert.equal(await open('Plain.md'), true);
      await openPlain();
      await waitForPdfTools();
      await checkSaving(plainPath, plainPdf, 4, ['Highlight', 'Underline', 'Ink', 'Ink', 'Polygon', 'Text'], '导出前刚输入的中文便签');
      console.log('Embedded PDF save passed (' + (native ? 'WebView2' : 'Edge') + ')');
      return;
    }
    if (databaseOnly) {
      const note = 'Database.md', movedNote = 'Moved database.md', name = 'Shared reading.PDF';
      const api = new URL(page.url()).origin;
      async function post(route, data) {
        const response = await page.request.post(api + '/api/note-database/' + route, { data });
        assert(response.ok(), await response.text());
        return response.json();
      }
      const action = (databaseId, type, fields = {}) => post('action', { path: note, databaseId, action: { type, ...fields } });
      const addFile = (name, bytes) => post('attachment/import', { path: note, name, data: bytes.toString('base64') });
      const shared = (await addFile(name, pdf)).attachmentId;
      const broken = (await addFile('Invalid.pdf', Buffer.from('Not a PDF'))).attachmentId;
      const text = (await addFile('Plain.txt', Buffer.from('Plain text'))).attachmentId;
      for (const table of ['main', 'second']) {
        let data = await action(table, 'create');
        data = await action(table, 'addColumn', { name: 'File', columnType: 'attachment', revision: data.revision });
        const column = data.addedColumn;
        for (const id of table === 'main' ? [shared, broken, text] : [shared]) {
          data = await action(table, 'addRow', {
            values: { [column]: { kind: 'attachment', id } }, revision: data.revision,
          });
        }
      }
      const appTab = page.getByRole('tab', { name, exact: true });
      const cell = title => page.locator('.note-database-cell-value:visible').filter({ hasText: title });
      const sourceDir = path.join(notes, 'Database.assets', '.relatum-databases', 'files', shared);
      const external = [];
      await page.route('**/api/open-external', route => {
        external.push(route.request().postDataJSON());
        return route.fulfill({ json: { ok: true } });
      });
      assert.equal(await open(note), true);
      await cell(name).first().waitFor();
      assert.equal(await page.evaluate(() => Boolean(window.pdfjsLib)), false);
      await cell(name).first().click();
      const input = page.locator('.note-database input[data-db-type="attachment"]');
      await input.waitFor();
      await input.press('Escape');
      assert.equal(await appTab.count(), 0);
      let received = false, releaseMetadata;
      const holdMetadata = new Promise(resolve => { releaseMetadata = resolve; });
      await page.route('**/api/note-pdf?*', async route => {
        received = true;
        await holdMetadata;
        await route.continue().catch(() => {});
      }, { times: 1 });
      await cell(name).first().click({ modifiers: ['Control'] });
      try {
        await waitFor(() => received, 'the database PDF metadata request');
        assert.equal(await open('Other.md'), true);
      } finally { releaseMetadata(); }
      assert.equal(await stage.count(), 0, 'leaving during loading releases the PDF');
      await open(note);
      await cell(name).first().click({ modifiers: ['Control'] });
      await waitForPdfTools();
      await panel.locator('.note-pdf-page[data-page="1"] canvas').waitFor();
      assert.equal(await appTab.count(), 1);
      assert.equal(external.length, 0);
      await panel.getByRole('button', { name: 'Annotate', exact: true }).click();
      const pen = panel.getByRole('button', { name: 'Pen', exact: true });
      await pen.click();
      await page.route('**/api/note-pdf/annotations', route => route.fulfill({
        status: 500, json: { code: 'annotation_io', error: 'Test write failure' },
      }), { times: 1 });
      const paper = await panel.locator('.note-pdf-page[data-page="1"]').boundingBox();
      await page.mouse.move(paper.x + 70, paper.y + 150);
      await page.mouse.down();
      await page.mouse.move(paper.x + 135, paper.y + 170, { steps: 5 });
      await page.mouse.up();
      await panel.getByText('Unable to save or read annotations.').waitFor();
      await panel.getByRole('button', { name: 'Retry', exact: true }).click();
      const sidecar = path.join(sourceDir, 'annotations.json');
      await waitFor(() => fs.existsSync(sidecar) && JSON.parse(fs.readFileSync(sidecar)).annotations.some(mark => mark.kind === 'pen'));
      assert.deepEqual(fs.readFileSync(path.join(sourceDir, name)), pdf);
      if (saveOnly) {
        await checkSaving(path.join(sourceDir, name), pdf, 1, ['Ink']);
        console.log('Database PDF save passed (' + (native ? 'WebView2' : 'Edge') + ')');
        return;
      }
      assert.equal(await open(note), true);
      assert.equal(await stage.count(), 0, 'switching to the note releases the reader');
      await cell(name).last().press('Control+Enter');
      await waitForPdfTools();
      await panel.locator('.note-pdf-annotations [data-annotation-id]').first().waitFor();
      assert.equal(await appTab.count(), 1);

      const settings = page.locator('[data-role="note-settings-dialog"]');
      async function setOpenMode(label) {
        await page.evaluate(() => __pdfTest.setSideOpen(true));
        await page.locator('[data-note-action="toggle-settings"]').click();
        await settings.locator('nav [data-settings-category="editing"]').click();
        await settings.getByRole('combobox', { name: 'Open database PDFs with' }).click();
        await settings.getByRole('option', { name: label, exact: true }).click();
        await settings.locator('[data-settings-action="close"]').click();
        await page.evaluate(() => __pdfTest.setSideOpen(false));
      }
      await open(note);
      await setOpenMode('System default app');
      await cell(name).first().click({ modifiers: ['Control'] });
      await waitFor(() => external.length === 1);
      assert.equal(external[0].target, shared);
      assert.equal(await stage.count(), 0);
      await setOpenMode('Relatum (default)');
      await cell('Plain.txt').click({ modifiers: ['Control'] });
      await waitFor(() => external.length === 2);
      assert.equal(external[1].target, text);
      await cell('Invalid.pdf').click({ modifiers: ['Control'] });
      await panel.getByText('The PDF file is damaged or invalid').waitFor();
      if (process.platform === 'win32') {
        await panel.getByRole('button', { name: 'Open in system app' }).click();
        await waitFor(() => external.length === 3);
        assert.equal(external[2].target, broken);
      }
      await open(note);
      fs.unlinkSync(path.join(path.dirname(sourceDir), broken, 'Invalid.pdf'));
      await page.getByRole('tab', { name: 'Invalid.pdf', exact: true }).click();
      await panel.getByText('PDF attachment not found').waitFor();
      await open(note);
      await mode('reading');
      await cell(name).last().click();
      await waitForPdfTools();
      assert.equal(await appTab.count(), 1, 'reading mode uses the same tab');

      const moved = await page.evaluate(async ({ note, movedNote }) => {
        for (let attempt = 0; attempt < 5; attempt++) {
          if (await __pdfTest.movePath(note, movedNote, true)) return true;
          if (!['move_changed', 'statistics_incomplete'].includes(__pdfTest.state.lastMoveCode)) break;
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        return __pdfTest.state.lastMoveError;
      }, { note, movedNote });
      assert.equal(moved, true);
      const movedDir = path.join(notes, 'Moved database.assets', '.relatum-databases', 'files', shared);
      assert.ok(fs.existsSync(path.join(movedDir, 'annotations.json')));
      assert.equal(fs.existsSync(sourceDir), false);
      await appTab.click();
      await waitForPdfTools();
      if (native) {
        await page.evaluate(() => { void window.pywebview.api.close_window(); }).catch(() => {});
        await Promise.race([exited, delay(10000)]);
        assert.notEqual(host.exitCode, null, 'the desktop instance exited');
        await browser.close().catch(() => {});
        await launch();
      } else {
        await page.reload();
      }
      const restored = page.locator('#note-pdf-tab-panel');
      await restored.locator('.note-pdf-annotations [data-annotation-id]').first().waitFor();
      const remembered = await page.evaluate(() => JSON.parse(localStorage.getItem('canvas:noteOpenTabs:v1'))
        .find(tab => tab?.source === 'database' && tab.name === 'Shared reading.PDF'));
      assert.deepEqual([remembered.path, remembered.id], [movedNote, shared]);
      await page.evaluate(native => {
        if (native) return window.pywebview.api.minimize();
        document.documentElement.dataset.desktopMinimized = '1';
        window.dispatchEvent(new Event('canvasdesktop:visibility'));
      }, native);
      await page.waitForFunction(() => document.documentElement.dataset.desktopMinimized === '1');
      await restored.locator('.note-pdf-scroll').waitFor({ state: 'detached' });
      console.log('Database PDF attachments passed (' + (native ? 'WebView2' : 'Edge') + ')');
      return;
    }
    async function checkNavigationMemory() {
      const chapter = navigation.getByRole('button', { name: 'Lab experiments' });
      const currentThumbnail = navigation.locator('[aria-current="page"] canvas');

      await tab.click();
      await pagesButton.click();
      await outlineButton.click();
      await filesButton.click();
      await pagesButton.click();
      await chapter.waitFor();
      if (!native) {
        await page.setViewportSize({ width: 530, height: 780 });
        await chapter.click();
        await navigation.waitFor({ state: 'hidden' });
        await page.setViewportSize({ width: 1260, height: 820 });
      }

      await open('Other.md');
      assert.equal(await navigation.isVisible(), false);
      await open('Plain.md');
      await openPlain();
      await waitForPdfTools();
      assert.equal(await pagesButton.getAttribute('aria-expanded'), 'false');
      await pagesButton.click();
      await currentThumbnail.waitFor();
      await tab.click();
      await chapter.waitFor();
      assert.equal(await outlineButton.getAttribute('aria-pressed'), 'true');
      await plainTab.click();
      await currentThumbnail.waitFor();
      assert.equal(await outlineButton.isVisible(), false);
      await plainTab.locator('.note-tab-close').click();
      await plainTab.waitFor({ state: 'detached' });
      await open('Plain.md');
      await openPlain();
      await waitForPdfTools();
      assert.equal(await pagesButton.getAttribute('aria-expanded'), 'false', 'a closed PDF tab starts with files when reopened');
      await tab.click();
      await chapter.waitFor();

      await page.evaluate(plainId => {
        const key = 'canvas:noteOpenTabs:v1', tabs = JSON.parse(localStorage.getItem(key));
        tabs.find(tab => tab?.id === plainId).pdfNavigation = { mode: 'pages', view: 'outline' };
        localStorage.setItem(key, JSON.stringify(tabs));
      }, plainId);
      await page.reload();
      await page.waitForFunction(() => window.__pdfTest?.state.initialized && __pdfTest.state.active);
      await chapter.waitFor();
      await plainTab.click();
      await currentThumbnail.waitFor();
      assert.equal(await outlineButton.isVisible(), false, 'a restored outline falls back when the PDF has no outline');
      await pagesButton.click();
      await tab.click();
      await chapter.waitFor();
      await plainTab.click();
      await waitForPdfTools();
      assert.equal(await pagesButton.getAttribute('aria-expanded'), 'false', 'closing Pages restores Files on the next visit');
      await tab.click();
      await chapter.waitFor();

      if (native) {
        await page.evaluate(() => { void window.pywebview.api.close_window(); }).catch(() => {});
        await Promise.race([exited, delay(10000)]);
        assert.notEqual(host.exitCode, null, 'the desktop instance exited');
        await browser.close().catch(() => {});
        await launch();
        const restoredPanel = page.locator('#note-pdf-tab-panel');
        await page.locator('#note-pdf-navigation .note-pdf-outline button').first().waitFor();
        assert.equal(await restoredPanel.locator('button[aria-controls="note-pdf-navigation"]').getAttribute('aria-expanded'), 'true');
        await page.evaluate(() => window.pywebview.api.minimize());
        await page.waitForFunction(() => document.documentElement.dataset.desktopMinimized === '1');
        assert.equal(await restoredPanel.locator('canvas').count(), 0);
      }
    }
    async function dragPdfText(span) {
      await span.waitFor();
      const { start, end } = await span.evaluate(node => {
        const text = node.firstChild;
        const caret = document.createRange();
        const position = offset => {
          caret.setStart(text, offset);
          caret.collapse(true);
          const rect = caret.getBoundingClientRect();
          return [rect.x + rect.width / 2, rect.y + rect.height / 2];
        };
        const between = (left, right, fraction) => left.map((value, axis) => value + (right[axis] - value) * fraction);
        return {
          start: between(position(0), position(1), .2),
          end: between(position(text.length - 1), position(text.length), .8),
        };
      });
      await page.mouse.move(...start);
      await page.mouse.down();
      try {
        await page.mouse.move(...end, { steps: 12 });
        return await page.evaluate(() => window.getSelection().toString());
      } finally {
        await page.mouse.up();
      }
    }
    assert.equal(await open('Lab.md'), true);
    assert.equal(await page.evaluate(() => Boolean(window.pdfjsLib)), false);
    const menu = page.locator('[data-role="note-context-menu"]');
    async function choosePdf() {
      await page.locator('[data-role="note-editor"] .cm-line').filter({ hasText: 'Before PDF' }).click({ button: 'right' });
      await menu.locator('[data-note-submenu="insert"]').hover();
      const event = page.waitForEvent('filechooser');
      await menu.locator('[data-note-command="insert:pdf-embed"]').click();
      return event;
    }
    await mode('source');
    const cancelled = await choosePdf();
    await cancelled.element().dispatchEvent('cancel');
    await menu.waitFor({ state: 'hidden' });
    assert.equal(fs.existsSync(path.join(notes, 'Lab.assets')), false);
    await mode('live');
    if (!native) {
      let received = false, resume;
      const pending = new Promise(resolve => { resume = resolve; });
      await page.route('**/api/note-pdf/import?*', async route => {
        received = true;
        await pending;
        await route.fulfill({ json: { id: '30000000-0000-4000-8000-000000000000', name: filename } }).catch(() => {});
      }, { times: 1 });
      const stale = await choosePdf();
      await stale.setFiles(fixture);
      try {
        await waitFor(() => received);
        assert.equal(await open('Other.md'), true);
      } finally { resume(); }
      assert.equal(fs.readFileSync(path.join(notes, 'Other.md'), 'utf8'), 'Other document\n');
      assert.equal(await open('Lab.md'), true);
      assert.equal(await block.count(), 0);
    }
    const chooser = await choosePdf();
    await chooser.setFiles(fixture);
    await block.locator('.note-pdf-page canvas').first().waitFor();
    await page.waitForFunction(value => document.querySelector('.note-pdf-page-label')?.textContent === '1 / ' + value, pageCount);
    const firstInlineText = block.locator('.note-pdf-page[data-page="1"] .note-pdf-text > span').first();
    assert.equal(await dragPdfText(firstInlineText), 'Circuit page 1', 'mouse selects text in the live Markdown PDF block');
    await block.locator('.note-pdf-selection path[d^="M"]').first().waitFor();
    assert.equal(await firstInlineText.evaluate(node => getComputedStyle(node, '::selection').backgroundColor),
      'rgba(0, 0, 0, 0)', 'CodeMirror does not paint a solid native selection over the PDF');
    const source = await waitFor(() => {
      const value = fs.readFileSync(path.join(notes, 'Lab.md'), 'utf8');
      return value.includes('pdf-embed') && value;
    });
    const id = /pdf-embed ([0-9a-f-]+)/.exec(source)[1];
    assert.deepEqual(fs.readFileSync(path.join(notes, 'Lab.assets', 'pdf', id, filename)), pdf);
    const handle = block.locator('.note-html-resize');
    await handle.scrollIntoViewIfNeeded();
    const grip = await handle.boundingBox();
    const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 66, { steps: 4 });
    await page.mouse.up();
    await waitFor(() => fs.readFileSync(path.join(notes, 'Lab.md'), 'utf8').includes('autox414'));
    await page.keyboard.press('Control+z');
    await waitFor(() => fs.readFileSync(path.join(notes, 'Lab.md'), 'utf8') === source);

    const appUrl = new URL(page.url()).origin;
    const relative = (name, asset = id) => new URLSearchParams({ note: name, id: asset });
    const range = await fetch(appUrl + '/api/note-pdf/file?' + relative('Lab.md'), { headers: { Range: 'bytes=10-25' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), 'bytes 10-25/' + pdf.length);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), pdf.subarray(10, 26));
    assert.equal((await fetch(appUrl + '/api/note-pdf?' + relative('Other.md'))).status, 404);
    assert.equal((await fetch(appUrl + '/api/note-pdf?' + relative('../Lab.md'))).status, 403);
    const importQuery = new URLSearchParams({ note: 'Lab.md', name: 'Broken.pdf', revision: 'old' });
    const upload = body => fetch(appUrl + '/api/note-pdf/import?' + importQuery, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body });
    assert.equal((await upload('Invalid PDF')).status, 400);
    assert.equal((await upload(pdf)).status, 409);
    const tooLarge = await new Promise((resolve, reject) => {
      const request = http.request(appUrl + '/api/note-pdf/import?' + importQuery, {
        method: 'POST', headers: { 'Content-Type': 'application/pdf', 'Content-Length': 100 * 1024 * 1024 + 1 },
      }, response => { response.resume(); resolve(response.statusCode); });
      request.on('error', reject);
      request.end();
    });
    assert.equal(tooLarge, 413);
    const encodedFile = path.join(notes, 'Lab.assets', 'pdf', id, filename);
    await block.getByRole('button', { name: 'Remove PDF block' }).click();
    await block.waitFor({ state: 'detached' });
    assert.equal(fs.existsSync(encodedFile), true);
    await page.keyboard.press('Control+z');
    await block.locator('.note-pdf-page canvas').first().waitFor();

    await block.locator('.note-pdf-scroll').evaluate(node => { node.scrollTop = 1800; });
    await page.waitForFunction(() => !document.querySelector('.note-pdf-page-label').textContent.startsWith('1 '));
    const inlinePage = (await block.locator('.note-pdf-page-label').textContent()).split(' ')[0];
    await block.getByRole('button', { name: 'Open in new tab' }).click();
    await panel.waitFor();
    await page.waitForFunction(value => document.querySelector('.note-pdf-page-input')?.value === value, inlinePage);
    await tree.evaluate(node => { node.scrollTop = 350; });
    const treeScroll = await tree.evaluate(node => node.scrollTop);
    assert.ok(treeScroll > 0);
    await panel.getByRole('button', { name: 'Pages', exact: true }).click();
    await navigation.getByRole('button', { name: 'Outline' }).waitFor();
    assert.equal(await tree.isVisible(), false);
    await navigation.getByRole('button', { name: 'Outline' }).click();
    await navigation.getByRole('button', { name: 'Lab experiments' }).click();
    await page.waitForFunction(() => document.querySelector('.note-pdf-page-input')?.value === '8');
    await navigation.getByRole('button', { name: 'Thumbnails' }).click();
    await navigation.locator('[aria-current="page"] canvas').waitFor();
    assert.equal(await navigation.locator('[aria-current="page"]').getAttribute('data-page'), '8');
    const thumbs = navigation.locator('.note-pdf-thumbnails');
    const previewPages = [25, 50, 75, 100];
    for (const number of previewPages) {
      await thumbs.evaluate((node, number) => { node.scrollTop = (number - 1) * 136; }, number);
      await page.waitForFunction(number => {
        const intents = window.__pdfTestPages?.get(number)?.deref()?._intentStates;
        return intents?.size && Array.from(intents.values()).every(intent => intent.operatorList.lastChunk && !intent.renderTasks.size);
      }, number);
    }
    await navigation.getByRole('button', { name: 'Files' }).click();
    const retainedPreviews = await page.evaluate(numbers => numbers.filter(number =>
      window.__pdfTestPages.get(number).deref()?._intentStates.size), previewPages);
    assert.deepEqual(retainedPreviews, [], 'offscreen thumbnail pages release their PDF.js drawing data');
    assert.equal(await tree.evaluate(node => node.scrollTop), treeScroll);
    if (!native) {
      await page.setViewportSize({ width: 530, height: 780 });
      await panel.getByRole('button', { name: 'Pages', exact: true }).click();
      await navigation.getByRole('button', { name: 'Files' }).click();
      assert.equal(await page.locator('.note-workspace').evaluate(node => node.classList.contains('tree-overlay-open')), true);
      assert.equal(await tree.isVisible(), true);
      await page.keyboard.press('Escape');
      await page.setViewportSize({ width: 1260, height: 820 });
    }

    if (navigationOnly) {
      await checkNavigationMemory();
      console.log('Note PDF navigation memory passed (' + (native ? 'WebView2' : 'Edge') + ')');
      return;
    }

    await stage.evaluate(node => {
      window.__mismatchedPdfCanvases = [];
      window.__observePdfCanvases = new MutationObserver(changes => {
        for (const change of changes) for (const add of change.addedNodes) {
          if (add.tagName !== 'CANVAS' || !add.isConnected || !add.width) continue;
          const page = add.parentElement;
          if (Math.abs(add.height / add.width - page.offsetHeight / page.offsetWidth) > .02) {
            window.__mismatchedPdfCanvases.push(page.dataset.page);
          }
        }
      });
      window.__observePdfCanvases.observe(node, { childList: true, subtree: true });
    });
    await pageNumber.fill('4');
    await pageNumber.press('Enter');
    await page.waitForFunction(() => document.querySelector('.note-pdf-page-input')?.value === '4');
    assert.deepEqual(await stage.evaluate(node => [document.activeElement === node, getComputedStyle(node).outlineStyle]),
      [true, 'none'], 'the PDF tab reader receives keyboard focus without drawing a frame');
    const sameReader = await stage.elementHandle();
    await page.evaluate(() => __pdfTest.state.documentCache.delete('Other.md'));
    const otherNote = url => url.pathname === '/api/note' && url.searchParams.get('path') === 'Other.md';
    let releaseRead;
    const heldRead = new Promise(resolve => { releaseRead = resolve; });
    const otherRequested = page.waitForRequest(request => otherNote(new URL(request.url())));
    await page.route(otherNote, async route => {
      await heldRead;
      await route.fulfill({ status: 503, json: { error: 'Isolated Markdown read failure' } });
    });
    try {
      const opening = open('Other.md');
      await otherRequested;
      await page.waitForFunction(() => __pdfTest.state.openingPath === 'Other.md');
      await page.evaluate(() => window.dispatchEvent(new Event('canvasdesktop:visibility')));
      assert.equal(await sameReader.evaluate(node => node.isConnected && node.getClientRects().length > 0), true,
        'a visibility notice preserves the active reader while Markdown is pending');
      releaseRead();
      assert.equal(await opening, false);
      assert.equal(await sameReader.evaluate(node => node.isConnected), true, 'a failed switch keeps the same PDF reader');
      assert.equal(await pageNumber.inputValue(), '4', 'a failed switch preserves the PDF page');
    } finally {
      releaseRead();
      await page.unroute(otherNote);
      await sameReader.dispose();
    }
    const width = await panel.locator('.note-pdf-page[data-page="4"]').evaluate(node => node.offsetWidth);
    await panel.getByRole('button', { name: 'Zoom in' }).click();
    await page.waitForFunction(value => document.querySelector('#note-pdf-tab-panel .note-pdf-page[data-page="4"]')?.offsetWidth > value, width);
    await panel.getByRole('button', { name: 'Fit width' }).click();
    await panel.locator('.note-pdf-page[data-page="4"] .note-pdf-text > span').first().waitFor();
    assert.deepEqual(await page.evaluate(() => {
      window.__observePdfCanvases.disconnect();
      return window.__mismatchedPdfCanvases;
    }), [], 'mixed-size pages rasterize only into corrected geometry');
    const annotations = panel.getByRole('toolbar', { name: 'PDF annotation tools' });
    const tool = name => annotations.getByRole('button', { name, exact: true });
    const thickness = annotations.getByRole('slider', { name: 'Stroke width' });
    const removeAnnotation = tool('Delete selected annotation');
    const geometry = () => stage.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    });
    const readingGeometry = await geometry();
    assert.equal(await thickness.isVisible(), true);
    assert.equal(await thickness.isDisabled(), true);
    assert.equal(await removeAnnotation.isVisible(), true);
    assert.equal(await removeAnnotation.isDisabled(), true);
    assert.equal(await tool('Pen').locator('svg').count(), 1);
    const goTo = async number => {
      await pageNumber.fill(String(number));
      await pageNumber.press('Enter');
      await page.waitForFunction(value => document.querySelector('.note-pdf-page-input')?.value === String(value), number);
    };
    const sheet = number => panel.locator('.note-pdf-page[data-page="' + number + '"]');
    const rotatedText = sheet(4).locator('.note-pdf-text > span').first();
    assert.equal(await dragPdfText(rotatedText), 'Circuit page 4', 'mouse selects actual PDF text in reading mode');
    assert.equal(await rotatedText.evaluate(node => getComputedStyle(node).cursor), 'text');
    const selectionMark = sheet(4).locator('.note-pdf-selection path[d^="M"]');
    await selectionMark.waitFor();
    assert.equal(await selectionMark.evaluate(node => getComputedStyle(node).fill), 'rgba(87, 151, 208, 0.48)');
    assert.equal(await sheet(4).evaluate(node => {
      const { left, top } = node.getBoundingClientRect();
      return getComputedStyle(document.elementFromPoint(left + 10, top + 10)).cursor;
    }), 'default', 'blank paper has the arrow cursor');
    async function brush(name, number, from, to = from) {
      const button = tool(name);
      if (await button.getAttribute('aria-pressed') !== 'true') await button.click();
      assert.deepEqual(await geometry(), readingGeometry, 'switching annotation tools preserves the reading area');
      const vector = sheet(number).locator('.note-pdf-annotations > svg');
      await vector.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const box = await vector.boundingBox();
      const visible = await stage.boundingBox();
      assert.ok(from[1] + box.y >= visible.y && to[1] + box.y <= visible.y + visible.height, name + ' fits the viewport on page ' + number);
      await page.mouse.move(box.x + from[0], box.y + from[1]);
      await page.mouse.down();
      await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 4 });
      await page.mouse.up();
    }
    await panel.getByRole('button', { name: 'Annotate', exact: true }).click();
    await waitFor(() => tool('Pen').isEnabled());
    assert.deepEqual(await geometry(), readingGeometry, 'entering annotation mode preserves the reading area');
    const metadata = await (await fetch(appUrl + '/api/note-pdf?' + relative('Lab.md'))).json();
    const params = relative('Lab.md');
    params.set('assetRevision', metadata.assetRevision);
    const api = appUrl + '/api/note-pdf/annotations';
    const savedSnapshot = async () => {
      const response = await fetch(api + '?' + params);
      assert.equal(response.status, 200, 'reading persisted annotations');
      return response.json();
    };
    const savedMarks = async () => (await savedSnapshot()).annotations;
    for (const name of ['Highlight text', 'Underline']) {
      await tool(name).click();
      if (name === 'Underline') assert.equal(await dragPdfText(rotatedText), 'Circuit page 4', 'tool-first drag selects the text');
      const mark = await waitFor(async () => (await savedMarks()).find(mark => mark.kind === (name === 'Underline' ? 'underline' : 'highlight')), name);
      assert.equal(mark.text, 'Circuit page 4');
      const [, , end, start] = mark.quads[0];
      assert.ok(Math.abs(end[1] - start[1]) < .1 && end[0] - start[0] > 50,
        name + ' follows the text direction in PDF space: ' + JSON.stringify(mark.quads[0]));
    }
    let formulaHighlight, formulaUnderlineX;
    for (const [name, kind] of [['Highlight text', 'highlight'], ['Underline', 'underline']]) {
      await tool('Select annotations').click();
      await sheet(4).locator('.note-pdf-text').evaluate(layer => {
        const nodes = [...layer.querySelectorAll('span')];
        const start = nodes.find(node => node.textContent.startsWith('alpha')).firstChild;
        const end = nodes.find(node => node.textContent === 'second row').firstChild;
        const range = document.createRange();
        range.setStart(start, 1); range.setEnd(end, end.length - 1);
        const selection = window.getSelection();
        selection.removeAllRanges(); selection.addRange(range);
      });
      assert.equal((await selectionMark.getAttribute('d')).match(/M/g).length, 2, 'blue selection is grouped by line');
      await tool(name).click();
      const mark = await waitFor(async () => (await savedMarks()).find(mark => mark.kind === kind && mark.text.startsWith('lpha')), name + ' with inline math');
      assert.ok(mark.text.endsWith('second ro') && mark.quads.length >= 4, 'partial words and formula fragments survive saving');
      const path = sheet(4).locator('.note-pdf-text-marks [data-annotation-id="' + mark.id + '"] > path');
      assert.match(await path.getAttribute('d'), /^M[^M]+M[^M]+$/, 'one path with two separate text lines');
      if (kind === 'highlight') {
        const bands = (await path.getAttribute('d')).split('M').slice(1).map(fragment => fragment.match(/-?[\d.]+/g).map(Number));
        assert.ok(bands[0][6] > bands[1][0], 'rotated highlight bands leave a gap');
        assert.equal(await path.evaluate(node => getComputedStyle(node.closest('.note-pdf-text-marks')).mixBlendMode), 'multiply');
        const [x, y, , , oppositeX, oppositeY] = bands[0];
        formulaHighlight = { id: mark.id, center: [(x + oppositeX) / 2, (y + oppositeY) / 2], band: [x, oppositeX] };
      } else {
        assert.equal(await path.getAttribute('fill'), 'none');
        formulaUnderlineX = Number((await path.getAttribute('d')).match(/-?[\d.]+/)[0]);
      }
    }
    await tool('Select annotations').click();
    const paper = await sheet(4).boundingBox();
    const [markX, markY] = formulaHighlight.center;
    await page.mouse.click(paper.x + markX, paper.y + markY);
    assert.equal(await removeAnnotation.isEnabled(), true, 'the blended highlight remains selectable');
    await brush('Eraser', 4, formulaHighlight.center);
    await waitFor(async () => !(await savedMarks()).some(mark => mark.id === formulaHighlight.id), 'erasing the blended highlight');
    for (const [name, kind] of [['Highlight text', 'highlight'], ['Underline', 'underline']]) {
      await tool('Select annotations').click();
      await sheet(4).locator('.note-pdf-text').evaluate(layer => {
        const exponent = [...layer.querySelectorAll('span')].find(node => node.textContent.trim() === '2');
        const range = document.createRange();
        range.selectNodeContents(exponent);
        const selection = window.getSelection();
        selection.removeAllRanges(); selection.addRange(range);
      });
      await tool(name).click();
      const short = await waitFor(async () => (await savedMarks()).find(mark => mark.kind === kind && mark.text.trim() === '2'), name + ' for one glyph');
      const path = sheet(4).locator('.note-pdf-text-marks [data-annotation-id="' + short.id + '"] > path');
      const coords = (await path.getAttribute('d')).match(/-?[\d.]+/g).map(Number);
      if (kind === 'highlight') {
        assert.deepEqual([coords[0], coords[4]], formulaHighlight.band, 'one glyph and a multiline selection share the same band');
      } else {
        assert.deepEqual([coords[0], coords[2]], [formulaUnderlineX, formulaUnderlineX], 'one glyph and a multiline selection share the same underline');
      }
    }
    await brush('Pen', 4, [110, 145], [180, 175]);
    await brush('Highlighter', 4, [200, 145], [260, 163]);
    await brush('Box', 4, [105, 210], [195, 280]);
    const boxMark = await waitFor(async () => (await savedMarks()).find(mark => mark.kind === 'box'), 'rotated-page box');
    assert.ok(boxMark.quad.every(([x, y]) => x >= 40 && x <= 690 && y >= 20 && y <= 365), 'crop-box PDF coordinates');
    const paperBounds = await sheet(4).boundingBox();
    const viewBounds = await stage.boundingBox();
    const noteY = Math.min(paperBounds.height, viewBounds.y + viewBounds.height - paperBounds.y) - 18;
    await brush('Sticky note', 4, [275, noteY]);
    const popupBounds = await sheet(4).locator('.note-pdf-sticky').boundingBox();
    assert.ok(popupBounds.y >= viewBounds.y && popupBounds.y + popupBounds.height <= viewBounds.y + viewBounds.height,
      'sticky note by the lower edge fits the reading viewport');
    const stickyCard = sheet(4).locator('.note-pdf-sticky');
    const stickyInput = sheet(4).getByRole('textbox', { name: 'Sticky note text' });
    const stickyId = await stickyCard.getAttribute('data-annotation-id');
    const stickyPin = sheet(4).locator('.note-pdf-sticky-pin[data-annotation-id="' + stickyId + '"]');
    const persistedSticky = async () => (await savedMarks()).find(mark => mark.id === stickyId);
    const cardRect = () => stickyCard.evaluate(node => ['left', 'top', 'width', 'height'].map(key => parseInt(node.style[key], 10)));
    const textOverflow = () => stickyInput.evaluate(node => ({
      width: node.scrollWidth - node.clientWidth, height: node.scrollHeight - node.clientHeight,
    }));
    async function resizeSticky(edge, dx, dy, cancel = false) {
      const grip = stickyCard.locator('[data-edge="' + edge + '"]');
      await grip.waitFor();
      const { x, y, width, height } = await grip.boundingBox();
      const startX = x + width / 2, startY = y + height / 2;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      try {
        await page.mouse.move(startX + dx, startY + dy, { steps: 8 });
        await grip.evaluate(() => new Promise(requestAnimationFrame));
        if (cancel) await page.keyboard.press('Escape');
      } finally { await page.mouse.up(); }
    }
    await tool('Select annotations').click();
    for (const button of ['left', 'right']) {
      await stickyInput.focus();
      assert.equal(await stickyInput.evaluate(node => getComputedStyle(node).outlineStyle), 'none');
      assert.ok(await stickyPin.evaluate(node => node.classList.contains('is-selected')));
      await page.mouse.click(paperBounds.x + 20, paperBounds.y + 20, { button });
      assert.equal(await removeAnnotation.isDisabled(), true, button + ' click clears the selected annotation');
      assert.ok(!(await stickyPin.evaluate(node => node.classList.contains('is-selected'))));
      assert.equal(await stickyPin.getAttribute('aria-expanded'), 'true', 'deselecting leaves the sticky note open');
      assert.ok(await stickyInput.evaluate(node => document.activeElement !== node));
    }
    assert.equal(await stickyCard.locator('.note-pdf-sticky-resize:visible').count(), 8);
    const defaultCard = await cardRect();
    const pinBeforeResize = await stickyPin.boundingBox();
    await resizeSticky('se', -115, -95);
    const smallEmpty = await waitFor(async () => (await persistedSticky())?.cardBox, 'saving the empty sticky size');
    assert.equal(smallEmpty.width, 120);
    assert.equal(smallEmpty.height, 60);
    assert.deepEqual((await cardRect()).slice(0, 2), defaultCard.slice(0, 2), 'southeast drag keeps the opposite corner');
    await tool('Undo annotation').click();
    await waitFor(async () => !(await persistedSticky())?.cardBox, 'undoing the empty sticky resize');
    assert.deepEqual(await cardRect(), defaultCard);
    await stickyInput.fill('第一行\n' + '便签会根据拖动后的宽度自动换行。'.repeat(9));
    const wideCard = await cardRect();
    await resizeSticky('w', 78, 0);
    const resizedCard = await waitFor(async () => (await persistedSticky())?.cardBox, 'saving a text-constrained resize');
    const narrowCard = await cardRect();
    assert.ok(narrowCard[2] < wideCard[2] && narrowCard[3] > wideCard[3], 'narrowing wraps text and increases height');
    assert.equal(narrowCard[0] + narrowCard[2], wideCard[0] + wideCard[2], 'west drag keeps the right edge');
    const overflow = await textOverflow();
    assert.ok(overflow.height <= 1 && overflow.width <= 1,
      'resizing leaves enough room for wrapped text: ' + JSON.stringify({ wideCard, narrowCard, overflow }));
    const resizedBounds = await stickyCard.boundingBox();
    assert.ok(resizedBounds.y >= Math.max(paperBounds.y, viewBounds.y) && resizedBounds.y + resizedBounds.height <=
      Math.min(paperBounds.y + paperBounds.height, viewBounds.y + viewBounds.height), 'auto-growth stays within visible paper');
    assert.deepEqual(await stickyPin.boundingBox(), pinBeforeResize, 'resizing keeps the pin at its PDF location');
    await resizeSticky('n', 0, narrowCard[3] - 50);
    assert.deepEqual(await cardRect(), narrowCard, 'shrinking stops at the text height');
    await resizeSticky('e', 40, 0, true);
    assert.deepEqual(await cardRect(), narrowCard, 'Escape restores the card geometry');
    assert.equal(await tool('Select annotations').getAttribute('aria-pressed'), 'true');
    await tool('Undo annotation').click();
    await waitFor(async () => !(await persistedSticky())?.cardBox, 'undoing the wrapped sticky resize');
    assert.deepEqual(await cardRect(), wideCard);
    await tool('Redo annotation').click();
    await waitFor(async () => (await persistedSticky())?.cardBox?.width === resizedCard.width, 'redoing the wrapped sticky resize');
    assert.deepEqual(await cardRect(), narrowCard);
    await stickyInput.fill('旋转页便签');
    await sheet(4).getByRole('button', { name: 'Close note' }).click();
    const sticky = await waitFor(async () => (await savedMarks()).find(mark => mark.text === '旋转页便签'), 'sticky note');
    if (!native) {
      await tool('Sticky note').click();
      await page.setViewportSize({ width: 530, height: 650 });
      await goTo(4);
      await sheet(4).getByRole('button', { name: 'Open sticky note' }).click();
      const popup = await sheet(4).locator('.note-pdf-sticky').boundingBox();
      const view = await stage.boundingBox();
      assert.ok(popup.x >= view.x && popup.x + popup.width <= view.x + view.width, 'sticky note fits the narrow reading viewport');
      await sheet(4).getByRole('button', { name: 'Close note' }).click();
      await page.setViewportSize({ width: 1260, height: 820 });
      await goTo(4);
    }
    await brush('Eraser', 4, [145, 210]);
    await waitFor(async () => !(await savedMarks()).some(mark => mark.id === boxMark.id), 'erasing the box');
    await tool('Undo annotation').click();
    await waitFor(async () => (await savedMarks()).some(mark => mark.id === boxMark.id), 'undo');
    await tool('Redo annotation').click();
    await waitFor(async () => !(await savedMarks()).some(mark => mark.id === boxMark.id), 'redo');
    await tool('Undo annotation').click();
    await tool('Eraser').click();
    await sheet(4).getByRole('button', { name: 'Open sticky note' }).click();
    const color = annotations.getByRole('combobox', { name: 'Annotation color' });
    await color.click();
    const palette = page.getByRole('listbox', { name: 'Annotation color' });
    await palette.waitFor();
    const green = palette.getByRole('option', { name: 'Green', exact: true });
    assert.equal(await green.evaluate(node => getComputedStyle(node, '::before').backgroundColor), 'rgb(58, 166, 110)');
    if (process.env.RELATUM_ARTIFACT_DIR && !native) {
      await page.screenshot({ path: path.join(process.env.RELATUM_ARTIFACT_DIR, 'note-pdf-toolbar.png'), scale: 'css' });
    }
    await color.press('Escape');
    await palette.waitFor({ state: 'detached' });
    assert.equal(await color.getAttribute('aria-expanded'), 'false');
    await color.click();
    await green.click();
    await waitFor(async () => (await savedMarks()).some(mark => mark.id === sticky.id && mark.color === '#3aa66e'), 'sticky note color');
    await removeAnnotation.click();
    await page.getByText('Annotation deleted. Undo is available.', { exact: true }).waitFor();
    await waitFor(async () => !(await savedMarks()).some(mark => mark.id === sticky.id), 'removing the selected sticky note');
    assert.equal(await removeAnnotation.isDisabled(), true);
    await tool('Undo annotation').click();
    await waitFor(async () => (await savedMarks()).some(mark => mark.id === sticky.id), 'undo the deletion');
    assert.deepEqual(await geometry(), readingGeometry, 'saving and deleting annotations preserve reading geometry');
    const polygon = sheet(4).locator('[data-annotation-id="' + boxMark.id + '"] polygon');
    const position = () => polygon.evaluate(node => {
      const { width, height } = node.ownerSVGElement.viewBox.baseVal;
      const points = node.getAttribute('points').split(' ').map(pair => pair.split(',').map(Number));
      return { width, ratios: points.flatMap(([x, y]) => [x / width, y / height]) };
    });
    const beforeZoom = await position();
    await panel.getByRole('button', { name: 'Zoom in' }).click();
    const afterZoom = await waitFor(async () => {
      const projection = await position();
      return projection.width > beforeZoom.width && projection;
    });
    afterZoom.ratios.forEach((value, index) => assert.ok(Math.abs(value - beforeZoom.ratios[index]) < 0.001));
    const yRail = panel.getByRole('scrollbar', { name: 'Scroll vertically' });
    await yRail.waitFor();
    assert.equal(await stage.evaluate(node => getComputedStyle(node).scrollbarWidth), 'none');
    assert.equal(await stage.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(255, 255, 255)');
    await page.evaluate(() => { document.body.dataset.startTheme = 'dark'; });
    assert.notEqual(await stage.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(255, 255, 255)');
    await page.evaluate(() => { document.body.dataset.startTheme = 'light'; });
    const track = await yRail.boundingBox();
    await page.mouse.move(track.x + 6, track.y + 18);
    await page.mouse.down();
    await page.mouse.move(track.x + 6, track.y + track.height * .67, { steps: 5 });
    await page.mouse.up();
    await waitFor(async () => Number(await pageNumber.inputValue()) > 40);
    await yRail.press('Home');
    await waitFor(async () => (await pageNumber.inputValue()) === '1');
    await panel.getByRole('button', { name: 'Fit width' }).click();
    await brush('Pen', 1, [90, 145], [155, 165]);
    await waitFor(async () => (await savedMarks()).some(mark => mark.kind === 'pen' && mark.page === 1), 'first-page pen stroke');
    await goTo(8);
    assert.equal(await sheet(8).locator('.note-pdf-text > span').count(), 0, 'page without a text layer');
    await brush('Box', 8, [80, 110], [125, 145]);
    await waitFor(async () => (await savedMarks()).some(mark => mark.page === 8), 'box on the page without text');

    // A separate writer advances the saved revision while the PDF is open.
    const snapshot = await savedSnapshot();
    const remote = { ...sticky, id: randomUUID(), page: 7, point: [50, 50], text: 'Second writer' };
    const response = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Lab.md', id, assetRevision: metadata.assetRevision, pdfHash: snapshot.pdfHash,
        revision: snapshot.revision, upsert: [remote], remove: [] }) });
    assert.equal(response.status, 200);
    await brush('Pen', 8, [175, 115], [230, 140]);
    await panel.getByText('Annotations changed in another window.', { exact: false }).waitFor();
    await panel.getByRole('button', { name: 'Reload', exact: true }).click();
    const conflict = page.getByRole('dialog', { name: 'Reload PDF annotations' });
    await conflict.getByRole('button', { name: 'Cancel' }).click();
    await panel.getByRole('button', { name: 'Reload', exact: true }).click();
    await conflict.getByRole('button', { name: 'Reload', exact: true }).click();
    await waitFor(() => tool('Pen').isEnabled());
    assert.ok((await savedMarks()).some(mark => mark.id === remote.id));
    const countBeforeRetry = (await savedMarks()).length;
    await page.route('**/api/note-pdf/annotations', route => route.fulfill({
      status: 500, json: { code: 'annotation_io', error: 'Test write failure' },
    }), { times: 1 });
    await brush('Highlighter', 8, [180, 155], [225, 176]);
    await panel.getByText('Unable to save or read annotations.').waitFor();
    assert.deepEqual(await geometry(), readingGeometry, 'save failure is displayed without shifting the paper');
    assert.equal((await savedMarks()).length, countBeforeRetry);
    await panel.getByRole('button', { name: 'Retry', exact: true }).click();
    await waitFor(async () => (await savedMarks()).length === countBeforeRetry + 1, 'saving on retry');

    await page.route('**/api/note-pdf/annotations', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.abort();
    }, { times: 1 });
    await brush('Pen', 8, [128, 160], [156, 183]);
    await panel.getByText('Unable to save or read annotations.').waitFor();
    assert.equal((await savedMarks()).length, countBeforeRetry + 2, 'server committed before response was lost');
    await brush('Box', 8, [154, 210], [182, 240]);
    await panel.getByRole('button', { name: 'Retry', exact: true }).click();
    await waitFor(async () => (await savedMarks()).length === countBeforeRetry + 3, 'replaying the committed write before sending newer edits');

    await panel.getByRole('button', { name: 'Annotate', exact: true }).click();
    await panel.getByRole('button', { name: 'Fit width' }).click();
    await page.keyboard.press('Control+f');
    assert.deepEqual(await geometry(), readingGeometry, 'finding text does not shift the paper');
    await panel.getByRole('searchbox').fill('Circuit page 11');
    await panel.locator('.note-pdf-match span').first().waitFor();
    assert.equal(await pageNumber.inputValue(), '11');
    assert.ok(await panel.locator('.note-pdf-page').count() < 8);
    await panel.getByRole('searchbox').press('Escape');

    await open('Other.md');
    assert.equal(await stage.count(), 0);
    assert.equal(await navigation.isVisible(), false);
    await tab.click();
    await page.waitForFunction(() => document.querySelector('.note-pdf-page-input')?.value === '11');
    await open('Lab.md');
    await mode('reading');
    await block.getByRole('button', { name: 'Open in new tab' }).waitFor();
    await block.locator('.note-pdf-scroll').evaluate(node => { node.scrollTop = 0; });
    await block.locator('.note-pdf-page[data-page="1"] .note-pdf-annotations [data-annotation-id]').first().waitFor();
    assert.equal(await dragPdfText(block.locator('.note-pdf-page[data-page="1"] .note-pdf-text > span').first()),
      'Circuit page 1', 'mouse selects text in the read-only Markdown PDF block');
    assert.equal(await block.getByRole('button', { name: 'Remove PDF block' }).count(), 0);
    await block.getByRole('button', { name: 'Open in new tab' }).click();
    assert.equal(await tab.count(), 1);
    assert.equal(await page.evaluate(value => {
      const output = document.createElement('div');
      window.RelatumNoteLiveEditor.renderMarkdown(output, value, 'Lab.md', { print: true });
      return output.querySelector('.note-pdf-embed-print')?.textContent;
    }, source), 'PDF attachment');

    const moved = await page.evaluate(async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        if (await __pdfTest.movePath('Lab.md', 'Moved.md', true)) return { ok: true };
        if (!['move_changed', 'statistics_incomplete'].includes(__pdfTest.state.lastMoveCode)) break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      return { ok: false, code: __pdfTest.state.lastMoveCode, error: __pdfTest.state.lastMoveError };
    });
    assert.equal(moved.ok, true, JSON.stringify(moved));
    assert.equal((await fetch(appUrl + '/api/note-pdf?' + relative('Moved.md'))).status, 200);
    assert.equal((await fetch(appUrl + '/api/note-pdf?' + relative('Lab.md'))).status, 404);
    const movedDirectory = path.join(notes, 'Moved.assets', 'pdf', id);
    assert.ok(fs.existsSync(path.join(movedDirectory, 'annotations.json')));
    assert.deepEqual(fs.readFileSync(path.join(movedDirectory, filename)), pdf);
    await tab.waitFor();
    await panel.locator('canvas').first().waitFor();
    await page.reload();
    await page.waitForFunction(() => window.__pdfTest?.state.initialized && __pdfTest.state.active);
    await tab.click();
    await goTo(4);
    await stickyPin.click();
    assert.deepEqual((await cardRect()).slice(2), [resizedCard.width, resizedCard.height], 'sticky size survives reloading the workspace');
    assert.equal(await stickyInput.inputValue(), '旋转页便签');
    if (native) {
      assert.equal(await open('Cleanup.md'), true);
      const row = page.locator('[data-role="note-tree"] [data-path="Cleanup.md"] > .note-tree-row');
      await tree.evaluate(node => { node.scrollTop = 0; });
      for (let offset = 0; offset < 5 && !await row.count(); offset++) {
        await tree.evaluate(node => { node.scrollTop += Math.max(100, node.clientHeight * .8); });
        await delay(100);
      }
      const selectCleanup = async () => {
        await row.click({ button: 'right' });
        await menu.locator('[data-note-action="cleanup-unused-pdf"]').click();
      };
      const dialog = page.getByRole('dialog', { name: 'Clean up unused PDF' });
      await selectCleanup();
      await dialog.getByText('Marked.pdf', { exact: false }).waitFor();
      await dialog.getByText('Annotated', { exact: true }).waitFor();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      assert.ok(fs.existsSync(path.join(cleanupRoot, annotatedOrphan)));
      await selectCleanup();
      await dialog.getByText('Plain.pdf').waitFor();
      fs.writeFileSync(path.join(notes, 'Other.md'), 'New reference to ' + referencedLater + '\n');
      await dialog.getByRole('button', { name: 'Move to Recycle Bin' }).click();
      await dialog.getByText('Marked.pdf', { exact: false }).waitFor();
      assert.equal(await dialog.getByText('Plain.pdf').count(), 0);
      await dialog.getByRole('button', { name: 'Move to Recycle Bin' }).click();
      await waitFor(() => fs.existsSync(path.join(recycled, annotatedOrphan, 'annotations.json')));
      assert.ok(fs.existsSync(path.join(cleanupRoot, referencedLater, 'Plain.pdf')));
    } else {
      assert.equal(await open('Failed.md'), true);
      const damaged = page.locator('[data-pdf-embed-id="' + failedId + '"]:visible');
      const missing = page.locator('[data-pdf-embed-id="20000000-0000-4000-8000-000000000000"]:visible');
      await damaged.scrollIntoViewIfNeeded();
      await damaged.getByText('The PDF file is damaged or invalid', { exact: true }).waitFor();
      await missing.scrollIntoViewIfNeeded();
      await missing.getByText('PDF attachment not found', { exact: true }).waitFor();
    }
    if (!notesOnly && !native) {
      const canvasPage = await browser.newPage({ viewport: { width: 1260, height: 820 }, reducedMotion: 'reduce' });
      try {
        await canvasPage.goto(appUrl + '/editor.html?file=' + encodeURIComponent(canvasPath));
        await checkCanvasPdf(canvasPage);
      } finally { await canvasPage.close(); }
    }
    await checkNavigationMemory();
    console.log('Note PDF embeds passed (' + (native ? 'WebView2' : 'Edge') + (notesOnly ? ', notes-only' : '') + ')');
  } catch (error) {
    console.error(logs.slice(-5800));
    if (page) console.error('Visible PDF states:', await page.locator('.note-pdf-message').allTextContents().catch(() => []));
    throw error;
  } finally {
    if (native && page) {
      await page.evaluate(() => { void window.pywebview?.api?.close_window(); }).catch(() => {});
      await Promise.race([exited, delay(2500)]);
    }
    await browser?.close().catch(() => {});
    for (const filename of saveFiles) fs.rmSync(filename, { force: true });
    if (host.exitCode === null) {
      host.kill();
      await Promise.race([exited, delay(2000)]);
    }
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('relatum-note-pdf-embed-'));
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); }
    catch (error) { if (!native) throw error; }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
