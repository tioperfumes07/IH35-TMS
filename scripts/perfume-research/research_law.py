#!/usr/bin/env python3
"""TIO contact-research law, the canonical checks (ROUND 174.2). One copy; every lane, the judge and the extractor import it,
and the CI guards run its case tables (scripts/verify-no-name-from-address.mjs, scripts/verify-prospect-scope.mjs).

L2  name_from_address(name, emails)   a company or person name that IS the local part or the domain of one of its own
                                       addresses is not a name ("_contabilidad.perfumeria@gmail.com" is not "Contabilidad
                                       Perfumeria"; "danhera.com" is not "Danhera").
L9  address_scope(email)              'junk' | 'out' | 'in' | 'unknown' for ONE address. Junk and out-of-scope are judged PER
                                       ADDRESS: company_scope() keeps a real business and drops only its bad addresses
                                       (the per-company bug cost MB Fragrances and Notino). Every domain token is ANCHORED
                                       to a whole label word: bare "uber" matched inside "Maubert", "spectrum" matched
                                       Spectrum Cosmetics.
"""
from __future__ import annotations

import re
import unicodedata

# ---------------------------------------------------------------- L2

def _letters(text: str) -> str:
    t = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", t)


def _label(domain: str) -> str:
    parts = (domain or "").lower().split(".")
    while len(parts) > 2 and (parts[-2] in ("com", "co", "net", "org", "gob", "edu", "ac") or len(parts[-1]) == 2 and parts[-2] in ("com", "co", "net", "org")):
        parts = parts[:-1]
    return parts[-2] if len(parts) >= 2 else parts[0]


# L2/L11: page text that is not a name — boilerplate, UI strings, code words and places (the stopped person extractor
# proposed exactly these: "Santa Cruz", "Order Confirmation", "Middle East", "Legal Notice", "Boolean Number String")
BOILERPLATE_WORD = {"order", "orders", "confirmation", "legal", "notice", "boolean", "number", "string", "privacy", "policy",
    "terms", "conditions", "shipping", "returns", "refund", "cart", "checkout", "account", "login", "password", "subscribe",
    "newsletter", "cookie", "cookies", "copyright", "rights", "reserved", "contact", "about", "home", "menu", "search", "page",
    "error", "null", "undefined", "true", "false", "object", "array", "function", "customer", "service", "support", "sales",
    "department", "office", "headquarters", "store", "locator", "click", "here", "more", "read", "view", "details", "track",
    "payment", "invoice", "quote", "request", "form", "submit", "email", "phone", "fax", "address", "notification", "update"}
PLACE = {"santa cruz", "middle east", "north america", "south america", "latin america", "central america", "united states",
         "united kingdom", "new york", "los angeles", "san antonio", "san diego", "san francisco", "las vegas", "hong kong",
         "nuevo laredo", "ciudad juarez", "puerto rico", "costa rica", "el paso", "san jose", "santo domingo", "buenos aires",
         "rio grande", "corpus christi", "saudi arabia", "south africa", "new jersey", "new mexico", "north carolina",
         "south carolina", "west virginia", "dubai uae", "abu dhabi", "tel aviv", "mexico city"}


def not_a_name(name: str) -> str:
    """'' when the text could be a person's or business's name; else why it is page text."""
    n = re.sub(r"\s+", " ", unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()).strip(" .,")
    if n in PLACE:
        return f"'{name}' is a place, not a name"
    w = re.findall(r"[a-z]+", n)
    if w and sum(1 for x in w if x in BOILERPLATE_WORD) * 2 > len(w):
        return f"'{name}' is page boilerplate, not a name"
    return ""


def _printed(name: str, evidence: str) -> bool:
    """The evidence prints the name AS WRITTEN (its own spacing), with every address removed first."""
    if not evidence or len((name or "").split()) < 2:
        return False
    ev = re.sub(r"[^\s<>()\[\]\"',;]+@[^\s<>()\[\]\"',;]+", " ", evidence)
    fold = lambda t: re.sub(r"\s+", " ", unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode().lower())
    return fold(name).strip() in fold(ev)


