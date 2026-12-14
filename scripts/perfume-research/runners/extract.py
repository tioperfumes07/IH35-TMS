"""Reads facts out of saved page text. Every value is returned exactly as printed (copy, never compose)."""
from __future__ import annotations

import re

from .base import Lead, Page, candidate, host_of

# A phone is read inside ONE printed line (never across a line break), in the formats real contact pages print:
# "(305) 633-6650", "+90 212 278 37 38", "(+39) 02.900.77.11", "+31 (0) 649990979", "02-6905-8905", "+442082538605".
PHONE = re.compile(r"(?<![\w+])(\(?\+?\(?\d[\d \t\u00a0().\-]{5,24}\d)(?!\w)")
PHONE_LABEL = re.compile(r"(tel[eé]?fono|t[eé]l[eé]phone|telefon|\btel\b|\bt[eé]l\b|phone|whatsapp|m[oó]vil|mobile|celular|\bcel\b|llama|\bcall\b|hotline|тел|전화)", re.I)
FAX = re.compile(r"(?:fax|telefax|(?<![\w])f)\W{0,4}$", re.I)
# A number printed after a registration / tax label is a company number, not a phone.
ID_LABEL = re.compile(r"(?:reg(?:istration|istro|\.)?(?: ?(?:no|number|#))?|vat|nip|regon|krs|tax(?: ?id)?|n\.?i\.?f|c\.?i\.?f|n\.?i\.?t|r\.?f\.?c|cnpj|e\.?i\.?n|iban|siret|siren|p\.? ?iva|kvk|"
                      r"company (?:no|number)|license|licen[cs]ia|사업자등록번호|등록번호)\W{0,6}$", re.I)
NOT_A_PHONE = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")  # an IP address
PLACEHOLDER = re.compile(r"12345678|(\d)\1{7}")  # 912 345 678, 0000000000: a sample number, not a phone
DATE = re.compile(r"^\(?(?:\d{1,2}[.\-]\d{1,2}[.\-](?:19|20)\d\d|(?:19|20)\d\d[.\-]\d{1,2}[.\-]\d{1,2})")
EMAIL = re.compile(r"[\w.+\-]+@[\w\-]+\.[\w.\-]*[A-Za-z]")
STREET_WORD = r"(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Parkway|Pkwy|Highway|Hwy|Way|Lane|Ln|Court|Ct|Place|Pl|Plaza|Terrace|Trail)"
# House number first (US / UK form). Spaces only: a street line never runs over a line break.
STREET = re.compile(
    # Not a clause number ("4.2 The place of jurisdiction ...") and not "Place of / Court of / Way to ...": those are sentences.
    r"(?<![\w.,])(\d{1,6}[A-Za-z]?[ \t]+(?:(?!bis\b|ter\b)[A-Za-z0-9.'#-]+[ \t]+){1,5}?" + STREET_WORD + r"\b(?![ \t]+(?:of|to|for|in|that|is)\b)\.?"
    r"(?:[ ,]+(?:Suite|Ste|Unit|#)\.?[ \t]*[A-Za-z0-9-]+)?)", re.I)
