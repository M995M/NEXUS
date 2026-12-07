#!/usr/bin/env python3
"""Read-only local HTTP fixture for NEXUS, with byte ranges and two mirrors."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import hashlib, json, re, time

ROOT = Path(__file__).resolve().parent
MANIFEST = json.loads((ROOT / "manifest.json").read_text())
FILES = {}
for part in MANIFEST["parts"]:
    data = (ROOT / part["filename"]).read_bytes()
    if len(data) != part["size"] or hashlib.sha256(data).hexdigest() != part["checksum"]:
        raise SystemExit("Corrupt demo fixture: " + part["filename"])
    for mirror in ("a", "b"):
        FILES["/" + mirror + "/" + part["filename"]] = data

class Handler(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.serve(head=True)

    def do_GET(self):
        self.serve(head=False)

    def serve(self, head):
        if self.path not in FILES:
            self.send_error(404)
            return
        data = FILES[self.path]
        lo, hi = 0, len(data) - 1
        status = 200
        header = self.headers.get("Range")
        if header:
            m = re.fullmatch(r"bytes=(\d+)-(\d*)", header)
            if not m or int(m[1]) >= len(data) or (m[2] and int(m[2]) < int(m[1])):
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{len(data)}")
                self.end_headers()
                return
            lo, hi = int(m[1]), min(int(m[2]), hi) if m[2] else hi
            status = 206
        self.send_response(status)
        self.send_header("Content-Type","application/octet-stream")
        self.send_header("Content-Length",str(hi-lo+1))
        self.send_header("Accept-Ranges","bytes")
        self.send_header("ETag",'"'+hashlib.sha256(data).hexdigest()+'"')
        if status == 206:
            self.send_header("Content-Range",f"bytes {lo}-{hi}/{len(data)}")
        self.end_headers()
        if not head:
            try:
                for i in range(lo,hi+1, 16384):
                    self.wfile.write(data[i:min(hi+1,i+16384)])
                    self.wfile.flush()
                    # Enough time to exercise pause/resume during preview.
                    time.sleep(.04)
            except (BrokenPipeError, ConnectionResetError):
                pass

if __name__ == "__main__":
    print("NEXUS local demo: listening on 127.0.0.1:8766",flush=True)
    ThreadingHTTPServer(("127.0.0.1",8766),Handler).serve_forever()
