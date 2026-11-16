# Systems of record (agreed with Jon, 2026-11-11, option B, both vendors)

Goal: the "Scheduling API" box stops being a catch-all. The diagram separates what Lakeshore owns (a thin service: consent, idempotency, audit) from the systems it connects to (the EHR / practice management system and an insurance eligibility clearinghouse). Both are mocked in this build and are labeled mock.

## Boxes (Twilio and Bland, live diagram and whiteboard, same ids)

- `scheduling-api` keeps its id. Label "Lakeshore service", sub "consent · idempotency · audit". Narrower than today.
- New zone "Systems of record (mock)" to the right of the service, inside or beside the Lakeshore cloud zone (PHI tone is fine; pick what reads best).
- New node `ehr`: label "EHR / practice mgmt", sub "FHIR R4 · mock". Holds patient records, schedules, appointments, the care-team inbox and visit notes.
- New node `eligibility`: label "Eligibility", sub "X12 270/271 · mock". Insurance coverage checks.
- Edges: `scheduling-api` to `ehr` (label "FHIR", bidirectional), `scheduling-api` to `eligibility` (label "270/271", bidirectional).
- Clinic config (visit rules, clinic info), consent and the confirmation/calendar tools stay in the service; they do not reach a system of record.

## Which tool reaches which system

| System | Tools |
|---|---|
| ehr | verify_patient, list_appointments, get_patient_preferences, find_slots, hold_slot, book, reschedule, cancel, notify_care_team, update_ehr |
| eligibility | check_insurance |
| service only | get_visit_type_rules, get_clinic_info, send_confirmation, add_to_calendar, handoff |

Record this per tool in `web/lib/tool-column.ts` (vendor-neutral), e.g. a `system?: "ehr" | "eligibility"` field.

## Lighting

A tool hop today lights agent to tool, then tool to service (`then: "scheduling-api"`). Extend so a hop can carry on one more step: tool to service to system (e.g. Book lights Book, the service and the EHR, with arrows). Suggested: allow `then` to be a string or an ordered array of node ids (a chain), update every consumer (lib/flows.ts, lib/hops.ts, components/diagram/*, components/whiteboard/Whiteboard.tsx ThenShape, ReplayPlayer, Interactive, Operations, Conversations, LiveConversation, OpsProvider wherever `then` is read). Derive the chain in both vendors' flows.ts from the tool-column mapping rather than hand-typing it per hop.

Component map: replay events with component `ehr` now map to the `ehr` node (both vendors), not to `scheduling-api`.

## Lenses

- Interfaces: the old future arrow "Scheduling API to EHR, FHIR R4 (future)" and the faint future `ehr` extra box are replaced by the real `ehr` box. Tags: service to EHR "FHIR R4 · mock today"; service to Eligibility "X12 270/271 · mock today". Click cards: Today (what the mock does: SQLite tables in the demo database), Protocol (future), Direction, Auth (future, agreed with the EHR owner / clearinghouse). Keep the Staff dashboard extra box; move it if it collides.
- Security: PHI tag on both new arrows; a "BAA" badge on the systems-of-record zone or a card row noting the EHR vendor and clearinghouse each need a BAA (future).
- Discovery goal highlights: add `ehr` where a goal involves bookings (no-shows, automation); add `eligibility` to automation.
- Rename every user-visible "Scheduling API" string to "Lakeshore service" (notes, lens cards, Brief, Presentation copy, tests' expected strings). Do not rename the node id or the backend.

## Constraints

- Route isolation: /twilio never references /bland and vice versa; shared code stays vendor-neutral.
- Every card claim must match the build; the EHR and eligibility are mock tables today, real protocols are future.
- Copy: no em-dashes; never just, simply, easy, easily, straightforward.
- No overlap at 1440x900 and 1280x720 (whiteboard layout test must pass and cover the new boxes, tags and arrows). Tool labels stay one line.
- The whiteboard-to-app morph still lines up (same boxes in both).
- Backend unchanged unless a test needs it.
