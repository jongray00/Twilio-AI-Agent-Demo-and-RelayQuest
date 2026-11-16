# Media Streams, ConversationRelay, and speech-to-speech

Checked 2026-11-14. Prices are US, "current as of October 2026" on the pricing pages.

## Say it in 30 seconds

Media Streams gives you the raw call audio over a WebSocket (8 kHz mu-law, base64). You run speech-to-text, the model and text-to-speech yourself, or send the audio to a speech-to-speech model. ConversationRelay does speech-to-text, text-to-speech, turn handling and interruption for you and talks to your server in plain text, so you only own the LLM and tools. Either way Twilio carries the phone call: PSTN connectivity, carrier transcoding and jitter buffering. Choose ConversationRelay by default; choose Media Streams when you need the audio itself or a model that does speech in and speech out.

## 1. Media Streams

Sources: https://www.twilio.com/docs/voice/media-streams, /websocket-messages, https://www.twilio.com/docs/voice/twiml/stream (2026-11-14).

| | `<Connect><Stream>` (bidirectional) | `<Start><Stream>` (unidirectional) |
|---|---|---|
| Audio | Receive caller audio and send audio back | Receive only |
| Tracks | Inbound track only | Inbound, outbound or both |
| Flow | Blocks later TwiML until the WebSocket disconnects | Continues to the next instruction |
| Start | TwiML only (not the Stream REST resource) | TwiML or the Stream REST resource |
| DTMF | Inbound to your server only | Not supported |
| Stop | Close the socket or end the call | `<Stop><Stream>` or the resource |

Limits: up to four unidirectional tracks per call, shared with SIPREC, Real-Time Transcription and Answering Machine Detection (`both_tracks` counts as two). One bidirectional stream per call at a time. One WebSocket per stream. Custom Parameter name plus value under 500 characters. URL must be `wss`, no query string. Regions: Ireland (IE1) and Australia (AU1) supported; default US1.

WebSocket messages:
- Twilio to you: `connected`, `start` (includes `start.mediaFormat`: `audio/x-mulaw`, 8000, 1 channel), `media` (`media.track`, `media.chunk`, `media.timestamp`, base64 `media.payload`), `dtmf`, `mark`, `stop`.
- You to Twilio (bidirectional only): `media`, `mark`, `clear`. Payload must be base64 `audio/x-mulaw` at 8000 Hz with no file-type header bytes; "Any size is allowed."
- 20 ms frames: UNVERIFIED as a Twilio rule. The WebSocket page does not state a frame size or 160-byte chunk; it allows any size. The 20 ms and 160-byte figure is only arithmetic (8000 samples per second, 1 byte each, 160 samples in 20 ms) and common practice.
- Marks: send a `mark` after your `media`; Twilio returns the same mark name when the buffered audio finishes playing (immediately if nothing is buffered).
- Barge-in: when your VAD hears the caller during playback, send `clear`. Twilio empties its buffer, and returns the marks for audio that was dropped, so you know what the caller never heard.
- If your server closes the connection, Twilio requests the `<Connect action>` URL if set, otherwise continues the TwiML.
- Measured live in the Lakeshore demo: the `/twilio/stream/ws` sample counts media frames and reports `mulaw/8000`.

