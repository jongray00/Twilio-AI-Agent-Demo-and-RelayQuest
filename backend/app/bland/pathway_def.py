"""The "Lakeshore Front Desk" pathway as nodes and edges in the shape Bland stores.

Three loose conversational stages (Greet, Help, Wrap-up) plus End call, Transfer (front
desk) and an urgent-symptom path. Every tool is a real call to this backend, run by a Webhook node.
Bland makes each node speak, so the pre-offer checks are one node (wh_prepare, POST
/bland/tools/prepare) and the follow-ups are one node (wh_wrap_up, POST /bland/tools/wrap_up); each
still runs its sub-tools one by one and audited on the backend. wh_find stays as a find-only node
for re-searches (later time, hold or booking failed) so those do not re-run the checks.

Why Webhook nodes and not node-attached tools (checked live on 2026-11-11, see LIVE.md): the docs
only describe tagging `@tool` into a node prompt in the dashboard and never give the pathway API
field. Writing `data.tools` through the API stores, but in a Pathway Chat the tool never reaches the
backend (ids: empty replies; inline definitions: HTTP 500 from the chat API). Webhook nodes are
proven, send node-level headers (X-Tool-Secret), chain webhook to webhook without a caller turn, and
route on extracted variables, which is what makes the "always the full checklist" rule reliable
instead of up to the model.

Verified live against the Pathway API (see LIVE.md):
- the docs' global prompt node is rejected (400); style rules are prefixed per node;
- an edge's label is a TOP-LEVEL `label`; the docs' `data.label` is silently dropped;
- Webhook nodes take `url`, `method`, `headers`, `body`, `responseData`, `responsePathways`,
  `timeoutValue`; variables extracted by a Default node (`extractVars`) feed `{{name}}` in a body.
pathway_spec.md is the readable version. Node ids are stable strings.
"""

import json

from app.bland import settings

NAME = "Lakeshore Front Desk"
DESCRIPTION = "Inbound front desk for Lakeshore Family Health: book, reschedule, cancel, questions."

GLOBAL_PROMPT = (
    "The caller is already signed in and verified by the app; never ask for their name or date "
    "of birth. You are the front desk at Lakeshore Family Health: warm, friendly and quick, "
    "like a pro who has done this for years. Use the caller's first name once you know it. Keep"
    " each turn to one to three short sentences. A little small talk is welcome, but stay brief"
    " because this may be a phone call. Say dates naturally, as the weekday, month and day"
    " and then the time, and use 12 hour times. Only ever say a date or time that was filled "
    "into your instructions from a tool result; if none was filled in, say you have no time to "
    "offer yet and never make one up. Never give medical advice, never diagnose, and never read"
    " back anything except date, time, clinic and provider. Never say a date of birth or phone "
    "number aloud. State only facts that a tool or the knowledge base returned; never guess. "
    "Never say a visit was booked, moved or cancelled unless the booking step reported success;"
    " if it failed, say you could not finish the change and offer the front desk. If"
    " the caller mentions urgent symptoms such as chest pain, trouble breathing, stroke signs "
    "or severe bleeding, stop and move to the urgent step. Never use em dashes, and avoid the "
    "words just, simply, easy, easily and straightforward. If the caller is silent, say once "
    "that you are still here and repeat your question; never say you will hang up or end the "
    "call. If the caller asks a question about the clinics that you cannot answer from a tool "
    "result, move to the knowledge base step."
)

GREET_PROMPT = (
    "Greet {{first_name}} by first name, warmly. In the same short line, say you are an AI "
    "assistant and that this conversation is recorded for quality and scheduling. If they have "
    "an upcoming visit, name it ({{appointment_1_display}}) and ask whether they need to move it "
    "or need anything else. If {{appointment_1_display}} is empty, they have no upcoming visit: "
    "ask how you can help. Do not ask for their name or date of birth."
)

URGENT_PROMPT = (
    "The caller described urgent symptoms such as chest pain, trouble breathing, stroke signs or "
    "severe bleeding. Say: If this is an emergency, please hang up and call 911 right now. Then "
    "tell the caller, kindly, that you are connecting them to the front desk. Do not offer "
    "appointments and do not give medical advice. Record handoff_summary as one sentence about "
    "what the caller reported, with no date of birth."
)

