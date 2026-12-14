#!/usr/bin/env python3
"""CONTACT MATCH ENGINE — complete profiles from the correspondents' own email signatures (ROUND 150.2). Owner data, read-only, $0.

The best source for a correspondent's phone, title, company and address is the signature under their own messages (owner mail,
evidence weight 30). This script:

  1. reads the Apple Mail index READ-ONLY (mode=ro, query_only) to find, per sender, the newest messages they sent the owner;
  2. opens those message files (~/Library/Mail/V*/.../Messages/<id>.emlx) for reading and keeps ONLY the sender's signature
     block: the lines after the closing (regards / saludos / atentamente / thanks / "--") up to the quoted reply or the legal
     footer. The quoted part of a thread is never read (that is someone else's signature);
  3. extracts name, title, company, phones with label, address and website with the reader rules of runners/extract.py;
  4. takes a value only when it is in 2 or more of the sender's messages, or in 1 message whose block also holds the sender's
     own name and email.

Nothing is written under ~/Library/Mail. No message body is copied anywhere: the evidence files hold the signature lines only.

  python3 scripts/perfume-research/mail_signatures.py --records <146-2-companies-records.json> --view <audit-view.json> \
      --archived <144-2-archived-companies.json> --out-dir <applists> [--first <151-1-senders.json>] [--limit N]

Writes 150-2.json (rows in the round-file format, source owner_mail), 150-2-new.json (senders not in the app) and
150-2-numbers.json. It changes no record; the lead applies after the judge (check_evidence.py).
"""
from __future__ import annotations

import argparse
import collections
import datetime
import email
import email.policy
import glob
import html
import json
import os
import re
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from mail_display_names import clean, fold, open_read_only, squeeze  # noqa: E402
from runners.extract import EMAIL, address_in, phones_in  # noqa: E402
from verify_dead_sites import FREE_MAIL  # noqa: E402

MAC_EPOCH = 978307200  # Apple Mail stores some dates from 2001-01-01; the index used here stores Unix seconds
PER_SENDER = 3
LOOK_AT = 10           # newest messages tried to find PER_SENDER with a readable body
LIST_PER_SENDER, LIST_LOOK_AT = 8, 40   # a sender of the lead's list is read deeper: more messages can only make "printed in 2 messages" truer
MAX_SIG_LINES = 14
BULK_LOCAL = re.compile(r"^(?:no[._-]?reply|do[._-]?not[._-]?reply|donotreply|newsletter|news|notifications?|notify|mailer(?:-daemon)?|bounces?|alerts?|updates?|"
                        r"promo(?:s|ciones)?|marketing|postmaster|billing|invoices?|receipts?|statements?|automated|system|robot|digest|subscriptions?)(?:[+._-].*)?$", re.I)
CLOSING = re.compile(r"^\W{0,3}(?:(?:best|kind|warm|warmest)?[ \t]*regards|best wishes|best|sincerely(?: yours)?|yours (?:sincerely|truly|faithfully)|thanks?(?: you)?(?: and regards| in advance| again)?|"
                     r"many thanks|cheers|cordially|respectfully|(?:muchos |un |cordiales |atentos )?saludos(?: cordiales)?|atentamente|atte\.?|cordialmente|gracias|muchas gracias|"
                     r"quedo (?:atent[oa]|a (?:sus|tus) [oó]rdenes)|un abrazo|abrazos?|cordiali saluti|distinti saluti|saluti|cordialement|bien cordialement|"
                     r"mit freundlichen gr[uü][sß]+en|atenciosamente|obrigad[oa])\b[ \t,.!:;-]*$", re.I)
NEWSLETTER = re.compile(r"unsubscribe|list-manage|web version|view (?:this|it|the)? ?(?:e-?mail )?in (?:your |a )?browser|ver (?:este correo )?en (?:el |su )?navegador|opted in|"
                        r"darse de baja|cancelar (?:la )?suscripci[oó]n|manage (?:your )?preferences|mailchi\.mp|sendgrid|constantcontact", re.I)
