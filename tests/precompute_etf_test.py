#!/usr/bin/env python3
"""Deterministic offline unit tests for tools/precompute_etf.py."""
from datetime import datetime, timedelta, timezone
import json
import math
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))

import precompute_etf as pe


class CompactDaysTests(unittest.TestCase):
    def test_compact_days_preserves_v1_fields_and_filters_invalid_values(self):
        raw = [
            {
                "date": "2026-12-30",
                "netFlowUsd": 53145057.92,
                "vendorNetFlowUsd": 53145057.92,
                "perEtfUsd": {"IBIT": -8745280.4, "FBTC": 56692148.4, "BITB": 2000000},
                "btcCloseUsd": 48246.126,
                "totalNetAssetsUsd": 55789698092.4,
            },
            {
                "date": "2026-12-29",
                "netFlowUsd": 0,
                "perEtfUsd": {"IBIT": True, "FBTC": float("nan")},
                "btcCloseUsd": 0,
                "totalNetAssetsUsd": -100,
                "provisional": True,
            },
            {"date": "2026-12-28", "netFlowUsd": True},
            {"date": "2026-12-27", "netFlowUsd": math.nan},
            {"netFlowUsd": 1000},
            "bad-entry",
        ]
        out = pe.compact_days(raw)
        self.assertEqual(len(out), 2)
        self.assertEqual(
            out[0],
            {
                "date": "2026-12-30",
                "netFlowUsd": 53145058,
                "perEtfUsd": {"IBIT": -8745280, "FBTC": 56692148},
                "btcCloseUsd": 48246.13,
                "totalNetAssetsUsd": 55789698092,
            },
        )
        self.assertEqual(
            out[1],
            {
                "date": "2026-12-29",
                "netFlowUsd": 0,
                "perEtfUsd": {},
                "provisional": True,
            },
        )


class ParseFarsideHtmlTests(unittest.TestCase):
    def test_parse_farside_html_handles_signs_provisional_and_empty_rows(self):
        html = """
        <html><body>
        <table><tr><th>Ignore</th></tr></table>
        <table>
          <thead>
            <tr><th></th><th>BlackRock</th><th>Fidelity</th><th>Bitwise</th><th>Total</th></tr>
            <tr><th>Date</th><th>IBIT</th><th>FBTC</th><th>BITB</th><th>Total</th></tr>
          </thead>
          <tbody>
            <tr><td>31 Dec 2026</td><td>-</td><td>-</td><td>-</td><td>0.0</td></tr>
            <tr><td>30 Dec 2026</td><td>(8.7)</td><td>56.7</td><td>-</td><td>48.0</td></tr>
            <tr><td>29 Dec 2026</td><td>-14.1</td><td>13.5</td><td>0.0</td><td>(0.6)</td></tr>
            <tr><td>Total</td><td>1,234.5</td><td>567.8</td><td>12.3</td><td>1,814.6</td></tr>
          </tbody>
        </table>
        </body></html>
        """
        rows = pe.parse_farside_html(html)
        self.assertEqual(
            rows,
            [
                {
                    "date": "2026-12-29",
                    "netFlowUsd": -600000,
                    "perEtfUsd": {"IBIT": -14100000, "FBTC": 13500000},
                    "provisional": False,
                },
                {
                    "date": "2026-12-30",
                    "netFlowUsd": 48000000,
                    "perEtfUsd": {"IBIT": -8700000, "FBTC": 56700000},
                    "provisional": True,
                },
            ],
        )


class FetchRecentBtcClosesTests(unittest.TestCase):
    def test_binance_primary_short_circuits(self):
        ts_ms = int(datetime(2026, 12, 30, tzinfo=timezone.utc).timestamp() * 1000)
        called = []

        def fake_fetch_json(url, timeout=15):
            called.append(url)
            if url == pe.BINANCE_KLINES_URL:
                return [[ts_ms, "47900", "48500", "47800", "48246.555", "100"]]
            raise AssertionError(f"Unexpected fallback call: {url}")

        with mock.patch.object(pe, "fetch_json", side_effect=fake_fetch_json):
            closes = pe.fetch_recent_btc_closes()
        self.assertEqual(closes, {"2026-12-30": 48246.56})
        self.assertEqual(called, [pe.BINANCE_KLINES_URL])

    def test_coinbase_second_fallback_when_binance_451(self):
        ts_s = int(datetime(2026, 12, 30, tzinfo=timezone.utc).timestamp())
        called = []

        def fake_fetch_json(url, timeout=15):
            called.append(url)
            if url == pe.BINANCE_KLINES_URL:
                raise RuntimeError("HTTP 451")
            if url == pe.COINBASE_CANDLES_URL:
                return [[ts_s, 47500.0, 49000.0, 48000.0, 48999.994, 500.0]]
            raise AssertionError(f"Unexpected Bitview call: {url}")

        with mock.patch.object(pe, "fetch_json", side_effect=fake_fetch_json):
            closes = pe.fetch_recent_btc_closes()
        self.assertEqual(closes, {"2026-12-30": 48999.99})
        self.assertEqual(called, [pe.BINANCE_KLINES_URL, pe.COINBASE_CANDLES_URL])

    def test_bitview_third_fallback_with_start_offset_alignment(self):
        called = []

        def fake_fetch_json(url, timeout=15):
            called.append(url)
            if url in (pe.BINANCE_KLINES_URL, pe.COINBASE_CANDLES_URL):
                raise RuntimeError("blocked")
            if url == pe.BITVIEW_PRICE_URL:
                return [
                    {
                        "index": "day1",
                        "type": "Date",
                        "start": 6570,
                        "data": ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "bad-date"],
                    },
                    {
                        "index": "day1",
                        "type": "USD",
                        "start": 6571,
                        "data": [47924.691, 49662.345, None, 49100.0],
                    },
                ]
            raise AssertionError(f"Unexpected URL: {url}")

        with mock.patch.object(pe, "fetch_json", side_effect=fake_fetch_json):
            closes = pe.fetch_recent_btc_closes()
        self.assertEqual(
            closes,
            {
                "2026-12-29": 47924.69,
                "2026-12-30": 49662.35,
            },
        )
        self.assertEqual(
            called,
            [pe.BINANCE_KLINES_URL, pe.COINBASE_CANDLES_URL, pe.BITVIEW_PRICE_URL],
        )

    def test_all_sources_fail_returns_empty_dict(self):
        with mock.patch.object(pe, "fetch_json", side_effect=RuntimeError("offline")):
            self.assertEqual(pe.fetch_recent_btc_closes(), {})


