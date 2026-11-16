# Messaging compliance, registration and fraud

Checked 2026-11-14. US focus.

## Say it in 30 seconds

In the US, application-to-person texts from a regular 10-digit number must be registered under A2P 10DLC (a brand and a campaign). Unregistered traffic is blocked with error 30034. Toll-free numbers need toll-free verification, and short codes are a separate, slower program. STOP, START and HELP are handled by Twilio by default, and your webhook sees an `OptOutType` value. The classic pitfall is assuming a newly bought number can send commercial volume on day one. Our demo avoids the problem by texting Twilio number to Twilio number, and the ledger shows the 30034 evidence for the handset path.

## 1. A2P 10DLC

Sources: https://www.twilio.com/docs/messaging/compliance/a2p-10dlc, https://www.twilio.com/docs/trust-hub/registrations/a2p-10dlc-brand, https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/quickstart (2026-11-14).

- Rule: anyone sending SMS or MMS from an application over a 10DLC number to US recipients must register, including individuals and hobbyists. "Customers who send messages from a Twilio 10DLC number but do not register will receive additional carrier fees."
- Brand: who is sending (Standard and Low-Volume Standard brands need a Tax ID). Campaign: how people opt in, opt out and get help, plus the purpose. Use case types: Standard, Low-Volume Mixed, Special.
- Brand types and daily volume to T-Mobile (approximately three times that across all US carriers):

| Brand | Campaigns | Daily volume to T-Mobile |
|---|---|---|
| Sole Proprietor | One per brand | 1,000 SMS segments or MMS (about 3,000 overall) |
| Low-Volume Standard | Up to five unless there is a business reason | Up to 2,000 (about 6,000); 200,000 for Russell 3000 companies |
| Standard | Up to five unless there is a business reason | 2,000 up to unlimited, depending on Trust Score |

- Trust score to throughput (messages per second): the pages give daily volumes only and do not explain how Trust Score is calculated. UNVERIFIED: per-score messages-per-second figures (looked at the overview and brand pages; a search summary said sole proprietors are capped at 1 message per second, also unconfirmed on a primary page).
- Each Tax ID can register up to five Standard or Low-Volume Standard brands.
- Fees (brand page, 2026-11-14): one-time $4.50 to register a brand with TCR; Standard brand vetting $41.50 one time (so a Standard brand is about $46 in total, matching a search result); brand appeal $11 per request (only for Standard vetting rejections); Authentication Plus $12.50 per request (public, for-profit brands only); political vetting $66 to $96 per year. Campaign fees: UNVERIFIED on a primary page. A search result of the Twilio Support pricing article listed a $15 one-time campaign vetting fee and monthly campaign fees of about $2 (sole proprietor), $10 (standard) and $1.50 (low-volume mixed). The Support article returned 403 to the fetch tool.
- Timelines (quickstart): "TCR typically approves brands within a few minutes", sole proprietors must answer a one-time password within 24 hours; "TCR typically approves campaigns within several days", "up to 5 business days for standard use cases"; contact Support if still in progress after 10 days.
- Steps: paid account (trial accounts cannot register), buy a 10DLC number, create a customer profile, register the brand, register the campaign, then register the number with a Messaging Service (sole proprietors add it as a sender; business applicants add it to the campaign). Registration requires an approved Primary or Secondary Compliance Profile in Trust Hub. The Primary Customer Profile on the lab account is twilio-approved (reported 2026-11-14), which also lifted the voice concurrency cap.

## 2. Unregistered traffic: error 30034

Source: https://www.twilio.com/docs/api/errors/30034 (2026-11-14). Twilio blocks "messages to U.S. numbers when you send from a +1 10DLC number" that is not tied to an approved campaign. Causes: no approved campaign, registration incomplete, number not in the sender pool of the Messaging Service linked to the approved campaign, or more than one 10DLC number on a Sole Proprietor campaign. Fixes: finish brand and campaign, add the number to the sender pool, and, to send before registration completes, use a toll-free number, a short code or Verify. The page does not give the date enforcement began (its only date is a page modified date, 2026-04-21).

