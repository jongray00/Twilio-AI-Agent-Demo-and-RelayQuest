"""Routing graph assertions for the conversational pathway: three stages (Greet, Help,
Wrap-up) plus End call and Transfer (front desk), with the "always the full checklist" rule
enforced by chained Webhook nodes rather than left to the model."""

import json
from collections import defaultdict

from app.bland import pathway_def

P = pathway_def.build()
NODES = {n["id"]: n for n in P["nodes"]}
NAMES = {n["data"]["name"] for n in P["nodes"]}
OUT: dict[str, set[str]] = defaultdict(set)  # edges plus webhook responsePathways
for e in P["edges"]:
    OUT[e["source"]].add(e["target"])
for n in P["nodes"]:
    for r in n["data"].get("responsePathways", []):
        OUT[n["id"]].add(r[3]["id"])


def tool_of(node_id: str) -> str:
    return NODES[node_id]["data"]["url"].rsplit("/", 1)[1]


def targets(node_id: str, var: str | None = None) -> set[str]:
    return {r[3]["id"] for r in NODES[node_id]["data"]["responsePathways"] if var in (None, r[0])}


def test_the_three_stages_end_call_and_transfer_exist():
    assert {"Greet", "Help", "Wrap-up", "End call", "Transfer (front desk)"} <= NAMES
    assert NODES["greet"]["data"]["isStart"] is True


def test_there_is_no_identify_stage_and_no_verify_or_list_webhook():
    gone = {"identify", "identify_retry", "wh_verify_1", "wh_verify_2", "wh_list"}
    gone |= {"wh_handoff_verify"}
    assert not gone & set(NODES)
    assert not any(n["data"].get("name", "").startswith("Identify") for n in P["nodes"])
    hooks = {n["data"]["url"].rsplit("/", 1)[1] for n in P["nodes"] if n["type"] == "Webhook"}
    assert not {"verify_patient", "list_appointments"} & hooks
    for edge in P["edges"]:
        assert edge["source"] in NODES and edge["target"] in NODES


def test_greet_is_a_prompt_that_uses_the_prefilled_variables_and_asks_for_no_identity():
    greet = NODES["greet"]["data"]
    assert "text" not in greet  # no static script
    prompt = greet["prompt"]
    assert "{{first_name}}" in prompt and "{{appointment_1_display}}" in prompt
    assert "AI assistant" in prompt and "recorded" in prompt
    assert "Do not ask for their name or date of birth" in prompt
    # Greet can hand straight to wh_prepare, so it fills everything the prepare body uses
    assert {v[0] for v in greet["extractVars"]} == {
        "action",
        "chosen_appointment_id",
        "chosen_visit_type",
        "chosen_provider",
        "chosen_clinic",
        "part_of_day",
        "after",
    }
    assert "already signed in and verified" in pathway_def.GLOBAL_PROMPT
    assert "never ask for their name or date of birth" in pathway_def.GLOBAL_PROMPT


def test_greet_routes_booking_to_help_and_the_old_identify_entries_go_to_help():
    assert OUT["greet"] == {"help", "wh_prepare", "clinic_q", "kb_answer", "other"}
    assert "help" in OUT["kb_answer"] and "help" in OUT["clinic_answer"]
    assert "Greet {{first_name}}" not in NODES["help"]["data"]["prompt"]


def test_all_pre_offer_checks_are_one_webhook_node_and_the_old_nodes_are_gone():
    for gone in ("wh_insurance", "wh_prefs", "wh_rules", "wh_clinic"):
        assert gone not in NODES
    assert NODES["wh_prepare"]["data"]["name"] == "Checks and open times"
    assert tool_of("wh_prepare") == "prepare"
    body = json.loads(NODES["wh_prepare"]["data"]["body"])
    assert set(body) >= {"patient_id", "visit_type", "provider", "clinic", "action", "after"}
    assert body["signin_ticket"] == "{{signin_ticket}}"
    # one short line, not a per-check announcement
    assert "one moment while I check" in NODES["wh_prepare"]["data"]["prompt"]
    fields = {r["name"] for r in NODES["wh_prepare"]["data"]["responseData"]}
    assert {
        "plan_name",
        "copay_usd",
        "preferred_part_of_day",
        "duration_minutes",
        "hours",
    } <= fields
    assert {"slot_count", "option_1_display", "option_2_slot_id", "next_step"} <= fields


def test_no_okay_turn_greet_and_help_go_straight_to_the_checks():
    """A Default node only speaks when entered; the next hop happens on the caller's next message.
    So the checks hang off the caller's message at Greet (clear intent and visit) and Help, and
    Help never ends by announcing checks."""
    assert "wh_prepare" in OUT["greet"] and "wh_prepare" in OUT["help"]
    assert "wh_prepare" not in OUT["help_offer"]
    prompt = NODES["help"]["data"]["prompt"]
    assert "say you will run" not in prompt and "Never announce checks" in prompt
    assert "Let me check your insurance" not in pathway_def.GLOBAL_PROMPT
    edge = next(e for e in P["edges"] if (e["source"], e["target"]) == ("help", "wh_prepare"))
    assert "agreed" not in edge["label"]  # no waiting for a yes to an announcement


def test_prepare_routes_cancel_offer_and_retry_exclusively():
    routes = NODES["wh_prepare"]["data"]["responsePathways"]
    assert [(r[0], r[2], r[3]["id"]) for r in routes] == [
        ("next_step", "cancel", "help_cancel"),
        ("next_step", "offer", "help_offer"),
        ("next_step", "retry", "help"),
    ]