def name_from_address(name: str, emails, evidence: str = "") -> str:
    """'' when the name is not read off an address; else which part of which address it is. A name that happens to equal
    its address is kept only when the evidence prints it as written apart from the address (a signature "Lorena Gudiño"
    above lorenagudino@...) — never when the only place it appears is the address itself."""
    if (why := not_a_name(name)):
        return why
    n = _letters(name)
    if not n or _printed(name, evidence):
        return ""
    for e in emails or ():
        e = (e or "").strip().lower()
        if "@" not in e:
            continue
        local, dom = e.split("@", 1)
        if n in (_letters(e), _letters(local), _letters(dom), _letters(_label(dom))):
            return f"the name is the {'local part' if n == _letters(local) else 'domain'} of {e}"
        stripped = re.sub(r"\d+$", "", _letters(local))
        if len(stripped) >= 4 and n == stripped:
            return f"the name is the local part of {e}"
    return ""


# ---------------------------------------------------------------- L9

JUNK_LOCAL = re.compile(r"^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|abuse|privacy|unsubscribe|"
                        r"newsletter|news|notifications?|alerts?|webmaster|hostmaster|leave-|messages\.)", re.I)
JUNK_DOMAIN = re.compile(r"(^|\.)(example|domain|address|sentry|wixpress|sentry-next)\.(com|io|net)$", re.I)
MACHINE_LOCAL = re.compile(r"[0-9a-f]{20,}|^[0-9a-f]{16,}$", re.I)
# out of scope: whole tokens of the domain or the company name (split on . - _ and spaces), never a substring
OUT_TOKENS = {
    "freight", "freightliner", "logistics", "logistica", "logistic", "trucking", "truckload", "transport", "transportation",
    "transportes", "transporte", "carrier", "carriers", "cargo", "dispatch", "drayage", "brokerage", "customsbroker",
    "aduana", "aduanal", "aduanas", "agenciaaduanal", "customs", "payroll", "staffing", "temps", "recruiting", "legal", "law",
    "lawfirm", "attorney", "attorneys", "abogados", "accounting", "cpa", "cpas", "contadores", "tax", "jbhunt", "landstar",
    "schneider", "werner", "coyote", "uber", "uberfreight", "echo", "tql", "xpo", "chrobinson", "convoy", "loadsmart", "dat",
    "truckstop", "ih35", "ih35trucking", "usmca",
}
IN_TOKENS = {"perfume", "perfumes", "perfumeria", "perfumery", "parfum", "parfums", "parfumerie", "profumeria", "fragrance",
             "fragrances", "cosmetic", "cosmetics", "cosmeticos", "beauty", "belleza", "dutyfree", "duty", "wholesale", "mayoreo",
             "import", "imports", "importadora", "export", "exports", "distribution", "distributor", "distribuidora", "trading"}
# glued labels ("mbfragrances", "spectrumcosmetics"): an in-scope word INSIDE the label counts; an out word never does
IN_STEMS = re.compile(r"perfum|parfum|profum|fragranc|fragranz|cosmet|beaut|dutyfree|wholesale|distribu|import", re.I)
# glued out-of-scope stems, only when no in-scope stem is in the same label; long stems only (never "uber", "echo", "dat")
OUT_STEMS = re.compile(r"freight|logistic|trucking|truckload|transport|drayage|aduanal|customsbroker|payroll|staffing", re.I)


def tokens(text: str) -> set[str]:
    t = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return set(re.findall(r"[a-z0-9]+", t))


def address_scope(email: str) -> str:
    e = (email or "").strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", e):
        return "junk"
    local, dom = e.split("@", 1)
    if JUNK_LOCAL.match(local) or JUNK_DOMAIN.search(dom) or MACHINE_LOCAL.search(local):
        return "junk"
    dt = tokens(dom.replace("-", " ").replace("_", " "))
    if dt & OUT_TOKENS:
        return "out"
    if dt & IN_TOKENS or IN_STEMS.search(_label(dom)):
        return "in"
    if OUT_STEMS.search(_label(dom)):
        return "out"
    return "unknown"


class _OutMatcher:
    """A drop-in for the old unanchored TRUCKING regex: .search(text) is true only for WHOLE out-of-scope tokens or a long
    glued stem (freight, logistic, transport ...) — never "uber" inside "Maubert"."""
    def search(self, text: str) -> bool:
        t = tokens((text or "").replace(".", " ").replace("-", " ").replace("_", " "))
        return bool(t & OUT_TOKENS) or (bool(OUT_STEMS.search(_letters(text))) and not IN_STEMS.search(_letters(text)))


OUT = _OutMatcher()


