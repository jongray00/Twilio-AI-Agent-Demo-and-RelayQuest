# lakeshore-router: Twilio Serverless project

Three Functions for Lakeshore Family Health (synthetic data only).

| File | Visibility | Used by | What it does |
|---|---|---|---|
| `functions/lookup-account.protected.js` | protected | Studio Run Function widget | Asks the CRM for an account, decides the tier (urgent, vip, standard, unknown, crm_down) |
| `functions/front-desk.protected.js` | protected | Studio flow `lakeshore-front-desk` (website visitor handoff) | Sends the CallSid and typed account to the backend with `X-Records-Key`; returns `{tier, summary, callback}`, or `{tier: "unknown"}` on any failure |
| `functions/fallback.protected.js` | protected | The main number's voice fallback URL | Speaks an apology and rings staff when our server is unreachable |

## Protected, public, private

The suffix in the file name sets who may call the Function.

- `.protected.js`: Twilio rejects any request without a valid `X-Twilio-Signature` for this account before the code runs. Use it for anything a Twilio webhook calls. All Functions here are protected.
- `.js` (public): anyone on the internet can call the URL. Use it for a public asset or an endpoint that does its own authentication.
- `.private.js`: callable only from other Functions in the same service, through `Runtime.getFunctions()`. Never reachable by URL.

## How credentials reach a Function

Never in code. Values come in as context variables: `context.CRM_API_KEY`, `context.CRM_API_URL`, `context.FRONT_DESK_CLIENT`. They are stored on the Twilio environment, not in the bundle that gets uploaded. Two ways to set them:

1. At deploy time, from a local env file (`.env.dev` or `.env.stage`, copied from `.env.example`). The deploy re-applies that file every time, so a value you changed in the Console or by API can be overwritten by the next deploy.
2. After deploy, by API. `python scripts/sync_all.py` sets `CRM_API_URL` and the other variables on the service it finds by the name `lakeshore-router`. A variable change applies to the next execution without a redeploy.

`CRM_API_KEY` is the same value as in `backend/.env`. Real values live only in the git-ignored env files and in Twilio.

## Environments

A Serverless service can hold several environments. Each one is a separate copy of the build with its own domain and its own variables:

- `dev`: `lakeshore-router-<suffix>-dev.twil.io`, used for the live demo.
- `stage`: `lakeshore-router-<suffix>-stage.twil.io`, where CI deploys first.

`.twilioserverlessrc` names the service and maps each environment to its env file. Pick one with `--environment`. Promoting moves a build from one environment to another without rebuilding it.

## How deploy works

```bash
cd twilio/functions
npm install                      # once; installs the Serverless Toolkit
cp .env.example .env.dev         # fill in CRM_API_KEY, then CRM_API_URL
set -a; . ../../backend/.env; set +a    # loads TWILIO_ACCOUNT_SID, TWILIO_API_KEY, TWILIO_API_SECRET
ACCOUNT_SID="$TWILIO_ACCOUNT_SID" npx twilio-run deploy --environment=dev --env=.env.dev \
  --service-sid <ZS sid of lakeshore-router> \
  --username "$TWILIO_API_KEY" --password "$TWILIO_API_SECRET"
```

The plain `npm run deploy:dev` fails in a fresh shell: there is no Auth Token, so `twilio-run` has no credentials. With an API key and no `--service-sid`, it tries to create a second service named `lakeshore-router` and stops with "already exists", because `.twiliodeployinfo` is keyed by the account SID. So the working command needs three things: `--service-sid` (find it with `twilio api:serverless:v1:services:list` or in the Console under Functions), the API key as `--username` and its secret as `--password`, and `ACCOUNT_SID` in the environment. Deployed on 2026-11-15 this way, it builds on node24 and activates protected `/fallback`, `/front-desk` and `/lookup-account`.

`twilio-run` otherwise needs `TWILIO_ACCOUNT_SID`, plus either `TWILIO_API_KEY` and `TWILIO_API_SECRET` or the Twilio CLI profile, in the shell. It uploads the Functions as a build, waits for the build to finish, and activates it on the environment. The first deploy (no existing service) creates the service named `lakeshore-router`. The output lists each Function URL.

After deploy, run `backend/.venv/bin/python scripts/sync_all.py` from the repo root to point `CRM_API_URL` at the current tunnel and to record the Functions base URL in `backend/.env` (`FUNCTIONS_BASE_URL`).

For local work, `npx twilio-run start` serves the Functions on `http://localhost:3000`. Protected Functions still check signatures locally.

## Tests

`npm test` runs `test/*.test.js` with Node's built-in test runner (no extra dependencies). `twilio-run deploy` uploads only `functions/` and `assets/`, so tests never ship.

## Limits to remember

- Studio's Run Function widget times out at 10 seconds. The lookup aborts its CRM call at 4 seconds and returns `crm_down` as a normal result.
- Return a normal result for expected failures. A 5xx from a Function reached Studio as an empty success once.
