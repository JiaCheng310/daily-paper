#!/usr/bin/env python3
"""Add preview images and author organizations to the day files.

For each paper in data/days/*.json:
  1. arXiv HTML (arxiv.org/html/<id>): organizations from the LaTeXML author
     block, and the list of figures. The preview is the teaser or overview figure
     (see figure_order); a figure made of several panels or drawn in TikZ has no
     single image file, so it is rendered from the PDF, where its caption locates it.
  2. Without an HTML version: the PDF's first page text for organizations, and its
     figures by their captions for the preview.
  3. No usable figure: the largest raster image on pages 1-3, else a crop of page 1.

Results are cached in data/enrich.json, thumbnails go to data/thumbs/<id>.jpg,
and these fields are merged into the day files:
  orgs, thumb, thumb_w, thumb_h
  thumb_kind  "figure", or "page" for the page 1 crop
  thumb_src   URL of the original image, when the preview is an image of the HTML version
Requires Pillow, PyMuPDF and resvg-py (scripts/requirements.txt).

Usage (from the repository root):
    python -I scripts/enrich.py [--limit N] [--delay 1.0]
    python -I scripts/enrich.py --repick-days 30   # choose the previews of recent papers again
"""
import argparse
import functools
import io
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

from PIL import Image, ImageChops

UA = "daily-paper-demo/0.1 (+https://github.com/JiaCheng310/daily-paper)"
THUMB_MAX = (640, 440)
THUMB_VERSION = 1  # raise it when the choice of previews changes: --repick-days redoes older ones
MIN_ASPECT, MAX_ASPECT = 0.55, 3.6  # narrower and wider figures (thin strips) make poor previews
MIN_PX = (300, 120)  # smaller images are logos, icons or single panels

ORG_KW = re.compile(
    r"Universit|Institut|Laborator|\bLabs?\b|College|Academy|Academia|\bInc\b|Corporation|\bCorp\b|"
    r"Company|\bLtd\b|GmbH|Research|Robotics|Technolog|Centre|Center|Hospital|Polytechn|\bTeam\b|"
    r"DeepMind|NVIDIA|Google|\bMeta\b|Microsoft|Amazon|Apple|Tesla|Toyota|Samsung|Huawei|Alibaba|"
    r"Tencent|ByteDance|Baidu|OpenAI|Anthropic|Physical Intelligence|Unitree|AgiBot|Galbot|"
    r"\bETH\b|EPFL|KAIST|\bMIT\b|\bCMU\b|\bUCLA\b|\bNUS\b|\bNTU\b|\bHKU\b|HKUST|\bKTH\b|\bTUM\b|\bUC [A-Z]",
    re.I,
)
TOP_LEVEL = re.compile(
    r"Universit|Institute of Technology|Polytechn|\bETH\b|EPFL|KAIST|DeepMind|NVIDIA|Google|\bMeta\b|"
    r"Microsoft|Amazon|Apple|Tesla|Toyota|Samsung|Huawei|Alibaba|Tencent|ByteDance|Baidu|OpenAI|"
    r"Anthropic|\bInc\b|Corporation|\bLtd\b|GmbH|Company|Academy of Sciences|Shanghai AI Lab|^UC [A-Z]",
    re.I,
)
SUBUNIT = re.compile(
    r"^(Dep(artmen)?t\b|Department|School\b|Faculty|College of|Division|Graduate School|Key Lab|"
    r"State Key|Lab(oratory)? (of|for)|Center for|Centre for|Institute for|Institute of (?!Technology))",
    re.I,
)
EMBEDDED = re.compile(
    r"((?:[A-Z][\w'’.&-]*\s+){0,4}(?:University|Universit[éàaäi]\w*|Institute of Technology|Polytechnic\w*)"
    r"(?:\s+(?:of|de|di|del|degli|für|for)\s+(?:the\s+)?(?:(?:[A-Z][\w'’.&-]*|and|of)(?:\s+|$)){1,7})?)"
)
NOTE_PHRASES = re.compile(
    r"\b(equal (contribution|supervision|advising|advice)s?|co-?first authors?|corresponding authors?|"
    r"project lead(er)?s?|these authors contributed equally( to this work)?|work (was )?done (during|while)[^,;]*)",
    re.I,
)
COMPANY_SUFFIX = re.compile(r"(Co\.?,?\s*)?(Ltd|Inc|LLC|GmbH|Corp|S\.?A)\.?", re.I)
NOT_ORG = re.compile(r"@|https?://|www\.|\b\d{5,6}\b|^\W*$")
CANONICAL = [
    (r"Massachusetts Institute of Technology|^MIT$", "MIT"),
    (r"Carnegie Mellon", "Carnegie Mellon University"),
    (r"Shanghai (Artificial Intelligence|AI) Lab", "Shanghai AI Lab"),
    (r"Google DeepMind|^DeepMind", "Google DeepMind"),
    (r"NVIDIA", "NVIDIA"),
    (r"Horizon Robotics", "Horizon Robotics"),
    (r"Swiss Federal Institute of Technology.*Zurich|ETH Z(u|ü)rich|^ETH$", "ETH Zurich"),
    (r"National University of Singapore|^NUS$", "NUS"),
    (r"Nanyang Technological University|^NTU$", "NTU"),
    (r"Hong Kong University of Science and Technology|^HKUST", "HKUST"),
    (r"^The University of Hong Kong|^University of Hong Kong|^HKU$", "HKU"),
    (r"Korea Advanced Institute of Science and Technology|^KAIST$", "KAIST"),
    (r"Polytechnique F(é|e)d(é|e)rale de Lausanne|^EPFL$", "EPFL"),
    (r"^Chinese University of Hong Kong|^CUHK", "CUHK"),
    (r"^University of Pennsylvania|^UPenn$", "University of Pennsylvania"),
    (r"^Stanford", "Stanford University"),
    (r"^Tsinghua", "Tsinghua University"),
    (r"^Peking University", "Peking University"),
    (r"Shanghai Jiao ?Tong", "Shanghai Jiao Tong University"),
    (r"Technical University of Munich|Technische Universit(ä|a)t M(ü|u)nchen|^TUM$", "TU Munich"),
    (r"Chinese Academy of Sciences", "Chinese Academy of Sciences"),
]
CANONICAL = [(re.compile(p, re.I), name) for p, name in CANONICAL]


