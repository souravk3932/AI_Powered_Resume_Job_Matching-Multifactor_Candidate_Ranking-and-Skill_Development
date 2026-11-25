const express = require("express");
const mongoose = require("mongoose");
const requireAuth = require("../middleware/auth");
const Resume = require("../models/Resume");
const ResumeVersion = require("../models/ResumeVersion");
const JobDescription = require("../models/JobDescription");
const Analysis = require("../models/Analysis");
const Comparison = require("../models/Comparison");
const { compareResumes, AiServiceError } = require("../utils/aiClient");
const { runAnalysis, RunError } = require("../services/analysisRunner");

const router = express.Router();
router.use(requireAuth); // every comparison route needs a login

const MIN_RESUMES = 2;
const MAX_RESUMES = 5;
const MAX_COMPARISONS_PER_STUDENT = 100;
const MAX_ANALYSES_PER_STUDENT = 200;
const validId = (id) => mongoose.Types.ObjectId.isValid(id);

function comparisonView(c, { full = false } = {}) {
  return {
    id: c._id,
    jdId: c.jdId,
    jobTitle: c.jobTitle,
    resumeIds: c.resumeIds,
    analysisIds: c.analysisIds,
    roleProfile: c.roleProfile,
    ranking: c.ranking,
    closeCall: c.closeCall,
    gap: c.gap,
    recommendedResumeId: c.recommendedResumeId,
    explanation: c.explanation,
    selectedResumeId: c.selectedResumeId,
    selectedAt: c.selectedAt,
    engineVersion: c.engineVersion,
    createdAt: c.createdAt,
    ...(full ? { report: c.report } : {}),
  };
}

