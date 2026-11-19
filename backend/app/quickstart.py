"""Docker quickstart.

python -m app.quickstart setup   asks a few questions, creates the Twilio resources, writes ./.env
python -m app.quickstart start   finds the tunnel address, points Twilio at it, runs the server

Everything this creates in your Twilio account has a name starting with "Ava quickstart", and
that is the only thing it ever looks up or changes, apart from the one phone number you pick or buy.
"""

import getpass
import os
import re
import secrets
import subprocess
import sys
import time
from pathlib import Path

import httpx
from twilio.base.exceptions import TwilioException
from twilio.rest import Client

PREFIX = "Ava quickstart"
KEY_NAME = f"{PREFIX} API key"
APP_NAME = f"{PREFIX} TwiML App"
CHAT_NAME = f"{PREFIX} chat"
VERIFY_NAME = f"{PREFIX} verify"
# Twilio needs a voice URL to create a TwiML App. This is Twilio's own demo; `start` replaces it.
PLACEHOLDER_VOICE_URL = "https://demo.twilio.com/welcome/voice/"
VOICE_PATH = "/twilio/tac/twiml"  # the Agent Connect (TAC) path; works without Orchestrator
TUNNEL_URL = os.getenv("TUNNEL_URL", "http://tunnel:2000/quicktunnel")
ENV_FILE = Path(os.getenv("ENV_FILE", "/repo/.env"))


# ---------------------------------------------------------------- setup


def ask(question: str, secret: bool = False) -> str:
    return (getpass.getpass(question) if secret else input(question)).strip()


def explain(exc: Exception) -> str:
    # Twilio's list calls raise a plain TwilioException with "HTTP 401" in the text.
    if getattr(exc, "status", None) in (401, 403) or "HTTP 401" in str(exc):
        return "Twilio did not accept those credentials."
    return f"Twilio said: {exc}"


def find_by_name(items, name: str):
    """The first item with exactly this name. Refuses any name that is not ours."""
    assert name.startswith(PREFIX), name
    return next((i for i in items if i.friendly_name == name), None)


def ask_twilio():
    print("\nStep 1 of 4: your Twilio account")
    print("Open https://console.twilio.com. On the home page, find the box called 'Account Info'.")
    print("It shows your Account SID. Click the eye icon to show your Auth Token.\n")
    while True:
        sid = ask("Account SID (starts with AC): ")
        token = ask("Auth Token (hidden as you type): ", secret=True)
        try:
            client = Client(sid, token)
            account = client.api.accounts(sid).fetch()
        except Exception as exc:  # any failure here means "try again"
            print(f"\n{explain(exc)} Please check both and try again.\n")
            continue
        print(f"Connected to \"{account.friendly_name}\" ({account.type} account).")
        return client, sid, token


def check_anthropic(key: str) -> str:
    """'ok', 'bad', or 'unknown' (could not tell, for example no internet)."""
    try:
        reply = httpx.get(
            "https://api.anthropic.com/v1/models",
            headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
            timeout=15,
        )
    except httpx.HTTPError:
        return "unknown"
    return "ok" if reply.status_code == 200 else "bad" if reply.status_code == 401 else "unknown"


def ask_anthropic() -> str:
    print("\nStep 2 of 4: your Anthropic API key")
    print("Open https://console.anthropic.com, go to API Keys, and create or copy a key.\n")
    while True:
        key = ask("Anthropic API key (hidden as you type): ", secret=True)
        verdict = check_anthropic(key)
        if verdict == "bad":
            print("Anthropic did not accept that key. Please try again.\n")
        elif verdict == "unknown" and not key.startswith("sk-ant-"):
            print("That does not look like an Anthropic key (it should start with sk-ant-).\n")
        else:
            return key


def buy_number(client) -> str | None:
    """Find an available US local voice number, ask first, then buy it."""
    while True:
        area = ask("Preferred area code (press Enter to skip): ")
        print("Looking for an available number...", end=" ", flush=True)
        try:
            search = client.available_phone_numbers("US").local
            found = (area.isdigit() and search.list(voice_enabled=True, area_code=area, limit=1)
                     or search.list(voice_enabled=True, limit=1))  # fall back to any area code
        except TwilioException as exc:
            print(f"\n{explain(exc)}")
            return None
        if not found:
            print("none available right now. Try again later.")
            return None
        n = found[0]
        print(f"found {n.phone_number} ({n.locality}, {n.region}).")
        answer = ask(f"Use {n.phone_number} for Ava? Twilio adds it to your account and bills it monthly. [Y/n]: ")
        if answer.lower() in ("", "y", "yes"):
            try:
                client.incoming_phone_numbers.create(phone_number=n.phone_number, friendly_name="Ava quickstart")
            except TwilioException as exc:  # for example a trial account that already has its one number
                print(f"Twilio would not add this number. {explain(exc)}")
                print("Nothing was bought.")
                return None
            print(f"Number added: {n.phone_number}")
            return n.phone_number
        if ask("Search for a different number? [y/N]: ").lower() not in ("y", "yes"):
            print("Nothing was bought.")
            return None


