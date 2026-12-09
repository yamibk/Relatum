'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const html = read('assets/index.html');
const start = read('assets/start.js') + read('assets/start-workspace-runtime.js');
const notes = read('assets/note-workspace.js');
const live = read('assets/note-live-editor.js');
const markdown = read('assets/markdown.js');
const mermaid = read('assets/mermaid-renderer.js');
const desktop = read('assets/desktop-shell.js');
const css = read('assets/styles.css');
const server = read('app.py');

for (const workspace of ['canvas', 'notes']) {
  assert(JSON.parse(read('assets/feature-catalog.json')).workspaces.some(item => item.id === workspace), `${workspace} workspace registration is missing`);
  assert(html.includes(`data-start-workspace-panel="${workspace}"`), `${workspace} workspace panel is missing`);
}
assert(start.includes('canvas:startWorkspace:v1'), 'last Canvas/Notes workspace must be persisted');
assert(start.includes('button[data-start-workspace]'), 'workspace binding must not match the body dataset');
assert(start.includes('note-workspace.js'), 'Notes runtime must stay lazy-loaded');
assert(start.includes('vendor/codemirror/relatum-codemirror.min.js'), 'CodeMirror must be a lazy offline vendor asset');
assert(start.includes('note-live-editor.js'), 'Live Preview engine must load before the Notes workspace adapter');
assert(start.indexOf('vendor/codemirror/relatum-codemirror.min.js') < start.indexOf('note-live-editor.js'), 'CodeMirror must load before the Live Preview engine');
assert(start.indexOf('note-live-editor.js') < start.indexOf('note-workspace.js'), 'Live Preview engine must load before the workspace adapter');
assert(start.includes('requestIdleCallback'), 'Canvas idle time must warm the Notes runtime without delaying first paint');
assert(start.includes('workspace.preload()'), 'idle warmup must include the Notes tree and current document data');
assert(notes.includes('async function preload() { return initializeWorkspace(); }'), 'Notes needs a side-effect-free preload entry point');
assert(start.includes('prefers-reduced-motion'), 'workspace transitions need reduced-motion support');
assert(html.includes("classList.add('note-boot-pending')"), 'a Notes cold boot must hide the static empty state before first paint');
assert(html.includes('noteRevealTimer') && html.includes('}, 4000);'), 'the Notes cold-boot reveal gate needs a finite fallback');
assert(notes.includes('function revealColdBoot()'), 'Notes must reveal only after its tree and current document initialize');
assert(/const initialized = await initializeWorkspace\(\);\s*revealColdBoot\(\);/.test(notes), 'the cold-boot gate must cover both the tree and active document read');
assert(start.includes("if (name !== 'notes')"), 'leaving Notes during boot must cancel the reveal gate');
assert(notes.includes('EXTERNAL_SYNC_DELAYS = [2000, 4000, 8000, 16000, 30000]'),
  'foreground Notes sync needs a bounded two-to-thirty-second retry schedule');
assert(notes.includes('function triggerExternalSync(options)') && notes.includes('externalSyncChain: Promise.resolve(true)'),
  'automatic filesystem checks must stay serialized');
assert(notes.includes('if (!noteWorkspaceVisible() || state.imageTextBusy || noteMovePromise) return;'),
  'automatic filesystem checks must stop outside the visible Notes workspace');
assert(notes.includes('if (structureChanged) scheduleDocumentPrefetch();'),
  'unchanged polling must not repeatedly prefetch documents');

for (const endpoint of [
  '/api/notes-tree', '/api/note?', '/api/note-create', '/api/note-save',
  '/api/note-links', '/api/note-move', '/api/note-trash', '/api/note-upload-image',
  '/api/note-reveal', '/api/note-reveal-assets', '/api/note-import-begin', '/api/note-import-upload',
  '/api/note-import-commit', '/api/note-import-abort',
]) {
  assert(notes.includes(endpoint) || server.includes(endpoint), `missing Notes endpoint: ${endpoint}`);
}
assert(notes.includes('setDirty'), 'note edits must synchronize desktop dirty state');
assert(notes.includes('setBeforeCloseHandler'), 'desktop close must join the note save chain');
assert(notes.includes('在系统资源管理器中显示'), 'note/folder menus must expose File Explorer');
assert(notes.includes('SAVE_DELAY = 350'), 'note input needs the 350ms quiet autosave window');
assert(notes.includes('documentCache: new Map()'), 'recent notes need an in-memory switch cache');
assert(notes.includes('return openNote(entry.path, { reuseActiveTab: !newTab, finishTreeRename: true })'),
  'tree clicks register an open intent before waiting for editor input or a rename');
