from app.twilio.testkit import digits_in


def test_digits_in_reads_spoken_and_numeric_digits():
    assert digits_in("Your verification code is 1 2 3, four five six.") == "123456"
    assert digits_in("no code here") == ""


def test_testkit_is_off_without_live_controls(tclient, monkeypatch):
    monkeypatch.delenv("LIVE_CONTROLS_ENABLED", raising=False)
    assert tclient.post("/twilio/testkit/answer", data={}).status_code == 404
