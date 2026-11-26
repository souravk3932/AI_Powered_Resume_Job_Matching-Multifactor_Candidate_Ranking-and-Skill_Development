const mongoose = require("mongoose");

// One short skill test written by the AI for ONE skill. `questions` is what the student sees; the correct
// answers and the rubric live in `key`, which is never sent to the browser before the test is submitted.
const assessmentSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", required: true, index: true },
    analysisId: { type: mongoose.Schema.Types.ObjectId, ref: "Analysis", required: true },
    skill: { type: String, required: true },
    jobTitle: { type: String, default: "" },
    questions: { type: mongoose.Schema.Types.Mixed, required: true }, // { mcq: [{question, options, difficulty}], written: [{question, kind}] }
    key: { type: mongoose.Schema.Types.Mixed, select: false },        // { mcq: [... with correct_index, explanation], written: [... with rubric] }
    status: { type: String, enum: ["generated", "submitting", "submitted"], default: "generated" },
    promptVersion: { type: String, default: "" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Assessment", assessmentSchema);