# Street word first (Spanish, Italian, French, Portuguese form): "Av. Insurgentes Nte. 259", "Calle Pedro Antonio Bobea ... No. 487".
STREET_FIRST = re.compile(r"^(?:Calle|C/|Av\.|Avda\.?|Avenida|Blvd\.?|Boulevard|Carrera|Cra\.?|Paseo|Calzada|Carretera|Camino|Via|Viale|Piazza|Corso|Rue|Rua|Chemin)[ \t]+\S.*\d", re.I)
# A line that only says an address follows: the next printed line is the address.
ADDRESS_LABEL = re.compile(r"^(?:store[ \t]+location|our[ \t]+location|location|address|direcci[oó]n|domicilio|ubicaci[oó]n|adresse|adres|indirizzo|endere[cç]o|find[ \t]+us|visit[ \t]+us|адрес)[ \t]*:?[ \t]*(.*)$", re.I)
CITY_STATE_ZIP = re.compile(r"([A-Z][A-Za-z .'-]{2,30}),\s*([A-Z]{2})\.?\s+(\d{5})(?:-\d{4})?")
COUNTRIES = frozenset(c.casefold() for c in (
    "USA", "U.S.A.", "United States", "United States of America", "Estados Unidos", "Canada", "Mexico", "México", "Dominican Republic", "República Dominicana",
    "Republica Dominicana", "Puerto Rico", "Panama", "Panamá", "Colombia", "Venezuela", "Peru", "Perú", "Chile", "Argentina", "Brazil", "Brasil", "Ecuador", "Guatemala",
    "Honduras", "El Salvador", "Costa Rica", "Nicaragua", "Belize", "Bolivia", "Paraguay", "Uruguay", "Cuba", "Jamaica", "Bahamas", "Aruba", "Curaçao", "Curacao",
    "United Kingdom", "UK", "England", "Ireland", "France", "Spain", "España", "Italy", "Italia", "Germany", "Deutschland", "Netherlands", "The Netherlands", "Belgium",
    "Switzerland", "Austria", "Portugal", "Greece", "Poland", "Polska", "Czech Republic", "Czechia", "Slovakia", "Hungary", "Romania", "Bulgaria", "Sweden", "Norway",
    "Denmark", "Finland", "Latvia", "Lithuania", "Estonia", "Georgia", "Turkey", "Türkiye", "Russia", "Ukraine", "San Marino", "Malta", "Cyprus", "Israel",
    "United Arab Emirates", "UAE", "Saudi Arabia", "Kuwait", "Qatar", "India", "China", "Hong Kong", "Japan", "South Korea", "Korea", "Singapore", "Australia"))

# ROUND 147.2 — two printed facts the address line alone does not give.
# The country a site's own ending names ("mundoleparfum.com.mx" -> Mexico). Used only to accept a country the page itself prints on a line of its own.
COUNTRY_OF_ENDING = {
    "mx": ("mexico", "méxico"), "do": ("dominican republic", "república dominicana", "republica dominicana"), "es": ("spain", "españa"), "it": ("italy", "italia"),
    "fr": ("france",), "de": ("germany", "deutschland"), "pl": ("poland", "polska"), "pt": ("portugal",), "nl": ("netherlands", "the netherlands"), "be": ("belgium",),
    "ch": ("switzerland",), "at": ("austria",), "gr": ("greece",), "cz": ("czech republic", "czechia"), "ie": ("ireland",), "uk": ("united kingdom", "uk"),
    "ca": ("canada",), "br": ("brazil", "brasil"), "ar": ("argentina",), "cl": ("chile",), "pe": ("peru", "perú"), "ve": ("venezuela",), "pa": ("panama", "panamá"),
    "ec": ("ecuador",), "gt": ("guatemala",), "cr": ("costa rica",), "uy": ("uruguay",), "py": ("paraguay",), "bo": ("bolivia",), "tr": ("turkey", "türkiye"),
    "in": ("india",), "jp": ("japan",), "au": ("australia",), "sm": ("san marino",), "il": ("israel",), "ae": ("united arab emirates", "uae"),
}
# The capital of a country: read as the city only when it closes the street line and that country is printed with the address.
CAPITAL_OF = {
    "dominican republic": ("Santo Domingo",), "república dominicana": ("Santo Domingo",), "republica dominicana": ("Santo Domingo",), "mexico": ("Ciudad de México", "Mexico City"),
    "méxico": ("Ciudad de México", "Ciudad de Mexico"), "panama": ("Panama City", "Ciudad de Panamá"), "panamá": ("Ciudad de Panamá", "Panamá"), "colombia": ("Bogotá", "Bogota"),
    "venezuela": ("Caracas",), "peru": ("Lima",), "perú": ("Lima",), "chile": ("Santiago",), "argentina": ("Buenos Aires",), "ecuador": ("Quito",), "guatemala": ("Guatemala City", "Ciudad de Guatemala"),
    "honduras": ("Tegucigalpa",), "el salvador": ("San Salvador",), "costa rica": ("San José", "San Jose"), "nicaragua": ("Managua",), "paraguay": ("Asunción", "Asuncion"),
    "uruguay": ("Montevideo",), "cuba": ("La Habana", "Havana"), "jamaica": ("Kingston",), "bahamas": ("Nassau",), "puerto rico": ("San Juan",), "spain": ("Madrid",), "españa": ("Madrid",),
    "france": ("Paris",), "italy": ("Roma", "Rome"), "italia": ("Roma",), "portugal": ("Lisboa", "Lisbon"), "greece": ("Athens",), "united kingdom": ("London",), "uk": ("London",),
}

