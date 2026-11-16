# SA whiteboard expectations: Lakeshore Family Health

**Summary:** Interviewers grade the reasoning, not the art. Start from the patient outcome and requirements, then draw one flow at a time with numbered, labeled, one-way arrows. Box the PHI trust boundary and show which vendors sit inside the BAA. Draw the failure path in a distinct style, and give a legend. For this healthcare scheduling case, the items that move the score most are PHI and BAA boundaries, identity verification before any disclosure, double-booking prevention, failure and human-handoff paths, and consent and TCPA status for each outbound touch.

Researched 2026-11-10. Source tags used throughout:

- **[P]** primary: a regulator, a standards body, or the vendor's own documentation.
- **[R]** reputable secondary: law-firm alerts, university notes, established integration vendors.
- **[U]** unverified: interview-prep sites, anonymous candidate reports, vendor marketing blogs. Treat these as indicative only.

---

## (a) What a strong SA whiteboard looks like

### How interviewers evaluate it

No company publishes an official SA whiteboard rubric. The points below are where prep guides and candidate reports agree. Treat them as consensus, not policy.

| What they look for | Notes | Source |
|---|---|---|
| Requirements and constraints before boxes | Ask clarifying questions first and open with non-functional requirements, because those shape the design. | [U] https://www.designgurus.io/answers/detail/key-criteria-interviewers-use-to-evaluate-system-design-solutions , [U] https://www.systemdesignhandbook.com/answers/what-are-the-tradeoffs-in-a-system-design-interview/ |
| Business framing | SAs are judged on quantified impact (no-show reduction, staff hours saved, uptime), not only technical elegance. | [U] https://www.kore1.com/solutions-architect-interview-questions/ |
| Explicit tradeoffs | Tie each choice to its consequence for users, operators, and the business. Prefer simple designs unless there is a clear need for more. Every added component brings new failure modes and monitoring work. | [U] https://www.systemdesignhandbook.com/answers/what-are-the-tradeoffs-in-a-system-design-interview/ |
| Failure, scale, and disaster recovery | AWS SA candidates report "handle 10x traffic" and DR prompts in the whiteboard round. AWS loops are structured around the Leadership Principles, including Customer Obsession and Dive Deep. | [U] https://www.tryexponent.com/courses/aws-sa-intro/amazon-sa-interview-stages , [U] https://www.interviewkickstart.com/blogs/companies/aws-solutions-architect-interview-process |
| Twilio specifics | Candidate reports describe a system design interview, plus building a Twilio demo and sales pitch for a fake customer. Prep sites call the presentation round "Stand & Deliver". Reported questions cover webhooks and reliability with third-party APIs. | [U] https://www.glassdoor.com/Interview/Twilio-Interview-E410790-RVW62838259.htm , [U] https://dataford.io/interview-guides/twilio/solutions-engineer , [U] https://www.jointaro.com/interviews/companies/twilio/experiences/solutions-architect-united-states-september-1-2022-accepted-offer-positive-78697aa8 |
| Openness to challenge | Strong candidates argue against their own design without getting defensive. | [U] https://www.designgurus.io/blog/system-design-tips-from-ex-google-interviewer |

I found no first-hand material on the Bland AI SA loop. Expect a heavier focus on the voice-agent path (latency, guardrails, handoff, telephony integration), but that is an inference, not a sourced claim.

### Recommended board structure (top to bottom)

