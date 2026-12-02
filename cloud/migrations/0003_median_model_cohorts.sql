-- Previous model snapshots lack these cohorts; their history remains NULL.
ALTER TABLE cloud_model_daily ADD COLUMN below_median_occupancy REAL;
ALTER TABLE cloud_model_daily ADD COLUMN above_median_occupancy REAL;
