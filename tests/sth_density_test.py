"""STH 155d ±10% formulas, daily balances and publication invariants."""
from datetime import date
import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import precompute_sth_density as sd


class ShortTermDensity(unittest.TestCase):
    def test_exact_bounds_and_weights(self):
        t = 1710000000
        # Spot is $100.00. Costs are in cents. Quantities are satoshis.
        prices = {0: (t-sd.AGE-1, 10000), 1: (t-sd.AGE, 9000),
                  2: (t-sd.AGE+1, 8999), 3: (t-150*86400, 11000),
                  4: (t-1, 11001), 5: (t, 10000), 6: (t, 10000)}
        held = {0: 80000, 1: 9, 2: 13, 3: 27, 4: 70, 5: 2, 6: 1}
        p = sd.measure(held, prices, 6, True)
        self.assertEqual((p["inside"],p["total"]), (39,122))
        self.assertEqual(p["costs"], [(8999,13),(9000,9),(10000,3),(11000,27),(11001,70)])
        self.assertEqual(sd.measure(held, prices, 6)[-2:], [122,39])

    def test_invalid_and_zero_supply(self):
        with self.assertRaises(ValueError):
            sd.measure({0:0},{0:(1600000000,1)},0)
        for value in (None,float("nan"),float("inf"),-1,True):
            with self.assertRaises(ValueError):
                sd.units(value,100)
        self.assertEqual(sd.units(0.00000001,100000000),1)
        with self.assertRaises(ValueError):
            sd.balances({"height":5,"origins":{"supply":[1]}},0)

    def test_previous_holdings_and_same_day_spend(self):
        target = date(2026,12,31)
        delta = {"date":str(target),"first":2,"last":3,
                 "spent":{"height":[0,2],"supply":[0.5,1]},
                 "created":{"height":[2,3],"supply":[4,1]}}
        hold = {0:1,1:20,2:300000000,3:100000000}
        for altered in ({**delta,"last":5}, {**delta,"first":1},
                        {**delta,"spent":{"height":[2],"supply":[2]}}):
            with self.assertRaises(ValueError):
                sd.rewind(hold.copy(),altered,target,3,0)
        self.assertEqual(sd.rewind(hold,delta,target,3,0),1)
        self.assertEqual(hold,{0:50000001,1:20})

    def test_publication_and_rollback(self):
        t = 1704067200  # 2024-01-01
        def feed(route):
            if route == "utxo-set":
                return dict(height=3,hash="three",date="2024-01-03",
                            origins={"supply":[1,0,3,1]})
            if route == "utxo-set/2024-01-02":
                return dict(height=2,hash="two",date="2024-01-02",
                            origins={"supply":[1,2,3]})
            if route == "utxo-set/2024-01-02/diff":
                return dict(first=2,last=2,date="2024-01-02",hash="two",
                            created={"height":[2],"supply":[3]},
                            spent={"height":[1],"supply":[2]})
            if route.startswith("series/"):
                self.assertTrue(route.endswith("?start=0&end=4"))
                return {"columns":["height","timestamp_monotonic","price"],
                        "rows":[[0,t-sd.AGE-1,60],[1,t,100],[2,t+86400,120],[3,t+172800,115]]}
            raise AssertionError(route)
        with tempfile.TemporaryDirectory() as directory, patch.object(sd,"KEEP",2), contextlib.redirect_stdout(io.StringIO()):
            path = Path(directory)/"temp.json"
            obj = sd.update(path, feed, path)
            self.assertEqual(obj["days"],[["2024-01-01",1,10000,400000000,400000000],
                                          ["2024-01-02",2,12000,500000000,300000000]])
            self.assertEqual(obj["tip"]["inside"],400000000)
            original = path.read_bytes()
            def broken(route):
                if route=="utxo-set":return feed(route)
                raise OSError("failed feed")
            with self.assertRaises(OSError):
                sd.update(path,broken,path)
            self.assertEqual(path.read_bytes(),original)
            calls = []
            sd.update(path,lambda k:calls.append(k) or feed(k),path)
            self.assertEqual(len(calls),2)
            self.assertEqual(path.read_bytes(),original)

    def test_scheduled_publisher_isolates_failures(self):
        from tools import v28_build_data as pub
        with tempfile.TemporaryDirectory() as d, patch.object(sys,"argv",["build.py",d]), contextlib.redirect_stdout(io.StringIO()):
            path=Path(d)/"sth-density.json"
            path.write_text("sentinel")
            with patch.object(pub, "run", side_effect=[({"daily": {"d":["2026-12-29"]}},[]),({},[])]), patch.object(pub,"latest",return_value={}), patch.object(sd,"update",side_effect=OSError("down")) as mock:
                self.assertEqual(pub.main(),0)
                mock.assert_called_once_with(str(path))
            self.assertEqual(path.read_text(),"sentinel")
            for name in ("core.json","charts.json"):
                self.assertEqual(json.loads((Path(d)/name).read_text())["v"],1)

    def test_release_snapshot(self):
        data=json.loads(sd.SEED.read_bytes())
        self.assertEqual(data["model"],sd.MODEL)
        self.assertEqual(len(data["days"]),sd.KEEP)
        last=None
        for ds,h,price,total,inside in data["days"]:
            current=date.fromisoformat(ds)
            self.assertTrue(last is None or current-last==sd.ONE)
            self.assertTrue(0<=inside<=total<=21_000_000*100_000_000 and price>0)
            last=current
        tip=data["tip"]
        self.assertEqual(sd.utc(tip["time"]),last+sd.ONE)
        self.assertEqual(sum(b for p,b in tip["costs"]),tip["total"])
        self.assertEqual(sum(b for p,b in tip["costs"] if 9*tip["price"]<=10*p<=11*tip["price"]),tip["inside"])


if __name__=="__main__":
    unittest.main()
