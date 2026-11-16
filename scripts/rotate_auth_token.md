# Rotate the Twilio Auth Token safely

Use this before the interview day if the token was ever pasted into a chat, a log or a screen share. Allow ten minutes and do it when no call is in progress. Do not run live calls until the last step is green.

## What depends on the Auth Token here

- Webhook signature validation: `TWILIO_AUTH_TOKEN` in `backend/.env` (`app/twilio/signature.py`, the Function preflight check). This is the main thing that breaks.
- Anything else that validates `X-Twilio-Signature` with the account token. In this repo that is only the backend. Protected Functions are validated by Twilio itself and need nothing from you.
- Twilio CLI profiles that were created with the token (`twilio login` uses it once to mint an API key; the token is not stored). Dev Phone runs on a CLI profile or an API key, not the token.

## What keeps working

- API keys (`TWILIO_API_KEY` and `TWILIO_API_SECRET`). They are separate credentials, so REST calls, access tokens for the staff softphone and every script in `scripts/` keep working.
- Protected Functions, Studio flows, Event Streams, the Orchestrator configuration and the Verify service. None of them store the token.

## Steps

1. In Console, Account, API keys and tokens, Auth Tokens: create a **secondary** token. Both the primary and the secondary token validate signatures while both exist, so nothing breaks yet.
2. Put the secondary token into `backend/.env` as `TWILIO_AUTH_TOKEN`. Do not paste it in chat or into a command line.
3. Restart the backend so it reads the new value: `scripts/dev.sh --stop`, then `scripts/dev.sh` (or `scripts/dev.sh --no-tunnel` to keep the current tunnel URL).
4. Verify with preflight: `backend/.venv/bin/python scripts/preflight.py`. The fallback Function check signs with the new token; the main line and CRM checks should stay green.
5. Place one capped test call: `backend/.venv/bin/python scripts/test_calls.py raw-standard`. A 403 on `/twilio/classic/voice` in `.run/backend.log` means the backend still has the old token.
6. Promote the secondary token to primary in Console. The old primary token stops working at this moment.
7. Rerun preflight and one test call.
8. Grep for leftovers: the old token should not appear in `backend/.env.trial-account-backup`, shell history, `twilio/functions/.env*` or any notes. Delete or overwrite what you find.

## If something breaks

- Every webhook returns 403: the running backend has a token that is no longer valid. Fix `backend/.env` and restart.
- Scripts return 401: an API key or secret was rotated or deleted by mistake. Create a new key in Console and update `TWILIO_API_KEY` and `TWILIO_API_SECRET`.
- Rolling back before step 6 is safe: the primary token is still valid.