// POST /api/comparisons  { jdId, resumeIds: [2..5], roleProfile? }
// Each resume (its newest version) is analysed on its own with the same pipeline as a single
// comparison, then the scores are ranked. The resumes and the job must already have been read and
// analysed by the AI (the screen does that first, like the single-resume Compare button).
router.post("/", async (req, res) => {
  try {
    const { jdId, resumeIds } = req.body || {};
    if (!validId(jdId)) return res.status(400).json({ error: "Choose a job description" });
    if (!Array.isArray(resumeIds) || !resumeIds.every(validId)) return res.status(400).json({ error: "Choose the resumes to compare" });
    const unique = [...new Set(resumeIds.map(String))];
    if (unique.length !== resumeIds.length) return res.status(400).json({ error: "Each resume can be chosen only once" });
    if (unique.length < MIN_RESUMES || unique.length > MAX_RESUMES) {
      return res.status(400).json({ error: `Choose between ${MIN_RESUMES} and ${MAX_RESUMES} resumes` });
    }
    const roleProfile = typeof req.body.roleProfile === "string" ? req.body.roleProfile : null;

    // Ownership: the job and EVERY resume must belong to the logged-in student
    const jd = await JobDescription.findOne({ _id: jdId, studentId: req.studentId }).select("+profile.data");
    if (!jd) return res.status(404).json({ error: "Job description not found" });
    const resumes = await Resume.find({ _id: { $in: unique }, studentId: req.studentId });
    if (resumes.length !== unique.length) return res.status(404).json({ error: "Resume not found" });
    const byId = new Map(resumes.map((r) => [String(r._id), r]));

    if ((await Comparison.countDocuments({ studentId: req.studentId })) >= MAX_COMPARISONS_PER_STUDENT) {
      return res.status(400).json({ error: `You can keep up to ${MAX_COMPARISONS_PER_STUDENT} comparisons.` });
    }
    if ((await Analysis.countDocuments({ studentId: req.studentId })) + unique.length > MAX_ANALYSES_PER_STUDENT) {
      return res.status(400).json({ error: `You can keep up to ${MAX_ANALYSES_PER_STUDENT} analyses. There is not enough room for these resumes.` });
    }

    // Load every newest version first, so we fail BEFORE saving anything if one is not ready
    if (jd.profile?.status !== "done") return res.status(400).json({ error: "Open Jobs and click \"Analyse with AI\" on this job description first." });
    const versions = [];
    for (const id of unique) {
      const resume = byId.get(id);
      const version = await ResumeVersion.findOne({ resumeId: resume._id, studentId: req.studentId, versionNo: resume.currentVersionNo }).select("+profile.data");
      if (!version) return res.status(404).json({ error: `Resume "${resume.name}" has no file` });
      if (version.profile?.status !== "done") return res.status(400).json({ error: `Analyse "${resume.name}" with AI first.` });
      versions.push({ resume, version });
    }

    // One independent analysis per resume (the skill match is local and quick, so one after another is fine)
    const analyses = [];
    for (const { resume, version } of versions) {
      analyses.push(await runAnalysis({ studentId: req.studentId, resume, version, jd, roleProfile }));
    }
    const failed = analyses.find((a) => !a.latestScore);
    if (failed) return res.status(502).json({ error: `Scoring failed for "${failed.resumeName}". Try again in a moment.` });

    // Labels the engine and the student see. Two resumes with the same name get " (2)", " (3)"...
    const seen = {};
    const labels = analyses.map((a) => {
      seen[a.resumeName] = (seen[a.resumeName] || 0) + 1;
      return seen[a.resumeName] === 1 ? a.resumeName : `${a.resumeName} (${seen[a.resumeName]})`;
    });
    const entries = analyses.map((a, i) => ({ id: String(a._id), label: labels[i], result: a.scoreSnapshots[0].result }));

    let report;
    try {
      report = await compareResumes(entries);
    } catch (err) {
      if (!(err instanceof AiServiceError)) throw err;
      console.error("compare failed:", err.detail || err.message);
      return res.status(String(err.detail).includes("422") ? 400 : 502).json({ error: err.userMessage });
    }

    const analysisById = new Map(analyses.map((a) => [String(a._id), a]));
    const ranking = report.ranking.map((x) => {
      const a = analysisById.get(x.id);
      return {
        analysisId: a._id, resumeId: a.resumeId, resumeName: x.label, versionNo: a.versionNo,
        rank: x.rank, tiedWithPrevious: x.tied_with_previous,
        overall: x.overall, lowerBound: x.lower_bound, coverage: x.coverage, evidenceLevel: x.evidence_level,
        strengths: x.strengths, weaknesses: x.weaknesses, notProvided: x.not_provided, missingInfoNotes: x.missing_info_notes,
      };
    });
    const recommended = report.recommended_id ? analysisById.get(report.recommended_id) : null;

    const comparison = await Comparison.create({
      studentId: req.studentId,
      jdId: jd._id,
      jobTitle: jd.title,
      resumeIds: analyses.map((a) => a.resumeId),
      resumeVersionIds: analyses.map((a) => a.resumeVersionId),
      analysisIds: analyses.map((a) => a._id),
      roleProfile: { id: report.role_profile.id, name: report.role_profile.name },
      ranking,
      closeCall: report.close_call,
      gap: report.gap,
      recommendedResumeId: recommended ? recommended.resumeId : null,
      explanation: { text: report.explanation.text, source: report.explanation.source, fallbackReason: report.explanation.fallback_reason },
      report,
      engineVersion: report.engine_version,
    });
    res.status(201).json({ comparison: comparisonView(comparison, { full: true }) });
  } catch (err) {
    if (err instanceof RunError) return res.status(err.status).json({ error: err.message });
    console.error("create comparison error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

// GET /api/comparisons -> my past comparisons, newest first (short form)
router.get("/", async (req, res) => {
  const list = await Comparison.find({ studentId: req.studentId }).sort({ createdAt: -1 }).limit(100);
  res.json({ comparisons: list.map((c) => comparisonView(c)) });
});

// GET /api/comparisons/:id -> one comparison with the full factor-by-factor report
router.get("/:id", async (req, res) => {
  if (!validId(req.params.id)) return res.status(404).json({ error: "Comparison not found" });
  const c = await Comparison.findOne({ _id: req.params.id, studentId: req.studentId }).select("+report");
  if (!c) return res.status(404).json({ error: "Comparison not found" });
  res.json({ comparison: comparisonView(c, { full: true }) });
});

// POST /api/comparisons/:id/select  { resumeId }  -> "Use this resume". Any resume of this comparison may be chosen,
// not only the recommended one: the recommendation is advice, the decision is the student's.
router.post("/:id/select", async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ error: "Comparison not found" });
    const { resumeId } = req.body || {};
    if (!validId(resumeId)) return res.status(400).json({ error: "Choose a resume" });
    const c = await Comparison.findOne({ _id: req.params.id, studentId: req.studentId });
    if (!c) return res.status(404).json({ error: "Comparison not found" });
    if (!c.resumeIds.some((id) => String(id) === String(resumeId))) {
      return res.status(400).json({ error: "That resume is not part of this comparison" });
    }
    c.selectedResumeId = resumeId;
    c.selectedAt = new Date();
    await c.save();
    res.json({ comparison: comparisonView(c) });
  } catch (err) {
    console.error("select resume error:", err.message);
    res.status(500).json({ error: "Something went wrong" });
  }
});

module.exports = router;
