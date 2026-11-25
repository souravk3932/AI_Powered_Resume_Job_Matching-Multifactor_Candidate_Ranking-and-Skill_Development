import { api } from "./api";

// Get one document ready for comparing: read its text if that has not happened, then let the AI analyse it.
// `base` is the API path of the document (a resume version or a job). `onProgress(text)` says what is happening.
// A failure stops with the real reason.
export async function prepareDocument(base, label, textDone, profileDone, onProgress) {
  if (!textDone) {
    onProgress(`Reading the text of ${label}…`);
    const read = (await api(`${base}/extract`, { method: "POST" })).extraction;
    if (read.status !== "done") throw new Error(read.error || `Could not read the text of ${label}.`);
  }
  if (!profileDone) {
    onProgress(`The AI is reading ${label} (about 10 seconds)…`);
    const analysed = (await api(`${base}/profile`, { method: "POST" })).profile;
    if (analysed.status !== "done") throw new Error(analysed.error || `The AI could not read ${label}.`);
  }
}

export const resumeReady = (r) => r.currentVersion?.profile?.status === "done";
export const jdReady = (j) => j.profile?.status === "done";
