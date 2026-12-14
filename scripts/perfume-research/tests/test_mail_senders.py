#!/usr/bin/env python3
"""mail_senders.py — subject classes, bulk senders, the app match, the not-a-business flag, and the read-only index copy."""
import os, sqlite3, sys, tempfile, unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import mail_senders as ms  # noqa: E402


def index(path):
    """A tiny index with the columns the job reads: one shop account, one vendor, one customer, one newsletter, one third party."""
    db = sqlite3.connect(path)
    db.executescript("""
      create table mailboxes (ROWID integer primary key, url text, total_count integer default 0);
      create table addresses (ROWID integer primary key, address text, comment text);
      create table subjects (ROWID integer primary key, subject text);
      create table messages (ROWID integer primary key, global_message_id integer, subject_prefix text, subject integer, sender integer,
                             date_received integer, mailbox integer, list_id_hash integer, unsubscribe_type integer);
      create table recipients (ROWID integer primary key, message integer, address integer, type integer, position integer);
      create table labels (message_id integer, mailbox_id integer);
      insert into mailboxes values (1,'imap://ACCT-1/INBOX',0),(2,'imap://ACCT-1/Sent%20Mail',0),(3,'imap://ACCT-2/INBOX',0),(4,'imap://ACCT-2/Sent',0);
      insert into addresses values (1,'jpm@shop.example','Owner'),(2,'sales@vendor.example','Vendor Sales'),(3,'buyer@gmail.com','Ana Buyer'),
                                   (4,'news@mailer.example','Deals'),(5,'truck@haul.example','Hauler'),(6,'third@other.example','Third'),(7,'staff@shop.example','Staff');
      insert into subjects values (1,'Stock offer week 12'),(2,'please quote 20 pcs'),(3,'Weekly deals'),(4,'hello'),(5,'Invoice 991'),(6,'load update'),(7,'Purchase order 55');
    """)
    rows = [(1, 101, "", 1, 2, 1700000000, 1, 0), (2, 101, "", 1, 2, 1700000000, 3, 0),      # the same offer seen in two accounts: one message
            (3, 102, "Re: ", 2, 3, 1700100000, 1, 0), (4, 103, "", 3, 4, 1700200000, 1, 2), (5, 104, "", 4, 3, 1700300000, 1, 0),
            (6, 105, "", 5, 2, 1700400000, 1, 0), (7, 106, "", 7, 1, 1700500000, 2, 0), (8, 107, "", 6, 6, 1700600000, 1, 0),
            (9, 108, "", 4, 1, 1700700000, 2, 0), (10, 109, "", 4, 5, 1700800000, 3, 0), (11, 110, "", 4, 5, 1700800000, 4, 0),
            (12, 111, "", 7, 7, 1700900000, 2, 0)]
    db.executemany("insert into messages (ROWID, global_message_id, subject_prefix, subject, sender, date_received, mailbox, unsubscribe_type) values (?,?,?,?,?,?,?,?)", rows)
    db.executemany("insert into recipients (message, address, type, position) values (?,?,0,?)",
                   [(7, 2, 0), (8, 1, 0), (8, 3, 1), (9, 3, 0), (12, 2, 0), (1, 1, 0)])
    db.commit(); db.close()


COMPANIES = [{"id": "v", "name": "Vendor Inc", "emails": ["sales@vendor.example"]}, {"id": "b", "name": "buyer@gmail.com", "name_is_email": True, "emails": ["buyer@gmail.com"]},
             {"id": "h", "name": "Haul Freight", "emails": ["truck@haul.example"]}, {"id": "x", "name": "Gone", "emails": ["old@gone.example"], "archived_at": "2026-01-01"}]
VIEW = [{"kind": "person", "name": "Vera Vendor", "email": "sales@vendor.example", "company_id": "v"}, {"kind": "person", "name": None, "email": "buyer@gmail.com", "company_id": "b"}]


