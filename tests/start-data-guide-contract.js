'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'assets', 'index.html'), 'utf8');
const start = fs.readFileSync(path.join(root, 'assets', 'start.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'assets', 'styles.css'), 'utf8');
const i18n = fs.readFileSync(path.join(root, 'assets', 'i18n.js'), 'utf8');

const trigger = html.match(/<button[^>]+data-action="start-help-open"[\s\S]*?<\/button>/);
assert(trigger, 'the local data guide trigger must exist');
assert(!/\sdisabled(?:\s|>|=)/.test(trigger[0]), 'the local data guide trigger must be enabled');
assert(trigger[0].includes('查看本地数据与空间管理说明'));

assert.strictEqual((html.match(/data-help-page="(?:safety|canvases|data|storage)"/g) || []).length, 8);
assert(!html.includes('data-help-page="study"'));
assert(html.includes('Relatum · 本地数据说明'));
assert(html.includes('01 / 04'));

[
  "id: 'safety'",
  "id: 'canvases'",
  "id: 'data'",
  "id: 'storage'",
  '名称.canvas',
  '名称.assets',
  '<code>notes</code>',
  '<code>&lt;笔记名&gt;.assets/images</code>',
  '在系统资源管理器中显示',
  'recent.json',
  'tree-page.json',
  'start-page-activity.json',
  'review.db',
  '备份与清理',
  'research-workspace',
  'canvases/*.canvas',
  'note-notebooks.json',
  'usage-v2.sqlite3',
  'career-report-v2.json',
  'preferences.json',
  'API Key',
  '删除记录或设置文件会丢失其中的数据',
  "canvas:dataGuideClicked:v1",
].forEach((token) => assert(start.includes(token), 'missing local data guide token: ' + token));
[
  'START_HELP_PAGES_ZH',
  'START_HELP_PAGES_EN',
  'function startHelpPages()',
  'Backup and cleanup',
  'Canvases and notes',
  'Show in File Explorer',
  'Feature data',
  'Local settings',
  'Completed sessions live in <code>data/focus.json</code>',
  'independent Tree page',
  'Quit Relatum, then back up the entire user data folder',
].forEach((token) => assert(start.includes(token), 'missing English local data guide token: ' + token));
assert(i18n.includes("'Relatum · 本地数据说明': 'Relatum · Local Data Guide'"));
assert(i18n.includes("'查看本地数据与空间管理说明': 'View the local data and storage guide'"));
assert(i18n.includes("'canvases 文件夹': 'canvases folder'"));
assert(i18n.includes("'本机偏好': 'On-device preferences'"));
const helpCopy = start.slice(start.indexOf('const START_HELP_PAGES_ZH'), start.indexOf('function startHelpPages()'));
for (const page of helpCopy.split('const START_HELP_PAGES_EN')) {
  for (const path of ['.assets/pdf', 'annotations.json', '.assets/html',
    '.relatum-databases/database.sqlite3', '.relatum-databases/files', 'review-v*.backup']) {
    assert(page.includes(path), `Missing data guide entry for ${path}`);
  }
}
assert(helpCopy.includes('不记录评分，也不计入今日完成'));
assert(helpCopy.includes('Neither saves a rating or counts toward today’s total'));
const markdownWebView = 'data/desktop-sessions/markdown-files/WebView2';
assert.equal(helpCopy.split(`<code>${markdownWebView}/EBWebView/Default/Cache</code>`).length - 1, 2,
  'both guide languages must document the standalone Markdown disk cache');
assert.equal(helpCopy.split(`<code>${markdownWebView}</code>`).length - 1, 2,
  'both guide languages must document the standalone Markdown WebView2 data folder');
assert.equal((helpCopy.match(/data\/launcher-language\.json/g) || []).length, 2,
  'both guide languages must document the launcher language file');
assert(helpCopy.includes('最近一次主动切换的语言'));
assert(helpCopy.includes('删除此文件后，启动器默认使用中文'));
assert(helpCopy.includes('Restoring another window’s saved settings does not override it'));
assert(helpCopy.includes('Deleting this file makes the launcher default to Chinese'));
assert(!/[A-Za-z]:[\\/]/.test(helpCopy), 'help copy must not contain a machine-specific drive path');
assert(!helpCopy.includes('%LOCALAPPDATA%'), 'help copy must not expose an installation-specific storage path');
assert(!helpCopy.includes('/Users/'), 'help copy must not contain a machine-specific user path');
assert(!start.includes('开始第一张画布'), 'the retired start tutorial content must be removed');
assert(!start.includes('function helpDemo('), 'the retired tutorial demos must be removed');

assert(/\.start-help-panel\s*\{[\s\S]*?animation:\s*start-help-enter\s+360ms/.test(styles));
assert(/\.start-help-overlay\.is-closing \.start-help-panel\s*\{[\s\S]*?animation:\s*start-help-exit\s+220ms/.test(styles));
assert(/\.start-help-overlay\.is-closing \.start-help-backdrop\s*\{[\s\S]*?animation:\s*start-help-backdrop-exit\s+180ms/.test(styles));
assert(start.includes("startHelp.classList.add('is-closing')"), 'closing must play before the guide is hidden');
assert(start.includes('startHelpCloseTimer = window.setTimeout(finishStartHelpClose, 260)'),
  'closing must defer hidden until the exit transition finishes');
assert(/\.start-help-nav-slider\s*\{[\s\S]*?transition:\s*transform\s+430ms/.test(styles));
assert(/\.start-help-section\s*\{[\s\S]*?animation:\s*start-help-section-enter\s+360ms/.test(styles));
assert(start.includes("page.animate(["), 'page switching must keep the horizontal transition');
assert(start.includes('startHelpScrollVelocity'), 'the guide must keep inertial scrolling');
assert(start.includes('const pageTurnZone = Math.min(88, Math.max(64, helpBook.clientWidth * 0.1))'),
  'the left part of the content scroller must also turn guide pages');
assert(/\.start-help-book::\-webkit-scrollbar-button[\s\S]*?display:\s*none;/.test(styles),
  'the data guide scrollbar must hide native arrow buttons');
assert(styles.includes('scrollbar-color: auto;'),
  'Chromium must let the custom no-button scrollbar override standard scrollbar styling');
assert(styles.includes('.start-help-book::-webkit-scrollbar-button:vertical:start:decrement'),
  'the data guide must suppress Edge directional scrollbar buttons explicitly');
assert(/\.start-help-book::\-webkit-scrollbar-thumb\s*\{[\s\S]*?border-radius:\s*999px;/.test(styles),
  'the data guide scrollbar must keep a compact capsule thumb');
assert(styles.includes('@media (prefers-reduced-motion: reduce)'));

console.log('start data guide contract passed');
