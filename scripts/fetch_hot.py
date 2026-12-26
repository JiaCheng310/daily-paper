#!/usr/bin/env python3
"""Daily list = the popular papers on Hugging Face Daily Papers and alphaXiv.

Candidates:
  - Hugging Face Daily Papers, every listing date in the window (upvotes)
  - alphaXiv's Hot / Views / Likes feeds (visits, upvotes); only Computer Science papers
  - the same alphaXiv feeds for the reinforcement-learning topics, for the RL section
Metadata (title, authors, abstract, categories, date) comes from the arXiv API.
Papers are grouped by the Beijing date on which they were first listed: the Hugging Face
Daily Papers date when HF lists the paper, otherwise the morning after arXiv announces it
(arXiv announces Sunday-Thursday 20:00 US Eastern = Monday-Friday morning in Beijing).
A paper keeps the day it was first given, and a day's list only ever grows.

Writes data/days/<date>.json and data/index.json, merging the caches written by
popularity.py (upvotes), enrich.py (previews, organizations) and summarize_gemini.py.

    python3 -I scripts/fetch_hot.py --days 3
"""
import argparse
import datetime as dt
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I leaves the script dir out
from arxiv_meta import CATEGORY_NAMES, keyword_tags, parse_arxiv  # noqa: E402

UA = "daily-paper/0.1 (+https://github.com/JiaCheng310/daily-paper)"
ARXIV_ID = re.compile(r"^\d{4}\.\d{4,5}$")
VISIT_WEIGHT = 0.1  # same as popularity.py
SOURCE = "hot"  # day files written by this script (older ones held one arXiv category)
EASTERN = ZoneInfo("America/New_York")
CUTOFF = dt.time(14, 0)  # arXiv's daily submission deadline, US Eastern
SECTION_TOP = 10  # a section shows (and gets summaries for) its 10 most popular papers a day
# Sections besides the main list: id -> (alphaXiv topics, title/abstract pattern).
SECTIONS = {
    "rl": (("reinforcement-learning", "deep-reinforcement-learning"),
           re.compile(r"reinforcement[- ]learning|\bRL(?:HF|AIF|VR)?\b|\bGRPO\b|\bPPO\b|policy optimi[sz]ation|"
                      r"policy gradient|reward model|\bQ-learning\b|actor-critic", re.I)),
}


def get(url, retries=3, timeout=60, retry_on=(429, 500, 502, 503, 504), backoff=3):
    """Body of url. Each retry is logged, so a slow step shows whether a site refused or
    timed out (and was retried) or was only slow to answer."""
    for attempt in range(retries + 1):
        started = time.monotonic()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as exc:
            if exc.code == 404 or attempt == retries or exc.code not in retry_on:
                raise
            reason = f"HTTP {exc.code}"
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt == retries:
                raise
            reason = f"{type(exc).__name__}: {getattr(exc, 'reason', exc)}"
        wait = backoff * (attempt + 1)
        print(f"retry {attempt + 1}/{retries} in {wait}s: {reason} after {time.monotonic() - started:.0f}s, "
              f"{urllib.parse.urlsplit(url).hostname}", file=sys.stderr, flush=True)
        time.sleep(wait)


def submission_window(published):
    """The arXiv submission window of a paper submitted at `published`, named by its deadline
    (a weekday, US Eastern): submissions up to 14:00 Eastern count for that day, later ones
    and weekend ones for the next weekday."""
    t = dt.datetime.fromisoformat(published.replace("Z", "+00:00")).astimezone(EASTERN)
    deadline = t.date() + dt.timedelta(days=t.time() >= CUTOFF)
    while deadline.weekday() >= 5:  # Saturday, Sunday: next Monday's deadline
        deadline += dt.timedelta(days=1)
    return deadline


