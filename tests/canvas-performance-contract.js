'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const canvas = fs.readFileSync(path.join(root, 'assets', 'canvas.js'), 'utf8');
const reader = fs.readFileSync(path.join(root, 'assets', 'canvas-reader.js'), 'utf8');
const pdf = fs.readFileSync(path.join(root, 'assets', 'canvas-pdf-preview.js'), 'utf8');

assert(
  /new IntersectionObserver\([\s\S]*?\{\s*root:\s*viewport,\s*rootMargin:\s*'150% 125%'\s*\}/.test(canvas),
  'attachments must use the outer canvas viewport with the agreed preload margin',
);
assert(
  /const ATTACH_DEACTIVATE_MS\s*=\s*8000/.test(canvas)
    && /if \(!runtime.near\) deactivateViewportAsset\(runtime\);\s*\}, ATTACH_DEACTIVATE_MS\)/.test(canvas),
  'far attachments must use the delayed eight-second release path',
);
assert(
  /const ATTACH_ACTIVATE_DELAY_MS\s*=\s*120/.test(canvas)
    && canvas.includes('if (!runtime.near) return;')
    && canvas.includes('openingVisible ? 0 : ATTACH_ACTIVATE_DELAY_MS')
    && canvas.includes('loadingImages.size >= 4'),
  'viewport activation must ignore attachments crossed only briefly during a long camera glide',
);
assert(
  /runtime\.generation\+\+/.test(canvas)
    && /runtime\.src === src[\s\S]*?runtime\.generation === generation/.test(canvas),
  'attachment async commits must be guarded by URL and generation',
);
assert(
  /const markdownInflight = new Map\(\)/.test(canvas)
    && /markdownInflight\.set\(src, pending\)/.test(canvas)
    && /--pending\.subscribers === 0[\s\S]*?pending\.controller\.abort\(\)/.test(canvas),
  'Markdown shares an in-flight request until its last mounted consumer leaves',
);
assert(
  /function deactivateViewportAsset\(runtime\)[\s\S]*?runtime\.pdf\.dispose\(\)/.test(canvas)
    && /function close\(\)[\s\S]*?if \(!await flush\(\)\) return false;[\s\S]*?session\.editor\?\.destroy\(\)/.test(reader),
  'read-only previews can release independently of the reader, which settles edits before destruction',
);
assert(
  /const imageRuntime = new Map\(\)/.test(canvas)
    && /function renderCanvasImage\(content, el, node\)/.test(canvas)
    && /renderCanvasImage\(content, el, node\)/.test(canvas),
  'canvas images must use their own viewport-managed runtime',
);
assert(
  /imageRuntime\.set\(node\.id, runtime\);\s*observeViewportAsset\(runtime\)/.test(canvas)
    && /attachmentRuntime\.set\(node\.id, runtime\);\s*observeViewportAsset\(runtime\)/.test(canvas),
  'image and document shells share the outer viewport policy',
);
assert(
  /function detachCanvasImage\(runtime\)[\s\S]*?removeAttribute\('src'\)[\s\S]*?img\.remove\(\)/.test(canvas)
    && /runtime\.generation === generation[\s\S]*?decorationAssetUrl\(currentNode\) === runtime\.src/.test(canvas),
  'far images must release their decoded element and ignore stale async load callbacks',
);
assert(
  /function centerOnNode\(id\)[\s\S]*?activateViewportAssetById\(id\)/.test(canvas)
    && !/syncSelectedAttachmentLifecycle|isAttachmentForced|isCanvasImageForced/.test(canvas),
  'explicit location may activate an asset, independently of selection',
);
assert(
  /for \(let number = from; number <= to; number\+\+\)/.test(pdf)
    && /pdfAnchorScrollTop\(offsets, heights, previous, PAGE_GAP\)/.test(pdf)
    && /assetRevision[\s\S]*?disableStream: true, disableAutoFetch: true/.test(pdf),
  'PDF cards project only the page window with anchored, revision-checked reads',
);
assert(
  /materializeExportImages\(clone\)/.test(canvas)
    && /img\.dataset\.exportSrc = decorationAssetUrl\(node\)/.test(canvas)
    && /const workerCount = Math\.min\(4, imgs\.length\)/.test(canvas)
    && /classList\.remove\('selected', 'is-selected', 'editing', 'dragging', 'culled'(?:, '[^']+')*\)/.test(canvas),
  'PNG export must materialize virtualized images without restoring culled state or unbounded fetch concurrency',
);
assert(
  /const EDGE_GRID_SIZE\s*=\s*512/.test(canvas)
    && /function queryEdgeGeometry\(bounds\)/.test(canvas)
    && /const visibleItems = queryEdgeGeometry/.test(canvas),
  'static edge rendering must query the 512-unit spatial grid',
);
assert(
  /const edgePathCache = new Map\(\);[\s\S]*?path, geom, midpoint, points, bounds/.test(canvas)
    || /id → \{ edge, d, path, geom, midpoint, points, bounds, order \}/.test(canvas),
  'the edge cache contract must retain complete geometry, not only Path2D',
);
assert(
  /const refs = \{ path: path, hit: hit, labelEl: null/.test(canvas)
    && canvas.includes('if (edge.text && existingOrder == null) ensureEdgeLabel(edge, refs)')
    && canvas.includes('new StaticEdgeRefs(edge, edgeIndex)')
    && /if \(!newText\) removeEmptyEdgeLabel\(edge, refs\)/.test(canvas),
  'empty edge labels must be created only for editing and removed when still empty',
);
assert(
  /get\('perf'\) === '1'/.test(canvas)
    && /global\.__relatumPerfSnapshot = function/.test(canvas)
    && /id = 'relatum-perf-snapshot'/.test(canvas)
    && /images:\s*\{[\s\S]*?registered:\s*imageRuntime\.size/.test(canvas),
  'performance snapshots must stay behind the explicit perf=1 query',
);

console.log('canvas performance contract: ok');
