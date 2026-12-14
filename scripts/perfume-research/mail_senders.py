#!/usr/bin/env python3
"""mail_senders.py — who wrote to the owner's perfume mailboxes about quotes, offers, orders and introductions (ROUND 151.1).

Owner 12-14: "check every email from tioperfumes07, jpm, acct, tio-perfumes, jorges-perfumes, direccion operaciones,
compras, etc. that had a message urgent quote, new contact, please quote, needs list ... so we could accurately create
those profiles or merge them."

It reads a COPY of the Mail index (never the live file, never anything under ~/Library/Mail) and uses only subjects,
addresses, display names and dates. No message body is opened. It writes two files outside the repo and nothing else.

  1. ACCOUNTS  every mail account on the Mac and the address it sends from; the perfume ones are those whose address
               has one of the owner's local parts or sits at a perfume domain.
  2. MESSAGES  received in those accounts (the sender is not one of the owner's own addresses) with a subject about a
               quote, a price list, an offer, an order, an invoice, a payment or an introduction. One message counted once.
  3. SENDERS   one row per sender address; bulk senders are set apart, not dropped.
  4. MATCH     against the company export and the people list: exists complete / exists incomplete / person missing
               at a known company / not in the app. Free-mail senders match on the exact email only.

Usage:
  python3 -I scripts/perfume-research/mail_senders.py --db "<copy of Envelope Index>"
"""
import argparse, collections, datetime, json, os, re, sqlite3, sys

APPL = os.path.expanduser("~/Downloads/_claude-work/applists")
ROUND = "151-1"
LOCAL_PARTS = ("tioperfumes07", "jpm", "acct", "tio-perfumes", "jorges-perfumes", "direccion", "direccion.operaciones", "direccionoperaciones",
               "operaciones", "compras", "ventas", "linea-jpm", "lineajpm")
EXPECTED = ("tioperfumes07", "jpm", "acct", "tio-perfumes", "jorges-perfumes", "direccionoperaciones", "operaciones", "compras", "ventas")
FREE = {"gmail.com", "hotmail.com", "outlook.com", "yahoo.com", "yahoo.com.mx", "live.com", "live.com.mx", "icloud.com", "me.com", "mac.com", "aol.com", "msn.com",
        "hotmail.es", "outlook.es", "prodigy.net.mx", "ymail.com", "protonmail.com", "qq.com", "163.com", "126.com", "mail.com", "gmx.com", "yahoo.es", "hotmail.fr",
        "yahoo.fr", "yahoo.co.uk", "hotmail.co.uk", "googlemail.com", "rocketmail.com", "att.net", "sbcglobal.net", "comcast.net", "verizon.net", "bellsouth.net"}
BULK_ADDR = re.compile(r"(^|[._\-+])(no[._\-]?reply|do[._\-]?not[._\-]?reply|donotreply|newsletter|news|mailer|mailer-daemon|postmaster|notifications?|notify|alerts?|bounce[s]?|marketing|promo(tions)?|updates?|digest|automated|system|robot|auto)([._\-+]|@)"
                       r"|ccsend|constantcontact|mailchimp|mcsv\.net|mcdlv|sendgrid|amazonses|mailgun|hubspot|klaviyo|sendinblue|brevo|mailerlite|campaign-?monitor|cmail\d*\.|rsgsv|e\.[a-z0-9-]+\.com$|bounce|facebookmail|linkedin\.com|google\.com$|intuit\.com|quickbooks|paypal|shopify|ebay\.|amazon\.|ups\.com|fedex\.com|dhl\.com|usps\.", re.I)
BULK_SAME_SUBJECT = 50