const openNoteSource = notes.slice(notes.indexOf('async function openNote'), notes.indexOf('async function createEntry'));
assert(openNoteSource.includes('state.openingPath = path;\n    updateTreeSelection(); syncTabOpenFeedback();'),
  'opening a note immediately updates pending feedback without rendering another tab');
assert(!openNoteSource.includes('await flushSave'), 'note loading must not wait for the previous autosave chain');
assert(openNoteSource.includes('cached) ? null : fetchDocument(path)'), 'cached notes must switch without another disk read');
assert(openNoteSource.indexOf('fetchDocument(path)') < openNoteSource.indexOf('flushSave(previous)'), 'an uncached read must start before the previous note is flushed');
assert(notes.includes('webkitGetAsEntry'), 'external directory drops must preserve their hierarchy');
assert(notes.includes('note-tree-rename'), 'renames must use an inline tree editor');
assert(notes.includes('renameCommitPromise'), 'inline rename completion must be shared with the next tree click');
assert(notes.includes('finishInlineRename()'), 'a tree click must finish an active inline rename instead of being swallowed');
assert(!notes.includes('if (state.renamePath) return;'), 'an active inline rename must not swallow the next tree click');
assert(notes.includes('function selectTreeRoot()') && notes.includes("treeEl.addEventListener('click'"),
  'clicking blank left tree space must clear the selected folder and target the selected notebook root');
assert(notes.includes('state.rootTargeted = true;') && notes.includes("state.selectedFolder = '';"),
  'blank tree selection must explicitly override the current note folder fallback');
assert(notes.includes('if (!state.rootTargeted) { state.selectedPath = documentState.path;'),
  'an asynchronous note load must not restore a folder selection after a blank tree click');
assert(notes.includes('expandTreePath(result.path, true)'), 'new folders must reveal their full parent chain');
assert(notes.includes('expandTreePath(result.path, false)'), 'new notes must reveal their full parent chain');
assert(notes.includes('row.setAttribute(\'aria-expanded\''), 'folder expansion state must be exposed to UI automation and assistive tech');
assert(!notes.includes("toggle.textContent = expanded ? '⌄' : '›'"), 'folder disclosure must not depend on font glyph characters');
assert(notes.includes('function setFolderExpanded'), 'folder disclosure should update only the affected subtree');
const notebookBlankSource = notes.slice(notes.indexOf('async function finishNotebookInteraction'), notes.indexOf("treeEl.addEventListener('click'"));
assert(notebookBlankSource.includes("effectiveSideMode() === 'notebooks'")
  && notebookBlankSource.includes("event.target.closest('.note-tree-row, .note-tree-inline-error')"), 'blank notebook actions exclude tools, links and rows');
assert(notebookBlankSource.includes("contextButton(notebookCopy('create'), createNotebook)")
  && notebookBlankSource.includes("contextButton(tr('explorer'), () => reveal('', false))"), 'blank notebook menu creates a notebook or reveals the complete library');
assert(notebookBlankSource.includes('selectNotebook(null, { rootTarget: true })')
  && !notebookBlankSource.includes('setBrowserMode('), 'blank deselection preserves browsing disclosure and the current document/results');
assert(notes.includes('if (state.notebookRoot === null) return []')
  && notes.includes('if (parent === null) return;') && notes.includes('if (destination === null || state.importRunning) return;'), 'unselected roots cannot render files, create or import');
assert(notes.includes('Select a notebook first') && notes.includes('请先选择笔记本')
  && css.includes('.note-workspace .note-tree-foot[hidden] { display: none; }'), 'unselected roots hide paths and explain disabled entries in both languages');
