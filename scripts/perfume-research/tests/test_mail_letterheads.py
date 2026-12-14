"""ROUND 153.2 — letterheads of attached documents. Every document here is made up; no owner mail is in the repository."""
import os
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import mail_letterheads as ml  # noqa: E402
import mail_signatures as ms  # noqa: E402

CO = {"id": "c1", "name": "Example Trading LLC", "emails": ["ana@example-trading.com"], "missing": ["phone", "address", "website"]}
INVOICE = ["EXAMPLE TRADING LLC", "1200 Example Ave", "Miami, FL 33101", "Tel. 305-555-0142 - ana@example-trading.com", "www.example-trading.com", "COMMERCIAL INVOICE",
           "BUYER SHOP INC", "77 Buyer Street", "Laredo TX 78040", "MR BUYER 956-555-0199", "REF # DESCRIPTIONS QTY PRICE TOTAL", "1 SET 3.4 OZ 220 55 12100"]


class Header(unittest.TestCase):
    def test_header_ends_at_the_title_under_a_letterhead_so_the_buyer_block_is_not_read(self):
        head = ml.header(INVOICE)
        self.assertEqual(head[-1], "www.example-trading.com")
        got = ml.read_header(head, CO)
        self.assertEqual([p["value"] for p in got["phones"]], ["305-555-0142"])            # not the buyer's 956-555-0199
        self.assertEqual(got["address"]["street"], "1200 Example Ave")                     # not 77 Buyer Street
        self.assertEqual(got["website"], "example-trading.com")
        self.assertEqual(got["identity"], "prints ana@example-trading.com")

    def test_a_title_on_the_first_lines_does_not_end_the_header(self):
        self.assertEqual(ml.header(["Statement", "Example Trading LLC", "Tel# 305-555-0142", "Date"])[:3], ["Statement", "Example Trading LLC", "Tel# 305-555-0142"])

    def test_header_ends_at_bill_to_and_at_a_table_heading(self):
        self.assertEqual(ml.header(["Example Trading LLC", "Bill To: Buyer Shop Inc", "77 Buyer Street"]), ["Example Trading LLC"])
        self.assertEqual(ml.header(["Example Trading LLC", "UPC  Description  Price", "123  SET  10"]), ["Example Trading LLC"])

    def test_the_owners_own_letterhead_is_never_read(self):
        lines = ["Owner Shop LLC", "1 Owner St.", "+19565550100", "acct@owner-shop.com", "INVOICE", "Example Trading LLC"]
        self.assertEqual(ml.header(lines, ("owner-shop.com",)), [])

    def test_156_2_a_letter_ends_at_its_date_so_the_addressee_is_never_read(self):
        """Seen live: an agency's welcome letter printed the agency, the date, then the ADDRESSEE'S name and home address."""
        letter = ["INS WELCOME", "EXAMPLE AGENCY", "5517 EXAMPLE # 17", "LAREDO, TX 78041", "August 3, 2023", "A PRIVATE PERSON", "77 Home Ct", "LAREDO, TX 78045", "Dear A PRIVATE PERSON,"]
        head = ml.header(letter)
        self.assertEqual(head[-1], "LAREDO, TX 78041")
        self.assertIsNone(ml.read_header(head, {"id": "c", "name": "Example Agency", "emails": ["a@example-agency.com"]})["address"])
        self.assertEqual(ml.header(["Example Trading LLC", "Dear customer,", "77 Home Ct"]), ["Example Trading LLC"])
        # Without a date line the addressee can still sit lower down: an address is read only in the first lines of a header.
        low = ["A", "B", "C", "D", "E", "F", "77 Home Ct", "Laredo, TX 78045"]
        self.assertIsNone(ml.read_header(low, {"id": "c", "name": "x", "emails": []})["address"])

    def test_sheet_row_keeps_the_first_run_of_adjacent_cells_only(self):
        self.assertEqual(ml.row_line(["EXAMPLE TRADING LLC", None, None, "BUYER SHOP INC", "INVOICE # 6726"]), "EXAMPLE TRADING LLC")
        self.assertEqual(ml.row_line([None, "Tel:", "305-555-0142", None, "956-555-0199"]), "Tel:  305-555-0142")

    def test_a_row_of_prices_is_not_a_phone(self):
        self.assertEqual(ml.letterhead_phones("3.3 58.75 117.5 220 55 12100"), [])
        self.assertEqual(ml.letterhead_phones("Tel 201.555.0142"), ["201.555.0142"])


class Identity(unittest.TestCase):
    def test_header_must_name_the_company(self):
        self.assertIsNone(ml.names_company(["Other Supplier Inc", "Tel 305-555-0142"], CO))
        self.assertEqual(ml.names_company(["Example Trading LLC"], CO), "prints the name Example Trading LLC")
        self.assertEqual(ml.names_company(["see example-trading.com"], CO), "prints the domain example-trading.com")

    def test_first_two_words_of_a_shortened_name_but_never_two_words_of_the_trade(self):
        short = {"id": "c2", "name": "Seven Star Dist Inc.", "emails": ["sevenstar@aol.com"]}
        self.assertEqual(ml.names_company(["Seven Star Distributors Inc."], short), "prints the first two words of the name: Seven Star")
        trade = {"id": "c3", "name": "Perfume World Corp", "emails": ["pw@gmail.com"]}
        self.assertIsNone(ml.names_company(["Perfume World of Miami Inc."], trade))
        self.assertIsNone(ml.names_company(["write to sevenstar@aol.com is not printed here"], {"id": "c4", "name": "x", "emails": ["other@aol.com"]}))   # a free-mail domain names nobody


