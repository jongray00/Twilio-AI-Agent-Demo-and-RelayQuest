# Presenting /twilio/devhub (about 4 minutes, after Ava)

Audience: Aric Day (peer SE) and Hali Horton (SE manager). Say once: this page shows how a customer's developers run Ava on their own machine.

The page opens on the Docker quickstart. A "Docker quickstart | Recipes" switch sits at the top. Recipes are a tile grid (five tiles) with Previous and Next buttons under the grid and under each recipe. Deep links: `/twilio/devhub#docker`, `/twilio/devhub#recipes`, `/twilio/devhub#recipe-1` (up to `#recipe-5`).

## Walkthrough (6 lines)

1. **Quickstart.** Say: "The promise is from clone to first call in under 10 minutes. That is the target, not a measured time. I have not done a timed run." The page opens on "Setup as easy as 1, 2, 3": 1 Clone (`git clone ... ava && cd ava`), 2 Run setup (`./setup.sh`), 3 Call Ava. Before you start is two cards: a Twilio account (free trial works) and an Anthropic API key. Docker Desktop and buying a number are no longer prerequisites. `setup.sh` installs a lightweight runtime if Docker is missing (Colima on macOS, Docker Engine on Linux; Windows runs inside WSL), asks for the Twilio and Anthropic keys, finds an available number and asks before adding it, then starts Ava and the tunnel. The page notes a new number is billed monthly by Twilio. A collapsed "Already run Docker?" fold holds the manual `docker compose run --rm setup` and `docker compose up`.
2. **Open recipe 1, Mint a browser access token.** Click the Recipes switch at the top (or open `/twilio/devhub#recipe-1`), click tile 1, and read the title and the short why text.
3. **Show its file.** Point at the line under the code: `backend/app/twilio/web.py:60`, function `mint_token`.
4. **Jump to its architecture arrow.** Click "Arrow 1 on the chat board". It opens `/twilio/architecture?path=chat&step=1`.
5. **Name the two friction points removed.** First, the public webhook URL: the compose file starts a cloudflared quick tunnel and wires the URL into the number's webhooks. Second, secrets out of the browser: the token is signed with an API key, so the Auth Token never leaves the server.
6. **Close on What's next.** Codespaces dev container, a Twilio CLI template that creates the project, RelayQuest missions. All three are planned. The page marks each one Planned.

## Honest status

| Exists in the repo | Planned or untested |
|---|---|
| Dev Hub page, five recipe cards, copy buttons | `setup.sh` and the number search were written but NOT run against a real Twilio account or on a fresh machine (no Docker, no Colima). The Docker stack and wizard have not been run end to end either |
| `docker-compose.yml` with tunnel, backend, web and setup services | The "under 10 minutes" figure is a target. No timed run exists. The page shows no measured time until one is recorded |
| `setup.sh`, `backend/app/quickstart.py` (wizard and number search), code only | Codespaces dev container: planned |
| Recipe code excerpts, generated from the repo source | Twilio CLI template: planned |
| Links from each recipe to its architecture arrow | RelayQuest missions that unlock each recipe: planned |

Say plainly if asked: "I wrote setup.sh, the number search and the stack. I have not run them start to finish on a real account or a fresh machine yet."

Also true: voice works right away, but SMS to real handsets needs A2P 10DLC registration.

## Twilio docs chips on each recipe

1. Mint a browser access token: Access Tokens, API keys, Voice JavaScript SDK.
2. Connect a call to ConversationRelay: ConversationRelay overview, `<ConversationRelay>`.
3. Send each caller turn to the LLM: Twilio Agent Connect, ConversationRelay overview.
4. Give Ava a tool: book a slot: Twilio blog: tool calling, Verify API.
5. Hand the caller to a human: `<Dial>`, `<Number>` (whisper url).

(Exact labels are in `web/app/twilio/(visitor)/devhub/docs-links.json`.) The Docker quickstart also has chips: Account SID and Auth Token, Webhook security, A2P 10DLC.

## What to say for each recipe

**1. Mint a browser access token** (`web.py`, `mint_token`)
This builds a signed pass that lets the browser chat and place calls. It is signed with the API key, not the Auth Token, so the main secret stays on the server, and the pass expires after one hour.

**2. Connect a call to ConversationRelay** (`voice.py`, `relay_twiml`)
This returns a small piece of TwiML that tells Twilio to turn the caller's speech into text and Ava's text back into speech over a websocket. It also passes along the conversation id and caller, and names where to go when the AI session ends.

**3. Send each caller turn to the LLM** (`tac_agent.py`, `on_message`)
Every time the caller finishes speaking, this function gets the words, asks the model for a reply, and streams the reply back as it is written. If the caller interrupts, the turn is closed cleanly so the history stays in order.

**4. Give Ava a tool: book a slot** (`agent.py`, the `book` tool and `execute_tool` branch)
The tool is a name, a description and a schema that tells the model what it may ask for. When the model calls `book`, the code books that time slot in the clinic records and only after that can Ava offer a freed slot to someone else.

**5. Hand the caller to a human** (`tac_agent.py`, `after_relay` and `whisper`)
When the AI session ends with a handoff, `after_relay` dials the front desk. Before the caller is connected, `whisper` plays the staff member a short summary so they know the situation.

## Likely questions

1. On the Docker setup: the setup wizard collects a Twilio Auth Token and writes it to a local file. What happens to that file, and who can see it?
2. On recipe 1: the token is good for an hour. What happens to a browser session that is still open when it expires?
