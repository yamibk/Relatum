// 起步页 — 阶段 3b（自定义分组）+ 左侧分组栏布局
// - /api/recent 返回 {groups, files}
// - 左栏：最近 + 各分组（带数量），点选某组；底部"+ 新建分组"；组右键 改名/删除
// - 右栏：当前选中组的画布列表（点击打开 / 右键 重命名·资源管理器·移除·移动到）
// - 选中的组记在 localStorage；失效文件标记并提示移除

(function () {
  'use strict';
  const features = window.RelatumFeatureRuntime;
  const pageLayout = window.RelatumPageLayout;

  const main = document.querySelector('.start-main');
  const workspacePanels = Array.from(document.querySelectorAll('[data-start-workspace-panel]'));
  const workspaceButtons = Array.from(document.querySelectorAll('button[data-start-workspace]'));
  const workspaceStage = document.querySelector('.start-workspace-stage');
  const loadingView = document.querySelector('[data-view="loading"]');
  const emptyView = document.querySelector('[data-view="empty"]');
  const recentView = document.querySelector('[data-view="recent"]');
  const dots = document.querySelector('[data-role="page-dots"]');
  const trashEntry = document.querySelector('[data-role="trash-entry"]');
  const bookView = document.querySelector('.book-view');
  const spineEl = document.querySelector('.left-spine');
  const bookStage = document.querySelector('[data-role="book-stage"]');
  const bookPage = document.querySelector('[data-role="book-page"]');
  let navigation = null;
  let spineView = null;
  let navigationExitPreview = null;
  let navigationComposing = false;
  let pageLayoutChanging = false;
  let startPageHidden = false;
  let spineDotsOrder = '';
  const fileList = document.querySelector('[data-role="file-list"]');
  const panelTitle = document.querySelector('[data-role="panel-title"]');
  const recentSyncButton = document.querySelector('[data-action="recent-sync"]');
  const librarySearch = document.querySelector('[data-role="library-search"]');
  const librarySearchInput = document.querySelector('[data-role="library-search-input"]');
  const librarySearchScope = document.querySelector('[data-role="library-search-scope"]');
  const librarySearchCount = document.querySelector('[data-role="library-search-count"]');
  const librarySearchClear = document.querySelector('[data-action="library-search-clear"]');
  const librarySearchStatus = document.querySelector('[data-role="library-search-status"]');
  const ctxMenu = document.querySelector('[data-role="context-menu"]');
  const toastEl = document.querySelector('[data-role="toast"]');
  const startNotice = document.querySelector('[data-role="start-notice"]');
  const startHelp = document.querySelector('[data-role="start-help"]');
  const startHelpTrigger = document.querySelector('[data-action="start-help-open"]');
  const startThemeToggles = Array.from(document.querySelectorAll('[data-action="start-theme-toggle"]'));
  const startSpeedRange = document.querySelector('[data-role="start-speed-range"]');
  const startSpeedValue = document.querySelector('[data-role="start-speed-value"]');
  const spineSpeedRange = document.querySelector('[data-role="spine-speed-range"]');
  const spineSpeedValue = document.querySelector('[data-role="spine-speed-value"]');
  const careerScrollFeelRanges = Array.from(document.querySelectorAll('[data-role="career-scroll-feel-range"]'));
  const careerScrollFeelValues = Array.from(document.querySelectorAll('[data-role="career-scroll-feel-value"]'));
  const careerScrollRevealToggle = document.querySelector('[data-role="career-scroll-reveal-toggle"]');
  const notesInertiaRange = document.querySelector('[data-role="notes-inertia-range"]');
  const notesInertiaValue = document.querySelector('[data-role="notes-inertia-value"]');
  const notesStackHoverDelayRange = document.querySelector('[data-role="notes-stack-hover-delay-range"]');
  const notesStackHoverDelayValue = document.querySelector('[data-role="notes-stack-hover-delay-value"]');
  const notesConsole = document.querySelector('[data-role="notes-console"]');
  const notesConsoleTrigger = document.querySelector('[data-role="notes-console-trigger"]');
  const notesConsolePanel = document.querySelector('[data-role="notes-console-panel"]');
  const notesConsoleColors = document.querySelector('[data-role="notes-console-colors"]');
  const notesConsoleReset = document.querySelector('[data-role="notes-console-reset"]');
  const notesConsoleHelpTrigger = document.querySelector('[data-role="notes-console-help-trigger"]');
  const notesConsoleShortcutsToggle = document.querySelector('[data-role="notes-console-shortcuts-toggle"]');
  const notesConsoleHelpPanel = document.querySelector('[data-role="notes-console-help-panel"]');

  const goalTreeSimpleToggle = document.querySelector('[data-role="goal-tree-simple-toggle"]');
  const goalTreeUnlockToggle = document.querySelector('[data-role="goal-tree-unlock-toggle"]');
  const treePageRootTitleToggle = document.querySelector('[data-role="tree-page-root-title-toggle"]');
  const treePageRootTitleSizeRange = document.querySelector('[data-role="tree-page-root-title-size-range"]');
  const treePageRootTitleSizeValue = document.querySelector('[data-role="tree-page-root-title-size-value"]');
  const treePageDescendantOpacityRange = document.querySelector('[data-role="tree-page-descendant-opacity-range"]');
  const treePageDescendantOpacityValue = document.querySelector('[data-role="tree-page-descendant-opacity-value"]');
  const treePageRoutePanel = document.querySelector('.tree-page-route-panel');
  const darkCardPresentationSettings = document.querySelector('[data-role="dark-card-presentation-settings"]');
  const darkCardPresentationRanges = Array.from(document.querySelectorAll('[data-role="dark-card-presentation-range"]'));
  const darkCardPresentationValues = Array.from(document.querySelectorAll('[data-role="dark-card-presentation-value"]'));
  const darkCardInkSwitches = Array.from(document.querySelectorAll('[data-role="dark-card-ink-switch"]'));
  const librarySearchToggle = document.querySelector('[data-role="library-search-toggle"]');
  const initialView = new URLSearchParams(window.location.search).get('view') || '';

  if (!main || !emptyView || !recentView || !dots || !fileList || !ctxMenu) return;

  let lastGroups = [];
  let lastFiles = [];
  let recentLimit = 30;
  let validGroupIds = new Set();
  let fileBuckets = new Map();
  let recentRefreshSeq = 0;
  let libraryLoaded = false;
  let libraryReadSettled = false;
  let firstCanvasReady = false;
  let fileStatsRequestSeq = 0;
  const fileStatsCache = new Map();
  let fileStatsObserver = null;
  let librarySearchQuery = '';
  let librarySearchMode = 'current';
  let librarySearchEnabled = false;
  let librarySearchFrame = 0;
  let librarySearchRenderSeq = 0;
  let librarySearchAnnounceTimer = 0;
  let librarySearchRestoreScroll = null;
  let libraryTitleCollator = null;
  let draggingPath = null;   // 3c：正在拖拽的文件路径（dataTransfer 的兜底）
  const flashImportPaths = new Set(); // 新导入画布的路径，渲染后各播一次入场动画
  // 3d：键盘归类
  let panelFiles = [];       // 右栏当前显示的文件（= filesOf(activeGroup)）
  let selectedIndex = -1;    // 右栏键盘选中项下标（-1=未选）
  let pendingDeleteIndex = -1; // 右方向键：待确认删除（再按一次右键执行）
  const trashingPaths = new Set(); // 防止右键菜单与键盘对同一画布重复提交
  function isView(name) { return navigation?.getState().current.view === name; }
  const FAVORITES_PAGE = '__favorites__';
  const INBOX_PAGE = '__inbox__';
  const LARGE_LIST_THRESHOLD = 80;
  const STAGGER_LIST_LIMIT = 40;
  // 当前选中的分组 id（''=最近），记住上次选择
  let activeGroup = '';
  try { activeGroup = localStorage.getItem('canvas:activeGroup') || ''; } catch (e) {}
  const START_THEME_KEY = 'canvas:startTheme';
  const START_BACKGROUND_KEY = 'canvas:startBackgroundStyle';
  let startTheme = 'light';
  let startBackgroundStyle = 'simple';
  let startThemeApplyFrame = 0;
  const START_SPEED_KEY = 'canvas:startTurnMs';
  const START_SPEED_MIN = 180;
  const START_SPEED_MAX = 500;
  const START_SPEED_DEFAULT = 210;
  const SPINE_SPEED_KEY = 'canvas:spineMotionMs:v1';
  const SPINE_SPEED_DEFAULT = 447;
  const SPINE_SPEED_MIN = 100;
  const SPINE_SPEED_MAX = 800;
  const CAREER_SCROLL_FEEL_KEY = 'canvas:careerScrollFeel:v1';
  const CAREER_SCROLL_IDLE_KEY = 'canvas:careerScrollIdleMs:v1';
  const CAREER_SCROLL_IDLE_MIN = 20;
  const CAREER_SCROLL_IDLE_MAX = 160;
  const CAREER_SCROLL_IDLE_DEFAULT = 50;
  const CAREER_SCROLL_FEEL_DEFAULTS = Object.freeze({
    strength: 100,
    inertia: 45,
    acceleration: 60,
    maxSpeed: 2400,
    pauseReveal: false,
  });
  const EXPECTED_RUNTIME_SCHEMA = 3;
  const NOTES_INERTIA_KEY = 'canvas:notesInertia';
  const NOTES_INERTIA_DEFAULT = 0.45;
  const NOTES_STACK_HOVER_DELAY_KEY = 'canvas:notesStackHoverDelay';
  const NOTES_STACK_HOVER_DELAY_DEFAULT = 320;
  const NOTES_CREATE_BROWSE_SHORTCUTS_DISABLED_KEY = 'canvas:notesCreateBrowseShortcutsDisabled:v1';
  const NOTES_CONSOLE_HOTSPOT_WIDTH = 48;
  const NOTES_CONSOLE_HOTSPOT_HEIGHT = 72;

  const GOAL_TREE_SIMPLE_KEY = 'canvas:studyGoalTreeSimpleMode:v1';
  const GOAL_TREE_ENFORCE_UNLOCK_KEY = 'canvas:goalTreeEnforceUnlock:v1';
  const TREE_PAGE_ROOT_TITLE_HIDDEN_KEY = 'canvas:treePageRootTitleHidden:v1';
  const TREE_PAGE_ROOT_TITLE_SIZE_KEY = 'canvas:treePageRootTitleSize:v1';
  const TREE_PAGE_ROOT_TITLE_SIZE_DEFAULT = 25;
  const TREE_PAGE_ROOT_TITLE_SIZE_MIN = 16;
  const TREE_PAGE_ROOT_TITLE_SIZE_MAX = 36;
  const TREE_PAGE_DESCENDANT_OPACITY_KEY = 'canvas:treePageDescendantOpacity:v1';
  const TREE_PAGE_DESCENDANT_OPACITY_DEFAULT = 20;
  const DARK_CARD_PRESENTATION_KEY = 'canvas:darkCardPresentation:v1';
  const DARK_CARD_FILL_DEFAULT = 15;
  const DARK_CARD_ACCENT_DEFAULT = 100;
  const DARK_CARD_INK_DEFAULT = 'light';
  const LIBRARY_SEARCH_ENABLED_KEY = 'canvas:librarySearchEnabled';
  let startTurnSpeed = START_SPEED_DEFAULT;
  let notesInertia = NOTES_INERTIA_DEFAULT;
  let darkCardPresentation = null;
  let startViewTransitionTimer = 0;
  let startViewMotionVersion = 0;
  let lastMotionRoute = null;
  const START_VIEW_MOTION_CLASSES = ['view-entering', 'view-leaving', 'view-motion-forward', 'view-motion-back'];
  // No legacy heartbeat or JSON ledger collector.

  function englishUI() {
    return !!(window.RelatumI18n && window.RelatumI18n.language === 'en');
  }
  const workspaceRuntime = window.RelatumWorkspaceRuntime.create({
    turnSpeed: () => startTurnSpeed,
    onChange: () => syncStartPageActivity(),
    onCanvasReveal: () => spineView?.invalidate({ animate: false }),
    notice: (title, message) => showStartNotice(message, title),
  });

  function preloadEditorBackground(background) {
    if (features.preloadEnabled === false || !features.visibleWorkspaces(workspaceRuntime.layout).includes('canvas')) return;
    if (!background || typeof background !== 'object') return;
    let source = '';
    if (background.type === 'image' && background.path) {
      source = '/api/background-image?path=' + encodeURIComponent(background.path);
    } else if (background.type === 'gradient' && background.preset === 'polar-light') {
      source = '/sky-dark.png';
    }
    if (!source) return;
    // 背景偏好返回后立即以低优先级预热。此前放进 requestIdleCallback，用户在
    // 一秒内打开画布时导航往往先发生，预热还没开始；现在配合 ETag 缓存可跨页复用。
    const image = new Image();
    image.decoding = 'async';
    try { image.fetchPriority = 'low'; } catch (e) {}
    image.src = source;
  }

  // 编辑器首帧需要在 /api/load 返回前选好深浅等待底色。起步页提前同步语义，
  // 并在空闲时预热当前背景，让进入编辑器时尽量直接命中浏览器缓存。
  if (features.enabled('canvas.editor')) fetch('/api/background-preference', { cache: 'no-store' })
    .then((resp) => resp.ok ? resp.json() : null)
    .then((json) => {
      const tone = json && json.configured && json.background && json.background.tone === 'dark'
        ? 'dark' : 'light';
      try { localStorage.setItem('canvas:backgroundTone', tone); } catch (e) {}
      if (json && json.configured) preloadEditorBackground(json.background);
    })
    .catch(() => {});

  function warmEditorResources() {
    if (features.preloadEnabled === false || !features.enabled('canvas.editor') || document.hidden
        || !features.visibleWorkspaces(workspaceRuntime.layout).includes('canvas')) return;
    const resources = document.querySelector('meta[name="editor-resources"]')?.content;
    if (!resources) return;
    for (const url of resources.split(' ')) {
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = url;
      link.fetchPriority = 'low';
      document.head.appendChild(link);
    }
  }
  if (window.requestIdleCallback) window.requestIdleCallback(warmEditorResources);
  else window.setTimeout(warmEditorResources, 800);

  function applyStartTheme(theme) {
    startTheme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.startTheme = startTheme;
    document.body.dataset.startTheme = startTheme;
    const dark = startTheme === 'dark';
    startThemeToggles.forEach((button) => {
      const label = dark ? '切换为浅色起始页' : '切换为深色起始页';
      button.setAttribute('aria-pressed', dark ? 'true' : 'false');
      button.dataset.i18nSourceAriaLabel = label;
      button.setAttribute('aria-label', window.RelatumI18n?.t(label) || label);
    });
    syncDarkCardPresentationControls();
  }

  function applyStartBackgroundStyle(style, persist) {
    startBackgroundStyle = style === 'scenic' ? 'scenic' : 'simple';
    document.body.dataset.startBackground = startBackgroundStyle;
    document.documentElement.dataset.startBackground = startBackgroundStyle;
    document.querySelectorAll('[data-role="start-background-switch"] button').forEach((button) => {
      const active = button.dataset.backgroundStyle === startBackgroundStyle;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (persist) {
      try { localStorage.setItem(START_BACKGROUND_KEY, startBackgroundStyle); } catch (e) {}
    }
  }

  function transitionStartTheme(next) {
    const nextTheme = next === 'dark' ? 'dark' : 'light';
    // Page colors switch immediately; the shared sun/moon SVG keeps its own transition.
    document.body.classList.add('theme-instant');
    applyStartTheme(nextTheme);
    void document.body.offsetWidth;   // 强制同步提交“无过渡 + 新主题”这一帧
    if (startThemeApplyFrame) cancelAnimationFrame(startThemeApplyFrame);
    startThemeApplyFrame = requestAnimationFrame(() => {
      startThemeApplyFrame = 0;
      document.body.classList.remove('theme-instant');
    });
  }

  function clampStartSpeed(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return START_SPEED_DEFAULT;
    const rounded = Math.round(n / 10) * 10;
    return Math.max(START_SPEED_MIN, Math.min(START_SPEED_MAX, rounded));
  }

  function setStartMsVar(name, value) {
    document.documentElement.style.setProperty(name, Math.round(value) + 'ms');
  }

  function applySpineSpeed(value, persist) {
    const n = Number(value);
    const ms = value == null || value === '' || !Number.isFinite(n)
      ? SPINE_SPEED_DEFAULT
      : Math.max(SPINE_SPEED_MIN, Math.min(SPINE_SPEED_MAX, Math.round(n)));
    setStartMsVar('--spine-motion-ms', ms);
    if (spineSpeedRange) {
      spineSpeedRange.value = String(ms);
      spineSpeedRange.setAttribute('aria-valuetext', ms + 'ms');
    }
    if (spineSpeedValue) spineSpeedValue.textContent = ms + 'ms';
    if (persist) {
      try { localStorage.setItem(SPINE_SPEED_KEY, String(ms)); } catch (e) {}
    }
  }

  function applyStartSpeed(value, persist) {
    const ms = clampStartSpeed(value);
    startTurnSpeed = ms;
    setStartMsVar('--start-turn-ms', ms);
    setStartMsVar('--start-turn-leave-ms', Math.max(165, ms * 0.92));
    setStartMsVar('--start-turn-fade-ms', Math.max(110, ms * 0.6));
    setStartMsVar('--start-turn-out-fade-ms', Math.max(80, ms * 0.38));
    setStartMsVar('--start-rest-fade-ms', Math.max(240, ms * 1.36));
    setStartMsVar('--start-stage-fade-ms', Math.max(230, ms * 1.28));
    setStartMsVar('--start-orb-ms', Math.max(180, ms * 0.92));
    setStartMsVar('--start-orb-fade-ms', Math.max(70, ms * 0.32));
    if (startSpeedRange && startSpeedRange.value !== String(ms)) startSpeedRange.value = String(ms);
    if (startSpeedValue) startSpeedValue.textContent = ms + 'ms';
    if (startSpeedRange) startSpeedRange.setAttribute('aria-valuetext', ms + 'ms');
    if (persist) {
      try { localStorage.setItem(START_SPEED_KEY, String(ms)); } catch (e) {}
    }
  }

  function clampCareerScrollIdle(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return CAREER_SCROLL_IDLE_DEFAULT;
    const rounded = Math.round(n / 10) * 10;
    return Math.max(CAREER_SCROLL_IDLE_MIN, Math.min(CAREER_SCROLL_IDLE_MAX, rounded));
  }

  function clampCareerScrollFeel(key, value) {
    if (key === 'pauseReveal') return value !== false;
    const n = Number(value);
    if (key === 'idleMs') return clampCareerScrollIdle(n);
    const fallback = CAREER_SCROLL_FEEL_DEFAULTS[key];
    if (!Number.isFinite(n) || fallback == null) return fallback;
    if (key === 'strength') return Math.max(50, Math.min(200, Math.round(n / 5) * 5));
    if (key === 'inertia' || key === 'acceleration') return Math.max(0, Math.min(100, Math.round(n / 5) * 5));
    if (key === 'maxSpeed') return Math.max(600, Math.min(3600, Math.round(n / 100) * 100));
    return fallback;
  }

  function readCareerScrollFeel() {
    let raw = null;
    let idleMs = CAREER_SCROLL_IDLE_DEFAULT;
    try { raw = JSON.parse(localStorage.getItem(CAREER_SCROLL_FEEL_KEY) || 'null'); } catch (e) {}
    try { idleMs = clampCareerScrollIdle(localStorage.getItem(CAREER_SCROLL_IDLE_KEY) || CAREER_SCROLL_IDLE_DEFAULT); } catch (e) {}
    const next = Object.assign({}, CAREER_SCROLL_FEEL_DEFAULTS, raw || {});
    Object.keys(CAREER_SCROLL_FEEL_DEFAULTS).forEach((key) => { next[key] = clampCareerScrollFeel(key, next[key]); });
    next.idleMs = idleMs;
    return next;
  }

  function careerScrollFeelLabel(key, value) {
    if (key === 'idleMs') return value + 'ms';
    if (key === 'maxSpeed') return value + 'px/s';
    return value + '%';
  }

  function applyCareerScrollFeel(settings, persist) {
    const next = Object.assign({}, CAREER_SCROLL_FEEL_DEFAULTS, settings || {});
    Object.keys(CAREER_SCROLL_FEEL_DEFAULTS).forEach((key) => { next[key] = clampCareerScrollFeel(key, next[key]); });
    next.idleMs = clampCareerScrollIdle(settings && settings.idleMs);
    careerScrollFeelRanges.forEach((input) => {
      const key = input.dataset.setting;
      if (!key || next[key] == null) return;
      input.value = String(next[key]);
      input.setAttribute('aria-valuetext', careerScrollFeelLabel(key, next[key]));
    });
    careerScrollFeelValues.forEach((output) => {
      const key = output.dataset.setting;
      if (key && next[key] != null) output.textContent = careerScrollFeelLabel(key, next[key]);
    });
    if (careerScrollRevealToggle) careerScrollRevealToggle.checked = next.pauseReveal;
    if (persist) {
      try {
        const stored = {};
        Object.keys(CAREER_SCROLL_FEEL_DEFAULTS).forEach((key) => { stored[key] = next[key]; });
        localStorage.setItem(CAREER_SCROLL_FEEL_KEY, JSON.stringify(stored));
        localStorage.setItem(CAREER_SCROLL_IDLE_KEY, String(next.idleMs));
      } catch (e) {}
    }
    document.dispatchEvent(new CustomEvent('relatum:career-scroll-feel', { detail: next }));
    document.dispatchEvent(new CustomEvent('relatum:career-scroll-idle', { detail: { ms: next.idleMs } }));
    return next;
  }

  function clampNotesInertia(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return NOTES_INERTIA_DEFAULT;
    return Math.round(Math.max(0, Math.min(1.2, n)) * 20) / 20;
  }

  function applyNotesInertia(value, persist) {
    const v = clampNotesInertia(value);
    notesInertia = v;
    if (notesInertiaRange && notesInertiaRange.value !== String(v)) notesInertiaRange.value = String(v);
    if (notesInertiaValue) notesInertiaValue.textContent = Math.round(v * 100) + '%';
    if (notesInertiaRange) notesInertiaRange.setAttribute('aria-valuetext', Math.round(v * 100) + '%');
    if (persist) {
      try { localStorage.setItem(NOTES_INERTIA_KEY, String(v)); } catch (e) {}
      if (window.CanvasNotes && typeof window.CanvasNotes.setInertia === 'function') {
        window.CanvasNotes.setInertia(v);
      }
    }
  }

  function clampNotesStackHoverDelay(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return NOTES_STACK_HOVER_DELAY_DEFAULT;
    return Math.max(0, Math.min(1200, Math.round(n / 20) * 20));
  }

  function applyNotesStackHoverDelay(value, persist) {
    const v = clampNotesStackHoverDelay(value);
    if (notesStackHoverDelayRange && notesStackHoverDelayRange.value !== String(v)) notesStackHoverDelayRange.value = String(v);
    if (notesStackHoverDelayValue) notesStackHoverDelayValue.textContent = v + 'ms';
    if (notesStackHoverDelayRange) notesStackHoverDelayRange.setAttribute('aria-valuetext', v + 'ms');
    if (persist) {
      try { localStorage.setItem(NOTES_STACK_HOVER_DELAY_KEY, String(v)); } catch (e) {}
      if (window.CanvasNotes && typeof window.CanvasNotes.setStackHoverDelay === 'function') {
        window.CanvasNotes.setStackHoverDelay(v);
      }
    }
  }

  function applyNotesCreateBrowseShortcutsDisabled(disabled, persist) {
    const active = disabled !== false;
    if (notesConsoleShortcutsToggle) {
      notesConsoleShortcutsToggle.setAttribute('aria-checked', active ? 'true' : 'false');
      const label = englishUI()
        ? (active ? 'Create and browse shortcuts disabled' : 'Create and browse shortcuts enabled')
        : (active ? '创建与浏览快捷键已禁用' : '创建与浏览快捷键已启用');
      notesConsoleShortcutsToggle.title = label;
      notesConsoleShortcutsToggle.setAttribute('aria-label', label);
    }
    if (persist) {
      try { localStorage.setItem(NOTES_CREATE_BROWSE_SHORTCUTS_DISABLED_KEY, active ? '1' : '0'); } catch (e) {}
      if (window.CanvasNotes && typeof window.CanvasNotes.setCreateBrowseShortcutsDisabled === 'function') {
        window.CanvasNotes.setCreateBrowseShortcutsDisabled(active);
      }
    }
    return active;
  }



  // Recording preferences are owned by the unified usage service.


  function applyGoalTreeSimpleMode(simple, persist) {
    const active = simple !== false;
    if (goalTreeSimpleToggle) goalTreeSimpleToggle.checked = active;
    if (persist) {
      try { localStorage.setItem(GOAL_TREE_SIMPLE_KEY, active ? '1' : '0'); } catch (e) {}
    }
    window.dispatchEvent(new CustomEvent('relatum:goal-tree-simple-mode-change', {
      detail: { simple: active },
    }));
  }

  function applyGoalTreeUnlockEnforcement(enforced, persist) {
    const active = enforced === true;
    if (goalTreeUnlockToggle) goalTreeUnlockToggle.checked = active;
    if (persist) {
      try { localStorage.setItem(GOAL_TREE_ENFORCE_UNLOCK_KEY, active ? '1' : '0'); } catch (e) {}
    }
    window.dispatchEvent(new CustomEvent('relatum:goal-tree-unlock-enforcement-change', {
      detail: { enforced: active },
    }));
  }

  function applyTreePageRootTitleHidden(hidden, persist) {
    const active = hidden === true;
    if (treePageRootTitleToggle) treePageRootTitleToggle.checked = active;
    if (persist) {
      try { localStorage.setItem(TREE_PAGE_ROOT_TITLE_HIDDEN_KEY, active ? '1' : '0'); } catch (e) {}
    }
    window.dispatchEvent(new CustomEvent('relatum:tree-page-root-title-change', {
      detail: { hidden: active },
    }));
  }

  function clampTreePageRootTitleSize(value) {
    const size = Math.round(Number(value));
    if (!Number.isFinite(size)) return TREE_PAGE_ROOT_TITLE_SIZE_DEFAULT;
    return Math.max(TREE_PAGE_ROOT_TITLE_SIZE_MIN, Math.min(TREE_PAGE_ROOT_TITLE_SIZE_MAX, size));
  }

  function applyTreePageRootTitleSize(value, persist) {
    const size = clampTreePageRootTitleSize(value);
    if (treePageRootTitleSizeRange) treePageRootTitleSizeRange.value = String(size);
    if (treePageRootTitleSizeValue) treePageRootTitleSizeValue.textContent = size + 'px';
    document.documentElement.style.setProperty('--tree-page-root-title-size', size + 'px');
    if (persist) {
      try { localStorage.setItem(TREE_PAGE_ROOT_TITLE_SIZE_KEY, String(size)); } catch (e) {}
    }
    window.dispatchEvent(new CustomEvent('relatum:tree-page-root-title-size-change', {
      detail: { size: size },
    }));
  }

  function clampDarkCardStrength(value, fallback) {
    if (value == null || typeof value === 'boolean' || String(value).trim() === '') {
      return fallback;
    }
    const strength = Number(value);
    if (!Number.isFinite(strength)) return fallback;
    return Math.max(0, Math.min(100, Math.round(strength / 5) * 5));
  }

  function applyTreePageDescendantOpacity(value, persist) {
    const number = value == null || String(value).trim() === '' ? NaN : Number(value);
    const percent = Number.isFinite(number)
      ? Math.max(0, Math.min(100, Math.round(number))) : TREE_PAGE_DESCENDANT_OPACITY_DEFAULT;
    if (treePageDescendantOpacityRange) {
      treePageDescendantOpacityRange.value = String(percent);
      treePageDescendantOpacityRange.setAttribute('aria-valuetext', percent + '%');
    }
    if (treePageDescendantOpacityValue) treePageDescendantOpacityValue.textContent = percent + '%';
    treePageRoutePanel?.style.setProperty('--tree-page-descendant-opacity', String(percent / 100));
    if (persist) {
      try { localStorage.setItem(TREE_PAGE_DESCENDANT_OPACITY_KEY, String(percent)); } catch (e) {}
    }
  }

  function normalizeDarkCardInk(value) {
    return value === 'auto' || value === 'dark' ? value : DARK_CARD_INK_DEFAULT;
  }

  function normalizeDarkCardPresentation(value) {
    const source = value && typeof value === 'object' ? value : {};
    const tree = source.tree && typeof source.tree === 'object' ? source.tree : {};
    const study = source.study && typeof source.study === 'object' ? source.study : {};
    return {
      version: 1,
      tree: {
        fill: clampDarkCardStrength(tree.fill, DARK_CARD_FILL_DEFAULT),
        accent: clampDarkCardStrength(tree.accent, DARK_CARD_ACCENT_DEFAULT),
        ink: normalizeDarkCardInk(tree.ink),
      },
      study: {
        fill: clampDarkCardStrength(study.fill, DARK_CARD_FILL_DEFAULT),
        accent: clampDarkCardStrength(study.accent, DARK_CARD_ACCENT_DEFAULT),
        ink: normalizeDarkCardInk(study.ink),
      },
    };
  }

  function readDarkCardPresentation() {
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(DARK_CARD_PRESENTATION_KEY) || 'null'); } catch (e) {}
    if (!stored && window.RelatumBoot && window.RelatumBoot.darkCardPresentation) {
      stored = window.RelatumBoot.darkCardPresentation;
    }
    return normalizeDarkCardPresentation(stored);
  }

  function syncDarkCardPresentationControls() {
    if (!darkCardPresentation) return;
    const dark = document.documentElement.dataset.startTheme === 'dark';
    if (darkCardPresentationSettings) {
      darkCardPresentationSettings.classList.toggle('is-disabled', !dark);
      darkCardPresentationSettings.setAttribute('aria-disabled', dark ? 'false' : 'true');
    }
    darkCardPresentationRanges.forEach((input) => {
      const page = input.dataset.page;
      const setting = input.dataset.setting;
      if (darkCardPresentation[page] && darkCardPresentation[page][setting] != null) {
        input.value = String(darkCardPresentation[page][setting]);
      }
      input.disabled = !dark;
    });
    darkCardPresentationValues.forEach((output) => {
      const page = output.dataset.page;
      const setting = output.dataset.setting;
      if (darkCardPresentation[page] && darkCardPresentation[page][setting] != null) {
        output.textContent = darkCardPresentation[page][setting] + '%';
      }
    });
    darkCardInkSwitches.forEach((control) => {
      const page = control.dataset.page;
      const ink = normalizeDarkCardInk(darkCardPresentation[page] && darkCardPresentation[page].ink);
      control.dataset.value = ink;
      control.querySelectorAll('button[data-ink]').forEach((button) => {
        const active = button.dataset.ink === ink;
        button.classList.toggle('active', active);
        button.setAttribute('aria-checked', active ? 'true' : 'false');
        button.tabIndex = active ? 0 : -1;
        button.disabled = !dark;
      });
    });
  }

  function applyDarkCardPresentation(value, persist) {
    darkCardPresentation = normalizeDarkCardPresentation(value);
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--tree-dark-card-fill-strength', darkCardPresentation.tree.fill + '%');
    rootStyle.setProperty('--tree-dark-card-accent-strength', darkCardPresentation.tree.accent + '%');
    rootStyle.setProperty('--study-dark-card-fill-strength', darkCardPresentation.study.fill + '%');
    rootStyle.setProperty('--study-dark-card-accent-strength', darkCardPresentation.study.accent + '%');
    window.RelatumBoot = window.RelatumBoot || {};
    window.RelatumBoot.darkCardPresentation = darkCardPresentation;
    syncDarkCardPresentationControls();
    if (persist) {
      try { localStorage.setItem(DARK_CARD_PRESENTATION_KEY, JSON.stringify(darkCardPresentation)); } catch (e) {}
    }
    document.dispatchEvent(new CustomEvent('relatum:dark-card-presentation-change', {
      detail: darkCardPresentation,
    }));
    return darkCardPresentation;
  }

  function applyLibrarySearchEnabled(enabled, persist) {
    const active = enabled === true;
    const wasEnabled = librarySearchEnabled;
    const hadQuery = !!String(librarySearchQuery || (librarySearchInput && librarySearchInput.value) || '').trim();
    librarySearchEnabled = active;
    if (librarySearchToggle) librarySearchToggle.checked = active;
    document.body.dataset.librarySearchEnabled = active ? '1' : '0';
    if (librarySearch) {
      librarySearch.toggleAttribute('inert', !active);
      librarySearch.setAttribute('aria-hidden', String(!active));
    }
    if (!active) {
      if (librarySearchFrame) {
        cancelAnimationFrame(librarySearchFrame);
        librarySearchFrame = 0;
      }
      if (librarySearchInput) librarySearchInput.value = '';
      librarySearchQuery = '';
      clearTimeout(librarySearchAnnounceTimer);
      if (librarySearchStatus) librarySearchStatus.textContent = '';
      if (hadQuery && fileList.childElementCount) {
        renderPanel({ searchUpdate: true });
        if (bookStage && librarySearchRestoreScroll != null) {
          const restore = librarySearchRestoreScroll;
          librarySearchRestoreScroll = null;
          requestAnimationFrame(() => { bookStage.scrollTop = restore; });
        }
      } else if (wasEnabled || fileList.childElementCount) {
        syncLibrarySearchChrome(panelFiles.length);
      }
    } else if (!wasEnabled) {
      syncLibrarySearchChrome(panelFiles.length);
    }
    if (persist) {
      try { localStorage.setItem(LIBRARY_SEARCH_ENABLED_KEY, active ? '1' : '0'); } catch (e) {}
    }
  }

  function startViewCleanupDelay(previous, next) {
    if (next === 'review') return Math.max(760, startTurnSpeed + 500);
    if (previous === 'review') return Math.max(480, startTurnSpeed + 220);
    return Math.max(280, startTurnSpeed + 140);
  }

  function startBookSwapDelay() {
    return Math.max(90, Math.round(startTurnSpeed * 0.4));
  }

  function startBookFlipDoneDelay() {
    return Math.max(220, Math.round(startTurnSpeed * 1.08));
  }

  try { startTurnSpeed = clampStartSpeed(localStorage.getItem(START_SPEED_KEY) || START_SPEED_DEFAULT); } catch (e) {
    startTurnSpeed = START_SPEED_DEFAULT;
  }
  applyStartSpeed(startTurnSpeed, false);
  let savedSpineSpeed = null;
  try { savedSpineSpeed = localStorage.getItem(SPINE_SPEED_KEY); } catch (e) {}
  applySpineSpeed(savedSpineSpeed, false);
  applyCareerScrollFeel(readCareerScrollFeel(), false);
  try { notesInertia = clampNotesInertia(localStorage.getItem(NOTES_INERTIA_KEY) || NOTES_INERTIA_DEFAULT); } catch (e) {
    notesInertia = NOTES_INERTIA_DEFAULT;
  }
  applyNotesInertia(notesInertia, false);
  let notesStackHoverDelay = NOTES_STACK_HOVER_DELAY_DEFAULT;
  try { notesStackHoverDelay = clampNotesStackHoverDelay(localStorage.getItem(NOTES_STACK_HOVER_DELAY_KEY) || NOTES_STACK_HOVER_DELAY_DEFAULT); } catch (e) {
    notesStackHoverDelay = NOTES_STACK_HOVER_DELAY_DEFAULT;
  }
  applyNotesStackHoverDelay(notesStackHoverDelay, false);
  let notesCreateBrowseShortcutsDisabled = true;
  try {
    notesCreateBrowseShortcutsDisabled = localStorage.getItem(NOTES_CREATE_BROWSE_SHORTCUTS_DISABLED_KEY) !== '0';
  } catch (e) {}
  applyNotesCreateBrowseShortcutsDisabled(notesCreateBrowseShortcutsDisabled, false);



  let goalTreeSimpleInit = true;
  try { goalTreeSimpleInit = localStorage.getItem(GOAL_TREE_SIMPLE_KEY) !== '0'; } catch (e) {}
  applyGoalTreeSimpleMode(goalTreeSimpleInit, false);
  let goalTreeUnlockEnforcedInit = false;
  try { goalTreeUnlockEnforcedInit = localStorage.getItem(GOAL_TREE_ENFORCE_UNLOCK_KEY) === '1'; } catch (e) {}
  applyGoalTreeUnlockEnforcement(goalTreeUnlockEnforcedInit, false);
  let treePageRootTitleHiddenInit = false;
  try { treePageRootTitleHiddenInit = localStorage.getItem(TREE_PAGE_ROOT_TITLE_HIDDEN_KEY) === '1'; } catch (e) {}
  applyTreePageRootTitleHidden(treePageRootTitleHiddenInit, false);
  let treePageRootTitleSizeInit = TREE_PAGE_ROOT_TITLE_SIZE_DEFAULT;
  try { treePageRootTitleSizeInit = localStorage.getItem(TREE_PAGE_ROOT_TITLE_SIZE_KEY) || TREE_PAGE_ROOT_TITLE_SIZE_DEFAULT; } catch (e) {}
  applyTreePageRootTitleSize(treePageRootTitleSizeInit, false);
  let treePageDescendantOpacityInit;
  try { treePageDescendantOpacityInit = localStorage.getItem(TREE_PAGE_DESCENDANT_OPACITY_KEY); } catch (e) {}
  applyTreePageDescendantOpacity(treePageDescendantOpacityInit, false);
  applyDarkCardPresentation(readDarkCardPresentation(), false);
  let librarySearchEnabledInit = false;
  try { librarySearchEnabledInit = localStorage.getItem(LIBRARY_SEARCH_ENABLED_KEY) === '1'; } catch (e) {}
  applyLibrarySearchEnabled(librarySearchEnabledInit, false);
  if (startSpeedRange) {
    startSpeedRange.addEventListener('input', () => applyStartSpeed(startSpeedRange.value, true));
  }
  if (spineSpeedRange) {
    spineSpeedRange.addEventListener('input', () => applySpineSpeed(spineSpeedRange.value, true));
  }
  careerScrollFeelRanges.forEach((input) => {
    input.addEventListener('input', () => {
      const next = readCareerScrollFeel();
      next[input.dataset.setting] = input.value;
      applyCareerScrollFeel(next, true);
    });
  });
  if (careerScrollRevealToggle) {
    careerScrollRevealToggle.addEventListener('change', () => {
      const next = readCareerScrollFeel();
      next.pauseReveal = careerScrollRevealToggle.checked;
      applyCareerScrollFeel(next, true);
    });
  }
  if (notesInertiaRange) {
    notesInertiaRange.addEventListener('input', () => applyNotesInertia(notesInertiaRange.value, true));
  }
  if (notesStackHoverDelayRange) {
    notesStackHoverDelayRange.addEventListener('input', () => applyNotesStackHoverDelay(notesStackHoverDelayRange.value, true));
  }
  (function setupNotesConsole() {
    const notesView = document.querySelector('[data-role="notes-view"]');
    const palette = window.RelatumStickyPalette;
    if (!notesView || !notesConsole || !notesConsoleTrigger || !notesConsolePanel || !palette) return;
    let open = false;
    let nearTrigger = false;
    let resetTimer = 0;
    let consoleCloseTimer = 0;
    let helpCloseTimer = 0;
    let helpOpen = false;
    const allColors = notesConsolePanel.querySelector('[data-action="notes-colors-all"]');

    function setRevealed(revealed) {
      notesConsole.classList.toggle('is-revealed', !!revealed || open);
    }

    function setOpen(next, restoreFocus) {
      if (!next && !open && notesConsolePanel.classList.contains('is-closing')) {
        if (restoreFocus) notesConsoleTrigger.focus({ preventScroll: true });
        return;
      }
      const shouldAnimateClose = !next && !notesConsolePanel.hidden
        && !notesConsolePanel.classList.contains('is-closing') && !prefersReduced;
      clearTimeout(consoleCloseTimer);
      open = !!next;
      if (!open) setHelpOpen(false, false);
      notesConsole.classList.toggle('is-open', open);
      document.dispatchEvent(new CustomEvent('canvas:notes-consolechange', { detail: { open } }));
      notesConsoleTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
      notesConsolePanel.inert = !open;
      if (open) {
        notesConsolePanel.classList.remove('is-closing');
        notesConsolePanel.hidden = false;
        notesConsolePanel.removeAttribute('inert');
      } else {
        notesConsolePanel.setAttribute('inert', '');
        if (shouldAnimateClose) {
          notesConsolePanel.classList.add('is-closing');
          consoleCloseTimer = window.setTimeout(() => {
            if (open) return;
            notesConsolePanel.hidden = true;
            notesConsolePanel.classList.remove('is-closing');
          }, 160);
        } else if (!notesConsolePanel.classList.contains('is-closing')) {
          notesConsolePanel.hidden = true;
        }
      }
      setRevealed(open || nearTrigger || notesConsole.matches(':focus-within'));
      if (!open && restoreFocus) notesConsoleTrigger.focus({ preventScroll: true });
    }

    function setHelpOpen(next, restoreFocus) {
      if (!notesConsoleHelpTrigger || !notesConsoleHelpPanel) return;
      if (!next && !helpOpen && notesConsoleHelpPanel.classList.contains('is-closing')) {
        if (restoreFocus) notesConsoleHelpTrigger.focus({ preventScroll: true });
        return;
      }
      const shouldAnimateClose = !next && !notesConsoleHelpPanel.hidden
        && !notesConsoleHelpPanel.classList.contains('is-closing') && !prefersReduced;
      clearTimeout(helpCloseTimer);
      helpOpen = !!next;
      notesConsole.classList.toggle('is-help-open', helpOpen);
      notesConsoleHelpTrigger.setAttribute('aria-expanded', helpOpen ? 'true' : 'false');
      notesConsoleHelpPanel.inert = !helpOpen;
      if (helpOpen) {
        notesConsoleHelpPanel.classList.remove('is-closing');
        notesConsoleHelpPanel.hidden = false;
        notesConsoleHelpPanel.removeAttribute('inert');
      } else {
        notesConsoleHelpPanel.setAttribute('inert', '');
        if (shouldAnimateClose) {
          notesConsoleHelpPanel.classList.add('is-closing');
          helpCloseTimer = window.setTimeout(() => {
            if (helpOpen) return;
            notesConsoleHelpPanel.hidden = true;
            notesConsoleHelpPanel.classList.remove('is-closing');
          }, 160);
        } else if (!notesConsoleHelpPanel.classList.contains('is-closing')) {
          notesConsoleHelpPanel.hidden = true;
        }
      }
      if (!helpOpen && restoreFocus) notesConsoleHelpTrigger.focus({ preventScroll: true });
    }

    function localizedSwatchLabel(item) {
      return englishUI() ? item.en : item.zh;
    }

    function syncPaletteButtons() {
      const selected = new Set(typeof palette.getSelectedKeys === 'function'
        ? palette.getSelectedKeys() : palette.getEnabledKeys());
      notesConsoleColors.querySelectorAll('[data-notes-color]').forEach((button) => {
        const active = selected.has(button.dataset.notesColor);
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
        const item = palette.byKey(button.dataset.notesColor);
        if (item) {
          const label = localizedSwatchLabel(item);
          button.title = label;
          button.setAttribute('aria-label', (englishUI() ? 'Use ' : '参与随机生成：') + label);
        }
      });
      if (allColors) {
        const allSelected = selected.size === palette.keys.length;
        const label = englishUI()
          ? (allSelected ? 'Clear all' : 'Select all')
          : (allSelected ? '取消全选' : '全选');
        allColors.textContent = label;
        allColors.title = label;
        allColors.setAttribute('aria-label', label);
      }
    }

    palette.swatches.forEach((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'notes-console-color';
      button.dataset.notesColor = item.key;
      button.style.setProperty('--notes-console-swatch', item.hex);
      notesConsoleColors.appendChild(button);
    });
    syncPaletteButtons();

    notesConsoleColors.addEventListener('click', (event) => {
      const button = event.target.closest('[data-notes-color]');
      if (!button) return;
      const selected = new Set(typeof palette.getSelectedKeys === 'function'
        ? palette.getSelectedKeys() : palette.getEnabledKeys());
      const key = button.dataset.notesColor;
      if (selected.has(key)) selected.delete(key); else selected.add(key);
      palette.setEnabledKeys(Array.from(selected));
    });

    if (allColors) allColors.addEventListener('click', () => {
      const selected = typeof palette.getSelectedKeys === 'function'
        ? palette.getSelectedKeys() : palette.getEnabledKeys();
      palette.setEnabledKeys(selected.length === palette.keys.length ? [] : palette.keys);
    });
    if (notesConsoleHelpTrigger && notesConsoleHelpPanel) {
      notesConsoleHelpTrigger.addEventListener('click', (event) => {
        event.stopPropagation();
        setHelpOpen(!helpOpen, false);
      });
    }
    if (notesConsoleShortcutsToggle) {
      notesConsoleShortcutsToggle.addEventListener('click', () => {
        const disabled = notesConsoleShortcutsToggle.getAttribute('aria-checked') !== 'true';
        applyNotesCreateBrowseShortcutsDisabled(disabled, true);
      });
    }
    notesConsolePanel.addEventListener('click', (event) => {
      const action = event.target.closest('[data-action]');
      if (!action || !window.CanvasNotes) return;
      if (action.dataset.action === 'notes-fit-all' && typeof window.CanvasNotes.fitAll === 'function') {
        window.CanvasNotes.fitAll();
      } else if (action.dataset.action === 'notes-reset-view' && typeof window.CanvasNotes.resetView === 'function') {
        window.CanvasNotes.resetView();
      }
    });

    if (notesConsoleReset) {
      notesConsoleReset.addEventListener('click', () => {
        palette.reset();
        applyNotesInertia(NOTES_INERTIA_DEFAULT, true);
        applyNotesStackHoverDelay(NOTES_STACK_HOVER_DELAY_DEFAULT, true);
        applyNotesCreateBrowseShortcutsDisabled(true, true);
        notesConsoleReset.classList.add('is-restored');
        notesConsoleReset.textContent = englishUI() ? 'Restored' : '已恢复';
        clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => {
          notesConsoleReset.classList.remove('is-restored');
          notesConsoleReset.textContent = englishUI() ? 'Reset' : '恢复默认';
        }, 1200);
      });
    }

    notesView.addEventListener('pointermove', (event) => {
      if (open) return;
      if (notesConsole.contains(event.target)) {
        nearTrigger = true;
        setRevealed(true);
        return;
      }
      const rect = notesView.getBoundingClientRect();
      const centerY = rect.top + rect.height / 2;
      nearTrigger = event.clientX >= rect.right - NOTES_CONSOLE_HOTSPOT_WIDTH
        && event.clientX <= rect.right
        && event.clientY >= centerY - NOTES_CONSOLE_HOTSPOT_HEIGHT / 2
        && event.clientY <= centerY + NOTES_CONSOLE_HOTSPOT_HEIGHT / 2;
      setRevealed(nearTrigger || notesConsole.matches(':focus-within'));
    });
    notesView.addEventListener('pointerleave', () => {
      nearTrigger = false;
      if (!open && !notesConsole.matches(':focus-within')) setRevealed(false);
    });
    notesConsoleTrigger.addEventListener('click', (event) => {
      event.stopPropagation();
      setOpen(!open, false);
    });
    notesConsoleTrigger.addEventListener('focus', () => setRevealed(true));
    notesConsole.addEventListener('focusout', () => {
      requestAnimationFrame(() => {
        if (!open && !nearTrigger && !notesConsole.matches(':focus-within')) setRevealed(false);
      });
    });
    notesConsolePanel.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });
    document.addEventListener('pointerdown', (event) => {
      if (helpOpen && !notesConsoleHelpPanel.contains(event.target)
        && !notesConsoleHelpTrigger.contains(event.target)) {
        setHelpOpen(false, false);
      }
      if (open && !notesConsole.contains(event.target)) setOpen(false, false);
    });
    document.addEventListener('keydown', (event) => {
      if (workspaceRuntime.current !== 'canvas') return;
      if (helpOpen && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setHelpOpen(false, true);
      } else if (open && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setOpen(false, true);
      }
    }, true);
    document.addEventListener('relatum:languagechange', () => {
      syncPaletteButtons();
      applyNotesCreateBrowseShortcutsDisabled(
        !notesConsoleShortcutsToggle || notesConsoleShortcutsToggle.getAttribute('aria-checked') === 'true',
        false,
      );
      if (notesConsoleReset && !notesConsoleReset.classList.contains('is-restored')) {
        notesConsoleReset.textContent = englishUI() ? 'Reset' : '恢复默认';
      }
    });
    window.addEventListener('relatum:sticky-palette-change', syncPaletteButtons);
    document.addEventListener('start:viewchange', (event) => {
      if (!event.detail || event.detail.current !== 'notes') {
        nearTrigger = false;
        setHelpOpen(false, false);
        setOpen(false, false);
        setRevealed(false);
      }
    });
  })();

  // Category switches are rendered by usage-tracker.js.
  if (goalTreeSimpleToggle) {
    goalTreeSimpleToggle.addEventListener('change', () => {
      applyGoalTreeSimpleMode(goalTreeSimpleToggle.checked, true);
    });
  }
  if (goalTreeUnlockToggle) {
    goalTreeUnlockToggle.addEventListener('change', () => {
      applyGoalTreeUnlockEnforcement(goalTreeUnlockToggle.checked, true);
    });
  }
  if (treePageRootTitleToggle) {
    treePageRootTitleToggle.addEventListener('change', () => {
      applyTreePageRootTitleHidden(treePageRootTitleToggle.checked, true);
    });
  }
  if (treePageRootTitleSizeRange) {
    treePageRootTitleSizeRange.addEventListener('input', () => {
      applyTreePageRootTitleSize(treePageRootTitleSizeRange.value, true);
    });
  }
  treePageDescendantOpacityRange?.addEventListener('input', () => {
    applyTreePageDescendantOpacity(treePageDescendantOpacityRange.value, true);
  });
  darkCardPresentationRanges.forEach((input) => {
    input.addEventListener('input', () => {
      const page = input.dataset.page;
      const setting = input.dataset.setting;
      if (!darkCardPresentation[page] || (setting !== 'fill' && setting !== 'accent')) return;
      const next = normalizeDarkCardPresentation(darkCardPresentation);
      next[page][setting] = clampDarkCardStrength(input.value,
        setting === 'fill' ? DARK_CARD_FILL_DEFAULT : DARK_CARD_ACCENT_DEFAULT);
      applyDarkCardPresentation(next, true);
    });
  });
  darkCardInkSwitches.forEach((control) => {
    function selectInk(value) {
      const page = control.dataset.page;
      if (!darkCardPresentation[page]) return;
      const next = normalizeDarkCardPresentation(darkCardPresentation);
      next[page].ink = normalizeDarkCardInk(value);
      applyDarkCardPresentation(next, true);
    }
    control.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-ink]');
      if (button && !button.disabled) selectInk(button.dataset.ink);
    });
    control.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const buttons = Array.from(control.querySelectorAll('button[data-ink]:not(:disabled)'));
      const current = buttons.indexOf(document.activeElement);
      if (current < 0 || !buttons.length) return;
      event.preventDefault();
      const step = event.key === 'ArrowRight' ? 1 : -1;
      const target = buttons[(current + step + buttons.length) % buttons.length];
      selectInk(target.dataset.ink);
      target.focus();
    });
  });
  if (librarySearchToggle) {
    librarySearchToggle.addEventListener('change', () => {
      applyLibrarySearchEnabled(librarySearchToggle.checked, true);
    });
  }

  try { startTheme = localStorage.getItem(START_THEME_KEY) || 'light'; } catch (e) {}
  applyStartTheme(startTheme);
  try { startBackgroundStyle = localStorage.getItem(START_BACKGROUND_KEY) || 'simple'; } catch (e) {}
  applyStartBackgroundStyle(startBackgroundStyle, false);

  document.querySelectorAll('[data-role="start-background-switch"] button').forEach((button) => {
    button.addEventListener('click', () => {
      applyStartBackgroundStyle(button.dataset.backgroundStyle, true);
    });
  });
  startThemeToggles.forEach((button) => {
    button.addEventListener('click', () => {
      const next = startTheme === 'dark' ? 'light' : 'dark';
      transitionStartTheme(next);
      try { localStorage.setItem(START_THEME_KEY, next); } catch (e) {}
    });
  });


  // 起步页「?」只承担本地数据说明；旧的功能教程留给编辑器内的新手引导。
  const START_HELP_PAGES_ZH = [
    {
      id: 'safety', eyebrow: '01 · BACKUP', title: '备份与清理',
      subtitle: '退出 Relatum 后，备份整个用户数据目录。',
      sections: [
        ['需要保留什么', '', [
          ['<code>canvases</code>', '主画布和附件。'],
          ['<code>notes</code>', '保留整个笔记库。只复制 <code>.md</code> 会漏掉图片、内嵌画布、PDF 与批注、HTML、数据库和附件。'],
          ['<code>data</code>', '研究、学习、日常、复习、统计、文件配色和设置，以及可重建的笔记索引。'],
          ['外部 Markdown 文件', '独立窗口直接编辑原位置的文件，可能在用户数据目录之外。另行备份文档、同名 <code>.assets</code> 目录及其他相对引用的图片，保留相对位置。'],
          ['本机设置', '桌面版还在 <code>data/desktop-sessions</code> 保存界面偏好。浏览器版的偏好存在浏览器中。'],
        ]],
        ['想腾出空间', '', [
          ['画布附件', '在画布里使用“清理附件”，删除未引用的素材。'],
          ['笔记附件', '桌面版可在文件树中右键点击笔记，分别清理未使用的 PDF、HTML 和数据库附件。先核对清单，尤其是带批注的 PDF。'],
          ['回收站', '确认不再需要后，在应用内清空。'],
          ['上传的背景', '先换成内置背景，再清理 <code>data/backgrounds</code>。'],
          ['独立 Markdown 磁盘缓存', '保存文档并关闭所有独立 Markdown 窗口后，可删除 <code>data/desktop-sessions/markdown-files/WebView2/EBWebView/Default/Cache</code>。重新打开窗口时，缓存会自动重建。备份时可以跳过这个 <code>Cache</code> 子目录。'],
        ]],
        ['笔记运行缓存', '在“笔记设置 → 系统”查看缓存概览，或使用“清理未使用缓存”释放闲置的正文、图谱和 Mermaid 内存缓存。当前正文、撤销和 AI 对话保留；这不会删除磁盘上的笔记索引、文件配色或内容文件。'],
        ['删除前', '先备份，再清理。移动、改名或删除文件时优先使用应用内的操作。笔记索引可以重建，丢失的正文、附件、批注和复习记录无法靠重建索引找回。'],
      ],
    },
    {
      id: 'canvases', eyebrow: '02 · CONTENT', title: '画布与笔记',
      subtitle: '这些都是你的内容，备份时保留文件夹结构。',
      sections: [
        ['主画布 · <code>canvases</code>', '', [
          ['<code>名称.canvas</code>', '节点、文字、连线、手写和画布设置。'],
          ['<code>名称.assets</code>', '图片、PDF、Markdown 附件和批注。与对应画布保持同名。'],
          ['<code>回收站</code>', '删除的画布和附件。清空后无法在应用内恢复。'],
        ]],
        ['笔记 · <code>notes</code>', '', [
          ['<code>*.md</code>', '笔记正文。可用普通文本编辑器打开。'],
          ['<code>CustomNotebook</code>', '自定义笔记本及其内容。备份时与默认笔记一起保留。'],
          ['<code>&lt;笔记名&gt;.assets/images</code>', '笔记图片。应用内移动或改名时会一起处理。'],
          ['<code>&lt;笔记名&gt;.assets/pdf</code>', '嵌入的 PDF 原件和批注。批注保存在每份 PDF 旁的 <code>annotations.json</code>，单独复制 PDF 不包含这些批注。'],
          ['<code>&lt;笔记名&gt;.assets/html</code>', '导入的 HTML 文件。删除正文里的嵌入块只移除该处引用，其他引用仍可使用同一文件。'],
          ['<code>&lt;笔记名&gt;.assets/.relatum-databases/database.sqlite3</code>', '这篇笔记的表格、记录、视图和图表设置。正文中的数据库标记只负责引用，不能还原表格内容。'],
          ['<code>&lt;笔记名&gt;.assets/.relatum-databases/files</code>', '表格共用的附件和 PDF 批注。备份时请保留整个 <code>.assets</code> 文件夹，包括名称以点开头的目录。'],
          ['<code>canvases/*.canvas</code>', '笔记内嵌画布。多个引用可以共用一个文件；删除引用不会删除画布。'],
          ['搜索、标签与双链', '从 Markdown 生成本地索引；全文搜索在“浏览”中打开，也可按 Ctrl/Cmd+Shift+F。'],
          ['笔记图谱与大纲', '图谱关系来自笔记链接，大纲来自当前正文的标题。图谱视角和大纲折叠只在当前会话保留。'],
          ['公式与 Mermaid 图表', '源码保存在 Markdown 正文中；渲染缓存无需备份。'],
          ['彩色块、Callout 与高亮', '块类型、标题、颜色与六色高亮标记保存在 Markdown 正文中。切换主题不会改写这些内容。'],
          ['Cards', '卡片组的标题、图标、颜色和正文保存在 <code>cards</code> 围栏中，与复习卡库分开保存。'],
          ['选择题 Quiz', '题目、正确答案和解析保存在 Markdown 正文中。作答结果只在当前会话保留，刷新或重启后清空。'],
          ['文件染色', '在“笔记设置 → 扩展”主动开启后，可右键为左侧文件或文件夹的图标与行背景配色，子项不继承。配色单独保存，不写入 Markdown。'],
        ]],
        ['移动与查看文件', '笔记和文件夹可在文件树中拖到另一个笔记本，图片素材由应用一起处理。右键选择“在系统资源管理器中显示”可查看文件；备份时复制整个 <code>notes</code> 文件夹，保留内嵌画布与素材。'],
        ['独立 Markdown 文件', '', [
          ['打开与保存', '桌面版从“笔记设置 → Markdown 文件”打开或新建 <code>.md / .markdown</code>，直接保存到磁盘原位置。文件不会自动加入笔记库，也不建立笔记索引。'],
          ['图片', '相对图片从文档所在文件夹及子目录读取；粘贴或拖入的图片写入文档旁的 <code>&lt;文件名&gt;.assets</code> 目录。移动或备份时保持图片的相对路径。'],
          ['保存保护', '自动保存默认开启，新文档首次保存需选择位置。检测到外部修改或删除时会阻止覆盖并保留窗口中的修改，可重新载入或另存为。'],
        ]],
      ],
    },
    {
      id: 'data', eyebrow: '03 · DATA', title: '功能数据',
      subtitle: '以下路径位于 <code>data</code> 中。删除记录或设置文件会丢失其中的数据。可重建的笔记索引和可重新生成的生涯报告见下方。',
      sections: [
        ['可重建的笔记索引', '', [
          ['<code>note-index.sqlite3</code>', '笔记目录、派生搜索文字、标签、双链和图谱关系的本地缓存。Markdown 与附件仍是原始数据。'],
          ['清理与重建', '退出所有窗口后，可删除这份索引及同名的 <code>-wal / -shm</code> 文件。下次进入笔记会后台重建；完成前搜索和关系可能不完整。'],
        ]],
        ['文件配色', '', [
          ['<code>note-file-colors.sqlite3</code>', '左侧文件和文件夹的颜色设置，首次设置颜色时创建。属于用户数据，备份时应保留；不能从 Markdown 或笔记索引重建。'],
          ['关闭与清除', '关闭文件染色、恢复笔记设置或清理运行缓存均保留配色。“文件染色 → 配置”中的“清空所有数据”经确认后清除全部配色，保留笔记、附件和参数。确认文件或文件夹删除后也会清理对应记录；应用内改名和移动保留颜色，外部改名仅在能可靠识别时跟随。'],
        ]],
        ['日常工作区', '每日任务、日历与日记、专注、记账和图片编辑集中在“日常”中。任务、日历、专注和记账仍使用下列原有文件，无需搬动数据；日记与倒数日从日历进入。'],
        ['临时图片编辑', '图片、标记、裁剪和撤销历史只在当前窗口会话保留，不写入用户数据文件，也不覆盖原图。切页或切换工作区可继续编辑，刷新或关闭窗口后清空；重要结果请先复制为 PNG，再另行保存。'],
        ['内容与记录', '', [
          ['<code>research-workspace</code>', '研究页面、组件、连线、子电路和备份。'],
          ['<code>study.json</code>', '学习页的任务、进度、分页和目标树。'],
          ['<code>tree-page.json</code>', '独立树状页的阶段、任务、连线与布局。'],
          ['<code>学习归档</code>', '学习任务、速记和任务簿的归档内容与完成记录。'],
          ['<code>画布归档</code>', '画布划线归档的轻量记录，不是完整画布备份。'],
          ['<code>notes.json</code>', '速记墙的便签内容、分页和位置。'],
          ['<code>start-sticky-notes.json</code>', '各页面的便签内容和位置。关闭复习页的双击新建功能会保留已有便签。'],
          ['<code>daily.json</code>', '每日任务、累计打卡天数、分钟数与逐日记录。'],
          ['<code>review.db</code>', '复习卡片、卡组、标签、来源、复习计划和作答记录。制卡时粘贴到问题或答案中的图片也保存在这里。'],
          ['<code>review-v*.backup</code>', '复习数据库升级前的副本。确认卡片和进度完整、无需回退后再清理。'],
          ['<code>diary/YYYY-MM-DD.md</code>', '日历页的日记，每天一份 Markdown 文件。'],
          ['<code>focus.json</code>', '日常专注页已保存的计时记录、时长、目标与成果。未结束或待收尾状态另存于本机偏好。'],
          ['<code>ledger.json</code>', '记账页的收支、备注、颜色与各页金额单位。'],
          ['<code>countdown.json</code>', '倒数日事件、目标日期与进度窗口。'],
        ]],
        ['哪些复习操作会留下记录', '', [
          ['计划复习', '评分会更新记忆状态、下次复习时间和当天进度。编辑题目或答案不会自动重置已有进度。'],
          ['再来一组与专项练习', '单独保存练习进度、评分和用时，不改变计划复习日期。'],
          ['组内重练', '复习数据库保存当天各范围的重练队列、连续记住次数和作答记录。重练不会推迟正式复测。'],
          ['自由复习', '“记得”和“不记得”都只用于核对答案、换卡，不记录评分，也不计入今日完成。'],
          ['自测草稿', '换卡时清空，只记住草稿框是否展开。需要保留的内容请先复制到笔记。'],
        ]],
        ['使用统计与生涯', '', [
          ['<code>usage-v2.sqlite3</code>', '新版使用时长、归档、复习、打卡和统计开关。齿轮设置中可关闭分类记录，已有历史保留。'],
          ['<code>career-report-v2.json</code>', '最近一次手动生成的报告。筛选不重新扫描内容；删除后可重新生成。'],
          ['统计范围', '前台阅读和工作计时；失焦、隐藏、最小化暂停。专注钟、日记和生涯不计时。'],
          ['<code>canvas-activity.json</code>', '旧画布活跃统计，已停用；不读取或迁移。'],
          ['<code>start-page-activity.json</code>', '旧起步页活跃统计，已停用；不读取或迁移。'],
          ['<code>career-report.json</code>', '旧版生涯报告，已停用；不读取或迁移。'],
        ]],
        ['笔记 AI', '', [
          ['<code>note-ai.json</code>', '独立的服务地址、模型、生成参数、API Key 和自定义预设。与画布 AI 分开保存；分享备份前移除密钥。'],
          ['临时对话与图片', '仅在当前运行期间保留，退出 Relatum 后消失，不写入笔记或备份。重要内容请主动复制到笔记。'],
          ['<code>note-ai.sqlite3</code>', '旧版笔记聊天库，已停用；不读取或迁移，也不是当前临时对话的备份。'],
        ]],
        ['列表与设置', '', [
          ['<code>recent.json</code>', '画布列表、分组、收藏和排序。'],
          ['<code>note-notebooks.json</code>', '右侧笔记本的颜色与显隐、当前侧栏页签和展开状态。侧栏页面的顺序与显隐另存于本机偏好。'],
          ['<code>markdown-files.json</code>', '独立 Markdown 窗口的自动保存、大纲默认值及最多 20 个最近文件路径，不保存正文。移除最近记录或清空列表不会删除磁盘文件。'],
          ['<code>templates.json</code>', '保存的节点模板，供新建节点时复用。'],
          ['<code>background.json</code>', '背景颜色、图片选择与辅助底纹；上传图片在 <code>backgrounds</code> 中。'],
          ['<code>ai.json</code>', '画布 AI 的服务地址、模型和 API Key。分享备份前移除密钥。'],
          ['<code>*.backup.*</code>', '自动保留的恢复副本。确认主文件正常且不再需要后再清理。'],
          ['<code>*.corrupt-*</code>', '损坏时保留的原文件。确认数据已恢复后再清理。'],
        ]],
        ['数据库文件', '退出所有窗口后，再备份整个 <code>data</code>。不要在运行中删除数据库或单独清理旁边的 <code>-wal / -shm</code> 文件。<code>review.db</code> 和 <code>usage-v2.sqlite3</code> 保存真实历史，<code>note-file-colors.sqlite3</code> 保存文件配色；均无法靠重建笔记索引恢复。'],
      ],
    },
    {
      id: 'storage', eyebrow: '04 · SETTINGS', title: '本机设置',
      subtitle: '这些设置记住你的界面和上次位置。',
      sections: [
        ['保存的内容', '', [
          ['界面', '语言、主题、背景、滚动和工具默认值。'],
          ['工作区与导航', '工作区显示与排序、画布和日常的页序、上次工作区与日常子页。隐藏工作区不删除内容。'],
          ['全局系统', '后台预加载与日常页面保留时长。预加载改动下次启动生效；保留时长即时生效，只控制闲置页面何时释放，不删除内容。'],
          ['笔记', '标签页、侧栏顺序与显隐、字号、阅读位置、光标和编辑器快捷键。'],
          ['笔记外观', '默认、Claude、Sky、Apple 主题及 Apple 的蓝色或灰色导航选中提示保存在本机，深浅色沿用全局设置。独立 Markdown 窗口使用单独的黑白深浅色偏好。'],
          ['笔记编辑', '选区同文高亮、双向链接自动候选、候选范围与排序，以及是否搜索正文。实际链接仍保存在 Markdown 正文中。'],
          ['笔记系统与图谱', '交互动画、正文预读、缓存档位、图谱清晰度、间距和启动预加载。图谱坐标与镜头不写入偏好文件。'],
          ['笔记扩展', 'latex辅助输入的开关、选项与自定义片段，以及文件染色的开关、浓度和图标饱和度参数。实际文件颜色单独保存在 <code>data/note-file-colors.sqlite3</code>。'],
          ['视图', '画布镜头、树的折叠和记账显示方式。'],
          ['复习', '复习模式、简洁或进阶评分、自动显示答案、文字提示和双击新建便签。每轮张数、出题顺序和复习范围另存于 <code>data/review.db</code>。'],
          ['专注偏好', '番茄钟或正计时模式、时长、提示音、雨声和音量。'],
          ['未结束的专注钟', '运行与待收尾状态、目标和成果草稿。切页或切换工作区会继续计时；已完成的记录保存在 <code>data/focus.json</code>。'],
        ]],
        ['存在哪里', '', [
          ['桌面界面偏好', '<code>data/desktop-sessions/&lt;模式&gt;/preferences.json</code>：语言、主题等偏好，各模式分别保存。'],
          ['完整模式窗口', '<code>data/window-state.json</code>：窗口位置与大小。'],
          ['精简模式窗口', '<code>data/desktop-sessions/&lt;模式&gt;/window-state.json</code>：对应模式的窗口位置与大小。'],
          ['独立 Markdown 偏好', '<code>data/desktop-sessions/markdown-files/preferences.json</code>：简洁窗口的外观和扩展偏好，与完整笔记工作区分开保存。'],
          ['Markdown 窗口记忆', '<code>data/desktop-sessions/markdown-files/window-state.json</code>：所有独立 Markdown 窗口共用最近调整的大小、位置和最大化状态，不按文件保存。'],
          ['WebView2 运行数据', '桌面版使用系统安装的 WebView2 Runtime。独立 Markdown 窗口运行时会在 <code>data/desktop-sessions/markdown-files/WebView2</code> 生成浏览器数据。关闭所有独立 Markdown 窗口后，删除整个目录会清空其中的缓存、本地存储和历史记录。已保存的正文和附件仍在文档原位置，最近文件列表、窗口记忆和已保存的外观偏好另存于 JSON。'],
          ['启动器功能选择', '<code>data/launcher-profile.json</code>：上次选择的工作区与功能。'],
          ['跳过启动选择', '<code>data/launcher-settings.json</code>：是否跳过功能选择窗口。可在全局设置“系统”中修改。'],
          ['启动器语言', '<code>data/launcher-language.json</code>：桌面版最近一次主动切换的语言。恢复其他窗口的旧偏好不会覆盖它；删除此文件后，启动器默认使用中文。'],
          ['浏览器版', '浏览器的站点存储。更换浏览器或清除站点数据后，偏好会重置。'],
        ]],
        ['恢复默认', '', [
          ['全局设置', '左上角齿轮中可恢复分类或全部设置。保留主题、语言、笔记设置、客户端窗口与启动器偏好，以及内容。'],
          ['笔记设置', '笔记齿轮中恢复对应分类或全部笔记偏好，不删除正文。外观恢复会重置笔记主题和 Apple 选中提示。恢复扩展会关闭开关并重置 LaTeX 选项、片段和配色参数，文件颜色仍保留。AI 恢复保留模型、Key、自定义预设和当前临时对话。'],
          ['Markdown 文件设置', '恢复自动保存和大纲默认值，保留最近文件列表、Windows 注册和窗口位置记忆。'],
        ]],
        ['Windows 文件关联', '在“笔记设置 → Markdown 文件”注册程序位置后，仍需在 Windows 默认应用设置中自行选择 Relatum。注册信息保存在本机，不随数据目录迁移；移动便携版后需“注册 / 修复”，换电脑需重新设置。取消注册不会删除文档或替你选择其他默认程序。'],
        ['清除后的结果', '清除站点存储或桌面偏好后，界面、位置、扩展开关、自定义片段和未结束的计时可能重置。笔记、画布和文件颜色仍保留；重新开启文件染色可恢复配色显示。画布 AI Key 位于 <code>data/ai.json</code>，笔记 AI Key 位于 <code>data/note-ai.json</code>，均不在浏览器存储中。'],
      ],
    },
  ];

  const START_HELP_PAGES_EN = [
    {
      id: 'safety', eyebrow: '01 · BACKUP', title: 'Backup and cleanup',
      subtitle: 'Quit Relatum, then back up the entire user data folder.',
      sections: [
        ['What to keep', '', [
          ['<code>canvases</code>', 'Main canvases and attachments.'],
          ['<code>notes</code>', 'Keep the entire library. Copying only <code>.md</code> files leaves out images, embedded canvases, PDFs and annotations, HTML, databases and attachments.'],
          ['<code>data</code>', 'Research, study, Daily, reviews, statistics, file colors, settings and the rebuildable note index.'],
          ['External Markdown files', 'Standalone windows edit files in their original locations, which may be outside the user data folder. Back up documents, their matching <code>.assets</code> folders and other relative image references separately, keeping their relative locations.'],
          ['Local settings', 'Desktop preferences also live in <code>data/desktop-sessions</code>. Browser preferences live in the browser.'],
        ]],
        ['Free up space', '', [
          ['Canvas attachments', 'Use “Clean attachments” inside a canvas to remove unused assets.'],
          ['Note attachments', 'On desktop, right-click a note in the file tree to clean up unused PDFs, HTML files or database attachments. Check the list first, especially PDFs with annotations.'],
          ['Trash', 'Empty it in the app once you no longer need its contents.'],
          ['Uploaded backgrounds', 'Switch to a built-in background before cleaning <code>data/backgrounds</code>.'],
          ['Standalone Markdown disk cache', 'Save your documents and close all standalone Markdown windows before deleting <code>data/desktop-sessions/markdown-files/WebView2/EBWebView/Default/Cache</code>. The cache is recreated when you reopen a window. You can skip this <code>Cache</code> subfolder when backing up.'],
        ]],
        ['Note runtime caches', 'Open Notes settings → System to view cache usage or use “Clear unused caches” to release idle text, graph and Mermaid memory caches. Current text, undo history and AI chats remain. This does not delete the note index, file colors or content files on disk.'],
        ['Before deleting', 'Back up first. Use the app to move notes, rename canvases and delete content. The note index can be rebuilt from existing files; missing text, attachments and history cannot be restored automatically.'],
      ],
    },
    {
      id: 'canvases', eyebrow: '02 · CONTENT', title: 'Canvases and notes',
      subtitle: 'These are your content. Keep the folder structure when backing up.',
      sections: [
        ['Main canvases · <code>canvases</code>', '', [
          ['<code>Name.canvas</code>', 'Nodes, text, edges, ink and canvas settings.'],
          ['<code>Name.assets</code>', 'Images, PDFs, Markdown attachments and annotations. Keep its name paired with the canvas.'],
          ['<code>Trash</code>', 'Deleted canvases and attachments. Emptying it prevents recovery in the app.'],
        ]],
        ['Notes · <code>notes</code>', '', [
          ['<code>*.md</code>', 'Note text. Opens in any text editor.'],
          ['<code>CustomNotebook</code>', 'Custom notebooks and their contents. Keep these with the default notes in your backup.'],
          ['<code>&lt;note name&gt;.assets/images</code>', 'Note images. Relatum moves or renames these with the note.'],
          ['<code>&lt;note name&gt;.assets/pdf</code>', 'Embedded PDFs and their annotations. Copying only the PDF leaves out the <code>annotations.json</code> file stored alongside it.'],
          ['<code>&lt;note name&gt;.assets/html</code>', 'Imported HTML files. Removing an embed only removes that reference. Other embeds can still use the same file.'],
          ['<code>&lt;note name&gt;.assets/.relatum-databases/database.sqlite3</code>', 'Tables, records, views and chart settings for this note. The Markdown reference alone cannot restore the table data.'],
          ['<code>&lt;note name&gt;.assets/.relatum-databases/files</code>', 'Shared table attachments and PDF annotations. Keep the entire <code>.assets</code> folder, including directories whose names start with a dot.'],
          ['<code>canvases/*.canvas</code>', 'Embedded canvases. Multiple references can share one file; deleting a reference keeps the file.'],
          ['Search, tags and backlinks', 'A local index is generated from Markdown. Open full-text search in Browse or press Ctrl/Cmd+Shift+F.'],
          ['Note graph and outline', 'Graph relations come from note links; the outline comes from headings in the current text. Graph views and collapsed outline sections last for the current session.'],
          ['Formulas and Mermaid diagrams', 'Source is saved in the Markdown text. Render caches do not need backing up.'],
          ['Color blocks, Callouts and highlights', 'Block types, titles, colors and six-color highlight markers are saved in Markdown. Changing themes does not rewrite this content.'],
          ['Cards', 'Card group titles, icons, colors and text are saved in <code>cards</code> fences, separately from the Review card database.'],
          ['Quiz blocks', 'Questions, correct answers and explanations are saved in Markdown. Your answer selections last only for the current session and are cleared on reload or restart.'],
          ['File Colors', 'Enable it in Notes settings → Extensions, then right-click a file or folder in the left tree to color its icon and row background. Children do not inherit colors. Colors are saved separately from Markdown.'],
        ]],
        ['Move and find your files', 'Drag notes or folders to another notebook in the file tree; Relatum handles their image assets too. Right-click and choose “Show in File Explorer” to find files. Back up the entire <code>notes</code> folder to keep embedded canvases and assets.'],
        ['Standalone Markdown files', '', [
          ['Opening and saving', 'In the desktop app, open or create <code>.md / .markdown</code> files from Notes settings → Markdown files. Files save to their original disk locations without being added to the notebook library or indexed.'],
          ['Images', 'Relative images are read from the document folder and its subfolders. Pasted or dropped images go into a matching <code>&lt;file name&gt;.assets</code> folder beside the document. Keep relative image paths intact when moving or backing up files.'],
          ['Save protection', 'Automatic saving is on by default; new documents ask for a location on their first save. External changes or deletion block overwriting and keep your edits in the window, with options to reload or save as another file.'],
        ]],
      ],
    },
    {
      id: 'data', eyebrow: '03 · DATA', title: 'Feature data',
      subtitle: 'These paths are inside <code>data</code>. Deleting files that store records or settings removes that data. The note index can be rebuilt and the Career report can be generated again.',
      sections: [
        ['Rebuildable note index', '', [
          ['<code>note-index.sqlite3</code>', 'A local cache of the note catalog, derived search text, tags, backlinks and graph relations. Markdown and attachments remain the source data.'],
          ['Cleanup and rebuilding', 'Close every window before deleting this index together with its <code>-wal / -shm</code> files. Opening Notes rebuilds it in the background; search and relations may be incomplete until it finishes.'],
        ]],
        ['File colors', '', [
          ['<code>note-file-colors.sqlite3</code>', 'Color settings for files and folders in the left tree, created when you first set a color. This is user data to keep in backups; it cannot be rebuilt from Markdown or the note index.'],
          ['Disabling and clearing', 'Disabling File Colors, resetting Notes settings or clearing runtime caches keeps your colors. “Clear all data” in File Colors → Configure requires confirmation and removes every saved color while keeping notes, attachments and appearance parameters. Confirmed file or folder deletion also removes its color records. Renaming and moving within Relatum keeps colors; external renames follow only when they can be identified reliably.'],
        ]],
        ['Daily workspace', 'Daily tasks, Calendar and journals, Focus, Ledger and Image editor live in Daily. Tasks, Calendar, Focus and Ledger still use the files below; no data needs moving. Open journals and countdowns from Calendar.'],
        ['Temporary image editing', 'Images, annotations, crops and undo history last only for the current window session. They do not write user data files or overwrite the original image. Editing survives page and workspace switches but clears on reload or closing the window. Copy important results as PNG, then save them separately.'],
        ['Content and records', '', [
          ['<code>research-workspace</code>', 'Research pages, components, edges, subcircuits and backups.'],
          ['<code>study.json</code>', 'Study tasks, progress, task pages and goal trees.'],
          ['<code>tree-page.json</code>', 'Stages, tasks, edges and layouts on the independent Tree page.'],
          ['<code>学习归档</code>', 'Archived study tasks, Quick Notes and taskbook completion records.'],
          ['<code>画布归档</code>', 'Lightweight records of crossed-out canvas content archived in the editor, not full canvas backups.'],
          ['<code>notes.json</code>', 'Quick Notes content, pages and positions.'],
          ['<code>start-sticky-notes.json</code>', 'Page sticky notes and their positions. Turning off double-click creation in Review keeps existing notes.'],
          ['<code>daily.json</code>', 'Daily tasks, accumulated check-in days, minutes and daily history.'],
          ['<code>review.db</code>', 'Cards, decks, tags, sources, schedules, review history and images pasted into questions or answers.'],
          ['<code>review-v*.backup</code>', 'A copy made before a review database upgrade. Keep it until you have checked your cards and progress and no longer need to roll back.'],
          ['<code>diary/YYYY-MM-DD.md</code>', 'Calendar journals, one Markdown file per day.'],
          ['<code>focus.json</code>', 'Saved Daily focus sessions, durations, goals and outcomes. Running timers and pending wrap-ups are stored separately in local preferences.'],
          ['<code>ledger.json</code>', 'Ledger income, expenses, notes, colors and per-page amount units.'],
          ['<code>countdown.json</code>', 'Countdown events, target dates and progress windows.'],
        ]],
        ['What gets saved during review', '', [
          ['Scheduled review', 'Ratings update memory status, the next review date and daily progress. Editing the question or answer keeps progress on existing cards.'],
          ['Extra rounds and targeted practice', 'Practice progress, ratings and time are saved separately. Your scheduled review dates stay the same.'],
          ['In-set repeats', 'The review database stores daily queues for each scope, recall streaks and attempts. Repeats leave scheduled reviews unchanged.'],
          ['Free review', 'Remembered and Forgot let you check the answer or move on. Neither saves a rating or counts toward today’s total.'],
          ['Scratchpad', 'Changing cards clears the text. Only the expanded or collapsed state is saved. Copy anything you want to keep into a note first.'],
        ]],
        ['Usage statistics and Career', '', [
          ['<code>usage-v2.sqlite3</code>', 'New usage time, archives, reviews, check-ins and collection settings. Switch categories off in Settings to stop collection while keeping history.'],
          ['<code>career-report-v2.json</code>', 'The latest manually generated report. Filters do not scan content again. A deleted report can be regenerated.'],
          ['What is timed', 'Foreground reading and work. Collection pauses on blur, hiding and minimizing. Focus, journals and Career are excluded.'],
          ['<code>canvas-activity.json</code>', 'Retired canvas activity statistics. Not read or migrated.'],
          ['<code>start-page-activity.json</code>', 'Retired Home activity statistics. Not read or migrated.'],
          ['<code>career-report.json</code>', 'Retired Career report. Not read or migrated.'],
        ]],
        ['Notes AI', '', [
          ['<code>note-ai.json</code>', 'Independent endpoint, model, generation settings, API key and custom presets, saved separately from canvas AI. Remove the key before sharing a backup.'],
          ['Temporary chats and images', 'Kept only during the current run and lost when Relatum exits. They are not saved to notes or backups. Copy important content into a note.'],
          ['<code>note-ai.sqlite3</code>', 'Retired note chat database. Not read or migrated, and not a backup of current temporary chats.'],
        ]],
        ['Library and settings', '', [
          ['<code>recent.json</code>', 'Canvas list, groups, favorites and ordering.'],
          ['<code>note-notebooks.json</code>', 'Colors and visibility of notebooks on the right, the current sidebar tab and expanded folders. Sidebar page order and visibility are saved in local preferences.'],
          ['<code>markdown-files.json</code>', 'Automatic saving, the default outline setting and up to 20 recent file paths for standalone Markdown windows. It contains no document text. Removing entries or clearing the list does not delete files on disk.'],
          ['<code>templates.json</code>', 'Saved node templates for reuse when creating nodes.'],
          ['<code>background.json</code>', 'Background colors, image choices and guide patterns. Uploaded images live in <code>backgrounds</code>.'],
          ['<code>ai.json</code>', 'Canvas AI endpoint, model and API key. Remove the key before sharing a backup.'],
          ['<code>*.backup.*</code>', 'Automatic recovery copies. Delete only once the main file is healthy and the copies are no longer needed.'],
          ['<code>*.corrupt-*</code>', 'Original files kept after corruption. Confirm your data has been recovered before deleting these.'],
        ]],
        ['Database files', 'Close every window before backing up the entire <code>data</code> folder. Do not delete databases or clean their <code>-wal / -shm</code> files while running. <code>review.db</code> and <code>usage-v2.sqlite3</code> hold actual history; <code>note-file-colors.sqlite3</code> holds file colors. Rebuilding the note index cannot restore any of them.'],
      ],
    },
    {
      id: 'storage', eyebrow: '04 · SETTINGS', title: 'Local settings',
      subtitle: 'These remember your interface and last position.',
      sections: [
        ['What is saved', '', [
          ['Interface', 'Language, theme, background, scrolling and tool defaults.'],
          ['Workspaces and navigation', 'Workspace visibility and order, Canvas and Daily page order, the last workspace and Daily page. Hiding a workspace keeps its content.'],
          ['Global system', 'Background preloading and how long Daily pages are retained. Preloading changes take effect at the next launch; retention changes apply immediately and only control when idle pages are released. Content is kept.'],
          ['Notes', 'Tabs, sidebar order and visibility, text size, reading position, cursor and editor shortcuts.'],
          ['Notes appearance', 'Default, Claude, Sky and Apple themes, plus blue or gray Apple navigation selection feedback, are saved locally. Light and dark modes follow the global setting. Standalone Markdown windows use a separate black-and-white appearance preference.'],
          ['Notes editing', 'Highlighting matching selections, automatic wiki link suggestions, suggestion scope and sorting, and whether to search note text. The links themselves are saved in Markdown.'],
          ['Note system and graph', 'Interaction motion, text prefetch, cache size, graph resolution, spacing and startup preloading. Graph coordinates and cameras are not saved in preferences.'],
          ['Note extensions', 'The LaTeX Input Assistant switch, options and custom snippets, plus the File Colors switch, strengths and icon saturation. Actual file colors are saved separately in <code>data/note-file-colors.sqlite3</code>.'],
          ['Views', 'Canvas cameras, collapsed trees and ledger display.'],
          ['Review', 'Review mode, simple or advanced ratings, automatic answers, text tips and double-click sticky notes. Set size, card order and scope are stored in <code>data/review.db</code>.'],
          ['Focus preferences', 'Pomodoro or count-up mode, durations, chimes, rain sounds and volume.'],
          ['Unfinished focus timer', 'Running timers, pending wrap-ups, goals and outcome drafts. Timers continue across pages and workspaces. Completed sessions live in <code>data/focus.json</code>.'],
        ]],
        ['Where it lives', '', [
          ['Desktop preferences', '<code>data/desktop-sessions/&lt;mode&gt;/preferences.json</code>: language, theme and other preferences, saved separately for each mode.'],
          ['Full-mode window', '<code>data/window-state.json</code>: window position and size.'],
          ['Reduced-mode window', '<code>data/desktop-sessions/&lt;mode&gt;/window-state.json</code>: window position and size for that mode.'],
          ['Standalone Markdown preferences', '<code>data/desktop-sessions/markdown-files/preferences.json</code>: appearance and extension preferences for the simple editor, saved separately from the full Notes workspace.'],
          ['Markdown window state', '<code>data/desktop-sessions/markdown-files/window-state.json</code>: the most recently adjusted size, position and maximized state, shared by all standalone Markdown windows rather than saved per file.'],
          ['WebView2 runtime data', 'The desktop app uses the system-installed WebView2 Runtime. Standalone Markdown windows create browser data in <code>data/desktop-sessions/markdown-files/WebView2</code> when they run. After closing all standalone Markdown windows, deleting this entire folder clears its caches, local storage and history. Saved documents and attachments stay in their original locations. The recent file list, window placement and saved appearance preferences are stored separately in JSON.'],
          ['Launcher feature choices', '<code>data/launcher-profile.json</code>: the previously selected workspaces and features.'],
          ['Skip launcher selection', '<code>data/launcher-settings.json</code>: whether to skip the feature selection window. Change it in Settings → System.'],
          ['Launcher language', '<code>data/launcher-language.json</code>: the most recent deliberate desktop language choice. Restoring another window’s saved settings does not override it. Deleting this file makes the launcher default to Chinese.'],
          ['Browser', 'Browser site storage. Switching browsers or clearing site data resets these preferences.'],
        ]],
        ['Restore defaults', '', [
          ['Global settings', 'Use the upper-left gear to reset a category or all global preferences. Theme, language, Notes settings, desktop window and launcher preferences, and content are kept.'],
          ['Notes settings', 'Use the Notes gear to reset a category or all Notes preferences without deleting text. Resetting Appearance also resets the Notes theme and Apple selection feedback. Resetting Extensions turns them off and resets LaTeX options, snippets and color appearance parameters while keeping file colors. Resetting AI keeps the model, key, custom presets and current temporary chat.'],
          ['Markdown file settings', 'Reset automatic saving and the default outline setting while keeping the recent file list, Windows registration and remembered window position.'],
        ]],
        ['Windows file association', 'Register the app location in Notes settings → Markdown files, then choose Relatum yourself in Windows default app settings. Registration is stored on this PC and does not move with the data folder. Use “Register / repair” after moving the portable app, and set it up again on another PC. Removing registration does not delete documents or choose another default app for you.'],
        ['After clearing', 'Clearing site storage or desktop preferences may reset the interface, positions, extension switches, custom snippets and unfinished timer. Notes, canvases and file colors remain; enable File Colors again to show your colors. The canvas AI key lives in <code>data/ai.json</code>; the Notes AI key lives in <code>data/note-ai.json</code>. Neither is in browser storage.'],
      ],
    },
  ];

  function startHelpPages() {
    return englishUI() ? START_HELP_PAGES_EN : START_HELP_PAGES_ZH;
  }
  let startHelpPageIndex = 0;
  let startHelpFlipping = false;
  let startHelpDemoObserver = null;

  // 让指引面板里「滚出视野」的小演示暂停动画（省电 + 安静）。每次换页重渲染后重挂。
  function observeStartHelpDemos() {
    if (!startHelp || typeof IntersectionObserver !== 'function') return;
    const book = startHelp.querySelector('.start-help-book');
    const copy = startHelp.querySelector('[data-role="start-help-page-copy"]');
    if (!book || !copy) return;
    if (startHelpDemoObserver) startHelpDemoObserver.disconnect();
    const demos = copy.querySelectorAll('.start-help-demo');
    if (!demos.length) { startHelpDemoObserver = null; return; }
    startHelpDemoObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        entry.target.classList.toggle('demo-paused', !entry.isIntersecting);
      });
    }, { root: book, threshold: 0.01 });
    demos.forEach((demo) => startHelpDemoObserver.observe(demo));
  }
  let startHelpWheelAccum = 0;
  let startHelpWheelResetTimer = null;
  let startHelpNavReady = false;
  let startHelpScrollVelocity = 0;
  let startHelpScrollFrame = 0;
  let startHelpScrollLastAt = 0;
  let startHelpCloseTimer = 0;

  function syncStartHelpNav(index, animate) {
    if (!startHelp) return;
    const item = startHelpPages()[index];
    const nav = startHelp.querySelector('.start-help-nav');
    const slider = startHelp.querySelector('[data-role="start-help-nav-slider"]');
    const spine = startHelp.querySelector('.start-help-spine');
    const spineSlider = startHelp.querySelector('[data-role="start-help-spine-slider"]');
    if (!item || !nav || !slider || !spine || !spineSlider) return;
    let active = null;
    let activeSpine = null;
    startHelp.querySelectorAll('[data-help-page]').forEach((button) => {
      const selected = button.dataset.helpPage === item.id;
      button.classList.toggle('active', selected);
      if (selected && button.closest('.start-help-nav')) active = button;
      if (selected && button.closest('.start-help-spine')) activeSpine = button;
    });
    if (!active || !activeSpine) return;
    if (!animate || !startHelpNavReady) {
      slider.classList.add('no-transition');
      spineSlider.classList.add('no-transition');
    }
    slider.style.width = active.offsetWidth + 'px';
    slider.style.height = active.offsetHeight + 'px';
    slider.style.transform = 'translate3d(' + active.offsetLeft + 'px,' + active.offsetTop + 'px,0)';
    slider.classList.add('show');
    spineSlider.style.transform = 'translate3d(0,'
      + (activeSpine.offsetTop + (activeSpine.offsetHeight - spineSlider.offsetHeight) / 2) + 'px,0)';
    spineSlider.classList.add('show');
    if (!animate || !startHelpNavReady) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          slider.classList.remove('no-transition');
          spineSlider.classList.remove('no-transition');
        });
      });
    }
    startHelpNavReady = true;
  }

  function stopStartHelpInertia() {
    startHelpScrollVelocity = 0;
    if (startHelpScrollFrame) cancelAnimationFrame(startHelpScrollFrame);
    startHelpScrollFrame = 0;
    startHelpScrollLastAt = 0;
  }

  function startHelpInertiaStep(now) {
    const book = startHelp && startHelp.querySelector('.start-help-book');
    if (!book || Math.abs(startHelpScrollVelocity) < 0.06) {
      stopStartHelpInertia();
      return;
    }
    const dt = startHelpScrollLastAt
      ? Math.max(0.45, Math.min(2.4, (now - startHelpScrollLastAt) / 16.667))
      : 1;
    startHelpScrollLastAt = now;
    const before = book.scrollTop;
    book.scrollTop += startHelpScrollVelocity * dt;
    if (book.scrollTop === before) {
      stopStartHelpInertia();
      return;
    }
    startHelpScrollVelocity *= Math.pow(0.9, dt);
    startHelpScrollFrame = requestAnimationFrame(startHelpInertiaStep);
  }

  function renderStartHelpPage(index, direction) {
    if (!startHelp) return;
    const pages = startHelpPages();
    const page = startHelp.querySelector('[data-role="start-help-page"]');
    const copy = startHelp.querySelector('[data-role="start-help-page-copy"]');
    const position = startHelp.querySelector('[data-role="start-help-position"]');
    const book = startHelp.querySelector('.start-help-book');
    const item = pages[index];
    if (!page || !copy || !item) return;
    const apply = () => {
      copy.innerHTML = '<div class="start-help-page-intro"><p>' + item.eyebrow + '</p><h3>' + item.title
        + '</h3>' + (item.subtitle ? '<span>' + item.subtitle + '</span>' : '') + '</div>'
        + item.sections.map((section) => '<section class="start-help-section"><h4>' + section[0] + '</h4>'
          + (section[1] ? '<p>' + section[1] + '</p>' : '') + (section[2] ? '<dl class="start-help-list">'
            + section[2].map((row) => '<div><dt>' + row[0] + '</dt><dd>' + row[1] + '</dd></div>').join('')
            + '</dl>' : '') + '</section>').join('');
      if (position) position.textContent = String(index + 1).padStart(2, '0') + ' / '
        + String(pages.length).padStart(2, '0');
      if (book) {
        stopStartHelpInertia();
        book.scrollTop = 0;
      }
      observeStartHelpDemos();
    };
    syncStartHelpNav(index, !!direction);
    if (!direction || prefersReduced || typeof page.animate !== 'function') { apply(); return; }
    startHelpFlipping = true;
    const outgoingX = direction > 0 ? -32 : 32;
    const incomingX = -outgoingX;
    const easing = 'cubic-bezier(0.16, 1, 0.3, 1)';   // 与整页丝滑横滑同一缓动
    const outgoing = page.animate([
      { opacity: 1, transform: 'translate3d(0,0,0)' },
      { opacity: 0, transform: 'translate3d(' + outgoingX + 'px,0,0)' },
    ], { duration: 150, easing, fill: 'forwards' });
    outgoing.finished.catch(() => {}).then(() => {
      apply();
      outgoing.cancel();
      const incoming = page.animate([
        { opacity: 0, transform: 'translate3d(' + incomingX + 'px,0,0)' },
        { opacity: 1, transform: 'translate3d(0,0,0)' },
      ], { duration: 320, easing, fill: 'both' });
      incoming.finished.catch(() => {}).then(() => {
        incoming.cancel();
        startHelpFlipping = false;
      });
    });
  }

  function gotoStartHelpPage(index) {
    if (startHelpFlipping || index === startHelpPageIndex) return;
    const total = startHelpPages().length;
    const next = ((index % total) + total) % total;
    if (next === startHelpPageIndex) return;
    const direction = index > startHelpPageIndex ? 1 : -1;
    startHelpPageIndex = next;
    renderStartHelpPage(startHelpPageIndex, direction);
  }

  // B1：help 浮层进场期只挂 blur(0)（纯 transform 动画最轻），进场动画 start-help-enter 结束后
  // 加 .help-ready 让毛玻璃 transition 到满值，避免「重模糊 + 位移」同帧硬碰。reduced-motion 下
  // 动画被禁用、animationend 不触发 → CSS 直接给满 blur；setTimeout 仅作动画被打断时的兜底。
  function armStartHelpBlur() {
    if (!startHelp) return;
    const panel = startHelp.querySelector('.start-help-panel');
    if (!panel) return;
    panel.classList.remove('help-ready');
    if (panel.__blurEnd) { panel.removeEventListener('animationend', panel.__blurEnd); panel.__blurEnd = null; }
    if (panel.__blurTimer) { clearTimeout(panel.__blurTimer); panel.__blurTimer = null; }
    const reveal = function () {
      if (panel.__blurEnd) { panel.removeEventListener('animationend', panel.__blurEnd); panel.__blurEnd = null; }
      if (panel.__blurTimer) { clearTimeout(panel.__blurTimer); panel.__blurTimer = null; }
      panel.classList.add('help-ready');
    };
    const onEnd = function (e) { if (e.animationName === 'start-help-enter') reveal(); };
    panel.__blurEnd = onEnd;
    panel.addEventListener('animationend', onEnd);
    panel.__blurTimer = setTimeout(reveal, 520);
  }

  function finishStartHelpClose() {
    if (!startHelp) return;
    if (startHelpCloseTimer) clearTimeout(startHelpCloseTimer);
    startHelpCloseTimer = 0;
    startHelp.classList.remove('is-closing');
    startHelp.hidden = true;
    document.body.classList.remove('start-help-open');
    if (startHelpTrigger) startHelpTrigger.focus({ preventScroll: true });
  }

  function setStartHelpOpen(open) {
    if (!startHelp) return;
    if (open) {
      if (startHelpCloseTimer) clearTimeout(startHelpCloseTimer);
      startHelpCloseTimer = 0;
      startHelp.classList.remove('is-closing');
      startHelp.hidden = false;
      if (startHelpTrigger) startHelpTrigger.setAttribute('aria-expanded', 'true');
      document.body.classList.add('start-help-open');
      closeContextMenu();
      startHelpNavReady = false;
      renderStartHelpPage(startHelpPageIndex);
      armStartHelpBlur();
      const close = startHelp.querySelector('[data-action="start-help-close"]');
      if (close) close.focus();
    } else {
      if (startHelp.hidden || startHelp.classList.contains('is-closing')) return;
      if (startHelpTrigger) startHelpTrigger.setAttribute('aria-expanded', 'false');
      stopStartHelpInertia();
      if (startHelpDemoObserver) { startHelpDemoObserver.disconnect(); startHelpDemoObserver = null; }
      if (prefersReduced) {
        finishStartHelpClose();
        return;
      }
      startHelp.classList.add('is-closing');
      startHelpCloseTimer = window.setTimeout(finishStartHelpClose, 260);
    }
  }

  window.CanvasStartHelp = {
    open(pageId) {
      const index = startHelpPages().findIndex((item) => item.id === pageId);
      if (index >= 0) startHelpPageIndex = index;
      setStartHelpOpen(true);
    },
  };

  const START_HELP_SEEN_KEY = 'canvas:dataGuideClicked:v1';

  function markStartHelpSeen() {
    try { localStorage.setItem(START_HELP_SEEN_KEY, '1'); } catch (e) {}
    if (startHelpTrigger) startHelpTrigger.classList.remove('has-unread');
  }

  if (startHelpTrigger) {
    startHelpTrigger.addEventListener('click', () => {
      markStartHelpSeen();
      setStartHelpOpen(true);
    });
  }
  if (startHelp) {
    startHelp.querySelectorAll('[data-action="start-help-close"]').forEach((button) => {
      button.addEventListener('click', () => setStartHelpOpen(false));
    });
    startHelp.querySelectorAll('[data-help-page]').forEach((button) => {
      button.addEventListener('click', () => {
        const index = startHelpPages().findIndex((item) => item.id === button.dataset.helpPage);
        if (index >= 0) gotoStartHelpPage(index);
      });
    });
    const prev = startHelp.querySelector('[data-action="start-help-prev"]');
    const next = startHelp.querySelector('[data-action="start-help-next"]');
    if (prev) prev.addEventListener('click', () => gotoStartHelpPage(startHelpPageIndex - 1));
    if (next) next.addEventListener('click', () => gotoStartHelpPage(startHelpPageIndex + 1));
    const queueStartHelpPageWheel = (event) => {
      event.preventDefault();
      if (startHelpFlipping) return;
      startHelpWheelAccum += event.deltaY;
      clearTimeout(startHelpWheelResetTimer);
      startHelpWheelResetTimer = window.setTimeout(() => { startHelpWheelAccum = 0; }, 200);
      if (Math.abs(startHelpWheelAccum) < 24) return;
      const direction = startHelpWheelAccum > 0 ? 1 : -1;
      startHelpWheelAccum = 0;
      gotoStartHelpPage(startHelpPageIndex + direction);
    };
    const helpSpine = startHelp.querySelector('.start-help-spine');
    if (helpSpine) helpSpine.addEventListener('wheel', queueStartHelpPageWheel, { passive: false });
    const helpBook = startHelp.querySelector('.start-help-book');
    if (helpBook) helpBook.addEventListener('wheel', (event) => {
      if (event.ctrlKey) return;
      const bounds = helpBook.getBoundingClientRect();
      // 把正文滚动区左侧的一条宽带也划给翻页：桌面约 88px，窄窗口约 64px。
      // 书脊圆点仍留在原位，不扩大 DOM 遮罩，避免挡住顶部目录按钮。
      const pageTurnZone = Math.min(88, Math.max(64, helpBook.clientWidth * 0.1));
      if (event.clientX - bounds.left <= pageTurnZone) {
        queueStartHelpPageWheel(event);
        return;
      }
      if (prefersReduced) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : (event.deltaMode === 2 ? helpBook.clientHeight : 1);
      startHelpScrollVelocity += event.deltaY * unit * 0.2;
      startHelpScrollVelocity = Math.max(-44, Math.min(44, startHelpScrollVelocity));
      if (!startHelpScrollFrame) startHelpScrollFrame = requestAnimationFrame(startHelpInertiaStep);
    }, { passive: false });
    window.addEventListener('resize', () => syncStartHelpNav(startHelpPageIndex, false));
  }

  document.addEventListener('keydown', (event) => {
    if (workspaceRuntime.current !== 'canvas') return;
    const target = event.target;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
      || target.tagName === 'SELECT' || target.isContentEditable);
    if (startHelp && !startHelp.hidden) {
      if (event.key === 'Escape' || (!typing && event.key === '?')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setStartHelpOpen(false);
      } else if (!typing && event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopImmediatePropagation();
        gotoStartHelpPage(startHelpPageIndex - 1);
      } else if (!typing && event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopImmediatePropagation();
        gotoStartHelpPage(startHelpPageIndex + 1);
      }
      return;
    }
    if (!typing && event.key === '?') {
      event.preventDefault();
      event.stopImmediatePropagation();
      setStartHelpOpen(true);
    }
  }, true);

  function closeStartNotice() {
    if (startNotice) startNotice.hidden = true;
  }

  function showStartNotice(message, title) {
    if (!startNotice) {
      window.alert(title ? title + '\n' + message : message);
      return;
    }
    const detail = startNotice.querySelector('[data-role="start-notice-detail"]');
    const heading = startNotice.querySelector('.confirm-title');
    if (heading) heading.textContent = title || (englishUI() ? 'Canvas name unchanged' : '画布名称没有改动');
    if (detail) detail.textContent = message || '重命名失败';
    startNotice.hidden = false;
  }

  if (startNotice) {
    const closeBtn = startNotice.querySelector('[data-action="close-start-notice"]');
    if (closeBtn) closeBtn.addEventListener('click', closeStartNotice);
    startNotice.addEventListener('mousedown', (event) => {
      if (event.target === startNotice) closeStartNotice();
    });
    document.addEventListener('keydown', (event) => {
      if (!startNotice.hidden && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeStartNotice();
      }
    });
  }

  const noteFontScaleRange = document.querySelector('[data-role="note-font-scale"]');
  const noteFontScaleValue = document.querySelector('[data-role="note-font-scale-value"]');
  const starmapMotionRanges = Array.from(document.querySelectorAll('[data-role="starmap-motion-range"]'));
  const starmapMotionToggles = Array.from(document.querySelectorAll('[data-role="starmap-motion-toggle"]'));
  const starmapMotionValues = Array.from(document.querySelectorAll('[data-role="starmap-motion-value"]'));
  const STARMAP_MOTION_KEY = 'canvas:starmapMotion:v1';
  const NOTE_FONT_SCALE_KEY = 'canvas:noteFontScale:v1';
  const NOTE_IMAGE_TEXT_SCALE_KEY = 'canvas:noteImageTextScale:v1';
  const NOTE_CANVAS_NODE_SCALE_KEY = 'canvas:noteCanvasNodeScale:v1';
  const NOTE_GRAPH_PRELOAD_KEY = 'canvas:noteGraphPreload:v1';
  function readGraphPreload() {
    try { return localStorage.getItem(NOTE_GRAPH_PRELOAD_KEY) === '1'; } catch (_) { return false; }
  }
  function applyGraphPreload(value, persist) {
    const enabled = value === true;
    const input = document.querySelector('[data-role="note-graph-preload"]');
    const paused = document.querySelector('[data-role="note-graph-preload-paused"]');
    if (input) input.checked = enabled;
    if (paused) paused.hidden = window.RelatumFeatureRuntime?.preloadEnabled !== false;
    if (persist && readGraphPreload() !== enabled) try { localStorage.setItem(NOTE_GRAPH_PRELOAD_KEY, enabled ? '1' : '0'); } catch (_) {}
    return enabled;
  }
  const NOTE_GRAPH_SPACING_KEY = 'canvas:noteGraphSpacing:v1';
  function normalizeGraphSpacing(value) {
    const number = Number(value);
    return value !== null && String(value).trim() && Number.isFinite(number) && number > 0
      ? Math.max(80, Math.min(200, Math.round(number / 5) * 5)) : 125;
  }
  let noteGraphSpacing = 125;
  try { noteGraphSpacing = normalizeGraphSpacing(localStorage.getItem(NOTE_GRAPH_SPACING_KEY)); } catch (_) {}
  function applyGraphSpacing(value, persist) {
    const next = normalizeGraphSpacing(value), changed = next !== noteGraphSpacing;
    noteGraphSpacing = next;
    const input = document.querySelector('[data-role="note-graph-spacing"]');
    const output = document.querySelector('[data-role="note-graph-spacing-value"]');
    if (input) input.value = String(next);
    if (output) output.textContent = next + '%';
    if (persist) try {
      if (normalizeGraphSpacing(localStorage.getItem(NOTE_GRAPH_SPACING_KEY)) !== next) localStorage.setItem(NOTE_GRAPH_SPACING_KEY, String(next));
    } catch (_) {}
    if (changed) window.dispatchEvent(new CustomEvent('relatum:note-graph-spacing', { detail: next }));
    return next;
  }
  function applyCanvasNodeScale(value, persist) {
    const scale = normalizeImageTextScale(value);
    const input = document.querySelector('[data-role="note-canvas-node-scale"]');
    const output = document.querySelector('[data-role="note-canvas-node-scale-value"]');
    if (input) input.value = String(scale);
    if (output) output.textContent = scale + '%';
    if (persist) try { localStorage.setItem(NOTE_CANVAS_NODE_SCALE_KEY, String(scale)); } catch (_) {}
    return scale;
  }
  function normalizeImageTextScale(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(50, Math.min(300, Math.round(number / 5) * 5)) : 100;
  }
  function readImageTextScale() {
    try { return normalizeImageTextScale(localStorage.getItem(NOTE_IMAGE_TEXT_SCALE_KEY) ?? 100); }
    catch (error) { return 100; }
  }
  function applyImageTextScale(value, persist) {
    const scale = normalizeImageTextScale(value);
    document.documentElement.style.setProperty('--note-image-text-scale', String(scale / 100));
    const input = document.querySelector('[data-role="note-image-text-scale"]');
    const output = document.querySelector('[data-role="note-image-text-scale-value"]');
    if (input) input.value = String(scale);
    if (output) output.textContent = scale + '%';
    if (persist) {
      try { localStorage.setItem(NOTE_IMAGE_TEXT_SCALE_KEY, String(scale)); } catch (error) {}
    }
    window.dispatchEvent(new Event('relatum:image-text-scale'));
    return scale;
  }
  const STARMAP_MOTION_DEFAULTS = Object.freeze({
    introMs: 1080,
    introStagger: 60,
    alphaReheat: 0.20,
    velocityDamp: 0.88,
    introVelocityClamp: 10,
    finalFitOnConverge: false,
  });
  let starmapMotionNotifyTimer = 0;

  function readNoteFontScale() {
    let value = 100;
    try { value = Number(localStorage.getItem(NOTE_FONT_SCALE_KEY) || 100); } catch (e) {}
    return Math.max(80, Math.min(140, Math.round(value / 5) * 5 || 100));
  }

  function applyNoteFontScale(value, persist) {
    const scale = Math.max(80, Math.min(140, Math.round(Number(value) / 5) * 5 || 100));
    document.documentElement.style.setProperty('--note-font-scale', String(scale / 100));
    if (noteFontScaleRange) noteFontScaleRange.value = String(scale);
    if (noteFontScaleValue) noteFontScaleValue.textContent = scale + '%';
    if (persist) {
      try { localStorage.setItem(NOTE_FONT_SCALE_KEY, String(scale)); } catch (e) {}
    }
    return scale;
  }

  function readStarmapMotionSettings() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(STARMAP_MOTION_KEY) || 'null'); } catch (e) {}
    const next = Object.assign({}, STARMAP_MOTION_DEFAULTS, raw || {});
    next.introMs = Math.max(240, Math.min(1800, Number(next.introMs) || STARMAP_MOTION_DEFAULTS.introMs));
    next.introStagger = Math.max(0, Math.min(60, Number(next.introStagger) || STARMAP_MOTION_DEFAULTS.introStagger));
    next.alphaReheat = Math.max(0.05, Math.min(0.60, Number(next.alphaReheat) || STARMAP_MOTION_DEFAULTS.alphaReheat));
    next.velocityDamp = Math.max(0.60, Math.min(0.98, Number(next.velocityDamp) || STARMAP_MOTION_DEFAULTS.velocityDamp));
    next.introVelocityClamp = Math.max(2, Math.min(60, Number(next.introVelocityClamp) || STARMAP_MOTION_DEFAULTS.introVelocityClamp));
    next.finalFitOnConverge = !!next.finalFitOnConverge;
    return next;
  }

  function starmapMotionLabel(key, value) {
    if (key === 'introMs' || key === 'introStagger') return Math.round(value) + 'ms';
    if (key === 'alphaReheat' || key === 'velocityDamp') return Number(value).toFixed(2);
    return String(Math.round(value));
  }

  function syncStarmapMotionForm(settings) {
    const s = settings || readStarmapMotionSettings();
    starmapMotionRanges.forEach((input) => {
      const key = input.dataset.setting;
      if (key && s[key] != null) input.value = String(s[key]);
    });
    starmapMotionValues.forEach((out) => {
      const key = out.dataset.setting;
      if (key && s[key] != null) out.textContent = starmapMotionLabel(key, s[key]);
    });
    starmapMotionToggles.forEach((input) => { input.checked = !!s.finalFitOnConverge; });
  }

  function saveStarmapMotionSettings(settings) {
    try { localStorage.setItem(STARMAP_MOTION_KEY, JSON.stringify(settings)); } catch (e) {}
    syncStarmapMotionForm(settings);
    clearTimeout(starmapMotionNotifyTimer);
    starmapMotionNotifyTimer = window.setTimeout(() => {
      starmapMotionNotifyTimer = 0;
      window.dispatchEvent(new CustomEvent('canvas:starmap-motion-change', { detail: settings }));
    }, 140);
  }

  window.RelatumGlobalSettings.configure({ reset(category) {
    const remove = (...keys) => keys.forEach(key => { try { localStorage.removeItem(key); } catch (_) {} });
    if (category === 'appearance') { remove(START_BACKGROUND_KEY); applyStartBackgroundStyle('simple', false); }
    if (category === 'navigation') {
      remove(LIBRARY_SEARCH_ENABLED_KEY, START_SPEED_KEY, SPINE_SPEED_KEY);
      applyLibrarySearchEnabled(false, false);
      applyStartSpeed(START_SPEED_DEFAULT, false); applySpineSpeed(SPINE_SPEED_DEFAULT, false);
    }
    if (category === 'learning') {
      remove(GOAL_TREE_SIMPLE_KEY, GOAL_TREE_ENFORCE_UNLOCK_KEY, TREE_PAGE_ROOT_TITLE_HIDDEN_KEY, TREE_PAGE_ROOT_TITLE_SIZE_KEY, DARK_CARD_PRESENTATION_KEY);
      remove(TREE_PAGE_DESCENDANT_OPACITY_KEY);
      applyGoalTreeSimpleMode(true, false); applyGoalTreeUnlockEnforcement(false, false);
      applyTreePageRootTitleHidden(false, false); applyTreePageRootTitleSize(TREE_PAGE_ROOT_TITLE_SIZE_DEFAULT, false); applyDarkCardPresentation(null, false);
      applyTreePageDescendantOpacity(TREE_PAGE_DESCENDANT_OPACITY_DEFAULT, false);
    }
    if (category === 'starmap') {
      remove(STARMAP_MOTION_KEY); syncStarmapMotionForm(STARMAP_MOTION_DEFAULTS); clearTimeout(starmapMotionNotifyTimer);
      starmapMotionNotifyTimer = window.setTimeout(() => { starmapMotionNotifyTimer = 0; window.dispatchEvent(new CustomEvent('canvas:starmap-motion-change', { detail: { ...STARMAP_MOTION_DEFAULTS } })); }, 140);
    }
    if (category === 'career') { remove(CAREER_SCROLL_FEEL_KEY, CAREER_SCROLL_IDLE_KEY); applyCareerScrollFeel(readCareerScrollFeel(), false); }
  } });

  applyNoteFontScale(readNoteFontScale(), false);
  if (noteFontScaleRange) noteFontScaleRange.addEventListener('input', () => applyNoteFontScale(noteFontScaleRange.value, true));
  window.RelatumNotePreferences = Object.freeze({
    readGraphPreload,
    applyGraphPreload(value, persist) { return applyGraphPreload(value, persist !== false); },
    resetGraphPreload() { try { localStorage.removeItem(NOTE_GRAPH_PRELOAD_KEY); } catch (_) {} return applyGraphPreload(false, false); },
    readGraphSpacing() { return noteGraphSpacing; },
    applyGraphSpacing(value, persist) { return applyGraphSpacing(value, persist !== false); },
    resetGraphSpacing() { try { localStorage.removeItem(NOTE_GRAPH_SPACING_KEY); } catch (_) {} return applyGraphSpacing(125, false); },
    resetCanvasNodeScale() { try { localStorage.removeItem(NOTE_CANVAS_NODE_SCALE_KEY); } catch (_) {} return applyCanvasNodeScale(100, false); },
    readImageTextScale,
    resetImageTextScale() {
      try { localStorage.removeItem(NOTE_IMAGE_TEXT_SCALE_KEY); } catch (error) {}
      return applyImageTextScale(100, false);
    },
    readFontScale: readNoteFontScale,
    applyFontScale(value, persist) { return applyNoteFontScale(value, persist !== false); },
    resetFontScale() {
      try { localStorage.removeItem(NOTE_FONT_SCALE_KEY); } catch (e) {}
      return applyNoteFontScale(100, false);
    },
  });
  applyGraphSpacing(noteGraphSpacing, false);
  applyGraphPreload(readGraphPreload(), false);
  const graphPreloadToggle = document.querySelector('[data-role="note-graph-preload"]');
  graphPreloadToggle?.addEventListener('change', () => applyGraphPreload(graphPreloadToggle.checked, true));
  const graphSpacingRange = document.querySelector('[data-role="note-graph-spacing"]');
  if (graphSpacingRange) graphSpacingRange.addEventListener('input', () => applyGraphSpacing(graphSpacingRange.value, true));
  applyImageTextScale(readImageTextScale(), false);
  const imageTextScaleRange = document.querySelector('[data-role="note-image-text-scale"]');
  if (imageTextScaleRange) imageTextScaleRange.addEventListener('input', () => applyImageTextScale(imageTextScaleRange.value, true));
  try { applyCanvasNodeScale(localStorage.getItem(NOTE_CANVAS_NODE_SCALE_KEY) ?? 100, false); } catch (_) { applyCanvasNodeScale(100, false); }
  const canvasNodeScaleRange = document.querySelector('[data-role="note-canvas-node-scale"]');
  if (canvasNodeScaleRange) canvasNodeScaleRange.addEventListener('input', () => applyCanvasNodeScale(canvasNodeScaleRange.value, true));
  syncStarmapMotionForm();
  starmapMotionRanges.forEach((input) => {
    input.addEventListener('input', () => {
      const next = readStarmapMotionSettings();
      next[input.dataset.setting] = Number(input.value);
      saveStarmapMotionSettings(next);
    });
  });
  starmapMotionToggles.forEach((toggle) => {
    toggle.addEventListener('change', () => {
      const next = readStarmapMotionSettings();
      next.finalFitOnConverge = !!toggle.checked;
      saveStarmapMotionSettings(next);
    });
  });

  function saveActive() {
    try { localStorage.setItem('canvas:activeGroup', activeGroup); } catch (e) {}
  }

  let desiredSpineButton = null;
  let committedSpineButton = null;
  function getNavigationTarget(route) {
    const target = route || navigation?.getState().desired;
    if (!target || !spineEl) return null;
    if (target.view === 'library') {
      return Array.from(dots.querySelectorAll('.page-dot:not(.dot-add)'))
        .find(button => button.dataset.groupId === target.groupId) || null;
    }
    const action = target.view === 'tree' ? 'tree-page' : target.view;
    return spineEl.querySelector('[data-action="' + action + '-view"]');
  }

  function updateNavigationFeedback(route) {
    const button = getNavigationTarget(route);
    if (button !== desiredSpineButton) {
      desiredSpineButton?.classList.remove('is-target');
      button?.classList.add('is-target');
      desiredSpineButton = button;
    }
    syncActiveSpineOrb();
    const state = navigation.getState();
    if (state.current.view === 'library' && (!state.pending
      || (route?.view === 'library' && route.groupId === state.current.groupId))) {
      restoreLibraryPageExit();
    }
    syncNavigationExitPreview(route);
    if (libraryLoaded && route?.view === 'library') queueMicrotask(reconcileLibraryNavigation);
  }

  function reconcileLibraryNavigation() {
    const state = navigation?.getState();
    if (!navigationVisible() || !state || state.pending || !libraryLoaded || state.current.view !== 'library') return;
    const id = state.current.groupId;
    if (id && id !== FAVORITES_PAGE && id !== INBOX_PAGE && !validIds().has(id)) {
      navigation.request({ view: 'library', groupId: activeGroup }, { immediate: true, action: 'refresh' });
    }
  }

  function syncNavigationSemantics() {
    const button = getNavigationTarget(navigation?.getState().current);
    if (button === committedSpineButton) return;
    committedSpineButton?.classList.remove('active');
    committedSpineButton?.removeAttribute('aria-current');
    button?.classList.add('active');
    button?.setAttribute('aria-current', 'page');
    committedSpineButton = button;
  }

  function getStartViewElement(name) {
    if (name === 'review') return document.querySelector('.review-embedded');
    if (name === 'study') return document.querySelector('.study-embedded');
    if (name === 'cadence') return document.querySelector('.cadence-embedded');
    if (name === 'tree') return document.querySelector('.tree-page-embedded');
    if (name === 'notes') return document.querySelector('.notes-embedded');
    return bookStage;
  }

  function syncStartViewLifecycle(name, previous) {
    const layers = [
      ['recent', bookStage],
      ['study', document.querySelector('.study-embedded')],
      ['cadence', document.querySelector('.cadence-embedded')],
      ['tree', document.querySelector('.tree-page-embedded')],
      ['notes', document.querySelector('.notes-embedded')],
      ['review', document.querySelector('.review-embedded')],
    ];
    layers.forEach(([viewName, element]) => {
      if (!element) return;
      const active = viewName === name;
      element.setAttribute('aria-hidden', active ? 'false' : 'true');
      element.inert = !active;
      if (active) element.removeAttribute('inert');
      else element.setAttribute('inert', '');
    });
    if (previous !== name) {
      document.dispatchEvent(new CustomEvent('start:viewchange', {
        detail: { previous: previous || '', current: name || '' },
      }));
    }
  }

  function syncStartPageActivity() { window.RelatumUsage?.sync(); }
  function setupStartPageActivityTracker() { window.RelatumUsage?.sync(); }

  function clearStartViewMotion() {
    [bookStage, document.querySelector('.study-embedded'), document.querySelector('.cadence-embedded'), document.querySelector('.tree-page-embedded'),
      document.querySelector('.notes-embedded'),
      document.querySelector('.review-embedded')].forEach((el) => {
      if (el) el.classList.remove(...START_VIEW_MOTION_CLASSES);
    });
  }

  function finalizeDeferredStartViewExitMotion() {
    finalizeCadenceEntranceExit(false);
    window.StudyActivity?.finalizeExitMotion?.();
    if (window.StudyView && typeof window.StudyView.finalizeExitMotion === 'function') {
      window.StudyView.finalizeExitMotion();
    }
  }

  function markStartViewTransition(name) {
    if (!bookView) return;
    const previous = bookView.dataset.viewName || '';
    bookView.dataset.viewName = name;
    if (!previous || previous === name) return;
    const order = pageLayout.layout('canvas').order;
    const nextRoute = navigation?.getState().current;
    const previousOrder = order.indexOf(lastMotionRoute || 'recent');
    const nextOrder = order.indexOf(nextRoute ? pageLayout.routeId(nextRoute) : 'recent');
    if (previousOrder === nextOrder) return;
    const version = ++startViewMotionVersion;
    bookView.classList.remove('view-switching', 'view-forward', 'view-back');
    clearStartViewMotion();
    finalizeDeferredStartViewExitMotion();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      clearTimeout(startViewTransitionTimer);
      startViewTransitionTimer = 0;
      return;
    }
    const directionClass = nextOrder < previousOrder ? 'view-back' : 'view-forward';
    const motionClass = nextOrder < previousOrder ? 'view-motion-back' : 'view-motion-forward';
    const previousEl = getStartViewElement(previous);
    const nextEl = getStartViewElement(name);
    if (previousEl) previousEl.classList.add('view-leaving', motionClass);
    if (nextEl) nextEl.classList.add('view-entering', motionClass);
    bookView.classList.add('view-switching', directionClass);
    clearTimeout(startViewTransitionTimer);
    startViewTransitionTimer = window.setTimeout(() => {
      if (version !== startViewMotionVersion) return;
      bookView.classList.remove('view-switching', 'view-forward', 'view-back');
      clearStartViewMotion();
      finalizeDeferredStartViewExitMotion();
      startViewTransitionTimer = 0;
    }, startViewCleanupDelay(previous, name));
  }

  function showView(name) {
    if (name !== 'none' && !features.viewEnabled(name)) return;
    if (name !== 'none' && navigation && !pageLayout.isVisible('canvas', pageLayout.routeId(navigation.getState().current))) return;
    // 'cadence'（活跃热力图页）与 'study' 共用同一套书页舞台布局壳，只用 cadence-active 切换浮层，
    // 这样 [data-start-state="study"] 那批布局 CSS 仍然生效，无需为 cadence 再写一套。
    const previous = bookView ? (bookView.dataset.viewName || '') : '';
    const wasHidden = bookView?.hidden;
    const layout = (name === 'cadence' || name === 'tree' || name === 'notes'
      || name === 'review') ? 'study' : name;
    main.dataset.state = layout;
    document.body.dataset.startState = layout;   // 顶部常驻操作条按视图显隐（CSS 控制）
    if (loadingView) loadingView.hidden = layout !== 'loading';
    emptyView.hidden = layout !== 'empty';
    recentView.hidden = layout !== 'recent' && layout !== 'study';
    if (bookView) {
      markStartViewTransition(name);
      lastMotionRoute = pageLayout.routeId(navigation.getState().current);
      bookView.classList.toggle('study-active', name === 'study');
      bookView.classList.toggle('cadence-active', name === 'cadence');
      bookView.classList.toggle('tree-page-active', name === 'tree');
      bookView.classList.toggle('notes-active', name === 'notes');
      bookView.classList.toggle('review-active', name === 'review');
    }
    syncNavigationSemantics();
    if (!previous || wasHidden) spineView?.invalidate({ animate: false });
    // 足迹星图只在活跃页是当前前置页时才跑动画循环；切到别的页就挂起，避免隐藏页 60fps 空转拖慢全局。
    if ((previous === 'cadence' || name === 'cadence') && window.StudyActivity?.setActive) {
      window.StudyActivity.setActive(name === 'cadence');
    }
    if (name !== 'cadence') {
      cadenceEntranceSeq++;
      if (previous === 'cadence') freezeCadenceEntranceForExit();
    }
    if (previous === 'tree' && name !== 'tree' && window.CanvasTreePage?.deactivate) {
      window.CanvasTreePage.deactivate();
    }
    syncStartViewLifecycle(name, previous);
    if (!firstCanvasReady && name !== 'loading') { firstCanvasReady = true; window.RelatumStartupMark?.('canvas-ready'); }
  }

  function syncActiveSpineOrb(options) {
    spineView?.sync(options);
  }

  function bindSpineHoverTarget(target) {
    spineView?.bindTarget(target);
  }


  function listViewName() {
    return lastFiles.length === 0 && lastGroups.length === 0 ? 'empty' : 'recent';
  }

  let cadenceEnterTimer = 0;
  let cadenceEnterDelayTimer = 0;
  let cadenceEnterFrame = 0;
  let cadenceEntranceSeq = 0;
  let cadenceEntranceExitFrozen = false;

  function releaseCadenceEntranceExitAnimations() {
    document.querySelector('[data-role="study-cadence"]')?.classList.remove('cadence-exit-frozen');
    cadenceEntranceExitFrozen = false;
  }

  function freezeCadenceEntranceForExit() {
    clearCadenceEntrance(false);
    if (cadenceEntranceExitFrozen) return;
    const cadence = document.querySelector('[data-role="study-cadence"]');
    if (!cadence) return;
    cadenceEntranceExitFrozen = true;
    // CSS pauses the entrance as one state change; enumerating every SVG cell
    // here would synchronously resolve the incoming page's styles as well.
    cadence.classList.add('cadence-exit-frozen');
  }

  function finalizeCadenceEntranceExit(force) {
    if (!cadenceEntranceExitFrozen || (!force && isView('cadence'))) return;
    clearCadenceEntrance(true);
    releaseCadenceEntranceExitAnimations();
  }

  function clearCadenceEntrance(resetClass) {
    if (cadenceEnterDelayTimer) {
      clearTimeout(cadenceEnterDelayTimer);
      cadenceEnterDelayTimer = 0;
    }
    if (cadenceEnterTimer) {
      clearTimeout(cadenceEnterTimer);
      cadenceEnterTimer = 0;
    }
    if (cadenceEnterFrame) {
      cancelAnimationFrame(cadenceEnterFrame);
      cadenceEnterFrame = 0;
    }
    if (resetClass) {
      const cadence = document.querySelector('[data-role="study-cadence"]');
      if (cadence) {
        cadence.classList.remove('cadence-entering', 'cadence-staging');
        // 镜头或日期切换会留下局部刷新动画类，它在当前页内用来避免
        // 整页与局部动画重叠；离页或重新武装入场时必须清掉，否则详情栏会被
        // .cadence-entering ... :not(.is-refreshing) 永久排除。
        const detail = cadence.querySelector('[data-role="cadence-day-detail"]');
        if (detail) detail.classList.remove('is-refreshing');
      }
    }
  }
  function stageCadenceEntrance() {
    finalizeCadenceEntranceExit(true);
    clearCadenceEntrance(true);
    const cadence = document.querySelector('[data-role="study-cadence"]');
    if (cadence) cadence.classList.add('cadence-staging');
  }
  function startCadenceEntrance() {
    clearCadenceEntrance(false);
    const cadence = document.querySelector('[data-role="study-cadence"]');
    if (!cadence || !cadence.childElementCount) return false;
    cadence.classList.remove('cadence-entering');
    void cadence.offsetWidth;
    cadence.classList.remove('cadence-staging');
    cadence.classList.add('cadence-entering');
    cadenceEnterTimer = setTimeout(() => {
      cadence.classList.remove('cadence-entering');
      cadenceEnterTimer = 0;
    }, 4200);
    return true;
  }
  function replayCadenceEntrance(delay) {
    clearCadenceEntrance(false);
    const wait = Math.max(0, Number(delay) || 0);
    const run = () => {
      cadenceEnterDelayTimer = 0;
      cadenceEnterFrame = requestAnimationFrame(() => {
        cadenceEnterFrame = requestAnimationFrame(() => {
          cadenceEnterFrame = 0;
          if (!isView('cadence')) return;
          if (!startCadenceEntrance()) clearCadenceEntrance(true);
        });
      });
    };
    if (wait) {
      cadenceEnterDelayTimer = setTimeout(run, wait);
      return;
    }
    run();
  }
  function armCadenceEntrance() {
    const token = ++cadenceEntranceSeq;
    const fallbackDelay = Math.max(260, Math.round(startTurnSpeed * 0.84));
    if (window.StudyActivity && typeof window.StudyActivity.isReady === 'function'
        && window.StudyActivity.isReady()) {
      startCadenceEntrance();
      return;
    }
    if (window.StudyActivity && typeof window.StudyActivity.awaitReady === 'function') {
      window.StudyActivity.awaitReady().then(() => {
        if (!isView('cadence') || token !== cadenceEntranceSeq) return;
        replayCadenceEntrance(0);
      }).catch(() => {
        if (!isView('cadence') || token !== cadenceEntranceSeq) return;
        replayCadenceEntrance(fallbackDelay);
      });
      return;
    }
    replayCadenceEntrance(fallbackDelay);
  }

  function setStudyActive(active, options) {
    return requestSpecialView('study', active, options);
  }

  function setCadenceActive(active, options) {
    return requestSpecialView('cadence', active, options);
  }

  function setTreePageActive(active, options) {
    return requestSpecialView('tree', active, options);
  }

  function setNotesActive(active, options) {
    return requestSpecialView('notes', active, options);
  }

  function setReviewActive(active, options) {
    return requestSpecialView('review', active, options);
  }

  function requestSpecialView(view, active, options) {
    if (active && !pageLayout.isVisible('canvas', view)) { hiddenPageNotice(); return; }
    // A repeat click is a command on the mounted page, not a transient page
    // to skip. Preserve every such command outside composition handoff.
    const opts = active && isView(view) && options?.action
      ? Object.assign({}, options, { immediate: true }) : options;
    return navigation.request(active ? { view } : { view: 'library', groupId: activeGroup }, opts);
  }

  function navigationVisible() {
    return !startPageHidden && !document.hidden
      && document.documentElement.dataset.desktopMinimized !== '1'
      && workspaceRuntime.current === 'canvas';
  }

  const navigationModules = {
    study: () => window.StudyView, cadence: () => window.StudyActivity,
    tree: () => window.CanvasTreePage, notes: () => window.CanvasNotes,
    review: () => window.CanvasReview,
  };
  let libraryNavigationMotion = null;

  function cancelLibraryNavigationMotion() {
    const motion = libraryNavigationMotion;
    libraryNavigationMotion = null;
    if (motion) motion.cancel();
  }

  function cancelNavigationPageMotion(options) {
    if (!options?.preserveLibrary) cancelLibraryNavigationMotion();
  }

  function disposeNavigationExitPreview(preview, hide) {
    if (!preview) return;
    if (navigationExitPreview === preview) navigationExitPreview = null;
    preview.animation.removeEventListener('finish', preview.finish);
    preview.element.classList.remove('view-exit-preview');
    if (hide && preview.element.getAttribute('aria-hidden') === 'true') {
      // Remove the retiring root before cancelling its final transparent frame.
      preview.element.classList.remove('view-leaving');
      if (preview.element === bookStage && libraryNavigationMotion?.exit) cancelLibraryNavigationMotion();
      finalizeDeferredStartViewExitMotion();
    }
    preview.animation.cancel();
  }

  function restoreNavigationExitPreview(instant) {
    const preview = navigationExitPreview;
    if (!preview) return;
    if (preview.committed || preview.element.getAttribute('aria-hidden') === 'true') {
      disposeNavigationExitPreview(preview, true);
      return;
    }
    if (preview.recovering && !instant) return;
    const element = preview.element;
    const style = getComputedStyle(element);
    const snapshot = { opacity: style.opacity, transform: style.transform };
    disposeNavigationExitPreview(preview, false);
    if (instant || !navigationVisible() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      element.classList.remove('view-entering');
      return;
    }
    // Keep the original editor mounted; only recover its currently displayed root.
    const animation = element.animate([
      snapshot, { opacity: 1, transform: 'translate3d(0,0,0)' },
    ], { duration: 120, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' });
    const recovery = { element, animation, recovering: true, committed: false, finish: null };
    recovery.finish = () => {
      if (navigationExitPreview !== recovery) return;
      element.classList.remove('view-entering');
      disposeNavigationExitPreview(recovery, false);
    };
    navigationExitPreview = recovery;
    animation.addEventListener('finish', recovery.finish, { once: true });
  }

  function syncNavigationExitPreview(route) {
    if (!navigationVisible() || navigationComposing) {
      restoreNavigationExitPreview(true);
      return;
    }
    const state = navigation?.getState();
    if (!state?.pending || !route || route.view === state.current.view) {
      restoreNavigationExitPreview(false);
      return;
    }
    if (!bookView?.dataset.viewName || bookView.hidden
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      restoreNavigationExitPreview(true);
      return;
    }
    const element = getStartViewElement(state.current.view === 'library' ? 'recent' : state.current.view);
    if (!element?.animate) return;
    const previous = navigationExitPreview;
    if (previous?.element === element && !previous.recovering && !previous.committed) return;
    const style = getComputedStyle(element);
    const snapshot = { opacity: style.opacity, transform: style.transform };
    disposeNavigationExitPreview(previous, !!previous?.committed);
    const animation = element.animate([
      snapshot, { opacity: 0, transform: snapshot.transform },
    ], { duration: Math.max(120, Math.min(220, Math.round(startTurnSpeed * .65))),
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'both' });
    const preview = { element, animation, recovering: false, committed: false, done: false, finish: null };
    preview.finish = () => {
      if (navigationExitPreview !== preview) return;
      preview.done = true;
      if (preview.committed) disposeNavigationExitPreview(preview, true);
    };
    navigationExitPreview = preview;
    element.classList.add('view-exit-preview');
    animation.addEventListener('finish', preview.finish, { once: true });
  }

  function commitNavigationExitPreview() {
    const preview = navigationExitPreview;
    if (!preview || preview.recovering) return;
    preview.committed = true;
    if (preview.done || preview.animation.playState === 'finished') disposeNavigationExitPreview(preview, true);
  }

  function navigationAbortError() {
    return new DOMException('Navigation cancelled', 'AbortError');
  }

  function waitForNavigationModule(route, ctx) {
    const getModule = navigationModules[route.view];
    if (!getModule || getModule()) return undefined;
    return new Promise((resolve, reject) => {
      let timeout = 0, finished = false;
      const cleanup = () => {
        window.clearTimeout(timeout);
        document.removeEventListener('DOMContentLoaded', check);
        window.removeEventListener('load', check);
        ctx.signal.removeEventListener('abort', abort);
      };
      const finish = error => {
        if (finished) return;
        finished = true;
        cleanup();
        if (error) reject(error); else resolve();
      };
      const abort = () => finish(navigationAbortError());
      const check = () => {
        if (ctx.signal.aborted || !ctx.isCurrent()) { abort(); return; }
        if (getModule()) finish();
        else if (document.readyState === 'complete') {
          finish(new Error(englishUI() ? 'This page could not be loaded.' : '页面未能完成加载，请重试。'));
        }
      };
      document.addEventListener('DOMContentLoaded', check);
      window.addEventListener('load', check);
      ctx.signal.addEventListener('abort', abort, { once: true });
      timeout = window.setTimeout(() => finish(new Error(englishUI()
        ? 'This page is taking too long to prepare. Please try again.' : '页面准备超时，请重试。')), 10000);
      check();
    });
  }

  function waitForLibraryPageExit(route, ctx) {
    const previous = navigation.getState().current;
    if (!bookPage || bookView.hidden || ctx.options.action === 'refresh' || previous.view !== 'library' || previous.groupId === route.groupId
      || !bookView?.dataset.viewName || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const forward = typeof ctx.options.forward === 'boolean' ? ctx.options.forward
      : pageIndexOf(route.groupId) >= pageIndexOf(previous.groupId);
    ctx.libraryForward = forward;
    // The outgoing page owns this animation. Each request waits on the same
    // finish promise; the navigator checks request identity before committing.
    const motion = libraryNavigationMotion;
    if (motion?.exit && motion.forward === forward) return motion.animation.finished;
    // A committed entrance belongs to the page. New input leaves it running through
    // the quiet period, then the next preparation continues from its actual frame.
    const snapshot = libraryNavigationMotion ? readLibraryPageMotion() : { opacity: '1', transform: 'translate3d(0,0,0)' };
    cancelLibraryNavigationMotion();
    if (!bookPage.animate) return undefined;
    const animation = bookPage.animate([
      snapshot,
      { transform: 'translate3d(' + (forward ? -40 : 40) + 'px,0,0)', opacity: 0 },
    ], { duration: startBookSwapDelay(), easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' });
    libraryNavigationMotion = { animation, exit: true, forward, cancel: () => animation.cancel() };
    return animation.finished;
  }

  function restoreLibraryPageExit() {
    if (!libraryNavigationMotion?.exit) return;
    const snapshot = navigationVisible() ? readLibraryPageMotion() : null;
    cancelLibraryNavigationMotion();
    if (snapshot) playLibraryPageMotion([
      snapshot, { opacity: 1, transform: 'translate3d(0,0,0)' },
    ], 120);
  }

  function readLibraryPageMotion() {
    const style = getComputedStyle(bookPage);
    return { opacity: style.opacity, transform: style.transform };
  }

  function playLibraryPageMotion(frames, duration) {
    if (!bookPage?.animate || !navigationVisible()
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = bookPage.animate(frames, { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    const finish = () => {
      animation.removeEventListener('finish', finish);
      animation.removeEventListener('cancel', finish);
      if (libraryNavigationMotion === motion) libraryNavigationMotion = null;
    };
    const motion = { animation, cancel() { finish(); animation.cancel(); } };
    libraryNavigationMotion = motion;
    animation.addEventListener('finish', finish);
    animation.addEventListener('cancel', finish);
  }

  function animateLibraryPageEntrance(ctx) {
    if (typeof ctx.libraryForward !== 'boolean' || !bookPage?.animate
      || !ctx.isCurrent() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const offset = ctx.libraryForward ? 40 : -40;
    playLibraryPageMotion([
      { transform: 'translate3d(' + offset + 'px,0,0)', opacity: 0 },
      { transform: 'translate3d(0,0,0)', opacity: 1 },
    ], startBookFlipDoneDelay());
  }

  function runNavigationAction(route, api, ctx) {
    if (ctx.options.action === 'toggle') api?.toggleMode?.();
    else if (ctx.options.action === 'reset') api?.resetView?.();
    if (ctx.isCurrent() && typeof ctx.options.afterActivate === 'function') ctx.options.afterActivate(api);
  }

  navigation = window.RelatumStartNavigation.create({
    initialRoute: { view: 'none' },
    enabled: (route, options) => route.view === 'none' || pageLayout.isVisible('canvas', pageLayout.routeId(route), options?.pageLayout),
    visible: navigationVisible,
    feedback: route => updateNavigationFeedback(route),
    prepare(route, ctx) {
      return route.view === 'none' ? undefined : route.view === 'library' ? waitForLibraryPageExit(route, ctx) : waitForNavigationModule(route, ctx);
    },
    commit(route, previous, ctx) {
      if (ctx.options.commitLayout && !ctx.options.commitLayout()) throw new Error(englishUI() ? 'Could not save page visibility.' : '无法保存页面显示设置。');
      const api = navigationModules[route.view]?.();
      const same = route.view === previous.view && (route.view !== 'library' || route.groupId === previous.groupId);
      if (same && ctx.options.action !== 'refresh' && bookView?.dataset.viewName) {
        runNavigationAction(route, api, ctx);
        return;
      }
      // The child entry/recovery can finish inside the retiring library host.
      // Cancelling it here would reveal its final frame during the outer exit.
      cancelNavigationPageMotion({
        preserveLibrary: previous.view === 'library' && route.view !== 'library'
          && (!libraryNavigationMotion?.exit || navigationExitPreview?.element === bookStage)
      });
      cancelPendingDelete();
      closeContextMenu();
      // Removing a focused input does not fire blur. Hand its rename to the
      // existing save path before replacing a shared library host.
      if (previous.view === 'library') bookStage?.querySelector('.recent-rename-input')?.blur();
      if (route.view === 'library') {
        if (librarySearchActive()) librarySearchRestoreScroll = 0;
        const changedGroup = activeGroup !== route.groupId;
        activeGroup = route.groupId;
        if (changedGroup) saveActive();
        selectedIndex = -1;
        if (!same) renderPanel({ staggerEnter: !ctx.options.rapidWheel });
        showView(listViewName());
        commitNavigationExitPreview();
        if (bookStage) bookStage.scrollTop = 0;
        animateLibraryPageEntrance(ctx);
      } else if (route.view === 'none') {
        showView('none');
        commitNavigationExitPreview();
      } else {
        if (route.view === 'cadence') stageCadenceEntrance();


        showView(route.view);
        commitNavigationExitPreview();
        if (route.view === 'cadence') armCadenceEntrance();
        else api?.activate?.();
      }
      if (ctx.isCurrent() && typeof ctx.options.afterActivate === 'function') ctx.options.afterActivate(api);
    },
    error: error => { if (error?.name !== 'AbortError') showToast(error?.message || String(error)); },
  });

  function gotoEditor(path, sourceItem, fresh) {
    if (!features.enabled('canvas.editor')) {
      showStartNotice(englishUI() ? 'Please exit and enable the canvas editor in the launcher.' : '请退出后通过启动器启用画布编辑器。', englishUI() ? 'Canvas editor disabled' : '画布编辑器未启用');
      return;
    }
    if (document.body.classList.contains('canvas-route-leaving')) return;
    let nextUrl = 'editor.html?file=' + encodeURIComponent(path);
    if (fresh) nextUrl += '&fresh=1';   // 新建画布首次打开：编辑器据此进简洁模式 + 弹提示
    let reducedMotion = false;
    try {
      reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      sessionStorage.setItem('canvas:route-from-start', '1');
    } catch (e) {}
    if (reducedMotion) {
      window.location.href = nextUrl;
      return;
    }
    document.body.classList.add('canvas-route-leaving');
    if (sourceItem) sourceItem.classList.add('opening');
    window.location.href = nextUrl;
  }

  // 暴露给活跃页等其它前置页：点「打开画布」直接进编辑器（与最近列表共用同一路由）。
  window.gotoEditor = gotoEditor;

  // ── 相对时间 ──────────────────────────────────
  function formatRelTime(iso) {
    if (!iso) return '';
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return '';
    const now = new Date();
    const diffMs = now - then;
    const min = 60 * 1000;
    const hour = 60 * min;
    const day = 24 * hour;
    if (diffMs < min) return '刚刚';
    if (diffMs < hour) return Math.floor(diffMs / min) + ' 分钟前';
    if (diffMs < day) return Math.floor(diffMs / hour) + ' 小时前';
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    if (then.toDateString() === yesterday.toDateString()) return '昨天';
    if (diffMs < 7 * day) return Math.floor(diffMs / day) + ' 天前';
    return then.getFullYear() + '-'
      + String(then.getMonth() + 1).padStart(2, '0') + '-'
      + String(then.getDate()).padStart(2, '0');
  }

  // ── 文件统计（节点数 + 大小）─────────────────────
  function formatSize(bytes) {
    if (typeof bytes !== 'number' || bytes < 0) return '';
    if (bytes < 1024) return bytes + ' B';
    const kb = bytes / 1024;
    if (kb < 1024) return (kb < 10 ? kb.toFixed(1) : String(Math.round(kb))) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  }
  function formatFileStats(f) {
    const parts = [];
    if (typeof f.nodeCount === 'number') parts.push(f.nodeCount + ' 个节点');
    const size = formatSize(f.sizeBytes);
    if (size) parts.push(size);
    return parts.join(' · ');
  }

  function formatCanvasActivity(sec) {
    if(sec===null)return englishUI()?'Usage unavailable':'使用统计暂不可用';
    sec = Math.max(0, Number(sec) || 0);
    if (!sec) return '';
    if (sec < 60) return '累计不足 1 分钟';
    const min = Math.floor(sec / 60);
    if (min < 60) return '累计 ' + min + ' 分钟';
    const hours = Math.floor(min / 60);
    const rest = min % 60;
    return '累计 ' + hours + ' 小时' + (rest ? ' ' + rest + ' 分' : '');
  }

  function updateFileItemStats(li, f) {
    if (!li || !f) return;
    const missing = f.exists === false;
    li.classList.toggle('recent-item-missing', missing);
    li.draggable = !missing;

    const title = li.querySelector('.recent-item-title');
    let tag = title && title.querySelector('.recent-item-tag');
    if (missing && title && !tag) {
      tag = document.createElement('span');
      tag.className = 'recent-item-tag';
      tag.textContent = '文件已不在';
      title.appendChild(tag);
    } else if (!missing && tag) {
      tag.remove();
    }

    const meta = li.querySelector('.recent-item-meta');
    let duration = meta && meta.querySelector('.recent-item-duration');
    const durationText = formatCanvasActivity(f.canvasActivitySec);
    if (durationText && meta) {
      if (!duration) {
        duration = document.createElement('span');
        duration.className = 'recent-item-duration';
        meta.appendChild(duration);
      }
      duration.textContent = durationText;
    } else if (duration) {
      duration.remove();
    }
    let stats = meta && meta.querySelector('.recent-item-stats');
    const statsText = formatFileStats(f);
    if (statsText && meta) {
      if (!stats) {
        stats = document.createElement('span');
        stats.className = 'recent-item-stats';
        meta.appendChild(stats);
      }
      stats.textContent = statsText;
    } else if (stats) {
      stats.remove();
    }
    // 节点数和文件大小可能稍后异步补回；每次更新后都把累计时长重新放到末尾。
    if (duration && durationText && meta) meta.appendChild(duration);
  }

  async function requestFileStats(paths, requestId) {
    const unique = [...new Set((paths || []).filter(Boolean))]
      .filter((path) => !fileStatsCache.has(path))
      .slice(0, 200);
    if (!unique.length) return;
    try {
      const response = await fetch('/api/file-stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: unique }),
      });
      const json = await response.json();
      if (!response.ok || requestId !== fileStatsRequestSeq) return;
      const visibleItems = new Map(Array.from(fileList.querySelectorAll(
        '.recent-item:not(.leaving):not(.search-leaving)'
      ))
        .map((item) => [item.dataset.path, item]));
      (json.files || []).forEach((stats) => {
        if (!stats || !stats.path) return;
        fileStatsCache.set(stats.path, stats);
        const file = lastFiles.find((item) => item.path === stats.path);
        if (file) Object.assign(file, stats);
        const li = visibleItems.get(stats.path);
        if (li && file) updateFileItemStats(li, file);
      });
    } catch (err) {
      console.warn('[画布] 文件统计读取失败', err);
    }
  }

  function observeVisibleFileStats() {
    if (fileStatsObserver) fileStatsObserver.disconnect();
    const items = Array.from(fileList.querySelectorAll(
      '.recent-item:not(.leaving):not(.search-leaving)'
    ));
    const requestId = fileStatsRequestSeq;
    if (!('IntersectionObserver' in window)) {
      requestFileStats(items.slice(0, 200).map((item) => item.dataset.path), requestId);
      return;
    }
    fileStatsObserver = new IntersectionObserver((entries) => {
      const paths = [];
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        fileStatsObserver.unobserve(entry.target);
        paths.push(entry.target.dataset.path);
      });
      requestFileStats(paths, requestId);
    }, { root: bookStage || null, rootMargin: '240px 0px' });
    items.forEach((item) => {
      if (!fileStatsCache.has(item.dataset.path)) fileStatsObserver.observe(item);
    });
  }

  // ── 数据分桶 ──────────────────────────────────
  function validIds() { return validGroupIds; }

  function rankOf(file, field) {
    const value = Number(file && file[field]);
    return Number.isFinite(value) ? value : 0;
  }

  function openedAtValue(file) {
    const value = Date.parse(file && file.lastOpenedAt || '');
    return Number.isFinite(value) ? value : 0;
  }

  function byRank(field) {
    return (a, b) => rankOf(a, field) - rankOf(b, field)
      || openedAtValue(b) - openedAtValue(a)
      || String(a.id || a.path).localeCompare(String(b.id || b.path));
  }

  function rebuildFileIndex() {
    validGroupIds = new Set(lastGroups.map((group) => group.id));
    const buckets = new Map();
    lastGroups.forEach((group) => buckets.set(group.id, []));
    const favorites = [];
    const inbox = [];
    lastFiles.forEach((file) => {
      if (!file || !file.path) return;
      const cached = fileStatsCache.get(file.path);
      if (cached) Object.assign(file, cached);
      if (file.favorite) favorites.push(file);
      const groupId = file.groupId || '';
      if (groupId && validGroupIds.has(groupId)) buckets.get(groupId).push(file);
      else inbox.push(file);
    });
    buckets.forEach((files) => files.sort(byRank('groupRank')));
    inbox.sort(byRank('groupRank'));
    favorites.sort(byRank('favoriteRank'));
    const recent = lastFiles.slice().filter((file) => file && file.path
      && typeof file.lastOpenedAt === 'string' && file.lastOpenedAt.trim())
      .sort((a, b) => openedAtValue(b) - openedAtValue(a)
        || String(a.id || a.path).localeCompare(String(b.id || b.path)))
      .slice(0, recentLimit);
    buckets.set('', recent);
    buckets.set(FAVORITES_PAGE, favorites);
    buckets.set(INBOX_PAGE, inbox);
    fileBuckets = buckets;
  }

  // “最近”按打开时间自动计算；收藏、未分组与自定义分组各自保持独立顺序。
  function filesOf(gid) {
    return fileBuckets.get(gid) || [];
  }

  function nameOf(gid) {
    if (gid === '') return '最近';
    if (gid === FAVORITES_PAGE) return '收藏';
    if (gid === INBOX_PAGE) return '未分组';
    const g = lastGroups.find((x) => x.id === gid);
    return g ? g.name : '最近';
  }

  function localizedPanelName(gid) {
    if (!englishUI()) return nameOf(gid);
    if (gid === '') return 'Recent';
    if (gid === FAVORITES_PAGE) return 'Favorites';
    if (gid === INBOX_PAGE) return 'Ungrouped';
    return nameOf(gid);
  }

  function normalizeLibrarySearch(value) {
    const raw = String(value || '');
    try { return raw.normalize('NFKC').toLocaleLowerCase(); }
    catch (err) { return raw.toLocaleLowerCase(); }
  }

  function librarySearchTokens() {
    return normalizeLibrarySearch(librarySearchQuery).trim().split(/\s+/).filter(Boolean);
  }

  function librarySearchActive() {
    return librarySearchEnabled && librarySearchTokens().length > 0;
  }

  function librarySearchAllActive() {
    return librarySearchActive() && librarySearchMode === 'all';
  }

  function stableAllCanvasFiles(matches) {
    const files = lastFiles.filter((file) => file && file.path && (!matches || matches(file)));
    if (files.length < 2) return files;
    const compareTitles = (libraryTitleCollator || (libraryTitleCollator = new Intl.Collator(undefined, {
      numeric: true,
      sensitivity: 'base',
    }))).compare;
    return files.sort((a, b) => {
      const at = openedAtValue(a);
      const bt = openedAtValue(b);
      if (!!at !== !!bt) return at ? -1 : 1;
      if (at !== bt) return bt - at;
      const titleOrder = compareTitles(String(a.title || ''), String(b.title || ''));
      return titleOrder || String(a.id || a.path).localeCompare(String(b.id || b.path));
    });
  }

  function visibleLibraryFiles() {
    const tokens = librarySearchEnabled ? librarySearchTokens() : [];
    if (!tokens.length) return filesOf(activeGroup);
    const matches = (file) => {
      const title = normalizeLibrarySearch(file && file.title || '');
      return tokens.every((token) => title.includes(token));
    };
    return librarySearchMode === 'all' ? stableAllCanvasFiles(matches) : filesOf(activeGroup).filter(matches);
  }

  function fileGroupName(file) {
    const gid = file && file.groupId || '';
    if (!gid || !validIds().has(gid)) return englishUI() ? 'Ungrouped' : '未分组';
    const group = lastGroups.find((item) => item.id === gid);
    return group ? group.name : (englishUI() ? 'Ungrouped' : '未分组');
  }

  function emptyPanelMessage() {
    if (librarySearchActive()) {
      const query = String(librarySearchQuery || '').trim().slice(0, 80);
      return englishUI()
        ? 'No canvases match “' + query + '”'
        : '没有匹配“' + query + '”的画布';
    }
    return activeGroup === ''
      ? '（还没有最近打开的画布）'
      : activeGroup === FAVORITES_PAGE
        ? '（还没有收藏的画布）'
        : activeGroup === INBOX_PAGE
          ? '（还没有未分组的画布）'
          : '（空 — 拖文件进来，或右键画布选「移动到」）';
  }

  function announceLibrarySearch(count) {
    if (!librarySearchStatus) return;
    clearTimeout(librarySearchAnnounceTimer);
    librarySearchAnnounceTimer = window.setTimeout(() => {
      librarySearchStatus.textContent = librarySearchActive()
        ? (englishUI() ? count + ' canvases found' : '找到 ' + count + ' 张画布')
        : '';
    }, 220);
  }

  function syncLibrarySearchChrome(count) {
    const active = librarySearchActive();
    const hasInput = String(librarySearchQuery || '').length > 0;
    const all = active && librarySearchMode === 'all';
    if (panelTitle) {
      panelTitle.toggleAttribute('data-user-content', !all && activeGroup !== ''
        && activeGroup !== FAVORITES_PAGE && activeGroup !== INBOX_PAGE);
      panelTitle.textContent = all
        ? (englishUI() ? 'Search results · ' : '搜索结果 · ') + count
        : localizedPanelName(activeGroup);
    }
    if (recentSyncButton) recentSyncButton.hidden = activeGroup !== INBOX_PAGE;
    if (librarySearchScope) {
      librarySearchScope.dataset.scope = librarySearchMode;
      librarySearchScope.querySelectorAll('[data-search-scope]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.searchScope === librarySearchMode));
      });
    }
    if (librarySearchCount) {
      const next = active ? String(count) : '';
      if (librarySearchCount.textContent !== next) {
        librarySearchCount.classList.remove('is-changing');
        void librarySearchCount.offsetWidth;
        librarySearchCount.textContent = next;
        if (next) librarySearchCount.classList.add('is-changing');
      }
      librarySearchCount.classList.toggle('show', active);
    }
    if (librarySearchClear) {
      librarySearchClear.classList.toggle('show', hasInput);
      librarySearchClear.setAttribute('aria-hidden', String(!hasInput));
      librarySearchClear.tabIndex = hasInput ? 0 : -1;
    }
    announceLibrarySearch(count);
  }

  // ── 渲染：左栏 + 右栏 ─────────────────────────
  function render(options) {
    rebuildFileIndex();
    // 选中的用户组若已被删 → 回到最近。
    if (activeGroup && activeGroup !== FAVORITES_PAGE && activeGroup !== INBOX_PAGE
      && !validIds().has(activeGroup)) {
      activeGroup = '';
      saveActive();
    }
    const desired = navigation?.getState().desired;
    if (desired?.view === 'library' && desired.groupId
        && desired.groupId !== FAVORITES_PAGE && desired.groupId !== INBOX_PAGE
        && !validIds().has(desired.groupId)) {
      navigation.request({ view: 'library', groupId: '' }, { immediate: true, action: 'refresh' });
    }
    renderDots();
    renderPanel(options);
  }

  // 页圆点（最近 + 收藏 + 各自定义分组 + 未分组）+ 末尾「+」新建分组。
  function createPageDot(id) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'page-dot';
    dot.dataset.groupId = id;
    if (id !== '' && id !== FAVORITES_PAGE && id !== INBOX_PAGE) {
      dot.setAttribute('data-user-content', '');
    }

    const bubble = document.createElement('span');
    bubble.className = 'dot-bubble';
    dot.appendChild(bubble);

    dot.addEventListener('click', () => navigateTo(id));
    // 自定义组：右键 改名/删除
    if (id !== '' && id !== FAVORITES_PAGE && id !== INBOX_PAGE) {
      dot.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const grp = lastGroups.find((x) => x.id === id);
        if (grp) openGroupMenu(e.clientX, e.clientY, grp, dot);
      });
    }
    // 3c：拖拽归类——把文件拖到圆点 = 移到该组
    dot.addEventListener('dragover', (e) => {
      if (id === FAVORITES_PAGE || id === '') return;
      const files = !draggingPath && dtHasFiles(e.dataTransfer);
      if (!draggingPath && !files) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = files ? 'copy' : 'move';
      dot.classList.add('drag-over');
    });
    dot.addEventListener('dragleave', () => dot.classList.remove('drag-over'));
    dot.addEventListener('drop', (e) => {
      if (id === FAVORITES_PAGE || id === '') return;
      dot.classList.remove('drag-over');
      if (!draggingPath && dtHasFiles(e.dataTransfer)) {   // 外部拖入 .canvas → 复制导入到该组
        e.preventDefault();
        e.stopPropagation();                               // 别让窗口级 drop 再导入一次到当前组
        importCanvasFiles(e.dataTransfer.files, id);
        return;
      }
      e.preventDefault();
      const path = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || draggingPath;
      draggingPath = null;
      if (path) moveFileToGroup(path, id === INBOX_PAGE ? '' : id);
    });
    bindSpineHoverTarget(dot);
    return dot;
  }

  function renderDots() {
    const focused = dots.contains(document.activeElement) ? document.activeElement : null;
    const pages = pageLayout.items('canvas'), orderKey = JSON.stringify(pages.map(item => item.id));
    for (const [view, action] of [['review', 'review'], ['cadence', 'cadence'], ['notes', 'notes'], ['tree', 'tree-page'], ['study', 'study']]) {
      const button = spineEl.querySelector('[data-action="' + action + '-view"]');
      if (button) button.dataset.pageHidden = pageLayout.isVisible('canvas', view) ? '0' : '1';
    }
    let layoutChanged = spineDotsOrder !== orderKey;
    spineDotsOrder = orderKey;
    const existing = new Map(Array.from(dots.querySelectorAll(':scope > .page-dot:not(.dot-add)'))
      .map(dot => [dot.dataset.groupId, dot]));
    let anchor = dots.firstElementChild;
    for (const page of pages) {
      const route = pageLayout.route(page.id);
      let button;
      if (route.view === 'library') {
        const id = route.groupId;
        button = existing.get(id) || createPageDot(id); existing.delete(id);
        const name = nameOf(id), text = name + '  ' + filesOf(id).length;
        if (button.getAttribute('aria-label') !== name) button.setAttribute('aria-label', name);
        const bubble = button.querySelector('.dot-bubble');
        if (bubble.textContent !== text) bubble.textContent = text;
      } else button = spineEl.querySelector('[data-action="' + (route.view === 'tree' ? 'tree-page' : route.view) + '-view"]');
      if (!button) continue;
      if (button !== anchor) { dots.insertBefore(button, anchor); layoutChanged = true; }
      anchor = button.nextElementSibling;
    }
    for (const dot of existing.values()) {
      if (anchor === dot) anchor = dot.nextElementSibling;
      dot.remove();
      layoutChanged = true;
    }

    // 「+」新建分组（加一页）
    let add = dots.querySelector(':scope > .dot-add');
    if (!add && features.enabled('canvas.library')) {
      add = document.createElement('button');
      add.type = 'button';
      add.className = 'page-dot dot-add';
      add.setAttribute('aria-label', '新建分组');
      add.textContent = '+';
      const addBubble = document.createElement('span');
      addBubble.className = 'dot-bubble';
      addBubble.textContent = '新建分组';
      add.appendChild(addBubble);
      add.addEventListener('click', () => {
        floatingInput({ placeholder: '分组名称', anchor: add, onCommit: (name) => createGroup(name) });
      });
      bindSpineHoverTarget(add);
    }
    if (add && add !== anchor) { dots.insertBefore(add, anchor); layoutChanged = true; }
    updateNavigationFeedback(navigation?.getState().desired);
    syncNavigationSemantics();
    if (layoutChanged) spineView?.invalidate({ animate: false });
    if (focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true });
  }

  // 浮动单行输入（新建分组 / 重命名分组），锚定到书脊上的圆点右侧
  function floatingInput(opts) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'spine-float-input';
    input.value = opts.value || '';
    input.placeholder = opts.placeholder || '';
    input.spellcheck = false;
    document.body.appendChild(input);
    const r = opts.anchor.getBoundingClientRect();
    input.style.left = Math.round(r.right + 12) + 'px';
    input.style.top = Math.round(r.top + r.height / 2 - 17) + 'px';
    input.focus();
    input.select();
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      const v = input.value.trim();
      input.remove();
      if (ok && v) opts.onCommit(v);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); done(true); }
      else if (e.key === 'Escape') { e.preventDefault(); done(false); }
    });
    input.addEventListener('blur', () => done(true));
  }

  async function commitGroupRename(group, newName) {
    const n = (newName || '').trim();
    if (!n || n === group.name) return;
    try {
      const resp = await fetch('/api/group-rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: group.id, name: n }),
      });
      const json = await resp.json();
      if (!resp.ok) alert(json.error || '重命名失败');
    } catch (err) { alert('重命名失败：' + err.message); }
    refresh();
  }

  let windowedFiles = null;
  function renderPanel(options) {
    const prevRects = (options && options.animateMoves) ? captureRecentRects() : null;
    const staggerEnter = !!(options && options.staggerEnter);
    const incrementalSearch = !!(options && options.searchUpdate);
    const selectedPath = selectedIndex >= 0 && panelFiles[selectedIndex]
      ? panelFiles[selectedIndex].path : '';
    const nextFiles = visibleLibraryFiles();
    panelFiles = nextFiles;
    selectedIndex = selectedPath
      ? panelFiles.findIndex((file) => file.path === selectedPath)
      : -1;
    syncLibrarySearchChrome(panelFiles.length);
    if (panelFiles.length > 200 && window.RelatumWindowedList) {
      if (fileStatsObserver) fileStatsObserver.disconnect();
      fileList.classList.add('is-large-list');
      if (!windowedFiles) windowedFiles = RelatumWindowedList.create({ host: fileList, scroller: bookStage, gap: 10, estimate: 78,
        key: file => file.path,
        render: file => { const li = buildFileItem(file); updateFileItemSearchContext(li, file); return li; },
        update: (li, file, index) => { li.classList.toggle('file-selected', index === selectedIndex); },
        pin: li => !!li.querySelector('.recent-rename-input') || li.classList.contains('pending-delete'),
        onMount: () => { if (fileStatsObserver) fileStatsObserver.disconnect(); observeVisibleFileStats(); },
      });
      windowedFiles.setItems(panelFiles);
      return;
    }
    if (windowedFiles) { windowedFiles.dispose(); windowedFiles = null; fileList.innerHTML = ''; }
    if (incrementalSearch) {
      reconcileLibrarySearchResults(panelFiles, options);
      return;
    }
    if (fileStatsObserver) fileStatsObserver.disconnect();
    fileList.querySelectorAll('.recent-item').forEach(resetLibrarySearchItem);
    fileList.innerHTML = '';
    fileList.classList.toggle('is-large-list', panelFiles.length > LARGE_LIST_THRESHOLD);
    if (panelFiles.length === 0) {
      selectedIndex = -1;
      const empty = document.createElement('li');
      empty.className = 'group-empty soft-enter';
      empty.textContent = emptyPanelMessage();
      fileList.appendChild(empty);
      return;
    }
    panelFiles.forEach((f, i) => {
      const li = buildFileItem(f);
      updateFileItemSearchContext(li, f);
      if (i === selectedIndex) li.classList.add('file-selected');
      if (staggerEnter && panelFiles.length <= STAGGER_LIST_LIMIT) {
        li.classList.add('recent-enter');
        li.style.setProperty('--enter-delay', Math.min(i * 46, 368) + 'ms');
        li.addEventListener('animationend', () => {
          li.classList.remove('recent-enter');
          li.style.removeProperty('--enter-delay');
        }, { once: true });
      }
      fileList.appendChild(li);
    });
    observeVisibleFileStats();
    if (flashImportPaths.size) {
      const flashItems = [];
      fileList.querySelectorAll('.recent-item').forEach((li) => {
        if (flashImportPaths.has(li.dataset.path)) flashItems.push(li);
      });
      flashImportPaths.clear();
      if (!prefersReduced) {
        flashItems.forEach((item, index) => {
          item.animate([
            { opacity: 0, transform: 'translateY(-7px) scale(0.97)' },
            { opacity: 1, transform: 'translateY(0) scale(1)' },
          ], {
            duration: 340,
            delay: Math.min(index * 34, 238),
            easing: 'cubic-bezier(0.22, 0.9, 0.26, 1)',
          });
        });
      }
    }
    if (prevRects) requestAnimationFrame(() => animateRecentMoves(prevRects));
  }

  function captureRecentRects() {
    const rects = new Map();
    activeItems().forEach((li) => rects.set(li.dataset.path, li.getBoundingClientRect()));
    return rects;
  }

  function animateRecentMoves(prevRects) {
    if (prefersReduced || !prevRects) return;
    activeItems().forEach((li) => {
      const prev = prevRects.get(li.dataset.path);
      if (!prev) return;
      const now = li.getBoundingClientRect();
      const dx = prev.left - now.left;
      const dy = prev.top - now.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      li.animate([
        { transform: 'translate3d(' + dx + 'px,' + dy + 'px,0)' },
        { transform: 'translate3d(0,0,0)' },
      ], { duration: 260, easing: 'cubic-bezier(0.22, 0.9, 0.26, 1)' });
    });
  }

  function settleLibrarySearchItem(li) {
    if (!li) return null;
    let rect = li.getBoundingClientRect();
    const animation = li.__librarySearchAnimation;
    if (animation) {
      try {
        if (typeof animation.commitStyles === 'function') animation.commitStyles();
        rect = li.getBoundingClientRect();
      } catch (err) {}
      try { animation.cancel(); } catch (err) {}
      li.__librarySearchAnimation = null;
    }
    return rect;
  }

  function resetLibrarySearchItem(li) {
    if (!li) return;
    const animation = li.__librarySearchAnimation;
    if (animation) {
      try { animation.cancel(); } catch (err) {}
      li.__librarySearchAnimation = null;
    }
    li.classList.remove('search-entering', 'search-leaving', 'search-moving');
    [
      'position', 'left', 'top', 'width', 'height', 'z-index', 'pointer-events',
      'opacity', 'transform', 'margin', 'max-height',
    ].forEach((property) => li.style.removeProperty(property));
  }

  function playLibrarySearchAnimation(li, keyframes, options) {
    if (!li || prefersReduced || typeof li.animate !== 'function') return null;
    const animation = li.animate(keyframes, options);
    li.__librarySearchAnimation = animation;
    const clear = () => {
      if (li.__librarySearchAnimation === animation) li.__librarySearchAnimation = null;
    };
    animation.addEventListener('finish', clear, { once: true });
    animation.addEventListener('cancel', clear, { once: true });
    return animation;
  }

  function updateFileItemSearchContext(li, file) {
    if (!li || !file) return;
    const meta = li.querySelector('.recent-item-meta');
    if (!meta) return;
    let where = meta.querySelector('.recent-item-where');
    if (librarySearchAllActive()) {
      if (!where) {
        where = document.createElement('span');
        where.className = 'recent-item-where';
        where.setAttribute('data-user-content', '');
        const stats = meta.querySelector('.recent-item-stats');
        meta.insertBefore(where, stats || meta.querySelector('.recent-item-duration'));
      }
      where.textContent = fileGroupName(file);
    } else if (where) {
      where.remove();
    }
  }

  function syncFileItemForSearch(li, file) {
    if (!li || !file) return;
    const title = li.querySelector('.recent-item-name');
    if (title) {
      title.textContent = file.title || '(未命名)';
      title.toggleAttribute('data-user-content', !!file.title);
    }
    const when = li.querySelector('.recent-item-when');
    if (when) when.textContent = formatRelTime(file.lastOpenedAt);
    const favorite = li.querySelector('.recent-favorite');
    if (favorite) {
      const active = !!file.favorite;
      favorite.classList.toggle('active', active);
      favorite.setAttribute('aria-label', active ? '取消收藏' : '收藏');
      const icon = favorite.querySelector('.recent-favorite-icon');
      const tooltip = favorite.querySelector('.recent-favorite-tooltip');
      if (icon) icon.textContent = active ? '★' : '☆';
      if (tooltip) tooltip.textContent = active ? '取消收藏' : '收藏';
    }
    updateFileItemStats(li, file);
    updateFileItemSearchContext(li, file);
  }

  function reconcileLibrarySearchResults(nextFiles, options) {
    const generation = ++librarySearchRenderSeq;
    const noMotion = prefersReduced || !!(options && options.noMotion);
    const selectedPath = selectedIndex >= 0 && nextFiles[selectedIndex]
      ? nextFiles[selectedIndex].path : '';
    cancelPendingDelete();
    if (fileStatsObserver) fileStatsObserver.disconnect();

    const nextPaths = new Set(nextFiles.map((file) => file.path));
    const existing = new Map(Array.from(fileList.querySelectorAll('.recent-item'))
      .map((li) => [li.dataset.path, li]));
    const beforeRects = new Map();
    const resumeOpacities = new Map();
    const listRect = fileList.getBoundingClientRect();

    existing.forEach((li, path) => {
      if (nextPaths.has(path)) {
        const wasLeaving = li.classList.contains('search-leaving');
        const resumeOpacity = wasLeaving ? Number.parseFloat(getComputedStyle(li).opacity) : 1;
        beforeRects.set(path, settleLibrarySearchItem(li));
        if (wasLeaving && Number.isFinite(resumeOpacity)) {
          resumeOpacities.set(path, Math.max(0, Math.min(1, resumeOpacity)));
        }
        resetLibrarySearchItem(li);
        return;
      }
      if (noMotion) {
        resetLibrarySearchItem(li);
        li.remove();
        existing.delete(path);
        return;
      }
      if (li.classList.contains('search-leaving')) return;
      const rect = settleLibrarySearchItem(li) || li.getBoundingClientRect();
      resetLibrarySearchItem(li);
      li.classList.add('search-leaving');
      li.style.position = 'absolute';
      li.style.left = Math.round(rect.left - listRect.left) + 'px';
      li.style.top = Math.round(rect.top - listRect.top) + 'px';
      li.style.width = Math.round(rect.width) + 'px';
      li.style.height = Math.round(rect.height) + 'px';
      li.style.zIndex = '2';
      li.style.pointerEvents = 'none';
      const animation = playLibrarySearchAnimation(li, [
        { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' },
        { opacity: 0, transform: 'translate3d(0,-6px,0) scale(0.988)' },
      ], { duration: 170, easing: 'cubic-bezier(0.4, 0, 0.7, 0.2)', fill: 'forwards' });
      if (animation) {
        animation.addEventListener('finish', () => {
          if (li.classList.contains('search-leaving')) li.remove();
        }, { once: true });
      } else {
        li.remove();
      }
    });

    const empty = fileList.querySelector('.group-empty');
    if (empty) empty.remove();

    const orderedItems = [];
    nextFiles.forEach((file) => {
      let li = existing.get(file.path);
      const isNew = !li;
      if (!li) {
        li = buildFileItem(file);
        li.dataset.searchNew = '1';
      }
      syncFileItemForSearch(li, file);
      fileList.appendChild(li);
      orderedItems.push(li);
      if (isNew) existing.set(file.path, li);
    });

    if (!nextFiles.length) {
      const nextEmpty = document.createElement('li');
      nextEmpty.className = 'group-empty library-search-empty';
      nextEmpty.textContent = emptyPanelMessage();
      fileList.appendChild(nextEmpty);
      if (!noMotion && typeof nextEmpty.animate === 'function') {
        nextEmpty.animate([
          { opacity: 0, transform: 'translateY(4px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ], { duration: 170, easing: 'cubic-bezier(0.22, 0.9, 0.26, 1)' });
      }
    }

    fileList.classList.toggle('is-large-list', nextFiles.length > LARGE_LIST_THRESHOLD);
    orderedItems.forEach((li, index) => {
      li.classList.toggle('file-selected', index === selectedIndex);
    });
    observeVisibleFileStats();

    if (noMotion) {
      orderedItems.forEach((li) => {
        li.removeAttribute('data-search-new');
        resetLibrarySearchItem(li);
      });
      return;
    }

    requestAnimationFrame(() => {
      if (generation !== librarySearchRenderSeq) return;
      orderedItems.forEach((li) => {
        const path = li.dataset.path;
        const wasNew = li.dataset.searchNew === '1';
        li.removeAttribute('data-search-new');
        if (wasNew) {
          li.classList.add('search-entering');
          const animation = playLibrarySearchAnimation(li, [
            { opacity: 0, transform: 'translate3d(0,8px,0) scale(0.992)' },
            { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' },
          ], { duration: 190, easing: 'cubic-bezier(0.22, 0.9, 0.26, 1)' });
          if (animation) animation.addEventListener('finish', () => {
            li.classList.remove('search-entering');
          }, { once: true });
          return;
        }
        const before = beforeRects.get(path);
        if (!before) return;
        const after = li.getBoundingClientRect();
        const dx = before.left - after.left;
        const dy = before.top - after.top;
        const resumeOpacity = resumeOpacities.get(path);
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && !(resumeOpacity < 0.99)) return;
        li.classList.add('search-moving');
        const animation = playLibrarySearchAnimation(li, [
          {
            opacity: Number.isFinite(resumeOpacity) ? resumeOpacity : 1,
            transform: 'translate3d(' + dx + 'px,' + dy + 'px,0)',
          },
          { opacity: 1, transform: 'translate3d(0,0,0)' },
        ], { duration: 210, easing: 'cubic-bezier(0.22, 0.9, 0.26, 1)' });
        if (animation) animation.addEventListener('finish', () => {
          li.classList.remove('search-moving');
        }, { once: true });
      });
    });

    if (selectedPath) {
      selectedIndex = nextFiles.findIndex((file) => file.path === selectedPath);
    }
  }

  function applyLibrarySearchInput() {
    librarySearchFrame = 0;
    if (!librarySearchInput) return;
    const wasActive = librarySearchActive();
    librarySearchQuery = librarySearchInput.value || '';
    const active = librarySearchActive();
    if (!wasActive && active && bookStage) librarySearchRestoreScroll = bookStage.scrollTop;
    renderPanel({ searchUpdate: true });
    if (wasActive && !active && bookStage && librarySearchRestoreScroll != null) {
      const restore = librarySearchRestoreScroll;
      librarySearchRestoreScroll = null;
      requestAnimationFrame(() => { bookStage.scrollTop = restore; });
    }
  }

  function scheduleLibrarySearchInput() {
    if (!librarySearchEnabled) return;
    if (librarySearchFrame) cancelAnimationFrame(librarySearchFrame);
    librarySearchFrame = requestAnimationFrame(applyLibrarySearchInput);
  }

  function clearLibrarySearch(options) {
    if (!librarySearchInput) return;
    if (librarySearchFrame) {
      cancelAnimationFrame(librarySearchFrame);
      librarySearchFrame = 0;
    }
    librarySearchInput.value = '';
    applyLibrarySearchInput();
    if (!options || options.focus !== false) librarySearchInput.focus();
  }

  // 当前"活跃"文件项（排除正在飞出动画的），其顺序与 panelFiles 对齐
  function activeItems() {
    return fileList.querySelectorAll('.recent-item:not(.leaving):not(.search-leaving)');
  }
  function fileItemAt(index) {
    const file = panelFiles[index];
    if (windowedFiles) return file ? windowedFiles.row(file.path) || windowedFiles.scrollToKey(file.path) : null;
    return activeItems()[index];
  }
  function refreshSelectionHighlight() {
    if (windowedFiles) {
      const selected = panelFiles[selectedIndex];
      if (selected) windowedFiles.scrollToKey(selected.path);
      activeItems().forEach(li => li.classList.toggle('file-selected', !!selected && li.dataset.path === selected.path));
      return;
    }
    const items = activeItems();
    items.forEach((li, i) => li.classList.toggle('file-selected', i === selectedIndex));
    if (selectedIndex >= 0 && items[selectedIndex]) {
      items[selectedIndex].scrollIntoView({ block: 'nearest' });
    }
  }

  // 通用「飞出」动画：向左滑 + 淡出 + 高度收缩（下方靠文档流平滑补位）。
  // 不依赖动画完成——逻辑层已即时处理，动画并行播放，故连续操作不卡。
  function animateOut(li) {
    if (!li) return;
    li.style.height = li.offsetHeight + 'px';
    li.classList.remove('file-selected', 'pending-delete');
    li.classList.add('leaving');
    void li.offsetHeight;          // 强制 reflow，让 height 起始值生效
    li.style.height = '0px';
    let done = false;
    const fin = () => { if (done) return; done = true; li.remove(); };
    li.addEventListener('transitionend', (e) => { if (e.propertyName === 'height') fin(); });
    setTimeout(fin, 420);          // 兜底，防 transitionend 未触发
  }

  // 3d：键盘选中右栏文件（↑↓）
  function setSelected(i) {
    cancelPendingDelete();
    if (panelFiles.length === 0) { selectedIndex = -1; return; }
    selectedIndex = Math.max(0, Math.min(i, panelFiles.length - 1));
    refreshSelectionHighlight();
  }

  // 右方向键删除：第一下进入待删态（右滑+红框），再按一下执行（移到回收站）
  function enterPendingDelete() {
    if (selectedIndex < 0 || !panelFiles[selectedIndex]) {
      showToast('先用 ↑↓ 选中一个画布');
      return;
    }
    pendingDeleteIndex = selectedIndex;
    const li = fileItemAt(selectedIndex);
    if (li) li.classList.add('pending-delete');
  }
  function cancelPendingDelete() {
    if (pendingDeleteIndex < 0) return;
    const li = fileItemAt(pendingDeleteIndex);
    if (li) li.classList.remove('pending-delete');
    pendingDeleteIndex = -1;
  }
  async function confirmDelete() {
    const idx = pendingDeleteIndex;
    pendingDeleteIndex = -1;
    const f = panelFiles[idx];
    if (!f) return;
    const li = fileItemAt(idx);
    await trashCanvas(f, li, true);
  }
  // 3d：顶部轻提示（淡入，~1.2s 后淡出）
  let toastTimer = null;
  let runtimeMismatch = false;
  function showToast(msg) {
    if (!toastEl || runtimeMismatch) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1200);
  }

  function showRuntimeWarning() {
    if (!toastEl) return;
    runtimeMismatch = true;
    clearTimeout(toastTimer);
    toastTimer = null;
    toastEl.textContent = '当前标签连接的是旧后台，请关闭旧的源码启动窗口，再重新打开网页端';
    toastEl.classList.add('show', 'runtime-warning');
  }

  function verifyRuntimeCompatibility() {
    fetch('/api/runtime', { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('runtime unavailable');
        return response.json();
      })
      .then((runtime) => {
        if (!runtime || runtime.schema !== EXPECTED_RUNTIME_SCHEMA) showRuntimeWarning();
      })
      .catch(showRuntimeWarning);
  }

  function nextLocalGroupRank(gid) {
    const ranks = lastFiles
      .filter((file) => (file.groupId || '') === gid)
      .map((file) => rankOf(file, 'groupRank'));
    return (ranks.length ? Math.max(...ranks) : 0) + 1024;
  }

  function staysInActiveView(file, gid) {
    if (activeGroup === '') return true;
    if (activeGroup === FAVORITES_PAGE) return !!file.favorite;
    if (activeGroup === INBOX_PAGE) return !gid;
    return activeGroup === gid;
  }

  // 把某下标的文件移到分组 gid（''=未分组）：智能页保留卡片，普通分组离开时沿用原飞出动画
  function doMoveAnimated(idx, gid, toastMsg) {
    const f = panelFiles[idx];
    if (!f) return;
    const li = fileItemAt(idx);
    const lf = lastFiles.find((x) => x.path === f.path);
    if (lf) {
      lf.groupId = gid || '';
      lf.groupRank = nextLocalGroupRank(gid || '');
    }
    if (librarySearchActive()) {
      pendingDeleteIndex = -1;
      rebuildFileIndex();
      renderDots();
      renderPanel({ searchUpdate: true });
      if (toastMsg) showToast(toastMsg);
      fetch('/api/file-set-group', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: f.path, group: gid }),
      }).then((r) => { if (!r.ok) refresh(); }).catch(() => refresh());
      return;
    }
    const remainsVisible = staysInActiveView(f, gid || '');
    pendingDeleteIndex = -1;
    if (!remainsVisible) animateOut(li);
    rebuildFileIndex();
    panelFiles = filesOf(activeGroup);
    renderDots();
    if (toastMsg) showToast(toastMsg);
    fetch('/api/file-set-group', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: f.path, group: gid }),
    }).then((r) => { if (!r.ok) refresh(); }).catch(() => refresh());
    selectedIndex = Math.min(idx, panelFiles.length - 1);
    if (remainsVisible || windowedFiles) renderPanel({ animateMoves: true });
    else refreshSelectionHighlight();
    if (!remainsVisible && panelFiles.length === 0) {
      setTimeout(() => { if (panelFiles.length === 0) renderPanel(); }, 280);
    }
  }

  // 3d：把选中文件移到第 n 个自定义分组（n 从 1 起）
  function moveSelectedToIndex(n) {
    const f = panelFiles[selectedIndex];
    if (!f) { showToast('先用 ↑↓ 选中一个画布'); return; }
    if (n > lastGroups.length) { showToast('没有第 ' + n + ' 个分组'); return; }
    const g = lastGroups[n - 1];
    if ((f.groupId || '') === g.id) { showToast('已经在「' + g.name + '」'); return; }
    doMoveAnimated(selectedIndex, g.id, '已移到「' + g.name + '」');
  }

  // 3c-2：组内手动排序——把选中文件上移(-1)/下移(+1)一位
  function reorderSelected(dir) {
    if (selectedIndex < 0) return;
    if (librarySearchActive()) {
      showToast(englishUI() ? 'Clear search before reordering' : '清除搜索后再调整顺序');
      return;
    }
    if (activeGroup === '') { showToast('「最近」按打开时间自动排序'); return; }
    const j = selectedIndex + dir;
    if (j < 0 || j >= panelFiles.length) return;
    const tmp = panelFiles[selectedIndex];
    panelFiles[selectedIndex] = panelFiles[j];
    panelFiles[j] = tmp;
    selectedIndex = j;
    syncPanelRanks();
    renderPanel({ animateMoves: true }); // 重建后用 FLIP 让卡片滑到新顺序
    refreshSelectionHighlight();
    fetch('/api/reorder-files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: panelFiles.map((f) => f.path), view: activeGroup }),
    }).then((response) => { if (!response.ok) refresh(); }).catch(() => refresh());
  }

  // 3c-2 拖拽版：把 srcPath 拖到 targetPath 的前(before=true)/后，组内调序
  function reorderByDrag(srcPath, targetPath, before) {
    if (librarySearchActive()) {
      showToast(englishUI() ? 'Clear search before reordering' : '清除搜索后再调整顺序');
      return;
    }
    if (activeGroup === '') { showToast('「最近」按打开时间自动排序'); return; }
    const srcIdx = panelFiles.findIndex((x) => x.path === srcPath);
    if (srcIdx < 0 || srcPath === targetPath) return;
    const src = panelFiles.splice(srcIdx, 1)[0];
    let tIdx = panelFiles.findIndex((x) => x.path === targetPath);
    if (tIdx < 0) { panelFiles.splice(srcIdx, 0, src); return; }   // 目标没了→还原
    const insertAt = before ? tIdx : tIdx + 1;
    panelFiles.splice(insertAt, 0, src);
    selectedIndex = insertAt;
    syncPanelRanks();
    renderPanel({ animateMoves: true }); // 重建后用 FLIP 让卡片滑到新顺序
    refreshSelectionHighlight();
    fetch('/api/reorder-files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: panelFiles.map((f) => f.path), view: activeGroup }),
    }).then((response) => { if (!response.ok) refresh(); }).catch(() => refresh());
  }

  // 清掉右栏所有拖拽插入指示线
  function clearDropIndicators() {
    fileList.querySelectorAll('.drop-before, .drop-after')
      .forEach((el) => el.classList.remove('drop-before', 'drop-after'));
  }

  // 收藏页与分组页各自维护 rank，不再通过重排全局数组相互干扰。
  function syncPanelRanks() {
    const field = activeGroup === FAVORITES_PAGE ? 'favoriteRank' : 'groupRank';
    panelFiles.forEach((file, index) => { file[field] = index * 1024; });
  }

  // 3d：把选中文件移回“未分组”
  function moveSelectedToInbox() {
    const f = panelFiles[selectedIndex];
    if (!f) { showToast('先用 ↑↓ 选中一个画布'); return; }
    const inInbox = !f.groupId || !validIds().has(f.groupId);
    if (inInbox) { showToast('已经在「未分组」'); return; }
    doMoveAnimated(selectedIndex, '', '已移到「未分组」');
  }

  async function activateFileItem(f, li) {
    if (!f) return;
    if (f.exists !== false && !fileStatsCache.has(f.path)) {
      await requestFileStats([f.path], fileStatsRequestSeq);
    }
    if (f.exists !== false) { gotoEditor(f.path, li); return; }
    const ok = window.confirm(englishUI()
      ? 'This file was moved or deleted:\n' + f.path + '\n\nRemove it from the list?'
      : '这个文件已被移动或删除：\n' + f.path + '\n\n要从列表移除吗？');
    if (ok) removeRecent(f.path);
  }

  // ── 单个文件项 ────────────────────────────────
  function buildFileItem(f) {
    const li = document.createElement('li');
    li.className = 'recent-item';
    li.dataset.path = f.path;
    li.tabIndex = 0;
    const currentFile = () => lastFiles.find((item) => item.path === li.dataset.path) || f;

    const title = document.createElement('div');
    title.className = 'recent-item-title';
    const titleText = document.createElement('span');
    titleText.className = 'recent-item-name';
    titleText.textContent = f.title || '(未命名)';
    if (f.title) titleText.setAttribute('data-user-content', '');
    title.appendChild(titleText);

    const meta = document.createElement('div');
    meta.className = 'recent-item-meta';
    const when = document.createElement('span');
    when.className = 'recent-item-when';
    when.textContent = formatRelTime(f.lastOpenedAt);
    meta.appendChild(when);
    // 取代原路径行：节点个数 · 文件大小（缺数据时自动省略）
    const statsText = formatFileStats(f);
    if (statsText) {
      const stats = document.createElement('span');
      stats.className = 'recent-item-stats';
      stats.textContent = statsText;
      meta.appendChild(stats);
    }
    const durationText = formatCanvasActivity(f.canvasActivitySec);
    if (durationText) {
      const duration = document.createElement('span');
      duration.className = 'recent-item-duration';
      duration.textContent = durationText;
      meta.appendChild(duration);
    }
    const favorite = document.createElement('button');
    favorite.type = 'button';
    favorite.className = 'recent-favorite';
    favorite.classList.toggle('active', !!f.favorite);
    favorite.setAttribute('aria-label', f.favorite ? '取消收藏' : '收藏');
    const favoriteIcon = document.createElement('span');
    favoriteIcon.className = 'recent-favorite-icon';
    favoriteIcon.setAttribute('aria-hidden', 'true');
    favoriteIcon.textContent = f.favorite ? '★' : '☆';
    const favoriteSparkles = document.createElement('span');
    favoriteSparkles.className = 'recent-favorite-sparkles';
    favoriteSparkles.setAttribute('aria-hidden', 'true');
    favoriteSparkles.innerHTML = '<i></i><i></i><i></i>';
    const favoriteTooltip = document.createElement('span');
    favoriteTooltip.className = 'recent-favorite-tooltip';
    favoriteTooltip.textContent = f.favorite ? '取消收藏' : '收藏';
    favorite.append(favoriteIcon, favoriteSparkles, favoriteTooltip);
    favorite.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFavorite(currentFile(), li);
    });
    favorite.addEventListener('keydown', (e) => e.stopPropagation());
    li.append(title, meta, favorite);

    const activate = () => activateFileItem(currentFile(), li);

    li.addEventListener('click', activate);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
    li.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      cancelPendingDelete();
      const file = currentFile();
      const index = panelFiles.findIndex((item) => item.path === file.path);
      if (index >= 0) {
        selectedIndex = index;
        refreshSelectionHighlight();
      }
      openFileMenu(e.clientX, e.clientY, file, li);
    });

    // 3c：拖拽到左栏某个分组 → 移动；文件状态由懒加载统计动态更新。
    li.addEventListener('dragstart', (e) => {
      const file = currentFile();
      if (file.exists === false) { e.preventDefault(); return; }
      draggingPath = file.path;
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', file.path); } catch (err) {}
      li.classList.add('dragging');
      closeContextMenu();
    });
    li.addEventListener('dragend', () => {
      draggingPath = null;
      li.classList.remove('dragging');
      dots.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
      clearDropIndicators();
    });
    // 3c-2 拖拽排序：拖到另一文件的上半/下半 → 插到它前/后（“最近”除外）。
    li.addEventListener('dragover', (e) => {
      const targetPath = li.dataset.path;
      if (librarySearchActive() || activeGroup === '' || !draggingPath || draggingPath === targetPath) return;
      if (panelFiles.findIndex((x) => x.path === draggingPath) < 0) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const rect = li.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      li.classList.toggle('drop-before', before);
      li.classList.toggle('drop-after', !before);
    });
    li.addEventListener('dragleave', () => {
      li.classList.remove('drop-before', 'drop-after');
    });
    li.addEventListener('drop', (e) => {
      const targetPath = li.dataset.path;
      if (librarySearchActive() || activeGroup === '' || !draggingPath || draggingPath === targetPath) return;
      e.preventDefault();
      e.stopPropagation();
      const before = li.classList.contains('drop-before');
      li.classList.remove('drop-before', 'drop-after');
      const src = draggingPath;
      draggingPath = null;
      reorderByDrag(src, targetPath, before);
    });
    updateFileItemStats(li, f);
    return li;
  }

  function toggleFavorite(f, li) {
    const next = !f.favorite;
    f.favorite = next;
    if (next) {
      const ranks = lastFiles.filter((item) => item.favorite && item !== f)
        .map((item) => rankOf(item, 'favoriteRank'));
      f.favoriteRank = (ranks.length ? Math.min(...ranks) : 0) - 1024;
    } else {
      delete f.favorite;
      delete f.favoriteRank;
    }
    const button = li && li.querySelector('.recent-favorite');
    if (button) {
      const icon = button.querySelector('.recent-favorite-icon');
      const tooltip = button.querySelector('.recent-favorite-tooltip');
      button.classList.toggle('active', next);
      button.classList.remove('favorite-just-on', 'favorite-just-off');
      void button.offsetWidth;
      button.classList.add(next ? 'favorite-just-on' : 'favorite-just-off');
      button.setAttribute('aria-label', next ? '取消收藏' : '收藏');
      if (icon) icon.textContent = next ? '★' : '☆';
      if (tooltip) tooltip.textContent = next ? '取消收藏' : '收藏';
      window.setTimeout(() => {
        button.classList.remove('favorite-just-on', 'favorite-just-off');
      }, 620);
    }
    showToast(next ? '已收藏' : '已取消收藏');
    if (librarySearchActive()) {
      rebuildFileIndex();
      renderDots();
      renderPanel({ searchUpdate: true });
    } else if (activeGroup === FAVORITES_PAGE && !next) {
      const idx = panelFiles.findIndex((x) => x.path === f.path);
      if (idx >= 0) panelFiles.splice(idx, 1);
      animateOut(li);
      rebuildFileIndex();
      panelFiles = filesOf(activeGroup);
      renderDots();
      selectedIndex = Math.min(selectedIndex, panelFiles.length - 1);
      if (windowedFiles) renderPanel();
      refreshSelectionHighlight();
      if (panelFiles.length === 0) {
        setTimeout(() => { if (panelFiles.length === 0) renderPanel(); }, 280);
      }
    } else {
      rebuildFileIndex();
      renderDots();
    }
    fetch('/api/favorite-toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: f.path, favorite: next }),
    }).then((r) => { if (!r.ok) refresh(); }).catch(() => refresh());
  }

  // ── 行内重命名（文件）─────────────────────────
  function startRename(li, f) {
    if (li.dataset.renaming === '1') return;
    li.dataset.renaming = '1';
    const titleEl = li.querySelector('.recent-item-title');
    if (!titleEl) return;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'recent-rename-input';
    input.value = f.title || '';
    input.spellcheck = false;
    titleEl.style.display = 'none';
    li.insertBefore(input, titleEl);
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('mousedown', (e) => e.stopPropagation());
    input.focus();
    input.select();

    let settled = false;
    const commit = async () => {
      if (settled) return;
      settled = true;
      const newName = input.value.trim();
      if (!newName || newName === (f.title || '')) { refresh(); return; }
      try {
        const resp = await fetch('/api/rename', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: f.path, newName }),
        });
        const json = await resp.json();
        if (!resp.ok) showStartNotice(json.error || '重命名失败');
      } catch (err) {
        showStartNotice('重命名失败：' + err.message);
      }
      refresh();
    };
    const cancel = () => { if (settled) return; settled = true; refresh(); };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    });
    input.addEventListener('blur', commit);
  }

  // ── 分组 / 文件操作 ───────────────────────────
  // 拖拽 / 右键"移动到" 共用。若文件正显示在右栏（且目标不是当前组）→ 走飞出动画；
  // 否则静默调接口 + 刷新。
  // ── 外部拖入 .canvas 文件 → 复制导入到分组（和拖图片进编辑器同构：读字节上传）──
  function dtHasFiles(dt) {
    if (!dt) return false;
    if (dt.files && dt.files.length) return true;
    return [...(dt.types || [])].indexOf('Files') >= 0;
  }
  function canvasFilesFrom(dt) {
    if (!dt || !dt.files) return [];
    return [...dt.files].filter((f) => /\.canvas$/i.test(f.name || ''));
  }

  async function importOneCanvas(file, gid) {
    let text;
    try { text = await file.text(); }
    catch (e) { showToast('读取「' + file.name + '」失败'); return null; }
    let ok = true;
    try { const j = JSON.parse(text); if (!j || !Array.isArray(j.nodes)) ok = false; }
    catch (e) { ok = false; }
    if (!ok) { showToast('「' + file.name + '」不是有效的画布文件'); return null; }
    try {
      const resp = await fetch('/api/import-canvas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: file.name, content: text, group: gid || '' }),
      });
      const json = await resp.json();
      if (!resp.ok) { showToast((json && json.error) || '导入失败'); return null; }
      return json;   // {path, title, group, hasAssets}
    } catch (e) { showToast('导入失败：' + e.message); return null; }
  }

  async function importCanvasFiles(fileListLike, gid) {
    const navigationVersion = navigation.getState().version;
    const list = [...(fileListLike || [])].filter((f) => /\.canvas$/i.test(f.name || ''));
    if (!list.length) { showToast('只能拖入 .canvas 画布文件'); return; }
    let lastPath = null, count = 0, assetsWarned = false;
    for (const file of list) {
      const res = await importOneCanvas(file, gid);
      if (res) { lastPath = res.path; count += 1; if (res.hasAssets) assetsWarned = true; }
    }
    if (!count) return;
    flashImportPaths.add(lastPath);
    await refresh();
    if (gid && navigation.isCurrent(navigationVersion)) navigateTo(gid);
    if (assetsWarned) {
      showToast(count > 1 ? ('已导入 ' + count + ' 个画布（附件/图片未一起带入）')
        : '已导入（图片/附件未一起带入）');
    } else {
      showToast(count > 1 ? ('已导入 ' + count + ' 个画布到「' + (nameOf(gid) || '最近') + '」')
        : '已导入到「' + (nameOf(gid) || '最近') + '」');
    }
  }

  function groupDestinationName(gid) {
    return gid ? nameOf(gid) : nameOf(INBOX_PAGE);
  }

  function targetGroupForActivePage() {
    return validIds().has(activeGroup) ? activeGroup : '';
  }

  function moveFileToGroup(path, gid) {
    const idx = panelFiles.findIndex((x) => x.path === path);
    const file = idx >= 0 ? panelFiles[idx] : lastFiles.find((item) => item.path === path);
    if (file && (file.groupId || '') === (gid || '')) {
      showToast('已经在「' + groupDestinationName(gid) + '」');
      return;
    }
    if (idx >= 0) {
      doMoveAnimated(idx, gid, '已移到「' + groupDestinationName(gid) + '」');
      return;
    }
    fetch('/api/file-set-group', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, group: gid }),
    }).then(() => refresh()).catch((err) => console.warn('[画布] 移动失败', err));
  }

  async function deleteGroup(group) {
    const ok = window.confirm(englishUI()
      ? 'Delete the group “' + group.name + '”?\nIts canvases will become ungrouped; the canvas files themselves will not be deleted.'
      : '删除分组「' + group.name + '」？\n组里的画布会移到「未分组」（画布文件本身不会删）。');
    if (!ok) return;
    try {
      await fetch('/api/group-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: group.id }),
      });
      if (navigation.getState().desired.view === 'library'
          && navigation.getState().desired.groupId === group.id) navigateTo(INBOX_PAGE);
      else if (activeGroup === group.id) { activeGroup = INBOX_PAGE; saveActive(); }
      await refresh();
    } catch (err) { console.warn('[画布] 删除分组失败', err); }
  }

  async function createGroup(name) {
    const n = (name || '').trim();
    if (!n) return;
    const navigationVersion = navigation.getState().version;
    try {
      const resp = await fetch('/api/group-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: n }),
      });
      const json = await resp.json();
      if (!resp.ok) { alert(json.error || '新建分组失败'); return; }
      await refresh();
      if (json.id && navigation.isCurrent(navigationVersion)) navigateTo(json.id);
    } catch (err) { alert('新建分组失败：' + err.message); }
  }

  async function removeRecent(path) {
    try {
      await fetch('/api/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      });
      await refresh();
    } catch (err) { console.warn('[画布] 移除失败', err); }
  }

  function recentSyncResultMessage(result) {
    const added = Number(result && result.addedCount) || 0;
    const removed = Number(result && result.removedCount) || 0;
    const skipped = Number(result && result.skippedInvalidCount) || 0;
    const remaining = Number(result && result.remainingMissingCount) || 0;
    if (!added && !removed && !skipped && !remaining) {
      return englishUI() ? 'Canvas library is already up to date' : '画布库已是最新';
    }
    const parts = englishUI()
      ? [
        added ? ('Added ' + added) : '',
        removed ? ('removed ' + removed + ' missing') : '',
        skipped ? ('skipped ' + skipped + ' invalid') : '',
        remaining ? (remaining + ' newly missing left unchanged') : '',
      ]
      : [
        added ? ('新增 ' + added + ' 张') : '',
        removed ? ('移除 ' + removed + ' 个失效项') : '',
        skipped ? ('跳过 ' + skipped + ' 个异常文件') : '',
        remaining ? ('另有 ' + remaining + ' 个新失效项未清理') : '',
      ];
    return parts.filter(Boolean).join(' · ');
  }

  async function requestRecentSync(confirmRemoveIds) {
    const body = Array.isArray(confirmRemoveIds) ? { confirmRemoveIds } : {};
    const response = await fetch('/api/recent-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let json = {};
    try { json = await response.json(); } catch (err) {}
    if (!response.ok) throw new Error(json.error || (englishUI() ? 'Scan failed' : '扫描失败'));
    return json;
  }

  if (recentSyncButton) {
    recentSyncButton.addEventListener('click', async () => {
      if (recentSyncButton.disabled) return;
      recentSyncButton.disabled = true;
      recentSyncButton.classList.add('is-refreshing');
      recentSyncButton.setAttribute('aria-busy', 'true');
      try {
        let result = await requestRecentSync();
        if (result.needsConfirmation) {
          const added = Number(result.pendingAddedCount) || 0;
          const removed = Number(result.pendingRemovedCount) || 0;
          const skipped = Number(result.skippedInvalidCount) || 0;
          const message = englishUI()
            ? ('Found ' + added + ' new canvas(es) and ' + removed + ' missing list item(s).'
              + (skipped ? (' ' + skipped + ' invalid file(s) will be skipped.') : '')
              + '\n\nRemove the missing items from the list and continue? No canvas files will be deleted.')
            : ('发现 ' + added + ' 张新画布和 ' + removed + ' 个失效登记。'
              + (skipped ? ('另有 ' + skipped + ' 个异常文件会被跳过。') : '')
              + '\n\n是否从列表移除失效登记并继续？不会删除任何画布文件。');
          if (!window.confirm(message)) return;
          result = await requestRecentSync(result.removeIds || []);
        }
        (result.addedPaths || []).forEach((path) => {
          if (path) flashImportPaths.add(path);
        });
        await refresh();
        showToast(recentSyncResultMessage(result));
      } catch (err) {
        showToast((englishUI() ? 'Scan failed: ' : '扫描失败：') + err.message);
      } finally {
        recentSyncButton.disabled = false;
        recentSyncButton.classList.remove('is-refreshing');
        recentSyncButton.removeAttribute('aria-busy');
      }
    });
  }

  if (librarySearchInput) {
    librarySearchInput.addEventListener('input', (event) => {
      if (event.isComposing) return;
      scheduleLibrarySearchInput();
    });
    librarySearchInput.addEventListener('compositionend', scheduleLibrarySearchInput);
    librarySearchInput.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const next = event.key === 'ArrowDown'
          ? (selectedIndex < 0 ? 0 : selectedIndex + 1)
          : (selectedIndex < 0 ? panelFiles.length - 1 : selectedIndex - 1);
        setSelected(next);
        const item = fileItemAt(selectedIndex);
        if (item) item.focus();
      } else if (event.key === 'Enter') {
        const index = selectedIndex >= 0 ? selectedIndex : 0;
        const file = panelFiles[index];
        const item = fileItemAt(index);
        if (file) {
          event.preventDefault();
          activateFileItem(file, item);
        }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        if (librarySearchInput.value) clearLibrarySearch();
        else librarySearchInput.blur();
      }
    });
  }

  if (librarySearchClear) {
    librarySearchClear.addEventListener('click', (event) => {
      event.preventDefault();
      clearLibrarySearch();
    });
  }

  if (librarySearchScope) {
    librarySearchScope.querySelectorAll('[data-search-scope]').forEach((button) => {
      button.addEventListener('click', () => {
        const next = button.dataset.searchScope === 'all' ? 'all' : 'current';
        if (next === librarySearchMode) return;
        librarySearchMode = next;
        renderPanel({ searchUpdate: true });
      });
    });
  }

  document.addEventListener('relatum:languagechange', () => {
    if (librarySearchActive()) renderPanel({ searchUpdate: true, noMotion: true });
    else syncLibrarySearchChrome(panelFiles.length);
  });

  async function trashCanvas(f, li, armNext) {
    if (!f || !f.path || trashingPaths.has(f.path)) return false;
    trashingPaths.add(f.path);
    try {
      const resp = await fetch('/api/trash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: f.path }),
      });
      let json = {};
      try { json = await resp.json(); } catch (err) {}
      if (!resp.ok) throw new Error(json.error || '移到回收站失败');

      const idx = panelFiles.findIndex((item) => item.path === f.path);
      const currentLi = Array.from(activeItems()).find((item) => item.dataset.path === f.path) || li;
      lastFiles = lastFiles.filter((item) => item.path !== f.path);
      if (librarySearchActive()) {
        rebuildFileIndex();
        renderDots();
        renderPanel({ searchUpdate: true });
        showToast(json.missing ? '文件已不存在，已从列表移除' : '已移到回收站');
        selectedIndex = Math.min(idx, panelFiles.length - 1);
        refreshSelectionHighlight();
        if (armNext && selectedIndex >= 0) {
          pendingDeleteIndex = selectedIndex;
          const next = fileItemAt(selectedIndex);
          if (next) next.classList.add('pending-delete');
        }
        return true;
      }
      if (idx >= 0) panelFiles.splice(idx, 1);
      animateOut(currentLi);
      if (windowedFiles) renderPanel();
      renderDots();
      showToast(json.missing ? '文件已不存在，已从列表移除' : '已移到回收站');

      if (idx >= 0) selectedIndex = Math.min(idx, panelFiles.length - 1);
      else if (selectedIndex >= panelFiles.length) selectedIndex = panelFiles.length - 1;
      refreshSelectionHighlight();
      if (armNext && selectedIndex >= 0) {
        pendingDeleteIndex = selectedIndex;
        const next = fileItemAt(selectedIndex);
        if (next) next.classList.add('pending-delete');
      } else if (panelFiles.length === 0) {
        setTimeout(() => { if (panelFiles.length === 0) renderPanel(); }, 280);
      }
      return true;
    } catch (err) {
      showToast(err && err.message ? err.message : '移到回收站失败');
      await refresh();
      return false;
    } finally {
      trashingPaths.delete(f.path);
    }
  }

  function revealPath(path) {
    fetch('/api/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).catch((err) => console.warn('[画布] 打开资源管理器失败', err));
  }

  // ── 右键菜单（动态构建）───────────────────────
  function clearMenu() { ctxMenu.innerHTML = ''; }
  function addMenuItem(label, fn, danger) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (danger) b.className = 'ctx-danger';
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      closeContextMenu();
      fn();
    });
    ctxMenu.appendChild(b);
    return b;
  }
  function addMenuLabel(text) {
    const d = document.createElement('div');
    d.className = 'ctx-label';
    d.textContent = text;
    ctxMenu.appendChild(d);
  }
  function addMenuSep() {
    const d = document.createElement('div');
    d.className = 'ctx-sep';
    ctxMenu.appendChild(d);
  }
  function showMenuAt(x, y) {
    ctxMenu.hidden = false;
    ctxMenu.style.left = '0px';
    ctxMenu.style.top = '0px';
    const rect = ctxMenu.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 8;
    const maxY = window.innerHeight - rect.height - 8;
    ctxMenu.style.left = Math.max(8, Math.min(x, maxX)) + 'px';
    ctxMenu.style.top = Math.max(8, Math.min(y, maxY)) + 'px';
  }
  function closeContextMenu() {
    ctxMenu.hidden = true;
    clearMenu();
  }

  function openFileMenu(x, y, f, li) {
    clearMenu();
    addMenuItem(f.favorite ? '取消收藏' : '收藏', () => toggleFavorite(f, li));
    addMenuSep();
    addMenuItem('重命名', () => startRename(li, f));
    addMenuItem('在文件资源管理器打开', () => revealPath(f.path));
    addMenuItem('从列表移除', () => removeRecent(f.path));
    addMenuSep();
    addMenuLabel('移动到');
    const cur = f.groupId || '';
    if (cur !== '') addMenuItem('未分组', () => moveFileToGroup(f.path, ''));
    lastGroups.forEach((g) => {
      if (g.id !== cur) {
        const groupItem = addMenuItem(g.name, () => moveFileToGroup(f.path, g.id));
        groupItem.setAttribute('data-user-content', '');
      }
    });
    if (lastGroups.length === 0) {
      const d = document.createElement('div');
      d.className = 'ctx-hint';
      d.textContent = '（还没有分组，先在左栏新建一个）';
      ctxMenu.appendChild(d);
    }
    addMenuSep();
    addMenuItem('移到回收站', () => trashCanvas(f, li, false), true);
    showMenuAt(x, y);
  }

  function openGroupMenu(x, y, group, anchorEl) {
    clearMenu();
    addMenuItem('重命名分组', () => floatingInput({
      value: group.name,
      placeholder: '分组名称',
      anchor: anchorEl,
      onCommit: (name) => commitGroupRename(group, name),
    }));
    const orderedGroups = pageLayout.items('canvas').filter(item => item.groupId !== undefined);
    const index = orderedGroups.findIndex((item) => item.groupId === group.id);
    if (index > 0) addMenuItem('向上移动', () => moveGroupBy(group.id, -1));
    if (index >= 0 && index < orderedGroups.length - 1) {
      addMenuItem('向下移动', () => moveGroupBy(group.id, 1));
    }
    addMenuItem('删除分组', () => deleteGroup(group), true);
    showMenuAt(x, y);
  }

  async function moveGroupBy(groupId, delta) {
    const previous = pageLayout.layout('canvas');
    const visibleIds = pageLayout.items('canvas').filter(item => item.groupId !== undefined).map(item => item.id);
    const index = visibleIds.indexOf('group:' + groupId);
    const next = index + delta;
    if (index < 0 || next < 0 || next >= visibleIds.length) return;
    [visibleIds[index], visibleIds[next]] = [visibleIds[next], visibleIds[index]];
    const visibleSet = new Set(visibleIds);
    let cursor = 0;
    const order = previous.order.map(id => visibleSet.has(id) ? visibleIds[cursor++] : id);
    const ids = order.filter(id => id.startsWith('group:'));
    if (!await pageLayout.apply('canvas', { ...previous, order })) return;
    try {
      const response = await fetch('/api/groups-reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: ids.map(id => id.slice(6)) }),
      });
      if (!response.ok) throw new Error('Group reorder failed');
      const byId = new Map(lastGroups.map(group => [group.id, group]));
      const orderedIds = new Set(ids.map(id => id.slice(6)));
      lastGroups = ids.map(id => byId.get(id.slice(6))).filter(Boolean).concat(lastGroups.filter(group => !orderedIds.has(group.id)));
      pageLayout.setGroups(lastGroups);
    } catch (err) {
      // Do not roll back a newer order submitted while this request was pending.
      if (JSON.stringify(pageLayout.layout('canvas')) === JSON.stringify({ ...previous, order })) await pageLayout.apply('canvas', previous);
      await refresh();
    }
  }

  document.addEventListener('click', closeContextMenu);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeContextMenu();
  });
  window.addEventListener('blur', closeContextMenu);
  ctxMenu.addEventListener('click', (e) => e.stopPropagation());

  document.addEventListener('keydown', (e) => {
    if (workspaceRuntime.current !== 'canvas' || main.dataset.state !== 'recent' || !librarySearchInput || !librarySearchEnabled) return;
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'f') return;
    e.preventDefault();
    librarySearchInput.focus();
    librarySearchInput.select();
  });

  // ── 3d：键盘归类（↑↓ 选中、数字键移动、Enter 打开）──
  document.addEventListener('keydown', (e) => {
    if (workspaceRuntime.current !== 'canvas' || main.dataset.state !== 'recent') return;
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (startNotice && !startNotice.hidden) return;           // 提示层显示时暂停底层快捷键
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (!ctxMenu.hidden) return;                             // 菜单开着不抢键
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'ArrowDown' && e.shiftKey) {
      e.preventDefault();
      reorderSelected(1);
    } else if (e.key === 'ArrowUp' && e.shiftKey) {
      e.preventDefault();
      reorderSelected(-1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected(selectedIndex < 0 ? 0 : selectedIndex + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected(selectedIndex < 0 ? 0 : selectedIndex - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      // 已在待删态且还是同一项 → 确认删除；否则进入待删态
      if (pendingDeleteIndex === selectedIndex && selectedIndex >= 0) confirmDelete();
      else { cancelPendingDelete(); enterPendingDelete(); }
    } else if (e.key === 'ArrowLeft' || e.key === 'Escape') {
      cancelPendingDelete();
    } else if (e.key === 'Enter') {
      cancelPendingDelete();
      const f = panelFiles[selectedIndex];
      if (f) {
        e.preventDefault();
        activateFileItem(f, fileItemAt(selectedIndex));
      }
    } else if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      cancelPendingDelete();
      moveSelectedToIndex(parseInt(e.key, 10));
    } else if (e.key === '0' || e.key === 'Backspace') {
      e.preventDefault();
      cancelPendingDelete();
      moveSelectedToInbox();
    }
  });

  // ── 顶层按钮 ───────────────────────────────────
  document.querySelectorAll('[data-action="new"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const resp = await fetch('/api/new', { method: 'POST' });
        const json = await resp.json();
        if (resp.ok && json.path) {
          // 在某个自定义分组页新建 → 把新画布直接归入当前分组；收藏页/最近页仍留在「最近」
          // （与拖入导入同一约定，见 drop 处理处）。归类失败不阻断进入画布，大不了留在「最近」。
          const gid = targetGroupForActivePage();
          if (gid) {
            try {
              await fetch('/api/file-set-group', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: json.path, group: gid }),
              });
            } catch (e) { console.warn('[画布] 新建画布归类失败', e); }
          }
          gotoEditor(json.path, null, true);   // 新建 = fresh
        } else {
          alert(json.error || '新建失败');
        }
      } catch (err) {
        alert('新建失败：' + err.message);
      } finally {
        btn.disabled = false;
      }
    });
  });

  document.querySelectorAll('[data-action="import-canvas-file"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const resp = await fetch('/api/import-canvas-file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ group: targetGroupForActivePage() }),
        });
        const json = await resp.json();
        if (json.cancelled) return;
        if (resp.ok && json.path) {
          if (json.missingAssetCount > 0) {
            window.alert(englishUI()
              ? ('The canvas was imported, but ' + json.missingAssetCount
                + ' referenced asset(s) are missing. Ask the sender for the matching .assets folder.')
              : ('画布已导入，但有 ' + json.missingAssetCount
                + ' 个引用素材缺失。请让发送方一并提供同名 .assets 文件夹。'));
          }
          gotoEditor(json.path);
        } else {
          window.alert(json.error || '导入失败');
        }
      } catch (err) {
        window.alert('导入失败：' + err.message);
      } finally {
        btn.disabled = false;
      }
    });
  });

  document.querySelectorAll('[data-action="import-canvas-folder"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const navigationVersion = navigation.getState().version;
      try {
        const resp = await fetch('/api/import-canvas-folder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ group: targetGroupForActivePage() }),
        });
        const json = await resp.json();
        if (json.cancelled) return;
        if (!resp.ok || !json.ok) {
          window.alert(json.error || '导入失败');
          return;
        }
        (json.items || []).forEach((item) => {
          if (item && item.path) flashImportPaths.add(item.path);
        });
        await refresh();
        if (activeGroup === FAVORITES_PAGE && navigation.isCurrent(navigationVersion)) navigateTo('');
        const renamed = Number(json.renamedCount) || 0;
        const assets = Number(json.assetCount) || 0;
        showToast(englishUI()
          ? ('Imported ' + json.count + ' canvases'
            + (assets ? (' with ' + assets + ' asset files') : '')
            + (renamed ? ('; renamed ' + renamed + ' conflicts') : ''))
          : ('已导入 ' + json.count + ' 张画布'
            + (assets ? ('、' + assets + ' 个素材文件') : '')
            + (renamed ? ('，' + renamed + ' 张因同名已改名') : '')));
      } catch (err) {
        window.alert('导入失败：' + err.message);
      } finally {
        btn.disabled = false;
      }
    });
  });

  document.querySelectorAll('[data-action="import-md"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const resp = await fetch('/api/import-markdown', { method: 'POST' });
        const json = await resp.json();
        if (json.cancelled) return;
        if (resp.ok && json.path) {
          window.alert(
            '导入完成：' + json.nodes + ' 个节点，'
            + json.edges + ' 条连线\n\n新画布：' + json.title,
          );
          gotoEditor(json.path);
        } else {
          window.alert(json.error || '导入失败');
        }
      } catch (err) {
        window.alert('导入失败：' + err.message);
      } finally {
        btn.disabled = false;
      }
    });
  });

  document.querySelectorAll('[data-action="study-view"]').forEach((btn) => {
    const supportsArchiveHold = btn.classList.contains('study-spine-tab');
    const HOLD_MS = 700;
    let holdTimer = null;
    let holdFired = false;
    let startX = 0;
    let startY = 0;
    function cancelHold() {
      clearTimeout(holdTimer);
      holdTimer = null;
      btn.classList.remove('holding');
    }
    function fireArchive() {
      cancelHold();
      holdFired = true;
      btn.classList.add('archived-flash');
      setTimeout(() => btn.classList.remove('archived-flash'), 480);
      if (window.StudyView && typeof window.StudyView.archiveDone === 'function') {
        window.StudyView.archiveDone();
      }
    }
    if (supportsArchiveHold) {
      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        holdFired = false;
        startX = e.clientX;
        startY = e.clientY;
        btn.classList.add('holding');
        clearTimeout(holdTimer);
        holdTimer = setTimeout(fireArchive, HOLD_MS);
      });
      btn.addEventListener('pointermove', (e) => {
        if (holdTimer && Math.hypot(e.clientX - startX, e.clientY - startY) > 8) cancelHold();
      });
      btn.addEventListener('pointerup', cancelHold);
      btn.addEventListener('pointerleave', cancelHold);
      btn.addEventListener('pointercancel', cancelHold);
    }
    btn.addEventListener('click', (e) => {
      if (holdFired) { e.preventDefault(); e.stopPropagation(); holdFired = false; return; }
      // 已在学习页 → 再点一次「学」在看板/清单两种呈现间切换；否则照常进入学习页
      setStudyActive(true, { action: isView('study') ? 'toggle' : undefined });
    });
  });
  document.querySelectorAll('[data-action="cadence-view"]').forEach((btn) => {
    btn.addEventListener('click', () => { setCadenceActive(true); });
  });
  document.querySelectorAll('[data-action="tree-page-view"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setTreePageActive(true, { action: isView('tree') ? 'reset' : undefined });
    });
  });
  document.querySelectorAll('[data-action="review-view"]').forEach((btn) => {
    btn.addEventListener('click', () => { setReviewActive(true); });
  });


  // 速记归档：把当前页便签里「有名字」的搬进 data/学习归档/<日期>+<N>条速记/，
  // 无名便签随之清空但不归档；归档后刷新活跃页统计。由长按速记图标触发。
  function archiveNotes() {
    if (!window.CanvasNotes || !window.CanvasNotes.archive) return;
    window.CanvasNotes.archive().then((res) => {
      if (!res || res.empty) { showToast(englishUI() ? 'This Quick Notes page is empty' : '当前速记页还是空的'); return; }
      if (window.StudyActivity && window.StudyActivity.reload) window.StudyActivity.reload();
      if (res.count > 0) showToast((englishUI() ? 'Archived ' + res.count + ' quick notes from this page' : '已归档当前页 ' + res.count + ' 条速记') + ' · data/学习归档/' + res.folder);
      else showToast(englishUI() ? 'Cleared this page; empty notes were not archived' : '当前页便签都没写字，已清空（未归档）');
    }).catch((err) => showToast((err && err.message) || '归档失败'));
  }
  document.addEventListener('canvas:notes-error', (event) => {
    if (event.detail && event.detail.message) showToast(event.detail.message);
  });

  document.querySelectorAll('[data-action="notes-view"]').forEach((btn) => {
    // 普通点击 = 进入速记页；长按（蓄力环填满）= 归档当前页。两者靠 holdFired 区分，
    // 长按完成后吞掉随之而来的 click，避免归档同时又跳进速记页。
    const HOLD_MS = 700;
    let holdTimer = null;
    let holdFired = false;
    let startX = 0;
    let startY = 0;
    function cancelHold() {
      clearTimeout(holdTimer);
      holdTimer = null;
      btn.classList.remove('holding');
    }
    function fireArchive() {
      cancelHold();
      holdFired = true;
      btn.classList.add('archived-flash');
      setTimeout(() => btn.classList.remove('archived-flash'), 480);
      archiveNotes();
    }
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      holdFired = false;
      startX = e.clientX;
      startY = e.clientY;
      btn.classList.add('holding');
      clearTimeout(holdTimer);
      holdTimer = setTimeout(fireArchive, HOLD_MS);
    });
    btn.addEventListener('pointermove', (e) => {
      if (holdTimer && Math.hypot(e.clientX - startX, e.clientY - startY) > 8) cancelHold();
    });
    btn.addEventListener('pointerup', cancelHold);
    btn.addEventListener('pointerleave', cancelHold);
    btn.addEventListener('pointercancel', cancelHold);
    btn.addEventListener('click', (e) => {
      if (holdFired) { e.preventDefault(); e.stopPropagation(); holdFired = false; return; }
      setNotesActive(true, { action: isView('notes') ? 'reset' : undefined });
    });
  });



  document.addEventListener('daily:navigate-canvas', async event => {
    if (event.detail?.view && !pageLayout.isVisible('canvas', event.detail.view)) { hiddenPageNotice(); return; }
    if (event.detail?.view === 'cadence' && await workspaceRuntime.set('canvas')) setCadenceActive(true);
  });

  // ── 翻书式翻页 ────────────────────────────────
  // 「页」= [复习, 活跃, 速记, 树状, 学习, 最近, 收藏, ...自定义分组]。
  let wheelAccum = 0;
  let wheelResetTimer = null;
  const prefersReduced = (function () {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  })();

  function pageOrder() {
    if (!features.enabled('canvas.library')) return [];
    return pageLayout.items('canvas').map(item => pageLayout.route(item.id)).filter(route => route.view === 'library').map(route => route.groupId);
  }
  function pageIndexOf(gid) {
    const i = pageOrder().indexOf(gid);
    return i < 0 ? 0 : i;
  }

  // 翻到某页（带整页横滑 + 淡入淡出；方向由页序或 forwardHint 指定）
  function navigateTo(gid, forwardHint, rapidWheel = false) {
    if (!features.enabled('canvas.library')) return;
    if (!pageLayout.isVisible('canvas', pageLayout.routeId({ view: 'library', groupId: gid }))) { hiddenPageNotice(); return; }
    return navigation?.request({ view: 'library', groupId: gid }, { forward: forwardHint, rapidWheel });
  }

  // 相对待选页翻 ±1；首尾停留，不将越界滚轮转为同页命令。
  const pageActivators = {
    review: setReviewActive, cadence: setCadenceActive,
    notes: setNotesActive, tree: setTreePageActive, study: setStudyActive,
  };
  function hiddenPageNotice() { showToast(englishUI() ? 'This page is hidden. Enable it in Settings → Navigation.' : '此页面已隐藏，请在全局设置 → 导航中开启。'); }
  function canvasTarget(value = pageLayout.layout('canvas'), preferred) {
    const id = preferred && pageLayout.routeId(preferred);
    if (id && pageLayout.isVisible('canvas', id, value)) return preferred;
    return pageLayout.route(pageLayout.items('canvas', { value })[0]?.id || 'none');
  }
  pageLayout.configure('canvas', async (next, commit) => {
    if (!initialPageOpened) return commit();
    const state = navigation.getState(), target = canvasTarget(next, state.current);
    if (!navigationVisible()) {
      if (!commit()) return false;
      if (pageLayout.routeId(target) !== pageLayout.routeId(state.current)) { navigation.cancel(); showView('none'); }
      return true;
    }
    if (pageLayout.routeId(target) === pageLayout.routeId(state.current)) return commit();
    pageLayoutChanging = true;
    try {
      document.activeElement?.blur();
      await new Promise(resolve => setTimeout(resolve, 0));
      if (navigationComposing) return false;
      if (await navigationModules[state.current.view]?.()?.beforeLeave?.() === false) return false;
      return await navigation.requestAsync(target, { immediate: true, action: 'layout', pageLayout: next, commitLayout: commit });
    } finally { pageLayoutChanging = false; queueMicrotask(reconcilePageVisibility); }
  });
  let initialPageOpened = false;
  function openInitialPage() {
    if (initialPageOpened || !navigationVisible()) return;
    const requested = features.viewEnabled(initialView) && pageActivators[initialView] ? initialView : '';
    // Group identities are authoritative only after the directory response. In
    // particular, a saved group may not exist in an order-only legacy preference.
    if (features.enabled('canvas.library') && !libraryReadSettled
      && (!requested || !pageLayout.isVisible('canvas', requested))) return;
    const target = canvasTarget(undefined, requested ? { view: requested } : { view: 'library', groupId: activeGroup });
    if (target.view === 'library' && !libraryReadSettled) return;
    initialPageOpened = true;
    if (target.view === 'none') showView('none');
    // Readiness belongs to the same versioned request as the initial route.
    navigation.request(target, { immediate: true });
    if (initialView) {
      try { history.replaceState(null, '', 'index.html'); } catch (e) {}
    }
  }
  function flipBy(delta) {
    const order = pageLayout.items('canvas').map(item => pageLayout.route(item.id));
    if (!order.length) return;
    const { desired, pending } = navigation.getState();
    let current = order.findIndex(item => pageLayout.routeId(item) === pageLayout.routeId(desired));
    if (current < 0) current = 0;
    const next = order[current + delta];
    if (!next) return;
    if (next.view !== 'library') pageActivators[next.view](true);
    else navigateTo(next.groupId, delta > 0, pending || !!libraryNavigationMotion);
  }

  // 两套滚动系统：
  //  · 鼠标在「书页内容区」→ 浏览器原生滚动该组的画布文件（不翻页）
  //  · 鼠标在「左侧书脊附近」→ 滚轮翻页，到首尾停止
  function reconcilePageVisibility() {
    if (pageLayoutChanging || !navigationVisible() || !initialPageOpened) return;
    const state = navigation.getState(), target = canvasTarget(undefined, state.current);
    if (!pageLayout.isVisible('canvas', pageLayout.routeId(state.desired))) navigation.cancel();
    const reveal = !state.pending && target.view !== 'none' && bookView.dataset.viewName === 'none';
    if (reveal || pageLayout.routeId(target) !== pageLayout.routeId(state.current)) navigation.request(target, { immediate: true, action: reveal ? 'refresh' : undefined });
  }
  document.addEventListener('relatum:page-layout', event => { if (event.detail.workspace === 'canvas') { renderDots(); reconcilePageVisibility(); } });
  renderDots();
  spineView = window.RelatumStartSpine.create({
    spine: spineEl, bookView, dots, getTarget: getNavigationTarget,
    getGroupIndex: id => lastGroups.findIndex(group => group.id === id),
    visible: () => navigationVisible() && !bookView.hidden,
  });
  let composingTarget = null;
  document.addEventListener('compositionstart', event => {
    if (workspaceRuntime.current !== 'canvas') return;
    composingTarget = event.target;
    navigationComposing = true;
    navigation.setComposing(true);
    restoreLibraryPageExit();
    restoreNavigationExitPreview(true);
  }, true);
  document.addEventListener('compositionend', event => {
    if (event.target !== composingTarget) return;
    composingTarget = null;
    navigationComposing = false;
    navigation.setComposing(false);
    syncNavigationExitPreview(navigation.getState().desired);
  }, true);
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
    if (!event.matches) return;
    if (libraryNavigationMotion?.exit) libraryNavigationMotion.animation.finish();
    else cancelLibraryNavigationMotion();
    if (!navigationExitPreview) return;
    const preview = navigationExitPreview;
    if (preview.recovering) restoreNavigationExitPreview(true);
    else { preview.animation.finish(); preview.finish(); }
  });
  spineEl?.addEventListener('pointerdown', event => {
    if (composingTarget && event.target.closest('button')) event.preventDefault();
  });
  function syncNavigationVisibility() {
    if (navigationVisible()) {
      navigation.resume();
      openInitialPage();
      reconcilePageVisibility();
    } else {
      navigation.cancel();
      cancelNavigationPageMotion();
      restoreNavigationExitPreview(true);
      composingTarget = null;
      navigationComposing = false;
      navigation.setComposing(false);
      clearTimeout(wheelResetTimer);
      wheelResetTimer = null;
      wheelAccum = 0;
      clearTimeout(startViewTransitionTimer);
      startViewTransitionTimer = 0;
      startViewMotionVersion++;
      bookView.classList.remove('view-switching', 'view-forward', 'view-back');
      clearStartViewMotion();
      finalizeDeferredStartViewExitMotion();
    }
  }
  document.addEventListener('relatum:start-workspacechange', syncNavigationVisibility);
  document.addEventListener('visibilitychange', syncNavigationVisibility);
  window.addEventListener('canvasdesktop:visibility', syncNavigationVisibility);
  window.addEventListener('pagehide', () => { startPageHidden = true; syncNavigationVisibility(); });
  window.addEventListener('pageshow', () => { startPageHidden = false; syncNavigationVisibility(); });
  const SPINE_WHEEL_REACH = 140;        // 普通页面：书脊右侧保留一段克制的无形翻页热区
  const NOTES_SPINE_WHEEL_REACH = 224;  // 速记墙会接管滚轮，左侧留出更宽的翻页手势区
  if (spineEl && bookView) {
    bookView.addEventListener('wheel', (e) => {
      if (main.dataset.state !== 'recent' && main.dataset.state !== 'study') return;
      if (isView('notes') && e.target.closest && e.target.closest('.notes-page-rail, .notes-console')) return;
      // 缩放和明显的横向手势属于当前页面内容，不参与书脊翻页。
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const spineRect = spineView.getBounds();
      if (!spineRect) return;
      const reach = isView('notes') ? NOTES_SPINE_WHEEL_REACH : SPINE_WHEEL_REACH;
      if (e.clientX > spineRect.right + reach) return;
      // 速记便签摞自身支持滚轮换张；即使靠近书脊，也优先保留这项局部交互。
      if (isView('notes') && e.target.closest && e.target.closest('.sticky-note')) return;
      if (e.clientX >= spineRect.left && e.clientX <= spineRect.right
        && spineRect.scrollable) return;
      e.preventDefault();
      if (wheelAccum && Math.sign(wheelAccum) !== Math.sign(e.deltaY)) wheelAccum = 0;
      wheelAccum += e.deltaY;
      clearTimeout(wheelResetTimer);
      wheelResetTimer = setTimeout(() => { wheelAccum = 0; }, 200);
      if (Math.abs(wheelAccum) < 24) return;   // 阈值，触控板友好、防误触
      const dir = wheelAccum > 0 ? 1 : -1;
      wheelAccum = 0;
      flipBy(dir);
    }, { passive: false, capture: true });
  }

  if (trashEntry) trashEntry.addEventListener('click', () => { window.location.href = 'trash.html'; });

  // ── 拉取数据 ───────────────────────────────────
  async function refresh() {
    if (!features.enabled('canvas.library')) {
      openInitialPage();
      return true;
    }
    const requestId = ++recentRefreshSeq;
    const preserveSearchResults = librarySearchActive() && fileList.querySelector('.recent-item, .group-empty');
    try {
      const resp = await fetch('/api/recent');
      const json = await resp.json();
      if (!resp.ok || json?.ok === false) throw new Error('Canvas list could not be read');
      if (requestId !== recentRefreshSeq) return false;
      lastFiles = (json && json.files) || [];
      if (Array.isArray(json?.groups)) { lastGroups = json.groups; pageLayout.setGroups(lastGroups); }
      libraryLoaded = true;
      libraryReadSettled = true;
      recentLimit = Number.isFinite(Number(json && json.recentLimit))
        ? Math.max(1, Number(json.recentLimit)) : 30;
      fileStatsRequestSeq += 1;
      fileStatsCache.clear();
      render(preserveSearchResults ? { searchUpdate: true } : undefined);
      if (isView('library')) showView(listViewName());
      openInitialPage();
      return true;
    } catch (err) {
      if (requestId === recentRefreshSeq) { libraryReadSettled = true; openInitialPage(); }
      if (requestId === recentRefreshSeq && isView('library')) showView(listViewName());
      return false;
    }
  }

  // 整个起步页窗口都是 .canvas 接收区（命中率最大化）：拖到页面任意处 → 导入当前打开的分组；
  // 拖到书脊的分组圆点 → 导入那个组（圆点 drop 会 stopPropagation，不会被这里重复处理）。
  // 内部组间/组内调序拖动用 text/plain，dtHasFiles 为假，完全不受影响。
  function startPageAcceptsCanvasDrop() {
    return features.enabled('canvas.library') && workspaceRuntime.current === 'canvas'
      && isView('library');   // 仅在「最近/分组」列表视图接收
  }
  function setCanvasDropHint(on) {
    if (bookPage) bookPage.classList.toggle('canvas-drop-over', !!on);
  }
  window.addEventListener('dragover', (e) => {
    if (draggingPath || !dtHasFiles(e.dataTransfer)) return;
    e.preventDefault();                                      // 始终拦截，别让浏览器把文件当网页打开
    if (!startPageAcceptsCanvasDrop()) return;
    e.dataTransfer.dropEffect = 'copy';
    setCanvasDropHint(true);
  });
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget) return;                             // 真正离开窗口才清提示
    setCanvasDropHint(false);
  });
  window.addEventListener('drop', (e) => {
    if (draggingPath || !dtHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    setCanvasDropHint(false);
    if (!startPageAcceptsCanvasDrop()) return;
    const gid = targetGroupForActivePage();
    importCanvasFiles(e.dataTransfer.files, gid);
  });

  verifyRuntimeCompatibility();
  setupStartPageActivityTracker();
  openInitialPage();
  refresh();
})();
