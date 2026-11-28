ALTER TABLE cloud_snapshots ADD COLUMN model_stats_json TEXT NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS cloud_model_daily (
  date TEXT NOT NULL,
  model TEXT NOT NULL,
  samples INTEGER NOT NULL,
  single_servers REAL,
  occupancy REAL,
  ask_median REAL,
  active_mean REAL,
  active_orders REAL,
  PRIMARY KEY(date, model)
);
