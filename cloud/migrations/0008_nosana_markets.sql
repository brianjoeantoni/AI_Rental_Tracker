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
  display_price_usd_per_hour REAL,
  running_hosts REAL,
  queued_hosts REAL,
  queued_jobs REAL,
  PRIMARY KEY(date,pool,tier)
);
CREATE INDEX IF NOT EXISTS idx_cloud_nosana_daily_pool_date ON cloud_nosana_daily(pool,date);