assert(notes.includes("if (entry.notebook && entry.path) label.addEventListener('dblclick'")
  && notes.includes("if (event.target.closest('input')) return;"), 'only custom notebook labels begin inline rename');
assert(notes.includes("shell.className = 'note-tree-children-shell'"), 'folder children need a transition shell');
for (const obsolete of ['磁盘版本已变化', '加载磁盘版本', '另存为副本', '尚未打开笔记', 'note-save-state']) {
  assert(!notes.includes(obsolete) && !html.includes(obsolete), `obsolete note state remains: ${obsolete}`);
}
assert(html.includes('note-live-editor-host') && html.includes('note-editor-fallback'), 'Live Preview and source mode need shared Markdown editing surfaces');
assert(html.includes('data-role="note-reading-view"'), 'Notes needs a safe read-only Markdown surface');
assert(html.includes('data-note-action="toggle-source"') && html.includes('data-role="note-view-toggle"'),
  'the document header needs a direct Live Preview/source toggle');
assert(html.includes('data-note-action="toggle-image-text"') && html.includes('data-role="note-image-text-tools"'),
  'the shared sidebar needs an image-bound text entry and compact toolbar');
assert(/data-note-action="current-menu"[^>]*disabled/.test(html)
  && notes.includes('currentMenuButton.disabled = !state.current'),
  'the current-note menu starts disabled and follows the active document');
assert(/data-role="note-image-text-toggle"[^>]*disabled/.test(html),
  'image text must start disabled until a standalone local image is selected');
assert(html.includes('data-image-text-action="edit"') && /data-image-text-action="edit"[^>]*disabled/.test(html),
  'selected image text needs a direct, initially disabled edit command');
const mergeImageButton = /<button[^>]*class="note-image-text-merge"[^>]*>/.exec(html);
assert(mergeImageButton && mergeImageButton[0].includes('data-image-text-action="merge"')
  && html.includes('data-image-text-action="cleanup"'),
  'merge and permanent text-data cleanup must have separate commands');
assert(html.includes('data-role="note-tabs"') && html.includes('data-note-action="new-tab"'), 'Notes needs a persistent multi-document tab strip');
assert(html.includes('aria-label="新建标签页"'), 'the plus button must describe a new tab rather than a new note');
assert(html.includes('data-note-action="close-all-tabs"'), 'the tab strip needs a persistent close-all control');
assert(html.includes('data-role="note-inline-title"'), 'the active Markdown filename needs an editable inline title');
assert(html.includes('data-note-action="toggle-focus"'), 'the Notes library header needs a top-bar focus toggle');
assert(html.includes('data-note-action="toggle-all-folders"'), 'the Notes library header needs an expand-all control');
assert(notes.includes("expandAll: '全部展开'") && notes.includes("collapseAll: '全部收起'"),
  'the folder-wide toggle must be localized');
assert(notes.includes('function toggleAllFolders()') && notes.includes('const collapse = paths.some((path) => state.expanded.has(path))'),
  'the folder-wide toggle must collapse partial trees and expand fully collapsed trees');
assert(notes.includes("const label = tr(anyExpanded ? 'collapseAll' : 'expandAll')"),
  'the folder-wide toggle must advertise collapse whenever any folder is expanded');
assert(notes.includes('persistExpanded(); renderTree();'), 'expand-all state must reuse the persistent folder state');
assert(html.includes('data-role="note-word-count"') && html.includes('data-role="note-character-count"'), 'the document footer needs word and character counts');
assert(html.includes('data-role="note-font-scale"') && html.includes('data-role="note-settings-pop"'),
  'Note settings must own the Markdown font scale control');
assert(html.includes('data-note-action="toggle-settings"'), 'Note settings need a shared toolbar sliders trigger');
const documentTools = html.slice(html.indexOf('<div class="note-document-tools">'), html.indexOf('</header>', html.indexOf('<div class="note-document-tools">')));
assert.deepEqual(Array.from(documentTools.matchAll(/data-note-action="([^"]+)"/g), match => match[1]),
  ['toggle-source', 'toggle-notebooks', 'current-menu'], 'the document toolbar has exactly three entries');
