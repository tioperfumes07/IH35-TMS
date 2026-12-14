"""The research engine's own login (ROUND 152.3, owner decision 12-14-2026: Option 1).

The engine is a user of the app: role ResearchEngine, one row in identity.users. It logs in like a person does, with a password
through POST /api/v1/auth/office/email-login, and the app hands it a session. That session is good for the engine's research
routes and nothing else (apps/backend/src/auth/engine-session-scope.ts); the tables' policies let it insert ledger rows, fill a
BLANK company field and add a missing person — never change or remove what is on file (migration 202617840900).

Where the password lives: on the job host only. PERFUME_ENGINE_PASSWORD in the job's environment, or the macOS login keychain
item made by engine-credential.mjs (service "ih35-perfume-research-engine"). It is never written to a file, a log or a chat,
and this module never prints it. The session the app returns is kept in memory for the run and is not saved.

This is the engine's OWN session: no person's session is read or reused, and no shared secret that acts as the owner exists.
"""
from __future__ import annotations

import json
import os
import ssl
import subprocess
import time
import urllib.error
import urllib.request

LOGIN_PATH = "/api/v1/auth/office/email-login"
ENGINE_EMAIL = "research-engine@perfume-desk.invalid"
KEYCHAIN_SERVICE = "ih35-perfume-research-engine"
KEYCHAIN_ACCOUNT = "research-engine"
SESSION_NAME = "ih35_session"
BACKOFF_SECONDS = (2, 8, 30)


class EngineLoginError(Exception):
    pass


def tls_context() -> ssl.SSLContext:
    """Certificate checking stays ON. A Python build that ships no certificate list reads the system's own (/etc/ssl/cert.pem)."""
    ctx = ssl.create_default_context()
    if not ctx.cert_store_stats().get("x509_ca") and os.path.isfile("/etc/ssl/cert.pem"):
        ctx.load_verify_locations("/etc/ssl/cert.pem")
    return ctx


def password_from_host(env=os.environ, run=subprocess.run) -> str:
    """The engine's password, from the job's environment or the login keychain. Raises if the host has none."""
    pw = env.get("PERFUME_ENGINE_PASSWORD", "")
    if pw:
        return pw
    try:
        r = run(["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"], capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError) as e:
        raise EngineLoginError(f"no engine password on this host: {type(e).__name__}") from None
    if r.returncode != 0 or not r.stdout.strip():
        raise EngineLoginError("no engine password on this host: run scripts/perfume-research/engine-credential.mjs once (README-engine.md, 'The engine's login')")
    return r.stdout.strip()


class EngineSession:
    """Logs in as the engine and calls the app. `opener(request, timeout)` is urllib's by default; tests pass their own."""

    def __init__(self, base: str, password: str, origin: str = "", email: str = ENGINE_EMAIL, opener=None, sleep=time.sleep):
        if not base or not password:
            raise EngineLoginError("the engine needs the API address and its own password")
        self.base, self.email, self._password = base.rstrip("/"), email, password
        # The app refuses a session request that names no page of its own; the engine names the app's address.
        self.origin = origin or self.base
        if opener is None:
            ctx = tls_context()
            opener = lambda req, timeout: urllib.request.urlopen(req, timeout=timeout, context=ctx)  # noqa: E731
        self._open = opener
        self.sleep = sleep
        self._session = ""

    def _request(self, method: str, path: str, body: dict | None, with_session: bool):
        headers = {"Content-Type": "application/json", "Origin": self.origin}
        if with_session and self._session:
            headers["Cookie"] = f"{SESSION_NAME}={self._session}"
        data = json.dumps(body).encode() if body is not None else None
        return urllib.request.Request(self.base + path, data=data, method=method, headers=headers)

    def login(self) -> None:
        try:
            with self._open(self._request("POST", LOGIN_PATH, {"email": self.email, "password": self._password}, False), 60) as r:
                given = r.headers.get_all("Set-Cookie") or []
        except urllib.error.HTTPError as e:
            raise EngineLoginError(f"the engine's login was refused (HTTP {e.code})") from None
        except urllib.error.URLError as e:
            raise EngineLoginError(f"the app could not be reached for the engine's login: {e.reason}") from None
        for line in given:
            first = line.split(";", 1)[0].strip()
            if first.startswith(SESSION_NAME + "="):
                self._session = first.split("=", 1)[1]
                return
        raise EngineLoginError("the app answered the login without a session")

    def call(self, method: str, path: str, body: dict | None = None) -> dict:
        """One request as the engine. Waits and retries on 429; logs in again once if the session ended."""
        if not self._session:
            self.login()
        again = True
        for wait in (*BACKOFF_SECONDS, None):
            try:
                with self._open(self._request(method, path, body, True), 60) as r:
                    return json.loads(r.read().decode() or "{}")
            except urllib.error.HTTPError as e:
                if e.code == 429 and wait is not None:
                    self.sleep(wait)
                    continue
                if e.code == 401 and again:
                    again = False
                    self.login()
                    continue
                raise
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                # ROUND 165.3: a TLS handshake that timed out killed two runs at 22:4x UTC. A network failure is waited out like a
                # 429 (the same back-off); a repeated write is safe: fill-blank / add-person answer "already decided", the ledger
                # stores a fact once.
                if wait is None:
                    raise
                self.sleep(wait)
                continue
        return {}

    def whoami(self) -> dict:
        """{'role': 'ResearchEngine', 'enabled': bool} — enabled False means the owner switched the engine off."""
        return self.call("GET", "/api/v1/perfume/research/engine/whoami")


def from_host(api_base: str = "", env=os.environ) -> EngineSession:
    base = api_base or env.get("PERFUME_API_BASE", "")
    return EngineSession(base, password_from_host(env), origin=env.get("PERFUME_APP_ORIGIN", ""))
