import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BackLink } from "@/components/console";
import { flowFor, replayFiles } from "@/lib/replay-files";
import { BLAND_SCENARIOS } from "../../../diagram-config";
import { flows, scenarioFlow } from "../../../flows";
import { ReplayClient } from "./ReplayClient";

type Params = Promise<{ scenario: string }>;

export function generateStaticParams() {
  return BLAND_SCENARIOS.map((s) => ({ scenario: s.id }));
}

function title(scenario: string): string {
  const p = join(process.cwd(), "public", "replays", "bland", scenario, "meta.json");
  return (JSON.parse(readFileSync(p, "utf8")) as { title: string }).title;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { scenario } = await params;
  if (!BLAND_SCENARIOS.some((s) => s.id === scenario)) return {};
  return { title: `${title(scenario)} | Lakeshore AI Front Desk` };
}

export default async function Page({ params }: { params: Params }) {
  const { scenario } = await params;
  if (!BLAND_SCENARIOS.some((s) => s.id === scenario)) notFound();
  return (
    <main className="mx-auto w-full max-w-[1600px] flex-1 p-4">
      <BackLink href="/bland/conversations">Conversations</BackLink>
      <Suspense fallback={null}>
        <ReplayClient scenario={scenario} flow={flowFor(flows, scenarioFlow, scenario)} available={replayFiles("bland", scenario)} />
      </Suspense>
    </main>
  );
}