def company_scope(name: str, emails) -> tuple[str, list[str], list[tuple[str, str]]]:
    """(scope, kept addresses, [(dropped address, why)]). The company is never dropped for ONE bad address."""
    kept, dropped = [], []
    for e in emails or ():
        s = address_scope(e)
        (dropped.append((e, s)) if s in ("junk", "out") else kept.append(e))
    nt = tokens(name)
    if nt & IN_TOKENS or IN_STEMS.search(_letters(name)) or any(address_scope(e) == "in" for e in kept):
        scope = "in"
    elif nt & OUT_TOKENS or OUT_STEMS.search(_letters(name)) or (emails and not kept and any(w == "out" for _, w in dropped)):
        scope = "out"
    else:
        scope = "unknown"
    return scope, kept, dropped


# case tables the CI guards execute (python3 research_law.py --selftest)
NAME_CASES = [
    ("Contabilidad Perfumeria", ["_contabilidad.perfumeria@gmail.com"], True),
    ("Danhera", ["sales@danhera.com"], True),
    ("danhera.com", ["sales@danhera.com"], True),
    ("Chandwani Satish", ["chandwani.satish@gmail.com"], True),
    ("Jsdutyfreeagents", ["direccion@jsdutyfreeagents.com"], True),
    ("Baba Perfumes Inc.", ["babaperfumes@gmail.com"], False),
    ("Jerry Grossman", ["grossmanmdse@aol.com"], False),
    ("JS International Duty Free Agents", ["direccion@jsdutyfreeagents.com"], False),
]
L11_CASES = ["Santa Cruz", "Order Confirmation", "Middle East", "Legal Notice", "Boolean Number String"]   # all refused
NAME_EVIDENCE_CASES = [  # (name, emails, evidence text, refused?)
    ("Lorena Gudiño", ["lorenagudino@magnaperfumes.com"], "Saludos\nLorena Gudiño\nMagna Perfumes\nlorenagudino@magnaperfumes.com", False),
    ("Ana Ruiz", ["ana.ruiz@gmail.com"], "To: <ana.ruiz@gmail.com>", True),
    ("Contabilidad Perfumeria", ["_contabilidad.perfumeria@gmail.com"], "From: _contabilidad.perfumeria@gmail.com", True),
]
SCOPE_CASES = [  # (name, emails, expected scope, expected kept)
    ("MB Fragrances", ["noreply@mbfragrances.com", "sales@mbfragrances.com"], "in", ["sales@mbfragrances.com"]),
    ("Notino", ["newsletter@notino.com", "b2b@notino.com"], "unknown", ["b2b@notino.com"]),
    ("Maubert", ["contact@maubert.fr"], "unknown", ["contact@maubert.fr"]),
    ("Spectrum Cosmetics", ["info@spectrumcosmetics.us"], "in", ["info@spectrumcosmetics.us"]),
    ("Border Freight Inc", ["dispatch@borderfreight.com"], "out", []),
    ("Uber Freight", ["ops@uber-freight.com"], "out", []),
    ("Superb Beauty", ["info@superbbeauty.com"], "in", ["info@superbbeauty.com"]),
    ("Perfumes Paris", ["ventas@perfumesparis.mx", "ops@tql.com"], "in", ["ventas@perfumesparis.mx"]),
]


def selftest() -> int:
    bad = []
    for name, emails, want in NAME_CASES:
        if bool(name_from_address(name, emails)) != want:
            bad.append(f"L2 {name!r} {emails}: expected {'refused' if want else 'kept'}")
    for name in L11_CASES:
        if not name_from_address(name, [], ""):
            bad.append(f"L2/L11 {name!r}: page text passed as a name")
    for keep in ["Jerry Grossman", "Lorena Gudiño", "Baba Perfumes Inc.", "Santa Cruz Perfumes"]:
        if not_a_name(keep):
            bad.append(f"L2/L11 {keep!r}: a real name refused")
    for name, emails, ev, want in NAME_EVIDENCE_CASES:
        if bool(name_from_address(name, emails, ev)) != want:
            bad.append(f"L2 {name!r} with evidence: expected {'refused' if want else 'kept'}")
    for name, emails, scope, kept in SCOPE_CASES:
        s, k, _ = company_scope(name, emails)
        if s != scope or k != kept:
            bad.append(f"L9 {name!r}: got ({s}, {k}) expected ({scope}, {kept})")
    for b in bad:
        print("FAIL", b)
    total = len(NAME_CASES) + len(NAME_EVIDENCE_CASES) + len(SCOPE_CASES) + len(L11_CASES) + 4
    print(f"research_law selftest: {total - len(bad)}/{total} cases pass")
    return 1 if bad else 0


if __name__ == "__main__":
    import sys
    sys.exit(selftest() if "--selftest" in sys.argv else 0)
