"""GitHub Actions collector: reuse the local parser, persist compact history to D1."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
import monitor  # noqa: E402


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"{name} is required")
    return value


def capture_slot() -> str:
    value = os.environ.get("CAPTURE_SLOT", "").strip()
    if not value:
        now = datetime.now(timezone.utc)
        slot = now - timedelta(minutes=(now.minute - 2) % 30, seconds=now.second, microseconds=now.microsecond)
        return slot.isoformat(timespec="seconds").replace("+00:00", "Z")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise ValueError("timezone is missing")
        return parsed.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    except ValueError as exc:
        raise RuntimeError("CAPTURE_SLOT must be an ISO 8601 timestamp with timezone") from exc


def d1_payload(sql: str, value: dict | str) -> dict:
    # The REST API documents string parameters. Passing a single JSON string
    # lets SQLite json_extract preserve numeric and NULL types safely.
    return {"sql": sql, "params": [json.dumps(value, separators=(",", ":")) if isinstance(value, dict) else value]}


def d1_batch(statements: list[dict]) -> None:
    account = required_env("CLOUDFLARE_ACCOUNT_ID")
    database = required_env("CLOUDFLARE_D1_DATABASE_ID")
    token = required_env("CLOUDFLARE_D1_TOKEN")
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{database}/query"
    body = json.dumps({"batch": statements}, separators=(",", ":")).encode()
    last_error: Exception | None = None
    for attempt in range(4):
        request = Request(url, data=body, headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "rental-signal-collector/1.0",
        })
        try:
            with urlopen(request, timeout=30) as response:
                result = json.load(response)
            if not result.get("success") or any(not item.get("success") for item in result.get("result", [])):
                raise RuntimeError(f"D1 rejected batch: {result.get('errors') or result.get('result')}")
            return
        except HTTPError as exc:
            detail = exc.read(1500).decode("utf-8", errors="replace")
            last_error = RuntimeError(f"D1 HTTP {exc.code}: {detail}")
            if exc.code not in (429, 500, 502, 503, 504):
                break
        except (URLError, TimeoutError) as exc:
            last_error = exc
        if attempt < 3:
            time.sleep(2 ** attempt)
    raise RuntimeError("D1 write failed") from last_error


def server_stage_for_date(date: str) -> dict[str, dict]:
    """Load only today's compact per-model accumulators before updating them."""
    account = required_env("CLOUDFLARE_ACCOUNT_ID")
    database = required_env("CLOUDFLARE_D1_DATABASE_ID")
    token = required_env("CLOUDFLARE_D1_TOKEN")
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{database}/query"
    body = json.dumps({"sql": "SELECT model,last_slot_at,data_json FROM cloud_server_stage WHERE date=?", "params": [date]}).encode()
    request = Request(url, data=body, headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json",
        "Accept": "application/json", "User-Agent": "rental-signal-collector/1.0",
    })
    with urlopen(request, timeout=30) as response:
        result = json.load(response)
    if not result.get("success") or not result.get("result") or not result["result"][0].get("success"):
        raise RuntimeError("D1 could not read server accumulators")
    return {row["model"]: {"last_slot_at": row["last_slot_at"], "data": json.loads(row["data_json"])}
            for row in result["result"][0].get("results", [])}


