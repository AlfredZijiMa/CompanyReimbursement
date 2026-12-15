import secrets

from flask import Flask, request, send_from_directory, session
from werkzeug.exceptions import HTTPException

from .config import PROJECT_ROOT, configuration
from .models import migrate


def create_app(config=None):
    root = PROJECT_ROOT
    app = Flask(__name__, static_folder=None)
    app.config.update(configuration(config))
    if not app.testing or app.config.get("RUNTIME_LOGGING", True):
        from .observability import configure_logging

        configure_logging(app)
    from .routes import api

    app.register_blueprint(api)
    from .tickets import tickets

    app.register_blueprint(tickets)
    from .files import files
    from .management import admin

    app.register_blueprint(files)
    app.register_blueprint(admin)
    from .insights import insights

    app.register_blueprint(insights)

    @app.errorhandler(HTTPException)
    def http_error(error):
        if not request.path.startswith("/api/"):
            return error
        response = error.get_response()
        # Preserve HTTP metadata (e.g. Allow) without exposing exception details.
        response.data = app.json.dumps({"error": {"message": error.name}})
        response.content_type = "application/json"
        return response

    @app.errorhandler(413)
    def too_large(error):
        return {"error": {"message": "Maximum file size is 10,000,000 bytes."}}, 413

    import sqlite3

    @app.errorhandler(sqlite3.IntegrityError)
    def conflict(error):
        return {
            "error": {
                "message": "This record conflicts with an existing or immutable record. Reload and try again."
            }
        }, 409

    @app.before_request
    def protect():
        if request.path.startswith("/api/") and request.method not in (
            "GET",
            "HEAD",
            "OPTIONS",
        ):
            token = request.headers.get("X-CSRF-Token", "")
            if not token or not secrets.compare_digest(token, session.get("csrf", "")):
                return {"error": {"message": "驗證已過期，請重新整理頁面。"}}, 403
            if request.is_json and not isinstance(request.get_json(silent=True), dict):
                return {
                    "error": {"message": "Request body must be a JSON object."}
                }, 422

    @app.after_request
    def headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers["Cache-Control"] = "no-store"
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self' blob:; frame-ancestors 'none'",
        )
        return response

    @app.teardown_appcontext
    def close(error):
        from flask import g

        conn = g.pop("db", None)
        if conn:
            conn.close()

    @app.get("/")
    @app.get("/<path:path>")
    def frontend(path=""):
        if path.startswith("api/"):
            return {"error": {"message": "找不到 API。"}}, 404
        folder = root / "frontend" / "dist"
        if path and (folder / path).is_file():
            return send_from_directory(folder, path)
        if path.startswith(("instance/", "assets/")):
            return "", 404
        return send_from_directory(folder, "index.html")

    with app.app_context():
        migrate()
        from .attachment_storage import finish_file_deletions
        from .models import db

        try:
            with db():
                finish_file_deletions(db(), app.config["ATTACHMENT_ROOT"])
        except (OSError, ValueError):
            app.logger.exception("Could not finish a pending draft file deletion")
    return app
