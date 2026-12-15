#!/usr/bin/env python3
"""final_status.py — every live contact record in one of three states, with what is missing and what was already tried (ROUND 163.1).

Owner 12-14: "complete the profiles and research today." This is the finish-line sheet: it reads the freshest export of the
app's companies and people and the result files the research rounds left in the work folder, and writes one row per record:

  class    business own domain / business free mail / individual / undetermined / own staff
           read from the shape of the name, the mail domain and the record's source — never from the origin of a name
  state    COMPLETE             a business with phone + address + website + a named person
           COMPLETE AS A PERSON an individual with name + email + phone (a person has no website or company address to find)
           INCOMPLETE           anything else, with the list of what is missing
  sources  for every record, each research source already tried on it, its result, and the file that proves it

It only reads. It writes the JSON and the CSV copies named on the command line and nothing else: no network, no app.
Re-run it after every apply:  python3 final_status.py   (defaults are the work folder under ~/Downloads/_claude-work)
"""
import argparse, collections, csv, glob, json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mail_senders as ms  # noqa: E402  (FREE mail providers, STAFF, the named-staff list)

WORK = os.path.expanduser("~/Downloads/_claude-work/applists")
SOURCES = ["own mail signatures", "invoices / price lists", "own site saved pages", "Exa email", "Exa name", "LinkedIn",
           "registry TX-NY-CT-CO", "DENUE", "phone cards", "Google listing"]
FIELDS = ("phone", "address", "website", "people")
PROVIDERS = set(ms.FREE) | set(
    "hotmail.com.mx outlook.com.mx yahoo.com.ar hotmail.co.uk yahoo.co.uk googlemail.com proton.me protonmail.com gmx.com gmx.de web.de mail.ru "
    "yandex.ru qq.com 163.com 126.com sina.com naver.com rediffmail.com btinternet.com swbell.net telus.net shaw.ca rogers.com sympatico.ca "
    "telmex.com terra.com terra.com.mx infinitum.com.mx netvigator.com hinet.net planet.nl btconnect.com rr.com adinet.com.uy cantv.net wanadoo.fr "
    "orange.fr free.fr t-online.de tiscali.it alice.it virgilio.it bigpond.com singnet.com.sg vsnl.net libero.it yahoo.it hotmail.it yahoo.com.br "
    "uol.com.br bol.com.br terra.com.br yahoo.es hotmail.es yahoo.fr hotmail.fr yahoo.de yahoo.in yahoo.co.in aol.com att.net verizon.net "
    "comcast.net cox.net earthlink.net optonline.net juno.com mac.com me.com icloud.com msn.com live.com ymail.com rocketmail.com mail.com "
    "usa.com emirates.net.ae eim.ae bellsouth.net sbcglobal.net prodigy.net.mx live.com.mx yahoo.com.mx inbox.ru tutanota.com".split())
BIZ = re.compile(
    r"perfum|parfum|fragranc|fraganc|cosmet|cosm[eé]tic|beaut|belleza|scent|aroma|esencia|\b(inc|llc|ltd|ltda|corp|co|company|sa|s\.a|srl|s\.r\.l|gmbh|bv|"
    r"sas|cv|de c\.?v|group|grupo|trading|traders?|import|imports|importadora|export|exports|distribu\w*|wholesale|mayoreo|store|stores|shop|tienda|"
    r"boutique|market|mart|duty|free|international|intl|global|world|enterprises?|industries|brands?|comercial\w*|comercio|sales|ventas|supply|"
    r"supplies|services?|solutions|logistics|express|usa|mexico|m[eé]xico|online|outlet|center|centro|plaza|pharma\w*|farmacia\w*|lab|labs|"
    r"laboratorios?|studio|club|the|y cia|hermanos|sons|zone|house|casa|gallery|luxury|lujo|fashion|moda|gifts?|regalos|discount|bazar|bazaar|depot|"
    r"direct|unlimited|collection|collections|classic|plus|box|city)\b|&|\d.*\s|\s.*\d", re.I)
HANDLE_BIZ = re.compile(r"perfum|parfum|fragranc|fraganc|frag\b|cosmet|beaut|scent|aroma|trading|import|export|distrib|wholesale|store|shop|tienda|"
                        r"fashion|corp|group|grupo|enterpri|intl|sales|ventas|ferre|centro|boutique", re.I)
