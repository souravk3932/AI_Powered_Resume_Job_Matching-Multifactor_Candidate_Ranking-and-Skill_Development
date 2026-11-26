const express = require("express");
const mongoose = require("mongoose");
const requireAuth = require("../middleware/auth");
const Analysis = require("../models/Analysis");
const Assessment = require("../models/Assessment");
const AssessmentAttempt = require("../models/AssessmentAttempt");
const SkillProficiency = require("../models/SkillProficiency");
const { assessmentGenerate, assessmentGrade, AiServiceError } = require("../utils/aiClient");

// Short skill tests. The AI writes the questions; marking is done by code in the AI service.
// The correct answers never leave the server until the test has been submitted.
const router = express.Router();
router.use(requireAuth);

const MAX_ASSESSMENTS_PER_STUDENT = 60;
const MAX_WRITTEN_CHARS = 2000;
const validId = (id) => mongoose.Types.ObjectId.isValid(id);

function sendAiError(res, err) {
  return res.status(String(err.detail).includes("422") ? 400 : 502).json({ error: err.userMessage });
}

function assessmentView(a, attempt) {
  return {
    id: a._id, analysisId: a.analysisId, skill: a.skill, jobTitle: a.jobTitle, status: a.status,
    questions: a.questions, createdAt: a.createdAt,
    ...(attempt ? { submittedAt: attempt.createdAt, answers: attempt.answers, result: attempt.result } : {}),
  };
}

function proficiencyView(p) {
  return { skill: p.skill, level: p.level, score: p.score, confidence: p.confidence, assessedAt: p.assessedAt, attemptId: p.attemptId };
}

