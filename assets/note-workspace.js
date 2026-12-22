// 起步页托管 Markdown 笔记库。文件树和编辑器保持直接、无感，首次进入时按需加载。
(function () {
  'use strict';
  const root = document.querySelector('[data-start-workspace-panel="notes"]');
  if (!root) return;
  function notePageVisible() {
    return !document.hidden && document.documentElement.dataset.desktopMinimized !== '1';
  }
  function noteWorkspaceVisible() { return state.active && !root.hidden && notePageVisible(); }
  let noteVisibilityEpoch = 0, notePageWasVisible = notePageVisible();
  // Settings keep their unique data-role after moving into the top-layer dialog.
  const $ = (selector, scope) => (scope || root).querySelector(selector)
    || (!scope ? document.querySelector('[data-role="note-settings-dialog"]')?.querySelector(selector) : null);
  const treeEl = $('[data-role="note-tree"]');
  const sidebarScroll = $('[data-role="note-sidebar-scroll"]');
  const notebookTreeEl = $('[data-role="note-notebook-tree"]');
  const treeRowIndexes = new Map([treeEl, notebookTreeEl].filter(Boolean).map((host) =>
    [host, { rows: new Map(), selectionPaths: new Set(), selectionKey: null }]));
  const notebooksContent = $('[data-role="note-notebooks-content"]');
  const sidePane = $('.note-links-pane');
  const NOTEBOOK_CONTAINER = 'CustomNotebook';
  const NOTEBOOK_COLORS = ['gray', 'blue', 'cyan', 'green', 'yellow', 'orange', 'red', 'purple'];
  let fileColorHost = null;
  let fileColorMutationChain = Promise.resolve();
  let fileColorWarning = '';
  let notebookSettingsTimer = 0, notebookSettingsChain = Promise.resolve(true), notebookSettingsPending = {};
  let notebookVisibilityBusy = false, notebookSettingsPanel = null, notebookEmptyHint = null;
  let notebookVisibilityPending = null;
  const notebookSettingsRows = new Map();
  const tabsEl = $('[data-role="note-tabs"]');
  const tabBar = $('.note-tab-bar');
  const tabActions = $('.note-tab-actions');
  const htmlTabPanel = $('[data-role="note-html-tab-panel"]');
  const pdfTabPanel = $('[data-role="note-pdf-tab-panel"]');
  const pdfNavigation = $('[data-role="note-pdf-navigation"]');
  const mobileTreeButton = $('.note-current-copy > .note-mobile-pane-button');
  const newTabButton = $('[data-note-action="new-tab"]');
  const closeAllTabsButton = $('[data-note-action="close-all-tabs"]');
  const noteSystem = window.RelatumNoteSystem;
  const tabMotionPreference = noteSystem?.motion || window.matchMedia('(prefers-reduced-motion: reduce)');
  const tabCloseAnimations = new Map();
  let tabCloseMotionPending = false, tabCloseClipActive = false, tabScrollFrame = 0, tabCloseMotionScrollLeft = 0;
  let tabCloseMotionUntil = 0, tabCloseScrollPending = null;
  const documentBody = $('.note-document-body');
  let editorHost = $('[data-role="note-editor"]');
  let fallbackEditor = $('[data-role="note-editor-fallback"]');
  let readingHost = $('[data-role="note-reading-view"]');
  const documentSurfaceTemplate = editorHost.parentElement.cloneNode(true);
  const surfaceRoles = ['note-editor', 'note-editor-fallback', 'note-reading-view', 'note-inline-title-shell', 'note-inline-title'];
  let documentSurface, preparingSurface, documentFontRevision = 0;
  const parkedSurfaces = new Map();
  let readingProjectionCache = null;
  const READING_PROJECTION_MIN_CHARS = 128 * 1024;
  const READING_PROJECTION_BYTES = 4 * 1024 * 1024;
  const FIRST_PAINT_BUDGET = 120;
  const IMAGE_LAYOUT_LIMIT = 12;
  function surfaceBudget() {
    return noteSystem?.surfaceBudget?.() ?? { count: 0, chars: 0, elements: 0 };
  }
  const empty = $('[data-role="note-empty"]');
  const inlineTitleTemplate = $('[data-role="note-inline-title-template"]');
  const focusToggle = $('[data-note-action="toggle-focus"]');
  const expandAllButton = $('[data-note-action="toggle-all-folders"]');
  const viewToggle = $('[data-role="note-view-toggle"]');
  const currentMenuButton = $('[data-note-action="current-menu"]');
  const imageTextToggle = $('[data-role="note-image-text-toggle"]');
  const imageTextTools = $('[data-role="note-image-text-tools"]');
  const documentStatusEl = $('[data-role="note-document-status"]');
  const wordCountEl = $('[data-role="note-word-count"]');
  const characterCountEl = $('[data-role="note-character-count"]');
  const currentPathEl = $('[data-role="note-current-path"]');
  const outgoingEl = $('[data-role="note-outgoing"]');
  const backlinksEl = $('[data-role="note-backlinks"]');
  const outgoingCountEl = $('[data-role="note-outgoing-count"]');
  const backlinksCountEl = $('[data-role="note-backlink-count"]');
  const contextMenu = $('[data-role="note-context-menu"]', document);
  const toastEl = $('[data-role="note-toast"]', document);
  const modalHost = $('[data-role="note-modal-host"]', document);
  let activeNoteModal = null;
  const errorBar = $('[data-role="note-error"]');
  const sideTitle = $('[data-role="note-side-title"]');
  const linksContent = $('[data-role="note-links-content"]');
  const canvasSettingsContent = $('[data-role="note-canvas-settings"]');
  const guideContent = $('[data-role="note-guide"]');
  const outlineContent = $('[data-role="note-outline"]');
  const aiContent = $('[data-role="note-ai"]');
  let aiController = null, aiLoader = null, aiSequence = 0, aiSettingsHost = null, aiChatHost = null, sidePreferences = null;
  let aiSettingsCategory = '', aiDialogReturning = false, aiPageHiding = false;
  let noteOutline = null, outlineLoader = null, outlineLoadSequence = 0;
  const settingsTrigger = $('[data-note-action="toggle-settings"]');
  const settingsPop = $('[data-role="note-settings-pop"]');
  const settingsShortcutList = $('[data-role="note-shortcut-list"]');
  const settingsShortcutStatus = $('[data-role="note-shortcut-status"]');
  const selectionMatchHighlightToggle = $('[data-role="note-selection-match-highlight"]');
  const headingFoldArrowsSelect = $('[data-role="note-heading-fold-arrows"]');
  const imagePathStyleSelect = $('[data-role="note-image-path-style"]');
  const databasePdfOpenSelect = $('[data-role="note-database-pdf-open"]');
  const sortTrigger = $('[data-note-action="toggle-sort"]');
  const sortMenu = $('[data-role="note-sort-menu"]');
  const libraryTrigger = $('[data-note-action="toggle-library-settings"]');
  const librarySettings = $('[data-role="note-library-settings"]');
  const librarySortOptions = $('[data-role="note-library-sort-options"]');
  const libraryNameSortOptions = $('[data-role="note-library-name-sort-options"]');
  const libraryNamePrioritySetting = $('[data-role="note-library-name-priority-setting"]');
  const libraryNamePriority = $('[data-role="note-library-name-priority"]');
  const libraryAdvancedSortButton = $('[data-role="note-library-sort-advanced"]');
  const libraryAdvancedSort = $('#note-library-advanced-sort');
  const librarySharedPrefixSetting = $('[data-role="note-library-shared-prefix-setting"]');
  const librarySharedPrefixPriority = $('#note-tree-shared-prefix-priority');
  const libraryNameOptions = $('[data-role="note-library-name-options"]');
  const libraryNameField = $('[data-role="note-library-name-field"]');
  const libraryNameInput = $('[data-role="note-library-name-input"]');
  const libraryNamePreview = $('[data-role="note-library-name-preview"]');
  const libraryNameError = $('[data-role="note-library-name-error"]');
  let settingsDialog = null, canvasStylePanel = null, guideController = null, guideLoader = null, guideSequence = 0;
  let settingsChoices = null, themeLayoutAnchor = null, themeLayoutSequence = 0;
  let linkCompletionSettings = null;
  const themeSelect = $('[data-role="note-theme"]');
  const chartPaletteSelect = $('[data-role="note-chart-palette"]');
  const listOptions = $('.note-list-options');
  const listStyleKey = 'canvas:noteOrderedList:v1';
  const listStyles = ['rounded', 'classic', 'circle'];
  let listStyle = 'circle';
  try {
    const saved = localStorage.getItem(listStyleKey);
    if (listStyles.includes(saved)) listStyle = saved;
  } catch (_) {}
  root.dataset.listStyle = listStyle;
  const appleSelectionSetting = $('[data-role="note-apple-selection-setting"]');
  const appleSelectionSelect = $('[data-role="note-apple-selection"]');
  const GUIDE_TOPIC_KEY = 'canvas:noteGuideTopic:v1';
  const GUIDE_TOPICS = ['callout', 'markdown', 'mermaid', 'quiz', 'cards', 'media', 'html', 'pdf'];
  let guideTopic = 'callout';
  try { const saved = localStorage.getItem(GUIDE_TOPIC_KEY); if (GUIDE_TOPICS.includes(saved)) guideTopic = saved; } catch (_) {}
  let liveEditor = null;
  let noteDatabase = null, noteDatabaseLoader = null, noteDatabaseManagement = false;
  function syncNoteDatabase() {
    noteDatabase?.setActive(state.current?.path || '', noteWorkspaceVisible() && state.viewMode !== 'source'
      && !graphPresentation && !browserResultsActive());
  }
  function loadNoteDatabase() {
    if (noteDatabase) return Promise.resolve(noteDatabase);
    if (noteDatabaseLoader) return noteDatabaseLoader;
    const script = document.createElement('script'); script.src = 'note-database.js'; script.async = true;
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'note-database.css';
    const ready = element => new Promise((resolve, reject) => {
      element.onload = resolve; element.onerror = reject;
    });
    noteDatabaseLoader = Promise.all([ready(css), ready(script)]).then(() => {
      noteDatabase = window.RelatumNoteDatabase.create({ language,
        pending(path, databaseId) {
          const target = state.current?.path === path ? state.current : state.documentCache.get(path);
          if (!target || !hasPendingEdits(target)) return false;
          target.savedDatabaseIds ??= window.RelatumNoteLiveEditor.databaseIds(target.databaseBaseline);
          return !target.savedDatabaseIds.has(databaseId);
        },
        onOpenNote: path => openNote(path, { reuseActiveTab: false }),
        openPdfInternally: () => databasePdfOpen === 'internal',
        onOpenPdf: (attachment, isSourceCurrent) => openAttachment('pdf', { ...attachment, source: 'database' }, { isSourceCurrent }),
        onError: error => { if (noteWorkspaceVisible()) showToast(error.message || tr('saveFailed'), 'error'); },
        onNotice: message => { if (noteWorkspaceVisible()) showToast(message); },
        onDirtyChange: () => desktopDirty(hasPendingEdits()), confirm: confirmNoteDatabase,
        confirmEdit: (message, isCurrent) => confirmNoteDatabase(message, isCurrent, true),
      });
      syncNoteDatabase();
      return noteDatabase;
    }).catch(() => {
      script.remove(); css.remove(); noteDatabaseLoader = null;
      throw new Error(language() === 'en' ? 'Could not load the database tools.' : '无法加载数据库工具。');
    });
    document.head.append(css, script);
    return noteDatabaseLoader;
  }
  const noteDatabaseHost = {
    mount(element, options) {
      let disposed = false, unmount;
      const mount = () => loadNoteDatabase().then(database => {
        if (!disposed) unmount = database.mount(element, options);
      }).catch(error => {
        if (disposed) return;
        const retry = document.createElement('button'); retry.type = 'button';
        retry.textContent = error.message;
        retry.addEventListener('click', mount, { once: true }); element.replaceChildren(retry);
      });
      mount();
      return () => { disposed = true; unmount?.(); };
    },
  };
  const attachmentIsCurrent = (path, mode) => state.current?.path === path && mode === state.viewMode && noteWorkspaceVisible()
    && !noteMovePromise && !graphPresentation && !browserResultsActive();
  let embedStyles;
  function loadEmbedStyle(file) {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = file;
    return new Promise((resolve, reject) => {
      css.onload = resolve;
      css.onerror = () => { css.remove(); reject(new Error(file)); };
      document.head.append(css);
    });
  }
  function loadEmbedStyles() {
    return embedStyles ||= loadEmbedStyle('note-html-embed.css').catch(error => { embedStyles = null; throw error; });
  }
  let noteHtmlEmbeds, noteHtmlLoader, noteEmbedCleaning = false, noteHtmlImporting = false;
  function loadNoteHtmlEmbeds() {
    if (noteHtmlLoader) return noteHtmlLoader;
    const script = document.createElement('script');
    script.src = 'note-html-embed.js';
    const ready = new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => reject(new Error(script.src));
    });
    noteHtmlLoader = Promise.all([ready, loadEmbedStyles(), import('./note-embed-resize.js')]).then(([, , { startEmbedResize }]) => {
      noteHtmlEmbeds = window.RelatumNoteHtmlEmbed.create({ language, startEmbedResize, async whenSettled() {
        await whenEditorInputSettled();
        return !editorInputPending();
      },
        isCurrent: attachmentIsCurrent });
      return noteHtmlEmbeds;
    }).catch(error => { script.remove(); noteHtmlLoader = null; throw error; });
    document.head.append(script);
    return noteHtmlLoader;
  }
  const noteHtmlHost = {
    native: () => typeof window.pywebview?.api?.note_html === 'function',
    mount(element, options) {
      let disposed = false, unmount;
      loadNoteHtmlEmbeds().then(controller => {
        if (!disposed) unmount = controller.mount(element, { ...options, onOpen: attachment => openAttachment('html', attachment) });
      }).catch(() => { if (!disposed) element.textContent = language() === 'en' ? 'Unable to load HTML preview' : '无法加载 HTML 预览'; });
      return () => { disposed = true; unmount?.(); };
    },
  };
  let notePdfReader, notePdfLoader, pdfStyles, pdfImport;
  let noteChoicesLoader;
  function loadNoteChoices() {
    if (noteChoicesLoader) return noteChoicesLoader;
    const script = window.RelatumReviewControls ? null : document.createElement('script');
    const ready = script && new Promise((resolve, reject) => {
      script.src = 'review-controls.js';
      script.onload = resolve;
      script.onerror = () => reject(new Error(script.src));
      document.head.append(script);
    });
    const styles = document.querySelector('link[href="review-controls.css"]')?.sheet || loadEmbedStyle('review-controls.css');
    noteChoicesLoader = Promise.all([ready, styles]).catch(error => {
      script?.remove(); noteChoicesLoader = null; throw error;
    });
    return noteChoicesLoader;
  }
  function loadNotePdfReader() {
    if (notePdfLoader) return notePdfLoader;
    pdfStyles ||= loadEmbedStyle('note-pdf-reader.css').catch(error => { pdfStyles = null; throw error; });
    notePdfLoader = Promise.all([import('./note-pdf-reader.js'), loadEmbedStyles(), pdfStyles]).then(([module]) =>
      notePdfReader = module.create({
        language, isCurrent: attachmentIsCurrent, icon: noteIcon,
        onDirty: () => desktopDirty(hasPendingEdits()), confirmReload: confirmPdfAnnotationReload, notify: showToast,
        saveAttachment: /^win/i.test(navigator.userAgentData?.platform || navigator.platform)
          ? window.CanvasDesktop?.saveNotePdfAttachment : undefined,
      })
    ).catch(error => { notePdfLoader = null; throw error; });
    return notePdfLoader;
  }
  const notePdfHost = {
    mount(element, options) {
      let disposed = false, unmount;
      const mount = () => loadNotePdfReader().then(controller => {
        if (!disposed) unmount = controller.mount(element, { ...options, onOpen: attachment => openAttachment('pdf', attachment) });
      }).catch(() => {
        if (disposed) return;
        const retry = document.createElement('button');
        retry.type = 'button'; retry.textContent = language() === 'en' ? 'Retry PDF preview' : '重试 PDF 预览';
        retry.addEventListener('click', mount, { once: true }); element.replaceChildren(retry); options.onLayout?.();
      });
      void mount();
      return () => { disposed = true; unmount?.(); };
    },
  };
  let noteBrowser = null, browserLoader = null, browserSequence = 0, browserIntent = false;
  let browserFolderIndex = null, browserFolderSize = -1, browserFolderPaths = [];
  let treeNameLocale = '', treeNameComparator = null;
  function browserFolders() {
    const index = state.entryIndex;
    if (browserFolderIndex !== index || browserFolderSize !== index.size) {
      browserFolderIndex = index; browserFolderSize = index.size;
      browserFolderPaths = Array.from(index.values()).filter(entry => entry.kind === 'folder' && entry.path !== NOTEBOOK_CONTAINER).map(entry => entry.path);
    }
    return browserFolderPaths;
  }
  let noteGraph = null, noteGraphLoader = null, noteGraphIntentSequence = 0;
  let noteGraphForeground = false;
  function backgroundTargetChanged(cancel = false) {
    document.dispatchEvent(new CustomEvent('relatum:note-graph-target', { detail: { cancel } }));
  }
  async function withNoteBusy(task) {
    const release = window.RelatumBackgroundPreparation?.beginBusy();
    try { return await task(); } finally { release?.(); }
  }
  const GRAPH_TAB = 'relatum:graph-tab:v1';
  const HTML_TAB_PREFIX = 'relatum:html-tab:v1:';
  const PDF_TAB_PREFIX = 'relatum:pdf-tab:v1:';
  const AUTO_INTERACT_RESTORED_HTML_LIMIT = 3;
  const attachmentTabs = new Map();
  let attachmentTabMount = null, attachmentTabIntent = 0, pdfTreeState = null;
  const graphHost = $('[data-role="note-graph-panel"]');
  const graphEnabled = () => !window.RelatumFeatureRuntime || window.RelatumFeatureRuntime.enabled('notes.graph');
  let graphPresentation = false, graphSidebar = null;
  let sideCloseTask = null, sideMotionSequence = 0;
  let noteMovePromise = null, noteMovePaths = null;
  let noteTreeDragRow = null, notebookDropRunning = false;
  let noteOpenAttempt = null, noteNavigationSequence = 0;
  const canvasEnabled = () => !window.RelatumFeatureRuntime || window.RelatumFeatureRuntime.enabled('notes.canvas');
  const aiEnabled = () => !window.RelatumFeatureRuntime || window.RelatumFeatureRuntime.enabled('notes.ai');
  const sideAvailable = id => (id !== 'canvas' || canvasEnabled()) && (id !== 'ai' || aiEnabled());
  const sidePages = () => sidePreferences?.visible() || ['notebooks', 'outline', 'canvas', 'guide', 'links', 'ai'].filter(sideAvailable);
  async function flushCanvases(background) {
    if (!window.RelatumNoteCanvas) return true;
    const ok = await window.RelatumNoteCanvas.flushAll({ settle: !background });
    if (!ok) showSaveError(language() === 'en' ? 'Canvas changes could not be saved.' : '画布保存失败，草稿已保留。');
    return ok;
  }
  async function waitForNoteMove(path) {
    const tab = attachmentTabs.get(path);
    if (tab) path = tab.path;
    while (noteMovePromise) {
      const operation = noteMovePromise, paths = noteMovePaths;
      if (await operation && paths && typeof path === 'string') path = mapPath(path, paths.source, paths.destination);
    }
    return tab ? attachmentTabKey(tab.kind, path, tab.id, tab.source) : path;
  }
  const browserNavigation = $('[data-role="note-browser-navigation"]');
  const browserDisclosure = $('[data-role="note-browser-disclosure"]');
  const browserResults = $('[data-role="note-browser-results"]');
  const browserBack = $('[data-role="note-browser-back"]');
  const browserToggle = $('[data-note-action="toggle-browser"]');
  const graphToggle = $('[data-note-action="toggle-graph"]');
  function updateNoteGraphSession(source, destination) {
    if (destination === undefined) noteGraph?.prune(source);
    else noteGraph?.remap(source, destination);
  }
  function isGraphTab(tab) { return tab === GRAPH_TAB; }
  function isAttachmentTab(tab) { return typeof tab === 'string' && (tab.startsWith(HTML_TAB_PREFIX) || tab.startsWith(PDF_TAB_PREFIX)); }
  function attachmentTabKey(kind, path, id, source) {
    return (kind === 'pdf' ? PDF_TAB_PREFIX : HTML_TAB_PREFIX)
      + JSON.stringify(source === 'database' ? [path, id, source] : [path, id]);
  }
  function isSpecialTab(tab) { return isGraphTab(tab) || isBlankTab(tab) || isAttachmentTab(tab); }

  function setPdfNavigation(show, showFiles = false) {
    if (!pdfNavigation || show === !!pdfTreeState) return;
    if (show) {
      pdfTreeState = { scroll: sidebarScroll?.scrollTop || 0, overlay: root.classList.contains('tree-overlay-open') };
      closeWorkspacePopovers();
      root.classList.add('tree-overlay-open');
    }
    pdfNavigation.hidden = !show;
    pdfNavigation.inert = !show;
    pdfNavigation.parentElement.classList.toggle('is-pdf-navigation', show);
    if (!show) {
      root.classList.toggle('tree-overlay-open', pdfTreeState.overlay || showFiles && matchMedia('(max-width: 760px)').matches);
      if (sidebarScroll) sidebarScroll.scrollTop = pdfTreeState.scroll;
      pdfTreeState = null;
      if (showFiles) treeEl.focus({ preventScroll: true });
    }
  }

  function releaseAttachmentTab() {
    if (!attachmentTabMount) return;
    const mount = attachmentTabMount;
    attachmentTabMount = null;
    if (mount.tab.kind === 'pdf') {
      mount.reader?.dispose();
      setPdfNavigation(false);
    } else mount.dispose?.();
    mount.panel.replaceChildren();
  }

  function syncAttachmentTab() {
    if (!htmlTabPanel) return;
    const tab = state.initialized && !browserResultsActive() ? attachmentTabs.get(state.activeTab) : null;
    const show = !!tab;
    const pdf = tab?.kind === 'pdf', panel = pdf ? pdfTabPanel : htmlTabPanel;
    const canMount = tab && !noteMovePromise && noteWorkspaceVisible();
    if (attachmentTabMount && (!canMount || attachmentTabMount.tab !== tab || attachmentTabMount.interactive !== tab.interactive)) {
      releaseAttachmentTab();
    }
    root.classList.toggle('note-html-tab-active', show);
    tabActions?.toggleAttribute('data-ui-tooltip-disabled', show);
    htmlTabPanel.hidden = htmlTabPanel.inert = !show || pdf;
    if (pdfTabPanel) pdfTabPanel.hidden = pdfTabPanel.inert = !pdf;
    if (tab) panel.setAttribute('aria-label', tab.name);
    if (mobileTreeButton) {
      if (show && mobileTreeButton.parentElement !== tabActions) tabActions?.prepend(mobileTreeButton);
      if (!show && mobileTreeButton.parentElement === tabActions) currentPathEl?.before(mobileTreeButton);
    }
    if (!canMount || attachmentTabMount) return;
    const mount = { tab, panel, interactive: tab.interactive };
    attachmentTabMount = mount;
    const isCurrent = () => attachmentTabMount === mount && attachmentTabs.get(state.activeTab) === tab
      && noteWorkspaceVisible() && !noteMovePromise && !browserResultsActive();
    const ready = pdf ? Promise.all([loadNotePdfReader(), loadNoteChoices()]).then(([reader]) => reader) : loadNoteHtmlEmbeds();
    ready.then(controller => {
      if (!isCurrent()) return;
      const result = controller.mountTab(panel, { ...tab, isCurrent, onName(name) {
        if (tab.name === name) return;
        tab.name = name;
        panel.setAttribute('aria-label', name);
        persistTabs(); renderTabs();
      }, ...(pdf ? {
        navigation: pdfNavigation, onNavigation: setPdfNavigation,
        onOpenExternal: tab.source === 'database' && /^win/i.test(navigator.userAgentData?.platform || navigator.platform)
          ? () => post('/api/open-external', { note: tab.path, target: tab.id, kind: 'note-database-attachment' })
          : undefined,
        onNavigationPreference(preference) {
          if (!isCurrent()) return;
          tab.pdfNavigation = preference;
          persistTabs();
        },
        onPosition: position => { tab.resume = position; },
      } : {}) });
      if (pdf) mount.reader = result;
      else mount.dispose = result;
    }).catch(() => {
      if (!isCurrent()) return;
      const status = document.createElement('p');
      status.className = 'note-html-tab-status';
      status.setAttribute('role', 'status');
      status.textContent = pdf ? (language() === 'en' ? 'Unable to load PDF viewer ' : '无法加载 PDF 阅读器 ')
        : (language() === 'en' ? 'Unable to load HTML preview' : '无法加载 HTML 预览');
      if (pdf) {
        const retry = document.createElement('button');
        retry.type = 'button'; retry.textContent = language() === 'en' ? 'Retry' : '重试';
        retry.onclick = () => { releaseAttachmentTab(); syncAttachmentTab(); };
        status.append(retry);
      }
      panel.replaceChildren(status);
    });
  }

  async function activateAttachmentTab(key, options, attachment) {
    if (!htmlTabPanel || !noteWorkspaceVisible()) return false;
    const existing = attachmentTabs.get(key);
    if (!existing && !attachment) return false;
    if (attachment && (state.current?.path !== attachment.path || state.openingPath || noteMovePromise)) return false;
    const navigation = ++noteNavigationSequence;
    cancelNoteOpen();
    const intent = ++attachmentTabIntent, previousTab = state.activeTab, previous = state.current;
    const openSequence = state.openSeq, visibility = noteVisibilityEpoch;
    const current = () => navigation === noteNavigationSequence && intent === attachmentTabIntent && state.activeTab === previousTab && state.current === previous
      && state.openSeq === openSequence && visibility === noteVisibilityEpoch && noteWorkspaceVisible()
      && (!attachment || state.current?.path === attachment.path)
      && (!options?.isSourceCurrent || options.isSourceCurrent())
      && !state.openingPath && !noteMovePromise && attachmentTabs.get(key) === existing;
    if (key !== previousTab) {
      if (!(await finishInlineTitle()) || !current() || !(await flushCanvases()) || !current()) return false;
      if (options?.isSourceCurrent && (!(await noteDatabase.whenInputSettled(attachment.path)) || !current())) return false;
      if (editorInputPending()) await whenEditorInputSettled();
      if (!current() || editorInputPending() || (previous && !options?.skipSave && !(await flushSave(previous)))) return false;
      if (!current()) return false;
      rememberEditorState(previous);
    }
    const tab = existing || { ...attachment, interactive: false };
    if (!existing) { attachmentTabs.set(key, tab); state.tabs.push(key); }
    if (tab.kind === 'html' && options?.userSelected) tab.interactive = true;
    if (tab.kind === 'pdf' && attachment?.page) {
      tab.resume = { ...tab.resume, page: attachment.page, fraction: 0 };
      if (attachmentTabMount?.tab === tab) attachmentTabMount.reader?.jump(attachment.page);
    }
    if (noteBrowser) noteBrowser.showDocument();
    if (key !== previousTab) {
      if (options?.closeFrom === previousTab) removeOpenTab(previousTab);
      state.activeTab = key;
      clearCurrent({ keepTabs: true, keepActiveTab: true, keepCache: true });
    } else syncAttachmentTab();
    if (!options?.noFocus && options?.userSelected) (tab.kind === 'pdf' ? pdfTabPanel : htmlTabPanel).focus({ preventScroll: true });
    return true;
  }

  function openAttachment(kind, attachment, options) {
    const key = attachmentTabKey(kind, attachment.path, attachment.id, attachment.source);
    return activateAttachmentTab(key, { userSelected: true, ...options }, { ...attachment, kind });
  }

  function remapAttachmentTabs(source, destination) {
    let changed = false;
    for (const [key, tab] of Array.from(attachmentTabs)) {
      const path = mapPath(tab.path, source, destination);
      if (tab.path === path) continue;
      const next = attachmentTabKey(tab.kind, path, tab.id, tab.source);
      attachmentTabs.delete(key);
      attachmentTabs.set(next, { ...tab, path });
      state.tabs[state.tabs.indexOf(key)] = next;
      if (state.activeTab === key) state.activeTab = next;
      changed = true;
    }
    if (!changed) return;
    state.tabs = Array.from(new Set(state.tabs));
    persistTabs();
    renderTabs();
  }
  function graphContentActive() {
    return graphEnabled() && graphPresentation && isGraphTab(state.activeTab) && noteWorkspaceVisible()
      && !browserResultsActive();
  }
  function effectiveSideMode() { return graphPresentation ? 'notebooks' : state.sideMode; }
  function setGraphPresentation(show) {
    if (graphPresentation === show) return;
    const tabMotion = tabCloseAnimations.size ? captureTabCloseMotion(true) : null;
    cancelSideClose();
    graphPresentation = show;
    if (show) {
      graphSidebar = { open: root.classList.contains('links-overlay-open'), mode: state.sideMode };
      root.classList.remove('links-overlay-open');
    } else {
      noteGraphIntentSequence++; noteGraph?.deactivate();
      if (graphSidebar) root.classList.toggle('links-overlay-open', graphSidebar.open);
      graphSidebar = null;
    }
    root.classList.toggle('note-graph-active', show);
    if (graphHost) { graphHost.hidden = !show; graphHost.inert = !show; }
    updateSidePanel(); updateGraphToggle();
    scheduleSideClose();
    playTabCloseMotion(tabMotion);
    document.dispatchEvent(new Event('relatum:usage-target'));
  }
  function graphLoadStatus(error) {
    const message = graphHost?.querySelector('[data-role="note-graph-load-message"]');
    if (!message) return;
    message.querySelector('span').textContent = error ? (error.message || tr('readFailed'))
      : language() === 'en' ? 'Loading notebook graph…' : '正在读取笔记图谱…';
    const retry = message.querySelector('button'); retry.hidden = !error; retry.textContent = language() === 'en' ? 'Retry' : '重试';
  }
  async function resumeNoteGraph() {
    if (!graphContentActive()) return false;
    const sequence = noteGraphIntentSequence, scope = state.notebookRoot;
    graphLoadStatus();
    try {
      const graph = await loadNoteGraph();
      if (sequence !== noteGraphIntentSequence || !graphContentActive() || scope !== state.notebookRoot) return false;
      return await graph.activate();
    } catch (error) {
      if (sequence === noteGraphIntentSequence && graphContentActive()) graphLoadStatus(error);
      return false;
    }
  }
  function updateGraphToggle() {
    if (!graphToggle) return;
    const selected = state.notebookRoot !== null;
    const label = selected ? (language() === 'en' ? 'Notebook graph' : '笔记本图谱')
      : (language() === 'en' ? 'Select a notebook first' : '请先选择笔记本');
    graphToggle.hidden = !graphEnabled(); graphToggle.disabled = !selected || !graphEnabled();
    graphToggle.removeAttribute('title');
    graphToggle.dataset.uiTooltip = label; graphToggle.dataset.uiTooltipSource = label;
    graphToggle.setAttribute('aria-label', label);
    graphToggle.setAttribute('aria-controls', 'note-graph-panel');
    graphToggle.setAttribute('aria-expanded', String(graphPresentation));
  }
  async function prepareNoteGraph() {
    await waitForNoteMove();
    if (!(await beforeBrowse())) return false;
    const scope = state.notebookRoot;
    for (const cached of Array.from(state.documentCache.values())) {
      if (cached !== state.current && notebookRootForPath(cached.path) === scope
          && hasPendingEdits(cached) && !(await flushSave(cached))) return false;
    }
    return noteWorkspaceVisible() && scope === state.notebookRoot;
  }
  async function loadNoteGraph(settings = {}) {
    if (!settings.waitForIdle) { noteGraphForeground = true; window.RelatumBackgroundPreparation?.wake(); }
    if (!graphEnabled()) return null;
    if (noteGraph) return noteGraph;
    if (!noteGraphLoader) noteGraphLoader = (async () => {
      for (const [name, exported] of [['graph-gl.js', 'GraphGL'], ['graph-engine.js', 'GraphEngine'],
        ['note-graph.js', 'RelatumNoteGraph']]) {
        if (window[exported]) continue;
        if (settings.waitForIdle) await settings.waitForIdle(window.RelatumBackgroundPreparation?.signal,
          () => noteGraphForeground);
        await new Promise((resolve, reject) => {
          const script = document.createElement('script'); script.src = name; script.async = true;
          script.onload = () => {
            if (window[exported]) resolve();
            else { script.remove(); reject(new Error(tr('readFailed'))); }
          };
          script.onerror = () => { script.remove(); reject(new Error(tr('readFailed'))); };
          document.head.appendChild(script);
        });
      }
      noteGraph = window.RelatumNoteGraph.create({ host: graphHost, request, language,
        getRoot: () => state.notebookRoot, isActive: graphContentActive,
        onSelect: (path, valid) => openNote(path, { reuseActiveTab: false, graphGuard: valid }),
        showError: (message) => showToast(message || tr('readFailed'), 'error'),
      });
      if (!noteGraph) throw new Error(tr('readFailed'));
      return noteGraph;
    })().catch((error) => { noteGraphLoader = null; noteGraphForeground = false; throw error; });
    return noteGraphLoader;
  }
  async function activateGraphTab(options) {
    if (!graphEnabled()) return false;
    if (!noteWorkspaceVisible()) return false;
    const navigation = ++noteNavigationSequence;
    cancelNoteOpen();
    if (!(await finishInlineTitle()) || navigation !== noteNavigationSequence) return false;
    if (graphPresentation && !browserResultsActive()) {
      await resumeNoteGraph();
      if (!options?.noFocus && graphContentActive()) graphHost?.focus({ preventScroll: true });
      return true;
    }
    const sequence = ++noteGraphIntentSequence;
    const scope = state.notebookRoot, previousTab = state.activeTab, previousDocument = state.current;
    try {
      await loadNoteGraph();
      if (!(await prepareNoteGraph())) return false;
      if (navigation !== noteNavigationSequence || sequence !== noteGraphIntentSequence || !noteWorkspaceVisible() || scope !== state.notebookRoot
          || state.activeTab !== previousTab || state.current !== previousDocument
          || options?.closeFrom && !state.tabs.includes(GRAPH_TAB)) return false;
      if (noteBrowser) noteBrowser.showDocument();
      if (!state.tabs.includes(GRAPH_TAB)) state.tabs.push(GRAPH_TAB);
      if (options?.closeFrom === previousTab) removeOpenTab(previousTab);
      state.activeTab = GRAPH_TAB;
      clearCurrent({ keepTabs: true, keepActiveTab: true, keepCache: true });
      await resumeNoteGraph();
      if (!options?.noFocus && graphContentActive()) graphHost?.focus({ preventScroll: true });
      return true;
    } catch (error) { if (sequence === noteGraphIntentSequence) showToast(error.message || tr('readFailed'), 'error'); return false; }
  }
  function toggleNoteGraph() {
    if (state.notebookRoot !== null) activateGraphTab();
  }
  function browserResultsActive() {
    return root.classList.contains('note-browser-showing-results');
  }
  function noteActionAvailable(name) {
    if (browserResultsActive() && ['toggle-source', 'toggle-notebooks', 'current-menu'].includes(name)) return false;
    return true;
  }
  function updateBrowserControls() {
    updateNotebookRootLabel();
    updateExpandAllButton();
    updateViewToggle();
    if (sortTrigger) sortTrigger.disabled = !noteActionAvailable('toggle-sort');
  }
  const recentFiles = new Map();
  try { JSON.parse(localStorage.getItem('canvas:noteRecentFiles:v1') || '[]').slice(-200).forEach(([path, time]) => { if (typeof path === 'string' && Number.isFinite(time)) recentFiles.set(path, time); }); } catch (error) {}
  function persistRecent() {
    const entries = Array.from(recentFiles).sort((a, b) => b[1] - a[1]).slice(0, 200);
    recentFiles.clear(); entries.forEach(([path, time]) => recentFiles.set(path, time));
    try { localStorage.setItem('canvas:noteRecentFiles:v1', JSON.stringify(entries)); } catch (error) {}
  }
  function recordRecent(path) { recentFiles.set(path, Date.now()); persistRecent(); }
  async function beforeBrowse() {
    if (!(await finishInlineTitle())) return false;
    if (state.renamePath && !(await finishInlineRename())) return false;
    if (editorInputPending()) await whenEditorInputSettled();
    if (!(await flushSave())) return false;
    rememberEditorState(state.current);
    closeWorkspacePopovers();
    if (liveEditor) liveEditor.setImageTextMode(false);
    return true;
  }
  function showBrowserResults(show) {
    root.classList.toggle('note-browser-showing-results', show);
    $('.note-document-body')?.toggleAttribute('inert', show || !!noteMovePromise);
    updateBrowserControls();
    updateEditorVisibility();
    if (!show && graphPresentation) resumeNoteGraph();
    syncOutline();
  }
  async function loadNoteBrowser() {
    if (noteBrowser) return noteBrowser;
    if (!browserLoader) browserLoader = (async () => {
      if (!window.RelatumNoteBrowser) await new Promise((resolve, reject) => {
        const script = document.createElement('script'); script.src = 'note-browser.js'; script.async = true;
        script.onload = resolve; script.onerror = () => reject(new Error(tr('readFailed'))); document.head.appendChild(script);
      });
      noteBrowser = window.RelatumNoteBrowser.create({ root, navigation: browserNavigation, results: browserResults, back: browserBack,
        request, query: (query, options) => post('/api/note-query', query, options), language, icon: noteIcon,
        getEntries: () => flattenEntries(state.entries, []), getRecent: () => Object.fromEntries(recentFiles),
        getFolderPaths: browserFolders,
        pruneRecent: (paths) => {
          const missing = new Set(paths.map(path => path.normalize('NFC').toLocaleLowerCase()));
          let changed = false;
          for (const path of recentFiles.keys()) if (missing.has(path.normalize('NFC').toLocaleLowerCase())) { recentFiles.delete(path); changed = true; }
          if (changed) persistRecent();
        },
        getNotebooks: () => notebookRoots().map(entry => ({ path: entry.path, name: entry.name })), getIndexState: () => state.indexState,
        beforeBrowse, showResults: showBrowserResults, openNote: openSearchNote,
        onPopoverOpen: () => closeWorkspacePopovers(),
        onCanvasContextMenu: openCanvasContextMenu,
        closeCanvasContextMenu: () => { if (contextMenu?.dataset.source === 'browser-canvas') closeContextMenu({ instant: true }); },
        canvasEnabled, revealCanvas: (path) => post('/api/notes-canvas/reveal', { path }), showError: (message) => showToast(message, 'error'),
      });
      return noteBrowser;
    })().catch((error) => { browserLoader = null; throw error; });
    return browserLoader;
  }
  function updateBrowserToggle() {
    if (!browserToggle) return;
    const label = language() === 'en' ? (browserIntent ? 'Collapse note browsing' : 'Expand note browsing') : (browserIntent ? '收起笔记浏览' : '展开笔记浏览');
    browserToggle.setAttribute('aria-label', label); browserToggle.removeAttribute('title');
    browserToggle.dataset.uiTooltip = label; browserToggle.dataset.uiTooltipSource = label;
    browserToggle.setAttribute('aria-pressed', String(browserIntent)); browserToggle.setAttribute('aria-expanded', String(browserIntent));
  }
  let browserCloseTimer = 0;
  const browserMotion = tabMotionPreference;
  function finishBrowserCollapse() {
    if (!browserIntent) browserDisclosure.hidden = true;
  }
  function setBrowserDisclosure(open) {
    clearTimeout(browserCloseTimer);
    browserDisclosure.inert = !open; browserDisclosure.setAttribute('aria-hidden', String(!open));
    if (!open && browserDisclosure.contains(document.activeElement)) browserToggle.focus({ preventScroll: true });
    if (open && browserDisclosure.hidden) {
      browserDisclosure.hidden = false;
      // Establish the collapsed height once. CSS reverses ongoing transitions
      // from their current progress; neither navigation nor tree rows remount.
      if (!browserMotion.matches) void browserDisclosure.offsetHeight;
    }
    browserDisclosure.classList.toggle('is-open', open);
    if (!open) {
      if (browserMotion.matches) finishBrowserCollapse();
      else browserCloseTimer = setTimeout(finishBrowserCollapse, 240);
    }
  }
  browserDisclosure.addEventListener('transitionend', (event) => {
    if (event.target === browserDisclosure && event.propertyName === 'grid-template-rows') finishBrowserCollapse();
  });
  browserMotion.addEventListener('change', () => { if (browserMotion.matches) { clearTimeout(browserCloseTimer); finishBrowserCollapse(); } });
  // A disclosure click must leave the current native input/IME host focused.
  // Capture before editor outside-click handlers can settle their drafts.
  window.addEventListener('pointerdown', (event) => {
    if (event.button === 0 && browserToggle.contains(event.target)) { event.preventDefault(); event.stopPropagation(); }
  }, true);
  async function setBrowserMode(enabled, tag) {
    if (!state.active) return;
    const sequence = ++browserSequence; browserIntent = enabled;
    root.classList.toggle('note-browser-mode', enabled);
    try { localStorage.setItem('canvas:noteSidebarView:v1', enabled ? 'browse' : 'tree'); } catch (error) {}
    updateBrowserToggle();
    if (noteBrowser) noteBrowser.setNavigationOpen(enabled);
    if (!enabled) { setBrowserDisclosure(false); return; }
    if (!noteWorkspaceVisible()) return;
    try {
      const browser = await loadNoteBrowser();
      if (sequence !== browserSequence || !noteWorkspaceVisible()) return;
      browser.activate({ navigationOpen: true }); setBrowserDisclosure(true);
      if (tag) await browser.browseTag(tag);
    } catch (error) {
      if (sequence !== browserSequence || !noteWorkspaceVisible()) return;
      browserIntent = false; root.classList.remove('note-browser-mode'); setBrowserDisclosure(false);
      if (noteBrowser) noteBrowser.setNavigationOpen(false);
      try { localStorage.setItem('canvas:noteSidebarView:v1', 'tree'); } catch (storageError) {}
      updateBrowserToggle(); showToast(error.message || tr('readFailed'), 'error');
    }
  }
  let bodyMenuContext = null, bodyMenuSubmenu = null, bodyMenuParent = null;
  let imageCopyController = null;
  let contextOpen = false, contextFrame = 0, contextTimer = 0, contextSequence = 0, contextReturnFocus = null;
  let contextTooltipBlocked = false;
  let submenuFrame = 0, submenuTimer = 0, closingSubmenu = null;
  let settingsMotionSequence = 0, libraryMotionSequence = 0;
  let statisticsTimer = 0, statisticsFrame = 0, statisticsJob = null;
  let prefetchEpoch = 0, prefetchRunning = false, hoverPrefetchTimer = 0, hoverPrefetchPath = '';

  const ACTIVE_PATH_KEY = 'canvas:noteActivePath:v1';
  const ACTIVE_TAB_KEY = 'canvas:noteActiveTab:v1';
  const OPEN_TABS_KEY = 'canvas:noteOpenTabs:v1';
  const EXPANDED_KEY = 'canvas:noteExpandedFolders:v1';
  const NOTE_VIEW_KEY = 'canvas:noteView:v1';
  const SELECTION_MATCH_HIGHLIGHT_KEY = 'canvas:noteSelectionMatchHighlight:v1';
  const NOTE_IMAGE_PATH_STYLE_KEY = 'canvas:noteImagePathStyle:v1';
  const DATABASE_PDF_OPEN_KEY = 'canvas:noteDatabasePdfOpen:v1';
  const VIEW_STATES_KEY = 'canvas:noteViewStates:v1';
  const HEADING_FOLDING_KEY = 'canvas:noteHeadingFolding:v1';
  const DEFAULT_HEADING_FOLD_ARROWS = 'hover';
  let headingFoldArrows = DEFAULT_HEADING_FOLD_ARROWS;
  try {
    const stored = localStorage.getItem(HEADING_FOLDING_KEY);
    if (stored === 'always' || stored === '1') headingFoldArrows = 'always';
    else if (stored === 'never' || stored === '0') headingFoldArrows = 'never';
  } catch (error) {}
  root.dataset.headingFoldArrows = headingFoldArrows;

  function foldViewState(view) {
    if (!Array.isArray(view.headingFolds) || !view.headingFolds.length || typeof view.headingRevision !== 'string' || !view.headingRevision) return {};
    const headingFolds = view.headingFolds.filter(position => Number.isInteger(position) && position >= 0).slice(0, 512);
    return headingFolds.length ? { headingFolds, headingRevision: view.headingRevision } : {};
  }
  const IMAGE_TEXT_DEFAULTS_KEY = 'canvas:noteImageTextDefaults:v1';
  const NOTE_FOCUS_KEY = 'canvas:noteFocusMode:v1';
  const TREE_SORT_KEY = 'canvas:noteTreeSort:v1';
  const TREE_NAME_PRIORITY_KEY = 'canvas:noteTreeNamePriority:v1';
  const TREE_SHARED_PREFIX_PRIORITY_KEY = 'canvas:noteTreeSharedPrefixPriority:v1';
  const NEW_NAME_KEY = 'canvas:noteNewName:v1';
  const SORT_MODES = ['name-asc', 'name-desc', 'modified-desc', 'modified-asc', 'created-desc', 'created-asc'];
  const NAME_PRIORITIES = ['auto', 'han', 'digit', 'latin'];
  // Same Unicode 17 ideograph blocks as name_prefix_group in notes_index.py.
  const NAME_PRIORITY_MATCHERS = {
    han: /^[\u3007\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2EE5F}\u{2F800}-\u{2FA1F}\u{30000}-\u{3347F}]/u,
    digit: /^[0-9０-９]/u,
    latin: /^[A-Za-zＡ-Ｚａ-ｚ]/u,
  };
  const IMAGE_TEXT_SIZES = ['sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'];
  const IMAGE_TEXT_COLORS = ['black', 'white', 'yellow', 'orange', 'red', 'purple', 'blue', 'cyan', 'green', 'gray'];
  const NOTE_SHORTCUTS = window.RelatumNoteShortcuts || null;
  const VIEW_STATES_LIMIT = 200;
  const VIEW_STATES_DELAY = 750;
  const viewStates = new Map();
  let viewportRestoreSequence = 0;
  let deferredViewportDocument = null;
  let viewStatesTimer = 0;
  let viewStatesDirty = false;
  const SAVE_DELAY = 350;
  const RETRY_DELAY = 2200;
  const EXTERNAL_SYNC_DELAYS = [2000, 4000, 8000, 16000, 30000];
  const TREE_MOTION_MS = 220;
  const FOCUS_MOTION_MS = 320;
  const DOCUMENT_CACHE_LIMIT = 24;
  const DOCUMENT_CACHE_BYTES = 16 * 1024 * 1024;
  const BLANK_TAB_PREFIX = 'relatum:blank-tab:';
  const IMAGE_RE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;
  const SVG_MIME = 'image/svg+xml';
  const SVG_UPLOAD_LIMIT = 4 * 1024 * 1024;
  const CLIPBOARD_IMAGE_HTML_LIMIT = SVG_UPLOAD_LIMIT * 3 + 4096;
  const CLIPBOARD_IMAGE_SUFFIXES = new Map([
    ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'],
    ['image/gif', 'gif'], ['image/bmp', 'bmp'], [SVG_MIME, 'svg'],
  ]);
  const COPY = {
    'zh-CN': {
      loading: '正在读取笔记库…', emptyTree: '还没有笔记', select: '选择一篇笔记', readFailed: '读取笔记失败',
      saveFailed: '保存失败，请检查磁盘空间或目录权限', newNote: '新建笔记', newFolder: '新建文件夹', rename: '重命名',
      moveFailed: '移动失败', explorer: '在系统资源管理器中显示', openLibrary: '在资源管理器中打开笔记库',
      canvasExplorer: '在系统资源管理器中打开',
      openExplorer: '在资源管理器中打开',
      assets: '打开伴生素材目录', recycle: '移到系统回收站', recycled: '已移到系统回收站', refresh: '刷新',
      refreshed: '笔记库已刷新', copyPath: '复制库内路径', copied: '路径已复制', open: '打开', createHere: '在此新建笔记',
      createFolderHere: '新建子文件夹', noAssets: '当前笔记还没有伴生素材', revealFailed: '无法在资源管理器中显示',
      importFailed: '导入失败', imported: '已导入 {count} 篇笔记', unsupportedSkipped: '已跳过 {count} 个不支持的文件',
      uploadFailed: '图片保存失败', imageUploadTooLarge: '图片过大（上限 40MB）', svgUploadTooLarge: 'SVG 图片过大（上限 4MiB）', linkWarnings: '已移动；{count} 个歧义双链保持原样', ambiguous: '同名笔记不唯一',
      imageCopyFailed: '复制图片失败，请检查图片是否可读取及剪贴板权限。', imageCopyTooLarge: '图片尺寸过大，无法复制。',
      clipboardSvgInvalid: '无法读取剪贴板中的 SVG 图片。',
      missing: '尚未创建', noOutgoing: '当前笔记没有出链', noBacklinks: '当前笔记没有反向链接',
      cancel: '取消',
      externalOpenFailed: '无法打开外部链接',
      expandFolder: '展开文件夹', collapseFolder: '收起文件夹', duplicateTitle: '已经存在一个同名文件',
      expandAll: '全部展开', collapseAll: '全部收起',
      titleRequired: '文件名不能为空', words: '{count} 个词', characters: '{count} 个字符', newTab: '新标签页', closeTab: '关闭标签页', closeAllTabs: '关闭所有笔记标签',
      enterFocus: '隐藏顶部栏', exitFocus: '显示顶部栏',
      livePreview: '实时预览', sourceMode: '源码模式', readingMode: '阅读模式',
      switchToSource: '切换到源码模式', switchToLive: '切换到实时预览',
      imageText: '图片文字', addImageText: '添加文字', editImageText: '编辑文字框', deleteImageText: '删除文字框', mergeImageText: '合并为图片',
      sort: '排序', librarySettings: '笔记库设置', librarySort: '文件树排序', newNameSetting: '新建笔记命名',
      sortNameAsc: '文件名 (A-Z)', sortNameDesc: '文件名 (Z-A)', sortModifiedDesc: '编辑时间（从新到旧）', sortModifiedAsc: '编辑时间（从旧到新）',
      sortCreatedDesc: '创建时间（从新到旧）', sortCreatedAsc: '创建时间（从旧到新）',
      namePriority: '文件名开头优先', namePriorityHint: '在同一目录的笔记中，所选开头始终排在前面。',
      namePriority_auto: '按界面语言（默认）', namePriority_han: '汉字开头优先', namePriority_digit: '数字开头优先', namePriority_latin: '英文字母开头优先',
      namePrioritySaveFailed: '无法保存文件名开头优先设置，请重试。',
      advancedSort: '高级排序', sharedPrefixPriority: '相同前缀后优先',
      sharedPrefixPriorityHint: '例如「课程-A」与「课程-中」会比较「课程-」之后的字符。',
      sharedPrefixPriority_han: '汉字优先', sharedPrefixPriority_digit: '数字优先', sharedPrefixPriority_latin: '英文字母优先',
      sharedPrefixPrioritySaveFailed: '无法保存相同前缀后优先设置，请重试。',
      timestampName: '日期 + 时间', customName: '自定义名称', customNameLabel: '名称（不含 .md）', defaultCustomName: '未命名笔记',
      namePreview: '新建示例：{name}', invalidNewName: '请输入有效文件名；不能包含路径或 Windows 禁用字符',
      libraryReset: '恢复默认', libraryResetTitle: '恢复笔记库设置默认值？',
      libraryResetCopy: '重置文件树排序和新建笔记命名。',
    },
    en: {
      loading: 'Reading notes…', emptyTree: 'No notes yet', select: 'Select a note', readFailed: 'Could not read notes',
      saveFailed: 'Could not save. Check disk space and folder permissions.', newNote: 'New note', newFolder: 'New folder', rename: 'Rename',
      moveFailed: 'Move failed', explorer: 'Show in File Explorer', openLibrary: 'Open notes folder in File Explorer',
      canvasExplorer: 'Open in File Explorer',
      openExplorer: 'Open in File Explorer',
      assets: 'Open companion assets', recycle: 'Move to Recycle Bin', recycled: 'Moved to Recycle Bin', refresh: 'Refresh',
      refreshed: 'Notes refreshed', copyPath: 'Copy vault path', copied: 'Path copied', open: 'Open', createHere: 'New note here',
      createFolderHere: 'New subfolder', noAssets: 'This note has no companion assets',
      revealFailed: 'Could not show this item in File Explorer', importFailed: 'Import failed', imported: 'Imported {count} notes',
      unsupportedSkipped: 'Skipped {count} unsupported files', uploadFailed: 'Could not save image', imageUploadTooLarge: 'Image is too large (40MB limit)', svgUploadTooLarge: 'SVG image is too large (4MiB limit)',
      imageCopyFailed: 'Could not copy image. Check that the image is readable and clipboard access is allowed.', imageCopyTooLarge: 'This image is too large to copy.',
      clipboardSvgInvalid: 'Could not read the SVG image from the clipboard.',
      linkWarnings: 'Moved; {count} ambiguous links were unchanged', ambiguous: 'Duplicate note name', missing: 'Not created',
      noOutgoing: 'No outgoing links', noBacklinks: 'No backlinks', cancel: 'Cancel',
      externalOpenFailed: 'Could not open external link',
      expandFolder: 'Expand folder', collapseFolder: 'Collapse folder', duplicateTitle: 'A file with the same name already exists',
      expandAll: 'Expand all', collapseAll: 'Collapse all',
      titleRequired: 'A filename is required', words: '{count} words', characters: '{count} characters', newTab: 'New tab', closeTab: 'Close tab', closeAllTabs: 'Close all note tabs',
      enterFocus: 'Hide top bar', exitFocus: 'Show top bar',
      livePreview: 'Live Preview', sourceMode: 'Source mode', readingMode: 'Reading mode',
      switchToSource: 'Switch to source mode', switchToLive: 'Switch to Live Preview',
      imageText: 'Image text', addImageText: 'Add text', editImageText: 'Edit text box', deleteImageText: 'Delete text box', mergeImageText: 'Merge into image',
      sort: 'Sort', librarySettings: 'Library settings', librarySort: 'File tree sorting', newNameSetting: 'New note naming',
      sortNameAsc: 'File name (A-Z)', sortNameDesc: 'File name (Z-A)', sortModifiedDesc: 'Modified (newest first)', sortModifiedAsc: 'Modified (oldest first)',
      sortCreatedDesc: 'Created (newest first)', sortCreatedAsc: 'Created (oldest first)',
      namePriority: 'File name prefix priority', namePriorityHint: 'Notes with the selected prefix type come first in each folder.',
      namePriority_auto: 'Follow interface language (default)', namePriority_han: 'Han characters first', namePriority_digit: 'Digits first', namePriority_latin: 'English letters first',
      namePrioritySaveFailed: 'Could not save file name prefix priority. Please retry.',
      advancedSort: 'Advanced sorting', sharedPrefixPriority: 'After a shared prefix',
      sharedPrefixPriorityHint: 'For example, compare the characters after “Course-” in “Course-A” and “Course-中”.',
      sharedPrefixPriority_han: 'Han characters first', sharedPrefixPriority_digit: 'Digits first', sharedPrefixPriority_latin: 'English letters first',
      sharedPrefixPrioritySaveFailed: 'Could not save shared prefix priority. Please retry.',
      timestampName: 'Date + time', customName: 'Custom name', customNameLabel: 'Name (without .md)', defaultCustomName: 'Untitled',
      namePreview: 'Example: {name}', invalidNewName: 'Enter a valid file name without paths or Windows-reserved characters',
      libraryReset: 'Reset', libraryResetTitle: 'Restore default Library settings?',
      libraryResetCopy: 'Reset file tree sorting and new note naming.',
    },
  };
  const state = {
    active: false, initialized: false, treeRendered: false, entries: [], current: null, selectedFolder: '', selectedPath: '', rootTargeted: false, expanded: new Set(), sideMode: 'notebooks',
    notebookRoot: '', notebookExpanded: new Set(), notebookColors: {}, notebookVisible: {}, notebookSettingsLoaded: false, notebookTreeDirty: true, notebookPruning: new Map(),
    editGeneration: 0, saveTimer: 0, retryTimer: 0, saveChain: Promise.resolve(true), saveRunning: false,
    openSeq: 0, refreshSeq: 0, externalSeq: 0, linksSeq: 0, linksRefreshTimer: 0, linksRefreshSuspended: false, draggedPath: '', renamePath: '', renameOriginal: '',
    importRunning: false, renameError: '', renameDraft: null, renameCommitPromise: null, renameTree: 'files', lastMoveError: '',
    openingPath: '', documentGeneration: 0, documentCache: new Map(), loadPromises: new Map(), entryIndex: new Map(), prefetchTimer: 0,
    initializePromise: null, tabs: [], activeTab: '', renderedActiveTab: '', draggedTabPath: '', titleRenamePromise: null, lastMoveCode: '',
    externalSyncTimer: 0, externalSyncFailures: 0, externalSyncUnchanged: 0, treeMetadataSignature: '', externalSyncChain: Promise.resolve(true), recycleRunning: false,
    focusMode: document.body.classList.contains('note-focus-mode'), focusMotionTimer: 0, focusMotionSeq: 0,
    viewMode: 'live', selectionMatchHighlight: false, settingsOpen: false, recordingShortcutCommand: '',
    treeSort: 'modified-desc', treeNamePriority: 'auto', treeSharedPrefixPriority: 'auto',
    newName: { mode: 'timestamp', baseName: '' }, libraryPanel: '', libraryPanelTimers: {}, pendingTreeReorder: false, renderedOrder: '',
    imageText: {
      available: false, active: false, armed: false, selectedId: '', size: 'md', color: 'white', canDelete: false,
      toggleSeq: 0, toggleIntent: null,
    },
    shortcutBindings: NOTE_SHORTCUTS ? NOTE_SHORTCUTS.load() : {},
  };
  try { const stored = JSON.parse(localStorage.getItem(EXPANDED_KEY) || '[]'); if (Array.isArray(stored)) state.expanded = new Set(stored); } catch (error) {}
  try {
    const stored = JSON.parse(localStorage.getItem(OPEN_TABS_KEY) || '[]');
    if (Array.isArray(stored)) {
      for (const item of stored) {
        if (typeof item === 'string' && !isAttachmentTab(item)) state.tabs.push(item);
        else if (['html', 'pdf'].includes(item?.kind) && typeof item.path === 'string' && /\.md$/i.test(item.path)
            && typeof item.id === 'string' && typeof item.name === 'string' && item.name) {
          const { kind, path, id, name, source } = item;
          const valid = source === 'database' ? kind === 'pdf' && /^[0-9a-f]{32}$/.test(id)
            : (source === undefined || source === 'embed') && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
          if (!valid) continue;
          const key = attachmentTabKey(kind, path, id, source);
          const tab = { kind, path, id, name, source, interactive: false };
          if (kind === 'pdf' && item.pdfNavigation) {
            tab.pdfNavigation = {
              mode: item.pdfNavigation.mode === 'pages' ? 'pages' : 'files',
              view: item.pdfNavigation.view === 'outline' ? 'outline' : 'thumbnails',
            };
          }
          attachmentTabs.set(key, tab);
          state.tabs.push(key);
        }
      }
      state.tabs = Array.from(new Set(state.tabs));
    }
  } catch (error) {}
  const restoredHtmlTabs = Array.from(attachmentTabs.values()).filter(tab => tab.kind === 'html');
  if (restoredHtmlTabs.length <= AUTO_INTERACT_RESTORED_HTML_LIMIT) {
    for (const tab of restoredHtmlTabs) tab.interactive = true;
  }
  if (!graphEnabled()) state.tabs = state.tabs.filter(path => !isGraphTab(path));
  try { const stored = localStorage.getItem(ACTIVE_TAB_KEY) || ''; if (state.tabs.includes(stored)) state.activeTab = stored; } catch (error) {}
  try { state.viewMode = normalizeViewMode(localStorage.getItem(NOTE_VIEW_KEY)); } catch (error) {}
  try { state.selectionMatchHighlight = localStorage.getItem(SELECTION_MATCH_HIGHLIGHT_KEY) === '1'; } catch (error) {}
  let noteImagePathStyle = 'relative';
  try { if (localStorage.getItem(NOTE_IMAGE_PATH_STYLE_KEY) === 'filename') noteImagePathStyle = 'filename'; } catch (_) {}
  let databasePdfOpen = 'internal';
  try { if (localStorage.getItem(DATABASE_PDF_OPEN_KEY) === 'external') databasePdfOpen = 'external'; } catch (_) {}
  try { const savedSort = localStorage.getItem(TREE_SORT_KEY); if (SORT_MODES.includes(savedSort)) state.treeSort = savedSort; } catch (error) {}
  try { const savedPriority = localStorage.getItem(TREE_NAME_PRIORITY_KEY); if (NAME_PRIORITIES.includes(savedPriority)) state.treeNamePriority = savedPriority; } catch (error) {}
  try { const savedPriority = localStorage.getItem(TREE_SHARED_PREFIX_PRIORITY_KEY); if (NAME_PRIORITIES.includes(savedPriority)) state.treeSharedPrefixPriority = savedPriority; } catch (error) {}
  try {
    const savedName = JSON.parse(localStorage.getItem(NEW_NAME_KEY) || '{}');
    const baseName = savedName && normalizeCustomBase(savedName.baseName);
    if (baseName) state.newName = { mode: savedName.mode === 'custom' ? 'custom' : 'timestamp', baseName };
  } catch (error) {}
  try {
    const stored = JSON.parse(localStorage.getItem(IMAGE_TEXT_DEFAULTS_KEY) || '{}');
    if (IMAGE_TEXT_SIZES.includes(stored.size)) state.imageText.size = stored.size;
    if (IMAGE_TEXT_COLORS.includes(stored.color)) state.imageText.color = stored.color;
  } catch (error) {}
  try {
    const stored = JSON.parse(localStorage.getItem(VIEW_STATES_KEY) || '[]');
    if (Array.isArray(stored)) stored.slice(-VIEW_STATES_LIMIT).forEach((entry) => {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[0] || !entry[1]) return;
      const view = entry[1];
      if (![view.anchor, view.head, view.scrollTop].every((value) => Number.isFinite(value) && value >= 0)) return;
      const viewport = normalizeViewport(view.viewport);
      viewStates.set(entry[0], { anchor: Math.floor(view.anchor), head: Math.floor(view.head), scrollTop: view.scrollTop,
        ...(viewport ? { viewport } : {}), ...foldViewState(view) });
    });
  } catch (error) {}

  function noteSettingsCopy(key) {
    const english = language() === 'en';
    const copy = {
      listen: ['按下快捷键', 'Press shortcut'],
      unassigned: ['未设置', 'Unassigned'],
      duplicate: ['该快捷键已在此命令中', 'This shortcut is already assigned here'],
      invalid: ['请使用 Ctrl/Cmd、Alt，或独立功能键', 'Use Ctrl/Cmd, Alt, or a function key'],
      conflict: ['与“{name}”冲突', 'Conflicts with “{name}”'],
    };
    return (copy[key] || ['', ''])[english ? 1 : 0];
  }

  function notebookCopy(key) {
    const labels = {
      notebooks: ['笔记本', 'Notebooks'], links: ['链接', 'Links'], canvas: ['画布', 'Canvas'], guide: ['引导', 'Guide'], outline: ['大纲', 'Outline'], ai: ['AI', 'AI'],
      create: ['新建笔记本', 'New notebook'], close: ['关闭侧栏', 'Close sidebar'],
      expandSide: ['展开', 'Expand'], collapseSide: ['收起', 'Collapse'],
      expandSideLabel: ['展开右侧面板', 'Expand right sidebar'], collapseSideLabel: ['收起右侧面板', 'Collapse right sidebar'],
      gray: ['灰色', 'Gray'], blue: ['蓝色', 'Blue'], cyan: ['青色', 'Cyan'], green: ['绿色', 'Green'],
      yellow: ['黄色', 'Yellow'], orange: ['橙色', 'Orange'], red: ['红色', 'Red'], purple: ['紫色', 'Purple'],
      settingsFailed: ['笔记本配置保存失败', 'Could not save notebook settings'],
      hide: ['隐藏笔记本', 'Hide notebook'], manage: ['管理笔记本', 'Manage notebooks'],
      allHidden: ['所有笔记本均已隐藏，可在笔记设置中恢复显示。', 'All notebooks are hidden. Restore them in Note settings.'],
      visibilityHint: ['勾选要在右侧列表显示的笔记本。隐藏不影响当前目录、已打开的笔记、搜索和链接。', 'Choose which notebooks appear in the right sidebar. Hiding keeps the current folder, open notes, search and links available.'],
    };
    return (labels[key] || [key, key])[language() === 'en' ? 1 : 0];
  }
  function isNotebookContainer(path) { return String(path).toLowerCase() === NOTEBOOK_CONTAINER.toLowerCase(); }
  function isNotebookRoot(path) { const parts = String(path).split('/'); return parts.length === 2 && isNotebookContainer(parts[0]); }
  function notebookRootForPath(path) {
    const parts = String(path || '').split('/');
    const candidate = parts.length >= 2 && isNotebookContainer(parts[0]) ? parts.slice(0, 2).join('/') : '';
    return candidate && findEntry(candidate)?.kind === 'folder' ? candidate : '';
  }
  function visibleTreeEntries() {
    if (state.notebookRoot === null) return [];
    if (state.notebookRoot) return findEntry(state.notebookRoot)?.children || [];
    return state.entries.filter((entry) => !isNotebookContainer(entry.path));
  }
  function notebookRoots() {
    const container = state.entries.find((entry) => entry.kind === 'folder' && isNotebookContainer(entry.path));
    return [{ kind: 'folder', name: 'notes', path: '', notebook: true, children: state.entries.filter((entry) => !isNotebookContainer(entry.path)) },
      ...(container?.children || []).filter((entry) => entry.kind === 'folder').slice().sort((a, b) => compareTreeNames(a.name, b.name))
        .map((entry) => ({ ...entry, notebook: true }))];
  }
  function visibleNotebookRoots() { return notebookRoots().filter(entry => state.notebookVisible[entry.path] !== false); }
  function renderNotebookSettings() {
    if (!notebookSettingsPanel || !settingsDialog?.isOpen || aiSettingsCategory !== 'notebooks') return;
    if (!notebookSettingsPanel.firstChild) {
      const hint = document.createElement('p'), list = document.createElement('div');
      hint.className = 'note-settings-hint'; list.className = 'note-notebook-settings-list';
      const blockPendingActivation = event => {
        if (!notebookVisibilityBusy || !event.target.closest('.note-notebook-setting')) return;
        if ((event.type === 'keydown' || event.type === 'keyup') && ![' ', 'Enter'].includes(event.key)) return;
        // Keep the native checkbox appearance and focus stable while saving.
        // Prevent activation before a second click/key can toggle its value.
        event.preventDefault(); event.stopPropagation();
      };
      ['click', 'keydown', 'keyup'].forEach(type => list.addEventListener(type, blockPendingActivation, { capture: true }));
      notebookSettingsPanel.append(hint, list);
    }
    const hint = notebookCopy('visibilityHint');
    if (notebookSettingsPanel.firstChild.textContent !== hint) notebookSettingsPanel.firstChild.textContent = hint;
    const list = notebookSettingsPanel.lastChild, roots = notebookRoots(), paths = new Set(roots.map(entry => entry.path));
    notebookSettingsRows.forEach((row, path) => { if (!paths.has(path)) { row.remove(); notebookSettingsRows.delete(path); } });
    let anchor = list.firstChild;
    roots.forEach(entry => {
      let row = notebookSettingsRows.get(entry.path);
      if (!row) {
        row = document.createElement('label'); row.className = 'note-settings-toggle note-notebook-setting'; row.dataset.notebookPath = entry.path;
        const input = document.createElement('input'), name = document.createElement('span'), path = entry.path; input.type = 'checkbox';
        input.addEventListener('change', () => { commitNotebookVisibility({ [path]: input.checked }); });
        row.append(input, notebookIcon(entry.path), name); notebookSettingsRows.set(entry.path, row);
      }
      const input = row.firstChild;
      const checked = notebookVisibilityPending?.[entry.path] ?? (state.notebookVisible[entry.path] !== false);
      const disabled = !state.notebookSettingsLoaded;
      if (input.checked !== checked) input.checked = checked;
      if (input.disabled !== disabled) input.disabled = disabled;
      const unavailable = String(notebookVisibilityBusy || disabled);
      if (input.getAttribute('aria-disabled') !== unavailable) input.setAttribute('aria-disabled', unavailable);
      const icon = row.querySelector('.note-notebook-icon'), color = state.notebookColors[entry.path] || 'gray';
      if (icon.dataset.color !== color) icon.dataset.color = color;
      if (row.lastChild.textContent !== entry.name) row.lastChild.textContent = entry.name;
      if (row !== anchor) list.insertBefore(row, anchor); else anchor = anchor.nextSibling;
    });
    const busy = String(notebookVisibilityBusy);
    if (list.getAttribute('aria-busy') !== busy) list.setAttribute('aria-busy', busy);
  }
  async function commitNotebookVisibility(visible) {
    if (notebookVisibilityBusy || !state.notebookSettingsLoaded || noteMovePromise || state.recycleRunning || state.renamePath) {
      renderNotebookSettings(); return false;
    }
    const changes = Object.fromEntries(Object.entries(visible).filter(([path, value]) => (state.notebookVisible[path] !== false) !== value));
    if (!Object.keys(changes).length) { renderNotebookSettings(); return true; }
    const focused = notebookSettingsPanel?.contains(document.activeElement) ? document.activeElement : null;
    notebookVisibilityBusy = true; notebookVisibilityPending = changes; renderNotebookSettings();
    // Visibility is acknowledged before changing the list. Failed user actions
    // never enter the retry buffer used by colors and structural path remaps.
    flushNotebookSettings();
    const operation = notebookSettingsChain.catch(() => false).then(() => sendNotebookSettings({ visible: changes }, false, false));
    notebookSettingsChain = operation;
    try { return await operation; }
    finally {
      notebookVisibilityBusy = false; notebookVisibilityPending = null; renderNotebookSettings();
      if (focused?.isConnected && settingsDialog?.isOpen && aiSettingsCategory === 'notebooks'
          && (document.activeElement === document.body || document.activeElement === settingsDialog.dialog)) focused.focus({ preventScroll: true });
    }
  }
  async function resetNotebookVisibility() {
    if (!(await commitNotebookVisibility(Object.fromEntries(Object.keys(state.notebookVisible).map(path => [path, true]))))) {
      throw new Error(notebookCopy('settingsFailed'));
    }
  }
  function notebookUi() {
    return { open: graphSidebar ? graphSidebar.open : root.classList.contains('links-overlay-open'),
      mode: graphSidebar ? graphSidebar.mode : state.sideMode, selectedRoot: state.notebookRoot, expanded: Array.from(state.notebookExpanded) };
  }
  function queueNotebookSettings(patch) {
    if (!state.notebookSettingsLoaded) return;
    if (patch.ui) notebookSettingsPending.ui = { ...(notebookSettingsPending.ui || {}), ...patch.ui };
    if (patch.colors) notebookSettingsPending.colors = { ...(notebookSettingsPending.colors || {}), ...patch.colors };
    if (patch.visible) notebookSettingsPending.visible = { ...(notebookSettingsPending.visible || {}), ...patch.visible };
    if (patch.pruneMissing) notebookSettingsPending.pruneMissing = Array.from(new Set([...(notebookSettingsPending.pruneMissing || []), ...patch.pruneMissing]));
    clearTimeout(notebookSettingsTimer);
    notebookSettingsTimer = setTimeout(flushNotebookSettings, 350);
  }
  function flushNotebookSettings(keepalive) {
    clearTimeout(notebookSettingsTimer); notebookSettingsTimer = 0;
    if (!Object.keys(notebookSettingsPending).length) return notebookSettingsChain;
    const patch = notebookSettingsPending; notebookSettingsPending = {};
    notebookSettingsChain = notebookSettingsChain.catch(() => false).then(() => sendNotebookSettings(patch, keepalive));
    return notebookSettingsChain;
  }
  async function sendNotebookSettings(patch, keepalive, retry = true) {
    // 颜色点击后目录可能被外部删除；不让失效颜色阻塞后续状态保存/清理。
    if (patch.colors) {
      Object.keys(patch.colors).forEach((path) => { if (findEntry(path)?.kind !== 'folder') delete patch.colors[path]; });
      if (!Object.keys(patch.colors).length) delete patch.colors;
    }
    if (retry && patch.visible) {
      Object.keys(patch.visible).forEach(path => { if (path && findEntry(path)?.kind !== 'folder') delete patch.visible[path]; });
      if (!Object.keys(patch.visible).length) delete patch.visible;
    }
    try {
      const response = await fetch('/api/note-notebooks-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch), keepalive: keepalive === true });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || notebookCopy('settingsFailed'));
      (result.prunedPaths || []).forEach((path) => {
        delete state.notebookColors[path]; delete state.notebookVisible[path]; state.notebookPruning.delete(path);
        state.notebookExpanded.forEach((expanded) => { if (expanded === path || expanded.startsWith(path + '/')) state.notebookExpanded.delete(expanded); });
      });
      if (patch.visible) {
        Object.entries(patch.visible).forEach(([path, visible]) => { if (visible) delete state.notebookVisible[path]; else state.notebookVisible[path] = false; });
        state.notebookTreeDirty = true; renderNotebookTree();
      }
      renderNotebookSettings();
      updateNotebookExpandButton();
      return true;
    } catch (error) {
      // 保留较新的操作，失败配置不阻断正文保存，也不启动额外重试计时器。
      if (retry) {
        if (patch.ui) notebookSettingsPending.ui = { ...patch.ui, ...(notebookSettingsPending.ui || {}) };
        if (patch.colors) notebookSettingsPending.colors = { ...patch.colors, ...(notebookSettingsPending.colors || {}) };
        if (patch.visible) notebookSettingsPending.visible = { ...patch.visible, ...(notebookSettingsPending.visible || {}) };
        if (patch.pruneMissing) notebookSettingsPending.pruneMissing = Array.from(new Set([...patch.pruneMissing, ...(notebookSettingsPending.pruneMissing || [])]));
      }
      if (patch.ui || patch.colors || patch.visible) showToast(error.message || notebookCopy('settingsFailed'), 'error');
      return false;
    }
  }
  function restoreNotebookSettings(settings) {
    const ui = settings?.ui || {};
    state.notebookColors = settings?.colors || {};
    state.notebookVisible = settings?.visible || {};
    state.notebookRoot = ui.selectedRoot === null ? null : typeof ui.selectedRoot === 'string' ? ui.selectedRoot : '';
    state.selectedFolder = state.notebookRoot; state.rootTargeted = true;
    state.notebookExpanded = new Set(Array.isArray(ui.expanded) ? ui.expanded : []);
    state.sideMode = sidePages().includes(ui.mode) ? ui.mode : sidePages()[0] || 'notebooks';
    root.classList.toggle('links-overlay-open', ui.open === true);
    state.notebookSettingsLoaded = true;
    updateSidePanel();
  }
  function reconcileNotebooks() {
    const roots = new Set(notebookRoots().map((entry) => entry.path));
    const missing = new Set([...Object.keys(state.notebookColors), ...Object.keys(state.notebookVisible)].filter((path) => !roots.has(path)));
    state.notebookExpanded.forEach((path) => { if (path && !findEntry(path)) missing.add(path); });
    const selectedMissing = !!state.notebookRoot && !roots.has(state.notebookRoot);
    if (selectedMissing) {
      noteGraphIntentSequence++; noteGraph?.deactivate(); updateNoteGraphSession(state.notebookRoot);
      missing.add(state.notebookRoot); state.notebookRoot = ''; state.selectedFolder = ''; state.selectedPath = ''; state.rootTargeted = true;
      backgroundTargetChanged();
    }
    state.notebookPruning.forEach((time, path) => { if (findEntry(path)) state.notebookPruning.delete(path); });
    const now = Date.now();
    const paths = Array.from(missing).filter((path) => !state.notebookPruning.has(path) || now - state.notebookPruning.get(path) >= 30000);
    if (paths.length) {
      paths.forEach((path) => state.notebookPruning.set(path, now));
      queueNotebookSettings({ pruneMissing: paths });
    }
    if (selectedMissing && graphPresentation) { renderTabs(); resumeNoteGraph(); }
    return selectedMissing;
  }
  let notebookSelectionSequence = 0;
  function selectNotebook(path, options) {
    if (path !== null && typeof path !== 'string') return false;
    if (path && (!isNotebookRoot(path) || findEntry(path)?.kind !== 'folder')) return false;
    notebookSelectionSequence += 1;
    const changed = state.notebookRoot !== path;
    if (changed) {
      noteGraphIntentSequence++; noteGraph?.deactivate();
      if (graphPresentation) { state.openSeq++; state.openingPath = ''; setDocumentSwitchPending(false); }
    }
    state.notebookRoot = path;
    if (changed) backgroundTargetChanged();
    if (changed || options?.rootTarget) { state.selectedFolder = path; state.selectedPath = path; state.rootTargeted = true; }
    if (changed) { stopDocumentPrefetch(); queueNotebookSettings({ ui: notebookUi() }); }
    if (changed && !options?.noRender) renderTree({ keepNotebookTree: true });
    updateTreeSelection(); updateNotebookSelection(); updateNotebookRootLabel();
    if (changed) { renderTabs(); if (graphPresentation) resumeNoteGraph(); }
    return changed;
  }
  function updateNotebookRootLabel() {
    updateGraphToggle();
    const selected = state.notebookRoot !== null;
    const footer = $('.note-tree-foot'); if (footer) footer.hidden = !selected;
    const label = $('.note-tree-foot > span');
    if (label) label.textContent = !selected ? '' : (language() === 'en' ? 'Local folder · ' : '本地目录 · ') + (state.notebookRoot ? 'notes/' + state.notebookRoot + '/' : 'notes/');
    root.querySelectorAll('[data-note-action="new-note"], [data-note-action="new-folder"], [data-note-action="reveal-root"]').forEach((button) => {
      const key = button.dataset.noteAction === 'new-note' ? 'newNote' : button.dataset.noteAction === 'new-folder' ? 'newFolder' : 'openLibrary';
      const copy = selected ? tr(key) : language() === 'en' ? 'Select a notebook first' : '请先选择笔记本';
      button.disabled = !selected || !noteActionAvailable(button.dataset.noteAction); button.removeAttribute('title');
      button.dataset.uiTooltip = copy; button.dataset.uiTooltipSource = copy; button.setAttribute('aria-label', copy);
    });
  }
  function updateNotebookSelection() {
    updateTreeSelection();
  }
  function notebookIcon(path) {
    const svg = noteIcon('notebook-filled', 'note-notebook-icon');
    svg.dataset.color = state.notebookColors[path] || 'gray';
    return svg;
  }
  function noteIcon(name, className) {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    svg.setAttribute('class', 'note-icon' + (className ? ' ' + className : ''));
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(namespace, 'use'); use.setAttribute('href', '#note-icon-' + name); svg.appendChild(use);
    return svg;
  }
  function updateNotebookExpandButton() {
    const button = $('[data-note-action="toggle-all-notebooks"]');
    if (!button) return;
    const visible = new Set(visibleNotebookRoots().map(entry => entry.path));
    const any = Array.from(state.notebookExpanded).some(path => visible.has(notebookRootForPath(path)));
    button.disabled = !visible.size;
    button.dataset.allExpanded = String(any); button.setAttribute('aria-pressed', String(any));
    button.title = tr(any ? 'collapseAll' : 'expandAll'); button.setAttribute('aria-label', button.title);
  }
  function toggleAllNotebooks() {
    const paths = flattenEntries(visibleNotebookRoots(), []).filter(entry => entry.kind === 'folder').map(entry => entry.path);
    const collapse = paths.some(path => state.notebookExpanded.has(path));
    paths.forEach(path => { if (collapse) state.notebookExpanded.delete(path); else state.notebookExpanded.add(path); });
    queueNotebookSettings({ ui: notebookUi() }); state.notebookTreeDirty = true; renderNotebookTree();
  }

  function commandName(command) {
    return language() === 'en' ? command.en : command.zh;
  }

  function setShortcutStatus(text, type) {
    if (!settingsShortcutStatus) return;
    settingsShortcutStatus.textContent = text || '';
    settingsShortcutStatus.classList.toggle('is-ok', type === 'ok');
  }

  function renderNoteShortcutSettings() {
    if (!settingsShortcutList || !NOTE_SHORTCUTS) return;
    settingsShortcutList.replaceChildren();
    NOTE_SHORTCUTS.COMMANDS.forEach((command) => {
      const row = document.createElement('div');
      row.className = 'note-shortcut-row' + (state.recordingShortcutCommand === command.id ? ' is-recording' : '');
      const name = document.createElement('span');
      name.className = 'note-shortcut-command';
      name.textContent = commandName(command);
      const bindings = document.createElement('div');
      bindings.className = 'note-shortcut-bindings';
      const assigned = state.shortcutBindings[command.id] || [];
      if (!assigned.length && state.recordingShortcutCommand !== command.id) {
        const emptyLabel = document.createElement('span');
        emptyLabel.className = 'note-shortcut-empty';
        emptyLabel.textContent = noteSettingsCopy('unassigned');
        bindings.append(emptyLabel);
      }
      assigned.forEach((binding) => {
        const chip = document.createElement('span');
        chip.className = 'note-shortcut-chip';
        const label = document.createElement('kbd');
        label.textContent = NOTE_SHORTCUTS.displayBinding(binding);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.dataset.noteShortcutAction = 'remove';
        remove.dataset.noteShortcutCommand = command.id;
        remove.dataset.noteShortcutBinding = binding;
        remove.setAttribute('aria-label', (language() === 'en' ? 'Remove ' : '移除 ') + NOTE_SHORTCUTS.displayBinding(binding));
        remove.appendChild(noteIcon('x'));
        chip.append(label, remove);
        bindings.append(chip);
      });
      const add = document.createElement('button');
      add.type = 'button';
      add.dataset.noteShortcutAction = 'record';
      add.dataset.noteShortcutCommand = command.id;
      if (state.recordingShortcutCommand === command.id) {
        add.className = 'note-shortcut-add is-recording';
        add.textContent = noteSettingsCopy('listen');
        add.setAttribute('aria-label', noteSettingsCopy('listen'));
      } else {
        add.className = 'note-shortcut-add';
        add.appendChild(noteIcon('plus'));
        add.setAttribute('aria-label', (language() === 'en' ? 'Add shortcut for ' : '为此命令添加快捷键：') + commandName(command));
      }
      bindings.append(add);
      row.append(name, bindings);
      settingsShortcutList.append(row);
    });
  }

  function applyShortcutBindings() {
    if (liveEditor && typeof liveEditor.setShortcutBindings === 'function') liveEditor.setShortcutBindings(state.shortcutBindings);
  }

  function persistShortcutBindings() {
    if (NOTE_SHORTCUTS) state.shortcutBindings = NOTE_SHORTCUTS.save(state.shortcutBindings);
    applyShortcutBindings();
    renderNoteShortcutSettings();
  }

  function stopShortcutRecording(clearStatus) {
    if (!state.recordingShortcutCommand) return false;
    state.recordingShortcutCommand = '';
    if (clearStatus) setShortcutStatus('');
    renderNoteShortcutSettings();
    return true;
  }

  function beginShortcutRecording(commandId) {
    if (!NOTE_SHORTCUTS || !NOTE_SHORTCUTS.COMMANDS.some((command) => command.id === commandId)) return;
    state.recordingShortcutCommand = commandId;
    setShortcutStatus('');
    renderNoteShortcutSettings();
  }

  function acceptShortcutBinding(commandId, binding) {
    if (!NOTE_SHORTCUTS) return;
    const normalized = NOTE_SHORTCUTS.normalizeBinding(binding);
    if (!NOTE_SHORTCUTS.isAllowedBinding(normalized)) {
      setShortcutStatus(noteSettingsCopy('invalid'));
      return;
    }
    const assigned = state.shortcutBindings[commandId] || [];
    if (assigned.includes(normalized)) {
      setShortcutStatus(noteSettingsCopy('duplicate'));
      return;
    }
    const conflict = NOTE_SHORTCUTS.conflictFor(normalized, commandId, state.shortcutBindings);
    if (conflict) {
      setShortcutStatus(noteSettingsCopy('conflict').replace('{name}', commandName(conflict.command)));
      return;
    }
    state.shortcutBindings[commandId] = assigned.concat(normalized);
    state.recordingShortcutCommand = '';
    setShortcutStatus('');
    persistShortcutBindings();
  }

  function removeShortcutBinding(commandId, binding) {
    if (!NOTE_SHORTCUTS) return;
    state.shortcutBindings[commandId] = (state.shortcutBindings[commandId] || []).filter((item) => item !== binding);
    setShortcutStatus('');
    persistShortcutBindings();
  }

  function applySelectionMatchHighlight(enabled, persist) {
    state.selectionMatchHighlight = enabled === true;
    if (selectionMatchHighlightToggle) selectionMatchHighlightToggle.checked = state.selectionMatchHighlight;
    liveEditor?.setSelectionMatchHighlight(state.selectionMatchHighlight);
    if (persist) {
      const value = state.selectionMatchHighlight ? '1' : '0';
      try {
        if (localStorage.getItem(SELECTION_MATCH_HIGHLIGHT_KEY) !== value) localStorage.setItem(SELECTION_MATCH_HIGHLIGHT_KEY, value);
      } catch (error) {}
    }
  }

  function syncHeadingFoldArrowsSetting() {
    if (!headingFoldArrowsSelect || !settingsChoices) return;
    const en = language() === 'en';
    const title = en ? 'Heading fold arrows' : '标题折叠箭头';
    $('[data-role="note-heading-fold-arrows-label"]').textContent = title;
    headingFoldArrowsSelect.setAttribute('aria-label', title);
    settingsChoices.setOptions(headingFoldArrowsSelect, [
      { value: 'never', label: en ? 'Never' : '永不' },
      { value: 'hover', label: en ? 'On hover (default)' : '悬停时显示（默认）' },
      { value: 'always', label: en ? 'Always' : '常驻' },
    ], headingFoldArrows);
  }

  function applyHeadingFoldArrows(mode) {
    const enabled = mode !== 'never', wasEnabled = headingFoldArrows !== 'never';
    headingFoldArrows = mode;
    root.dataset.headingFoldArrows = mode;
    syncHeadingFoldArrowsSetting();
    if (enabled === wasEnabled) return;
    liveEditor?.headingSession.setEnabled(enabled);
    if (state.current && state.viewMode === 'reading') {
      rememberEditorState(state.current);
      renderReadingDocument();
    }
  }

  function syncNoteSettingsFontScale() {
    syncHeadingFoldArrowsSetting();
    linkCompletionSettings?.refresh();
    syncNoteThemeSettings();
    const preference = window.RelatumNotePreferences;
    const spacing = preference?.readGraphSpacing?.() ?? 125;
    const spacingInput = $('[data-role="note-graph-spacing"]'), spacingOutput = $('[data-role="note-graph-spacing-value"]');
    if (spacingInput) spacingInput.value = String(spacing);
    if (spacingOutput) spacingOutput.textContent = spacing + '%';
    const input = $('[data-role="note-font-scale"]');
    const output = $('[data-role="note-font-scale-value"]');
    const scale = preference && typeof preference.readFontScale === 'function' ? preference.readFontScale() : 100;
    if (input) input.value = String(scale);
    if (output) output.textContent = scale + '%';
    const imageInput = $('[data-role="note-image-text-scale"]');
    const imageOutput = $('[data-role="note-image-text-scale-value"]');
    const imageScale = preference ? preference.readImageTextScale() : 100;
    if (imageInput) imageInput.value = String(imageScale);
    if (imageOutput) imageOutput.textContent = imageScale + '%';
    if (selectionMatchHighlightToggle) selectionMatchHighlightToggle.checked = state.selectionMatchHighlight;
  }

  function setNoteSettingsOpen(open, options) {
    if (!settingsDialog) return;
    if (!open) { settingsMotionSequence++; settingsDialog.close({ reason: 'programmatic', ...options }); return; }
    const sequence = ++settingsMotionSequence, epoch = noteVisibilityEpoch;
    const current = state.current, tab = state.activeTab, openSequence = state.openSeq;
    const commit = () => {
      if (sequence !== settingsMotionSequence || epoch !== noteVisibilityEpoch || !noteWorkspaceVisible()
          || current !== state.current || tab !== state.activeTab || openSequence !== state.openSeq || activeNoteModal) return;
      prepareWorkspacePopover('settings');
      syncNoteSettingsFontScale(); renderNoteShortcutSettings();
      settingsDialog.open({ category: options?.category, trigger: options?.trigger || settingsTrigger });
    };
    if (editorInputPending()) whenEditorInputSettled().then(commit); else commit();
  }

  function syncNoteThemeSettings() {
    if (!themeSelect) return;
    const registry = window.RelatumNoteTheme, en = language() === 'en';
    if (themeSelect.dataset.themeLanguage !== String(en)) {
      themeSelect.dataset.themeLanguage = String(en);
      themeSelect.replaceChildren(...(registry?.list() || []).map(theme => new Option(theme.label[en ? 1 : 0], theme.id)));
      const label = $('[data-role="note-theme-label"]');
      if (label) label.textContent = en ? 'Theme' : '主题';
      themeSelect.setAttribute('aria-label', en ? 'Theme' : '主题');
      const hint = $('#note-theme-hint');
      if (hint) hint.textContent = en ? 'Change the top bar, colors and fonts of the Notes workspace. Light and dark modes follow the global setting.' : '调整笔记工作区的顶栏、配色与字体，深浅色沿用全局设置';
      if (appleSelectionSelect) {
        const selectionLabel = en ? 'Selection feedback' : '选中提示';
        $('[data-role="note-apple-selection-label"]').textContent = selectionLabel;
        appleSelectionSetting.setAttribute('aria-label', selectionLabel);
        appleSelectionSelect.setAttribute('aria-label', selectionLabel);
        appleSelectionSelect.replaceChildren(new Option(en ? 'Blue' : '蓝色', 'blue'), new Option(en ? 'Gray' : '灰色', 'gray'));
        $('#note-apple-selection-hint').textContent = en
          ? 'Change the selected backgrounds in Apple file lists, sidebar navigation, settings and link suggestions.'
          : '调整 Apple 主题的文件列表、侧栏导航、设置和链接候选的选中背景';
      }
      settingsChoices?.refresh([themeSelect, appleSelectionSelect]);
    }
    themeSelect.value = registry?.read() || 'default';
    if (appleSelectionSetting) {
      const hidden = themeSelect.value !== 'apple';
      if (appleSelectionSetting.hidden !== hidden) settingsChoices?.close();
      appleSelectionSetting.hidden = hidden;
      appleSelectionSelect.disabled = hidden;
      appleSelectionSelect.value = registry?.readAppleSelection() || 'blue';
    }
    settingsChoices?.sync([themeSelect, appleSelectionSelect]);
  }

  function resetNoteTheme() {
    if (window.RelatumNoteTheme && !window.RelatumNoteTheme.resetAppleSelection()) throw new Error('Could not restore Apple selection feedback');
    if (window.RelatumNoteTheme && !window.RelatumNoteTheme.reset()) throw new Error('Could not restore note theme');
    syncNoteThemeSettings();
  }
  window.addEventListener('relatum:note-apple-selection', syncNoteThemeSettings);

  function syncNoteImagePathSettings() {
    if (!imagePathStyleSelect || !settingsChoices) return;
    const en = language() === 'en';
    const title = en ? 'Path for new images' : '新插入图片的路径';
    $('[data-role="note-image-path-label"]').textContent = title;
    imagePathStyleSelect.setAttribute('aria-label', title);
    $('#note-image-path-hint').textContent = en
      ? 'Use full relative paths when opening notes in other editors.'
      : '仅文件名适用于 Relatum 笔记。也在其他编辑器打开时，请使用完整相对路径。';
    settingsChoices.setOptions(imagePathStyleSelect, [
      { value: 'relative', label: en ? 'Full relative path (default)' : '完整相对路径（默认）' },
      { value: 'filename', label: en ? 'Filename only' : '仅文件名' },
    ], noteImagePathStyle);
  }

  function syncDatabasePdfOpenSettings() {
    if (!databasePdfOpenSelect || !settingsChoices) return;
    const en = language() === 'en';
    const title = en ? 'Open database PDFs with' : '数据库 PDF 打开方式';
    $('[data-role="note-database-pdf-open-label"]').textContent = title;
    databasePdfOpenSelect.setAttribute('aria-label', title);
    settingsChoices.setOptions(databasePdfOpenSelect, [
      { value: 'internal', label: en ? 'Relatum (default)' : '在 Relatum 中打开（默认）' },
      { value: 'external', label: en ? 'System default app' : '使用系统默认应用' },
    ], databasePdfOpen);
  }

  function setListStyle(value) {
    if (!listStyles.includes(value)) return;
    try {
      localStorage.setItem(listStyleKey, value);
      listStyle = root.dataset.listStyle = value;
    } catch (_) {
      settingsDialog?.setStatus(language() === 'en' ? 'Could not save list style.' : '列表样式保存失败');
    }
    syncListOptions();
  }
  function syncListOptions() {
    if (!listOptions) return;
    const en = language() === 'en';
    if (listOptions.dataset.lang !== language()) {
      listOptions.dataset.lang = language();
      listOptions.previousElementSibling.textContent = en ? 'Ordered lists' : '有序列表';
      const names = en ? ['Rounded', 'Classic', 'Circle'] : ['圆角强调', '经典竖线', '圆形序号'];
      const samples = en ? ['Define the problem', 'Derive a formula', 'Check the result'] : ['梳理问题', '推导公式', '验证结论'];
      listOptions.replaceChildren(...listStyles.map((style, i) => {
        const label = document.createElement('label');
        label.dataset.listStyle = style;
        const row = (n, text, active = false) => '<span class="note-list-sample' + (active ? ' is-current' : '') +
          '"><b class="note-number">' + n + (style === 'classic' ? '.' : '') + '</b>' + text + '</span>';
        label.innerHTML = '<input type="radio" name="note-list-style" value="' + style + '">' + names[i] +
          '<span class="note-list-examples" aria-hidden="true">' +
          row(1, '123') + row(2, '│', true) + '<hr>' + row(9, samples[0]) + row(10, samples[1], true) + row(11, samples[2]) + '</span>';
        return label;
      }));
    }
    for (const radio of listOptions.querySelectorAll('input')) radio.checked = radio.value === listStyle;
  }
  listOptions?.addEventListener('change', event => setListStyle(event.target.value));
  function syncNoteChartPaletteSettings() {
    const palette = window.RelatumNoteChartPalette;
    if (!chartPaletteSelect || !palette) return;
    const en = language() === 'en', languageKey = String(en), selected = palette.read();
    if (chartPaletteSelect.dataset.language !== languageKey) {
      chartPaletteSelect.dataset.language = languageKey;
      chartPaletteSelect.replaceChildren(...palette.presets.map(([id, names]) => new Option(names[en ? 1 : 0], id)));
      const title = en ? 'Chart colors' : '图表配色';
      $('[data-role="note-chart-palette-label"]').textContent = title;
      chartPaletteSelect.setAttribute('aria-label', title);
      settingsChoices?.refresh(chartPaletteSelect);
    }
    chartPaletteSelect.value = selected;
    settingsChoices?.sync(chartPaletteSelect);
    const preview = $('[data-role="note-chart-palette-preview"]');
    const key = `${selected}:${languageKey}`;
    if (preview.dataset.palette === key) return;
    preview.dataset.palette = key;
    preview.replaceChildren(...[false, true].map(dark => {
      const row = document.createElement('div');
      row.dataset.tone = dark ? 'dark' : 'light';
      const name = document.createElement('span');
      name.textContent = dark ? (en ? 'Dark' : '深色') : (en ? 'Light' : '浅色');
      const colors = document.createElement('span');
      colors.className = 'note-settings-chart-colors';
      colors.setAttribute('aria-hidden', 'true');
      for (const value of palette.colors(selected, dark)) {
        const swatch = document.createElement('i'); swatch.style.backgroundColor = value; colors.append(swatch);
      }
      row.append(name, colors);
      return row;
    }));
  }

  function resetNoteChartPalette() {
    if (window.RelatumNoteChartPalette && !window.RelatumNoteChartPalette.reset()) {
      throw new Error(language() === 'en' ? 'Could not reset chart colors.' : '图表配色恢复失败');
    }
    syncNoteChartPaletteSettings();
  }

  // Explicit theme changes preserve a visible text anchor without an editor transaction.
  window.addEventListener('relatum:note-theme-beforechange', () => {
    cancelDocumentViewportRestore();
    themeLayoutAnchor = null; themeLayoutSequence++;
    if (!noteWorkspaceVisible() || !state.current) return;
    const view = liveEditor?.view, reading = state.viewMode === 'reading';
    const scroller = reading ? readingHost : view?.scrollDOM || fallbackEditor;
    const box = scroller.getBoundingClientRect();
    let position = null, element = null, top = null;
    if (reading) {
      element = Array.from(readingHost.querySelector('.note-reading-content')?.children || [])
        .find(node => node.getBoundingClientRect().bottom > box.top + 1);
      top = element?.getBoundingClientRect().top;
    } else if (view) {
      position = view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left + 2, y: box.top + 16 }) ?? view.viewport.from;
      top = view.coordsAtPos(position)?.top;
    }
    themeLayoutAnchor = { document: state.current, doc: view?.state.doc, view, reading, scroller, position, element, top,
      epoch: noteVisibilityEpoch, scroll: scroller.scrollTop, sequence: themeLayoutSequence };
  });
  window.addEventListener('relatum:note-theme', () => {
    syncNoteThemeSettings();
    const anchor = themeLayoutAnchor;
    const current = () => anchor && anchor.sequence === themeLayoutSequence && anchor.document === state.current
      && anchor.epoch === noteVisibilityEpoch && anchor.view === liveEditor?.view
      && anchor.doc === liveEditor?.view?.state.doc
      && anchor.reading === (state.viewMode === 'reading') && noteWorkspaceVisible();
    const restore = () => {
      if (!current()) return;
      if (!anchor.reading && anchor.view) {
        anchor.view.requestMeasure({
          key: anchor,
          read: view => current() ? view.coordsAtPos(anchor.position)?.top : null,
          write: top => { if (current() && top != null && anchor.top != null) anchor.scroller.scrollTop += top - anchor.top; },
        });
      } else if (anchor.element?.isConnected && anchor.top != null) {
        anchor.scroller.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
      } else anchor.scroller.scrollTop = anchor.scroll;
    };
    restore();
    const themeFonts = {
      claude: ['400 16px "Relatum Source Serif 4"', 'italic 400 16px "Relatum Source Serif 4"'],
      sky: ['400 16px "Relatum Open Sans"', '700 16px "Relatum Open Sans"', 'italic 400 16px "Relatum Open Sans"', 'italic 700 16px "Relatum Open Sans"',
        '400 16px "Noto Sans SC"', '700 16px "Noto Sans SC"'],
      apple: ['400 16px "Relatum Inter"', '600 16px "Relatum Inter"', '700 16px "Relatum Inter"', 'italic 400 16px "Relatum Inter"',
        '400 16px "Noto Sans SC"', '600 16px "Noto Sans SC"', '700 16px "Noto Sans SC"'],
    }[window.RelatumNoteTheme.read()];
    if (themeFonts && current() && document.fonts) {
      Promise.all(themeFonts.map(font => document.fonts.load(font)))
        .then(restore, () => {}).finally(() => { if (themeLayoutAnchor === anchor) themeLayoutAnchor = null; });
    } else themeLayoutAnchor = null;
  });

  function applyGuideTopic(value, persist) {
    const next = GUIDE_TOPICS.includes(value) ? value : 'callout';
    guideTopic = next;
    if (persist) try { if (localStorage.getItem(GUIDE_TOPIC_KEY) !== next) localStorage.setItem(GUIDE_TOPIC_KEY, next); } catch (_) {}
    settingsPop?.querySelectorAll('[name="note-guide-topic"]').forEach(input => { input.checked = input.value === next; });
    renderGuide();
  }

  function initializeSettingsDialog() {
    if (!settingsPop || !window.RelatumSettingsDialog) return;
    if (!document.querySelector('link[href="settings-dialog.css"]')) {
      const style = document.createElement('link'); style.rel = 'stylesheet'; style.href = 'settings-dialog.css'; document.head.append(style);
    }
    const sections = Array.from(settingsPop.querySelectorAll(':scope > .note-settings-section'));
    const appearance = sections.find(section => section.querySelector('[data-role="note-font-scale"]'));
    const editing = sections.find(section => section.querySelector('[data-role="note-selection-match-highlight"]'));
    const shortcuts = sections.find(section => section.querySelector('[data-role="note-shortcut-list"]'));
    const graph = sections.find(section => section.querySelector('[data-role="note-graph-preload"]'));
    if (graph) graph.prepend(appearance.querySelector('[data-role="note-graph-spacing"]')?.closest('label'));
    const guide = document.createElement('section'); guide.dataset.i18nManaged = 'true';
    notebookSettingsPanel = document.createElement('section'); notebookSettingsPanel.dataset.i18nManaged = 'true';
    const defaultsHost = document.createElement('section'); defaultsHost.className = 'note-canvas-settings'; defaultsHost.dataset.i18nManaged = 'true';
    const sidebar = document.createElement('section'); sidebar.dataset.i18nManaged = 'true';
    const sidebarHint = document.createElement('p'), sidebarRows = document.createElement('div');
    sidebar.append(sidebarHint, sidebarRows);
    sidePreferences = window.RelatumNoteSidebarSettings.create({ language, available: sideAvailable, onChange() {
      updateSidePanel(); if (!graphPresentation) queueNotebookSettings({ ui: notebookUi() });
    } });
    sidePreferences.initPanel(sidebarRows);
    aiSettingsHost = document.createElement('section'); aiSettingsHost.dataset.i18nManaged = 'true'; aiSettingsHost.className = 'note-ai-settings';
    aiChatHost = document.createElement('section'); aiChatHost.dataset.i18nManaged = 'true'; aiChatHost.className = 'note-ai-dialog-host';
    const translateSidebar = () => { sidebarHint.textContent = language() === 'en' ? 'Choose the sidebar pages you use. Drag the handles or use the arrows to reorder them.' : '勾选你需要的侧栏页，拖动手柄或使用箭头调整顺序。'; sidePreferences.refresh(); };
    translateSidebar();
    const resetAI = async () => { if (aiEnabled()) { const ai = await ensureAI(); await ai.resetSettings(); } };
    const labels = {
      callout: ['提示、折叠与学习组合', 'Callouts, folding and study combinations'],
      markdown: ['常用排版与笔记语法', 'Everyday formatting and note syntax'],
      mermaid: ['用文字绘制常用图表', 'Create diagrams using text'],
      quiz: ['交互单选题与答案解析', 'Interactive questions and explanations'],
      cards: ['并列概念、图标与轻量卡片排版', 'Concept cards, icons and lightweight layouts'],
      media: ['左图右文、直接编辑与自动换行', 'Images beside editable, wrapping text'],
      html: ['嵌入单个离线网页', 'Embed a self-contained offline page'],
      pdf: ['嵌入并阅读本地 PDF', 'Embed and read a local PDF'],
    };
    function translateGuideOptions() {
      const focusedTopic = guide.contains(document.activeElement) ? document.activeElement.value : '';
      guide.replaceChildren();
      Object.entries(labels).forEach(([id, names]) => {
        const label = document.createElement('label'); label.className = 'relatum-settings-guide-option';
        const input = document.createElement('input'); input.type = 'radio'; input.name = 'note-guide-topic'; input.value = id; input.checked = guideTopic === id;
        const body = document.createElement('span'), title = document.createElement('strong'), description = document.createElement('small');
        title.textContent = { callout: 'Callout', markdown: 'Markdown', mermaid: 'Mermaid', quiz: 'Quiz', cards: 'Cards', media: 'Media', html: 'HTML', pdf: 'PDF' }[id]; description.textContent = names[language() === 'en' ? 1 : 0];
        body.append(title, description); label.append(input, body); guide.append(label);
      });
      const hint = document.createElement('p'); hint.textContent = language() === 'en' ? 'Choose what the Guide sidebar displays. Changes apply immediately.' : '选择右侧“引导”面板展示的内容，更改立即生效。'; guide.append(hint);
      if (focusedTopic) guide.querySelector('input[value="' + focusedTopic + '"]')?.focus({ preventScroll: true });
    }
    translateGuideOptions(); guide.addEventListener('change', event => { if (event.target.name === 'note-guide-topic') applyGuideTopic(event.target.value, true); });
    const pref = window.RelatumNotePreferences;
    const preloadPanel = graphEnabled() && graph ? document.createElement('div') : null;
    if (preloadPanel) graph.querySelectorAll('.note-graph-preload-setting, .note-graph-preload-hint').forEach(el => preloadPanel.append(el));
    const systemSettings = noteSystem.createPanel({ language, graph: graphEnabled(), mermaid: !window.RelatumFeatureRuntime || window.RelatumFeatureRuntime.enabled('notes.mermaid'), preload: preloadPanel,
      async getCacheStats({ signal }) {
        const documents = { items: state.documentCache.size, bytes: 0 };
        state.documentCache.forEach(item => { documents.bytes += item.content.length * 2; });
        const graph = noteGraph?.getCacheStats();
        const mermaid = await window.RelatumNoteMermaid?.getCacheStats({ signal });
        return { documents, graph, mermaid };
      } });
    const resetGuide = () => { try { localStorage.removeItem(GUIDE_TOPIC_KEY); } catch (_) {} applyGuideTopic('callout', false); };
    const resetCanvas = () => { try { localStorage.removeItem('canvas:noteCanvasDefaults:v1'); } catch (_) {} pref?.resetCanvasNodeScale?.(); canvasStylePanel?.refresh(); };
    const extensionSettings = window.RelatumNoteExtensionSettings.createPanel({ language,
      confirmAction: value => settingsDialog.confirmAction(value),
      onPopoverOpen() { settingsDialog.finishContentMotion(); prepareWorkspacePopover('settings'); },
      async clearFileColors() {
        const result = await fileColorRequest('/api/note-file-colors/clear', {});
        fileColorHost?.instance?.colorsCleared(result.generation);
        return result;
      },
    });
    for (const href of ['review-controls.css', 'note-extensions.css']) {
      if (document.querySelector('link[href="' + href + '"]')) continue;
      const style = document.createElement('link'); style.rel = 'stylesheet'; style.href = href; document.head.append(style);
    }
    const markdownFileSettings = window.RelatumMarkdownFilesSettings.createPanel({ language,
      confirmAction: value => settingsDialog.confirmAction(value) });
    const categories = [
      { id: 'appearance', label: ['外观', 'Appearance'], icon: 'note-icon-laptop-minimal', panel: appearance, keywords: '主题 Claude Apple theme 字体 font size image text scale 图表配色 chart palette',
        searchTargets: () => Array.from(appearance.querySelectorAll('label, [data-settings-keywords], .note-canvas-default-tabs button, .note-shortcut-row'))
          .filter(element => !element.closest('[data-role="note-apple-selection-setting"]') || (element === appleSelectionSetting && !appleSelectionSetting.hidden)),
        reset: () => { resetNoteTheme(); resetNoteChartPalette(); setListStyle('circle'); pref?.resetFontScale?.(); pref?.resetImageTextScale?.(); syncNoteSettingsFontScale(); } },
      { id: 'editing', label: ['编辑', 'Editing'], icon: 'note-icon-square-pen', panel: editing,
        keywords: 'highlight selection 高亮 双向链接 补全 候选 搜索 正文 排序 图片 文件名 路径 image filename path wiki link completion suggestions scope search content sort',
        searchTargets: () => editing.querySelectorAll('label:not([for="note-database-pdf-open"], [for="note-heading-fold-arrows"]), [data-settings-keywords]'),
        reset: resetEditingSettings },
      { id: 'files', label: ['文件与笔记库', 'Files & library'], icon: 'note-icon-folder', panel: librarySettings,
        keywords: '排序 命名 文件名开头优先 相同前缀后优先 高级排序 sort name timestamp file name prefix priority after a shared prefix advanced sorting',
        searchTargets: () => libraryNameSortOptions.inert ? [libraryNameField] : [libraryNamePrioritySetting, librarySharedPrefixSetting, libraryNameField],
        onReveal(target) {
          if (target === librarySharedPrefixSetting) setLibraryAdvancedSort(true);
          return target;
        },
        reset: resetLibraryPreferences },
      { id: 'markdown-files', label: ['Markdown 文件', 'Markdown files'], icon: 'note-icon-file-text', panel: markdownFileSettings.panel,
        keywords: '外部 文件 简洁 独立 磁盘 双击 默认 打开 注册 关联 自动保存 最近 typora markdown portable default association register autosave recent', reset: () => markdownFileSettings.reset() },
      { id: 'sidebar', label: ['侧栏', 'Sidebar'], icon: 'note-icon-panel-right-frame', panel: sidebar, keywords: '页签 显示 隐藏 顺序 拖拽 tabs visibility reorder sidebar', reset: () => sidePreferences.reset() },
      { id: 'guide', label: ['引导', 'Guide'], icon: 'note-icon-circle-help', panel: guide, keywords: 'callout markdown mermaid 教程 语法 syntax tutorial', reset: resetGuide },
      ...(aiEnabled() ? [
        { id: 'ai', label: ['AI设置', 'AI settings'], icon: 'note-icon-sparkles', panel: aiSettingsHost, keywords: 'deepseek api key model preset prompt token temperature stream timeout effort base url 思考 强度 模型 预设 提示词 温度 连接 接口 地址 流式 输出 超时', reset: resetAI },
        { id: 'ai-chat', label: ['AI对话', 'AI chat'], icon: 'note-icon-ai-chat', panel: aiChatHost, layout: 'fill', searchMode: 'category', keywords: 'AI 对话 聊天 消息 图片 chat conversation message image' },
      ] : []),
      ...(graphEnabled() && graph ? [{ id: 'graph', label: ['图谱', 'Graph'], icon: 'note-icon-graph', panel: graph, keywords: 'spacing 间距', reset: () => { pref?.resetGraphSpacing?.(); syncNoteSettingsFontScale(); } }] : []),
      ...(canvasEnabled() ? [{ id: 'canvas', label: ['内嵌画布', 'Embedded canvas'], icon: 'note-icon-wallpaper', panel: defaultsHost, keywords: '默认 样式 节点 连线 default node edge styles', reset: resetCanvas }] : []),
      { id: 'shortcuts', label: ['快捷键', 'Shortcuts'], icon: 'note-icon-code-xml', panel: shortcuts, keywords: '键盘 keyboard bindings', reset: () => { stopShortcutRecording(true); if (NOTE_SHORTCUTS) state.shortcutBindings = NOTE_SHORTCUTS.reset(); applyShortcutBindings(); renderNoteShortcutSettings(); } },
      { id: 'system', label: ['系统', 'System'], icon: 'note-icon-settings', panel: systemSettings.panel, keywords: '性能 内存 动画 预读 预加载 缓存 清理 清晰度 启动 performance memory animation prefetch preload cache clear resolution startup', reset: () => { noteSystem.reset(); pref?.resetGraphPreload?.(); } },
      { id: 'notebooks', label: ['笔记本', 'Notebooks'], icon: 'note-icon-notebook-filled', panel: notebookSettingsPanel, searchMode: 'category', keywords: '显示 隐藏 恢复 visibility hidden show restore notebooks', reset: resetNotebookVisibility },
      { id: 'extensions', label: ['扩展', 'Extensions'], icon: 'note-icon-puzzle', panel: extensionSettings.panel, layout: 'fill',
        keywords: '插件 公式 latex snippets plugin 扩展 extension', searchTargets: query => extensionSettings.searchTargets(query),
        onReveal: target => extensionSettings.reveal(target), reset: () => { const saved = window.RelatumNoteExtensions.reset(); if (saved) extensionSettings.reset(); return saved; } },
    ];
    settingsDialog = window.RelatumSettingsDialog.create({ content: settingsPop, categories, language,
      onSearch(query) { if (aiEnabled() && !aiSettingsHost.querySelector('[data-ai-field]') && /deepseek|api|模型|预设|提示词|思考|强度|温度|连接|接口|地址|流式|输出|超时|token|top.?p|model|preset|prompt|temperature|stream|timeout|effort|base.?url|\bkey\b|\bai\b/.test(query)) return ensureAI().then(ai => ai.prepareSettings()); },
      async resetAll() { resetNoteSettings(); await resetNotebookVisibility(); noteSystem.reset(); resetLibraryPreferences(); resetGuide(); sidePreferences.reset(); if (window.RelatumNoteExtensions.reset()) extensionSettings.reset(); if (canvasEnabled()) resetCanvas(); await markdownFileSettings.reset(); await resetAI(); },
      onOpen() {
        if (!state.settingsOpen) setLibraryAdvancedSort(false);
        state.settingsOpen = true; aiDialogReturning = false;
        settingsTrigger.setAttribute('aria-expanded', 'true'); libraryTrigger.setAttribute('aria-expanded', 'true'); renderAI();
      },
      onClose({ reason }) {
        linkCompletionSettings?.close();
        settingsChoices?.close();
        finishLibrarySortMotion();
        aiSequence++;
        systemSettings.setActive(false);
        markdownFileSettings.setActive(false);
        extensionSettings.setActive(false);
        aiDialogReturning = reason === 'user' && aiSettingsCategory === 'ai-chat' && !aiPageHiding && noteWorkspaceVisible()
          && !graphPresentation && aiEnabled() && sidePages().includes('ai');
        state.settingsOpen = false; settingsTrigger.setAttribute('aria-expanded', 'false'); libraryTrigger.setAttribute('aria-expanded', 'false');
        stopShortcutRecording(true); canvasStylePanel?.suspend(); sidePreferences.suspend(); aiController?.closeSettings();
        if (aiDialogReturning) aiController?.holdPresentation(); else aiController?.suspend();
      },
      onClosed({ reason }) {
        extensionSettings.close();
        const returning = aiDialogReturning; aiDialogReturning = false;
        if (returning && reason === 'user' && !aiPageHiding && noteWorkspaceVisible() && !graphPresentation && aiEnabled() && sidePages().includes('ai')) {
          state.sideMode = 'ai'; setSideOpen(true);
        } else { aiController?.suspend(); renderAI(); }
      },
      onCategoryChange(category) {
        linkCompletionSettings?.close();
        settingsChoices?.close();
        finishLibrarySortMotion();
        aiSettingsCategory = category; aiDialogReturning = false;
        if (category === 'notebooks') renderNotebookSettings();
        systemSettings.setActive(category === 'system' && !!settingsDialog?.isOpen && noteWorkspaceVisible());
        extensionSettings.setActive(category === 'extensions');
        markdownFileSettings.setActive(category === 'markdown-files');
        stopShortcutRecording(true); canvasStylePanel?.suspend(); sidePreferences.suspend();
        if (category === 'ai') ensureAI().then(ai => { if (settingsDialog?.isOpen && aiSettingsCategory === 'ai' && noteWorkspaceVisible()) ai.settings(); }).catch(error => showToast(error.message, 'error'));
        else aiController?.closeSettings();
        renderAI();
      },
      onKeyDown(event) {
        if (!state.recordingShortcutCommand) return false;
        event.preventDefault();
        if (event.key === 'Escape') stopShortcutRecording(true);
        else { const binding = NOTE_SHORTCUTS?.bindingFromEvent(event); if (binding) acceptShortcutBinding(state.recordingShortcutCommand, binding); else setShortcutStatus(noteSettingsCopy('invalid')); }
        return true;
      },
    });
    syncNoteThemeSettings();
    const themePortal = document.createElement('div'); themePortal.className = 'note-theme-popovers';
    settingsDialog.dialog.append(themePortal);
    settingsChoices = window.RelatumReviewControls.createManager(settingsPop, themePortal);
    settingsChoices.enhance(themeSelect);
    if (appleSelectionSelect) settingsChoices.enhance(appleSelectionSelect);
    if (headingFoldArrowsSelect) {
      syncHeadingFoldArrowsSetting();
      headingFoldArrowsSelect.addEventListener('change', () => {
        const mode = headingFoldArrowsSelect.value;
        try { localStorage.setItem(HEADING_FOLDING_KEY, mode); }
        catch (error) {
          settingsDialog.setStatus(language() === 'en' ? 'Could not save the heading fold arrow setting.' : '标题折叠箭头设置保存失败。');
          syncHeadingFoldArrowsSetting();
          return;
        }
        applyHeadingFoldArrows(mode);
      });
    }
    if (imagePathStyleSelect) {
      syncNoteImagePathSettings();
      settingsChoices.enhance(imagePathStyleSelect).element.querySelector('button').setAttribute('aria-describedby', 'note-image-path-hint');
      imagePathStyleSelect.addEventListener('change', () => {
        try {
          localStorage.setItem(NOTE_IMAGE_PATH_STYLE_KEY, imagePathStyleSelect.value);
          noteImagePathStyle = imagePathStyleSelect.value;
        } catch (_) {
          settingsDialog.setStatus(language() === 'en' ? 'Could not save the image path setting.' : '图片路径设置保存失败。');
          syncNoteImagePathSettings();
        }
      });
    }
    if (databasePdfOpenSelect) {
      syncDatabasePdfOpenSettings();
      settingsChoices.enhance(databasePdfOpenSelect);
      databasePdfOpenSelect.addEventListener('change', () => {
        try {
          localStorage.setItem(DATABASE_PDF_OPEN_KEY, databasePdfOpenSelect.value);
          databasePdfOpen = databasePdfOpenSelect.value;
        } catch (_) {
          settingsDialog.setStatus(language() === 'en' ? 'Could not save how database PDFs open.' : '数据库 PDF 打开方式保存失败。');
          syncDatabasePdfOpenSettings();
        }
      });
    }
    syncListOptions();
    if (chartPaletteSelect && window.RelatumNoteChartPalette) {
      syncNoteChartPaletteSettings();
      settingsChoices.enhance(chartPaletteSelect);
      window.addEventListener(window.RelatumNoteChartPalette.changed, syncNoteChartPaletteSettings);
      chartPaletteSelect.addEventListener('change', () => {
        if (!window.RelatumNoteChartPalette.apply(chartPaletteSelect.value)) {
          settingsDialog.setStatus(language() === 'en' ? 'Could not save chart colors. Please retry.' : '图表配色保存失败，请重试');
        }
        syncNoteChartPaletteSettings();
      });
    }
    for (const select of [libraryNamePriority, librarySharedPrefixPriority]) {
      const choice = settingsChoices.enhance(select);
      choice.element.querySelector('button').setAttribute('aria-describedby', select.getAttribute('aria-describedby'));
      select.addEventListener('change', setTreeNamePriority);
    }
    libraryAdvancedSortButton.addEventListener('click', () => setLibraryAdvancedSort(libraryAdvancedSort.inert, true));
    syncTreeNamePriority();
    linkCompletionSettings = window.RelatumNoteLinkCompletion?.createSettings(editing, { portal: themePortal,
      onOpen() { settingsDialog.finishContentMotion(); prepareWorkspacePopover('settings'); },
      onError() { settingsDialog.setStatus(language() === 'en' ? 'Could not save link completion settings. Please retry.' : '双向链接补全设置保存失败，请重试'); },
    });
    const prepareSettingsChoice = event => {
      if (event.type === 'keydown' && (event.isComposing || !['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key))) return;
      if (event.target.closest('.note-settings-theme .review-choice-trigger')) {
        if (libraryNameSortOptions.contains(event.target)) finishLibrarySortMotion();
        settingsDialog.finishContentMotion(); prepareWorkspacePopover('settings');
      }
    };
    settingsPop.addEventListener('click', prepareSettingsChoice, true);
    settingsPop.addEventListener('keydown', prepareSettingsChoice, true);
    themeSelect.addEventListener('change', () => {
      if (!window.RelatumNoteTheme.apply(themeSelect.value)) {
        syncNoteThemeSettings(); settingsDialog.setStatus(language() === 'en' ? 'Could not save the theme. Please retry.' : '主题保存失败，请重试');
      }
    });
    appleSelectionSelect?.addEventListener('change', () => {
      if (!window.RelatumNoteTheme.applyAppleSelection(appleSelectionSelect.value)) {
        syncNoteThemeSettings(); settingsDialog.setStatus(language() === 'en' ? 'Could not save selection feedback. Please retry.' : '选中提示保存失败，请重试');
      }
    });
    settingsDialog.dialog.querySelector('[data-settings-search]').addEventListener('input', () => { settingsChoices.close(); linkCompletionSettings?.close(); });
    document.addEventListener('relatum:languagechange', () => {
      settingsChoices.close();
      finishLibrarySortMotion();
      syncNoteThemeSettings(); syncListOptions(); syncNoteChartPaletteSettings(); syncNoteImagePathSettings(); syncDatabasePdfOpenSettings();
      linkCompletionSettings?.refresh(); syncHeadingFoldArrowsSetting();
    });
    settingsDialog.dialog.addEventListener('click', handleWorkspaceClick);
    settingsTrigger.setAttribute('aria-controls', 'note-settings-dialog');
    libraryTrigger.setAttribute('aria-controls', 'note-settings-dialog');
    if (canvasEnabled()) canvasStylePanel = window.RelatumNoteCanvasStyle?.initPanel(canvasSettingsContent, () => pref?.resetCanvasNodeScale?.(), { defaultsHost });
    document.addEventListener('relatum:languagechange', () => { translateGuideOptions(); translateSidebar(); systemSettings.refresh(); extensionSettings.refresh(); markdownFileSettings.refresh(); renderNotebookSettings(); aiController?.setLanguage(); settingsDialog.setLanguage(); });
  }

  function resetEditingSettings() {
    if (window.RelatumNoteLinkCompletion && !window.RelatumNoteLinkCompletion.reset()) {
      throw new Error(language() === 'en' ? 'Could not reset link completion settings.' : '双向链接补全设置恢复失败');
    }
    linkCompletionSettings?.refresh();
    try { localStorage.removeItem(SELECTION_MATCH_HIGHLIGHT_KEY); } catch (_) {}
    applySelectionMatchHighlight(false, false);
    try { localStorage.removeItem(HEADING_FOLDING_KEY); } catch (error) {}
    applyHeadingFoldArrows(DEFAULT_HEADING_FOLD_ARROWS);
    localStorage.removeItem(NOTE_IMAGE_PATH_STYLE_KEY);
    noteImagePathStyle = 'relative';
    syncNoteImagePathSettings();
    localStorage.removeItem(DATABASE_PDF_OPEN_KEY);
    databasePdfOpen = 'internal';
    syncDatabasePdfOpenSettings();
    return true;
  }
  function resetNoteSettings() {
    resetEditingSettings();
    resetNoteTheme();
    resetNoteChartPalette();
    setListStyle('circle');
    const preference = window.RelatumNotePreferences;
    preference?.resetGraphSpacing?.();
    preference?.resetGraphPreload?.();
    if (preference) preference.resetImageTextScale();
    if (preference && typeof preference.resetFontScale === 'function') preference.resetFontScale();
    else {
      try { localStorage.removeItem('canvas:noteFontScale:v1'); } catch (error) {}
      document.documentElement.style.setProperty('--note-font-scale', '1');
    }
    if (NOTE_SHORTCUTS) state.shortcutBindings = NOTE_SHORTCUTS.reset();
    applyShortcutBindings();
    syncNoteSettingsFontScale();
    renderNoteShortcutSettings();
  }

  function replaceFallbackSelection(prefix, suffix, placeholder) {
    if (!fallbackEditor) return false;
    const start = fallbackEditor.selectionStart;
    const end = fallbackEditor.selectionEnd;
    const selected = fallbackEditor.value.slice(start, end) || placeholder || '';
    const insert = prefix + selected + suffix;
    fallbackEditor.setRangeText(insert, start, end, 'end');
    if (start === end && selected) fallbackEditor.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    markChanged(editorSnapshot());
    return true;
  }

  function runFallbackShortcut(event) {
    if (!NOTE_SHORTCUTS || !fallbackEditor || event.defaultPrevented) return false;
    const binding = NOTE_SHORTCUTS.bindingFromEvent(event);
    if (!binding) return false;
    const command = NOTE_SHORTCUTS.COMMANDS.find((entry) => (state.shortcutBindings[entry.id] || []).includes(binding));
    if (!command) {
      if (!NOTE_SHORTCUTS.inactiveDefaultBindings(state.shortcutBindings).includes(binding)) return false;
      event.preventDefault();
      return true;
    }
    if ((command.id === 'math' || command.id === 'cards') && (event.isComposing || event.keyCode === 229)) return false;
    event.preventDefault();
    if (command.id === 'save') flushSave();
    else if (command.id === 'bold') replaceFallbackSelection('**', '**', '粗体');
    else if (command.id === 'italic') replaceFallbackSelection('*', '*', '斜体');
    else if (command.id === 'strike') replaceFallbackSelection('~~', '~~', '删除线');
    else if (command.id === 'highlight') replaceFallbackSelection('==', '==', '高光');
    else if (command.id === 'inline-code') replaceFallbackSelection('`', '`', '代码');
    else if (command.id === 'code-block') replaceFallbackSelection('```\n', '\n```', '');
    else if (command.id === 'math') insertFallbackBlock('math');
    else if (command.id === 'cards') insertFallbackBlock('cards');
    else if (command.id === 'link') replaceFallbackSelection('[', '](https://)', '链接文字');
    return true;
  }

  function insertFallbackBlock(kind) {
    if (!noteWorkspaceVisible() || !state.current || state.settingsOpen || state.viewMode === 'reading'
        || document.activeElement !== fallbackEditor || fallbackEditor.hidden || fallbackEditor.readOnly || fallbackEditor.disabled) return false;
    const start = fallbackEditor.selectionStart, end = fallbackEditor.selectionEnd;
    const value = fallbackEditor.value, selected = value.slice(start, end), after = value.slice(end, end + 2);
    if (kind === 'cards' && !window.RelatumNoteLiveSyntax?.cardsTemplateAllowed(value, start, end)) return false;
    const leading = start > 0 && value[start - 1] !== '\n' ? '\n' : '';
    const trailing = end < value.length ? (after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n') : '';
    const insert = leading + (kind === 'cards' ? '```cards\n### \n' : '$$\n') + selected + (selected.endsWith('\n') ? '' : '\n') + (kind === 'cards' ? '```' : '$$') + trailing;
    // Use native insertion so the complete block is one textarea undo step.
    // Chromium loses the first inserted line on redo when a replacement consumes
    // the final newline. Keep it for insertion, then delete it in the same typing group.
    const nativeEnd = end === value.length && selected.endsWith('\n') ? end - 1 : end;
    fallbackEditor.setSelectionRange(start, nativeEnd);
    let inserted = false;
    try { inserted = !!document.execCommand?.('insertText', false, insert); } catch (error) {}
    if (!inserted) fallbackEditor.setRangeText(insert, start, end, 'end');
    else if (nativeEnd !== end) {
      let deleted = false;
      try { deleted = !!document.execCommand('forwardDelete'); } catch (error) {}
      if (!deleted) fallbackEditor.setRangeText('', start + insert.length, start + insert.length + 1, 'end');
    }
    const caret = start + leading.length + (kind === 'cards' ? 13 : 3);
    fallbackEditor.setSelectionRange(caret, caret);
    markChanged(editorSnapshot());
    return true;
  }

  function persistViewStates() {
    clearTimeout(viewStatesTimer); viewStatesTimer = 0;
    if (!viewStatesDirty) return;
    try {
      localStorage.setItem(VIEW_STATES_KEY, JSON.stringify(Array.from(viewStates)));
      viewStatesDirty = false;
    } catch (error) {} // Position memory must never prevent editing or saving the note.
  }

  function rememberViewState(path, view) {
    if (!path) return;
    const normalized = {
      anchor: Math.max(0, Math.floor(Number(view.anchor) || 0)),
      head: Math.max(0, Math.floor(Number(view.head) || 0)),
      scrollTop: Math.max(0, Number(view.scrollTop) || 0),
      ...foldViewState(view),
    };
    const viewport = normalizeViewport(view.viewport);
    if (viewport) normalized.viewport = viewport;
    const previous = viewStates.get(path);
    if (previous && previous.anchor === normalized.anchor && previous.head === normalized.head
      && previous.scrollTop === normalized.scrollTop && JSON.stringify(previous.viewport) === JSON.stringify(normalized.viewport)
      && previous.headingRevision === normalized.headingRevision && JSON.stringify(previous.headingFolds) === JSON.stringify(normalized.headingFolds)
      && Array.from(viewStates.keys()).pop() === path) return;
    viewStates.delete(path); viewStates.set(path, normalized);
    while (viewStates.size > VIEW_STATES_LIMIT) viewStates.delete(viewStates.keys().next().value);
    viewStatesDirty = true;
    if (!viewStatesTimer) viewStatesTimer = setTimeout(persistViewStates, VIEW_STATES_DELAY);
  }

  function remapViewStates(source, destination) {
    window.RelatumNoteLiveEditor?.remapQuiz(source, destination);
    Array.from(recentFiles).forEach(([path, time]) => { const next = mapPath(path, source, destination); if (next !== path) { recentFiles.delete(path); recentFiles.set(next, time); } });
    persistRecent(); if (noteBrowser) noteBrowser.invalidate();
    const entries = Array.from(viewStates);
    entries.forEach(([path]) => { if (mapPath(path, source, destination) !== path) viewStates.delete(path); });
    entries.forEach(([path, view]) => {
      const next = mapPath(path, source, destination);
      if (next !== path) rememberViewState(next, view);
    });
    if (state.current && (state.current.path === destination || state.current.path.startsWith(destination + '/'))) {
      rememberEditorState(state.current);
    }
    persistViewStates();
  }

  function normalizeViewport(value) { return window.RelatumNoteLiveEditor?.normalizeViewportAnchor(value) || null; }
  function cancelDocumentViewportRestore() {
    viewportRestoreSequence++;
    liveEditor?.cancelViewportRestore();
    window.RelatumNoteLiveEditor?.cancelViewportRestore(readingHost);
  }
  function viewportRestoreCurrent(documentState = state.current, mode = state.viewMode) {
    const sequence = viewportRestoreSequence, epoch = noteVisibilityEpoch;
    return () => sequence === viewportRestoreSequence && epoch === noteVisibilityEpoch
      && documentState === state.current && mode === state.viewMode && noteWorkspaceVisible()
      && !browserResultsActive() && !graphPresentation;
  }
  function restoreDeferredViewport() {
    if (!deferredViewportDocument || deferredViewportDocument !== state.current || !noteWorkspaceVisible()
        || graphPresentation || browserResultsActive()) return;
    // Hidden preloads have no measurable viewport. Reveal their saved bookmark
    // only after the host becomes visible (including return from Browse).
    const documentState = deferredViewportDocument; deferredViewportDocument = null;
    cancelDocumentViewportRestore();
    if (state.viewMode === 'reading') window.RelatumNoteLiveEditor?.restoreReadingViewport(readingHost, documentState.viewport, { isCurrent: viewportRestoreCurrent() });
    else if (liveEditor) liveEditor.restoreViewport(documentState.viewport, { isCurrent: viewportRestoreCurrent() });
    else fallbackEditor.scrollTop = documentState.scrollTop;
  }
  function editorSnapshot(captureViewport = false) {
    const deferred = captureViewport && !!state.current && (deferredViewportDocument === state.current
      || (root.hidden || !state.active) && !!normalizeViewport(state.current.viewport));
    const viewport = deferred ? state.current?.viewport : captureViewport ? (state.viewMode === 'reading'
      ? window.RelatumNoteLiveEditor?.captureReadingViewport(readingHost) : liveEditor?.captureViewport()) : null;
    if (state.viewMode === 'reading' && state.current) {
      return {
        value: state.current.content || '',
        anchor: state.current.selectionStart || 0,
        head: state.current.selectionEnd ?? state.current.selectionStart ?? 0,
        scrollTop: deferred ? state.current.scrollTop : readingHost && readingHost.scrollTop || 0,
        ...(viewport ? { viewport } : {}),
      };
    }
    if (liveEditor) return { ...liveEditor.snapshot(), ...(viewport ? { viewport } : {}), ...(deferred ? { scrollTop: state.current.scrollTop } : {}) };
    return {
      value: fallbackEditor.value,
      anchor: fallbackEditor.selectionStart || 0,
      head: fallbackEditor.selectionEnd ?? fallbackEditor.selectionStart ?? 0,
      scrollTop: deferred ? state.current.scrollTop : fallbackEditor.scrollTop || 0,
    };
  }

  function whenEditorInputSettled() {
    const editor = liveEditor && typeof liveEditor.whenInputSettled === 'function' ? liveEditor.whenInputSettled() : Promise.resolve(true);
    return noteDatabase?.inputPending() ? Promise.all([editor, noteDatabase.whenInputSettled(state.current?.path || '')]) : editor;
  }

  function editorInputPending() {
    return !!(liveEditor?.inputPending || noteDatabase?.inputPending());
  }

  function editorScrollElement() {
    if (state.viewMode === 'reading' && readingHost) return readingHost;
    if (!liveEditor) return fallbackEditor;
    return liveEditor.view && liveEditor.view.scrollDOM || fallbackEditor;
  }

  function mountInlineTitle(surface = documentSurface, mode = state.viewMode) {
    const scroller = surfaceScroller(surface, mode);
    const host = scroller === surface.fallbackEditor ? surface.container : scroller;
    if (surface.titleShell.parentNode !== host) host.prepend(surface.titleShell);
  }

  function syncFallbackTitleScroll(surface = documentSurface) {
    if (surface.editor || surface.titleShell.parentNode !== surface.container) return;
    // A textarea scrolls its text internally and cannot contain the filename input.
    surface.titleShell.style.setProperty('--note-fallback-title-scroll', Math.max(0, surface.fallbackEditor.scrollTop) + 'px');
  }

  function updateFocusToggle() {
    if (!focusToggle) return;
    const label = tr(state.focusMode ? 'exitFocus' : 'enterFocus');
    focusToggle.setAttribute('aria-pressed', state.focusMode ? 'true' : 'false');
    focusToggle.setAttribute('aria-label', label);
    focusToggle.title = label;
  }

  function requestEditorMeasure() {
    if (liveEditor && liveEditor.view) liveEditor.view.requestMeasure();
  }

  function setFocusMode(active) {
    const next = !!active;
    if (state.focusMode === next) return;
    state.focusMode = next;
    const seq = ++state.focusMotionSeq;
    clearTimeout(state.focusMotionTimer);
    document.body.classList.remove('note-focus-restoring');
    document.body.classList.add('note-focus-transitioning');
    document.body.classList.toggle('note-focus-mode', state.focusMode);
    try { localStorage.setItem(NOTE_FOCUS_KEY, state.focusMode ? '1' : '0'); } catch (error) {}
    updateFocusToggle();
    document.dispatchEvent(new CustomEvent('relatum:note-focuschange', { detail: { active: state.focusMode } }));
    requestAnimationFrame(() => { if (seq === state.focusMotionSeq) requestEditorMeasure(); });
    state.focusMotionTimer = setTimeout(() => {
      if (seq !== state.focusMotionSeq) return;
      state.focusMotionTimer = 0;
      document.body.classList.remove('note-focus-transitioning');
      requestEditorMeasure();
    }, FOCUS_MOTION_MS + 40);
  }

  function setEditorDocument(documentState) {
    syncNoteDatabase();
    cancelDocumentViewportRestore();
    deferredViewportDocument = documentState && normalizeViewport(documentState.viewport) && !noteWorkspaceVisible() ? documentState : null;
    closeContextMenu();
    if (!documentState) {
      cancelStatistics();
      window.RelatumNoteLiveEditor?.releaseReadingDocument(readingHost, documentSurface.titleShell);
    }
    const payload = {
      value: documentState && documentState.content || '',
      notePath: documentState && documentState.path || '',
      anchor: documentState && documentState.selectionStart || 0,
      head: documentState ? (documentState.selectionEnd ?? documentState.selectionStart ?? 0) : 0,
      scrollTop: documentState && documentState.scrollTop || 0,
      viewport: documentState?.viewport,
      headingFolds: documentState?.headingFolds,
      viewportCurrent: viewportRestoreCurrent(documentState),
    };
    documentSurface.readingSession = null;
    if (liveEditor) liveEditor.setDocument(payload);
    if (!liveEditor && state.viewMode !== 'reading') {
      fallbackEditor.value = payload.value;
      fallbackEditor.scrollTop = payload.scrollTop;
      requestAnimationFrame(() => fallbackEditor.setSelectionRange(payload.anchor, payload.head));
    } else fallbackEditor.value = '';
    if (state.viewMode === 'reading' && documentState) renderReadingDocument(payload);
    noteOutline?.documentChanged();
  }

  function focusEditor() {
    if (root.classList.contains('note-browser-showing-results')) return;
    if (state.viewMode === 'reading' && readingHost) readingHost.focus({ preventScroll: true });
    else if (!liveEditor) fallbackEditor.focus({ preventScroll: true });
    else liveEditor.focus();
  }
  function focusInlineTitle() {
    if (!state.current) { focusEditor(); return; }
    documentSurface.title.focus();
    documentSurface.title.select();
  }
  function replaceEditorSelection(text) {
    if (liveEditor) { liveEditor.replaceSelection(text); return; }
    fallbackEditor.setRangeText(text, fallbackEditor.selectionStart, fallbackEditor.selectionEnd, 'end');
    markChanged(editorSnapshot());
  }

  function insertFallbackPaste(text) {
    let inserted = false;
    try {
      inserted = document.activeElement === fallbackEditor && !!document.execCommand?.('insertText', false, text);
    } catch (error) {}
    if (!inserted) replaceEditorSelection(text);
  }

  function clipboardLinkMarkdown(text, html, getContext, inlineOnly) {
    text = window.MarkdownMini?.normalizePastedMath(text, getContext, inlineOnly) ?? text;
    return window.MarkdownMini?.pastedLinkMarkdown(text, html, getContext, inlineOnly) ?? text;
  }

  function pasteClipboardSvg(text, html, context) {
    if (!html || html.length > CLIPBOARD_IMAGE_HTML_LIMIT || !/<img\s/i.test(html) || !/data:image\/svg\+xml[;,]/i.test(html)) return null;
    // A template keeps clipboard markup inert. Only the copied image's source is read.
    const template = document.createElement('template');
    template.innerHTML = html;
    const contents = Array.from(template.content.childNodes).filter(node =>
      node.nodeType === Node.ELEMENT_NODE || node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (contents.length !== 1 || contents[0].nodeName !== 'IMG') return null;
    const source = contents[0].getAttribute('src')?.trim() || '';
    const plain = text.trim();
    if (!/^data:image\/svg\+xml[;,]/i.test(source) || (plain && plain !== source)) return null;
    try {
      const header = /^data:image\/svg\+xml(?:;charset=utf-8)?(;base64)?,/i.exec(source);
      if (!header) throw new TypeError('Invalid SVG data URL');
      const payload = decodeURIComponent(source.slice(header[0].length).split('#', 1)[0]);
      let bytes;
      if (header[1]) {
        const base64 = payload.replace(/[\t\n\f\r ]/g, '');
        if (base64.length > Math.ceil(SVG_UPLOAD_LIMIT / 3) * 4) throw new RangeError('SVG clipboard size');
        bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      } else {
        if (payload.length > SVG_UPLOAD_LIMIT) throw new RangeError('SVG clipboard size');
        bytes = new TextEncoder().encode(payload);
      }
      if (bytes.length > SVG_UPLOAD_LIMIT) throw new RangeError('SVG clipboard size');
      if (!bytes.length) throw new TypeError('Empty SVG');
      return uploadImages([new File([bytes], 'image.svg', { type: SVG_MIME })], context);
    } catch (error) {
      showToast(tr(error instanceof RangeError ? 'svgUploadTooLarge' : 'clipboardSvgInvalid'), 'error');
      return Promise.resolve();
    }
  }

  let wikiOpenTask = null;
  async function openWikiFromEditor(rawTarget, options) {
    const documentState = state.current, target = normalizedWikiTarget(rawTarget);
    if (!documentState || !target || !noteWorkspaceVisible()) return;
    const reuseActiveTab = options?.reuseActiveTab !== false;
    const path = documentState.path, tab = state.activeTab, sequence = state.openSeq, visibility = noteVisibilityEpoch;
    if (wikiOpenTask?.document === documentState && wikiOpenTask.target === target
        && wikiOpenTask.sequence === sequence && wikiOpenTask.visibility === visibility
        && wikiOpenTask.reuseActiveTab === reuseActiveTab) return wikiOpenTask.promise;
    const task = { document: documentState, target, sequence, visibility, reuseActiveTab };
    const valid = () => wikiOpenTask === task && noteWorkspaceVisible() && visibility === noteVisibilityEpoch
      && state.current === documentState && documentState.path === path && state.activeTab === tab && state.openSeq === sequence;
    wikiOpenTask = task;
    task.promise = (async () => {
      if (!(await flushSave(documentState)) || !valid()) return;
      const writtenTarget = String(rawTarget || '').split('|', 1)[0];
      const hashAt = writtenTarget.indexOf('#');
      if (hashAt >= 0) {
        try {
          const resolved = await request('/api/note-links?target=' + encodeURIComponent(target));
          if (!valid()) return;
          if (resolved.state === 'resolved') {
            if (await openNote(resolved.path, { reuseActiveTab })) scheduleHeadingJump(writtenTarget.slice(hashAt + 1), resolved.path, visibility);
            return;
          }
          if (resolved.state === 'ambiguous') { showToast(tr('ambiguous'), 'warning'); return; }
          if (resolved.state === 'indexing') {
            showToast(language() === 'en' ? 'The note index is still loading.' : '正在整理笔记索引。');
            return;
          }
        } catch (error) { if (!valid()) return; }
      }
      if (!(await ensureLinks()) || !valid()) return;
      const outgoing = outgoingForWiki(rawTarget);
      if (outgoing && outgoing.path) {
        const fragment = hashAt >= 0 ? writtenTarget.slice(hashAt + 1) : '';
        if (await openNote(outgoing.path, { reuseActiveTab })) scheduleHeadingJump(fragment, outgoing.path, visibility);
        return;
      }
      if (outgoing && outgoing.state === 'ambiguous') { showToast(tr('ambiguous'), 'warning'); return; }
      const parts = target.replace(/\\/g, '/').split('/').filter(Boolean);
      const name = parts.pop(), hasPath = parts.length > 0;
      if (!name) return;
      return createEntry('note', { parent: hasPath ? parts.join('/') : parentPath(path), name, createParents: hasPath, guard: valid, reuseActiveTab });
    })();
    try { return await task.promise; }
    finally { if (wikiOpenTask === task) wikiOpenTask = null; }
  }

  function normalizedLinkTarget(rawTarget) {
    let target = String(rawTarget || '').trim();
    if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1).trim();
    const titled = /^(\S+)[ \t]+(?:"[^"]*"|'[^']*')$/.exec(target);
    return titled ? titled[1] : target;
  }

  function decodedLinkPart(value) {
    try { return decodeURIComponent(String(value || '')); }
    catch (error) { return String(value || ''); }
  }

  function resolveRelativeNotePath(notePath, rawPath) {
    const parts = parentPath(notePath).split('/').filter(Boolean);
    for (const rawPart of decodedLinkPart(rawPath).replace(/\\/g, '/').split('/')) {
      const part = rawPart.trim();
      if (!part || part === '.') continue;
      if (part === '..') { if (!parts.length) return ''; parts.pop(); }
      else parts.push(part);
    }
    return parts.join('/');
  }

  function headingPosition(source, rawFragment) {
    const syntax = window.RelatumNoteLiveSyntax;
    if (syntax) {
      const normal = window.MarkdownMini.structure.normalizeSource(source);
      const matches = syntax.matchHeading(syntax.noteHeadingsFromString(normal), String(rawFragment || '').replace(/^#/, ''));
      if (matches.length !== 1) return null;
      const offset = matches[0].from;
      return { offset, markerOffset: offset, line: normal.slice(0, offset).split('\n').length - 1 };
    }
    const wanted = decodedLinkPart(rawFragment).replace(/^#/, '').trim().toLocaleLowerCase();
    if (!wanted) return { offset: 0, markerOffset: 0, line: 0 };
    const slug = (value) => String(value || '').trim().toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-');
    const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    let offset = 0;
    for (let index = 0; index < lines.length; index += 1) {
      const parsed = window.MarkdownMini && window.MarkdownMini.structure
        ? window.MarkdownMini.structure.parseHeading(lines[index]) : null;
      if (parsed && (parsed.text.trim().toLocaleLowerCase() === wanted || slug(parsed.text) === wanted)) {
        return { offset, markerOffset: offset + lines[index].indexOf('#'), line: index };
      }
      offset += lines[index].length + 1;
    }
    return null;
  }

  function jumpToHeading(fragment) {
    if (!state.current || !fragment) return false;
    const position = headingPosition(state.current.content, fragment);
    if (!position) return false;
    if (state.viewMode === 'reading' && readingHost) {
      window.RelatumNoteLiveEditor?.revealReadingHeading(readingHost, position.offset);
      const heading = readingHost.querySelector(typeof window.RelatumNoteLiveEditor?.renderMarkdown === 'function'
        ? '[data-note-heading-from="' + position.markerOffset + '"]'
        : '[data-ln="' + position.line + '"]');
      if (!heading) return false;
      cancelDocumentViewportRestore();
      readingHost.scrollTop += heading.getBoundingClientRect().top - readingHost.getBoundingClientRect().top;
      return true;
    }
    if (liveEditor && typeof liveEditor.revealPosition === 'function') {
      liveEditor.revealPosition(position.offset);
      return true;
    }
    fallbackEditor.focus();
    fallbackEditor.setSelectionRange(position.offset, position.offset);
    return true;
  }

  function scheduleHeadingJump(fragment, path, visibility = noteVisibilityEpoch) {
    if (!fragment || state.current?.path !== path || visibility !== noteVisibilityEpoch) return;
    const current = viewportRestoreCurrent(), sequence = state.openSeq;
    // A delayed link must yield to a new document or the user's own navigation.
    const valid = () => current() && sequence === state.openSeq && state.current?.path === path;
    requestAnimationFrame(() => {
      if (valid()) requestAnimationFrame(() => { if (valid()) jumpToHeading(fragment); });
    });
  }

  function outlineVisible() {
    return !!outlineContent && noteWorkspaceVisible()
      && state.sideMode === 'outline' && root.classList.contains('links-overlay-open');
  }
  function outlineDocument() {
    if (!state.current || browserResultsActive()) return null;
    const source = state.viewMode === 'reading' ? window.MarkdownMini.structure.normalizeSource(state.current.content)
      : liveEditor ? liveEditor.snapshot().value : window.MarkdownMini.structure.normalizeSource(fallbackEditor.value);
    return { identity: state.current, path: state.current.path, source };
  }
  async function navigateOutline(heading, documentState, currentOperation) {
    const mode = state.viewMode;
    const valid = () => currentOperation() && outlineVisible() && !browserResultsActive()
      && state.current === documentState.identity && state.current?.path === documentState.path && state.viewMode === mode;
    if (!valid()) return false;
    if (editorInputPending()) await whenEditorInputSettled();
    if (!valid() || !(await flushCanvases())) return false;
    if (!valid()) return false;
    const source = outlineDocument()?.source;
    if (typeof source !== 'string') return false;
    const position = window.RelatumNoteOutline.mapHeadingPosition(heading, documentState.source, source);
    if (position === null) return false;
    // Native input can shift a target or turn the surrounding text into a code
    // block. Recheck changed source without blocking one large parser pass.
    if (source !== documentState.source) {
      const scan = window.RelatumNoteLiveSyntax.scanNoteHeadings(source); let result;
      do {
        const deadline = performance.now() + 8;
        do { result = scan.next(); } while (!result.done && performance.now() < deadline);
        if (!result.done) await new Promise(resolve => setTimeout(resolve, 0));
        if (!valid() || outlineDocument()?.source !== source) return false;
      } while (!result.done);
      if (!result.value.some(item => item.from === position && item.level === heading.level)) return false;
    }
    if (mode === 'reading') {
      cancelDocumentViewportRestore();
      window.RelatumNoteLiveEditor?.revealReadingHeading(readingHost, position);
      const target = readingHost.querySelector('[data-note-heading-from="' + position + '"]');
      if (!target) return false;
      readingHost.scrollTop += target.getBoundingClientRect().top - readingHost.getBoundingClientRect().top - 12;
    } else if (liveEditor) liveEditor.revealPosition(position, { align: 'start' });
    else {
      fallbackEditor.focus(); fallbackEditor.setSelectionRange(position, position);
      const lineHeight = parseFloat(getComputedStyle(fallbackEditor).lineHeight) || 24;
      fallbackEditor.scrollTop = Math.max(0, (source.slice(0, position).split('\n').length - 1) * lineHeight - 12);
    }
    return true;
  }
  function syncOutline() {
    const sequence = ++outlineLoadSequence;
    if (!outlineVisible()) { noteOutline?.suspend(); return; }
    if (noteOutline) { noteOutline.resume(); return; }
    if (!outlineLoader) outlineLoader = (async () => {
      if (!window.RelatumNoteOutline) await new Promise((resolve, reject) => {
        const script = document.createElement('script'); script.src = 'note-outline.js'; script.async = true;
        const failed = () => { script.remove(); reject(new Error(tr('readFailed'))); };
        script.onload = () => window.RelatumNoteOutline ? resolve() : failed(); script.onerror = failed;
        document.head.appendChild(script);
      });
    })().catch(error => { outlineLoader = null; throw error; });
    outlineLoader.then(() => {
      if (sequence !== outlineLoadSequence || !outlineVisible()) return;
      if (!noteOutline) noteOutline = window.RelatumNoteOutline.create(outlineContent, {
        language, motion: tabMotionPreference, getDocument: outlineDocument, inputPending: editorInputPending, whenInputSettled: whenEditorInputSettled,
        getSurface: () => ({ kind: state.viewMode === 'reading' ? 'reading' : liveEditor ? 'editor' : 'fallback',
          scroller: editorScrollElement(), view: state.viewMode === 'reading' ? null : liveEditor?.view }),
        navigate: navigateOutline,
        openHeadingMenu: (event, heading) => showHeadingMenu(event, heading.from),
      });
      noteOutline.resume();
    }).catch(() => {
      if (sequence !== outlineLoadSequence || !outlineVisible()) return;
      const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'note-outline-status';
      retry.textContent = language() === 'en' ? 'Outline unavailable. Click to retry' : '大纲暂时无法加载，点击重试';
      retry.addEventListener('click', syncOutline); outlineContent.replaceChildren(retry);
    });
  }

  async function openLocalNoteFile(target, imageSyntax) {
    if (!state.current) return false;
    try {
      await post('/api/open-external', { kind: 'note-file', note: state.current.path, target, imageSyntax });
      return true;
    } catch (error) {
      showToast(error.message || tr('externalOpenFailed'), 'error');
      return false;
    }
  }

  async function openAbsoluteNoteLink(target, action = 'open') {
    if (!state.current) return false;
    try {
      const body = { kind: 'note-file-url', note: state.current.path, target };
      if (action !== 'open') body.action = action;
      await post('/api/open-external', body);
      return true;
    } catch (error) { showToast(error.message || tr('externalOpenFailed'), 'error'); return false; }
  }

  async function openMarkdownTarget(rawTarget) {
    const target = normalizedLinkTarget(rawTarget);
    if (!target || !state.current) return false;
    if (/^file:/i.test(target)) return openAbsoluteNoteLink(target);
    if (/^(?:https?:|mailto:)/i.test(target)) {
      try { await post('/api/open-external', { kind: 'url', target }); return true; }
      catch (error) { showToast(error.message || tr('externalOpenFailed'), 'error'); return false; }
    }
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) {
      showToast(tr('externalOpenFailed'), 'error');
      return false;
    }
    const hashAt = target.indexOf('#');
    const pathPart = (hashAt >= 0 ? target.slice(0, hashAt) : target).split('?', 1)[0];
    const fragment = hashAt >= 0 ? target.slice(hashAt + 1) : '';
    if (!pathPart) return jumpToHeading(fragment);
    const resolved = resolveRelativeNotePath(state.current.path, pathPart);
    const entry = findEntry(resolved);
    if (/\.md$/i.test(resolved) && (!entry || entry.kind === 'note')) {
      const visibility = noteVisibilityEpoch;
      if (await openNote(resolved)) scheduleHeadingJump(fragment, resolved, visibility);
      return true;
    }
    return openLocalNoteFile(pathPart);
  }

  function normalizeViewMode(mode) {
    return mode === 'source' || mode === 'reading' ? mode : 'live';
  }

  function updateViewToggle() {
    if (currentMenuButton) currentMenuButton.disabled = !state.current || !noteActionAvailable('current-menu');
    const notebooksToggle = $('[data-note-action="toggle-notebooks"]');
    if (notebooksToggle) notebooksToggle.disabled = !noteActionAvailable('toggle-notebooks');
    if (!viewToggle) return;
    const sourceMode = state.viewMode === 'source';
    const label = tr(sourceMode ? 'switchToLive' : 'switchToSource');
    viewToggle.disabled = !state.current || !noteActionAvailable('toggle-source');
    viewToggle.setAttribute('aria-pressed', sourceMode ? 'true' : 'false');
    viewToggle.setAttribute('aria-label', label);
    viewToggle.setAttribute('data-ui-tooltip', label);
  }

  function updateImageTextTools(nextState) {
    if (nextState && typeof nextState === 'object') Object.assign(state.imageText, nextState);
    const enabled = !!(state.current && liveEditor && state.viewMode === 'live');
    if (!enabled || state.imageText.available || state.imageTextCleanupPath !== state.current.path) state.imageTextCleanupPath = '';
    if (!enabled || !state.imageText.available) state.imageText.active = false;
    const open = enabled && root.classList.contains('links-overlay-open') && (!!state.imageText.active || !!state.imageTextCleanupPath);
    if (imageTextToggle) {
      const label = tr('imageText');
      imageTextToggle.disabled = !enabled || !!state.imageTextBusy;
      imageTextToggle.setAttribute('aria-pressed', open ? 'true' : 'false');
      imageTextToggle.setAttribute('aria-label', label);
      imageTextToggle.setAttribute('data-ui-tooltip', label);
      imageTextToggle.classList.toggle('is-active', open);
    }
    if (!imageTextTools) return;
    imageTextTools.hidden = !open;
    imageTextTools.toggleAttribute('inert', !open);
    if (open) { positionSidePopover(imageTextTools, imageTextToggle); scheduleSidePopoverPosition(); }
    imageTextTools.querySelectorAll('[data-image-text-action="size"]').forEach((button) => {
      const selected = button.dataset.imageTextValue === state.imageText.size;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    imageTextTools.querySelectorAll('[data-image-text-action="color"]').forEach((button) => {
      const selected = button.dataset.imageTextValue === state.imageText.color;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    const add = imageTextTools.querySelector('[data-image-text-action="add"]');
    if (add) {
      add.classList.toggle('is-selected', !!state.imageText.armed);
      add.setAttribute('aria-pressed', state.imageText.armed ? 'true' : 'false');
      add.title = tr('addImageText');
    }
    const edit = imageTextTools.querySelector('[data-image-text-action="edit"]');
    if (edit) {
      edit.disabled = !state.imageText.canDelete;
      edit.title = tr('editImageText');
      edit.setAttribute('aria-label', tr('editImageText'));
    }
    const remove = imageTextTools.querySelector('[data-image-text-action="delete"]');
    if (remove) { remove.disabled = !state.imageText.canDelete; remove.title = tr('deleteImageText'); }
    const merge = imageTextTools.querySelector('[data-image-text-action="merge"]');
    if (merge) { merge.textContent = tr('mergeImageText'); merge.title = tr('mergeImageText'); }
    const cleanup = imageTextTools.querySelector('[data-image-text-action="cleanup"]');
    if (cleanup) {
      cleanup.textContent = language() === 'en' ? 'Delete text box data' : '删除文本框数据';
      cleanup.title = language() === 'en' ? 'Permanently clear this image’s text and unused text data in this note' : '永久删除选中图片的文字框及本篇未使用的文字框数据';
    }
    const busy = !!(state.imageTextBusy || state.assetCleanupBusy);
    const hasImage = enabled && !!state.imageText.available && !state.imageTextCleanupPath;
    const hasBox = hasImage && !!state.imageText.canDelete;
    const english = language() === 'en';
    const copy = (zh, en) => english ? en : zh;
    const sizes = { sm: ['小字号', 'Small text'], md: ['中字号', 'Medium text'], lg: ['大字号', 'Large text'], xl: ['特大字号', 'Extra-large text'], xxl: ['超大字号', 'Huge text'], xxxl: ['巨大字号', 'Giant text'] };
    const colors = { black: ['黑色', 'Black'], white: ['白色', 'White'], yellow: ['黄色', 'Yellow'], orange: ['橙色', 'Orange'], red: ['红色', 'Red'], purple: ['紫色', 'Purple'], blue: ['蓝色', 'Blue'], cyan: ['青色', 'Cyan'], green: ['绿色', 'Green'], gray: ['灰色', 'Gray'] };
    imageTextTools.setAttribute('aria-busy', String(busy));
    imageTextTools.querySelectorAll('button').forEach((button) => {
      const action = button.dataset.imageTextAction;
      let label = button.title || button.getAttribute('aria-label') || '';
      if (action === 'size' || action === 'color') {
        const names = (action === 'size' ? sizes : colors)[button.dataset.imageTextValue];
        label = names ? copy(...names) : label;
      }
      let reason = '';
      if (busy) reason = copy('正在处理，请稍候', 'Processing, please wait');
      else if (action !== 'cleanup' && !hasImage) reason = copy('请先选中图片', 'Select an image first');
      else if (['edit', 'delete'].includes(action) && !hasBox) reason = copy('请先选中文字框', 'Select a text box first');
      else if (action === 'merge' && !state.imageText.hasText) reason = copy('请先在图片上添加文字', 'Add text to the image first');
      else if (action === 'cleanup' && !hasImage && !state.imageTextCleanupPath) reason = copy('没有可删除的文字框数据', 'No text box data to delete');
      button.disabled = !!reason;
      let hint = reason;
      if (!hint && ['size', 'color'].includes(action)) hint = hasBox
        ? copy('应用于选中文字框，并用于新建文字框', 'Apply to the selected text box and new text boxes')
        : copy('用于接下来新建的文字框', 'Use for new text boxes');
      if (!hint && action === 'add') hint = state.imageText.armed
        ? copy('点击图片放置文字；再次点击取消', 'Click the image to place text; click again to cancel')
        : copy('点击后，在图片上选择文字位置', 'Click, then choose a position on the image');
      if (!hint && action === 'edit') hint = copy('Enter 或双击编辑；直接打字在末尾追加；编辑时单击另一框继续编辑，右键提交并退出编辑', 'Enter or double-click to edit; typing appends; click another box to continue editing, or right-click to save and exit editing');
      if (!hint && action === 'delete') hint = copy('删除选中文字框及其数据，可撤销；编辑中 Delete 只删除文字', 'Delete the selected text box and its data; undo is available. While editing, Delete removes characters');
      if (!hint && action === 'merge') hint = copy('将文字合并为新的 PNG，保留原图；文字将不可单独编辑', 'Merge text into a new PNG and keep the original; text will no longer be editable');
      if (!hint && action === 'cleanup') hint = hasImage
        ? copy('永久删除选中图片文字及本篇未使用的文字框数据，不创建备份', 'Permanently delete this image’s text and unused text data in this note, without a backup')
        : copy('永久清理本篇未使用的文字框数据，不创建备份', 'Permanently clear unused text data in this note, without a backup');
      button.removeAttribute('title');
      button.setAttribute('aria-label', label);
      button.setAttribute('data-ui-tooltip', label + (hint ? ' · ' + hint : ''));
      button.setAttribute('data-ui-tooltip-source', label + (hint ? ' · ' + hint : ''));
    });
  }

  let imageTextOperationPromise = null;
  function runImageTextOperation(kind) {
    if (state.imageTextBusy || state.assetCleanupBusy || !state.current || !liveEditor) return imageTextOperationPromise;
    const target = state.current;
    state.imageTextBusy = true;
    state.imageTextEpoch = (state.imageTextEpoch || 0) + 1;
    clearTimeout(state.saveTimer); clearTimeout(state.retryTimer); stopExternalSync();
    updateImageTextTools();
    imageTextOperationPromise = (async () => {
      try {
        await whenEditorInputSettled();
        root.inert = true;
        await state.saveChain;
        await state.externalSyncChain;
        if (state.current !== target) throw new Error('笔记已经切换，请重新选择图片');
        const selected = liveEditor.imageTextTarget();
        if (!selected && kind === 'merge') throw new Error('请先选中图片');
        rememberEditorState(target);
        const payload = { path: target.path, content: target.content, revision: target.revision, selected,
          renderedLines: liveEditor.imageTextRenderedLines() };
        if (kind === 'merge') payload.data = await fileToBase64(await liveEditor.exportImageTextPng());
        const result = await post('/api/note-image-text-' + kind, payload);
        target.persistedGeneration = target.editGeneration;
        state.documentCache.delete(target.path);
        state.loadPromises.delete(target.path);
        applyDocument(result, { preserveViewState: true });
        showToast(language() === 'en' ? (kind === 'merge' ? 'Merged into PNG' : 'Text box data deleted')
          : (kind === 'merge' ? '已合并为 PNG 图片' : '文本框数据已删除'));
        return true;
      } catch (error) {
        showToast(error.message || tr('saveFailed'), 'error');
        return false;
      } finally {
        root.inert = false;
        state.imageTextBusy = false;
        updateImageTextTools();
        scheduleExternalSync();
      }
    })();
    return imageTextOperationPromise;
  }

  function persistImageTextDefaults(defaults) {
    if (!defaults || typeof defaults !== 'object') return;
    if (IMAGE_TEXT_SIZES.includes(defaults.size)) state.imageText.size = defaults.size;
    if (IMAGE_TEXT_COLORS.includes(defaults.color)) state.imageText.color = defaults.color;
    try {
      localStorage.setItem(IMAGE_TEXT_DEFAULTS_KEY, JSON.stringify({
        size: state.imageText.size,
        color: state.imageText.color,
      }));
    } catch (error) {}
  }

  async function toggleImageTextMode(action) {
    if (!liveEditor || !action || action.disabled) return;
    const base = typeof state.imageText.toggleIntent === 'boolean'
      ? state.imageText.toggleIntent : !!(state.imageText.active || state.imageTextCleanupPath);
    const requested = !base;
    const seq = ++state.imageText.toggleSeq;
    state.imageText.toggleIntent = requested;
    if (editorInputPending()) await whenEditorInputSettled();
    if (seq !== state.imageText.toggleSeq) return;
    state.imageText.toggleIntent = null;
    if (!liveEditor || action.disabled) return;
    if (!state.imageText.available) {
      // This check runs only on an explicit toolbar click, never on input,
      // selection updates, timers or background sync.
      state.imageTextCleanupPath = requested && liveEditor.snapshot().value.includes('<!--relatum:image-text:')
        ? state.current.path : '';
      updateImageTextTools();
      if (requested && !state.imageTextCleanupPath) showToast(language() === 'en' ? 'No text box data in this note' : '本篇没有文本框数据');
      return;
    }
    state.imageTextCleanupPath = '';
    liveEditor.setImageTextMode(requested);
  }

  function readingPayload(documentState) {
    const target = documentState || state.current;
    return {
      value: target && target.content || '',
      notePath: target && target.path || '',
      anchor: target && target.selectionStart || 0,
      head: target ? (target.selectionEnd ?? target.selectionStart ?? 0) : 0,
      scrollTop: target && target.scrollTop || 0,
      viewport: target?.viewport,
      headingFolds: target?.headingFolds,
    };
  }

  function renderReadingDocument(payload) {
    if (!readingHost) return;
    const release = window.RelatumBackgroundPreparation?.beginBusy();
    try { renderReadingDocumentNow(payload); } finally { release?.(); }
  }
  function readingFoldSession(surface, note) {
    const existing = surface.readingSession;
    if (existing?.document === note && existing.path === note.path && existing.generation === note.editGeneration) return existing;
    const { editor } = surface;
    const headings = new Set(editor?.headingSession.positions() || note.headingFolds || []), callouts = new Map();
    let sections = [];
    function changed() {
      note.headingFolds = [...headings];
      if (surface === documentSurface && state.current === note) rememberHeadingFolds(note);
    }
    return surface.readingSession = {
      document: note, path: note.path, generation: note.editGeneration, callouts,
      headingSession: {
        index(value) {
          sections = value;
          const known = new Set(sections.map(section => section.from));
          for (const position of headings) if (!known.has(position)) headings.delete(position);
        },
        positions: () => [...headings],
        toggle(position) {
          if (!headings.delete(position)) headings.add(position);
          changed();
        },
        reveal(position) {
          if (!headings.size) return false;
          const count = headings.size;
          for (const heading of sections) if (heading.to < position && position < heading.end) headings.delete(heading.from);
          if (headings.size === count) return false;
          changed();
          return true;
        },
      },
      calloutSession: {
        get(position, fallback) { return callouts.get(position) ?? editor?.calloutSession.get(position, fallback) ?? fallback; },
        set(position, folded) { callouts.set(position, folded); },
      },
    };
  }

  function currentReadingSession(note) {
    const session = documentSurface.readingSession;
    return session?.document === note && session.generation === note.editGeneration ? session : null;
  }

  function applyReadingFolds(editor, session) {
    if (!editor || !session) return;
    editor.headingSession.restore(session.headingSession.positions());
    for (const [position, folded] of session.callouts) editor.calloutSession.set(position, folded);
  }

  function prepareEditorForReadingEdit(note) {
    if (state.viewMode !== 'reading') return;
    const session = currentReadingSession(note);
    if (!liveEditor) {
      liveEditor = ensureSurfaceEditor(documentSurface);
      liveEditor?.setDocument({ ...readingPayload(note), viewport: null, scrollTop: 0,
        headingFolds: session?.headingSession.positions() || note.headingFolds });
    }
    applyReadingFolds(liveEditor, session);
  }

  function dropReadingProjection(path) {
    if (!path || readingProjectionCache?.path === path || readingProjectionCache?.path.startsWith(path + '/')) readingProjectionCache = null;
  }

  function readingProjectionSize(model) {
    const pending = [model];
    let bytes = 0;
    while (pending.length && bytes <= READING_PROJECTION_BYTES) {
      const value = pending.pop();
      if (typeof value === 'string') bytes += 16 + value.length * 2;
      else if (value instanceof Map) {
        bytes += 64 + value.size * 32;
        for (const [key, entry] of value) pending.push(key, entry);
      } else if (value && typeof value === 'object') {
        bytes += 32;
        if (Array.isArray(value)) for (const entry of value) pending.push(entry);
        else for (const [key, entry] of Object.entries(value)) pending.push(key, entry);
      } else bytes += 8;
    }
    return bytes;
  }

  function getReadingProjection(renderer, note, source, options) {
    const eligible = note && source.length >= READING_PROJECTION_MIN_CHARS && noteWorkspaceVisible()
      && !['tiny', 'small'].includes(noteSystem?.read().cache);
    if (!eligible) return renderer.prepareReadingMarkdown(source, options);
    const key = renderer.readingMarkdownKey(options), cached = readingProjectionCache;
    if (cached?.document === note && cached.path === note.path && cached.revision === note.revision
        && cached.generation === note.editGeneration && cached.key === key) return cached.model;
    const model = renderer.prepareReadingMarkdown(source, options);
    if (readingProjectionSize(model) <= READING_PROJECTION_BYTES) {
      readingProjectionCache = { document: note, path: note.path, revision: note.revision, generation: note.editGeneration, key, model };
    }
    return model;
  }

  function readingTopCanCommit(surface, source, features, family) {
    if (!features || features.math || features.mermaid || surface.mounts.size || document.fonts?.status === 'loading') return false;
    const article = surface.readingHost.querySelector(':scope > .note-reading-content');
    if (!article || article.querySelector(':scope > :not(h1, h2, h3, h4, h5, h6, p), :scope > p :not(strong, em, s, del, br)')) return false;
    if (!document.fonts) return true;
    const sample = source.slice(0, 8192);
    return family && document.fonts.check('16px ' + family, sample) && document.fonts.check('700 16px ' + family, sample)
      && (!article.querySelector('em') || document.fonts.check('italic 16px ' + family, sample));
  }

  function renderReadingDocumentNow(payload, surface = documentSurface, preparation, note = state.current) {
    const { readingHost } = surface, renderer = window.RelatumNoteLiveEditor;
    renderer?.cancelViewportRestore(readingHost);
    const documentState = payload || readingPayload();
    if (!preparation && state.current && normalizeViewport(documentState.viewport) && !noteWorkspaceVisible()) deferredViewportDocument = state.current;
    if (renderer?.mountReadingMarkdown) {
      const atTop = preparation && documentState.viewport?.edge === 'start';
      const family = atTop ? getComputedStyle(readingHost).getPropertyValue('--note-font-text').trim() : '';
      const folds = note ? readingFoldSession(surface, note) : null;
      const options = {
        calloutSession: folds?.calloutSession, headingFolding: headingFoldArrows !== 'never', headingSession: folds?.headingSession,
        onOpenExternal: openMarkdownTarget, ...surface.embeds, preserveElement: surface.titleShell,
      };
      const model = getReadingProjection(renderer, note, documentState.value || '', options);
      renderer.mountReadingMarkdown(readingHost, model, documentState.notePath || '', options);
      // A fresh reading scroller is already at zero. Static prose can take its
      // first layout in the same frame as the tab, with no intermediate readback.
      if (atTop && readingTopCanCommit(surface, documentState.value, model.result.features, family)) return true;
    } else {
      const result = window.MarkdownMini && window.MarkdownMini.renderResult
        ? window.MarkdownMini.renderResult(documentState.value || '', { localImages: true, noteBlocks: true, noteSyntax: true, mermaid: !window.RelatumFeatureRuntime || window.RelatumFeatureRuntime.enabled('notes.mermaid') })
        : { html: '' };
      readingHost.querySelector(':scope > .note-reading-content')?.remove();
      readingHost.insertAdjacentHTML('beforeend', '<article class="note-reading-content node-text">' + (result.html || '') + '</article>');
    }
    const current = preparation || viewportRestoreCurrent(), epoch = readingHost.dataset.noteReadingEpoch;
    const valid = () => current() && epoch === readingHost.dataset.noteReadingEpoch;
    const restoring = normalizeViewport(documentState.viewport)
      && window.RelatumNoteLiveEditor.restoreReadingViewport(readingHost, documentState.viewport, { isCurrent: valid, immediate: !!preparation });
    if (!restoring) {
      const restorePixels = () => {
        if (valid()) readingHost.scrollTop = Math.max(0, Number(documentState.scrollTop) || 0);
      };
      if (preparation) restorePixels(); else requestAnimationFrame(restorePixels);
    }
    return false;
  }

  async function setViewMode(mode) {
    if (noteMovePromise) await waitForNoteMove();
    const next = normalizeViewMode(mode);
    if (next === state.viewMode) return;
    if (!(await finishInlineTitle()) || !(await flushCanvases())) return false;
    if (editorInputPending()) await whenEditorInputSettled();
    if (next === state.viewMode) return;
    cancelNoteOpen();
    dropParkedSurfaces();
    // Read the current viewport before closing tools invalidates page layout.
    if (state.current) rememberEditorState(state.current);
    closeNoteModal();
    closeContextMenu();
    if (liveEditor) liveEditor.setImageTextMode(false);
    cancelDocumentViewportRestore();
    if (next === 'reading' && state.current) flushSave(state.current);
    state.viewMode = next;
    const existingEditor = liveEditor;
    if (next !== 'reading') liveEditor = ensureSurfaceEditor(documentSurface);
    mountInlineTitle();
    if (next !== 'reading' && window.RelatumNoteLiveEditor) window.RelatumNoteLiveEditor.releaseReadingDocument(readingHost);
    try { localStorage.setItem(NOTE_VIEW_KEY, next); } catch (error) {}
    liveEditor?.setSourceMode(next === 'source');
    if (state.current) {
      const payload = readingPayload(state.current);
      if (next !== 'reading' && !liveEditor) {
        fallbackEditor.value = payload.value;
        fallbackEditor.scrollTop = payload.scrollTop;
        requestAnimationFrame(() => fallbackEditor.setSelectionRange(payload.anchor, payload.head));
      } else if (next === 'reading') {
        renderReadingDocument(payload);
      } else if (liveEditor) {
        const session = currentReadingSession(state.current);
        if (session) payload.headingFolds = session.headingSession.positions();
        if (!existingEditor) liveEditor.setDocument({ ...payload, viewportCurrent: viewportRestoreCurrent() });
        applyReadingFolds(liveEditor, session);
        if (existingEditor && normalizeViewport(payload.viewport)) liveEditor.restoreViewport(payload.viewport, { isCurrent: viewportRestoreCurrent() });
        else if (existingEditor) {
          const valid = viewportRestoreCurrent();
          requestAnimationFrame(() => {
            if (!valid()) return;
            liveEditor.view.scrollDOM.scrollTop = payload.scrollTop;
            liveEditor.view.requestMeasure();
          });
        }
      }
    }
    if (next !== 'reading') documentSurface.readingSession = null;
    updateEditorVisibility();
    updateViewToggle();
  }

  function initializeEditor() {
    for (const name of ['wheel', 'pointerdown', 'touchstart', 'keydown']) documentBody?.addEventListener(name, cancelDocumentViewportRestore, { capture: true, passive: true });
    for (const name of ['beforeinput', 'compositionstart']) documentBody.addEventListener(name, () => {
      if (noteOpenAttempt?.preparing) cancelNoteOpen();
    }, true);
    documentSurface = createDocumentSurface(editorHost.parentElement, [editorHost, fallbackEditor, readingHost]);
    liveEditor = documentSurface.editor;
  }

  function bindInlineTitle(surface) {
    const { title } = surface;
    // Chromium's single-line text input does not chain vertical wheel scrolling.
    title.addEventListener('wheel', (event) => {
      if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const mode = event.deltaMode, delta = event.deltaY;
      if (!delta || Math.abs(event.deltaX) > Math.abs(delta)) return;
      const scroller = surfaceScroller(surface, state.viewMode);
      const unit = mode === 2 ? scroller.clientHeight : mode === 1 ? parseFloat(getComputedStyle(scroller).lineHeight) || 24 : 1;
      event.preventDefault();
      scroller.scrollBy(0, delta * unit);
    }, { passive: false });
    title.addEventListener('input', () => title.classList.remove('is-invalid'));
    title.addEventListener('blur', () => { if (surface === documentSurface) commitInlineTitle(surface); });
    title.addEventListener('keydown', (event) => {
      if (surface !== documentSurface || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        commitInlineTitle(surface).then(ok => { if (ok && surface === documentSurface) focusEditor(); });
      } else if (event.key === 'Escape') {
        event.preventDefault();
        renderInlineTitle(state.current?.path, true, surface);
        focusEditor();
      }
    });
  }

  function ensureSurfaceEditor(surface) {
    if (surface.editorAttempted) return surface.editor;
    surface.editorAttempted = true;
    const { container, editorHost } = surface;
    const active = () => surface === documentSurface;
    if (window.RelatumNoteLiveEditor && typeof window.RelatumNoteLiveEditor.create === 'function') {
      try {
        surface.editor = window.RelatumNoteLiveEditor.create(editorHost, {
          value: '', notePath: '', sourceMode: state.viewMode === 'source', shortcutBindings: state.shortcutBindings,
          selectionMatchHighlight: state.selectionMatchHighlight, headingFolding: headingFoldArrows !== 'never', ...surface.embeds,
          onHeadingFoldsChanged: () => { if (active()) rememberHeadingFolds(state.current); },
          linkCompletion: { query: (body, options) => post('/api/note-query', body, options), recent: () => Object.fromEntries(recentFiles),
            active: () => active() && noteWorkspaceVisible() && !state.settingsOpen && state.viewMode !== 'reading' && !browserResultsActive() && !!state.current },
          extensionsActive: false,
          onDocChanged: (meta) => { if (active()) markChanged(meta); },
          onSaveRequest: () => active() && flushSave(),
          onOpenWiki: (target, options) => openWikiFromEditor(target, options),
          onOpenTag: (tag) => setBrowserMode(true, tag),
          onOpenExternal: (target) => openMarkdownTarget(target),
          onOpenLocalFile: (target, syntax) => openLocalNoteFile(target, syntax),
          onImageFiles: (files) => uploadImages(files),
          pasteClipboardImage: pasteClipboardSvg,
          onDatabaseFiles: importNoteDatabaseFiles,
          clipboardText: clipboardLinkMarkdown,
          onImageSelectionChange: (selection) => { if (active()) updateImageTextTools(selection); },
          onImagePreview: (image) => openImagePreview(image),
          imageTextDefaults: { size: state.imageText.size, color: state.imageText.color },
          onImageTextDefaultsChange: (defaults) => persistImageTextDefaults(defaults),
          onContextMenu: (payload) => openBodyContextMenu(payload),
          onCanvasContextMenu: (payload) => openCanvasContextMenu(payload),
          onCommandContextChanged: () => { if (active() && bodyMenuContext) closeContextMenu(); },
        });
      } catch (error) {
        if (container.dataset.noteSurface === 'active') showSaveError(language() === 'en' ? 'Live Preview failed to start; source editor is active.' : '实时预览启动失败，已启用源码编辑器。');
      }
    }
    return surface.editor;
  }

  function createDocumentSurface(container, hosts) {
    const [editorHost, fallbackEditor, readingHost] = hosts;
    const titleShell = inlineTitleTemplate.content.firstElementChild.cloneNode(true), title = titleShell.firstElementChild;
    const surface = { container, hosts, editorHost, fallbackEditor, readingHost, titleShell, title, mounts: new Set(), editor: null };
    setSurfaceRoles(surface, container.dataset.noteSurface === 'active');
    bindInlineTitle(surface);
    surface.mount = (element, start, kind) => {
      const mount = () => {
        delete element.dataset.noteDeferred;
        return start();
      };
      const entry = { element, mount, dispose: null };
      surface.mounts.add(entry);
      if (container.dataset.noteSurface === 'active') entry.dispose = mount();
      else if (kind) element.dataset.noteDeferred = kind;
      return () => { surface.mounts.delete(entry); entry.dispose?.(); };
    };
    const bind = (host, kind) => ({ ...host, mount: (element, options) => surface.mount(element, () => host.mount(element, options), kind) });
    surface.embeds = { database: bind(noteDatabaseHost, 'database'), htmlEmbed: bind(noteHtmlHost, 'attachment'),
      pdfEmbed: bind(notePdfHost, 'attachment'), sectionEmbed: bind(sectionEmbedHost, 'section'), mountWhenPresented: surface.mount };
    if (state.viewMode !== 'reading') ensureSurfaceEditor(surface);
    mountInlineTitle(surface);
    if (!surface.editor) fallbackEditor.addEventListener('scroll', () => syncFallbackTitleScroll(surface), { passive: true });
    if (readingHost) {
      readingHost.addEventListener('contextmenu', (event) => {
        if (event.target.closest('.note-section-reference')) return;
        const localLink = event.target.closest('a[data-href]')?.dataset.href;
        if (window.MarkdownMini.isLocalFileUrl(localLink) && state.active && state.current && state.viewMode === 'reading') {
          event.preventDefault(); event.stopPropagation();
          if (contextOpen) { closeContextMenu(); return; }
          const keyboard = event.clientX === 0 && event.clientY === 0;
          const rect = keyboard && event.target.getBoundingClientRect();
          showContext([localLinkRevealButton(localLink)], keyboard ? rect.left : event.clientX, keyboard ? rect.bottom : event.clientY, 'local-link');
          if (keyboard) menuButtons(contextMenu)[0]?.focus({ preventScroll: true });
          return;
        }
        const heading = event.target.closest('[data-note-heading-from]');
        if (heading) { showHeadingMenu(event, Number(heading.dataset.noteHeadingFrom)); return; }
        const image = event.target.closest('.md-local-image')?.querySelector('[data-note-image]');
        if (!image || !state.active || !state.current || state.viewMode !== 'reading') return;
        event.preventDefault(); event.stopPropagation();
        if (contextOpen) { closeContextMenu(); return; }
        closeContextMenu({ instant: true });
        const target = { target: image.dataset.noteImage, syntax: image.dataset.noteImageSyntax };
        showContext([imageRevealButton(target), separator(), mediaRecycleButton(target)],
          event.clientX, event.clientY, 'image');
      });
      readingHost.addEventListener('click', (event) => {
        if (event.target.closest('.note-section-reference')) return;
        const tag = event.target.closest('[data-note-tag]');
        if (tag) { event.preventDefault(); setBrowserMode(true, tag.dataset.noteTag); return; }
        const wiki = event.target.closest('[data-wikilink]');
        if (wiki) { event.preventDefault(); openWikiFromEditor(wiki.dataset.wikilink || '', { reuseActiveTab: !(event.button === 0 && (event.ctrlKey || event.metaKey)) }); return; }
        const imageFrame = event.target.closest('.md-local-image');
        const image = imageFrame && imageFrame.querySelector('[data-note-image]');
        if (image) { event.preventDefault(); openLocalNoteFile(image.dataset.noteImage || '', image.dataset.noteImageSyntax); return; }
        const link = event.target.closest('[data-href]');
        if (link) {
          event.preventDefault();
          openMarkdownTarget(link.dataset.href || '');
        }
      });
    }
    fallbackEditor.addEventListener('input', () => markChanged(editorSnapshot()));
    let fallbackPastePlain = false;
    fallbackEditor.addEventListener('keydown', (event) => {
      fallbackPastePlain = (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'v';
      if (runFallbackShortcut(event)) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); flushSave(); }
    });
    fallbackEditor.addEventListener('keyup', () => { fallbackPastePlain = false; });
    fallbackEditor.addEventListener('blur', () => { fallbackPastePlain = false; });
    fallbackEditor.addEventListener('paste', (event) => {
      const plain = fallbackPastePlain;
      fallbackPastePlain = false;
      const files = Array.from(event.clipboardData && event.clipboardData.items || []).filter((item) => item.kind === 'file' && /^image\//i.test(item.type || '')).map((item) => item.getAsFile()).filter(Boolean);
      if (files.length) { event.preventDefault(); uploadImages(files); return; }
      if (plain || !event.clipboardData) return;
      const text = event.clipboardData.getData('text/plain');
      const html = event.clipboardData.getData('text/html');
      if (pasteClipboardSvg(text, html)) { event.preventDefault(); return; }
      const markdown = clipboardLinkMarkdown(text, html, () => ({
        before: fallbackEditor.value.slice(0, fallbackEditor.selectionStart), after: fallbackEditor.value.slice(fallbackEditor.selectionEnd),
      }));
      if (markdown !== text) {
        event.preventDefault();
        insertFallbackPaste(markdown);
      }
    });
    fallbackEditor.addEventListener('dragover', (event) => { if (Array.from(event.dataTransfer && event.dataTransfer.files || []).some((file) => /^image\//i.test(file.type || '') || IMAGE_RE.test(file.name || ''))) event.preventDefault(); });
    fallbackEditor.addEventListener('drop', (event) => {
      const files = Array.from(event.dataTransfer && event.dataTransfer.files || []).filter((file) => /^image\//i.test(file.type || '') || IMAGE_RE.test(file.name || ''));
      if (files.length) { event.preventDefault(); uploadImages(files); }
    });
    return surface;
  }

  function language() { return window.RelatumI18n && window.RelatumI18n.language === 'en' ? 'en' : 'zh-CN'; }
  function tr(key, values) { let text = COPY[language()][key] || COPY['zh-CN'][key] || key; Object.keys(values || {}).forEach((name) => { text = text.replaceAll('{' + name + '}', String(values[name])); }); return text; }
  const SORT_LABELS = {
    'name-asc': 'sortNameAsc', 'name-desc': 'sortNameDesc',
    'modified-desc': 'sortModifiedDesc', 'modified-asc': 'sortModifiedAsc',
    'created-desc': 'sortCreatedDesc', 'created-asc': 'sortCreatedAsc',
  };
  function compareTreeNames(left, right) {
    const locale = language();
    if (treeNameLocale !== locale) {
      treeNameLocale = locale;
      treeNameComparator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' }).compare;
    }
    return treeNameComparator(left, right);
  }
  function nameCompare(left, right) {
    return compareTreeNames(left.name, right.name) || left.path.localeCompare(right.path);
  }
  function treeNameSegments(name) {
    // Match the segment identities used by name_segments in notes_index.py.
    return (name.match(/[0-9０-９]+|./gsu) || []).map(value => {
      if (NAME_PRIORITY_MATCHERS.digit.test(value)) {
        const digits = value.replace(/[０-９]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xfee0));
        return { value: digits.replace(/^0+(?=[0-9])/, ''), group: 'digit' };
      }
      if (NAME_PRIORITY_MATCHERS.latin.test(value)) {
        const letter = value.replace(/[Ａ-Ｚａ-ｚ]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xfee0));
        return { value: letter.toLowerCase(), group: 'latin' };
      }
      return { value, group: NAME_PRIORITY_MATCHERS.han.test(value) ? 'han' : '' };
    });
  }
  function compareSharedTreePrefix(left, right, priority, direction) {
    const count = Math.min(left.length, right.length);
    for (let index = 0; index < count; index++) {
      const a = left[index], b = right[index];
      if (a.value === b.value) continue;
      if (index) {
        const preferred = Number(b.group === priority) - Number(a.group === priority);
        if (preferred) return preferred;
      }
      if (a.group === 'digit' && b.group === 'digit') {
        return direction * (a.value.length - b.value.length || (a.value < b.value ? -1 : 1));
      }
      // Resolve collator ties at this segment so exact prefix branches stay contiguous.
      return direction * (compareTreeNames(a.value, b.value) || a.value.codePointAt(0) - b.value.codePointAt(0));
    }
    return direction * (left.length - right.length);
  }
  function treeNameSortOptions() {
    if (!state.treeSort.startsWith('name-')) return {};
    const options = {};
    if (state.treeNamePriority !== 'auto') options.namePriority = state.treeNamePriority;
    if (state.treeSharedPrefixPriority !== 'auto') options.sharedPrefixPriority = state.treeSharedPrefixPriority;
    return options;
  }
  function sortedTreeEntries(entries) {
    const mode = state.treeSort;
    const nameSort = mode.startsWith('name-');
    const direction = mode.endsWith('-desc') ? -1 : 1;
    const sharedPriority = state.treeSharedPrefixPriority;
    const segments = nameSort && sharedPriority !== 'auto' ? new Map() : null;
    const segmentsOf = name => {
      if (!segments.has(name)) segments.set(name, treeNameSegments(name));
      return segments.get(name);
    };
    const sorted = (entries || []).slice().sort((left, right) => {
      if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1;
      if (left.kind === 'folder') return nameCompare(left, right);
      if (segments) return compareSharedTreePrefix(segmentsOf(left.name), segmentsOf(right.name), sharedPriority, direction)
        || direction * left.path.localeCompare(right.path);
      if (nameSort) return direction * nameCompare(left, right);
      const key = mode.startsWith('created-') ? 'createdNs' : 'modifiedNs';
      const delta = (Number(left[key]) || 0) - (Number(right[key]) || 0);
      return direction * delta || nameCompare(left, right);
    });
    const matcher = nameSort && NAME_PRIORITY_MATCHERS[state.treeNamePriority];
    if (!matcher) return sorted;
    // Keep the natural order within each group, testing the prefix once per note.
    const preferred = [], others = [];
    for (const entry of sorted) {
      (entry.kind === 'folder' || matcher.test(entry.name) ? preferred : others).push(entry);
    }
    return preferred.concat(others);
  }
  function treeOrderSignature(entries) {
    const paths = [];
    const visit = (items) => sortedTreeEntries(items).forEach((entry) => {
      paths.push(entry.path);
      if (entry.kind === 'folder') visit(entry.children);
    });
    visit(entries);
    return JSON.stringify(paths);
  }
  function normalizeCustomBase(raw) {
    if (typeof raw !== 'string') return '';
    let base = raw.trim().normalize('NFC');
    if (/\.md$/i.test(base)) base = base.slice(0, -3);
    if (!base || /[<>:"/\\|?*\x00-\x1f]/.test(base) || /[. ]$/.test(base)) return '';
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base) || /^\.relatum-/i.test(base)) return '';
    return base;
  }
  function persistNewName() { try { localStorage.setItem(NEW_NAME_KEY, JSON.stringify(state.newName)); } catch (error) {} }
  function timestampNamePreview() {
    const now = new Date();
    const part = (value) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${part(now.getMonth() + 1)}-${part(now.getDate())}-${part(now.getHours())}${part(now.getMinutes())}${part(now.getSeconds())}.md`;
  }
  function updateNamePreview() {
    if (!libraryNameInput || !libraryNamePreview) return;
    const custom = state.newName.mode === 'custom';
    libraryNameInput.disabled = !custom;
    libraryNameField.classList.toggle('is-disabled', !custom);
    const base = custom ? normalizeCustomBase(libraryNameInput.value) : '';
    libraryNamePreview.textContent = tr('namePreview', { name: custom && base ? base + '.md' : timestampNamePreview() });
    libraryNameError.textContent = custom && !base ? tr('invalidNewName') : '';
  }
  function setLibrarySortDisclosure(disclosure, open, animate) {
    if (disclosure.inert === !open) return;
    disclosure.classList.toggle('is-animated', animate && !tabMotionPreference.matches);
    disclosure.classList.toggle('is-open', open);
    disclosure.inert = !open;
  }
  function finishLibrarySortMotion() {
    libraryNameSortOptions.classList.remove('is-animated');
    libraryAdvancedSort.classList.remove('is-animated');
  }
  function setLibraryAdvancedSort(open, animate = false) {
    if (!open && !libraryAdvancedSort.inert) settingsChoices?.close();
    setLibrarySortDisclosure(libraryAdvancedSort, open, animate);
    libraryAdvancedSortButton.setAttribute('aria-expanded', String(open));
    librarySharedPrefixPriority.disabled = !open || libraryNameSortOptions.inert;
    settingsChoices?.sync(librarySharedPrefixPriority);
  }
  function syncTreePriorityChoice(select, setting, label, priority, disabled) {
    const locale = language();
    const translate = select.dataset.choiceLanguage !== locale;
    select.disabled = disabled;
    if (translate) {
      select.dataset.choiceLanguage = locale;
      setting.querySelector('strong').textContent = tr(label);
      setting.querySelector('small').textContent = tr(label + 'Hint');
      select.setAttribute('aria-label', tr(label));
      select.replaceChildren(...NAME_PRIORITIES.map(value => new Option(tr(value === 'auto' ? 'namePriority_auto' : label + '_' + value), value)));
    }
    select.value = priority;
    if (translate) settingsChoices?.refresh(select);
    else settingsChoices?.sync(select);
  }
  function syncTreeNamePriority(animate = false) {
    const nameSort = state.treeSort.startsWith('name-');
    if (!nameSort && !libraryNameSortOptions.inert) settingsChoices?.close();
    setLibrarySortDisclosure(libraryNameSortOptions, nameSort, animate);
    libraryAdvancedSortButton.querySelector('span').textContent = tr('advancedSort');
    syncTreePriorityChoice(libraryNamePriority, libraryNamePrioritySetting, 'namePriority', state.treeNamePriority, !nameSort);
    syncTreePriorityChoice(librarySharedPrefixPriority, librarySharedPrefixSetting, 'sharedPrefixPriority',
      state.treeSharedPrefixPriority, !nameSort || libraryAdvancedSort.inert);
  }
  function renderLibraryPreferences(animateNameOptions = false) {
    if (!sortMenu || !librarySettings) return;
    const focusedChoice = document.activeElement && (document.activeElement.dataset.noteSortMode || document.activeElement.dataset.noteNameMode);
    const focusedHost = focusedChoice && (sortMenu.contains(document.activeElement) ? sortMenu : librarySettings.contains(document.activeElement) ? librarySettings : null);
    sortTrigger.title = tr('sort'); sortTrigger.setAttribute('aria-label', tr('sort'));
    libraryTrigger.title = tr('librarySettings'); libraryTrigger.setAttribute('aria-label', tr('librarySettings'));
    sortMenu.setAttribute('aria-label', tr('librarySort'));
    librarySettings.setAttribute('aria-label', tr('librarySettings'));
    $('[data-role="note-library-sort-title"]').textContent = tr('librarySort');
    $('[data-role="note-library-name-title"]').textContent = tr('newNameSetting');
    $('[data-role="note-library-name-label"]').textContent = tr('customNameLabel');
    const makeSortButton = (mode, inMenu) => {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.noteSortMode = mode;
      button.textContent = tr(SORT_LABELS[mode]);
      button.className = 'note-sort-option' + (mode === state.treeSort ? ' is-selected' : '');
      if (inMenu) { button.setAttribute('role', 'menuitemradio'); button.setAttribute('aria-checked', String(mode === state.treeSort)); }
      else button.setAttribute('aria-pressed', String(mode === state.treeSort));
      return button;
    };
    sortMenu.replaceChildren(...SORT_MODES.map((mode) => makeSortButton(mode, true)));
    librarySortOptions.replaceChildren(...SORT_MODES.map((mode) => makeSortButton(mode, false)));
    syncTreeNamePriority(animateNameOptions);
    libraryNameOptions.replaceChildren(...['timestamp', 'custom'].map((mode) => {
      const button = document.createElement('button'); button.type = 'button'; button.dataset.noteNameMode = mode;
      button.className = 'note-name-option' + (state.newName.mode === mode ? ' is-selected' : '');
      button.setAttribute('aria-pressed', String(state.newName.mode === mode));
      button.textContent = tr(mode === 'custom' ? 'customName' : 'timestampName');
      return button;
    }));
    libraryNameInput.value = state.newName.baseName || '';
    updateNamePreview();
    if (focusedHost) {
      const replacement = Array.from(focusedHost.querySelectorAll('[data-note-sort-mode], [data-note-name-mode]'))
        .find((button) => button.dataset.noteSortMode === focusedChoice || button.dataset.noteNameMode === focusedChoice);
      if (replacement) replacement.focus({ preventScroll: true });
    }
  }
  function setTreeNamePriority(event) {
    const select = event.currentTarget;
    const shared = select === librarySharedPrefixPriority;
    const field = shared ? 'treeSharedPrefixPriority' : 'treeNamePriority';
    const priority = select.value;
    if (select.disabled || !NAME_PRIORITIES.includes(priority) || priority === state[field]) {
      syncTreeNamePriority();
      return;
    }
    try { localStorage.setItem(shared ? TREE_SHARED_PREFIX_PRIORITY_KEY : TREE_NAME_PRIORITY_KEY, priority); }
    catch (error) {
      syncTreeNamePriority();
      settingsDialog?.setStatus(tr(shared ? 'sharedPrefixPrioritySaveFailed' : 'namePrioritySaveFailed'));
      return;
    }
    state[field] = priority;
    settingsDialog?.setStatus('');
    updateTreeOrder();
  }
  function setTreeSort(mode, animateNameOptions) {
    if (!SORT_MODES.includes(mode)) return;
    if (state.treeSort !== mode) {
      state.treeSort = mode;
      try { localStorage.setItem(TREE_SORT_KEY, mode); } catch (error) {}
      updateTreeOrder();
    }
    renderLibraryPreferences(animateNameOptions);
  }
  function resetLibraryPreferences() {
    const orderChanged = state.treeSort !== 'modified-desc';
    localStorage.removeItem(TREE_NAME_PRIORITY_KEY);
    localStorage.removeItem(TREE_SHARED_PREFIX_PRIORITY_KEY);
    [TREE_SORT_KEY, NEW_NAME_KEY].forEach((key) => {
      try { localStorage.removeItem(key); } catch (error) {}
    });
    state.treeSort = 'modified-desc';
    state.treeNamePriority = 'auto';
    state.treeSharedPrefixPriority = 'auto';
    state.newName = { mode: 'timestamp', baseName: '' };
    if (orderChanged) updateTreeOrder();
    renderLibraryPreferences();
  }
  function setLibraryPanel(kind, options) {
    if (kind) prepareWorkspacePopover('library');
    const sequence = ++libraryMotionSequence;
    const panels = { sort: [sortMenu, sortTrigger] };
    const restoreFocus = !options || options.restoreFocus !== false;
    Object.entries(panels).forEach(([name, [panel, trigger]]) => {
      if (!panel || !trigger) return;
      clearTimeout(state.libraryPanelTimers[name]); state.libraryPanelTimers[name] = 0;
      const open = name === kind;
      trigger.setAttribute('aria-expanded', String(open));
      if (open) {
        panel.hidden = false; panel.inert = false; panel.classList.remove('is-closing');
      } else if (!panel.hidden) {
        panel.inert = true;
        if (options?.instant || !noteWorkspaceVisible() || tabMotionPreference.matches) { panel.hidden = true; panel.classList.remove('is-closing'); }
        else {
          panel.classList.add('is-closing');
          state.libraryPanelTimers[name] = window.setTimeout(() => {
            if (sequence === libraryMotionSequence && state.libraryPanel !== name) { panel.hidden = true; panel.classList.remove('is-closing'); state.libraryPanelTimers[name] = 0; }
          }, 170);
        }
        if (restoreFocus && !kind && state.libraryPanel === name) trigger.focus();
      }
    });
    state.libraryPanel = kind;
    if (kind) renderLibraryPreferences();
  }
  function parentPath(path) { const parts = String(path || '').split('/'); parts.pop(); return parts.join('/'); }
  function baseName(path) { return String(path || '').split('/').pop() || ''; }
  function noteTitle(path) { return baseName(path).replace(/\.md$/i, ''); }
  function joinPath(parent, name) { return parent ? parent.replace(/\/$/, '') + '/' + name : name; }
  function mapPath(path, source, destination) {
    if (path === source) return destination;
    return String(path || '').startsWith(source + '/') ? destination + String(path).slice(source.length) : path;
  }
  function isCjkCodePoint(codePoint) {
    return (codePoint >= 0x3400 && codePoint <= 0x4dbf)
      || (codePoint >= 0x4e00 && codePoint <= 0x9fff)
      || (codePoint >= 0xf900 && codePoint <= 0xfaff)
      || (codePoint >= 0x20000 && codePoint <= 0x2fa1f)
      || (codePoint >= 0x3040 && codePoint <= 0x30ff)
      || (codePoint >= 0x31f0 && codePoint <= 0x31ff)
      || (codePoint >= 0xff66 && codePoint <= 0xff9d)
      || (codePoint >= 0x1100 && codePoint <= 0x11ff)
      || (codePoint >= 0x3130 && codePoint <= 0x318f)
      || (codePoint >= 0xa960 && codePoint <= 0xa97f)
      || (codePoint >= 0xac00 && codePoint <= 0xd7ff);
  }
  function wordCount(value) {
    const text = String(value || '');
    const unicodeWord = /[\p{L}\p{N}]/u;
    let count = 0;
    let inWord = false;
    let pendingJoiner = false;
    for (let index = 0; index < text.length;) {
      const codePoint = text.codePointAt(index);
      const size = codePoint > 0xffff ? 2 : 1;
      if (isCjkCodePoint(codePoint)) {
        if (inWord) count += 1;
        count += 1;
        inWord = false;
        pendingJoiner = false;
      } else {
        const asciiWord = (codePoint >= 48 && codePoint <= 57)
          || (codePoint >= 65 && codePoint <= 90)
          || (codePoint >= 97 && codePoint <= 122);
        const isWord = asciiWord || (codePoint > 127 && unicodeWord.test(String.fromCodePoint(codePoint)));
        const isJoiner = codePoint === 39 || codePoint === 0x2019 || codePoint === 45 || codePoint === 95;
        if (isWord) {
          inWord = true;
          pendingJoiner = false;
        } else if (isJoiner && inWord && !pendingJoiner) {
          pendingJoiner = true;
        } else {
          if (inWord) count += 1;
          inWord = false;
          pendingJoiner = false;
        }
      }
      index += size;
    }
    return count + (inWord ? 1 : 0);
  }
  function visibleNoteSource(value) {
    const source = String(value || '');
    return window.MarkdownMini && typeof window.MarkdownMini.imageTextVisibleSource === 'function'
      ? window.MarkdownMini.imageTextVisibleSource(source) : source;
  }
  function noteStatistics(value) {
    const visible = visibleNoteSource(value);
    return { words: wordCount(visible), characters: visible.length };
  }
  function cancelStatistics() {
    clearTimeout(statisticsTimer); statisticsTimer = 0;
    if (statisticsFrame) cancelAnimationFrame(statisticsFrame);
    statisticsFrame = 0; statisticsJob = null;
  }
  function scheduleStatistics(target, delay) {
    if (!target || target.countedGeneration === target.editGeneration || !noteWorkspaceVisible()) return;
    if (statisticsJob && statisticsJob.target === target && statisticsJob.generation === target.editGeneration) return;
    cancelStatistics();
    const job = statisticsJob = { target, generation: target.editGeneration, index: 0, count: 0, characters: 0,
      inWord: false, joiner: false, line: '', lineIndex: 0, unicodeWord: /[\p{L}\p{N}]/u };
    statisticsTimer = setTimeout(() => {
      statisticsTimer = 0;
      if (statisticsJob !== job || target !== state.current || !noteWorkspaceVisible() || editorInputPending()) { cancelStatistics(); return; }
      job.source = editorSnapshot().value;
      const step = () => {
        statisticsFrame = 0;
        if (statisticsJob !== job || target !== state.current || target.editGeneration !== job.generation || !noteWorkspaceVisible()) return;
        const deadline = performance.now() + 4;
        let processed = 0;
        while (job.lineIndex < job.line.length || job.index < job.source.length) {
          if (job.lineIndex >= job.line.length) {
            const end = job.source.indexOf('\n', job.index);
            const to = end < 0 ? job.source.length : end;
            const line = job.source.slice(job.index, to);
            job.line = line.includes('<!--relatum:image-text:') ? visibleNoteSource(line) : line;
            if (end >= 0) job.line += '\n';
            job.lineIndex = 0; job.index = end < 0 ? job.source.length : end + 1;
            if (!job.line.length) continue;
          }
          const code = job.line.codePointAt(job.lineIndex);
          const size = code > 0xffff ? 2 : 1;
          job.characters += size; job.lineIndex += size;
          if (isCjkCodePoint(code)) {
            if (job.inWord) job.count += 1;
            job.count += 1; job.inWord = false; job.joiner = false;
          } else {
            const word = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
              || (code > 127 && job.unicodeWord.test(String.fromCodePoint(code)));
            const joiner = code === 39 || code === 0x2019 || code === 45 || code === 95;
            if (word) { job.inWord = true; job.joiner = false; }
            else if (joiner && job.inWord && !job.joiner) job.joiner = true;
            else { if (job.inWord) job.count += 1; job.inWord = false; job.joiner = false; }
          }
          if (++processed % 256 === 0 && performance.now() >= deadline) { statisticsFrame = requestAnimationFrame(step); return; }
        }
        target.wordCount = job.count + (job.inWord ? 1 : 0); target.characterCount = job.characters;
        target.countedGeneration = job.generation; statisticsJob = null;
        updateDocumentStats(null, target.characterCount, target.wordCount);
      };
      statisticsFrame = requestAnimationFrame(step);
    }, delay == null ? 500 : delay);
  }
  function updateDocumentStats(value, knownLength, knownWords) {
    const statistics = typeof value === 'string' ? noteStatistics(value) : null;
    const characters = Number.isFinite(knownLength) ? knownLength : statistics ? statistics.characters : 0;
    const words = Number.isFinite(knownWords) ? knownWords : statistics ? statistics.words : null;
    if (wordCountEl && (statistics || knownWords !== undefined)) wordCountEl.textContent = tr('words', { count: Number.isFinite(words) ? words.toLocaleString() : '—' });
    if (characterCountEl) characterCountEl.textContent = tr('characters', { count: Math.max(0, characters).toLocaleString() });
  }
  function desktopDirty(value) {
    window.CanvasDesktop?.setDirty?.(!!value || !!window.RelatumNoteCanvas?.dirty || !!noteDatabase?.dirty || !!notePdfReader?.dirty());
  }
  async function flushPdfAnnotations(options) {
    if (await notePdfReader?.flush(options) !== false) return true;
    if (noteWorkspaceVisible()) showToast(language() === 'en' ? 'PDF annotations could not be saved. Open the PDF tab to review your draft.'
      : 'PDF 批注保存失败，请在 PDF 标签页处理草稿。', 'error');
    return false;
  }
  async function request(url, options) {
    let response;
    try { response = await fetch(url, Object.assign({ credentials: 'same-origin' }, options || {})); }
    catch (cause) { if (cause.name === 'AbortError') throw cause; const error = new Error(language() === 'en' ? 'Local service is unavailable' : '无法连接本地服务'); error.cause = cause; error.code = 'network_error'; throw error; }
    let data = null; try { data = await response.json(); } catch (error) { if (error.name === 'AbortError') throw error; }
    if (!response.ok) { const error = new Error((data && data.error) || (language() === 'en' ? 'Request failed' : '请求失败')); error.status = response.status; error.code = data && data.code; throw error; }
    return data || {};
  }
  function isMissingError(error) { return !!error && (error.status === 404 || error.code === 'not_found'); }
  function treeView(pin) {
    let saved = ''; try { saved = localStorage.getItem(ACTIVE_PATH_KEY) || ''; } catch (error) {}
    return { expanded: Array.from(new Set([state.notebookRoot || '', ...state.expanded, ...state.notebookExpanded])).slice(0, 4096),
      pins: Array.from(new Set([pin, state.selectedPath, state.selectedFolder, ...state.tabs.map(path => attachmentTabs.get(path)?.path || path), saved, state.current?.path || ''].filter(path => path && !isSpecialTab(path)))).slice(0, 256),
      sort: state.treeSort, ...treeNameSortOptions() };
  }
  function requestTreeView(view, reconcile = false) {
    return request('/api/notes-tree?view=' + encodeURIComponent(JSON.stringify(view)) + (state.notebookSettingsLoaded ? '' : '&notebookSettings=1')
      + '&visible=' + (noteWorkspaceVisible() ? '1' : '0') + (reconcile ? '&reconcile=1' : ''));
  }
  function post(url, payload, options) {
    const includesTree = ['/api/note-create', '/api/note-move', '/api/note-trash', '/api/note-import-commit'].includes(url);
    let order = directoryOrderVersion;
    if (includesTree) payload = Object.assign({}, payload, { _tree: treeView() });
    const task = request(url, Object.assign({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {}) }, options));
    if (!includesTree || url === '/api/note-move') return task;
    return task.then(async result => {
      // The mutation already succeeded. Only replace a tree snapshot sent for an older order.
      while (result.tree && order !== directoryOrderVersion) {
        order = directoryOrderVersion;
        try { result.tree = await requestTreeView(treeView(result.path || result.notes?.[0])); }
        catch (error) { delete result.tree; directoryPageVersion = -1; }
      }
      return result;
    });
  }
  function fileColorRequest(url, payload, options) {
    if (url === '/api/note-file-colors/query') return post(url, payload, options);
    // Keep color writes ordered across extension sessions. A confirmed clear
    // follows older selections, including requests from a closed controller.
    const task = fileColorMutationChain.then(() => post(url, payload, options));
    fileColorMutationChain = task.catch(() => {}); return task;
  }
  let indexHeartbeat = 0;
  function indexActivity(visible, keepalive) {
    if (!visible) { cancelTabCloseMotion(); cancelTabScroll(); }
    clearTimeout(indexHeartbeat); indexHeartbeat = 0;
    request('/api/note-index-activity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ visible }), keepalive: !!keepalive }).catch(() => {});
    if (visible) indexHeartbeat = setTimeout(() => indexActivity(noteWorkspaceVisible()), 15000);
    for (const tree of [treeEl, notebookTreeEl]) {
      if (visible) { tree.__noteWindow?.resume(); tree.querySelectorAll('[data-note-more]').forEach(row => tree.__noteMoreObserver?.observe(row)); }
      else { tree.__noteFinishMotion?.(); tree.__noteWindow?.suspend(); tree.__noteMoreObserver?.disconnect(); }
    }
  }
  function mergeTreeItem(item) {
    const existing = state.entryIndex.get(item.path);
    if (existing) {
      if (existing.kind !== item.kind) browserFolderIndex = null;
      const sortKey = state.treeSort.startsWith('created-') ? 'createdNs' : 'modifiedNs';
      const changed = existing.name !== item.name || existing.kind !== item.kind
        || existing.kind === 'note' && !state.treeSort.startsWith('name-') && existing[sortKey] !== item[sortKey];
      const children = existing.children; Object.assign(existing, item);
      if (children) existing.children = children;
      return changed;
    }
    if (item.contentChanged) return false;
    const parent = parentPath(item.path);
    let host = parent ? state.entryIndex.get(parent)?.children : state.entries;
    if (!host) return false;
    const next = Object.assign({}, item); if (next.kind === 'folder') next.children = [];
    host.push(next); state.entryIndex.set(next.path, next);
    return true;
  }
  const directoryLoads = new Map();
  let directoryOrderVersion = 0, directoryPageVersion = 0, directoryOrderRefresh = null;
  function refreshDirectoryOrder() {
    const version = directoryOrderVersion;
    if (directoryOrderRefresh?.version === version) return directoryOrderRefresh.task;
    const task = refreshTree(false, { reset: true, reconcile: false, silentErrors: true }).finally(() => {
      if (directoryOrderRefresh?.task === task) directoryOrderRefresh = null;
    });
    directoryOrderRefresh = { version, task };
    return task;
  }
  function updateTreeOrder() {
    directoryOrderVersion++;
    directoryLoads.clear();
    renderTree();
    refreshDirectoryOrder();
  }
  function applyTreePagination(pagination) {
    if (!pagination) return false;
    const previous = state.treePagination || {};
    const edgesChanged = Object.keys({ ...previous, ...pagination })
      .some(path => !!previous[path]?.hasMore !== !!pagination[path]?.hasMore);
    directoryLoads.clear();
    state.treePagination = pagination;
    directoryPageVersion = directoryOrderVersion;
    return edgesChanged;
  }
  async function loadDirectory(parent, reset) {
    if (directoryLoads.has(parent) || !noteWorkspaceVisible()) return;
    if (directoryPageVersion !== directoryOrderVersion) return refreshDirectoryOrder();
    const epoch = noteVisibilityEpoch, paging = state.treePagination?.[parent];
    const offset = reset ? 0 : paging?.offset || 0;
    const query = new URLSearchParams({ parent, offset, sort: state.treeSort, ...treeNameSortOptions() });
    if (offset && paging?.generation !== undefined) query.set('generation', paging.generation);
    const task = request('/api/note-children?' + query);
    directoryLoads.set(parent, task);
    const current = () => directoryLoads.get(parent) === task && noteWorkspaceVisible() && epoch === noteVisibilityEpoch;
    try {
      const result = await task;
      if (!current()) return;
      let changed = false;
      (result.items || []).forEach(item => { changed = mergeTreeItem(item) || changed; });
      state.treePagination ||= {}; state.treePagination[parent] = { offset: offset + result.items.length, hasMore: result.hasMore, total: result.total, generation: result.generation };
      if (changed || !!paging?.hasMore !== !!result.hasMore) renderTree({ entryIndexReady: true });
    } catch (error) {
      if (!current()) return;
      if (error.code === 'query_changed') refreshDirectoryOrder();
      else showToast(error.message, 'error');
    }
    finally { if (directoryLoads.get(parent) === task) directoryLoads.delete(parent); }
  }
  async function openSearchNote(path, result) {
    if (!(await openNote(path, { browserAction: true, force: !!result?.searchQuery }))) return false;
    if (result?.searchQuery) recordRecent(path);
    const target = state.current, sequence = state.openSeq, visibility = noteVisibilityEpoch;
    if (!result?.sourceRange) return true;
    if (editorInputPending()) await whenEditorInputSettled();
    if (!(await flushCanvases()) || state.current !== target || sequence !== state.openSeq || visibility !== noteVisibilityEpoch) return false;
    let range = result.sourceRange;
    if (target.revision !== result.revision) {
      if (!result.searchQuery) return true;
      let refreshed;
      try { refreshed = await post('/api/note-query', Object.assign({ mode: 'search', paths: [path], expectedRevision: target.revision }, result.searchQuery)); }
      catch (error) { return true; }
      if (state.current !== target || sequence !== state.openSeq || visibility !== noteVisibilityEpoch) return false;
      result = refreshed.items?.find(item => item.path === path);
      range = result?.revision === target.revision ? result.sourceRange : null;
      if (!range) return true;
    }
    if (state.viewMode !== 'reading') {
      if (liveEditor) liveEditor.revealPosition(range[0], { align: 'start', end: range[1], unfold: true });
      else { fallbackEditor.focus(); fallbackEditor.setSelectionRange(...range); }
    } else {
      cancelDocumentViewportRestore();
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (state.current !== target || sequence !== state.openSeq || visibility !== noteVisibilityEpoch) return false;
      window.RelatumNoteLiveEditor?.revealReadingHeading(readingHost, range[0]);
      const highlight = result.highlights?.[0];
      const needle = (highlight ? result.excerpt.slice(...highlight) : target.content.slice(range[0], range[1]).replace(/[*~`]/g, '')).normalize('NFC').toLocaleLowerCase();
      const elements = readingHost.querySelectorAll('p,pre,li,td,th,h1,h2,h3,h4,h5,h6,.note-image-text-box');
      for (const element of elements) {
        if (!needle || element.closest('.note-frontmatter, .note-section-reference') || !element.textContent.normalize('NFC').toLocaleLowerCase().includes(needle)) continue;
        for (let parent = element; parent && parent !== readingHost; parent = parent.parentElement) {
          if (parent.classList.contains('md-callout-body') && parent.hidden) parent.closest('.md-callout')?.querySelector('.note-callout-fold')?.click();
        }
        readingHost.scrollTop += element.getBoundingClientRect().top - readingHost.getBoundingClientRect().top - 12;
        break;
      }
    }
    return true;
  }
  function showToast(message, tone) { if (!toastEl || !message) return; toastEl.textContent = message; toastEl.dataset.tone = tone || ''; toastEl.classList.add('show'); clearTimeout(showToast.timer); showToast.timer = setTimeout(() => toastEl.classList.remove('show'), 2600); }
  function showSaveError(message) { if (errorBar) { errorBar.textContent = message || tr('saveFailed'); errorBar.hidden = false; } }
  function clearSaveError() { if (errorBar) { errorBar.textContent = ''; errorBar.hidden = true; } }
  function revealColdBoot() {
    if (window.RelatumBoot && window.RelatumBoot.noteRevealTimer) {
      clearTimeout(window.RelatumBoot.noteRevealTimer);
      window.RelatumBoot.noteRevealTimer = 0;
    }
    document.documentElement.classList.remove('note-boot-pending');
  }
  function closeWorkspacePopovers() {
    window.RelatumNoteLinkCompletion?.closeAll();
    aiController?.closePopovers();
    closeContextMenu({ instant: true });
    setNoteSettingsOpen(false, { restoreFocus: false, instant: true });
    setLibraryPanel('', { restoreFocus: false, instant: true });
  }
  function prepareWorkspacePopover(kind) {
    window.RelatumNoteLinkCompletion?.closeAll();
    noteBrowser?.closePopovers({ instant: true });
    if (kind !== 'ai') aiController?.closePopovers();
    if (kind !== 'context') closeContextMenu({ instant: true });
    if (kind !== 'settings') setNoteSettingsOpen(false, { restoreFocus: false, instant: true });
    if (kind !== 'library') setLibraryPanel('', { restoreFocus: false, instant: true });
  }
  function cancelContextMotion() {
    contextSequence++; cancelAnimationFrame(contextFrame); clearTimeout(contextTimer); contextFrame = contextTimer = 0;
  }
  function blockContextTooltip(blocked) {
    if (contextTooltipBlocked === blocked) return;
    contextTooltipBlocked = blocked;
    document.dispatchEvent(new CustomEvent('canvas:tooltip-block', { detail: { owner: contextMenu, blocked } }));
  }
  function finishContextClose() {
    clearTimeout(contextTimer); contextTimer = 0;
    if (contextOpen || !contextMenu) return;
    contextMenu.hidden = true; contextMenu.classList.remove('is-closing'); contextMenu.dataset.source = ''; contextMenu.replaceChildren(); contextReturnFocus = null;
    blockContextTooltip(false);
  }
  function closeContextMenu(options = {}) {
    imageCopyController?.abort(); imageCopyController = null;
    cancelContextMotion(); contextOpen = false; bodyMenuContext = null; closeBodySubmenu({ instant: true });
    if (!contextMenu) return;
    contextMenu.inert = true; contextMenu.removeAttribute('aria-busy'); contextMenu.classList.remove('is-open');
    currentMenuButton?.setAttribute('aria-expanded', 'false');
    if (contextMenu.hidden || options.instant || options instanceof Event || !noteWorkspaceVisible() || tabMotionPreference.matches) {
      finishContextClose(); return;
    }
    contextMenu.classList.add('is-closing');
    const sequence = contextSequence;
    contextTimer = setTimeout(() => { if (sequence === contextSequence) finishContextClose(); }, 170);
  }
  function persistExpanded() { try { localStorage.setItem(EXPANDED_KEY, JSON.stringify(Array.from(state.expanded))); } catch (error) {} }
  function expandTreePath(path, includeSelf) {
    const parts = String(path || '').split('/').filter(Boolean);
    const folderCount = includeSelf ? parts.length : Math.max(0, parts.length - 1);
    let current = ''; let changed = false;
    for (let index = 0; index < folderCount; index += 1) {
      current = joinPath(current, parts[index]);
      if (!state.expanded.has(current)) { state.expanded.add(current); changed = true; }
    }
    if (changed) persistExpanded();
    return changed;
  }
  function flattenEntries(entries, output) { (entries || []).forEach((entry) => { output.push(entry); if (entry.kind === 'folder') flattenEntries(entry.children, output); }); return output; }
  function sameTreeStructure(previous, next) {
    if (previous.length !== next.length) return false;
    for (let index = 0; index < previous.length; index += 1) {
      const left = previous[index]; const right = next[index];
      if (left.path !== right.path || left.name !== right.name || left.kind !== right.kind) return false;
      if (left.kind === 'folder' && !sameTreeStructure(left.children || [], right.children || [])) return false;
    }
    return true;
  }
  function folderPaths() { return flattenEntries(visibleTreeEntries(), []).filter((entry) => entry.kind === 'folder').map((entry) => entry.path); }
  function updateExpandAllButton() {
    if (!expandAllButton) return;
    const paths = folderPaths();
    const anyExpanded = paths.some((path) => state.expanded.has(path));
    const label = tr(anyExpanded ? 'collapseAll' : 'expandAll');
    expandAllButton.disabled = !paths.length || !noteActionAvailable('toggle-all-folders');
    expandAllButton.dataset.allExpanded = anyExpanded ? 'true' : 'false';
    expandAllButton.dataset.uiTooltip = label;
    expandAllButton.setAttribute('aria-label', label);
    expandAllButton.setAttribute('aria-pressed', anyExpanded ? 'true' : 'false');
  }
  let expandAllSequence = 0;
  async function toggleAllFolders() {
    const sequence = ++expandAllSequence, notebook = state.notebookRoot, visibility = noteVisibilityEpoch;
    const paths = folderPaths();
    const collapse = paths.some((path) => state.expanded.has(path));
    if (collapse) paths.forEach((path) => state.expanded.delete(path));
    else paths.forEach((path) => state.expanded.add(path));
    persistExpanded(); renderTree();
    if (!collapse && notebook !== null) {
      const queue = [notebook], valid = () => sequence === expandAllSequence && notebook === state.notebookRoot && visibility === noteVisibilityEpoch && noteWorkspaceVisible();
      try {
        while (queue.length && valid()) {
          const parent = queue.shift(); let offset = 0, generation;
          do {
            const page = await request('/api/note-children?folders=1&parent=' + encodeURIComponent(parent) + '&offset=' + offset
              + (generation !== undefined ? '&generation=' + generation : ''));
            if (!valid()) return false;
            generation = page.generation;
            for (const item of page.items) {
              if (!notebook && /^CustomNotebook(?:\/|$)/i.test(item.path)) continue;
              mergeTreeItem(item); state.expanded.add(item.path); queue.push(item.path);
            }
            offset += page.items.length;
            if (!page.hasMore) break;
          } while (valid());
          if (!state.treePagination?.[parent]) await loadDirectory(parent);
        }
        if (valid()) { persistExpanded(); renderTree(); }
      } catch (error) { if (valid()) showToast(error.message, 'error'); }
    }
    return true;
  }
  function rebuildEntryIndex(flat) {
    state.entryIndex = new Map((flat || flattenEntries(state.entries, [])).map((entry) => [entry.path, entry]));
    browserFolderIndex = null; browserFolderSize = -1; browserFolderPaths = [];
  }
  function findEntry(path) { return state.entryIndex.get(path) || null; }
  function folderTarget() {
    if (state.notebookRoot === null) return null;
    if (state.rootTargeted) return state.notebookRoot;
    if (state.selectedFolder && findEntry(state.selectedFolder) && notebookRootForPath(state.selectedFolder) === state.notebookRoot) return state.selectedFolder;
    return state.current && notebookRootForPath(state.current.path) === state.notebookRoot ? parentPath(state.current.path) : state.notebookRoot;
  }
  function treeIcon(kind) {
    return noteIcon(kind === 'folder' ? 'folder' : 'file-text', 'note-tree-icon ' + (kind === 'folder' ? 'is-folder' : 'is-note'));
  }
  function naturalSort(entries) { entries.sort((a, b) => a.kind !== b.kind ? (a.kind === 'folder' ? -1 : 1) : compareTreeNames(a.name, b.name)); }
  function makeDocument(data) {
    (data.ancestors || []).forEach(mergeTreeItem);
    if (data.entry && !findEntry(data.path)) { mergeTreeItem(data.entry); rebuildEntryIndex(); }
    const generation = ++state.documentGeneration;
    const entry = findEntry(data.path);
    const content = data.content || '';
    return {
      path: data.path, content, databaseBaseline: content, revision: data.revision || '', outgoing: [], backlinks: [],
      hasImageText: content.includes('<!--relatum:image-text:'),
      editGeneration: generation, persistedGeneration: generation, selectionStart: 0, selectionEnd: 0, scrollTop: 0,
      wordCount: null, characterCount: content.length, countedGeneration: 0,
      treeModifiedNs: entry && entry.modifiedNs || 0, treeSize: entry && entry.size || 0,
    };
  }
  function cacheDocument(documentState) {
    if (!documentState || !documentState.path) return;
    if (readingProjectionCache?.path === documentState.path && (readingProjectionCache.document !== documentState
        || readingProjectionCache.revision !== documentState.revision || readingProjectionCache.generation !== documentState.editGeneration)) dropReadingProjection(documentState.path);
    state.documentCache.delete(documentState.path);
    state.documentCache.set(documentState.path, documentState);
    trimDocumentCache();
  }
  function trimDocumentCache(clear = false) {
    const budget = noteSystem?.budget('documents') || { items: DOCUMENT_CACHE_LIMIT, bytes: DOCUMENT_CACHE_BYTES };
    let bytes = Array.from(state.documentCache.values()).reduce((sum, item) => sum + item.content.length * 2, 0);
    if (!clear && state.documentCache.size <= budget.items && bytes <= budget.bytes) return;
    for (const [path, candidate] of state.documentCache) {
      if (!clear && state.documentCache.size <= budget.items && bytes <= budget.bytes) break;
      if (candidate === state.current || hasPendingEdits(candidate)) continue;
      state.documentCache.delete(path);
      dropParkedSurfaces(path);
      dropReadingProjection(path);
      bytes -= candidate.content.length * 2;
    }
  }
  function fetchDocument(path) {
    if (state.loadPromises.has(path)) return state.loadPromises.get(path);
    const promise = request('/api/note?path=' + encodeURIComponent(path)).finally(() => state.loadPromises.delete(path));
    state.loadPromises.set(path, promise);
    return promise;
  }

  const sectionEmbedHost = (() => {
    const entries = new Set(), lookups = new Map(), sources = new Map(), mounted = new WeakMap();
    const label = (zh, en) => language() === 'en' ? en : zh;
    const reasons = {
      missing: ['找不到源笔记', 'Source note was not found'], ambiguous: ['笔记名有歧义，请使用库内完整路径', 'Use a full vault path to disambiguate the note'],
      heading: ['找不到源章节', 'Source heading was not found'], duplicate: ['源笔记有多个同名标题', 'The source note has duplicate headings'],
      self: ['请选择另一篇笔记的章节', 'Choose a section from another note'], invalid: ['引用路径无效', 'Invalid reference path'],
      indexing: ['正在整理笔记索引', 'Indexing notes'], failed: ['无法读取源笔记', 'Could not read the source note'],
    };
    let observer, sizes, pageActive = true;
    const active = entry => pageActive && entry.visible && entry.element.isConnected && !entry.element.closest('[hidden], [inert]')
      && state.current?.path === entry.reference.owner && noteWorkspaceVisible() && !graphPresentation && !browserResultsActive()
      && (entry.reference.reading ? state.viewMode === 'reading' : state.viewMode === 'live');
    const key = value => String(value).normalize('NFC').toLowerCase();
    const trim = (cache, limit) => { while (cache.size > limit) cache.delete(cache.keys().next().value); };

    function lookup(target) {
      if (lookups.has(target)) return lookups.get(target);
      const pending = request('/api/note-links?target=' + encodeURIComponent(target));
      lookups.set(target, pending); trim(lookups, 128);
      pending.catch(() => { if (lookups.get(target) === pending) lookups.delete(target); });
      return pending;
    }

    function loadSource(path, revision) {
      const previous = sources.get(path);
      if (previous?.revision === revision) {
        sources.delete(path); sources.set(path, previous);
        return previous.promise;
      }
      const entry = { revision };
      const cached = state.documentCache.get(path);
      entry.promise = (async () => {
        const note = cached && revision && cached.revision === revision && !hasPendingEdits(cached) ? cached : await fetchDocument(path);
        const source = window.MarkdownMini.structure.normalizeSource(note.content), references = [];
        const syntax = window.RelatumNoteLiveSyntax;
        const scan = syntax.scanNoteHeadings(source, { sections: source.includes('![[') ? references : null });
        let step;
        do {
          const deadline = performance.now() + 6;
          do { step = scan.next(); } while (!step.done && performance.now() < deadline);
          if (!step.done) await new Promise(resolve => setTimeout(resolve, 0));
        } while (!step.done);
        return { source, references, headings: syntax.headingSections(step.value, source.length) };
      })();
      sources.set(path, entry); trim(sources, 8);
      entry.promise.catch(() => { if (sources.get(path) === entry) sources.delete(path); });
      return entry.promise;
    }

    async function resolve(reference, current) {
      const result = await lookup(reference.target);
      if (!current() || result.state !== 'resolved') return result;
      const { path, revision } = result;
      if (key(path) === key(reference.owner)) return { state: 'self' };
      const note = await loadSource(path, revision);
      if (!current() || !note) return null;
      const matches = window.RelatumNoteLiveSyntax.matchHeading(note.headings, reference.fragment);
      if (matches.length !== 1) return { path, state: matches.length ? 'duplicate' : 'heading' };
      const heading = matches[0], newline = note.source.indexOf('\n', heading.to);
      const from = newline < 0 ? heading.end : Math.min(heading.end, newline + 1);
      const body = note.source.slice(from, heading.end);
      const references = note.references.filter(item => item.from >= from && item.from < heading.end);
      if (references.length) {
        const firstLine = references[0].line - note.source.slice(from, references[0].from).split('\n').length + 1;
        return { path, heading, body, references: references.map(item => ({ ...item, line: item.line - firstLine })) };
      }
      return { path, heading, body };
    }

    function stop(entry) {
      if (!entry.started) return;
      entry.started = false; entry.version++;
      sizes?.unobserve(entry.element);
      const height = entry.height || (!sizes && entry.element.offsetHeight);
      if (entry.dispose && height) entry.element.style.minBlockSize = height + 'px';
      entry.element.removeAttribute('data-note-section-ready');
      entry.dispose?.(); entry.dispose = null;
    }

    function update(entry) {
      if (!active(entry)) { stop(entry); return; }
      if (entry.started) return;
      entry.started = true;
      const version = ++entry.version, current = () => entry.version === version && active(entry);
      const render = data => {
        if (!current() || !data) return;
        entry.path = data.path || '';
        entry.state = data.state || 'resolved';
        entry.dispose?.(); entry.dispose = null;
        entry.element.style.removeProperty('min-block-size');
        entry.title.textContent = data.heading?.label || entry.reference.fragment;
        entry.title.title = entry.path || entry.reference.target;
        entry.title.disabled = !entry.path;
        entry.message.hidden = !data.state;
        entry.message.textContent = reasons[data.state] ? label(...reasons[data.state]) : '';
        entry.retry.hidden = !['failed', 'indexing'].includes(data.state);
        if (data.heading) entry.dispose = window.RelatumNoteLiveEditor.renderSectionFragment(entry.body, data, current, entry.reference.onLayout);
        entry.element.setAttribute('data-note-section-ready', '');
        if (window.ResizeObserver) {
          sizes ||= new ResizeObserver(items => {
            for (const item of items) {
              const mountedEntry = mounted.get(item.target);
              if (!mountedEntry?.started || !active(mountedEntry)) continue;
              const height = item.borderBoxSize?.[0]?.blockSize ?? item.target.offsetHeight;
              if (height > 0 && Math.abs((mountedEntry.height || 0) - height) >= .5) {
                mountedEntry.height = height;
                mountedEntry.reference.onLayout();
              }
            }
          });
          sizes.observe(entry.element, { box: 'border-box' });
        }
        entry.reference.onLayout();
      };
      resolve(entry.reference, current).then(render).catch(() => render({ state: 'failed' }));
    }

    function relevant(target, path, changed) {
      if (changed === '' || path === changed || path?.startsWith(changed + '/')) return true;
      let part = target;
      try { part = decodeURIComponent(part); } catch (error) { /* Retain invalid encodings for the resolver. */ }
      part = key(part.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\.md$/i, ''));
      const changedKey = key(changed).replace(/\.md$/i, '');
      return part === changedKey || part.startsWith(changedKey + '/') || !part.includes('/') && part === changedKey.split('/').pop();
    }

    return {
      async completeHeadings(target, query, { signal }) {
        const result = await lookup(target);
        if (signal.aborted || result.state !== 'resolved' || key(result.path) === key(state.current?.path)) return [];
        const note = await loadSource(result.path, result.revision);
        if (signal.aborted) return [];
        const { headingKey, escapeSectionPart } = window.RelatumNoteLiveSyntax, wanted = headingKey(query);
        if (!note.completionHeadings) {
          const counts = new Map();
          const normalized = note.headings.map(heading => {
            const label = headingKey(heading.label), raw = headingKey(heading.text);
            counts.set(label, (counts.get(label) || 0) + 1);
            if (raw !== label) counts.set(raw, (counts.get(raw) || 0) + 1);
            return { label, heading };
          });
          note.completionHeadings = normalized.filter(({ label }) => counts.get(label) === 1)
            .map(({ label, heading }) => ({ label, item: {
              title: heading.label, insertTarget: escapeSectionPart(heading.label), level: heading.level,
            } }));
        }
        const items = [];
        for (const { label, item } of note.completionHeadings) {
          if (!label.includes(wanted)) continue;
          items.push(item);
          if (items.length === 50) break;
        }
        return items;
      },
      mount(element, reference) {
        const header = document.createElement('div'), title = document.createElement('button');
        const message = document.createElement('div'), body = document.createElement('article');
        const retry = document.createElement('button');
        header.className = 'note-section-header'; header.append(title);
        title.type = retry.type = 'button'; title.className = 'note-section-source';
        title.textContent = reference.target + ' › ' + reference.fragment; title.disabled = true;
        message.className = 'note-section-message'; message.hidden = true;
        retry.textContent = label('重试', 'Retry'); retry.hidden = true;
        body.className = 'note-section-content node-text'; element.replaceChildren(header, message, retry, body);
        const entry = { element, reference, title, message, retry, body, version: 0, visible: !window.IntersectionObserver };
        const openSource = async event => {
          event.preventDefault(); event.stopPropagation();
          const path = entry.path;
          if (!path || !active(entry)) return;
          const fragment = reference.fragment;
          if (await openNote(path, { reuseActiveTab: false })) scheduleHeadingJump(fragment, path);
        };
        title.addEventListener('click', openSource);
        body.addEventListener('click', event => {
          if (event.target.closest('[data-note-section-open]')) openSource(event);
        });
        if (reference.action) {
          const actions = document.createElement('div'); actions.className = 'note-section-actions';
          for (const [action, icon, zh, en] of [
            ['before', 'arrow-left', '在上方添加正文', 'Add text above'],
            ['after', 'arrow-left', '在下方添加正文', 'Add text below'],
            ['edit', 'code-xml', '编辑引用', 'Edit reference'],
          ]) {
            const button = document.createElement('button'), text = label(zh, en);
            button.type = 'button'; button.dataset.noteSectionAction = action;
            button.title = text; button.setAttribute('aria-label', text); button.append(noteIcon(icon));
            button.addEventListener('click', event => { event.stopPropagation(); reference.action(action); });
            actions.append(button);
          }
          header.append(actions);
        }
        retry.addEventListener('click', event => { event.stopPropagation(); lookups.delete(reference.target); stop(entry); update(entry); });
        entries.add(entry); mounted.set(element, entry);
        if (window.IntersectionObserver) {
          observer ||= new IntersectionObserver(items => items.forEach(item => {
            const current = mounted.get(item.target);
            if (current) { current.visible = item.isIntersecting; update(current); }
          }));
          observer.observe(element);
        } else queueMicrotask(() => update(entry));
        return () => { observer?.unobserve(element); mounted.delete(element); entries.delete(entry); stop(entry); };
      },
      sync() { entries.forEach(update); },
      setPageActive(active) { pageActive = active; entries.forEach(update); },
      invalidate(changes = ['']) {
        for (const path of sources.keys()) if (changes.some(changed => changed === '' || path === changed || path.startsWith(changed + '/'))) sources.delete(path);
        for (const target of lookups.keys()) if (changes.some(changed => relevant(target, '', changed))) lookups.delete(target);
        for (const entry of entries) {
          if (entry.state !== 'indexing' && !changes.some(changed => relevant(entry.reference.target, entry.path, changed))) continue;
          lookups.delete(entry.reference.target); stop(entry); update(entry);
        }
      },
    };
  })();

  function rememberHeadingFolds(documentState, snapshot) {
    if (!documentState || state.current !== documentState) return;
    const previous = viewStates.get(documentState.path) || {};
    const session = state.viewMode === 'reading' ? currentReadingSession(documentState)?.headingSession : liveEditor?.headingSession;
    const folds = hasPendingEdits(documentState) || !session ? foldViewState(previous)
      : { headingFolds: session.positions(), headingRevision: documentState.revision };
    rememberViewState(documentState.path, { ...(snapshot || previous), ...folds });
  }
  function rememberEditorState(documentState, snapshot) {
    if (!documentState || state.current !== documentState) return;
    snapshot ||= editorSnapshot(true);
    documentState.content = snapshot.value;
    documentState.hasImageText = snapshot.value.includes('<!--relatum:image-text:');
    documentState.selectionStart = snapshot.anchor || 0;
    documentState.selectionEnd = snapshot.head ?? snapshot.anchor ?? 0;
    documentState.scrollTop = snapshot.scrollTop || 0;
    documentState.viewport = snapshot.viewport || null;
    rememberHeadingFolds(documentState, snapshot);
    scheduleStatistics(documentState);
    cacheDocument(documentState);
    updateDocumentStats(null, documentState.characterCount, documentState.wordCount);
  }
  function renderCurrentPath(path) {
    currentPathEl.replaceChildren();
    if (!path) { currentPathEl.textContent = tr('select'); currentPathEl.title = ''; return; }
    currentPathEl.title = path;
    const parts = String(path).split('/').filter(Boolean);
    const notebookPath = notebookRootForPath(path);
    const rootPart = document.createElement('span'); rootPart.className = 'note-path-crumb is-root'; rootPart.textContent = notebookPath ? parts[1] : 'notes'; currentPathEl.appendChild(rootPart);
    if (notebookPath) parts.splice(0, 2);
    parts.forEach((part, index) => {
      const separator = noteIcon('chevron-right', 'note-path-separator');
      const crumb = document.createElement('span'); crumb.className = 'note-path-crumb' + (index === parts.length - 1 ? ' is-file' : ' is-folder'); crumb.textContent = part;
      currentPathEl.append(separator, crumb);
    });
  }
  function persistTabs() {
    try {
      localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(state.tabs.map(key => {
        const tab = attachmentTabs.get(key);
        if (!tab) return key;
        const { kind, path, id, name, pdfNavigation, source } = tab;
        return { kind, path, id, name, pdfNavigation, source };
      })));
      if (state.activeTab && state.tabs.includes(state.activeTab)) localStorage.setItem(ACTIVE_TAB_KEY, state.activeTab);
      else localStorage.removeItem(ACTIVE_TAB_KEY);
    } catch (error) {}
  }
  function isBlankTab(tab) { return String(tab || '').startsWith(BLANK_TAB_PREFIX); }
  function newBlankTabToken() { return BLANK_TAB_PREFIX + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
  function selectNoteTab(path, reuseActive) {
    if (!path) return false;
    const existing = state.tabs.indexOf(path);
    if (existing >= 0) {
      if (state.activeTab !== path) { state.activeTab = path; persistTabs(); }
      return false;
    }
    const activeIndex = state.tabs.indexOf(state.activeTab);
    if (reuseActive && activeIndex >= 0 && !isGraphTab(state.activeTab) && !isAttachmentTab(state.activeTab)) {
      const [replaced] = state.tabs.splice(activeIndex, 1, path);
      state.tabReplacement = { from: replaced, to: path };
      noteDatabase?.clear(replaced);
    } else state.tabs.push(path);
    state.activeTab = path;
    persistTabs();
    return true;
  }
  function releaseTabCloseClip() {
    if (!tabCloseClipActive) return;
    tabCloseClipActive = false;
    tabsEl.classList.remove('is-close-motion');
    tabsEl.style.removeProperty('--note-tab-motion-width');
    tabsEl.style.removeProperty('--note-tab-motion-final-width');
  }
  function cancelTabScroll() {
    if (tabScrollFrame) cancelAnimationFrame(tabScrollFrame);
    tabScrollFrame = 0;
    tabCloseScrollPending = null;
  }
  function requestTabScroll(active, path) {
    cancelTabScroll();
    tabScrollFrame = requestAnimationFrame(() => {
      tabScrollFrame = 0;
      if (!active.isConnected || state.renderedActiveTab !== path || !noteWorkspaceVisible()) return;
      // Animated bounds describe the old slot, not the final active-tab position.
      if (tabCloseAnimations.size) { tabCloseScrollPending = { active, path }; return; }
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }
  function resumeTabCloseScroll() {
    const pending = tabCloseScrollPending;
    tabCloseScrollPending = null;
    if (pending) requestTabScroll(pending.active, pending.path);
  }
  function cancelTabCloseMotion() {
    tabCloseMotionPending = false;
    tabCloseMotionUntil = 0; tabCloseScrollPending = null;
    for (const animation of tabCloseAnimations.values()) {
      animation.onfinish = null; animation.oncancel = null;
      animation.cancel();
    }
    tabCloseAnimations.clear();
    releaseTabCloseClip();
  }
  function captureTabCloseMotion(continuing) {
    if (!tabCloseMotionPending && !(continuing && tabCloseAnimations.size)) return null;
    const deadline = continuing ? tabCloseMotionUntil : 0, deferredScroll = tabCloseScrollPending;
    tabCloseMotionPending = false;
    if (!noteWorkspaceVisible() || state.draggedTabPath || tabMotionPreference.matches
        || !tabBar || typeof tabsEl?.animate !== 'function') {
      cancelTabCloseMotion(); return null;
    }
    const bar = tabBar.getBoundingClientRect(), strip = tabsEl.getBoundingClientRect();
    const survivors = new Set(state.tabs), positions = new Map();
    // Read current visual positions before cancelling an interrupted animation.
    for (const tab of tabsEl.children) {
      if (!survivors.has(tab.dataset.noteTabPath)) continue;
      const rect = tab.getBoundingClientRect();
      positions.set(tab, { x: rect.left - bar.left, visible: rect.right > strip.left && rect.left < strip.right });
    }
    if (tabActions) {
      const rect = tabActions.getBoundingClientRect();
      positions.set(tabActions, { x: rect.left - bar.left, visible: true });
    }
    cancelTabCloseMotion();
    tabCloseScrollPending = deferredScroll;
    return { positions, width: strip.width, deadline };
  }
  function playTabCloseMotion(snapshot) {
    if (!snapshot || !noteWorkspaceVisible() || state.draggedTabPath || tabMotionPreference.matches) return;
    const bar = tabBar.getBoundingClientRect(), strip = tabsEl.getBoundingClientRect(), moves = [];
    // Batch all final reads before starting compositor-friendly transforms.
    for (const [element, previous] of snapshot.positions) {
      if (!element.isConnected) continue;
      const rect = element.getBoundingClientRect(), delta = previous.x - (rect.left - bar.left);
      const visible = element === tabActions || rect.right > strip.left && rect.left < strip.right;
      if ((previous.visible || visible) && Number.isFinite(delta) && Math.abs(delta) > .5) moves.push({ element, delta });
    }
    tabCloseMotionScrollLeft = tabsEl.scrollLeft;
    const now = performance.now(), until = snapshot.deadline || now + 230, duration = until - now;
    if (!moves.length || duration <= 0) { resumeTabCloseScroll(); return; }
    tabCloseMotionUntil = until;
    if (moves.length && snapshot.width - strip.width > .5) {
      // Keep trailing tabs inside the old clip without moving the final action slot.
      tabsEl.style.setProperty('--note-tab-motion-width', snapshot.width + 'px');
      tabsEl.style.setProperty('--note-tab-motion-final-width', strip.width + 'px');
      tabsEl.classList.add('is-close-motion'); tabCloseClipActive = true;
    }
    for (const { element, delta } of moves) {
      let animation;
      try {
        animation = element.animate([{ transform: 'translateX(' + delta + 'px)' }, { transform: 'translateX(0)' }],
          { duration, easing: 'cubic-bezier(.22, 1, .36, 1)' });
      } catch (error) {
        const deferredScroll = tabCloseScrollPending;
        cancelTabCloseMotion(); tabCloseScrollPending = deferredScroll; resumeTabCloseScroll(); return;
      }
      tabCloseAnimations.set(element, animation);
      const finish = () => {
        if (tabCloseAnimations.get(element) !== animation) return;
        tabCloseAnimations.delete(element);
        animation.onfinish = null; animation.oncancel = null;
        if (!tabCloseAnimations.size) { tabCloseMotionUntil = 0; releaseTabCloseClip(); resumeTabCloseScroll(); }
      };
      animation.onfinish = finish; animation.oncancel = finish;
    }
  }
  function handleTabCloseScroll() {
    if (!tabCloseAnimations.size || tabsEl.scrollLeft === tabCloseMotionScrollLeft) return;
    const maximum = Math.max(0, tabsEl.scrollWidth - tabsEl.clientWidth);
    // Removing tabs or changing graph layout can clamp the native scroll range.
    if (tabCloseMotionScrollLeft > maximum && Math.abs(tabsEl.scrollLeft - maximum) <= .5) {
      tabCloseMotionScrollLeft = tabsEl.scrollLeft; return;
    }
    cancelTabCloseMotion(); cancelTabScroll();
  }
  function noteTabTitle(path) {
    if (isAttachmentTab(path)) return attachmentTabs.get(path)?.name || (path.startsWith(PDF_TAB_PREFIX) ? 'PDF' : 'HTML');
    return isGraphTab(path) ? (language() === 'en' ? 'Graph' : '关系图谱')
      + ' · ' + (state.notebookRoot ? state.notebookRoot.split('/').pop() : 'notes') : isBlankTab(path) ? tr('newTab') : noteTitle(path);
  }
  function syncTabOpenFeedback() {
    if (!tabsEl) return;
    const pending = state.openingPath !== state.current?.path ? state.openingPath : '';
    let hasTarget = false;
    for (const tab of tabsEl.children) {
      const busy = !!pending && tab.dataset.noteTabPath === pending;
      hasTarget ||= busy;
      if (busy && !tab.hasAttribute('aria-busy')) tab.setAttribute('aria-busy', 'true');
      else if (!busy && tab.hasAttribute('aria-busy')) tab.removeAttribute('aria-busy');
    }
    const busy = !!pending && !hasTarget;
    if (busy && !tabsEl.hasAttribute('aria-busy')) tabsEl.setAttribute('aria-busy', 'true');
    else if (!busy && tabsEl.hasAttribute('aria-busy')) tabsEl.removeAttribute('aria-busy');
  }

  function renderTabs() {
    if (!tabsEl) return;
    let motionPositions = captureTabCloseMotion();
    const activeTab = state.activeTab || (state.current && state.current.path) || '';
    const existing = new Map(Array.from(tabsEl.children).map((tab) => [tab.dataset.noteTabPath || '', tab]));
    if (!motionPositions && tabCloseAnimations.size) {
      if (existing.size !== state.tabs.length
          || state.tabs.some((path, index) => tabsEl.children[index]?.dataset.noteTabPath !== path)) cancelTabCloseMotion();
      else if (state.tabs.some(path => existing.get(path)?.title !== noteTabTitle(path))) motionPositions = captureTabCloseMotion(true);
    }
    const replacement = state.tabReplacement;
    state.tabReplacement = null;
    if (replacement && existing.has(replacement.from) && !existing.has(replacement.to) && state.tabs.includes(replacement.to)) {
      existing.set(replacement.to, existing.get(replacement.from));
      existing.delete(replacement.from);
    }
    state.tabs.forEach((tabPath, index) => {
      const blank = isBlankTab(tabPath), graph = isGraphTab(tabPath), attachment = attachmentTabs.get(tabPath);
      const title = noteTabTitle(tabPath);
      let tab = existing.get(tabPath);
      if (!tab) {
        tab = document.createElement('div');
        const label = document.createElement('span');
        label.className = 'note-tab-label';
        const close = document.createElement('button');
        close.type = 'button'; close.className = 'note-tab-close'; close.appendChild(noteIcon('x'));
        tab.append(label, close);
      }
      existing.delete(tabPath);
      tab.className = 'note-tab' + (tabPath === activeTab ? ' active' : '') + (blank ? ' is-blank' : '') + (graph ? ' is-graph' : '');
      tab.dataset.noteTabPath = tabPath;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', tabPath === activeTab ? 'true' : 'false');
      if (graph || attachment) tab.setAttribute('aria-controls', graph ? 'note-graph-panel' : 'note-' + attachment.kind + '-tab-panel');
      else tab.removeAttribute('aria-controls');
      if (attachment) tab.setAttribute('aria-label', title);
      tab.toggleAttribute('data-ui-tooltip-disabled', !!attachment);
      tab.title = title;
      tab.tabIndex = tabPath === activeTab ? 0 : -1;
      tab.draggable = true;
      const label = tab.querySelector('.note-tab-label');
      if (graph && !tab.querySelector('.note-tab-graph-icon')) tab.insertBefore(noteIcon('graph', 'note-tab-graph-icon'), label);
      if (!graph) tab.querySelector('.note-tab-graph-icon')?.remove();
      if (attachment?.kind === 'pdf' && !tab.querySelector('.note-tab-pdf-icon')) tab.insertBefore(noteIcon('pdf', 'note-tab-pdf-icon'), label);
      if (label.textContent !== title) label.textContent = title;
      const close = tab.querySelector('.note-tab-close');
      close.dataset.noteTabClose = tabPath;
      close.setAttribute('aria-label', tr('closeTab') + ' · ' + title);
      const current = tabsEl.children[index];
      if (current !== tab) tabsEl.insertBefore(tab, current || null);
    });
    existing.forEach((tab) => tab.remove());
    syncTabOpenFeedback();
    if (newTabButton) {
      const label = tr('newTab');
      newTabButton.dataset.uiTooltip = label;
      newTabButton.setAttribute('aria-label', label);
    }
    if (closeAllTabsButton) {
      const label = tr('closeAllTabs');
      closeAllTabsButton.disabled = !state.tabs.length;
      closeAllTabsButton.dataset.uiTooltip = label;
      closeAllTabsButton.setAttribute('aria-label', label);
    }
    const active = tabsEl.querySelector('.note-tab.active');
    if (active && state.renderedActiveTab !== activeTab) requestTabScroll(active, activeTab);
    state.renderedActiveTab = activeTab;
    playTabCloseMotion(motionPositions);
  }
  function remapTabs(source, destination) {
    state.tabs = Array.from(new Set(state.tabs.map((path) => isSpecialTab(path) ? path : mapPath(path, source, destination))));
    state.activeTab = isSpecialTab(state.activeTab) ? state.activeTab : mapPath(state.activeTab, source, destination);
    state.openingPath = mapPath(state.openingPath, source, destination);
    persistTabs();
    renderTabs();
  }
  function renderInlineTitle(path, force, surface = documentSurface) {
    const { titleShell, title } = surface;
    const titlePath = path || '';
    titleShell.hidden = !titlePath;
    title.dataset.notePath = titlePath;
    if (force || !titlePath || document.activeElement !== title) {
      title.value = titlePath ? noteTitle(titlePath) : '';
      title.classList.remove('is-invalid');
    }
  }
  async function commitInlineTitle(surface = documentSurface) {
    const title = surface.title, documentState = state.current;
    if (surface !== documentSurface || !documentState || title.dataset.notePath !== documentState.path) return true;
    if (state.titleRenamePromise) return state.titleRenamePromise;
    const source = documentState.path;
    const rawValue = title.value.trim().replace(/\.md$/i, '').trim();
    if (!rawValue) {
      title.classList.add('is-invalid');
      showToast(tr('titleRequired'), 'error');
      return false;
    }
    if (rawValue === noteTitle(source)) {
      renderInlineTitle(source, true, surface);
      return true;
    }
    const destination = joinPath(parentPath(source), rawValue + '.md');
    title.disabled = true;
    const operation = (async () => {
      const ok = await movePath(source, destination, true);
      if (ok) {
        if (surface === documentSurface && state.current === documentState) renderInlineTitle(documentState.path, true, surface);
        return true;
      }
      if (surface === documentSurface && state.current === documentState && documentState.path === source) {
        title.disabled = false;
        title.classList.add('is-invalid');
        showToast(state.lastMoveCode === 'exists' ? tr('duplicateTitle') : state.lastMoveError || tr('moveFailed'), 'error');
      }
      return false;
    })();
    state.titleRenamePromise = operation.finally(() => {
      state.titleRenamePromise = null;
      title.disabled = false;
    });
    return state.titleRenamePromise;
  }
  async function finishInlineTitle() {
    if (state.titleRenamePromise) return state.titleRenamePromise;
    if (documentSurface?.title === document.activeElement) return commitInlineTitle();
    return true;
  }
  async function openBlankTab(options) {
    const navigation = ++noteNavigationSequence;
    cancelNoteOpen();
    if (noteMovePromise) await waitForNoteMove();
    if (!(await finishInlineTitle()) || !(await flushCanvases()) || navigation !== noteNavigationSequence) return false;
    if (noteBrowser) noteBrowser.showDocument();
    const previous = state.current;
    if (previous && editorInputPending()) await whenEditorInputSettled();
    if (navigation !== noteNavigationSequence) return false;
    rememberEditorState(previous);
    if (previous && !(options && options.skipSave)) flushSave(previous);
    const tabPath = newBlankTabToken();
    state.tabs.push(tabPath);
    state.activeTab = tabPath;
    persistTabs();
    clearCurrent({ keepTabs: true, keepActiveTab: true, keepCache: true });
    if (!(options && options.noFocus)) requestAnimationFrame(() => tabsEl && tabsEl.querySelector('.note-tab.active')?.focus());
    return true;
  }
  async function activateTab(tabPath, options) {
    if (!isAttachmentTab(tabPath)) attachmentTabIntent++;
    if (noteMovePromise) tabPath = await waitForNoteMove(tabPath);
    if (!tabPath || !state.tabs.includes(tabPath)) return false;
    if (isGraphTab(tabPath)) return activateGraphTab(options);
    if (isAttachmentTab(tabPath)) return activateAttachmentTab(tabPath, options);
    if (isBlankTab(tabPath)) {
      const navigation = ++noteNavigationSequence;
      cancelNoteOpen();
      if (!(await finishInlineTitle()) || !(await flushCanvases()) || navigation !== noteNavigationSequence) return false;
      if (noteBrowser) noteBrowser.showDocument();
      const previous = state.current;
      if (previous && editorInputPending()) await whenEditorInputSettled();
      if (navigation !== noteNavigationSequence || !state.tabs.includes(tabPath)) return false;
      rememberEditorState(previous);
      if (previous && !(options && options.skipSave)) flushSave(previous);
      if (options?.closeFrom === state.activeTab) removeOpenTab(state.activeTab);
      state.activeTab = tabPath;
      persistTabs();
      clearCurrent({ keepTabs: true, keepActiveTab: true, keepCache: true });
      return true;
    }
    return openNote(tabPath, { reuseActiveTab: false, skipSave: !!options?.skipSave, noFocus: !!options?.noFocus,
      preserveNotebook: !!options?.preserveNotebook, closeFrom: options?.closeFrom });
  }

  function removeOpenTab(tabPath) {
    const index = state.tabs.indexOf(tabPath);
    if (index < 0) return;
    tabCloseMotionPending = true;
    state.tabs.splice(index, 1);
    dropParkedSurfaces(tabPath);
    if (state.openingPath === tabPath) cancelNoteOpen();
    attachmentTabs.delete(tabPath);
    noteDatabase?.clear(tabPath);
    if (isGraphTab(tabPath)) {
      noteGraphIntentSequence++; noteGraph?.deactivate({ clearCache: true }); backgroundTargetChanged(true);
    }
  }

  async function closeTab(tabPath, options) {
    if (noteMovePromise) tabPath = await waitForNoteMove(tabPath);
    if (!(await flushCanvases())) return false;
    if (!state.tabs.includes(tabPath)) return false;
    const attachment = attachmentTabs.get(tabPath);
    if (attachment?.kind === 'pdf' && !await flushPdfAnnotations(attachment)) return false;
    const cached = isSpecialTab(tabPath) ? null : state.documentCache.get(tabPath);
    if (!(options && options.skipSave) && cached && !(await flushSave(cached))) return false;
    if (noteDatabase && !(await noteDatabase.whenInputSettled(tabPath))) return false;
    // Saving can yield to another close or tab switch; use the current identity.
    const index = state.tabs.indexOf(tabPath);
    if (index < 0) return false;
    const active = state.activeTab === tabPath;
    const nextPath = state.tabs[index + 1] || state.tabs[index - 1] || '';
    const ownsViewer = isGraphTab(tabPath) || isAttachmentTab(tabPath);
    if (active && nextPath && !ownsViewer) {
      return activateTab(nextPath, { noFocus: !!options?.noFocus, closeFrom: tabPath });
    }
    removeOpenTab(tabPath);
    persistTabs();
    renderTabs();
    if (!active) return true;
    // Closing an attachment or graph releases its viewer, even if the next tab fails to open.
    if (nextPath) {
      clearCurrent({ keepTabs: true, keepCache: true });
      return activateTab(nextPath, { noFocus: !!options?.noFocus });
    }
    state.activeTab = '';
    clearCurrent({ keepTabs: true });
    return true;
  }
  async function closeAllTabs() {
    if (!state.tabs.length) return false;
    if (!await flushPdfAnnotations()) return false;
    const current = state.current;
    if (current && !(await flushSave(current))) return false;
    for (const path of state.tabs) {
      if (isSpecialTab(path)) continue;
      const cached = state.documentCache.get(path);
      if (cached && cached !== current && !(await flushSave(cached))) return false;
    }
    if (noteDatabase && !(await noteDatabase.whenInputSettled())) return false;
    tabCloseMotionPending = true;
    for (const path of state.tabs) noteDatabase?.clear(path);
    state.tabs = [];
    dropParkedSurfaces();
    attachmentTabs.clear();
    state.activeTab = '';
    noteGraphIntentSequence++; noteGraph?.deactivate({ clearCache: true });
    backgroundTargetChanged(true);
    persistTabs();
    clearCurrent({ keepTabs: true });
    return true;
  }
  function switchTab(offset) {
    if (!state.tabs.length) return;
    const index = Math.max(0, state.tabs.indexOf(state.tabs.includes(state.openingPath) ? state.openingPath : state.activeTab));
    const next = state.tabs[(index + offset + state.tabs.length) % state.tabs.length];
    if (next) activateTab(next, { userSelected: true });
  }
  function clearTreeRowIndex(host) {
    host.__noteTreeDispose?.(); host.__noteTreeDispose = null; host.__noteTreeRender = null; host.__noteFinishMotion = null;
    host.__noteWindow?.dispose(); host.__noteWindow = null;
    host.__noteMoreObserver?.disconnect(); host.__noteMoreObserver = null;
    const index = treeRowIndexes.get(host);
    index.rows.clear(); index.selectionPaths = new Set(); index.selectionKey = null;
  }
  function updateTreeSelection() {
    const tab = attachmentTabs.get(state.activeTab);
    const activePath = state.current?.path || (tab?.kind === 'pdf' ? tab.path : '');
    const key = JSON.stringify([activePath, state.openingPath, state.selectedFolder, state.notebookRoot]);
    if (treeRowIndexes.get(treeEl).selectionKey === key
        && (!notebookTreeEl || treeRowIndexes.get(notebookTreeEl).selectionKey === key)) return;
    const nextPaths = new Set([activePath, state.openingPath, state.selectedFolder]);
    if (state.notebookRoot !== null) nextPaths.add(state.notebookRoot);
    for (let path = parentPath(activePath); path; path = parentPath(path)) nextPaths.add(path);
    treeRowIndexes.forEach((index, host) => {
      if (index.selectionKey === key) return;
      const changedPaths = new Set([...index.selectionPaths, ...nextPaths]);
      changedPaths.forEach((path) => {
        const row = index.rows.get(path);
        if (!row) return;
        const entry = findEntry(path);
        const active = !!activePath && path === activePath;
        row.classList.toggle('active', active);
        if (active) { if (row.getAttribute('aria-current') !== 'page') row.setAttribute('aria-current', 'page'); }
        else if (row.hasAttribute('aria-current')) row.removeAttribute('aria-current');
        row.classList.toggle('opening', !active && !!state.openingPath && path === state.openingPath);
        row.classList.toggle('selected-folder', !!entry && entry.kind === 'folder' && path === state.selectedFolder);
        row.classList.toggle('active-ancestor', !!entry && entry.kind === 'folder' && !!activePath && activePath.startsWith(path + '/'));
        if (host === notebookTreeEl && row.parentElement?.classList.contains('note-notebook-root')) {
          row.classList.toggle('selected-notebook', path === state.notebookRoot);
        }
      });
      index.selectionPaths = nextPaths;
      index.selectionKey = key;
    });
  }
  function scheduleDocumentPrefetch() {
    clearTimeout(state.prefetchTimer);
    if (noteSystem?.read().prefetch === false || !noteWorkspaceVisible() || noteMovePromise) return;
    state.prefetchTimer = setTimeout(runDocumentPrefetch, 350);
  }
  function stopDocumentPrefetch() {
    cancelHoverLayout();
    prefetchEpoch += 1; clearTimeout(state.prefetchTimer); clearTimeout(hoverPrefetchTimer);
    state.prefetchTimer = 0; hoverPrefetchTimer = 0; hoverPrefetchPath = '';
  }
  let hoverLayout = null;
  function cancelHoverLayout() {
    const task = hoverLayout;
    if (!task) return;
    hoverLayout = null;
    clearTimeout(task.timer);
    if (task.idle != null) window.cancelIdleCallback?.(task.idle);
    if (task.surface && task.surface === preparingSurface) stopPreparingSurface();
  }
  function queueHoverLayout(path) {
    const task = hoverLayout = {};
    const current = () => hoverLayout === task && !noteOpenAttempt && !state.openingPath
      && noteWorkspaceVisible() && !noteMovePromise && !state.settingsOpen && !editorInputPending()
      && state.current?.path !== path && surfaceBudget().count >= 3 && noteSystem?.read().prefetch !== false;
    async function prepare() {
      try {
        if (!current() || parkedSurfaces.has(path) || preparingSurface) return;
        const pending = state.loadPromises.get(path);
        if (pending) await pending;
        const doc = state.documentCache.get(path);
        // Only speculate on inexpensive text. Interactive resources and
        // attachments must never be started by moving the pointer.
        if (!doc || !current() || preparingSurface || parkedSurfaces.has(path) || hasPendingEdits(doc)
            || doc.content.length > 64 * 1024 || /[!$`~]|\\(?:\(|\[)|<\w/.test(doc.content)) return;
        // Hover must not evict recently edited views or their undo histories.
        for (const [key, cached] of parkedSurfaces) {
          if (cached.speculative) dropParkedSurfaces(key);
        }
        if (parkedSurfaces.size >= surfaceBudget().count) return;
        const valid = () => current() && state.documentCache.get(path) === doc;
        const preparation = prepareDocumentSurface(documentForPresentation(doc), valid);
        task.surface = preparingSurface;
        const surface = await preparation;
        if (!surface || !valid() || preparingSurface !== surface) return;
        surface.previousSnapshot = surface.previousLayout = null;
        surface.speculative = true;
        surface.container.dataset.noteSurface = 'parked';
        if (parkDocumentSurface(surface, doc, '')) preparingSurface = null;
      } catch { /* A normal click retries using the regular open path. */ }
      finally { if (hoverLayout === task) cancelHoverLayout(); }
    }
    task.timer = setTimeout(() => {
      if (window.requestIdleCallback) task.idle = window.requestIdleCallback(prepare);
      else prepare();
    }, 250);
  }
  for (const type of ['beforeinput', 'compositionstart', 'keydown', 'wheel', 'pointerdown']) {
    root.addEventListener(type, cancelHoverLayout, { capture: true, passive: true });
  }
  root.addEventListener('scroll', event => {
    if (hoverLayout && !preparingSurface?.container.contains(event.target)) cancelHoverLayout();
  }, { capture: true, passive: true });
  function queueDocumentHoverPrefetch(path) {
    cancelHoverLayout();
    clearTimeout(hoverPrefetchTimer);
    hoverPrefetchPath = '';
    const entry = path && !isSpecialTab(path) && findEntry(path);
    if (entry?.kind !== 'note' || !noteWorkspaceVisible() || noteSystem?.read().prefetch === false
        || Number(entry.size || 0) > 512 * 1024) return;
    if (path !== state.current?.path && !parkedSurfaces.has(path) && surfaceBudget().count >= 3) queueHoverLayout(path);
    if (state.documentCache.has(path)) return;
    hoverPrefetchTimer = setTimeout(() => { hoverPrefetchPath = path; runDocumentPrefetch(); }, 150);
  }
  async function runDocumentPrefetch() {
    state.prefetchTimer = 0;
    if (noteSystem?.read().prefetch === false || prefetchRunning || !noteWorkspaceVisible() || editorInputPending() || noteMovePromise) return;
    const epoch = prefetchEpoch;
    const viewport = sidebarScroll.getBoundingClientRect();
    const paths = Array.from(treeEl.querySelectorAll('.note-tree-row')).filter((row) => {
      const rect = row.getBoundingClientRect(); return rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom;
    }).map((row) => row.dataset.notePath);
    const recentTabs = state.tabs.filter(path => !isSpecialTab(path) && recentFiles.has(path))
      .sort((left, right) => recentFiles.get(right) - recentFiles.get(left)).slice(0, 4);
    paths.unshift(hoverPrefetchPath, ...recentTabs);
    const candidates = Array.from(new Set(paths)).map(findEntry).filter((entry) => entry && entry.kind === 'note'
      && Number(entry.size || 0) <= 512 * 1024 && !state.documentCache.has(entry.path)).slice(0, 4);
    prefetchRunning = true;
    try {
      for (const entry of candidates) {
        if (epoch !== prefetchEpoch || !noteWorkspaceVisible() || editorInputPending()) break;
        if (state.documentCache.has(entry.path)) continue;
        try {
          const data = await fetchDocument(entry.path);
          if (epoch === prefetchEpoch && noteWorkspaceVisible() && !state.documentCache.has(entry.path)
              && findEntry(entry.path)?.modifiedNs === entry.modifiedNs) cacheDocument(makeDocument(data));
        } catch (error) {}
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    } finally { prefetchRunning = false; }
  }
  function rewriteEntryPaths(entry, source, destination) {
    if (entry.path === source) { entry.path = destination; entry.name = entry.kind === 'note' ? noteTitle(destination) : baseName(destination); }
    else if (entry.path.startsWith(source + '/')) entry.path = destination + entry.path.slice(source.length);
    if (entry.kind === 'folder') (entry.children || []).forEach((child) => rewriteEntryPaths(child, source, destination));
  }
  function remapCachedPaths(source, destination) { dropParkedSurfaces(source); dropReadingProjection(source); const remapped = new Map(); state.documentCache.forEach((documentState, cachedPath) => { let nextPath = cachedPath; if (cachedPath === source) nextPath = destination; else if (cachedPath.startsWith(source + '/')) nextPath = destination + cachedPath.slice(source.length); documentState.path = nextPath; remapped.set(nextPath, documentState); }); state.documentCache = remapped; }
  function optimisticMove(source, destination) {
    const folderPath = parentPath(destination);
    if (folderPath === source || folderPath.startsWith(source + '/')) return false;
    if (folderPath && !findEntry(folderPath)) return false;
    let extracted = null;
    function remove(entries) { for (let index = 0; index < entries.length; index += 1) { if (entries[index].path === source) { extracted = entries.splice(index, 1)[0]; return true; } if (entries[index].kind === 'folder' && remove(entries[index].children || [])) return true; } return false; }
    if (!remove(state.entries) || !extracted) return false;
    let target = state.entries;
    if (folderPath) { const folder = findEntry(folderPath); target = folder.children || (folder.children = []); }
    rewriteEntryPaths(extracted, source, destination); target.push(extracted); naturalSort(target); return true;
  }

  let inlineRenameSequence = 0, inlineRenameInput = null;
  const renameHost = () => state.renameTree === 'notebooks' ? notebookTreeEl : treeEl;
  async function beginInlineRename(path, host = treeEl) {
    const sequence = ++inlineRenameSequence;
    if (!(await finishInlineTitle()) || state.renamePath && !(await finishInlineRename())) return;
    if (editorInputPending()) await whenEditorInputSettled();
    if (sequence !== inlineRenameSequence || !noteWorkspaceVisible()) return;
    const entry = findEntry(path);
    if (!entry || !path || isNotebookContainer(path) || notebookVisibilityBusy && isNotebookRoot(path)) return;
    selectNotebook(notebookRootForPath(path));
    state.renameTree = host === notebookTreeEl ? 'notebooks' : 'files';
    state.renamePath = path; state.renameOriginal = entry.kind === 'note' ? noteTitle(path) : entry.name;
    state.renameDraft = state.renameOriginal; state.renameError = '';
    renderTree();
    // A windowed tree may need to mount the requested row before it can focus.
    host.__noteWindow?.scrollToKey(path);
  }
  function commitInlineRename(entry, input, cancel) {
    if (state.renameCommitPromise) return state.renameCommitPromise;
    if (!entry || state.renamePath !== entry.path || input !== inlineRenameInput || !renameHost()?.contains(input)) return Promise.resolve(!state.renamePath);
    if (!cancel && input.dataset.composing === '1') { input.dataset.commitAfterComposition = '1'; return Promise.resolve(false); }
    input.dataset.committing = '1'; const originalPath = entry.path; const value = input.value.trim(); state.renameDraft = value;
    const operation = (async () => {
      if (cancel || value === state.renameOriginal) { state.renamePath = ''; inlineRenameInput = null; state.renameDraft = null; state.renameError = ''; renderTree(); return true; }
      if (!value) { state.renameError = language() === 'en' ? 'A name is required' : '名称不能为空'; input.dataset.committing = ''; renderTree({ inlineRename: true }); return false; }
      const name = entry.kind === 'note' && !/\.md$/i.test(value) ? value + '.md' : value;
      const ok = await movePath(originalPath, joinPath(parentPath(originalPath), name), true);
      if (ok) { state.renamePath = ''; inlineRenameInput = null; state.renameDraft = null; state.renameError = ''; }
      else { state.renamePath = originalPath; state.renameError = state.lastMoveError || tr('moveFailed'); input.dataset.committing = ''; }
      renderTree({ inlineRename: true });
      return ok;
    })();
    state.renameCommitPromise = operation.finally(() => { state.renameCommitPromise = null; });
    return state.renameCommitPromise;
  }
  async function finishInlineRename() {
    if (!state.renamePath) return true;
    if (state.renameCommitPromise) { await state.renameCommitPromise; return !state.renamePath; }
    const entry = findEntry(state.renamePath);
    const input = inlineRenameInput;
    if (!entry || !input) return false;
    await commitInlineRename(entry, input, false);
    return !state.renamePath;
  }
  function renderTree(options) {
    if (!options?.inlineRename && state.renamePath && findEntry(state.renamePath) && renameHost()?.contains(document.activeElement) && document.activeElement.classList.contains('note-tree-rename')) {
      state.pendingTreeReorder = true; updateTreeSelection(); return;
    }
    if (!options?.entryIndexReady) rebuildEntryIndex();
    renderTreeInto(treeEl, visibleTreeEntries(), state.expanded, false);
    fileColorHost?.instance?.sync();
    state.treeRendered = true;
    state.renderedOrder = options?.orderSignature ?? treeOrderSignature(state.entries);
    state.pendingTreeReorder = false;
    updateNotebookRootLabel();
    if (!options?.keepNotebookTree) { state.notebookTreeDirty = true; renderNotebookTree(); }
    const parent = state.notebookRoot;
    if (parent !== null && !state.treePagination?.[parent]) loadDirectory(parent);
  }
  function renderNotebookTree() {
    renderNotebookSettings();
    if (!notebookTreeEl || !root.classList.contains('links-overlay-open') || effectiveSideMode() !== 'notebooks') return;
    const roots = visibleNotebookRoots();
    notebookTreeEl.hidden = !roots.length;
    if (state.notebookTreeDirty) {
      renderTreeInto(notebookTreeEl, roots, state.notebookExpanded, true);
      state.notebookTreeDirty = false;
    }
    if (!roots.length && !notebookEmptyHint) {
      notebookEmptyHint = document.createElement('div'); notebookEmptyHint.className = 'note-notebooks-empty';
      const hint = document.createElement('p'), button = document.createElement('button'); button.type = 'button';
      button.addEventListener('click', event => { event.stopPropagation(); setNoteSettingsOpen(true, { category: 'notebooks', trigger: button }); });
      notebookEmptyHint.append(hint, button); notebookTreeEl.after(notebookEmptyHint);
    }
    if (notebookEmptyHint) {
      notebookEmptyHint.hidden = !!roots.length;
      notebookEmptyHint.firstChild.textContent = notebookCopy('allHidden'); notebookEmptyHint.lastChild.textContent = notebookCopy('manage');
    }
    updateNotebookSelection(); updateNotebookExpandButton();
  }
  function renderTreeInto(treeEl, treeEntries, expandedPaths, notebookTree) {
    if (treeEl.__noteTreeRender) { treeEl.__noteTreeRender(treeEntries, expandedPaths); return; }
    clearTreeRowIndex(treeEl);
    const rowIndex = treeRowIndexes.get(treeEl);
    const motions = new Map(), moreRows = new Map();
    let orderedLevels = new Map(), visibleCount = 0;
    const getEntry = (path) => notebookTree && (path === '' || isNotebookRoot(path)) ? notebookRoots().find((entry) => entry.path === path) : findEntry(path);
    const isRenaming = entry => !!entry.path && state.renamePath === entry.path && state.renameTree === (notebookTree ? 'notebooks' : 'files');
    const reducedMotion = () => tabMotionPreference.matches;
    const folderLabel = (entry, expanded) => entry.path + ' · ' + tr(expanded ? 'collapseFolder' : 'expandFolder');
    const directChild = (wrapper, className) => Array.from(wrapper.children).find((child) => child.classList && child.classList.contains(className)) || null;
    const liveWrapper = (path) => rowIndex.rows.get(path)?.parentElement || null;

    function cancelMotion(shell) {
      const task = motions.get(shell);
      if (!task) return;
      if (task.frame) cancelAnimationFrame(task.frame);
      clearTimeout(task.timer); shell.removeEventListener('transitionend', task.onEnd);
      motions.delete(shell);
    }
    function removeTreeNode(node) {
      if (node.nodeType !== 1) { node.remove(); return; }
      for (const shell of motions.keys()) if (node === shell || node.contains(shell)) cancelMotion(shell);
      node.querySelectorAll('.note-tree-row').forEach((row) => {
        if (rowIndex.rows.get(row.dataset.notePath) === row) rowIndex.rows.delete(row.dataset.notePath);
      });
      rowIndex.selectionKey = null;
      node.remove();
    }
    function removeChildrenShell(shell) { cancelMotion(shell); removeTreeNode(shell); }
    function setShellExpanded(shell, expanded, animate, initial) {
      if (shell.__noteExpanded === expanded && !initial) return;
      cancelMotion(shell); shell.__noteExpanded = expanded;
      shell.inert = !expanded;
      shell.setAttribute('aria-hidden', String(!expanded));
      shell.classList.toggle('is-collapsing', !expanded);
      if (!animate || reducedMotion() || !noteWorkspaceVisible()) {
        shell.classList.toggle('is-open', expanded);
        if (!expanded) removeChildrenShell(shell);
        return;
      }
      const finish = () => {
        if (motions.get(shell) !== task) return;
        cancelMotion(shell);
        shell.classList.toggle('is-open', shell.__noteExpanded);
        if (!shell.__noteExpanded) removeChildrenShell(shell);
      };
      const task = { frame: 0, timer: 0, finish, onEnd(event) {
        if (event.target !== shell || event.propertyName !== 'grid-template-rows' || task.frame) return;
        // An already queued end event from the previous direction cannot finish
        // the current transition. The timeout also covers older CSS engines.
        if ((shell.getAnimations?.() || []).some(animation => animation.transitionProperty === 'grid-template-rows' && animation.playState === 'running')) return;
        finish();
      } };
      motions.set(shell, task); shell.addEventListener('transitionend', task.onEnd);
      const apply = () => {
        task.frame = 0;
        if (!shell.isConnected) { cancelMotion(shell); return; }
        shell.classList.toggle('is-open', expanded);
        task.timer = window.setTimeout(finish, TREE_MOTION_MS + 60);
      };
      if (initial) {
        // Only newly attached shells need an initial collapsed layout. Reversals
        // use the current CSS transition without another forced measurement.
        void shell.offsetHeight;
        task.frame = requestAnimationFrame(apply);
      } else apply();
    }

    function createChildrenShell(entry, depth, wrapper, animate) {
      if (!entry.children?.length && !state.treePagination?.[entry.path]?.hasMore) return null;
      const shell = document.createElement('div'); shell.className = 'note-tree-children-shell';
      const children = document.createElement('div'); children.className = 'note-tree-children';
      shell.appendChild(children); wrapper.appendChild(shell);
      renderLevel(entry.children || [], depth + 1, children, false, entry.path);
      setShellExpanded(shell, true, animate, true);
      return shell;
    }

    function syncChildren(entry, depth, wrapper, flat, animate) {
      const shell = directChild(wrapper, 'note-tree-children-shell');
      if (flat || entry.kind !== 'folder') { if (shell) removeChildrenShell(shell); return; }
      if (expandedPaths.has(entry.path)) {
        if (shell) {
          renderLevel(entry.children || [], depth + 1, shell.firstChild, false, entry.path);
          setShellExpanded(shell, true, animate);
        } else createChildrenShell(entry, depth, wrapper, animate);
      } else if (shell) setShellExpanded(shell, false, animate);
    }
    function syncRow(entry, depth, wrapper) {
      const row = directChild(wrapper, 'note-tree-row');
      const set = (name, value) => { if (row.getAttribute(name) !== value) row.setAttribute(name, value); };
      const depthValue = String(depth);
      for (const element of [wrapper, row]) if (element.style.getPropertyValue('--note-depth') !== depthValue) element.style.setProperty('--note-depth', depthValue);
      const draggable = !notebookTree && state.renamePath !== entry.path;
      if (row.draggable !== draggable) row.draggable = draggable;
      if (row.title !== entry.path) row.title = entry.path;
      const expanded = expandedPaths.has(entry.path);
      if (entry.kind === 'folder') set('aria-expanded', String(expanded));
      set('aria-label', entry.kind === 'folder' ? folderLabel(entry, expanded) : entry.path);
      const label = row.querySelector('.note-tree-label');
      if (!wrapper.__noteRenaming && label.textContent !== entry.name) label.textContent = entry.name;
      const icon = row.querySelector('.note-notebook-icon');
      const color = state.notebookColors[entry.path] || 'gray';
      if (icon && icon.dataset.color !== color) icon.dataset.color = color;
      if (!notebookTree) fileColorHost?.instance?.decorate(row, entry.path);
      if (rowIndex.rows.get(entry.path) !== row) { rowIndex.rows.set(entry.path, row); rowIndex.selectionKey = null; }
    }
    function ordered(entries, depth) {
      if (notebookTree && depth === 0) return entries;
      if (!orderedLevels.has(entries)) orderedLevels.set(entries, sortedTreeEntries(entries));
      return orderedLevels.get(entries);
    }
    function syncLevel(host, children) {
      const kept = new Set(children);
      for (const child of Array.from(host.childNodes)) if (!kept.has(child)) removeTreeNode(child);
      const focusIndex = children.findIndex(child => child.contains(document.activeElement));
      if (!host.moveBefore && focusIndex >= 0) {
        // Keep the focused row attached in older WebView2 when its siblings move.
        let anchor = null;
        for (let i = children.length - 1; i > focusIndex; i--) {
          const child = children[i];
          if (child.parentNode !== host || child.nextSibling !== anchor) host.insertBefore(child, anchor);
          anchor = child;
        }
        anchor = children[focusIndex];
        if (anchor.parentNode !== host) host.appendChild(anchor);
        for (let i = focusIndex - 1; i >= 0; i--) {
          const child = children[i];
          if (child.parentNode !== host || child.nextSibling !== anchor) host.insertBefore(child, anchor);
          anchor = child;
        }
        return;
      }
      let next = host.firstChild;
      for (const child of children) {
        if (child === next) next = next.nextSibling;
        else if (host.moveBefore && child.parentNode === host) host.moveBefore(child, next);
        else host.insertBefore(child, next);
      }
    }
    function descendantCount(entry) {
      let count = state.treePagination?.[entry.path]?.hasMore ? 1 : 0;
      for (const child of entry.children || []) {
        count++;
        if (child.kind === 'folder' && expandedPaths.has(child.path)) count += descendantCount(child);
        if (count > 200) break;
      }
      return count;
    }
    function setFolderExpanded(path, expanded) {
      const entry = getEntry(path); const wrapper = liveWrapper(path);
      if (!entry || entry.kind !== 'folder' || !wrapper) return;
      const row = directChild(wrapper, 'note-tree-row');
      if (!row) return;
      const descendants = descendantCount(entry);
      if (expanded) expandedPaths.add(path); else expandedPaths.delete(path);
      if (expanded && !state.treePagination?.[path]) loadDirectory(path);
      if (notebookTree) { queueNotebookSettings({ ui: notebookUi() }); updateNotebookExpandButton(); } else { persistExpanded(); updateExpandAllButton(); }
      if (treeEl.__noteWindow || expanded && visibleCount + descendants > 200) renderView(treeEntries, expandedPaths);
      else {
        visibleCount += expanded ? descendants : -descendants;
        syncRow(entry, Number(wrapper.style.getPropertyValue('--note-depth')) || 0, wrapper);
        syncChildren(entry, Number(wrapper.style.getPropertyValue('--note-depth')) || 0, wrapper, false, true);
      }
      updateTreeSelection();
    }

    function reusableWrapper(wrapper, entry) {
      const renaming = isRenaming(entry);
      return !!wrapper && wrapper.__noteKind === entry.kind && wrapper.__noteNotebook === !!entry.notebook
        && wrapper.__noteRenaming === renaming && wrapper.__noteRenameError === (renaming ? state.renameError : '');
    }
    function createEntryWrapper(entry, depth, flat) {
      const renaming = isRenaming(entry);
      // Reused rows retain only their identity, never an old directory snapshot.
      const rowPath = entry.path, notebookEntry = !!entry.notebook;
      const wrapper = document.createElement('div'); wrapper.className = 'note-tree-entry'; wrapper.dataset.path = entry.path; wrapper.style.setProperty('--note-depth', depth);
      wrapper.__noteKind = entry.kind; wrapper.__noteNotebook = !!entry.notebook;
      wrapper.__noteRenaming = renaming; wrapper.__noteRenameError = renaming ? state.renameError : '';
      if (entry.notebook) wrapper.classList.add('note-notebook-root');
      const row = document.createElement('button'); row.type = 'button'; row.className = 'note-tree-row'; row.style.setProperty('--note-depth', depth); row.draggable = !notebookTree && state.renamePath !== entry.path; row.dataset.notePath = entry.path;
      rowIndex.rows.set(entry.path, row); rowIndex.selectionKey = null;
      row.title = entry.path; row.setAttribute('aria-label', entry.path);
      const toggle = document.createElement('span'); toggle.className = 'note-tree-toggle'; toggle.setAttribute('aria-hidden', 'true');
      if (entry.kind === 'folder') { const expanded = expandedPaths.has(entry.path); row.setAttribute('aria-expanded', expanded ? 'true' : 'false'); row.setAttribute('aria-label', folderLabel(entry, expanded)); }
      const label = document.createElement('span'); label.className = 'note-tree-label';
      if (renaming) {
        const input = document.createElement('input'); input.className = 'note-tree-rename'; input.value = state.renameDraft === null ? state.renameOriginal : state.renameDraft; input.setAttribute('aria-label', tr('rename')); label.appendChild(input);
        inlineRenameInput = input;
        input.addEventListener('click', (event) => event.stopPropagation());
        input.addEventListener('input', () => { if (state.renamePath === rowPath && renameHost() === treeEl) state.renameDraft = input.value; });
        input.addEventListener('compositionstart', () => { input.dataset.composing = '1'; });
        input.addEventListener('compositionend', () => {
          delete input.dataset.composing;
          if (input.dataset.commitAfterComposition === '1') { delete input.dataset.commitAfterComposition; requestAnimationFrame(() => commitInlineRename(getEntry(rowPath), input, false)); }
        });
        input.addEventListener('keydown', (event) => { event.stopPropagation(); if (event.isComposing || event.keyCode === 229 || input.dataset.composing === '1') return; if (event.key === 'Enter') { event.preventDefault(); commitInlineRename(getEntry(rowPath), input, false); } else if (event.key === 'Escape') { event.preventDefault(); commitInlineRename(getEntry(rowPath), input, true); } });
        input.addEventListener('blur', () => commitInlineRename(getEntry(rowPath), input, false));
        requestAnimationFrame(() => { if (input.isConnected && isRenaming(getEntry(rowPath) || {})) { input.focus(); input.select(); } });
      } else label.textContent = entry.name;
      row.append(toggle, entry.notebook ? notebookIcon(entry.path) : treeIcon(entry.kind), label);
      if (!notebookTree) fileColorHost?.instance?.decorate(row, entry.path);
      async function activateRow(expansion, newTab = false) {
        const clickedPath = rowPath;
        const entry = getEntry(clickedPath);
        if (entry?.kind === 'note') {
          closeContextMenu();
          return openNote(entry.path, { reuseActiveTab: !newTab, finishTreeRename: true });
        }
        if (!(await finishInlineTitle())) return;
        if (state.renamePath && !(await finishInlineRename())) return;
        if (editorInputPending()) await whenEditorInputSettled();
        closeContextMenu(); const liveEntry = getEntry(clickedPath); if (!liveEntry) return;
        if (notebookTree) selectNotebook(liveEntry.notebook ? liveEntry.path : notebookRootForPath(liveEntry.path), { rootTarget: !!liveEntry.notebook });
        state.rootTargeted = !!liveEntry.notebook; state.selectedPath = liveEntry.path;
        if (liveEntry.kind === 'folder') {
          state.selectedFolder = liveEntry.path;
          if (!liveEntry.notebook || expansion !== null) {
            const expanded = typeof expansion === 'boolean' ? expansion : !expandedPaths.has(liveEntry.path);
            if (expanded !== expandedPaths.has(liveEntry.path)) setFolderExpanded(liveEntry.path, expanded);
          }
          if (notebookTree && !liveEntry.notebook && expandTreePath(liveEntry.path, false)) renderTree({ keepNotebookTree: true });
          updateTreeSelection();
        }
      }
      row.addEventListener('click', (event) => activateRow(notebookEntry && !toggle.contains(event.target) ? null : undefined,
        !notebookTree && event.button === 0 && event.ctrlKey));
      if (entry.notebook && entry.path) label.addEventListener('dblclick', async (event) => {
        if (event.target.closest('input')) return;
        event.preventDefault(); event.stopPropagation();
        if (!(await finishInlineTitle()) || state.renamePath && !(await finishInlineRename())) return;
        if (editorInputPending()) await whenEditorInputSettled();
        if (state.active && effectiveSideMode() === 'notebooks' && root.classList.contains('links-overlay-open') && findEntry(rowPath)?.kind === 'folder') beginInlineRename(rowPath, treeEl);
      });
      if (entry.notebook) row.addEventListener('keydown', (event) => {
        if (event.target !== row || event.isComposing || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) return;
        event.preventDefault(); event.stopPropagation(); activateRow(event.key === 'ArrowRight');
      });
      if (entry.kind === 'note') {
        row.addEventListener('pointerenter', () => queueDocumentHoverPrefetch(rowPath));
        row.addEventListener('pointerleave', () => queueDocumentHoverPrefetch(''));
      }
      row.addEventListener('contextmenu', (event) => { event.preventDefault(); event.stopPropagation(); const liveEntry = getEntry(rowPath); if (!liveEntry) return; if (notebookEntry) { openNotebookContext(liveEntry, event.clientX, event.clientY); return; } if (notebookTree) selectNotebook(notebookRootForPath(rowPath)); state.rootTargeted = false; state.selectedPath = rowPath; state.selectedFolder = liveEntry.kind === 'folder' ? rowPath : parentPath(rowPath); updateTreeSelection(); openContextMenu(liveEntry, event.clientX, event.clientY, { fileTree: !notebookTree, renameHost: treeEl }); });
      row.addEventListener('dragstart', (event) => {
        if (notebookTree || !row.draggable || !noteWorkspaceVisible() || noteMovePromise || notebookDropRunning) { event.preventDefault(); return; }
        clearNoteTreeDrag(); state.draggedPath = rowPath; noteTreeDragRow = row; row.classList.add('dragging');
        event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-relatum-note-path', rowPath);
      });
      row.addEventListener('dragend', clearNoteTreeDrag);
      row.addEventListener('dragover', (event) => {
        if (notebookTree) {
          if (!notebookEntry || !notebookDropSource(rowPath)) return;
          event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; row.classList.add('note-drop-target'); return;
        }
        const external = !state.draggedPath && Array.from(event.dataTransfer && event.dataTransfer.items || []).some((item) => item.kind === 'file');
        if (!state.draggedPath && !external) return;
        event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = external ? 'copy' : 'move'; row.classList.add('note-drop-target');
      });
      row.addEventListener('dragleave', (event) => { if (!row.contains(event.relatedTarget)) row.classList.remove('note-drop-target'); });
      row.addEventListener('drop', (event) => {
        if (notebookTree) {
          const source = notebookEntry ? notebookDropSource(rowPath) : '';
          if (!source) return;
          event.preventDefault(); event.stopPropagation(); clearNoteTreeDrag(); moveEntryToNotebook(source, rowPath); return;
        }
        event.preventDefault(); event.stopPropagation(); row.classList.remove('note-drop-target');
        const liveEntry = getEntry(rowPath); if (!liveEntry) return;
        const destination = liveEntry.kind === 'folder' ? rowPath : parentPath(rowPath);
        if (state.draggedPath) moveEntry(state.draggedPath, destination); else importDataTransfer(event.dataTransfer, destination);
      });
      wrapper.appendChild(row);
      if (renaming && state.renameError) { const error = document.createElement('small'); error.className = 'note-tree-inline-error'; error.textContent = state.renameError; wrapper.appendChild(error); }
      syncChildren(entry, depth, wrapper, flat, false);
      return wrapper;
    }
    function renderLevel(entries, depth, host, flat, parent) {
      const next = ordered(entries, depth).map(entry => {
        if (entry.kind === 'more') return moreRow(entry.moreParent, depth);
        const previous = liveWrapper(entry.path);
        if (!reusableWrapper(previous, entry)) return createEntryWrapper(entry, depth, flat);
        syncRow(entry, depth, previous); syncChildren(entry, depth, previous, flat, true);
        return previous;
      });
      if (parent !== undefined && state.treePagination?.[parent]?.hasMore) next.push(moreRow(parent, depth));
      syncLevel(host, next);
    }
    function moreRow(parent, depth) {
      const previous = moreRows.get(parent);
      if (previous) {
        const label = language() === 'en' ? 'Load more' : '加载更多';
        if (previous.textContent !== label) previous.textContent = label;
        if (previous.style.getPropertyValue('--note-depth') !== String(depth)) previous.style.setProperty('--note-depth', depth);
        treeEl.__noteMoreObserver?.observe(previous); return previous;
      }
      const button = document.createElement('button'); button.type = 'button'; button.className = 'note-tree-more';
      button.textContent = language() === 'en' ? 'Load more' : '加载更多'; button.dataset.noteMore = parent; button.style.setProperty('--note-depth', depth);
      button.addEventListener('click', () => loadDirectory(parent));
      if (!treeEl.__noteMoreObserver && typeof IntersectionObserver === 'function') treeEl.__noteMoreObserver = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting && entry.target.isConnected) loadDirectory(entry.target.dataset.noteMore);
      }, { root: notebookTree ? treeEl : sidebarScroll, rootMargin: '150px' });
      moreRows.set(parent, button); treeEl.__noteMoreObserver?.observe(button); return button;
    }
    function renderView(entries, paths) {
      treeEntries = entries; expandedPaths = paths; orderedLevels = new Map();
      treeEl.__noteMoreObserver?.disconnect();
      const flatRows = [];
      function flattenVisible(entries, depth, parent) {
        ordered(entries, depth).forEach(entry => {
          flatRows.push({ entry, depth });
          if (entry.kind === 'folder' && expandedPaths.has(entry.path)) flattenVisible(entry.children || [], depth + 1, entry.path);
        });
        if (state.treePagination?.[parent]?.hasMore) flatRows.push({ entry: { kind: 'more', path: 'relatum:more:' + parent, moreParent: parent }, depth });
      }
      flattenVisible(treeEntries, 0, notebookTree ? null : state.notebookRoot || '');
      visibleCount = flatRows.length;
      if (flatRows.length > 200 && window.RelatumWindowedList) {
        if (!treeEl.__noteWindow) treeEl.__noteWindow = window.RelatumWindowedList.create({ host: treeEl, scroller: notebookTree ? treeEl : sidebarScroll,
          estimate: 31, reuseRows: (wrapper, item) => item.entry.kind === 'more' || reusableWrapper(wrapper, item.entry),
          key: item => item.entry.path, render: item => {
            if (item.entry.kind === 'more') return moreRow(item.entry.moreParent, item.depth);
            const previous = liveWrapper(item.entry.path);
            if (reusableWrapper(previous, item.entry)) {
              syncChildren(item.entry, item.depth, previous, true, false); return previous;
            }
            return createEntryWrapper(item.entry, item.depth, true);
          }, update(wrapper, item) {
            if (wrapper.__noteItem === item) return;
            wrapper.__noteItem = item;
            if (item.entry.kind === 'more') { moreRows.set(item.entry.moreParent, wrapper); moreRow(item.entry.moreParent, item.depth); return; }
            syncRow(item.entry, item.depth, wrapper);
          }, onMount() {
            for (const [path, row] of rowIndex.rows) if (!row.isConnected) { rowIndex.rows.delete(path); rowIndex.selectionKey = null; }
            updateTreeSelection();
          } });
        treeEl.__noteWindow.setItems(flatRows);
      } else {
        treeEl.__noteWindow?.dispose(); treeEl.__noteWindow = null;
        renderLevel(treeEntries, 0, treeEl, false, notebookTree ? undefined : state.notebookRoot || '');
        if (!treeEntries.length && (notebookTree || state.notebookRoot !== null) && !treeEl.childNodes.length) {
          const message = document.createElement('p'); message.className = 'note-tree-empty';
          message.textContent = state.indexState?.incomplete ? tr('readFailed') : tr('emptyTree'); treeEl.appendChild(message);
        }
      }
      for (const [parent, row] of moreRows) if (!row.isConnected) moreRows.delete(parent);
      updateTreeSelection(); if (!notebookTree) updateExpandAllButton();
    }
    treeEl.__noteTreeRender = renderView;
    treeEl.__noteFinishMotion = () => { for (const task of Array.from(motions.values())) task.finish(); };
    treeEl.__noteTreeDispose = () => { for (const shell of motions.keys()) cancelMotion(shell); moreRows.clear(); orderedLevels.clear(); };
    renderView(treeEntries, expandedPaths);
  }
  function samePathList(left, right) {
    return left.length === right.length && left.every((path, index) => path === right[index]);
  }
  function removeTreeEntry(entries, targetPath) {
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (entry.path === targetPath) { entries.splice(index, 1); return true; }
      if (entry.kind === 'folder' && removeTreeEntry(entry.children || [], targetPath)) return true;
    }
    return false;
  }
  async function reconcileExternalTree(previousTabs) {
    const oldTabs = Array.isArray(previousTabs) ? previousTabs : state.tabs.slice();
    const oldActivePath = state.activeTab || (state.current && state.current.path) || '';
    const oldActiveIndex = Math.max(0, oldTabs.indexOf(oldActivePath));
    const isLiveTab = (path) => isSpecialTab(path) || !!findEntry(path);
    const nextTabs = state.tabs.filter(isLiveTab);
    const currentMissing = !!state.current && !findEntry(state.current.path);
    const openingMissing = !!state.openingPath && !findEntry(state.openingPath);

    Array.from(state.documentCache.keys()).forEach((path) => {
      if (!findEntry(path)) { state.documentCache.delete(path); dropParkedSurfaces(path); dropReadingProjection(path); }
    });
    state.tabs = nextTabs;

    if (openingMissing) {
      cancelNoteOpen();
      state.openSeq += 1;
      state.openingPath = '';
      setDocumentSwitchPending(false);
    }
    if (!currentMissing) {
      if (state.current && !state.tabs.includes(state.current.path)) {
        state.tabs.splice(Math.min(oldActiveIndex, state.tabs.length), 0, state.current.path);
      }
      if (!state.tabs.includes(state.activeTab)) state.activeTab = state.current && state.current.path || state.tabs[0] || '';
      if (!samePathList(oldTabs, state.tabs) || openingMissing) {
        persistTabs();
        renderTabs();
        updateTreeSelection();
      }
      return false;
    }

    const removedDocument = state.current;
    clearTimeout(state.saveTimer);
    clearTimeout(state.retryTimer);
    if (removedDocument) removedDocument.persistedGeneration = removedDocument.editGeneration;
    const stillOpen = path => nextTabs.includes(path);
    const after = oldTabs.slice(oldActiveIndex + 1).find(stillOpen);
    const before = oldTabs.slice(0, oldActiveIndex).reverse().find(stillOpen);
    const nextPath = after || before || state.tabs[0] || '';
    state.activeTab = nextPath;
    closeContextMenu();
    clearCurrent({ keepTabs: true, keepActiveTab: !!nextPath });
    if (nextPath) await activateTab(nextPath, { skipSave: true, noFocus: true, preserveNotebook: true });
    return true;
  }
  async function refreshTree(announce, options) {
    if (noteMovePromise) return false;
    const seq = ++state.refreshSeq; if (!state.initialized) treeEl.textContent = tr('loading');
    // A paged tree snapshot may omit paths that were not pinned when it
    // was requested. Never reconcile such a snapshot against a newer open.
    const openSeq = state.openSeq;
    const current = () => seq === state.refreshSeq && !noteMovePromise
      && (options?.externalSeq === undefined || options.externalSeq === state.externalSeq
        && openSeq === state.openSeq && !noteOpenAttempt && noteWorkspaceVisible());
    const activeHtml = attachmentTabs.get(state.activeTab);
    const htmlOwnerWasPresent = activeHtml && !!findEntry(activeHtml.path);
    try {
      indexActivity(noteWorkspaceVisible());
      let result;
      let indexChanged = false;
      let graphRetired = false;
      let sectionChanges;
      const reconcile = state.initialized && !options?.background && options?.reconcile !== false && noteWorkspaceVisible();
      if (state.indexGeneration !== undefined && directoryPageVersion === directoryOrderVersion && !options?.reset && !reconcile) {
        const delta = await request('/api/note-changes?since=' + state.indexGeneration
          + (fileColorHost?.instance ? '&fileColors=1' : '')); if (!current()) return false;
        fileColorHost?.instance?.sync(delta.fileColorGeneration);
        if (delta.fileColorWarning && delta.fileColorWarning !== fileColorWarning && fileColorHost?.instance) showToast(delta.fileColorWarning, 'error');
        fileColorWarning = delta.fileColorWarning || '';
        indexChanged = delta.changes?.length > 0 || state.indexState?.phase !== delta.index?.phase;
        state.indexState = delta.index;
        if (!delta.reset && !delta.hasMore) {
          if (!delta.changes.length && !announce) {
            if (indexChanged) { noteBrowser?.invalidate(); sectionEmbedHost.invalidate([]); }
            state.externalSyncUnchanged = Math.min(EXTERNAL_SYNC_DELAYS.length - 1, state.externalSyncUnchanged + 1); return true;
          }
          sectionChanges = delta.changes.map(change => change.path);
          for (const change of delta.changes) {
            if (change.removed) {
              if (change.path === '' || isNotebookRoot(change.path)) { updateNoteGraphSession(change.path); graphRetired = true; }
              if (change.path === '') state.entries = []; else removeTreeEntry(state.entries, change.path);
              for (const path of state.entryIndex.keys()) if (path === change.path || path.startsWith(change.path + '/')) state.entryIndex.delete(path);
              let changed = false;
              for (const path of recentFiles.keys()) if (path === change.path || path.startsWith(change.path + '/')) { recentFiles.delete(path); changed = true; }
              if (changed) persistRecent();
            } else mergeTreeItem(change.item);
          }
          result = { entries: state.entries, generation: delta.cursor, index: delta.index };
        }
      }
      if (!result) {
        result = await requestTreeView(treeView(), reconcile);
        if (!current()) return false;
        if (!state.treeRendered && !result.entries?.length && (result.index?.phase === 'scanning' || result.index?.total > 0) && noteWorkspaceVisible()) {
          await new Promise(resolve => setTimeout(resolve, 60)); return refreshTree(announce, options);
        }
      }
      state.indexGeneration = result.generation; state.indexState = result.index;
      const pageEdgesChanged = applyTreePagination(result.pagination);
      const entries = Array.isArray(result.entries) ? result.entries : [];
      const flat = flattenEntries(entries, []);
      const signature = JSON.stringify(flat.map((entry) => [entry.path, entry.modifiedNs, entry.size, entry.revision]));
      const browserChanged = signature !== state.treeMetadataSignature;
      if (sectionChanges?.length || !sectionChanges && browserChanged) sectionEmbedHost.invalidate(sectionChanges);
      if (signature !== state.treeMetadataSignature) { state.externalSyncUnchanged = 0; state.treeMetadataSignature = signature; }
      else if (options && options.background) state.externalSyncUnchanged = Math.min(EXTERNAL_SYNC_DELAYS.length - 1, state.externalSyncUnchanged + 1);
      const structureChanged = !state.treeRendered || !sameTreeStructure(state.entries, entries);
      const orderSignature = treeOrderSignature(entries);
      const orderChanged = state.renderedOrder !== orderSignature;
      const previousTabs = state.tabs.slice();
      // Always refresh metadata for cache validation; unchanged rows retain focus,
      // inline rename drafts and any folder transition already in progress.
      const previousNotebookRoots = notebookRoots().map(entry => entry.path);
      state.entries = entries;
      rebuildEntryIndex(flat);
      if (htmlOwnerWasPresent && attachmentTabs.get(state.activeTab) === activeHtml && !findEntry(activeHtml.path)) {
        releaseAttachmentTab(); syncAttachmentTab();
      }
      if (!state.notebookSettingsLoaded) restoreNotebookSettings(result.notebookSettings);
      const previousNotebookRoot = state.notebookRoot;
      const notebookMissing = reconcileNotebooks();
      const liveRoots = new Set(notebookRoots().map(entry => entry.path));
      previousNotebookRoots.forEach(path => { if (path && !liveRoots.has(path)) updateNoteGraphSession(path); });
      if (browserChanged || indexChanged) { noteBrowser?.invalidate(); noteGraph?.checkExternalChanges(); }
      state.documentCache.forEach((documentState, path) => {
        if (state.current === documentState) return;
        const entry = findEntry(path);
        if (!entry || !hasPendingEdits(documentState) && documentState.treeModifiedNs
            && (documentState.treeModifiedNs !== entry.modifiedNs || documentState.treeSize !== entry.size)) {
          state.documentCache.delete(path);
          dropParkedSurfaces(path);
          dropReadingProjection(path);
        }
      });
      const folders = new Set(flat.filter((entry) => entry.kind === 'folder').map((entry) => entry.path));
      state.expanded.forEach((path) => { if (!folders.has(path)) state.expanded.delete(path); });
      if (state.selectedFolder && !folders.has(state.selectedFolder)) state.selectedFolder = '';
      if (state.selectedPath && !state.entryIndex.has(state.selectedPath)) state.selectedPath = '';
      if (structureChanged || orderChanged || pageEdgesChanged || previousNotebookRoot !== state.notebookRoot) {
        if (state.renamePath && !structureChanged) state.pendingTreeReorder = true;
        else renderTree({ entryIndexReady: true, orderSignature });
      }
      await reconcileExternalTree(previousTabs);
      if (notebookMissing) selectNotebook('', { rootTarget: true });
      if (graphRetired && graphContentActive()) await resumeNoteGraph();
      if (structureChanged) scheduleDocumentPrefetch();
      if (announce) showToast(tr('refreshed'));
      return true;
    }
    catch (error) {
      if (!current()) return false;
      if (seq === state.refreshSeq && !state.treeRendered) treeEl.textContent = error.message || tr('readFailed');
      if (!(options && options.silentErrors)) showToast(error.message || tr('readFailed'), 'error');
      return false;
    }
  }

  function renderLinks() {
    const outgoing = state.current && Array.isArray(state.current.outgoing) ? state.current.outgoing : [];
    const backlinks = state.current && Array.isArray(state.current.backlinks) ? state.current.backlinks : [];
    outgoingCountEl.textContent = String(outgoing.length); backlinksCountEl.textContent = String(backlinks.length);
    function list(target, items, kind) {
      const fragment = document.createDocumentFragment();
      items.forEach((item) => { const button = document.createElement('button'); button.type = 'button'; button.className = 'note-link-card'; if (kind === 'outgoing') button.dataset.state = item.state || ''; const title = document.createElement('strong'); title.textContent = item.label || noteTitle(item.path || item.rawTarget); const meta = document.createElement('span'); meta.textContent = kind === 'backlink' ? item.path + (item.line ? ' · L' + item.line : '') : item.state === 'ambiguous' ? tr('ambiguous') : item.state !== 'resolved' ? tr('missing') : item.path; const excerpt = document.createElement('small'); excerpt.textContent = item.excerpt || ''; button.append(title, meta, excerpt); if (item.path) button.addEventListener('click', () => openNote(item.path)); else if (item.state === 'missing') button.addEventListener('click', () => openWikiFromEditor(item.rawTarget)); else button.disabled = true; fragment.appendChild(button); });
      if (!items.length) { const message = document.createElement('p'); message.className = 'note-link-empty'; message.textContent = kind === 'outgoing' ? tr('noOutgoing') : tr('noBacklinks'); fragment.appendChild(message); }
      target.replaceChildren(fragment);
    }
    list(outgoingEl, outgoing, 'outgoing'); list(backlinksEl, backlinks, 'backlink');
  }
  async function ensureLinks() {
    if (!state.current || !noteWorkspaceVisible()) return false;
    const documentState = state.current; const path = documentState.path; const revision = documentState.revision;
    documentState.linksRefreshNeeded = true;
    const seq = ++state.linksSeq;
    try {
      const result = await request('/api/note-links?path=' + encodeURIComponent(path));
      if (seq !== state.linksSeq || !noteWorkspaceVisible() || state.current !== documentState || documentState.path !== path) return false;
      documentState.outgoing = result.outgoing || []; documentState.backlinks = result.backlinks || [];
      if (documentState.revision === revision && result.revision === revision) documentState.linksRefreshNeeded = false;
      else scheduleLinksRefresh(documentState);
      renderLinks(); return true;
    } catch (error) { return false; }
  }
  function cancelLinksRefresh() {
    clearTimeout(state.linksRefreshTimer);
    state.linksRefreshTimer = 0;
  }
  function linksRefreshVisible(documentState) {
    return !!documentState && state.current === documentState && noteWorkspaceVisible()
      && !state.linksRefreshSuspended && !state.openingPath && !noteMovePromise
      && state.sideMode === 'links' && root.classList.contains('links-overlay-open');
  }
  function scheduleLinksRefresh(documentState) {
    cancelLinksRefresh();
    if (documentState) documentState.linksRefreshNeeded = true;
    if (!linksRefreshVisible(documentState)) return;
    const timer = setTimeout(() => {
      if (state.linksRefreshTimer !== timer) return;
      state.linksRefreshTimer = 0;
      if (documentState.linksRefreshNeeded && linksRefreshVisible(documentState)) ensureLinks();
    }, 500);
    state.linksRefreshTimer = timer;
  }
  function resumeLinksRefresh() {
    if (state.current?.linksRefreshNeeded) scheduleLinksRefresh(state.current);
  }
  function normalizedWikiTarget(value) { const target = String(value || '').split('|', 1)[0].trim(); const marks = [target.indexOf('#'), target.indexOf('^')].filter((index) => index >= 0); return (marks.length ? target.slice(0, Math.min.apply(Math, marks)) : target).replace(/\.md$/i, '').trim(); }
  function outgoingForWiki(value) { const wanted = normalizedWikiTarget(value).toLocaleLowerCase(); return (state.current && state.current.outgoing || []).find((item) => String(item.rawTarget || '').replace(/\.md$/i, '').toLocaleLowerCase() === wanted) || null; }
  function updateEditorVisibility() {
    setGraphPresentation(graphEnabled() && state.initialized && isGraphTab(state.activeTab) && !browserResultsActive());
    const hasNote = !!state.current;
    empty.hidden = hasNote;
    if (documentStatusEl) documentStatusEl.hidden = !hasNote;
    editorHost.hidden = !hasNote || !liveEditor || state.viewMode === 'reading';
    fallbackEditor.hidden = !hasNote || state.viewMode === 'reading' || !!liveEditor;
    if (readingHost) readingHost.hidden = !hasNote || state.viewMode !== 'reading';
    restoreDeferredViewport();
    if (!liveEditor) syncFallbackTitleScroll();
    syncEditorExtensions();
    updateViewToggle();
    updateImageTextTools();
    syncOutline();
    document.dispatchEvent(new Event('relatum:usage-target'));
  }
  function syncEditorExtensions() {
    syncNoteDatabase();
    syncAttachmentTab();
    noteHtmlEmbeds?.sync();
    notePdfReader?.sync();
    if (pdfImport && !pdfImport.current()) pdfImport.abort();
    fileColorHost?.refresh();
    liveEditor?.setExtensionsActive(noteWorkspaceVisible() && !!state.current && state.viewMode !== 'reading'
      && !graphPresentation && !browserResultsActive());
    sectionEmbedHost.sync();
  }
  function setDocumentSwitchPending(active) {
    root.classList.toggle('note-document-switch-pending', !!active);
  }
  function setNoteMoveInputLocked(locked) {
    $('.note-document-body')?.toggleAttribute('inert', locked || root.classList.contains('note-browser-showing-results'));
  }

  function documentForPresentation(data, options) {
    const preservedView = options && options.preserveViewState && state.current && state.current.path === data.path
      ? editorSnapshot(true)
      : viewStates.get(data.path);
    const documentState = typeof data.editGeneration === 'number' ? data : makeDocument(data);
    const storedFolds = viewStates.get(documentState.path);
    documentState.headingFolds = storedFolds?.headingRevision === documentState.revision ? storedFolds.headingFolds : [];
    if (preservedView) {
      const end = documentState.content.length;
      documentState.selectionStart = Math.max(0, Math.min(end, Number(preservedView.anchor) || 0));
      documentState.selectionEnd = Math.max(0, Math.min(end, Number(preservedView.head) || 0));
      documentState.scrollTop = Math.max(0, Number(preservedView.scrollTop) || 0);
      documentState.viewport = normalizeViewport(preservedView.viewport);
    }
    return documentState;
  }

  function destroyDocumentSurface(surface) {
    surface.controller?.abort();
    surface.imageLayoutController?.abort();
    window.RelatumNoteLiveEditor?.releaseReadingDocument(surface.readingHost);
    surface.editor?.destroy();
    surface.container.remove();
  }

  function dropParkedSurfaces(path) {
    for (const [key, surface] of parkedSurfaces) {
      if (path && key !== path && !key.startsWith(path + '/')) continue;
      parkedSurfaces.delete(key);
      destroyDocumentSurface(surface);
    }
  }

  function stopPreparingSurface() {
    if (!preparingSurface) return;
    const surface = preparingSurface;
    preparingSurface = null;
    destroyDocumentSurface(surface);
  }

  function surfaceScroller(surface, mode) {
    return mode === 'reading' ? surface.readingHost : surface.editor?.view.scrollDOM || surface.fallbackEditor;
  }

  function restoreSurfacePixels(scroller, payload) {
    scroller.scrollTop = payload.viewport?.edge === 'start' ? 0
      : payload.viewport?.edge === 'end' ? scroller.scrollHeight - scroller.clientHeight : payload.scrollTop;
  }

  function setSurfaceRoles(surface, active) {
    [...surface.hosts, surface.titleShell, surface.title].forEach((host, index) => {
      if (active) host.dataset.role = surfaceRoles[index];
      else host.removeAttribute('data-role');
    });
  }

  function surfaceLayoutKey(scroller, mode) {
    const style = getComputedStyle(mode === 'reading' ? scroller : scroller.querySelector('.cm-content') || scroller);
    return [scroller.clientWidth, scroller.clientHeight, style.width, style.fontFamily, style.fontSize, style.lineHeight,
      documentFontRevision, document.documentElement.dataset.noteTheme, document.body.dataset.startTheme, headingFoldArrows, state.selectionMatchHighlight,
      JSON.stringify(state.shortcutBindings)].join('|');
  }

  function nextNoteFrame(signal) {
    return new Promise(resolve => {
      if (signal.aborted) { resolve(false); return; }
      const finish = result => { signal.removeEventListener('abort', abort); resolve(result); };
      const frame = requestAnimationFrame(() => finish(true));
      const abort = () => { cancelAnimationFrame(frame); finish(false); };
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  function visibleNoteResources(scroller, imagesOnly = false) {
    let bounds;
    const visible = element => {
      bounds ||= scroller.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.bottom >= bounds.top && box.top < bounds.bottom;
    };
    const localImages = [...scroller.querySelectorAll('img')].filter(image => image.__noteReserveSize);
    const images = localImages.filter(image => image.hasAttribute('src') && visible(image));
    const projections = imagesOnly ? [] : [...scroller.querySelectorAll('.md-math-block, .mermaid-diagram')].filter(visible);
    const pendingImage = image => image.isConnected && !image.complete && !image.hasAttribute('data-note-image-size-hint')
      && !image.closest('.has-explicit-box');
    const pendingProjection = element => element.isConnected && !element.matches('.is-failed, .is-error, [data-note-math-ready]')
      && !element.querySelector('mjx-container, .note-mermaid-stage > svg, .is-error');
    return { hasImages: localImages.length > 0, images: images.filter(pendingImage),
      decode() {
        return Promise.allSettled(images.map(image => image.decode?.()));
      },
      ready: () => !images.some(pendingImage) && !projections.some(pendingProjection),
      placeholder() {
        for (const element of projections) {
          if (element.matches('.md-math-block') && pendingProjection(element)) element.dataset.notePendingMath = '';
        }
      } };
  }

  function createImageLayoutRequester(path, signal) {
    const entries = new Map();
    return images => {
      if (signal.aborted) return;
      const targets = [];
      for (const image of images) {
        const url = new URL(image.src, document.baseURI);
        if (url.origin !== location.origin || url.pathname !== '/api/note-asset' || url.searchParams.get('note') !== path) continue;
        let entry = entries.get(url.search);
        if (!entry) {
          if (entries.size >= IMAGE_LAYOUT_LIMIT) continue;
          entry = { src: url.searchParams.get('src'), syntax: url.searchParams.get('syntax'), nodes: new Set(), size: null };
          entries.set(url.search, entry);
          targets.push(entry);
        }
        if (entry.size) image.__noteReserveSize?.(...entry.size);
        else entry.nodes.add(image);
      }
      if (!targets.length) return;
      post('/api/note-asset-layout', { path, images: targets.map(({ src, syntax }) => ({ src, syntax })) }, { signal }).then(result => {
        if (signal.aborted) return;
        targets.forEach((entry, index) => {
          const size = result.sizes?.[index];
          if (Array.isArray(size)) {
            entry.size = size;
            entry.nodes.forEach(node => node.__noteReserveSize?.(...size));
          }
          entry.nodes.clear();
        });
      }).catch(() => {});
    };
  }

  async function prepareDocumentSurface(documentState, current) {
    if (!documentSurface || !noteWorkspaceVisible()) return null;
    const mode = state.viewMode, generation = documentState.editGeneration;
    const policy = noteSystem?.read().switchMode || 'balanced';
    const parked = parkedSurfaces.get(documentState.path);
    if (parked?.document === documentState && parked.generation === generation && parked.revision === documentState.revision
        && parked.mode === mode && parked.layout === surfaceLayoutKey(surfaceScroller(parked, mode), mode)) {
      parkedSurfaces.delete(documentState.path);
      parked.speculative = false;
      preparingSurface = parked;
      return parked;
    }
    if (parked) dropParkedSurfaces(documentState.path);
    const container = documentSurfaceTemplate.cloneNode(true);
    container.dataset.noteSurface = 'preparing';
    container.inert = true;
    const hosts = [...container.children];
    documentBody.append(container);
    const surface = preparingSurface = createDocumentSurface(container, hosts);
    renderInlineTitle(documentState.path, true, surface);
    surface.controller = new AbortController();
    const { signal } = surface.controller;
    const visibility = noteVisibilityEpoch;
    const valid = () => !signal.aborted && noteWorkspaceVisible() && state.viewMode === mode && documentState.editGeneration === generation
      && visibility === noteVisibilityEpoch
      && (surface === documentSurface ? state.current === documentState : preparingSurface === surface && current());
    surface.editorHost.hidden = !surface.editor || mode === 'reading';
    surface.fallbackEditor.hidden = !!surface.editor || mode === 'reading';
    surface.readingHost.hidden = mode !== 'reading';
    const scroller = surfaceScroller(surface, mode);
    if (!scroller.clientWidth || !scroller.clientHeight) {
      if (!await nextNoteFrame(signal) || !valid()) return null;
      if (!scroller.clientWidth || !scroller.clientHeight) { stopPreparingSurface(); return null; }
    }
    const payload = { ...readingPayload(documentState), beforePaint: true, headingFolds: documentState.headingFolds,
      viewportCurrent: valid };
    if (!payload.viewport && !payload.scrollTop) payload.viewport = { from: 0, to: 0, ratio: 0, offset: 0, edge: 'start' };
    surface.editor?.setDocument(payload);
    if (mode === 'reading') {
      // Read outgoing geometry before adding the new text. A synchronous
      // top-of-note handoff can carry it through the commit without relayout.
      const atTop = payload.viewport?.edge === 'start';
      const previousSnapshot = atTop && state.current ? editorSnapshot(true) : null;
      const previousLayout = atTop && state.current?.content.length <= surfaceBudget().chars
        ? surfaceLayoutKey(documentSurface.readingHost, mode) : '';
      if (renderReadingDocumentNow(payload, surface, valid, documentState)) {
        surface.previousSnapshot = previousSnapshot;
        surface.previousLayout = previousLayout;
        return valid() ? surface : null;
      }
    }
    else if (!surface.editor) {
      scroller.value = payload.value;
      scroller.setSelectionRange(payload.anchor, payload.head);
      restoreSurfacePixels(scroller, payload);
      syncFallbackTitleScroll(surface);
    }
    let requestImageLayout;
    function requestLayouts(images) {
      if (!images.length) return;
      if (!requestImageLayout) {
        surface.imageLayoutController = new AbortController();
        requestImageLayout = createImageLayoutRequester(documentState.path, surface.imageLayoutController.signal);
      }
      requestImageLayout(images);
    }
    async function prepareVisibleLines(onFirstParse) {
      if (!surface.editor || mode === 'reading') return valid();
      // CodeMirror needs its viewport around the restored source position before
      // measuring the projections again at the same size.
      let parsedSize = '';
      while (true) {
        if (!await nextNoteFrame(signal) || !valid() || !scroller.clientWidth || !scroller.clientHeight) return false;
        const size = scroller.clientWidth + 'x' + scroller.clientHeight;
        const parsed = surface.editor.prepareViewport();
        if (parsed && onFirstParse) { onFirstParse(); onFirstParse = null; }
        // At the origin there is no anchor to seek. Still read back after
        // CodeMirror's measurement cycle; rich projections need both passes.
        if (parsed && payload.viewport?.edge === 'start' && !scroller.scrollTop
            && !surface.mounts.size && document.fonts?.status !== 'loading'
            && !scroller.querySelector('img, .md-math-block, .mermaid-diagram, .note-cards, .note-quiz-carrier, table')) return true;
        if (parsed && parsedSize === size) return true;
        parsedSize = parsed ? size : '';
      }
    }
    // Overlap image metadata with the next layout pass at the known top position.
    const requestTopImages = mode === 'live' && payload.viewport?.edge === 'start' ? () => {
      if (scroller.scrollTop <= 1 && scroller.querySelector('img[src]')) requestLayouts(visibleNoteResources(scroller, true).images);
    } : null;
    if (!await prepareVisibleLines(requestTopImages)) return null;
    const geometry = () => scroller.clientWidth + 'x' + scroller.clientHeight + ':' + documentFontRevision;
    let measuredGeometry = geometry();
    const resources = visibleNoteResources(scroller);
    const deadline = performance.now() + (policy === 'fast' ? 0 : policy === 'complete' ? 300 : FIRST_PAINT_BUDGET);
    requestLayouts(resources.images);
    let decoded = policy !== 'complete' || !resources.hasImages;
    if (!decoded) resources.decode().then(() => { decoded = true; });
    while (performance.now() < deadline && (!decoded || !resources.ready() || document.fonts?.status === 'loading')) {
      if (!await nextNoteFrame(signal) || !valid()) return null;
    }
    if (resources.ready()) {
      surface.imageLayoutController?.abort();
      surface.imageLayoutController = null;
    }
    requestImageLayout = null;
    resources.placeholder();
    const renderer = window.RelatumNoteLiveEditor;
    let checksLeft = 8;
    while (checksLeft) {
      if (measuredGeometry !== geometry()) {
        if (!await prepareVisibleLines()) return null;
        measuredGeometry = geometry();
        checksLeft = 8;
      }
      renderer?.alignViewportNow(scroller);
      // CodeMirror can write its own scroll target after a custom measurement
      // callback. Read back the position after that whole cycle has finished.
      if (!await nextNoteFrame(signal) || !valid() || !scroller.clientWidth || !scroller.clientHeight) return null;
      if (measuredGeometry !== geometry()) continue;
      if (!renderer || renderer.viewportAligned(scroller)) return surface;
      checksLeft--;
    }
    // A removed or unmeasurable block can make a legacy bookmark unresolvable.
    // Use its saved pixels rather than exposing an intermediate line target.
    renderer?.cancelViewportRestore(scroller);
    restoreSurfacePixels(scroller, payload);
    syncFallbackTitleScroll(surface);
    return surface;
  }

  function parkDocumentSurface(surface, documentState, layout, replaced = false) {
    const budget = surfaceBudget();
    const chars = documentState?.content.length;
    if (!documentState || state.documentCache.get(documentState.path) !== documentState
        || (!replaced && !surface.speculative && !state.tabs.includes(documentState.path)) || chars > budget.chars
        || !budget.count || surface.mounts.size) return false;
    const mode = state.viewMode, scroller = surfaceScroller(surface, mode);
    if (scroller.querySelector('.mermaid-diagram, .note-quiz-carrier, .note-cards')) return false;
    const elements = surface.container.getElementsByTagName('*').length;
    if (elements > budget.elements) return false;
    const resources = visibleNoteResources(scroller);
    if (resources.hasImages || !resources.ready()) return false;
    if (!surface.speculative) {
      for (const [path, parked] of parkedSurfaces) {
        if (parked.speculative) dropParkedSurfaces(path);
      }
    }
    dropParkedSurfaces(documentState.path);
    let totalChars = chars, totalElements = elements;
    for (const parked of parkedSurfaces.values()) {
      totalChars += parked.chars;
      totalElements += parked.elements;
    }
    if (surface.speculative && (parkedSurfaces.size >= budget.count
        || totalChars > budget.chars || totalElements > budget.elements)) return false;
    Object.assign(surface, { document: documentState, revision: documentState.revision, generation: documentState.editGeneration,
      mode, layout: layout || surfaceLayoutKey(scroller, mode), chars, elements });
    // Leaving a view puts it at the newest end of the cache.
    parkedSurfaces.set(documentState.path, surface);
    for (const [path, parked] of parkedSurfaces) {
      if (parkedSurfaces.size <= budget.count && totalChars <= budget.chars && totalElements <= budget.elements) break;
      totalChars -= parked.chars;
      totalElements -= parked.elements;
      parkedSurfaces.delete(path);
      destroyDocumentSurface(parked);
    }
    return true;
  }

  function showPreparedSurface(surface, previous) {
    const outgoing = documentSurface;
    outgoing.editor?.cancelViewportRestore();
    outgoing.editor?.setExtensionsActive(false);
    window.RelatumNoteLiveEditor?.cancelViewportRestore(outgoing.readingHost);
    setSurfaceRoles(outgoing, false);
    outgoing.container.dataset.noteSurface = 'parked'; outgoing.container.inert = true;
    window.RelatumNoteLiveEditor?.syncReadingDocument(outgoing.readingHost);
    preparingSurface = null;
    documentSurface = surface;
    ({ editor: liveEditor, editorHost, fallbackEditor, readingHost } = surface);
    setSurfaceRoles(surface, true);
    surface.container.dataset.noteSurface = 'active'; surface.container.inert = false;
    window.RelatumNoteLiveEditor?.syncReadingDocument(readingHost);
    surface.mounts.forEach(entry => { if (entry.element.isConnected && !entry.dispose) entry.dispose = entry.mount(); });
    const previousLayout = surface.previousLayout;
    surface.previousLayout = '';
    const replaced = state.tabReplacement?.from === previous?.path && state.tabReplacement?.to === state.current.path;
    if (!parkDocumentSurface(outgoing, previous, previousLayout, replaced)) destroyDocumentSurface(outgoing);
  }

  function applyDocument(data, options) {
    const previous = state.current;
    const documentState = options?.surface ? data : documentForPresentation(data, options);
    closeNoteModal();
    cancelLinksRefresh();
    closeContextMenu(); resetExternalSyncActivity(); cancelStatistics();
    state.imageTextCleanupPath = '';
    clearTimeout(state.saveTimer); clearTimeout(state.retryTimer); state.editGeneration += 1;
    rememberViewState(documentState.path, {
      anchor: documentState.selectionStart, head: documentState.selectionEnd, scrollTop: documentState.scrollTop, viewport: documentState.viewport,
      headingFolds: documentState.headingFolds, headingRevision: documentState.revision,
    });
    state.current = documentState; cacheDocument(documentState); state.openingPath = '';
    if (!state.tabs.includes(documentState.path)) selectNoteTab(documentState.path, options?.reuseActiveTab !== false);
    else if (state.activeTab !== documentState.path) { state.activeTab = documentState.path; persistTabs(); }
    if (options?.surface) {
      viewportRestoreSequence++; deferredViewportDocument = null;
      showPreparedSurface(options.surface, previous);
      noteOutline?.documentChanged();
    } else {
      renderInlineTitle(documentState.path, true);
      setEditorDocument(documentState);
    }
    setDocumentSwitchPending(false);
    renderCurrentPath(documentState.path);
    if (!state.rootTargeted) { state.selectedPath = documentState.path; state.selectedFolder = parentPath(documentState.path); }
    updateDocumentStats(null, documentState.characterCount, documentState.wordCount); renderTabs();
    const treeExpanded = state.notebookRoot === notebookRootForPath(documentState.path) && expandTreePath(documentState.path, false);
    clearSaveError(); desktopDirty(hasPendingEdits(documentState));
    try { localStorage.setItem(ACTIVE_PATH_KEY, documentState.path); } catch (error) {}
    if (treeExpanded) renderTree({ keepNotebookTree: true }); else updateTreeSelection(); renderLinks(); updateEditorVisibility();
    if (root.classList.contains('links-overlay-open') && state.sideMode === 'links') ensureLinks();
    scheduleStatistics(documentState); scheduleDocumentPrefetch();
  }
  function clearCurrent(options) {
    cancelNoteOpen(); dropParkedSurfaces();
    closeNoteModal(); cancelLinksRefresh(); clearTimeout(state.saveTimer);
    const oldPath = state.current?.path;
    if (oldPath) window.RelatumNoteCanvas?.releaseNote(oldPath);
    state.openSeq++; state.editGeneration++; state.openingPath = ''; state.current = null;
    setDocumentSwitchPending(false);
    if (oldPath && !options?.keepCache) { state.documentCache.delete(oldPath); dropReadingProjection(oldPath); }
    if (oldPath && !options?.keepTabs) state.tabs = state.tabs.filter(path => path !== oldPath);
    if (!options?.keepActiveTab) state.activeTab = '';
    persistTabs(); setEditorDocument(null); renderCurrentPath(''); renderInlineTitle('', true);
    clearSaveError(); desktopDirty(false);
    try { localStorage.removeItem(ACTIVE_PATH_KEY); } catch (error) {}
    updateTreeSelection(); renderTabs(); renderLinks(); updateEditorVisibility();
  }
  function hasPendingEdits(documentState) { const target = documentState || state.current; return !!target && target.persistedGeneration < target.editGeneration; }
  function scheduleSave(delay) { clearTimeout(state.saveTimer); state.saveTimer = setTimeout(() => flushSave(undefined, false, true), typeof delay === 'number' ? delay : SAVE_DELAY); }
  function markChanged(meta) {
    if (!state.current) return;
    resetExternalSyncActivity();
    const changeMeta = meta || {};
    state.editGeneration += 1;
    state.current.editGeneration = ++state.documentGeneration;
    if (typeof changeMeta.value === 'string') {
      state.current.content = changeMeta.value;
      state.current.hasImageText = changeMeta.value.includes('<!--relatum:image-text:');
      if (!state.current.hasImageText) state.current.characterCount = changeMeta.value.length;
    }
    if (Number.isFinite(changeMeta.anchor)) state.current.selectionStart = changeMeta.anchor;
    if (Number.isFinite(changeMeta.head)) state.current.selectionEnd = changeMeta.head;
    else if (Number.isFinite(changeMeta.anchor)) state.current.selectionEnd = changeMeta.anchor;
    if (Number.isFinite(changeMeta.scrollTop)) state.current.scrollTop = changeMeta.scrollTop;
    if (Number.isFinite(changeMeta.length) && !state.current.hasImageText) state.current.characterCount = changeMeta.length;
    cacheDocument(state.current);
    if (typeof changeMeta.value === 'string') updateDocumentStats(null, state.current.characterCount, state.current.wordCount);
    else if (Number.isFinite(changeMeta.length) && !state.current.hasImageText) updateDocumentStats(null, changeMeta.length);
    scheduleStatistics(state.current);
    desktopDirty(true);
    scheduleSave();
    noteOutline?.documentChanged();
  }
  async function flushSave(documentState, duringMove, background) {
    if (noteMovePromise && !duringMove) await waitForNoteMove();
    if (!(await flushCanvases(background))) return false;
    if (state.imageTextBusy) return imageTextOperationPromise;
    const target = documentState || state.current;
    if (target && target === state.current && editorInputPending()) await whenEditorInputSettled();
    if (target === state.current) { clearTimeout(state.saveTimer); rememberEditorState(target); }
    if (!target || !hasPendingEdits(target)) return state.saveChain;
    const path = target.path; const generation = target.editGeneration; const content = target.content;
    state.saveChain = state.saveChain.catch(() => false).then(async () => {
      if (target.persistedGeneration >= generation) return true;
      state.saveRunning = true;
      try {
        const result = await post('/api/note-save', { path, content, revision: target.revision, language: language() });
        target.revision = result.revision || target.revision;
        const parked = parkedSurfaces.get(path);
        if (parked?.document === target && parked.generation === generation && target.editGeneration === generation) {
          parked.revision = target.revision;
        }
        const projection = readingProjectionCache;
        if (projection?.document === target && projection.path === path && projection.generation === generation
            && target.editGeneration === generation) projection.revision = target.revision;
        target.databaseBaseline = content;
        target.savedDatabaseIds = null;
        recordRecent(path); if (noteBrowser) noteBrowser.invalidate(); noteGraph?.invalidate(notebookRootForPath(path));
        target.persistedGeneration = Math.max(target.persistedGeneration, generation);
        noteDatabase?.noteSaved(path, result.databasesCreated, result.databaseCreateFailed);
        if (target.editGeneration <= generation) target.content = content;
        cacheDocument(target);
        if (state.current === target) {
          if (!hasPendingEdits(target)) rememberHeadingFolds(target);
          clearSaveError();
          if (!hasPendingEdits(target)) desktopDirty(false); else scheduleSave(0);
          scheduleLinksRefresh(target);
        }
        return true;
      } catch (error) {
        if (isMissingError(error)) {
          target.persistedGeneration = target.editGeneration;
          state.documentCache.delete(path);
          dropParkedSurfaces(path);
          clearTimeout(state.retryTimer);
          clearSaveError();
          await refreshTree(false, { silentErrors: true });
          return true;
        }
        showSaveError(error.message || tr('saveFailed'));
        desktopDirty(true);
        clearTimeout(state.retryTimer);
        state.retryTimer = setTimeout(() => flushSave(undefined, false, true), RETRY_DELAY);
        return false;
      }
      finally { state.saveRunning = false; }
    });
    const ok = await state.saveChain; if (ok && hasPendingEdits(target)) return flushSave(target, duringMove, background); return ok;
  }
  function clearNoteOpenPending(attempt) {
    if (noteOpenAttempt !== attempt || attempt.sequence !== state.openSeq
        || !state.openingPath && !root.classList.contains('note-document-switch-pending')) return;
    state.openingPath = '';
    setDocumentSwitchPending(false);
    updateTreeSelection(); syncTabOpenFeedback(); resumeLinksRefresh();
    syncEditorExtensions();
    if (document.activeElement === document.body && attempt.focus?.isConnected) attempt.focus.focus({ preventScroll: true });
  }
  function cancelNoteOpen() {
    cancelHoverLayout();
    if (!noteOpenAttempt) return;
    stopPreparingSurface();
    clearNoteOpenPending(noteOpenAttempt);
    noteOpenAttempt = null;
    state.openSeq++;
  }
  async function openNote(path, options) {
    if (!path) return false;
    cancelHoverLayout();
    stopPreparingSurface();
    const attempt = { sequence: ++state.openSeq, navigation: ++noteNavigationSequence,
      focus: documentBody.contains(document.activeElement) ? document.activeElement : noteOpenAttempt?.focus };
    noteOpenAttempt = attempt;
    state.openingPath = path;
    updateTreeSelection(); syncTabOpenFeedback();
    try {
      return await withNoteBusy(() => openNoteNow(path, options, attempt));
    } catch (error) {
      if (noteOpenAttempt === attempt && attempt.sequence === state.openSeq) showToast(error.message || tr('readFailed'), 'error');
      return false;
    } finally {
      if (noteOpenAttempt === attempt) {
        // A rejected preparation must release only this open's feedback.
        stopPreparingSurface();
        clearNoteOpenPending(attempt);
        noteOpenAttempt = null;
      }
    }
  }
  async function openNoteNow(path, options, attempt) {
    const fromGraph = graphPresentation, graphRoot = state.notebookRoot, graphIntent = noteGraphIntentSequence;
    const graphValid = () => (!options?.graphGuard || options.graphGuard()) && (!fromGraph ||
      (graphPresentation && state.notebookRoot === graphRoot && noteGraphIntentSequence === graphIntent));
    const current = () => noteOpenAttempt === attempt && attempt.sequence === state.openSeq
      && attempt.navigation === noteNavigationSequence && graphValid()
      && (!options?.closeFrom || state.activeTab === options.closeFrom && state.tabs.includes(path));
    if (noteMovePromise) path = await waitForNoteMove(path);
    if (!current() || !path) return false;
    if (state.openingPath !== path) {
      state.openingPath = path;
      updateTreeSelection(); syncTabOpenFeedback();
    }
    if (options?.finishTreeRename && state.renamePath && (!(await finishInlineRename()) || !current())) return false;
    const shown = state.current?.path === path ? state.current : null;
    const cached = options?.force ? null : state.documentCache.get(path);
    const load = options?.data ? Promise.resolve({ data: options.data })
      : (shown && !options?.force || cached) ? null : fetchDocument(path).then(data => ({ data }), error => ({ error }));
    if (!(await finishInlineTitle()) || !current() || !(await flushCanvases()) || !current()) return false;
    if (state.imageTextBusy && !(await imageTextOperationPromise)) return false;
    if (!current() || !path) return false;
    if (state.current && state.current.path !== path && editorInputPending()) {
      const settled = await whenEditorInputSettled();
      if ([settled].flat(Infinity).includes(false) || editorInputPending()) return false;
    }
    if (!current()) return false;
    const commitSelection = () => {
      state.openingPath = '';
      if (options?.closeFrom) removeOpenTab(options.closeFrom);
      selectNoteTab(path, !(options && options.reuseActiveTab === false));
      if (fromGraph) setGraphPresentation(false);
      if (noteBrowser) noteBrowser.showDocument({ keepAction: !!options?.browserAction });
      if (!state.restoringNotebookSelection && !options?.preserveNotebook) selectNotebook(notebookRootForPath(path));
      state.rootTargeted = false; state.selectedPath = path; state.selectedFolder = parentPath(path);
    };
    if (state.current?.path === path && !options?.force) { commitSelection(); state.openingPath = ''; setDocumentSwitchPending(false); updateTreeSelection(); renderTabs(); updateEditorVisibility(); if (!options?.noRecent) recordRecent(path); return true; }
    cancelLinksRefresh();
    const previous = state.current;
    const wasVisible = noteWorkspaceVisible(), generation = previous?.editGeneration;
    let restoreEditorFocus = false;
    attempt.preparing = true;
    setDocumentSwitchPending(true);
    if (!(options && options.skipSave) && previous) flushSave(previous);
    try {
      const result = load ? await load : { data: cached || shown };
      if (!current()) return false;
      if (result.error) throw result.error;
      const data = cached && result.data === cached && state.documentCache.get(path) !== cached ? await fetchDocument(path) : result.data;
      if (!current()) return false;
      if (!shown || (!hasPendingEdits(shown) && shown.revision !== data.revision)) {
        const documentState = documentForPresentation(data, { preserveViewState: !!shown });
        const needsSurface = noteWorkspaceVisible();
        if (wasVisible && !needsSurface) return false;
        const surface = needsSurface ? await prepareDocumentSurface(documentState, current) : null;
        if (!current() || needsSurface && !surface || state.current !== previous || previous?.editGeneration !== generation
            || options?.preserveEditorFocus && documentSurface.title === document.activeElement
            || editorInputPending() || state.titleRenamePromise) return false;
        restoreEditorFocus = !!options?.preserveEditorFocus && documentSurface.container.contains(document.activeElement);
        rememberEditorState(previous, surface?.previousSnapshot);
        if (surface) surface.previousSnapshot = null;
        commitSelection();
        applyDocument(documentState, { surface });
        if (previous && previous.path !== path) window.RelatumNoteCanvas?.releaseNote(previous.path)?.catch(() => {});
      }
      else { commitSelection(); state.openingPath = ''; setDocumentSwitchPending(false); updateTreeSelection(); renderTabs(); resumeLinksRefresh(); }
      if (!(options && (options.noRecent || options.force))) recordRecent(path);
      if ((!options?.noFocus || restoreEditorFocus) && noteWorkspaceVisible() && state.current?.path === path) focusEditor();
      return true;
    } catch (error) {
      if (!current()) return false;
      const missing = isMissingError(error);
      clearNoteOpenPending(attempt);
      if (error.code !== 'aborted' && !missing) showToast(error.message || tr('readFailed'), 'error');
      if (error.code !== 'aborted') await refreshTree(false, { silentErrors: missing });
      return false;
    }
  }
  async function createEntry(kind, options) {
    if (noteMovePromise) await waitForNoteMove();
    if (options?.guard && !options.guard()) return;
    const parent = options && Object.prototype.hasOwnProperty.call(options, 'parent') ? options.parent : folderTarget();
    if (parent === null) return;
    if (state.current) flushSave(state.current);
    try {
      const payload = { parent, kind, content: options && options.content || '' };
      const hasExplicitName = !!(options && options.name);
      if (hasExplicitName) {
        payload.name = options.name;
        payload.createParents = !!options.createParents;
      } else {
        payload.autoName = kind === 'folder' ? 'folder' : state.newName.mode === 'custom' ? 'custom' : 'timestamp';
        if (payload.autoName === 'custom') payload.name = state.newName.baseName;
        payload.language = language();
      }
      const result = await post('/api/note-create', payload);
      if (options?.guard && !options.guard()) return result;
      if (kind === 'note' && noteBrowser) noteBrowser.showDocument();
      state.entries = result.tree && result.tree.entries || state.entries;
      applyTreePagination(result.tree?.pagination);
      rebuildEntryIndex();
      selectNotebook(notebookRootForPath(result.path), { noRender: true });
      state.rootTargeted = false; state.selectedPath = result.path;
      if (kind === 'folder') {
        state.selectedFolder = result.path;
        expandTreePath(result.path, true);
        renderTree();
        beginInlineRename(result.path);
      } else {
        state.selectedFolder = parentPath(result.path);
        expandTreePath(result.path, false);
        renderTree();
        // A newly created file may reuse a deleted note's name, but not its position.
        if (viewStates.delete(result.path)) viewStatesDirty = true;
        if (options?.reuseActiveTab === false) rememberEditorState(state.current);
        await openNote(result.path, { skipSave: true, force: true, noFocus: true, reuseActiveTab: options?.reuseActiveTab,
          data: typeof result.content === 'string' ? result : null });
        if (!(options && options.noFocus)) requestAnimationFrame(() => hasExplicitName ? focusEditor() : focusInlineTitle());
      }
      scheduleDocumentPrefetch();
      return result;
    } catch (error) {
      showToast(error.message || tr('readFailed'), 'error');
      return null;
    }
  }
  async function movePath(source, destination, quiet, options) {
    return withNoteBusy(() => movePathNow(source, destination, quiet, options));
  }
  async function movePathNow(source, destination, quiet, options) {
    if (!source || !destination || source === destination) return true;
    while (noteMovePromise) {
      const paths = noteMovePaths;
      if (await noteMovePromise && paths) {
        source = mapPath(source, paths.source, paths.destination);
        destination = mapPath(destination, paths.source, paths.destination);
      }
    }
    const operation = performMove(source, destination, quiet, options);
    noteMovePromise = operation;
    noteMovePaths = { source, destination };
    releaseAttachmentTab();
    notePdfReader?.suspend(); pdfImport?.abort();
    try {
      const ok = await operation;
      options?.onResult?.(ok, state.lastMoveCode, state.lastMoveError);
      return ok;
    }
    finally {
      if (noteMovePromise === operation) {
        noteMovePromise = null; noteMovePaths = null;
        setNoteMoveInputLocked(false);
        syncAttachmentTab();
        notePdfReader?.sync();
        refreshTree(false, { silentErrors: true });
        scheduleExternalSync();
        scheduleDocumentPrefetch();
      }
    }
  }
  async function syncMovedDocument(renamed) {
    const current = state.current;
    if (!current) return;
    const path = current.path, generation = current.editGeneration;
    const disk = await request('/api/note?path=' + encodeURIComponent(path));
    if (state.current !== current || current.path !== path || current.editGeneration !== generation || hasPendingEdits(current)) return;
    const previous = editorSnapshot();
    const unchangedReader = state.viewMode === 'reading' && disk.content === previous.value ? currentReadingSession(current) : null;
    if (liveEditor || disk.content !== previous.value) prepareEditorForReadingEdit(current);
    if (liveEditor) {
      if (renamed) await liveEditor.rewriteCanvasHistory(renamed, path, disk.content);
      else await liveEditor.setNotePath(path, disk.content);
    }
    else {
      fallbackEditor.value = disk.content;
      fallbackEditor.setSelectionRange(Math.min(previous.anchor, disk.content.length), Math.min(previous.head, disk.content.length));
      fallbackEditor.scrollTop = previous.scrollTop;
    }
    const snapshot = liveEditor ? liveEditor.snapshot() : { anchor: fallbackEditor.selectionStart, head: fallbackEditor.selectionEnd,
      scrollTop: fallbackEditor.scrollTop };
    current.content = disk.content; current.revision = disk.revision;
    current.databaseBaseline = disk.content; current.savedDatabaseIds = null;
    current.hasImageText = disk.content.includes('<!--relatum:image-text:');
    if (!current.hasImageText) current.characterCount = disk.content.length;
    current.selectionStart = snapshot.anchor; current.selectionEnd = snapshot.head;
    current.scrollTop = state.viewMode === 'reading' ? previous.scrollTop : snapshot.scrollTop;
    current.editGeneration = ++state.documentGeneration; current.persistedGeneration = current.editGeneration;
    if (unchangedReader) { unchangedReader.path = path; unchangedReader.generation = current.editGeneration; }
    current.countedGeneration = 0; current.outgoing = []; current.backlinks = [];
    state.editGeneration += 1;
    cacheDocument(current);
    rememberHeadingFolds(current, { anchor: current.selectionStart, head: current.selectionEnd, scrollTop: current.scrollTop });
    if (state.viewMode === 'reading') renderReadingDocument(readingPayload(current));
    updateDocumentStats(null, current.characterCount, current.wordCount);
    scheduleStatistics(current); clearSaveError(); desktopDirty(false); renderLinks();
    if (root.classList.contains('links-overlay-open') && state.sideMode === 'links') ensureLinks();
  }
  async function performMove(source, destination, quiet, options) {
    state.lastMoveError = ''; state.lastMoveCode = '';
    if (options?.guard && !options.guard()) return false;
    if (state.imageTextBusy && !(await imageTextOperationPromise)) return false;
    if (!await flushPdfAnnotations({ path: source })) { state.lastMoveError = tr('saveFailed'); state.lastMoveCode = 'save_failed'; return false; }
    if (editorInputPending()) await whenEditorInputSettled();
    stopExternalSync(); stopDocumentPrefetch(); state.externalSeq += 1; state.refreshSeq += 1;
    if (root.classList.contains('note-document-switch-pending')) cancelNoteOpen();
    setNoteMoveInputLocked(true);
    if (!(await flushSave(state.current, true))) { state.lastMoveError = tr('saveFailed'); state.lastMoveCode = 'save_failed'; return false; }
    for (const cached of Array.from(state.documentCache.values())) {
      if (cached !== state.current && hasPendingEdits(cached) && !(await flushSave(cached, true))) {
        state.lastMoveError = tr('saveFailed'); state.lastMoveCode = 'save_failed'; return false;
      }
    }
    if (options?.prepare && !(await options.prepare())) return false;
    if (options?.guard && !options.guard()) return false;
    const entriesSnapshot = JSON.parse(JSON.stringify(state.entries)); const oldTabs = state.tabs.slice(); const oldActiveTab = state.activeTab; const oldSelectedPath = state.selectedPath; const oldSelectedFolder = state.selectedFolder;
    const oldNotebookRoot = state.notebookRoot; const oldNotebookExpanded = state.notebookExpanded; const oldExpanded = state.expanded;
    if (!optimisticMove(source, destination)) { state.lastMoveError = language() === 'en' ? 'A folder cannot be moved into itself' : '文件夹不能移入自己'; return false; }
    remapCachedPaths(source, destination);
    remapTabs(source, destination);
    state.selectedPath = mapPath(state.selectedPath, source, destination);
    state.selectedFolder = mapPath(state.selectedFolder, source, destination);
    state.expanded = new Set(Array.from(state.expanded).map((path) => mapPath(path, source, destination)));
    state.notebookRoot = mapPath(state.notebookRoot, source, destination);
    state.notebookExpanded = new Set(Array.from(state.notebookExpanded).map((path) => mapPath(path, source, destination)));
    if (state.current) { renderCurrentPath(state.current.path); renderInlineTitle(state.current.path, true); }
    renderTree();
    const rollback = () => {
      // A failed cross-tree drop must not undo a later notebook/tree selection.
      const selection = options && (state.notebookRoot !== mapPath(oldNotebookRoot, source, destination)
        || state.selectedPath !== mapPath(oldSelectedPath, source, destination)
        || state.selectedFolder !== mapPath(oldSelectedFolder, source, destination))
        ? { root: state.notebookRoot, path: mapPath(state.selectedPath, destination, source), folder: mapPath(state.selectedFolder, destination, source) } : null;
      state.entries = entriesSnapshot; state.tabs = oldTabs; state.activeTab = oldActiveTab; state.selectedPath = oldSelectedPath; state.selectedFolder = oldSelectedFolder;
      state.notebookRoot = oldNotebookRoot; state.notebookExpanded = oldNotebookExpanded; state.expanded = oldExpanded;
      if (selection) { state.notebookRoot = selection.root; state.selectedPath = selection.path; state.selectedFolder = selection.folder; }
      remapCachedPaths(destination, source); state.openingPath = mapPath(state.openingPath, destination, source);
      persistTabs(); if (state.current) { renderCurrentPath(state.current.path); renderInlineTitle(state.current.path, true); }
      renderTabs(); renderTree();
    };
    let result;
    try {
      result = await post('/api/note-move', { path: source, destination });
    }
    catch (error) { state.lastMoveError = error.message || tr('moveFailed'); state.lastMoveCode = error.code || ''; rollback(); if (!quiet) showToast(state.lastMoveError, 'error'); return false; }
    // The disk transaction has committed. Read its rewritten references before
    // changing the editor's asset base; a later read failure must not undo the UI path.
    window.RelatumNoteCanvas?.remapViews(source, destination, true);
    noteDatabase?.remap?.(source, destination);
    remapAttachmentTabs(source, destination);
    updateNoteGraphSession(source, destination);
    noteGraph?.invalidate(notebookRootForPath(source));
    if (notebookRootForPath(source) !== notebookRootForPath(destination)) noteGraph?.invalidate(notebookRootForPath(destination));
    backgroundTargetChanged();
    try { await syncMovedDocument(); }
    catch (error) { showToast(error.message || tr('readFailed'), 'error'); }
    syncNoteDatabase(); noteDatabase?.refresh();
    if (result.rewritten) {
      state.documentCache.forEach((cached, path) => {
        if (cached !== state.current && !hasPendingEdits(cached)) { state.documentCache.delete(path); dropParkedSurfaces(path); }
      });
    }
    fileColorHost?.instance?.invalidate();
    if (Object.prototype.hasOwnProperty.call(state.notebookColors, source)) {
      const color = state.notebookColors[source]; delete state.notebookColors[source]; state.notebookColors[destination] = color;
      queueNotebookSettings({ colors: { [destination]: color }, pruneMissing: [source] });
    }
    if (Object.prototype.hasOwnProperty.call(state.notebookVisible, source)) {
      delete state.notebookVisible[source]; state.notebookVisible[destination] = false;
      queueNotebookSettings({ visible: { [destination]: false }, pruneMissing: [source] });
      state.notebookTreeDirty = true; renderNotebookTree();
    }
    queueNotebookSettings({ ui: notebookUi() });
    remapViewStates(source, destination); if (state.current) try { localStorage.setItem(ACTIVE_PATH_KEY, state.current.path); } catch (error) {} if (result.warnings && result.warnings.length) showToast(tr('linkWarnings', { count: result.warnings.length }), 'warning'); return true;
  }
  function moveEntry(source, folder) { if (state.notebookRoot === null || folder === null || notebookRootForPath(source) !== notebookRootForPath(folder)) return; const destination = joinPath(folder || '', baseName(source)); if (destination !== source) movePath(source, destination); }
  function clearNoteTreeDrag() {
    state.draggedPath = '';
    noteTreeDragRow?.classList.remove('dragging'); noteTreeDragRow = null;
    for (const host of [treeEl, notebookTreeEl]) host?.querySelectorAll('.note-drop-target').forEach(row => row.classList.remove('note-drop-target'));
    treeEl.classList.remove('note-drop-root');
  }
  function notebookDropSource(target) {
    if (!noteWorkspaceVisible() || effectiveSideMode() !== 'notebooks' || !root.classList.contains('links-overlay-open')
        || noteMovePromise || notebookDropRunning || !noteTreeDragRow || !treeEl.contains(noteTreeDragRow)) return '';
    const source = state.draggedPath;
    if (!source || noteTreeDragRow.dataset.notePath !== source || !['folder', 'note'].includes(findEntry(source)?.kind)
        || isNotebookRoot(source) || isNotebookContainer(source)) return '';
    return target === '' || isNotebookRoot(target) && findEntry(target)?.kind === 'folder' ? source : '';
  }
  async function moveEntryToNotebook(source, target) {
    if (notebookDropRunning) return;
    const kind = findEntry(source)?.kind;
    if (!['folder', 'note'].includes(kind)) return;
    const destination = joinPath(target, baseName(source));
    if (source === destination) return;
    const selection = notebookSelectionSequence, visibility = noteVisibilityEpoch, sequence = state.openSeq;
    const documentState = state.current, tab = state.activeTab, selectedPath = state.selectedPath;
    const current = moved => noteWorkspaceVisible() && visibility === noteVisibilityEpoch
      && selection === notebookSelectionSequence && sequence === state.openSeq && state.current === documentState
      && state.activeTab === (moved ? mapPath(tab, source, destination) : tab)
      && state.selectedPath === (moved ? mapPath(selectedPath, source, destination) : selectedPath);
    const validPaths = () => findEntry(source)?.kind === kind && !isNotebookRoot(source) && !isNotebookContainer(source)
      && (target === '' || isNotebookRoot(target) && findEntry(target)?.kind === 'folder');
    notebookDropRunning = true;
    try {
      if (!(await finishNotebookInteraction()) || !current(false) || !validPaths()) return;
      await movePath(source, destination, true, {
        guard: () => current(false) && validPaths(),
        // A just-saved note is indexed after the existing 250ms quiet period.
        // Poll only for this drop; a partial/slow index keeps the API's error.
        async prepare() {
          for (let attempt = 0; attempt < 250; attempt++) {
            if (!current(false) || !validPaths()) return false;
            const index = await request('/api/note-index-state');
            if (index.phase === 'ready' || index.phase === 'partial') return true;
            await new Promise(resolve => setTimeout(resolve, 120));
          }
          return current(false) && validPaths();
        },
        onResult(ok, code, message) {
          if (!current(ok)) return;
          if (!ok) {
            if (message) showToast(code === 'exists'
              ? (kind === 'note'
                ? (language() === 'en' ? 'The target notebook already has a note or companion assets folder with this name' : '目标笔记本有重名笔记或素材目录')
                : (language() === 'en' ? 'The target notebook already has a folder with this name' : '目标笔记本有重名文件夹')) : message, 'error');
            return;
          }
          selectNotebook(target, { noRender: true });
          state.rootTargeted = false; state.selectedPath = destination; state.selectedFolder = kind === 'folder' ? destination : parentPath(destination);
          expandTreePath(destination, false); renderTree();
          const row = treeEl.__noteWindow?.scrollToKey(destination) || treeRowIndexes.get(treeEl).rows.get(destination);
          row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        },
      });
    } catch (error) { if (current(false)) showToast(error.message || tr('moveFailed'), 'error'); }
    finally { notebookDropRunning = false; }
  }
  async function recycleEntry(entry) {
    if (noteMovePromise) await waitForNoteMove();
    if (!entry || state.recycleRunning) return;
    if (notebookVisibilityBusy && isNotebookRoot(entry.path)) return;
    state.recycleRunning = true;
    stopExternalSync();
    state.externalSeq += 1;
    state.refreshSeq += 1;
    const previousEntries = state.entries;
    const previousTabs = state.tabs.slice();
    const previousSelectedPath = state.selectedPath;
    const previousSelectedFolder = state.selectedFolder;
    const previousExpanded = new Set(state.expanded);
    const affects = !!state.current && (state.current.path === entry.path || state.current.path.startsWith(entry.path + '/'));
    const flushPromise = (async () => {
      if (!await flushPdfAnnotations({ path: entry.path })) return false;
      if (affects && !(await flushSave())) return false;
      for (const documentState of state.documentCache.values()) {
        if (documentState !== state.current && (documentState.path === entry.path || documentState.path.startsWith(entry.path + '/'))
            && hasPendingEdits(documentState) && !(await flushSave(documentState))) return false;
      }
      return true;
    })();
    const optimisticEntries = JSON.parse(JSON.stringify(state.entries));
    if (!removeTreeEntry(optimisticEntries, entry.path)) {
      state.recycleRunning = false;
      triggerExternalSync({ silentErrors: true });
      return;
    }
    state.entries = optimisticEntries;
    rebuildEntryIndex();
    if (state.selectedPath === entry.path || state.selectedPath.startsWith(entry.path + '/')) state.selectedPath = '';
    if (state.selectedFolder === entry.path || state.selectedFolder.startsWith(entry.path + '/')) state.selectedFolder = parentPath(entry.path);
    state.expanded = new Set(Array.from(state.expanded).filter((path) => path !== entry.path && !path.startsWith(entry.path + '/')));
    persistExpanded();
    renderTree();

    const rollback = () => {
      state.entries = previousEntries;
      state.selectedPath = previousSelectedPath;
      state.selectedFolder = previousSelectedFolder;
      state.expanded = previousExpanded;
      persistExpanded();
      rebuildEntryIndex();
      renderTree();
    };
    try {
      if (!(await flushPromise)) { rollback(); return; }
      const result = await post('/api/note-trash', { path: entry.path });
      const html = attachmentTabs.get(state.activeTab);
      if (html && (html.path === entry.path || html.path.startsWith(entry.path + '/'))) {
        releaseAttachmentTab(); syncAttachmentTab();
      }
      updateNoteGraphSession(entry.path); noteGraph?.invalidate(notebookRootForPath(entry.path));
      const serverEntries = result.tree && Array.isArray(result.tree.entries) ? result.tree.entries : state.entries;
      const treeChanged = !sameTreeStructure(state.entries, serverEntries);
      state.entries = serverEntries;
      const pageEdgesChanged = applyTreePagination(result.tree?.pagination);
      rebuildEntryIndex();
      const previousNotebookRoot = state.notebookRoot;
      const notebookMissing = reconcileNotebooks();
      if (treeChanged || pageEdgesChanged || previousNotebookRoot !== state.notebookRoot) renderTree();
      await reconcileExternalTree(previousTabs);
      if (notebookMissing) selectNotebook('', { rootTarget: true });
      showToast(tr('recycled'));
      if (result.fileColorWarning) showToast(result.fileColorWarning, 'error');
    } catch (error) {
      if (isMissingError(error)) await refreshTree(false, { silentErrors: true });
      else { rollback(); showToast(error.message || tr('recycle'), 'error'); }
    } finally {
      state.recycleRunning = false;
      scheduleExternalSync();
    }
  }
  async function reveal(path, assets) { try { await post(assets ? '/api/note-reveal-assets' : '/api/note-reveal', { path: path || '' }); } catch (error) { showToast(assets && error.status === 404 ? tr('noAssets') : error.message || tr('revealFailed'), 'error'); } }
  async function copyText(value) { try { await navigator.clipboard.writeText(value); } catch (error) { const area = document.createElement('textarea'); area.value = value; document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove(); } showToast(tr('copied')); }
  async function cleanupUnusedImages(path) {
    if (state.assetCleanupBusy || state.imageTextBusy) return;
    state.assetCleanupBusy = true;
    stopExternalSync();
    try {
      await whenEditorInputSettled();
      root.inert = true;
      // Flush all cached drafts as another open note may use a shared image.
      if (!(await flushSave())) throw new Error(tr('saveFailed'));
      for (const documentState of state.documentCache.values()) {
        if (hasPendingEdits(documentState) && !(await flushSave(documentState))) throw new Error(tr('saveFailed'));
      }
      state.imageTextBusy = true;
      updateImageTextTools();
      imageTextOperationPromise = (async () => {
        const note = await request('/api/note?path=' + encodeURIComponent(path));
        return post('/api/note-cleanup-unused-images', { path, revision: note.revision });
      })();
      const result = await imageTextOperationPromise;
      const count = Number(result.deletedCount) || 0;
      const failed = Number(result.failedCount) || 0;
      const size = Number(result.deletedBytes) || 0;
      const freed = size >= 1024 * 1024 ? (size / (1024 * 1024)).toFixed(1) + ' MB' : (size / 1024).toFixed(1) + ' KB';
      const message = language() === 'en'
        ? (count ? `Deleted ${count} unused image(s), freed ${freed}` : 'No unused images to clean up')
        : (count ? `已清理 ${count} 张未使用图片，释放 ${freed}` : '没有需要清理的未使用图片');
      showToast(message + (failed ? (language() === 'en' ? `; ${failed} file(s) could not be deleted. Retry later.` : `；${failed} 个文件未能删除，请重试`) : ''), failed ? 'warning' : '');
    } catch (error) {
      showToast(error.message || tr('saveFailed'), 'error');
    } finally {
      root.inert = false;
      state.assetCleanupBusy = false;
      state.imageTextBusy = false;
      updateImageTextTools();
      scheduleExternalSync();
    }
  }

  function contextButton(label, action, danger) { const button = document.createElement('button'); button.type = 'button'; button.textContent = label; if (danger) button.className = 'danger'; button.addEventListener('click', () => { closeContextMenu(); action(); }); return button; }
  function viewModeButton(mode, label) {
    const button = contextButton(label, () => setViewMode(mode));
    const active = state.viewMode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('role', 'menuitemradio');
    button.setAttribute('aria-checked', active ? 'true' : 'false');
    return button;
  }
  function separator() { const line = document.createElement('span'); line.className = 'note-context-separator'; return line; }
  function showContext(items, x, y, source) {
    if (!contextMenu || !noteWorkspaceVisible()) return;
    prepareWorkspacePopover('context'); cancelContextMotion();
    if (source !== 'body') { bodyMenuContext = null; closeBodySubmenu({ instant: true }); }
    contextReturnFocus = document.activeElement;
    contextMenu.replaceChildren(...items); contextMenu.dataset.source = source || '';
    blockContextTooltip(!!contextMenu.querySelector('.note-notebook-colors'));
    contextOpen = true; contextMenu.inert = false; contextMenu.hidden = false; contextMenu.removeAttribute('aria-busy');
    contextMenu.classList.remove('is-closing');
    currentMenuButton?.setAttribute('aria-expanded', String(source === 'current-menu'));
    fitBodyMenu(contextMenu, x, y);
    const sequence = contextSequence;
    if (tabMotionPreference.matches) contextMenu.classList.add('is-open');
    else contextFrame = requestAnimationFrame(() => { contextFrame = 0; if (sequence === contextSequence && contextOpen) contextMenu.classList.add('is-open'); });
  }

  function copyHeadingButton(position) {
    const owner = state.current;
    const label = language() === 'en' ? 'Copy section link' : '复制章节链接';
    const button = contextButton(label, async () => {
      if (!owner || state.current !== owner || editorInputPending()) return;
      const syntax = window.RelatumNoteLiveSyntax, source = editorSnapshot().value;
      if (!syntax) return;
      const headings = syntax.noteHeadingsFromString(source);
      const heading = headings.find(item => source.lastIndexOf('\n', item.from - 1) + 1 <= position && position <= item.to
        && (position >= item.from || !source.slice(position, item.from).trim()));
      if (!heading) return;
      const fragment = syntax.escapeSectionPart(heading.label);
      if (syntax.matchHeading(headings, fragment).length !== 1) {
        showToast(language() === 'en' ? 'Rename duplicate headings before copying a section link.' : '请先区分同名标题，再复制章节链接。', 'warning');
        return;
      }
      await copyText('[[' + syntax.escapeSectionPart(owner.path.replace(/\.md$/i, '')) + '#' + fragment + ']]');
    });
    button.setAttribute('role', 'menuitem');
    return button;
  }

  function showHeadingMenu(event, position) {
    if (!state.current || editorInputPending()) return;
    event.preventDefault(); event.stopPropagation();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    const rect = keyboard && event.target.getBoundingClientRect();
    showContext([copyHeadingButton(position)], keyboard ? rect.left : event.clientX, keyboard ? rect.bottom : event.clientY, 'section-link');
    if (keyboard) menuButtons(contextMenu)[0]?.focus({ preventScroll: true });
  }
  const BODY_COMMAND_LABELS = {
    bullet: ['无序列表', 'Bulleted list'], ordered: ['有序列表', 'Numbered list'], task: ['任务列表', 'Task list'],
    body: ['正文', 'Normal text'], quote: ['引用', 'Quote'], table: ['表格', 'Table'], callout: ['标注', 'Callout'],
    rule: ['分隔线', 'Horizontal rule'], 'code-block': ['代码块', 'Code block'], math: ['数学块', 'Math block'],
    link: ['链接…', 'Link…'],
    canvas: ['画布', 'Canvas'], cards: ['Cards', 'Cards'], database: ['数据库', 'Database'], 'html-embed': ['HTML', 'HTML'], 'pdf-embed': ['PDF', 'PDF'],
    cut: ['剪切', 'Cut'], copy: ['复制', 'Copy'], paste: ['粘贴', 'Paste'], 'paste-plain': ['以纯文本形式粘贴', 'Paste as plain text'],
    'select-all': ['全选', 'Select all'], paragraph: ['段落设置', 'Paragraph'], insert: ['插入', 'Insert'],
    'highlight-color': ['高亮颜色', 'Highlight color'],
  };
  function bodyCommandLabel(name) {
    if (name === 'image:media') return language() === 'en' ? 'Convert to media block' : '转换为图文块';
    if (name.startsWith('highlight-color:')) {
      const color = window.MarkdownMini.noteSyntax.highlightColors.find(item => item.id === name.slice(16));
      return color[language() === 'en' ? 'en' : 'zh'];
    }
    const kind = name.split(':').pop();
    if (/^heading-[1-6]$/.test(kind)) return language() === 'en' ? 'Heading ' + kind.slice(-1) : kind.slice(-1) + '级标题';
    return BODY_COMMAND_LABELS[kind][language() === 'en' ? 1 : 0];
  }
  function openCanvasContextMenu(payload) {
    if (!canvasEnabled() || !noteWorkspaceVisible()) return;
    if (payload.browser ? !payload.isCurrent() : !state.current || state.viewMode !== 'live') return;
    // Events originating in an embedded canvas do not bubble to this document.
    if (contextOpen) { closeContextMenu(); return; }
    closeContextMenu({ instant: true });
    const documentState = state.current, session = payload.adapter?.session;
    const context = liveEditor?.commandContext();
    const target = { path: payload.browser ? payload.path : session?.path, session,
      isCurrent: payload.browser ? payload.isCurrent : () => noteWorkspaceVisible() && state.current === documentState
        && state.viewMode === 'live' && payload.adapter.frame.isConnected && payload.adapter.session === session
        && liveEditor?.commandContext().doc === context?.doc };
    const rename = contextButton(tr('rename'), () => { if (target.isCurrent()) renameCanvas(target); });
    const explorer = contextButton(tr('canvasExplorer'), () => { if (target.isCurrent()) revealCanvas(target); });
    const recycle = payload.browser ? contextButton(tr('recycle'), () => recycleCanvasFile(target), true)
      : mediaRecycleButton(null, context, payload.adapter);
    const disabled = payload.browser ? !payload.exists : !session;
    [rename, explorer, recycle].forEach(button => { button.disabled ||= disabled || !!noteMovePromise; });
    showContext([rename, explorer, separator(), recycle], payload.x, payload.y, payload.browser ? 'browser-canvas' : 'canvas');
    if (payload.keyboard) menuButtons(contextMenu)[0]?.focus({ preventScroll: true });
  }
  async function revealCanvas(target) {
    if (!target.path) return;
    try { await post('/api/notes-canvas/reveal', { path: target.path }); }
    catch (error) { showToast(error.message || tr('revealFailed'), 'error'); }
  }
  function closeNoteModal() { activeNoteModal?.cancel(false); }
  function promptNoteModal(title, cancelValue, content, options = {}) {
    if (!modalHost || !noteWorkspaceVisible()) return Promise.resolve(cancelValue);
    closeNoteModal();
    const previousFocus = document.activeElement, previousDocument = state.current, previousTab = state.activeTab;
    return new Promise(resolve => {
      const overlay = document.createElement('div'); overlay.className = 'note-modal-overlay';
      const dialog = document.createElement('section'); dialog.className = 'note-modal-card';
      if (options.className) dialog.classList.add(options.className);
      dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
      const heading = document.createElement('h2'); heading.id = 'relatum-note-modal-title'; heading.textContent = title;
      dialog.setAttribute('aria-labelledby', heading.id); dialog.append(heading);
      let finished = false, frame = 0, initialFocus;
      const valid = () => noteWorkspaceVisible() && state.current === previousDocument && state.activeTab === previousTab
        && (!options.isCurrent || options.isCurrent());
      const finish = (value, restoreFocus = true) => {
        if (finished) return;
        finished = true; cancelAnimationFrame(frame);
        options.onClose?.();
        document.removeEventListener('keydown', keydown, true);
        document.removeEventListener('focusin', focusin, true);
        if (activeNoteModal === session) activeNoteModal = null;
        overlay.remove();
        const current = valid();
        if (restoreFocus && current && previousFocus?.isConnected && previousFocus.getClientRects().length) previousFocus.focus({ preventScroll: true });
        resolve(current ? value : cancelValue);
      };
      const session = { cancel: restoreFocus => finish(cancelValue, restoreFocus) };
      const focusin = event => {
        if (activeNoteModal === session && noteWorkspaceVisible() && !dialog.contains(event.target)) initialFocus.focus({ preventScroll: true });
      };
      const keydown = event => {
        if (activeNoteModal !== session) return;
        if (!dialog.contains(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); initialFocus.focus({ preventScroll: true }); return; }
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); finish(cancelValue); }
        else if (event.key === 'Tab') {
          event.preventDefault(); event.stopImmediatePropagation();
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          const fields = Array.from(dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex="0"]')).filter(node => node.getClientRects().length);
          const index = fields.indexOf(document.activeElement);
          fields[(index + (event.shiftKey ? -1 : 1) + fields.length) % fields.length]?.focus();
        } else if (event.key === 'F2' || (event.ctrlKey || event.metaKey) && !event.altKey
            && (/^[ntws1-9]$/i.test(event.key) || event.shiftKey && event.key.toLowerCase() === 'f')) {
          event.preventDefault(); event.stopImmediatePropagation();
        }
      };
      initialFocus = content(dialog, finish);
      overlay.append(dialog); modalHost.replaceChildren(overlay); activeNoteModal = session;
      // Focus immediately: waiting for the entrance frame lets typing reach the note.
      document.addEventListener('keydown', keydown, true);
      document.addEventListener('focusin', focusin, true);
      overlay.addEventListener('keydown', event => event.stopPropagation());
      if (options.backdropClose) {
        let down = null;
        overlay.addEventListener('pointerdown', event => {
          down = event.target === overlay && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
        });
        overlay.addEventListener('pointerup', event => {
          if (down && down.id === event.pointerId && event.target === overlay
              && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 6) finish(cancelValue);
          down = null;
        });
        overlay.addEventListener('pointercancel', () => { down = null; });
      }
      initialFocus.focus({ preventScroll: true });
      if (initialFocus.tagName === 'INPUT') initialFocus.select();
      frame = requestAnimationFrame(() => { if (activeNoteModal === session) overlay.classList.add('visible'); });
    });
  }
  function openImagePreview(payload) {
    if (!noteWorkspaceVisible() || !state.current || state.current.path !== payload.notePath
        || state.viewMode !== 'live' || editorInputPending()) return;
    closeContextMenu({ instant: true });
    const documentState = state.current;
    let dispose = () => {};
    return promptNoteModal(language() === 'en' ? 'Image preview' : '图片查看', null, (dialog, finish) => {
      const stage = document.createElement('div'); stage.className = 'note-image-preview-stage';
      const picture = document.createElement('div'); picture.className = 'note-image-preview-picture'; picture.hidden = true;
      const image = document.createElement('img'); image.alt = payload.alt || ''; image.draggable = false; image.decoding = 'async';
      picture.append(image);
      if (payload.imageText) {
        picture.style.setProperty('--note-image-text-unit', payload.textUnit || '4px');
        picture.style.setProperty('--note-image-text-scale', payload.textScale || '1');
        picture.append(payload.imageText);
      }
      const status = document.createElement('p'); status.className = 'note-image-preview-status'; status.setAttribute('role', 'status');
      const toolbar = document.createElement('div'); toolbar.className = 'note-image-preview-toolbar';
      let disposed = false, ready = false, failed = false, frame = 0, drag = null;
      let width = 0, height = 0, baseWidth = 0, baseHeight = 0, fit = 1, zoom = 1, x = 0, y = 0;
      const current = () => !disposed && state.current === documentState && state.viewMode === 'live' && noteWorkspaceVisible();
      const button = (name, paths, action) => {
        const control = document.createElement('button'); control.type = 'button'; control.dataset.imagePreviewAction = name;
        control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
        control.addEventListener('click', action); return control;
      };
      const close = button('close', '<path d="m6 6 12 12M6 18 18 6"/>', () => finish(null));
      close.className = 'note-image-preview-close';
      const out = button('out', '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4M7.5 10.5h6"/>', () => scale(zoom / 1.25));
      const inside = button('in', '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4M7.5 10.5h6m-3-3v6"/>', () => scale(zoom * 1.25));
      const reset = button('reset', '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>', () => { zoom = 1; x = y = 0; measure(); });
      toolbar.append(out, inside, reset); stage.append(picture, status); dialog.append(stage, close, toolbar);
      const labels = () => {
        const en = language() === 'en';
        dialog.querySelector('h2').textContent = en ? 'Image preview' : '图片查看';
        for (const [node, zh, english] of [[close, '关闭', 'Close'], [out, '缩小', 'Zoom out'],
          [inside, '放大', 'Zoom in'], [reset, '完整显示', 'Fit image']]) {
          node.dataset.uiTooltip = en ? english : zh;
          node.dataset.uiTooltipSource = node.dataset.uiTooltip;
          node.setAttribute('aria-label', en ? english : zh);
        }
        status.textContent = failed ? (en ? 'Image could not be loaded' : '图片无法加载') : (en ? 'Loading image…' : '正在加载图片…');
      };
      const paint = () => {
        frame = 0;
        if (!current() || !ready) return;
        const sx = baseWidth * fit * zoom, sy = baseHeight * fit * zoom;
        const limitX = Math.max(0, (sx - width) / 2), limitY = Math.max(0, (sy - height) / 2);
        x = Math.max(-limitX, Math.min(limitX, x)); y = Math.max(-limitY, Math.min(limitY, y));
        picture.style.transform = `translate(${x}px, ${y}px) scale(${fit * zoom})`;
        stage.classList.toggle('can-pan', limitX > 0 || limitY > 0);
        out.disabled = zoom <= .25; inside.disabled = zoom >= 8;
      };
      const schedule = () => { if (!frame && current()) frame = requestAnimationFrame(paint); };
      function measure() {
        if (!current() || !ready) return;
        const rect = stage.getBoundingClientRect(), oldFit = fit;
        width = rect.width; height = rect.height;
        if (!width || !height) return;
        fit = Math.min(width / baseWidth, height / baseHeight);
        x *= fit / oldFit; y *= fit / oldFit; schedule();
      }
      function scale(next, point) {
        if (!current() || !ready) return;
        const previous = zoom;
        zoom = Math.max(.25, Math.min(8, next));
        const px = point ? point.x - width / 2 : 0, py = point ? point.y - height / 2 : 0;
        x = px - (px - x) * zoom / previous; y = py - (py - y) * zoom / previous;
        schedule();
      }
      const loaded = () => {
        if (!current() || !image.naturalWidth || !image.naturalHeight) return;
        ready = true; status.hidden = true; picture.hidden = false;
        baseWidth = payload.width || image.naturalWidth; baseHeight = payload.height || image.naturalHeight;
        picture.style.width = baseWidth + 'px'; picture.style.height = baseHeight + 'px';
        out.disabled = inside.disabled = reset.disabled = false;
        measure();
      };
      const error = () => { if (current()) { failed = true; labels(); } };
      const endDrag = () => {
        if (!drag) return;
        const id = drag.id; drag = null; stage.classList.remove('is-panning');
        try { if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id); } catch (_) {}
      };
      stage.addEventListener('wheel', event => {
        event.preventDefault(); event.stopPropagation();
        const rect = stage.getBoundingClientRect(), delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
        scale(zoom * Math.exp(-Math.max(-300, Math.min(300, delta)) * .002), { x: event.clientX - rect.left, y: event.clientY - rect.top });
      }, { passive: false });
      stage.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !ready || !stage.classList.contains('can-pan') || drag) return;
        event.preventDefault(); endDrag();
        drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x, y };
        stage.classList.add('is-panning'); stage.setPointerCapture(event.pointerId);
      });
      stage.addEventListener('pointermove', event => {
        if (!drag || event.pointerId !== drag.id) return;
        x = drag.x + event.clientX - drag.startX; y = drag.y + event.clientY - drag.startY; schedule();
      });
      stage.addEventListener('pointerup', event => {
        if (!drag || event.pointerId !== drag.id) return;
        x = drag.x + event.clientX - drag.startX; y = drag.y + event.clientY - drag.startY;
        schedule(); endDrag();
      });
      stage.addEventListener('pointercancel', endDrag); stage.addEventListener('lostpointercapture', endDrag);
      window.addEventListener('blur', endDrag);
      window.addEventListener('resize', measure);
      document.addEventListener('relatum:languagechange', labels);
      image.addEventListener('load', loaded); image.addEventListener('error', error);
      labels(); out.disabled = inside.disabled = reset.disabled = true;
      image.src = payload.url;
      frame = requestAnimationFrame(() => { frame = 0; if (image.complete && image.naturalWidth) loaded(); });
      dispose = () => {
        disposed = true; cancelAnimationFrame(frame); frame = 0; endDrag();
        window.removeEventListener('blur', endDrag); window.removeEventListener('resize', measure);
        document.removeEventListener('relatum:languagechange', labels);
        image.removeEventListener('load', loaded); image.removeEventListener('error', error); image.removeAttribute('src');
        picture.replaceChildren();
      };
      return close;
    }, { className: 'note-image-preview', backdropClose: true, onClose: () => dispose(),
      isCurrent: () => state.viewMode === 'live' });
  }
  function canvasNameInput(name) {
    return promptNoteModal(tr('rename'), null, (dialog, finish) => {
      const input = document.createElement('input'); input.className = 'note-tree-rename'; input.value = name.replace(/\.canvas$/i, ''); input.setAttribute('aria-label', tr('rename'));
      const actions = document.createElement('footer'); actions.className = 'note-modal-actions';
      actions.append(contextButton(tr('cancel'), () => finish(null)), contextButton(tr('rename'), () => { if (input.value.trim()) finish(input.value.trim()); }));
      input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 && !event.ctrlKey && !event.metaKey && !event.altKey && input.value.trim()) { event.preventDefault(); finish(input.value.trim()); } });
      dialog.append(input, actions); return input;
    });
  }
  function confirmNoteDatabase(message, isCurrent, editing = false, heading) {
    const english = language() === 'en';
    return promptNoteModal(heading || (english ? 'Database' : '数据库'), false, (dialog, finish) => {
      const description = document.createElement('p');
      description.textContent = message[english ? 1 : 0];
      const actions = document.createElement('footer'); actions.className = 'note-modal-actions';
      const cancel = contextButton(tr('cancel'), () => finish(false));
      const action = editing ? (english ? 'Delete' : '删除') : (english ? 'Move to Recycle Bin' : '移到系统回收站');
      const confirm = contextButton(action, () => finish(true), true);
      confirm.classList.add('note-database-confirm-primary');
      actions.append(cancel, confirm);
      dialog.append(description, actions);
      return cancel;
    }, { className: 'note-database-confirm', isCurrent });
  }
  function confirmPdfAnnotationReload(isCurrent) {
    const english = language() === 'en';
    return promptNoteModal(english ? 'Reload PDF annotations' : '重新载入 PDF 批注', false, (dialog, finish) => {
      const description = document.createElement('p');
      description.textContent = english ? 'Reloading will discard the unsaved annotation draft in this window.'
        : '重新载入将丢弃此窗口中尚未保存的批注草稿。';
      const actions = document.createElement('footer'); actions.className = 'note-modal-actions';
      const cancel = contextButton(tr('cancel'), () => finish(false));
      actions.append(cancel, contextButton(english ? 'Reload' : '重新载入', () => finish(true)));
      dialog.append(description, actions);
      return cancel;
    }, { isCurrent, className: 'note-html-cleanup' });
  }

  async function openDatabaseManager(database, path, current) {
    let catalog = await database.list(path);
    if (!current()) return;
    const english = language() === 'en';
    const caption = (zh, en) => english ? en : zh;
    return promptNoteModal(caption('删除数据库', 'Delete databases'), false, (dialog, finish) => {
      const note = document.createElement('p');
      note.textContent = path;
      const list = document.createElement('div'); list.className = 'note-database-manager-list';
      const status = document.createElement('p'); status.setAttribute('role', 'status');
      status.className = 'note-database-manager-status'; status.hidden = true;
      const actions = document.createElement('footer'); actions.className = 'note-modal-actions';
      const selection = new Set();
      let busy = false, purgeMode = false;
      const message = text => { status.textContent = text; status.hidden = !text; };
      const close = contextButton(tr('cancel'), () => finish(false));
      close.classList.add('note-database-confirm-secondary');
      const back = contextButton(caption('返回', 'Back'), () => { purgeMode = false; render(); all.focus(); });
      const all = contextButton(caption('删除全部表格和共享附件…', 'Delete all tables and shared attachments…'), () => {
        purgeMode = true; render(); back.focus();
      }, true);
      const remove = contextButton('', () => void submit(), true);
      remove.classList.add('note-database-confirm-primary');
      remove.dataset.noteAction = 'confirm-database-delete';
      all.dataset.noteAction = 'purge-databases';
      const alive = () => current() && dialog.isConnected;
      function updateButtons() {
        remove.textContent = purgeMode ? caption('永久删除全部', 'Permanently delete all')
          : caption(`永久删除所选（${selection.size}）`, `Permanently delete selected (${selection.size})`);
        remove.disabled = busy || (!purgeMode && !selection.size);
        close.disabled = back.disabled = busy;
        all.disabled = busy || catalog.cleanupPending || !(catalog.tables.length || catalog.fileCount || catalog.registeredCount);
        list.querySelectorAll('input').forEach(input => { input.disabled = busy; });
        dialog.setAttribute('aria-busy', String(busy));
      }
      function render() {
        list.replaceChildren();
        if (purgeMode) {
          const warning = document.createElement('p');
          warning.textContent = caption(`将永久删除 ${catalog.tables.length} 张表和 ${catalog.fileCount} 个共享附件文件，包括相关的 PDF 批注。此操作无法撤销。`,
            `Permanently delete ${catalog.tables.length} table(s) and ${catalog.fileCount} shared attachment file(s), including their PDF annotations. This cannot be undone.`);
          list.append(warning);
          actions.replaceChildren(back, remove);
        } else {
          const summary = document.createElement('p');
          summary.textContent = catalog.cleanupPending
            ? caption('部分附件正在等待删除。关闭占用文件后，重新打开此窗口即可重试。', 'Some attachments are awaiting deletion. Close any open files, then reopen this window to retry.')
            : caption(`${catalog.tables.length} 张表 · ${catalog.fileCount} 个共享附件文件`, `${catalog.tables.length} table(s) · ${catalog.fileCount} shared attachment file(s)`);
          list.append(summary);
          for (const table of catalog.tables) {
            const row = document.createElement('label'); row.className = 'note-database-manager-row';
            const input = document.createElement('input'); input.type = 'checkbox'; input.checked = selection.has(table.id);
            const title = document.createElement('span'); title.className = 'note-database-manager-title'; title.textContent = table.name;
            const details = document.createElement('small');
            const views = table.viewCount ? caption(`${table.viewCount} 处正文引用`, `${table.viewCount} view(s) in note`) : caption('无正文引用', 'No views in note');
            details.textContent = caption(`${table.rowCount} 条记录 · 引用 ${table.attachmentCount} 个附件 · ${views}`,
              `${table.rowCount} record(s) · ${table.attachmentCount} linked attachment(s) · ${views}`);
            input.setAttribute('aria-label', table.name);
            input.addEventListener('change', () => {
              if (input.checked) selection.add(table.id); else selection.delete(table.id);
              updateButtons();
            });
            row.append(input, title, details); list.append(row);
          }
          if (catalog.tables.length) {
            const explanation = document.createElement('p');
            explanation.textContent = caption('删除所选表格会永久移除其记录和字段，共享附件仍保留。', 'Deleting selected tables permanently removes their records and fields. Shared attachments are kept.');
            list.append(explanation);
          }
          actions.replaceChildren(all, close, remove);
        }
        updateButtons();
      }
      async function submit() {
        if (busy || !alive() || remove.disabled) return;
        const action = purgeMode ? { type: 'purge', token: catalog.token } : {
          type: 'deleteTables', tables: catalog.tables.filter(table => selection.has(table.id)).map(({ id, revision }) => ({ id, revision })),
        };
        busy = true; message(''); updateButtons();
        try {
          if (purgeMode && (!await flushPdfAnnotations({ path, source: 'database' }) || !alive())) return;
          const result = await database.deleteTables(path, action);
          if (purgeMode && attachmentTabMount?.tab.source === 'database' && attachmentTabMount.tab.path === path) {
            releaseAttachmentTab();
            syncAttachmentTab();
          }
          if (!alive()) return;
          if (result.cleanupPending) showToast(caption('表格已删除，部分附件正在等待解除占用。', 'The tables were deleted. Some attachments are still awaiting release.'));
          finish(true);
        } catch (error) {
          if (!alive()) return;
          message(error.message || tr('saveFailed'));
          if (error.code === 'revision_conflict') {
            try { catalog = await database.list(path); } catch (_) { finish(false); return; }
            if (!alive()) return;
            selection.clear(); purgeMode = false; render();
          }
        } finally {
          busy = false;
          if (alive()) { updateButtons(); (purgeMode ? back : close).focus(); }
        }
      }
      dialog.append(note, list, status, actions);
      render();
      return close;
    }, { className: 'note-database-manager', isCurrent: current });
  }

  async function manageNoteDatabase(path, action) {
    if (noteDatabaseManagement || noteMovePromise || !noteWorkspaceVisible()) return;
    noteDatabaseManagement = true;
    const source = state.current, activeTab = state.activeTab, epoch = noteVisibilityEpoch;
    const current = () => state.current === source && state.activeTab === activeTab && epoch === noteVisibilityEpoch
      && noteWorkspaceVisible() && !noteMovePromise;
    try {
      const database = await loadNoteDatabase();
      if (editorInputPending()) await whenEditorInputSettled();
      if (!current() || !await database.whenInputSettled(path)) return;
      const target = source?.path === path ? source : state.documentCache.get(path);
      if (!current() || target && !(await flushSave(target)) || !current()) return;
      if (action === 'remove') await openDatabaseManager(database, path, current);
      else if (await flushPdfAnnotations({ path, source: 'database' }) && current()) {
        const protectedIds = () => Array.from(attachmentTabs.values())
          .filter(tab => tab.source === 'database' && tab.path === path).map(tab => tab.id);
        await database.cleanup(path, message => current() && confirmNoteDatabase(message, current, false,
          language() === 'en' ? 'Clean up unused database attachments' : '清理未使用的数据库附件'), protectedIds);
      }
    } catch (error) {
      if (current()) showToast(error.message || tr('saveFailed'), 'error');
    } finally {
      if (!state.tabs.includes(path)) noteDatabase?.clear(path);
      noteDatabaseManagement = false;
    }
  }

  async function cleanupUnusedEmbed(path, kind) {
    const pdf = kind === 'pdf', type = pdf ? 'PDF' : 'HTML';
    const api = window.pywebview?.api;
    if (typeof (pdf ? api?.note_pdf_cleanup : api?.note_html) !== 'function'
        || noteEmbedCleaning || noteHtmlImporting || pdfImport || state.assetCleanupBusy
        || state.imageTextBusy || noteMovePromise || !noteWorkspaceVisible()) return;
    const source = state.current, tab = state.activeTab, epoch = noteVisibilityEpoch;
    const current = () => state.current === source && state.activeTab === tab && noteVisibilityEpoch === epoch
      && noteWorkspaceVisible() && !noteMovePromise;
    const text = (zh, en) => language() === 'en' ? en : zh;
    const protectedIds = () => Array.from(attachmentTabs.values())
      .filter(item => item.kind === 'pdf' && item.source !== 'database' && item.path === path).map(item => item.id);
    const run = (action, token) => pdf ? api.note_pdf_cleanup(action, path, token || null, protectedIds())
      : api.note_html(action, path, token);
    const title = text('清理未使用的 ' + type, 'Clean up unused ' + type);
    noteEmbedCleaning = true;
    try {
      if (editorInputPending()) await whenEditorInputSettled();
      if (!current() || editorInputPending()) return;
      const target = source?.path === path ? source : state.documentCache.get(path);
      const relevant = pdf ? new Set([state.current, ...state.documentCache.values()]) : [target];
      for (const note of relevant) {
        if (note && hasPendingEdits(note) && (!current() || !await flushSave(note))) throw new Error(tr('saveFailed'));
      }
      if (pdf && !await flushPdfAnnotations({ path, source: 'embed' })) return;
      while (current()) {
        const plan = await run('plan-cleanup');
        if (!current()) return;
        if (plan.status !== 'ok') throw new Error(text('无法读取 ' + type + ' 附件。', 'Unable to read ' + type + ' attachments.'));
        if (!plan.names.length) {
          showToast(text('没有需要清理的 ' + type + ' 文件。', 'No unused ' + type + ' files to clean up.'));
          return;
        }
        const confirmed = await promptNoteModal(title, false, (dialog, finish) => {
          const list = document.createElement('ul'); list.className = 'note-html-cleanup-list';
          const files = pdf ? plan.files : plan.names.map(name => ({ name }));
          for (const file of files) {
            const item = document.createElement('li'); item.textContent = file.name;
            if (file.annotated) {
              const badge = document.createElement('small'); badge.className = 'note-pdf-cleanup-annotated';
              badge.textContent = text('含批注', 'Annotated'); item.append(badge);
            }
            list.append(item);
          }
          const actions = document.createElement('footer'); actions.className = 'note-modal-actions';
          const cancel = contextButton(tr('cancel'), () => finish(false));
          const recycle = contextButton(text('移到系统回收站', 'Move to Recycle Bin'), () => finish(true));
          recycle.className = 'note-html-cleanup-primary';
          actions.append(cancel, recycle);
          dialog.append(list, actions);
          return cancel;
        }, { isCurrent: current, className: 'note-html-cleanup' });
        if (!confirmed || !current()) return;
        if (editorInputPending() || Array.from(relevant).some(note => note && hasPendingEdits(note))) {
          throw new Error(text('笔记已更改，请重新打开清理。', 'The note changed. Reopen cleanup to review the files.'));
        }
        const result = await run('recycle-cleanup', plan.token);
        const attachment = attachmentTabs.get(state.activeTab);
        if (attachment?.kind === kind && attachment.path === path && result.recycledIds?.includes(attachment.id)) {
          releaseAttachmentTab(); syncAttachmentTab();
        }
        if (!current()) return;
        if (result.status !== 'ok') {
          if (pdf && result.code === 'note_changed') {
            showToast(text('附件或引用已变化，请确认更新后的列表。', 'Attachments or references changed. Review the updated list.'));
            continue;
          }
          throw new Error(result.code === 'note_changed'
            ? text('笔记或附件已更改，请重新打开清理。', 'The note or attachments changed. Reopen cleanup to review the files.')
            : text('无法回收 ' + type + ' 附件。', 'Unable to recycle ' + type + ' attachments.'));
        }
        const { recycledCount, failedCount } = result;
        showToast(failedCount
          ? text('已回收 ' + recycledCount + ' 个 ' + type + ' 文件，' + failedCount + ' 个未能回收。',
            'Recycled ' + recycledCount + ' ' + type + ' file(s). ' + failedCount + ' could not be recycled.')
          : text('已回收 ' + recycledCount + ' 个 ' + type + ' 文件。',
            'Moved ' + recycledCount + ' ' + type + ' file(s) to the Recycle Bin.'), failedCount ? 'warning' : '');
        return;
      }
    } catch (error) {
      if (current()) showToast(error.message, 'error');
    } finally { noteEmbedCleaning = false; }
  }

  async function importPdfEmbed(context) {
    if (pdfImport || noteEmbedCleaning || !state.current) return;
    const note = state.current, path = note.path, mode = state.viewMode, visibility = noteVisibilityEpoch;
    const openSequence = state.openSeq, command = 'insert:pdf-embed';
    const current = () => state.current === note && note.path === path && state.viewMode === mode
      && state.openSeq === openSequence && visibility === noteVisibilityEpoch && noteWorkspaceVisible()
      && !state.openingPath && !noteMovePromise && liveEditor?.queryCommand(command, context).enabled;
    const controller = new AbortController(), { signal } = controller;
    pdfImport = { current, abort: () => controller.abort() };
    const picker = document.createElement('input');
    picker.type = 'file'; picker.accept = '.pdf,application/pdf'; picker.hidden = true;
    root.append(picker);
    const bilingual = (zh, en) => language() === 'en' ? en : zh;
    try {
      const file = await new Promise(resolve => {
        picker.addEventListener('change', () => resolve(picker.files[0]), { once: true, signal });
        picker.addEventListener('cancel', () => resolve(null), { once: true, signal });
        signal.addEventListener('abort', () => resolve(null), { once: true });
        picker.click();
      });
      picker.remove();
      if (!file || !current()) return;
      if (!/\.pdf$/i.test(file.name)) throw new Error(bilingual('请选择 .pdf 文件。', 'Choose a .pdf file.'));
      if (file.size > 100 * 1024 * 1024) throw new Error(bilingual('PDF 超过 100 MiB。', 'The PDF exceeds 100 MiB.'));
      if (!await flushSave(note) || !current()) return;
      const query = new URLSearchParams({ note: path, name: file.name, revision: note.revision });
      const response = await fetch('/api/note-pdf/import?' + query, {
        method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file, signal,
      });
      const result = await response.json();
      if (!current()) return;
      if (!response.ok) throw new Error(result.error);
      if (liveEditor.executeCommand(command, context, result.id)) {
        if (bodyMenuContext === context) closeContextMenu();
        await flushSave(note);
      }
    } catch (error) {
      if (current() && !signal.aborted) showToast(error.message || bilingual('无法插入 PDF。', 'Unable to insert the PDF.'), 'error');
    } finally {
      picker.remove(); controller.abort(); pdfImport = null;
    }
  }

  async function importHtmlEmbed(context) {
    if (noteHtmlImporting || noteEmbedCleaning || !state.current) return;
    const note = state.current, path = note.path, mode = state.viewMode, visibility = noteVisibilityEpoch;
    const command = 'insert:html-embed';
    const current = () => state.current === note && note.path === path && state.viewMode === mode
      && noteWorkspaceVisible() && visibility === noteVisibilityEpoch && !state.openingPath && !noteMovePromise
      && liveEditor.queryCommand(command, context).enabled;
    noteHtmlImporting = true;
    try {
      await loadNoteHtmlEmbeds();
      if (!current()) return;
      if (!await window.RelatumNoteHtmlEmbed.checkSupport()) {
        if (current()) showToast(language() === 'en' ? 'Update WebView2 to use offline HTML embeds.' : '请更新 WebView2 以使用离线 HTML 嵌入。', 'error');
        return;
      }
      if (!current() || !await flushSave(note) || !current()) return;
      const result = await window.pywebview.api.note_html('import', path, note.revision);
      if (!current()) return;
      if (result.status === 'ok' && liveEditor.executeCommand(command, context, result.id)) {
        closeContextMenu();
        await flushSave(note);
      } else if (result.status !== 'cancelled') showHtmlImportError(result.code);
    } finally { noteHtmlImporting = false; }
  }

  async function renameCanvas(target) {
    if (target?.session && !target.path) {
      const adapter = target, documentState = state.current;
      target = { path: adapter.session.path, session: adapter.session,
        isCurrent: () => noteWorkspaceVisible() && state.current === documentState && adapter.frame.isConnected };
    }
    if (!target?.path || noteMovePromise || !target.isCurrent()) return;
    const name = await canvasNameInput(baseName(target.path));
    if (!name || !target.isCurrent()) return;
    const operation = (async () => {
      if (editorInputPending()) await whenEditorInputSettled();
      if (!(await flushCanvases()) || !target.isCurrent()) return false;
      stopExternalSync(); stopDocumentPrefetch(); state.externalSeq++; state.refreshSeq++;
      setNoteMoveInputLocked(true);
      if (!(await flushSave(state.current, true))) return false;
      for (const cached of state.documentCache.values()) if (cached !== state.current && hasPendingEdits(cached) && !(await flushSave(cached, true))) return false;
      if (!target.isCurrent()) return false;
      const source = target.path;
      const file = target.session || await request('/api/notes-canvas/read?path=' + encodeURIComponent(source));
      if (!target.isCurrent()) return false;
      const result = await post('/api/notes-canvas/rename', { path: source, name, revision: file.revision });
      window.RelatumNoteCanvas?.renameSession(source, result);
      // Project every history branch even when the current note has no reference:
      // its redo branch may still contain an inserted canvas.
      if (liveEditor && state.current) {
        await liveEditor.rewriteCanvasHistory(result.renamed, state.current.path);
        if (result.noteRevisions?.[state.current.path]) state.current.revision = result.noteRevisions[state.current.path];
        state.current.countedGeneration = 0;
        rememberEditorState(state.current);
      }
      state.documentCache.forEach((cached, path) => {
        if (cached !== state.current && result.rewritten.includes(path) && !hasPendingEdits(cached)) {
          state.documentCache.delete(path); dropParkedSurfaces(path);
        }
      });
      try { await syncMovedDocument(); }
      catch (error) { showToast(error.message || tr('readFailed'), 'error'); }
      if (noteBrowser) noteBrowser.invalidate();
      return true;
    })();
    noteMovePromise = operation; noteMovePaths = null;
    try { return await operation; }
    catch (error) { showToast(error.message || tr('moveFailed'), 'error'); return false; }
    finally {
      if (noteMovePromise === operation) { noteMovePromise = null; setNoteMoveInputLocked(false); scheduleExternalSync(); scheduleDocumentPrefetch(); }
    }
  }
  async function recycleCanvasFile(target) {
    if (noteMovePromise || state.assetCleanupBusy || state.imageTextBusy || state.recycleRunning || !target.isCurrent()) return false;
    state.assetCleanupBusy = true;
    stopExternalSync(); stopDocumentPrefetch(); clearTimeout(state.saveTimer); clearTimeout(state.retryTimer);
    const operation = (async () => {
      await whenEditorInputSettled();
      if (!target.isCurrent()) return false;
      root.inert = true; setNoteMoveInputLocked(true);
      await state.externalSyncChain;
      if (!(await flushSave(state.current, true)) || !target.isCurrent()) return false;
      const result = await post('/api/notes-canvas/trash-file', { path: target.path });
      await window.RelatumNoteCanvas?.removeSession(result.path, { missing: true });
      noteBrowser?.invalidate();
      showToast(tr('recycled'));
      return true;
    })();
    noteMovePromise = operation; noteMovePaths = null;
    try { return await operation; }
    catch (error) { showToast(error.message || tr('recycle'), 'error'); return false; }
    finally {
      root.inert = false; state.assetCleanupBusy = false;
      if (noteMovePromise === operation) { noteMovePromise = null; setNoteMoveInputLocked(false); }
      scheduleExternalSync(); scheduleDocumentPrefetch();
    }
  }
  function fitBodyMenu(menu, x, y) {
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8)) + 'px';
  }
  function menuButtons(menu) { return Array.from(menu.children).filter((item) => item.tagName === 'BUTTON' && !item.disabled); }
  function closeBodySubmenu(options = {}) {
    cancelAnimationFrame(submenuFrame); clearTimeout(submenuTimer); submenuFrame = submenuTimer = 0;
    closingSubmenu?.remove(); closingSubmenu = null;
    if (bodyMenuParent) { bodyMenuParent.setAttribute('aria-expanded', 'false'); bodyMenuParent.classList.remove('is-open'); }
    const submenu = bodyMenuSubmenu;
    bodyMenuSubmenu = null; bodyMenuParent = null;
    if (!submenu) return;
    submenu.inert = true; submenu.classList.remove('is-open');
    if (options.instant || !noteWorkspaceVisible() || tabMotionPreference.matches) submenu.remove();
    else {
      closingSubmenu = submenu; submenu.classList.add('is-closing');
      submenuTimer = setTimeout(() => { submenu.remove(); if (closingSubmenu === submenu) closingSubmenu = null; submenuTimer = 0; }, 170);
    }
  }
  async function svgClipboardSize(blob, image) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const littleEndian = bytes[0] === 0xFF && bytes[1] === 0xFE || bytes[0] === 0x3C && bytes[1] === 0;
    const bigEndian = bytes[0] === 0xFE && bytes[1] === 0xFF || bytes[0] === 0 && bytes[1] === 0x3C;
    const source = new TextDecoder(littleEndian ? 'utf-16le' : bigEndian ? 'utf-16be' : 'utf-8').decode(bytes);
    const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
    const fixed = name => /^\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*(?:px|in|cm|mm|pt|pc|q)?$/i.test(svg.getAttribute(name)?.trim() || '');
    if (!fixed('width') || !fixed('height')) {
      const viewBox = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
      if (viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
        const longest = Math.max(viewBox[2], viewBox[3]);
        return viewBox.slice(2).map(side => Math.max(1, Math.round(side / longest * 1600)));
      }
    }
    return [image.naturalWidth, image.naturalHeight];
  }

  async function noteImageClipboardPng(context, signal) {
    const check = () => {
      if (signal.aborted || bodyMenuContext !== context || !noteWorkspaceVisible() || state.viewMode !== 'live'
          || state.current?.path !== context.path || !liveEditor?.queryCommand('copy', context).enabled) {
        throw new DOMException('Image copy cancelled', 'AbortError');
      }
    };
    check();
    const query = new URLSearchParams({ note: context.path, src: context.image.target, syntax: context.image.syntax || 'markdown' });
    const response = await fetch('/api/note-asset?' + query, { signal });
    check();
    if (!response.ok) throw new Error('Image unavailable');
    const blob = await response.blob();
    check();
    // PNG already has the clipboard format: do not decode or re-encode it.
    if (blob.type === 'image/png') return blob;
    const svg = blob.type === SVG_MIME;
    if (!svg && !/^image\/(?:jpeg|webp|bmp|gif)$/.test(blob.type)) throw new Error('Unsupported image type');
    let image, canvas, url;
    const cancelDecode = () => image?.removeAttribute('src');
    try {
      let width, height;
      if (svg) {
        image = new Image();
        url = URL.createObjectURL(blob);
        signal.addEventListener('abort', cancelDecode, { once: true });
        image.src = url;
        await image.decode();
        check();
        [width, height] = await svgClipboardSize(blob, image);
      } else {
        image = await createImageBitmap(blob);
        ({ width, height } = image);
      }
      check();
      if (!width || !height || width > 16384 || height > 16384 || width * height > 64 * 1024 * 1024) {
        throw new RangeError(tr('imageCopyTooLarge'));
      }
      canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const drawing = canvas.getContext('2d');
      if (!drawing) throw new Error('Canvas unavailable');
      drawing.drawImage(image, 0, 0, width, height);
      const png = await new Promise((resolve, reject) => canvas.toBlob(blob => {
        if (blob) resolve(blob); else reject(new Error('PNG conversion failed'));
      }, 'image/png'));
      check();
      return png;
    } finally {
      if (svg) {
        signal.removeEventListener('abort', cancelDecode);
        cancelDecode();
        if (url) URL.revokeObjectURL(url);
      } else image?.close();
      if (canvas) canvas.width = canvas.height = 0;
    }
  }
  async function copyBodyImage(context) {
    if (!navigator.clipboard?.write || typeof ClipboardItem !== 'function'
        || typeof ClipboardItem.supports === 'function' && !ClipboardItem.supports('image/png')) {
      throw new Error('Image clipboard unavailable');
    }
    const controller = imageCopyController = new AbortController();
    try {
      let preparationError;
      const png = noteImageClipboardPng(context, controller.signal).catch(error => { preparationError = error; throw error; });
      // A host may reject write() without consuming the promised data.
      png.catch(() => {});
      // Start write() in the click handler, before fetching/decoding loses activation.
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); }
      catch (error) { throw preparationError || error; }
    } finally {
      controller.abort();
      if (imageCopyController === controller) imageCopyController = null;
    }
  }
  async function runBodyCommand(name) {
    const context = bodyMenuContext;
    if (!context || !liveEditor || !liveEditor.queryCommand(name, context).enabled || contextMenu.getAttribute('aria-busy') === 'true') return;
    if (name === 'insert:link') {
      const editor = liveEditor, mode = state.viewMode;
      const isCurrent = () => editor === liveEditor && state.viewMode === mode && noteWorkspaceVisible();
      const text = (zh, en) => language() === 'en' ? en : zh;
      closeContextMenu({ instant: true });
      await promptNoteModal(text('插入链接', 'Insert link'), null, (dialog, finish) =>
        window.RelatumNoteLiveEditor.mountLinkFields(dialog, editor, context, {
          text, internal: true, isCurrent, close: inserted => finish(null, !inserted),
        }), { isCurrent, className: 'note-link-dialog' });
      return;
    }
    contextMenu.setAttribute('aria-busy', 'true');
    try {
      if (name === 'insert:canvas') {
        const note = state.current;
        const result = await post('/api/notes-canvas/create', { note: note.path });
        if (state.current !== note || bodyMenuContext !== context) return;
        const label = baseName(result.path).replace(/[\\\[\]]/g, '\\$&');
        const source = result.source.split('/').map(part => encodeURIComponent(part)).join('/');
        liveEditor.executeCommand(name, context, '![' + label + '|640x360](' + source + ')');
      } else if (name === 'copy' || name === 'cut') {
        if (name === 'copy' && context.image) await copyBodyImage(context);
        else {
          const text = context.selection.ranges.map((range) => context.doc.sliceString(range.from, range.to)).join('\n');
          await navigator.clipboard.writeText(text);
        }
        if (bodyMenuContext !== context) return;
        if (name === 'cut') liveEditor.executeCommand(name, context, '');
        else liveEditor.focus();
      } else if (name === 'paste' || name === 'paste-plain') {
        let clipboardText = null, clipboardHtml = '';
        if (name === 'paste' && navigator.clipboard.read) {
          let items = [];
          try { items = await navigator.clipboard.read(); } catch (error) { /* Text-only hosts still support readText. */ }
          if (bodyMenuContext !== context) return;
          const images = [];
          for (const item of items) {
            const type = item.types.find(candidate => CLIPBOARD_IMAGE_SUFFIXES.has(candidate));
            if (type) images.push(new File([await item.getType(type)], 'image.' + CLIPBOARD_IMAGE_SUFFIXES.get(type), { type }));
          }
          if (images.length) {
            await uploadImages(images, context);
            if (bodyMenuContext === context) closeContextMenu();
            return;
          }
          const textItem = items.find(item => item.types.includes('text/plain'));
          const htmlItem = textItem?.types.includes('text/html') ? textItem : items.find(item => item.types.includes('text/html'));
          try { if (textItem) clipboardText = await (await textItem.getType('text/plain')).text(); }
          catch (error) { /* Try the text-only clipboard reader below. */ }
          try {
            const html = await htmlItem?.getType('text/html');
            if (html && html.size <= CLIPBOARD_IMAGE_HTML_LIMIT) clipboardHtml = await html.text();
          } catch (error) { /* Preserve available text when rich clipboard data is unavailable. */ }
          if (bodyMenuContext !== context || !liveEditor?.queryCommand(name, context).enabled) return;
          const svgPaste = pasteClipboardSvg(clipboardText || '', clipboardHtml, context);
          if (svgPaste) {
            await svgPaste;
            if (bodyMenuContext === context) closeContextMenu();
            return;
          }
        }
        const rawText = clipboardText == null ? await navigator.clipboard.readText() : clipboardText;
        if (bodyMenuContext !== context) return;
        if (rawText) liveEditor.executeCommand(name, context, rawText, clipboardHtml);
      } else if (name === 'insert:html-embed') {
        await importHtmlEmbed(context);
      } else if (name === 'insert:pdf-embed') {
        await importPdfEmbed(context);
      } else if (name === 'insert:database') {
        const target = state.current;
        if (liveEditor.executeCommand(name, context)) {
          closeContextMenu();
          await flushSave(target);
        }
      } else liveEditor.executeCommand(name, context);
      if (bodyMenuContext === context) closeContextMenu();
    } catch (error) {
      if (name === 'copy' && context.image) {
        if (bodyMenuContext === context && noteWorkspaceVisible()) showToast(error instanceof RangeError ? error.message : tr('imageCopyFailed'), 'error');
      } else if (name === 'insert:html-embed') showHtmlImportError();
      else showToast(name === 'insert:canvas' ? error.message : language() === 'en' ? 'Clipboard unavailable. Use the keyboard shortcut.' : '无法访问剪贴板，请使用键盘快捷键。', 'error');
    } finally { if (bodyMenuContext === context) contextMenu.removeAttribute('aria-busy'); }
  }
  function showHtmlImportError(code) {
    const labels = {
      invalid_html: ['请选择非空的 UTF-8 HTML 文件。', 'Choose a non-empty UTF-8 HTML file.'],
      too_large: ['HTML 文件超过 8 MiB。', 'The HTML file exceeds 8 MiB.'],
      note_changed: ['笔记已在磁盘上更改，请同步后重试。', 'The note changed on disk. Sync it and try again.'],
    };
    showToast((labels[code] || ['无法导入 HTML 文件。', 'Unable to import the HTML file.'])[language() === 'en' ? 1 : 0], 'error');
  }
  function bodyCommandButton(name) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = bodyCommandLabel(name); button.dataset.noteCommand = name;
    if (name.startsWith('highlight-color:')) {
      const dot = document.createElement('span'); dot.className = 'note-highlight-dot'; dot.dataset.color = name.slice(16); button.prepend(dot);
    }
    const status = liveEditor.queryCommand(name, bodyMenuContext);
    button.disabled = !status.enabled;
    button.setAttribute('role', /^(paragraph:|highlight-color:)/.test(name) ? 'menuitemradio' : 'menuitem');
    if (/^(paragraph:|highlight-color:)/.test(name)) { button.setAttribute('aria-checked', String(status.checked)); button.classList.toggle('active', status.checked); }
    button.addEventListener('click', () => runBodyCommand(name));
    return button;
  }
  function openBodySubmenu(parent, focusFirst) {
    if (bodyMenuParent === parent) { if (focusFirst) menuButtons(bodyMenuSubmenu)[0]?.focus(); return; }
    closeBodySubmenu({ instant: true });
    const paragraph = parent.dataset.noteSubmenu === 'paragraph';
    const highlight = parent.dataset.noteSubmenu === 'highlight-color';
    const commands = paragraph ? ['bullet', 'ordered', 'task', 'heading-1', 'heading-2', 'heading-3', 'heading-4', 'heading-5', 'heading-6', 'body', 'quote']
      : ['link', 'table', 'database', 'callout', 'cards', 'rule', 'code-block', 'math'];
    if (!paragraph && !highlight && canvasEnabled()) commands.splice(commands.indexOf('cards'), 0, 'canvas');
    if (!paragraph && !highlight && noteHtmlHost.native()) commands.splice(commands.indexOf('rule'), 0, 'html-embed');
    if (!paragraph && !highlight) commands.splice(commands.indexOf('rule'), 0, 'pdf-embed');
    const submenu = document.createElement('div'); submenu.className = 'note-context-menu note-context-submenu';
    submenu.setAttribute('role', 'menu'); submenu.setAttribute('aria-label', parent.textContent);
    (highlight ? window.MarkdownMini.noteSyntax.highlightColors.map(item => item.id) : commands).forEach((kind, index) => {
      if (!highlight && ((paragraph && (index === 3 || index === 10)) || (!paragraph && kind === 'rule'))) submenu.appendChild(separator());
      submenu.appendChild(bodyCommandButton((highlight ? 'highlight-color:' : paragraph ? 'paragraph:' : 'insert:') + kind));
    });
    contextMenu.appendChild(submenu); bodyMenuSubmenu = submenu; bodyMenuParent = parent;
    parent.setAttribute('aria-expanded', 'true'); parent.classList.add('is-open');
    const rect = parent.getBoundingClientRect(), rootRect = contextMenu.getBoundingClientRect();
    const x = rootRect.right + submenu.offsetWidth <= window.innerWidth - 8 ? rootRect.right - 2 : rootRect.left - submenu.offsetWidth + 2;
    fitBodyMenu(submenu, x, rect.top - 6);
    if (tabMotionPreference.matches) submenu.classList.add('is-open');
    else submenuFrame = requestAnimationFrame(() => { submenuFrame = 0; if (bodyMenuSubmenu === submenu && contextOpen) submenu.classList.add('is-open'); });
    if (focusFirst) menuButtons(submenu)[0]?.focus();
  }
  function openBodyContextMenu(payload) {
    if (!state.active || !state.current || state.viewMode === 'reading' || state.imageTextBusy || state.assetCleanupBusy) return;
    if (contextOpen) { closeContextMenu(); return; }
    closeContextMenu({ instant: true }); bodyMenuContext = Object.assign({}, payload.context, { image: payload.image || null });
    const items = ['paragraph', 'insert', 'highlight-color'].map((kind) => {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = bodyCommandLabel(kind);
      button.dataset.noteSubmenu = kind; button.setAttribute('role', 'menuitem');
      button.setAttribute('aria-haspopup', 'menu'); button.setAttribute('aria-expanded', 'false');
      button.addEventListener('pointerenter', () => openBodySubmenu(button, false));
      button.addEventListener('click', (event) => openBodySubmenu(button, event.detail === 0));
      return button;
    });
    items.push(separator(), ...['cut', 'copy', 'paste', 'paste-plain', 'select-all'].map(bodyCommandButton));
    if (window.RelatumReviewCapture && state.current) {
      const {doc,selection}=liveEditor.view.state, {from,to}=selection.main;
      const text=from===to?doc.lineAt(payload.headingPosition??from).text:doc.sliceString(from,to);
      const path=state.current.path;
      if(text.trim())items.push(contextButton(language()==='en'?'Add to review':'加入复习',()=>{
        const start=from===to?doc.lineAt(payload.headingPosition??from).from:from;
        window.RelatumReviewCapture([{answer:text,source:{kind:'note',path,from:start,length:text.length}}]);
      }));
    }
    if (Number.isInteger(payload.headingPosition)) {
      const doc = liveEditor.view.state.doc, line = doc.lineAt(payload.headingPosition);
      if (liveEditor.headingSession.headingAt(line.from) || /^ {0,3}#{1,6}[ \t]+\S/.test(line.text)
          || line.text.trim() && line.number < doc.lines && /^ {0,3}(?:=+|-+)\s*$/.test(doc.line(line.number + 1).text)) {
        items.push(separator(), copyHeadingButton(line.from));
      }
    }
    if (payload.image) {
      if (liveEditor.queryCommand('image:media', bodyMenuContext).enabled) {
        const convert = bodyCommandButton('image:media'); convert.textContent = language() === 'en' ? 'Convert to media block' : '转换为图文块'; items.push(separator(), convert);
      }
      items.push(separator(), imageRevealButton(payload.image, payload.context), separator(), mediaRecycleButton(payload.image, payload.context));
    }
    if (payload.localLink) items.push(separator(), localLinkRevealButton(payload.localLink, payload.context));
    showContext(items, payload.x, payload.y, 'body'); fitBodyMenu(contextMenu, payload.x, payload.y);
    if (payload.keyboard) menuButtons(contextMenu)[0]?.focus({ preventScroll: true });
  }
  function localLinkRevealButton(target, context) {
    const owner = state.current, path = owner.path, mode = state.viewMode;
    const readingEpoch = readingHost?.dataset.noteReadingEpoch;
    const label = language() === 'en' ? 'Show in File Explorer' : '在资源管理器中显示';
    const button = contextButton(label, () => {
      if (!noteWorkspaceVisible() || state.current !== owner || owner.path !== path || state.viewMode !== mode
          || (context ? !liveEditor?.queryCommand('select-all', context).enabled
            : readingHost?.dataset.noteReadingEpoch !== readingEpoch)) return;
      openAbsoluteNoteLink(target, 'reveal');
    });
    button.dataset.noteLinkReveal = '';
    button.setAttribute('role', 'menuitem');
    button.addEventListener('pointerenter', () => closeBodySubmenu());
    return button;
  }
  function imageRevealButton(image, context) {
    const documentState = state.current, path = documentState.path;
    const readingEpoch = readingHost?.dataset.noteReadingEpoch;
    const button = contextButton(tr('openExplorer'), async () => {
      if (!noteWorkspaceVisible() || state.current !== documentState || state.current.path !== path) return;
      if (context ? state.viewMode === 'reading' || !liveEditor?.queryCommand('select-all', context).enabled
        : state.viewMode !== 'reading' || readingHost?.dataset.noteReadingEpoch !== readingEpoch) return;
      try { await post('/api/note-reveal', { kind: 'image', path, target: image.target, imageSyntax: image.syntax || 'markdown' }); }
      catch (error) { showToast(error.message || tr('revealFailed'), 'error'); }
    });
    button.setAttribute('role', 'menuitem');
    button.addEventListener('pointerenter', () => closeBodySubmenu());
    return button;
  }
  function mediaRecycleButton(image, context, adapter) {
    const documentState = state.current, path = documentState.path, mode = state.viewMode;
    const epoch = readingHost?.dataset.noteReadingEpoch, session = adapter?.session;
    const reference = adapter?.options.resolve?.();
    const current = () => noteWorkspaceVisible() && state.current === documentState && documentState.path === path
      && state.viewMode === mode && (context ? liveEditor?.queryCommand('select-all', context).enabled
        : readingHost?.dataset.noteReadingEpoch === epoch)
      && (!adapter || adapter.frame.isConnected && adapter.session === session && !!adapter.options.resolve?.()
        && adapter.options.resolve().source === reference?.source);
    const button = contextButton(tr('recycle'), () => recycleMedia({ documentState, path, mode, image, session, current }), true);
    button.disabled = !!(adapter && !session || state.assetCleanupBusy || state.imageTextBusy || noteMovePromise);
    button.setAttribute('role', 'menuitem');
    button.addEventListener('pointerenter', () => closeBodySubmenu());
    return button;
  }
  async function recycleMedia(target) {
    if (noteMovePromise || state.assetCleanupBusy || state.imageTextBusy || state.recycleRunning || !target.current()) return false;
    const documentState = target.documentState;
    state.assetCleanupBusy = true;
    stopExternalSync(); stopDocumentPrefetch(); clearTimeout(state.saveTimer); clearTimeout(state.retryTimer);
    const operation = (async () => {
      await whenEditorInputSettled();
      if (!target.current()) return false;
      root.inert = true; setNoteMoveInputLocked(true);
      await state.externalSyncChain;
      if (!target.current() || !(await flushSave(documentState, true)) || !target.current()) return false;
      const before = liveEditor ? liveEditor.snapshot().value : editorSnapshot().value;
      const result = target.session
        ? await post('/api/notes-canvas/trash', { note: target.path, noteRevision: documentState.revision,
          path: target.session.path, revision: target.session.revision })
        : await post('/api/note-image-trash', { path: target.path, revision: documentState.revision,
          target: target.image.target, imageSyntax: target.image.syntax || 'markdown' });
      if (target.session) await window.RelatumNoteCanvas?.removeSession(result.target);
      // The operation locks navigation and input; still refuse to apply to a replaced editor.
      if (state.current !== documentState || state.current.path !== target.path) return true;
      const scroll = editorSnapshot().scrollTop;
      prepareEditorForReadingEdit(documentState);
      if (liveEditor) {
        if (!liveEditor.applyMediaRemoval(result.changes, before)) throw new Error(tr('saveFailed'));
        // Reading snapshots come from documentState, rather than the hidden editor.
        documentState.content = liveEditor.snapshot().value;
      } else {
        const previous = editorSnapshot();
        fallbackEditor.value = result.content;
        const anchor = Math.min(previous.anchor, fallbackEditor.value.length), head = Math.min(previous.head, fallbackEditor.value.length);
        fallbackEditor.setSelectionRange(anchor, head);
        fallbackEditor.scrollTop = scroll;
        markChanged({ value: fallbackEditor.value, anchor, head, scrollTop: scroll });
      }
      clearTimeout(state.saveTimer); clearTimeout(state.retryTimer);
      rememberEditorState(documentState);
      documentState.revision = result.revision;
      documentState.persistedGeneration = documentState.editGeneration;
      documentState.countedGeneration = 0;
      state.loadPromises.delete(target.path); cacheDocument(documentState);
      if (target.mode === 'reading') { renderReadingDocument(readingPayload(documentState)); readingHost.scrollTop = scroll; }
      noteBrowser?.invalidate(); noteGraph?.invalidate(notebookRootForPath(target.path));
      scheduleLinksRefresh(documentState); scheduleStatistics(documentState);
      updateImageTextTools(); clearSaveError(); desktopDirty(false);
      showToast(tr('recycled'));
      return true;
    })();
    noteMovePromise = operation; noteMovePaths = null;
    try { return await operation; }
    catch (error) { showToast(error.message || tr('recycle'), 'error'); return false; }
    finally {
      root.inert = false; state.assetCleanupBusy = false;
      if (noteMovePromise === operation) { noteMovePromise = null; setNoteMoveInputLocked(false); }
      scheduleExternalSync(); scheduleDocumentPrefetch();
    }
  }
  if (contextMenu) {
    contextMenu.addEventListener('transitionend', event => {
      if (!contextOpen && event.target === contextMenu && event.propertyName === 'opacity' && Number(getComputedStyle(contextMenu).opacity) < .001) finishContextClose();
    });
    contextMenu.addEventListener('pointerdown', (event) => { if (bodyMenuContext) event.preventDefault(); });
    contextMenu.addEventListener('pointerover', (event) => {
      if (bodyMenuContext && event.target.closest('[data-note-command]')?.parentElement === contextMenu) closeBodySubmenu();
    });
    contextMenu.addEventListener('keydown', (event) => {
      if (!contextOpen) return;
      const current = document.activeElement, menu = current && current.parentElement;
      const colors = current?.closest('.note-notebook-colors');
      const buttons = menuButtons(menu === bodyMenuSubmenu ? bodyMenuSubmenu : colors || contextMenu);
      const index = buttons.indexOf(current);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); event.stopPropagation();
        const next = index < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1)
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault(); buttons[event.key === 'Home' ? 0 : buttons.length - 1]?.focus();
      } else if (event.key === 'ArrowRight' && current?.dataset.noteSubmenu) {
        event.preventDefault(); openBodySubmenu(current, true);
      } else if (event.key === 'ArrowLeft' && bodyMenuSubmenu) {
        event.preventDefault(); const parent = bodyMenuParent; closeBodySubmenu(); parent.focus();
      } else if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault(); event.stopPropagation();
        const body = !!bodyMenuContext, returnFocus = contextReturnFocus;
        closeContextMenu();
        if (body) liveEditor.focus(); else if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      }
    });
  }
  let pdfExportBusy = false;

  function waitForPdfStep(promise, milliseconds, code = 'timeout') {
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(code)), milliseconds);
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
  }

  async function printNoteInBrowser(payload, onReady) {
    const frame = document.createElement('iframe');
    frame.title = payload.language === 'en' ? 'Note for printing' : '笔记打印页';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:178mm;height:265mm;border:0;pointer-events:none';
    const controller = new AbortController();
    const close = () => controller.abort();
    const cleanup = () => {
      window.removeEventListener('pagehide', close);
      frame.remove();
    };
    window.addEventListener('pagehide', close, { once: true });
    try {
      const rendering = new Promise((resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
        frame.addEventListener('load', async () => {
          try { resolve(await frame.contentWindow.RelatumNotePrint.render(payload)); } catch (error) { reject(error); }
        }, { once: true });
        frame.src = 'note-print.html';
        document.body.append(frame);
      });
      const result = await waitForPdfStep(rendering, 90000);
      const printing = new Promise((resolve, reject) => {
        controller.signal.addEventListener('abort', resolve, { once: true });
        frame.contentWindow.addEventListener('afterprint', resolve, { once: true });
        try { frame.contentWindow.print(); } catch (error) { reject(error); }
      });
      await waitForPdfStep(printing, 300000);
      if (!controller.signal.aborted) onReady(result.warnings);
    } finally { cleanup(); }
  }

  async function exportNotePdf(path) {
    const target = state.current;
    if (pdfExportBusy || target?.path !== path || state.openingPath) return;
    pdfExportBusy = true;
    const english = language() === 'en';
    const messages = {
      size: ['笔记超过 4 MiB，无法导出。', 'The note exceeds 4 MiB.'],
      note: ['无法读取要导出的笔记。', 'The note could not be read.'],
      destination: ['请选择以 .pdf 结尾的文件名。', 'Choose a filename ending in .pdf.'],
      'destination-changed': ['目标文件已变化，请重新选择保存位置。', 'The destination changed. Choose a save location again.'],
      'image-timeout': ['图片加载超时，PDF 未生成，请重试。', 'Images took too long to load. No PDF was created. Try again.'],
      'input-timeout': ['请结束当前输入后再导出 PDF。', 'Finish the current edit before exporting the PDF.'],
      timeout: ['导出 PDF 超时，请重试。', 'PDF export timed out. Try again.'],
      busy: ['正在导出 PDF。', 'A PDF export is in progress.'],
    };
    const showError = code => {
      if (code === 'cancelled') return;
      showToast((messages[code] || ['导出 PDF 失败，请重试。', 'Could not export PDF. Try again.'])[english ? 1 : 0], 'error');
    };
    const warn = count => {
      if (count) showToast(english ? 'Some content could not be rendered. The PDF includes a note or the original source.'
        : '部分内容未能渲染，已在 PDF 中保留说明或源码。', 'warning');
    };
    try {
      if (editorInputPending()) {
        const settled = await waitForPdfStep(whenEditorInputSettled(), 5000, 'input-timeout');
        if ([settled].flat(Infinity).includes(false)) return;
      }
      if (state.current !== target || target.path !== path || state.openingPath) return;
      const value = editorSnapshot().value;
      showToast(english ? 'Preparing PDF…' : '正在准备 PDF…');
      const desktop = window.CanvasDesktop;
      if (!desktop?.exportNotePdf) {
        await printNoteInBrowser({ path, value, language: language(),
          mermaid: !window.RelatumFeatureRuntime || window.RelatumFeatureRuntime.enabled('notes.mermaid') }, warn);
        return;
      }
      const result = await waitForPdfStep(desktop.exportNotePdf(path, value, language()), 550000);
      if (result.status === 'saved') {
        if (result.warnings) warn(result.warnings);
        else showToast(english ? 'PDF saved' : 'PDF 已保存');
      } else showError(result.code || result.status);
    } catch (error) {
      showError(error?.message);
    } finally {
      pdfExportBusy = false;
      const action = contextOpen && contextMenu.querySelector('[data-note-action="export-pdf"]');
      if (action) action.disabled = !!state.openingPath;
    }
  }

  function openContextMenu(entry, x, y, options) {
    closeContextMenu({ instant: true });
    if (!entry) { showContext([contextButton(tr('newNote'), () => createEntry('note', { parent: state.notebookRoot })), contextButton(tr('newFolder'), () => createEntry('folder', { parent: state.notebookRoot })), separator(), contextButton(tr('refresh'), () => triggerExternalSync({ announce: true })), contextButton(tr('openLibrary'), () => reveal(state.notebookRoot, false))], x, y); return; }
    state.selectedPath = entry.path;
    const items = [];
    if (fileColorHost?.instance && options?.fileTree && window.RelatumNoteExtensions.read('file-colors').options.showContextMenu) {
      items.push(createColorPalette(fileColorHost.instance.get(entry.path), color => {
        closeContextMenu(); fileColorHost?.instance?.set(entry.path, color);
      }, language() === 'en' ? 'File color' : '文件颜色'),
      contextButton(language() === 'en' ? 'Clear color' : '清除颜色', () => {
        closeContextMenu(); fileColorHost?.instance?.set(entry.path, null);
      }), separator());
    }
    if (entry.kind === 'note' && options && options.viewModes) {
      items.push(
        viewModeButton('live', tr('livePreview')),
        viewModeButton('source', tr('sourceMode')),
        viewModeButton('reading', tr('readingMode')),
        separator(),
      );
    }
    if (entry.kind === 'folder') items.push(contextButton(tr('createHere'), () => createEntry('note', { parent: entry.path })), contextButton(tr('createFolderHere'), () => createEntry('folder', { parent: entry.path })), separator()); else items.push(contextButton(tr('open'), () => openNote(entry.path)));
    if (entry.kind === 'note' && options?.source === 'current-menu') {
      const pdf = contextButton(language() === 'en' ? 'Export as PDF' : '导出成 PDF', () => exportNotePdf(entry.path));
      pdf.dataset.noteAction = 'export-pdf';
      pdf.disabled = pdfExportBusy || !!state.openingPath;
      items.push(pdf);
    }
    items.push(contextButton(tr('rename'), () => beginInlineRename(entry.path, options?.renameHost || treeEl)));
    if (entry.kind === 'note') items.push(contextButton(tr('copyPath'), () => copyText(entry.path)));
    items.push(contextButton(tr('explorer'), () => reveal(entry.path, false)));
    if (entry.kind === 'note') {
      const cleanup = contextButton(language() === 'en' ? 'Clean up unused images' : '清理未使用图片', () => cleanupUnusedImages(entry.path));
      cleanup.title = language() === 'en' ? 'Permanently delete unused images in this note’s attachment folder; preserve images used by other notes'
        : '永久删除本篇笔记附件目录中未使用的图片文件；其他笔记仍在使用的图片会保留';
      cleanup.dataset.noteAction = 'cleanup-unused-images';
      cleanup.disabled = !!(state.assetCleanupBusy || state.imageTextBusy);
      items.push(contextButton(tr('assets'), () => reveal(entry.path, true)), cleanup);
      if (options?.fileTree && noteHtmlHost.native()) {
        const cleanupHtml = contextButton(language() === 'en' ? 'Clean up unused HTML' : '清理未使用的 HTML', () => cleanupUnusedEmbed(entry.path, 'html'));
        cleanupHtml.dataset.noteAction = 'cleanup-unused-html';
        cleanupHtml.disabled = !!(noteEmbedCleaning || noteHtmlImporting || pdfImport || state.assetCleanupBusy || state.imageTextBusy || noteMovePromise);
        items.push(cleanupHtml);
      }
      if (options?.fileTree && typeof window.pywebview?.api?.note_pdf_cleanup === 'function') {
        const cleanupPdf = contextButton(language() === 'en' ? 'Clean up unused PDF' : '清理未使用的 PDF', () => cleanupUnusedEmbed(entry.path, 'pdf'));
        cleanupPdf.dataset.noteAction = 'cleanup-unused-pdf';
        cleanupPdf.disabled = !!(noteEmbedCleaning || noteHtmlImporting || pdfImport || state.assetCleanupBusy || state.imageTextBusy || noteMovePromise);
        items.push(cleanupPdf);
      }
      const cleanupAttachments = contextButton(language() === 'en' ? 'Clean up unused database attachments' : '清理未使用的数据库附件', () => manageNoteDatabase(entry.path, 'cleanup'));
      const deleteDatabase = contextButton(language() === 'en' ? 'Delete database' : '删除数据库', () => manageNoteDatabase(entry.path, 'remove'), true);
      cleanupAttachments.dataset.noteAction = 'cleanup-unused-database-attachments';
      deleteDatabase.dataset.noteAction = 'delete-database';
      cleanupAttachments.disabled = deleteDatabase.disabled = !!(noteDatabaseManagement || state.assetCleanupBusy || state.imageTextBusy || noteMovePromise);
      items.push(cleanupAttachments, deleteDatabase);
    }
    items.push(separator(), contextButton(tr('recycle'), () => recycleEntry(entry), true));
    showContext(items, x, y, options && options.source);
  }

  function createColorPalette(selected, choose, label) {
    const colors = document.createElement('div'); colors.className = 'note-notebook-colors';
    colors.setAttribute('role', 'group'); colors.setAttribute('aria-label', label);
    NOTEBOOK_COLORS.forEach(color => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'note-notebook-icon'; button.dataset.color = color;
      button.setAttribute('aria-label', notebookCopy(color)); button.setAttribute('aria-pressed', String(selected === color));
      button.addEventListener('click', () => choose(color)); colors.append(button);
    });
    return colors;
  }
  function openNotebookContext(entry, x, y) {
    closeContextMenu({ instant: true });
    const hide = contextButton(notebookCopy('hide'), () => commitNotebookVisibility({ [entry.path]: false }));
    hide.disabled = notebookVisibilityBusy;
    if (!entry.path) { showContext([contextButton(tr('openExplorer'), () => reveal('', false)), hide], x, y); return; }
    const colors = createColorPalette(state.notebookColors[entry.path] || 'gray', color => {
        closeContextMenu(); state.notebookColors[entry.path] = color;
        notebookTreeEl.querySelectorAll('.note-notebook-root > .note-tree-row').forEach((row) => {
          if (row.dataset.notePath === entry.path) row.querySelector('.note-notebook-icon').dataset.color = color;
        });
        queueNotebookSettings({ colors: { [entry.path]: color } });
    }, language() === 'en' ? 'Notebook color' : '笔记本颜色');
    showContext([colors, separator(), contextButton(tr('rename'), () => beginInlineRename(entry.path, notebookTreeEl)),
      contextButton(tr('openExplorer'), () => reveal(entry.path, false)), hide, contextButton(tr('recycle'), () => recycleEntry(entry), true)], x, y);
  }
  let notebookCreateRunning = false;
  async function createNotebook() {
    if (notebookCreateRunning) return;
    notebookCreateRunning = true;
    try {
      if (!(await finishInlineTitle()) || state.renamePath && !(await finishInlineRename())) return;
      const names = new Set((findEntry(NOTEBOOK_CONTAINER)?.children || []).map((entry) => entry.name.toLowerCase()));
      let number = 1;
      while (true) {
        const name = 'Untitled' + number++;
        if (names.has(name.toLowerCase())) continue;
        let result;
        try { result = await post('/api/note-create', { kind: 'folder', parent: NOTEBOOK_CONTAINER, name, createParents: true }); }
        catch (error) { if (error.code === 'exists') continue; throw error; }
        state.entries = result.tree?.entries || state.entries; rebuildEntryIndex();
        selectNotebook(result.path, { rootTarget: true, noRender: true });
        renderTree(); break;
      }
    } catch (error) { showToast(error.message || tr('readFailed'), 'error'); }
    finally { notebookCreateRunning = false; }
  }
  function renderGuide() {
    const visible = guideContent && !guideContent.hidden && root.classList.contains('links-overlay-open') && noteWorkspaceVisible();
    if (!visible) { guideSequence++; guideController?.suspend(); return; }
    if (guideController) { guideController.show(guideTopic); return; }
    const sequence = ++guideSequence;
    if (!guideLoader) guideLoader = new Promise((resolve, reject) => {
      if (window.RelatumNoteGuide) { resolve(); return; }
      const script = document.createElement('script'); script.src = 'note-guide.js';
      const timer = setTimeout(() => finish(new Error(tr('readFailed'))), 10000);
      function finish(error) { clearTimeout(timer); script.onload = script.onerror = null; if (error || !window.RelatumNoteGuide) { script.remove(); reject(error || new Error(tr('readFailed'))); } else resolve(); }
      script.onload = () => finish(); script.onerror = () => finish(new Error(tr('readFailed'))); document.head.append(script);
    }).catch(error => { guideLoader = null; throw error; });
    guideLoader.then(() => {
      if (sequence !== guideSequence || !noteWorkspaceVisible() || guideContent.hidden || !root.classList.contains('links-overlay-open')) return;
      guideController ||= window.RelatumNoteGuide.create({ host: guideContent, language, isCurrent: () => noteWorkspaceVisible() && !guideContent.hidden && root.classList.contains('links-overlay-open'), whenSettled: whenEditorInputSettled, notify: showToast,
        quizFence: block => window.RelatumNoteLiveEditor.quizFence(block), renderFence: block => window.RelatumNoteLiveEditor.renderFence(block),
        attachCards: (host, options) => window.RelatumNoteLiveEditor.attachCards(host, options), attachQuiz: (host, options) => window.RelatumNoteLiveEditor.attachQuiz(host, options) });
      guideController.show(guideTopic);
    }).catch(error => { if (sequence === guideSequence && noteWorkspaceVisible()) showToast(error.message, 'error'); });
  }

  function ensureAI() {
    if (!aiEnabled() || !aiContent) return Promise.reject(new Error(tr('readFailed')));
    if (aiController) return Promise.resolve(aiController);
    if (!aiLoader) aiLoader = new Promise((resolve, reject) => {
      const create = () => {
        if (!window.RelatumNoteAI) { reject(new Error(tr('readFailed'))); return; }
        aiController = window.RelatumNoteAI.create({ host: aiContent, settingsHost: aiSettingsHost, language,
          isVisible: aiPresentationVisible,
          onPopoverOpen: () => {
            if (aiDialogChatVisible()) { settingsDialog.finishContentMotion(); prepareWorkspacePopover('settings'); }
            else prepareWorkspacePopover('ai');
          },
          openSettings: trigger => setNoteSettingsOpen(true, { category: 'ai', trigger }), notify: showToast });
        resolve(aiController);
      };
      function load(name, css) {
        if (css && document.querySelector('link[href="' + name + '"]')?.sheet) return Promise.resolve();
        return new Promise((done, failed) => {
          const element = document.createElement(css ? 'link' : 'script');
          if (css) { element.rel = 'stylesheet'; element.href = name; } else element.src = name;
          const finish = error => { clearTimeout(timer); element.onload = element.onerror = null; if (error) { element.remove(); failed(new Error(tr('readFailed'))); } else done(); };
          const timer = setTimeout(() => finish(true), 10000);
          element.onload = () => finish(false); element.onerror = () => finish(true); document.head.append(element);
        });
      }
      Promise.all([loadNoteChoices(),
        load('note-ai.js', false, () => !!window.RelatumNoteAI), load('note-ai.css', true)]).then(create).catch(reject);
    }).catch(error => { aiLoader = null; throw error; });
    return aiLoader;
  }
  function aiDialogChatVisible() {
    return !!(settingsDialog?.isOpen && aiSettingsCategory === 'ai-chat' && aiChatHost && !aiChatHost.hidden);
  }
  function aiPresentationVisible() {
    return !aiPageHiding && aiEnabled() && noteWorkspaceVisible() && (aiDialogChatVisible()
      || !settingsDialog?.dialog.open && aiContent && !aiContent.hidden && root.classList.contains('links-overlay-open'));
  }
  function renderAI() {
    const sequence = ++aiSequence;
    if (aiDialogReturning && settingsDialog?.dialog.open && !aiPageHiding && noteWorkspaceVisible()) return;
    if (!aiPresentationVisible()) { aiController?.suspend(); return; }
    const inDialog = aiDialogChatVisible();
    const isCurrent = () => sequence === aiSequence && aiPresentationVisible() && aiDialogChatVisible() === inDialog;
    ensureAI().then(ai => {
      if (isCurrent()) return ai.present({ container: inDialog ? aiChatHost : aiContent,
        portal: inDialog ? settingsDialog.dialog : document.body, isCurrent,
        whenSettled: () => inDialog ? settingsDialog.whenContentSettled() : Promise.resolve() });
    })
      .catch(error => { if (sequence === aiSequence && noteWorkspaceVisible()) showToast(error.message, 'error'); });
  }
  function updateSidePanel() {
    const pages = sidePages();
    if (!graphPresentation && !pages.includes(state.sideMode)) state.sideMode = pages[0] || 'notebooks';
    if (!pages.length || graphPresentation && !pages.includes('notebooks')) root.classList.remove('links-overlay-open');
    const open = root.classList.contains('links-overlay-open');
    const selectedMode = effectiveSideMode();
    if (sidePane) { sidePane.inert = !open; sidePane.setAttribute('aria-label', language() === 'en' ? 'Note sidebar' : '笔记侧栏'); }
    $('.note-side-modes')?.setAttribute('aria-label', language() === 'en' ? 'Sidebar view' : '侧栏视图');
    if (sideTitle) sideTitle.textContent = notebookCopy(selectedMode);
    if (notebooksContent) notebooksContent.hidden = selectedMode !== 'notebooks';
    if (linksContent) linksContent.hidden = selectedMode !== 'links';
    if (canvasSettingsContent) canvasSettingsContent.hidden = selectedMode !== 'canvas';
    if (guideContent) { guideContent.hidden = selectedMode !== 'guide'; renderGuide(); }
    if (aiContent) { aiContent.hidden = selectedMode !== 'ai'; renderAI(); }
    if (outlineContent) { outlineContent.hidden = selectedMode !== 'outline'; outlineContent.setAttribute('aria-label', notebookCopy('outline')); }
    ['notebooks', 'links', 'canvas', 'guide', 'outline', 'ai'].forEach((mode) => {
      const button = $('[data-note-action="side-' + mode + '"]');
      if (button) { button.textContent = notebookCopy(mode); button.setAttribute('aria-pressed', String(selectedMode === mode)); button.hidden = graphPresentation && mode !== 'notebooks' || !pages.includes(mode); }
    });
    const nav = $('.note-side-modes');
    const ordered = sidePreferences?.available() || pages;
    ordered.forEach((mode, index) => {
      const button = $('[data-note-action="side-' + mode + '"]');
      if (button && nav.children[index] !== button) nav.insertBefore(button, nav.children[index] || null);
    });
    if (open) {
      const button = $('[data-note-action="side-' + selectedMode + '"]');
      if (button) {
        const nav = button.parentElement, parent = nav.getBoundingClientRect(), rect = button.getBoundingClientRect();
        if (rect.left < parent.left) nav.scrollLeft += rect.left - parent.left;
        else if (rect.right > parent.right) nav.scrollLeft += rect.right - parent.right;
      }
    }
    const toggle = $('[data-note-action="toggle-notebooks"]');
    if (toggle) { toggle.hidden = !pages.length || graphPresentation && !pages.includes('notebooks'); toggle.setAttribute('aria-expanded', String(open)); toggle.setAttribute('aria-label', notebookCopy(open ? 'collapseSideLabel' : 'expandSideLabel')); toggle.title = notebookCopy(open ? 'collapseSide' : 'expandSide'); }
    const graphNotebooks = $('[data-note-action="graph-notebooks"]'); if (graphNotebooks) graphNotebooks.hidden = !pages.includes('notebooks');
    $('[data-note-action="graph-notebooks"]')?.setAttribute('aria-expanded', String(open));
    $('[data-role="note-side-toolbar"]')?.setAttribute('aria-label', language() === 'en' ? 'Note tools' : '笔记工具');
    ['new-notebook', 'toggle-all-notebooks'].forEach((action) => {
      const button = $('[data-note-action="' + action + '"]'); if (button) button.hidden = selectedMode !== 'notebooks';
    });
    const add = $('[data-note-action="new-notebook"]');
    if (add) { add.title = notebookCopy('create'); add.setAttribute('aria-label', add.title); }
    $('[data-note-action="close-links"]')?.setAttribute('aria-label', notebookCopy('close'));
    if (selectedMode === 'notebooks') renderNotebookTree();
    syncOutline();
  }
  let sidePopoverFrame = 0;
  let sideMotionUntil = 0;
  function positionSidePopover(popover, trigger) {
    if (!popover || popover.hidden || !trigger || !root.classList.contains('links-overlay-open')) return;
    const surface = root.getBoundingClientRect(); const anchor = trigger.getBoundingClientRect();
    const below = Math.max(0, surface.bottom - anchor.bottom - 20);
    const above = Math.max(0, anchor.top - surface.top - 20);
    const placeAbove = below < 120 && above > below;
    const available = placeAbove ? above : below;
    const setStyle = (name, value) => { if (popover.style[name] !== value) popover.style[name] = value; };
    setStyle('maxHeight', Math.min(780, available) + 'px');
    const left = Math.max(12, Math.min(anchor.right - surface.left - root.clientLeft - popover.offsetWidth, root.clientWidth - popover.offsetWidth - 12));
    const wantedTop = placeAbove ? anchor.top - surface.top - root.clientTop - popover.offsetHeight - 8 : anchor.bottom - surface.top - root.clientTop + 8;
    const top = Math.max(12, Math.min(wantedTop, root.clientHeight - popover.offsetHeight - 12));
    setStyle('left', left + 'px'); setStyle('top', top + 'px');
  }
  function scheduleSidePopoverPosition() {
    if (sidePopoverFrame) return;
    sidePopoverFrame = requestAnimationFrame(() => {
      sidePopoverFrame = 0;
      if (!state.active || !root.classList.contains('links-overlay-open')) return;
      positionSidePopover(imageTextTools, imageTextToggle);
      if (performance.now() < sideMotionUntil && !imageTextTools?.hidden) scheduleSidePopoverPosition();
    });
  }
  window.addEventListener('resize', () => { sideMotionUntil = performance.now() + 270; scheduleSidePopoverPosition(); });
  if (window.ResizeObserver) {
    const sidePopoverObserver = new ResizeObserver(scheduleSidePopoverPosition);
    [root, imageTextTools].filter(Boolean).forEach((element) => sidePopoverObserver.observe(element));
  }
  function clearClosedNotebookTree() {
    if (root.classList.contains('links-overlay-open') || !notebookTreeEl) return;
    clearTreeRowIndex(notebookTreeEl); notebookTreeEl.replaceChildren(); state.notebookTreeDirty = true;
  }
  function cancelSideClose() {
    sideMotionSequence++;
    if (!sideCloseTask) return;
    clearTimeout(sideCloseTask.timer);
    root.removeEventListener('transitionend', sideCloseTask.onEnd);
    sidePane?.removeEventListener('transitionend', sideCloseTask.onEnd);
    sideCloseTask = null;
  }
  function scheduleSideClose() {
    if (root.classList.contains('links-overlay-open') || !notebookTreeEl) return;
    const sequence = sideMotionSequence;
    const finish = () => {
      if (sideCloseTask !== task || sequence !== sideMotionSequence) return;
      cancelSideClose(); clearClosedNotebookTree();
    };
    const task = sideCloseTask = { timer: 0, onEnd(event) {
      if (event.target !== root && event.target !== sidePane) return;
      if (!['transform', 'visibility', 'grid-template-columns'].includes(event.propertyName)) return;
      // A queued end event from a reversed transition cannot clear visible content.
      if (!sidePane || getComputedStyle(sidePane).visibility === 'hidden') finish();
    } };
    if (!sidePane || root.hidden || document.hidden || tabMotionPreference.matches
        || getComputedStyle(sidePane).visibility === 'hidden') { finish(); return; }
    root.addEventListener('transitionend', task.onEnd);
    sidePane.addEventListener('transitionend', task.onEnd);
    task.timer = window.setTimeout(finish, 270);
  }
  function scrollTabAfterSideOpen(changed) {
    if (!window.matchMedia('(min-width: 1121px)').matches) return;
    const sequence = sideMotionSequence;
    const motions = (tabBar?.getAnimations?.() || []).filter(animation => animation.transitionProperty === 'padding-right');
    if (!changed && !motions.length) return;
    Promise.allSettled(motions.map(animation => animation.finished)).then(() => {
      if (sequence !== sideMotionSequence || !noteWorkspaceVisible() || state.draggedTabPath
          || !root.classList.contains('links-overlay-open')) return;
      const active = tabsEl?.querySelector('.note-tab.active');
      if (active) requestTabScroll(active, state.activeTab);
    });
  }
  function setSideOpen(open) {
    if (!sidePages().length || graphPresentation && !sidePages().includes('notebooks')) open = false;
    const changed = !!open !== root.classList.contains('links-overlay-open');
    if (changed) { cancelTabCloseMotion(); cancelTabScroll(); }
    cancelSideClose();
    cancelLinksRefresh();
    sideMotionUntil = performance.now() + 270;
    if (!open) {
      const focusWasInside = sidePane?.contains(document.activeElement) || settingsDialog?.dialog.contains(document.activeElement) || imageTextTools?.contains(document.activeElement);
      setNoteSettingsOpen(false, { restoreFocus: false, instant: true });
      state.imageText.toggleSeq += 1; state.imageText.toggleIntent = null; state.imageTextCleanupPath = '';
      state.imageText.active = false;
      if (liveEditor) liveEditor.setImageTextMode(false);
      if (imageTextTools) { imageTextTools.hidden = true; imageTextTools.inert = true; }
      if (sidePopoverFrame) cancelAnimationFrame(sidePopoverFrame); sidePopoverFrame = 0;
      if (focusWasInside) $(graphPresentation ? '[data-note-action="graph-notebooks"]' : '[data-note-action="toggle-notebooks"]')?.focus({ preventScroll: true });
    }
    root.classList.toggle('links-overlay-open', open); updateSidePanel();
    if (!graphPresentation) queueNotebookSettings({ ui: notebookUi() });
    updateImageTextTools();
    if (open) { if (effectiveSideMode() === 'links') ensureLinks(); scheduleSidePopoverPosition(); }
    if (!open) scheduleSideClose();
    if (open) scrollTabAfterSideOpen(changed);
  }
  function setSideMode(mode) {
    if (graphPresentation) { if (mode === 'notebooks') setSideOpen(true); return; }
    state.sideMode = sidePages().includes(mode) ? mode : sidePages()[0] || 'notebooks';
    setNoteSettingsOpen(false, { restoreFocus: false });
    setSideOpen(true);
  }
  function toggleCanvasPanel(engine) {
    if (!state.active || !state.current || !canvasEnabled() || !engine || window.RelatumNoteCanvas?.getActive() !== engine) return false;
    if (root.classList.contains('links-overlay-open')) setSideOpen(false);
    else setSideMode('canvas');
    return true;
  }
  function canToggleSideByTab(event) {
    if (event.defaultPrevented || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey ||
        event.isComposing || event.keyCode === 229 || document.hidden || editorInputPending() ||
        state.settingsOpen || state.libraryPanel || state.imageTextBusy || state.assetCleanupBusy ||
        noteOpenAttempt || state.openingPath || noteMovePromise || root.classList.contains('note-document-switch-pending') ||
        modalHost?.childElementCount || (contextMenu && !contextMenu.hidden) || (imageTextTools && !imageTextTools.hidden)) return false;
    const focused = document.activeElement;
    // A retained Markdown selection is not an input caret once the editor loses focus.
    if (liveEditor?.view?.hasFocus) return false;
    const inputs = 'input, textarea, select, [role="textbox"], [role="combobox"], [role="spinbutton"], [role="slider"]';
    return [event.target, focused].every((element) => {
      if (!(element instanceof Element)) return false;
      return !element.isContentEditable && !element.closest(inputs + ', [inert], [role="menu"], [role^="menuitem"], [role="dialog"], [role="alertdialog"]');
    });
  }
  function fileToBase64(file) {
    if (/\.svg$/i.test(file.name || '') && file.size > SVG_UPLOAD_LIMIT) return Promise.reject(new Error(tr('svgUploadTooLarge')));
    if (file.size > 40 * 1024 * 1024) return Promise.reject(new Error(tr('imageUploadTooLarge')));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',', 2)[1] || '');
      reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
      reader.onabort = () => reject(new DOMException('File read cancelled', 'AbortError'));
      reader.readAsDataURL(file);
    });
  }
  async function uploadImageFile(path, file, data, pathStyle) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      return await post('/api/note-upload-image', { path, name: file.name || 'image.png', mediaType: file.type || '', data, pathStyle }, { signal: controller.signal });
    } finally { clearTimeout(timeout); }
  }
  let imageUploadChain = Promise.resolve();
  async function importNoteDatabaseFiles(files, insertAtDrop, candidates) {
    const source = state.current, path = source?.path, visibility = noteVisibilityEpoch;
    const current = () => path && state.current === source && source.path === path && visibility === noteVisibilityEpoch
      && noteWorkspaceVisible() && state.viewMode === 'live' && !state.openingPath && !noteMovePromise;
    if (!current()) return false;
    try {
      const database = await loadNoteDatabase();
      if (!current()) return false;
      if (candidates.length && hasPendingEdits(source) && !await flushSave(source)) return false;
      if (!current()) return false;
      const { imported, databaseId } = await database.importFiles(path, files, candidates, current);
      if (imported && !databaseId && current()) {
        if (editorInputPending()) await whenEditorInputSettled();
        if (current() && insertAtDrop()) await flushSave(source);
      }
      return !!imported;
    } catch (error) {
      if (current()) showToast(error.message || tr('saveFailed'), 'error');
      return false;
    }
  }
  async function uploadImages(files, commandContext) {
    if (!state.current || !files.length || !noteWorkspaceVisible() || state.viewMode === 'reading') return;
    const pathStyle = noteImagePathStyle;
    const documentState = state.current, path = documentState.path, sequence = state.openSeq;
    const visibility = noteVisibilityEpoch, mode = state.viewMode;
    const current = () => state.current === documentState && state.openSeq === sequence && state.viewMode === mode
      && visibility === noteVisibilityEpoch && noteWorkspaceVisible()
      && (!commandContext || bodyMenuContext === commandContext && liveEditor?.queryCommand('paste', commandContext).enabled);
    if (editorInputPending()) await whenEditorInputSettled();
    if (!current()) return;
    const insertion = !commandContext && liveEditor ? liveEditor.createImageInsertion() : null;
    if (!commandContext && liveEditor && !insertion) return;
    const fallback = !liveEditor ? { value: fallbackEditor.value, from: fallbackEditor.selectionStart, to: fallbackEditor.selectionEnd } : null;
    const valid = () => current() && (!insertion || insertion.valid()) && (!fallback || fallbackEditor.value === fallback.value);
    const operation = imageUploadChain.catch(() => {}).then(async () => {
      const insertions = [];
      try {
        for (const file of files) {
          if (!valid()) return;
          try {
            const data = await fileToBase64(file);
            if (!valid()) return;
            const result = await uploadImageFile(path, file, data, pathStyle);
            if (!valid()) return;
            const alt = String(result.name || file.name || 'image').replace(/[\\\[\]]/g, '\\$&');
            const target = String(result.referencePath || result.path).replace(/[%#()\s<>]/g, character => character === '(' ? '%28' : character === ')' ? '%29' : encodeURIComponent(character));
            insertions.push('![' + alt + '](' + target + ')\n');
          } catch (error) { if (valid()) showToast(error.message || tr('uploadFailed'), 'error'); }
        }
        if (!insertions.length || !valid()) return;
        if (editorInputPending()) await whenEditorInputSettled();
        if (!valid()) return;
        const text = insertions.join('');
        if (commandContext) liveEditor.executeCommand('paste', commandContext, text);
        else if (insertion) insertion.insert(text);
        else { fallbackEditor.setSelectionRange(fallback.from, fallback.to); insertFallbackPaste(text); }
      } catch (error) {
        if (current()) showToast(error.message || tr('uploadFailed'), 'error');
      } finally { insertion?.dispose(); }
    });
    imageUploadChain = operation;
    return operation;
  }
  function entryFiles(entry, prefix) { return new Promise((resolve) => { if (entry.isFile) { entry.file((file) => resolve([{ path: prefix + file.name, file }]), () => resolve([])); return; } if (!entry.isDirectory) { resolve([]); return; } const reader = entry.createReader(); const children = []; const read = () => reader.readEntries(async (batch) => { if (!batch.length) { resolve((await Promise.all(children.map((child) => entryFiles(child, prefix + entry.name + '/')))).flat()); return; } children.push(...batch); read(); }, () => resolve([])); read(); }); }
  async function filesFromTransfer(transfer) { const items = Array.from(transfer && transfer.items || []); const entries = items.map((item) => item.webkitGetAsEntry && item.webkitGetAsEntry()).filter(Boolean); if (entries.length) return (await Promise.all(entries.map((entry) => entryFiles(entry, '')))).flat(); return Array.from(transfer && transfer.files || []).map((file) => ({ path: file.name, file })); }
  async function importDataTransfer(transfer, destination) {
    return withNoteBusy(() => importDataTransferNow(transfer, destination));
  }
  async function importDataTransferNow(transfer, destination) {
    if (destination === null || state.importRunning) return;
    state.importRunning = true;
    let token = '';
    try {
      const all = await filesFromTransfer(transfer);
      const accepted = all.filter((item) => /\.md$/i.test(item.path) || IMAGE_RE.test(item.path));
      const skipped = all.length - accepted.length;
      if (!accepted.length) return;
      token = (await post('/api/note-import-begin', { destination: destination || '' })).token;
      for (const item of accepted) await post('/api/note-import-upload', { token, path: item.path.replace(/\\/g, '/'), mediaType: item.file.type || '', data: await fileToBase64(item.file) });
      const result = await post('/api/note-import-commit', { token });
      token = '';
      state.entries = result.tree?.entries || state.entries;
      applyTreePagination(result.tree?.pagination);
      renderTree();
      if (result.notes?.length) {
        showToast(tr('imported', { count: result.notes.length }));
        await openNote(result.notes[0]);
      }
      if (skipped) setTimeout(() => showToast(tr('unsupportedSkipped', { count: skipped }), 'warning'), 350);
    } catch (error) { showToast(error.message || tr('importFailed'), 'error'); }
    finally {
      if (token) post('/api/note-import-abort', { token }).catch(() => {});
      state.importRunning = false;
    }
  }

  async function checkExternalChanges(announce, options) {
    if (!noteWorkspaceVisible() || state.imageTextBusy || noteMovePromise) return false;
    if (state.recycleRunning) return true;
    const settings = options || {};
    const seq = ++state.externalSeq;
    const current = () => seq === state.externalSeq && noteWorkspaceVisible();
    const openSeq = state.openSeq;
    const openUnchanged = () => !noteOpenAttempt && openSeq === state.openSeq;
    const path = state.current && state.current.path;
    const generation = state.editGeneration;
    const revision = state.current && state.current.revision;
    const previousModifiedNs = state.current && state.current.treeModifiedNs || 0;
    const previousSize = state.current && state.current.treeSize || 0;
    const refreshed = await refreshTree(announce, { silentErrors: !!settings.silentErrors, background: !!settings.background, externalSeq: seq });
    if (current() && !openUnchanged()) return true;
    if (!refreshed || !current()) return false;
    await noteBrowser?.checkExternalCanvases();
    if (!current()) return false;
    await noteGraph?.checkExternalChanges();
    if (!current() || !openUnchanged() || state.imageTextBusy || !path || !state.current
        || state.current.path !== path || state.editGeneration !== generation) return true;
    const entry = findEntry(path);
    if (!entry) return true;
    const metadataChanged = previousModifiedNs !== entry.modifiedNs || previousSize !== entry.size || entry.revision && entry.revision !== revision;
    if (settings.metadataOnly && !metadataChanged) return true;
    const inputInUse = () => editorInputPending() || documentSurface.title === document.activeElement || state.titleRenamePromise;
    if (state.saveRunning || hasPendingEdits() || window.RelatumNoteCanvas?.dirty || inputInUse()) return true;
    try {
      const disk = await request('/api/note?path=' + encodeURIComponent(path));
      if (!current() || !openUnchanged() || state.imageTextBusy || !state.current || state.current.path !== path
          || state.editGeneration !== generation || state.current.revision !== revision || hasPendingEdits() || inputInUse()) return true;
      if (disk.revision !== revision) {
        await openNote(path, { data: disk, force: true, skipSave: true, noFocus: true, noRecent: true, preserveNotebook: true, preserveEditorFocus: true });
      }
      else {
        state.current.treeModifiedNs = entry.modifiedNs || 0;
        state.current.treeSize = entry.size || 0;
        cacheDocument(state.current);
      }
      return true;
    } catch (error) {
      if (!current()) return false;
      if (!openUnchanged()) return true;
      if (isMissingError(error)) {
        await refreshTree(false, { silentErrors: true, externalSeq: seq });
        return true;
      }
      if (announce) showToast(error.message || tr('readFailed'), 'error');
      return false;
    }
  }
  function stopExternalSync() {
    clearTimeout(state.externalSyncTimer);
    state.externalSyncTimer = 0;
  }
  function externalSyncDelay() {
    const index = state.externalSyncFailures ? Math.min(state.externalSyncFailures - 1, EXTERNAL_SYNC_DELAYS.length - 1) : state.externalSyncUnchanged;
    return EXTERNAL_SYNC_DELAYS[index];
  }
  function resetExternalSyncActivity() {
    const slowed = state.externalSyncUnchanged > 0;
    state.externalSyncUnchanged = 0;
    if (noteWorkspaceVisible() && (slowed || !state.externalSyncTimer)) scheduleExternalSync();
  }
  function scheduleExternalSync(delay) {
    stopExternalSync();
    if (!noteWorkspaceVisible() || state.imageTextBusy || noteMovePromise) return;
    if (state.assetCleanupBusy) return;
    state.externalSyncTimer = setTimeout(() => {
      state.externalSyncTimer = 0;
      triggerExternalSync({ background: true, metadataOnly: true, silentErrors: true });
    }, Number.isFinite(delay) ? delay : externalSyncDelay());
  }
  function triggerExternalSync(options) {
    const settings = options || {};
    const visibilityEpoch = noteVisibilityEpoch;
    stopExternalSync();
    let ran = false;
    const task = state.externalSyncChain.catch(() => false).then(async () => {
      if (visibilityEpoch !== noteVisibilityEpoch || !noteWorkspaceVisible() || state.imageTextBusy || state.assetCleanupBusy || noteMovePromise) return false;
      if (noteOpenAttempt && settings.background) return false;
      ran = true;
      return checkExternalChanges(!!settings.announce, settings);
    });
    state.externalSyncChain = task;
    task.then((ok) => {
      if (!ran || visibilityEpoch !== noteVisibilityEpoch) return;
      state.externalSyncFailures = ok ? 0 : Math.min(EXTERNAL_SYNC_DELAYS.length, state.externalSyncFailures + 1);
    }, () => {
      if (ran && visibilityEpoch === noteVisibilityEpoch) state.externalSyncFailures = Math.min(EXTERNAL_SYNC_DELAYS.length, state.externalSyncFailures + 1);
    }).finally(() => {
      if (state.externalSyncChain === task && visibilityEpoch === noteVisibilityEpoch) scheduleExternalSync();
    });
    return task;
  }
  function initializeWorkspace() {
    if (state.initialized) return Promise.resolve(true);
    if (state.initializePromise) return state.initializePromise;
    window.RelatumStartupMark?.('notes-initialize-start');
    const initialize = withNoteBusy(async () => {
      if (!(await refreshTree(false))) return false;
      window.RelatumStartupMark?.('notes-tree-ready');
      state.initialized = true;
      let path = ''; try { path = localStorage.getItem(ACTIVE_PATH_KEY) || ''; } catch (error) {}
      let activeTab = state.tabs.includes(state.activeTab) ? state.activeTab : '';
      if (!activeTab && path && findEntry(path) && state.tabs.includes(path)) activeTab = path;
      if (!activeTab) activeTab = state.tabs.find((tabPath) => isSpecialTab(tabPath) || !!findEntry(tabPath)) || '';
      if (activeTab && isSpecialTab(activeTab)) { state.activeTab = activeTab; persistTabs(); renderTabs(); updateEditorVisibility(); }
      else if (activeTab) {
        state.restoringNotebookSelection = true;
        try { await openNote(activeTab, { reuseActiveTab: false, skipSave: true, noFocus: true, noRecent: true }); }
        finally { state.restoringNotebookSelection = false; }
      }
      else { renderTabs(); updateEditorVisibility(); }
      if (state.active && localStorage.getItem('canvas:noteSidebarView:v1') === 'browse') await setBrowserMode(true);
      updateBrowserToggle();
      updateBrowserControls();
      return true;
    });
    state.initializePromise = initialize.finally(() => { state.initializePromise = null; });
    return state.initializePromise;
  }
  async function preload() { return initializeWorkspace(); }
  async function preloadGraph(settings = {}) {
    if (!graphEnabled() || settings.signal?.aborted) return false;
    if (settings.waitForIdle) await settings.waitForIdle(settings.signal);
    if (!(await initializeWorkspace()) || settings.signal?.aborted) return false;
    const scope = state.notebookRoot, sequence = noteGraphIntentSequence;
    const graph = await loadNoteGraph(settings);
    if (!graph || settings.signal?.aborted || sequence !== noteGraphIntentSequence || scope !== state.notebookRoot) return false;
    return graph.preload(scope, settings);
  }
  async function activate() {
    state.linksRefreshSuspended = false;
    const wasInitialized = state.initialized;
    state.active = true;
    syncEditorExtensions();
    indexActivity(noteWorkspaceVisible());
    if (noteBrowser && noteWorkspaceVisible()) noteBrowser.resume();
    state.externalSyncUnchanged = 0;
    if (state.current && state.viewMode === 'reading' && !readingHost.querySelector(':scope > .note-reading-content')) renderReadingDocument();
    if (window.CanvasDesktop && typeof window.CanvasDesktop.setNoteWorkspaceActive === 'function') window.CanvasDesktop.setNoteWorkspaceActive(true);
    root.classList.add('active');
    const initialized = await initializeWorkspace();
    revealColdBoot();
    syncOutline();
    renderGuide();
    if (!initialized) return false;
    await resumeNoteGraph();
    if (browserDisclosure.hidden && localStorage.getItem('canvas:noteSidebarView:v1') === 'browse') await setBrowserMode(true);
    window.RelatumStartupMark?.('notes-ready');
    if (wasInitialized) await triggerExternalSync({ silentErrors: true });
    else scheduleExternalSync();
    if (state.current) {
      restoreDeferredViewport();
      resumeLinksRefresh();
      scheduleStatistics(state.current); scheduleDocumentPrefetch();
      if (state.viewMode === 'reading' && !readingHost.querySelector(':scope > .note-reading-content')) renderReadingDocument();
      requestAnimationFrame(() => {
        if (noteWorkspaceVisible() && state.current && !graphPresentation) focusEditor();
      });
    }
    return true;
  }
  async function deactivate() {
    cancelNoteOpen(); dropParkedSurfaces();
    dropReadingProjection();
    clearNoteTreeDrag();
    cancelTabCloseMotion(); cancelTabScroll();
    state.linksRefreshSuspended = true; cancelLinksRefresh(); stopExternalSync();
    if (!(await flushSave())) { state.linksRefreshSuspended = false; resumeLinksRefresh(); scheduleExternalSync(); return false; }
    cancelDocumentViewportRestore();
    noteGraphIntentSequence++; noteGraph?.deactivate();
    await flushNotebookSettings(); browserSequence++; browserIntent = root.classList.contains('note-browser-mode'); updateBrowserToggle();
    stopExternalSync(); stopDocumentPrefetch(); cancelStatistics(); persistViewStates();
    setNoteSettingsOpen(false, { restoreFocus: false, instant: true }); setLibraryPanel('', { restoreFocus: false });
    if (noteBrowser) noteBrowser.suspend({ keepView: true });
    closeNoteModal(); wikiOpenTask = null;
    state.active = false;
    syncEditorExtensions();
    renderGuide();
    renderAI();
    indexActivity(false);
    cancelSideClose();
    if (!sidePane || root.hidden || getComputedStyle(sidePane).visibility === 'hidden') clearClosedNotebookTree();
    syncOutline();
    if (window.CanvasDesktop && typeof window.CanvasDesktop.setNoteWorkspaceActive === 'function') window.CanvasDesktop.setNoteWorkspaceActive(false);
    root.classList.remove('tree-overlay-open'); closeContextMenu(); desktopDirty(false); return true;
  }
  // Retain the outgoing page until the workspace's slide finishes, then release
  // the reading DOM. Rapidly switching back must not clear the newly active page.
  new MutationObserver(() => {
    syncEditorExtensions();
    syncOutline();
    renderGuide();
    renderAI();
    indexActivity(noteWorkspaceVisible());
    if (!root.hidden && state.active && noteWorkspaceVisible()) {
      resumeLinksRefresh(); scheduleStatistics(state.current); scheduleDocumentPrefetch();
    }
    if (root.hidden) { cancelNoteOpen(); dropParkedSurfaces(); dropReadingProjection(); cancelDocumentViewportRestore(); closeNoteModal(); wikiOpenTask = null; noteGraphIntentSequence++; noteGraph?.deactivate(); cancelSideClose(); clearClosedNotebookTree(); }
    else if (state.active && graphPresentation) resumeNoteGraph();
    if (root.hidden && !state.active) window.RelatumNoteLiveEditor?.releaseReadingDocument(readingHost, documentSurface.titleShell);
  }).observe(root, { attributes: true, attributeFilter: ['hidden'] });

  async function handleWorkspaceClick(event) {
    if (event.target.closest('[data-note-action="toggle-graph"]')) { toggleNoteGraph(); return; }
    if (event.target.closest('[data-note-action="retry-graph"]')) { resumeNoteGraph(); return; }
    if (event.target.closest('[data-note-action="graph-notebooks"]')) { setSideOpen(!root.classList.contains('links-overlay-open')); return; }
    if (event.target.closest('[data-note-action="toggle-browser"]')) { setBrowserMode(!browserIntent); return; }
    if (state.imageTextBusy) return;
    // Capture settings identity before the common command path waits for IME.
    const settingsAction = event.target.closest('[data-note-action]');
    const settingsName = settingsAction?.dataset.noteAction;
    if (['toggle-settings', 'toggle-library-settings', 'canvas-default-settings', 'guide-settings'].includes(settingsName)) {
      if (settingsAction.disabled || !noteActionAvailable(settingsName)) return;
      const category = { 'toggle-library-settings': 'files', 'canvas-default-settings': 'canvas', 'guide-settings': 'guide' }[settingsName];
      setNoteSettingsOpen(settingsName === 'toggle-settings' ? !state.settingsOpen : true, { category, trigger: settingsAction });
      return;
    }
    const sortChoice = event.target.closest('[data-note-sort-mode]');
    if (sortChoice && (root.contains(sortChoice) || settingsPop.contains(sortChoice))) {
      const fromMenu = sortMenu.contains(sortChoice);
      if (state.renamePath && !(await finishInlineRename())) return;
      setTreeSort(sortChoice.dataset.noteSortMode, !fromMenu && settingsDialog?.isOpen);
      if (fromMenu) setLibraryPanel('');
      return;
    }
    const nameChoice = event.target.closest('[data-note-name-mode]');
    if (nameChoice && librarySettings.contains(nameChoice)) {
      const mode = nameChoice.dataset.noteNameMode;
      if (mode === 'timestamp' || mode === 'custom') {
        state.newName.mode = mode;
        if (mode === 'custom' && !normalizeCustomBase(state.newName.baseName)) state.newName.baseName = tr('defaultCustomName');
        persistNewName(); renderLibraryPreferences();
        if (mode === 'custom') { libraryNameInput.focus(); libraryNameInput.select(); }
      }
      return;
    }
    const imageTextAction = event.target.closest('[data-image-text-action]');
    if (imageTextAction && imageTextTools && imageTextTools.contains(imageTextAction) && liveEditor) {
      if (imageTextAction.disabled) return;
      if (['merge', 'cleanup'].includes(imageTextAction.dataset.imageTextAction)) {
        await runImageTextOperation(imageTextAction.dataset.imageTextAction);
        return;
      }
      if (editorInputPending()) await whenEditorInputSettled();
      if (imageTextAction.disabled || !liveEditor || state.imageTextBusy) return;
      liveEditor.imageTextCommand(imageTextAction.dataset.imageTextAction, imageTextAction.dataset.imageTextValue || '');
      return;
    }
    const action = event.target.closest('[data-note-action]');
    if (!action) return;
    const name = action.dataset.noteAction;
    if (noteMovePromise) await waitForNoteMove();
    if (action.disabled || !noteActionAvailable(name)) return;
    if (name === 'toggle-image-text') {
      toggleImageTextMode(action);
      return;
    }
    if (editorInputPending()) await whenEditorInputSettled();
    if (action.disabled || !noteActionAvailable(name)) return;
    if (name === 'new-note') createEntry('note');
    else if (name === 'new-tab') openBlankTab();
    else if (name === 'close-all-tabs') { if (await finishInlineTitle()) await closeAllTabs(); }
    else if (name === 'new-folder') createEntry('folder');
    else if (name === 'refresh') triggerExternalSync({ announce: true });
    else if (name === 'toggle-sort') setLibraryPanel(state.libraryPanel === 'sort' ? '' : 'sort', { restoreFocus: false });
    else if (name === 'toggle-all-folders') toggleAllFolders();
    else if (name === 'toggle-all-notebooks') toggleAllNotebooks();
    else if (name === 'new-notebook') createNotebook();
    else if (name === 'reveal-root' && state.notebookRoot !== null) reveal(state.notebookRoot, false);
    else if (name === 'toggle-focus') setFocusMode(!state.focusMode);
    else if (name === 'toggle-source' && state.current) await setViewMode(state.viewMode === 'source' ? 'live' : 'source');
    else if (name === 'current-menu' && state.current) {
      if (contextOpen && contextMenu.dataset.source === 'current-menu') {
        closeContextMenu();
        return;
      }
      const entry = findEntry(state.current.path) || { kind: 'note', path: state.current.path, name: noteTitle(state.current.path) };
      const rect = action.getBoundingClientRect();
      openContextMenu(entry, rect.right - 220, rect.bottom + 6, { viewModes: true, source: 'current-menu' });
    } else if (name === 'toggle-tree') {
      if (pdfTreeState) attachmentTabMount?.reader?.closeNavigation();
      else root.classList.toggle('tree-overlay-open');
    }
    else if (name === 'toggle-notebooks') setSideOpen(!root.classList.contains('links-overlay-open'));
    else if (name === 'side-notebooks') setSideMode('notebooks');
    else if (name === 'side-links') setSideMode('links');
    else if (name === 'side-canvas') setSideMode('canvas');
    else if (name === 'side-guide') setSideMode('guide');
    else if (name === 'side-outline') setSideMode('outline');
    else if (name === 'side-ai') setSideMode('ai');
    else if (name === 'close-links') setSideOpen(false);
  }
  root.addEventListener('click', handleWorkspaceClick);

  document.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!state.active || !target
        || target.closest('[data-role="note-image-text-tools"], [data-role="note-image-text-toggle"]')) return;
    // Any newer page interaction supersedes a toggle that may still be waiting
    // for the native input chain. Otherwise that stale click can reopen or
    // close the toolbar after the user has already moved on.
    state.imageText.toggleSeq += 1;
    state.imageText.toggleIntent = null;
    if (state.imageTextCleanupPath) { state.imageTextCleanupPath = ''; updateImageTextTools(); }
    if (!state.imageText.active || !liveEditor || editorInputPending()) return;
    const selectedFrame = editorHost && editorHost.querySelector('.note-live-image-frame.is-selected');
    if (selectedFrame && selectedFrame.contains(target)) return;
    // The editor content does not cover the complete document width. Treat
    // the surrounding page, including the far-right blank strip, as a real
    // outside click instead of relying on CodeMirror to move its selection.
    liveEditor.setImageTextMode(false);
  }, true);
  if (settingsShortcutList) {
    settingsShortcutList.addEventListener('click', (event) => {
      const action = event.target.closest('[data-note-shortcut-action]');
      if (!action) return;
      const commandId = action.dataset.noteShortcutCommand || '';
      if (action.dataset.noteShortcutAction === 'record') beginShortcutRecording(commandId);
      else if (action.dataset.noteShortcutAction === 'remove') removeShortcutBinding(commandId, action.dataset.noteShortcutBinding || '');
    });
  }
  selectionMatchHighlightToggle?.addEventListener('change', () => applySelectionMatchHighlight(selectionMatchHighlightToggle.checked, true));
  if (libraryNameInput) {
    libraryNameInput.addEventListener('input', () => {
      const base = normalizeCustomBase(libraryNameInput.value);
      if (base) { state.newName.baseName = base; persistNewName(); }
      updateNamePreview();
    });
    libraryNameInput.addEventListener('blur', () => {
      if (!normalizeCustomBase(libraryNameInput.value)) {
        libraryNameInput.value = state.newName.baseName || tr('defaultCustomName');
        updateNamePreview();
      }
    });
  }
  if (sortMenu) sortMenu.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(sortMenu.querySelectorAll('[data-note-sort-mode]'));
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  });
  if (tabsEl) {
    tabsEl.addEventListener('pointerover', event => {
      const tab = event.target.closest('[data-note-tab-path]');
      if (tab && !tab.contains(event.relatedTarget)) queueDocumentHoverPrefetch(tab.dataset.noteTabPath);
    });
    tabsEl.addEventListener('pointerleave', () => queueDocumentHoverPrefetch(''));
    tabsEl.addEventListener('scroll', handleTabCloseScroll, { passive: true });
    tabsEl.addEventListener('click', async (event) => {
      const close = event.target.closest('[data-note-tab-close]');
      if (close) {
        event.preventDefault(); event.stopPropagation();
        const path = close.dataset.noteTabClose;
        if (await finishInlineTitle()) closeTab(path);
        return;
      }
      const tab = event.target.closest('[data-note-tab-path]');
      if (tab) activateTab(tab.dataset.noteTabPath, { userSelected: true });
    });
    tabsEl.addEventListener('keydown', (event) => {
      const tab = event.target.dataset.noteTabPath;
      if (event.target.role !== 'tab' || !tab || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      activateTab(tab, { userSelected: true });
    });
    tabsEl.addEventListener('dragstart', (event) => {
      const tab = event.target.closest('[data-note-tab-path]'); if (!tab) return;
      cancelTabCloseMotion(); cancelTabScroll();
      state.draggedTabPath = tab.dataset.noteTabPath; event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-relatum-note-tab', state.draggedTabPath);
    });
    tabsEl.addEventListener('dragover', (event) => { if (state.draggedTabPath && event.target.closest('[data-note-tab-path]')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } });
    tabsEl.addEventListener('drop', (event) => {
      const target = event.target.closest('[data-note-tab-path]'); const source = state.draggedTabPath;
      state.draggedTabPath = ''; if (!target || !source || target.dataset.noteTabPath === source) return;
      event.preventDefault(); const from = state.tabs.indexOf(source); const to = state.tabs.indexOf(target.dataset.noteTabPath);
      if (from < 0 || to < 0) return; state.tabs.splice(from, 1); state.tabs.splice(to, 0, source); persistTabs(); renderTabs();
    });
    tabsEl.addEventListener('dragend', () => { state.draggedTabPath = ''; });
  }
  function selectTreeRoot() {
    state.rootTargeted = true;
    state.selectedPath = '';
    state.selectedFolder = state.notebookRoot;
    updateTreeSelection();
  }
  async function finishNotebookInteraction() {
    if (!(await finishInlineTitle())) return false;
    if (state.renamePath && !(await finishInlineRename())) return false;
    if (editorInputPending()) await whenEditorInputSettled();
    return state.active && effectiveSideMode() === 'notebooks';
  }
  notebooksContent?.addEventListener('click', async (event) => {
    if (event.target.closest('.note-tree-row, .note-tree-inline-error')) return;
    const sequence = ++notebookSelectionSequence;
    if (!(await finishNotebookInteraction()) || sequence !== notebookSelectionSequence) return;
    closeContextMenu(); selectNotebook(null, { rootTarget: true });
    state.selectedPath = ''; treeEl.classList.remove('note-drop-root'); updateTreeSelection();
  });
  notebooksContent?.addEventListener('contextmenu', async (event) => {
    if (event.target.closest('.note-tree-row, .note-tree-inline-error')) return;
    event.preventDefault(); event.stopPropagation();
    const sequence = ++notebookSelectionSequence;
    const menuSequence = ++contextSequence;
    if (!(await finishNotebookInteraction()) || sequence !== notebookSelectionSequence || menuSequence !== contextSequence || !noteWorkspaceVisible()) return;
    showContext([contextButton(notebookCopy('create'), createNotebook), contextButton(tr('explorer'), () => reveal('', false))], event.clientX, event.clientY);
  });
  treeEl.addEventListener('click', async (event) => {
    if (event.target.closest('.note-tree-row')) return;
    if (!(await finishInlineTitle())) return;
    if (state.renamePath && !(await finishInlineRename())) return;
    closeContextMenu();
    selectTreeRoot();
  });
  treeEl.addEventListener('contextmenu', async (event) => {
    if (event.target.closest('.note-tree-row')) return;
    event.preventDefault();
    const menuSequence = ++contextSequence;
    if (!(await finishInlineTitle())) return;
    if (state.renamePath && !(await finishInlineRename())) return;
    if (menuSequence !== contextSequence || !noteWorkspaceVisible()) return;
    selectTreeRoot();
    if (state.notebookRoot === null) return;
    openContextMenu(null, event.clientX, event.clientY);
  });
  treeEl.addEventListener('dragover', (event) => { if (event.target.closest('.note-tree-row')) return; if (state.notebookRoot === null) { event.preventDefault(); event.dataTransfer.dropEffect = 'none'; return; } const external = Array.from(event.dataTransfer && event.dataTransfer.items || []).some((item) => item.kind === 'file'); if (!state.draggedPath && !external) return; event.preventDefault(); event.dataTransfer.dropEffect = state.draggedPath ? 'move' : 'copy'; treeEl.classList.add('note-drop-root'); });
  treeEl.addEventListener('dragleave', (event) => { if (!treeEl.contains(event.relatedTarget)) treeEl.classList.remove('note-drop-root'); });
  treeEl.addEventListener('drop', (event) => { if (event.target.closest('.note-tree-row')) return; event.preventDefault(); treeEl.classList.remove('note-drop-root'); if (state.notebookRoot === null) return; if (state.draggedPath) moveEntry(state.draggedPath, state.notebookRoot); else importDataTransfer(event.dataTransfer, state.notebookRoot); });
  document.addEventListener('pointerdown', (event) => {
    if (contextOpen && event.button !== 2 && !contextMenu.contains(event.target) && !event.target.closest('[data-note-action="current-menu"]')) closeContextMenu();
    if (state.libraryPanel && !event.target.closest('.note-library-popover') && !event.target.closest('[data-note-action="toggle-sort"]') && !event.target.closest('[data-note-action="toggle-library-settings"]')) {
      setLibraryPanel('', { restoreFocus: false });
    }
  });
  document.addEventListener('contextmenu', (event) => {
    if (!contextOpen || !state.active || (!root.contains(event.target) && !contextMenu.contains(event.target))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeContextMenu();
  }, true);
  document.addEventListener('keydown', (event) => {
    if ((state.imageTextBusy || state.assetCleanupBusy) && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); return; }
    if (!state.active) return;
    if (state.recordingShortcutCommand && !event.isComposing) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') { stopShortcutRecording(true); return; }
      const binding = NOTE_SHORTCUTS && NOTE_SHORTCUTS.bindingFromEvent(event);
      if (binding) acceptShortcutBinding(state.recordingShortcutCommand, binding);
      else setShortcutStatus(noteSettingsCopy('invalid'));
      return;
    }
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Tab' && canToggleSideByTab(event)) {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) setSideOpen(!root.classList.contains('links-overlay-open'));
      return;
    }
    if (state.libraryPanel && event.key === 'Escape') {
      event.preventDefault(); event.stopImmediatePropagation();
      setLibraryPanel('');
      return;
    }
    if (state.settingsOpen) return;
    if ((state.imageText.active || state.imageTextCleanupPath) && event.key === 'Escape') {
      event.preventDefault();
      state.imageTextCleanupPath = '';
      liveEditor.setImageTextMode(false);
      updateImageTextTools();
      return;
    }
    const mod = event.ctrlKey || event.metaKey; const key = event.key.toLowerCase();
    if (mod && event.shiftKey && key === 'f' && !event.altKey && !event.repeat) {
      event.preventDefault(); (async () => { await setBrowserMode(true); (await loadNoteBrowser()).search(); })();
    }
    else if (mod && key === 'n') { event.preventDefault(); if (noteActionAvailable('new-note')) createEntry('note'); }
    else if (mod && key === 't') { event.preventDefault(); openBlankTab(); }
    else if (mod && key === 'w' && state.activeTab) { event.preventDefault(); closeTab(state.activeTab); }
    else if (event.ctrlKey && event.key === 'Tab') { event.preventDefault(); switchTab(event.shiftKey ? -1 : 1); }
    else if (mod && /^[1-9]$/.test(event.key) && state.tabs.length) { event.preventDefault(); const index = event.key === '9' ? state.tabs.length - 1 : Math.min(Number(event.key) - 1, state.tabs.length - 1); activateTab(state.tabs[index], { userSelected: true }); }
    else if (event.key === 'F2' && (state.selectedPath || state.current)) { event.preventDefault(); if (!browserResultsActive()) { const path = state.selectedPath || state.current.path; beginInlineRename(path, notebookTreeEl?.contains(event.target) || isNotebookRoot(path) ? notebookTreeEl : treeEl); } }
    else if (event.key === 'Escape') {
      closeContextMenu();
      if (pdfTreeState) attachmentTabMount?.reader?.closeNavigation();
      else root.classList.remove('tree-overlay-open');
    }
  });
  function flushWorkspaceState(keepalive) {
    const save = (async () => {
      if (!(await flushPdfAnnotations({ keepalive }))) return false;
      if (!(await flushCanvases())) return false;
      if (state.current && !(await flushSave())) return false;
      for (const cached of state.documentCache.values()) if (cached !== state.current && hasPendingEdits(cached) && !(await flushSave(cached))) return false;
      return !noteDatabase || await noteDatabase.whenInputSettled();
    })();
    persistViewStates();
    const settings = flushNotebookSettings(keepalive);
    return Promise.all([save, settings]).then(([saved]) => saved);
  }
  window.addEventListener('blur', () => { clearNoteTreeDrag(); closeContextMenu({ instant: true }); setLibraryPanel('', { restoreFocus: false, instant: true }); stopShortcutRecording(true); noteBrowser?.closePopovers({ instant: true }); flushWorkspaceState(); });
  window.addEventListener('relatum:note-canvas-dirty', () => desktopDirty(hasPendingEdits()));
  window.addEventListener('relatum:note-canvas-error', event => { showSaveError(event.detail); desktopDirty(true); });
  window.addEventListener('resize', closeContextMenu);
  window.addEventListener('resize', cancelTabCloseMotion);
  document.addEventListener('relatum:note-focuschange', cancelTabCloseMotion);
  tabMotionPreference.addEventListener?.('change', () => {
    if (!tabMotionPreference.matches) return;
    settingsChoices?.close();
    finishLibrarySortMotion();
    cancelTabCloseMotion();
    treeEl.__noteFinishMotion?.(); notebookTreeEl?.__noteFinishMotion?.();
    cancelSideClose(); clearClosedNotebookTree();
    sideMotionUntil = 0;
    clearTimeout(state.focusMotionTimer); state.focusMotionTimer = 0;
    document.body.classList.remove('note-focus-transitioning', 'note-focus-restoring');
    noteBrowser?.closePopovers({ instant: true });
    closeContextMenu({ instant: true });
  });
  window.addEventListener('relatum:note-system', event => {
    const { previous, value, clear } = event.detail;
    if (clear || !value.prefetch) stopDocumentPrefetch();
    else if (!previous.prefetch) scheduleDocumentPrefetch();
    if (clear || previous.cache !== value.cache) { cancelHoverLayout(); dropParkedSurfaces(); dropReadingProjection(); trimDocumentCache(clear); }
  });
  document.fonts?.addEventListener('loadingdone', () => { documentFontRevision++; dropParkedSurfaces(); });
  document.addEventListener('relatum:languagechange', () => { dropReadingProjection(); closeContextMenu(); });
  window.addEventListener('focus', () => { if (noteWorkspaceVisible()) { state.externalSyncUnchanged = 0; scheduleStatistics(state.current); scheduleDocumentPrefetch(); triggerExternalSync({ silentErrors: true }); } });
  function syncNotePageVisibility() {
    syncEditorExtensions();
    const visible = notePageVisible();
    if (visible === notePageWasVisible) return;
    notePageWasVisible = visible;
    if (!visible) { aiSequence++; aiController?.suspend(); sidePreferences?.suspend(); } else renderAI();
    indexActivity(visible && state.active);
    if (!visible) {
      cancelNoteOpen(); dropParkedSurfaces(); dropReadingProjection();
      clearNoteTreeDrag();
      closeNoteModal();
      // Native WebView2 minimization need not change document.hidden or focus.
      // Invalidate reads, but let the existing save/IME handoff finish normally.
      noteVisibilityEpoch++; state.externalSeq++; state.linksSeq++; browserSequence++;
      noteGraphIntentSequence++; noteGraph?.deactivate();
      cancelSideClose(); clearClosedNotebookTree(); cancelLinksRefresh();
      noteBrowser?.suspend({ keepView: true }); closeWorkspacePopovers();
      renderGuide();
      cancelAnimationFrame(sidePopoverFrame); sidePopoverFrame = 0;
      stopExternalSync(); stopDocumentPrefetch(); cancelStatistics(); syncOutline();
      flushWorkspaceState();
    } else if (noteWorkspaceVisible()) {
      renderGuide();
      syncOutline(); resumeNoteGraph(); noteBrowser?.resume();
      if (browserIntent && browserDisclosure.hidden) setBrowserMode(true);
      state.externalSyncUnchanged = 0; resumeLinksRefresh();
      scheduleStatistics(state.current); scheduleDocumentPrefetch();
      triggerExternalSync({ silentErrors: true });
    }
  }
  document.addEventListener('visibilitychange', syncNotePageVisibility);
  window.addEventListener('pagehide', () => { cancelNoteOpen(); dropParkedSurfaces(); dropReadingProjection(); clearNoteTreeDrag(); aiPageHiding = true; noteDatabase?.setActive('', false); sectionEmbedHost.setPageActive(false); releaseAttachmentTab(); noteHtmlEmbeds?.suspend(); notePdfReader?.suspend(); pdfImport?.abort(); closeNoteModal(); guideSequence++; guideController?.suspend(); aiSequence++; aiController?.suspend(true); indexActivity(false, true); });
  window.addEventListener('canvasdesktop:visibility', syncNotePageVisibility);
  window.addEventListener('pagehide', () => { notePageWasVisible = false; noteVisibilityEpoch++; state.externalSeq++; state.linksSeq++; browserSequence++; noteGraphIntentSequence++; noteGraph?.deactivate({ clearCache: true }); cancelSideClose(); clearClosedNotebookTree(); noteOutline?.suspend(); outlineLoadSequence++; state.linksRefreshSuspended = true; cancelLinksRefresh(); if (noteBrowser) noteBrowser.suspend({ keepView: true }); closeWorkspacePopovers(); cancelAnimationFrame(sidePopoverFrame); sidePopoverFrame = 0; stopExternalSync(); stopDocumentPrefetch(); cancelStatistics(); flushWorkspaceState(true); });
  window.addEventListener('pageshow', () => { aiPageHiding = false; state.linksRefreshSuspended = false; sectionEmbedHost.setPageActive(true); syncNotePageVisibility(); });
  window.addEventListener('beforeunload', event => {
    cancelTabCloseMotion(); cancelTabScroll(); cancelLinksRefresh(); stopExternalSync(); flushWorkspaceState(true);
    if (notePdfReader?.dirty()) { event.preventDefault(); event.returnValue = ''; }
  });
  document.addEventListener('relatum:languagechange', () => { updateSidePanel(); updateBrowserToggle(); noteGraph?.setLanguage(); if (noteBrowser) noteBrowser.setLanguage(); renderTree(); renderTabs(); renderLinks(); renderLibraryPreferences(); renderCurrentPath(state.current?.path || ''); updateFocusToggle(); updateViewToggle(); updateImageTextTools(); if (state.settingsOpen) renderNoteShortcutSettings(); if (state.current) { rememberEditorState(state.current); updateDocumentStats(null, state.current.characterCount, state.current.wordCount); } });
  if (window.CanvasDesktop && typeof window.CanvasDesktop.setBeforeCloseHandler === 'function') window.CanvasDesktop.setBeforeCloseHandler(flushWorkspaceState);
  initializeSettingsDialog();
  fileColorHost = window.RelatumNoteExtensions.attachWorkspace('file-colors', {
    host: treeEl, entries: () => state.entryIndex, rows: () => treeRowIndexes.get(treeEl).rows,
    isCurrent: noteWorkspaceVisible, post: fileColorRequest, notify: showToast, language, colors: NOTEBOOK_COLORS,
  });
  initializeEditor(); renderTabs(); updateEditorVisibility(); renderLinks(); renderLibraryPreferences(); updateSidePanel(); updateFocusToggle(); updateImageTextTools(); syncNoteSettingsFontScale(); renderNoteShortcutSettings();
  updateBrowserControls();
  window.CanvasNoteWorkspace = { activate, deactivate, preload, preloadGraph, flushSave, toggleCanvasPanel,
    async reviewSource(source) {
      if(!state.active || typeof source.path!=='string')return;
      if(source.kind==='pdf')return openAttachment('pdf',source);
      await openNote(source.path);
      if(state.current?.path===source.path && liveEditor?.view && Number.isInteger(source.from)){
        liveEditor.view.dispatch({selection:{anchor:Math.max(0,Math.min(source.from,liveEditor.view.state.doc.length))},scrollIntoView:true});
      }
    },
    refresh: (announce) => triggerExternalSync({ announce: !!announce }),
    get backgroundBusy() { return !!(state.importRunning || state.openingPath || noteMovePromise || editorInputPending()); },
    get dirty() { return hasPendingEdits() || !!window.RelatumNoteCanvas?.dirty; },
    get currentPath() { return state.current ? state.current.path : ''; },
    get usagePath() { return graphPresentation || browserResultsActive() ? '' : state.current?.path || ''; } };
})();
