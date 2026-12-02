"""One-time, idempotent import of the existing local SQLite observations to D1."""

from __future__ import annotations

import json
import sqlite3
import statistics
from contextlib import closing
from datetime import datetime, timedelta, timezone

from collect import DAILY_MODEL_SQL, DAILY_SQL, RECENT_SQL, SNAPSHOT_SQL, d1_batch, d1_payload, day_bounds, price_bands
import monitor


def import_local() -> None:
    if not monitor.DB_PATH.exists():
        raise RuntimeError(f"Local database not found: {monitor.DB_PATH}")
    cutoff = datetime.now(timezone.utc) - timedelta(days=1)
    imported = 0
    with closing(monitor.connect()):
        pass  # Apply local migrations and backfill source-reported PCIe fields.
    with closing(sqlite3.connect(monitor.DB_PATH)) as conn:
        conn.row_factory = sqlite3.Row
        for snap in conn.execute("SELECT * FROM clore_snapshots ORDER BY captured_at").fetchall():
            slot = snap["captured_at"]
            records = conn.execute("SELECT * FROM clore_servers WHERE snapshot_id=? ORDER BY posted_usd_per_gpu_hour", (snap["id"],)).fetchall()
            if not records:
                continue
            rows = [dict(row) for row in records]
            selected = [row for row in records if row["model"] == monitor.GPU_NAME]
            priced = [row for row in selected if row["posted_usd_per_gpu_hour"] is not None]
            single = [row for row in priced if row["gpu_count"] == 1]
            reference_price = statistics.median(row["posted_usd_per_gpu_hour"] for row in single) if single else None
            budget = [row for row in priced if reference_price is not None and row["posted_usd_per_gpu_hour"] <= reference_price]
            single_budget = [row for row in single if reference_price is not None and row["posted_usd_per_gpu_hour"] <= reference_price]
            single_above = [row for row in single if reference_price is not None and row["posted_usd_per_gpu_hour"] > reference_price]
            active = conn.execute("SELECT * FROM clore_active_prices WHERE snapshot_id=?", (snap["id"],)).fetchone()
            latest = {
                "id": snap["id"], "captured_at": slot,
                "all": monitor.cohort(selected), "budget": monitor.cohort(budget),
                "single": monitor.cohort(single),
                "single_budget": monitor.cohort(single_budget),
                "single_above_budget": monitor.cohort(single_above),
                "reference_price": reference_price,
                "active_prices": dict(active) if active else None,
                "model_stats": json.loads(snap["model_stats_json"]),
            }
            payload = {
                "slot_at": slot, "captured_at": slot,
                "server_count": snap["server_count"], "gpu_count": snap["gpu_count"],
                "rented_gpu_count": snap["rented_gpu_count"],
                "all_occ": latest["all"]["snapshot_occupancy"],
                "budget_occ": latest["single_budget"]["snapshot_occupancy"],
                "above_occ": latest["single_above_budget"]["snapshot_occupancy"],
                "active_price": (latest["active_prices"] or {}).get("on_demand_mean"),
                "summary_json": json.dumps({k: v for k, v in latest.items() if k != "model_stats"}, separators=(",", ":")),
                "price_bands_json": json.dumps(price_bands(rows), separators=(",", ":")),
                "model_stats_json": snap["model_stats_json"],
            }
            statements = [d1_payload(SNAPSHOT_SQL, payload)]
            if datetime.fromisoformat(slot.replace("Z", "+00:00")) >= cutoff:
                statements.append(d1_payload(RECENT_SQL, {"slot_at": slot, "rows_json": json.dumps(rows, separators=(",", ":"))}))
            statements.append({"sql": DAILY_SQL, "params": day_bounds(slot)})
            statements.append({"sql": "DELETE FROM cloud_model_daily WHERE date=?", "params": [slot[:10]]})
            statements.append({"sql": DAILY_MODEL_SQL, "params": day_bounds(slot)})
            d1_batch(statements)
            imported += 1
        for salad in conn.execute("SELECT updated_at, captured_at, window_from, window_to, mean, p25, p75, p99, work, raw_gzip FROM salad_rates").fetchall():
            salad_dict = {key: salad[key] for key in ("updated_at", "captured_at", "window_from", "window_to", "mean", "p25", "p75", "p99", "work")}
            salad_dict["by_model"] = monitor.salad_models(salad["raw_gzip"])
            d1_batch([d1_payload("""
                WITH payload(j) AS (SELECT ?)
                INSERT INTO cloud_salad(updated_at,captured_at,data_json)
                SELECT json_extract(j,'$.updated_at'), json_extract(j,'$.captured_at'),
                       json_extract(j,'$.data_json') FROM payload WHERE 1
                ON CONFLICT(updated_at) DO UPDATE SET
                 captured_at=excluded.captured_at, data_json=excluded.data_json
            """, {
                "updated_at": salad_dict["updated_at"],
                "captured_at": salad_dict["captured_at"],
                "data_json": json.dumps(salad_dict, separators=(",", ":")),
            })])
    print(f"Imported {imported} local snapshots; rerunning is safe")


if __name__ == "__main__":
    import_local()
