const express = require("express");
const mongoose = require("mongoose");
const requireAuth = require("../middleware/auth");
const Resume = require("../models/Resume");
const ResumeVersion = require("../models/ResumeVersion");
const JobDescription = require("../models/JobDescription");
const Analysis = require("../models/Analysis");
const { scoreEvaluate, scoreRoles, AiServiceError } = require("../utils/aiClient");
const { runAnalysis, RunError, scoreSummary } = require("../services/analysisRunner");

const router = express.Router();
router.use(requireAuth); // every analysis route needs a login

const MAX_ANALYSES_PER_STUDENT = 200;
const validId = (id) => mongoose.Types.ObjectId.isValid(id);

// Short form for lists, full form (with every requirement and every score snapshot) for one analysis
function analysisView(a, { full = false } = {}) {
  return {
    latestScore: a.latestScore,
    id: a._id,
    resumeId: a.resumeId,
    versionNo: a.versionNo,
    jdId: a.jdId,
    resumeName: a.resumeName,
    jobTitle: a.jobTitle,
    organization: a.organization,
    summary: a.summary,
    engineVersion: a.engineVersion,
    embeddingModel: a.embeddingModel,
    warnings: a.warnings,
    createdAt: a.createdAt,
    ...(full ? { skillMatch: a.skillMatch, inputs: a.inputs, scoreSnapshots: a.scoreSnapshots } : {}),
  };
}

// GET /api/analyses/roles -> the role profiles and their weights, for the role chooser
router.get("/roles", async (req, res) => {
  try {
    res.json(await scoreRoles());
  } catch (err) {
    if (err instanceof AiServiceError) return res.status(502).json({ error: err.userMessage });
    res.status(500).json({ error: "Something went wrong" });
  }
});

// POST /api/analyses  { resumeId, jdId, versionNo? }  -> compare one resume version with one job description
router.post("/", async (req, res) => {
  try {
    const { resumeId, jdId } = req.body || {};
    if (!validId(resumeId) || !validId(jdId)) return res.status(400).json({ error: "Choose a resume and a job description" });

    // Ownership: both must belong to the logged-in student
    const resume = await Resume.findOne({ _id: resumeId, studentId: req.studentId });
    const jd = await JobDescription.findOne({ _id: jdId, studentId: req.studentId }).select("+profile.data");
    if (!resume) return res.status(404).json({ error: "Resume not found" });
    if (!jd) return res.status(404).json({ error: "Job description not found" });

    const asked = req.body.versionNo; // optional: defaults to the resume's newest version
    const versionNo = asked != null && Number.isInteger(Number(asked)) ? Number(asked) : resume.currentVersionNo;
    const version = await ResumeVersion.findOne({ resumeId: resume._id, studentId: req.studentId, versionNo }).select("+profile.data");
    if (!version) return res.status(404).json({ error: "Resume version not found" });

    if ((await Analysis.countDocuments({ studentId: req.studentId })) >= MAX_ANALYSES_PER_STUDENT) {
      return res.status(400).json({ error: `You can keep up to ${MAX_ANALYSES_PER_STUDENT} analyses.` });
    }

    const analysis = await runAnalysis({
      studentId: req.studentId, resume, version, jd,
      roleProfile: typeof req.body.roleProfile === "string" ? req.body.roleProfile : null,
    });
    res.status(201).json({ analysis: analysisView(analysis, { full: true }) });
  } catch (err) {
    if (err instanceof RunError) return res.status(err.status).json({ error: err.message });
    console.error("create analysis error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

// GET /api/analyses -> my past analyses, newest first (short form)
router.get("/", async (req, res) => {
  const list = await Analysis.find({ studentId: req.studentId }).sort({ createdAt: -1 }).limit(100);
  res.json({ analyses: list.map((a) => analysisView(a)) });
});

// GET /api/analyses/:id -> one analysis with every requirement, evidence, reason and score snapshot
router.get("/:id", async (req, res) => {
  if (!validId(req.params.id)) return res.status(404).json({ error: "Analysis not found" });
  const a = await Analysis.findOne({ _id: req.params.id, studentId: req.studentId }).select("+skillMatch +scoreSnapshots");
  if (!a) return res.status(404).json({ error: "Analysis not found" });
  res.json({ analysis: analysisView(a, { full: true }) });
});

// POST /api/analyses/:id/score  { roleProfile }  -> score the SAME evidence again with another role's weights.
// This ADDS a snapshot. Earlier scores are never changed, so the student can compare them.
router.post("/:id/score", async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ error: "Analysis not found" });
    const a = await Analysis.findOne({ _id: req.params.id, studentId: req.studentId })
      .select("+skillMatch +resumeProfileSnapshot +jdProfileSnapshot +scoreSnapshots");
    if (!a) return res.status(404).json({ error: "Analysis not found" });
    if (!a.resumeProfileSnapshot || !a.jdProfileSnapshot) {
      return res.status(409).json({ error: "This comparison was made before scoring existed. Run a new comparison to get a score." });
    }
    const roleProfile = req.body && typeof req.body.roleProfile === "string" ? req.body.roleProfile : null;

    let score;
    try {
      score = await scoreEvaluate({ resume: a.resumeProfileSnapshot, jd: a.jdProfileSnapshot, match: a.skillMatch, role_profile: roleProfile, job_title: a.jobTitle });
    } catch (err) {
      if (!(err instanceof AiServiceError)) throw err;
      return res.status(String(err.detail).includes("422") ? 400 : 502).json({ error: err.userMessage });
    }

    await Analysis.updateOne(
      { _id: a._id, studentId: req.studentId },
      { $push: { scoreSnapshots: { at: new Date(), trigger: "role_change", result: score } }, $set: { latestScore: scoreSummary(score) } }
    );
    const fresh = await Analysis.findOne({ _id: a._id, studentId: req.studentId }).select("+skillMatch +scoreSnapshots");
    res.json({ analysis: analysisView(fresh, { full: true }) });
  } catch (err) {
    console.error("rescore error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

module.exports = router;