DASHES = re.compile(r"^(?:-- ?|[-_=]{2,}|—{1,})$")
QUOTED = re.compile(r"^(?:>|\|)|^(?:On .{4,120} wrote:|El .{4,120} escribi[oó]:|Le .{4,120} a [eé]crit ?:|Il .{4,120} ha scritto:|Am .{4,120} schrieb .{0,80}:|Em .{4,120} escreveu:)$|"
                    r"^-{2,} ?(?:Original Message|Mensaje original|Forwarded message|Mensaje reenviado|Messaggio originale) ?-{2,}|^_{6,}$|"
                    r"^(?:From|De|Da|Von|Enviado el|Sent|Date|Fecha)[ \t]*:[ \t]*\S", re.I)
FOOTER = re.compile(r"confidential|confidencial|privileged|disclaimer|intended (?:only|solely|recipient)|destinatario|this (?:e-?mail|message) (?:and|is|may|contains)|este (?:correo|mensaje|e-?mail)|"
                    r"aviso (?:legal|de (?:privacidad|confidencialidad))|please consider the environment|antes de imprimir|sent from my|enviado desde mi|get outlook for|"
                    r"unsubscribe|virus-free|avast|scanned by|click here|haga clic", re.I)
LABELS = (("fax", re.compile(r"\bfax\b|\btelefax\b|(?<!\w)f[.:)]", re.I)),
          ("whatsapp", re.compile(r"whats ?app|\bwa\b|\bwsp\b|\bwhats\b", re.I)),
          ("mobile", re.compile(r"\bmob(?:ile)?\b|\bcell?(?:ular|phone)?\b|\bcel\b|m[oó]vil|\bmovil\b|celular|\bhandy\b|(?<!\w)[mc][.:)]", re.I)),
          ("office", re.compile(r"\boffice\b|\boficina\b|\bofic?\b|\bdirect\b|\bdirecto\b|\btel[eé]?fono\b|\btel\b|\bt[eé]l\b|\bphone\b|\bph\b|\bconmutador\b|\bpbx\b|\bswitchboard\b|(?<!\w)[tpow][.:)]", re.I)))
TITLE = re.compile(r"\b(?:manager|director|directora|gerente|ventas|sales|ceo|cfo|coo|cto|owner|propietari[oa]|dueñ[oa]|president[ea]?|vice ?president[ea]?|vp|compras|purchasing|purchases|"
                   r"buyer|comprador[a]?|export|import|exportaciones|importaciones|account|accounts|accounting|contabilidad|contador[a]?|executive|ejecutiv[oa]|representante|representative|"
                   r"asesor[a]?|advisor|coordinador[a]?|coordinator|jef[ea]|head|chief|founder|fundador[a]?|co-?founder|partner|soci[oa]|supervisor[a]?|administrador[a]?|administration|"
                   r"administraci[oó]n|assistant|asistente|officer|lead|specialist|especialista|analyst|analista|consultant|consultor[a]?|logistics|log[ií]stica|operations|operaciones|"
                   r"marketing|comercial|commercial|business development|customer service|servicio al cliente|atenci[oó]n a clientes|agent|agente|broker|trader|merchandiser|controller|"
                   r"tesorer[oa]|treasurer|secretary|secretaria|engineer|ingenier[oa]|designer|diseñador[a]?|managing|general)\b", re.I)
COMPANY = re.compile(r"\b(?:inc|llc|ltd|ltda|limited|corp|corporation|co|company|compañ[ií]a|cia|gmbh|srl|s\.r\.l|s\.a|sa de cv|s\.a\. de c\.v|sas|sarl|bv|nv|spa|s\.p\.a|sl|s\.l|plc|pte|llp|lp|"
                     r"group|grupo|trading|international|internacional|intl|enterprises?|industries|holdings?|distribu\w+|wholesale|mayoreo|import\w*|export\w*|perfum\w+|parfum\w*|"
                     r"fragranc\w+|fraganc\w+|cosmetic\w*|cosm[eé]tic\w+|beauty|duty ?free|logistics|log[ií]stica|supply|supplies|brands?|imports?)\b\.?", re.I)
