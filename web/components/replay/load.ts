export async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

/** Which optional replay files exist. Pages compute this at build time so the player never requests a missing file. */
export type Available = { messages?: boolean; transcript?: boolean; schedule?: boolean; audio?: boolean };

/** Messages the main window sends the presenter window over BroadcastChannel. */
export type ClockMessage = { kind: "clock"; t: number; playing: boolean; rate: number };
export type HelloMessage = { kind: "hello" };
export const channelName = (base: string) => `lakeshore-replay:${base.replace(/\/$/, "")}`;
