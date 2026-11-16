# Twilio CLI, Dev Phone, tunnels and debugging

Checked 2026-11-14. CLI facts marked "local" were read from `--help` output of twilio-cli 7.3.0 on this machine; they did not touch the Twilio account.

## Say it in 30 seconds

The Twilio CLI is the command-line client. `twilio login` takes your Account SID and Auth Token once, creates an API key and stores that key as a profile, not the token. The Dev Phone is a browser phone and SMS client that provisions a few helper resources on your account, and it overwrites the webhooks of the number it uses, so give it its own number and never a production line. Webhooks to a laptop need a public tunnel. When something fails, look at the Debugger for the error, the call's Request Inspector for what Twilio sent and got back, and Voice Insights for call events and quality.

## 1. Install and login

Source: https://www.twilio.com/docs/twilio-cli/quickstart (2026-11-14).
- macOS: `brew tap twilio/brew && brew install twilio`. npm (`npm install -g twilio-cli`) works but the page advises against it because it does not auto-update and uses the system Node.
- `twilio login`: enter Account SID and Auth Token. The CLI creates an API key, stores it securely, and saves your settings locally as a profile (quickstart). The profiles page adds that the Auth Token "is used once and is not stored locally", and that login does not make the new profile active (https://www.twilio.com/docs/twilio-cli/general-usage/profiles). Where the key file lives: UNVERIFIED (the docs name "a configuration file" without a path).
- Measured: lab profile `jonnyserver` holds the server API key. CLI 2.35 crashed on start on this machine (a macos-release TypeError); upgrading to 7.3.0 fixed it. A profile made by the old CLI (`Jon_Test`) was unreadable by 7.x; re-running `twilio login` fixed it.

## 2. Profiles

Source: profiles page above.
- `twilio profiles:list` shows local profiles and which is active.
- `twilio profiles:use PROFILE_ID` sets the active profile.
- `-p PROFILE_ID` on any command uses a profile for that command only, for example `twilio phone-numbers:list -p dev`.
- `twilio profiles:remove PROFILE_ID` deletes one.
- Credential precedence: the `-p` profile, then environment variables, then the active profile.
- Subaccounts need a Main API key (https://www.twilio.com/docs/twilio-cli/general-usage/subaccounts, via search).

## 3. Dev Phone

Source: https://www.twilio.com/docs/labs/dev-phone (2026-11-14) plus local help.

- Install and start: `twilio plugins:install @twilio-labs/plugin-dev-phone`, then `twilio dev-phone`. Needs a spare Twilio number; trial accounts must upgrade first. Measured: plugin version 1.0.0-beta.6.
- What it provisions (from the startup output on the docs page): a Conversations conversation inside a service, a Sync service and list for call history, a Serverless Functions service that handles incoming calls and SMS, and a TwiML App that allows browser calls. It uses your profile's API key. Measured: the browser client identity looked like `dev-phone-6007` and changes if the Dev Phone is restarted with `--clear`.
- Cleanup: Ctrl+C stops it and "the Twilio Dev Phone will delete the resources from your account"; if teardown fails the plugin removes the old resources the next time you run it. `--clear` (local help) removes all dev-phone resources before starting.
- Local flags (twilio-cli 7.3.0 help): `-f, --force` overwrite the phone number configuration, `--phone-number` associate a number from the active profile, `--headless`, `--port`, `-p` profile, `--clear`.

### The port

The docs page says the web server listens on port 3001 and opens `http://localhost:3001/`. On this machine it runs on 1337. The `--port` flag sets it. To tell which port yours is on: read the startup line it prints, or run `lsof -iTCP -sTCP:LISTEN -P | grep node` and look for the node process. Measured 2026-11-14: a node process was listening on `*:1337`.

### The pitfall: it overwrites the number's webhooks

"Using the Dev Phone overwrites a phone number's webhooks." On a production number, "your customers' communications will appear in the Dev Phone tab in your browser." Rules: never attach it to a production number, give it a dedicated number (lab: Dev Phone is +19495416116, the main line is separate), and point the number back when finished. A `point_number`-style script that sets the main line URL and fallback is the safe way to switch targets.

Related measured behavior: test calls placed from the Dev Phone number to staff reached `busy` because the staff client was the Dev Phone itself (self-call).

## 4. Buying a number by CLI (local help, twilio-cli 7.3.0)

- Search: `twilio api:core:available-phone-numbers:local:list --country-code US --area-code 949` (flags include `--contains`).
- Buy: `twilio api:core:incoming-phone-numbers:local:create --phone-number +1XXXXXXXXXX [--sms-url ...] [--voice-url ...] [--voice-fallback-url ...] [--status-callback ...]`. There is no `phone-numbers:buy:local` command in this version (it returned "Command not found"); the quickstart page does not show a buy command, so the exact command above is from local help, not from the docs.
- Price (https://www.twilio.com/en-us/voice/pricing/us): local number $1.15 per month, toll-free $2.15 per month. Measured: the lab bought the main line and the Dev Phone number at $1.15 per month each. A trial account allows one number.
- Buying is a billable account change: ask before doing it.

## 5. Tunnels: ngrok versus Cloudflare quick tunnel

Evidence from the lab ledger (2026-11-14):

| | ngrok | Cloudflare quick tunnel |
|---|---|---|
| URL stability | A free static domain is possible, but the lab ngrok account had none, so URLs were random | New `trycloudflare.com` hostname every run |
| Needs after restart | None with a static domain | Re-point the number, recreate the Event Streams sink, rewrite the public base URL, wait; hostnames took about 40 s to resolve after the tunnel said ready |
| Signature checks | Stable URL keeps validation simple | The #1 real failure: server validating against the previous URL (fixed by tunnel first, write `.env`, then start server) |
| Streaming | Not tested | Withheld Server-Sent Events bodies (headers arrived, body blocked 20 s+), so the live feed uses 1 s polling |
| Proxy behavior | n/a | A hung origin returned a fast 502, so failover took about 7 s instead of 15 s |
| Other | The `ngrok` on PATH was a broken Python shim; the real binary is `/usr/local/bin/ngrok` | Zero account needed; default for quick demos |

TAC's docs assume a stable domain (`TWILIO_VOICE_PUBLIC_DOMAIN`, written for ngrok). For the interview a stable domain is the lower-risk choice; the quick tunnel is fine for an unattended demo if the start script handles the sequence.

## 6. Pointing webhooks

- Console: Phone Numbers, the number, Voice Configuration: "A call comes in" (primary) and "Primary handler fails" (fallback); Messaging Configuration has the same pair (https://www.twilio.com/docs/usage/security/availability-reliability).
- CLI (local help): `twilio phone-numbers:update +1XXXXXXXXXX --voice-url URL --voice-fallback-url URL --sms-url URL`; also `--voice-method`, `--sms-fallback-url`.
- REST: update the IncomingPhoneNumber resource with `VoiceUrl`, `VoiceFallbackUrl`, `StatusCallback`, `SmsUrl` and so on. TwiML Apps and the Calls API take `Url` and `FallbackUrl`.
- Connection overrides go in the URL fragment (WEBHOOKS.md section 5).
- Measured: `point_number.py [studio|raw|ai]` switches which implementation answers the main line, setting voice URL, fallback URL (the Twilio Function) and status callback.

## 7. Two-way SMS debugging

1. Inbound not arriving: check the number's Messaging Configuration URL, then the Debugger for 11200-style errors.
2. Outbound stuck or failed: fetch the Message resource, read `status` and `error_code`: 30034 unregistered 10DLC, 21610 recipient opted out, 30038 inbound failure (seen on Verify SMS to a Twilio number).
3. Twilio-number-to-Twilio-number SMS creates two Message records (outbound and inbound); both match a capture rule, so an agent can receive the inbound twice (measured).
4. Status callbacks arrive asynchronously: queued, sent, delivered or undelivered or failed. Measured: sent to delivered about 3.6 s between Twilio numbers.
5. Replies that include STOP get an automatic reply and a block (MESSAGING-COMPLIANCE.md).

## 8. Debugger, Request Inspector and Voice Insights

- Debugger: lists errors Twilio finds when it sends a webhook; Monitor alerts and alarms can notify you (https://www.twilio.com/docs/usage/webhooks/webhooks-faq). CLI: `twilio debugger:logs:list` shows account log events (local help).
- Request Inspector on a call: exact request and your response, logs kept 30 days (same page). Retried voice webhooks do not appear as separate requests (connection overrides page).
- Voice Insights (https://www.twilio.com/docs/voice/voice-insights): Call Summary (metadata, connection parameters, quality), Call Events, Call Metrics; data for calls in the last 30 days; Console path Monitor, Insights, Voice. Advanced Features (time-series data) cost extra: $0.0024 per minute on the voice pricing page.
- Fallback Function logs: Twilio passes `ErrorCode` and `ErrorUrl` to the fallback, so the fallback can log which URL failed (measured).
- Error 32015 in a call log was our own `time_limit=60` ghost-call cap ending the call.

## Likely follow-up questions at principal level

**Why use an API key rather than the Auth Token in the CLI?**
Revocable, scoped, per-user, and the Auth Token stays out of the machine. Only Main keys or the token can manage accounts, subaccounts and keys.

**What breaks if a team shares one Dev Phone number?**
Last writer wins on the number's webhooks, and Dev Phone cleanup on exit deletes its helper resources. Give each developer a number or subaccount.

**How would you debug "the webhook never arrived"?**
Check the number's URL and the tunnel first, then the Debugger and Request Inspector to see whether Twilio sent a request and what it got back, then signature rejections on your side (403), then connection overrides.

**How do you make local development safe for a regulated customer?**
Synthetic data only, a dedicated subaccount and number, a Restricted or Standard API key, no production numbers on the Dev Phone, and a tunnel with a fixed hostname.

## Sources (checked 2026-11-14)

- https://www.twilio.com/docs/twilio-cli/quickstart
- https://www.twilio.com/docs/twilio-cli/general-usage/profiles
- https://www.twilio.com/docs/labs/dev-phone
- https://www.twilio.com/docs/usage/security/availability-reliability
- https://www.twilio.com/docs/usage/webhooks/webhooks-faq and /webhooks-connection-overrides
- https://www.twilio.com/docs/voice/voice-insights
- https://www.twilio.com/en-us/voice/pricing/us
- twilio-cli 7.3.0 `--help` output on this machine (local)
- Lab ledger and live runs, 2026-11-14.
