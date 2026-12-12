"""Regression cases for the UTC snapshots, using in-memory series only."""
import unittest
from unittest.mock import patch
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import v28_build_data as build


class AddressHistory(unittest.TestCase):
    def sample(self, index, names, start):
        self.assertEqual((index, start), ("day1", -32))
        d = {"date": ["2024-02-28", "2024-02-29", "2024-03-01", "2024-03-02"]}
        d.update({n: [1, 2, 3, 4] for n in names})
        d["balance_1k_to_10k_btc_supply"] = [20e6] * 4
        d["balance_1_to_10_sats_supply"] = [0.00000001, 0.00000003, None, 0.00000005]
        d["balance_over_100k_btc_address_count"][-1] = None
        return d

    def test_dates_and_precision(self):
        with patch.object(build, "bulk", self.sample):
            a = build.g_addr()
        self.assertEqual([r["day"] for r in a["history12"]], ["2024-02-28", "2024-02-29"])
        self.assertEqual(a["day"], "2024-02-29")
        self.assertEqual(len(a["rows"]), 7)
        self.assertEqual(len(a["bands12"]), 12)
        self.assertEqual(a["bands12"][0], {"count": 6, "supply": 4.00000003})

    def test_missing_bulk_series(self):
        with patch.object(build, "bulk", return_value={"date": ["2026-01-01"]}):
            with self.assertRaises(ValueError):
                build.g_addr()

    def test_mismatched_dates(self):
        with patch.object(build, "get", side_effect=[[{"data": ["2025-01-01"]}], [{"data": ["2025-01-02"]}]]), patch.object(build.time,"sleep"):
            with self.assertRaises(ValueError):
                build.bulk("day1", list(map(str,range(30))), -32)


if __name__ == "__main__":
    unittest.main()
