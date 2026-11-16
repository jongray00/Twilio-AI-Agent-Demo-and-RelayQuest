import { cn } from "@/lib/cn";

export type BriefStep = { name: string; when: string; gate: string };

/** The story on one screen: numbers, three questions, a rollout with gates, compliance chips. Server component. */
export function Brief({
  tiles,
  questions,
  steps,
  recovered,
  chips,
}: {
  tiles: { value: string; label: string }[];
  questions: string[];
  steps: BriefStep[];
  recovered: string;
  chips: string[];
}) {
  return (
    <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
      <h1 className="text-xl font-semibold text-primary">Brief</h1>

      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="The problem in numbers">
        {tiles.map((t) => (
          <li key={t.label} className="rounded-xl border border-panel-border bg-white px-4 py-3">
            <p className="text-3xl font-semibold tabular-nums tracking-tight text-primary">{t.value}</p>
            <p className="mt-0.5 text-sm text-muted">{t.label}</p>
          </li>
        ))}
      </ul>

      <section aria-label="Discovery questions">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Discovery</h2>
        <ol className="space-y-2">
          {questions.map((q, i) => (
            <li key={q} className="flex gap-3 rounded-xl border border-panel-border bg-white px-4 py-3 text-foreground">
              <span className="font-semibold text-primary">{i + 1}</span>
              {q}
            </li>
          ))}
        </ol>
      </section>

      <section aria-label="Rollout">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Rollout</h2>
          <p className="text-sm font-semibold text-primary">{recovered}</p>
        </div>
        <ol className="grid gap-3 md:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.name} className="relative rounded-xl border border-panel-border bg-white px-4 py-3">
              <p className="text-xs font-semibold text-primary">
                {i + 1} · {s.when}
              </p>
              <p className="mt-0.5 font-semibold text-foreground">{s.name}</p>
              <p className="mt-1 text-sm text-muted">Gate: {s.gate}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-label="Compliance">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Compliance</h2>
        <ul className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <li key={c} className={cn("rounded-full bg-accent/10 px-3 py-1.5 text-sm font-medium text-primary")}>
              {c}
            </li>
          ))}
        </ul>
      </section>

      <p className="text-xs text-muted">Illustrative figures for a fictional customer.</p>
    </main>
  );
}
