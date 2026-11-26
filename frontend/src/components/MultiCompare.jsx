import { useCallback, useEffect, useState } from "react";
import { ErrorNote } from "./Field";
import ComparisonResult from "./ComparisonResult";
import { api } from "../lib/api";
import { jdReady, prepareDocument, resumeReady } from "../lib/prepare";

const selectCls = "w-full rounded-lg border border-line bg-white px-3.5 py-2.5 hover:border-slate/40 focus:border-ink";
const MIN = 2;
const MAX = 5;

// "Multiple resumes" mode: pick 2 to 5 resumes and ONE job, get a ranking and a recommendation.
export default function MultiCompare({ resumes, jds, onChanged }) {
  const [picked, setPicked] = useState([]);   // resume ids
  const [jdId, setJdId] = useState("");
  const [history, setHistory] = useState([]);
  const [current, setCurrent] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [selectError, setSelectError] = useState("");

  const loadHistory = useCallback(async () => {
    try {
      setHistory((await api("/comparisons")).comparisons);
    } catch (err) {
      setError(err.message);
    }
  }, []);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  function toggle(id) {
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < MAX ? [...p, id] : p));
  }

  async function run(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const job = jds.find((j) => j.id === jdId);
      // One at a time: the AI provider only allows a few requests per minute
      await prepareDocument(`/jds/${job.id}`, `the job "${job.title}"`, job.extraction.status === "done", jdReady(job), setProgress);
      for (const id of picked) {
        const r = resumes.find((x) => x.id === id);
        await prepareDocument(`/resumes/${r.id}/versions/${r.currentVersionNo}`, `your resume "${r.name}"`,
          r.currentVersion.extraction.status === "done", resumeReady(r), setProgress);
      }
      setProgress("Scoring every resume and comparing them…");
      const data = await api("/comparisons", { method: "POST", body: { jdId, resumeIds: picked } });
      setCurrent(data.comparison);
      await loadHistory();
      onChanged?.();
    } catch (err) {
      setError(err.message);
      onChanged?.(); // whatever did get prepared is kept, so the next try starts further along
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  async function open(id) {
    setError("");
    try {
      setCurrent((await api(`/comparisons/${id}`)).comparison);
    } catch (err) {
      setError(err.message);
    }
  }

  async function select(resumeId) {
    setSelectError("");
    setSelecting(true);
    try {
      const data = await api(`/comparisons/${current.id}/select`, { method: "POST", body: { resumeId } });
      setCurrent((c) => ({ ...c, selectedResumeId: data.comparison.selectedResumeId, selectedAt: data.comparison.selectedAt }));
      await loadHistory();
    } catch (err) {
      setSelectError(err.message);
    } finally {
      setSelecting(false);
    }
  }

  const notEnough = resumes.length < MIN || jds.length === 0;

  return (
    <div className="mt-6 grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <div className="space-y-6">
        <form onSubmit={run} className="space-y-4 rounded-2xl border border-line bg-white p-6">
          <h2 className="font-display text-xl font-bold">Compare several resumes</h2>
          <ErrorNote>{error}</ErrorNote>
          {notEnough && <p className="text-sm text-slate">You need at least {MIN} resumes and one job description (see Resumes and Jobs).</p>}
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Resumes ({picked.length} chosen, pick {MIN} to {MAX})</legend>
            <div className="space-y-1.5">
              {resumes.map((r) => (
                <label key={r.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm hover:bg-paper">
                  <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)}
                    disabled={!picked.includes(r.id) && picked.length >= MAX} />
                  <span>{r.name} (v{r.currentVersionNo}){resumeReady(r) ? "" : " – the AI will read it first"}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Job description</span>
            <select className={selectCls} value={jdId} onChange={(e) => setJdId(e.target.value)} required>
              <option value="">Choose a job…</option>
              {jds.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}{j.organization ? ` – ${j.organization}` : ""}{jdReady(j) ? "" : " – the AI will read it first"}
                </option>
              ))}
            </select>
          </label>
          <button disabled={busy || picked.length < MIN || !jdId} className="w-full rounded-lg bg-ink px-4 py-3 font-semibold text-white hover:bg-ink-soft disabled:opacity-60">
            {busy ? (progress || "Comparing…") : "Compare resumes"}
          </button>
        </form>

        <section>
          <h2 className="font-display text-lg font-bold">Earlier multi-resume comparisons</h2>
          {history.length === 0 && <p className="mt-2 text-sm text-slate">Nothing yet.</p>}
          <ul className="mt-2 space-y-2">
            {history.map((c) => (
              <li key={c.id}>
                <button onClick={() => open(c.id)}
                  className={`w-full rounded-lg border p-3 text-left text-sm hover:bg-paper ${current?.id === c.id ? "border-ink" : "border-line bg-white"}`}>
                  <p className="font-semibold">{c.resumeIds.length} resumes vs {c.jobTitle}</p>
                  <p className="text-xs text-slate">
                    {c.ranking[0] && <>Top: {c.ranking[0].resumeName} ({c.ranking[0].overall}) &middot; </>}
                    {new Date(c.createdAt).toLocaleDateString()}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="min-w-0 rounded-2xl border border-line bg-white p-5 sm:p-6">
        {current ? (
          <ComparisonResult key={current.id} comparison={current} onSelect={select} selecting={selecting} selectError={selectError} />
        ) : (
          <div>
            <p className="font-display text-lg font-bold">No comparison selected</p>
            <p className="mt-1 text-slate">Choose 2 to 5 resumes and a job, or open an earlier comparison from the list.</p>
          </div>
        )}
      </section>
    </div>
  );
}
