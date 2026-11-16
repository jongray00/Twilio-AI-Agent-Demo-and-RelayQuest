/** A node id, or an ordered chain of node ids the hop carries on into (tool, then service, then system of record). */
export type Then = string | string[];
export type HopStyle = "sync" | "async" | "failure";
export type HopMatch = { type?: string; component?: string; label?: string };   // matched against replay events, any field may be a prefix (e.g. type "tool." ) ; all given fields must match
export type FlowHop = { n: string; label: string; from: string; to: string; style?: HopStyle; built?: boolean; match?: HopMatch[]; implied?: boolean; then?: Then; once?: boolean }; // n "1".."12" or "5a"; label 2-4 words; from/to = diagram node ids
export type Flow = { id: string; title: string; goal?: string; hops: FlowHop[] };

// once: the hop lights on its first match only; a later matching event stays on the current hop (e.g. the record lookup before a reminder).
// then: a node, or an ordered chain of nodes, the hop carries on into (a tool box into the service, then a system of record). It lights with the hop, reached by plain arrows from `to` one step at a time, no number of its own.
// implied: a hop with no event of its own that lights right after the hop before it in live (interactive and Operations) views; replays never draw it from an event.

/** The chain of node ids a hop carries on into, empty when it does not. */
export const thenChain = (then: Then | undefined): string[] => (then === undefined ? [] : typeof then === "string" ? [then] : then);
