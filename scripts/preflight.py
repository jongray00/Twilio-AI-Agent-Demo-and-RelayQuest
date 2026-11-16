"""Green/red checklist before a live session. Exit code 1 if anything is red. Read-only: no call, no text,
no Twilio change (the Anthropic check sends one 8-token request).

  backend/.venv/bin/python scripts/preflight.py [--min-balance 5]
"""

import argparse
import re
import sys

import common
import httpx

sys.path.insert(0, str(common.BACKEND))
env = common.env
PORT = env.get("PORT") or "8200"
WEB_PORT = env.get("WEB_PORT") or "3200"
LOCAL = f"http://localhost:{PORT}"
BASE = (env.get("PUBLIC_BASE_URL") or "").rstrip("/")
FUNCTIONS = (env.get("FUNCTIONS_BASE_URL") or "").rstrip("/")
GREEN, RED, OFF = "\033[32m", "\033[31m", "\033[0m"
results: list[bool] = []


def check(name, hint):
    """Decorator: run the function; it returns a detail string (green) or raises (red)."""

    def wrap(fn):
        try:
            detail = fn()
            results.append(True)
            print(f"{GREEN}PASS{OFF} {name}: {detail}")
        except (Exception, SystemExit) as exc:
            results.append(False)
            print(f"{RED}FAIL{OFF} {name}: {str(exc)[:200]}\n       fix: {hint}")
        return fn

    return wrap


def get(url, **kw):
    return httpx.get(url, timeout=8, follow_redirects=True, **kw)


def ensure(cond, msg):
    if not cond:
        raise RuntimeError(msg)


