ALTER TABLE cloud_nosana_daily ADD COLUMN active_host_gross_proxy_per_hour REAL;

UPDATE cloud_nosana_daily
SET active_host_gross_proxy_per_hour = (
  SELECT AVG(
    json_extract(j.value, '$.host_reward_usd_per_hour') *
    json_extract(j.value, '$.working_share')
  )
  FROM cloud_nosana_snapshots AS s, json_each(s.data_json) AS j
  WHERE substr(s.slot_at, 1, 10) = cloud_nosana_daily.date
    AND json_extract(j.value, '$.pool') = cloud_nosana_daily.pool
    AND json_extract(j.value, '$.tier') = cloud_nosana_daily.tier
);
