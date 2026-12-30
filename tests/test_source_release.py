import pytest

from scripts.source_release import check_file


@pytest.mark.parametrize(
    "name",
    [
        "../file.txt",
        "a/../../file.txt",
        ".env.local",
        "nested/.env",
        "docs/source.ZIP",
        "instance/facet/data",
        "artifacts/log.txt",
        "reports/week.json",
        "nested/demo-password.txt",
        "docs/accounts-handover.json",
        "snapshot.db-wal",
        "accounts.csv",
        "docs/Accounts.md",
        "test.attachments/file",
        "snapshot.manifest.json",
        "key.pem",
        "receipt.pdf",
        "db.sql",
        "migrations/dump.sql",
    ],
)
def test_private_files_are_excluded(name):
    assert check_file(name, b"sample")


def test_release_scans_migrations_and_disguised_files():
    assert check_file("notes.md", b"sk-" + b"x" * 32) == "access token"
    migration = "migrations/001_initial.sql"
    assert not check_file(migration, b"CREATE TABLE test(id int)")
    assert check_file(migration, b"INSERT INTO users VALUES (1)")
    assert check_file(migration, b'INSERT OR IGNORE INTO "tickets" VALUES (1)')
    assert (
        check_file(migration, b"account" + b"@" + b"unit-test.net") == "email address"
    )
    assert check_file("notes.md", b"SQLite format 3\0") == "SQLite database"
    assert check_file("docs/images/demo.png", b"unrecognized") == "invalid screenshot"
    assert (
        check_file("accounts.txt", b"password" + b"=" + b"'unpublishable'")
        == "credential literal"
    )
