import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  CircleAlert,
  Clock3,
  Coins,
  Database,
  ExternalLink,
  HardDrive,
  Info,
  LoaderCircle,
  Play,
  RefreshCw,
  ServerCog,
  TrendingUp,
  Wifi,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  api,
  type Cohort,
  type HistoryPoint,
  type ModelHistoryPoint,
  type PrlObservation,
  type Server,
  type Summary,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";

const CLOUD_MODE = import.meta.env.VITE_CLOUD_MODE === "true";
const money = (value: number | null | undefined, digits = 3) =>
  value == null ? "—" : `$${value.toFixed(digits)}`;
const percent = (value: number | null | undefined) =>
  value == null ? "—" : `${(value * 100).toFixed(1)}%`;
const localTime = (value: string | null | undefined) =>
  value
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Bangkok",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(value)) + " ICT"
    : "—";

type View = "overview" | "listings" | "fork" | "method";
type ListingFilter = "single-budget" | "single-all" | "all";

function Brand() {
  return (
    <div className="flex items-center gap-3">
      <div className="grid size-10 place-items-center rounded-xl border border-cyan-400/25 bg-cyan-400/10 text-cyan-300 shadow-[0_0_22px_rgba(34,211,238,.12)]">
        <Activity className="size-5" strokeWidth={2.2} />
      </div>
      <div>
        <div className="text-[15px] font-semibold tracking-tight text-white">
          Rental Signal
        </div>
        <div className="text-[11px] font-medium tracking-[.14em] text-slate-500 uppercase">
          GPU market research
        </div>
      </div>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  detail,
  accent,
}: {
  icon: typeof Activity;
  label: string;
  value: string;
  detail: string;
  accent: string;
}) {
  return (
    <Card className="min-w-0 border-[#233144] bg-[#111a29] py-0 shadow-none">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-medium text-slate-400">{label}</p>
          <span
            className={`grid size-8 shrink-0 place-items-center rounded-lg ${accent}`}
          >
            <Icon className="size-4" />
          </span>
        </div>
        <div className="mt-4 text-3xl font-semibold tracking-tight text-white tabular-nums">
          {value}
        </div>
        <p className="mt-2 min-h-8 text-xs leading-4 text-slate-500">
          {detail}
        </p>
      </CardContent>
    </Card>
  );
}

function CohortBar({
  title,
  cohort,
  color,
  subtitle,
}: {
  title: string;
  cohort?: Cohort;
  color: string;
  subtitle: string;
}) {
  const share = cohort?.snapshot_occupancy ?? 0;
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="text-sm font-medium text-slate-200">{title}</div>
          <div className="text-xs text-slate-500">{subtitle}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold text-white tabular-nums">
            {percent(cohort?.snapshot_occupancy)}
          </div>
          <div className="text-[11px] text-slate-500">
            {cohort ? `${cohort.rented_gpus} / ${cohort.gpus} GPUs` : "No data"}
          </div>
        </div>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-[#253145]">
        <div
          className={`h-full rounded-full transition-all duration-500 ${color}`}
          style={{ width: `${share * 100}%` }}
        />
      </div>
    </div>
  );
}

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-[#2b394d] bg-[#0d1623]/60 text-center">
      <TrendingUp className="mb-3 size-7 text-slate-600" />
      <p className="text-sm font-medium text-slate-300">
        Trend is still forming
      </p>
      <p className="mt-1 max-w-xs text-xs leading-5 text-slate-500">
        {message}
      </p>
    </div>
  );
}

