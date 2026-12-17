"""Public diagnostics only. No subprocesses, filesystem access or request forwarding."""
import json
import threading
import time


class Companion:
    def __init__(self):
        self.started = time.monotonic()
        self.simulations = threading.BoundedSemaphore(4)

    def respond(self, method, path, params, body, content_type):
        if path == "/api/health":
            return 200, {"ok": True, "service": "web-bridge", "version": "5.0.0",
                         "capabilities": ["health", "echo", "mock"],
                         "uptime": int(time.monotonic() - self.started)}
        if path == "/api/echo":
            return 200, {"method": method, "query": params, "contentType": content_type,
                         "body": body}
        if path == "/api/mock" and method == "POST":
            status = int(params.get("status", ["200"])[0])
            delay = int(params.get("delay", ["0"])[0])
            if status not in (200, 201, 204, 400, 401, 403, 404, 409, 429, 500, 502, 503) or not 0 <= delay <= 2000:
                raise ValueError
            data = json.loads(body)
            if not self.simulations.acquire(blocking=False):
                return 429, {"error": "too many simulations"}
            try:
                time.sleep(delay / 1000)
                return status, data
            finally:
                self.simulations.release()
        return 405, {"error": "method not allowed"}
