export type NodeStatus = "built" | "production";

/** Trust boundary look: "baa" = vendor under our BAA, "phi" = where PHI is stored (shaded), "model" = separate vendor with its own BAA. */
export type ZoneTone = "plain" | "baa" | "phi" | "model";
/** `short` replaces the label when the full one would not fit at a readable size. */
export type DiagramZone = { id: string; label: string; short?: string; x: number; y: number; w: number; h: number; tone?: ZoneTone };
export type DiagramNode = {
  id: string;
  label: string;
  sub?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  status: NodeStatus;
};
/** `async` draws the edge dashed (webhook callbacks, bus events). */
/** `labelAt` moves the label along the edge (0 = at `from`, 1 = at `to`; default 0.5) to clear a zone label or a box. */
export type DiagramEdge = { from: string; to: string; label?: string; bidirectional?: boolean; async?: boolean; labelAt?: number };
export type DiagramNote = { what: string; why: string };

export type DiagramConfig = {
  zones: DiagramZone[];
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  notes: Record<string, DiagramNote>;
};

/** A hop of a flow, as the diagram draws it: from/to are diagram node ids. */
export type ActiveHop = { n: string; label?: string; from: string; to: string; then?: string | string[]; style?: "sync" | "async" | "failure" };