def server_stage_updates(rows: list[dict], existing: dict[str, dict], slot: str,
                         sample_hours: float = 0.5) -> list[dict]:
    """Accumulate listed observations; absent and failed captures are unknown."""
    grouped: dict[str, list[dict]] = {}
    for row in rows:
        grouped.setdefault(row["model"], []).append(row)
    updates = []
    for model, model_rows in grouped.items():
        prior = existing.get(model, {})
        if prior.get("last_slot_at", "") >= slot:
            continue  # a retry of the same scheduled slot must not double count
        data = prior.get("data", {})
        for row in model_rows:
            key = f"{row['server_id']}:{row['gpu_count']}"
            record = data.setdefault(key, {
                "server_id": row["server_id"], "gpu_count": row["gpu_count"],
                "first_seen": slot, "last_seen": slot,
                "listed_samples": 0, "priced_samples": 0,
                "rented_samples": 0, "estimated_gross_usd": 0.0,
            })
            rented_gpus = max(0, row["gpu_count"] - row["free_gpus"])
            record["last_seen"] = slot
            record["listed_samples"] += 1
            record["rented_samples"] += int(rented_gpus > 0)
            if row["posted_usd_per_gpu_hour"] is not None:
                record["priced_samples"] += 1
                record["estimated_gross_usd"] += rented_gpus * row["posted_usd_per_gpu_hour"] * sample_hours
        updates.append({"date": slot[:10], "model": model, "last_slot_at": slot,
                        "data_json": json.dumps(data, separators=(",", ":"))})
    return updates


def salad_sample_exists(date: str) -> bool:
    account = required_env("CLOUDFLARE_ACCOUNT_ID")
    database = required_env("CLOUDFLARE_D1_DATABASE_ID")
    token = required_env("CLOUDFLARE_D1_TOKEN")
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{database}/query"
    body = json.dumps({"sql": "SELECT 1 AS found FROM cloud_salad_monitor_daily WHERE date=?", "params": [date]}).encode()
    request = Request(url, data=body, headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json",
        "Accept": "application/json", "User-Agent": "rental-signal-collector/1.0",
    })
    with urlopen(request, timeout=30) as response:
        result = json.load(response)
    if not result.get("success") or not result.get("result") or not result["result"][0].get("success"):
        raise RuntimeError("D1 could not check the Salad daily sample")
    return bool(result["result"][0].get("results"))


SNAPSHOT_SQL = """
WITH payload(j) AS (SELECT ?)
INSERT INTO cloud_snapshots
(slot_at, captured_at, server_count, gpu_count, rented_gpu_count,
 all_occ, budget_occ, above_occ, active_price, summary_json, price_bands_json, model_stats_json)
SELECT json_extract(j,'$.slot_at'), json_extract(j,'$.captured_at'),
 json_extract(j,'$.server_count'), json_extract(j,'$.gpu_count'),
 json_extract(j,'$.rented_gpu_count'), json_extract(j,'$.all_occ'),
 json_extract(j,'$.budget_occ'), json_extract(j,'$.above_occ'),
 json_extract(j,'$.active_price'), json_extract(j,'$.summary_json'),
 json_extract(j,'$.price_bands_json'), COALESCE(json_extract(j,'$.model_stats_json'),'{}') FROM payload WHERE 1
ON CONFLICT(slot_at) DO UPDATE SET
 captured_at=excluded.captured_at, server_count=excluded.server_count,
 gpu_count=excluded.gpu_count, rented_gpu_count=excluded.rented_gpu_count,
 all_occ=excluded.all_occ, budget_occ=excluded.budget_occ,
 above_occ=excluded.above_occ, active_price=excluded.active_price,
 summary_json=excluded.summary_json, price_bands_json=excluded.price_bands_json,
 model_stats_json=excluded.model_stats_json
"""

RECENT_SQL = """
WITH payload(j) AS (SELECT ?)
INSERT INTO cloud_recent_servers(slot_at,rows_json)
SELECT json_extract(j,'$.slot_at'), json_extract(j,'$.rows_json') FROM payload WHERE 1
ON CONFLICT(slot_at) DO UPDATE SET rows_json=excluded.rows_json
"""

SERVER_STAGE_SQL = """
WITH payload(j) AS (SELECT ?)
INSERT INTO cloud_server_stage(date,model,last_slot_at,data_json)
SELECT json_extract(j,'$.date'),json_extract(j,'$.model'),
 json_extract(j,'$.last_slot_at'),json_extract(j,'$.data_json') FROM payload WHERE 1
ON CONFLICT(date,model) DO UPDATE SET
 last_slot_at=excluded.last_slot_at,data_json=excluded.data_json
"""

