"""Phase 9: an OPTIONAL learning roadmap, written by the LLM and then checked by code.

The LLM only writes study content (objectives, topics, practice tasks, resources). It never touches a
score, and a finished roadmap never changes one either. The answer must pass strict checks:
  * only the skills the student asked for, each exactly once;
  * a sensible duration, and small, non-empty lists;
  * no web addresses (the model cannot check that a link still works, so resources are named, not linked);
  * no promise about scores, jobs or hiring.
If the answer fails the checks it is asked for again once; after that the student gets a clear error.
There is deliberately no fake template roadmap: a made-up plan is worse than none.
"""
import json
import re
from typing import Callable

from pydantic import BaseModel, Field

from app.llm.client import LlmError, generate_json

PROMPT_VERSION = "roadmap-v1"
MAX_SKILLS = 5
RESOURCE_TYPES = ["official documentation", "free course", "book", "video series", "practice platform", "tutorial"]

SCHEMA = {
    "type": "object",
    "properties": {
        "skills": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "skill": {"type": "string"},
                "objective": {"type": "string"},
                "topics": {"type": "array", "items": {"type": "string"}},
                "practical_tasks": {"type": "array", "items": {"type": "string"}},
                "resources": {"type": "array", "items": {
                    "type": "object",
                    "properties": {"title": {"type": "string"}, "type": {"type": "string", "enum": RESOURCE_TYPES}},
                    "required": ["title", "type"], "additionalProperties": False}},
                "duration_weeks": {"type": "integer"},
                "completion_criteria": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["skill", "objective", "topics", "practical_tasks", "resources", "duration_weeks", "completion_criteria"],
            "additionalProperties": False}},
    },
    "required": ["skills"],
    "additionalProperties": False,
}


class _Resource(BaseModel):
    title: str
    type: str


class _Skill(BaseModel):
    skill: str
    objective: str
    topics: list[str]
    practical_tasks: list[str]
    resources: list[_Resource]
    duration_weeks: int
    completion_criteria: list[str]


class _Roadmap(BaseModel):
    skills: list[_Skill] = Field(min_length=1)


SYSTEM = (
    "You are a study planner for a student. For each skill given, write a short, practical learning plan. "
    "Rules: use exactly the skill names given, once each, in the given order. 'objective' is one sentence. "
    "'topics' 3 to 6 short items in a sensible learning order. 'practical_tasks' 2 to 4 small things the student builds or does. "
    "'resources' 1 to 3 WELL-KNOWN resources named by title only (for example 'Official Python tutorial'); never write web addresses. "
    "'duration_weeks' is a whole number from 1 to 12 for regular part-time study. "
    "'completion_criteria' 2 to 4 checks the student can do on their own to know they are ready. "
    "Never promise that learning will raise a score, get a job, or guarantee anything."
)

URL = re.compile(r"https?://|www\.|\.(com|org|io|net|dev|edu)\b", re.I)
PROMISE = re.compile(r"guarantee|will (?:raise|increase|boost) (?:your )?score|get (?:you )?(?:hired|the job)|certain to", re.I)


def validate(data: dict, wanted: list[str]) -> list[str]:
    """Return a list of problems (empty = fine)."""
    problems = []
    got = [s["skill"] for s in data["skills"]]
    if sorted(x.lower() for x in got) != sorted(x.lower() for x in wanted):
        problems.append(f"skills must be exactly {wanted}, got {got}")
    for s in data["skills"]:
        name = s["skill"]
        if not 1 <= s["duration_weeks"] <= 12:
            problems.append(f"{name}: duration must be 1 to 12 weeks")
        for field, low, high in (("topics", 2, 8), ("practical_tasks", 1, 5), ("resources", 1, 4), ("completion_criteria", 1, 5)):
            if not low <= len(s[field]) <= high:
                problems.append(f"{name}: {field} needs {low} to {high} items")
        texts = [s["objective"], *s["topics"], *s["practical_tasks"], *s["completion_criteria"], *(r["title"] for r in s["resources"])]
        if any(not t.strip() for t in texts):
            problems.append(f"{name}: empty text")
        if any(URL.search(t) for t in texts):
            problems.append(f"{name}: contains a web address")
        if any(PROMISE.search(t) for t in texts):
            problems.append(f"{name}: makes a promise about scores or jobs")
    return problems


def generate_roadmap(skills: list[dict], job_title: str = "", generate: Callable[..., dict] = generate_json) -> dict:
    """skills: gap items (from build_gaps) the student chose, at most MAX_SKILLS.
    Raises ValueError for bad input and LlmError when no valid roadmap could be produced."""
    if not skills:
        raise ValueError("Choose at least one skill.")
    if len(skills) > MAX_SKILLS:
        raise ValueError(f"Choose at most {MAX_SKILLS} skills at a time.")
    wanted = [s["skill"] for s in skills]
    if len(set(x.lower() for x in wanted)) != len(wanted):
        raise ValueError("Each skill can be chosen only once.")

    brief = {
        "job_title": job_title,
        "skills": [{"skill": s["skill"], "starting_point": s["current"]["detail"],
                    "level_the_job_suggests": s["required_level"], "builds_on": [b["skill"] for b in s["builds_on"]]} for s in skills],
    }
    problems: list[str] = []
    for attempt in range(2):
        user = json.dumps(brief)
        if problems:  # one retry: tell the model exactly what was wrong
            user += "\n\nYour previous answer had these problems, fix them: " + "; ".join(problems[:5])
        data = generate(system=SYSTEM, user=user, schema=SCHEMA, schema_name="learning_roadmap", validate_with=_Roadmap,
                        max_output_tokens=4000, reasoning_effort="low")
        problems = validate(data, wanted)
        if not problems:
            order = {w.lower(): i for i, w in enumerate(wanted)}
            items = sorted(data["skills"], key=lambda s: order[s["skill"].lower()])
            for item, w in zip(items, wanted):
                item["skill"] = w  # the exact name the student sees elsewhere
            return {
                "prompt_version": PROMPT_VERSION,
                "items": items,
                "total_weeks": sum(i["duration_weeks"] for i in items),
                "notes": [
                    "Resources are named, not linked: please check that they are still available.",
                    "This plan is optional. Finishing it does not change your score; only a skill assessment can add evidence.",
                ],
            }
    raise LlmError("bad_output", "The AI could not produce a valid roadmap. Please try again.")
