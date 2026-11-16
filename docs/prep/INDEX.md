# Twilio prep docs: index

Built 2026-11-14 for the Tuesday 2026-11-17 technical assessment. Every Twilio fact is tied to a page read on 2026-11-14 or a live measurement from the lab; anything not confirmed is marked UNVERIFIED with what was searched. Each doc opens with a 30 second answer and ends with principal-level follow-up questions and sources.

## The docs

| File | One line |
|---|---|
| WEBHOOKS.md | The request/response loop, REST versus TwiML, fallbacks, the 15 second ceiling and overrides, retries by webhook type, idempotency, async work, status callbacks versus Event Streams |
| SIGNATURE-AND-SECURITY.md | X-Twilio-Signature step by step, API keys, Auth Token rotation, Access Tokens, SIP auth, Function visibility, hardening checklist |
| TOOL-SELECTION.md | Studio versus Functions versus your own server versus raw primitives versus turnkey AI versus Flex, widget limits, discovery questions |
| VOICE-ARCHITECTURE.md | TwiML verbs and what blocks, Dial nouns and whisper, legs, SIP products, recording, concurrency and error 10004 |
| MEDIA-STREAMS-VS-CONVERSATIONRELAY.md | Raw audio versus managed text, message types, latency sources and honest measurement, cost drivers |
| TAC-ORCHESTRATOR-MEMORY.md | Twilio Agent Connect, Orchestrator, Memory, classic Conversations, handoff patterns, HIPAA status, pricing |
| VERIFY-VS-CUSTOM-OTP.md | Fraud, delivery and pricing rows, exact Verify charging rules, what a custom OTP needs, Verify API basics |
| MESSAGING-COMPLIANCE.md | A2P 10DLC, error 30034, toll-free, opt-out, consent, sender pools, healthcare, pumping mitigation |
| DEV-PHONE-AND-CLI.md | CLI login and profiles, Dev Phone and its pitfalls, buying numbers, tunnels, debugging tools |
| HIPAA-AND-DATA.md | Which products are eligible today, BAA, shared responsibility, what cannot carry PHI, recordings, redaction |
| PRICING-SNAPSHOT.md | Every unit price with source and date, plus worked cost per call for the router and the AI receptionist |
| QUIZ.md | Written separately by the coordinator; not part of this set |

## Top 25 questions a peer SE might ask

1. How does a Twilio webhook work and what must my server return? WEBHOOKS.md sections 1 and 3.
2. REST API or TwiML: when do I use which, and how do they combine? WEBHOOKS.md section 2.
3. What happens if my server returns a 500 or times out? WEBHOOKS.md sections 3, 4 and 5.
4. What is the timeout, and can I shorten it? WEBHOOKS.md section 5.
5. Does Twilio retry webhooks, and how do I avoid duplicates? WEBHOOKS.md sections 6 and 7.
6. Why must I not do slow work in the webhook, and what do I do instead? WEBHOOKS.md section 8.
7. Status callbacks or Event Streams? WEBHOOKS.md section 10.
8. How do you validate X-Twilio-Signature, and why does it fail behind a proxy? SIGNATURE-AND-SECURITY.md sections 1 and 9.
9. API key or Auth Token, and how do you rotate it? SIGNATURE-AND-SECURITY.md sections 2 and 3.
10. How do browsers and phones call safely? SIGNATURE-AND-SECURITY.md section 5.
11. Studio, Functions or my own server? TOOL-SELECTION.md sections 1 and 4.
12. Make HTTP Request or Run Function widget, and what are the limits? TOOL-SELECTION.md section 2.
13. What are Functions' limits (time, concurrency, cold start)? TOOL-SELECTION.md section 3.
14. What do you ask a customer before recommending a design? TOOL-SELECTION.md section 7.
15. Which TwiML verbs block or end the document? VOICE-ARCHITECTURE.md section 1.
16. How does a VIP reach a live agent (Client, Sip or Number), and how does context travel? VOICE-ARCHITECTURE.md sections 2 and 4.
17. What is error 10004 and how do concurrency limits get raised? VOICE-ARCHITECTURE.md section 7.
18. Elastic SIP Trunking, SIP Interface or BYOC? VOICE-ARCHITECTURE.md section 5.
19. Media Streams or ConversationRelay, and where does latency come from? MEDIA-STREAMS-VS-CONVERSATIONRELAY.md sections 1, 2 and 4.
20. What does TAC abstract and what stays mine? TAC-ORCHESTRATOR-MEMORY.md section 1.
21. Which of this is HIPAA eligible, and what must not carry PHI? HIPAA-AND-DATA.md sections 1 and 4; TAC-ORCHESTRATOR-MEMORY.md section 7.
22. How do you hand off from the AI to a human with context? TAC-ORCHESTRATOR-MEMORY.md section 6.
23. Verify or a custom OTP, and does Verify need 10DLC? VERIFY-VS-CUSTOM-OTP.md sections 1 and 4.
24. How exactly is Verify priced? VERIFY-VS-CUSTOM-OTP.md section 1 (pricing model); PRICING-SNAPSHOT.md.
25. Why are my texts blocked (30034), and what do 10DLC and toll-free verification take? MESSAGING-COMPLIANCE.md sections 1 to 3 and 6.

Also useful: what does one call cost (PRICING-SNAPSHOT.md sections 2 and 3); what is the Dev Phone's pitfall (DEV-PHONE-AND-CLI.md section 3); how do you stop SMS pumping (MESSAGING-COMPLIANCE.md section 9).
