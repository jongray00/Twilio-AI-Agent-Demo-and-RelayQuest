import type { DiagramConfig } from "@/components/diagram/types";
import type { Flow } from "@/lib/flows";
import type { LensConfig } from "@/lib/lenses";

export type HopTweak = {
  /** Sideways distance of the arrow's apex (svg units), to route around a box. */
  bulge?: number;
  /** Extra sideways shift of the arrow itself, on top of the automatic spacing of parallel arrows. */
  off?: number;
  /** Shift of the number and label. */
  dx?: number;
  dy?: number;
};

/** The boxes, lens content and layout tweaks of a tab that draws its own diagram. */
export type FlowBoard = { diagram: DiagramConfig; lens?: LensConfig; tweaks?: Record<string, HopTweak> };
/** A flow with its own board: the whiteboard draws these boxes and the tab has no live replay behind it. */
export type BoardFlow = Flow & { board: FlowBoard };

export type WhiteboardConfig = {
  /** Handwritten title in the top-left corner. */
  title: string;
  /** One tab per flow; selecting one draws its numbered hops, one per press. */
  flows: Array<Flow | BoardFlow>;
  /** Per-hop layout tweaks, keyed "<flowId>:<hop n>". */
  tweaks?: Record<string, HopTweak>;
  /** Interfaces and Security lens content and what each discovery goal lights up. Omit for a board without lenses. */
  lens?: LensConfig;
};
