"""ROUND 159.2 — phone cards linked by name. The rule itself is tested in contact-match.rules.test.ts; made-up names."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import card_links as cl  # noqa: E402


class CardLinks(unittest.TestCase):
    def test_only_live_named_companies_are_offered_with_people_from_the_app_and_the_mail(self):
        records = [{"id": "a", "name": "Example Trading"}, {"id": "m", "name": "Merged Co", "merged_into_id": "a"}, {"id": "x", "name": "Gone", "archived_at": "2026-01-01"},
                   {"id": "e", "name": "x@example.com", "name_is_email": True}]
        contacts = [{"kind": "person", "company_id": "a", "name": "Ana Example"}, {"kind": "phone_card", "company_id": "a", "name": "A card"}, {"kind": "person", "company_id": "a", "name": None}]
        got = cl.companies_of(records, contacts, {"companies": [{"company_id": "a", "names_used": ["Bob Example"]}]})
        self.assertEqual(got, [{"id": "a", "name": "Example Trading", "people": ["Ana Example", "Bob Example"]}])

    def test_the_rule_is_asked_through_the_bridge_once_and_never_decided_here(self):
        asked = []
        def bridge(ops):
            asked.append(ops)
            return [[{"tier": 1, "companyId": "a", "companyWord": "example", "personWord": "ana", "reason": "r"}, {"tier": None, "companyId": None, "companyWord": None, "personWord": None, "reason": "none"}]]
        out = cl.link([{"id": "1", "name": "Example-Ana", "phones": ["305 555 0142"]}, {"id": "2", "name": "Nobody", "phones": []}], [{"id": "a", "name": "Example Trading", "people": ["Ana Example"]}], bridge)
        self.assertEqual((len(asked), asked[0][0]["fn"]), (1, "linkCardsByName"))
        self.assertEqual((out[0]["tier"], out[0]["company"], out[0]["card_phone"], out[1]["tier"], out[1]["card_phone"]), (1, "Example Trading", "305 555 0142", None, ""))


if __name__ == "__main__":
    unittest.main()
