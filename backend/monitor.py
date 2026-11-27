"""Local Clore/Salad market recorder. Python 3.11+, no third-party packages."""

from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import sqlite3
import threading
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "monitor.sqlite3"
INTERVAL_SECONDS = 15 * 60
MARKET_URL = "https://clore.ai/webapi/marketplace/servers"
ACTIVE_URL = "https://api.clore.ai/v1/gpu_mean_prices"
SALAD_URL = "https://cdn.salad.com/site-data/earning-rates.json"
GPU_NAME = "RTX 5070 Ti"
ACTIVE_GPU_NAME = "NVIDIA GeForce RTX 5070 Ti"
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
            rented_gpu_count INTEGER NOT NULL, raw_servers_gzip BLOB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_clore_snapshots_time ON clore_snapshots(captured_at);
        CREATE TABLE IF NOT EXISTS clore_servers (
            snapshot_id INTEGER NOT NULL REFERENCES clore_snapshots(id),
            server_id INTEGER NOT NULL, gpu_count INTEGER NOT NULL,
            free_gpus INTEGER NOT NULL, posted_usd_per_gpu_hour REAL,
            price_source TEXT, ram_gb REAL, reliability REAL,
            country TEXT, rating_count INTEGER, max_rental_hours REAL,
            net_up_mbps REAL, net_down_mbps REAL, cpu TEXT,
            disk TEXT, cuda_version TEXT,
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
        CREATE TABLE IF NOT EXISTS prl_observations (
            id INTEGER PRIMARY KEY, observed_at TEXT NOT NULL,
            usd_per_gpu_day REAL NOT NULL, source TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT ''
        );
        """
    )
    existing = {row[1] for row in conn.execute("PRAGMA table_info(clore_servers)")}
    for name, data_type in (
        ("net_up_mbps", "REAL"), ("net_down_mbps", "REAL"),
        ("cpu", "TEXT"), ("disk", "TEXT"), ("cuda_version", "TEXT"),
    ):
        if name not in existing:
            conn.execute(f"ALTER TABLE clore_servers ADD COLUMN {name} {data_type}")
    return conn


def normalize_server(server: dict) -> dict | None:
    gpu_array = server.get("gpu_array") or []
    if not gpu_array or any(GPU_NAME not in name or "Laptop" in name for name in gpu_array):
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
    }


def collect_once() -> dict:
    started_at = utc_now()
    errors = []
    market = active = salad = None
    for label, url in (("Clore marketplace", MARKET_URL), ("Clore active prices", ACTIVE_URL), ("Salad earnings", SALAD_URL)):
        try:
            data = fetch_json(url)
            if label == "Clore marketplace":
                market = data
            elif label == "Clore active prices":
                active = data
            else:
                salad = data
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
                    row = normalize_server(server)
                    if row:
                        raw_subset.append(server)
                        rows.append(row)
                if not rows:
                    errors.append("Clore marketplace: no desktop RTX 5070 Ti servers found; snapshot rejected")
                else:
                    captured_at = utc_now()
                    snapshot_id = conn.execute(
                        """INSERT INTO clore_snapshots
                        (captured_at, server_count, gpu_count, rented_gpu_count, raw_servers_gzip)
                        VALUES (?, ?, ?, ?, ?)""",
                        (
                            captured_at, len(rows), sum(r["gpu_count"] for r in rows),
                            sum(r["gpu_count"] - r["free_gpus"] for r in rows),
                            gzip.compress(json.dumps(raw_subset, separators=(",", ":")).encode()),
                        ),
                    ).lastrowid
                    conn.executemany(
                        """INSERT INTO clore_servers
                        (snapshot_id, server_id, gpu_count, free_gpus,
                         posted_usd_per_gpu_hour, price_source, ram_gb,
                         reliability, country, rating_count, max_rental_hours,
                         net_up_mbps, net_down_mbps, cpu, disk, cuda_version)
                        VALUES
                        (:snapshot_id, :server_id, :gpu_count, :free_gpus,
                         :posted_usd_per_gpu_hour, :price_source, :ram_gb,
                         :reliability, :country, :rating_count, :max_rental_hours,
                         :net_up_mbps, :net_down_mbps, :cpu, :disk, :cuda_version)""",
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
        if salad:
            updated_at = salad.get("updatedAt")
            gpu = next((item for item in salad.get("classes", []) if item.get("id") == "rtx-5070-ti"), None)
            if updated_at and gpu:
                window = salad.get("window") or {}
                conn.execute(
                    """INSERT OR IGNORE INTO salad_rates VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (updated_at, utc_now(), window.get("from"), window.get("to"),
                     gpu.get("mean"), gpu.get("p25"), gpu.get("p75"), gpu.get("p99"),
                     gpu.get("work"), gzip.compress(json.dumps(salad, separators=(",", ":")).encode())),
                )
                salad_saved = True
            else:
                errors.append("Salad earnings: 5070 Ti class or updatedAt missing")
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


