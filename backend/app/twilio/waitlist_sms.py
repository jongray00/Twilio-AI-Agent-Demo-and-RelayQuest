"""Waitlist backfill by SMS.

The core emits `waitlist.offered` events when a slot frees up (cancel or reschedule) and
leaves messaging to the channel. dispatch_offers reads those events for a conversation,
texts up to MAX_OFFERS matching patients, and stores the pending offer in each patient's SMS
state. The first YES goes through the core claim (unique index), later ones get the
"already filled" reply from sms._claim_offer.
"""

from sqlmodel import Session, select

from app.models import Event, Patient
from app.services.waitlist import MAX_OFFERS
from app.timeutil import utcnow
from app.twilio import sms
from app.twilio.models import SmsMessage

OFFER_TEXT = (
    "Lakeshore Family Health: an earlier opening is available {display}. "
    "Reply YES to take it. Ignore this message to stay on the waitlist."
)


def dispatch_offers(session: Session, gateway, conversation_id: str) -> list[dict]:
    events = session.exec(
        select(Event)
        .where(Event.conversation_id == conversation_id, Event.type == "waitlist.offered")
        .order_by(Event.id)
    ).all()
    sent: list[dict] = []
    for ev in events:
        if len(sent) >= MAX_OFFERS:
            break
        offer = ev.payload
        kind = f"waitlist_offer:{offer['slot_id']}:{ev.id}"
        already = session.exec(
            select(SmsMessage).where(
                SmsMessage.patient_id == offer["patient_id"], SmsMessage.kind == kind
            )
        ).first()
        patient = session.get(Patient, offer["patient_id"])
        if already or not patient:
            continue
        # Each patient keeps their own conversation; the offer only points back at its source.
        state = sms.get_state(session, patient.id)
        previous = (state.state, dict(state.context or {}))
        state.state = "offered"
        sms.save_state(
            session,
            state,
            pending_offer={
                "slot_id": offer["slot_id"],
                "waitlist_entry_id": offer["waitlist_entry_id"],
                "display": offer["display"],
                "source_conversation_id": conversation_id,
                "offered_at": utcnow().isoformat(),
            },
        )
        session.commit()
        body = OFFER_TEXT.format(display=offer["display"])
        result = sms.send_outbound(session, gateway, patient, body, state.conversation_id, kind)
        if result["sent"]:
            sent.append({"patient_id": patient.id, **result})
        else:  # no consent: undo the pending offer so a stray YES cannot claim it
            state = sms.get_state(session, patient.id)
            state.state, state.context = previous
            session.add(state)
            session.commit()
    return sent
