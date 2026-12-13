"""Read-only Nosana market observations for desktop RTX GPU pools."""

from __future__ import annotations

import json
import math
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from urllib.request import Request, urlopen

API = "https://api.nosana.com/api"
POOL = re.compile(r"^nvidia-(?:30(?:60|70|80|90)|40(?:60|70|80|90)|50(?:70|80|90))(?:-community)?$")
USER_AGENT = "rental-signal-collector/1.0"


def _get(path: str):
    request = Request(API + path, headers={"Accept": "application/json", "User-Agent": USER_AGENT})
    with urlopen(request, timeout=25) as response:
        return json.load(response)


def _number(value):
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) else None


def collect_markets() -> tuple[dict, list[str]]:
    """Return a point-in-time observation; never infer paid hours from it."""
    markets = _get("/markets")
    running = _get("/jobs/running")
    queued_nodes = _get("/nodes/queued-nodes")
    if not isinstance(markets, list) or not isinstance(running, dict) or not isinstance(queued_nodes, list):
        raise ValueError("Nosana market, running-job, or queued-host response changed shape")

    eligible = [market for market in markets if isinstance(market, dict)
                and market.get("type") in ("PREMIUM", "COMMUNITY")
                and isinstance(market.get("slug"), str) and POOL.fullmatch(market["slug"])
                and isinstance(market.get("address"), str)]
    if not eligible:
        raise ValueError("Nosana returned no eligible desktop RTX markets")

    waiting = defaultdict(set)
    for node in queued_nodes:
        if isinstance(node, dict) and node.get("state") == "QUEUED" and isinstance(node.get("nodeAddress"), str):
            waiting[node.get("marketAddress")].add(node["nodeAddress"])

    observed = {}
    for market in eligible:
        address = market["address"]
        running_count = (running.get(address) or {}).get("running", 0)
        if not isinstance(running_count, int) or running_count < 0:
            raise ValueError(f"Nosana running count is invalid for {address}")
        queued_count = len(waiting[address])
        active_count = running_count + queued_count
        reward = _number(market.get("usd_reward_per_hour"))
        fee_pct = _number(market.get("network_fee_percentage"))
        observed[address] = {
            "market_address": address,
            "pool": market["slug"].removesuffix("-community"),
            "tier": market["type"],
            "name": market.get("name") or market["slug"],
            "host_reward_usd_per_hour": reward,
            "display_price_usd_per_hour": round(reward * (1 + fee_pct / 100), 6) if reward is not None and fee_pct is not None else None,
            "network_fee_percent": fee_pct,
            "running_hosts": running_count,
            "queued_hosts": queued_count,
            "active_hosts": active_count,
            "working_share": running_count / active_count if active_count else None,
            "queued_jobs": None,
        }

    # Queued jobs are a demand-pressure signal, not a count of future paid hours.
    errors = []
    with ThreadPoolExecutor(max_workers=6) as executor:
        futures = {executor.submit(_get, "/jobs/count?market=" + address): address for address in observed}
        for future in as_completed(futures):
            address = futures[future]
            try:
                count = future.result()
                value = count.get("byState", {}).get("QUEUED")
                if not isinstance(value, int) or value < 0:
                    raise ValueError("invalid queued job count")
                observed[address]["queued_jobs"] = value
            except Exception as exc:
                errors.append(f"Nosana queued jobs {address}: {type(exc).__name__}: {exc}")

    return {"captured_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "markets": list(observed.values())}, errors
