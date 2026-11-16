import type { WhiteboardConfig } from "@/components/whiteboard";
import { flows } from "./flows";
import { blandLens } from "./lens-content";
import { blandWebFlow } from "./web-client";

/** Whiteboard tabs are the route's flows; `tweaks` move single labels off crowded arrows ("<flow>:<hop>"). */
export const blandWhiteboard: WhiteboardConfig = {
  title: "Lakeshore + Bland",
  flows: [...flows, blandWebFlow],
  tweaks: {},
  lens: blandLens,
};
