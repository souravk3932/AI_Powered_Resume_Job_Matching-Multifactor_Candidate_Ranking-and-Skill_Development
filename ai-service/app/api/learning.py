"""Internal endpoints for skill gaps and the optional learning roadmap."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.api.llm import STATUS_FOR
from app.learning.gaps import build_gaps
from app.learning.roadmap import MAX_SKILLS, generate_roadmap
from app.llm.client import LlmError
from app.security import require_service_key

router = APIRouter(prefix="/internal/learning", dependencies=[Depends(require_service_key)])


class GapsRequest(BaseModel):
    match: dict                      # the stored skill match of one analysis


class RoadmapRequest(BaseModel):
    match: dict
    skills: list[str]                # names of the gaps the student chose
    job_title: str = ""


@router.post("/gaps")
def gaps(body: GapsRequest):
    return build_gaps(body.match)


@router.post("/roadmap")
def roadmap(body: RoadmapRequest):
    # The student can only pick skills that really are gaps of this analysis
    available = {g["skill"].lower(): g for g in build_gaps(body.match)["gaps"]}
    chosen = []
    for name in body.skills:
        gap = available.get(name.lower())
        if gap is None:
            raise HTTPException(status_code=422, detail=f"'{name}' is not a skill gap of this comparison.")
        chosen.append(gap)
    try:
        return generate_roadmap(chosen, body.job_title)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err)) from err
    except LlmError as err:
        raise HTTPException(status_code=STATUS_FOR.get(err.kind, 502), detail=err.user_message) from err
