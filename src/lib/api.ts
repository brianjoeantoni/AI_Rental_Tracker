export type Cohort = {
  servers: number;
  gpus: number;
  rented_gpus: number;
  fully_rented_servers: number;
  snapshot_occupancy: number | null;
};

export type ActivePrices = {
  source_updated_at: string | null;
  on_demand_mean: number | null;
  on_demand_median: number | null;
  on_demand_orders: number | null;
  on_demand_gpus: number | null;
  spot_mean: number | null;
  spot_median: number | null;
  spot_orders: number | null;
  spot_gpus: number | null;
};

export type Summary = {
  latest: {
    id: number;
    captured_at: string;
    all: Cohort;
    budget: Cohort;
    single: Cohort;
    single_budget: Cohort;
    single_above_budget: Cohort;
    reference_price?: number | null;
    active_prices: ActivePrices | null;
    model_stats?: Record<string, {
      servers: number;
      gpus: number;
      rented_gpus: number;
      single_servers: number;
      single_rented: number;
      single_ask_median: number | null;
      active_mean: number | null;
      active_orders: number | null;
    }>;
  } | null;
  salad: {
    updated_at: string;
    window_from: string;
    window_to: string;
    mean: number | null;
    p25: number | null;
    p75: number | null;
    p99: number | null;
    work: number | null;
    by_model?: Record<string, {
      mean: number | null;
      p25: number | null;
      p75: number | null;
      p99: number | null;
      work: number | null;
    }>;
  } | null;
  salad_monitor: {
    date: string;
    captured_at: string;
    by_model: Record<string, {
      mean: number | null;
      top25_mean: number | null;
      min: number | null;
      max: number | null;
      demand_tier: string | null;
      variant_names: string[];
    }>;
  } | null;
  last_run: {
    started_at: string;
    finished_at: string | null;
    success: number;
    errors: string;
  } | null;
  snapshot_count: number;
  study_started_at?: string | null;
  missing_slots_7d?: number;
};

export type HistoryPoint = {
  date: string;
  samples: number;
  all: number | null;
  budget: number | null;
  above: number | null;
  active_price: number | null;
};

export type ModelHistoryPoint = {
  date: string;
  model: string;
  samples: number;
  single_servers: number | null;
  occupancy: number | null;
  below_median_occupancy: number | null;
  above_median_occupancy: number | null;
  ask_median: number | null;
  active_mean: number | null;
  active_orders: number | null;
  competitive_cutoff: number | null;
  competitive_servers: number | null;
  competitive_gross_per_hour: number | null;
  competitive_samples: number | null;
  competitive_33_cutoff: number | null;
  competitive_33_servers: number | null;
  competitive_33_gross_per_hour: number | null;
  competitive_33_samples: number | null;
  competitive_50_cutoff: number | null;
  competitive_50_servers: number | null;
  competitive_50_gross_per_hour: number | null;
  competitive_50_samples: number | null;
};

export type SaladHistoryPoint = {
  date: string;
  captured_at: string;
  mean: number | null;
  top25_mean: number | null;
};

export type NosanaMarket = {
  market_address: string;
  pool: string;
  tier: "PREMIUM" | "COMMUNITY";
  name: string;
  host_reward_usd_per_hour: number | null;
  display_price_usd_per_hour: number | null;
  network_fee_percent: number | null;
  running_hosts: number;
  queued_hosts: number;
  active_hosts: number;
  working_share: number | null;
  queued_jobs: number | null;
};

export type NosanaHistoryPoint = {
  date: string;
  pool: string;
  tier: "PREMIUM" | "COMMUNITY";
  samples: number;
  working_share: number | null;
  host_reward_usd_per_hour: number | null;
  active_host_gross_proxy_per_hour: number | null;
  display_price_usd_per_hour: number | null;
  running_hosts: number | null;
  queued_hosts: number | null;
  queued_jobs: number | null;
};

export type ServerConfigurationEarnings = {
  server_id: number;
  model: string;
  gpu_count: number;
  first_seen: string;
  last_seen: string;
  listed_samples: number;
  priced_samples: number;
  rented_samples: number;
  estimated_gross_usd: number;
  average_gross_per_listed_hour: number | null;
};

export type ServerEarnings = {
  server_id: number;
  first_seen: string;
  last_seen: string;
  latest_model: string;
  latest_gpu_count: number;
  listed_samples: number;
  priced_samples: number;
  rented_samples: number;
  estimated_gross_usd: number;
  average_gross_per_listed_hour: number | null;
  sampled_rented_share: number | null;
  configurations: ServerConfigurationEarnings[];
  currently_listed?: boolean;
};

export type Server = {
  snapshot_id: number;
  server_id: number;
  model?: string;
  gpu_count: number;
  free_gpus: number;
  posted_usd_per_gpu_hour: number | null;
  price_source: string | null;
  ram_gb: number | null;
  reliability: number | null;
  country: string | null;
  rating_count: number | null;
  max_rental_hours: number | null;
  net_up_mbps: number | null;
  net_down_mbps: number | null;
  cpu: string | null;
  disk: string | null;
  cuda_version: string | null;
  pcie_rev: number | null;
  pcie_width: number | null;
  earnings?: ServerEarnings | null;
};

export type PrlObservation = {
  id: number;
  observed_at: string;
  usd_per_gpu_day: number;
  source: string;
  note: string;
};

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(
      `API returned ${response.status} without JSON. Is the Python backend running?`,
    );
  }
  if (!response.ok) {
    const message =
      typeof body === "object" && body && "error" in body
        ? String(body.error)
        : `API returned ${response.status}`;
    throw new Error(message);
  }
  return body as T;
}

export const api = {
  summary: () => request<Summary>("/api/summary"),
  history: (days: number) =>
    request<{ days: number; points: HistoryPoint[] }>(
      `/api/history?days=${days}`,
    ),
  modelHistory: (days: number, model: string) =>
    request<{ days: number; model: string; points: ModelHistoryPoint[] }>(
      `/api/model-history?days=${days}&model=${encodeURIComponent(model)}`,
    ),
  saladHistory: (days: number, model: string) =>
    request<{ days: number; model: string; points: SaladHistoryPoint[] }>(
      `/api/salad-history?days=${days}&model=${encodeURIComponent(model)}`,
    ),
  nosanaLatest: () => request<{ slot_at: string | null; captured_at: string | null; markets: NosanaMarket[] }>("/api/nosana-latest"),
  nosanaHistory: (days: number, pool: string) => request<{ days: number; pool: string; points: NosanaHistoryPoint[] }>(`/api/nosana-history?days=${days}&pool=${encodeURIComponent(pool)}`),
  servers: () =>
    request<{ captured_at: string | null; servers: Server[] }>("/api/servers"),
  serverHistory: (search: string, sort: string, page: number) =>
    request<{ tracking_started_at: string | null; total: number; page: number; page_size: number; servers: ServerEarnings[] }>(
      `/api/server-history?search=${encodeURIComponent(search)}&sort=${encodeURIComponent(sort)}&page=${page}`,
    ),
  prl: () => request<{ observations: PrlObservation[] }>("/api/prl"),
  collect: () =>
    request<{ snapshot_id: number | null; errors: string[] }>("/api/collect", {
      method: "POST",
    }),
  addPrl: (payload: {
    usd_per_gpu_day: number;
    source: string;
    note: string;
  }, adminToken?: string) =>
    request<PrlObservation>("/api/prl", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
      },
      body: JSON.stringify(payload),
    }),
};
