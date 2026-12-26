'use strict';

(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) {
        return fallback;
      }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
    },
  };

  const I18N = {
    zh: {
      skip: '跳到论文列表',
      total: (shown, all) => (shown === all ? `共 ${all} 篇` : `显示 ${shown} / ${all} 篇`),
      showRest: (n) => `显示其余 ${n} 篇`, views: (n) => `${n} 次阅读`,
      sortDiscover: '推荐', discoverHint: (n) => (n ? '按热度、你的星标和阅读记录排序，同类论文错开' : '按热度排序，同类论文错开；星标或阅读几篇后会按兴趣调整'), copyTitle: '复制', related: '相关', abstract: '原文摘要',
      sortHot: '按热度', sortOriginal: '原始顺序', sortHf: '按 HF 点赞',
      popular: (n) => `热门 · 近 ${n} 天`, popularNote: '按 HF 与 alphaXiv 点赞（alphaXiv 每 10 次访问折合 1 赞）排序', heatTip: (hf, ax, v) => `HF 点赞 ${hf} · alphaXiv 点赞 ${ax} · alphaXiv 访问 ${v}`,
      prevDay: '前一天', nextDay: '后一天', theme: '切换深色 / 浅色',
      loading: '正在加载…', loadFail: '数据加载失败：',
      empty: '没有符合条件的论文。',
      openNew: '新标签打开 ↗', close: '收起', copied: '已复制到剪贴板', pdfFail: 'PDF 加载失败，请在新标签打开。',
      copyFail: '复制失败', relDone: (n) => `已按 ${n} 个标签筛选相关论文`, relNone: '这篇没有标签可用于相关推荐',
      starred: '星标', search: '搜索', settings: '设置', top: '顶部',
      include: '包含', exclude: '排除', apply: '搜索', clear: '清空', filter: '只显示匹配', allDays: (n) => `搜索全部 ${n} 天`, foundAll: (n) => `全部日期共找到 ${n} 篇`, readHere: '在这里读', toRef: '跳到参考文献',
      noStars: '还没有星标论文。点标题右边的 ☆ 收藏。', exportMd: '复制 Markdown', exportDl: '下载 .md',
      star: '星标', unstar: '取消星标', moreAuthors: (n) => `+${n} 人`,
      preview: '预览图',
      showThumbs: '显示预览图',
      read: '阅读', back: '返回', toc: '目录', page: '页码', zoomIn: '放大', zoomOut: '缩小', fitWidth: '适合宽度',
      findIn: '在论文中查找', prevMatch: '上一个', nextMatch: '下一个', darkPages: '深色页面', sidePanel: '侧栏',
      returnTo: '返回刚才的位置', toNotes: '摘到笔记', tab_overview: '概览', tab_figures: '图片', tab_notes: '笔记',
      oneLine: '一句话总结', relatedPapers: '相似论文', showInPdf: '在 PDF 中查看', figureNotFound: '没有在 PDF 中找到这张图',
      noFigures: '没有取到图片：这篇论文可能没有 arXiv HTML 版本，请在 PDF 中查看。',
      notesHint: '记点笔记。在 PDF 里选中文字，可以直接摘到这里。', notesLocal: '只保存在这个浏览器里',
      prevImage: '上一张', nextImage: '下一张', original: '原图 ↗',
      recMode: '推荐倾向', recHot: '热度优先', recBalanced: '均衡', recInterest: '兴趣优先',
      clearHistory: '清空阅读记录', historyCleared: '已清空阅读记录，星标保留',
      fitsStar: (x) => `与你星标的《${x}》相近`, fitsRead: (x) => `与你读过的《${x}》相近`, fits: '符合兴趣',
      disclaimer: '论文元数据来自 arXiv，点赞数来自 Hugging Face Daily Papers。解读由 AI 生成，可能有误，请以原文为准；论文版权归原作者所有。',
    },
    en: {
      skip: 'Skip to papers',
      total: (shown, all) => (shown === all ? `${all} papers` : `${shown} / ${all} papers`),
      showRest: (n) => `Show the other ${n}`, views: (n) => `${n} views`,
      sortDiscover: 'Discover', discoverHint: (n) => (n ? 'Popularity plus what you star and read, with similar papers spread out' : 'Popularity, with similar papers spread out; adapts once you star or read a few'), copyTitle: 'Copy', related: 'Related', abstract: 'Abstract',
      sortHot: 'By popularity', sortOriginal: 'arXiv order', sortHf: 'By HF upvotes',
      popular: (n) => `Popular · last ${n} days`, popularNote: 'Ranked by HF + alphaXiv upvotes (10 alphaXiv visits count as one)', heatTip: (hf, ax, v) => `HF upvotes ${hf} · alphaXiv upvotes ${ax} · alphaXiv visits ${v}`,
      prevDay: 'Previous day', nextDay: 'Next day', theme: 'Toggle dark / light',
      loading: 'Loading…', loadFail: 'Failed to load data: ',
      empty: 'No papers match the current filters.',
      openNew: 'Open in new tab ↗', close: 'Close', copied: 'Copied to clipboard', pdfFail: 'Could not load the PDF. Open it in a new tab.',
      copyFail: 'Copy failed', relDone: (n) => `Filtered by ${n} tag(s)`, relNone: 'No tags to find related papers',
      starred: 'Starred', search: 'Search', settings: 'Settings', top: 'Top',
      include: 'Include', exclude: 'Exclude', apply: 'Search', clear: 'Clear', filter: 'Filter', allDays: (n) => `Search all ${n} days`, foundAll: (n) => `${n} found in all days`, readHere: 'Read here', toRef: 'Go to the reference',
      noStars: 'No starred papers yet. Click ☆ next to a title.', exportMd: 'Copy Markdown', exportDl: 'Download .md',
      star: 'Star', unstar: 'Unstar', moreAuthors: (n) => `+${n} more`,
      preview: 'Preview',
      showThumbs: 'Show preview images',
      read: 'Read', back: 'Back', toc: 'Contents', page: 'Page', zoomIn: 'Zoom in', zoomOut: 'Zoom out', fitWidth: 'Fit width',
      findIn: 'Find in paper', prevMatch: 'Previous', nextMatch: 'Next', darkPages: 'Dark pages', sidePanel: 'Side panel',
      returnTo: 'Back to where you were', toNotes: 'Add to notes', tab_overview: 'Overview', tab_figures: 'Figures', tab_notes: 'Notes',
      oneLine: 'In one line', relatedPapers: 'Similar papers', showInPdf: 'Show in PDF', figureNotFound: 'This figure was not found in the PDF',
      noFigures: 'No figures loaded: arXiv may have no HTML version of this paper. See the PDF.',
      notesHint: 'Take notes. Select text in the PDF to add it here.', notesLocal: 'Saved only in this browser',
      prevImage: 'Previous', nextImage: 'Next', original: 'Original ↗',
      recMode: 'Discover order', recHot: 'Popularity first', recBalanced: 'Balanced', recInterest: 'Interests first',
      clearHistory: 'Clear reading history', historyCleared: 'Reading history cleared; stars kept',
      fitsStar: (x) => `Similar to "${x}", which you starred`, fitsRead: (x) => `Similar to "${x}", which you read`, fits: 'For you',
      disclaimer: 'Paper metadata from arXiv; upvotes from Hugging Face Daily Papers. Readings are AI-generated and may contain errors; please check the original paper. Copyright belongs to the authors.',
    },
  };

  const STAR_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
  const AUTHOR_LIMIT = 6; // names shown inline next to the organizations
  const ORG_LIMIT = 4;
  const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/i;
  const DAY_LIMIT = 30; // a day shows its top 30; the rest behind a button

  const params = new URLSearchParams(location.search);
  const state = {
    index: null,
    day: null,
    dayCache: new Map(),
    date: params.get('date'),
    cat: params.get('cat'),
    lang: store.get('dp-lang', (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'),
    sort: ['discover', 'hot', 'original', 'hf'].includes(store.get('dp-sort')) ? store.get('dp-sort') : 'discover',
    showThumbs: store.get('dp-thumbs', true),
    search: { inc: '', exc: '', logic: 'OR', filter: true, allDays: false },
    stars: store.get('dp-stars', {}),
    visited: new Set(store.get('dp-visited', [])),
    history: store.get('dp-history', {}),  // papers read: id -> {t, title, tags, text}
    recMode: store.get('dp-rec-mode', 'balanced'),
    ranking: null,
    reading: null,  // id of the paper open in the reader
    expandedAuthors: new Set(),
    scrolledToHash: false,
  };

  const t = (key, ...args) => {
    const value = (I18N[state.lang] || I18N.zh)[key];
    return typeof value === 'function' ? value(...args) : (value ?? key);
  };

  const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  // ---------- search ----------
  const keywords = (text) => text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);

  function searchTerms() {
    return { inc: keywords(state.search.inc), exc: keywords(state.search.exc) };
  }

  function matches(paper, terms) {
    const hay = `${paper.title} ${paper.abstract} ${paper.authors.join(' ')} ${(paper.orgs || []).map((o) => (typeof o === 'string' ? o : o.name)).join(' ')} ${(paper.tags || []).join(' ')} ${summaryText(paper)}`.toLowerCase();
    if (terms.exc.some((k) => hay.includes(k.toLowerCase()))) return false;
    if (!terms.inc.length) return true;
    const hit = (k) => hay.includes(k.toLowerCase());
    return state.search.logic === 'AND' ? terms.inc.every(hit) : terms.inc.some(hit);
  }

  // ---------- helpers ----------
  function summaryText(paper) {
    const s = paper.summary;
    if (!s) return '';
    return s[state.lang] || s.zh || s.en || '';
  }

  function catName(id) {
    const names = state.index?.category_names?.[id];
    if (!names) return id;
    return `${state.lang === 'zh' ? names.zh : names.en} (${id})`;
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) throw e;
    }
  }

  function renderMath(el) {
    if (typeof window.renderMathInElement !== 'function') return;
    try {
      window.renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false },
        ],
        throwOnError: false,
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
      });
    } catch (e) { /* malformed TeX in an abstract should not break the page */ }
  }

  function markVisited(id) {
    if (state.visited.has(id)) return;
    state.visited.add(id);
    store.set('dp-visited', Array.from(state.visited).slice(-3000));
    document.getElementById(id)?.classList.add('visited');
  }

  // ---------- static texts ----------
  function applyI18n() {
    document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en';
    $$('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    $$('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
    $('#lang-btn').textContent = state.lang === 'zh' ? 'EN' : '中文';
  }

  // ---------- data ----------
  async function getJson(url) {
    const early = window.dpEarly?.[url];  // started by index.html
    if (early) { delete window.dpEarly[url]; return early; }
    const resp = await fetch(url, { cache: 'no-cache' });
    if (!resp.ok) throw new Error(`${resp.status} ${url}`);
    return resp.json();
  }

  // Popular views live in the date select as "hot7" / "hot30".
  function popularPeriod(value) {
    const m = /^hot(\d+)$/.exec(value || '');
    return m && state.index?.popular?.periods?.[m[1]] ? m[1] : null;
  }

  function popularPeriods() {
    const periods = state.index?.popular?.periods || {};
    // Hide a longer period while it covers no more days than a shorter one (same list).
    let lastDays = 0;
    return Object.keys(periods).map(Number).sort((x, y) => x - y).filter((n) => {
      const p = periods[n];
      if (!p.papers.length || p.days <= lastDays) return false;
      lastDays = p.days;
      return true;
    });
  }

  async function loadIndex() {
    const popular = getJson('data/popular.json').catch(() => null);
    state.index = await getJson('data/index.json');
    state.index.popular = await popular;
    const days = state.index.days.map((d) => d.date);
    if (!days.includes(state.date) && !popularPeriods().includes(Number(popularPeriod(state.date)))) state.date = days[0];
    if (!state.index.categories.some(c => c.id === 'robotics')) {
      state.index.categories.push({ id: 'robotics', name: 'Robotics', name_zh: '机器人' });
    }
    const cats = state.index.categories.map((c) => c.id);
    if (!cats.includes(state.cat)) state.cat = state.index.default_category || cats[0];
  }

  async function loadDay() {
    $('#status').textContent = t('loading');
    $('#papers').innerHTML = '';
    try {
      const period = popularPeriod(state.date);
      if (period) {
        const popular = state.index.popular;
        state.day = { date: state.date, popular: true, papers: popular.periods[period].papers };
      } else {
        state.day = await getDay(state.date);
      }
      $('#status').textContent = '';
    } catch (e) {
      state.day = null;
      $('#status').textContent = t('loadFail') + e.message;
      return;
    }
    state.ranking = null;
    state.showAll = false;
    render();
  }

  async function getDay(date) {
    if (!state.dayCache.has(date)) state.dayCache.set(date, await getJson(`data/days/${date}.json`));
    return state.dayCache.get(date);
  }

  // The day whose file has the paper: search and related papers reach beyond the day shown.
  function dayOf(id) {
    const has = (day) => day?.papers.some((p) => p.id === id);
    if (has(state.day)) return state.date;
    return [...state.dayCache].find(([, day]) => has(day))?.[0] || state.date;
  }

  function paperUrl(id) {
    return `?${new URLSearchParams({ date: dayOf(id), cat: state.cat, pdf: id })}`;
  }

  // The paper being read goes into the address (pdf=<id>) and the page title, so an assistant
  // reading the tab (Obsidian Copilot's web tab context) knows which paper is open.
  function syncUrl() {
    const url = state.reading ? paperUrl(state.reading)
      : `?${new URLSearchParams({ date: state.date, cat: state.cat })}${location.hash}`;
    history.replaceState(history.state, '', url);
    syncTitle();
  }

  function syncTitle(paper = state.reading && findPaper(state.reading)) {
    document.title = paper ? `📄 ${paper.id} ${paper.title} · Daily Paper` : 'Daily Paper';
  }

  // ---------- header / toolbar ----------
  function renderChrome() {
    const nav = $('#cat-nav');
    nav.innerHTML = state.index.categories.map((c) => {
      const name = state.lang === 'zh' ? (c.name_zh || c.name) : c.name;
      const cur = c.id === state.cat ? ' aria-current="page"' : '';
      return `<a href="?date=${encodeURIComponent(state.date)}&cat=${encodeURIComponent(c.id)}" data-cat="${escapeHtml(c.id)}"${cur}>${['all','rl','robotics'].includes(c.id) ? '' : `${escapeHtml(c.id)} · `}${escapeHtml(name)}</a>`;
    }).join('');

    const cat = state.index.categories.find((c) => c.id === state.cat);
    $('#cat-title').textContent = cat ? (state.lang === 'zh' ? (cat.name_zh || cat.name) : cat.name) : state.cat;

    const sel = $('#date-select');
    sel.innerHTML = popularPeriods()
      .map((n) => `<option value="hot${n}">${escapeHtml(t('popular', n))}</option>`)
      .join('')
      + state.index.days
        .map((d) => `<option value="${escapeHtml(d.date)}">${escapeHtml(d.date)} (${d.count})</option>`)
        .join('');
    sel.value = state.date;
    const days = state.index.days.map((d) => d.date);
    const i = days.indexOf(state.date);
    $('#prev-day').disabled = i < 0 || i >= days.length - 1;
    $('#next-day').disabled = i <= 0;

    const isPopular = Boolean(state.day?.popular);
    $('#sort-select').hidden = isPopular && !searchingAll();
    $('#sort-select').value = state.sort;
    $('#popular-note').hidden = searchingAll() || (!isPopular && state.sort !== 'discover');
    $('#popular-note').textContent = isPopular ? t('popularNote') : t('discoverHint', historyItems().length);
  }

  // ---------- paper list ----------
  function isRobotics(p) {
    return (p.categories || []).includes('cs.RO') || (p.tags || []).includes('robotics') ||
      /\b(robot(?:s|ic|ics)?|humanoid|dexterous|locomotion|loco-manipulation|sim-to-real)\b/i.test(p.title);
  }

  // What the recommendation learns from: stars, and papers opened in the reader.
  function historyItems() {
    const stars = Object.entries(state.stars).map(([id, x]) => ({ ...x, id, kind: 'star' }));
    const reads = Object.entries(state.history).filter(([id]) => !state.stars[id]).map(([id, x]) => ({ ...x, id, kind: 'read' }));
    return [...stars, ...reads].sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 200);
  }

  const snapshot = (p) => ({ title: p.title, tags: p.tags || [], text: (p.summary?.en || p.abstract || '').slice(0, 400), t: Date.now() });

  // Ranked once per day shown, so starring or reading a paper doesn't reorder the list under you.
  function ranking() {
    if (!state.ranking) {
      const rows = globalThis.DPRecommend.rank(state.day.papers, historyItems(), { mode: state.recMode });
      state.ranking = new Map(rows.map((r, i) => [r.paper.id, { order: i, because: r.because }]));
    }
    return state.ranking;
  }

  const searchingAll = () => state.search.allDays && state.search.filter && Object.values(searchTerms()).some((x) => x.length);

  // Papers of all days, newest day first, each once.
  function allPapers() {
    const papers = new Map();
    for (const { date } of state.index.days) {
      for (const p of state.dayCache.get(date)?.papers || []) if (!papers.has(p.id)) papers.set(p.id, p);
    }
    return [...papers.values()];
  }

  function visiblePapers() {
    const everyDay = searchingAll();
    const popular = state.day?.popular && !everyDay;
    const all = (everyDay ? allPapers() : state.day?.papers || []).filter((p) => state.cat === 'all' || (state.cat === 'robotics' && isRobotics(p)) || (p.sections || []).includes(state.cat) || (p.categories || [p.primary]).includes(state.cat));
    const terms = searchTerms();
    let list = all.map((p, i) => ({ p, order: i }));
    if (state.search.filter) list = list.filter(({ p }) => matches(p, terms));
    const heat = (p) => p.heat ?? p.hf_upvotes ?? 0;
    const by = popular ? (a, b) => a.order - b.order : {
      hot: (a, b) => heat(b.p) - heat(a.p) || (b.p.ax_visits ?? 0) - (a.p.ax_visits ?? 0) || a.order - b.order,
      hf: (a, b) => (b.p.hf_upvotes ?? -1) - (a.p.hf_upvotes ?? -1) || a.order - b.order,
      original: (a, b) => a.order - b.order,
    }[everyDay && state.sort === 'discover' ? 'hot' : state.sort] || ((a, b) => a.order - b.order);
    if (!popular && !everyDay && state.sort === 'discover') {
      const rank = ranking();
      list.sort((a, b) => rank.get(a.p.id).order - rank.get(b.p.id).order);
    } else {
      list.sort(by);
    }
    const searching = terms.inc.length > 0 || terms.exc.length > 0;
    const limit = everyDay ? 100 : state.index.categories.find((c) => c.id === state.cat)?.limit || DAY_LIMIT;
    const target = location.hash.slice(1);
    const reveal = list.slice(limit).some(({p}) => p.id === target);
    const rest = popular || (searching && !everyDay) || state.showAll || reveal ? 0 : Math.max(0, list.length - limit);
    if (rest) list = list.slice(0, limit);
    return { list: list.map((x) => x.p), total: all.length, rest };
  }

  function authorsHtml(paper) {
    const names = paper.authors || [];
    const full = state.expandedAuthors.has(paper.id) || names.length <= AUTHOR_LIMIT + 1;
    const shown = full ? names : names.slice(0, AUTHOR_LIMIT);
    let html = shown.map((name) => `<span class="author">${escapeHtml(name)}</span>`).join('');
    if (!full) {
      html += `<button type="button" class="author more" data-act="authors">${escapeHtml(t('moreAuthors', names.length - shown.length))}</button>`;
    }
    return html;
  }

  function orgChip(org) {
    const o = typeof org === 'string' ? { name: org } : org;
    const icon = o.logo
      ? `<img class="org-logo" src="${escapeHtml(o.logo)}" alt="" width="16" height="16" loading="lazy" decoding="async">`
      : '';
    return `<span class="org" title="${escapeHtml(o.name)}">${icon}<span class="org-name">${escapeHtml(o.name)}</span></span>`;
  }

  // Icons and logos picked as previews by older runs, and text crops of page 1, say nothing in the list.
  function thumbUsable(p) {
    return Boolean(p.thumb) && p.thumb_kind !== 'page' && p.thumb_w >= 160 && p.thumb_h >= 90;
  }

  function cardHtml(paper, n) {
    const id = escapeHtml(paper.id);
    const starred = Boolean(state.stars[paper.id]);
    const summary = summaryText(paper);
    const orgs = paper.orgs || [];
    const orgHtml = orgs.slice(0, ORG_LIMIT).map(orgChip).join('')
      + (orgs.length > ORG_LIMIT ? `<span class="org more">+${orgs.length - ORG_LIMIT}</span>` : '');
    const date = escapeHtml((paper.published || '').slice(0, 10));
    const tags = (paper.tags || [])
      .map((tag) => `<button type="button" class="tag" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`)
      .join('<span class="dot">·</span>');
    const tip = escapeHtml(t('heatTip', paper.hf_upvotes || 0, paper.ax_votes || 0, paper.ax_visits || 0));
    const hf = (paper.hf_upvotes
      ? `<a class="hf" href="https://huggingface.co/papers/${id}" target="_blank" rel="noopener" title="${tip}">HF ▲ ${paper.hf_upvotes}</a>`
      : '')
      + (paper.ax_votes || paper.ax_visits
        ? `<a class="hf" href="https://www.alphaxiv.org/abs/${id}" target="_blank" rel="noopener" title="${tip}">alphaXiv${paper.ax_votes ? ` ▲ ${paper.ax_votes}` : ''}${paper.ax_visits ? ` · ${escapeHtml(t('views', paper.ax_visits))}` : ''}</a>`
        : '');
    const code = paper.code_url
      ? `<a class="act" href="${escapeHtml(paper.code_url)}" target="_blank" rel="noopener">Code</a>`
      : '';
    const because = !state.day.popular && !searchingAll() && state.sort === 'discover' && ranking().get(paper.id)?.because;
    const fits = because
      ? `<span class="fits" title="${escapeHtml(t(because.kind === 'star' ? 'fitsStar' : 'fitsRead', because.title))}">${escapeHtml(t('fits'))}</span>` : '';
    const thumb = state.showThumbs && thumbUsable(paper)
      ? `<button type="button" class="thumb" data-act="thumb" title="${escapeHtml(t('preview'))}"><img src="${escapeHtml(paper.thumb)}" width="${paper.thumb_w || ''}" height="${paper.thumb_h || ''}" loading="lazy" decoding="async" alt="${escapeHtml(t('preview'))}: ${escapeHtml(paper.title)}"></button>`
      : '';
    const subjects = (paper.categories || [paper.primary]).map((c) => catName(c)).join('; ');
    return `
<li class="paper${state.visited.has(paper.id) ? ' visited' : ''}${thumb ? ' has-thumb' : ''}" id="${id}" data-id="${id}">
  <a class="paper-index" href="https://arxiv.org/abs/${id}" target="_blank" rel="noopener" title="arXiv:${id}">#${n}</a>
  <div class="paper-main">
    <h2 class="paper-title" data-n="#${n}"><a href="${escapeHtml(paperUrl(paper.id))}" data-act="read">${escapeHtml(paper.title)}</a></h2>
    <div class="paper-sub">${orgHtml}${orgHtml ? '<span class="sub-sep" aria-hidden="true"></span>' : ''}<span class="authors${state.expandedAuthors.has(paper.id) ? ' open' : ''}" data-act="authors">${authorsHtml(paper)}</span></div>
    ${summary ? `<p class="summary">${escapeHtml(summary)}</p>` : paper.abstract ? `<details class="abstract"><summary>${t('abstract')}</summary>${escapeHtml(paper.abstract)}</details>` : ''}
    <div class="paper-foot">
      <div class="paper-tags">
        <span class="date" title="${escapeHtml(subjects)}">${date}</span>
        <span class="date" title="${escapeHtml(subjects)}">${escapeHtml(paper.primary || '')}</span>
        ${tags}${hf}${fits}
      </div>
      <div class="paper-actions">
        <a class="act read" href="${escapeHtml(paperUrl(paper.id))}" data-act="read">${t('read')}</a>
        <button type="button" class="act" data-act="copy">${t('copyTitle')}</button>
        <button type="button" class="act" data-act="rel">${t('related')}</button>
        ${code}
        <button type="button" class="star" data-act="star" aria-pressed="${starred}" title="${escapeHtml(t(starred ? 'unstar' : 'star'))}">${STAR_SVG}</button>
      </div>
    </div>
  </div>
  ${thumb}
</li>`;
  }

  function render() {
    if (!state.day) return;
    renderChrome();
    const { list, total, rest } = visiblePapers();
    $('#total').textContent = searchingAll() ? t('foundAll', list.length + rest) : t('total', list.length, total);
    $('.list-toolbar').classList.toggle('searching', Object.values(searchTerms()).some((x) => x.length));
    const container = $('#papers');
    container.innerHTML = list.map((p, i) => cardHtml(p, i + 1)).join('')
      + (rest ? `<li class="show-rest"><button type="button" class="btn" data-act="show-rest">${escapeHtml(t('showRest', rest))}</button></li>` : '');
    $('#status').textContent = list.length ? '' : t('empty');
    renderMath(container);
    renderStars();
    renderSearchBadge();
    syncUrl();
    if (!state.scrolledToHash && location.hash.length > 1) {
      state.scrolledToHash = true;
      scrollToPaper(decodeURIComponent(location.hash.slice(1)));
    }
  }

  function scrollToPaper(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ block: 'start' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  function findPaper(id) {
    if (state.day?.papers.some((p) => p.id === id)) return state.day.papers.find((p) => p.id === id);
    return loadedPapers().find((p) => p.id === id);
  }

  // Every paper of the days opened so far, plus the popular ones.
  function loadedPapers() {
    return [...state.dayCache.values()].flatMap((d) => d.papers)
      .concat(Object.values(state.index?.popular?.periods || {}).flatMap((p) => p.papers));
  }

  // ---------- reader ----------
  // Opening adds a history entry, so the browser's back button returns to the list.
  let listScroll = 0;

  function openPaper(id, { push = true } = {}) {
    if (!ARXIV_ID.test(id)) return;
    const paper = findPaper(id) || { id, title: `arXiv:${id}`, authors: [], stub: true };
    if (!state.reading) listScroll = window.scrollY;
    if (push) history.pushState({ reader: true }, '', paperUrl(id));
    state.reading = id;
    syncTitle(paper);
    globalThis.DPReader.open(paper);
    window.scrollTo(0, 0);
    markVisited(id);
    if (!paper.stub) {
      state.history[id] = snapshot(paper);
      const keep = Object.entries(state.history).sort((a, b) => b[1].t - a[1].t).slice(0, 300);
      state.history = Object.fromEntries(keep);
      store.set('dp-history', state.history);
    }
  }

  function closeReader() {
    if (!state.reading) return;
    state.reading = null;
    globalThis.DPReader.close();
    window.scrollTo(0, listScroll);
    syncTitle();
  }

  // ---------- stars ----------
  function toggleStar(id, paper = findPaper(id)) {
    if (state.stars[id]) {
      delete state.stars[id];
    } else if (paper) {
      state.stars[id] = { ...snapshot(paper), date: dayOf(id), cat: state.cat };
    }
    store.set('dp-stars', state.stars);
    const btn = $('[data-act="star"]', document.getElementById(id) || document.createElement('div'));
    if (btn) {
      const on = Boolean(state.stars[id]);
      btn.setAttribute('aria-pressed', String(on));
      btn.title = t(on ? 'unstar' : 'star');
    }
    renderStars();
  }

  function starEntries() {
    return Object.entries(state.stars).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
  }

  function renderStars() {
    const entries = starEntries();
    $('#star-badge').textContent = entries.length ? String(entries.length) : '';
    $('#star-count').textContent = entries.length ? String(entries.length) : '';
    const list = $('#star-list');
    if (!entries.length) {
      list.innerHTML = `<li class="muted">${escapeHtml(t('noStars'))}</li>`;
      return;
    }
    list.innerHTML = entries.map(([id, s]) => {
      const href = `?date=${encodeURIComponent(s.date)}&cat=${encodeURIComponent(s.cat)}#${encodeURIComponent(id)}`;
      return `<li><span class="s-date">${escapeHtml(s.date)}</span><a href="${href}" data-jump="${escapeHtml(id)}" data-date="${escapeHtml(s.date)}" data-cat="${escapeHtml(s.cat)}">${escapeHtml(s.title)}</a><button type="button" data-unstar="${escapeHtml(id)}" title="${escapeHtml(t('unstar'))}">×</button></li>`;
    }).join('');
    renderMath(list);
  }

  function starsMarkdown() {
    return starEntries()
      .map(([id, s]) => `- [${s.title}](https://arxiv.org/abs/${id}) (${s.date})`)
      .join('\n');
  }

  // ---------- search panel ----------
  function renderSearchBadge() {
    const n = searchTerms().inc.length + searchTerms().exc.length;
    $('#search-badge').textContent = n ? String(n) : '';
  }

  function loadSearchForm() {
    $('#kw-include').value = state.search.inc;
    $('#kw-exclude').value = state.search.exc;
    $('#logic-btn').textContent = state.search.logic;
    $('#search-filter').checked = state.search.filter;
    $('#search-all').checked = state.search.allDays;
    $('#search-all-label').textContent = t('allDays', state.index?.days.length || '');
  }

  async function applySearch() {
    state.search.inc = $('#kw-include').value;
    state.search.exc = $('#kw-exclude').value;
    state.search.filter = $('#search-filter').checked;
    state.search.allDays = $('#search-all').checked;
    state.showAll = false;
    if (searchingAll()) {
      $('#status').textContent = t('loading');
      try {
        await Promise.all(state.index.days.map((d) => getDay(d.date)));
      } catch (e) {
        $('#status').textContent = t('loadFail') + e.message;
        return;
      }
    }
    render();
  }

  // ---------- lightbox ----------
  // Shows a list of images [{src, label, caption, fallback}]; arrows and swipes move through it.
  const gallery = { items: [], i: 0 };

  function openLightbox(items, i = 0) {
    if (!items.length) return;
    Object.assign(gallery, { items, i: Math.max(0, i) });
    $('#lightbox').hidden = false;
    document.body.classList.add('no-scroll');
    renderLightbox();
    $('#lightbox').focus();
  }

  function renderLightbox() {
    const { items, i } = gallery;
    const item = items[i];
    const box = $('#lightbox');
    const vector = /\.svg(?:$|\?)/i.test(item.src);
    const arrow = (step, key, sign) => (items.length > 1
      ? `<button type="button" class="lb-arrow ${key}" data-step="${step}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${sign}</button>` : '');
    box.innerHTML = `
<figure>
  <img class="${vector ? 'vector' : ''}" src="${escapeHtml(item.src)}" alt="${escapeHtml(item.label || t('preview'))}">
  <figcaption>${items.length > 1 ? `<span class="lb-count">${i + 1} / ${items.length}</span> ` : ''}${item.label ? `<strong>${escapeHtml(item.label)}</strong> ` : ''}<span>${escapeHtml(item.caption || '')}</span> <a href="${escapeHtml(item.src)}" target="_blank" rel="noopener">${escapeHtml(t('original'))}</a></figcaption>
</figure>
${arrow(-1, 'prevImage', '‹')}${arrow(1, 'nextImage', '›')}
<button type="button" class="lb-close" title="${escapeHtml(t('close'))}" aria-label="${escapeHtml(t('close'))}">×</button>`;
    if (item.fallback) $('img', box).addEventListener('error', (ev) => { ev.target.src = item.fallback; ev.target.className = ''; }, { once: true });
    renderMath(box);
  }

  function stepLightbox(step) {
    const n = gallery.items.length;
    if (n < 2) return;
    gallery.i = (gallery.i + step + n) % n;
    renderLightbox();
  }

  // The card's preview at once, then all figures of the paper when arXiv's HTML has arrived.
  async function openPreview(paper) {
    const only = [{ src: paper.thumb_src || paper.thumb, fallback: paper.thumb, caption: paper.title }];
    openLightbox(only);
    const info = await globalThis.DPFigures.load(paper.id).catch(() => null);
    if (gallery.items !== only || $('#lightbox').hidden || !info?.figures.length) return;
    const all = info.figures.flatMap((f) => f.images.map((src) => ({ src, label: f.label, caption: f.caption })));
    const i = all.findIndex((x) => x.src === paper.thumb_src);
    if (i >= 0) all[i].fallback = paper.thumb;
    openLightbox(i >= 0 ? all : [...only, ...all], Math.max(0, i));
  }

  function closeLightbox() {
    const box = $('#lightbox');
    if (box.hidden) return;
    box.hidden = true;
    box.innerHTML = '';
    gallery.items = [];
    document.body.classList.remove('no-scroll');
  }

  // ---------- events ----------
  function bind() {
    $('#papers').addEventListener('click', async (ev) => {
      const tagBtn = ev.target.closest('[data-tag]');
      const actBtn = ev.target.closest('[data-act]');
      if (ev.target.closest('[data-act="show-rest"]')) {
        state.showAll = true;
        render();
        return;
      }
      const card = ev.target.closest('.paper');
      if (!card) return;
      const id = card.dataset.id;
      if (tagBtn) {
        state.search.inc = tagBtn.dataset.tag;
        state.search.filter = true;
        loadSearchForm();
        applySearch();
        return;
      }
      if (!actBtn) return;
      const paper = findPaper(id);
      switch (actBtn.dataset.act) {
        case 'read':
          if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return;  // a new tab or window
          ev.preventDefault();
          openPaper(id);
          break;
        case 'star': toggleStar(id); break;
        case 'thumb': openPreview(paper); break;
        case 'authors':
          state.expandedAuthors.add(id);
          $('.authors', card).classList.add('open');  // on phones they are one line until tapped
          $('.authors', card).innerHTML = authorsHtml(paper);
          break;
        case 'copy':
          try {
            await copyText(`${paper.title}\n${paper.authors.join(', ')}\nhttps://arxiv.org/abs/${id}`);
            toast(t('copied'));
          } catch (e) {
            toast(t('copyFail'));
          }
          break;
        case 'rel': {
          const tags = paper.tags || [];
          if (!tags.length) { toast(t('relNone')); break; }
          state.search.inc = tags.join('\n');
          state.search.logic = 'OR';
          state.search.filter = true;
          loadSearchForm();
          applySearch();
          toast(t('relDone', tags.length));
          break;
        }
        default: break;
      }
    });

    $('#papers').addEventListener('pointerover', (ev) => { if (ev.target.closest('[data-act="read"]')) globalThis.DPReader.warm(); });

    $('#cat-nav').addEventListener('click', (ev) => {
      const a = ev.target.closest('[data-cat]');
      if (!a) return;
      ev.preventDefault();
      state.cat = a.dataset.cat;
      render();
    });

    $('#date-select').addEventListener('change', (ev) => { showDay(ev.target.value); });
    const showDay = (date) => { state.date = date; state.search.allDays = false; loadDay(); };
    const step = (delta) => {
      const days = state.index.days.map((d) => d.date);
      const i = days.indexOf(state.date) + delta;
      if (i >= 0 && i < days.length) showDay(days[i]);
    };
    $('#prev-day').addEventListener('click', () => step(1));
    $('#next-day').addEventListener('click', () => step(-1));
    $('#sort-select').addEventListener('change', (ev) => { state.sort = ev.target.value; store.set('dp-sort', state.sort); render(); });

    $('#lang-btn').addEventListener('click', () => {
      state.lang = state.lang === 'zh' ? 'en' : 'zh';
      store.set('dp-lang', state.lang);
      applyI18n();
      render();
    });
    $('#theme-btn').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      store.set('dp-theme', next);
    });

    // bottom bar
    $$('.bar-btn[data-panel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.panel;
        const panel = document.getElementById(id);
        const willOpen = panel.hidden;
        $$('.bar-panel').forEach((p) => { p.hidden = true; });
        $$('.bar-btn[data-panel]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
        if (willOpen) {
          panel.hidden = false;
          btn.setAttribute('aria-expanded', 'true');
          if (id === 'panel-search') { loadSearchForm(); $('#kw-include').focus(); }
        }
      });
    });
    const closePanels = () => {
      $$('.bar-panel').forEach((p) => { p.hidden = true; });
      $$('.bar-btn[data-panel]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    };
    document.addEventListener('keydown', (ev) => { 
      if (ev.key === 'Escape') { closePanels(); closeLightbox(); }
      if (!$('#lightbox').hidden && ev.key === 'ArrowLeft') stepLightbox(-1);
      if (!$('#lightbox').hidden && ev.key === 'ArrowRight') stepLightbox(1);
    });
    document.addEventListener('click', (ev) => { if (!ev.target.closest('#app-bar')) closePanels(); });
    // On phones the bar gets out of the way while you scroll down.
    let lastY = 0;
    window.addEventListener('scroll', () => {
      const y = window.scrollY;
      if (Math.abs(y - lastY) < 8) return;
      $('#app-bar').classList.toggle('away', y > lastY && y > 200 && $$('.bar-panel').every((p) => p.hidden));
      lastY = y;
    }, { passive: true });
    $('#top-btn').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

    $('#logic-btn').addEventListener('click', () => {
      state.search.logic = state.search.logic === 'OR' ? 'AND' : 'OR';
      $('#logic-btn').textContent = state.search.logic;
    });
    $('#search-apply').addEventListener('click', applySearch);
    $('#search-clear').addEventListener('click', () => {
      $('#kw-include').value = '';
      $('#kw-exclude').value = '';
      applySearch();
    });
    [$('#kw-include'), $('#kw-exclude')].forEach((ta) => ta.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) applySearch();
    }));

    $('#star-list').addEventListener('click', (ev) => {
      const un = ev.target.closest('[data-unstar]');
      if (un) { toggleStar(un.dataset.unstar); return; }
      const a = ev.target.closest('[data-jump]');
      if (a && a.dataset.date === state.date && a.dataset.cat === state.cat && document.getElementById(a.dataset.jump)) {
        ev.preventDefault();
        closePanels();
        scrollToPaper(a.dataset.jump);
      }
    });
    $('#export-md').addEventListener('click', async () => {
      try { await copyText(starsMarkdown()); toast(t('copied')); } catch (e) { toast(t('copyFail')); }
    });
    $('#export-dl').addEventListener('click', () => {
      const blob = new Blob([`${starsMarkdown()}\n`], { type: 'text/markdown' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `daily-paper-starred-${new Date().toISOString().slice(0, 10)}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });

    const opt = (sel, key, storeKey) => {
      const el = $(sel);
      el.checked = state[key];
      el.addEventListener('change', () => { state[key] = el.checked; store.set(storeKey, state[key]); render(); });
    };
    opt('#opt-thumbs', 'showThumbs', 'dp-thumbs');

    $('#lightbox').addEventListener('click', (ev) => {
      const arrow = ev.target.closest('[data-step]');
      if (arrow) stepLightbox(Number(arrow.dataset.step));
      else if (!ev.target.closest('figcaption')) closeLightbox();
    });
    let touchX = null;
    $('#lightbox').addEventListener('touchstart', (ev) => { touchX = ev.touches.length === 1 ? ev.touches[0].clientX : null; }, { passive: true });
    $('#lightbox').addEventListener('touchend', (ev) => {
      const dx = touchX === null ? 0 : ev.changedTouches[0].clientX - touchX;
      if (Math.abs(dx) > 50) stepLightbox(dx < 0 ? 1 : -1);
    });

    $('#rec-mode').value = state.recMode;
    $('#rec-mode').addEventListener('change', (ev) => {
      state.recMode = ev.target.value;
      store.set('dp-rec-mode', state.recMode);
      state.ranking = null;
      render();
    });
    $('#clear-history').addEventListener('click', () => {
      state.history = {};
      state.visited.clear();
      store.set('dp-history', {});
      store.set('dp-visited', []);
      state.ranking = null;
      render();
      toast(t('historyCleared'));
    });

    globalThis.DPReader.setup({
      t, esc: escapeHtml, store, toast, copyText, renderMath, summaryText, orgChip, paperUrl, thumbUsable, openLightbox,
      starSvg: STAR_SVG,
      isStarred: (id) => Boolean(state.stars[id]),
      toggleStar: (paper) => toggleStar(paper.id, paper),
      related: (paper) => (paper.stub ? [] : globalThis.DPRecommend.related(paper, loadedPapers())),
      openPaper: (id) => openPaper(id),
      titleChanged: syncTitle,
      back: () => {
        if (history.state?.reader) { history.back(); return; }
        closeReader();  // opened from a link: there is no list to go back to in the history
        syncUrl();
      },
    });
    window.addEventListener('popstate', () => {
      const id = new URLSearchParams(location.search).get('pdf');
      closeLightbox();
      if (id && id !== state.reading) openPaper(id, { push: false });
      else if (!id) closeReader();
    });
  }

  async function init() {
    applyI18n();
    loadSearchForm();
    bind();
    try {
      await loadIndex();
    } catch (e) {
      $('#status').textContent = t('loadFail') + e.message;
      return;
    }
    const linked = (params.get('pdf') || '').split(',').at(-1);  // older links could name several
    if (ARXIV_ID.test(linked)) state.reading = linked;  // keeps it in the address while the day loads
    await loadDay();
    if (state.reading) openPaper(linked, { push: false });
  }

  init();
})();
