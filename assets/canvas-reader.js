const markdownEndpoint = '/api/canvas-reader/markdown';
const pdfBackend = {
  base: '/api/canvas-reader/pdf',
  location: ({ path, id }) => ({ path, asset: id }),
};
const colors = { yellow: '#eccb50', green: '#65b78a', blue: '#66a8e6', pink: '#d981aa' };
const kinds = ['highlight', 'underline', 'note'];
const iconPaths = {
  x: 'm6 6 12 12M18 6 6 18',
  'panel-left': 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm4 0v18',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  'external-link': 'M13 5h6v6m0-6-9 9M10 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3',
  'file-text': 'M4 20V4a2 2 0 0 1 2-2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM14 2v6h6M8 13h8m-8 4h8',
  'pdf-undo': 'm9 5-5 5 5 5m-5-5h10a5 5 0 0 1 0 10h-2',
  'pdf-redo': 'm15 5 5 5-5 5m5-5H10a5 5 0 0 0 0 10h2',
  'pdf-select': 'm5 3 5 17 3-6 7-2L5 3Zm8 11 4 6',
  'pdf-pen': 'm4 20 2.5-8 9-9 5 5-9 9L4 20Zm0 0 5-5m3-9 6 6m-9 3h.01',
  'pdf-marker': 'm7 13 10-10 4 4-10 10-4-4Zm0 0-3 4 3 3 4-3M3 22h9',
  'pdf-highlight-text': 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Zm2 11 4-7 4 7m-6.5-2.5h5',
  'pdf-underline': 'M6.5 4v6.5a5.5 5.5 0 0 0 11 0V4M5 20h14',
  'pdf-box': 'M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2-2v4m8 10v4',
  'pdf-sticky': 'M15 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9l-5 5Zm0 0v-4a1 1 0 0 1 1-1h4M8 9h8m-8 4h4',
  'pdf-eraser': 'm9 19-4.5-4.5a2 2 0 0 1 0-2.8l7.3-7.3a2 2 0 0 1 2.8 0l5 5a2 2 0 0 1 0 2.8L13 19H9Zm-2-9 9 6m-3 3h8',
  trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M5 6v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6M10 11v6m4-6v6',
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, action, glyph) {
  const node = element('button', glyph ? 'canvas-reader-tool-icon' : '', glyph ? '' : label);
  node.type = 'button';
  node.onclick = action;
  if (glyph) {
    node.title = label;
    node.setAttribute('aria-label', label);
    node.append(icon(glyph));
  }
  return node;
}

async function request(url, options) {
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { code: result.code });
  return result;
}

function icon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('class', 'canvas-reader-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', iconPaths[name === 'file-pen-line' ? 'pdf-pen' : name]);
  svg.append(path);
  return svg;
}

function mapAnnotations(records, changes) {
  if (changes.empty) return records;
  return records.flatMap(record => {
    const from = changes.mapPos(record.from, 1);
    const to = changes.mapPos(record.to, -1);
    return from < to ? [{ ...record, from, to }] : [];
  });
}

function annotationExtension(initial, formatting, onChange, onSelect) {
  const { StateEffect, StateField, EditorView, Decoration, invertedEffects } = window.RelatumCodeMirror;
  const restore = StateEffect.define({ map: (value, changes) => ({
    records: mapAnnotations(value.records, changes), formatting: mapAnnotations(value.formatting, changes),
  }) });
  const make = (records, formatting) => ({ records, formatting, marks: Decoration.set(records.map(record => Decoration.mark({
    class: `canvas-reader-mark canvas-reader-mark-${record.kind} canvas-reader-mark-${record.color}`,
    attributes: { 'data-reader-annotation': record.id, ...(record.text && { title: record.text }) },
  }).range(record.from, record.to)), true) });
  const field = StateField.define({
    create: () => make(initial, formatting),
    update(value, transaction) {
      const effect = transaction.effects.find(effect => effect.is(restore));
      if (effect) return make(effect.value.records, effect.value.formatting);
      if (transaction.docChanged && (value.records.length || value.formatting.length)) {
        return make(mapAnnotations(value.records, transaction.changes), mapAnnotations(value.formatting, transaction.changes));
      }
      return value;
    },
    provide: field => EditorView.decorations.from(field, value => value.marks),
  });
  const read = state => state.field(field).records;
  return {
    read,
    formatting: state => state.field(field).formatting,
    set(view, records) { view.dispatch({ effects: restore.of({ records, formatting: view.state.field(field).formatting }) }); },
    extension: [field, invertedEffects.of(transaction => {
      const before = transaction.startState.field(field);
      if (before === transaction.state.field(field)) return [];
      return [restore.of(before)];
    }), onChange || onSelect ? EditorView.updateListener.of(update => {
      const annotationsChanged = read(update.startState) !== read(update.state);
      // The shared editor delivers content changes once, after IME settles.
      if (annotationsChanged && !update.docChanged) onChange?.();
      if (annotationsChanged || update.docChanged || update.selectionSet) onSelect?.();
    }) : []],
  };
}

