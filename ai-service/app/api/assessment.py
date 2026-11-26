"""Internal endpoints for skill assessments (the backend stores the questions and the answer key)."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.api.llm import STATUS_FOR
from app.learning.assessment import generate_assessment, grade_assessment
from app.llm.client import LlmError
from app.security import require_service_key

router = APIRouter(prefix="/internal/assessment", dependencies=[Depends(require_service_key)])


class GenerateRequest(BaseModel):
    skill: str = Field(min_length=1, max_length=80)
    job_title: str = Field(default="", max_length=150)


class GradeRequest(BaseModel):
    mcq: list[dict]       # stored questions WITH correct_index
    written: list[dict]   # stored written question WITH rubric
    answers: dict         # {"mcq": [index or null], "written": [text]}


@router.post("/generate")
def generate(body: GenerateRequest):
    try:
        return generate_assessment(body.skill.strip(), body.job_title.strip())
    except LlmError as err:
        raise HTTPException(status_code=STATUS_FOR.get(err.kind, 502), detail=err.user_message) from err


@router.post("/grade")
def grade(body: GradeRequest):
    try:
        return grade_assessment(body.mcq, body.written, body.answers)
    except (KeyError, TypeError, ValueError) as err:
        raise HTTPException(status_code=422, detail="The stored test is not valid.") from err
