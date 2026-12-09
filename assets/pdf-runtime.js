const base = new URL('vendor/pdfjs/', import.meta.url);
let libraryPromise;

export function loadPdfLibrary() {
  if (libraryPromise) return libraryPromise;
  libraryPromise = new Promise((resolve, reject) => {
    function ready() {
      const library = window.pdfjsLib;
      if (!library) { reject(new Error('PDF.js unavailable')); return; }
      library.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.js', base).href;
      resolve(library);
    }
    if (window.pdfjsLib) { ready(); return; }
    const script = document.createElement('script');
    script.src = new URL('pdf.min.js', base).href;
    script.onload = () => { ready(); script.remove(); };
    script.onerror = () => { script.remove(); reject(new Error('PDF.js unavailable')); };
    document.head.append(script);
  }).catch(error => { libraryPromise = null; throw error; });
  return libraryPromise;
}

// The offsets are one-based and end with the offset just after the final page.
export function pdfPageAt(offsets, y) {
  let low = 1, high = offsets.length - 2;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (offsets[mid] <= y) low = mid;
    else high = mid - 1;
  }
  return low;
}

export function pdfScrollAnchor(offsets, heights, scrollTop, gap) {
  const page = pdfPageAt(offsets, scrollTop + gap + 1);
  const fraction = Math.max(0, Math.min(1, (scrollTop + gap - (offsets[page] ?? gap)) / (heights[page] || 1)));
  return { page, fraction };
}

export function pdfAnchorScrollTop(offsets, heights, anchor, gap) {
  const page = Math.max(1, Math.min(offsets.length - 2, Math.round(Number(anchor.page) || 1)));
  return offsets[page] - gap + heights[page] * (anchor.fraction || 0);
}

export function openPdfDocument(library, url, options) {
  return library.getDocument({
    url,
    cMapUrl: new URL('cmaps/', base).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', base).href,
    ...options,
    isEvalSupported: false,
    enableXfa: false,
  });
}
