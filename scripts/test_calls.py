"""Automated, capped test calls to the main line, with a scripted caller. Never dials anything else.

  backend/.venv/bin/python scripts/test_calls.py --list
  backend/.venv/bin/python scripts/test_calls.py raw-standard [--no-point] [--code 123456]

The caller leg is placed by REST from DEV_PHONE_NUMBER to TWILIO_PHONE_NUMBER. It speaks scripted TwiML
(Polly voice) and types DTMF with send_digits. The call has a hard time_limit, is polled to completion,
and anything still active afterwards is force-ended. The report prints every leg (status, duration,
end_time), error notifications, and the Call Events request and response log.

Unless --no-point is given, the main line is pointed at the scenario's target first (a Twilio write).
Account numbers: 1001 care flag (urgent), 1002 VIP, 1003 standard, 9999 unknown.
"""

import argparse
import re
import sys
import time
from datetime import datetime, timedelta, timezone

import common

sys.path.insert(0, str(common.BACKEND))
env = common.env

V = 'voice="Polly.Matthew-Neural"'
DONE = ("completed", "failed", "busy", "no-answer", "canceled")
LIVE = ("queued", "ringing", "in-progress")


def say(text):
    return f"<Say {V}>{text}</Say>"


def pause(seconds):
    return f'<Pause length="{seconds}"/>'


# name: line target, DTMF to type (after a short wait), TwiML segments the caller plays, time limit, what to expect
SCENARIOS = {
    "raw-standard": dict(target="raw", digits="1003", cap=60, expect="standard: self-service SMS, then goodbye"),
    "raw-vip": dict(target="raw", digits="1002", cap=60, expect="vip: Dial to staff, spoken fallback if unanswered"),
    "raw-unknown": dict(target="raw", digits="9999", cap=60, expect="unknown: re-ask, give up after 3 tries"),
    "studio-standard": dict(target="studio", digits="1003", cap=60, expect="standard: SMS link"),
    "studio-vip": dict(target="studio", digits="1002", cap=60, expect="vip: connect to staff client, SMS if unanswered"),
    "studio-crm-down": dict(target="studio", digits="1003", cap=60, crm_down=True,
                            expect="crm_down: apology, staff. Function variable CRM_API_URL is broken, then restored"),
    "ai-book": dict(target="tac", cap=170, expect="agent offers times, verifies by code, books, texts a confirmation",
        script=[pause(9), say("Hi, I need to reschedule my appointment."), pause(8),
                say("Tuesday morning, please."), pause(12), say("The first one works for me."), pause(12),
                say("Yes, please go ahead and move it."), pause(60)],
        speak_code=True, after_code=[pause(12), say("Yes, and please text me a confirmation."), pause(25)]),
    "ai-bargein": dict(target="tac", cap=60, expect="caller interrupts a long answer; agent stops and listens", script=[
        pause(9), say("Can you tell me everything about the clinic and all of your services?"), pause(3),
        say("Sorry, stop. I only need to reschedule."), pause(10)]),
    "ai-handoff": dict(target="tac", cap=90, expect="clinical question: agent hands off to staff", script=[
        pause(9), say("Hi, can I take ibuprofen with my blood pressure medication after my surgery?"), pause(12),
        say("Yes, please connect me with a nurse."), pause(45)]),
    "ai-verify": dict(target="tac", cap=110, expect="agent sends a code; caller speaks it; verified", script=[
        pause(9), say("Hi, before we change anything, please send me a verification code."), pause(70)],
        speak_code=True, after_code=[pause(15)]),
    "studio-http": dict(target="studio-http", cap=45, digits="1003",
        expect="Make HTTP Request widget looks the account up straight from Studio and speaks the tier"),
    "studio-ai": dict(target="studio-ai", cap=90, expect="Studio ConversationRelay widget runs the agent; handoff returns to Studio", script=[
        pause(10), say("Hi, can I take ibuprofen after my surgery?"), pause(12),
        say("Yes, please connect me with a nurse."), pause(40)]),
    "relay": dict(target="relay", cap=60, expect="hand-written ConversationRelay loop answers and finds times", script=[
        pause(10), say("Hi, what times do you have on Tuesday morning?"), pause(20)]),
    "stream": dict(target="stream", cap=60, expect="caller hears the intro, then their own voice one second late", script=[
        pause(8), say("Testing one two three. Can you hear me?"), pause(6), say("Testing again."), pause(10)]),
}


