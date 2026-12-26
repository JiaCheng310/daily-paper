'use strict';

/* The text of the reference a citation link in a PDF points to.
   DPReferences.find(doc, href) -> {text, arxiv} or null. LaTeX names these targets "cite.<key>". */
(() => {
  const cache = new WeakMap();  // PDF document -> {dests, pages}

  // PDF.js writes the target's name into the link with escape().
  const targetName = (href) => { const name = unescape(href.slice(1)); return name.startsWith('cite.') ? name : null; };

  // The first piece of text of the entry whose anchor is at (x, y); the anchor sits above its first line.
  function startOf(items, [x, y]) {
    let best = -1;
    items.forEach((it, i) => {
      if (!it.str?.trim()) return;
      const [left, base] = it.transform.slice(4);
      if (base > y - 2 || base < y - 26 || left < x - 40 || left > x + 40) return;
      const b = best < 0 ? null : items[best].transform;
      if (!b || base > b[5] + 2 || (base > b[5] - 2 && left < b[4])) best = i;
    });
    return best;
  }

  async function loadPage(doc, dests, ref) {
    const page = await doc.getPage(await doc.getPageIndex(ref) + 1);
    const items = (await page.getTextContent()).items.filter((it) => it.transform);
    const starts = new Map();
    for (const [name, d] of dests) if (d[0]?.num === ref.num) starts.set(name, startOf(items, [d[2] ?? 0, d[3] ?? 0]));
    return { items, starts };
  }

  function entryText(items, from, to) {
    let text = '';
    let last = null;
    for (const it of items.slice(from, to)) {
      const base = it.transform[5];
      // Without a next entry on the page, a gap ends this one (page number, appendix heading).
      if (to === undefined && last !== null && it.str.trim() && Math.abs(last - base) > 2.2 * (it.height || 10)) break;
      text += it.str + (it.hasEOL ? '\n' : '');
      if (it.str.trim()) last = base;
      if (text.length > 4000) break;
    }
    return text.replace(/([a-z])-\n([a-z])/g, '$1$2').replace(/\s+/g, ' ').trim();
  }

  // A list of 80 authors would push the title out of the card.
  function shortenAuthors(text) {
    const parts = text.split(', ');
    const name = /^(?:\[[^\]]+\] )?\p{Lu}(?:\.|[\p{L}'’-]*)(?: (?:\p{L}\.|[\p{L}'’-]+)){0,4}$/u;
    const n = parts.findIndex((p) => !name.test(p));
    return n > 8 ? `${parts.slice(0, 3).join(', ')}, … ${parts.slice(n).join(', ')}` : text;
  }

  // The number may be split at a line end ("2608.203 18"). It has five digits after the dot since 2015.
  function arxivId(text) {
    const m = /(?:arxiv(?:\.org\/(?:abs|pdf)\/|[:.\s]*)|abs\/)(\d{4})\. ?(\d(?: ?\d){3,4})/i.exec(text);
    if (!m) return null;
    const digits = m[2].replace(/ /g, '').slice(0, m[1] >= '1501' ? 5 : 4);
    return m[1] >= '1501' && digits.length < 5 ? null : `${m[1]}.${digits}`;
  }

  async function find(doc, href) {
    const name = targetName(href);
    if (!name) return null;
    if (!cache.has(doc)) {
      const all = await doc.getDestinations();
      const dests = new Map((all instanceof Map ? [...all] : Object.entries(all)).filter(([k, d]) => k.startsWith('cite.') && d));
      cache.set(doc, { dests, pages: new Map() });
    }
    const { dests, pages } = cache.get(doc);
    const ref = dests.get(name)?.[0];
    if (!ref) return null;
    if (!pages.has(ref.num)) pages.set(ref.num, loadPage(doc, dests, ref));
    const { items, starts } = await pages.get(ref.num);
    const from = starts.get(name);
    if (!(from >= 0)) return null;
    const next = [...starts.values()].filter((i) => i > from);
    const text = shortenAuthors(entryText(items, from, next.length ? Math.min(...next) : undefined));
    if (text.length < 15) return null;
    return { text, arxiv: arxivId(text) };
  }

  globalThis.DPReferences = { find };
})();
