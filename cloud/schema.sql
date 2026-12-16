-- 90 days of half-hour model observations and one day of server-level rows
-- leave room within D1 Free's 500 MB per-database limit. Daily points and
-- compact per-server lifetime estimates persist longer.
CREATE TABLE IF NOT EXISTS cloud_snapshots (
  slot_at TEXT PRIMARY KEY,
  captured_at TEXT NOT NULL,
  server_count INTEGER NOT NULL,
  gpu_count INTEGER NOT NULL,
  rented_gpu_count INTEGER NOT NULL,
  all_occ REAL,
  budget_occ REAL,
  above_occ REAL,
  active_price REAL,
  summary_json TEXT NOT NULL,
  price_bands_json TEXT NOT NULL,
  model_stats_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_cloud_snapshots_captured_at ON cloud_snapshots(captured_at DESC);
CREATE TABLE IF NOT EXISTS cloud_recent_servers (
  slot_at TEXT PRIMARY KEY REFERENCES cloud_snapshots(slot_at),
  rows_json TEXT NOT NULL
);
-- One compact, in-progress daily record per GPU model. Completed days are
-- folded into cloud_server_lifetime; individual server samples are not kept.
CREATE TABLE IF NOT EXISTS cloud_server_stage (
  date TEXT NOT NULL,
  model TEXT NOT NULL,
  last_slot_at TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY(date, model)
);
CREATE TABLE IF NOT EXISTS cloud_server_lifetime (
  server_id INTEGER NOT NULL,
  model TEXT NOT NULL,
  gpu_count INTEGER NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  listed_samples INTEGER NOT NULL,
  priced_samples INTEGER NOT NULL,
  rented_samples INTEGER NOT NULL,
  estimated_gross_usd REAL NOT NULL,
  PRIMARY KEY(server_id, model, gpu_count)
);
CREATE TABLE IF NOT EXISTS cloud_daily (
  date TEXT PRIMARY KEY,
  samples INTEGER NOT NULL,
  all_occ REAL,
  budget_occ REAL,
  above_occ REAL,
  active_price REAL
);
CREATE TABLE IF NOT EXISTS cloud_model_daily (
  date TEXT NOT NULL,
  model TEXT NOT NULL,
  samples INTEGER NOT NULL,
  single_servers REAL,
  occupancy REAL,
  below_median_occupancy REAL,
  above_median_occupancy REAL,
  ask_median REAL,
  active_mean REAL,
  active_orders REAL,
  competitive_cutoff REAL,
  competitive_servers REAL,
  competitive_gross_per_hour REAL,
  competitive_samples INTEGER,
  competitive_33_cutoff REAL,
  competitive_33_servers REAL,
  competitive_33_gross_per_hour REAL,
  competitive_33_samples INTEGER,
  competitive_50_cutoff REAL,
  competitive_50_servers REAL,
  competitive_50_gross_per_hour REAL,
  competitive_50_samples INTEGER,
  PRIMARY KEY(date, model)
);
CREATE INDEX IF NOT EXISTS idx_cloud_model_daily_model_date ON cloud_model_daily(model, date);
CREATE TABLE IF NOT EXISTS cloud_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_runs (
  slot_at TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  success INTEGER NOT NULL,
  errors TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_salad (
  updated_at TEXT PRIMARY KEY,
  captured_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_salad_monitor_daily (
  date TEXT PRIMARY KEY,
  captured_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_nosana_snapshots (
  slot_at TEXT PRIMARY KEY,
  captured_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_nosana_daily (
  date TEXT NOT NULL,
  pool TEXT NOT NULL,
  tier TEXT NOT NULL,
  samples INTEGER NOT NULL,
  working_share REAL,
  host_reward_usd_per_hour REAL,
  active_host_gross_proxy_per_hour REAL,
  display_price_usd_per_hour REAL,
  running_hosts REAL,
  queued_hosts REAL,
  queued_jobs REAL,
  PRIMARY KEY(date,pool,tier)
);
CREATE INDEX IF NOT EXISTS idx_cloud_nosana_daily_pool_date ON cloud_nosana_daily(pool,date);
CREATE TABLE IF NOT EXISTS cloud_prl (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  observed_at TEXT NOT NULL,
  usd_per_gpu_day REAL NOT NULL,
  source TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
