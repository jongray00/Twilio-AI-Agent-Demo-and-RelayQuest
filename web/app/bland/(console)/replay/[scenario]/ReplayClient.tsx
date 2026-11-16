"use client";

import { useSearchParams } from "next/navigation";
import { ReplayPlayer, type Available } from "@/components/replay";
import type { Flow } from "@/lib/flows";
import { blandComponentMap, blandDiagramConfig } from "../../../diagram-config";

const ROUTE_HEIGHT = "lg:h-[calc(100dvh-8rem)] lg:min-h-[560px]";

export function ReplayClient({ scenario, flow, available }: { scenario: string; flow: Flow | null; available: Available }) {
  const q = useSearchParams();
  return (
    <ReplayPlayer
      basePath={`/replays/bland/${scenario}`}
      diagramConfig={blandDiagramConfig}
      componentMap={blandComponentMap}
      startMs={Number(q.get("t")) || 0}
      autoplay={q.get("autoplay") === "1"}
      heightClassName={ROUTE_HEIGHT}
      flow={flow}
      available={available}
    />
  );
}