def listing_date(published, observed=None):
    """Beijing date of the morning after arXiv announces a paper submitted at `published`.
    A window is announced at 20:00 Eastern on its deadline day (Friday's on Sunday), the next
    morning in Beijing. On arXiv holidays the announcement slips: `observed` maps windows to
    the date their papers actually reached Hugging Face, and is used when it is later."""
    window = submission_window(published)
    usual = window + dt.timedelta(days=(2 if window.weekday() == 4 else 0) + 1)
    seen = (observed or {}).get(window)
    if seen and 0 < (dt.date.fromisoformat(seen) - usual).days <= 7:
        return seen
    return usual.isoformat()


def observed_windows(hf_listed, meta, first_date):
    """{window: Beijing date} from Hugging Face: the first date on which two or more papers
    of a submission window were listed there, i.e. when arXiv really announced the window.
    Only windows announced inside the fetched HF dates, so the first date is really seen."""
    counts = {}
    for pid, date in hf_listed.items():
        if pid in meta and listing_date(meta[pid]["published"]) >= first_date:
            window = submission_window(meta[pid]["published"])
            counts.setdefault(window, {}).setdefault(date, 0)
            counts[window][date] += 1
    return {w: min(d for d, n in dates.items() if n >= 2)
            for w, dates in counts.items() if any(n >= 2 for n in dates.values())}


def hf_candidates(dates):
    """{id: upvotes}, {id: first listing date} from HF Daily Papers listings."""
    votes, listed = {}, {}
    for date in dates:
        try:
            items = json.loads(get(f"https://huggingface.co/api/daily_papers?date={date}&limit=100"))
        except Exception as exc:
            print(f"HF {date} skipped: {exc}", file=sys.stderr)
            continue
        for item in items:
            paper = item.get("paper") or {}
            pid, up = paper.get("id"), paper.get("upvotes")
            if pid and ARXIV_ID.match(pid):
                votes[pid] = max(votes.get(pid, 0), up if isinstance(up, int) else 0)
                listed[pid] = min(listed.get(pid, date), date)
        time.sleep(0.5)
    return votes, listed


def alphaxiv_candidates(interval, pages, page_size=100, sorts=("Hot", "Views", "Likes"), topics=None):
    """{id: (votes, visits)} from alphaXiv's feeds (hot, most viewed, most liked), Computer
    Science only. Three orderings, so a paper popular by any measure is a candidate.
    `topics` limits the feeds to alphaXiv topics such as "reinforcement-learning"."""
    found = {}
    for sort in sorts:
        found.update(alphaxiv_feed(sort, interval, pages, page_size, topics))
    return found


def alphaxiv_feed(sort, interval, pages, page_size, topics=None):
    found = {}
    for page in range(pages):
        params = {"pageNum": page, "sort": sort, "interval": interval, "pageSize": page_size}
        if topics:
            params["topics"] = json.dumps(list(topics))
        query = urllib.parse.urlencode(params)
        try:
            data = json.loads(get(f"https://api.alphaxiv.org/papers/v3/feed?{query}"))
        except Exception as exc:
            print(f"alphaXiv {sort} page {page} skipped: {exc}", file=sys.stderr)
            break
        papers = data.get("papers") or []
        for p in papers:
            pid = p.get("universal_paper_id") or ""
            if not ARXIV_ID.match(pid) or "Computer Science" not in (p.get("topics") or []):
                continue
            m = p.get("metrics") or {}
            found[pid] = (int(m.get("public_total_votes") or 0), int((m.get("visits_count") or {}).get("all") or 0))
        if len(papers) < page_size:
            break
        time.sleep(1)
    return found


