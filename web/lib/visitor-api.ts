// Backend calls for a visitor page (vendor-neutral): the caller passes its route's API prefix.
// Every call has a timeout and turns failures into a VisitorApiError with a readable message.
import { API_BASE } from "@/lib/ops";

export class VisitorApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export type VisitorStart = {
  token: string;
  identity: string;
  conversation_sid: string;
  conversation_id: string;
  patient_label: string;
  account_number: string;
  visits: { display: string }[];
  /** False when this visitor used their calls for the hour (chat still works). */
  voice_allowed?: boolean;
};

export type VisitorEventRow = {
  id: number;
  conversation_id?: string | null;
  t: string;
  type: string;
  component?: string;
  label?: string;
  payload?: Record<string, unknown>;
};

export type VisitorHandoff = { reason: string; summary: string };
export type VisitorStatus = { live: boolean; resting: boolean; voice_allowed?: boolean };
export type VisitorCallStatus = { in_call: boolean; call_sid: string | null; ended_reason: string | null };

const UNAVAILABLE = "The service is not available.";

async function call<T>(method: "GET" | "POST", url: string, body?: unknown, timeoutMs = 45_000): Promise<T> {
  if (!API_BASE) throw new VisitorApiError(0, "no_backend", UNAVAILABLE);
  let r: Response;
  try {
    r = await fetch(`${API_BASE}${url}`, {
      method,
      cache: "no-store",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new VisitorApiError(0, "network", UNAVAILABLE);
  }
  if (!r.ok) {
    let code = "";
    let msg = "";
    try {
      const j = (await r.json()) as { error?: string; message?: string };
      code = j.error ?? "";
      msg = j.message ?? "";
    } catch {
      /* no body */
    }
    throw new VisitorApiError(r.status, code, msg || UNAVAILABLE);
  }
  return (await r.json()) as T;
}

/** `prefix` is the route's visitor API path, for example "/<route>/visitor". */
export function visitorApi(prefix: string) {
  const q = (o: Record<string, string | undefined>) =>
    new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1])).toString();
  return {
    start: (visitorId: string) => call<VisitorStart>("POST", `${prefix}/start`, { visitor_id: visitorId }),
    events: (visitorId: string, since?: string) =>
      call<{ events: VisitorEventRow[] }>("GET", `${prefix}/events?${q({ visitor_id: visitorId, since })}`, undefined, 10_000).then((r) => r.events ?? []),
    /** null until the visitor has been handed off. */
    handoff: (visitorId: string) =>
      call<VisitorHandoff>("GET", `${prefix}/handoff?${q({ visitor_id: visitorId })}`, undefined, 10_000).catch((e) => {
        if (e instanceof VisitorApiError && e.status === 404) return null;
        throw e;
      }),
    status: (visitorId?: string) => call<VisitorStatus>("GET", `${prefix}/status?${q({ visitor_id: visitorId })}`, undefined, 10_000),
    /** The visitor's latest call as transcript lines, including the turn in progress. */
    callTranscript: (visitorId: string) =>
      call<VisitorCallTranscript>("GET", `${prefix}/call-transcript?${q({ visitor_id: visitorId })}`, undefined, 10_000),
    callStatus: (visitorId: string) => call<VisitorCallStatus>("GET", `${prefix}/call-status?${q({ visitor_id: visitorId })}`, undefined, 10_000),
  };
}

export type VisitorCallTurn = { turn: number; caller: string; ava: string };
export type VisitorCallTranscript = { call_sid: string | null; greeting: string; turns: VisitorCallTurn[]; live: VisitorCallTurn | null };

export type VisitorApi = ReturnType<typeof visitorApi>;
