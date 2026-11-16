# Twilio Verify versus a custom one-time-passcode build

Checked 2026-11-14. US prices, "current as of October 2026" on https://www.twilio.com/en-us/verify/pricing.

## Say it in 30 seconds

Verify is Twilio's managed OTP service. You call two endpoints (start a verification, check a code). Twilio generates and stores the code, picks sender numbers, applies Fraud Guard against SMS pumping, rate limits, expiry and attempt caps. Pricing is a $0.05 fee per successful verification plus channel fees, and the nuance matters: SMS and voice attempts are always charged their channel fee, whether or not the code was delivered or used. Twilio's docs say Verify does not require your own A2P 10DLC registration. A custom OTP on Programmable Messaging means you build and run all of that, and you need 10DLC or toll-free registration.

## 1. The three comparison rows

### Fraud and toll fraud prevention

| | Verify | Custom OTP on Programmable Messaging |
|---|---|---|
| SMS pumping | Fraud Guard, set per Verify Service in the SMS tab. The Verify docs describe levels Basic, Standard, Max with stated false-positive rates under 0.1%, 1%, 2% (search result of https://www.twilio.com/en-us/blog/developers/best-practices/sms-pumping-protection-options, not a primary doc: UNVERIFIED). Included in the base fee (pricing page) | You must build detection yourself. Programmable Messaging has an SMS Pumping Protection setting that "will block the transmission of suspicious and likely fraudulent SMS messages" (https://www.twilio.com/docs/messaging/guides/preventing-messaging-fraud); how to enable it and its price are not on that page: UNVERIFIED |
| Rate limits | Default: after 5 verification attempts to the same phone number or email within 10 minutes the API returns 429 (Verify FAQ and testing blog, search result). You can add Service Rate Limits with buckets (`Max`, `Interval` in seconds), pass keys such as IP in the `RateLimits` parameter; exceeding returns 429 and error 60203, no message sent | Yours to design: per number, per IP, per device, exponential delays between retries |
| Geo permissions | Verify Geographic Permissions: disable countries you do not serve | Messaging geo permissions plus your own allowlist from Lookup |
| Per-request override | `RiskCheck` (`enable` default, `disable`) overrides Fraud Guard and geo permissions for one SMS verification | n/a |
| Other advice | Carrier lookup to text mobiles only, usage triggers, monitor conversion, CAPTCHA, VPN detection (https://www.twilio.com/docs/verify/preventing-toll-fraud) | Same advice, all yours to implement |

Marketing language: Twilio's product page says "Fraud Guard offers 100% protection against SMS pumping fraud." Treat as marketing; the same page conflicts with itself on savings figures ($82 million versus $103M) and the fraud guide says no provider-side solution is fully effective.

### Delivery optimization

- Verify claims: premium telephony routes; Verify "procures and manages short codes, long codes, toll free, and global alpha-sender IDs"; carrier-approved templates translated across 42 languages; "94%+ global delivery rate across 180+ countries"; "turnkey multi-channel fallback" (https://www.twilio.com/en-us/user-authentication-identity/verify, 2026-11-14). These are vendor claims, not measured by us.
- Channels: SMS, voice (`call`), WhatsApp, email, Silent Network Auth, push, TOTP, passkeys. Create-time channel values: `email`, `sms`, `whatsapp`, `call`, `sna`, or `auto` (https://www.twilio.com/docs/verify/api/verification). Twilio "does not accept a `Channel` value of `voice`"; use `call`. How automatic channel selection (`auto`) orders its fallbacks: UNVERIFIED (the dedicated doc URL returned 404; the product page does not describe it).
- Pre-registered senders: the product page says Verify manages the senders but "does not mention pre-registration", so I cannot confirm sender pre-registration terms. UNVERIFIED.
- Do you need your own A2P 10DLC registration for Verify? No, per Twilio's A2P overview: "you can use Twilio Verify rather than registering for A2P 10DLC" if the 10DLC numbers are only for user verification texts (https://www.twilio.com/docs/messaging/compliance/a2p-10dlc). The error 30034 page also lists Verify as an option when you need to send before 10DLC registration completes (https://www.twilio.com/docs/api/errors/30034). The A2P quickstart guidance that Verify "does not require A2P registration or sender provisioning" came from a search summary (UNVERIFIED as a direct quote). If you send OTPs through your own Messaging Service and numbers, registration is required.

### Pricing model

From https://www.twilio.com/en-us/verify/pricing (2026-11-14):

| Item | Price |
|---|---|
| Base fee | $0.05 per successful verification, plus channel fees |
| SMS (US) | $0.0083 per SMS |
| WhatsApp (US) | $0.0034 per authentication template message in the table; the FAQ lists $0.0147 (page conflicts: UNVERIFIED which is right) |
| Voice | Base fee plus Twilio voice rates (linked) |
| Email | Base fee only on the page |
| Push | Included in base fee; charged when a request is approved or denied |
| TOTP | Included in base fee; charged when a request is approved |
| Silent Network Auth | Base fee plus a per-country channel fee (figures not on this page) |
| Passkeys | "Pilot program" per the FAQ; not priced |
| Volume | Custom pricing, typically evaluated at 100,000+ verifications per month |
| Fraud Guard and rate limiting | Included in the base fee |

The charging nuance, exactly as the page states it:
- The $0.05 fee applies when "the user enters the correct code and that code is approved by the Verify API." You are not charged the $0.05 for failed, expired, incorrect or uncompleted verifications. For custom passcodes, the fee applies per created verification attempt.
- SMS and voice attempts are always charged their channel fee and are not subject to delivery. WhatsApp is billed only when delivery is confirmed. Silent Network Auth is not billed if the flow cannot complete with the carrier.
- Undelivered or uncompleted SMS or WhatsApp attempts can still incur channel charges.

So "you pay only on success" is wrong for SMS. Correct statement: the Verify fee is paid on success; the SMS fee is paid on every send. Cost of a successful US SMS verification: $0.05 + $0.0083 = $0.0583. A user who requests three codes and finally succeeds costs $0.05 + 3 x $0.0083 = $0.0749. A user who never completes costs $0.0083 per code sent. Carrier fees: the SMS pricing page lists carrier fees on US long-code and toll-free messages (for example $0.0035 to $0.005 per outbound message), and whether Verify adds them on top of the $0.0083 is UNVERIFIED (not stated on the Verify pricing page). See PRICING-SNAPSHOT.md.

Compare custom OTP on Programmable Messaging (US): outbound SMS $0.0083 per segment plus carrier fees $0.0035 to $0.005, plus failed-message processing fee $0.001 per message that ends Failed, plus 10DLC registration and monthly fees (see MESSAGING-COMPLIANCE.md), plus your build and run costs.

## 2. What a custom OTP requires you to build

1. Secure code generation (CSPRNG, 4 to 10 digits), hashed storage, expiry (Verify uses 10 minutes), single use.
2. Attempt limits per code (Verify: 5 checks) and send limits per number (Verify: 5 sends), with lockout and exponential delay.
3. Per-number, per-IP and per-device rate limits, and geo allowlists.
4. SMS pumping detection and blocking.
5. Sender setup: A2P 10DLC brand and campaign (or toll-free verification), opt-out handling, templates.
6. Delivery handling: status callbacks, retry, fallback to voice or email, localized templates, carrier filtering.
7. Audit and analytics: conversion, delivery, cost per verification.
8. Compliance: consent text, data retention.
9. Testing and monitoring of all the above.

## 3. Verify API basics

Sources: https://www.twilio.com/docs/verify/api, /verification, /verification-check, error pages (2026-11-14).

- Verification Service: the set of common configuration (friendly name, code length). One service can send many verifications.
- Start: create a Verification with `To` and `Channel` (required). Optional `CustomCode` (4 to 10 characters), `RateLimits`, `RiskCheck`, `Locale` (derived from the country code, English fallback).
- Check: create a Verification Check with `To` (or `VerificationSid`) and `Code` (4 to 10 characters).
- Verification statuses: `pending`, `approved`, `canceled`, `max_attempts_reached`, `deleted`, `failed`, `expired`. The `valid` boolean is legacy; use `status`.
- Expiry: the check page says expiry happens "after 10 minutes". Twilio deletes the verification after it expires, is approved or reaches the maximum check attempts; a later check returns 404.
- Max attempts: 60202 "Max (5) verification check attempts reached", HTTP 429; wait for the 10 minute expiry before a new verification. 60203 "Max send attempts reached", HTTP 429, when a verification is sent more than five times without completing the check cycle, or when your own rate limit is exceeded. 60200 invalid parameter (400), for example a `To` missing the leading plus or a code outside 4 to 10 digits.
- Measured live 2026-11-14: a wrong code check returned status `pending` with `valid` false (not an error); a verification can be approved through the API with `update(status="approved")`, handy for tests without receiving the SMS.
- Measured live 2026-11-14: Verify SMS sent to a Twilio number (the Dev Phone number) failed with error 30038 on the inbound side, from short code 22395, and the message body is redacted in the Message log. So for a demo, receive the code on a real handset or approve through the API; the Twilio-number-to-Twilio-number path does not prove delivery.
- Verify events run on Event Streams (https://www.twilio.com/docs/verify/verify-events), offered at no additional charge per a search result (UNVERIFIED on a primary page).

One line each, verified today:
- Silent Network Auth: carrier-based verification with no code, priced as base fee plus a per-country channel fee, not billed if the carrier flow cannot complete.
- Passkeys: a listed channel, described on the pricing FAQ as a pilot program, not priced.
- TOTP: authenticator apps (Authy, Google Authenticator), included in the base fee, charged when approved.
- Push and Silent Device Approval: also listed; included in the base fee.

HIPAA: Verify SMS, Verify Voice and Verify Push are on the June 30, 2026 HIPAA Eligible Services list; WhatsApp, email, SNA, TOTP and passkeys are not listed.

## 4. When custom still makes sense

- You need a passcode channel Verify does not support, or must keep codes entirely inside your own system for policy reasons.
- You already run a registered 10DLC or toll-free program with strong in-house fraud controls and very high volume where the $0.05 fee dominates.
- Codes are part of a larger flow you control end to end, for example a one-time link inside an existing authenticated session.
- Data residency or vendor-risk rules forbid a managed service.
- Even then, consider Verify's `CustomCode` option if you want to supply the code but let Twilio handle delivery (fee applies per created verification attempt).

## Likely follow-up questions at principal level

**A customer says Verify is expensive at $0.05. Your answer?**
Compare total cost of ownership: the SMS and carrier fees are the same either way; Verify adds $0.05 per success and removes fraud tooling, 10DLC registration, retries and on-call. SMS pumping can erase the savings in hours. At 100,000 or more verifications a month ask for custom pricing.

**Does Verify remove the need for 10DLC?**
For verification texts sent through Verify, Twilio's docs say you can use Verify rather than register. Any other traffic from your own numbers still needs registration. We saw the 30034 block on our own unregistered traffic.

**How do you protect against SMS pumping if the customer builds their own?**
Geo permissions, Lookup to text mobiles only, per-number and per-IP limits, exponential delays, usage triggers, SMS Pumping Protection, and monitoring conversion rate for sudden drops. Then recommend Verify.

**Why did the Dev Phone test fail?**
Verify SMS to a Twilio number returned 30038 inbound from short code 22395 and redacts the body. It tests nothing about carrier delivery. We approved by API for the demo.

**How do you prove delivery performance to a customer?**
Verify analytics and events, per-country conversion, and a comparison sample on real handsets; do not quote the vendor's 94 percent as a guarantee.

## Sources (checked 2026-11-14)

- https://www.twilio.com/en-us/verify/pricing
- https://www.twilio.com/en-us/user-authentication-identity/verify
- https://www.twilio.com/docs/verify/api, /api/verification, /api/verification-check, /api/programmable-rate-limits, /preventing-toll-fraud
- https://www.twilio.com/docs/api/errors/60202, /60203, /30034
- https://www.twilio.com/docs/messaging/compliance/a2p-10dlc
- https://www.twilio.com/docs/messaging/guides/preventing-messaging-fraud
- https://www.twilio.com/en-us/sms/pricing/us
- HIPAA Eligible Services PDF, June 30, 2026
- Lab measurements, 2026-11-14.
