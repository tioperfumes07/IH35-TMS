"""Source 2 — the company's own site: home, contact, about and legal pages. No search is needed when a domain exists."""
from __future__ import annotations

import re
import urllib.parse

from .base import attempt, host_of
from .extract import DIRECTORY, PEOPLE_SEARCH, PRESS, classify_page, facts, name_printed, wanted

METHOD = "own_site"
MAX_FETCHES = 8
NOT_FOUND = re.compile(r"\b404\b|not found|no encontrad|nicht gefunden|introuvable|non trovat|не найден", re.I)
# Which contact-page words to try first, by the site's country ending. English always follows; then every other word.
LANGUAGE_WORDS = {
    "es": ("contacto", "contactanos", "aviso legal", "quienes somos"), "de": ("kontakt", "impressum"), "it": ("contatti", "chi siamo", "note legali"),
    "fr": ("nous contacter", "mentions legales"), "ru": ("контакты", "о компании"),
}
ENDINGS = {"es": "es", "mx": "es", "ar": "es", "co": "es", "cl": "es", "pe": "es", "do": "es", "ve": "es", "de": "de", "at": "de", "ch": "de", "pl": "de", "cz": "de",
           "it": "it", "sm": "it", "fr": "fr", "be": "fr", "ru": "ru", "by": "ru", "kz": "ru"}
ENGLISH = ("contact", "contact us", "about", "about us", "legal")


BLOCKED = re.compile(r"\b403\b|\b429\b|forbidden|too many requests|access denied|just a moment|attention required|verify(?:ing)? (?:that )?you are (?:a )?human|"
                     r"are you a robot|not a robot|bot verification|robot challenge|checking (?:the site connection|your browser)|captcha|request (?:was )?blocked|security check|unusual traffic", re.I)
LOGIN = re.compile(r"password|contrase[nñ]a|passwort|mot de passe|log ?in to|sign ?in to|iniciar sesi[oó]n|you must (?:log|sign) in|members? only|store is password protected", re.I)
PARKED = re.compile(r"domain (?:name )?(?:is |may be )?for sale|buy this domain|is parked|parked (?:free|domain)|reconnect your domain|coming soon|under construction|"
                    r"en construcci[oó]n|in costruzione|log in to plesk|plesk|domain default page|default page for new sites|^(?:iis )?windows server$|internet information services|why am i seeing this page|web server.s default page|apache2? (?:ubuntu |debian )?default page|cpanel|en construction|im aufbau|default web ?site page|account (?:has been )?suspended|hugedomains|sedo\.com|this domain (?:is|has) (?:expired|registered)|"
                    r"website (?:is )?(?:expired|not available)|this store is unavailable|store (?:is )?(?:closed|unavailable)|dan\.com|afternic", re.I | re.M)
LEGAL = re.compile(r"legal|impressum|imprint|mentions|terms|privacy|privacidad|datenschutz|aviso|condiciones|conditions|rechtlich", re.I)
NOT_A_PAGE_LINK = re.compile(r"^(?:mailto:|tel:|javascript:|whatsapp:|#)|\.(?:pdf|jpe?g|png|gif|zip|docx?|xlsx?|mp4)(?:\?|$)", re.I)
SOCIAL_LINK = re.compile(r"^https?://(?:[\w-]+\.)?(facebook|instagram)\.com/(?!sharer|share\b|dialog|tr\b|plugins|login|policies|privacy|help|explore|p/|reel|hashtag|events)[^/?#]+", re.I)


# LEAD RULING 12-14-2026 (ROUND 148.2): the company's own email domain answers with a redirect. The target is the company's own
# page unless it is one of these: a parking / domain-sale / hosting-default host, a marketplace, or a social network's home.
PARKING_HOST = re.compile(r"(sedo\.|sedoparking|dan\.com|afternic|hugedomains|godaddy\.|secureserver\.|bodis\.|parkingcrew|above\.com|namecheap\.|squadhelp|domainmarket|buydomains|"
                          r"uniregistry|undeveloped|namebright|porkbun\.|hostinger\.|bluehost\.|hostgator\.|ionos\.|strato\.|ovh\.|one\.com$|parklogic|domains\.google|plesk\.|cpanel\.|"
                          r"register\.com|networksolutions|web\.com$|dynadot|epik\.|atom\.com|brandbucket|domain\.com$|wix\.com$|squarespace\.com$|shopify\.com$|wordpress\.com$)", re.I)
