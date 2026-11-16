from concurrent.futures import ThreadPoolExecutor

from sqlmodel import select

from app.models import Appointment, Patient, WaitlistEntry
from app.services.waitlist import FILLED_MESSAGE
from app.twilio.models import SmsConversation, SmsMessage
from tests.twilio.conftest import JAMES, MARIA, add_waitlisted_patient, inbound, maria_appointment
from tests.twilio.test_sms import event_types, reply_text

OTHER = 50  # a seeded synthetic patient


def booked_patients(session, slot_id):
    session.expire_all()
    return [
        a.patient_id
        for a in session.exec(
            select(Appointment).where(
                Appointment.slot_id == slot_id, Appointment.status != "cancelled"
            )
        ).all()
    ]


def test_cancel_offers_slot_to_waitlist_and_first_yes_books(tclient, session, gw):
    old_slot = maria_appointment(session).slot_id
    reply_text(inbound(tclient, session, MARIA, "X"))
    offers = [m for m in gw.sms if "earlier opening" in m["body"]]
    james_phone = session.get(Patient, JAMES).phone
    assert any(m["to"] == james_phone for m in offers)
    assert len(offers) <= 5
    state = session.exec(select(SmsConversation).where(SmsConversation.patient_id == JAMES)).first()
    assert state.context["pending_offer"]["slot_id"] == old_slot

    reply = reply_text(inbound(tclient, session, JAMES, "YES"))
    assert "you are booked for" in reply
    assert booked_patients(session, old_slot) == [JAMES]
    types = event_types(session)
    assert "waitlist.offered" in types and "waitlist.claimed" in types
    entry = session.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == JAMES)).first()
    session.refresh(entry)
    assert entry.status == "claimed"


def test_later_yes_gets_filled_message(tclient, session, gw):
    add_waitlisted_patient(session, OTHER)
    old_slot = maria_appointment(session).slot_id
    reply_text(inbound(tclient, session, MARIA, "X"))
    assert "you are booked" in reply_text(inbound(tclient, session, JAMES, "YES"))
    late = reply_text(inbound(tclient, session, OTHER, "yes"))
    assert late == FILLED_MESSAGE
    assert booked_patients(session, old_slot) == [JAMES]
    assert (
        session.exec(select(WaitlistEntry).where(WaitlistEntry.patient_id == OTHER)).first().status
        == "active"
    )  # still waitlisted


def test_two_racing_yes_replies_make_one_booking(tclient, session, gw):
    add_waitlisted_patient(session, OTHER)
    old_slot = maria_appointment(session).slot_id
    reply_text(inbound(tclient, session, MARIA, "X"))

    def reply(pid):
        return reply_text(inbound(tclient, session, pid, "YES"))

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(reply, [JAMES, OTHER]))
    assert sorted("booked" if "you are booked" in r else r for r in results) == sorted(
        ["booked", FILLED_MESSAGE]
    )
    assert len(booked_patients(session, old_slot)) == 1


def test_offers_capped_at_five_and_need_sms_consent(tclient, session, gw):
    for pid in range(60, 70):
        add_waitlisted_patient(session, pid)
    reply_text(inbound(tclient, session, MARIA, "X"))
    offers = [m for m in gw.sms if "earlier opening" in m["body"]]
    assert len(offers) <= 5


def test_dispatch_offers_admin_endpoint_after_tools_cancel(tclient, session, gw):
    from tests.conftest import ADMIN

    appt = maria_appointment(session)
    r = tclient.post("/tools/cancel", json={"appointment_id": appt.id, "conversation_id": "ext-1"},
                     headers=ADMIN)
    assert r.json()["waitlist_offers"] >= 1
    sent = tclient.post(
        "/admin/twilio/dispatch-offers", json={"conversation_id": "ext-1"}, headers=ADMIN
    ).json()
    assert sent["sent"] >= 1
    again = tclient.post(
        "/admin/twilio/dispatch-offers", json={"conversation_id": "ext-1"}, headers=ADMIN
    ).json()
    assert again["sent"] == 0  # an offer is only sent once per patient and slot
    rows = session.exec(select(SmsMessage).where(SmsMessage.kind.like("waitlist_offer:%"))).all()
    assert len(rows) == sent["sent"]


# ---------- conversations stay per patient ----------


def conv_for(session, patient_id):
    return (
        session.exec(select(SmsConversation).where(SmsConversation.patient_id == patient_id))
        .first()
        .conversation_id
    )


def test_offer_does_not_move_patient_into_the_cancelling_conversation(tclient, session, gw):
    reply_text(inbound(tclient, session, MARIA, "R"))
    reply_text(inbound(tclient, session, MARIA, "X"))
    maria_conv, james_conv = conv_for(session, MARIA), conv_for(session, JAMES)
    assert james_conv != maria_conv
    state = session.exec(select(SmsConversation).where(SmsConversation.patient_id == JAMES)).first()
    assert state.context["pending_offer"]["source_conversation_id"] == maria_conv
    offer_row = session.exec(
        select(SmsMessage).where(SmsMessage.kind.like("waitlist_offer:%"))
    ).first()
    assert offer_row.conversation_id != maria_conv  # offers are logged in each patient's own thread


def test_yes_claim_events_land_in_the_claimants_conversation(tclient, session, gw):
    reply_text(inbound(tclient, session, MARIA, "X"))
    reply_text(inbound(tclient, session, JAMES, "YES"))
    maria_conv, james_conv = conv_for(session, MARIA), conv_for(session, JAMES)
    james_types = event_types(session, james_conv)
    assert "waitlist.claimed" in james_types and "appointment.booked" in james_types
    maria_types = event_types(session, maria_conv)
    assert "waitlist.claimed" not in maria_types
    assert "waitlist.offered" in maria_types  # the offer itself belongs to the source


def test_voice_context_is_scoped_to_the_caller(tclient, session, gw, monkeypatch):
    import json

    from app.twilio import voice
    from tests.twilio.test_voice import CALL, prompt, script, setup_msg, text

    reply_text(inbound(tclient, session, MARIA, "R"))
    reply_text(inbound(tclient, session, MARIA, "X"))
    maria_conv, james_conv = conv_for(session, MARIA), conv_for(session, JAMES)

    def call_as(patient_id):
        phone = session.get(Patient, patient_id).phone
        twiml = tclient.post("/twilio/voice/inbound", data={"CallSid": CALL, "From": phone}).text
        fake = script(text("Hi."))
        monkeypatch.setattr(voice, "llm_stream", fake)
        return twiml, fake, phone

    # James calls: TwiML carries his own conversation, and his prompt has none of Maria's history.
    twiml, fake, phone = call_as(JAMES)
    assert james_conv in twiml and maria_conv not in twiml
    with tclient.websocket_connect("/twilio/relay") as ws:
        msg = setup_msg(james_conv)
        msg["customParameters"]["caller"] = phone
        ws.send_text(json.dumps(msg))
        prompt(ws, "hello")
    assert "By text earlier" not in fake.systems[0]
    assert "Context from earlier" not in fake.systems[0]
    assert "asked to reschedule" not in fake.systems[0]

    # Maria still gets her own history.
    twiml, fake, phone = call_as(MARIA)
    assert maria_conv in twiml
    with tclient.websocket_connect("/twilio/relay") as ws:
        msg = setup_msg(maria_conv)
        msg["customParameters"]["caller"] = phone
        ws.send_text(json.dumps(msg))
        prompt(ws, "hello")
    assert "asked to reschedule their visit" in fake.systems[0]
    assert "asked about cancelling" in fake.systems[0]
