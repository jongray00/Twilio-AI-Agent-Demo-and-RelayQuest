import type { Metadata } from "next";
import { Conversations } from "@/components/console";
import { loadRuns } from "@/lib/replay-files";
import { flows, scenarioFlow } from "../../flows";
import { BLAND_SCENARIOS } from "../../diagram-config";

export const metadata: Metadata = { title: "Conversations | Lakeshore AI Front Desk" };

export default function Page() {
  const { rows } = loadRuns("bland", BLAND_SCENARIOS.map((s) => s.id), scenarioFlow, flows);
  return <Conversations runs={rows} />;
}
