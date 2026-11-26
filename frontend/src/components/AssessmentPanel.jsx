import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";

// Short skill tests (optional). The AI writes the questions, code marks them. The result is a verified level for
// that skill. A short test is not proof of professional expertise.

const LEVEL_CLS = {
  Beginner: "bg-slate/10 text-slate",
  Intermediate: "bg-marigold/30 text-ink",
  Advanced: "bg-teal/10 text-teal",
  Expert: "bg-ink text-white",
};

function Level({ level }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${LEVEL_CLS[level]}`}>{level}</span>;
}

function Result({ a }) {
  const r = a.result;
  return (
    <div className="space-y-3">
      <div className="rounded-lg bg-paper p-3">
        <p className="text-sm text-slate">{a.skill}</p>
        <p className="mt-1 flex items-center gap-2 font-display text-2xl font-bold">{r.score} <span className="text-base font-normal text-slate">/ 100</span> <Level level={r.level} /></p>
        <p className="mt-1 text-xs text-slate">
          Multiple choice {r.mcq_points} of {r.mcq_total} points ({r.mcq_percent}%)
          {r.written_percent != null ? ` · written answer ${r.written.met} of ${r.written.total} points` : ""}
          {" · "}confidence: {r.confidence}
        </p>
      </div>
      <ul className="list-disc pl-5 text-xs text-slate">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      <ol className="grid gap-2">
        {a.questions.mcq.map((q, i) => {
          const m = r.mcq[i];
          return (
            <li key={i} className={`rounded-lg border p-3 text-sm ${m.correct ? "border-teal/50" : "border-line"}`}>
              <p className="font-medium">{i + 1}. {q.question} <span className="text-xs font-normal text-slate">({q.difficulty})</span></p>
              <ul className="mt-1 text-xs">
                {q.options.map((o, j) => (
                  <li key={j} className={j === m.correct_index ? "font-semibold text-teal" : j === m.chosen ? "text-red-700" : "text-slate"}>
                    {j === m.correct_index ? "✓ " : j === m.chosen ? "✗ " : "• "}{o}{j === m.chosen ? " (your answer)" : ""}
                  </li>
                ))}
              </ul>
              {m.chosen == null && <p className="mt-1 text-xs text-slate">Not answered (counted as wrong).</p>}
              <p className="mt-1 text-xs text-slate">{m.explanation}</p>
            </li>
          );
        })}
      </ol>
      {a.questions.written.map((w, i) => (
        <div key={i} className="rounded-lg border border-line p-3 text-sm">
          <p className="font-medium">Written: {w.question}</p>
          <p className="mt-1 whitespace-pre-wrap rounded bg-paper p-2 text-xs">{a.answers.written?.[i] || "(no answer)"}</p>
          {r.written.status !== "graded" && <p className="mt-1 text-xs text-slate">{r.written.note}</p>}
          <ul className="mt-1 text-xs">
            {r.written.criteria.map((c) => (
              <li key={c.criterion} className={c.met ? "text-teal" : "text-slate"}>
                {c.met ? "✓" : "✗"} {c.criterion}{c.met ? ` — “${c.evidence}”` : ""}{c.note ? ` (${c.note})` : ""}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-xs text-slate">Level bands (illustrative): {r.thresholds.map((t) => `${t.level} from ${t.from}`).join(", ")}.</p>
    </div>
  );
}

export default function AssessmentPanel({ analysisId, skills }) {
  const [skill, setSkill] = useState("");
  const [test, setTest] = useState(null);          // the assessment on screen
  const [mcq, setMcq] = useState([]);              // chosen option per question
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [past, setPast] = useState([]);
  const [prof, setProf] = useState([]);

  const load = useCallback(async () => {
    try {
      const [a, p] = await Promise.all([api("/assessments"), api("/assessments/proficiencies")]);
      setPast(a.assessments.filter((x) => x.analysisId === analysisId));
      setProf(p.proficiencies);
    } catch (err) {
      setError(err.message);
    }
  }, [analysisId]);
  useEffect(() => { load(); }, [load]);

  function show(a) {
    setTest(a);
    setMcq(Array(a.questions.mcq.length).fill(null));
    setText("");
  }

  async function start() {
    setError("");
    setBusy("The AI is writing your test (about 15 seconds)…");
    try {
      show((await api("/assessments", { method: "POST", body: { analysisId, skill } })).assessment);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function open(id) {
    setError("");
    try {
      show((await api(`/assessments/${id}`)).assessment);
    } catch (err) {
      setError(err.message);
    }
  }

  async function submit() {
    setError("");
    setBusy("Marking your answers…");
    try {
      setTest((await api(`/assessments/${test.id}/submit`, { method: "POST", body: { answers: { mcq, written: text.trim() ? [text] : [] } } })).assessment);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  const answered = mcq.filter((x) => x !== null).length;

  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-display text-lg font-bold">Test yourself on a skill <span className="font-normal text-slate">(optional)</span></h3>
        <p className="text-sm text-slate">
          6 multiple-choice questions and one written question, about 10 minutes. A short test is not proof of professional expertise,
          but it gives verified evidence that a resume line cannot.
        </p>
      </div>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <select className="rounded-lg border border-line bg-white px-3 py-2 text-sm" value={skill} onChange={(e) => setSkill(e.target.value)}>
          <option value="">Choose a skill…</option>
          {skills.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <button disabled={!skill || !!busy} onClick={start} className="rounded-lg bg-ink px-3 py-2 text-sm font-semibold text-white hover:bg-ink-soft disabled:opacity-60">
          {busy || "Start a test"}
        </button>
      </div>

      {test && test.status !== "submitted" && (
        <div className="space-y-3 rounded-lg border border-line p-3">
          <p className="font-semibold">Test: {test.skill} <span className="font-normal text-slate">· {answered} of {test.questions.mcq.length} answered</span></p>
          {test.questions.mcq.map((q, i) => (
            <fieldset key={i} className="text-sm">
              <legend className="font-medium">{i + 1}. {q.question} <span className="text-xs font-normal text-slate">({q.difficulty})</span></legend>
              {q.options.map((o, j) => (
                <label key={j} className="mt-1 flex items-start gap-2 text-xs">
                  <input type="radio" name={`q${i}`} checked={mcq[i] === j} onChange={() => setMcq((m) => m.map((x, k) => (k === i ? j : x)))} /> {o}
                </label>
              ))}
            </fieldset>
          ))}
          {test.questions.written.map((w, i) => (
            <label key={i} className="block text-sm">
              <span className="font-medium">Written ({w.kind}): {w.question}</span>
              <textarea rows={5} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}
                className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm" placeholder="Optional. Answer in about 5 sentences. Skipping it is fine, but Expert needs it." />
            </label>
          ))}
          <p className="text-xs text-slate">Unanswered questions count as wrong. You can submit a test only once; to try again you take a new test.</p>
          <button disabled={!!busy} onClick={submit} className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-ink-soft disabled:opacity-60">
            {busy || "Submit answers"}
          </button>
        </div>
      )}
      {test?.status === "submitted" && <div className="rounded-lg border border-line p-3"><Result a={test} /></div>}

      {past.length > 0 && (
        <div>
          <p className="text-sm font-semibold">Tests for this comparison</p>
          <ul className="mt-1 space-y-1">
            {past.map((p) => (
              <li key={p.id}>
                <button onClick={() => open(p.id)} className="w-full rounded-lg border border-line px-3 py-1.5 text-left text-sm hover:bg-paper">
                  {p.skill} · {p.status === "submitted" ? <>{p.result.score} <Level level={p.result.level} /></> : "not finished"} · {new Date(p.createdAt).toLocaleDateString()}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {prof.length > 0 && (
        <div>
          <p className="text-sm font-semibold">Your verified skill levels (latest test for each skill)</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {prof.map((p) => <li key={p.skill} className="rounded-lg bg-paper px-2.5 py-1 text-sm">{p.skill} <Level level={p.level} /></li>)}
          </ul>
          <p className="mt-1 text-xs text-slate">Your score is not changed yet: updating it with these results comes in the next phase.</p>
        </div>
      )}
    </section>
  );
}
