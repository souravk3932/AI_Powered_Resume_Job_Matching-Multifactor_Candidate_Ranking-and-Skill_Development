const mongoose = require("mongoose");

// One run of "several resumes vs ONE job description" (2 to 5 resumes).
// Every run is a NEW record and is never edited, except that the student may record which resume
// they chose (selectedResumeId / selectedAt). Each resume was analysed independently first:
// analysisIds points at those ordinary Analysis records, so nothing is duplicated.
const comparisonSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", required: true, index: true },
    jdId: { type: mongoose.Schema.Types.ObjectId, ref: "JobDescription", required: true },
    jobTitle: { type: String, default: "" }, // copied at run time, so history still reads well

    resumeIds: { type: [mongoose.Schema.Types.ObjectId], ref: "Resume", required: true },
    resumeVersionIds: { type: [mongoose.Schema.Types.ObjectId], ref: "ResumeVersion", required: true },
    analysisIds: { type: [mongoose.Schema.Types.ObjectId], ref: "Analysis", required: true },

    roleProfile: { type: mongoose.Schema.Types.Mixed, default: {} }, // { id, name } used for ALL resumes

    // Best first: { analysisId, resumeId, resumeName, versionNo, rank, overall, lowerBound, coverage, strengths, weaknesses }
    ranking: { type: [mongoose.Schema.Types.Mixed], default: [] },
    closeCall: { type: Boolean, default: false },
    gap: { type: Number, default: null },                       // points between the top two
    recommendedResumeId: { type: mongoose.Schema.Types.ObjectId, ref: "Resume", default: null }, // null on an exact tie
    explanation: { type: mongoose.Schema.Types.Mixed, default: {} }, // { text, source: "llm"|"template", fallbackReason }

    // The student's own choice. It can differ from the recommendation.
    selectedResumeId: { type: mongoose.Schema.Types.ObjectId, ref: "Resume", default: null },
    selectedAt: { type: Date, default: null },

    // The complete comparison engine output (factor table, caveats...). Big, so only sent when one comparison is opened.
    report: { type: mongoose.Schema.Types.Mixed, select: false },
    engineVersion: { type: String, default: "" },
    status: { type: String, enum: ["done"], default: "done" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Comparison", comparisonSchema);
