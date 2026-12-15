"""L11 — the yield gate every research lane runs under (owner, told twice: stop low-yield lanes; ROUND 174.3).

  * YieldGate: a lane records each ATTEMPT (a company or address actually tried — a call that failed on the network is not an
    attempt) and whether it gave a VERIFIED value. After `check_at` attempts (at most 100), and at every attempt after, the lane
    stops when verified / attempts is under `min_yield` (at least 10%). An owner order (OWNER_ORDER_FILE) lets it continue.
  * require_owner_order: a lane the owner STOPPED runs only with an owner order file naming it.

Guard: scripts/verify-lane-yield-gate.mjs.
"""
from __future__ import annotations

import os

MIN_YIELD = 0.10
CHECK_AT = 100

# Stopped by the owner's order — never restarted without a new written order naming the lane.
STOPPED = {
    "google_place_lane": "Google Places address lane — he does not need addresses (12-14 16:55 CT)",
    "name_place_search": "paid name / website search — 2 websites in 445",
    "facebook_company_search": "Facebook company search — 17 companies, 0 matches",
    "google_phone_search": "Google by phone number — caller-ID pages, not evidence",
}


def owner_order(lane: str, env=os.environ) -> str | None:
    """The owner's written order file for this lane, when there is one: OWNER_ORDER_FILE must exist and name the lane."""
    path = env.get("OWNER_ORDER_FILE", "")
    if not path or not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8", errors="ignore") as f:
        return path if lane in f.read() else None


def require_owner_order(lane: str, env=os.environ) -> None:
    if lane in STOPPED and not owner_order(lane, env):
        raise SystemExit(f"STOPPED by the owner: {STOPPED[lane]}. Set OWNER_ORDER_FILE to his written order naming '{lane}' to run it.")


class YieldGate:
    def __init__(self, lane: str, check_at: int = CHECK_AT, min_yield: float = MIN_YIELD, env=os.environ):
        self.lane, self.check_at, self.min_yield = lane, min(int(check_at), CHECK_AT), max(float(min_yield), MIN_YIELD)
        self.attempts = self.verified = 0
        self.ordered = owner_order(lane, env)

    def record(self, attempted: bool, verified: bool) -> None:
        if attempted:
            self.attempts += 1
            self.verified += 1 if verified else 0

    def stop(self) -> str | None:
        """Why the lane must stop now, or None."""
        if self.ordered or self.attempts < self.check_at or self.verified >= self.min_yield * self.attempts:
            return None
        return f"{self.lane}: yield {self.verified}/{self.attempts} under {self.min_yield:.0%} — stopped (L11)"

    def per_100(self) -> float:
        return round(100 * self.verified / self.attempts, 1) if self.attempts else 0.0
