"""Build the four Lakeshore Studio flows from code; optionally validate and publish them.

  backend/.venv/bin/python twilio/studio/build_flows.py                 dry run: writes twilio/studio/*.json, no network
  backend/.venv/bin/python twilio/studio/build_flows.py --apply         validate, then create or update by friendly name
  ... --apply --environment stage                                       use the lakeshore-router stage environment

Flows (friendly name -> env key written on --apply):
  lakeshore-contact-router  Capstone A. Gather account, Run Function lookup, route by tier.   STUDIO_FLOW_SID
  lakeshore-router-http     Same lookup with the Make HTTP Request widget, tier spoken only.  STUDIO_FLOW_HTTP_SID
  lakeshore-ai-relay        Greets, then hands the call to the AI agent.                      STUDIO_FLOW_AI_SID
  lakeshore-front-desk      Website visitor handoff: Gather account, Run Function, Split, Say. STUDIO_FLOW_FRONTDESK_SID

The JSON files keep placeholders for the Function SIDs; --apply looks the real ones up by name.

ConversationRelay widget: type `run-conversation-relay` (confirmed 2026-11-14 from the Flow Validate
API's type enum). Its JSON keys mirror the <ConversationRelay> TwiML attributes (url, welcomeGreeting,
interruptible, dtmfDetection, language, ...); the validator accepts unknown keys, so the key names were
taken from a public flow export and the docs page
(twilio.com/docs/studio/widget-library/conversationrelay). Transitions: success, failed. The end-of-session
handoff data is {{widgets.<name>.HandoffData}}.
The widget opens its WebSocket straight to our hand-written relay (/twilio/relay), not to TAC: TAC builds
its own TwiML and session, so the widget path and the TAC path are two different ways to reach an agent.
"""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / "scripts"))
import common  # noqa: E402

OUT = Path(__file__).resolve().parent
env = common.env
VOICE = "Polly.Joanna-Neural"
STAFF = env.get("FRONT_DESK_CLIENT") or "front_desk"
LOOKUP_PLACEHOLDERS = {"service_sid": "<serverless service sid>", "environment_sid": "<environment sid>",
                       "function_sid": "<function sid>", "url": "<function url>"}

FLOWS = {
    "lakeshore-contact-router": "STUDIO_FLOW_SID",
    "lakeshore-router-http": "STUDIO_FLOW_HTTP_SID",
    "lakeshore-ai-relay": "STUDIO_FLOW_AI_SID",
    "lakeshore-front-desk": "STUDIO_FLOW_FRONTDESK_SID",
}


# ---------- widget helpers ----------


def trigger(first):
    return {"name": "Trigger", "type": "trigger", "properties": {},
            "transitions": [{"event": "incomingMessage"}, {"event": "incomingCall", "next": first},
                            {"event": "incomingConversationMessage"}, {"event": "incomingRequest"},
                            {"event": "incomingParent"}]}  # fmt: skip


def say(name, text, nxt=None):
    return {"name": name, "type": "say-play", "transitions": [{"event": "audioComplete", **({"next": nxt} if nxt else {})}],
            "properties": {"say": text, "voice": VOICE, "language": "en-US", "loop": 1}}  # fmt: skip


def gather(name, text, on_keypress, on_timeout):
    return {"name": name, "type": "gather-input-on-call",
            "transitions": [{"event": "keypress", "next": on_keypress}, {"event": "speech"},
                            {"event": "timeout", "next": on_timeout}],
            "properties": {"say": text, "voice": VOICE, "language": "en-US", "number_of_digits": 4, "timeout": 6,
                           "finish_on_key": "#", "stop_gather": True, "gather_language": "en-US",
                           "speech_timeout": "auto", "loop": 1}}  # fmt: skip


def cond(label, arg, kind, value):
    return {"friendly_name": label, "arguments": [arg], "type": kind, "value": value}


def split(name, expr, matches, no_match):
    """matches = [(label, kind, value, next)]. Every match carries a next (a match with none fell through
    to noMatch on a live call), and noMatch always has one too."""
    transitions = [{"event": "noMatch", "next": no_match}]
    for label, kind, value, nxt in matches:
        transitions.append({"event": "match", "next": nxt, "conditions": [cond(label, expr, kind, value)]})
    return {"name": name, "type": "split-based-on", "transitions": transitions, "properties": {"input": expr}}


def sms(name, body, on_sent, on_failed):
    return {"name": name, "type": "send-message",
            "transitions": [{"event": "sent", "next": on_sent}, {"event": "failed", "next": on_failed}],
            "properties": {"from": "{{flow.channel.address}}", "to": "{{contact.channel.address}}", "body": body}}  # fmt: skip


