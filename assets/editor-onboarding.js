(function () {
  'use strict';

  const STORAGE_KEY = 'canvas:editorOnboarding:v2';
  const INITIAL_LANGUAGE_STORAGE_KEY = 'canvas:initialLanguageChosen:v1';
  const LANGUAGE_STORAGE_KEY = 'canvas:toolbarLanguage';
  const PANEL_EXIT_MS = 190;
  const EXTRA_PLAYBACK_MS = 1200;
  const EASE_OUT = 'cubic-bezier(.22, 1, .36, 1)';
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reducedMotion = () => motionPreference.matches;
  const replayButton = document.querySelector('[data-role="onboarding-reset"]');
  const editorPage = document.querySelector('.editor-page');
  let overlay = null;
  let pageIndex = 0;
  let scene = null;
  let sceneFrame = 0;
  let entryAnimations = [];
  let outgoingPage = [];
  let closeTimer = 0;
  let restoreFocus = null;
  let practice = null;
  let readyState = null;
  let languagePicker = null;
  let choosingInitialLanguage = false;

  const COPY = {
    'zh-CN': {
      title: '认识你的画布',
      skip: '跳过引导',
      previous: '上一步',
      next: '下一步',
      replay: '重播演示',
      replayEntry: '重新学习画布编辑器',
      replayEntryHint: '11 个操作演示',
      close: '关闭新手引导',
      progress: '引导页码',
      position: (index, total) => String(index + 1).padStart(2, '0') + ' / ' + String(total).padStart(2, '0'),
      pages: [
        {
          title: '双击空白处，新建一张卡片',
          body: '想记什么，就在空白处双击。输入内容后点一下外面，卡片就建好了。',
          note: '卡片适合较完整的内容；便签适合记一个短想法。', scene: 'create',
        },
        {
          title: '按住 Alt，拖出连线',
          body: '从一个节点拖向另一个节点，就能把两条内容连起来。',
          note: '选中节点后，Tab 新建子节点，Enter 新建同级节点。', scene: 'connect',
        },
        {
          title: '按住空格拖动，滚轮缩放',
          body: '内容太多时，按住空格拖动画布。使用滚轮缩放，方向键也可以移动视野。',
          note: '左下角会显示当前缩放比例。', scene: 'navigate',
        },
        {
          title: '画布模式：自由记录和连接',
          body: '双击新建内容，把卡片拖到任意位置，再用连线建立关系。',
          note: '右键点击节点，可以快速换颜色、复制或删除。顶栏“工具”是临时入口，不是第四种工作模式。', scene: 'canvas-mode',
        },
        {
          title: '导图模式：一键排版和换样式',
          body: '进入导图模式，选中中心节点，再点「经典枝桠」右侧的勾选，整理与它相连的节点。',
          note: '还可以调整层距、分支距离、线型和配色。', scene: 'mindmap-mode',
        },
        {
          title: '图案模式：给内容加分区和重点',
          body: '用盒子划分区域，用色块做背景，再加重点便签、旁注和文字说明。',
          note: '图案只负责视觉整理，不会改变节点和连线关系。', scene: 'decor-mode',
        },
        {
          title: '按 Tab，自由收起和展开面板',
          body: '画布上没有选中对象时，按 Tab 收起右侧面板，再按一次展开。',
          note: '点击面板右上角的“手电筒”，还能把面板熄灭成几乎透明的状态；再点一次即可恢复。', scene: 'panel-control',
        },
        {
          title: '按住鼠标右键，拖出纯色色块',
          body: '在画布空白处按住鼠标右键，拖出需要的大小，松开就会生成一个纯色色块。',
          note: '纯色色块适合做背景和分区；右键单击空白处会切回“选择”工具。', scene: 'color-block',
        },
        {
          title: '选中节点，按 F 打开放大阅读',
          body: '选中一张带正文的卡片，再按 F，就能在浮层里放大阅读、编辑和批注。',
          note: '再按 F、按 Esc，或点右上角关闭，都能回到画布。', scene: 'reader',
        },
        {
          title: '框选节点，点击“+ 分组”',
          body: '从空白处拖出选框，把一组节点框起来。右下角出现“+ 分组”后，点一下就能创建分组。',
          note: '分组不会打乱节点位置；拖动分组标题，可以带着全部成员一起移动。', scene: 'group',
        },
        {
          title: '现在自己试一遍',
          body: '双击创建两个节点，写下内容，再按住 Alt 从一个节点拖向另一个节点。',
          note: '以后可以从编辑器右下角的“？”重新打开这份引导。', scene: 'begin',
          action: '开始练习',
        },
      ],
      practice: [
        ['创建第一个节点', '在呼吸光圈附近双击空白处。'],
        ['写下一个想法', '编辑刚建的节点或画布上的任意其他节点，然后点击节点外结束编辑。'],
        ['创建第二个节点', '在第一个节点旁边的空白处双击，再建一个节点。'],
        ['连接两个节点', '按住 Alt，从一个节点拖向任意另一个节点。'],
      ],
      practiceLabel: '亲手试试', cancelPractice: '退出练习',
      doneTitle: '完成：你已经创建、编辑并连接了节点',
      doneBody: '以后想再练一遍，可以点击右下角的“？”重新打开引导。',
      done: '知道了', showModes: '看看三种模式',
    },
    en: {
      title: 'Meet your canvas', skip: 'Skip guide', previous: 'Back', next: 'Next',
      replay: 'Replay demo', replayEntry: 'Replay the Canvas Tutorial', replayEntryHint: '11 demos', close: 'Close onboarding',
      progress: 'Tutorial pages',
      position: (index, total) => String(index + 1).padStart(2, '0') + ' / ' + String(total).padStart(2, '0'),
      pages: [
        { title: 'Double-click empty space to create a card', body: 'Double-click wherever you want to write. Type your content, then click outside the card to finish.', note: 'Use cards for fuller notes and sticky notes for short ideas.', scene: 'create' },
        { title: 'Hold Alt and drag a connection', body: 'Drag from one node to another to connect their content.', note: 'With a node selected, Tab creates a child and Enter creates a sibling.', scene: 'connect' },
        { title: 'Hold Space to pan; use the wheel to zoom', body: 'When the canvas grows, hold Space and drag it. The wheel zooms, and arrow keys move the view.', note: 'The bottom-left corner shows the current zoom level.', scene: 'navigate' },
        { title: 'Canvas mode: place and connect freely', body: 'Double-click to add content, drag cards anywhere, and connect related notes.', note: 'Right-click a node to recolor, duplicate, or delete it. Tools is a temporary entry, not a fourth workspace mode.', scene: 'canvas-mode' },
        { title: 'Arrange and style a mind map in one click', body: 'In Mind Map mode, select the central node. Click the checkmark on Classic Branches to arrange the nodes connected to it.', note: 'You can also change level spacing, branch spacing, line shapes, and colors.', scene: 'mindmap-mode' },
        { title: 'Shapes mode: add sections and emphasis', body: 'Use boxes to group areas, color blocks as backgrounds, and notes or text for extra explanation.', note: 'Shapes change the visual layout, not the node relationships.', scene: 'decor-mode' },
        { title: 'Press Tab to hide or restore the panel', body: 'With nothing selected on the canvas, press Tab to hide the right panel. Press Tab again to bring it back.', note: 'Click the flashlight at the panel’s top-right to dim it until it is almost transparent; click again to restore it.', scene: 'panel-control' },
        { title: 'Hold the right mouse button and drag a color block', body: 'Hold the right mouse button on empty canvas space, drag to the size you need, then release to create a solid color block.', note: 'Use color blocks for backgrounds and sections. Right-click empty space without dragging to return to Select.', scene: 'color-block' },
        { title: 'Select a card and press F to open the reader', body: 'Select a card with written content and press F to read, edit, or annotate it in a larger view.', note: 'Press F or Esc again, or use the top-right close button, to return to the canvas.', scene: 'reader' },
        { title: 'Box-select nodes, then click “+ Group”', body: 'Drag a selection box around several nodes. When “+ Group” appears at the bottom-right, click it to create a group.', note: 'Grouping keeps every node in place. Drag the group title to move all members together.', scene: 'group' },
        { title: 'Now try it yourself', body: 'Create two nodes, write something, then hold Alt and drag from one node to any other node.', note: 'You can replay this guide from the editor’s ? menu.', scene: 'begin', action: 'Start practice' },
      ],
      practice: [
        ['Create the first node', 'Double-click empty space near the breathing ring.'],
        ['Write one idea', 'Edit the new node or any other node on the canvas, then click outside it to finish.'],
        ['Create the second node', 'Double-click empty space beside the first node.'],
        ['Connect two nodes', 'Hold Alt and drag from one node to any other node.'],
      ],
      practiceLabel: 'Try it yourself', cancelPractice: 'Exit practice', doneTitle: 'Done: you created, edited, and connected nodes',
      doneBody: 'Use the “?” button at the bottom-right whenever you want to replay this guide.', done: 'Got it', showModes: 'Show the three modes',
    },
  };

  function language() {
    return document.documentElement.dataset.uiLanguage === 'en'
      || (window.RelatumI18n && window.RelatumI18n.language === 'en') ? 'en' : 'zh-CN';
  }

  function copy() { return COPY[language()]; }

  function suggestedLanguage() {
    const languages = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages : [navigator.language || ''];
    return languages.some(function (value) {
      return String(value || '').toLowerCase().startsWith('zh');
    }) ? 'zh-CN' : 'en';
  }

  function persistInitialLanguage(next) {
    try { localStorage.setItem(INITIAL_LANGUAGE_STORAGE_KEY, next); } catch (e) {}
  }

  function applyInitialLanguage(next) {
    if (window.RelatumI18n && typeof window.RelatumI18n.setLanguage === 'function') {
      window.RelatumI18n.setLanguage(next, true);
      return;
    }
    try { localStorage.setItem(LANGUAGE_STORAGE_KEY, next); } catch (e) {}
    document.documentElement.lang = next;
    document.documentElement.dataset.uiLanguage = next;
    if (document.body) document.body.dataset.uiLanguage = next;
  }

  function trapLanguagePickerFocus(event) {
    if (!languagePicker || event.key !== 'Tab') return;
    const choices = Array.from(languagePicker.querySelectorAll('[data-language-choice]'));
    if (!choices.length) return;
    const first = choices[0];
    const last = choices[choices.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  function chooseInitialLanguage(next) {
    if (choosingInitialLanguage || !languagePicker) return;
    choosingInitialLanguage = true;
    const normalized = next === 'en' ? 'en' : 'zh-CN';
    applyInitialLanguage(normalized);
    persistInitialLanguage(normalized);
    languagePicker.querySelectorAll('[data-language-choice]').forEach(function (button) {
      button.disabled = true;
      button.classList.toggle('selected', button.dataset.languageChoice === normalized);
    });
    languagePicker.classList.remove('open');
    window.setTimeout(function () {
      if (languagePicker) {
        languagePicker.remove();
        languagePicker = null;
      }
      choosingInitialLanguage = false;
      openGuide({ page: 0 });
    }, reducedMotion() ? 0 : PANEL_EXIT_MS);
  }

  function openLanguagePicker() {
    if (languagePicker) return;
    const suggested = suggestedLanguage();
    const el = document.createElement('div');
    el.className = 'editor-onboarding editor-language-welcome';
    el.setAttribute('data-i18n-managed', '');
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="editor-onboarding-backdrop" aria-hidden="true"></div>'
      + '<section class="editor-onboarding-panel editor-language-panel" role="dialog" aria-modal="true" aria-labelledby="editor-language-title" aria-describedby="editor-language-description">'
      + '<header class="editor-language-head"><div class="editor-language-mark" aria-hidden="true"><svg viewBox="0 0 72 52"><path d="M18 15 C30 15 30 35 43 35 M18 15 C34 15 39 15 54 15"/></svg><i></i><i></i><i></i></div>'
      + '<p>RELATUM · WELCOME</p><h2 id="editor-language-title"><span lang="zh-CN">选择你的语言</span><span lang="en">Choose your language</span></h2></header>'
      + '<div class="editor-language-choices">'
      + '<button type="button" data-language-choice="zh-CN" class="' + (suggested === 'zh-CN' ? 'suggested' : '') + '" aria-label="中文，Chinese"><span class="editor-language-code">ZH</span><span class="editor-language-name"><strong lang="zh-CN">中文</strong><small lang="en">Chinese</small></span><span class="editor-language-arrow" aria-hidden="true">→</span><em class="editor-language-suggested">系统建议 · Suggested</em></button>'
      + '<button type="button" data-language-choice="en" class="' + (suggested === 'en' ? 'suggested' : '') + '" aria-label="English，英文"><span class="editor-language-code">EN</span><span class="editor-language-name"><strong lang="en">English</strong><small lang="zh-CN">英文</small></span><span class="editor-language-arrow" aria-hidden="true">→</span><em class="editor-language-suggested">Suggested · 系统建议</em></button>'
      + '</div><footer id="editor-language-description" class="editor-language-foot"><span lang="zh-CN">以后可以在右下角的设置中更改</span><i aria-hidden="true"></i><span lang="en">You can change this later in Settings.</span></footer></section>';
    document.body.appendChild(el);
    languagePicker = el;
    el.addEventListener('click', function (event) {
      const choice = event.target.closest('[data-language-choice]');
      if (choice) chooseInitialLanguage(choice.dataset.languageChoice);
    });
    el.addEventListener('keydown', trapLanguagePickerFocus);
    document.body.classList.add('editor-onboarding-open');
    setCanvasSuspended(true);
    requestAnimationFrame(function () {
      if (!languagePicker) return;
      languagePicker.setAttribute('aria-hidden', 'false');
      languagePicker.classList.add('open');
      const suggestedChoice = languagePicker.querySelector('.suggested');
      if (suggestedChoice) suggestedChoice.focus({ preventScroll: true });
    });
  }

  function renderReplayEntry() {
    if (!replayButton) return;
    const c = copy();
    const label = replayButton.querySelector('[data-role="onboarding-reset-label"]');
    const hint = replayButton.querySelector('[data-role="onboarding-reset-hint"]');
    if (label) label.textContent = c.replayEntry;
    if (hint) hint.textContent = c.replayEntryHint;
  }

  function createOverlay() {
    const el = document.createElement('div');
    el.className = 'editor-onboarding';
    el.setAttribute('data-i18n-managed', '');
    el.hidden = true;
    el.innerHTML = '<div class="editor-onboarding-backdrop" data-ob="close" aria-hidden="true"></div>'
      + '<section class="editor-onboarding-panel" role="dialog" aria-modal="true" aria-labelledby="editor-onboarding-title">'
      + '<header class="editor-onboarding-head"><h2 id="editor-onboarding-title" data-ob-copy="title"></h2>'
      + '<button type="button" class="editor-onboarding-close" data-ob="close" aria-label=""></button></header>'
      + '<div class="editor-onboarding-body"><div class="editor-onboarding-stage"><div class="editor-onboarding-scene" data-ob="scene"></div>'
      + '<button type="button" class="editor-onboarding-replay" data-ob="replay"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 7.5a4.9 4.9 0 1 1 .8 3.6M3.2 3.7v3.8H7"/></svg><span data-ob-copy="replay"></span></button></div>'
      + '<div class="editor-onboarding-copy-slot"><article class="editor-onboarding-copy" data-ob="copy"><h3 data-ob="page-title" aria-live="polite"></h3>'
      + '<p class="editor-onboarding-description" data-ob="body"></p><p class="editor-onboarding-note" data-ob="note"></p></article></div></div>'
      + '<footer class="editor-onboarding-foot"><button type="button" class="editor-onboarding-skip" data-ob="skip"></button>'
      + '<nav class="editor-onboarding-progress" data-ob="progress"></nav>'
      + '<div class="editor-onboarding-actions"><span data-ob="position"></span><button type="button" class="editor-onboarding-back" data-ob="previous"></button>'
      + '<button type="button" class="editor-onboarding-next" data-ob="next"><span></span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5L12 8l-3.5 3.5"/></svg></button></div></footer></section>';
    document.body.appendChild(el);
    el.addEventListener('click', onOverlayClick);
    el.addEventListener('keydown', trapFocus);
    overlay = el;
    const buttons = copy().pages.map(function (_, index) {
      return '<button type="button" data-ob-page="' + index + '">' + (index + 1) + '</button>';
    });
    el.querySelector('[data-ob="progress"]').innerHTML = buttons.join('');
  }

  function renderLanguage() {
    if (!overlay) return;
    const c = copy();
    overlay.querySelector('[data-ob-copy="title"]').textContent = c.title;
    overlay.querySelector('[data-ob="skip"]').textContent = c.skip;
    overlay.querySelector('[data-ob="previous"]').textContent = c.previous;
    overlay.querySelector('[data-ob-copy="replay"]').textContent = c.replay;
    overlay.querySelector('.editor-onboarding-close').setAttribute('aria-label', c.close);
    overlay.querySelector('[data-ob="progress"]').setAttribute('aria-label', c.progress);
    renderReplayEntry();
  }

  function renderPage(direction = 0) {
    if (!overlay) return;
    stopScene();
    cancelPageEntry();
    const c = copy();
    const page = c.pages[pageIndex];
    const copyEl = overlay.querySelector('[data-ob="copy"]');
    const sceneEl = overlay.querySelector('[data-ob="scene"]');
    if (direction && canAnimate() && copyEl.animate) transitionPage(copyEl, sceneEl, direction);
    copyEl.querySelector('[data-ob="page-title"]').textContent = page.title;
    copyEl.querySelector('[data-ob="body"]').textContent = page.body;
    copyEl.querySelector('[data-ob="note"]').textContent = page.note;
    overlay.querySelector('[data-ob="position"]').textContent = c.position(pageIndex, c.pages.length);
    overlay.querySelector('[data-ob="next"] span').textContent = page.action || c.next;
    const previous = overlay.querySelector('[data-ob="previous"]');
    const moveFocus = pageIndex === 0 && document.activeElement === previous;
    previous.disabled = pageIndex === 0;
    if (moveFocus) overlay.querySelector('[data-ob="next"]').focus({ preventScroll: true });
    const progress = overlay.querySelector('[data-ob="progress"]');
    progress.style.setProperty('--ob-page-index', pageIndex);
    progress.querySelectorAll('[data-ob-page]').forEach(function (button, index) {
      button.setAttribute('aria-label', String(index + 1) + ' · ' + c.pages[index].title);
      if (index === pageIndex) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    overlay.querySelector('.editor-onboarding-body').scrollTop = 0;
    scene = window.RelatumEditorOnboardingScenes.mount(sceneEl, page.scene, language() === 'en');
    playScene();
  }

  function transitionPage(copyEl, sceneEl, direction) {
    const outgoingCopy = copyEl.cloneNode(true);
    outgoingCopy.removeAttribute('data-ob');
    outgoingCopy.querySelectorAll('[data-ob]').forEach(node => node.removeAttribute('data-ob'));
    outgoingCopy.querySelector('[aria-live]').removeAttribute('aria-live');
    outgoingCopy.setAttribute('aria-hidden', 'true');
    outgoingCopy.classList.add('editor-onboarding-outgoing-copy');
    copyEl.after(outgoingCopy);
    const outgoingScene = document.createElement('div');
    outgoingScene.className = 'editor-onboarding-scene';
    outgoingScene.setAttribute('aria-hidden', 'true');
    outgoingScene.appendChild(sceneEl.firstElementChild);
    sceneEl.before(outgoingScene);
    outgoingPage = [outgoingCopy, outgoingScene];
    const from = direction * 11;
    const exit = { duration: 165, easing: 'ease-out', fill: 'forwards' };
    const entry = { duration: 245, easing: EASE_OUT };
    entryAnimations = [
      outgoingScene.animate([{ opacity: 1 }, { opacity: 0 }], exit),
      sceneEl.animate([{ opacity: 0 }, { opacity: 1 }], entry),
      outgoingCopy.animate([
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: `translateX(${-from}px)` },
      ], exit),
      copyEl.animate([
        { opacity: 0, transform: `translateX(${from}px)` },
        { opacity: 1, transform: 'none' },
      ], entry),
    ];
    const current = entryAnimations;
    current[current.length - 1].addEventListener('finish', () => {
      if (entryAnimations === current) cancelPageEntry();
    }, { once: true });
  }

  function cancelPageEntry() {
    entryAnimations.forEach(animation => animation.cancel());
    entryAnimations = [];
    outgoingPage.forEach(node => node.remove());
    outgoingPage = [];
  }

  function canAnimate() {
    return !reducedMotion() && !document.hidden && document.documentElement.dataset.desktopMinimized !== '1';
  }

  function stopScene() {
    if (sceneFrame) cancelAnimationFrame(sceneFrame);
    sceneFrame = 0;
  }

  function playScene() {
    if (!scene) return;
    stopScene();
    if (!canAnimate()) { scene.paint(scene.duration); return; }
    scene.paint(0);
    let started;
    const playbackDuration = scene.duration + EXTRA_PLAYBACK_MS;
    function frame(now) {
      started ??= now;
      const amount = Math.min((now - started) / playbackDuration, 1);
      scene.paint(amount * scene.duration);
      sceneFrame = amount < 1 ? requestAnimationFrame(frame) : 0;
    }
    sceneFrame = requestAnimationFrame(frame);
  }

  function gotoPage(next) {
    if (!overlay || overlay.hidden || closeTimer) return;
    const total = copy().pages.length;
    const target = Math.max(0, Math.min(total - 1, next));
    if (target === pageIndex) return;
    const direction = target > pageIndex ? 1 : -1;
    pageIndex = target;
    renderPage(direction);
  }

  function setCanvasSuspended(suspended) {
    if (window.CanvasModule && typeof window.CanvasModule.setExternalOverlayOpen === 'function') {
      try { window.CanvasModule.setExternalOverlayOpen(!!suspended); } catch (e) {}
    }
  }

  function openGuide(options) {
    options = options || {};
    if (languagePicker) return;
    if (!overlay) createOverlay();
    clearTimeout(closeTimer);
    closeTimer = 0;
    stopPractice(false);
    const shortcutsClose = document.querySelector('[data-role="shortcuts-close"]');
    if (options.trigger === replayButton || shortcutsClose?.offsetParent) {
      restoreFocus = document.querySelector('[data-role="help-btn"]');
      if (shortcutsClose?.offsetParent) shortcutsClose.click();
    } else if (overlay.hidden) {
      restoreFocus = document.activeElement;
    }
    pageIndex = Number.isInteger(options.page) ? Math.min(copy().pages.length - 1, Math.max(options.page, 0)) : 0;
    overlay.hidden = false;
    overlay.setAttribute('aria-hidden', 'false');
    overlay.classList.add('open');
    document.body.classList.add('editor-onboarding-open');
    setCanvasSuspended(true);
    renderLanguage();
    renderPage();
    overlay.querySelector('.editor-onboarding-close').focus({ preventScroll: true });
  }

  function closeGuide(state, startPractice) {
    if (!overlay || overlay.hidden || closeTimer) return;
    if (state) {
      try { localStorage.setItem(STORAGE_KEY, state); } catch (e) {}
    }
    overlay.classList.remove('open');
    document.body.classList.remove('editor-onboarding-open');
    stopScene();
    cancelPageEntry();
    closeTimer = window.setTimeout(function () {
      closeTimer = 0;
      overlay.hidden = true;
      overlay.setAttribute('aria-hidden', 'true');
      scene = null;
      setCanvasSuspended(false);
      if (startPractice) beginPractice();
      else if (restoreFocus?.isConnected) restoreFocus.focus({ preventScroll: true });
      restoreFocus = null;
    }, reducedMotion() ? 0 : PANEL_EXIT_MS);
  }

  function onOverlayClick(event) {
    if (closeTimer) return;
    const action = event.target.closest('[data-ob]');
    const page = event.target.closest('[data-ob-page]');
    if (page) { gotoPage(Number(page.dataset.obPage)); return; }
    if (!action) return;
    const name = action.dataset.ob;
    if (name === 'close' || name === 'skip') closeGuide('skipped', false);
    else if (name === 'previous') gotoPage(pageIndex - 1);
    else if (name === 'next') {
      if (pageIndex === copy().pages.length - 1) closeGuide('in-progress', true);
      else gotoPage(pageIndex + 1);
    } else if (name === 'replay') {
      cancelPageEntry();
      playScene();
      if (!canAnimate() || !action.animate) return;
      const icon = action.querySelector('[aria-hidden]');
      const host = overlay.querySelector('[data-ob="scene"]');
      entryAnimations = [
        icon.animate([{ rotate: '0deg' }, { rotate: '360deg' }], { duration: 390, easing: EASE_OUT }),
        host.animate([{ opacity: .45 }, { opacity: 1 }], { duration: 200, easing: EASE_OUT }),
      ];
    }
  }

  function trapFocus(event) {
    if (event.key === 'Escape' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') closeGuide('skipped', false);
      else gotoPage(pageIndex + (event.key === 'ArrowRight' ? 1 : -1));
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(overlay.querySelectorAll('button:not([disabled])')).filter(function (el) { return el.offsetParent !== null; });
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  function canvasSnapshot() {
    if (!window.CanvasModule || typeof window.CanvasModule.describeCanvas !== 'function') return { nodes: [], edges: [] };
    try { return window.CanvasModule.describeCanvas({ maxNodes: 999, excerptLen: 2048 }); } catch (e) { return { nodes: [], edges: [] }; }
  }

  function practiceNodeTextKey(node) {
    return String(node && node.title || '').trim() + '\u241e' + String(node && node.excerpt || '').trim();
  }

  function beginPractice() {
    const c = copy();
    const snap = canvasSnapshot();
    const el = document.createElement('div');
    el.className = 'editor-practice';
    el.setAttribute('data-i18n-managed', '');
    el.innerHTML = '<div class="editor-practice-target" aria-hidden="true"></div><aside class="editor-practice-card" role="status">'
      + '<header><span data-practice="label"></span><b data-practice="count"></b><button type="button" data-practice="close" aria-label="' + c.cancelPractice + '">×</button></header>'
      + '<h3 data-practice="title"></h3><p data-practice="body"></p><div class="editor-practice-progress"><i></i><i></i><i></i><i></i></div>'
      + '<footer class="editor-practice-done-actions" hidden><button type="button" data-practice="modes"></button><button type="button" data-practice="done"></button></footer></aside>';
    document.body.appendChild(el);
    practice = {
      el: el,
      step: 0,
      baseNodeIds: new Set(snap.nodes.map(function (node) { return String(node.id); })),
      baseNodeText: new Map(snap.nodes.map(function (node) { return [String(node.id), practiceNodeTextKey(node)]; })),
      baseEdgeKeys: new Set(snap.edges.map(practiceEdgeKey)),
      firstNodeId: '',
      secondNodeId: '',
      observer: null,
      timer: 0,
    };
    el.addEventListener('click', onPracticeClick);
    const surface = document.querySelector('[data-role="canvas-surface"]');
    if (surface && window.MutationObserver) {
      practice.observer = new MutationObserver(schedulePracticeEvaluation);
      practice.observer.observe(surface, { childList: true, subtree: true });
    }
    document.addEventListener('canvas:mutated', schedulePracticeEvaluation);
    window.addEventListener('resize', positionPracticeTarget);
    renderPractice();
    requestAnimationFrame(function () { if (practice) practice.el.classList.add('show'); });
  }

  function schedulePracticeEvaluation() {
    if (!practice || practice.timer) return;
    practice.timer = window.setTimeout(function () {
      if (!practice) return;
      practice.timer = 0;
      evaluatePractice();
    }, 60);
  }

  function evaluatePractice() {
    if (!practice || practice.step >= 4) return;
    const snap = canvasSnapshot();
    const newNodes = snap.nodes.filter(function (node) { return !practice.baseNodeIds.has(String(node.id)); });
    if (practice.step === 0 && newNodes.length) {
      practice.firstNodeId = String(newNodes[0].id);
      practice.step = 1;
      renderPractice();
      schedulePracticeEvaluation();
      return;
    } else if (practice.step === 1) {
      const writtenNode = snap.nodes.find(function (node) {
        const id = String(node && node.id || '');
        const title = String(node && node.title || '').trim();
        const excerpt = String(node && node.excerpt || '').trim();
        const newNodeHasText = !practice.baseNodeIds.has(id)
          && (!!excerpt || (!!title && !/^Untitled$/i.test(title)));
        const existingNodeChanged = practice.baseNodeText.has(id)
          && practice.baseNodeText.get(id) !== practiceNodeTextKey(node);
        return newNodeHasText || existingNodeChanged;
      });
      if (!writtenNode) return;
      practice.step = 2;
      renderPractice();
      schedulePracticeEvaluation();
      return;
    } else if (practice.step === 2) {
      const secondNode = newNodes.find(function (node) { return String(node.id) !== practice.firstNodeId; });
      if (!secondNode) return;
      practice.secondNodeId = String(secondNode.id);
      practice.step = 3;
      renderPractice();
      schedulePracticeEvaluation();
      return;
    } else if (practice.step === 3) {
      const connected = snap.edges.some(function (edge) { return !practice.baseEdgeKeys.has(practiceEdgeKey(edge)); });
      if (connected) completePractice();
    }
    positionPracticeTarget();
  }

  function practiceEdgeKey(edge) {
    return String(edge && edge.from || '') + '→' + String(edge && edge.to || '');
  }

  function renderPractice() {
    if (!practice) return;
    const c = copy();
    const step = Math.min(practice.step, 3);
    const item = c.practice[step];
    practice.el.querySelector('[data-practice="close"]').setAttribute('aria-label', c.cancelPractice);
    practice.el.querySelector('[data-practice="label"]').textContent = c.practiceLabel;
    practice.el.querySelector('[data-practice="count"]').textContent = (step + 1) + ' / 4';
    practice.el.querySelector('[data-practice="title"]').textContent = item[0];
    practice.el.querySelector('[data-practice="body"]').textContent = item[1];
    practice.el.querySelectorAll('.editor-practice-progress i').forEach(function (dot, index) {
      dot.classList.toggle('active', index === step);
      dot.classList.toggle('done', index < step);
    });
    practice.el.dataset.step = String(step);
    positionPracticeTarget();
  }

  function positionPracticeTarget() {
    if (!practice) return;
    const target = practice.el.querySelector('.editor-practice-target');
    const viewport = document.querySelector('[data-role="canvas-viewport"]') || document.querySelector('.canvas-viewport');
    const vr = viewport ? viewport.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight };
    const nodes = Array.from(document.querySelectorAll('.canvas-surface .node'));
    const nodeRects = nodes.map(function (node) { return node.getBoundingClientRect(); });
    const findElement = function (id) {
      return id ? nodes.find(function (node) { return String(node.dataset.id || '') === String(id); }) : null;
    };
    const rightEdge = vr.right || (vr.left + vr.width);
    const bottomEdge = vr.bottom || (vr.top + vr.height);
    const clearPoint = function (candidates, boxWidth, boxHeight) {
      const halfW = boxWidth / 2;
      const halfH = boxHeight / 2;
      let fallback = candidates[0];
      for (let i = 0; i < candidates.length; i++) {
        const px = Math.max(vr.left + halfW + 18, Math.min(rightEdge - halfW - 18, candidates[i][0]));
        const py = Math.max(vr.top + halfH + 18, Math.min(bottomEdge - halfH - 150, candidates[i][1]));
        if (i === 0) fallback = [px, py];
        const occupied = nodeRects.some(function (rect) {
          return px + halfW + 22 > rect.left && px - halfW - 22 < rect.right
            && py + halfH + 18 > rect.top && py - halfH - 18 < rect.bottom;
        });
        if (!occupied) return [px, py];
      }
      return fallback;
    };
    const first = findElement(practice.firstNodeId);
    const second = findElement(practice.secondNodeId);
    const centerX = vr.left + vr.width * .5;
    const centerY = vr.top + vr.height * .48;
    const initialPoint = clearPoint([
      [centerX, centerY], [centerX + 220, centerY], [centerX - 220, centerY],
      [centerX, centerY - 145], [centerX + 220, centerY - 145], [centerX - 220, centerY - 145],
      [centerX + 320, centerY + 120], [centerX - 320, centerY + 120],
    ], 92, 68);
    let x = initialPoint[0];
    let y = initialPoint[1];
    let width = 92;
    let height = 68;
    if (practice.step === 1 && first) {
      const rect = first.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
      width = rect.width + 28;
      height = rect.height + 24;
    } else if (practice.step === 2 && first) {
      const rect = first.getBoundingClientRect();
      const centerY = rect.top + rect.height / 2;
      const emptyPoint = clearPoint([
        [rect.right + 125, centerY], [rect.left - 125, centerY],
        [rect.left + rect.width / 2, rect.bottom + 105], [rect.left + rect.width / 2, rect.top - 105],
      ], 92, 68);
      x = emptyPoint[0];
      y = emptyPoint[1];
    } else if (practice.step >= 3 && first && second) {
      const a = first.getBoundingClientRect();
      const b = second.getBoundingClientRect();
      const left = Math.min(a.left, b.left);
      const top = Math.min(a.top, b.top);
      const right = Math.max(a.right, b.right);
      const bottom = Math.max(a.bottom, b.bottom);
      x = (left + right) / 2;
      y = (top + bottom) / 2;
      width = right - left + 34;
      height = bottom - top + 30;
    }
    target.style.setProperty('--practice-x', x + 'px');
    target.style.setProperty('--practice-y', y + 'px');
    target.style.setProperty('--practice-w', width + 'px');
    target.style.setProperty('--practice-h', height + 'px');
  }

  function completePractice() {
    if (!practice) return;
    const c = copy();
    practice.step = 4;
    practice.el.classList.add('complete');
    practice.el.querySelector('[data-practice="close"]').setAttribute('aria-label', c.cancelPractice);
    practice.el.querySelector('[data-practice="count"]').textContent = '4 / 4';
    practice.el.querySelector('[data-practice="title"]').textContent = c.doneTitle;
    practice.el.querySelector('[data-practice="body"]').textContent = c.doneBody;
    practice.el.querySelector('[data-practice="modes"]').textContent = c.showModes;
    practice.el.querySelector('[data-practice="done"]').textContent = c.done;
    practice.el.querySelector('.editor-practice-done-actions').hidden = false;
    practice.el.querySelectorAll('.editor-practice-progress i').forEach(function (dot) { dot.classList.add('done'); dot.classList.remove('active'); });
    try { localStorage.setItem(STORAGE_KEY, 'completed'); } catch (e) {}
  }

  function onPracticeClick(event) {
    const action = event.target.closest('[data-practice]');
    if (!action) return;
    if (action.dataset.practice === 'close') stopPractice(true);
    else if (action.dataset.practice === 'done') {
      stopPractice(false);
      highlightHelpButton();
    }
    else if (action.dataset.practice === 'modes') {
      stopPractice(false);
      const modes = document.querySelector('[data-role="mode-switch"]');
      if (modes) {
        modes.classList.remove('onboarding-attention');
        void modes.offsetWidth;
        modes.classList.add('onboarding-attention');
        window.setTimeout(function () { modes.classList.remove('onboarding-attention'); }, 3200);
      }
    }
  }

  function highlightHelpButton() {
    const help = document.querySelector('[data-role="help-btn"]');
    if (!help) return;
    help.classList.remove('onboarding-attention');
    void help.offsetWidth;
    help.classList.add('onboarding-attention');
    const clear = function () { help.classList.remove('onboarding-attention'); };
    help.addEventListener('animationend', clear, { once: true });
    window.setTimeout(clear, reducedMotion() ? 850 : 1450);
  }

  function stopPractice(markSkipped) {
    if (!practice) return;
    if (markSkipped) {
      try { localStorage.setItem(STORAGE_KEY, 'skipped'); } catch (e) {}
    }
    const current = practice;
    practice = null;
    if (current.timer) window.clearTimeout(current.timer);
    if (current.observer) current.observer.disconnect();
    document.removeEventListener('canvas:mutated', schedulePracticeEvaluation);
    window.removeEventListener('resize', positionPracticeTarget);
    current.el.classList.remove('show');
    window.setTimeout(function () { current.el.remove(); }, reducedMotion() ? 0 : 160);
  }

  function handleEditorReady(detail) {
    if (readyState) return;
    readyState = detail || {};
    if (!readyState.fresh || readyState.embed) return;
    let state = '';
    let initialLanguage = '';
    let savedLanguage = '';
    try {
      state = localStorage.getItem(STORAGE_KEY) || '';
      initialLanguage = localStorage.getItem(INITIAL_LANGUAGE_STORAGE_KEY) || '';
      savedLanguage = localStorage.getItem(LANGUAGE_STORAGE_KEY) || '';
    } catch (e) {}
    if (state) return;
    if (!initialLanguage && savedLanguage) persistInitialLanguage(savedLanguage === 'en' ? 'en' : 'zh-CN');
    window.setTimeout(function () {
      if (overlay && !overlay.hidden) return;
      if (!initialLanguage && !savedLanguage) openLanguagePicker();
      else openGuide({ page: 0 });
    }, reducedMotion() ? 180 : 440);
  }

  document.addEventListener('editor:ready', function (event) {
    handleEditorReady(event.detail);
  });
  if (window.__relatumEditorReadyDetail) {
    handleEditorReady(window.__relatumEditorReadyDetail);
  }

  document.addEventListener('relatum:languagechange', function () {
    renderReplayEntry();
    if (overlay && !overlay.hidden && !closeTimer) { renderLanguage(); renderPage(); }
    if (practice) {
      if (practice.step === 4) completePractice();
      else renderPractice();
    }
  });

  function settleHiddenScene() {
    if (!overlay || overlay.hidden || closeTimer) return;
    if (sceneFrame) {
      stopScene();
      scene.paint(scene.duration);
    }
    cancelPageEntry();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) settleHiddenScene(); });
  window.addEventListener('canvasdesktop:visibility', () => {
    if (document.documentElement.dataset.desktopMinimized === '1') settleHiddenScene();
  });
  window.addEventListener('pagehide', settleHiddenScene);
  motionPreference.addEventListener('change', () => { if (reducedMotion()) settleHiddenScene(); });
  renderReplayEntry();

  window.RelatumEditorOnboarding = { open: openGuide, stopPractice: stopPractice };
})();