def pick_number(client) -> str | None:
    print("\nStep 3 of 4: the phone number Ava will answer")
    numbers = [n for n in client.incoming_phone_numbers.list() if n.capabilities.get("voice")]
    if not numbers:
        print("This account has no phone numbers yet.")
        return buy_number(client)
    for i, n in enumerate(numbers, 1):
        print(f"  {i}. {n.phone_number}  {n.friendly_name}")
    print(f"  {len(numbers) + 1}. Get a new number")
    while True:
        choice = ask("Type the list number of the phone number to use: ")
        if choice.isdigit() and 1 <= int(choice) <= len(numbers) + 1:
            break
    if int(choice) == len(numbers) + 1:
        return buy_number(client)
    chosen = numbers[int(choice) - 1]
    print(f"\nWARNING: this changes the Voice webhook of {chosen.phone_number}.")
    print("Today it points at:", chosen.voice_url or "(nothing)")
    print("Every time you run `docker compose up`, it will point at this app instead.")
    if ask("Type yes to use this number: ").lower() != "yes":
        print("Okay. Nothing was changed. Run the setup again to choose a different number.")
        return None
    return chosen.phone_number


def ask_front_desk() -> str:
    print("\nStep 4 of 4 (optional): a phone number for the human front desk")
    print("If a caller asks for a person, Ava can transfer the call to this number.")
    while True:
        number = ask("Front desk number like +15551234567, or press Enter to skip: ")
        if not number or re.fullmatch(r"\+\d{8,15}", number):
            return number
        print("Please start with + and the country code, digits only.")


def read_env(path: Path) -> dict[str, str]:
    values = {}
    if path.exists():
        for line in path.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                name, value = line.split("=", 1)
                values[name.strip()] = value.strip()
    return values


def write_env(path: Path, values: dict[str, str]) -> None:
    """Update NAME=value lines in place, add new ones at the end, leave other lines alone."""
    lines = path.read_text().splitlines() if path.exists() else []
    todo = dict(values)
    for i, line in enumerate(lines):
        name = line.split("=", 1)[0].strip()
        if "=" in line and not line.lstrip().startswith("#") and name in todo:
            lines[i] = f"{name}={todo.pop(name)}"
    lines += [f"{name}={value}" for name, value in todo.items()]
    path.write_text("\n".join(lines) + "\n")
    path.chmod(0o600)
    if os.geteuid() == 0:  # the wizard runs as root; hand the file to whoever owns the folder
        owner = path.parent.stat()
        os.chown(path, owner.st_uid, owner.st_gid)


def create_resources(client, old: dict[str, str]) -> dict[str, str]:
    """Find each 'Ava quickstart' resource by name and reuse it, or create it."""
    out = {}
    # An API key's secret is shown only once. Reuse the key only if .env still has its secret.
    keep = None
    for key in client.keys.list():
        if key.friendly_name != KEY_NAME:
            continue
        if key.sid == old.get("TWILIO_API_KEY_SID") and old.get("TWILIO_API_KEY_SECRET"):
            keep = key
        else:
            key.delete()  # ours, by name, and its secret is lost
    if keep:
        out["TWILIO_API_KEY_SID"], out["TWILIO_API_KEY_SECRET"] = keep.sid, old["TWILIO_API_KEY_SECRET"]
        print(f"API key: reusing {keep.sid}")
    else:
        new = client.new_keys.create(friendly_name=KEY_NAME)
        out["TWILIO_API_KEY_SID"], out["TWILIO_API_KEY_SECRET"] = new.sid, new.secret
        print(f"API key: created {new.sid}")

    app = find_by_name(client.applications.list(friendly_name=APP_NAME), APP_NAME)
    verb = "reusing" if app else "created"
    app = app or client.applications.create(
        friendly_name=APP_NAME, voice_url=PLACEHOLDER_VOICE_URL, voice_method="POST"
    )
    out["TWILIO_TWIML_APP_SID"] = app.sid
    print(f"TwiML App: {verb} {app.sid}")

    chat = find_by_name(client.conversations.v1.services.list(), CHAT_NAME)
    verb = "reusing" if chat else "created"
    chat = chat or client.conversations.v1.services.create(friendly_name=CHAT_NAME)
    out["TWILIO_CONVERSATIONS_SERVICE_SID"] = chat.sid
    print(f"Conversations service: {verb} {chat.sid}")

    verify = find_by_name(client.verify.v2.services.list(), VERIFY_NAME)
    verb = "reusing" if verify else "created"
    verify = verify or client.verify.v2.services.create(friendly_name=VERIFY_NAME)
    out["TWILIO_VERIFY_SERVICE_SID"] = verify.sid
    print(f"Verify service: {verb} {verify.sid}")
    return out