DIRECTORY = re.compile(r"(yelp\.|yellowpages|manta\.com|bbb\.org|zoominfo|dnb\.com|naicslist|opencorporates|importgenius|panjiva|mapquest|nextdoor|chamberofcommerce|"
                       r"bizapedia|buzzfile|cortera|datamyne|volza|trademap|rocketreach|apollo\.io|lusha|crunchbase|kompass|europages|alibaba|amazon\.|ebay\.|linkedin\.com|pissedconsumer|trustpilot|sitejabber|complaintsboard|glassdoor|indeed\.|leadiq|leadstal|konaequity|signalhire|contactout|datanyze|owler\.)", re.I)
PEOPLE_SEARCH = re.compile(r"(whitepages|spokeo|beenverified|truepeoplesearch|fastpeoplesearch|radaris|peoplefinders|intelius|mylife|thatsthem|nuwber|"
                           r"instantcheckmate|truthfinder|peekyou|clustrmaps|usphonebook|411\.com)", re.I)
PRESS = re.compile(r"(news|times\.|herald|tribune|gazette|journal|magazine|wwd\.com|prnewswire|businesswire|medium\.com|blogspot|wordpress\.com|reddit\.com|basenotes)", re.I)
SOCIAL = re.compile(r"(^|\.)(facebook|instagram)\.com$", re.I)
REGISTRY = re.compile(r"(sunbiz\.org|dos\.ny\.gov|sos\.state\.tx\.us|sos\.texas\.gov|bizfileonline\.sos\.ca\.gov|njportal\.com|uspto\.gov|inegi\.org\.mx|sec\.gov)$", re.I)
TENANT = re.compile(r"(mall|plaza|outlets?\b|market|galleria|shoppes|expo|tradeshow|trade-show|exhibitor|/stores?/|/tenants?/|/directory/|/vendors?/)", re.I)


def phones_in(text: str) -> list[str]:
    """Phones exactly as printed, labelled ones ("Tel", "Phone", "Teléfono") first. One line at a time."""
    labelled, plain = [], []
    for line in text.split("\n"):
        has_label = bool(PHONE_LABEL.search(line))
        for m in PHONE.finditer(line):
            raw = m.group(1).strip()
            if raw.startswith("(") and ")" not in raw:
                raw = raw[1:]
            n, plus = len(re.sub(r"\D", "", raw)), "+" in raw[:3]
            groups = len(re.findall(r"\d+", raw))
            if n < 10 or n > 15 or DATE.match(raw) or FAX.search(line[:m.start()]) or ID_LABEL.search(line[:m.start()]) or NOT_A_PHONE.search(raw) or PLACEHOLDER.search(re.sub(r"\D", "", raw)):
                continue
            if groups == 1 and not plus and n > 11:
                continue  # a bare 12-digit run is a code even after a "Tel" label
            if not plus and not has_label and (groups < 3 or n > 12):
                continue  # a bare digit run with no "+" and no "Tel" label is an order number, a code, a barcode
            (labelled if has_label else plain).append(raw)
    return list(dict.fromkeys(labelled + plain))


