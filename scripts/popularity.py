"""Popularity for recent papers: Hugging Face upvotes plus alphaXiv votes and visits.

For every paper in data/days/*.json from the last --window days (counted back from
the newest day), asks:
  - Hugging Face:  https://huggingface.co/api/papers/<id> -> upvotes (404: not on HF)
  - alphaXiv:      https://api.alphaxiv.org/v2/papers/<id>/metadata -> votes, visits
The alphaXiv endpoint is undocumented, so every failure is tolerated: the previous
value is kept and the run still succeeds.

Hugging Face allows 500 requests per 5 minutes per IP ("ratelimit-policy" header), and
asking all ~2000 papers ran into HTTP 429 after ~550 and took most of a 15-minute run. So:
  - https://huggingface.co/api/daily_papers?date=<date>, one request per date, gives the
    papers HF listed with their upvotes. Those numbers lag the live ones by a few votes on
    older dates, so they only raise a cached count, never lower it.
  - At most --hf-budget papers a run are asked one by one: those of the newest
    --hf-fresh-days days that are on HF, then the rest by how long ago they were asked.
    A paper without upvotes that HF does not list waits --hf-recheck hours between asks.
alphaXiv allows 1.5 million requests an hour, so it is asked for every paper, in parallel.

Writes:
  data/popularity.json  cache {id: {hf, hf_checked_at, ax_votes, ax_visits, checked_at}};
                        fetch_demo.py merges it back when it rebuilds the day files
  data/days/*.json      hf_upvotes, ax_votes, ax_visits, heat per paper (see heat())
  data/popular.json     the top papers of the last 7 and 30 days by heat

    python3 -I scripts/popularity.py --window 30 --workers 4
"""
import argparse
import concurrent.futures as cf
import datetime as dt
import json
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

UA = "daily-paper/0.1 (+https://github.com/JiaCheng310/daily-paper)"
PERIODS = (7, 30)
TOP_N = 20

# Running low on a host's quota (its "ratelimit" header) or getting a 429 holds every
# worker's next request to that host until the quota resets, not only the one that saw it:
# otherwise the other workers keep hitting the limit and each burns its retries.
_hold_until = {}
_hold_lock = threading.Lock()
_QUOTA = re.compile(r"\br=(\d+);t=(\d+)")


def _wait(host):
    while True:
        with _hold_lock:
            left = _hold_until.get(host, 0) - time.monotonic()
        if left <= 0:
            return
        time.sleep(left)


def _hold(host, seconds, why):
    now = time.monotonic()
    with _hold_lock:
        idle = _hold_until.get(host, 0) <= now  # log a hold once, not once per worker
        _hold_until[host] = max(_hold_until.get(host, 0), now + seconds)
    if idle:
        print(f"{host}: {why}, holding requests for {seconds:.0f}s", file=sys.stderr, flush=True)


def _retry_after(exc):
    try:
        return min(max(float(exc.headers.get("Retry-After")), 1), 120)
    except (TypeError, ValueError):
        return None


def get_json(url, retries=3):
    """JSON body, None on 404, raises on anything else after retries."""
    host = urllib.parse.urlsplit(url).hostname
    for attempt in range(retries + 1):
        _wait(host)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                quota = _QUOTA.search(resp.headers.get("RateLimit") or "")  # HF: '"api";r=489;t=212'
                if quota and int(quota[1]) < 10:
                    _hold(host, int(quota[2]) + 1, f"{quota[1]} requests left in the rate-limit window")
                return json.load(resp)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            if attempt == retries or exc.code not in (429, 500, 502, 503, 504):
                raise
            if exc.code == 429:
                quota = _QUOTA.search(exc.headers.get("RateLimit") or "")
                _hold(host, _retry_after(exc) or (int(quota[2]) + 1 if quota else 30 * (attempt + 1)), "HTTP 429")
                continue
            reason = f"HTTP {exc.code}"
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt == retries:
                raise
            reason = f"{type(exc).__name__}: {getattr(exc, 'reason', exc)}"
        print(f"retry {attempt + 1}/{retries} in {2 * (attempt + 1)}s: {reason}, {url}", file=sys.stderr, flush=True)
        time.sleep(2 * (attempt + 1))


