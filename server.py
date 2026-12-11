"""CLM Studio launcher: API + local worker, or each process separately."""

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
# Compatibility with existing installations; documented installs use uv + .venv.
if sys.prefix == sys.base_prefix and (ROOT / ".vendor").is_dir():
    sys.path.insert(0, str(ROOT / ".vendor"))


def main():
    import argparse
    import logging
    import os
    from backend.config import Config
    from backend.database import Repository

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", nargs="?", default="serve", choices=["serve", "api", "worker", "job", "migrate"])
    parser.add_argument("job_args", nargs="*")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--control-stdin", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    config = Config.environment()
    if args.command in ("worker", "job"):
        from backend.worker import main as worker_main

        worker_main([args.command, *args.job_args])
        return
    if args.command == "migrate":
        repo = Repository(config)
        repo.import_legacy()
        print("Database migration complete")
        return
    if (
        args.host not in ("127.0.0.1", "localhost", "::1")
        and not config.auth_user
        and os.environ.get("CLM_TRUSTED_PROXY_AUTH") != "1"
    ):
        parser.error(
            "Для сетевого доступа задайте CLM_AUTH_USER/CLM_AUTH_PASSWORD либо CLM_TRUSTED_PROXY_AUTH=1 за защищённым reverse proxy."
        )
    from backend.api import create_app

    application = create_app(config)
    worker = None
    monitor = None
    import threading

    stopping = threading.Event()

    def start_worker():
        from backend.processes import spawn

        return spawn([sys.executable, str(ROOT / "server.py"), "worker"])

    def supervise():
        nonlocal worker
        while not stopping.wait(1):
            if worker is not None and worker.poll() is not None:
                logging.warning("Worker exited; restarting the queue consumer")
                worker = start_worker()

    if args.command == "serve":
        worker = start_worker()
        monitor = threading.Thread(target=supervise, daemon=True)
        monitor.start()
    try:
        import uvicorn

        service = uvicorn.Server(uvicorn.Config(application, host=args.host, port=args.port))
        if args.control_stdin:
            def control():
                for line in sys.stdin:
                    if line.strip() == "stop":
                        break
                service.should_exit = True

            threading.Thread(target=control, daemon=True).start()
        service.run()
    finally:
        stopping.set()
        if monitor:
            monitor.join(timeout=5)
        if worker:
            from backend.worker import kill_child

            kill_child(worker)


if __name__ == "__main__":
    main()