def setup() -> int:
    print("Welcome! Nothing is sent anywhere except to Twilio")
    print("and Anthropic. Your answers are saved in a file called .env on your computer.")
    client, sid, token = ask_twilio()
    anthropic_key = ask_anthropic()
    number = pick_number(client)
    if not number:
        return 0
    front_desk = ask_front_desk()

    print("\nCreating what Ava needs in your Twilio account (all named 'Ava quickstart ...')")
    old = read_env(ENV_FILE)
    values = {"TWILIO_ACCOUNT_SID": sid, "TWILIO_AUTH_TOKEN": token}
    values.update(create_resources(client, old))
    values["TWILIO_PHONE_NUMBER"] = number
    values["ANTHROPIC_API_KEY"] = anthropic_key
    values["ADMIN_TOKEN"] = old.get("ADMIN_TOKEN") or secrets.token_urlsafe(24)
    values["CRM_API_KEY"] = old.get("CRM_API_KEY") or secrets.token_urlsafe(24)
    if front_desk:
        values["FRONT_DESK_PHONE"] = front_desk
    write_env(ENV_FILE, values)

    print("\nSaved to .env (kept private to you; secrets are not shown here).")
    print("\nNext: docker compose up")
    return 0


# ---------------------------------------------------------------- start


def tunnel_hostname(tries: int = 60) -> str | None:
    """Ask cloudflared for its public hostname. It needs a few seconds after it starts."""
    for _ in range(tries):
        try:
            host = httpx.get(TUNNEL_URL, timeout=3).json().get("hostname")
            if host:
                return host
        except (httpx.HTTPError, ValueError):
            pass
        time.sleep(2)
    return None


def banner(lines: list[str]) -> None:
    bar = "=" * 64
    print("\n" + bar + "\n" + "\n".join("  " + line for line in lines) + "\n" + bar + "\n", flush=True)


def wire_twilio(base: str) -> None:
    """Point the chosen number and the browser-calling TwiML App at this run's tunnel address."""
    from app.twilio import config, line
    from app.twilio.gateway import get_gateway

    line.point("tac")  # the number's voice URL becomes <PUBLIC_BASE_URL>/twilio/tac/twiml
    get_gateway().client().applications(config.twiml_app_sid()).update(
        voice_url=base + VOICE_PATH,
        voice_method="POST",
        status_callback=base + "/twilio/feed/call-status",
        status_callback_method="POST",
    )


def start() -> int:
    from app.twilio import config, web

    missing = web.missing_config()
    missing += [n for n, v in (("TWILIO_PHONE_NUMBER", config.twilio_phone_number()),
                               ("ANTHROPIC_API_KEY", os.getenv("ANTHROPIC_API_KEY"))) if not v]  # fmt: skip
    if missing:
        banner(["Ava cannot start: .env is missing " + ", ".join(missing) + ".",
                "Run:  docker compose run --rm setup"])  # fmt: skip
        return 1

    subprocess.run([sys.executable, "-m", "app.seed", "--if-missing"], check=True)
    print("Waiting for the tunnel...", flush=True)
    host = tunnel_hostname()
    if not host:
        banner(["Ava cannot start: the tunnel did not come up.",
                "Check your internet connection, then run:  docker compose up"])  # fmt: skip
        return 1
    base = "https://" + host
    # Set before the server starts. The environment beats .env, and Twilio signatures are checked
    # against this exact address.
    os.environ["PUBLIC_BASE_URL"] = base
    number = config.twilio_phone_number()
    try:
        wire_twilio(base)
        banner([f"Ava is ready. Call {number}, or open http://localhost:3000/twilio",
                f"Public address (changes each time): {base}"])  # fmt: skip
    except Exception as exc:  # the server still starts so the web app works; calls will not
        hint = " Run: docker compose run --rm setup" if isinstance(exc, TwilioException) else ""
        banner(["WARNING: Ava could not be connected to your phone number.",
                f"{explain(exc)}{hint}",
                "The web app at http://localhost:3000/twilio may still work."])  # fmt: skip
    os.execvp("uvicorn", ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000",
                          "--proxy-headers", "--forwarded-allow-ips", "*"])  # fmt: skip


if __name__ == "__main__":
    try:
        sys.exit({"setup": setup, "start": start}[sys.argv[1] if len(sys.argv) > 1 else ""]())
    except (KeyboardInterrupt, EOFError):
        print("\nCancelled. Nothing was saved.")
        sys.exit(1)
