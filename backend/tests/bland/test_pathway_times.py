"""Times the pathway speaks must come from tool results (the offer variables), never from the
prompt text. A live chat offered a time no find_slots call had returned, and the global prompt's
example date was a match for it."""

import re

from app.bland import pathway_def

P = pathway_def.build()
NODES = {n["id"]: n for n in P["nodes"]}
MONTH = re.compile(
    r"\b(January|February|March|April|May|June|July|August|September|October|November|December)\b"
)
CLOCK = re.compile(r"\b\d{1,2}(:\d{2})?\s?(AM|PM)\b", re.I)


def prompts():
    for node in P["nodes"]:
        text = node["data"].get("prompt")
        if text:
            yield node["id"], text


def test_no_prompt_carries_a_concrete_date_or_time():
    for node_id, text in prompts():
        assert not MONTH.search(text), f"{node_id} names a month: {text[:80]}"
        assert not CLOCK.search(text), f"{node_id} names a clock time: {text[:80]}"


def sources_of(target: str) -> list[dict]:
    found = [NODES[e["source"]] for e in P["edges"] if e["target"] == target]
    for node in P["nodes"]:
        for route in node["data"].get("responsePathways", []):
            if route[3]["id"] == target:
                found.append(node)
    return found


def test_every_node_that_speaks_an_offer_is_fed_by_a_webhook_that_returns_it():
    # wrapup recaps {{display}} set earlier by the booking webhook; it is not fed directly by one
    spoken = [
        i
        for i, t in prompts()
        if ("{{option_1_display}}" in t or "{{display}}" in t) and i != "wrapup"
    ]
    assert {"help_offer", "help_confirm"} <= set(spoken)
    for node_id in spoken:
        var = (
            "option_1_display"
            if "{{option_1_display}}" in NODES[node_id]["data"]["prompt"]
            else "display"
        )
        feeders = sources_of(node_id)
        assert feeders, node_id
        for src in feeders:
            names = [r["name"] for r in src["data"].get("responseData", [])]
            assert src["type"] == "Webhook" and var in names, (node_id, src["id"])


def test_offer_nodes_tell_the_agent_never_to_name_a_time_itself():
    for node_id in ("help_offer",):
        assert "never name a time yourself" in NODES[node_id]["data"]["prompt"]
    assert "never make one up" in pathway_def.GLOBAL_PROMPT
