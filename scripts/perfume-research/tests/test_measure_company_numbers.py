import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from measure_company_numbers import measure  # noqa: E402

CO = {"id": "c", "phone": "+1 954 581-2227", "other_phones": ["954-602-9540"]}


class MeasureTest(unittest.TestCase):
    def test_counts_unlabelled_copies_then_labelled(self):
        people = [{"company_id": "c", "phones": ["+1 954 581-2227", "(305) 555-0101"]}, {"company_id": "c", "phones": ["786 555 0199"]}]
        r = measure({"companies": [CO], "people": people})
        self.assertEqual((r["people"], r["companies"], r["copies"], r["unlabelled"]), (1, 1, 1, 1))
        people[0]["phone_labels"] = {"9545812227": {"label": "company main"}}
        r = measure({"companies": [CO], "people": people})
        self.assertEqual((r["people"], r["unlabelled"], r["phones_stored"], r["people_rows"]), (1, 0, 3, 2))


if __name__ == "__main__":
    unittest.main()
