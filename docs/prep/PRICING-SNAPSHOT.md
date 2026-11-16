# Pricing snapshot and cost per call

All prices are US list prices read from Twilio pricing pages on 2026-11-14. The pages say "Pricing current as of October 2026". Taxes, volume discounts and committed-use pricing are excluded.

## Say it in 30 seconds

A classic router call costs about 2 cents: a minute of voice, one Studio execution, one Function call and one SMS. An AI receptionist call of 2.5 minutes costs about 29 cents before LLM tokens as this demo is configured (Memory recalled once per conversation), or about 35 cents if Memory is recalled on every turn. 17.5 of those cents are ConversationRelay, and one Verify check is the next biggest line. Add LLM tokens with the formula at the end.

## 1. Unit prices

| Item | Price | Source | Checked |
|---|---|---|---|
| Voice inbound, local number (US) | $0.0085 per minute | https://www.twilio.com/en-us/voice/pricing/us | 2026-11-14 |
| Voice outbound, local (US and Canada) | $0.0140 per minute | same | 2026-11-14 |
| Voice inbound, toll-free | $0.0220 per minute | same | 2026-11-14 |
| Voice outbound, toll-free | $0.0140 per minute | same | 2026-11-14 |
| Browser or app Voice SDK client (make and receive) | $0.0040 per minute | same | 2026-11-14 |
| SIP interface (make and receive) | $0.0040 per minute; call refer $0.10 per refer | same | 2026-11-14 |
| BYOC trunking | $0.0040 per minute | same | 2026-11-14 |
| Application connect | outbound free, inbound $0.0025 per minute | same | 2026-11-14 |
| Local phone number | $1.15 per month | same | 2026-11-14 |
| Toll-free phone number | $2.15 per month | same | 2026-11-14 |
| Call recording | $0.0025 per minute | same | 2026-11-14 |
| Recording storage | $0.0005 per minute per month | same | 2026-11-14 |
| Transcription | $0.0500 per minute | same | 2026-11-14 |
| Answering machine detection | $0.0075 per call | same | 2026-11-14 |
| Voice Insights advanced features | $0.0024 per minute | same | 2026-11-14 |
| Media Streams and SIPREC | $0.0044 per minute each | same | 2026-11-14 |
| Text to speech premium (per 100 characters) | Standard $0.0008, Neural $0.0032, Generative $0.0130 | same | 2026-11-14 |
| SMS or MMS segment, long code, outbound | SMS $0.0083, MMS $0.022 | https://www.twilio.com/en-us/sms/pricing/us | 2026-11-14 |
| SMS segment inbound, long code | $0.0083 (MMS $0.0165) | same | 2026-11-14 |
| Toll-free and short code SMS | $0.0083 per segment in and out | same | 2026-11-14 |
| Carrier fee, long code outbound SMS | AT&T $0.0035, T-Mobile $0.0045, Verizon $0.005, US Cellular $0.005, other $0.0042 | same | 2026-11-14 |
| Carrier fee, long code inbound SMS | AT&T $0.0035, T-Mobile $0.0025, US Cellular $0.0025; Verizon and other not listed | same | 2026-11-14 |
| Failed message processing fee | $0.001 per message that ends Failed | same | 2026-11-14 |
| A2P 10DLC brand registration | $4.50 one time; Standard brand vetting $41.50 | https://www.twilio.com/docs/trust-hub/registrations/a2p-10dlc-brand | 2026-11-14 |
| A2P 10DLC campaign fees | UNVERIFIED (search result: $15 vetting, about $1.50 to $10 per month by type; Support page returned 403) | n/a | 2026-11-14 |
| ConversationRelay | $0.07 per minute, voice billed separately | https://www.twilio.com/en-us/products/conversational-ai/pricing | 2026-11-14 |
| Conversation Orchestrator | $0.0002 per 1K characters ingested; channel costs separate | same | 2026-11-14 |
| Memory, daily utilized profile | $0.005 per profile per day | same | 2026-11-14 |
| Memory, profile operations | first 100K per month free, then $0.08 per 1K | same | 2026-11-14 |
| Memory, generation | $0.0028 per 1K characters (input plus output) | same | 2026-11-14 |
| Memory, recall | $0.007 per recall | same | 2026-11-14 |
| Twilio Agent Connect | Not listed on the pricing page | same | 2026-11-14 |
| Verify, per successful verification | $0.05 plus channel fees | https://www.twilio.com/en-us/verify/pricing | 2026-11-14 |
| Verify SMS channel fee (US) | $0.0083 per SMS, charged on every attempt | same | 2026-11-14 |
| Verify WhatsApp | $0.0034 (table) or $0.0147 (FAQ); page conflicts, UNVERIFIED | same | 2026-11-14 |
| Verify Fraud Guard and rate limiting | included in base fee | same | 2026-11-14 |
| Studio | starts at $0.0025 per flow execution; free tier UNVERIFIED (search result said 1,000 per month, Support page returned 403) | https://www.twilio.com/en-us/pricing | 2026-11-14 |
| Functions | $0.0001 per invocation, first 10,000 per month free | https://www.twilio.com/en-us/serverless/pricing | 2026-11-14 |
| Assets | first 10,000 requests free, then $0.0001 per request | same | 2026-11-14 |
| Event Streams | no separate charge found; UNVERIFIED (search result only, no pricing page fetched) | n/a | 2026-11-14 |
| Flex | 5,000 hours free, then $1 per active user hour or $150 per named user per month | https://www.twilio.com/en-us/pricing | 2026-11-14 |
| TaskRouter | first 100 tasks per month free, then $0.06 per task | same | 2026-11-14 |
| Conversations API (classic) | starts at $0.05 per active user per month | same | 2026-11-14 |

