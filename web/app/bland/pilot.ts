import type { PilotRanges, RangeView } from "@/components/console/types";
import { avg, dailySeries, money, r1, sum, tail } from "@/lib/pilot";
import d from "./dashboard/data.json";

function view(days: 7 | 30): RangeView {
  const w = days === 7 ? 1 : 4;
  const pilot = dailySeries(d.no_show_pilot, days);
  const control = dailySeries(d.no_show_control, days);
  return {
    tiles: [
      { label: "Conversations", value: sum(tail(d.calls, w)).toLocaleString("en-US") },
      { label: "Handled without staff", value: `${r1(avg(tail(d.containment, w)))}%` },
      { label: "Answered in one ring", value: `${r1(avg(tail(d.answered_one_ring, w)))}%` },
      { label: "No-show rate", value: `${r1(avg(tail(d.no_show_pilot, w)))}%` },
      { label: "Recovered", value: money(sum(tail(d.dollars_weekly, w))) },
    ],
    chart: {
      title: "No-show rate, pilot vs control",
      subtitle: `Percent of booked visits, pilot days ${pilot.labels[0].slice(1)} to ${d.weeks.length * 7}`,
      labels: pilot.labels,
      series: [
        { name: "Pilot clinics", values: pilot.values },
        { name: "Control clinics", values: control.values },
      ],
      unit: "%",
    },
  };
}

export const pilotRanges: PilotRanges = { 7: view(7), 30: view(30) };