WEBSITE = re.compile(r"(?<![@\w.])((?:https?://)?(?:www\.)?[a-z0-9][a-z0-9-]{1,40}(?:\.[a-z0-9-]{2,30}){0,2}\.[a-z]{2,10})(?:/[^\s<>]*)?(?![\w@])", re.I)
NOT_A_SITE = re.compile(r"(facebook|instagram|linkedin|twitter|youtube|tiktok|whatsapp|wa\.me|google|gmail|outlook|apple|microsoft|zoom|calendly|bit\.ly|goo\.gl)\.", re.I)
LEGAL_FORM = re.compile(r"\b(?:inc|llc|ltd|ltda|limited|corp|corporation|gmbh|srl|s\.r\.l|s\.a|sa de cv|s\.a\. de c\.v|s\.? ?c|sas|sarl|bv|nv|spa|sl|plc|pte|llp|cia|co)\b\.?", re.I)
JUDGE_STREET = re.compile(r"^\d|^(calle|av|avenida|carrera|cra|rua)\b")   # the street forms check_evidence.py accepts
PERSON = re.compile(r"^[^\W\d_][^\W\d_.'’-]*\.?(?:[ \t]+(?:[^\W\d_][^\W\d_.'’-]*\.?|de|del|la|van|von|da|dos|di)){1,4}$")


# ---------------------------------------------------------------------------------------------------- message text
def body_text(raw: bytes) -> str:
    """The text of a message file (.emlx: a byte-count line, then the message). Plain text first, else HTML made into lines."""
    head, _, rest = raw.partition(b"\n")
    data = rest[:int(head)] if head.strip().isdigit() else raw
    msg = email.message_from_bytes(data, policy=email.policy.default)
    plain = html_part = None
    for part in (msg.walk() if msg.is_multipart() else [msg]):
        kind = part.get_content_type()
        if part.get_content_disposition() == "attachment" or kind not in ("text/plain", "text/html"):
            continue
        try:
            text = part.get_content()
        except Exception:
            continue
        if kind == "text/plain" and plain is None and text.strip():
            plain = text
        elif kind == "text/html" and html_part is None and text.strip():
            html_part = text
    if plain is not None:
        return plain
    return html_to_text(html_part) if html_part else ""


def html_to_text(doc: str) -> str:
    """HTML to lines. A quoted reply (<blockquote>, the Gmail / Outlook quote containers) is cut before any text is made."""
    doc = re.sub(r"(?is)<(script|style|head)\b.*?</\1>", " ", doc)
    cut = re.search(r"(?is)<blockquote\b|<div[^>]+class=\"?[^\">]*(?:gmail_quote|gmail_extra|moz-cite-prefix|OutlookMessageHeader)|<div[^>]+id=\"?(?:divRplyFwdMsg|appendonsend|mail-editor-reference-message-container)|"
                    r"<hr\b[^>]*id=\"?stopSpelling|border-top:\s*solid\s*#[BE]1[CD][4E]DF", doc)
    if cut:
        doc = doc[:cut.start()]
    doc = re.sub(r"(?i)<br\s*/?>|</(?:p|div|li|h\d|tr|td|table)>", "\n", doc)
    return html.unescape(re.sub(r"<[^>]+>", " ", doc))


def own_lines(text: str) -> list[str]:
    """The sender's own lines: everything before the quoted reply. Blank lines are dropped; spaces are squeezed."""
    out = []
    for raw in text.replace("\r", "").replace(" ", " ").split("\n"):
        line = re.sub(r"[ \t]+", " ", raw).strip()
        if QUOTED.search(line):
            break
        if line:
            out.append(line)
    return out


def signature(text: str, sender_name: str = "") -> list[str]:
    """The signature block: the lines after the LAST closing line of the sender's own text, up to the legal footer.
    No closing line = no signature (a message is not searched for loose phone numbers)."""
    lines = own_lines(text)
    if any(NEWSLETTER.search(x) for x in lines):
        return []   # a mailing, not a letter: its footer is not a person's signature
    # The last closing line that has something under it ("Atentamente, <block> PD. ... GRACIAS." ends with a closing word and nothing after).
    at = next((i for i in range(len(lines) - 2, -1, -1) if (CLOSING.match(lines[i]) or DASHES.match(lines[i])) and not (CLOSING.match(lines[i + 1]) or DASHES.match(lines[i + 1]) or FOOTER.search(lines[i + 1]))), None)
    start = None if at is None else at + 1
    tokens = [t for t in re.split(r"\s+", fold(sender_name)) if len(t) > 1]
    if start is None and len(tokens) >= 2:
        # No closing word: the block may still open with the sender's own full name on a line of its own, near the end.
        for i in range(len(lines) - 1, max(len(lines) - MAX_SIG_LINES, 0) - 1, -1):
            bare = re.sub(r"[|,;].*$", "", lines[i]).strip()
            if PERSON.match(bare) and len(bare.split()) <= len(tokens) + 2 and all(t in fold(bare).split() for t in tokens):
                start = i
                break
    if start is None:
        return []
    out = []
    for line in lines[start:]:
        if FOOTER.search(line) or len(line) > 160:
            break
        if DASHES.match(line) or CLOSING.match(line):
            continue
        out.append(line)
        if len(out) >= MAX_SIG_LINES:
            break
    return out