// POST /api/assessments  { analysisId, skill } -> a new short test for a skill that appears in that comparison.
// If an unfinished test for the same skill and comparison exists, it is returned instead (no wasted AI call).
router.post("/", async (req, res) => {
  try {
    const { analysisId, skill } = req.body || {};
    if (!validId(analysisId) || typeof skill !== "string" || !skill.trim() || skill.length > 80) {
      return res.status(400).json({ error: "Choose a skill from one of your comparisons" });
    }
    const analysis = await Analysis.findOne({ _id: analysisId, studentId: req.studentId }).select("+skillMatch");
    if (!analysis) return res.status(404).json({ error: "Analysis not found" });
    // Only a technical skill that this comparison really contains can be tested (nothing the student typed goes to the AI)
    const entry = (analysis.skillMatch?.skills || []).find((s) => s.requirement.toLowerCase() === skill.trim().toLowerCase());
    if (!entry || entry.importance === "soft") {
      return res.status(400).json({ error: "You can test technical skills that appear in this comparison." });
    }

    const open = await Assessment.findOne({ studentId: req.studentId, analysisId: analysis._id, skill: entry.requirement, status: "generated" });
    if (open) return res.json({ assessment: assessmentView(open), resumed: true });
    if ((await Assessment.countDocuments({ studentId: req.studentId })) >= MAX_ASSESSMENTS_PER_STUDENT) {
      return res.status(400).json({ error: `You can keep up to ${MAX_ASSESSMENTS_PER_STUDENT} assessments.` });
    }

    let test;
    try {
      test = await assessmentGenerate(entry.requirement, analysis.jobTitle);
    } catch (err) {
      if (!(err instanceof AiServiceError)) throw err;
      console.error("assessment generate failed:", err.detail || err.message);
      return sendAiError(res, err);
    }
    const a = await Assessment.create({
      studentId: req.studentId, analysisId: analysis._id, skill: entry.requirement, jobTitle: analysis.jobTitle,
      questions: {
        mcq: test.mcq.map((q) => ({ question: q.question, options: q.options, difficulty: q.difficulty })),
        written: test.written.map((w) => ({ question: w.question, kind: w.kind })),
      },
      key: { mcq: test.mcq, written: test.written },
      promptVersion: test.prompt_version,
    });
    res.status(201).json({ assessment: assessmentView(a) });
  } catch (err) {
    console.error("create assessment error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

// GET /api/assessments -> my assessments, newest first (short form)
router.get("/", async (req, res) => {
  const list = await Assessment.find({ studentId: req.studentId }).sort({ createdAt: -1 }).limit(100);
  const attempts = await AssessmentAttempt.find({ studentId: req.studentId, assessmentId: { $in: list.map((a) => a._id) } });
  const byAssessment = new Map(attempts.map((t) => [String(t.assessmentId), t]));
  res.json({
    assessments: list.map((a) => {
      const t = byAssessment.get(String(a._id));
      return { id: a._id, analysisId: a.analysisId, skill: a.skill, jobTitle: a.jobTitle, status: a.status, createdAt: a.createdAt,
               result: t ? { level: t.result.level, score: t.result.score } : null };
    }),
  });
});

// GET /api/assessments/proficiencies -> my latest verified level for each tested skill
router.get("/proficiencies", async (req, res) => {
  const list = await SkillProficiency.find({ studentId: req.studentId }).sort({ assessedAt: -1 });
  res.json({ proficiencies: list.map(proficiencyView) });
});

// GET /api/assessments/:id -> the questions (never the answers), plus the marked result once submitted
router.get("/:id", async (req, res) => {
  if (!validId(req.params.id)) return res.status(404).json({ error: "Assessment not found" });
  const a = await Assessment.findOne({ _id: req.params.id, studentId: req.studentId });
  if (!a) return res.status(404).json({ error: "Assessment not found" });
  const attempt = a.status === "submitted" ? await AssessmentAttempt.findOne({ assessmentId: a._id, studentId: req.studentId }) : null;
  res.json({ assessment: assessmentView(a, attempt) });
});

// POST /api/assessments/:id/submit  { answers: { mcq: [index|null x6], written: [text] } } -> marked result.
// A test can be submitted only once. To try again the student takes a NEW test.
router.post("/:id/submit", async (req, res) => {
  let claimed = null;
  try {
    if (!validId(req.params.id)) return res.status(404).json({ error: "Assessment not found" });
    const answers = req.body?.answers;
    const mcq = answers?.mcq;
    const written = answers?.written ?? [];
    const okMcq = Array.isArray(mcq) && mcq.length <= 6 && mcq.every((x) => x === null || (Number.isInteger(x) && x >= 0 && x <= 3));
    const okWritten = Array.isArray(written) && written.length <= 1 && written.every((t) => typeof t === "string" && t.length <= MAX_WRITTEN_CHARS);
    if (!okMcq || !okWritten) return res.status(400).json({ error: "Your answers are not valid" });

    // Claim the test first, so a double click cannot submit it twice
    claimed = await Assessment.findOneAndUpdate(
      { _id: req.params.id, studentId: req.studentId, status: "generated" },
      { $set: { status: "submitting" } },
      { returnDocument: "after" }
    ).select("+key");
    if (!claimed) {
      const exists = await Assessment.exists({ _id: req.params.id, studentId: req.studentId });
      return res.status(exists ? 409 : 404).json({ error: exists ? "This test was already submitted. Take a new test to try again." : "Assessment not found" });
    }

    let result;
    try {
      result = await assessmentGrade(claimed.key.mcq, claimed.key.written, { mcq, written });
    } catch (err) {
      await Assessment.updateOne({ _id: claimed._id }, { $set: { status: "generated" } }); // nothing was lost: the student can retry
      if (!(err instanceof AiServiceError)) throw err;
      console.error("assessment grade failed:", err.detail || err.message);
      return sendAiError(res, err);
    }

    const attempt = await AssessmentAttempt.create({
      studentId: req.studentId, assessmentId: claimed._id, skill: claimed.skill, answers: { mcq, written }, result,
    });
    await Assessment.updateOne({ _id: claimed._id }, { $set: { status: "submitted" } });
    await SkillProficiency.findOneAndUpdate(
      { studentId: req.studentId, skillKey: claimed.skill.toLowerCase() },
      { $set: { skill: claimed.skill, level: result.level, score: result.score, confidence: result.confidence, attemptId: attempt._id, assessedAt: new Date() } },
      { upsert: true, setDefaultsOnInsert: true }
    );
    const done = await Assessment.findById(claimed._id);
    res.json({ assessment: assessmentView(done, attempt) });
  } catch (err) {
    if (claimed) await Assessment.updateOne({ _id: claimed._id, status: "submitting" }, { $set: { status: "generated" } }).catch(() => {});
    console.error("submit assessment error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

module.exports = router;
