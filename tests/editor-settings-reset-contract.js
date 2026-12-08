'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, '../assets', name), 'utf8');
const html = read('editor.html'), editor = read('editor.js'), canvas = read('canvas.js'), styles = read('styles.css');

assert(html.includes('href="settings-dialog.css"'));
assert(html.indexOf('src="settings-dialog.js"') < html.indexOf('src="editor.js"'));
assert(editor.includes('window.RelatumSettingsDialog.create('));
assert(html.includes('data-role="editor-settings-content" hidden'));

const sections = new Map([...html.matchAll(/<section data-editor-settings-category="([^"]+)">([\s\S]*?)<\/section>/g)]
  .map(([, id, markup]) => [id, [...markup.matchAll(/<(?:input|select|button)\b[^>]*data-role="([^"]+)"/g)]
    .map(([, role]) => role)]));
assert.deepEqual([...sections.keys()], ['general', 'interaction', 'nodes', 'edit', 'view', 'miscellaneous']);
assert.deepEqual(sections.get('edit'), ['reader-font-scale']);
assert.deepEqual(sections.get('miscellaneous'), [
  'taskbook-archive-snapshot', 'taskbook-leaf-timer-buttons',
  'enable-inspector', 'enable-mindmap-inspector', 'enable-decor-inspector',
]);
const controls = [...sections.values()].flat();
assert.equal(new Set(controls).size, controls.length);

const preferences = [...editor.matchAll(/\{ role: '([^']+)', (?:value|checked): [^,]+, event: '(input|change)', key: '(canvas:[^']+)' \}/g)];
assert.deepEqual(preferences.map(([, role]) => role).sort(),
  controls.filter(role => !['locate-recent', 'toolbar-language'].includes(role)).sort());
assert.equal(new Set(preferences.map(([, , , key]) => key)).size, preferences.length);
assert(!preferences.some(([, , , key]) => key === 'canvas:toolbarLanguage'));

const removedZoomPreferenceSurface = [html, editor, canvas, styles].join('\n');
for (const needle of [
  'data-role="zoom-preset"', 'data-role="zoom-pref"', 'canvas:zoomPref', 'zoomPrefInput',
  'zoomPresetBtn', 'settings-zoom-row', 'editor-zoom-pref',
]) {
  assert(!removedZoomPreferenceSurface.includes(needle), 'removed preferred zoom feature: ' + needle);
}

console.log('editor settings reset contract: ok');