ASK_WORD = r"(please|pls|plz|urgent|urgente|need|needs|needed|request|requesting|require|send|looking for|interested|solicit\w*|necesit\w*|favor|requiero|requerim\w*|busco|buscamos|inquiry|enquiry|consulta)"
QUOTE = r"(quote|quotation|cotiza\w*|cotizar|price ?list|lista de precios?|precios?|prices?|list|lista|rfq)"
RULES = [
    ("introduction", re.compile(r"\b(new contact|nuevo contacto|new customer|nuevo cliente|new client|introduction|introducing|introducci[oó]n|presentaci[oó]n|company profile|perfil de (la )?empresa|nice to meet|pleasure to meet)\b", re.I)),
    ("they_ask_us", re.compile(rf"\b(rfq|quote request|request for (a )?(quote|quotation|price)|solicitud de cotizaci[oó]n|urgent quote|please quote|needs? list)\b|\b{ASK_WORD}\b.{{0,40}}\b{QUOTE}\b|\b{QUOTE}\b.{{0,25}}\b(request|needed|please|urgent|urgente|solicitud)\b", re.I)),
    ("they_offer_us", re.compile(r"\b(offers?|oferta[s]?|stock ?list|stock offer|available stock|availability|disponibilidad|disponible[s]?|price ?list|lista de precios?|new arrivals?|special price[s]?|promoci[oó]n|promo|closeout|liquidaci[oó]n|wholesale list|inventory list|inventario)\b", re.I)),
    ("order_to_us", re.compile(r"\b(purchase order|orden de compra|P\.?O\.?\s?#?\s?\d+|pedido|new order|order request|my order|our order|nuestro pedido|mi pedido)\b|\bPO\b", re.I)),
    ("invoice_to_us", re.compile(r"\b(invoice|factura|proforma|pro-forma|statement|estado de cuenta|your order|order confirmation|confirmaci[oó]n de (su )?pedido|order #?\d+)\b", re.I)),
    ("payment", re.compile(r"\b(payment|pago[s]?|wire|transfer(encia)?|remittance|remesa|deposit|dep[oó]sito|comprobante)\b", re.I)),
    ("quote_direction_unclear", re.compile(r"\b(quote|quotation|cotizaci[oó]n|cotizaciones|cotizar)\b", re.I)),
    ("order_direction_unclear", re.compile(r"\b(orders?|orden)\b", re.I)),
]
CLASSES = [k for k, _ in RULES]
# A sender is a TRADE sender when at least one subject is about a quote, a price list, an offer, an introduction or an order
# placed with us. A sender with only invoice / payment / "order" subjects is BILLING ONLY (banks, carriers, insurers, utilities
# land there): kept in the file, counted apart.
TRADE = {"they_ask_us", "they_offer_us", "introduction", "quote_direction_unclear", "order_to_us"}
SIGNAL = {"they_ask_us": "customer", "order_to_us": "customer", "they_offer_us": "vendor", "invoice_to_us": "vendor"}


def classify(subject: str) -> str | None:
    """The first rule the subject meets, in the order above; None when it is about none of them."""
    s = re.sub(r"^\s*((re|rv|fw|fwd|tr|enc)\s*:\s*)+", "", subject or "", flags=re.I)
    for name, pat in RULES:
        if name == "order_to_us" and re.search(r"\bPO\b", s) and not re.search(r"\bPO\b", s.replace("po", "").replace("Po", "")):
            continue                     # "po" in lower case is a Spanish word fragment, not a purchase order
        if pat.search(s):
            return name
    return None


def is_bulk_address(addr: str) -> bool:
    return bool(BULK_ADDR.search(addr or ""))


def domain_of(addr: str) -> str:
    return (addr or "").rsplit("@", 1)[-1].lower().strip() if "@" in (addr or "") else ""


def clean_addr(a: str) -> str:
    return (a or "").strip().strip("'\"<> ").lower()


def open_copy(path: str) -> sqlite3.Connection:
    real = os.path.realpath(os.path.expanduser(path))
    if os.path.realpath(os.path.expanduser("~/Library/Mail")) in real:
        raise SystemExit("refused: give a COPY of the index, never the file under ~/Library/Mail")
    return sqlite3.connect(f"file:{real}?mode=ro", uri=True)


def account_of(url: str) -> str:
    m = re.match(r"^[a-z]+://([^/]+)/", url or "")
    return m.group(1) if m else ""


def accounts(db) -> dict:
    """account id -> {address, others, mailboxes[], messages}. The address is the one most messages of its Sent folders come from."""
    boxes = collections.defaultdict(list)
    for rid, url, total in db.execute("select ROWID, url, total_count from mailboxes"):
        if account_of(url):
            boxes[account_of(url)].append((rid, url, total))
    out = {}
    for acct, bs in boxes.items():
        sent = [rid for rid, url, _ in bs if re.search(r"sent|enviad", url, re.I)]
        tally = collections.Counter()
        if sent:
            q = ",".join(str(i) for i in sent)
            for addr, n in db.execute(f"select lower(a.address), count(*) from messages m join addresses a on a.ROWID = m.sender where m.mailbox in ({q}) group by 1"):
                tally[clean_addr(addr)] += n
            for addr, n in db.execute(f"select lower(a.address), count(*) from labels l join messages m on m.ROWID = l.message_id join addresses a on a.ROWID = m.sender where l.mailbox_id in ({q}) group by 1"):
                tally[clean_addr(addr)] += n
        top = tally.most_common(4)
        out[acct] = {"address": top[0][0] if top else "", "others": [a for a, n in top[1:] if n >= 20], "mailboxes": [rid for rid, _, _ in bs]}
    return out