class MailSenders(unittest.TestCase):
    def test_subject_classes(self):
        for subject, want in (("URGENT QUOTE", "they_ask_us"), ("Please quote attached list", "they_ask_us"), ("RFQ 2231", "they_ask_us"), ("Necesito lista de precios", "they_ask_us"),
                              ("Re: FW: needs list", "they_ask_us"), ("Stock list December", "they_offer_us"), ("Oferta especial", "they_offer_us"), ("New price list", "they_offer_us"),
                              ("Purchase order 4411", "order_to_us"), ("PO 1234", "order_to_us"), ("Nuestro pedido", "order_to_us"), ("Invoice 20031", "invoice_to_us"),
                              ("Factura A-22", "invoice_to_us"), ("Proforma", "invoice_to_us"), ("Comprobante de pago", "payment"), ("Wire sent", "payment"),
                              ("New contact", "introduction"), ("Presentación de la empresa", "introduction"), ("Cotización", "quote_direction_unclear"), ("order", "order_direction_unclear")):
            self.assertEqual(ms.classify(subject), want, subject)
        for subject in ("hello", "Feliz navidad", "meeting tomorrow", "", "tipo de cambio"):
            self.assertIsNone(ms.classify(subject), subject)

    def test_bulk_addresses(self):
        for a in ("noreply@x.com", "no-reply@x.com", "newsletter@x.com", "info@shared1.ccsend.com", "x@bounce.mailchimp.com", "alerts@bank.com"):
            self.assertTrue(ms.is_bulk_address(a), a)
        for a in ("sales@vendor.example", "ana@gmail.com", "newton@x.com"):
            self.assertFalse(ms.is_bulk_address(a), a)

    def test_the_live_index_is_refused_and_the_copy_is_read_only(self):
        with self.assertRaises(SystemExit):
            ms.open_copy("~/Library/Mail/V10/MailData/Envelope Index")
        with tempfile.TemporaryDirectory() as tmp:
            p = os.path.join(tmp, "copy.db"); index(p)
            db = ms.open_copy(p)
            with self.assertRaises(sqlite3.OperationalError):
                db.execute("delete from messages")
        src = open(ms.__file__).read()
        for word in ("requests.", "urllib", "psycopg", "DATABASE_URL", "subprocess", "smtplib", "imaplib"):
            self.assertNotIn(word, src)

    def test_accounts_messages_senders_and_match(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = os.path.join(tmp, "copy.db"); index(p)
            db = ms.open_copy(p)
            accts = ms.accounts(db)
            self.assertEqual({k: v["address"] for k, v in accts.items()}, {"ACCT-1": "jpm@shop.example", "ACCT-2": "truck@haul.example"})
            domains = ms.perfume_domains(accts)
            self.assertEqual(domains, {"shop.example"})
            perfume = {k: v for k, v in accts.items() if ms.is_perfume_address(v["address"], domains)}
            self.assertEqual(list(perfume), ["ACCT-1"])
            own = {"jpm@shop.example", "truck@haul.example"}
            msgs = ms.messages(db, perfume, own, domains)
            self.assertEqual(sorted((m["sender"], m["class"]) for m in msgs),
                             [("buyer@gmail.com", "they_ask_us"), ("sales@vendor.example", "invoice_to_us"), ("sales@vendor.example", "they_offer_us")])   # own, staff, "hello" and "load update" are out
            rows = {r["email"]: r for r in ms.senders(msgs)}
            self.assertEqual((rows["sales@vendor.example"]["messages"], rows["sales@vendor.example"]["role_signal"], rows["sales@vendor.example"]["trade"]), (2, "vendor", True))
            self.assertEqual((rows["buyer@gmail.com"]["role_signal"], rows["buyer@gmail.com"]["free_mail"], rows["buyer@gmail.com"]["display_names"]), ("customer", True, ["Ana Buyer"]))
            ix = ms.app_index(COMPANIES, VIEW)
            self.assertEqual(ms.match(rows["sales@vendor.example"], ix)["verdict"], "exists_complete")
            self.assertEqual(ms.match(rows["buyer@gmail.com"], ix)["why"], "the company is named after the email")
            self.assertEqual(ms.match({"email": "new@vendor.example", "domain": "vendor.example", "free_mail": False}, ix)["action"], "add person to Vendor Inc")
            self.assertEqual(ms.match({"email": "new@gmail.com", "domain": "gmail.com", "free_mail": True}, ix)["verdict"], "not_in_app")      # free mail: exact email only
            self.assertEqual(ms.match({"email": "a@gone.example", "domain": "gone.example", "free_mail": False}, ix)["verdict"], "not_in_app")  # archived company is not a match
            # per company, both ways
            e2c = ms.company_emails(COMPANIES, VIEW)
            tr = ms.traffic(db, perfume, own, e2c, domains)
            v = ms.company_row(ix["co"]["v"], tr["v"], ["sales@vendor.example"], {})
            self.assertEqual((v["they_sent"], v["we_sent"], v["role_signal"], v["trade_subject"], v["not_business"]), (2, 2, "vendor", True, None))
            self.assertEqual(v["by_class"], {"they_offer_us": 1, "invoice_to_us": 1, "we_order_from_them": 2})   # the owner's order and a staff member's, from the shop's own domain
            b = ms.company_row(ix["co"]["b"], tr["b"], ["buyer@gmail.com"], {"b": {"missing": ["address"]}})
            self.assertEqual((b["they_sent"], b["we_sent"], b["copied_on_others_mail"], b["missing"], b["role_signal"]), (2, 1, 1, ["address"], "customer"))

    def test_not_a_business_flag(self):
        for name, emails, kind in (("Haul Freight", ["truck@haul.example"], "carrier / customs / logistics"), ("Despacho Contable Ruiz", ["r@gmail.com"], "accountant"),
                                   ("Banco del Norte", ["a@x.example"], "bank / finance"), ("Ana", ["ana@tioperfumes.com"], "own staff"), ("Ana", ["jpm.tesoreria.ana@gmail.com"], "own staff"),
                                   ("Oficina", ["x@sat.gob.mx"], "government"), ("Lopez Abogados", ["l@x.example"], "lawyer")):
            self.assertEqual((ms.not_business(name, emails) or {}).get("kind"), kind, name)
        for name, emails in (("Release Distribution", ["info@releasedistribution.example"]), ("Perfume Express", ["a@perfumeexpress.example"]), ("Fragrance Logistics", ["a@x.example"]),
                             ("Vendor Inc", ["sales@vendor.example"]), ("Flora 247 Inc", ["w@giftexpress.example"])):
            self.assertIsNone(ms.not_business(name, emails), name)


    def test_staff_the_owner_named_on_private_mail(self):
        """An employee on free mail read as a vendor until the owner said so: the named list makes it own staff."""
        import json, tempfile
        self.assertIsNone(ms.not_business("Vendor Inc", ["someone@gmail.example"], named_staff=set()))
        self.assertEqual(ms.not_business("Vendor Inc", ["Someone@Gmail.example"], named_staff={"someone@gmail.example"})["kind"], "own staff")
        with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, "own-staff.json")
            json.dump(["A@x.example", {"email": "b@x.example", "why": "owner"}, {"email": None}], open(f, "w"))
            self.assertEqual(ms.staff_addresses(f), {"a@x.example", "b@x.example"})
            self.assertEqual(ms.staff_addresses(os.path.join(d, "absent.json")), set())
            open(f, "w").write("not json")
            self.assertEqual(ms.staff_addresses(f), set())
        self.assertTrue(ms.is_staff("ana@tioperfumes.com", set()))
        self.assertFalse(ms.is_staff("", {""}))


if __name__ == "__main__":
    unittest.main()
