const mongoose = require("mongoose");

// The student's own learning choices for ONE analysis (one record per student and analysis).
// The student is never blocked: they may follow a roadmap, learn somewhere else, or skip.
// Nothing here is ever used by the scoring engine.
const learningProgressSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", required: true },
    analysisId: { type: mongoose.Schema.Types.ObjectId, ref: "Analysis", required: true },
    choice: { type: String, enum: ["follow_roadmap", "learn_externally", "skip", null], default: null },
    choiceAt: { type: Date, default: null },
    activeRoadmapId: { type: mongoose.Schema.Types.ObjectId, ref: "LearningRoadmap", default: null },
    // Practice tasks the student ticked off: { roadmapId, skill, task (index), at }
    done: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  { timestamps: true }
);
learningProgressSchema.index({ studentId: 1, analysisId: 1 }, { unique: true });

module.exports = mongoose.model("LearningProgress", learningProgressSchema);
