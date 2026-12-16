// 起步页「速记」便签墙
// 极简灵感速记墙：双击空白生成便签（随机果冻色 + 轻微旋转 + 弹入）/ 拖动摆放 / 双击便签写短字
  // / 在空白处「快速划一刀」划过便签/线条即删除 / 右键拖出箭头 / Ctrl+Z·Ctrl+Y 撤销重做 / 全程自动存盘。
// 叠摞：拖一张压到另一张上叠成一摞；悬停一摞扇形展开预览，移开收回；展开态拖一张可拉出。
// 数据独立存 data/notes.json（含可选 stack 摞 id），与 .canvas、学习任务完全解耦。
(function () {
  'use strict';

  const surface = document.querySelector('[data-role="notes-surface"]');
  if (!surface) return;
  const leftSpine = document.querySelector('.left-spine');

  const NOTE_W = 196;          // 与 styles.css .sticky-note 宽度一致
  const NOTE_H = 150;          // 居中落点用的估算高度
  const EDGE = 10;             // 贴边留白
  const SLASH_MIN = 36;        // 「划一刀」最短长度，低于此当作误触
  const HISTORY_MAX = 50;      // 撤销栈深度
  const PILE_DX = 4;           // 收拢一摞时，下层卡片向右下露出的步距
  const PILE_DY = 6;
  const FAN_STEP = 118;        // 展开扇形：相邻卡片水平间距
  const FAN_RISE = 10;         // 展开扇形：离中心越远略微下沉，做出微笑弧
  const FAN_ROT = 3;           // 展开扇形：每张额外旋转角
  const PAN_RESIST = 0.18;     // 越过柔性边界后的阻力系数
  const NOTES_INERTIA_KEY = 'canvas:notesInertia';
  const NOTES_INERTIA_DEFAULT = 0.45;
  const STACK_HOVER_DELAY_KEY = 'canvas:notesStackHoverDelay';
  const STACK_HOVER_DELAY_DEFAULT = 320;
  const STACK_HOVER_DELAY_MIN = 0;
  const STACK_HOVER_DELAY_MAX = 1200;
  const CREATE_BROWSE_SHORTCUTS_DISABLED_KEY = 'canvas:notesCreateBrowseShortcutsDisabled:v1';
  const NOTES_DOCK_COLLAPSED_KEY = 'canvas:notesDockCollapsed:v1';
  const NOTES_SLASH_DELETION_DISABLED_KEY = 'canvas:notesSlashDeletionDisabled:v1';
  const NOTES_FIXED_COLOR_KEY = 'canvas:notesFixedColor:v1';
  const NOTES_FIXED_COLORS = ['yellow', 'orange', 'coral', 'purple', 'blue', 'teal', 'green', 'stone', 'paper'];
  const NOTES_VIEW_KEY = 'canvas:notesView';
  const NOTES_PAGE_KEY = 'canvas:notesPage:v1';
  const NOTES_PAGE_COLORS_KEY = 'canvas:notesPageColors:v1';
  const NOTES_PAGE_MAX = 99;
  const NOTES_PAGE_WHEEL_REACH = 160;
  const NOTES_VIEW_MIN = 0.45;
  const NOTES_VIEW_MAX = 2.35;
  const NOTES_ZOOM_EASE = 0.32;    // 滚轮缩放缓动，贴近主画布滚轮手感
  const NOTES_KEY_PAN = 8;
  const NOTES_BOUNCE = 0.28;
  const NOTE_TYPOGRAPHY_SHORT_MAX = 18;
  const NOTE_TYPOGRAPHY_MEDIUM_MAX = 48;
  const NOTE_TYPOGRAPHY_NEWLINE_WEIGHT = 4;
  const stickyPalette = window.RelatumStickyPalette;
  let prefersReduced = (function () {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  })();

  let notes = [];              // 当前页 [{id,x,y,color,text,rotate,stack?,notePage?}]，数组顺序 = 页内叠放层级（后＝上）
  let edges = [];              // [{id,from,to}]，便签之间的连线（无向，端点引用便签 id）
  let arrows = [];             // [{id,fromNote?,toNote?,x1?,y1?,x2?,y2?}]，右键拖出的箭头
  let loaded = false;
  let loading = null;
  let preloadHandle = 0;
  let preloadUsesIdle = false;
  let touched = false;         // 用户是否已改动过墙面（防异步 load 回来覆盖新建/编辑）
  let lastColor = null;        // 上一次用过的颜色与色系，用于避免视觉近似的连续色
  let lastColorFamily = '';
  let expandedStack = null;    // 当前悬停展开的摞 id
  let collapseTimer = null;
  let expandTimer = null;
  let stackHoverDelay = STACK_HOVER_DELAY_DEFAULT;
  let interacting = false;     // 拖拽中：暂停悬停展开逻辑
  let cancelPointerGesture = null;
  let cancelSlashGesture = null;
  function cancelActiveGesture() {
    const cancel = cancelPointerGesture;
    cancelPointerGesture = null;
    if (cancel) cancel();
  }
  let activeNoteId = null;     // 最近悬停 / 操作过的便签，供无界面的 C 换色使用
  let spaceHeld = false;       // Space + 拖动空白 = 平移整面墙
  let noteInertia = NOTES_INERTIA_DEFAULT;
  let worldEl = null;
  let viewX = 0;
  let viewY = 0;
  let viewScale = 1;
  let targetViewX = 0;
  let targetViewY = 0;
  let targetViewScale = 1;
  let zoomRaf = null;
  let zoomTs = 0;
  let viewSaveTimer = null;
  const viewArrowKeys = { ArrowUp: false, ArrowDown: false, ArrowLeft: false, ArrowRight: false };
  let viewArrowShift = false;
  let viewArrowRaf = null;
  let viewArrowTs = 0;
  let viewPanInertiaRaf = null;    // 空格拖动画布松手后的惯性循环
  let lastPointer = null;          // N 新建时优先使用最近一次位于速记台面的鼠标位置
  let searchInput = null;          // 无可见 UI 的搜索输入捕获（支持中文输入法）
  let searchQuery = '';
  let searchMatches = [];
  let searchIndex = -1;
  let searchMatchIds = new Set();
  let keyboardBrowseActive = false;
  let createBrowseShortcutsDisabled = true;
  const notesView = surface.closest('[data-role="notes-view"]');
  let slashDeletionDisabled = false;
  let fixedNoteColor = '';
  let currentPage = 1;
  try { currentPage = normalizePage(localStorage.getItem(NOTES_PAGE_KEY)); } catch (e) {}
  let requestedPage = currentPage;
  let highestPage = 1;
  let pageMetadataEpoch = 0;
  let notesRuntimeActive = false;
  let pageSequence = 0;
  let pageSwitchTimer = 0;
  let pageSwitchResolve = null;
  let pageSwitchFrame = 0;
  let pageSwitching = false;
  let pageChangePromise = null;
  let editSession = null;
  const pageStates = new Map();
  const pageRequests = new Map();
  const rectScales = new WeakMap();

  function normalizePage(value) {
    const page = Number(value);
    return Number.isInteger(page) && page >= 1 && page <= NOTES_PAGE_MAX ? page : 1;
  }
  function T(value) { return window.RelatumI18n ? window.RelatumI18n.t(value) : value; }
  function reportError(error) {
    document.dispatchEvent(new CustomEvent('canvas:notes-error', { detail: { message: error.message || T('速记操作失败') } }));
  }
  function pageUsable() {
    return notesPageActive() && document.body.dataset.startWorkspace === 'canvas'
      && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1';
  }
  function bindNotesDock() {
    const dock = notesView.querySelector('[data-role="notes-dock"]');
    if (!dock) return;
    const row = dock.querySelector('#notes-dock-row');
    const collapse = dock.querySelector('[data-role="notes-dock-collapse"]');
    const protection = dock.querySelector('[data-role="notes-slash-toggle"]');
    const palette = dock.querySelector('[data-role="notes-fixed-colors"]');
    const swatches = [];
    let collapsed = false;
    try {
      collapsed = localStorage.getItem(NOTES_DOCK_COLLAPSED_KEY) === '1';
      slashDeletionDisabled = localStorage.getItem(NOTES_SLASH_DELETION_DISABLED_KEY) === '1';
      const savedColor = localStorage.getItem(NOTES_FIXED_COLOR_KEY);
      if (NOTES_FIXED_COLORS.includes(savedColor)) fixedNoteColor = savedColor;
    } catch (e) {}

    for (const [index, key] of NOTES_FIXED_COLORS.entries()) {
      const color = stickyPalette?.byKey(key);
      if (!color) continue;
      const shortcut = String(index + 1);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'td-swatch';
      button.dataset.fixedColor = key;
      button.setAttribute('aria-keyshortcuts', shortcut);
      button.style.setProperty('--notes-swatch', color.hex);
      button.addEventListener('click', () => {
        if (pageUsable() && !collapsed) toggleFixedColor(key);
      });
      swatches.push({ button, color, shortcut });
      palette.append(button);
    }

    function syncTooltip(button, source) {
      button.dataset.i18nSourceTitle = source;
      const label = T(source);
      if (button.dataset.uiTooltip !== label) button.title = label;
      return label;
    }
    function syncCollapse() {
      if (collapsed && row.contains(document.activeElement)) collapse.focus({ preventScroll: true });
      dock.classList.toggle('is-collapsed', collapsed);
      row.inert = collapsed;
      collapse.setAttribute('aria-expanded', String(!collapsed));
      const label = syncTooltip(collapse, collapsed ? '展开工具栏' : '收起工具栏');
      collapse.setAttribute('aria-label', label);
      if (!collapsed) revealFixedColor();
    }
    function syncProtection() {
      protection.setAttribute('aria-pressed', String(slashDeletionDisabled));
      syncTooltip(protection, slashDeletionDisabled ? '关闭划线保护（0 / ` / ~）' : '开启划线保护（0 / ` / ~）');
      protection.setAttribute('aria-label', T('划线保护'));
    }
    function syncFixedColor() {
      for (const { button, color } of swatches) {
        const selected = color.key === fixedNoteColor;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
      }
    }
    function revealFixedColor() {
      if (collapsed || row.scrollWidth <= row.clientWidth) return;
      const selected = swatches.find(({ color }) => color.key === fixedNoteColor)?.button;
      if (!selected) return;
      const swatch = selected.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      const inset = 5;
      if (swatch.left < bounds.left + inset) row.scrollLeft -= bounds.left + inset - swatch.left;
      else if (swatch.right > bounds.right - inset) row.scrollLeft += swatch.right - bounds.right + inset;
    }
    function toggleFixedColor(key) {
      fixedNoteColor = fixedNoteColor === key ? '' : key;
      syncFixedColor();
      revealFixedColor();
      try {
        if (fixedNoteColor) localStorage.setItem(NOTES_FIXED_COLOR_KEY, fixedNoteColor);
        else localStorage.removeItem(NOTES_FIXED_COLOR_KEY);
      } catch (e) {}
    }
    function syncLanguage() {
      row.setAttribute('aria-label', T('速记工具栏'));
      palette.setAttribute('aria-label', T('新建便签固定色'));
      const english = window.RelatumI18n?.language === 'en';
      for (const { button, color, shortcut } of swatches) {
        const label = (english ? color.en : color.zh) + ' · ' + shortcut;
        button.setAttribute('aria-label', label);
        button.dataset.uiTooltip = label;
      }
      syncCollapse();
      syncProtection();
    }

    // 与编辑器相同，点击工具栏时保留墙面或正文的键盘焦点。
    dock.addEventListener('mousedown', (event) => {
      if (event.button === 0) event.preventDefault();
    });
    collapse.addEventListener('click', () => {
      if (!pageUsable()) return;
      collapsed = !collapsed;
      syncCollapse();
      try { localStorage.setItem(NOTES_DOCK_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch (e) {}
    });
    function toggleProtection() {
      slashDeletionDisabled = !slashDeletionDisabled;
      if (slashDeletionDisabled && cancelSlashGesture) cancelSlashGesture();
      syncProtection();
      try {
        localStorage.setItem(NOTES_SLASH_DELETION_DISABLED_KEY, slashDeletionDisabled ? '1' : '0');
      } catch (e) {}
    }
    protection.addEventListener('click', () => {
      if (pageUsable() && !collapsed) toggleProtection();
    });
    document.addEventListener('relatum:languagechange', syncLanguage);
    syncFixedColor();
    syncLanguage();
    dock.hidden = false;

    function handleShortcut(event) {
      const protectionKey = event.key === '`' || event.key === '~' || (event.key === '0' && !event.shiftKey);
      const colorKey = !event.shiftKey && /^[1-9]$/.test(event.key);
      if ((!protectionKey && !colorKey) || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.ctrlKey || event.metaKey || event.altKey || notesView.inert) return false;
      const swatch = colorKey && swatches.find(item => item.shortcut === event.key);
      if (!protectionKey && !swatch) return false;
      const control = event.target?.closest?.('button, input, select, textarea, [contenteditable], dialog, [role="dialog"], [role="alertdialog"]');
      if ((control && !dock.contains(control)) || pagePalette?.isOpen() || document.querySelector('dialog:modal')) return false;
      const modals = document.querySelectorAll('[aria-modal="true"]');
      if (Array.from(modals).some(el => !el.closest('[hidden], [inert]') && el.getClientRects().length)) return false;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        if (swatch) toggleFixedColor(swatch.color.key);
        else toggleProtection();
      }
      return true;
    }
    return { handleShortcut, revealFixedColor };
  }
  function rememberPage() {
    let state = pageStates.get(currentPage);
    if (!state) {
      state = { page: currentPage, revision: 0, dirty: false, loaded: false };
      pageStates.set(currentPage, state);
    }
    Object.assign(state, { notes, edges, arrows, history, redoStack, loaded });
    return state;
  }
  function pageViewKey() { return currentPage === 1 ? NOTES_VIEW_KEY : NOTES_VIEW_KEY + ':' + currentPage; }

  // ── 小工具 ──
  function genId() {
    return 'note_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5);
  }
  function genStackId() {
    return 'stk_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5);
  }
  function genEdgeId() {
    return 'edge_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5);
  }
  function genArrowId() {
    return 'arr_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5);
  }
  // 以接近实际占宽的单位估算文字密度：全角 / 中文按 1，半角按 0.55，
  // 空格按 0.25；换行额外增加视觉高度权重。只用于展示，不写入 notes.json。
  function noteTextVisualLength(value) {
    let length = 0;
    Array.from(String(value || '').replace(/\r\n?/g, '\n')).forEach((char) => {
      if (char === '\n') length += NOTE_TYPOGRAPHY_NEWLINE_WEIGHT;
      else if (/\s/u.test(char)) length += 0.25;
      else length += char.codePointAt(0) <= 0x7f ? 0.55 : 1;
    });
    return length;
  }
  function noteTypographyTier(value) {
    const length = noteTextVisualLength(value);
    if (length <= NOTE_TYPOGRAPHY_SHORT_MAX) return 'short';
    if (length <= NOTE_TYPOGRAPHY_MEDIUM_MAX) return 'medium';
    return 'long';
  }
  function applyNoteTypography(el, value) {
    if (!el) return;
    el.dataset.typography = noteTypographyTier(value);
  }
  function hasEdge(a, b) {
    return edges.some((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a));
  }
  // 丢弃两端不再都存在的悬空连线（删便签后调用）
  function pruneEdges() {
    const ids = new Set(notes.map((n) => n.id));
    edges = edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  }
  function pruneArrows() {
    const ids = new Set(notes.map((n) => n.id));
    arrows = arrows.filter((a) => (!a.fromNote || ids.has(a.fromNote)) && (!a.toNote || ids.has(a.toNote)));
  }
  // 先均衡抽色系、再抽色系内颜色；候选范围由共享便签偏好控制。
  function nextColor() {
    if (!stickyPalette) return 'yellow';
    const picked = stickyPalette.pick({
      excludeKey: lastColor,
      excludeFamily: lastColorFamily,
    });
    lastColor = picked.key;
    lastColorFamily = picked.family;
    return picked.key;
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(v, hi)); }
  function clampNoteInertia(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return NOTES_INERTIA_DEFAULT;
    return Math.round(clamp(n, 0, 1.2) * 20) / 20;
  }
  function setNoteInertia(value, persist) {
    noteInertia = clampNoteInertia(value);
    if (noteInertia === 0) {
      cancelNoteInertia(true);
      cancelViewPanInertia();
    }
    if (persist) {
      try { localStorage.setItem(NOTES_INERTIA_KEY, String(noteInertia)); } catch (e) {}
    }
    return noteInertia;
  }
  try {
    const savedNoteInertia = localStorage.getItem(NOTES_INERTIA_KEY);
    noteInertia = savedNoteInertia == null ? NOTES_INERTIA_DEFAULT : clampNoteInertia(savedNoteInertia);
  } catch (e) {
    noteInertia = NOTES_INERTIA_DEFAULT;
  }
  try {
    const savedDelay = localStorage.getItem(STACK_HOVER_DELAY_KEY);
    if (savedDelay != null) {
      const v = Number(savedDelay);
      if (Number.isFinite(v)) stackHoverDelay = Math.max(STACK_HOVER_DELAY_MIN, Math.min(STACK_HOVER_DELAY_MAX, Math.round(v / 20) * 20));
    }
  } catch (e) {}
  try {
    createBrowseShortcutsDisabled = localStorage.getItem(CREATE_BROWSE_SHORTCUTS_DISABLED_KEY) !== '0';
  } catch (e) {}
  function clampViewScale(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 1;
    return Math.max(NOTES_VIEW_MIN, Math.min(NOTES_VIEW_MAX, n));
  }
  function restoreView() {
    viewX = targetViewX = 0;
    viewY = targetViewY = 0;
    viewScale = targetViewScale = 1;
    try {
      const raw = JSON.parse(localStorage.getItem(pageViewKey()) || 'null');
      if (!raw || typeof raw !== 'object') return;
      const x = Number(raw.x);
      const y = Number(raw.y);
      const scale = clampViewScale(raw.scale);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      viewX = x;
      viewY = y;
      viewScale = scale;
      targetViewX = x;
      targetViewY = y;
      targetViewScale = scale;
    } catch (e) {}
  }
  function ensureWorld() {
    if (worldEl) return worldEl;
    worldEl = document.createElement('div');
    worldEl.className = 'notes-world';
    surface.appendChild(worldEl);
    syncWorldTransform();
    return worldEl;
  }
  function syncWorldTransform() {
    if (!worldEl) return;
    worldEl.style.transform = 'translate3d(' + viewX + 'px,' + viewY
      + 'px,0) scale(' + viewScale + ')';
  }
  function saveViewSoon() {
    clearTimeout(viewSaveTimer);
    viewSaveTimer = setTimeout(flushViewSave, 220);
  }
  function flushViewSave() {
    clearTimeout(viewSaveTimer);
    viewSaveTimer = null;
    try {
      localStorage.setItem(pageViewKey(), JSON.stringify({
        x: Math.round(viewX * 10) / 10,
        y: Math.round(viewY * 10) / 10,
        scale: Math.round(viewScale * 1000) / 1000,
      }));
    } catch (e) {}
  }
  function applyView(persist) {
    syncWorldTransform();
    projectEdges();
    if (persist) saveViewSoon();
  }
  function surfaceToWorldPoint(x, y) {
    return {
      x: (x - viewX) / viewScale,
      y: (y - viewY) / viewScale,
    };
  }
  function clientToWorldPoint(clientX, clientY, rect) {
    const r = rect || surface.getBoundingClientRect();
    const point = surfaceLocalPoint(clientX, clientY, r);
    return surfaceToWorldPoint(point.x, point.y);
  }
  function surfaceLocalPoint(clientX, clientY, rect) {
    let scale = rectScales.get(rect);
    if (!scale) {
      const style = getComputedStyle(surface);
      scale = { x: rect.width / (parseFloat(style.width) || rect.width) || 1,
        y: rect.height / (parseFloat(style.height) || rect.height) || 1 };
      rectScales.set(rect, scale);
    }
    return { x: (clientX - rect.left) / scale.x, y: (clientY - rect.top) / scale.y };
  }
  function worldToSurfacePoint(x, y) {
    return {
      x: viewX + x * viewScale,
      y: viewY + y * viewScale,
    };
  }
  function clearPageSelection() {
    try {
      const sel = window.getSelection && window.getSelection();
      if (sel) sel.removeAllRanges();
    } catch (e) {}
  }
  function visibleWorldRect(rect) {
    const r = rect || surface.getBoundingClientRect();
    return {
      left: -viewX / viewScale,
      top: -viewY / viewScale,
      right: (r.width - viewX) / viewScale,
      bottom: (r.height - viewY) / viewScale,
    };
  }
  function panViewBy(dx, dy, persist) {
    cancelViewPanInertia();
    cancelZoom();
    viewX += dx;
    viewY += dy;
    targetViewX = viewX;
    targetViewY = viewY;
    targetViewScale = viewScale;
    applyView(persist);
  }
  function frameEase(r, ts, lastTs) {
    if (typeof ts !== 'number') ts = performance.now();
    let frames = lastTs ? (ts - lastTs) / (1000 / 60) : 1;
    if (!(frames > 0)) frames = 1;
    frames = Math.min(3, frames);
    return 1 - Math.pow(1 - r, frames);
  }
  function cancelZoom(snap) {
    if (zoomRaf != null) {
      cancelAnimationFrame(zoomRaf);
      zoomRaf = null;
    }
    zoomTs = 0;
    if (snap) {
      targetViewX = viewX;
      targetViewY = viewY;
      targetViewScale = viewScale;
    }
  }
  function cancelViewPanInertia() {
    if (viewPanInertiaRaf != null) {
      cancelAnimationFrame(viewPanInertiaRaf);
      viewPanInertiaRaf = null;
    }
  }
  function freezeViewForPageWheel() {
    const wasMoving = zoomRaf != null || viewPanInertiaRaf != null;
    cancelViewPanInertia();
    cancelZoom(true);
    if (wasMoving) saveViewSoon();
  }
  function startViewPanInertia(dragState) {
    cancelViewPanInertia();
    if (!dragState || dragState.velX == null || !(noteInertia > 0)) return;
    const now = performance.now();
    if (dragState.lastMoveT == null || now - dragState.lastMoveT > 60) return;
    let vx = dragState.velX * noteInertia;
    let vy = dragState.velY * noteInertia;
    let speed = Math.hypot(vx, vy);
    if (speed < 0.06) return;
    const MAX_V = 5;
    if (speed > MAX_V) {
      const k = MAX_V / speed;
      vx *= k;
      vy *= k;
    }
    let last = now;
    const step = (ts) => {
      viewPanInertiaRaf = null;
      let dt = ts - last;
      last = ts;
      if (!(dt > 0)) dt = 16.7;
      if (dt > 40) dt = 40;
      viewX += vx * dt;
      viewY += vy * dt;
      targetViewX = viewX;
      targetViewY = viewY;
      targetViewScale = viewScale;
      applyView(false);
      saveViewSoon();
      const friction = Math.exp(-0.0045 * dt);
      vx *= friction;
      vy *= friction;
      if (Math.hypot(vx, vy) > 0.015) {
        viewPanInertiaRaf = requestAnimationFrame(step);
      }
    };
    viewPanInertiaRaf = requestAnimationFrame(step);
  }
  function zoomViewTo(nextScale, clientX, clientY) {
    cancelViewPanInertia();
    if (prefersReduced) cancelZoom(true);
    const rect = surface.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    if (zoomRaf == null) {
      targetViewX = viewX;
      targetViewY = viewY;
      targetViewScale = viewScale;
    }
    const anchor = {
      x: (localX - targetViewX) / targetViewScale,
      y: (localY - targetViewY) / targetViewScale,
    };
    targetViewScale = clampViewScale(nextScale);
    targetViewX = localX - anchor.x * targetViewScale;
    targetViewY = localY - anchor.y * targetViewScale;
    if (prefersReduced) {
      viewX = targetViewX;
      viewY = targetViewY;
      viewScale = targetViewScale;
      applyView(true);
      return;
    }
    if (zoomRaf == null) {
      zoomTs = 0;
      zoomRaf = requestAnimationFrame(zoomTick);
    }
    saveViewSoon();
  }
  function zoomTick(ts) {
    zoomRaf = null;
    const ds = targetViewScale - viewScale;
    const dx = targetViewX - viewX;
    const dy = targetViewY - viewY;
    if (Math.abs(ds) < 0.0008 && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
      viewScale = targetViewScale;
      viewX = targetViewX;
      viewY = targetViewY;
      zoomTs = 0;
      applyView(true);
      return;
    }
    const ease = frameEase(NOTES_ZOOM_EASE, ts, zoomTs);
    zoomTs = typeof ts === 'number' ? ts : performance.now();
    viewScale += ds * ease;
    viewX += dx * ease;
    viewY += dy * ease;
    applyView(false);
    zoomRaf = requestAnimationFrame(zoomTick);
  }
  function resetView() {
    cancelNoteInertia(true);
    cancelZoom();
    viewX = 0;
    viewY = 0;
    viewScale = 1;
    targetViewX = 0;
    targetViewY = 0;
    targetViewScale = 1;
    applyView(true);
  }
  function animateViewTo(scale, panX, panY) {
    cancelNoteInertia(true);
    cancelViewPanInertia();
    cancelZoom();
    targetViewScale = clampViewScale(scale);
    targetViewX = panX;
    targetViewY = panY;
    if (prefersReduced) {
      viewScale = targetViewScale;
      viewX = targetViewX;
      viewY = targetViewY;
      applyView(true);
      return;
    }
    zoomTs = 0;
    zoomRaf = requestAnimationFrame(zoomTick);
    saveViewSoon();
  }
  function fitAllNotes() {
    if (!notes.length) { resetView(); return; }
    const rect = surface.getBoundingClientRect();
    const padding = Math.max(56, Math.min(rect.width, rect.height) * 0.09);
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    notes.forEach((note) => {
      const el = elById(note.id);
      const w = el ? el.offsetWidth : NOTE_W;
      const h = el ? el.offsetHeight : NOTE_H;
      left = Math.min(left, note.x);
      top = Math.min(top, note.y);
      right = Math.max(right, note.x + w);
      bottom = Math.max(bottom, note.y + h);
    });
    const contentW = Math.max(1, right - left);
    const contentH = Math.max(1, bottom - top);
    const scale = clampViewScale(Math.min(
      (rect.width - padding * 2) / contentW,
      (rect.height - padding * 2) / contentH,
      1.25,
    ));
    animateViewTo(
      scale,
      rect.width / 2 - (left + right) / 2 * scale,
      rect.height / 2 - (top + bottom) / 2 * scale,
    );
  }
  function focusActiveNote() {
    const note = activeNote();
    if (!note) return;
    const rect = surface.getBoundingClientRect();
    const el = elById(note.id);
    const w = el ? el.offsetWidth : NOTE_W;
    const h = el ? el.offsetHeight : NOTE_H;
    const scale = clampViewScale(Math.max(viewScale, 1.15));
    animateViewTo(
      scale,
      rect.width / 2 - (note.x + w / 2) * scale,
      rect.height / 2 - (note.y + h / 2) * scale,
    );
  }
  function activeNoteIsVisible(note) {
    const el = note ? elById(note.id) : null;
    if (!el) return false;
    const sr = surface.getBoundingClientRect();
    const nr = el.getBoundingClientRect();
    const margin = 24;
    return nr.left >= sr.left + margin && nr.top >= sr.top + margin
      && nr.right <= sr.right - margin && nr.bottom <= sr.bottom - margin;
  }
  function revealActiveNoteIfNeeded() {
    const note = activeNote();
    if (!note || activeNoteIsVisible(note)) return;
    const rect = surface.getBoundingClientRect();
    const el = elById(note.id);
    const w = el ? el.offsetWidth : NOTE_W;
    const h = el ? el.offsetHeight : NOTE_H;
    animateViewTo(
      viewScale,
      rect.width / 2 - (note.x + w / 2) * viewScale,
      rect.height / 2 - (note.y + h / 2) * viewScale,
    );
  }
  restoreView();
  function resisted(v, lo, hi) {
    if (v < lo) return lo + (v - lo) * PAN_RESIST;
    if (v > hi) return hi + (v - hi) * PAN_RESIST;
    return v;
  }
  const noteElements = new Map();
  let keyboardCurrentEl = null;
  function elById(id) {
    let el = noteElements.get(id);
    if (el && el.isConnected) return el;
    el = surface.querySelector('.sticky-note[data-id="' + id + '"]');
    if (el) noteElements.set(id, el); else noteElements.delete(id);
    return el;
  }
  function refreshKeyboardCurrent() {
    const next = keyboardBrowseActive && !searchInput && activeNoteId ? elById(activeNoteId) : null;
    if (keyboardCurrentEl === next) return;
    if (keyboardCurrentEl) keyboardCurrentEl.classList.remove('keyboard-current');
    keyboardCurrentEl = next;
    if (next) next.classList.add('keyboard-current');
  }
  function setActiveNote(data) {
    activeNoteId = data ? data.id : null;
    refreshKeyboardCurrent();
  }
  function activeNote() { return notes.find((note) => note.id === activeNoteId) || null; }
  function browseNotes(direction) {
    if (!notes.length) return false;
    keyboardBrowseActive = true;
    let index = notes.findIndex((note) => note.id === activeNoteId);
    if (index < 0) index = direction < 0 ? 0 : -1;
    index = (index + direction + notes.length) % notes.length;
    setActiveNote(notes[index]);
    revealActiveNoteIfNeeded();
    return true;
  }
  function stopKeyboardBrowse() {
    if (!keyboardBrowseActive && !activeNoteId) return false;
    keyboardBrowseActive = false;
    activeNoteId = null;
    refreshKeyboardCurrent();
    return true;
  }
  // 同一摞的成员（按数组顺序；散便签返回它自己）。stack 为空当作散便签。
  function groupMembers(data) {
    if (!data.stack) return [data];
    return notes.filter((n) => n.stack === data.stack);
  }
  function isMultiPile(data) { return !!data.stack && groupMembers(data).length > 1; }
  function moveGroupToEnd(members) {
    members.forEach((m) => { const i = notes.indexOf(m); if (i >= 0) notes.splice(i, 1); });
    members.forEach((m) => notes.push(m));
  }
  // 只剩 1 张的「摞」退化为散便签，清掉残留 stack id
  function normalizeStacks() {
    const counts = {};
    notes.forEach((n) => { if (n.stack) counts[n.stack] = (counts[n.stack] || 0) + 1; });
    notes.forEach((n) => { if (n.stack && counts[n.stack] < 2) delete n.stack; });
  }

  // ── 存盘（防抖覆盖当前页，保留其他页）──
  let saveTimer = null;
  let saveChain = Promise.resolve();
  let archiving = false;
  let archivePromise = null;
  let archiveMotionTimer = 0;
  function scheduleSave() {
    touched = true;
    const state = rememberPage();
    state.revision++;
    state.dirty = true;
    if (archiving) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flushSave().catch(() => undefined), 500);
  }
  function flushSave() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!loaded) return Promise.resolve();
    const state = rememberPage();
    if (!state.dirty) return saveChain;
    return savePage(state);
  }
  function savePage(state) {
    const revision = state.revision;
    if (state.pendingRevision === revision && state.pendingSave) return state.pendingSave;
    const body = JSON.stringify({ notePage: state.page, notes: state.notes, edges: state.edges, arrows: state.arrows });
    const operation = saveChain.then(() => postNotes('/api/notes-save', body)).then((json) => {
      if (state.revision === revision) state.dirty = false;
      pageMetadataEpoch++;
      if (Number.isInteger(json.highestPage)) highestPage = normalizePage(json.highestPage);
      return json;
    }).catch((error) => { state.dirty = true; reportError(error); throw error; }).finally(() => {
      if (state.pendingSave === operation) { state.pendingSave = null; state.pendingRevision = null; }
    });
    state.pendingRevision = revision; state.pendingSave = operation;
    // A failed page remains dirty, while saves on other pages can still run.
    saveChain = operation.catch(() => undefined);
    return operation;
  }
  async function postNotes(url, body) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    const json = await response.json();
    if (!response.ok || !json || !json.ok) throw new Error((json && json.error) || T('保存速记失败，请重试'));
    return json;
  }
  function flushDirtyPages() {
    if (loaded) rememberPage();
    clearTimeout(saveTimer); saveTimer = null;
    pageStates.forEach((state) => { if (state.loaded && state.dirty) savePage(state).catch(() => undefined); });
  }
  window.addEventListener('pagehide', () => {
    deactivate();
  });

  // ── 撤销 / 重做（线性栈，快照便签数组深克隆）──
  let history = [];
  let redoStack = [];
  function snapshot() {
    return {
      notes: notes.map((n) => Object.assign({}, n)),
      edges: edges.map((e) => Object.assign({}, e)),
      arrows: arrows.map((a) => Object.assign({}, a)),
    };
  }
  function commit(pre) {                       // 改动前把旧状态压栈
    history.push(pre);
    if (history.length > HISTORY_MAX) history.shift();
    redoStack.length = 0;
  }
  function swapTo(target) {
    cancelNoteInertia(false);
    notes = target.notes;
    edges = target.edges || [];
    arrows = target.arrows || [];
    expandedStack = null;
    renderAll();
    scheduleSave();
  }
  function undo() {
    if (!history.length) return;
    redoStack.push(snapshot());
    if (redoStack.length > HISTORY_MAX) redoStack.shift();
    swapTo(history.pop());
  }
  function redo() {
    if (!redoStack.length) return;
    history.push(snapshot());
    if (history.length > HISTORY_MAX) history.shift();
    swapTo(redoStack.pop());
  }

  // ── 连线层（垫在所有便签下面，端点用便签实际渲染矩形的中心算，
  //    叠摞偏移 / 扇形展开 / 平移整墙 / 旋转角都能自然跟随）──
  const SVGNS = 'http://www.w3.org/2000/svg';
  let edgeSvg = null;
  let edgeStaticG = null;
  let edgeTempLine = null;
  let arrowStaticG = null;
  let arrowTempPath = null;
  const edgeElements = new Map();
  const arrowElements = new Map();
  let edgeGeometry = [];
  let arrowGeometry = [];
  const noteCenters = new Map(), noteConnections = new Map();
  const noteSizeCache = new WeakMap();
  let surfaceGeometryVersion = 0;
  window.addEventListener('resize', () => { surfaceGeometryVersion++; });
  function measuredNoteSize(el) {
    if (!el) return { w: NOTE_W, h: NOTE_H };
    let size = noteSizeCache.get(el);
    if (!size) { size = { w: el.offsetWidth, h: el.offsetHeight }; noteSizeCache.set(el, size); }
    return size;
  }
  let movingEdgeFrame = 0, latestMovingNotes = null;
  function flushMovingEdges() {
    if (movingEdgeFrame) cancelAnimationFrame(movingEdgeFrame);
    movingEdgeFrame = 0;
    const moving = latestMovingNotes;
    latestMovingNotes = null;
    if (!moving) return;
    const changedEdges = new Set(), changedArrows = new Set();
    moving.forEach(function (note) {
      const center = noteCenters.get(note.id);
      if (!center) return;
      center.point.x += note.x - center.x; center.point.y += note.y - center.y;
      center.x = note.x; center.y = note.y;
      const connections = noteConnections.get(note.id);
      if (connections) connections.forEach(function (item) { (item.arrow ? changedArrows : changedEdges).add(item); });
    });
    projectEdges(changedEdges, changedArrows);
  }
  function queueMovingEdges(moving) {
    latestMovingNotes = moving;
    if (!movingEdgeFrame) movingEdgeFrame = requestAnimationFrame(flushMovingEdges);
  }
  const measuredNotes = new Set();
  const movingEdgeNotes = new Map();
  const changedEdgeNotes = new Set();
  let edgeRefreshFrame = 0;
  const edgeResizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(scheduleEdgeRefresh) : null;
  function scheduleEdgeRefresh(entries) {
    if (Array.isArray(entries)) entries.forEach(entry => {
      changedEdgeNotes.add(entry.target);
      const box = entry.borderBoxSize && entry.borderBoxSize[0];
      if (box) { const size = measuredNoteSize(entry.target); size.w = box.inlineSize; size.h = box.blockSize; }
    });
    if (edgeRefreshFrame || !pageUsable()) return;
    edgeRefreshFrame = requestAnimationFrame(refreshEdgeGeometry);
  }
  function refreshEdgeGeometry() {
    edgeRefreshFrame = 0;
    if (!pageUsable()) return;
    movingEdgeNotes.forEach((motions, el) => {
      if (!el.isConnected || !measuredNotes.has(el)) movingEdgeNotes.delete(el);
    });
    const changedEdges = new Set(), changedArrows = new Set();
    const rect = surface.getBoundingClientRect();
    movingEdgeNotes.forEach((_, el) => changedEdgeNotes.add(el));
    changedEdgeNotes.forEach(el => {
      const center = noteCenters.get(el.dataset.id);
      if (!center || !el.isConnected) return;
      const bounds = el.getBoundingClientRect();
      const point = clientToWorldPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, rect);
      center.point.x = point.x; center.point.y = point.y;
      center.x = center.note.x; center.y = center.note.y;
      const links = noteConnections.get(el.dataset.id);
      if (links) links.forEach(item => (item.arrow ? changedArrows : changedEdges).add(item));
    });
    changedEdgeNotes.clear();
    projectEdges(changedEdges, changedArrows);
    if (movingEdgeNotes.size) scheduleEdgeRefresh();
  }
  function trackEdgeMotion(event) {
    if (!measuredNotes.has(event.target)) return;
    if (event.propertyName !== 'transform' && event.animationName !== 'sticky-note-pop') return;
    const key = event.propertyName || event.animationName;
    const motions = movingEdgeNotes.get(event.target) || new Set();
    if (event.type === 'transitionrun' || event.type === 'animationstart') motions.add(key);
    else motions.delete(key);
    if (motions.size) movingEdgeNotes.set(event.target, motions);
    else movingEdgeNotes.delete(event.target);
    changedEdgeNotes.add(event.target);
    scheduleEdgeRefresh();
  }
  ['transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel']
    .forEach((type) => surface.addEventListener(type, trackEdgeMotion));
  function stopEdgeRefresh() {
    if (movingEdgeFrame) cancelAnimationFrame(movingEdgeFrame);
    movingEdgeFrame = 0; latestMovingNotes = null;
    if (edgeRefreshFrame) cancelAnimationFrame(edgeRefreshFrame);
    edgeRefreshFrame = 0;
    movingEdgeNotes.clear();
    changedEdgeNotes.clear();
    if (edgeResizeObserver) edgeResizeObserver.disconnect();
    measuredNotes.clear();
  }
  function ensureEdgeSvg() {
    if (edgeSvg) return;
    edgeSvg = document.createElementNS(SVGNS, 'svg');
    edgeSvg.setAttribute('class', 'notes-edges');
    const defs = document.createElementNS(SVGNS, 'defs');
    const marker = document.createElementNS(SVGNS, 'marker');
    marker.setAttribute('id', 'notes-arrow-head');
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '8.5');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '6');
    marker.setAttribute('markerHeight', '6');
    marker.setAttribute('orient', 'auto-start-reverse');
    const head = document.createElementNS(SVGNS, 'path');
    head.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
    marker.appendChild(head);
    defs.appendChild(marker);
    edgeSvg.appendChild(defs);
    edgeStaticG = document.createElementNS(SVGNS, 'g');
    edgeSvg.appendChild(edgeStaticG);
    arrowStaticG = document.createElementNS(SVGNS, 'g');
    edgeSvg.appendChild(arrowStaticG);
    edgeTempLine = document.createElementNS(SVGNS, 'line');
    edgeTempLine.setAttribute('class', 'notes-edge notes-edge-temp');
    edgeTempLine.style.display = 'none';
    edgeSvg.appendChild(edgeTempLine);
    arrowTempPath = document.createElementNS(SVGNS, 'path');
    arrowTempPath.setAttribute('class', 'notes-arrow notes-arrow-temp');
    arrowTempPath.setAttribute('marker-end', 'url(#notes-arrow-head)');
    arrowTempPath.style.display = 'none';
    edgeSvg.appendChild(arrowTempPath);
    surface.insertBefore(edgeSvg, surface.firstChild);   // 永远在便签之下
  }
  function noteCenter(id, srect) {
    const el = elById(id);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return surfaceLocalPoint(r.left + r.width / 2, r.top + r.height / 2, srect);
  }
  function renderEdges() {
    ensureEdgeSvg();
    noteCenters.clear(); noteConnections.clear();
    const noteModels = new Map(notes.map(function (note) { return [note.id, note]; }));
    const centers = new Map();
    const nextMeasuredNotes = new Set();
    let srect;
    const center = (id) => {
      if (!centers.has(id)) {
        if (!srect) srect = surface.getBoundingClientRect();
        const el = elById(id);
        if (el) {
          const rect = el.getBoundingClientRect();
          centers.set(id, clientToWorldPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, srect));
          const note = noteModels.get(id);
          if (note) noteCenters.set(id, { point: centers.get(id), x: note.x, y: note.y, note: note });
          nextMeasuredNotes.add(el);
        } else centers.set(id, null);
      }
      return centers.get(id);
    };
    // Read each attached note once, before any SVG writes. Camera-only frames
    // reuse these world coordinates and preserve screen-sized strokes/markers.
    edgeGeometry = edges.map((ed) => ({ data: ed, a: center(ed.from), b: center(ed.to) }))
      .filter((item) => item.a && item.b);
    arrowGeometry = arrows.map((ar) => ({ data: ar,
      a: ar.fromNote ? center(ar.fromNote) : { x: Number(ar.x1), y: Number(ar.y1) },
      b: ar.toNote ? center(ar.toNote) : { x: Number(ar.x2), y: Number(ar.y2) },
    })).filter((item) => item.a && item.b && Number.isFinite(item.a.x) && Number.isFinite(item.a.y)
      && Number.isFinite(item.b.x) && Number.isFinite(item.b.y));
    measuredNotes.forEach((el) => {
      if (!nextMeasuredNotes.has(el)) {
        if (edgeResizeObserver) edgeResizeObserver.unobserve(el);
        measuredNotes.delete(el);
        movingEdgeNotes.delete(el);
      }
    });
    nextMeasuredNotes.forEach((el) => {
      if (measuredNotes.has(el)) return;
      measuredNotes.add(el);
      if (edgeResizeObserver && pageUsable()) edgeResizeObserver.observe(el);
    });
    syncEdgeElements(edgeGeometry, edgeElements, edgeStaticG, 'line', 'notes-edge');
    syncEdgeElements(arrowGeometry, arrowElements, arrowStaticG, 'path', 'notes-arrow');
    function indexConnection(item, ids, arrow) {
      item.arrow = arrow;
      ids.forEach(function (id) {
        if (!id) return;
        let links = noteConnections.get(id);
        if (!links) noteConnections.set(id, links = new Set());
        links.add(item);
      });
    }
    edgeGeometry.forEach(function (item) { indexConnection(item, [item.data.from, item.data.to], false); });
    arrowGeometry.forEach(function (item) { indexConnection(item, [item.data.fromNote, item.data.toNote], true); });
    projectEdges();
  }
  function syncEdgeElements(geometry, elements, host, tag, className) {
    const liveIds = new Set();
    let cursor = host.firstChild;
    geometry.forEach((item) => {
      const data = item.data;
      liveIds.add(data.id);
      let el = elements.get(data.id);
      if (!el) {
        el = document.createElementNS(SVGNS, tag);
        el.setAttribute('class', className);
        el.dataset.id = data.id;
        if (tag === 'path') el.setAttribute('marker-end', 'url(#notes-arrow-head)');
        elements.set(data.id, el);
      }
      if (el === cursor) cursor = cursor.nextSibling;
      else host.insertBefore(el, cursor);
      const from = tag === 'line' ? data.from : data.fromNote;
      const to = tag === 'line' ? data.to : data.toNote;
      const match = (!from || searchMatchIds.has(from)) && (!to || searchMatchIds.has(to));
      setEdgeAttribute(el, 'class', className + (searchQuery ? (match ? ' search-match' : ' search-dim') : ''));
      item.el = el;
    });
    elements.forEach((el, id) => {
      if (!liveIds.has(id)) {
        el.remove();
        elements.delete(id);
      }
    });
  }
  function setEdgeAttribute(el, name, value) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }
  function projectEdges(edgeWork = edgeGeometry, arrowWork = arrowGeometry) {
    edgeWork.forEach((item) => {
      const a = worldToSurfacePoint(item.a.x, item.a.y);
      const b = worldToSurfacePoint(item.b.x, item.b.y);
      setEdgeAttribute(item.el, 'x1', a.x.toFixed(1));
      setEdgeAttribute(item.el, 'y1', a.y.toFixed(1));
      setEdgeAttribute(item.el, 'x2', b.x.toFixed(1));
      setEdgeAttribute(item.el, 'y2', b.y.toFixed(1));
    });
    arrowWork.forEach((item) => {
      const a = worldToSurfacePoint(item.a.x, item.a.y);
      const b = worldToSurfacePoint(item.b.x, item.b.y);
      setEdgeAttribute(item.el, 'd', arrowPathD(a, b));
    });
  }
  function arrowPathD(a, b) {
    return 'M' + a.x.toFixed(1) + ',' + a.y.toFixed(1)
      + ' L' + b.x.toFixed(1) + ',' + b.y.toFixed(1);
  }
  function pointSegmentDistance(p, a, b) {
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    if (!len2) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2, 0, 1);
    return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
  }
  function orient(a, b, c) {
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  }
  function segmentsIntersect(a, b, c, d) {
    const o1 = orient(a, b, c);
    const o2 = orient(a, b, d);
    const o3 = orient(c, d, a);
    const o4 = orient(c, d, b);
    if (o1 === 0 && pointSegmentDistance(c, a, b) < 0.5) return true;
    if (o2 === 0 && pointSegmentDistance(d, a, b) < 0.5) return true;
    if (o3 === 0 && pointSegmentDistance(a, c, d) < 0.5) return true;
    if (o4 === 0 && pointSegmentDistance(b, c, d) < 0.5) return true;
    return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0);
  }
  function lineHitBySlash(a, b, { points, left, right, top, bottom }) {
    if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.y)
      || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return false;
    const HIT = 12;
    if (Math.max(a.x, b.x) + HIT < left || Math.min(a.x, b.x) - HIT > right
      || Math.max(a.y, b.y) + HIT < top || Math.min(a.y, b.y) - HIT > bottom) return false;
    for (let i = 1; i < points.length; i++) {
      const p0 = points[i - 1];
      const p1 = points[i];
      if (segmentsIntersect(p0, p1, a, b)) return true;
      if (pointSegmentDistance(p0, a, b) <= HIT || pointSegmentDistance(p1, a, b) <= HIT) return true;
      if (pointSegmentDistance(a, p0, p1) <= HIT || pointSegmentDistance(b, p0, p1) <= HIT) return true;
    }
    return false;
  }
  function noteHitBySlash(a, b, { points, left, right, top, bottom }) {
    if (b.x < left || a.x > right || b.y < top || a.y > bottom) return false;
    const topRight = { x: b.x, y: a.y };
    const bottomLeft = { x: a.x, y: b.y };
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1], to = points[i];
      if (Math.max(from.x, to.x) < a.x || Math.min(from.x, to.x) > b.x
        || Math.max(from.y, to.y) < a.y || Math.min(from.y, to.y) > b.y) continue;
      if ((to.x >= a.x && to.x <= b.x && to.y >= a.y && to.y <= b.y)
        || segmentsIntersect(from, to, a, topRight) || segmentsIntersect(from, to, topRight, b)
        || segmentsIntersect(from, to, b, bottomLeft) || segmentsIntersect(from, to, bottomLeft, a)) return true;
    }
    return false;
  }

  // ── 渲染 ──
  function buildNoteEl(data) {
    const el = document.createElement('div');
    el.className = 'sticky-note';
    el.dataset.id = data.id;
    el.dataset.color = data.color;
    el.style.left = data.x + 'px';
    el.style.top = data.y + 'px';
    el.style.setProperty('--note-rot', 'rotate(' + (data.rotate || 0) + 'deg)');
    el.style.setProperty('--note-shift', 'translate(0px,0px)');
    applyNoteTypography(el, data.text);

    const body = document.createElement('div');
    body.className = 'sticky-note-body';
    body.textContent = data.text || '';
    el.addEventListener('contextmenu',event=>{
      if(!event.shiftKey || !window.RelatumReviewCapture || event.target.closest('[contenteditable=true]'))return;
      event.preventDefault();event.stopPropagation();
      window.RelatumReviewCapture([{answer:data.text,source:{kind:'sticky',id:data.id,page:currentPage}}]);
    });

    el.appendChild(body);
    wireNote(el, data);
    return el;
  }

  function refreshSearchVisuals() {
    const query = searchQuery.trim().toLocaleLowerCase();
    searchMatches = query
      ? notes.filter((note) => String(note.text || '').toLocaleLowerCase().includes(query))
      : [];
    searchMatchIds = new Set(searchMatches.map((note) => note.id));
    if (!searchMatches.length) searchIndex = -1;
    else if (searchIndex >= searchMatches.length) searchIndex = searchMatches.length - 1;
    surface.classList.toggle('notes-searching', !!query);
    notes.forEach((note) => {
      const el = elById(note.id);
      if (!el) return;
      el.classList.toggle('search-match', !!query && searchMatchIds.has(note.id));
      el.classList.toggle('search-current', !!query && searchIndex >= 0 && searchMatches[searchIndex] === note);
    });
    renderEdges();
  }

  function focusSearchResult(direction) {
    if (!searchMatches.length) return;
    searchIndex = searchIndex < 0
      ? (direction < 0 ? searchMatches.length - 1 : 0)
      : (searchIndex + direction + searchMatches.length) % searchMatches.length;
    const note = searchMatches[searchIndex];
    setActiveNote(note);
    refreshSearchVisuals();
    focusActiveNote();
  }

  function closeNoteSearch() {
    if (!searchInput) return;
    searchInput.remove();
    searchInput = null;
    searchQuery = '';
    searchMatches = [];
    searchIndex = -1;
    searchMatchIds = new Set();
    if (leftSpine) leftSpine.classList.remove('notes-search-active');
    refreshSearchVisuals();
    refreshKeyboardCurrent();
  }

  function openNoteSearch() {
    if (searchInput) { searchInput.focus(); return; }
    const input = document.createElement('textarea');
    input.className = 'notes-search-capture';
    input.setAttribute('aria-label', '搜索速记');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');
    input.addEventListener('input', () => {
      searchQuery = input.value;
      searchIndex = -1;
      refreshSearchVisuals();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeNoteSearch();
      } else if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        focusSearchResult(e.shiftKey ? -1 : 1);
      }
    });
    input.addEventListener('blur', () => {
      if (searchInput === input) requestAnimationFrame(() => input.focus());
    });
    document.body.appendChild(input);
    searchInput = input;
    refreshKeyboardCurrent();
    if (leftSpine) leftSpine.classList.add('notes-search-active');
    input.focus();
  }

  function renderAll() {
    noteElements.clear();
    const world = ensureWorld();
    world.querySelectorAll('.sticky-note').forEach((el) => el.remove());
    notes.forEach((data) => world.appendChild(buildNoteEl(data)));
    relayout();
    refreshKeyboardCurrent();
  }

  // 按摞关系重排每张卡的位置偏移（--note-shift）与层级（z-index）；left/top 始终=数据 x/y。
  function relayout(refreshGeometry = true, onlyNotes = null) {
    const groups = new Map(), positions = new Map();
    notes.forEach((data, index) => {
      let group = data.stack && groups.get(data.stack);
      if (!group) {
        group = [];
        if (data.stack) groups.set(data.stack, group);
      }
      positions.set(data, { z: index + 1, index: group.length, group });
      group.push(data);
    });
    (onlyNotes || notes).forEach((data) => {
      const el = elById(data.id);
      if (!el) return;
      if (el.style.left !== data.x + 'px') el.style.left = data.x + 'px';
      if (el.style.top !== data.y + 'px') el.style.top = data.y + 'px';
      const position = positions.get(data);
      const group = position.group;
      const n = group.length;
      const idx = position.index;
      const globalZ = position.z;
      const setShift = (shift, z) => {
        if (el.style.getPropertyValue('--note-shift') !== shift) el.style.setProperty('--note-shift', shift);
        if (el.style.zIndex !== String(z)) el.style.zIndex = String(z);
      };
      if (n <= 1) {
        setShift('translate(0px,0px)', globalZ);
        return;
      }
      if (expandedStack === data.stack) {
        const center = (n - 1) / 2;
        const off = idx - center;
        const sx = Math.round(off * FAN_STEP);
        const sy = Math.round(Math.abs(off) * FAN_RISE);
        const rot = (off * FAN_ROT).toFixed(2);
        setShift('translate(' + sx + 'px,' + sy + 'px) rotate(' + rot + 'deg)', 1000 + idx);
      } else {
        const depth = (n - 1) - idx;     // 顶层=0，下层依次向右下露出
        setShift('translate(' + (depth * PILE_DX) + 'px,' + (depth * PILE_DY) + 'px)', globalZ);
      }
    });
    if (refreshGeometry) renderEdges();
    refreshKeyboardCurrent();
  }

  // ── 便签拖动松手惯性：沿用画布/图谱的“平滑测速 + 时间无关摩擦”思路，
  //    只延续普通拖动；叠摞落定不甩，避免破坏压到一起的语义。
  let noteInertiaRaf = null;
  let noteInertiaDirty = false;
  function cancelNoteInertia(savePending) {
    const wasRunning = noteInertiaRaf != null;
    if (noteInertiaRaf != null) {
      cancelAnimationFrame(noteInertiaRaf);
      noteInertiaRaf = null;
    }
    surface.classList.remove('note-inertia');
    if (savePending && wasRunning && noteInertiaDirty) scheduleSave();
    noteInertiaDirty = false;
  }
  function startNoteInertia(members, dragState) {
    cancelNoteInertia(false);
    if (!Array.isArray(members) || !members.length || !dragState || dragState.velX == null) return;
    if (!(noteInertia > 0)) return;
    const now = performance.now();
    if (dragState.lastMoveT == null || now - dragState.lastMoveT > 70) return;
    let vx = dragState.velX * noteInertia;
    let vy = dragState.velY * noteInertia;
    let speed = Math.hypot(vx, vy);
    if (speed < 0.08) return;
    const MAX_V = 3.6;
    if (speed > MAX_V) {
      const k = MAX_V / speed;
      vx *= k; vy *= k;
    }
    const moving = members.filter((m) => notes.includes(m));
    if (!moving.length) return;
    const sizes = new Map(moving.map(function (note) {
      const el = elById(note.id);
      return [note.id, measuredNoteSize(el)];
    }));
    let boundsRect = surface.getBoundingClientRect();
    let boundsVersion = surfaceGeometryVersion;
    noteInertiaDirty = false;
    surface.classList.add('note-inertia');
    let last = now;
    const step = (ts) => {
      noteInertiaRaf = null;
      let dt = ts - last;
      last = ts;
      if (!(dt > 0)) dt = 16.7;
      if (dt > 40) dt = 40;
      let dx = vx * dt;
      let dy = vy * dt;
      if (boundsVersion !== surfaceGeometryVersion) { boundsRect = surface.getBoundingClientRect(); boundsVersion = surfaceGeometryVersion; }
      const viewBounds = visibleWorldRect(boundsRect);
      let minDx = -Infinity, maxDx = Infinity, minDy = -Infinity, maxDy = Infinity;
      moving.forEach((m) => {
        const size = sizes.get(m.id);
        const w = size.w, h = size.h;
        minDx = Math.max(minDx, viewBounds.left + EDGE - m.x);
        maxDx = Math.min(maxDx, viewBounds.right - w - EDGE - m.x);
        minDy = Math.max(minDy, viewBounds.top + EDGE - m.y);
        maxDy = Math.min(maxDy, viewBounds.bottom - h - EDGE - m.y);
      });
      const nextDx = clamp(dx, minDx, maxDx);
      const nextDy = clamp(dy, minDy, maxDy);
      if (nextDx !== dx) {
        vx = -vx * NOTES_BOUNCE;
        if (Math.abs(vx) < 0.035) vx = 0;
      }
      if (nextDy !== dy) {
        vy = -vy * NOTES_BOUNCE;
        if (Math.abs(vy) < 0.035) vy = 0;
      }
      dx = nextDx; dy = nextDy;
      moving.forEach((m) => {
        m.x = Math.round((m.x + dx) * 10) / 10;
        m.y = Math.round((m.y + dy) * 10) / 10;
        const el = elById(m.id);
        if (el) { el.style.left = m.x + 'px'; el.style.top = m.y + 'px'; }
      });
      noteInertiaDirty = true;
      queueMovingEdges(moving);
      const f = Math.exp(-0.0062 * dt);
      vx *= f; vy *= f;
      if (Math.hypot(vx, vy) > 0.018) {
        noteInertiaRaf = requestAnimationFrame(step);
      } else {
        surface.classList.remove('note-inertia');
        noteInertiaDirty = false;
        scheduleSave();
      }
    };
    noteInertiaRaf = requestAnimationFrame(step);
  }

  // ── 悬停展开 / 收拢 ──
  function setExpanded(stackId) {
    if (expandedStack === stackId) return;
    expandedStack = stackId;
    relayout();
  }
  function scheduleCollapse() {
    clearTimeout(collapseTimer);
    collapseTimer = setTimeout(() => setExpanded(null), 90);
  }
  function cancelCollapse() { clearTimeout(collapseTimer); }
  function scheduleExpand(stackId) {
    clearTimeout(expandTimer);
    expandTimer = setTimeout(() => setExpanded(stackId), stackHoverDelay);
  }
  function cancelExpand() { clearTimeout(expandTimer); }

  function visibleNoteBounds(rect) {
    const viewBounds = visibleWorldRect(rect || surface.getBoundingClientRect());
    const minX = viewBounds.left + EDGE;
    const minY = viewBounds.top + EDGE;
    return {
      minX: minX,
      minY: minY,
      maxX: Math.max(minX, viewBounds.right - NOTE_W - EDGE),
      maxY: Math.max(minY, viewBounds.bottom - NOTE_H - EDGE),
    };
  }

  function rotateActiveNote(straighten) {
    const data = activeNote();
    if (!data) return;
    const next = straighten
      ? 0
      : Math.round((Math.random() * 14 - 7) * 10) / 10;
    if (Math.abs((data.rotate || 0) - next) < 0.05) return;
    const pre = snapshot();
    data.rotate = next;
    const el = elById(data.id);
    if (el) el.style.setProperty('--note-rot', 'rotate(' + next + 'deg)');
    commit(pre);
    scheduleSave();
  }

  function duplicateActiveNote() {
    const src = activeNote();
    if (!src) return;
    cancelNoteInertia(true);
    const rect = surface.getBoundingClientRect();
    const bounds = visibleNoteBounds(rect);
    const el = elById(src.id);
    let x = src.x;
    let y = src.y;
    if (el) {
      const er = el.getBoundingClientRect();
      const p = surfaceToWorldPoint(er.left - rect.left, er.top - rect.top);
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
        x = p.x;
        y = p.y;
      }
    }
    const originX = clamp(x + 30, bounds.minX, bounds.maxX);
    const originY = clamp(y + 30, bounds.minY, bounds.maxY);
    const landing = avoidCrowding(originX, originY, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY);
    const data = {
      id: genId(),
      x: Math.round(landing.x),
      y: Math.round(landing.y),
      color: src.color || nextColor(),
      text: src.text || '',
      rotate: Number.isFinite(Number(src.rotate)) ? Number(src.rotate) : 0,
      createdAt: new Date().toISOString(),
    };
    const pre = snapshot();
    notes.push(data);
    const copyEl = buildNoteEl(data);
    setActiveNote(data);
    if (!prefersReduced) {
      copyEl.style.setProperty('--note-arrive-x', (originX - data.x).toFixed(1) + 'px');
      copyEl.style.setProperty('--note-arrive-y', (originY - data.y).toFixed(1) + 'px');
      copyEl.classList.add('note-enter');
      copyEl.addEventListener('animationend', () => copyEl.classList.remove('note-enter'), { once: true });
    }
    ensureWorld().appendChild(copyEl);
    commit(pre);
    relayout();
    scheduleSave();
  }

  // ── 创建 ──
  function noteOverlap(x, y, data) {
    const dx = Math.max(0, Math.min(x + NOTE_W, data.x + NOTE_W) - Math.max(x, data.x));
    const dy = Math.max(0, Math.min(y + NOTE_H, data.y + NOTE_H) - Math.max(y, data.y));
    return dx * dy;
  }
  // 保留「随手落下」的自然感，只在明显压住已有便签时滑向附近最空的位置。
  function avoidCrowding(x, y, minX, maxX, minY, maxY) {
    if (!notes.length) return { x: x, y: y };
    const candidates = [{ x: x, y: y }];
    const rings = [54, 92, 136, 182];
    rings.forEach((r) => {
      for (let i = 0; i < 12; i++) {
        const a = Math.PI * 2 * i / 12;
        candidates.push({ x: clamp(x + Math.cos(a) * r, minX, maxX), y: clamp(y + Math.sin(a) * r, minY, maxY) });
      }
    });
    let best = candidates[0];
    let bestScore = Infinity;
    candidates.forEach((candidate) => {
      const overlap = notes.reduce((sum, data) => sum + noteOverlap(candidate.x, candidate.y, data), 0);
      const distance = Math.hypot(candidate.x - x, candidate.y - y);
      const score = overlap * 8 + distance;
      if (score < bestScore) { best = candidate; bestScore = score; }
    });
    return best;
  }
  function createNoteAt(localX, localY, options) {
    const opts = options || {};
    cancelNoteInertia(true);
    const rect = surface.getBoundingClientRect();
    const viewBounds = visibleWorldRect(rect);
    const minX = viewBounds.left + EDGE;
    const minY = viewBounds.top + EDGE;
    const maxX = Math.max(minX, viewBounds.right - NOTE_W - EDGE);
    const maxY = Math.max(minY, viewBounds.bottom - NOTE_H - EDGE);
    const originX = clamp(localX - NOTE_W / 2, minX, maxX);
    const originY = clamp(localY - NOTE_H / 2, minY, maxY);
    const landing = avoidCrowding(originX, originY, minX, maxX, minY, maxY);
    const data = {
      id: genId(),
      x: Math.round(landing.x),
      y: Math.round(landing.y),
      color: fixedNoteColor || nextColor(),
      text: '',
      rotate: Math.round((Math.random() * 8 - 4) * 10) / 10,   // -4°~4°
      createdAt: new Date().toISOString(),
    };
    const pre = snapshot();      // 新便签和可选连线作为同一次历史操作
    notes.push(data);
    if (opts.linkFrom && opts.linkFrom !== data.id && !hasEdge(opts.linkFrom, data.id)) {
      edges.push({ id: genEdgeId(), from: opts.linkFrom, to: data.id });
    }
    const el = buildNoteEl(data);
    setActiveNote(data);
    if (!prefersReduced) {
      el.style.setProperty('--note-arrive-x', (originX - data.x).toFixed(1) + 'px');
      el.style.setProperty('--note-arrive-y', (originY - data.y).toFixed(1) + 'px');
      el.classList.add('note-enter');
    }
    ensureWorld().appendChild(el);
    el.addEventListener('animationend', () => el.classList.remove('note-enter'), { once: true });
    commit(pre);
    relayout();
    scheduleSave();
    if (opts.edit) {
      const page = currentPage;
      requestAnimationFrame(() => { if (currentPage === page && el.isConnected && !pageSwitching) enterEdit(el, data); });
    }
    return data;
  }

  function createFromActive(direction, linked) {
    const src = activeNote();
    if (!src) return false;
    const gap = 72;
    const centerX = direction === 'down'
      ? src.x + NOTE_W / 2
      : src.x + NOTE_W + gap + NOTE_W / 2;
    const centerY = direction === 'down'
      ? src.y + NOTE_H + gap + NOTE_H / 2
      : src.y + NOTE_H / 2;
    createNoteAt(centerX, centerY, { edit: true, linkFrom: linked ? src.id : null });
    return true;
  }

  function createAtPointerOrCenter() {
    const rect = surface.getBoundingClientRect();
    let clientX = rect.left + rect.width / 2;
    let clientY = rect.top + rect.height / 2;
    if (lastPointer && lastPointer.inside) {
      clientX = lastPointer.clientX;
      clientY = lastPointer.clientY;
      const underPointer = document.elementFromPoint(clientX, clientY);
      if (underPointer && underPointer.closest('.sticky-note')) return false;
    }
    const point = clientToWorldPoint(clientX, clientY, rect);
    createNoteAt(point.x, point.y, { edit: true });
    return true;
  }

  // ── 删除单张（不记历史，历史由调用方统一记一次）──
  function applyDelete(data) {
    const idx = notes.indexOf(data);
    if (idx < 0) return;
    notes.splice(idx, 1);
    const el = elById(data.id);
    noteElements.delete(data.id);
    if (el) {
      if (prefersReduced) {
        el.remove();
      } else {
        el.classList.add('note-leaving');
        let done = false;
        const fin = () => { if (done) return; done = true; el.remove(); };
        el.addEventListener('animationend', fin, { once: true });
        setTimeout(fin, 280);
      }
    }
    scheduleSave();
  }

  // ── 编辑 ──
  let editingEl = null;
  let editRefreshFrame = 0;
  function finishNoteEdit(waitForComposition) {
    const session = editSession;
    if (!session) return Promise.resolve();
    if (session.composing && waitForComposition) {
      session.finishRequested = true;
      return session.finished;
    }
    session.composing = false;
    session.body.blur();
    session.finish();
    return session.finished;
  }
  function enterEdit(el, data) {
    if (pageSwitching || archiving || interacting || !pageUsable()) return;
    if (editSession) finishNoteEdit(false);
    const body = el.querySelector('.sticky-note-body');
    if (!body) return;
    const page = currentPage;
    const pre = snapshot();
    el.classList.add('editing');
    editingEl = el;
    body.setAttribute('contenteditable', 'plaintext-only');
    body.focus();
    const range = document.createRange();
    range.selectNodeContents(body);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    let resolveFinished;
    const session = { body, composing: false, finishRequested: false,
      finished: new Promise((resolve) => { resolveFinished = resolve; }) };
    editSession = session;
    const onKey = (e) => {
      e.stopPropagation();                         // Ctrl+Z 交给浏览器做字符撤销
      if (e.isComposing || e.keyCode === 229 || session.composing) return;
      if (e.key === 'Escape') { e.preventDefault(); body.blur(); }
    };
    const onCompositionStart = () => { session.composing = true; };
    const onCompositionEnd = () => {
      session.composing = false;
      if (session.finishRequested) { body.blur(); finish(); }
    };
    const finish = () => {
      if (session.composing) { session.finishRequested = true; return; }
      body.removeEventListener('blur', finish);
      body.removeEventListener('keydown', onKey);
      body.removeEventListener('compositionstart', onCompositionStart);
      body.removeEventListener('compositionend', onCompositionEnd);
      body.removeAttribute('contenteditable');
      el.classList.remove('editing');
      if (editingEl === el) editingEl = null;
      if (editSession !== session) return;
      editSession = null;
      const next = body.textContent || '';
      applyNoteTypography(el, next);
      if (currentPage === page && next !== data.text) { commit(pre); data.text = next; scheduleSave(); }
      // 字号档位或正文换行可能改变卡片高度；等待布局落定后再校准连线中心。
      if (editRefreshFrame) cancelAnimationFrame(editRefreshFrame);
      editRefreshFrame = requestAnimationFrame(() => {
        editRefreshFrame = 0;
        if (currentPage === page && pageUsable() && el.isConnected) renderEdges();
      });
      resolveFinished();
    };
    session.finish = finish;
    body.addEventListener('blur', finish);
    body.addEventListener('keydown', onKey);
    body.addEventListener('compositionstart', onCompositionStart);
    body.addEventListener('compositionend', onCompositionEnd);
  }

  // 把展开态某张卡从摞里拉成自由便签，落到它当前视觉位置
  function detachToFree(data) {
    const members = groupMembers(data);
    const n = members.length;
    const idx = members.indexOf(data);
    const center = (n - 1) / 2;
    const off = idx - center;
    const ax = members[0].x;
    const ay = members[0].y;
    const rect = surface.getBoundingClientRect();
    const viewBounds = visibleWorldRect(rect);
    const minX = viewBounds.left + EDGE;
    const minY = viewBounds.top + EDGE;
    const maxX = Math.max(minX, viewBounds.right - NOTE_W - EDGE);
    const maxY = Math.max(minY, viewBounds.bottom - NOTE_H - EDGE);
    data.x = clamp(Math.round(ax + off * FAN_STEP), minX, maxX);
    data.y = clamp(Math.round(ay + Math.abs(off) * FAN_RISE), minY, maxY);
    delete data.stack;
    const i = notes.indexOf(data);
    if (i >= 0) { notes.splice(i, 1); notes.push(data); }
  }

  // 找落点下方、最顶层、且不属于排除摞/自身的便签（用于叠摞命中）
  function groupAt(localX, localY, excludeStack, excludeId, rect) {
    for (let i = notes.length - 1; i >= 0; i--) {
      const nd = notes[i];
      if (nd.id === excludeId) continue;
      if (excludeStack && nd.stack === excludeStack) continue;
      const el = elById(nd.id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const x0 = r.left - rect.left;
      const y0 = r.top - rect.top;
      if (localX >= x0 && localX <= x0 + r.width && localY >= y0 && localY <= y0 + r.height) return nd;
    }
    return null;
  }

  // 把一组便签并入 target 所在的摞（target 在下、members 叠上去）
  function mergeGroupInto(members, target) {
    let sid = target.stack;
    if (!sid) { sid = genStackId(); target.stack = sid; }
    members.forEach((m) => { m.stack = sid; m.x = target.x; m.y = target.y; });
    moveGroupToEnd(members);     // 叠到最上层
  }

  // ── Alt + 从一张便签拖到另一张 = 拉一条连线 ──
  function startEdgeDraw(srcEl, srcData, downEv) {
    cancelActiveGesture();
    cancelNoteInertia(true);
    ensureEdgeSvg();
    interacting = true;
    cancelCollapse();
    cancelExpand();
    setExpanded(null);
    const srect = surface.getBoundingClientRect();
    const src = noteCenter(srcData.id, srect) || { x: 0, y: 0 };
    edgeTempLine.style.display = '';
    edgeTempLine.setAttribute('x1', src.x.toFixed(1));
    edgeTempLine.setAttribute('y1', src.y.toFixed(1));
    edgeTempLine.setAttribute('x2', src.x.toFixed(1));
    edgeTempLine.setAttribute('y2', src.y.toFixed(1));
    surface.classList.add('linking');
    let hovered = null;
    let previewFrame = 0, latest = downEv;
    try { srcEl.setPointerCapture(downEv.pointerId); } catch (err) {}

    const setHover = (tgt) => {
      if (hovered && (!tgt || tgt.id !== hovered.id)) {
        const he = elById(hovered.id);
        if (he) he.classList.remove('link-target');
        hovered = null;
      }
      if (tgt && (!hovered || hovered.id !== tgt.id)) {
        const te = elById(tgt.id);
        if (te) te.classList.add('link-target');
        hovered = tgt;
      }
    };
    const draw = () => {
      previewFrame = 0;
      const lx = latest.clientX - srect.left;
      const ly = latest.clientY - srect.top;
      edgeTempLine.setAttribute('x2', lx.toFixed(1));
      edgeTempLine.setAttribute('y2', ly.toFixed(1));
      setHover(groupAt(lx, ly, null, srcData.id, srect));
    };
    const onMove = (ev) => { latest = ev; if (!previewFrame) previewFrame = requestAnimationFrame(draw); };
    const cleanup = (ev) => {
      cancelPointerGesture = null;
      if (previewFrame) cancelAnimationFrame(previewFrame);
      previewFrame = 0;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      try { srcEl.releasePointerCapture(ev.pointerId); } catch (err) {}
      setHover(null);
      edgeTempLine.style.display = 'none';
      surface.classList.remove('linking');
      interacting = false;
    };
    const onUp = (ev) => {
      const lx = ev.clientX - srect.left;
      const ly = ev.clientY - srect.top;
      const tgt = groupAt(lx, ly, null, srcData.id, srect);
      cleanup(ev);
      if (tgt && tgt.id !== srcData.id && !hasEdge(srcData.id, tgt.id)) {
        commit(snapshot());
        edges.push({ id: genEdgeId(), from: srcData.id, to: tgt.id });
        renderEdges();
        scheduleSave();
      }
    };
    const onCancel = (ev) => cleanup(ev);
    cancelPointerGesture = () => onCancel(downEv);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }

  // ── 右键拖出箭头：端点落在便签上就绑定便签，落在空白就是自由坐标 ──
  function startArrowDraw(downEv) {
    cancelActiveGesture();
    cancelNoteInertia(true);
    ensureEdgeSvg();
    downEv.preventDefault();
    interacting = true;
    cancelCollapse();
    cancelExpand();
    setExpanded(null);
    const srect = surface.getBoundingClientRect();
    const sx = downEv.clientX - srect.left;
    const sy = downEv.clientY - srect.top;
    const source = groupAt(sx, sy, null, null, srect);
    const start = source ? (noteCenter(source.id, srect) || { x: sx, y: sy }) : { x: sx, y: sy };
    arrowTempPath.style.display = '';
    arrowTempPath.setAttribute('d', arrowPathD(start, start));
    surface.classList.add('arrowing');
    let end = start;
    let moved = false;
    let hovered = null;
    let previewFrame = 0, latest = downEv;

    const setHover = (tgt) => {
      if (hovered && (!tgt || tgt.id !== hovered.id)) {
        const he = elById(hovered.id);
        if (he) he.classList.remove('arrow-target');
        hovered = null;
      }
      if (tgt && (!hovered || hovered.id !== tgt.id)) {
        const te = elById(tgt.id);
        if (te) te.classList.add('arrow-target');
        hovered = tgt;
      }
    };
    const cleanup = (ev) => {
      cancelPointerGesture = null;
      if (previewFrame) cancelAnimationFrame(previewFrame);
      previewFrame = 0;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      try { surface.releasePointerCapture(ev.pointerId); } catch (err) {}
      setHover(null);
      arrowTempPath.style.display = 'none';
      surface.classList.remove('arrowing');
      interacting = false;
    };
    const draw = () => {
      previewFrame = 0;
      const lx = latest.clientX - srect.left;
      const ly = latest.clientY - srect.top;
      end = { x: lx, y: ly };
      arrowTempPath.setAttribute('d', arrowPathD(start, end));
      setHover(groupAt(lx, ly, null, source ? source.id : null, srect));
    };
    const onMove = (ev) => {
      latest = ev;
      moved = moved || Math.hypot(ev.clientX - downEv.clientX, ev.clientY - downEv.clientY) >= 14;
      if (!previewFrame) previewFrame = requestAnimationFrame(draw);
    };
    const onUp = (ev) => {
      const lx = ev.clientX - srect.left;
      const ly = ev.clientY - srect.top;
      moved = moved || Math.hypot(lx - sx, ly - sy) >= 14;
      const target = groupAt(lx, ly, null, source ? source.id : null, srect);
      cleanup(ev);
      if (!moved) return;
      const targetPoint = target ? (noteCenter(target.id, srect) || { x: lx, y: ly }) : { x: lx, y: ly };
      if (!source && !target && Math.hypot(targetPoint.x - start.x, targetPoint.y - start.y) < 18) return;
      const ar = { id: genArrowId() };
      if (source) ar.fromNote = source.id;
      else {
        const startWorld = surfaceToWorldPoint(start.x, start.y);
        ar.x1 = Math.round(startWorld.x * 10) / 10;
        ar.y1 = Math.round(startWorld.y * 10) / 10;
      }
      if (target) ar.toNote = target.id;
      else {
        const targetWorld = surfaceToWorldPoint(targetPoint.x, targetPoint.y);
        ar.x2 = Math.round(targetWorld.x * 10) / 10;
        ar.y2 = Math.round(targetWorld.y * 10) / 10;
      }
      commit(snapshot());
      arrows.push(ar);
      renderEdges();
      scheduleSave();
    };
    const onCancel = (ev) => cleanup(ev);
    cancelPointerGesture = () => onCancel(downEv);
    try { surface.setPointerCapture(downEv.pointerId); } catch (err) {}
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }

  // ── 单张便签的事件 ──
  function wireNote(el, data) {
    el.addEventListener('mouseenter', () => {
      setActiveNote(data);
      if (interacting || editingEl) return;
      if (isMultiPile(data)) { cancelCollapse(); scheduleExpand(data.stack); }
      else scheduleCollapse();          // 移到散便签上 → 收拢已展开的摞
    });
    el.addEventListener('mouseleave', () => {
      if (interacting) return;
      if (isMultiPile(data)) { cancelExpand(); scheduleCollapse(); }
    });

    el.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearPageSelection();
      setActiveNote(data);
      if (!el.classList.contains('editing')) enterEdit(el, data);
    });

    // 拖动：收拢摞/散便签整体移动；展开态拖单张则拉出
    el.addEventListener('pointerdown', (e) => {
      if (pageSwitching || archiving || !pageUsable()) return;
      if (e.button !== 0) return;
      if (el.classList.contains('editing')) return;
      e.stopPropagation();                         // 起手在便签上 = 拖动，绝不触发台面「划一刀」
      if (e.altKey) {
        e.preventDefault();
        startEdgeDraw(el, data, e);
        return;
      }
      cancelNoteInertia(true);
      setActiveNote(data);
      const pre = snapshot();
      const rect = surface.getBoundingClientRect();
      const preExpanded = expandedStack;
      const dragScale = viewScale;
      const dragSize = measuredNoteSize(el);
      const startX = e.clientX;
      const startY = e.clientY;
      const wasExpandedMember = isMultiPile(data) && expandedStack === data.stack;
      let dragging = false;
      let members = null;
      let origs = null;
      const dragState = { velX: null, velY: null, lastMoveX: startX, lastMoveY: startY, lastMoveT: null };
      let dragFrame = 0;
      let latest = { clientX: startX, clientY: startY, pointerId: e.pointerId };
      interacting = true;
      cancelCollapse();
      cancelExpand();

      const paintDrag = () => {
        dragFrame = 0;
        const dx = (latest.clientX - startX) / dragScale;
        const dy = (latest.clientY - startY) / dragScale;
        if (!dragging) {
          if (Math.hypot(dx, dy) < 4) return;
          dragging = true;
          if (wasExpandedMember) {
            detachToFree(data);                    // 从摞里拉出这一张
            expandedStack = null;
          } else {
            moveGroupToEnd(groupMembers(data));    // 整摞/散便签提到最前
          }
          members = groupMembers(data);
          origs = members.map((m) => ({ m: m, x: m.x, y: m.y }));
          el.classList.add('dragging');
          try { el.setPointerCapture(latest.pointerId); } catch (err) {}
          relayout(wasExpandedMember, wasExpandedMember ? null : members);
          if (!wasExpandedMember) {
            const center = noteCenters.get(data.id);
            if (center) {
              const bounds = el.getBoundingClientRect();
              const point = clientToWorldPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, rect);
              center.point.x = point.x; center.point.y = point.y;
            }
          }
        }
        const viewBounds = visibleWorldRect(rect);
        const minX = viewBounds.left + EDGE;
        const minY = viewBounds.top + EDGE;
        const maxX = Math.max(minX, viewBounds.right - dragSize.w - EDGE);
        const maxY = Math.max(minY, viewBounds.bottom - dragSize.h - EDGE);
        const base = origs.find((o) => o.m === data);
        const nx = clamp(Math.round(base.x + dx), minX, maxX);
        const ny = clamp(Math.round(base.y + dy), minY, maxY);
        const rdx = nx - base.x;
        const rdy = ny - base.y;
        origs.forEach((o) => {
          o.m.x = o.x + rdx;
          o.m.y = o.y + rdy;
          const me = elById(o.m.id);
          if (me) {
            if (me.style.left !== o.m.x + 'px') me.style.left = o.m.x + 'px';
            if (me.style.top !== o.m.y + 'px') me.style.top = o.m.y + 'px';
          }
        });
        latestMovingNotes = members;
        flushMovingEdges();
      };
      const onMove = (ev) => {
        latest = { clientX: ev.clientX, clientY: ev.clientY, pointerId: ev.pointerId };
        const now = performance.now();
        if (dragState.lastMoveT != null) {
          const dt = now - dragState.lastMoveT;
          if (dt > 0) {
            const ivx = (ev.clientX - dragState.lastMoveX) / dt / dragScale;
            const ivy = (ev.clientY - dragState.lastMoveY) / dt / dragScale;
            dragState.velX = dragState.velX == null ? ivx : dragState.velX * 0.4 + ivx * 0.6;
            dragState.velY = dragState.velY == null ? ivy : dragState.velY * 0.4 + ivy * 0.6;
          }
        }
        dragState.lastMoveX = ev.clientX;
        dragState.lastMoveY = ev.clientY;
        dragState.lastMoveT = now;
        if (!dragFrame) dragFrame = requestAnimationFrame(paintDrag);
      };
      const cleanup = () => {
        cancelPointerGesture = null;
        if (dragFrame) cancelAnimationFrame(dragFrame);
        dragFrame = 0;
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onCancel);
        el.removeEventListener('lostpointercapture', onCancel);
        try { el.releasePointerCapture(e.pointerId); } catch (err) {}
        interacting = false;
        el.classList.remove('dragging');
      };
      const onCancel = () => {
        cleanup();
        if (movingEdgeFrame) cancelAnimationFrame(movingEdgeFrame);
        movingEdgeFrame = 0; latestMovingNotes = null;
        if (dragging) {
          notes = pre.notes; edges = pre.edges; arrows = pre.arrows;
          expandedStack = preExpanded;
          renderAll();
        }
      };
      const onUp = (ev) => {
        if (ev.clientX !== latest.clientX || ev.clientY !== latest.clientY) onMove(ev);
        if (dragFrame) { cancelAnimationFrame(dragFrame); paintDrag(); }
        flushMovingEdges();
        cleanup();
        if (dragging) {
          el.classList.remove('dragging');
          const base = origs.find((o) => o.m === data);
          const moved = data.x !== base.x || data.y !== base.y;
          // 叠摞命中：落点中心压在别的摞/便签上 → 并过去
          const center = worldToSurfacePoint(data.x + el.offsetWidth / 2, data.y + el.offsetHeight / 2);
          const target = groupAt(center.x, center.y, data.stack, data.id, rect);
          if (target) mergeGroupInto(members, target);
          normalizeStacks();
          if (moved || target || wasExpandedMember) { commit(pre); scheduleSave(); }
          relayout();
          if (moved && !target) startNoteInertia(members, dragState);
        }
      };
      cancelPointerGesture = onCancel;
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onCancel);
      el.addEventListener('lostpointercapture', onCancel);
    });
  }

  // ── 台面：双击空白生成 ──
  surface.addEventListener('dblclick', (e) => {
    if (!loaded || pageSwitching || archiving || !pageUsable()) return;
    e.preventDefault();
    e.stopPropagation();
    clearPageSelection();
    if (spaceHeld) return;
    if (e.target.closest('.sticky-note')) return;
    const rect = surface.getBoundingClientRect();
    const point = clientToWorldPoint(e.clientX, e.clientY, rect);
    createNoteAt(point.x, point.y);
  });
  // 鼠标离开整面墙 → 收拢展开的摞
  surface.addEventListener('mouseleave', () => { if (!interacting) setExpanded(null); });

  // ── 台面：在空白处「划一刀」删除划过的便签 ──
  function ensureSlashSvg(st) {
    if (st.svg) return;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'notes-slash');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.appendChild(path);
    surface.appendChild(svg);
    st.svg = svg;
    st.line = path;
  }
  // 平滑采样点，软化转折处的尖角
  function smoothPoints(pts) {
    if (pts.length <= 2) return pts.slice();
    let out = pts;
    for (let pass = 0; pass < 2; pass++) {
      const s = [out[0]];
      for (let i = 1; i < out.length - 1; i++) {
        s.push({
          x: (out[i - 1].x + out[i].x * 2 + out[i + 1].x) / 4,
          y: (out[i - 1].y + out[i].y * 2 + out[i + 1].y) / 4,
        });
      }
      s.push(out[out.length - 1]);
      out = s;
    }
    return out;
  }
  // 把手势点串做成「两端收尖、中段最宽」的刀锋填充路径（像一笔挥过的笔触）
  function bladePath(pts) {
    if (pts.length < 2) return '';
    const p = smoothPoints(pts);
    const n = p.length;
    const seg = [0];
    for (let i = 1; i < n; i++) seg[i] = seg[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
    const total = seg[n - 1] || 1;
    const MAXW = 9;
    const left = [];
    const right = [];
    for (let i = 0; i < n; i++) {
      const a = p[Math.max(0, i - 1)];
      const b = p[Math.min(n - 1, i + 1)];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len; dy /= len;
      const nx = -dy;
      const ny = dx;
      const t = seg[i] / total;
      const w = MAXW * Math.pow(Math.sin(Math.PI * t), 0.6) + 0.6;   // 两端→0、中段最宽
      left.push({ x: p[i].x + nx * w / 2, y: p[i].y + ny * w / 2 });
      right.push({ x: p[i].x - nx * w / 2, y: p[i].y - ny * w / 2 });
    }
    let d = 'M' + left[0].x.toFixed(1) + ',' + left[0].y.toFixed(1);
    for (let i = 1; i < n; i++) d += 'L' + left[i].x.toFixed(1) + ',' + left[i].y.toFixed(1);
    for (let i = n - 1; i >= 0; i--) d += 'L' + right[i].x.toFixed(1) + ',' + right[i].y.toFixed(1);
    return d + 'Z';
  }
  function updateSlashLine(st) {
    if (st.line) st.line.setAttribute('d', bladePath(st.points));
  }
  function fadeSlash(svg) {
    if (!svg) return;
    svg.classList.add('fading');
    setTimeout(() => svg.remove(), 260);
  }
  function finishSlash(st) {
    if (st.length >= SLASH_MIN) {
      // 共用同一轮实际渲染矩形，保留堆叠偏移及展开动画中的位置。
      const centers = new Map();
      const hits = notes.filter((data) => {
        const el = elById(data.id);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const a = surfaceLocalPoint(r.left, r.top, st.rect);
        const b = surfaceLocalPoint(r.right, r.bottom, st.rect);
        centers.set(data.id, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        return noteHitBySlash(a, b, st);
      });
      const hitIds = new Set(edges.filter(ed => lineHitBySlash(centers.get(ed.from), centers.get(ed.to), st)).map(ed => ed.id));
      const hitArrowIds = new Set(arrows.filter(ar => {
        const a = ar.fromNote ? centers.get(ar.fromNote) : worldToSurfacePoint(Number(ar.x1), Number(ar.y1));
        const b = ar.toNote ? centers.get(ar.toNote) : worldToSurfacePoint(Number(ar.x2), Number(ar.y2));
        return lineHitBySlash(a, b, st);
      }).map(ar => ar.id));
      if (hits.length || hitIds.size || hitArrowIds.size) {
        commit(snapshot());
        hits.forEach(applyDelete);
        if (hitIds.size) edges = edges.filter((ed) => !hitIds.has(ed.id));
        if (hitArrowIds.size) arrows = arrows.filter((ar) => !hitArrowIds.has(ar.id));
        if (hits.length) { pruneEdges(); pruneArrows(); }
        normalizeStacks();
        relayout();
        scheduleSave();
      }
    }
    fadeSlash(st.svg);
  }

  surface.addEventListener('pointerdown', (e) => {
    if (!loaded || pageSwitching || archiving || !pageUsable()) return;
    cancelActiveGesture();
    if (e.button === 0 || e.button === 2) {
      cancelNoteInertia(true);
      cancelViewPanInertia();
    }
    if (e.button === 2) {
      startArrowDraw(e);
      return;
    }
    if (e.button !== 0) return;
    if (e.target.closest('.sticky-note')) return;
    if (spaceHeld) {
      const rect = surface.getBoundingClientRect();
      e.preventDefault();
      interacting = true;
      cancelCollapse();
      cancelExpand();
      setExpanded(null);
      surface.classList.add('panning');
      const startX = e.clientX;
      const startY = e.clientY;
      const startViewX = viewX;
      const startViewY = viewY;
      let panFrame = 0;
      let latest = e;
      let moved = false;
      const panState = {
        velX: null,
        velY: null,
        lastMoveX: e.clientX,
        lastMoveY: e.clientY,
        lastMoveT: performance.now(),
      };
      try { surface.setPointerCapture(e.pointerId); } catch (err) {}
      const draw = () => {
        panFrame = 0;
        const rawX = latest.clientX - startX;
        const rawY = latest.clientY - startY;
        const dx = resisted(rawX, -rect.width * 2.2, rect.width * 2.2);
        const dy = resisted(rawY, -rect.height * 2.2, rect.height * 2.2);
        moved = moved || Math.hypot(dx, dy) >= 2;
        viewX = startViewX + dx;
        viewY = startViewY + dy;
        applyView(false);
      };
      const onMove = (ev) => {
        const now = performance.now();
        const dt = now - panState.lastMoveT;
        if (dt > 0) {
          const ivx = (ev.clientX - panState.lastMoveX) / dt;
          const ivy = (ev.clientY - panState.lastMoveY) / dt;
          panState.velX = panState.velX == null ? ivx : panState.velX * 0.4 + ivx * 0.6;
          panState.velY = panState.velY == null ? ivy : panState.velY * 0.4 + ivy * 0.6;
        }
        panState.lastMoveX = ev.clientX;
        panState.lastMoveY = ev.clientY;
        panState.lastMoveT = now;
        latest = ev;
        if (!panFrame) panFrame = requestAnimationFrame(draw);
      };
      const onUp = (ev) => {
        if (ev.clientX !== panState.lastMoveX || ev.clientY !== panState.lastMoveY) onMove(ev);
        surface.removeEventListener('pointermove', onMove);
        surface.removeEventListener('pointerup', onUp);
        surface.removeEventListener('pointercancel', onCancel);
        cancelPointerGesture = null;
        if (panFrame) { cancelAnimationFrame(panFrame); draw(); }
        try { surface.releasePointerCapture(ev.pointerId); } catch (err) {}
        surface.classList.remove('panning');
        interacting = false;
        if (moved) {
          saveViewSoon();
          startViewPanInertia(panState);
        }
      };
      const onCancel = () => {
        surface.removeEventListener('pointermove', onMove);
        surface.removeEventListener('pointerup', onUp);
        surface.removeEventListener('pointercancel', onCancel);
        if (panFrame) cancelAnimationFrame(panFrame);
        panFrame = 0;
        try { surface.releasePointerCapture(e.pointerId); } catch (err) {}
        cancelPointerGesture = null;
        surface.classList.remove('panning'); interacting = false;
        if (moved) saveViewSoon();
      };
      cancelPointerGesture = onCancel;
      surface.addEventListener('pointermove', onMove);
      surface.addEventListener('pointerup', onUp);
      surface.addEventListener('pointercancel', onCancel);
      return;
    }
    if (slashDeletionDisabled) return;
    const rect = surface.getBoundingClientRect();
    const start = surfaceLocalPoint(e.clientX, e.clientY, rect);
    const st = {
      points: [start], left: start.x, right: start.x, top: start.y, bottom: start.y,
      rect: rect, started: false, svg: null, line: null, length: 0,
    };
    let slashFrame = 0;
    const paintSlash = () => { slashFrame = 0; updateSlashLine(st); };
    try { surface.setPointerCapture(e.pointerId); } catch (err) {}
    const onMove = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const point = surfaceLocalPoint(ev.clientX, ev.clientY, rect);
      const previous = st.points[st.points.length - 1];
      if (point.x === previous.x && point.y === previous.y) return;
      st.length += Math.hypot(point.x - previous.x, point.y - previous.y);
      st.points.push(point);
      st.left = Math.min(st.left, point.x);
      st.right = Math.max(st.right, point.x);
      st.top = Math.min(st.top, point.y);
      st.bottom = Math.max(st.bottom, point.y);
      if (!st.started) {
        if (st.length < 8) return;
        st.started = true;
        ensureSlashSvg(st);
      }
      if (!slashFrame) slashFrame = requestAnimationFrame(paintSlash);
    };
    const cleanup = () => {
      cancelPointerGesture = null;
      cancelSlashGesture = null;
      surface.removeEventListener('pointermove', onMove);
      surface.removeEventListener('pointerup', onUp);
      surface.removeEventListener('pointercancel', onCancel);
      surface.removeEventListener('lostpointercapture', onCancel);
      try { surface.releasePointerCapture(e.pointerId); } catch (err) {}
    };
    const onUp = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      onMove(ev);
      if (slashFrame) { cancelAnimationFrame(slashFrame); paintSlash(); }
      cleanup();
      finishSlash(st);
    };
    const onCancel = (ev) => {
      if (ev && ev.pointerId !== e.pointerId) return;
      if (slashFrame) cancelAnimationFrame(slashFrame);
      slashFrame = 0;
      cleanup();
      if (st.svg) st.svg.remove();
    };
    cancelSlashGesture = cancelPointerGesture = onCancel;
    surface.addEventListener('pointermove', onMove);
    surface.addEventListener('pointerup', onUp);
    surface.addEventListener('pointercancel', onCancel);
    surface.addEventListener('lostpointercapture', onCancel);
  });
  surface.addEventListener('contextmenu', (e) => e.preventDefault());
  surface.addEventListener('pointermove', (e) => {
    lastPointer = { clientX: e.clientX, clientY: e.clientY, inside: true };
  });
  surface.addEventListener('pointerleave', () => {
    if (lastPointer) lastPointer.inside = false;
  });
  document.addEventListener('pointerdown', (e) => {
    if (searchInput && !surface.contains(e.target)) closeNoteSearch();
  }, true);

  function notesPageActive() {
    const bv = document.querySelector('.book-view');
    return !!(bv && bv.classList.contains('notes-active'));
  }
  function wheelPixels(event) {
    const unit = event.deltaMode === 1 ? 18 : (event.deltaMode === 2 ? surface.clientHeight : 1);
    return {
      x: event.deltaX * unit,
      y: event.deltaY * unit,
    };
  }
  function startViewArrowPan() {
    if (viewArrowRaf == null) {
      viewArrowRaf = requestAnimationFrame(viewArrowTick);
    }
  }
  function viewArrowTick(ts) {
    viewArrowRaf = null;
    let dx = 0;
    let dy = 0;
    if (viewArrowKeys.ArrowLeft) dx += NOTES_KEY_PAN;
    if (viewArrowKeys.ArrowRight) dx -= NOTES_KEY_PAN;
    if (viewArrowKeys.ArrowUp) dy += NOTES_KEY_PAN;
    if (viewArrowKeys.ArrowDown) dy -= NOTES_KEY_PAN;
    if (!dx && !dy) {
      viewArrowTs = 0;
      return;
    }
    if (typeof ts !== 'number') ts = performance.now();
    let frames = viewArrowTs ? (ts - viewArrowTs) / (1000 / 60) : 1;
    viewArrowTs = ts;
    if (!(frames > 0)) frames = 1;
    frames = Math.min(3, frames);
    const speed = viewArrowShift ? 3 : 1;
    panViewBy(dx * frames * speed, dy * frames * speed, false);
    saveViewSoon();
    viewArrowRaf = requestAnimationFrame(viewArrowTick);
  }
  function stopViewArrowPan() {
    if (viewArrowRaf != null) {
      cancelAnimationFrame(viewArrowRaf);
      viewArrowRaf = null;
    }
    viewArrowTs = 0;
  }
  function clearViewArrowKeys() {
    viewArrowKeys.ArrowUp = false;
    viewArrowKeys.ArrowDown = false;
    viewArrowKeys.ArrowLeft = false;
    viewArrowKeys.ArrowRight = false;
    viewArrowShift = false;
    stopViewArrowPan();
  }

  surface.addEventListener('wheel', (e) => {
    if (!loaded || !pageUsable() || pageSwitching || archiving) return;
    // 切页已接管或位于切页热区时，缩放入口也必须主动让出滚轮。
    if (e.defaultPrevented || isPageRailWheel(e)) {
      freezeViewForPageWheel();
      return;
    }
    const delta = wheelPixels(e);
    e.preventDefault();
    e.stopPropagation();
    cancelNoteInertia(true);
    if (!delta.y) return;
    const step = Math.abs(delta.y);
    const dir = delta.y > 0 ? -1 : 1;
    const factor = Math.exp(dir * Math.min(step, 220) / 220 * Math.log(1.12));
    zoomViewTo(targetViewScale * factor, e.clientX, e.clientY);
  }, { passive: false });

  // ── 键盘：无 UI 创建 / 续写 / 定位，以及原有编辑快捷键 ──
  document.addEventListener('keydown', (e) => {
    if (!loaded || !pageUsable() || pageSwitching || archiving) return;
    if (e.key === 'Escape' && cancelPointerGesture) { e.preventDefault(); cancelActiveGesture(); return; }
    if (searchInput) return;                          // 搜索输入自身接管文字、回车与退出
    if (editingEl) return;                            // 写字时让浏览器做字符级撤销
    if (notesDock?.handleShortcut(e)) return;
    if (e.target && e.target.closest && e.target.closest('button, input, select, textarea, [contenteditable], [role="dialog"]')) return;
    const plainKey = !e.ctrlKey && !e.metaKey && !e.altKey;
    const lowerKey = e.key.toLowerCase();
    if (createBrowseShortcutsDisabled && plainKey
      && (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Tab' || e.key === '/'
        || lowerKey === 'j' || lowerKey === 'k' || lowerKey === 'n')) {
      // 禁用快捷键时，Tab / Shift+Tab 也不能落回浏览器默认的焦点切换，
      // 否则会把键盘焦点带进速记页右侧平时隐藏的控制栏。
      if (e.key === 'Tab') {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      return;
    }
    if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (stopKeyboardBrowse()) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if ((e.key.toLowerCase() === 'j' || e.key.toLowerCase() === 'k')
      && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (browseNotes(e.key.toLowerCase() === 'j' ? 1 : -1)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      openNoteSearch();
      return;
    }
    if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      spaceHeld = true;
      surface.classList.add('space-ready');
      return;
    }
    if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (createAtPointerOrCenter()) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (createFromActive(e.shiftKey ? 'down' : 'right', false)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (createFromActive(e.shiftKey ? 'down' : 'right', true)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (!activeNote()) return;
      e.preventDefault();
      e.stopPropagation();
      focusActiveNote();
      return;
    }
    if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const data = notes.find((note) => note.id === activeNoteId);
      if (!data) return;
      e.preventDefault();
      const pre = snapshot();
      const current = stickyPalette && stickyPalette.byKey(data.color);
      const picked = stickyPalette && stickyPalette.pick({
        excludeKey: data.color,
        excludeFamily: current ? current.family : '',
      });
      data.color = picked ? picked.key : 'yellow';
      lastColor = data.color;
      lastColorFamily = picked ? picked.family : '';
      const el = elById(data.id);
      if (el) {
        el.dataset.color = data.color;
        if (!prefersReduced) {
          el.classList.remove('note-recolor');
          void el.offsetWidth;
          el.classList.add('note-recolor');
          el.addEventListener('animationend', () => el.classList.remove('note-recolor'), { once: true });
        }
      }
      commit(pre);
      scheduleSave();
      return;
    }
    if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      rotateActiveNote(e.shiftKey);
      return;
    }
    if (e.key.toLowerCase() === 'd' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      duplicateActiveNote();
      return;
    }
    if (Object.prototype.hasOwnProperty.call(viewArrowKeys, e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      cancelNoteInertia(true);
      viewArrowKeys[e.key] = true;
      viewArrowShift = e.shiftKey;
      startViewArrowPan();
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); redo(); }
  }, true);
  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      spaceHeld = false;
      surface.classList.remove('space-ready');
      return;
    }
    if (Object.prototype.hasOwnProperty.call(viewArrowKeys, e.key)) {
      viewArrowKeys[e.key] = false;
      if (!viewArrowKeys.ArrowUp && !viewArrowKeys.ArrowDown
        && !viewArrowKeys.ArrowLeft && !viewArrowKeys.ArrowRight) stopViewArrowPan();
    } else if (e.key === 'Shift') {
      viewArrowShift = false;
    }
  }, true);
  window.addEventListener('blur', () => {
    cancelActiveGesture();
    spaceHeld = false;
    surface.classList.remove('space-ready');
    clearViewArrowKeys();
    cancelNoteInertia(true);
    cancelViewPanInertia(); cancelZoom(true);
  });

  // ── 数据加载 ──
  function readPage(page) {
    const cached = pageStates.get(page);
    if (cached && cached.loaded) return Promise.resolve(cached);
    const pending = pageRequests.get(page);
    if (pending && !pending.controller.signal.aborted) return pending.promise;
    const controller = new AbortController();
    const metadataEpoch = pageMetadataEpoch;
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 10000);
    const request = { controller, promise: null };
    request.promise = fetch('/api/notes' + (page === 1 ? '' : '?notePage=' + page), { signal: controller.signal })
      .then(async (response) => {
        const json = await response.json();
        if (!response.ok || !json || !Array.isArray(json.notes) || !Array.isArray(json.edges) || !Array.isArray(json.arrows)) {
          throw new Error((json && json.error) || T('读取速记失败，请重试'));
        }
        if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const state = { page, notes: json.notes, edges: json.edges, arrows: json.arrows,
          history: [], redoStack: [], revision: 0, dirty: false, loaded: true };
        pageStates.set(page, state);
        if (metadataEpoch === pageMetadataEpoch) highestPage = normalizePage(json.highestPage || page);
        return state;
      }).catch((error) => {
        if (timedOut) throw new Error(T('读取速记失败，请重试'));
        throw error;
      }).finally(() => {
        window.clearTimeout(timeout);
        if (pageRequests.get(page) === request) pageRequests.delete(page);
      });
    pageRequests.set(page, request);
    return request.promise;
  }
  function load(preload = false) {
    if (loaded) return Promise.resolve(true);
    if (loading) return loading;
    const page = currentPage;
    loading = readPage(page)
      .then((state) => {
        if (currentPage !== page) return false;
        loaded = true;
        if (touched) return true;
        notes = state.notes;
        edges = state.edges;
        arrows = state.arrows;
        history = state.history;
        redoStack = state.redoStack;
        cancelNoteInertia(false);
        if (pageUsable() || (preload && window.RelatumPageLayout?.canPreload('canvas', 'notes') !== false
          && !document.hidden && document.body.dataset.startWorkspace === 'canvas')) renderAll();
        if (searchInput) refreshSearchVisuals();
        return true;
      })
      .catch((error) => { if (pageUsable()) reportError(error); return false; })
      .finally(() => { loading = null; });
    return loading;
  }

  function cancelPageWait() {
    window.clearTimeout(pageSwitchTimer); pageSwitchTimer = 0;
    if (pageSwitchResolve) { pageSwitchResolve(false); pageSwitchResolve = null; }
    if (pageSwitchFrame) cancelAnimationFrame(pageSwitchFrame);
    pageSwitchFrame = 0;
  }
  function cancelPageMotion() {
    cancelPageWait();
    pageChangePromise = null;
    pageSwitching = false;
    surface.inert = false;
    surface.classList.remove('notes-page-switching');
  }
  function changePage(value) {
    const next = Number(value);
    if (!Number.isInteger(next) || next < 1 || next > NOTES_PAGE_MAX || archiving || !pageUsable()) return Promise.resolve(false);
    if (next === requestedPage && pageChangePromise) return pageChangePromise;
    pageChangePromise = null;
    requestedPage = next;
    const sequence = ++pageSequence;
    pagePalette?.close(false, true);
    // Match Study: the rail follows input now, independently of data/IME handoff.
    // Retarget the existing fade without briefly revealing the departing page.
    cancelPageWait();
    renderPageRail();
    pageRequests.forEach((request, page) => { if (page !== next && page !== currentPage) request.controller.abort(); });
    if (next === currentPage) { cancelPageMotion(); return Promise.resolve(true); }
    const promise = performPageChange(next, sequence).finally(() => {
      if (pageChangePromise === promise) pageChangePromise = null;
    });
    pageChangePromise = promise;
    return promise;
  }
  async function performPageChange(next, sequence) {
    try {
      await finishNoteEdit(true);
      if (sequence !== pageSequence || !pageUsable()) return false;
      pageSwitching = true;
      surface.inert = true;
      cancelActiveGesture();
      cancelNoteInertia(true);
      cancelViewPanInertia(); cancelZoom(true); clearViewArrowKeys();
      cancelCollapse(); cancelExpand(); closeNoteSearch();
      if (!surface.classList.contains('notes-page-switching')) surface.classList.add('notes-page-switching');
      // A single fade stays in place throughout a burst. Only its commit deadline
      // is renewed, while the final target loads in parallel.
      const faded = prefersReduced ? Promise.resolve(true) : new Promise((resolve) => {
        pageSwitchResolve = resolve;
        pageSwitchTimer = window.setTimeout(() => { pageSwitchTimer = 0; pageSwitchResolve = null; resolve(true); }, 150);
      });
      const [state, ready] = await Promise.all([readPage(next), faded]);
      if (!ready) return false;
      if (sequence !== pageSequence || !pageUsable()) return false;
      flushSave().catch(() => undefined);
      flushViewSave();
      rememberPage();
      stopEdgeRefresh();
      if (editRefreshFrame) cancelAnimationFrame(editRefreshFrame);
      editRefreshFrame = 0;
      currentPage = next;
      notes = state.notes; edges = state.edges; arrows = state.arrows;
      history = state.history; redoStack = state.redoStack;
      loaded = true; touched = false;
      expandedStack = null; activeNoteId = null; keyboardBrowseActive = false;
      lastPointer = null;
      restoreView(); syncWorldTransform();
      renderAll();
      try { localStorage.setItem(NOTES_PAGE_KEY, String(next)); } catch (e) {}
      renderPageRail();
      const reveal = () => {
        pageSwitchFrame = 0;
        if (sequence !== pageSequence) return;
        pageSwitching = false;
        surface.inert = false;
        surface.classList.remove('notes-page-switching');
      };
      if (prefersReduced) reveal();
      else pageSwitchFrame = requestAnimationFrame(reveal);
      if (state.dirty) flushSave().catch(() => undefined);
      return true;
    } catch (error) {
      if (sequence === pageSequence) {
        cancelPageMotion(); requestedPage = currentPage;
        renderPageRail();
        if (error.name !== 'AbortError' && pageUsable()) reportError(error);
      }
      return false;
    }
  }

  // The same rail surfaces/timing as Study, with an independent controller and
  // a central gap reserved for Quick Notes controls.
  const pageRail = notesView.querySelector('[data-role="notes-page-rail"]');
  const pageOrb = notesView.querySelector('[data-role="notes-page-orb"]');
  const pageScrollers = ['top', 'bottom'].map((name) => notesView.querySelector('[data-role="notes-page-' + name + '"]'));
  const pageLists = ['top', 'bottom'].map((name) => notesView.querySelector('[data-role="notes-page-' + name + '-list"]'));
  const notesConsole = notesView.querySelector('[data-role="notes-console"]');
  const pageButtons = new Map();
  const allowedPageColors = new Set((window.RelatumStudyPalette?.COLORS || []).map((item) => item.value));
  let pageColors = {};
  try {
    const raw = JSON.parse(localStorage.getItem(NOTES_PAGE_COLORS_KEY) || 'null');
    if (raw && raw.version === 1 && raw.colors && typeof raw.colors === 'object') {
      Object.keys(raw.colors).forEach((key) => {
        if (/^[1-9]\d?$/.test(key) && allowedPageColors.has(raw.colors[key]) && raw.colors[key]) pageColors[key] = raw.colors[key];
      });
    }
  } catch (e) {}
  let railOver = false;
  let railNear = false;
  let railFrame = 0;
  let orbFrame = 0;
  let orbTimer = 0;
  let orbSettleUntil = 0;
  let pageWheelAccum = 0;
  let pageWheelTimer = 0;
  let activateFrame = 0;
  const pagePalette = window.RelatumStudyPalette?.createPopoverController({
    reducedMotion: prefersReduced, translate: T,
    onClose() { revealPageRail(railOver || railNear); },
  });
  function consoleOpen() { return !!(notesConsole && notesConsole.classList.contains('is-open')); }
  function revealPageRail(visible) {
    if (!pageRail) return;
    const enabled = pageUsable() && !consoleOpen() && !interacting && !archiving;
    const focused = pageRail.contains(document.activeElement);
    pageRail.inert = !enabled;
    pageRail.classList.toggle('revealed', enabled && (!!visible || focused || !!pagePalette?.isOpen()));
  }
  function positionPageOrb(fromScroll) {
    if (!pageRail || !pageUsable() || (fromScroll && performance.now() < orbSettleUntil)) return;
    const active = pageButtons.get(requestedPage);
    if (!active) return;
    const railRect = pageRail.getBoundingClientRect(), rect = active.getBoundingClientRect();
    const color = pageColors[requestedPage] || '';
    if (color) { pageOrb.dataset.taskPageColor = color; pageOrb.style.setProperty('--task-page-color', color); }
    else { delete pageOrb.dataset.taskPageColor; pageOrb.style.removeProperty('--task-page-color'); }
    pageOrb.style.opacity = rect.bottom > railRect.top && rect.top < railRect.bottom ? '1' : '0';
    pageOrb.style.transform = 'translate3d(0,' + (rect.top - railRect.top) + 'px,0)';
  }
  function renderPageRail() {
    if (!pageRail || !pageUsable()) return;
    const capacity = pageScrollers.reduce((sum, scroller) => sum + Math.max(1, Math.floor((scroller.clientHeight + 6) / 40)), 0);
    let highest = Math.max(highestPage, requestedPage);
    Object.keys(pageColors).forEach((page) => { highest = Math.max(highest, Number(page)); });
    pageStates.forEach((state, page) => {
      if (state.notes?.length || state.arrows?.length) highest = Math.max(highest, page);
    });
    const total = Math.min(NOTES_PAGE_MAX, Math.max(capacity, highest));
    const topCount = Math.ceil(total / 2);
    const focusedPage = pageRail.contains(document.activeElement) ? Number(document.activeElement.dataset.notePage) : 0;
    for (let page = 1; page <= total; page++) {
      let button = pageButtons.get(page);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button'; button.className = 'study-task-page-button';
        button.dataset.notePage = String(page); button.textContent = String(page);
        pageButtons.set(page, button);
      }
      const host = pageLists[page <= topCount ? 0 : 1];
      if (button.parentElement !== host) host.appendChild(button);
      const active = page === requestedPage;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
      const label = T('速记第 ' + page + ' 页');
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
      const color = pageColors[page] || '';
      if (color) { button.dataset.taskPageColor = color; button.style.setProperty('--task-page-color', color); }
      else { delete button.dataset.taskPageColor; button.style.removeProperty('--task-page-color'); }
    }
    pageButtons.forEach((button, page) => { if (page > total) { button.remove(); pageButtons.delete(page); } });
    const active = pageButtons.get(requestedPage), scroller = active?.closest('.study-task-page-scroll');
    if (scroller) {
      if (active.offsetTop < scroller.scrollTop) scroller.scrollTop = active.offsetTop;
      else if (active.offsetTop + active.offsetHeight > scroller.scrollTop + scroller.clientHeight) {
        scroller.scrollTop = active.offsetTop + active.offsetHeight - scroller.clientHeight;
      }
    }
    if (focusedPage) (pageButtons.get(focusedPage) || active)?.focus({ preventScroll: true });
    if (orbFrame) cancelAnimationFrame(orbFrame);
    window.clearTimeout(orbTimer);
    orbFrame = requestAnimationFrame(() => {
      orbFrame = 0;
      if (!pageUsable()) return;
      const duration = prefersReduced ? 0 : (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--start-orb-ms')) || 239);
      orbSettleUntil = performance.now() + duration + 10;
      positionPageOrb(false);
      orbTimer = window.setTimeout(() => { orbTimer = 0; positionPageOrb(false); }, duration + 20);
    });
    revealPageRail(railNear || railOver);
  }
  function schedulePageRail() {
    if (!pageUsable() || railFrame) return;
    railFrame = requestAnimationFrame(() => { railFrame = 0; renderPageRail(); });
  }
  const railObserver = pageRail && typeof ResizeObserver === 'function' ? new ResizeObserver(schedulePageRail) : null;
  function stopPageRail() {
    if (railFrame) cancelAnimationFrame(railFrame);
    if (orbFrame) cancelAnimationFrame(orbFrame);
    if (activateFrame) cancelAnimationFrame(activateFrame);
    activateFrame = 0;
    railFrame = orbFrame = 0;
    window.clearTimeout(orbTimer); window.clearTimeout(pageWheelTimer);
    orbTimer = pageWheelTimer = 0; pageWheelAccum = 0;
    railOver = railNear = false;
    if (railObserver) railObserver.disconnect();
    pagePalette?.close(false, true);
    if (pageRail) { pageRail.classList.remove('revealed'); pageRail.inert = true; }
  }
  function inPageRailHotZone(event) {
    const rect = notesView.getBoundingClientRect();
    return event.clientX <= rect.right && event.clientX >= rect.right - NOTES_PAGE_WHEEL_REACH
      && Math.abs(event.clientY - rect.top - rect.height / 2) > 71;
  }
  function isPageRailWheel(event) {
    return !!pageRail && !consoleOpen() && !interacting && !archiving
      && !event.ctrlKey && !event.metaKey && !!event.deltaY
      && Math.abs(event.deltaX) <= Math.abs(event.deltaY) && inPageRailHotZone(event);
  }
  if (pageRail) {
    pageRail.addEventListener('click', (event) => {
      const button = event.target.closest('[data-note-page]');
      if (button) { event.preventDefault(); changePage(Number(button.dataset.notePage)); }
    });
    pageRail.addEventListener('contextmenu', (event) => {
      const button = event.target.closest('[data-note-page]');
      if (!button || !pagePalette) return;
      event.preventDefault(); event.stopPropagation();
      if (pagePalette.getTrigger() === button) { pagePalette.close(true); return; }
      const page = Number(button.dataset.notePage), rect = button.getBoundingClientRect();
      pagePalette.open(button, event.clientX || rect.right, event.clientY || rect.bottom, {
        currentColor: pageColors[page] || '', label: T('选择颜色'),
        pick(value) {
          if (value && allowedPageColors.has(value)) pageColors[page] = value; else delete pageColors[page];
          try { localStorage.setItem(NOTES_PAGE_COLORS_KEY, JSON.stringify({ version: 1, colors: pageColors })); } catch (e) {}
          renderPageRail();
        },
      });
      revealPageRail(true);
    });
    const onPageRailWheel = (event) => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY) return;
      // 在阈值累计及候选输入交接之前就停止旧缩放，不等到真正换页。
      freezeViewForPageWheel();
      const direction = event.deltaY > 0 ? 1 : -1;
      const scroller = event.target.closest('.study-task-page-scroll');
      if (scroller) {
        const max = scroller.scrollHeight - scroller.clientHeight;
        if (direction > 0 ? scroller.scrollTop < max - 1 : scroller.scrollTop > 1) {
          event.stopPropagation(); return;
        }
      }
      event.preventDefault(); event.stopPropagation();
      pageWheelAccum += event.deltaY;
      window.clearTimeout(pageWheelTimer);
      pageWheelTimer = window.setTimeout(() => { pageWheelTimer = 0; pageWheelAccum = 0; }, 200);
      if (Math.abs(pageWheelAccum) < 24) return;
      const next = requestedPage + (pageWheelAccum > 0 ? 1 : -1);
      pageWheelAccum = 0;
      changePage(next);
    };
    pageRail.addEventListener('wheel', onPageRailWheel, { passive: false });
    // 页栏外的右缘滚轮也先切页，不能继续落到台面的缩放监听。
    notesView.addEventListener('wheel', (event) => {
      if (!loaded || !pageUsable() || event.defaultPrevented) return;
      if (pageRail.contains(event.target)
        || event.target.closest('.notes-console,button,input,select,textarea,[contenteditable="true"],[contenteditable="plaintext-only"],[role="dialog"]')) return;
      if (!isPageRailWheel(event)) return;
      railNear = true;
      revealPageRail(true);
      onPageRailWheel(event);
    }, { passive: false, capture: true });
    pageRail.addEventListener('pointerenter', () => { railOver = true; revealPageRail(true); });
    pageRail.addEventListener('pointerleave', () => { railOver = false; revealPageRail(railNear); });
    pageRail.addEventListener('focusin', () => revealPageRail(true));
    pageRail.addEventListener('focusout', (event) => { if (!pageRail.contains(event.relatedTarget)) revealPageRail(railOver || railNear); });
    pageRail.addEventListener('keydown', (event) => {
      const button = event.target.closest('[data-note-page]');
      if (!button || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const page = Number(button.dataset.notePage);
      const next = event.key === 'Home' ? 1 : event.key === 'End' ? pageButtons.size : page + (event.key === 'ArrowDown' ? 1 : -1);
      pageButtons.get(next)?.focus({ preventScroll: false });
    });
    pageScrollers.forEach((scroller) => scroller.addEventListener('scroll', () => {
      if (orbFrame || !pageUsable()) return;
      orbFrame = requestAnimationFrame(() => { orbFrame = 0; positionPageOrb(true); });
    }, { passive: true }));
    notesView.addEventListener('pointermove', (event) => {
      if (!pageUsable() || (event.pointerType && !['mouse', 'pen'].includes(event.pointerType))) return;
      railNear = event.clientX >= window.innerWidth - NOTES_PAGE_WHEEL_REACH && inPageRailHotZone(event);
      revealPageRail(railNear || railOver);
    }, { passive: true });
    notesView.addEventListener('pointerleave', () => { railNear = false; revealPageRail(railOver); });
  }
  document.addEventListener('pointerdown', (event) => {
    if (pagePalette?.isOpen() && !pagePalette.getElement().contains(event.target) && !pageRail?.contains(event.target)) pagePalette.close(false);
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pagePalette?.isOpen()) { event.preventDefault(); event.stopPropagation(); pagePalette.close(true); }
  }, true);
  document.addEventListener('canvas:notes-consolechange', (event) => {
    if (event.detail?.open) pagePalette?.close(false, true);
    revealPageRail(railNear || railOver);
  });
  document.addEventListener('relatum:languagechange', schedulePageRail);
  window.addEventListener('resize', schedulePageRail, { passive: true });

  function cancelPreload() {
    if (!preloadHandle) return;
    if (preloadUsesIdle && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(preloadHandle);
    } else {
      window.clearTimeout(preloadHandle);
    }
    preloadHandle = 0;
    preloadUsesIdle = false;
  }

  // 起步页稳定后在隐藏状态读取并构建速记墙；真正翻入页面时只需校准连线几何。
  function schedulePreload() {
    if (window.RelatumFeatureRuntime?.preloadEnabled === false) return;
    if (window.RelatumPageLayout?.canPreload('canvas', 'notes') === false) return;
    if (preloadHandle || loaded || loading) return;
    const warm = () => {
      preloadHandle = 0;
      preloadUsesIdle = false;
      if (window.RelatumPageLayout?.canPreload('canvas', 'notes') === false) return;
      load(true).catch(() => undefined);
    };
    preloadUsesIdle = typeof window.requestIdleCallback === 'function';
    preloadHandle = preloadUsesIdle
      ? window.requestIdleCallback(warm, { timeout: 1500 })
      : window.setTimeout(warm, 600);
  }
  document.addEventListener('relatum:page-layout', event => {
    if (event.detail.workspace !== 'canvas') return;
    if (window.RelatumPageLayout.canPreload('canvas', 'notes')) schedulePreload(); else cancelPreload();
  });

  // ── 当前页归档（长按速记图标触发）──
  // 有名字的便签搬进「学习归档」，无名的丢弃；只清空当前页。
  // 后端已完成归档，因此只清除此页历史，不能再撤销回填。
  function archive() {
    if (archivePromise) return archivePromise;
    archiving = true;
    ++pageSequence; requestedPage = currentPage; cancelPageMotion();
    renderPageRail();
    pageRequests.forEach((request, page) => { if (page !== currentPage) request.controller.abort(); });
    archivePromise = (async () => {
      await finishNoteEdit(true);
      if (!loaded && !(await load())) throw new Error(T('读取速记失败，请重试'));
      cancelActiveGesture();
      cancelNoteInertia(true); cancelViewPanInertia(); cancelZoom(true); clearViewArrowKeys();
      cancelCollapse(); cancelExpand(); closeNoteSearch();
      if (!notes.length && !arrows.length) return { ok: true, empty: true, count: 0 };
      await flushSave();
      const page = currentPage;
      const json = await postNotes('/api/notes-archive', JSON.stringify({ notePage: page, notes: notes.map((n) => Object.assign({}, n)) }));
      cancelNoteInertia(false);
      notes = [];
      edges = [];
      arrows = [];
      history = []; redoStack = [];                // 归档不可撤销
      expandedStack = null;
      activeNoteId = null; keyboardBrowseActive = false;
      const state = rememberPage();
      state.dirty = false; state.revision++;
      highestPage = normalizePage(json.highestPage);
      pageMetadataEpoch++;
      renderEdges();
      const els = Array.from(surface.querySelectorAll('.sticky-note'));
      noteElements.clear();
      if (prefersReduced || !els.length || !pageUsable()) {
        els.forEach((el) => el.remove());
      } else {
        els.forEach((el, i) => {
          el.style.animationDelay = Math.min(i * 26, 360) + 'ms';
          el.classList.add('note-leaving');
        });
        archiveMotionTimer = window.setTimeout(() => { archiveMotionTimer = 0; els.forEach((el) => el.remove()); }, 660);
      }
      renderPageRail();
      document.dispatchEvent(new CustomEvent('canvas:data-changed', {
        detail: { source: 'notes', path: '/api/notes-archive' },
      }));
      return json;
    })().finally(() => {
      archiving = false;
      archivePromise = null;
      revealPageRail(railNear || railOver);
    });
    return archivePromise;
  }

  function deactivate() {
    notesRuntimeActive = false;
    ++pageSequence; requestedPage = currentPage;
    const frozen = pageSwitching ? getComputedStyle(surface) : null;
    const frozenOpacity = frozen?.opacity, frozenTransform = frozen?.transform;
    cancelPageMotion();
    if (frozen) {
      surface.style.transition = 'none'; surface.style.opacity = frozenOpacity; surface.style.transform = frozenTransform;
    }
    pageRequests.forEach((request, page) => { if (page !== currentPage) request.controller.abort(); });
    finishNoteEdit(false);
    if (editRefreshFrame) cancelAnimationFrame(editRefreshFrame);
    editRefreshFrame = 0;
    cancelActiveGesture();
    cancelNoteInertia(true);
    cancelViewPanInertia();
    cancelZoom(true);
    clearViewArrowKeys();
    cancelCollapse();
    cancelExpand();
    closeNoteSearch();
    interacting = false;
    spaceHeld = false;
    surface.classList.remove('space-ready', 'panning');
    stopEdgeRefresh();
    stopPageRail();
    window.clearTimeout(archiveMotionTimer); archiveMotionTimer = 0;
    surface.querySelectorAll('.note-leaving').forEach((el) => el.remove());
    flushDirtyPages();
    if (viewSaveTimer) flushViewSave();
  }

  window.CanvasNotes = {
    async reviewSource(ref){
      await this.activate();
      if(ref.page!==currentPage)await changePage(ref.page);
      const item=notes.find(n=>n.id===ref.id);
      if(item){setActiveNote(item);focusActiveNote();}
    },
    async beforeLeave() {
      await finishNoteEdit(true);
      await flushSave();
      await Promise.all([...pageStates.values()].filter(state => state.loaded && state.dirty).map(savePage));
      return true;
    },
    activate() {
      cancelPreload();
      const ready = loaded ? Promise.resolve(true) : load();
      return ready.then((ok) => {
        if (!ok) return false;
        if (!pageUsable()) return true;
        if (notesRuntimeActive) return true;
        notesRuntimeActive = true;
        notesDock?.revealFixedColor();
        surface.style.transition = ''; surface.style.opacity = ''; surface.style.transform = '';
        // 隐藏预渲染时 content-visibility 会跳过尺寸计算；页面显现后重算一次端点。
        stopEdgeRefresh();
        if (noteElements.size !== notes.length) renderAll();
        else relayout();
        if (railObserver) railObserver.observe(pageRail);
        renderPageRail();
        const sequence = pageSequence;
        if (activateFrame) cancelAnimationFrame(activateFrame);
        activateFrame = window.requestAnimationFrame(() => {
          activateFrame = 0;
          if (pageUsable() && sequence === pageSequence) renderEdges();
        });
        return true;
      });
    },
    deactivate,
    archive,
    count() { return notes.length; },
    getPage() { return currentPage; },
    changePage,
    setInertia(value) { return setNoteInertia(value, true); },
    getInertia() { return noteInertia; },
    setStackHoverDelay(value) {
      const n = Number(value);
      if (!Number.isFinite(n)) return stackHoverDelay;
      stackHoverDelay = Math.max(STACK_HOVER_DELAY_MIN, Math.min(STACK_HOVER_DELAY_MAX, Math.round(n / 20) * 20));
      try { localStorage.setItem(STACK_HOVER_DELAY_KEY, String(stackHoverDelay)); } catch (e) {}
      return stackHoverDelay;
    },
    getStackHoverDelay() { return stackHoverDelay; },
    setCreateBrowseShortcutsDisabled(disabled) {
      createBrowseShortcutsDisabled = disabled !== false;
      if (createBrowseShortcutsDisabled) {
        closeNoteSearch();
        stopKeyboardBrowse();
      }
      return createBrowseShortcutsDisabled;
    },
    getCreateBrowseShortcutsDisabled() { return createBrowseShortcutsDisabled; },
    fitAll: fitAllNotes,
    resetView,
  };

  document.addEventListener('start:viewchange', (event) => {
    if (!event.detail || event.detail.current !== 'notes') deactivate();
  });
  document.addEventListener('relatum:start-workspacechange', (event) => {
    if (!event.detail || event.detail.workspace !== 'canvas') deactivate();
    else if (pageUsable()) window.CanvasNotes.activate();
  });
  function syncVisibility() {
    if (!pageUsable()) deactivate();
    else window.CanvasNotes.activate();
  }
  document.addEventListener('visibilitychange', syncVisibility);
  window.addEventListener('canvasdesktop:visibility', syncVisibility);
  window.addEventListener('pageshow', syncVisibility);
  try {
    window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (event) => {
      prefersReduced = event.matches;
      if (!prefersReduced) return;
      cancelNoteInertia(true); cancelViewPanInertia(); cancelZoom(true); clearViewArrowKeys();
      pagePalette?.close(false, true);
      if (pageSwitchResolve) {
        window.clearTimeout(pageSwitchTimer); pageSwitchTimer = 0;
        const resolve = pageSwitchResolve; pageSwitchResolve = null; resolve(true);
      }
    });
  } catch (e) {}
  const notesDock = bindNotesDock();
  schedulePreload();
})();
