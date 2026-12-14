#!/usr/bin/env python3
"""mail_create_list.py — of the trade senders that are not in the app, which are perfume / beauty counterparts (ROUND 151.1b).

Reads applists/151-1-senders.json (mail_senders.py) and the same read-only COPY of the Mail index, and decides from the
sender's subjects and mail domain only — never from a message body, never from where a name comes from:

  perfume        a subject or the domain names perfume, fragrance, cosmetics, beauty, a perfume house or a perfume fair
  own            the owner's own addresses, staff and shops (his domains, the shop names)
  not_perfume    a subject or the domain says trucking, freight, insurance, a loan, a bank, tax office, marketplace,
                 hotel, travel, meat, printing, software ... — or the sender is a newsletter
  undetermined   an order or a quote request that never says what the goods are: left for the lead, not created

Output: applists/151-1b-create.json — the perfume ones only, each with the flat fields and a record in the
contacts/import shape — and applists/151-1b-others.json with every other sender and the reason. Nothing is sent.
"""
import argparse, collections, json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mail_senders as ms  # noqa: E402

APPL = ms.APPL
PERFUME = re.compile(r"perfum|parfum|fragranc|fraganc|cosm[eé]tic|cosmetic|beauty|belleza|maquillaje|makeup|\b(eau de|edt|edp|testers?|colognes?|colonias?|lociones)\b"
                     r"|\b(versace|armaf|lattafa|rasasi|afnan|nusuk|michel ?germain|est[eé]e|lauder|coty|loreal|l'or[eé]al|shiseido|puig|interparfums|esxence|sniph|neh)\b", re.I)
OWN = re.compile(r"tio-?_?perfume|tiop(mx)?\b|tiopmx|eurolux|grandlux|ih-?35|usmca-?freight|scentsx|jorgepablomunoz|linea-?jpm|(^|[._\-])jpm([._\-@]|$)", re.I)
NOT = [
    ("trucking / freight / logistics", re.compile(r"truck|trailer|freight|flete|logisti|log[ií]stic|transporte|transport|embarque|arrastre|caja seca|cajas? refrigerad|carta porte|aduanal|customs|shipment|shipping|cargo|container|express\b|radiador|unidades semi", re.I)),
    ("insurance", re.compile(r"insurance|aseguranza|seguros?\b|p[oó]liza|physical damage|gastos m[eé]dicos|\bgnp\b|\bgmm\b", re.I)),
    ("loan / bank / finance", re.compile(r"\bloan|funding|fondos|capital|cr[eé]dito|credit card|tarjeta|\bbank|banco|financ|finsus|\bsba\b|lease|cashback|mortgage|wire advice|offer to purchase|estado de cuenta", re.I)),
    ("trade fair / association", re.compile(r"tfwa|exhibition|expo\b|conference|pre-registration|retail academy|tickets", re.I)),
    ("government / tax", re.compile(r"\.gob\.mx|\.gov\b|\bsat\b|imss|infonavit|obligaciones fiscales|declaraci", re.I)),
    ("marketplace / retail promo / newsletter", re.compile(r"linio|mercado ?(libre|pago)|rappi|amazon|ebay|promo code|% off|\boff\b|cyber|newsletter|unsubscribe|webinar|pre-?order|rewards|honors|vip offer|deals|beca|gift card|free (shipping|quote)|limited time|exclusive offer|sale\b", re.I)),
    ("hotel / travel / leisure / home", re.compile(r"hotel|resort|venetian|hilton|hyatt|travel|flight|viaj|country club|residenc|departamento|terraza|landscap|lawn|roof|alarm|security|solar|vinyl|wings|tumbler", re.I)),
    ("meat / food trade (the trucking side)", re.compile(r"\bmeat|carnes?\b|beef|tripe|frial|harvest|pedido: ?\d+ +caja", re.I)),
    ("printing / software / office / other services", re.compile(r"tarjetas de presentaci[oó]n|impresi[oó]n|anuncio|software|contpaq|netsuite|odoo|\bsap\b|inventables|x-carve|label|racks|office ?supply|kyocera|energy|factura de|consultores|\bbpo\b|almacenaje|help wanted|pest control|diecast|dock doors|moto\b|ford\b|porsche|cadillac|trinity|costc", re.I)),
]
WEAK = {"printing / software / office / other services", "trade fair / association"}
COMPANY_WORD = re.compile(r"\b(inc|llc|ltd|corp|co|company|group|grupo|s\.?a\.?|sa de cv|gmbh|trading|distribut\w*|wholesale|perfum\w*|parfum\w*|fragranc\w*|cosmetic\w*|beauty|international|intl|enterprises?|imports?|exports?|sales|ventas|pedidos|info)\b", re.I)


