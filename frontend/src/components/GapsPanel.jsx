import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";

// Skill gaps of ONE comparison, and an OPTIONAL learning roadmap.
// Learning never changes the score, and the student is never blocked: follow the roadmap, learn elsewhere, or skip.

const CHOICES = [
  ["follow_roadmap", "Follow a roadmap"],
  ["learn_externally", "I will learn on my own"],
  ["skip", "Skip for now"],
];
const IMPORTANCE = { required: "Required", preferred: "Preferred", soft: "Soft skill" };

export default function GapsPanel({ analysisId }) {
  const [data, setData] = useState(null);
  const [picked, setPicked] = useState([]);       // gap skills chosen for a roadmap
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await api(`/learning/${analysisId}`));
    } catch (err) {
      setError(err.message);
    }
  }, [analysisId]);
  useEffect(() => { load(); }, [load]);

  async function choose(choice) {
    setError("");
    try {
      const r = await api(`/learning/${analysisId}/choice`, { method: "POST", body: { choice } });
      setData((d) => ({ ...d, progress: r.progress }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function makeRoadmap() {
    setError("");
    setBusy(true);
    try {
      await api(`/learning/${analysisId}/roadmap`, { method: "POST", body: { skills: picked } });
      setPicked([]);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function tick(roadmapId, skill, task, done) {
    try {
      const r = await api(`/learning/${analysisId}/progress`, { method: "PATCH", body: { roadmapId, skill, task, done } });
      setData((d) => ({ ...d, progress: r.progress }));
    } catch (err) {
      setError(err.message);
    }
  }

  if (!data) return <p className="text-sm text-slate">{error || "Looking at your skill gaps…"}</p>;
  const { gaps, progress, roadmaps } = data;
  const isDone = (rid, skill, t) => progress.done.some((d) => d.roadmapId === String(rid) && d.skill === skill && d.task === t);

  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-display text-lg font-bold">Skill gaps and learning <span className="font-normal text-slate">(optional)</span></h3>
        <p className="text-sm text-slate">
          Learning is your choice. It never changes your score: only a skill assessment can add evidence.
        </p>
      </div>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {gaps.gaps.length === 0 ? (
        <p className="rounded-lg bg-paper p-3 text-sm">No gaps: every skill this job asks for was found in your resume.</p>
      ) : (
        <>
          <p className="text-sm">
            {gaps.summary.total} gaps &middot; about {gaps.summary.estimated_weeks_total} weeks of regular study in total (rough estimate), in the order below.
          </p>
          <ul className="grid gap-2">
            {gaps.gaps.map((g) => (
              <li key={g.skill} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 font-semibold">
                    {g.kind === "technical" && (
                      <input type="checkbox" checked={picked.includes(g.skill)} disabled={!picked.includes(g.skill) && picked.length >= 5}
                        onChange={() => setPicked((p) => (p.includes(g.skill) ? p.filter((x) => x !== g.skill) : [...p, g.skill]))} />
                    )}
                    {g.order}. {g.skill}
                  </label>
                  <span className="rounded-full bg-paper px-2 py-0.5 text-xs font-semibold">
                    {IMPORTANCE[g.importance]} &middot; {g.status === "missing" ? "not found" : "partly shown"} &middot; ~{g.estimated_weeks} wk
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate">Job says: &ldquo;{g.why_it_matters}&rdquo;</p>
                <p className="mt-1 text-xs">
                  Level asked: <b>{g.required_level}</b> &middot; You now: <b>{g.current.known_level}</b>. {g.current.detail}
                </p>
                {g.builds_on.length > 0 && (
                  <p className="mt-1 text-xs text-slate">Builds on: {g.builds_on.map((b) => `${b.skill} (${b.state})`).join(", ")}.</p>
                )}
                {g.learn_first.length > 0 && <p className="mt-1 text-xs font-medium">Learn first: {g.learn_first.join(", ")}.</p>}
              </li>
            ))}
          </ul>
          <ul className="list-disc pl-5 text-xs text-slate">{gaps.notes.map((n) => <li key={n}>{n}</li>)}</ul>

          <div className="rounded-lg bg-paper p-3">
            <p className="text-sm font-semibold">What would you like to do?</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {CHOICES.map(([id, label]) => (
                <button key={id} onClick={() => choose(id)}
                  className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${progress.choice === id ? "border-ink bg-ink text-white" : "border-line bg-white hover:border-ink"}`}>
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button disabled={busy || picked.length === 0} onClick={makeRoadmap}
                className="rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-white hover:bg-ink-soft disabled:opacity-60">
                {busy ? "The AI is writing your roadmap…" : `Create a roadmap for ${picked.length || "the"} chosen skill${picked.length === 1 ? "" : "s"}`}
              </button>
              <span className="text-xs text-slate">Tick up to 5 technical skills above first.</span>
            </div>
          </div>
        </>
      )}

      {roadmaps.map((r) => (
        <div key={r.id} className="rounded-lg border border-line p-3">
          <p className="font-semibold">
            Roadmap: {r.skills.join(", ")} <span className="font-normal text-slate">&middot; about {r.totalWeeks} weeks &middot; {new Date(r.createdAt).toLocaleDateString()}</span>
          </p>
          {r.items.map((it) => (
            <details key={it.skill} className="mt-2 text-sm" open={roadmaps[0].id === r.id}>
              <summary className="cursor-pointer font-medium">{it.skill} &middot; {it.duration_weeks} wk &middot; {it.objective}</summary>
              <p className="mt-1 text-xs font-semibold">Topics</p>
              <ol className="list-decimal pl-5 text-xs">{it.topics.map((t) => <li key={t}>{t}</li>)}</ol>
              <p className="mt-1 text-xs font-semibold">Practice (tick when done)</p>
              <ul className="text-xs">
                {it.practical_tasks.map((t, i) => (
                  <li key={t}>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={isDone(r.id, it.skill, i)} onChange={(e) => tick(r.id, it.skill, i, e.target.checked)} /> {t}
                    </label>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs font-semibold">Resources (named, please check they are available)</p>
              <ul className="list-disc pl-5 text-xs">{it.resources.map((x) => <li key={x.title}>{x.title} <span className="text-slate">({x.type})</span></li>)}</ul>
              <p className="mt-1 text-xs font-semibold">You are ready when</p>
              <ul className="list-disc pl-5 text-xs">{it.completion_criteria.map((c) => <li key={c}>{c}</li>)}</ul>
            </details>
          ))}
          <p className="mt-2 text-xs text-slate">{r.notes.join(" ")}</p>
        </div>
      ))}
    </section>
  );
}