def hf_lists(first, last, workers):
    """{id: upvotes} from HF Daily Papers for every date from first to last, the number of
    dates and the number that failed."""
    dates = [first + dt.timedelta(days=d) for d in range((last - first).days + 1)]
    votes, failed = {}, 0
    with cf.ThreadPoolExecutor(workers) as ex:
        jobs = {ex.submit(get_json, f"https://huggingface.co/api/daily_papers?date={d}&limit=100"): d
                for d in dates}
        for job in cf.as_completed(jobs):
            try:
                items = job.result() or []
            except urllib.error.HTTPError as exc:
                if exc.code != 400:  # 400: no list for that date (yet)
                    print(f"HF list {jobs[job]}: {exc}", file=sys.stderr)
                    failed += 1
                continue
            except Exception as exc:
                print(f"HF list {jobs[job]}: {exc}", file=sys.stderr)
                failed += 1
                continue
            for item in items:
                paper = item.get("paper") or {}
                pid, up = paper.get("id"), paper.get("upvotes")
                if pid:
                    votes[pid] = max(votes.get(pid, 0), up if isinstance(up, int) else 0)
    return votes, len(dates), failed


def hf(pid, delay):
    data = get_json(f"https://huggingface.co/api/papers/{pid}")
    time.sleep(delay)
    up = (data or {}).get("upvotes")
    return up if isinstance(up, int) else 0


def alphaxiv(pid, delay):
    data = get_json(f"https://api.alphaxiv.org/v2/papers/{pid}/metadata")
    time.sleep(delay)
    if data is None:
        return 0, 0
    metrics = data["data"]["paper_group"]["metrics"]
    visits = metrics.get("visits_count") or {}
    return int(metrics.get("public_total_votes") or 0), int(visits.get("all") or 0)


def hf_due(ids, fresh, listed, cache, now, recheck_hours, budget):
    """The papers to ask HF about one by one this run, at most `budget`: papers of the
    newest days (`fresh`) that HF lists or that have upvotes, then the others by how long
    ago HF was asked about them. A paper HF neither lists nor shows upvotes for waits
    `recheck_hours` between asks, since its count rarely changes."""
    def asked(pid):  # "" (never) sorts first; not checked_at, which alphaXiv renews every run
        return (cache.get(pid) or {}).get("hf_checked_at") or ""
    on_hf = {pid for pid in ids if pid in listed or (cache.get(pid) or {}).get("hf")}
    cutoff = (now - dt.timedelta(hours=recheck_hours)).isoformat(timespec="seconds")
    first = [pid for pid in ids if pid in fresh and pid in on_hf]
    taken = set(first)
    rest = sorted((pid for pid in ids if pid not in taken and (pid in on_hf or asked(pid) < cutoff)),
                  key=lambda pid: (asked(pid), pid not in on_hf))
    return (first + rest)[:budget]


# Popularity: an upvote on either site counts 1, ten alphaXiv visits count as one upvote.
# Visits matter most on a paper's first day, when almost nothing has upvotes yet.
VISIT_WEIGHT = 0.1


def heat(row):
    return round((row.get("hf") or 0) + (row.get("ax_votes") or 0) + VISIT_WEIGHT * (row.get("ax_visits") or 0), 1)