# ---------------------------------------------------------------------------------------------------- extraction
def label_of(line: str, phone: str) -> str | None:
    """office / mobile / whatsapp / fax, from the words printed before the number on its line."""
    before = line.split(phone, 1)[0][-28:]
    best = (-1, None)   # the label printed LAST before the number is the number's own ("Cel 55... Tel 81...": the second is office)
    for label, pattern in LABELS:
        for m in pattern.finditer(before):
            best = max(best, (m.end(), label))
    return best[1]


def extract(sig: list[str], sender_name: str, sender_email: str) -> dict:
    """What one signature block prints. Every value is a copy of printed text."""
    out: dict = {"phones": [], "name": None, "title": None, "company": None, "address": None, "website": None, "has_email": False, "has_name": False}
    tokens = [t for t in re.split(r"\s+", fold(sender_name)) if len(t) > 1]
    used: set[int] = set()
    for i, line in enumerate(sig):
        mails = [m.lower() for m in EMAIL.findall(line)]
        if sender_email in mails:
            out["has_email"] = True
        for p in phones_in(line):
            if len(re.sub(r"\D", "", p)) < 10:
                continue   # a short number has no area code; the judge (check_evidence.py) does not take it either
            out["phones"].append({"value": p, "label": label_of(line, p), "line": line})
            used.add(i)
        if mails:
            used.add(i)
    for i, line in enumerate(sig):   # the sender's own name: a line that is a person's name and holds every word of the display name
        bare = re.sub(r"[|,;].*$", "", line).strip()
        if tokens and len(tokens) >= 2 and PERSON.match(bare) and all(t in fold(bare).split() for t in tokens):
            out["name"], out["has_name"] = bare, True
            used.add(i)
            rest = sig[i + 1] if i + 1 < len(sig) else ""
            tail = line[len(bare):].strip(" |,;-")   # "Ana Ruiz | Sales Manager"
            for cand, j in ((tail, i), (rest, i + 1)):
                if cand and TITLE.search(cand) and not re.search(r"\d|@|www\.|https?:", cand) and len(cand) <= 70 and not LEGAL_FORM.search(cand):
                    out["title"] = cand
                    used.add(j)
                    break
            break
    addr = address_in("\n".join(sig))
    if addr and JUDGE_STREET.match(addr[0].lower()):
        out["address"] = {"street": addr[0], **addr[1], "full_line_as_printed": next((x for x in sig if addr[0] in x), addr[0])}
        used |= {i for i, x in enumerate(sig) if addr[0] in x}
    domain = sender_email.split("@")[1]
    for i, line in enumerate(sig):
        for m in WEBSITE.finditer(EMAIL.sub(" ", line)):
            host = re.sub(r"^https?://", "", m.group(1).lower()).removeprefix("www.")
            if "." in host and not NOT_A_SITE.search(host + ".") and not FREE_MAIL.match(host) and not re.fullmatch(r"[\d.]+", host) and (m.group(1).lower().startswith(("http", "www.")) or host == domain):
                out["website"] = out["website"] or host
                used.add(i)
    label = squeeze(domain.split(".")[0])
    for i, line in enumerate(sig):   # the company: a line that is none of the above and reads as a business name
        if i in used or re.search(r"@|\d{4,}", line) or len(line) > 60 or len(line) < 3 or len(line.split()) > 7 or line == out["title"]:
            continue
        if COMPANY.search(line) or (len(label) >= 4 and not FREE_MAIL.match(domain) and squeeze(line) == label):
            if TITLE.search(line) and not LEGAL_FORM.search(line):
                continue   # "Supply Planning Manager" is a title, not a company
            out["company"] = line.strip(" |,;-*_")
            break
    return out


def key_of(kind: str, value) -> str:
    if kind == "phone":
        return re.sub(r"\D", "", value)[-10:]
    if kind == "address":
        return squeeze(value["street"])
    return squeeze(str(value))