1. **Title and scope line.** For example, "Lakeshore: Flow 2, inbound voice reschedule (container level)". C4 asks every diagram to carry a title that states its type and scope. [P] https://c4model.com/diagrams/notation
2. **Outcome and requirements strip (top-left corner, 3 to 5 bullets).** Example: reduce no-shows; patients self-serve 24/7; no PHI outside BAA vendors; staff take over in under 30 seconds; works across all sites. This is the "requirements first" signal.
3. **Context layer (C4 level 1).** Show the people (patient, front-desk staff), Lakeshore's systems, and external systems (CPaaS or voice AI vendor, carrier, EHR). Keep it to one small corner of the board.
4. **Container layer (C4 level 2), the main canvas.** Show the comms platform, the Lakeshore orchestration service, the scheduling API, the integration engine, the EHR, the event bus, the datastore, and the staff console. Give each container its technology, and label every line with intent plus protocol (for example "POST /slots/hold (HTTPS)"). [P] https://c4model.com/diagrams/notation
5. **Numbered hop overlay, one flow at a time.** Draw the happy path in numbered hops (1, 2, 3...), then the failure branches as lettered sub-hops (3a, 3b) in the failure style. Numbered sequences on a container diagram are a C4 "dynamic diagram". [P] https://c4model.com/diagrams/notation (the notation page). The dynamic diagram type is documented on the same site, but I did not fetch that page.
6. **Trust boundaries drawn over the containers.** In threat-modeling DFDs, the trust boundary is the fifth element added to external entities, processes, stores, and flows. Every flow that crosses one is a STRIDE candidate. [R] https://bdavison.napier.ac.uk/iot/Notes/security/modelling , [R] https://handouts.secappdev.org/handouts/2019/Sebastien%20Deleersnyder%20-%20Whiteboard%20hacking%20-%20aka%20hands-on%20threat%20modeling.pdf
7. **Non-functional sidebar (right edge).** Include the latency budget, retries and timeouts, observability, environments, and the rollout phases.
8. **Legend (bottom-right corner).** C4 says every diagram needs a key for shapes, colours, borders, line types, and arrowheads, and that acronyms should be defined. [P] https://c4model.com/diagrams/notation

### Phased rollout, if time allows

Show a phase line. Phase 1: one site, SMS reminders with confirm or cancel. Phase 2: two-way reschedule and the voice agent for inbound calls. Phase 3: waitlist backfill and all sites. Phasing is a common SA signal of risk management. [U] (prep-site consensus, no single source)

---

## (b) Checklist for the Lakeshore scheduling case, ranked by interviewer weight

The ranking is my judgment from the sources above plus healthcare-specific expectations. Tier 1 items are the ones whose absence a healthcare-aware interviewer will notice in the first five minutes.

### Tier 1: must be on the board

1. **PHI trust boundary and BAA map.** Draw a box around every component that touches PHI and label each vendor "BAA" or "no PHI". Twilio requires a signed BAA before building PHI workflows, requires Security Edition or Enterprise Edition to sign one, and says to use only HIPAA Eligible Products for those workflows. [P] https://www.twilio.com/en-us/hipaa . Twilio's customer-side rules are in "Architecting for HIPAA". For example, no PHI in support tickets, Console debugger access is limited, and only eligible products may be used in HIPAA Projects. [P] https://docs-resources.prod.twilio.com/documents/architecting-for-HIPAA.pdf (I saw excerpts only, not the full PDF.) Bland says healthcare deployments run under a signed BAA on its own STT, LLM, and TTS infrastructure. [P, vendor marketing] https://www.bland.ai/blogs/does-blands-voice-ai-have-enterprise-compliances-like-baas-and-hipaa . Third-party listings say the BAA is Enterprise-tier only. [U] https://thoughtly.com/blog/bland-ai-review . Every hop to an LLM, STT, or TTS provider, a logging tool, or an analytics tool either stays inside a BAA or must carry no PHI.
   - **Conduit exception:** a pure transmission service with only transient storage can fall outside "business associate". Storage beyond transit, such as message logs or call recordings, removes it. HHS says a cloud provider generally cannot be a conduit. [P] https://www.hhs.gov/hipaa/for-professionals/faq/2077/can-a-csp-be-considered-to-be-a-conduit-like-the-postal-service-and-therefore-not-a-business%20associate-that-must-comply-with-the-hipaa-rules/index.html . Say this out loud: CPaaS logs message bodies, so treat it as a business associate.
