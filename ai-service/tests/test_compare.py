"""Tests for multi-resume comparison and its explanation checker. No LLM, no network: the LLM is faked."""
import pytest

from app.llm.client import LlmError
from app.scoring import explain as ex
from app.scoring.compare import compare

NAMES = {"tech": "Technical skills", "proj": "Projects", "edu": "Education", "fund": "Funding"}
WEIGHTS = {"tech": 40, "proj": 30, "edu": 20, "fund": 10}


def result(scores: dict, not_provided=(), role="software_developer"):
    """A score-engine-shaped result. scores: factor -> score. Factors in not_provided are left out of the sum."""
    factors, w_eval, w_app = [], 0, 0
    for fid, w in WEIGHTS.items():
        if fid in scores:
            w_eval += w
            w_app += w
        elif fid in not_provided:
            w_app += w
    total = sum(scores[f] * WEIGHTS[f] for f in scores)
    for fid, w in WEIGHTS.items():
        f = {"id": fid, "name": NAMES[fid], "weight": w, "kind": "core"}
        if fid in scores:
            f.update(status="evaluated", score=scores[fid], effective_weight=round(100 * w / w_eval, 1),
                     contribution=round(scores[fid] * w / w_eval, 1))
        else:
            f.update(status="not_provided" if fid in not_provided else "not_applicable", score=None,
                     effective_weight=None, contribution=None)
        factors.append(f)
    return {"role_profile": {"id": role, "name": "Software developer", "weights": WEIGHTS, "auto_detected": False},
            "factors": factors, "overall": round(total / w_eval, 1) if w_eval else None,
            "lower_bound": round(total / w_app, 1) if w_eval else None,
            "coverage": round(w_eval / w_app, 2) if w_app else 0.0, "evidence_level": "high",
            "not_provided": [NAMES[f] for f in not_provided]}


def entry(i, label, scores, **kw):
    return {"id": i, "label": label, "result": result(scores, **kw)}


A = entry("a", "Resume Alpha", {"tech": 80, "proj": 50, "edu": 70, "fund": 40})   # 32+15+14+4 = 65
B = entry("b", "Resume Beta", {"tech": 60, "proj": 90, "edu": 70, "fund": 40})    # 24+27+14+4 = 69


def test_ranking_orders_by_overall_and_recommends_leader():
    rep = compare([A, B])
    assert [x["id"] for x in rep["ranking"]] == ["b", "a"]
    assert [x["rank"] for x in rep["ranking"]] == [1, 2]
    assert rep["recommended_id"] == "b"
    assert rep["gap"] == 4.0 and rep["close_call"] is False


def test_close_call_threshold_is_configurable():
    assert compare([A, B], close_call_points=5)["close_call"] is True
    assert compare([A, B], close_call_points=3)["close_call"] is False
    assert compare([A, B], close_call_points=5)["recommended_id"] == "b"  # still names the leader


def test_exact_tie_names_nobody_and_shares_rank():
    rep = compare([entry("a", "A", {"tech": 70}), entry("b", "B", {"tech": 70})])
    assert rep["exact_tie"] and rep["recommended_id"] is None and rep["close_call"]
    assert [x["rank"] for x in rep["ranking"]] == [1, 1]
    assert "tied" in rep["template_explanation"]


def test_contribution_differences_add_up_to_the_gap():
    rep = compare([A, B])
    assert sum(d["contribution_difference"] for d in rep["top_vs_second"]) == pytest.approx(rep["gap"], abs=0.2)


def test_strengths_and_weaknesses_from_factor_scores():
    rep = compare([A, B])
    beta = next(x for x in rep["ranking"] if x["id"] == "b")
    alpha = next(x for x in rep["ranking"] if x["id"] == "a")
    assert beta["strengths"][0] == {"factor": "Projects", "score": 90, "lead_by": 40}
    assert alpha["strengths"][0]["factor"] == "Technical skills" and alpha["strengths"][0]["lead_by"] == 20
    assert alpha["weaknesses"][0]["factor"] == "Projects" and alpha["weaknesses"][0]["behind_by"] == 40
    # equal factors (education, funding) are neither strength nor weakness
    assert all(s["factor"] not in ("Education", "Funding") for x in (alpha, beta) for s in x["strengths"] + x["weaknesses"])


def test_same_role_and_same_weights_for_all():
    rep = compare([A, B])
    assert rep["role_profile"]["id"] == "software_developer"
    assert all(row["weight"] == WEIGHTS[row["id"]] for row in rep["factors"])