def place(c, twiml, cap, digits=None):
    to, frm = env["TWILIO_PHONE_NUMBER"], env["DEV_PHONE_NUMBER"]
    # Safety: the only number this script may ever dial is the main line, and only from the Dev Phone number.
    assert to == env["TWILIO_PHONE_NUMBER"] and frm == env["DEV_PHONE_NUMBER"] and to != frm
    kw = {"send_digits": f"wwww{digits}"} if digits else {}
    return c.calls.create(to=to, from_=frm, time_limit=cap, twiml=f"<Response>{twiml}</Response>", **kw)


def spoken_digits(code):
    return " ".join(code)


def latest_code(c, since):
    """The newest code the test line heard (Verify voice call to the Dev Phone number, see
    backend/app/twilio/testkit.py), else a code found in an SMS to the Dev Phone number."""
    from sqlmodel import select

    from app.db import new_session
    from app.models import Event

    with new_session() as s:
        rows = s.exec(select(Event).where(Event.type == "testkit.heard", Event.t > since.replace(tzinfo=None))
                      .order_by(Event.t.desc())).all()  # fmt: skip
        for ev in rows:
            code = (ev.payload or {}).get("display", "")
            if len(code) >= 6:
                return code
    for m in c.messages.list(to=env["DEV_PHONE_NUMBER"], date_sent_after=since, limit=10):
        found = re.search(r"\b(\d{4,8})\b", m.body or "")
        if found:
            return found.group(1)
    return None


def wait_done(c, sid, cap):
    deadline = time.time() + cap + 20
    while time.time() < deadline:
        time.sleep(2)
        if c.calls(sid).fetch().status in DONE:
            return
    c.calls(sid).update(status="completed")
    print("force-ended caller leg (did not finish in time)")


def report(c, sid, t0, scenario):
    time.sleep(4)
    legs = {sid: c.calls(sid).fetch()}
    for leg in c.calls.list(start_time_after=t0, limit=20):
        legs.setdefault(leg.sid, leg)
    print("\nLEGS")
    for leg in legs.values():
        leg = c.calls(leg.sid).fetch()
        print(f"  {leg.sid} {leg.from_formatted} -> {leg.to_formatted} {leg.status} {leg.duration}s end_time={leg.end_time}")
        if leg.status in LIVE:
            c.calls(leg.sid).update(status="completed")
            print("    force-ended")
        for n in c.calls(leg.sid).notifications.list(limit=5):
            print(f"    notification {n.error_code} {n.log} {n.request_url}")
        try:  # Call Events exist only for legs that requested a webhook; a <Client> leg has none (404)
            events = list(reversed(c.calls(leg.sid).events.list(limit=20)))
        except Exception:
            events = []
        for e in events:
            req, resp = e.request or {}, e.response or {}
            url = str(req.get("url") or "")
            if "api.twilio.com" in url:
                continue
            body = " ".join(str(resp.get("response_body") or "").split())[:140]
            print(f"    webhook {url.split('://', 1)[-1][:70]} -> {resp.get('response_code')} {body}")
    flow_env = {"studio": "STUDIO_FLOW_SID", "studio-http": "STUDIO_FLOW_HTTP_SID", "studio-ai": "STUDIO_FLOW_AI_SID"}
    if env.get(flow_env.get(scenario["target"], "-")):
        flow = c.studio.v2.flows(env[flow_env[scenario["target"]]])
        ex = flow.executions.list(limit=1)
        if ex:
            steps = list(reversed(flow.executions(ex[0].sid).steps.list()))  # API returns newest first
            print(f"\nSTUDIO {ex[0].sid} {ex[0].status}: " + " -> ".join(s.transitioned_to for s in steps))
    msgs = c.messages.list(date_sent_after=t0, limit=10)
    if msgs:
        print("\nSMS")
        for m in msgs:
            print(f"  {m.sid} {m.direction} {m.status} error={m.error_code} body={(m.body or '')[:80]!r}")
    print(f"\nexpected: {scenario['expect']}")


