import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PresenterView } from "@/components/replay";
import { flowFor } from "@/lib/replay-files";
import { BLAND_SCENARIOS } from "../../../diagram-config";
import { flows, scenarioFlow } from "../../../flows";

export const metadata: Metadata = { title: "Presenter view" };

export function generateStaticParams() {
  return BLAND_SCENARIOS.map((s) => ({ scenario: s.id }));
}

export default async function Page({ params }: { params: Promise<{ scenario: string }> }) {
  const { scenario } = await params;
  if (!BLAND_SCENARIOS.some((s) => s.id === scenario)) notFound();
  return <PresenterView basePath={`/replays/bland/${scenario}`} flow={flowFor(flows, scenarioFlow, scenario)} />;
}
