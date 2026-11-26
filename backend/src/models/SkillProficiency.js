const mongoose = require("mongoose");

// The student's LATEST verified level for a skill (one record per student and skill). It comes only from a
// marked assessment, never from a course or a roadmap. Older results stay in AssessmentAttempt.
const proficiencySchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", required: true },
    skillKey: { type: String, required: true },   // lower case, for matching
    skill: { type: String, required: true },
    level: { type: String, enum: ["Beginner", "Intermediate", "Advanced", "Expert"], required: true },
    score: { type: Number, required: true },      // 0 to 100
    confidence: { type: String, default: "low" }, // "low" = multiple choice only, "limited" = written part graded too
    attemptId: { type: mongoose.Schema.Types.ObjectId, ref: "AssessmentAttempt", required: true },
    assessedAt: { type: Date, required: true },
  },
  { timestamps: true }
);
proficiencySchema.index({ studentId: 1, skillKey: 1 }, { unique: true });

module.exports = mongoose.model("SkillProficiency", proficiencySchema);
