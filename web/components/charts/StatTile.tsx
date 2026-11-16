import { cn } from "@/lib/cn";

/** Single headline number with an optional target and delta. No plot, so no hover layer. */
export function StatTile({
  label, value, target, delta, good, dir, className,
}: {
  label: string;
  value: string;
  target?: string;
  /** e.g. "-1.2 pts vs last week" */
  delta?: string;
  /** true = improvement, false = regression, undefined = neutral. Colour only; the arrow follows `dir`. */
  good?: boolean;
  /** Direction the number moved ("down" for a falling no-show rate that is good). No arrow when absent. */
  dir?: "up" | "down";
  className?: string;
}) {
  return (
    <div className={cn("rounded-2xl border border-panel-border bg-white p-4", className)}>
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 text-3xl font-semibold tracking-tight text-primary tabular-nums">{value}</p>
      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
        {target && <span>Target {target}</span>}
        {delta && (
          <span className={cn("font-medium", good === true && "text-[#1d7a4d]", good === false && "text-[#b4402f]")}>
            {dir ? (dir === "up" ? "▲ " : "▼ ") : ""}
            {delta}
          </span>
        )}
      </div>
    </div>
  );
}
