"""Phase 9: the skill gap list. Pure rules, no LLM, and it never changes a score.

A gap is a skill the job asks for that the skill match marked "missing" or "partial".
For every gap we say, in plain words:
  skill, importance, what the job's own words say (quote), the level the job asks for,
  what the student is known to have now, how big the gap is, what it builds on,
  and a rough effort estimate.

Honest limits (also shown to the student):
  * "missing" means "not found in the text we could read", not "you lack it".
  * The job rarely states a level; when it does not, the level is "not stated", never guessed.
  * The current level is "not provided" when the resume does not mention the skill. Proficiency is
    only known after a skill assessment (a later phase).
  * Effort is a rough rule of thumb, not a promise.
"""
import re

from app.matching.catalog import get_catalog

ENGINE_VERSION = "gaps-v1"

IMPORTANCE_WEIGHT = {"required": 3.0, "preferred": 1.5, "soft": 1.0}
SEVERITY = {"missing": 1.0, "partial": 0.5}
# Rough weeks of regular study to reach a working level (illustrative, editable here)
BASE_WEEKS = {("technical", "missing"): 3.0, ("technical", "partial"): 1.5, ("soft", "missing"): 2.0, ("soft", "partial"): 1.0}

_LEVEL_CUES = [
    ("advanced", re.compile(r"\b(advanced|expert|expertise|deep|strong|proven|extensive|solid|proficient|proficiency)\b", re.I)),
    ("basic", re.compile(r"\b(basic|familiar|familiarity|exposure|awareness|working knowledge of|some)\b", re.I)),
    ("intermediate", re.compile(r"\b(hands-on|practical|working|good|experience (?:with|in)|knowledge of|understanding)\b", re.I)),
]


def required_level(quote: str) -> str:
    """The level the job's own words suggest. 'not stated' when the words give no clue."""
    for level, pattern in _LEVEL_CUES:
        if pattern.search(quote or ""):
            return level
    return "not stated"


def _current(item: dict) -> dict:
    if item["status"] == "missing":
        return {"known_level": "not provided", "detail": "Not found in your resume text.", "related_skill": None}
    how = {"demonstrated": "used in your work or projects", "certified": "shown by a certificate", "listed": "only listed"}
    return {
        "known_level": "related skill only",
        "detail": f"You have {item['matched_with']} ({how.get(item.get('support'), 'mentioned')}).",
        "related_skill": item.get("matched_with"),
    }


def build_gaps(match: dict) -> dict:
    """match: the Phase 6 skill match result for ONE resume and ONE job."""
    cat = get_catalog()
    skills = match.get("skills", [])
    by_name = {s["requirement"]: s for s in skills}
    name_to_id = {}
    for s in skills:
        sid = cat.lookup(s["requirement"])
        if sid:
            name_to_id[sid] = s["requirement"]

    gaps = []
    folded = []
    for s in skills:
        if s["status"] not in SEVERITY:
            continue
        sid = cat.lookup(s["requirement"])
        # The job reading sometimes lists a whole sentence as one "skill" ("Experience with Django or Flask and REST APIs").
        # When the skills named inside it are already listed on their own, the sentence is a duplicate: fold it away.
        if sid is None and s["importance"] != "soft":
            inside = cat.find_in_text(s["requirement"])
            if inside and any(i in name_to_id for i in inside):
                folded.append(s["requirement"])
                continue
        kind = cat.kind_of(sid) if sid else ("soft" if s["importance"] == "soft" else "technical")

        # What this skill builds on (Django -> Python). Say which of those the student already has or still needs.
        builds_on = []
        for pre in sorted(cat.implied(sid)) if sid else []:
            pre_name = cat.name_of(pre)
            in_job = by_name.get(name_to_id.get(pre, ""))
            if in_job and in_job["status"] == "matched":
                state = "you already have it"
            elif in_job:
                state = "also a gap in this job"
            else:
                state = "check that you know it"
            builds_on.append({"skill": pre_name, "state": state})

        weeks = BASE_WEEKS[(kind, s["status"])]
        priority = IMPORTANCE_WEIGHT[s["importance"]] * SEVERITY[s["status"]]
        gaps.append({
            "skill": s["requirement"],
            "kind": kind,
            "importance": s["importance"],
            "status": s["status"],
            "gap_level": "not shown" if s["status"] == "missing" else "partly shown",
            "required_level": required_level(s["jd_quote"]),
            "current": _current(s),
            "why_it_matters": s["jd_quote"],
            "builds_on": builds_on,
            "priority_score": round(priority, 2),
            "estimated_weeks": weeks,
            "match_reason": s["reason"],
        })

    # Learn the foundation first: when a gap builds on another gap of this job, add that gap's effort and order it before.
    names = {g["skill"] for g in gaps}
    for g in gaps:
        blockers = [b["skill"] for b in g["builds_on"] if b["state"] == "also a gap in this job" and b["skill"] in names]
        g["learn_first"] = blockers
    gaps.sort(key=lambda g: (-g["priority_score"], g["estimated_weeks"], g["skill"]))

    ordered, placed = [], set()
    pending = list(gaps)
    while pending:   # stable topological order: a skill comes after the gaps it builds on
        for g in pending:
            if all(b in placed for b in g["learn_first"] if b in names):
                ordered.append(g)
                placed.add(g["skill"])
                pending.remove(g)
                break
        else:        # a cycle cannot happen with this catalogue, but never loop forever
            ordered.extend(pending)
            break
    for i, g in enumerate(ordered, start=1):
        g["order"] = i

    total_weeks = round(sum(g["estimated_weeks"] for g in ordered), 1)
    return {
        "engine_version": ENGINE_VERSION,
        "gaps": ordered,
        "folded_duplicates": folded,
        "summary": {
            "total": len(ordered),
            "required": sum(1 for g in ordered if g["importance"] == "required"),
            "preferred": sum(1 for g in ordered if g["importance"] == "preferred"),
            "soft": sum(1 for g in ordered if g["importance"] == "soft"),
            "estimated_weeks_total": total_weeks,
        },
        "notes": [
            "\"Not found\" means not found in the text we could read. It does not prove you lack the skill: if you have it, add it to your resume.",
            "The job rarely states a level. Where it does not, the level is shown as \"not stated\".",
            "Effort is a rough rule of thumb in weeks of regular study, not a promise.",
            "Learning is optional, and finishing a course does not change your score. Only a skill assessment can add evidence.",
        ],
    }
