"""Multi-resume comparison: ranks several resumes for ONE job description. Deterministic, no LLM.

Every resume has already been scored by the scoring engine with the SAME role profile (same weights,
same job). This module only reads those results and:
  * ranks by overall score (ties broken by lower_bound, then coverage),
  * flags a close call when the top two are within CLOSE_CALL_POINTS,
  * works out per-factor leaders, strengths and weaknesses from the factor scores,
  * explains the gap between the top two with exact contribution differences
    (the differences add up to the overall difference, so nothing is hidden),
  * warns when the leader looks better only because it has less information (low coverage).

It never recommends a resume for having more skills listed or a bigger grant: it only reads the
engine's numbers, and the engine already ignores funding amount and weighs relevance.
"""
ENGINE_VERSION = "compare-v1"

CLOSE_CALL_POINTS = 3.0      # top two within this many points = "close call" (configurable)
STRENGTH_MARGIN = 5.0        # leads every other resume on a factor by at least this much
WEAKNESS_GAP = 10.0          # trails the best resume on a factor by at least this much
COVERAGE_GAP = 0.10          # a leader with this much less coverage gets a warning


def _factor_map(result: dict) -> dict[str, dict]:
    return {f["id"]: f for f in result["factors"]}


def compare(entries: list[dict], close_call_points: float = CLOSE_CALL_POINTS) -> dict:
    """entries: [{"id": str, "label": str, "result": <score engine output>}, ...] (2 to 5 resumes)."""
    if len(entries) < 2:
        raise ValueError("Comparing needs at least two resumes.")
    roles = {e["result"]["role_profile"]["id"] for e in entries}
    if len(roles) != 1:
        raise ValueError("All resumes must be scored with the same role profile to be compared fairly.")
    ids = [e["id"] for e in entries]
    if len(set(ids)) != len(ids):
        raise ValueError("The same resume was given twice.")

    by_id = {e["id"]: e for e in entries}
    fmaps = {e["id"]: _factor_map(e["result"]) for e in entries}

    # ---- ranking: unscored last; then overall, lower_bound, coverage (all higher = better) ----
    def sort_key(pos_entry):
        pos, e = pos_entry
        r = e["result"]
        scored = r["overall"] is not None
        return (0 if scored else 1, -(r["overall"] or 0), -(r["lower_bound"] or 0), -r["coverage"], pos)

    ordered = [e for _, e in sorted(enumerate(entries), key=sort_key)]
    ranking = []
    for i, e in enumerate(ordered):
        r = e["result"]
        prev = ranking[-1] if ranking else None
        tied = prev is not None and prev["overall"] == r["overall"] and r["overall"] is not None
        ranking.append({
            "id": e["id"], "label": e["label"],
            "rank": prev["rank"] if tied else i + 1,
            "tied_with_previous": tied,
            "overall": r["overall"], "lower_bound": r["lower_bound"], "coverage": r["coverage"],
            "evidence_level": r["evidence_level"], "not_provided": r["not_provided"],
        })

    scored = [x for x in ranking if x["overall"] is not None]
    top, second = (scored[0], scored[1]) if len(scored) >= 2 else (scored[0] if scored else None, None)
    gap = round(top["overall"] - second["overall"], 1) if top and second else None
    close_call = bool(second is not None and gap <= close_call_points)

    # ---- per-factor table ----
    factor_table = []
    for spec in entries[0]["result"]["factors"]:
        fid = spec["id"]
        cells = {}
        for e in entries:
            f = fmaps[e["id"]][fid]
            cells[e["id"]] = {"status": f["status"], "score": f["score"], "contribution": f["contribution"]}
        values = {k: c["score"] for k, c in cells.items() if c["status"] == "evaluated"}
        leader = None
        if values:
            best = max(values.values())
            winners = [k for k, v in values.items() if v == best]
            leader = winners[0] if len(winners) == 1 else None  # a tie has no leader
        factor_table.append({"id": fid, "name": spec["name"], "weight": spec["weight"], "leader_id": leader, "cells": cells})

    # ---- strengths and weaknesses per resume (from factor scores only) ----
    notes = {e["id"]: {"strengths": [], "weaknesses": [], "missing_info_notes": []} for e in entries}
    for row in factor_table:
        values = {k: c["score"] for k, c in row["cells"].items() if c["status"] == "evaluated"}
        for rid, cell in row["cells"].items():
            if cell["status"] == "not_provided" and values:
                notes[rid]["missing_info_notes"].append(f"{row['name']}: the job asks for it but this resume gave no information (not counted as zero).")
        if len(values) < 2:
            continue
        for rid, v in values.items():
            others = [x for k, x in values.items() if k != rid]
            if v - max(others) >= STRENGTH_MARGIN:
                notes[rid]["strengths"].append({"factor": row["name"], "score": v, "lead_by": round(v - max(others), 1)})
            if max(others) - v >= WEAKNESS_GAP:
                notes[rid]["weaknesses"].append({"factor": row["name"], "score": v, "behind_by": round(max(others) - v, 1)})
    for rid in notes:
        notes[rid]["strengths"].sort(key=lambda s: -s["lead_by"])
        notes[rid]["weaknesses"].sort(key=lambda s: -s["behind_by"])
    for x in ranking:
        x.update(notes[x["id"]])

    # ---- why the top beats the runner-up: contribution differences add up to the overall gap ----
    top_vs_second = []
    if top and second:
        a, b = fmaps[top["id"]], fmaps[second["id"]]
        for fid in a:
            ca, cb = a[fid]["contribution"] or 0.0, b[fid]["contribution"] or 0.0
            sa, sb = a[fid]["score"], b[fid]["score"]
            if ca == 0 and cb == 0 and sa is None and sb is None:
                continue
            top_vs_second.append({
                "factor": a[fid]["name"],
                "top_score": sa, "second_score": sb,
                "contribution_difference": round(ca - cb, 1),
            })
        top_vs_second.sort(key=lambda d: -abs(d["contribution_difference"]))

    # ---- warnings: when the leader may be flattered by having less information ----
    caveats = []
    if top and second:
        if top["coverage"] + 1e-9 < second["coverage"] - COVERAGE_GAP:
            caveats.append({
                "kind": "low_coverage_leader",
                "text": f"{top['label']} leads, but only {round(top['coverage'] * 100)}% of its applicable weight was evaluated "
                        f"(vs {round(second['coverage'] * 100)}% for {second['label']}). Missing information is left out, not scored as zero, so this lead may be less reliable.",
            })
        lb = [x for x in scored if x["lower_bound"] is not None]
        if lb:
            best_lb = max(lb, key=lambda x: x["lower_bound"])
            if best_lb["id"] != top["id"] and best_lb["lower_bound"] > top["lower_bound"]:
                caveats.append({
                    "kind": "lower_bound_differs",
                    "text": f"If the missing information were counted as zero, {best_lb['label']} would lead "
                            f"({best_lb['lower_bound']} vs {top['lower_bound']}).",
                })
    unscored = [x for x in ranking if x["overall"] is None]
    for x in unscored:
        caveats.append({"kind": "not_scored", "text": f"{x['label']} could not be scored (nothing in it could be evaluated against this job)."})

    exact_tie = bool(second is not None and second["overall"] == top["overall"])
    result = {
        "engine_version": ENGINE_VERSION,
        "role_profile": entries[0]["result"]["role_profile"],
        "close_call_points": close_call_points,
        "ranking": ranking,
        "gap": gap,
        "close_call": close_call,
        # A close call still names the leader (flagged); an exact tie names nobody
        "recommended_id": top["id"] if top and not exact_tie else None,
        "exact_tie": exact_tie,
        "factors": factor_table,
        "top_vs_second": top_vs_second,
        "caveats": caveats,
        "disclaimer": "A recommendation from written evidence only. You may choose any resume. This is not a prediction of being hired.",
    }
    result["template_explanation"] = template_explanation(result)
    return result


