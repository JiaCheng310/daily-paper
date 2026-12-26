'use strict';

/* Figures and front matter of a paper from arXiv's HTML version (served with CORS *).
   Resolves to {title, abstract, figures: [{label, caption, images: [url]}]}, or null
   when arXiv has no HTML version of the paper. */
(() => {
  const cache = new Map();
  const ORIGIN = 'https://arxiv.org';

  // LaTeXML math becomes $tex$, which KaTeX renders again on our side.
  function text(el) {
    if (!el) return '';
    const copy = el.cloneNode(true);
    copy.querySelectorAll('math').forEach((m) => {
      const tex = m.getAttribute('alttext');
      m.replaceWith(tex ? `$${tex}$` : m.textContent);
    });
    copy.querySelectorAll('.ltx_note, .ltx_pubnotes, .ltx_ERROR, .ltx_title_abstract').forEach((n) => n.remove());
    return copy.textContent.replace(/\s+/g, ' ').trim();
  }

  function imageUrl(el, base) {
    const src = el.getAttribute(el.tagName === 'OBJECT' ? 'data' : 'src');
    try {
      const url = new URL(src, base);
      return src && url.origin === ORIGIN ? url.href : null;
    } catch (e) {
      return null;
    }
  }

  async function fetchFigures(id) {
    const url = `${ORIGIN}/html/${id}`;
    const resp = await fetch(url);
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(String(resp.status));
    const doc = new DOMParser().parseFromString(await resp.text(), 'text/html');
    if (!doc.querySelector('.ltx_document')) return null;
    const figures = [];
    // A teaser above the abstract is often an image outside any figure, followed by a figure with
    // only its caption. Small images out there are logos and icons.
    let loose = [];
    for (const fig of doc.querySelectorAll('figure.ltx_figure, img.ltx_graphics, object.ltx_graphics')) {
      if (fig.tagName !== 'FIGURE') {
        if (!fig.closest('figure, table') && Number(fig.getAttribute('width')) >= 200) loose.push(imageUrl(fig, resp.url || url));
        continue;
      }
      if (fig.parentElement.closest('figure.ltx_figure')) continue;  // a panel of a larger figure
      const graphics = [...fig.querySelectorAll('img.ltx_graphics, object.ltx_graphics')];
      const area = (el) => Number(el.getAttribute('width')) * Number(el.getAttribute('height'));
      const largest = Math.max(0, ...graphics.map(area));
      const images = graphics.filter((el) => area(el) >= 0.03 * largest)  // not the logos and icons beside it
        .map((el) => imageUrl(el, resp.url || url)).filter(Boolean);
      if (!images.length) images.push(...loose.filter(Boolean).slice(-1));  // the nearest one; others are logos
      loose = [];
      if (!images.length) continue;
      const captions = [...fig.querySelectorAll('figcaption')];
      const own = captions.filter((c) => c.closest('figure') === fig).at(-1) || captions.at(-1);
      const caption = text(own);
      const label = /^(?:Figure|Fig\.?)\s*[A-Z]?\.?\d+/i.exec(caption)?.[0] || '';
      figures.push({ label, caption: caption.slice(label.length).replace(/^\s*[:.|]\s*/, ''), images });
    }
    return {
      title: text(doc.querySelector('.ltx_title_document')),
      abstract: text(doc.querySelector('.ltx_abstract')),
      figures,
    };
  }

  globalThis.DPFigures = {
    load(id) {
      if (!cache.has(id)) {
        const job = fetchFigures(id);
        job.catch(() => cache.delete(id));  // try again next time
        cache.set(id, job);
      }
      return cache.get(id);
    },
  };
})();