def is_perfume_address(addr: str, domains: set[str]) -> bool:
    local, dom = addr.split("@")[0], domain_of(addr)
    return dom in domains or local in LOCAL_PARTS or "perfume" in addr


def perfume_domains(accts: dict) -> set[str]:
    """Own domains (not free mail) of the accounts whose address carries one of the owner's local parts."""
    return {domain_of(a["address"]) for a in accts.values() if a["address"].split("@")[0] in LOCAL_PARTS and domain_of(a["address"]) not in FREE}


def messages(db, accts: dict, own: set[str], domains: set[str]):
    """Matching received messages of the given accounts, each once (the same message sits in several folders and accounts)."""
    seen = {}
    for acct, a in accts.items():
        q = ",".join(str(i) for i in a["mailboxes"])
        for gid, prefix, subject, sender, comment, date, listed in db.execute(
                f"select m.global_message_id, coalesce(m.subject_prefix,''), s.subject, lower(ad.address), ad.comment, m.date_received, "
                f"coalesce(m.unsubscribe_type,0) > 0 "
                f"from messages m join subjects s on s.ROWID = m.subject join addresses ad on ad.ROWID = m.sender where m.mailbox in ({q})"):
            sender = clean_addr(sender)
            if not sender or "@" not in sender or sender in own or domain_of(sender) in domains or re.search(r"tio-?perfume", sender):
                continue                 # the owner's own addresses, his domains, and staff addresses that carry the shop's name
            full = f"{prefix}{subject}"
            cls = classify(full)
            if not cls:
                continue
            if gid in seen:
                seen[gid]["received_by"].add(a["address"]); continue
            seen[gid] = {"sender": sender, "name": (comment or "").strip().strip("'\""), "subject": full.strip(), "date": date, "class": cls, "received_by": {a["address"]}, "list": bool(listed)}
    return list(seen.values())


# Not a vendor and not a customer: the owner's own people and the services every business has. Read from the company name,
# its mail domains and the names its senders used. A name that says perfume / fragrance / cosmetics is never flagged here.
PERFUME_NAME = re.compile(r"perfum|parfum|fragranc|fraganc|cosmet|cosm[eé]tic|beauty|belleza|scent|aroma|esencia", re.I)
STAFF = re.compile(r"tio-?perfume|tiop(mx|scanner)?\b|tiopmx|ih35|usmca-?freight|(^|[ ._\-])jpm([._\-@]|$)|linea-?jpm", re.I)
NOT_BUSINESS = [   # whole words, on the company name and on the words of its own mail domain
    ("accountant", re.compile(r"\b(cpa|cpas|contador(es)?|contadur[ií]a|contable|contabilidad|accountants?|accounting|bookkeeping|auditor(es)?)\b", re.I)),
    ("lawyer", re.compile(r"\b(abogad[oa]s?|attorneys?|law|lawyers?|legal|notar[ií]a|notary|jur[ií]dic[oa])\b", re.I)),
    ("bank / finance", re.compile(r"\b(bank|banks|banco|banorte|bbva|santander|hsbc|scotiabank|banamex|citibank|citi|chase|ibc|pnc|amex|capital|credit|cr[eé]dito|financial|financiera|finance|factoring|leasing|mortgage|monex|payroll|stripe|paypal|intuit|quickbooks)\b|wells ?fargo|american express|mercado ?pago", re.I)),
    ("insurance", re.compile(r"\b(insurance|seguros|aseguradora|gnp|axa)\b", re.I)),
    ("carrier / customs / logistics", re.compile(r"\b(freight|logistics?|log[ií]stica|transport|transportes|transportation|trucking|cargo|forwarding|forwarders?|aduanal(es)?|aduanas?|customs|paqueter[ií]a|mensajer[ií]a|dhl|fedex|ups|estafeta|usps|airlines?|aerol[ií]neas?)\b|customs? broker", re.I)),
    ("utility / telecom / software", re.compile(r"\b(telcel|telmex|cfe|verizon|telecom|google|microsoft|apple|adobe|godaddy|software|hosting|kyocera|xerox)\b|t-mobile", re.I)),
    ("government", re.compile(r"\b(sat|imss|infonavit|county|secretar[ií]a|municipio|gobierno|government)\b|city of ", re.I)),
    ("landlord / property / travel", re.compile(r"\b(inmobiliaria|realty|storage|hotel|hoteles|resort|travel|viajes)\b|real estate|country club", re.I)),
]
GOV_DOMAIN = re.compile(r"\.gob\.mx$|\.gov$|\.gov\.[a-z]{2}$", re.I)