def _f(n) -> str:
    return f"{n:.1f}"


def template_explanation(rep: dict) -> str:
    """A plain explanation built only from the numbers (used when the LLM is off, fails or is caught)."""
    r = rep["ranking"]
    scored = [x for x in r if x["overall"] is not None]
    if not scored:
        return "None of the resumes could be scored against this job."
    top = scored[0]
    parts = []
    if len(scored) == 1:
        return f"Only {top['label']} could be scored ({_f(top['overall'])})."
    second = scored[1]
    if rep["exact_tie"]:
        parts.append(f"{top['label']} and {second['label']} are tied at {_f(top['overall'])}.")
    elif rep["close_call"]:
        parts.append(f"This is a close call: {top['label']} scores {_f(top['overall'])} and {second['label']} scores {_f(second['overall'])}, "
                     f"a gap of only {_f(rep['gap'])} points (within {_f(rep['close_call_points'])}).")
    else:
        parts.append(f"{top['label']} ranks first with {_f(top['overall'])}, ahead of {second['label']} ({_f(second['overall'])}) by {_f(rep['gap'])} points.")
    moves = [d for d in rep["top_vs_second"] if abs(d["contribution_difference"]) >= 0.5]
    for d in moves[:2]:
        who = top["label"] if d["contribution_difference"] > 0 else second["label"]
        parts.append(f"{who} gains {_f(abs(d['contribution_difference']))} points on {d['factor']}.")
    for c in rep["caveats"][:2]:
        parts.append(c["text"])
    return " ".join(parts)
