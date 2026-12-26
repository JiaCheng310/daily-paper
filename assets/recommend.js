'use strict';

/* Ranking for the "推荐 / Discover" order and the reader's related papers. Runs in the browser:
   what you star and read stays in localStorage and is never sent anywhere.

   score = (1 - w) * popularity + w * interest, then a diversity pass (MMR).
   - popularity: log heat scaled to 0..1 within the list.
   - interest: similarity to the three most similar papers you starred or read (not to an average
     of everything, so two separate interests both count). Stars weigh more than reads, and both
     fade with a 30-day half-life.
   - w grows with the amount of history, so without any the order is popularity plus diversity. */
(() => {
  const HALF_LIFE = 30 * 864e5;
  const KIND_WEIGHT = { star: 1, read: 0.4 };
  const MAX_WEIGHT = { hot: 0.25, balanced: 0.55, interest: 0.8 };
  const STOP = new Set(('a an and are as at be been both but by can do does for from has have how in into is it its more not of on '
    + 'or our out over than that the their them these this those through to toward towards under up via we what when which while why '
    + 'will with without using use used beyond across between during most new one two all any each such only also '
    + 'learning model models based large training efficient improving improve approach framework method methods paper propose '
    + 'proposes show shows results performance task tasks data system systems first').split(' '));

  function words(text) {
    return (String(text || '').toLowerCase().match(/[a-z][a-z0-9]*(?:-[a-z0-9]+)*|\d+d\b/g) || [])
      .filter((w) => w.length > 1 && !STOP.has(w))
      .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  }

  // Raw term counts: title words and pairs count more than words in the summary or abstract.
  function terms(p) {
    const tf = new Map();
    const add = (key, n) => tf.set(key, (tf.get(key) || 0) + n);
    const title = words(p.title);
    title.forEach((w, i) => {
      add(w, 3);
      if (i) add(`${title[i - 1]} ${w}`, 2);
    });
    for (const tag of p.tags || []) add(`#${tag.toLowerCase()}`, 3);
    for (const w of words(p.summary?.en || p.text || p.abstract)) add(w, 1);
    return tf;
  }

  // TF-IDF vectors of unit length, with the document frequencies of `corpus`.
  function vectorizer(corpus) {
    const df = new Map();
    for (const p of corpus) for (const key of terms(p).keys()) df.set(key, (df.get(key) || 0) + 1);
    return (p) => {
      const vec = new Map();
      let norm = 0;
      for (const [key, n] of terms(p)) {
        const x = (1 + Math.log(n)) * Math.log((corpus.length + 1) / ((df.get(key) || 0) + 1));
        if (x > 0) { vec.set(key, x); norm += x * x; }
      }
      norm = Math.sqrt(norm) || 1;
      for (const [key, x] of vec) vec.set(key, x / norm);
      return vec;
    };
  }

  function dot(a, b) {
    if (a.size > b.size) [a, b] = [b, a];
    let sum = 0;
    for (const [key, x] of a) sum += x * (b.get(key) || 0);
    return sum;
  }

  /* papers: the list to order. history: [{id, kind: 'star'|'read', t, title, tags, text}].
     Returns [{paper, score, interest, because}] in order; `because` is the closest history item
     when the interest is strong enough to be worth showing. */
  function rank(papers, history, { mode = 'balanced', now = Date.now() } = {}) {
    if (!papers.length) return [];
    const vectorOf = vectorizer(papers);
    const past = history.map((item) => ({
      item, vec: vectorOf(item),
      weight: (KIND_WEIGHT[item.kind] || 0) * 0.5 ** (Math.max(0, now - (item.t || 0)) / HALF_LIFE),
    })).filter((h) => h.weight > 0.02);
    const amount = past.reduce((sum, h) => sum + h.weight, 0);
    const w = (MAX_WEIGHT[mode] ?? MAX_WEIGHT.balanced) * (1 - Math.exp(-amount / 3));

    const heat = papers.map((p) => Math.log1p(p.heat ?? ((p.hf_upvotes || 0) + (p.ax_votes || 0) + 0.1 * (p.ax_visits || 0))));
    const top = Math.max(...heat) || 1;
    const rows = papers.map((paper, i) => {
      const vec = vectorOf(paper);
      const near = past.filter((h) => h.item.id !== paper.id)
        .map((h) => ({ item: h.item, sim: dot(vec, h.vec) * Math.sqrt(h.weight) }))
        .sort((a, b) => b.sim - a.sim).slice(0, 3);
      const interest = near.reduce((sum, h, k) => sum + h.sim * [0.6, 0.25, 0.15][k], 0);
      return { paper, vec, heat: heat[i] / top, interest, near: near[0] };
    });
    // Similarities are small numbers (0.05-0.4): scale by the list's best, but not when even the best is weak.
    const best = Math.max(0.12, ...rows.map((r) => r.interest));
    for (const r of rows) r.score = (1 - w) * r.heat + w * (r.interest / best);

    // Diversity: take the best remaining paper after a discount for being like the last few taken.
    const rest = [...rows].sort((a, b) => b.score - a.score);
    const out = [];
    while (rest.length && out.length < 60) {
      const recent = out.slice(-8);
      let pick = 0, pickValue = -Infinity;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i].score <= pickValue) break;  // sorted: nothing later can win
        const value = rest[i].score - 0.35 * Math.max(0, ...recent.map((r) => dot(r.vec, rest[i].vec)));
        if (value > pickValue) { pick = i; pickValue = value; }
      }
      out.push(rest.splice(pick, 1)[0]);
    }
    return out.concat(rest).map((r) => ({
      paper: r.paper, score: r.score, interest: r.interest,
      because: r.near && r.near.sim >= 0.12 ? r.near.item : null,
    }));
  }

  function related(paper, pool, n = 5) {
    const others = [...new Map(pool.map((p) => [p.id, p])).values()].filter((p) => p.id !== paper.id);
    const vectorOf = vectorizer([paper, ...others]);
    const vec = vectorOf(paper);
    return others.map((p) => ({ p, sim: dot(vec, vectorOf(p)) }))
      .filter((x) => x.sim > 0.06).sort((a, b) => b.sim - a.sim).slice(0, n).map((x) => x.p);
  }

  globalThis.DPRecommend = { rank, related };
})();
