#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Web Bridge 4 standalone workstation server. Python 3.7+, stdlib only."""

import argparse
import base64
import hashlib
import re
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

VERSION = "4.2.1"
STARTED = time.time()
SERVER_INSTANCE_ID = uuid.uuid4().hex
SOURCE_ROOT = Path(__file__).resolve().parent.parent
STATIC_ROOT = SOURCE_ROOT
AUTH_LOCK = threading.RLock()
UI_BUNDLE_B64 = "__WB_UI_BUNDLE__"
TASKS = {}
TASKS_LOCK = threading.RLock()
MAX_TASK_OUTPUT = 2 * 1024 * 1024
MAX_BODY = 30 * 1024 * 1024


AUTHORIZED_KEYS = {}
AUTHORIZED_KEY_LINES = {}
AUTHORIZED_KEYS_FILE = None
NONCES = {}
REQUEST_SKEW_MS = 30000
NONCE_TTL = 120
MAX_NONCES = 16384
P256_P = int("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff", 16)
P256_A = P256_P - 3
P256_B = int("5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b", 16)
P256_N = int("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551", 16)
P256_G = (
    int("6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296", 16),
    int("4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5", 16)
)
P256_INFINITY = (0, 1, 0)


def _p256_double(point):
    x, y, z = point
    if z == 0 or y == 0:
        return P256_INFINITY
    delta, gamma = z * z % P256_P, y * y % P256_P
    beta = x * gamma % P256_P
    alpha = 3 * (x - delta) * (x + delta) % P256_P
    x3 = (alpha * alpha - 8 * beta) % P256_P
    z3 = ((y + z) * (y + z) - gamma - delta) % P256_P
    y3 = (alpha * (4 * beta - x3) - 8 * gamma * gamma) % P256_P
    return x3, y3, z3


def _p256_add_mixed(point, affine):
    x1, y1, z1 = point
    x2, y2 = affine
    if z1 == 0:
        return x2, y2, 1
    z2 = z1 * z1 % P256_P
    u2, s2 = x2 * z2 % P256_P, y2 * z1 * z2 % P256_P
    h, r = (u2 - x1) % P256_P, (s2 - y1) % P256_P
    if h == 0:
        return _p256_double(point) if r == 0 else P256_INFINITY
    hh, hhh = h * h % P256_P, h * h * h % P256_P
    v = x1 * hh % P256_P
    x3 = (r * r - hhh - 2 * v) % P256_P
    y3 = (r * (v - x3) - y1 * hhh) % P256_P
    return x3, y3, z1 * h % P256_P


def _p256_mul_add(u1, u2, public_point):
    result = P256_INFINITY
    for bit in range(255, -1, -1):
        result = _p256_double(result)
        if (u1 >> bit) & 1:
            result = _p256_add_mixed(result, P256_G)
        if (u2 >> bit) & 1:
            result = _p256_add_mixed(result, public_point)
    return result


def _ssh_read_string(blob, offset):
    if offset + 4 > len(blob):
        raise ValueError("truncated SSH public key")
    size = int.from_bytes(blob[offset:offset + 4], "big")
    start, end = offset + 4, offset + 4 + size
    if end > len(blob):
        raise ValueError("truncated SSH public key field")
    return blob[start:end], end


def _parse_authorized_key(line):
    fields = str(line or "").strip().split()
    if len(fields) < 2 or fields[0] != "ecdsa-sha2-nistp256":
        raise ValueError("authorized key must be SSH ecdsa-sha2-nistp256")
    blob = base64.b64decode(fields[1].encode("ascii"), validate=True)
    algorithm, offset = _ssh_read_string(blob, 0)
    curve, offset = _ssh_read_string(blob, offset)
    point, offset = _ssh_read_string(blob, offset)
    if offset != len(blob) or algorithm != b"ecdsa-sha2-nistp256" or curve != b"nistp256":
        raise ValueError("unsupported SSH public key format")
    if len(point) != 65 or point[0] != 4:
        raise ValueError("invalid P-256 public point")
    x, y = int.from_bytes(point[1:33], "big"), int.from_bytes(point[33:65], "big")
    if x >= P256_P or y >= P256_P or (y*y - (x*x*x + P256_A*x + P256_B)) % P256_P:
        raise ValueError("SSH public key is not on P-256")
    key_id = hashlib.sha256(blob).hexdigest()[:24]
    comment = " ".join(fields[2:]).strip()
    canonical = fields[0] + " " + base64.b64encode(blob).decode("ascii")
    if comment:
        canonical += " " + re.sub(r"[\r\n\x00-\x1f]", "_", comment)[:80]
    return key_id, (x, y), canonical, comment