FOLD_SERVER_SQL = """
INSERT INTO cloud_server_lifetime
(server_id,model,gpu_count,first_seen,last_seen,listed_samples,priced_samples,rented_samples,estimated_gross_usd)
SELECT CAST(json_extract(j.value,'$.server_id') AS INTEGER),s.model,
 CAST(json_extract(j.value,'$.gpu_count') AS INTEGER),
 MIN(json_extract(j.value,'$.first_seen')),
 MAX(json_extract(j.value,'$.last_seen')),
 SUM(json_extract(j.value,'$.listed_samples')),
 SUM(json_extract(j.value,'$.priced_samples')),
 SUM(json_extract(j.value,'$.rented_samples')),
 SUM(json_extract(j.value,'$.estimated_gross_usd'))
FROM cloud_server_stage s,json_each(s.data_json) j
WHERE s.date < ?
GROUP BY CAST(json_extract(j.value,'$.server_id') AS INTEGER),s.model,
 CAST(json_extract(j.value,'$.gpu_count') AS INTEGER)
ON CONFLICT(server_id,model,gpu_count) DO UPDATE SET
 last_seen=MAX(cloud_server_lifetime.last_seen,excluded.last_seen),
 listed_samples=cloud_server_lifetime.listed_samples+excluded.listed_samples,
 priced_samples=cloud_server_lifetime.priced_samples+excluded.priced_samples,
 rented_samples=cloud_server_lifetime.rented_samples+excluded.rented_samples,
 estimated_gross_usd=cloud_server_lifetime.estimated_gross_usd+excluded.estimated_gross_usd
"""

DAILY_SQL = """
INSERT INTO cloud_daily(date,samples,all_occ,budget_occ,above_occ,active_price)
SELECT substr(slot_at,1,10), COUNT(*), AVG(all_occ), AVG(budget_occ),
       AVG(above_occ), AVG(active_price)
FROM cloud_snapshots WHERE slot_at >= ? AND slot_at < ? GROUP BY substr(slot_at,1,10)
ON CONFLICT(date) DO UPDATE SET
 samples=excluded.samples, all_occ=excluded.all_occ,
 budget_occ=excluded.budget_occ, above_occ=excluded.above_occ,
 active_price=excluded.active_price
"""