def emails_in(text: str) -> list[str]:
    return list(dict.fromkeys(e.lower() for e in EMAIL.findall(text)))


def _first_segment(line: str) -> str:
    return line.split(",")[0].strip(" \t.;:")


def _looks_like_address(v: str) -> bool:
    return (6 <= len(v) <= 120 and "@" not in v and bool(re.search(r"\d", v)) and len(re.findall(r"[^\W\d_]{2,}", v)) >= 2
            and len(re.sub(r"\D", "", v)) < 12 and not PHONE.search(v) and not re.search(r"\d:\d\d|\b\d{1,2}[ \t]?(?:am|pm)\b", v, re.I))


def _place_after(lines: list[str], i: int, street: str, host: str = "") -> dict:
    """City / state / zip / country printed with the street: the rest of its line, the line after it, the line before it.
    Every value is a copy of printed text. `host` is the site that served the page (see the two ROUND 147.2 rules at the end)."""
    place: dict = {}
    rest = lines[i].split(street, 1)[1] if street in lines[i] else ""
    nxt = lines[i + 1].strip() if i + 1 < len(lines) and len(lines[i + 1]) < 90 else ""
    c = CITY_STATE_ZIP.search(rest + "\n" + nxt)
    if c:
        place = {"city": c.group(1).strip(), "state": c.group(2), "zip": c.group(3)}
    segs = [x.strip(" \t.;") for x in (rest + "," + nxt).split(",") if x.strip(" \t.;")]
    for k, seg in enumerate(segs):
        m = re.match(r"^(\d{5})[ \t]+([A-Z]{2})$", seg) or re.match(r"^([A-Z]{2})[ \t]+(\d{5})(?:-\d{4})?$", seg)
        if m and "state" not in place:
            st, zp = (m.group(2), m.group(1)) if m.group(1).isdigit() else (m.group(1), m.group(2))
            place.update(state=st, zip=zp)
            if k > 0 and "city" not in place and re.fullmatch(r"[^\W\d_][^\d,]{1,39}", segs[k - 1]):
                place["city"] = segs[k - 1]
            continue
        m = re.match(r"^(\d{4,5})[ \t]+([^\W\d_][^\d,]{1,39})$", seg)  # "06350 Ciudad de México", "16452 Athens"
        if m and "city" not in place:
            place.update(zip=m.group(1), city=m.group(2).split(" (")[0].strip())
        if seg.casefold() in COUNTRIES and "country" not in place:
            place["country"] = seg
    if "country" not in place:
        for j in (i - 1, i + 1, i + 2):
            if 0 <= j < len(lines) and lines[j].strip(" \t.,;").casefold() in COUNTRIES:
                place["country"] = lines[j].strip(" \t.,;")
                break
    if "country" not in place and host:
        # A country printed on a line of its own anywhere on the page, when it is the only country printed that way and it is the
        # country of the site's own ending. A country list (a shipping or language menu) prints several and is not read.
        alone = {x.strip(" \t.,;") for x in lines if x.strip(" \t.,;").casefold() in COUNTRIES}
        names = COUNTRY_OF_ENDING.get(host.rsplit(".", 1)[-1].lower(), ())
        if alone and all(x.casefold() in names for x in alone):
            place["country"] = sorted(alone)[0]
    if "city" not in place and place.get("country"):
        # "... No. 487 Bella vista Santo Domingo" under the heading "Dominican Republic": the capital that closes the street line.
        line = lines[i].strip(" \t.,;")
        for capital in CAPITAL_OF.get(place["country"].casefold(), ()):
            m = re.search(r"\d.*[ \t,](" + re.escape(capital) + r")$", line, re.I)
            if m:
                place["city"] = m.group(1)
                break
    return place


