import { loadPdfLibrary, openPdfDocument, pdfPageAt, pdfScrollAnchor, pdfAnchorScrollTop } from './pdf-runtime.js';

const PDF_ENDPOINT = '/api/canvas-reader/pdf';
const PAGE_GAP = 8;
const PAGE_INSET = 16;

export function mountPdfPreview(body, { path, asset, resume, isResizing, onAssetChanged }) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const location = new URLSearchParams({ path, asset });
  const stack = document.createElement('div');
  stack.className = 'attach-pdf-window';
  const pages = new Map(), ratios = new Map();
  let firstRatio, pageWidth = 0, viewHeight = 0, dpr = 0;
  let offsets = [], heights = [], anchor = null, dirty = true;
  let loadingTask, pdf, assetRevision, frame = 0, job = null, checking = false, opening = false;
  const alive = () => !signal.aborted && body.isConnected;
  const copy = (zh, en) => document.documentElement.lang === 'en' ? en : zh;

  function position() {
    const current = body.clientHeight && offsets.length
      ? pdfScrollAnchor(offsets, heights, body.scrollTop, PAGE_GAP) : anchor;
    return current && assetRevision ? { ...current, assetRevision } : null;
  }

  function schedule() {
    if (!frame && pdf && alive()) frame = requestAnimationFrame(paint);
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
  observer?.observe(body);
  body.addEventListener('scroll', schedule, { passive: true, signal });
  window.addEventListener('resize', schedule, { signal });

  function clearPage(item) {
    item.generation++;
    item.render?.cancel();
    item.render = null;
    item.page?.cleanup();
    item.page = null;
    if (item.canvas) item.canvas.width = item.canvas.height = 0;
    item.canvas = null;
    item.failed = false;
    item.host.replaceChildren();
  }

  function clearDocument() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    for (const item of pages.values()) { clearPage(item); item.host.remove(); }
    pages.clear(); ratios.clear();
    if (loadingTask) void loadingTask.destroy().catch(() => {});
    loadingTask = null;
    pdf = null;
    offsets = []; heights = [];
    pageWidth = viewHeight = dpr = 0;
    dirty = true;
  }

  function layout() {
    offsets = [0, PAGE_GAP]; heights = [0];
    for (let page = 1; page <= pdf.numPages; page++) {
      const height = pageWidth * (ratios.get(page) || firstRatio);
      heights.push(height);
      offsets.push(offsets[page] + height + PAGE_GAP);
    }
    stack.style.height = Math.max(offsets.at(-1), offsets[pdf.numPages] + viewHeight - PAGE_GAP) + 'px';
  }

  function paint() {
    frame = 0;
    if (!alive() || !pdf || !body.clientWidth || !body.clientHeight || isResizing?.()) return;
    const nextWidth = Math.max(1, body.clientWidth - PAGE_INSET);
    const nextHeight = body.clientHeight;
    const nextDpr = Math.min(2, window.devicePixelRatio || 1);
    const reraster = pageWidth !== nextWidth || dpr !== nextDpr;
    if (dirty || reraster || viewHeight !== nextHeight) {
      const previous = position() || { page: 1, fraction: 0 };
      pageWidth = nextWidth; viewHeight = nextHeight; dpr = nextDpr;
      layout();
      body.scrollTop = pdfAnchorScrollTop(offsets, heights, previous, PAGE_GAP);
      dirty = false;
    }
    anchor = pdfScrollAnchor(offsets, heights, body.scrollTop, PAGE_GAP);
    const top = body.scrollTop;
    const from = pdfPageAt(offsets, top - viewHeight / 2);
    const to = pdfPageAt(offsets, top + viewHeight * 1.5);
    for (const [number, item] of pages) {
      if (number >= from && number <= to) continue;
      clearPage(item);
      item.host.remove();
      pages.delete(number);
    }
    for (let number = from; number <= to; number++) {
      let item = pages.get(number);
      if (!item) {
        const host = document.createElement('div');
        host.className = 'attach-page';
        host.dataset.page = String(number);
        stack.appendChild(host);
        item = { host, height: heights[number], generation: 0 };
        pages.set(number, item);
      } else if (reraster || item.height !== heights[number]) {
        clearPage(item);
        item.height = heights[number];
      }
      item.host.style.top = offsets[number] + 'px';
      item.host.style.height = item.height + 'px';
    }
    if (job) return;
    let next = null;
    for (const [number, item] of pages) {
      if (!item.canvas && !item.failed && (!next || Math.abs(number - anchor.page) < Math.abs(next.number - anchor.page))) {
        next = { number, item };
      }
    }
    if (!next) return;
    job = next;
    void draw(next.number, next.item).finally(() => {
      job = null;
      schedule();
    });
  }

  async function draw(number, item) {
    const generation = item.generation, pdfDocument = pdf;
    const current = () => alive() && pdfDocument === pdf && pages.get(number) === item && item.generation === generation;
    let page;
    try {
      page = await pdfDocument.getPage(number);
      if (!current()) return;
      item.page = page;
      const base = page.getViewport({ scale: 1 });
      const ratio = base.height / base.width;
      ratios.set(number, ratio);
      if (pageWidth * ratio !== item.height) { dirty = true; return; }
      const viewport = page.getViewport({ scale: pageWidth * dpr / base.width });
      const canvas = document.createElement('canvas');
      item.canvas = canvas;
      canvas.className = 'attach-page-canvas';
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      item.render = page.render({ canvasContext: canvas.getContext('2d'), viewport });
      await item.render.promise;
      if (current()) item.host.replaceChildren(canvas);
    } catch {
      if (current()) {
        if (item.canvas) item.canvas.width = item.canvas.height = 0;
        item.canvas = null;
        item.failed = true;
        item.host.textContent = copy('此页无法加载', 'Could not load this page');
      }
    } finally {
      if (current()) item.render = null;
      else page?.cleanup();
    }
  }

  async function metadata() {
    const response = await fetch(PDF_ENDPOINT + '?' + location, { signal, cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { code: data.code, status: response.status });
    return data;
  }

  async function open() {
    if (!alive() || opening) return;
    opening = true;
    const status = document.createElement('div');
    status.className = 'attach-status';
    status.setAttribute('role', 'status');
    status.textContent = copy('正在载入 PDF…', 'Loading PDF…');
    body.replaceChildren(status);
    try {
      const data = await metadata();
      if (!alive()) return;
      const library = await loadPdfLibrary();
      if (!alive()) return;
      const query = new URLSearchParams(location);
      query.set('assetRevision', data.assetRevision);
      loadingTask = openPdfDocument(library, PDF_ENDPOINT + '/file?' + query, { disableStream: true, disableAutoFetch: true });
      const pdfDocument = await loadingTask.promise;
      if (!alive()) return;
      const first = await pdfDocument.getPage(1);
      if (!alive()) return;
      const base = first.getViewport({ scale: 1 });
      firstRatio = base.height / base.width;
      first.cleanup();
      pdf = pdfDocument;
      assetRevision = data.assetRevision;
      anchor = resume?.assetRevision === assetRevision ? resume : null;
      body.replaceChildren(stack);
      schedule();
    } catch (error) {
      if (!alive()) return;
      clearDocument();
      const message = error.name === 'PasswordException' ? copy('此 PDF 需要密码', 'This PDF requires a password')
        : error.code === 'not_found' ? copy('找不到 PDF 附件', 'PDF attachment not found')
        : copy('PDF 载入失败', 'Unable to load the PDF');
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = copy('重试', 'Retry');
      retry.onmousedown = (event) => event.stopPropagation();
      retry.onclick = () => void open();
      status.classList.add('attach-error');
      status.replaceChildren(message + ' ', retry);
    } finally {
      opening = false;
    }
  }

  async function refresh() {
    if (!alive() || !pdf || checking) return;
    checking = true;
    try {
      const data = await metadata();
      if (alive() && data.assetRevision !== assetRevision) onAssetChanged();
    } catch (error) {
      if (alive() && (error.status === 403 || error.status === 404)) onAssetChanged();
    } finally {
      checking = false;
    }
  }

  void open();
  return { position, resize: schedule, refresh, get activeDocument() { return !!loadingTask; }, dispose() {
    if (signal.aborted) return;
    lifetime.abort();
    observer?.disconnect();
    clearDocument();
    stack.remove();
  } };
}