class MergeDaysTests(unittest.TestCase):
    def test_preserves_valid_close_when_new_row_lacks_close(self):
        days = [
            {"date": "2026-12-29", "netFlowUsd": -12616621, "perEtfUsd": {"IBIT": -14085240, "FBTC": 13528307}},
            {"date": "2026-12-30", "netFlowUsd": 53145058, "perEtfUsd": {"IBIT": -8745280, "FBTC": 56692148}, "btcCloseUsd": None},
        ]
        old = [
            {"date": "2026-12-29", "netFlowUsd": -12000000, "perEtfUsd": {"IBIT": -14000000}, "btcCloseUsd": 47906.0},
            {"date": "2026-12-30", "netFlowUsd": 50000000, "perEtfUsd": {}, "btcCloseUsd": 48246.0},
        ]
        merged = {r["date"]: r for r in pe.merge_days(days, old)}
        self.assertEqual(merged["2026-12-29"]["netFlowUsd"], -12616621)
        self.assertEqual(merged["2026-12-29"]["btcCloseUsd"], 47906.0)
        self.assertEqual(merged["2026-12-30"]["netFlowUsd"], 53145058)
        self.assertEqual(merged["2026-12-30"]["btcCloseUsd"], 48246.0)

    def test_preserves_valid_close_when_old_finalized_replaces_provisional_new(self):
        days = [
            {
                "date": "2026-12-30",
                "netFlowUsd": 40000000,
                "perEtfUsd": {"IBIT": -8000000},
                "provisional": True,
                "btcCloseUsd": 48246.0,
            }
        ]
        old = [
            {
                "date": "2026-12-30",
                "netFlowUsd": 53145058,
                "perEtfUsd": {"IBIT": -8745280, "FBTC": 56692148},
            }
        ]
        merged = pe.merge_days(days, old)
        self.assertEqual(len(merged), 1)
        self.assertFalse(merged[0].get("provisional", False))
        self.assertEqual(merged[0]["netFlowUsd"], 53145058)
        self.assertEqual(merged[0]["btcCloseUsd"], 48246.0)

    def test_preserves_close_on_same_date_backfill_within_days_and_prefers_newer_valid_close(self):
        days = [
            {"date": "2026-12-29", "netFlowUsd": -10000000, "perEtfUsd": {}, "btcCloseUsd": 47906.0},
            {"date": "2026-12-30", "netFlowUsd": 45000000, "perEtfUsd": {"IBIT": 10000000}, "provisional": True, "btcCloseUsd": 48100.0},
            {"date": "2026-12-30", "netFlowUsd": 53145058, "perEtfUsd": {"IBIT": -8745280, "FBTC": 56692148}},
        ]
        old = [
            {"date": "2026-12-29", "netFlowUsd": -10000000, "perEtfUsd": {}, "btcCloseUsd": 47500.0},
            {"date": "2026-12-31", "netFlowUsd": 22000000, "perEtfUsd": {"IBIT": 22000000}, "btcCloseUsd": 49100.0},
        ]
        merged = {r["date"]: r for r in pe.merge_days(days, old)}
        # Fresh valid close supersedes old close
        self.assertEqual(merged["2026-12-29"]["btcCloseUsd"], 47906.0)
        # Same-date replacement without close keeps prior close
        self.assertEqual(merged["2026-12-30"]["btcCloseUsd"], 48100.0)
        self.assertEqual(merged["2026-12-30"]["netFlowUsd"], 53145058)
        # Newer session in old cache is retained
        self.assertEqual(merged["2026-12-31"]["btcCloseUsd"], 49100.0)

    def test_omits_invalid_close_when_neither_side_has_one(self):
        merged = pe.merge_days(
            [{"date": "2026-12-30", "netFlowUsd": 1000, "perEtfUsd": {}, "btcCloseUsd": 0}],
            [{"date": "2026-12-30", "netFlowUsd": 1000, "perEtfUsd": {}, "btcCloseUsd": None}],
        )
        self.assertNotIn("btcCloseUsd", merged[0])