# Staff who write from a private address (owner 12-14: an employee on free mail was read as a vendor). The addresses are
# personal data, so they live in a file outside the repo: a JSON list of addresses, or of {"email": ...} rows.
STAFF_FILE = os.environ.get("PERFUME_STAFF_FILE", os.path.expanduser("~/Downloads/_claude-work/applists/own-staff.json"))


def staff_addresses(path: str | None = None) -> set[str]:
    """The addresses the owner named as his own staff, lower-cased. A missing or unreadable file is an empty set."""
    try:
        rows = json.load(open(path or STAFF_FILE, encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    return {(r.get("email") if isinstance(r, dict) else r or "").strip().lower() for r in rows if (r.get("email") if isinstance(r, dict) else r)}


def is_staff(email: str, named: set[str] | None = None) -> bool:
    """True for an address at the owner's own names / domains, or one the owner named as staff."""
    e = (email or "").strip().lower()
    return bool(e) and (bool(STAFF.search(e)) or e in (staff_addresses() if named is None else named))


def not_business(name: str, emails: list[str], names: list[str] = (), named_staff: set[str] | None = None) -> dict | None:
    """{"kind", "seen_in"} when the company looks like the owner's own staff or a service, else None. A flag, never a deletion.
    A name that says perfume / fragrance / cosmetics is never flagged as a service."""
    named = staff_addresses() if named_staff is None else named_staff
    for e in emails:
        if is_staff(e, named):
            return {"kind": "own staff", "seen_in": f"the address {e}"}
    if STAFF.search(name or ""):
        return {"kind": "own staff", "seen_in": "the company name"}
    doms = sorted({domain_of(e) for e in emails if domain_of(e) and domain_of(e) not in FREE})
    if any(GOV_DOMAIN.search(d) for d in doms):
        return {"kind": "government", "seen_in": "a mail domain"}
    if PERFUME_NAME.search(name or ""):
        return None
    dom_words = " ".join(re.sub(r"[.\-_]", " ", d.rsplit(".", 1)[0]) for d in doms)
    for kind, pat in NOT_BUSINESS:
        for where, text in (("the company name", name or ""), ("a mail domain", dom_words)):
            if pat.search(text):
                return {"kind": kind, "seen_in": where}
    return None


OUT_NAME = {"they_ask_us": "we_ask_them", "they_offer_us": "we_offer_them", "order_to_us": "we_order_from_them", "invoice_to_us": "we_invoice_them",
            "payment": "payment_out", "quote_direction_unclear": "quote_out_direction_unclear", "order_direction_unclear": "order_out_direction_unclear", "introduction": "we_introduce"}
VENDOR_SIDE, CUSTOMER_SIDE = {"they_offer_us", "invoice_to_us", "we_ask_them", "we_order_from_them"}, {"they_ask_us", "order_to_us", "we_offer_them", "we_invoice_them"}


def company_emails(companies: list[dict], view: list[dict]) -> dict:
    """email -> company id, from the company's own emails and from the people under it. Live companies only."""
    live = {c["id"] for c in companies if not c.get("archived_at") and not c.get("merged_into_id")}
    out = {}
    for c in companies:
        if c["id"] in live:
            for e in c.get("emails") or []:
                out.setdefault(clean_addr(e), c["id"])
    for p in view:
        if p.get("kind") == "person" and p.get("company_id") in live and clean_addr(p.get("email")):
            out.setdefault(clean_addr(p["email"]), p["company_id"])
    return out


def traffic(db, accts: dict, own: set[str], e2c: dict, domains: set[str] = frozenset()) -> dict:
    """company id -> every message between it and the perfume mailboxes, both ways, each message once."""
    # "we sent" = sent from one of the owner's addresses or by anyone at his own mail domains (staff write from the same mailboxes)
    own_ids = [str(r[0]) for r in db.execute("select ROWID, lower(address) from addresses") if clean_addr(r[1]) in own or domain_of(clean_addr(r[1])) in domains]
    own_set = set(own_ids)
    t: dict = collections.defaultdict(lambda: {"in": {}, "out": {}, "copied": set()})
    for a in accts.values():
        q = ",".join(str(i) for i in a["mailboxes"])
        for gid, prefix, subject, sender, comment, date in db.execute(
                f"select m.global_message_id, coalesce(m.subject_prefix,''), s.subject, lower(ad.address), ad.comment, m.date_received "
                f"from messages m join subjects s on s.ROWID = m.subject join addresses ad on ad.ROWID = m.sender where m.mailbox in ({q})"):
            cid = e2c.get(clean_addr(sender))
            if cid and clean_addr(sender) not in own and domain_of(clean_addr(sender)) not in domains:
                t[cid]["in"].setdefault(gid, {"subject": f"{prefix}{subject}".strip(), "date": date, "name": (comment or "").strip().strip("'\""), "by": a["address"], "from": clean_addr(sender)})
        for gid, prefix, subject, to, date, sender_id in db.execute(
                f"select m.global_message_id, coalesce(m.subject_prefix,''), s.subject, lower(ra.address), m.date_received, m.sender from messages m "
                f"join subjects s on s.ROWID = m.subject join recipients r on r.message = m.ROWID join addresses ra on ra.ROWID = r.address where m.mailbox in ({q})"):
            cid = e2c.get(clean_addr(to))
            if not cid:
                continue
            if str(sender_id) in own_set:
                t[cid]["out"].setdefault(gid, {"subject": f"{prefix}{subject}".strip(), "date": date, "by": a["address"]})
            else:
                t[cid]["copied"].add(gid)       # a third party wrote and this company was among the recipients: not mail between it and the owner
    return t


def company_row(c: dict, tr: dict, emails: list[str], incomplete: dict) -> dict:
    ins, outs = list(tr["in"].values()), list(tr["out"].values())
    counts = collections.Counter()
    for m in ins:
        k = classify(m["subject"])
        if k:
            counts[k] += 1
    for m in outs:
        k = classify(m["subject"])
        if k:
            counts[OUT_NAME[k]] += 1
    vend, cust = sum(counts[k] for k in VENDOR_SIDE), sum(counts[k] for k in CUSTOMER_SIDE)
    names = [n for n, _ in collections.Counter(m["name"] for m in ins if m["name"] and "@" not in m["name"]).most_common(4)]
    dates = sorted(d for d in (day(m["date"]) for m in ins + outs) if d and d > "1990")
    signal = "unclear" if not (vend or cust) else "vendor" if vend >= 2 * cust else "customer" if cust >= 2 * vend else "both"
    return {"company_id": c["id"], "company": c["name"], "emails": emails, "missing": (incomplete.get(c["id"]) or {}).get("missing"),
            "they_sent": len(ins), "we_sent": len(outs), "copied_on_others_mail": len(tr["copied"]), "direct_mail": bool(ins or outs), "first": dates[0] if dates else "", "last": dates[-1] if dates else "",
            "by_class": dict(counts.most_common()), "vendor_side": vend, "customer_side": cust, "role_signal": signal,
            "trade_subject": bool(counts.keys() & (TRADE | {"we_ask_them", "we_offer_them", "we_order_from_them", "quote_out_direction_unclear"})),
            "not_business": not_business(c["name"], emails, names), "names_used": names,
            "received_by": sorted({m["by"] for m in ins}), "senders": [e for e, _ in collections.Counter(m["from"] for m in ins).most_common(6)],
            "sample_subjects": [x for x, _ in collections.Counter(m["subject"][:80] for m in ins + outs if classify(m["subject"])).most_common(3)]}


def day(ts) -> str:
    try:
        return datetime.datetime.fromtimestamp(int(ts), datetime.timezone.utc).strftime("%Y-%m-%d")
    except Exception:
        return ""


def senders(msgs: list[dict]) -> list[dict]:
    by = collections.defaultdict(list)
    for m in msgs:
        by[m["sender"]].append(m)
    out = []
    for addr, ms in by.items():
        subj = collections.Counter(re.sub(r"\d+", "#", m["subject"].lower()) for m in ms)
        counts = collections.Counter(m["class"] for m in ms)
        cust, vend = sum(counts[k] for k, v in SIGNAL.items() if v == "customer"), sum(counts[k] for k, v in SIGNAL.items() if v == "vendor")
        bulk = "bulk address" if is_bulk_address(addr) else (f"more than {BULK_SAME_SUBJECT} messages with one subject" if subj.most_common(1)[0][1] > BULK_SAME_SUBJECT else "")
        dates = sorted(d for d in (day(m["date"]) for m in ms) if d)
        listed = sum(1 for m in ms if m.get("list"))
        out.append({"email": addr, "domain": domain_of(addr), "free_mail": domain_of(addr) in FREE,
                    "display_names": [n for n, _ in collections.Counter(m["name"] for m in ms if m["name"] and "@" not in m["name"]).most_common(4)],
                    "messages": len(ms), "first": dates[0] if dates else "", "last": dates[-1] if dates else "", "by_class": dict(counts),
                    "role_signal": "customer" if cust > vend else "vendor" if vend > cust else "both" if cust else "unclear",
                    "received_by": sorted({r for m in ms for r in m["received_by"]}),
                    "sample_subjects": [s for s, _ in collections.Counter(m["subject"][:90] for m in ms).most_common(3)], "bulk": bulk,
                    "trade": bool(set(counts) & TRADE), "sent_as_mailing_list": listed * 2 >= len(ms)})
    return sorted(out, key=lambda r: -r["messages"])


def app_index(companies: list[dict], view: list[dict]) -> dict:
    co = {c["id"]: c for c in companies if not c.get("archived_at") and not c.get("merged_into_id")}
    by_email, by_domain, person = {}, collections.defaultdict(set), {}
    for c in co.values():
        for e in c.get("emails") or []:
            e = clean_addr(e)
            by_email.setdefault(e, c["id"])
            if domain_of(e) and domain_of(e) not in FREE:
                by_domain[domain_of(e)].add(c["id"])
    for p in view:
        e = clean_addr(p.get("email"))
        if p.get("kind") == "person" and e:
            if e not in person or (p.get("company_id") and not person[e].get("company_id")):
                person[e] = p
    return {"co": co, "by_email": by_email, "by_domain": by_domain, "person": person}


def match(s: dict, ix: dict) -> dict:
    """Step 4. One verdict per sender."""
    e, p = s["email"], ix["person"].get(s["email"])
    cid = (p or {}).get("company_id") or ix["by_email"].get(e)
    c = ix["co"].get(cid) if cid else None
    if c:
        named = bool(p and (p.get("name") or "").strip() and "@" not in p["name"])
        base = {"company_id": c["id"], "company": c["name"], "person_named": named}
        if c.get("name_is_email") or "@" in (c.get("name") or ""):
            return {**base, "verdict": "exists_incomplete", "why": "the company is named after the email", "action": "name the company"}
        if not p:
            return {**base, "verdict": "exists_incomplete", "why": "the email is on the company, no person holds it", "action": "add the person"}
        if not named:
            return {**base, "verdict": "exists_incomplete", "why": "the person has no name", "action": "name the person"}
        return {**base, "verdict": "exists_complete", "why": "person named, under a named company", "action": "none"}
    if p:
        return {"verdict": "exists_incomplete", "why": "the person is in the app with no company", "action": "assign a company", "person_named": bool((p.get("name") or "").strip())}
    if not s["free_mail"]:
        same = sorted(ix["by_domain"].get(s["domain"], ()))
        if len(same) == 1:
            return {"verdict": "person_missing", "company_id": same[0], "company": ix["co"][same[0]]["name"], "why": "same mail domain as this company", "action": f"add person to {ix['co'][same[0]]['name']}"}
        if len(same) > 1:
            return {"verdict": "person_missing", "companies": [{"id": i, "name": ix["co"][i]["name"]} for i in same[:6]], "why": f"{len(same)} companies use this mail domain", "action": "add person — lead picks the company"}
    return {"verdict": "not_in_app", "why": "no person, no company email, no company on this domain" if not s["free_mail"] else "free-mail address not on file", "action": "create"}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--db", required=True); ap.add_argument("--export", default=os.path.join(APPL, "146-2-companies-records.json"))
    ap.add_argument("--view", default=os.path.join(APPL, "audit-view.json")); ap.add_argument("--out", default=APPL)
    a = ap.parse_args(argv)
    db = open_copy(a.db)
    accts = accounts(db)
    domains = perfume_domains(accts)
    own = {x for v in accts.values() for x in [v["address"], *v["others"]] if x}
    perfume = {k: v for k, v in accts.items() if v["address"] and is_perfume_address(v["address"], domains)}
    for k, v in perfume.items():
        q = ",".join(str(i) for i in v["mailboxes"])
        n, lo, hi = db.execute(f"select count(distinct global_message_id), min(nullif(date_received,0)), max(date_received) from messages where mailbox in ({q})").fetchone()
        v.update({"messages": n, "first": day(lo), "last": day(hi)})
    have = {v["address"].split("@")[0].replace(".", "").replace("linea-", "").replace("linea", "") for v in perfume.values()}
    missing = [e for e in EXPECTED if e not in have]
    aliases = {}
    for local in missing:
        hits = [(addr, n) for addr, n in db.execute("select lower(a.address), count(*) from recipients r join addresses a on a.ROWID = r.address where lower(a.address) like ? group by 1", (f"{local}@%",))
                if domain_of(clean_addr(addr)) in domains]
        aliases[local] = {clean_addr(x): n for x, n in hits}
    msgs = messages(db, perfume, own, domains)
    rows = senders(msgs)
    companies = json.load(open(a.export)); companies = companies if isinstance(companies, list) else companies.get("rows", [])
    view = json.load(open(a.view)); view = view if isinstance(view, list) else next(v for v in view.values() if isinstance(v, list))
    ix = app_index(companies, view)
    e2c = company_emails(companies, view)
    inc_path = os.path.join(os.path.dirname(a.export), "real-incomplete.json")
    incomplete = {r["id"]: r for r in json.load(open(inc_path))} if os.path.exists(inc_path) else {}
    for r in incomplete.values():          # the lead's list carries emails found after the export was taken
        for e in r.get("emails") or []:
            e2c.setdefault(clean_addr(e), r["id"])
        ix["co"].setdefault(r["id"], {"id": r["id"], "name": r.get("name") or ""})
    tr = traffic(db, perfume, own, e2c, domains)
    by_co = collections.defaultdict(list)
    for e, cid in e2c.items():
        by_co[cid].append(e)
    cos = sorted((company_row(ix["co"][cid], tr[cid], sorted(by_co[cid]), incomplete) for cid in tr if cid in ix["co"]), key=lambda r: -(r["they_sent"] + r["we_sent"]))
    seen_only = [c for c in cos if not c["direct_mail"]]
    cos = [c for c in cos if c["direct_mail"]]
    biz = [c for c in cos if not c["not_business"]]
    for r in rows:
        r["match"] = match(r, ix)
        # a mailing-list sender that is not in the app is a newsletter; one that IS in the app is a vendor who mails his stock list
        if not r["bulk"] and r["sent_as_mailing_list"] and r["match"]["verdict"] == "not_in_app":
            r["bulk"] = "sent as a mailing list (unsubscribe header) and not in the app"
    real, bulk = [r for r in rows if not r["bulk"]], [r for r in rows if r["bulk"]]
    verdicts = collections.Counter(r["match"]["verdict"] for r in real)
    trade = [r for r in real if r["trade"]]
    tv = collections.Counter(r["match"]["verdict"] for r in trade)
    numbers = {"accounts": [{"address": v["address"], "messages": v["messages"], "first": v["first"], "last": v["last"]} for v in sorted(perfume.values(), key=lambda v: -v["messages"])],
               "expected_mailboxes_not_on_this_mac": missing, "their_mail_seen_as_recipient": aliases, "perfume_domains": sorted(domains),
               "messages_matched": len(msgs), "messages_by_class": dict(collections.Counter(m["class"] for m in msgs).most_common()),
               "senders": len(rows), "real_senders": len(real), "bulk_senders_set_apart": len(bulk), "messages_from_real_senders": sum(r["messages"] for r in real),
               "in_app_complete": verdicts["exists_complete"], "in_app_incomplete": verdicts["exists_incomplete"], "person_missing": verdicts["person_missing"], "not_in_app": verdicts["not_in_app"],
               "incomplete_why": dict(collections.Counter(r["match"]["why"] for r in real if r["match"]["verdict"] == "exists_incomplete").most_common()),
               "real_senders_by_role_signal": dict(collections.Counter(r["role_signal"] for r in real).most_common()),
               "trade_senders": len(trade), "billing_only_senders": len(real) - len(trade),
               "trade_in_app_complete": tv["exists_complete"], "trade_in_app_incomplete": tv["exists_incomplete"], "trade_person_missing": tv["person_missing"], "trade_not_in_app": tv["not_in_app"],
               "trade_not_in_app_with_2_or_more_messages": sum(1 for r in trade if r["match"]["verdict"] == "not_in_app" and r["messages"] >= 2),
               "trade_distinct_companies_or_domains": len({r["match"].get("company_id") or (r["email"] if r["free_mail"] else r["domain"]) for r in trade}),
               "real_senders_free_mail": sum(1 for r in real if r["free_mail"]),
               "real_senders_with_3_or_more_messages": sum(1 for r in real if r["messages"] >= 3)}
    numbers["companies"] = {"live_companies_with_direct_mail": len(cos), "of_them_in_the_incomplete_list": sum(1 for c in cos if c["missing"] is not None),
                            "incomplete_list_rows": len(incomplete), "incomplete_list_rows_with_no_direct_mail": sum(1 for i in incomplete if i not in {c["company_id"] for c in cos}),
                            "companies_only_copied_on_others_mail": len(seen_only), "incomplete_list_rows_only_copied": sum(1 for c in seen_only if c["missing"] is not None),
                            "flagged_not_business": len(cos) - len(biz), "flagged_by_kind": dict(collections.Counter(c["not_business"]["kind"] for c in cos if c["not_business"]).most_common()),
                            "business_relationships": len(biz), "business_by_role_signal": dict(collections.Counter(c["role_signal"] for c in biz).most_common()),
                            "business_with_a_trade_subject": sum(1 for c in biz if c["trade_subject"]),
                            "business_with_no_trade_subject": sum(1 for c in biz if not c["trade_subject"]),
                            "business_trade_and_3_or_more_messages": sum(1 for c in biz if c["trade_subject"] and c["they_sent"] + c["we_sent"] >= 3)}
    json.dump({"numbers": numbers, "companies": cos, "companies_only_copied_on_others_mail": seen_only, "senders": real, "bulk_senders": bulk}, open(os.path.join(a.out, f"{ROUND}-senders.json"), "w"), indent=1, ensure_ascii=False)
    k = numbers["companies"]
    L = ["# ROUND 151.1 — mail traffic of the perfume mailboxes, per company and per sender (subjects, addresses, names, dates only)",
         "ACCOUNTS ON THIS MAC: " + " · ".join(f"{x['address']} {x['messages']:,} ({x['first'][:4]}–{x['last'][:4]})" for x in numbers["accounts"]),
         f"NOT ON THIS MAC as its own mailbox: {', '.join(missing) or 'none'}" + "".join(f" · {n}@ is seen only as a recipient ({sum(v.values()):,} messages)" for n, v in aliases.items() if v),
         f"COMPANIES (file key \"companies\"): {k['live_companies_with_direct_mail']:,} companies in the app wrote to a perfume mailbox or were written to from one; {k['incomplete_list_rows_with_no_direct_mail']:,} of the lead's {k['incomplete_list_rows']:,} incomplete ones have NO direct mail with a perfume mailbox ({k['incomplete_list_rows_only_copied']:,} of them are only co-recipients on someone else's mail; key \"companies_only_copied_on_others_mail\").",
         f"Flagged NOT a business relationship: {k['flagged_not_business']:,} ({', '.join(f'{x} {y}' for x, y in k['flagged_by_kind'].items())}). The flag reads the company name and its mail addresses only: a proposal, the lead confirms. Staff, banks or carriers under a plain personal name are NOT caught.",
         f"Left as vendors and customers: {k['business_relationships']:,} — {', '.join(f'{x} {y}' for x, y in k['business_by_role_signal'].items())}. {k['business_with_a_trade_subject']:,} have a quote / price list / offer / order subject; {k['business_with_no_trade_subject']:,} have none (signal unclear or invoices only).",
         f"SENDERS BY SUBJECT (file key \"senders\"): {len(msgs):,} received messages match the order's words; {len(real):,} real senders, {len(bulk):,} bulk senders set apart (key \"bulk_senders\").",
         f"In the app complete {verdicts['exists_complete']:,} · incomplete {verdicts['exists_incomplete']:,} · person missing at a known company {verdicts['person_missing']:,} · not in the app {verdicts['not_in_app']:,}.",
         f"Not in the app AND a trade subject (quote, offer, order to us, introduction): {tv['not_in_app']:,}, of which {numbers['trade_not_in_app_with_2_or_more_messages']:,} wrote twice or more — these are the profiles to create. The other not-in-app senders have invoice / payment subjects only. Direction is read from subject words only; a bare \"quote\" or \"order\" counts as direction unclear.",
         "TOP 30 COMPANIES BY MESSAGES (not flagged) — they sent / we sent · signal · vendor-side / customer-side subjects"]
    for i, c in enumerate(biz[:30], 1):
        L.append(f"{i}. {c['company'][:40]} — {c['they_sent']:,} / {c['we_sent']:,} · {c['role_signal']} · {c['vendor_side']} / {c['customer_side']}")
    open(os.path.join(a.out, f"{ROUND}-summary.md"), "w").write("\n".join(L) + "\n")
    print(json.dumps(numbers, indent=1, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
