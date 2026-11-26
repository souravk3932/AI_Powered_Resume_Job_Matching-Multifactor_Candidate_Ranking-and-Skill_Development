const express = require("express");
const mongoose = require("mongoose");
const requireAuth = require("../middleware/auth");
const Analysis = require("../models/Analysis");
const LearningRoadmap = require("../models/LearningRoadmap");
const LearningProgress = require("../models/LearningProgress");
const { learningGaps, learningRoadmap, AiServiceError } = require("../utils/aiClient");

// Skill gaps and the OPTIONAL learning roadmap of one analysis.
// Nothing in this file reads or writes a score: learning never changes one.
const router = express.Router();
router.use(requireAuth);

const CHOICES = ["follow_roadmap", "learn_externally", "skip"];
const MAX_ROADMAPS_PER_ANALYSIS = 10;
const validId = (id) => mongoose.Types.ObjectId.isValid(id);

// The analysis must belong to the logged-in student
function loadAnalysis(req) {
  if (!validId(req.params.analysisId)) return null;
  return Analysis.findOne({ _id: req.params.analysisId, studentId: req.studentId }).select("+skillMatch");
}

function roadmapView(r) {
  return { id: r._id, skills: r.skills, items: r.items, totalWeeks: r.totalWeeks, notes: r.notes, createdAt: r.createdAt };
}

function progressView(p) {
  return p
    ? { choice: p.choice, choiceAt: p.choiceAt, activeRoadmapId: p.activeRoadmapId, done: p.done }
    : { choice: null, choiceAt: null, activeRoadmapId: null, done: [] };
}

function sendAiError(res, err) {
  // 422 from the AI service = the request itself was wrong (for example, a skill that is not a gap)
  const status = String(err.detail).includes("422") ? 400 : 502;
  return res.status(status).json({ error: err.userMessage });
}

// GET /api/learning/:analysisId -> the gap list, the student's choice and progress, and past roadmaps
router.get("/:analysisId", async (req, res) => {
  try {
    const a = await loadAnalysis(req);
    if (!a) return res.status(404).json({ error: "Analysis not found" });
    let gaps;
    try {
      gaps = await learningGaps(a.skillMatch);
    } catch (err) {
      if (!(err instanceof AiServiceError)) throw err;
      console.error("gaps failed:", err.detail || err.message);
      return sendAiError(res, err);
    }
    const [progress, roadmaps] = await Promise.all([
      LearningProgress.findOne({ studentId: req.studentId, analysisId: a._id }),
      LearningRoadmap.find({ studentId: req.studentId, analysisId: a._id }).sort({ createdAt: -1 }),
    ]);
    res.json({
      analysisId: a._id, resumeName: a.resumeName, jobTitle: a.jobTitle,
      gaps, progress: progressView(progress), roadmaps: roadmaps.map(roadmapView),
    });
  } catch (err) {
    console.error("learning get error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

// POST /api/learning/:analysisId/choice  { choice } -> follow the roadmap / learn somewhere else / skip. Never blocks anything.
router.post("/:analysisId/choice", async (req, res) => {
  try {
    const a = await loadAnalysis(req);
    if (!a) return res.status(404).json({ error: "Analysis not found" });
    const { choice } = req.body || {};
    if (!CHOICES.includes(choice)) return res.status(400).json({ error: "Choose one of: follow the roadmap, learn on my own, or skip" });
    const p = await LearningProgress.findOneAndUpdate(
      { studentId: req.studentId, analysisId: a._id },
      { $set: { choice, choiceAt: new Date() } },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    );
    res.json({ progress: progressView(p) });
  } catch (err) {
    console.error("learning choice error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

// POST /api/learning/:analysisId/roadmap  { skills: ["Docker", ...] } (1 to 5 gap skills) -> a new roadmap
router.post("/:analysisId/roadmap", async (req, res) => {
  try {
    const a = await loadAnalysis(req);
    if (!a) return res.status(404).json({ error: "Analysis not found" });
    const { skills } = req.body || {};
    if (!Array.isArray(skills) || skills.length === 0 || !skills.every((s) => typeof s === "string" && s.length < 80)) {
      return res.status(400).json({ error: "Choose the skills you want a roadmap for" });
    }
    if (skills.length > 5) return res.status(400).json({ error: "Choose at most 5 skills at a time" });
    if ((await LearningRoadmap.countDocuments({ studentId: req.studentId, analysisId: a._id })) >= MAX_ROADMAPS_PER_ANALYSIS) {
      return res.status(400).json({ error: `You can keep up to ${MAX_ROADMAPS_PER_ANALYSIS} roadmaps for one comparison.` });
    }

    let result;
    try {
      result = await learningRoadmap(a.skillMatch, skills, a.jobTitle);
    } catch (err) {
      if (!(err instanceof AiServiceError)) throw err;
      console.error("roadmap failed:", err.detail || err.message);
      return sendAiError(res, err);
    }
    const roadmap = await LearningRoadmap.create({
      studentId: req.studentId, analysisId: a._id,
      skills: result.items.map((i) => i.skill), items: result.items,
      totalWeeks: result.total_weeks, notes: result.notes, promptVersion: result.prompt_version,
    });
    // Asking for a roadmap means the student is following it, unless they already chose something else
    const p = await LearningProgress.findOneAndUpdate(
      { studentId: req.studentId, analysisId: a._id },
      { $set: { activeRoadmapId: roadmap._id }, $setOnInsert: { choice: "follow_roadmap", choiceAt: new Date() } },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    );
    res.status(201).json({ roadmap: roadmapView(roadmap), progress: progressView(p) });
  } catch (err) {
    console.error("roadmap error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

// PATCH /api/learning/:analysisId/progress  { roadmapId, skill, task, done } -> tick a practice task on or off
router.patch("/:analysisId/progress", async (req, res) => {
  try {
    const a = await loadAnalysis(req);
    if (!a) return res.status(404).json({ error: "Analysis not found" });
    const { roadmapId, skill, task, done } = req.body || {};
    if (!validId(roadmapId) || typeof skill !== "string" || !Number.isInteger(task) || typeof done !== "boolean") {
      return res.status(400).json({ error: "Invalid progress update" });
    }
    const roadmap = await LearningRoadmap.findOne({ _id: roadmapId, studentId: req.studentId, analysisId: a._id });
    if (!roadmap) return res.status(404).json({ error: "Roadmap not found" });
    const item = roadmap.items.find((i) => i.skill === skill);
    if (!item || task < 0 || task >= item.practical_tasks.length) return res.status(400).json({ error: "That task is not in this roadmap" });

    const filter = { studentId: req.studentId, analysisId: a._id };
    const same = { roadmapId: String(roadmap._id), skill, task };
    await LearningProgress.updateOne(filter, { $pull: { done: same } }, { upsert: true }); // never ticked twice
    if (done) await LearningProgress.updateOne(filter, { $push: { done: { ...same, at: new Date() } } });
    res.json({ progress: progressView(await LearningProgress.findOne(filter)) });
  } catch (err) {
    console.error("progress error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

module.exports = router;