def arxiv_metadata(ids):
    """arXiv API, 100 ids per request, 3 s apart (arXiv's guideline).

    arXiv sometimes refuses a GitHub runner for a while with 403 (it failed the whole
    daily run on 2026-12-01), so 403 is retried with a longer pause, and a chunk that still
    fails is skipped: its new papers wait for the next run, papers already on the site keep
    their metadata. After two failed chunks in a row the rest is not asked."""
    out = {}
    ids = sorted(ids)
    failed = in_a_row = 0
    started = time.monotonic()
    for start in range(0, len(ids), 100):
        chunk = ids[start:start + 100]
        query = urllib.parse.urlencode({"id_list": ",".join(chunk), "max_results": len(chunk)})
        try:
            body = get(f"https://export.arxiv.org/api/query?{query}", timeout=120,
                       retry_on=(403, 429, 500, 502, 503, 504), backoff=15)
        except Exception as exc:
            failed, in_a_row = failed + 1, in_a_row + 1
            print(f"arXiv ids {chunk[0]}..{chunk[-1]} skipped: {exc}", file=sys.stderr)
            if in_a_row == 2:
                print(f"arXiv: giving up after two failed chunks in a row, "
                      f"{len(ids) - start - len(chunk)} ids not asked", file=sys.stderr)
                break
            time.sleep(3)
            continue
        in_a_row = 0
        for paper in parse_arxiv(body):
            out[paper["id"]] = paper
        time.sleep(3)
    print(f"arXiv: metadata for {len(out)} of {len(ids)} ids in {time.monotonic() - started:.0f}s"
          + (f", {failed} chunks skipped" if failed else ""), file=sys.stderr if failed else sys.stdout)
    return out