def _verify_p256_signature(public_point, message, signature):
    if len(signature) != 64:
        return False
    r, sig_s = int.from_bytes(signature[:32], "big"), int.from_bytes(signature[32:], "big")
    if not (1 <= r < P256_N and 1 <= sig_s < P256_N):
        return False
    z = int.from_bytes(hashlib.sha256(message).digest(), "big")
    w = pow(sig_s, P256_N - 2, P256_N)
    point = _p256_mul_add((z*w) % P256_N, (r*w) % P256_N, public_point)
    if point[2] == 0:
        return False
    zi = pow(point[2], P256_P - 2, P256_P)
    return ((point[0] * zi * zi) % P256_P) % P256_N == r


def _persist_authorized_keys():
    if not AUTHORIZED_KEYS_FILE:
        return
    target = Path(AUTHORIZED_KEYS_FILE)
    target.parent.mkdir(parents=True, exist_ok=True)
    content = "\n".join(AUTHORIZED_KEY_LINES[k] for k in sorted(AUTHORIZED_KEY_LINES)) + "\n"
    temp = str(target) + ".tmp-" + uuid.uuid4().hex[:8]
    Path(temp).write_text(content, encoding="utf-8")
    os.replace(temp, str(target))


def _load_authorized_keys(cli_lines, key_file=None, replace_file=False):
    global AUTHORIZED_KEYS, AUTHORIZED_KEY_LINES, AUTHORIZED_KEYS_FILE
    AUTHORIZED_KEYS_FILE = str(Path(key_file).resolve()) if key_file else None
    if AUTHORIZED_KEYS_FILE and Path(AUTHORIZED_KEYS_FILE).is_file() and not replace_file:
        lines = Path(AUTHORIZED_KEYS_FILE).read_text(encoding="utf-8").splitlines()
    else:
        lines = list(cli_lines or [])
    parsed, normalized = {}, {}
    for line in lines:
        if str(line).strip():
            key_id, point, canonical, _ = _parse_authorized_key(line)
            parsed[key_id], normalized[key_id] = point, canonical
    if not parsed:
        raise ValueError("at least one --authorized-key or a non-empty authorized-keys file is required")
    AUTHORIZED_KEYS, AUTHORIZED_KEY_LINES = parsed, normalized
    if AUTHORIZED_KEYS_FILE and (replace_file or not Path(AUTHORIZED_KEYS_FILE).is_file()):
        _persist_authorized_keys()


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
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-WB-Server-Instance, X-WB-Key-Id, X-WB-Timestamp, X-WB-Nonce, X-WB-Signature")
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

    def _authorized(self, method, request_target, raw_body):
        key_id = self.headers.get("X-WB-Key-Id", "").lower()
        timestamp_text = self.headers.get("X-WB-Timestamp", "")
        nonce = self.headers.get("X-WB-Nonce", "").lower()
        signature_text = self.headers.get("X-WB-Signature", "")
        server_instance = self.headers.get("X-WB-Server-Instance", "")
        if not server_instance or not key_id or not timestamp_text or not nonce or not signature_text:
            self._json(401, {"ok": False, "error": "request signature required; import an authorized private key"})
            return False
        if server_instance != SERVER_INSTANCE_ID:
            self._json(409, {"ok": False, "error": "server instance changed; refresh health and retry"})
            return False
        if not re.fullmatch(r"[0-9a-f]{24}", key_id) or not re.fullmatch(r"[0-9a-f]{32}", nonce):
            self._json(401, {"ok": False, "error": "invalid public-key id or request nonce"})
            return False
        if not re.fullmatch(r"[0-9]{13}", timestamp_text) or not re.fullmatch(r"[A-Za-z0-9_-]{86}", signature_text):
            self._json(401, {"ok": False, "error": "invalid timestamp or ECDSA signature"})
            return False
        try:
            signature = base64.urlsafe_b64decode(signature_text + "=" * ((4 - len(signature_text) % 4) % 4))
        except Exception:
            self._json(401, {"ok": False, "error": "invalid signature encoding"})
            return False
        now = time.time()
        if abs(int(now * 1000) - int(timestamp_text)) > REQUEST_SKEW_MS:
            self._json(401, {"ok": False, "error": "request timestamp expired"})
            return False
        body_hash = hashlib.sha256(raw_body).hexdigest()
        canonical = "WB-REQUEST-V1\n%s\n%s\n%s\n%s\n%s\n%s\n%s" % (
            server_instance, key_id, method.upper(), request_target, timestamp_text, nonce, body_hash
        )
        with AUTH_LOCK:
            public_point = AUTHORIZED_KEYS.get(key_id)
            if not public_point:
                self._json(403, {"ok": False, "error": "public key is not authorized"})
                return False
            if not _verify_p256_signature(public_point, canonical.encode("utf-8"), signature):
                self._json(401, {"ok": False, "error": "request signature rejected"})
                return False
            cutoff = now - NONCE_TTL
            for old_key in list(NONCES.keys()):
                if NONCES[old_key] < cutoff:
                    del NONCES[old_key]
            nonce_key = (key_id, nonce)
            if nonce_key in NONCES:
                self._json(409, {"ok": False, "error": "replayed request rejected"})
                return False
            if len(NONCES) >= MAX_NONCES:
                self._json(429, {"ok": False, "error": "request nonce capacity reached; retry later"})
                return False
            NONCES[nonce_key] = now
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
            if path != "/api/v1/health" and not self._authorized("GET", self.path, b""):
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
            if path.startswith("/api/v1/") and not self._authorized("POST", self.path, raw):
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
        if path == "/api/v1/health":
            self._json(200, {
                "ok": True, "appId": "web-bridge", "version": VERSION,
                "authRequired": True, "authMode": "ssh-p256-ecdsa-sha256",
                "pid": os.getpid(), "serverTimeMs": int(time.time() * 1000), "instanceId": SERVER_INSTANCE_ID,
                "uptimeSec": int(time.time() - STARTED),
                "os": "windows" if _is_windows() else "posix",
                "capabilities": ["filesystem", "terminal", "processes", "apps", "browser", "public-key-auth"]
            })
            return
        if path == "/api/v1/auth/keys":
            with AUTH_LOCK:
                keys = [{"id": key_id, "publicKey": AUTHORIZED_KEY_LINES[key_id],
                         "comment": " ".join(AUTHORIZED_KEY_LINES[key_id].split()[2:])}
                        for key_id in sorted(AUTHORIZED_KEY_LINES)]
            self._json(200, {"ok": True, "keys": keys})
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
        if path == "/api/v1/auth/keys/add":
            key_line = str(body.get("publicKey") or "").strip()
            label = re.sub(r"[^A-Za-z0-9._ -]", "_", str(body.get("label") or "device")).strip()[:48] or "device"
            key_id, point, canonical, _ = _parse_authorized_key(key_line)
            canonical += " webbridge:" + label
            with AUTH_LOCK:
                if key_id in AUTHORIZED_KEYS:
                    self._json(409, {"ok": False, "error": "public key is already authorized", "keyId": key_id})
                    return
                AUTHORIZED_KEYS[key_id] = point
                AUTHORIZED_KEY_LINES[key_id] = canonical
                _persist_authorized_keys()
            self._json(201, {"ok": True, "key": {"id": key_id, "publicKey": canonical, "comment": "webbridge:" + label}})
            return
        if path == "/api/v1/auth/keys/remove":
            key_id = str(body.get("keyId") or "").lower()
            with AUTH_LOCK:
                if key_id not in AUTHORIZED_KEYS:
                    self._json(404, {"ok": False, "error": "public key not found"})
                    return
                if len(AUTHORIZED_KEYS) <= 1:
                    self._json(400, {"ok": False, "error": "cannot remove the last authorized public key"})
                    return
                del AUTHORIZED_KEYS[key_id]
                del AUTHORIZED_KEY_LINES[key_id]
                _persist_authorized_keys()
            self._json(200, {"ok": True, "removedKeyId": key_id})
            return
        if path == "/api/v1/auth/keys/rename":
            key_id = str(body.get("keyId") or "").lower()
            label = re.sub(r"[^A-Za-z0-9._ -]", "_", str(body.get("label") or "device")).strip()[:48] or "device"
            with AUTH_LOCK:
                if key_id not in AUTHORIZED_KEYS:
                    self._json(404, {"ok": False, "error": "public key not found"})
                    return
                fields = AUTHORIZED_KEY_LINES[key_id].split()
                AUTHORIZED_KEY_LINES[key_id] = " ".join(fields[:2]) + " webbridge:" + label
                _persist_authorized_keys()
                updated = AUTHORIZED_KEY_LINES[key_id]
            self._json(200, {"ok": True, "key": {"id": key_id, "publicKey": updated, "comment": "webbridge:" + label}})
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
    global STATIC_ROOT, NONCES
    parser = argparse.ArgumentParser(description="Web Bridge standalone workstation")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18999)
    parser.add_argument("--root", default="")
    parser.add_argument("--authorized-key", action="append", default=[])
    parser.add_argument("--authorized-keys-file", default="")
    parser.add_argument("--replace-authorized-keys", action="store_true")
    parser.add_argument("--log-file", default="")
    args = parser.parse_args()
    if args.root:
        STATIC_ROOT = Path(args.root).resolve()
    try:
        _load_authorized_keys(args.authorized_key, args.authorized_keys_file, args.replace_authorized_keys)
    except Exception as exc:
        parser.error(str(exc))
    NONCES = {}
    _configure_log(args.log_file)
    server = ThreadingHTTPServer((args.host, args.port), BridgeHandler)
    print("[web-bridge %s] listening on http://%s:%s pid=%s auth=ssh-p256-ecdsa-sha256 keys=%s" %
          (VERSION, args.host, args.port, os.getpid(), len(AUTHORIZED_KEYS)), flush=True)
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
