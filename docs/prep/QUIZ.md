# Quiz debt and checkpoint questions

Rule for this file: questions only. Answer each one out loud or in writing, in your own words, before
opening the doc named under "Check yourself in". Tuesday is unaided, so a question you cannot answer
without notes is a question to drill, not to skip. Record your answer and the date under each one.

Legend: [debt] = skipped in the first build sessions. [guide] = straight from the preparation guide.

## 1.0 Setup and credentials [debt]

1. What does `twilio login` store on your machine, and what does it deliberately not store?
2. An API key and the Auth Token can both authenticate a REST call. Give two reasons a customer's
   production service should use an API key, and name the one job in this demo that still needs the
   Auth Token.
3. Why does the Dev Phone need its own number? What happens to a number's configuration when Dev
   Phone attaches to it, and what is the production pitfall?
4. A customer asks why their Standard API key gets a 401 when listing API keys. What do you tell them?

Check yourself in: `DEV-PHONE-AND-CLI.md`, `SIGNATURE-AND-SECURITY.md`.

## 1.1 Webhook to TwiML loop [debt]

5. Walk through one inbound call to the raw router: who sends what to whom, in order, until the caller
   hears the tier result. How many HTTP requests does Twilio make to your server?
6. Why does `<Say>` sit inside `<Gather>`? What runs after `<Gather>` and when?
7. REST API or TwiML: which one do you use to (a) start an outbound call, (b) decide what an in-progress
   call does next, (c) change a live call from outside its own webhook flow?
8. Explain line by line what `backend/app/twilio/classic.py` returns for a caller who types nothing.

Check yourself in: `WEBHOOKS.md`, `VOICE-ARCHITECTURE.md`.

## 1.2 Signature validation [debt]

9. Without notes, list the inputs to X-Twilio-Signature and the steps to compute it.
10. You saw a correctly signed request rejected with 403. What was wrong, and why is this the most
    common real-world signature failure?
11. How does signing differ for a JSON body (Event Streams) and for a WebSocket handshake?
12. Why do the docs tell you to use the SDK validator instead of writing the HMAC yourself?

Check yourself in: `SIGNATURE-AND-SECURITY.md`.

## 1.3 Studio and Functions [debt]

13. A clinic operations lead wants to change the greeting weekly; engineering owns the patient lookup.
    Which pieces go in Studio, which in a Function, which on the customer's own server, and why?
14. Run Function or Make HTTP Request: give the three reasons the lookup goes through a Function.
15. What is the Run Function timeout, and how did you design the Function so the caller is safe if the
    records system is slow?
16. What do "protected", "public" and "private" mean for a Function or Asset?

Check yourself in: `TOOL-SELECTION.md`.

## 1.4 Status callbacks and the event feed [debt]

17. Which call status events did you receive for an inbound call to the main line, and which ones only
    appear for outbound or `<Dial>` legs?
18. Event Streams deliveries arrived late and out of order. What bug did that cause in the feed, and
    what was the fix?
19. Status callbacks or Event Streams: when would you recommend each to a customer?
20. Why did Server-Sent Events fail through the quick tunnel, and what is the production answer?

Check yourself in: `WEBHOOKS.md`.

## 1.5 Fallback and timeouts [debt]

21. What exactly triggers the fallback URL? Name three different failures you tested and what the
    caller heard in each.
22. "The fallback must not live on the thing that failed." Where does yours live, and what else could
    a customer use?
23. What is the 15 second limit, and what can connection overrides change about it?
24. When the AI server died mid-conversation the caller heard about 15 seconds of silence. Explain why,
    and what you changed.

Check yourself in: `WEBHOOKS.md`, `../FAILURE-DEMO.md`.

## 2.1 and 2.2 ConversationRelay and TAC [debt, the three you named]

25. ConversationRelay versus Media Streams: what does Twilio do for you in each, what do you receive
    over the WebSocket in each, and when would a customer still choose Media Streams?
26. Where does mouth-to-ear delay come from on an AI call? Name each stage, say which ones you can
    measure from your server and which you cannot, and say exactly what your "first token" number
    measures.
27. What does Twilio Agent Connect do for you, and what does it not do?
28. TAC sends something by default that a healthcare customer would want to know about. What, and how
    is it turned off?

Check yourself in: `MEDIA-STREAMS-VS-CONVERSATIONRELAY.md`, `TAC-ORCHESTRATOR-MEMORY.md`.

## 2.3 and 2.4 Tools and barge-in [debt]

29. Why must `book` and `reschedule` be idempotent on a voice agent, and how is the key built?
30. A caller interrupts Ava mid-sentence. What message arrives, what does your code do with the reply in
    flight, and what does the model learn about what the caller heard?
31. "Minimum necessary" in a tool result: give one example from this build.

## 2.5 Handoff [debt]

32. Trace a handoff from the model deciding to transfer to the staff member hearing the summary. Name
    every hop.
33. TAC's own `<Connect action>` handler would have ended the call. Why, and what did you do instead?
34. Where does Flex fit, and what would you change for a customer who already has a third-party
    contact center?

## 2.6 Orchestrator and Memory [debt]

35. What does `GROUP_BY_PROFILE` do, and what did you observe that proves it?
36. Memory said one thing and the records system said another. What did Ava do, and what principle does
    that show?
37. How long after a conversation went quiet did observations appear? Why does that matter for a demo?
38. Can real patient data go through Orchestrator and Memory today? What is your evidence, and what do
    you tell the CIO?

Check yourself in: `TAC-ORCHESTRATOR-MEMORY.md`, `HIPAA-AND-DATA.md`.

## Guide gaps closed in this build [guide]

39. Verify versus a custom one-time code on Programmable Messaging: argue each of the guide's three rows
    (fraud, delivery, pricing), then state the pricing nuance the guide's table leaves out.
40. The Verify SMS to the Dev Phone number failed with 30038. What does that error mean and why is it a
    good story rather than an embarrassment?
41. Explain A2P 10DLC to a customer who bought a number this morning and wants to text 50,000 patients
    tonight. Include what error they would see and their options.
42. STOP and START: who handles them, and what does your application have to do?
43. Name the TwiML verbs from the guide's list and say which ones block.
44. SIP trunking versus a SIP domain versus `<Dial><Client>`: which would you use to reach a VIP desk
    phone, and why?
45. IP Access Control Lists: what do they protect, and what do they not protect?
46. Toll fraud: two controls on the voice side and two on the messaging side.
47. Sketch Capstone B both ways (Media Streams; TAC with ConversationRelay) and say the one sentence of
    value Twilio adds in the Media Streams version.
48. Studio's ConversationRelay widget versus TAC versus hand-written TwiML: who is each one for?

Check yourself in: `VERIFY-VS-CUSTOM-OTP.md`, `MESSAGING-COMPLIANCE.md`, `VOICE-ARCHITECTURE.md`,
`TAC-ORCHESTRATOR-MEMORY.md`.

## Principal-level follow-ups

49. The clinic group takes 3,000 calls a day with a Monday 8 to 10 peak. What breaks first in each path,
    and what would you ask before sizing it?
50. Cost per call for each path: which line items dominate, and what assumption would change your
    recommendation?
51. The CIO asks for one recommendation. What is it, what is the first gate, and what would make you
    change your mind?
52. Which parts of this demo would you refuse to ship to production as they are, and why?
