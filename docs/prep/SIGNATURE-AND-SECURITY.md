# Signatures, credentials and hardening

Checked 2026-11-14. "Measured" means seen in the lab or in the installed twilio 9.13.0 Python SDK source.

## Say it in 30 seconds

Twilio signs every webhook with X-Twilio-Signature: an HMAC-SHA1, keyed with your Auth Token, over the exact URL plus the sorted POST parameters, base64 encoded. You recompute it with the SDK validator and reject mismatches. For REST calls use API keys, not the Auth Token, so a key can be revoked alone. Anything in a browser or phone gets a short-lived Access Token minted on your server. Production adds a secrets manager, rate limits, authenticated dashboards, redaction and retention rules.

## 1. X-Twilio-Signature, step by step

Source: https://www.twilio.com/docs/usage/webhooks/webhooks-security (2026-11-14).

1. Take the full URL Twilio requested, exactly as configured, including scheme, host, path and query string.
2. For a form POST, sort the parameters alphabetically and append name then value for each to the URL string.
3. Compute HMAC-SHA1 with the account Auth Token as the key.
4. Base64 encode the digest and compare with the `X-Twilio-Signature` header.

The docs page says "hashes the signature with the HMAC-SHA1 hashing algorithm using your account auth token as the secret key" and gives an example value, but does not spell out base64. The step is confirmed in the SDK source: `twilio/request_validator.py` lines 100 to 126 sort parameter names, concatenate, `hmac.new(token, s, sha1)`, then `base64.b64encode` (measured, twilio 9.13.0). Compare in constant time (`request_validator.py:20-33`).

Rules from the docs:
- "Don't implement your own signature validation." Use the SDK validator.
- Pass all parameters. "Twilio occasionally adds parameters without advance notice."
- Keep query parameters in the URL; never pass them separately. "If you decode or re-encode the URL, signature validation fails."
- Twilio will not connect to an HTTPS URL with a self-signed certificate.
- Port handling is not in the docs page. The SDK tries the URL with and without the port (`request_validator.py:182-191`, measured).

### JSON bodies and bodySHA256

Twilio sends JSON with `application/json` and appends `bodySHA256` to the URL: the SHA-256 of the raw body. Do not treat JSON properties as form parameters. Call the SDK's body validation with the raw body string; it checks the hash then validates the signature including that query value. Measured: Event Streams deliveries validated with `RequestValidator.validate(url_with_query, raw_body, sig)` on every real delivery.

### WebSocket handshakes