def latest_summary(conn: sqlite3.Connection) -> dict:
    snap = conn.execute("SELECT id, captured_at, server_count, gpu_count, rented_gpu_count FROM clore_snapshots ORDER BY id DESC LIMIT 1").fetchone()
    salad = conn.execute("SELECT updated_at, window_from, window_to, mean, p25, p75, p99, work FROM salad_rates ORDER BY updated_at DESC LIMIT 1").fetchone()
    run = conn.execute("SELECT started_at, finished_at, success, errors FROM collection_runs ORDER BY id DESC LIMIT 1").fetchone()
    count = conn.execute("SELECT COUNT(*) FROM clore_snapshots").fetchone()[0]
    result = {"latest": None, "salad": dict(salad) if salad else None, "last_run": dict(run) if run else None, "snapshot_count": count}
    if snap:
        rows = conn.execute("SELECT * FROM clore_servers WHERE snapshot_id=?", (snap["id"],)).fetchall()
        priced = [r for r in rows if r["posted_usd_per_gpu_hour"] is not None]
        budget = [r for r in priced if r["posted_usd_per_gpu_hour"] <= 0.18]
        single = [r for r in priced if r["gpu_count"] == 1]
        active = conn.execute("SELECT * FROM clore_active_prices WHERE snapshot_id=?", (snap["id"],)).fetchone()
        result["latest"] = {
            "id": snap["id"], "captured_at": snap["captured_at"],
            "all": cohort(rows), "budget": cohort(budget),
            "single": cohort(single),
            "single_budget": cohort([r for r in single if r["posted_usd_per_gpu_hour"] <= 0.18]),
            "single_above_budget": cohort([r for r in single if r["posted_usd_per_gpu_hour"] > 0.18]),
            "active_prices": dict(active) if active else None,
        }
    return result


def history(conn: sqlite3.Connection, days: int) -> list[dict]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat().replace("+00:00", "Z")
    snaps = conn.execute(
        """SELECT s.captured_at,
          1.0 * SUM(r.gpu_count-r.free_gpus) / NULLIF(SUM(r.gpu_count), 0) AS all_occ,
          1.0 * SUM(CASE WHEN r.gpu_count=1 AND r.posted_usd_per_gpu_hour<=0.18
                          THEN 1-r.free_gpus ELSE 0 END)
            / NULLIF(SUM(CASE WHEN r.gpu_count=1 AND r.posted_usd_per_gpu_hour<=0.18
                              THEN 1 ELSE 0 END), 0) AS budget_occ,
          1.0 * SUM(CASE WHEN r.gpu_count=1 AND r.posted_usd_per_gpu_hour>0.18
                          THEN 1-r.free_gpus ELSE 0 END)
            / NULLIF(SUM(CASE WHEN r.gpu_count=1 AND r.posted_usd_per_gpu_hour>0.18
                              THEN 1 ELSE 0 END), 0) AS above_occ,
          MAX(a.on_demand_mean) AS active_price
        FROM clore_snapshots s
        JOIN clore_servers r ON r.snapshot_id=s.id
        LEFT JOIN clore_active_prices a ON a.snapshot_id=s.id
        WHERE s.captured_at>=?
        GROUP BY s.id ORDER BY s.id""",
        (cutoff,),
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
                    days = min(1825, max(1, int(parse_qs(parsed.query).get("days", ["30"])[0])))
                except ValueError:
                    self.reply({"error": "days must be an integer"}, 400)
                    return
                self.reply({"days": days, "points": history(conn, days)})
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
                writer.writerow(("captured_at", "server_id", "gpu_count", "free_gpus", "posted_usd_per_gpu_hour", "price_source", "ram_gb", "reliability", "country", "net_up_mbps", "net_down_mbps", "cpu", "disk", "cuda_version"))
                for row in conn.execute("""SELECT s.captured_at, r.server_id, r.gpu_count, r.free_gpus,
                    r.posted_usd_per_gpu_hour, r.price_source, r.ram_gb, r.reliability, r.country,
                    r.net_up_mbps, r.net_down_mbps, r.cpu, r.disk, r.cuda_version
                    FROM clore_servers r JOIN clore_snapshots s ON s.id=r.snapshot_id ORDER BY s.id, r.server_id"""):
                    writer.writerow(tuple(row))
                body = output.getvalue().encode("utf-8-sig")
                self.send_response(200)
                self.send_header("Content-Type", "text/csv; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="clore_5070ti_history.csv"')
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
