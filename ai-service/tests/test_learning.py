"""Tests for skill gaps and the learning roadmap. No network: the LLM is faked."""
import pytest

from app.learning.gaps import build_gaps, required_level
from app.learning.roadmap import MAX_SKILLS, generate_roadmap, validate
from app.llm.client import LlmError


def req(name, status, importance="required", quote=None, matched_with=None, support=None):
    return {"requirement": name, "importance": importance, "jd_quote": quote or f"Experience with {name}", "status": status,
            "matched_with": matched_with, "support": support, "reason": f"reason for {name}"}


def match(*skills):
    return {"skills": list(skills)}


def test_only_missing_and_partial_are_gaps():
    out = build_gaps(match(req("Python", "matched"), req("Docker", "missing"), req("SQL", "partial", matched_with="PostgreSQL", support="listed")))
    assert [g["skill"] for g in out["gaps"]] == ["Docker", "SQL"] or [g["skill"] for g in out["gaps"]] == ["SQL", "Docker"]
    assert out["summary"]["total"] == 2


def test_missing_is_not_provided_and_partial_names_the_related_skill():
    out = build_gaps(match(req("Docker", "missing"), req("SQL", "partial", matched_with="PostgreSQL", support="demonstrated")))
    docker = next(g for g in out["gaps"] if g["skill"] == "Docker")
    sql = next(g for g in out["gaps"] if g["skill"] == "SQL")
    assert docker["current"]["known_level"] == "not provided" and docker["gap_level"] == "not shown"
    assert sql["current"]["known_level"] == "related skill only" and "PostgreSQL" in sql["current"]["detail"]
    assert sql["gap_level"] == "partly shown"


def test_priority_required_missing_first_then_effort():
    out = build_gaps(match(
        req("Docker", "missing", "preferred"),
        req("Rust", "missing", "required"),
        req("SQL", "partial", "required", matched_with="PostgreSQL", support="listed"),
    ))
    order = [g["skill"] for g in out["gaps"]]
    # required+missing = 3.0; required+partial = 1.5 and preferred+missing = 1.5 (the smaller effort goes first)
    assert order == ["Rust", "SQL", "Docker"]
    assert {g["skill"]: g["priority_score"] for g in out["gaps"]} == {"Rust": 3.0, "SQL": 1.5, "Docker": 1.5}


def test_a_foundation_gap_is_moved_before_the_skill_that_builds_on_it():
    # Kubernetes builds on Docker in the catalogue, so Docker is learned first even though Kubernetes has higher priority
    out = build_gaps(match(req("Kubernetes", "missing", "required"), req("Docker", "missing", "preferred")))
    assert [g["skill"] for g in out["gaps"]] == ["Docker", "Kubernetes"]


def test_dependencies_come_first_and_are_reported():
    # Django builds on Python: if both are gaps, Python is learned first even though Django has the same priority
    out = build_gaps(match(req("Django", "missing"), req("Python", "missing")))
    order = [g["skill"] for g in out["gaps"]]
    assert order == ["Python", "Django"]
    django = out["gaps"][1]
    assert django["learn_first"] == ["Python"]
    assert {"skill": "Python", "state": "also a gap in this job"} in django["builds_on"]


def test_builds_on_states():
    out = build_gaps(match(req("Django", "missing"), req("Python", "matched", support="demonstrated")))
    assert out["gaps"][0]["builds_on"] == [{"skill": "Python", "state": "you already have it"}]
    out = build_gaps(match(req("Django", "missing")))
    assert out["gaps"][0]["builds_on"] == [{"skill": "Python", "state": "check that you know it"}]


def test_a_sentence_listed_as_one_skill_is_folded_into_the_real_skills():
    out = build_gaps(match(
        req("Experience with Django or Flask and REST APIs", "missing"),
        req("Django", "missing"), req("Flask", "missing"),
    ))
    assert [g["skill"] for g in out["gaps"]] == ["Django", "Flask"] or sorted(g["skill"] for g in out["gaps"]) == ["Django", "Flask"]
    assert out["folded_duplicates"] == ["Experience with Django or Flask and REST APIs"]