MARKETPLACE_HOST = re.compile(r"(amazon\.|ebay\.|etsy\.|alibaba\.|aliexpress\.|mercadoli[bv]re\.|walmart\.|shopee\.|rakuten\.|allegro\.|fragrancex\.|fragrancenet\.|linktr\.ee|google\.|bing\.)", re.I)
SOCIAL_HOST = re.compile(r"(^|\.)(facebook|instagram|linkedin|twitter|x|tiktok|youtube|pinterest|whatsapp|wa|t|telegram|vk)\.(com|me|ru)$", re.I)


def redirect_kind(target: str) -> str | None:
    """own_site | own_social | None for the URL a company domain redirects to. None = the redirect proves nothing."""
    host = host_of(target)
    if not host:
        return None
    if SOCIAL_HOST.search(host):
        return "own_social" if SOCIAL_LINK.match(target) else None  # the company's page there; a network's home page is nobody's
    if PARKING_HOST.search(host) or MARKETPLACE_HOST.search(host) or DIRECTORY.search(host) or PEOPLE_SEARCH.search(host) or PRESS.search(host):
        return None
    return "own_site"


def _from(ctx, page, came_from: str, write: bool = True):
    """Marks a page as reached through the company domain's redirect. A page fetched now gets the line in its evidence file."""
    mark = getattr(ctx.fetcher, "mark_redirect", None)
    if write and mark:
        return mark(page, came_from)
    page.redirected_from = came_from
    return page


def page_state(page) -> str:
    """ok | dead | blocked | login wall | parked — what the page itself shows. Nothing is guessed from a page that is not ok."""
    if page is None:
        return "dead"
    text = page.text.strip()
    head = text[:700]
    if (len(text) < 2500 and BLOCKED.search(head)) or re.search(r"\b(?:error )?40[13]\b[ \t]*[-–:]?[ \t]*(?:forbidden|unauthorized)|\b429\b[ \t]*[-–:]?[ \t]*too many", head[:200], re.I):
        return "blocked"  # the server's own refusal page, however long it is
    if len(text) < 4000 and PARKED.search(text):
        return "parked"
    if len(text) < 1200 and LOGIN.search(text):
        return "login wall"
    return "dead" if page.dead else "ok"


def link_targets(home_url: str, links: list[tuple[str, str]], words: list[str], host: str) -> list[tuple[str, str]]:
    """Which pages to read after the home page, from the links the home page itself has: contact / about pages first, then
    legal / imprint pages, then the Facebook / Instagram page the site links to. Returns (url, source type)."""
    contact, legal, social = [], [], []
    fold = lambda t: re.sub(r"[^\w ]", " ", t.lower().replace("-", " ").replace("_", " "))
    for text, href in links:
        if not href or NOT_A_PAGE_LINK.search(href):
            continue
        url = urllib.parse.urljoin(home_url, href).split("#")[0]
        m = SOCIAL_LINK.match(url)
        if m:
            social.append(m.group(0))
            continue
        h = urllib.parse.urlparse(url).netloc.lower().split(":")[0]
        h = h[4:] if h.startswith("www.") else h
        if h != host and not h.endswith("." + host):
            continue  # another site: never followed
        path = fold(urllib.parse.unquote(urllib.parse.urlparse(url).path))
        label = fold(text)
        if not path.strip():
            continue  # the home page again
        hit = next((w for w in words if re.search(r"(?<!\w)" + re.escape(fold(w)) + r"(?!\w)", label) or fold(w) in path), None)
        if hit and not LEGAL.search(hit):
            contact.append(url)
        elif hit or LEGAL.search(label) or LEGAL.search(path):
            legal.append(url)
    uniq = lambda xs: list(dict.fromkeys(u.rstrip("/") for u in xs))
    fb = [u for u in uniq(social) if "facebook." in u][:1] + [u for u in uniq(social) if "instagram." in u][:1]
    return [(u, "own_site") for u in uniq(contact)[:4]] + [(u, "own_site") for u in uniq(legal) if u not in uniq(contact)][:2] + [(u, "own_social") for u in fb]