2. **Minimum necessary content on the wire.** SMS bodies and voicemails carry logistics only (site, date, time, a callback link or number), never the visit reason or provider specialty. HHS permits answering-machine reminders but says to limit the information disclosed. [P] https://www.hhs.gov/ocr/privacy/hipaa/faq/disclosures_to_friends_and_family/198.html . The formal minimum necessary standard has exceptions, including disclosures to the individual and to providers for treatment. [P] https://www.hhs.gov/sites/default/files/ocr/privacy/hipaa/understanding/coveredentities/minimumnecessary.pdf . It still governs what you send to business associates, so pass the vendor an appointment id and time, not the chart. [P] https://www.hhs.gov/hipaa/for-professionals/faq/252/may-covered-entity-rely-on-a-request-from-a-business-associate/index.html
3. **Identity verification before disclosing or changing anything.** The caller ID or SMS sender matches the number on file, which counts as one factor. Add date of birth, or name plus date of birth, before the agent reads back appointment details or moves a booking. HIPAA requires person or entity authentication for ePHI access. [P] https://www.law.cornell.edu/cfr/text/45/164.312 . Draw it as an explicit hop ("verify DOB") before the first PHI read.
4. **Double-booking prevention and idempotency.** FHIR says an available slot "doesn't guarantee that an appointment can be made" and that appointment creation "is never a guaranteed action". [P] https://hl7.org/fhir/R4/appointment.html . Draw a hold-then-book pattern (search, hold, confirm, book) with an idempotency key on the book call, so a retried webhook or a repeated tool call cannot create two appointments. The IHE Scheduling profile places a hold step between search and booking. [P] https://profiles.ihe.net/ITI/Scheduling/volume-1.html . The IETF Idempotency-Key draft covers safe retries of POST. [P, draft] https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/
5. **Human handoff (warm transfer) with context.** Show the hop to front-desk staff, with a summary passed to the staff console so the patient does not repeat themselves. Show who owns the conversation after transfer. Mark the triggers: the patient asks for a person, verification fails twice, the request is out of scope, or the agent detects distress.
6. **Emergency handling.** A scheduling line will receive symptom calls. Draw a guardrail: on emergency language, the agent tells the caller to hang up and dial 911, or transfers to a nurse line, and never attempts triage. [U] This is practitioner best practice. I found no regulation that mandates a specific design. Never route a test to 911.
7. **Failure paths on every flow.** SMS undelivered or no reply, then a voice call or staff task. LLM, STT, or TTS down, then route to a human queue or voicemail. Scheduling API or EHR down, then take a callback request and queue it, and never tell the patient "you're booked". Twilio voice webhooks have a hard 15-second ceiling. The default connect timeout is 5 seconds and the default retry count is 1. [P] https://www.twilio.com/docs/usage/webhooks/webhooks-connection-overrides
8. **Consent and TCPA status per outbound touch.** The FCC's 2015 healthcare exemption covers certain wireless calls and texts, including appointment reminders, without prior express consent. Conditions: free to the patient, at most one message per day and three per week, concise, with an immediate opt-out. [R] https://www.mintz.com/insights-center/viewpoints/2146/2015-07-fcc-ruling-addresses-robocalls-health-care-providers , [R] https://www.ebglaw.com/insights/publications/recent-fcc-ruling-on-the-tcpa-has-important-implications-for-health-care-companies . The 2018 D.C. Circuit decision partly set aside the 2015 order, and I did not confirm the exemption's current status. [R] https://www.dataprotectionreport.com/2018/03/fcc-tcpa-order-partially-upheld-and-partially-set-aside/ . Since February 2024 the FCC treats AI-generated voices as "artificial" under the TCPA, so outbound AI calls follow prerecorded-voice consent rules. [R] https://cooley.com/news/insight/2024/2024-02-15-fcc-ai-generated-robocalls-illegal-under-the-tcpa . On the board, show a consent store lookup hop before any outbound send or dial.

### Tier 2: expected from a senior SA

9. **EHR integration pattern.** Lakeshore's scheduling API sits in front of the EHR and abstracts the vendor. Behind it sits one of the following:
   - FHIR R4 Schedule, Slot, and Appointment, plus Patient for lookup. Appointment status values include proposed, pending, booked, cancelled, noshow, and waitlist. [P] https://hl7.org/fhir/R4/appointment.html
   - Epic's scheduling operations ($find, $hold, $book) come from the STU3-based Argonaut Scheduling IG. Each health system gates them through its own build and rules engine. [R] https://groups.google.com/g/smart-on-fhir/c/lTOysbmBViQ , [U] https://nirmitee.io/blog/fhir-scheduling-api-appointment-slot-epic-oracle-athenahealth/
   - athenahealth's R4 endpoint is reported as read and search only for Appointment. Booking goes through its proprietary APIs. [U] same nirmitee source; confirm against the CapabilityStatement.
   - HL7v2 SIU events flow back from the EHR: S12 new booking, S13 reschedule, S14 modification, S15 cancellation. A lost S13 or S15 leaves a downstream calendar holding a freed slot. [R] https://rhapsody.health/resources/hl7-siu-message/ , [R] https://interfaceware.com/hl7-siu
   - An integration engine (Mirth, Rhapsody, Iguana, Redox) translates between them. I found no primary Redox scheduling documentation in this pass.

   Say why the scheduling API exists: one contract for SMS, voice, and staff tools; vendor portability; a single place for idempotency, holds, and audit.
