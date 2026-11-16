import shutil

import pytest
from fastapi.testclient import TestClient

from app import db
from app.seed import seed

ADMIN = {"X-Admin-Token": "test-admin-token"}


@pytest.fixture(scope="session")
def seeded_template(tmp_path_factory):
    """Seed once, then copy the file for each test."""
    path = tmp_path_factory.mktemp("template") / "lakeshore.db"
    engine = db.make_engine(str(path))
    seed(engine)
    engine.dispose()  # closing the last connection checkpoints the WAL into the main file
    return path


@pytest.fixture
def db_file(seeded_template, tmp_path, monkeypatch):
    path = tmp_path / "lakeshore.db"
    shutil.copy(seeded_template, path)
    monkeypatch.setenv("LAKESHORE_DB", str(path))
    monkeypatch.setenv("ADMIN_TOKEN", ADMIN["X-Admin-Token"])
    db.reset_engine()
    yield path
    db.reset_engine()


@pytest.fixture
def client(db_file):
    from app.main import app

    with TestClient(app) as c:
        yield c


@pytest.fixture
def session(db_file):
    with db.new_session() as s:
        yield s
