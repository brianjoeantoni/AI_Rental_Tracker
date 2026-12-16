// Cloudflare Pages API. Static React assets bypass this Function via _routes.json.
const json = (value, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

const csvCell = (value) => {
  const text = value == null ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const sampleHours = 0.5;
const averageGross = (row) => row.priced_samples > 0
  ? row.estimated_gross_usd / (row.priced_samples * sampleHours) : null;

async function loadServerSummaries(db) {
  const [lifetime, stage] = await Promise.all([
    db.prepare("SELECT server_id,model,gpu_count,first_seen,last_seen,listed_samples,priced_samples,rented_samples,estimated_gross_usd FROM cloud_server_lifetime").all(),
    db.prepare("SELECT model,data_json FROM cloud_server_stage ORDER BY date").all(),
  ]);
  const configurations = new Map();
  const add = (item) => {
    const key = `${item.server_id}:${item.model}:${item.gpu_count}`;
    const prior = configurations.get(key);
    if (prior) {
      prior.first_seen = prior.first_seen < item.first_seen ? prior.first_seen : item.first_seen;
      prior.last_seen = prior.last_seen > item.last_seen ? prior.last_seen : item.last_seen;
      prior.listed_samples += item.listed_samples;
      prior.priced_samples += item.priced_samples;
      prior.rented_samples += item.rented_samples;
      prior.estimated_gross_usd += item.estimated_gross_usd;
    } else configurations.set(key, { ...item });
  };
  for (const item of lifetime.results ?? []) add(item);
  for (const stageRow of stage.results ?? []) {
    for (const item of Object.values(JSON.parse(stageRow.data_json))) {
      add({ ...item, model: stageRow.model });
    }
  }
  const servers = new Map();
  for (const config of configurations.values()) {
    const prior = servers.get(config.server_id);
    if (prior) {
      prior.first_seen = prior.first_seen < config.first_seen ? prior.first_seen : config.first_seen;
      prior.last_seen = prior.last_seen > config.last_seen ? prior.last_seen : config.last_seen;
      prior.listed_samples += config.listed_samples;
      prior.priced_samples += config.priced_samples;
      prior.rented_samples += config.rented_samples;
      prior.estimated_gross_usd += config.estimated_gross_usd;
      prior.configurations.push({ ...config, average_gross_per_listed_hour: averageGross(config) });
    } else servers.set(config.server_id, {
      server_id: config.server_id,
      first_seen: config.first_seen,
      last_seen: config.last_seen,
      listed_samples: config.listed_samples,
      priced_samples: config.priced_samples,
      rented_samples: config.rented_samples,
      estimated_gross_usd: config.estimated_gross_usd,
      configurations: [{ ...config, average_gross_per_listed_hour: averageGross(config) }],
    });
  }
  for (const server of servers.values()) {
    server.configurations.sort((a, b) => b.last_seen.localeCompare(a.last_seen));
    server.latest_model = server.configurations[0].model;
    server.latest_gpu_count = server.configurations[0].gpu_count;
    server.average_gross_per_listed_hour = averageGross(server);
    server.sampled_rented_share = server.listed_samples > 0
      ? server.rented_samples / server.listed_samples : null;
  }
  return servers;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const route = url.pathname;
  const db = env.DB;
  if (!db) return json({ error: "D1 binding DB is missing" }, 503);

  try {
    if (request.method === "GET" && route === "/api/summary") {
      const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
      const retentionAgo = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
      const [snapshot, salad, saladMonitor, run, count, scheduled, studyStart, halfHourStart] = await Promise.all([
        db.prepare("SELECT summary_json, model_stats_json FROM cloud_snapshots ORDER BY captured_at DESC LIMIT 1").first(),
        db.prepare("SELECT data_json FROM cloud_salad ORDER BY updated_at DESC LIMIT 1").first(),
        db.prepare("SELECT date,captured_at,data_json FROM cloud_salad_monitor_daily ORDER BY date DESC LIMIT 1").first(),
        db.prepare("SELECT started_at, finished_at, success, errors FROM cloud_runs ORDER BY slot_at DESC LIMIT 1").first(),
        db.prepare("SELECT COALESCE(SUM(samples), 0) AS n FROM cloud_daily WHERE date >= ?").bind(retentionAgo).first(),
        db.prepare("SELECT MIN(slot_at) AS first_slot, MAX(slot_at) AS last_slot, COUNT(*) AS n FROM cloud_snapshots WHERE slot_at >= COALESCE((SELECT MAX(?,value) FROM cloud_settings WHERE key='half_hour_start'),?) AND substr(slot_at,15,2) IN ('02','32')").bind(weekAgo, weekAgo).first(),
        db.prepare("SELECT value FROM cloud_settings WHERE key='study_start'").first(),
        db.prepare("SELECT value FROM cloud_settings WHERE key='half_hour_start'").first(),
      ]);
      const expected = scheduled?.n > 0
        ? Math.round((Date.parse(scheduled.last_slot) - Date.parse(scheduled.first_slot)) / (halfHourStart ? 1_800_000 : 3_600_000)) + 1
        : 0;
      return json({
        latest: snapshot ? { ...JSON.parse(snapshot.summary_json), model_stats: JSON.parse(snapshot.model_stats_json) } : null,
        salad: salad ? JSON.parse(salad.data_json) : null,
        salad_monitor: saladMonitor ? { date: saladMonitor.date, captured_at: saladMonitor.captured_at, by_model: JSON.parse(saladMonitor.data_json) } : null,
        last_run: run ?? null,
        snapshot_count: count?.n ?? 0,
        study_started_at: studyStart?.value ?? null,
        half_hour_started_at: halfHourStart?.value ?? null,
        missing_slots_7d: Math.max(0, expected - (scheduled?.n ?? 0)),
      });
    }

    if (request.method === "GET" && route === "/api/history") {
      const rawDays = Number(url.searchParams.get("days") || 30);
      if (!Number.isInteger(rawDays)) return json({ error: "days must be an integer" }, 400);
      const days = Math.max(1, Math.min(36500, rawDays));
      const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
      const result = await db.prepare(
        "SELECT date, samples, occupancy AS 'all', below_median_occupancy AS budget, above_median_occupancy AS above, active_mean AS active_price FROM cloud_model_daily WHERE date >= ? AND model = 'RTX 5070 Ti' ORDER BY date",
      ).bind(cutoff).all();
      return json({ days, points: result.results });
    }

    if (request.method === "GET" && route === "/api/model-history") {
      const rawDays = Number(url.searchParams.get("days") || 30);
      if (!Number.isInteger(rawDays)) return json({ error: "days must be an integer" }, 400);
      const days = Math.max(1, Math.min(36500, rawDays));
      const model = url.searchParams.get("model") || "RTX 5070 Ti";
      if (!/^RTX [3-9]0(?:50|60|70|80|90)(?: Ti(?: SUPER)?| SUPER| D(?: v2)?)?$/.test(model)) return json({ error: "invalid model" }, 400);
      const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
      const result = await db.prepare(
        "SELECT date, model, samples, single_servers, occupancy, ask_median, active_mean, active_orders, below_median_occupancy, above_median_occupancy, competitive_cutoff, competitive_servers, competitive_gross_per_hour, competitive_samples, competitive_33_cutoff, competitive_33_servers, competitive_33_gross_per_hour, competitive_33_samples, competitive_50_cutoff, competitive_50_servers, competitive_50_gross_per_hour, competitive_50_samples FROM cloud_model_daily WHERE date >= ? AND model = ? ORDER BY date",
      ).bind(cutoff, model).all();
      return json({ days, model, points: result.results });
    }

    if (request.method === "GET" && route === "/api/salad-history") {
      const rawDays = Number(url.searchParams.get("days") || 30);
      if (!Number.isInteger(rawDays)) return json({ error: "days must be an integer" }, 400);
      const days = Math.max(1, Math.min(36500, rawDays));
      const model = url.searchParams.get("model") || "RTX 5070 Ti";
      if (!/^RTX [3-9]0(?:50|60|70|80|90)(?: Ti(?: SUPER)?| SUPER| D(?: v2)?)?$/.test(model)) return json({ error: "invalid model" }, 400);
      const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
      const result = await db.prepare(
        `SELECT date,captured_at,
          json_extract(data_json, '$."' || ? || '".mean') AS mean,
          json_extract(data_json, '$."' || ? || '".top25_mean') AS top25_mean
         FROM cloud_salad_monitor_daily WHERE date>=? ORDER BY date`,
      ).bind(model, model, cutoff).all();
      return json({ days, model, points: result.results });
    }

    if (request.method === "GET" && route === "/api/nosana-latest") {
      const row = await db.prepare("SELECT slot_at,captured_at,data_json FROM cloud_nosana_snapshots ORDER BY slot_at DESC LIMIT 1").first();
      return json(row ? { slot_at: row.slot_at, captured_at: row.captured_at, markets: JSON.parse(row.data_json) }
        : { slot_at: null, captured_at: null, markets: [] });
    }

    if (request.method === "GET" && route === "/api/nosana-history") {
      const rawDays = Number(url.searchParams.get("days") || 30);
      const pool = url.searchParams.get("pool") || "nvidia-5070";
      if (!Number.isInteger(rawDays) || !/^nvidia-(?:30(?:60|70|80|90)|40(?:60|70|80|90)|50(?:70|80|90))$/.test(pool)) {
        return json({ error: "invalid days or pool" }, 400);
      }
      const days = Math.max(1, Math.min(36500, rawDays));
      const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
      const result = await db.prepare(
        "SELECT date,pool,tier,samples,working_share,host_reward_usd_per_hour,active_host_gross_proxy_per_hour,display_price_usd_per_hour,running_hosts,queued_hosts,queued_jobs FROM cloud_nosana_daily WHERE pool=? AND date>=? ORDER BY date,tier"
      ).bind(pool, cutoff).all();
      return json({ days, pool, points: result.results });
    }

    if (request.method === "GET" && route === "/api/server-history") {
      const rawPage = Number(url.searchParams.get("page") || 1);
      if (!Number.isInteger(rawPage) || rawPage < 1) return json({ error: "invalid page" }, 400);
      const page = Math.min(rawPage, 100000);
      const search = (url.searchParams.get("search") || "").trim().toLowerCase().slice(0, 80);
      const sort = url.searchParams.get("sort") || "gross";
      if (!["gross", "rate", "rented", "samples", "recent", "oldest", "id"].includes(sort)) {
        return json({ error: "invalid sort" }, 400);
      }
      const [summaries, latest, trackingStart] = await Promise.all([
        loadServerSummaries(db),
        db.prepare("SELECT rows_json FROM cloud_recent_servers ORDER BY slot_at DESC LIMIT 1").first(),
        db.prepare("SELECT value FROM cloud_settings WHERE key='half_hour_start'").first(),
      ]);
      const currentIds = new Set(latest ? JSON.parse(latest.rows_json).map((row) => row.server_id) : []);
      const matches = [...summaries.values()].filter((server) =>
        !search || String(server.server_id).includes(search)
        || server.configurations.some((config) => config.model.toLowerCase().includes(search)));
      matches.sort((a, b) => {
        if (sort === "rate") return (b.average_gross_per_listed_hour ?? -1) - (a.average_gross_per_listed_hour ?? -1) || a.server_id - b.server_id;
        if (sort === "rented") return (b.sampled_rented_share ?? -1) - (a.sampled_rented_share ?? -1) || a.server_id - b.server_id;
        if (sort === "samples") return b.priced_samples - a.priced_samples || a.server_id - b.server_id;
        if (sort === "recent") return b.last_seen.localeCompare(a.last_seen) || a.server_id - b.server_id;
        if (sort === "oldest") return a.first_seen.localeCompare(b.first_seen) || a.server_id - b.server_id;
        if (sort === "id") return a.server_id - b.server_id;
        return b.estimated_gross_usd - a.estimated_gross_usd || a.server_id - b.server_id;
      });
      const pageSize = 50;
      return json({
        tracking_started_at: trackingStart?.value ?? null,
        total: matches.length, page, page_size: pageSize,
        servers: matches.slice((page - 1) * pageSize, page * pageSize).map((server) => ({
          ...server, currently_listed: currentIds.has(server.server_id),
        })),
      });
    }

    if (request.method === "GET" && (route === "/api/servers" || route === "/api/export.csv")) {
      const result = await db.prepare(
        "SELECT s.captured_at, d.rows_json FROM cloud_recent_servers d JOIN cloud_snapshots s ON s.slot_at=d.slot_at ORDER BY s.captured_at DESC LIMIT 1",
      ).first();
      const rows = result ? JSON.parse(result.rows_json) : [];
      if (route === "/api/servers") {
        const [summaries, trackingStart] = await Promise.all([
          loadServerSummaries(db),
          db.prepare("SELECT value FROM cloud_settings WHERE key='half_hour_start'").first(),
        ]);
        return json({
          captured_at: result?.captured_at ?? null,
          tracking_started_at: trackingStart?.value ?? null,
          servers: rows.map((row) => ({ ...row, earnings: summaries.get(row.server_id) ?? null })),
        });
      }
      const columns = ["captured_at", "server_id", "model", "gpu_count", "free_gpus", "posted_usd_per_gpu_hour", "price_source", "ram_gb", "reliability", "country", "net_up_mbps", "net_down_mbps", "cpu", "disk", "cuda_version", "pcie_rev", "pcie_width"];
      const lines = [columns.join(","), ...rows.map((row) => columns.map((key) => csvCell(key === "captured_at" ? result.captured_at : row[key])).join(","))];
      return new Response("\uFEFF" + lines.join("\r\n") + "\r\n", {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="clore_desktop_rtx_latest.csv"', "Cache-Control": "no-store" },
      });
    }

    if (request.method === "GET" && route === "/api/prl") {
      const result = await db.prepare("SELECT id, observed_at, usd_per_gpu_day, source, note FROM cloud_prl ORDER BY observed_at DESC, id DESC LIMIT 180").all();
      return json({ observations: result.results });
    }

    if (request.method === "POST" && route === "/api/prl") {
      if (!env.ADMIN_TOKEN || request.headers.get("Authorization") !== `Bearer ${env.ADMIN_TOKEN}`) {
        return json({ error: "Admin token is missing or incorrect" }, 401);
      }
      const data = await request.json();
      const value = Number(data.usd_per_gpu_day);
      const source = String(data.source || "").trim();
      const note = String(data.note || "").trim().slice(0, 500);
      const observedAt = new Date().toISOString();
      if (!Number.isFinite(value) || value < 0 || value > 10000 || !source || source.length > 250) {
        return json({ error: "Invalid PRL observation" }, 400);
      }
      const result = await db.prepare("INSERT INTO cloud_prl(observed_at, usd_per_gpu_day, source, note) VALUES(?,?,?,?)")
        .bind(observedAt, value, source, note).run();
      return json({ id: result.meta.last_row_id, observed_at: observedAt, usd_per_gpu_day: value, source, note }, 201);
    }

    if (request.method === "POST" && route === "/api/collect") {
      return json({ error: "Cloud captures run through GitHub Actions; use workflow_dispatch for a manual capture" }, 405);
    }
    return json({ error: "not found" }, 404);
  } catch (error) {
    console.error("API failure", error);
    return json({ error: "Data API failed; check Pages Function logs and D1 binding" }, 500);
  }
}
