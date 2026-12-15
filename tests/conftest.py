import pytest
from samples import sample_system, seed_auth_accounts

from backend import create_app


@pytest.fixture
def app(tmp_path):
    app = create_app(
        {"TESTING": True, "DATABASE": str(tmp_path / "test.db"), "SECRET_KEY": "test"}
    )
    with app.app_context():
        seed_auth_accounts()
    yield app
    for handler in app.extensions["operational_logger"].handlers:
        handler.close()


@pytest.fixture
def system(tmp_path):
    return sample_system(tmp_path)
