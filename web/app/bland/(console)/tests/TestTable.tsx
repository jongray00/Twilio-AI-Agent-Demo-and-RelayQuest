import { cn } from "@/lib/cn";

export type Scenario = {
  name: string;
  category: string;
  goal: string;
  persona: string;
  expected_outcome: string;
  pass_criteria: string[];
  notes?: string;
};
export type Result = {
  name: string;
  category?: string;
  outcome?: string;
  passed: boolean;
  duration_s?: number;
  notes?: string;
  fixed_after_testing?: boolean;
  fix_note?: string;
};

const CATEGORY: Record<string, string> = { HAPPY_PATH: "Happy path", EDGE_CASE: "Edge case", ANGRY_CALLER: "Angry caller" };
const title = (name: string) => {
  const t = name.replace(/_/g, " ").replace(/\bdob\b/i, "DOB");
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const score = (r: Result) => r.notes?.match(/score\s+(\d+(?:\.\d+)?)/i)?.[1];

type Row = { s: Scenario; r?: Result };

function Pill({ r }: { r?: Result }) {
  if (!r) return <span className="rounded-full bg-panel px-2.5 py-0.5 text-xs font-medium text-[#47585b]">Not run</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", r.passed ? "bg-[#e1f3e8] text-[#14663c]" : "bg-[#fdf0e6] text-[#8a3d0d]")}>
        {r.passed ? "Passed" : "Failed"}
      </span>
      {r.fixed_after_testing && <span className="rounded-full bg-[#fff4e0] px-2 py-0.5 text-xs font-semibold text-[#8a5a00]">Fixed after testing</span>}
    </span>
  );
}

function Notes({ r }: { r?: Result }) {
  if (!r) return <span className="text-muted">-</span>;
  const sc = score(r);
  const long = r.notes && !/^score\s+[\d.]+$/i.test(r.notes.trim());
  return (
    <div>
      {sc && <span className="tabular-nums">Score {sc}</span>}
      {(long || r.fix_note) && (
        <details className="mt-0.5 text-xs text-muted">
          <summary className="flex min-h-11 cursor-pointer items-center sm:min-h-0 sm:py-1">Details</summary>
          {long && <p>{r.notes}</p>}
          {r.fix_note && <p className="mt-1"><span className="font-semibold text-foreground">Fix: </span>{r.fix_note}</p>}
        </details>
      )}
    </div>
  );
}

export function TestTable({ scenarios, results }: { scenarios: Scenario[]; results: Result[] | null }) {
  const byName = new Map((results ?? []).map((r) => [r.name, r]));
  const rows: Row[] = scenarios.map((s) => ({ s, r: byName.get(s.name) }));
  rows.sort((a, b) => Number(Boolean(b.r)) - Number(Boolean(a.r)));
  const run = results ?? [];
  const passed = run.filter((r) => r.passed).length;
  const failed = run.filter((r) => !r.passed);
  const fixed = failed.filter((r) => r.fixed_after_testing).length;
  const fixedNote = !failed.length ? "" : fixed === failed.length ? " (fixed after testing)" : ` (${fixed} fixed after testing)`;
  const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

  return (
    <div className="space-y-4">
      <p className="text-sm font-medium text-foreground" aria-live="polite">
        {run.length} of {scenarios.length} run: {passed} passed, {failed.length} failed{fixedNote}
      </p>

      <div className="hidden overflow-hidden rounded-xl border border-panel-border bg-white md:block">
        <table className="w-full text-sm">
          <thead className="border-b border-panel-border bg-panel/60">
            <tr>
              {["Scenario", "Category", "Result", "Duration", "Notes"].map((h) => (
                <th key={h} scope="col" className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-panel-border">
            {rows.map(({ s, r }) => (
              <tr key={s.name} className={cn("align-top", !r && "bg-panel/50 text-[#5b6b6e]")}>
                <td className={cn("px-4 py-3 font-medium", r && "text-foreground")}>{title(s.name)}</td>
                <td className="px-4 py-3">{CATEGORY[s.category] ?? s.category}</td>
                <td className="px-4 py-3"><Pill r={r} /></td>
                <td className="px-4 py-3 tabular-nums">{r?.duration_s != null ? `${r.duration_s.toFixed(0)} s` : "-"}</td>
                <td className="px-4 py-3"><Notes r={r} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="space-y-2 md:hidden">
        {rows.map(({ s, r }) => (
          <li key={s.name} className={cn("rounded-xl border border-panel-border px-4 py-3", r ? "bg-white" : "bg-panel/50 text-[#5b6b6e]")}>
            <p className={cn("font-medium", r && "text-foreground")}>{title(s.name)}</p>
            <p className="text-xs">{CATEGORY[s.category] ?? s.category}{r?.duration_s != null ? ` · ${r.duration_s.toFixed(0)} s` : ""}</p>
            <div className="mt-2"><Pill r={r} /></div>
            {r && <div className="mt-2 text-sm"><Notes r={r} /></div>}
          </li>
        ))}
      </ul>
    </div>
  );
}
