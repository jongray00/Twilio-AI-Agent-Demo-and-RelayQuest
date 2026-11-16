"""Drive the pathway through Bland's Pathway Chat API, one message at a time.

python -m app.bland.live_chat start
python -m app.bland.live_chat say <chat_id> "I'd like to book a follow up"

Chat messages are text, so no phone call is placed. `call_id` in tool requests is the chat id,
which is also the conversation_id of the events our backend writes.
"""

import argparse
import sys

from app.bland import live_state
from app.bland.api import Bland

HIDE = {"now", "now_utc", "channel", "conversation_channel", "channel_group"}


def show(data: dict) -> None:
    for line in data.get("assistant_responses") or []:
        print(f"AGENT: {line}")
    shown = {k: v for k, v in (data.get("variables") or {}).items() if k not in HIDE}
    print(f"[node: {data.get('current_node_name')}  completed: {data.get('completed')}]")
    print(f"[vars: {shown}]")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("start")
    say = sub.add_parser("say")
    say.add_argument("chat_id")
    say.add_argument("message")
    args = parser.parse_args(argv)
    client = Bland()
    if args.cmd == "start":
        chat_id = client.chat_create(live_state.load()["pathway_id"])
        print("CHAT", chat_id)
        show(client.chat_send(chat_id))
    else:
        print(f"PATIENT: {args.message}")
        show(client.chat_send(args.chat_id, args.message))
    return 0


if __name__ == "__main__":
    sys.exit(main())