def address_in(text: str, host: str = "") -> tuple[str, dict] | None:
    """First printed street line, with the city / state / zip / country printed with it (if any). Read line by line."""
    lines = text.split("\n")
    for i, raw in enumerate(lines):
        line = raw.strip()
        if not line or len(line) > 200:
            continue
        lab = ADDRESS_LABEL.match(line)
        if lab:
            j, value = (i, lab.group(1)) if lab.group(1).strip() else (i + 1, lines[i + 1] if i + 1 < len(lines) else "")
            street = _first_segment(value)
            if _looks_like_address(street) and not STREET.search(line):
                return street, _place_after(lines, j, street, host)
        m = STREET.search(line)
        if m:
            return m.group(1).strip(), _place_after(lines, i, m.group(1), host)
        if STREET_FIRST.match(line) and _looks_like_address(_first_segment(line)):
            return _first_segment(line), _place_after(lines, i, _first_segment(line), host)
    return None


def name_printed(text: str, name: str) -> str | None:
    """The company name exactly as the page prints it, or None."""
    words = [re.escape(w) for w in re.split(r"\s+", (name or "").strip()) if w]
    if not words:
        return None
    m = re.search(r"\b" + r"[\s,.&'-]*".join(words) + r"\b", text, re.I)
    return m.group(0) if m else None


def classify(lead_url: str, company: dict, own_hosts: list[str]) -> str:
    """Source type of a result page, or a NOT_EVIDENCE type when it may only be a lead."""
    host = host_of(lead_url)
    if PEOPLE_SEARCH.search(host):
        return "people_search"
    if SOCIAL.search(host):
        return "own_social"
    if REGISTRY.search(host):
        return "registry"
    if host in own_hosts:
        return "own_site"
    if DIRECTORY.search(host):
        return "directory"
    if TENANT.search(lead_url):
        return "tenant_page"
    if PRESS.search(host):
        return "press"
    # An unknown host counts as the business's own site only when the host itself carries the business name
    # or the mailbox name (perfumehut12@gmail.com -> perfumehut.com). Anything else is treated as a directory.
    squeezed = re.sub(r"[^a-z0-9]", "", host.rsplit(".", 1)[0])
    keys = [re.sub(r"[^a-z0-9]", "", (company.get("name") or "").lower())] + [re.sub(r"[^a-z]", "", e.split("@")[0]) for e in company.get("_emails", [])]
    return "own_site" if any(len(k) >= 5 and (k in squeezed or squeezed in k) for k in keys) and len(squeezed) >= 5 else "directory"


SITE_BUILDER = re.compile(r"\.(webnode\.\w+|wixsite\.com|weebly\.com|myshopify\.com|square\.site|godaddysites\.com|jimdosite\.com|jimdofree\.com|mystrikingly\.com|site123\.me)$", re.I)


