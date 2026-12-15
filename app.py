"""Run FACET with python app.py. First-time setup is available with --setup."""

# Change these two settings here. Use "127.0.0.1" for this computer only.
HOST = "0.0.0.0"
PORT = 5000


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--setup",
        action="store_true",
        help="create .venv, install Python and npm packages, build the web interface, then start FACET",
    )
    parser.add_argument("--host", default=HOST, help="bind address for this launch")
    parser.add_argument(
        "--port", type=int, default=PORT, help="HTTP port for this launch"
    )
    args = parser.parse_args()
    if args.setup:
        from scripts.bootstrap import setup

        setup(args.host, args.port)

    from backend.run import main

    main(args.host, args.port)
else:
    # Keep app:app available to WSGI servers after running python demo.py.
    from backend import create_app

    app = create_app()
