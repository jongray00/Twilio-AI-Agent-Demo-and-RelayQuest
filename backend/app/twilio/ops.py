"""Which conversations the Twilio front end owns, for the operations endpoints."""

from sqlmodel import Session, select

from app.models import Event
from app.routers.ops import make_ops_router
from app.services.metrics import OpsScope
from app.twilio.models import SmsConversation, SmsMessage, VoiceTurn

WEB_PREFIX = "web-twilio-"


def _conversation_ids(session: Session) -> set[str]:
    ids: set[str] = set()
    for col in (
        SmsConversation.conversation_id,
        SmsMessage.conversation_id,
        VoiceTurn.conversation_id,
    ):
        ids.update(r for r in session.exec(select(col).distinct()).all() if r)
    # interactive (web) sessions: their tool events carry no Twilio component of their own
    ids.update(
        session.exec(
            select(Event.conversation_id)
            .where(Event.conversation_id.like(f"{WEB_PREFIX}%"))
            .distinct()
        ).all()
    )
    return ids


COMPONENTS = frozenset(
    {
        "messaging", "voice-agent", "ivr", "crm", "studio", "call", "security", "agent-llm",
        "tac", "memory", "verify", "media-stream", "line",
    }
)  # fmt: skip
# Source-level ids (not calls). Keeping them out of member_ids keeps conversation counts and
# containment honest; the live stream still shows their events (see accepts).
NON_CONVERSATIONS = frozenset({"security", "line", "crm"})


class _TwilioScope(OpsScope):
    def member_ids(self, session: Session) -> set[str]:
        return super().member_ids(session) - NON_CONVERSATIONS


SCOPE = _TwilioScope("twilio", COMPONENTS, _conversation_ids)
ops_router = make_ops_router(SCOPE)
