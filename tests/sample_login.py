import secrets

# Shared only with child browsers for the current disposable test run.
TEST_LOGIN = secrets.token_urlsafe(24)


def login(client, user):
    token = client.get("/api/v1/auth/csrf").json["token"]
    return client.post(
        "/api/v1/auth/login",
        json={"username": user, "password": TEST_LOGIN},
        headers={"X-CSRF-Token": token},
    )
