// Backend calls for the patient portal pages (vendor-neutral): JSON POST with a timeout and a readable error.
import { API_BASE } from "@/lib/ops";

export class PortalApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  if (!API_BASE) throw new PortalApiError(0, "The service is not available.");
  let r: Response;
  try {
    r = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw new PortalApiError(0, "The service is not available.");
  }
  if (!r.ok) {
    let msg = "";
    try {
      msg = ((await r.json()) as { message?: string }).message ?? "";
    } catch {
      /* no body */
    }
    throw new PortalApiError(r.status, msg || "The service is not available.");
  }
  return (await r.json()) as T;
}