def finish(states, description):
    for i, s in enumerate(states):  # grid layout so the Studio canvas is readable
        s["properties"]["offset"] = {"x": (i % 4) * 400, "y": (i // 4) * 300}
    return {"description": description, "states": states, "initial_state": "Trigger",
            "flags": {"allow_concurrent_calls": True}}  # fmt: skip


def check(definition):
    """Local structural check: every transition target exists and every split match has a next."""
    names = {s["name"] for s in definition["states"]}
    for s in definition["states"]:
        for t in s["transitions"]:
            if t.get("next") and t["next"] not in names:
                raise SystemExit(f"{s['name']}: next {t['next']!r} is not a widget")
            if s["type"] == "split-based-on" and not t.get("next"):
                raise SystemExit(f"{s['name']}: split transition {t['event']} has no next")


# ---------- flow a: Function mediates the CRM ----------

TIER = "{{widgets.lookup_account.parsed.tier}}"
LINK = "{{widgets.lookup_account.parsed.self_service_url}}"
NAME = "{{widgets.lookup_account.parsed.first_name}}"
GREETING = ("Thanks for calling Lakeshore Family Health. This is a demo with synthetic patient data. "
            "Please enter your four digit account number.")


def contact_router_flow(fn):
    states = [
        trigger("ask_account"),
        gather("ask_account", GREETING, "lookup_account", "say_no_input"),
        # The retry is a second gather so the loop is bounded: one retry, then a person.
        gather("ask_account_retry", "Let's try once more. Please enter your four digit account number.",
               "lookup_account", "say_give_up"),
        say("say_no_input", "Sorry, I did not get that. I will connect you with our staff.", "connect_staff"),
        {"name": "lookup_account", "type": "run-function",
         "transitions": [{"event": "success", "next": "route_by_tier"}, {"event": "fail", "next": "say_crm_down"}],
         "properties": {**fn, "parameters": [
             {"key": "account_no",
              "value": "{{widgets.ask_account_retry.Digits | default: widgets.ask_account.Digits}}"},
             {"key": "call_sid", "value": "{{trigger.call.CallSid}}"}]}},  # fmt: skip
        split("route_by_tier", TIER, [
            ("standard", "equal_to", "standard", "send_self_service_sms"),
            ("urgent", "equal_to", "urgent", "say_connecting"),
            ("vip", "equal_to", "vip", "say_connecting"),
            ("crm_down", "equal_to", "crm_down", "say_crm_down"),
            ("unknown", "equal_to", "unknown", "check_retry"),
        ], "say_crm_down"),  # anything unexpected goes to a person, never to a blank-link text
        # Retry digits that look like an account number mean this was already the second try.
        split("check_retry", "{{widgets.ask_account_retry.Digits}}",
              [("second_try", "regex", r"^\d{4}$", "say_give_up")], "say_unknown"),
        say("say_unknown", "I could not find that account number.", "ask_account_retry"),
        say("say_give_up", "I could not find that account. I will connect you with our staff.", "connect_staff"),
        say("say_crm_down", "Our records system is busy, so I will connect you with our staff.", "connect_staff"),
        say("say_connecting", f"Thanks, {NAME}. Connecting you with our care team now.", "connect_staff"),
        {"name": "connect_staff", "type": "connect-call-to",
         "transitions": [{"event": "callCompleted", "next": "check_staff_answered"}, {"event": "hangup"}],
         "properties": {"noun": "client", "to": STAFF, "caller_id": "{{contact.channel.address}}",
                        "timeout": 20, "record": False}},  # fmt: skip
        split("check_staff_answered", "{{widgets.connect_staff.DialCallStatus}}",
              [("answered", "equal_to", "completed", "say_goodbye")], "say_staff_unavailable"),
        say("say_staff_unavailable", "Sorry, our care team is with other patients. If I have your account, "
            "I will text you a link to manage your visit online. If this is urgent, please call back or "
            "hang up and dial 9 1 1.", "check_has_link"),
        split("check_has_link", LINK, [("has_link", "regex", r"^https?://", "send_missed_sms")], "say_goodbye"),
        sms("send_missed_sms", f"Lakeshore Family Health (synthetic demo): sorry we missed you. Manage your visit: {LINK}",
            "say_goodbye", "say_goodbye"),
        say("say_goodbye", "Goodbye."),
        sms("send_self_service_sms", f"Lakeshore Family Health (synthetic demo): manage your visit here: {LINK}",
            "say_sms_sent", "say_sms_failed"),
        say("say_sms_sent", f"Thanks, {NAME}. I have texted you a link to manage your visit online. Goodbye."),
        say("say_sms_failed", "I could not send the text, so I will connect you with our staff.", "connect_staff"),
    ]
    return finish(states, "Lakeshore contact router (Function lookup, synthetic data)")


# ---------- flow b: same lookup straight from Studio, to show what the Function is for ----------


def http_flow(crm_url, crm_key):
    care = "{{widgets.lookup_http.parsed.care_flags.size}}"
    vip = "{{widgets.lookup_http.parsed.vip}}"
    states = [
        trigger("ask_account"),
        gather("ask_account", GREETING, "lookup_http", "say_failed"),
        # The widget cannot send headers (docs: widget-library/http-request). Basic credentials in the URL
        # were not sent on a live test (2026-11-14), so the key goes as an HTTP Parameter (query string).
        # It sits in this definition in plain text: anyone who can read the flow can read it. The
        # response is raw CRM facts, so the tier rule has to be rebuilt below out of liquid and splits.
        # There is no abort timer here either; the widget waits as long as it is allowed to.
        {"name": "lookup_http", "type": "make-http-request",
         "transitions": [{"event": "success", "next": "check_care"}, {"event": "failed", "next": "say_failed"}],
         "properties": {"method": "GET", "content_type": "application/x-www-form-urlencoded;charset=utf-8",
                        "url": f"{crm_url}/twilio/crm/accounts/{{{{widgets.ask_account.Digits}}}}",
                        "parameters": [{"key": "records_key", "value": crm_key}]}},  # fmt: skip
        split("check_care", care, [("has_care_flag", "greater_than", "0", "say_urgent")], "check_vip"),
        split("check_vip", vip, [("is_vip", "equal_to", "true", "say_vip")], "say_standard"),
        say("say_urgent", "This account is urgent. A person would take this call."),
        say("say_vip", "This account is a VIP. A person would take this call."),
        say("say_standard", "This account is standard. A text link would go out."),
        say("say_failed", "I could not look that account up."),
    ]
    return finish(states, "Lakeshore router, HTTP Request variant (synthetic data)")


# ---------- flow c: hand the call to the AI agent ----------

# TODO (see module docstring): replace with a native ConversationRelay widget if one is confirmed.
def ai_relay_flow(public_base):
    """Studio greets, the ConversationRelay widget runs the AI session, and Studio takes the call back when
    the agent ends it: with HandoffData it connects the caller to staff, otherwise it says goodbye."""
    ws = public_base.replace("https://", "wss://", 1) + "/twilio/relay"
    states = [
        trigger("ai_agent"),
        {"name": "ai_agent", "type": "run-conversation-relay",
         "transitions": [{"event": "success", "next": "check_handoff"}, {"event": "failed", "next": "say_agent_down"}],
         "properties": {"url": ws, "language": "en-US", "interruptible": "any", "dtmfDetection": True,
                        "welcomeGreeting": "Thanks for calling Lakeshore Family Health. I'm Ava, an AI assistant, "
                        "and this is a demo with synthetic patient data. How can I help?",
                        "welcomeGreetingInterruptible": "any"}},  # fmt: skip
        split("check_handoff", "{{widgets.ai_agent.HandoffData}}",
              [("handoff requested", "is_not_blank", "true", "say_connecting")], "say_goodbye"),
        say("say_connecting", "Connecting you with our care team now.", "connect_staff"),
        {"name": "connect_staff", "type": "connect-call-to",
         "transitions": [{"event": "callCompleted"}, {"event": "hangup"}],
         "properties": {"noun": "client", "to": STAFF, "caller_id": "{{contact.channel.address}}",
                        "timeout": 20, "record": False}},  # fmt: skip
        say("say_agent_down", "Sorry, our assistant is unavailable. Connecting you with our care team.",
            "connect_staff"),
        say("say_goodbye", "Thanks for calling Lakeshore Family Health. Goodbye."),
    ]
    return finish(states, "Lakeshore AI agent via the Studio ConversationRelay widget (synthetic data)")


# ---------- flow d: the website visitor's front desk ----------

DESK_TIER = "{{widgets.front_desk.parsed.tier}}"
SAM = "This is Sam at the front desk. "
CONFIRM = "Please confirm your four digit account number on the keypad."


def front_desk_flow(fn):
    """A website visitor's voice handoff: tac_agent.after_relay redirects the same call here (POST to
    the flow webhook URL). HandoffData does not reach the flow, so the front-desk Function passes the
    CallSid and the digits, and the backend finds the handoff by call-<CallSid>."""
    states = [
        trigger("ask_account"),
        gather("ask_account", CONFIRM, "front_desk", "ask_account_retry"),
        gather("ask_account_retry", CONFIRM, "front_desk", "say_goodbye"),  # repeat once on no input
        say("say_goodbye", "Sorry, I did not get an account number. Thanks for calling Lakeshore "
            "Family Health. Goodbye."),
        {"name": "front_desk", "type": "run-function",
         "transitions": [{"event": "success", "next": "route_by_tier"}, {"event": "fail", "next": "say_holding"}],
         "properties": {**fn, "parameters": [
             {"key": "account",
              "value": "{{widgets.ask_account_retry.Digits | default: widgets.ask_account.Digits}}"},
             {"key": "call_sid", "value": "{{trigger.call.CallSid}}"}]}},  # fmt: skip
        split("route_by_tier", DESK_TIER, [
            ("vip", "equal_to", "vip", "say_summary"),
            ("urgent", "equal_to", "urgent", "say_summary"),
            ("standard", "equal_to", "standard", "say_callback"),
        ], "say_holding"),
        say("say_summary", SAM + "{{widgets.front_desk.parsed.summary}}"),
        say("say_callback", SAM + "I can call you back at {{widgets.front_desk.parsed.callback}}."),
        say("say_holding", SAM + "Thanks for holding."),
    ]
    return finish(states, "Lakeshore front desk for website visitor handoffs (synthetic data)")


# ---------- apply ----------


def build_all(fn, crm_url, crm_key, public_base, fn_desk=None):
    return {"lakeshore-contact-router": contact_router_flow(fn),
            "lakeshore-router-http": http_flow(crm_url, crm_key),
            "lakeshore-ai-relay": ai_relay_flow(public_base),
            "lakeshore-front-desk": front_desk_flow(fn_desk or fn)}  # fmt: skip


def apply(environment, public_base, crm_url):
    c = common.client()
    service, senv = common.serverless_environment(c, environment)
    deployed = {f.friendly_name.strip("/"): f for f in c.serverless.v1.services(service.sid).functions.list()}
    for needed in ("lookup-account", "front-desk"):
        if needed not in deployed:
            sys.exit(f"{needed} is not deployed on lakeshore-router")

    def ref(name):
        return {"service_sid": service.sid, "environment_sid": senv.sid,
                "function_sid": deployed[name].sid, "url": f"https://{senv.domain_name}/{name}"}  # fmt: skip

    flows = build_all(ref("lookup-account"), crm_url, env.get("CRM_API_KEY", ""), public_base,
                      ref("front-desk"))  # fmt: skip
    for name, definition in flows.items():
        v = c.studio.v2.flow_validate.update(friendly_name=name, status="published", definition=definition)
        if not v.valid:
            sys.exit(f"{name}: Flow Validate rejected the definition: {v.errors}")
        print(f"{name}: valid")
    existing = {f.friendly_name: f for f in c.studio.v2.flows.list()}
    for name, definition in flows.items():
        if name in existing:
            flow = c.studio.v2.flows(existing[name].sid).update(
                status="published", definition=definition, commit_message="build_flows.py")
            verb = "updated"
        else:
            flow = c.studio.v2.flows.create(friendly_name=name, status="published", definition=definition)
            verb = "created"
        common.set_env(FLOWS[name], flow.sid)
        print(f"{name}: {verb} ({FLOWS[name]} written to backend/.env), revision {flow.revision}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--apply", action="store_true", help="validate and create or update the flows in Twilio")
    ap.add_argument("--environment", default="dev", help="lakeshore-router environment for the Run Function widget")
    args = ap.parse_args()
    public_base = (env.get("PUBLIC_BASE_URL") or "https://<public host>").rstrip("/")
    crm_url = public_base
    for name, definition in build_all(LOOKUP_PLACEHOLDERS, crm_url, "<CRM_API_KEY>", public_base).items():
        check(definition)
        path = OUT / f"{name}.json"
        path.write_text(json.dumps(definition, indent=2) + "\n")
        print(f"wrote {path.relative_to(common.ROOT)}")
    if args.apply:
        if not env.get("PUBLIC_BASE_URL"):
            sys.exit("PUBLIC_BASE_URL is not set; run scripts/dev.sh first")
        common.need("CRM_API_KEY")
        apply(args.environment, public_base, crm_url)
    else:
        print("dry run: nothing sent to Twilio (use --apply)")


if __name__ == "__main__":
    main()