export function create({ getPath, viewport, readOnly, onClose, onOpen, onDirty, onAttachmentSaved,
                         readNode, writeNode, codeLanguages, readCode, writeCode, imageUrl, openLink, openExternal }) {
  const lazy = window.RelatumEditorLazy;
  const copy = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
  const overlay = element('div', 'canvas-reader-overlay');
  overlay.hidden = true;
  const card = element('section', 'canvas-reader-card');
  card.tabIndex = -1;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  const heading = element('h2', 'canvas-reader-title');
  heading.id = 'canvas-reader-title';
  card.setAttribute('aria-labelledby', heading.id);
  const header = element('header', 'canvas-reader-header');
  const identity = element('div', 'canvas-reader-identity');
  const codeLanguage = element('span', 'canvas-reader-code-language');
  codeLanguage.hidden = true;
  const tools = element('div', 'canvas-reader-tools');
  tools.hidden = true;
  const closeButton = button(copy('关闭', 'Close'), () => void close(), 'x');
  closeButton.classList.add('canvas-reader-close');
  identity.append(heading, codeLanguage);
  header.append(identity, tools, closeButton);
  const content = element('div', 'canvas-reader-content');
  const sidebar = element('aside', 'canvas-reader-sidebar');
  sidebar.hidden = true;
  sidebar.id = 'canvas-reader-sidebar';
  const surface = element('main', 'canvas-reader-surface');
  content.append(sidebar, surface);
  const status = element('div', 'canvas-reader-status');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const popovers = element('div', 'canvas-reader-popovers');
  card.append(header, status, content);
  overlay.append(card, popovers);
  document.body.append(overlay);

  const positions = new Map();
  const pdfPositions = new Map();
  let active, focusBefore, pdf, pdfLoading, pdfDirty = false, lastDirty = false, closing, pageHiding = false;
  let animations = [];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const visible = () => !pageHiding && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1';

  function animate(opening) {
    const opacity = opening ? 0 : getComputedStyle(overlay).opacity;
    const transform = opening ? 'translateY(12px) scale(.985)' : getComputedStyle(card).transform;
    animations.forEach(animation => animation.cancel());
    if (reducedMotion.matches || !visible()) { animations = []; return Promise.resolve(); }
    const options = { duration: opening ? 230 : 160, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'both' };
    const current = animations = [
      overlay.animate([{ opacity }, { opacity: opening ? 1 : 0 }], options),
      card.animate([{ transform }, { transform: opening ? 'none' : 'translateY(7px) scale(.99)' }], options),
    ];
    return Promise.allSettled(current.map(animation => animation.finished)).then(() => {
      if (opening && animations === current) {
        current.forEach(animation => animation.cancel());
        animations = [];
      }
    });
  }
  const message = (text, retry) => {
    status.replaceChildren();
    status.hidden = !text;
    if (text) status.append(element('span', '', text));
    if (retry) status.append(button(copy('重试', 'Retry'), retry));
  };
  const dirty = () => !!(active?.dirty || active?.noteDraftDirty || active?.code?.inputPending() || pdfDirty);
  const signalDirty = () => {
    const value = dirty();
    if (lastDirty === value) return;
    lastDirty = value;
    onDirty?.(value);
  };

  async function pdfReader() {
    if (pdf) return pdf;
    pdfLoading ??= lazy.loadCanvasPdfReader().then(module => {
      pdf = module.create({
        language: () => document.documentElement.lang,
        isCurrent: visible, icon, backend: pdfBackend,
        onDirty(value) { pdfDirty = value; signalDirty(); },
        confirmReload: current => current() && window.confirm(copy('放弃本地批注草稿并重新载入？', 'Discard the local annotation draft and reload?')),
        notify: text => { if (active) message(text); },
      });
      return pdf;
    }).finally(() => { pdfLoading = null; });
    return pdfLoading;
  }

  function refreshVisibility() {
    const foreground = visible();
    if (!foreground) animations.forEach(animation => animation.finish());
    if (active?.editor && !active.abort.signal.aborted && active.foreground !== foreground) {
      active.foreground = foreground;
      active.editor.setExtensionsActive(foreground);
      active.syncOutline?.();
    }
    if (foreground) pdf?.sync();
    else pdf?.suspend();
  }
  document.addEventListener('visibilitychange', refreshVisibility);
  window.addEventListener('canvasdesktop:visibility', refreshVisibility);
  window.addEventListener('pagehide', () => {
    pageHiding = true;
    refreshVisibility();
    void pdf?.flush({ keepalive: true });
  });
  window.addEventListener('pageshow', () => { pageHiding = false; refreshVisibility(); });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) animations.forEach(animation => animation.finish());
  });

  function markdownUrl(target) {
    return markdownEndpoint + '?' + new URLSearchParams({ path: getPath(), asset: target.asset });
  }

  function remember(map, key, item) {
    if (!item) return;
    map.delete(key);
    map.set(key, item);
    if (map.size > 48) map.delete(map.keys().next().value);
  }

  function mountEditor(host, target, data, {
    locked, preview = false, documentChanged, annotationsChanged, selectionChanged,
  } = {}) {
    const { Compartment, EditorState, EditorView } = window.RelatumCodeMirror;
    const readonly = new Compartment();
    const readFacets = value => [EditorState.readOnly.of(value), EditorView.editable.of(!value),
      value ? EditorView.contentAttributes.of({ tabindex: '0', 'aria-readonly': 'true' }) : []];
    const initial = (data.annotations || []).filter(record => record && typeof record.id === 'string'
      && Number.isInteger(record.from) && Number.isInteger(record.to) && record.from >= 0
      && record.from < record.to && record.to <= data.content.length && kinds.includes(record.kind) && Object.hasOwn(colors, record.color));
    const formatting = (data.formatting || []).map(({ start, end, ...style }) => ({ ...style, from: start, to: end }));
    const annotations = annotationExtension(initial, formatting, annotationsChanged, selectionChanged);
    const editor = window.RelatumNoteLiveEditor.create(host, {
      value: data.content, notePath: target.asset || target.id,
      extensions: [readonly.of(readFacets(locked)), annotations.extension],
      canvasEmbeds: false,
      readOnlyCardsTasks: preview || readOnly,
      shortcutBindings: window.RelatumNoteShortcuts?.load(),
      imageUrl: (_path, source) => imageUrl(target, source),
      onDocChanged: documentChanged || (() => {}),
      onSaveRequest: () => onDirty?.(dirty(), true),
      onOpenExternal: source => openLink(target, source),
      onOpenLocalFile: source => openLink(target, source),
      onOpenWiki: source => openLink(target, source, true),
    });
    return { editor, annotations, setLocked(value) { editor.view.dispatch({ effects: readonly.reconfigure(readFacets(value)) }); } };
  }

  function attachOutline(session, host) {
    const editor = session.editor;
    return window.RelatumNoteOutline.create(host, {
      language: () => document.documentElement.lang,
      inputPending: () => editor.inputPending, whenInputSettled: () => editor.whenInputSettled(),
      getDocument: () => ({ path: session.target.id, source: editor.snapshot().value, identity: editor.view.state.doc }),
      getSurface: () => ({ kind: 'live', scroller: editor.view.scrollDOM, view: editor.view }),
      navigate: item => editor.revealPosition(item.from, { align: 'start', unfold: true }),
    });
  }

  async function showCode(session) {
    const [, controls] = await Promise.all([lazy.loadCodeMirror(), readOnly ? null : lazy.loadSettingsChoices()]);
    if (active !== session || session.abort.signal.aborted) return;
    const { target } = session;
    const { Compartment, EditorState, EditorView, defaultKeymap, drawSelection, highlightActiveLine, history,
      historyKeymap, indentWithTab, keymap, lineNumbers, relatumCodeHighlighting,
      relatumCodeLanguage } = window.RelatumCodeMirror;
    const host = element('div', 'canvas-reader-code');
    const saved = readCode(target);
    const syntax = new Compartment();
    surface.replaceChildren(host);

    let composing = false;
    let settleTimer;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: saved.content,
        extensions: [
          syntax.of(relatumCodeLanguage(saved.language) || []),
          relatumCodeHighlighting, lineNumbers(), drawSelection(),
          EditorState.tabSize.of(2),
          EditorView.contentAttributes.of({
            'aria-label': copy('代码正文', 'Code editor'),
            spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off',
            ...(readOnly ? { tabindex: '0', 'aria-readonly': 'true' } : {}),
          }),
          EditorView.updateListener.of(update => {
            if (update.docChanged) updateDraft();
          }),
          readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)]
            : [history(), highlightActiveLine(), keymap.of([
                { key: 'Escape', run() {
                  if (session.code?.inputPending()) return false;
                  void close();
                  return true;
                } },
                indentWithTab, ...defaultKeymap, ...historyKeymap,
              ])],
        ],
      }),
    });
    const code = session.code = {
      view, saved, savedDoc: view.state.doc, language: saved.language,
      inputPending: () => !!(composing || settleTimer || view.compositionStarted || view.composing),
      updateDraft,
      destroy() { clearTimeout(settleTimer); view.destroy(); },
    };
    function updateDraft() {
      session.dirty = code.language !== code.saved.language || !view.state.doc.eq(code.savedDoc);
      signalDirty();
      if (!session.dirty && !code.inputPending()) message('');
    }
    const { signal } = session.abort;
    if (controls) {
      const select = element('select');
      select.setAttribute('aria-label', copy('代码语言', 'Code language'));
      for (const [value, label] of Object.entries(codeLanguages)) select.add(new Option(label, value));
      select.value = code.language;
      codeLanguage.replaceChildren(select);
      session.choices = controls.createManager(card, popovers);
      session.choices.enhance(select, { searchable: false });
      select.addEventListener('change', () => {
        if (select.value === code.language) return;
        code.language = select.value;
        view.dispatch({ effects: syntax.reconfigure(relatumCodeLanguage(code.language) || []) });
        updateDraft();
      }, { signal });
    } else {
      codeLanguage.textContent = codeLanguages[code.language];
    }
    view.contentDOM.addEventListener('compositionstart', () => {
      clearTimeout(settleTimer);
      settleTimer = 0;
      composing = true;
      updateDraft();
    }, { signal });
    view.contentDOM.addEventListener('compositionend', () => {
      composing = false;
      // Chromium can deliver the committed DOM update after compositionend.
      clearTimeout(settleTimer);
      function settle() {
        if (view.compositionStarted || view.composing) settleTimer = setTimeout(settle, 32);
        else {
          settleTimer = 0;
          updateDraft();
        }
      }
      settleTimer = setTimeout(settle, 32);
    }, { signal });
    updateDraft();
  }

  async function saveCode(session) {
    const code = session.code;
    if (!code) return true;
    while (active === session && code.inputPending()) {
      await new Promise(resolve => setTimeout(resolve, 32));
    }
    if (active !== session) return false;
    const doc = code.view.state.doc;
    const sameText = doc.eq(code.savedDoc);
    if (sameText && code.language === code.saved.language) return true;
    try {
      const next = { content: sameText ? code.saved.content : doc.toString(), language: code.language };
      writeCode(session.target, code.saved, next);
      code.saved = next;
      code.savedDoc = doc;
      code.updateDraft();
      return true;
    } catch (error) {
      message(error.message || copy('保存失败', 'Save failed'), () => onDirty?.(dirty(), true));
      return false;
    }
  }

  async function showMarkdown(session) {
    const { target, abort } = session;
    const [data, , controls] = await Promise.all([
      target.asset ? request(markdownUrl(target), { signal: abort.signal }) : readNode(target),
      lazy.loadCanvasMarkdownReader(),
      readOnly ? null : lazy.loadSettingsChoices(),
    ]);
    if (active !== session || abort.signal.aborted) return;
    const host = element('div', 'note-live-editor-host');
    surface.replaceChildren(host);
    session.data = data;
    session.mode = readOnly ? 'read' : 'live';
    const queueSave = () => {
      if (active !== session || readOnly) return;
      session.dirty = true;
      session.generation++;
      signalDirty();
      clearTimeout(session.timer);
      session.timer = setTimeout(() => void saveMarkdown(session), 600);
    };
    Object.assign(session, mountEditor(host, target, data, {
      locked: readOnly,
      documentChanged: () => { queueSave(); session.outline?.documentChanged(); },
      annotationsChanged: queueSave,
      selectionChanged: () => session.refreshAnnotationTools?.(),
    }));
    session.editor.restoreViewport(positions.get(session.key));
    observeMarkdownWidth(session, host);
    message('');
    markdownTools(session, controls);
    if (data.annotationsStale) message(copy('附件内容已改变，原版批注已保留。', 'The attachment changed. Previous annotations were kept.'));
    refreshVisibility();
  }

  function observeMarkdownWidth(session, host) {
    const { editor, abort } = session;
    let width = host.clientWidth;
    let anchor = editor.captureViewport();
    const scroller = editor.view.scrollDOM;
    const measure = {
      key: host,
      read() {
        if (!abort.signal.aborted && visible() && host.clientWidth === width) {
          anchor = editor.captureViewport() || anchor;
        }
      },
    };
    scroller.addEventListener('scroll', () => {
      editor.view.requestMeasure(measure);
    }, { passive: true, signal: abort.signal });
    const observer = new ResizeObserver(() => {
      const next = host.clientWidth;
      if (!next || next === width || active !== session) return;
      width = next;
      if (anchor && !editor.inputPending) editor.restoreViewport(anchor);
    });
    observer.observe(host);
    abort.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  }

  function markdownTools(session, controls) {
    const { editor, annotations } = session;
    const view = editor.view;
    const modes = [['read', copy('阅读', 'Read')], ['live', copy('实时预览', 'Live preview')], ['source', copy('源码', 'Source')]];
    const modeControls = modes.map(([mode, label]) => [mode, button(label, async () => {
      if (session.mode === mode || active !== session || readOnly && mode !== 'read') return;
      await editor.whenInputSettled();
      if (active !== session || session.abort.signal.aborted || session.mode === mode) return;
      const anchor = editor.captureViewport();
      session.mode = mode;
      session.setLocked(mode === 'read');
      editor.setSourceMode(mode === 'source');
      editor.restoreViewport(anchor);
      refreshModes();
      session.refreshAnnotationTools();
      placeModeSlider();
    })]);
    const outlineButton = button(copy('大纲', 'Outline'), () => setOutline(sidebar.inert), 'panel-left');
    outlineButton.setAttribute('aria-expanded', 'false');
    outlineButton.setAttribute('aria-controls', sidebar.id);
    sidebar.inert = true;
    sidebar.hidden = false;
    let outlineHost, outlineLoading;
    const outlineVisible = () => active === session && !session.abort.signal.aborted && !sidebar.inert && visible();
    function syncOutline() {
      if (!outlineVisible()) { session.outline?.suspend(); return; }
      if (session.outline) { session.outline.resume(); return; }
      if (outlineLoading) return;
      outlineHost.replaceChildren(element('p', 'note-outline-status', copy('正在载入…', 'Loading…')));
      outlineLoading = lazy.loadCanvasOutline().then(() => {
        if (!outlineVisible()) return;
        session.outline = attachOutline(session, outlineHost);
        session.outline.resume();
      }).catch(() => {
        if (!outlineVisible()) return;
        const retry = button(copy('大纲暂时无法加载，点击重试', 'Outline unavailable. Click to retry'), syncOutline);
        retry.className = 'note-outline-status';
        outlineHost.replaceChildren(retry);
      }).finally(() => { outlineLoading = null; });
    }
    function setOutline(show) {
      if (!show && sidebar.inert) return false;
      sidebar.inert = !show;
      sidebar.classList.toggle('is-outline-open', show);
      outlineButton.setAttribute('aria-expanded', String(show));
      if (show) {
        if (!outlineHost) {
          const head = element('header', 'canvas-reader-outline-head');
          head.append(element('h3', '', copy('大纲', 'Outline')),
            button(copy('收起大纲', 'Close outline'), () => setOutline(false), 'x'));
          outlineHost = element('nav', 'canvas-reader-outline note-outline');
          sidebar.replaceChildren(head, outlineHost);
        }
      } else {
        outlineButton.focus({ preventScroll: true });
      }
      syncOutline();
      return true;
    }
    session.syncOutline = syncOutline;
    session.closeOutline = () => setOutline(false);
    const palette = element('select', 'canvas-reader-palette');
    palette.setAttribute('aria-label', copy('批注颜色', 'Annotation color'));
    const colorLabels = [copy('黄色', 'Yellow'), copy('绿色', 'Green'), copy('蓝色', 'Blue'), copy('粉色', 'Pink')];
    Object.keys(colors).forEach((color, index) => palette.add(new Option(colorLabels[index], color)));
    const selection = () => view.state.selection.main;
    const add = (kind, text = '') => {
      const { from, to, empty } = selection();
      if (active !== session || readOnly || editor.inputPending || empty) return;
      const records = annotations.read(view.state);
      annotations.set(view, [...records, { id: crypto.randomUUID(), kind, color: palette.value, text, from, to }]);
      editor.focus();
    };
    const marks = [button(copy('高亮', 'Highlight'), () => add('highlight'), 'pdf-marker'),
      button(copy('下划线', 'Underline'), () => add('underline'), 'pdf-underline'),
      button(copy('便签', 'Note'), () => editNote(), 'pdf-sticky')];
    function editNote(record) {
      if (session.finishNote) return;
      const box = element('div', 'canvas-reader-note-form');
      const input = element('textarea');
      input.setAttribute('aria-label', copy('便签正文', 'Note text'));
      input.maxLength = 4000;
      input.value = record?.text || '';
      let composition;
      input.addEventListener('compositionstart', () => {
        composition = new Promise(resolve => input.addEventListener('compositionend', resolve, { once: true }));
      });
      input.addEventListener('input', () => { session.noteDraftDirty = true; signalDirty(); });
      const finish = async (commit, focus) => {
        await composition;
        if (session.finishNote !== finish) return;
        const text = input.value.trim();
        if (commit && text) {
          if (record && text !== record.text) annotations.set(view, annotations.read(view.state).map(item => item.id === record.id ? { ...item, text } : item));
          else if (!record) add('note', text);
        }
        session.finishNote = null;
        session.noteDraftDirty = false;
        signalDirty();
        box.remove();
        if (focus) editor.focus();
      };
      session.finishNote = finish;
      const save = button(copy('保存便签', 'Save note'), () => void finish(true, true));
      box.append(input, save, button(copy('取消', 'Cancel'), () => void finish(false, true)));
      box.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !event.isComposing) { event.stopPropagation(); void finish(false, true); }
      });
      surface.append(box);
      input.focus();
    }
    const listButton = button(copy('批注列表', 'Annotations'), () => {
      surface.querySelector('.canvas-reader-annotation-list')?.remove();
      const list = element('div', 'canvas-reader-annotation-list');
      const dismiss = button(copy('关闭列表', 'Close list'), () => list.remove());
      list.append(dismiss);
      for (const record of annotations.read(view.state)) {
        const row = element('div', 'canvas-reader-annotation-row');
        const excerpt = view.state.doc.sliceString(record.from, Math.min(record.to, record.from + 80));
        row.append(button(excerpt, () => { list.remove(); editor.revealPosition(record.from, { align: 'center', unfold: true }); }));
        if (record.text) row.append(element('p', '', record.text), ...(!readOnly ? [button(copy('编辑便签', 'Edit note'), () => { list.remove(); editNote(record); })] : []));
        if (!readOnly) row.append(button(copy('删除批注', 'Delete annotation'), () => {
          annotations.set(view, annotations.read(view.state).filter(item => item.id !== record.id));
          row.remove();
        }));
        list.append(row);
      }
      surface.append(list);
      dismiss.focus();
    }, 'list');
    const modeGroup = element('div', 'canvas-reader-modes');
    const modeSlider = element('span', 'canvas-reader-mode-slider');
    modeSlider.hidden = true;
    modeSlider.setAttribute('aria-hidden', 'true');
    modeGroup.setAttribute('role', 'group');
    modeGroup.setAttribute('aria-label', copy('显示方式', 'View mode'));
    modeGroup.append(modeSlider, ...modeControls.map(([, control]) => control));
    function placeModeSlider() {
      const selected = modeControls.find(([mode]) => mode === session.mode)?.[1];
      if (!selected?.offsetWidth) return;
      modeSlider.style.width = selected.offsetWidth + 'px';
      modeSlider.style.height = selected.offsetHeight + 'px';
      modeSlider.style.transform = `translate3d(${selected.offsetLeft}px, ${selected.offsetTop}px, 0)`;
      modeSlider.hidden = false;
    }
    const actions = element('div', 'canvas-reader-actions');
    actions.append(outlineButton, listButton);
    tools.replaceChildren(modeGroup, actions);
    if (!readOnly) {
      const markGroup = element('div', 'canvas-reader-annotation-tools');
      markGroup.setAttribute('role', 'group');
      markGroup.setAttribute('aria-label', copy('文字批注', 'Text annotations'));
      markGroup.append(...marks, palette);
      actions.before(markGroup);
      session.choices = controls.createManager(card, popovers);
      const color = session.choices.enhance(palette, { searchable: false, swatch: value => colors[value] });
      color.element.classList.add('canvas-reader-color');
      const finishOpening = () => animations.forEach(animation => animation.finish());
      color.anchor.addEventListener('click', finishOpening, true);
      color.anchor.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') finishOpening();
      }, true);
      const updateSwatch = () => color.anchor.style.setProperty('--reader-swatch', colors[palette.value]);
      palette.addEventListener('change', updateSwatch);
      updateSwatch();
    }
    if (session.target.asset) actions.append(button(copy('外部打开', 'Open externally'), async () => {
      try { if (await saveMarkdown(session)) await openExternal(session.target); }
      catch (error) { message(error.message); }
    }, 'external-link'));
    tools.hidden = false;
    function refreshModes() {
      modeControls.forEach(([mode, control]) => {
        control.setAttribute('aria-pressed', String(session.mode === mode));
        control.disabled = readOnly && mode !== 'read';
      });
    }
    session.refreshAnnotationTools = () => {
      const marksDisabled = selection().empty || session.mode === 'source';
      for (const control of marks) {
        if (control.disabled !== marksDisabled) control.disabled = marksDisabled;
      }
      const listDisabled = !annotations.read(view.state).length;
      if (listButton.disabled !== listDisabled) listButton.disabled = listDisabled;
    };
    refreshModes();
    session.refreshAnnotationTools();
    placeModeSlider();
    const modeResize = new ResizeObserver(placeModeSlider);
    modeResize.observe(modeGroup);
    session.abort.signal.addEventListener('abort', () => modeResize.disconnect(), { once: true });
  }

  async function saveMarkdown(session) {
    clearTimeout(session.timer);
    if (session.saving) return session.saving;
    if (!session.editor || !session.dirty) return true;
    session.saving = (async () => {
      try {
        while (session.dirty && active === session) {
          await session.editor.whenInputSettled();
          if (active !== session) return false;
          const generation = session.generation;
          const content = session.editor.snapshot().value;
          const annotations = session.annotations.read(session.editor.view.state);
          const previous = session.data;
          if (session.target.asset) {
            const result = await request(markdownEndpoint, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: getPath(), asset: session.target.asset, revision: previous.revision,
                annotationRevision: previous.annotationRevision, content, annotations }),
            });
            session.data = { ...result, content, annotations };
            if (previous.content !== content) onAttachmentSaved(session.target);
          } else {
            const formatting = session.annotations.formatting(session.editor.view.state)
              .map(({ from, to, ...style }) => ({ ...style, start: from, end: to }));
            await writeNode(session.target, previous, { content, annotations, formatting });
            session.data = { content, annotations, formatting };
          }
          session.dirty = generation !== session.generation;
          signalDirty();
          message('');
        }
        return !session.dirty;
      } catch (error) {
        message(error.message || copy('保存失败', 'Save failed'), () => void saveMarkdown(session));
        if (error.code === 'markdown_conflict') status.append(button(copy('重新载入附件', 'Reload attachment'), () => {
          if (window.confirm(copy('放弃当前草稿并重新载入附件？', 'Discard the current draft and reload the attachment?'))) {
            const target = session.target;
            session.dirty = false;
            void close().then(ok => { if (ok) void open(target); });
          }
        }));
        return false;
      }
    })().finally(() => { session.saving = null; });
    return session.saving;
  }

  async function flush() {
    if (active?.target.kind === 'code') return saveCode(active);
    await active?.finishNote?.(true, false);
    if (active?.editor) await active.editor.whenInputSettled();
    const markdownSaved = !active || await saveMarkdown(active);
    const pdfSaved = !pdf || await pdf.flush({ retry: true });
    return markdownSaved && pdfSaved;
  }

  async function open(target) {
    if (active && !await close()) return;
    const session = { target, key: target.asset || target.id, abort: new AbortController(), generation: 0 };
    active = session;
    focusBefore = document.activeElement;
    onOpen?.();
    viewport.inert = true;
    card.inert = false;
    overlay.hidden = false;
    overlay.dataset.kind = target.kind;
    heading.classList.toggle('canvas-reader-title-visually-hidden', target.kind === 'code');
    heading.textContent = target.kind === 'code' ? copy('代码节点', 'Code node') : target.title;
    codeLanguage.hidden = target.kind !== 'code';
    codeLanguage.textContent = target.languageLabel || '';
    surface.replaceChildren();
    tools.hidden = sidebar.hidden = true;
    sidebar.inert = false;
    sidebar.className = 'canvas-reader-sidebar';
    card.focus({ preventScroll: true });
    void animate(true);
    message(copy('正在载入…', 'Loading…'));
    try {
      if (target.kind === 'pdf') {
        const reader = await pdfReader();
        if (active !== session || session.abort.signal.aborted) return;
        const host = element('div', 'note-pdf-tab-panel');
        surface.replaceChildren(host);
        sidebar.classList.add('note-pdf-navigation');
        sidebar.inert = true;
        sidebar.hidden = false;
        session.pdf = reader.mountTab(host, {
          mode: 'tab', path: getPath(), id: target.asset, source: 'canvas', readOnly,
          resume: pdfPositions.get(session.key) || (target.page && { page: target.page, fraction: 0 }),
          isCurrent: () => active === session && visible(), navigation: sidebar,
          overlayNavigation: true,
          navigationCoversPage: () => getComputedStyle(surface).marginInlineStart === '0px',
          closeNavigationLabel: copy('收起页面栏', 'Close page navigation'),
          onNavigation: show => {
            sidebar.inert = !show;
            sidebar.classList.toggle('is-pdf-navigation-open', show);
          },
          onNavigationPreference() {},
          onPosition: position => remember(pdfPositions, session.key, position),
          onOpenExternal: () => openExternal(target),
        });
        message('');
      } else if (target.kind === 'code') {
        await showCode(session);
      } else {
        await showMarkdown(session);
      }
    } catch (error) {
      if (active === session && !session.abort.signal.aborted) {
        message(error.message || copy('无法打开阅读器', 'Could not open reader'), () => void open(target));
      }
    }
  }

  function close() {
    if (closing) return closing;
    if (!active) return Promise.resolve(true);
    const session = active;
    closing = (async () => {
      if (!await flush()) return false;
      session.choices?.dispose();
      session.abort.abort();
      session.outline?.suspend();
      clearTimeout(session.timer);
      if (session.editor) remember(positions, session.key, session.editor.captureViewport());
      card.inert = true;
      await animate(false);
      session.editor?.destroy();
      session.code?.destroy();
      session.pdf?.dispose();
      active = null;
      overlay.hidden = true;
      animations.forEach(animation => animation.cancel());
      animations = [];
      viewport.inert = false;
      surface.replaceChildren();
      sidebar.replaceChildren();
      if (focusBefore?.isConnected) focusBefore.focus({ preventScroll: true });
      onClose?.();
      return true;
    })().finally(() => { closing = null; });
    return closing;
  }

  overlay.addEventListener('pointerdown', event => { if (event.target === overlay) void close(); });
  overlay.addEventListener('keydown', event => {
    if (!active || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      if (active.code?.inputPending()) return;
      const popup = surface.querySelector('.canvas-reader-annotation-list');
      if (popup) popup.remove();
      else if (!active.closeOutline?.() && !active.pdf?.closeNavigation() && !active.editor?.inputPending) void close();
      event.preventDefault();
      event.stopPropagation();
    }
    if (event.key === 'Tab' && !event.defaultPrevented) {
      const list = [...card.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"], [contenteditable="true"]')]
        .filter(node => !node.closest('[hidden], [inert]') && node.getClientRects().length);
      const boundary = event.shiftKey ? list[0] : list.at(-1);
      if (event.target === boundary) {
        event.preventDefault();
        (event.shiftKey ? list.at(-1) : list[0])?.focus();
      }
    }
    if (event.key.toLowerCase() === 'f' && !event.ctrlKey && !event.metaKey && !event.altKey
        && (!event.target.closest('input, textarea, [contenteditable], .cm-editor') ||
          (readOnly && active.target.kind === 'code' && active.code?.view.contentDOM.contains(event.target)))) {
      event.preventDefault();
      void close();
    }
  });

  function mountPreview(host, target, onOpenTarget) {
    const abort = new AbortController();
    let dispose, editor;
    const current = () => !abort.signal.aborted && host.isConnected;
    const load = async () => {
      host.replaceChildren(element('p', 'canvas-reader-loading', copy('正在载入…', 'Loading…')));
      if (target.kind === 'pdf') {
        const reader = await pdfReader();
        if (current()) dispose = reader.mount(host, { mode: 'preview', path: getPath(), id: target.asset, source: 'canvas',
          isCurrent: () => current() && visible(), openLabel: copy('放大阅读', 'Open reader'),
          onOpen: ({ page }) => onOpenTarget({ ...target, page }),
        });
      } else {
        const [data] = await Promise.all([
          target.asset ? request(markdownUrl(target), { signal: abort.signal }) : readNode(target),
          lazy.loadCanvasMarkdownReader(),
        ]);
        if (!current()) return;
        const pane = element('div', 'note-live-editor-host');
        host.replaceChildren(pane);
        editor = mountEditor(pane, target, data, { locked: true, preview: true }).editor;
      }
    };
    void load().catch(error => { if (current()) host.replaceChildren(element('p', 'canvas-reader-loading', error.message)); });
    return () => { abort.abort(); dispose?.(); editor?.destroy(); };
  }

  return { open, close, flush, dirty, mountPreview, get active() { return !!active; } };
}
