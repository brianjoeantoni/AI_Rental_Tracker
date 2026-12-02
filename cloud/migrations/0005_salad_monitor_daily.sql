CREATE TABLE IF NOT EXISTS cloud_salad_monitor_daily (
  date TEXT PRIMARY KEY,
  captured_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);