def _squeeze(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def classify_page(page: Page, company: dict, own_hosts: list[str]) -> str:
    """Source type of a SAVED page, read with its text. A host the URL alone cannot place counts as the company's own page
    only in two cases, and only when the page prints this record's email or a mailbox at the company's own domain:
      - a second site of the company: its host starts with the same 4 letters as the company domain (bhpcworld.com ->
        bhpcfragrance.in, dfni-frontier.com -> dfnionline.com);
      - a site-builder page (webnode, wixsite, ...) that prints the record's own email.
    A review site, a data broker or any other third party that prints the company's email stays a directory: not evidence."""
    st = classify(page.url, company, own_hosts)
    host = host_of(page.url)
    if st != "directory" or DIRECTORY.search(host):
        return st
    printed = emails_in(page.text)
    own_email = bool(set(company.get("_emails", [])) & set(printed))
    if not own_email and not set(own_hosts) & {e.split("@")[1] for e in printed}:
        return st
    if SITE_BUILDER.search(host):
        return "own_site" if own_email else st
    label = _squeeze(host.split(".")[-2] if host.count(".") else host)
    stems = [_squeeze(h.split(".")[0])[:4] for h in own_hosts] + [_squeeze(company.get("name"))[:4]]
    return "own_site" if any(len(k) == 4 and label.startswith(k) for k in stems) else st


def prints_company_email(page: Page, company: dict) -> bool:
    """The page prints this record's email, or a mailbox at the company's own (non-provider) domain."""
    printed = emails_in(page.text)
    return bool(set(company.get("_emails", [])) & set(printed) or set(company.get("_own_hosts", [])) & {e.split("@")[1] for e in printed})


def facts(company: dict, page: Page, source_type: str, want: list[str], page_name: str | None = None) -> list[dict]:
    """Candidates for the fields this record is missing, read from one saved page."""
    out: list[dict] = []
    cid = company["company_id"]
    addr = address_in(page.text, host_of(page.url) if source_type == "own_site" else "")
    place = addr[1] if addr else None
    if "phone" in want:
        for p in phones_in(page.text)[:3]:
            out.append(candidate(cid, "phone", p, source_type, page, place=place, page_name=page_name))
    if "address" in want and addr:
        out.append(candidate(cid, "address", addr[0], source_type, page, place=place, page_name=page_name))
        for k in ("city", "state", "country"):
            if place.get(k):
                out.append(candidate(cid, k, place[k], source_type, page, place=place, page_name=page_name))
    # The website is the host that served the page: only for the company's own domain, or a host that carries its name.
    # ROUND 148.2: also the host the company's own domain redirects to (the page carries redirected_from).
    if "website" in want and source_type == "own_site" and (classify(page.url, company, company.get("_own_hosts", [])) == "own_site" or getattr(page, "redirected_from", "")):
        host = host_of(page.url)
        if host:
            out.append(candidate(cid, "website", host, source_type, page, place=place, page_name=page_name))
    # A social page that is the business's own: its address is the candidate (the rule still needs an identity key to apply it).
    if source_type == "own_social":
        kind = "facebook" if "facebook." in host_of(page.url) else "instagram" if "instagram." in host_of(page.url) else None
        path = page.url.split("?")[0].rstrip("/")
        if kind and kind in want and not re.search(r"/(login|sharer|share|posts|photos|videos|reel|p|events|groups|watch|story\.php|permalink\.php)(/|$|\.)", path) and path.count("/") >= 3:
            out.append(candidate(cid, kind, path, source_type, page, place=place, page_name=page_name))
    if out and mailbox_row_names_company(page, company):
        for c in out:
            c["mailbox_row_names_company"] = True
    return out


def mailbox_row_names_company(page: Page, company: dict) -> bool:
    """ROUND 149.2: a printed line that holds a mailbox at the company's own domain also prints the company's name.
    The rule asks for it only on a page that lists many companies."""
    own = set(company.get("_own_hosts", []))
    name = company.get("name") or ""
    for line in page.text.split("\n"):
        # The name must be printed beside the mailbox, not inside it: "sales@perfumehut.com" does not print "Perfume Hut".
        if any(e.split("@")[1] in own for e in emails_in(line)) and name_printed(re.sub(r"https?://\S+|www\.\S+", " ", EMAIL.sub(" ", line)), name):
            return True
    return False


def wanted(company: dict) -> list[str]:
    """Fill-blank only: the engine looks for the fields this record does not have."""
    missing = company.get("missing")
    if missing is not None:
        return [m for m in missing if m in ("phone", "address", "website")]
    return [k for k in ("phone", "address", "website") if not company.get(k)]


def open_leads(company: dict, ctx, leads: list[Lead], allow: tuple[str, ...], limit: int = 3) -> list[tuple[Page, str]]:
    """Open the best leads whose source type is allowed. Directories, people-search and press are never opened."""
    pages: list[tuple[Page, str]] = []
    for lead in leads:
        if len(pages) >= limit:
            break
        st = classify(lead.url, company, company.get("_own_hosts", []))
        if st not in allow:
            continue
        page = ctx.fetch(company["company_id"], lead.url)
        if page and not page.dead:
            pages.append((page, st))
    return pages
