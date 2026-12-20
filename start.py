"""Launch the Web Bridge UI. Activate the optional companion on its first request."""
import argparse
import ipaddress
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
PAGES_ORIGIN = "https://silencestarrystarry.github.io"
ASSETS = {
    "/": "index.html",
    "/index.html": "index.html",
    "/bridge-mini.js": "bridge-mini.js",
    "/styles/workbench.css": "styles/workbench.css",
    **{f"/src/{name}.js": f"src/{name}.js" for name in
       ("boot", "icons", "bridge", "shell", "mini", "http", "tools", "analysis", "reports",
        "audit", "terminal", "workspace", "catalog", "dock", "commands", "service")},
}
TYPES = {".html": "text/html", ".css": "text/css", ".js": "text/javascript"}


class Server(ThreadingHTTPServer):
    def __init__(self, address, static=False):
        super().__init__(address, Handler)
        host, port = self.server_address[:2]
        names = {host}
        if host == "127.0.0.1":
            names.add("localhost")
        self.hosts = {f"{name}:{port}" if port != 80 else name for name in names}
        self.static = static
        self.allow_file = False
        self.allow_pages = True
        self.ui_origin = None
        self.service = None
        self.lock = threading.Lock()

    def activate(self):
        with self.lock:
            if self.service is None:
                from server.companion import Companion
                self.service = Companion()
            return self.service


class Handler(BaseHTTPRequestHandler):
    server_version = "WebBridge"
    sys_version = ""
    timeout = 8

    def log_message(self, fmt, *args):
        # Never log query strings, request headers or bodies.
        pass

    def reply(self, status, value=None, mime="application/json"):
        if status == 204:
            data = b""
        elif isinstance(value, bytes):
            data = value
        else:
            data = json.dumps(value, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        if status != 204:
            self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        if getattr(self, "cors_origin", None):
            self.send_header("Access-Control-Allow-Origin", self.cors_origin)
            self.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            # Older browsers may preflight a public-to-loopback connection.
            if (self.command == "OPTIONS" and self.cors_origin == PAGES_ORIGIN
                    and self.headers.get("Access-Control-Request-Private-Network") == "true"):
                self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Vary", "Origin")
        self.end_headers()
        if self.command != "HEAD" and data:
            try:
                self.wfile.write(data)
            except (ConnectionError, TimeoutError):
                pass

    def handle_request(self):
        host = self.headers.get("Host", "").lower()
        if host not in self.server.hosts:
            return self.reply(403, {"error": "unknown host"})
        try:
            url = urlsplit(self.path)
        except ValueError:
            return self.reply(400, {"error": "bad URL"})
        if url.path in ASSETS and self.command in ("GET", "HEAD"):
            path = ROOT / ASSETS[url.path]
            try:
                data = path.read_bytes()
            except OSError:
                return self.reply(404, {"error": "missing asset"})
            if path.suffix == ".html" and not self.server.static:
                data = data.replace(b"<head>", b'<head><meta name="wb-service" content="local">', 1)
            return self.reply(200, data, TYPES[path.suffix])
        if self.server.static or url.path not in ("/api/health", "/api/echo", "/api/mock"):
            return self.reply(404, {"error": "not found"})
        origin = self.headers.get("Origin")
        # Only the read-only public health response accepts an opaque file origin by default.
        allow_file = origin == "null" and (url.path == "/api/health" or self.server.allow_file)
        allow_pages = self.server.allow_pages and origin == PAGES_ORIGIN
        self.cors_origin = origin if allow_pages or allow_file or origin == self.server.ui_origin else None
        if origin and origin != "http://" + host and not self.cors_origin:
            return self.reply(403, {"error": "untrusted UI origin"})
        if self.command == "OPTIONS":
            return self.reply(204)
        if url.path == "/api/health" and self.command == "POST":
            return self.reply(405, {"error": "method not allowed"})
        try:
            api = self.server.activate()
        except Exception as exc:
            print("Companion unavailable:", type(exc).__name__, file=sys.stderr)
            return self.reply(503, {"error": "companion unavailable"})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if self.headers.get("Transfer-Encoding") or not 0 <= length <= 65536:
                return self.reply(413, {"error": "max 64 KiB"})
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise ValueError
            params = parse_qs(url.query, keep_blank_values=True, max_num_fields=100)
            status, payload = api.respond(self.command, url.path, params, raw.decode(),
                                          self.headers.get_content_type())
            if url.path == "/api/health" and allow_file and not self.server.allow_file:
                payload["capabilities"] = ["health"]
            self.reply(status, payload)
        except (ValueError, RecursionError, TimeoutError, OverflowError):
            self.reply(400, {"error": "invalid parameters, UTF-8 or JSON"})

    do_GET = do_HEAD = do_POST = do_OPTIONS = handle_request


def main():
    parser = argparse.ArgumentParser(description="Web Bridge local workbench")
    parser.add_argument("--host", type=ipaddress.IPv4Address, default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18999)
    parser.add_argument("--static", action="store_true", help="Serve only the browser tools")
    parser.add_argument("--open", action="store_true", help="Open the UI in your default browser")
    parser.add_argument("--allow-file", action="store_true", help="Also allow echo and mock from opaque origins")
    parser.add_argument("--no-pages", action="store_true", help="Disable built-in trust for " + PAGES_ORIGIN)
    parser.add_argument("--ui-origin", help="Trust one additional HTTP(S) frontend origin")
    args = parser.parse_args()
    if args.host.is_unspecified or args.host.is_multicast or not (args.host.is_private or args.host.is_loopback):
        parser.error("choose a specific local IPv4 address")
    if not 1 <= args.port <= 65535:
        parser.error("invalid port")
    if args.ui_origin:
        ui = urlsplit(args.ui_origin)
        if ui.scheme not in ("http", "https") or not ui.hostname or ui.username or ui.password or args.ui_origin != f"{ui.scheme}://{ui.netloc}":
            parser.error("an origin must contain just scheme, hostname and optional port")
    try:
        server = Server((str(args.host), args.port), args.static)
    except OSError as exc:
        parser.exit(1, f"Cannot bind {args.host}:{args.port} ({exc}). Try --port 19000 or open index.html.\n")
    server.allow_file = args.allow_file
    server.allow_pages = not args.no_pages
    server.ui_origin = args.ui_origin
    with server:
        url = f"http://{args.host}:{args.port}/" + ("?mode=mini" if args.static else "")
        print(f"Web Bridge   {url}", flush=True)
        if args.open:
            import webbrowser
            threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