class Run(unittest.TestCase):
    """End to end on a made-up mail store: index rows, a saved attachment, the row and the evidence file."""

    def setUp(self):
        self.root = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.root, "MailData"))
        self.index = os.path.join(self.root, "MailData", "Envelope Index")
        con = sqlite3.connect(self.index)
        con.executescript("""
            CREATE TABLE addresses (ROWID INTEGER PRIMARY KEY, address TEXT, comment TEXT);
            CREATE TABLE mailboxes (ROWID INTEGER PRIMARY KEY, url TEXT);
            CREATE TABLE messages (ROWID INTEGER PRIMARY KEY, sender INTEGER, mailbox INTEGER, date_sent INTEGER);
            CREATE TABLE attachments (ROWID INTEGER PRIMARY KEY, message INTEGER, attachment_id TEXT, name TEXT);
            CREATE TABLE recipients (ROWID INTEGER PRIMARY KEY, message INTEGER, address INTEGER);
            INSERT INTO addresses VALUES (1, 'ana@example-trading.com', 'Ana Example'), (2, 'bob@other-supplier.com', ''), (3, 'me@owner-shop.com', '');
            INSERT INTO mailboxes VALUES (1, 'imap://ACCT/INBOX');
            INSERT INTO messages VALUES (2001, 1, 1, 1767600000), (2002, 2, 1, 1767600000), (2003, 2, 1, 1767700000);
            INSERT INTO attachments VALUES (1, 2001, '2', 'Invoice 100.pdf'), (2, 2002, '2', 'Price list.pdf'), (3, 2003, '2', 'not-downloaded.pdf');
            INSERT INTO recipients VALUES (1, 2001, 3), (2, 2002, 3), (3, 2003, 3);
        """)
        con.commit()
        con.close()
        self.docs = {"Invoice 100.pdf": INVOICE, "Price list.pdf": ["Some Other Company", "Tel 305-555-0177", "9 Other Road"]}
        for mid, name in ((2001, "Invoice 100.pdf"), (2002, "Price list.pdf")):
            d = os.path.join(self.root, "ACCT", "INBOX.mbox", "UUID", "Data", "2", "Attachments", str(mid), "2")
            os.makedirs(d)
            open(os.path.join(d, name), "wb").write(b"%PDF-made-up")
        self.ev = os.path.join(self.root, "evidence")

    def run_it(self, companies):
        con = ms.open_read_only(self.index)
        try:
            return ml.run(con, ms.Store(self.index), companies, self.ev, log=lambda *_: None, read=lambda p: self.docs[os.path.basename(p)])
        finally:
            con.close()

    def test_letterhead_values_are_taken_with_header_lines_as_evidence(self):
        other = {"id": "c9", "name": "Other Supplier Inc", "emails": ["bob@other-supplier.com"], "missing": ["phone"]}
        rows, held, n = self.run_it([CO, other])
        self.assertEqual([r["company_id"] for r in rows], ["c1"])
        row = rows[0]
        self.assertEqual((row["source_type"], [p["value"] for p in row["phone"]], row["address"]["street"]), ("owner_mail", ["305-555-0142"], "1200 Example Ave"))
        self.assertEqual(row["website_in_letterhead"]["value"], "example-trading.com")
        text = open(os.path.join(self.ev, row["phone"][0]["evidence_file"])).read()
        self.assertEqual(text.split("\n")[0], "URL: owner-mail")
        self.assertIn("ATTACHMENT: Invoice 100.pdf", text.split("\n")[1])
        self.assertNotIn("BUYER SHOP", text)                                               # header lines only
        self.assertNotIn("956-555-0199", text)
        # The other company's document does not name it: nothing is taken, the header is held for the lead.
        self.assertEqual([(h["company_id"], h["headers"][0]["document"]) for h in held], [("c9", "Price list.pdf")])
        self.assertEqual((n["missing_phone"], n["missing_phone_found"], n["missing_address_found"], n["documents_not_saved_on_disk"]), (2, 1, 1, 1))

    def test_a_value_printed_for_two_companies_is_dropped(self):
        self.docs["Price list.pdf"] = ["Other Supplier Inc", "Tel 305-555-0142"]            # the same phone as the first company's letterhead
        other = {"id": "c9", "name": "Other Supplier Inc", "emails": ["bob@other-supplier.com"], "missing": ["phone"]}
        rows, _, n = self.run_it([CO, other])
        self.assertEqual([r.get("phone") for r in rows], [None])                            # c1 keeps its address; nobody gets the shared phone
        self.assertEqual(n["missing_phone_found"], 0)


if __name__ == "__main__":
    unittest.main()
