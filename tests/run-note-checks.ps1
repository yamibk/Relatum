# Optional host runtimes; app assets remain offline and dependency free.
param([string]$Python = 'python', [string]$Node = 'node', [switch]$Browser)
$ErrorActionPreference = 'Stop'
& $Python -m unittest tests.test_note_index tests.test_note_index_api tests.test_note_link_completion tests.test_notes_library tests.test_note_database tests.test_markdown_files tests.test_note_svg tests.test_note_browser tests.test_note_graph tests.test_note_notebooks tests.test_note_reveal tests.test_note_canvas_browser tests.test_note_canvases tests.test_note_trash tests.test_career_report tests.test_feature_profile
if ($LASTEXITCODE -ne 0) { throw 'Note backend checks failed.' }
& $Node (Join-Path $PSScriptRoot 'note-cards-regression.js')
if ($LASTEXITCODE -ne 0) { throw 'Cards regression failed.' }
foreach ($check in @('note-live-editor-regression.js','note-typora-regression.js','note-outline-regression.js','note-syntax-index-regression.js','note-tags-regression.js','note-canvas-reference-regression.js','graph-instance-cache-regression.js','graph-layout-regression.js','note-graph-preferences-regression.js','note-tab-motion-regression.js','note-workspace-contract.js')) {
    & $Node (Join-Path $PSScriptRoot $check)
    if ($LASTEXITCODE -ne 0) { throw ('Failed: ' + $check) }
}
if ($Browser) {
    & $Node (Join-Path $PSScriptRoot 'note-inline-math-preview-browser.js')
    if ($LASTEXITCODE -ne 0) { throw 'Inline formula preview checks failed.' }
    & $Node (Join-Path $PSScriptRoot 'note-link-completion-browser.js')
    if ($LASTEXITCODE -ne 0) { throw 'Link completion browser checks failed.' }
    foreach ($check in @('note-database-editor-browser.js','note-database-controls-browser.js','note-database-browser.js','note-html-embed-browser.js')) {
        & $Node (Join-Path $PSScriptRoot $check)
        if ($LASTEXITCODE -ne 0) { throw ('Failed: ' + $check) }
    }
    & $Node (Join-Path $PSScriptRoot 'note-cards-browser.js')
    if ($LASTEXITCODE -ne 0) { throw 'Cards browser checks failed.' }
    & $Node (Join-Path $PSScriptRoot 'note-cards-markdown-browser.js')
    if ($LASTEXITCODE -ne 0) { throw 'Cards standalone Markdown checks failed.' }
    & $Node (Join-Path $PSScriptRoot 'note-scroll-preparation-browser.js')
    if ($LASTEXITCODE -ne 0) { throw 'Long note scroll preparation checks failed.' }
    & $Node (Join-Path $PSScriptRoot 'note-scroll-scan-browser.js') --quick
    if ($LASTEXITCODE -ne 0) { throw 'Repeated viewport scan checks failed.' }
    & $Node (Join-Path $PSScriptRoot 'note-inline-candidates-browser.js') --quick
    if ($LASTEXITCODE -ne 0) { throw 'Visible inline block candidate checks failed.' }
    & $Node (Join-Path $PSScriptRoot 'note-callout-performance-browser.js') --quick
    if ($LASTEXITCODE -ne 0) { throw 'Callout header presentation checks failed.' }
    & $Node (Join-Path $PSScriptRoot 'note-heading-performance-browser.js') --quick
    if ($LASTEXITCODE -ne 0) { throw 'Heading code overlap checks failed.' }
    foreach ($check in @('note-image-compat-browser.js','note-image-upload-browser.js','note-image-text-browser.js','note-image-text-workspace-browser.js','note-image-preview-browser.js','note-typora-browser.js','note-caret-selection-browser.js','note-table-alignment-browser.js','note-search-browser.js','note-folder-picker-browser.js','note-ui-browser.js','note-context-menu-browser.js','note-reveal-browser.js','note-browser-browser.js','note-tree-sort-browser.js','note-tree-motion-browser.js','note-notebooks-browser.js','note-open-state-browser.js','note-visibility-browser.js','note-view-state-browser.js','note-viewport-browser.js','note-tab-handoff-browser.js','note-canvas-browser-discovery.js','note-outline-browser.js','note-sections-browser.js','note-graph-browser.js')) {
        & $Node (Join-Path $PSScriptRoot $check)
        if ($LASTEXITCODE -ne 0) { throw ('Failed: ' + $check) }
    }
    & $Node (Join-Path $PSScriptRoot 'note-graph-preload-browser.js') --regression-only
    if ($LASTEXITCODE -ne 0) { throw 'Graph preload checks failed.' }
}