DAILY_MODEL_SQL = """
INSERT INTO cloud_model_daily(date,model,samples,single_servers,occupancy,ask_median,active_mean,active_orders,below_median_occupancy,above_median_occupancy,competitive_cutoff,competitive_servers,competitive_gross_per_hour,competitive_samples,competitive_33_cutoff,competitive_33_servers,competitive_33_gross_per_hour,competitive_33_samples,competitive_50_cutoff,competitive_50_servers,competitive_50_gross_per_hour,competitive_50_samples)
SELECT substr(s.slot_at,1,10), j.key, COUNT(*),
       AVG(json_extract(j.value,'$.single_servers')),
       AVG(1.0 * json_extract(j.value,'$.single_rented') / NULLIF(json_extract(j.value,'$.single_servers'),0)),
       AVG(json_extract(j.value,'$.single_ask_median')),
       AVG(json_extract(j.value,'$.active_mean')),
       AVG(json_extract(j.value,'$.active_orders')),
       AVG(1.0 * json_extract(j.value,'$.below_median_rented') / NULLIF(json_extract(j.value,'$.below_median_servers'),0)),
       AVG(1.0 * json_extract(j.value,'$.above_median_rented') / NULLIF(json_extract(j.value,'$.above_median_servers'),0)),
       AVG(json_extract(j.value,'$.competitive_cutoff')),
       AVG(json_extract(j.value,'$.competitive_servers')),
       AVG(json_extract(j.value,'$.competitive_gross_per_hour')),
       COUNT(json_extract(j.value,'$.competitive_gross_per_hour')),
       AVG(json_extract(j.value,'$.competitive_33_cutoff')),
       AVG(json_extract(j.value,'$.competitive_33_servers')),
       AVG(json_extract(j.value,'$.competitive_33_gross_per_hour')),
       COUNT(json_extract(j.value,'$.competitive_33_gross_per_hour')),
       AVG(json_extract(j.value,'$.competitive_50_cutoff')),
       AVG(json_extract(j.value,'$.competitive_50_servers')),
       AVG(json_extract(j.value,'$.competitive_50_gross_per_hour')),
       COUNT(json_extract(j.value,'$.competitive_50_gross_per_hour'))
FROM cloud_snapshots s, json_each(s.model_stats_json) j
WHERE s.slot_at >= ? AND s.slot_at < ? AND json_extract(j.value,'$.single_servers')>0
GROUP BY j.key
ON CONFLICT(date,model) DO UPDATE SET
 samples=excluded.samples, single_servers=excluded.single_servers,
 occupancy=excluded.occupancy, ask_median=excluded.ask_median,
 active_mean=excluded.active_mean, active_orders=excluded.active_orders,
 below_median_occupancy=excluded.below_median_occupancy,
 above_median_occupancy=excluded.above_median_occupancy,
 competitive_cutoff=excluded.competitive_cutoff,
 competitive_servers=excluded.competitive_servers,
 competitive_gross_per_hour=excluded.competitive_gross_per_hour,
 competitive_samples=excluded.competitive_samples,
 competitive_33_cutoff=excluded.competitive_33_cutoff,
 competitive_33_servers=excluded.competitive_33_servers,
 competitive_33_gross_per_hour=excluded.competitive_33_gross_per_hour,
 competitive_33_samples=excluded.competitive_33_samples,
 competitive_50_cutoff=excluded.competitive_50_cutoff,
 competitive_50_servers=excluded.competitive_50_servers,
 competitive_50_gross_per_hour=excluded.competitive_50_gross_per_hour,
 competitive_50_samples=excluded.competitive_50_samples
"""

RUN_SQL = """
WITH payload(j) AS (SELECT ?)
INSERT INTO cloud_runs(slot_at,started_at,finished_at,success,errors)
SELECT json_extract(j,'$.slot_at'), json_extract(j,'$.started_at'),
 json_extract(j,'$.finished_at'), json_extract(j,'$.success'),
 json_extract(j,'$.errors') FROM payload WHERE 1
ON CONFLICT(slot_at) DO UPDATE SET
 started_at=excluded.started_at, finished_at=excluded.finished_at,
 success=excluded.success, errors=excluded.errors
"""

SALAD_MONITOR_SQL = """
WITH payload(j) AS (SELECT ?)
INSERT OR IGNORE INTO cloud_salad_monitor_daily(date,captured_at,data_json)
SELECT json_extract(j,'$.date'), json_extract(j,'$.captured_at'),
 json_extract(j,'$.data_json') FROM payload
"""

NOSANA_SNAPSHOT_SQL = """
WITH payload(j) AS (SELECT ?)
INSERT INTO cloud_nosana_snapshots(slot_at,captured_at,data_json)
SELECT json_extract(j,'$.slot_at'),json_extract(j,'$.captured_at'),json_extract(j,'$.data_json') FROM payload WHERE 1
ON CONFLICT(slot_at) DO UPDATE SET captured_at=excluded.captured_at,data_json=excluded.data_json
"""

