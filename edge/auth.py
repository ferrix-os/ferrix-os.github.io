#!/usr/bin/env python3
"""Certbot manual auth hook for the locked Ferrix live-host image."""
from pathlib import Path
import hashlib, hmac, http.client, os, re, time

HOST = "live.ferrix-os.org"

def ticket(key, token, until):
    data = f"ferrix-acme-v1\n{token}\n{until}".encode("ascii")
    mac = hmac.new(key, data, hashlib.sha256).hexdigest()
    return f"/acme-ticket/{token}/{until}/{mac}"

def read(path):
    client = http.client.HTTPConnection(HOST, 80, timeout=6)
    try:
        client.request("GET", path, headers={"Connection":"close"})
        reply = client.getresponse()
        if reply.status != 200:
            raise RuntimeError(f"Ferrix returned HTTP {reply.status}")
        return reply.read(256)
    finally:
        client.close()

def main():
    home = Path(__file__).resolve().parent
    if os.environ.get("CERTBOT_IDENTIFIER", os.environ.get("CERTBOT_DOMAIN")) != HOST:
        raise ValueError("Unexpected ACME identifier")
    token = os.environ["CERTBOT_TOKEN"]
    if not re.fullmatch(r"[a-zA-Z0-9_-]{43}", token):
        raise ValueError("Unsupported challenge")
    expected = token + "." + (home / "account.txt").read_text().strip()
    if expected != os.environ["CERTBOT_VALIDATION"]:
        raise ValueError("Account mismatch")
    key = (home / "acme.key").read_bytes()
    if len(key) != 32 or not any(key) or read(ticket(key, token, int(time.time())+600)) != b"ready":
        raise RuntimeError("Proof registration failed")
    if read("/.well-known/acme-challenge/" + token) != expected.encode():
        raise RuntimeError("Proof not visible")

if __name__ == "__main__":
    main()
