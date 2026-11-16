"""Make Twilio match the current PUBLIC_BASE_URL. Idempotent; run after every tunnel start.

  backend/.venv/bin/python scripts/sync_all.py [--environment dev|stage]

Steps (each prints one line; a failure does not stop the later steps; exit 1 if any failed):
  1. Function variables on the deployed `lakeshore-router` service (found by name), plus FUNCTIONS_BASE_URL
  2. Event Streams webhook sink and subscription `lakeshore-live-feed` (recreated: a sink cannot be edited)
  3. Orchestrator configuration statusCallbacks -> /twilio/tac/webhook
  4. Visitor web: TwiML App "Lakeshore visitor" (voice -> /twilio/tac/twiml) and Conversations service, created
     or updated by name; writes TWILIO_TWIML_APP_SID and TWILIO_CONVERSATIONS_SERVICE_SID
  5. Main line: re-point the current target so its fallback and status callback follow
"""

import argparse
import sys

import common
import httpx

sys.path.insert(0, str(common.BACKEND))
env = common.env

EVENT_TYPES = [
    "com.twilio.studio.flow.execution.started", "com.twilio.studio.flow.step.ended",
    "com.twilio.studio.flow.execution.ended",
    "com.twilio.voice.status-callback.call.initiated", "com.twilio.voice.status-callback.call.ringing",
    "com.twilio.voice.status-callback.call.answered", "com.twilio.voice.status-callback.call.completed",
    "com.twilio.messaging.message.sent", "com.twilio.messaging.message.delivered",
    "com.twilio.messaging.message.undelivered", "com.twilio.messaging.message.failed",
]  # fmt: skip


def function_env(c, base, environment):
    service, senv = common.serverless_environment(c, environment)
    wanted = {"CRM_API_URL": base, "CRM_API_KEY": env.get("CRM_API_KEY", ""),
              "FRONT_DESK_CLIENT": env.get("FRONT_DESK_CLIENT") or "front_desk"}  # fmt: skip
    if not wanted["CRM_API_KEY"]:
        raise RuntimeError("CRM_API_KEY is not set in backend/.env")
    variables = c.serverless.v1.services(service.sid).environments(senv.sid).variables
    have = {v.key: v for v in variables.list()}
    for key, value in wanted.items():
        if key in have:
            have[key].update(value=value)
        else:
            variables.create(key=key, value=value)
    # `twilio-run deploy` re-applies the local env file, so keep it in step with what is live.
    local = common.ROOT / "twilio" / "functions" / f".env.{environment}"
    lines = local.read_text().splitlines() if local.exists() else []
    lines = [ln for ln in lines if ln.split("=", 1)[0] not in wanted]
    local.write_text("\n".join(lines + [f"{k}={v}" for k, v in wanted.items()]) + "\n")
    common.set_env("FUNCTIONS_BASE_URL", f"https://{senv.domain_name}")
    return f"Function variables {', '.join(wanted)} set on {senv.domain_name}; FUNCTIONS_BASE_URL written"


def event_streams(c, base):
    for sub in c.events.v1.subscriptions.list():
        if sub.description == common.EVENT_DESC:
            sub.delete()
    for sink in c.events.v1.sinks.list():
        if sink.description == common.EVENT_DESC:
            sink.delete()
    dest = f"{base}/twilio/feed/event-stream"
    sink = c.events.v1.sinks.create(description=common.EVENT_DESC, sink_type="webhook",
                                    sink_configuration={"destination": dest, "method": "POST"})
    sub = c.events.v1.subscriptions.create(description=common.EVENT_DESC, sink_sid=sink.sid,
                                           types=[{"type": t, "schema_version": 1} for t in EVENT_TYPES])
    return f"Event Streams sink {sink.sid} ({sink.status}) -> {dest}; subscription {sub.sid}, {len(EVENT_TYPES)} types"


# ---- Orchestrator and Memory (REST, no SDK) ----


def rest(method, url, **kw):
    r = httpx.request(method, url, auth=common.api_key(), timeout=30, **kw)
    if r.status_code >= 400:
        raise RuntimeError(f"{method} {url} -> {r.status_code}: {r.text[:300]}")
    return r.json() if r.content else {}


def items(data):
    """List endpoints wrap results under a key we do not hard-code; take the first list value."""
    return next((v for v in data.values() if isinstance(v, list)), []) if isinstance(data, dict) else data


STORES = "https://memory.twilio.com/v1/ControlPlane/Stores"
CONFIGS = "https://conversations.twilio.com/v2/ControlPlane/Configurations"


def find_store():
    # The list returns bare store ids (seen live earlier), so fetch each one to read its display name.
    stores = [rest("GET", f"{STORES}/{s}") if isinstance(s, str) else s for s in items(rest("GET", STORES))]
    return next((s for s in stores if s.get("displayName") == common.ORCH_NAME), None)