function OccupancyChart({ points }: { points: HistoryPoint[] }) {
  const data = points.map((p) => ({
    ...p,
    label: p.date.slice(5),
    budgetPct: p.budget == null ? null : p.budget * 100,
    abovePct: p.above == null ? null : p.above * 100,
  }));
  if (data.length < 2)
    return (
      <EmptyChart message="At least two days of snapshots are needed for a useful time-series chart." />
    );
  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={data}
          margin={{ top: 10, right: 10, left: -18, bottom: 0 }}
        >
          <defs>
            <linearGradient id="budgetFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2dd4bf" stopOpacity={0.3} />
              <stop offset="100%" stopColor="#2dd4bf" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid
            stroke="#243247"
            strokeDasharray="4 5"
            vertical={false}
          />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={{ fill: "#718096", fontSize: 11 }}
            minTickGap={22}
          />
          <YAxis
            domain={[0, 100]}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "#718096", fontSize: 11 }}
            tickFormatter={(n: number) => `${n}%`}
          />
          <ChartTooltip
            contentStyle={{
              background: "#111c2c",
              border: "1px solid #334155",
              borderRadius: 10,
              color: "#e2e8f0",
            }}
            formatter={(v, name) => [
              `${Number(v).toFixed(1)}%`,
              name === "budgetPct" ? "≤ $0.18" : "> $0.18",
            ]}
          />
          <Area
            type="monotone"
            dataKey="budgetPct"
            stroke="#2dd4bf"
            strokeWidth={2.5}
            fill="url(#budgetFill)"
            connectNulls
          />
          <Area
            type="monotone"
            dataKey="abovePct"
            stroke="#64748b"
            strokeWidth={2}
            fill="transparent"
            strokeDasharray="5 5"
            connectNulls
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function PriceChart({ points }: { points: HistoryPoint[] }) {
  if (points.length < 2)
    return (
      <EmptyChart message="Active-order price history starts with the first recorded snapshot." />
    );
  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={points.map((p) => ({ ...p, label: p.date.slice(5) }))}
          margin={{ top: 10, right: 10, left: -18, bottom: 0 }}
        >
          <CartesianGrid
            stroke="#243247"
            strokeDasharray="4 5"
            vertical={false}
          />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={{ fill: "#718096", fontSize: 11 }}
            minTickGap={22}
          />
          <YAxis
            domain={["auto", "auto"]}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "#718096", fontSize: 11 }}
            tickFormatter={(n: number) => `$${n.toFixed(2)}`}
          />
          <ChartTooltip
            contentStyle={{
              background: "#111c2c",
              border: "1px solid #334155",
              borderRadius: 10,
              color: "#e2e8f0",
            }}
            formatter={(v) => [money(Number(v), 4), "Active on-demand mean"]}
          />
          <Line
            type="monotone"
            dataKey="active_price"
            stroke="#fbbf24"
            strokeWidth={2.5}
            dot={false}
            connectNulls
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function ForkPriceChart({ points, forkDate }: { points: ModelHistoryPoint[]; forkDate: string }) {
  if (points.length < 2)
    return <EmptyChart message="Collect at least two days of model-level prices to see a trend." />;
  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 10, right: 10, left: -18, bottom: 0 }}>
          <CartesianGrid stroke="#243247" strokeDasharray="4 5" vertical={false} />
          <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: "#718096", fontSize: 11 }} tickFormatter={(date: string) => date.slice(5)} minTickGap={22} />
          <YAxis domain={["auto", "auto"]} tickLine={false} axisLine={false} tick={{ fill: "#718096", fontSize: 11 }} tickFormatter={(n: number) => `$${n.toFixed(2)}`} />
          <ChartTooltip contentStyle={{ background: "#111c2c", border: "1px solid #334155", borderRadius: 10, color: "#e2e8f0" }} formatter={(v, name) => [money(Number(v), 4), name === "active_mean" ? "Active order mean" : "Single GPU posted median"]} />
          <Line type="monotone" dataKey="active_mean" stroke="#fbbf24" strokeWidth={2.5} dot={false} connectNulls />
          <Line type="monotone" dataKey="ask_median" stroke="#60a5fa" strokeWidth={2} dot={false} connectNulls />
          {forkDate && points.some((point) => point.date === forkDate) && <ReferenceLine x={forkDate} stroke="#fb7185" strokeDasharray="4 4" />}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function ForkOccupancyChart({ points, forkDate }: { points: ModelHistoryPoint[]; forkDate: string }) {
  if (points.length < 2)
    return <EmptyChart message="Collect at least two days of single GPU listings to see a trend." />;
  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points.map((p) => ({ ...p, occupancyPct: p.occupancy == null ? null : p.occupancy * 100 }))} margin={{ top: 10, right: 10, left: -18, bottom: 0 }}>
          <CartesianGrid stroke="#243247" strokeDasharray="4 5" vertical={false} />
          <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: "#718096", fontSize: 11 }} tickFormatter={(date: string) => date.slice(5)} minTickGap={22} />
          <YAxis domain={[0, 100]} tickLine={false} axisLine={false} tick={{ fill: "#718096", fontSize: 11 }} tickFormatter={(n: number) => `${n}%`} />
          <ChartTooltip contentStyle={{ background: "#111c2c", border: "1px solid #334155", borderRadius: 10, color: "#e2e8f0" }} formatter={(v) => [`${Number(v).toFixed(1)}%`, "Single GPU snapshot occupancy"]} />
          <Line type="monotone" dataKey="occupancyPct" stroke="#2dd4bf" strokeWidth={2.5} dot={false} connectNulls />
          {forkDate && points.some((point) => point.date === forkDate) && <ReferenceLine x={forkDate} stroke="#fb7185" strokeDasharray="4 4" />}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function SourceLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-cyan-300 underline decoration-cyan-300/30 underline-offset-4 hover:text-cyan-200"
    >
      {children}
      <ExternalLink className="size-3" />
    </a>
  );
}