def test_an_unknown_phrase_with_no_listed_skills_inside_is_kept():
    out = build_gaps(match(req("Experience with Cobol mainframes", "missing")))
    assert [g["skill"] for g in out["gaps"]] == ["Experience with Cobol mainframes"] and out["folded_duplicates"] == []


@pytest.mark.parametrize("quote,level", [
    ("Strong Python skills", "advanced"), ("Basic familiarity with Docker", "basic"),
    ("Hands-on experience with Git", "intermediate"), ("Docker", "not stated"),
])
def test_required_level_comes_only_from_the_jobs_words(quote, level):
    assert required_level(quote) == level


def test_gaps_never_touch_scores_and_say_so():
    out = build_gaps(match(req("Docker", "missing")))
    assert not {"overall", "latest_score", "score"} & set(out["gaps"][0])
    assert any("does not change your score" in n for n in out["notes"])


def test_effort_estimate_is_disclosed_and_summed():
    out = build_gaps(match(req("Docker", "missing"), req("SQL", "partial", matched_with="PostgreSQL", support="listed")))
    assert out["summary"]["estimated_weeks_total"] == 4.5


# ---------- roadmap ----------
def gap(name):
    return build_gaps(match(req(name, "missing")))["gaps"][0]


def good(name):
    return {"skill": name, "objective": f"Use {name} on a small project.", "topics": ["Basics", "Core ideas", "Practice"],
            "practical_tasks": ["Build a tiny demo"], "resources": [{"title": f"Official {name} documentation", "type": "official documentation"}],
            "duration_weeks": 3, "completion_criteria": ["Explain the basics", "Finish the demo"]}


def fake(*answers):
    calls = iter(answers)
    seen = []

    def gen(**kw):
        seen.append(kw)
        return next(calls)
    gen.seen = seen
    return gen


def test_good_roadmap_keeps_order_and_exact_names():
    gen = fake({"skills": [good("docker"), good("Kubernetes")]})
    out = generate_roadmap([gap("Kubernetes"), gap("Docker")], "Backend Developer", gen)
    assert [i["skill"] for i in out["items"]] == ["Kubernetes", "Docker"]
    assert out["total_weeks"] == 6
    assert any("does not change your score" in n for n in out["notes"])


def test_invalid_answer_is_retried_once_with_the_problems_listed():
    bad = good("Docker")
    bad["resources"] = [{"title": "see https://example.com/docker", "type": "tutorial"}]
    gen = fake({"skills": [bad]}, {"skills": [good("Docker")]})
    out = generate_roadmap([gap("Docker")], "", gen)
    assert out["items"][0]["skill"] == "Docker"
    assert "web address" in gen.seen[1]["user"]


def test_two_bad_answers_raise_and_no_fake_roadmap_is_made():
    bad = good("Docker")
    bad["duration_weeks"] = 40
    with pytest.raises(LlmError):
        generate_roadmap([gap("Docker")], "", fake({"skills": [bad]}, {"skills": [bad]}))


@pytest.mark.parametrize("mutate,word", [
    (lambda s: s.update(duration_weeks=0), "duration"),
    (lambda s: s.update(topics=[]), "topics"),
    (lambda s: s.update(objective="This will raise your score a lot."), "promise"),
    (lambda s: s.update(skill="Rust"), "skills must be exactly"),
])
def test_validator_catches_problems(mutate, word):
    item = good("Docker")
    mutate(item)
    assert any(word in p for p in validate({"skills": [item]}, ["Docker"]))


def test_input_limits():
    with pytest.raises(ValueError):
        generate_roadmap([], "", fake())
    many = [gap(n) for n in ["Docker", "Kubernetes", "Rust", "Go", "Kotlin", "Swift"]]
    assert len(many) > MAX_SKILLS
    with pytest.raises(ValueError):
        generate_roadmap(many, "", fake())
    with pytest.raises(ValueError):
        generate_roadmap([gap("Docker"), gap("Docker")], "", fake())


def test_roadmap_prompt_has_no_personal_data():
    gen = fake({"skills": [good("Docker")]})
    generate_roadmap([gap("Docker")], "Backend Developer", gen)
    user = gen.seen[0]["user"]
    assert "Docker" in user and "Backend Developer" in user and "@" not in user