def verdict(email: str, names: list[str], subjects: list[str], bulk_list: bool = False, named_staff: set[str] | None = None) -> dict:
    """{"side", "why"} from the address, the names the sender used as a label of the business, and every subject line."""
    text = " \n ".join(subjects)
    where = f"{email} {' '.join(names)}"
    if OWN.search(where) or ms.is_staff(email, named_staff):
        return {"side": "own", "why": "the owner's own address, staff or shop"}
    hit = PERFUME.search(ms.domain_of(email)) or PERFUME.search(email.split("@")[0]) or PERFUME.search(" ".join(names))
    OWNER_NAME = r"t[ií]o perfumes?( de m[eé]xico)?( 2| 3)?|jorges-perfumes"
    sub = next((s for s in subjects if PERFUME.search(re.sub(OWNER_NAME, "", s, flags=re.I))), None)
    for kind, pat in NOT:
        m = pat.search(ms.domain_of(email)) or pat.search(text)
        if m and sub and kind in WEAK:
            continue                      # a promo-sounding word does not outweigh a subject that names perfume goods
        if m and not hit:
            # a perfume word in a subject does not rescue a sender whose other subjects are about a loan or a truck
            # ("TIO Perfumes — approved offers" is the owner's name in a lender's subject, not perfume trade)
            return {"side": "not_perfume", "why": f"{kind}: \"{m.group(0).strip()}\""}
    if bulk_list and not hit:
        return {"side": "not_perfume", "why": "mailing list"}
    if hit:
        return {"side": "perfume", "why": f"the address or sender label says \"{hit.group(0)}\""}
    if sub:
        return {"side": "perfume", "why": f"subject: \"{sub[:70]}\""}
    if any(PERFUME.search(s) for s in subjects):
        return {"side": "undetermined", "why": "the only perfume word in the subjects is the owner's own company name"}
    return {"side": "undetermined", "why": "an order or quote request that never names the goods"}


def probable_customer(r: dict) -> bool:
    """An undetermined sender worth the lead's eye first: a private address that placed an order or asked for prices."""
    c = r.get("by_class") or {}
    return bool(r.get("free_mail") and (c.get("they_ask_us") or c.get("order_to_us")))


TLD = {"com", "net", "org", "mx", "co", "es", "us", "biz", "info", "eu", "uk", "it", "fr", "de", "io", "ai", "ae", "ca", "cn", "br", "ar", "cl", "pe", "uy"}


def name_from_domain(dom: str) -> str | None:
    """"mx.estee.com" -> "Estee": the last label that is not a country or type ending."""
    parts = [p for p in dom.split(".") if p]
    while len(parts) > 1 and parts[-1] in TLD:
        parts.pop()
    return re.sub(r"[-_]", " ", parts[-1]).title() if parts else None


def split_name(names: list[str], email: str) -> tuple[str | None, str | None]:
    """(person, company as the sender labels itself). A label with a business word is the company; otherwise it is the person and
    the company comes from the mail domain when that is the sender's own domain. Signatures are not read in this round."""
    label = next((n for n in names if n), "")
    dom, local = ms.domain_of(email), email.split("@")[0]
    from_address = (local if PERFUME.search(local) else None) if dom in ms.FREE else name_from_domain(dom)
    if label and COMPANY_WORD.search(label):
        return None, label
    return (label or None), from_address


