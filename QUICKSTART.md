# Call Ava on your own phone number

Ava is an AI receptionist for a made-up clinic called Lakeshore Family Health. This guide
puts Ava on your own Twilio phone number. You call her, and you can also chat and talk to
her in your web browser.

You will type four commands. Docker does the rest.

## What you need

1. A **Twilio account**. A free trial works. [Sign up here](https://www.twilio.com/try-twilio).
2. A **Twilio phone number that can take voice calls**. Buy one in the Twilio Console under
   Phone Numbers > Manage > Buy a number. A trial account includes one.
3. An **Anthropic API key**. Create one at [console.anthropic.com](https://console.anthropic.com)
   under API Keys. Ava uses it to think and talk.
4. **Docker Desktop**, installed and running. [Get it here](https://www.docker.com/products/docker-desktop/).
   Open it once and wait until it says it is running.
5. **Git**, to download the code. Skip this if you already downloaded the folder.

## Step 1. Download the code

Open a terminal (Terminal on Mac, PowerShell on Windows) and run:

```
git clone https://github.com/jongray00/Twilio-AI-Agent-Demo-and-RelayQuest.git ava
cd ava
```

## Step 2. Answer a few questions

```
docker compose run --rm setup
```

The first run downloads and builds things, so it needs a few minutes. Then a short
wizard asks four questions. Here is what it looks like. Your values will differ.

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
  1. +15551230000  (555) 123-0000
Type the list number of the phone number to use: 1

WARNING: this changes the Voice webhook of +15551230000.
Today it points at: https://demo.twilio.com/welcome/voice/
Every time you run `docker compose up`, it will point at this app instead.
Type yes to use this number: yes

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

Where to find each value:

| The wizard asks for | Where to find it |
|---|---|
| Account SID | Twilio Console home page, in the box called **Account Info** |
| Auth Token | The same box. Click the eye icon to show it |
| Anthropic API key | console.anthropic.com > **API Keys** |
| Phone number | The wizard lists your voice-capable numbers. You pick one |
| Front desk number | Optional. Any real phone. Press Enter to skip |

Good to know:

- The wizard changes **one** thing on your phone number: where its voice calls go. Pick a
  number you are happy to point at Ava. [Step 7](#step-7-put-your-number-back) shows how to restore it.
- It also creates four things in your Twilio account. Each is named **Ava quickstart ...**,
  so you can find and delete them later. It touches nothing else.
- If you run the wizard again, it reuses what it made.
- No voice-capable number yet? The wizard says so and stops. Buy a number, then run it again.
- Wrong Auth Token? The wizard says so and asks again.

## Step 3. Start Ava

```
docker compose up
```

Leave this window open. When Ava is ready, you will see a box like this:

```
================================================================
  Ava is ready. Call +15551230000, or open http://localhost:3000/twilio
  Public address (changes each time): https://some-words.trycloudflare.com
================================================================
```

Every time you start, Ava gets a new public web address. She points your phone number at
it for you. You do not need to do anything.

## Step 4. Call Ava

Call your Twilio number from any phone. Ava answers.

Try: "I need to book an appointment", or "I need to cancel my appointment".

**Trial accounts:** Twilio only lets a trial account call numbers you have verified, and it
plays a short trial message before the call connects. Verify your own phone in the Console
under Phone Numbers > Manage > Verified Caller IDs. Upgrading the account removes both limits.

## Step 5. Open the browser app

Go to [http://localhost:3000/twilio](http://localhost:3000/twilio). You can chat with Ava
there and talk to her through your computer's microphone. Allow the microphone when your
browser asks.

## Step 6. Stop Ava

1. In the terminal window where Ava is running, press **Ctrl+C**.
2. Run `docker compose down` to remove the containers.

Your data is kept. Run `docker compose up` any time to start again.

## Step 7. Put your number back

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
| `Cannot connect to the Docker daemon` | Docker Desktop is not running. Open it and wait until it says it is running. |
| `env file .env not found` | You skipped Step 2. Run `docker compose run --rm setup`. |
| "Twilio did not accept those credentials" | The Account SID or Auth Token is wrong. Copy them again from the Console home page. Make sure you used the Auth Token, not an API key. |
| "Anthropic did not accept that key" | Copy the key again from console.anthropic.com. It starts with `sk-ant-`. |
| `port is already allocated` for 3000 or 8000 | Another program is using that port. Close it, or stop an older run with `docker compose down`. |
| The call rings but nobody answers | Wait for the "Ava is ready" box. Then call again. |
| The call says "trial account" and then ends | Trial accounts can only call verified numbers. See Step 4. |
| The banner says "WARNING: Ava could not be connected" | Your Twilio credentials changed. Run `docker compose run --rm setup` again. |
| Ava stopped working after a restart | The web address changes each time. Ava re-points your number when she starts. Wait for the "Ava is ready" box. |

Prefer to edit settings by hand? Copy `.env.example` to `.env` and fill it in. The wizard
is the faster way.
