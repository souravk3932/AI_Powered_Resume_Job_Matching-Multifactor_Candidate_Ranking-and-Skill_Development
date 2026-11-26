const mongoose = require("mongoose");

// One optional learning roadmap, written by the AI for the skill gaps the student chose.
// It is never edited: asking again creates a new roadmap. It has NO effect on any score.
const learningRoadmapSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", required: true, index: true },
    analysisId: { type: mongoose.Schema.Types.ObjectId, ref: "Analysis", required: true, index: true },
    skills: { type: [String], required: true },              // the gap skills it covers, in order
    items: { type: [mongoose.Schema.Types.Mixed], default: [] }, // { skill, objective, topics, practical_tasks, resources, duration_weeks, completion_criteria }
    totalWeeks: { type: Number, default: 0 },
    notes: { type: [String], default: [] },
    promptVersion: { type: String, default: "" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("LearningRoadmap", learningRoadmapSchema);
