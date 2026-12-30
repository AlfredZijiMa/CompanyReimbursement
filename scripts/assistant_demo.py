"""Run the offline showcase on loopback with a disposable FACET workspace."""

from pathlib import Path
from tempfile import TemporaryDirectory

from waitress import serve

from backend import config, create_app
from demo import build_demo


def main():
    if not (config.PROJECT_ROOT / "frontend/dist/index.html").is_file():
        raise SystemExit("Run npm --prefix frontend run build first.")
    with TemporaryDirectory(prefix="facet-analytics-") as temp:
        data = Path(temp).resolve()
        build_demo(data)
        app = create_app(
            {
                "TESTING": True,
                "DATABASE": str(data / config.DATABASE_NAME),
                "ATTACHMENT_ROOT": str(data / "attachments"),
                "SESSION_COOKIE_NAME": "facet_analytics_preview",
                "RUNTIME_LOGGING": False,
                "FACET_RAG_MODE": "fixture",
            }
        )
        print("http://127.0.0.1:5085/login  -  demo_director", flush=True)
        print("Password file", data / "demo-password.txt", flush=True)
        serve(app, host="127.0.0.1", port=5085, expose_tracebacks=False)


if __name__ == "__main__":
    main()