def test_leader_with_low_coverage_gets_a_warning_and_lower_bound_note():
    thin = entry("t", "Thin", {"tech": 90}, not_provided=("proj", "edu", "fund"))   # overall 90, lower 36, coverage 0.4
    full = entry("f", "Full", {"tech": 70, "proj": 70, "edu": 70, "fund": 70})      # 70
    rep = compare([thin, full])
    assert rep["ranking"][0]["id"] == "t"
    assert {c["kind"] for c in rep["caveats"]} == {"low_coverage_leader", "lower_bound_differs"}
    assert "40%" in rep["template_explanation"]
    assert rep["ranking"][0]["not_provided"] == ["Projects", "Education", "Funding"]
    assert len(rep["ranking"][0]["missing_info_notes"]) == 3
    assert "not counted as zero" in rep["ranking"][0]["missing_info_notes"][0]


def test_unscorable_resume_ranks_last():
    rep = compare([entry("e", "Empty", {}), A])
    assert [x["id"] for x in rep["ranking"]] == ["a", "e"]
    assert any(c["kind"] == "not_scored" for c in rep["caveats"])


def test_rejects_mixed_roles_duplicates_and_single():
    other = entry("c", "C", {"tech": 50}, role="data_analyst")
    with pytest.raises(ValueError, match="same role"):
        compare([A, other])
    with pytest.raises(ValueError, match="twice"):
        compare([A, A])
    with pytest.raises(ValueError, match="two"):
        compare([A])


def test_identical_evidence_cannot_be_separated_by_anything_else():
    rep = compare([entry("a", "A", {"tech": 70, "fund": 70}), entry("b", "B", {"tech": 70, "fund": 70})])
    assert rep["exact_tie"]


# ---------- explanation checker ----------
def fake(text):
    return lambda **kw: {"explanation": text}


def good_text(rep):
    lab = ex._labels(rep)
    top, second = rep["ranking"][0], rep["ranking"][1]
    return f"{lab[top['id']]} ranks first with {top['overall']} and {lab[second['id']]} has {second['overall']}, a gap of {rep['gap']} points."


def test_good_llm_text_is_used_and_labels_become_names():
    rep = compare([A, B])
    out = ex.explain(rep, fake(good_text(rep)))
    assert out["source"] == "llm"
    assert "Resume Beta ranks first with 69.0" in out["text"] and "Resume Alpha has 65.0" in out["text"]


def test_invented_number_falls_back():
    rep = compare([A, B])
    out = ex.explain(rep, fake(good_text(rep) + " It also leads by 17.3 on teamwork."))
    assert out["source"] == "template" and "17.3" in out["fallback_reason"]
    assert out["text"] == rep["template_explanation"]


@pytest.mark.parametrize("bad,why", [
    ("Resume 9 is the best one.", "unknown"),
    ("There is a 80% probability of being hired.", "claim"),
    ("", "empty"),
])
def test_other_bad_texts_fall_back(bad, why):
    out = ex.explain(compare([A, B]), fake(bad))
    assert out["source"] == "template" and why in out["fallback_reason"]


def test_must_name_top_resume():
    rep = compare([A, B])
    loser = ex._labels(rep)[rep["ranking"][1]["id"]]
    out = ex.explain(rep, fake(f"{loser} was looked at carefully."))
    assert out["source"] == "template" and "top resume" in out["fallback_reason"]


def test_llm_failure_falls_back_and_never_raises():
    rep = compare([A, B])

    def rate_limited(**kw):
        raise LlmError("rate_limited", "slow down")

    def odd(**kw):
        raise RuntimeError("x")

    assert ex.explain(rep, rate_limited)["fallback_reason"] == "llm unavailable (rate_limited)"
    assert ex.explain(rep, odd)["source"] == "template"


def test_llm_receives_no_resume_names():
    rep = compare([A, B])
    seen = {}

    def spy(**kw):
        seen.update(kw)
        return {"explanation": good_text(rep)}

    ex.explain(rep, spy)
    assert "Alpha" not in seen["user"] and "Beta" not in seen["user"] and "Resume 1" in seen["user"]


def test_llm_cannot_change_ranking():
    rep = compare([A, B])
    before = [x["id"] for x in rep["ranking"]]
    ex.explain(rep, fake("Resume 1 is best."))
    assert [x["id"] for x in rep["ranking"]] == before
