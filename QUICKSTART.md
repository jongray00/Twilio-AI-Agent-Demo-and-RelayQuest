# Call Ava on your own phone number

## Setup as easy as 1, 2, 3

1. **Clone.**
   ```
   git clone https://github.com/jongray00/Twilio-AI-Agent-Demo-and-RelayQuest.git ava && cd ava
   ```
2. **Run `./setup.sh`.** It installs Docker if you need it and asks for your Twilio and
   Anthropic keys. You do not need a phone number: it finds one and asks before it adds it.
3. **Call Ava.**

Ava is an AI receptionist for a made-up clinic called Lakeshore Family Health. You call her,
and you can also chat and talk to her in your web browser.

## What you need

- A **Twilio account**. A free trial works. [Sign up here](https://www.twilio.com/try-twilio).
  Twilio bills a phone number monthly.
- An **Anthropic API key**. Create one at [console.anthropic.com](https://console.anthropic.com)
  under API Keys. Ava uses it to think and talk.
- A Mac or Linux computer. On Windows, run everything inside WSL.
- Git, to download the code.

## What `./setup.sh` does

1. Checks for Docker. On a Mac with Homebrew it offers to install Colima (a small Docker
   runtime, no Docker Desktop needed). On Linux it offers Docker's official install script.
   It always asks first.
2. Runs a short wizard that asks for your keys and picks a phone number.
3. Starts Ava.

Run `./setup.sh` again later and it skips the questions and starts Ava. Run
`./setup.sh --reconfigure` to answer them again.

Already run Docker? You can do the same by hand:

```
docker compose run --rm setup
docker compose up
```

The wizard looks like this. Your values will differ.

```
Welcome! Nothing is sent anywhere except to Twilio
and Anthropic. Your answers are saved in a file called .env on your computer.

Step 1 of 4: your Twilio account
Open https://console.twilio.com. On the home page, find the box called 'Account Info'.
It shows your Account SID. Click the eye icon to show your Auth Token.

Account SID (starts with AC): AC1234...
Auth Token (hidden as you type):
Connected to "My first Twilio account" (Trial account).

Step 2 of 4: your Anthropic API key
Open https://console.anthropic.com, go to API Keys, and create or copy a key.

Anthropic API key (hidden as you type):

Step 3 of 4: the phone number Ava will answer
This account has no phone numbers yet.
Preferred area code (press Enter to skip):
Looking for an available number... found +13125550142 (Chicago, IL).
Use +13125550142 for Ava? Twilio adds it to your account and bills it monthly. [Y/n]:
Number added: +13125550142

Step 4 of 4 (optional): a phone number for the human front desk
If a caller asks for a person, Ava can transfer the call to this number.
Front desk number like +15551234567, or press Enter to skip:

Creating what Ava needs in your Twilio account (all named 'Ava quickstart ...')
API key: created SK...
TwiML App: created AP...
Conversations service: created IS...
Verify service: created VA...

Saved to .env (kept private to you; secrets are not shown here).

Next: docker compose up
```

If your account already has voice numbers, the wizard lists them with a last option,
"Get a new number". Picking an existing number shows a warning and asks you to type `yes`.

Where to find each value:

| The wizard asks for | Where to find it |
|---|---|
| Account SID | Twilio Console home page, in the box called **Account Info** |
| Auth Token | The same box. Click the eye icon to show it |
| Anthropic API key | console.anthropic.com > **API Keys** |
| Phone number | Nothing to look up. The wizard lists your voice numbers or finds a new one, and asks first |
| Front desk number | Optional. Any real phone. Press Enter to skip |

Good to know:

- The wizard changes **one** thing on your phone number: where its voice calls go. Pick a
  number you are happy to point at Ava. [Put your number back](#put-your-number-back) shows how to restore it.
- It also creates four things in your Twilio account. Each is named **Ava quickstart ...**,
  so you can find and delete them later. It touches nothing else.
- If you run the wizard again, it reuses what it made.
- No number yet? The wizard finds one, shows it, and only adds it to your account if you say yes. A trial account may allow only one number, in which case Twilio refuses and the wizard says so.
- Wrong Auth Token? The wizard says so and asks again.

## Starting Ava

`./setup.sh` starts Ava for you. By hand, it is `docker compose up`.

Leave this window open. When Ava is ready, you will see a box like this:

```
================================================================
  Ava is ready. Call +15551230000, or open http://localhost:3000/twilio
  Public address (changes each time): https://some-words.trycloudflare.com
================================================================
```

Every time you start, Ava gets a new public web address. She points your phone number at
it for you. You do not need to do anything.

## Call Ava

Call your Twilio number from any phone. Ava answers.

Try: "I need to book an appointment", or "I need to cancel my appointment".

**Trial accounts:** Twilio only lets a trial account call numbers you have verified, and it
plays a short trial message before the call connects. Verify your own phone in the Console
under Phone Numbers > Manage > Verified Caller IDs. Upgrading the account removes both limits.

## Open the browser app

Go to [http://localhost:3000/twilio](http://localhost:3000/twilio). You can chat with Ava
there and talk to her through your computer's microphone. Allow the microphone when your
browser asks.

## Stop Ava

1. In the terminal window where Ava is running, press **Ctrl+C**.
2. Run `docker compose down` to remove the containers.

Your data is kept. Run `docker compose up` any time to start again.

## Put your number back

While Ava is stopped, calls to your number reach nothing useful. To restore it:

1. Open the Twilio Console > Phone Numbers > Manage > Active numbers.
2. Click your number.
3. Under **Voice Configuration**, set **A call comes in** back to what it was. The wizard
   printed the old value on the line that begins "Today it points at".
4. Click **Save configuration**.

## What works

- **Voice calls and the browser app: yes, right away.**
- **Texting Ava from a real phone: no.** US carriers require A2P 10DLC registration before
  an app can text real handsets. That takes days and is outside this quickstart. This
  quickstart does not point your number's text messages at Ava.
- The chat box in the browser app works without any registration.

## If something goes wrong

| What you see | What to do |
|---|---|
| `Cannot connect to the Docker daemon` | Docker is not running. On Mac with Colima, run `colima start`, or run `./setup.sh`. |
| `env file .env not found` | You skipped the wizard. Run `./setup.sh --reconfigure`. |
| "Twilio did not accept those credentials" | The Account SID or Auth Token is wrong. Copy them again from the Console home page. Make sure you used the Auth Token, not an API key. |
| "Anthropic did not accept that key" | Copy the key again from console.anthropic.com. It starts with `sk-ant-`. |
| `port is already allocated` for 3000 or 8000 | Another program is using that port. Close it, or stop an older run with `docker compose down`. |
| The call rings but nobody answers | Wait for the "Ava is ready" box. Then call again. |
| The call says "trial account" and then ends | Trial accounts can only call verified numbers. See Call Ava. |
| The banner says "WARNING: Ava could not be connected" | Your Twilio credentials changed. Run `docker compose run --rm setup` again. |
| Ava stopped working after a restart | The web address changes each time. Ava re-points your number when she starts. Wait for the "Ava is ready" box. |

Prefer to edit settings by hand? Copy `.env.example` to `.env` and fill it in. The wizard
is the faster way.
