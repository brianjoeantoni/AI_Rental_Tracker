"""Small contract tests for history retention and idempotent daily rollups."""

import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import collect
import import_local
from collect import DAILY_MODEL_SQL, DAILY_SQL, RECENT_SQL, SALAD_MONITOR_SQL, SNAPSHOT_SQL, d1_payload, day_bounds, price_bands


class CloudStorageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = sqlite3.connect(":memory:")
        self.conn.execute("PRAGMA foreign_keys=ON")
        self.conn.executescript((Path(__file__).parent / "schema.sql").read_text())

    def tearDown(self) -> None:
        self.conn.close()

    def test_duplicate_capture_recomputes_daily_average_without_double_count(self) -> None:
        slot = "2026-11-27T00:02:00Z"
        payload = {
            "slot_at": slot, "captured_at": slot, "server_count": 1,
            "gpu_count": 1, "rented_gpu_count": 1,
            "all_occ": 1, "budget_occ": 1, "above_occ": None,
            "active_price": 0.18, "summary_json": "{}", "price_bands_json": "{}",
        }
        for occupancy in (1, 0):
            payload["budget_occ"] = occupancy
            payload["model_stats_json"] = json.dumps({"RTX 4090": {
                "single_servers": 1, "single_rented": occupancy,
                "single_ask_median": 0.20, "active_mean": 0.18,
                "active_orders": 1,
            }})
            self.conn.execute(SNAPSHOT_SQL, d1_payload(SNAPSHOT_SQL, payload)["params"])
            self.conn.execute(DAILY_SQL, day_bounds(slot))
            self.conn.execute("DELETE FROM cloud_model_daily WHERE date=?", (slot[:10],))
            self.conn.execute(DAILY_MODEL_SQL, day_bounds(slot))
        row = self.conn.execute("SELECT samples,budget_occ FROM cloud_daily").fetchone()
        self.assertEqual(row, (1, 0))
        model_row = self.conn.execute("SELECT samples,occupancy FROM cloud_model_daily WHERE model='RTX 4090'").fetchone()
        self.assertEqual(model_row, (1, 0))

    def test_recent_detail_is_one_row_per_slot(self) -> None:
        slot = "2026-11-27T00:02:00Z"
        payload = {
            "slot_at": slot, "captured_at": slot, "server_count": 1,
            "gpu_count": 1, "rented_gpu_count": 0,
            "all_occ": 0, "budget_occ": 0, "above_occ": None,
            "active_price": None, "summary_json": "{}", "price_bands_json": "{}",
        }
        self.conn.execute(SNAPSHOT_SQL, d1_payload(SNAPSHOT_SQL, payload)["params"])
        for price in (0.18, 0.17):
            rows = json.dumps([{"posted_usd_per_gpu_hour": price}])
            self.conn.execute(RECENT_SQL, d1_payload(RECENT_SQL, {"slot_at": slot, "rows_json": rows})["params"])
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM cloud_recent_servers").fetchone()[0], 1)
        self.assertEqual(json.loads(self.conn.execute("SELECT rows_json FROM cloud_recent_servers").fetchone()[0])[0]["posted_usd_per_gpu_hour"], 0.17)

    def test_server_estimate_counts_idle_and_partial_rentals_once(self) -> None:
        model = "RTX 5070 Ti"
        date = "2026-12-16"
        first = "2026-12-16T12:02:00Z"
        second = "2026-12-16T12:32:00Z"
        rented = {"server_id": 42, "model": model, "gpu_count": 2,
                  "free_gpus": 1, "posted_usd_per_gpu_hour": 0.20}
        idle = {**rented, "free_gpus": 2}
        updates = collect.server_stage_updates([rented], {}, first)
        self.conn.execute(collect.SERVER_STAGE_SQL,
                          collect.d1_payload(collect.SERVER_STAGE_SQL, updates[0])["params"])
        existing = {model: {"last_slot_at": first, "data": json.loads(updates[0]["data_json"])}}
        self.assertEqual(collect.server_stage_updates([rented], existing, first), [])
        updates = collect.server_stage_updates([idle], existing, second)
        self.conn.execute(collect.SERVER_STAGE_SQL,
                          collect.d1_payload(collect.SERVER_STAGE_SQL, updates[0])["params"])
        data = json.loads(updates[0]["data_json"])["42:2"]
        self.assertEqual((data["listed_samples"], data["priced_samples"], data["rented_samples"]), (2, 2, 1))
        self.assertAlmostEqual(data["estimated_gross_usd"], 0.10)
        self.conn.execute(collect.FOLD_SERVER_SQL, ["2026-12-17"])
        self.conn.execute("DELETE FROM cloud_server_stage WHERE date < ?", ["2026-12-17"])
        self.conn.execute(collect.FOLD_SERVER_SQL, ["2026-12-17"])
        saved = self.conn.execute("SELECT listed_samples,priced_samples,rented_samples,estimated_gross_usd FROM cloud_server_lifetime WHERE server_id=42 AND gpu_count=2").fetchone()
        self.assertEqual(saved[:3], (2, 2, 1))
        self.assertAlmostEqual(saved[3], 0.10)
        changed = {**rented, "gpu_count": 1, "free_gpus": 0}
        third = "2026-12-17T00:02:00Z"
        update = collect.server_stage_updates([changed], {}, third)[0]
        self.conn.execute(collect.SERVER_STAGE_SQL,
                          collect.d1_payload(collect.SERVER_STAGE_SQL, update)["params"])
        self.conn.execute(collect.FOLD_SERVER_SQL, ["2026-12-18"])
        self.conn.execute("DELETE FROM cloud_server_stage WHERE date < ?", ["2026-12-18"])
        configs = self.conn.execute("SELECT gpu_count,estimated_gross_usd FROM cloud_server_lifetime WHERE server_id=42 ORDER BY gpu_count").fetchall()
        self.assertEqual(len(configs), 2)
        self.assertAlmostEqual(configs[0][1] + configs[1][1], 0.20)

    def test_history_queries_use_date_indexes(self) -> None:
        daily_plan = self.conn.execute("EXPLAIN QUERY PLAN " + DAILY_SQL.split("ON CONFLICT")[0].replace("INSERT INTO cloud_daily(date,samples,all_occ,budget_occ,above_occ,active_price)", ""), day_bounds("2026-12-02T08:17:00Z")).fetchall()
        self.assertTrue(any("sqlite_autoindex_cloud_snapshots" in row[3] for row in daily_plan))
        model_plan = self.conn.execute("EXPLAIN QUERY PLAN SELECT * FROM cloud_model_daily WHERE model=? AND date>=?", ("RTX 4090", "2026-12-02")).fetchall()
        self.assertTrue(any("idx_cloud_model_daily_model_date" in row[3] for row in model_plan))

    def test_price_band_counts_rented_gpus(self) -> None:
        rows = [
            {"posted_usd_per_gpu_hour": 0.18, "gpu_count": 1, "free_gpus": 0},
            {"posted_usd_per_gpu_hour": 0.181, "gpu_count": 2, "free_gpus": 1},
            {"posted_usd_per_gpu_hour": None, "gpu_count": 1, "free_gpus": 1},
        ]
        bands = price_bands(rows)
        self.assertEqual(bands["18"], {"servers": 2, "gpus": 3, "rented_gpus": 2})
        self.assertEqual(bands["unknown"]["rented_gpus"], 0)

    def test_nosana_proxy_averages_hourly_products(self) -> None:
        for hour, reward, share in ((0, 0.10, 0.20), (1, 0.20, 0.80)):
            slot = f"2026-12-13T{hour:02d}:02:00Z"
            market = {"pool": "nvidia-5070", "tier": "COMMUNITY",
                      "host_reward_usd_per_hour": reward, "working_share": share}
            payload = {"slot_at": slot, "captured_at": slot,
                       "data_json": json.dumps([market])}
            self.conn.execute(collect.NOSANA_SNAPSHOT_SQL,
                              d1_payload(collect.NOSANA_SNAPSHOT_SQL, payload)["params"])
        self.conn.execute(collect.NOSANA_DAILY_SQL, day_bounds(slot))
        row = self.conn.execute("SELECT samples,active_host_gross_proxy_per_hour FROM cloud_nosana_daily").fetchone()
        self.assertEqual(row[0], 2)
        self.assertAlmostEqual(row[1], 0.09)

    def test_salad_monitor_keeps_one_sample_per_day(self) -> None:
        payload = {"date": "2026-12-02", "captured_at": "2026-12-02T00:01:00Z", "data_json": '{"RTX 5070 Ti":{"mean":0.098}}'}
        self.conn.execute(SALAD_MONITOR_SQL, d1_payload(SALAD_MONITOR_SQL, payload)["params"])
        payload["data_json"] = '{"RTX 5070 Ti":{"mean":0.2}}'
        self.conn.execute(SALAD_MONITOR_SQL, d1_payload(SALAD_MONITOR_SQL, payload)["params"])
        saved = self.conn.execute("SELECT data_json FROM cloud_salad_monitor_daily").fetchone()[0]
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM cloud_salad_monitor_daily").fetchone()[0], 1)
        self.assertEqual(json.loads(saved)["RTX 5070 Ti"]["mean"], 0.098)

    def test_full_capture_preserves_scheduled_and_actual_times(self) -> None:
        slot = collect.monitor.utc_now()
        market = {"all_servers": [{
            "id": 42, "gpu_array": ["RTX 5070 Ti"], "rented": True,
            "price": {"usd": {"on_demand_usd": 4.32}},
            "specs": {"ram": 32, "pcie_rev": 4, "pcie_width": 8, "net": {"cc": "ID", "up": 100, "down": 100}},
        }, {
            "id": 43, "gpu_array": ["RTX 4090"], "rented": False,
            "price": {"usd": {"on_demand_usd": 7.2}},
            "specs": {"ram": 64, "pcie_rev": 4, "pcie_width": 16},
        }]}
        active = {"updated_at": 1795737600, "gpus": {
            "NVIDIA GeForce RTX 5070 Ti": {"on_demand": {"mean": 0.18, "median": 0.18, "orders": 1, "gpus": 1}},
            "NVIDIA GeForce RTX 4090": {"on_demand": {"mean": 0.28, "median": 0.28, "orders": 2, "gpus": 2}},
        }}
        salad = {"RTX 5070 Ti": {"mean": 0.098, "top25_mean": 0.104}}
        nosana = {"captured_at": slot, "markets": [{"market_address": "premium", "pool": "nvidia-5070", "tier": "PREMIUM", "name": "NVIDIA 5070", "host_reward_usd_per_hour": 0.1364, "display_price_usd_per_hour": 0.15004, "network_fee_percent": 10, "running_hosts": 15, "queued_hosts": 10, "active_hosts": 25, "working_share": 0.6, "queued_jobs": 0}]}
        responses = {collect.monitor.MARKET_URL: market, collect.monitor.ACTIVE_URL: active}

        def local_batch(statements):
            with self.conn:
                for statement in statements:
                    self.conn.execute(statement["sql"], statement["params"])

        original_path = collect.monitor.DB_PATH
        self.addCleanup(setattr, collect.monitor, "DB_PATH", original_path)
        with patch.dict(os.environ, {"CAPTURE_SLOT": slot}), \
             patch.object(collect.monitor, "fetch_json", side_effect=lambda url: responses[url]), \
             patch.object(collect.monitor, "fetch_salad_monitor", return_value=salad) as salad_fetch, \
             patch.object(collect.monitor.nosana, "collect_markets", return_value=(nosana, [])), \
             patch.object(collect, "salad_sample_exists", side_effect=lambda date: self.conn.execute(
                 "SELECT 1 FROM cloud_salad_monitor_daily WHERE date=?", (date,)).fetchone() is not None), \
             patch.object(collect, "server_stage_for_date", side_effect=lambda date: {
                 row[0]: {"last_slot_at": row[1], "data": json.loads(row[2])}
                 for row in self.conn.execute(
                     "SELECT model,last_slot_at,data_json FROM cloud_server_stage WHERE date=?", (date,))}), \
             patch.object(collect, "d1_batch", side_effect=local_batch):
            collect.collect()
            collect.collect()
        self.assertEqual(salad_fetch.call_count, 1)
        snap = self.conn.execute("SELECT slot_at, captured_at, budget_occ, active_price FROM cloud_snapshots").fetchone()
        self.assertEqual(snap[0], slot)
        self.assertTrue(snap[1].endswith("Z"))
        self.assertEqual((snap[2], snap[3]), (1, 0.18))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM cloud_recent_servers").fetchone()[0], 1)
        stage = json.loads(self.conn.execute("SELECT data_json FROM cloud_server_stage WHERE model='RTX 5070 Ti'").fetchone()[0])
        self.assertEqual(stage["42:1"]["listed_samples"], 1)
        self.assertAlmostEqual(stage["42:1"]["estimated_gross_usd"], 0.09)
        self.assertEqual(self.conn.execute("SELECT samples FROM cloud_daily").fetchone()[0], 1)
        model = self.conn.execute("SELECT samples,occupancy,active_mean FROM cloud_model_daily WHERE model='RTX 4090'").fetchone()
        self.assertEqual(model, (1, 0, 0.28))
        rows = json.loads(self.conn.execute("SELECT rows_json FROM cloud_recent_servers").fetchone()[0])
        self.assertEqual({row["model"] for row in rows}, {"RTX 5070 Ti", "RTX 4090"})
        self.assertEqual(rows[0]["pcie_width"], 8)
        self.assertEqual(self.conn.execute("SELECT below_median_occupancy FROM cloud_model_daily WHERE model='RTX 5070 Ti'").fetchone()[0], 1)
        earnings = self.conn.execute("SELECT competitive_gross_per_hour, competitive_samples, competitive_33_gross_per_hour, competitive_33_samples, competitive_50_gross_per_hour, competitive_50_samples FROM cloud_model_daily WHERE model='RTX 5070 Ti'").fetchone()
        self.assertEqual(earnings, (0.18, 1, 0.18, 1, 0.18, 1))
        self.assertEqual(json.loads(self.conn.execute("SELECT data_json FROM cloud_salad_monitor_daily").fetchone()[0]), salad)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM cloud_nosana_snapshots").fetchone()[0], 1)
        self.assertEqual(self.conn.execute("SELECT samples,working_share,host_reward_usd_per_hour FROM cloud_nosana_daily").fetchone(), (1, 0.6, 0.1364))
        self.assertAlmostEqual(self.conn.execute("SELECT active_host_gross_proxy_per_hour FROM cloud_nosana_daily").fetchone()[0], 0.08184)

    def test_model_stats_excludes_mixed_and_laptop_hosts(self) -> None:
        def server(server_id, names, rented):
            return {"id": server_id, "gpu_array": names, "rented": rented,
                    "price": {"usd": {"on_demand_usd": 4.8}}, "specs": {}}
        rows = [server(1, ["RTX 4090"], True), server(2, ["RTX 4090"], False),
                server(3, ["RTX 4090", "RTX 5070 Ti"], True),
                server(4, ["RTX 4090 Laptop GPU"], True),
                server(5, ["RTX 4000 Ada Generation"], True),
                server(6, ["RTX 6000 Ada Generation"], True),
                server(7, ["RTX 2080 Ti"], True),
                server(8, ["H100"], True),
                server(9, ["RTX 5090 D v2"], True)]
        stats = collect.monitor.model_stats(rows, None)
        self.assertEqual(stats["RTX 4090"]["single_servers"], 2)
        self.assertEqual(stats["RTX 4090"]["single_rented"], 1)
        self.assertNotIn("RTX 4090 Laptop GPU", stats)
        self.assertEqual(set(stats), {"RTX 4090", "RTX 5090 D v2"})

    def test_model_price_cohorts_use_observed_median(self) -> None:
        def server(server_id, price, rented):
            return {"id": server_id, "gpu_array": ["RTX 3070"], "rented": rented,
                    "price": {"usd": {"on_demand_usd": price * 24}}, "specs": {}}
        stats = collect.monitor.model_stats([
            server(1, 0.10, True), server(2, 0.20, False), server(3, 0.30, True),
        ], None)["RTX 3070"]
        self.assertAlmostEqual(stats["single_ask_median"], 0.20)
        self.assertEqual((stats["below_median_servers"], stats["below_median_rented"]), (2, 1))
        self.assertEqual((stats["above_median_servers"], stats["above_median_rented"]), (1, 1))

    def test_competitive_earnings_include_idle_and_exclude_high_asks(self) -> None:
        def server(server_id, price, rented):
            return {"id": server_id, "gpu_array": ["RTX 5070 Ti"], "rented": rented,
                    "price": {"usd": {"on_demand_usd": price * 24}}, "specs": {}}
        stats = collect.monitor.model_stats([
            server(1, 0.10, True), server(2, 0.10, False),
            server(3, 0.20, True), server(4, 2.00, False),
        ], None)["RTX 5070 Ti"]
        self.assertAlmostEqual(stats["competitive_cutoff"], 0.10)
        self.assertEqual(stats["competitive_servers"], 2)
        self.assertEqual(stats["competitive_rented"], 1)
        self.assertAlmostEqual(stats["competitive_gross_per_hour"], 0.05)

    def test_price_cohort_widths_are_computed_independently(self) -> None:
        def server(server_id, price, rented):
            return {"id": server_id, "gpu_array": ["RTX 5070 Ti"], "rented": rented,
                    "price": {"usd": {"on_demand_usd": price * 24}}, "specs": {}}
        stats = collect.monitor.model_stats([
            server(1, 0.10, True), server(2, 0.11, False),
            server(3, 0.12, True), server(4, 0.13, True),
            server(5, 0.14, False), server(6, 0.15, False),
            server(7, 0.16, False), server(8, 0.17, False),
        ], None)["RTX 5070 Ti"]
        self.assertEqual((stats["competitive_servers"], stats["competitive_33_servers"], stats["competitive_50_servers"]), (2, 3, 4))
        self.assertAlmostEqual(stats["competitive_gross_per_hour"], 0.05)
        self.assertAlmostEqual(stats["competitive_33_gross_per_hour"], 0.22 / 3)
        self.assertAlmostEqual(stats["competitive_50_gross_per_hour"], 0.35 / 4)

    def test_new_cohort_history_does_not_backfill_old_capture(self) -> None:
        day = "2026-12-05"
        for hour, stats in ((0, {"competitive_gross_per_hour": 0.10}),
                            (1, {"competitive_gross_per_hour": 0.20, "competitive_33_gross_per_hour": 0.15, "competitive_50_gross_per_hour": 0.12})):
            slot = f"{day}T{hour:02d}:02:00Z"
            payload = {"slot_at": slot, "captured_at": slot, "server_count": 1,
                       "gpu_count": 1, "rented_gpu_count": 1,
                       "summary_json": "{}", "price_bands_json": "{}",
                       "model_stats_json": json.dumps({"RTX 5070 Ti": {"single_servers": 1, **stats}})}
            self.conn.execute(SNAPSHOT_SQL, d1_payload(SNAPSHOT_SQL, payload)["params"])
        self.conn.execute(DAILY_MODEL_SQL, day_bounds(f"{day}T01:02:00Z"))
        row = self.conn.execute("SELECT competitive_gross_per_hour, competitive_samples, competitive_33_gross_per_hour, competitive_33_samples, competitive_50_gross_per_hour, competitive_50_samples FROM cloud_model_daily").fetchone()
        self.assertAlmostEqual(row[0], 0.15)
        self.assertEqual(row[1:], (2, 0.15, 1, 0.12, 1))

    def test_existing_local_snapshot_can_be_imported_twice(self) -> None:
        original_path = collect.monitor.DB_PATH
        self.addCleanup(setattr, collect.monitor, "DB_PATH", original_path)
        with tempfile.TemporaryDirectory() as directory:
            collect.monitor.DB_PATH = Path(directory) / "local.sqlite3"
            conn = collect.monitor.connect()
            try:
                conn.execute("INSERT INTO clore_snapshots(captured_at,server_count,gpu_count,rented_gpu_count,raw_servers_gzip) VALUES(?,?,?,?,?)", ("2026-11-27T00:03:00Z", 1, 1, 1, b""))
                conn.execute("INSERT INTO clore_servers(snapshot_id,server_id,gpu_count,free_gpus,posted_usd_per_gpu_hour) VALUES(?,?,?,?,?)", (1, 42, 1, 0, 0.18))
                conn.commit()
            finally:
                conn.close()

            def local_batch(statements):
                with self.conn:
                    for statement in statements:
                        self.conn.execute(statement["sql"], statement["params"])

            with patch.object(import_local, "d1_batch", side_effect=local_batch):
                import_local.import_local()
                import_local.import_local()
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM cloud_snapshots").fetchone()[0], 1)
        self.assertEqual(self.conn.execute("SELECT samples FROM cloud_daily").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
