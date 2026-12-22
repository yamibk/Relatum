// Relatum 托管笔记的单表面 Markdown Live Preview。
// CodeMirror/Lezer 维护 Markdown 正文及视觉投影。
(function () {
  'use strict';

  const CM = window.RelatumCodeMirror;
  if (!CM) return;

  const INLINE_MATH_LIMIT = 4 * 1024;
  const BLOCK_MATH_LIMIT = 32 * 1024;
  const MERMAID_LIMIT = 64 * 1024;
  const RICH_BLOCK_LIMIT = 256 * 1024;
  const MAX_RICH_LINE = 64 * 1024;
  const VIEWPORT_PARSE_SLICE = 12;
  const VIEWPORT_PREPARE_SLICE = 4;
  const imageContextResolvers = new WeakMap();
  // @lezer/markdown's public leaf-parser extension API. A long paragraph with
  // no inline syntax needs the same Paragraph node but no expensive inline pass.
  // Setext/table/reference parsers still get their normal precedence.
  // https://github.com/lezer-parser/markdown#user-content-blockparser
  const plainParagraphExtension = { parseBlock: [{ name: 'RelatumPlainParagraph',
    leaf(cx, leaf) {
      const plain = (text) => !/[\\`*_~\[\]<>!&$|]/.test(text) && !/ {2,}$/.test(text);
      let simple = plain(leaf.content);
      return {
        nextLine(context, line) { simple = simple && plain(line.text); return false; },
        finish(context, block) {
          if (!simple || block.content.length < MAX_RICH_LINE) return false;
          context.addLeafElement(block, context.elt('Paragraph', block.start, block.start + block.content.length));
          return true;
        },
      };
    },
  }] };

  // Only the live grid uses this leaf override. Its cell content has its own
  // renderer/parser, so an additional inline tree for every hidden cell is
  // wasted work. The source editor and notebook heading parser keep full GFM.
  const projectedTableExtension = { parseBlock: [{ name: 'RelatumProjectedTable', before: 'Table',
    leaf(cx, leaf) {
      const table = window.MarkdownTable;
      if (!table || cx.parentType().name !== 'Document' || leaf.content.length > MAX_RICH_LINE || !table.rowHasDelimiter(leaf.content)) return null;
      return {
        nextLine(context, line, block) {
          const separator = line.text.slice(line.pos);
          if (!table.isSeparatorLine(separator) || !table.parseLines([block.content, separator], 0, { ensureBodyRow: false }).ok) return false;
          let end = context.lineStart + line.text.length;
          let next = context.nextLine();
          while (next && line.text.trim() && table.rowHasDelimiter(line.text)) {
            end = context.lineStart + line.text.length;
            next = context.nextLine();
          }
          context.addLeafElement(block, context.elt('Table', block.start, end));
          return true;
        },
        finish() { return false; },
      };
    },
  }] };
  const MERMAID_LANGS = new Set([
    'mermaid', 'flowchart', 'graph', 'flow', 'sequence', 'sequencediagram',
    'timeline', 'gantt', 'class', 'classdiagram', 'state', 'statediagram',
    'er', 'erdiagram', 'mindmap',
  ]);

  const {
    EditorState, EditorSelection, StateEffect, StateField, Transaction, EditorView, Decoration, WidgetType, Prec, Compartment,
    ViewPlugin, keymap, drawSelection, dropCursor, highlightSpecialChars,
    rectangularSelection, crosshairCursor, placeholder, highlightActiveLine,
    syntaxTree, forceParsing, indentOnInput, HighlightStyle, syntaxHighlighting,
    bracketMatching, markdown, markdownLanguage, markdownKeymap, history,
    historyKeymap, defaultKeymap, indentWithTab, searchKeymap,
    highlightSelectionMatches, closeBrackets, closeBracketsKeymap,
    relatumCodeLanguages, relatumCodeStyle,
  } = CM;
  // The public language scope also recognizes configured Markdown parsers.
  // Keep program syntax colors inside embedded code languages, not Markdown.
  const markdownHighlightScope = HighlightStyle.define([], { scope: markdownLanguage }).scope;
  const codeHighlighting = relatumCodeStyle ? syntaxHighlighting({
    scope: (nodeType) => !markdownHighlightScope(nodeType),
    style: relatumCodeStyle.style,
  }) : [];
  const focusEffect = StateEffect.define();
  const calloutFoldEffect = StateEffect.define();
  const imageTextProjectionEffect = StateEffect.define();
  const inputReconcileEffect = StateEffect.define();
  const notePathEffect = StateEffect.define();
  const viewportScanEffect = StateEffect.define();
  const viewportParseRequestEffect = StateEffect.define();
  const quizLayoutEffect = StateEffect.define();
  const mermaidEditEffect = StateEffect.define();
  const mermaidLayoutEffect = StateEffect.define();
  const blockLayoutEffect = StateEffect.define();
  let databaseBlocksEnabled;
  let htmlEmbedsEnabled;
  let pdfEmbedsEnabled;
  let sectionEmbedsEnabled;
  let canvasEmbedsDisabled;
  const headingSectionIndexEffect = StateEffect.define();
  const headingSectionFoldEffect = StateEffect.define();
  const headingSectionEnabledEffect = StateEffect.define();
  const databaseOpener = /^```database[\t ]+([a-z0-9][a-z0-9-]{0,47})[\t ]*$/m;
  const htmlEmbedOpener = /^```html-embed[\t ]+([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:[\t ]+(auto|[1-9][0-9]{2,3})x([1-9][0-9]{2,3}))?(?:[\t ]+zoom=([1-9][0-9]{1,2})%)?[\t ]*$/m;
  const htmlEmbedLimits = { minWidth: 240, maxWidth: 1600, minHeight: 160, maxHeight: 1200, minZoom: 50, maxZoom: 100 };
  const pdfEmbedOpener = /^```pdf-embed[\t ]+([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:[\t ]+(auto|[1-9][0-9]{2,3})x([1-9][0-9]{2,3}))?[\t ]*$/m;
  const attachmentOpeners = { 'html-embed': htmlEmbedOpener, 'pdf-embed': pdfEmbedOpener };

  function htmlEmbedSize(match) {
    const width = !match[2] || match[2] === 'auto' ? null : Number(match[2]);
    const height = match[3] ? Number(match[3]) : 480;
    const zoom = match[4] ? Number(match[4]) : 100;
    const { minWidth, maxWidth, minHeight, maxHeight, minZoom, maxZoom } = htmlEmbedLimits;
    return (width === null || width >= minWidth && width <= maxWidth) && height >= minHeight && height <= maxHeight
      && zoom >= minZoom && zoom <= maxZoom ? { width, height, zoom } : null;
  }

  function htmlEmbedStyle({ width, height, zoom }) {
    return '--note-html-width:' + (width ? width + 'px' : '100%') + ';--note-html-height:' + height + 'px;--note-html-scale:' + (zoom / 100);
  }
  const databaseAttachmentExtension = /\.(?:pdf|md|markdown|csv|tsv|txt|doc|docx|xls|xlsx|ppt|pptx|rtf|odt|ods|odp)$/i;
  let nextBlockSpecId = 1;
  let nextTableCellVersion = 1;
  const noteSyntaxContexts = new WeakMap();
  const emptyNoteSyntax = { definitions: [], references: new Map(), footnotes: new Map(), headings: [], uses: [], tocs: [], semanticSignature: '[[],[]]' };

  function noteSyntaxContext(state) {
    return noteSyntaxContexts.get(state.doc) || emptyNoteSyntax;
  }

  function scanNoteSyntaxContext(state) {
    const source = state.doc.sliceString(0, state.doc.length);
    if (!source.includes('[') || !/^ {0,3}(?:\[[^\]\n]+\]:|\[toc\])/im.test(source)) {
      noteSyntaxContexts.set(state.doc, emptyNoteSyntax); return emptyNoteSyntax;
    }
    const context = window.MarkdownMini.noteSyntax.scan(source, { index: true });
    context.index.headingBlocks = [];
    context.headings = context.tocs.length ? noteHeadingsFromString(source, { blocks: context.index.headingBlocks }) : [];
    return rememberNoteSyntaxContext(state.doc, context);
  }

  function rememberNoteSyntaxContext(doc, context) {
    context.references = new Map(); context.footnotes = new Map();
    for (const item of context.definitions) {
      const entries = item.kind === 'reference' ? context.references : context.footnotes;
      if (!entries.has(item.key)) entries.set(item.key, item);
    }
    const numbers = new Map(); context.uses = [];
    for (const use of context.index.uses) {
      const definition = context.footnotes.get(use.key);
      if (!definition) continue;
      if (!numbers.has(use.key)) numbers.set(use.key, numbers.size + 1);
      context.uses.push(Object.assign({}, use, { number: numbers.get(use.key), targetFrom: definition.from }));
    }
    context.semanticSignature = JSON.stringify([Array.from(context.references, ([key, item]) => [key, item.target, item.title]),
      Array.from(new Map(context.uses.map(use => [use.key, use.number])))]);
    noteSyntaxContexts.set(doc, context);
    return context;
  }

  // Start/end at paragraph boundaries, then include any containing lexical
  // block or multiline definition. No document string or per-line cache is
  // retained. A changed open block grows the scan geometrically until it meets
  // an unchanged neutral boundary (or EOF).
  function noteSyntaxBounds(doc, from, to, blocks) {
    let first = doc.lineAt(from).number, last = doc.lineAt(to).number;
    first = Math.max(1, first - 1); last = Math.min(doc.lines, last + 1);
    while (first > 1 && doc.line(first).text.trim()) first--;
    while (last < doc.lines && doc.line(last).text.trim()) last++;
    let start = doc.line(first).from, end = doc.line(last).to, changed = true;
    while (changed) {
      changed = false;
      for (const block of blocks) {
        if (block.from > end || block.to < start) continue;
        const left = doc.lineAt(block.from).from, right = doc.lineAt(block.to).to;
        if (left < start) { start = left; changed = true; }
        if (right > end) { end = right; changed = true; }
      }
    }
    // A footnote can continue across an empty line followed by indentation.
    last = doc.lineAt(end).number;
    while (last < doc.lines) {
      const next = doc.line(last + 1).text;
      if (/^(?: {4}|\t)/.test(next)) last++;
      else if (!next.trim() && last + 2 <= doc.lines && /^(?: {4}|\t)/.test(doc.line(last + 2).text)) last += 2;
      else break;
    }
    return { from: start, to: doc.line(last).to };
  }

  function updateNoteSyntaxContext(previous, transaction) {
    if (!transaction.docChanged) return previous;
    let from = transaction.startState.doc.length, to = 0, crossMath = false, maskChanged = false, headerChanged = false;
    transaction.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      from = Math.min(from, fromA); to = Math.max(to, toA);
      const before = transaction.startState.doc.sliceString(transaction.startState.doc.lineAt(fromA).from, transaction.startState.doc.lineAt(toA).to);
      const after = transaction.state.doc.sliceString(transaction.state.doc.lineAt(fromB).from, transaction.state.doc.lineAt(toB).to);
      // These paired formulas can start/end in another paragraph without a
      // line-scanner state. Rebuild their boundaries when the pairing changes.
      const paired = text => (text.match(/\$\$|\\[\[\]]/g) || []).join('|');
      if (paired(before) !== paired(after)) crossMath = true;
      const masks = text => (text.match(/`+|~{3,}|<!--|-->|%%|\n/g) || []).join('|');
      if (masks(before) !== masks(after)) maskChanged = true;
      if (fromA < 65536 && /^(?:\uFEFF?---|\.\.\.)[ \t]*$/m.test(before + '\n' + after)) headerChanged = true;
    });
    if (crossMath || maskChanged && previous.index?.crossMath || headerChanged && (/^\uFEFF?---\n/.test(transaction.startState.doc.sliceString(0, 5))
        || /^\uFEFF?---\n/.test(transaction.state.doc.sliceString(0, 5)))) return scanNoteSyntaxContext(transaction.state);
    if (!previous.index) {
      const first = transaction.state.doc.lineAt(transaction.changes.mapPos(from, -1));
      const last = transaction.state.doc.lineAt(transaction.changes.mapPos(to, 1));
      const source = transaction.state.doc.sliceString(first.from, last.to);
      if (/^ {0,3}(?:\[[^\]\n]+\]:|\[toc\])/im.test(source)) return scanNoteSyntaxContext(transaction.state);
      noteSyntaxContexts.set(transaction.state.doc, previous); return previous;
    }
    const map = item => Object.assign({}, item, { from: transaction.changes.mapPos(item.from, 1), to: transaction.changes.mapPos(item.to, -1) },
      item.contentFrom == null ? {} : { contentFrom: transaction.changes.mapPos(item.contentFrom, 1) },
      item.targetFrom == null ? {} : { targetFrom: transaction.changes.mapPos(item.targetFrom, 1) });
    const blocks = [...previous.index.blocks, ...previous.index.headingBlocks, ...previous.definitions, ...previous.headings];
    const oldBounds = noteSyntaxBounds(transaction.startState.doc, from, to, blocks);
    const doc = transaction.state.doc, mappedBlocks = blocks.map(map);
    let bounds = noteSyntaxBounds(doc, transaction.changes.mapPos(oldBounds.from, -1), transaction.changes.mapPos(oldBounds.to, 1), mappedBlocks);
    let local, source;
    for (;;) {
      source = doc.sliceString(bounds.from, bounds.to);
      local = window.MarkdownMini.noteSyntax.scan(source, { index: true, fragment: bounds.from > 0 });
      if (!local.index.open || bounds.to === doc.length) break;
      const end = Math.min(doc.length, bounds.to + Math.max(4096, bounds.to - bounds.from));
      bounds = noteSyntaxBounds(doc, bounds.from, end, mappedBlocks);
    }
    // Expansion may have consumed unchanged blocks beyond the first region.
    const oldFrom = Math.min(oldBounds.from, transaction.changes.invertedDesc.mapPos(bounds.from, -1));
    const oldTo = Math.max(oldBounds.to, transaction.changes.invertedDesc.mapPos(bounds.to, 1));
    const shift = item => Object.assign({}, item, { from: item.from + bounds.from, to: item.to + bounds.from },
      item.contentFrom == null ? {} : { contentFrom: item.contentFrom + bounds.from });
    const splice = (old, fresh) => old.filter(item => item.to < oldFrom || item.from > oldTo).map(map).concat(fresh.map(shift)).sort((a, b) => a.from - b.from || b.to - a.to);
    const context = { definitions: splice(previous.definitions, local.definitions), tocs: splice(previous.tocs, local.tocs),
      headings: [], index: { blocks: splice(previous.index.blocks, local.index.blocks), uses: splice(previous.index.uses, local.index.uses), headingBlocks: [],
        open: bounds.to === doc.length ? local.index.open : previous.index.open, crossMath: previous.index.crossMath || local.index.crossMath } };
    if (context.tocs.length) {
      if (!previous.tocs.length) {
        context.headings = noteHeadingsFromString(doc.sliceString(0, doc.length), { blocks: context.index.headingBlocks });
      } else {
        const headingBlocks = [];
        const headings = noteHeadingsFromString(source, { fragment: bounds.from > 0, blocks: headingBlocks });
        context.headings = splice(previous.headings, headings);
        context.index.headingBlocks = splice(previous.index.headingBlocks, headingBlocks);
      }
    }
    return rememberNoteSyntaxContext(doc, context);
  }

  function jumpNotePosition(view, position) {
    if (compositionActive(view)) return;
    const at = clamp(position, 0, view.state.doc.length);
    view.__relatumRevealHeadingSection?.(at);
    view.dispatch({ selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    view.focus();
  }

  class NoteFootnoteWidget extends WidgetType {
    constructor(key, number, definition) { super(); this.key = key; this.number = number; this.definition = !!definition; }
    eq(other) { return this.key === other.key && this.number === other.number && this.definition === other.definition; }
    toDOM(view) {
      const span = document.createElement(this.definition ? 'span' : 'sup');
      span.className = this.definition ? 'note-live-footnote-number' : 'note-footnote-ref';
      const link = document.createElement('button'); link.type = 'button'; link.textContent = this.number + (this.definition ? '.' : '');
      link.setAttribute('aria-label', (this.definition ? 'Back to reference: ' : 'Footnote: ') + this.key);
      link.addEventListener('mousedown', event => event.preventDefault());
      link.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        const context = noteSyntaxContext(view.state);
        const target = this.definition ? context.uses.find(use => use.key === this.key) : context.footnotes.get(this.key);
        if (target) jumpNotePosition(view, this.definition ? target.from : target.contentFrom);
      });
      span.appendChild(link); return span;
    }
    ignoreEvent() { return true; }
  }

  class NoteTocWidget extends WidgetType {
    constructor(headings, from) { super(); this.headings = headings; this.from = from; }
    eq(other) { return this.from === other.from && this.headings.length === other.headings.length && this.headings.every((item, index) => {
      const next = other.headings[index]; return item.from === next.from && item.level === next.level && item.label === next.label;
    }); }
    toDOM(view) {
      const wrap = document.createElement('div'); wrap.className = 'note-live-toc';
      wrap.tabIndex = 0; wrap.setAttribute('aria-label', 'Table of contents; double click to edit Markdown');
      wrap.innerHTML = window.MarkdownMini.noteSyntax.tocHtml(this.headings);
      wrap.addEventListener('dblclick', event => { if (!event.target.closest('[data-note-jump]')) { event.preventDefault(); jumpNotePosition(view, this.from); } });
      wrap.addEventListener('mousedown', event => { if (event.target.closest('[data-note-jump]')) event.preventDefault(); });
      const activate = event => {
        const link = event.target.closest('[data-note-jump]'); if (!link) return;
        if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault(); event.stopPropagation(); jumpNotePosition(view, Number(link.dataset.noteJump));
      };
      wrap.addEventListener('click', activate); wrap.addEventListener('keydown', activate); return wrap;
    }
    ignoreEvent() { return true; }
  }

  class NoteBreakWidget extends WidgetType {
    eq() { return true; }
    get lineBreaks() { return 1; }
    toDOM() { return document.createElement('br'); }
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, Number(value) || 0));
  }

  function selectionTouches(selection, from, to) {
    return selection.ranges.some((range) => range.from <= to && range.to >= from);
  }

  function sameStringSet(left, right) {
    if (left.size !== right.size) return false;
    for (const value of left) if (!right.has(value)) return false;
    return true;
  }

  function sourceFingerprint(source) {
    let hash = 5381;
    const value = String(source || '');
    for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) + hash) ^ value.charCodeAt(index);
    return (hash >>> 0).toString(36) + '-' + value.length;
  }

  function isRemoteTarget(target) {
    return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(String(target || '').trim());
  }

  function absoluteImageTarget(target) {
    let value = String(target || '').trim();
    try { value = decodeURIComponent(value); } catch (_) {}
    return /^(?:[a-z]:|file:|[\\/])/i.test(value);
  }

  function previewableImage(target) {
    return !isRemoteTarget(target) || absoluteImageTarget(target);
  }

  function isDangerousTarget(target) {
    return /^\s*(?:javascript|data|vbscript):/i.test(String(target || ''));
  }

  function normalizedImageTarget(raw) {
    let target = String(raw || '').trim();
    if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1).trim();
    const titled = /^(\S+)[ \t]+(?:"[^"]*"|'[^']*')$/.exec(target);
    if (titled) target = titled[1];
    return target;
  }

  function parseMarkdownImage(text) {
    const markdownMini = window.MarkdownMini;
    const parsed = markdownMini && typeof markdownMini.parseImage === 'function'
      ? markdownMini.parseImage(text) : null;
    return parsed && parsed.syntax === 'markdown' ? parsed : null;
  }

  function parseStandaloneImage(text) {
    const markdownMini = window.MarkdownMini;
    const container = /^[ \t]{0,3}>/.test(String(text || '')) ? markdownMini?.noteContainerSource(text) : null;
    const source = container?.depth ? container.text : text;
    const parsed = markdownMini && typeof markdownMini.parseImageBlock === 'function'
      ? markdownMini.parseImageBlock(source)
      : (markdownMini && typeof markdownMini.parseImage === 'function' ? markdownMini.parseImage(source) : null);
    return parsed && container?.depth ? Object.assign(parsed, { container }) : parsed;
  }

  const canvasEnabled = () => !window.RelatumFeatureRuntime || window.RelatumFeatureRuntime.enabled('notes.canvas');
  const mermaidEnabled = () => document.body?.classList?.contains('editor-page')
    || !window.RelatumFeatureRuntime || window.RelatumFeatureRuntime.enabled('notes.mermaid');
  const quizEnabled = () => !window.RelatumFeatureRuntime || window.RelatumFeatureRuntime.enabled('notes.quiz');
  let quizLoader = null, quizSession = null;
  const quizBindings = new Set();
  function quizLifecycle() { quizBindings.forEach(binding => binding.sync()); }
  function quizInputSettled() { quizBindings.forEach(binding => binding.settled()); }
  function watchQuizLifecycle(add) {
    const method = add ? 'addEventListener' : 'removeEventListener';
    document[method]('visibilitychange', quizLifecycle);
    document[method]('relatum:start-workspacechange', quizLifecycle);
    document[method]('relatum:languagechange', quizLifecycle);
    document[method]('compositionstart', quizLifecycle);
    document[method]('compositionend', quizInputSettled);
    window[method]('canvasdesktop:visibility', quizLifecycle);
    window[method]('pagehide', quizPageHide); window[method]('pageshow', quizPageShow);
  }
  function quizPageHide() { quizBindings.forEach(binding => binding.page(false)); }
  function quizPageShow() { quizBindings.forEach(binding => binding.page(true)); }
  function loadQuiz() {
    if (!quizEnabled()) return Promise.reject(new Error('Quiz disabled'));
    if (!quizLoader) {
      const own = document.querySelector('script[src*="note-live-editor.js"]')?.src || new URL('note-live-editor.js', document.baseURI).href;
      const asset = (name, style) => new Promise((resolve, reject) => {
        const element = document.createElement(style ? 'link' : 'script');
        if (style) { element.rel = 'stylesheet'; element.href = new URL(name, own).href; }
        else element.src = new URL(name, own).href;
        element.dataset.noteQuizAsset = name;
        const timer = setTimeout(() => finish(new Error('Quiz resource timed out')), 10000);
        function finish(error) { clearTimeout(timer); element.onload = element.onerror = null; if (error) { element.remove(); reject(error); } else resolve(); }
        element.onload = () => finish(); element.onerror = () => finish(new Error('Quiz resource unavailable')); document.head.append(element);
      });
      quizLoader = Promise.all([
        document.querySelector('link[data-note-quiz-asset="note-quiz.css"]') ? Promise.resolve() : asset('note-quiz.css', true),
        (window.RelatumNoteQuizCore ? Promise.resolve() : asset('note-quiz-core.js')).then(() => window.RelatumNoteQuiz ? undefined : asset('note-quiz.js')),
      ]).then(() => {
        if (!window.RelatumNoteQuizCore || !window.RelatumNoteQuiz) throw new Error('Quiz module did not initialize');
        quizSession ||= window.RelatumNoteQuizCore.createSession(); return window.RelatumNoteQuiz;
      }).catch(error => { quizLoader = null; throw error; });
    }
    return quizLoader;
  }
  function quizFence(block) {
    if (!quizEnabled() || block.language !== 'quiz') return null;
    if (block.source.length > RICH_BLOCK_LIMIT || block.source.split('\n').some(line => line.length > MAX_RICH_LINE)) return null;
    const escape = window.MarkdownMini.escapeHtml;
    return '<div class="note-quiz-carrier" style="min-height:96px" data-quiz-from="' + block.from + '" data-quiz-to="' + block.to + '">'
      + '<template class="note-quiz-raw">' + escape(block.source) + '</template><pre class="note-quiz-fallback" hidden>'
      + escape('```quiz\n' + block.source + '\n```') + '</pre></div>';
  }
  // Cards share the existing fence selection/edit/clipboard machinery. Block
  // IDs and height caches remain separate; Mermaid's renderer is never loaded.
  const editableFence = spec => !!spec && (spec.kind === 'mermaid' || spec.kind === 'cards');
  let cardsToolsLoader = null;
  function loadCardsTools() {
    if (cardsToolsLoader) return cardsToolsLoader;
    const own = document.querySelector('script[src*="note-live-editor.js"]')?.src || new URL('note-live-editor.js', document.baseURI).href;
    function asset(name, style, ready) {
      if (ready?.() || style && Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some(link => link.href === new URL(name, own).href)) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const node = document.createElement(style ? 'link' : 'script');
        node.dataset.cardsToolAsset = name;
        if (style) { node.rel = 'stylesheet'; node.href = new URL(name, own).href; } else node.src = new URL(name, own).href;
        const timer = setTimeout(() => finish(new Error('Cards tools unavailable')), 15000);
        function finish(error) { clearTimeout(timer); node.onload = node.onerror = null; if (error) { node.remove(); reject(error); } else resolve(); }
        node.onload = () => finish(); node.onerror = () => finish(new Error('Cards tools unavailable')); document.head.append(node);
      });
    }
    cardsToolsLoader = Promise.all([asset('review-controls.css', true), asset('note-cards-tools.css', true),
      asset('review-controls.js', false, () => !!window.RelatumReviewControls).then(() => asset('note-cards-tools.js', false, () => !!window.RelatumNoteCardsTools))])
      .then(() => { if (!window.RelatumNoteCardsTools) throw new Error('Cards tools unavailable'); return window.RelatumNoteCardsTools; })
      .catch(error => { cardsToolsLoader = null; throw error; });
    return cardsToolsLoader;
  }
  function noteFence(block) {
    return block.language === 'cards' ? window.RelatumNoteCards?.render(block.source)?.html ?? null : quizFence(block);
  }
  function attachNoteCards(root, options = {}) {
    if (options.source === undefined && !root.matches('.note-cards')) {
      const bindings = Array.from(root.querySelectorAll('.note-cards'), card => attachNoteCards(card, options));
      return { resume() { bindings.forEach(binding => binding.resume()); }, destroy() { bindings.forEach(binding => binding.destroy()); } };
    }
    return window.RelatumNoteCards.attach(root, Object.assign({
      async typeset(node, current) {
        const nodes = node.matches('.note-cards') ? [node] : Array.from(node.querySelectorAll('.note-cards'));
        if (nodes.length) await typesetMathNodes(nodes, current);
      },
    }, options));
  }
  function attachNoteQuiz(root, options) {
    const entries = new Map(); let disposed = false, pageActive = true, isolatedSession = null, observer = null, mutation = null;
    const foreground = () => !disposed && pageActive && root.isConnected && quizEnabled() && !root.closest('[hidden]')
      && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
      && (!root.closest('.note-workspace') || document.body.dataset.startWorkspace === 'notes') && options.isCurrent();
    const visible = element => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight; };
    async function typeset(node, current, onLayout) {
      if (!current()) return () => {};
      await options.whenSettled?.();
      if (!current()) return () => {};
      const rendered = await typesetMath(node, current);
      const cleanup = () => { try { window.MathJax?.typesetClear?.([node]); } catch (_) {} };
      if (rendered) onLayout();
      return cleanup;
    }
    async function start(entry) {
      if (!entry || entry.control || entry.loading || entry.failed || !foreground() || !visible(entry.element)) return;
      entry.loading = true;
      try {
        await options.whenSettled?.();
        if (!foreground() || !visible(entry.element)) return;
        const runtime = await loadQuiz();
        if (!foreground() || !entries.has(entry.element) || !visible(entry.element)) return;
        const session = options.isolated ? isolatedSession ||= window.RelatumNoteQuizCore.createSession() : quizSession;
        entry.element.style.removeProperty('min-height');
        entry.control = runtime.attach(entry.element, {
          source: entry.source, range: entry.range, getRange: options.getRange, notePath: options.notePath || '', session,
          language: () => document.documentElement.lang,
          renderText: source => window.MarkdownMini.renderLabelResult(source, { links: true, noteSyntax: true }),
          typesetMath: (node, current, layout) => typeset(node, current, layout).catch(() => () => {}),
          isCurrent: () => foreground() && !entry.element.closest('[hidden]'), onLayout: options.onLayout, onEdit: options.onEdit, onLink: options.onLink,
        });
        entry.language = document.documentElement.lang;
        observer?.unobserve(entry.element);
      } catch (_) {
        if (!foreground()) return;
        entry.failed = true;
        const fallback = entry.element.querySelector('.note-quiz-fallback'); if (fallback) fallback.hidden = false;
        entry.element.style.removeProperty('min-height');
        const button = document.createElement('button'); button.type = 'button'; button.dataset.noteQuizRetry = 'true';
        button.textContent = document.documentElement.lang.startsWith('en') ? 'Quiz unavailable. Retry' : '选择题暂未加载，点击重试';
        button.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
        button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); entry.failed = false; button.remove(); start(entry); });
        entry.element.append(button); options.onLayout?.();
      } finally { entry.loading = false; }
    }
    const binding = {
      sync() {
        if (disposed) return;
        const active = foreground();
        entries.forEach(entry => {
          if (entry.control) {
            if (!active || entry.element.closest('[hidden]')) entry.control.suspend();
            else {
              entry.control.resume();
              if (entry.language !== document.documentElement.lang) { entry.language = document.documentElement.lang; entry.control.update(entry.source, entry.range); }
            }
          } else if (active) start(entry);
        });
      },
      page(active) { pageActive = active; binding.sync(); },
      settled() { Promise.resolve(options.whenSettled?.()).then(() => binding.sync()).catch(() => {}); },
    };
    Promise.resolve().then(() => {
      if (disposed) return;
      observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(changes => {
        changes.forEach(change => { if (change.isIntersecting) start(entries.get(change.target)); });
      }) : null;
      const carriers = root.matches('.note-quiz-carrier') ? [root] : Array.from(root.querySelectorAll('.note-quiz-carrier'));
      carriers.forEach((element, index) => {
        const entry = { element, source: element.querySelector('.note-quiz-raw')?.content.textContent || '',
          range: options.range || (options.isolated ? { from: index, to: index + 1 } : { from: Number(element.dataset.quizFrom), to: Number(element.dataset.quizTo) }), control: null, loading: false, failed: false };
        entries.set(element, entry); observer?.observe(element);
      });
      if (!entries.size) return;
      if (!quizBindings.size) watchQuizLifecycle(true); quizBindings.add(binding);
      mutation = new MutationObserver(() => binding.sync());
      for (let parent = root.parentElement; parent; parent = parent.parentElement) mutation.observe(parent, { attributes: true, attributeFilter: ['hidden', 'data-start-workspace'] });
      binding.sync();
    });
    return { sync: binding.sync, destroy() {
      if (disposed) return; disposed = true; observer?.disconnect(); mutation?.disconnect();
      entries.forEach(entry => {
        entry.control?.destroy();
        if (entry.element.isConnected) {
          const raw = document.createElement('template'); raw.className = 'note-quiz-raw'; raw.content.textContent = entry.source;
          const fallback = document.createElement('pre'); fallback.className = 'note-quiz-fallback'; fallback.hidden = true; fallback.textContent = '```quiz\n' + entry.source + '\n```';
          entry.element.style.minHeight = '96px';
          entry.element.classList.remove('note-quiz', 'has-quiz-edit'); entry.element.removeAttribute('data-quiz-state'); entry.element.replaceChildren(raw, fallback);
        }
      }); entries.clear(); isolatedSession?.clear();
      quizBindings.delete(binding); if (!quizBindings.size) watchQuizLifecycle(false);
    } };
  }
  let noteMermaidPromise = null;
  function loadNoteMermaid() {
    if (!mermaidEnabled()) return Promise.reject(new Error('Mermaid disabled'));
    if (window.RelatumNoteMermaid) return Promise.resolve(window.RelatumNoteMermaid);
    if (!noteMermaidPromise) noteMermaidPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const own = document.querySelector('script[src*="note-live-editor.js"]')?.src || new URL('note-live-editor.js', document.baseURI).href;
      let timeout;
      const finish = error => {
        clearTimeout(timeout); script.onload = script.onerror = null;
        if (error) { script.remove(); reject(error); } else resolve(window.RelatumNoteMermaid);
      };
      script.src = new URL('note-mermaid.js', own).href;
      script.onload = () => finish(window.RelatumNoteMermaid ? null : new Error('Diagram module did not initialize'));
      script.onerror = () => finish(new Error('Offline diagram module could not be loaded'));
      timeout = setTimeout(() => finish(new Error('Offline diagram module timed out')), 10000);
      document.head.append(script);
    }).catch(error => { noteMermaidPromise = null; throw error; });
    return noteMermaidPromise;
  }

  // Widgets are still detached during toDOM(). Observe first, then validate after
  // insertion. No adapter or engine is requested for a hidden/preloaded editor.
  function attachNoteMermaid(root, options) {
    let disposed = false, paused = false, pageActive = true, loading = false, failed = false, adapter = null;
    let observer = null, mutation = null, errorBox = null;
    const current = () => !disposed && !paused && pageActive && mermaidEnabled() && root.isConnected && !root.closest('[hidden]')
      && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
      && (!root.closest('.note-workspace') || document.body.dataset.startWorkspace === 'notes') && options.isCurrent();
    const visible = () => Array.from(root.querySelectorAll('.mermaid-diagram')).some(el => {
      const source = el.querySelector('.mermaid-source');
      const box = el.getBoundingClientRect(); return (source?.content?.textContent || source?.textContent || '').trim()
        && box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight;
    });
    const events = [[document, 'visibilitychange'], [window, 'canvasdesktop:visibility'],
      [document, 'relatum:start-workspacechange']];
    const pagehide = () => { pageActive = false; };
    const pageshow = () => { pageActive = true; start(); };
    const inputSettled = () => Promise.resolve(options.whenSettled?.()).then(start);
    const unwatch = () => {
      observer?.disconnect(); mutation?.disconnect(); observer = mutation = null;
      events.forEach(([target, name]) => target.removeEventListener(name, start));
      window.removeEventListener('pagehide', pagehide); window.removeEventListener('pageshow', pageshow);
      document.removeEventListener('compositionend', inputSettled);
    };
    function start() {
      if (loading || failed || adapter || !current() || !visible()) return;
      loading = true;
      Promise.resolve().then(() => options.whenSettled?.()).then(() => {
        if (!current() || !visible()) return;
        return loadNoteMermaid().then(runtime => {
          if (!current()) return;
          errorBox?.remove(); unwatch(); adapter = runtime.attach(root, options);
        });
      }).catch(error => {
        if (!current()) return;
        failed = true;
        const english = window.RelatumI18n?.language === 'en';
        errorBox = document.createElement('div'); errorBox.className = 'note-mermaid-error';
        const message = document.createElement('p'); message.textContent = (english ? 'Diagram unavailable: ' : '图表暂未显示：') + String(error.message || error);
        const button = document.createElement('button'); button.type = 'button'; button.dataset.noteMermaidControl = 'retry'; button.textContent = english ? 'Retry' : '重试';
        button.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
        button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); failed = false; errorBox.remove(); start(); });
        errorBox.append(message, button); root.querySelector('.mermaid-diagram')?.prepend(errorBox); options.onLayout?.();
      }).finally(() => { loading = false; });
    }
    Promise.resolve().then(() => {
      if (disposed) return;
      observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(start) : null;
      root.querySelectorAll('.mermaid-diagram').forEach(el => observer?.observe(el));
      mutation = new MutationObserver(start);
      for (let parent = root.parentElement; parent; parent = parent.parentElement) mutation.observe(parent, { attributes: true, attributeFilter: ['hidden', 'data-start-workspace'] });
      events.forEach(([target, name]) => target.addEventListener(name, start));
      window.addEventListener('pagehide', pagehide); window.addEventListener('pageshow', pageshow); start();
      document.addEventListener('compositionend', inputSettled);
    });
    return { update(source, language) {
      const diagram = root.querySelector('.mermaid-diagram'), carrier = diagram?.querySelector('.mermaid-source');
      if (carrier?.content && carrier.content.textContent !== source) carrier.content.textContent = source;
      else if (carrier && !carrier.content && carrier.textContent !== source) carrier.textContent = source;
      if (diagram && diagram.dataset.mermaidLang !== (language || 'mermaid')) diagram.dataset.mermaidLang = language || 'mermaid';
      adapter?.update(source, language);
    }, suspend() { paused = true; adapter?.suspend(); }, resume() { paused = false; if (adapter) adapter.resume(); else start(); },
      destroy() { if (disposed) return; disposed = true; unwatch(); adapter?.destroy(); errorBox?.remove(); } };
  }
  const canvasImage = parsed => !!window.MarkdownMini?.isCanvasImage(parsed);
  let canvasRuntimePromise = null;
  function loadCanvasRuntime() {
    if (!canvasEnabled()) return Promise.reject(new Error('Canvas disabled'));
    if (window.RelatumNoteCanvas) return Promise.resolve(window.RelatumNoteCanvas);
    if (!canvasRuntimePromise) canvasRuntimePromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const own = document.querySelector('script[src*="note-live-editor.js"]')?.src || new URL('note-live-editor.js', document.baseURI).href;
      script.src = new URL('note-canvas/runtime.js', own).href;
      script.onload = () => resolve(window.RelatumNoteCanvas); script.onerror = () => { script.remove(); canvasRuntimePromise = null; reject(new Error('画布模块加载失败')); };
      document.head.appendChild(script);
    });
    return canvasRuntimePromise;
  }

  class CanvasBlockWidget extends WidgetType {
    constructor(spec, path, options, coordinator, selected) {
      super(); Object.assign(this, { spec, path, options, coordinator, selected });
    }
    eq(other) { return this.spec.id === other.spec.id && this.spec.from === other.spec.from && this.spec.source === other.spec.source && this.path === other.path && this.selected === other.selected && this.spec.calloutContext === other.spec.calloutContext; }
    configuration(view, frame) {
      const resolve = () => {
        const current = this.coordinator.spec(view, this.spec.id);
        return current && canvasImage(parseStandaloneImage(current.source)) ? current : null;
      };
      const parsed = parseStandaloneImage(this.spec.source);
      const target = window.MarkdownMini.canvasTarget(this.path, parsed.target);
      const ordinal = window.MarkdownMini.canvasReferences(view.state.doc.sliceString(0, this.spec.from))
        .filter(ref => window.MarkdownMini.canvasTarget(this.path, ref.parsed.target).toLowerCase() === target.toLowerCase()).length;
      return { note: this.path, parsed, ordinal, source: this.spec.source, selected: this.selected, readOnly: false, resolve,
        select: () => { const range = resolve(); if (range && !compositionActive(view)) view.dispatch({ selection: EditorSelection.range(range.from, range.to) }); },
        maxWidth: () => view.contentDOM.getBoundingClientRect().right - frame.getBoundingClientRect().left,
        measure: () => { if (view.dom.isConnected && !compositionActive(view)) view.requestMeasure(); },
        resize: (width, height) => {
          const current = resolve(); if (!current || compositionActive(view)) return;
          const replacement = window.MarkdownMini.wrapNoteContainer(window.MarkdownMini.serializeImage(parseStandaloneImage(current.source), { width, height }), current.container);
          view.dispatch({ changes: { from: current.from, to: current.to, insert: replacement },
            selection: EditorSelection.range(current.from, current.from + replacement.length), userEvent: 'input.note-canvas-size' });
        },
        remove: () => { const current = resolve(); if (current && !compositionActive(view)) view.dispatch({ changes: { from: current.from, to: current.to, insert: '' }, selection: EditorSelection.cursor(current.from), userEvent: 'delete' }); },
        onContextMenu: payload => this.options.onCanvasContextMenu?.(payload),
      };
    }
    toDOM(view) {
      const wrap = document.createElement('div'); wrap.className = 'note-live-rich-block is-canvas';
      const frame = document.createElement('div'); frame.className = 'note-live-image-frame is-block has-explicit-size'; wrap.appendChild(frame);
      const parsed = parseStandaloneImage(this.spec.source), width = parsed.width || 640, height = parsed.height || width * 9 / 16;
      frame.style.cssText = `display:block;width:${width}px;max-width:100%;aspect-ratio:${width}/${height};border-radius:7px`;
      frame.classList.toggle('is-selected', !!this.selected);
      decorateNestedCalloutWidget(wrap, view, this.spec, this.coordinator);
      const holder = { widget: this, destroyed: false }; wrap.__canvasWidget = holder;
      const mount = () => {
        const observer = new IntersectionObserver(entries => {
          if (!entries.some(entry => entry.isIntersecting) || holder.destroyed) return;
          observer.disconnect();
          loadCanvasRuntime().then(runtime => {
            if (!holder.destroyed && wrap.isConnected) { holder.adapter = runtime.mount(frame, holder.widget.configuration(view, frame)); }
          }).catch(error => { if (!holder.destroyed) { frame.textContent = error.message; view.requestMeasure(); } });
        });
        observer.observe(wrap);
        return () => observer.disconnect();
      };
      holder.dispose = this.options.mountWhenPresented ? this.options.mountWhenPresented(wrap, mount) : mount();
      return wrap;
    }
    updateDOM(wrap, view) {
      const holder = wrap.__canvasWidget;
      if (!holder || holder.widget.path !== this.path || holder.widget.spec.id !== this.spec.id) return false;
      const previous = parseStandaloneImage(holder.widget.spec.source), next = parseStandaloneImage(this.spec.source);
      if (!previous || !next || window.MarkdownMini.canvasTarget(this.path, previous.target).toLowerCase() !== window.MarkdownMini.canvasTarget(this.path, next.target).toLowerCase()) return false;
      holder.widget = this; holder.adapter?.update(this.configuration(view, wrap.firstChild));
      decorateNestedCalloutWidget(wrap, view, this.spec, this.coordinator);
      wrap.firstChild.classList.toggle('is-selected', !!this.selected); return true;
    }
    destroy(wrap) { const holder = wrap?.__canvasWidget; if (holder) { holder.destroyed = true; holder.dispose?.(); holder.adapter?.destroy(); } }
    ignoreEvent() { return true; }
  }

  function fenceStart(text) {
    const match = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)[^\n]*$/.exec(text);
    return match ? {
      marker: match[1],
      label: String(match[2] || ''),
      language: String(match[2] || '').toLowerCase(),
    } : null;
  }

  function isFenceEnd(text, opener) {
    const match = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(text);
    return !!match && match[1][0] === opener.marker[0] && match[1].length >= opener.marker.length;
  }

  function sameLineBlockMath(text) {
    const source = String(text || '').trim();
    if (source.startsWith('\\[')) {
      const range = window.MarkdownMini.mathRanges(source)[0];
      return range && range.display && range.from === 0 && range.to === source.length && range.body.trim() ? { source, body: range.body } : null;
    }
    if (source.length <= 4 || !source.startsWith('$$')) return null;
    for (let index = 2; index < source.length - 1; index += 1) {
      if (source[index] !== '$' || source[index + 1] !== '$' || escapedAt(source, index)) continue;
      if (source.slice(index + 2).trim()) return null;
      const body = source.slice(2, index);
      return body.trim() ? { source, body } : null;
    }
    return null;
  }

  function parseCalloutSource(source) {
    const first = String(source || '').split(/\r?\n/, 1)[0];
    const quote = window.MarkdownMini.quoteLine(first);
    return quote.depth ? window.MarkdownMini.parseNoteBlockHeader(quote.text) : null;
  }

  // Keep Lezer's lazy quote continuation rules in reading mode too. Positions
  // stay in the original Markdown; only the renderer's block boundaries change.
  function readingCallouts(source, tree) {
    const starts = [0];
    for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1)) starts.push(at + 1);
    const lineAt = position => {
      let low = 0, high = starts.length;
      while (low + 1 < high) { const mid = (low + high) >> 1; if (starts[mid] <= position) low = mid; else high = mid; }
      return low;
    };
    const ranges = [];
    (tree || headingParser().parse(source)).iterate({ enter(node) {
      if (/^(?:FencedCode|CodeBlock|IndentedCode|HTMLBlock)$/.test(node.name)) return false;
      if (node.name === 'Blockquote' && node.to - node.from <= RICH_BLOCK_LIMIT && parseCalloutSource(source.slice(node.from, node.to))) {
        ranges.push({ startLine: lineAt(node.from), endLine: lineAt(Math.max(node.from, node.to - 1)) });
      }
    } });
    return ranges;
  }

  const calloutTrees = new WeakMap();
  function calloutDescriptor(spec) {
    return spec.calloutStyle?.descriptor || window.MarkdownMini.noteBlock(spec.type, spec.title, spec.suffix);
  }
  function calloutTree(specs, doc) {
    let entries = calloutTrees.get(specs);
    if (entries) return entries;
    entries = []; const stack = [];
    for (const spec of specs) {
      if (spec.kind !== 'callout') continue;
      while (stack.length && (stack[stack.length - 1].spec.to < spec.to || stack[stack.length - 1].spec.to <= spec.from)) stack.pop();
      const parent = stack[stack.length - 1];
      const entry = { spec, parent, descriptor: calloutDescriptor(spec),
        start: doc.lineAt(spec.from).number, end: doc.lineAt(Math.max(spec.from, spec.to - 1)).number, nested: !!parent };
      entry.colors = spec.calloutStyle?.colors || Object.fromEntries(entry.descriptor.style.split(';').filter(Boolean).map(pair => pair.split(':')));
      if (parent) { parent.nested = true; entry.chain = parent.chain.concat(entry); } else entry.chain = [entry];
      entries.push(entry); stack.push(entry);
    }
    calloutTrees.set(specs, entries); return entries;
  }

  function calloutLayout(view, specs, coordinator) {
    const entries = calloutTree(specs, view.state.doc), layout = new Map(), hiddenHeaders = new Set(), hidden = [];
    const inputActive = view.hasFocus || compositionActive(view);
    for (const entry of entries) {
      const parent = entry.parent && layout.get(entry.parent);
      const collapsed = calloutCollapsed(entry.spec, coordinator);
      const blocked = !!parent && (parent.blocked || parent.collapsed);
      let hideHeader = false;
      if (entry.descriptor.color && !entry.descriptor.title && entry.start < entry.end) {
        const header = view.state.doc.line(entry.start);
        hideHeader = !inputActive || !selectionTouches(view.state.selection, header.from, header.to);
      }
      layout.set(entry, { blocked, collapsed, hideHeader, first: entry.start, last: collapsed ? entry.start : entry.end });
      if (!blocked && hideHeader) hiddenHeaders.add(entry.start);
      if (!blocked && collapsed && entry.start < entry.end) hidden.push({ from: entry.start + 1, to: entry.end });
    }
    const visible = (number, direction) => {
      // Collapsed ranges are disjoint (descendants of a fold are blocked).
      let low = 0, high = hidden.length;
      while (low < high) { const mid = (low + high) >> 1; if (hidden[mid].to < number) low = mid + 1; else high = mid; }
      if (hidden[low] && hidden[low].from <= number) number = direction > 0 ? hidden[low].to + 1 : hidden[low].from - 1;
      while (hiddenHeaders.has(number)) number += direction;
      return number;
    };
    for (const entry of entries) {
      const value = layout.get(entry);
      value.first = visible(value.first, 1); value.last = visible(value.last, -1);
    }
    return { entries, layout, hiddenHeaders, bySpec: new Map(entries.map(entry => [entry.spec, entry])) };
  }

  // Each native line paints the complete ancestor stack. CSS backgrounds follow
  // wrapped line height without DOM overlays, extra measurements or idle work.
  function layeredCalloutStyle(chain, layout, fromLine, toLine = fromLine, continuationBefore = false, continuationAfter = false) {
    const light = [], dark = [];
    let top = 0, bottom = 0, firstCount = 0, lastCount = 0;
    const images = (color, inset, y1, y2, first, last, radius, inner = false) => {
      const r = inner ? 'calc(var(' + radius + ') - 1px)' : 'var(' + radius + ')', x = inset + 'px', y = y1 + 'px', b = y2 + 'px';
      const height = 'calc(100% - ' + y + ' - ' + b + ')';
      const pieces = ['linear-gradient(' + color + ',' + color + ') left calc(' + x + ' + ' + r + ') top ' + y + ' / calc(100% - ' + (inset * 2) + 'px - ' + r + ' - ' + r + ') ' + height + ' no-repeat'];
      for (const side of ['left', 'right']) {
        const cap = 'calc(' + y + (first ? ' + ' + r : '') + ')';
        pieces.push('linear-gradient(' + color + ',' + color + ') ' + side + ' ' + x + ' top ' + cap + ' / ' + r + ' calc(100% - ' + y + ' - ' + b + (first ? ' - ' + r : '') + (last ? ' - ' + r : '') + ') no-repeat');
        if (first) pieces.push('radial-gradient(circle at ' + (side === 'left' ? 'right' : 'left') + ' bottom,' + color + ' calc(' + r + ' - .5px),transparent ' + r + ') ' + side + ' ' + x + ' top ' + y + ' / ' + r + ' ' + r + ' no-repeat');
        if (last) pieces.push('radial-gradient(circle at ' + (side === 'left' ? 'right' : 'left') + ' top,' + color + ' calc(' + r + ' - .5px),transparent ' + r + ') ' + side + ' ' + x + ' bottom ' + b + ' / ' + r + ' ' + r + ' no-repeat');
      }
      return pieces.join(',');
    };
    chain.forEach((entry, index) => {
      const value = layout.get(entry), first = !continuationBefore && value.first >= fromLine && value.first <= toLine,
        last = !continuationAfter && value.last >= fromLine && value.last <= toLine;
      if (index && first && !firstCount) top += 12;
      if (index && last && !lastCount) bottom += 12;
      const colors = entry.colors;
      const radius = entry.descriptor.color ? '--note-color-callout-radius' : '--note-callout-radius';
      const paint = (color, border) => entry.descriptor.input === 'white'
        ? images(color, index * 16 + 1, top + (first ? 1 : 0), bottom + (last ? 1 : 0), first, last, radius, true) + ','
          + images(border, index * 16, top, bottom, first, last, radius)
        : images(color, index * 16, top, bottom, first, last, radius);
      light.unshift(paint(colors['--note-block-bg-light'], 'var(--note-theme-line, #E5E5E5)'));
      dark.unshift(paint(colors['--note-block-bg-dark'], 'var(--note-theme-line, #444444)'));
      if (first) { firstCount++; top += 12; }
      if (last) { lastCount++; bottom += 12; }
    });
    const inner = chain[chain.length - 1], value = layout.get(inner);
    const bodyFirst = continuationBefore || fromLine === inner.start + 1 && value.first !== fromLine;
    return '--note-callout-layers-light:' + light.join(',') + ';--note-callout-layers-dark:' + dark.join(',') + ';'
      + '--note-callout-layer-top:' + top + 'px;'
      + '--note-callout-layer-bottom:' + bottom + 'px;'
      + '--note-callout-layer-body-gap:' + (bodyFirst ? '1em' : '0px') + ';'
      + '--note-callout-layer-left:' + ((chain.length - 1) * 16 + 24) + 'px;--note-callout-layer-right:' + ((chain.length - 1) * 16 + 12) + 'px;';
  }

  function decorateNestedCalloutWidget(dom, view, spec, coordinator) {
    dom.classList.remove('note-live-callout-layered');
    const specs = view.state.field(coordinator.field, false)?.specs;
    if (!specs) return;
    const model = calloutLayout(view, specs, coordinator);
    let entry;
    for (let index = model.entries.length - 1; index >= 0; index--) {
      const item = model.entries[index], value = model.layout.get(item);
      if (item.spec.from <= spec.from && item.spec.to >= spec.to && !value.blocked && !value.collapsed
          && (item.nested || item.descriptor.input === 'white' || spec.kind !== 'math')) { entry = item; break; }
    }
    if (!entry) return;
    dom.classList.add('note-live-callout-layered');
    dom.style.cssText += layeredCalloutStyle(entry.chain, model.layout, view.state.doc.lineAt(spec.from).number,
      view.state.doc.lineAt(Math.max(spec.from, spec.to - 1)).number, dom.classList.contains('note-live-math-preview') || dom.classList.contains('note-live-mermaid-preview') || dom.classList.contains('note-live-cards-preview'));
  }

  const frontmatterCache = new WeakMap();
  function documentFrontmatter(doc) {
    if (frontmatterCache.has(doc)) return frontmatterCache.get(doc);
    const prefix = doc.sliceString(0, Math.min(doc.length, 6));
    const value = /^\uFEFF?---\r?\n/.test(prefix)
      ? window.MarkdownMini.frontmatter(doc.sliceString(0, Math.min(doc.length, 65536))) : null;
    frontmatterCache.set(doc, value);
    return value;
  }

  let noteHeadingParser = null;
  function headingParser() { return noteHeadingParser ||= markdownLanguage.parser.configure(plainParagraphExtension); }
  function* parseHeadingTree(source) {
    const parsing = headingParser().startParse(source);
    let tree;
    while (!(tree = parsing.advance())) yield;
    return tree;
  }

  // The same source index serves the lazy outline and the reading surface.
  // Keep this generator DOM-free and yield between parser/scan steps so a long
  // note does not force full-document parsing into CodeMirror's input listener.
  function* scanNoteHeadings(value, options) {
    const source = window.MarkdownMini.structure.normalizeSource(value);
    let tree = options?.initialTree || (yield* parseHeadingTree(source));
    const protectedRanges = [], inlineCode = [], customRanges = [];
    let matchedTableCount = 0;
    const protectedName = /^(?:FencedCode|CodeBlock|IndentedCode|HTMLBlock|CommentBlock|Blockquote|BulletList|OrderedList|Table)$/;
    for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
      if (protectedName.test(node.name)) protectedRanges.push({ from: node.from, to: node.to, kind: node.name });
      else {
        const cursor = node.cursor();
        do {
          if (cursor.name === 'InlineCode') inlineCode.push({ from: cursor.from, to: cursor.to });
          yield;
        // A node cursor can leave its starting subtree. Stop before the next
        // block, otherwise every paragraph visits the rest of the document.
        } while (cursor.next() && cursor.from < node.to);
      }
      yield;
    }
    const metadata = options?.fragment ? null : window.MarkdownMini.frontmatter(source);
    if (metadata) customRanges.push(metadata);
    // Inline code spans are disjoint and source-ordered. A formula/comment
    // check only needs the first span ending after its start, even in long
    // notes with thousands of code spans outside the current line.
    const overlapsInlineCode = (from, to) => {
      let low = 0, high = inlineCode.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (inlineCode[middle].to <= from) low = middle + 1;
        else high = middle;
      }
      return low < inlineCode.length && inlineCode[low].from < to;
    };
    const guards = [...protectedRanges, ...inlineCode, ...(metadata ? [metadata] : [])].sort((a, b) => a.from - b.from);
    let guardIndex = 0, offset = 0, comment = null, math = null;
    const guarded = (position) => {
      while (guardIndex < guards.length && guards[guardIndex].to <= position) guardIndex++;
      return guardIndex < guards.length && guards[guardIndex].from <= position;
    };
    const lines = source.split('\n');
    for (let number = 0; number < lines.length; number++) {
      const line = lines[number];
      const end = offset + line.length;
      if (math) {
        if (line.trim() === math.close) { customRanges.push({ from: math.from, to: end }); math = null; }
      } else if (!guarded(offset) || guards[guardIndex]?.kind === 'Table') {
        const trimmed = line.trim();
        const table = window.MarkdownTable;
        // Relatum accepts literal pipes in code/math and heading-looking table
        // cells that Lezer may end the table before. Match the shared grid scan.
        if (!comment && table && line.length <= MAX_RICH_LINE && number + 1 < lines.length
            && table.rowHasDelimiter(line) && table.isSeparatorLine(lines[number + 1])) {
          let close = number + 2, length = line.length + lines[number + 1].length + 1;
          while (close < lines.length && length <= RICH_BLOCK_LIMIT && lines[close].length <= MAX_RICH_LINE
              && lines[close].trim() && table.rowHasDelimiter(lines[close])) {
            length += lines[close].length + 1; close++; yield;
          }
          if (length <= RICH_BLOCK_LIMIT) {
            const range = { from: offset, to: offset + length };
            const guard = guards[guardIndex];
            // Blanking an already recognized, isolated table cannot expose a heading.
            if (guard?.kind === 'Table' && guard.from <= range.from && guard.to >= range.to
                && !lines[number - 1]?.trim() && !lines[close]?.trim()) matchedTableCount++;
            customRanges.push(range);
            offset += length + 1; number = close - 1; yield; continue;
          }
        }
        if (options?.sections && !comment && line.includes('![[')) {
          const reference = window.MarkdownMini.parseNoteSectionEmbed(line);
          if (reference && !guarded(offset + line.indexOf('!'))) options.sections.push({ ...reference, line: number, from: offset });
        }
        if (!comment && (trimmed === '$$' || trimmed === '\\[')) math = { from: offset, close: trimmed === '$$' ? '$$' : '\\]' };
        else if (!comment && (/^\$\$.+\$\$$/.test(trimmed) || /^\\\[.+\\\]$/.test(trimmed))) customRanges.push({ from: offset, to: end });
        else {
          const markers = /<!--|-->|%%/g;
          const inlineMath = /<!--|%%/.test(line) ? window.MarkdownMini.mathRanges(line).filter(range =>
            !overlapsInlineCode(offset + range.from, offset + range.to)) : [];
          let marker;
          while ((marker = markers.exec(line))) {
            const position = offset + marker.index;
            if (guarded(position)) continue;
            if (!comment && inlineMath.some(range => range.from <= marker.index && range.to >= marker.index + marker[0].length)) continue;
            if (comment) {
              if (marker[0] === comment.close) { customRanges.push({ from: comment.from, to: position + marker[0].length }); comment = null; }
            } else if (marker[0] !== '-->') comment = { from: position, close: marker[0] === '<!--' ? '-->' : '%%' };
          }
        }
      }
      offset = end + 1;
      yield;
    }
    if (comment) customRanges.push({ from: comment.from, to: source.length });
    if (math) customRanges.push({ from: math.from, to: source.length });
    if (options?.blocks) {
      for (const range of protectedRanges) options.blocks.push(range);
      for (const range of customRanges) options.blocks.push(range);
    }
    let visibleSource = source;
    if (customRanges.length > matchedTableCount) {
      const ranges = [...protectedRanges, ...customRanges].sort((a, b) => a.from - b.from), merged = [];
      for (const range of ranges) {
        const last = merged[merged.length - 1];
        if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
        else merged.push({ from: range.from, to: range.to });
      }
      const pieces = []; let position = 0;
      for (const range of merged) {
        pieces.push(source.slice(position, range.from));
        for (let start = range.from; start < range.to; start += 16384) {
          pieces.push(source.slice(start, Math.min(range.to, start + 16384)).replace(/[^\n]/g, ' '));
          yield;
        }
        position = range.to;
      }
      pieces.push(source.slice(position)); visibleSource = pieces.join('');
      tree = yield* parseHeadingTree(visibleSource);
    }
    const headings = [];
    for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
      const heading = /^(?:ATXHeading([1-6])|SetextHeading([12]))$/.exec(node.name);
      if (!heading) { yield; continue; }
      const cursor = node.cursor(); let omitted = [];
      const labelCode = [];
      let textFrom = node.from, textTo = node.to;
      do {
        if (cursor.name === 'HeaderMark') {
          if (heading[1] && cursor.from === node.from) textFrom = cursor.to;
          else textTo = Math.min(textTo, cursor.from);
        } else if (/^(?:EmphasisMark|CodeMark|StrikethroughMark|LinkMark|LinkTitle)$/.test(cursor.name)
            || cursor.name === 'URL' && cursor.node.parent?.name !== 'Autolink') omitted.push({ from: cursor.from, to: cursor.to });
        if (cursor.name === 'InlineCode') labelCode.push({ from: cursor.from, to: cursor.to });
        yield;
      } while (cursor.next() && cursor.from < node.to);
      const text = visibleSource.slice(textFrom, textTo).trim().replace(/\n/g, ' ');
      const rawText = visibleSource.slice(textFrom, textTo);
      const literals = labelCode.map(range => {
        const value = visibleSource.slice(range.from, range.to), marks = /^`+/.exec(value)[0].length;
        return { from: range.from, to: range.to, text: value.slice(marks, -marks).replace(/\n/g, ' '), literal: true };
      });
      window.MarkdownMini.mathRanges(rawText).forEach(range => {
        const from = textFrom + range.from, to = textFrom + range.to;
        if (!literals.some(code => code.from < to && code.to > from)) literals.push({ from, to, text: rawText.slice(range.from, range.to), literal: true });
      });
      const wikis = [];
      for (const match of rawText.matchAll(/\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g)) {
        const from = textFrom + match.index;
        if (!literals.some(range => range.from < from + match[0].length && range.to > from)) wikis.push({ from, to: from + match[0].length, text: match[2] || match[1] });
      }
      const replacements = [...literals, ...wikis];
      omitted = omitted.filter(range => !replacements.some(item => item.from < range.to && item.to > range.from)).concat(replacements).sort((a, b) => a.from - b.from);
      const unescape = value => value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, '$1');
      let label = '', position = textFrom;
      for (const range of omitted) {
        if (range.to <= textFrom || range.from >= textTo) continue;
        label += unescape(visibleSource.slice(position, range.from)) + (range.literal ? range.text : unescape(range.text || '')); position = range.to;
      }
      label += unescape(visibleSource.slice(position, textTo));
      label = label.replace(/\s+/g, ' ').trim();
      if (label) headings.push({ from: node.from, to: node.to, level: Number(heading[1] || heading[2]), text, label });
      yield;
    }
    return headings;
  }

  function noteHeadingsFromString(source, options) {
    const scan = scanNoteHeadings(source, options);
    let step;
    do { step = scan.next(); } while (!step.done);
    return step.value;
  }

  function headingSections(headings, length) {
    const stack = [], sections = new Array(headings.length);
    for (let index = headings.length - 1; index >= 0; index--) {
      const heading = headings[index];
      while (stack.length && stack[stack.length - 1].level > heading.level) stack.pop();
      sections[index] = { ...heading, end: stack[stack.length - 1]?.from ?? length };
      stack.push(heading);
    }
    return sections;
  }

  function decodeSectionFragment(value) {
    try { return decodeURIComponent(value); } catch (error) { return value; }
  }

  function headingKey(value) { return String(value).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase(); }

  function matchHeading(headings, fragment) {
    const wanted = headingKey(decodeSectionFragment(fragment));
    if (!wanted) return [];
    const exact = headings.filter(heading => headingKey(heading.label) === wanted || headingKey(heading.text) === wanted);
    return exact.length ? exact : headings.filter(heading => headingKey(heading.label).replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-') === wanted);
  }

  function escapeSectionPart(value) { return value.replace(/[%#^|\[\]]/g, encodeURIComponent); }

  function headingFoldButton(collapsed, toggle) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'note-heading-fold';
    updateHeadingFoldButton(button, collapsed);
    if (toggle) {
      button.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m4 2 4 4-4 4"/></svg>';
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', event => { event.stopPropagation(); toggle(); });
    }
    return button;
  }

  function updateHeadingFoldButton(button, collapsed) {
    const english = document.documentElement.lang === 'en';
    button.setAttribute('aria-expanded', String(!collapsed));
    button.setAttribute('aria-label', collapsed ? (english ? 'Expand section' : '展开章节') : (english ? 'Collapse section' : '收起章节'));
  }

  class HeadingFoldWidget extends WidgetType {
    constructor(position, collapsed, toggle) { super(); Object.assign(this, { position, collapsed, toggle }); }
    eq(other) { return this.position === other.position && this.collapsed === other.collapsed; }
    toDOM(view) {
      const button = headingFoldButton(this.collapsed, () => this.toggle(view, Number(button.dataset.headingPosition)));
      this.updateDOM(button);
      return button;
    }
    updateDOM(button) {
      button.dataset.headingPosition = String(this.position);
      updateHeadingFoldButton(button, this.collapsed);
      return true;
    }
  }

  function headingEllipsis() {
    const marker = document.createElement('span');
    marker.className = 'note-heading-ellipsis'; marker.setAttribute('aria-hidden', 'true');
    marker.textContent = '…';
    return marker;
  }

  class HeadingEllipsisWidget extends WidgetType {
    constructor(to) { super(); this.to = to; }
    eq(other) { return this.to === other.to; }
    toDOM(view) {
      const marker = headingEllipsis();
      marker.addEventListener('mousedown', event => {
        if (event.button || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || compositionActive(view)) return;
        event.preventDefault(); event.stopPropagation();
        view.dispatch({ selection: EditorSelection.cursor(this.to), userEvent: 'select.pointer' });
        view.focus();
      });
      return marker;
    }
  }

  function headingFoldEnd(doc, heading) {
    return heading.end === doc.length ? heading.end : doc.lineAt(heading.end).from - 1;
  }

  function headingProjectionState(doc, sections, collapsed, enabled, toggle) {
    const buttons = [], hidden = [];
    let until = -1;
    if (enabled) for (const heading of sections) {
      if (heading.from < until) continue;
      const last = doc.lineAt(heading.to), lineEnd = last.to;
      const to = headingFoldEnd(doc, heading);
      if (lineEnd >= to) continue;
      const folded = collapsed.has(heading.from);
      buttons.push(Decoration.widget({ widget: new HeadingFoldWidget(heading.from, folded, toggle), side: -1 }).range(heading.from));
      if (folded) {
        const setext = last.from > heading.from && /^ {0,3}(?:=+|-+)[ \t]*$/.test(last.text);
        hidden.push(Decoration.replace({ widget: new HeadingEllipsisWidget(to), inclusive: false }).range(setext ? last.from - 1 : lineEnd, to));
        until = heading.end;
      }
    }
    return { sections, collapsed, enabled, hidden, decorations: Decoration.set(buttons.concat(hidden), true), atomic: Decoration.set(hidden) };
  }

  function headingStructureChanged(transaction) {
    const structural = /^ {0,3}(?:[#>*+~-]|\d+[.)]|={2,}|<)|\|+|\$\$|\\[\[\]]|<!--|-->|%%|`|\t/;
    const near = (doc, from, to) => {
      const start = doc.lineAt(from), end = doc.lineAt(to);
      if (end.number - start.number > 16) return true;
      for (let number = Math.max(1, start.number - 1); number <= Math.min(end.number + 1, doc.lines); number++) {
        if (structural.test(doc.line(number).text)) return true;
      }
      return false;
    };
    let changed = false;
    transaction.changes.iterChanges((from, to, nextFrom, nextTo) => {
      changed ||= near(transaction.startState.doc, from, to) || near(transaction.newDoc, nextFrom, nextTo);
    });
    return changed;
  }

  const headingProjectionCache = new WeakMap();
  function headingProjection(state, node) {
    const doc = state.doc, tree = syntaxTree(state);
    let cache = headingProjectionCache.get(doc);
    if (!cache || cache.tree !== tree) {
      cache = { tree, entries: new Map() }; headingProjectionCache.set(doc, cache);
    }
    const key = node.name + ':' + node.from + ':' + node.to;
    if (cache.entries.has(key)) return cache.entries.get(key);
    const original = { from: node.from, to: node.to };
    const remember = value => { cache.entries.set(key, value); return value; };
    const from = doc.lineAt(Math.max(0, node.from - BLOCK_MATH_LIMIT)).from;
    if (node.to - from > RICH_BLOCK_LIMIT) return remember(original);
    const source = doc.sliceString(from, node.to);
    // Most headings need no additional parse. Include bounded preceding lines
    // for a closing delimiter or an unfinished formula above the candidate.
    if (!/^(?:[ \t]*>[ \t]*)*[ \t]*(?:\$\$|\\\[)/m.test(source)) return remember(original);
    const guards = lineProtectedRanges(state, from, node.to);
    const metadata = documentFrontmatter(doc);
    if (metadata) guards.push(metadata);
    guards.push(...scanSourceComments(doc, from, node.to, guards));
    const mathRanges = [];
    let math = null;
    for (let number = doc.lineAt(from).number; number <= doc.lineAt(node.to).number; number++) {
      const line = doc.line(number), quote = window.MarkdownMini.quoteLine(line.text);
      if (math) {
        if (quote.depth < math.depth || line.to - math.from > BLOCK_MATH_LIMIT) {
          mathRanges.push({ from: math.from, to: Math.min(doc.line(number - 1).to, math.from + BLOCK_MATH_LIMIT) }); math = null;
        } else {
          if (quote.depth === math.depth && quote.text.trim() === math.close) {
            mathRanges.push({ from: math.from, to: line.to }); math = null;
          }
          continue;
        }
      }
      if (insideRange(guards, line.from + quote.prefix.length, line.to)) continue;
      const text = quote.text.trim();
      if (text === '$$' || text === '\\[') math = { from: line.from, depth: quote.depth, close: text === '$$' ? '$$' : '\\]' };
      else if (sameLineBlockMath(text)) mathRanges.push({ from: line.from, to: line.to });
    }
    if (math) mathRanges.push({ from: math.from, to: Math.min(node.to, math.from + BLOCK_MATH_LIMIT) });
    if (!mathRanges.some(range => range.from < node.to && range.to > node.from)) return remember(original);
    // Lezer sees a bare TeX =/--- as a Setext underline, possibly absorbing
    // ordinary text before the formula. Reparse only this bounded fragment with
    // math blanked at its original offsets, retaining quote/container prefixes.
    const pieces = []; let position = from;
    for (const range of mathRanges) {
      const end = Math.min(range.to, node.to);
      pieces.push(doc.sliceString(position, range.from), doc.sliceString(range.from, end).replace(/[^\n]+/g, line => {
        const quote = window.MarkdownMini.quoteLine(line);
        return quote.prefix + quote.text.replace(/./g, ' ');
      }));
      position = end;
    }
    pieces.push(doc.sliceString(position, node.to));
    if (!noteHeadingParser) noteHeadingParser = markdownLanguage.parser.configure(plainParagraphExtension);
    const marker = node.getChild('HeaderMark');
    let projected = null;
    noteHeadingParser.parse(pieces.join('')).iterate({ enter(ref) {
      if (ref.name !== node.name) return;
      const candidate = ref.node, mark = candidate.getChild('HeaderMark');
      if (mark && marker && mark.from + from === marker.from) projected = { from: candidate.from + from, to: candidate.to + from };
    } });
    return remember(projected);
  }

  function calloutPresentationType(type) {
    return window.MarkdownMini.noteBlock(type).type;
  }

  function completeSpec(spec, prior) {
    const source = String(spec.source || '');
    let calloutStyle;
    if (spec.kind === 'callout') {
      // Header presentation is independent of body text, offsets, focus and
      // folds. Share it through mapped specs and unchanged-header rescans.
      calloutStyle = prior && prior.type === spec.type && prior.title === spec.title && prior.suffix === spec.suffix ? prior.calloutStyle : null;
      if (!calloutStyle) {
        const descriptor = window.MarkdownMini.noteBlock(spec.type, spec.title, spec.suffix);
        calloutStyle = { descriptor, colors: Object.fromEntries(descriptor.style.split(';').filter(Boolean).map(pair => pair.split(':'))) };
      }
    }
    return Object.assign({}, spec, {
      id: prior && prior.id || 'note-block-' + nextBlockSpecId++,
      source,
      ...(calloutStyle ? { calloutStyle } : {}),
      fingerprint: (spec.kind === 'table' || spec.kind === 'media') && prior?.source === source ? prior.fingerprint : sourceFingerprint(source),
      ...(spec.kind === 'media' ? { mediaModel: spec.mediaModel || (prior?.source === source ? prior.mediaModel : null) || window.MarkdownMini.parseMediaBlock(source) } : {}),
      ...(spec.kind === 'table' && window.MarkdownTable ? { tableModel: spec.tableModel
        || (prior?.source === source ? prior.tableModel : null)
        || window.MarkdownTable.parse(spec.renderSource || source, { ensureBodyRow: false }).model } : {}),
    });
  }

  function rangeHasLongLine(doc, from, to) {
    let number = doc.lineAt(from).number;
    const last = doc.lineAt(Math.max(from, to - 1)).number;
    while (number <= last) {
      if (doc.line(number).length > MAX_RICH_LINE) return true;
      number += 1;
    }
    return false;
  }

  function scanSourceComments(doc, start, end, protectedBlocks) {
    const commentFrom = Math.max(0, start - BLOCK_MATH_LIMIT);
    const commentTo = Math.min(doc.length, end + BLOCK_MATH_LIMIT);
    const ranges = [];
    let cursor = commentFrom, open = null;
    const scan = (from, to) => {
      while (from < to) {
        let finish = Math.min(to, from + RICH_BLOCK_LIMIT);
        if (finish < to && doc.lineAt(finish).from > from) finish = doc.lineAt(finish).from;
        const source = doc.sliceString(from, finish), markers = /<!--|-->|%%/g;
        let marker;
        while ((marker = markers.exec(source))) {
          if (open) {
            if (marker[0] === open.close) { ranges.push({ from: open.from, to: from + marker.index + marker[0].length }); open = null; }
          } else if (marker[0] !== '-->') open = { from: from + marker.index, close: marker[0] === '<!--' ? '-->' : '%%' };
        }
        from = finish;
      }
    };
    protectedBlocks.slice().sort((a, b) => a.from - b.from).forEach(range => {
      if (range.to <= cursor || range.from >= commentTo) return;
      scan(cursor, Math.min(range.from, commentTo)); cursor = Math.max(cursor, range.to);
    });
    scan(cursor, commentTo);
    if (open) ranges.push({ from: open.from, to: commentTo, open: true });
    return ranges;
  }

  function referenceFence(doc, node, pattern) {
    if (node.parent?.name !== 'Document') return null;
    const opener = doc.lineAt(node.from), closer = doc.lineAt(Math.max(node.from, node.to - 1));
    const match = pattern.exec(opener.text);
    if (opener.from !== node.from || closer.number <= opener.number || closer.to - opener.from > RICH_BLOCK_LIMIT
        || !match || !/^```[\t ]*$/.test(closer.text)
        || !/^[\t \n]*$/.test(doc.sliceString(opener.to + 1, closer.from))) return null;
    const size = pattern !== databaseOpener ? htmlEmbedSize(match) : null;
    if (pattern !== databaseOpener && !size) return null;
    return { id: match[1], to: closer.to, source: doc.sliceString(opener.from, closer.to), size };
  }

  function referenceMathRanges(doc, protectedBlocks, start, end) {
    const ranges = [], protectedRanges = protectedBlocks.slice().sort((a, b) => a.from - b.from);
    let next = 0, protectedUntil = -1, opening = 0, closing = '';
    const from = doc.lineAt(start).from;
    const source = doc.sliceString(from, doc.lineAt(end).to);
    const markers = /\$\$|\\[\[\]]/g;
    let match;
    while ((match = markers.exec(source))) {
      const line = doc.lineAt(from + match.index);
      markers.lastIndex = line.to - from;
      while (next < protectedRanges.length && protectedRanges[next].from <= line.from) {
        protectedUntil = Math.max(protectedUntil, protectedRanges[next++].to);
      }
      if (protectedUntil > line.from) continue;
      const marker = window.MarkdownMini.quoteLine(line.text).text.trim();
      if (closing && marker === closing) {
        ranges.push({ from: opening, to: line.to });
        closing = '';
      } else if (!closing && (marker === '$$' || marker === '\\[')) {
        opening = line.from;
        closing = marker === '$$' ? '$$' : '\\]';
      }
    }
    if (closing) ranges.push({ from: opening, to: end, open: true });
    return ranges;
  }

  function referenceRangeAt(ranges, position) {
    let lo = 0, hi = ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ranges[mid].to < position) lo = mid + 1;
      else hi = mid;
    }
    return ranges[lo];
  }

  function insideReferenceRange(range, position) {
    return range && range.from < position && (position < range.to || range.open && position === range.to);
  }

  function excludeReferenceMath(doc, positions, protectedBlocks, start) {
    if (!positions.size) return;
    let end = start;
    for (const position of positions.keys()) end = Math.max(end, position);
    const ranges = referenceMathRanges(doc, protectedBlocks, start, end);
    for (const position of positions.keys()) {
      if (insideReferenceRange(referenceRangeAt(ranges, position), position)) positions.delete(position);
    }
  }

  function referenceBlockPositions(source, initialTree, pattern) {
    const positions = new Map();
    if (!pattern.test(source)) return positions;
    const { doc } = EditorState.create({ doc: source });
    const tree = initialTree || headingParser().parse(source);
    const metadata = documentFrontmatter(doc);
    const protectedBlocks = metadata ? [metadata] : [];
    tree.iterate({ enter(node) {
      if (/^(?:FencedCode|CodeBlock|IndentedCode|HTMLBlock|InlineCode)$/.test(node.name)) {
        protectedBlocks.push({ from: node.from, to: node.to });
        if (node.name === 'FencedCode' && node.from >= (metadata?.to || 0)) {
          const marker = referenceFence(doc, node.node, pattern);
          if (marker) positions.set(node.from, { id: marker.id, to: marker.to, size: marker.size });
        }
        return false;
      }
      return undefined;
    } });
    if (positions.size && source.includes('%%')) {
      const comments = scanSourceComments(doc, 0, doc.length, protectedBlocks);
      for (const position of positions.keys()) if (comments.some(range => range.from <= position && range.to > position)) positions.delete(position);
      protectedBlocks.push(...comments);
    }
    if (source.includes('$$') || source.includes('\\[')) excludeReferenceMath(doc, positions, protectedBlocks, 0);
    return positions;
  }

  function databaseBlockPositions(source, initialTree) { return referenceBlockPositions(source, initialTree, databaseOpener); }

  function hasDatabaseBlock(value) {
    return databaseBlockPositions(window.MarkdownMini.structure.normalizeSource(value)).size > 0;
  }

  function databaseIds(value) {
    return new Set(Array.from(databaseBlockPositions(window.MarkdownMini.structure.normalizeSource(value)).values(), block => block.id));
  }

  function isDatabaseAttachmentFile(file) {
    return databaseAttachmentExtension.test(file?.name || '');
  }

  function scanBlockSpecs(state, from, to, reusable, completeTree, mathProtected) {
    const doc = state.doc;
    const specs = [];
    if (!doc.length) return specs;
    const start = clamp(from, 0, doc.length);
    const end = clamp(typeof to === 'number' ? to : doc.length, start, doc.length);
    const raw = [];
    const seen = new Set();
    const databaseEnabled = databaseBlocksEnabled && state.field(databaseBlocksEnabled, false);
    const htmlEnabled = htmlEmbedsEnabled && state.field(htmlEmbedsEnabled, false);
    const pdfEnabled = pdfEmbedsEnabled && state.field(pdfEmbedsEnabled, false);
    const sectionsEnabled = sectionEmbedsEnabled && state.field(sectionEmbedsEnabled, false);
    const canvasEmbeds = !(canvasEmbedsDisabled && state.field(canvasEmbedsDisabled, false)) && canvasEnabled();
    let referencePositions;
    const standaloneSections = [];
    let reusableMedia;
    const protectedBlocks = [];
    const metadata = documentFrontmatter(doc);
    if (metadata) protectedBlocks.push(metadata);
    const push = (spec) => {
      if (spec.kind !== 'callout' && spec.kind !== 'media' && window.MarkdownMini.quoteLine(spec.source).depth) {
        spec.container = window.MarkdownMini.noteContainerSource(spec.source);
        spec.renderSource = spec.container.text;
      }
      if (spec.kind === 'table') {
        const sameStart = raw.find((item) => item.kind === 'table' && item.from === spec.from);
        if (sameStart) { Object.assign(sameStart, spec); return; }
      }
      const key = spec.kind + ':' + spec.from + ':' + spec.to;
      if (seen.has(key)) return;
      seen.add(key); raw.push(spec);
    };

    const tree = completeTree || syntaxTree(state);
    tree.iterate({
      from: start, to: end,
      enter(node) {
        if (node.name === 'Table') {
          if (node.to - node.from > RICH_BLOCK_LIMIT) return false;
          const first = doc.lineAt(node.from), quote = window.MarkdownMini.quoteLine(first.text);
          const from = quote.depth && first.from + quote.prefix.length === node.from ? first.from : node.from;
          const source = doc.sliceString(from, node.to);
          if (source.length <= RICH_BLOCK_LIMIT && !rangeHasLongLine(doc, from, node.to)) push({ from, to: node.to, kind: 'table', source });
          return false;
        }
        if (node.name === 'HorizontalRule') {
          const first = doc.lineAt(node.from), quote = window.MarkdownMini.quoteLine(first.text);
          const from = quote.depth && first.from + quote.prefix.length === node.from ? first.from : node.from;
          push({ from, to: node.to, kind: 'rule', source: doc.sliceString(from, node.to) });
          return false;
        }
        if (node.name === 'FencedCode') {
          protectedBlocks.push({ from: node.from, to: node.to });
          const firstLine = doc.lineAt(node.from), lastLine = doc.lineAt(Math.max(node.from, node.to - 1));
          const quote = window.MarkdownMini.quoteLine(firstLine.text);
          const opener = fenceStart(quote.text);
          if (!opener) return false;
          if (opener.language === 'database' && databaseEnabled || opener.language === 'html-embed' && htmlEnabled
              || opener.language === 'pdf-embed' && pdfEnabled) {
            const database = opener.language === 'database';
            const marker = referenceFence(doc, node.node, database ? databaseOpener : attachmentOpeners[opener.language]);
            if (marker && (database || node.from >= (metadata?.to || 0))) {
              (referencePositions ||= new Set()).add(node.from);
              const identity = database ? { databaseId: marker.id } : { embedId: marker.id, embedSize: marker.size };
              push({ from: node.from, to: marker.to, kind: opener.language, source: marker.source, ...identity });
            }
            return false;
          }
          const kind = opener.language === 'cards' && window.RelatumNoteCards ? 'cards' : opener.language === 'quiz' && quizEnabled() ? 'quiz' : opener.language === 'derive' ? 'derive' : mermaidEnabled() && MERMAID_LANGS.has(opener.language) ? 'mermaid' : '';
          const limit = kind === 'mermaid' ? MERMAID_LIMIT : RICH_BLOCK_LIMIT;
          if (!kind || node.to - firstLine.from > limit || !isFenceEnd(window.MarkdownMini.stripQuote(lastLine.text, quote.depth), opener)) return false;
          if (!rangeHasLongLine(doc, node.from, node.to)) {
            const from = quote.depth ? firstLine.from : node.from;
            const source = doc.sliceString(from, node.to);
            const renderSource = quote.depth ? source.split('\n').map(line => window.MarkdownMini.stripQuote(line, quote.depth)).join('\n') : source;
            if (kind === 'mermaid' && !fencedCodeBody(renderSource).trim()) return false;
            if (kind === 'cards' && !window.RelatumNoteCards.parse(fencedCodeBody(renderSource)).valid) return false;
            push({ from, to: node.to, kind, source, language: opener.language, renderSource });
          }
          return false;
        }
        if (/^(?:CodeBlock|IndentedCode|HTMLBlock|InlineCode)$/.test(node.name)) {
          protectedBlocks.push({ from: node.from, to: node.to });
          return false;
        }
        if (node.name === 'Blockquote') {
          if (node.to - node.from > RICH_BLOCK_LIMIT) return false;
          const source = doc.sliceString(node.from, node.to);
          const callout = parseCalloutSource(source);
          if (callout?.type === 'media') {
            const from = doc.lineAt(node.from).from, mediaSource = doc.sliceString(from, node.to);
            // Viewport preparation can revisit a large, unchanged block. Its
            // parsed offsets/body belong to the source, independent of layout.
            reusableMedia ||= new Map((reusable || []).filter(spec => spec.kind === 'media').map(spec => [spec.from, spec]));
            const prior = reusableMedia.get(from);
            const mediaModel = window.RelatumNoteMedia && (prior?.source === mediaSource && prior.mediaModel
              || window.MarkdownMini.parseMediaBlock(mediaSource));
            if (mediaModel) {
              push({ from, to: node.to, kind: 'media', source: mediaSource, mediaModel });
              protectedBlocks.push({ from, to: node.to });
            }
            return false;
          }
          if (callout && source.length <= RICH_BLOCK_LIMIT && !rangeHasLongLine(doc, node.from, node.to)) push(Object.assign({ from: node.from, to: node.to, kind: 'callout', source }, callout));
          return undefined;
        }
        if (node.name === 'Image') {
          const line = doc.lineAt(node.from);
          if (sectionsEnabled && line.text.includes('![[') && window.MarkdownMini.parseNoteSectionEmbed(line.text)) return false;
          if (node.to <= line.to && !window.MarkdownMini.quoteLine(doc.sliceString(line.from, node.from)).text.trim() && !doc.sliceString(node.to, line.to).trim()) {
            const image = parseStandaloneImage(line.text);
            if (image && image.target && previewableImage(image.target) && line.length <= MAX_RICH_LINE && (!canvasImage(image) || canvasEmbeds)) {
              push({
                from: line.from, to: line.to, kind: canvasImage(image) ? 'canvas' : 'image', source: line.text,
                target: image.target, alt: image.alt, width: image.width, height: image.height, wikiAttachment: image.syntax === 'wiki',
              });
            }
          }
          return false;
        }
        return undefined;
      },
    });

    // Skip known code/HTML without reading it; comments are scanned only in
    // bounded gaps and can continue across a protected block.
    const comments = scanSourceComments(doc, start, end, protectedBlocks);
    protectedBlocks.push(...comments);
    if (referencePositions) {
      const sourceStart = Math.max(0, start - BLOCK_MATH_LIMIT);
      excludeReferenceMath(doc, referencePositions, protectedBlocks, sourceStart);
      for (let index = raw.length - 1; index >= 0; index--) {
        const spec = raw[index];
        if ((spec.kind === 'database' || Object.hasOwn(attachmentOpeners, spec.kind))
            && (!referencePositions.has(spec.from) || comments.some(range => range.from <= spec.from && range.to > spec.from))) raw.splice(index, 1);
      }
    }
    if (mathProtected) mathProtected.push(...protectedBlocks);

    // $$ is a Relatum extension rather than a Lezer Markdown block. Its search is
    // deliberately bounded, so an edit can never walk an entire large document.
    const mathFrom = Math.max(0, start - BLOCK_MATH_LIMIT);
    const parsedTo = typeof tree.length === 'number' ? tree.length : doc.length;
    const mathTo = Math.min(doc.length, parsedTo, end + BLOCK_MATH_LIMIT);
    let number = doc.lineAt(mathFrom).number;
    const finalLine = doc.lineAt(mathTo).number;
    while (number <= finalLine) {
      const line = doc.line(number);
      // Ancestor expansion can include a whole long code/HTML block. Its
      // contents cannot contain Markdown math, so skip the known range instead
      // of inspecting every line again on each viewport refresh.
      const protectedBlock = protectedBlocks.find((range) => range.from <= line.from && range.to >= line.to);
      if (protectedBlock) { number = doc.lineAt(protectedBlock.to).number + 1; continue; }
      if (line.length > MAX_RICH_LINE) { number += 1; continue; }
      // Lezer's GFM grammar and our shared grammar differ on literal pipes in
      // code/math. Use the same bounded table parser as the renderer/writer,
      // outside code and HTML, retaining quoted rows in their source container.
      const tableSyntax = window.MarkdownTable, tableQuote = window.MarkdownMini.quoteLine(line.text);
      const tableLine = window.MarkdownMini.stripQuote(line.text, tableQuote.depth);
      if (tableSyntax && line.from <= end && number < doc.lines && !/^\s*(?:[-+*]\s|\d+[.)]\s)/.test(tableLine)
          && window.MarkdownMini.quoteLine(doc.line(number + 1).text).depth === tableQuote.depth
          && tableSyntax.rowHasDelimiter(tableLine) && tableSyntax.isSeparatorLine(window.MarkdownMini.stripQuote(doc.line(number + 1).text, tableQuote.depth))) {
        const lines = [tableLine, window.MarkdownMini.stripQuote(doc.line(number + 1).text, tableQuote.depth)];
        let next = number + 2, length = lines[0].length + lines[1].length + 1;
        while (next <= doc.lines && length <= RICH_BLOCK_LIMIT) {
          const candidate = doc.line(next);
          const text = window.MarkdownMini.stripQuote(candidate.text, tableQuote.depth);
          if (candidate.length > MAX_RICH_LINE || window.MarkdownMini.quoteLine(candidate.text).depth !== tableQuote.depth || !text.trim() || !tableSyntax.rowHasDelimiter(text)) break;
          length += candidate.length + 1; lines.push(text); next++;
        }
        if (length <= RICH_BLOCK_LIMIT) {
          const parsed = tableSyntax.parseLines(lines, 0, { ensureBodyRow: false });
          if (parsed.ok && parsed.endLine === lines.length) {
            const tableTo = doc.line(number + lines.length - 1).to;
            if (tableTo >= start && tableTo - line.from <= RICH_BLOCK_LIMIT) push({ from: line.from, to: tableTo, kind: 'table', source: doc.sliceString(line.from, tableTo) });
            number += lines.length; continue;
          }
        }
      }
      const section = sectionsEnabled && line.text.includes('![[') && window.MarkdownMini.parseNoteSectionEmbed(line.text);
      if (section) {
        let node = tree.resolveInner(line.from + line.text.indexOf('!'), 1);
        while (node && !/^(?:ListItem|Blockquote|Table)$/.test(node.name)) node = node.parent;
        if (!node && line.to >= start && line.from <= end && !protectedBlocks.some(range => range.from <= line.from && line.from < range.to)) {
          standaloneSections.push({ from: line.from, to: line.to, kind: 'section-embed', source: line.text, section });
        }
        number += 1;
        continue;
      }
      const standaloneImage = parseStandaloneImage(line.text);
      if (standaloneImage && standaloneImage.target && previewableImage(standaloneImage.target) && line.to >= start && line.from <= end) {
        if (canvasImage(standaloneImage) && !canvasEmbeds) { number += 1; continue; }
        push({
          from: line.from, to: line.to, kind: canvasImage(standaloneImage) ? 'canvas' : 'image', source: line.text,
          target: standaloneImage.target, alt: standaloneImage.alt,
          width: standaloneImage.width, height: standaloneImage.height, wikiAttachment: standaloneImage.syntax === 'wiki',
        });
        number += 1;
        continue;
      }
      const quote = window.MarkdownMini.quoteLine(line.text);
      const singleLine = sameLineBlockMath(quote.text) || (/^\\\[.+\\\]$/.test(quote.text.trim()) ? { source: quote.text } : null);
      if (singleLine) {
        const protectedSource = protectedBlocks.some((range) => range.from < line.to && range.to > line.from);
        if (!protectedSource && line.length <= BLOCK_MATH_LIMIT && line.to >= start && line.from <= end) {
          push({ from: line.from, to: line.to, kind: 'math', source: line.text, renderSource: quote.text });
        }
        number += 1;
        continue;
      }
      const opener = quote.text.trim();
      if (opener !== '$$' && opener !== '\\[') { number += 1; continue; }
      const closer = opener === '$$' ? '$$' : '\\]';
      let close = number + 1;
      while (close <= doc.lines && doc.line(close).from - line.from <= BLOCK_MATH_LIMIT && window.MarkdownMini.quoteLine(doc.line(close).text).depth >= quote.depth && window.MarkdownMini.stripQuote(doc.line(close).text, quote.depth).trim() !== closer) close += 1;
      if (close <= doc.lines && window.MarkdownMini.quoteLine(doc.line(close).text).depth === quote.depth && window.MarkdownMini.stripQuote(doc.line(close).text, quote.depth).trim() === closer) {
        const closeLine = doc.line(close);
        const source = doc.sliceString(line.from, closeLine.to);
        const protectedSource = protectedBlocks.some((range) => range.from < closeLine.to && range.to > line.from);
        if (!protectedSource && source.length <= BLOCK_MATH_LIMIT && closeLine.to >= start && line.from <= end) push({ from: line.from, to: closeLine.to, kind: 'math', source, renderSource: source.split('\n').map((value) => window.MarkdownMini.stripQuote(value, quote.depth)).join('\n') });
        number = close + 1;
      } else number += 1;
    }

    if (standaloneSections.length) {
      const positions = new Set(standaloneSections.map(spec => spec.from));
      excludeReferenceMath(doc, positions, protectedBlocks, mathFrom);
      standaloneSections.forEach(spec => { if (positions.has(spec.from)) push(spec); });
    }
    raw.sort((a, b) => a.from - b.from || b.to - a.to);
    if (metadata) {
      for (let index = raw.length - 1; index >= 0; index--) if (raw[index].from < metadata.to) raw.splice(index, 1);
    }
    const pool = Array.isArray(reusable) ? reusable.slice() : [], calloutParents = [];
    return raw.map((spec) => {
      while (calloutParents.length && (calloutParents[calloutParents.length - 1].to < spec.to || calloutParents[calloutParents.length - 1].to <= spec.from)) calloutParents.pop();
      if (spec.kind !== 'callout') {
        const parent = calloutParents[calloutParents.length - 1];
        if (parent) {
          const descriptor = calloutDescriptor(parent);
          spec.calloutType = parent.type; spec.calloutLast = parent.to === spec.to;
          spec.colorFirst = descriptor.color && !descriptor.title && doc.lineAt(parent.from).to + 1 === spec.from;
        }
        if (calloutParents.length) spec.calloutContext = JSON.stringify(calloutParents.map(parent => [parent.from, parent.to, parent.type, parent.title, parent.suffix]));
      }
      if (spec.kind === 'callout') calloutParents.push(spec);
      const index = pool.findIndex((old) => old.kind === spec.kind && old.from <= spec.to && old.to >= spec.from);
      const prior = index >= 0 ? pool.splice(index, 1)[0] : null;
      return completeSpec(spec, prior);
    });
  }

  function changedBounds(transaction) {
    let oldFrom = transaction.startState.doc.length;
    let oldTo = 0;
    let newFrom = transaction.state.doc.length;
    let newTo = 0;
    transaction.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      oldFrom = Math.min(oldFrom, fromA); oldTo = Math.max(oldTo, toA);
      newFrom = Math.min(newFrom, fromB); newTo = Math.max(newTo, toB);
    });
    return { oldFrom, oldTo, newFrom, newTo };
  }

  function blockSyntaxMayChange(transaction, previous, bounds) {
    if (previous.some((spec) => spec.from <= bounds.oldTo && spec.to >= bounds.oldFrom)) return true;
    let structural = false;
    transaction.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
      if (structural) return;
      const insertedText = inserted.length <= MAX_RICH_LINE ? inserted.sliceString(0) : '\n';
      const removedLength = toA - fromA;
      const removedText = removedLength <= MAX_RICH_LINE ? transaction.startState.doc.sliceString(fromA, toA) : '\n';
      structural = /[\r\n|>$`~!#*_\-\[\](){}]/.test(insertedText) || /[\r\n|>$`~!#*_\-\[\](){}]/.test(removedText);
    });
    return structural;
  }

  function expandScanRange(state, from, to) {
    const doc = state.doc;
    if (!doc.length) return { from: 0, to: 0 };
    let start = doc.lineAt(clamp(from, 0, doc.length));
    let end = doc.lineAt(clamp(to, 0, doc.length));
    if (start.length > MAX_RICH_LINE || end.length > MAX_RICH_LINE) {
      return { from: Math.max(0, clamp(from, 0, doc.length) - 1), to: Math.min(doc.length, clamp(to, 0, doc.length) + 1) };
    }
    if (start.number > 1) start = doc.line(start.number - 1);
    if (end.number < doc.lines) end = doc.line(end.number + 1);
    const tree = syntaxTree(state);
    [clamp(from, 0, doc.length), clamp(to, 0, doc.length)].forEach((position) => {
      let node = tree.resolveInner(position, position === doc.length ? -1 : 1);
      while (node.parent && node.parent.name !== 'Document') node = node.parent;
      if (node && node.name !== 'Document' && node.to - node.from <= RICH_BLOCK_LIMIT) {
        start = doc.lineAt(Math.min(start.from, node.from));
        end = doc.lineAt(Math.max(end.to, node.to));
      }
    });
    return { from: start.from, to: end.to };
  }

  function updateBlockSpecs(previous, transaction) {
    if (!transaction.docChanged) return previous;
    const bounds = changedBounds(transaction);
    let scanFrom = bounds.newFrom;
    let scanTo = bounds.newTo;
    const mapped = [];
    const reusable = [];
    previous.forEach((spec) => {
      const overlaps = spec.from <= bounds.oldTo && spec.to >= bounds.oldFrom;
      const nextFrom = transaction.changes.mapPos(spec.from, -1);
      const nextTo = transaction.changes.mapPos(spec.to, 1);
      if (overlaps) {
        scanFrom = Math.min(scanFrom, nextFrom);
        scanTo = Math.max(scanTo, nextTo);
        reusable.push(Object.assign({}, spec, { from: nextFrom, to: nextTo }));
      } else {
        mapped.push(Object.assign({}, spec, { from: nextFrom, to: nextTo }));
      }
    });
    if (!blockSyntaxMayChange(transaction, previous, bounds)) {
      return mapped.sort((a, b) => a.from - b.from || a.to - b.to);
    }
    // Large pastes are projected lazily, like initial document loads. Their
    // distant blocks are discovered by the viewport plugin when scrolled into view.
    const expanded = expandScanRange(transaction.state, scanFrom, Math.min(scanTo, scanFrom + RICH_BLOCK_LIMIT));
    mapped.forEach((spec) => {
      if (spec.from <= expanded.to && spec.to >= expanded.from) reusable.push(spec);
    });
    const rescanned = scanBlockSpecs(transaction.state, expanded.from, expanded.to, reusable);
    const actualTo = rescanned.reduce((value, spec) => Math.max(value, spec.to), expanded.to);
    const kept = mapped.filter((spec) => spec.to < expanded.from || spec.from > actualTo);
    return kept.concat(rescanned).sort((a, b) => a.from - b.from || a.to - b.to);
  }

  function localTableCellUpdate(previous, transaction, coordinator) {
    const type = window.RelatumNoteTableEditor?.cellUpdateEffect;
    const effects = type ? transaction.effects.filter(effect => effect.is(type)) : [];
    if (!transaction.docChanged || effects.length !== 1) return null;
    const edit = effects[0].value;
    if (!edit || typeof edit !== 'object') return null;
    const old = previous.find(spec => spec.id === edit.id && spec.kind === 'table');
    if (!old?.tableModel || edit.epoch !== coordinator.epoch || old.tableModel !== edit.baseModel
        || old.from !== edit.from || old.to !== edit.to || old.source !== edit.source) return null;
    const width = old.tableModel.header.length;
    const content = source => old.container ? window.MarkdownMini.noteContainerSource(source, old.container.depth).text : source;
    const finish = next => {
      if (old.container) {
        next.container = window.MarkdownMini.noteContainerSource(next.source, old.container.depth);
        next.renderSource = next.container.text;
      }
      return { edit, specs: previous.map(spec => {
        if (spec === old) return next;
        const mapped = Object.assign({}, spec, { from: transaction.changes.mapPos(spec.from, -1), to: transaction.changes.mapPos(spec.to, 1) });
        if (spec.kind === 'callout' && spec.from <= old.from && spec.to >= old.to) {
          mapped.source = transaction.state.doc.sliceString(mapped.from, mapped.to);
        }
        return mapped;
      }) };
    };
    if (edit.kind === 'alignment') {
      const line = transaction.startState.doc.line(transaction.startState.doc.lineAt(old.from).number + 1);
      if (line.from !== edit.lineFrom || line.to !== edit.lineTo || line.to > old.to
          || !['left', 'center', 'right'].includes(edit.align) || !Array.isArray(edit.columns)
          || !edit.columns.length || new Set(edit.columns).size !== edit.columns.length
          || edit.columns.some(col => !Number.isInteger(col) || col < 0 || col >= width)
          || typeof edit.insert !== 'string' || edit.insert.replace(/:/g, '') !== line.text.replace(/:/g, '')
          || !window.MarkdownTable.isSeparatorLine(content(edit.insert))
          || !transaction.newSelection.eq(transaction.startState.selection.map(transaction.changes))) return null;
      const tokens = window.MarkdownTable.splitRow(content(edit.insert));
      const align = tokens.map(token => token.startsWith(':') ? token.endsWith(':') ? 'center' : 'left' : token.endsWith(':') ? 'right' : '');
      if (align.length !== width || align.some((value, col) => value !== (edit.columns.includes(col) ? edit.align : old.tableModel.align[col]))) return null;
      let count = 0, valid = true;
      transaction.changes.iterChanges((from, to, fromB, toB, inserted) => {
        count++; if (from !== line.from || to !== line.to || inserted.sliceString(0) !== edit.insert) valid = false;
      });
      if (!valid || count !== 1) return null;
      const from = transaction.changes.mapPos(old.from, -1), to = transaction.changes.mapPos(old.to, 1);
      const tableModel = { header: old.tableModel.header, rows: old.tableModel.rows, align };
      const next = Object.assign({}, old, { from, to, source: transaction.state.doc.sliceString(from, to), tableModel,
        fingerprint: 'table-align:' + nextTableCellVersion++, cellDelta: null,
        alignmentDelta: { previous: old.tableModel, columns: edit.columns } });
      return finish(next);
    }
    if (!Number.isInteger(edit.row) || edit.row < 0 || edit.row > old.tableModel.rows.length
        || !Number.isInteger(edit.col) || edit.col < 0 || edit.col >= width || !Array.isArray(edit.cells) || edit.cells.length !== width) return null;
    const baseCells = edit.row ? old.tableModel.rows[edit.row - 1] : old.tableModel.header;
    if (edit.cells.some((value, col) => typeof value !== 'string' || col !== edit.col && value !== baseCells[col])
        || transaction.startState.doc.sliceString(old.from, old.to) !== old.source) return null;
    if (!transaction.newSelection.eq(transaction.startState.selection.map(transaction.changes))) return null;
    const first = transaction.startState.doc.lineAt(old.from);
    const line = transaction.startState.doc.line(first.number + (edit.row ? edit.row + 1 : 0));
    if (line.from !== edit.lineFrom || line.to !== edit.lineTo || line.to > old.to
        || window.MarkdownTable.serializeRow(edit.cells, width) !== content(edit.insert)
        || (old.container && window.MarkdownMini.noteContainerSource(edit.insert, old.container.depth).prefixes[0] !== window.MarkdownMini.noteContainerSource(line.text, old.container.depth).prefixes[0])) return null;
    let count = 0, valid = true;
    transaction.changes.iterChanges((from, to, fromB, toB, inserted) => {
      count++; if (from !== line.from || to !== line.to || inserted.sliceString(0) !== edit.insert) valid = false;
    });
    if (!valid || count !== 1) return null;
    const from = transaction.changes.mapPos(old.from, -1), to = transaction.changes.mapPos(old.to, 1);
    if (to - from > RICH_BLOCK_LIMIT || edit.insert.length > MAX_RICH_LINE) return null;
    const rows = old.tableModel.rows.slice(), cells = window.MarkdownTable.splitRow(content(edit.insert), width);
    if (edit.row) rows[edit.row - 1] = cells;
    const tableModel = { header: edit.row ? old.tableModel.header : cells, rows, align: old.tableModel.align };
    const source = transaction.state.doc.sliceString(from, to);
    // Table equality also compares source/model identity. A local version avoids
    // hashing the entire known table for every character and survives rescans.
    const next = Object.assign({}, old, { from, to, source, tableModel, fingerprint: 'table-cell:' + nextTableCellVersion++,
      cellDelta: { previous: old.tableModel, row: edit.row, col: edit.col } });
    return finish(next);
  }

  function validatedLocalCellViewUpdate(update, field) {
    const type = window.RelatumNoteTableEditor?.cellUpdateEffect;
    return !!type && update.docChanged && update.transactions.every(transaction => !transaction.docChanged || transaction.effects.some(effect =>
      effect.is(type) && transaction.state.field(field, false)?.localCellEdit === effect.value));
  }

  function refreshVisibleBlockSpecs(previous, state, ranges) {
    const visible = Array.isArray(ranges) && ranges.length
      ? ranges
      : [{ from: 0, to: Math.min(state.doc.length, 1) }];
    let from = state.doc.length;
    let to = 0;
    visible.forEach((range) => {
      from = Math.min(from, clamp(range.from, 0, state.doc.length));
      to = Math.max(to, clamp(range.to, 0, state.doc.length));
    });
    const expanded = expandScanRange(state, from, to);
    const reusable = previous.filter((spec) => spec.from <= expanded.to && spec.to >= expanded.from);
    const rescanned = scanBlockSpecs(state, expanded.from, expanded.to, reusable);
    const replaceFrom = rescanned.reduce((value, spec) => Math.min(value, spec.from), expanded.from);
    const replaceTo = rescanned.reduce((value, spec) => Math.max(value, spec.to), expanded.to);
    const kept = previous.filter((spec) => spec.to < replaceFrom || spec.from > replaceTo);
    const next = kept.concat(rescanned).sort((a, b) => a.from - b.from || a.to - b.to);
    if (next.length === previous.length && next.every((spec, index) => {
      const old = previous[index];
      return old.id === spec.id && old.from === spec.from && old.to === spec.to && old.source === spec.source
        && old.fingerprint === spec.fingerprint && old.calloutContext === spec.calloutContext;
    })) return previous;
    return next;
  }

  let mathLoadPromise = null;
  let mathTypesetQueue = Promise.resolve();
  // MathJax 3's autoload mutates shared TeX state. Every note host must use
  // the same slot, including projected blocks, reading, previews and note AI.
  function typesetMath(host, isCurrent) { return typesetMathNodes([host], isCurrent); }
  async function typesetMathNodes(nodes, isCurrent) {
    const previous = mathTypesetQueue;
    let release, math;
    mathTypesetQueue = new Promise(resolve => { release = resolve; });
    try {
      await previous;
      if (!isCurrent()) return false;
      math = await ensureMathJax();
      await math.startup?.promise;
      if (!isCurrent()) return false;
      await math.typesetPromise(nodes);
      if (!isCurrent()) { math.typesetClear?.(nodes); return false; }
      return true;
    } catch (error) {
      if (math && !isCurrent()) math.typesetClear?.(nodes);
      throw error;
    } finally { release(); }
  }
  function ensureMathJax() {
    if (window.MathJax && typeof window.MathJax.typesetPromise === 'function') return Promise.resolve(window.MathJax);
    if (mathLoadPromise) return mathLoadPromise;
    if (!window.MathJax || typeof window.MathJax !== 'object') {
      window.MathJax = {
        tex: { inlineMath: [['$', '$'], ['\\(', '\\)']], displayMath: [['$$', '$$'], ['\\[', '\\]']], processEscapes: true },
        startup: { typeset: false },
      };
    }
    const tex = window.MathJax.tex ??= {};
    tex.macros = {
      oiint: '\\mathop{∯}\\nolimits',
      oiiint: '\\mathop{∰}\\nolimits',
      ...tex.macros,
    };
    mathLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'vendor/mathjax/tex-mml-chtml.js';
      script.async = true;
      script.dataset.noteMathjax = '1';
      script.onload = () => resolve(window.MathJax);
      script.onerror = reject;
      document.head.appendChild(script);
    });
    return mathLoadPromise;
  }

  function editableMathSource(spec) {
    const source = (spec.renderSource || spec.source).trim();
    return source.slice(2, -2).trim() ? source : '';
  }

  function incompleteMathPreview(stage, source) {
    // noundefined renders a partially typed command as red text, not merror.
    return !stage.querySelector('mjx-container') || !!stage.querySelector('mjx-merror, [data-mjx-error], merror')
      || Array.from(stage.querySelectorAll('mjx-assistive-mml mtext[mathcolor="red"]')).some(node =>
        /^\\[a-z]+$/i.test(node.textContent) && node.getAttribute('mathvariant') !== 'monospace' && source.includes(node.textContent));
  }

  function mathScrollbarHit(event, dom) {
    if (!event || dom.scrollWidth <= dom.clientWidth + 1) return false;
    const height = dom.offsetHeight - dom.clientHeight;
    if (height <= 0) return false;
    const rect = dom.getBoundingClientRect(), scale = rect.height / dom.offsetHeight;
    return event.clientY >= rect.bottom - height * scale && event.clientY <= rect.bottom
      && event.clientX >= rect.left && event.clientX <= rect.right;
  }

  // This widget adds height after the closing delimiter without replacing any
  // editable source or taking part in atomic cursor navigation.
  class MathEditPreviewWidget extends WidgetType {
    constructor(spec, coordinator) { super(); this.spec = spec; this.coordinator = coordinator; this.epoch = coordinator.epoch; }
    eq(other) {
      return other.epoch === this.epoch && other.spec.id === this.spec.id && other.spec.fingerprint === this.spec.fingerprint
        && other.spec.calloutType === this.spec.calloutType && other.spec.calloutLast === this.spec.calloutLast && other.spec.calloutContext === this.spec.calloutContext;
    }
    toDOM(view) {
      const dom = document.createElement('div');
      dom.contentEditable = 'false';
      dom.addEventListener('mousedown', event => {
        if (mathScrollbarHit(event, dom)) event.stopPropagation();
        else if (!event.button) event.preventDefault();
      });
      this.updateDOM(dom, view);
      return dom;
    }
    updateDOM(dom, view) {
      const owner = view.plugin(this.coordinator.mathPreviewPlugin);
      if (!owner || dom.__relatumMathPreview && dom.__relatumMathPreview.epoch !== this.epoch) return false;
      owner.attach(dom, this.spec);
      return true;
    }
    destroy(dom) { dom.__relatumMathPreview?.owner.detach(dom); }
    ignoreEvent() { return true; }
  }

  function measureMermaid(view, dom, coordinator, id) {
    coordinator.layout?.schedule();
    const epoch = coordinator.epoch, doc = view.state.doc;
    const current = () => dom.isConnected && !dom.closest('[hidden]') && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
      && epoch === coordinator.epoch && view.state.doc === doc && !compositionActive(view)
      && editableFence(coordinator.spec(view, id));
    view.requestMeasure({ key: dom, read() { return current() ? dom.getBoundingClientRect().height / view.scaleY : 0; },
      write(height) {
        if (!height || !current()) return;
        Promise.resolve().then(() => {
          if (!current()) return;
          const key = coordinator.spec(view, id).kind === 'cards' ? 'cardsHeights' : 'mermaidHeights';
          const heights = coordinator[key] ||= new Map(), previous = heights.get(id);
          if (previous != null && Math.abs(previous - height) < .5) return;
          heights.delete(id); heights.set(id, height);
          while (heights.size > 32) heights.delete(heights.keys().next().value);
          // Invalidate CM's height map after leaving its measurement write phase.
          view.dispatch({ effects: mermaidLayoutEffect.of(id) });
        });
      },
    });
  }

  class MermaidEditPreviewWidget extends WidgetType {
    constructor(spec, coordinator) { super(); this.spec = spec; this.coordinator = coordinator; this.epoch = coordinator.epoch; this.layoutHeight = coordinator[spec.kind === 'cards' ? 'cardsHeights' : 'mermaidHeights']?.get(spec.id) || 70; }
    eq(other) {
      return other.epoch === this.epoch && other.spec.id === this.spec.id && other.spec.fingerprint === this.spec.fingerprint
        && other.spec.calloutType === this.spec.calloutType && other.spec.calloutLast === this.spec.calloutLast && other.spec.calloutContext === this.spec.calloutContext
        && other.layoutHeight === this.layoutHeight;
    }
    get estimatedHeight() { return this.layoutHeight; }
    toDOM(view) {
      const dom = document.createElement('div'); dom.contentEditable = 'false';
      dom.addEventListener('mousedown', event => { if (!event.button && !event.target.closest('a')) event.preventDefault(); });
      this.updateDOM(dom, view); return dom;
    }
    updateDOM(dom, view) {
      const owner = view.plugin(this.coordinator.mermaidPreviewPlugin);
      if (!owner || dom.__relatumMermaidPreview && dom.__relatumMermaidPreview.epoch !== this.epoch) return false;
      owner.attach(dom, this.spec); return true;
    }
    destroy(dom) { dom.__relatumMermaidPreview?.owner.detach(dom); }
    ignoreEvent() { return true; }
  }

  function createMermaidEditPreviewPlugin(coordinator) {
    const plugin = ViewPlugin.fromClass(class {
      constructor(view) { this.view = view; this.entries = new Map(); this.disposed = false; }
      attach(dom, spec) {
        let entry = this.entries.get(dom);
        if (!entry) {
          entry = { owner: this, dom, spec, epoch: coordinator.epoch, control: null };
          this.entries.set(dom, entry); dom.__relatumMermaidPreview = entry;
          dom.innerHTML = safeIsolatedResult(spec.renderSource || spec.source).html;
          entry.control = (spec.kind === 'cards' ? attachNoteCards : attachNoteMermaid)(dom, { mode: 'live', editing: true, onLink: coordinator.onCardsLink, source: fencedCodeBody(spec.renderSource || spec.source), historyKey: entry.epoch + ':' + spec.id,
            isCurrent: () => {
              if (this.disposed || entry.epoch !== coordinator.epoch || this.entries.get(dom) !== entry || compositionActive(this.view)) return false;
              const value = this.view.state.field(coordinator.field, false), current = value?.byId.get(entry.spec.id);
              return !!current && value.activeIds.has(current.id) && current.source === entry.spec.source;
            },
            whenSettled: () => runWhenInputSettled(this.view, () => true),
            onLayout: () => runWhenInputSettled(this.view, () => {
              if (!this.disposed && entry.epoch === coordinator.epoch && dom.isConnected) {
                dom.style.removeProperty('min-height'); measureMermaid(this.view, dom, coordinator, entry.spec.id);
              }
            }),
          });
        }
        entry.spec = spec;
        dom.className = spec.kind === 'cards' ? 'note-live-rich-block is-cards note-live-cards-preview' : 'note-live-rich-block is-mermaid note-live-mermaid-preview';
        dom.setAttribute('aria-label', spec.kind === 'cards' ? (document.documentElement.lang === 'en' ? 'Cards preview' : 'Cards 预览') : (document.documentElement.lang === 'en' ? 'Diagram preview' : '图表预览'));
        if (spec.calloutType) {
          const descriptor = window.MarkdownMini.noteBlock(spec.calloutType);
          dom.classList.add('note-block-math'); dom.classList.toggle('note-color-block', !!descriptor.color);
          dom.classList.toggle('note-live-callout-last', !!spec.calloutLast); dom.style.cssText = descriptor.style;
        } else dom.removeAttribute('style');
        decorateNestedCalloutWidget(dom, this.view, spec, coordinator);
        const height = coordinator.mermaidHeights?.get(spec.id);
        if (spec.kind !== 'cards' && height && !dom.querySelector('.note-mermaid-stage > svg')) dom.style.minHeight = height + 'px';
        entry.control.update(fencedCodeBody(spec.renderSource || spec.source), spec.language);
      }
      detach(dom) {
        const entry = this.entries.get(dom); if (!entry) return;
        this.entries.delete(dom); delete dom.__relatumMermaidPreview; entry.control.destroy();
      }
      destroy() { this.disposed = true; Array.from(this.entries.keys()).forEach(dom => this.detach(dom)); }
    });
    coordinator.mermaidPreviewPlugin = plugin; return plugin;
  }

  function createMathEditPreviewPlugin(coordinator) {
    const plugin = ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view; this.entries = new Map(); this.timer = 0; this.running = false; this.disposed = false;
        this.workspaceActive = true; this.pageActive = true;
        this.visibility = () => this.syncVisibility();
        this.workspace = event => { this.workspaceActive = event.detail.workspace === 'notes'; this.syncVisibility(); };
        this.pagehide = () => { this.pageActive = false; this.pause(); };
        this.pageshow = () => { this.pageActive = true; this.syncVisibility(); };
      }
      foreground() {
        return this.pageActive && this.workspaceActive && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
          && this.view.dom.isConnected && !this.view.dom.closest('[hidden]');
      }
      current(entry, version) {
        if (this.disposed || this.entries.get(entry.dom) !== entry || entry.version !== version
            || coordinator.epoch !== entry.epoch || !entry.dom.isConnected || !this.foreground() || compositionActive(this.view)) return false;
        const value = this.view.state.field(coordinator.field, false), spec = value?.byId.get(entry.spec.id);
        return !!spec && value.activeIds.has(spec.id) && spec.source === entry.spec.source;
      }
      watch() {
        document.addEventListener('visibilitychange', this.visibility);
        document.addEventListener('relatum:start-workspacechange', this.workspace);
        window.addEventListener('canvasdesktop:visibility', this.visibility);
        window.addEventListener('pagehide', this.pagehide);
        window.addEventListener('pageshow', this.pageshow);
        this.observer = new MutationObserver(this.visibility);
        const host = this.view.dom.closest('.note-live-editor-host');
        if (host) this.observer.observe(host, { attributes: true, attributeFilter: ['hidden'] });
        const workspace = this.view.dom.closest('.note-workspace');
        if (workspace) this.observer.observe(workspace, { attributes: true, attributeFilter: ['hidden'] });
      }
      unwatch() {
        document.removeEventListener('visibilitychange', this.visibility);
        document.removeEventListener('relatum:start-workspacechange', this.workspace);
        window.removeEventListener('canvasdesktop:visibility', this.visibility);
        window.removeEventListener('pagehide', this.pagehide);
        window.removeEventListener('pageshow', this.pageshow);
        this.observer?.disconnect(); this.observer = null;
      }
      clear(node) {
        if (!node) return;
        try { window.MathJax?.typesetClear?.([node]); } catch (error) {}
        node.remove();
      }
      attach(dom, spec) {
        let entry = this.entries.get(dom);
        if (!entry) {
          if (!this.entries.size) this.watch();
          const status = document.createElement('div');
          status.className = 'note-live-math-status'; status.hidden = true;
          dom.appendChild(status);
          entry = { owner: this, dom, status, spec, epoch: coordinator.epoch, version: 0, pending: true, due: performance.now() };
          this.entries.set(dom, entry); dom.__relatumMathPreview = entry;
        } else if (editableMathSource(entry.spec) !== editableMathSource(spec)) {
          entry.version++; entry.pending = true; entry.due = performance.now() + 120;
        }
        entry.spec = spec;
        dom.className = 'note-live-rich-block is-math md-math-block note-live-math-preview';
        dom.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'Formula preview' : '公式预览');
        if (spec.calloutType) {
          const descriptor = window.MarkdownMini.noteBlock(spec.calloutType);
          dom.classList.add('note-block-math');
          dom.classList.toggle('note-color-block', !!descriptor.color);
          dom.classList.toggle('note-live-callout-last', !!spec.calloutLast);
          dom.style.cssText = descriptor.style;
        } else dom.removeAttribute('style');
        decorateNestedCalloutWidget(dom, this.view, spec, coordinator);
        this.schedule();
      }
      detach(dom) {
        const entry = this.entries.get(dom);
        if (!entry) return;
        entry.version++; this.entries.delete(dom); delete dom.__relatumMathPreview;
        this.clear(entry.content); this.clear(entry.stage);
        if (!this.entries.size) { clearTimeout(this.timer); this.timer = 0; this.unwatch(); }
      }
      pause() {
        clearTimeout(this.timer); this.timer = 0;
        this.entries.forEach(entry => {
          entry.version++; entry.pending = true; entry.due = performance.now();
          this.clear(entry.content); this.clear(entry.stage);
          entry.content = entry.stage = null; entry.status.hidden = true;
        });
      }
      syncVisibility() { if (!this.foreground()) this.pause(); else this.schedule(); }
      schedule() {
        clearTimeout(this.timer); this.timer = 0;
        if (this.disposed || this.running || !this.entries.size || !this.foreground() || compositionActive(this.view)) return;
        let next = null;
        this.entries.forEach(entry => { if (entry.pending && (!next || entry.due < next.due)) next = entry; });
        if (next) this.timer = setTimeout(() => { this.timer = 0; this.render(next); }, Math.max(0, next.due - performance.now()));
      }
      incomplete(entry, unavailable) {
        entry.status.textContent = document.documentElement.lang === 'en'
          ? (unavailable ? 'Formula preview unavailable' : 'Formula is incomplete')
          : (unavailable ? '公式预览暂不可用' : '公式尚未完成');
        entry.status.hidden = false;
        this.view.requestMeasure();
      }
      async render(entry) {
        if (!this.current(entry, entry.version)) return;
        this.running = true; entry.pending = false;
        const version = entry.version;
        const previous = mathTypesetQueue;
        let release;
        mathTypesetQueue = new Promise(resolve => { release = resolve; });
        let stage = null, processed = false;
        try {
          // A replaced editor/plugin can still have a typeset in flight. Share
          // the slot across those lifetimes and discard stale work before it runs.
          await previous;
          if (!this.current(entry, version)) return;
          const math = await ensureMathJax();
          await math.startup?.promise;
          if (!this.current(entry, version)) return;
          stage = document.createElement('div');
          stage.className = 'note-live-math-stage'; stage.setAttribute('aria-hidden', 'true');
          stage.textContent = editableMathSource(entry.spec);
          entry.stage = stage; entry.dom.appendChild(stage);
          await math.typesetPromise([stage]);
          if (!this.current(entry, version)) return;
          processed = true;
          if (incompleteMathPreview(stage, editableMathSource(entry.spec))) {
            this.incomplete(entry, false);
          } else {
            this.clear(entry.content);
            stage.className = 'note-live-math-preview-content'; stage.removeAttribute('aria-hidden');
            entry.content = stage; entry.stage = null; stage = null;
            entry.status.hidden = true;
            this.view.requestMeasure();
          }
        } catch (error) {
          if (this.current(entry, version)) { processed = true; this.incomplete(entry, true); }
        } finally {
          this.clear(stage);
          if (entry.stage === stage) entry.stage = null;
          if (!processed && this.entries.get(entry.dom) === entry && entry.version === version) entry.pending = true;
          release();
          this.running = false; this.schedule();
        }
      }
      update() { if (this.entries.size) this.schedule(); }
      destroy() { this.disposed = true; Array.from(this.entries.keys()).forEach(dom => this.detach(dom)); }
    });
    coordinator.mathPreviewPlugin = plugin;
    return plugin;
  }

  // Only the main live-preview surface installs this extension. Its target is
  // an existing source decoration, so parsing/guards stay owned by the inline
  // renderer (including virtualized lines, links and nested callouts).
  function createInlineMathPreview(coordinator, inlinePlugin, options) {
    const tooltipEffect = StateEffect.define();
    const tooltipField = StateField.define({
      create: () => null,
      update(value, transaction) {
        for (const effect of transaction.effects) if (effect.is(tooltipEffect)) value = effect.value;
        return value;
      },
      provide: field => CM.showTooltip.from(field),
    });
    const plugin = ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view; this.version = 0; this.timer = 0; this.dead = false; this.running = false;
        this.pageActive = true; this.windowActive = true;
        this.createTooltip = () => this.mount();
        this.unwatch = watchNoteRenderLifecycle(event => {
          if (event.type === 'pagehide') this.pageActive = false;
          if (event.type === 'pageshow') this.pageActive = true;
          this.sync();
        });
        this.blur = () => { this.windowActive = false; this.close(); };
        this.focus = () => { this.windowActive = true; this.sync(); };
        this.dismiss = () => this.close();
        this.events = [[window, 'blur', this.blur], [window, 'focus', this.focus],
          [document, 'relatum:note-theme-beforechange', this.dismiss], [document, 'relatum:languagechange', this.dismiss]];
        this.events.forEach(([host, name, listener]) => host.addEventListener(name, listener));
        queueMicrotask(() => { if (!this.dead) this.sync(); });
      }
      ready() {
        return !this.dead && this.pageActive && this.windowActive && options.active() && this.view.hasFocus
          && !this.view.state.readOnly && !compositionActive(this.view) && !options.pending() && noteRenderForeground(this.view);
      }
      findTarget() {
        const { state } = this.view, selection = state.selection;
        if (!this.ready() || selection.ranges.length !== 1 || !selection.main.empty) return null;
        const head = selection.main.head;
        let target = null;
        this.view.plugin(inlinePlugin)?.decorations.between(head, head, (from, to, decoration) => {
          if (decoration.spec.class !== 'note-live-math-source') return;
          const source = state.doc.sliceString(from, to), size = source.startsWith('\\(') ? 2 : 1;
          if (head < from + size || head > to - size || !source.slice(size, -size).trim()) return;
          target = { from, to, source, head, doc: state.doc, epoch: coordinator.epoch };
        });
        return target;
      }
      clear(node) {
        if (!node) return;
        try { window.MathJax?.typesetClear?.([node]); } catch (_) {}
        node.remove();
      }
      clearContent() {
        this.clear(this.content); this.clear(this.stage);
        this.content = this.stage = null; this.renderedSource = null;
        if (this.status) this.status.hidden = true;
      }
      publish() {
        if (this.queued || this.dead) return;
        this.queued = true;
        queueMicrotask(() => {
          this.queued = false;
          if (this.dead) return;
          const previous = this.view.state.field(tooltipField, false), target = this.target;
          if (target ? previous?.pos === target.head : !previous) return;
          this.view.dispatch({ effects: tooltipEffect.of(target
            ? { pos: target.head, above: false, strictSide: false, create: this.createTooltip } : null),
            annotations: Transaction.addToHistory.of(false) });
        });
      }
      close() {
        this.version++; clearTimeout(this.timer); this.timer = 0;
        this.target = null; this.pending = false; this.clearContent();
        if (this.dom) this.dom.hidden = true;
        this.publish();
      }
      sync(update) {
        if (this.dead) return;
        if (update?.docChanged || update?.selectionSet) this.dismissed = false;
        const target = this.dismissed ? null : this.findTarget();
        if (!target) {
          this.close();
          if (options.pending() && !this.waiting) {
            this.waiting = true;
            options.settled().then(() => { this.waiting = false; if (!this.dead) this.sync(); }, () => { this.waiting = false; });
          }
          return;
        }
        const previous = this.target;
        const same = previous && previous.epoch === target.epoch
          && (update?.docChanged ? update.changes.mapPos(previous.from, -1) : previous.from) === target.from
          && (update?.docChanged ? update.changes.mapPos(previous.to, 1) : previous.to) === target.to;
        if (!same) { this.version++; this.clearContent(); this.pending = true; this.due = performance.now(); }
        else if (previous.doc !== target.doc || previous.source !== target.source) {
          this.version++; this.pending = this.renderedSource !== target.source;
          this.due = performance.now() + 120;
        }
        this.target = target;
        if (this.dom) this.dom.hidden = false;
        this.publish(); this.schedule();
      }
      mount() {
        const dom = document.createElement('div'), status = document.createElement('div');
        dom.className = 'note-inline-math-preview'; dom.contentEditable = 'false';
        dom.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'Formula preview' : '公式预览');
        status.className = 'note-inline-math-status'; status.hidden = true; status.setAttribute('role', 'status');
        dom.appendChild(status); this.dom = dom; this.status = status;
        // Native scrollbar gestures remain available; the formula itself never
        // takes the caret from the source editor.
        dom.addEventListener('mousedown', event => {
          const rect = dom.getBoundingClientRect();
          if (event.clientX < rect.left + dom.clientWidth && event.clientY < rect.top + dom.clientHeight) event.preventDefault();
        });
        this.schedule();
        return { dom,
          destroy: () => {
            if (this.dom !== dom) return;
            this.version++; clearTimeout(this.timer); this.timer = 0; this.clearContent();
            this.dom = this.status = null;
            if (this.target) this.pending = true;
          } };
      }
      schedule() {
        clearTimeout(this.timer); this.timer = 0;
        if (!this.pending || this.running || !this.dom || !this.target || !this.ready()) return;
        this.timer = setTimeout(() => { this.timer = 0; this.render(); }, Math.max(0, this.due - performance.now()));
      }
      async render() {
        const target = this.target, version = this.version, dom = this.dom;
        const current = () => version === this.version && this.dom === dom && dom?.isConnected && this.ready()
          && this.target?.doc === target.doc && this.view.state.doc === target.doc && coordinator.epoch === target.epoch;
        if (!target || !current()) return;
        this.running = true; this.pending = false;
        const stage = document.createElement('div'); stage.className = 'note-inline-math-stage';
        stage.setAttribute('aria-hidden', 'true'); stage.textContent = target.source;
        this.stage = stage; dom.appendChild(stage);
        try {
          if (!await typesetMath(stage, current) || !current()) return;
          if (incompleteMathPreview(stage, target.source)) this.message(false);
          else {
            this.clear(this.content);
            stage.className = 'note-inline-math-content'; stage.removeAttribute('aria-hidden');
            this.content = stage; this.stage = null; this.renderedSource = target.source; this.status.hidden = true;
            this.view.requestMeasure();
          }
        } catch (_) { if (current()) this.message(true); }
        finally {
          if (this.content !== stage) this.clear(stage);
          if (this.stage === stage) this.stage = null;
          this.running = false; this.schedule();
        }
      }
      message(unavailable) {
        this.status.textContent = document.documentElement.lang === 'en'
          ? (unavailable ? 'Formula preview unavailable' : 'Formula is incomplete')
          : (unavailable ? '公式预览暂不可用' : '公式尚未完成');
        this.status.hidden = false; this.view.requestMeasure();
      }
      update(update) { this.sync(update); }
      destroy() {
        this.dead = true; this.close(); this.unwatch();
        this.events.forEach(([host, name, listener]) => host.removeEventListener(name, listener));
      }
    }, { eventHandlers: {
      compositionstart() { this.close(); return false; },
      blur() { this.close(); return false; },
      keydown(event) {
        if (event.key === 'Escape' && this.target) { this.dismissed = true; this.close(); }
        return false;
      },
    } });
    return { plugin, extensions: [tooltipField, CM.tooltips({ parent: document.body, position: 'fixed' }), plugin] };
  }

  class TaskWidget extends WidgetType {
    constructor(checked, from, options) { super(); this.checked = checked; this.from = from; this.options = options; }
    eq(other) { return other.checked === this.checked && other.from === this.from; }
    toDOM(view) {
      const wrap = document.createElement('span');
      wrap.className = 'note-live-task-widget';
      const box = document.createElement('input');
      box.type = 'checkbox'; box.checked = this.checked; box.className = 'note-live-task';
      const english = document.documentElement.lang === 'en';
      box.setAttribute('aria-label', english ? (this.checked ? 'Mark incomplete' : 'Mark complete') : (this.checked ? '标记为未完成' : '标记为完成'));
      box.addEventListener('mousedown', (event) => event.preventDefault());
      box.addEventListener('click', (event) => {
        event.preventDefault(); event.stopPropagation();
        if (compositionActive(view) || view.state.readOnly || !/^\[[ xX]\]$/.test(view.state.doc.sliceString(this.from, this.from + 3))) return;
        view.dispatch({ changes: { from: this.from + 1, to: this.from + 2, insert: this.checked ? ' ' : 'x' },
          userEvent: 'input.note-task', annotations: CM.isolateHistory ? CM.isolateHistory.of('full') : [] });
        view.focus();
      });
      const anchor = document.createElement('span');
      anchor.className = 'note-live-task-anchor';
      anchor.setAttribute('aria-hidden', 'true');
      // A view-only glyph measures the normal text baseline after the checkbox
      // margin, even when there is no editable text on the line yet.
      anchor.textContent = '\u200b';
      wrap.append(box, anchor);
      return wrap;
    }
    coordsAt(dom, position) {
      if (!position) return null;
      const rect = dom.lastElementChild.getBoundingClientRect();
      return { left: rect.left, right: rect.left, top: rect.top, bottom: rect.bottom };
    }
    ignoreEvent() { return false; }
  }

  class BulletWidget extends WidgetType {
    constructor(ordered, label) { super(); this.ordered = ordered; this.label = label; }
    eq(other) { return other.ordered === this.ordered && other.label === this.label; }
    toDOM() {
      const span = document.createElement('span');
      span.className = 'note-live-list-marker' + (this.ordered ? '' : ' is-unordered');
      span.textContent = this.ordered ? this.label : '•';
      if (this.ordered && /^\d+[.)]$/.test(this.label)) {
        span.classList.add('note-number');
        const suffix = document.createElement('span');
        suffix.className = 'note-number-suffix';
        suffix.textContent = this.label.slice(-1);
        span.replaceChildren(this.label.slice(0, -1), suffix);
      }
      span.setAttribute('aria-hidden', 'true');
      return span;
    }
  }

  class InlineMathWidget extends WidgetType {
    constructor(source, from, to, coordinator) {
      super(); this.source = source; this.from = from; this.to = to;
      this.coordinator = coordinator; this.epoch = coordinator.epoch;
    }
    eq(other) {
      return other.source === this.source && other.from === this.from && other.to === this.to
        && other.epoch === this.epoch;
    }
    reveal(view, event) {
      if (compositionActive(view)) return;
      if (event) { event.preventDefault(); event.stopPropagation(); }
      const delimiterLength = this.source.startsWith('\\(') ? 2 : 1;
      const inside = Math.max(this.from + delimiterLength, this.to - delimiterLength);
      // Atomic ranges intentionally clamp a selection that starts inside the
      // hidden source. First touch the boundary so this widget is removed,
      // then place the real caret in the now-visible formula source.
      view.dispatch({ selection: EditorSelection.cursor(this.from), scrollIntoView: true });
      const doc = view.state.doc;
      requestAnimationFrame(() => {
        if (!view.dom.isConnected || view.state.doc !== doc || compositionActive(view)) return;
        view.dispatch({ selection: EditorSelection.cursor(inside), scrollIntoView: true });
        view.focus();
      });
    }
    toDOM(view) {
      const span = document.createElement('span');
      span.className = 'note-live-inline-math';
      span.textContent = this.source;
      span.setAttribute('aria-label', '点击编辑公式源码');
      span.addEventListener('mousedown', (event) => this.reveal(view, event));
      span.addEventListener('click', (event) => this.reveal(view, event));
      const token = {};
      this.token = token;
      const current = () => this.token === token && span.isConnected && this.coordinator.epoch === this.epoch;
      runWhenInputSettled(view, () => typesetMath(span, current)).then(rendered => {
        if (rendered) return runWhenInputSettled(view, () => { if (current()) view.requestMeasure(); });
      }).catch(() => { span.classList.add('is-failed'); });
      return span;
    }
    destroy(dom) { this.token = null; if (dom && typeof window.MathJax?.typesetClear === 'function') window.MathJax.typesetClear([dom]); }
    ignoreEvent() { return false; }
  }

  function imageSelectionMatches(viewOrState, from, to) {
    const state = viewOrState && viewOrState.state ? viewOrState.state : viewOrState;
    const range = state.selection.main;
    return !range.empty && range.from === from && range.to === to;
  }

  function currentImageRange(view, from, to) {
    if (from < 0 || to <= from || to > view.state.doc.length) return null;
    const source = view.state.doc.sliceString(from, to);
    const parsed = parseStandaloneImage(source);
    return parsed && !canvasImage(parsed) ? { from: from, to: to, parsed: parsed } : null;
  }

  function imageRangeForLiveMode(state) {
    const selection = state.selection.main;
    const accepts = (from, to) => selection.empty
      ? selection.head > from && selection.head < to
      : selection.from < to && selection.to > from;
    const line = state.doc.lineAt(selection.head);
    const standalone = parseStandaloneImage(line.text);
    if (standalone && !isRemoteTarget(standalone.target) && accepts(line.from, line.to)) {
      return { from: line.from, to: line.to };
    }

    const tree = syntaxTree(state);
    for (const side of [1, -1]) {
      let node = tree.resolveInner(clamp(selection.head, 0, state.doc.length), side);
      while (node && node.name !== 'Image') node = node.parent;
      if (!node || !accepts(node.from, node.to)) continue;
      const parsed = parseMarkdownImage(state.doc.sliceString(node.from, node.to));
      if (parsed && !isRemoteTarget(parsed.target)) return { from: node.from, to: node.to };
    }

    const wiki = /!\[\[[^\]\n]+?\]\]/g;
    let match;
    while ((match = wiki.exec(line.text))) {
      const from = line.from + match.index;
      const to = from + match[0].length;
      const parsed = parseStandaloneImage(match[0]);
      if (parsed && !isRemoteTarget(parsed.target) && accepts(from, to)) return { from: from, to: to };
    }
    return null;
  }

  function exactSelectedImageRange(state) {
    const selection = state.selection.main;
    if (selection.empty) return null;
    const image = imageRangeForLiveMode(state);
    return image && image.from === selection.from && image.to === selection.to ? image : null;
  }

  function adjacentImageRange(state, backward) {
    const selection = state.selection.main;
    if (!selection.empty) return exactSelectedImageRange(state);
    const head = selection.head;
    const line = state.doc.lineAt(head);
    const standaloneAt = (candidate) => {
      if (!candidate) return null;
      const parsed = parseStandaloneImage(candidate.text);
      return parsed && !isRemoteTarget(parsed.target)
        ? { from: candidate.from, to: candidate.to, parsed: parsed }
        : null;
    };
    const current = standaloneAt(line);
    // A block replacement has one visual object but two source boundaries.
    // Either deletion key at either boundary should remove that object whole.
    if (current && (head === line.from || head === line.to)) return current;

    // A block image visually occupies its own line. When the caret is on the
    // adjacent empty line, treat Backspace/Delete as an object operation too,
    // instead of peeling one hidden Markdown delimiter off the image token.
    if (!line.length && head === line.from) {
      const number = line.number + (backward ? -1 : 1);
      if (number >= 1 && number <= state.doc.lines) {
        const neighbour = standaloneAt(state.doc.line(number));
        if (neighbour) return neighbour;
      }
    }

    let node = syntaxTree(state).resolveInner(clamp(head, 0, state.doc.length), backward ? -1 : 1);
    while (node && node.name !== 'Image') node = node.parent;
    if (node && (backward ? node.to === head : node.from === head)) {
      const parsed = parseMarkdownImage(state.doc.sliceString(node.from, node.to));
      if (parsed && !isRemoteTarget(parsed.target)) return { from: node.from, to: node.to, parsed: parsed };
    }

    const wiki = /!\[\[[^\]\n]+?\]\]/g;
    let match;
    while ((match = wiki.exec(line.text))) {
      const from = line.from + match.index;
      const to = from + match[0].length;
      if (backward ? to !== head : from !== head) continue;
      const parsed = parseStandaloneImage(match[0]);
      if (parsed && !isRemoteTarget(parsed.target)) return { from: from, to: to, parsed: parsed };
    }
    return null;
  }

  function applyImageDimensions(frame, parsed) {
    frame.classList.toggle('has-explicit-size', !!parsed.width);
    frame.classList.toggle('has-explicit-box', !!(parsed.width && parsed.height));
    if (!parsed.width) return;
    frame.style.width = 'min(100%,' + parsed.width + 'px)';
    if (parsed.height) frame.style.aspectRatio = parsed.width + ' / ' + parsed.height;
  }

  function createImageTextSizer() {
    const frames = new Set();
    const onWheel = (event) => {
      if (event.ctrlKey || event.metaKey) return;
      const labels = Array.from(event.currentTarget.querySelectorAll('.note-image-text-box:not(.note-image-text-measurer), .note-image-text-editor')).reverse();
      for (const label of labels) {
        if (label.hidden) continue;
        const rect = label.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) continue;
        const before = label.scrollTop;
        const unit = event.deltaMode === 1 ? parseFloat(getComputedStyle(label).lineHeight) || 16 : event.deltaMode === 2 ? label.clientHeight : 1;
        label.scrollTop += event.deltaY * unit;
        if (before !== label.scrollTop) { event.preventDefault(); event.stopPropagation(); }
        break;
      }
    };
    const update = (frame) => {
      if (!frame || !frame.isConnected) return;
      const width = frame.getBoundingClientRect().width;
      const unit = (width / 100) + 'px';
      if (width > 0 && frame.style.getPropertyValue('--note-image-text-unit') !== unit) frame.style.setProperty('--note-image-text-unit', unit);
      frame.dispatchEvent(new Event('image-text-measure'));
      const sizes = Array.from(frame.querySelectorAll('.note-image-text-box:not(.note-image-text-measurer)')).filter(label => !label.hidden).map(label => {
        const rect = label.getBoundingClientRect();
        return { label, width: (rect.width / 2) + 'px', height: (rect.height / 2) + 'px' };
      });
      sizes.forEach(({ label, width, height }) => {
        if (label.style.getPropertyValue('--image-text-half-width') !== width) label.style.setProperty('--image-text-half-width', width);
        if (label.style.getPropertyValue('--image-text-half-height') !== height) label.style.setProperty('--image-text-half-height', height);
      });
    };
    const refresh = () => frames.forEach(update);
    window.addEventListener('relatum:image-text-scale', refresh);
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => entries.forEach((entry) => update(entry.target))) : null;
    return {
      observe(frame) {
        if (!frame || frames.has(frame)) return;
        frames.add(frame); update(frame);
        frame.addEventListener('wheel', onWheel, { passive: false });
        if (observer) observer.observe(frame);
      },
      unobserve(frame) {
        frames.delete(frame);
        frame.removeEventListener('wheel', onWheel);
        if (observer) observer.unobserve(frame);
      },
      update,
      destroy() {
        window.removeEventListener('relatum:image-text-scale', refresh);
        if (observer) observer.disconnect();
        frames.forEach((frame) => frame.removeEventListener('wheel', onWheel));
        frames.clear();
      },
    };
  }

  function imageTextItemId() {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'image-text-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function imageFailureLabel(code) {
    const labels = {
      unsafe_path: ['仅支持笔记库内相对路径，请将图片放入笔记库后使用相对路径', 'Only relative paths inside the note library are supported'],
      not_found: ['图片不存在，请检查相对路径或图片是否已移动', 'Image not found; check its relative path or whether it was moved'],
      unsupported_type: ['不支持这种图片格式，请使用 PNG、JPEG、WebP、GIF、BMP 或静态 SVG', 'Unsupported image format; use PNG, JPEG, WebP, GIF, BMP or static SVG'],
      too_large: ['图片超过文件大小或像素尺寸限制', 'Image exceeds the file size or pixel dimension limit'],
      ambiguous_image: ['图片文件名不唯一，请使用库内完整路径', 'Image name is ambiguous; use a full vault path'],
    };
    return (labels[code] || ['图片无法加载', 'Image could not be loaded'])[document.documentElement.lang === 'en' ? 1 : 0];
  }

  const imageSizeHints = new Map();
  let imageSizeHintBytes = 0;
  function forgetImageSizeHint(url) {
    const previous = imageSizeHints.get(url);
    if (!previous) return;
    imageSizeHintBytes -= previous.bytes;
    imageSizeHints.delete(url);
  }
  function rememberImageSizeHint(url, width, height) {
    forgetImageSizeHint(url);
    const bytes = url.length * 2 + 48;
    if (bytes > 64 * 1024) return;
    imageSizeHints.set(url, { width, height, bytes });
    imageSizeHintBytes += bytes;
    while (imageSizeHints.size > 256 || imageSizeHintBytes > 64 * 1024) {
      forgetImageSizeHint(imageSizeHints.keys().next().value);
    }
  }
  function clearImageSizeHints() {
    imageSizeHints.clear();
    imageSizeHintBytes = 0;
  }
  window.addEventListener?.('pagehide', clearImageSizeHints);
  window.addEventListener?.('relatum:note-system', event => {
    if (event.detail.clear) clearImageSizeHints();
  });

  function prepareLocalImage(image, frame, url, target, isCurrent) {
    image.__noteImageCleanup?.();
    let disposed = false, requested = false, cancelProbe = null;
    const svg = /\.svg$/i.test(target);
    frame.classList.toggle('has-svg-auto-size', svg);
    frame.style.removeProperty('--note-svg-natural-width');
    frame.style.removeProperty('--note-svg-ratio');
    const applySvgSize = (width, height) => {
      // Percentage-sized SVGs have a ratio but no intrinsic width. Give the
      // fit-content frame a definite, bounded image width to break that cycle.
      frame.style.setProperty('--note-svg-natural-width', width + 'px');
      frame.style.setProperty('--note-svg-ratio', width / height);
    };
    const clearReservation = () => {
      if (!image.hasAttribute('data-note-image-size-hint')) return;
      image.removeAttribute('data-note-image-size-hint');
      image.style.removeProperty('--note-image-hint-width');
      image.style.removeProperty('--note-image-hint-ratio');
      frame.style.removeProperty('--note-svg-natural-width');
      frame.style.removeProperty('--note-svg-ratio');
    };
    const current = () => !disposed && image.__noteImageCleanup === cleanup && image.isConnected && frame.isConnected && (!isCurrent || isCurrent());
    const loaded = () => {
      if (!current() || !image.naturalWidth || !image.naturalHeight) return;
      clearReservation();
      const { naturalWidth: width, naturalHeight: height } = image;
      rememberImageSizeHint(url, width, height);
      if (svg) applySvgSize(width, height);
    };
    const reserve = (width, height) => {
      if (frame.classList.contains('has-explicit-box')) return false;
      image.setAttribute('data-note-image-size-hint', '');
      image.style.setProperty('--note-image-hint-width', width + 'px');
      image.style.setProperty('--note-image-hint-ratio', width / height);
      if (svg) applySvgSize(width, height);
      return true;
    };
    const hint = imageSizeHints.get(url);
    if (hint && reserve(hint.width, hint.height)) {
      imageSizeHints.delete(url);
      imageSizeHints.set(url, hint);
    }
    image.__noteReserveSize = (width, height) => {
      if (!current() || image.naturalWidth || frame.classList.contains('is-failed')
          || !Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0
          || !reserve(width, height)) return false;
      rememberImageSizeHint(url, width, height);
      return true;
    };
    image.addEventListener('load', loaded);
    const foreground = () => !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
      && !frame.closest('[hidden]') && (!frame.closest('.note-workspace') || document.body.dataset.startWorkspace === 'notes');
    const show = code => {
      const label = imageFailureLabel(code);
      frame.classList.add('is-failed'); frame.dataset.errorLabel = label;
      const fallback = frame.querySelector('.md-local-image-fallback');
      if (fallback) fallback.textContent = label;
    };
    const failed = () => {
      if (!current()) return;
      clearReservation();
      forgetImageSizeHint(url);
      const failedUrl = image.src;
      show(''); image.removeAttribute('src');
      if (requested || !foreground()) return;
      requested = true;
      const endpoint = new URL(failedUrl, document.baseURI);
      if (endpoint.origin !== location.origin || endpoint.pathname !== '/api/note-asset') return;
      const controller = new AbortController();
      const events = [[document, 'visibilitychange'], [window, 'canvasdesktop:visibility'],
        [document, 'relatum:start-workspacechange'], [window, 'pagehide']];
      const cancel = () => { controller.abort(); finish(); };
      const lifecycle = event => { if (event.type === 'pagehide' || !current() || !foreground()) cancel(); };
      const timer = setTimeout(cancel, 5000);
      const finish = () => {
        clearTimeout(timer);
        events.forEach(([host, name]) => host.removeEventListener(name, lifecycle));
        if (cancelProbe === cancel) cancelProbe = null;
      };
      cancelProbe = cancel;
      events.forEach(([host, name]) => host.addEventListener(name, lifecycle));
      fetch(failedUrl, { signal: controller.signal }).then(response => {
        if (response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
        return response.json();
      }).then(error => {
        if (!controller.signal.aborted && current() && foreground() && !image.hasAttribute('src') && error?.code) show(error.code);
      }).catch(() => {}).finally(finish);
    };
    function cleanup() {
      disposed = true; cancelProbe?.(); clearReservation(); image.removeEventListener('error', failed); image.removeEventListener('load', loaded);
      if (image.__noteImageCleanup === cleanup) {
        delete image.__noteImageCleanup;
        delete image.__noteReserveSize;
      }
    }
    image.__noteImageCleanup = cleanup;
    image.addEventListener('error', failed, { once: true });
    if (absoluteImageTarget(target)) { show('unsafe_path'); image.removeAttribute('src'); }
    else image.src = url;
    return cleanup;
  }

  function releaseImageFailures(root) {
    root?.querySelectorAll('img').forEach(image => image.__noteImageCleanup?.());
  }

  function createInteractiveImage(owner, view, parsed, notePath, options, resolveRange, block) {
    const initial = resolveRange();
    const frame = document.createElement('span');
    frame.className = 'note-live-image-frame ' + (block ? 'is-block' : 'is-inline');
    frame.setAttribute('role', 'img');
    frame.setAttribute('aria-label', parsed.alt || parsed.target.split('/').pop() || '图片');
    imageContextResolvers.set(frame, resolveRange);
    applyImageDimensions(frame, parsed);
    if (initial && imageSelectionMatches(view, initial.from, initial.to)) frame.classList.add('is-selected');

    const image = document.createElement('img');
    image.alt = parsed.alt || parsed.target.split('/').pop() || '';
    image.loading = 'lazy'; image.decoding = 'async';
      image.addEventListener('load', () => {
        if (!frame.isConnected) return;
        if (options.imageTextSizer) options.imageTextSizer.update(frame);
        runWhenInputSettled(view, () => { if (frame.isConnected) view.requestMeasure(); });
      }, { once: true });
    frame.appendChild(image);
    const cleanupImage = prepareLocalImage(image, frame, options.imageUrl(notePath, parsed.target, parsed.syntax), parsed.target,
      () => { const range = resolveRange(); return absoluteImageTarget(parsed.target) || !!range && range.parsed.target === parsed.target; });

    const imageTextItems = block && !absoluteImageTarget(parsed.target) && Array.isArray(parsed.imageTextItems) ? parsed.imageTextItems : [];
    const imageTextController = block && !absoluteImageTarget(parsed.target) && parsed.imageTextEditable !== false ? options.imageTextController : null;
    let imageTextLayer = null;
    let imageTextDraftCleanup = null;
    let imageTextDraftCommit = false;
    let unregisterImageText = null;

    function currentItems() {
      const current = resolveRange();
      return current && Array.isArray(current.parsed.imageTextItems)
        ? current.parsed.imageTextItems.map((item) => Object.assign({}, item)) : [];
    }

    function commitImageTextItems(items, selectedId) {
      const current = resolveRange();
      const markdownMini = window.MarkdownMini;
      if (!current || !current.parsed.imageTextEditable || !markdownMini
          || typeof markdownMini.serializeImageBlock !== 'function') return false;
      const replacement = markdownMini.wrapNoteContainer(markdownMini.serializeImageBlock(current.parsed, items), current.parsed.container);
      if (!replacement || replacement === view.state.doc.sliceString(current.from, current.to)) return false;
      if (imageTextController) imageTextController.prepareRange(current.from, current.from + replacement.length, selectedId || '');
      view.dispatch({
        changes: { from: current.from, to: current.to, insert: replacement },
        selection: EditorSelection.range(current.from, current.from + replacement.length),
        scrollIntoView: true,
        userEvent: 'input.image-text',
      });
      return true;
    }

    function positionStyle(element, item) {
      element.style.left = 'clamp(var(--image-text-half-width, 0px), ' + (item.x * 100) + '%, calc(100% - var(--image-text-half-width, 0px)))';
      element.style.top = 'clamp(var(--image-text-half-height, 0px), ' + (item.y * 100) + '%, calc(100% - var(--image-text-half-height, 0px)))';
      element.dataset.imageTextSize = item.size;
      element.dataset.imageTextColor = item.color;
    }

    function clampImageTextPosition(item, element) {
      const imageRect = image.getBoundingClientRect();
      const elementRect = element.getBoundingClientRect();
      if (!imageRect.width || !imageRect.height) return item;
      const halfX = Math.min(.5, elementRect.width / imageRect.width / 2);
      const halfY = Math.min(.5, elementRect.height / imageRect.height / 2);
      return Object.assign({}, item, {
        x: clamp(item.x, halfX, 1 - halfX),
        y: clamp(item.y, halfY, 1 - halfY),
      });
    }

    function cancelDraft(dispose) {
      // A draft whose page-side pointer already scheduled a commit must land
      // that commit instead of dropping the visible text when another box or
      // the mode itself takes over.
      if (imageTextDraftCleanup) imageTextDraftCleanup(dispose ? false : imageTextDraftCommit, !!dispose);
    }

    function beginTextEdit(item, point) {
      if (!imageTextLayer || !imageTextController || !imageTextController.active) return;
      if (imageTextController.draftActive) return;
      cancelDraft();
      imageTextDraftCommit = false;
      const isNew = !item;
      const draft = item ? Object.assign({}, item) : {
        id: imageTextItemId(), text: '', x: point.x, y: point.y,
        size: imageTextController.defaults.size, color: imageTextController.defaults.color,
      };
      const prior = item && Array.from(imageTextLayer.querySelectorAll('[data-image-text-id]'))
        .find((candidate) => candidate.dataset.imageTextId === item.id);
      if (prior) prior.hidden = true;
      const editor = document.createElement('textarea');
      editor.className = 'note-image-text-editor';
      editor.value = draft.text;
      editor.maxLength = 1000;
      editor.rows = 1;
      editor.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'Image text' : '图片文字');
      positionStyle(editor, draft);
      imageTextLayer.appendChild(editor);
      const measurer = document.createElement('span');
      measurer.className = 'note-image-text-box note-image-text-measurer';
      positionStyle(measurer, draft);
      imageTextLayer.appendChild(measurer);
      imageTextController.beginDraft();
      frame.classList.add('is-image-text-editing');
      imageTextController.select(draft.id);
      const fit = () => {
        const value = editor.value || '\u200b';
        measurer.textContent = value.endsWith('\n') ? value + '\u200b' : value;
        const measured = measurer.getBoundingClientRect();
        editor.style.width = Math.max(1, Math.ceil(measured.width)) + 'px';
        editor.style.height = Math.max(1, Math.ceil(measured.height)) + 'px';
        const fitted = clampImageTextPosition(draft, editor);
        draft.x = fitted.x; draft.y = fitted.y;
        positionStyle(editor, draft);
      };
      fit();
      frame.addEventListener('image-text-measure', fit);
      let finished = false;
      let textComposing = false;
      let pendingCommit = false;
      let finishFrame = 0;
      let pagePointerPreeditText = null;
      let dismissAfterFinish = false;
      let switchAfterFinish = '';
      let switchGesture = null;
      const restoreSwitchPreview = () => {
        if (switchGesture && switchGesture.item && switchGesture.label.isConnected) {
          positionStyle(switchGesture.label, switchGesture.item);
          switchGesture.label.classList.remove('is-dragging');
        }
      };
      const clearSwitchGesture = () => {
        document.removeEventListener('pointermove', onSwitchMove, true);
        document.removeEventListener('pointerup', onSwitchUp, true);
        document.removeEventListener('pointercancel', onSwitchCancel, true);
      };
      const finish = (commit, dispose) => {
        if (finished) return;
        if (textComposing && !dispose) { pendingCommit = pendingCommit || commit; return; }
        finished = true;
        frame.classList.remove('is-image-text-editing');
        restoreSwitchPreview();
        imageTextDraftCommit = false;
        if (finishFrame) cancelAnimationFrame(finishFrame);
        editor.removeEventListener('blur', onBlur);
        editor.removeEventListener('keydown', onKeyDown);
        editor.removeEventListener('contextmenu', onContextMenu);
        editor.removeEventListener('input', fit);
        frame.removeEventListener('image-text-measure', fit);
        editor.removeEventListener('compositionstart', onCompositionStart);
        editor.removeEventListener('compositionend', onCompositionEnd);
        document.removeEventListener('pointerdown', onPagePointerDown, true);
        clearSwitchGesture();
        editor.remove();
        measurer.remove();
        if (prior) {
          prior.hidden = false;
          if (!commit || dispose) {
            prior.textContent = item.text;
            positionStyle(prior, item);
          }
        }
        if (options.imageTextSizer) options.imageTextSizer.update(frame);
        imageTextDraftCleanup = null;
        const text = editor.value.replace(/\r\n?/g, '\n').slice(0, 1000);
        const switchedTo = dispose ? '' : switchAfterFinish;
        switchAfterFinish = '';
        if (!commit || (isNew && !text.trim())) {
          imageTextController.select(isNew ? '' : draft.id);
          imageTextController.endDraft();
          if (switchedTo) imageTextController.switchTo(switchedTo, switchGesture);
          if (dismissAfterFinish) imageTextController.setActive(false);
          return;
        }
        const items = currentItems();
        const next = Object.assign({}, draft, { text: text });
        const index = items.findIndex((candidate) => candidate.id === draft.id);
        if (!text.trim()) {
          if (index >= 0) items.splice(index, 1);
        } else if (index >= 0) items[index] = next; else items.push(next);
        try {
          commitImageTextItems(items, text.trim() ? draft.id : '');
        } finally {
          imageTextController.endDraft();
        }
        // Committing re-pins this box; the box the user clicked wins instead.
        if (switchedTo) imageTextController.switchTo(switchedTo, switchGesture);
        if (dismissAfterFinish) imageTextController.setActive(false);
      };
      const finishCommittedText = () => {
        if (finished) return;
        imageTextDraftCommit = true;
        if (textComposing || (switchGesture && !switchGesture.released)) { pendingCommit = true; return; }
        if (finishFrame) cancelAnimationFrame(finishFrame);
        let quietFrames = 0;
        const settle = () => {
          finishFrame = 0;
          if (finished) return;
          if (textComposing || (switchGesture && !switchGesture.released)) { pendingCommit = true; return; }
          if (quietFrames < 1) {
            quietFrames += 1;
            finishFrame = requestAnimationFrame(settle);
            return;
          }
          pendingCommit = false;
          finish(true);
        };
        finishFrame = requestAnimationFrame(settle);
      };
      const onBlur = () => finishCommittedText();
      const onContextMenu = (event) => {
        event.preventDefault();
        event.stopPropagation();
        // Right-click is an explicit commit, like leaving the text field.
        // Preserve visible preedit while the native IME host loses focus;
        // do not remove that host before its compositionend arrives.
        if (textComposing) pagePointerPreeditText = editor.value;
        finishCommittedText();
        view.focus();
      };
      const onKeyDown = (event) => {
        event.stopPropagation();
        if (event.isComposing || event.keyCode === 229 || textComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); finish(false); view.focus(); }
        else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault(); finishCommittedText(); view.focus();
        }
      };
      const onCompositionStart = () => {
        pagePointerPreeditText = null;
        textComposing = true;
        if (finishFrame) cancelAnimationFrame(finishFrame);
        finishFrame = 0;
      };
      const onCompositionEnd = () => {
        textComposing = false;
        if (pagePointerPreeditText !== null) {
          // A page-side pointer ends the text box without choosing an OS
          // candidate. Preserve exactly what was visible at pointerdown even
          // if the IME emits a different final input while losing focus.
          editor.value = pagePointerPreeditText;
          pagePointerPreeditText = null;
          fit();
          pendingCommit = true;
        }
        if (pendingCommit || document.activeElement !== editor) finishCommittedText();
      };
      const onSwitchMove = (event) => {
        if (!switchGesture || event.pointerId !== switchGesture.pointerId) return;
        switchGesture.dx = event.clientX - switchGesture.x;
        switchGesture.dy = event.clientY - switchGesture.y;
        switchGesture.moved = switchGesture.moved || Math.abs(switchGesture.dx) > 3 || Math.abs(switchGesture.dy) > 3;
        if (switchGesture.moved && switchGesture.item) {
          const rect = image.getBoundingClientRect();
          const preview = Object.assign({}, switchGesture.item, {
            x: switchGesture.item.x + switchGesture.dx / Math.max(1, rect.width),
            y: switchGesture.item.y + switchGesture.dy / Math.max(1, rect.height),
          });
          positionStyle(switchGesture.label, clampImageTextPosition(preview, switchGesture.label));
          switchGesture.label.classList.add('is-dragging');
        }
      };
      const onSwitchUp = (event) => {
        if (!switchGesture || event.pointerId !== switchGesture.pointerId) return;
        onSwitchMove(event);
        switchGesture.released = true;
        clearSwitchGesture();
        finishCommittedText();
      };
      const onSwitchCancel = (event) => {
        if (!switchGesture || event.pointerId !== switchGesture.pointerId) return;
        switchGesture.released = true;
        switchAfterFinish = '';
        clearSwitchGesture();
        finishCommittedText();
      };
      const onPagePointerDown = (event) => {
        if (finished || editor.contains(event.target)) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target && frame.contains(target) && target.closest('.note-live-image-resize-handle')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        const keepsToolsOpen = target && target.closest(
          '[data-role="note-image-text-tools"], [data-role="note-image-text-toggle"]'
        );
        if (keepsToolsOpen) {
          if (textComposing) {
            pagePointerPreeditText = editor.value;
            pendingCommit = true;
          }
          return;
        }
        // Own the complete gesture: committing can replace the clicked DOM.
        // Resolve its id through the current adapter only after the old draft
        // settles, and distinguish a click from a drag before opening an editor.
        const nextBox = event.button === 0 && target
          ? target.closest('.note-image-text-box[data-image-text-id]') : null;
        if (nextBox && frame.contains(nextBox)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          restoreSwitchPreview();
          switchAfterFinish = nextBox.dataset.imageTextId || '';
          switchGesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY,
            dx: 0, dy: 0, moved: false, released: false, label: nextBox,
            item: currentItems().find((item) => item.id === switchAfterFinish) };
          document.addEventListener('pointermove', onSwitchMove, true);
          document.addEventListener('pointerup', onSwitchUp, true);
          document.addEventListener('pointercancel', onSwitchCancel, true);
          imageTextDraftCommit = true;
          if (textComposing) pagePointerPreeditText = editor.value;
          pendingCommit = true;
          // Bridge the settling frames with the visible draft, not the stale
          // persisted label. Keep the native IME host alive but hide its UI.
          // Reuse the label so pointer hit testing and measured geometry stay
          // unchanged while the source transaction is still pending.
          if (prior) {
            prior.textContent = editor.value;
            positionStyle(prior, draft);
            prior.hidden = false;
            prior.classList.remove('is-selected');
          }
          editor.style.visibility = 'hidden';
          editor.setAttribute('aria-hidden', 'true');
          editor.blur();
          return;
        }
        switchAfterFinish = '';
        restoreSwitchPreview();
        clearSwitchGesture();
        switchGesture = null;
        if (textComposing) {
          pagePointerPreeditText = editor.value;
          pendingCommit = true;
        }
        if (view.dom.contains(event.target)) {
          // Keep CodeMirror from replacing the selected image range while the
          // hidden native textarea completes its composition lifecycle.
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        // Close the visible UI synchronously, but keep the native textarea in
        // the DOM until compositionend. Removing an active IME host here can
        // discard the raw preedit value on WebView2.
        dismissAfterFinish = true;
        editor.style.visibility = 'hidden';
        editor.setAttribute('aria-hidden', 'true');
        imageTextController.suppressDraftUi();
        editor.blur();
        if (!textComposing) finishCommittedText();
      };
      editor.addEventListener('blur', onBlur);
      editor.addEventListener('keydown', onKeyDown);
      editor.addEventListener('contextmenu', onContextMenu);
      editor.addEventListener('input', fit);
      editor.addEventListener('compositionstart', onCompositionStart);
      editor.addEventListener('compositionend', onCompositionEnd);
      document.addEventListener('pointerdown', onPagePointerDown, true);
      ['pointerdown', 'mousedown', 'click', 'dblclick'].forEach((name) => {
        editor.addEventListener(name, (event) => event.stopPropagation());
      });
      imageTextDraftCleanup = finish;
      // Focus synchronously so the very first native input/IME event belongs
      // to the textarea, never the selected Markdown image source.
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
      requestAnimationFrame(() => {
        if (!finished && !pendingCommit && !imageTextDraftCommit && !dismissAfterFinish && !switchGesture && editor.isConnected
            && document.activeElement !== editor && !textComposing) editor.focus();
      });
      return editor;
    }

    function renderImageTextItem(item) {
      const label = document.createElement('span');
      label.className = 'note-image-text-box';
      label.dataset.imageTextId = item.id;
      label.textContent = item.text;
      positionStyle(label, item);
      label.addEventListener('pointerdown', (event) => {
        if (!imageTextController || !imageTextController.active || event.button !== 0) return;
        event.preventDefault(); event.stopPropagation();
        const continueEditing = !!imageTextController.switchFrame;
        if (continueEditing) {
          cancelAnimationFrame(imageTextController.switchFrame);
          imageTextController.switchFrame = 0;
        }
        view.focus();
        imageTextController.select(item.id);
        const imageRect = image.getBoundingClientRect();
        const labelRect = label.getBoundingClientRect();
        const halfX = Math.min(.5, labelRect.width / Math.max(1, imageRect.width) / 2);
        const halfY = Math.min(.5, labelRect.height / Math.max(1, imageRect.height) / 2);
        const startX = (labelRect.left + labelRect.width / 2 - imageRect.left) / Math.max(1, imageRect.width);
        const startY = (labelRect.top + labelRect.height / 2 - imageRect.top) / Math.max(1, imageRect.height);
        let nextX = startX; let nextY = startY; let moved = false; let finished = false;
        label.classList.add('is-dragging');
        try { label.setPointerCapture(event.pointerId); } catch (captureError) {}
        const remove = () => {
          label.classList.remove('is-dragging');
          label.removeEventListener('pointermove', onMove);
          label.removeEventListener('pointerup', onUp);
          label.removeEventListener('pointercancel', onCancel);
          try { if (label.hasPointerCapture(event.pointerId)) label.releasePointerCapture(event.pointerId); } catch (captureError) {}
        };
        const onMove = (moveEvent) => {
          if (moveEvent.pointerId !== event.pointerId) return;
          const dx = (moveEvent.clientX - event.clientX) / Math.max(1, imageRect.width);
          const dy = (moveEvent.clientY - event.clientY) / Math.max(1, imageRect.height);
          moved = moved || Math.abs(moveEvent.clientX - event.clientX) > 3 || Math.abs(moveEvent.clientY - event.clientY) > 3;
          nextX = clamp(startX + dx, halfX, 1 - halfX);
          nextY = clamp(startY + dy, halfY, 1 - halfY);
          label.style.left = (nextX * 100) + '%'; label.style.top = (nextY * 100) + '%';
        };
        const finish = (commit) => {
          if (finished) return;
          finished = true; remove();
          if (!commit || !moved) {
            positionStyle(label, item);
            if (commit && continueEditing) imageTextController.switchTo(item.id);
            else if (continueEditing) imageTextController.endDraft();
            return;
          }
          const items = currentItems();
          const index = items.findIndex((candidate) => candidate.id === item.id);
          if (index >= 0) {
            items[index] = Object.assign({}, items[index], { x: nextX, y: nextY });
            commitImageTextItems(items, item.id);
          }
          if (continueEditing) imageTextController.endDraft();
        };
        const onUp = (upEvent) => { if (upEvent.pointerId === event.pointerId) finish(true); };
        const onCancel = (cancelEvent) => { if (cancelEvent.pointerId === event.pointerId) finish(false); };
        label.addEventListener('pointermove', onMove);
        label.addEventListener('pointerup', onUp);
        label.addEventListener('pointercancel', onCancel);
      });
      label.addEventListener('dblclick', (event) => {
        if (!imageTextController || !imageTextController.active) return;
        event.preventDefault(); event.stopPropagation(); beginTextEdit(item);
      });
      imageTextLayer.appendChild(label);
    }

    if (imageTextItems.length || (imageTextController && frame.classList.contains('is-selected'))) {
      imageTextLayer = document.createElement('span');
      imageTextLayer.className = 'note-image-text-layer';
      frame.appendChild(imageTextLayer);
      imageTextItems.forEach(renderImageTextItem);
      if (options.imageTextSizer) options.imageTextSizer.observe(frame);
    }

    if (imageTextController && frame.classList.contains('is-selected')) {
      const adapter = {
        frame,
        image,
        setMode(active, armed, selectedId) {
          frame.classList.toggle('is-image-text-mode', !!active);
          frame.classList.toggle('is-image-text-armed', !!(active && armed));
          frame.querySelectorAll('.note-image-text-box').forEach((label) => {
            label.classList.toggle('is-selected', !!active && label.dataset.imageTextId === selectedId);
          });
        },
        command(name, value) {
          if (name === 'add') { imageTextController.toggleArm(); return; }
          const id = imageTextController.selectedId;
          if (!id) return;
          if (name === 'edit') {
            const item = currentItems().find((candidate) => candidate.id === id);
            return item ? beginTextEdit(item) : null;
          }
          const items = currentItems();
          const index = items.findIndex((candidate) => candidate.id === id);
          if (index < 0) return;
          if (name === 'delete') items.splice(index, 1);
          else if (name === 'size') {
            items[index].size = value;
            const label = Array.from(imageTextLayer.querySelectorAll('.note-image-text-box[data-image-text-id]'))
              .find((candidate) => candidate.dataset.imageTextId === id);
            if (label) {
              positionStyle(label, items[index]);
              items[index] = clampImageTextPosition(items[index], label);
            }
          }
          else if (name === 'color') items[index].color = value;
          else if (name === 'move' && value && Number.isFinite(value.dx) && Number.isFinite(value.dy)) {
            const rect = image.getBoundingClientRect();
            const label = Array.from(imageTextLayer.querySelectorAll('.note-image-text-box[data-image-text-id]'))
              .find((candidate) => candidate.dataset.imageTextId === id);
            if (label) {
              const labelRect = label.getBoundingClientRect();
              items[index].x = (labelRect.left + labelRect.width / 2 - rect.left) / Math.max(1, rect.width);
              items[index].y = (labelRect.top + labelRect.height / 2 - rect.top) / Math.max(1, rect.height);
            }
            items[index].x += value.dx / Math.max(1, rect.width);
            items[index].y += value.dy / Math.max(1, rect.height);
            if (label) items[index] = clampImageTextPosition(items[index], label);
          }
          else return;
          commitImageTextItems(items, name === 'delete' ? '' : id);
        },
        cancelDraft,
      };
      unregisterImageText = imageTextController.register(adapter);
      frame.addEventListener('click', (event) => {
        if (!imageTextController.active || !imageTextController.armed
            || event.target.closest('.note-image-text-box, .note-image-text-editor, .note-live-image-resize-handle')) return;
        event.preventDefault(); event.stopPropagation();
        const rect = image.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        imageTextController.disarm();
        beginTextEdit(null, {
          x: clamp((event.clientX - rect.left) / rect.width, .04, .96),
          y: clamp((event.clientY - rect.top) / rect.height, .04, .96),
        });
      });
    }

    const select = (event) => {
      if (options.mediaImageInputPending?.()) {
        if (event) { event.preventDefault(); event.stopPropagation(); }
        options.whenMediaInputSettled().then(() => { if (frame.isConnected) select(); }); return;
      }
      if (compositionActive(view)) return;
      if (event) { event.preventDefault(); event.stopPropagation(); }
      const current = resolveRange();
      if (!current) return;
      view.dispatch({ selection: EditorSelection.range(current.from, current.to), scrollIntoView: true });
      view.focus();
    };
    frame.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('.note-live-image-resize-handle')) return;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault(); event.stopPropagation();
        if (!absoluteImageTarget(parsed.target)) options.onOpenLocalFile(parsed.target, parsed.syntax);
        return;
      }
      select(event);
    });

    const cleanupResize = !absoluteImageTarget(parsed.target) && window.RelatumNoteMediaFrame ? window.RelatumNoteMediaFrame.resize(frame, {
      selected: frame.classList.contains('is-selected'), label: '等比例调整图片大小', resolve: resolveRange,
      blocked: () => !!options.mediaImageInputPending?.() || !!(imageTextController && (imageTextController.draftActive || imageTextController.switchFrame)),
      maxWidth: options.mediaImageMaxWidth || (() => (frame.closest('.cm-line') || view.contentDOM).getBoundingClientRect().right - frame.getBoundingClientRect().left),
      preview(width) {
        options.mediaImageWidthPreview?.(width);
        frame.classList.remove('has-explicit-box'); frame.classList.add('has-explicit-size');
        frame.style.aspectRatio = ''; frame.style.width = width + 'px'; frame.style.maxWidth = '100%'; view.requestMeasure();
      },
      restore(current) { options.mediaImageWidthPreview?.(current.parsed.width || 240); frame.style.width = ''; frame.style.maxWidth = ''; frame.style.aspectRatio = ''; applyImageDimensions(frame, current.parsed); view.requestMeasure(); },
      commit(width) {
        const current = resolveRange(), markdownMini = window.MarkdownMini; if (!current) return;
        const resized = markdownMini.serializeImage(current.parsed.image || current.parsed, { width });
        const replacement = markdownMini.wrapNoteContainer(current.parsed.imageTextItems ? markdownMini.serializeImageBlock(current.parsed, current.parsed.imageTextItems, resized) : resized, current.parsed.container);
        if (!replacement || replacement === view.state.doc.sliceString(current.from, current.to)) { applyImageDimensions(frame, current.parsed); view.requestMeasure(); return; }
        view.dispatch({ changes: { from: current.from, to: current.to, insert: replacement },
          selection: EditorSelection.range(current.from, current.from + replacement.length), scrollIntoView: true, userEvent: 'input.image-text' });
        view.focus();
      },
    }) : null;
    owner.imageCleanup = () => {
      cleanupImage();
      if (cleanupResize) cleanupResize();
      cancelDraft();
      if (unregisterImageText) unregisterImageText();
      if (options.imageTextSizer) options.imageTextSizer.unobserve(frame);
    };
    return frame;
  }

  class InlineImageWidget extends WidgetType {
    constructor(parsed, from, to, selected, notePath, options) {
      super(); this.parsed = parsed; this.from = from; this.to = to; this.selected = selected;
      this.notePath = notePath; this.options = options; this.imageCleanup = null;
    }
    eq(other) {
      return other.from === this.from && other.to === this.to && other.selected === this.selected
        && other.parsed.source === this.parsed.source && other.notePath === this.notePath;
    }
    toDOM(view) {
      return createInteractiveImage(this, view, this.parsed, this.notePath, this.options,
        () => currentImageRange(view, this.from, this.to), false);
    }
    destroy() { if (this.imageCleanup) this.imageCleanup(); this.imageCleanup = null; }
    ignoreEvent() { return false; }
  }

  function safeIsolatedResult(source, options) {
    const markdownMini = window.MarkdownMini;
    if (!markdownMini || typeof markdownMini.renderResult !== 'function') {
      return { html: '', features: { math: false, mermaid: false }, error: true };
    }
    return markdownMini.renderResult(source, Object.assign({ localImages: true, noteTags: true, noteBlocks: true, noteSyntax: true, mermaid: mermaidEnabled(), renderFence: noteFence }, options));
  }

  // Viewport memory is independent of the editing selection. Only transitions
  // capture an anchor; ordinary scrolling does not scan the document or its DOM.
  const viewportRestores = new WeakMap();
  function normalizeViewportAnchor(value) {
    if (!value || !Number.isInteger(value.from) || !Number.isInteger(value.to)
        || value.from < 0 || value.to < value.from || !Number.isFinite(value.ratio)
        || value.ratio < 0 || value.ratio > 1 || !Number.isFinite(value.offset) || Math.abs(value.offset) > 1000000) return null;
    return { from: value.from, to: value.to, ratio: value.ratio, offset: value.offset,
      ...(value.edge === 'start' || value.edge === 'end' ? { edge: value.edge } : {}) };
  }
  function viewportEdge(scroller) {
    const edge = scroller.scrollTop <= 1 ? 'start'
      : scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 1 ? 'end' : '';
    return edge ? { from: 0, to: 0, ratio: 0, offset: 0, edge } : null;
  }
  function blockViewportAnchor(scroller, from, to, top, height) {
    const origin = scroller.getBoundingClientRect().top, point = origin + 12;
    return { from, to, ratio: height > 0 ? Math.max(0, Math.min(1, (point - top) / height)) : 0,
      offset: Math.max(12, top - origin) };
  }
  function viewportProgress(anchor, from, to) {
    if (anchor.from === from && anchor.to === to) return anchor.ratio;
    const position = anchor.from + (anchor.to - anchor.from) * anchor.ratio;
    return to > from ? Math.max(0, Math.min(1, (position - from) / (to - from))) : 0;
  }
  function cancelViewportRestore(scroller) { viewportRestores.get(scroller)?.cancel(); }
  function scheduleViewportRestore(scroller) { viewportRestores.get(scroller)?.schedule(); }
  function alignViewportNow(scroller) { viewportRestores.get(scroller)?.measure(); }
  function viewportAligned(scroller) { return viewportRestores.get(scroller)?.aligned() ?? true; }
  function startViewportRestore(scroller, anchor, options) {
    cancelViewportRestore(scroller);
    if (!anchor) return null;
    // Reading scrollTop here would lay out the newly mounted reading document.
    let frame = 0, corrections = 0, expectedTop, measured = false;
    const current = () => viewportRestores.get(scroller) === control && scroller.isConnected
      && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1' && options.isCurrent();
    const preparing = () => scroller.closest('[data-note-surface="preparing"]');
    const read = () => {
      if (!current()) return null;
      if (anchor.edge === 'start') return -scroller.scrollTop;
      const bottom = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      if (anchor.edge === 'end') return bottom - scroller.scrollTop;
      const delta = options.read();
      return Number.isFinite(delta) ? Math.max(-scroller.scrollTop, Math.min(bottom - scroller.scrollTop, delta)) : null;
    };
    const control = { anchor,
      get pending() { return !measured; },
      current,
      aligned() {
        if (frame || !measured || !current()) return false;
        const delta = read();
        return Number.isFinite(delta) && Math.abs(delta) <= .5;
      },
      cancel() {
        if (viewportRestores.get(scroller) !== control) return;
        viewportRestores.delete(scroller); cancelAnimationFrame(frame); frame = 0;
        options.onCancel?.();
        for (const name of ['wheel', 'pointerdown', 'touchstart', 'keydown', 'beforeinput']) scroller.removeEventListener(name, cancel, true);
        scroller.removeEventListener('scroll', scroll);
        window.removeEventListener('pagehide', cancel); window.removeEventListener('canvasdesktop:visibility', visibility);
        window.removeEventListener('resize', schedule);
        document.removeEventListener('visibilitychange', visibility); document.fonts?.removeEventListener('loadingdone', schedule);
      },
      measure() {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        if (!current() || !scroller.clientHeight) { control.cancel(); return; }
        const write = delta => {
          if (!current() || delta == null || !Number.isFinite(delta)) return;
          measured = true;
          if (Math.abs(delta) > .5) {
            const before = scroller.scrollTop;
            scroller.scrollTop += delta;
            expectedTop = scroller.scrollTop;
            if (Math.abs(scroller.scrollTop - before) > .5 && ++corrections < 8) control.schedule();
          } else { corrections = 0; expectedTop = scroller.scrollTop; }
        };
        if (options.measure && anchor.edge !== 'start') options.measure({ key: control, read, write });
        else write(read());
      },
      schedule() {
        if (!current()) { control.cancel(); return; }
        if (!frame) frame = requestAnimationFrame(control.measure);
      },
    };
    const cancel = () => control.cancel(), schedule = () => { corrections = 0; control.schedule(); };
    // Also respect native scrollbar drags and programmatic navigation. A viewport
    // update can already have queued a measure before its scroll event arrives.
    const scroll = () => {
      if (measured && !frame && Math.abs(scroller.scrollTop - expectedTop) > 1) {
        if (preparing()) control.schedule(); else control.cancel();
      }
    };
    const visibility = () => { if (!current()) control.cancel(); };
    viewportRestores.set(scroller, control);
    for (const name of ['wheel', 'pointerdown', 'touchstart', 'keydown', 'beforeinput']) scroller.addEventListener(name, cancel, { capture: true, passive: true });
    scroller.addEventListener('scroll', scroll, { passive: true });
    window.addEventListener('pagehide', cancel); window.addEventListener('canvasdesktop:visibility', visibility);
    window.addEventListener('resize', schedule);
    document.addEventListener('visibilitychange', visibility); document.fonts?.addEventListener('loadingdone', schedule);
    if (options.immediate) control.measure(); else control.schedule();
    return control;
  }
  function readingPositionIndex(host, content) {
    const byElement = new WeakMap(), entries = [];
    for (const element of content.querySelectorAll('[data-note-block-from]')) {
      if (element.closest('[data-note-heading-hidden]')) continue;
      const from = Number(element.dataset.noteBlockFrom), to = Number(element.dataset.noteBlockTo);
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) continue;
      const parent = byElement.get(element.parentElement?.closest('[data-note-block-from]')) || null;
      const record = { element, from, to, parent }; entries.push(record); byElement.set(element, record);
      if (parent) (parent.children ||= []).push(record);
    }
    host.__relatumReadingPosition = { content, top: entries.filter(entry => !entry.parent),
      source: entries.slice().sort((a, b) => a.from - b.from || b.to - a.to) };
  }
  function captureReadingViewport(host) {
    const pending = viewportRestores.get(host);
    if (pending?.current() && pending.pending) return { ...pending.anchor };
    const index = host?.__relatumReadingPosition;
    if (!index || !host.clientHeight) return null;
    const edge = viewportEdge(host); if (edge) return edge;
    const point = host.getBoundingClientRect().top + 12;
    // Native elementFromPoint can rebuild hit testing for the entire long page.
    // The existing block hierarchy needs only logarithmic geometry lookups.
    const at = entries => {
      let lo = 0, hi = entries.length;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (entries[mid].element.getBoundingClientRect().bottom <= point) lo = mid + 1; else hi = mid; }
      return entries[Math.min(lo, entries.length - 1)];
    };
    let record = at(index.top);
    while (record?.children) {
      const child = at(record.children), rect = child?.element.getBoundingClientRect();
      if (!rect?.height || rect.top > point || rect.bottom <= point) break;
      record = child;
    }
    if (!record) return null;
    const rect = record.element.getBoundingClientRect();
    return blockViewportAnchor(host, record.from, record.to, rect.top, rect.height);
  }
  function restoreReadingViewport(host, value, options = {}) {
    const anchor = normalizeViewportAnchor(value), index = host?.__relatumReadingPosition;
    if (!index || !anchor || !index.source.length && !anchor.edge) return null;
    const position = anchor.from + (anchor.to - anchor.from) * anchor.ratio;
    let lo = 0, hi = index.source.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (index.source[mid].from <= position) lo = mid + 1; else hi = mid; }
    let record = index.source[Math.max(0, lo - 1)];
    while (record?.parent && (record.to < position || record.element.closest('[hidden]'))) record = record.parent;
    return startViewportRestore(host, anchor, {
      immediate: options.immediate,
      isCurrent: () => host.__relatumReadingPosition === index && (!options.isCurrent || options.isCurrent()),
      read() {
        if (!record) return null;
        const rect = record.element.getBoundingClientRect();
        return rect.height ? rect.top + rect.height * viewportProgress(anchor, record.from, record.to)
          - host.getBoundingClientRect().top - anchor.offset : null;
      },
    });
  }

  function releaseReadingDocument(host, preserveElement) {
    if (!host) return;
    cancelViewportRestore(host); delete host.__relatumReadingPosition;
    releaseImageFailures(host);
    host.__relatumReadingMermaid?.destroy();
    delete host.__relatumReadingMermaid;
    host.__relatumReadingQuiz?.destroy(); delete host.__relatumReadingQuiz;
    host.__relatumReadingCards?.destroy(); delete host.__relatumReadingCards;
    host.__relatumReadingDatabases?.forEach(dispose => dispose?.());
    delete host.__relatumReadingDatabases;
    host.__relatumReadingHtmlEmbeds?.forEach(dispose => dispose());
    delete host.__relatumReadingHtmlEmbeds;
    host.__relatumReadingPdfEmbeds?.forEach(dispose => dispose());
    delete host.__relatumReadingPdfEmbeds;
    host.__relatumReadingSectionEmbeds?.forEach(dispose => dispose());
    delete host.__relatumReadingSectionEmbeds;
    delete host.__relatumReadingHeadingFolds;
    if (host.__relatumReadingCode) host.__relatumReadingCode.destroy();
    delete host.__relatumReadingCode;
    host.querySelectorAll('[data-canvas-source]').forEach(frame => frame.__noteCanvas?.destroy());
    host.querySelectorAll('.note-live-image-frame').forEach(frame => frame.__noteCanvasMount?.());
    host.dataset.noteReadingEpoch = String((Number(host.dataset.noteReadingEpoch) || 0) + 1);
    if (window.MathJax && typeof window.MathJax.typesetClear === 'function') {
      try { window.MathJax.typesetClear([host]); } catch (error) {}
    }
    if (host.__relatumImageTextSizer) host.__relatumImageTextSizer.destroy();
    delete host.__relatumImageTextSizer;
    if (preserveElement?.parentNode === host) {
      for (const node of Array.from(host.childNodes)) if (node !== preserveElement) node.remove();
    } else host.replaceChildren();
  }

  function readingMarkdownKey(options) {
    return [document.documentElement.lang, canvasEnabled(), mermaidEnabled(), quizEnabled(), !!window.RelatumNoteCards,
      !!options.print, !!options.database, !!options.htmlEmbed, !!options.pdfEmbed, !!options.sectionEmbed].join('|');
  }

  function prepareReadingMarkdown(source, safeOptions = {}) {
    const printing = safeOptions.print === true;
    const original = window.MarkdownMini.structure.normalizeSource(source);
    const canvasRefs = printing || canvasEnabled() ? window.MarkdownMini.canvasReferences(original) : [];
    let renderedSource = original;
    canvasRefs.slice().reverse().forEach((ref, index) => {
      const ordinal = canvasRefs.length - index - 1;
      renderedSource = renderedSource.slice(0, ref.from) + '![](relatum-canvas-placeholder-' + ordinal + ')' + renderedSource.slice(ref.to);
    });
    const hasCallouts = />\s*\[!/.test(renderedSource);
    const hasDatabaseCandidate = (printing || safeOptions.database) && databaseOpener.test(original);
    const hasHtmlCandidate = (printing || safeOptions.htmlEmbed) && htmlEmbedOpener.test(original);
    const hasPdfCandidate = (printing || safeOptions.pdfEmbed) && pdfEmbedOpener.test(original);
    // Headings need original offsets; Callout ranges follow the rendered source.
    const initialTree = headingParser().parse(original);
    const databasePositions = hasDatabaseCandidate ? databaseBlockPositions(original, initialTree) : null;
    const htmlPositions = hasHtmlCandidate ? referenceBlockPositions(original, initialTree, htmlEmbedOpener) : null;
    const pdfPositions = hasPdfCandidate ? referenceBlockPositions(renderedSource, canvasRefs.length ? null : initialTree, pdfEmbedOpener) : null;
    let canvasShift = 0, canvasIndex = 0;
    const references = (printing || safeOptions.sectionEmbed) && original.includes('![[') ? [] : null;
    const sourceHeadings = noteHeadingsFromString(original, { initialTree, sections: references });
    const noteHeadings = sourceHeadings.map(heading => {
      while (canvasIndex < canvasRefs.length && canvasRefs[canvasIndex].to <= heading.from) {
        const ref = canvasRefs[canvasIndex];
        canvasShift += ('![](relatum-canvas-placeholder-' + canvasIndex + ')').length - (ref.to - ref.from);
        canvasIndex++;
      }
      return Object.assign({}, heading, { from: heading.from + canvasShift, to: heading.to + canvasShift, sourceFrom: heading.from });
    });
    let sourceShift = 0;
    const canvasPositions = canvasRefs.map((ref, index) => {
      const start = ref.from + sourceShift, length = ('![](relatum-canvas-placeholder-' + index + ')').length;
      sourceShift += length - (ref.to - ref.from);
      return { start, end: start + length, from: ref.from, shift: sourceShift };
    });
    const noteSourcePosition = position => {
      let lo = 0, hi = canvasPositions.length;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (canvasPositions[mid].start <= position) lo = mid + 1; else hi = mid; }
      const entry = canvasPositions[lo - 1];
      return entry ? position < entry.end ? entry.from : position - entry.shift : position;
    };
    const readingSyntax = window.MarkdownMini.noteSyntax.scan(renderedSource);
    const noteCallouts = hasCallouts ? readingCallouts(renderedSource, canvasRefs.length ? null : initialTree) : [];
    const result = safeIsolatedResult(renderedSource, { noteHeadings, noteCallouts, noteSourcePosition, noteSourceMap: true, noteContext: readingSyntax, noteSections: references,
      noteParagraphEnd(position) {
        let node = initialTree.resolve(position, 1);
        while (node && node.name !== 'Paragraph') node = node.parent;
        return node?.to;
      },
      noteTableDataCells: !printing,
      deferCodeHighlight: printing ? null : readingCodeParser,
      renderFence(block) {
        if (block.language === 'database' && databasePositions?.has(block.from)) {
          return '<div class="note-database-carrier" data-database-id="' + databasePositions.get(block.from).id + '"></div>';
        }
        if (block.language === 'html-embed' && htmlPositions?.has(block.from)) {
          const label = document.documentElement.lang === 'en' ? 'Embedded HTML file' : '嵌入的 HTML 文件';
          if (printing) return '<p class="note-html-embed-print">' + label + '</p>';
          const marker = htmlPositions.get(block.from);
          return '<div class="note-html-embed" data-html-embed-id="' + marker.id + '" style="' + htmlEmbedStyle(marker.size) + '">' + label + '</div>';
        }
        if (block.language === 'pdf-embed' && pdfPositions?.has(block.from)) {
          const label = document.documentElement.lang === 'en' ? 'PDF attachment' : 'PDF 附件';
          if (printing) return '<p class="note-pdf-embed-print">' + label + '</p>';
          const marker = pdfPositions.get(block.from);
          return '<div class="note-html-embed note-pdf-embed" data-pdf-embed-id="' + marker.id + '" style="' + htmlEmbedStyle(marker.size) + '">' + label + '</div>';
        }
        return printing && block.language === 'quiz' ? null : noteFence(block);
      },
    });
    const footnoteUses = readingSyntax.uses.map(({ from, number }) => ({ from: noteSourcePosition(from), number }));
    const sections = headingSections(sourceHeadings, original.length);
    return { original, result, canvasRefs, databasePositions, htmlPositions, pdfPositions, references, sections, footnoteUses };
  }

  function renderMarkdown(host, source, notePath, options) {
    if (!host) throw new Error('Markdown reading host is required');
    return mountReadingMarkdown(host, prepareReadingMarkdown(source, options || {}), notePath, options);
  }

  function mountReadingMarkdown(host, projection, notePath, options) {
    const safeOptions = Object.assign({
      imageUrl(path, target, syntax) {
        return '/api/note-asset?note=' + encodeURIComponent(path || '') + '&src=' + encodeURIComponent(target || '') + '&syntax=' + encodeURIComponent(syntax || 'markdown');
      },
    }, options || {});
    const printing = safeOptions.print === true;
    const { original, result, canvasRefs, databasePositions, htmlPositions, pdfPositions, references, sections, footnoteUses } = projection;
    releaseReadingDocument(host, safeOptions.preserveElement);
    const epoch = host.dataset.noteReadingEpoch;
    const imageTextSizer = createImageTextSizer();
    host.__relatumImageTextSizer = imageTextSizer;
    if (!printing) quizSession?.enterDocument(notePath, original);
    const content = document.createElement('article');
    content.className = 'note-reading-content node-text';
    content.innerHTML = result.html;
    const jumpTarget = position => {
      let target = content.querySelector('[data-note-heading-from="' + position + '"], [data-note-definition-from="' + position + '"], [data-note-source-from="' + position + '"]');
      if (!target) {
        const use = footnoteUses.find(item => item.from === position);
        if (use) target = content.querySelector('[data-note-footnote-ref^="' + use.number + '-"]');
      }
      return target;
    };
    if (printing) {
      const targets = new Map();
      content.querySelectorAll('[data-note-heading-from], [data-note-definition-from], [data-note-source-from]').forEach(node => {
        for (const position of [node.dataset.noteHeadingFrom, node.dataset.noteDefinitionFrom, node.dataset.noteSourceFrom]) {
          if (position !== undefined && !targets.has(position)) targets.set(position, node);
        }
      });
      content.querySelectorAll('a[data-note-jump]').forEach(link => {
        const position = link.dataset.noteJump, target = targets.get(position);
        if (target) { target.id ||= 'note-print-' + position; link.setAttribute('href', '#' + target.id); }
      });
      content.querySelectorAll('a[data-href]').forEach(link => {
        const target = link.dataset.href;
        if (/^(?:https?:\/\/|mailto:)/i.test(target)) link.setAttribute('href', target);
      });
    } else {
      const jumpReading = event => {
        const link = event.target.closest('[data-note-jump]'); if (!link) return;
        if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault(); event.stopPropagation();
        const position = Number(link.dataset.noteJump);
        host.__relatumReadingHeadingFolds?.reveal(position);
        const target = jumpTarget(position);
        if (target) { target.scrollIntoView({ block: 'center' }); target.tabIndex = -1; target.focus({ preventScroll: true }); }
      };
      content.addEventListener('click', jumpReading); content.addEventListener('keydown', jumpReading);
    }
    const folds = content.querySelectorAll('.note-block[data-fold]');
    const sourceLines = folds.length && !printing ? original.split('\n') : [];
    let sourceOffset = 0;
    const sourceLineOffsets = sourceLines.map(line => { const from = sourceOffset; sourceOffset += line.length + 1; return from; });
    const metadata = sourceLines.length ? window.MarkdownMini.frontmatter(original) : null;
    const lineOffset = metadata ? original.slice(0, metadata.to).split('\n').length - 1 : 0;
    folds.forEach((block) => {
      if (!block.dataset.fold) return;
      const button = block.querySelector('.note-callout-fold');
      const body = block.querySelector('.md-callout-body');
      if (!button) return;
      if (printing) { button.remove(); if (body) body.hidden = false; return; }
      const line = Number(block.dataset.ln) + lineOffset;
      const position = sourceLineOffsets[line] || 0;
      const session = safeOptions.calloutSession;
      let collapsed = session ? session.get(position, block.dataset.fold === '-') : block.dataset.fold === '-';
      const refresh = () => { if (body) body.hidden = collapsed; button.setAttribute('aria-expanded', String(!collapsed)); button.setAttribute('aria-label', collapsed ? 'Expand callout' : 'Collapse callout'); };
      refresh();
      button.addEventListener('click', () => { collapsed = !collapsed; if (session) session.set(position, collapsed); refresh(); host.__relatumReadingQuiz?.sync(); host.__relatumReadingCards?.resume(); typesetVisibleMath(); });
    });
    content.querySelectorAll('[data-note-image]').forEach((image) => {
      const placeholder = /^relatum-canvas-placeholder-(\d+)$/.exec(image.dataset.noteImage || '');
      if (placeholder) {
        const ref = canvasRefs[Number(placeholder[1])]; if (!ref) return;
        const prior = image.closest('.md-local-image');
        if (printing) {
          const label = document.createElement('span');
          label.className = 'note-print-reference';
          const name = ref.parsed.alt || ref.parsed.target.split('/').pop();
          const prefix = document.documentElement.lang === 'en' ? 'Canvas' : '画布';
          label.textContent = prefix + ' · ' + (name === ref.parsed.target ? name : name + ' (' + ref.parsed.target + ')');
          prior.replaceWith(label);
          return;
        }
        const frame = document.createElement('div'); frame.className = 'note-live-image-frame is-block has-explicit-size';
        const width = ref.parsed.width || 640, height = ref.parsed.height || width * 9 / 16;
        frame.style.cssText = `display:block;width:${width}px;max-width:100%;aspect-ratio:${width}/${height};border-radius:7px`;
        prior.replaceWith(frame);
        const target = window.MarkdownMini.canvasTarget(notePath, ref.parsed.target);
        const ordinal = canvasRefs.slice(0, Number(placeholder[1])).filter(item => window.MarkdownMini.canvasTarget(notePath, item.parsed.target).toLowerCase() === target.toLowerCase()).length;
        const mount = () => {
          const observer = new IntersectionObserver(entries => {
            if (!entries.some(entry => entry.isIntersecting)) return;
            observer.disconnect();
            loadCanvasRuntime().then(runtime => {
              if (host.dataset.noteReadingEpoch === epoch && frame.isConnected) runtime.mount(frame, { note: notePath, parsed: ref.parsed, ordinal, readOnly: true, source: original.slice(ref.from, ref.to) });
            }).catch(() => {});
          });
          observer.observe(frame);
          return () => observer.disconnect();
        };
        frame.__noteCanvasMount = safeOptions.mountWhenPresented ? safeOptions.mountWhenPresented(frame, mount) : mount();
        return;
      }
      const frame = image.closest('.md-local-image');
      if (printing) {
        image.loading = 'eager';
        if (isRemoteTarget(image.dataset.noteImage) || absoluteImageTarget(image.dataset.noteImage)) {
          frame.classList.add('is-failed');
          frame.querySelector('.md-local-image-fallback').textContent = image.alt + ' (' + image.dataset.noteImage + ')';
          return;
        }
        image.dataset.notePrintSrc = safeOptions.imageUrl(notePath, image.dataset.noteImage, image.dataset.noteImageSyntax);
        return;
      }
      prepareLocalImage(image, frame, safeOptions.imageUrl(String(notePath || ''), image.dataset.noteImage || '', image.dataset.noteImageSyntax),
        image.dataset.noteImage, () => host.dataset.noteReadingEpoch === epoch && content.isConnected);
      if (frame && frame.classList.contains('has-image-text')) {
        imageTextSizer.observe(frame);
        image.addEventListener('load', () => imageTextSizer.update(frame), { once: true });
      }
    });
    content.querySelectorAll('input.md-task-box').forEach((box) => { box.disabled = true; });
    if (printing) {
      host.append(content);
      return { ...result, content, measureImages() {
        content.querySelectorAll('.md-local-image.has-image-text').forEach(imageTextSizer.update);
      } };
    }
    if (safeOptions.headingSession && safeOptions.headingFolding) {
      safeOptions.headingSession.index(sections);
      host.__relatumReadingHeadingFolds = bindReadingHeadingFolds(content, sections, safeOptions.headingSession, () => {
        readingPositionIndex(host, content);
        host.__relatumReadingQuiz?.sync(); host.__relatumReadingCards?.resume();
        safeOptions.sectionEmbed?.sync(); typesetVisibleMath(); readingLayout();
      });
    }
    host.append(content);
    readingPositionIndex(host, content);
    content.addEventListener('load', readingLayout, true);
    host.classList.toggle('is-failed', !!result.error);
    const current = () => host.dataset.noteReadingEpoch === epoch && content.isConnected && !host.closest('[data-note-surface="parked"]');
    function readingLayout() { if (current()) alignViewportNow(host); }
    let mathQueue = Promise.resolve();
    function typesetVisibleMath() {
      if (!result.features?.math || !current() || host.closest('[hidden]')) return;
      mathQueue = mathQueue.then(async () => {
        if (!current() || host.closest('[hidden]')) return;
        // Collect against the current fold state, after earlier MathJax work.
        // Split at hidden descendants so MathJax never walks folded bodies.
        const roots = [];
        const visit = element => {
          if (element.hidden || element.matches('pre,code,template,script,style,mjx-container,[data-note-section]')) return;
          if (element.querySelector('[hidden], [data-note-section]')) { for (const child of element.children) visit(child); return; }
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, { acceptNode(node) {
            return node.parentElement.closest('pre,code,template,script,style,mjx-container') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
          } });
          let text = '', node; while ((node = walker.nextNode())) text += node.textContent;
          if (window.MarkdownMini.mathRanges(text).length || /\\(?:begin|ref|eqref)\{/.test(text)) roots.push(element);
        };
        visit(content);
        if (roots.length && await typesetMathNodes(roots, () => current() && !host.closest('[hidden]'))) scheduleViewportRestore(host);
      }).catch(() => { if (current()) host.classList.add('is-failed'); });
    }
    if (content.querySelector('.note-quiz-carrier')) host.__relatumReadingQuiz = attachNoteQuiz(content, {
      notePath, isCurrent: current, onLink: safeOptions.onOpenExternal, onLayout: readingLayout,
    });
    if (content.querySelector('.note-cards')) host.__relatumReadingCards = attachNoteCards(content, { isCurrent: current, onLink: safeOptions.onOpenExternal, onLayout: readingLayout });
    if (databasePositions?.size) {
      host.__relatumReadingDatabases = Array.from(content.querySelectorAll('.note-database-carrier'), element =>
        safeOptions.database.mount(element, { path: notePath, databaseId: element.dataset.databaseId, readOnly: true, observe: true, onLayout: readingLayout }));
    }
    if (htmlPositions?.size) {
      host.__relatumReadingHtmlEmbeds = Array.from(content.querySelectorAll('[data-html-embed-id]'), element =>
        safeOptions.htmlEmbed.mount(element, { path: notePath, id: element.dataset.htmlEmbedId, mode: 'reading', onLayout: readingLayout }));
    }
    if (pdfPositions?.size && safeOptions.pdfEmbed && !printing) {
      host.__relatumReadingPdfEmbeds = Array.from(content.querySelectorAll('[data-pdf-embed-id]'), element =>
        safeOptions.pdfEmbed.mount(element, { path: notePath, id: element.dataset.pdfEmbedId, mode: 'reading', onLayout: readingLayout }));
    }
    if (references?.length && safeOptions.sectionEmbed) {
      host.__relatumReadingSectionEmbeds = Array.from(content.querySelectorAll('[data-note-section]'), element =>
        safeOptions.sectionEmbed.mount(element, { ...references[Number(element.dataset.noteSection)], owner: notePath, reading: true, onLayout: readingLayout }));
    }
    host.__relatumReadingCode = prepareReadingCode(content, current);
    if (result.features && result.features.mermaid && mermaidEnabled()) {
      window.RelatumNoteMermaid?.reserve?.(content, { mode: 'reading' });
      host.__relatumReadingMermaid = attachNoteMermaid(content, { mode: 'reading', isCurrent: current, onLayout: readingLayout });
    }
    Promise.resolve().then(typesetVisibleMath);
    return result;
  }

  function bindReadingHeadingFolds(content, sections, session, onLayout) {
    const byPosition = new Map(sections.map(heading => [heading.from, heading]));
    const records = [], parents = [], byButton = new WeakMap();
    for (const node of content.children) {
      const heading = node.hasAttribute('data-note-heading-from') && byPosition.get(Number(node.dataset.noteHeadingFrom));
      if (heading) while (parents.length && parents[parents.length - 1].heading.level >= heading.level) parents.pop();
      const record = { node, owner: parents[parents.length - 1], heading, originallyHidden: node.hidden };
      records.push(record);
      if (heading) {
        if (record.owner) record.owner.hasBody = true;
        parents.push(record);
      } else if (record.owner) record.owner.hasBody = true;
    }
    const sync = () => {
      const folded = new Set(session.positions());
      for (const record of records) {
        const hidden = !!record.owner && (record.owner.hidden || folded.has(record.owner.heading.from));
        if (record.hidden !== hidden) {
          record.hidden = hidden;
          record.node.hidden = record.originallyHidden || hidden;
          record.node.toggleAttribute('data-note-heading-hidden', hidden);
        }
        if (record.button) {
          const collapsed = folded.has(record.heading.from);
          if (record.collapsed === collapsed) continue;
          record.collapsed = collapsed;
          updateHeadingFoldButton(record.button, collapsed);
          if (collapsed) {
            record.ellipsis ||= headingEllipsis();
            record.node.append(record.ellipsis);
          } else record.ellipsis?.remove();
        }
      }
    };
    let buttonTemplate;
    for (const record of records) {
      if (!record.heading || !record.hasBody) continue;
      buttonTemplate ||= headingFoldButton(false);
      record.button = buttonTemplate.cloneNode(true);
      record.collapsed = record.hidden = false;
      byButton.set(record.button, record);
      record.node.setAttribute('aria-label', record.heading.label);
      record.node.prepend(record.button);
    }
    if (buttonTemplate) {
      const foldAt = event => byButton.get(event.target.closest('.note-heading-fold'));
      content.addEventListener('mousedown', event => { if (foldAt(event)) event.preventDefault(); });
      content.addEventListener('click', event => {
        const record = foldAt(event);
        if (!record) return;
        event.stopPropagation();
        session.toggle(record.heading.from); sync(); onLayout();
      });
      if (session.positions().length) sync();
    }
    return { reveal(position) { if (session.reveal(position)) { sync(); onLayout(); } } };
  }

  function renderSectionFragment(element, data, current, onLayout) {
    const english = document.documentElement.lang === 'en';
    const labels = {
      database: ['数据库', 'Database'], 'html-embed': ['HTML 网页', 'HTML page'], 'pdf-embed': ['PDF 附件', 'PDF attachment'],
      mermaid: ['Mermaid 图表', 'Mermaid diagram'], mmd: ['Mermaid 图表', 'Mermaid diagram'], cards: ['卡片', 'Cards'],
      quiz: ['选择题', 'Quiz'], derive: ['推导链', 'Derivation'], canvas: ['画布', 'Canvas'], section: ['章节引用', 'Section reference'],
    };
    const language = english ? 1 : 0, openLabel = english ? 'Open source section' : '打开源章节';
    const placeholder = kind => '<button type="button" class="note-section-placeholder" data-note-section-open>'
      + labels[kind][language] + ' · ' + openLabel + '</button>';
    const canvas = data.body.includes('![') ? window.MarkdownMini.canvasReferences(data.body) : [];
    let source = data.body;
    for (let index = canvas.length - 1; index >= 0; index--) {
      const { from, to } = canvas[index];
      source = source.slice(0, from) + '![](relatum-section-canvas-' + index + ')' + source.slice(to);
    }
    const result = safeIsolatedResult(source, { mermaid: false, noteTags: false, noteSections: data.references || [],
      renderFence(block) {
        return Object.hasOwn(labels, block.language) && block.language !== 'canvas' && block.language !== 'section'
          ? '<p>' + placeholder(block.language) + '</p>' : null;
      },
    });
    const root = document.createElement('div');
    root.className = 'note-section-rendered'; root.innerHTML = result.html;
    element.replaceChildren(root);
    root.querySelectorAll('input').forEach(input => { input.disabled = true; });
    root.querySelectorAll('[data-note-section]').forEach(node => {
      node.outerHTML = '<p>' + placeholder('section') + '</p>';
    });
    const cleanup = [];
    let imageTextSizer;
    const layout = () => { if (current()) onLayout(); };
    element.addEventListener('load', layout, true);
    element.addEventListener('error', layout, true);
    for (const image of root.querySelectorAll('[data-note-image]')) {
      const target = image.dataset.noteImage, syntax = image.dataset.noteImageSyntax || 'markdown';
      const frame = image.closest('.md-local-image');
      const canvasId = /^relatum-section-canvas-(\d+)$/.exec(target);
      if (canvasId && canvas[Number(canvasId[1])]) { frame.outerHTML = placeholder('canvas'); continue; }
      if (isRemoteTarget(target) && !absoluteImageTarget(target)) {
        frame.classList.add('is-failed');
        frame.querySelector('.md-local-image-fallback').textContent = (english ? 'Remote image' : '远程图片') + ' · ' + image.alt;
        continue;
      }
      const url = '/api/note-asset?note=' + encodeURIComponent(data.path) + '&src=' + encodeURIComponent(target) + '&syntax=' + encodeURIComponent(syntax);
      cleanup.push(prepareLocalImage(image, frame, url, target, current));
      if (frame.classList.contains('has-image-text')) {
        imageTextSizer ||= createImageTextSizer();
        imageTextSizer.observe(frame);
      }
    }
    if (result.features.math) {
      // Each mount owns its MathJax root. A previous mount may still be
      // typesetting when the reference returns to the viewport.
      typesetMath(root, current).then(layout).catch(() => {});
      cleanup.push(() => { try { window.MathJax?.typesetClear?.([root]); } catch (_) {} });
    }
    return () => {
      element.removeEventListener('load', layout, true);
      element.removeEventListener('error', layout, true);
      cleanup.forEach(dispose => dispose?.());
      imageTextSizer?.destroy();
      element.replaceChildren();
    };
  }

  function richBlockEditPosition(spec) {
    const source = String(spec && spec.source || '');
    const from = Number(spec && spec.from) || 0;
    if (spec && spec.kind === 'math') {
      const bracket = (spec.renderSource || source).trim().startsWith('\\[');
      const opener = source.indexOf(bracket ? '\\[' : '$$');
      const closer = source.lastIndexOf(bracket ? '\\]' : '$$');
      if (opener >= 0 && closer > opener) {
        let offset = opener + 2;
        if (source[offset] === '\r' && source[offset + 1] === '\n') offset += 2;
        else if (source[offset] === '\n') offset += 1;
        if (spec.renderSource && spec.renderSource !== source) offset += window.MarkdownMini.quoteLine(source.slice(offset).split('\n', 1)[0]).prefix.length;
        while (offset < closer && /[\t ]/.test(source[offset])) offset += 1;
        return from + Math.min(offset, closer);
      }
    }
    if (spec && (editableFence(spec) || spec.kind === 'derive' || spec.kind === 'quiz')) {
      const newline = source.indexOf('\n');
      if (newline >= 0) return from + newline + 1 + window.MarkdownMini.quoteLine(source.slice(newline + 1).split('\n', 1)[0]).prefix.length;
    }
    if (spec && spec.kind === 'table') {
      const content = /^(\s*\|?\s*)/.exec(source);
      return from + (content ? content[0].length : 0);
    }
    return from;
  }

  // Diagram interaction belongs to the editor, independently of asynchronous
  // drawing. Selection updates reuse the mounted adapter and its SVG.
  class MermaidBlockWidget extends WidgetType {
    constructor(spec, notePath, options, coordinator, selected) {
      super(); Object.assign(this, { spec, notePath, options, coordinator, selected: !!selected, epoch: coordinator.epoch });
      this.layoutHeight = coordinator[spec.kind === 'cards' ? 'cardsHeights' : 'mermaidHeights']?.get(spec.id) || 70;
    }
    eq(other) {
      return other.spec.id === this.spec.id && other.spec.fingerprint === this.spec.fingerprint && other.spec.source === this.spec.source
        && other.notePath === this.notePath && other.epoch === this.epoch && other.selected === this.selected && other.layoutHeight === this.layoutHeight
        && other.spec.calloutType === this.spec.calloutType && other.spec.calloutLast === this.spec.calloutLast && other.spec.calloutContext === this.spec.calloutContext;
    }
    get estimatedHeight() { return this.layoutHeight; }
    toDOM(view) {
      const dom = document.createElement('div'); dom.contentEditable = 'false'; dom.tabIndex = 0;
      const entry = dom.__relatumMermaidBlock = { widget: this, control: null };
      dom.innerHTML = safeIsolatedResult(this.spec.renderSource || this.spec.source).html;
      dom.addEventListener('mousedown', event => {
        if (event.target.closest('[data-note-mermaid-control], [data-note-cards-control], [data-note-card-task], a')) return;
        if (event.button !== 0 && event.button !== 2) return;
        event.preventDefault(); event.stopPropagation();
        const widget = entry.widget, diagram = dom.querySelector('.mermaid-diagram, .note-cards'), rect = diagram?.getBoundingClientRect();
        if (event.button === 0 && rect && (event.clientY < rect.top || event.clientY > rect.bottom)) {
          widget.options.onMermaidBodyRequest(widget.spec.id, event.clientY < rect.top ? 'before' : 'after'); return;
        }
        if (event.button === 0 && event.detail > 1) widget.options.onMermaidEdit(widget.spec.id);
        else widget.options.onMermaidSelect(widget.spec.id);
      });
      dom.addEventListener('dblclick', event => { event.preventDefault(); event.stopPropagation(); });
      dom.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.target.closest('[data-note-mermaid-control], [data-note-cards-control], [data-note-card-task], a')) return;
        event.preventDefault(); event.stopPropagation(); entry.widget.options.onMermaidEdit(entry.widget.spec.id);
      });
      const current = () => {
        const widget = entry.widget, spec = widget.coordinator.spec(view, widget.spec.id);
        return dom.isConnected && widget.coordinator.epoch === widget.epoch && spec?.source === widget.spec.source && !compositionActive(view);
      };
      entry.control = (this.spec.kind === 'cards' ? attachNoteCards : attachNoteMermaid)(dom, { mode: 'live', onLink: target => this.options.onOpenExternal(normalizedImageTarget(target)), source: fencedCodeBody(this.spec.renderSource || this.spec.source), historyKey: this.epoch + ':' + this.spec.id,
        isCurrent: current, whenSettled: () => runWhenInputSettled(view, () => true),
        onTask: this.spec.kind === 'cards' && !this.options.readOnlyCardsTasks
          ? (source, index, line) => entry.widget.options.onCardsTask(entry.widget.spec.id, source, index, line) : undefined,
        onLayout: () => runWhenInputSettled(view, () => {
          if (!current()) return;
          dom.style.removeProperty('min-height'); measureMermaid(view, dom, entry.widget.coordinator, entry.widget.spec.id);
        }),
      });
      this.updateDOM(dom, view); return dom;
    }
    updateDOM(dom, view) {
      const entry = dom.__relatumMermaidBlock, old = entry?.widget;
      if (!old || old.spec.id !== this.spec.id || old.epoch !== this.epoch || old.notePath !== this.notePath) return false;
      entry.widget = this;
      dom.className = this.spec.kind === 'cards' ? 'note-live-rich-block is-cards note-cards-block' : 'note-live-rich-block is-mermaid note-mermaid-block';
      dom.classList.toggle('is-selected', this.selected);
      dom.setAttribute('aria-label', this.spec.kind === 'cards'
        ? (document.documentElement.lang === 'en' ? 'Cards: click to select, double-click or Enter to edit' : 'Cards：单击选择，双击或 Enter 编辑源码')
        : (document.documentElement.lang === 'en' ? 'Diagram: click to select, double-click or Enter to edit' : '图表：单击选择，双击或 Enter 编辑源码'));
      if (this.spec.calloutType) {
        const descriptor = window.MarkdownMini.noteBlock(this.spec.calloutType);
        dom.classList.add('note-block-math'); dom.classList.toggle('note-color-block', !!descriptor.color);
        dom.classList.toggle('note-live-callout-last', !!this.spec.calloutLast); dom.style.cssText = descriptor.style;
      } else dom.removeAttribute('style');
      decorateNestedCalloutWidget(dom, view, this.spec, this.coordinator);
      const height = this.coordinator.mermaidHeights?.get(this.spec.id);
      if (this.spec.kind !== 'cards' && height && !dom.querySelector('.note-mermaid-stage > svg')) dom.style.minHeight = height + 'px';
      entry.control?.update(fencedCodeBody(this.spec.renderSource || this.spec.source), this.spec.language);
      if (this.spec.kind === 'cards' && !dom.querySelector('[data-note-cards-control]')) {
        const button = document.createElement('button'); button.type = 'button'; button.dataset.noteCardsControl = 'style'; button.className = 'note-cards-style-trigger';
        button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); const widget = entry.widget; widget.options.onCardsStyle(widget.spec.id, button); });
        dom.append(button);
      }
      const styleButton = dom.querySelector('[data-note-cards-control]');
      if (styleButton) styleButton.textContent = document.documentElement.lang === 'en' ? 'Style' : '样式';
      return true;
    }
    destroy(dom) { dom.__relatumMermaidBlock?.control.destroy(); delete dom.__relatumMermaidBlock; }
    ignoreEvent(event) {
      if (event.type === 'keydown' && (event.ctrlKey || event.metaKey) && !event.altKey
          && /^[syz]$/i.test(event.key) && event.target.matches('[data-note-card-task]')) return false;
      return event.type !== 'contextmenu';
    }
  }

  class RichBlockWidget extends WidgetType {
    constructor(spec, notePath, options, coordinator, selected) {
      super(); this.spec = spec; this.notePath = notePath; this.options = options; this.coordinator = coordinator;
      this.epoch = coordinator.epoch; this.token = null; this.selected = !!selected; this.imageCleanup = null;
    }
    eq(other) {
      return other.spec.id === this.spec.id && other.spec.fingerprint === this.spec.fingerprint
        && other.notePath === this.notePath && other.epoch === this.epoch && other.selected === this.selected
        && other.spec.calloutType === this.spec.calloutType && other.spec.calloutLast === this.spec.calloutLast && other.spec.colorFirst === this.spec.colorFirst
        && other.spec.calloutContext === this.spec.calloutContext;
    }
    isCurrent(view, wrap, token) {
      if (this.token !== token || !wrap.isConnected || this.coordinator.epoch !== this.epoch) return false;
      const current = this.coordinator.spec(view, this.spec.id);
      return !!current && current.fingerprint === this.spec.fingerprint && current.source === this.spec.source;
    }
    reveal(view, event) {
      if (event?.target.closest?.('[data-note-mermaid-control]')) return;
      if (this.spec.kind === 'math' && event && mathScrollbarHit(event, event.currentTarget)) {
        event.stopPropagation(); return;
      }
      if (event) { event.preventDefault(); event.stopPropagation(); }
      if (compositionActive(view)) {
        runWhenInputSettled(view, () => this.reveal(view));
        return;
      }
      const current = this.coordinator.spec(view, this.spec.id);
      if (!current) return;
      const at = clamp(richBlockEditPosition(current), current.from, current.to);
      // See InlineMathWidget.reveal: an atomic projection must be removed
      // before CodeMirror can retain a caret inside its hidden source range.
      view.dispatch({ selection: EditorSelection.cursor(current.from), scrollIntoView: true });
      const doc = view.state.doc;
      requestAnimationFrame(() => {
        if (!view.dom.isConnected || view.state.doc !== doc || compositionActive(view)) return;
        const refreshed = this.coordinator.spec(view, this.spec.id);
        if (!refreshed) return;
        view.dispatch({ selection: EditorSelection.cursor(clamp(at, refreshed.from, refreshed.to)), scrollIntoView: true });
        view.focus();
      });
    }
    toDOM(view) {
      const wrap = document.createElement('div');
      wrap.className = 'note-live-rich-block is-' + this.spec.kind;
      decorateNestedCalloutWidget(wrap, view, this.spec, this.coordinator);
      const token = {};
      this.token = token;

      if (this.spec.kind === 'image') {
        const parsed = parseStandaloneImage(this.spec.source);
        if (parsed) {
          wrap.appendChild(createInteractiveImage(this, view, parsed, this.notePath, this.options, () => {
            const current = this.coordinator.spec(view, this.spec.id);
            return current ? currentImageRange(view, current.from, current.to) : null;
          }, true));
        }
      } else if (this.spec.kind === 'math') {
        wrap.tabIndex = 0;
        wrap.setAttribute('aria-label', '点击编辑 ' + this.spec.kind + ' 源码');
        wrap.addEventListener('mousedown', (event) => this.reveal(view, event));
        wrap.addEventListener('click', (event) => this.reveal(view, event));
        wrap.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') this.reveal(view, event); });
        wrap.classList.add('md-math-block');
        wrap.textContent = this.spec.renderSource || this.spec.source;
        const parent = view.state.field(this.coordinator.field, false)?.specs.filter((spec) => spec.kind === 'callout' && spec.from <= this.spec.from && spec.to >= this.spec.to).sort((a, b) => b.from - a.from)[0];
        if (parent) {
          const descriptor = calloutDescriptor(parent);
          wrap.classList.add('note-block-math');
          wrap.style.cssText = descriptor.style;
          if (descriptor.color) wrap.classList.add('note-color-block');
          if (parent.to === this.spec.to) wrap.classList.add('note-live-callout-last');
          if (this.spec.colorFirst) wrap.classList.add('note-live-callout-first');
        }
        decorateNestedCalloutWidget(wrap, view, this.spec, this.coordinator);
        const finishPointerScroll = this.coordinator.mathProjectionTask?.(this.spec);
        runWhenInputSettled(view, () => typesetMath(wrap, () => this.isCurrent(view, wrap, token))).then(rendered => {
          if (rendered) return runWhenInputSettled(view, () => {
            if (this.isCurrent(view, wrap, token)) { wrap.dataset.noteMathReady = '1'; view.requestMeasure(); this.coordinator.layout?.schedule(); }
          });
        }).catch(() => { if (this.isCurrent(view, wrap, token)) { wrap.classList.add('is-failed'); this.coordinator.layout?.schedule(); } }).finally(() => finishPointerScroll?.());
      } else if (this.spec.kind === 'rule') {
        wrap.tabIndex = 0;
        wrap.setAttribute('aria-label', '点击编辑 ' + this.spec.kind + ' 源码');
        wrap.addEventListener('mousedown', (event) => this.reveal(view, event));
        wrap.addEventListener('click', (event) => this.reveal(view, event));
        wrap.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') this.reveal(view, event); });
        wrap.appendChild(document.createElement('hr')).className = 'md-hr';
      } else {
        wrap.tabIndex = 0;
        wrap.setAttribute('aria-label', '点击编辑 ' + this.spec.kind + ' 源码');
        wrap.addEventListener('mousedown', (event) => this.reveal(view, event));
        wrap.addEventListener('click', (event) => this.reveal(view, event));
        wrap.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') this.reveal(view, event); });
        const result = safeIsolatedResult(this.spec.renderSource || this.spec.source);
        wrap.innerHTML = result.html;
        wrap.querySelectorAll('[data-note-image]').forEach((image) => {
          prepareLocalImage(image, image.closest('.md-local-image'), this.options.imageUrl(this.notePath, image.dataset.noteImage || '', image.dataset.noteImageSyntax),
            image.dataset.noteImage, () => this.isCurrent(view, wrap, token));
        });
        if (this.spec.kind === 'callout' && this.spec.collapsed) {
          wrap.classList.add('is-collapsed');
          wrap.querySelectorAll('.md-callout-body').forEach((body) => { body.hidden = true; });
        }
        const hasMermaid = !!(result.features && result.features.mermaid);
        const hasMath = this.spec.kind === 'derive' || !!(result.features && result.features.math);
        if (hasMermaid && mermaidEnabled()) {
          this.mermaidControl = attachNoteMermaid(wrap, { mode: 'live',
            historyKey: this.epoch + ':' + this.spec.id,
            isCurrent: () => this.isCurrent(view, wrap, token) && !compositionActive(view),
            whenSettled: () => runWhenInputSettled(view, () => true),
            onLayout: () => runWhenInputSettled(view, () => {
              if (this.isCurrent(view, wrap, token)) {
                wrap.style.removeProperty('min-height'); measureMermaid(view, wrap, this.coordinator, this.spec.id);
              }
            }),
          });
        }
        if (hasMath) {
          wrap.dataset.noteMath = '1';
          runWhenInputSettled(view, () => typesetMath(wrap, () => this.isCurrent(view, wrap, token))).then(rendered => {
            if (rendered) return runWhenInputSettled(view, () => {
              if (this.isCurrent(view, wrap, token)) { view.requestMeasure(); this.coordinator.layout?.schedule(); }
            });
          }).catch(() => wrap.classList.add('is-failed'));
        }
      }
      return wrap;
    }
    destroy(dom) { this.token = null; releaseImageFailures(dom); this.mermaidControl?.destroy(); this.mermaidControl = null; if (this.imageCleanup) this.imageCleanup(); this.imageCleanup = null; if (dom && (this.spec.kind === 'math' || dom.dataset.noteMath) && typeof window.MathJax?.typesetClear === 'function') window.MathJax.typesetClear([dom]); }
    ignoreEvent() { return false; }
  }

  class QuizBlockWidget extends RichBlockWidget {
    constructor(...args) { super(...args); this.layoutHeight = this.coordinator.quizHeights?.get(this.spec.id) ?? -1; }
    eq(other) { return super.eq(other) && other.layoutHeight === this.layoutHeight; }
    get estimatedHeight() { return this.layoutHeight; }
    toDOM(view) {
      const wrap = document.createElement('div'); wrap.className = 'note-live-rich-block is-quiz';
      decorateNestedCalloutWidget(wrap, view, this.spec, this.coordinator);
      const token = {}; this.token = token;
      const holder = { widget: this, token, control: null }; wrap.__relatumQuizWidget = holder;
      wrap.innerHTML = quizFence({ language: 'quiz', source: fencedCodeBody(this.spec.renderSource || this.spec.source), from: this.spec.from, to: this.spec.to });
      const current = () => holder.widget.isCurrent(view, wrap, token) && !compositionActive(view);
      const measurable = () => current() && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1' && !wrap.closest('[hidden]');
      const onLayout = () => runWhenInputSettled(view, () => {
        if (!measurable()) return;
        view.requestMeasure({ key: wrap,
          read: () => measurable() ? wrap.getBoundingClientRect().height / view.scaleY : 0,
          write(height) {
            if (!height || !measurable()) return;
            // Dispatch after CodeMirror leaves its measurement write phase.
            Promise.resolve().then(() => {
              if (!measurable()) return;
              const widget = holder.widget, heights = widget.coordinator.quizHeights ||= new Map(), previous = heights.get(widget.spec.id);
              if (previous != null && Math.abs(previous - height) < .5) return;
              heights.delete(widget.spec.id); heights.set(widget.spec.id, height);
              while (heights.size > 64) heights.delete(heights.keys().next().value);
              // Widget DOM mutations are opaque to CodeMirror. A changed height
              // estimate invalidates its height map even when the editor's
              // minimum height keeps contentDOM.getBoundingClientRect unchanged.
              view.dispatch({ effects: quizLayoutEffect.of(widget.spec.id) });
            });
          },
        });
      });
      holder.control = attachNoteQuiz(wrap, {
        notePath: this.notePath, range: { from: this.spec.from, to: this.spec.to },
        getRange: () => { const widget = holder.widget, spec = widget.coordinator.spec(view, widget.spec.id); return spec && { from: spec.from, to: spec.to }; },
        isCurrent: current, whenSettled: () => runWhenInputSettled(view, () => true),
        onLayout, onEdit: () => holder.widget.reveal(view), onLink: this.options.onOpenExternal,
      });
      return wrap;
    }
    updateDOM(dom) {
      const holder = dom.__relatumQuizWidget;
      if (!holder || !super.eq(holder.widget)) return false;
      holder.widget = this; this.token = holder.token; return true;
    }
    destroy(dom) {
      const holder = dom.__relatumQuizWidget;
      if (holder?.widget !== this) return;
      holder.control?.destroy(); delete dom.__relatumQuizWidget; super.destroy(dom);
    }
    ignoreEvent() { return true; }
  }

  class CalloutTitleWidget extends WidgetType {
    constructor(spec, sourceOffset, coordinator) {
      super();
      this.spec = spec;
      this.sourceOffset = sourceOffset;
      this.coordinator = coordinator;
      this.collapsed = calloutCollapsed(spec, coordinator);
    }
    eq(other) {
      return other.spec.id === this.spec.id
        && other.spec.fingerprint === this.spec.fingerprint
        && other.sourceOffset === this.sourceOffset && other.collapsed === this.collapsed;
    }
    updateDOM(wrap) {
      if (wrap.dataset.blockId !== this.spec.id || wrap.dataset.fingerprint !== this.spec.fingerprint) return false;
      const button = wrap.querySelector('.note-callout-fold');
      if (button) { button.setAttribute('aria-expanded', String(!this.collapsed)); button.setAttribute('aria-label', this.collapsed ? 'Expand callout' : 'Collapse callout'); }
      return true;
    }
    reveal(view, event) {
      if (event) { event.preventDefault(); event.stopPropagation(); }
      const current = this.coordinator.spec(view, this.spec.id);
      if (!current) return;
      view.dispatch({
        selection: EditorSelection.cursor(Math.min(current.to, current.from + this.sourceOffset)),
        scrollIntoView: true,
      });
      view.focus();
    }
    toDOM(view) {
      const wrap = document.createElement('span');
      wrap.className = 'note-live-callout-title-widget';
      wrap.dataset.blockId = this.spec.id; wrap.dataset.fingerprint = this.spec.fingerprint;
      wrap.dataset.callout = calloutPresentationType(this.spec.type);
      const descriptor = calloutDescriptor(this.spec);
      wrap.classList.toggle('note-color-block', descriptor.color);
      wrap.tabIndex = 0;
      wrap.setAttribute('aria-label', '点击编辑 Callout 源码');
      const rendered = document.createElement('span');
      // Render only the header. The body remains native CodeMirror text, and
      // must not be parsed again just to draw its title or while it is edited.
      rendered.innerHTML = safeIsolatedResult(this.spec.source.split('\n', 1)[0], { noteContext: noteSyntaxContext(view.state), noteFootnoteBody: true }).html;
      const title = rendered.querySelector('.md-callout-title');
      if (title) {
        Array.from(title.childNodes).forEach((node) => wrap.appendChild(node.cloneNode(true)));
      } else {
        wrap.textContent = descriptor.color ? '' : this.spec.title || this.spec.type || 'Note';
      }
      const button = wrap.querySelector('.note-callout-fold');
      if (button) bindLiveFold(button, view, this.spec, this.coordinator);
      wrap.addEventListener('mousedown', (event) => { if (!event.target.closest('.note-callout-fold')) this.reveal(view, event); });
      wrap.addEventListener('keydown', (event) => {
        if (!event.target.closest('.note-callout-fold') && (event.key === 'Enter' || event.key === ' ')) this.reveal(view, event);
      });
      return wrap;
    }
    ignoreEvent() { return true; }
  }

  function calloutCollapsed(spec, coordinator) {
    const descriptor = calloutDescriptor(spec);
    return descriptor.foldable && (coordinator.folds.has(spec.id) ? coordinator.folds.get(spec.id) : coordinator.foldPositions?.has(spec.from) ? coordinator.foldPositions.get(spec.from) : spec.collapsed);
  }
  function bindLiveFold(button, view, spec, coordinator) {
    button.setAttribute('aria-expanded', String(!calloutCollapsed(spec, coordinator)));
    button.addEventListener('mousedown', (event) => { event.preventDefault(); event.stopPropagation(); });
    button.addEventListener('click', (event) => {
      event.preventDefault(); event.stopPropagation();
      runWhenInputSettled(view, () => {
        const current = coordinator.spec(view, spec.id);
        if (!current) return;
        const collapsed = !calloutCollapsed(current, coordinator);
        const header = view.state.doc.lineAt(current.from);
        const selection = collapsed && selectionTouches(view.state.selection, header.to + 1, current.to) ? EditorSelection.cursor(header.to) : undefined;
        view.dispatch({ effects: calloutFoldEffect.of({ id: current.id, collapsed }), ...(selection ? { selection } : {}) });
      });
    });
  }
  class CalloutFoldWidget extends WidgetType {
    constructor(spec, coordinator) { super(); this.spec = spec; this.coordinator = coordinator; this.collapsed = calloutCollapsed(spec, coordinator); }
    eq(other) { return other.spec.id === this.spec.id && other.collapsed === this.collapsed; }
    updateDOM(wrap) { if (wrap.dataset.blockId !== this.spec.id) return false; wrap.firstChild.setAttribute('aria-expanded', String(!this.collapsed)); wrap.firstChild.setAttribute('aria-label', this.collapsed ? 'Expand callout' : 'Collapse callout'); return true; }
    toDOM(view) { const wrap = document.createElement('span'); wrap.dataset.blockId = this.spec.id; wrap.innerHTML = window.MarkdownMini.foldButton(this.collapsed); bindLiveFold(wrap.firstChild, view, this.spec, this.coordinator); return wrap; }
    ignoreEvent() { return true; }
  }

  function fencedCodeBody(source) {
    const lines = String(source || '').split('\n');
    const opener = fenceStart(lines[0]);
    const closed = opener && lines.length > 1 && isFenceEnd(lines[lines.length - 1], opener);
    return lines.slice(1, closed ? -1 : undefined).join('\n');
  }

  async function copyPlainText(value) {
    const text = String(value == null ? '' : value);
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      const active = document.activeElement;
      const area = document.createElement('textarea');
      area.value = text;
      area.readOnly = true;
      area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none';
      document.body.appendChild(area);
      area.select();
      let copied = false;
      try { copied = !!document.execCommand('copy'); } catch (copyError) {}
      area.remove();
      if (active && typeof active.focus === 'function') {
        try { active.focus({ preventScroll: true }); } catch (focusError) { active.focus(); }
      }
      return copied;
    }
  }

  class CodeLanguageWidget extends WidgetType {
    constructor(label, doc, from, to) {
      super(); this.label = String(label || ''); this.doc = doc; this.from = from; this.to = to;
    }
    // Keep the immutable document reference. Scrolling/selection must not copy a
    // potentially huge fence just to compare or display its tiny language badge.
    get code() {
      const line = this.doc.lineAt(this.from);
      return fencedCodeBody(window.MarkdownMini.quoteLine(line.text).depth
        ? window.MarkdownMini.noteContainerSource(this.doc.sliceString(line.from, this.to)).text
        : this.doc.sliceString(this.from, this.to));
    }
    eq(other) { return other.label === this.label && other.doc === this.doc && other.from === this.from && other.to === this.to; }
    toDOM() {
      this.copyControl = codeCopyControl(this.label, () => this.code);
      return this.copyControl.button;
    }
    destroy() { if (this.copyControl) this.copyControl.destroy(); }
    ignoreEvent() { return true; }
  }

  function codeCopyControl(label, getCode, copyOnly = false) {
    const english = document.documentElement.lang === 'en';
    const button = document.createElement('button');
    const normalText = copyOnly || !label ? (english ? 'Copy' : '复制') : label;
    const copyLabel = english ? 'Copy' + (label ? ' ' + label : '') + ' code' : '复制' + (label ? ' ' + label : '') + '代码';
    let timer = 0, disposed = false;
    button.type = 'button'; button.className = 'note-live-code-language'; button.textContent = normalText;
    button.title = copyLabel; button.setAttribute('aria-label', copyLabel);
    button.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
    button.addEventListener('click', async event => {
      event.preventDefault(); event.stopPropagation();
      const copied = await copyPlainText(getCode());
      if (disposed || !button.isConnected) return;
      clearTimeout(timer);
      const feedback = copied ? (english ? 'Copied' : '已复制') : (english ? 'Copy failed' : '复制失败');
      button.classList.toggle('is-copied', copied); button.classList.toggle('is-copy-failed', !copied);
      // Feedback lives inside the button; an overflowing pseudo-tooltip was
      // clipped by the badge's own ellipsis box.
      button.textContent = feedback; button.dataset.copyState = feedback; button.setAttribute('aria-label', feedback);
      timer = setTimeout(() => {
        button.classList.remove('is-copied', 'is-copy-failed'); delete button.dataset.copyState;
        button.textContent = normalText; button.setAttribute('aria-label', copyLabel); timer = 0;
      }, 1200);
    });
    return { button, destroy() { disposed = true; clearTimeout(timer); timer = 0; } };
  }

  function readingCodeParser(language) {
    return CM.highlightTree && CM.relatumCodeStyle ? CM.relatumCodeParser?.(language) : null;
  }

  function prepareReadingCode(content, current) {
    const jobs = new Set(), visible = new Set(), copies = [];
    let handle = 0, idle = false, destroyed = false;
    const foreground = () => !destroyed && current() && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1';
    const cancel = () => {
      if (handle) { if (idle) window.cancelIdleCallback(handle); else clearTimeout(handle); }
      handle = 0;
    };
    const schedule = () => {
      if (handle || !foreground() || !visible.size) return;
      idle = typeof window.requestIdleCallback === 'function';
      handle = idle ? window.requestIdleCallback(run) : setTimeout(run, 0);
    };
    const finish = job => {
      visible.delete(job); jobs.delete(job); observer?.unobserve(job.pre); byElement.delete(job.pre);
      job.parse = null; job.pre.dataset.noteCodeReady = '1';
    };
    const run = () => {
      handle = 0;
      if (!foreground()) return;
      const until = performance.now() + 4;
      for (const job of visible) {
        try {
          job.parse ||= job.parser.startParse(job.source);
          let tree;
          do { tree = job.parse.advance(); } while (!tree && performance.now() < until);
          if (tree) {
            const spans = [];
            CM.highlightTree(tree, CM.relatumCodeStyle, (from, to, className) => { if (spans.length <= 4096) spans.push({ from, to, className }); });
            if (spans.length <= 4096 && foreground()) {
              const fragment = document.createDocumentFragment(); let offset = 0;
              spans.forEach(span => {
                if (span.from > offset) fragment.append(document.createTextNode(job.source.slice(offset, span.from)));
                const token = document.createElement('span'); token.className = span.className;
                token.textContent = job.source.slice(span.from, span.to); fragment.append(token); offset = span.to;
              });
              fragment.append(document.createTextNode(job.source.slice(offset))); job.code.replaceChildren(fragment);
            }
            finish(job);
          }
        } catch (error) { finish(job); } // Source remains safely readable on a lexer failure.
        if (performance.now() >= until) break;
      }
      schedule();
    };
    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      for (const entry of entries) {
        const job = byElement.get(entry.target);
        if (!job || !jobs.has(job)) continue;
        if (entry.isIntersecting) visible.add(job); else visible.delete(job);
      }
      if (!visible.size) cancel(); else schedule();
    }, { root: content.closest('.note-reading-view'), rootMargin: '100px' }) : null;
    const byElement = new WeakMap();
    content.querySelectorAll('pre.md-code').forEach(pre => {
      const code = pre.querySelector('code'); if (!code) return;
      const source = code.textContent, label = pre.dataset.lang || '';
      const toolbar = document.createElement('span'); toolbar.className = 'note-code-toolbar'; toolbar.contentEditable = 'false';
      const caption = document.createElement('span'); caption.className = 'note-code-label'; caption.textContent = label;
      const control = codeCopyControl(label, () => source, true); copies.push(control);
      toolbar.append(caption, control.button); pre.prepend(toolbar); pre.classList.add('has-note-code-toolbar');
      const parser = readingCodeParser(label);
      if (!parser) return;
      // The reading renderer emits plain text when this parser can take over.
      if (code.firstElementChild) code.textContent = source;
      if (source.length > MAX_RICH_LINE) { pre.dataset.noteCodeReady = 'plain'; return; }
      const job = { pre, code, source, parser, parse: null }; jobs.add(job); byElement.set(pre, job);
      if (observer) observer.observe(pre); else visible.add(job);
    });
    if (!copies.length) { observer?.disconnect(); return { destroy() {} }; }
    const visibility = () => { if (!foreground()) cancel(); else schedule(); };
    const destroy = () => {
      if (destroyed) return; destroyed = true; cancel(); observer?.disconnect();
      jobs.clear(); visible.clear(); copies.forEach(copy => copy.destroy());
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('canvasdesktop:visibility', visibility); window.removeEventListener('pagehide', destroy);
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('canvasdesktop:visibility', visibility); window.addEventListener('pagehide', destroy);
    schedule(); return { destroy, sync: visibility };
  }

  function activeBlockIds(specs, state, focused, composing, previous) {
    const active = new Set();
    specs.forEach((spec) => {
      // Opening a menu or switching native focus must not collapse an active
      // diagram source. Leaving its source range (or explicit Esc) ends editing.
      if (!focused && !composing && !(editableFence(spec) && previous?.has(spec.id))) return;
      if (spec.wikiAttachment || spec.kind === 'section-embed') {
        if (state.selection.ranges.some(range => range.from > spec.from && range.to < spec.to)) active.add(spec.id);
        return;
      }
      if (editableFence(spec)) {
        const main = state.selection.main;
        // Whole-block and cross-block ranges select rendered diagrams. A text
        // range within an already open source editor keeps that editor open.
        if (state.selection.ranges.length !== 1 || main.from < spec.from || main.to > spec.to
            || main.from === spec.from && main.to === spec.to || !main.empty && !previous?.has(spec.id)) return;
        if (main.empty && (main.head === spec.from || main.head === spec.to) && !previous?.has(spec.id)) return;
      }
      if (selectionTouches(state.selection, spec.from, spec.to)) active.add(spec.id);
    });
    return active;
  }

  function selectedBlockMermaidIds(specs, state) {
    const main = state.selection.main;
    return new Set(state.selection.ranges.length === 1 && !main.empty
      ? specs.filter(spec => editableFence(spec) && main.from === spec.from && main.to === spec.to).map(spec => spec.id) : []);
  }

  function selectedBlockImageIds(specs, state) {
    const selected = new Set();
    specs.forEach((spec) => {
      if ((spec.kind === 'image' || spec.kind === 'canvas') && imageSelectionMatches(state, spec.from, spec.to)) selected.add(spec.id);
    });
    return selected;
  }

  function usesBlockReplacement(spec) {
    // Callouts deliberately remain CodeMirror-owned lines. Replacing the whole
    // block makes the source range collapse into a widget boundary, so clicks on
    // the neighbouring visual lines can resolve inside the Callout instead.
    return spec && spec.kind !== 'callout';
  }

  function blockIsProjected(spec, activeIds) {
    if (spec.wikiAttachment) return !activeIds.has(spec.id);
    return usesBlockReplacement(spec) && (spec.kind === 'database' || Object.hasOwn(attachmentOpeners, spec.kind) || spec.kind === 'media' || spec.kind === 'image' || spec.kind === 'canvas' || spec.kind === 'table' || !activeIds.has(spec.id));
  }

  class SectionEmbedWidget extends WidgetType {
    constructor(spec, notePath, options, coordinator) {
      super(); Object.assign(this, { spec, notePath, options, coordinator, epoch: coordinator.epoch });
    }
    get estimatedHeight() { return 48; }
    eq(other) {
      return this.spec.id === other.spec.id && this.spec.source === other.spec.source
        && this.notePath === other.notePath && this.epoch === other.epoch;
    }
    toDOM(view) {
      const element = document.createElement('div');
      element.className = 'note-section-reference'; element.contentEditable = 'false';
      element.__relatumSectionDispose = this.options.sectionEmbed.mount(element, {
        ...this.spec.section, owner: this.notePath,
        action: view.state.readOnly ? null : action => this.options.onSectionAction(this.spec.id, this.notePath, this.epoch, action),
        onLayout: () => {
          if (element.isConnected && this.epoch === this.coordinator.epoch) this.coordinator.layout.schedule();
        },
      });
      return element;
    }
    ignoreEvent() { return true; }
    destroy(element) { element.__relatumSectionDispose?.(); }
  }

  class DatabaseBlockWidget extends WidgetType {
    constructor(spec, path, database, onMove) {
      super();
      this.id = spec.id;
      this.path = path;
      this.database = database;
      this.databaseId = spec.databaseId;
      this.onMove = onMove;
    }
    get estimatedHeight() { return 72; }
    eq(other) { return this.id === other.id && this.path === other.path && this.database === other.database && this.databaseId === other.databaseId; }
    toDOM(view) {
      const element = document.createElement('div');
      element.className = 'note-database-carrier';
      element.dataset.databaseId = this.databaseId;
      element.contentEditable = 'false';
      element.__relatumDatabaseDispose = this.database.mount(element, {
        path: this.path, databaseId: this.databaseId, readOnly: view.state.readOnly, observe: true,
        onMoveBlock: (event, canMove) => this.onMove(event, this.id, this.path, canMove),
        onLayout: () => { if (element.isConnected) view.requestMeasure(); },
      });
      return element;
    }
    ignoreEvent() { return true; }
    destroy(element) { element.__relatumDatabaseDispose?.(); }
  }

  class AttachmentEmbedWidget extends WidgetType {
    constructor(spec, path, options) { super(); this.spec = spec; this.path = path; this.options = options; }
    get pdf() { return this.spec.kind === 'pdf-embed'; }
    get estimatedHeight() { return this.pdf || this.options.htmlEmbed.native() ? this.spec.embedSize.height + 48 : 42; }
    matches(other) { return other && this.spec.kind === other.spec.kind && this.spec.id === other.spec.id && this.spec.embedId === other.spec.embedId && this.path === other.path && this.options === other.options; }
    eq(other) {
      return this.matches(other) && this.spec.embedSize.width === other.spec.embedSize.width
        && this.spec.embedSize.height === other.spec.embedSize.height
        && this.spec.embedSize.zoom === other.spec.embedSize.zoom;
    }
    applySize(element) {
      const size = this.spec.embedSize;
      element.style.cssText = htmlEmbedStyle(size);
      element.querySelector('.note-html-zoom')?.setAttribute('aria-valuenow', String(size.zoom));
    }
    toDOM(view) {
      const element = document.createElement('div');
      element.className = 'note-html-embed' + (this.pdf ? ' note-pdf-embed' : ''); element.contentEditable = 'false';
      element.dataset[this.pdf ? 'pdfEmbedId' : 'htmlEmbedId'] = this.spec.embedId;
      this.applySize(element);
      const holder = element.__relatumHtmlEmbed = { widget: this };
      const controls = view.state.readOnly ? null : {
        move: (event, canMove) => this.options.onMoveAttachmentEmbed(event, this.spec.id, this.path, this.spec.kind, canMove),
        remove: () => this.options.onRemoveAttachmentEmbed(this.spec.id, this.path, this.spec.kind),
        resize: () => this.options.onResizeAttachmentEmbed(this.spec.id, this.path, this.spec.kind),
        getSize: () => holder.widget.spec.embedSize,
        limits: htmlEmbedLimits,
      };
      const host = this.pdf ? this.options.pdfEmbed : this.options.htmlEmbed;
      holder.dispose = host.mount(element, { path: this.path, id: this.spec.embedId, mode: 'live', controls,
        onLayout: () => { if (element.isConnected) view.requestMeasure(); } });
      return element;
    }
    updateDOM(element, view) {
      const holder = element.__relatumHtmlEmbed;
      if (!this.matches(holder?.widget)) return false;
      const previous = holder.widget.spec.embedSize;
      holder.widget = this;
      this.applySize(element);
      if (previous.width !== this.spec.embedSize.width || previous.height !== this.spec.embedSize.height) view.requestMeasure();
      return true;
    }
    ignoreEvent(event) {
      return !(event.type === 'keydown' && event.target.classList?.contains('note-html-zoom')
        && (event.ctrlKey || event.metaKey) && !event.altKey && /^[zy]$/i.test(event.key));
    }
    destroy(element) { element.__relatumHtmlEmbed?.dispose(); }
  }

  const remembersBlockLayout = spec => /^(?:image|math|table|mermaid|media|section-embed)$/.test(spec.kind);
  function layoutFingerprint(source) {
    let a = 2166136261, b = 2246822519;
    for (let index = 0; index < source.length; index++) {
      const code = source.charCodeAt(index); a = Math.imul(a ^ code, 16777619); b = Math.imul(b ^ code, 3266489917);
    }
    return source.length.toString(36) + '.' + (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
  }

  const workspaceBlockHeights = { entries: new Map(), bytes: 0, fontRevision: 0 };
  function clearWorkspaceBlockHeights() {
    workspaceBlockHeights.entries.clear(); workspaceBlockHeights.bytes = 0;
  }
  window.document?.fonts?.addEventListener('loadingdone', () => { workspaceBlockHeights.fontRevision++; clearWorkspaceBlockHeights(); });
  window.addEventListener?.('pagehide', clearWorkspaceBlockHeights);
  window.addEventListener?.('relatum:note-system', event => { if (event.detail.clear) clearWorkspaceBlockHeights(); });

  function createBlockLayoutMemory(forWorkspace) {
    const cache = forWorkspace ? workspaceBlockHeights : { entries: new Map(), bytes: 0, fontRevision: 0 };
    const { entries } = cache;
    let fingerprints = new WeakMap();
    return { signature: '', get bytes() { return cache.bytes; }, get fontRevision() { return cache.fontRevision; }, restoring: false, mounts: new Map(), schedule() {},
      fontsChanged() { if (!forWorkspace) cache.fontRevision++; },
      key(spec, path, signature = this.signature) {
        // A mounted spec is queried by widgets and measurements repeatedly.
        // Keep the exact existing key, hashing its content once per identity.
        let content = fingerprints.get(spec);
        if (!content || content.source !== spec.source || content.context !== spec.calloutContext) {
          content = { source: spec.source, context: spec.calloutContext,
            key: layoutFingerprint(spec.source) + ':' + layoutFingerprint(spec.calloutContext || '') };
          fingerprints.set(spec, content);
        }
        return layoutFingerprint(path) + ':' + layoutFingerprint(signature) + ':' + spec.kind + ':'
          + content.key;
      },
      get(key) {
        const value = entries.get(key);
        if (value) { entries.delete(key); entries.set(key, value); }
        return value;
      },
      remember(key, height, width = 0, imageHeight = 0) {
        const previous = entries.get(key);
        if (previous && Math.abs(previous.height - height) < .5 && previous.width === width && previous.imageHeight === imageHeight) return false;
        if (previous) { entries.delete(key); cache.bytes -= previous.bytes; }
        const bytes = key.length * 2 + 48;
        entries.set(key, { height, width, imageHeight, bytes }); cache.bytes += bytes;
        while (entries.size > 2048 || cache.bytes > 256 * 1024) {
          const first = entries.keys().next().value; cache.bytes -= entries.get(first).bytes; entries.delete(first);
        }
        return true;
      },
      clear() {
        if (!forWorkspace) { entries.clear(); cache.bytes = 0; }
        fingerprints = new WeakMap(); this.mounts.clear(); this.signature = '';
      },
    };
  }

  function blockLayoutSignature(view, memory) {
    const style = getComputedStyle(view.contentDOM);
    return JSON.stringify([view.contentDOM.clientWidth, style.paddingLeft, style.paddingRight,
      style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight, style.letterSpacing,
      style.getPropertyValue('--note-font-mono'), document.documentElement.dataset.noteTheme,
      document.body.dataset.startTheme, window.innerHeight, memory.fontRevision]);
  }

  // Keep the existing widget/controller alive when only its height estimate
  // changes. Only numeric hints survive virtual DOM eviction.
  function releaseBlockReservation(dom, entry) {
    if (!entry.reserved) return;
    dom.style.height = entry.heightStyle; dom.style.overflow = entry.overflowStyle;
    entry.reserved = false;
  }

  class MeasuredBlockWidget extends WidgetType {
    constructor(inner, coordinator) {
      super(); this.inner = inner; this.memory = coordinator.layout;
      this.signature = this.memory.signature;
      this.key = this.memory.key(inner.spec, inner.notePath);
      // A saved source anchor owns its initial height-map calibration. New
      // off-screen estimates must not move its gap before that pass paints.
      const hint = this.memory.restoring ? null : this.memory.get(this.key);
      this.layoutHeight = hint?.height ?? inner.estimatedHeight;
      this.hinted = !!hint;
    }
    get estimatedHeight() { return this.layoutHeight; }
    eq(other) { return this.key === other.key && this.layoutHeight === other.layoutHeight && this.inner.compare(other.inner); }
    bind(dom) {
      const entry = dom.__relatumBlockLayout ||= { reserved: false };
      entry.widget = this; this.memory.mounts.set(dom, entry);
      // An immutable decoration may have been created during position restore.
      // Recheck numeric hints when it mounts after the user takes over, without
      // mutating its captured estimate or rebuilding the editor state.
      const height = !this.memory.restoring && this.signature === this.memory.signature
        ? this.memory.get(this.key)?.height ?? (this.hinted ? this.layoutHeight : -1) : -1;
      if (height > 0 && this.inner.spec.kind !== 'table' && this.inner.spec.kind !== 'section-embed' && !this.ready(dom)) {
        if (!entry.reserved) { entry.heightStyle = dom.style.height; entry.overflowStyle = dom.style.overflow; }
        // A minimum alone still lets raw TeX exceed its final rendered height.
        // Use the known box until the real resource finishes, then release it.
        dom.style.height = height + 'px'; dom.style.overflow = 'hidden'; entry.reserved = true;
      }
      this.memory.schedule(); return dom;
    }
    ready(dom) {
      if (this.inner.spec.kind === 'section-embed') return dom.hasAttribute('data-note-section-ready');
      if (this.inner.spec.kind === 'image') {
        const image = dom.querySelector('.note-live-image-frame img');
        return !!image && (image.complete && image.naturalWidth > 0 || !!image.closest('.is-failed'));
      }
      if (this.inner.spec.kind === 'mermaid') return !!dom.querySelector('.note-mermaid-stage > svg, .note-mermaid.is-error');
      return this.inner.spec.kind !== 'math' || dom.dataset.noteMathReady === '1' || dom.classList.contains('is-failed');
    }
    toDOM(view) { return this.bind(this.inner.toDOM(view)); }
    updateDOM(dom, view) {
      const old = dom.__relatumBlockLayout?.widget;
      if (!old) return false;
      if (this.inner.compare(old.inner)) this.inner = old.inner;
      else if (!this.inner.updateDOM(dom, view, old.inner)) return false;
      if (old.key !== this.key && dom.__relatumBlockLayout.reserved) {
        releaseBlockReservation(dom, dom.__relatumBlockLayout);
      }
      this.bind(dom); return true;
    }
    destroy(dom) {
      this.memory.mounts.delete(dom); delete dom.__relatumBlockLayout;
      this.inner.destroy(dom);
    }
    ignoreEvent(event) { return this.inner.ignoreEvent(event); }
    coordsAt(dom, pos, side) { return this.inner.coordsAt(dom, pos, side); }
  }

  function createBlockLayoutPlugin(coordinator, isActive, input) {
    const memory = coordinator.layout;
    return ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view; this.pageActive = true; this.pending = false; this.disposed = false;
        this.schedule = () => {
          if (this.disposed || this.pending || !this.foreground() || compositionActive(view)) return;
          if (deferNoteRenderInput(this, input)) return;
          this.pending = true;
          view.requestMeasure({ key: this, read: () => this.read(), write: result => this.write(result) });
        };
        memory.schedule = this.schedule;
        this.onFonts = () => { memory.fontsChanged(); this.schedule(); };
        this.unwatch = watchNoteRenderLifecycle(event => {
          if (event.type === 'pagehide') this.pageActive = false;
          if (event.type === 'pageshow') this.pageActive = true;
          if (this.foreground()) { coordinator.mediaController?.sync(); this.schedule(); }
        });
        view.contentDOM.addEventListener('load', this.schedule, true);
        view.contentDOM.addEventListener('error', this.schedule, true);
        document.fonts?.addEventListener('loadingdone', this.onFonts);
        this.schedule();
      }
      foreground() { return !this.disposed && this.pageActive && isActive() && noteRenderForeground(this.view, true); }
      update(update) {
        if (update.geometryChanged || update.docChanged || update.transactions.some(tr => tr.effects.some(effect =>
          effect.is(inputReconcileEffect) || effect.is(viewportParseRequestEffect)))) this.schedule();
      }
      read() {
        const view = this.view;
        if (this.disposed || !this.foreground() || compositionActive(view) || deferNoteRenderInput(this, input)) return null;
        const signature = blockLayoutSignature(view, memory);
        const entries = [];
        memory.mounts.forEach((entry, dom) => {
          const widget = entry.widget, inner = widget.inner, spec = coordinator.spec(view, inner.spec.id);
          if (!dom.isConnected || inner.epoch !== coordinator.epoch || spec?.source !== inner.spec.source) { memory.mounts.delete(dom); return; }
          if (!widget.ready(dom)) return;
          const image = dom.querySelector('.note-live-image-frame img');
          entries.push({ entry, dom, key: memory.key(inner.spec, inner.notePath, signature),
            height: dom.getBoundingClientRect().height / view.scaleY, width: image?.naturalWidth || 0, imageHeight: image?.naturalHeight || 0 });
        });
        return { signature, entries, doc: view.state.doc, epoch: coordinator.epoch };
      }
      write(result) {
        this.pending = false;
        const view = this.view;
        if (!result || this.disposed || !this.foreground() || compositionActive(view)
            || deferNoteRenderInput(this, input)
            || result.doc !== view.state.doc || result.epoch !== coordinator.epoch) return;
        const layoutChanged = memory.signature !== result.signature;
        memory.signature = result.signature;
        const changed = [];
        let released = false;
        for (const item of result.entries) {
          if (item.entry.reserved) {
            releaseBlockReservation(item.dom, item.entry); released = true;
          } else if (item.height > 0 && memory.remember(item.key, item.height, item.width, item.imageHeight)) changed.push(item.entry.widget.inner.spec.id);
        }
        if (released) this.schedule();
        if (layoutChanged || changed.length) Promise.resolve().then(() => {
          if (this.disposed || !this.foreground() || compositionActive(view)
              || deferNoteRenderInput(this, input)
              || result.doc !== view.state.doc || result.epoch !== coordinator.epoch) return;
          view.dispatch({ effects: blockLayoutEffect.of(layoutChanged ? null : changed), annotations: Transaction.addToHistory.of(false) });
          scheduleViewportRestore(view.scrollDOM);
        });
      }
      destroy() {
        this.disposed = true; this.unwatch();
        this.view.contentDOM.removeEventListener('load', this.schedule, true);
        this.view.contentDOM.removeEventListener('error', this.schedule, true);
        document.fonts?.removeEventListener('loadingdone', this.onFonts);
        if (memory.schedule === this.schedule) memory.schedule = () => {};
        memory.mounts.clear();
      }
    });
  }

  function blockWidget(spec, path, options, coordinator, selected) {
    if (spec.kind === 'media' && options.mediaController) return new MeasuredBlockWidget(options.mediaController.widget(spec, path, coordinator), coordinator);
    if (editableFence(spec)) {
      const widget = new MermaidBlockWidget(spec, path, options, coordinator, selected);
      return coordinator.layout && remembersBlockLayout(spec) ? new MeasuredBlockWidget(widget, coordinator) : widget;
    }
    if (spec.kind === 'quiz') return new QuizBlockWidget(spec, path, options, coordinator, selected);
    if (spec.kind === 'database') return new DatabaseBlockWidget(spec, path, options.database, options.onMoveDatabaseBlock);
    if (spec.kind === 'section-embed') return new MeasuredBlockWidget(new SectionEmbedWidget(spec, path, options, coordinator), coordinator);
    if (Object.hasOwn(attachmentOpeners, spec.kind)) return new AttachmentEmbedWidget(spec, path, options);
    if (spec.kind === 'canvas') return new CanvasBlockWidget(spec, path, options, coordinator, selected);
    const widget = spec.kind === 'table' && options.tableController && spec.tableModel
      ? options.tableController.widget(spec, path, coordinator)
      : new RichBlockWidget(spec, path, options, coordinator, selected);
    return coordinator.layout && remembersBlockLayout(spec) ? new MeasuredBlockWidget(widget, coordinator) : widget;
  }

  function compactBlockProjection(spec, state, options) {
    // With no text paragraph at all, Chromium needs an editable boundary line
    // to deliver native input without a keydown to the selected image text box.
    const imageTextInput = spec.kind === 'image' && spec.from === 0 && spec.to === state.doc.length
      && options.imageTextController?.active;
    return !imageTextInput && (spec.kind === 'media' || spec.kind === 'math' || spec.kind === 'image' || spec.kind === 'canvas' || spec.kind === 'rule' || spec.kind === 'quiz' || spec.kind === 'table' || spec.kind === 'database' || spec.kind === 'section-embed' || Object.hasOwn(attachmentOpeners, spec.kind) || editableFence(spec));
  }

  function blockAtomicRange(spec, state) {
    // Skip the invisible line endpoints when moving to real body text.
    const skipEdges = spec.kind === 'image' || spec.kind === 'canvas' || spec.kind === 'section-embed';
    const from = skipEdges && spec.from > 0 ? spec.from - 1 : spec.from;
    const to = skipEdges && spec.to < state.doc.length ? spec.to + 1 : spec.to;
    return Decoration.replace({ block: true, inclusive: false, blockId: spec.id }).range(from, to);
  }

  function projectedSectionAt(blocks, pos) {
    let section = null;
    blocks?.decorations.between(pos, pos, (from, to, decoration) => {
      const spec = blocks.byId.get(decoration.spec.blockId);
      if (spec?.kind !== 'section-embed' || !decoration.spec.widget || pos < from || pos > to) return;
      section = spec;
      return false;
    });
    return section;
  }

  function sectionBodyPosition(state, blocks, spec, before) {
    const pos = before ? spec.from - 1 : spec.to + 1;
    if (pos < 0 || pos > state.doc.length) return null;
    const line = state.doc.lineAt(pos);
    let hidden = false;
    blocks.decorations.between(line.from, line.to, (from, to, decoration) => {
      if (!decoration.block || from > line.from || to < line.to) return;
      hidden = true;
      return false;
    });
    return hidden ? null : pos;
  }

  function mergeBlockAtomicRanges(ranges) {
    let end = -1, overlapping = false;
    for (const cursor = ranges.iter(); cursor.value; cursor.next()) {
      if (cursor.from < end) { overlapping = true; break; }
      end = cursor.to;
    }
    if (!overlapping) return ranges;
    // Adjacent media cover the same newline. RangeSet.between() may visit
    // incrementally updated ranges out of source order, so overlapping ranges
    // can bounce CodeMirror's pointer cursor skipping between their endpoints.
    // Keep per-block identities for updates, but expose their disjoint union.
    const merged = [], atomic = Decoration.replace({ block: true, inclusive: false });
    let from = -1, to = -1;
    for (const cursor = ranges.iter(); cursor.value; cursor.next()) {
      if (cursor.from < to) to = Math.max(to, cursor.to);
      else {
        if (from >= 0) merged.push(atomic.range(from, to));
        from = cursor.from; to = cursor.to;
      }
    }
    if (from >= 0) merged.push(atomic.range(from, to));
    return Decoration.set(merged);
  }

  function mapBlockProjections(decorations, changes) {
    const mapped = decorations.map(changes);
    const repairs = new Map();
    // Inclusive block boundaries remove CodeMirror's empty boundary lines,
    // but adjacent input must still stay outside the hidden source. Repair only
    // touched boundaries, retaining the decoration and its existing widget.
    changes.iterChanges((start, end) => {
      decorations.between(start, end, (from, to, decoration) => {
        if (!decoration.spec.inclusive || !decoration.spec.blockId) return;
        if (start <= from && end >= to) {
          repairs.set(decoration.spec.blockId, null);
          return;
        }
        if ((start <= from && end === from) || (start === to && end >= to)) {
          const nextFrom = changes.mapPos(from, 1), nextTo = changes.mapPos(to, -1);
          repairs.set(decoration.spec.blockId, nextFrom < nextTo ? decoration.range(nextFrom, nextTo) : null);
        }
      });
    });
    if (!repairs.size) return mapped;
    return mapped.update({
      filter(from, to, decoration) { return !repairs.has(decoration.spec.blockId); },
      add: Array.from(repairs.values()).filter(Boolean), sort: true,
    });
  }

  function createBlockField(notePath, options, coordinator, inputSession, sectionField) {
    coordinator.folds = coordinator.folds || new Map(); coordinator.records = coordinator.records || [];
    const atomicUnions = new WeakMap();
    // Specs and their parent subsets are source-ordered. Keep the furthest
    // containing endpoint instead of comparing every block with every parent.
    const descendants = (specs, parents) => {
      const ids = new Set();
      let index = 0, end = -1;
      specs.forEach(spec => {
        while (index < parents.length && parents[index].from < spec.from) end = Math.max(end, parents[index++].to);
        if (spec.to <= end) ids.add(spec.id);
      });
      return ids;
    };
    const projectionState = (specs, state) => {
      const callouts = specs.filter(spec => spec.kind === 'callout');
      const collapsed = callouts.filter(spec => calloutCollapsed(spec, coordinator));
      const hidden = descendants(specs, collapsed), ranges = sectionField ? state.field(sectionField).hidden : [];
      if (ranges.length) {
        let index = 0;
        for (const spec of specs) {
          while (index < ranges.length && ranges[index].to < spec.from) index++;
          if (index < ranges.length && spec.from > ranges[index].from && spec.to <= ranges[index].to) hidden.add(spec.id);
        }
      }
      return { callouts, collapsed: new Set(collapsed.map(spec => spec.id)), hidden };
    };
    const projectedSpecs = (specs, activeIds, projection) => specs.filter(spec => blockIsProjected(spec, activeIds) && !projection.hidden.has(spec.id));
    const mathPreviews = (specs, activeIds, projection) => specs.filter(spec => spec.kind === 'math'
      && activeIds.has(spec.id) && !projection.hidden.has(spec.id) && editableMathSource(spec)).map(spec => Decoration.widget({
      widget: new MathEditPreviewWidget(spec, coordinator), block: true, side: 1, blockId: spec.id, mathPreview: true,
    }).range(spec.to));
    const mermaidPreviews = (specs, activeIds, projection) => specs.filter(spec => editableFence(spec)
      && activeIds.has(spec.id) && !projection.hidden.has(spec.id) && fencedCodeBody(spec.renderSource || spec.source).trim()).map(spec => Decoration.widget({
      widget: new MermaidEditPreviewWidget(spec, coordinator), block: true, side: 1, blockId: spec.id, mermaidPreview: true,
    }).range(spec.to));
    const calloutProjections = (projection, state, focused) => {
      const ranges = [];
      projection.callouts.forEach(spec => {
        if (projection.hidden.has(spec.id)) return;
        const header = state.doc.lineAt(spec.from);
        const descriptor = calloutDescriptor(spec);
        if (projection.collapsed.has(spec.id) && header.to < spec.to) ranges.push(Decoration.replace({ block: true, inclusive: false, blockId: spec.id }).range(header.to, spec.to));
        if (descriptor.color && !descriptor.title && header.to < spec.to && !(focused && selectionTouches(state.selection, header.from, header.to))) ranges.push(Decoration.replace({ block: true, inclusiveStart: true, inclusiveEnd: false, blockId: spec.id, colorHeader: true }).range(header.from, header.to + 1));
      });
      return ranges;
    };
    const field = StateField.define({
      create(state) {
        const tree = syntaxTree(state);
        const parsedTo = Math.min(RICH_BLOCK_LIMIT, typeof tree.length === 'number' ? Math.min(state.doc.length, tree.length) : state.doc.length);
        const specs = scanBlockSpecs(state, 0, parsedTo, coordinator.records);
        const byId = new Map(specs.map((spec) => [spec.id, spec]));
        const selectedImageIds = selectedBlockImageIds(specs, state);
        const selectedMermaidIds = selectedBlockMermaidIds(specs, state);
        const projection = projectionState(specs, state);
        const projected = projectedSpecs(specs, new Set(), projection);
        const hidden = calloutProjections(projection, state, false);
        const decorations = Decoration.set(projected.map((spec) => Decoration.replace({
          widget: blockWidget(spec, notePath(), options, coordinator,
            selectedImageIds.has(spec.id) || selectedMermaidIds.has(spec.id)),
          block: true, inclusive: compactBlockProjection(spec, state, options), blockId: spec.id,
        }).range(spec.from, spec.to)).concat(hidden), true);
        const atomic = Decoration.set(projected.map(spec => blockAtomicRange(spec, state)).concat(hidden.filter(range => !range.value.spec.colorHeader)), true);
        return { specs, byId, activeIds: new Set(), selectedImageIds, selectedMermaidIds, focused: false, decorations, atomic };
      },
      update(value, transaction) {
        let focused = value.focused;
        transaction.effects.forEach((effect) => { if (effect.is(focusEffect)) focused = !!effect.value; });
        const foldChanged = transaction.effects.some(effect => effect.is(calloutFoldEffect) || effect.is(headingSectionFoldEffect) || effect.is(headingSectionEnabledEffect))
          || sectionField && transaction.effects.some(effect => effect.is(headingSectionIndexEffect))
            && (transaction.startState.field(sectionField).hidden.length || transaction.state.field(sectionField).hidden.length);
        transaction.effects.forEach(effect => { if (effect.is(calloutFoldEffect)) coordinator.folds.set(effect.value.id, effect.value.collapsed); });
        if (inputSession.pending()) {
          // The browser owns the preedit text until compositionend. Preserve
          // all projections and only map their positions through native edits;
          // reparsing/replacing neighbouring blocks can move the IME caret.
          const specs = transaction.docChanged ? value.specs.map((spec) => Object.assign({}, spec, {
            // Source ranges remain non-inclusive even when their visual block
            // boundaries are covered. Adjacent input stays outside the object.
            from: transaction.changes.mapPos(spec.from, 1),
            to: transaction.changes.mapPos(spec.to, -1),
          })) : value.specs;
          return Object.assign({}, value, {
            specs, byId: transaction.docChanged ? new Map(specs.map((spec) => [spec.id, spec])) : value.byId,
            selectedImageIds: value.selectedImageIds,
            focused,
            decorations: transaction.docChanged ? mapBlockProjections(value.decorations, transaction.changes) : value.decorations,
            atomic: transaction.docChanged ? value.atomic.map(transaction.changes) : value.atomic,
          });
        }
        const localCell = localTableCellUpdate(value.specs, transaction, coordinator);
        let specs = localCell ? localCell.specs : updateBlockSpecs(value.specs, transaction);
        let viewportRefreshed = false;
        let inputReconcileRanges;
        transaction.effects.forEach((effect) => {
          if (!effect.is(viewportScanEffect) && !effect.is(inputReconcileEffect)) return;
          const next = refreshVisibleBlockSpecs(specs, transaction.state, effect.value);
          viewportRefreshed ||= next !== specs || effect.is(inputReconcileEffect);
          specs = next;
          if (effect.is(inputReconcileEffect)) inputReconcileRanges = effect.value;
        });
        const notePathChanged = transaction.effects.some((effect) => effect.is(notePathEffect));
        const imageTextModeChanged = transaction.effects.some((effect) => effect.is(imageTextProjectionEffect));
        const inputReconciled = inputReconcileRanges !== undefined;
        const selectionChanged = !!transaction.selection;
        const quizLayouts = transaction.effects.filter(effect => effect.is(quizLayoutEffect)).map(effect => effect.value);
        const mermaidEdits = transaction.effects.filter(effect => effect.is(mermaidEditEffect)).map(effect => effect.value);
        const mermaidLayouts = transaction.effects.filter(effect => effect.is(mermaidLayoutEffect)).map(effect => effect.value);
        const blockLayouts = transaction.effects.filter(effect => effect.is(blockLayoutEffect)).map(effect => effect.value);
        if (!transaction.docChanged && !selectionChanged && focused === value.focused && !notePathChanged && !imageTextModeChanged && !viewportRefreshed && !foldChanged && !quizLayouts.length && !mermaidEdits.length && !mermaidLayouts.length && !blockLayouts.length) return value;

        const byId = specs === value.specs ? value.byId : new Map(specs.map((spec) => [spec.id, spec]));
        const activeIds = activeBlockIds(specs, transaction.state, focused, false, value.activeIds);
        mermaidEdits.forEach(id => { if (editableFence(byId.get(id)) && focused) activeIds.add(id); });
        const selectedImageIds = selectedBlockImageIds(specs, transaction.state);
        const selectedMermaidIds = selectedBlockMermaidIds(specs, transaction.state);
        const refresh = new Set();
        blockLayouts.forEach(ids => {
          if (ids) ids.forEach(id => refresh.add(id));
          else specs.forEach(spec => { if (remembersBlockLayout(spec)) refresh.add(spec.id); });
        });
        quizLayouts.forEach(id => { if (byId.get(id)?.kind === 'quiz') refresh.add(id); });
        mermaidLayouts.forEach(id => { if (editableFence(byId.get(id))) refresh.add(id); });
        if (foldChanged) specs.forEach(spec => refresh.add(spec.id));
        if (selectionChanged || focused !== value.focused) {
          // Only entering/leaving a header can change its block projection.
          // Body caret movement keeps unrelated Callouts and their media intact.
          const candidates = new Set([...value.activeIds, ...activeIds]);
          candidates.forEach(id => {
            const old = value.byId.get(id), current = byId.get(id);
            if (!old || !current || current.kind !== 'callout') return;
            const before = transaction.startState.doc.lineAt(old.from);
            const after = transaction.state.doc.lineAt(current.from);
            if ((value.focused && selectionTouches(transaction.startState.selection, before.from, before.to))
                !== (focused && selectionTouches(transaction.state.selection, after.from, after.to))) refresh.add(id);
          });
        }
        if (byId !== value.byId) {
          value.byId.forEach((old, id) => {
            const current = byId.get(id);
            if (!current || old.from !== current.from || old.to !== current.to || old.fingerprint !== current.fingerprint
                || current.kind === 'table' && old.tableModel !== current.tableModel) refresh.add(id);
          });
          byId.forEach((current, id) => { if (!value.byId.has(id)) refresh.add(id); });
        }
        const refreshedCallouts = specs.filter(spec => spec.kind === 'callout' && refresh.has(spec.id));
        if (refreshedCallouts.length) descendants(specs, refreshedCallouts).forEach(id => refresh.add(id));
        value.activeIds.forEach((id) => { if (!activeIds.has(id)) refresh.add(id); });
        activeIds.forEach((id) => { if (!value.activeIds.has(id)) refresh.add(id); });
        value.selectedImageIds.forEach((id) => { if (!selectedImageIds.has(id)) refresh.add(id); });
        selectedImageIds.forEach((id) => { if (!value.selectedImageIds.has(id)) refresh.add(id); });
        value.selectedMermaidIds.forEach(id => { if (!selectedMermaidIds.has(id)) refresh.add(id); });
        selectedMermaidIds.forEach(id => { if (!value.selectedMermaidIds.has(id)) refresh.add(id); });
        if (imageTextModeChanged) specs.forEach(spec => {
          if (spec.kind === 'image' && spec.from === 0 && spec.to === transaction.state.doc.length) refresh.add(spec.id);
        });
        // Mapped widgets still carry their pre-composition source positions.
        // The bounded reconciliation scan refreshes visible widgets once after
        // the browser has committed the candidate text.
        if (notePathChanged) specs.forEach((spec) => refresh.add(spec.id));
        else if (inputReconciled) {
          const ranges = Array.isArray(inputReconcileRanges) ? inputReconcileRanges : [];
          specs.forEach((spec) => {
            if (ranges.some((range) => spec.from <= range.to && spec.to >= range.from)) refresh.add(spec.id);
          });
        }

        let decorations = transaction.docChanged ? mapBlockProjections(value.decorations, transaction.changes) : value.decorations;
        let atomic = transaction.docChanged ? value.atomic.map(transaction.changes) : value.atomic;
        if (refresh.size) {
          const projection = projectionState(specs, transaction.state);
          const projected = projectedSpecs(specs, activeIds, projection).filter(spec => refresh.has(spec.id));
          const hidden = calloutProjections(projection, transaction.state, focused).filter(range => refresh.has(range.value.spec.blockId));
          decorations = decorations.update({
            filter(from, to, decoration) { return !refresh.has(decoration.spec.blockId); },
            add: projected.map((spec) => Decoration.replace({
              widget: blockWidget(spec, notePath(), options, coordinator,
                selectedImageIds.has(spec.id) || selectedMermaidIds.has(spec.id)),
              block: true, inclusive: compactBlockProjection(spec, transaction.state, options), blockId: spec.id,
            }).range(spec.from, spec.to)).concat(hidden,
              mathPreviews(specs, activeIds, projection).filter(range => refresh.has(range.value.spec.blockId)),
              mermaidPreviews(specs, activeIds, projection).filter(range => refresh.has(range.value.spec.blockId))),
            sort: true,
          });
          atomic = atomic.update({
            filter(from, to, decoration) { return !refresh.has(decoration.spec.blockId); },
            add: projected.map(spec => blockAtomicRange(spec, transaction.state)).concat(hidden.filter(range => !range.value.spec.colorHeader)), sort: true,
          });
        }
        return { specs, byId, activeIds, selectedImageIds, selectedMermaidIds, focused, decorations, atomic, localCellEdit: localCell?.edit };
      },
      provide: (field) => [
        EditorView.decorations.from(field, (value) => value.decorations),
        EditorView.atomicRanges.of((view) => {
          const value = view.state.field(field, false);
          if (!value) return Decoration.none;
          if (!atomicUnions.has(value.atomic)) atomicUnions.set(value.atomic, mergeBlockAtomicRanges(value.atomic));
          return atomicUnions.get(value.atomic);
        }),
      ],
    });
    coordinator.field = field;
    coordinator.spec = (view, id) => {
      const value = view.state.field(field, false);
      return value && value.byId.get(id) || coordinator.records.find(spec => spec.id === id) || null;
    };
    return field;
  }

  function lineProtectedRanges(state, from, to) {
    const ranges = [];
    const seen = new Set();
    const tree = syntaxTree(state);
    const add = (node) => {
      if (!node || !/^(?:FencedCode|CodeBlock|IndentedCode|InlineCode|HTMLBlock|HTMLTag|URL)$/.test(node.name)) return;
      const key = node.name + ':' + node.from + ':' + node.to;
      if (seen.has(key)) return;
      seen.add(key);
      ranges.push({ from: node.from, to: node.to, kind: node.name });
    };
    tree.iterate({
      from, to,
      enter(node) {
        if (/^(?:FencedCode|CodeBlock|IndentedCode|InlineCode|HTMLBlock|HTMLTag|URL)$/.test(node.name)) {
          add(node);
          return false;
        }
        return undefined;
      },
    });
    // A viewport may begin in the middle of a fenced code block after a table,
    // formula, or image widget changes document geometry. Tree iteration bounded
    // to that viewport does not necessarily visit ancestors that start above it.
    // Resolve both boundaries explicitly so the visible middle lines still know
    // that they belong to code/raw HTML and cannot be mistaken for Markdown.
    [from, Math.max(from, to - 1)].forEach((position) => {
      let node = tree.resolveInner(clamp(position, 0, state.doc.length), position >= state.doc.length ? -1 : 1);
      while (node) {
        add(node);
        node = node.parent;
      }
    });
    return ranges;
  }

  function insideRange(ranges, from, to, pattern) {
    return ranges.some((range) => (!pattern || pattern.test(range.kind)) && range.from < to && range.to > from);
  }

  function compositionActive(view) {
    const session = view && view.__relatumInputSession;
    return !!(view && ((session && session.pending()) || view.compositionStarted || view.composing));
  }

  function runWhenInputSettled(view, callback) {
    if (!compositionActive(view)) return Promise.resolve(callback());
    const session = view && view.__relatumInputSession;
    if (session && typeof session.whenSettled === 'function') {
      return session.whenSettled().then((settled) => settled ? callback() : undefined);
    }
    return new Promise((resolve) => requestAnimationFrame(() => resolve(runWhenInputSettled(view, callback))));
  }

  function constructActive(view, from, to) {
    // IME activity is local to the selection, never a request to expose every
    // Markdown marker in the document.
    return (view.hasFocus || compositionActive(view)) && selectionTouches(view.state.selection, from, to);
  }

  function escapedAt(text, index) {
    let slashes = 0;
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) slashes += 1;
    return slashes % 2 === 1;
  }

  function syntaxNodeForRef(tree, nodeRef) {
    const position = nodeRef.to > nodeRef.from ? Math.min(nodeRef.to - 1, nodeRef.from) : nodeRef.from;
    let node = tree.resolveInner(position, 1);
    while (node && (node.name !== nodeRef.name || node.from !== nodeRef.from || node.to !== nodeRef.to)) node = node.parent;
    return node;
  }

  function ancestorOf(node, pattern) {
    while (node) {
      if (pattern.test(node.name)) return node;
      node = node.parent;
    }
    return null;
  }

  function headingMarkerProjectionEnd(doc, from, to) {
    const line = doc.lineAt(from);
    const before = doc.sliceString(line.from, from);
    if (!/^[\t ]{0,3}$/.test(before)) return to;
    const separator = /^[\t ]+/.exec(doc.sliceString(to, line.to));
    return separator ? to + separator[0].length : to;
  }

  // Lexical colors only: never evaluate TeX or change the editable source.
  // Offsets stay relative to the original UTF-16 source, including quote prefixes.
  function scanMathSourceTokens(source, block) {
    const tokens = [], stack = [];
    const add = (from, to, kind) => tokens.push({ from, to, className: 'note-live-math-' + kind });
    const rawLines = source.split('\n');
    const depth = block ? window.MarkdownMini.quoteLine(rawLines[0]).depth : 0;
    let offset = 0;
    const lines = rawLines.map(raw => {
      const text = depth ? window.MarkdownMini.stripQuote(raw, depth) : raw;
      const line = { text, from: offset + raw.length - text.length };
      offset += raw.length + 1;
      return line;
    });
    const first = lines[0], last = lines[lines.length - 1];
    const firstText = first.text.trimStart(), open = /^(?:\$\$|\\\[|\\\(|\$)/.exec(firstText)?.[0];
    if (!open) return tokens;
    const close = open === '\\[' ? '\\]' : open === '\\(' ? '\\)' : open;
    const start = first.from + first.text.length - firstText.length;
    const end = last.from + last.text.trimEnd().length;
    if (end - start < open.length + close.length) return tokens;
    add(start, start + open.length, 'delimiter');
    for (const line of lines) {
      let index = Math.max(0, start + open.length - line.from);
      const limit = Math.min(line.text.length, end - close.length - line.from);
      while (index < limit) {
        const begin = index, char = line.text[index++];
        if (char === '%') { add(line.from + begin, line.from + limit, 'comment'); break; }
        if (char === '\\') {
          if (/[A-Za-z]/.test(line.text[index] || '')) {
            while (index < limit && /[A-Za-z]/.test(line.text[index])) index++;
          } else if (index < limit) index++;
          add(line.from + begin, line.from + index, 'command');
        } else if ('{[('.includes(char)) {
          const level = stack.length % 3;
          stack.push({ close: { '{': '}', '[': ']', '(': ')' }[char], level });
          add(line.from + begin, line.from + index, 'bracket-' + level);
        } else if ('}])'.includes(char)) {
          const top = stack[stack.length - 1];
          const level = top?.close === char ? stack.pop().level : stack.length % 3;
          add(line.from + begin, line.from + index, 'bracket-' + level);
        } else if (char === '^' || char === '_') add(line.from + begin, line.from + index, 'script');
        else if (/[0-9]/.test(char) || char === '.' && /[0-9]/.test(line.text[index] || '')) {
          while (index < limit && /[0-9]/.test(line.text[index])) index++;
          if (char !== '.' && line.text[index] === '.' && index + 1 < limit && /[0-9]/.test(line.text[index + 1])) {
            index++;
            while (index < limit && /[0-9]/.test(line.text[index])) index++;
          }
          add(line.from + begin, line.from + index, 'number');
        } else if (/[+\-=<>*/|&!:,;~]/.test(char)) add(line.from + begin, line.from + index, 'operator');
      }
    }
    add(end - close.length, end, 'delimiter');
    return tokens;
  }

  function createMathHighlightCache() {
    const entries = new Map();
    let size = 0;
    return {
      tokens(source, block) {
        const key = (block ? 'b' : 'i') + source;
        const prior = entries.get(key);
        if (prior) { entries.delete(key); entries.set(key, prior); return prior; }
        const tokens = scanMathSourceTokens(source, block);
        entries.set(key, tokens); size += key.length;
        // Bound retained source and token objects to a few block-sized inputs.
        while (size > 4 * BLOCK_MATH_LIMIT || entries.size > 128) {
          const oldest = entries.keys().next().value;
          size -= oldest.length; entries.delete(oldest);
        }
        return tokens;
      },
      clear() { entries.clear(); size = 0; },
    };
  }

  function markMathSource(mark, source, from, block, cache, visibleFrom, visibleTo, inlineMarkers = false) {
    for (const token of cache.tokens(source, block)) {
      const start = Math.max(visibleFrom, from + token.from), end = Math.min(visibleTo, from + token.to);
      if (end > start) mark(start, end, token.className
        + (inlineMarkers && token.className === 'note-live-math-delimiter' ? ' note-live-source-mark is-math' : ''));
    }
  }

  // Text-only projection shared by the document and the active table cell.
  // Callers own visibility/guards; sourceMark owns the caret-dependent reveal.
  const inlineTextClasses = { StrongEmphasis: 'note-live-strong', Emphasis: 'note-live-emphasis',
    Strikethrough: 'note-live-strike', InlineCode: 'note-live-inline-code' };
  function decorateInlineText(node, mark, sourceMark) {
    if (!node) return false;
    if (inlineTextClasses[node.name]) mark(node.from, node.to, inlineTextClasses[node.name]);
    else if (node.name === 'Escape') sourceMark(node.from, Math.min(node.to, node.from + 1), node.from, node.to, 'escape');
    else {
      const pattern = node.name === 'EmphasisMark' ? /^(?:StrongEmphasis|Emphasis)$/
        : node.name === 'StrikethroughMark' ? /^Strikethrough$/ : node.name === 'CodeMark' ? /^InlineCode$/ : null;
      const unit = pattern && ancestorOf(node, pattern);
      if (!unit) return false;
      sourceMark(node.from, node.to, unit.from, unit.to, node.name === 'CodeMark' ? 'code' : 'emphasis');
    }
    return true;
  }

  const highlightControllers = new WeakMap();
  const highlightColors = window.MarkdownMini.noteSyntax.highlightColors;
  const highlightSpans = (source, offset = 0) => window.MarkdownMini.noteSyntax.highlights(source, offset);
  class HighlightSwatch extends WidgetType {
    constructor(color, from, to) { super(); Object.assign(this, { color, from, to }); }
    eq(other) { return this.color === other.color && this.from === other.from && this.to === other.to; }
    toDOM(view) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'note-highlight-swatch';
      button.dataset.color = this.color;
      button.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'Change highlight color' : '更改高亮颜色');
      button.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation(); });
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        highlightControllers.get(view)?.open({ from: this.from, to: this.to }, button.getBoundingClientRect());
      });
      return button;
    }
    ignoreEvent() { return true; }
  }
  function decorateInlineHighlight(view, span, mark, sourceMark, add) {
    const { from, to, bodyFrom, bodyTo, color } = span;
    mark(bodyFrom, bodyTo, 'note-live-highlight note-live-highlight-' + color);
    sourceMark(from, from + 2, from, to);
    sourceMark(to - 2, to, from, to);
    const active = view.hasFocus && view.state.selection.main.empty && constructActive(view, from, to);
    if (active && add) {
      const widget = new HighlightSwatch(color, from, to);
      add(from + 2, bodyFrom, bodyFrom > from + 2 ? Decoration.replace({ widget, inclusive: false })
        : Decoration.widget({ widget, side: 1 }));
    } else if (bodyFrom > from + 2 && add) add(from + 2, bodyFrom, Decoration.replace({ inclusive: false }));
  }

  const tableInlineTrees = new WeakMap();
  function tableInlineDecorations(view) {
    const ranges = [], guards = [], source = view.state.doc.toString();
    if (!/[\\`*_~=]|<br\s*\/?>/i.test(source)) return Decoration.none;
    const mark = (from, to, name) => { if (to > from) ranges.push(Decoration.mark({ class: name }).range(from, to)); };
    const sourceMark = (from, to, unitFrom, unitTo, role) => {
      if (constructActive(view, unitFrom, unitTo)) mark(from, to, 'note-live-source-mark' + (role ? ' is-' + role : ''));
      else if (to > from) ranges.push(Decoration.replace({ inclusive: false }).range(from, to));
    };
    // Parse just inline syntax, so '#', '---', fences and list prefixes remain
    // ordinary cell text. No block widgets or additional runtimes are enabled.
    let nodes = tableInlineTrees.get(view.state.doc);
    if (!nodes) { nodes = markdownLanguage.parser.parseInline(source, 0); tableInlineTrees.set(view.state.doc, nodes); }
    const math = /\$|\\\(/.test(source) ? window.MarkdownMini.mathRanges(source) : [];
    for (const element of nodes) {
      const offset = element.from;
      const visit = node => {
        if (math.some(range => range.from <= offset + node.from && range.to >= offset + node.to)) return;
        if (node.name === 'HTMLTag' && /^<br\s*\/?>$/i.test(source.slice(offset + node.from, offset + node.to))) {
          ranges.push(Decoration.replace({ widget: new NoteBreakWidget(), inclusive: false, relatumAtomic: true })
            .range(offset + node.from, offset + node.to));
          return;
        }
        if (/^(?:InlineCode|Link|Image|Autolink|HTMLTag)$/.test(node.name)) guards.push({ from: offset + node.from, to: offset + node.to });
        decorateInlineText(node, (from, to, name) => mark(offset + from, offset + to, name),
          (from, to, unitFrom, unitTo, role) => sourceMark(offset + from, offset + to, offset + unitFrom, offset + unitTo, role));
        if (/^(?:Link|Image|Autolink|HTMLTag)$/.test(node.name)) return;
        for (let child = node.firstChild; child; child = child.nextSibling) visit(child);
      };
      visit(element.toTree(markdownLanguage.parser.nodeSet).topNode);
    }
    const protectedAt = (from, to) => guards.some(range => range.from < to && range.to > from)
      || math.some(range => range.from < to && range.to > from);
    for (const span of highlightSpans(source)) {
      if (!protectedAt(span.from, span.to)) decorateInlineHighlight(view, span, mark, sourceMark,
        (from, to, decoration) => ranges.push(decoration.range(from, to)));
    }
    return Decoration.set(ranges, true);
  }

  function createInlineDecorations(view, blockField, notePath, options, mathCache = createMathHighlightCache()) {
    const mediaLiterals = options.mediaBody ? options.mediaLiteralLines(view.state.doc) : null;
    const ranges = [];
    const seen = new Set();
    const blockValue = view.state.field(blockField);
    const blockSpecs = blockValue.specs;
    const editableMath = blockSpecs.filter(spec => spec.kind === 'math' && blockValue.activeIds.has(spec.id));
    const noteContext = noteSyntaxContext(view.state);
    const add = (from, to, decoration) => {
      if (from < 0 || to < from || to > view.state.doc.length) return;
      const key = from + ':' + to + ':' + String(decoration.spec && (decoration.spec.class || decoration.spec.widget && decoration.spec.widget.constructor.name || 'replace'));
      if (seen.has(key)) return;
      seen.add(key); ranges.push(decoration.range(from, to));
    };
    const replace = (from, to) => { if (to > from) add(from, to, Decoration.replace({ inclusive: false })); };
    const mark = (from, to, name) => { if (to > from) add(from, to, Decoration.mark({ class: name })); };
    const lineClass = (position, name, style) => add(position, position, Decoration.line({ class: name, ...(style ? { attributes: { style } } : {}) }));
    const sourceMark = (from, to, unitFrom, unitTo, role) => {
      if (constructActive(view, unitFrom, unitTo)) mark(from, to, 'note-live-source-mark' + (role ? ' is-' + role : ''));
      else replace(from, to);
    };

    const decoratedSyntax = new Set();
    const calloutModel = calloutLayout(view, blockSpecs, options.coordinator);
    view.visibleRanges.forEach((visible) => {
      const first = view.state.doc.lineAt(visible.from);
      const last = view.state.doc.lineAt(visible.to);
      // Keep enclosing parents and touching boundaries, in source order. The
      // repeated node/line queries below need only this segment's candidates.
      const visibleBlocks = blockSpecs.filter(spec => spec.to >= first.from && spec.from <= last.to);
      const inactiveBlockAt = (from, to) => visibleBlocks.some(spec => blockIsProjected(spec, blockValue.activeIds) && spec.from < to && spec.to > from);
      const inactiveBlockContains = (from, to) => visibleBlocks.some(spec => blockIsProjected(spec, blockValue.activeIds) && spec.from <= from && spec.to >= to);
      const coloredMath = new Set();
      const protectedRanges = lineProtectedRanges(view.state, first.from, last.to).filter(range =>
        range.kind !== 'HTMLTag' || !/^<\/?(?:u|ins|del|s|sup|sub|kbd|mark|strong|em|b|i|br)\s*\/?>$/i.test(view.state.doc.sliceString(range.from, range.to)));
      const metadata = documentFrontmatter(view.state.doc);
      if (metadata) protectedRanges.push(Object.assign({ kind: 'Frontmatter' }, metadata));
      let mathComments = null;
      const insideMathComment = (from, to) => {
        if (!mathComments) {
          const guards = lineProtectedRanges(view.state, Math.max(0, first.from - BLOCK_MATH_LIMIT), Math.min(view.state.doc.length, last.to + BLOCK_MATH_LIMIT));
          if (metadata) guards.push(metadata);
          mathComments = scanSourceComments(view.state.doc, first.from, last.to, guards);
        }
        return insideRange(mathComments, from, to);
      };
      const inlineMathByLine = new Map();
      const inlineMathForLine = line => {
        if (mediaLiterals?.has(line.number - 1)) return [];
        if (inlineMathByLine.has(line.from)) return inlineMathByLine.get(line.from);
        const found = line.length <= MAX_RICH_LINE && /\$|\\\(/.test(line.text)
          ? window.MarkdownMini.mathRanges(line.text).filter(math => !math.display && math.to - math.from <= INLINE_MATH_LIMIT
            && !insideRange(protectedRanges, line.from + math.from, line.from + math.to)
            && !insideMathComment(line.from + math.from, line.from + math.to)) : [];
        inlineMathByLine.set(line.from, found);
        return found;
      };
      const visibleTags = [];
      const scanTags = (from, to) => {
        if (to <= from || to - from > RICH_BLOCK_LIMIT) return;
        const source = view.state.doc.sliceString(from, to);
        if (!/#[^\s#]/u.test(source)) return;
        // A comment may open above the visible lines. Keep its bounded context
        // while projecting only this gap; ordinary code never enters this path.
        const start = Math.max(0, from - (RICH_BLOCK_LIMIT - source.length));
        const context = start === from ? source : view.state.doc.sliceString(start, from) + source;
        window.MarkdownMini.tagRanges(context).forEach((tag) => {
          const tagFrom = tag.from + start, tagTo = tag.to + start;
          if (tagFrom >= from && tagTo <= to) visibleTags.push(Object.assign({}, tag, { from: tagFrom, to: tagTo }));
        });
      };
      let tagCursor = first.from;
      protectedRanges.slice().sort((a, b) => a.from - b.from).forEach((range) => {
        if (range.to <= tagCursor || range.from >= last.to) return;
        scanTags(tagCursor, Math.min(range.from, last.to)); tagCursor = Math.max(tagCursor, range.to);
      });
      scanTags(tagCursor, last.to);
      const tree = syntaxTree(view.state);
      const quotedCodeLines = new Set();
      const inactiveCalloutHeaders = [];
      const layeredLines = new Map();
      visibleBlocks.forEach((spec) => {
        if (spec.kind !== 'callout' || spec.to < first.from || spec.from > last.to) return;
        const entry = calloutModel.bySpec.get(spec);
        const presentation = calloutModel.layout.get(entry);
        if (presentation.blocked) return;
        const startLine = view.state.doc.lineAt(spec.from);
        const endLine = view.state.doc.lineAt(Math.max(spec.from, spec.to - 1));
        // A caret in the body should not dismantle the title. Both title and
        // body stay in CodeMirror-owned line boxes, including wrapped lines.
        const headerActive = constructActive(view, startLine.from, startLine.to);
        const descriptor = entry.descriptor;
        const type = descriptor.type;
        const collapsed = calloutCollapsed(spec, options.coordinator);
        const hiddenHeader = descriptor.color && !descriptor.title && !headerActive && startLine.to < spec.to;
        for (let number = Math.max(first.number, startLine.number); number <= Math.min(last.number, endLine.number); number += 1) {
          if (collapsed && number > startLine.number || hiddenHeader && number === startLine.number) continue;
          let className = 'note-live-callout-line is-callout-' + type + (descriptor.color ? ' note-color-block' : '');
          if (number === startLine.number || hiddenHeader && number === startLine.number + 1) className += ' note-live-callout-first';
          if (number === endLine.number || collapsed) className += ' note-live-callout-last';
          if (number !== startLine.number) className += ' note-live-callout-body-line';
          if (number === startLine.number + 1) className += ' note-live-callout-body-first';
          if (entry.nested || descriptor.input === 'white') {
            if (calloutModel.hiddenHeaders.has(number)) continue;
            let row = layeredLines.get(number);
            if (!row) layeredLines.set(number, row = []);
            row.push(entry);
          } else lineClass(view.state.doc.line(number).from, className, descriptor.style);
        }
        if (headerActive && descriptor.foldable) add(startLine.to, startLine.to, Decoration.widget({ widget: new CalloutFoldWidget(spec, options.coordinator), side: 1 }));
        if (!hiddenHeader && !headerActive && startLine.number >= first.number && startLine.number <= last.number) {
          const header = /^(\s*(?:>\s*)+)(\[![A-Za-z][\w-]*\][+-]?\s*.*)$/.exec(startLine.text);
          if (header) {
            const from = startLine.from + header[1].length;
            inactiveCalloutHeaders.push({ from, to: startLine.to });
            add(from, startLine.to, Decoration.replace({
              widget: new CalloutTitleWidget(spec, from - spec.from, options.coordinator),
              inclusive: false,
            }));
          }
        }
      });
      layeredLines.forEach((chain, number) => {
        const inner = chain[chain.length - 1], value = calloutModel.layout.get(inner), descriptor = inner.descriptor;
        let name = 'note-live-callout-line note-live-callout-layered is-callout-' + descriptor.type + (descriptor.color ? ' note-color-block' : '');
        if (number === value.first) name += ' note-live-callout-first';
        if (number === value.last) name += ' note-live-callout-last';
        if (number !== inner.start) name += ' note-live-callout-body-line';
        const hasPreview = editableMath.some(spec => editableMathSource(spec) && view.state.doc.lineAt(Math.max(spec.from, spec.to - 1)).number === number);
        lineClass(view.state.doc.line(number).from, name, descriptor.style + layeredCalloutStyle(chain, calloutModel.layout, number, number, false, hasPreview));
      });
      protectedRanges.forEach((range) => {
        if (options.mediaBody) return;
        if (/^(?:FencedCode|CodeBlock|IndentedCode)$/.test(range.kind)) {
          // A projected diagram or quiz owns the entire fence. Decorating its
          // hidden first line leaves an empty code-colored stripe above it.
          if (visibleBlocks.some(spec => (editableFence(spec) || spec.kind === 'quiz') && blockIsProjected(spec, blockValue.activeIds)
              && spec.from <= range.from && spec.to >= range.to)) return;
          const blockFirst = view.state.doc.lineAt(range.from).number;
          const blockLast = view.state.doc.lineAt(Math.max(range.from, range.to - 1)).number;
          const visibleFirst = Math.max(first.number, blockFirst);
          const visibleLast = Math.min(last.number, blockLast);
          for (let number = visibleFirst; number <= visibleLast; number += 1) {
            let className = 'note-live-code-line';
            if (number === blockFirst) className += ' note-live-code-first';
            if (number === blockLast) className += ' note-live-code-last';
            const codeLine = view.state.doc.line(number), quote = window.MarkdownMini.quoteLine(codeLine.text);
            const callout = quote.depth && visibleBlocks.some(spec => spec.kind === 'callout' && spec.from <= codeLine.from && spec.to >= codeLine.to);
            if (quote.depth) {
              if (!callout) className += ' note-live-quote-code';
              quotedCodeLines.add(codeLine.from);
              lineClass(codeLine.from, className, '--note-quote-depth:' + quote.depth);
              sourceMark(codeLine.from, codeLine.from + quote.prefix.length, codeLine.from, codeLine.from + quote.prefix.length, 'quote');
            } else lineClass(codeLine.from, className);
          }
          if (range.kind === 'FencedCode') {
            const codeNode = ancestorOf(tree.resolveInner(range.from, 1), /^FencedCode$/);
            // Only the fence markers belong to the Markdown projection. The
            // mounted language tree is already highlighted by CodeMirror.
            if (codeNode) {
              for (let child = codeNode.firstChild; child; child = child.nextSibling) {
                if (/^(?:CodeMark|CodeInfo)$/.test(child.name) && child.from >= first.from && child.to <= last.to) {
                  sourceMark(child.from, child.to, range.from, range.to, 'code');
                }
              }
            }
            const openingLine = view.state.doc.line(blockFirst);
            const opener = fenceStart(window.MarkdownMini.quoteLine(openingLine.text).text);
            if (!constructActive(view, range.from, range.to) && opener && openingLine.from >= first.from && openingLine.to <= last.to) {
              add(openingLine.to, openingLine.to, Decoration.widget({
                widget: new CodeLanguageWidget(opener.label, view.state.doc, range.from, range.to),
                side: 1,
              }));
            }
          }
        } else if (/^HTML/.test(range.kind)) {
          const blockFirst = view.state.doc.lineAt(range.from).number;
          const blockLast = view.state.doc.lineAt(Math.max(range.from, range.to - 1)).number;
          for (let number = Math.max(first.number, blockFirst); number <= Math.min(last.number, blockLast); number += 1) {
            lineClass(view.state.doc.line(number).from, 'note-live-raw-html-line');
          }
        }
      });
      tree.iterate({
        from: first.from, to: last.to,
        enter(nodeRef) {
          if (mediaLiterals && nodeRef.name !== 'Document' && mediaLiterals.has(view.state.doc.lineAt(nodeRef.from).number - 1)) return false;
          // Protected blocks were handled above, bounded to visible lines. Do
          // not walk all lines again or interpret embedded code as Markdown.
          if (/^(?:FencedCode|CodeBlock|IndentedCode|HTMLBlock|HTMLTag)$/.test(nodeRef.name)) return false;
          if (metadata && nodeRef.from < metadata.to && nodeRef.name !== 'Document') return false;
          const node = syntaxNodeForRef(tree, nodeRef);
          if (/^(?:Link|Autolink)$/.test(nodeRef.name)) {
            const line = view.state.doc.lineAt(nodeRef.from);
            if (window.MarkdownMini.noteSyntax.inline(line.text, noteContext, line.from).some(token =>
              (token.kind === 'link' || token.kind === 'autolink') && token.from + line.from === nodeRef.from)) return false;
          }
          const key = nodeRef.name + ':' + nodeRef.from + ':' + nodeRef.to;
          // Rich block replacements split visibleRanges. An ancestor already seen
          // in an earlier segment can still contain unseen nodes in this segment.
          if (decoratedSyntax.has(key)) return undefined;
          decoratedSyntax.add(key);
          if (nodeRef.name !== 'Document' && view.state.doc.lineAt(nodeRef.from).length > MAX_RICH_LINE) return false;
          if (inactiveBlockContains(nodeRef.from, nodeRef.to)) return false;
          if (inactiveCalloutHeaders.some((range) => range.from <= nodeRef.from && range.to >= nodeRef.to)) return false;
          // TeX source is literal, including row-ending backslashes and text
          // that resembles Markdown. Keep only structural quote handling.
          if (!/^(?:Document|Blockquote|BulletList|OrderedList|ListItem|Paragraph|QuoteMark)$/.test(nodeRef.name)
              && (editableMath.some(spec => spec.from <= nodeRef.from && spec.to >= nodeRef.to)
                || inlineMathForLine(view.state.doc.lineAt(nodeRef.from)).some(math => {
                  const start = view.state.doc.lineAt(nodeRef.from).from;
                  return start + math.from <= nodeRef.from && start + math.to >= nodeRef.to;
                }))) return false;

          const heading = /^ATXHeading([1-6])$/.exec(nodeRef.name) || /^SetextHeading([12])$/.exec(nodeRef.name);
          if (heading) {
            const projected = headingProjection(view.state, node);
            if (projected) {
              const line = view.state.doc.lineAt(projected.from);
              lineClass(line.from, 'note-live-heading note-live-h' + heading[1]
                + (line.number > 1 && !view.state.doc.line(line.number - 1).text.trim() ? ' follows-gap' : ''));
              if (/^Setext/.test(nodeRef.name)) {
                const markerLine = view.state.doc.lineAt(Math.max(projected.from, projected.to - 1));
                lineClass(markerLine.from, constructActive(view, projected.from, projected.to) ? 'note-live-setext-marker-line' : 'note-live-setext-marker-line is-hidden');
              }
            }
          } else if (decorateInlineText(node, mark, sourceMark)) {
            // Shared with the cell editor; its source positions are local.
          } else if (nodeRef.name === 'Link') {
            const url = node && node.getChild('URL');
            if (url && isDangerousTarget(view.state.doc.sliceString(url.from, url.to))) {
              mark(nodeRef.from, nodeRef.to, 'note-live-dangerous-source');
              return false;
            }
            mark(nodeRef.from, nodeRef.to, 'note-live-link');
          } else if (nodeRef.name === 'Autolink') {
            const url = node && node.getChild('URL');
            if (url) mark(url.from, url.to, 'note-live-link');
          } else if (nodeRef.name === 'Image') {
            const raw = view.state.doc.sliceString(nodeRef.from, nodeRef.to);
            const parsed = parseMarkdownImage(raw);
            if (canvasImage(parsed)) return false;
            if (parsed && parsed.target && previewableImage(parsed.target) && raw.length <= RICH_BLOCK_LIMIT) {
              add(nodeRef.from, nodeRef.to, Decoration.replace({
                widget: new InlineImageWidget(parsed, nodeRef.from, nodeRef.to,
                  imageSelectionMatches(view, nodeRef.from, nodeRef.to), notePath(), options),
                inclusive: false, relatumAtomic: true,
              }));
              return false;
            } else if (parsed) {
              mark(nodeRef.from, nodeRef.to, 'note-live-image-source');
              return false;
            }
          } else if (nodeRef.name === 'HeaderMark') {
            const unit = ancestorOf(node, /^(?:ATXHeading|SetextHeading)/);
            if (unit && headingProjection(view.state, unit)) {
              if (constructActive(view, nodeRef.from, headingMarkerProjectionEnd(view.state.doc, nodeRef.from, nodeRef.to))) {
                mark(nodeRef.from, nodeRef.to, 'note-live-source-mark is-heading');
              } else {
                replace(nodeRef.from, headingMarkerProjectionEnd(view.state.doc, nodeRef.from, nodeRef.to));
              }
            }
          } else if (nodeRef.name === 'CodeMark') {
            const unit = ancestorOf(node, /^(?:InlineCode|FencedCode)$/);
            if (unit) sourceMark(nodeRef.from, nodeRef.to, unit.from, unit.to, 'code');
          } else if (nodeRef.name === 'CodeInfo') {
            const unit = ancestorOf(node, /^FencedCode$/);
            if (unit) sourceMark(nodeRef.from, nodeRef.to, unit.from, unit.to, 'code');
          } else if (nodeRef.name === 'LinkMark') {
            const unit = ancestorOf(node, /^(?:Link|Image|Autolink)$/);
            const calloutSpec = visibleBlocks.find((item) => item.kind === 'callout' && blockValue.activeIds.has(item.id)
              && item.from <= nodeRef.from && item.to >= nodeRef.to);
            if (calloutSpec) mark(nodeRef.from, nodeRef.to, 'note-live-source-mark is-callout');
            else if (unit) sourceMark(nodeRef.from, nodeRef.to, unit.from, unit.to, 'link');
          } else if (nodeRef.name === 'URL') {
            const unit = ancestorOf(node, /^(?:Link|Image|Autolink)$/);
            if (unit && unit.name !== 'Autolink') sourceMark(nodeRef.from, nodeRef.to, unit.from, unit.to, 'link');
          } else if (nodeRef.name === 'ListMark') {
            const line = view.state.doc.lineAt(nodeRef.from);
            lineClass(line.from, 'note-live-list-line');
            const unit = ancestorOf(node, /^ListItem$/) || node;
            const task = taskItemParts(view.state, unit);
            if (task && !task.ordered) return undefined; // TaskMarker owns the complete unordered prefix.
            if (!task && constructActive(view, nodeRef.from, nodeRef.to)) mark(nodeRef.from, nodeRef.to, 'note-live-source-mark is-list');
            else add(nodeRef.from, nodeRef.to, Decoration.replace({
              widget: new BulletWidget(/^\d/.test(view.state.doc.sliceString(nodeRef.from, nodeRef.to)), view.state.doc.sliceString(nodeRef.from, nodeRef.to)),
              inclusive: false, relatumAtomic: !!task,
            }));
          } else if (nodeRef.name === 'TaskMarker') {
            const unit = ancestorOf(node, /^ListItem$/) || node;
            const task = taskItemParts(view.state, unit);
            if (task) {
              const marker = view.state.doc.sliceString(nodeRef.from, nodeRef.to);
              add(task.ordered ? nodeRef.from : task.mark.from, task.contentFrom, Decoration.replace({
                widget: new TaskWidget(/x/i.test(marker), nodeRef.from, options), inclusive: false, relatumAtomic: true,
              }));
            }
          } else if (nodeRef.name === 'QuoteMark') {
            const line = view.state.doc.lineAt(nodeRef.from);
            if (quotedCodeLines.has(line.from)) return false;
            const spec = visibleBlocks.find((item) => item.kind === 'callout' && item.from <= nodeRef.from && item.to >= nodeRef.to);
            if (!spec) {
              const quote = window.MarkdownMini.quoteLine(line.text);
              lineClass(line.from, 'note-live-quote-line'
                + (constructActive(view, line.from, line.to) ? ' note-live-quote-source' : '')
                + (!quote.text.trim() ? ' note-live-quote-gap' : ''), '--note-quote-depth:' + quote.depth);
            }
            if (spec) sourceMark(nodeRef.from, nodeRef.to + (/^[ \t]/.test(view.state.doc.sliceString(nodeRef.to, line.to)) ? 1 : 0), line.from, line.to, 'callout');
            else sourceMark(nodeRef.from, nodeRef.to, line.from, line.to, 'quote');
          } else if (nodeRef.name === 'TableDelimiter') {
            const unit = ancestorOf(node, /^Table$/) || node;
            sourceMark(nodeRef.from, nodeRef.to, unit.from, unit.to, 'table');
          }
          return undefined;
        },
      });

      const visited = new Set();
      for (let number = first.number; number <= last.number; number += 1) {
        const line = view.state.doc.line(number);
        if (mediaLiterals?.has(number - 1)) continue;
        if (visited.has(line.from)) continue;
        visited.add(line.from);
        if (line.length > MAX_RICH_LINE) {
          lineClass(line.from, 'note-live-long-source-line');
          continue;
        }
        if (inactiveBlockAt(line.from, Math.max(line.from + 1, line.to))) continue;
        const blockMath = visibleBlocks.find((spec) => spec.kind === 'math' && spec.from <= line.to && spec.to >= line.from);
        if (blockMath) {
          lineClass(line.from, 'note-live-math-source');
          // The cached tokens carry nesting from off-screen lines. Emit once
          // per visible segment rather than walking all tokens for each line.
          if (!coloredMath.has(blockMath.id)) {
            coloredMath.add(blockMath.id);
            markMathSource(mark, blockMath.source, blockMath.from, true, mathCache, first.from, last.to);
          }
          if (line.to === blockMath.to) {
            if (editableMathSource(blockMath)) lineClass(line.from, 'note-live-math-with-preview');
          }
          continue;
        }
        const text = line.text;
        const lineIsCode = protectedRanges.some((range) => /^(?:FencedCode|CodeBlock|IndentedCode)$/.test(range.kind) && range.from <= line.from && range.to >= line.to);
        const lineIsHtml = protectedRanges.some((range) => /^HTML/.test(range.kind) && range.from <= line.from && range.to >= line.to);
        if (lineIsCode) continue;
        const noteTokens = window.MarkdownMini.noteSyntax.inline(text, noteContext, line.from);
        const semanticHtml = noteTokens.some(token => token.kind === 'html' || token.kind === 'html-break');
        const fileAutolink = noteTokens.some(token => token.kind === 'autolink' && /^file:/i.test(token.target));
        if ((lineIsHtml || /^\s*<\/?[A-Za-z][^>]*>/.test(text)) && !semanticHtml && !fileAutolink) {
          lineClass(line.from, 'note-live-raw-html-line');
          continue;
        }

        const localProtected = [];
        if (metadata && line.from < metadata.to) { lineClass(line.from, 'note-live-frontmatter'); continue; }
        if (!text.trim()) lineClass(line.from, 'note-live-paragraph-gap' + (number > 1 && !view.state.doc.line(number - 1).text.trim() ? ' is-extra-gap' : ''));
        const definition = noteContext.definitions.find(item => item.from <= line.from && item.to >= line.to);
        if (definition) {
          lineClass(line.from, 'note-live-' + definition.kind + '-definition');
          if (definition.kind === 'footnote' && definition.from === line.from) {
            const use = noteContext.uses.find(item => item.key === definition.key);
            if (use && !constructActive(view, line.from, definition.contentFrom)) add(line.from, definition.contentFrom, Decoration.replace({
              widget: new NoteFootnoteWidget(definition.key, use.number, true), inclusive: false,
            }));
          }
        }
        for (const token of noteTokens) {
          const from = line.from + token.from, to = line.from + token.to;
          if (protectedRanges.some(range => /^(?:InlineCode|CommentBlock|Frontmatter)$/.test(range.kind) && range.from < to && range.to > from)) continue;
          if (definition && from < definition.contentFrom) continue;
          if (token.kind === 'html') {
            mark(line.from + token.contentFrom, line.from + token.contentTo, 'note-live-html-' + token.name);
            sourceMark(from, line.from + token.contentFrom, from, line.from + token.contentFrom, 'html');
            sourceMark(line.from + token.contentTo, to, line.from + token.contentTo, to, 'html');
          } else if (token.kind === 'html-break') {
            if (!constructActive(view, from, to)) add(from, to, Decoration.replace({ widget: new NoteBreakWidget(), inclusive: false }));
          } else if (token.kind === 'footnote-use') {
            if (!constructActive(view, from, to)) add(from, to, Decoration.replace({
              widget: new NoteFootnoteWidget(token.key, token.number, false), inclusive: false,
            }));
            else mark(from, to, 'note-live-link');
          } else if (token.kind === 'link' || token.kind === 'autolink') {
            if (/^file:/i.test(token.target) && insideMathComment(from, to)) continue;
            mark(from, to, 'note-live-link');
            // Leave links collapsed when the caret is just before or after them.
            if (!constructActive(view, from + 1, to - 1)) {
              replace(from, line.from + token.contentFrom); replace(line.from + token.contentTo, to);
            }
          }
        }
        const protect = (from, to) => localProtected.push({ from, to });
        const isProtected = (from, to) => localProtected.some((item) => item.from < to && item.to > from)
          || insideRange(protectedRanges, from, to);

        function matches(regex, callback) {
          regex.lastIndex = 0;
          let match;
          while ((match = regex.exec(text))) {
            const from = line.from + match.index;
            const to = from + match[0].length;
            if (!escapedAt(text, match.index) && !isProtected(from, to)) callback(match, from, to);
            if (!match[0].length) regex.lastIndex += 1;
          }
        }

        matches(/!\[\[[^\]\n]+?\]\]/g, (match, from, to) => {
          protect(from, to);
          if (view.hasFocus && view.state.selection.ranges.some(range => range.from > from && range.to < to)) return;
          const parsed = parseStandaloneImage(match[0]);
          if (parsed && parsed.target && previewableImage(parsed.target) && !canvasImage(parsed)) {
            add(from, to, Decoration.replace({
              widget: new InlineImageWidget(parsed, from, to, imageSelectionMatches(view, from, to), notePath(), options),
              relatumAtomic: true,
            }));
          } else mark(from, to, 'note-live-image-source');
        });

        matches(/\[\[([^\]\n|]+?)(?:\|([^\]\n]+?))?\]\]/g, (match, from, to) => {
          protect(from, to); mark(from, to, 'note-live-wikilink');
          if (!constructActive(view, from, to)) {
            replace(from, from + 2); replace(to - 2, to);
            if (match[2]) replace(from + 2, from + 2 + match[1].length + 1);
          } else {
            mark(from, from + 2, 'note-live-source-mark is-link');
            mark(to - 2, to, 'note-live-source-mark is-link');
          }
        });

        inlineMathForLine(line).forEach((mathRange) => {
          const from = line.from + mathRange.from, to = line.from + mathRange.to;
          if (isProtected(from, to)) return;
          protect(from, to);
          if (!constructActive(view, from, to)) add(from, to, Decoration.replace({
            widget: new InlineMathWidget(text.slice(mathRange.from, mathRange.to), from, to, options.coordinator), relatumAtomic: true,
          }));
          else {
            mark(from, to, 'note-live-math-source');
            markMathSource(mark, text.slice(mathRange.from, mathRange.to), from, false, mathCache, from, to, true);
          }
        });

        visibleTags.forEach((tag) => {
          const from = tag.from, to = tag.to;
          if (from < line.from || to > line.to) return;
          if (!isProtected(from, to)) add(from, to, Decoration.mark({ class: 'note-tag', attributes: { 'data-note-tag': tag.tag } }));
        });

        matches(/\{(hl|tc|fs):([a-z]+)\|([^{}\n]+)\}/g, (match, from, to) => {
          const contentFrom = from + match[0].indexOf('|') + 1;
          const className = 'note-live-' + match[1] + '-' + match[2];
          mark(contentFrom, to - 1, className);
          if (!constructActive(view, from, to)) { replace(from, contentFrom); replace(to - 1, to); }
          else { mark(from, contentFrom, 'note-live-source-mark'); mark(to - 1, to, 'note-live-source-mark'); }
        });

        for (const span of highlightSpans(text, line.from)) {
          if (!isProtected(span.from, span.to)) decorateInlineHighlight(view, span, mark, sourceMark, add);
        }

        const callout = parseCalloutSource(text);
        if (callout) {
          const marker = /\[![A-Za-z][\w-]*\][+-]?/.exec(text);
          if (marker) mark(line.from + marker.index, line.from + marker.index + marker[0].length, 'note-live-source-mark is-callout');
        }
      }
    });
    return Decoration.set(ranges, true);
  }

  function atomicDecorationSubset(decorations, length) {
    const ranges = [];
    decorations.between(0, length, (from, to, decoration) => {
      if (decoration.spec && decoration.spec.relatumAtomic) ranges.push(decoration.range(from, to));
    });
    return ranges.length ? Decoration.set(ranges, true) : Decoration.none;
  }

  function createInlinePlugin(blockField, notePath, options) {
    const plugin = ViewPlugin.fromClass(class {
      constructor(view) {
        this.mathColors = createMathHighlightCache();
        this.decorations = createInlineDecorations(view, blockField, notePath, options, this.mathColors);
        this.atomic = atomicDecorationSubset(this.decorations, view.state.doc.length);
        this.compositionPending = false;
      }
      update(update) {
        if (compositionActive(update.view)) {
          this.decorations = this.decorations.map(update.changes);
          this.atomic = this.atomic.map(update.changes);
          this.compositionPending = true;
          return;
        }
        const lifecycleChanged = update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(inputReconcileEffect) || effect.is(focusEffect) || effect.is(notePathEffect) || effect.is(viewportScanEffect) || effect.is(viewportParseRequestEffect) || effect.is(calloutFoldEffect) || effect.is(headingSectionFoldEffect)));
        if (validatedLocalCellViewUpdate(update, blockField) && !this.compositionPending && !update.viewportMoved && !update.focusChanged && !lifecycleChanged) {
          // The validated cell update keeps the table's shape and source block
          // boundaries. Inline decorations outside it only need position maps.
          this.decorations = this.decorations.map(update.changes);
          this.atomic = this.atomic.map(update.changes);
          return;
        }
        const syntaxChanged = syntaxTree(update.startState) !== syntaxTree(update.state);
        if (this.compositionPending || update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged || lifecycleChanged || syntaxChanged) {
          this.compositionPending = false;
          this.decorations = createInlineDecorations(update.view, blockField, notePath, options, this.mathColors);
          this.atomic = atomicDecorationSubset(this.decorations, update.state.doc.length);
        }
      }
      destroy() { this.mathColors.clear(); }
    }, {
      decorations: (value) => value.decorations,
      provide: (extension) => EditorView.atomicRanges.of((view) => {
        const value = view.plugin(extension);
        return value ? value.atomic : Decoration.none;
      }),
    });
    return plugin;
  }

  function noteRenderForeground(view, allowPreparation = false) {
    const preparing = allowPreparation && view.dom.closest('[data-note-surface="preparing"]');
    return view.dom.isConnected && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
      && !view.dom.closest(preparing ? '[hidden]' : '[hidden], [inert]')
      && (!view.dom.closest('.note-workspace') || document.body.dataset.startWorkspace === 'notes');
  }

  function watchNoteRenderLifecycle(listener) {
    const events = [[document, 'visibilitychange'], [document, 'relatum:start-workspacechange'],
      [window, 'canvasdesktop:visibility'], [window, 'pagehide'], [window, 'pageshow']];
    events.forEach(([host, name]) => host.addEventListener(name, listener));
    return () => events.forEach(([host, name]) => host.removeEventListener(name, listener));
  }

  function deferNoteRenderInput(owner, input) {
    if (!input?.pending()) return false;
    if (!owner.waitingForInput) {
      owner.waitingForInput = true;
      input.settled().then(() => {
        owner.waitingForInput = false;
        if (owner.foreground()) owner.schedule();
      }, () => { owner.waitingForInput = false; });
    }
    return true;
  }

  function createViewportScanCache() {
    let document = null, syntax = null;
    const keys = [];
    return {
      shouldScan(doc, tree, key) {
        if (document !== doc || syntax !== tree) { document = doc; syntax = tree; keys.length = 0; }
        const index = keys.indexOf(key);
        if (index >= 0) { keys.splice(index, 1); keys.push(key); return false; }
        keys.push(key);
        // Current-screen and nearby preparation scans alternate. Retain both
        // without accumulating every range visited in a long document.
        if (keys.length > 2) keys.shift();
        return true;
      },
      clear() { document = null; syntax = null; keys.length = 0; },
    };
  }

  function createViewportParsePlugin(blockField, isActive = () => true, input) {
    return ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view;
        this.frame = 0;
        this.stopped = false;
        this.rerun = false;
        this.settlePasses = 0;
        this.prepareHandle = 0;
        this.pageActive = true;
        this.scanCache = createViewportScanCache();
        this.onScroll = () => this.schedule();
        this.unwatch = watchNoteRenderLifecycle(event => {
          if (event.type === 'pagehide') this.pageActive = false;
          if (event.type === 'pageshow') this.pageActive = true;
          if (this.foreground()) this.schedule(); else this.pause();
        });
        view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
        this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.schedule()) : null;
        if (this.resizeObserver) {
          this.resizeObserver.observe(view.dom);
          this.resizeObserver.observe(view.contentDOM);
        }
        this.schedule();
      }
      update(update) {
        const explicitlyRequested = update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(viewportParseRequestEffect) || effect.is(inputReconcileEffect)));
        const localEdit = blockField && validatedLocalCellViewUpdate(update, blockField);
        if (update.docChanged && !localEdit || (localEdit ? update.viewportMoved : update.viewportChanged) || explicitlyRequested) this.schedule();
      }
      schedule() {
        if (this.stopped || !this.foreground()) return;
        if (this.view.dom.closest('[data-note-surface="preparing"]')) return;
        this.cancelPrepare();
        if (deferNoteRenderInput(this, input)) return;
        // Replacing a source table/formula with a widget can move the blocks below
        // it into the viewport after this pass has already chosen visibleRanges.
        // Always take one bounded follow-up pass against the settled geometry.
        this.settlePasses = Math.max(this.settlePasses, 1);
        this.queueFrame();
      }
      queueFrame() {
        if (this.stopped || !this.foreground()) return;
        if (this.frame) {
          this.rerun = true;
          return;
        }
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          this.rerun = false;
          this.parseViewport();
          if (this.rerun) this.queueFrame();
        });
      }
      parseViewport(preparing = false) {
        const view = this.view;
        if (this.stopped || !this.foreground() || !view.scrollDOM.clientHeight) return false;
        // compositionend explicitly schedules a fresh pass. Do not force the
        // parser or replace DOM while Windows is still editing a candidate.
        if (compositionActive(view) || deferNoteRenderInput(this, input)) return false;
        // Address the screen first, rather than holding it behind speculative
        // parsing of the virtual viewport and another 32 KiB of source.
        const box = view.scrollDOM.getBoundingClientRect(), top = box.top - view.documentTop;
        const first = view.lineBlockAtHeight(Math.max(0, top));
        const last = view.lineBlockAtHeight(Math.max(0, top + view.scrollDOM.clientHeight));
        const restoring = viewportRestores.get(view.scrollDOM)?.current();
        // Position restoration calibrates against surrounding projections in
        // the same pass. Keep that stronger boundary before exposing a saved
        // section; ordinary scrolling can prioritize the screen alone.
        const visible = restoring ? view.viewport : { from: first.from, to: last.to };
        const target = Math.min(view.state.doc.length, visible.to + (restoring ? BLOCK_MATH_LIMIT : 0));
        const complete = typeof forceParsing !== 'function' || forceParsing(view, target, VIEWPORT_PARSE_SLICE);
        if (!complete) {
          this.rerun = true;
          return false;
        }
        this.scan([{ from: Math.max(0, visible.from - BLOCK_MATH_LIMIT), to: target }]);
        if (preparing) return true;
        if (this.settlePasses > 0) {
          this.settlePasses -= 1;
          this.rerun = true;
        }
        if (!this.rerun) this.prepare();
      }
      foreground() { return !this.stopped && this.pageActive && isActive() && noteRenderForeground(this.view, true); }
      scan(ranges) {
        const view = this.view, tree = syntaxTree(view.state), key = ranges.map(range => range.from + ':' + range.to).join(',');
        if (!this.scanCache.shouldScan(view.state.doc, tree, key)) return;
        view.dispatch({ effects: viewportScanEffect.of(ranges) });
        scheduleViewportRestore(view.scrollDOM);
      }
      prepare() {
        if (this.prepareHandle || !this.foreground() || compositionActive(this.view) || deferNoteRenderInput(this, input)) return;
        const doc = this.view.state.doc;
        const run = () => {
          this.prepareHandle = 0;
          const view = this.view;
          if (doc !== view.state.doc || !this.foreground() || compositionActive(view) || deferNoteRenderInput(this, input)) return;
          const box = view.scrollDOM.getBoundingClientRect(), top = box.top - view.documentTop, height = view.scrollDOM.clientHeight;
          const first = view.lineBlockAtHeight(Math.max(0, top - height));
          const last = view.lineBlockAtHeight(Math.max(0, top + height * 2));
          // Keep the existing bounded math look-behind and closing-block guards.
          // No extra DOM is mounted outside CodeMirror's own virtual viewport.
          const target = Math.min(doc.length, last.to + BLOCK_MATH_LIMIT);
          if (typeof forceParsing === 'function' && !forceParsing(view, target, VIEWPORT_PREPARE_SLICE)) { this.prepare(); return; }
          this.scan([{ from: Math.max(0, first.from - BLOCK_MATH_LIMIT), to: last.to }]);
        };
        this.prepareIdle = typeof window.requestIdleCallback === 'function';
        this.prepareHandle = this.prepareIdle ? window.requestIdleCallback(run) : setTimeout(run, 0);
      }
      cancelPrepare() {
        if (this.prepareHandle) {
          if (this.prepareIdle) window.cancelIdleCallback(this.prepareHandle); else clearTimeout(this.prepareHandle);
        }
        this.prepareHandle = 0;
      }
      pause() {
        this.cancelPrepare();
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0; this.rerun = false; this.settlePasses = 0;
      }
      destroy() {
        this.stopped = true;
        this.unwatch();
        this.pause();
        this.scanCache.clear();
        this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
        if (this.resizeObserver) this.resizeObserver.disconnect();
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.rerun = false;
        this.settlePasses = 0;
      }
    });
  }

  const INLINE_FORMATS = Object.freeze({
    bold: { node: 'StrongEmphasis', mark: '**' },
    italic: { node: 'Emphasis', mark: '*' },
    strike: { node: 'Strikethrough', mark: '~~' },
    highlight: { node: '', mark: '==' },
    'inline-code': { node: 'InlineCode', mark: '`' },
  });
  const formatInputOwners = new WeakMap();

  function inlineFormatSpans(state, from, to) {
    const spans = [];
    syntaxTree(state).iterate({ from: Math.max(0, from - 1), to: Math.min(state.doc.length, to + 1), enter(ref) {
      const kind = Object.keys(INLINE_FORMATS).find(key => INLINE_FORMATS[key].node === ref.name);
      const node = ref.node, first = node.firstChild, last = node.lastChild;
      if (ref.name === 'Link') {
        const marks = node.getChildren('LinkMark');
        if (marks.length >= 2) spans.push({ kind: 'link', from: node.from, to: node.to, bodyFrom: marks[0].to, bodyTo: marks[1].from,
          prefix: state.doc.sliceString(node.from, marks[0].to), suffix: state.doc.sliceString(marks[1].from, node.to) });
      }
      if (!kind) return;
      if (!first || !last || first === last) return;
      const rawBody = state.doc.sliceString(first.to, last.from);
      const codePad = kind === 'inline-code' && /^ .* $/s.test(rawBody) && rawBody.trim() ? 1 : 0;
      spans.push({ kind, from: node.from, to: node.to, bodyFrom: first.to + codePad, bodyTo: last.from - codePad,
        mark: state.doc.sliceString(first.from, first.to) });
      if (kind === 'inline-code') return false;
    } });
    const first = state.doc.lineAt(from), last = state.doc.lineAt(to);
    for (let number = first.number; number <= last.number; number++) {
      const line = state.doc.line(number);
      for (const span of highlightSpans(line.text, line.from)) {
        if (insideRange(lineProtectedRanges(state, span.from, span.to), span.from, span.to)) continue;
        spans.push({ kind: 'highlight', ...span, mark: '==' });
      }
    }
    return spans.sort((a, b) => a.from - b.from || b.to - a.to);
  }

  function formatFragment(state, from, to, spans, omit) {
    if (to <= from) return '';
    let result = '', position = from;
    for (let index = 0; index < spans.length; index++) {
      const span = spans[index];
      if (span.to <= position || span.from >= to) continue;
      result += state.doc.sliceString(position, Math.min(to, Math.max(position, span.from)));
      const children = [];
      while (index + 1 < spans.length && spans[index + 1].from >= span.from && spans[index + 1].to <= span.to) children.push(spans[++index]);
      const body = formatFragment(state, Math.max(from, span.bodyFrom), Math.min(to, span.bodyTo), children, omit);
      result += !body || span.kind === omit ? body : span.kind === 'link' ? span.prefix + body + span.suffix
        : span.kind === 'highlight' ? '==' + span.prefix + body + '=='
        : wrapFormatFragment(body, span.kind === 'inline-code' ? span.mark : INLINE_FORMATS[span.kind].mark, span.kind === 'inline-code');
      position = Math.min(to, span.to);
    }
    return result + state.doc.sliceString(position, to);
  }

  function wrapFormatFragment(value, mark, code) {
    if (!value) return '';
    if (code) {
      const runs = value.match(/`+/g) || [];
      mark = '`'.repeat(Math.max(mark.length, ...runs.map(run => run.length + 1)));
      const pad = /^`|`$/.test(value) || /^ .* $/.test(value) && value.trim() ? ' ' : '';
      return mark + pad + value + pad + mark;
    }
    const parts = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
    return parts[1] + (parts[2] ? mark + parts[2] + mark : '') + parts[3];
  }

  function insertedFormatSelection(value, kind) {
    if (kind === 'highlight') return [value.indexOf('==') + 2, value.lastIndexOf('==')];
    let result;
    markdownLanguage.parser.parse(value).iterate({ enter(ref) {
      if (result || ref.name !== INLINE_FORMATS[kind].node) return;
      const node = ref.node;
      const body = value.slice(node.firstChild.to, node.lastChild.from);
      const pad = kind === 'inline-code' && /^ .* $/s.test(body) && body.trim() ? 1 : 0;
      result = [node.firstChild.to + pad, node.lastChild.from - pad];
      return false;
    } });
    // Unfinished Markdown and multi-paragraph selections still retain source
    // editing; only a successfully parsed wrapper can redefine the selection.
    if (result) return result;
    const mark = INLINE_FORMATS[kind].mark, from = value.indexOf(mark) + mark.length;
    return [from, Math.max(from, value.lastIndexOf(mark))];
  }

  // Shared by CodeMirror and the native table textarea. All positions are source
  // positions; formatting only changes the selected text's requested layer.
  function inlineFormatEdit(state, range, kind, ownedEmpty = false, color = null) {
    const format = INLINE_FORMATS[kind];
    if (!format || !ownedEmpty && !inlineFormatAllowed(state, range, kind)) return null;
    const from = range.from, to = range.to, mark = format.mark;
    const spans = inlineFormatSpans(state, from, to);
    const container = spans.filter(span => span.kind === kind && (span.bodyFrom <= from && span.bodyTo >= to
      || span.from === from && span.to === to || range.empty && span.from <= from && span.to >= to)).sort((a, b) => a.to - a.from - (b.to - b.from))[0];
    if (range.empty) {
      if (color !== null) {
        const emoji = highlightColors.find(item => item.id === color).emoji;
        if (container) return { changes: { from: container.from + 2, to: container.bodyFrom, insert: emoji },
          anchor: Math.max(container.from + 2 + emoji.length, from + emoji.length - container.prefix.length),
          head: Math.max(container.from + 2 + emoji.length, from + emoji.length - container.prefix.length) };
        return { changes: { from, insert: '==' + emoji + '==' }, anchor: from + 2 + emoji.length, head: from + 2 + emoji.length };
      }
      if (state.doc.sliceString(Math.max(0, from - mark.length), from) === mark && state.doc.sliceString(from, from + mark.length) === mark) {
        return { changes: { from: from - mark.length, to: from + mark.length, insert: '' }, anchor: from - mark.length, head: from - mark.length };
      }
      if (container) return { changes: [], anchor: container.to, head: container.to };
      return { changes: { from, insert: mark + mark }, anchor: from + mark.length, head: from + mark.length };
    }
    let start = from, end = to;
    const affected = spans.filter(span => span.kind === kind && span.from < to && span.to > from);
    affected.forEach(span => { start = Math.min(start, span.from); end = Math.max(end, span.to); });
    const scoped = spans.filter(span => span.from >= start && span.to <= end);
    const selectedFrom = container ? Math.max(from, container.bodyFrom) : from;
    const selectedTo = container ? Math.min(to, container.bodyTo) : to;
    const left = formatFragment(state, start, selectedFrom, scoped);
    const body = formatFragment(state, selectedFrom, selectedTo, scoped, kind);
    const right = formatFragment(state, selectedTo, end, scoped);
    const middle = color !== null ? '==' + highlightColors.find(item => item.id === color).emoji + body + '=='
      : container ? body : wrapFormatFragment(body, mark, kind === 'inline-code');
    const offsets = color !== null ? [2 + highlightColors.find(item => item.id === color).emoji.length, middle.length - 2]
      : container ? [0, body.length] : insertedFormatSelection(middle, kind);
    const a = start + left.length + offsets[0], b = start + left.length + offsets[1];
    return { changes: { from: start, to: end, insert: left + middle + right }, anchor: range.anchor <= range.head ? a : b, head: range.anchor <= range.head ? b : a };
  }

  function inlineFormatAllowed(state, range, kind) {
    const metadata = documentFrontmatter(state.doc);
    if (metadata && range.from < metadata.to && range.to >= metadata.from) return false;
    let allowed = true;
    syntaxTree(state).iterate({ from: range.from, to: range.to, enter(node) {
      if (/^(?:FencedCode|CodeBlock|IndentedCode|HTMLBlock|CommentBlock|Table)$/.test(node.name)
          || node.name === 'InlineCode' && kind !== 'inline-code' && !(range.from <= node.from && range.to >= node.to)
          || node.name === 'URL' && node.node.parent?.name === 'Link' && node.from <= range.from && node.to >= range.to) { allowed = false; return false; }
    } });
    return allowed;
  }

  function multipleInlineFormatEdits(state, kind, color = null) {
    const plans = state.selection.ranges.map((range, index) => ({ range, index, edit: inlineFormatEdit(state, range, kind, false, color) }));
    if (plans.some(plan => !plan.edit)) return null;
    const groups = [], selections = new Array(plans.length), changes = [];
    for (const plan of plans.filter(plan => !Array.isArray(plan.edit.changes)).sort((a, b) => a.edit.changes.from - b.edit.changes.from)) {
      const change = plan.edit.changes, end = change.to ?? change.from, previous = groups.at(-1);
      if (previous && change.from < previous.to) { previous.to = Math.max(previous.to, end); previous.plans.push(plan); }
      else groups.push({ from: change.from, to: end, plans: [plan] });
    }
    let offset = 0;
    for (const group of groups) {
      let insert;
      if (group.plans.length === 1) {
        const plan = group.plans[0]; insert = plan.edit.changes.insert;
        selections[plan.index] = EditorSelection.range(plan.edit.anchor + offset, plan.edit.head + offset);
      } else {
        if (group.plans.some(plan => plan.range.empty)) return null;
        const spans = inlineFormatSpans(state, group.from, group.to).filter(span => span.from >= group.from && span.to <= group.to);
        insert = ''; let position = group.from;
        for (const plan of group.plans.sort((a, b) => a.range.from - b.range.from)) {
          const range = plan.range, container = spans.find(span => span.kind === kind && span.bodyFrom <= range.from && span.bodyTo >= range.to);
          const from = container ? Math.max(range.from, container.bodyFrom) : range.from;
          const to = container ? Math.min(range.to, container.bodyTo) : range.to;
          insert += formatFragment(state, position, from, spans);
          const body = formatFragment(state, from, to, spans, kind);
          const middle = color !== null ? '==' + highlightColors.find(item => item.id === color).emoji + body + '=='
            : container ? body : wrapFormatFragment(body, INLINE_FORMATS[kind].mark, kind === 'inline-code');
          const offsets = color !== null ? [2 + highlightColors.find(item => item.id === color).emoji.length, middle.length - 2]
            : container ? [0, body.length] : insertedFormatSelection(middle, kind);
          const a = group.from + offset + insert.length + offsets[0], b = group.from + offset + insert.length + offsets[1];
          selections[plan.index] = EditorSelection.range(range.anchor <= range.head ? a : b, range.anchor <= range.head ? b : a);
          insert += middle; position = to;
        }
        insert += formatFragment(state, position, group.to, spans);
      }
      changes.push({ from: group.from, to: group.to, insert }); offset += insert.length - (group.to - group.from);
    }
    const set = state.changes(changes);
    plans.forEach(plan => { if (!selections[plan.index]) selections[plan.index] = EditorSelection.range(set.mapPos(plan.edit.anchor), set.mapPos(plan.edit.head)); });
    return { changes: set, selection: EditorSelection.create(selections, state.selection.mainIndex) };
  }

  function toggleInlineFormat(view, kind) {
    if (compositionActive(view) || view.state.readOnly) return true;
    const owner = formatInputOwners.get(view), main = view.state.selection.main;
    const ownedEmpty = owner?.doc === view.state.doc && owner.kind === kind && main.empty && main.head === owner.position;
    if (!ownedEmpty && view.state.selection.ranges.some(range => !inlineFormatAllowed(view.state, range, kind))) return true;
    if (view.state.selection.ranges.length > 1) {
      const transaction = multipleInlineFormatEdits(view.state, kind);
      if (transaction) view.dispatch(Object.assign({}, transaction, { userEvent: 'input.note-format', scrollIntoView: true }));
      return true;
    }
    const transaction = view.state.changeByRange(range => {
      const edit = inlineFormatEdit(view.state, range, kind, ownedEmpty);
      return { changes: edit.changes, range: EditorSelection.range(edit.anchor, edit.head) };
    });
    view.dispatch(Object.assign({}, transaction, { userEvent: 'input.note-format', scrollIntoView: true }));
    if (main.empty && !ownedEmpty && !transaction.changes.empty && view.state.doc.sliceString(main.head, main.head + INLINE_FORMATS[kind].mark.length * 2) === INLINE_FORMATS[kind].mark.repeat(2)) {
      formatInputOwners.set(view, { doc: view.state.doc, kind, position: view.state.selection.main.head });
    }
    return true;
  }

  function highlightAllowed(state, range) {
    if (state.readOnly || !inlineFormatAllowed(state, range, 'highlight')) return false;
    let image = false;
    syntaxTree(state).iterate({ from: range.from, to: range.to, enter(node) {
      if (node.name === 'Image') { image = true; return false; }
    } });
    if (image) return false;
    const line = state.doc.lineAt(range.from), local = range.from - line.from;
    const guards = lineProtectedRanges(state, range.from, range.to);
    const inside = (from, to) => range.empty ? from < range.head && to > range.head : from <= range.from && to >= range.to;
    if (guards.some(item => inside(item.from, item.to))) return false;
    const code = Array.from(line.text.matchAll(/(`+)[^\n]*?\1/g), match => ({ from: match.index, to: match.index + match[0].length }));
    if (code.concat(window.MarkdownMini.mathRanges(line.text)).some(item =>
      range.empty ? item.from < local && item.to > local : item.from <= local && item.to >= range.to - line.from)) return false;
    const end = state.doc.lineAt(range.to).to;
    const commentGuards = lineProtectedRanges(state, Math.max(0, line.from - BLOCK_MATH_LIMIT), Math.min(state.doc.length, end + BLOCK_MATH_LIMIT));
    return !scanSourceComments(state.doc, line.from, end, commentGuards)
      .some(item => inside(item.from, item.to));
  }

  function applyHighlightColor(view, color) {
    if (!highlightColors.some(item => item.id === color) || compositionActive(view)) return false;
    const ranges = [];
    for (const range of view.state.selection.ranges) {
      if (!highlightAllowed(view.state, range)) return false;
      if (view.state.doc.lineAt(range.from).number === view.state.doc.lineAt(range.to).number) { ranges.push(range); continue; }
      for (let n = view.state.doc.lineAt(range.from).number; n <= view.state.doc.lineAt(range.to).number; n++) {
        const line = view.state.doc.line(n), from = Math.max(range.from, line.from), to = Math.min(range.to, line.to);
        if (to > from && view.state.doc.sliceString(from, to).trim()) ranges.push(EditorSelection.range(from, to));
      }
    }
    if (!ranges.length) return false;
    const state = view.state.update({ selection: EditorSelection.create(ranges) }).state;
    const transaction = multipleInlineFormatEdits(state, 'highlight', color);
    if (!transaction) return false;
    view.dispatch({ ...transaction, userEvent: 'input.note-highlight', annotations: CM.isolateHistory.of('full') });
    highlightControllers.get(view)?.ownEmptyPair();
    return true;
  }

  // One short-lived popup per input host. No polling, global observer or retained
  // document strings; a captured immutable document/selection rejects stale clicks.
  function createHighlightExtension(options = {}) {
    const plugin = ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view; this.menu = null; this.pair = null; this.version = 0;
        highlightControllers.set(view, this);
        options.register?.(this);
        this.dismiss = () => { this.close(); this.pair = null; };
        this.outside = event => { if (!this.menu?.contains(event.target)) this.close(); };
        this.workspace = event => { if (event.detail.workspace !== 'notes') this.dismiss(); };
        this.events = [[document, 'visibilitychange', this.dismiss], [window, 'canvasdesktop:visibility', this.dismiss],
          [document, 'relatum:start-workspacechange', this.workspace], [window, 'pagehide', this.dismiss],
          [window, 'blur', this.dismiss], [document, 'pointerdown', this.outside, true],
          [window, 'resize', this.dismiss], [document, 'relatum:languagechange', this.dismiss],
          [document, 'relatum:note-theme-beforechange', this.dismiss], [view.scrollDOM, 'scroll', this.dismiss]];
        this.events.forEach(([target, name, fn, capture]) => target.addEventListener(name, fn, capture));
      }
      ready() {
        return !compositionActive(this.view) && !options.pending?.() && options.active?.() !== false
          && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
          && this.view.dom.isConnected && !this.view.dom.closest('[hidden], [inert]');
      }
      close() {
        this.version++; this.menu?.remove(); this.menu = null; this.target = null;
        this.view.contentDOM.removeAttribute('aria-activedescendant');
        this.view.contentDOM.removeAttribute('aria-controls');
      }
      open(target, rect) {
        this.close();
        if (!this.ready()) return;
        const view = this.view, state = view.state;
        this.target = { ...target, doc: state.doc, selection: state.selection };
        const span = highlightSpans(state.doc.lineAt(target.from).text, state.doc.lineAt(target.from).from).find(item => item.from === target.from);
        this.index = Math.max(0, highlightColors.findIndex(item => item.id === span?.color));
        const menu = this.menu = document.createElement('div'); menu.className = 'note-highlight-menu';
        menu.id = 'note-highlight-menu'; menu.setAttribute('role', 'listbox');
        menu.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'Highlight color' : '高亮颜色');
        for (const [index, item] of highlightColors.entries()) {
          const button = document.createElement('button'); button.type = 'button'; button.setAttribute('role', 'option');
          button.id = menu.id + '-' + index; button.dataset.color = item.id;
          const swatch = document.createElement('span'); swatch.className = 'note-highlight-dot'; swatch.dataset.color = item.id;
          button.append(swatch, document.createTextNode(item[document.documentElement.lang === 'en' ? 'en' : 'zh']));
          button.addEventListener('pointerdown', event => event.preventDefault());
          button.addEventListener('pointerenter', () => { this.index = index; this.paint(); });
          button.addEventListener('click', () => this.choose(item.id)); menu.appendChild(button);
        }
        document.body.appendChild(menu);
        rect ||= view.coordsAtPos(state.selection.main.head);
        if (!rect) { this.close(); return; }
        const bounds = menu.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - bounds.width - 8)) + 'px';
        menu.style.top = Math.max(8, rect.bottom + bounds.height + 6 <= window.innerHeight - 8 ? rect.bottom + 6 : rect.top - bounds.height - 6) + 'px';
        view.contentDOM.setAttribute('aria-controls', menu.id); this.paint();
      }
      paint() {
        if (!this.menu) return;
        Array.from(this.menu.children).forEach((button, index) => button.setAttribute('aria-selected', String(index === this.index)));
        this.view.contentDOM.setAttribute('aria-activedescendant', this.menu.children[this.index].id);
      }
      ownEmptyPair() {
        const view = this.view, head = view.state.selection.main.head;
        if (!view.state.selection.main.empty || view.state.doc.sliceString(head, head + 2) !== '==') return;
        const line = view.state.doc.lineAt(head), prefix = /==(?:[🔴🟠🟡🟢🔵🟣]\uFE0F?)?$/u.exec(line.text.slice(0, head - line.from));
        if (prefix) this.pair = { from: line.from + prefix.index, bodyFrom: head, close: head };
      }
      choose(color) {
        const target = this.target, view = this.view;
        if (!target || !this.ready() || target.doc !== view.state.doc || !target.selection.eq(view.state.selection)) { this.close(); return; }
        this.close();
        if (target.insert) {
          const emoji = highlightColors.find(item => item.id === color).emoji, at = target.from + 2;
          const suffix = view.state.doc.sliceString(at, at + 2) === '==' ? '' : '==';
          view.dispatch({ changes: { from: at, insert: emoji + suffix }, selection: EditorSelection.cursor(at + emoji.length),
            userEvent: 'input.note-highlight', annotations: CM.isolateHistory.of('full') });
          this.pair = { from: target.from, bodyFrom: at + emoji.length, close: at + emoji.length };
        } else {
          applyHighlightColor(view, color);
        }
        view.focus();
      }
      keydown(event) {
        if (event.isComposing || event.keyCode === 229 || !this.ready()) { this.dismiss(); return false; }
        if (this.menu) {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            this.index = (this.index + (event.key === 'ArrowDown' ? 1 : 6)) % 7; this.paint(); return true;
          }
          if (event.key === 'Enter' || event.key === 'Tab' && !event.shiftKey) { this.choose(highlightColors[this.index].id); return true; }
          if (event.key === 'Escape') { this.close(); return true; }
          if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) this.close();
        }
        const pair = this.pair, main = this.view.state.selection.main;
        if (!pair || !main.empty || event.ctrlKey || event.metaKey || event.altKey) return false;
        if (event.key === '=' && main.head >= pair.close && main.head < pair.close + 2) {
          this.view.dispatch({ selection: EditorSelection.cursor(main.head + 1), userEvent: 'select' }); return true;
        }
        if (event.key === 'Backspace' && main.head === pair.bodyFrom && pair.bodyFrom === pair.close) {
          this.pair = null;
          this.view.dispatch({ changes: { from: pair.from, to: pair.close + 2, insert: '' }, selection: EditorSelection.cursor(pair.from),
            userEvent: 'delete.note-highlight', annotations: CM.isolateHistory.of('full') }); return true;
        }
        return false;
      }
      update(update) {
        if (!this.ready()) { this.dismiss(); return; }
        if (update.docChanged || update.selectionSet) this.close();
        if (this.pair) {
          if (update.transactions.some(tr => tr.isUserEvent('undo') || tr.isUserEvent('redo'))) this.pair = null;
          else {
            const pair = this.pair;
            pair.from = update.changes.mapPos(pair.from, -1); pair.bodyFrom = update.changes.mapPos(pair.bodyFrom, -1); pair.close = update.changes.mapPos(pair.close, 1);
            const main = update.state.selection.main;
            if (!main.empty || main.head < pair.bodyFrom || main.head > pair.close + 1
              || update.state.doc.sliceString(pair.from, pair.from + 2) !== '==' || update.state.doc.sliceString(pair.close, pair.close + 2) !== '==') this.pair = null;
          }
        }
        if (!update.docChanged || !update.transactions.some(tr => tr.isUserEvent('input.type'))) return;
        const { state } = update, main = state.selection.main;
        if (!main.empty || main.head < 2 || state.selection.ranges.length !== 1 || state.doc.sliceString(main.head - 2, main.head) !== '==') return;
        const line = state.doc.lineAt(main.head), start = main.head - 2;
        if (escapedAt(line.text, start - line.from) || state.doc.sliceString(start - 1, start) === '='
          || highlightSpans(line.text, line.from).some(span => span.to === main.head) || !highlightAllowed(state, main)) return;
        const version = this.version;
        queueMicrotask(() => { if (version === this.version && state === this.view.state && this.ready()) this.open({ from: start, insert: true }); });
      }
      destroy() { this.dismiss(); highlightControllers.delete(this.view); options.unregister?.(this); this.events.forEach(([target, name, fn, capture]) => target.removeEventListener(name, fn, capture)); }
    }, { eventHandlers: {
      keydown(event) { if (!this.keydown(event)) return false; event.preventDefault(); event.stopPropagation(); return true; },
      compositionstart() { this.dismiss(); return false; },
      blur() { this.close(); return false; },
    } });
    return Prec.highest(plugin);
  }

  function quotePrefix(line) { return /^(?:[ \t]{0,3}>[ \t]?)+/.exec(line)?.[0] || ''; }
  function whitespaceColumns(text) { let column = 0; for (const char of text) column += char === '\t' ? 4 - column % 4 : 1; return column; }
  function listItemAt(state, position) {
    for (const side of [-1, 1]) {
      let node = syntaxTree(state).resolveInner(position, side);
      while (node && node.name !== 'ListItem') node = node.parent;
      if (node) return node;
    }
    return null;
  }
  function taskItemParts(state, item) {
    const mark = item?.getChild('ListMark'), marker = item?.getChild('Task')?.getChild('TaskMarker');
    if (!mark || !marker) return null;
    const line = state.doc.lineAt(marker.from);
    if (state.doc.lineAt(mark.from).number !== line.number) return null;
    const gap = /^[\t ]*/.exec(state.doc.sliceString(marker.to, line.to))[0];
    return { mark, marker, contentFrom: marker.to + gap.length, ordered: /^\d/.test(state.doc.sliceString(mark.from, mark.to)) };
  }
  function taskAtCaret(state, position) {
    const task = taskItemParts(state, listItemAt(state, position));
    return task && state.doc.lineAt(task.mark.from).number === state.doc.lineAt(position).number ? task : null;
  }
  function moveBeforeTask(view) {
    if (compositionActive(view) || view.state.selection.ranges.length !== 1 || !view.state.selection.main.empty) return false;
    const head = view.state.selection.main.head, task = taskAtCaret(view.state, head);
    if (!task || head !== task.contentFrom) return false;
    const line = view.state.doc.lineAt(head);
    if (line.number > 1) view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(line.number - 1).to), userEvent: 'select.keyboard', scrollIntoView: true });
    return true;
  }
  function deleteListPrefix(view) {
    if (compositionActive(view) || view.state.readOnly || view.state.selection.ranges.length !== 1) return false;
    const range = view.state.selection.main; if (!range.empty) return false;
    const item = listItemAt(view.state, range.head), mark = item?.getChild('ListMark'); if (!mark) return false;
    const line = view.state.doc.lineAt(range.head);
    if (view.state.doc.lineAt(mark.from).number !== line.number) return false;
    const task = taskItemParts(view.state, item);
    if (!task) return false; // Ordinary lists retain CodeMirror's existing deletion rules.
    const contentFrom = task.contentFrom;
    if (range.head !== contentFrom) return false;
    const from = task.marker.from;
    view.dispatch({ changes: { from, to: contentFrom, insert: '' }, selection: EditorSelection.cursor(from),
      userEvent: 'delete.note-list', annotations: CM.isolateHistory ? CM.isolateHistory.of('full') : [], scrollIntoView: true });
    return true;
  }
  function listMarkColumn(state, item, content) {
    const mark = item?.getChild('ListMark'); if (!mark) return 0;
    const line = state.doc.lineAt(mark.from), prefix = quotePrefix(line.text);
    const gap = content ? /^[ \t]+/.exec(state.doc.sliceString(mark.to, line.to))?.[0] || ' ' : '';
    return whitespaceColumns(state.doc.sliceString(line.from + prefix.length, content ? mark.to : mark.from) + gap);
  }
  function shiftListLines(view, item, delta) {
    const doc = view.state.doc, changes = [];
    const first = doc.lineAt(item.from).number, last = doc.lineAt(Math.max(item.from, item.to - 1)).number;
    for (let number = first; number <= last; number++) {
      const line = doc.line(number), prefix = quotePrefix(line.text), indent = /^[ \t]*/.exec(line.text.slice(prefix.length))[0];
      if (!line.text.slice(prefix.length).trim()) continue;
      changes.push({ from: line.from + prefix.length, to: line.from + prefix.length + indent.length,
        insert: ' '.repeat(Math.max(0, whitespaceColumns(indent) + delta)) });
    }
    const set = view.state.changes(changes);
    view.dispatch({ changes: set, selection: view.state.selection.map(set), userEvent: 'input.note-list', scrollIntoView: true });
    return true;
  }
  function structuralInputAt(state, position) {
    let node = syntaxTree(state).resolveInner(position, -1);
    while (node) { if (/^(?:FencedCode|CodeBlock|IndentedCode|HTMLBlock|Table)$/.test(node.name)) return true; node = node.parent; }
    const metadata = documentFrontmatter(state.doc);
    if (metadata && position >= metadata.from && position <= metadata.to) return true;
    const line = state.doc.lineAt(position);
    return scanBlockSpecs(state, line.from, line.to, []).some(spec => spec.from <= position && spec.to >= position && /^(?:math|mermaid|cards|derive|quiz|canvas|image|table)$/.test(spec.kind));
  }
  function noteTab(view, backward) {
    if (compositionActive(view) || view.state.readOnly) return true;
    if (view.state.selection.ranges.some(range => !range.empty)) return (backward ? indentWithTab.shift : indentWithTab.run)(view);
    const range = view.state.selection.main;
    if (view.state.selection.ranges.length === 1) {
      if (structuralInputAt(view.state, range.head)) return (backward ? indentWithTab.shift : indentWithTab.run)(view);
      const item = listItemAt(view.state, range.head);
      if (item) {
        if (backward) {
          const parent = item.parent?.parent;
          return parent?.name === 'ListItem' ? shiftListLines(view, item, listMarkColumn(view.state, parent, false) - listMarkColumn(view.state, item, false)) : true;
        }
        let previous = item.prevSibling; while (previous && previous.name !== 'ListItem') previous = previous.prevSibling;
        return previous ? shiftListLines(view, item, listMarkColumn(view.state, previous, true) - listMarkColumn(view.state, item, false)) : true;
      }
    }
    if (backward && view.state.selection.ranges.some(range => view.state.doc.sliceString(Math.max(0, range.head - 1), range.head) !== '\t')) return indentWithTab.shift(view);
    const transaction = view.state.changeByRange(range => ({ changes: { from: range.head - (backward ? 1 : 0), to: range.head, insert: backward ? '' : '\t' },
      range: EditorSelection.cursor(range.head + (backward ? -1 : 1)) }));
    view.dispatch(Object.assign({}, transaction, { userEvent: 'input.note-tab', scrollIntoView: true }));
    return true;
  }

  function exitEmptyListMarkup(view) {
    if (compositionActive(view) || view.state.selection.ranges.length !== 1) return false;
    const range = view.state.selection.main; if (!range.empty) return false;
    const doc = view.state.doc, line = doc.lineAt(range.head), prefix = quotePrefix(line.text);
    if (!/^[ \t]*(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]*)?$/.test(line.text.slice(prefix.length)) || structuralInputAt(view.state, range.head)) return false;
    const item = listItemAt(view.state, range.head), parent = item?.parent?.parent;
    const listMark = item?.getChild('ListMark');
    if (!listMark || doc.lineAt(listMark.from).number !== line.number) return false;
    if (parent?.name === 'ListItem') return shiftListLines(view, item, listMarkColumn(view.state, parent, false) - listMarkColumn(view.state, item, false));
    const previous = line.number > 1 ? doc.line(line.number - 1).text : '';
    const needsGap = previous.slice(quotePrefix(previous).length).trim();
    const insert = needsGap ? prefix + '\n' + prefix : prefix;
    view.dispatch({ changes: { from: line.from, to: line.to, insert }, selection: EditorSelection.cursor(line.from + insert.length), userEvent: 'input.note-list', scrollIntoView: true });
    return true;
  }

  function wrapCodeBlock(view) {
    return insertBlockCommand(view, 'code-block', false);
  }

  // Menu operations work on source ranges, never on the projected Markdown DOM.
  function paragraphLines(state) {
    const numbers = new Set();
    state.selection.ranges.forEach((range) => {
      const first = state.doc.lineAt(range.from).number;
      const last = state.doc.lineAt(range.to > range.from ? range.to - 1 : range.to).number;
      for (let number = first; number <= last; number += 1) numbers.add(number);
    });
    return Array.from(numbers).sort((a, b) => a - b).map((number) => state.doc.line(number));
  }

  function protectedParagraph(state, lines, completeTree) {
    let protectedRange = false;
    const from = lines[0].from, to = lines[lines.length - 1].to;
    const tree = completeTree || syntaxTree(state);
    if (typeof tree.length === 'number' && tree.length < to) return true;
    tree.iterate({ from, to, enter(node) {
      if (/^(FencedCode|CodeBlock|IndentedCode|Table|Image|HTMLBlock|HorizontalRule)$/.test(node.name)
          && node.from <= to && node.to >= from) { protectedRange = true; return false; }
    } });
    return protectedRange || lines.some((line) => /<!--relatum:image-text:|^\s*(?:!\[|!\[\[|`{3,}|~{3,}|\|)/.test(line.text));
  }

  function cardsTemplateAllowed(state, completeTree) {
    if (state.readOnly || state.selection.ranges.length !== 1) return false;
    const range = state.selection.main, metadata = documentFrontmatter(state.doc), lines = paragraphLines(state);
    if (metadata && range.from < metadata.to || protectedParagraph(state, lines, completeTree)) return false;
    return !scanBlockSpecs(state, lines[0].from, lines[lines.length - 1].to, [], completeTree).length;
  }

  function paragraphParts(text) {
    const indent = /^\s*/.exec(text)[0];
    let body = text.slice(indent.length);
    const quote = /^(?:>\s*)+/.exec(body);
    if (quote) body = body.slice(quote[0].length);
    const marker = /^(?:#{1,6}\s+|(?:[-+*]|\d+[.)])\s+(?:\[([ xX])\]\s+)?)/.exec(body);
    return { indent, quote: quote ? quote[0] : '', body: marker ? body.slice(marker[0].length) : body,
      checked: marker && marker[1], marker: marker ? marker[0] : '', quotedBody: body };
  }

  function paragraphCommand(view, kind) {
    const lines = paragraphLines(view.state);
    if (protectedParagraph(view.state, lines)) return false;
    let ordinal = 0;
    const changes = [];
    lines.forEach((line) => {
      if (!line.text.trim() && !view.state.selection.main.empty) return;
      const parts = paragraphParts(line.text);
      let text;
      if (kind === 'quote') text = parts.indent + (parts.quote || '> ') + parts.quotedBody;
      else {
        const prefix = kind === 'bullet' ? '- ' : kind === 'ordered' ? (++ordinal) + '. '
          : kind === 'task' ? '- [' + (parts.checked && parts.checked.toLowerCase() === 'x' ? 'x' : ' ') + '] '
            : /^heading-[1-6]$/.test(kind) ? '#'.repeat(Number(kind.slice(-1))) + ' ' : '';
        text = parts.indent + (kind === 'body' ? '' : parts.quote) + prefix + parts.body;
      }
      if (text !== line.text) changes.push({ from: line.from, to: line.to, insert: text });
    });
    if (!changes.length) return true;
    const changeSet = view.state.changes(changes);
    view.dispatch({ changes: changeSet, selection: view.state.selection.map(changeSet),
      userEvent: 'input.note-command', scrollIntoView: true });
    return true;
  }

  function insertBlockCommand(view, kind, english, canvasSource) {
    const transaction = view.state.changeByRange((range) => {
      const doc = view.state.doc;
      const selected = doc.sliceString(range.from, range.to);
      const independent = kind === 'table' || kind === 'rule' || kind === 'canvas' || kind === 'cards';
      const from = independent ? doc.lineAt(range.to > range.from ? range.to - 1 : range.to).to : range.from;
      const to = independent ? from : range.to;
      let leading = from > 0 ? (doc.sliceString(Math.max(0, from - 2), from).endsWith('\n\n') ? ''
        : doc.sliceString(from - 1, from) === '\n' ? '\n' : '\n\n') : '';
      if (kind === 'math' || kind === 'code-block' || kind === 'cards-template') leading = from > 0 && doc.sliceString(from - 1, from) !== '\n' ? '\n' : '';
      const trailing = to < doc.length ? (doc.sliceString(to, to + 2).startsWith('\n\n') ? ''
        : doc.sliceString(to, to + 1) === '\n' ? '\n' : '\n\n') : '';
      let block, offset;
      if (kind === 'canvas') { block = canvasSource; offset = block.length; }
      else if (kind === 'cards') { block = '```cards\n### ' + (english ? 'Card title' : '卡片标题') + '\n\n```'; offset = 13; }
      else if (kind === 'cards-template') { block = '```cards\n### \n' + selected + (selected.endsWith('\n') ? '' : '\n') + '```'; offset = 13; }
      else if (kind === 'table') {
        block = '|  |  |\n| --- | --- |\n|  |  |\n|  |  |'; offset = 2;
      } else if (kind === 'rule') { block = '---'; offset = block.length; }
      else if (kind === 'callout') {
        block = '> [!note]\n> ' + selected.replace(/\n/g, '\n> '); offset = 12;
      } else if (kind === 'math') { block = '$$\n' + selected + (selected.endsWith('\n') ? '' : '\n') + '$$'; offset = 3; }
      else {
        const matches = selected.match(/`+/g) || [];
        const fence = '`'.repeat(matches.reduce((length, match) => Math.max(length, match.length + 1), 3));
        block = fence + '\n' + selected + (selected.endsWith('\n') ? '' : '\n') + fence; offset = fence.length + 1;
      }
      const contentFrom = from + leading.length + offset;
      return { changes: { from, to, insert: leading + block + ((kind === 'table' || kind === 'canvas' || kind === 'cards') && to === doc.length ? '\n\n' : trailing) },
        range: kind === 'cards' ? EditorSelection.range(contentFrom, contentFrom + (english ? 10 : 4))
          : kind === 'code-block' && selected ? EditorSelection.range(contentFrom, contentFrom + selected.length) : EditorSelection.cursor(contentFrom) };
    });
    view.dispatch(Object.assign({}, transaction, { userEvent: 'input.note-command', scrollIntoView: true }));
    return true;
  }

  function insertReferenceBlock(view, position, moveSelection, kind, identity) {
    const doc = view.state.doc;
    let node = syntaxTree(view.state).resolveInner(position, -1);
    while (node.parent && node.parent.name !== 'Document') node = node.parent;
    // Inserting before protected content also handles an unfinished example
    // fence, which would otherwise consume the new marker.
    const protectedBlock = /^(?:FencedCode|CodeBlock|IndentedCode|HTMLBlock|Blockquote|BulletList|OrderedList)$/.test(node.name);
    const at = protectedBlock ? doc.lineAt(node.from).from : doc.lineAt(position).to;
    const before = doc.sliceString(Math.max(0, at - 2), at);
    const after = doc.sliceString(at, Math.min(at + 2, doc.length));
    const leading = at === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const trailing = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    const insert = leading + '```' + kind + ' ' + identity + '\n```' + trailing;
    view.dispatch({ changes: { from: at, insert }, userEvent: 'input.note-command',
      ...(Object.hasOwn(attachmentOpeners, kind) ? { annotations: CM.isolateHistory.of('full') } : {}),
      ...(moveSelection ? { selection: EditorSelection.cursor(Math.min(at + insert.length + Number(after.startsWith('\n')), doc.length + insert.length)), scrollIntoView: true } : {}) });
    return true;
  }

  function insertDatabaseBlock(view, position, moveSelection) {
    return insertReferenceBlock(view, position, moveSelection, 'database', crypto.randomUUID());
  }

  function referenceElementAtHeight(content, y) {
    const children = content.children;
    let lo = 0, hi = children.length;
    // The projected DOM can already include a widget's new height when the
    // editor's height map still omits it. Hit-test the rendered rows instead.
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (children[mid].getBoundingClientRect().bottom <= y) lo = mid + 1;
      else hi = mid;
    }
    const next = children[lo], previous = children[lo - 1];
    if (!next) return previous;
    if (!previous) return next;
    return y - previous.getBoundingClientRect().bottom < next.getBoundingClientRect().top - y ? previous : next;
  }

  function referenceRowRect(view, position, side) {
    const { node, offset } = view.domAtPos(position);
    const content = view.contentDOM;
    let element = node === content ? content.childNodes[offset + (side < 0 ? -1 : 0)]
      : node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    while (element && element.parentElement !== content) element = element.parentElement;
    if (element?.nodeType === Node.ELEMENT_NODE && !element.classList.contains('cm-gap')) return element.getBoundingClientRect();
    return view.coordsAtPos(position, side);
  }

  function referenceBlockRanges(specs) {
    const ranges = [];
    for (const { from, to } of specs) {
      const previous = ranges[ranges.length - 1];
      if (previous && from <= previous.to) previous.to = Math.max(previous.to, to);
      else ranges.push({ from, to });
    }
    return ranges;
  }

  function referenceGapTarget(view, at, y) {
    const { doc } = view.state;
    const line = doc.lineAt(at);
    const blank = line.length === 0 ? line : line.from === at && line.number > 1 ? doc.line(line.number - 1) : null;
    if (!blank || blank.length || blank.number === 1 || blank.number === doc.lines
      || !doc.line(blank.number - 1).text.trim() || !doc.line(blank.number + 1).text.trim()) return { at, y };
    const rect = referenceRowRect(view, blank.from, 1);
    return { at: blank.from, y: rect ? (rect.top + rect.bottom) / 2 : y };
  }

  function referenceDropBoundary(view, y, tree, blocks) {
    const { doc } = view.state;
    const hit = referenceElementAtHeight(view.contentDOM, y);
    if (!hit || hit.classList.contains('cm-gap')) return null;
    const line = doc.lineAt(view.posAtDOM(hit, 0));
    let { from, to } = line;
    const node = tree.topNode.childAfter(from);
    if (node && node.from <= to && node.name !== 'Paragraph') {
      from = doc.lineAt(Math.min(from, node.from)).from;
      to = doc.lineAt(Math.max(to, node.to)).to;
    }
    // A projected table or formula can span several Markdown nodes.
    const block = referenceRangeAt(blocks, from);
    if (block && block.from <= to) {
      from = doc.lineAt(Math.min(from, block.from)).from;
      to = doc.lineAt(Math.max(to, block.to)).to;
    }
    const rect = hit.getBoundingClientRect();
    const top = from === line.from ? rect.top : referenceRowRect(view, from, 1)?.top;
    const bottom = to === line.to ? rect.bottom : referenceRowRect(view, to, -1)?.bottom;
    if (top == null && bottom == null) return null;
    if (bottom == null || top != null && y < (top + bottom) / 2) return referenceGapTarget(view, from, top);
    return referenceGapTarget(view, Math.min(to + 1, doc.length), bottom);
  }

  function referenceOriginRange(doc, spec) {
    let first = doc.lineAt(spec.from).number, last = doc.lineAt(spec.to).number;
    while (first > 1 && !doc.line(first - 1).text.trim()) first--;
    while (last < doc.lines && !doc.line(last + 1).text.trim()) last++;
    return { from: doc.line(first).from, to: Math.min(doc.line(last).to + 1, doc.length) };
  }

  function referenceDropProtection(doc, tree, metadata, hasComments, hasMath) {
    const protectedBlocks = metadata ? [metadata] : [];
    tree.iterate({ enter(node) {
      if (!/^(?:FencedCode|CodeBlock|IndentedCode|HTMLBlock|InlineCode)$/.test(node.name)) return;
      protectedBlocks.push({ from: node.from, to: node.to });
      return false;
    } });
    const end = Math.min(tree.length, doc.length);
    const comments = hasComments ? scanSourceComments(doc, 0, end, protectedBlocks) : [];
    const math = hasMath ? referenceMathRanges(doc, protectedBlocks.concat(comments), 0, end) : [];
    return { comments, math };
  }

  function referenceMoveChanges(state, spec, cut, at) {
    const { doc } = state;
    const before = doc.sliceString(Math.max(0, at - 2), at);
    const after = doc.sliceString(at, Math.min(at + 2, doc.length));
    const leading = at === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const trailing = at === doc.length ? (before.endsWith('\n') ? '\n' : '')
      : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    // The old neighbors may have relied on the fence to separate their paragraphs.
    const gap = spec.from > 0 && cut.to < doc.length
      && doc.lineAt(spec.from - 1).text.trim() && doc.lineAt(cut.to).text.trim() ? '\n' : '';
    const changes = state.changes([
      { from: cut.from, to: cut.to, insert: gap },
      { from: at, insert: leading + doc.sliceString(spec.from, spec.to) + trailing },
    ]);
    const position = changes.mapPos(at, -1) + leading.length;
    // An unfinished fence, comment or math block can consume a seemingly valid drop.
    const database = spec.kind === 'database';
    const pattern = database ? databaseOpener : attachmentOpeners[spec.kind];
    const id = database ? spec.databaseId : spec.embedId;
    if (referenceBlockPositions(changes.apply(doc).toString(), null, pattern).get(position)?.id !== id) return null;
    return { changes, position };
  }

  function exitEmptyQuoteMarkup(view) {
    if (!view || !view.state || view.state.selection.ranges.length !== 1) return false;
    const range = view.state.selection.main;
    if (!range.empty) return false;
    const line = view.state.doc.lineAt(range.head);
    const text = line.text;
    const match = /^([ \t]{0,3})((?:>[ \t]*)+)$/.exec(text);
    if (!match || text.slice(range.head - line.from).trim()) return false;
    const markerStart = match[1].length;
    const finalMarker = text.lastIndexOf('>');
    if (finalMarker < markerStart) return false;
    const replacement = finalMarker === markerStart
      ? ''
      : text.slice(0, finalMarker).replace(/[ \t]*$/, ' ');
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: replacement },
      selection: EditorSelection.cursor(line.from + replacement.length),
      userEvent: 'input',
    });
    return true;
  }

  function linkAt(state, position) {
    const line = state.doc.lineAt(position);
    const wiki = /\[\[([^\]\n]+)\]\]/g;
    let match;
    while ((match = wiki.exec(line.text))) {
      const from = line.from + match.index;
      const to = from + match[0].length;
      if (position >= from && position <= to) return { kind: 'wiki', target: match[1], from, to };
    }
    const tokens = window.MarkdownMini.noteSyntax.inline(line.text, noteSyntaxContext(state), line.from);
    const token = tokens.find(item => (item.kind === 'link' || item.kind === 'autolink') && line.from + item.from <= position && line.from + item.to >= position);
    const allowed = link => {
      if (!/^file:/i.test(link.target)) return link;
      const guards = lineProtectedRanges(state, line.from, line.to).filter(range => range.kind !== 'URL'
        && !(range.kind === 'HTMLTag' && /^<file:/i.test(state.doc.sliceString(range.from, range.to))));
      if (insideRange(guards, link.from, link.to) || documentFrontmatter(state.doc)?.to > link.from
          || insideRange(scanSourceComments(state.doc, line.from, line.to, guards), link.from, link.to)
          || scanBlockSpecs(state, line.from, line.to).some(spec => spec.kind === 'math' && spec.from < link.to && spec.to > link.from)) return null;
      return link;
    };
    if (token) return allowed({ kind: 'url', target: token.target, from: line.from + token.from, to: line.from + token.to });
    let node = syntaxTree(state).resolveInner(position, 1);
    while (node && !/^(?:Link|Autolink)$/.test(node.name)) node = node.parent;
    if (node) {
      const url = node.getChild('URL');
      if (url) return allowed({ kind: 'url', target: normalizedImageTarget(state.doc.sliceString(url.from, url.to)), from: node.from, to: node.to });
    }
    return null;
  }

  function linkInsertionAllowed(state) {
    if (state.readOnly || state.selection.ranges.length !== 1) return false;
    const { from, to } = state.selection.main, line = state.doc.lineAt(from);
    if (to > line.to || documentFrontmatter(state.doc)?.to > from) return false;
    const overlaps = (start, end) => start < Math.max(from + 1, to) && end > from;
    const guards = lineProtectedRanges(state, line.from, line.to);
    if (guards.some(range => overlaps(range.from, range.to))
        || scanSourceComments(state.doc, line.from, line.to, guards.filter(range => /Code/.test(range.kind)))
          .some(range => overlaps(range.from, range.to))
        || scanBlockSpecs(state, line.from, line.to).some(spec => spec.kind === 'math' && overlaps(spec.from, spec.to))
        || window.MarkdownMini.mathRanges(line.text).some(range => overlaps(line.from + range.from, line.from + range.to))) return false;
    const context = noteSyntaxContext(state);
    if (context.definitions.some(entry => entry.from <= from && entry.to >= from)) return false;
    const link = linkAt(state, from);
    if (link && overlaps(link.from, link.to)) return false;
    return !window.MarkdownMini.noteSyntax.inline(line.text, context, line.from)
      .some(token => /^(?:link|autolink)$/.test(token.kind) && overlaps(line.from + token.from, line.from + token.to));
  }

  function mountLinkFields(dialog, editor, context, { text, internal, isCurrent, close }) {
    const field = (label, name) => {
      const wrapper = document.createElement('label'), input = document.createElement('input');
      wrapper.className = 'note-modal-field';
      input.type = 'text'; input.dataset.noteLinkField = name; input.autocomplete = 'off';
      wrapper.append(label, input); dialog.append(wrapper);
      return input;
    };
    const address = field(text('地址或本机路径', 'Address or local path'), 'address');
    address.spellcheck = false;
    const display = field(text('显示文字（可选）', 'Display text (optional)'), 'display');
    display.value = context.doc.sliceString(context.selection.main.from, context.selection.main.to).trim();
    const error = document.createElement('p'), actions = document.createElement('footer');
    error.className = 'note-link-error'; error.hidden = true; error.setAttribute('role', 'alert');
    actions.className = 'note-modal-actions';
    const cancel = document.createElement('button'), insert = document.createElement('button');
    cancel.type = insert.type = 'button';
    cancel.textContent = text('取消', 'Cancel'); insert.textContent = text('插入', 'Insert');
    insert.dataset.noteLinkAction = 'insert';
    cancel.onclick = () => close(false);
    const submit = () => {
      if (!isCurrent() || !editor.queryCommand('insert:link', context).enabled) { close(false); return; }
      const failure = editor.insertInlineLink(context, address.value, display.value, internal);
      if (!failure) { close(true); editor.focus(); return; }
      const messages = {
        address: internal
          ? text('请输入网页地址、本机绝对路径、笔记路径或标题锚点。', 'Enter a web address, local path, note path, or heading anchor.')
          : text('请输入网页地址或本机绝对路径。', 'Enter a web address or an absolute local path.'),
        selection: text('无法在当前位置插入链接。', 'A link cannot be inserted at this position.'),
      };
      error.textContent = messages[failure]; error.hidden = false;
      if (failure === 'address') { address.setAttribute('aria-invalid', 'true'); address.focus(); }
    };
    insert.onclick = submit;
    for (const input of [address, display]) input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault(); submit();
    });
    address.addEventListener('input', () => { address.removeAttribute('aria-invalid'); error.hidden = true; });
    actions.append(cancel, insert); dialog.append(error, actions);
    return address;
  }

  function create(host, options) {
    if (host && !host.nodeType && !options) { options = host; host = options.host; }
    options = options || {};
    if (!host) throw new Error('Live Preview host is required');
    let currentPath = String(options.notePath || '');
    let canvasHistoryPresent = /\.canvas/i.test(options.value || '');
    let suppressChanges = false;
    let documentSetSeq = 0;
    const imageInsertions = new Set();
    const databaseInsertions = new Set();
    let cancelReferenceMove = null, refreshReferenceMove = null;
    let scrollRestoreSeq = 0;
    let destroyed = false;
    let highlightActive = true;
    const highlightInputs = new Set();
    const highlightLifecycle = { register: input => highlightInputs.add(input), unregister: input => highlightInputs.delete(input) };
    let pendingSourceMode = null;
    let pendingShortcutBindings = null;
    let pendingSelectionMatchHighlight = null;
    let selectionMatchHighlightWait = false;
    let pendingDocumentState = null;
    let pendingDocumentWait = false;
    let mediaBodyTarget = null;
    let sourceMode = !!options.sourceMode;
    let selectionMatchHighlight = options.selectionMatchHighlight === true;
    let documentNoteSyntax = emptyNoteSyntax;
    let noteSyntaxRevision = 0, tableSyntaxRevision = 0;
    let pastePlain = false;
    let serializedDoc = null, serializedValue = '';
    let quizRememberedDocument = null, quizRememberedPath = '';
    function serializedDocument(doc) {
      if (serializedDoc !== doc) { serializedDoc = doc; serializedValue = doc.toString(); }
      return serializedValue;
    }
    function rememberQuizDocument() {
      if (quizSession && (quizRememberedDocument !== view.state.doc || quizRememberedPath !== currentPath)) {
        quizSession.rememberDocument(currentPath, serializedDocument(view.state.doc));
        quizRememberedDocument = view.state.doc; quizRememberedPath = currentPath;
      }
    }
    const coordinator = { epoch: 1, field: null, folds: new Map(), foldPositions: new Map(), records: [],
      layout: createBlockLayoutMemory(!!host.closest('.note-workspace')), spec() { return null; } };
    // A pointer leaving display math owns one short-lived scroll target. Use
    // CM's scroll effect in the selection transaction, before its normal top
    // anchor compensation, and again only when that projection finishes math.
    let mathPointerScroll = null;
    const mathPointerSelectionEffect = StateEffect.define();
    const mathPointerScrollTargets = new WeakMap();
    const mathPointerEvents = ['pointerdown', 'wheel', 'touchstart', 'keydown', 'beforeinput', 'blur', 'pagehide'];
    function cancelMathPointerScroll() {
      if (!mathPointerScroll) return;
      mathPointerScroll = null;
      for (const name of mathPointerEvents) window.removeEventListener(name, cancelMathPointerScroll, true);
      window.removeEventListener('pointermove', moveMathPointerScroll, true);
      window.removeEventListener('canvasdesktop:visibility', mathPointerVisibility);
      document.removeEventListener('visibilitychange', mathPointerVisibility);
      document.removeEventListener('relatum:start-workspacechange', mathPointerVisibility);
      view.scrollDOM.removeEventListener('scroll', scrollMathPointerScroll);
    }
    function currentMathPointerScroll(control) {
      return !!control && control === mathPointerScroll && !destroyed && !sourceMode && control.doc === view.state.doc
        && control.path === currentPath && control.epoch === coordinator.epoch && !inputPending()
        && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
        && view.dom.isConnected && !view.dom.closest('[hidden]');
    }
    function mathPointerVisibility(event) {
      if (event.type === 'relatum:start-workspacechange' && event.detail.workspace !== 'notes'
          || !currentMathPointerScroll(mathPointerScroll)) cancelMathPointerScroll();
    }
    function moveMathPointerScroll(event) {
      const control = mathPointerScroll;
      if (control && event.buttons & 1 && Math.hypot(event.clientX - control.x, event.clientY - control.y) > 3) cancelMathPointerScroll();
    }
    function scrollMathPointerScroll() {
      const control = mathPointerScroll;
      if (control?.applied && Math.abs(view.scrollDOM.scrollTop - control.expectedTop) > 1) cancelMathPointerScroll();
    }
    function mathPointerScrollEffect(control, range) {
      const effect = EditorView.scrollIntoView(range, { y: 'start', yMargin: control.offset });
      mathPointerScrollTargets.set(effect.value, control);
      return effect;
    }
    function rememberMathPointerScroll(event, view) {
      cancelMathPointerScroll();
      if (sourceMode || inputPending() || event.button !== 0 || event.detail !== 1
          || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey
          || !event.target.closest('.cm-line') || event.target.closest('.note-live-inline-math, .note-live-rich-block')) return;
      const blocks = view.state.field(coordinator.field, false);
      let spec;
      if (blocks) for (const id of blocks.activeIds) {
        const item = blocks.byId.get(id);
        if (item?.kind === 'math') { spec = item; break; }
      }
      if (!spec) return;
      const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (position == null || position >= spec.from && position <= spec.to) return;
      const rect = view.coordsAtPos(position);
      if (!rect) return;
      mathPointerScroll = { doc: view.state.doc, path: currentPath, epoch: coordinator.epoch, id: spec.id,
        position, offset: rect.top - view.scrollDOM.getBoundingClientRect().top,
        x: event.clientX, y: event.clientY, tasks: 0, accepted: false, finished: false, applied: false };
      for (const name of mathPointerEvents) window.addEventListener(name, cancelMathPointerScroll, { capture: true, passive: true });
      window.addEventListener('pointermove', moveMathPointerScroll, { capture: true, passive: true });
      window.addEventListener('canvasdesktop:visibility', mathPointerVisibility);
      document.addEventListener('visibilitychange', mathPointerVisibility);
      document.addEventListener('relatum:start-workspacechange', mathPointerVisibility);
      view.scrollDOM.addEventListener('scroll', scrollMathPointerScroll, { passive: true });
    }
    coordinator.mathProjectionTask = spec => {
      const control = mathPointerScroll;
      if (!control || spec.id !== control.id || !currentMathPointerScroll(control)) return null;
      control.tasks++; control.finished = false;
      return () => {
        control.tasks--;
        if (!currentMathPointerScroll(control)) { if (mathPointerScroll === control) cancelMathPointerScroll(); return; }
        if (!control.accepted) return;
        control.finished = !control.tasks;
        view.dispatch({ effects: mathPointerScrollEffect(control, view.state.selection.main) });
      };
    };
    const imageTextSizer = createImageTextSizer();
    const safeOptions = Object.assign({
      imageUrl(notePath, target, syntax) {
        return '/api/note-asset?note=' + encodeURIComponent(notePath || '') + '&src=' + encodeURIComponent(target || '') + '&syntax=' + encodeURIComponent(syntax || 'markdown');
      },
      onDocChanged() {}, onSaveRequest() {}, onOpenWiki() {}, onOpenExternal() {}, onOpenLocalFile() {}, onOpenTag() {}, onImageFiles() {},
      onImageSelectionChange() {}, onImageTextDefaultsChange() {}, onImagePreview() {}, onContextMenu() {}, onCommandContextChanged() {},
      clipboardText(text) { return text; },
      imageTextDefaults: { size: 'md', color: 'white' },
    }, options);
    safeOptions.onMoveDatabaseBlock = (event, id, path, canMove) => startReferenceMove(event, id, path, 'database', canMove);
    safeOptions.onMoveAttachmentEmbed = startReferenceMove;
    safeOptions.onRemoveAttachmentEmbed = removeAttachmentEmbed;
    safeOptions.onResizeAttachmentEmbed = prepareAttachmentEmbedResize;
    let imagePreviewPointer = null;
    const inputSession = {
      phase: 'idle',
      dirty: false,
      frame: 0,
      sequence: 0,
      stableFrames: 0,
      waiters: [],
      committedDoc: null,
      committedAnchor: 0,
      committedHead: 0,
      committedScrollTop: 0,
      pending() { return this.phase !== 'idle'; },
      capture(view) {
        if (!view || this.pending()) return;
        const main = view.state.selection.main;
        this.committedDoc = view.state.doc;
        this.committedAnchor = main.anchor;
        this.committedHead = main.head;
        this.committedScrollTop = view.scrollDOM.scrollTop;
      },
      begin(view) {
        const carriedDirty = this.pending() && this.dirty;
        this.cancelFinish();
        if (this.phase === 'idle') this.capture(view);
        this.phase = 'composing';
        this.dirty = carriedDirty;
        this.stableFrames = 0;
        host.dataset.inputPhase = this.phase;
        host.classList.add('is-composing');
      },
      changed() { if (this.pending()) this.dirty = true; },
      cancelFinish() {
        this.sequence += 1;
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
      },
      end(view) {
        if (this.phase === 'idle') return;
        this.cancelFinish();
        this.phase = 'settling';
        this.stableFrames = 0;
        host.dataset.inputPhase = this.phase;
        const sequence = this.sequence;
        const settle = () => {
          this.frame = 0;
          if (destroyed || sequence !== this.sequence || !view.dom.isConnected) return;
          if (view.compositionStarted || view.composing) {
            this.stableFrames = 0;
            this.frame = requestAnimationFrame(settle);
            return;
          }
          // Chromium may flush the final DOM mutation in a microtask after
          // compositionend. Require two quiet animation frames before Relatum
          // is allowed to rebuild projections or expose the value to saving.
          if (this.stableFrames < 1) {
            this.stableFrames += 1;
            this.frame = requestAnimationFrame(settle);
            return;
          }
          this.finish(view);
        };
        this.frame = requestAnimationFrame(settle);
      },
      finish(view) {
        const changed = this.dirty;
        this.cancelFinish();
        this.phase = 'idle';
        this.dirty = false;
        this.stableFrames = 0;
        delete host.dataset.inputPhase;
        host.classList.remove('is-composing');
        this.capture(view);
        const ranges = (view.visibleRanges && view.visibleRanges.length ? view.visibleRanges : [view.viewport])
          .map((range) => ({ from: range.from, to: range.to }));
        view.dispatch({ effects: [inputReconcileEffect.of(ranges), focusEffect.of(view.hasFocus)] });
        if (changed) notifyDocChanged(view);
        if (pendingSourceMode !== null) {
          const next = pendingSourceMode;
          pendingSourceMode = null;
          setSourceMode(next);
        }
        if (pendingShortcutBindings !== null) {
          const next = pendingShortcutBindings;
          pendingShortcutBindings = null;
          setShortcutBindings(next);
        }
        const waiters = this.waiters.splice(0);
        waiters.forEach((resolve) => resolve(true));
      },
      reset(view) {
        this.cancelFinish();
        this.phase = 'idle';
        this.dirty = false;
        this.stableFrames = 0;
        delete host.dataset.inputPhase;
        host.classList.remove('is-composing');
        this.capture(view);
        const waiters = this.waiters.splice(0);
        waiters.forEach((resolve) => resolve(false));
      },
      whenSettled() {
        return this.pending() ? new Promise((resolve) => this.waiters.push(resolve)) : Promise.resolve(true);
      },
      snapshot(view) {
        if (!this.pending()) this.capture(view);
        const doc = this.committedDoc || view.state.doc;
        return {
          value: serializedDocument(doc),
          anchor: this.committedAnchor,
          head: this.committedHead,
          scrollTop: this.pending() ? this.committedScrollTop : view.scrollDOM.scrollTop,
        };
      },
      destroy() {
        this.cancelFinish();
        this.phase = 'idle';
        const waiters = this.waiters.splice(0);
        waiters.forEach((resolve) => resolve(false));
      },
    };
    const requestedImageTextDefaults = safeOptions.imageTextDefaults || {};
    const imageTextSizes = ['sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'];
    const imageTextColors = ['black', 'white', 'yellow', 'orange', 'red', 'purple', 'blue', 'cyan', 'green', 'gray'];
    const imageTextController = {
      active: false,
      armed: false,
      armedFrom: '',
      available: false,
      selectedId: '',
      activeRange: null,
      pendingRange: null,
      adapter: null,
      draftActive: false,
      draftWaiters: [],
      switchFrame: 0,
      selectionRestoreFrame: 0,
      uiSuppressed: false,
      defaults: {
        size: imageTextSizes.includes(requestedImageTextDefaults.size) ? requestedImageTextDefaults.size : 'md',
        color: imageTextColors.includes(requestedImageTextDefaults.color) ? requestedImageTextDefaults.color : 'white',
      },
      persistDefaults() {
        safeOptions.onImageTextDefaultsChange({ size: this.defaults.size, color: this.defaults.color });
      },
      beginDraft() { this.draftActive = true; },
      endDraft() {
        this.draftActive = false;
        // A committed draft may immediately hand off to another box. Saving
        // waits for that new session as well, not the gap between the two.
        queueMicrotask(() => {
          if (this.draftActive || this.switchFrame) return;
          const waiters = this.draftWaiters.splice(0);
          waiters.forEach((resolve) => resolve(true));
        });
      },
      whenSettled() {
        return this.draftActive || this.switchFrame ? new Promise((resolve) => this.draftWaiters.push(resolve)) : Promise.resolve(true);
      },
      openEditor(text) {
        if (!this.active || !this.selectedId || !this.adapter || this.draftActive) return null;
        if (this.switchFrame) cancelAnimationFrame(this.switchFrame);
        this.switchFrame = 0;
        const editor = this.adapter.command('edit');
        if (editor && typeof text === 'string') {
          editor.setRangeText(text.slice(0, Math.max(0, 1000 - editor.value.length)), editor.value.length, editor.value.length, 'end');
          editor.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return editor;
      },
      switchTo(id, gesture) {
        const from = this.activeRange && this.activeRange.from;
        this.select(id);
        const apply = () => {
          this.switchFrame = 0;
          if (!this.active || !this.activeRange || this.activeRange.from !== from || !this.adapter) {
            this.endDraft();
            return;
          }
          this.select(id);
          if (gesture && gesture.moved) {
            this.command('move', { dx: gesture.dx, dy: gesture.dy });
            view.focus();
          } else this.openEditor();
          if (!this.draftActive) this.endDraft();
        };
        if (this.switchFrame) cancelAnimationFrame(this.switchFrame);
        // Native composition and CodeMirror may restore focus after the old
        // textarea is removed. Open the next host after those callbacks finish.
        this.switchFrame = requestAnimationFrame(apply);
      },
      notify() {
        const visibleActive = this.active && !this.uiSuppressed;
        const selected = this.adapter && this.selectedId
          ? Array.from(this.adapter.frame.querySelectorAll('[data-image-text-id]'))
            .find((candidate) => candidate.dataset.imageTextId === this.selectedId) : null;
        const notification = {
          available: !!this.available,
          active: !!visibleActive,
          armed: !!this.armed,
          selectedId: this.selectedId,
          size: selected ? selected.dataset.imageTextSize : this.defaults.size,
          color: selected ? selected.dataset.imageTextColor : this.defaults.color,
          canDelete: !!selected,
          hasText: !!(this.adapter && this.adapter.frame.querySelector('[data-image-text-id]')),
        };
        if (this.lastNotification && Object.keys(notification).every(key => notification[key] === this.lastNotification[key])) return;
        this.lastNotification = notification;
        safeOptions.onImageSelectionChange(notification);
      },
      render() {
        const visibleActive = this.active && !this.uiSuppressed;
        host.classList.toggle('is-image-text-mode', visibleActive);
        if (this.adapter) this.adapter.setMode(visibleActive, this.armed, this.selectedId);
        this.notify();
      },
      suppressDraftUi() {
        if (!this.active || this.uiSuppressed) return;
        this.uiSuppressed = true;
        this.render();
      },
      register(adapter) {
        this.adapter = adapter;
        adapter.setMode(this.active && !this.uiSuppressed, this.armed, this.selectedId);
        this.notify();
        return () => { if (this.adapter === adapter) this.adapter = null; };
      },
      prepareRange(from, to, selectedId) {
        this.pendingRange = { from, to };
        this.activeRange = { from, to };
        this.selectedId = selectedId || '';
      },
      cancelSelectionRestore() {
        if (this.selectionRestoreFrame) cancelAnimationFrame(this.selectionRestoreFrame);
        this.selectionRestoreFrame = 0;
      },
      validActiveRange(view) {
        if (!this.activeRange || this.activeRange.from < 0 || this.activeRange.to > view.state.doc.length) return null;
        const line = view.state.doc.lineAt(this.activeRange.from);
        if (line.from !== this.activeRange.from || line.to !== this.activeRange.to) return null;
        const parsed = parseStandaloneImage(line.text);
        return parsed && !isRemoteTarget(parsed.target) && parsed.imageTextEditable !== false
          ? { from: line.from, to: line.to } : null;
      },
      restoreActiveSelection(view) {
        if (this.selectionRestoreFrame || !this.active) return;
        this.selectionRestoreFrame = requestAnimationFrame(() => {
          this.selectionRestoreFrame = 0;
          if (!this.active) return;
          const pinned = this.validActiveRange(view);
          if (!pinned) { this.setActive(false); return; }
          const current = exactSelectedImageRange(view.state);
          if (current && current.from === pinned.from && current.to === pinned.to) return;
          view.dispatch({ selection: EditorSelection.range(pinned.from, pinned.to) });
        });
      },
      syncSelection(view) {
        const range = !sourceMode ? exactSelectedImageRange(view.state) : null;
        let available = false;
        if (range) {
          const line = view.state.doc.lineAt(range.from);
          const parsed = range.from === line.from && range.to === line.to ? parseStandaloneImage(line.text) : null;
          available = !!(parsed && !isRemoteTarget(parsed.target) && parsed.imageTextEditable !== false);
        }
        this.available = available;
        if (this.pendingRange && range && range.from === this.pendingRange.from && range.to === this.pendingRange.to) {
          this.activeRange = { from: range.from, to: range.to };
          this.pendingRange = null;
        } else if (this.active && (!range || !this.activeRange
                   || range.from !== this.activeRange.from || range.to !== this.activeRange.to)) {
          const pinned = this.validActiveRange(view);
          if (!pinned) { this.setActive(false); return; }
          // Opening the image tools pins their image. Focus changes and rich
          // block redraws may transiently collapse the CodeMirror selection;
          // those internal updates must not masquerade as an outside click.
          this.available = true;
          this.restoreActiveSelection(view);
          this.notify();
          return;
        }
        if (!available && this.active) { this.setActive(false); return; }
        this.notify();
      },
      setActive(value, targetView) {
        const next = !!value && this.available;
        const modeChanged = next !== this.active;
        this.uiSuppressed = false;
        if (next && targetView) {
          const range = exactSelectedImageRange(targetView.state);
          this.activeRange = range ? { from: range.from, to: range.to } : null;
        }
        if (!next) {
          if (this.switchFrame) cancelAnimationFrame(this.switchFrame);
          this.switchFrame = 0;
          this.cancelSelectionRestore();
          if (this.adapter) this.adapter.cancelDraft();
          this.armed = false; this.armedFrom = ''; this.selectedId = ''; this.activeRange = null; this.pendingRange = null;
          if (!this.draftActive) this.endDraft();
        }
        this.active = next;
        this.render();
        // A mode change may occur inside an editor update listener. Refresh the
        // projection after that update, without altering the document/history.
        if (modeChanged) requestAnimationFrame(() => {
          if (!destroyed && !sourceMode && view.dom.isConnected) {
            runWhenInputSettled(view, () => {
              if (!destroyed && !sourceMode) view.dispatch({ effects: imageTextProjectionEffect.of(null) });
            });
          }
        });
        return this.active;
      },
      select(id) {
        this.selectedId = id || '';
        this.armed = false;
        this.render();
      },
      arm() {
        if (!this.active) return;
        this.armedFrom = this.selectedId;
        this.selectedId = '';
        this.armed = true;
        this.render();
      },
      disarm(restore) {
        if (!this.armed) return;
        this.armed = false;
        if (restore && this.armedFrom) this.selectedId = this.armedFrom;
        this.armedFrom = '';
        this.render();
      },
      // The add-text entry is a toggle: a second click cancels the pending
      // placement and brings back the box that was selected before arming.
      toggleArm() {
        if (!this.active) return false;
        if (this.armed) this.disarm(true); else this.arm();
        return true;
      },
      command(name, value) {
        if (!this.active) return false;
        if (name === 'size' && !imageTextSizes.includes(value)) return false;
        if (name === 'color' && !imageTextColors.includes(value)) return false;
        if ((name === 'size' || name === 'color') && !this.selectedId) {
          if (name === 'size' && imageTextSizes.includes(value)) this.defaults.size = value;
          if (name === 'color' && imageTextColors.includes(value)) this.defaults.color = value;
          this.persistDefaults();
          this.render();
          return true;
        }
        if (!this.adapter) return false;
        this.adapter.command(name, value);
        if (name === 'size' && imageTextSizes.includes(value)) this.defaults.size = value;
        if (name === 'color' && imageTextColors.includes(value)) this.defaults.color = value;
        if (name === 'size' || name === 'color') this.persistDefaults();
        return true;
      },
    };
    safeOptions.imageTextController = imageTextController;
    safeOptions.imageTextSizer = imageTextSizer;
    safeOptions.coordinator = coordinator;
    coordinator.onCardsLink = target => safeOptions.onOpenExternal(normalizedImageTarget(target));
    safeOptions.decorateBlock = decorateNestedCalloutWidget;
    safeOptions.renderTableCell = (value) => safeIsolatedResult(window.MarkdownTable.serialize({ header: [value], rows: [], align: [''] }),
      { noteContext: documentNoteSyntax, noteFootnoteBody: true });
    safeOptions.renderTableClipboard = (source) => {
      const template = document.createElement('template');
      template.innerHTML = safeIsolatedResult(source, { noteContext: documentNoteSyntax, noteFootnoteBody: true }).html;
      return template.content.querySelector('table')?.outerHTML || '';
    };
    safeOptions.releaseTableCell = releaseImageFailures;
    safeOptions.prepareTableCell = (surface, content, result, source) => {
      const jump = event => {
        const link = event.target.closest('[data-note-jump]'); if (!link) return;
        if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault(); event.stopPropagation();
        if (event.type !== 'mousedown' && event.type !== 'pointerdown' && surface.current()) {
          const definition = documentNoteSyntax.footnotes.get(link.dataset.noteFootnoteKey);
          jumpNotePosition(surface.view, definition ? definition.contentFrom : Number(link.dataset.noteJump));
        }
      };
      content.addEventListener('pointerdown', jump); content.addEventListener('mousedown', jump); content.addEventListener('click', jump); content.addEventListener('keydown', jump);
      content.querySelectorAll('[data-note-image]').forEach((image) => {
        prepareLocalImage(image, image.closest('.md-local-image'), safeOptions.imageUrl(currentPath, image.dataset.noteImage || '', image.dataset.noteImageSyntax),
          image.dataset.noteImage, () => surface.current() && content.isConnected && content.dataset.source === source);
      });
      if (!result.features || !result.features.math) return;
      const current = () => surface.current() && content.isConnected && content.dataset.source === source;
      Promise.resolve().then(async () => {
        await whenInputSettled();
        if (!await typesetMath(content, current)) return;
        await whenInputSettled();
        if (current()) surface.view.requestMeasure();
      }).catch(() => { if (current()) content.classList.add('is-failed'); });
    };
    const tableController = window.RelatumNoteTableEditor
      ? window.RelatumNoteTableEditor.createController(safeOptions) : null;
    safeOptions.tableController = tableController;
    safeOptions.createMediaImage = (owner, parent, path, resolve, maxWidth, onWidth) => {
      const range = resolve();
      return range ? createInteractiveImage(owner, parent, range.parsed, path, Object.assign({}, safeOptions, { mediaImageMaxWidth: maxWidth, mediaImageWidthPreview: onWidth, mediaImageInputPending: inputPending }), resolve, true) : null;
    };
    safeOptions.mediaImageRange = currentImageRange;
    safeOptions.mediaEditing = active => host.classList.toggle('has-media-input', active);
    safeOptions.releaseMediaBody = root => { try { window.MathJax?.typesetClear?.([root]); } catch (_) {} releaseImageFailures(root); };
    safeOptions.typesetMedia = typesetMath;
    safeOptions.mediaForeground = () => highlightActive && !destroyed && noteRenderForeground(view);
    safeOptions.whenMediaInputSettled = whenInputSettled;
    safeOptions.onWikiLink = safeOptions.onOpenWiki;
    // The shared measurement pass already batches work, checks lifecycle and
    // invalidates the height map when the measured size/content really changes.
    safeOptions.mediaLayout = () => coordinator.layout.schedule();
    safeOptions.mediaReconcile = () => inputReconcileEffect.of([]);
    safeOptions.mediaCommandContext = () => commandContext();
    safeOptions.mediaBodyExtensions = surface => {
      const empty = StateField.define({ create: () => ({ specs: [], activeIds: new Set() }), update: value => value });
      let literalDoc, literalLines;
      const nested = Object.assign({}, safeOptions, { mediaBody: true, coordinator: { epoch: 1, records: [], field: empty }, mediaLiteralLines(doc) {
        if (literalDoc !== doc) { literalDoc = doc; literalLines = window.MarkdownMini.mediaLiteralLines(doc.toString()); }
        return literalLines;
      } });
      return [empty, createInlinePlugin(empty, () => currentPath, nested),
        createHighlightExtension({ ...highlightLifecycle, pending: () => surface.pending(), active: () => highlightActive && !destroyed }),
        safeOptions.createLinkCompletionExtension?.(() => surface.pending(), () => surface.whenSettled()) || []];
    };
    safeOptions.mediaCommand = (input, name) => {
      if (name.startsWith('highlight-color:')) return applyHighlightColor(input, name.slice(16));
      if (name.startsWith('paragraph:')) return paragraphCommand(input, name.slice(10));
      if (INLINE_FORMATS[name]) return toggleInlineFormat(input, name);
      return false;
    };
    safeOptions.onMediaShortcut = (event, input) => {
      const binding = shortcutRegistry ? shortcutRegistry.bindingFromEvent(event) : [(event.ctrlKey || event.metaKey) && 'Mod', event.altKey && 'Alt', event.shiftKey && 'Shift', event.key.length === 1 ? event.key.toLowerCase() : event.key].filter(Boolean).join('-');
      const name = Object.keys(INLINE_FORMATS).find(name => (currentShortcutBindings[name] || []).includes(binding));
      if (!name) return inactiveDefaultShortcutBindings().includes(binding);
      event.preventDefault(); return safeOptions.mediaCommand(input, name);
    };
    safeOptions.onMediaLink = (event, input) => {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
      const position = input.posAtCoords({ x: event.clientX, y: event.clientY }), link = position == null ? null : linkAt(input.state, position);
      if (!link) return false;
      event.preventDefault();
      if (link.kind === 'wiki') safeOptions.onOpenWiki(link.target, { reuseActiveTab: false });
      else if (!isDangerousTarget(link.target)) safeOptions.onOpenExternal(normalizedImageTarget(link.target));
      return true;
    };
    const mediaController = window.RelatumNoteMedia?.createController(safeOptions);
    safeOptions.mediaController = mediaController;
    coordinator.mediaController = mediaController;
    safeOptions.mediaBodyBoundary = (id, side) => {
      mediaController?.close(); const spec = coordinator.spec(view, id); if (!spec) return;
      const doc = view.state.doc; let position, changes;
      if (side === 'before') {
        if (!spec.from) { changes = { from: 0, insert: '\n\n' }; position = 0; } else position = doc.lineAt(spec.from - 1).from;
      } else if (spec.to === doc.length) { changes = { from: doc.length, insert: '\n\n' }; position = doc.length + 2; }
      else position = spec.to + 1;
      view.dispatch({ ...(changes ? { changes, userEvent: 'input.media-boundary' } : {}), selection: EditorSelection.cursor(position), scrollIntoView: true }); view.focus();
    };
    safeOptions.routeMediaBody = position => {
      const target = mediaBodyTarget = { position, path: currentPath, epoch: coordinator.epoch };
      whenInputSettled().then(() => {
        if (destroyed || sourceMode || mediaBodyTarget !== target || currentPath !== target.path || coordinator.epoch !== target.epoch || !view.dom.isConnected) return;
        mediaBodyTarget = null; mediaController?.close();
        view.dispatch({ selection: EditorSelection.cursor(clamp(target.position, 0, view.state.doc.length)) }); view.focus();
      });
    };
    // A block replacement has a visual cursor at its end even when that source
    // position is still on its last Markdown row. Body input needs a real line.
    safeOptions.onTableBodyRequest = (id, side) => {
      const run = () => {
        if (destroyed || sourceMode) return;
        const spec = tableController && tableController.spec(id);
        if (!spec) return;
        const doc = view.state.doc;
        let position, changes;
        if (spec.container?.depth) {
          const prefix = spec.container.prefix;
          const insert = side === 'after' ? '\n' + prefix + '\n' + prefix : prefix + '\n' + prefix + '\n';
          const at = side === 'after' ? spec.to : spec.from;
          changes = { from: at, insert };
          position = at + (side === 'after' ? insert.length : prefix.length);
        } else if (side === 'after') {
          const tail = doc.sliceString(spec.to);
          if (/^\n?$/.test(tail)) {
            const insert = tail ? '\n' : '\n\n';
            changes = { from: doc.length, insert }; position = doc.length + insert.length;
          } else position = spec.to + (tail.startsWith('\n\n') ? 2 : 1);
        } else {
          if (spec.from === 0) { changes = { from: 0, insert: '\n\n' }; position = 0; }
          else position = doc.lineAt(Math.max(0, spec.from - 1)).from;
        }
        view.dispatch({ ...(changes ? { changes, userEvent: 'input.table-boundary' } : {}),
          selection: EditorSelection.cursor(position), scrollIntoView: true });
        view.focus();
      };
      tableController.routeBody(run);
    };
    let mermaidOperation = 0;
    let cardsToolsSession = null, cardsToolsRequest = 0;
    function closeCardsTools() { cardsToolsRequest++; cardsToolsSession?.close(false); cardsToolsSession = null; }
    const cardsLanguage = () => {
      closeCardsTools(); host.querySelectorAll('[data-note-cards-control]').forEach(button => { button.textContent = document.documentElement.lang === 'en' ? 'Style' : '样式'; });
    };
    const cancelMermaidOperation = () => { mermaidOperation++; closeCardsTools(); };
    const mermaidVisibility = () => { if (document.hidden || document.documentElement.dataset.desktopMinimized === '1') cancelMermaidOperation(); };
    window.addEventListener('blur', cancelMermaidOperation);
    window.addEventListener('pagehide', cancelMermaidOperation);
    window.addEventListener('canvasdesktop:visibility', mermaidVisibility);
    document.addEventListener('visibilitychange', mermaidVisibility);
    document.addEventListener('relatum:start-workspacechange', cancelMermaidOperation);
    document.addEventListener('relatum:languagechange', cardsLanguage);
    function currentMermaid(id) {
      if (destroyed || sourceMode || document.hidden || document.documentElement.dataset.desktopMinimized === '1'
          || !view.dom.isConnected || host.closest('[hidden]')
          || host.closest('.note-workspace') && document.body.dataset.startWorkspace !== 'notes') return null;
      const spec = coordinator.spec(view, id);
      return editableFence(spec) ? spec : null;
    }
    function routeMermaid(id, callback) {
      const operation = ++mermaidOperation, epoch = coordinator.epoch, path = currentPath;
      const valid = () => operation === mermaidOperation && epoch === coordinator.epoch && path === currentPath;
      const run = () => { const spec = valid() && currentMermaid(id); if (spec) callback(spec, valid); };
      if (inputPending()) whenInputSettled().then(run); else run();
    }
    safeOptions.onMermaidSelect = id => routeMermaid(id, spec => {
      view.dispatch({ selection: EditorSelection.range(spec.from, spec.to), userEvent: 'select.pointer' }); view.focus();
    });
    safeOptions.onCardsTask = (id, source, index, line) => {
      const spec = currentMermaid(id);
      if (spec?.kind !== 'cards' || inputPending() || view.state.readOnly || view.state.doc.sliceString(spec.from, spec.to) !== spec.source) return;
      const container = window.MarkdownMini.noteContainerSource(spec.source);
      const opener = fenceStart(container.lines[0]);
      if (!opener || !isFenceEnd(container.lines.at(-1), opener) || fencedCodeBody(container.text) !== source) return;
      const edits = window.RelatumNoteCards.taskEdit(source, index, line);
      if (!edits) return;
      const offset = spec.from + container.offsets[line + 1];
      const changes = edits.map(edit => ({ from: offset + edit.from, to: offset + edit.to, insert: edit.insert }));
      if (changes.some((change, i) => view.state.doc.sliceString(change.from, change.to) !== edits[i].expected)) return;
      const changeSet = view.state.changes(changes);
      view.dispatch({ changes: changeSet, selection: view.state.selection.map(changeSet),
        userEvent: 'input.cards-task', annotations: CM.isolateHistory.of('full') });
    };
    safeOptions.onCardsStyle = async (id, anchor) => {
      closeCardsTools();
      const ticket = cardsToolsRequest, spec = currentMermaid(id), doc = view.state.doc, epoch = coordinator.epoch;
      if (spec?.kind !== 'cards') return;
      const current = () => ticket === cardsToolsRequest && doc === view.state.doc && epoch === coordinator.epoch && anchor.isConnected && currentMermaid(id)?.source === spec.source;
      anchor.disabled = true;
      try {
        await whenInputSettled();
        const tools = await loadCardsTools();
        if (!current()) return;
        const container = window.MarkdownMini.noteContainerSource(spec.source), source = fencedCodeBody(container.text);
        const starts = [0]; for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1)) starts.push(at + 1);
        function locate(position) {
          let low = 0, high = starts.length;
          while (low + 1 < high) { const mid = (low + high) >> 1; if (starts[mid] <= position) low = mid; else high = mid; }
          return { offset: container.offsets[low + 1] + position - starts[low], prefix: container.prefixes[low + 1] || '' };
        }
        cardsToolsSession = tools.open({ source, anchor, host: host.closest('.note-workspace, .markdown-root') || host.parentElement,
          isCurrent: current, whenSettled: whenInputSettled,
          onClose() { cardsToolsSession = null; },
          onApply(edits) {
            if (!current() || inputPending()) return false;
            const changes = edits.map(edit => { const from = locate(edit.from), to = locate(edit.to); return {
              from: spec.from + from.offset, to: spec.from + to.offset, insert: edit.insert.replace(/\n/g, '\n' + from.prefix),
            }; });
            if (spec.source.length + changes.reduce((sum, change) => sum + change.insert.length - (change.to - change.from), 0) > RICH_BLOCK_LIMIT) return false;
            if (changes.length) {
              const changeSet = view.state.changes(changes);
              view.dispatch({ changes: changeSet, selection: view.state.selection.map(changeSet), userEvent: 'input.cards-style', annotations: CM.isolateHistory.of('full') });
            }
            view.focus(); return true;
          },
        });
      } catch (_) {
        if (current()) { anchor.textContent = document.documentElement.lang === 'en' ? 'Retry style' : '重试样式'; anchor.title = document.documentElement.lang === 'en' ? 'Could not load style tools. Click to retry.' : '样式工具加载失败，点击重试。'; }
      } finally { if (anchor.isConnected) anchor.disabled = false; }
    };
    safeOptions.onMermaidEdit = (id, end = false) => routeMermaid(id, (spec, valid) => {
      // Unproject before resolving a native text caret inside the source.
      view.dispatch({ selection: EditorSelection.cursor(spec.from), effects: [focusEffect.of(true), mermaidEditEffect.of(spec.id)] }); view.focus();
      const doc = view.state.doc;
      requestAnimationFrame(() => {
        const current = valid() && view.state.doc === doc && !inputPending() && currentMermaid(id);
        if (!current) return;
        const last = view.state.doc.lineAt(Math.max(current.from, current.to - 1));
        const at = end ? view.state.doc.line(Math.max(1, last.number - 1)).to : richBlockEditPosition(current);
        view.dispatch({ selection: EditorSelection.cursor(clamp(at, current.from, current.to)), scrollIntoView: true }); view.focus();
      });
    });
    safeOptions.onMermaidBodyRequest = (id, side) => routeMermaid(id, spec => {
      const doc = view.state.doc; let position, changes;
      if (side === 'before') {
        if (!spec.from) { changes = { from: 0, insert: '\n\n' }; position = 0; }
        else position = doc.lineAt(spec.from - 1).to;
      } else if (spec.to === doc.length) { changes = { from: doc.length, insert: '\n\n' }; position = doc.length + 2; }
      else position = spec.to + 1;
      view.dispatch({ ...(changes ? { changes, userEvent: 'input.mermaid-boundary' } : {}), selection: EditorSelection.cursor(position), scrollIntoView: true }); view.focus();
    });
    function selectedMermaid(view) {
      if (sourceMode || inputPending()) return null;
      const blocks = view.state.field(blockField, false), id = blocks?.selectedMermaidIds.values().next().value;
      return id ? blocks.byId.get(id) : null;
    }
    function editSelectedMermaid(view) {
      const spec = selectedMermaid(view); if (!spec) return false;
      safeOptions.onMermaidEdit(spec.id); return true;
    }
    function finishMermaidEdit(view) {
      if (sourceMode || inputPending()) return false;
      const blocks = view.state.field(blockField, false);
      const spec = blocks?.specs.find(spec => editableFence(spec) && blocks.activeIds.has(spec.id));
      if (!spec) return false;
      safeOptions.onMermaidSelect(spec.id); return true;
    }
    function deleteSelectedMermaid(view) {
      const spec = selectedMermaid(view); if (!spec || view.state.readOnly) return false;
      cancelMermaidOperation();
      view.dispatch({ changes: { from: spec.from, to: spec.to }, selection: EditorSelection.cursor(spec.from),
        userEvent: 'delete.' + spec.kind, annotations: CM.isolateHistory.of('full'), scrollIntoView: true });
      return true;
    }
    function copySelectedMermaid(event, view, cut) {
      const spec = selectedMermaid(view); if (!spec) return false;
      event.preventDefault();
      try { if (!event.clipboardData) return true; event.clipboardData.setData('text/plain', view.state.doc.sliceString(spec.from, spec.to)); }
      catch (_) { return true; }
      if (cut) deleteSelectedMermaid(view);
      return true;
    }
    function enterMermaidBoundary(view, backward) {
      if (sourceMode || inputPending() || view.state.selection.ranges.length !== 1 || !view.state.selection.main.empty) return false;
      const head = view.state.selection.main.head, line = view.state.doc.lineAt(head), blocks = view.state.field(blockField, false);
      const spec = blocks?.specs.find(spec => editableFence(spec) && !blocks.activeIds.has(spec.id) && (backward
        ? head === spec.to || head === spec.to + 1 && head === line.from
        : head === spec.from || head === spec.from - 1 && head === line.to));
      if (!spec) return false;
      safeOptions.onMermaidEdit(spec.id, backward); return true;
    }
    function mermaidBodyBoundary(view) {
      if (sourceMode || inputPending() || view.state.selection.ranges.length !== 1 || !view.state.selection.main.empty) return null;
      const head = view.state.selection.main.head, blocks = view.state.field(blockField, false);
      const spec = blocks?.specs.find(spec => editableFence(spec) && !blocks.activeIds.has(spec.id) && (head === spec.from || head === spec.to));
      return spec ? { id: spec.id, side: head === spec.from ? 'before' : 'after' } : null;
    }
    function enterTableBoundary(view, backward) {
      return !sourceMode && !inputPending() && !!tableController?.enterBoundary(view, backward);
    }
    const notePath = () => currentPath;
    let headingFolding = safeOptions.headingFolding === true, savedHeadingFolds = [];
    let headingIndexTimer = 0, headingIndexDirty = true;
    const sectionField = StateField.define({
      create(state) { return headingProjectionState(state.doc, [], new Set(savedHeadingFolds), headingFolding, toggleHeading); },
      update(value, transaction) {
        let { sections, collapsed, enabled } = value;
        if (transaction.docChanged) {
          const map = position => transaction.changes.mapPos(position, 1);
          sections = sections.map(heading => ({ ...heading, from: map(heading.from), to: transaction.changes.mapPos(heading.to, -1),
            end: heading.end === transaction.startState.doc.length ? transaction.newDoc.length : map(heading.end),
          })).filter(heading => heading.from <= heading.to && heading.from < heading.end);
          if (collapsed.size) collapsed = new Set([...collapsed].map(map));
        }
        for (const effect of transaction.effects) {
          if (effect.is(headingSectionIndexEffect)) {
            sections = effect.value;
            if (collapsed.size) collapsed = new Set(sections.filter(heading => collapsed.has(heading.from)).map(heading => heading.from));
          } else if (effect.is(headingSectionFoldEffect)) collapsed = effect.value;
          else if (effect.is(headingSectionEnabledEffect)) enabled = effect.value;
        }
        if (sections === value.sections && collapsed === value.collapsed && enabled === value.enabled) return value;
        return headingProjectionState(transaction.newDoc, sections, collapsed, enabled, toggleHeading);
      },
    });

    function stopHeadingIndex() { clearTimeout(headingIndexTimer); headingIndexTimer = 0; }

    function queueHeadingIndex(delay = 0) {
      stopHeadingIndex();
      if (!headingIndexDirty || !headingFolding || sourceMode || !highlightActive || destroyed || inputPending()) return;
      const doc = view.state.doc;
      let scan;
      const read = () => {
        headingIndexTimer = 0;
        if (destroyed || view.state.doc !== doc || sourceMode || !highlightActive || inputPending()) return;
        scan ||= scanNoteHeadings(doc.toString());
        const deadline = performance.now() + 6;
        let step;
        do { step = scan.next(); } while (!step.done && performance.now() < deadline);
        if (!step.done) { headingIndexTimer = setTimeout(read, 0); return; }
        setHeadingIndex(headingSections(step.value, doc.length));
      };
      headingIndexTimer = setTimeout(read, delay);
    }

    function setHeadingIndex(sections) {
      stopHeadingIndex(); headingIndexDirty = false;
      view.dispatch({ effects: headingSectionIndexEffect.of(sections), annotations: Transaction.addToHistory.of(false) });
    }

    function applyHeadingFolds(collapsed, selection) {
      view.dispatch({ effects: headingSectionFoldEffect.of(collapsed), selection, annotations: Transaction.addToHistory.of(false) });
      safeOptions.onHeadingFoldsChanged?.();
    }

    function toggleHeading(editorView, position) {
      if (inputPending()) return;
      const value = editorView.state.field(sectionField), heading = value.sections.find(item => item.from === position);
      if (!heading || !value.enabled) return;
      const collapsed = new Set(value.collapsed);
      if (collapsed.delete(position)) applyHeadingFolds(collapsed);
      else {
        collapsed.add(position);
        const lineEnd = editorView.state.doc.lineAt(heading.to).to;
        const end = headingFoldEnd(editorView.state.doc, heading);
        const selection = selectionTouches(editorView.state.selection, lineEnd + 1, end)
          ? EditorSelection.cursor(end) : undefined;
        applyHeadingFolds(collapsed, selection);
      }
    }

    function revealHeadingSection(position) {
      const { sections, collapsed, enabled } = view.state.field(sectionField);
      if (!enabled || !collapsed.size) return false;
      const next = new Set(collapsed);
      for (const heading of sections) if (heading.to < position && position < heading.end) next.delete(heading.from);
      if (next.size === collapsed.size) return false;
      applyHeadingFolds(next);
      return true;
    }

    function revealHeadingInputEdge(editorView, before = false) {
      if (sourceMode || inputSession.pending() || editorView.state.readOnly) return false;
      const { selection, doc } = editorView.state, { sections, hidden, collapsed } = editorView.state.field(sectionField);
      if (!hidden.length || selection.ranges.length !== 1 || !selection.main.empty) return false;
      const position = selection.main.head;
      const range = hidden.find(item => position === (before ? item.from : item.to));
      if (!range) return false;
      const unfolded = new Set(collapsed);
      for (const heading of sections) {
        if (heading.to >= range.to || headingFoldEnd(doc, heading) < range.to) continue;
        unfolded.delete(heading.from);
      }
      applyHeadingFolds(unfolded);
      return true;
    }

    const blockField = createBlockField(notePath, safeOptions, coordinator, inputSession, sectionField);
    function sectionBodyBoundary(view) {
      if (!options.sectionEmbed || sourceMode || inputPending() || view.state.readOnly) return null;
      const { main, ranges } = view.state.selection;
      if (ranges.length !== 1 || !main.empty) return null;
      const blocks = view.state.field(blockField, false), spec = projectedSectionAt(blocks, main.head);
      return spec ? { spec, blocks, before: main.head === spec.from } : null;
    }

    function moveToSectionBody(view, blocks, spec, before) {
      const position = sectionBodyPosition(view.state, blocks, spec, before);
      const at = before ? spec.from : spec.to;
      view.dispatch({
        ...(position == null ? { changes: { from: at, insert: '\n' }, userEvent: 'input.section-boundary',
          annotations: CM.isolateHistory.of('full') } : {}),
        selection: EditorSelection.cursor(position ?? (before ? at : at + 1)),
        scrollIntoView: true,
      });
      view.focus();
    }

    safeOptions.onSectionAction = (id, path, epoch, action) => {
      const run = () => {
        if (destroyed || sourceMode || view.state.readOnly || path !== currentPath || epoch !== coordinator.epoch || !noteRenderForeground(view)) return;
        const blocks = view.state.field(blockField, false), spec = blocks?.byId.get(id);
        if (spec?.kind !== 'section-embed' || blocks.activeIds.has(id)) return;
        if (action === 'edit') {
          const head = spec.from + spec.source.indexOf(']]');
          view.dispatch({ selection: EditorSelection.cursor(head), effects: focusEffect.of(true), scrollIntoView: true });
          view.focus();
        } else moveToSectionBody(view, blocks, spec, action === 'before');
      };
      if (inputPending()) whenInputSettled().then(run); else run();
    };

    function routeSectionBody(view) {
      const boundary = sectionBodyBoundary(view);
      if (!boundary) return false;
      moveToSectionBody(view, boundary.blocks, boundary.spec, boundary.before);
      return true;
    }

    function protectSectionBoundary(view, backward) {
      if (sourceMode || inputPending() || !options.sectionEmbed) return false;
      const { main, ranges } = view.state.selection;
      if (ranges.length !== 1 || !main.empty) return false;
      const blocks = view.state.field(blockField, false);
      if (projectedSectionAt(blocks, main.head)) return true;
      const line = view.state.doc.lineAt(main.head);
      if (main.head !== (backward ? line.from : line.to)) return false;
      const next = main.head + (backward ? -1 : 1);
      return next >= 0 && next <= view.state.doc.length && !!projectedSectionAt(blocks, next);
    }
    const mathPreviewPlugin = createMathEditPreviewPlugin(coordinator);
    const mermaidPreviewPlugin = createMermaidEditPreviewPlugin(coordinator);
    const inlinePlugin = createInlinePlugin(blockField, notePath, safeOptions);
    const inlineMathPreview = createInlineMathPreview(coordinator, inlinePlugin, {
      active: () => highlightActive && !destroyed && !imageTextController.active,
      pending: inputPending, settled: whenInputSettled,
    });
    const sourceFoldPlugin = ViewPlugin.fromClass(class {
      constructor(view) {
        this.mathColors = createMathHighlightCache();
        this.compositionPending = false;
        this.decorations = this.build(view);
      }
      build(view) {
        const ranges = [];
        const seen = new Set();
        const mark = (from, to, className) => ranges.push(Decoration.mark({ class: className }).range(from, to));
        view.visibleRanges.forEach(range => {
          const first = view.state.doc.lineAt(range.from), last = view.state.doc.lineAt(range.to);
          const mathProtected = [];
          const allSpecs = scanBlockSpecs(view.state, first.from, last.to, coordinator.records, null, mathProtected);
          const specs = allSpecs.filter(spec => spec.kind === 'callout');
          coordinator.records = coordinator.records.filter(item => item.to < range.from || item.from > range.to || specs.some(spec => spec.id === item.id));
          specs.forEach(spec => {
            if (seen.has(spec.id)) return; seen.add(spec.id);
            const prior = coordinator.records.findIndex(item => item.id === spec.id);
            if (prior >= 0) coordinator.records[prior] = spec; else coordinator.records.push(spec);
            if (calloutDescriptor(spec).foldable) ranges.push(Decoration.widget({ widget: new CalloutFoldWidget(spec, coordinator), side: 1 }).range(view.state.doc.lineAt(spec.from).to));
          });
          const blocks = allSpecs.filter(spec => spec.kind === 'math');
          for (const spec of blocks) markMathSource(mark, spec.source, spec.from, true, this.mathColors, first.from, last.to);
          const guards = mathProtected.concat(lineProtectedRanges(view.state, first.from, last.to));
          for (let number = first.number; number <= last.number; number++) {
            const line = view.state.doc.line(number);
            if (line.length > MAX_RICH_LINE || blocks.some(spec => spec.from <= line.to && spec.to >= line.from)) continue;
            for (const math of window.MarkdownMini.mathRanges(line.text)) {
              const from = line.from + math.from, to = line.from + math.to;
              if (math.display || to - from > INLINE_MATH_LIMIT || insideRange(guards, from, to)) continue;
              markMathSource(mark, line.text.slice(math.from, math.to), from, false, this.mathColors, first.from, last.to);
            }
          }
        });
        return Decoration.set(ranges, true);
      }
      update(update) {
        if (update.docChanged) coordinator.records = coordinator.records.map(spec => Object.assign({}, spec, { from: update.changes.mapPos(spec.from, 1), to: update.changes.mapPos(spec.to, -1) }));
        if (compositionActive(update.view)) {
          this.decorations = this.decorations.map(update.changes);
          this.compositionPending = true;
          return;
        }
        update.transactions.forEach(transaction => transaction.effects.forEach(effect => { if (effect.is(calloutFoldEffect)) coordinator.folds.set(effect.value.id, effect.value.collapsed); }));
        if (this.compositionPending || update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)
            || update.transactions.some(transaction => transaction.effects.some(effect => effect.is(calloutFoldEffect) || effect.is(inputReconcileEffect) || effect.is(viewportParseRequestEffect)))) {
          this.compositionPending = false;
          this.decorations = this.build(update.view);
        }
      }
      destroy() { this.mathColors.clear(); }
    }, { decorations: value => value.decorations });
    const renderInput = { pending: inputPending, settled: whenInputSettled };
    const layoutActive = () => highlightActive || !!host.closest('[data-note-surface="preparing"]');
    const viewportParsePlugin = createViewportParsePlugin(blockField, layoutActive, renderInput);
    const blockLayoutPlugin = createBlockLayoutPlugin(coordinator, layoutActive, renderInput);
    const livePreviewCompartment = new Compartment();
    const markdownCompartment = new Compartment();
    const editorLabelCompartment = new Compartment();
    const shortcutCompartment = new Compartment();
    const selectionMatchHighlightCompartment = new Compartment();
    const extensionCompartment = new Compartment();
    let extensionHost = null;
    const shortcutRegistry = window.RelatumNoteShortcuts || null;
    const fallbackShortcutDefaults = Object.freeze({
      save: ['Mod-s'], bold: ['Mod-b'], italic: ['Mod-i'], strike: [], highlight: [], link: ['Mod-k'],
      'inline-code': ['Mod-`'], 'code-block': ['Mod-Shift-k'],
      math: ['Mod-g'], cards: ['Mod-f'],
    });

    function normalizedShortcutBindings(bindings) {
      if (shortcutRegistry) return shortcutRegistry.cloneBindings(bindings || shortcutRegistry.defaultBindings());
      const next = {};
      Object.keys(fallbackShortcutDefaults).forEach((id) => {
        next[id] = Array.isArray(bindings && bindings[id])
          ? bindings[id].filter((key) => typeof key === 'string' && key)
          : fallbackShortcutDefaults[id].slice();
      });
      return next;
    }

    let currentShortcutBindings = normalizedShortcutBindings(options.shortcutBindings);

    function syncImageSelectionClass(view) {
      if (inputSession.pending()) return;
      host.classList.toggle('has-image-selection', !sourceMode && !!exactSelectedImageRange(view.state));
      host.classList.toggle('has-mermaid-selection', !!selectedMermaid(view));
      imageTextController.syncSelection(view);
    }

    function deleteImageObject(view, backward) {
      if (sourceMode || compositionActive(view)) return false;
      if (imageTextController.active && imageTextController.selectedId) {
        imageTextController.command('delete');
        return true;
      }
      const image = adjacentImageRange(view.state, backward);
      if (!image) return false;
      const media = view.state.field(blockField, false)?.specs.find(spec => spec.kind === 'media' && spec.from <= image.from && spec.to >= image.to);
      if (media) {
        const body = window.MarkdownMini.parseMediaBlock(media.source)?.body || '';
        view.dispatch({ changes: { from: media.from, to: media.to, insert: body }, selection: EditorSelection.cursor(media.from), userEvent: 'delete.image-object' }); return true;
      }
      view.dispatch({
        changes: { from: image.from, to: image.to, insert: '' },
        selection: EditorSelection.cursor(image.from),
        scrollIntoView: true,
        userEvent: 'delete.image-object',
      });
      return true;
    }

    function imageTextKeyCommand(name, value) {
      if (sourceMode || compositionActive(view) || !imageTextController.active || !imageTextController.selectedId) return false;
      if (name === 'clear-selection') {
        imageTextController.select('');
        return true;
      }
      return imageTextController.command(name, value);
    }

    function moveSelectedMediaCaret(view, backward) {
      if (sourceMode || compositionActive(view) || view.state.selection.ranges.length !== 1) return false;
      const range = exactSelectedImageRange(view.state);
      if (!range) return false;
      const line = view.state.doc.lineAt(range.from);
      if (range.from !== line.from || range.to !== line.to) return false;
      const at = backward ? Math.max(0, range.from - 1) : Math.min(view.state.doc.length, range.to + 1);
      // Default arrows collapse a selected object at its hidden source edge,
      // before atomic cursor skipping runs. Move to the real paragraph instead.
      view.dispatch({ selection: EditorSelection.cursor(at), scrollIntoView: true });
      return true;
    }

    function ownsImageTextInput(event) {
      return !sourceMode && imageTextController.active && !!imageTextController.selectedId
        && !(event && event.target instanceof Element && event.target.closest('textarea'));
    }

    const imageTextInputHandlers = EditorView.domEventHandlers({
      keydown(event) {
        if (!ownsImageTextInput(event)) return false;
        if (imageTextController.draftActive) { event.preventDefault(); return true; }
        if (event.keyCode === 229 || event.key === 'Process' || event.isComposing) {
          imageTextController.openEditor();
          return false;
        }
        if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) {
          event.preventDefault();
          imageTextController.openEditor(event.key);
          return true;
        }
        return false;
      },
      beforeinput(event) {
        if (!ownsImageTextInput(event)) return false;
        event.preventDefault();
        if (!imageTextController.draftActive && event.inputType.startsWith('insert')) {
          imageTextController.openEditor(event.data || '');
        }
        return true;
      },
      compositionstart(event) {
        if (!ownsImageTextInput(event)) return false;
        imageTextController.openEditor();
        return true;
      },
      paste(event) {
        if (!ownsImageTextInput(event)) return false;
        event.preventDefault();
        imageTextController.openEditor(event.clipboardData ? event.clipboardData.getData('text/plain') : '');
        return true;
      },
      cut(event) {
        if (!ownsImageTextInput(event)) return false;
        event.preventDefault();
        return true;
      },
    });

    function livePreviewExtensions() {
      return sourceMode ? [sourceFoldPlugin] : [
        EditorView.decorations.from(sectionField, value => value.decorations),
        EditorView.atomicRanges.of(view => view.state.field(sectionField).atomic),
        blockField, viewportParsePlugin, blockLayoutPlugin, inlinePlugin, inlineMathPreview.extensions, mathPreviewPlugin, mermaidPreviewPlugin,
        ...(options.sectionEmbed ? [EditorView.editorAttributes.compute([blockField, 'selection'], state => {
          const { main, ranges } = state.selection;
          return ranges.length === 1 && main.empty && projectedSectionAt(state.field(blockField), main.head)
            ? { class: 'has-section-boundary-selection' } : {};
        })] : []),
      ];
    }

    function editorLabelExtension() {
      return EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-label': sourceMode ? languageSourceLabel() : languageLabel() });
    }

    const shortcutRuns = {
      save() { safeOptions.onSaveRequest(); return true; },
      bold(view) { return toggleInlineFormat(view, 'bold'); },
      italic(view) { return toggleInlineFormat(view, 'italic'); },
      strike(view) { return toggleInlineFormat(view, 'strike'); },
      highlight(view) { return toggleInlineFormat(view, 'highlight'); },
      'inline-code'(view) { return toggleInlineFormat(view, 'inline-code'); },
      'code-block': wrapCodeBlock,
      math(view) {
        if (!view.state.readOnly && view.hasFocus && !document.hidden && !host.closest('[inert]') && host.getClientRects().length) {
          executeCommand('insert:math');
        }
        return true;
      },
      cards(view) {
        if (!view.state.readOnly && view.hasFocus && document.activeElement === view.contentDOM && !compositionActive(view) && !document.hidden && !host.closest('[hidden],[inert]')
            && document.documentElement.dataset.desktopMinimized !== '1' && host.getClientRects().length
            && (!host.closest('.note-workspace') || document.body.dataset.startWorkspace === 'notes')) executeCommand('insert:cards-template');
        return true;
      },
      link(view) {
        const range = view.state.selection.main;
        const selected = view.state.doc.sliceString(range.from, range.to) || '链接文字';
        const insert = '[' + selected + '](https://)';
        view.dispatch({ changes: { from: range.from, to: range.to, insert }, selection: EditorSelection.range(range.from + selected.length + 3, range.from + insert.length - 1) });
        return true;
      },
    };

    function inactiveDefaultShortcutBindings() {
      if (shortcutRegistry && typeof shortcutRegistry.inactiveDefaultBindings === 'function') {
        return shortcutRegistry.inactiveDefaultBindings(currentShortcutBindings);
      }
      const claimed = new Set();
      Object.keys(currentShortcutBindings).forEach((id) => {
        (currentShortcutBindings[id] || []).forEach((key) => claimed.add(key));
      });
      const inactive = [];
      Object.keys(fallbackShortcutDefaults).forEach((id) => {
        fallbackShortcutDefaults[id].forEach((key) => {
          if (!claimed.has(key) && !inactive.includes(key)) inactive.push(key);
        });
      });
      return inactive;
    }

    function customKeyBindings() {
      const keys = [];
      Object.keys(shortcutRuns).forEach((id) => {
        const run = shortcutRuns[id];
        (currentShortcutBindings[id] || []).forEach((key) => {
          keys.push({ key, preventDefault: true, run });
        });
      });
      // Removing one of Relatum's factory bindings is an explicit opt-out.
      // Consume that chord here so it cannot fall through to CodeMirror's
      // lower-priority defaults (notably Shift-Mod-k -> delete.line).
      inactiveDefaultShortcutBindings().forEach((key) => {
        keys.push({ key, preventDefault: true, run() { return true; } });
      });
      return keys;
    }

    safeOptions.onTableShortcut = (event, surface) => {
      const binding = shortcutRegistry ? shortcutRegistry.bindingFromEvent(event) :
        [(event.ctrlKey || event.metaKey) && 'Mod', event.altKey && 'Alt', event.shiftKey && 'Shift', event.key.length === 1 ? event.key.toLowerCase() : event.key].filter(Boolean).join('-');
      const kind = Object.keys(INLINE_FORMATS).find(name => (currentShortcutBindings[name] || []).includes(binding));
      if (!kind) return inactiveDefaultShortcutBindings().includes(binding);
      surface.format(kind, (value, anchor, head, ownedEmpty) => {
        const state = EditorState.create({ doc: value, extensions: [markdown({ base: markdownLanguage })] });
        return inlineFormatEdit(state, EditorSelection.range(anchor, head), kind, ownedEmpty);
      });
      return true;
    };
    safeOptions.tableInlineDecorations = tableInlineDecorations;
    safeOptions.createHighlightExtension = pending => createHighlightExtension({ ...highlightLifecycle, pending,
      active: () => highlightActive && !destroyed && !imageTextController.active });
    const linkCompletionExtension = (pending, cell = false, whenSettled = whenInputSettled) => options.linkCompletion && window.RelatumNoteLinkCompletion
      ? window.RelatumNoteLinkCompletion.createExtension({ ...options.linkCompletion, notePath: () => currentPath, pending, whenSettled,
        sectionHeadings: cell ? null : options.sectionEmbed?.completeHeadings,
        allowed: (input, from, to) => {
          if (destroyed || imageTextController.active) return false;
          if (cell) return true;
          const state = input.state, metadata = documentFrontmatter(state.doc);
          if (metadata && from < metadata.to || insideRange(lineProtectedRanges(state, from, to), from, to)) return false;
          return !insideRange(scanSourceComments(state.doc, from, to, lineProtectedRanges(state, from, to)), from, to)
            && !extensionMathAt(state, from, to);
        } }) : [];
    safeOptions.createLinkCompletionExtension = (pending, whenSettled) => linkCompletionExtension(pending, true, whenSettled);

    function notifyDocChanged(view, includeValue) {
      const main = view.state.selection.main;
      const meta = {
        anchor: main.anchor,
        head: main.head,
        scrollTop: view.scrollDOM.scrollTop,
        length: view.state.doc.length,
      };
      if (includeValue) meta.value = serializedDocument(view.state.doc);
      safeOptions.onDocChanged(meta);
    }

    const noteSyntaxField = StateField.define({
      create(state) {
        const context = scanNoteSyntaxContext(state);
        documentNoteSyntax = context;
        const decorations = sourceMode ? Decoration.none : Decoration.set(context.tocs.map(toc =>
          Decoration.replace({ widget: new NoteTocWidget(context.headings, toc.from), block: true, inclusive: false }).range(toc.from, toc.to)), true);
        return { context, focused: false, decorations };
      },
      update(value, transaction) {
        const context = updateNoteSyntaxContext(value.context, transaction);
        if (context.semanticSignature !== value.context.semanticSignature) noteSyntaxRevision++;
        documentNoteSyntax = context;
        let focused = value.focused;
        for (const effect of transaction.effects) if (effect.is(focusEffect)) focused = !!effect.value;
        if (!transaction.docChanged && !transaction.selection && !transaction.reconfigured && focused === value.focused
            && !transaction.effects.some(effect => effect.is(inputReconcileEffect))) return value;
        const decorations = [];
        if (inputSession.pending()) return { context, focused, decorations: value.decorations.map(transaction.changes) };
        if (!sourceMode) {
          for (const toc of context.tocs) {
            if (focused && selectionTouches(transaction.state.selection, toc.from, toc.to)) continue;
            decorations.push(Decoration.replace({ widget: new NoteTocWidget(context.headings, toc.from), block: true, inclusive: false }).range(toc.from, toc.to));
          }
        }
        return { context, focused, decorations: Decoration.set(decorations, true) };
      },
      provide: field => EditorView.decorations.from(field, value => value.decorations),
    });

    function makeState(value, selection) {
      const extensions = [
        options.extensions || [],
        highlightSpecialChars(), history(), drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true),
        createHighlightExtension({ ...highlightLifecycle, pending: inputPending, active: () => highlightActive && !destroyed && !imageTextController.active }),
        linkCompletionExtension(inputPending),
        indentOnInput(), bracketMatching(), typeof closeBrackets === 'function' ? closeBrackets() : [],
        rectangularSelection(), crosshairCursor(), highlightActiveLine(),
        selectionMatchHighlightCompartment.of(selectionMatchHighlight ? highlightSelectionMatches() : []),
        markdownCompartment.of(markdownExtensions()),
        sectionField,
        noteSyntaxField,
        ...(options.database ? [databaseBlocksEnabled ||= StateField.define({ create: () => true, update: value => value })] : []),
        ...(options.htmlEmbed ? [htmlEmbedsEnabled ||= StateField.define({ create: () => true, update: value => value })] : []),
        ...(options.pdfEmbed ? [pdfEmbedsEnabled ||= StateField.define({ create: () => true, update: value => value })] : []),
        ...(options.sectionEmbed ? [sectionEmbedsEnabled ||= StateField.define({ create: () => true, update: value => value })] : []),
        ...(options.canvasEmbeds === false ? [canvasEmbedsDisabled ||= StateField.define({ create: () => true, update: value => value })] : []),
        extensionCompartment.of(extensionHost ? extensionHost.configuration() : []),
        codeHighlighting,
        livePreviewCompartment.of(livePreviewExtensions()),
        Prec.highest(imageTextInputHandlers),
        EditorState.transactionExtender.of(transaction => {
          const control = mathPointerScroll, selection = transaction.newSelection;
          if (!control || control.accepted || transaction.docChanged || transaction.startState.doc !== control.doc
              || !transaction.isUserEvent('select.pointer') || selection.ranges.length !== 1 || !selection.main.empty
              || transaction.startState.doc.lineAt(selection.main.head).from !== transaction.startState.doc.lineAt(control.position).from
              || transaction.state.field(blockField, false)?.activeIds.has(control.id)) return null;
          return { effects: [mathPointerSelectionEffect.of({ control, position: selection.main.head }),
            mathPointerScrollEffect(control, selection.main)] };
        }),
        EditorView.scrollHandler.of((view, range, target) => {
          const control = mathPointerScrollTargets.get(target);
          if (!control) return false;
          // Cancel even a scroll effect already waiting for CM's next measure.
          if (!currentMathPointerScroll(control) || !control.accepted) return true;
          control.applied = true;
          Promise.resolve().then(() => {
            if (!currentMathPointerScroll(control)) return;
            control.expectedTop = view.scrollDOM.scrollTop;
            if (control.finished) cancelMathPointerScroll();
          });
          return false;
        }),
        EditorState.transactionFilter.of((transaction) => {
          if (!transaction.docChanged || sourceMode || !imageTextController.active || !imageTextController.selectedId
              || transaction.isUserEvent('input.image-text')
              || transaction.isUserEvent('undo') || transaction.isUserEvent('redo')) return transaction;
          // Formatting, cut and unhandled native input must never replace the
          // Markdown range that merely represents the selected image object.
          return [];
        }),
        EditorState.transactionFilter.of(transaction => {
          if (transaction.docChanged || sourceMode || inputPending() || transaction.isUserEvent('undo') || transaction.isUserEvent('redo')) return transaction;
          if (!transaction.selection && !transaction.reconfigured && !transaction.effects.some(effect => effect.is(focusEffect))) return transaction;
          const ranges = transaction.newSelection.ranges;
          if (ranges.length !== 1 || !ranges[0].empty) return transaction;
          const head = ranges[0].head, task = taskAtCaret(transaction.startState, head);
          if (!task || head < task.mark.from || head >= task.contentFrom) return transaction;
          // Home, vertical movement and pointer hit testing land on visible text,
          // never in the source prefix. Nonempty selections retain exact source.
          return [transaction, { selection: EditorSelection.cursor(task.contentFrom), sequential: true }];
        }),
        EditorState.transactionFilter.of(transaction => {
          if (!options.sectionEmbed || sourceMode || inputPending() || transaction.docChanged || !transaction.isUserEvent('select')
              || transaction.newSelection.ranges.length !== 1 || !transaction.newSelection.main.empty) return transaction;
          const state = transaction.startState, blocks = state.field(blockField, false);
          const head = transaction.newSelection.main.head, spec = projectedSectionAt(blocks, head);
          if (!spec) return transaction;
          const previous = state.selection.main;
          const before = head === spec.from || head !== spec.to && head < previous.head;
          const target = sectionBodyPosition(state, blocks, spec, before);
          if (target != null) return [transaction, { selection: EditorSelection.cursor(target), sequential: true }];
          if (!transaction.isUserEvent('select.pointer') && previous.empty && !projectedSectionAt(blocks, previous.head)) return [];
          return transaction;
        }),
        Prec.highest(keymap.of([
          { key: 'Backspace', run: (view) => revealHeadingInputEdge(view) || protectSectionBoundary(view, true) || deleteImageObject(view, true) || deleteSelectedMermaid(view) || enterMermaidBoundary(view, true) || enterTableBoundary(view, true) || !sourceMode && deleteListPrefix(view) },
          { key: 'Delete', run: (view) => revealHeadingInputEdge(view, true) || protectSectionBoundary(view, false) || deleteImageObject(view, false) || deleteSelectedMermaid(view) || enterMermaidBoundary(view, false) || enterTableBoundary(view, false) },
          { key: 'Enter', run(view) { revealHeadingInputEdge(view); return routeSectionBody(view); } },
          { key: 'Enter', run: view => imageTextKeyCommand('edit') || editSelectedMermaid(view) },
          { key: 'Escape', run: view => imageTextKeyCommand('clear-selection') || finishMermaidEdit(view) },
          { key: 'ArrowLeft', run: (view) => imageTextKeyCommand('move', { dx: -1, dy: 0 }) || moveSelectedMediaCaret(view, true) || !sourceMode && moveBeforeTask(view) },
          { key: 'ArrowRight', run: (view) => imageTextKeyCommand('move', { dx: 1, dy: 0 }) || moveSelectedMediaCaret(view, false) },
          { key: 'ArrowUp', run: () => imageTextKeyCommand('move', { dx: 0, dy: -1 }) },
          { key: 'ArrowDown', run: () => imageTextKeyCommand('move', { dx: 0, dy: 1 }) },
          { key: 'Shift-ArrowLeft', run: () => imageTextKeyCommand('move', { dx: -10, dy: 0 }) },
          { key: 'Shift-ArrowRight', run: () => imageTextKeyCommand('move', { dx: 10, dy: 0 }) },
          { key: 'Shift-ArrowUp', run: () => imageTextKeyCommand('move', { dx: 0, dy: -10 }) },
          { key: 'Shift-ArrowDown', run: () => imageTextKeyCommand('move', { dx: 0, dy: 10 }) },
        ])),
        Prec.highest(keymap.of([
          { key: 'Tab', run: view => noteTab(view, false), shift: view => noteTab(view, true) },
          { key: 'Enter', run: view => exitEmptyListMarkup(view) || exitEmptyQuoteMarkup(view) },
        ])),
        shortcutCompartment.of(keymap.of(customKeyBindings())),
        keymap.of((Array.isArray(closeBracketsKeymap) ? closeBracketsKeymap : []).concat(
          markdownKeymap, defaultKeymap, historyKeymap, searchKeymap, [indentWithTab])),
        placeholder(languagePlaceholder()), EditorView.lineWrapping,
        EditorView.exceptionSink.of((error) => {
          host.dataset.livePreviewError = String(error && error.message || error);
          console.error('Relatum Live Preview:', error);
        }),
        editorLabelCompartment.of(editorLabelExtension()),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) cancelReferenceMove?.();
          if (headingFolding && update.docChanged && (headingIndexDirty || update.transactions.some(tr => tr.docChanged && headingStructureChanged(tr)))) {
            headingIndexDirty = true; queueHeadingIndex(100);
          } else if (headingIndexDirty && !headingIndexTimer && !inputPending()) queueHeadingIndex();
          else if (refreshReferenceMove && (update.geometryChanged || update.viewportChanged
            || syntaxTree(update.startState) !== syntaxTree(update.state)
            || update.startState.field(blockField) !== update.state.field(blockField))) refreshReferenceMove();
          if (update.docChanged) cardsToolsSession?.check();
          if (mediaBodyTarget && update.docChanged) mediaBodyTarget.position = update.changes.mapPos(mediaBodyTarget.position, 1);
          mediaController?.sync();
          if (mathPointerScroll) {
            const pointerCommit = update.transactions.flatMap(transaction => transaction.effects)
              .find(effect => effect.is(mathPointerSelectionEffect))?.value;
            if (pointerCommit && pointerCommit.control === mathPointerScroll) {
              mathPointerScroll.position = pointerCommit.position;
              mathPointerScroll.accepted = true;
              mathPointerScroll.finished = !mathPointerScroll.tasks;
            } else if (update.docChanged || update.selectionSet
                || update.transactions.some(transaction => transaction.effects.some(effect => effect.is(focusEffect) && !effect.value))) cancelMathPointerScroll();
          }
          if (update.docChanged) imagePreviewPointer = null;
          if (update.docChanged || update.transactions.some(transaction => transaction.scrollIntoView)) cancelViewportRestore(update.view.scrollDOM);
          else if (update.geometryChanged) scheduleViewportRestore(update.view.scrollDOM);
          if (update.geometryChanged && !inputSession.pending()) host.querySelectorAll('.note-cards-block, .note-live-cards-preview').forEach(dom => {
            const entry = dom.__relatumMermaidBlock || dom.__relatumMermaidPreview;
            const spec = entry?.widget?.spec || entry?.spec;
            if (spec) measureMermaid(update.view, dom, coordinator, spec.id);
          });
          if (update.docChanged && quizSession) {
            const ranges = []; update.changes.iterChangedRanges((from, to) => ranges.push({ from, to }));
            quizSession.map(currentPath, (position, assoc) => update.changes.mapPos(position, assoc), ranges);
          }
          if (update.docChanged && imageInsertions.size) {
            for (const target of imageInsertions) {
              const empty = target.from === target.to;
              update.changes.iterChangedRanges((from, to) => {
                if (from < target.to && to > target.from) target.valid = false;
              });
              target.from = update.changes.mapPos(target.from, 1);
              target.to = update.changes.mapPos(target.to, empty ? 1 : -1);
            }
          }
          if (update.docChanged && databaseInsertions.size) {
            for (const target of databaseInsertions) target.position = update.changes.mapPos(target.position, 1);
          }
          if (tableSyntaxRevision !== noteSyntaxRevision && !inputPending()) {
            tableSyntaxRevision = noteSyntaxRevision; tableController?.refreshNoteSyntax();
          }
          if (update.docChanged || update.selectionSet && update.state.selection.main.head !== formatInputOwners.get(update.view)?.position) formatInputOwners.delete(update.view);
          if (update.docChanged && coordinator.foldPositions.size) coordinator.foldPositions = new Map(Array.from(coordinator.foldPositions, ([position, collapsed]) => [update.changes.mapPos(position, 1), collapsed]));
          const blocks = update.state.field(blockField, false);
          if (blocks) coordinator.records = blocks.specs.filter(spec => spec.kind === 'callout');
          if (update.docChanged || update.selectionSet) safeOptions.onCommandContextChanged();
          if (imageTextController.active && update.docChanged
              && update.transactions.some((transaction) => transaction.isUserEvent('undo') || transaction.isUserEvent('redo'))) {
            const range = exactSelectedImageRange(update.state);
            if (range) {
              imageTextController.activeRange = { from: range.from, to: range.to };
              imageTextController.pendingRange = null;
              const parsed = parseStandaloneImage(update.state.doc.sliceString(range.from, range.to));
              if (!parsed || !parsed.imageTextItems.some((item) => item.id === imageTextController.selectedId)) {
                imageTextController.selectedId = '';
              }
              imageTextController.render();
            }
          }
          if (!inputSession.pending()) {
            inputSession.capture(update.view);
            syncImageSelectionClass(update.view);
          }
          if (!update.docChanged || suppressChanges) return;
          update.changes.iterChanges((fromA, toA, fromB, toB, inserted) => { if (/\.canvas/i.test(inserted.toString())) canvasHistoryPresent = true; });
          if (inputSession.pending()) { inputSession.changed(); return; }
          const includeValue = update.transactions.some((transaction) => (
            transaction.isUserEvent('input.image-text')
            || transaction.isUserEvent('delete.image-object')
            || transaction.isUserEvent('undo')
            || transaction.isUserEvent('redo')
          ));
          notifyDocChanged(update.view, includeValue);
        }),
        // Resolve rich-block body boundaries before default arrows/IME keys
        // consume the event while the caret still points at hidden source.
        Prec.highest(EditorView.domEventHandlers({
          beforeinput(event, view) {
            if (!event.isComposing && event.inputType.startsWith('delete')
                && (revealHeadingInputEdge(view, !event.inputType.endsWith('Backward'))
                  || protectSectionBoundary(view, event.inputType.endsWith('Backward')))) {
              event.preventDefault(); return true;
            }
            if (!event.isComposing && event.inputType.startsWith('insert')) {
              revealHeadingInputEdge(view); routeSectionBody(view);
            }
            if (!event.isComposing && /^deleteContent(?:Backward|Forward)$/.test(event.inputType)
                && (deleteSelectedMermaid(view) || enterMermaidBoundary(view, event.inputType === 'deleteContentBackward')
                  || enterTableBoundary(view, event.inputType === 'deleteContentBackward'))) {
              event.preventDefault(); return true;
            }
            if (!event.isComposing && event.inputType.startsWith('insert')) {
              const boundary = mermaidBodyBoundary(view);
              if (boundary) safeOptions.onMermaidBodyRequest(boundary.id, boundary.side);
            }
            if (!sourceMode && tableController && !inputPending() && event.inputType.startsWith('insert')) {
              const boundary = tableController.boundary(view);
              if (boundary) safeOptions.onTableBodyRequest(boundary.id, boundary.side);
            }
            return false;
          },
          copy(event, view) { return copySelectedMermaid(event, view, false); },
          cut(event, view) { return copySelectedMermaid(event, view, true); },
          contextmenu(event, view) {
            if (imageTextController.active) return false;
            event.preventDefault();
            if (inputPending()) return true;
            const keyboard = event.clientX === 0 && event.clientY === 0;
            const frame = event.target.closest('.note-live-image-frame');
            const selection = view.state.selection.main;
            const image = !sourceMode && (keyboard ? currentImageRange(view, selection.from, selection.to)
              : imageContextResolvers.get(frame)?.());
            const position = image ? image.from : keyboard ? selection.head : view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
            if (position == null) return true;
            if (image) {
              view.dispatch({ selection: EditorSelection.range(image.from, image.to) });
            } else if (!keyboard && !view.state.selection.ranges.some((range) => !range.empty && position >= range.from && position <= range.to)) {
              view.dispatch({ selection: EditorSelection.cursor(position) });
            }
            const rect = view.coordsAtPos(view.state.selection.main.head);
            const link = !image && linkAt(view.state, position);
            safeOptions.onContextMenu({ x: keyboard && rect ? rect.left : event.clientX,
              y: keyboard && rect ? rect.bottom : event.clientY, context: commandContext(), keyboard,
              headingPosition: view.state.doc.lineAt(position).from,
              localLink: link?.kind === 'url' && window.MarkdownMini.isLocalFileUrl(link.target) ? link.target : null,
              image: image && !isRemoteTarget(image.parsed.target) ? { target: image.parsed.target, syntax: image.parsed.syntax } : null });
            return true;
          },
          keydown(event, view) {
            pastePlain = (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'v';
            if (!event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey) {
              // A compact document can start with no native caret line at all.
              // Give typing and Windows IME a real editable line before input.
              if (event.key.length === 1 || event.key === 'Process' || event.keyCode === 229) routeSectionBody(view);
              const boundary = mermaidBodyBoundary(view);
              if (boundary && (event.key.length === 1 || event.key === 'Enter' || event.key === 'Process' || event.keyCode === 229 || /^Arrow(?:Down|Right|Up|Left)$/.test(event.key))) {
                if (/^Arrow/.test(event.key)) boundary.side = /Up|Left/.test(event.key) ? 'before' : 'after';
                safeOptions.onMermaidBodyRequest(boundary.id, boundary.side);
                if (/^Arrow/.test(event.key) || event.key === 'Enter') { event.preventDefault(); return true; }
              }
            }
            if (!sourceMode && tableController && !inputPending() && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey) {
              const boundary = tableController.boundary(view);
              if (boundary && (event.key.length === 1 || event.key === 'Enter' || event.key === 'Process' || event.keyCode === 229 || /^Arrow(?:Down|Right|Up|Left)$/.test(event.key))) {
                if (/^Arrow/.test(event.key)) boundary.side = /Up|Left/.test(event.key) ? 'before' : 'after';
                safeOptions.onTableBodyRequest(boundary.id, boundary.side);
                if (/^Arrow/.test(event.key)) { event.preventDefault(); return true; }
              }
            }
            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return false;
            if (imageTextController.active) return false;
            event.preventDefault();
            if (inputPending()) return true;
            const rect = view.coordsAtPos(view.state.selection.main.head);
            const selection = view.state.selection.main;
            const image = !sourceMode && currentImageRange(view, selection.from, selection.to);
            safeOptions.onContextMenu({ x: rect ? rect.left : 8, y: rect ? rect.bottom : 8, context: commandContext(), keyboard: true,
              headingPosition: view.state.doc.lineAt(selection.head).from,
              image: image && !isRemoteTarget(image.parsed.target) ? { target: image.parsed.target, syntax: image.parsed.syntax } : null });
            return true;
          },
          keyup() { pastePlain = false; return false; },
          focus(event, view) {
            if (event.target !== view.contentDOM) return false;
            if (!inputSession.pending()) view.dispatch({ effects: focusEffect.of(true) });
            return false;
          },
          blur(event, view) {
            if (event.target !== view.contentDOM) return false;
            cancelMathPointerScroll();
            pastePlain = false;
            if (inputSession.pending()) inputSession.end(view);
            else view.dispatch({ effects: focusEffect.of(false) });
            return false;
          },
          compositionstart(event, view) {
            revealHeadingInputEdge(view);
            routeSectionBody(view);
            const mermaidBoundary = mermaidBodyBoundary(view);
            if (mermaidBoundary) safeOptions.onMermaidBodyRequest(mermaidBoundary.id, mermaidBoundary.side);
            if (!sourceMode && tableController && !inputPending()) {
              const boundary = tableController.boundary(view);
              if (boundary) safeOptions.onTableBodyRequest(boundary.id, boundary.side);
            }
            inputSession.begin(view);
            return false;
          },
          compositionend(event, view) {
            inputSession.end(view);
            return false;
          },
          mousedown(event, view) {
            if (!sourceMode && mediaController?.pending() && event.button === 0 && !event.target.closest('.note-media')) {
              const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
              if (position != null) { event.preventDefault(); safeOptions.routeMediaBody(position); return true; }
            }
            rememberMathPointerScroll(event, view);
            if (event.button === 0 || event.button === 2) cancelMermaidOperation();
            // Focus must use the clicked body position, not a stale selection
            // in a currently hidden nested header. Otherwise revealing that
            // header moves the native mouse target before CM starts its drag.
            if (!sourceMode && !view.hasFocus && !inputPending() && event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey
                && event.target.closest('.cm-line.note-live-callout-layered')) {
              const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
              if (position != null) view.dispatch({ selection: EditorSelection.cursor(position), userEvent: 'select.pointer' });
            }
            const tag = event.target.closest('[data-note-tag]');
            if (tag && (event.ctrlKey || event.metaKey) && !inputPending()) {
              event.preventDefault(); safeOptions.onOpenTag(tag.dataset.noteTag); return true;
            }
            if (event.button === 2 && !imageTextController.active) {
              event.preventDefault();
              return true;
            }
            if (!sourceMode && tableController && event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
              const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
              const hit = tableController.bodyHit(event, position);
              if (hit) { event.preventDefault(); safeOptions.onTableBodyRequest(hit.id, hit.side); return true; }
              if (tableController.pending() && position != null) {
                event.preventDefault();
                const path = currentPath, epoch = coordinator.epoch;
                tableController.routeBody((target) => {
                  if (destroyed || path !== currentPath || epoch !== coordinator.epoch || target == null) return;
                  view.dispatch({ selection: EditorSelection.cursor(target) }); view.focus();
                }, view, position);
                return true;
              }
              tableController.routeBody(() => {});
            }
            if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
            const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (position == null) return false;
            const link = linkAt(view.state, position);
            if (!link) return false;
            event.preventDefault();
            if (link.kind === 'url' && isDangerousTarget(link.target)) return true;
            if (link.kind === 'wiki') safeOptions.onOpenWiki(link.target, { reuseActiveTab: false });
            else safeOptions.onOpenExternal(normalizedImageTarget(link.target));
            return true;
          },
          paste(event, view) {
            revealHeadingInputEdge(view);
            routeSectionBody(view);
            const mermaidBoundary = mermaidBodyBoundary(view);
            if (mermaidBoundary) safeOptions.onMermaidBodyRequest(mermaidBoundary.id, mermaidBoundary.side);
            if (!sourceMode && tableController && !inputPending()) {
              const boundary = tableController.boundary(view);
              if (boundary) safeOptions.onTableBodyRequest(boundary.id, boundary.side);
            }
            const plain = pastePlain;
            pastePlain = false;
            const files = Array.from(event.clipboardData && event.clipboardData.items || [])
              .filter((item) => item.kind === 'file' && /^image\//i.test(item.type || ''))
              .map((item) => item.getAsFile()).filter(Boolean);
            if (files.length) {
              event.preventDefault();
              if (!view.state.readOnly && !imageTextController.active) safeOptions.onImageFiles(files);
              return true;
            }
            if (plain || !event.clipboardData || view.state.readOnly || inputPending() || imageTextController.active) return false;
            const text = event.clipboardData.getData('text/plain');
            const html = event.clipboardData.getData('text/html');
            if (safeOptions.pasteClipboardImage?.(text, html)) {
              event.preventDefault();
              return true;
            }
            const paste = clipboardSelection(text, html);
            if (!paste.changed) return false;
            event.preventDefault();
            view.dispatch(Object.assign({}, paste.transaction, { userEvent: 'input.paste', scrollIntoView: true }));
            return true;
          },
          dragover(event) {
            const files = Array.from(event.dataTransfer && event.dataTransfer.files || []);
            if (!files.some((file) => /^image\//i.test(file.type || '') || /\.(?:png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name || ''))) return false;
            event.preventDefault(); return true;
          },
          drop(event, view) {
            const files = Array.from(event.dataTransfer && event.dataTransfer.files || [])
              .filter((file) => /^image\//i.test(file.type || '') || /\.(?:png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name || ''));
            if (!files.length) return false;
            event.preventDefault();
            if (!view.state.readOnly && !imageTextController.active) safeOptions.onImageFiles(files);
            return true;
          },
        })),
      ];
      return EditorState.create({
        doc: String(value || ''),
        selection: selection || EditorSelection.cursor(0),
        extensions,
      });
    }

    function markdownExtensions() {
      return markdown({ base: markdownLanguage, codeLanguages: CM.relatumCodeLanguage || (Array.isArray(relatumCodeLanguages) ? relatumCodeLanguages : []),
        extensions: sourceMode || !tableController ? [plainParagraphExtension] : [plainParagraphExtension, projectedTableExtension] });
    }

    function languagePlaceholder() {
      return document.documentElement.lang === 'en' ? 'Start writing Markdown…' : '开始书写 Markdown…';
    }
    function languageLabel() {
      return document.documentElement.lang === 'en' ? 'Markdown Live Preview editor' : 'Markdown 实时预览编辑器';
    }
    function languageSourceLabel() {
      return document.documentElement.lang === 'en' ? 'Markdown source editor' : 'Markdown 源码编辑器';
    }

    const view = new EditorView({ state: makeState(options.value || '', EditorSelection.cursor(0)), parent: host });
    view.__relatumRevealHeadingSection = revealHeadingSection;

    function editableAttachmentEmbed(id, path, kind) {
      if (destroyed || sourceMode || view.state.readOnly || path !== currentPath || inputPending()
        || imageTextController.active || !noteRenderForeground(view) || cancelReferenceMove) return null;
      const spec = view.state.field(blockField, false)?.byId.get(id);
      return spec?.kind === kind ? spec : null;
    }

    function removeAttachmentEmbed(id, path, kind) {
      const spec = editableAttachmentEmbed(id, path, kind);
      if (!spec) return false;
      view.dispatch({ changes: { from: spec.from, to: spec.to }, selection: EditorSelection.cursor(spec.from),
        userEvent: 'delete.' + kind, annotations: CM.isolateHistory.of('full') });
      view.focus();
      return true;
    }

    function prepareAttachmentEmbedResize(id, path, kind) {
      const spec = editableAttachmentEmbed(id, path, kind);
      if (!spec) return null;
      const { doc } = view.state;
      return ({ width, height, zoom }, keepFocus = false) => {
        if (doc !== view.state.doc || !editableAttachmentEmbed(id, path, kind)) return false;
        const line = doc.lineAt(spec.from);
        const opener = '```' + kind + ' ' + spec.embedId
          + (width === null && height === 480 ? '' : ' ' + (width ?? 'auto') + 'x' + height)
          + (kind === 'html-embed' && zoom !== 100 ? ' zoom=' + zoom + '%' : '');
        const match = attachmentOpeners[kind].exec(opener);
        if (!match || !htmlEmbedSize(match)) return false;
        if (width === spec.embedSize.width && height === spec.embedSize.height && zoom === spec.embedSize.zoom) return false;
        view.dispatch({ changes: { from: line.from, to: line.to, insert: opener },
          userEvent: 'input.' + kind + '-size', annotations: CM.isolateHistory.of('full') });
        if (!keepFocus) view.focus();
        return true;
      };
    }

    function startReferenceMove(event, id, path, kind, canMove) {
      if (event.button !== 0 || !event.isPrimary || cancelReferenceMove) return;
      const doc = view.state.doc;
      const current = () => !destroyed && !sourceMode && !view.state.readOnly && path === currentPath
        && doc === view.state.doc && !inputPending() && !imageTextController.active && noteRenderForeground(view) && canMove();
      const spec = view.state.field(blockField, false)?.byId.get(id);
      if (!current() || spec?.kind !== kind) return;
      event.preventDefault();
      event.stopPropagation();

      const cut = { from: spec.to < doc.length ? spec.from : Math.max(0, spec.from - 1),
        to: Math.min(spec.to + 1, doc.length) };
      const origin = referenceOriginRange(doc, spec);
      const metadata = documentFrontmatter(doc);
      const scroller = view.scrollDOM;
      const handle = event.currentTarget;
      const pointerId = event.pointerId;
      const controller = new AbortController(), { signal } = controller;
      const marker = document.createElement('div');
      marker.className = 'note-reference-block-drop';
      marker.setAttribute('aria-hidden', 'true');
      marker.hidden = true;
      const startX = event.clientX, startY = event.clientY;
      let x = startX, y = startY, dragging = false, frame = 0;
      let lastScrollFrame = null, scrollRemainder = 0;
      let specs, ranges, protectedTree, protection, sourceMarkers;
      const checkedEnds = new Map();

      const stopLifecycle = watchNoteRenderLifecycle(change => {
        if (change.type === 'pagehide' || !current()) finish();
      });
      function finish() {
        cancelReferenceMove = null;
        refreshReferenceMove = null;
        controller.abort();
        stopLifecycle();
        if (frame) cancelAnimationFrame(frame);
        if (scroller.hasPointerCapture(pointerId)) scroller.releasePointerCapture(pointerId);
        view.dom.classList.remove('is-reference-moving');
        marker.remove();
      }

      function inScroller(rect) {
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      }

      function validPosition(tree, at) {
        if (at >= origin.from && at <= origin.to || metadata && at <= metadata.to
          || tree.length < doc.length && at >= tree.length) return false;

        // An actual source newline can still be inside a multiline inline span.
        const inside = tree.resolveInner(at, 0);
        if (inside.name !== 'Document' && inside.name !== 'Paragraph' && inside.from < at && at < inside.to) return false;

        if (!sourceMarkers) {
          const source = doc.toString();
          sourceMarkers = { comments: source.includes('%%'), math: source.includes('$$') || source.includes('\\[') };
        }
        if (sourceMarkers.comments || sourceMarkers.math) {
          if (protectedTree !== tree) {
            protectedTree = tree;
            protection = referenceDropProtection(doc, tree, metadata, sourceMarkers.comments, sourceMarkers.math);
          }
          if (insideReferenceRange(referenceRangeAt(protection.comments, at), at)
            || insideReferenceRange(referenceRangeAt(protection.math, at), at)) return false;
        }

        // These terminal constructs can absorb trailing blank lines and a new
        // fence. Use the same source validation as the final move once per slot.
        const previous = tree.topNode.childBefore(at);
        if (previous && !previous.nextSibling && /^(?:FencedCode|HTMLBlock|CommentBlock|ProcessingInstruction)$/.test(previous.name)) {
          if (!checkedEnds.has(at)) checkedEnds.set(at, Boolean(referenceMoveChanges(view.state, spec, cut, at)));
          return checkedEnds.get(at);
        }
        return true;
      }

      function boundary(rect) {
        if (!inScroller(rect)) return null;
        const currentSpecs = view.state.field(blockField).specs;
        if (currentSpecs !== specs) {
          specs = currentSpecs;
          ranges = referenceBlockRanges(specs);
        }
        const tree = syntaxTree(view.state);
        const target = referenceDropBoundary(view, y, tree, ranges);
        if (!target || target.y < rect.top - 1 || target.y > rect.bottom + 1 || !validPosition(tree, target.at)) return null;
        return target;
      }

      function scrollAtEdge(rect, time) {
        const edge = Math.min(40, rect.height / 4);
        const delta = inScroller(rect) && edge > 0
          ? Math.max(0, edge - (rect.bottom - y)) - Math.max(0, edge - (y - rect.top)) : 0;
        const limit = scroller.scrollHeight - scroller.clientHeight;
        const previous = scroller.scrollTop;
        if (!delta || (delta < 0 ? previous <= 0 : previous >= limit - 0.5)) {
          lastScrollFrame = null;
          scrollRemainder = 0;
          return;
        }
        if (lastScrollFrame != null) {
          if (Math.sign(scrollRemainder) !== Math.sign(delta)) scrollRemainder = 0;
          scrollRemainder += delta / edge * 0.78 * Math.min(time - lastScrollFrame, 32);
          const step = Math.trunc(scrollRemainder);
          if (step) {
            scroller.scrollTop = previous + step;
            scrollRemainder -= step;
          }
        }
        lastScrollFrame = time;
        schedule();
      }

      function paint(time) {
        frame = 0;
        if (!current()) { finish(); return; }
        const rect = scroller.getBoundingClientRect();
        scrollAtEdge(rect, time);
        const target = boundary(rect);
        marker.hidden = !target;
        if (target) {
          const editor = view.dom.getBoundingClientRect();
          const content = view.contentDOM.getBoundingClientRect();
          const left = Math.max(rect.left, content.left), right = Math.min(rect.right, content.right);
          marker.style.left = (left - editor.left) + 'px';
          marker.style.width = Math.max(0, right - left) + 'px';
          marker.style.top = (clamp(target.y, rect.top + 1, rect.bottom - 1) - editor.top - 1) + 'px';
        }
      }

      function schedule() {
        if (dragging && !frame) frame = requestAnimationFrame(paint);
      }

      function updatePointer(pointer) {
        x = pointer.clientX;
        y = pointer.clientY;
        if (!dragging && Math.hypot(x - startX, y - startY) >= 4) {
          dragging = true;
          view.dom.append(marker);
          // A focused iframe would also receive the Escape key itself.
          if (document.activeElement?.matches('.note-html-embed iframe')) handle.focus({ preventScroll: true });
        }
      }

      cancelReferenceMove = finish;
      refreshReferenceMove = schedule;
      scroller.addEventListener('pointermove', pointer => {
        if (pointer.pointerId !== pointerId) return;
        updatePointer(pointer);
        schedule();
      }, { signal });
      scroller.addEventListener('pointerup', pointer => {
        if (pointer.pointerId !== pointerId) return;
        updatePointer(pointer);
        const target = dragging && current() && boundary(scroller.getBoundingClientRect());
        finish();
        if (!target) return;
        const move = referenceMoveChanges(view.state, spec, cut, target.at);
        if (!move) return;
        view.dispatch({ changes: move.changes, selection: EditorSelection.cursor(move.position),
          userEvent: 'move.' + kind, annotations: CM.isolateHistory.of('full') });
        view.focus();
      }, { signal });
      scroller.addEventListener('pointercancel', pointer => { if (pointer.pointerId === pointerId) finish(); }, { signal });
      scroller.addEventListener('lostpointercapture', pointer => {
        if (pointer.target === scroller && pointer.pointerId === pointerId) finish();
      }, { signal });
      scroller.addEventListener('scroll', schedule, { signal, passive: true });
      window.addEventListener('blur', finish, { signal });
      window.addEventListener('keydown', key => {
        if (key.key !== 'Escape') return;
        key.preventDefault(); key.stopPropagation(); finish();
      }, { signal, capture: true });
      try {
        scroller.setPointerCapture(pointerId);
        view.dom.classList.add('is-reference-moving');
      } catch (_) { finish(); }
    }

    const databaseFileDropEnabled = () => options.database && typeof options.onDatabaseFiles === 'function'
      && !sourceMode && !view.state.readOnly && !imageTextController.active;
    function hasDroppedFiles(event) { return Array.from(event.dataTransfer?.types || []).includes('Files'); }
    function dragOverDatabaseFiles(event) {
      if (databaseFileDropEnabled() && hasDroppedFiles(event)) event.preventDefault();
    }
    function dropDatabaseFiles(event) {
      if (!databaseFileDropEnabled() || !hasDroppedFiles(event)) return;
      const files = Array.from(event.dataTransfer.files || []);
      const attachments = files.filter(isDatabaseAttachmentFile);
      const images = files.filter(file => !isDatabaseAttachmentFile(file)
        && (/^image\//i.test(file.type || '') || /\.(?:png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name || '')));
      if (!attachments.length && images.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (!attachments.length) return;
      const target = { position: view.posAtCoords({ x: event.clientX, y: event.clientY }, false) ?? view.state.selection.main.head,
        path: currentPath, sequence: documentSetSeq };
      const hit = event.target.closest?.('.note-database-carrier')?.dataset.databaseId;
      const distance = ([from, block]) => Math.max(0, from - target.position, target.position - block.to);
      const blocks = Array.from(databaseBlockPositions(serializedDocument(view.state.doc)));
      blocks.sort((a, b) => distance(a) - distance(b) || a[0] - b[0]);
      const candidates = Array.from(new Set([...(hit ? [hit] : []), ...blocks.map(([, block]) => block.id)]));
      databaseInsertions.add(target);
      const insertAtDrop = () => {
        if (!databaseInsertions.delete(target) || destroyed || sourceMode || target.path !== currentPath || target.sequence !== documentSetSeq
            || inputPending() || view.state.readOnly) return false;
        return insertDatabaseBlock(view, target.position, false);
      };
      Promise.resolve().then(() => {
        if (target.sequence !== documentSetSeq || target.path !== currentPath || destroyed) return;
        if (images.length) safeOptions.onImageFiles(images);
        return options.onDatabaseFiles(attachments, insertAtDrop, candidates);
      }).finally(() => databaseInsertions.delete(target)).catch(() => {});
    }
    if (options.database && options.onDatabaseFiles) {
      view.dom.addEventListener('dragover', dragOverDatabaseFiles, true);
      view.dom.addEventListener('drop', dropDatabaseFiles, true);
    }
    // Selection can replace an image widget between the two clicks. Listen on
    // the stable editor, retaining the actual second pointer target even when
    // Chromium dispatches dblclick to their common ancestor instead of the img.
    const previewBlocked = () => destroyed || sourceMode || inputPending() || imageTextController.active;
    const rememberPreviewImage = event => {
      imagePreviewPointer = null;
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || previewBlocked()
          || event.target.closest('.note-live-image-resize-handle, .note-image-text-editor')) return;
      const frame = event.target.closest('.note-live-image-frame');
      const range = imageContextResolvers.get(frame)?.();
      if (!range || absoluteImageTarget(range.parsed.target) || isRemoteTarget(range.parsed.target)) return;
      imagePreviewPointer = { frame, doc: view.state.doc, path: currentPath };
    };
    const previewImage = event => {
      const target = imagePreviewPointer;
      imagePreviewPointer = null;
      if (!target || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
          || previewBlocked() || target.doc !== view.state.doc || target.path !== currentPath) return;
      const image = target.frame.querySelector('img');
      if (!image?.getAttribute('src')) return;
      const rect = image.getBoundingClientRect();
      const layer = target.frame.querySelector('.note-image-text-layer');
      const style = getComputedStyle(target.frame);
      event.preventDefault(); event.stopPropagation();
      safeOptions.onImagePreview({ notePath: currentPath, url: image.currentSrc || image.src, alt: image.alt,
        width: rect.width, height: rect.height, imageText: layer?.cloneNode(true),
        textUnit: style.getPropertyValue('--note-image-text-unit'),
        textScale: style.getPropertyValue('--note-image-text-scale') });
    };
    view.dom.addEventListener('pointerdown', rememberPreviewImage, true);
    view.dom.addEventListener('dblclick', previewImage, true);
    view.__relatumInputSession = inputSession;
    inputSession.capture(view);
    host.classList.toggle('is-source-mode', sourceMode);
    syncImageSelectionClass(view);

    extensionHost = window.RelatumNoteExtensions?.attachEditor({ CM, view, active: options.extensionsActive !== false,
      isCurrent: () => !destroyed, inputPending, acceptsInput: () => !imageTextController.active,
      configure: extensions => view.dispatch({ effects: extensionCompartment.reconfigure(extensions) }),
      whenSettled: whenInputSettled, mathAt: extensionMathAt });

    function extensionMathAt(state, from, to) {
      const line = state.doc.lineAt(from);
      if (line.length > MAX_RICH_LINE || to < from || to - from > BLOCK_MATH_LIMIT) return null;
      const tree = syntaxTree(state);
      if (tree.length < to) return null;
      const protectedRanges = lineProtectedRanges(state, line.from, line.to);
      if (insideRange(protectedRanges, from, to)) return null;
      const metadata = documentFrontmatter(state.doc);
      if (metadata && from < metadata.to) return null;
      const comments = scanSourceComments(state.doc, line.from, line.to, protectedRanges);
      if (insideRange(comments, from, to)) return null;
      const find = (source, offset) => {
        const math = window.MarkdownMini.mathRanges(source).find(range => range.to - range.from <= (range.display ? BLOCK_MATH_LIMIT : INLINE_MATH_LIMIT)
          && offset + range.from + range.open.length <= from && offset + range.to - range.close.length >= to);
        return math ? { from: offset + math.from + math.open.length, to: offset + math.to - math.close.length,
          outerFrom: offset + math.from, outerTo: offset + math.to, open: math.open, close: math.close } : null;
      };
      const inline = to <= line.to ? find(line.text, line.from) : null;
      if (inline) return inline;
      const existing = state.field(blockField, false)?.specs.find(spec => spec.kind === 'math' && spec.from <= from && spec.to >= to);
      const block = existing || scanBlockSpecs(state, line.from, line.to, [], tree).find(spec => spec.kind === 'math' && spec.from <= from && spec.to >= to);
      return block ? find(block.source, block.from) : null;
    }

    function captureViewport() {
      const pending = viewportRestores.get(view.scrollDOM);
      if (pending?.current() && pending.pending) return { ...pending.anchor };
      if (inputPending() || !view.scrollDOM.clientHeight) return null;
      const edge = viewportEdge(view.scrollDOM); if (edge) return edge;
      const point = view.scrollDOM.getBoundingClientRect().top + 12;
      const block = view.lineBlockAtHeight(Math.max(0, point - view.documentTop));
      return blockViewportAnchor(view.scrollDOM, block.from, block.to,
        view.documentTop + block.top, block.height);
    }

    function restoreViewport(value, options = {}) {
      cancelMathPointerScroll();
      const anchor = normalizeViewportAnchor(value);
      cancelViewportRestore(view.scrollDOM);
      if (!anchor || destroyed) return null;
      coordinator.layout.restoring = !options.immediate;
      scrollRestoreSeq++;
      const doc = view.state.doc, path = currentPath, mode = sourceMode;
      const position = clamp(Math.round(anchor.from + (anchor.to - anchor.from) * anchor.ratio), 0, doc.length);
      // Address the virtual document by source position first. Restoring pixels
      // against its initial estimated height can mount an entirely different page.
      // The start of the scroll container includes the filename above line 1.
      // A CodeMirror line target would scroll that title away on its next measure.
      if (anchor.edge === 'start') view.scrollDOM.scrollTop = 0;
      else view.dispatch({ effects: EditorView.scrollIntoView(anchor.edge === 'end' ? doc.length : position,
        { y: 'start', yMargin: Math.max(0, anchor.offset) }) });
      return startViewportRestore(view.scrollDOM, anchor, {
        immediate: options.immediate,
        onCancel: () => { coordinator.layout.restoring = false; },
        isCurrent: () => !destroyed && doc === view.state.doc && path === currentPath && mode === sourceMode
          && !inputPending() && (!options.isCurrent || options.isCurrent()),
        measure: request => view.requestMeasure(request),
        read() {
          const block = view.lineBlockAt(position);
          return view.documentTop + block.top + block.height * viewportProgress(anchor, block.from, block.to)
            - view.scrollDOM.getBoundingClientRect().top - anchor.offset;
        },
      });
    }

    function setDocument(documentState) {
      cancelReferenceMove?.();
      closeCardsTools();
      cancelMathPointerScroll();
      imagePreviewPointer = null;
      cancelViewportRestore(view.scrollDOM);
      window.RelatumNoteLinkCompletion?.closeAll();
      cancelMermaidOperation();
      highlightInputs.forEach(input => input.dismiss());
      for (const target of imageInsertions) target.valid = false;
      imageInsertions.clear();
      databaseInsertions.clear();
      formatInputOwners.delete(view);
      if (inputPending()) {
        pendingDocumentState = Object.assign({}, documentState || {});
        if (!pendingDocumentWait) {
          pendingDocumentWait = true;
          whenInputSettled().then(() => {
            pendingDocumentWait = false;
            const pendingDocument = pendingDocumentState;
            pendingDocumentState = null;
            if (!destroyed && pendingDocument) setDocument(pendingDocument);
          });
        }
        return;
      }
      pendingDocumentState = null;
      if (quizSession) {
        rememberQuizDocument();
        quizSession.enterDocument(String(documentState?.notePath || ''), String(documentState?.value || ''));
      }
      const seq = ++documentSetSeq;
      const scrollSeq = ++scrollRestoreSeq;
      if (tableController) tableController.close();
      mediaController?.close();
      coordinator.epoch += 1;
      coordinator.folds.clear(); coordinator.foldPositions.clear(); coordinator.records = [];
      coordinator.mermaidHeights?.clear();
      coordinator.cardsHeights?.clear();
      coordinator.quizHeights?.clear();
      imageTextController.setActive(false);
      if (pendingSourceMode !== null) { sourceMode = pendingSourceMode; pendingSourceMode = null; }
      if (pendingShortcutBindings !== null) {
        currentShortcutBindings = normalizedShortcutBindings(pendingShortcutBindings);
        pendingShortcutBindings = null;
      }
      if (pendingSelectionMatchHighlight !== null) {
        selectionMatchHighlight = pendingSelectionMatchHighlight;
        pendingSelectionMatchHighlight = null;
      }
      const value = documentState && typeof documentState.value === 'string' ? documentState.value : '';
      stopHeadingIndex(); headingIndexDirty = true;
      savedHeadingFolds = documentState?.headingFolds || [];
      coordinator.layout.restoring = !documentState?.beforePaint && !!normalizeViewportAnchor(documentState?.viewport);
      if (documentState?.beforePaint) coordinator.layout.signature = blockLayoutSignature(view, coordinator.layout);
      canvasHistoryPresent = /\.canvas/i.test(value);
      currentPath = String(documentState && documentState.notePath || '');
      const end = value.length;
      const anchor = clamp(documentState && documentState.anchor, 0, end);
      const head = clamp(documentState && documentState.head, 0, end);
      suppressChanges = true;
      try { view.setState(makeState(value, EditorSelection.range(anchor, head))); }
      finally { suppressChanges = false; savedHeadingFolds = []; }
      view.__relatumInputSession = inputSession;
      view.__relatumRevealHeadingSection = revealHeadingSection;
      inputSession.reset(view);
      queueHeadingIndex();
      extensionHost?.documentChanged();
      host.classList.toggle('is-source-mode', sourceMode);
      syncImageSelectionClass(view);
      if (view.hasFocus) view.dispatch({ effects: focusEffect.of(true) });
      const restoreDocumentScroll = () => {
        if (destroyed || seq !== documentSetSeq || !view.dom.isConnected) return;
        if (scrollSeq === scrollRestoreSeq) {
          if (normalizeViewportAnchor(documentState?.viewport)) restoreViewport(documentState.viewport,
            { isCurrent: documentState.viewportCurrent, immediate: documentState.beforePaint });
          else view.scrollDOM.scrollTop = Math.max(0, Number(documentState && documentState.scrollTop) || 0);
        }
        view.requestMeasure();
        if (documentState?.beforePaint) return;
        requestAnimationFrame(() => {
          if (destroyed || seq !== documentSetSeq || !view.dom.isConnected) return;
          view.dispatch({ effects: viewportParseRequestEffect.of(true) });
        });
      };
      if (documentState?.beforePaint) restoreDocumentScroll();
      else requestAnimationFrame(restoreDocumentScroll);
    }

    function pathRewriteChanges(value) {
      const before = serializedDocument(view.state.doc);
      if (before === value) return [];
      const oldLines = before.split('\n'), newLines = value.split('\n');
      const changes = [];
      const difference = (oldText, newText, offset) => {
        if (oldText === newText) return;
        let start = 0, end = 0;
        while (start < Math.min(oldText.length, newText.length) && oldText[start] === newText[start]) start++;
        while (end < Math.min(oldText.length, newText.length) - start
            && oldText[oldText.length - end - 1] === newText[newText.length - end - 1]) end++;
        changes.push({ from: offset + start, to: offset + oldText.length - end,
          insert: newText.slice(start, newText.length - end) });
      };
      // Path rewrites leave line breaks intact. Keep unrelated lines and their history.
      if (oldLines.length === newLines.length) {
        let offset = 0;
        oldLines.forEach((line, index) => { difference(line, newLines[index], offset); offset += line.length + 1; });
      } else difference(before, value, 0);
      return changes;
    }

    async function rewriteCanvasHistory(renamed, path, value) {
      if (inputPending()) await whenInputSettled();
      const oldPath = currentPath, original = view.state, scroll = view.scrollDOM.scrollTop;
      if (path && path !== oldPath) quizSession?.remap(oldPath, path);
      const move = (state, command) => {
        let next = state;
        const success = command({ state, dispatch(transaction) { next = transaction.state; } });
        return { success, state: next };
      };
      const past = [original], future = [];
      let state = original, result, count = 0;
      while ((result = move(state, CM.undo)).success) {
        state = result.state; past.push(state);
        if (++count % 20 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      state = original;
      while ((result = move(state, CM.redo)).success) {
        state = result.state; future.push(state);
        if (++count % 20 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      past.reverse(); currentPath = path || oldPath;
      const project = snapshot => {
        const before = snapshot.doc.toString();
        const after = window.MarkdownMini.rewriteCanvasReferences(before, oldPath, renamed || {}, currentPath);
        const changes = minimalChanges(before, after), mapping = snapshot.changes(changes);
        return { value: after, selection: EditorSelection.create(snapshot.selection.ranges.map(range => EditorSelection.range(mapping.mapPos(range.anchor), mapping.mapPos(range.head))), snapshot.selection.mainIndex) };
      };
      const first = project(past[0]); let rebuilt = makeState(first.value, first.selection), time = Date.now();
      const replay = snapshot => {
        const projected = project(snapshot), changes = minimalChanges(rebuilt.doc.toString(), projected.value);
        rebuilt = rebuilt.update({ changes, selection: projected.selection,
          annotations: Transaction.time.of(time += 1000), userEvent: 'input.canvas-reference-history' }).state;
      };
      past.slice(1).forEach(replay);
      let replayedFuture = 0;
      future.forEach(snapshot => { const before = rebuilt.doc; replay(snapshot); if (rebuilt.doc !== before) replayedFuture++; });
      for (let i = 0; i < replayedFuture; i++) rebuilt = move(rebuilt, CM.undo).state;
      if (typeof value === 'string' && rebuilt.doc.toString() !== value) {
        rebuilt = rebuilt.update({ changes: minimalChanges(rebuilt.doc.toString(), value), annotations: Transaction.addToHistory.of(false) }).state;
      }
      if (quizSession) {
        const changes = original.changes(pathRewriteChanges(rebuilt.doc.toString())), ranges = [];
        changes.iterChangedRanges((from, to) => ranges.push({ from, to }));
        quizSession.map(currentPath, (position, assoc) => changes.mapPos(position, assoc), ranges);
      }
      coordinator.epoch++; suppressChanges = true;
      try { view.setState(rebuilt); } finally { suppressChanges = false; }
      inputSession.reset(view); view.__relatumInputSession = inputSession;
      view.scrollDOM.scrollTop = scroll; view.requestMeasure();
    }

    function minimalChanges(before, value) {
      if (before === value) return [];
      let from = 0, end = 0;
      while (from < Math.min(before.length, value.length) && before[from] === value[from]) from++;
      while (end < Math.min(before.length, value.length) - from && before[before.length - end - 1] === value[value.length - end - 1]) end++;
      return [{ from, to: before.length - end, insert: value.slice(from, value.length - end) }];
    }

    async function setNotePath(path, value) {
      cancelReferenceMove?.();
      cancelMathPointerScroll();
      window.RelatumNoteLinkCompletion?.closeAll();
      highlightInputs.forEach(input => input.dismiss());
      if (destroyed) return;
      const next = String(path || '');
      if (inputPending()) {
        const sequence = documentSetSeq, previousPath = currentPath;
        return whenInputSettled().then(() => {
          if (!destroyed && sequence === documentSetSeq && currentPath === previousPath) return setNotePath(next, value);
        });
      }
      if (next !== currentPath && canvasHistoryPresent) {
        await rewriteCanvasHistory({}, next, value); return;
      }
      quizSession?.remap(currentPath, next);
      const changes = typeof value === 'string' ? pathRewriteChanges(value) : [];
      const scroll = view.scrollDOM.scrollTop;
      currentPath = next;
      coordinator.epoch += 1;
      suppressChanges = true;
      try {
        view.dispatch({ changes, effects: notePathEffect.of(currentPath),
          annotations: Transaction.addToHistory.of(false) });
      } finally { suppressChanges = false; }
      view.scrollDOM.scrollTop = scroll;
      view.requestMeasure();
    }

    function setSourceMode(active) {
      cancelReferenceMove?.();
      closeCardsTools();
      cancelMathPointerScroll();
      cancelViewportRestore(view.scrollDOM);
      window.RelatumNoteLinkCompletion?.closeAll();
      cancelMermaidOperation();
      highlightInputs.forEach(input => input.dismiss());
      const next = !!active;
      if (inputPending()) {
        pendingSourceMode = next;
        if (!inputSession.pending()) {
          whenInputSettled().then(() => {
            if (destroyed || pendingSourceMode === null) return;
            const queued = pendingSourceMode;
            pendingSourceMode = null;
            setSourceMode(queued);
          });
        }
        return;
      }
      if (next === sourceMode) return;
      sourceMode = next;
      if (tableController) tableController.close();
      mediaController?.close();
      if (next) imageTextController.setActive(false);
      coordinator.epoch += 1;
      const imageRange = next ? null : imageRangeForLiveMode(view.state);
      view.dispatch({
        selection: imageRange ? EditorSelection.range(imageRange.from, imageRange.to) : undefined,
        effects: [
        livePreviewCompartment.reconfigure(livePreviewExtensions()),
        markdownCompartment.reconfigure(markdownExtensions()),
        editorLabelCompartment.reconfigure(editorLabelExtension()),
        ],
      });
      host.classList.toggle('is-source-mode', sourceMode);
      syncImageSelectionClass(view);
      // Reconfiguring the live field does not produce a native focus event
      // when the source editor already owns focus. Reveal the active formula
      // in the newly created field as well.
      if (!sourceMode && view.hasFocus) view.dispatch({ effects: focusEffect.of(true) });
      view.requestMeasure();
    }

    function setShortcutBindings(bindings) {
      const next = normalizedShortcutBindings(bindings);
      if (inputPending()) {
        pendingShortcutBindings = next;
        if (!inputSession.pending()) {
          whenInputSettled().then(() => {
            if (destroyed || pendingShortcutBindings === null) return;
            const queued = pendingShortcutBindings;
            pendingShortcutBindings = null;
            setShortcutBindings(queued);
          });
        }
        return;
      }
      currentShortcutBindings = next;
      view.dispatch({ effects: shortcutCompartment.reconfigure(keymap.of(customKeyBindings())) });
    }

    function setSelectionMatchHighlight(enabled) {
      if (destroyed) return;
      const next = enabled === true;
      pendingSelectionMatchHighlight = next;
      if (inputPending()) {
        if (!selectionMatchHighlightWait) {
          selectionMatchHighlightWait = true;
          whenInputSettled().then(() => {
            selectionMatchHighlightWait = false;
            if (!destroyed && pendingSelectionMatchHighlight !== null) {
              setSelectionMatchHighlight(pendingSelectionMatchHighlight);
            }
          });
        }
        return;
      }
      pendingSelectionMatchHighlight = null;
      if (next === selectionMatchHighlight) return;
      selectionMatchHighlight = next;
      view.dispatch({ effects: selectionMatchHighlightCompartment.reconfigure(next ? highlightSelectionMatches() : []) });
    }

    function snapshot() {
      rememberQuizDocument();
      return inputSession.snapshot(view);
    }

    function commandContext() {
      const media = mediaController?.context();
      return { doc: media?.doc || view.state.doc, selection: media?.selection || view.state.selection, path: currentPath, ...(media ? { media } : {}) };
    }
    function applyMediaRemoval(changes, before) {
      if (destroyed || inputPending() || view.state.doc.toString() !== before) return false;
      const scroll = view.scrollDOM.scrollTop;
      view.dispatch({ changes, userEvent: 'delete.media-file', annotations: CM.isolateHistory.of('full') });
      view.scrollDOM.scrollTop = scroll;
      return true;
    }
    function clipboardSelection(text, html) {
      let changed = false;
      const transaction = view.state.changeByRange(range => {
        const markdown = safeOptions.clipboardText(text, html, () => ({
          before: view.state.doc.sliceString(0, range.from), after: view.state.doc.sliceString(range.to),
        }));
        changed = changed || markdown !== text;
        const insert = view.state.toText(markdown);
        return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(range.from + insert.length) };
      });
      return { transaction, changed };
    }
    function validCommandContext(context) {
      return !destroyed && !inputPending() && !imageTextController.active && (!context
        || (context.doc === view.state.doc && context.path === currentPath && context.selection.eq(view.state.selection)));
    }
    function queryCommand(name, context) {
      if (context?.media) return { enabled: !destroyed && context.path === currentPath && !!mediaController?.valid(context.media)
        && !name.startsWith('insert:') && (!/^(?:copy|cut)$/.test(name) || !context.selection.main.empty), checked: false };
      if (!validCommandContext(context)) return { enabled: false, checked: false };
      if (name === 'image:media') {
        const image = exactSelectedImageRange(view.state);
        return { enabled: !sourceMode && !!mediaController && !!image && !!view.state.field(blockField, false)?.specs.some(spec => spec.kind === 'image' && spec.from === image.from && spec.to === image.to), checked: false };
      }
      if (name.startsWith('highlight-color:')) {
        const color = name.slice(16);
        return { enabled: highlightColors.some(item => item.id === color) && view.state.selection.ranges.every(range => highlightAllowed(view.state, range)),
          checked: view.state.selection.ranges.every(range => inlineFormatSpans(view.state, range.from, range.to)
            .some(span => span.kind === 'highlight' && span.color === color && span.bodyFrom <= range.from && span.bodyTo >= range.to)) };
      }
      if (INLINE_FORMATS[name]) {
        const owner = formatInputOwners.get(view), main = view.state.selection.main;
        return { enabled: owner?.doc === view.state.doc && owner.kind === name && main.empty && main.head === owner.position
          || view.state.selection.ranges.every(range => inlineFormatAllowed(view.state, range, name)), checked: view.state.selection.ranges.every(range =>
          inlineFormatSpans(view.state, range.from, range.to).some(span => span.kind === name && (span.bodyFrom <= range.from && span.bodyTo >= range.to
            || span.from === range.from && span.to === range.to))) };
      }
      if (name === 'copy' || name === 'cut') return { enabled: view.state.selection.ranges.some((range) => !range.empty), checked: false };
      if (name === 'insert:link') return { enabled: linkInsertionAllowed(view.state), checked: false };
      if (name === 'insert:canvas' && !canvasEnabled()) return { enabled: false, checked: false };
      if (name === 'insert:database') return { enabled: !!options.database && !view.state.readOnly && view.state.selection.ranges.length === 1, checked: false };
      if (name === 'insert:html-embed') return { enabled: !!options.htmlEmbed?.native() && !view.state.readOnly && view.state.selection.ranges.length === 1, checked: false };
      if (name === 'insert:pdf-embed') return { enabled: !!options.pdfEmbed && !view.state.readOnly && view.state.selection.ranges.length === 1, checked: false };
      if (name === 'insert:cards-template') return { enabled: cardsTemplateAllowed(view.state), checked: false };
      if (name === 'insert:cards') return { enabled: view.state.selection.ranges.length === 1 && !protectedParagraph(view.state, paragraphLines(view.state)), checked: false };
      if (name === 'insert:table' || name === 'insert:rule' || name === 'insert:canvas') {
        const ends = view.state.selection.ranges.map((range) => view.state.doc.lineAt(range.to > range.from ? range.to - 1 : range.to).to);
        return { enabled: new Set(ends).size === ends.length, checked: false };
      }
      if (name.startsWith('paragraph:')) {
        const kind = name.slice(10), lines = paragraphLines(view.state);
        const meaningful = lines.filter((line) => line.text.trim());
        const matches = (line) => {
          const p = paragraphParts(line.text);
          if (kind === 'quote') return !!p.quote;
          if (kind === 'body') return !p.quote && !p.marker;
          if (kind === 'task') return p.checked != null;
          if (kind === 'bullet') return /^[-+*]\s/.test(p.marker) && p.checked == null;
          if (kind === 'ordered') return /^\d+[.)]\s/.test(p.marker);
          return p.marker.startsWith('#'.repeat(Number(kind.slice(-1))) + ' ');
        };
        return { enabled: !protectedParagraph(view.state, lines), checked: meaningful.length > 0 && meaningful.every(matches) };
      }
      return { enabled: true, checked: false };
    }
    function insertInlineLink(context, address, display, internal) {
      if (!queryCommand('insert:link', context).enabled) return 'selection';
      const state = view.state, { from, to } = state.selection.main, line = state.doc.lineAt(from);
      const { link, error } = window.MarkdownMini.noteSyntax.linkEdit(line.text, from - line.from, to - line.from, address, display, internal);
      if (error) return error;
      view.dispatch({ changes: { from, to, insert: link }, selection: EditorSelection.cursor(from + link.length),
        userEvent: 'input.link', scrollIntoView: true, annotations: CM.isolateHistory.of('full') });
      return '';
    }
    function executeCommand(name, context, text, html) {
      if (!queryCommand(name, context).enabled) return false;
      if (context?.media) return mediaController.command(name, context.media, text);
      if (name === 'image:media') {
        const image = exactSelectedImageRange(view.state), raw = view.state.doc.sliceString(image.from, image.to);
        const container = window.MarkdownMini.noteContainerSource(raw), prefix = container.prefix;
        const source = prefix + '> [!media]\n' + prefix + '> ' + container.text + '\n' + prefix + '>\n' + prefix + '> ';
        const position = image.from + source.length;
        view.dispatch({ changes: { from: image.from, to: image.to, insert: source }, selection: EditorSelection.cursor(position),
          userEvent: 'input.media-convert', annotations: CM.isolateHistory.of('full') });
        Promise.resolve().then(() => { if (!destroyed) mediaController.reveal(position); }); return true;
      }
      let done;
      if (name.startsWith('highlight-color:')) done = applyHighlightColor(view, name.slice(16));
      else if (name.startsWith('paragraph:')) done = paragraphCommand(view, name.slice(10));
      else if (name === 'insert:database') done = insertDatabaseBlock(view, view.state.selection.main.to, true);
      else if (name === 'insert:html-embed' || name === 'insert:pdf-embed') {
        const kind = name.slice(7);
        if (typeof text !== 'string' || attachmentOpeners[kind].exec('```' + kind + ' ' + text)?.[1] !== text) return false;
        done = insertReferenceBlock(view, view.state.selection.main.to, true, kind, text);
      }
      else if (name.startsWith('insert:')) done = insertBlockCommand(view, name.slice(7), document.documentElement.lang === 'en', text);
      else if (name === 'cut' && selectedMermaid(view)) done = deleteSelectedMermaid(view);
      else if (name === 'cut' || name === 'paste' || name === 'paste-plain') {
        // Windows clipboard reads may contain CRLF. Selection offsets must use
        // the same normalized document text as the inserted ChangeSet.
        const insert = view.state.toText(text || '');
        const transaction = name === 'paste' ? clipboardSelection(text || '', html).transaction
          : view.state.changeByRange((range) => ({ changes: { from: range.from, to: range.to, insert },
            range: EditorSelection.cursor(range.from + insert.length) }));
        view.dispatch(Object.assign({}, transaction, { userEvent: 'input.note-command', scrollIntoView: true })); done = true;
      } else if (name === 'select-all') { view.dispatch({ selection: EditorSelection.range(0, view.state.doc.length) }); done = true; }
      else if (shortcutRuns[name]) done = shortcutRuns[name](view);
      if (done) {
        view.focus();
        if (name === 'insert:table' && !sourceMode && tableController) tableController.editAtSelection(view);
        if (name === 'insert:cards' && !sourceMode) {
          const at = view.state.selection.main.from, spec = view.state.field(blockField, false)?.specs.find(item => item.kind === 'cards' && item.from <= at && item.to >= at);
          if (spec) view.dispatch({ effects: [focusEffect.of(true), mermaidEditEffect.of(spec.id)] });
        }
      }
      return !!done;
    }

    function replaceSelection(text) {
      if (inputPending()) {
        const path = currentPath;
        whenInputSettled().then(() => { if (!destroyed && path === currentPath) replaceSelection(text); });
        return;
      }
      const range = view.state.selection.main;
      const insert = String(text || '');
      view.dispatch({ changes: { from: range.from, to: range.to, insert }, selection: EditorSelection.cursor(range.from + insert.length), userEvent: 'input' });
      view.focus();
    }

    function createImageInsertion() {
      if (destroyed || inputPending() || imageTextController.active || view.state.readOnly) return null;
      const range = view.state.selection.main;
      const target = { from: range.from, to: range.to, valid: true, sequence: documentSetSeq, path: currentPath };
      imageInsertions.add(target);
      const valid = () => target.valid && !destroyed && target.sequence === documentSetSeq && target.path === currentPath;
      return {
        valid,
        dispose() { target.valid = false; imageInsertions.delete(target); },
        insert(text) {
          if (!valid() || inputPending() || imageTextController.active || view.state.readOnly) return false;
          const range = view.state.selection.main, insert = String(text || '');
          const follow = range.from === target.from && range.to === target.to && view.hasFocus;
          imageInsertions.delete(target); target.valid = false;
          view.dispatch({ changes: { from: target.from, to: target.to, insert },
            ...(follow ? { selection: EditorSelection.cursor(target.from + insert.length), scrollIntoView: true } : {}), userEvent: 'input.paste' });
          return true;
        },
      };
    }

    function revealPosition(position, options) {
      cancelMathPointerScroll();
      cancelViewportRestore(view.scrollDOM);
      scrollRestoreSeq++;
      const target = clamp(position, 0, view.state.doc.length);
      revealHeadingSection(target);
      if (!sourceMode && mediaController?.reveal(target, options?.end)) return;
      const effects = [];
      const blocks = view.state.field(blockField, false);
      const visual = blocks?.specs.find(spec => spec.kind === 'cards' && spec.from <= target && spec.to >= target);
      if (visual) effects.push(focusEffect.of(true), mermaidEditEffect.of(visual.id));
      if (options?.unfold) for (const spec of coordinator.records) {
        if (spec.kind === 'callout' && spec.from <= target && spec.to >= target) {
          coordinator.foldPositions.set(spec.from, false); effects.push(calloutFoldEffect.of({ id: spec.id, collapsed: false }));
        }
      }
      if (options?.align === 'start') effects.push(EditorView.scrollIntoView(target, { y: 'start', yMargin: 12 }));
      view.dispatch({ selection: options?.end != null ? EditorSelection.range(target, clamp(options.end, target, view.state.doc.length)) : EditorSelection.cursor(target), effects,
        scrollIntoView: options?.align !== 'start' });
      view.focus();
      if (!sourceMode) mediaController?.queueReveal(target, options?.end, view);
    }

    function setImageTextMode(active) {
      if (inputPending()) return false;
      return imageTextController.setActive(active, view);
    }

    function imageTextTarget() {
      const range = imageTextController.validActiveRange(view);
      if (!range) return null;
      const line = view.state.doc.lineAt(range.from);
      return { line: line.number, source: line.text };
    }

    function imageTextRenderedLines() {
      forceParsing(view, view.state.doc.length, 3000);
      const tree = syntaxTree(view.state);
      if (!tree || tree.length < view.state.doc.length) throw new Error('笔记语法尚未解析完成，请重试');
      const specs = scanBlockSpecs(view.state, 0, view.state.doc.length, [], tree);
      const images = specs.filter((spec) => spec.kind === 'image'
        && !specs.some((outer) => outer.kind !== 'image' && outer.from <= spec.from && outer.to >= spec.to))
        .map((spec) => view.state.doc.lineAt(spec.from).number);
      for (const spec of specs) if (spec.kind === 'media') {
        const model = window.MarkdownMini.parseMediaBlock(spec.source);
        if (model) images.push(view.state.doc.lineAt(spec.from + model.imageFrom).number);
      }
      return images.sort((a, b) => a - b);
    }

    async function exportImageTextPng() {
      const adapter = imageTextController.adapter;
      if (!adapter || !imageTextTarget()) throw new Error('请先选中图片');
      const { frame, image } = adapter;
      await image.decode();
      if (document.fonts) await document.fonts.ready;
      const width = image.naturalWidth, height = image.naturalHeight;
      if (!width || !height || width > 16384 || height > 16384 || width * height > 64 * 1024 * 1024) {
        throw new Error('图片尺寸过大或无法读取');
      }
      const rect = image.getBoundingClientRect();
      if (!rect.width || !rect.height) throw new Error('图片尚未显示');
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      try {
        const context = canvas.getContext('2d');
        if (!context) throw new Error('无法创建图片');
        // Freeze animated images before asynchronous SVG decoding.
        context.drawImage(image, 0, 0, width, height);
        const root = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
        root.style.cssText = `position:relative;width:${rect.width}px;height:${rect.height}px;transform-origin:0 0;transform:scale(${width / rect.width},${height / rect.height});`;
        frame.querySelectorAll('.note-image-text-box').forEach((label) => {
          if (label.hidden || label.classList.contains('note-image-text-measurer')) return;
          const box = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
          const style = getComputedStyle(label);
          // Only text presentation is exported; selection chrome never enters the PNG.
          ['position', 'box-sizing', 'width', 'height', 'min-width', 'max-width', 'padding',
            'left', 'top', 'transform', 'color', 'font-family', 'font-size', 'font-weight',
            'font-style', 'line-height', 'text-align', 'white-space', 'overflow-wrap',
            'word-break', 'letter-spacing', 'text-shadow', 'max-height', 'overflow'].forEach((key) => {
            box.style.setProperty(key, style.getPropertyValue(key));
          });
          // Freeze resolved geometry; the exported tree has no editor CSS variables.
          const labelRect = label.getBoundingClientRect();
          box.style.left = (labelRect.left - rect.left) + 'px';
          box.style.top = (labelRect.top - rect.top) + 'px';
          box.style.transform = 'none';
          box.style.overflow = 'hidden';
          const text = document.createElement('span');
          text.style.display = 'block';
          text.style.transform = `translate(${-label.scrollLeft}px, ${-label.scrollTop}px)`;
          text.textContent = label.textContent;
          box.appendChild(text);
          root.appendChild(box);
        });
        if (!root.childNodes.length) throw new Error('图片没有可合并的文字框');
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="${width}" height="${height}">${new XMLSerializer().serializeToString(root)}</foreignObject></svg>`;
        const overlay = new Image();
        overlay.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        await overlay.decode();
        context.drawImage(overlay, 0, 0);
        return await new Promise((resolve, reject) => canvas.toBlob((blob) => {
          if (blob) resolve(blob); else reject(new Error('PNG 生成失败'));
        }, 'image/png'));
      } finally { canvas.width = 0; canvas.height = 0; }
    }

    function imageTextCommand(name, value) {
      if (inputSession.pending()) return false;
      return imageTextController.command(String(name || ''), value);
    }

    function inputPending() {
      return inputSession.pending() || imageTextController.draftActive || !!imageTextController.switchFrame
        || !!(tableController && tableController.pending()) || !!mediaController?.pending();
    }

    function whenInputSettled() {
      return Promise.all([inputSession.whenSettled(), imageTextController.whenSettled(),
        tableController ? tableController.whenSettled() : Promise.resolve(true), mediaController?.whenSettled() || Promise.resolve(true)]);
    }

    return {
      setDocument, setNotePath, setSourceMode, setShortcutBindings, setSelectionMatchHighlight, setImageTextMode, imageTextCommand, snapshot, replaceSelection, revealPosition,
      captureViewport, restoreViewport, cancelViewportRestore() { cancelViewportRestore(view.scrollDOM); scrollRestoreSeq++; },
      prepareViewport() {
        const parsed = sourceMode || view.plugin(viewportParsePlugin)?.parseViewport(true);
        coordinator.layout.schedule();
        view.requestMeasure();
        return !!parsed;
      },
      headingSession: {
        index: setHeadingIndex,
        positions: () => [...view.state.field(sectionField).collapsed],
        restore(positions) {
          const { collapsed } = view.state.field(sectionField);
          const next = new Set(positions);
          if (next.size !== collapsed.size || [...next].some(position => !collapsed.has(position))) applyHeadingFolds(next);
        },
        reveal: revealHeadingSection,
        toggle(position) { toggleHeading(view, position); },
        setEnabled(enabled) {
          headingFolding = enabled;
          view.dispatch({ effects: headingSectionEnabledEffect.of(enabled), annotations: Transaction.addToHistory.of(false) });
          queueHeadingIndex();
        },
        headingAt(position) {
          const { sections } = view.state.field(sectionField);
          return sections.find(item => view.state.doc.lineAt(item.from).from <= position && position <= item.to);
        },
      },
      setExtensionsActive(active) {
        highlightActive = active !== false;
        if (!highlightActive) stopHeadingIndex(); else if (!headingIndexTimer) queueHeadingIndex();
        view.plugin(inlineMathPreview.plugin)?.sync();
        if (!highlightActive) { cancelMathPointerScroll(); highlightInputs.forEach(input => input.dismiss()); view.plugin(viewportParsePlugin)?.pause(); }
        else { view.plugin(viewportParsePlugin)?.schedule(); coordinator.layout.schedule(); }
        extensionHost?.setActive(active);
      },
      calloutSession: {
        get(position, fallback) { const spec = coordinator.records.find(item => view.state.doc.lineAt(item.from).from === position); return spec ? calloutCollapsed(spec, coordinator) : coordinator.foldPositions.has(position) ? coordinator.foldPositions.get(position) : fallback; },
        set(position, collapsed) { const spec = coordinator.records.find(item => view.state.doc.lineAt(item.from).from === position); coordinator.foldPositions.set(spec ? spec.from : position, collapsed); if (spec) view.dispatch({ effects: calloutFoldEffect.of({ id: spec.id, collapsed }) }); },
      },
      rewriteCanvasHistory,
      whenInputSettled, createImageInsertion, imageTextTarget, imageTextRenderedLines, exportImageTextPng,
      commandContext, queryCommand, executeCommand, insertInlineLink, applyMediaRemoval,
      get inputPending() { return inputPending(); },
      focus() { if (mediaController?.active()) mediaController.active().input.focus(); else view.focus(); },
      destroy() {
        stopHeadingIndex();
        cancelReferenceMove?.();
        cancelMathPointerScroll();
        cancelViewportRestore(view.scrollDOM);
        closeCardsTools();
        destroyed = true;
        imagePreviewPointer = null;
        view.dom.removeEventListener('pointerdown', rememberPreviewImage, true);
        view.dom.removeEventListener('dblclick', previewImage, true);
        view.dom.removeEventListener('dragover', dragOverDatabaseFiles, true);
        view.dom.removeEventListener('drop', dropDatabaseFiles, true);
        extensionHost?.destroy();
        imageInsertions.clear();
        databaseInsertions.clear();
        pendingSelectionMatchHighlight = null;
        serializedDoc = null; serializedValue = '';
        if (imageTextController.adapter) imageTextController.adapter.cancelDraft(true);
        imageTextController.setActive(false);
        imageTextSizer.destroy();
        if (tableController) tableController.destroy();
        mediaController?.destroy();
        inputSession.destroy();
        delete view.__relatumInputSession;
        window.removeEventListener('blur', cancelMermaidOperation);
        window.removeEventListener('pagehide', cancelMermaidOperation);
        window.removeEventListener('canvasdesktop:visibility', mermaidVisibility);
        document.removeEventListener('visibilitychange', mermaidVisibility);
        document.removeEventListener('relatum:start-workspacechange', cancelMermaidOperation);
        document.removeEventListener('relatum:languagechange', cardsLanguage);
        host.classList.remove('is-composing', 'has-image-selection', 'has-mermaid-selection', 'is-image-text-mode');
        coordinator.epoch += 1;
        view.destroy();
        coordinator.layout.clear();
        host.replaceChildren();
      },
      get view() { return view; },
    };
  }

  window.RelatumNoteLiveSyntax = {
    scanNoteHeadings,
    noteHeadingsFromString,
    headingSections,
    matchHeading,
    headingKey,
    escapeSectionPart,
    scanBlockSpecsFromString(source) {
      const state = EditorState.create({ doc: String(source || ''), extensions: [markdown({ base: markdownLanguage })] });
      return scanBlockSpecs(state, 0, state.doc.length).map((spec) => Object.assign({}, spec));
    },
    cardsTemplateAllowed(source, from, to = from) {
      const state = EditorState.create({ doc: String(source || ''), selection: EditorSelection.range(from, to), extensions: [markdown({ base: markdownLanguage })] });
      // A textarea has no viewport parser to prepare its distant caret position.
      return cardsTemplateAllowed(state, markdownLanguage.parser.parse(state.doc.toString()));
    },
    parseStandaloneImage,
    parseCalloutSource,
    fenceStart,
    fencedCodeBody,
    isRemoteTarget,
    isDangerousTarget,
    headingMarkerProjectionEnd,
    richBlockEditPosition,
  };
  window.RelatumNoteLiveEditor = { create, renderMarkdown, typesetMath };
  window.RelatumNoteLiveEditor.mountLinkFields = mountLinkFields;
  Object.assign(window.RelatumNoteLiveEditor, { loadNoteMermaid, hasDatabaseBlock, databaseIds, isDatabaseAttachmentFile,
    quizFence, renderFence: noteFence, attachCards: attachNoteCards, attachQuiz: attachNoteQuiz,
    remapQuiz(source, destination) { quizSession?.remap(source, destination); } });
  window.RelatumNoteLiveEditor.releaseReadingDocument = releaseReadingDocument;
  Object.assign(window.RelatumNoteLiveEditor, { readingMarkdownKey, prepareReadingMarkdown, mountReadingMarkdown,
    normalizeViewportAnchor, captureReadingViewport, restoreReadingViewport, cancelViewportRestore, alignViewportNow, viewportAligned,
    syncReadingDocument(host) { host?.__relatumReadingCode?.sync?.(); },
    renderSectionFragment, revealReadingHeading(host, position) { host?.__relatumReadingHeadingFolds?.reveal(position); } });
})();