NOSANA_DAILY_SQL = """
INSERT INTO cloud_nosana_daily
(date,pool,tier,samples,working_share,host_reward_usd_per_hour,active_host_gross_proxy_per_hour,display_price_usd_per_hour,running_hosts,queued_hosts,queued_jobs)
SELECT substr(s.slot_at,1,10),json_extract(j.value,'$.pool'),json_extract(j.value,'$.tier'),COUNT(*),
 AVG(json_extract(j.value,'$.working_share')),
 AVG(json_extract(j.value,'$.host_reward_usd_per_hour')),
 AVG(json_extract(j.value,'$.host_reward_usd_per_hour') * json_extract(j.value,'$.working_share')),
 AVG(json_extract(j.value,'$.display_price_usd_per_hour')),
 AVG(json_extract(j.value,'$.running_hosts')),
 AVG(json_extract(j.value,'$.queued_hosts')),
 AVG(json_extract(j.value,'$.queued_jobs'))
FROM cloud_nosana_snapshots s,json_each(s.data_json) j
WHERE s.slot_at>=? AND s.slot_at<?
GROUP BY json_extract(j.value,'$.pool'),json_extract(j.value,'$.tier')
ON CONFLICT(date,pool,tier) DO UPDATE SET
 samples=excluded.samples,working_share=excluded.working_share,
 host_reward_usd_per_hour=excluded.host_reward_usd_per_hour,
 active_host_gross_proxy_per_hour=excluded.active_host_gross_proxy_per_hour,
 display_price_usd_per_hour=excluded.display_price_usd_per_hour,
 running_hosts=excluded.running_hosts,queued_hosts=excluded.queued_hosts,queued_jobs=excluded.queued_jobs
"""


def price_bands(rows: list[dict]) -> dict:
    """Cent-wide price bands preserve the historical price/occupancy curve."""
    bands: dict[str, dict[str, int]] = {}
    for row in rows:
        price = row["posted_usd_per_gpu_hour"]
        if price is None:
            label = "unknown"
        elif price >= 1:
            label = "100+"
        else:
            label = f"{int(price * 100 + 1e-8):02d}"
        band = bands.setdefault(label, {"servers": 0, "gpus": 0, "rented_gpus": 0})
        band["servers"] += 1
        band["gpus"] += row["gpu_count"]
        band["rented_gpus"] += row["gpu_count"] - row["free_gpus"]
    return bands


def day_bounds(slot: str) -> list[str]:
    day = datetime.fromisoformat(slot[:10]).replace(tzinfo=timezone.utc)
    return [day.isoformat(timespec="seconds").replace("+00:00", "Z"),
            (day + timedelta(days=1)).isoformat(timespec="seconds").replace("+00:00", "Z")]