HUMAN_PROMPT = (
    "The caller asked for a person, or you have misunderstood them twice in a row. Say warmly that "
    "you will connect them to the front desk. Record handoff_summary as one sentence about why "
    "they want a person, with no date of birth."
)

VISIT_HELP = (
    "Map what the caller said to one of annual_physical (physical, check-up), sick_visit, "
    "follow_up (follow-up), well_child, pediatric_sick_visit, skin_check, dermatology_consult, "
    "cardiology_consult, cardiology_follow_up; general, regular or routine visits mean "
    "annual_physical; empty if not said"
)
ISO_AFTER = (
    "Earliest start as an ISO datetime in clinic time, like 2026-11-12T15:00, only if the caller "
    "asked for a specific day or hour; otherwise empty"
)
HANDOFF_END = "Transfer (front desk)"
CALLBACK_LINE = "I've asked our front desk to call you back at this number. Goodbye."
BYE_EDGE = "caller says goodbye, bye, that's all, nothing else, or that they are done"
OPTIONS = [f"option_{i}_{k}" for i in (1, 2, 3) for k in ("display", "slot_id")]
COMMON = ["success", "error", "result_message"]
# `message` is renamed result_message: Bland reserves ok/message/data for its own wrapper.
RENAME = {"result_message": "message"}
# Response fields stored under a different pathway variable name, so they never collide with
# variables the agent extracts (clinic, count, status).
ALIAS = {
    "appointment_count": "count",
    "slot_count": "count",
    "insurance_status": "status",
}


def _n(id_, type_, **data):
    return {"id": id_, "type": type_, "data": data}


def _e(source, target, label):
    return {"id": f"{source}__{target}", "source": source, "target": target, "label": label}


def _webhook(id_, name, tool, body: dict, fields: list[str], routes: list[tuple], say: str = ""):
    """A Webhook node calling /bland/tools/<tool>. routes: (var, op, value, target_id, target)."""
    url = f"{settings.public_base_url()}/bland/tools/{tool}"
    body = {"call_id": "{{call_id}}", **body}
    if "patient_id" in body or "appointment_id" in body:  # patient-scoped: carry the sign-in proof
        body["signin_ticket"] = "{{signin_ticket}}"

    def path(f):
        return f"$.{ALIAS.get(f) or RENAME.get(f, f)}"

    return _n(
        id_,
        "Webhook",
        name=name,
        url=url,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "X-Tool-Secret": settings.tool_secret() or "{{TOOL_SECRET}}",
        },
        body=json.dumps(body),
        prompt=f"{say or 'Say a few words that you are checking.'} Never use the word just.",
        timeoutValue=15000,
        responseData=[{"data": path(f), "name": f, "context": ""} for f in fields],
        responsePathways=[[v, op, val, {"id": t, "name": tn}] for v, op, val, t, tn in routes],
    )


def _ok(target: str, name: str, bad: str, bad_name: str):
    return [
        ("success", "==", "true", target, name),
        ("success", "!=", "true", bad, bad_name),
    ]


def _next(target: str, name: str):
    """Continue to the next node whether or not the tool succeeded (checklist steps)."""
    return _ok(target, name, target, name)


def _handoff_end() -> dict:
    """A real Bland transfer when a front desk number is configured. Otherwise a one-time callback
    promise that ends the call: a Transfer Call node with no number just repeats its line."""
    number = settings.front_desk_phone()
    if number:
        return _n(
            "transfer",
            "Transfer Call",
            name=HANDOFF_END,
            text="Connecting you now. One moment.",
            transferNumber=number,
        )
    return _n(
        "transfer",
        "End Call",
        name=HANDOFF_END,
        text=CALLBACK_LINE,
        prompt=f'Say exactly this once and nothing else, then end the call: "{CALLBACK_LINE}"',
    )


def _handoff(id_: str, name: str, reason: str, summary: str) -> dict:
    return _webhook(
        id_,
        name,
        "handoff",
        {"reason": reason, "summary": summary},
        ["handoff_id", *COMMON],
        _next("transfer", HANDOFF_END),
        "Say one short sentence that you are connecting them to the front desk.",
    )


APPT_FIELDS = [
    f"appointment_{i}_{k}"
    for i in (1, 2, 3)
    for k in ("id", "display", "slot_id", "visit_type", "provider", "clinic")
]


