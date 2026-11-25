"""A short, LLM-written explanation of a comparison, with a strict safety net.

The LLM only receives the comparison engine's numbers (resumes are called "Resume 1", "Resume 2"...:
no names or personal text are sent). It never changes a rank or a score. Its text is then CHECKED:
  * every number it writes must exist in the data,
  * it may only mention resume labels that exist,
  * it must not call the score a probability or promise a job,
  * it must name the top resume (unless the result is a tie).
If anything fails, or the LLM is unavailable, the deterministic template explanation is used instead.
Resume labels are replaced by the real resume names only after the check passes.
"""
import json
import re
from typing import Callable

from app.llm.client import LlmError, generate_json

SCHEMA = {
    "type": "object",
    "properties": {"explanation": {"type": "string"}},
    "required": ["explanation"],
    "additionalProperties": False,
}

SYSTEM = (
    "You explain a ranking of resumes for one job to a student, in 3 to 5 plain sentences. "
    "Use ONLY the numbers and facts in the JSON you are given. Refer to resumes only as 'Resume 1', 'Resume 2' and so on. "
    "Do not invent numbers, do not re-rank, do not give advice about hiring chances, and never call a score a probability. "
    "Start with the resume in 'recommended' (or say it is a tie if it is null), give its score and its lead over the runner-up, "
    "then name at most two factors that explain the difference, using 'top_vs_second'. Do not describe the lower-ranked resumes one by one. "
    "Say 'points', never 'negative points'. If close_call is true, say it is a close call. Repeat any caveat given."
)

FORBIDDEN = re.compile(r"probab|chance of (being )?(hired|selected)|will (be )?(hired|selected|get the job)|guarantee", re.I)
NUMBER = re.compile(r"\d+(?:\.\d+)?")


def _labels(report: dict) -> dict[str, str]:
    """Neutral label per resume, by id order, so 'Resume 1' does not hint at the rank."""
    return {x["id"]: f"Resume {i + 1}" for i, x in enumerate(sorted(report["ranking"], key=lambda r: r["id"]))}


def _facts(report: dict, labels: dict[str, str]) -> dict:
    return {
        "role_profile": report["role_profile"]["name"],
        "recommended": labels.get(report["recommended_id"]),
        "close_call": report["close_call"],
        "close_call_points": report["close_call_points"],
        "gap_between_top_two": report["gap"],
        "exact_tie": report["exact_tie"],
        "ranking": [{"resume": labels[x["id"]], "rank": x["rank"], "overall": x["overall"], "lower_bound": x["lower_bound"],
                     "coverage_percent": round(x["coverage"] * 100),
                     "strengths": [f"{s['factor']} (+{s['lead_by']})" for s in x["strengths"]],
                     "weaknesses": [f"{s['factor']} (-{s['behind_by']})" for s in x["weaknesses"]]} for x in report["ranking"]],
        "top_vs_second": [{"factor": d["factor"], "top_score": d["top_score"], "second_score": d["second_score"],
                           "points_difference": d["contribution_difference"]} for d in report["top_vs_second"][:5]],
        "caveats": [_relabel(c["text"], report, labels) for c in report["caveats"]],
    }


def _relabel(text: str, report: dict, labels: dict[str, str]) -> str:
    for x in report["ranking"]:
        text = text.replace(x["label"], labels[x["id"]])
    return text


def _allowed_numbers(facts: dict) -> set[float]:
    """Every number that appears in the facts, plus ranks and the labels' own numbers."""
    found = {float(n) for n in NUMBER.findall(str(facts))}
    found |= {float(i) for i in range(1, 7)}
    found |= {round(abs(v), 1) for v in found}
    return found


def check(text: str, report: dict, labels: dict[str, str]) -> str | None:
    """Return None if the text is acceptable, else the reason it was rejected."""
    if not text or not text.strip():
        return "empty"
    if len(text) > 1200:
        return "too long"
    if FORBIDDEN.search(text):
        return "makes a claim the tool must not make"
    valid_labels = set(labels.values())
    for m in re.findall(r"Resume\s+\d+", text):
        if re.sub(r"\s+", " ", m) not in valid_labels:
            return f"mentions unknown {m}"
    allowed = _allowed_numbers(_facts(report, labels))
    stripped = re.sub(r"Resume\s+\d+", "", text)
    for n in NUMBER.findall(stripped):
        v = float(n)
        if not any(abs(v - a) <= 0.051 for a in allowed):
            return f"number {n} is not in the data"
    top = next((x for x in report["ranking"] if x["overall"] is not None), None)
    if top and not report["exact_tie"] and labels[top["id"]] not in text:
        return "does not name the top resume"
    return None


def explain(report: dict, generate: Callable[..., dict] = generate_json) -> dict:
    """Returns {"text", "source": "llm"|"template", "fallback_reason"}. Never raises."""
    template = report["template_explanation"]
    labels = _labels(report)
    facts = _facts(report, labels)
    try:
        answer = generate(system=SYSTEM, user=json.dumps(facts), schema=SCHEMA, schema_name="comparison_explanation",
                          max_output_tokens=1500, reasoning_effort="low")
        text = str(answer.get("explanation", "")).strip()
    except LlmError as err:
        return {"text": template, "source": "template", "fallback_reason": f"llm unavailable ({err.kind})"}
    except Exception:  # a broken generator must never break the comparison
        return {"text": template, "source": "template", "fallback_reason": "llm error"}

    problem = check(text, report, labels)
    if problem:
        return {"text": template, "source": "template", "fallback_reason": f"explanation rejected: {problem}"}
    # Real names only after the check, in ONE pass (so a name like "Resume 2" is never replaced twice)
    names = {labels[x["id"]]: x["label"] for x in report["ranking"]}
    text = re.sub(r"Resume\s+\d+", lambda m: names.get(re.sub(r"\s+", " ", m.group(0)), m.group(0)), text)
    return {"text": text, "source": "llm", "fallback_reason": ""}