def collect() -> None:
    slot = capture_slot()
    started_at = monitor.utc_now()
    stage = server_stage_for_date(slot[:10])
    try:
        fetch_salad = not salad_sample_exists(started_at[:10])
    except (RuntimeError, HTTPError, URLError, TimeoutError) as exc:
        print(f"Salad daily lookup failed; retrying the source: {type(exc).__name__}", file=sys.stderr)
        fetch_salad = True
    with tempfile.TemporaryDirectory(prefix="rental-signal-") as directory:
        monitor.DB_PATH = Path(directory) / "capture.sqlite3"
        outcome = monitor.collect_once(fetch_salad=fetch_salad)
        statements: list[dict] = []
        statements.append({"sql": "INSERT OR IGNORE INTO cloud_settings(key,value) VALUES('half_hour_start',?)",
                           "params": [slot]})
        statements.append({"sql": FOLD_SERVER_SQL, "params": [slot[:10]]})
        statements.append({"sql": "DELETE FROM cloud_server_stage WHERE date < ?", "params": [slot[:10]]})
        with closing(monitor.connect()) as conn:
            summary = monitor.latest_summary(conn)
            latest = summary["latest"]
            if latest:
                rows = [dict(row) for row in conn.execute("SELECT * FROM clore_servers WHERE snapshot_id=? ORDER BY posted_usd_per_gpu_hour", (latest["id"],))]
                payload = {
                    "slot_at": slot,
                    "captured_at": latest["captured_at"],
                    "server_count": latest["all"]["servers"],
                    "gpu_count": latest["all"]["gpus"],
                    "rented_gpu_count": latest["all"]["rented_gpus"],
                    "all_occ": latest["all"]["snapshot_occupancy"],
                    "budget_occ": latest["single_budget"]["snapshot_occupancy"],
                    "above_occ": latest["single_above_budget"]["snapshot_occupancy"],
                    "active_price": (latest["active_prices"] or {}).get("on_demand_mean"),
                    "summary_json": json.dumps({k: v for k, v in latest.items() if k != "model_stats"}, separators=(",", ":")),
                    "price_bands_json": json.dumps(price_bands(rows), separators=(",", ":")),
                    "model_stats_json": conn.execute("SELECT model_stats_json FROM clore_snapshots WHERE id=?", (latest["id"],)).fetchone()[0],
                }
                statements.append(d1_payload(SNAPSHOT_SQL, payload))
                statements.append(d1_payload(RECENT_SQL, {"slot_at": slot, "rows_json": json.dumps(rows, separators=(",", ":"))}))
                statements.extend(d1_payload(SERVER_STAGE_SQL, item)
                                  for item in server_stage_updates(rows, stage, slot))
                cutoff = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(timespec="seconds").replace("+00:00", "Z")
                statements.append({"sql": "DELETE FROM cloud_recent_servers WHERE slot_at < ?", "params": [cutoff]})
                statements.append({"sql": DAILY_SQL, "params": day_bounds(slot)})
                statements.append({"sql": "DELETE FROM cloud_model_daily WHERE date=?", "params": [slot[:10]]})
                statements.append({"sql": DAILY_MODEL_SQL, "params": day_bounds(slot)})
                snapshot_cutoff = (datetime.now(timezone.utc) - timedelta(days=90)).isoformat(timespec="seconds").replace("+00:00", "Z")
                statements.append({"sql": "DELETE FROM cloud_snapshots WHERE slot_at < ?", "params": [snapshot_cutoff]})
            salad_monitor = summary["salad_monitor"]
            if salad_monitor:
                statements.append(d1_payload(SALAD_MONITOR_SQL, {
                    "date": salad_monitor["date"], "captured_at": salad_monitor["captured_at"],
                    "data_json": json.dumps(salad_monitor["by_model"], separators=(",", ":")),
                }))
            nosana_row = conn.execute("SELECT captured_at,data_json FROM nosana_snapshots ORDER BY slot_at DESC LIMIT 1").fetchone()
            if nosana_row:
                statements.append(d1_payload(NOSANA_SNAPSHOT_SQL, {
                    "slot_at": slot, "captured_at": nosana_row["captured_at"], "data_json": nosana_row["data_json"],
                }))
                statements.append({"sql": "DELETE FROM cloud_nosana_daily WHERE date=?", "params": [slot[:10]]})
                statements.append({"sql": NOSANA_DAILY_SQL, "params": day_bounds(slot)})
                snapshot_cutoff = (datetime.now(timezone.utc) - timedelta(days=90)).isoformat(timespec="seconds").replace("+00:00", "Z")
                statements.append({"sql": "DELETE FROM cloud_nosana_snapshots WHERE slot_at<?", "params": [snapshot_cutoff]})
        statements.append(d1_payload(RUN_SQL, {
            "slot_at": slot, "started_at": started_at,
            "finished_at": monitor.utc_now(), "success": int(bool(outcome["snapshot_id"])),
            "errors": "\n".join(outcome["errors"]),
        }))
        d1_batch(statements)
        print(json.dumps({"slot_at": slot, "captured_at": outcome["captured_at"],
                          "success": bool(outcome["snapshot_id"]), "errors": outcome["errors"]}))
        if not outcome["snapshot_id"]:
            raise RuntimeError("Clore marketplace snapshot was not captured")


if __name__ == "__main__":
    collect()
