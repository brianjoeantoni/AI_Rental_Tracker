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
