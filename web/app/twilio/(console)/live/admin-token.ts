/**
 * The presenter's admin token. Every /twilio/live endpoint except /status (and the demo reset) needs it
 * as the X-Admin-Token header. The console asks once and keeps it in sessionStorage for the tab; when
 * storage is blocked it lives in memory until the page reloads.
 */
const KEY = "lakeshore-admin-token";
const REJECTED = "lakeshore-admin-token-rejected";
let memory = "";

export function getAdminToken(): string {
  try {
    return sessionStorage.getItem(KEY) ?? memory;
  } catch {
    return memory;
  }
}

export function setAdminToken(token: string): void {
  memory = token;
  try {
    sessionStorage.setItem(KEY, token);
  } catch {
    /* storage can be blocked */
  }
}

export function clearAdminToken(): void {
  memory = "";
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* storage can be blocked */
  }
}

export function adminHeaders(extra?: Record<string, string>): Record<string, string> {
  return { ...extra, "X-Admin-Token": getAdminToken() };
}

/** Call after a 401: forget the token and send the presenter back to the prompt. */
export function rejectAdminToken(): void {
  clearAdminToken();
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REJECTED));
}

export function onAdminTokenRejected(cb: () => void): () => void {
  window.addEventListener(REJECTED, cb);
  return () => window.removeEventListener(REJECTED, cb);
}
