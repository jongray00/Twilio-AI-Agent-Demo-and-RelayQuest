"""Which conversations the Bland front end owns, for the operations endpoints."""

from sqlmodel import Session, select

from app.bland.models import BlandCall
from app.models import Event
from app.routers.ops import make_ops_router
from app.services.metrics import OpsScope

WEB_PREFIX = "web-bland-"


def _aliases() -> dict[str, str]:
    from app.bland import interactive, portal_link

    return {**interactive.chat_aliases(), **portal_link.aliases()}


def _conversation_ids(session: Session) -> set[str]:
    ids = {r for r in session.exec(select(BlandCall.call_id)).all() if r}
    ids.update(
        session.exec(
            select(Event.conversation_id)
            .where(Event.conversation_id.like(f"{WEB_PREFIX}%"))
            .distinct()
        ).all()
    )
    ids.update(_aliases())  # interactive chats: tools report the Bland chat id as the call id
    return ids


SCOPE = OpsScope("bland", frozenset({"bland-tools"}), _conversation_ids)
ops_router = make_ops_router(SCOPE, aliases=_aliases)
