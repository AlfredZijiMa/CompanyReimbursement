"""Run Playwright scenarios against the compiled UI and disposable Flask instances."""

import argparse
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from werkzeug.serving import WSGIRequestHandler, make_server

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))
from sample_login import TEST_LOGIN  # noqa: E402
from backend import config, create_app  # noqa: E402
from demo import build_demo  # noqa: E402
from scripts.browser_acceptance_fixture import acceptance_fixture  # noqa: E402
from scripts.browser_workflow_fixture import workflow_fixture  # noqa: E402

ACCEPTANCE = {"acceptance", "accessibility", "filters-preview"}
WORKFLOW = {
    "draft-sequence",
    "ticket-number",
    "workflow",
    "trip-policy",
    "transport-modes",
    "return-correction",
    "expense-first",
    "weekly-evidence",
    "pdf-viewer",
}
CASES = {p.stem.removeprefix("browser-") for p in (ROOT / "tests").glob("browser-*.js")}


class QuietHandler(WSGIRequestHandler):
    def log_request(self, *args, **kwargs):
        pass


def check(case):
    with TemporaryDirectory() as temp:
        data = Path(temp).resolve()
        if case in {"demo", "analytics-assistant"}:
            build_demo(data)
            app = create_app(
                {
                    "TESTING": True,
                    "FACET_RAG_MODE": "fixture"
                    if case == "analytics-assistant"
                    else "off",
                    "DATABASE": str(data / config.DATABASE_NAME),
                    "ATTACHMENT_ROOT": str(data / "attachments"),
                    "RUNTIME_LOGGING": False,
                }
            )
        elif case in ACCEPTANCE:
            app = acceptance_fixture(data)
        elif case in WORKFLOW:
            app = workflow_fixture(data, case)
        else:
            app = create_app(
                {
                    "TESTING": True,
                    "DATABASE": str(data / "mock.db"),
                    "RUNTIME_LOGGING": False,
                }
            )
        if case not in {"demo", "analytics-assistant"}:
            app.config["FACET_RAG_MODE"] = "off"
        failure = ROOT / "artifacts" / f"{case}.txt"
        with make_server(
            "127.0.0.1", 0, app, threaded=True, request_handler=QuietHandler
        ) as server:
            origin = f"http://127.0.0.1:{server.server_port}"
            thread = Thread(target=server.serve_forever, args=(0.05,), daemon=True)
            thread.start()
            try:
                result = subprocess.run(
                    ["node", "frontend/browser.cjs", case],
                    cwd=ROOT,
                    timeout=120,
                    env={
                        **os.environ,
                        "FACET_TEST_ORIGIN": origin,
                        "FACET_TEST_LOGIN": TEST_LOGIN,
                        "FACET_TEST_DIR": str(data),
                    },
                    capture_output=True,
                    encoding="utf-8",
                    errors="replace",
                )
            except subprocess.TimeoutExpired:
                failure.write_text(
                    "Browser scenario exceeded 120 seconds.", encoding="utf-8"
                )
                print("TIMEOUT", case, flush=True)
                return False
            finally:
                server.shutdown()
                thread.join()
        if result.returncode:
            failure.write_text(result.stdout + result.stderr, encoding="utf-8")
            print("FAIL", case, result.stderr.splitlines()[:1], flush=True)
            return False
        failure.unlink(missing_ok=True)
        print("PASS", case, flush=True)
        return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cases", nargs="*")
    args = parser.parse_args()
    if unknown := set(args.cases) - CASES:
        parser.error("Unknown browser scenarios: " + ", ".join(sorted(unknown)))
    if not (ROOT / "frontend/dist/index.html").is_file():
        sys.exit("Build the frontend first.")
    (ROOT / "artifacts").mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(check, args.cases or sorted(CASES)))
    print(f"{sum(results)}/{len(results)} scenarios passed")
    sys.exit(0 if all(results) else 1)
