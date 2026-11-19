"""The Docker quickstart wizard, run against a fake Twilio client (no network)."""

from types import SimpleNamespace as NS

import pytest

from app import quickstart


class Collection:
    """list/create for one kind of Twilio resource; `made` records every create."""

    def __init__(self, prefix, names=()):
        self.items = [NS(sid=f"{prefix}old{i}", friendly_name=n, delete=lambda: None)
                      for i, n in enumerate(names)]  # fmt: skip
        self.prefix, self.made = prefix, []

    def list(self, friendly_name=None):
        return [i for i in self.items if friendly_name in (None, i.friendly_name)]

    def create(self, friendly_name, **_):
        item = NS(sid=f"{self.prefix}new{len(self.made)}", friendly_name=friendly_name, secret="s3cret",
                  delete=lambda: None)  # fmt: skip
        self.made.append(friendly_name)
        self.items.append(item)
        return item


AVAILABLE = NS(phone_number="+13125550142", locality="Chicago", region="IL")


class FakeClient:
    def __init__(self, existing=(), numbers=(), available=(AVAILABLE,)):
        # `existing` is shared by every collection: names that must be left alone.
        self.keys = self.new_keys = Collection("SK", existing)
        self.applications = Collection("AP", existing)
        self.conversations = NS(v1=NS(services=Collection("IS", existing)))
        self.verify = NS(v2=NS(services=Collection("VA", existing)))
        self.bought = []
        self.incoming_phone_numbers = NS(list=lambda: numbers, create=lambda **kw: self.bought.append(kw))
        self.available_phone_numbers = lambda country: NS(local=NS(list=lambda **kw: available))
        self.api = NS(accounts=lambda sid: NS(fetch=lambda: NS(friendly_name="Test", type="Trial")))


NUMBER = NS(phone_number="+15551230000", friendly_name="Main", voice_url="https://old.example/voice",
            capabilities={"voice": True})  # fmt: skip
SMS_ONLY = NS(phone_number="+15551239999", friendly_name="Texts", voice_url="",
              capabilities={"voice": False})  # fmt: skip


def test_find_by_name_refuses_names_that_are_not_ours():
    with pytest.raises(AssertionError):
        quickstart.find_by_name([], "Lakeshore visitor")


def test_resources_are_created_once_and_foreign_ones_untouched():
    client = FakeClient(existing=["Lakeshore visitor", "Lakeshore visitor chat"])
    first = quickstart.create_resources(client, {})
    assert client.applications.made == [quickstart.APP_NAME]
    assert client.conversations.v1.services.made == [quickstart.CHAT_NAME]
    assert client.verify.v2.services.made == [quickstart.VERIFY_NAME]
    assert first["TWILIO_TWIML_APP_SID"].startswith("APnew")

    again = quickstart.create_resources(client, first)  # second run reuses everything
    assert again == first
    assert client.applications.made == [quickstart.APP_NAME]
    assert client.keys.made == [quickstart.KEY_NAME]


def test_write_env_keeps_other_lines_and_is_private(tmp_path):
    env = tmp_path / ".env"
    env.write_text("# mine\nKEEP=1\nADMIN_TOKEN=old\n")
    quickstart.write_env(env, {"ADMIN_TOKEN": "new", "ADDED": "2"})
    assert env.read_text() == "# mine\nKEEP=1\nADMIN_TOKEN=new\nADDED=2\n"
    assert env.stat().st_mode & 0o777 == 0o600


def run_setup(monkeypatch, tmp_path, client, answers):
    monkeypatch.setattr(quickstart, "ENV_FILE", tmp_path / ".env")
    monkeypatch.setattr(quickstart, "Client", lambda sid, token: client)
    monkeypatch.setattr(quickstart, "check_anthropic", lambda key: "ok")
    typed = iter(answers)
    monkeypatch.setattr("builtins.input", lambda _="": next(typed))
    monkeypatch.setattr("getpass.getpass", lambda _="": next(typed))
    return quickstart.setup()


def test_setup_writes_env(monkeypatch, tmp_path, capsys):
    answers = ["AC123", "token", "sk-ant-x", "1", "yes", "+15557654321"]
    assert run_setup(monkeypatch, tmp_path, FakeClient(numbers=[SMS_ONLY, NUMBER]), answers) == 0
    values = quickstart.read_env(tmp_path / ".env")
    assert values["TWILIO_PHONE_NUMBER"] == "+15551230000"  # the SMS-only number was not offered
    assert values["FRONT_DESK_PHONE"] == "+15557654321"
    assert len(values["ADMIN_TOKEN"]) >= 24 and values["ANTHROPIC_API_KEY"] == "sk-ant-x"
    out = capsys.readouterr().out
    assert "Next: docker compose up" in out and "s3cret" not in out and "sk-ant-x" not in out


def test_no_numbers_then_buy(monkeypatch, tmp_path, capsys):
    client = FakeClient()
    answers = ["AC123", "token", "sk-ant-x", "", "", ""]  # no area code, buy (Enter = yes), no front desk
    assert run_setup(monkeypatch, tmp_path, client, answers) == 0
    assert client.bought == [{"phone_number": "+13125550142", "friendly_name": "Ava quickstart"}]
    assert quickstart.read_env(tmp_path / ".env")["TWILIO_PHONE_NUMBER"] == "+13125550142"
    out = capsys.readouterr().out
    assert "This account has no phone numbers yet." in out and "Number added: +13125550142" in out


def test_decline_then_quit_buys_nothing(monkeypatch, tmp_path, capsys):
    client = FakeClient()
    assert run_setup(monkeypatch, tmp_path, client, ["AC123", "token", "sk-ant-x", "", "n", "n"]) == 0
    assert client.bought == [] and not (tmp_path / ".env").exists()
    assert "Nothing was bought." in capsys.readouterr().out


def test_existing_numbers_then_get_a_new_number(monkeypatch, tmp_path):
    client = FakeClient(numbers=[NUMBER])
    answers = ["AC123", "token", "sk-ant-x", "2", "312", "y", ""]
    assert run_setup(monkeypatch, tmp_path, client, answers) == 0
    assert len(client.bought) == 1
    assert quickstart.read_env(tmp_path / ".env")["TWILIO_PHONE_NUMBER"] == "+13125550142"


def test_purchase_error_is_a_plain_message(monkeypatch, tmp_path, capsys):
    client = FakeClient()
    def refuse(**_):
        raise quickstart.TwilioException("trial accounts can have one number")
    client.incoming_phone_numbers.create = refuse
    assert run_setup(monkeypatch, tmp_path, client, ["AC123", "token", "sk-ant-x", "", ""]) == 0
    assert not (tmp_path / ".env").exists()
    assert "Nothing was bought." in capsys.readouterr().out


def test_declining_the_warning_changes_nothing(monkeypatch, tmp_path):
    answers = ["AC123", "token", "sk-ant-x", "1", "no"]
    assert run_setup(monkeypatch, tmp_path, FakeClient(numbers=[NUMBER]), answers) == 0
    assert not (tmp_path / ".env").exists()
