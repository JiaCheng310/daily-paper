'use strict';

/* The reading page: PDF on the left (PDF.js's own viewer: selectable text, working links, search,
   zoom, contents), and a side panel with the overview, the figures and your notes.
   app.js opens it with DPReader.open(paper) and gives it the site's helpers through setup(). */
(() => {
  // arXiv serves PDFs with Access-Control-Allow-Origin: *.
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/';
  const $ = (sel, el = document) => el.querySelector(sel);
  const ICON = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    back: ICON('<path d="M15 5l-7 7 7 7"/>'),
    toc: ICON('<path d="M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h11"/>'),
    find: ICON('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>'),
    side: ICON('<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M14.5 5v14"/>'),
    fit: ICON('<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>'),
    invert: ICON('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'),
    out: ICON('<path d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5"/>'),
    up: ICON('<path d="M6 15l6-6 6 6"/>'),
    down: ICON('<path d="M6 9l6 6 6-6"/>'),
    close: ICON('<path d="M6 6l12 12M18 6L6 18"/>'),
  };

  let app = null;     // helpers from app.js
  let paper = null;
  let session = null; // the open document: {id, abort, viewer, doc, ...}
  let lib = null;
  let findTimer = null;
  let notesTimer = null;
  let citeTimer = null;
  const root = () => $('#reader');
  const narrow = () => root().clientWidth < 900;

  function loadLib() {
    lib ??= (async () => {
      if (!$('#pdfjs-css')) {
        const link = document.createElement('link');
        link.id = 'pdfjs-css';
        link.rel = 'stylesheet';
        link.href = `${PDFJS}web/pdf_viewer.css`;
        document.head.prepend(link);  // before style.css, which adjusts it
      }
      const core = await import(`${PDFJS}build/pdf.min.mjs`);
      core.GlobalWorkerOptions.workerSrc = `${PDFJS}build/pdf.worker.min.mjs`;
      globalThis.pdfjsLib = core;  // the viewer module reads it from here
      return { core, ui: await import(`${PDFJS}web/pdf_viewer.mjs`) };
    })();
    lib.catch(() => { lib = null; });  // try the CDN again next time
    return lib;
  }

  // Fetch the PDF code while the pointer is still on its way to the title.
  function warm() {
    if (lib) return;
    for (const [rel, href] of [['preconnect', 'https://arxiv.org'], ['modulepreload', `${PDFJS}build/pdf.worker.min.mjs`]]) {
      const link = document.createElement('link');
      Object.assign(link, { rel, href, crossOrigin: 'anonymous' });
      document.head.append(link);
    }
    loadLib();
  }

  // ---------- frame ----------
  function frameHtml() {
    const { t, esc, store } = app;
    const id = esc(paper.id);
    const btn = (act, icon, key, extra = '') => `<button type="button" class="r-btn" data-r="${act}" title="${esc(t(key))}" aria-label="${esc(t(key))}" ${extra}>${ICONS[icon]}</button>`;
    // The bar is a li.paper with .paper-title and .paper-actions like the cards in the list, because
    // the Daily Paper Sidecar extension adds its AI chat button to exactly that.
    return `
<ul class="r-top"><li class="paper r-bar" data-id="${id}">
  <button type="button" class="r-btn r-back" data-r="back" title="${esc(t('back'))}">${ICONS.back}<span>${esc(t('back'))}</span></button>
  <h1 class="paper-title">${esc(paper.title)}</h1>
  <div class="paper-actions">
    <a class="act r-wide" href="https://arxiv.org/abs/${id}" target="_blank" rel="noopener">arXiv</a>
    <a class="act r-wide" href="https://www.alphaxiv.org/abs/${id}" target="_blank" rel="noopener">alphaXiv</a>
    <button type="button" class="star" data-act="star" data-r="star"></button>
  </div>
</li></ul>
<div class="r-tools" role="toolbar">
  <div class="r-group">
    ${btn('toc', 'toc', 'toc', 'aria-expanded="false" disabled')}
    <span class="r-pages"><input id="r-page" inputmode="numeric" value="1" aria-label="${esc(t('page'))}"> / <span id="r-total">–</span></span>
  </div>
  <div class="r-group">
    <button type="button" class="r-btn" data-r="out" title="${esc(t('zoomOut'))}" aria-label="${esc(t('zoomOut'))}">−</button>
    <span id="r-zoom" class="r-zoom">–</span>
    <button type="button" class="r-btn" data-r="in" title="${esc(t('zoomIn'))}" aria-label="${esc(t('zoomIn'))}">+</button>
    ${btn('fit', 'fit', 'fitWidth')}
  </div>
  <div class="r-group">
    ${btn('find', 'find', 'findIn', 'aria-expanded="false"')}
    ${btn('invert', 'invert', 'darkPages', `aria-pressed="${store.get('dp-dark-pages', false)}"`)}
    <a class="r-btn" href="https://arxiv.org/pdf/${id}" target="_blank" rel="noopener" title="${esc(t('openNew'))}" aria-label="${esc(t('openNew'))}">${ICONS.out}</a>
    ${btn('side', 'side', 'sidePanel', 'aria-expanded="false"')}
  </div>
  <form class="r-find" hidden>
    <input id="r-query" type="search" autocomplete="off" placeholder="${esc(t('findIn'))}" aria-label="${esc(t('findIn'))}">
    <span id="r-matches" class="muted" role="status"></span>
    ${btn('find-prev', 'up', 'prevMatch')}${btn('find-next', 'down', 'nextMatch')}${btn('find-close', 'close', 'close')}
  </form>
</div>
<div class="r-body">
  <nav class="r-toc" aria-label="${esc(t('toc'))}" hidden></nav>
  <div class="r-doc">
    <div class="r-scroll" tabindex="0"><div class="pdfViewer"></div></div>
    <div class="r-progress" role="status">${esc(t('loading'))}</div>
    <button type="button" class="r-return btn" data-r="return" hidden>↩ ${esc(t('returnTo'))}</button>
    <div class="r-cite" hidden></div>
    <div class="r-select" hidden>
      <button type="button" data-r="copy-text">${esc(t('copyTitle'))}</button>
      <button type="button" data-r="quote">${esc(t('toNotes'))}</button>
    </div>
  </div>
  <aside class="r-side" hidden>
    <div class="r-tabs" role="tablist">
      ${['overview', 'figures', 'notes'].map((k) => `<button type="button" role="tab" data-tab="${k}" aria-selected="false">${esc(t(`tab_${k}`))}</button>`).join('')}
      <button type="button" class="r-btn" data-r="side" title="${esc(t('close'))}" aria-label="${esc(t('close'))}">${ICONS.close}</button>
    </div>
    <div class="r-tab" data-pane="overview" role="tabpanel"></div>
    <div class="r-tab" data-pane="figures" role="tabpanel" hidden></div>
    <div class="r-tab r-notes" data-pane="notes" role="tabpanel" hidden></div>
  </aside>
</div>`;
  }

  function open(next) {
    close();
    paper = next;
    const el = root();
    el.innerHTML = frameHtml();
    el.hidden = false;
    document.body.classList.add('reading');
    el.classList.toggle('dark-pages', app.store.get('dp-dark-pages', false));
    syncStar();
    app.renderMath($('.paper-title', el));
    setTab(app.store.get('dp-reader-tab', 'overview'));
    toggleSide(!narrow() && app.store.get('dp-reader-side', false), false);
    renderOverview();
    renderNotes();
    openDocument(paper.id);
    loadFigures(paper.id);
  }

  function close() {
    if (!paper) return;
    saveNotes();
    savePosition();
    clearTimeout(findTimer);
    clearTimeout(citeTimer);
    session?.abort.abort();
    session?.viewer?.setDocument(null);
    session?.task?.destroy();
    session = null;
    paper = null;
    root().hidden = true;
    root().innerHTML = '';
    document.body.classList.remove('reading');
  }

  // ---------- document ----------
  async function openDocument(id) {
    const s = session = { id, abort: new AbortController() };
    const box = $('.r-scroll', root());
    const progress = $('.r-progress', root());
    try {
      const { core, ui } = await loadLib();
      if (session !== s) return;
      const eventBus = new ui.EventBus();
      const linkService = new ui.PDFLinkService({ eventBus, externalLinkTarget: ui.LinkTarget.BLANK, externalLinkRel: 'noopener' });
      const findController = new ui.PDFFindController({ eventBus, linkService });
      const viewer = new ui.PDFViewer({
        container: box, eventBus, linkService, findController,
        annotationMode: core.AnnotationMode.ENABLE, removePageBorders: narrow(), abortSignal: s.abort.signal,
      });
      linkService.setViewer(viewer);
      Object.assign(s, { eventBus, viewer, linkService });
      eventBus.on('pagesinit', () => {
        if (session !== s) return;
        const zoom = app.store.get('dp-zoom', 'auto');  // page width, at most 125 %
        viewer.currentScaleValue = narrow() ? 'page-width' : String(zoom);
        const page = app.store.get('dp-positions', {})[id]?.page;
        if (page > 1 && page <= viewer.pagesCount) viewer.currentPageNumber = page;
        progress.hidden = true;
      });
      eventBus.on('pagechanging', ({ pageNumber }) => {
        if (session !== s) return;
        const input = $('#r-page');
        if (document.activeElement !== input) input.value = pageNumber;
        s.page = pageNumber;
        clearTimeout(s.posTimer);
        s.posTimer = setTimeout(savePosition, 800);
      });
      eventBus.on('scalechanging', ({ scale }) => { if (session === s) $('#r-zoom').textContent = `${Math.round(scale * 100)}%`; });
      const matches = ({ matchesCount }) => {
        if (session === s) $('#r-matches').textContent = $('#r-query').value ? `${matchesCount.current || 0} / ${matchesCount.total || 0}` : '';
      };
      eventBus.on('updatefindmatchescount', matches);
      eventBus.on('updatefindcontrolstate', matches);

      s.task = core.getDocument({
        url: `https://arxiv.org/pdf/${id}`,
        cMapUrl: `${PDFJS}cmaps/`,
        standardFontDataUrl: `${PDFJS}standard_fonts/`,
        wasmUrl: `${PDFJS}wasm/`,
        iccUrl: `${PDFJS}iccs/`,
      });
      s.task.onProgress = ({ loaded, total }) => {
        if (session === s && total) progress.textContent = `${app.t('loading')} ${Math.min(100, Math.round(100 * loaded / total))}%`;
      };
      s.doc = await s.task.promise;
      if (session !== s) return;
      viewer.setDocument(s.doc);
      linkService.setDocument(s.doc, null);
      $('#r-total').textContent = s.doc.numPages;
      watchWidth(s, box);
      renderToc(s);
    } catch (e) {
      if (session !== s) return;
      progress.hidden = false;
      progress.innerHTML = `${app.esc(app.t('pdfFail'))} <a class="link" href="https://arxiv.org/pdf/${app.esc(id)}" target="_blank" rel="noopener">${app.esc(app.t('openNew'))}</a>`;
    }
  }

  // "Fit width" follows the panel, the window and the Sidecar extension's panel.
  function watchWidth(s, box) {
    let width = box.clientWidth;
    let timer = null;
    const ro = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (session === s && s.viewer.pagesCount && ['auto', 'page-width'].includes(s.viewer.currentScaleValue)) s.viewer.currentScaleValue = s.viewer.currentScaleValue;
      }, 80);
    });
    ro.observe(box);
    s.abort.signal.addEventListener('abort', () => ro.disconnect());
  }

  function savePosition() {
    if (!session?.page) return;
    const all = app.store.get('dp-positions', {});
    all[session.id] = { page: session.page, t: Date.now() };
    const keep = Object.entries(all).sort((a, b) => b[1].t - a[1].t).slice(0, 200);
    app.store.set('dp-positions', Object.fromEntries(keep));
  }

  async function renderToc(s) {
    const items = await s.doc.getOutline().catch(() => null);
    if (session !== s || !items?.length) return;
    s.toc = [];
    const list = (nodes, depth) => `<ul>${nodes.map((node) => {
      const n = s.toc.push(node.dest) - 1;
      return `<li><button type="button" data-toc="${n}">${app.esc(node.title)}</button>${node.items?.length && depth < 2 ? list(node.items, depth + 1) : ''}</li>`;
    }).join('')}</ul>`;
    $('.r-toc', root()).innerHTML = list(items, 0);
    $('[data-r="toc"]', root()).disabled = false;
  }

  function zoom(steps, options = {}) {
    if (!session?.viewer?.pagesCount) return;
    session.viewer.updateScale({ steps, ...options });
    app.store.set('dp-zoom', session.viewer.currentScale);
  }

  // Before a jump (a citation, a section, a figure) remember the place, to offer the way back.
  function rememberPlace() {
    const box = $('.r-scroll', root());
    session.returnTo = { top: box.scrollTop / box.scrollHeight };
    $('.r-return', root()).hidden = false;
  }

  function goBackInDoc() {
    const box = $('.r-scroll', root());
    if (session?.returnTo) box.scrollTop = session.returnTo.top * box.scrollHeight;
    $('.r-return', root()).hidden = true;
  }

  // ---------- citations ----------
  // Resting the pointer on a citation, or tapping it, shows the reference without leaving the page.
  function showCitation(link, tapped = false) {
    clearTimeout(citeTimer);
    citeTimer = setTimeout(async () => {
      const s = session;
      const ref = await globalThis.DPReferences.find(s.doc, link.getAttribute('href')).catch(() => null);
      if (session !== s) return;
      if (!ref && tapped) { rememberPlace(); link.onclick?.(); }
      if (!ref || (!tapped && !link.matches(':hover'))) return;
      const { t, esc } = app;
      const card = $('.r-cite', root());
      const query = ref.text.replace(/^\[[^\]]*\]\s*/, '').slice(0, 250);
      card.innerHTML = `<p>${esc(ref.text)}</p><div>${ref.arxiv ? `<a class="link" href="${esc(app.paperUrl(ref.arxiv))}" data-open="${esc(ref.arxiv)}">${esc(t('readHere'))}</a>` : ''}<a class="link" href="https://scholar.google.com/scholar?q=${encodeURIComponent(query)}" target="_blank" rel="noopener">Google Scholar ↗</a>${tapped ? `<button type="button" class="link" data-r="to-ref">${esc(t('toRef'))}</button>` : ''}</div>`;
      s.toRef = link;
      card.hidden = false;
      const box = $('.r-doc', root()).getBoundingClientRect();
      const at = link.getBoundingClientRect();
      const left = at.left + at.width / 2 - box.left - card.offsetWidth / 2;
      const above = at.top - box.top - card.offsetHeight - 6;
      card.style.left = `${Math.max(8, Math.min(left, box.width - card.offsetWidth - 8))}px`;
      card.style.top = `${above > 4 ? above : at.bottom - box.top + 6}px`;
    }, tapped ? 0 : 180);
  }

  function hideCitation(delay = 0) {
    clearTimeout(citeTimer);
    citeTimer = setTimeout(() => { const card = $('.r-cite', root()); if (card) card.hidden = true; }, delay);
  }

  // ---------- find ----------
  function openFind() {
    $('.r-find', root()).hidden = false;
    $('[data-r="find"]', root()).setAttribute('aria-expanded', 'true');
    const input = $('#r-query');
    input.focus();
    input.select();
  }

  function closeFind() {
    const form = $('.r-find', root());
    if (form.hidden) return false;
    form.hidden = true;
    $('[data-r="find"]', root()).setAttribute('aria-expanded', 'false');
    session?.eventBus?.dispatch('findbarclose', { source: root() });
    $('.r-scroll', root()).focus();
    return true;
  }

  function find(type = '', backwards = false) {
    session?.eventBus?.dispatch('find', {
      source: root(), type, query: $('#r-query').value, caseSensitive: false, entireWord: false,
      highlightAll: true, findPrevious: backwards, matchDiacritics: false,
    });
  }

  // ---------- side panel ----------
  function toggleSide(show, remember = true) {
    const side = $('.r-side', root());
    side.hidden = !show;
    $('.r-tools [data-r="side"]', root()).setAttribute('aria-expanded', String(show));
    if (remember && !narrow()) app.store.set('dp-reader-side', show);
  }

  function setTab(name) {
    for (const b of root().querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
    for (const p of root().querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== name;
    if (name !== 'notes') app.store.set('dp-reader-tab', name);
  }

  function renderOverview() {
    const { t, esc } = app;
    const p = paper;
    const pane = $('[data-pane="overview"]', root());
    const summary = app.summaryText(p);
    const related = app.related(p);
    const links = [
      ['arXiv', `https://arxiv.org/abs/${p.id}`], ['HTML', `https://arxiv.org/html/${p.id}`],
      ['alphaXiv', `https://www.alphaxiv.org/abs/${p.id}`],
      p.hf_upvotes ? ['Hugging Face', `https://huggingface.co/papers/${p.id}`] : null,
      p.code_url ? ['Code', p.code_url] : null,
    ].filter(Boolean);
    pane.innerHTML = `
<h2 class="r-title">${esc(p.title)}</h2>
${p.orgs?.length ? `<div class="paper-sub">${p.orgs.map(app.orgChip).join('')}</div>` : ''}
${p.authors?.length ? `<p class="r-authors">${p.authors.map(esc).join(', ')}</p>` : ''}
<p class="r-meta">${[(p.published || '').slice(0, 10), p.primary, ...(p.tags || [])].filter(Boolean).map(esc).join(' · ')}</p>
<p class="r-links">${links.map(([name, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>`).join('')}<button type="button" data-r="bibtex">BibTeX</button></p>
${summary ? `<h3>${esc(t('oneLine'))}</h3><p class="r-summary">${esc(summary)}</p>` : ''}
${p.abstract ? `<h3>${esc(t('abstract'))}</h3><p>${esc(p.abstract)}</p>` : ''}
${related.length ? `<h3>${esc(t('relatedPapers'))}</h3><ul class="r-related">${related.map((r) => `<li><a href="${esc(app.paperUrl(r.id))}" data-open="${esc(r.id)}">${app.thumbUsable(r) ? `<img src="${esc(r.thumb)}" alt="" loading="lazy">` : ''}<span>${esc(r.title)}</span></a></li>`).join('')}</ul>` : ''}`;
    app.renderMath(pane);
  }

  async function loadFigures(id) {
    const pane = $('[data-pane="figures"]', root());
    const { t, esc } = app;
    pane.innerHTML = `<p class="muted">${esc(t('loading'))}</p>`;
    let info = null;
    try { info = await globalThis.DPFigures.load(id); } catch (e) { /* arXiv's 404 has no CORS header, so it looks like a network error */ }
    if (paper?.id !== id) return;
    if (info && paper.stub) {  // opened from a link to a paper that is not in the lists
      paper = { ...paper, title: info.title || paper.title, abstract: info.abstract };
      $('.r-bar .paper-title', root()).textContent = paper.title;
      app.renderMath($('.r-bar .paper-title', root()));
      app.titleChanged(paper);
      renderOverview();
    }
    const figures = info?.figures || [];
    if (!figures.length) {
      pane.innerHTML = `<p class="muted">${esc(t('noFigures'))}</p>`;
      return;
    }
    pane.innerHTML = figures.map((f, i) => `
<figure class="r-figure">
  <div class="r-images${f.images.length > 1 ? ' many' : ''}">${f.images.map((src, k) => `<button type="button" data-figure="${i}" data-image="${k}" title="${esc(t('preview'))}"><img src="${esc(src)}" alt="${esc(f.label)}" loading="lazy" decoding="async"></button>`).join('')}</div>
  <figcaption>${f.label ? `<button type="button" class="r-label" data-goto="${esc(f.label)}" title="${esc(t('showInPdf'))}">${esc(f.label)}</button> ` : ''}${esc(f.caption)}</figcaption>
</figure>`).join('');
    app.renderMath(pane);
  }

  // The page of a figure is the first one with a line that starts with its label: "Figure 3:" or
  // "Figure 3 Overview", but not "Figure 3 shows".
  async function gotoFigure(label) {
    const s = session;
    if (!s?.doc) return;
    const num = /[A-Z]?\.?\d+$/i.exec(label)[0].replace(/\./g, '\\.');
    const name = `\\s*(?:Fig(?:ure|\\.)?|FIG(?:URE|\\.)?)\\s*${num}\\s*`;
    const line = new RegExp(`(?:^|\\n)${name}[:.|A-Z(]`);
    const piece = new RegExp(`(?:^|\\n)${name}[A-Z]`);  // a bold label after text of the figure itself
    for (let n = 1; n <= s.doc.numPages; n++) {
      const content = await (await s.doc.getPage(n)).getTextContent();
      if (session !== s) return;
      const { items } = content;
      if (line.test(items.map((x) => (x.str ?? '') + (x.hasEOL ? '\n' : '')).join('')) || piece.test(items.map((x) => x.str ?? '').join('\n'))) {
        rememberPlace();
        if (narrow()) toggleSide(false);
        s.viewer.currentPageNumber = n;
        return;
      }
    }
    app.toast(app.t('figureNotFound'));
  }

  // ---------- notes ----------
  function renderNotes() {
    const { t, esc, store } = app;
    $('[data-pane="notes"]', root()).innerHTML = `
<textarea id="r-note" placeholder="${esc(t('notesHint'))}" spellcheck="false"></textarea>
<div class="bar-actions"><button type="button" class="btn" data-r="copy-notes">${esc(t('exportMd'))}</button><span class="muted">${esc(t('notesLocal'))}</span></div>`;
    $('#r-note').value = store.get('dp-notes', {})[paper.id] || '';
  }

  function saveNotes() {
    clearTimeout(notesTimer);
    const area = $('#r-note');
    if (!paper || !area) return;
    const all = app.store.get('dp-notes', {});
    if (area.value.trim()) all[paper.id] = area.value;
    else if (paper.id in all) delete all[paper.id];
    else return;
    app.store.set('dp-notes', all);
  }

  // ---------- text selection ----------
  function selectedText() {
    const sel = getSelection();
    const node = sel?.anchorNode;
    const page = (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.r-scroll .page');
    if (!page || sel.isCollapsed) return null;
    // Join the PDF's lines, and words split at a line end ("manip-\nulation").
    const text = sel.toString().replace(/([a-z])-\n([a-z])/g, '$1$2').replace(/\s*\n\s*/g, ' ').trim();
    return text ? { text, page: Number(page.dataset.pageNumber), rect: sel.getRangeAt(0).getBoundingClientRect() } : null;
  }

  function showSelectionMenu() {
    const menu = $('.r-select', root());
    if (!menu) return;
    const sel = selectedText();
    menu.hidden = !sel;
    if (!sel) return;
    const box = $('.r-doc', root()).getBoundingClientRect();
    const left = Math.min(Math.max(sel.rect.left + sel.rect.width / 2 - box.left, 80), box.width - 80);
    const above = sel.rect.top - box.top - 42;
    menu.style.left = `${left}px`;
    menu.style.top = `${above > 4 ? above : Math.min(sel.rect.bottom - box.top + 8, box.height - 44)}px`;
  }

  async function onSelectionAction(act) {
    const sel = selectedText();
    if (!sel) return;
    if (act === 'copy-text') {
      try { await app.copyText(sel.text); app.toast(app.t('copied')); } catch (e) { app.toast(app.t('copyFail')); }
    } else {
      const area = $('#r-note');
      area.value = `${area.value.trimEnd()}${area.value.trim() ? '\n\n' : ''}> ${sel.text} (p. ${sel.page})\n\n`;
      saveNotes();
      setTab('notes');
      toggleSide(true, false);
      area.focus();
      area.scrollTop = area.scrollHeight;
    }
    getSelection().removeAllRanges();
    $('.r-select', root()).hidden = true;
  }

  // ---------- events ----------
  function syncStar() {
    if (!paper) return;
    const btn = $('.r-bar [data-r="star"]', root());
    const on = app.isStarred(paper.id);
    btn.innerHTML = app.starSvg;
    btn.setAttribute('aria-pressed', String(on));
    btn.title = app.t(on ? 'unstar' : 'star');
  }

  function bibtex() {
    const year = (paper.published || '').slice(0, 4) || `20${paper.id.slice(0, 2)}`;
    const last = (paper.authors?.[0] || 'arxiv').split(' ').at(-1).toLowerCase().replace(/[^a-z]/g, '');
    const word = (paper.title.toLowerCase().match(/[a-z0-9]{3,}/g) || ['paper'])[0];
    return `@misc{${last}${year}${word},
  title = {${paper.title}},
  author = {${(paper.authors || []).join(' and ')}},
  year = {${year}},
  eprint = {${paper.id}},
  archivePrefix = {arXiv},
  primaryClass = {${paper.primary || ''}},
  url = {https://arxiv.org/abs/${paper.id}}
}`;
  }

  async function onAction(act) {
    const copy = async (text) => {
      try { await app.copyText(text); app.toast(app.t('copied')); } catch (e) { app.toast(app.t('copyFail')); }
    };
    switch (act) {
      case 'back': app.back(); break;
      case 'star': app.toggleStar(paper); syncStar(); break;
      case 'in': zoom(1); break;
      case 'out': zoom(-1); break;
      case 'fit':
        if (session?.viewer?.pagesCount) session.viewer.currentScaleValue = 'page-width';
        app.store.set('dp-zoom', 'page-width');
        break;
      case 'find': if ($('.r-find', root()).hidden) openFind(); else closeFind(); break;
      case 'find-next': find('again'); break;
      case 'find-prev': find('again', true); break;
      case 'find-close': closeFind(); break;
      case 'toc': {
        const toc = $('.r-toc', root());
        toc.hidden = !toc.hidden;
        $('[data-r="toc"]', root()).setAttribute('aria-expanded', String(!toc.hidden));
        break;
      }
      case 'invert': {
        const on = root().classList.toggle('dark-pages');
        $('[data-r="invert"]', root()).setAttribute('aria-pressed', String(on));
        app.store.set('dp-dark-pages', on);
        break;
      }
      case 'side': toggleSide($('.r-side', root()).hidden); break;
      case 'return': goBackInDoc(); break;
      case 'to-ref': rememberPlace(); hideCitation(); session.toRef.onclick?.(); break;
      case 'copy-text': case 'quote': onSelectionAction(act); break;
      case 'copy-notes': copy(`## [${paper.title}](https://arxiv.org/abs/${paper.id})\n\n${$('#r-note').value.trim()}\n`); break;
      case 'bibtex': copy(bibtex()); break;
      default: break;
    }
  }

  // Two fingers zoom the pages, not the whole site; a double tap zooms in there and back out.
  function bindTouchZoom(el) {
    let last = 0;  // distance of the two fingers
    let tap = null;
    const ready = (ev) => ev.target.closest('.r-scroll') && session?.viewer?.pagesCount;
    const gap = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    el.addEventListener('touchstart', (ev) => {
      last = ev.touches.length === 2 && ready(ev) ? gap(ev.touches) : 0;
      if (ev.touches.length !== 1) tap = null;
    }, { passive: true });
    el.addEventListener('touchmove', (ev) => {
      if (!last || ev.touches.length !== 2) return;
      ev.preventDefault();
      const now = gap(ev.touches);
      if (Math.abs(now / last - 1) < 0.03) return;  // PDF.js rounds the scale; smaller steps would get lost
      const [a, b] = ev.touches;
      session.viewer.updateScale({ scaleFactor: now / last, drawingDelay: 300, origin: [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2] });
      last = now;
    }, { passive: false });
    el.addEventListener('touchend', (ev) => {
      last = 0;
      const [at] = ev.changedTouches;
      if (ev.touches.length || !ready(ev) || ev.target.closest('a')) { tap = null; return; }
      if (tap && ev.timeStamp - tap.t < 320 && Math.hypot(at.clientX - tap.x, at.clientY - tap.y) < 30) {
        ev.preventDefault();
        const { viewer } = session;
        if (viewer.currentScaleValue === 'page-width') viewer.updateScale({ scaleFactor: 1.9, origin: [at.clientX, at.clientY] });
        else viewer.currentScaleValue = 'page-width';
        tap = null;
      } else tap = { t: ev.timeStamp, x: at.clientX, y: at.clientY };
    });
  }

  function setup(helpers) {
    app = helpers;
    const el = root();
    el.addEventListener('click', async (ev) => {
      const at = (sel) => ev.target.closest(sel);
      let hit;
      if ((hit = at('[data-r]'))) { onAction(hit.dataset.r); return; }
      if ((hit = at('[data-tab]'))) { setTab(hit.dataset.tab); return; }
      if ((hit = at('[data-toc]'))) {
        rememberPlace();
        session.linkService.goToDestination(session.toc[hit.dataset.toc]);
        if (narrow()) onAction('toc');
        return;
      }
      if ((hit = at('[data-goto]'))) { gotoFigure(hit.dataset.goto); return; }
      if ((hit = at('[data-figure]'))) {
        const { figures } = await globalThis.DPFigures.load(paper.id);
        const flat = figures.flatMap((f, i) => f.images.map((src, k) => ({ src, label: f.label, caption: f.caption, i, k })));
        app.openLightbox(flat, flat.findIndex((x) => x.i === Number(hit.dataset.figure) && x.k === Number(hit.dataset.image)));
        return;
      }
      if ((hit = at('[data-open]')) && !(ev.metaKey || ev.ctrlKey || ev.shiftKey)) {
        ev.preventDefault();
        app.openPaper(hit.dataset.open);
      }
    });
    el.addEventListener('pointerover', (ev) => {
      if (ev.pointerType !== 'mouse' || !session?.doc) return;
      const link = ev.target.closest('.annotationLayer a[href^="#"]');
      if (link) showCitation(link);
      else if (ev.target.closest('.r-cite')) clearTimeout(citeTimer);
      else if (!$('.r-cite', el).hidden) hideCitation(300);  // time to reach the card
      else clearTimeout(citeTimer);
    });
    // Capture: PDF.js handles the click on its links itself.
    let touched = false;
    el.addEventListener('pointerdown', (ev) => { touched = ev.pointerType === 'touch'; }, true);
    el.addEventListener('click', (ev) => {
      const link = ev.target.closest('.annotationLayer a[href^="#"], .annotationLayer .internalLink');
      if (link && touched && link.getAttribute('href')?.startsWith('#cite.')) {
        ev.preventDefault();
        ev.stopPropagation();
        showCitation(link, true);
      } else if (link) { rememberPlace(); hideCitation(); } else if (touched && !ev.target.closest('.r-cite')) hideCitation();
    }, true);
    bindTouchZoom(el);
    el.addEventListener('input', (ev) => {
      if (ev.target.id === 'r-query') { clearTimeout(findTimer); findTimer = setTimeout(() => find(), 200); }
      if (ev.target.id === 'r-note') { clearTimeout(notesTimer); notesTimer = setTimeout(saveNotes, 400); }
    });
    el.addEventListener('submit', (ev) => ev.preventDefault());
    el.addEventListener('change', (ev) => {
      if (ev.target.id !== 'r-page' || !session?.viewer) return;
      const n = Number(ev.target.value);
      if (Number.isInteger(n) && n >= 1 && n <= session.viewer.pagesCount) session.viewer.currentPageNumber = n;
      else ev.target.value = session.page || 1;
    });
    el.addEventListener('keydown', (ev) => {
      if (ev.target.id === 'r-query' && ev.key === 'Enter') { ev.preventDefault(); find('again', ev.shiftKey); }
      if (ev.target.id === 'r-page' && ev.key === 'Enter') ev.target.blur();
    });
    el.addEventListener('wheel', (ev) => {  // pinch on a trackpad, or Ctrl + wheel
      if (!ev.ctrlKey || !ev.target.closest('.r-scroll') || !session?.viewer?.pagesCount) return;
      ev.preventDefault();
      session.viewer.updateScale({ scaleFactor: Math.exp(-ev.deltaY / 100), drawingDelay: 300, origin: [ev.clientX, ev.clientY] });
      app.store.set('dp-zoom', session.viewer.currentScale);
    }, { passive: false });
    document.addEventListener('keydown', (ev) => {
      if (!paper) return;
      if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'f') { ev.preventDefault(); openFind(); }
      if (ev.key === 'Escape' && $('#lightbox').hidden) closeFind();
    });
    let selTimer = null;
    document.addEventListener('selectionchange', () => {
      if (!paper) return;
      clearTimeout(selTimer);
      selTimer = setTimeout(showSelectionMenu, 250);
    });
    el.addEventListener('scroll', () => { const m = $('.r-select', el); if (m) m.hidden = true; if (paper) hideCitation(); }, true);
    window.addEventListener('pagehide', () => { if (paper) { saveNotes(); savePosition(); } });
  }

  globalThis.DPReader = { setup, open, close, warm, current: () => paper };
})();
