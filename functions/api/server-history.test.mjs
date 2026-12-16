import assert from "node:assert/strict";
import test from "node:test";
import { onRequest } from "./[[path]].js";

test("historical server totals combine configurations while retaining breakdowns", async () => {
  const lifetime = [
    { server_id: 42, model: "RTX 5070 Ti", gpu_count: 1, first_seen: "2026-12-16T00:02:00Z", last_seen: "2026-12-16T01:02:00Z", listed_samples: 2, priced_samples: 2, rented_samples: 1, estimated_gross_usd: 0.10 },
    { server_id: 42, model: "RTX 5070 Ti", gpu_count: 2, first_seen: "2026-12-17T00:02:00Z", last_seen: "2026-12-17T01:02:00Z", listed_samples: 2, priced_samples: 2, rented_samples: 2, estimated_gross_usd: 0.20 },
    { server_id: 99, model: "RTX 4090", gpu_count: 1, first_seen: "2026-12-17T00:02:00Z", last_seen: "2026-12-17T01:02:00Z", listed_samples: 2, priced_samples: 2, rented_samples: 0, estimated_gross_usd: 0 },
  ];
  const stage = [{ model: "RTX 5070 Ti", data_json: JSON.stringify({
    "42:2": { server_id: 42, gpu_count: 2, first_seen: "2026-12-18T00:02:00Z", last_seen: "2026-12-18T00:02:00Z", listed_samples: 1, priced_samples: 1, rented_samples: 1, estimated_gross_usd: 0.10 },
  }) }];
  const db = {
    prepare(sql) {
      return {
        async all() {
          if (sql.includes("cloud_server_lifetime")) return { results: lifetime };
          if (sql.includes("cloud_server_stage")) return { results: stage };
          throw new Error(`unexpected all query: ${sql}`);
        },
        async first() {
          if (sql.includes("cloud_recent_servers")) return { rows_json: JSON.stringify([{ server_id: 99 }]) };
          if (sql.includes("cloud_settings")) return { value: "2026-12-16T00:02:00Z" };
          throw new Error(`unexpected first query: ${sql}`);
        },
      };
    },
  };
  const request = new Request("https://example.com/api/server-history?search=42&sort=gross&page=1");
  const response = await onRequest({ request, env: { DB: db } });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.total, 1);
  assert.equal(result.servers[0].currently_listed, false);
  assert.equal(result.servers[0].configurations.length, 2);
  assert.equal(result.servers[0].latest_gpu_count, 2);
  assert.ok(Math.abs(result.servers[0].estimated_gross_usd - 0.4) < 1e-10);
  assert.ok(Math.abs(result.servers[0].average_gross_per_listed_hour - 0.16) < 1e-10);
  const modelResponse = await onRequest({
    request: new Request("https://example.com/api/server-history?search=4090&sort=recent&page=1"),
    env: { DB: db },
  });
  const byModel = await modelResponse.json();
  assert.equal(byModel.total, 1);
  assert.equal(byModel.servers[0].server_id, 99);
  assert.equal(byModel.servers[0].currently_listed, true);
});