def orchestrator(base):
    """Update the configured Orchestrator configuration (by TWILIO_CONVERSATION_CONFIGURATION_ID, else by
    name), creating the store and configuration by name when none exist. NOT HIPAA eligible: synthetic data only."""
    number = env["TWILIO_PHONE_NUMBER"]
    configs = items(rest("GET", CONFIGS))
    config = next((x for x in configs if x.get("id") == env.get("TWILIO_CONVERSATION_CONFIGURATION_ID")), None) \
        or next((x for x in configs if x.get("displayName") == common.ORCH_NAME), None)  # fmt: skip
    store_id = (config or {}).get("memoryStoreId") or env.get("TWILIO_MEMORY_STORE_ID")
    if not store_id:
        store = find_store() or rest("POST", STORES, json={
            "displayName": common.ORCH_NAME, "description": "Lakeshore Family Health synthetic demo. Never real patient data."})
        store_id = store.get("id") or store.get("storeId") or store.get("sid")
    body = {
        "displayName": (config or {}).get("displayName") or common.ORCH_NAME,
        "description": "Lakeshore Family Health synthetic demo: AI agent voice and SMS",
        "conversationGroupingType": "GROUP_BY_PROFILE",  # one conversation per patient across voice and SMS
        "memoryStoreId": store_id,
        "memoryExtractionEnabled": True,
        "channelSettings": {
            # SMS is captured passively on the main number. Voice joins through ConversationRelay itself,
            # so there is no voice capture rule and speech-to-text is not paid for twice.
            "SMS": {"statusTimeouts": {"inactive": 1, "closed": 2},
                    "captureRules": [{"from": number, "to": "*"}, {"from": "*", "to": number}]},
            "VOICE": {"statusTimeouts": {"inactive": 1, "closed": 2}, "captureRules": []},
        },
        "statusCallbacks": [{"url": f"{base}/twilio/tac/webhook", "method": "POST"}],
    }  # fmt: skip
    verb = "updated"
    if config is None:
        rest("POST", CONFIGS, json=body)
        verb = "created"
    else:
        rest("PUT", f"{CONFIGS}/{config['id']}", json=body)
    # Create and update return no resource body (seen live earlier): read it back by display name.
    config = next(x for x in items(rest("GET", CONFIGS)) if x.get("displayName") == body["displayName"])
    common.set_env("TWILIO_MEMORY_STORE_ID", store_id)
    common.set_env("TWILIO_CONVERSATION_CONFIGURATION_ID", config["id"])
    return f"Orchestrator configuration {verb}; statusCallbacks -> {config.get('statusCallbacks')}"


VISITOR_APP = "Lakeshore visitor"
VISITOR_CHAT = "Lakeshore visitor chat"


def twiml_app(c, base):
    """Browser calls from /twilio visitors land on the TAC agent, the same voice URL the main line's AI path
    uses; the fallback is the Function the main number falls back to. Fields per
    https://www.twilio.com/docs/usage/api/applications (FriendlyName, VoiceUrl, VoiceFallbackUrl,
    StatusCallback: the call-status feed then sees a visitor's call end, also after a Studio handoff)."""
    fallback = (env.get("FUNCTIONS_BASE_URL") or "https://lakeshore-router-6595-dev.twil.io").rstrip("/") + "/fallback"
    fields = dict(friendly_name=VISITOR_APP, voice_url=f"{base}/twilio/tac/twiml", voice_method="POST",
                  voice_fallback_url=fallback, voice_fallback_method="POST",
                  status_callback=f"{base}/twilio/feed/call-status", status_callback_method="POST")
    app = next(iter(c.applications.list(friendly_name=VISITOR_APP)), None)
    verb = "updated" if app else "created"
    app = app.update(**fields) if app else c.applications.create(**fields)
    common.set_env("TWILIO_TWIML_APP_SID", app.sid)
    chat = next((s for s in c.conversations.v1.services.list() if s.friendly_name == VISITOR_CHAT), None) \
        or c.conversations.v1.services.create(friendly_name=VISITOR_CHAT)  # fmt: skip
    common.set_env("TWILIO_CONVERSATIONS_SERVICE_SID", chat.sid)
    return f"TwiML App {app.sid} {verb}: voice {app.voice_url}, fallback {app.voice_fallback_url}, status {app.status_callback}; Conversations service {chat.sid}"


def main_line():
    from app.twilio import line

    target = line.current()
    if target == "unknown":
        target = env.get("MAIN_LINE_TARGET") or ("studio" if env.get("STUDIO_FLOW_SID") else "raw")
    result = line.point(target)
    return f"main line ({target}) -> {result['voice_url']}"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--environment", default="dev")
    args = ap.parse_args()
    base = common.public_url()
    c = common.client()
    steps = [
        ("functions", lambda: function_env(c, base, args.environment)),
        ("event-streams", lambda: event_streams(c, base)),
        ("orchestrator", lambda: orchestrator(base)),
        ("twiml-app", lambda: twiml_app(c, base)),
        ("main-line", main_line),
    ]
    failed = 0
    for name, step in steps:
        try:
            print(f"ok    {name}: {step()}")
        except (Exception, SystemExit) as exc:  # a failed step must not stop the later ones
            failed += 1
            print(f"FAIL  {name}: {exc}")
    print(f"{len(steps) - failed}/{len(steps)} steps ok")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
