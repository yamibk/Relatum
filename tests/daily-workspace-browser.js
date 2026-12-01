'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.RELATUM_PLAYWRIGHT || 'playwright');
const repo = path.resolve(__dirname, '..');
const python = process.env.RELATUM_PYTHON || 'python';
const edge = process.env.RELATUM_EDGE_PATH;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const frames = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function pauseRequest(page, pattern, finish = route => route.continue()) {
  let arrive, release;
  const started = new Promise(resolve => { arrive = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(pattern, async route => {
    arrive();
    await gate;
    await finish(route).catch(() => {});
  });
  return { started, release, remove: () => page.unroute(pattern) };
}

function spineAlignment() {
  const target = document.querySelector('.left-spine .is-target[data-group-id="__inbox__"]').getBoundingClientRect();
  const orb = document.querySelector('.spine-active-orb.show').getBoundingClientRect();
  const rail = document.querySelector('.spine-hover-rail').getBoundingClientRect();
  const centerY = target.top + target.height / 2;
  return {
    orb: Math.hypot(target.left + target.width / 2 - orb.left - orb.width / 2,
      centerY - orb.top - orb.height / 2),
    rail: Math.abs(centerY - rail.top - rail.height / 2),
  };
}

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relatum-daily-'));
  const net = require('node:net'), socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve)); const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(python, ['-B', 'app.py', '--no-browser', '--port', String(port)], { cwd: repo, env: { ...process.env, RELATUM_DATA_ROOT: root }, windowsHide: true });
  let logs = ''; server.stdout.on('data', b => logs += b); server.stderr.on('data', b => logs += b);
  let browser;
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(base)).ok) break; } catch (_) {} await delay(100); }
    browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-gpu-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage(), errors = [], requests = [];
    assert((await page.request.post(base + '/api/new', { data: {} })).ok());
    await context.addInitScript(() => localStorage.setItem('canvas:activeGroup', '__inbox__'));
    page.on('pageerror', e => { errors.push(e.message); console.log('PAGE ERROR:', e.message); });
    page.on('request', r => requests.push(new URL(r.url()).pathname));
    page.on('console', msg => { if (msg.type() === 'error') console.log('CONSOLE:', msg.text()); });
    await page.goto(base); await page.waitForFunction(() => !!window.RelatumStartWorkspace);
    await page.waitForTimeout(2200);
    assert(!requests.some(p => /daily-(?:workspace|tasks|focus|calendar|ledger|images)\.(?:js|css|html)$|\/(?:focus-service|calendar|ledger|focus|image-markup-core)\.js$|\/api\/(?:daily|focus|calendar|ledger)$/.test(p)), 'unvisited Daily loaded exclusive resources');
    assert.equal(await page.locator('[data-start-workspace="daily"]').isVisible(), false);
    let attempts = 0;
    await page.route('**/daily-workspace.js', route => ++attempts === 1 ? route.abort() : route.continue());
    const failedEntry = await page.evaluate(async () => { const value = window.RelatumStartWorkspace.layout; value.hidden = value.hidden.filter(id => id !== 'daily'); await window.RelatumStartWorkspace.applyLayout(value); return window.RelatumStartWorkspace.set('daily'); });
    assert.equal(failedEntry, false, 'failed workspace load returns false after fallback');
    assert.equal(await page.evaluate(() => RelatumStartWorkspace.current), 'canvas');
    await page.locator('[data-role="start-notice"] button').last().click();
    await page.evaluate(() => RelatumStartWorkspace.set('daily'));
    assert.equal(attempts, 2, 'failed workspace script can be retried');
    await page.waitForSelector('.daily-navigation');
    await page.waitForSelector('.focus-daily-list');
    await page.evaluate(async () => {
      await RelatumStartWorkspace.set('canvas');
      const panel = document.querySelector('[data-start-workspace-panel="canvas"]');
      const entrance = panel.getAnimations().find(animation => animation.animationName === 'startWorkspaceEnterBack');
      entrance.pause();
      entrance.currentTime = 24;
      await entrance.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const duringEntrance = await page.evaluate(spineAlignment);
    assert(duringEntrance.orb < .15 && duringEntrance.rail < .15,
      `Canvas spine stays centered during the scaled workspace entrance: ${JSON.stringify(duringEntrance)}`);
    await page.waitForFunction(() => !document.querySelector('[data-start-workspace-panel="canvas"].workspace-entering'));
    const afterEntrance = await page.evaluate(spineAlignment);
    assert(afterEntrance.orb < .15 && afterEntrance.rail < .15,
      `Canvas spine stays centered after the workspace entrance: ${JSON.stringify(afterEntrance)}`);
    await page.evaluate(() => RelatumStartWorkspace.set('daily'));
    await page.waitForSelector('.focus-daily-list');
    await page.locator('[data-action="daily-compose-toggle"]').click();
    await page.locator('[data-role="focus-daily-input"]').fill('每天阅读');
    await page.locator('.focus-daily-add-btn').click();
    await page.waitForSelector('.focus-daily-row');
    const detailRead = page.waitForResponse(response => new URL(response.url()).searchParams.get('view') === 'detail');
    await page.locator('[data-action="daily-detail-open"]').first().click();
    await page.waitForSelector('.focus-daily-detail-shell');
    assert((await detailRead).ok());
    await page.keyboard.press('Escape');
    const checked = page.waitForResponse(response => response.url().endsWith('/api/daily-toggle'));
    await page.locator('[data-role="daily-check"]').first().click(); await checked;
    await page.screenshot({ path: path.join(root, 'tasks.png') });
    for (const id of ['calendar', 'focus', 'ledger', 'tasks']) {
      await page.locator(`[data-daily-page="${id}"]`).click();
      await page.waitForTimeout(1600);
      if (id === 'calendar') assert.equal(await page.locator('[data-calendar-day]').count(), 42);
      console.log('PAGE', id, await page.evaluate(() => window.RelatumDailyWorkspace.current));
      await page.screenshot({ path: path.join(root, id + '.png') });
    }
    await page.evaluate(() => Promise.all(['calendar', 'ledger', 'tasks'].map(id => window.RelatumDailyWorkspace.navigate(id))));
    assert.equal(await page.evaluate(() => window.RelatumDailyWorkspace.current), 'tasks', 'latest requested page wins');
    await page.evaluate(() => RelatumDailyWorkspace.navigate('calendar'));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert(await page.evaluate(() => document.querySelector('.daily-page-calendar').getAnimations({ subtree: true }).some(animation => animation.playState === 'running')), 'calendar has real entrance motion before exit');
    await page.evaluate(async () => {
      window.__dailyRootBeforeExit = document.querySelector('.daily-page-calendar');
      await RelatumStartWorkspace.set('canvas');
      const animations = __dailyRootBeforeExit.getAnimations({ subtree: true });
      await Promise.all(animations.map(animation => animation.ready));
      window.__dailyExitFrames = animations.map(animation => ({ animation, time: animation.currentTime }));
    });
    await page.waitForTimeout(60);
    assert(await page.evaluate(() => __dailyRootBeforeExit.isConnected && __dailyExitFrames.length > 0
      && __dailyExitFrames.every(({ animation, time }) => animation.playState === 'paused' && Math.abs(animation.currentTime - time) < 1)), 'inner motion freezes while the outer workspace exits');
    await page.evaluate(() => RelatumStartWorkspace.set('daily'));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert(await page.evaluate(() => __dailyRootBeforeExit === document.querySelector('.daily-page-calendar')
      && !__dailyRootBeforeExit.getAnimations({ subtree: true }).some(animation => animation.playState === 'paused')), 'quick return keeps its root and clears the old frozen animations');
    await page.evaluate(() => { delete window.__dailyRootBeforeExit; delete window.__dailyExitFrames; });
    await page.evaluate(() => RelatumDailyWorkspace.navigate('calendar'));
    await page.waitForSelector('[data-diary-body]');
    let imageRequested, releaseImage;
    const imageStarted = new Promise(resolve => { imageRequested = resolve; });
    await page.route('**/daily-images.js', async route => {
      imageRequested();
      await new Promise(resolve => { releaseImage = resolve; });
      await route.abort();
    });
    await page.evaluate(() => { window.__dailyFailedOpen = RelatumDailyWorkspace.navigate('images'); });
    await imageStarted;
    await page.waitForFunction(() => {
      const root = document.querySelector('.daily-page-calendar');
      return !root.inert && getComputedStyle(root).opacity === '0.78';
    });
    assert.equal(await page.locator('[data-daily-page][aria-current="page"]').getAttribute('data-daily-page'), 'calendar');
    releaseImage();
    assert.equal(await page.evaluate(() => __dailyFailedOpen), false);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.daily-page-calendar')).opacity === '1');
    assert.equal(await page.locator('.daily-page-images').count(), 0, 'failed activation never replaces the editor');
    await page.unroute('**/daily-images.js');
    const composition = await page.evaluate(async () => {
      const field = document.querySelector('[data-diary-body]');
      field.focus(); field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      const first = RelatumDailyWorkspace.navigate('ledger');
      const second = RelatumDailyWorkspace.navigate('tasks');
      await new Promise(resolve => setTimeout(resolve, 100));
      const held = document.activeElement === field && RelatumDailyWorkspace.current === 'calendar';
      field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      field.value = '候选结束后的文本'; field.dispatchEvent(new Event('input', { bubbles: true }));
      return { held, first: await first, second: await second, page: RelatumDailyWorkspace.current };
    });
    assert.deepEqual(composition, { held: true, first: false, second: true, page: 'tasks' });
    await page.evaluate(() => RelatumDailyWorkspace.navigate('tasks'));
    let releaseFocus, focusArrived;
    const focusGate = new Promise(resolve => { focusArrived = resolve; });
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('canvas:data-changed')));
    await page.route('**/api/focus', async route => { focusArrived(); await new Promise(resolve => { releaseFocus = resolve; }); await route.continue().catch(() => {}); });
    await page.evaluate(() => RelatumDailyWorkspace.navigate('focus', { day: '2026-10-17', sessionId: 'missing' }));
    await focusGate;
    await page.evaluate(() => RelatumDailyWorkspace.navigate('tasks')); releaseFocus();
    await page.waitForTimeout(200); await page.unroute('**/api/focus');
    assert.equal(await page.evaluate(() => RelatumDailyWorkspace.current), 'tasks', 'delayed record read must not block new navigation');
    assert.equal(await page.locator('[data-role="focus-session-editor"]:visible').count(), 0, 'late record response cannot open the retired editor');
    await page.locator('[data-daily-page="calendar"]').click();
    await page.waitForSelector('[data-diary-body]');
    await page.route('**/api/diary-save', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"测试保存失败"}' }));
    await page.locator('[data-diary-title]').fill('日常拆分测试');
    await page.locator('[data-diary-body]').fill('第一行\n第二行');
    const failedSave = page.waitForResponse(response => response.url().endsWith('/api/diary-save') && response.status() === 500);
    await page.locator('[data-daily-page="tasks"]').click(); await failedSave;
    assert.equal(await page.evaluate(() => window.RelatumDailyWorkspace.current), 'calendar', 'failed diary save blocks navigation');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.daily-page-calendar')).opacity === '1');
    assert.equal(await page.locator('[data-diary-body]').inputValue(), '第一行\n第二行');
    assert.equal(await page.evaluate(() => RelatumPageLayout.apply('daily', { ...RelatumPageLayout.layout('daily'), hidden: ['calendar'] })), false, 'failed diary save blocks hiding its page');
    assert.equal(await page.evaluate(() => RelatumPageLayout.isVisible('daily', 'calendar')), true);
    assert.equal(await page.evaluate(() => RelatumDailyWorkspace.current), 'calendar');
    assert.equal(await page.evaluate(() => RelatumStartWorkspace.set('canvas')), false, 'failed diary save also blocks leaving the workspace');
    assert.equal(await page.evaluate(() => RelatumStartWorkspace.current), 'daily');
    await page.unroute('**/api/diary-save');
    await page.locator('[data-daily-page="tasks"]').click();
    await page.waitForFunction(() => window.RelatumDailyWorkspace.current === 'tasks');
    const diaryFiles = fs.readdirSync(path.join(root, 'data/diary'));
    assert(diaryFiles.some(name => fs.readFileSync(path.join(root, 'data/diary', name), 'utf8').includes('第一行\n第二行')));
    const bindings = page.locator('[data-role="focus-task"] option').filter({ hasText: '每天阅读' });
    await page.evaluate(() => RelatumDailyWorkspace.navigate('focus'));
    await bindings.waitFor({ state: 'attached' });
    const readCount = () => requests.filter(url => ['/api/daily', '/api/focus'].includes(url)).length;
    const beforeWarmSwitch = readCount();
    await page.evaluate(() => RelatumDailyWorkspace.navigate('tasks'));
    await frames(page);
    await page.evaluate(() => RelatumDailyWorkspace.navigate('focus'));
    await frames(page);
    assert.equal(readCount(), beforeWarmSwitch, 'task and focus warm switches reuse their snapshots');

    const fullCalendarRequest = url => url.pathname === '/api/calendar' && !url.searchParams.has('view');
    const calendarRead = await pauseRequest(page, fullCalendarRequest);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('canvas:data-changed', { detail: { path: '/api/daily-toggle' } })));
    await page.locator('[data-daily-page="focus"]').hover();
    await page.mouse.wheel(0, -60);
    await calendarRead.started;
    await frames(page);
    const retainedCalendar = await page.evaluate(() => {
      const root = document.querySelector('.daily-page-calendar');
      return { current: RelatumDailyWorkspace.current, opacity: getComputedStyle(root).opacity,
        header: getComputedStyle(root.querySelector('.calendar-page-head')).opacity,
        content: getComputedStyle(root.querySelector('.calendar-layout')).opacity,
        motion: root.dataset.dailyMotion };
    });
    assert.deepEqual(retainedCalendar, { current: 'calendar', opacity: '1', header: '1', content: '1', motion: undefined });
    assert.equal(await page.locator('[data-diary-body]').inputValue(), '第一行\n第二行');
    const calendarResult = page.waitForResponse(response => fullCalendarRequest(new URL(response.url())));
    calendarRead.release(); assert((await calendarResult).ok());
    await page.waitForFunction(() => !document.querySelector('.daily-page-calendar').classList.contains('is-loading'));
    await calendarRead.remove();
    const dayRead = page.waitForResponse(response => new URL(response.url()).searchParams.get('view') === 'day');
    await page.locator('[data-calendar-day]:not(.selected):not(.outside)').nth(10).click();
    assert((await dayRead).ok());

    await page.locator('[data-daily-page="ledger"]').click();
    await page.waitForSelector('[data-ledger-add]');
    await page.locator('[data-ledger-add]').click();
    await page.locator('[data-ledger-entry-open]').first().click();
    await page.waitForSelector('[data-ledger-amount]');
    await page.locator('[data-ledger-amount]').fill('12.50');
    const ledgerSave = await pauseRequest(page, '**/api/ledger-entry-create');
    await page.locator('[data-ledger-save]').click();
    await ledgerSave.started;
    await page.locator('[data-daily-page="ledger"]').hover();
    await page.mouse.wheel(0, -60);
    await page.mouse.wheel(0, -60);
    await frames(page);
    assert.equal(await page.evaluate(() => RelatumDailyWorkspace.current), 'ledger', 'an in-flight write holds the page');
    ledgerSave.release();
    await page.waitForFunction(() => RelatumDailyWorkspace.current === 'calendar');
    await ledgerSave.remove();
    assert.equal(await page.locator('.ledger-settings-popover').count(), 0, 'saving and leaving clears the closing popover');
    await page.evaluate(() => RelatumDailyWorkspace.navigate('ledger'));
    await page.locator('[data-ledger-add]').click();
    await page.locator('[data-ledger-entry="ledger-local-draft"] [data-ledger-entry-open]').click();
    await page.locator('[data-ledger-amount]').fill('42.00');
    const failedLedger = await pauseRequest(page, '**/api/ledger-entry-create', route => route.fulfill({
      status: 500, contentType: 'application/json', body: '{"error":"测试账目保存失败"}',
    }));
    await page.locator('[data-ledger-save]').click();
    await failedLedger.started;
    await page.locator('[data-daily-page="ledger"]').hover();
    await page.mouse.wheel(0, -60);
    await frames(page);
    failedLedger.release();
    await page.locator('[data-ledger-entry="ledger-local-draft"]').waitFor();
    assert.equal(await page.evaluate(() => RelatumDailyWorkspace.current), 'ledger');
    await page.locator('[data-ledger-entry="ledger-local-draft"] [data-ledger-entry-open]').click();
    assert.equal(await page.locator('[data-ledger-amount]').inputValue(), '42.00');
    await failedLedger.remove();
    await page.keyboard.press('Escape');
    for (const width of [820, 600]) {
      await page.setViewportSize({ width, height: 780 });
      await page.evaluate(() => { document.body.dataset.startTheme = document.documentElement.dataset.startTheme = 'dark'; RelatumI18n.setLanguage('en'); });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.screenshot({ path: path.join(root, 'ledger-dark-' + width + '.png') });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { document.body.dataset.startTheme = document.documentElement.dataset.startTheme = 'light'; RelatumI18n.setLanguage('zh-CN'); });
    await page.evaluate(() => window.RelatumStartWorkspace.set('canvas')); await page.waitForTimeout(500);
    assert.equal(await page.locator('.daily-page').count(), 0, 'Daily page DOM survived workspace exit');
    await page.evaluate(() => window.RelatumStartWorkspace.set('daily')); await page.waitForTimeout(400);
    await page.locator('[data-daily-page="focus"]').click(); await page.waitForTimeout(300);
    await page.locator('[data-role="focus-primary"]').click();
    await page.locator('[data-action="focus-zen-enter"]').click();
    assert.equal(await page.locator('.daily-navigation').isVisible(), false, 'deep focus hides Daily navigation');
    assert(await page.evaluate(() => Math.abs(document.querySelector('.daily-stage').getBoundingClientRect().left
      - document.querySelector('.daily-workspace').getBoundingClientRect().left) < 1), 'deep focus uses the full independent host');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.daily-navigation').isVisible(), true);
    await page.locator('[data-daily-page="tasks"]').click();
    await page.waitForTimeout(1200);
    assert(await page.evaluate(() => window.RelatumFocusService.running), 'clock stopped on subpage change');
    assert.equal(await page.evaluate(() => RelatumPageLayout.apply('daily', { ...RelatumPageLayout.layout('daily'), hidden: ['focus'] })), true);
    assert(await page.evaluate(() => RelatumFocusService.running), 'hiding Focus keeps its running service');
    assert.equal(await page.evaluate(() => RelatumDailyLoader.open('focus')), false, 'hidden Focus rejects shortcuts');
    await page.evaluate(() => window.RelatumStartWorkspace.set('canvas')); await page.waitForTimeout(500);
    assert(await page.evaluate(() => window.RelatumFocusService.running), 'clock stopped on workspace exit');
    await page.reload(); await page.waitForFunction(() => window.RelatumFocusService?.running);
    assert.equal(await page.evaluate(() => RelatumPageLayout.isVisible('daily', 'focus')), false);
    await page.evaluate(() => window.RelatumFocusService.reset());
    await page.evaluate(() => RelatumPageLayout.apply('daily', null, { reset: true }));
    await page.evaluate(async () => { await RelatumStartWorkspace.set('daily', {animate:false}); await RelatumDailyWorkspace.navigate('ledger'); await RelatumStartWorkspace.set('canvas', {animate:false}); });
    await page.waitForTimeout(200);
    const cdp = await context.newCDPSession(page); await cdp.send('Performance.enable'); await cdp.send('HeapProfiler.collectGarbage');
    const initial = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(item => [item.name, item.value]));
    for (let i = 0; i < 12; i++) await page.evaluate(async () => { await RelatumStartWorkspace.set('daily', {animate:false}); await RelatumDailyWorkspace.navigate('tasks'); await RelatumStartWorkspace.set('canvas', {animate:false}); });
    await page.waitForTimeout(400); await cdp.send('HeapProfiler.collectGarbage');
    const final = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(item => [item.name, item.value]));
    assert.equal(await page.locator('.daily-page').count(), 0);
    assert(final.JSEventListeners <= initial.JSEventListeners + 20, 'page listeners accumulate after repeated workspace exits');
    console.log('Retained resource counts:', { initialListeners: initial.JSEventListeners, finalListeners: final.JSEventListeners, initialHeap: initial.JSHeapUsedSize, finalHeap: final.JSHeapUsedSize });
    await cdp.detach();
    assert.deepEqual(errors, []);
    console.log('Daily workspace smoke passed; artifacts:', root);
  } catch (error) { console.error('Server diagnostics:', logs.slice(-5000)); throw error; }
  finally { await browser?.close(); server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
