import { Link } from "react-router-dom";

// Shows ONE multi-resume comparison: recommendation, explanation, ranking, factor-by-factor bars,
// strengths and weaknesses, and a "Use this resume" button for each resume.

const COLORS = ["bg-teal", "bg-marigold", "bg-ink", "bg-slate", "bg-teal/60"];

function Bar({ value, color }) {
  return (
    <div className="h-2 w-full rounded-full bg-line">
      <div className={`h-2 rounded-full ${color}`} style={{ width: `${Math.max(2, value)}%` }} />
    </div>
  );
}

export default function ComparisonResult({ comparison: c, onSelect, selecting, selectError }) {
  const ranking = c.ranking || [];
  const report = c.report;
  const order = ranking.map((r) => String(r.analysisId)); // column order = ranking order
  const colorOf = (analysisId) => COLORS[order.indexOf(String(analysisId)) % COLORS.length];
  const recommended = ranking.find((r) => String(r.resumeId) === String(c.recommendedResumeId));
  const selected = ranking.find((r) => String(r.resumeId) === String(c.selectedResumeId));

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-slate">{c.jobTitle} &middot; scored as <b>{c.roleProfile?.name}</b> (same weights for every resume)</p>
        {recommended ? (
          <h2 className="mt-1 font-display text-2xl font-bold">
            Recommended: {recommended.resumeName}
            {c.closeCall && <span className="ml-2 rounded-full bg-marigold/30 px-2 py-0.5 align-middle text-xs font-semibold">Close call</span>}
          </h2>
        ) : (
          <h2 className="mt-1 font-display text-2xl font-bold">
            No single winner <span className="ml-2 rounded-full bg-marigold/30 px-2 py-0.5 align-middle text-xs font-semibold">Tie</span>
          </h2>
        )}
        <p className="mt-2 max-w-4xl text-sm">{c.explanation?.text}</p>
        <p className="mt-1 text-xs text-slate">
          {c.explanation?.source === "llm" ? "Wording written by the AI and checked against the numbers." : "Wording built directly from the numbers."}
          {" "}The AI never changes a rank or a score.
        </p>
      </div>

      {(report?.caveats || []).map((cv, i) => (
        <p key={i} className="rounded-lg bg-marigold/20 p-3 text-sm"><b>Please note:</b> {cv.text}</p>
      ))}

      <section>
        <h3 className="font-display text-lg font-bold">Ranking</h3>
        <ul className="mt-2 grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {ranking.map((r) => (
            <li key={String(r.analysisId)} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">
                  <span className={`mr-2 inline-block h-3 w-3 rounded-full ${colorOf(r.analysisId)}`} />
                  #{r.rank} {r.resumeName} <span className="font-normal text-slate">(v{r.versionNo})</span>
                </p>
                <p className="text-sm">
                  <b className="text-lg">{r.overall ?? "–"}</b>
                  <span className="text-slate"> &middot; if missing info counted as zero: {r.lowerBound ?? "–"} &middot; coverage {Math.round(r.coverage * 100)}%</span>
                </p>
              </div>
              <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                <div>
                  {r.strengths.length === 0 && <p className="text-slate">No clear lead on any factor.</p>}
                  {r.strengths.map((s, i) => <p key={i} className="text-teal">&#9650; {s.factor}: leads by {s.lead_by}</p>)}
                </div>
                <div>
                  {r.weaknesses.map((s, i) => <p key={i} className="text-slate">&#9660; {s.factor}: behind by {s.behind_by}</p>)}
                  {(r.missingInfoNotes || []).map((n, i) => <p key={i} className="text-slate">&#8505; {n}</p>)}
                </div>
              </div>
              <div className="mt-2 flex items-center gap-3">
                <button disabled={selecting} onClick={() => onSelect(r.resumeId)}
                  className="rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-white hover:bg-ink-soft disabled:opacity-60">
                  {String(c.selectedResumeId) === String(r.resumeId) ? "Chosen ✓" : "Use this resume"}
                </button>
                {String(c.recommendedResumeId) !== String(r.resumeId) && <span className="text-xs text-slate">You can choose any resume, not only the recommended one.</span>}
              </div>
            </li>
          ))}
        </ul>
        {selectError && <p className="mt-2 text-sm text-red-700">{selectError}</p>}
        {selected && (
          <p className="mt-2 rounded-lg bg-paper p-3 text-sm">
            You chose <b>{selected.resumeName}</b> for this job.{" "}
            <Link className="font-semibold underline" to={`/analyses?open=${selected.analysisId}`}>See its skill gaps and optional learning roadmap</Link>.
            Assessments come in a later phase.
          </p>
        )}
      </section>

      {report && (
        <section>
          <h3 className="font-display text-lg font-bold">Factor by factor</h3>
          <p className="text-xs text-slate">Each bar is the factor score (0 to 100). Same weights for every resume.</p>
          <ul className="mt-2 grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {report.factors.map((row) => (
              <li key={row.id} className="rounded-lg border border-line p-3">
                <p className="text-sm font-semibold">{row.name} <span className="font-normal text-slate">(weight {row.weight}%)</span></p>
                <div className="mt-2 space-y-1.5">
                  {order.map((aid) => {
                    const cell = row.cells[aid];
                    const name = ranking.find((r) => String(r.analysisId) === aid)?.resumeName;
                    return (
                      <div key={aid} className="grid grid-cols-[8rem_1fr_4.5rem] items-center gap-2 text-xs">
                        <span className="truncate" title={name}>{name}</span>
                        {cell.status === "evaluated" ? <Bar value={cell.score} color={colorOf(aid)} /> : <span className="text-slate">{cell.status === "not_provided" ? "not provided" : "not applicable"}</span>}
                        <span className="text-right font-semibold">{cell.status === "evaluated" ? cell.score.toFixed(1) : ""}{row.leader_id === aid ? " ★" : ""}</span>
                      </div>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
          {report.top_vs_second.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer font-medium">Why the top two differ</summary>
              <p className="mt-1 text-xs text-slate">Points each factor adds to the overall score, first minus second. They add up to the gap of {c.gap}.</p>
              <ul className="mt-1 space-y-0.5 text-xs">
                {report.top_vs_second.map((d, i) => (
                  <li key={i}>{d.factor}: <b>{d.contribution_difference > 0 ? "+" : ""}{d.contribution_difference}</b></li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
      <p className="text-xs text-slate">{report?.disclaimer}</p>
    </div>
  );
}
