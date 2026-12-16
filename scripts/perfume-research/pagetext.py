#!/usr/bin/env python3
"""pagetext.py — the ONLY way coders read a web page for contact research (plan docs/perfume/12-13-2026-CONTACT-RESEARCH-PLAN-LEAKED-AND-CEL.md §9).

Opens the URL in real headless Google Chrome on the owner's Mac (JavaScript runs, so Wix/Shopify/React sites show their text),
follows <frame>/<iframe> sources, and SAVES the exact visible text to an evidence file. Every value a coder writes must be copied
from that file — check_evidence.py rejects any value that is not in it.

Usage:  python3 pagetext.py <company_id> <url> [<url> ...]
Writes: ~/Downloads/_claude-work/applists/evidence/<company_id>/<NN>-<host>.txt  (first line = "URL: <url>", second = "FETCHED: <utc>")
Prints: the evidence path, the text length, and the phones / emails found (for convenience only — the file is the proof).
Never used for: search engines (google/bing/duckduckgo), LinkedIn, directories. It refuses those hosts.
"""
import datetime, glob, html, json, os, re, subprocess, sys, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import page_guard as pg  # noqa: E402  ROUND 174.2: nothing is saved that is not this company's own, readable page

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
ROOT = os.path.expanduser("~/Downloads/_claude-work/applists/evidence")
REFUSE = re.compile(r"(google\.|bing\.com|duckduckgo|yahoo\.com/search|linkedin\.com|zoominfo|rocketreach|apollo\.io|lusha|dnb\.com|yelp\.|whitepages|spokeo|beenverified|truepeoplesearch|fastpeoplesearch|radaris|peoplefinders|intelius|mylife|thatsthem|nuwber|instantcheckmate|truthfinder|peekyou|clustrmaps|usphonebook|411\.com)", re.I)
PHONE = re.compile(r"\+?\(?\d{1,4}\)?[\s.\-]?\(?\d{2,4}\)?[\s.\-]\d{3,4}[\s.\-]\d{3,5}")
EMAIL = re.compile(r"[\w.+\-]+@[\w\-]+\.[\w.\-]+")


def plain_http_flags(url: str) -> list:
    """Chrome refuses a plain http:// page (ERR_BLOCKED_BY_CLIENT, its HTTPS-first mode) and prints nothing, so a site that
    only answers on http looked dead. For an http:// URL the upgrade is switched off; https pages are read as before."""
    return ["--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeV2"] if url.lower().startswith("http://") else []


def dump(url: str) -> str:
    # PAGETEXT_PROFILE_DIR: a Chrome profile folder of this run's own. Two Chromes that share the default profile hand the
    # page to each other and print nothing, so pages read side by side need one profile each.
    profile = [f"--user-data-dir={os.environ['PAGETEXT_PROFILE_DIR']}"] if os.environ.get("PAGETEXT_PROFILE_DIR") else []
    out = subprocess.run([CHROME, "--headless=new", "--disable-gpu", *profile, *plain_http_flags(url), "--virtual-time-budget=10000", "--timeout=25000", "--dump-dom", url],
                         capture_output=True, text=True, timeout=60)
    return out.stdout or ""


def text_of(dom: str) -> str:
    x = re.sub(r"(?is)<(script|style|noscript)\b.*?</\1>", " ", dom)
    x = re.sub(r"(?i)<br\s*/?>|</(p|div|li|h\d|tr)>", "\n", x)
    x = html.unescape(re.sub(r"<[^>]+>", " ", x))
    return "\n".join(re.sub(r"[ \t]+", " ", l).strip() for l in x.splitlines() if l.strip())


def mailtos(dom: str) -> list[str]:
    """ROUND 172.2: the addresses in the page's own mailto: links. The visible text drops a link's target ("Email us"), so
    they are saved as their own section of the page's copy — still the page's own content, nothing added."""
    out = []
    for m in re.finditer(r'mailto:([^"\'?>\s]+)', dom, re.I):
        e = urllib.parse.unquote(html.unescape(m.group(1))).strip().strip(".,;")
        if EMAIL.fullmatch(e) and e.lower() not in out:
            out.append(e.lower())
    return out


def page_copy(dom: str) -> str:
    txt = text_of(dom)
    links = mailtos(dom)
    return txt + ("\n\n--- MAILTO LINKS ON THIS PAGE ---\n" + "\n".join(links) if links else "")


def http_code(url: str) -> int:
    """The page's HTTP status (Chrome's dump hides it): a 403/404/5xx page is never evidence."""
    try:
        out = subprocess.run(["curl", "-s", "-L", "--max-redirs", "6", "-m", "20", "-o", "/dev/null", "-w", "%{http_code}",
                              "-A", "Mozilla/5.0 (Macintosh) Chrome/124 Safari/537.36", url], capture_output=True, text=True, timeout=30)
        return int(out.stdout or 0)
    except Exception:
        return 0


def identity(cid: str) -> tuple[set, str]:
    """The company's own email domains and name, from PAGETEXT_EXPORT or the newest engine export in applists."""
    path = os.environ.get("PAGETEXT_EXPORT") or max(glob.glob(os.path.join(os.path.dirname(ROOT), "*export*.json")), key=os.path.getmtime, default="")
    if not path:
        return set(), ""
    return pg.company_identity(json.load(open(path, encoding="utf-8")), cid)


def main() -> int:
    if len(sys.argv) < 3:
        print(__doc__); return 2
    cid, urls = sys.argv[1], sys.argv[2:]
    d = os.path.join(ROOT, cid); os.makedirs(d, exist_ok=True)
    n = len([f for f in os.listdir(d) if f.endswith(".txt")])
    for url in urls:
        if REFUSE.search(url):
            print(f"REFUSED (not allowed by the plan): {url}"); continue
        doms, cname = identity(cid)
        why = pg.host_belongs(url, doms, cname)
        if why:
            pg.refuse(ROOT, cid, url, why); print(f"REFUSED ({why}): {url}"); continue
        code = http_code(url)
        dom = dump(url)
        frames = re.findall(r'<i?frame[^>]+src="(https?://[^"]+)"', dom, re.I)
        txt = page_copy(dom)
        for f in frames[:3]:
            if not REFUSE.search(f):
                txt += f"\n\n--- FRAME {f} ---\n" + text_of(dump(f))
        why = pg.page_verdict(txt, code)
        if why:
            pg.refuse(ROOT, cid, url, why); print(f"NOT SAVED ({why}): {url}"); continue
        n += 1
        host = urllib.parse.urlparse(url).netloc.replace(":", "_")
        path = os.path.join(d, f"{n:02d}-{host}.txt")
        with open(path, "w") as fh:
            fh.write(f"URL: {url}\nFETCHED: {datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S')}Z\n\n{txt}\n")
        phones = sorted(set(p.strip() for p in PHONE.findall(txt) if len(re.sub(r"\D", "", p)) >= 10))[:8]
        emails = sorted(set(EMAIL.findall(txt)))[:8]
        print(f"{path}\n  chars={len(txt)} phones={phones} emails={emails}")
        if len(txt) < 200:
            print("  WARNING: almost no text — site may be dead/parked; that is a T2 record.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
