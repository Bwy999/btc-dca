"""Offline checks for the price monitor. No network, notifications or repository writes."""
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import patrol


class PatrolPrice(unittest.IsolatedAsyncioTestCase):
    async def probe(self, value, timeout=1.0):
        page = AsyncMock()
        if isinstance(value, str):
            page.evaluate.return_value = value
        else:
            page.evaluate.side_effect = value
        result = await patrol.check_price(page, time.monotonic(), timeout=timeout, interval=0.001)
        report = dict(result, site="https://example.test/", at="test", tabs={}, errors=[])
        problems = patrol.judge(report)
        text = patrol.report_md(report, problems)
        self.assertNotIn("None 秒", text)
        return result, problems, text

    async def test_price_after_historical_close(self):
        result, problems, _ = await self.probe(["empty", "close", "pending", "shown"])
        self.assertEqual(problems, [])
        self.assertIsNotNone(result["priceSec"])

    async def test_probe_error_is_not_a_timeout(self):
        result, problems, text = await self.probe(RuntimeError("test evaluation failed"))
        self.assertEqual(result["priceStatus"], "error")
        self.assertIn("test evaluation failed", result["priceError"])
        self.assertNotIn("test evaluation failed", text)
        self.assertIn("巡检执行出错", problems[0])
        self.assertNotIn("45 秒", text)

    async def test_no_valid_quote(self):
        for state, label in patrol.PRICE_STATES.items():
            with self.subTest(state=state):
                result, problems, text = await self.probe(state, timeout=0.04)
                self.assertEqual(result["priceStatus"], state)
                self.assertIn(label, problems[0])
                self.assertIn("未检测到首页现价", text)

    async def test_legacy_result_without_error_details(self):
        result = patrol.judge({"priceSec": None, "tabs": {}, "errors": []})
        self.assertIn("无法确认", result[0])


if __name__ == "__main__":
    unittest.main()
