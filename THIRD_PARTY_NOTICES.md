# Third-party notices

Relatum bundles the following components for offline use. Their licenses are independent from the Relatum project license.

## pypdf

- Version 7.2.0 is bundled with the Windows desktop app for saving a PDF with Relatum annotations.
- License: BSD-3-Clause. The desktop distribution includes the license in the pypdf package metadata.
- Project and license: <https://github.com/py-pdf/pypdf/blob/7.2.0/LICENSE>.

## Open Sans

- Unmodified v17 Latin/Latin Extended WOFF2 subsets: regular, bold, italic and bold italic.
- Digitized data copyright © 2010–2011, Google Corporation. Designed by Steve Matteson.
- License: Apache-2.0. Full text: `assets/fonts/open-sans-LICENSE.txt`; provenance: `assets/fonts/open-sans-NOTICE.md`.
- These fonts are used only by the note document. No Typora application code or runtime is included.

## Lucide / Feather icon subset

- Project: <https://github.com/lucide-icons/lucide>
- Source: selected SVG files from `icons/`, retrieved 2026-10-08.
- Local use: static `note-icon-*` symbols in `assets/index.html`, plus the note Callout SVG subset in `assets/markdown.js` (retrieved 2026-10-10). No Lucide package or runtime is bundled. The Callout subset license is also saved in `assets/vendor/lucide/LICENSE.txt`.
- Learning Callout icons added 2026-10-13: `book-open-text`, `sigma`, `route`, and `message-circle-check`, retrieved from the project's `icons/` SVG sources. Their static shapes use Relatum's existing 18px size and 1.75px stroke; no additional package or runtime is bundled.
- Lucide license: ISC. Selected Feather-derived icons also carry the MIT license below.
- Relatum's filled notebook, notebook outline, type-plus, and four-corner focus arrow variants are locally drawn or adapted for this interface.

### ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

### The MIT License (MIT) — Feather-derived icons

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Mermaid

- Version: 10.9.3
- Project: <https://github.com/mermaid-js/mermaid>
- License: MIT
- Local license: `assets/vendor/mermaid/LICENSE`

## MathJax

- Version: 3.2.2
- Project: <https://github.com/mathjax/MathJax>
- License: Apache License 2.0
- Local license: `assets/vendor/mathjax/LICENSE`
- Copyright: The MathJax Consortium

## SheetJS Community Edition

- Version: 0.20.3
- Project: <https://sheetjs.com/>
- Source: <https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js>, retrieved 2026-10-16, unmodified.
- Local script: `assets/vendor/sheetjs/xlsx.full.min.js`; loaded only by the review importer worker for XLSX files.
- SHA-256: `cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41`
- License: Apache License 2.0. Full license: `assets/vendor/sheetjs/LICENSE`.
- SheetJS Community Edition -- <https://sheetjs.com/>. Copyright (C) 2012-present SheetJS LLC. Licensed under the Apache License, Version 2.0.

## PDF.js

- Version: 3.11.174
- Project: <https://github.com/mozilla/pdf.js>
- License: Apache License 2.0
- Local license: `assets/vendor/pdfjs/LICENSE`
- Copyright: Mozilla Foundation

The PDF.js distribution also contains CMaps and standard fonts. Their accompanying license files are preserved under
`assets/vendor/pdfjs/cmaps/` and `assets/vendor/pdfjs/standard_fonts/`.

## Noto Sans SC

- Project: <https://github.com/notofonts/noto-cjk>
- License: SIL Open Font License 1.1
- Local license: `assets/fonts/OFL.txt`

## Kosefont JP / 小瀬フォント JP

- Bundled file: `assets/fonts/kose-font.woff2`
- Version: 3.00
- Copyright: © 2020 LXGW
- License: SIL Open Font License 1.1
- Local license: `assets/fonts/Kosefont-OFL.txt`

## Project media

The files under `assets/bg/`, `assets/sky-dark.png`, `assets/audio/rain.mp3`, the application icon, and its source image
are not automatically covered by the Relatum source-code license. Before public redistribution, the maintainer must
confirm ownership or a compatible redistribution license for each asset, or replace/remove the asset.
