(function () {
  'use strict';

  const root = document.querySelector('[data-role="review-view"]');
  if (!root) return;
  const controls = window.RelatumReviewControls.createManager(root);
  let cardDeckControl = null;

  const PRAISE = {
    remembered: '记得 √',
    vague: '模糊 ~',
    forgot: '不会 ×',
  };
  const STATUS_LABELS = {
    active: '复习中',
    suspended: '已暂停',
    archived: '已归档',
  };

  const sessionEl = root.querySelector('[data-role="review-session"]');
  const libraryEl = root.querySelector('[data-role="review-library"]');
  const emptyEl = root.querySelector('[data-role="review-empty"]');
  const contentEl = root.querySelector('[data-role="review-content"]');
  const totalEl = root.querySelector('[data-role="review-total"]');
  const seenEl = root.querySelector('[data-role="review-seen"]');
  const totalLabelEl = root.querySelector('[data-role="review-total-label"]');
  const seenLabelEl = root.querySelector('[data-role="review-seen-label"]');
  const maturityEl = root.querySelector('[data-role="review-maturity"]');
  const countEl = root.querySelector('[data-role="review-count"]');
  const relearnEl = root.querySelector('[data-role="review-relearning"]');
  const retryEl = root.querySelector('[data-role="review-save-retry"]');
  const retryButton = root.querySelector('[data-action="review-mark-retry"]');
  const promptEl = root.querySelector('[data-role="review-prompt"]');
  const notesEl = root.querySelector('[data-role="review-notes"]');
  const draftEl = root.querySelector('[data-role="review-draft"]');
  const answerPillEl = root.querySelector('[data-role="review-answer-pill"]');
  const answerRevealEl = root.querySelector('[data-role="review-answer-reveal"]');
  const answerWrap = root.querySelector('.review-answer-wrap');
  const nextLabelEl = root.querySelector('[data-role="review-next-label"]');
  const nextShortcutEl = root.querySelector('[data-role="review-next-shortcut"]');
  const ratingButtons = Array.from(root.querySelectorAll('.review-rating-group button'));
  const grades = ['forgot','vague','remembered','easy'];
  const actionButton = name => root.querySelector('[data-action="review-'+name+'"]');
  let practice = null, lastUndo = '', nextTime = '', learned = 0, extraToday = 0;
  const simpleGrades = ['remembered','forgot'];
  const advanced = () => reviewMode === 'scheduled' && reviewPreferences.ratingMode === 'advanced';
  const activeGrades = () => advanced() ? grades : simpleGrades;
  const mustReveal = () => advanced() && reviewPreferences.requireAnswer && !answerRevealed;
  let practiceBusy = false, shownAt = 0, wakeTimer, examTimer;
  const nextButtons = Array.from(root.querySelectorAll('[data-action="review-next"]'));
  const actionsEl = root.querySelector('.review-actions');
  const cardDeckEl = root.querySelector('[data-role="review-card-deck"]');
  const cardTagsEl = root.querySelector('[data-role="review-card-tags"]');
  const scopeSelectEl = root.querySelector('[data-role="review-scope-select"]');
  const sessionProgressEl = root.querySelector('[data-role="review-session-progress"]');
  const libraryListEl = root.querySelector('[data-role="review-library-list"]');
  let windowedLibrary = null;
  const libraryRows = new Map();
  let libraryAnimateNewItems = false;
  let libraryNeedsRender = false;
  let reviewPageHidden = false;
  const libraryEmptyEl = root.querySelector('[data-role="review-library-empty"]');
  const libraryCountEl = root.querySelector('[data-role="review-library-count"]');
  const searchEl = root.querySelector('[data-role="review-search"]');
  const statusFilterButtons = Array.from(root.querySelectorAll('[data-action="review-status-filter"]'));
  const deckFilterSelectEl = root.querySelector('[data-role="review-deck-filter-select"]');
  const deckEditCurrentEl = root.querySelector('[data-role="review-deck-edit-current"]');
  const batchModeEl = root.querySelector('[data-role="review-batch-mode"]');
  const batchBarEl = root.querySelector('[data-role="review-batch-bar"]');
  const selectAllEl = root.querySelector('[data-role="review-select-all"]');
  const selectVisibleEl = root.querySelector('[data-role="review-select-visible"]');
  const selectedCountEl = root.querySelector('[data-role="review-selected-count"]');
  const batchDeckEl = root.querySelector('[data-role="review-batch-deck"]');
  const batchStatusEl = root.querySelector('[data-role="review-batch-status"]');
  const batchDeleteEl = root.querySelector('[data-role="review-batch-delete"]');
  const dialogEl = root.querySelector('[data-role="review-card-dialog"]');
  const formEl = root.querySelector('[data-role="review-card-form"]');
  const dialogTitleEl = root.querySelector('[data-role="review-dialog-title"]');
  const deleteEl = root.querySelector('[data-role="review-card-delete"]');
  const saveEl = root.querySelector('[data-role="review-card-save"]');
  const cardMoreEl = root.querySelector('[data-role="review-card-more"]');
  const cardDeckPickerEl = root.querySelector('[data-role="review-card-deck-picker"]');
  const cardDeckInputEl = root.querySelector('input[name="deckName"]');
  const cardDeckStateEl = root.querySelector('[data-role="review-card-deck-state"]');
  const deckDialogEl = root.querySelector('[data-role="review-deck-dialog"]');
  const deckFormEl = root.querySelector('[data-role="review-deck-form"]');
  const deckDialogTitleEl = root.querySelector('[data-role="review-deck-dialog-title"]');
  const deckDeleteEl = root.querySelector('[data-role="review-deck-delete"]');
  const deckSaveEl = root.querySelector('[data-role="review-deck-save"]');
  const settingsDialogEl = root.querySelector('[data-role="review-settings-dialog"]');
  const settingsFormEl = root.querySelector('[data-role="review-settings-form"]');
  const settingsSaveEl = root.querySelector('[data-role="review-settings-save"]');
  const helpDialogEl = root.querySelector('[data-role="review-help-dialog"]');
  const helpTitleEl = root.querySelector('[data-role="review-help-title"]');
  const scheduledHelpEl = root.querySelector('[data-role="review-help-scheduled"]');
  const freeHelpEl = root.querySelector('[data-role="review-help-free"]');
  const libraryHelpDialogEl = root.querySelector('[data-role="review-library-help-dialog"]');

  const REVIEW_MODE_KEY = 'canvas:reviewMode:v1';
  const REVIEW_PREFERENCES_KEY = 'canvas:reviewPreferences:v1';
  let reviewPreferences = readReviewPreferences();
  root.dataset.doubleClickSticky = String(reviewPreferences.doubleClickSticky);
  let currentToast = null;
  let pool = [];
  let libraryCards = [];
  let reviewDecks = [];
  let reviewScopes = [];
  let reviewSettings = {
    scopeMode: 'all', scopeDeckId: '', sessionLimit: 20,
    orderMode: 'random', requireReveal: false,
  };
  let uncategorizedCount = 0;
  let activeDeckFilter = 'all';
  let activeStatusFilter = 'all';
  let libraryBatchMode = false;
  const selectedCardIds = new Set();
  let visibleLibraryIds = [];
  let current = null;
  let dueCount = 0;
  let activeCount = 0;
  let completedToday = 0;
  let sessionInitialCount = 0;
  let sessionReviewedCount = 0;
  let scheduledLoop = null;
  const groupLoop = () => reviewMode === 'free' ? null : practice ? practice.loop : scheduledLoop;
  const loopUndo = () => groupLoop()?.undo || (!practice && !scheduledLoop ? lastUndo : '');
  const newRequest = () => window.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2);
  const loopFields = loop => loop ? {loopId:loop.id,revision:loop.revision} : {};
  let answerRevealed = false;
  let loaded = false;
  let loadedDay = '';
  let loading = false;
  let poolPromise = null;
  let poolLoadSequence = 0;
  let sessionGeneration = 0;
  let statsSequence = 0;
  let pendingRating = null;
  let feedback = null;
  const heldReviewKeys = new Set();
  const continueKeys = new Set(['1', '2', '3', '4', 'n', 'd', ' ', 'enter']);
  let preloadHandle = 0;
  let preloadUsesIdle = false;
  let preloadPromise = null;
  let libraryLoaded = false;
  let compactLibrary=false, libraryPage=0, pageVersion=0, pageSearch='', matches=null;
  const pageSize=400;
  const pager=document.createElement('div');
  pager.className='review-pagination';
  libraryListEl.before(pager);
  pager.hidden=true;
  let libraryRenderedDay = '';
  let libraryLoading = false;
  let marking = false;
  let celebratePulse = false;
  let reviewMode = storedReviewMode();
  let freeQueue = [];
  let freeQueueIndex = 0;
  let freeModel = null;
  let freeCurrentId = '';
  let freeSeenCount = 0;
  let freeInitialized = false;
  let viewMode = 'session';
  let dialogCloseTimer = 0;
  let deleteArmTimer = 0;
  let deleteArmed = false;
  let deckDialogCloseTimer = 0;
  let deckDeleteArmTimer = 0;
  let deckDeleteArmed = false;
  let batchDeleteArmTimer = 0;
  let batchDeleteArmed = false;
  let batchBarCloseTimer = 0;
  let panelTransitionTimer = 0;
  let libraryFilterTimer = 0;
  let libraryItemEnterTimer = 0;
  let libraryEmptyEnterTimer = 0;
  let settingsDialogCloseTimer = 0;
  let helpDialogCloseTimer = 0;
  let libraryHelpDialogCloseTimer = 0;
  const dialogEnterFrames = new WeakMap();
  let importLoader = null;
  let importController = null;
  let importOpenSequence = 0;
  let mathQueue = Promise.resolve();
  const pendingMathElements = new Set();
  let mathReadyTimer = 0;
  let mathReadyTries = 0;
  let mathLoadHandle = 0;
  let mathLoadUsesIdle = false;
  let seenAnimation = null;
  const plusOneTimers = new Map();

  function setText(node, value) {
    if (node && node.textContent !== value) node.textContent = value;
  }

  function setAttribute(node, name, value) {
    if (node && node.getAttribute(name) !== value) node.setAttribute(name, value);
  }

  function tr(source) {
    if (window.RelatumI18n && typeof window.RelatumI18n.t === 'function') {
      return window.RelatumI18n.t(source);
    }
    return source;
  }

  function todayStr() {
    const d = new Date();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + month + '-' + day;
  }

  function storedReviewMode() {
    try {
      return localStorage.getItem(REVIEW_MODE_KEY) === 'free' ? 'free' : 'scheduled';
    } catch (error) {
      return 'scheduled';
    }
  }

  function persistReviewMode() {
    try { localStorage.setItem(REVIEW_MODE_KEY, reviewMode); } catch (error) {}
  }

  function readReviewPreferences() {
    let stored, legacyQuick;
    try {
      stored = JSON.parse(localStorage.getItem(REVIEW_PREFERENCES_KEY));
      legacyQuick = localStorage.getItem('canvas:reviewQuick:v1');
    } catch (_) {}
    const requireAnswer = typeof stored?.requireAnswer === 'boolean' ? stored.requireAnswer : legacyQuick === '0';
    return {
      ratingMode: stored?.ratingMode === 'advanced' ? 'advanced' : 'simple',
      simpleAutoReveal: stored?.simpleAutoReveal !== false,
      repeatMissed: stored?.repeatMissed !== false,
      requireAnswer,
      afterRating: !requireAnswer && (typeof stored?.afterRating === 'boolean'
        ? stored.afterRating : legacyQuick === '1' && stored?.autoRevealAnswer !== false),
      showIntervals: stored?.showIntervals !== false,
      doubleClickSticky: stored?.doubleClickSticky === true,
      hideTextTips: typeof stored?.hideTextTips === 'boolean' ? stored.hideTextTips : true,
      autoRevealAnswer: typeof stored?.autoRevealAnswer === 'boolean' ? stored.autoRevealAnswer : true,
    };
  }

  function applyReviewPreferences(next) {
    reviewPreferences = next;
    root.dataset.doubleClickSticky = String(next.doubleClickSticky);
    try { localStorage.setItem(REVIEW_PREFERENCES_KEY, JSON.stringify(next)); } catch (_) {}
    if (next.hideTextTips && currentToast?.kind === 'info') {
      const notice = currentToast;
      if (notice.el.firstChild === notice.text && notice.el.childNodes.length === 1) notice.el.classList.remove('show');
      clearTimeout(toast._timer);
      currentToast = null;
    }
  }

  function toast(message, kind = 'info') {
    if (kind === 'info' && reviewPreferences.hideTextTips) return;
    const dialog = root.querySelector('.study-dialog.show[popover]');
    const el = dialog ? dialog.querySelector('.toast') || element(dialog,'div')
      : document.querySelector('[data-role="study-toast"]') || document.querySelector('[data-role="toast"]');
    if (dialog) el.classList.add('toast');
    if (!el) return;
    // A shared toast can be replaced by another workspace. Only dismiss our
    // own text node, even when another caller happens to use the same wording.
    const notice = { el, kind, text: document.createTextNode(tr(message)) };
    el.replaceChildren(notice.text);
    currentToast = notice;
    el.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      if (el.firstChild === notice.text && el.childNodes.length === 1) el.classList.remove('show');
      if (currentToast === notice) currentToast = null;
    }, 2200);
  }

  async function readJson(url) {
    const resp = await fetch(url, url==='/api/review-cards'?{headers:{'X-Review-Manifest':'1'}}:undefined);
    const json = await resp.json();
    if (!resp.ok) throw new Error((json && json.error) || '请求失败');
    return json;
  }

  async function post(url, payload) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    const json = await resp.json();
    if (!resp.ok) {
      const error = new Error((json && json.error) || '请求失败');
      error.status = resp.status;
      error.code = json && json.code;
      error.variants = json?.variants;
      throw error;
    }
    return json;
  }

  function ensureMathJax() {
    if (window.MathJax && typeof window.MathJax.typesetPromise === 'function') return;
    if (document.querySelector('script[data-review-mathjax]') || mathLoadHandle) return;
    if (!window.MathJax || typeof window.MathJax !== 'object') {
      window.MathJax = {
        tex: {
          inlineMath: [['$', '$'], ['\\(', '\\)']],
          displayMath: [['$$', '$$'], ['\\[', '\\]']],
          processEscapes: true,
          tags: 'ams',
          // 复习先加载时，笔记会复用同一个 MathJax 实例。
          macros: {
            oiint: '\\mathop{∯}\\nolimits',
            oiiint: '\\mathop{∰}\\nolimits',
          },
        },
        startup: { typeset: false },
      };
    }
    const load = function () {
      mathLoadHandle = 0;
      if (document.querySelector('script[data-review-mathjax]')) return;
      const script = document.createElement('script');
      script.src = 'vendor/mathjax/tex-mml-chtml.js';
      script.async = true;
      script.dataset.reviewMathjax = '1';
      script.addEventListener('error', function () { console.warn('[复习] MathJax 加载失败'); });
      document.head.appendChild(script);
    };
    mathLoadUsesIdle = typeof window.requestIdleCallback === 'function';
    mathLoadHandle = mathLoadUsesIdle
      ? window.requestIdleCallback(load, { timeout: 1200 })
      : window.setTimeout(load, 200);
  }

  function cancelMathLoadSchedule() {
    if (!mathLoadHandle) return;
    if (mathLoadUsesIdle && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(mathLoadHandle);
    } else {
      window.clearTimeout(mathLoadHandle);
    }
    mathLoadHandle = 0;
  }

  function queueWhenMathReady(el) {
    pendingMathElements.add(el);
    if (mathReadyTimer) return;
    const poll = function () {
      mathReadyTimer = 0;
      if (window.MathJax && typeof window.MathJax.typesetPromise === 'function') {
        const elements = Array.from(pendingMathElements);
        pendingMathElements.clear();
        mathReadyTries = 0;
        elements.forEach(function (pending) {
          if (pending && pending.isConnected) typeset(pending);
        });
        return;
      }
      if (mathReadyTries++ >= 60) {
        pendingMathElements.clear();
        mathReadyTries = 0;
        return;
      }
      mathReadyTimer = window.setTimeout(poll, 150);
    };
    poll();
  }

  function cancelMathReadyWait() {
    if (mathReadyTimer) window.clearTimeout(mathReadyTimer);
    mathReadyTimer = 0;
    mathReadyTries = 0;
    pendingMathElements.clear();
  }

  function typeset(el) {
    if (!el) return;
    const mj = window.MathJax;
    if (!mj || typeof mj.typesetPromise !== 'function') {
      ensureMathJax();
      queueWhenMathReady(el);
      return;
    }
    const first = el.firstChild;
    mathQueue = mathQueue.then(function () {
      if (!el.isConnected || !first || el.firstChild !== first) return;
      try {
        if (typeof mj.typesetClear === 'function') mj.typesetClear([el]);
        if (typeof mj.texReset === 'function') mj.texReset();
      } catch (error) {}
      return mj.typesetPromise([el]);
    }).catch(function () {});
  }

  function hasMathSource(text) {
    const markdown = window.MarkdownMini;
    if (markdown && markdown.structure && typeof markdown.structure.scanFeatures === 'function') {
      return markdown.structure.scanFeatures(text || '').math;
    }
    return /(?:\$|\\\(|\\\[|\\begin\{|\\ref\{|\\eqref\{)/.test(text || '');
  }

  function renderRich(el, source, images) {
    if (!el) return false;
    const text = String(source == null ? '' : source);
    const mj = window.MathJax;
    if (mj && typeof mj.typesetClear === 'function') {
      try { mj.typesetClear([el]); } catch (error) {}
    }
    if (!text.trim()) {
      el.innerHTML = '';
      return false;
    }
    let rendered = null;
    if (window.MarkdownMini && typeof window.MarkdownMini.render === 'function') {
      rendered = typeof window.MarkdownMini.renderResult === 'function'
        ? window.MarkdownMini.renderResult(text, {noteSyntax:true, localImages:/review-[a-f0-9]{64}\.png/.test(text)}) : null;
      el.innerHTML = rendered ? rendered.html : window.MarkdownMini.render(text);
      for (const img of el.querySelectorAll('img[data-note-image]')) {
        const key = /^review-([a-f0-9]{64})\.png$/.exec(img.dataset.noteImage)?.[1];
        if (key) img.src = images?.get(key) || '/api/review-image?' + key;
        else img.replaceWith(document.createTextNode(img.alt || img.dataset.noteImage));
      }
    } else {
      el.textContent = text;
    }
    if (rendered ? rendered.features.math : hasMathSource(text)) typeset(el);
    if ((!rendered || rendered.features.mermaid) && window.MermaidRenderer) {
      window.MermaidRenderer.renderAll(el);
    }
    return true;
  }

  function replay(el, className) {
    if (!el) return;
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
  }

  function clearTransientMotion() {
    stopSessionMotion();
    clearStatMotion();
    clearTimeout(libraryItemEnterTimer);
    clearTimeout(libraryEmptyEnterTimer);
    libraryItemEnterTimer = 0;
    libraryEmptyEnterTimer = 0;
    if (libraryEmptyEl) libraryEmptyEl.classList.remove('empty-enter');
    if (libraryListEl) {
      libraryListEl.querySelectorAll('.item-enter').forEach((item) => {
        item.classList.remove('item-enter');
      });
    }
  }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function statMotionVisible() {
    return !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
      && root.getAttribute('aria-hidden') !== 'true' && !reducedMotion();
  }

  function clearStatMotion() {
    seenAnimation?.cancel();
    seenAnimation = null;
    plusOneTimers.forEach((timer, chip) => { clearTimeout(timer); chip.remove(); });
    plusOneTimers.clear();
  }

  function bumpSeen() {
    seenAnimation?.cancel();
    seenAnimation = null;
    if (!seenEl?.animate || !statMotionVisible()) return;
    const animation = seenEl.animate([
      { transform: 'none' },
      { transform: 'translateY(-3px) scale(1.16)', offset: .32 },
      { transform: 'none' },
    ], { duration: 440, easing: 'cubic-bezier(.22,1,.36,1)' });
    seenAnimation = animation;
    const finish = () => { if (seenAnimation === animation) seenAnimation = null; animation.cancel(); };
    animation.onfinish = finish;
  }

  function floatPlusOne() {
    if (!seenEl?.parentElement || !statMotionVisible()) return;
    const chip = document.createElement('span');
    chip.className = 'review-plus-one';
    chip.textContent = '+1';
    seenEl.parentElement.appendChild(chip);
    plusOneTimers.set(chip, setTimeout(() => { chip.remove(); plusOneTimers.delete(chip); }, 950));
  }

  function praise(rating) {
    toast(PRAISE[rating] || '已记录');
  }

  function isDue(card) {
    return !!card && (!card.due || card.due <= todayStr());
  }

  function dueCards() {
    return pool.filter(isDue);
  }

  function freeEligibleCards() {
    return freeReviewModel().cards;
  }

  function freeReviewModel() {
    const scope = scopeKey();
    if (freeModel && freeModel.source === libraryCards && freeModel.scope === scope) return freeModel;
    const cards = libraryCards.filter((card) => {
      if (card.status !== 'active') return false;
      if (reviewSettings.scopeMode === 'unfiled') return !card.deckId;
      if (reviewSettings.scopeMode === 'deck') return card.deckId === reviewSettings.scopeDeckId;
      return true;
    });
    const byId = new Map(cards.map((card) => [card.id, card]));
    // Reconcile a remaining shuffle only when the source or scope changed.
    freeQueue = freeQueue.slice(freeQueueIndex).filter((id) => byId.has(id));
    freeQueueIndex = 0;
    freeModel = { source: libraryCards, scope, cards, byId };
    return freeModel;
  }

  function updateStats() {
    const free = reviewMode === 'free' && viewMode === 'session';
    setText(totalEl, String(free ? freeEligibleCards().length : Math.max(0, dueCount)));
    setText(seenEl, String(free ? freeSeenCount : Math.max(0, completedToday)));
    setText(totalLabelEl, tr(free ? '范围卡片' : '待复习'));
    setText(seenLabelEl, tr(free ? '自由浏览' : '今日完成'));
  }

  function updateSessionProgress() {
    if (!sessionProgressEl) return;
    const loop = groupLoop();
    if (loop?.entered) {
      const waiting = Object.keys(loop.streak).length;
      const done = loop.total - loop.queue.length - loop.released;
      const label = tr(practice ? '加练' : '本轮完成');
      sessionProgressEl.classList.add('is-practice');
      sessionProgressEl.style.setProperty('--completed',100*done/Math.max(1,loop.total)+'%');
      setText(sessionProgressEl,waiting && waiting===loop.queue.length
        ? tr('巩固中 · 剩余 {count} 张').replace('{count}',waiting)
        : label+' '+done+' / '+loop.total+(waiting?' · '+tr('重练')+' '+waiting:''));
      return;
    }
    const progress=practice?practice.done.length/practice.total:sessionReviewedCount/sessionInitialCount;
    sessionProgressEl.classList.toggle('is-practice', !!practice && reviewMode === 'scheduled');
    sessionProgressEl.style.setProperty('--completed',reviewMode==='free'?'0%':Math.min(100,(progress||0)*100)+'%');
    if (practice && reviewMode === 'scheduled') {
      const label = practice.deadline ? tr('考试截止')+' '+practice.deadline.slice(11,16) : tr('加练');
      setText(sessionProgressEl,label+' '+practice.done.length+' / '+practice.total);
      return;
    }
    if (reviewMode === 'free') {
      setText(sessionProgressEl, '');
      return;
    }
    if (!sessionInitialCount) {
      setText(sessionProgressEl, tr('本轮完成') + ' 0 / 0');
      return;
    }
    const position = Math.min(sessionInitialCount, sessionReviewedCount);
    setText(sessionProgressEl, tr('本轮完成') + ' ' + position + ' / ' + sessionInitialCount);
  }

  function updateRatingGate() {
    const locked = marking || practiceBusy || (reviewMode === 'scheduled' && (loading || !!pendingRating));
    const revealFirst = reviewMode === 'scheduled' && mustReveal() && !feedback;
    const visibleGrades = activeGrades();
    setAttribute(root, 'data-rating-mode', advanced() ? 'advanced' : 'simple');
    actionButton('undo').hidden = !loopUndo() || reviewMode === 'free';
    const finish = actionButton('finish-loop');
    finish.hidden = !Object.keys(groupLoop()?.streak || {}).length;
    finish.disabled = locked;
    actionButton('exit').hidden = !practice || reviewMode === 'free';
    const ratingGroup = root.querySelector('.review-rating-group');
    ratingGroup.hidden = revealFirst || !!feedback;
    // Keep visual and Tab order aligned without changing the grade-to-button mapping.
    const remembered = actionButton('remembered');
    const before = actionButton(advanced() ? 'easy' : 'forgot');
    if (remembered.nextElementSibling !== before) ratingGroup.insertBefore(remembered, before);
    root.querySelector('.review-continue-actions').hidden = reviewMode === 'scheduled' && !advanced() && !feedback;
    setText(actionButton('forgot').querySelector('span'), tr(advanced() ? '忘记' : '不记得'));
    ratingButtons.forEach((b,i)=>{
      const key = visibleGrades.indexOf(grades[i]) + 1;
      b.hidden = !key;
      if (!key) return;
      setText(b.querySelector('kbd'), String(key));
      const days = current?.intervals?.[i];
      setText(b.querySelector('small'),!advanced() || !reviewPreferences.showIntervals || practice || scheduledLoop?.streak[current?.id]!=null || days == null ? '' : days ? days+tr(' 天') : tr('10 分钟'));
    });
    const update = (button, unavailable, actionLocked) => {
      if (button.disabled !== unavailable) button.disabled = unavailable;
      setAttribute(button, 'aria-disabled', String(unavailable || actionLocked));
    };
    ratingButtons.forEach(button => update(button, !current || revealFirst, locked || !!feedback));
    nextButtons.forEach(button => update(button, !current, locked || (!!feedback && !feedback.ready)));
    setAttribute(actionsEl, 'aria-busy', String(marking || practiceBusy));
    if (actionsEl && actionsEl.classList.contains('is-checking') !== !!feedback) actionsEl.classList.toggle('is-checking', !!feedback);
    setAttribute(root, 'data-review-phase', marking ? 'saving' : pendingRating?.uncertain ? 'retry' : feedback?.ready ? 'feedback' : 'question');
    setText(nextLabelEl, tr(feedback ? '继续' : reviewMode === 'free' ? '下一张' : '再来一张'));
    setText(nextShortcutEl, feedback ? 'Enter' : reviewMode === 'free' ? 'N / D' : 'N');
    if (retryEl) retryEl.hidden = !(pendingRating?.uncertain && reviewMode === 'scheduled' && viewMode === 'session');
    setAttribute(retryButton, 'aria-disabled', String(marking));
  }

  function syncScopeSelect() {
    if (!scopeSelectEl) return;
    const options = reviewScopes.map((scope) => {
      const value = scope.mode === 'deck' ? ('deck:' + scope.deckId) : scope.mode;
      const name = scope.mode === 'deck' ? scope.name : tr(scope.name);
      const count = reviewMode === 'free' || practice ? scope.activeCount : scope.dueCount;
      return { value, label: name + ' · ' + Math.max(0, Number(count) || 0) };
    });
    const currentValue = reviewSettings.scopeMode === 'deck'
      ? ('deck:' + reviewSettings.scopeDeckId)
      : reviewSettings.scopeMode;
    controls.setOptions(scopeSelectEl, options, currentValue);
  }

  function resetAnswerReveal(card) {
    answerRevealed = false;
    if (answerPillEl) {
      answerPillEl.hidden = !card;
      setAttribute(answerPillEl, 'aria-expanded', 'false');
      setText(answerPillEl, tr('查看答案'));
    }
    if (answerRevealEl) {
      answerWrap.inert = true;
      answerWrap.classList.remove('expanded');
      pendingMathElements.delete(answerRevealEl);
      window.MathJax?.typesetClear?.([answerRevealEl]);
      answerRevealEl.innerHTML = '';
    }
    updateRatingGate();
  }

  const referenceIcon = root.querySelector('.review-reference-title svg');
  const referencePaths = {
    view: referenceIcon.querySelector('path').getAttribute('d'),
    remembered: 'M4 12l5 5L20 6',
    forgot: 'M6 6l12 12M18 6L6 18',
    skip: 'M5 5l10 7-10 7zM19 5v14',
    vague: 'M4 18L12 5l8 13zM12 10v3m0 2v.1',
    easy: 'M2 12l5 5L17 7M12 15l2 2 8-9',
  };
  function revealAnswer(allowEmpty, action = 'view') {
    if (!current || !answerRevealEl || !answerPillEl) return;
    const answer = String(current.answer || '').trim();
    if ((!answer && !allowEmpty) || answerRevealed) return;
    const firstReveal = !answerRevealEl.hasChildNodes();
    referenceIcon.dataset.actionIcon = action;
    referenceIcon.querySelector('path').setAttribute('d', referencePaths[action]);
    if (firstReveal) {
      if (answer) renderRich(answerRevealEl, answer);
      else setText(answerRevealEl, tr('未填写答案'));
    }
    answerWrap.inert = false;
    checkResponse(firstReveal);
    answerRevealed = true;
    answerWrap.classList.add('expanded');
    setAttribute(answerPillEl, 'aria-expanded', 'true');
    setText(answerPillEl, tr('收起答案'));
    if (reducedMotion()) alignAnswer();
  }

  // The final scroll range is only available once the grid track has expanded.
  function alignAnswer() {
    if (!answerRevealed || !current || !contentEl.clientHeight) return;
    const bounds = contentEl.getBoundingClientRect();
    const answer = answerRevealEl.getBoundingClientRect();
    const bottom = Math.min(actionsEl.getBoundingClientRect().top, bounds.bottom);
    const distance = Math.min(answer.bottom + 10 - bottom, answer.top - bounds.top - 12);
    if (distance > 1) contentEl.scrollBy({top:distance, behavior:reducedMotion() ? 'instant' : 'smooth'});
  }
  answerWrap.addEventListener('transitionend', event => {
    if (event.target === answerWrap && event.propertyName === 'grid-template-rows') alignAnswer();
  });

  function toggleAnswer() {
    if (!current || !answerRevealEl || !answerPillEl) return;
    if (!answerRevealed) {
      revealAnswer(true);
    } else {
      answerWrap.inert = true;
      answerWrap.classList.remove('expanded');
      setAttribute(answerPillEl, 'aria-expanded', 'false');
      answerRevealed = false;
      restoreMask();
      setText(answerPillEl, tr('查看答案'));
    }
    updateRatingGate();
  }

  // Only the two panes below the toolbar overlap. Never delay the next card
  // or keep a second copy of rich content just to animate a transition.
  const sessionMotion = new Set();
  function stopSessionMotion() {
    for (const animation of sessionMotion) animation.cancel();
    sessionMotion.clear();
    for (const pane of [contentEl, emptyEl]) {
      pane.classList.remove('review-leaving');
      pane.inert = false;
    }
  }

  function sessionFade(node, from, to, duration, delay = 0, done) {
    const animation = node.animate([from, to], {
      duration, delay, easing:'cubic-bezier(.22,.75,.25,1)', fill:'both'
    });
    sessionMotion.add(animation);
    animation.onfinish = () => {
      if (!sessionMotion.delete(animation)) return;
      done?.();
      animation.cancel();
    };
  }

  function showSessionPane(incoming) {
    const outgoing = incoming === emptyEl ? contentEl : emptyEl;
    const switching = incoming.hidden && !outgoing.hidden && (outgoing !== emptyEl || emptyEl.dataset.rendered);
    const animate = viewMode === 'session' && statMotionVisible() && !!incoming.animate
      && !root.classList.contains('is-pool-loading') && !root.classList.contains('view-entering');
    if (switching || incoming === emptyEl) stopSessionMotion();
    incoming.hidden = false;
    outgoing.hidden = true;
    if (!animate) return;
    if (switching) {
      outgoing.inert = true;
      outgoing.classList.add('review-leaving');
      sessionFade(outgoing, {opacity:1,translate:'0 0'}, {opacity:0,translate:'0 -6px'}, 135, 0, () => {
        outgoing.classList.remove('review-leaving');
        outgoing.inert = false;
      });
    }
    if (incoming === emptyEl) {
      let delay = switching ? 65 : 0;
      for (const node of emptyEl.children) {
        if (node.classList.contains('review-spark')) continue;
        sessionFade(node, {opacity:0,translate:'0 8px'}, {opacity:1,translate:'0 0'}, 245, delay);
        delay += 34;
      }
    } else if (switching) {
      sessionFade(contentEl, {opacity:0,translate:'0 6px'}, {opacity:1,translate:'0 0'}, 200, 55);
    }
  }

  function renderEmpty() {
    if (!emptyEl) return;
    emptyEl.dataset.rendered = 'true';
    emptyEl.scrollTop = 0;
    emptyEl.classList.remove('celebrate');
    if (reviewMode === 'free') {
      const hasAnyActive = libraryCards.some((card) => card.status === 'active');
      if (hasAnyActive) {
        emptyEl.innerHTML = '<strong>' + tr('这个范围没有可自由复习的卡片') + '</strong>'
          + '<span>' + tr('换一个复习范围，或到卡片库恢复一些卡片。') + '</span>';
      } else {
        emptyEl.innerHTML = '<strong>' + tr('还没有正在复习的卡片') + '</strong>'
          + '<span>' + tr('直接在这里创建卡片，不需要先创建画布。') + '</span>'
          + '<button type="button" class="review-empty-cta" data-action="review-card-new">'
          + tr('创建第一张卡片') + '</button>';
      }
      showSessionPane(emptyEl);
      updateStats();
      updateSessionProgress();
      updateRatingGate();
      return;
    }
    const freeButton = practiceButtons();
    if (practice) {
      const scores = grades.flatMap((g,i)=>{
        const count = practice.done.filter(x=>x===g).length;
        if (!count && !activeGrades().includes(g)) return [];
        return [tr([advanced()?'忘记':'不记得','困难','记得','轻松'][i])+' '+count];
      });
      emptyEl.innerHTML='<strong>'+tr(practice.expired?'考试时间到':'本组练习完成')+'</strong><span>'+scores.join('　')+' · '+Math.round(practice.elapsed/1000)+'s</span>'+freeButton;
    } else if (dueCount > 0 && sessionReviewedCount > 0) {
      const remaining = tr('还有 {count} 张到期卡片，可以休息一下，也可以再开一轮。')
        .replace('{count}', String(dueCount));
      emptyEl.innerHTML = '<strong>' + tr('这一轮完成了') + '</strong>'
        + '<span>' + remaining + '</span>'
        + '<button type="button" class="review-empty-cta" data-action="review-session-again">'
        + tr('再来一轮') + '</button>';
    } else if ((completedToday > 0 || scheduledLoop?.entered) && activeCount > 0) {
      const spark = celebratePulse
        ? '<div class="review-spark" aria-hidden="true"><i></i><i></i><i></i><i></i></div>'
        : '';
      emptyEl.classList.add('celebrate');
      emptyEl.innerHTML = spark
        + '<strong>' + tr(nextTime?'本轮复习结束':'今天的复习做完了') + '</strong>'
        + '<span>' + tr('今日完成')+' '+completedToday+' · '+tr('额外练习')+' '+extraToday+'</span>'
        + freeButton;
    } else if (activeCount > 0) {
      emptyEl.innerHTML = '<strong>'+tr('今天没有到期的卡片')+'</strong>'
        + '<span>'+tr('额外练习不改变计划复习日期')+'</span>'
        + freeButton;
    } else {
      emptyEl.innerHTML = '<strong>还没有正在复习的卡片</strong>'
        + '<span>直接在这里创建卡片，不需要先创建画布。</span>'
        + '<button type="button" class="review-empty-cta" data-action="review-card-new">创建第一张卡片</button>';
    }
    if ((practice && !practice.expired) || emptyEl.classList.contains('celebrate')
        || emptyEl.querySelector('[data-action="review-session-again"]')) {
      emptyEl.insertAdjacentHTML('afterbegin', '<svg class="review-complete-mark" viewBox="0 0 40 40" aria-hidden="true"><path d="M11 20.5l6 6L29 14" pathLength="1"/></svg>');
    }
    const loop = groupLoop();
    if (loop?.entered) {
      const info = document.createElement('span');
      info.textContent = tr('重练 {total} 张 · 已巩固 {done} 张').replace('{total}',loop.entered).replace('{done}',loop.mastered);
      emptyEl.querySelector('strong')?.after(info);
    }
    const returnFocus = contentEl.contains(document.activeElement);
    showSessionPane(emptyEl);
    if (returnFocus && scheduledVisible()) emptyEl.querySelector('button')?.focus({preventScroll:true});
    updateSessionProgress();
    updateRatingGate();
  }

  function renderCard(card) {
    feedback = null;
    current = card || null;
    updateStats();
    if (!current) {
      renderEmpty();
      if (cardDeckEl) cardDeckEl.hidden = true;
      if (cardTagsEl) cardTagsEl.hidden = true;
      return;
    }
    const fromSummary = !emptyEl.hidden;
    showSessionPane(contentEl);
    if (contentEl) {
      contentEl.scrollTop = 0;
    }
    updateCardMetadata();
    shownAt = performance.now();
    renderRich(promptEl, current.prompt || '未命名问题');
    renderResponse();
    if (notesEl) notesEl.hidden = !renderRich(notesEl, current.notes);
    if (!fromSummary && statMotionVisible()) {
      for (const node of [promptEl, notesEl, response]) {
        if (node && !node.hidden) node.animate?.([
          {opacity:.4, transform:'translateY(4px)'},{opacity:1,transform:'none'}
        ],{duration:155,easing:'ease-out'});
      }
    }
    if (draftEl) draftEl.value = '';
    resetAnswerReveal(current);
    updateSessionProgress();
  }

  function updateCardMetadata() {
    if (!current) return;
    if (maturityEl) {
      setText(maturityEl, current.maturity || '生');
      setAttribute(maturityEl, 'data-maturity', current.maturity || '生');
    }
    if (countEl) {
      const count = Number(current.reviewCount || 0);
      countEl.hidden = count <= 0;
      setText(countEl, count > 0 ? ('已复习 ' + count + ' 次') : '');
    }
    if (relearnEl) {
      const daily = current.dailyReview;
      const streak = groupLoop()?.streak[current.id];
      relearnEl.classList.toggle('is-loop',streak!=null);
      relearnEl.hidden = reviewMode !== 'scheduled' || (streak==null && !daily?.needsRelearning);
      setText(relearnEl, streak!=null?'↻ '+tr('重练')+' '+streak+'/2':tr('补练')+(current.legacy?' '+daily.streak+'/2':''));
    }
    if (cardDeckEl) {
      cardDeckEl.hidden = !current.deckName;
      setText(cardDeckEl, current.deckName ? (tr('卡组') + ' · ' + current.deckName) : '');
    }
    if (cardTagsEl) {
      const tags = Array.isArray(current.tags) ? current.tags : [];
      cardTagsEl.hidden = tags.length === 0;
      setText(cardTagsEl, tags.length ? tags.map((tag) => '#' + tag).join(' · ') : '');
    }
  }

  function nextCard() {
    if (practice) { renderCard(practice.cards[0]); return; }
    const due = dueCards();
    if (!due.length) {
      renderCard(null);
      return;
    }
    renderCard(due[0]);
  }

  function resetFreeSession() {
    freeQueue = [];
    freeQueueIndex = 0;
    freeModel = null;
    freeCurrentId = '';
    freeSeenCount = 0;
    freeInitialized = false;
  }

  function refillFreeQueue(cards) {
    const ids = cards.map((card) => card.id);
    for (let index = ids.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      const value = ids[index];
      ids[index] = ids[swapIndex];
      ids[swapIndex] = value;
    }
    if (ids.length > 1 && ids[0] === freeCurrentId) {
      const value = ids[0];
      ids[0] = ids[1];
      ids[1] = value;
    }
    freeQueue = ids;
    freeQueueIndex = 0;
  }

  function nextFreeCard() {
    const { cards, byId } = freeReviewModel();
    if (!cards.length) {
      freeCurrentId = '';
      current = null;
      renderCard(null);
      return;
    }
    if (freeQueueIndex >= freeQueue.length) refillFreeQueue(cards);
    const nextId = freeQueue[freeQueueIndex++];
    const next = byId.get(nextId) || cards[0];
    freeCurrentId = next.id;
    freeSeenCount += 1;
    freeInitialized = true;
    const detail = compactLibrary ? showFreeDetail(next) : renderCard(next);
    if (freeSeenCount > 1) bumpSeen();
    return detail;
  }

  async function showFreeDetail(next) {
    const generation=sessionGeneration;
    const ids=[next.id,...freeQueue.slice(freeQueueIndex,freeQueueIndex+2)].filter(id=>!freeModel?.byId.get(id)?.prompt);
    try {
      if(ids.length){
        const data=await requestPractice({action:'details',ids});
        if(generation!==sessionGeneration || freeCurrentId!==next.id || reviewMode!=='free')return;
        for(const card of data.cards){
          const entry=freeModel.byId.get(card.id);
          if(entry)Object.assign(entry,card);
        }
      }
      if(!next.prompt){libraryLoaded=false;await ensureFreeReview(true);return;}
      renderCard(next);
      const keep=new Set([next.id,...freeQueue.slice(freeQueueIndex,freeQueueIndex+2)]);
      for(const id of freeModel.cached||[]){
        if(keep.has(id))continue;
        const entry=freeModel.byId.get(id);
        if(entry)for(const name of ['prompt','answer','notes','options','original','solution'])delete entry[name];
      }
      freeModel.cached=keep;
    } catch(err){toast(err.message,'error');}
  }

  async function ensureFreeReview(reset) {
    const concealLoading = !libraryLoaded && (emptyEl.hidden || !emptyEl.dataset.rendered);
    if (concealLoading) root.classList.add('is-pool-loading');
    try {
      const ok = await loadLibrary(false);
      if (!ok) return false;
      if (viewMode !== 'session' || reviewMode !== 'free') return true;
      if (reset) resetFreeSession();
      const preserved = !reset && freeInitialized
        ? freeEligibleCards().find((card) => card.id === freeCurrentId)
        : null;
      if (preserved && feedback && feedback.day === todayStr() && feedback.cardId === preserved.id) {
        current = preserved;
        updateCardMetadata(); updateStats(); updateRatingGate();
      } else if (preserved && compactLibrary) await showFreeDetail(preserved);
      else if (preserved) renderCard(preserved);
      else await nextFreeCard();
      return true;
    } finally {
      if (concealLoading) root.classList.remove('is-pool-loading');
    }
  }

  async function skipCard(action = 'skip') {
    if (marking || !current) return;
    if (feedback) { await continueCard(); return; }
    if (practice) return runPractice({action:'skip',session:practice.session,cardId:current.id});
    if (scheduledLoop) return runLoop('skipLoop');
    if (pendingRating || loading) return;
    if (reviewMode === 'scheduled' && (!loaded || loadedDay !== todayStr())) { await loadPool(true); toast('复习数据已刷新，请继续作答'); return; }
    if (reviewMode === 'free' && reviewPreferences.autoRevealAnswer && !answerRevealed) beginFeedback('skip', true, action);
    else advanceCard('skip', false);
  }

  function beginFeedback(kind, ready, action) {
    feedback = { kind, ready, cardId: current.id, mode: reviewMode, scope: scopeKey(), day: todayStr(), celebrate: false };
    revealAnswer(true, action);
    updateRatingGate();
  }

  async function continueCard() {
    if (!feedback?.ready || marking || pendingRating || loading || !current) return;
    const previous = feedback;
    if (previous.day !== todayStr() || previous.mode !== reviewMode || previous.scope !== scopeKey() || previous.cardId !== current.id
        || (reviewMode === 'scheduled' && (!loaded || loadedDay !== todayStr()))) {
      feedback = null;
      if (reviewMode === 'free') await ensureFreeReview(false);
      else await loadPool(true);
      return;
    }
    advanceCard(previous.kind, previous.celebrate);
  }

  function advanceCard(kind, celebrate) {
    feedback = null;
    if (reviewMode === 'free') {
      nextFreeCard();
      if (current) toast('下一张 √');
    } else {
      if (kind === 'skip') {
        const index = pool.findIndex(card => card.id === current.id);
        if (index >= 0) pool.push(pool.splice(index, 1)[0]);
      }
      celebratePulse = celebrate;
      nextCard(); celebratePulse = false;
    }
  }

  function scopeKey() {
    return reviewSettings.scopeMode + ':' + (reviewSettings.scopeDeckId || '');
  }

  function scheduledVisible() {
    return viewMode === 'session' && reviewMode === 'scheduled' && root.getAttribute('aria-hidden') !== 'true';
  }

  function applyStatistics(json) {
    if (json.scopeKey && json.scopeKey !== scopeKey()) return false;
    if (String(json.generatedAt || '').slice(0, 10) !== todayStr()) return false;
    if (Number.isFinite(json.dueCount)) dueCount = json.dueCount;
    if (Number.isFinite(json.count)) activeCount = json.count;
    if (Number.isFinite(json.completedToday)) completedToday = json.completedToday;
    learned = json.learned ?? activeCount;
    extraToday = json.extraToday || 0;
    nextTime = json.nextTime;
    clearTimeout(wakeTimer);
    if (nextTime) wakeTimer = setTimeout(()=>{
      if (practice && !current && scheduledVisible() && !document.hidden && !practiceBusy) {
        renderEmpty();
        return;
      }
      if (practice || current || !scheduledVisible() || document.hidden) {
        return;
      }
      loadPool(true);
    }, Math.max(500,Date.parse(nextTime)-Date.now()+250));
    if (Array.isArray(json.scopes)) reviewScopes = json.scopes;
    statsSequence++;
    syncScopeSelect(); updateStats();
    return true;
  }

  async function refreshRatingStatistics() {
    const identity = sessionGeneration, sequence = statsSequence;
    try {
      const json = await readJson('/api/review-pool');
      if (identity === sessionGeneration && sequence === statsSequence) applyStatistics(json);
    } catch (_) { loaded = false; }
  }

  async function loadPool(force, refreshCards = false) {
    const currentDay = todayStr();
    if (loaded && !force && loadedDay === currentDay) return true;
    if (loading && !force) { await poolPromise; return loadPool(false); }
    const resume = refreshCards && practice?.day === currentDay ? practice.session : '';
    const keepId = refreshCards && !practice && !feedback && scheduledVisible() ? current?.id : '';
    practice = null;
    const sequence = ++poolLoadSequence, identity = ++sessionGeneration, requestedScope = scopeKey();
    const concealInitialState = !loaded;
    if (concealInitialState) root.classList.add('is-pool-loading');
    loading = true;
    updateRatingGate();
    poolPromise = (async () => {
      try {
        const pendingPreload = !force ? takePreload() : null;
        const json = await (pendingPreload || readJson('/api/review-pool'));
        if (sequence !== poolLoadSequence || identity !== sessionGeneration || requestedScope !== scopeKey()) return false;
        if (String(json.generatedAt || '').slice(0, 10) !== todayStr()) { loaded = false; return false; }
        pool = Array.isArray(json.cards) ? json.cards : [];
        scheduledLoop = json.loop || null;
        const keepIndex = keepId && !scheduledLoop ? pool.findIndex(item => item.id === keepId) : -1;
        if (keepIndex > 0) pool.unshift(pool.splice(keepIndex, 1)[0]);
        reviewSettings = Object.assign({}, reviewSettings, json.settings || {});
        reviewSettings.requireReveal = false;
        applyStatistics(json);
        if (!refreshCards || loadedDay !== currentDay) sessionReviewedCount = 0;
        sessionInitialCount = sessionReviewedCount + dueCards().length;
        if (scheduledLoop) applyLoop(scheduledLoop);
        loaded = true;
        loadedDay = String(json.generatedAt).slice(0, 10);
        if (viewMode !== 'session' || reviewMode === 'free') {
          updateSessionProgress();
        } else {
          const session = resume || (!force && savedSession());
          if (session) await runPractice({action:'resume',session});
          if (!practice && identity === sessionGeneration && viewMode === 'session' && reviewMode === 'scheduled') nextCard();
        }
        return true;
      } catch (error) {
        if (sequence === poolLoadSequence && identity === sessionGeneration) {
          loaded = false;
          toast((error && error.message) || '加载复习卡片失败', 'error');
          if (scheduledVisible()) renderCard(null);
        }
        return false;
      } finally {
        if (sequence === poolLoadSequence) {
          loading = false;
          root.classList.remove('is-pool-loading');
          updateRatingGate();
        }
      }
    })();
    return poolPromise;
  }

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

  function takePreload() {
    cancelPreload();
    if (!preloadPromise) return null;
    const pending = preloadPromise;
    preloadPromise = null;
    return pending.then((json) => json || readJson('/api/review-pool'));
  }

  // 空闲时只缓存卡池 JSON；真正进入复习页后再生成卡片并按需加载公式运行时。
  function schedulePreload() {
    if (window.RelatumFeatureRuntime?.preloadEnabled === false) return;
    if (window.RelatumPageLayout?.canPreload('canvas', 'review') === false) return;
    if (preloadHandle || preloadPromise || loaded || loading) return;
    const warm = () => {
      preloadHandle = 0;
      preloadUsesIdle = false;
      if (loaded || loading) return;
      if (window.RelatumPageLayout?.canPreload('canvas', 'review') === false) return;
      preloadPromise = readJson('/api/review-pool').catch(() => null);
    };
    preloadUsesIdle = typeof window.requestIdleCallback === 'function';
    preloadHandle = preloadUsesIdle
      ? window.requestIdleCallback(warm, { timeout: 1500 })
      : window.setTimeout(warm, 600);
  }
  document.addEventListener('relatum:page-layout', event => {
    if (event.detail.workspace !== 'canvas') return;
    if (window.RelatumPageLayout.canPreload('canvas', 'review')) schedulePreload(); else cancelPreload();
  });

  async function mark(rating) {
    if (reviewMode === 'free') {
      if (simpleGrades.includes(rating)) await skipCard(rating);
      return;
    }
    if (!current || feedback || marking || pendingRating || loading) return;
    if (mustReveal() || !activeGrades().includes(rating) || practiceBusy) return;
    const autoRevealAnswer = !answerRevealed && (advanced()
      ? reviewPreferences.afterRating : reviewPreferences.simpleAutoReveal);
    const elapsed = Math.round(performance.now()-shownAt);
    if (practice) return runPractice({action:'answer',session:practice.session,cardId:current.id,rating,elapsed}, autoRevealAnswer);
    if (!loaded || loadedDay !== todayStr()) { await loadPool(true); toast('复习数据已刷新，请继续作答'); return; }
    if (scheduledLoop?.streak[current.id]!=null) return runLoop('repeat',rating,autoRevealAnswer);
    pendingRating = {
      session: sessionGeneration, uncertain: false,
      autoRevealAnswer,
      payload: { cardId: current.id, rating, scheduler:'fsrs6', elapsed, requestId: window.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2),
        expectedReviewCount: Number(current.reviewCount || 0), reviewDay: loadedDay,
        repeatMissed:reviewPreferences.repeatMissed, scope:scopeKey(), ...loopFields(scheduledLoop),
        ...(!scheduledLoop && rating==='forgot' && reviewPreferences.repeatMissed
          ? {batch:dueCards().map(card=>card.id),total:sessionInitialCount} : {}) },
    };
    if (pendingRating.autoRevealAnswer) beginFeedback('rating', false, rating);
    await submitRating(pendingRating);
  }

  async function submitRating(submission) {
    if (marking || pendingRating !== submission) return;
    marking = true;
    if (!submission.autoRevealAnswer) contentEl.classList.add('review-advancing');
    statsSequence++;
    updateRatingGate();
    try {
      const json = await post('/api/review-mark', submission.payload);
      const updated = json.card;
      if (!updated?.dailyReview) throw new Error(tr('评分结果尚未确认，请重试保存'));
      pendingRating = null;
      if (libraryLoaded && !compactLibrary) {
        const entry=libraryCards.find(c=>c.id===updated.id);
        if(entry && Number(entry.reviewCount||0)<=updated.reviewCount)Object.assign(entry,updated);
      }
      const sameSession = submission.session === sessionGeneration && scheduledVisible()
        && submission.payload.reviewDay === todayStr() && json.scopeKey === scopeKey()
        && current?.id === submission.payload.cardId
        && (!submission.autoRevealAnswer || (feedback?.kind === 'rating' && feedback.cardId === submission.payload.cardId));
      if (sameSession) {
        lastUndo = json.requestId;
        const previousCompleted = completedToday;
        applyStatistics(json);
        if (json.loop) {
          Object.assign(current,updated);
          applyLoop(json.loop);
        } else {
          pool = pool.filter(card => card.id !== updated.id);
          if(updated.legacy)pool.splice(Math.min(3,pool.length),0,{...current,...updated});
          else sessionReviewedCount++;
        }
        if (completedToday > previousCompleted) { bumpSeen(); floatPlusOne(); }
        praise(submission.payload.rating);
        if (submission.autoRevealAnswer) {
          current = {...current,...updated};
          updateCardMetadata(); updateSessionProgress();
          feedback.ready = true;
          feedback.celebrate = updated.dailyReview.completed;
        } else advanceCard('rating', updated.dailyReview.completed);
        if (json.idempotent) await refreshRatingStatistics();
      } else {
        if (feedback?.cardId === submission.payload.cardId && feedback.kind === 'rating') feedback = null;
        loaded = false;
        if (scheduledVisible()) await loadPool(true);
        else if (viewMode === 'library' && root.getAttribute('aria-hidden') !== 'true') await refreshRatingStatistics();
      }
      if (viewMode === 'library') { updateStats(); if (libraryLoaded) renderLibrary(false); }
    } catch (error) {
      if (error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
        pendingRating = null;
        if (feedback?.cardId === submission.payload.cardId && feedback.kind === 'rating') feedback = null;
        if (error.status === 409 || error.status === 404) {
          loaded = false;
          if (scheduledVisible()) {
            const previousId = current?.id, draft = draftEl?.value;
            await loadPool(true);
            if (current?.id === previousId && draftEl && scheduledVisible()) draftEl.value = draft || '';
          }
        }
        toast(error.message || '标记失败', 'error');
      } else {
        submission.uncertain = true;
        toast('评分结果尚未确认，请重试保存', 'error');
      }
    } finally {
      marking = false;
      contentEl.classList.remove('review-advancing');
      updateRatingGate();
    }
  }

  function statusLabel(status) {
    return STATUS_LABELS[status] || STATUS_LABELS.active;
  }

  function dueLabel(card) {
    if (!card.due) return '未安排';
    if (isDue(card)) return '今天到期';
    return '下次 ' + card.due;
  }

  function deckById(deckId) {
    return reviewDecks.find((deck) => deck.id === deckId) || null;
  }

  function deckNameKey(value) {
    return String(value || '').trim().toLocaleLowerCase();
  }

  function deckByName(name) {
    const key = deckNameKey(name);
    if (!key) return null;
    return reviewDecks.find((deck) => deckNameKey(deck.name) === key) || null;
  }

  function syncDeckPickerState() {
    if (!cardDeckInputEl || !cardDeckPickerEl || !cardDeckStateEl) return;
    const name = String(cardDeckInputEl.value || '').trim();
    const existing = deckByName(name);
    cardDeckPickerEl.classList.toggle('is-existing', Boolean(name && existing));
    cardDeckPickerEl.classList.toggle('is-new', Boolean(name && !existing));
    cardDeckStateEl.hidden = !name;
    cardDeckStateEl.textContent = name ? tr(existing ? '已有' : '新建') : '';
  }

  function closeDeckPicker() {
    cardDeckControl?.close();
  }

  function syncLibraryOrganizers() {
    if (activeDeckFilter !== 'all' && activeDeckFilter !== '__none__' && !deckById(activeDeckFilter)) {
      activeDeckFilter = 'all';
    }
    if (deckFilterSelectEl) {
      controls.setOptions(deckFilterSelectEl, [
        { value: 'all', label: tr('全部卡组') },
        { value: '__none__', label: tr('未分类') + ' · ' + uncategorizedCount },
        ...reviewDecks.map(deck => ({ value: deck.id, label: deck.name + ' · ' + deck.count })),
      ], activeDeckFilter);
    }
    if (deckEditCurrentEl) deckEditCurrentEl.hidden = !deckById(activeDeckFilter);
    statusFilterButtons.forEach((button) => {
      const active = button.dataset.status === activeStatusFilter;
      button.classList.toggle('is-active', active);
      setAttribute(button, 'aria-pressed', active ? 'true' : 'false');
    });
    if (libraryEl) libraryEl.classList.toggle('is-batch-mode', libraryBatchMode);
    if (selectVisibleEl) selectVisibleEl.hidden = !libraryBatchMode;
    if (batchModeEl) {
      batchModeEl.classList.toggle('is-active', libraryBatchMode);
      setText(batchModeEl, tr(libraryBatchMode ? '完成整理' : '批量整理'));
      setAttribute(batchModeEl, 'aria-pressed', libraryBatchMode ? 'true' : 'false');
    }
    syncDeckPickerState();
    if (batchDeckEl) {
      controls.setOptions(batchDeckEl, [
        { value: '__keep__', label: tr('移动到卡组…') },
        { value: '', label: tr('未分类') },
        ...reviewDecks.map(deck => ({ value: deck.id, label: deck.name })),
      ], '__keep__');
    }
    if (batchStatusEl) batchStatusEl.value = '__keep__';
    controls.sync(batchStatusEl);
    cardDeckControl?.refresh();
  }

  function filteredLibraryCards() {
    const query = String((searchEl && searchEl.value) || '').trim().toLocaleLowerCase();
    return libraryCards.filter((card) => {
      if (activeStatusFilter !== 'all' && card.status !== activeStatusFilter) return false;
      if (activeDeckFilter === '__none__' && card.deckId) return false;
      if (activeDeckFilter !== 'all' && activeDeckFilter !== '__none__' && card.deckId !== activeDeckFilter) return false;
      const tags = Array.isArray(card.tags) ? card.tags : [];
      if (!query) return true;
      if (compactLibrary) return matches?.has(card.id);
      return [card.prompt, card.answer, card.notes, card.deckName, ...tags]
        .some((value) => String(value || '').toLocaleLowerCase().includes(query));
    });
  }

  function updateBatchBar() {
    const selectedCount = selectedCardIds.size;
    if (batchBarEl) {
      clearTimeout(batchBarCloseTimer);
      if (!libraryBatchMode) {
        batchBarEl.hidden = true;
        batchBarEl.classList.remove('batch-enter', 'is-leaving');
      } else if (selectedCount > 0) {
        const wasHidden = batchBarEl.hidden;
        batchBarEl.hidden = false;
        batchBarEl.classList.remove('is-leaving');
        if (wasHidden && !reducedMotion()) replay(batchBarEl, 'batch-enter');
      } else if (!batchBarEl.hidden && !reducedMotion()) {
        batchBarEl.classList.remove('batch-enter');
        batchBarEl.classList.add('is-leaving');
        batchBarCloseTimer = window.setTimeout(() => {
          if (!selectedCardIds.size) batchBarEl.hidden = true;
          batchBarEl.classList.remove('is-leaving');
        }, 130);
      } else {
        batchBarEl.hidden = true;
      }
    }
    if (selectedCountEl) selectedCountEl.textContent = String(selectedCount);
    if (selectAllEl) {
      const selectedVisible = visibleLibraryIds.filter((id) => selectedCardIds.has(id)).length;
      selectAllEl.checked = visibleLibraryIds.length > 0 && selectedVisible === visibleLibraryIds.length;
      selectAllEl.indeterminate = selectedVisible > 0 && selectedVisible < visibleLibraryIds.length;
      selectAllEl.disabled = !libraryBatchMode || visibleLibraryIds.length === 0;
    }
    if (!selectedCount) {
      batchDeleteArmed = false;
      clearTimeout(batchDeleteArmTimer);
      if (batchDeleteEl) batchDeleteEl.textContent = tr('删除所选');
    }
  }

  function libraryRowSignature(card) {
    return JSON.stringify([card.prompt, card.answer, card.notes, card.status,
      card.deckName, card.tags, tr(statusLabel(card.status)), tr(dueLabel(card)), tr('编辑'), tr('选择卡片'),
      tr('未命名问题'), tr('还没有填写答案或说明')]);
  }

  function updateLibraryItemPosition(item, index) {
    if (item.__libraryIndex === index) return;
    item.__libraryIndex = index;
    item.classList.toggle('stagger-slot', index < 12);
    if (index < 12) item.style.setProperty('--review-item-delay', (Math.min(index, 8) * 14) + 'ms');
    else item.style.removeProperty('--review-item-delay');
  }

  function createLibraryItem(card, index) {
    const item = document.createElement('article');
    item.className = 'review-library-item';
    item.dataset.cardId = card.id;
    item.__librarySignature = libraryRowSignature(card);
    item.classList.toggle('is-selected', selectedCardIds.has(card.id));
    updateLibraryItemPosition(item, index);
    if (libraryAnimateNewItems && index < 12) item.classList.add('item-enter');

    const select = document.createElement('input');
    select.type = 'checkbox';
    select.className = 'review-library-select';
    select.dataset.role = 'review-card-select';
    select.dataset.cardId = card.id;
    select.checked = selectedCardIds.has(card.id);
    select.setAttribute('aria-label', tr('选择卡片') + '：' + (card.prompt || tr('未命名问题')));

    const copy = document.createElement('div');
    copy.className = 'review-library-copy';
    const title = document.createElement('strong');
    title.dataset.userContent = '1';
    title.textContent = card.prompt || tr('未命名问题');
    const summary = document.createElement('p');
    summary.dataset.userContent = '1';
    summary.textContent = card.answer || card.notes || tr('还没有填写答案或说明');
    const meta = document.createElement('div');
    meta.className = 'review-library-meta';
    const statusChip = document.createElement('span');
    statusChip.className = card.status === 'active' ? 'is-active' : (card.status === 'suspended' ? 'is-suspended' : '');
    statusChip.textContent = tr(statusLabel(card.status));
    const dueChip = document.createElement('span');
    dueChip.textContent = tr(dueLabel(card));
    meta.append(statusChip, dueChip);
    if (card.deckName) {
      const deckChip = document.createElement('span');
      deckChip.className = 'is-deck';
      deckChip.textContent = card.deckName;
      meta.appendChild(deckChip);
    }
    (Array.isArray(card.tags) ? card.tags : []).slice(0, 2).forEach((tag) => {
      const tagChip = document.createElement('span');
      tagChip.className = 'is-tag';
      tagChip.textContent = '#' + tag;
      meta.appendChild(tagChip);
    });
    copy.append(title, summary, meta);

    const actions = document.createElement('div');
    actions.className = 'review-library-actions';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'review-library-action';
    edit.dataset.action = 'review-card-edit';
    edit.dataset.cardId = card.id;
    edit.textContent = tr('编辑');
    actions.append(edit);
    item.append(select, copy, actions);
    item.__librarySelect = select;
    return item;
  }

  function buildLibraryItem(card, index) {
    const existing = libraryRows.get(card.id);
    if (existing) { updateLibraryItem(existing, card, index); return existing; }
    return createLibraryItem(card, index);
  }

  function updateLibraryItem(item, card, index) {
    const signature = libraryRowSignature(card);
    if (item.__librarySignature !== signature) {
      // Keep the checkbox/edit button and their focus while refreshing the copy.
      const fresh = createLibraryItem(card, index);
      item.querySelector('.review-library-copy').replaceWith(fresh.querySelector('.review-library-copy'));
      setAttribute(item.__librarySelect, 'aria-label', fresh.__librarySelect.getAttribute('aria-label'));
      setText(item.querySelector('[data-action="review-card-edit"]'), tr('编辑'));
      item.__librarySignature = signature;
    }
    updateLibraryItemPosition(item, index);
    const selected = selectedCardIds.has(card.id);
    item.classList.toggle('is-selected', selected);
    if (item.__librarySelect.checked !== selected) item.__librarySelect.checked = selected;
  }

  function renderSmallLibrary(filtered) {
    const children = filtered.map((card, index) => {
      const item = buildLibraryItem(card, index);
      item.style.removeProperty('margin-bottom');
      item.removeAttribute('aria-posinset'); item.removeAttribute('aria-setsize');
      return item;
    });
    const kept = new Set(children), focused = document.activeElement;
    Array.from(libraryListEl.children).forEach(child => { if (!kept.has(child)) child.remove(); });
    const focusIndex = children.findIndex(child => child.contains(focused));
    if (!libraryListEl.moveBefore && focusIndex >= 0) {
      // Older WebView2 must reorder around the focused control without detaching it.
      let anchor = null;
      for (let i = children.length - 1; i > focusIndex; i--) {
        const child = children[i];
        if (child.parentNode !== libraryListEl || child.nextSibling !== anchor) libraryListEl.insertBefore(child, anchor);
        anchor = child;
      }
      anchor = children[focusIndex];
      for (let i = focusIndex - 1; i >= 0; i--) {
        const child = children[i];
        if (child.parentNode !== libraryListEl || child.nextSibling !== anchor) libraryListEl.insertBefore(child, anchor);
        anchor = child;
      }
    } else {
      let next = libraryListEl.firstChild;
      children.forEach(child => {
        if (child === next) next = next.nextSibling;
        else if (libraryListEl.moveBefore && child.parentNode === libraryListEl) libraryListEl.moveBefore(child, next);
        else libraryListEl.insertBefore(child, next);
      });
    }
    libraryRows.clear();
    children.forEach(item => libraryRows.set(item.dataset.cardId, item));
  }

  function reviewSurfaceVisible() {
    return !reviewPageHidden && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1'
      && (!document.body.dataset.startWorkspace || document.body.dataset.startWorkspace === 'canvas')
      && root.getAttribute('aria-hidden') !== 'true';
  }

  function syncLibraryVisibility() {
    if (!reviewSurfaceVisible() || viewMode !== 'library') {
      if (libraryFilterTimer) libraryNeedsRender = true;
      clearTimeout(libraryFilterTimer); libraryFilterTimer = 0;
      windowedLibrary?.suspend();
      return;
    }
    windowedLibrary?.resume();
    if (libraryLoaded && (libraryNeedsRender || libraryRenderedDay !== todayStr())) {
      syncLibraryOrganizers();
      renderLibrary(false);
    }
  }

  async function renderLibrary(animateItems) {
    if (!libraryListEl || !libraryEmptyEl) return;
    if (!reviewSurfaceVisible() || viewMode !== 'library') { libraryNeedsRender = true; return; }
    const sequence=++pageVersion;
    libraryNeedsRender = false;
    const existingIds = new Set(libraryCards.map((card) => card.id));
    Array.from(selectedCardIds).forEach((id) => { if (!existingIds.has(id)) selectedCardIds.delete(id); });
    const query=searchEl.value.trim();
    if(compactLibrary && query!==pageSearch){
      try {
        const result=query?await requestPractice({action:'search',query}):null;
        if(sequence!==pageVersion)return;
        matches=result?new Set(result.ids):null;pageSearch=query;libraryPage=0;
      } catch(e){toast(e.message,'error');return;}
    }
    let filtered = filteredLibraryCards();
    visibleLibraryIds = filtered.map((card) => card.id);
    pager.hidden=true;
    if (compactLibrary && filtered.length){
      const count=Math.ceil(filtered.length/pageSize);
      libraryPage=Math.min(libraryPage,count-1);
      const ids=visibleLibraryIds.slice(libraryPage*pageSize,libraryPage*pageSize+pageSize);
      try {
        const data=await requestPractice({action:'details',ids,summary:true});
        if(sequence!==pageVersion)return;
        if(!reviewSurfaceVisible() || viewMode!=='library'){libraryNeedsRender=true;return;}
        filtered=data.cards;
      }catch(e){toast(e.message,'error');return;}
      pager.hidden=count<2;
      pager.replaceChildren();
      const turn=delta=>{libraryPage+=delta;libraryListEl.scrollTop=0;renderLibrary(false);};
      element(pager,'button','‹',()=>turn(-1)).disabled=libraryPage===0;
      element(pager,'span',(libraryPage+1)+' / '+count);
      element(pager,'button','›',()=>turn(1)).disabled=libraryPage+1===count;
    }
    setText(libraryCountEl, String(libraryCards.length));
    clearTimeout(libraryItemEnterTimer);
    libraryListEl.querySelectorAll('.item-enter').forEach(item => item.classList.remove('item-enter'));
    libraryAnimateNewItems = !!animateItems && !reducedMotion();
    if ((filtered.length > 200 || (compactLibrary && filtered.length>50)) && window.RelatumWindowedList) {
      if (!windowedLibrary) windowedLibrary = RelatumWindowedList.create({ host: libraryListEl, gap: 10, estimate: 122,
        key: card => card.id, render: buildLibraryItem, update: updateLibraryItem, reuseRows: true,
      });
      windowedLibrary.resume();
      windowedLibrary.setItems(filtered);
      libraryRows.clear();
    } else {
      if (windowedLibrary) {
        libraryListEl.querySelectorAll('.review-library-item').forEach(item => libraryRows.set(item.dataset.cardId, item));
        windowedLibrary.dispose(); windowedLibrary = null;
      }
      renderSmallLibrary(filtered);
    }
    libraryAnimateNewItems = false;
    if (libraryListEl.querySelector('.item-enter')) {
      libraryItemEnterTimer = window.setTimeout(() => {
        libraryListEl.querySelectorAll('.item-enter').forEach((item) => {
          item.classList.remove('item-enter');
        });
        libraryItemEnterTimer = 0;
      }, 470);
    } else {
      libraryItemEnterTimer = 0;
    }
    libraryRenderedDay = todayStr();
    const wasEmptyHidden = libraryEmptyEl.hidden;
    libraryEmptyEl.hidden = filtered.length > 0;
    clearTimeout(libraryEmptyEnterTimer);
    if (!filtered.length && wasEmptyHidden && !reducedMotion()) {
      replay(libraryEmptyEl, 'empty-enter');
      libraryEmptyEnterTimer = window.setTimeout(() => {
        libraryEmptyEl.classList.remove('empty-enter');
        libraryEmptyEnterTimer = 0;
      }, 240);
    } else {
      libraryEmptyEl.classList.remove('empty-enter');
      libraryEmptyEnterTimer = 0;
    }
    updateBatchBar();
  }

  function syncRenderedSelection() {
    if (!libraryListEl) return;
    libraryListEl.querySelectorAll('[data-role="review-card-select"]').forEach((input) => {
      const selected = selectedCardIds.has(input.dataset.cardId);
      input.checked = selected;
      const item = input.closest('.review-library-item');
      if (item) item.classList.toggle('is-selected', selected);
    });
    updateBatchBar();
  }

  function scheduleLibraryFilterRender() {
    clearTimeout(libraryFilterTimer);
    libraryFilterTimer = 0;
    if (!reviewSurfaceVisible() || viewMode !== 'library') { libraryNeedsRender = true; return; }
    libraryFilterTimer = window.setTimeout(() => {
      libraryFilterTimer = 0;
      renderLibrary(false);
    }, 80);
  }

  let libraryRequest = 0;
  async function loadLibrary(force, animateItems, keepFree = false) {
    if (libraryLoading && !force) return false;
    if (libraryLoaded && !force) {
      if (viewMode === 'library' && (libraryNeedsRender || libraryRenderedDay !== todayStr())) renderLibrary(false);
      return true;
    }
    const request = ++libraryRequest;
    libraryLoading = true;
    try {
      const json = await readJson('/api/review-cards');
      if (request !== libraryRequest) return false;
      compactLibrary=!!json.compact;pageSearch='';matches=null;pageVersion++;
      libraryCards = Array.isArray(json.cards) ? json.cards : [];
      reviewDecks = Array.isArray(json.decks) ? json.decks : [];
      uncategorizedCount = Number(json.uncategorizedCount || 0);
      libraryLoaded = true;
      if (force && !keepFree) resetFreeSession();
      libraryNeedsRender = true;
      if (reviewSurfaceVisible()) syncLibraryOrganizers();
      if (viewMode === 'library') renderLibrary(animateItems !== false);
      return true;
    } catch (error) {
      toast((error && error.message) || '加载卡片库失败', 'error');
      return false;
    } finally {
      if (request === libraryRequest) libraryLoading = false;
    }
  }

  function transitionModePanels(nextMode) {
    if (!sessionEl || !libraryEl) return;
    const incoming = nextMode === 'library' ? libraryEl : sessionEl;
    const outgoing = nextMode === 'library' ? sessionEl : libraryEl;
    clearTimeout(panelTransitionTimer);
    sessionEl.classList.remove('panel-enter', 'panel-leave');
    libraryEl.classList.remove('panel-enter', 'panel-leave');
    if (nextMode === viewMode || reducedMotion()) {
      sessionEl.hidden = nextMode !== 'session';
      libraryEl.hidden = nextMode !== 'library';
      delete root.dataset.reviewTransition;
      return;
    }
    root.dataset.reviewTransition = nextMode;
    incoming.hidden = false;
    outgoing.hidden = false;
    outgoing.classList.add('panel-leave');
    replay(incoming, 'panel-enter');
    panelTransitionTimer = window.setTimeout(() => {
      outgoing.hidden = true;
      outgoing.classList.remove('panel-leave');
      incoming.classList.remove('panel-enter');
      delete root.dataset.reviewTransition;
      panelTransitionTimer = 0;
    }, 380);
  }

  function syncPrimaryModeControls() {
    const activeMode = viewMode === 'library' ? 'library' : reviewMode;
    const actions = {
      scheduled: 'review-show-scheduled',
      free: 'review-show-free',
      library: 'review-show-library',
    };
    Object.keys(actions).forEach((mode) => {
      root.querySelectorAll('[data-action="' + actions[mode] + '"]').forEach((button) => {
        const active = activeMode === mode;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    });
  }

  function showMode(next) {
    controls.close();
    if (next === 'library') stopSessionMotion();
    if (next !== 'scheduled' && practice) { practice = null; loaded = false; }
    const nextPrimaryMode = next === 'library' ? 'library' : (next === 'free' ? 'free' : 'scheduled');
    const nextViewMode = nextPrimaryMode === 'library' ? 'library' : 'session';
    const previousViewMode = viewMode;
    const previousReviewMode = reviewMode;
    if (nextViewMode !== previousViewMode || (nextPrimaryMode !== 'library' && nextPrimaryMode !== previousReviewMode)) {
      sessionGeneration++; statsSequence++;
      feedback = null;
    }
    transitionModePanels(nextViewMode);
    viewMode = nextViewMode;
    syncLibraryVisibility();
    if (nextPrimaryMode === 'library') {
      syncPrimaryModeControls();
      updateStats();
      updateRatingGate();
      loadLibrary(false);
      return;
    }

    reviewMode = nextPrimaryMode;
    root.dataset.reviewMode = reviewMode;
    persistReviewMode();
    syncScopeSelect();
    syncPrimaryModeControls();
    updateStats();
    updateSessionProgress();
    updateRatingGate();
    if (reviewMode === 'free') {
      return ensureFreeReview(false);
    }
    loadPool(false).then((ok) => {
      if (!ok || viewMode !== 'session' || reviewMode !== 'scheduled') return;
      if (previousReviewMode !== 'scheduled' || previousViewMode !== 'session') nextCard();
    });
  }

  async function persistReviewSettings(change, message) {
    const payload = Object.assign({}, reviewSettings, change || {});
    const json = await post('/api/review-settings', payload);
    feedback = null;
    updateRatingGate();
    sessionGeneration++; statsSequence++; loaded = false;
    reviewSettings = Object.assign({}, reviewSettings, json.settings || payload);
    await loadPool(true);
    if (reviewMode === 'free' && viewMode === 'session') {
      resetFreeSession();
      await ensureFreeReview(false);
    }
    if (message) toast(message);
  }

  function settingsFormControl(name) {
    return settingsFormEl && settingsFormEl.elements
      ? settingsFormEl.elements.namedItem(name) : null;
  }

  function cancelDialogEnter(element) {
    const frame = dialogEnterFrames.get(element);
    if (frame) cancelAnimationFrame(frame);
    dialogEnterFrames.delete(element);
  }

  function enterDialog(element) {
    cancelDialogEnter(element);
    element.hidden = false;
    if (element.showPopover && !element.matches(':popover-open')) {
      element.popover = 'manual';
      element.showPopover();
    }
    dialogEnterFrames.set(element, requestAnimationFrame(() => {
      dialogEnterFrames.delete(element);
      element.classList.add('show');
    }));
  }

  function hideDialog(element) {
    if (element.classList.contains('show')) return;
    if (element.hidePopover && element.matches(':popover-open')) element.hidePopover();
    element.hidden = true;
  }

  function dialogIsOpen(element) {
    return element && (element.classList.contains('show') || dialogEnterFrames.has(element));
  }

  const advancedSettings = settingsFormEl.querySelector('.review-advanced');
  function syncRatingSettings() {
    const visible = reviewMode === 'scheduled' && settingsFormControl('ratingMode').value === 'advanced';
    settingsFormControl('simpleAutoReveal').closest('label').hidden = reviewMode !== 'scheduled' || visible;
    advancedSettings.inert = !visible;
    advancedSettings.hidden = !visible;
  }
  settingsFormEl.addEventListener('change', ({target}) => {
    if (target.name === 'ratingMode') syncRatingSettings();
    if (target.checked && target.name === 'requireAnswer') settingsFormControl('afterRating').checked = false;
    if (target.checked && target.name === 'afterRating') settingsFormControl('requireAnswer').checked = false;
  });

  function openSettingsDialog() {
    if (!settingsDialogEl || !settingsFormEl) return;
    clearTimeout(settingsDialogCloseTimer);
    settingsFormControl('sessionLimit').value = String(reviewSettings.sessionLimit || 20);
    settingsFormControl('orderMode').value = reviewSettings.orderMode || 'random';
    settingsFormControl('hideTextTips').checked = reviewPreferences.hideTextTips;
    settingsFormControl('autoRevealAnswer').checked = reviewPreferences.autoRevealAnswer;
    settingsFormControl('ratingMode').value = reviewPreferences.ratingMode;
    for (const name of ['repeatMissed','simpleAutoReveal','requireAnswer','afterRating','showIntervals','doubleClickSticky']) {
      settingsFormControl(name).checked = reviewPreferences[name];
    }
    settingsFormEl.querySelectorAll('[data-review-scheduled-setting]').forEach(field => { field.hidden = reviewMode === 'free'; });
    settingsFormEl.querySelector('[data-review-free-setting]').hidden = reviewMode !== 'free';
    syncRatingSettings();
    controls.sync([settingsFormControl('sessionLimit'), settingsFormControl('orderMode'), settingsFormControl('ratingMode')]);
    settingsFormEl.scrollTop = 0;
    enterDialog(settingsDialogEl);
  }

  function closeSettingsDialog() {
    if (!settingsDialogEl) return;
    cancelDialogEnter(settingsDialogEl);
    controls.close();
    settingsDialogEl.classList.remove('show');
    clearTimeout(settingsDialogCloseTimer);
    settingsDialogCloseTimer = window.setTimeout(() => {
      hideDialog(settingsDialogEl);
    }, 230);
  }

  async function saveSessionSettings() {
    if (!settingsFormEl || !settingsSaveEl) return;
    if (settingsSaveEl.disabled) return;
    settingsSaveEl.disabled = true;
    settingsSaveEl.classList.add('is-saving');
    try {
      const preferences = {
        ratingMode: settingsFormControl('ratingMode').value,
        simpleAutoReveal: settingsFormControl('simpleAutoReveal').checked,
        repeatMissed: settingsFormControl('repeatMissed').checked,
        requireAnswer: settingsFormControl('requireAnswer').checked,
        afterRating: settingsFormControl('afterRating').checked,
        showIntervals: settingsFormControl('showIntervals').checked,
        doubleClickSticky: settingsFormControl('doubleClickSticky').checked,
        hideTextTips: settingsFormControl('hideTextTips').checked,
        autoRevealAnswer: settingsFormControl('autoRevealAnswer').checked,
      };
      const settings = {
        sessionLimit: Number(settingsFormControl('sessionLimit').value || 20),
        orderMode: settingsFormControl('orderMode').value,
        requireReveal: false,
      };
      if (reviewMode === 'scheduled' && (settings.sessionLimit !== reviewSettings.sessionLimit || settings.orderMode !== reviewSettings.orderMode)) {
        await persistReviewSettings(settings);
      }
      applyReviewPreferences(preferences);
      if (!preferences.repeatMissed && Object.keys(groupLoop()?.streak || {}).length) await runLoop('finishLoop');
      updateRatingGate();
      closeSettingsDialog();
      toast('复习设置已保存');
    } catch (error) {
      toast((error && error.message) || '保存复习设置失败', 'error');
    } finally {
      settingsSaveEl.disabled = false;
      settingsSaveEl.classList.remove('is-saving');
    }
  }

  function openHelpDialog() {
    if (!helpDialogEl) return;
    clearTimeout(helpDialogCloseTimer);
    const free = reviewMode === 'free';
    if (helpTitleEl) helpTitleEl.textContent = tr(free ? '自由复习' : '怎么复习');
    if (scheduledHelpEl) scheduledHelpEl.hidden = free;
    scheduledHelpEl.querySelectorAll('[data-simple],[data-advanced]').forEach(item => {
      item.hidden = item.hasAttribute('data-simple') === advanced();
    });
    if (freeHelpEl) freeHelpEl.hidden = !free;
    enterDialog(helpDialogEl);
  }

  function closeHelpDialog() {
    if (!helpDialogEl) return;
    cancelDialogEnter(helpDialogEl);
    helpDialogEl.classList.remove('show');
    clearTimeout(helpDialogCloseTimer);
    helpDialogCloseTimer = window.setTimeout(() => {
      hideDialog(helpDialogEl);
    }, 230);
  }

  function openLibraryHelpDialog() {
    if (!libraryHelpDialogEl) return;
    clearTimeout(libraryHelpDialogCloseTimer);
    const more = libraryHelpDialogEl.querySelector('details');
    if (more) more.open = false;
    enterDialog(libraryHelpDialogEl);
  }

  function closeLibraryHelpDialog() {
    if (!libraryHelpDialogEl) return;
    cancelDialogEnter(libraryHelpDialogEl);
    libraryHelpDialogEl.classList.remove('show');
    clearTimeout(libraryHelpDialogCloseTimer);
    libraryHelpDialogCloseTimer = window.setTimeout(() => {
      hideDialog(libraryHelpDialogEl);
    }, 230);
  }

  function toggleBatchMode() {
    libraryBatchMode = !libraryBatchMode;
    selectedCardIds.clear();
    syncLibraryOrganizers();
    syncRenderedSelection();
  }

  function formControl(name) {
    return formEl && formEl.elements ? formEl.elements.namedItem(name) : null;
  }

  function loadImportResource(src, style) {
    return new Promise((resolve, reject) => {
      const element = document.createElement(style ? 'link' : 'script');
      if (style) { element.rel = 'stylesheet'; element.href = src; }
      else element.src = src;
      element.onload = () => resolve();
      element.onerror = () => { element.remove(); reject(new Error(tr('导入组件加载失败，请重试'))); };
      document.head.appendChild(element);
    });
  }

  async function openImportDialog(trigger) {
    const sequence = ++importOpenSequence;
    if (trigger) trigger.disabled = true;
    try {
      if (!importLoader) {
        importLoader = Promise.all([loadImportResource('review-import.css', true), loadImportResource('review-import-model.js', false)])
          .then(() => loadImportResource('review-import.js', false))
          .catch(error => { importLoader = null; throw error; });
      }
      await importLoader;
      if (sequence !== importOpenSequence || root.getAttribute('aria-hidden') === 'true') return;
      if (!libraryLoaded && !await loadLibrary(false)) return;
      if (sequence !== importOpenSequence || root.getAttribute('aria-hidden') === 'true') return;
      if (!importController) importController = window.RelatumReviewImport.create({
        root,
        decks: () => reviewDecks,
        renderRich,
        afterImport: async () => {
          const previous = new Set(libraryCards.map(card => card.id));
          while (loading || libraryLoading) await new Promise(resolve => setTimeout(resolve, 80));
          const results = await Promise.all([loadPool(true), loadLibrary(true, false)]);
          if (!results.every(Boolean)) {
            libraryLoaded = false; loaded = false;
            throw new Error('refresh-failed');
          }
          const visible = new Set(filteredLibraryCards().map(card => card.id));
          return libraryCards.some(card => !previous.has(card.id) && !visible.has(card.id));
        },
        clearFilters: () => {
          activeDeckFilter = 'all'; activeStatusFilter = 'all';
          if (searchEl) searchEl.value = '';
          syncLibraryOrganizers(); renderLibrary(false);
        },
      });
      closeDialog(); closeDeckDialog(); closeSettingsDialog(); closeHelpDialog(); closeLibraryHelpDialog();
      importController.open(trigger);
    } catch (error) { toast(error.message || '导入组件加载失败，请重试', 'error'); }
    finally { if (trigger) trigger.disabled = false; }
  }

  let editing;

  function completeFormula(context) {
    const token = context.matchBefore(/\\[a-zA-Z]+$/);
    if (!token || !window.MarkdownMini.mathRanges(context.state.doc.toString())
      .some(range => token.from > range.from && token.to < range.to)) return null;
    const names = 'frac sqrt sum prod int iint iiint oint oiint oiiint lim infty partial nabla vec hat bar overline times cdot pm leq geq neq approx rightarrow mathbb mathrm alpha beta gamma delta theta lambda sigma omega pi';
    return {from:token.from, options:names.split(' ').map(name => ({label:'\\'+name}))};
  }

  function releaseEditors() {
    editing?.fields.forEach(field => field.destroy());
    editing = null;
  }

  async function pasteCardImage(file, view, session, maxLength) {
    const doc = view.state.doc, selection = view.state.selection.main;
    session.pending++;
    try {
      const bitmap = await createImageBitmap(file);
      const surface = document.createElement('canvas');
      const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
      surface.width = Math.max(1, Math.round(bitmap.width * scale));
      surface.height = Math.max(1, Math.round(bitmap.height * scale));
      surface.getContext('2d').drawImage(bitmap, 0, 0, surface.width, surface.height);
      bitmap.close();
      const png = await new Promise(resolve => surface.toBlob(resolve, 'image/png'));
      const hash = await crypto.subtle.digest('SHA-256', await png.arrayBuffer());
      const key = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
      if (editing !== session) return;
      if (view.state.doc !== doc || png.size > 4608 * 1024) throw new Error();
      const insert = '![](review-' + key + '.png)';
      if (doc.length - selection.to + selection.from + insert.length > maxLength) throw new Error();
      session.images.set(key, surface.toDataURL());
      view.dispatch({changes:{from:selection.from, to:selection.to, insert}, selection:{anchor:selection.from + insert.length}});
    } catch {
      if (editing === session) toast(tr('图片未插入，请缩小图片或重新粘贴'),'error');
    } finally { session.pending--; }
  }

  // Decorations leave the Markdown document, selection and undo history intact.
  function cardFormatting(CM, session) {
    const focus = CM.StateEffect.define();
    class Fragment extends CM.WidgetType {
      constructor(source, block) {
        super();
        this.source = source;
        this.block = block;
      }
      eq(other) { return this.source === other.source && this.block === other.block; }
      toDOM(view) {
        const node = document.createElement(this.block ? 'div' : 'span');
        node.className = this.block ? 'review-md-block review-body' : 'review-md-inline';
        renderRich(node, this.source, session.images);
        node.onmousedown = event => {
          if (event.button !== 0) return;
          event.preventDefault();
          const start = view.posAtDOM(node);
          view.focus();
          view.dispatch({selection:{anchor:start + 1}});
        };
        return node;
      }
      destroy(node) {
        pendingMathElements.delete(node);
        window.MathJax?.typesetClear?.([node]);
      }
    }
    function format(state, focused) {
      const {doc, selection} = state;
      const ranges = [];
      const active = (from,to) => focused && selection.ranges.some(r => r.from <= to && r.to >= from);
      function replace(from,to,block) {
        const widget = new Fragment(doc.sliceString(from,to),block);
        ranges.push(CM.Decoration.replace({widget,block}).range(from,to));
      }
      const tree = CM.syntaxTree(state);
      for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
        const {from,to,name} = node;
        if (to <= from) continue;
        if (!active(from,to) && /^(Table|Blockquote|FencedCode|BulletList|OrderedList|HorizontalRule|SetextHeading)/.test(name)) {
          replace(from,to,true);
          continue;
        }
        if (name === 'FencedCode' || name === 'CodeBlock') continue;
        const text = doc.sliceString(from,to);
        if (!active(from,to) && (text.startsWith('$$') || text.startsWith('\\['))) {
          replace(from,to,true);
          continue;
        }
        const protectedSpans = [];
        node.cursor().iterate(child => {
          if (child.name === 'InlineCode' || child.name === 'Image') {
            protectedSpans.push({from:child.from,to:child.to});
            if (child.name === 'InlineCode') {
              ranges.push(CM.Decoration.mark({tagName:'code'}).range(child.from,child.to));
            }
            if (child.name === 'Image' && /^!\[.*?\]\(review-[a-f0-9]{64}\.png\)$/.test(doc.sliceString(child.from,child.to))
                && !active(child.from+1,child.to-1)) replace(child.from,child.to,false);
            return false;
          }
        });
        for (const math of window.MarkdownMini.mathRanges(text)) {
          const a = from + math.from, b = from + math.to;
          if (active(a+1,b-1) || protectedSpans.some(s=>s.from<b && s.to>a) || math.body.includes('\n') && active(a,b)) continue;
          replace(a,b,math.body.includes('\n'));
          protectedSpans.push({from:a,to:b});
        }
        for (const h of window.MarkdownMini.noteSyntax.highlights(text,from)) {
          if (h.bodyFrom>=h.bodyTo || protectedSpans.some(s=>s.from<h.to && s.to>h.from)) continue;
          ranges.push(CM.Decoration.mark({tagName:'mark',class:'note-highlight',attributes:{'data-hl':h.color}}).range(h.bodyFrom,h.bodyTo));
          if (!active(h.from,h.to-1)) {
            ranges.push(CM.Decoration.replace({}).range(h.from,h.bodyFrom),CM.Decoration.replace({}).range(h.bodyTo,h.to));
          }
        }
        node.cursor().iterate(child => {
          const {name,from:a,to:b} = child;
          if (a<from || b>to || b<=a) return;
          if (protectedSpans.some(s=>s.from<=a && s.to>=b)) return false;
          if (name.startsWith('ATXHeading')) {
            ranges.push(CM.Decoration.line({class:'review-md-heading level-'+name.slice(-1)}).range(doc.lineAt(a).from));
          } else if (name === 'HeaderMark' || name === 'EmphasisMark') {
            const end = name === 'HeaderMark' && doc.sliceString(b,b+1)===' ' ? b+1 : b;
            if (!active(a,end-1)) ranges.push(CM.Decoration.replace({}).range(a,end));
          } else if (name === 'StrongEmphasis' || name === 'Emphasis') {
            ranges.push(CM.Decoration.mark({tagName:name==='StrongEmphasis'?'strong':'em'}).range(a,b));
          }
        });
      }
      return {focused, decorations:CM.Decoration.set(ranges,true)};
    }
    const field = CM.StateField.define({
      create:state => format(state,false),
      update(value,tr) {
        const focused = tr.effects.find(e=>e.is(focus))?.value ?? value.focused;
        if (!tr.docChanged && !tr.selection && focused===value.focused &&
            CM.syntaxTree(tr.startState)===CM.syntaxTree(tr.state)) return value;
        return format(tr.state,focused);
      },
      provide:f => CM.EditorView.decorations.from(f, v=>v.decorations),
    });
    return [field, CM.EditorView.focusChangeEffect.of((state,focused)=>focus.of(focused))];
  }

  function mountCardField(CM, session, input) {
    const host = document.createElement('div');
    host.className = 'review-md-field';
    host.dataset.field = input.name;
    input.after(host);
    const focused = document.activeElement === input;
    const required = input.required;
    function wrap(left, right = left) {
      return view => {
        const {from,to} = view.state.selection.main;
        view.dispatch({changes:{from,to,insert:left + view.state.sliceDoc(from,to) + right},
          selection:{anchor:from + left.length, head:to + left.length}});
        return true;
      };
    }
    const view = new CM.EditorView({parent:host, state:CM.EditorState.create({
      doc:input.value,
      extensions:[
        CM.markdown({base:CM.markdownLanguage, codeLanguages:CM.relatumCodeLanguages}),
        cardFormatting(CM, session), CM.history(), CM.closeBrackets(),
        CM.relatumCodeHighlighting,
        CM.autocompletion({override:[completeFormula],icons:false}),
        CM.EditorView.lineWrapping, CM.placeholder(input.placeholder),
        CM.EditorView.contentAttributes.of({'aria-label':tr(input.name === 'prompt' ? '问题' : '答案'),
          'aria-required':String(required), 'data-user-content':''}),
        CM.EditorState.changeFilter.of(t => {
          if (!t.docChanged || t.newDoc.length <= input.maxLength || t.newDoc.length < t.startState.doc.length) return true;
          toast(tr('超过字数限制'),'error');
          return false;
        }),
        CM.keymap.of([{key:'Mod-b',run:wrap('**')},{key:'Mod-i',run:wrap('*')},
          {key:'Mod-m',run:wrap('$')}, ...CM.closeBracketsKeymap,...CM.markdownKeymap,...CM.historyKeymap,...CM.defaultKeymap]),
        CM.EditorView.domEventHandlers({
          paste(event, view) {
            const data = event.clipboardData;
            const file = data?.files[0];
            if (file?.type.startsWith('image/')) {
              event.preventDefault();
              pasteCardImage(file,view,session,input.maxLength);
              return true;
            }
            const text = data?.getData('text/plain');
            if (!text) return false;
            const {from,to} = view.state.selection.main;
            const context = () => ({before:view.state.sliceDoc(0,from),after:view.state.sliceDoc(to)});
            const md = window.MarkdownMini;
            const math = md?.normalizePastedMath?.(text,context,false) ?? text;
            const insert = md?.pastedLinkMarkdown?.(math,data.getData('text/html'),context,false) ?? math;
            if (insert === text) return false;
            event.preventDefault();
            view.dispatch(view.state.replaceSelection(insert));
            return true;
          },
        }),
        CM.EditorView.updateListener.of(update => {
          if (!update.docChanged) return;
          input.value = update.state.doc.toString();
        }),
      ],
    })});
    input.required = false;
    input.hidden = true;
    if (focused) {
      view.dispatch({selection:{anchor:input.selectionStart,head:input.selectionEnd}});
      view.focus();
    }
    return {view, destroy() {
      view.destroy();
      host.remove();
      input.hidden = false;
      input.required = required;
    }};
  }

  function openDialog(cardId,detail) {
    if (!dialogEl || !formEl) return;
    if (!libraryLoaded) {
      loadLibrary(false).then((ok) => { if (ok) openDialog(cardId); });
      return;
    }
    if(cardId && compactLibrary && !detail){
      const generation=sessionGeneration;
      requestPractice({action:'details',ids:[cardId]}).then(data=>{
        if(generation===sessionGeneration && data.cards.length)openDialog(cardId,data.cards[0]);
      }).catch(err=>toast(err.message,'error'));
      return;
    }
    clearTimeout(dialogCloseTimer);
    releaseEditors();
    const card = detail || (cardId ? libraryCards.find((item) => item.id === cardId) : null);
    formEl.reset();
    formControl('id').value = card ? card.id : '';
    formControl('prompt').value = card ? card.original ?? card.prompt : '';
    formControl('answer').value = card ? card.solution ?? card.answer : '';
    formControl('kind').value = card?.type || 'basic';
    formControl('choices').value = card?.options || '';
    formControl('source').value = card?.source || '';
    let ref;
    try {ref=JSON.parse(card?.source);} catch {}
    const sync=actionButton('sync-source');
    const unlink=actionButton('unlink');
    unlink.hidden=!card?.source;
    sync.hidden=!(ref?.kind==='canvas'||ref?.kind==='note'&&ref.length>0);
    unlink.onclick=()=>{formControl('source').value='';sync.hidden=unlink.hidden=true;};
    sync.onclick=async()=>{
      const source=card.source;
      try {
        const data=await readJson((ref.kind==='note'?'/api/note?path=':'/api/load?path=')+encodeURIComponent(ref.path));
        if(formControl('id').value!==card.id || source!==formControl('source').value || !dialogIsOpen(dialogEl))return;
        const node=data.data?.nodes?.find(n=>n.id===ref.id);
        const text=ref.kind==='note'?data.content.slice(ref.from,ref.from+ref.length):node?.text||node?.body;
        if(!text)throw new Error(tr('来源不可用'));
        if(window.confirm(tr('确认将下列内容放入答案？保存卡片后生效。')+'\n\n'+String(text).slice(0,500))){
          const view = editing?.fields.get('answer')?.view;
          if (text.length > formControl('answer').maxLength) return toast(tr('答案过长'),'error');
          if (view) view.dispatch({changes:{from:0,to:view.state.doc.length,insert:text}});
          else formControl('answer').value=text;
        }
      } catch(err){toast(err.message,'error');}
    };
    controls.sync(formControl('kind'));
    updateFormat();
    formControl('notes').value = card ? card.notes : '';
    syncLibraryOrganizers();
    formControl('deckName').value = card && deckById(card.deckId) ? card.deckName : '';
    syncDeckPickerState();
    closeDeckPicker();
    formControl('tags').value = card && Array.isArray(card.tags) ? card.tags.join(', ') : '';
    formControl('status').value = card ? card.status : 'active';
    controls.sync(formControl('status'));
    if (cardMoreEl) cardMoreEl.open = false;
    if (dialogTitleEl) dialogTitleEl.textContent = tr(card ? '编辑卡片' : '新建卡片');
    clearTimeout(deleteArmTimer);
    deleteArmed = false;
    if (deleteEl) {
      deleteEl.hidden = !card;
      deleteEl.textContent = tr('删除卡片');
    }
    enterDialog(dialogEl);
    const session = editing = {fields:new Map(), images:new Map(), pending:0};
    window.RelatumLoadCodeMirror().then(CM => {
      if (editing !== session) return;
      for (const name of ['prompt','answer']) session.fields.set(name,mountCardField(CM,session,formControl(name)));
    }).catch(error => {
      if (editing === session) releaseEditors();
      console.warn('Markdown editor unavailable',error);
    });
    setTimeout(() => {
      if (editing && editing !== session) return;
      const prompt = editing?.fields.get('prompt')?.view || formControl('prompt');
      if (prompt && dialogEl.classList.contains('show') && !dialogEl.contains(document.activeElement) && !controls.contains(document.activeElement)) prompt.focus({ preventScroll: true });
    }, 80);
  }

  function closeDialog() {
    if (!dialogEl) return;
    cancelDialogEnter(dialogEl);
    controls.close();
    clearTimeout(deleteArmTimer);
    deleteArmed = false;
    closeDeckPicker();
    dialogEl.classList.remove('show');
    clearTimeout(dialogCloseTimer);
    dialogCloseTimer = setTimeout(() => {
      hideDialog(dialogEl);
      releaseEditors();
    }, 230);
  }

  async function refreshChangedCards() {
    const keepFree = reviewMode === 'free' && freeInitialized;
    if (keepFree) feedback = null;
    const [, refreshed] = await Promise.all([loadPool(true, true), loadLibrary(true, true, keepFree)]);
    if (refreshed && reviewMode === 'free' && viewMode === 'session') await ensureFreeReview(false);
  }

  async function saveCard() {
    if (!formEl || !saveEl) return;
    if (saveEl.disabled) return;
    if (editing?.pending) return toast(tr('图片处理中，请稍后保存'));
    if (!formControl('prompt').value.trim()) {
      editing?.fields.get('prompt')?.view.focus();
      return toast(tr('请填写问题'),'error');
    }
    const id = String(formControl('id').value || '').trim();
    const payload = {
      id: id,
      type: formControl('kind').value, source:formControl('source').value,
      options:formControl('choices').value,
      prompt: formControl('prompt').value,
      answer: formControl('answer').value,
      notes: formControl('notes').value,
      deckName: formControl('deckName').value,
      tags: formControl('tags').value,
      status: formControl('status').value,
    };
    if (editing?.images.size) {
      payload.images = {};
      for (const [key,data] of editing.images) {
        if ([payload.prompt,payload.answer].some(s=>s.includes('review-'+key+'.png'))) payload.images[key] = data.split(',')[1];
      }
      if (Object.values(payload.images).reduce((sum,s)=>sum+s.length,0) > 6*1024*1024)
        return toast(tr('图片总大小超过限制，请减少图片'),'error');
    }
    saveEl.disabled = true;
    saveEl.classList.add('is-saving');
    saveEl.setAttribute('aria-busy', 'true');
    try {
      try {
        await post(id ? '/api/review-card-update' : '/api/review-card-create', payload);
      } catch(error){
        if(!id || !Array.isArray(error.variants))throw error;
        if(!window.confirm(tr('此次修改会删除派生卡及其学习进度，是否继续？')+' × '+error.variants.length))return;
        await post('/api/review-card-update',{...payload,confirmVariants:error.variants});
      }
      closeDialog();
      await refreshChangedCards();
      toast(id ? '卡片已更新' : '卡片已创建');
    } catch (error) {
      toast((error && error.message) || '保存卡片失败', 'error');
    } finally {
      saveEl.disabled = false;
      saveEl.classList.remove('is-saving');
      saveEl.removeAttribute('aria-busy');
    }
  }

  async function deleteCurrentCard() {
    const cardId = String((formControl('id') && formControl('id').value) || '').trim();
    if (!cardId) return;
    if (!deleteArmed) {
      deleteArmed = true;
      if (deleteEl) deleteEl.textContent = tr('再次点击确认删除');
      toast('删除后无法恢复，再点击一次确认', 'confirm');
      clearTimeout(deleteArmTimer);
      deleteArmTimer = setTimeout(() => {
        deleteArmed = false;
        if (deleteEl) deleteEl.textContent = tr('删除卡片');
      }, 3200);
      return;
    }
    try {
      await post('/api/review-card-delete', { id: cardId });
      closeDialog();
      await refreshChangedCards();
      toast('卡片已删除');
    } catch (error) {
      toast((error && error.message) || '删除卡片失败', 'error');
    }
  }

  function deckFormControl(name) {
    return deckFormEl && deckFormEl.elements ? deckFormEl.elements.namedItem(name) : null;
  }

  function openDeckDialog(deckId) {
    if (!deckDialogEl || !deckFormEl) return;
    if (!libraryLoaded) {
      loadLibrary(false).then((ok) => { if (ok) openDeckDialog(deckId); });
      return;
    }
    const deck = deckId ? deckById(deckId) : null;
    deckFormEl.reset();
    deckFormControl('id').value = deck ? deck.id : '';
    deckFormControl('name').value = deck ? deck.name : '';
    if (deckDialogTitleEl) deckDialogTitleEl.textContent = tr(deck ? '编辑卡组' : '新建卡组');
    deckDeleteArmed = false;
    clearTimeout(deckDeleteArmTimer);
    if (deckDeleteEl) {
      deckDeleteEl.hidden = !deck;
      deckDeleteEl.textContent = tr('删除卡组');
    }
    clearTimeout(deckDialogCloseTimer);
    enterDialog(deckDialogEl);
    setTimeout(() => deckFormControl('name').focus(), 80);
  }

  function closeDeckDialog() {
    if (!deckDialogEl) return;
    cancelDialogEnter(deckDialogEl);
    deckDeleteArmed = false;
    clearTimeout(deckDeleteArmTimer);
    deckDialogEl.classList.remove('show');
    clearTimeout(deckDialogCloseTimer);
    deckDialogCloseTimer = setTimeout(() => {
      hideDialog(deckDialogEl);
    }, 230);
  }

  async function saveDeck() {
    if (!deckFormEl || !deckSaveEl) return;
    if (deckSaveEl.disabled) return;
    const id = String(deckFormControl('id').value || '').trim();
    deckSaveEl.disabled = true;
    deckSaveEl.classList.add('is-saving');
    deckSaveEl.setAttribute('aria-busy', 'true');
    try {
      await post(id ? '/api/review-deck-update' : '/api/review-deck-create', {
        id: id,
        name: deckFormControl('name').value,
      });
      closeDeckDialog();
      await Promise.all([loadPool(true), loadLibrary(true, false)]);
      toast(id ? '卡组已更新' : '卡组已创建');
    } catch (error) {
      toast((error && error.message) || '保存卡组失败', 'error');
    } finally {
      deckSaveEl.disabled = false;
      deckSaveEl.classList.remove('is-saving');
      deckSaveEl.removeAttribute('aria-busy');
    }
  }

  async function deleteCurrentDeck() {
    const deckId = String((deckFormControl('id') && deckFormControl('id').value) || '').trim();
    if (!deckId) return;
    if (!deckDeleteArmed) {
      deckDeleteArmed = true;
      if (deckDeleteEl) deckDeleteEl.textContent = tr('再次点击确认删除');
      toast('删除卡组后，卡片会回到未分类', 'confirm');
      clearTimeout(deckDeleteArmTimer);
      deckDeleteArmTimer = setTimeout(() => {
        deckDeleteArmed = false;
        if (deckDeleteEl) deckDeleteEl.textContent = tr('删除卡组');
      }, 3200);
      return;
    }
    try {
      await post('/api/review-deck-delete', { id: deckId });
      if (activeDeckFilter === deckId) activeDeckFilter = 'all';
      closeDeckDialog();
      await Promise.all([loadPool(true), loadLibrary(true, false)]);
      toast('卡组已删除，卡片已移到未分类');
    } catch (error) {
      toast((error && error.message) || '删除卡组失败', 'error');
    }
  }

  async function applyBatchChange(change, message) {
    const ids = Array.from(selectedCardIds);
    if (!ids.length) return;
    if (batchBarEl) batchBarEl.setAttribute('aria-busy', 'true');
    try {
      await post('/api/review-cards-batch', Object.assign({ ids: ids }, change));
      selectedCardIds.clear();
      if (batchDeckEl) batchDeckEl.value = '__keep__';
      if (batchStatusEl) batchStatusEl.value = '__keep__';
      controls.sync([batchDeckEl, batchStatusEl]);
      await Promise.all([loadPool(true), loadLibrary(true)]);
      toast(message);
    } catch (error) {
      toast((error && error.message) || '批量更新卡片失败', 'error');
    } finally {
      if (batchBarEl) batchBarEl.removeAttribute('aria-busy');
    }
  }

  async function deleteSelectedCards() {
    const ids = Array.from(selectedCardIds);
    if (!ids.length) return;
    if (!batchDeleteArmed) {
      batchDeleteArmed = true;
      if (batchDeleteEl) batchDeleteEl.textContent = tr('再次点击确认删除');
      toast('删除后无法恢复，再点击一次确认', 'confirm');
      clearTimeout(batchDeleteArmTimer);
      batchDeleteArmTimer = setTimeout(() => {
        batchDeleteArmed = false;
        if (batchDeleteEl) batchDeleteEl.textContent = tr('删除所选');
      }, 3200);
      return;
    }
    try {
      await post('/api/review-cards-batch-delete', { ids: ids });
      selectedCardIds.clear();
      batchDeleteArmed = false;
      await Promise.all([loadPool(true), loadLibrary(true)]);
      toast('所选卡片已删除');
    } catch (error) {
      toast((error && error.message) || '批量删除卡片失败', 'error');
    }
  }

  // The same buttons survive card changes. A fresh press on the next card can
  // still belong to the browser's multi-click sequence at this screen position.
  let reviewPress = null;
  actionsEl.addEventListener('pointerdown', event => {
    const button = event.target.closest('.review-action');
    reviewPress = event.button === 0 && button ? {
      button, card: current, feedback, generation: sessionGeneration,
      locked: button.getAttribute('aria-disabled') === 'true',
    } : null;
  });
  actionsEl.addEventListener('pointercancel', () => { reviewPress = null; });
  window.addEventListener('blur', () => { reviewPress = null; });

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    const action = button && button.dataset.action;
    if (!action) return;
    if (ratingButtons.includes(button) || nextButtons.includes(button)) {
      const press = reviewPress;
      reviewPress = null;
      if (event.ctrlKey || event.metaKey || event.altKey || button.getAttribute('aria-disabled') === 'true') {
        event.preventDefault(); return;
      }
      // Keyboard activation has no pointer press. Never carry a held click
      // across a save, a feedback step or a change of card.
      if (event.detail > 0 && (!press || press.locked || press.button !== button ||
          press.card !== current || press.feedback !== feedback || press.generation !== sessionGeneration)) return;
      if (action === 'review-next') skipCard();
      else mark(grades[ratingButtons.indexOf(button)]);
      return;
    }
    if (action === 'review-mark-retry') { if (pendingRating) submitRating(pendingRating); return; }
    if (action === 'review-show-scheduled') { showMode('scheduled'); return; }
    if (action === 'review-show-free') {
      if (emptyEl.contains(button)) withSummaryBusy(button, () => showMode('free'));
      else showMode('free');
      return;
    }
    if (action === 'review-show-library') { showMode('library'); return; }
    if (action === 'review-import-open') { openImportDialog(button); return; }
    if (action === 'review-card-new') { openDialog(''); return; }
    if (action === 'review-card-edit') { openDialog(button.dataset.cardId); return; }
    if (action === 'review-card-delete') { deleteCurrentCard(); return; }
    if (action === 'review-dialog-close') { closeDialog(); return; }
    if (action === 'review-settings-open') { openSettingsDialog(); return; }
    if (action === 'review-settings-close') { closeSettingsDialog(); return; }
    if (action === 'review-help-open') { openHelpDialog(); return; }
    if (action === 'review-help-close') { closeHelpDialog(); return; }
    if (action === 'review-library-help-open') { openLibraryHelpDialog(); return; }
    if (action === 'review-library-help-close') { closeLibraryHelpDialog(); return; }
    if (action === 'review-session-again') { withSummaryBusy(button, () => loadPool(true)); return; }
    if (action === 'review-deck-new') { openDeckDialog(''); return; }
    if (action === 'review-deck-edit') { openDeckDialog(button.dataset.deckId); return; }
    if (action === 'review-deck-edit-current') { openDeckDialog(activeDeckFilter); return; }
    if (action === 'review-status-filter') {
      activeStatusFilter = button.dataset.status || 'all';
      syncLibraryOrganizers();
      renderLibrary(true);
      return;
    }
    if (action === 'review-batch-mode') { toggleBatchMode(); return; }
    if (action === 'review-deck-dialog-close') { closeDeckDialog(); return; }
    if (action === 'review-deck-delete') { deleteCurrentDeck(); return; }
    if (action === 'review-batch-delete') { deleteSelectedCards(); return; }
    if (action === 'review-selected' && selectedCardIds.size) {
      const ids=[...selectedCardIds];
      showMode('scheduled');
      loadPool(false).then(ok=>{if(ok && scheduledVisible())runPractice({action:'start',kind:'custom',ids,size:ids.length});});
      return;
    }
    if (action === 'review-show-answer') { toggleAnswer(); return; }
    if (action === 'review-edit-here' && current) { openDialog(current.id); return; }
    if (action === 'review-focus') { root.classList.toggle('review-focused'); return; }
    if (action === 'review-finish-loop') { runLoop('finishLoop'); return; }
    if (action === 'review-exit') {
      const leave = () => { rememberSession(''); return loadPool(true); };
      if (emptyEl.hidden) leave();
      else withSummaryBusy(button, leave);
      return;
    }
    if (button.dataset.group) {
      withSummaryBusy(button, () => runPractice({action:'start',kind:button.dataset.group,session:practice?.session}));
      return;
    }
    if (['review-special','review-weak','review-stats','review-history'].includes(action)) { openTools(action); return; }
    if (['review-flag','review-later','review-undo'].includes(action)) { changeCard(action.slice(7)); return; }
  });

  if (formEl) formEl.addEventListener('submit', (event) => {
    event.preventDefault();
    saveCard();
  });
  if (cardDeckInputEl) {
    cardDeckControl = controls.bindInput(cardDeckInputEl, {
      label: () => tr('卡组（可选）'), allowCreate: true,
      createHint: () => tr('保存卡片时创建'), value: () => cardDeckInputEl.value,
      choices: () => [{ value: '', label: tr('未分类') }, ...reviewDecks.map(deck => ({ value: deck.name, label: deck.name }))],
      choose(value) { cardDeckInputEl.value = value; syncDeckPickerState(); },
      onInput: syncDeckPickerState,
    });
  }
  if (deckFormEl) deckFormEl.addEventListener('submit', (event) => {
    event.preventDefault();
    saveDeck();
  });
  if (settingsFormEl) settingsFormEl.addEventListener('submit', (event) => {
    event.preventDefault();
    saveSessionSettings();
  });
  if (searchEl) searchEl.addEventListener('input', scheduleLibraryFilterRender);
  if (deckFilterSelectEl) deckFilterSelectEl.addEventListener('change', () => {
    activeDeckFilter = deckFilterSelectEl.value || 'all';
    syncLibraryOrganizers();
    renderLibrary(true);
  });
  if (libraryListEl) libraryListEl.addEventListener('change', (event) => {
    const input = event.target.closest('[data-role="review-card-select"]');
    if (!input) return;
    if (input.checked) selectedCardIds.add(input.dataset.cardId);
    else selectedCardIds.delete(input.dataset.cardId);
    const item = input.closest('.review-library-item');
    if (item) item.classList.toggle('is-selected', input.checked);
    updateBatchBar();
  });
  if (selectAllEl) selectAllEl.addEventListener('change', () => {
    if (selectAllEl.checked) visibleLibraryIds.forEach((id) => selectedCardIds.add(id));
    else visibleLibraryIds.forEach((id) => selectedCardIds.delete(id));
    syncRenderedSelection();
  });
  if (batchDeckEl) batchDeckEl.addEventListener('change', () => {
    if (batchDeckEl.value === '__keep__') return;
    applyBatchChange({ deckId: batchDeckEl.value }, '卡片已移动到新卡组');
  });
  if (batchStatusEl) batchStatusEl.addEventListener('change', () => {
    if (batchStatusEl.value === '__keep__') return;
    applyBatchChange({ status: batchStatusEl.value }, '卡片状态已批量更新');
  });
  if (scopeSelectEl) scopeSelectEl.addEventListener('change', async () => {
    const value = scopeSelectEl.value || 'all';
    const change = value.startsWith('deck:')
      ? { scopeMode: 'deck', scopeDeckId: value.slice(5) }
      : { scopeMode: value, scopeDeckId: '' };
    scopeSelectEl.disabled = true;
    controls.sync(scopeSelectEl);
    try {
      await persistReviewSettings(change, '复习范围已切换');
    } catch (error) {
      syncScopeSelect();
      toast((error && error.message) || '切换复习范围失败', 'error');
    } finally {
      scopeSelectEl.disabled = false;
      controls.sync(scopeSelectEl);
    }
  });
  if (window.RelatumI18n && typeof window.RelatumI18n.onChange === 'function') {
    window.RelatumI18n.onChange(() => {
      if (libraryLoaded && viewMode === 'library') {
        syncLibraryOrganizers();
        renderLibrary(false);
      }
      syncPrimaryModeControls();
      syncDeckPickerState();
      controls.close();
      controls.refresh();
      if (viewMode === 'session') {
        if (current && feedback) {
          updateCardMetadata(); updateStats(); updateSessionProgress(); updateRatingGate();
          if (!String(current.answer || '').trim()) setText(answerRevealEl, tr('未填写答案'));
        } else if (current) renderCard(current);
        else renderEmpty();
      } else {
        updateStats();
      }
    });
  }
  function reviewKey(event) {
    return event.code === 'Space' || event.key === ' ' ? ' ' : String(event.key || '').toLowerCase();
  }
  document.addEventListener('keyup', event => heldReviewKeys.delete(reviewKey(event)), true);
  window.addEventListener('blur', () => heldReviewKeys.clear());
  document.addEventListener('keydown', (event) => {
    if (importController?.isOpen) return;
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || controls.contains(event.target)) return;
    if (toolsDialog.open) return;
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase()==='z' && scheduledVisible()
        && loopUndo() && !event.repeat && !event.target.closest('input,textarea,[contenteditable],dialog,[role=dialog]')) {
      event.preventDefault(); changeCard('undo'); return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || document.hidden || document.documentElement.dataset.desktopMinimized === '1') return;
    if (event.key === 'Escape') {
      if (dialogIsOpen(dialogEl)) { closeDialog(); return; }
      if (dialogIsOpen(deckDialogEl)) { closeDeckDialog(); return; }
      if (dialogIsOpen(settingsDialogEl)) { closeSettingsDialog(); return; }
      if (dialogIsOpen(helpDialogEl)) { closeHelpDialog(); return; }
      if (dialogIsOpen(libraryHelpDialogEl)) { closeLibraryHelpDialog(); return; }
    }
    if (root.getAttribute('aria-hidden') === 'true') return;
    if ([dialogEl, deckDialogEl, settingsDialogEl, helpDialogEl, libraryHelpDialogEl].some(dialogIsOpen)) return;
    const target = event.target;
    if (target && target.closest && target.closest('input, textarea, select, [role="combobox"], [contenteditable="true"]')) return;
    if (event.key === '?') {
      event.preventDefault();
      if (viewMode === 'library') openLibraryHelpDialog();
      else openHelpDialog();
      return;
    }
    if (viewMode !== 'session') return;
    const key = reviewKey(event), continuedKey = continueKeys.has(key);
    const again = !current && scheduledVisible() && !emptyEl.hidden &&
      emptyEl.querySelector('.review-empty-cta[data-group="mixed"]');
    if (!current && (!again || !continuedKey || event.shiftKey || target.closest('dialog,[role=dialog]'))) return;
    const held = heldReviewKeys.has(key);
    if (continuedKey) heldReviewKeys.add(key);
    if (continuedKey && (event.repeat || held)) { event.preventDefault(); return; }
    const focusedButton = target && target.closest && target.closest('button');
    if ((key === ' ' || key === 'enter') && focusedButton && focusedButton !== again
        && !ratingButtons.includes(focusedButton) && !nextButtons.includes(focusedButton)) return;
    if (again) {
      event.preventDefault();
      if (!practiceBusy && !loading && !marking && !pendingRating) again.click();
      return;
    }
    if (feedback) {
      if (continuedKey) { event.preventDefault(); continueCard(); }
      return;
    }
    if (event.code === 'Space') { event.preventDefault(); toggleAnswer(); return; }
    if (/^[1-4]$/.test(key)) {
      const grade = activeGrades()[Number(key)-1];
      if (grade) { event.preventDefault(); mark(grade); }
      return;
    }
    if (key==='e' && !event.repeat) { event.preventDefault(); openDialog(current.id); return; }
    const shortcutKey = event.key.toLowerCase();
    if (shortcutKey === 'n' || (reviewMode === 'free' && shortcutKey === 'd')) {
      event.preventDefault();
      skipCard();
    }
  });

  async function activateReview() {
    syncLibraryVisibility();
    const ok = await loadPool(!!(nextTime && !current && !practice && Date.parse(nextTime)<=Date.now()));
    if (!ok) return false;
    if (reviewMode === 'free' && (!freeInitialized || !libraryLoaded || freeCurrentId !== (current && current.id))) {
      return ensureFreeReview(false);
    }
    return true;
  }

  async function reloadReview() {
    const results = await Promise.all([loadPool(true), loadLibrary(true)]);
    if (reviewMode === 'free' && viewMode === 'session' && results[1]) {
      return ensureFreeReview(false);
    }
    return results;
  }

  const toolsDialog = document.createElement('dialog');
  const scratch=root.querySelector('.review-scratch');
  try { scratch.open=localStorage.getItem('canvas:reviewDraftOpen:v1')==='1'; } catch {}
  scratch.addEventListener('toggle',()=>{
    try { localStorage.setItem('canvas:reviewDraftOpen:v1',scratch.open?'1':'0'); } catch {}
  });
  toolsDialog.className = 'review-tools-dialog';
  toolsDialog.setAttribute('closedby','any');
  root.append(toolsDialog);
  const requestPractice = payload => post('/api/review-practice',payload);
  async function linkGoal(task,title) {
    const modal=element(document.body,'dialog');
    modal.className='review-tools-dialog';
    modal.onclose=()=>modal.remove();
    const head=element(modal,'header');
    element(head,'strong',title);element(head,'button','×',()=>modal.close());
    const body=element(modal,'section');
    modal.showModal();
    try {
      const data=await requestPractice({action:'goals',task});
      const select=element(body,'select');
      select.add(new Option(tr('未关联'),''));
      for (const d of data.decks)select.add(new Option(d.name+' · '+tr('待复习')+' '+d.due+' / '+d.n,d.id,false,!!d.linked));
      element(body,'button',tr('保存'),async()=>{
        try {await requestPractice({action:'link',task,deck:select.value});modal.close();}
        catch(e){element(body,'p',e.message);}
      });
    } catch(e){element(body,'p',e.message);}
  }
  const sessionKey = ()=>'canvas:reviewPractice:v1:'+scopeKey();
  function savedSession() {
    try { return localStorage.getItem(sessionKey()); } catch { return ''; }
  }
  function rememberSession(id) {
    try { if (id) localStorage.setItem(sessionKey(),id); else localStorage.removeItem(sessionKey()); } catch {}
  }
  function practiceButtons() {
    const link = (kind,label)=>'<button type="button" data-action="review-start" data-group="'+kind+'">'+tr(label)+'</button>';
    const wrong = practice?.done.some(v=>v==='forgot'||v==='vague');
    const dueNow = nextTime && Date.parse(nextTime)<=Date.now();
    const dueAction = dueNow ? '<button type="button" data-action="'+(practice?'review-exit':'review-session-again')+'">'+
      tr('继续计划复习')+'</button>' : '';
    return (nextTime && !dueNow ? '<span>'+tr('下次补练')+' '+nextTime.slice(11,16)+'</span>' : '')+
      '<button type="button" class="review-empty-cta" data-action="review-start" data-group="'+(learned?'mixed':'early')+'">'+
      tr(learned?'再来一组 →':'提前学习新卡')+'</button><div class="review-extra-links">'+
      dueAction+
      (wrong ? link('retry','重练薄弱项') : learned ? link('weak','巩固薄弱项') : '')+
      '<button type="button" data-action="review-show-free">'+tr('自由复习')+'</button></div>';
  }
  async function withSummaryBusy(button, start) {
    if (practiceBusy || marking || loading || pendingRating || button.disabled) return;
    const buttons = [...emptyEl.querySelectorAll('button'), actionButton('exit')];
    const label = button.textContent;
    for (const item of buttons) item.disabled = true;
    button.setAttribute('aria-busy','true');
    const timer = setTimeout(() => {
      if (emptyEl.contains(button) && !emptyEl.hidden) setText(button,tr('正在选卡…'));
    }, 180);
    try {
      await start();
    } finally {
      clearTimeout(timer);
      button.removeAttribute('aria-busy');
      setText(button,label);
      for (const item of buttons) item.disabled = false;
    }
  }
  function applyLoop(loop) {
    const cards = new Map(pool.map(card=>[card.id,card]));
    scheduledLoop = loop;
    pool = loop.queue.map(id=>cards.get(id)).filter(Boolean);
    sessionInitialCount = loop.total;
    sessionReviewedCount = loop.total-loop.queue.length;
    lastUndo = '';
  }

  async function runLoop(action,rating,reviewAfter=false) {
    const loop = groupLoop();
    if (!loop || practiceBusy || marking || pendingRating || loading) return;
    const payload = {action,cardId:current?.id,rating,elapsed:Math.round(performance.now()-shownAt),
      ...loopFields(loop),requestId:action==='undoLoop'?loop.undo:newRequest()};
    if (practice) return runPractice({...payload,session:practice.session});
    const generation = sessionGeneration;
    practiceBusy=true;
    updateRatingGate();
    try {
      const data = await requestPractice(payload);
      if (generation!==sessionGeneration || data.scope!==scopeKey()) return;
      if (action==='undoLoop') {
        lastUndo='';
        libraryLoaded=false;
        await loadPool(true);
        return;
      }
      applyLoop(data.loop);
      if (reviewAfter) {
        beginFeedback('rating',true,rating);
        updateSessionProgress();
      } else nextCard();
    } catch(error) {
      if (generation===sessionGeneration) {
        toast(error.message,'error');
        await loadPool(true);
      }
    } finally {
      practiceBusy=false;
      updateRatingGate();
    }
  }

  async function runPractice(payload, reviewAfter = false) {
    if (practiceBusy || marking || pendingRating || reviewMode!=='scheduled') return;
    if (loadedDay!==todayStr()) { await loadPool(true);return; }
    const generation = sessionGeneration;
    practiceBusy = true;
    if (!reviewAfter && payload.action === 'answer') contentEl.classList.add('review-advancing');
    updateRatingGate();
    try {
      const repeat = practice?.loop?.streak[payload.cardId]!=null;
      if (payload.action==='answer' || payload.action==='skip') {
        Object.assign(payload,loopFields(practice?.loop),{requestId:newRequest(),repeatMissed:reviewPreferences.repeatMissed});
      }
      const data = await requestPractice(payload);
      if (generation!==sessionGeneration || data.day!==todayStr() || data.scope!==scopeKey()) return;
      practice = data;
      syncScopeSelect();
      clearTimeout(examTimer);
      if (data.cards.length && data.deadline) examTimer=setTimeout(()=>{
        if (practice===data) runPractice({action:'resume',session:data.session});
      },Math.max(100,Date.parse(data.deadline)-Date.now()+200));
      rememberSession(data.cards.length ? data.session : '');
      if (payload.action==='answer' && !data.expired && !repeat) extraToday++;
      if (payload.action==='undoLoop') await refreshRatingStatistics();
      if (reviewAfter && !data.expired && current?.id === payload.cardId) {
        beginFeedback('rating', true, payload.rating);
        updateStats();
        updateSessionProgress();
      } else renderCard(data.cards[0]);
    } catch (error) {
      if (generation!==sessionGeneration) return;
      if (error.status===400 && payload.action==='resume') rememberSession('');
      if (payload.action!=='resume') toast(error.message,'error');
      if (loadedDay!==todayStr()) await loadPool(true);
      else if (practice && ['answer','skip','finishLoop','undoLoop'].includes(payload.action)) {
        practiceBusy=false;
        await loadPool(true,true);
      }
    } finally {
      contentEl.classList.remove('review-advancing');
      practiceBusy=false; updateRatingGate();
    }
  }
  async function changeCard(action,id=current?.id) {
    if (action==='undo' && groupLoop()) return runLoop('undoLoop');
    if (marking || pendingRating || practiceBusy || loading) return;
    const generation = sessionGeneration;
    try {
      await requestPractice({action,cardId:id,requestId:lastUndo});
      if (generation!==sessionGeneration) return;
      if (action==='flag' && current?.id===id) {
        current.flagged=!current.flagged;
        setText(actionButton('flag'),tr(current.flagged?'★ 疑难':'☆ 疑难'));
      } else {
        lastUndo=''; libraryLoaded=false;
        await loadPool(true);
      }
    } catch (err) { toast(err.message,'error'); }
  }
  function element(parent,tag,text,click) {
    const node = document.createElement(tag);
    if (text!=null) node.textContent=text;
    if (tag==='button') node.type='button';
    if (click) node.addEventListener('click',click);
    parent.append(node);
    return node;
  }
  async function openTools(mode) {
    toolsDialog.replaceChildren();
    const head = element(toolsDialog,'header');
    element(head,'strong',tr(mode==='review-stats'?'统计':mode==='review-weak'?'疑难':'专项练习'));
    element(head,'button','×',()=>toolsDialog.close()).setAttribute('aria-label',tr('关闭'));
    toolsDialog.showModal();
    const body = element(toolsDialog,'section');
    const field = (name,value,type='number')=>{
      const label=element(body,'label',tr(name));
      const input=element(label,'input'); input.type=type; input.value=value;
      return input;
    };
    const start = async options=>{
      toolsDialog.close();
      if (reviewMode!=='scheduled') { showMode('scheduled'); await loadPool(false); }
      await runPractice({action:'start',...options});
    };
    try {
      if(mode==='review-history' && current){
        head.firstChild.textContent=tr('历史');
        const data=await requestPractice({action:'history',cardId:current.id});
        if (!toolsDialog.open || !body.isConnected) return;
        if(!data.items.length)element(body,'p',tr('暂无记录'));
        for(const item of data.items)element(body,'div',item.reviewed_at.replace('T',' ')+'　'+
          tr(['忘记','困难','记得','轻松'][grades.indexOf(item.rating)])+' → '+item.next_due_on);
        return;
      }
      if (mode==='review-special') {
        const size=field('题数',reviewSettings.sessionLimit);
        const tag=field('标签（可选）','','text');
        const since=field('创建于此日或之后','','date');
        const maturity=element(element(body,'label',tr('熟练度')),'select');
        for(const name of ['全部','生','疑','熟'])maturity.add(new Option(tr(name),name==='全部'?'':name));
        const mistakes=field('仅近七天答错','','checkbox');
        const kind=element(element(body,'label',tr('题型')),'select');
        kind.add(new Option(tr('全部'),''));
        for (const item of formControl('kind').options) kind.add(new Option(item.text,item.value));
        const duration=field('考试时长（分钟）',30);
        const date=field('考试日期','','date');
        const plan=element(body,'p');
        date.onchange=()=>{plan.textContent=tr('每日建议练习')+' '+Math.ceil(activeCount/Math.max(1,Math.ceil((Date.parse(date.value)-Date.now())/86400000)));};
        for (const [type,label] of [['custom','开始练习'],['exam','限时考试']]) {
          element(body,'button',tr(label),()=>start({kind:type,size:Number(size.value),tag:tag.value.trim(),
            type:kind.value,minutes:Number(duration.value),since:since.value,
            maturity:maturity.value,mistakes:mistakes.checked}));
        }
        element(body,'button',tr('自由复习'),()=>{toolsDialog.close();showMode('free');});
        return;
      }
      const data = await requestPractice({action:'stats'});
      if (!toolsDialog.open || !body.isConnected) return;
      if (mode==='review-weak') {
        element(body,'p',tr('最近 30 天的困难、遗忘和手动标记'));
        element(body,'button',tr('巩固薄弱项'),()=>start({kind:'weak'}));
        for (const card of data.weak) {
          const row=element(body,'div');
          const frequent = data.frequent?.includes(card.id) ? tr('反复遗忘')+' · ' : '';
          element(row,'button',(card.flagged?'★ ':'')+frequent+card.prompt+' · '+card.n,()=>{toolsDialog.close();openDialog(card.id);});
          element(row,'button',tr('提前复习'),()=>{toolsDialog.close();changeCard('early',card.id);});
        }
        return;
      }
      const sum = (rows,key)=>rows.reduce((s,r)=>s+r[key],0);
      const n=sum(data.days,'n');
      element(body,'h3',tr('近 30 天首答记忆率')+'　'+(n?Math.round(sum(data.days,'ok')*100/n)+'%':'—'));
      if (data.loop?.entered) element(body,'p',tr('重练')+' '+data.loop.entered+'　'+tr('巩固成功率')+' '+
        Math.round(100*data.loop.mastered/data.loop.entered)+'%　'+tr('额外作答')+' '+data.loop.attempts);
      element(body,'p',tr('预计记忆保持率')+' '+(data.recall==null?'—':Math.round(data.recall*100)+'%')+
        '　'+tr('平均答题用时')+' '+(data.duration?Math.round(data.duration/100)/10+'s':'—'));
      element(body,'p',[['生',0,0],['疑',1,2],['熟',3,5]].map(([label,lo,hi])=>
        tr(label)+' '+sum(data.levels.filter(r=>r.level>=lo&&r.level<=hi),'n')).join('　'));
      const heat=element(body,'div');heat.className='review-heatmap';
      const peak=Math.max(1,...data.days.map(r=>r.n));
      const dayKey=offset=>{
        const d=new Date();d.setDate(d.getDate()+offset);
        return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
      };
      for(let i=-29;i<=0;i++){
        const day=dayKey(i),n=data.days.find(r=>r.day===day)?.n||0;
        const item=element(heat,'span');item.title=day+' · '+n;item.style.opacity=String(.12+.88*n/peak);
      }
      const bars=(title,rows)=>{
        element(body,'strong',tr(title));
        const max=Math.max(1,...rows.map(r=>r.n));
        const box=element(body,'div'); box.className='review-bars';
        for(const r of rows){
          const bar=element(box,'span',r.n);
          bar.style.height=(18+64*r.n/max)+'px';
          bar.title=r.day+' · '+r.n;
        }
        if(!rows.length) element(box,'small',tr('暂无记录'));
      };
      const dates=Array.from({length:30},(_,i)=>dayKey(i+1));
      const future=dates.map(day=>({day,n:data.forecast.find(r=>r.day===day)?.n||0}));
      element(body,'p',tr('未来 7 天')+' · '+sum(future.slice(0,7),'n')+'　'+tr('未来 30 天到期')+' · '+sum(future,'n'));
      bars('未来 30 天到期',data.forecast);
      drawForecast(body.querySelector('.review-bars'),future);
      for(const [title,rows] of [['正式评分',data.ratings],['额外练习',data.practice]]){
        element(body,'p',tr(title)+'　'+rows.map(r=>tr(['忘记','困难','记得','轻松'][grades.indexOf(r.rating)])+' '+r.n).join(' · '));
      }
      for(const deck of data.decks) element(body,'div',deck.name+'　'+deck.n+' · '+Math.round(deck.rate*100)+'%');
      const limit=field('每日新卡上限',data.policy.new_limit);
      const retention=field('目标保持率 (%)',Math.round(data.policy.retention*100));
      element(body,'button',tr('用本地历史校准记忆衰减'),async()=>{
        try {
          const fit=await requestPractice({action:'calibrate'});
          element(body,'p','FSRS · '+fit.samples+'　'+fit.before+' → '+fit.after);
        } catch(error){element(body,'p',error.message);}
      });
      element(body,'button',tr('保存设置'),async()=>{
        try {
          await requestPractice({action:'policy',limit:Number(limit.value),retention:Number(retention.value)/100});
          if (body.isConnected && toolsDialog.open) toolsDialog.close();
          await loadPool(true);
        } catch(error){element(body,'p',error.message);}
      });
    } catch(error){element(body,'p',error.message);}
  }

  let chartsReady;
  async function drawForecast(box,rows){
    if(!window.echarts){
      chartsReady ||= new Promise(resolve=>{
        const script=document.createElement('script');
        script.src='vendor/echarts/echarts.min.js';
        script.onload=script.onerror=resolve;
        document.head.append(script);
      });
      await chartsReady;
    }
    if(!toolsDialog.open || !box.isConnected || !window.echarts || !box.clientWidth)return;
    box.replaceChildren();box.style.display='block';box.style.height='145px';
    const chart=window.echarts.init(box,null,{renderer:'svg'});
    chart.setOption({animation:false,grid:{left:38,right:10,top:10,bottom:28},
      xAxis:{type:'category',data:rows.map(r=>r.day.slice(5))},yAxis:{type:'value',minInterval:1},
      tooltip:{trigger:'axis',renderMode:'richText'},series:[{type:'bar',data:rows.map(r=>r.n),itemStyle:{color:'#759b85',borderRadius:[4,4,0,0]}}]});
    const observer=new ResizeObserver(()=>{if(box.clientWidth)chart.resize();});observer.observe(box);
    toolsDialog.addEventListener('close',()=>{observer.disconnect();chart.dispose();},{once:true});
  }
  const response = root.querySelector('.review-response');
  const mask = root.querySelector('[data-role="review-mask"]');
  const canvas = mask.querySelector('canvas');
  let checkResponse = ()=>{}, restoreMask = ()=>{}, maskImage, startPoint;
  function paintMask(target,image,rect) {
    const scale=Math.min(1,1000/image.width);
    target.width=Math.round(image.width*scale); target.height=Math.round(image.height*scale);
    const ctx=target.getContext('2d'); ctx.drawImage(image,0,0,target.width,target.height);
    if (rect) {
      ctx.fillStyle='#848d84';
      const values=rect.split(',').map((v,i)=>Number(v)*(i%2?target.height:target.width));
      for(let i=0;i<values.length;i+=4)ctx.fillRect(...values.slice(i,i+4));
    }
  }
  function updateFormat() {
    const kind=formControl('kind').value;
    root.querySelector('[data-role="review-choices"]').hidden=!['single','multiple','order'].includes(kind);
    mask.hidden=kind!=='mask';
    const hints={cloze:'示例 {{c1::关键词}}，同编号同时隐藏',boolean:'答案填写正确或错误',order:'按正确顺序填写选项',
      single:'答案填写选项原文',multiple:'答案每行一个选项原文',mask:'拖动框选，可添加多个遮挡区域',reverse:'自动生成正反两张卡'};
    setText(root.querySelector('[data-role="review-format"]'),tr(hints[kind]||''));
    if (!mask.hidden) {
      const [src,rect]=formControl('choices').value.split('|');
      maskImage=null; canvas.width=1;
      if(src.startsWith('data:image/png;base64,')){
        const image=new Image();
        image.onload=()=>{maskImage=image;paintMask(canvas,image,rect);};
        image.src=src;
      }
    }
  }
  formControl('kind').addEventListener('change',updateFormat);
  mask.querySelector('input').onchange=async event=>{
    const file=event.target.files[0]; if(!file) return;
    const image=await createImageBitmap(file);
    paintMask(canvas,image);
    formControl('choices').value=canvas.toDataURL()+'|'; image.close(); updateFormat();
  };
  function point(e){const r=canvas.getBoundingClientRect();return [(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height].map(v=>Math.min(1,Math.max(0,v)));}
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);startPoint=point(e);};
  canvas.onpointerup=e=>{
    if(!maskImage||!startPoint)return;
    const [x,y]=point(e),[a,b]=startPoint;startPoint=null;
    if(Math.abs(x-a)<.01||Math.abs(y-b)<.01)return;
    const field=formControl('choices');
    field.value+=(field.value.endsWith('|')?'':',')+[Math.min(a,x),Math.min(b,y),Math.abs(x-a),Math.abs(y-b)].map(n=>n.toFixed(5)).join(',');
    paintMask(canvas,maskImage,field.value.split('|')[1]);
  };
  function renderResponse() {
    const card=current,kind=card.type;
    response.replaceChildren();
    const typeBadge = root.querySelector('[data-role="review-kind"]');
    const typeLabel = Array.from(formControl('kind').options).find(o=>o.value===kind)?.text;
    typeBadge.hidden = !typeLabel || kind === 'basic';
    setText(typeBadge,typeLabel || '');
    setText(actionButton('flag'),tr(card.flagged?'★ 疑难':'☆ 疑难'));
    actionButton('later').hidden=!!practice || reviewMode==='free' || groupLoop()?.streak[card.id]!=null;
    let read, image;
    restoreMask = ()=>{};
    if(kind==='input'){
      const field=element(response,'input'); field.placeholder=tr('输入答案'); read=()=>field.value.trim();
    } else if(['single','multiple','boolean','order'].includes(kind)){
      const choices=card.options.split('\n'), chosen=[];
      if(kind==='order')for(let i=choices.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[choices[i],choices[j]]=[choices[j],choices[i]];}
      for(const choice of choices){
        const b=element(response,'button',choice,()=>{
          if(!['order','multiple'].includes(kind))chosen.length=0;
          if(chosen.includes(choice))chosen.splice(chosen.indexOf(choice),1);else chosen.push(choice);
          Array.from(response.querySelectorAll('button')).forEach((btn,i)=>{
            const pos=chosen.indexOf(choices[i]);btn.setAttribute('aria-pressed',String(pos>=0));
            btn.textContent=(kind==='order'&&pos>=0?(pos+1)+' · ':'')+choices[i];
          });
        }); b.setAttribute('aria-pressed','false');
      }
      read=()=> (kind==='multiple'?[...chosen].sort():chosen).join('\n');
    } else if(kind==='mask'){
      const [src,rect]=card.options.split('|'); const target=element(response,'canvas');
      image=new Image(); image.onload=()=>paintMask(target,image,answerRevealed?'':rect); image.src=src;
      restoreMask = ()=>{ if(image.naturalWidth) paintMask(target,image,rect); };
    }
    response.hidden=!response.childElementCount;
    let resultText;
    checkResponse=firstReveal=>{
      if(image?.naturalWidth)paintMask(response.querySelector('canvas'),image,'');
      if(read){
        const correct=kind==='multiple'?card.answer.split('\n').sort().join('\n'):card.answer.trim();
        if (firstReveal || !resultText?.isConnected) {
          resultText = document.createTextNode('');
          answerRevealEl.prepend(resultText);
        }
        resultText.data = tr(read()===correct?'✓ 回答正确':'请核对答案')+'　';
      }
      if(firstReveal && card.source){
        let ref;
        try { ref=JSON.parse(card.source); } catch {}
        if(ref?.path && ['canvas','note','pdf'].includes(ref.kind)){
          element(answerRevealEl,'button',tr('来源')+' · '+String(ref.name||ref.path).split(/[\\/]/).pop()+' ↗',async()=>{
            if(ref.kind==='canvas')location.assign('editor.html?file='+encodeURIComponent(ref.path)+'&node='+encodeURIComponent(ref.id));
            else {
              await window.RelatumStartWorkspace.set('notes');
              await window.CanvasNoteWorkspace?.reviewSource(ref);
            }
          });
        }else if(ref?.kind==='sticky'){
          element(answerRevealEl,'button',tr('速记')+' ↗',()=>{
            document.querySelector('.left-spine [data-action="notes-view"]')?.click();
            window.CanvasNotes?.reviewSource(ref);
          });
        }else element(answerRevealEl,'small',tr('来源')+' · '+card.source);
      }
    };
  }
  controls.enhanceAll();
  root.dataset.reviewMode = reviewMode;
  syncPrimaryModeControls();
  updateRatingGate();
  window.CanvasReview = {
    linkGoal,
    invalidate() { loaded=false; libraryLoaded=false; cancelPreload(); preloadPromise=null; },
    activate: activateReview,
    reload: reloadReview,
  };

  function dismissReviewOverlays() {
    toolsDialog.close();
    controls.close();
    for (const dialog of root.querySelectorAll('.study-dialog[popover]')) {
      cancelDialogEnter(dialog);
      dialog.classList.remove('show');
      hideDialog(dialog);
    }
  }
  document.addEventListener('start:viewchange', (event) => {
    syncLibraryVisibility();
    if (!event.detail || event.detail.current !== 'review') {
      sessionGeneration++; statsSequence++;
      importOpenSequence++;
      dismissReviewOverlays();
      root.classList.remove('review-focused');
      importController?.close();
      clearTransientMotion();
      cancelMathReadyWait();
      cancelMathLoadSchedule();
    }
  });
  window.addEventListener('pagehide', () => {
    reviewPageHidden = true;
    syncLibraryVisibility();
    sessionGeneration++; statsSequence++;
    importOpenSequence++;
    importController?.close();
    controls.close();
    clearTransientMotion();
    cancelMathReadyWait();
    cancelMathLoadSchedule();
  });
  window.addEventListener('pageshow', () => { reviewPageHidden = false; syncLibraryVisibility(); });
  const motionVisibility = () => {
    if (!statMotionVisible()) { stopSessionMotion(); clearStatMotion(); heldReviewKeys.clear(); }
    syncLibraryVisibility();
  };
  document.addEventListener('visibilitychange', motionVisibility);
  document.addEventListener('relatum:start-workspacechange', () => {
    if (document.body.dataset.startWorkspace !== 'canvas') dismissReviewOverlays();
    syncLibraryVisibility();
  });
  window.addEventListener('canvasdesktop:visibility', motionVisibility);
  window.matchMedia?.('(prefers-reduced-motion: reduce)').addEventListener('change', motionVisibility);
  schedulePreload();
})();
