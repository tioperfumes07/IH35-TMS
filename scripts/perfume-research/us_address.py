"""ROUND 179.10 — the ONE reader of "City, State ZIP" for every contact lane (mail signatures, letterheads, page reader, own-site crawler).

Before this, two copies of the pattern took a state only as two CAPITALS: "Los Angeles, Ca 90015" and "Brooklyn, New York 11201"
lost the city, the state and the ZIP and nothing said so.

  * two capitals: taken as printed, as before (a province such as "RM" too: other countries print the same shape);
  * two letters in any other case ("Ca", "ca") or a full state name in any case ("California", "NEW YORK"): taken only when it IS a
    US state AND the ZIP is one of that state's. "Centro, de 06350" is not Delaware and "Centro, la 45050" is not Louisiana.

What comes back is the printed text: a code in capitals ("Ca" -> "CA"), a full name as a name ("california" -> "California").
A full name is never turned into its code, so the quoted evidence line still prints the value (R178-4).
"""
from __future__ import annotations

import re

STATES = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas", "CA": "California", "CO": "Colorado", "CT": "Connecticut", "DE": "Delaware",
    "DC": "District of Columbia", "FL": "Florida", "GA": "Georgia", "HI": "Hawaii", "ID": "Idaho", "IL": "Illinois", "IN": "Indiana", "IA": "Iowa",
    "KS": "Kansas", "KY": "Kentucky", "LA": "Louisiana", "ME": "Maine", "MD": "Maryland", "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota",
    "MS": "Mississippi", "MO": "Missouri", "MT": "Montana", "NE": "Nebraska", "NV": "Nevada", "NH": "New Hampshire", "NJ": "New Jersey",
    "NM": "New Mexico", "NY": "New York", "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma", "OR": "Oregon",
    "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina", "SD": "South Dakota", "TN": "Tennessee", "TX": "Texas", "UT": "Utah",
    "VT": "Vermont", "VA": "Virginia", "WA": "Washington", "WV": "West Virginia", "WI": "Wisconsin", "WY": "Wyoming",
}
US_STATES = frozenset(STATES)
CODE_OF = {name.casefold(): code for code, name in STATES.items()}
# The first three digits of each state's ZIP codes (USPS), inclusive.
ZIP3 = {
    "AL": ((350, 369),), "AK": ((995, 999),), "AZ": ((850, 865),), "AR": ((716, 729),), "CA": ((900, 961),), "CO": ((800, 816),), "CT": ((60, 69),),
    "DE": ((197, 199),), "DC": ((200, 205), (569, 569)), "FL": ((320, 349),), "GA": ((300, 319), (398, 399)), "HI": ((967, 968),), "ID": ((832, 838),),
    "IL": ((600, 629),), "IN": ((460, 479),), "IA": ((500, 528),), "KS": ((660, 679),), "KY": ((400, 427),), "LA": ((700, 714),), "ME": ((39, 49),),
    "MD": ((206, 219),), "MA": ((10, 27), (55, 55)), "MI": ((480, 499),), "MN": ((550, 567),), "MS": ((386, 397),), "MO": ((630, 658),), "MT": ((590, 599),),
    "NE": ((680, 693),), "NV": ((889, 898),), "NH": ((30, 38),), "NJ": ((70, 89),), "NM": ((870, 884),), "NY": ((5, 5), (63, 63), (100, 149)),
    "NC": ((270, 289),), "ND": ((580, 588),), "OH": ((430, 459),), "OK": ((730, 749),), "OR": ((970, 979),), "PA": ((150, 196),), "RI": ((28, 29),),
    "SC": ((290, 299),), "SD": ((570, 577),), "TN": ((370, 385),), "TX": ((733, 733), (750, 799), (885, 885)), "UT": ((840, 847),), "VT": ((50, 59),),
    "VA": ((201, 201), (220, 246)), "WA": ((980, 994),), "WV": ((247, 268),), "WI": ((530, 549),), "WY": ((820, 831), (834, 834)),
}
_FULL = "|".join(sorted((re.escape(n).replace(r"\ ", r"[ \t]+") for n in STATES.values()), key=len, reverse=True))
STATE = rf"(?:(?i:{_FULL})|[A-Za-z]{{2}})"
_TAIL = rf",\s*({STATE})\b\.?,?\s+(\d{{5}})(?:-\d{{4}})?(?!\d)"
_PRINTED = re.compile(r"([A-Z][A-Za-z .'-]{1,30})" + _TAIL)
_LOWER = re.compile(r"(?:^|(?<=[,\n|]))[ \t]*([a-z][A-Za-z .'-]{1,30})" + _TAIL)      # "los angeles, ca 90015": the city starts its own piece
_STATE_ZIP = re.compile(rf"^({STATE})\.?[ \t]+(\d{{5}})(?:-\d{{4}})?$")
_ZIP_STATE = re.compile(rf"^(\d{{5}})[ \t]+({STATE})$")


def state_code(printed: str) -> str:
    """The two-letter code a printed state names ("Ca", "california" -> "CA"), or "" when it names no US state."""
    s = re.sub(r"\s+", " ", (printed or "").strip(" \t.,"))
    return s.upper() if s.upper() in US_STATES else CODE_OF.get(s.casefold(), "")


def zip_fits(code: str, zip5: str) -> bool:
    return any(lo <= int(zip5[:3]) <= hi for lo, hi in ZIP3.get(code, ()))


def state_as_kept(printed: str, zip5: str) -> str:
    """The state to keep for this printed state and ZIP, or "" when it is not one."""
    if re.fullmatch(r"[A-Z]{2}", printed):
        return printed
    code = state_code(printed)
    if not code or not zip_fits(code, zip5):
        return ""
    return code if len(printed) == 2 else STATES[code]


def city_state_zip(text: str) -> tuple[str, str, str] | None:
    """The first printed "City, State ZIP" -> (city, state, zip), or None."""
    for pattern in (_PRINTED, _LOWER):
        at = 0
        while m := pattern.search(text, at):
            state = state_as_kept(m.group(2), m.group(3))
            if state:
                return m.group(1).strip(), state, m.group(3)
            at = m.start(1) + 1
    return None


def state_zip(piece: str) -> tuple[str, str] | None:
    """A piece that is only "State ZIP" or "ZIP State" -> (state, zip), or None."""
    for pattern, s, z in ((_STATE_ZIP, 1, 2), (_ZIP_STATE, 2, 1)):
        m = pattern.match(piece)
        if m and (state := state_as_kept(m.group(s), m.group(z))):
            return state, m.group(z)
    return None
