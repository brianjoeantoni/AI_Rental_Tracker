"""Local Clore/Salad market recorder. Python 3.11+, no third-party packages."""

from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import re
import sqlite3
import statistics
import threading
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen

import nosana

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "monitor.sqlite3"
INTERVAL_SECONDS = 60 * 60
MARKET_URL = "https://clore.ai/webapi/marketplace/servers"
ACTIVE_URL = "https://api.clore.ai/v1/gpu_mean_prices"
SALAD_URL = "https://app-api.salad.com/api/v2/demand-monitor/gpu"
GPU_NAME = "RTX 5070 Ti"
ACTIVE_GPU_NAME = "NVIDIA GeForce RTX 5070 Ti"
DESKTOP_RTX = re.compile(r"^RTX [3-9]0(?:50|60|70|80|90)(?: Ti(?: SUPER)?| SUPER| D(?: v2)?)?$")
USER_AGENT = "Mozilla/5.0 (compatible; AIRentalTracker/0.1; local research)"


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def fetch_json(url: str) -> dict:
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urlopen(request, timeout=25) as response:
        payload = json.load(response)
    if not isinstance(payload, dict):
        raise ValueError(f"Expected JSON object from {url}")
    return payload


def fetch_salad_monitor() -> dict:
    request = Request(SALAD_URL, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urlopen(request, timeout=25) as response:
        payload = json.load(response)
    if not isinstance(payload, list):
        raise ValueError("Expected GPU list from Salad Network Monitor")
    by_model = {}
    for item in payload:
        if not isinstance(item, dict):
            continue
        display = item.get("displayName")
        model = display.removeprefix("NVIDIA ").strip() if isinstance(display, str) else ""
        rates = item.get("earningRates")
        if not DESKTOP_RTX.fullmatch(model) or not isinstance(rates, dict):
            continue
        mean = rates.get("avgEarningRate")
        if not isinstance(mean, (int, float)) or isinstance(mean, bool):
            continue
        by_model[model] = {
            "mean": mean,
            "top25_mean": rates.get("top25PctEarningRate"),
            "min": rates.get("minEarningRate"),
            "max": rates.get("maxEarningRate"),
            "demand_tier": item.get("demandTierName"),
            "variant_names": item.get("variantNames") or [],
        }
    if not by_model:
        raise ValueError("Salad Network Monitor returned no eligible desktop RTX models")
    return by_model


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS collection_runs (
            id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT,
            success INTEGER NOT NULL DEFAULT 0, errors TEXT
        );
        CREATE TABLE IF NOT EXISTS clore_snapshots (
            id INTEGER PRIMARY KEY, captured_at TEXT NOT NULL,
            server_count INTEGER NOT NULL, gpu_count INTEGER NOT NULL,
            rented_gpu_count INTEGER NOT NULL, raw_servers_gzip BLOB NOT NULL,
            model_stats_json TEXT NOT NULL DEFAULT '{}'
        );
        CREATE INDEX IF NOT EXISTS idx_clore_snapshots_time ON clore_snapshots(captured_at);
        CREATE TABLE IF NOT EXISTS clore_servers (
            snapshot_id INTEGER NOT NULL REFERENCES clore_snapshots(id),
            server_id INTEGER NOT NULL, model TEXT NOT NULL DEFAULT 'RTX 5070 Ti', gpu_count INTEGER NOT NULL,
            free_gpus INTEGER NOT NULL, posted_usd_per_gpu_hour REAL,
            price_source TEXT, ram_gb REAL, reliability REAL,
            country TEXT, rating_count INTEGER, max_rental_hours REAL,
            net_up_mbps REAL, net_down_mbps REAL, cpu TEXT,
            disk TEXT, cuda_version TEXT, pcie_rev INTEGER, pcie_width INTEGER,
            PRIMARY KEY(snapshot_id, server_id)
        );
        CREATE INDEX IF NOT EXISTS idx_clore_servers_price ON clore_servers(snapshot_id, posted_usd_per_gpu_hour);
        CREATE TABLE IF NOT EXISTS clore_active_prices (
            snapshot_id INTEGER PRIMARY KEY REFERENCES clore_snapshots(id),
            source_updated_at TEXT, on_demand_mean REAL, on_demand_median REAL,
            on_demand_orders INTEGER, on_demand_gpus INTEGER,
            spot_mean REAL, spot_median REAL, spot_orders INTEGER, spot_gpus INTEGER
        );
        CREATE TABLE IF NOT EXISTS salad_rates (
            updated_at TEXT PRIMARY KEY, captured_at TEXT NOT NULL,
            window_from TEXT, window_to TEXT, mean REAL, p25 REAL,
            p75 REAL, p99 REAL, work INTEGER, raw_gzip BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS salad_monitor_daily (
            date TEXT PRIMARY KEY, captured_at TEXT NOT NULL, data_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS nosana_snapshots (
            slot_at TEXT PRIMARY KEY, captured_at TEXT NOT NULL, data_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS prl_observations (
            id INTEGER PRIMARY KEY, observed_at TEXT NOT NULL,
            usd_per_gpu_day REAL NOT NULL, source TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT ''
        );
        """
    )
    existing = {row[1] for row in conn.execute("PRAGMA table_info(clore_servers)")}
    backfill_pcie = "pcie_rev" not in existing or "pcie_width" not in existing
    for name, data_type in (
        ("net_up_mbps", "REAL"), ("net_down_mbps", "REAL"),
        ("cpu", "TEXT"), ("disk", "TEXT"), ("cuda_version", "TEXT"),
        ("pcie_rev", "INTEGER"), ("pcie_width", "INTEGER"),
        ("model", "TEXT NOT NULL DEFAULT 'RTX 5070 Ti'"),
    ):
        if name not in existing:
            conn.execute(f"ALTER TABLE clore_servers ADD COLUMN {name} {data_type}")
    snapshot_columns = {row[1] for row in conn.execute("PRAGMA table_info(clore_snapshots)")}
    backfill_models = "model_stats_json" not in snapshot_columns
    if backfill_models:
        conn.execute("ALTER TABLE clore_snapshots ADD COLUMN model_stats_json TEXT NOT NULL DEFAULT '{}'")
    if backfill_pcie or backfill_models:
        for snap in conn.execute("SELECT id, raw_servers_gzip, model_stats_json FROM clore_snapshots"):
            try:
                raw_servers = json.loads(gzip.decompress(snap["raw_servers_gzip"]))
            except (OSError, ValueError):
                continue
            if backfill_pcie:
                conn.executemany(
                    "UPDATE clore_servers SET pcie_rev=?, pcie_width=? WHERE snapshot_id=? AND server_id=?",
                    [(server.get("specs", {}).get("pcie_rev"),
                      server.get("specs", {}).get("pcie_width"), snap["id"], server["id"])
                     for server in raw_servers if isinstance(server, dict) and "id" in server],
                )
            if backfill_models and snap["model_stats_json"] == "{}":
                stats = model_stats(raw_servers, None)
                active_row = conn.execute("SELECT on_demand_mean, on_demand_median, on_demand_orders, on_demand_gpus FROM clore_active_prices WHERE snapshot_id=?", (snap["id"],)).fetchone()
                if GPU_NAME in stats and active_row:
                    stats[GPU_NAME].update({
                        "active_mean": active_row["on_demand_mean"],
                        "active_median": active_row["on_demand_median"],
                        "active_orders": active_row["on_demand_orders"],
                        "active_gpus": active_row["on_demand_gpus"],
                    })
                conn.execute("UPDATE clore_snapshots SET model_stats_json=? WHERE id=?", (json.dumps(stats, separators=(",", ":")), snap["id"]))
    conn.commit()
    return conn


def normalize_server(server: dict, model: str = GPU_NAME) -> dict | None:
    gpu_array = server.get("gpu_array") or []
    if not gpu_array or any(name != model for name in gpu_array):
        return None
    gpu_count = len(gpu_array)
    partial = server.get("partial_gpu_rental")
    free_gpus = partial.get("available_gpus") if isinstance(partial, dict) else None
    if free_gpus is None:
        free_gpus = 0 if server.get("rented") else gpu_count
    free_gpus = max(0, min(gpu_count, int(free_gpus)))
    usd_prices = (server.get("price") or {}).get("usd") or {}
    price_source = None
    price_day = None
    for key in ("on_demand_usd", "on_demand_clore", "on_demand_btc"):
        value = usd_prices.get(key)
        if isinstance(value, (int, float)) and value > 0:
            price_source = key
            price_day = value
            break
    specs = server.get("specs") or {}
    net = specs.get("net") or {}
    rating = server.get("rating") or {}
    return {
        "server_id": int(server["id"]),
        "model": model,
        "gpu_count": gpu_count,
        "free_gpus": free_gpus,
        "posted_usd_per_gpu_hour": round(price_day / 24 / gpu_count, 6) if price_day else None,
        "price_source": price_source,
        "ram_gb": specs.get("ram"),
        "reliability": server.get("reliability"),
        "country": (specs.get("net") or {}).get("cc"),
        "rating_count": rating.get("cnt"),
        "max_rental_hours": server.get("mrl"),
        "net_up_mbps": net.get("up"),
        "net_down_mbps": net.get("down"),
        "cpu": specs.get("cpu"),
        "disk": specs.get("disk"),
        "cuda_version": server.get("cuda_version"),
        "pcie_rev": specs.get("pcie_rev"),
        "pcie_width": specs.get("pcie_width"),
    }


def model_stats(all_servers: list[dict], active: dict | None) -> dict:
    """Per-model desktop GeForce RTX 30 series and newer statistics."""
    by_model: dict[str, list[dict]] = {}
    for server in all_servers:
        names = server.get("gpu_array") or []
        if not names or len(set(names)) != 1:
            continue
        model = names[0]
        if not isinstance(model, str) or not DESKTOP_RTX.fullmatch(model):
            continue
        row = normalize_server(server, model)
        if row:
            by_model.setdefault(model, []).append(row)
    prices = (active or {}).get("gpus") or {}
    result = {}
    for model, rows in sorted(by_model.items()):
        single = [row for row in rows if row["gpu_count"] == 1]
        asks = sorted(row["posted_usd_per_gpu_hour"] for row in single if row["posted_usd_per_gpu_hour"] is not None)
        median_ask = statistics.median(asks) if asks else None
        price_cohorts = {}
        for denominator, suffix in ((4, ""), (3, "_33"), (2, "_50")):
            cutoff = asks[(len(asks) - 1) // denominator] if asks else None
            cohort = [row for row in single if cutoff is not None and row["posted_usd_per_gpu_hour"] is not None and row["posted_usd_per_gpu_hour"] <= cutoff]
            price_cohorts[f"competitive{suffix}_cutoff"] = cutoff
            price_cohorts[f"competitive{suffix}_servers"] = len(cohort)
            price_cohorts[f"competitive{suffix}_rented"] = sum(row["free_gpus"] == 0 for row in cohort)
            price_cohorts[f"competitive{suffix}_gross_per_hour"] = (sum(row["posted_usd_per_gpu_hour"] for row in cohort if row["free_gpus"] == 0) / len(cohort)) if cohort else None
        below = [row for row in single if median_ask is not None and row["posted_usd_per_gpu_hour"] is not None and row["posted_usd_per_gpu_hour"] <= median_ask]
        above = [row for row in single if median_ask is not None and row["posted_usd_per_gpu_hour"] is not None and row["posted_usd_per_gpu_hour"] > median_ask]
        active_order = (prices.get(f"NVIDIA GeForce {model}") or {}).get("on_demand") or {}
        result[model] = {
            "servers": len(rows),
            "gpus": sum(row["gpu_count"] for row in rows),
            "rented_gpus": sum(row["gpu_count"] - row["free_gpus"] for row in rows),
            "single_servers": len(single),
            "single_rented": sum(row["free_gpus"] == 0 for row in single),
            "single_ask_median": median_ask,
            **price_cohorts,
            "below_median_servers": len(below),
            "below_median_rented": sum(row["free_gpus"] == 0 for row in below),
            "above_median_servers": len(above),
            "above_median_rented": sum(row["free_gpus"] == 0 for row in above),
            "active_mean": active_order.get("mean"),
            "active_median": active_order.get("median"),
            "active_orders": active_order.get("orders"),
            "active_gpus": active_order.get("gpus"),
        }
    return result


def collect_once(fetch_salad: bool | None = None) -> dict:
    started_at = utc_now()
    errors = []
    market = active = None
    if fetch_salad is None:
        with closing(connect()) as conn:
            fetch_salad = conn.execute("SELECT 1 FROM salad_monitor_daily WHERE date=?", (started_at[:10],)).fetchone() is None
    salad_monitor = None
    nosana_data = None
    try:
        nosana_data, nosana_errors = nosana.collect_markets()
        errors.extend(nosana_errors)
    except Exception as exc:
        errors.append(f"Nosana markets: {type(exc).__name__}: {exc}")
    if fetch_salad:
        try:
            salad_monitor = fetch_salad_monitor()
        except Exception as exc:
            errors.append(f"Salad Network Monitor: {type(exc).__name__}: {exc}")
    for label, url in (("Clore marketplace", MARKET_URL), ("Clore active prices", ACTIVE_URL)):
        try:
            data = fetch_json(url)
            if label == "Clore marketplace":
                market = data
            elif label == "Clore active prices":
                active = data
        except Exception as exc:
            errors.append(f"{label}: {type(exc).__name__}: {exc}")

    snapshot_id = None
    salad_saved = False
    with closing(connect()) as conn, conn:
        run_id = conn.execute("INSERT INTO collection_runs(started_at) VALUES (?)", (started_at,)).lastrowid
        if market is not None:
            all_servers = market.get("all_servers")
            if not isinstance(all_servers, list):
                errors.append("Clore marketplace: all_servers was missing or invalid")
            else:
                raw_subset = []
                rows = []
                for server in all_servers:
                    names = server.get("gpu_array") or []
                    if not names or not isinstance(names[0], str) or not DESKTOP_RTX.fullmatch(names[0]):
                        continue
                    row = normalize_server(server, names[0])
                    if row:
                        raw_subset.append(server)
                        rows.append(row)
                if not rows:
                    errors.append("Clore marketplace: no desktop GeForce RTX 30 series or newer servers found; snapshot rejected")
                else:
                    captured_at = utc_now()
                    snapshot_id = conn.execute(
                        """INSERT INTO clore_snapshots
                        (captured_at, server_count, gpu_count, rented_gpu_count, raw_servers_gzip, model_stats_json)
                        VALUES (?, ?, ?, ?, ?, ?)""",
                        (
                            captured_at, len(rows), sum(r["gpu_count"] for r in rows),
                            sum(r["gpu_count"] - r["free_gpus"] for r in rows),
                            gzip.compress(json.dumps(raw_subset, separators=(",", ":")).encode()),
                            json.dumps(model_stats(all_servers, active), separators=(",", ":")),
                        ),
                    ).lastrowid
                    conn.executemany(
                        """INSERT INTO clore_servers
                        (snapshot_id, server_id, model, gpu_count, free_gpus,
                         posted_usd_per_gpu_hour, price_source, ram_gb,
                         reliability, country, rating_count, max_rental_hours,
                         net_up_mbps, net_down_mbps, cpu, disk, cuda_version, pcie_rev, pcie_width)
                        VALUES
                        (:snapshot_id, :server_id, :model, :gpu_count, :free_gpus,
                         :posted_usd_per_gpu_hour, :price_source, :ram_gb,
                         :reliability, :country, :rating_count, :max_rental_hours,
                         :net_up_mbps, :net_down_mbps, :cpu, :disk, :cuda_version, :pcie_rev, :pcie_width)""",
                        [{"snapshot_id": snapshot_id, **r} for r in rows],
                    )
        if snapshot_id and active:
            gpu = (active.get("gpus") or {}).get(ACTIVE_GPU_NAME) or {}
            on_demand, spot = gpu.get("on_demand") or {}, gpu.get("spot") or {}
            updated = active.get("updated_at")
            updated_at = datetime.fromtimestamp(updated, timezone.utc).isoformat().replace("+00:00", "Z") if isinstance(updated, (int, float)) else None
            conn.execute(
                """INSERT INTO clore_active_prices VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (snapshot_id, updated_at, on_demand.get("mean"), on_demand.get("median"),
                 on_demand.get("orders"), on_demand.get("gpus"), spot.get("mean"),
                 spot.get("median"), spot.get("orders"), spot.get("gpus")),
            )
        if salad_monitor:
            conn.execute(
                "INSERT OR IGNORE INTO salad_monitor_daily(date,captured_at,data_json) VALUES (?,?,?)",
                (started_at[:10], utc_now(), json.dumps(salad_monitor, separators=(",", ":"))),
            )
            salad_saved = True
        if nosana_data:
            conn.execute(
                "INSERT OR REPLACE INTO nosana_snapshots(slot_at,captured_at,data_json) VALUES (?,?,?)",
                (started_at[:13] + ":00:00Z", nosana_data["captured_at"], json.dumps(nosana_data["markets"], separators=(",", ":"))),
            )
        conn.execute(
            "UPDATE collection_runs SET finished_at=?, success=?, errors=? WHERE id=?",
            (utc_now(), int(snapshot_id is not None), "\n".join(errors), run_id),
        )
    return {"captured_at": started_at, "snapshot_id": snapshot_id, "salad_available": salad_saved, "errors": errors}


def cohort(rows: list[sqlite3.Row]) -> dict:
    count = len(rows)
    gpus = sum(r["gpu_count"] for r in rows)
    rented_gpus = sum(r["gpu_count"] - r["free_gpus"] for r in rows)
    fully_rented = sum(r["free_gpus"] == 0 for r in rows)
    return {
        "servers": count, "gpus": gpus, "rented_gpus": rented_gpus,
        "fully_rented_servers": fully_rented,
        "snapshot_occupancy": rented_gpus / gpus if gpus else None,
    }


def salad_models(raw_gzip: bytes) -> dict:
    """Keep Salad's published class earnings separate from Clore prices."""
    try:
        feed = json.loads(gzip.decompress(raw_gzip))
    except (OSError, ValueError):
        return {}
    result = {}
    for item in feed.get("classes", []):
        model = item.get("id", "").replace("rtx-", "RTX ", 1).replace("-", " ")
        model = re.sub(r"\bti\b", "Ti", model, flags=re.IGNORECASE)
        model = re.sub(r"\bsuper\b", "SUPER", model, flags=re.IGNORECASE)
        if DESKTOP_RTX.fullmatch(model):
            result[model] = {key: item.get(key) for key in ("mean", "p25", "p75", "p99", "work")}
    return result


def latest_summary(conn: sqlite3.Connection) -> dict:
    snap = conn.execute("SELECT id, captured_at, server_count, gpu_count, rented_gpu_count, model_stats_json FROM clore_snapshots ORDER BY id DESC LIMIT 1").fetchone()
    salad = conn.execute("SELECT updated_at, window_from, window_to, mean, p25, p75, p99, work, raw_gzip FROM salad_rates ORDER BY updated_at DESC LIMIT 1").fetchone()
    salad_monitor = conn.execute("SELECT date,captured_at,data_json FROM salad_monitor_daily ORDER BY date DESC LIMIT 1").fetchone()
    run = conn.execute("SELECT started_at, finished_at, success, errors FROM collection_runs ORDER BY id DESC LIMIT 1").fetchone()
    count = conn.execute("SELECT COUNT(*) FROM clore_snapshots").fetchone()[0]
    salad_data = {key: salad[key] for key in ("updated_at", "window_from", "window_to", "mean", "p25", "p75", "p99", "work")} if salad else None
    if salad_data:
        salad_data["by_model"] = salad_models(salad["raw_gzip"])
    result = {"latest": None, "salad": salad_data,
              "salad_monitor": {"date": salad_monitor["date"], "captured_at": salad_monitor["captured_at"],
                                "by_model": json.loads(salad_monitor["data_json"])} if salad_monitor else None,
              "last_run": dict(run) if run else None, "snapshot_count": count}
    if snap:
        rows = conn.execute("SELECT * FROM clore_servers WHERE snapshot_id=?", (snap["id"],)).fetchall()
        rows = [r for r in rows if r["model"] == GPU_NAME]
        priced = [r for r in rows if r["posted_usd_per_gpu_hour"] is not None]
        single = [r for r in priced if r["gpu_count"] == 1]
        reference_price = statistics.median(r["posted_usd_per_gpu_hour"] for r in single) if single else None
        budget = [r for r in priced if reference_price is not None and r["posted_usd_per_gpu_hour"] <= reference_price]
        active = conn.execute("SELECT * FROM clore_active_prices WHERE snapshot_id=?", (snap["id"],)).fetchone()
        result["latest"] = {
            "id": snap["id"], "captured_at": snap["captured_at"],
            "all": cohort(rows), "budget": cohort(budget),
            "single": cohort(single),
            "single_budget": cohort([r for r in single if reference_price is not None and r["posted_usd_per_gpu_hour"] <= reference_price]),
            "single_above_budget": cohort([r for r in single if reference_price is not None and r["posted_usd_per_gpu_hour"] > reference_price]),
            "reference_price": reference_price,
            "active_prices": dict(active) if active else None,
            "model_stats": json.loads(snap["model_stats_json"]),
        }
    return result


def salad_monitor_history(conn: sqlite3.Connection, days: int, model: str) -> list[dict]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).date().isoformat()
    rows = conn.execute(
        "SELECT date,captured_at,data_json FROM salad_monitor_daily WHERE date>=? ORDER BY date",
        (cutoff,),
    ).fetchall()
    points = []
    for row in rows:
        rates = json.loads(row["data_json"]).get(model, {})
        points.append({"date": row["date"], "captured_at": row["captured_at"],
                       "mean": rates.get("mean"), "top25_mean": rates.get("top25_mean")})
    return points


def nosana_history(conn: sqlite3.Connection, days: int, pool: str) -> list[dict]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).date().isoformat()
    rows = conn.execute("SELECT slot_at,data_json FROM nosana_snapshots WHERE substr(slot_at,1,10)>=? ORDER BY slot_at", (cutoff,))
    grouped: dict[tuple[str, str], list[dict]] = {}
    for row in rows:
        for market in json.loads(row["data_json"]):
            if market.get("pool") == pool:
                grouped.setdefault((row["slot_at"][:10], market["tier"]), []).append(market)
    def average(items: list[dict], key: str) -> float | None:
        values = [item[key] for item in items if isinstance(item.get(key), (int, float))]
        return sum(values) / len(values) if values else None
    def active_host_proxy(items: list[dict]) -> float | None:
        values = [item["host_reward_usd_per_hour"] * item["working_share"] for item in items
                  if isinstance(item.get("host_reward_usd_per_hour"), (int, float))
                  and isinstance(item.get("working_share"), (int, float))]
        return sum(values) / len(values) if values else None
    return [{"date": date, "pool": pool, "tier": tier, "samples": len(items),
             "active_host_gross_proxy_per_hour": active_host_proxy(items),
             **{key: average(items, key) for key in ("working_share", "host_reward_usd_per_hour", "display_price_usd_per_hour", "running_hosts", "queued_hosts", "queued_jobs")}}
            for (date, tier), items in sorted(grouped.items())]


def history(conn: sqlite3.Connection, days: int) -> list[dict]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat().replace("+00:00", "Z")
    snaps = conn.execute(
        """SELECT s.captured_at,
          1.0 * SUM(r.gpu_count-r.free_gpus) / NULLIF(SUM(r.gpu_count), 0) AS all_occ,
          1.0 * SUM(CASE WHEN r.gpu_count=1 AND r.posted_usd_per_gpu_hour<=json_extract(s.model_stats_json, '$."RTX 5070 Ti".single_ask_median')
                          THEN 1-r.free_gpus ELSE 0 END)
            / NULLIF(SUM(CASE WHEN r.gpu_count=1 AND r.posted_usd_per_gpu_hour<=json_extract(s.model_stats_json, '$."RTX 5070 Ti".single_ask_median')
                              THEN 1 ELSE 0 END), 0) AS budget_occ,
          1.0 * SUM(CASE WHEN r.gpu_count=1 AND r.posted_usd_per_gpu_hour>json_extract(s.model_stats_json, '$."RTX 5070 Ti".single_ask_median')
                          THEN 1-r.free_gpus ELSE 0 END)
            / NULLIF(SUM(CASE WHEN r.gpu_count=1 AND r.posted_usd_per_gpu_hour>json_extract(s.model_stats_json, '$."RTX 5070 Ti".single_ask_median')
                              THEN 1 ELSE 0 END), 0) AS above_occ,
          MAX(a.on_demand_mean) AS active_price
        FROM clore_snapshots s
        JOIN clore_servers r ON r.snapshot_id=s.id
        LEFT JOIN clore_active_prices a ON a.snapshot_id=s.id
        WHERE s.captured_at>=? AND r.model=?
        GROUP BY s.id ORDER BY s.id""",
        (cutoff, GPU_NAME),
    ).fetchall()
    daily = {}
    for snap in snaps:
        day = snap["captured_at"][:10]
        daily.setdefault(day, []).append({
            "all": snap["all_occ"],
            "budget": snap["budget_occ"],
            "above": snap["above_occ"],
            "active_price": snap["active_price"],
        })
    result = []
    for day, values in daily.items():
        point = {"date": day, "samples": len(values)}
        for key in ("all", "budget", "above", "active_price"):
            nums = [v[key] for v in values if v[key] is not None]
            point[key] = sum(nums) / len(nums) if nums else None
        result.append(point)
    return result


def model_history(conn: sqlite3.Connection, days: int, model: str) -> list[dict]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat().replace("+00:00", "Z")
    daily: dict[tuple[str, str], list[dict]] = {}
    for snap in conn.execute("SELECT captured_at, model_stats_json FROM clore_snapshots WHERE captured_at>=? ORDER BY captured_at", (cutoff,)):
        stats = json.loads(snap["model_stats_json"]).get(model)
        if stats and stats.get("single_servers", 0):
            daily.setdefault((snap["captured_at"][:10], model), []).append(stats)
    points = []
    for (day, model), values in sorted(daily.items()):
        point = {"date": day, "model": model, "samples": len(values)}
        for key, output in (("single_servers", "single_servers"), ("single_ask_median", "ask_median"),
                            ("active_mean", "active_mean"), ("active_orders", "active_orders"),
                            ("competitive_cutoff", "competitive_cutoff"), ("competitive_servers", "competitive_servers"),
                            ("competitive_gross_per_hour", "competitive_gross_per_hour"),
                            ("competitive_33_cutoff", "competitive_33_cutoff"),
                            ("competitive_33_servers", "competitive_33_servers"),
                            ("competitive_33_gross_per_hour", "competitive_33_gross_per_hour"),
                            ("competitive_50_cutoff", "competitive_50_cutoff"),
                            ("competitive_50_servers", "competitive_50_servers"),
                            ("competitive_50_gross_per_hour", "competitive_50_gross_per_hour")):
            numbers = [value[key] for value in values if value.get(key) is not None]
            point[output] = sum(numbers) / len(numbers) if numbers else None
        point["competitive_samples"] = sum(value.get("competitive_gross_per_hour") is not None for value in values)
        for suffix in ("_33", "_50"):
            point[f"competitive{suffix}_samples"] = sum(value.get(f"competitive{suffix}_gross_per_hour") is not None for value in values)
        occ = [value["single_rented"] / value["single_servers"] for value in values if value.get("single_servers")]
        point["occupancy"] = sum(occ) / len(occ) if occ else None
        for prefix in ("below", "above"):
            ratios = [value[f"{prefix}_median_rented"] / value[f"{prefix}_median_servers"]
                      for value in values if value.get(f"{prefix}_median_servers")]
            point[f"{prefix}_median_occupancy"] = sum(ratios) / len(ratios) if ratios else None
        points.append(point)
    return points


class Handler(BaseHTTPRequestHandler):
    def reply(self, payload: object, status: int = 200) -> None:
        body = json.dumps(payload, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        with closing(connect()) as conn:
            if parsed.path == "/api/summary":
                self.reply(latest_summary(conn))
            elif parsed.path == "/api/history":
                try:
                    days = min(36500, max(1, int(parse_qs(parsed.query).get("days", ["30"])[0])))
                except ValueError:
                    self.reply({"error": "days must be an integer"}, 400)
                    return
                self.reply({"days": days, "points": history(conn, days)})
            elif parsed.path == "/api/model-history":
                try:
                    days = min(36500, max(1, int(parse_qs(parsed.query).get("days", ["30"])[0])))
                    model = parse_qs(parsed.query).get("model", [GPU_NAME])[0]
                    if not DESKTOP_RTX.fullmatch(model):
                        raise ValueError("invalid model")
                except ValueError:
                    self.reply({"error": "invalid days or model"}, 400)
                    return
                self.reply({"days": days, "model": model, "points": model_history(conn, days, model)})
            elif parsed.path == "/api/salad-history":
                try:
                    days = min(36500, max(1, int(parse_qs(parsed.query).get("days", ["30"])[0])))
                    model = parse_qs(parsed.query).get("model", [GPU_NAME])[0]
                    if not DESKTOP_RTX.fullmatch(model):
                        raise ValueError("invalid model")
                except ValueError:
                    self.reply({"error": "invalid days or model"}, 400)
                    return
                self.reply({"days": days, "model": model, "points": salad_monitor_history(conn, days, model)})
            elif parsed.path == "/api/nosana-latest":
                row = conn.execute("SELECT slot_at,captured_at,data_json FROM nosana_snapshots ORDER BY slot_at DESC LIMIT 1").fetchone()
                self.reply({"slot_at": row["slot_at"], "captured_at": row["captured_at"], "markets": json.loads(row["data_json"])} if row else {"slot_at": None, "captured_at": None, "markets": []})
            elif parsed.path == "/api/nosana-history":
                try:
                    days = min(36500, max(1, int(parse_qs(parsed.query).get("days", ["30"])[0])))
                    pool = parse_qs(parsed.query).get("pool", ["nvidia-5070"])[0]
                    if not nosana.POOL.fullmatch(pool) or pool.endswith("-community"):
                        raise ValueError("invalid pool")
                except ValueError:
                    self.reply({"error": "invalid days or pool"}, 400)
                    return
                self.reply({"days": days, "pool": pool, "points": nosana_history(conn, days, pool)})
            elif parsed.path == "/api/servers":
                snap = conn.execute("SELECT id, captured_at FROM clore_snapshots ORDER BY id DESC LIMIT 1").fetchone()
                rows = conn.execute("SELECT * FROM clore_servers WHERE snapshot_id=? ORDER BY posted_usd_per_gpu_hour", (snap["id"],)).fetchall() if snap else []
                self.reply({"captured_at": snap["captured_at"] if snap else None, "servers": [dict(r) for r in rows]})
            elif parsed.path == "/api/prl":
                rows = conn.execute("SELECT * FROM prl_observations ORDER BY observed_at DESC, id DESC LIMIT 180").fetchall()
                self.reply({"observations": [dict(r) for r in rows]})
            elif parsed.path == "/api/export.csv":
                output = io.StringIO()
                writer = csv.writer(output)
                writer.writerow(("captured_at", "server_id", "model", "gpu_count", "free_gpus", "posted_usd_per_gpu_hour", "price_source", "ram_gb", "reliability", "country", "net_up_mbps", "net_down_mbps", "cpu", "disk", "cuda_version", "pcie_rev", "pcie_width"))
                for row in conn.execute("""SELECT s.captured_at, r.server_id, r.model, r.gpu_count, r.free_gpus,
                    r.posted_usd_per_gpu_hour, r.price_source, r.ram_gb, r.reliability, r.country,
                    r.net_up_mbps, r.net_down_mbps, r.cpu, r.disk, r.cuda_version, r.pcie_rev, r.pcie_width
                    FROM clore_servers r JOIN clore_snapshots s ON s.id=r.snapshot_id ORDER BY s.id, r.server_id"""):
                    writer.writerow(tuple(row))
                body = output.getvalue().encode("utf-8-sig")
                self.send_response(200)
                self.send_header("Content-Type", "text/csv; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="clore_desktop_rtx_history.csv"')
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                self.reply({"error": "not found"}, 404)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/collect":
            if not COLLECT_LOCK.acquire(blocking=False):
                self.reply({"error": "collection already running"}, 409)
                return
            try:
                result = collect_once()
                self.reply(result, 200 if result["snapshot_id"] else 502)
            finally:
                COLLECT_LOCK.release()
            return
        if parsed.path == "/api/prl":
            try:
                length = min(int(self.headers.get("Content-Length", "0")), 4096)
                data = json.loads(self.rfile.read(length))
                value = float(data["usd_per_gpu_day"])
                source = str(data["source"]).strip()
                note = str(data.get("note", "")).strip()[:500]
                observed_at = str(data.get("observed_at") or utc_now())
                datetime.fromisoformat(observed_at.replace("Z", "+00:00"))
                if not (0 <= value <= 10000) or not source or len(source) > 250:
                    raise ValueError("invalid PRL observation")
            except (ValueError, KeyError, json.JSONDecodeError) as exc:
                self.reply({"error": str(exc)}, 400)
                return
            with closing(connect()) as conn, conn:
                row_id = conn.execute("INSERT INTO prl_observations(observed_at, usd_per_gpu_day, source, note) VALUES (?, ?, ?, ?)", (observed_at, value, source, note)).lastrowid
            self.reply({"id": row_id, "observed_at": observed_at}, 201)
            return
        self.reply({"error": "not found"}, 404)

    def log_message(self, format_string: str, *args: object) -> None:
        print(f"[{utc_now()}] {self.address_string()} {format_string % args}")


COLLECT_LOCK = threading.Lock()


def collector_loop() -> None:
    while True:
        if COLLECT_LOCK.acquire(blocking=False):
            try:
                print(json.dumps(collect_once()), flush=True)
            except Exception as exc:
                print(f"[{utc_now()}] Unexpected collector error: {exc}", flush=True)
            finally:
                COLLECT_LOCK.release()
        time.sleep(INTERVAL_SECONDS)


def main() -> None:
    parser = argparse.ArgumentParser(description="Local GPU market recorder")
    parser.add_argument("command", choices=("serve", "collect"), nargs="?", default="serve")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-collect", action="store_true", help="Serve API only; use when Task Scheduler collects")
    args = parser.parse_args()
    with closing(connect()):
        pass
    if args.command == "collect":
        print(json.dumps(collect_once(), indent=2))
        return
    if not args.no_collect:
        thread = threading.Thread(target=collector_loop, name="market-collector", daemon=True)
        thread.start()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    mode = "Task Scheduler mode" if args.no_collect else f"collector interval {INTERVAL_SECONDS // 60} min"
    print(f"API listening at http://127.0.0.1:{args.port}; {mode}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