def apply(paper, row):
    """Copy cached numbers onto a paper dict (shared with fetch_demo.py)."""
    if not row:
        return
    if row.get("hf"):
        paper["hf_upvotes"] = row["hf"]
    else:
        paper.pop("hf_upvotes", None)
    paper["ax_votes"] = row.get("ax_votes") or 0
    paper["ax_visits"] = row.get("ax_visits") or 0
    paper["heat"] = heat(row)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data")
    ap.add_argument("--window", type=int, default=30, help="days back from the newest day to refresh")
    ap.add_argument("--workers", type=int, default=4, help="parallel Hugging Face requests")
    ap.add_argument("--ax-workers", type=int, default=8, help="parallel alphaXiv requests")
    ap.add_argument("--delay", type=float, default=0.3, help="pause after each request, per worker")
    ap.add_argument("--full-days", type=int, default=7, help="refresh every paper of the newest N days")
    ap.add_argument("--top", type=int, default=40, help="older days: refresh only their N most popular")
    ap.add_argument("--hf-budget", type=int, default=400,
                    help="papers asked one by one on HF per run (HF allows 500 requests per 5 minutes)")
    ap.add_argument("--hf-fresh-days", type=int, default=2, help="newest N days whose HF papers are asked every run")
    ap.add_argument("--hf-recheck", type=float, default=24,
                    help="hours between asks for a paper without upvotes that HF does not list")
    args = ap.parse_args()
    data = Path(args.data)

    day_files = sorted((data / "days").glob("*.json"), reverse=True)
    if not day_files:
        sys.exit("no day files")
    newest = dt.date.fromisoformat(day_files[0].stem)
    in_window = [f for f in day_files if (newest - dt.date.fromisoformat(f.stem)).days < args.window]

    cache_path = data / "popularity.json"
    cache = json.loads(cache_path.read_text()) if cache_path.exists() else {}

    days = {f: json.loads(f.read_text()) for f in in_window}
    def refreshed(f, day):
        if (newest - dt.date.fromisoformat(f.stem)).days < args.full_days:
            return day["papers"]
        ranked = sorted(day["papers"], key=lambda p: -(p.get("heat") or 0))
        rl = [p for p in ranked if "rl" in (p.get("sections") or [])]
        return ranked[: args.top] + rl[: args.top]
    ids = list(dict.fromkeys(p["id"] for f, d in days.items() for p in refreshed(f, d)))
    print(f"{len(ids)} papers in {len(in_window)} days ({in_window[-1].stem} .. {in_window[0].stem})")

    now = dt.datetime.now(dt.timezone.utc)
    stamp = now.isoformat(timespec="seconds")
    # HF can list a paper a few days before or after the day it sits on here, so the
    # dates run from a little before the oldest day up to today (UTC: HF answers 400 for
    # a date that has not begun there).
    first = dt.date.fromisoformat(in_window[-1].stem) - dt.timedelta(days=3)
    listed, n_dates, dates_failed = hf_lists(first, now.date(), args.workers)
    in_lists = [pid for pid in ids if pid in listed]
    raised = 0
    for pid in in_lists:  # a floor only: the lists lag the live count on older dates
        row = cache.setdefault(pid, {})
        if listed[pid] > (row.get("hf") or 0):
            row["hf"] = listed[pid]
            raised += 1
    fresh = {p["id"] for f, d in days.items()
             if (newest - dt.date.fromisoformat(f.stem)).days < args.hf_fresh_days for p in d["papers"]}
    singles = hf_due(ids, fresh, listed, cache, now, args.hf_recheck, args.hf_budget)
    print(f"HF: {len(in_lists)} papers on {n_dates - dates_failed}/{n_dates} daily lists ({raised} raised), "
          f"{len(singles)} asked one by one, {len(ids) - len(singles)} wait for a later run", flush=True)

    hf_ok = hf_failed = ax_ok = ax_failed = 0
    with cf.ThreadPoolExecutor(args.workers) as hf_ex, cf.ThreadPoolExecutor(args.ax_workers) as ax_ex:
        jobs = {hf_ex.submit(hf, pid, args.delay): ("hf", pid) for pid in singles}
        jobs.update({ax_ex.submit(alphaxiv, pid, args.delay): ("ax", pid) for pid in ids})
        for n, job in enumerate(cf.as_completed(jobs), 1):
            site, pid = jobs[job]
            row = cache.setdefault(pid, {})
            try:
                value = job.result()
            except Exception as exc:  # keep the old value
                print(f"{'HF' if site == 'hf' else 'alphaXiv'} {pid}: {exc}", file=sys.stderr)
                if site == "hf":
                    hf_failed += 1
                else:
                    ax_failed += 1
                continue
            if site == "hf":
                row["hf"], row["hf_checked_at"] = value, stamp
                hf_ok += 1
            else:
                row["ax_votes"], row["ax_visits"] = value
                ax_ok += 1
            row["checked_at"] = stamp
            if n % 200 == 0:
                print(f"[{n}/{len(jobs)}]", flush=True)
    if not in_lists and not hf_ok and not ax_ok:
        sys.exit("every request failed; leaving data unchanged")

    cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=1, sort_keys=True))
    for f, day in days.items():
        for paper in day["papers"]:
            apply(paper, cache.get(paper["id"]))
        f.write_text(json.dumps(day, ensure_ascii=False, indent=1))

    # Popular: each paper once (its first day), ranked by heat, then alphaXiv visits.
    first_day = {}
    papers = {}
    for f in sorted(in_window):
        for paper in days[f]["papers"]:
            if paper["id"] not in papers:
                papers[paper["id"]], first_day[paper["id"]] = paper, f.stem
    popular = {"updated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
               "newest": newest.isoformat(), "periods": {}}
    for period in PERIODS:
        pool = [p for pid, p in papers.items()
                if (newest - dt.date.fromisoformat(first_day[pid])).days < period and p.get("heat", 0) > 0]
        pool.sort(key=lambda p: (-p.get("heat", 0), -p.get("ax_visits", 0), p["id"]))
        popular["periods"][str(period)] = {
            "from": (newest - dt.timedelta(days=period - 1)).isoformat(),
            "days": len({first_day[p["id"]] for p in papers.values()
                         if (newest - dt.date.fromisoformat(first_day[p["id"]])).days < period}),
            "papers": pool[:TOP_N],
        }
    (data / "popular.json").write_text(json.dumps(popular, ensure_ascii=False, indent=1))
    print(f"done: HF {hf_ok} asked one by one ({hf_failed} failed, kept old), {raised} raised from lists; "
          f"alphaXiv {ax_ok} ({ax_failed} failed, kept old); "
          + ", ".join(f"{k}d top {len(v['papers'])}" for k, v in popular["periods"].items()))


if __name__ == "__main__":
    main()
