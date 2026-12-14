#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Web Bridge 4 standalone workstation server. Python 3.7+, stdlib only."""

import argparse
import base64
import hashlib
import hmac
import re
import secrets
import codecs
import csv
import glob
import json
import mimetypes
import os
import platform
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid
import webbrowser
from pathlib import Path

VERSION = "4.1.0"
STARTED = time.time()
SOURCE_ROOT = Path(__file__).resolve().parent.parent
STATIC_ROOT = SOURCE_ROOT
PAIR_CODES = {}
CHALLENGES = {}
SESSIONS = {}
AUTH_LOCK = threading.RLock()
PAIR_TTL = 600
CHALLENGE_TTL = 60
SESSION_TTL = 12 * 60 * 60
REQUEST_SKEW_MS = 30000
NONCE_TTL = 120
MAX_NONCES_PER_SESSION = 4096
UI_BUNDLE_B64 = "__WB_UI_BUNDLE__"
TASKS = {}
TASKS_LOCK = threading.RLock()
MAX_TASK_OUTPUT = 2 * 1024 * 1024
MAX_BODY = 30 * 1024 * 1024


def _is_windows():
    return os.name == "nt"


def _home():
    return Path.home()


def _decode_text(raw):
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8", "replace"), "utf-8-bom"
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16", "replace"), "utf-16"
    try:
        return raw.decode("utf-8"), "utf-8"
    except UnicodeDecodeError:
        try:
            return raw.decode("gb18030"), "gbk"
        except UnicodeDecodeError:
            return raw.decode("utf-8", "replace"), "utf-8"


def _encode_text(text, encoding):
    key = (encoding or "utf-8").lower()
    if key == "utf-8-bom":
        return b"\xef\xbb\xbf" + text.encode("utf-8")
    if key in ("gbk", "gb18030"):
        return text.encode("gb18030", "replace")
    if key == "utf-16":
        return text.encode("utf-16")
    return text.encode("utf-8")


def ctypes_get_logical_drives():
    import ctypes
    return int(ctypes.windll.kernel32.GetLogicalDrives())


def _drives():
    if not _is_windows():
        total, used, free = shutil.disk_usage(str(_home()))
        return [{"path": "/", "label": "/", "totalGb": round(total / 1073741824, 1),
                 "freeGb": round(free / 1073741824, 1)}]
    result = []
    try:
        mask = ctypes_get_logical_drives()
        for index, letter in enumerate("ABCDEFGHIJKLMNOPQRSTUVWXYZ"):
            if mask & (1 << index):
                root = letter + ":\\"
                row = {"path": root, "label": letter + ":", "totalGb": None, "freeGb": None}
                try:
                    usage = shutil.disk_usage(root)
                    row["totalGb"] = round(usage.total / 1073741824, 1)
                    row["freeGb"] = round(usage.free / 1073741824, 1)
                except OSError:
                    pass
                result.append(row)
    except Exception:
        pass
    return result


def _bookmarks():
    home = _home()
    candidates = [
        ("Home", home),
        ("Downloads", home / "Downloads"),
        ("Desktop", home / "Desktop"),
        ("Documents", home / "Documents"),
        ("Scoop", home / "scoop"),
        ("Tools", home / "Tools"),
    ]
    if _is_windows():
        candidates.extend([("C:", Path("C:\\")), ("D:", Path("D:\\"))])
    return [{"name": name, "path": str(path)} for name, path in candidates if path.exists()]


def _safe_path(raw):
    value = str(raw or "").strip()
    if not value:
        raise ValueError("path is required")
    return Path(value).expanduser()


def _powershell_exe():
    if _is_windows():
        root = os.environ.get("SystemRoot", r"C:\Windows")
        candidate = Path(root) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
        return str(candidate) if candidate.is_file() else "powershell.exe"
    for name in ("pwsh", "powershell"):
        found = shutil.which(name)
        if found:
            return found
    raise RuntimeError("PowerShell is not installed; choose the sh shell on this host")