- ConversationRelay onboarding: validate `X-Twilio-Signature` on the WebSocket handshake and reject invalid ones (https://www.twilio.com/docs/voice/conversationrelay/onboarding).
- Media Streams: accept secure WebSockets on port 443 and validate the signature (https://www.twilio.com/docs/voice/media-streams).
- Measured: TAC validated signatures for TwiML, WebSocket and callback through a Cloudflare tunnel, using the Host / X-Forwarded-Host header.

### Newer option: shared-key signing

Twilio documents signing webhooks with a shared key instead of the Auth Token (https://www.twilio.com/docs/usage/webhooks/webhook-shared-keys, found by search 2026-11-14, not read in full). The `X-Twilio-Webhooks-Signature-Settings` header names the key and algorithm (`HMAC_SHA1` or `HMAC_SHA256`); no header means the legacy Auth Token signature. The installed SDK supports it (`request_validator.py:73-90`). UNVERIFIED: how the HMAC_SHA256 input string is built (looked for it in the shared-key page and found no digest detail); test with a real request before relying on it. Why it matters: webhook validation no longer needs the master Auth Token.

### Why tunnels and proxies break it

The URL you reconstruct must equal the URL Twilio called. A tunnel or load balancer changes scheme, host or port, or strips the query string. Fixes: build the URL from a configured public base URL, or trust `X-Forwarded-Proto` and `X-Forwarded-Host` from your own proxy only.

Measured live 2026-11-14 (the number one real failure): `dev.sh` started uvicorn before writing the new tunnel URL to `.env`, so the server validated against the old URL and even correctly signed requests got 403. Fix: tunnel first, write `.env`, then start the server. Also measured: unsigned request 403, signed 200, tampered 403; real calls accepted.

Reference: https://help.twilio.com/ has a proxy-403 article (Support title "Fixing Twilio Request Validation 403 Errors Behind a Proxy"); the page returned 403 to the fetch tool, so its content is UNVERIFIED here.

## 2. Credentials: Account SID + Auth Token versus API keys

Source: https://www.twilio.com/docs/iam/api-keys (2026-11-14).

| Credential | Power | Notes |
|---|---|---|
| Account SID + Auth Token | Everything on the account | One per account (primary plus optional secondary). Needed for webhook signature checks on the default scheme. |
| Main API key | "Equivalent to using your Account SID and Auth Token" | Console only to create |
| Standard API key | All resources except Accounts and Keys | Console or REST. Measured live: gets 401 on Accounts and Keys by design |
| Restricted API key | "Fine-grained access to specific Twilio API resources" | Console or REST (v1 only). Not yet supported for minting Access Tokens (Access Tokens page) |

Recommendations from the docs: API keys are the preferred way to call the REST APIs; make separate keys per purpose and person so one can be revoked alone; use Restricted keys for least privilege; keep keys in environment variables. Client-side SDKs require API keys to create Access Tokens.

`twilio login` uses the Auth Token once, creates an API key, and does not store the token (https://www.twilio.com/docs/twilio-cli/general-usage/profiles, measured too). The page does not say where the key file lives: UNVERIFIED path.

Is the API key secret shown once? The API keys page does not say. UNVERIFIED; common knowledge is yes but not stated on the page fetched.

## 3. Auth Token rotation (primary and secondary)

Sources: https://www.twilio.com/docs/iam/api/secondary_authtoken and the search summary of https://www.twilio.com/docs/iam/api/authtoken (2026-11-14).

- `POST https://accounts.twilio.com/v1/AuthTokens/Secondary` creates a secondary token that works immediately next to the primary. `DELETE` removes it.
- `POST .../v1/AuthTokens/Promote` makes the secondary primary and deletes the old primary. After promotion the old token fails.
- Sequence: create secondary, deploy it to your apps, promote, done. Until promotion keep validating signatures with the primary.
- Each change emails every owner and admin; `SuppressEmailNotification=true` avoids a flood during bulk rotations.
- If a token is hard-coded as a literal in Services or Functions (Classic), the update takes about one minute to propagate and those functions fail with 403 meanwhile.
- Lab action: the Auth Token was pasted into chat on 2026-11-14; rotate it after the interview. API keys keep working; update `.env` for signature checks.

## 4. Subaccounts and scoping

- A compromised subaccount Auth Token or key reaches only that subaccount, not the parent or siblings (Twilio blog via search; page https://www.twilio.com/docs/iam/api/subaccounts not read in full, so UNVERIFIED as a primary-doc quote).
- Creating or listing subaccounts needs a Main API key or the parent Auth Token; the CLI says Main key for subaccounts.
- Pattern for ISVs and regulated customers: one subaccount per tenant or per environment, an API key per service, Restricted keys where possible.

## 5. Short-lived Access Tokens (browser and mobile)

Source: https://www.twilio.com/docs/iam/access-tokens (2026-11-14).

- A JWT (HS256) signed with an API key secret. Header `typ=JWT`, `cty=twilio-fpa;v=1`. Payload carries `iss` (the API key), `sub` (Account SID), `exp`, and `grants`.
- Grants: Voice (`VoiceGrant` with `outgoingApplicationSid`, `incomingAllow`, optional push credential), Conversations (`ChatGrant`), Video (`VideoGrant`), Sync (`SyncGrant`).
- TTL: maximum 24 hours. A default is not stated (samples use 3600). Best practice: the shortest practical lifetime. Our staff softphone token uses 600 s.
- Voice identities: alphanumeric and underscores only. Voice tokens: up to ten concurrent registrations per identity; the 11th evicts the oldest.
- To revoke tokens, delete the signing API key.
- Mint on the server only, behind your own authentication; never ship the API secret to the client.

## 6. SIP authentication

Sources: https://www.twilio.com/docs/sip-trunking and https://www.twilio.com/docs/voice/api/sending-sip (2026-11-14).

- Elastic SIP Trunking termination needs at least an IP ACL or credential list; with both, both are enforced. Twilio "strongly recommends" credentials because IP ACLs alone "do not protect against certain types of attacks". Credentials cause a `407 Proxy Authentication Required` challenge.
- SIP Domains (Programmable Voice): same two mechanisms, ACLs need full IPs (no wildcards); credential list passwords need at least 12 characters with mixed case and a digit.
- Transport: TLS on 5061 is supported on `<Sip>`; Twilio does not support TLS 1.0 or 1.1 for Elastic SIP Trunking (blog snippet, UNVERIFIED on a primary page).

## 7. Function visibility: public, protected, private

Source: https://www.twilio.com/docs/serverless/functions-assets/visibility (2026-11-14).

- Public: reachable by anyone at the URL.
- Protected: every request must carry a valid Twilio signature. Only Twilio webhooks, Studio widgets and your own Services reach it. Measured: unsigned curl got 403 before our code ran.
- Private: library files, not reachable by URL.
- Suffix convention: `names.protected.js`, `Function.private.js`.
- Studio Run Function can only call Public or Protected Functions.
- Environment variables are encrypted and the preferred place for secrets (https://www.twilio.com/docs/serverless/functions-assets/functions/variables).

## 8. Pitfall: hard-coding the Auth Token

It lands in git history, Function source, logs and chat. Rotating then breaks every consumer at once and Functions that hard-coded it fail for about a minute. Use environment variables, a secrets manager, API keys for REST, and separate keys per service.

## 9. Production hardening checklist for this demo

| Area | What the demo does | What production adds |
|---|---|---|
| Webhook auth | Every Twilio route validates X-Twilio-Signature (SDK validator); rejects log a `security.rejected` event | Fixed public hostname, shared-key signing or Basic auth on top, alert on rejection spikes |
| Network | Cloudflare quick tunnel, URL changes each run | Stable domain, TLS terminated at a managed load balancer, WAF, request size limits. Twilio sends from a pool with no fixed IP range, so allowlists alone are weak |
| mTLS | None | UNVERIFIED: searched for Twilio support of client certificates on webhooks and found none; Twilio rotates certificates, so pinning is not advised |
| Secrets | `.env` file, API key for REST, Auth Token only for signatures | Secrets manager, rotation runbook, secondary-token rollout, no Auth Token on app servers if shared-key signing is adopted |
| Rate limits | None on the demo | Per-IP and per-number limits on public routes, Verify rate limits, concurrency alarms |
| Dashboards | Live feed has masked numbers, synthetic data, no auth | SSO and role checks, no public URL |
| Audit | Event table | Immutable audit log of who viewed what, plus Twilio Debugger and request inspector exports |
| PII redaction | Phone numbers and dates of birth scrubbed in the browser payload | Redaction at ingestion, minimum-necessary prompts to the LLM, no PHI in SMS bodies |
| Recording and transcripts | Not recorded in the demo | Consent announcement, retention schedule, deletion job, PCI mode or pause recording where needed (see HIPAA-AND-DATA.md) |
| Fallback | Twilio-hosted fallback Function | Same, plus a status page and an alert on `ErrorCode`/`ErrorUrl` |
| Fraud | Dev Phone only | Voice and SMS geo permissions, Verify Fraud Guard, usage triggers |

## Likely follow-up questions at principal level

**Why not validate signatures at the load balancer?**
You can, but you lose the check if anyone reaches the app directly. Validate in the app, optionally also at the edge. The edge must pass the original URL, or the recomputed signature fails.

**A customer's validation fails only in production. First thing you check?**
The URL the app rebuilds versus the URL configured in Twilio: scheme (http behind a proxy), host, port, trailing slash, query string. Then parameter handling (all params, no re-encoding). Then the wrong Auth Token (subaccount or after rotation).

**How do you rotate the Auth Token with no downtime?**
Create the secondary, make validators accept both (try secondary then primary), deploy, promote, then retire the old one. Watch Function hard-codes (about 1 minute of 403s).

**Standard versus Restricted keys for a backend?**
Restricted where the resource set is known (least privilege), Standard otherwise. Main only for account administration. Access Tokens must be signed with a Main or Standard key today.

**Where do you put the staff softphone token?**
Mint it server side behind staff login with a 10 minute TTL, `incomingAllow` true, and refresh before expiry. Revoke by deleting the key if needed.

**Cost of security features?**
Signature validation, API keys, Access Tokens: no listed charge. Verify Fraud Guard is in the Verify base fee (see PRICING-SNAPSHOT.md).

## Sources (checked 2026-11-14)

- https://www.twilio.com/docs/usage/webhooks/webhooks-security
- https://www.twilio.com/docs/usage/api-security-reference-guide/webhook
- https://www.twilio.com/docs/usage/webhooks/webhook-shared-keys (search result only)
- https://www.twilio.com/docs/iam/api-keys
- https://www.twilio.com/docs/iam/access-tokens
- https://www.twilio.com/docs/iam/api/secondary_authtoken
- https://www.twilio.com/docs/twilio-cli/general-usage/profiles
- https://www.twilio.com/docs/serverless/functions-assets/visibility
- https://www.twilio.com/docs/serverless/functions-assets/functions/variables
- https://www.twilio.com/docs/sip-trunking and https://www.twilio.com/docs/voice/api/sending-sip
- https://www.twilio.com/docs/voice/conversationrelay/onboarding and https://www.twilio.com/docs/voice/media-streams
- Installed SDK source: twilio 9.13.0 `request_validator.py` (lab venv).