assert(!html.includes('data-note-action="toggle-links"'), 'the notebook button is the sole sidebar toggle');
const sideTools = html.slice(html.indexOf('<div class="note-notebook-actions'), html.indexOf('<section class="note-notebooks-content'));
assert.deepEqual(Array.from(sideTools.matchAll(/data-note-action="([^"]+)"/g), match => match[1]),
  ['new-notebook', 'toggle-all-notebooks', 'toggle-image-text', 'toggle-settings'], 'both sidebar views share the ordered tools');
assert(html.indexOf('<section class="note-image-text-tools note-side-popover') > html.indexOf('</aside>', html.indexOf('<aside class="note-links-pane'))
  && html.includes('class="note-settings-pop note-side-popover"'), 'workspace popovers live outside the clipped sidebar');
assert(notes.includes("setSideOpen(!root.classList.contains('links-overlay-open'))")
  && notes.includes("button.hidden = selectedMode !== 'notebooks'"), 'one toggle restores the last view while notebook-only actions follow the visible view');
assert(notes.includes('RelatumNoteLiveEditor.create'), 'workspace must create the Live Preview adapter');
assert(notes.includes('onImageSelectionChange: (selection) => { if (active()) updateImageTextTools(selection); }')
  && notes.includes('liveEditor.setImageTextMode') && notes.includes('liveEditor.imageTextCommand'),
  'the workspace must drive image text through the editor selection contract');
assert(notes.includes('toggleSeq: 0, toggleIntent: null')
  && notes.includes('async function toggleImageTextMode(action)')
  && notes.includes('if (seq !== state.imageText.toggleSeq) return;'),
  'delayed image-text toggles must apply an explicit latest intent instead of inverting newer state');
assert(notes.includes("imageTextTools.querySelector('[data-image-text-action=\"add\"]')")
  && notes.includes("add.setAttribute('aria-pressed', state.imageText.armed ? 'true' : 'false');"),
  'the add-text entry must expose its pending placement state as a toggle');
assert(notes.includes("document.addEventListener('pointerdown'")
  && notes.includes('including the far-right blank strip')
  && notes.includes('liveEditor.setImageTextMode(false);'),
  'page blank space outside CodeMirror must dismiss image-text mode');
assert(notes.includes("const IMAGE_TEXT_DEFAULTS_KEY = 'canvas:noteImageTextDefaults:v1'")
  && notes.includes('onImageTextDefaultsChange: (defaults) => persistImageTextDefaults(defaults)')
  && notes.includes('localStorage.setItem(IMAGE_TEXT_DEFAULTS_KEY'),
  'image text size and color choices must survive editor and app restarts');
assert(notes.includes('function visibleNoteSource(value)') && notes.includes('MarkdownMini.imageTextVisibleSource'),
  'the Note status bar must count decoded visible image text rather than metadata encoding');
assert(notes.includes('editorSnapshot()') && notes.includes('setEditorDocument'), 'workspace save/load must use editor snapshots');
const applyDocumentSource = notes.slice(notes.indexOf('function applyDocument'), notes.indexOf('function clearCurrent'));
const presentationSource = notes.slice(notes.indexOf('function documentForPresentation'), notes.indexOf('function destroyDocumentSurface'));
assert(applyDocumentSource.includes('documentForPresentation(data, options)') && presentationSource.includes('options.preserveViewState') && presentationSource.includes('editorSnapshot(true)'),
  'external document refreshes must be able to carry the current editor view state');
assert(!applyDocumentSource.includes('selectNotebook(') && openNoteSource.includes('!options?.preserveNotebook')
  && notes.includes('noFocus: true, preserveNotebook: true'), 'background refresh and automatic tab reconciliation cannot select a notebook');