def _build_process_args(command, shell):
    key = (shell or "ps").lower()
    if key in ("ps", "powershell"):
        fd, path = tempfile.mkstemp(prefix="wb_", suffix=".ps1")
        os.close(fd)
        prelude = (
            "$utf8 = New-Object System.Text.UTF8Encoding -ArgumentList $false\r\n"
            "[Console]::InputEncoding = $utf8\r\n"
            "[Console]::OutputEncoding = $utf8\r\n"
            "$OutputEncoding = $utf8\r\n"
        )
        body = (prelude + command).replace("\r\n", "\n").replace("\n", "\r\n")
        Path(path).write_bytes(b"\xef\xbb\xbf" + body.encode("utf-8"))
        return [_powershell_exe(), "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path], path
    if key in ("cmd", "bat") and _is_windows():
        fd, path = tempfile.mkstemp(prefix="wb_", suffix=".cmd")
        os.close(fd)
        script = "@echo off\r\nchcp 65001 >nul\r\n" + command.replace("\r\n", "\n").replace("\n", "\r\n") + "\r\n"
        Path(path).write_bytes(script.encode("utf-8"))
        return [os.environ.get("ComSpec", "cmd.exe"), "/d", "/q", "/c", path], path
    if key in ("sh", "bash") and not _is_windows():
        return [shutil.which("bash") or "/bin/sh", "-lc", command], ""
    raise ValueError("unsupported shell: " + key)


def _task_append(task, text):
    if not text:
        return
    with TASKS_LOCK:
        task["chunks"].append({"seq": task["nextSeq"], "text": text})
        task["nextSeq"] += 1
        task["outputChars"] += len(text)
        while task["outputChars"] > MAX_TASK_OUTPUT and task["chunks"]:
            removed = task["chunks"].pop(0)
            task["outputChars"] -= len(removed["text"])
            task["firstSeq"] = removed["seq"] + 1


def _kill_process_tree(proc):
    if proc.poll() is not None:
        return
    if _is_windows():
        try:
            killer = subprocess.Popen(
                ["taskkill.exe", "/F", "/T", "/PID", str(proc.pid)],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
            )
            killer.wait(timeout=4)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
    else:
        try:
            proc.kill()
        except Exception:
            pass


def _task_timeout(task_id):
    with TASKS_LOCK:
        task = TASKS.get(task_id)
        if not task or task["status"] != "running":
            return
        task["timedOut"] = True
        proc = task.get("proc")
    if proc:
        _kill_process_tree(proc)
        _task_append(task, "\n[Web Bridge] Command timed out and was terminated.\n")


def _start_task(command, shell="ps", cwd="", timeout_sec=300):
    if not str(command or "").strip():
        raise ValueError("command is empty")
    work_dir = str(_safe_path(cwd)) if cwd else str(_home())
    if not os.path.isdir(work_dir):
        raise ValueError("working directory does not exist: " + work_dir)
    args, temp_path = _build_process_args(str(command), shell)
    env = os.environ.copy()
    env.setdefault("PYTHONUTF8", "1")
    env.setdefault("PYTHONIOENCODING", "utf-8")
    flags = 0
    if _is_windows():
        flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.Popen(
            args, cwd=work_dir, env=env, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, bufsize=0,
            creationflags=flags
        )
    except Exception:
        if temp_path:
            try:
                os.remove(temp_path)
            except OSError:
                pass
        raise
    task_id = uuid.uuid4().hex[:12]
    task = {
        "id": task_id, "proc": proc, "cwd": work_dir, "command": str(command),
        "shell": shell, "startedAt": time.time(), "status": "running",
        "exitCode": None, "chunks": [], "nextSeq": 0, "firstSeq": 0,
        "outputChars": 0, "timedOut": False, "tempPath": temp_path,
        "timer": None
    }
    with TASKS_LOCK:
        TASKS[task_id] = task
    timeout = max(1, min(int(timeout_sec or 300), 3600))
    timer = threading.Timer(timeout, _task_timeout, args=(task_id,))
    timer.daemon = True
    task["timer"] = timer
    timer.start()

    def reader():
        decoder = codecs.getincrementaldecoder("utf-8")("replace")
        try:
            while True:
                chunk = proc.stdout.read(4096)
                if not chunk:
                    break
                _task_append(task, decoder.decode(chunk))
            _task_append(task, decoder.decode(b"", final=True))
            code = proc.wait()
            with TASKS_LOCK:
                task["exitCode"] = code
                task["status"] = "timeout" if task["timedOut"] else ("done" if code == 0 else "error")
        except Exception as exc:
            _task_append(task, "\n[Web Bridge] Reader error: " + str(exc) + "\n")
            with TASKS_LOCK:
                task["exitCode"] = proc.poll()
                task["status"] = "error"
        finally:
            timer.cancel()
            if temp_path:
                try:
                    os.remove(temp_path)
                except OSError:
                    pass
            try:
                proc.stdout.close()
            except Exception:
                pass

    threading.Thread(target=reader, name="wb-task-" + task_id, daemon=True).start()
    return {"ok": True, "taskId": task_id, "pid": proc.pid, "cwd": work_dir, "status": "running"}


def _list_apps():
    home = _home()
    scoop_apps = home / "scoop" / "apps"
    shims = home / "scoop" / "shims"
    program_files = os.environ.get("ProgramFiles", r"C:\Program Files")
    local = os.environ.get("LOCALAPPDATA", str(home / "AppData" / "Local"))
    known = [
        ("terminal", "Windows Terminal", Path(local) / "Microsoft" / "WindowsApps" / "wt.exe"),
        ("powershell", "PowerShell", Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"),
        ("wezterm", "WezTerm", Path(program_files) / "WezTerm" / "wezterm-gui.exe"),
        ("nvim", "Neovim", scoop_apps / "neovim" / "current" / "bin" / "nvim.exe"),
        ("yazi", "Yazi", shims / "yazi.exe"),
        ("7zip", "7-Zip", Path(program_files) / "7-Zip" / "7zFM.exe"),
        ("imhex", "ImHex", scoop_apps / "imhex" / "current" / "ImHex.exe"),
        ("tailscale", "Tailscale", scoop_apps / "tailscale" / "current" / "tailscale-ipn.exe"),
        ("chrome", "Google Chrome", Path(program_files) / "Google" / "Chrome" / "Application" / "chrome.exe"),
        ("edge", "Microsoft Edge", Path(program_files) / "Microsoft" / "Edge" / "Application" / "msedge.exe"),
    ]
    results = []
    for app_id, name, path in known:
        results.append({"id": app_id, "name": name, "path": str(path) if path.is_file() else "",
                        "installed": path.is_file(), "category": "常用"})
    dynamic = []
    if scoop_apps.is_dir():
        try:
            for item in sorted(scoop_apps.iterdir()):
                current = item / "current"
                if item.is_dir() and current.is_dir():
                    dynamic.append({"name": item.name, "path": str(current)})
        except OSError:
            pass
    return {"known": results, "scoop": dynamic}


def _list_processes(query="", limit=150):
    rows = []
    if _is_windows():
        try:
            raw = subprocess.check_output(
                ["tasklist.exe", "/fo", "csv", "/nh"], stderr=subprocess.DEVNULL, timeout=12
            ).decode("utf-8", "replace")
            for item in csv.reader(raw.splitlines()):
                if len(item) >= 2:
                    try:
                        pid = int(item[1].replace(",", ""))
                    except ValueError:
                        continue
                    rows.append({"pid": pid, "name": item[0]})
        except Exception as exc:
            return {"items": [], "warning": str(exc)}
    else:
        try:
            raw = subprocess.check_output(["ps", "-eo", "pid=,comm="], timeout=8).decode("utf-8", "replace")
            for line in raw.splitlines():
                parts = line.strip().split(None, 1)
                if len(parts) == 2:
                    rows.append({"pid": int(parts[0]), "name": parts[1]})
        except Exception as exc:
            return {"items": [], "warning": str(exc)}
    q = str(query or "").lower()
    filtered = [x for x in rows if not q or q in x["name"].lower() or q == str(x["pid"])]
    return {"items": filtered[:max(1, min(int(limit), 500))], "total": len(filtered)}


def _launch_app(target, args=None, cwd=""):
    target = str(target or "").strip()
    if not target:
        raise ValueError("target is required")
    work_dir = str(_safe_path(cwd)) if cwd else ""
    if work_dir and not os.path.isdir(work_dir):
        raise ValueError("working directory does not exist")
    is_url = target.startswith(("http://", "https://", "ms-settings:", "ms-windows-store:"))
    if is_url:
        if _is_windows():
            os.startfile(target)
        else:
            webbrowser.open(target)
        return {"ok": True, "target": target, "pid": None, "method": "system-url-handler"}
    path = Path(target).expanduser()
    if not path.is_file():
        found = shutil.which(target)
        if found:
            path = Path(found)
        else:
            raise ValueError("program not found: " + target)
    suffix = path.suffix.lower()
    if suffix in (".bat", ".cmd") and _is_windows():
        cmd = [os.environ.get("ComSpec", "cmd.exe"), "/d", "/c", str(path)]
    elif suffix == ".ps1" and _is_windows():
        cmd = [_powershell_exe(), "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(path)]
    else:
        cmd = [str(path)]
    if isinstance(args, list):
        cmd.extend(str(x) for x in args)
    flags = (getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)) if _is_windows() else 0
    proc = subprocess.Popen(
        cmd, cwd=work_dir or str(path.parent), stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags
    )
    return {"ok": True, "target": str(path), "pid": proc.pid, "method": "process"}


def _ui_bundle():
    global _UI_CACHE
    try:
        return _UI_CACHE
    except NameError:
        pass
    _UI_CACHE = {}
    if UI_BUNDLE_B64 and UI_BUNDLE_B64 != "__WB_UI_BUNDLE__":
        try:
            _UI_CACHE = json.loads(base64.b64decode(UI_BUNDLE_B64.encode("ascii")).decode("utf-8"))
        except Exception:
            _UI_CACHE = {}
    return _UI_CACHE


class BridgeHandler(__import__("http.server", fromlist=["BaseHTTPRequestHandler"]).BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        try:
            sys.stderr.write("[wb] %s - %s\n" % (self.address_string(), fmt % args))
            sys.stderr.flush()
        except Exception:
            pass

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-WB-Session, X-WB-Timestamp, X-WB-Nonce, X-WB-Signature")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Cache-Control", "no-store")

    def _json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _bytes(self, status, data, content_type, filename=None):
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        if filename:
            safe = str(filename).replace('"', "_").replace("\r", "").replace("\n", "")
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + urllib.parse.quote(safe))
        self.end_headers()
        self.wfile.write(data)

    def _raw_body(self):
        length = int(self.headers.get("Content-Length") or "0")
        if length < 0 or length > MAX_BODY:
            raise ValueError("request body exceeds limit")
        return self.rfile.read(length) if length else b""

    def _body(self, raw):
        return json.loads(raw.decode("utf-8")) if raw.strip() else {}

    def _auth_challenge(self):
        now = time.time()
        peer_ip = self.client_address[0]
        challenge_id = secrets.token_hex(16)
        with AUTH_LOCK:
            for key in list(CHALLENGES.keys()):
                if CHALLENGES[key]["expiresAt"] < now:
                    del CHALLENGES[key]
            for session_id in list(SESSIONS.keys()):
                if SESSIONS[session_id]["expiresAt"] < now:
                    del SESSIONS[session_id]
            if len(CHALLENGES) >= 4096:
                self._json(429, {"ok": False, "error": "too many outstanding auth challenges"})
                return
            server_time_ms = int(now * 1000)
            CHALLENGES[challenge_id] = {
                "createdAt": now, "expiresAt": now + CHALLENGE_TTL,
                "serverTimeMs": server_time_ms, "peerIp": peer_ip
            }
        self._json(200, {
            "ok": True, "challengeId": challenge_id,
            "serverTimeMs": server_time_ms,
            "expiresAtMs": int((now + CHALLENGE_TTL) * 1000)
        })

    def _pair(self, body):
        slot = str(body.get("slot") or "")
        challenge_id = str(body.get("challengeId") or "")
        client_nonce = str(body.get("clientNonce") or "").lower()
        try:
            timestamp_ms = int(body.get("timestampMs") or 0)
        except (TypeError, ValueError):
            timestamp_ms = 0
        proof = str(body.get("proof") or "").lower()
        now = time.time()
        peer_ip = self.client_address[0]

        if slot not in ("pc", "mumu") or not re.fullmatch(r"[0-9a-f]{32}", client_nonce):
            self._json(400, {"ok": False, "error": "invalid pairing request"})
            return
        if not re.fullmatch(r"[0-9a-f]{64}", proof):
            self._json(401, {"ok": False, "error": "pairing proof rejected"})
            return

        with AUTH_LOCK:
            challenge = CHALLENGES.pop(challenge_id, None)
            pair_entry = PAIR_CODES.get(slot)
            if not challenge or challenge["expiresAt"] < now:
                self._json(401, {"ok": False, "error": "pairing challenge expired; retry"})
                return
            if challenge["peerIp"] != peer_ip:
                self._json(403, {"ok": False, "error": "pairing address changed"})
                return
            if not pair_entry or pair_entry["expiresAt"] < now:
                self._json(401, {"ok": False, "error": "pairing link expired; generate a new link"})
                return
            if abs(timestamp_ms - challenge["serverTimeMs"]) > REQUEST_SKEW_MS:
                self._json(401, {"ok": False, "error": "pairing timestamp expired"})
                return

            pair_secret = pair_entry["secret"]
            proof_message = "WB-PAIR-V1\n%s\n%s\n%s\n%d" % (
                slot, challenge_id, client_nonce, timestamp_ms
            )
            expected = hmac.new(pair_secret, proof_message.encode("utf-8"), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(expected, proof):
                self._json(401, {"ok": False, "error": "pairing proof rejected"})
                return

            # A pairing code is a one-use capability. The proof never sends the code itself.
            del PAIR_CODES[slot]
            session_id = secrets.token_hex(16)
            session_message = "WB-SESSION-V1\n%s\n%s\n%s\n%s" % (
                slot, challenge_id, client_nonce, session_id
            )
            session_secret = hmac.new(
                pair_secret, session_message.encode("utf-8"), hashlib.sha256
            ).digest()
            expires_at = now + SESSION_TTL
            SESSIONS[session_id] = {
                "secret": session_secret, "expiresAt": expires_at,
                "peerIp": peer_ip, "nonces": {}
            }

        self._json(200, {
            "ok": True, "sessionId": session_id,
            "expiresAtMs": int(expires_at * 1000),
            "serverTimeMs": int(now * 1000)
        })

    def _authorized(self, method, request_target, raw_body):
        session_id = self.headers.get("X-WB-Session", "")
        timestamp_text = self.headers.get("X-WB-Timestamp", "")
        nonce = self.headers.get("X-WB-Nonce", "").lower()
        signature = self.headers.get("X-WB-Signature", "").lower()
        if not session_id or not timestamp_text or not nonce or not signature:
            self._json(401, {
                "ok": False,
                "error": "browser session missing; open the one-time pairing link"
            })
            return False
        if not re.fullmatch(r"[0-9a-f]{32}", session_id):
            self._json(401, {"ok": False, "error": "invalid browser session"})
            return False
        if not re.fullmatch(r"[0-9a-f]{32}", nonce) or not re.fullmatch(r"[0-9a-f]{64}", signature):
            self._json(401, {"ok": False, "error": "invalid request signature"})
            return False
        try:
            timestamp_ms = int(timestamp_text)
        except ValueError:
            self._json(401, {"ok": False, "error": "invalid request timestamp"})
            return False

        now = time.time()
        now_ms = int(now * 1000)
        if abs(now_ms - timestamp_ms) > REQUEST_SKEW_MS:
            self._json(401, {"ok": False, "error": "request timestamp expired"})
            return False

        with AUTH_LOCK:
            session = SESSIONS.get(session_id)
            if not session or session["expiresAt"] < now:
                SESSIONS.pop(session_id, None)
                self._json(401, {"ok": False, "error": "browser session expired; pair again"})
                return False
            if session["peerIp"] != self.client_address[0]:
                self._json(403, {"ok": False, "error": "browser session is bound to another client"})
                return False
            body_hash = hashlib.sha256(raw_body).hexdigest()
            canonical = "%s\n%s\n%s\n%s\n%s" % (
                method.upper(), request_target, timestamp_text, nonce, body_hash
            )
            expected = hmac.new(session["secret"], canonical.encode("utf-8"), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(expected, signature):
                self._json(401, {"ok": False, "error": "request signature rejected"})
                return False

            nonce_map = session["nonces"]
            cutoff = now - NONCE_TTL
            for old_nonce in list(nonce_map.keys()):
                if nonce_map[old_nonce] < cutoff:
                    del nonce_map[old_nonce]
            if nonce in nonce_map:
                self._json(409, {"ok": False, "error": "replayed request rejected"})
                return False
            if len(nonce_map) >= MAX_NONCES_PER_SESSION:
                self._json(429, {"ok": False, "error": "request nonce capacity reached; reconnect"})
                return False
            nonce_map[nonce] = now
        return True

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)
        if path.startswith("/api/v1/"):
            if path not in ("/api/v1/health", "/api/v1/auth/challenge"):
                if not self._authorized("GET", self.path, b""):
                    return
            try:
                self._get_api(path, qs)
            except Exception as exc:
                self._json(400, {"ok": False, "error": str(exc)})
            return
        self._static(path)

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        try:
            raw = self._raw_body()
            if path.startswith("/api/v1/") and path != "/api/v1/auth/pair":
                if not self._authorized("POST", self.path, raw):
                    return
            body = self._body(raw)
            self._post_api(path, body)
        except Exception as exc:
            self._json(400, {"ok": False, "error": str(exc)})

    def _static(self, req_path):
        rel = req_path.lstrip("/") or "index.html"
        target = (STATIC_ROOT / rel).resolve()
        try:
            target.relative_to(STATIC_ROOT.resolve())
            data = target.read_bytes() if target.is_file() else None
        except Exception:
            self._json(403, {"ok": False, "error": "invalid static path"})
            return
        if data is None:
            bundle = _ui_bundle()
            key = "index.html" if rel in ("", "index.html") else rel.replace("\\", "/")
            if key not in bundle:
                self._json(404, {"ok": False, "error": "file not found: " + rel})
                return
            data = bundle[key].encode("utf-8")
        ctype, _ = mimetypes.guess_type(rel)
        if rel.endswith(".js"):
            ctype = "application/javascript; charset=utf-8"
        elif rel.endswith(".css"):
            ctype = "text/css; charset=utf-8"
        elif rel.endswith(".html"):
            ctype = "text/html; charset=utf-8"
        self._bytes(200, data, ctype or "application/octet-stream")

    def _get_api(self, path, qs):
        if path == "/api/v1/auth/challenge":
            self._auth_challenge()
            return
        if path == "/api/v1/health":
            self._json(200, {
                "ok": True, "version": VERSION, "authRequired": True,
                "authMode": "hmac-sha256-v1",
                "uptimeSec": int(time.time() - STARTED),
                "os": "windows" if _is_windows() else "posix",
                "capabilities": ["filesystem", "terminal", "processes", "apps", "browser"]
            })
            return
        if path == "/api/v1/system":
            self._json(200, {
                "ok": True, "hostname": platform.node(),
                "username": os.environ.get("USERNAME") or os.environ.get("USER") or "",
                "home": str(_home()), "cwd": os.getcwd(), "drives": _drives(),
                "bookmarks": _bookmarks(), "downloads": str(_home() / "Downloads")
            })
            return
        if path == "/api/v1/fs/roots":
            self._json(200, {"ok": True, "drives": _drives(), "bookmarks": _bookmarks()})
            return
        if path == "/api/v1/fs/list":
            folder = _safe_path((qs.get("path") or [str(_home())])[0])
            if not folder.exists():
                self._json(404, {"ok": False, "error": "path does not exist"})
                return
            if not folder.is_dir():
                folder = folder.parent
            entries = []
            with os.scandir(str(folder)) as iterator:
                for entry in iterator:
                    try:
                        stat = entry.stat(follow_symlinks=False)
                        is_dir = entry.is_dir(follow_symlinks=False)
                        entries.append({
                            "name": entry.name, "path": entry.path, "isDir": is_dir,
                            "size": 0 if is_dir else stat.st_size,
                            "mtime": int(stat.st_mtime),
                            "ext": "" if is_dir else Path(entry.name).suffix.lower()
                        })
                    except OSError:
                        continue
            entries.sort(key=lambda x: (not x["isDir"], x["name"].lower()))
            self._json(200, {"ok": True, "path": str(folder), "parent": str(folder.parent) if folder.parent != folder else "",
                             "entries": entries[:2000], "truncated": len(entries) > 2000})
            return
        if path == "/api/v1/fs/read":
            target = _safe_path((qs.get("path") or [""])[0])
            if not target.is_file():
                self._json(404, {"ok": False, "error": "file not found"})
                return
            if target.stat().st_size > 2 * 1024 * 1024:
                self._json(413, {"ok": False, "error": "file is larger than the 2 MB editor limit; use download"})
                return
            raw = target.read_bytes()
            if raw[:2] not in (bytes((255, 254)), bytes((254, 255))) and bytes((0,)) in raw[:4096]:
                self._json(415, {"ok": False, "error": "binary file; use preview or download"})
                return
            content, encoding = _decode_text(raw)
            self._json(200, {"ok": True, "path": str(target), "content": content, "encoding": encoding,
                             "size": target.stat().st_size})
            return
        if path == "/api/v1/fs/download":
            target = _safe_path((qs.get("path") or [""])[0])
            if not target.is_file():
                self._json(404, {"ok": False, "error": "file not found"})
                return
            self._bytes(200, target.read_bytes(), mimetypes.guess_type(str(target))[0] or "application/octet-stream", target.name)
            return
        if path == "/api/v1/apps":
            self._json(200, {"ok": True, **_list_apps()})
            return
        if path == "/api/v1/processes":
            self._json(200, {"ok": True, **_list_processes((qs.get("q") or [""])[0])})
            return
        if path.startswith("/api/v1/tasks/"):
            task_id = path.rsplit("/", 1)[-1]
            after = int((qs.get("after") or ["0"])[0])
            with TASKS_LOCK:
                task = TASKS.get(task_id)
                if not task:
                    self._json(404, {"ok": False, "error": "task not found"})
                    return
                chunks = [x for x in task["chunks"] if x["seq"] >= after]
                result = {
                    "ok": True, "taskId": task_id, "status": task["status"],
                    "exitCode": task["exitCode"], "chunks": chunks,
                    "nextSeq": task["nextSeq"], "firstSeq": task["firstSeq"],
                    "truncated": after < task["firstSeq"], "timedOut": task["timedOut"],
                    "durationMs": int((time.time() - task["startedAt"]) * 1000), "cwd": task["cwd"]
                }
            self._json(200, result)
            return
        self._json(404, {"ok": False, "error": "unknown endpoint: " + path})

    def _post_api(self, path, body):
        if path == "/api/v1/auth/pair":
            self._pair(body)
            return
        if path == "/api/v1/auth/pair-link":
            slot = str(body.get("slot") or "")
            if slot not in ("pc", "mumu"):
                self._json(400, {"ok": False, "error": "slot must be pc or mumu"})
                return
            session_id = self.headers.get("X-WB-Session", "")
            with AUTH_LOCK:
                session = SESSIONS.get(session_id)
                if not session or session["expiresAt"] < time.time():
                    self._json(401, {"ok": False, "error": "browser session expired; pair again"})
                    return
                pair_nonce = secrets.token_hex(16)
                pair_message = "WB-PAIR-LINK-V1\n%s\n%s\n%s" % (slot, pair_nonce, session_id)
                pair_secret = hmac.new(
                    session["secret"], pair_message.encode("utf-8"), hashlib.sha256
                ).digest()
                expires_at = time.time() + PAIR_TTL
                PAIR_CODES[slot] = {"secret": pair_secret, "expiresAt": expires_at}
            self._json(200, {"ok": True, "slot": slot, "pairNonce": pair_nonce,
                             "expiresAtMs": int(expires_at * 1000)})
            return
        if path == "/api/v1/commands":
            result = _start_task(
                str(body.get("command") or ""), str(body.get("shell") or "ps"),
                str(body.get("cwd") or ""), int(body.get("timeoutSec") or 300)
            )
            self._json(202, result)
            return
        if path.startswith("/api/v1/tasks/") and path.endswith("/cancel"):
            task_id = path.split("/")[-2]
            with TASKS_LOCK:
                task = TASKS.get(task_id)
                proc = task.get("proc") if task else None
            killed = bool(proc and proc.poll() is None)
            if killed:
                _kill_process_tree(proc)
            self._json(200, {"ok": True, "taskId": task_id, "cancelled": killed})
            return
        if path == "/api/v1/fs/write":
            target = _safe_path(body.get("path"))
            content = str(body.get("content") if body.get("content") is not None else "")
            encoding = str(body.get("encoding") or "utf-8")
            target.parent.mkdir(parents=True, exist_ok=True)
            temp = str(target) + ".wbtmp-" + uuid.uuid4().hex[:8]
            Path(temp).write_bytes(_encode_text(content, encoding))
            os.replace(temp, str(target))
            self._json(200, {"ok": True, "path": str(target), "size": target.stat().st_size})
            return
        if path == "/api/v1/fs/mkdir":
            target = _safe_path(body.get("path"))
            target.mkdir(parents=True, exist_ok=False)
            self._json(201, {"ok": True, "path": str(target)})
            return
        if path == "/api/v1/fs/rename":
            source = _safe_path(body.get("path"))
            dest = _safe_path(body.get("newPath"))
            if not source.exists():
                raise ValueError("source does not exist")
            if dest.exists():
                raise ValueError("destination already exists")
            dest.parent.mkdir(parents=True, exist_ok=True)
            source.rename(dest)
            self._json(200, {"ok": True, "path": str(dest)})
            return
        if path == "/api/v1/fs/delete":
            target = _safe_path(body.get("path"))
            if not target.exists():
                raise ValueError("path does not exist")
            resolved = str(target.resolve())
            if resolved == target.anchor or resolved == str(_home().resolve()):
                raise ValueError("refusing to delete a drive root or home directory")
            if target.is_dir():
                if not body.get("recursive"):
                    raise ValueError("directory deletion requires recursive=true")
                shutil.rmtree(str(target))
            else:
                target.unlink()
            self._json(200, {"ok": True, "deleted": str(target)})
            return
        if path == "/api/v1/fs/upload":
            folder = _safe_path(body.get("path"))
            name = Path(str(body.get("name") or "upload.bin")).name
            if not folder.is_dir():
                raise ValueError("upload destination is not a directory")
            raw = base64.b64decode(str(body.get("contentBase64") or ""), validate=True)
            if len(raw) > 20 * 1024 * 1024:
                raise ValueError("upload exceeds 20 MB limit")
            dest = folder / name
            dest.write_bytes(raw)
            self._json(201, {"ok": True, "path": str(dest), "size": len(raw)})
            return
        if path == "/api/v1/apps/launch":
            self._json(200, _launch_app(body.get("target"), body.get("args"), body.get("cwd") or ""))
            return
        if path == "/api/v1/processes/kill":
            pid = int(body.get("pid") or 0)
            if pid <= 4:
                raise ValueError("refusing to terminate a protected PID")
            if _is_windows():
                proc = subprocess.Popen(["taskkill.exe", "/F", "/T", "/PID", str(pid)],
                                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                code = proc.wait(timeout=8)
                if code != 0:
                    raise RuntimeError("taskkill failed with exit code " + str(code))
            else:
                os.kill(pid, 9)
            self._json(200, {"ok": True, "killedPid": pid})
            return
        self._json(404, {"ok": False, "error": "unknown endpoint: " + path})


class ThreadingHTTPServer(socketserver.ThreadingMixIn, __import__("http.server", fromlist=["HTTPServer"]).HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def _configure_log(path):
    if not path:
        return
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    handle = open(str(target), "a", encoding="utf-8", errors="replace", buffering=1)
    sys.stdout = handle
    sys.stderr = handle


def main():
    global PAIR_CODES, CHALLENGES, SESSIONS, STATIC_ROOT
    parser = argparse.ArgumentParser(description="Web Bridge standalone workstation")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18999)
    parser.add_argument("--root", default="")
    parser.add_argument("--pair-file", default="")
    parser.add_argument("--log-file", default="")
    args = parser.parse_args()
    if args.root:
        STATIC_ROOT = Path(args.root).resolve()

    pair_values = {}
    supplied_pair_file = bool(args.pair_file)
    if args.pair_file:
        pair_path = Path(args.pair_file)
        try:
            pair_values = json.loads(pair_path.read_text(encoding="utf-8"))
        except Exception as exc:
            parser.error("could not read one-time pairing file: " + str(exc))
        try:
            pair_path.unlink()
        except OSError:
            pass
    for slot in ("pc", "mumu"):
        value = str(pair_values.get(slot) or secrets.token_hex(32)).lower()
        if not re.fullmatch(r"[0-9a-f]{64}", value):
            parser.error("invalid one-time pairing code for " + slot)
        pair_values[slot] = value

    now = time.time()
    PAIR_CODES = {
        slot: {"secret": bytes.fromhex(value), "expiresAt": now + PAIR_TTL}
        for slot, value in pair_values.items()
    }
    CHALLENGES = {}
    SESSIONS = {}
    _configure_log(args.log_file)
    server = ThreadingHTTPServer((args.host, args.port), BridgeHandler)
    print("[web-bridge %s] listening on http://%s:%s pid=%s auth=hmac-sha256-v1" %
          (VERSION, args.host, args.port, os.getpid()), flush=True)
    if not supplied_pair_file:
        print("WB_URL_PC=http://127.0.0.1:%s/#pair=pc.%s" % (args.port, pair_values["pc"]), flush=True)
        if args.host not in ("127.0.0.1", "localhost", "::1"):
            print("WB_URL_MUMU=http://10.0.2.2:%s/#pair=mumu.%s" % (args.port, pair_values["mumu"]), flush=True)
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