def fetch(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read(), resp.geturl()


# ---------------------------------------------------------------- HTML parsing
class LatexmlParser(HTMLParser):
    """Collects affiliation strings, author-block text and figure images."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []  # (tag, classes)
        self.affils = []
        self.figures = []  # {"images": [{src, w, h}], "drawn": inline SVG inside, "caption", "w"}
        self._figure = None
        self._loose = []  # large images outside figures
        self.authors_text = []
        self._affil_depth = None
        self._affil_buf = []
        self._skip_depth = None

    def _classes(self, attrs):
        return set((dict(attrs).get("class") or "").split())

    def handle_starttag(self, tag, attrs):
        cls = self._classes(attrs)
        if tag in ("img", "br", "hr", "meta", "link", "input", "source"):
            self.handle_startendtag(tag, attrs)
            return
        if tag == "object":
            self._graphic(attrs)
        elif tag == "svg" and "ltx_picture" in cls:
            self._graphic(attrs, drawn=True)
        self.stack.append((tag, cls))
        depth = len(self.stack)
        if tag == "figure" and self._figure is None:
            self._figure = {"images": [], "drawn": False, "caption": "", "w": 0, "depth": depth,
                            "is_figure": "ltx_figure" in cls}
        if self._affil_depth is None and ("ltx_role_affiliation" in cls or "ltx_role_address" in cls):
            self._affil_depth, self._affil_buf = depth, []
        if ("ltx_contact_name" in cls or "ltx_ERROR" in cls) and self._skip_depth is None:
            self._skip_depth = depth

    def handle_startendtag(self, tag, attrs):
        if tag == "br":
            if self._in("ltx_authors"):
                self.authors_text.append("\n")
            if self._affil_depth is not None:
                self._affil_buf.append("; ")
            return
        if tag == "img":
            self._graphic(attrs)

    def _graphic(self, attrs, drawn=False):
        a = dict(attrs)
        if not drawn and "ltx_graphics" not in (a.get("class") or ""):
            return
        try:
            w, h = float(a.get("width") or 0), float(a.get("height") or 0)
        except ValueError:
            w, h = 0, 0
        fig = self._figure
        if fig is None:
            if not drawn and w >= MIN_PX[0] and h >= 80 and w / h <= 4.5:
                self._loose.append({"src": a.get("src") or a.get("data") or "", "w": w, "h": h})
        elif not self._in("figcaption"):  # captions hold icons and legend marks
            if drawn:
                fig["drawn"] = fig["drawn"] or w >= 100
            else:
                fig["images"].append({"src": a.get("src") or a.get("data") or "", "w": w, "h": h})
            fig["w"] = max(fig["w"], w)

    def _close_figure(self):
        fig, loose = self._figure, self._loose
        self._figure = None
        if not fig["is_figure"]:
            return
        empty = not fig["images"] and not fig["drawn"]
        # A teaser above the abstract is a plain image, followed by a figure that holds only its
        # caption (\captionof) or by none at all.
        if loose and (empty or not self.figures):
            self.figures.append({"images": loose[-1:], "drawn": False, "w": loose[-1]["w"],
                                 "caption": fig["caption"] if empty else ""})
        if not empty:
            self.figures.append(fig)
        self._loose = []

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                depth = i + 1
                if self._affil_depth is not None and depth <= self._affil_depth:
                    text = re.sub(r"\s+", " ", "".join(self._affil_buf)).strip()
                    if text:
                        self.affils.append(text)
                    self._affil_depth = None
                if self._skip_depth is not None and depth <= self._skip_depth:
                    self._skip_depth = None
                if self._figure is not None and depth <= self._figure["depth"]:
                    self._close_figure()
                del self.stack[i:]
                return

    def handle_data(self, data):
        if self._figure is not None and self._in("figcaption"):
            self._figure["caption"] += data
        if self._skip_depth is not None:
            return
        if self._affil_depth is not None:
            self._affil_buf.append(data)
        if self._in("ltx_authors"):
            self.authors_text.append(data)

    def _in(self, name):
        return any(name == tag or name in cls for tag, cls in self.stack)


# ------------------------------------------------------------ org extraction
def clean_affil(text):
    text = re.sub(r"^\s*Affiliations?\s*:\s*", "", text, flags=re.I)
    text = re.sub(r"\\[A-Za-z]+(?=\s|$)", " ", text)  # LaTeX macros LaTeXML could not expand
    text = re.sub(r"[†‡§¶∗*#♯♮♭⋆★☆✉]", " ", text)
    text = NOTE_PHRASES.sub(" ", text)
    text = re.sub(r"\$|ˆ", "", text)  # TeX leftovers: "Texas A$&$M", "$ˆ1$"
    text = re.sub(r"^\s*thanks\s*:\s*", "", text, flags=re.I)
    # "Weihao YuPeking UniversityCode:" -> split glued words before org / link words
    text = re.sub(r"(?<=[a-z])(?=(University|Universit|Institute|College|Laborator|Project|Code|School)\b)", ", ", text)
    text = re.sub(r"(project page|homepage|website|code)\s*:.*$", "", text, flags=re.I)
    text = re.sub(r"\s*\([^()]*\.(edu|com|org|cn|hk|ac|ai|net)\b[^()]*\)", "", text)  # "(seu.edu.cn)"
    if re.match(r"\s*(this work|supported by|funded by|acknowledg)", text, re.I):
        return ""
    text = re.sub(r"\S+@\S+|https?://\S+", " ", text)
    m = re.search(r"\b(?:are|is) (?:with|at|from) (?:the )?(.*)", text, re.I)
    if m:
        text = m.group(1)
    return re.sub(r"\s+", " ", text).strip(" .;,:")


def pick_org(affil):
    segs = [s.strip(" .") for s in affil.split(",")]
    segs = [re.sub(r"^\(?\d+\)?\s*|^[a-z]\s+(?=[A-Z])|^(and|&)\s+(the\s+)?", "", s).strip() for s in segs]
    # "..., Ltd. Foshan University": a company suffix glued to the next organization
    segs = [re.sub(r"^(Co\.,?\s*)?(Ltd|Inc|LLC|GmbH)\.?\s+(?=[A-Z])", "", s) for s in segs]
    merged = []  # "X Technology Co., Ltd." splits into "X Technology Co" + "Ltd"
    for s in segs:
        if merged and COMPANY_SUFFIX.fullmatch(s):
            merged[-1] = f"{merged[-1]}, {s}"
        else:
            merged.append(s)
    segs = merged
    # "University of California, Berkeley" -> "UC Berkeley"
    for i, s in enumerate(segs[:-1]):
        if re.fullmatch(r"(The )?University of California", s, re.I) and segs[i + 1]:
            return "UC " + segs[i + 1]
    cands = [s for s in segs if s and ORG_KW.search(s) and not NOT_ORG.search(s) and len(s) <= 120]
    if not cands:
        return None
    top = [s for s in cands if TOP_LEVEL.search(s) and not SUBUNIT.search(s)]
    plain = [s for s in cands if not SUBUNIT.search(s)]
    choice = top[0] if top else (plain or cands)[-1]
    # "Department of X (DEI) at the University of Padova" -> "University of Padova"
    if SUBUNIT.search(choice) or " at " in choice:
        m = EMBEDDED.search(choice)
        if m:
            choice = re.sub(r"\s+(and|of)$", "", m.group(1).strip())
    return choice


def canonical(org):
    org = re.sub(r"\s+", " ", org)
    org = re.sub(r"^The\s+", "", org).strip()
    org = re.sub(r",?\s*(Co\.?,?\s*)?(Ltd|Inc|LLC|GmbH|Corp)\.?$", "", org).strip(" ,.")
    for rx, name in CANONICAL:
        if rx.search(org):
            return name
    return org


def orgs_from_affils(affils):
    out = []
    for raw in affils:
        for part in re.split(r";|\n|\s{2,}", clean_affil(raw)):
            part = part.strip()
            if not part:
                continue
            org = pick_org(part)
            if org:
                org = canonical(org)
                if org.lower() not in {o.lower() for o in out}:
                    out.append(org)
    return out


def orgs_from_text(text):
    """Fallback for free text (author block without tags, PDF first page)."""
    raw = [ln.strip() for ln in text.split("\n")]
    lines = []  # rejoin names broken across PDF lines ("... University of Science" + "and Technology")
    for ln in raw:
        if lines and lines[-1] and re.match(r"(and|of|for|de|di|the|&)\b", ln):
            lines[-1] = f"{lines[-1]} {ln}"
        else:
            lines.append(ln)
    lines = [part.strip() for ln in lines for part in ln.split(";")]
    return orgs_from_affils([ln for ln in lines if ln and ORG_KW.search(ln) and len(ln) <= 600])


def compute_orgs(kind, affils):
    return orgs_from_affils(affils) if kind == "tagged" else orgs_from_text("\n".join(affils))


# --------------------------------------------------- ROR names and logos
ROR_API = "https://api.ror.org/v2/organizations"
# Companies are poorly covered by ROR's affiliation matcher; map them directly.
COMPANY_DOMAINS = [
    (r"^Google DeepMind$|^DeepMind$", "Google DeepMind", "deepmind.google"),
    (r"^Google( Research)?$", "Google", "google.com"),
    (r"^NVIDIA", "NVIDIA", "nvidia.com"),
    (r"^Meta( AI| FAIR| Reality Labs)?$|^FAIR$", "Meta", "meta.com"),
    (r"^Microsoft", "Microsoft", "microsoft.com"),
    (r"^Amazon", "Amazon", "amazon.com"),
    (r"^Apple$", "Apple", "apple.com"),
    (r"^OpenAI$", "OpenAI", "openai.com"),
    (r"^Anthropic$", "Anthropic", "anthropic.com"),
    (r"^Disney Research", "Disney Research", "disneyresearch.com"),
    (r"^Toyota Research Institute", "Toyota Research Institute", "tri.global"),
    (r"^Boston Dynamics", "Boston Dynamics", "bostondynamics.com"),
    (r"^Physical Intelligence", "Physical Intelligence", "physicalintelligence.company"),
    (r"^Tesla", "Tesla", "tesla.com"),
    (r"^Huawei", "Huawei", "huawei.com"),
    (r"^Alibaba|^DAMO Academy", "Alibaba", "alibaba.com"),
    (r"^Tencent", "Tencent", "tencent.com"),
    (r"^ByteDance", "ByteDance", "bytedance.com"),
    (r"^Baidu", "Baidu", "baidu.com"),
    (r"^Samsung", "Samsung", "samsung.com"),
    (r"^Intel( Labs)?$", "Intel", "intel.com"),
    (r"^Sony", "Sony", "sony.com"),
    (r"^Qualcomm", "Qualcomm", "qualcomm.com"),
    (r"^Bosch", "Bosch", "bosch.com"),
    (r"^Unitree", "Unitree", "unitree.com"),
    (r"^AgiBot", "AgiBot", "agibot.com"),
    (r"^Galbot", "Galbot", "galbot.com"),
    (r"^Horizon Robotics", "Horizon Robotics", "horizon.auto"),
    (r"^Shanghai AI Lab$", "Shanghai AI Lab", "shlab.org.cn"),
    (r"^Skild", "Skild AI", "skild.ai"),
    (r"^Figure AI", "Figure AI", "figure.ai"),
]
COMPANY_DOMAINS += [
    (r"^NEC Lab", "NEC Labs", "nec-labs.com"),
    (r"^Mitsubishi Electric Research|^MERL$", "MERL", "merl.com"),
    (r"^Honda Research Institute", "Honda Research Institute", "honda-ri.com"),
    (r"^Naver Labs", "NAVER LABS", "naverlabs.com"),
    (r"^Adobe", "Adobe", "adobe.com"),
    (r"^IBM", "IBM", "ibm.com"),
    (r"^Siemens", "Siemens", "siemens.com"),
    (r"^Hyundai", "Hyundai", "hyundai.com"),
    (r"^Agility Robotics", "Agility Robotics", "agilityrobotics.com"),
]
COMPANY_DOMAINS = [(re.compile(p, re.I), name, dom) for p, name, dom in COMPANY_DOMAINS]
# Short display names produced by CANONICAL, looked up in ROR by their full names.
LOOKUP_NAMES = {
    "MIT": "Massachusetts Institute of Technology",
    "NUS": "National University of Singapore",
    "NTU": "Nanyang Technological University",
    "HKU": "University of Hong Kong",
    "HKUST": "Hong Kong University of Science and Technology",
    "KAIST": "Korea Advanced Institute of Science and Technology",
    "CUHK": "Chinese University of Hong Kong",
    "EPFL": "École Polytechnique Fédérale de Lausanne",
    "TU Munich": "Technical University of Munich",
    "ETH Zurich": "ETH Zurich",
}


def _host(url):
    host = urllib.parse.urlparse(url if "://" in url else f"https://{url}").hostname or ""
    return host.removeprefix("www.")


COUNTRY_ALIASES = {"usa": "united states", "us": "united states", "united states of america": "united states",
                   "uk": "united kingdom", "england": "united kingdom", "korea": "south korea",
                   "republic of korea": "south korea", "prc": "china", "hong kong sar": "hong kong"}
GREATER_CHINA = {"china", "hong kong", "macao", "macau"}


def same_country(a, b):
    a, b = (COUNTRY_ALIASES.get(x.lower(), x.lower()) for x in (a, b))
    return a == b or (a in GREATER_CHINA and b in GREATER_CHINA)


def ror_lookup(name, country=""):
    """Return (display_name, ror_id, domain) or None. Accepts only confident matches; with a
    country (from the model), a match in another country is rejected (EIT Ningbo is not EIT NZ)."""
    q = urllib.parse.urlencode({"affiliation": name})
    items = json.loads(fetch(f"{ROR_API}?{q}", timeout=30)[0]).get("items", [])
    org = next((it["organization"] for it in items if it.get("chosen")), None)
    if org is None:  # exact match on an official name (not alias / acronym) via search
        q = urllib.parse.urlencode({"query": name})
        for cand in json.loads(fetch(f"{ROR_API}?{q}", timeout=30)[0]).get("items", [])[:10]:
            official = {n["value"].lower() for n in cand.get("names", [])
                        if {"ror_display", "label"} & set(n.get("types", []))}
            if name.lower() in official:
                org = cand
                break
    if org is None:
        return None
    countries = {loc.get("geonames_details", {}).get("country_name", "") for loc in org.get("locations", [])}
    if country and countries and not any(same_country(country, c) for c in countries):
        return None
    display = next((n["value"] for n in org.get("names", []) if "ror_display" in n.get("types", [])), name)
    m = re.fullmatch(r"(.*?)\s*\(([^()]+)\)", display)
    if m and m.group(2) in countries:  # "Horizon Robotics (China)" -> "Horizon Robotics"
        display = m.group(1)
    domain = (org.get("domains") or [""])[0]
    if not domain:
        site = next((l["value"] for l in org.get("links", []) if l.get("type") == "website"), "")
        domain = _host(site) if site else ""
    return display, org["id"].rsplit("/", 1)[-1], domain


LINK_TAG = re.compile(r"<link\b[^>]*>", re.I)
LOGO_MIN_PX = 48   # smaller icons look blurry at 22 CSS px on high-DPI screens
LOGO_SAVE_PX = 96


def _attr(tag, name):
    m = re.search(rf"\b{name}\s*=\s*[\"']([^\"']+)[\"']", tag, re.I)
    return m.group(1) if m else ""


def icon_candidates(domain):
    """Site icon URLs, largest declared first, then common fallbacks."""
    found = []
    try:
        html, final = fetch(f"https://{domain}/", timeout=20)
        for tag in LINK_TAG.findall(html[:400_000].decode("utf-8", "replace")):
            rel, href = _attr(tag, "rel").lower(), _attr(tag, "href")
            if "icon" not in rel or "mask-icon" in rel or not href or href.startswith("data:"):
                continue
            if href.lower().split("?")[0].endswith(".svg"):
                continue  # raster only: SVGs from third parties are not stored
            sizes = [int(x) for x in re.findall(r"(\d+)x\d+", _attr(tag, "sizes"))]
            size = max(sizes, default=180 if "apple-touch" in rel else 0)
            found.append((size, urllib.parse.urljoin(final, href)))
    except Exception:
        pass
    urls = [u for _, u in sorted(found, key=lambda x: -x[0])]
    urls += [f"https://{domain}/apple-touch-icon.png",
             f"https://www.google.com/s2/favicons?domain={domain}&sz=128",
             f"https://icons.duckduckgo.com/ip3/{domain}.ico"]
    return list(dict.fromkeys(urls))


def fetch_logo(domain, logos_dir):
    slug = re.sub(r"[^a-z0-9.-]", "", domain.lower())
    if not slug:
        return None
    path = logos_dir / f"{slug}.png"
    if path.exists():
        return path
    best = None
    for url in icon_candidates(slug):
        try:
            data, _ = fetch(url, timeout=20)
            img = Image.open(io.BytesIO(data))
            if getattr(img, "ico", None):  # pick the largest frame of an .ico
                img.size = max(img.ico.sizes())
            img.load()
        except Exception:
            continue
        side = min(img.size)
        if side >= LOGO_MIN_PX and (best is None or side > min(best.size)):
            best = img
        if side >= LOGO_SAVE_PX:
            break
    if best is None:
        return None
    best = best.convert("RGBA")
    best.thumbnail((LOGO_SAVE_PX, LOGO_SAVE_PX), Image.LANCZOS)
    best.save(path, "PNG", optimize=True)
    return path


def resolve_org(name, org_cache, logos_dir, online=True, country=""):
    """Map an extracted organization name to {name, logo?, ror?}, cached by name (and country)."""
    key = f"{name.lower()}|{country.lower()}" if country else name.lower()
    if key in org_cache:
        return org_cache[key]
    display, ror_id, domain = canonical(name), None, ""
    for rx, cname, cdomain in COMPANY_DOMAINS:
        if rx.search(display):
            display, domain = cname, cdomain
            break
    else:
        if online:
            short = display in LOOKUP_NAMES
            try:
                hit = ror_lookup(LOOKUP_NAMES.get(display, display), country)
                time.sleep(0.3)
            except Exception as exc:
                print(f"  ROR failed for {name!r}: {exc}", file=sys.stderr)
                return {"name": display}
            if hit:
                ror_name, ror_id, domain = hit
                # ROR's name cleans up noisy extractions ("Horizon Robotics HoloBrain Team"),
                # but keep established short forms ("UC Berkeley", "NUS").
                if not short and len(ror_name) <= len(display):
                    display = ror_name
    record = {"name": display}
    if ror_id:
        record["ror"] = ror_id
    if domain:
        record["domain"] = domain
        logo = fetch_logo(domain, logos_dir) if online else None
        if logo:
            record["logo"] = f"data/logos/{logo.name}"
    if online:
        org_cache[key] = record
    return record


# ----------------------------------------------------------------- previews
CAPTION_START = re.compile(r"\s*Fig(?:ure|\.)?\s*(\d+)\s*([:.|\u2014\u2013-]?)\s", re.I)
OVERVIEW = re.compile(r"overview|pipeline|architecture|our framework|framework of|workflow|teaser|illustration of|schematic|"
                      r"\bwe (propose|introduce|present)\b|paradigm|our (method|approach|system|model)\b", re.I)
RESULTS = re.compile(r"accurac|ablation|performance|success rates?|\bloss(es)?\b|curves?\b|frontier|trade-?off|"
                     r"cosine|\bvs\.?\b|versus|distribution of|correlation|scor(e|es|ing)\b|results\b|speedup|"
                     r"sensitivity|histogram|outperform|failure", re.I)


def figure_order(figures):
    """The first figures, best preview first: Figure 1, unless it is a small one beside the
    text or a results plot and an overview of the method follows."""
    def cost(item):
        n, fig = item
        lead = fig["caption"][:160]  # the first sentence says what the figure is
        c = float(n)
        if OVERVIEW.search(lead) or OVERVIEW.search(" ".join(im["src"] for im in fig["images"])):
            c -= 0.9  # not enough to go before a good Figure 1
        elif RESULTS.search(lead):
            c += 1.5
        if 0 < fig["w"] < MIN_PX[0]:
            c += 1.5
        if fig["images"] and fig["images"][0]["w"] > 3.2 * fig["images"][0]["h"]:  # a strip
            c += 1
        return c
    return [fig for _, fig in sorted(enumerate(figures[:6]), key=cost)]


def trim(img):
    """Cut away white margins, leaving a small one."""
    diff = ImageChops.difference(img, Image.new("RGB", img.size, (255, 255, 255))).convert("L")
    box = diff.point(lambda v: 255 if v > 12 else 0).getbbox()
    if not box:
        return img
    pad = max(img.size) // 100
    return img.crop((max(box[0] - pad, 0), max(box[1] - pad, 0),
                     min(box[2] + pad, img.width), min(box[3] + pad, img.height)))


def to_rgb(data):
    """Decode an image file (raster or SVG) on a white background, without its margins."""
    if b"<svg" in data[:4000]:
        import resvg_py  # imported lazily, like pymupdf

        svg = data.decode("utf-8", "replace")
        # dpi: arXiv's SVGs are sized in pt, which the default of 0 turns into nothing
        data = resvg_py.svg_to_bytes(svg_string=svg, width=2 * THUMB_MAX[0], dpi=96, background="#ffffff")
    img = Image.open(io.BytesIO(data))
    img.load()
    if img.mode in ("RGBA", "LA", "PA", "P"):
        img = img.convert("RGBA")
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[-1])
        img = bg
    return trim(img.convert("RGB"))


def usable(img, max_aspect=MAX_ASPECT):
    return img.width >= MIN_PX[0] and img.height >= MIN_PX[1] and MIN_ASPECT <= img.width / img.height <= max_aspect


@functools.lru_cache(maxsize=1)
def open_pdf(pid):
    import pymupdf  # imported lazily: only needed when the HTML version does not suffice

    data, _ = fetch(f"https://arxiv.org/pdf/{pid}", timeout=120)
    return pymupdf.open(stream=data, filetype="pdf")


def render(page, rect):
    import pymupdf

    zoom = 2 * THUMB_MAX[0] / rect.width
    return to_rgb(page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=rect).tobytes("png"))


def pdf_captions(doc):
    """{figure number: (page number, caption box, caption text)} of the first pages."""
    found = {}
    for pno in range(min(12, len(doc))):
        for x0, y0, x1, y1, text, *_ in doc[pno].get_text("blocks"):
            m = CAPTION_START.match(text)
            # "Fig. 2 shows ..." can be a sentence: "Fig. 2: ..." goes before it
            if m and (m[1] not in found or (m[2] and not found[m[1]][3])):
                found[m[1]] = (pno, (x0, y0, x1, y1), re.sub(r"\s+", " ", text), m[2])
    return {number: caption[:3] for number, caption in found.items()}


def pdf_figure(doc, pno, caption):
    """Render the graphics above a caption, up to the body text over them; None if there are none."""
    import pymupdf

    page = doc[pno]
    cap, width = pymupdf.Rect(caption), page.rect.width
    # The columns the figure may cover: the whole page, or those of its caption.
    left, right = page.rect.x0, page.rect.x1
    if cap.x1 < width * 0.53:
        right = max(cap.x1 + 12, width / 2)
    elif cap.x0 > width * 0.47:
        left = min(cap.x0 - 12, width / 2)
    elif cap.x0 > width * 0.3 and cap.x1 > width * 0.8:  # beside the text (wrapfig)
        left = cap.x0 - 12

    blocks = [(pymupdf.Rect(b[:4]), b[4]) for b in page.get_text("blocks") if b[6] == 0]
    graphics = [pymupdf.Rect(i["bbox"]) for i in page.get_image_info()]
    graphics += [r for r in page.cluster_drawings() if r.height > 3 or r.width < 40]  # no rules
    graphics = [r & page.rect for r in graphics if r.get_area() < 0.8 * page.rect.get_area()]
    graphics = [r for r in graphics if r.y1 <= cap.y0 + 6 and r.x0 >= left - 6 and r.x1 <= right + 6]

    def is_text(rect, text):  # a paragraph, caption, page header or author line
        if pno == 0 and re.search(r"://|@[\w-]+\.|Universit|Institute", text):
            return True
        words = text.split()
        inside = any((rect & g).get_area() > 0.5 * rect.get_area() for g in graphics)
        return len(words) >= 60 or not inside and (len(words) >= 25 or CAPTION_START.match(text) or
                               re.match(r"Table \d+[:.]", text) or (rect.y0 < 0.07 * page.rect.height))
    top = max([r.y1 for r, text in blocks if r.y1 <= cap.y0 + 2 and r.x1 > left and r.x0 < right
               and is_text(r, text)], default=page.rect.y0)
    below = pymupdf.Rect(page.rect.x0, top, page.rect.x1, cap.y0)
    graphics = [r & below for r in graphics if r.y1 > top + 20]
    if not graphics:
        return None
    region = graphics[0]
    for r in graphics[1:]:
        region |= r
    for r, text in blocks:  # labels around the graphics
        if r.y0 >= max(top, region.y0 - 25) - 1 and r.y1 <= cap.y0 + 2 and r.x0 >= left and r.x1 <= right:
            region |= r
    region = (region + (-3, -3, 3, 3)) & below
    if region.width < 60 or region.height < 40:
        return None
    return render(page, region)


def pdf_fallback(doc):
    """(image, kind): the largest raster image on pages 1-3, else the top of page 1."""
    import pymupdf

    best, best_area = None, 0
    for pno in range(min(3, len(doc))):
        for info in doc[pno].get_image_info():
            rect = pymupdf.Rect(info["bbox"]) & doc[pno].rect
            w, h = info["width"], info["height"]
            if w >= 300 and h >= 150 and rect.width >= 120 and MIN_ASPECT <= w / h <= MAX_ASPECT \
                    and rect.get_area() > best_area:
                best, best_area = (doc[pno], rect), rect.get_area()
    if best:
        return render(*best), "figure"
    page = doc[0]
    top = pymupdf.Rect(page.rect.x0, page.rect.y0, page.rect.x1, page.rect.y0 + page.rect.height * 0.55)
    return render(page, top), "page"


def pick_preview(pid, figures, base_url):
    """(image, kind, source URL or None) of the paper's preview. `figures` come from the HTML
    version (URLs relative to base_url), or are None without one."""
    spare = None  # a figure of poor shape, still better than the first page
    captions = None
    if figures is None:
        captions = pdf_captions(open_pdf(pid))
        figures = [{"images": [], "drawn": True, "caption": captions[n][2], "w": 0}
                   for n in sorted(captions, key=int)]
    elif figures and figures[0]["caption"].strip().startswith("Figure 2"):  # the HTML lacks Figure 1
        figures = [{"images": [], "drawn": True, "caption": "Figure 1: ", "w": 0}] + figures
    for fig in figure_order(figures):
        src = None
        try:
            if len(fig["images"]) == 1 and not fig["drawn"] and fig["images"][0]["src"]:
                # e.g. https://arxiv.org/html/2611.34936 + "2611.34936v1/x1.png"
                src = urllib.parse.urljoin(base_url, fig["images"][0]["src"])
                time.sleep(0.5)
                img = to_rgb(fetch(src)[0])
            else:
                number = CAPTION_START.search(fig["caption"])
                if captions is None:
                    captions = {}  # stays so without a PDF: do not ask for it for each figure
                    time.sleep(0.5)
                    captions = pdf_captions(open_pdf(pid))
                if not number or number[1] not in captions:
                    continue
                img = pdf_figure(open_pdf(pid), *captions[number[1]][:2])
        except Exception as exc:
            if isinstance(exc, (urllib.error.URLError, TimeoutError, ConnectionError)) and getattr(exc, "code", 0) != 404:
                raise  # arXiv busy or unreachable: a later run tries the paper again
            print(f"  {pid} figure failed {src or fig['caption'][:40]!r}: {exc}", file=sys.stderr)
            continue
        if img is None:
            continue
        if usable(img):
            return img, "figure", src
        if spare is None and usable(img, 6):
            spare = img, "figure", src
    if spare:
        return spare
    img, kind = pdf_fallback(open_pdf(pid))
    return img, kind, None


def from_html(pid):
    try:
        html, final_url = fetch(f"https://arxiv.org/html/{pid}")
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    parser = LatexmlParser()
    parser.feed(html.decode("utf-8", "replace"))
    affils, kind = list(dict.fromkeys(parser.affils)), "tagged"
    orgs = compute_orgs(kind, affils)
    if not orgs:
        affils, kind = ["".join(parser.authors_text)], "text"
        orgs = compute_orgs(kind, affils)
    return {"orgs": orgs, "affils": affils, "kind": kind, "source": "html",
            "figures": parser.figures, "base_url": final_url}


def from_pdf(pid):
    first = open_pdf(pid)[0].get_text("text")
    head = re.split(r"\n\s*Abstract\b|\nABSTRACT\b", first, maxsplit=1)[0]
    return {"orgs": compute_orgs("text", [head]), "affils": [head], "kind": "text", "source": "pdf",
            "figures": None, "base_url": None}


def same_picture(img, path):
    """Whether the stored thumbnail shows img already (up to JPEG noise)."""
    if not path.exists():
        return False
    old = Image.open(path).convert("RGB")
    if old.size != img.size:
        return False
    small = (max(img.width // 4, 1), max(img.height // 4, 1))
    diff = ImageChops.difference(old.resize(small, Image.BOX), img.resize(small, Image.BOX))
    return max(high for _, high in diff.getextrema()) < 40


def set_thumb(entry, pid, thumbs, preview):
    img, kind, src = preview
    img.thumbnail(THUMB_MAX, Image.LANCZOS)
    path = thumbs / f"{pid}.jpg"
    if not same_picture(img, path):
        img.save(path, "JPEG", quality=76, optimize=True, progressive=True)
    entry.pop("thumb_src", None)
    entry.update(thumb=f"data/thumbs/{pid}.jpg", w=img.width, h=img.height, thumb_kind=kind, thumb_v=THUMB_VERSION)
    if src:
        entry["thumb_src"] = src


# --------------------------------------------------------------------- main
ORG_WORDS = re.compile(r"Universit|Institut|College|Laborator|Academy|Polytechn|Hospital", re.I)


def plausible_org(rec, kind):
    """Drop fragments: verified orgs always pass; free-text ones need an org word."""
    if rec.get("ror") or rec.get("domain"):
        return True
    name = rec["name"]
    if not name or name[0].islower() or SUBUNIT.search(name):
        return False
    if not re.search(r"[a-z]", name) and len(name.split()) > 2:  # "HKU SJTU HKUST (GZ) SZU"
        return False
    return kind == "tagged" or bool(ORG_WORDS.search(name))


def merge(data_dir, cache, online=True):
    """Write orgs and previews into the day files. Organizations come from the model
    (data/llm.json, written by summarize_gemini.py) when it found any, else from the rules."""
    llm_path = data_dir / "llm.json"
    llm = json.loads(llm_path.read_text()) if llm_path.exists() else {}
    logos_dir = data_dir / "logos"
    logos_dir.mkdir(parents=True, exist_ok=True)
    org_path = data_dir / "orgs.json"
    org_cache = json.loads(org_path.read_text()) if org_path.exists() else {}
    for path in sorted((data_dir / "days").glob("*.json")):
        day = json.loads(path.read_text())
        for paper in day["papers"]:
            info = cache.get(paper["id"])
            if not info:
                continue
            ai = llm.get(paper["id"], {}).get("orgs")
            names = [(o["name"], o.get("country", "")) for o in ai] if ai else [(n, "") for n in info.get("orgs", [])]
            kind = "tagged" if ai else info.get("kind", "tagged")
            orgs, seen = [], set()
            for name, country in names:
                rec = resolve_org(name, org_cache, logos_dir, online, country)
                if not plausible_org(rec, kind):
                    continue
                if rec["name"].lower() not in seen:
                    seen.add(rec["name"].lower())
                    orgs.append({k: v for k, v in rec.items() if k in ("name", "logo", "ror")})
            paper["orgs"] = orgs
            if info.get("thumb"):
                paper["thumb"], paper["thumb_w"], paper["thumb_h"] = info["thumb"], info["w"], info["h"]
            else:
                for key in ("thumb", "thumb_w", "thumb_h"):
                    paper.pop(key, None)
            for key in ("thumb_kind", "thumb_src"):
                if info.get(key):
                    paper[key] = info[key]
                else:
                    paper.pop(key, None)
        path.write_text(json.dumps(day, ensure_ascii=False, indent=1))
        org_path.write_text(json.dumps(org_cache, ensure_ascii=False, indent=1, sort_keys=True))
    # popular.json keeps copies of papers: give it the updated versions too.
    popular_path = data_dir / "popular.json"
    if popular_path.exists():
        current = {p["id"]: p for path in (data_dir / "days").glob("*.json")
                   for p in json.loads(path.read_text())["papers"]}
        popular = json.loads(popular_path.read_text())
        for period in popular.get("periods", {}).values():
            period["papers"] = [current.get(p["id"], p) for p in period["papers"]]
        popular_path.write_text(json.dumps(popular, ensure_ascii=False, indent=1))
    used = {Path(rec["logo"]).name for rec in org_cache.values() if rec.get("logo")}
    for f in logos_dir.glob("*.png"):  # logos of organizations no longer referenced
        if f.name not in used:
            f.unlink()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data")
    ap.add_argument("--limit", type=int, default=0, help="process at most N papers (0 = all)")
    ap.add_argument("--top", type=int, default=40, help="per day, only the N most popular papers (0 = all)")
    ap.add_argument("--delay", type=float, default=1.0, help="seconds between papers")
    ap.add_argument("--refresh", action="store_true", help="ignore the cache")
    ap.add_argument("--renorm", action="store_true", help="recompute orgs from cached affiliations (no arXiv requests)")
    ap.add_argument("--merge", action="store_true", help="only merge cached data into the day files (after summarize_gemini.py)")
    ap.add_argument("--offline", action="store_true", help="skip ROR and logo lookups")
    ap.add_argument("--refresh-logos", action="store_true", help="re-fetch all organization logos")
    ap.add_argument("--repick-days", type=int, default=0,
                    help="choose the previews of cached papers from the newest N days again (organizations stay)")
    ap.add_argument("--max-minutes", type=float, default=0, help="start no paper after this long (0 = no limit)")
    args = ap.parse_args()
    started = time.monotonic()
    data_dir = Path(args.data)
    thumbs = data_dir / "thumbs"
    thumbs.mkdir(parents=True, exist_ok=True)
    cache_path = data_dir / "enrich.json"
    cache = {} if args.refresh or not cache_path.exists() else json.loads(cache_path.read_text())

    if args.refresh_logos:
        org_path = data_dir / "orgs.json"
        org_cache = json.loads(org_path.read_text()) if org_path.exists() else {}
        logos_dir = data_dir / "logos"
        logos_dir.mkdir(parents=True, exist_ok=True)
        for f in logos_dir.glob("*.png"):
            f.unlink()
        for rec in org_cache.values():
            rec.pop("logo", None)
            if rec.get("domain"):
                logo = fetch_logo(rec["domain"], logos_dir)
                if logo:
                    rec["logo"] = f"data/logos/{logo.name}"
        org_path.write_text(json.dumps(org_cache, ensure_ascii=False, indent=1, sort_keys=True))
        print(f"logos: {sum('logo' in r for r in org_cache.values())} of "
              f"{sum('domain' in r for r in org_cache.values())} organizations with a site", flush=True)

    if args.merge:
        merge(data_dir, cache, online=not args.offline)
        print("merged", flush=True)
        return

    if args.renorm or args.refresh_logos:
        for entry in cache.values():
            if "affils" in entry:
                entry["orgs"] = compute_orgs(entry.get("kind", "tagged"), entry["affils"])
        cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=1))
        merge(data_dir, cache, online=not args.offline)
        print("renormalized and merged", flush=True)
        return

    ids, repick = [], set()  # repick: cached papers of the newest --repick-days days with an older preview
    for n, path in enumerate(sorted((data_dir / "days").glob("*.json"), reverse=True)):
        papers = json.loads(path.read_text())["papers"]
        old = [p["id"] for p in papers if n < args.repick_days and p["id"] in cache
               and cache[p["id"]].get("thumb_v") != THUMB_VERSION]
        repick.update(old)
        if args.top:  # only each day's most popular papers (the ones the site shows first)
            ranked = sorted(papers, key=lambda p: -(p.get("heat") or 0))
            papers = ranked[: args.top]
            for section in {s for p in ranked for s in p.get("sections") or []}:  # e.g. the RL list
                papers += [p for p in ranked if section in p.get("sections", [])][:10]  # a section shows 10
        ids += [p["id"] for p in papers] + old
    todo = [pid for pid in dict.fromkeys(ids) if pid not in cache or pid in repick]
    if args.limit:
        todo = todo[: args.limit]
    print(f"{len(todo)} papers to enrich ({len(cache)} cached, {sum(pid in cache for pid in todo)} to repick)", flush=True)

    for n, pid in enumerate(todo, 1):
        if args.max_minutes and time.monotonic() - started > 60 * args.max_minutes:
            print(f"stopped after {args.max_minutes:g} minutes, {len(todo) - n + 1} papers left", flush=True)
            break
        try:
            info = from_html(pid)
            if info is None or (not info["orgs"] and pid not in cache):
                time.sleep(args.delay)
                pdf = from_pdf(pid)
                if info is None:
                    info = pdf
                else:
                    info.update(orgs=pdf["orgs"], affils=pdf["affils"], kind=pdf["kind"], source="html+pdf")
            preview = pick_preview(pid, info["figures"], info["base_url"])
            if pid in cache:  # repick: only the preview changes
                entry = dict(cache[pid])
            else:
                entry = {key: info[key] for key in ("orgs", "affils", "kind", "source")}
            set_thumb(entry, pid, thumbs, preview)
        except Exception as exc:
            print(f"[{n}/{len(todo)}] {pid} FAILED: {exc}", flush=True)
            time.sleep(args.delay)
            continue
        cache[pid] = entry
        cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=1))
        print(f"[{n}/{len(todo)}] {pid} {info['source']} {entry['thumb_kind']} orgs={entry['orgs'][:4]}", flush=True)
        time.sleep(args.delay)

    merge(data_dir, cache, online=not args.offline)
    print("merged into day files", flush=True)


if __name__ == "__main__":
    main()