RESEARCHED = re.compile(r"research|google|linkedin|directory|bbb|denue", re.I)
PERSON_WORD = re.compile(r"[^\W\d_]+['’\-]?[^\W\d_]*\.?")


def classify(name: str, emails: list[str], source_kind: str = "", website: str = "", staff: set[str] | None = None) -> tuple[str, str]:
    """(class, why). The shape of the name and the mail domain only: no judgment on where a name comes from."""
    n = (name or "").strip()
    emails = [e.strip().lower() for e in emails if e and "@" in e]
    own = sorted({e.split("@")[1] for e in emails} - PROVIDERS)
    hit = next((e for e in emails if ms.is_staff(e, staff)), None)
    if hit or ms.STAFF.search(n):
        return "own staff", f"the owner's own address or staff ({hit or n})"
    if own:
        return "business own domain", f"own mail domain {own[0]}"
    if "@" not in n and BIZ.search(n):
        return "business free mail", "business word in the name" + ("" if emails else ", no email on file")
    words = [] if "@" in n else [w for w in re.split(r"[\s.]+", n) if w]
    person = 2 <= len(words) <= 5 and all(PERSON_WORD.fullmatch(w) for w in words)
    if not emails and not person and (RESEARCHED.search(source_kind or "") or (website or "").strip()):
        return "business free mail", "found as a business by research or has a website on file, no email"
    if person:
        return "individual", "person-style name (two or more plain words), no own domain" + ("" if emails else ", no email on file")
    if emails and HANDLE_BIZ.search(re.sub(r"[._\-\d]", " ", " ".join(e.split("@")[0] for e in emails))):
        return "business free mail", "business word in the mail handle"
    return "undetermined", "one bare word or an email-style name with no own domain: a person or a shop, the record does not say"


def state_of(cls: str, has: dict) -> tuple[str, list[str]]:
    """(state, missing). An individual is done at name + email + phone; everything else needs the four business fields."""
    if cls in ("individual", "own staff"):
        missing = [k for k in ("name", "email", "phone") if not has[k]]
        return ("COMPLETE AS A PERSON" if not missing else "INCOMPLETE"), missing
    missing = [k for k in ("phone", "address", "website", "named person") if not has[k]]
    return ("COMPLETE" if not missing else "INCOMPLETE"), missing


PROFILE_STATES = ["READY", "EMAIL, NO NAMED PERSON", "EMAIL ONLY", "NO EMAIL"]


def profile_state(name: str, emails: list[str], people_names: list[str]) -> tuple[str, list[str]]:
    """The owner's definition (12-14 16:45 CT): a real business name + at least one email + a named person. Role, address,
    website and phone never block. (state, what is missing)."""
    n = (name or "").strip()
    if "@" in n or not n:
        return "EMAIL ONLY", ["a real name (the record is named after an email)"] + ([] if emails else ["an email"])
    if not emails:
        return "NO EMAIL", ["an email"]
    if not any((p or "").strip() and "@" not in p for p in people_names):
        return "EMAIL, NO NAMED PERSON", ["a named person"]
    return "READY", []