assert(notes.includes('ui.selectedRoot === null ? null') && notes.includes('selectedRoot: state.notebookRoot'), 'null is persisted independently of the default empty-string root');
assert(notes.includes('await openNote(path, { data: disk, force: true, skipSave: true, noFocus: true')
  && openNoteSource.includes('documentForPresentation(data, { preserveViewState: !!shown })'),
  'an external revision refresh must preserve the caret selection and scroll position');
assert(notes.includes("if (settings.metadataOnly && !metadataChanged) return true;"),
  'periodic checks must avoid rereading an unchanged current document');
assert(notes.includes("if (isMissingError(error))") && notes.includes("await refreshTree(false, { silentErrors: true });"),
  'a missing save target must be reconciled without a retry loop or stale error UI');
const recycleSource = notes.slice(notes.indexOf('async function recycleEntry'), notes.indexOf('async function reveal'));
assert(recycleSource.indexOf('renderTree();') < recycleSource.indexOf('await flushPromise'),
  'Recycle Bin actions must remove the tree row before waiting for saves or the backend');
assert(recycleSource.includes('const rollback = () =>') && recycleSource.includes('state.entries = previousEntries'),
  'a failed Recycle Bin action must restore the optimistic tree removal');
assert(notes.includes('onDocChanged: (meta) => { if (active()) markChanged(meta); }'), 'only the presented editor reports edit metadata');
assert(notes.includes("OPEN_TABS_KEY = 'canvas:noteOpenTabs:v1'"), 'open Markdown tabs must survive a local restart');
assert(notes.includes('function renderTabs()') && notes.includes('async function closeTab'), 'tabs need open, close, reorder, and switch behavior');
const renderTabsSource = notes.slice(notes.indexOf('function renderTabs()'), notes.indexOf('function remapTabs'));
assert(renderTabsSource.includes('const existing = new Map') && renderTabsSource.includes('tabsEl.insertBefore(tab, current || null)'),
  'tab rendering must reuse keyed DOM nodes instead of rebuilding the whole strip');
assert(!renderTabsSource.includes('tabsEl.replaceChildren'), 'ordinary tab updates must not replace the complete tab strip');
assert(notes.includes('setDocumentSwitchPending(true)') && notes.includes("toggleAttribute('inert'"),
  'uncached note switches must immediately guard the stale editor while the local service catches up');
assert(!css.includes('.note-tab.is-entering') && css.includes('.note-document-switch-pending .note-document-body'),
  'tab titles must switch without a flashing entrance animation while uncached documents retain lightweight feedback');
assert(notes.includes('async function openBlankTab') && notes.includes("const BLANK_TAB_PREFIX = 'relatum:blank-tab:'"),
  'the plus button must create a persistent blank tab without creating a Markdown file');
assert(notes.includes("if (name === 'new-note') createEntry('note');") && notes.includes("else if (name === 'new-tab') openBlankTab();"),
  'new-note and new-tab actions must remain separate');
assert(notes.includes("selectNoteTab(path, !(options && options.reuseActiveTab === false))"),
  'ordinary note opens must reuse the active tab');
assert(notes.includes("return openNote(tabPath, { reuseActiveTab: false"),
  'selecting an existing tab must activate it without replacing it');
assert(notes.includes("if (mod && key === 'n')") && notes.includes("else if (mod && key === 't')"),
  'Ctrl/Cmd+N and Ctrl/Cmd+T must keep distinct note and tab behavior');
assert(notes.includes('async function closeAllTabs()') && notes.includes('if (current && !(await flushSave(current))) return false;'),
  'closing all tabs must wait for the active document to save');
assert(notes.includes('cached && cached !== current && !(await flushSave(cached))'),
  'closing all tabs must save pending cached documents before clearing the tab list');
assert(notes.includes('closeAllTabsButton.disabled = !state.tabs.length'), 'the close-all control must be disabled for an empty tab strip');
assert(notes.includes('RelatumNoteLiveEditor.create(editorHost'), 'all Markdown tabs must reuse one CodeMirror surface');
assert(notes.includes("viewModeButton('live'") && notes.includes("viewModeButton('source'") && notes.includes("viewModeButton('reading'"),
  'the current-note menu must expose Live Preview, source, and reading modes');