Rounding: voice is quoted per minute. Whether Twilio bills voice per second or rounds up to whole minutes is UNVERIFIED (the pricing page gives only a per-minute rate). The estimates below show both.

## 2. Path 1: classic router call (standard tier)

Assumptions: inbound call to a local number, 40 s total on the line (greeting, 4 digit account number, lookup, goodbye); one Studio flow execution; one Function invocation for the CRM lookup (list price shown, though the first 10,000 per month are free); one outbound SMS with the self-service link, one segment; carrier fee set to the highest long-code figure, $0.005, to be conservative. No recording. Event Streams not charged.

| Line | Arithmetic | Cost |
|---|---|---|
| Voice, pro-rated | 40/60 x $0.0085 | $0.005667 |
| Voice, rounded up to 1 minute (alternative) | 1 x $0.0085 | $0.0085 |
| Studio execution | 1 x $0.0025 | $0.0025 |
| Function invocation | 1 x $0.0001 | $0.0001 |
| SMS segment | 1 x $0.0083 | $0.0083 |
| Carrier fee | 1 x $0.005 | $0.005 |

Total with pro-rated voice: 0.005667 + 0.0025 + 0.0001 + 0.0083 + 0.005 = $0.021567, about 2.2 cents.
Total with voice rounded up: 0.0085 + 0.0025 + 0.0001 + 0.0083 + 0.005 = $0.0244, about 2.4 cents.
With the lowest carrier fee ($0.0035), subtract $0.0015.

Raw-code version (no Studio, own server): remove the Studio and Function lines, giving $0.01897 (pro-rated, 0.005667 + 0.0083 + 0.005).

Measured, same day: CRM lookup 11 ms in the raw-code router; SMS sent to delivered about 3.6 s.

## 3. Path 2: AI receptionist call

Assumptions:
- Inbound local call of 2.5 minutes through ConversationRelay.
- Transcript about 2,000 characters (2.5 minutes at roughly 130 spoken words per minute is about 325 words, around 1,950 characters with spaces; my estimate, not a Twilio figure), plus the confirmation SMS (150 characters) and a follow-up text (200 characters): 2,350 characters ingested.
- Memory generation: input 2,350 characters plus about 800 characters of output observations and summary: 3,150 characters.
- One memory profile used that day. Profile operations stay inside the first 100K free per month.
- Memory recall: how often depends on TAC's `memory_mode` (installed TAC 2.5.0 source: `never` is the default, `once` recalls at the start of a conversation, `always` recalls on every turn). This build uses `once`; measured on 2026-11-14: 11 recalls across 11 sessions. Two cases: 1 recall (`once`), or 10 recalls for a 10 turn call (`always`).
- One Verify SMS verification that succeeds on the first code.
- One confirmation SMS, one segment, carrier fee $0.005.
- LLM tokens excluded. Studio, Functions: none on this path.

