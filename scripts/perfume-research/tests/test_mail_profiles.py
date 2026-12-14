"""ROUND 156.2 — profiles from all the mail and the phone cards. Made-up messages only."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import mail_profiles as mp  # noqa: E402
import mail_signatures as ms  # noqa: E402

REPLY = """Hola Ana, confirmado el pedido.
Saludos,
The Owner

On Mon, Jan 5, 2026 at 10:00 AM Ana Example <ana@example-trading.com> wrote:
> Attached is the offer.
> Best regards,
> Ana Example
> Example Trading LLC
> Tel: +1 (305) 555-0142
> ana@example-trading.com
>
> On Sun, Jan 4, 2026 at 9:00 AM Someone Else <other@elsewhere.com> wrote:
> > Saludos,
> > Otra Persona
> > Tel 81 5555 0177
"""


class Quoted(unittest.TestCase):
    def test_only_the_quote_whose_header_names_the_companys_email_is_read(self):
        got = mp.quoted_of(REPLY, ["ana@example-trading.com"])
        self.assertEqual(len(got), 1)
        sig = ms.signature("\n".join(got[0]), "Ana Example")
        self.assertEqual(sig[:3], ["Ana Example", "Example Trading LLC", "Tel: +1 (305) 555-0142"])
        self.assertFalse(any("Otra Persona" in x or "5555 0177" in x for x in got[0]))      # the nested quote is someone else's
        self.assertFalse(any("The Owner" in x for x in got[0]))                              # the owner's own lines are not a quote

    def test_a_quote_of_someone_else_gives_nothing(self):
        self.assertEqual(mp.quoted_of(REPLY, ["nobody@example-trading.com"]), [])
        self.assertEqual([b[1] for b in mp.quoted_of(REPLY, ["other@elsewhere.com"])], ["Otra Persona"])

    def test_outlook_header_and_a_wrapped_gmail_header(self):
        outlook = "ok\n\nFrom: Ana Example <ana@example-trading.com>\nSent: Monday, January 5, 2026\nTo: Owner <me@owner-shop.com>\nSubject: offer\n\nRegards,\nAna Example\nTel: +1 (305) 555-0142\n"
        self.assertEqual([x for x in mp.quoted_of(outlook, ["ana@example-trading.com"])[0] if x][-2:], ["Ana Example", "Tel: +1 (305) 555-0142"])
        self.assertEqual(mp.quoted_of(outlook, ["me@owner-shop.com"]), [])                   # the To: line names the owner, not the writer
        wrapped = "ok\n\nOn Mon, Jan 5, 2026 at 10:00 AM Ana Example\n<ana@example-trading.com> wrote:\n> Regards,\n> Ana Example\n> Tel: +1 (305) 555-0142\n"
        self.assertEqual([x for x in mp.quoted_of(wrapped, ["ana@example-trading.com"])[0] if x][-1], "Tel: +1 (305) 555-0142")


class Cards(unittest.TestCase):
    def test_a_card_name_matches_a_full_name_never_a_first_name_alone(self):
        self.assertEqual(mp.name_key("Ana  EXAMPLE"), mp.name_key("Example, Ana"))
        self.assertLess(len(mp.name_key("Ana")), 2)                                          # run() asks for 2 or more words
        self.assertNotEqual(mp.name_key("Ana Example"), mp.name_key("Ana Example Ruiz"))


class Signer(unittest.TestCase):
    def block(self, first):
        b = {"name": None, "sig": [first, "Tel 305 555 0142"]}
        mp.signer(b)
        return b.get("name")

    def test_first_line_under_the_closing_is_the_signer_only_when_it_is_a_full_name(self):
        self.assertEqual(self.block("Ana Example"), "Ana Example")
        self.assertEqual(self.block("Ana de la Example Ruiz,"), "Ana de la Example Ruiz")
        for not_a_name in ("Ana", "Have a nice day", "Sales Manager", "Example Trading LLC", "Buen dia", "The Team", "ana example", "Tel 305 555 0142", "A VER ASI"):
            self.assertIsNone(self.block(not_a_name), not_a_name)

    def test_a_name_already_matched_to_the_display_name_is_kept(self):
        b = {"name": "Ana Example", "sig": ["Bob Other", "x"]}
        mp.signer(b)
        self.assertEqual((b["name"], b.get("name_from")), ("Ana Example", None))


class Theirs(unittest.TestCase):
    def block(self, lines):
        return {**ms.extract(lines, "Ana Example", "ana@example-trading.com"), "sig": lines}

    def test_a_block_with_the_owners_phone_or_domain_is_the_owners_signature(self):
        own = self.block(["Staff Person", "Owner Shop", "956-555-0100", "1 Owner St"])
        self.assertFalse(mp.theirs(own, "scanner@gmail.com", {"9565550100"}, set()))
        self.assertFalse(mp.theirs(self.block(["Staff Person", "staff@owner-shop.com"]), "scanner@gmail.com", set(), {"owner-shop.com"}))

    def test_a_block_that_prints_only_somebody_elses_email_is_not_the_senders(self):
        other = self.block(["Lic. Other Person", "o.person@another-firm.com.mx", "Tel. Oficina: 55 5555 0101"])
        self.assertFalse(mp.theirs(other, "ana@example-trading.com", set(), set()))
        self.assertTrue(mp.theirs(self.block(["Ana Example", "sales@example-trading.com"]), "ana@example-trading.com", set(), set()))   # same own domain
        self.assertFalse(mp.theirs(self.block(["Bob", "bob@gmail.com"]), "ana@gmail.com", set(), set()))                                # free mail: the same address only
        self.assertTrue(mp.theirs(self.block(["Ana Example", "Tel 305 555 0142"]), "ana@gmail.com", set(), set()))                      # no email printed


class Listing(unittest.TestCase):
    def test_list_rows_are_grouped_per_company_and_only_incomplete_ones_are_kept(self):
        rows = [{"company_id": "c1", "company": "Example Trading", "email": "Ana@Example-Trading.com", "missing": ["phone"], "msgs_in": 5, "company_named_after_email": False},
                {"company_id": "c1", "company": "Example Trading", "email": "bob@example-trading.com", "missing": ["address"], "msgs_in": 2, "company_named_after_email": False},
                {"company_id": "c2", "company": "Complete Co", "email": "x@complete.com", "missing": [], "msgs_in": 99, "company_named_after_email": False},
                {"company_id": "c3", "company": "x@gmail.com", "email": "x@gmail.com", "missing": [], "msgs_in": 9, "company_named_after_email": True}]
        got = mp.companies_of(rows)
        self.assertEqual([(c["id"], c["missing"], c["emails"]) for c in got],
                         [("c3", [], ["x@gmail.com"]), ("c1", ["address", "phone"], ["ana@example-trading.com", "bob@example-trading.com"])])


if __name__ == "__main__":
    unittest.main()