def test_find_slots_is_only_reachable_through_prepare_or_the_find_only_re_search_node():
    assert tool_of("wh_find") == "find_slots"
    assert "wh_prepare" in OUT["help"] and "wh_find" not in OUT["help"]
    for node_id, outs in OUT.items():
        if "wh_find" in outs:
            assert node_id in {"help_offer", "help_confirm", "wh_hold", "wh_reschedule", "wh_book"}


def test_every_booking_change_runs_one_follow_up_node_then_wraps_up():
    for gone in ("wh_confirmation", "wh_calendar", "wh_care_team", "wh_ehr"):
        assert gone not in NODES
    assert (
        NODES["wh_wrap_up"]["data"]["name"] == "Follow-ups" and tool_of("wh_wrap_up") == "wrap_up"
    )
    for change in ("wh_book", "wh_reschedule", "wh_cancel"):
        assert "wh_wrap_up" in targets(change, "success")
    assert targets("wh_wrap_up") == {"wrapup"}
    body = json.loads(NODES["wh_wrap_up"]["data"]["body"])
    assert body["appointment_id"] == "{{appointment_id}}" and body["note"] == "{{care_note}}"


def test_a_reschedule_is_five_caller_visible_hops_and_every_hop_is_connected():
    path = [
        "greet",
        "wh_prepare",
        "help_offer",
        "wh_hold",
        "help_confirm",
        "wh_reschedule",
        "wh_wrap_up",
        "wrapup",
    ]
    for here, nxt in zip(path, path[1:], strict=False):
        assert nxt in OUT[here], (here, nxt)


def test_every_edge_and_route_target_exists():
    for src, outs in OUT.items():
        assert src in NODES
        assert outs <= set(NODES), outs - set(NODES)
    names = [n["data"]["name"] for n in P["nodes"]]
    assert len(names) == len(set(names))


def test_reschedule_find_slots_keeps_the_chosen_visit_type_provider_and_clinic():
    body = json.loads(NODES["wh_find"]["data"]["body"])
    assert body["visit_type"] == "{{chosen_visit_type}}"
    assert body["provider"] == "{{chosen_provider}}" and body["clinic"] == "{{chosen_clinic}}"
    prompt = NODES["help"]["data"]["prompt"]
    assert "Never ask what kind of visit an existing appointment is" in prompt


def test_cancel_skips_the_search_and_confirms_first():
    assert targets("wh_prepare", "next_step") >= {"help_cancel"}
    assert {e["target"] for e in P["edges"] if e["source"] == "help_cancel"} >= {"wh_cancel"}


def test_both_new_booking_and_reschedule_pass_through_hold_and_a_read_back():
    assert targets("wh_find") == {"help_offer", "help"}  # no times found goes back to Help
    assert targets("wh_hold") == {"help_confirm", "wh_find"}
    out = {e["target"] for e in P["edges"] if e["source"] == "help_confirm"}
    assert {"wh_book", "wh_reschedule"} <= out


def test_urgent_symptoms_and_human_requests_are_global_and_reach_the_transfer_node():
    for node, hook in (("urgent", "wh_handoff_urgent"), ("human", "wh_handoff_human")):
        assert NODES[node]["data"]["isGlobal"] is True
        assert hook in OUT[node]
        assert targets(hook) == {"transfer"}
    assert "911" in NODES["urgent"]["data"]["prompt"]
    assert NODES["transfer"]["data"]["name"] == "Transfer (front desk)"


def test_clinic_questions_go_through_the_clinic_info_tool():
    for src in ("greet", "help", "kb_answer"):
        assert "clinic_q" in OUT[src]
    assert OUT["clinic_q"] == {"wh_clinic_q"}
    assert NODES["wh_clinic_q"]["data"]["url"].endswith("/bland/tools/get_clinic_info")
    assert targets("wh_clinic_q") == {"clinic_answer"}
    assert {"help", "wrapup", "clinic_q"} <= OUT["clinic_answer"]
    assert "{{parking}}" in NODES["clinic_answer"]["data"]["prompt"]


def test_new_booking_still_maps_general_visits_to_a_physical():
    assert "general, regular or routine" in pathway_def.VISIT_HELP
    assert "annual_physical" in pathway_def.VISIT_HELP.split("general")[1]


def test_nothing_promises_to_hang_up():
    assert "never say you will hang up" in pathway_def.GLOBAL_PROMPT
    for node in P["nodes"]:
        text = node["data"].get("prompt", "")
        if node["id"] not in ("wrapup", "end", "bye", "transfer"):
            assert "I'll hang up" not in text and "I will hang up" not in text


def test_goodbye_ends_the_call_from_the_conversation_nodes_and_globally():
    assert NODES["bye"]["data"]["isGlobal"] is True
    for src in ("help", "help_offer", "help_confirm", "help_cancel", "wrapup"):
        assert "end" in OUT[src], src


def test_patient_facing_copy_has_no_em_dashes_or_banned_words():
    import re

    banned = re.compile(r"\b(just|simply|easy|easily|straightforward)\b", re.I)
    for node in P["nodes"]:
        d = node["data"]
        for text in (d.get("prompt", ""), d.get("text", "")):
            text = text.replace(pathway_def.GLOBAL_PROMPT, "")
            assert "—" not in text and not banned.search(
                text.replace("Never use the word just.", "")
            ), (node["id"], text[:80])
    assert "—" not in pathway_def.GLOBAL_PROMPT
