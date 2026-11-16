"use client";

import { useEffect, useState } from "react";
import { API_BASE } from "@/lib/ops";
import { LiveConsole } from "./LiveConsole";
import { getAdminToken, onAdminTokenRejected, rejectAdminToken, setAdminToken } from "./admin-token";

type State = "checking" | "off" | "token" | "on";

/** Does the backend accept this admin token? A cheap gated read with an empty window. */
async function accepted(token: string): Promise<boolean | null> {
  try {
    const since = encodeURIComponent(new Date().toISOString());
    const r = await fetch(`${API_BASE}/twilio/live/transcript?since=${since}`, {
      cache: "no-store",
      headers: { "X-Admin-Token": token },
      signal: AbortSignal.timeout(8000),
    });
    if (r.status === 401 || r.status === 503) return false;
    return r.ok ? true : null;
  } catch {
    return null;
  }
}

/**
 * The presenter console only renders when the backend reports live controls on (LIVE_CONTROLS_ENABLED),
 * and only after the presenter enters the admin token (ADMIN_TOKEN in backend/.env) once per tab.
 */
export function LiveGate() {
  const [state, setState] = useState<State>("checking");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/twilio/live/status`, { cache: "no-store", signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.json() : { controls: false }))
      .then(async (j: { controls?: boolean }) => {
        if (!alive) return;
        if (j.controls !== true) return setState("off");
        const saved = getAdminToken();
        if (saved && (await accepted(saved)) !== false) {
          if (alive) setState("on");
          return;
        }
        if (saved) rejectAdminToken();
        if (alive) setState("token");
      })
      .catch(() => alive && setState("off"));
    const stop = onAdminTokenRejected(() => {
      setError("The admin token was not accepted. Enter it again.");
      setState((s) => (s === "on" ? "token" : s));
    });
    return () => {
      alive = false;
      stop();
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = draft.trim();
    if (!token) return;
    setBusy(true);
    setError("");
    const ok = await accepted(token);
    setBusy(false);
    if (ok === false) return setError("That token was not accepted.");
    if (ok === null) return setError("The backend did not answer. Try again.");
    setAdminToken(token);
    setDraft("");
    setState("on");
  };

  if (state === "on") return <LiveConsole />;
  if (state === "token")
    return (
      <main className="flex min-h-[60vh] items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-xl border border-panel-border bg-white p-5">
          <h1 className="text-base font-semibold text-foreground">Presenter console</h1>
          <label htmlFor="admin-token" className="block text-sm text-muted">
            Admin token
          </label>
          <input
            id="admin-token"
            type="password"
            autoComplete="off"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="min-h-10 w-full rounded-lg border border-panel-border px-3 text-sm"
          />
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            className="min-h-10 w-full rounded-lg bg-primary px-3 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? "Checking..." : "Open console"}
          </button>
          <p className="text-xs text-muted">Kept for this tab only.</p>
        </form>
      </main>
    );
  return (
    <main className="p-6 text-sm text-muted">{state === "checking" ? "Checking presenter console..." : "Presenter console is off"}</main>
  );
}
