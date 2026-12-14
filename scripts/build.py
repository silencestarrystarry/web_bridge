#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build a single-file server bundle containing the static workstation UI."""
import base64
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERVER = ROOT / "server" / "wb_server.py"
OUTPUTS = [ROOT / "dist" / "wb_server.py", ROOT / "dist" / "wb_server-hmac-v1.py"]


def main():
    bundle = {
        "index.html": (ROOT / "index.html").read_text(encoding="utf-8"),
        "web/app.css": (ROOT / "web" / "app.css").read_text(encoding="utf-8"),
        "web/auth.js": (ROOT / "web" / "auth.js").read_text(encoding="utf-8"),
        "web/app.js": (ROOT / "web" / "app.js").read_text(encoding="utf-8"),
    }
    encoded = base64.b64encode(
        json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).decode("ascii")
    source = SERVER.read_text(encoding="utf-8")
    marker = 'UI_BUNDLE_B64 = "__WB_UI_BUNDLE__"'
    if marker not in source:
        raise SystemExit("bundle marker missing from server/wb_server.py")
    output = source.replace(marker, 'UI_BUNDLE_B64 = "' + encoded + '"')
    for destination in OUTPUTS:
        destination.parent.mkdir(parents=True, exist_ok=True)
        with destination.open("w", encoding="utf-8", newline="\n") as handle:
            handle.write(output)
        print("Built %s (%d bytes, embedded assets: %d)" % (destination, destination.stat().st_size, len(bundle)))


if __name__ == "__main__":
    main()