class MainEndToEndTests(unittest.TestCase):
    def test_main_writes_v1_payload_using_bitview_fallback_and_cache_close_preservation(self):
        base = datetime(2026, 11, 20, tzinfo=timezone.utc)
        tftc_days = []
        cur = base
        while len(tftc_days) < 25:
            if cur.weekday() < 5:
                iso = cur.strftime("%Y-%m-%d")
                row = {
                    "date": iso,
                    "netFlowUsd": 10_000_000,
                    "perEtfUsd": {"IBIT": 6_000_000, "FBTC": 3_000_000},
                    "btcCloseUsd": 48000.0,
                    "totalNetAssetsUsd": 55_000_000_000,
                }
                tftc_days.append(row)
            cur += timedelta(days=1)

        # Simulate a close missing from TFTC on second-to-last day (to be preserved from old cache)
        # and on last day (to be healed from Bitview)
        preserved_date = tftc_days[-2]["date"]
        healed_date = tftc_days[-1]["date"]
        tftc_days[-2]["btcCloseUsd"] = None
        tftc_days[-1]["btcCloseUsd"] = None

        # Next weekday after last TFTC day for Farside backfill
        next_day = datetime.strptime(healed_date, "%Y-%m-%d") + timedelta(days=1)
        while next_day.weekday() >= 5:
            next_day += timedelta(days=1)
        farside_iso = next_day.strftime("%Y-%m-%d")
        farside_cell = next_day.strftime("%d %b %Y")

        prev_cell = datetime.strptime(healed_date, "%Y-%m-%d").strftime("%d %b %Y")
        farside_html = f"""
        <table>
          <tr><th></th><th>BlackRock</th><th>Fidelity</th><th>Total</th></tr>
          <tr><th>Date</th><th>IBIT</th><th>FBTC</th><th>Total</th></tr>
          <tr><td>{prev_cell}</td><td>6.0</td><td>3.0</td><td>10.0</td></tr>
          <tr><td>{farside_cell}</td><td>12.5</td><td>7.5</td><td>20.0</td></tr>
          <tr><td>Total</td><td>18.5</td><td>10.5</td><td>30.0</td></tr>
        </table>
        """

        def fake_fetch_json(url, timeout=25):
            if url == pe.TFTC_URL:
                return {"days": tftc_days}
            if url in (pe.BINANCE_KLINES_URL, pe.COINBASE_CANDLES_URL):
                raise RuntimeError("HTTP 451")
            if url == pe.BITVIEW_PRICE_URL:
                return [
                    {"index": "day1", "start": 100, "data": [healed_date, farside_iso]},
                    {"index": "day1", "start": 100, "data": [48246.0, 49123.45]},
                ]
            raise AssertionError(f"Unexpected JSON URL: {url}")

        def fake_fetch_text(url, accept="*/*", timeout=25):
            if url == pe.FARSIDE_URL:
                return farside_html
            raise AssertionError(f"Unexpected text URL: {url}")

        with tempfile.TemporaryDirectory() as tmp:
            out_path = os.path.join(tmp, "etf-flows.json")
            # Seed existing cache with valid btcCloseUsd on preserved_date
            with open(out_path, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "v": 1,
                        "days": [
                            {
                                "date": preserved_date,
                                "netFlowUsd": 10_000_000,
                                "perEtfUsd": {"IBIT": 6_000_000, "FBTC": 3_000_000},
                                "btcCloseUsd": 47906.25,
                            }
                        ],
                    },
                    f,
                )

            with (
                mock.patch.object(pe, "fetch_json", side_effect=fake_fetch_json),
                mock.patch.object(pe, "fetch_text", side_effect=fake_fetch_text),
                mock.patch.object(sys, "argv", ["precompute_etf.py", out_path]),
            ):
                pe.main()

            with open(out_path, "r", encoding="utf-8") as f:
                written = json.load(f)

        self.assertEqual(written["v"], 1)
        self.assertEqual(written["updatedThrough"], farside_iso)
        self.assertIn("Farside Investors", written["source"])
        by_date = {r["date"]: r for r in written["days"]}
        self.assertEqual(len(by_date), 26)
        self.assertEqual(by_date[preserved_date]["btcCloseUsd"], 47906.25)
        self.assertEqual(by_date[healed_date]["btcCloseUsd"], 48246.0)
        self.assertEqual(by_date[farside_iso]["btcCloseUsd"], 49123.45)
        self.assertEqual(by_date[farside_iso]["netFlowUsd"], 20_000_000)


if __name__ == "__main__":
    unittest.main()
