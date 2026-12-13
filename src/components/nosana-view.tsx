import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, type NosanaHistoryPoint, type NosanaMarket } from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Measure = "working_share" | "host_reward_usd_per_hour" | "queued_jobs";
const fmtMoney = (value: number | null) =>
  value == null ? "—" : `$${value.toFixed(4)}`;
const fmtPercent = (value: number | null) =>
  value == null ? "—" : `${(value * 100).toFixed(1)}%`;

export function NosanaHistoryChart({
  points,
  measure,
}: {
  points: NosanaHistoryPoint[];
  measure: Measure;
}) {
  const rows = useMemo(() => {
    const dates = new Map<string, Record<string, string | number | null>>();
    for (const point of points) {
      const row = dates.get(point.date) ?? { date: point.date };
      row[point.tier.toLowerCase()] =
        point[measure] == null
          ? null
          : measure === "working_share"
            ? point[measure] * 100
            : point[measure];
      dates.set(point.date, row);
    }
    const sorted = [...dates.values()].sort((a, b) =>
      String(a.date).localeCompare(String(b.date)),
    );
    if (!sorted.length) return sorted;
    const filled: typeof sorted = [];
    for (let day = new Date(`${sorted[0].date}T00:00:00Z`);
      day <= new Date(`${sorted[sorted.length - 1].date}T00:00:00Z`);
      day.setUTCDate(day.getUTCDate() + 1)) {
      const date = day.toISOString().slice(0, 10);
      filled.push(dates.get(date) ?? { date, premium: null, community: null });
    }
    return filled;
  }, [points, measure]);
  if (!rows.length)
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-border bg-muted/50 px-5 text-center text-sm text-muted-foreground">
        History begins with the first successful Nosana capture.
      </div>
    );
  return (
    <div className="w-full space-y-2">
      <div className="flex gap-4 text-xs text-muted-foreground">
        <span><span className="text-chart-1">●</span> Premium</span>
        <span><span className="text-chart-3">●</span> Community</span>
      </div>
      <div className="h-60 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={rows}
          margin={{ top: 10, right: 12, left: -14, bottom: 0 }}
        >
          <CartesianGrid
            stroke="var(--border)"
            strokeDasharray="4 5"
            vertical={false}
          />
          <XAxis
            dataKey="date"
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickFormatter={(date: string) => date.slice(5)}
            minTickGap={22}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            domain={measure === "working_share" ? [0, 100] : [0, "auto"]}
            tickFormatter={(n: number) =>
              measure === "working_share"
                ? `${n}%`
                : measure === "queued_jobs"
                  ? String(n)
                  : `$${n.toFixed(2)}`
            }
          />
          <Tooltip
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              color: "var(--popover-foreground)",
            }}
            formatter={(value, name) => [
              measure === "working_share"
                ? `${Number(value).toFixed(1)}%`
                : measure === "queued_jobs"
                  ? Number(value).toFixed(1)
                  : `$${Number(value).toFixed(4)}`,
              name === "premium" ? "Premium" : "Community",
            ]}
          />
          <Line
            type="monotone"
            dataKey="premium"
            name="premium"
            stroke="var(--chart-1)"
            strokeWidth={2.5}
            dot={rows.length === 1}
            connectNulls={false}
          />
          <Line
            type="monotone"
            dataKey="community"
            name="community"
            stroke="var(--chart-3)"
            strokeWidth={2.5}
            dot={rows.length === 1}
            connectNulls={false}
          />
        </LineChart>
      </ResponsiveContainer>
      </div>
    </div>
  );
}