def main():
    ap = argparse.ArgumentParser()
    # A paper often climbs for days after it appears, so a week of days is rebuilt.
    ap.add_argument("--days", type=int, default=7, help="newest listing days that take new papers")
    ap.add_argument("--interval", default="7 Days", help="alphaXiv feed window: 3 Days, 7 Days, 30 Days")
    ap.add_argument("--pages", type=int, default=3, help="alphaXiv pages of 100 per feed")
    ap.add_argument("--out", default="data")
    args = ap.parse_args()
    out = Path(args.out)

    beijing = dt.datetime.now(ZoneInfo("Asia/Shanghai")).date()
    hf_dates = [(beijing - dt.timedelta(days=d)).isoformat() for d in range(args.days + 4)]
    hf, hf_listed = hf_candidates(hf_dates)
    ax = alphaxiv_candidates(args.interval, args.pages)
    section_ids = {}
    for name, (topics, _) in SECTIONS.items():
        found = alphaxiv_candidates(args.interval, args.pages, topics=topics)
        section_ids[name] = set(found)
        for pid, row in found.items():
            ax.setdefault(pid, row)
        print(f"{name}: {len(found)} from alphaXiv topics {', '.join(topics)}")
    print(f"candidates: {len(hf)} from Hugging Face, {len(ax)} from alphaXiv, {len(set(hf) | set(ax))} together")
    meta = arxiv_metadata(set(hf) | set(ax))
    if not meta:
        sys.exit("arXiv returned no metadata")

    # A paper's day: its first Hugging Face date when HF lists it (kept from then on),
    # otherwise the morning after arXiv's announcement, worked out again on every run so a
    # paper moves when HF shows that a holiday delayed its announcement.
    observed = observed_windows(hf_listed, meta, min(hf_dates))

    def place(p):  # a paper already on the site
        if not p.get("listed"):
            return (hf_listed[p["id"]], "hf") if p["id"] in hf_listed else (listing_date(p["published"], observed), "arxiv")
        by = p.get("listed_by")
        if not by:  # placed before listed_by was written: HF dates differ from arXiv's usual one
            by = "hf" if p["listed"] != listing_date(p["published"]) else "arxiv"
        if by == "hf":
            return p["listed"], "hf"
        return listing_date(p["published"], observed), "arxiv"

    old = {}
    for path in (out / "days").glob("*.json"):
        day = json.loads(path.read_text())
        if day.get("source") == SOURCE:
            for p in day["papers"]:
                old.setdefault(p["id"], p)
    for p in old.values():
        p["listed"], p["listed_by"] = place(p)
    for pid, paper in meta.items():
        if pid in old:
            paper["listed"], paper["listed_by"] = old[pid]["listed"], old[pid]["listed_by"]
        elif pid in hf_listed:
            paper["listed"], paper["listed_by"] = hf_listed[pid], "hf"
        else:
            paper["listed"], paper["listed_by"] = listing_date(paper["published"], observed), "arxiv"
    newest = sorted({p["listed"] for p in meta.values()}, reverse=True)[: args.days]
    by_day = {}
    for p in old.values():
        by_day.setdefault(p["listed"], {})[p["id"]] = p
    for pid, paper in meta.items():
        if pid in old or paper["listed"] in newest:
            by_day.setdefault(paper["listed"], {})[pid] = {**old.get(pid, {}), **paper}
    days = sorted(by_day, reverse=True)

    def cache(name):
        path = out / name
        return json.loads(path.read_text()) if path.exists() else {}
    llm, enrich, pop = cache("llm.json"), cache("enrich.json"), cache("popularity.json")

    # Fresh numbers from the candidate lists go into the popularity cache too.
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    for pid in meta:
        row = pop.setdefault(pid, {})
        if pid in hf:
            row["hf"] = max(row.get("hf") or 0, hf[pid])
        if pid in ax:
            row["ax_votes"], row["ax_visits"] = ax[pid]
            row["checked_at"] = now
    (out / "popularity.json").write_text(json.dumps(pop, ensure_ascii=False, indent=1, sort_keys=True))

    (out / "days").mkdir(parents=True, exist_ok=True)
    for date in days:
        path = out / "days" / f"{date}.json"
        papers = by_day[date]
        rows = []
        for paper in papers.values():
            entry = llm.get(paper["id"])
            if entry:
                paper["tags"], paper["summary"], paper["summary_source"] = entry["tags"], entry["summary"], entry["model"]
            elif not paper.get("tags"):
                paper["tags"] = keyword_tags(paper)
            row = pop.get(paper["id"], {})
            if row.get("hf"):
                paper["hf_upvotes"] = row["hf"]
            paper["ax_votes"] = row.get("ax_votes") or 0
            paper["ax_visits"] = row.get("ax_visits") or 0
            paper["heat"] = round((row.get("hf") or 0) + paper["ax_votes"] + VISIT_WEIGHT * paper["ax_visits"], 1)
            paper["sections"] = sorted(
                name for name, (_, pattern) in SECTIONS.items()
                if paper["id"] in section_ids[name] or name in (paper.get("sections") or [])
                or pattern.search(f"{paper['title']}\n{paper.get('abstract', '')}")
                or (name == "rl" and "RL" in (paper.get("tags") or [])))
            extra = enrich.get(paper["id"])
            if extra and "orgs" not in paper:
                paper["orgs"] = [{"name": o} if isinstance(o, str) else o for o in extra.get("orgs", [])]
            if extra and extra.get("thumb"):
                paper["thumb"], paper["thumb_w"], paper["thumb_h"] = extra["thumb"], extra["w"], extra["h"]
            rows.append(paper)
        rows.sort(key=lambda p: (-p["heat"], p["id"]))
        path.write_text(json.dumps({"date": date, "category": "all", "source": SOURCE, "papers": rows},
                                   ensure_ascii=False, indent=1))
        print(f"{date}: {len(rows)} papers")

    # Files for dates that no longer hold any paper (older layouts: one arXiv category, or
    # days by submission date) are dropped, so the archive holds one kind of list.
    for path in (out / "days").glob("*.json"):
        if path.stem not in by_day:
            path.unlink()
            print(f"removed old-style {path.name}")

    index_days = sorted(({"date": p.stem, "count": len(json.loads(p.read_text())["papers"])}
                         for p in (out / "days").glob("*.json")), key=lambda d: d["date"], reverse=True)
    cats = sorted({c for p in (out / "days").glob("*.json")
                   for paper in json.loads(p.read_text())["papers"] for c in paper["categories"]})
    index = {
        "title": "Daily Paper",
        "updated_at": now,
        "default_category": "all",
        "categories": [{"id": "all", "name": "Popular papers", "name_zh": "热门论文"},
                       {"id": "rl", "name": "Reinforcement learning", "name_zh": "强化学习", "limit": SECTION_TOP}],
        "category_names": {c: {"en": CATEGORY_NAMES[c][0], "zh": CATEGORY_NAMES[c][1]} for c in cats if c in CATEGORY_NAMES},
        "days": index_days,
    }
    (out / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