assert(notes.includes("NOTE_VIEW_KEY = 'canvas:noteView:v1'"), 'the selected Markdown view mode must persist locally');
assert(notes.includes('function setViewMode(mode)') && notes.includes('function renderReadingDocument(payload)'),
  'view switching must keep one Markdown source and render reading mode on demand');
assert(live.includes('function setSourceMode(active)') && live.includes('livePreviewCompartment.reconfigure(livePreviewExtensions())'),
  'source mode must reconfigure the existing CodeMirror state instead of rebuilding the document');
assert(live.includes('function setShortcutBindings(bindings)') && live.includes('shortcutCompartment.reconfigure'),
  'custom Note shortcuts must reconfigure the existing CodeMirror surface');
assert(notes.includes("command.id === 'strike'") && notes.includes("replaceFallbackSelection('~~', '~~', '删除线')")
  && notes.includes("command.id === 'highlight'") && notes.includes("replaceFallbackSelection('==', '==', '高光')"),
  'the fallback editor must support the new formatting commands');
assert(notes.includes('NOTE_SHORTCUTS.inactiveDefaultBindings(state.shortcutBindings).includes(binding)'),
  'the fallback editor must also consume cancelled factory bindings');
assert(notes.includes('function setNoteSettingsOpen(open, options)') && notes.includes('function beginShortcutRecording(commandId)'),
  'Note settings must support an anchored panel and shortcut recording');
assert(notes.includes("contextMenu.dataset.source === 'current-menu'")
  && notes.includes("{ viewModes: true, source: 'current-menu' }"),
  'the current-note menu trigger must close its own open menu when clicked again');
assert(notes.includes("canvas:noteShortcuts:v1") === false && start.includes("loadScript('note-shortcuts.js'"),
  'the shortcut preference layer must load before the Note workspace adapter');
const sourceToggle = live.slice(live.indexOf('function setSourceMode(active)'), live.indexOf('function snapshot()'));
assert(!sourceToggle.includes('setDocument(') && !sourceToggle.includes('snapshot()'),
  'source toggles must preserve CodeMirror history, selection, and scroll state');
assert(live.includes('function renderMarkdown(host, source, notePath, options)'),
  'reading mode must reuse the Live Preview safe renderer and lazy offline assets');
assert(notes.includes('function commitInlineTitle(surface = documentSurface)') && notes.includes("rawValue + '.md'"), 'the inline title must rename the backing Markdown file');
assert(notes.includes("state.lastMoveCode === 'exists' ? tr('duplicateTitle')"), 'duplicate inline titles need the Obsidian-style floating warning');
assert(notes.includes("document.body.classList.toggle('note-focus-mode'"), 'the Notes focus toggle must collapse the global top bar without replacing the workspace');
assert(notes.includes('const host = scroller === surface.fallbackEditor ? surface.container : scroller;')
  && notes.includes('host.prepend(surface.titleShell)'), 'the inline filename must be inside its Markdown scroll surface');
assert(!notes.includes('scheduleInlineTitleScroll'), 'the native editors must not mirror scroll offsets in JavaScript');
assert(notes.includes('DOCUMENT_CACHE_LIMIT = 24'), 'multi-tab documents need a bounded inactive-document cache');
assert(notes.includes("words: '{count} 个词'") && notes.includes("characters: '{count} 个字符'"), 'word and character counts must be localized');
const changeListener = live.slice(live.indexOf('EditorView.updateListener'), live.indexOf('EditorView.domEventHandlers'));
assert(!changeListener.includes('toString()'), 'ordinary keystrokes must not stringify the full Markdown document');
assert(live.includes('length: view.state.doc.length'), 'ordinary keystrokes should update character count without cloning Markdown');
assert(live.includes('function setNotePath(path, value)') && live.includes('notePathEffect.of(currentPath)'), 'a file rename must refresh path-dependent widgets without rebuilding editor state');
assert(live.includes("phase: 'idle'") && live.includes("this.phase = 'composing'")
  && live.includes("this.phase = 'settling'") && live.includes('inputReconcileEffect'),
  'IME composition must use one idle/composing/settling session and one post-commit reconciliation');