def number(c, phone):
    found = c.incoming_phone_numbers.list(phone_number=phone, limit=1)
    ensure(found, f"{phone} is not on this account")
    return found[0]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--min-balance", type=float, default=5.0)
    args = ap.parse_args()
    c = common.client()

    @check("backend /health (local)", f"scripts/dev.sh (backend on :{PORT}); see .run/backend.log")
    def _():
        ensure(get(f"{LOCAL}/health").status_code == 200, "non-200")
        return LOCAL

    @check("backend /health (through the tunnel)", "scripts/dev.sh; a new tunnel hostname can take about 40 s to resolve")
    def _():
        ensure(BASE.startswith("https://"), "PUBLIC_BASE_URL is not set")
        ensure(get(f"{BASE}/health").status_code == 200, "non-200")
        return BASE

    @check("PUBLIC_BASE_URL matches the running tunnel", "scripts/dev.sh (it rewrites PUBLIC_BASE_URL)")
    def _():
        log = common.ROOT / ".run" / "tunnel.log"
        urls = re.findall(r"https://[a-z0-9-]+\.trycloudflare\.com", log.read_text()) if log.exists() else []
        if not urls:
            return "no quick-tunnel log, skipped (named tunnel or --no-tunnel)"
        ensure(urls[-1] == BASE, f".env has {BASE}, tunnel is {urls[-1]}")
        return urls[-1]

    @check("main number voice URL, fallback, status callback", "scripts/point_line.py <target>, or scripts/sync_all.py")
    def _():
        from app.twilio import line

        n = number(c, env["TWILIO_PHONE_NUMBER"])
        target = line.current(c)
        ensure(target != "unknown", f"voice URL {n.voice_url} matches no target")
        ensure(n.voice_fallback_url == f"{FUNCTIONS}/fallback", f"fallback is {n.voice_fallback_url}")
        ensure(n.status_callback == f"{BASE}/twilio/feed/call-status", f"status callback is {n.status_callback}")
        return f"target {target}; fallback {n.voice_fallback_url}"

    @check("fallback Function answers a signed request", "deploy twilio/functions, then scripts/sync_all.py (sets FUNCTIONS_BASE_URL)")
    def _():
        from twilio.request_validator import RequestValidator

        url, params = f"{FUNCTIONS}/fallback", {"CallSid": "CA" + "0" * 32, "ErrorCode": "11200", "From": "+15550100000"}
        sig = RequestValidator(env["TWILIO_AUTH_TOKEN"]).compute_signature(url, params)
        r = httpx.post(url, data=params, headers={"X-Twilio-Signature": sig}, timeout=10)
        ensure(r.status_code == 200 and "<Dial" in r.text, f"status {r.status_code}")
        return "200 with <Dial>"

    @check("lookup Function CRM_API_URL matches", "scripts/sync_all.py")
    def _():
        service, senv = common.serverless_environment(c)
        v = {x.key: x.value for x in c.serverless.v1.services(service.sid).environments(senv.sid).variables.list()}
        ensure(v.get("CRM_API_URL") == BASE, f"CRM_API_URL is {v.get('CRM_API_URL')}")
        ensure(v.get("CRM_API_KEY"), "CRM_API_KEY is not set on the Function")
        return BASE

    @check("CRM endpoint: answers with the key, rejects without", "check CRM_API_KEY in backend/.env and that the backend is running")
    def _():
        url = f"{BASE}/twilio/crm/accounts/1001"
        ok, bad = get(url, headers={"X-Records-Key": env.get("CRM_API_KEY", "")}), get(url)
        ensure(ok.status_code == 200, f"with key: {ok.status_code}")
        ensure(bad.status_code == 401, f"without key: {bad.status_code}, expected 401")
        return "200 with key, 401 without"

    @check("Event Streams sink active at the current URL", "scripts/sync_all.py")
    def _():
        sink = next((s for s in c.events.v1.sinks.list() if s.description == common.EVENT_DESC), None)
        ensure(sink, f"no sink named {common.EVENT_DESC}")
        dest = (sink.sink_configuration or {}).get("destination")
        ensure(dest == f"{BASE}/twilio/feed/event-stream", f"destination is {dest}")
        ensure(sink.status == "active", f"sink status {sink.status}")
        ensure(any(s.description == common.EVENT_DESC for s in c.events.v1.subscriptions.list()), "no subscription")
        return f"{sink.sid} active"

    @check("Orchestrator configuration has the callback URL", "scripts/sync_all.py")
    def _():
        from sync_all import CONFIGS, items, rest

        cfg = next((x for x in items(rest("GET", CONFIGS)) if x.get("id") == env.get("TWILIO_CONVERSATION_CONFIGURATION_ID")), None)
        ensure(cfg, "TWILIO_CONVERSATION_CONFIGURATION_ID not found")
        urls = [s.get("url") for s in cfg.get("statusCallbacks", [])]
        ensure(f"{BASE}/twilio/tac/webhook" in urls, f"callbacks are {urls}")
        return cfg["id"]

    @check("Memory store reachable", "scripts/sync_all.py (creates or relinks the store); Orchestrator terms must be accepted in Console")
    def _():
        from sync_all import STORES, rest

        rest("GET", f"{STORES}/{env['TWILIO_MEMORY_STORE_ID']}")
        return env["TWILIO_MEMORY_STORE_ID"]

    @check("Verify service exists", "create one in Console (Verify, Services) and set TWILIO_VERIFY_SERVICE_SID in backend/.env")
    def _():
        s = c.verify.v2.services(env["TWILIO_VERIFY_SERVICE_SID"]).fetch()
        return s.friendly_name

    @check("Dev Phone number owned, webhooks on a dev-phone Function", "start Dev Phone: twilio dev-phone (it rewrites the number's webhooks)")
    def _():
        n = number(c, env["DEV_PHONE_NUMBER"])
        ensure("twil.io" in (n.voice_url or "") and FUNCTIONS not in (n.voice_url or ""), f"voice URL is {n.voice_url}")
        return n.voice_url.split("/")[2]

    @check("Anthropic key works", "check ANTHROPIC_API_KEY and ANTHROPIC_MODEL in backend/.env")
    def _():
        import anthropic

        from app.llm.adapter import model_name

        r = anthropic.Anthropic().messages.create(
            model=model_name(), max_tokens=8, messages=[{"role": "user", "content": "Reply with: ok"}])
        return f"{model_name()} answered"

    @check("DB seeded with the demo patient on the Dev Phone number", "make seed (resets the database to the demo state)")
    def _():
        from sqlmodel import select

        from app.catalog import normalize_phone
        from app.db import new_session
        from app.models import Patient

        phone = normalize_phone(env.get("DEMO_PATIENT_PHONE") or env["DEV_PHONE_NUMBER"])
        with new_session() as s:
            p = s.exec(select(Patient).where(Patient.phone == phone)).first()
        ensure(p, "no patient with that phone")
        return f"{p.first_name} {p.last_name}"

    @check(f"account balance above ${args.min_balance:.2f}", "top up in Console, or lower --min-balance")
    def _():
        bal = c.api.v2010.account.balance.fetch()
        ensure(float(bal.balance) >= args.min_balance, f"balance {bal.balance} {bal.currency}")
        return f"{bal.balance} {bal.currency}"

    @check("web console answers", f"cd web && npm run dev -- -p {WEB_PORT} (or the production start)")
    def _():
        r = get(f"http://localhost:{WEB_PORT}/twilio")
        ensure(r.status_code == 200, f"status {r.status_code}")
        return f"http://localhost:{WEB_PORT}/twilio"

    red = results.count(False)
    print(f"\n{len(results) - red}/{len(results)} green" + (f", {red} red" if red else ""))
    return 1 if red else 0


if __name__ == "__main__":
    sys.exit(main())
