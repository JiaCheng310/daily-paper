"""arXiv metadata and keyword tags, used by fetch_hot.py."""
import re
import xml.etree.ElementTree as ET

ATOM = "{http://www.w3.org/2005/Atom}"
ARXIV = "{http://arxiv.org/schemas/atom}"

CATEGORY_NAMES = {
    "cs.RO": ("Robotics", "机器人"),
    "cs.CV": ("Computer Vision and Pattern Recognition", "计算机视觉"),
    "cs.LG": ("Machine Learning", "机器学习"),
    "cs.AI": ("Artificial Intelligence", "人工智能"),
    "cs.CL": ("Computation and Language", "计算语言学"),
    "cs.HC": ("Human-Computer Interaction", "人机交互"),
    "cs.MA": ("Multiagent Systems", "多智能体系统"),
    "cs.GR": ("Graphics", "图形学"),
    "cs.SY": ("Systems and Control", "系统与控制"),
    "eess.SY": ("Systems and Control", "系统与控制"),
    "eess.IV": ("Image and Video Processing", "图像与视频处理"),
    "math.OC": ("Optimization and Control", "优化与控制"),
}

# (pattern, weight, tag): the four tags of most weight are kept.
RULES = [
    (r"vision[- ]language[- ]action|\bVLAs?\b", 3.0, "VLA"),
    (r"world (action )?models?", 2.0, "world model"),
    (r"dexter", 2.0, "dexterous"),
    (r"manipulat", 2.0, "manipulation"),
    (r"humanoid", 2.0, "humanoid"),
    (r"sim[- ]?(to|2)[- ]?real", 2.0, "sim2real"),
    (r"grasp", 1.5, "grasping"),
    (r"imitation learning|behaviou?r cloning|demonstrations?", 1.5, "imitation"),
    (r"diffusion polic|flow[- ]matching polic", 1.5, "diffusion policy"),
    (r"locomotion|legged|quadruped", 1.5, "locomotion"),
    (r"embodied", 1.5, "embodied"),
    (r"reinforcement learning|\bRL\b", 1.0, "RL"),
    (r"\bVLMs?\b|\bLLMs?\b|vision[- ]language model|foundation model", 1.0, "VLM/LLM"),
    (r"teleoperat", 1.0, "teleop"),
    (r"tactile", 1.0, "tactile"),
    (r"navigation", 0.8, "navigation"),
    (r"benchmark", 0.5, "benchmark"),
    (r"\bUAVs?\b|drone|quadrotor|aerial", -1.5, "aerial"),
    (r"autonomous driving|\bvehicles?\b", -1.0, "driving"),
]
COMPILED = [(re.compile(p, re.I), w, t) for p, w, t in RULES]
GITHUB_RE = re.compile(r"https?://github\.com/[\w.-]+/[\w.-]+", re.I)


def clean(text):
    return re.sub(r"\s+", " ", text or "").strip()


def keyword_tags(paper):
    """Tags until the summarizer has written better ones."""
    text = f"{paper['title']} {paper['abstract']}"
    tags = [(weight, tag) for rx, weight, tag in COMPILED if rx.search(text)]
    return [tag for _, tag in sorted(tags, key=lambda x: -x[0])][:4]


def parse_arxiv(xml_bytes):
    root = ET.fromstring(xml_bytes)
    papers = []
    for entry in root.findall(f"{ATOM}entry"):
        abs_url = entry.findtext(f"{ATOM}id", "")
        match = re.search(r"abs/([^v]+)(v\d+)?$", abs_url)
        if not match:
            continue
        primary = entry.find(f"{ARXIV}primary_category")
        cats = [c.get("term") for c in entry.findall(f"{ATOM}category")]
        primary_term = primary.get("term") if primary is not None else (cats[0] if cats else "")
        cats = [primary_term] + [c for c in cats if c != primary_term]
        paper = {
            "id": match.group(1),
            "title": clean(entry.findtext(f"{ATOM}title")),
            "authors": [clean(a.findtext(f"{ATOM}name")) for a in entry.findall(f"{ATOM}author")],
            "abstract": clean(entry.findtext(f"{ATOM}summary")),
            "primary": primary_term,
            "categories": cats,
            "published": entry.findtext(f"{ATOM}published", ""),
            "updated": entry.findtext(f"{ATOM}updated", ""),
            "comment": clean(entry.findtext(f"{ARXIV}comment")),
        }
        code = GITHUB_RE.search(f"{paper['abstract']} {paper['comment']}")
        if code:
            paper["code_url"] = code.group(0).rstrip(".")
        papers.append(paper)
    return papers
