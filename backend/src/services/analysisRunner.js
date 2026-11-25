// Compares ONE resume version with ONE job description and saves a new Analysis.
// Used by the single-resume route (POST /api/analyses) and by multi-resume comparison (Phase 8),
// so both give exactly the same result for the same inputs.
//
// `version` and `jd` must be loaded with "+profile.data". Ownership is checked by the caller.

const Analysis = require("../models/Analysis");
const { matchSkills, scoreEvaluate, AiServiceError } = require("../utils/aiClient");

// An error that carries the HTTP status the route should answer with
class RunError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Short summary of one score result, kept on the analysis for lists
function scoreSummary(result) {
  return {
    overall: result.overall,
    lowerBound: result.lower_bound,
    coverage: result.coverage,
    evidenceLevel: result.evidence_level,
    roleProfile: { id: result.role_profile.id, name: result.role_profile.name, autoDetected: result.role_profile.auto_detected },
  };
}

async function runAnalysis({ studentId, resume, version, jd, roleProfile = null }) {
  if (version.profile?.status !== "done") throw new RunError(400, "Open Resumes and click “Analyse with AI” on this resume first.");
  if (jd.profile?.status !== "done") throw new RunError(400, "Open Jobs and click “Analyse with AI” on this job description first.");

  let result;
  try {
    result = await matchSkills(version.profile.data, jd.profile.data);
  } catch (err) {
    if (err instanceof AiServiceError) {
      console.error("match failed:", err.detail || err.message);
      throw new RunError(502, err.userMessage);
    }
    throw err;
  }

  // Score it too. If scoring fails, the skill match is still saved and the student is told.
  const warnings = [...result.warnings];
  let score = null;
  try {
    score = await scoreEvaluate({
      resume: version.profile.data, jd: jd.profile.data, match: result,
      role_profile: roleProfile, job_title: jd.title,
    });
  } catch (err) {
    if (!(err instanceof AiServiceError)) throw err;
    if (String(err.detail).includes("422")) throw new RunError(400, err.userMessage); // an unknown role name
    console.error("score failed:", err.detail || err.message);
    warnings.push("The skill match was saved, but scoring failed: " + err.userMessage);
  }

  return Analysis.create({
    studentId,
    resumeId: resume._id,
    resumeVersionId: version._id,
    versionNo: version.versionNo,
    jdId: jd._id,
    resumeName: resume.name,
    jobTitle: jd.title,
    organization: jd.organization,
    skillMatch: result,
    summary: result.summary,
    engineVersion: result.engine_version,
    catalogVersion: result.catalog_version,
    embeddingModel: result.embedding_model || "",
    warnings,
    resumeProfileSnapshot: version.profile.data,
    jdProfileSnapshot: jd.profile.data,
    scoreSnapshots: score ? [{ at: new Date(), trigger: "initial", result: score }] : [],
    latestScore: score ? scoreSummary(score) : null,
    inputs: {
      resumeProfile: { promptVersion: version.profile.promptVersion, model: version.profile.model, analysedAt: version.profile.analysedAt },
      jdProfile: { promptVersion: jd.profile.promptVersion, model: jd.profile.model, analysedAt: jd.profile.analysedAt },
    },
  });
}

module.exports = { runAnalysis, RunError, scoreSummary };