def follow_links(company: dict, ctx, host: str, words: list[str], name: str, texts: set, saved_live: int) -> tuple[list[dict], dict]:
    """ROUND 140.2: read the home page, then the pages the home page links to. At most MAX_FETCHES pages. A site that is dead,
    parked, blocked or behind a login gets an attempt row that says so, and nothing else is tried."""
    cid, out, read = company["company_id"], [], []
    home, state, fetched, first_dead = None, "dead", 0, False
    saved = {p.url.rstrip("/"): p for p in ctx.saved_pages(cid)}
    homes = (f"https://{host}", f"https://www.{host}", f"http://{host}")  # http last: a site with a broken certificate may still answer there
    home = next((saved[u] for u in homes if u in saved and page_state(saved[u]) == "ok"), None)  # a home page saved earlier is read again for free
    for url in (() if home else homes):
        page = ctx.fetch(cid, url)
        fetched += 1
        state = page_state(page)
        first_dead = first_dead or (url == homes[0] and state == "dead")
        if state == "ok":
            home = page
            break
        if state != "dead":
            break  # blocked, parked, login wall: never tried again
        status = getattr(ctx.fetcher, "status", lambda u: None)(url)  # an empty page: ask once what the server answered
        if status in (401, 403, 429):
            state = "blocked"
            break  # refused: recorded, never retried
    came_from = ""
    other_try = home is not None and home.url.rstrip("/") != homes[0]  # the page came from the www / plain-http try, or from one saved earlier
    if (home is None and state == "dead") or first_dead or other_try:
        # ROUND 148.2: an empty home page may be a redirect the reader could not follow. Ask the server once where it sends us.
        # ROUND 149.2: also when a later try (www, plain http) did return a page. On 12-14 the plain-http try of a redirecting
        # domain came back with the target's landing page under the company's URL; its links are on the other host and were
        # never followed, so the contact pages were not read. The redirect target is read whenever the server names one.
        target = getattr(ctx.fetcher, "redirect_of", lambda u: None)(f"https://{host}")
        kind = redirect_kind(target) if target else None
        page = ctx.fetch(cid, target) if kind else None
        fetched += bool(kind)
        if page is not None and page_state(page) == "ok":
            page = _from(ctx, page, host)
            if kind == "own_social":
                want = wanted(company) + [k for k in ("facebook", "instagram") if not company.get(k)]
                out = facts(company, page, "own_social", want, page_name=name_printed(page.text, name))
                ctx.site_state[cid] = {"state": "ok", "pages": [page.url]}
                return out, attempt(cid, METHOD, f"https://{host}", len(out), note=f"{host} redirects to {host_of(target)}: the company's page there was read")
            home, came_from, host = page, host, host_of(target)
        elif kind and page is not None and page_state(page) == "parked":
            state = "parked"
    if home is None:
        ctx.site_state[cid] = {"state": state, "pages": []}
        if state == "dead" and saved_live == 0:
            ctx.site_dead.add(cid)
        note = {"dead": "site dead: no page returned text", "parked": "parked domain: the page is a for-sale / coming-soon / suspended notice",
                "blocked": "blocked: the site refused the reader (403 / 429 / robot check); not retried", "login wall": "login wall: the site shows only a sign-in page"}[state]
        return [], attempt(cid, METHOD, f"https://{host}", 0, outcome="blocked" if state == "blocked" else "done", note=note)
    want_social = [k for k in ("facebook", "instagram") if not company.get(k)]
    texts.add(hash(home.text))
    read.append(home.url)
    out += facts(company, home, "own_site", wanted(company), page_name=name_printed(home.text, name))
    targets = link_targets(home.url, ctx.fetcher.links(home.url), words, host)
    if not targets:  # a home page with no readable links: the usual contact paths are tried instead
        targets = [(f"https://{host}{p}", "own_site") for p in paths_for(host, words)[1:4]]
    for url, source in targets:
        if fetched >= MAX_FETCHES:
            break
        fresh = False
        if url.rstrip("/") in saved:
            page = saved[url.rstrip("/")]  # saved earlier: read again for free
        elif url in ctx.opened.get(cid, set()):
            continue
        else:
            page = ctx.fetch(cid, url)
            fetched += 1
            fresh = True
        if came_from and page is not None and source == "own_site":
            page = _from(ctx, page, came_from, write=fresh)
        if page_state(page) != "ok" or hash(page.text) in texts or (source == "own_site" and NOT_FOUND.search(page.text[:400])):
            continue
        texts.add(hash(page.text))
        read.append(page.url)
        out += facts(company, page, source, wanted(company) + (want_social if source == "own_social" else []), page_name=name_printed(page.text, name))
    ctx.site_state[cid] = {"state": "ok", "pages": read}
    note = f"read {len(read)} pages: home, then the pages it links to"
    return out, attempt(cid, METHOD, f"https://{came_from or host}", len(out), note=f"{came_from} redirects to {host}: {note}" if came_from else note)