10. **Webhook signature validation.** Validate `X-Twilio-Signature` with the SDK helper over HTTPS with a CA-signed certificate. Do not hand-roll the check, and pass all received parameters to it. [P] https://www.twilio.com/docs/usage/webhooks/webhooks-security . Draw a small lock on the webhook ingress.
11. **Audit logging.** Record who viewed or changed which appointment, through which channel, with which verification result. HIPAA audit controls require mechanisms that record and examine activity in systems with ePHI. [P] https://www.law.cornell.edu/cfr/text/45/164.312
12. **Event bus and replay.** Publish appointment.booked, appointment.cancelled, slot.freed, and message.status to a bus. The waitlist backfill subscribes to slot.freed. Replay supports recovery after an outage and reconciliation with SIU feeds. [U] standard practice, not from a single source.
13. **Waitlist backfill logic.** On slot.freed, offer the slot to the next eligible patient (same site, provider, and visit type) by SMS with a short hold window. First confirmed reply wins through hold-then-book. Losers get "already filled" and stay on the list. FHIR models a waitlisted appointment with `requestedPeriod`. [P] https://hl7.org/fhir/R4/appointment.html
14. **Voice latency budget.** Write a target on the board (about 800 ms mouth-to-ear for a turn, with a stretch goal near 500 ms). Show where it goes: endpointing, STT, LLM first token, tool call to the scheduling API, TTS first audio, network. Streaming overlap is the main lever, and slow tool calls need a filler phrase. [U] vendor blogs, figures vary: https://soniox.com/wiki/voice-agent-latency-budget , https://www.retellai.com/blog/how-real-time-voice-ai-actually-works
15. **10DLC registration and STOP/HELP.** Register the brand and campaign with TCR under a customer-care or appointment use case. Sample messages must match the use case, and STOP, HELP, and opt-in auto-responses are required. [U] carrier-vendor docs, not TCR or CTIA primary text: https://developers.telnyx.com/docs/messaging/10dlc/campaign-registration
16. **After-hours behavior.** The agent can still self-serve reschedules. Clinical or "talk to someone" requests become a callback task or go to the after-hours answering service. Show the per-site hours table as a config input.

### Tier 3: shows polish

17. **Recording and retention.** Announce recording at call start, because some states require all-party consent (California, Florida, Illinois, Washington, and others). [R] https://ktslaw.com/en/blog/globalprivacy-and-cybersecuritylaw/2024/7/wiretap-laws-in-the-united-states . State where recordings and transcripts live, who can access them, and how long they are kept. Twilio's own guidance warns that debugger and Console views can expose PHI. [P] https://docs-resources.prod.twilio.com/documents/architecting-for-HIPAA.pdf
18. **Transmission security.** TLS on every hop and SRTP where supported. Under HIPAA, encryption in transit is "addressable", and a 2024 proposed rule would make it mandatory (status unverified). [P] https://www.law.cornell.edu/cfr/text/45/164.312
19. **Observability.** Use a correlation id (appointment id plus call SID or message SID) on every hop, with dashboards for delivery rate, confirm rate, handoff rate, and booking-conflict rate. [U] standard practice.
20. **Environments.** Use a sandbox EHR (Epic or athena sandbox, or a FHIR test server), synthetic patients only outside production, and separate HIPAA-designated projects for production. Twilio requires PHI workloads to run in designated HIPAA Projects. [P] https://docs-resources.prod.twilio.com/documents/architecting-for-HIPAA.pdf
21. **Multi-site config.** Site, provider, and visit-type rules, and per-site sender numbers or one brand number with site context.
22. **Success metrics.** No-show rate, fill rate of freed slots, containment rate, time to human. Tie them back to the requirements strip.

---

## (c) Common mistakes