const compositionStart = live.slice(live.indexOf('compositionstart(event, view)'), live.indexOf('compositionend(event, view)'));
assert(compositionStart.includes('inputSession.begin(view)') && !compositionStart.includes('view.dispatch'),
  'compositionstart must not compete with CodeMirror by dispatching a state transaction');
assert(notes.includes('function whenEditorInputSettled()')
  && notes.includes('function editorInputPending()')
  && notes.includes('if (target && target === state.current && editorInputPending()) await whenEditorInputSettled()')
  && openNoteSource.includes('const settled = await whenEditorInputSettled()'),
  'saving and document switches must wait for committed IME input');
assert(!live.includes('defaultHighlightStyle') && live.includes('scope: (nodeType) => !markdownHighlightScope(nodeType)'), 'Relatum source roles must replace CodeMirror default heading/link decoration');
assert(live.includes("kind: 'callout'") && live.includes("kind === 'callout'"), 'Obsidian-style Callout blocks must have a stable projection');
assert(live.includes('/api/note-asset?note='), 'Live Preview local images must use the authorized note asset endpoint');
assert(notes.includes("kind: 'note-file'") && notes.includes('function openMarkdownTarget(rawTarget)'),
  'Markdown file links must use the note-vault path sandbox instead of the URL opener');
assert(notes.includes('function jumpToHeading(fragment)') && live.includes('revealPosition'),
  'Markdown heading fragments must navigate in both reading and editor views');
assert(live.includes('onOpenLocalFile(parsed.target, parsed.syntax)') && notes.includes("closest('.md-local-image')"),
  'local images must open explicitly from Live Preview and reading mode');