def all_subjects(db, emails: set[str], accts: dict) -> dict:
    out = collections.defaultdict(dict)
    for a in accts.values():
        q = ",".join(str(i) for i in a["mailboxes"])
        for gid, prefix, subject, sender in db.execute(
                f"select m.global_message_id, coalesce(m.subject_prefix,''), s.subject, lower(ad.address) from messages m join subjects s on s.ROWID = m.subject "
                f"join addresses ad on ad.ROWID = m.sender where m.mailbox in ({q})"):
            e = ms.clean_addr(sender)
            if e in emails:
                out[e][gid] = f"{prefix}{subject}".strip()
    return {e: list(dict.fromkeys(v.values())) for e, v in out.items()}


def record(r: dict, person, company) -> dict:
    """One contacts/import record. Imports stay leads; the role is the signal read from the subjects."""
    role = r["role_signal"] if r["role_signal"] in ("vendor", "customer", "both") else None
    return {"company": {"name": company or person or r["email"], "domain": None if r["free_mail"] else r["domain"], "role": role, "source": "Mailbox subjects 151.1b",
                        "first_contact_on": r["first"] or None, "last_email_on": r["last"] or None,
                        "notes": f"From the perfume mailboxes: {r['messages']} messages with a quote / offer / order subject, e.g. \"{r['sample_subjects'][0][:120]}\"."},
            "people": [{"name": person, "email": r["email"], "role": role, "how_started": "wrote to a perfume mailbox", "first_contact_on": r["first"] or None,
                        "last_email_on": r["last"] or None, "email_count": r["messages"]}],
            "origins": [{"person_index": 0, "occurred_on": r["first"] or None, "how": "email received", "source": ", ".join(r["received_by"])[:300], "detail": r["sample_subjects"][0][:300]}]}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--db", required=True); ap.add_argument("--senders", default=os.path.join(APPL, "151-1-senders.json")); ap.add_argument("--out", default=APPL)
    a = ap.parse_args(argv)
    todo = [r for r in json.load(open(a.senders))["senders"] if r["trade"] and r["match"]["verdict"] == "not_in_app"]
    db = ms.open_copy(a.db)
    accts = ms.accounts(db)
    domains = ms.perfume_domains(accts)
    perfume = {k: v for k, v in accts.items() if v["address"] and ms.is_perfume_address(v["address"], domains)}
    subs = all_subjects(db, {r["email"] for r in todo}, perfume)
    create, others = [], []
    for r in todo:
        v = verdict(r["email"], r["display_names"], subs.get(r["email"]) or r["sample_subjects"], r.get("sent_as_mailing_list", False))
        person, company = split_name(r["display_names"], r["email"])
        row = {"email": r["email"], "person": person, "company_name": company, "domain": r["domain"], "role_signal": r["role_signal"], "msgs": r["messages"],
               "all_messages_from_sender": len(subs.get(r["email"]) or []), "sample_subject": r["sample_subjects"][0], "first": r["first"], "last": r["last"], "side": v["side"], "why": v["why"],
               **({"probable_customer": True} if v["side"] == "undetermined" and probable_customer(r) else {})}
        if v["side"] == "perfume":
            create.append({**row, "record": record(r, person, company)})
        else:
            others.append(row)
    json.dump(create, open(os.path.join(a.out, "151-1b-create.json"), "w"), indent=1, ensure_ascii=False)
    json.dump(others, open(os.path.join(a.out, "151-1b-others.json"), "w"), indent=1, ensure_ascii=False)
    by = collections.Counter(o["side"] for o in others)
    kinds = collections.Counter(o["why"].split(":")[0] for o in others if o["side"] == "not_perfume")
    others.sort(key=lambda o: (o["side"] != "undetermined", not o.get("probable_customer"), -o["msgs"]))
    json.dump(others, open(os.path.join(a.out, "151-1b-others.json"), "w"), indent=1, ensure_ascii=False)
    print(f"151.1b: trade senders not in the app {len(todo)} · perfume {len(create)} · own {by['own']} · not perfume {by['not_perfume']} · undetermined {by['undetermined']} "
          f"(of them probable customers, goods not named: {sum(1 for o in others if o.get('probable_customer'))})")
    print(json.dumps({"perfume_by_role": dict(collections.Counter(c["role_signal"] for c in create)), "not_perfume_by_kind": dict(kinds.most_common())}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