function App() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [modelHistory, setModelHistory] = useState<ModelHistoryPoint[]>([]);
  const [selectedModel, setSelectedModel] = useState("RTX 4090");
  const [forkDate, setForkDate] = useState(() => window.localStorage.getItem("rental-signal:fork-date") ?? "");
  const [forkSource, setForkSource] = useState(() => window.localStorage.getItem("rental-signal:fork-source") ?? "");
  const [servers, setServers] = useState<Server[]>([]);
  const [prl, setPrl] = useState<PrlObservation[]>([]);
  const [period, setPeriod] = useState(30);
  const [view, setView] = useState<View>("overview");
  const [listingFilter, setListingFilter] =
    useState<ListingFilter>("single-budget");
  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState(0);
  const [collecting, setCollecting] = useState(false);
  const [savingPrl, setSavingPrl] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prlValue, setPrlValue] = useState("");
  const [prlSource, setPrlSource] = useState("");
  const [prlNote, setPrlNote] = useState("");
  const [adminToken, setAdminToken] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, h, mh, m, p] = await Promise.all([
        api.summary(),
        api.history(period),
        api.modelHistory(period, selectedModel),
        api.servers(),
        api.prl(),
      ]);
      setSummary(s);
      setHistory(h.points);
      setModelHistory(mh.points);
      setServers(m.servers);
      setPrl(p.observations);
      setCheckedAt(Date.now());
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load the data API",
      );
    } finally {
      setLoading(false);
    }
  }, [period, selectedModel]);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 60_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  useEffect(() => {
    window.localStorage.setItem("rental-signal:fork-date", forkDate);
    window.localStorage.setItem("rental-signal:fork-source", forkSource);
  }, [forkDate, forkSource]);

  const collectNow = async () => {
    setCollecting(true);
    try {
      await api.collect();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Collection failed");
    } finally {
      setCollecting(false);
    }
  };

  const submitPrl = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingPrl(true);
    try {
      await api.addPrl({
        usd_per_gpu_day: Number(prlValue),
        source: prlSource.trim(),
        note: prlNote.trim(),
      }, CLOUD_MODE ? adminToken.trim() : undefined);
      setPrlValue("");
      setPrlSource("");
      setPrlNote("");
      setPrl((await api.prl()).observations);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save observation",
      );
    } finally {
      setSavingPrl(false);
    }
  };

  const visibleServers = useMemo(() => {
    const rows = servers.filter((s) => s.posted_usd_per_gpu_hour != null);
    if (listingFilter === "single-budget")
      return rows.filter(
        (s) => s.gpu_count === 1 && (s.posted_usd_per_gpu_hour ?? 99) <= 0.18,
      );
    if (listingFilter === "single-all")
      return rows.filter((s) => s.gpu_count === 1);
    return rows;
  }, [listingFilter, servers]);

  const pcieGroups = useMemo(() => {
    const groups = new Map<number, { count: number; rented: number; asks: number[] }>();
    for (const server of servers) {
      if (server.gpu_count !== 1 || server.pcie_width == null) continue;
      const group = groups.get(server.pcie_width) ?? { count: 0, rented: 0, asks: [] };
      group.count += 1;
      group.rented += Number(server.free_gpus === 0);
      if (server.posted_usd_per_gpu_hour != null) group.asks.push(server.posted_usd_per_gpu_hour);
      groups.set(server.pcie_width, group);
    }
    return [...groups].sort(([a], [b]) => b - a).map(([width, group]) => {
      const asks = group.asks.sort((a, b) => a - b);
      const middle = Math.floor(asks.length / 2);
      return {
        width, count: group.count, rented: group.rented,
        medianAsk: asks.length ? (asks[middle] + asks[Math.floor((asks.length - 1) / 2)]) / 2 : null,
      };
    });
  }, [servers]);

  const latest = summary?.latest;
  const modelOptions = Object.keys(latest?.model_stats ?? {}).filter((model) =>
    /^RTX (20|30|40|50)/.test(model) && !model.includes("Laptop"),
  );
  const forkComparison = useMemo(() => {
    if (!forkDate) return null;
    const event = Date.parse(`${forkDate}T00:00:00Z`);
    if (!Number.isFinite(event)) return null;
    const before = modelHistory.filter((p) => {
      const day = Date.parse(`${p.date}T00:00:00Z`);
      return day >= event - 14 * 86400_000 && day < event;
    });
    const after = modelHistory.filter((p) => {
      const day = Date.parse(`${p.date}T00:00:00Z`);
      return day >= event && day < event + 14 * 86400_000;
    });
    const mean = (rows: ModelHistoryPoint[], key: "active_mean" | "ask_median" | "occupancy") => {
      const values = rows.map((p) => p[key]).filter((value): value is number => value != null);
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    };
    return { before: { days: before.length, active: mean(before, "active_mean"), ask: mean(before, "ask_median"), occupancy: mean(before, "occupancy") }, after: { days: after.length, active: mean(after, "active_mean"), ask: mean(after, "ask_median"), occupancy: mean(after, "occupancy") } };
  }, [forkDate, modelHistory]);
  const captureAgeMs = latest ? checkedAt - new Date(latest.captured_at).getTime() : Infinity;
  const healthy = summary?.last_run?.success === 1 && captureAgeMs < 30 * 60_000 && !error;

  return (
    <div className="dark min-h-screen bg-[#090f19] text-slate-100">
      <div className="mx-auto flex max-w-[1700px]">
        <aside className="hidden min-h-screen w-[246px] shrink-0 border-r border-[#1e293b] bg-[#0b131f] px-5 py-7 lg:block">
          <Brand />
          <div className="mt-12 text-[10px] font-semibold tracking-[.17em] text-slate-600 uppercase">
            Workspace
          </div>
          <nav className="mt-3 space-y-1">
            {(
              [
                ["overview", Activity, "Overview"],
                ["listings", HardDrive, "Marketplace"],
                ["fork", TrendingUp, "Fork study"],
                ["method", Info, "Methodology"],
              ] as const
            ).map(([key, Icon, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setView(key)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${view === key ? "border border-cyan-400/15 bg-cyan-400/10 font-medium text-cyan-200" : "text-slate-400 hover:bg-[#162234] hover:text-slate-200"}`}
              >
                <Icon className="size-4" />
                {label}
              </button>
            ))}
          </nav>
          <div className="mt-10 text-[10px] font-semibold tracking-[.17em] text-slate-600 uppercase">
            Data sources
          </div>
          <div className="mt-4 space-y-3 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-teal-400" />
              Clore marketplace
            </div>
            <div className="flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-amber-400" />
              Clore active orders
            </div>
            <div className="flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-violet-400" />
              Salad earnings feed
            </div>
          </div>
          <div className="mt-12 rounded-xl border border-[#26374b] bg-[#111c2b] p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
              <Database className="size-3.5 text-cyan-300" /> {CLOUD_MODE ? "Cloud archive" : "Local archive"}
            </div>
            <p className="mt-2 text-xs leading-5 text-slate-500">
              {CLOUD_MODE
                ? "The cloud collector targets 15-minute slots. Cloudflare D1 keeps one year of snapshots, longer daily trends, and seven days of server details."
                : "Snapshots are stored in SQLite on this computer. Keep the collector running or install the scheduled task."}
            </p>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1e293b] bg-[#0c1420]/80 px-5 py-4 md:px-8">
            <div className="lg:hidden">
              <Brand />
            </div>
            <div className="hidden items-center gap-2 text-xs text-slate-500 lg:flex">
              <span>Research</span>
              <span>/</span>
              <span className="text-slate-300">RTX 5070 Ti monitor</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Badge
                variant="outline"
                className={`gap-1.5 border-[#2b3a4f] px-2.5 py-1 text-xs ${healthy ? "text-teal-300" : "text-amber-300"}`}
              >
                <span
                  className={`size-1.5 rounded-full ${healthy ? "bg-teal-400" : "bg-amber-400"}`}
                />
                {healthy
                  ? "Last capture succeeded"
                  : "Collector status unknown"}
              </Badge>
              <span className="hidden text-xs text-slate-500 sm:inline">
                Last capture: {localTime(latest?.captured_at)}
              </span>
            </div>
          </header>

          <div className="mx-auto max-w-[1400px] space-y-7 px-5 py-7 md:px-8 md:py-9">
            <div className="flex flex-wrap items-end justify-between gap-5">
              <div>
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-[.16em] text-cyan-300 uppercase">
                  <span className="size-1.5 rounded-full bg-cyan-300" /> Market
                  intelligence
                </div>
                <h1 className="text-3xl font-semibold tracking-tight text-white md:text-[38px]">
                  RTX 5070 Ti market monitor
                </h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                  Track budget occupancy, active rental prices, and Salad
                  earnings over time. Numbers are observations, not guaranteed
                  host returns.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  className="border-[#304058] bg-[#142033] text-slate-200 hover:bg-[#1d2d43]"
                  onClick={() => void load()}
                >
                  <RefreshCw className="size-4" /> Refresh
                </Button>
                {!CLOUD_MODE && (
                  <Button
                    className="bg-cyan-400 font-semibold text-[#06212a] hover:bg-cyan-300"
                    onClick={() => void collectNow()}
                    disabled={collecting}
                  >
                    {collecting ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : (
                      <Play className="size-4" />
                    )}
                    {collecting ? "Collecting" : "Capture now"}
                  </Button>
                )}
              </div>
            </div>

            {error && (
              <Alert className="border-amber-500/30 bg-amber-500/10 text-amber-100">
                <CircleAlert className="size-4" />
                <AlertTitle>Data connection issue</AlertTitle>
                <AlertDescription>
                  {error}
                  {!CLOUD_MODE && <>
                    . Start the Python backend with{" "}
                    <code className="rounded bg-black/30 px-1">python backend/monitor.py serve</code>
                  </>}
                  .
                </AlertDescription>
              </Alert>
            )}

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {loading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-36 bg-[#172235]" />
                ))
              ) : (
                <>
                  <StatCard
                    icon={Activity}
                    label="Budget single GPU occupancy"
                    value={percent(latest?.single_budget.snapshot_occupancy)}
                    detail={
                      latest
                        ? `${latest.single_budget.rented_gpus} of ${latest.single_budget.gpus} GPUs rented · ≤ $0.18 ask`
                        : "Awaiting first snapshot"
                    }
                    accent="bg-teal-400/10 text-teal-300"
                  />
                  <StatCard
                    icon={HardDrive}
                    label="All single GPU occupancy"
                    value={percent(latest?.single.snapshot_occupancy)}
                    detail={
                      latest
                        ? `${latest.single.rented_gpus} of ${latest.single.gpus} GPUs rented at this instant`
                        : "Awaiting first snapshot"
                    }
                    accent="bg-sky-400/10 text-sky-300"
                  />
                  <StatCard
                    icon={Coins}
                    label="Clore active order price"
                    value={money(latest?.active_prices?.on_demand_mean, 4)}
                    detail={`${latest?.active_prices?.on_demand_orders ?? "—"} active on-demand orders · USD / GPU-hour`}
                    accent="bg-amber-400/10 text-amber-300"
                  />
                  <StatCard
                    icon={TrendingUp}
                    label="Salad 7-day mean earnings"
                    value={money(summary?.salad?.mean, 4)}
                    detail={
                      summary?.salad
                        ? `${summary.salad.window_from} to ${summary.salad.window_to} · published hourly mean`
                        : "Awaiting Salad feed"
                    }
                    accent="bg-violet-400/10 text-violet-300"
                  />
                </>
              )}
            </div>

            <Tabs
              value={view}
              onValueChange={(value) => setView(value as View)}
              className="w-full"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#243246] pb-3">
                <TabsList className="bg-[#111c2b] p-1">
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="listings">Marketplace</TabsTrigger>
                  <TabsTrigger value="fork">Fork study</TabsTrigger>
                  <TabsTrigger value="method">Methodology</TabsTrigger>
                </TabsList>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Clock3 className="size-3.5" /> {summary?.snapshot_count ?? 0}{" "}
                  snapshots saved
                </div>
              </div>

              <TabsContent value="overview" className="space-y-5 pt-5">
                <div className="grid gap-5 xl:grid-cols-[1.25fr_.75fr]">
                  <Card className="border-[#253248] bg-[#111a29] shadow-none">
                    <CardHeader className="gap-1">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <CardTitle className="text-base text-white">
                            Occupancy by price
                          </CardTitle>
                          <CardDescription className="mt-1 text-xs text-slate-500">
                            Single GPU servers · current snapshot
                          </CardDescription>
                        </div>
                        <Badge
                          variant="outline"
                          className="border-teal-400/20 text-teal-300"
                        >
                          Live market
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-7 pt-2">
                      <CohortBar
                        title="Budget listings"
                        subtitle="Posted at $0.18/GPU-hour or less"
                        cohort={latest?.single_budget}
                        color="bg-teal-400"
                      />
                      <CohortBar
                        title="Higher priced listings"
                        subtitle="Posted above $0.18/GPU-hour"
                        cohort={latest?.single_above_budget}
                        color="bg-slate-500"
                      />
                      <div className="rounded-lg border border-[#2d3b4f] bg-[#0d1623] px-3 py-2.5 text-xs leading-5 text-slate-400">
                        <Info className="mr-1.5 inline size-3.5 align-text-bottom text-cyan-300" />{" "}
                        This is the share rented at one instant. It becomes a
                        time-sampled occupancy series as snapshots accumulate.
                      </div>
                    </CardContent>
                  </Card>
                  <Card className="border-[#253248] bg-[#111a29] shadow-none">
                    <CardHeader>
                      <CardTitle className="text-base text-white">
                        Collection status
                      </CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        {CLOUD_MODE ? "Cloud database" : "Local database"} and source freshness
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4 text-sm">
                      <div className="flex justify-between gap-3 border-b border-[#263347] pb-3">
                        <span className="text-slate-500">
                          Latest Clore capture
                        </span>
                        <span className="text-right text-slate-200">
                          {localTime(latest?.captured_at)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 border-b border-[#263347] pb-3">
                        <span className="text-slate-500">
                          Active order source
                        </span>
                        <span className="text-right text-slate-200">
                          {localTime(latest?.active_prices?.source_updated_at)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 border-b border-[#263347] pb-3">
                        <span className="text-slate-500">
                          Salad source updated
                        </span>
                        <span className="text-right text-slate-200">
                          {localTime(summary?.salad?.updated_at)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3">
                        <span className="text-slate-500">Saved 15-minute snapshots</span>
                        <span className="font-medium text-white tabular-nums">
                          {summary?.snapshot_count ?? 0}
                        </span>
                      </div>
                      {CLOUD_MODE && (
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-500">Missing 15-minute slots (7d)</span>
                          <span className={`font-medium tabular-nums ${(summary?.missing_slots_7d ?? 0) > 0 ? "text-amber-300" : "text-teal-300"}`}>
                            {summary?.missing_slots_7d ?? 0}
                          </span>
                        </div>
                      )}
                      {summary?.last_run?.errors && (
                        <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-200">
                          {summary.last_run.errors}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                </div>

                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-semibold text-white">
                      Time series
                    </h2>
                    <p className="text-xs text-slate-500">
                      Daily mean of 15-minute market snapshots; days with
                      missing samples remain incomplete.
                    </p>
                  </div>
                  <div className="flex rounded-lg border border-[#2a384e] bg-[#101a29] p-1">
                    {[7, 30, 90, 365, 1825].map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setPeriod(days)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium ${period === days ? "bg-[#26374d] text-white" : "text-slate-500 hover:text-slate-200"}`}
                      >
                        {days === 1825 ? "5y" : days === 365 ? "1y" : `${days}d`}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-5 xl:grid-cols-2">
                  <Card className="border-[#253248] bg-[#111a29] shadow-none">
                    <CardHeader>
                      <CardTitle className="text-base text-white">
                        Sampled single GPU occupancy
                      </CardTitle>
                      <CardDescription className="flex items-center gap-4 text-xs">
                        <span className="flex items-center gap-1.5 text-teal-300">
                          <span className="size-2 rounded-full bg-teal-400" /> ≤
                          $0.18
                        </span>
                        <span className="flex items-center gap-1.5 text-slate-400">
                          <span className="size-2 rounded-full bg-slate-500" />{" "}
                          &gt; $0.18
                        </span>
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <OccupancyChart points={history} />
                    </CardContent>
                  </Card>
                  <Card className="border-[#253248] bg-[#111a29] shadow-none">
                    <CardHeader>
                      <CardTitle className="text-base text-white">
                        Clore active on-demand price
                      </CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        Daily mean of source-reported active-order means ·
                        USD/GPU-hour
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <PriceChart points={history} />
                    </CardContent>
                  </Card>
                </div>
                <div className="grid gap-5 lg:grid-cols-3">
                  <Card className="border-[#253248] bg-[#111a29] shadow-none lg:col-span-2">
                    <CardHeader>
                      <CardTitle className="text-base text-white">
                        What this can tell us
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="grid gap-4 text-sm text-slate-400 sm:grid-cols-2">
                      <div className="rounded-lg bg-[#0d1623] p-4">
                        <div className="mb-2 flex items-center gap-2 font-medium text-teal-300">
                          <Wifi className="size-4" /> Market clearing
                        </div>
                        Watch whether low-priced listings stay occupied as
                        prices and supply change.
                      </div>
                      <div className="rounded-lg bg-[#0d1623] p-4">
                        <div className="mb-2 flex items-center gap-2 font-medium text-amber-300">
                          <CircleAlert className="size-4" /> Missing
                          counterfactual
                        </div>
                        These feeds do not identify AI versus PRL mining
                        workloads. Compare with mining economics, and validate
                        with a host pilot.
                      </div>
                    </CardContent>
                  </Card>
                  <Card className="border-[#253248] bg-[#111a29] shadow-none">
                    <CardHeader>
                      <CardTitle className="text-base text-white">
                        Export observations
                      </CardTitle>
                      <CardDescription className="text-xs">
                        {CLOUD_MODE ? "Latest Clore server rows" : "Every recorded Clore server row"}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <a href="/api/export.csv" download>
                        <Button
                          variant="outline"
                          className="w-full border-[#34445b] bg-[#162235] text-slate-200"
                        >
                          <ArrowDownToLine className="size-4" /> Download CSV
                        </Button>
                      </a>
                      <p className="mt-3 text-xs leading-5 text-slate-500">
                        Includes capture time, server ID, GPU count, free GPUs,
                        price, RAM, reliability, network speed, and country.
                      </p>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              <TabsContent value="listings" className="space-y-5 pt-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-white">
                      Marketplace listings
                    </h2>
                    <p className="text-xs text-slate-500">
                      Latest pure desktop RTX 5070 Ti servers · sorted by posted
                      price
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1 rounded-lg border border-[#2a384e] bg-[#101a29] p-1">
                    {(
                      [
                        ["single-budget", "Single ≤ $0.18"],
                        ["single-all", "All single GPU"],
                        ["all", "All servers"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setListingFilter(key)}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium ${listingFilter === key ? "bg-[#26374d] text-white" : "text-slate-500 hover:text-slate-200"}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <Card className="overflow-hidden border-[#253248] bg-[#111a29] py-0 shadow-none">
                  <CardContent className="p-0">
                    <div className="max-h-[640px] overflow-auto">
                      <Table>
                        <TableHeader className="sticky top-0 z-10 bg-[#172236]">
                          <TableRow className="border-[#2a394d] hover:bg-transparent">
                            <TableHead className="pl-5 text-slate-400">
                              Server
                            </TableHead>
                            <TableHead className="text-slate-400">
                              GPU
                            </TableHead>
                            <TableHead className="text-slate-400">
                              Ask / GPU-hr
                            </TableHead>
                            <TableHead className="text-slate-400">
                              Status
                            </TableHead>
                            <TableHead className="text-slate-400">
                              RAM
                            </TableHead>
                            <TableHead className="whitespace-nowrap text-slate-400">
                              PCIe link
                            </TableHead>
                            <TableHead className="text-slate-400">
                              Reliability
                            </TableHead>
                            <TableHead className="text-slate-400">
                              Network up / down
                            </TableHead>
                            <TableHead className="text-slate-400">
                              Region
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {visibleServers.map((server) => (
                            <TableRow
                              key={server.server_id}
                              className="border-[#223147] hover:bg-[#19263a]"
                            >
                              <TableCell className="pl-5 font-mono text-xs text-slate-300">
                                #{server.server_id}
                              </TableCell>
                              <TableCell className="text-slate-300">
                                {server.gpu_count}× 5070 Ti
                              </TableCell>
                              <TableCell className="font-semibold text-white tabular-nums">
                                {money(server.posted_usd_per_gpu_hour, 4)}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={
                                    server.free_gpus === 0
                                      ? "border-teal-400/25 bg-teal-400/10 text-teal-300"
                                      : "border-slate-500/30 text-slate-400"
                                  }
                                >
                                  {server.free_gpus === 0
                                    ? "Fully rented"
                                    : `${server.free_gpus} free`}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-slate-400">
                                {server.ram_gb ?? "—"} GB
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-slate-400">
                                {server.pcie_rev != null && server.pcie_width != null
                                  ? `Gen ${server.pcie_rev} x${server.pcie_width}`
                                  : "—"}
                              </TableCell>
                              <TableCell className="text-slate-400">
                                {server.reliability == null
                                  ? "—"
                                  : `${(server.reliability * 100).toFixed(1)}%`}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-slate-400">
                                {server.net_up_mbps == null
                                  ? "-"
                                  : server.net_up_mbps.toFixed(0)}{" "}
                                /{" "}
                                {server.net_down_mbps == null
                                  ? "-"
                                  : server.net_down_mbps.toFixed(0)}{" "}
                                Mbps
                              </TableCell>
                              <TableCell className="text-slate-400">
                                {server.country ?? "-"}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    {visibleServers.length === 0 && (
                      <div className="p-10 text-center text-sm text-slate-500">
                        No matching listings in the latest snapshot.
                      </div>
                    )}
                  </CardContent>
                </Card>
                <Card className="border-[#253248] bg-[#111a29] shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-white">PCIe lane breakdown</CardTitle>
                    <CardDescription className="text-xs text-slate-500">Current single GPU 5070 Ti listings · grouped by source-reported lane width</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {pcieGroups.map((group) => (
                      <div key={group.width} className="grid gap-2 text-xs sm:grid-cols-[3rem_1fr_auto] sm:items-center">
                        <span className="font-semibold text-slate-200">x{group.width}</span>
                        <div className="h-2.5 overflow-hidden rounded-full bg-[#253145]">
                          <div className="h-full bg-cyan-400" style={{ width: `${group.count ? group.rented / group.count * 100 : 0}%` }} />
                        </div>
                        <span className="text-slate-400 tabular-nums">{group.rented}/{group.count} rented · median ask {money(group.medianAsk, 4)}</span>
                      </div>
                    ))}
                    {pcieGroups.length === 0 && <p className="text-xs text-slate-500">No PCIe link values in this snapshot.</p>}
                    <p className="text-xs leading-5 text-slate-500">Clore reports link generation and width at capture. Idle GPUs may downshift, and a multi GPU server exposes only one server-level value. This is not a verified measurement of slot wiring or bandwidth under load.</p>
                  </CardContent>
                </Card>
                <p className="text-xs leading-5 text-slate-500">
                  Prices are USD conversions reported by Clore, preferring the
                  USD on-demand quote when available. Multi GPU server status
                  counts free GPUs; one server can be partially rented. A posted
                  price may differ from the rate of an active spot order.
                </p>
              </TabsContent>

              <TabsContent value="fork" className="space-y-5 pt-5">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold text-white">PRL fork market study</h2>
                    <p className="max-w-3xl text-xs leading-5 text-slate-500">Track each desktop RTX model separately before and after a confirmed mainnet activation. These are Clore marketplace observations, not proof that an order is AI or PRL mining.</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="fork-model" className="text-xs text-slate-400">GPU model</Label>
                    <select id="fork-model" value={selectedModel} onChange={(event) => setSelectedModel(event.target.value)} className="block min-w-52 rounded-md border border-[#34445b] bg-[#111c2b] px-3 py-2 text-sm text-white">
                      {!modelOptions.includes(selectedModel) && <option value={selectedModel}>{selectedModel}</option>}
                      {modelOptions.map((model) => <option key={model} value={model}>{model}</option>)}
                    </select>
                  </div>
                </div>
                <Alert className="border-amber-400/20 bg-amber-400/5 text-slate-300">
                  <Info className="size-4 text-amber-300" />
                  <AlertTitle>Fork status is not a fixed date yet</AlertTitle>
                  <AlertDescription className="text-xs leading-5 text-slate-400">FP8 consensus code was merged on 26 Nov 2026, but mainnet activation was not scheduled in that merge. The RTX 40 series Ada device proposal is still open. Record the actual activation date only after checking the chain and released node rules. <SourceLink href="https://github.com/pearl-research-labs/pearl/pull/528">Node merge</SourceLink> · <SourceLink href="https://github.com/pearl-research-labs/pips/pull/16">Ada proposal</SourceLink></AlertDescription>
                </Alert>
                <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[#253248] bg-[#111a29] p-4 text-xs text-slate-400">
                  <span>Latest single GPU listings: <strong className="text-white">{latest?.model_stats?.[selectedModel]?.single_servers ?? "—"}</strong></span>
                  <span>Rented now: <strong className="text-white">{latest?.model_stats?.[selectedModel]?.single_rented ?? "—"}</strong></span>
                  <span>Active orders: <strong className="text-white">{latest?.model_stats?.[selectedModel]?.active_orders ?? "—"}</strong></span>
                  <span>Daily points: <strong className="text-white">{modelHistory.length}</strong></span>
                </div>
                <div className="grid gap-5 xl:grid-cols-2">
                  <Card className="border-[#253248] bg-[#111a29] shadow-none">
                    <CardHeader><CardTitle className="text-base text-white">Price by model</CardTitle><CardDescription className="text-xs text-slate-500">Daily mean of model-wide active-order means and single GPU posted medians · USD/GPU-hour</CardDescription></CardHeader>
                    <CardContent><ForkPriceChart points={modelHistory} forkDate={forkDate} /><p className="mt-2 text-xs text-slate-500"><span className="text-amber-300">●</span> Active orders <span className="ml-3 text-blue-300">●</span> Posted single GPU asks {forkDate && <span className="ml-3 text-rose-300">┊ Fork marker</span>}</p></CardContent>
                  </Card>
                  <Card className="border-[#253248] bg-[#111a29] shadow-none">
                    <CardHeader><CardTitle className="text-base text-white">Single GPU occupancy</CardTitle><CardDescription className="text-xs text-slate-500">Daily mean of snapshot rented share for this exact model</CardDescription></CardHeader>
                    <CardContent><ForkOccupancyChart points={modelHistory} forkDate={forkDate} /><p className="mt-2 text-xs text-slate-500">This is a market sample, not paid hours for any individual host.</p></CardContent>
                  </Card>
                </div>
                <Card className="border-[#253248] bg-[#111a29] shadow-none">
                  <CardHeader><CardTitle className="text-base text-white">Before and after a verified fork</CardTitle><CardDescription className="text-xs text-slate-500">Enter the actual mainnet activation date later. This research marker is saved in this browser only and does not assert the fork has happened.</CardDescription></CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex flex-wrap items-end gap-3"><div className="space-y-1.5"><Label htmlFor="fork-date" className="text-xs text-slate-400">Activation date (UTC)</Label><Input id="fork-date" type="date" value={forkDate} onChange={(event) => setForkDate(event.target.value)} className="w-48 border-[#34445b] bg-[#0e1725] text-white" /></div><div className="min-w-64 flex-1 space-y-1.5"><Label htmlFor="fork-source" className="text-xs text-slate-400">Activation evidence URL</Label><Input id="fork-source" type="url" value={forkSource} onChange={(event) => setForkSource(event.target.value)} placeholder="Node release or block explorer URL" className="border-[#34445b] bg-[#0e1725] text-white" /></div><p className="pb-2 text-xs text-slate-500">Compare 14 calendar days on each side.</p></div>
                    {forkComparison && <div className="grid gap-3 sm:grid-cols-2">
                      {(["before", "after"] as const).map((phase) => <div key={phase} className="rounded-lg border border-[#2d3b4f] bg-[#0d1623] p-4 text-xs text-slate-400"><h3 className="mb-3 font-semibold text-white">{phase === "before" ? "Before" : "After"} · {forkComparison[phase].days}/14 days sampled</h3><p>Active-order mean: <strong className="text-white">{money(forkComparison[phase].active, 4)}</strong></p><p className="mt-1">Posted ask median: <strong className="text-white">{money(forkComparison[phase].ask, 4)}</strong></p><p className="mt-1">Snapshot occupancy: <strong className="text-white">{percent(forkComparison[phase].occupancy)}</strong></p></div>)}
                    </div>}
                    <p className="text-xs leading-5 text-slate-500">Compare the same GPU model across phases and check listed supply, active-order counts, PRL profitability, and broader AI demand. A price change alone cannot establish that the fork caused it. Days with missed captures remain incomplete.</p>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="method" className="space-y-5 pt-5">
                <div>
                  <h2 className="text-lg font-semibold text-white">
                    How to read this monitor
                  </h2>
                  <p className="text-xs text-slate-500">
                    Source definitions and limitations are part of the
                    investment decision.
                  </p>
                </div>
                <div className="grid gap-5 lg:grid-cols-2">
                  <Card className="border-[#253248] bg-[#111a29] shadow-none">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-base text-white">
                        <ServerCog className="size-4 text-teal-300" /> Clore
                        marketplace
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm leading-6 text-slate-400">
                      <p>
                        Every 15 minutes, the collector requests Clore’s public
                        marketplace feed and records free GPUs, posted price,
                        RAM, reliability, and country for desktop RTX 5070 Ti servers.
                        {CLOUD_MODE
                          ? " Cloud history keeps one year of compact 15-minute observations, longer daily trends, and seven days of server-level rows."
                          : " The local database also keeps compressed original source rows."}
                      </p>
                      <p>
                        Occupancy is a sampled fraction of listed GPUs currently
                        rented. It is{" "}
                        <strong className="text-slate-200">not</strong> a host’s
                        paid-hour utilization or AI-only demand.
                      </p>
                      <SourceLink href="https://docs.clore.ai/guides/getting-started/pricing">
                        Clore marketplace source
                      </SourceLink>
                    </CardContent>
                  </Card>
                  <Card className="border-[#253248] bg-[#111a29] shadow-none">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-base text-white">
                        <Coins className="size-4 text-amber-300" /> Active
                        orders and Salad
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm leading-6 text-slate-400">
                      <p>
                        Clore’s active-order endpoint reports current RTX 5070
                        Ti order-price statistics. This is closer to a
                        transacted price than an open listing, but it is not a
                        net host payout.
                      </p>
                      <p>
                        Salad’s feed gives a rolling seven-day mean for 5070 Ti
                        providers. It is a different measure from Clore’s active
                        rental price, so the dashboard does not combine them.
                      </p>
                      <div className="flex flex-wrap gap-x-5 gap-y-1">
                        <SourceLink href="https://clore.ai/changelog">
                          Clore price endpoint
                        </SourceLink>
                        <SourceLink href="https://support.salad.com/faq/jobs/network-monitor/">
                          Salad definitions
                        </SourceLink>
                      </div>
                    </CardContent>
                  </Card>
                </div>
                <Card className="border-[#253248] bg-[#111a29] shadow-none">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base text-white">
                      <CircleAlert className="size-4 text-violet-300" /> PRL
                      mining context
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Optional manual observation · never inferred from GPU
                      rental status
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form
                      onSubmit={(event) => void submitPrl(event)}
                      className="grid gap-4 md:grid-cols-[1fr_1.4fr_1.6fr_auto] md:items-end"
                    >
                      {CLOUD_MODE && (
                        <div className="space-y-2 md:col-span-4">
                          <Label htmlFor="admin-token" className="text-slate-300">Admin token</Label>
                          <Input
                            id="admin-token"
                            type="password"
                            required
                            value={adminToken}
                            onChange={(event) => setAdminToken(event.target.value)}
                            placeholder="Pages ADMIN_TOKEN secret"
                            className="border-[#34445b] bg-[#0e1725] text-white"
                          />
                        </div>
                      )}
                      <div className="space-y-2">
                        <Label htmlFor="prl-value" className="text-slate-300">
                          Mining revenue / GPU-day (USD)
                        </Label>
                        <Input
                          id="prl-value"
                          type="number"
                          min="0"
                          step="0.01"
                          required
                          value={prlValue}
                          onChange={(e) => setPrlValue(e.target.value)}
                          placeholder="e.g. 4.20"
                          className="border-[#34445b] bg-[#0e1725] text-white"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="prl-source" className="text-slate-300">
                          Source URL or label
                        </Label>
                        <Input
                          id="prl-source"
                          required
                          value={prlSource}
                          onChange={(e) => setPrlSource(e.target.value)}
                          placeholder="Calculator and date"
                          className="border-[#34445b] bg-[#0e1725] text-white"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="prl-note" className="text-slate-300">
                          Note (optional)
                        </Label>
                        <Input
                          id="prl-note"
                          value={prlNote}
                          onChange={(e) => setPrlNote(e.target.value)}
                          placeholder="GPU model, hashrate, assumptions"
                          className="border-[#34445b] bg-[#0e1725] text-white"
                        />
                      </div>
                      <Button
                        disabled={savingPrl}
                        type="submit"
                        className="bg-violet-400 text-[#1e1235] hover:bg-violet-300"
                      >
                        Save observation
                      </Button>
                    </form>
                    <p className="mt-3 text-xs text-slate-500">
                      Record an external estimate with its source. This field
                      does not prove whether any particular rental is mining
                      PRL.
                    </p>
                    {prl.length > 0 && (
                      <div className="mt-5 space-y-2">
                        {prl.slice(0, 5).map((item) => (
                          <div
                            key={item.id}
                            className="flex flex-wrap justify-between gap-2 rounded-lg border border-[#27374b] bg-[#0e1725] px-3 py-2 text-xs"
                          >
                            <span className="text-slate-400">
                              {localTime(item.observed_at)} · {item.source}
                              {item.note ? ` · ${item.note}` : ""}
                            </span>
                            <span className="font-semibold text-violet-300">
                              ${item.usd_per_gpu_day.toFixed(2)}/day
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
                <Alert className="border-[#2d3e54] bg-[#111c2b] text-slate-300">
                  <Info className="size-4 text-cyan-300" />
                  <AlertTitle>Decision boundary</AlertTitle>
                  <AlertDescription>
                    Several weeks of snapshots can estimate market occupancy
                    during those weeks. To assess durability without PRL, we
                    still need a period when PRL rental arbitrage weakens, plus
                    measured payouts from a comparable host.
                  </AlertDescription>
                </Alert>
              </TabsContent>
            </Tabs>

            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#243246] pt-5 text-xs text-slate-600">
              <span>
                Rental Signal · {CLOUD_MODE ? "cloud" : "local"} research tool · data begins when collector
                starts
              </span>
              <span className="flex items-center gap-1">
                Market snapshots <ArrowRight className="size-3" /> Investment
                evidence, not a return forecast
              </span>
            </footer>
          </div>
        </main>
      </div>
    </div>
  );
}

export default App;