CLINIC_Q = "caller asks about a clinic's hours, address, directions or parking"
KB_Q = (
    "caller asks a general question that is not about a clinic's hours, address or parking: "
    "what to bring, cancellation policy, services"
)


def build() -> dict:
    # Shared by Greet and Help: either can hand straight to wh_prepare, so both fill these.
    chosen = [
        ["action", "string", "book, reschedule or cancel; empty if the caller has not said"],
        [
            "chosen_appointment_id",
            "integer",
            "For moving or cancelling: the id of the chosen visit, appointment_1_id or "
            "appointment_2_id; empty for a new visit",
        ],
        [
            "chosen_visit_type",
            "string",
            "For an existing visit: its visit type (appointment_1_visit_type or "
            "appointment_2_visit_type). For a new visit: " + VISIT_HELP,
        ],
        [
            "chosen_provider",
            "string",
            "For an existing visit: the doctor's last name (appointment_1_provider or "
            "appointment_2_provider); empty for a new visit",
        ],
        [
            "chosen_clinic",
            "string",
            "For an existing visit: its clinic (appointment_1_clinic or "
            "appointment_2_clinic). For a new visit: north, downtown or west if the "
            "caller named one; else empty",
        ],
        ["part_of_day", "string", "morning or afternoon if the caller said; else empty"],
        ["after", "string", ISO_AFTER],
    ]
    nodes = [
        # ---- Stage 1: Greet
        _n(
            "greet",
            "Default",
            name="Greet",
            prompt=GREET_PROMPT,
            isStart=True,
            extractVars=chosen,
        ),
        # ---- Stage 2: Help (understand, find, hold, act)
        _n(
            "help",
            "Default",
            name="Help",
            prompt="Keep it light and use {{first_name}}'s first name. Their upcoming visits: "
            "{{appointment_1_display}} and {{appointment_2_display}} (count: "
            "{{appointment_count}}). Visit details for filling in variables, never read ids "
            "aloud: visit 1 is id {{appointment_1_id}}, type {{appointment_1_visit_type}}, "
            "doctor {{appointment_1_provider}}, clinic {{appointment_1_clinic}}; visit 2 is id "
            "{{appointment_2_id}}, type {{appointment_2_visit_type}}, doctor "
            "{{appointment_2_provider}}, clinic {{appointment_2_clinic}}. When they move or "
            "cancel the only visit, it is visit 1. Work out in a friendly way whether they want "
            "to book a new "
            "visit, move a visit or cancel one. If they already told you ({{action}}), do not "
            "ask again: confirm it, for example by naming the visit they mean. If there is only "
            "one visit, confirm it instead of asking which. If there are none and they want to "
            "move or cancel, say they have no upcoming visits and offer to book one. Never ask "
            "what kind of visit an existing appointment is, and never ask about clinic or time of "
            "day when moving or cancelling: the appointment tells you, and you will search the "
            "same doctor and clinic. For a NEW visit, ask for the kind of visit "
            "({{chosen_visit_type}}) if it is still empty, and once, in the same question, whether "
            "they have a clinic "
            "({{chosen_clinic}}) or morning or afternoon ({{part_of_day}}) preference; if they "
            "do not care, move on. You cannot see the schedule: never say anything about open "
            "times, dates or doctors beyond what is filled in above. Never announce checks or say "
            "you will look anything up: once you know the action and the visit, the checks "
            "start on their own after the caller's next message, so ask only for what is "
            "still missing.",
            extractVars=chosen,
        ),
        _webhook(
            "wh_prepare",
            "Checks and open times",
            "prepare",
            {
                "patient_id": "{{patient_id}}",
                "visit_type": "{{chosen_visit_type}}",
                "provider": "{{chosen_provider}}",
                "clinic": "{{chosen_clinic}}",
                "part_of_day": "{{part_of_day}}",
                "after": "{{after}}",
                "action": "{{action}}",
                "appointment_id": "{{chosen_appointment_id}}",
            },
            [
                "plan_name",
                "insurance_status",
                "copay_usd",
                "preferred_provider",
                "preferred_clinic",
                "preferred_part_of_day",
                "preferred_contact_channel",
                "duration_minutes",
                "prep_notes",
                "hours",
                "address",
                "parking",
                "slot_count",
                *OPTIONS,
                "next_step",
                "chosen_appointment_id",
                "chosen_visit_type",
                "chosen_provider",
                "chosen_clinic",
                *COMMON,
            ],
            [
                ("next_step", "==", "cancel", "help_cancel", "Help: confirm cancel"),
                ("next_step", "==", "offer", "help_offer", "Help: offer times"),
                ("next_step", "==", "retry", "help", "Help"),
            ],
            "Say one short line, like: Sure, one moment while I check.",
        ),
        _webhook(
            "wh_find",
            "Find open times",
            "find_slots",
            {
                "visit_type": "{{chosen_visit_type}}",
                "provider": "{{chosen_provider}}",
                "clinic": "{{chosen_clinic}}",
                "part_of_day": "{{part_of_day}}",
                "after": "{{after}}",
            },
            ["slot_count", *OPTIONS, *COMMON],
            _ok("help_offer", "Help: offer times", "help", "Help"),
            "Say one short sentence that you are looking at the schedule.",
        ),
        _n(
            "help_offer",
            "Default",
            name="Help: offer times",
            prompt="Offer {{option_1_display}} and {{option_2_display}} in one or two short "
            "sentences and ask which they prefer. In one more casual sentence you may mention "
            "that their plan "
            "is active, their copay (${{copay_usd}}), that they like {{preferred_part_of_day}} "
            "visits, or the prep note ({{prep_notes}}); and if their coverage is not "
            "active ({{insurance_status}}) say the front desk can help with that. If the caller "
            "wants a later or different time, do not repeat the offer: say you will look again. "
            "If there are no options, say there is nothing open and ask about another clinic or "
            "time of day; never name a time yourself.",
            extractVars=[
                ["after", "string", ISO_AFTER],
                ["part_of_day", "string", "morning or afternoon if the caller changed it"],
                ["chosen_clinic", "string", "north, downtown or west if the caller changed it"],
                [
                    "chosen_slot_id",
                    "integer",
                    "The slot id of the time the caller chose: option_1_slot_id for the first "
                    "time or option_2_slot_id for the second",
                ],
            ],
        ),
        _webhook(
            "wh_hold",
            "Hold the time",
            "hold_slot",
            {"slot_id": "{{chosen_slot_id}}"},
            ["held", "display", *OPTIONS, *COMMON],
            _ok("help_confirm", "Help: confirm", "wh_find", "Find open times"),
            "Say one short sentence that you are holding that time.",
        ),
        _n(
            "help_confirm",
            "Default",
            name="Help: confirm",
            prompt="Read back only the date, time, clinic and provider: {{display}}. Ask warmly "
            "if you should go ahead and make the change.",
            extractVars=[
                ["confirmed", "boolean", "True if the caller agreed"],
                [
                    "care_note",
                    "string",
                    "One short sentence for the provider's care team about what changed and why, "
                    "with no date of birth",
                ],
            ],
        ),
        _n(
            "help_cancel",
            "Default",
            name="Help: confirm cancel",
            prompt="Confirm which visit is being cancelled, by date, time and provider, and ask "
            "for a yes. Be kind about it.",
            extractVars=[
                ["confirmed", "boolean", "True if the caller agreed to cancel"],
                [
                    "care_note",
                    "string",
                    "One short sentence for the provider's care team about the cancellation, "
                    "with no date of birth",
                ],
            ],
        ),
        _webhook(
            "wh_reschedule",
            "Reschedule",
            "reschedule",
            {"appointment_id": "{{chosen_appointment_id}}", "new_slot_id": "{{chosen_slot_id}}"},
            ["rescheduled", "appointment_id", "display", *OPTIONS, *COMMON],
            _ok("wh_wrap_up", "Follow-ups", "wh_find", "Find open times"),
            "Say one short sentence that you are moving it.",
        ),
        _webhook(
            "wh_book",
            "Book",
            "book",
            {
                "patient_id": "{{patient_id}}",
                "slot_id": "{{chosen_slot_id}}",
                "visit_type": "{{chosen_visit_type}}",
            },
            ["booked", "appointment_id", "display", *OPTIONS, *COMMON],
            _ok("wh_wrap_up", "Follow-ups", "wh_find", "Find open times"),
            "Say one short sentence that you are booking it.",
        ),
        _webhook(
            "wh_cancel",
            "Cancel",
            "cancel",
            {"appointment_id": "{{chosen_appointment_id}}", "reason": "patient_request"},
            ["cancelled", "appointment_id", "display", *COMMON],
            _ok("wh_wrap_up", "Follow-ups", "wh_handoff_other", "Handoff: other"),
            "Say one short sentence that you are cancelling it.",
        ),
        # ---- Follow-ups after any booking change, in one node
        _webhook(
            "wh_wrap_up",
            "Follow-ups",
            "wrap_up",
            {
                "appointment_id": "{{appointment_id}}",
                "channel": "{{preferred_contact_channel}}",
                "note": "{{care_note}}",
            },
            ["channel", "calendar_link", "team", "synced", "ehr_ref", *COMMON],
            _next("wrapup", "Wrap-up"),
            "Say one short line, like: All set, I'm sending your confirmation now.",
        ),
        # ---- Clinic questions: hours, address and parking come from the Clinic info tool
        _n(
            "clinic_q",
            "Default",
            name="Clinic question",
            prompt="The caller asked about a clinic's hours, address or parking. If you do not "
            "know which clinic yet, ask in a few words: North, Downtown or West. If they already "
            "named it, say in a few words that you will pull up that clinic's details.",
            extractVars=[
                ["chosen_clinic", "string", "north, downtown or west if the caller named one"]
            ],
        ),
        _webhook(
            "wh_clinic_q",
            "Clinic lookup",
            "get_clinic_info",
            {"clinic": "{{chosen_clinic}}"},
            ["hours", "address", "parking", *COMMON],
            _next("clinic_answer", "Clinic answer"),
            "Say a few words that you are pulling up the clinic details.",
        ),
        _n(
            "clinic_answer",
            "Default",
            name="Clinic answer",
            prompt="Answer the caller's question in one or two friendly sentences using only "
            "these clinic details. Hours: {{hours}}. Address: {{address}}. Parking: {{parking}}. "
            "If the answer is not there, offer the front desk. Then ask if there is anything "
            "else. Never give medical advice.",
        ),
        _n(
            "kb_answer",
            "Knowledge Base",
            name="Knowledge Base Answer",
            prompt="Answer the question in one or two friendly sentences from the knowledge base, "
            "then ask if there is anything else. If it is not in the knowledge base, offer the "
            "front desk. Never give medical advice.",
            kb="{{KNOWLEDGE_BASE_TEXT}}",
        ),
        _n(
            "other",
            "Default",
            name="Other request",
            prompt="Say kindly that you will connect them with the front desk.",
            extractVars=[["handoff_summary", "string", "One sentence about what the caller wants"]],
        ),
        _handoff("wh_handoff_other", "Handoff: other", "other", "{{handoff_summary}}"),
        # ---- Urgent symptoms and human requests (global, from any node)
        _n(
            "urgent",
            "Default",
            name="Urgent symptoms",
            prompt=URGENT_PROMPT,
            isGlobal=True,
            globalLabel="caller mentions urgent or emergency symptoms",
            globalDescription="The caller mentions chest pain, trouble breathing, stroke signs, "
            "severe bleeding, or any other emergency.",
            enableGlobalAutoReturn=False,
            extractVars=[["handoff_summary", "string", "One sentence on what the caller reported"]],
        ),
        _handoff("wh_handoff_urgent", "Handoff: urgent", "urgent_symptoms", "{{handoff_summary}}"),
        _n(
            "human",
            "Default",
            name="Human request",
            prompt=HUMAN_PROMPT,
            isGlobal=True,
            globalLabel="caller asks for a human, or the agent has misunderstood twice",
            globalDescription="The caller asks for a person, a human, or the front desk, or you "
            "have misunderstood them twice in a row.",
            enableGlobalAutoReturn=False,
            extractVars=[
                ["handoff_summary", "string", "One sentence on why the caller wants a person"]
            ],
        ),
        _handoff(
            "wh_handoff_human",
            "Handoff: human request",
            "caller_requested_human",
            "{{handoff_summary}}",
        ),
        _handoff_end(),
        # ---- Stage 3: Wrap-up
        _n(
            "wrapup",
            "Default",
            name="Wrap-up",
            prompt="Recap what you did in one or two warm sentences: the visit is now {{display}}, "
            "and you sent a confirmation, made a calendar invite and let the care team know. If "
            "the visit was cancelled, say so instead, kindly, and skip the calendar invite. Then "
            "ask if there is anything else. If not, thank them for calling Lakeshore.",
        ),
        _n("end", "End Call", name="End call", prompt="Say goodbye warmly in one short sentence."),
        _n(
            "bye",
            "Default",
            name="Caller says goodbye",
            prompt="Say goodbye in one short sentence. Do not offer anything else.",
            isGlobal=True,
            globalLabel="caller says goodbye, bye, that's all, or that they are done",
            globalDescription="The caller says goodbye, bye, thanks that's all, nothing else, or "
            "otherwise says they are finished with the call.",
            enableGlobalAutoReturn=False,
        ),
    ]
    # The docs' global-prompt node ({"globalConfig": ...}) is rejected live with a 400, and a
    # node-level `globalPrompt` only stores on that node, so the style rules are prefixed to each
    # spoken node's prompt instead.
    for node in nodes:
        data = node["data"]
        if (
            node["type"] in ("Default", "Knowledge Base", "End Call")
            and "prompt" in data
            and node["id"] != "transfer"  # line spoken verbatim
        ):
            data["prompt"] = f"{GLOBAL_PROMPT} {data['prompt']}"
    edges = [
        _e(
            "greet",
            "help",
            "caller wants an appointment but has not said enough yet: a new visit without "
            "saying what kind, or a change when it is unclear which visit; or another request "
            "about their care",
        ),
        _e(
            "greet",
            "wh_prepare",
            "caller wants to move, reschedule or cancel their upcoming visit and it is clear "
            "which one (they have only one visit, or they named it), or wants a new visit and "
            "has said what kind",
        ),
        _e("greet", "clinic_q", CLINIC_Q),
        _e("greet", "kb_answer", KB_Q),
        _e(
            "greet",
            "other",
            "caller wants something that is not an appointment, a question about the clinics, "
            "or a medical emergency",
        ),
        _e(
            "help",
            "wh_prepare",
            "the caller has said whether to book, move or cancel and which visit (for a new "
            "visit: what kind; clinic and time of day are optional)",
        ),
        _e("help", "clinic_q", CLINIC_Q),
        _e("help", "kb_answer", KB_Q),
        _e("clinic_q", "wh_clinic_q", "the caller has named the clinic: North, Downtown or West"),
        _e("help_offer", "wh_hold", "caller picks one of the offered times"),
        _e(
            "help_offer",
            "wh_find",
            "caller does not want the offered times: a later or earlier time, another day, or "
            "a different clinic",
        ),
        _e(
            "help_confirm",
            "wh_reschedule",
            "caller agrees to the read-back and is moving an existing visit",
        ),
        _e(
            "help_confirm",
            "wh_book",
            "caller agrees to the read-back and is booking a new visit",
        ),
        _e("help_confirm", "wh_find", "caller declines the read-back and wants other times"),
        _e("help_cancel", "wh_cancel", "caller confirms the cancellation"),
        _e("help_cancel", "help", "caller changes their mind about cancelling"),
        _e(
            "kb_answer",
            "help",
            "caller now wants to book, move, change or cancel an appointment",
        ),
        _e("kb_answer", "wrapup", "caller has no more questions"),
        _e("kb_answer", "clinic_q", CLINIC_Q),
        _e(
            "clinic_answer",
            "help",
            "caller now wants to book, move, change or cancel an appointment",
        ),
        _e(
            "clinic_answer",
            "clinic_q",
            "caller asks about another clinic's hours, address or parking",
        ),
        _e("clinic_answer", "kb_answer", KB_Q),
        _e("clinic_answer", "wrapup", "caller has no more questions"),
        _e("other", "wh_handoff_other", "front desk informed"),
        _e("urgent", "wh_handoff_urgent", "911 advice given"),
        _e("human", "wh_handoff_human", "caller told about the front desk"),
        _e("wrapup", "end", "nothing else"),
        _e("wrapup", "help", "caller has something else to book, move or cancel"),
        *[
            _e(src, "end", BYE_EDGE)
            for src in ("help", "help_offer", "help_confirm", "help_cancel", "wrapup")
        ],
        _e("bye", "end", "goodbye said"),
    ]
    return {"name": NAME, "description": DESCRIPTION, "nodes": nodes, "edges": edges}