| Line | Arithmetic | Cost |
|---|---|---|
| Voice inbound | 2.5 x $0.0085 | $0.02125 |
| ConversationRelay | 2.5 x $0.07 | $0.175 |
| Orchestrator ingestion | 2.35 x $0.0002 | $0.00047 |
| Memory daily utilized profile | 1 x $0.005 | $0.005 |
| Memory generation | 3.15 x $0.0028 | $0.00882 |
| Memory recall, 10 turns | 10 x $0.007 | $0.07 |
| Memory recall, 1 recall (alternative) | 1 x $0.007 | $0.007 |
| Verify fee | 1 x $0.05 | $0.05 |
| Verify SMS channel fee | 1 x $0.0083 | $0.0083 |
| Confirmation SMS segment | 1 x $0.0083 | $0.0083 |
| Carrier fee on confirmation SMS | 1 x $0.005 | $0.005 |

Total with 10 recalls: 0.02125 + 0.175 + 0.00047 + 0.005 + 0.00882 + 0.07 + 0.05 + 0.0083 + 0.0083 + 0.005 = $0.35214, about 35 cents.
Total with 1 recall: 0.35214 - 0.07 + 0.007 = $0.28914, about 29 cents.
Verify carrier fees: UNVERIFIED whether they add to the Verify SMS fee (not stated on the Verify pricing page); adding $0.005 would give $0.357 and $0.294.
Orchestrator rounding: partial 1K units round up at the end of the billing cycle, so many short calls cost slightly more than the linear figure.
Relay-only mode (no Orchestrator or Memory): 0.02125 + 0.175 + 0.0083 + 0.005 (confirmation SMS) = $0.20955, plus Verify if used.

Comparison: Path 2 is about 16 times Path 1 (0.352 / 0.0216 = 16.3). ConversationRelay alone is 50 percent of Path 2 (0.175 / 0.352 = 0.497).

## 4. Adding LLM tokens

LLM cost per call = sum over turns of (input tokens x input price + output tokens x output price), plus cached-input and tool-call tokens if used. Input tokens grow each turn because history is resent, so for N turns with a system prompt of S tokens and average turn of T tokens, input is about N x S + T x N(N+1)/2 in total. Use the provider's current price page for the per-million-token prices; I did not fetch an LLM price list here, so no LLM price is stated. Example shape only: if total input is I tokens, output O tokens, input price a per million and output price b per million, LLM cost = I x a / 1,000,000 + O x b / 1,000,000. Add it to the totals above.

## Likely follow-up questions at principal level

**Where does the money go in an AI call?**
Half or more is ConversationRelay at $0.07 per minute. Memory recall is next only if TAC is set to recall every turn (`memory_mode="always"`); this demo recalls once per conversation. Verify costs $0.0583 per success, more than an entire classic call. LLM tokens come on top.

**How would you cut the cost?**
Relay-only for calls that do not need memory, one recall per conversation (`memory_mode="once"`, as this demo does) instead of per turn, skip Verify when caller ID plus a knowledge factor is enough, shorter calls through better intent handling, or Media Streams with your own STT and TTS at high volume (MEDIA-STREAMS-VS-CONVERSATIONRELAY.md).

**What does a customer forget to budget?**
Phone numbers ($1.15 per month each), 10DLC registration and monthly campaign fees, carrier fees on every SMS, failed-message fees, Voice Insights advanced features, recording storage, and LLM tokens.

**Is the pay-per-successful-verification claim true?**
Only for the $0.05 fee. SMS and voice attempts are charged on every send.

**How reliable are these numbers?**
They are list prices from Twilio's pages on 2026-11-14. Re-check before quoting to a customer, and ask about volume discounts.

## Sources (all read 2026-11-14)

- https://www.twilio.com/en-us/voice/pricing/us
- https://www.twilio.com/en-us/sms/pricing/us
- https://www.twilio.com/en-us/products/conversational-ai/pricing
- https://www.twilio.com/en-us/verify/pricing
- https://www.twilio.com/en-us/pricing
- https://www.twilio.com/en-us/serverless/pricing
- https://www.twilio.com/docs/trust-hub/registrations/a2p-10dlc-brand
- https://www.twilio.com/docs/conversations/orchestrator/concepts/billing
