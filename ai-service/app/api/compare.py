"""Internal endpoint for comparing several already-scored resumes."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.scoring.compare import CLOSE_CALL_POINTS, compare
from app.scoring.explain import explain
from app.security import require_service_key

router = APIRouter(prefix="/internal/compare", dependencies=[Depends(require_service_key)])


class Entry(BaseModel):
    id: str
    label: str
    result: dict   # one score-engine result (same role profile for every entry)


class CompareRequest(BaseModel):
    entries: list[Entry] = Field(min_length=2, max_length=5)
    explain: bool = True   # False = skip the LLM and use the template text
    close_call_points: float = CLOSE_CALL_POINTS


@router.post("/evaluate")
def evaluate(body: CompareRequest):
    try:
        report = compare([e.model_dump() for e in body.entries], body.close_call_points)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err)) from err
    report["explanation"] = explain(report) if body.explain else {
        "text": report["template_explanation"], "source": "template", "fallback_reason": "not requested"}
    return report
