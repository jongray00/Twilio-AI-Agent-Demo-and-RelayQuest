"use client";

import { ReplayPlayer } from "@/components/replay";
import { Whiteboard } from "@/components/whiteboard";
import { blandComponentMap, blandDiagramConfig } from "../../diagram-config";
import { flows, scenarioFlow } from "../../flows";
import { blandWhiteboard } from "../../whiteboard-config";

/** First replay that runs the selected flow. */
const firstScenario = (flowId: string) => Object.keys(scenarioFlow).find((id) => scenarioFlow[id] === flowId) ?? Object.keys(scenarioFlow)[0];

const ROUTE_HEIGHT = "lg:h-[calc(100dvh-7rem)] lg:min-h-[560px]";

export function WhiteboardClient() {
  return (
    <Whiteboard
      diagram={blandDiagramConfig}
      config={blandWhiteboard}
      exitHref="/bland"
      player={(headerExtra, flowId) => (
        <ReplayPlayer
          key={flowId}
          basePath={`/replays/bland/${firstScenario(flowId)}`}
          diagramConfig={blandDiagramConfig}
          componentMap={blandComponentMap}
          heightClassName={ROUTE_HEIGHT}
          headerExtra={headerExtra}
          flow={flows.find((f) => f.id === flowId) ?? null}
        />
      )}
    />
  );
}