Measured in the lab: 30034 alerts on this account at 14:37 to 14:38 UTC on 2026-11-14 (SMS to a real handset from the unregistered 10DLC line). SMS from the main line to the Dev Phone number (Twilio number to Twilio number) was delivered with no 10DLC registration; delivery to real handsets was expected to hit 30034. Verify SMS sent to the Dev Phone number failed with 30038 from short code 22395 (inbound side).

## 3. Toll-free, short codes

- Toll-free verification (https://www.twilio.com/docs/messaging/compliance/toll-free): required to send A2P SMS on these numbers. "Twilio reviews TFV requests within three business days." A rejected request can be edited for seven days. Verified numbers send with "minimal traffic filtering". What exactly happens to unverified traffic (blocked, error code) and fees: UNVERIFIED (the page states neither).
- Short codes: priced separately and appear in the SMS pricing table (SMS $0.0083 per segment, carrier fees $0.0025 to $0.005). Provisioning time, cost per code and carrier approval steps: UNVERIFIED (no short code onboarding page fetched).
- Setting expectations: 10DLC for most US local-number traffic, toll-free for faster setup and national reach, short code for the highest throughput and high-volume programs.

## 4. Opt-out handling: STOP, START, HELP

Source: https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out (2026-11-14).

- Default (long codes): Twilio handles opt-out replies in English. Default opt-out keywords: STOP, UNSUBSCRIBE, END, QUIT, STOPALL, REVOKE, OPTOUT, CANCEL. START and UNSTOP are reserved opt-in keywords, HELP is reserved, STOP cannot be removed.
- Twilio adds the number to a block list. Later messages to that user fail asynchronously with error 21610. On START, Twilio removes the block and sends your confirmation.
- Advanced Opt-Out: disabled by default for a Messaging Service, configured on the service, applies to all senders in the pool (long codes, short codes, toll-free), matches keywords case-insensitively, and replies with your own confirmation messages. Twilio replies automatically, so do not send another reply from your app.
- Webhook parameter: with Advanced Opt-Out, Twilio adds `OptOutType` to the incoming message request, with value `START`, `STOP` or `HELP`.
- On toll-free US numbers only START and UNSTOP fully undo a block, and YES does not re-opt-in a user who unsubscribed.
- Handle in your app: stop sending, update your own consent record on `OptOutType=STOP`, and handle 21610 as an expected failure.

## 5. Consent and TCPA basics (presales level)

This section is general guidance, not from a fetched Twilio page, and is not legal advice.
- Get clear, documented consent before texting; keep the proof (timestamp, wording, source).
- Transactional appointment reminders still need consent that matches how you use the number.
- Honor stop requests promptly and do not message opted-out numbers.
- Campaign registration asks you to describe opt-in, opt-out and help flows, so consent practices are checked at registration.
- Ask the customer's counsel to confirm the program.

## 6. Pitfall: a new number cannot send commercial volume

A freshly bought local number is unregistered. US A2P traffic from it is filtered or blocked until the brand and campaign are approved and the number is in the Messaging Service sender pool. Registration takes days; budget it into the project plan, not into launch week. Trial accounts cannot register at all. Alternatives while waiting: toll-free verification, Verify for OTPs, or a short code.

## 7. Messaging Services and sender pools

- A Messaging Service groups senders (numbers, short codes) and settings such as Advanced Opt-Out. The campaign attaches to a Messaging Service, and each 10DLC number must sit in that service's sender pool, or messages return 30034.
- Sole proprietor campaigns allow one number only.
- Sender pool features on the HIPAA eligible list (Messaging Features): Advanced Opt-out, Fallback to Long Code, Geomatch, Sticky Sender, Message Scheduling, Link Shortening, Compliance Toolkit, Consent Management API.

## 8. Healthcare notes

- Programmable SMS and MMS, Twilio phone numbers (long codes, toll-free, short codes) and Advanced Opt-out are on the June 30, 2026 HIPAA Eligible Services list; a BAA needs Security or Enterprise Edition.
- SMS is not an end-to-end encrypted channel and messages sit on handsets; as a design rule, send minimum necessary content and a link to an authenticated page instead of PHI in the text. This is guidance, not a Twilio statement.
- Our self-service SMS link carries an opaque token and a synthetic banner, not clinical details.
- Message bodies of Verify SMS are redacted in the message log (measured).

## 9. Toll fraud and SMS pumping mitigation

- Voice geo permissions: low-risk ranges are on by default and high-risk ranges off, with a recommendation to turn on only countries you call; blocked calls log 21215 (API), 13227 (Dial), 32205 (SIP trunking); subaccounts inherit parent permissions (search summary of https://www.twilio.com/docs/sip-trunking/voice-dialing-geographic-permissions, UNVERIFIED as a direct read).
- Messaging: disable countries you do not serve (SMS Geo Permissions), build allow or block lists from Lookup country codes, set looser limits for expected markets, enable SMS Pumping Protection, rate limit "1 message per X seconds to the same mobile number range or prefix", exponential delays on retries (https://www.twilio.com/docs/messaging/guides/preventing-messaging-fraud).
- Verify: Fraud Guard, service rate limits, `RiskCheck`, geo permissions (VERIFY-VS-CUSTOM-OTP.md).
- Usage triggers: recommended in the Verify fraud guide ("setting usage triggers"); setup details UNVERIFIED (not on the pages read).

## 10. How the demo handles it

- The patient's phone in the demo is the Dev Phone number, a Twilio number, so SMS goes Twilio number to Twilio number and delivers with no 10DLC registration (measured: sent to delivered in about 3.6 s on the standard-tier router call CAb50da5a6...).
- The ledger evidence for the real-handset case is the 30034 alerts above. In an interview: "unregistered 10DLC traffic is blocked on purpose; the fix is brand and campaign, which take days, or toll-free verification".
- Outgoing messages show up in the console as `sms.sent` and `sms.status` events.

## Likely follow-up questions at principal level

**A customer wants to text appointment reminders next week. What do you say?**
If they send from local numbers, registration will not be done in a week; start brand and campaign today, plan for several days, and meanwhile consider toll-free verification (three business day review) or a short code. Do not launch on an unregistered number.

**10DLC, toll-free or short code?**
10DLC for local-looking numbers and moderate volume; toll-free for quick national coverage with verification; short code for very high volume or marketing. Match to volume, brand trust score and time to market.

**How do you handle opt-outs in a multi-tenant platform?**
Messaging Service per tenant with Advanced Opt-Out, store consent in your own system keyed by `OptOutType`, and treat 21610 as expected.

**What changes with a higher trust score?**
Higher daily volume to carriers (Standard brands go from 2,000 up to unlimited segments per day to T-Mobile). The messages-per-second mapping is not in the pages I read.

**How would you stop SMS pumping on a custom flow?**
Geo permissions, mobile-only via Lookup, per-number and per-IP rate limits, SMS Pumping Protection, conversion monitoring, usage triggers, then move OTPs to Verify.

## Sources (checked 2026-11-14)

- https://www.twilio.com/docs/messaging/compliance/a2p-10dlc and /quickstart
- https://www.twilio.com/docs/trust-hub/registrations/a2p-10dlc-brand
- https://www.twilio.com/docs/api/errors/30034
- https://www.twilio.com/docs/messaging/compliance/toll-free
- https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out
- https://www.twilio.com/docs/messaging/guides/preventing-messaging-fraud
- https://www.twilio.com/docs/verify/preventing-toll-fraud
- https://www.twilio.com/en-us/sms/pricing/us
- HIPAA Eligible Services PDF, June 30, 2026
- Lab ledger and live results, 2026-11-14.
