"""ROUND 150.2 — the signature reader. Every message here is made up; no owner mail is in the repository."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import mail_signatures as ms  # noqa: E402

MSG = """Hello, please find the price list attached.
Call 555 010 2030 before Friday.

Best regards,
Ana Example
Sales Manager
Example Trading LLC
Tel: +1 (305) 555-0142 | Cel: +52 55 5555 0199
1200 Example Ave, Miami, FL 33101
www.example-trading.com
ana@example-trading.com

This e-mail and any attachment are confidential. Fax 305 555 0000.

On Mon, Jan 5, 2026 at 10:00 AM Someone Else <other@elsewhere.com> wrote:
> Saludos,
> Otra Persona
> Tel 81 5555 0177
"""


def emlx(body: str, kind: str = "plain") -> bytes:
    raw = (f"From: Ana Example <ana@example-trading.com>\nSubject: prices\nMIME-Version: 1.0\nContent-Type: text/{kind}; charset=utf-8\n\n{body}").encode()
    return str(len(raw)).encode() + b"\n" + raw + b"<?xml version=\"1.0\"?><plist></plist>"


class Signature(unittest.TestCase):
    def test_block_is_the_lines_after_the_closing_up_to_the_legal_footer(self):
        sig = ms.signature(ms.body_text(emlx(MSG)))
        self.assertEqual(sig[0], "Ana Example")
        self.assertEqual(sig[-1], "ana@example-trading.com")
        self.assertFalse(any("confidential" in x or "Fax 305" in x for x in sig))      # the legal footer ends the block

    def test_the_quoted_reply_is_never_read(self):
        sig = ms.signature(ms.body_text(emlx(MSG)))
        self.assertFalse(any("Otra Persona" in x or "5555 0177" in x for x in sig))     # someone else's signature
        only_quote = "ok\n\nOn Mon, Jan 5, 2026 at 10:00 AM Someone Else <other@elsewhere.com> wrote:\n> Regards,\n> Otra Persona\n> Tel 81 5555 0177\n"
        self.assertEqual(ms.signature(only_quote), [])

    def test_a_message_with_no_closing_has_no_signature(self):
        self.assertEqual(ms.signature("Call me at +1 305 555 0142 tomorrow.\nAna"), [])   # the body is not searched for loose numbers

    def test_150_2b_no_closing_word_the_block_may_open_with_the_senders_own_full_name(self):
        text = "Attached is the offer for this week.\nAna Example\nExample Trading LLC\nTel: +1 (305) 555-0142\nana@example-trading.com\n"
        self.assertEqual(ms.signature(text), [])                                                    # without the sender's name nothing is read
        self.assertEqual(ms.signature(text, "Ana Example")[0], "Ana Example")
        self.assertEqual(ms.signature("Ana Example will call you at +1 (305) 555-0142 tomorrow.", "Ana Example"), [])   # a sentence is not a name line
        self.assertEqual(ms.signature(text, "Ana"), [])                                             # one word is not a full name

    def test_150_2b_a_closing_word_with_nothing_under_it_does_not_hide_the_block_above(self):
        text = "Quedo en espera.\nAtentamente,\nAna Example\nCel. 55 5555 0199\nPD. confirmo mañana\nGRACIAS."
        self.assertEqual(ms.signature(text)[:2], ["Ana Example", "Cel. 55 5555 0199"])

    def test_html_quote_is_cut_before_text_is_made(self):
        doc = ("<html><body><div>Thanks,</div><div>Ana Example</div><div>Tel: +1 (305) 555-0142</div>"
               "<blockquote><div>Saludos,</div><div>Otra Persona</div><div>Tel 81 5555 0177</div></blockquote></body></html>")
        sig = ms.signature(ms.body_text(emlx(doc, "html")))
        self.assertEqual(sig, ["Ana Example", "Tel: +1 (305) 555-0142"])


    def test_a_mailing_is_not_a_letter(self):
        self.assertEqual(ms.signature("Black Friday prices.\n\nSaludos,\nCall Center (866) 555-0142\nWeb Version\nUnsubscribe"), [])


class Evidence(unittest.TestCase):
    def test_file_holds_signature_lines_only_is_reused_and_names_no_domain_on_line_1(self):
        import tempfile
        root = tempfile.mkdtemp()
        block = {"sig": ms.signature(MSG), "date": "2026-01-05"}
        a = ms.save_evidence(root, "company-1", "ana@example-trading.com", block, {})
        b = ms.save_evidence(root, "company-1", "ana@example-trading.com", block, {})      # a second run
        self.assertEqual(a, b)
        self.assertEqual(os.listdir(os.path.join(root, "company-1")), ["01-owner-mail-2026-01-05.txt"])
        text = open(os.path.join(root, a)).read()
        self.assertEqual(text.split("\n")[0], "URL: owner-mail")                          # the judge reads line 1 as a website host
        self.assertNotIn("price list", text)                                               # no message body
        self.assertNotIn("Otra Persona", text)                                             # no quoted reply
        self.assertEqual(text.split("\n", 3)[3], "\n".join(block["sig"]) + "\n")


class Extract(unittest.TestCase):
    def setUp(self):
        self.b = ms.extract(ms.signature(MSG), "Ana Example", "ana@example-trading.com")

    def test_name_title_company_are_copied_from_their_lines(self):
        self.assertEqual((self.b["name"], self.b["title"], self.b["company"]), ("Ana Example", "Sales Manager", "Example Trading LLC"))
        self.assertTrue(self.b["has_name"] and self.b["has_email"])

    def test_phones_carry_the_label_printed_last_before_them(self):
        got = {(p["value"], p["label"]) for p in self.b["phones"]}
        self.assertEqual({label for _, label in got}, {"office", "mobile"})
        self.assertEqual(len(got), 2)

    def test_spanish_labels(self):
        for line, label in (("Oficina: (81) 5555 0101", "office"), ("Móvil +52 81 5555 0102", "mobile"), ("WhatsApp: +52 81 5555 0103", "whatsapp"),
                            ("Tel. (81) 5555 0104", "office"), ("Cel (81) 5555 0105", "mobile")):
            b = ms.extract([line], "Ana Example", "ana@example-trading.com")
            self.assertEqual([p["label"] for p in b["phones"]], [label], line)
        # A fax number is not a phone: the shared reader (extract.py phones_in) does not return it, here as on a web page.
        self.assertEqual(ms.extract(["Fax (81) 5555 0106"], "Ana Example", "ana@example-trading.com")["phones"], [])

    def test_a_title_line_is_not_taken_as_the_company(self):
        b = ms.extract(["Ana Example", "Supply Planning Manager", "Tel (81) 5555 0101"], "Ana Example", "ana@gmail.com")
        self.assertEqual((b["title"], b["company"]), ("Supply Planning Manager", None))

    def test_website_and_address(self):
        self.assertEqual(self.b["website"], "example-trading.com")
        self.assertTrue(self.b["address"]["street"].startswith("1200 Example Ave"))


class Accepted(unittest.TestCase):
    def block(self, lines, name="Ana Example"):
        return ms.extract(lines, name, "ana@example-trading.com")

    def test_value_in_two_messages_is_taken(self):
        got = ms.accepted([self.block(["Tel (305) 555-0142"]), self.block(["Tel 305 555 0142", "Cel (305) 555-0199"])])
        self.assertEqual([p["value"] for p, _ in got["phone"]], ["(305) 555-0142"])   # the mobile is in one message only, with no name and email

    def test_value_in_one_message_needs_the_senders_name_and_email_in_the_block(self):
        self.assertEqual(ms.accepted([self.block(["Tel (305) 555-0142"])]), {})
        self.assertEqual(ms.accepted([self.block(["Ana Example", "Tel (305) 555-0142"])]).get("phone"), None)                    # name, no email
        got = ms.accepted([self.block(["Ana Example", "Tel (305) 555-0142", "ana@example-trading.com"])])
        self.assertEqual([p["value"] for p, _ in got["phone"]], ["(305) 555-0142"])


class StorePaths(unittest.TestCase):
    def test_message_file_is_found_from_the_row_id_and_never_written(self):
        import tempfile
        root = tempfile.mkdtemp()
        d = os.path.join(root, "ACCT", "INBOX.mbox", "UUID", "Data", "7", "7", "0", "5", "Messages")   # 5077441 -> the thousands 5077, one folder per digit from the right
        os.makedirs(d)
        os.makedirs(os.path.join(root, "MailData"))
        path = os.path.join(d, "5077441.emlx")
        open(path, "wb").write(emlx(MSG))
        before = os.stat(path).st_mtime_ns
        store = ms.Store(os.path.join(root, "MailData", "Envelope Index"))
        self.assertEqual(store.read(5077441, "imap://ACCT/INBOX"), emlx(MSG))
        self.assertIsNone(store.read(5077442, "imap://ACCT/INBOX"))
        self.assertEqual(os.stat(path).st_mtime_ns, before)


if __name__ == "__main__":
    unittest.main()