def paths_for(host: str, words: list[str]) -> list[str]:
    """Home page, then one path per CONTACT_PAGE_WORDS entry — every language the list has, the site's own language first."""
    first = LANGUAGE_WORDS.get(ENDINGS.get(host.rsplit(".", 1)[-1], ""), ())
    ordered = [w for w in first if w in words] + [w for w in ENGLISH if w in words] + [w for w in words if w not in first and w not in ENGLISH]
    return [""] + list(dict.fromkeys("/" + w.replace(" ", "-") for w in ordered))


def is_contact_page(url: str, words: list[str]) -> bool:
    path = urllib.parse.unquote(urllib.parse.urlparse(url).path).lower().replace("_", "-")
    return any(w.replace(" ", "-") in path for w in words)


def run(company: dict, ctx) -> tuple[list[dict], dict]:
    cid = company["company_id"]
    hosts = company.get("_own_hosts") or []
    words = ctx.rules.contact_page_words()
    name = company.get("name") or ""
    # Saved pages are read first: they cost nothing. The company's own pages are those on its domain, and pages on another
    # host that print its email (a second site of the company). Contact / about / legal pages go before the rest.
    saved = [p for p in ctx.saved_pages(cid) if classify_page(p, company, hosts) == "own_site"]
    saved.sort(key=lambda p: not is_contact_page(p.url, words))
    out, live, texts = [], 0, set()
    for page in saved[:12]:
        ctx.opened.setdefault(cid, set()).add(page.url)
        live += 1
        texts.add(hash(page.text))
        out += facts(company, page, "own_site", wanted(company), page_name=name_printed(page.text, name))
    if not hosts:
        if live:
            return out, attempt(cid, METHOD, "saved pages that print the company's email", len(out))
        if company.get("_site_marked"):   # ROUND 144.3: the record says the site is dead / parked — it is not read
            state = company["_site_marked"]
            ctx.site_state[cid] = {"state": state, "pages": []}
            if state == "dead":
                ctx.site_dead.add(cid)
            return [], attempt(cid, METHOD, f"website on file marked {state}", 0,
                               note=f"{'site dead' if state == 'dead' else 'parked'}: the website on file is marked {state} on the company record; not read")
        return [], attempt(cid, METHOD, "no own domain on file", 0, note="no company domain or website on file")
    site = (company.get("website") or "").strip()
    host = next((h for h in hosts if site and h in site.lower()), hosts[0])  # the website on file is the site to read
    if getattr(ctx.fetcher, "links", None):
        more, att = follow_links(company, ctx, host, words, name, texts, live)
        if out and not more and att.get("note", "").startswith(("site dead", "parked", "blocked", "login")):
            att["note"] += " (values come from pages saved earlier)"
        return out + more, {**att, "result_count": len(out + more)}
    failed, fetched = 0, 0
    for path in paths_for(host, words):
        if live >= 3 or failed >= 2 or fetched >= MAX_FETCHES:
            break  # enough pages read, or the site is not answering: do not wait on every path
        page = ctx.fetch(cid, f"https://{host}{path}")
        fetched += 1
        if not page or page.dead:
            failed += 1
            if path == "" and live == 0:
                break  # the home page itself gave nothing: the site is dead
            continue
        if hash(page.text) in texts or (path and NOT_FOUND.search(page.text[:400])):
            continue  # a "not found" page, or the home page served again under another path: not a new page
        texts.add(hash(page.text))
        live += 1
        out += facts(company, page, "own_site", wanted(company), page_name=name_printed(page.text, name))
    if live == 0:
        ctx.site_dead.add(cid)
        return [], attempt(cid, METHOD, f"https://{host}", 0, note="site dead: no page returned text")
    return out, attempt(cid, METHOD, f"https://{host}", len(out))
