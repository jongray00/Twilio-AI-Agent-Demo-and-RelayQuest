"""Per-turn hop timings for a website visitor's chat turn or call turn.

The health app draws these as small muted numbers on its diagram. Each measured hop is one
`turn.hop` event on the visitor's own conversation (never on a presenter or phone conversation):
label = the hop in words, payload = {kind, latency_ms, channel, count}. Only these payload keys
pass the visitor event filter, so nothing else is added. Every number is measured on this server
with perf_counter; hops inside Twilio (speech to text, text to speech, webhook delivery) are not
measured here and are never reported.

Chat turn (clock starts when the onMessageAdded webhook reaches us):
  agent_start  webhook received -> the agent's first model call starts
  first_token  webhook received -> first streamed model output of the turn
  model        time inside model streams, all rounds (count = rounds)
  tools        time running tool calls (count = tool calls)
  post         the REST messages.create that posts Ava's reply
  total        webhook received -> reply posted
Call turn (clock starts when the ConversationRelay `prompt` message reaches us):
  agent_start  prompt received -> on_message_ready runs the agent (includes Memory recall by
               Agent Connect when it runs)
  first_token  prompt received -> first text token streamed back to ConversationRelay
  model, tools as above
  total        prompt received -> last token sent to ConversationRelay
"""

import time
from contextvars import ContextVar
from dataclasses import dataclass

from app.db import new_session
from app.services.events import emit

HOP = "turn.hop"
LABELS = {
    ("chat", "agent_start"): "Webhook to agent",
    ("chat", "first_token"): "Webhook to first model token",
    ("chat", "model"): "Model streaming",
    ("chat", "tools"): "Tool calls",
    ("chat", "post"): "Reply posted with messages.create",
    ("chat", "total"): "Webhook to reply posted",
    ("voice", "agent_start"): "Prompt to agent",
    ("voice", "first_token"): "Prompt to first token",
    ("voice", "model"): "Model streaming",
    ("voice", "tools"): "Tool calls",
    ("voice", "total"): "Prompt to last token sent",
}


def ms(seconds: float) -> float:
    return round(seconds * 1000, 1)


@dataclass
class TurnClock:
    """What one turn measured. t0 is a perf_counter() reading."""

    t0: float
    started: float | None = None  # agent's first model call
    first: float | None = None  # first streamed model output
    model_s: float = 0.0
    tools_s: float = 0.0
    rounds: int = 0
    tools: int = 0

    def start(self) -> None:
        if self.started is None:
            self.started = time.perf_counter()

    def first_output(self) -> None:
        if self.first is None:
            self.first = time.perf_counter()

    def hops(self, channel: str, end: float, post_s: float | None = None) -> list[tuple]:
        """(kind, latency_ms, count) for every hop this turn measured."""
        out: list[tuple] = []
        if self.started is not None:
            out.append(("agent_start", ms(self.started - self.t0), None))
        if self.first is not None:
            out.append(("first_token", ms(self.first - self.t0), None))
        if self.rounds:
            out.append(("model", ms(self.model_s), self.rounds))
        if self.tools:
            out.append(("tools", ms(self.tools_s), self.tools))
        if post_s is not None:
            out.append(("post", ms(post_s), None))
        out.append(("total", ms(end - self.t0), None))
        return out


# The chat path sets this for a visitor's turn; agent.run_text_turn records into it when set.
CLOCK: ContextVar[TurnClock | None] = ContextVar("lakeshore_turn_clock", default=None)


def emit_hops(conv: str, channel: str, hops: list[tuple]) -> None:
    """One turn.hop event per measured hop, in one transaction."""
    with new_session() as session:
        for kind, latency_ms, count in hops:
            payload = {"kind": kind, "latency_ms": latency_ms, "channel": channel}
            if count is not None:
                payload["count"] = count
            emit(session, conv, HOP, "timing", LABELS.get((channel, kind), kind), payload)
        session.commit()