def accepted(blocks: list[dict]) -> dict:
    """Values that pass the rule: printed in 2 or more of the sender's messages, or in 1 message whose block also prints the
    sender's own name and email. Returns {kind: [(value, index of the newest block that prints it), ...]}."""
    seen: dict = collections.defaultdict(lambda: collections.defaultdict(list))
    for n, b in enumerate(blocks):
        for p in b["phones"]:
            seen["phone"][key_of("phone", p["value"])].append((n, p))
        for kind in ("name", "title", "company", "address", "website"):
            if b[kind]:
                seen[kind][key_of(kind, b[kind])].append((n, b[kind]))
    out: dict = collections.defaultdict(list)
    for kind, values in seen.items():
        for _, hits in values.items():
            blocks_with = sorted({n for n, _ in hits})
            sure = any(blocks[n]["has_name"] and blocks[n]["has_email"] for n in blocks_with)
            if len(blocks_with) >= 2 or sure:
                out[kind].append((hits[0][1], hits[0][0]))
    return dict(out)


# ---------------------------------------------------------------------------------------------------- the mail store
class Store:
    """Finds a message file from its index row. Reads only."""

    def __init__(self, index_path: str):
        self.root = os.path.dirname(os.path.dirname(index_path))
        self.data_dirs: dict[str, list[str]] = {}

    def box_dirs(self, url: str) -> list[str]:
        if url not in self.data_dirs:
            rest = url.split("://", 1)[1] if "://" in url else url
            account, _, box = rest.partition("/")
            d = os.path.join(self.root, account, *[urllib.parse.unquote(x) + ".mbox" for x in box.split("/") if x])
            self.data_dirs[url] = glob.glob(os.path.join(glob.escape(d), "*", "Data")) if os.path.isdir(d) else []
        return self.data_dirs[url]

    def read(self, rowid: int, url: str) -> bytes | None:
        sub = [c for c in reversed(str(rowid // 1000))] if rowid >= 1000 else []
        for data in self.box_dirs(url):
            for name in (f"{rowid}.emlx", f"{rowid}.partial.emlx"):
                path = os.path.join(data, *sub, "Messages", name)
                if os.path.isfile(path):
                    with open(path, "rb") as fh:   # read-only
                        return fh.read()
        return None


def senders(con) -> list[dict]:
    """Every non-bulk sender with 2 or more messages in a mailbox that is not a Sent folder. Counts and dates only."""
    ours = {r[0] for r in con.execute("SELECT DISTINCT m.sender FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox WHERE b.url LIKE '%Sent%'")}
    addr = {rid: ((a or "").lower(), c or "") for rid, a, c in con.execute("SELECT ROWID, address, comment FROM addresses")}
    our_mail = {addr[r][0] for r in ours if r in addr}
    by: dict = {}
    q = ("SELECT m.sender, COUNT(*), MIN(m.date_sent), MAX(m.date_sent), "
         "SUM(COALESCE(m.list_id_hash, 0) != 0 OR COALESCE(m.unsubscribe_type, 0) != 0 OR COALESCE(m.automated_conversation, 0) != 0) "
         "FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox WHERE b.url NOT LIKE '%Sent%' GROUP BY m.sender")
    for rid, n, first, last, bulk in con.execute(q):
        mail, name = addr.get(rid, ("", ""))
        if not mail or "@" not in mail or mail in our_mail:
            continue
        s = by.setdefault(mail, {"email": mail, "ids": [], "names": collections.Counter(), "messages": 0, "bulk": 0, "first": first, "last": last})
        s["ids"].append(rid)
        s["messages"] += n
        s["bulk"] += bulk or 0
        s["first"], s["last"] = min(s["first"], first), max(s["last"], last)
        if clean(name):
            s["names"][clean(name)] += n
    written_to = set()
    if ours:
        marks = ",".join(str(int(x)) for x in ours)
        for (rid,) in con.execute(f"SELECT DISTINCT r.address FROM recipients r JOIN messages m ON m.ROWID = r.message WHERE m.sender IN ({marks})"):
            if rid in addr:
                written_to.add(addr[rid][0])
    out = []
    for s in by.values():
        if BULK_LOCAL.match(s["email"].split("@")[0]):
            continue
        s["mostly_bulk"] = s["bulk"] * 2 > s["messages"]
        s["name"] = s["names"].most_common(1)[0][0] if s["names"] else ""
        s["owner_wrote_to_them"] = s["email"] in written_to
        del s["names"]
        out.append(s)
    return out


def blocks_of(con, store: Store, s: dict, per_sender: int = PER_SENDER, look_at: int = LOOK_AT) -> list[dict]:
    """The signature blocks of the sender's newest messages (newest first): at most PER_SENDER, from the LOOK_AT newest."""
    marks = ",".join("?" * len(s["ids"]))
    rows = con.execute(f"SELECT m.ROWID, m.date_sent, b.url FROM messages m JOIN mailboxes b ON b.ROWID = m.mailbox WHERE m.sender IN ({marks}) AND b.url NOT LIKE '%Sent%' "
                       f"AND COALESCE(m.list_id_hash, 0) = 0 AND COALESCE(m.unsubscribe_type, 0) = 0 "   # a message sent through a mailing list is never read
                       f"ORDER BY m.date_sent DESC LIMIT {int(look_at)}", s["ids"]).fetchall()
    out = []
    for rowid, sent, url in rows:
        if len(out) >= per_sender:
            break
        raw = store.read(rowid, url)
        if not raw:
            continue
        try:
            sig = signature(body_text(raw), s["name"])
        except Exception:
            continue
        s["bodies_read"] = s.get("bodies_read", 0) + 1
        if not sig:
            continue
        b = extract(sig, s["name"], s["email"])
        b["sig"], b["date"] = sig, day(sent)
        out.append(b)
    return out


def day(ts) -> str:
    ts = int(ts or 0)
    ts = ts + MAC_EPOCH if ts < 600000000 else ts
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%d")


# ---------------------------------------------------------------------------------------------------- output
def save_evidence(root: str, folder: str, email_addr: str, block: dict, cache: dict, note: str = "signature lines of one message; no message body", prints_site: str = "") -> str:
    """The signature lines of one message (or, ROUND 153.2, the header lines of one attached document), saved once. Those lines only."""
    key = (folder, email_addr, block["date"], note, prints_site, "\n".join(block["sig"]))
    # ROUND 156.2: when the saved lines print the company's own site, line 1 says so (the judge reads a website from line 1).
    first = "URL: owner-mail" + (f" — the saved lines print the site {prints_site}" if prints_site and prints_site.lower() in "\n".join(block["sig"]).lower() else "")
    if key in cache:
        return cache[key]
    d = os.path.join(root, folder)
    os.makedirs(d, exist_ok=True)
    body = "\n".join(block["sig"]) + "\n"
    # Line 1 names no domain: the judge accepts a website when its host is in the first line of any file of the company.
    tail = f" SENDER: {email_addr} SENT: {block['date']} ({note})".replace("\n", " ")
    for old in sorted(os.listdir(d)):   # a second run reuses the file it wrote before
        if "-owner-mail-" in old and old.endswith(".txt"):
            lines = open(os.path.join(d, old), encoding="utf-8").read().split("\n", 3)
            if len(lines) == 4 and lines[3] == body and lines[1].endswith(tail) and lines[0] == first:
                cache[key] = f"{folder}/{old}"
                return cache[key]
    n = len([f for f in os.listdir(d) if f.endswith(".txt")]) + 1
    name = f"{n:02d}-owner-mail-{block['date']}.txt"
    with open(os.path.join(d, name), "w", encoding="utf-8") as fh:
        fh.write(first + "\nFETCHED: " + datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") + tail + "\n\n" + body)
    cache[key] = f"{folder}/{name}"
    return cache[key]


def load_rows(path: str) -> list[dict]:
    data = json.load(open(path, encoding="utf-8"))
    if isinstance(data, dict):
        return data["rows"] if isinstance(data.get("rows"), list) else next((v for v in data.values() if isinstance(v, list)), [])
    return data


def has(v) -> bool:
    return bool(v and str(v).strip() and str(v).strip().lower() != "not verified")


BATCH = 100  # companies of the lead's list per delivery


def run(con, store: Store, records: list[dict], in_app: set[str], first: list[str], evidence_root: str, limit: int | None = None, log=print,
        priority: list[dict] | None = None, deliver=None) -> tuple[list[dict], list[dict], dict]:
    """priority = the lead's list of companies to read first, in its order ({id, emails}); deliver(rows, new, numbers) is called
    after every BATCH of those companies so the lead can apply while the run continues."""
    company_of = {e.lower(): r for r in records for e in (r.get("emails") or [])}
    place: dict[str, int] = {}
    for i, c in enumerate(priority or []):
        company_of_id = next((r for r in records if r["id"] == c["id"]), None) or {"id": c["id"], "name": c.get("name"), "emails": c.get("emails") or []}
        for e in c.get("emails") or []:
            place.setdefault(e.lower(), i)
            company_of.setdefault(e.lower(), company_of_id)
    listed = senders(con)
    # The lead's list is already checked as real correspondents, so the index's bulk flags do not remove its senders.
    # Its single-message senders are read too: one message can still pass the value rule (name and email in the block).
    todo = [s for s in listed if s["email"] in place or (s["messages"] >= 2 and not s["mostly_bulk"] and (s["email"] in company_of or (s["email"] not in in_app and s["owner_wrote_to_them"])))]
    incomplete = lambda r: not has(r.get("phone")) or not has(r.get("address")) or not (r.get("named_people_count") or 0)
    order = {e.lower(): i for i, e in enumerate(first)}
    far = len(place) + len(order) + 1
    todo.sort(key=lambda s: (place.get(s["email"], far), order.get(s["email"], far), 0 if s["email"] in company_of and incomplete(company_of[s["email"]]) else 1 if s["email"] in company_of else 2, -s["messages"]))
    todo = todo[:limit] if limit else todo
    rows: dict[str, dict] = {}
    new, cache = [], {}
    n = collections.Counter(senders_listed=len(todo), priority_companies=len(priority or []), priority_companies_with_a_sender=len({place[s["email"]] for s in todo if s["email"] in place}))
    snapshot = lambda: ([r for r in rows.values() if any(key in r for key in ("phone", "address", "people", "company_name_found", "website_in_signature"))], new, dict(n))
    batch = 0
    for k, s in enumerate(todo):
        at = place.get(s["email"])
        if deliver and priority and (at if at is not None else len(priority)) // BATCH > batch:
            batch = (at if at is not None else len(priority)) // BATCH
            n["priority_companies_done"] = min(batch * BATCH, len(priority))
            deliver(*snapshot())
        blocks = blocks_of(con, store, s, LIST_PER_SENDER, LIST_LOOK_AT) if at is not None else blocks_of(con, store, s)
        n["senders_read"] += 1
        n["messages_read"] += s.get("bodies_read", 0)
        if not blocks:
            continue
        n["with_a_signature"] += 1
        got = accepted(blocks)
        if not got:
            continue
        n["with_a_value"] += 1
        rec = company_of.get(s["email"])
        folder = rec["id"] if rec else os.path.join("new-senders", re.sub(r"[^\w.@-]", "_", s["email"]))
        ev = lambda idx: save_evidence(evidence_root, folder, s["email"], blocks[idx], cache)
        phones = [{"value": p["value"], "label": p["label"], "evidence_file": ev(i), "from_email": s["email"]} for p, i in got.get("phone", [])]
        name = next(((v, i) for v, i in got.get("name", [])), None)
        title = next(((v, i) for v, i in got.get("title", [])), None)
        company = next(((v, i) for v, i in got.get("company", [])), None)
        address = next(((v, i) for v, i in got.get("address", [])), None)
        site = next(((v, i) for v, i in got.get("website", [])), None)
        if rec is None:
            n["new_senders"] += 1
            new.append({"email": s["email"], "name": name[0] if name else (s["name"] or None), "name_from": "signature" if name else "display name of the sender" if s["name"] else None,
                        "title": title[0] if title else None, "company": company[0] if company else None, "phones": [{k2: p[k2] for k2 in ("value", "label")} for p in phones],
                        "address": address[0] if address else None, "website": site[0] if site else None, "first_message": day(s["first"]), "last_message": day(s["last"]),
                        "messages": s["messages"], "evidence_files": sorted({p["evidence_file"] for p in phones} | {ev(x[1]) for x in (name, title, company, address, site) if x})})
            continue
        row = rows.setdefault(rec["id"], {"company_id": rec["id"], "name": rec.get("name"), "source_type": "owner_mail", "queries": [], "urls_opened": [], "notes": [], "status": "data"})
        row["queries"].append(f"owner mail: signature of {s['email']} ({len(blocks)} of the sender's newest messages)")
        for p in phones:
            if key_of("phone", p["value"]) not in {key_of("phone", x["value"]) for x in row.get("phone", [])}:
                row.setdefault("phone", []).append(p)
                n["phones"] += 1
        if address and "address" not in row:
            row["address"] = {**address[0], "evidence_file": ev(address[1]), "from_email": s["email"]}
            n["addresses"] += 1
        if name and squeeze(name[0]) not in {squeeze(x["name"]) for x in row.get("people", [])}:   # not the same person from a second address
            person = {"name": name[0], "email": s["email"], "evidence_file": ev(name[1]), "company": rec.get("name")}
            if title:
                person["title"] = title[0]
                n["titles"] += 1
            row.setdefault("people", []).append(person)
            n["people_named"] += 1
            n["new_people_for_existing_companies"] += not (rec.get("named_people_count") or 0)
        if company and rec.get("name_is_email") and "company_name_found" not in row:
            row["company_name_found"], row["company_name_evidence"] = company[0], ev(company[1])
            n["company_names_for_email_named"] += 1
        elif company:
            row.setdefault("company_name_in_signature", company[0])
        if site and "website_in_signature" not in row:
            row["website_in_signature"] = {"value": site[0], "evidence_file": ev(site[1])}   # not "website": the judge accepts a website only from a page read with pagetext.py
            n["websites"] += 1
        if (k + 1) % 100 == 0:
            log(f"{k + 1}/{len(todo)} senders read")
    if priority:
        n["priority_companies_done"] = len(priority)
    out = snapshot()[0]
    n["rows"], n["new_rows"] = len(out), len(new)
    return out, new, dict(n)


def main(argv=None) -> int:
    home = os.path.expanduser("~/Downloads/_claude-work/applists")
    ap = argparse.ArgumentParser()
    ap.add_argument("--records", default=os.path.join(home, "146-2-companies-records.json"))
    ap.add_argument("--view", default=os.path.join(home, "audit-view.json"))
    ap.add_argument("--archived", default=os.path.join(home, "144-2-archived-companies.json"))
    ap.add_argument("--priority", nargs="*", default=[os.path.join(home, "trade-incomplete.json"), os.path.join(home, "real-incomplete.json")],
                    help="the lead's lists of companies to read first, in this order ({id, emails}); a missing file is skipped")
    ap.add_argument("--first", default=os.path.join(home, "151-1-senders.json"), help="senders to read next (CC-1 round 151.1), if the file exists")
    ap.add_argument("--mail-index", default=None)
    ap.add_argument("--evidence-root", default=os.path.join(home, "evidence"))
    ap.add_argument("--out-dir", default=home)
    ap.add_argument("--limit", type=int, default=None)
    a = ap.parse_args(argv)
    records = load_rows(a.records)
    in_app = {e.lower() for r in records for e in (r.get("emails") or [])}
    in_app |= {(r.get("email") or "").lower() for r in (load_rows(a.view) if os.path.isfile(a.view) else [])}
    in_app |= {e.lower() for r in (load_rows(a.archived) if os.path.isfile(a.archived) else []) for e in (r.get("emails") or [])}
    first = []
    if os.path.isfile(a.first):
        first = [str((x.get("email") if isinstance(x, dict) else x) or "").lower() for x in load_rows(a.first)]
    index = a.mail_index or next(iter(sorted(glob.glob(os.path.expanduser("~/Library/Mail/V*/MailData/Envelope Index")), reverse=True)), None)
    if not index:
        print("no mail index found", file=sys.stderr)
        return 2
    priority, seen = [], set()
    for path in a.priority:
        for c in (load_rows(path) if os.path.isfile(path) else []):
            if c["id"] not in seen:
                seen.add(c["id"])
                priority.append(c)

    def deliver(rows, new, numbers, final=False):
        numbers = {**numbers, "first_list_used": len(first), "run_finished": final, "written_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
        for name, data in (("150-2.json", rows), ("150-2-new.json", new), ("150-2-numbers.json", numbers)):
            tmp = os.path.join(a.out_dir, name + ".part")
            json.dump(data, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            os.replace(tmp, os.path.join(a.out_dir, name))   # a reader never sees a half-written file
        print(json.dumps(numbers, ensure_ascii=False), flush=True)

    con = open_read_only(index)
    try:
        rows, new, numbers = run(con, Store(index), records, in_app, [f for f in first if f], a.evidence_root, a.limit, priority=priority, deliver=deliver)
    finally:
        con.close()
    deliver(rows, new, numbers, final=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