def _rows(path: str) -> list:
    try:
        d = json.load(open(path, encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if isinstance(d, dict):
        d = d.get("attempts") or next((v for v in d.values() if isinstance(v, list)), [])
    return d if isinstance(d, list) else []


METHOD = {"owner_mail": "own mail signatures", "owner_contacts": "phone cards", "page_read": "own site saved pages", "t3_page_read": "own site saved pages",
          "own_site": "own site saved pages", "exa_exact_email": "Exa email", "web_search": "Exa name"}


def source_of_query(q: str, fname: str) -> str | None:
    """Which research source a logged query belongs to."""
    s = str(q).strip().lower()
    if s.startswith("owner mail"):
        return "own mail signatures" if "signature" in s else "invoices / price lists"
    if s.startswith("registry") or "inegi.org.mx" in s or "denue" in s:
        return "DENUE" if ("inegi" in s or "denue" in s or fname.startswith(("149-", "150-1"))) else "registry TX-NY-CT-CO"
    if "linkedin.com" in s:
        return "LinkedIn"
    if s.startswith(("pagetext", "saved page", "read saved", "earlier")):
        return "own site saved pages"
    if fname.startswith("162-3") or s.startswith(("google", "places")):
        return "Google listing"
    if s.startswith(("considered", "not searched", "coder", "re-read")) or not s:
        return None
    return "Exa email" if re.search(r"[\w.\-]+@[\w\-]+\.\w", s) else "Exa name"


def tried(work: str) -> dict:
    """{company_id: {source: {"found": set of fields, "files": set, "blocked": bool}}} from every result file in the work folder."""
    out: dict = collections.defaultdict(lambda: collections.defaultdict(lambda: {"found": set(), "files": set(), "blocked": False}))
    for f in sorted(glob.glob(os.path.join(work, "*attempts*.json"))):
        base = os.path.basename(f)
        for a in _rows(f):
            if not isinstance(a, dict) or not a.get("company_id"):
                continue
            m = a.get("method") or ""
            src = METHOD.get(m) or (("DENUE" if base.startswith("149-") else "registry TX-NY-CT-CO") if m.startswith("registry") else None)
            if src:
                t = out[a["company_id"]][src]; t["files"].add(base); t["blocked"] |= m.endswith("_blocked")
    for f in sorted(glob.glob(os.path.join(work, "[0-9][0-9][0-9]-[0-9]*.json"))):
        base = os.path.basename(f)
        if re.search(r"\.checked|numbers|attempts|candidates|manifest|queue|decide|engine-vs|summary|classes|completeness|mismatch|refused|export|dry|senders|leaked-mail", base):
            continue
        good = {r.get("company_id"): r for r in _rows(f.replace(".json", ".checked.json")) if isinstance(r, dict)}
        for r in _rows(f):
            if not isinstance(r, dict) or not r.get("company_id"):
                continue
            cid = r["company_id"]; srcs = {source_of_query(q, base) for q in (r.get("queries") or [])} - {None}
            card = "card" in base or bool(r.get("card_id"))
            if card:
                srcs.add("phone cards")
            if base.startswith("162-3"):
                srcs.add("Google listing")
            found = {k for k in FIELDS if (good.get(cid) or {}).get(k)}
            if card and (r.get("evidence") or r.get("evidence_file")):
                found.add("phone")                             # the card's number is printed in a saved page of this company
            for s in srcs:
                t = out[cid][s]; t["files"].add(base)
                if len(srcs) == 1 or s != "own site saved pages":      # a value found in a mixed row is credited to the search, not to the page read
                    t["found"] |= found
    for cid in _rows(os.path.join(work, "exa-done.json")):
        if isinstance(cid, str):
            out[cid]["Exa email"]["files"].add("exa-done.json")
    for h in _rows(os.path.join(work, "exa-hits.json")):
        if isinstance(h, dict) and h.get("cid"):
            t = out[h["cid"]]["Exa email"]; t["files"].add("exa-hits.json"); t["found"].add("a page printing the email")
    for f in glob.glob(os.path.join(work, "li-*.txt")):
        out[os.path.basename(f)[3:-4]]["LinkedIn"]["files"].add(os.path.basename(f))
    ev = os.path.join(work, "evidence")
    if os.path.isdir(ev):
        for cid in os.listdir(ev):
            n = len(glob.glob(os.path.join(ev, cid, "*.txt")))
            if n:
                out[cid]["own site saved pages"]["files"].add(f"evidence/{cid}/ ({n} pages)")
    return out


def sources_text(t: dict) -> tuple[str, str]:
    done = []
    for s in SOURCES:
        if s in t:
            x = t[s]; res = ("found " + ", ".join(sorted(x["found"]))) if x["found"] else ("blocked by a robot check" if x["blocked"] else "nothing")
            done.append(f"{s}: {res} [{', '.join(sorted(x['files'])[:4])}{' …' if len(x['files']) > 4 else ''}]")
    return " | ".join(done), ", ".join(s for s in SOURCES if s not in t)


def subsets(work: str) -> dict:
    """{"trade": ids, "leaked with mail": ids}: the trade companies (a trade=true sender matched to them, 151-1-senders.json) and the
    companies whose mail address leaked into the owner's mail (153-1-leaked-mail.json)."""
    out = {"trade": set(), "leaked with mail": set()}
    try:
        d = json.load(open(os.path.join(work, "151-1-senders.json"), encoding="utf-8"))
        for x in (d.get("senders") or []) if isinstance(d, dict) else []:
            m = x.get("match") if isinstance(x, dict) else None
            if x.get("trade") is True and isinstance(m, dict) and m.get("company_id"):
                out["trade"].add(m["company_id"])
    except (OSError, ValueError):
        pass
    out["leaked with mail"] = {r["company_id"] for r in _rows(os.path.join(work, "153-1-leaked-mail.json")) if isinstance(r, dict) and r.get("company_id")}
    return out


def build(export: dict, work: str, staff: set[str] | None = None) -> dict:
    companies = [c for c in export.get("companies", []) if not c.get("merged_into_id") and not c.get("archived_at")]
    people = collections.defaultdict(list)
    for p in export.get("people", []):
        people[p.get("company_id")].append(p)
    log = tried(work); rows = []; sets = subsets(work)
    for c in companies:
        ps = people.get(c["id"], [])
        emails = [e for p in ps for e in [p.get("email"), *(p.get("other_emails") or [])] if e] + list(c.get("emails") or [])
        named = any((p.get("name") or "").strip() and "@" not in p["name"] and len(p["name"].split()) >= 2 for p in ps)
        phone = bool((c.get("phone") or "").strip() or c.get("other_phones") or any(p.get("phones") for p in ps))
        cls, why = classify(c.get("name"), emails, c.get("source_kind") or "", c.get("website") or "", staff)
        has = {"name": bool((c.get("name") or "").strip()) and "@" not in (c.get("name") or ""), "email": bool(emails), "phone": phone,
               "address": bool((c.get("address") or "").strip()), "website": bool((c.get("website") or "").strip()), "named person": named}
        state, missing = state_of(cls, has)
        pstate, pmissing = profile_state(c.get("name") or "", emails, [p.get("name") or "" for p in ps])
        done, not_tried = sources_text(log.get(c["id"], {})) if state == "INCOMPLETE" or pstate != "READY" else ("", "")
        rows.append({"id": c["id"], "name": c.get("name"), "class": cls, "class_why": why, "role": c.get("role"), "state": state, "missing": missing,
                     "sources_tried": done, "sources_not_tried": not_tried, "trade": c["id"] in sets["trade"],
                     "leaked_with_mail": c["id"] in sets["leaked with mail"], "profile_state": pstate, "profile_missing": pmissing})
    by_state = collections.Counter(r["state"] for r in rows); by_class = collections.Counter(r["class"] for r in rows)
    cross = collections.Counter((r["class"], r["state"]) for r in rows)
    miss = collections.Counter(m for r in rows if r["state"] == "INCOMPLETE" for m in r["missing"])
    inc = [r for r in rows if r["state"] == "INCOMPLETE"]
    src = {s: sum(1 for r in inc if (s + ":") in r["sources_tried"]) for s in SOURCES}
    summary = {"exported_at": export.get("exported_at"), "live_records": len(rows), "by_state": dict(by_state), "by_class": dict(by_class),
               "by_class_and_state": {f"{k[0]} · {k[1]}": v for k, v in sorted(cross.items())}, "incomplete_missing": dict(miss),
               "incomplete_with_source_tried": src, "incomplete_with_no_source_tried": sum(1 for r in inc if not r["sources_tried"]),
               "incomplete_by_class": dict(collections.Counter(r["class"] for r in inc)),
               "by_profile_state": {k: sum(1 for r in rows if r["profile_state"] == k) for k in PROFILE_STATES},
               "by_profile_state_and_class": {f"{k[0]} · {k[1]}": v for k, v in sorted(collections.Counter((r["profile_state"], r["class"]) for r in rows).items())}}
    live = {r["id"] for r in rows}
    for key, flag in (("trade", "trade"), ("leaked with mail", "leaked_with_mail")):
        sub = [r for r in rows if r[flag]]
        summary[key] = {"listed": len(sets[key]), "live": len(sub), "not_live": len(sets[key] - live),
                        "by_state": dict(collections.Counter(r["state"] for r in sub)), "by_class": dict(collections.Counter(r["class"] for r in sub)),
                        "by_profile_state": {k: sum(1 for r in sub if r["profile_state"] == k) for k in PROFILE_STATES}}
    return {"summary": summary, "rows": rows}


def write_csv(result: dict, path: str) -> None:
    s = result["summary"]; order = ["COMPLETE", "COMPLETE AS A PERSON", "INCOMPLETE"]
    with open(path, "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(["TIO Perfumes — contacts, final status", f"export taken {s['exported_at']}", f"live records {s['live_records']}"])
        w.writerow(["BY PROFILE STATE (owner 12-14 16:45 CT: business name + email + named person)"] + [f"{k}: {s['by_profile_state'].get(k, 0)}" for k in PROFILE_STATES])
        for key, label in (("trade", "TRADE COMPANIES — BY PROFILE STATE"), ("leaked with mail", "LEAKED WITH MAIL — BY PROFILE STATE")):
            w.writerow([label] + [f"{k}: {s[key]['by_profile_state'].get(k, 0)}" for k in PROFILE_STATES])
        w.writerow(["BY STATE (earlier target: phone + address + website + named person)"] + [f"{k}: {s['by_state'].get(k, 0)}" for k in order])
        w.writerow(["BY CLASS"] + [f"{k}: {v}" for k, v in sorted(s["by_class"].items())])
        for k, v in s["by_class_and_state"].items():
            w.writerow(["CLASS · STATE", k, v])
        w.writerow(["INCOMPLETE — BY CLASS"] + [f"{k}: {v}" for k, v in sorted(s["incomplete_by_class"].items())])
        for key, label in (("trade", "TRADE COMPANIES (151-1-senders.json, trade=true)"), ("leaked with mail", "LEAKED WITH MAIL (153-1-leaked-mail.json)")):
            t = s[key]
            w.writerow([label, f"listed {t['listed']}", f"live {t['live']}", f"not in the live export {t['not_live']}"] + [f"{k}: {t['by_state'].get(k, 0)}" for k in order])
            w.writerow([label + " — BY CLASS"] + [f"{k}: {v}" for k, v in sorted(t["by_class"].items())])
        w.writerow(["INCOMPLETE — MISSING"] + [f"{k}: {v}" for k, v in sorted(s["incomplete_missing"].items())])
        w.writerow(["INCOMPLETE — SOURCE ALREADY TRIED"] + [f"{k}: {v}" for k, v in s["incomplete_with_source_tried"].items()] + [f"no source tried yet: {s['incomplete_with_no_source_tried']}"])
        w.writerow([])
        w.writerow(["id", "name", "profile state", "profile missing", "class", "role", "state (earlier target)", "missing (earlier target)", "sources already tried: result [proof file]", "sources not tried", "trade", "leaked with mail", "why this class"])
        for r in sorted(result["rows"], key=lambda r: (PROFILE_STATES.index(r["profile_state"]), r["class"], (r["name"] or "").lower())):
            w.writerow([r["id"], r["name"], r["profile_state"], ", ".join(r["profile_missing"]), r["class"], r["role"] or "", r["state"], ", ".join(r["missing"]), r["sources_tried"], r["sources_not_tried"],
                        "yes" if r["trade"] else "", "yes" if r["leaked_with_mail"] else "", r["class_why"]])


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--work", default=WORK); ap.add_argument("--export"); ap.add_argument("--out"); ap.add_argument("--csv", action="append")
    a = ap.parse_args(argv)
    export_path = a.export or os.path.join(a.work, "157-3-export.json")
    result = build(json.load(open(export_path, encoding="utf-8")), a.work)
    result["summary"]["export_file"] = os.path.basename(export_path)
    out = a.out or os.path.join(a.work, "final-3-states.json")
    json.dump(result, open(out, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    for p in a.csv or []:
        try:
            write_csv(result, os.path.expanduser(p)); print("wrote", p)
        except OSError as e:
            print(f"could not write {p}: {e}")
    s = result["summary"]
    for key in ("trade", "leaked with mail"):
        t = s[key]; print(f"  {key} {t['listed']} (live {t['live']}): " + " · ".join(f"{k} {v}" for k, v in t["by_state"].items()))
    print("profile states: " + " · ".join(f"{k} {v}" for k, v in s["by_profile_state"].items()))
    print(f"163.1: live {s['live_records']} · " + " · ".join(f"{k} {v}" for k, v in s["by_state"].items()) + " · classes: " + " · ".join(f"{k} {v}" for k, v in sorted(s["by_class"].items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