1. **Drawing before asking.** Jumping to boxes without stating the outcome and constraints. [U] https://www.designgurus.io/answers/detail/key-criteria-interviewers-use-to-evaluate-system-design-solutions
2. **Arrows without labels, or two-headed arrows.** C4 asks for one-way lines with specific labels, and "Uses" is called out as too vague. [P] https://c4model.com/diagrams/notation
3. **No legend.** Dashed lines and colours mean nothing without a key. [P] https://c4model.com/diagrams/notation
4. **Happy path only.** Not showing what happens when SMS fails, the model stalls, or the EHR rejects the booking.
5. **PHI leaking through side channels.** The visit reason in an SMS body, PHI in logs or analytics, an LLM provider outside the BAA, PHI in a support ticket. [P] https://docs-resources.prod.twilio.com/documents/architecting-for-HIPAA.pdf
6. **Treating "slot available" as "booked".** No hold step and no idempotency key, so a retry or two waitlist responders produce a double booking. [P] https://hl7.org/fhir/R4/appointment.html
7. **Letting the LLM own state.** The model proposes. The scheduling API decides and returns the truth, and the agent reads back only what the API confirmed.
8. **Disclosing before verifying.** Reading appointment details to whoever answers the phone.
9. **Ignoring TCPA and AI-voice rules on outbound calls.** Treating an outbound AI reminder call like a human call. [R] https://cooley.com/news/insight/2024/2024-02-15-fcc-ai-generated-robocalls-illegal-under-the-tcpa
10. **Overbuilding.** Adding Kafka, microservices, and multi-region before the requirements justify them. Interviewers favour simple designs with a stated upgrade path. [U] https://www.systemdesignhandbook.com/answers/what-are-the-tradeoffs-in-a-system-design-interview/
11. **Drawing all three flows at once.** Board spaghetti. One flow at a time on a shared container layout keeps it readable (this is your existing plan).
12. **Vendor-name soup without responsibilities.** Each box needs a one-line job description. [P] https://c4model.com/diagrams/notation

---

## (d) Recommended legend for numbered-hop diagrams

C4 does not prescribe arrow styles or colours. It only requires a legend and consistency, and asks you to plan for black-and-white printing and colour blindness. [P] https://c4model.com/diagrams/notation . The conventions below come from common practice. The solid-for-sync and dashed-for-async convention mirrors UML and Mermaid sequence diagrams. [U] https://handbook-hld.pages.dev/curriculum/interview-framework/diagramming-skills/ . The dashed trust boundary comes from DFD threat modeling. [R] https://bdavison.napier.ac.uk/iot/Notes/security/modelling

| Element | Whiteboard mark | Meaning |
|---|---|---|
| Hop number | Circled number on the arrow (1, 2, 3...) | Order in the happy path |
| Failure branch | Circled number plus letter (3a, 3b), drawn in red or with a zigzag or "X" tail | Alternative path on error or timeout |
| Sync call | Solid line, filled arrowhead | Caller waits for the response (HTTP request, tool call) |
| Async event | Dashed line, open arrowhead | Fire-and-forget (webhook status callback, bus event, SIU feed) |
| Media stream | Double line or thick line | Real-time audio (RTP or SRTP, WebSocket media) |
| Human step | Stick figure, or arrow ending at a person | Patient or staff action |
| Trust boundary | Dashed rectangle with a label | Crossing it means auth plus TLS. Every crossing is a threat-model checkpoint. |
| PHI boundary (BAA zone) | Shaded or double-bordered dashed rectangle labelled "PHI / BAA" | Everything inside is under HIPAA safeguards and a signed BAA |
| PHI on a hop | Small "PHI" tag or a shield icon on the arrow label | This hop carries PHI, so justify why and encrypt it |
| No PHI on a hop | "no PHI" tag, or an id only (for example "appt_id") | Reference-only payload |
| Signature check | Small lock at the ingress | Webhook signature validated |
| Datastore | Cylinder | Database, consent store, audit log |
| Queue or bus | Horizontal pipe | Event bus or work queue |
| Arrow label | 2 to 4 words plus protocol, for example "hold slot (HTTPS)" | Intent and transport (C4 asks for both) |

Two board habits that help:

- Keep the container layout fixed and redraw only the arrows for each flow (text, then voice, then waitlist). Interviewers can compare flows, and the trust boundaries never move.
- After drawing each flow, point at every arrow that crosses the PHI boundary and say what protects it (BAA, TLS, signature, verification). That 20-second pass covers the top Tier 1 items in one move.

---

## Gaps and items to verify before you rely on them

- **Twilio's current HIPAA Eligible Products list:** I did not open it. Check that Programmable Messaging and Voice, plus any AI or ConversationRelay products you plan to name, are listed.
- **Bland BAA tier:** Bland's own pages and third-party reviews disagree on whether the BAA is standard or Enterprise-only.
- **Status of the 2015 TCPA healthcare exemption after the 2018 D.C. Circuit decision:** not confirmed.
- **TCR and CTIA primary text:** not fetched. The 10DLC points come from carrier-vendor documentation.
- **Voice latency figures:** vendor blogs only, and the numbers vary.
- **Interview-format claims for Twilio and AWS:** prep sites and anonymous reports. No official rubric exists publicly. I found nothing on Bland's SA loop.