def run(name, args):
    sc = SCENARIOS[name]
    c = common.client()
    common.need("TWILIO_PHONE_NUMBER", "DEV_PHONE_NUMBER")
    if not args.no_point:
        from app.twilio import line

        if line.current(c) != sc["target"]:
            print(f"pointing the main line at {sc['target']}: {line.point(sc['target'], c)['voice_url']}")
    restore = None
    if sc.get("crm_down"):
        service, senv = common.serverless_environment(c, args.environment)
        var = next(v for v in c.serverless.v1.services(service.sid).environments(senv.sid).variables.list()
                   if v.key == "CRM_API_URL")  # fmt: skip
        restore = (var, var.value)
        var.update(value="https://crm-down.invalid")
        print("CRM_API_URL on the Function set to an unreachable host (restored afterwards)")
    t0 = datetime.now(timezone.utc) - timedelta(seconds=5)
    dev_number = None
    if sc.get("speak_code") and not args.code:
        # Verify reads the code by voice to the Dev Phone number (VERIFY_CHANNEL=call on the backend):
        # answer that call with the test line for the length of the test, then restore Dev Phone.
        dev_number = c.incoming_phone_numbers.list(phone_number=env["DEV_PHONE_NUMBER"], limit=1)[0]
        restore_dev = (dev_number.voice_url, dev_number.voice_method)
        dev_number.update(voice_url=env["PUBLIC_BASE_URL"].rstrip("/") + "/twilio/testkit/answer", voice_method="POST")
        print("Dev Phone number answers on the test line for this test (restored afterwards)")
    try:
        script = list(sc.get("script", [pause(55)]))
        if sc.get("speak_code") and args.code:
            script += [say(f"My code is {spoken_digits(args.code)}."), pause(15)]
        call = place(c, "".join(script), sc["cap"], sc.get("digits"))
        print(f"placed {call.sid} scenario {name} (limit {sc['cap']} s)")
        if sc.get("speak_code") and not args.code:
            # The code does not exist until the agent sends it, so speak it by updating the live call.
            for _ in range(40):
                time.sleep(3)
                code = latest_code(c, t0)
                if code:
                    rest = "".join(sc.get("after_code", [pause(15)]))
                    c.calls(call.sid).update(twiml=f"<Response>{say(f'My code is {spoken_digits(code)}.')}{rest}</Response>")
                    print(f"heard the code on the test line; the caller speaks it now ({len(code)} digits)")
                    break
            else:
                print("no SMS with a code arrived to the Dev Phone number; rerun with --code")
        wait_done(c, call.sid, sc["cap"])
        report(c, call.sid, t0, sc)
    finally:
        if dev_number is not None:
            dev_number.update(voice_url=restore_dev[0], voice_method=restore_dev[1])
            print("Dev Phone number voice URL restored")
        if restore:
            restore[0].update(value=restore[1])
            print("CRM_API_URL restored")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("scenario", nargs="?")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--no-point", action="store_true", help="do not change where the main line points")
    ap.add_argument("--code", help="verification code to speak (ai-verify); default reads the latest SMS")
    ap.add_argument("--environment", default="dev", help="Function environment for studio-crm-down")
    args = ap.parse_args()
    if args.list or not args.scenario:
        for n, s in SCENARIOS.items():
            print(f"{n:16} target={s['target']:7} limit={s['cap']}s  {s['expect']}")
        return 0
    if args.scenario not in SCENARIOS:
        print(f"unknown scenario {args.scenario!r}; use --list")
        return 2
    run(args.scenario, args)
    return 0


if __name__ == "__main__":
    sys.exit(main())
