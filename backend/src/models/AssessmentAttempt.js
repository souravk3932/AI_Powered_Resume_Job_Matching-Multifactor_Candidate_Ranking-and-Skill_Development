const mongoose = require("mongoose");

// The student's submission for one assessment, with the marked result. Never edited.
// Taking the skill again means a NEW assessment and so a new attempt, so the history is kept.
const attemptSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", required: true, index: true },
    assessmentId: { type: mongoose.Schema.Types.ObjectId, ref: "Assessment", required: true, unique: true }, // one submission per test
    skill: { type: String, required: true },
    answers: { type: mongoose.Schema.Types.Mixed, default: {} },
    result: { type: mongoose.Schema.Types.Mixed, required: true }, // from the AI service: score, level, per-question marks, notes
  },
  { timestamps: true }
);

module.exports = mongoose.model("AssessmentAttempt", attemptSchema);