Price: Media Streams and SIPREC $0.0044 per minute each, on top of voice minutes (https://www.twilio.com/en-us/voice/pricing/us).

## 2. ConversationRelay

Sources: https://www.twilio.com/docs/voice/twiml/connect/conversationrelay, /conversationrelay/websocket-messages, /voice-configuration, /turn-detection, https://www.twilio.com/en-us/products/conversational-ai/conversationrelay (2026-11-14).

What Twilio runs: speech-to-text, text-to-speech, interruption handling, turn detection, on Twilio's media edge over PSTN, SIP or WebRTC. You host a `wss://` WebSocket and exchange text. Twilio does not connect to any LLM for you ("Conversation Relay doesn't integrate directly with any LLM providers").

Providers and defaults:
- STT (`transcriptionProvider`): Google or Deepgram. Default Deepgram (Google for accounts that used ConversationRelay before September 12, 2025). Default speech model: Deepgram `nova-3-general` for most languages; Google `telephony`.
- TTS (`ttsProvider`): Google, Amazon, or ElevenLabs. Default ElevenLabs. Default voices per provider: ElevenLabs `UgBBYS2sOqTuMpoF3BR0`, Google `en-US-Chirp3-HD-Aoede`, Amazon `Joanna-Neural`.
- Deepgram Flux: yes, as an option today. The turn-detection page says Flux is selected when `turnDetection` is enabled, `transcriptionProvider` is Deepgram, and `speechModel` is `flux`; Twilio's own Turn Detection is then bypassed and Flux's model is used. `eotThreshold` (0.5 to 0.9, default 0.8) tunes it. The product page also names Deepgram Flux for turn detection.
- Smart Turn Detection: the changelog listing shows "General Availability: Smart Turn Detection for Conversation Relay" dated Nov 13, 2026 (entry page itself returned 404, so details beyond the title are UNVERIFIED). The turn-detection doc: `turnDetection="true"`, `speechTimeout` default 1500 ms (600 to 5000), not PCI compliant or HIPAA eligible, so avoid it in those workflows.
- Languages: `language` default `en-US`, sets STT and TTS. A `<Language>` element can override per language. `multi` gives automatic language detection but needs ElevenLabs TTS and Deepgram STT. The default-voice table has 37 rows (`multi` plus 36 locales over 29 base languages). ElevenLabs v4 is described as supporting "90+ languages", an ElevenLabs capability; the exact ConversationRelay language list: UNVERIFIED beyond the default-voice table.

Key TwiML attributes (defaults): `welcomeGreeting` (none), `welcomeGreetingInterruptible` `any`, `interruptible` `any` (`none`, `dtmf`, `speech`, `any`), `dtmfDetection` false, `partialPrompts` false, `hints`, `intelligenceService`, `debug`, `reportInputDuringAgentSpeech` `none`. `action` belongs to `<Connect>`.

WebSocket messages (https://www.twilio.com/docs/voice/conversationrelay/websocket-messages):
- In: `setup` (sessionId, callSid, from, to, customParameters...), `prompt` (`voicePrompt`, `lang`, `last`), `dtmf` (`digit`), `interrupt` (`utteranceUntilInterrupt`, `durationUntilInterruptMs`), `info`, `error` (`description`).
- Out: `text` (`token`, `last`, optional `lang`, `interruptible`, `preemptible`), `play` (`source`, `loop`), `sendDigits`, `language`, `config`, `hints`, and `end` with optional `handoffData` (use a JSON string).
- Stream tokens as they arrive from the LLM and set `last` true at the end. Invalid messages return 64107 and do not end the session; bad `interruptible` or `preemptible` values return 64101.
- Interruption: on `interrupt` cancel the in-flight LLM stream and note what was actually heard (`utteranceUntilInterrupt`). Measured live: barge-in call CAbe6d0ca8... was cut after "I'm Ava, the scheduling assistant for" and the next turn continued.
- Ending: send `end` with `handoffData`; Twilio then requests the `<Connect action>` URL with the handoff data so you can return TwiML that dials a human. Measured: our own `action_url` route is needed because TAC's default handler returns an empty 200 and the call would hang up.
- Failure: if the socket dies Twilio logs 64105, requests the action URL, and the number's fallback answers if that fails (measured; see WEBHOOKS.md).

Price: $0.07 per minute, voice charged separately (https://www.twilio.com/en-us/products/conversational-ai/pricing and the voice pricing page). Real-Time Transcription is included in that rate when used with Orchestrator handoff; Conversation Intelligence storage of ConversationRelay transcripts is free and you pay for Language Operators (search result of https://www.twilio.com/docs/conversational-intelligence/conversation-relay-integration, not read in full).

HIPAA: Conversation Relay is on the June 30, 2026 HIPAA Eligible Services list (with an asterisk: follow Twilio's HIPAA architecture guide). Turn detection is not.

## 3. Speech-to-speech models over Media Streams

You open a WebSocket from your server to a model that accepts audio and returns audio (for example OpenAI Realtime or an open model), and pass frames between that socket and Twilio's. Twilio's own tutorials show this (search 2026-11-14, pages not read in full): forwarding the model's audio deltas straight into Twilio `media` messages, sending `mark` after, and sending `clear` when the caller starts speaking.
- If the model supports mu-law 8 kHz directly there is no transcoding. If not, you convert (for example PCM16 at 24 kHz to 8 kHz mu-law). Whether a specific model accepts mu-law: UNVERIFIED for OpenAI; I searched Twilio pages only and found no confirmation.
- You lose Twilio-side text, so transcripts, tool calling and guardrails depend on the model vendor's events.
- Voice, HIPAA coverage and price are the model vendor's; Twilio adds Media Streams at $0.0044 per minute plus voice minutes.

## 4. Where latency comes from, and how to measure it honestly

Source: https://www.twilio.com/en-us/blog/developers/best-practices/guide-core-latency-ai-voice-agents (2026-11-14).

| Component | Twilio's stated target | Upper limit |
|---|---|---|
| Speech-to-text | 350 ms | 500 ms |
| LLM time to first token | 375 ms | 750 ms |
| Text-to-speech time to first byte | 100 ms | 250 ms |

- End-of-turn detection is "usually the long pole in the tent": fixed silence thresholds often sit near 500 ms, and smart endpointing can cut the median while adding tail spikes.
- Network: at least ten traversals in a cascaded agent, about 10 ms per service hop.
- Stated benchmarks (Nov 2025 launch, median): mouth-to-ear gap target 1,115 ms, limit 1,400 ms; platform-only gap target 885 ms, limit 1,100 ms. Twilio calls these "starting benchmarks, not best-in-class."
- Twilio's ConversationRelay claim: "<0.5 second median latency, <0.725 second at the 95th percentile", footnoted as internal benchmarks (p50 491 ms, p95 713 ms) "using different models. Results may vary." Do not quote this as end-to-end caller-heard latency.

Honest measurement:
1. Report both definitions: platform (your server) and mouth-to-ear (caller).
2. Your server: time from `prompt` (last true) arrival to first `text` token sent, split into LLM first token and tool time. Measured live in the lab: first token 620 to 1180 ms, 1034 and 1025 ms on call CA12f4985d...; tools about 0 ms local, SMS send 666 ms.
3. Caller side: record the call dual-channel (caller and agent legs separately) and measure the gap between end of caller speech and start of agent speech. That includes endpointing, TTS and network.
4. Report median and p95, not one call, and note the LLM, region and voice used.
5. Watch for a discrete jump near the silence timeout, a sign of endpointing tail latency.

## 5. Cost drivers

| Item | ConversationRelay | Media Streams plus your own pipeline | Speech-to-speech |
|---|---|---|---|
| Twilio | voice minutes + $0.07 per minute | voice minutes + $0.0044 per minute | voice minutes + $0.0044 per minute |
| STT and TTS | included in the $0.07 | separate vendors | in the model price |
| LLM | yours (not included) | yours | the model vendor's audio price |
| Engineering | lowest | highest | medium |

Example: a 2.5 minute call with local inbound voice at $0.0085 per minute plus ConversationRelay at $0.07 per minute is 2.5 x 0.0785 = $0.19625 before the LLM. The same call on Media Streams is 2.5 x (0.0085 + 0.0044) = $0.03225 before STT, TTS and LLM vendor fees, which will usually exceed the $0.0044 difference. See PRICING-SNAPSHOT.md.

## 6. When a customer should still choose Media Streams

- Need raw audio: custom STT or TTS models, voice biometrics, sentiment or acoustic analysis, music, or call forking to analytics (unidirectional).
- A speech-to-speech model where text is not the interface.
- A provider or language ConversationRelay does not offer, or a PCI or HIPAA position where a provider is not covered.
- Sub-turn interactions needing frame-level control.
- Cost at very high volume, where the $0.07 per minute is a large share and the team can run the pipeline.

## 7. The value statement

Twilio abstracts PSTN connectivity, carrier interconnects and transcoding between telephony codecs and the WebSocket audio format, and absorbs jitter and packet-loss handling at the media edge. With ConversationRelay it also abstracts speech recognition, synthesis, barge-in and turn detection, so your team builds the part that is different between customers: the agent logic, tools and data access. The honest caveat: the audio and the text round-trip still cross the internet to your server, so your server location and LLM choice dominate perceived latency.

## Likely follow-up questions at principal level

**Why would a customer pay $0.07 a minute for ConversationRelay?**
It replaces STT, TTS, turn detection, interruption plumbing and media-edge operations. At 10,000 minutes a month it is $700 against the engineering and operations cost of the same pipeline. Break-even shifts toward Media Streams only at high volume with a strong voice team.

**How do you prove the latency?**
Two measurements (server-side first token and caller-side gap from a dual-channel recording), medians and p95, named LLM and voice. Never quote the vendor's median as caller-heard latency.

**Barge-in differs between the two. How?**
ConversationRelay sends `interrupt` with `utteranceUntilInterrupt`; you cancel the stream. Media Streams has no interrupt: you detect speech yourself, send `clear`, and use marks to learn what was played.

**Can you keep PHI out of the LLM?**
Minimum necessary prompts, redact before the model, and use a model provider under its own BAA. ConversationRelay is HIPAA eligible, but your LLM provider is separate.

**How does the choice affect compliance?**
ConversationRelay names Deepgram, Google, Amazon and ElevenLabs as its speech vendors in its AI Nutrition Facts, with base models not trained on customer data per the page. Check provider PCI coverage in Twilio's responsibility matrix (the docs say not all are guaranteed PCI compliant). Turn detection is outside the HIPAA list.

## Sources (checked 2026-11-14)

- https://www.twilio.com/docs/voice/media-streams, /media-streams/websocket-messages, /twiml/stream
- https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
- https://www.twilio.com/docs/voice/conversationrelay (overview and AI Nutrition Facts), /websocket-messages, /voice-configuration, /turn-detection, /onboarding
- https://www.twilio.com/en-us/products/conversational-ai/conversationrelay
- https://www.twilio.com/en-us/blog/developers/best-practices/guide-core-latency-ai-voice-agents
- https://www.twilio.com/en-us/changelog (Nov 13, 2026 listing)
- https://www.twilio.com/en-us/products/conversational-ai/pricing and https://www.twilio.com/en-us/voice/pricing/us
- Lab ledger and live calls, 2026-11-14.