assert(live.includes('EditorView.updateListener') && live.includes('if (!update.docChanged'), 'only document transactions may enter the save chain');
assert(live.includes('securityLevel') === false, 'Mermaid security policy belongs to the shared renderer');
assert(/securityLevel:\s*'strict'/.test(mermaid) && /flowchart:\s*\{[\s\S]*?htmlLabels:\s*false/.test(mermaid),
  'shared Mermaid renderer must use strict mode without HTML labels');
assert(mermaid.includes("querySelectorAll('script, foreignObject")
  && mermaid.includes("createElementNS('http://www.w3.org/2000/svg', 'text')"),
  'Mermaid output must convert safe labels to SVG text and remove foreignObject');
assert(markdown.includes('localImages'), 'MarkdownMini local image rendering must remain opt-in');
assert(markdown.includes('data-note-image'), 'MarkdownMini must not emit an eager remote image src');
assert(desktop.includes('setBeforeCloseHandler'), 'desktop shell needs an async pre-close hook');
assert(css.includes('.start-workspace-panel[hidden]'), 'hidden workspace panels must never overlap');
assert(css.includes('.start-workspace-stage'), 'workspace panels need a geometry-stable shared stage');
assert(css.includes('.note-tree-children'), 'nested folders need visible hierarchy guides');
assert(css.includes('.note-tree-row[aria-expanded] .note-tree-toggle::before'), 'folder disclosure needs a geometric CSS icon');
assert(css.includes('.note-tree-children-shell.is-open'), 'nested folders need a height and opacity transition');
assert(css.includes('.note-tree-icon.is-folder { opacity:'), 'folder icons need the unified SVG treatment');
const noteShell = html.slice(html.indexOf('<section class="note-workspace'), html.indexOf('</section>', html.indexOf('data-role="note-settings-pop"')));
const symbols = Array.from(noteShell.matchAll(/<symbol id="(note-icon-[^"]+)" viewBox="0 0 24 24"/g), match => match[1]);
assert(symbols.length > 20 && new Set(symbols).size === symbols.length, 'the workspace defines a compact unique local icon subset');
for (const match of noteShell.matchAll(/<use href="#(note-icon-[^"]+)"/g)) assert(symbols.includes(match[1]), `missing icon symbol ${match[1]}`);
assert(notes.includes("use.setAttribute('href', '#note-icon-' + name)") && notes.includes("noteIcon(kind === 'folder' ? 'folder' : 'file-text'"), 'dynamic trees share static symbol definitions');
assert(noteShell.includes('#note-icon-folder-cog') && noteShell.includes('#note-icon-settings')
  && noteShell.includes('#note-icon-focus-expand') && noteShell.includes('#note-icon-focus-contract'), 'settings and focus use distinct meaningful icons');
assert(!notes.includes("close.textContent = '×'") && !notes.includes("separator.textContent = '›'"), 'navigation and close shapes do not depend on font glyphs');
assert(css.includes('stroke-linecap: round; stroke-linejoin: round') && css.includes('--note-control-focus:')
  && css.includes('width: 16px; height: 16px; opacity: .8'), 'icons share line geometry, tree scale and visible keyboard focus');
assert(read('THIRD_PARTY_NOTICES.md').includes('Lucide') && read('THIRD_PARTY_NOTICES.md').includes('Cole Bemis'), 'the local icon subset includes its upstream licenses');
assert(css.includes('.note-expand-all[data-all-expanded="true"] .note-expand-icon-close'),
  'the expand-all control needs a distinct collapse state');
assert(css.includes('.note-path-crumb.is-file'), 'the active note header needs a folder breadcrumb');
assert(css.includes('body.start-page[data-start-workspace="notes"].note-focus-mode > .top-bar'), 'Notes focus mode needs an animated top-bar collapse');
assert(css.includes('--note-content-width: 800px'), 'the Markdown body needs a readable measure shared by editing and reading');
assert(css.includes('--note-content-left: clamp(42px, 6vw, 112px)')
  && css.includes('--note-content-right: clamp(22px, 3vw, 48px)'), 'Markdown gutters must keep the title and body left edge fixed while the sidebar toggles');
assert(css.includes('font-size: calc(16px * var(--note-font-scale, 1))') && css.includes('line-height: 1.6;'), 'Markdown typography must use the 16px/1.6 reading baseline');
assert(css.includes('--note-font-text: "Relatum Open Sans", "Microsoft YaHei"'), 'Markdown must use the offline Open Sans / YaHei font stack');
assert(css.includes('font-size: 2.25em; line-height: 1.2;'), 'H1 must use the reference 2.25em scale');
assert(css.includes('.note-document-surface > .note-inline-title-shell {'), 'the mirrored title is scoped to its fallback surface');
assert(css.includes('padding: calc(var(--note-inline-title-space) + 10px) 0 120px'), 'the title reservation must live inside the editor scroller');
assert(live.includes('replace(nodeRef.from, headingMarkerProjectionEnd'), 'inactive ATX markers must not leave a visible separator indent');
assert(css.includes('.note-links-pane') && css.includes('transform: translateX(100%)'), 'shared sidebar must preserve its slide transition');
assert(!notes.includes('/api/note-history') && !server.includes('/api/note-history'), 'note history APIs must be removed');
assert(css.includes('.note-live-source-mark') && css.includes('--note-live-marker: #a8a7a2'), 'visible Markdown markers need Relatum light-theme source colors');
assert(css.includes('--note-live-marker: #8f948d'), 'visible Markdown markers need a dark-theme source color');
assert(css.includes('.note-live-heading *') && css.includes('text-decoration: none !important'), 'heading content must defensively reject inherited underlines');
assert(!css.includes('position: fixed !important;\n  z-index: 80'), 'workspace animation must not replace final geometry');
assert(css.includes('@media (max-width: 1120px)'), 'the two-pane workspace needs narrow-window collapse');
assert(css.includes('@media (prefers-reduced-motion: reduce)'), 'new motion needs a reduced-motion fallback');
assert(start.includes("NOTE_FONT_SCALE_KEY = 'canvas:noteFontScale:v1'") && start.includes("style.setProperty('--note-font-scale'"), 'the font scale must apply offline and persist locally');
assert(!start.slice(start.indexOf('function resetStartPanelDefaults()'), start.indexOf('function closeDesktopSettings()')).includes('applyNoteFontScale(100, false)'),
  'global start settings must no longer reset Note text size');

console.log('note workspace contract: ok');