function TierCard({ market }: { market?: NosanaMarket }) {
  const label = market?.tier === "COMMUNITY" ? "Community" : "Premium";
  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader>
        <CardTitle className="text-base">{label}</CardTitle>
        <CardDescription>
          Published reward while running · USD/host-hour
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="text-3xl font-semibold tabular-nums">
          {fmtMoney(market?.host_reward_usd_per_hour ?? null)}
          <span className="ml-1 text-sm font-normal text-muted-foreground">
            /hour
          </span>
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground">Working share now</dt>
            <dd className="font-semibold tabular-nums">
              {fmtPercent(market?.working_share ?? null)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Market price</dt>
            <dd className="font-semibold tabular-nums">
              {fmtMoney(market?.display_price_usd_per_hour ?? null)}/h
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Running / active hosts</dt>
            <dd className="font-semibold tabular-nums">
              {market
                ? `${market.running_hosts} / ${market.active_hosts}`
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Queued hosts</dt>
            <dd className="font-semibold tabular-nums">
              {market?.queued_hosts ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Queued jobs</dt>
            <dd className="font-semibold tabular-nums">
              {market?.queued_jobs ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Network fee</dt>
            <dd className="font-semibold tabular-nums">
              {market?.network_fee_percent == null
                ? "—"
                : `${market.network_fee_percent}%`}
            </dd>
          </div>
        </dl>
        {market && (
          <a
            href={`https://explore.nosana.com/markets/${market.market_address}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-info underline underline-offset-4"
          >
            View market on Nosana Explore <ExternalLink className="size-3" />
          </a>
        )}
      </CardContent>
    </Card>
  );
}

export function NosanaView() {
  const [period, setPeriod] = useState(30);
  const [pool, setPool] = useState(
    () =>
      window.localStorage.getItem("rental-signal:nosana-pool") ?? "nvidia-5070",
  );
  const [markets, setMarkets] = useState<NosanaMarket[]>([]);
  const [capturedAt, setCapturedAt] = useState<string | null>(null);
  const [history, setHistory] = useState<NosanaHistoryPoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const [latest, historical] = await Promise.all([
        api.nosanaLatest(),
        api.nosanaHistory(period, pool),
      ]);
      setMarkets(latest.markets);
      setCapturedAt(latest.captured_at);
      setHistory(historical.points);
      setError(null);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Nosana data could not be loaded",
      );
    }
  }, [period, pool]);
  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 60_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    window.localStorage.setItem("rental-signal:nosana-pool", pool);
  }, [pool]);
  const pools = [...new Set(markets.map((market) => market.pool))].sort();
  const selected = markets.filter((market) => market.pool === pool);
  const sampleCount = history.reduce((sum, point) => sum + point.samples, 0);
  return (
    <div className="space-y-5 pt-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            Nosana markets
          </h2>
          <p className="text-xs leading-5 text-muted-foreground">
            Premium and Community are separate pools. RTX 5070 Ti hosts appear
            in Nosana’s NVIDIA 5070 pool.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Tabs
            value={String(period)}
            onValueChange={(value) => setPeriod(Number(value))}
          >
            <TabsList
              className="bg-popover p-1"
              aria-label="Nosana history period"
            >
              {[7, 30, 90, 365, 1825].map((days) => (
                <TabsTrigger key={days} value={String(days)}>
                  {days === 1825 ? "5y" : days === 365 ? "1y" : `${days}d`}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="size-4" /> Refresh
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4">
        <span className="text-sm font-medium">GPU pool</span>
        <Select value={pool} onValueChange={(value) => value && setPool(value)}>
          <SelectTrigger className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {!pools.includes(pool) && (
              <SelectItem value={pool}>
                {pool.replace("nvidia-", "NVIDIA ")}
              </SelectItem>
            )}
            {pools.map((item) => (
              <SelectItem key={item} value={item}>
                {item.replace("nvidia-", "NVIDIA ")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">
          Last snapshot:{" "}
          {capturedAt
            ? new Date(capturedAt).toLocaleString()
            : "awaiting first capture"}{" "}
          · {sampleCount} tier-samples in this range
        </span>
      </div>
      {error && (
        <p className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning">
          {error}
        </p>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <TierCard market={selected.find((item) => item.tier === "PREMIUM")} />
        <TierCard market={selected.find((item) => item.tier === "COMMUNITY")} />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="border-border bg-card shadow-none">
          <CardHeader>
            <CardTitle className="text-base">
              Sampled market working share
            </CardTitle>
            <CardDescription>
              Daily mean of hourly running ÷ (running + queued hosts)
            </CardDescription>
          </CardHeader>
          <CardContent>
            <NosanaHistoryChart points={history} measure="working_share" />
          </CardContent>
        </Card>
        <Card className="border-border bg-card shadow-none">
          <CardHeader>
            <CardTitle className="text-base">Published host reward</CardTitle>
            <CardDescription>
              USD per running hour, before electricity and hardware costs
            </CardDescription>
          </CardHeader>
          <CardContent>
            <NosanaHistoryChart points={history} measure="host_reward_usd_per_hour" />
          </CardContent>
        </Card>
        <Card className="border-border bg-card shadow-none xl:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Queued jobs</CardTitle>
            <CardDescription>
              Daily mean of sampled queue length · demand pressure, not future
              paid hours
            </CardDescription>
          </CardHeader>
          <CardContent>
            <NosanaHistoryChart points={history} measure="queued_jobs" />
          </CardContent>
        </Card>
      </div>
      <p className="rounded-lg border border-border bg-muted/50 p-4 text-xs leading-5 text-muted-foreground">
        The working share uses active hosts visible in Nosana’s running-job and
        queued-host APIs. It excludes idle or offline registrations and is a
        market snapshot, not your GPU’s paid-hour utilization. Hourly samples
        can miss short jobs. Premium eligibility depends on validation and
        capacity; Community and Premium rates are not interchangeable. Queued
        jobs may have host requirements and do not guarantee work for a new
        node. Daily points average observed hours only; gaps are not filled.
      </p>
    </div>
  );
}
