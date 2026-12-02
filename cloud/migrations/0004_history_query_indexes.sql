CREATE INDEX IF NOT EXISTS idx_cloud_snapshots_captured_at ON cloud_snapshots(captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_cloud_model_daily_model_date ON cloud_model_daily(model, date);
CREATE TABLE IF NOT EXISTS cloud_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
