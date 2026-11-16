"use client";

import Link from "next/link";
import { fmtTime } from "@/lib/replay";
import { clockTime, type RunRow } from "@/lib/ops";
import { useOps } from "./OpsProvider";

type Row = { key: string; time: string; patient: string; channel: string; flow: string; outcome: string; duration: string; href: string; recorded: boolean };

const TH = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

/** Conversations: live conversations when the backend is streaming, then the recorded runs. */
export function Conversations({ runs }: { runs: RunRow[] }) {
  const { config, mode, liveConversations, clinic } = useOps();
  const live: Row[] = liveConversations.map((c) => ({
    key: c.id,
    time: clockTime(c.start),
    patient: c.patient,
    channel: c.channel,
    flow: c.flow,
    outcome: c.outcome,
    duration: fmtTime(Math.max(0, new Date(c.end).getTime() - new Date(c.start).getTime())),
    href: `${config.base}/conversations/live?c=${encodeURIComponent(c.id)}`,
    recorded: false,
  }));
  // Recorded runs are all at one site (North); another site filter leaves none.
  const recorded: Row[] =
    clinic === "All sites" || clinic === "North"
      ? runs.map((r) => ({
          key: r.id,
          time: "Recorded",
          patient: r.patient,
          channel: r.channel,
          flow: r.flow,
          outcome: r.outcome,
          duration: fmtTime(r.durationMs),
          href: `${config.base}/replay/${r.id}`,
          recorded: true,
        }))
      : [];
  const rows = mode === "live" ? [...live, ...recorded] : recorded;

  return (
    <main className="mx-auto w-full max-w-[1500px] space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold text-primary">Conversations</h1>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-panel-border bg-white px-4 py-6 text-sm text-muted">No conversations at this site</p>
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-xl border border-panel-border bg-white md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-panel-border bg-panel/60">
                <tr>
                  {["Time", "Patient", "Channel", "Flow", "Outcome", "Duration", ""].map((h) => (
                    <th key={h} className={TH} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-panel-border">
                {rows.map((r) => (
                  <tr key={r.key} className="hover:bg-panel/50">
                    <td className="px-4 py-3 tabular-nums">
                      {r.recorded ? <span className="rounded-full bg-panel px-2 py-0.5 text-xs font-medium text-[#47585b]">Recorded</span> : r.time}
                    </td>
                    <td className="px-4 py-3 font-medium">{r.patient}</td>
                    <td className="px-4 py-3">{r.channel}</td>
                    <td className="px-4 py-3">{r.flow}</td>
                    <td className="px-4 py-3">{r.outcome}</td>
                    <td className="px-4 py-3 tabular-nums">{r.duration}</td>
                    <td className="px-4 py-3 text-right">
                      <Link href={r.href} className="font-medium text-primary underline-offset-2 hover:underline">
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 md:hidden">
            {rows.map((r) => (
              <li key={r.key}>
                <Link href={r.href} className="block min-h-11 rounded-xl border border-panel-border bg-white px-4 py-3">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-medium text-foreground">{r.patient}</span>
                    <span className="text-xs tabular-nums text-muted">{r.recorded ? "Recorded" : r.time}</span>
                  </span>
                  <span className="mt-0.5 block text-sm text-foreground">{r.outcome}</span>
                  <span className="mt-0.5 block text-xs text-muted">
                    {r.channel} · {r.flow} · {r.duration}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
