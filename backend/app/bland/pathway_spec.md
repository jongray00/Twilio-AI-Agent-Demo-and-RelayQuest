# Pathway: Lakeshore Front Desk

Machine-readable version: `pathway_def.py` (printed by `python -m app.bland.sync_pathway`).
Node and edge JSON follows docs.bland.ai/api-v1/post/update_pathways.md. Field names used are
listed in DOCS.md.

## Style (global prompt)
One or two short sentences. Natural dates (weekday, month and day, then the time), 12 hour times. Times come only from tool results; with none filled in the agent says it has none to offer.
No medical advice, no diagnosis. Read back only date, time, clinic and provider. Never say a date of
birth or phone number aloud.

## How it is built (verified live, see LIVE.md)
Backend calls are **Webhook nodes** (`url`, `method`, `headers` with `X-Tool-Secret`, `body` with `{{call_id}}`
and extracted variables, `responseData` JSONPaths, `responsePathways`). Default nodes collect values with
`extractVars`. Edge labels are a top-level `label`. The style rules are prefixed to every spoken node's
prompt because the docs' global-prompt node is rejected by the API.

## Flow
The caller is already signed in by the app (portal or Interactive session). The backend reads the record
before the chat starts and passes `patient_id`, `first_name`, `signin_ticket` and the `appointment_*`
variables in `request_data`, so nothing asks for a name or date of birth. Three loose stages plus End
call and Transfer (front desk). Each Webhook node speaks once in Bland, so related calls are grouped into
one node and the backend runs the individual tools behind it (each still audited and emitted in order).
1. **Greet** (start): greets the caller by first name with the AI and recording disclosure, names the next
   visit and asks if they need to move it. Extracts the action, visit type, clinic, part of day and,
   when there is one visit, the chosen visit. A clear request goes straight to **Checks and open times**;
   an unclear one goes to **Help**. Clinic questions go to **Clinic question**, others to the knowledge
   base or **Other request**.
2. **Help**: works out what is still missing, never announces checks. **Checks and open times**
   (`/bland/tools/prepare`) runs check_insurance, get_patient_preferences, get_visit_type_rules,
   get_clinic_info and find_slots (skipped for a cancel). When moving or cancelling, the server fills the
   visit type, doctor and clinic from the patient's record if the pathway did not, and echoes them back.
   **Help: offer times** offers two; a request for another time goes to **Find open times** (find only).
   **Hold the time** (`hold_slot`), **Help: confirm**, then **Reschedule**, **Book** or **Cancel**
   (**Help: confirm cancel** asks first), then **Follow-ups** (`/bland/tools/wrap_up`: send_confirmation,
   add_to_calendar, notify_care_team, update_ehr). The agent never says a change happened unless the
   booking step reported success. The freed slot of a reschedule or cancel is offered to waitlisted
   patients by the backend; the agent never mentions other patients.
3. **Wrap-up**: one or two warm sentences recapping what was done, then **End call**.
Other paths: **Knowledge Base Answer** (`knowledge_base.md`); **Other request** then **Handoff: other**
and **Transfer (front desk)**.

## Silence
Bland's built-in idle prompt says "Are you still there?" (it is not in our nodes; no documented setting
changes it). The line "I'll hang up now" in the second call was the node LLM improvising on a silence turn
without ending anything. The global prompt now forbids promising to hang up, and a global "Caller silent"
node says one fixed closing line and goes to an End Call node, so if it ever says it will end the call it does.

## Global nodes (`isGlobal`, `globalLabel`, `globalDescription`, `enableGlobalAutoReturn: false`)
- **Urgent symptoms**: says to hang up and call 911, extracts a one sentence `handoff_summary` (no date of
  birth), then **Handoff: urgent** (`handoff`, `urgent_symptoms`), then **Transfer (front desk)**. In a
  Pathway Chat the handoff and transfer land on the turn after the 911 line.
- **Human request** (also after two misunderstandings): **Handoff: human request**
  (`caller_requested_human`), then transfer.
- **Caller says goodbye**: one short line, then End call.

## Tool results
Every tool returns flat fields. Branch on `success` (true or false) and read `error` and
`result_message`; do not branch on Bland's built-in `ok`, which only reports whether the HTTP call
worked (the backend answers HTTP 200 for business failures such as a taken slot). A patient-scoped
tool returns `error: not_verified` unless the chat or call is signed in (a server-recorded verified
row, or a valid `signin_ticket` for that patient), and `forbidden` for an appointment that is not
that patient's.

## Tools
`verify_patient`, `list_appointments`, `check_insurance`, `get_patient_preferences`,
`get_visit_type_rules`, `get_clinic_info`, `find_slots`, `hold_slot`, `book`, `reschedule`, `cancel`,
`send_confirmation`, `add_to_calendar`, `notify_care_team`, `update_ehr`, `handoff`, grouped on the pathway by
`prepare` and `wrap_up` (`verify_patient` stays for phone callers who are not signed in); `claim_waitlist` for outbound waitlist offer calls. Definitions in
`tools_spec.json`; all send `X-Tool-Secret` and `call_id` (the built-in `{{call_id}}`).

## Outbound calls (reminder, recall, waitlist_offer): NOT yet in the pathway
The live pathway has no outbound opening branch yet (no node reads `request_data.purpose`, and nothing
in it calls `claim_waitlist`). The backend side (consent, window, payloads, claim tool) is built and tested.
Planned design:
Same pathway; `request_data.purpose` selects the opening. Personalization is first name plus one
fact (the appointment, the visit type, or the offered time). The agent verifies name and DOB before
discussing anything else. Waitlist offers call `claim_waitlist` with `waitlist_entry_id` and
`slot_id` from `request_data`.

## Inbound number
`pathway_id` set, `record: true`, `webhook` = `PUBLIC_BASE_URL/bland/webhook/post-call?token=<BLAND_TOOL_SECRET>`.
Also set the account webhook signing secret (`BLAND_WEBHOOK_SECRET`) if you prefer signature checks.

## Open items
- No tool exists to put a caller on the waitlist (core has none), so the agent only offers to rebook.
