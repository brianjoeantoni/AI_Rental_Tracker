import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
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
  Network,
  Play,
  RefreshCw,
  ServerCog,
  TrendingUp,
  Wifi,
} from "lucide-react";
import {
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
  type ModelHistoryPoint,
  type NosanaHistoryPoint,
  type PrlObservation,
  type SaladHistoryPoint,
  type Server,
  type ServerEarnings,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { ModeToggle } from "@/components/mode-toggle";
import { NosanaHistoryChart, NosanaView } from "@/components/nosana-view";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";

const CLOUD_MODE = import.meta.env.VITE_CLOUD_MODE === "true";
const CLORE_HOST_FEE_ASSUMPTION = 0.2;
type CloreCutoff = 25 | 33 | 50;
const cloreCutoffLabel = (cutoff: CloreCutoff) => cutoff === 33 ? "33.3%" : `${cutoff}%`;
const money = (value: number | null | undefined, digits = 3) =>
  value == null ? "—" : `$${value.toFixed(digits)}`;
const afterCloreFee = (gross: number | null | undefined) =>
  gross == null ? null : gross * (1 - CLORE_HOST_FEE_ASSUMPTION);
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

type View = "overview" | "listings" | "salad" | "nosana" | "fork" | "method";
type ListingFilter = "single-budget" | "single-all" | "all";

function nosanaPoolForModel(model: string): string | null {
  if (model === "RTX 5070 Ti") return "nvidia-5070";
  const match = /^RTX (3060|3070|3080|3090|4060|4070|4080|4090|5070|5080|5090)$/.exec(model);
  return match ? `nvidia-${match[1]}` : null;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
}

function serverCohort(rows: Server[]): Cohort {
  const gpus = rows.reduce((total, row) => total + row.gpu_count, 0);
  const rented_gpus = rows.reduce((total, row) => total + row.gpu_count - row.free_gpus, 0);
  return {
    servers: rows.length,
    gpus,
    rented_gpus,
    fully_rented_servers: rows.filter((row) => row.free_gpus === 0).length,
    snapshot_occupancy: gpus ? rented_gpus / gpus : null,
  };
}

function NavigationButton({
  view,
  activeView,
  label,
  icon: Icon,
  onSelect,
}: {
  view: View;
  activeView: View;
  label: string;
  icon: typeof Activity;
  onSelect: (view: View) => void;
}) {
  const { isMobile, setOpenMobile } = useSidebar();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        isActive={activeView === view}
        tooltip={label}
        onClick={() => {
          onSelect(view);
          if (isMobile) setOpenMobile(false);
        }}
      >
        <Icon className="size-4" />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-3">
      <div className="grid size-10 place-items-center rounded-xl border border-info/25 bg-info/10 text-info ">
        <Activity className="size-5" strokeWidth={2.2} />
      </div>
      <div className="group-data-[collapsible=icon]:hidden">
        <div className="text-[15px] font-semibold tracking-tight text-foreground">
          Rental Signal
        </div>
        <div className="text-[11px] font-medium tracking-[.14em] text-muted-foreground uppercase">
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
    <Card className="min-w-0 border-border bg-card py-0 shadow-none">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <span
            className={`grid size-8 shrink-0 place-items-center rounded-lg ${accent}`}
          >
            <Icon className="size-4" />
          </span>
        </div>
        <div className="mt-4 text-3xl font-semibold tracking-tight text-foreground tabular-nums">
          {value}
        </div>
        <p className="mt-2 min-h-8 text-xs leading-4 text-muted-foreground">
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
          <div className="text-sm font-medium text-foreground">{title}</div>
          <div className="text-xs text-muted-foreground">{subtitle}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold text-foreground tabular-nums">
            {percent(cohort?.snapshot_occupancy)}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {cohort ? `${cohort.rented_gpus} / ${cohort.gpus} GPUs` : "No data"}
          </div>
        </div>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted">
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
    <div className="flex h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/60 text-center">
      <TrendingUp className="mb-3 size-7 text-muted-foreground" />
      <p className="text-sm font-medium text-foreground">
        Trend is still forming
      </p>
      <p className="mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
        {message}
      </p>
    </div>
  );
}

function MedianOccupancyChart({ points }: { points: ModelHistoryPoint[] }) {
  if (points.length < 2) return <EmptyChart message="Median price cohort history starts with the expanded model capture." />;
  const data = points.map((point) => ({
    ...point,
    belowPct: point.below_median_occupancy == null ? null : point.below_median_occupancy * 100,
    abovePct: point.above_median_occupancy == null ? null : point.above_median_occupancy * 100,
  }));
  if (data.every((point) => point.belowPct == null && point.abovePct == null)) {
    return <EmptyChart message="Earlier snapshots did not retain model-level price cohorts. New captures will populate this chart." />;
  }
  return <div className="h-[260px] w-full">
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 10, right: 10, left: -18, bottom: 0 }}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="4 5" vertical={false} />
        <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(date: string) => date.slice(5)} minTickGap={22} />
        <YAxis domain={[0, 100]} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(n: number) => `${n}%`} />
        <ChartTooltip
          contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 10, color: "var(--popover-foreground)" }}
          formatter={(value, name) => [`${Number(value).toFixed(1)}%`, name === "belowPct" ? "At/below that snapshot's median ask" : "Above that snapshot's median ask"]}
        />
        <Line type="monotone" dataKey="belowPct" stroke="var(--chart-1)" strokeWidth={2.5} dot={false} connectNulls={false} />
        <Line type="monotone" dataKey="abovePct" stroke="var(--chart-3)" strokeWidth={2} dot={false} connectNulls={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>;
}

function ForkPriceChart({
  points,
  forkDate,
}: {
  points: ModelHistoryPoint[];
  forkDate: string;
}) {
  if (points.length < 2)
    return (
      <EmptyChart message="Collect at least two days of model-level prices to see a trend." />
    );
  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={points}
          margin={{ top: 10, right: 10, left: -18, bottom: 0 }}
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
            domain={["auto", "auto"]}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickFormatter={(n: number) => `$${n.toFixed(2)}`}
          />
          <ChartTooltip
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              color: "var(--popover-foreground)",
            }}
            formatter={(v, name) => [
              money(Number(v), 4),
              name === "active_mean"
                ? "Active order mean"
                : "Single GPU posted median",
            ]}
          />
          <Line
            type="monotone"
            dataKey="active_mean"
            stroke="var(--chart-2)"
            strokeWidth={2.5}
            dot={false}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="ask_median"
            stroke="var(--chart-3)"
            strokeWidth={2}
            dot={false}
            connectNulls
          />
          {forkDate && points.some((point) => point.date === forkDate) && (
            <ReferenceLine
              x={forkDate}
              stroke="var(--chart-4)"
              strokeDasharray="4 4"
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function SaladEarningsChart({ points }: { points: SaladHistoryPoint[] }) {
  if (points.length < 2)
    return <EmptyChart message="Collect at least two daily Salad Network Monitor samples to see a trend." />;
  const byDate = new Map(points.map((point) => [point.date, point]));
  const data: SaladHistoryPoint[] = [];
  for (let day = new Date(`${points[0].date}T00:00:00Z`);
    day <= new Date(`${points[points.length - 1].date}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    data.push(byDate.get(date) ?? { date, captured_at: "", mean: null, top25_mean: null });
  }
  return <div className="h-[260px] w-full">
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 10, right: 10, left: -18, bottom: 0 }}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="4 5" vertical={false} />
        <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(date: string) => date.slice(5)} minTickGap={22} />
        <YAxis domain={["auto", "auto"]} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(n: number) => `$${n.toFixed(2)}`} />
        <ChartTooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 10, color: "var(--popover-foreground)" }} formatter={(value, name) => [money(Number(value), 4), name === "mean" ? "Network average" : "Top 25% average"]} />
        <Line type="monotone" dataKey="mean" stroke="var(--chart-5)" strokeWidth={2.5} dot={false} connectNulls={false} />
        <Line type="monotone" dataKey="top25_mean" stroke="var(--chart-3)" strokeWidth={2} dot={false} connectNulls={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>;
}

function EarningsComparisonChart({
  clore,
  salad,
  nosana,
  days,
  asOf,
  cloreCutoff,
}: {
  clore: ModelHistoryPoint[];
  salad: SaladHistoryPoint[];
  nosana: NosanaHistoryPoint[];
  days: number;
  asOf: number;
  cloreCutoff: CloreCutoff;
}) {
  const cloreGrossKey = cloreCutoff === 25 ? "competitive_gross_per_hour" : cloreCutoff === 33 ? "competitive_33_gross_per_hour" : "competitive_50_gross_per_hour";
  const cloreSamplesKey = cloreCutoff === 25 ? "competitive_samples" : cloreCutoff === 33 ? "competitive_33_samples" : "competitive_50_samples";
  const cloreByDay = new Map(clore.map((point) => [point.date, point]));
  const saladByDay = new Map(salad.map((point) => [point.date, point]));
  const nosanaByDay = new Map(nosana.map((point) => [`${point.date}:${point.tier}`, point]));
  const today = new Date(asOf);
  today.setUTCHours(0, 0, 0, 0);
  const data = Array.from({ length: days }, (_, index) => {
    const day = new Date(today);
    day.setUTCDate(day.getUTCDate() - days + index + 1);
    const date = day.toISOString().slice(0, 10);
    return {
      date,
      clore: afterCloreFee(cloreByDay.get(date)?.[cloreGrossKey]),
      cloreGross: cloreByDay.get(date)?.[cloreGrossKey] ?? null,
      cloreSamples: cloreByDay.get(date)?.[cloreSamplesKey] ?? 0,
      salad: saladByDay.get(date)?.mean ?? null,
      nosanaPremium: nosanaByDay.get(`${date}:PREMIUM`)?.active_host_gross_proxy_per_hour ?? null,
      nosanaCommunity: nosanaByDay.get(`${date}:COMMUNITY`)?.active_host_gross_proxy_per_hour ?? null,
    };
  });
  const mean = (key: "clore" | "cloreGross" | "salad" | "nosanaPremium" | "nosanaCommunity") => {
    const values = data.map((point) => point[key]).filter((value): value is number => value != null);
    return { value: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null, count: values.length };
  };
  const cloreMean = mean("clore");
  const cloreGrossMean = mean("cloreGross");
  const saladMean = mean("salad");
  const nosanaPremiumMean = mean("nosanaPremium");
  const nosanaCommunityMean = mean("nosanaCommunity");
  const cloreSamples = data.reduce((total, point) => total + point.cloreSamples, 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <span className="text-muted-foreground"><span className="text-chart-1">●</span> Clore after assumed 20% fee · lowest {cloreCutoffLabel(cloreCutoff)} <strong className="text-foreground">{money(cloreMean.value, 4)}</strong>/hr <span className="text-xs">(gross {money(cloreGrossMean.value, 4)}/hr)</span> · {cloreSamples} captures across {cloreMean.count}/{days} days</span>
        <span className="text-muted-foreground"><span className="text-chart-5">●</span> Salad network average <strong className="text-foreground">{money(saladMean.value, 4)}</strong>/hr · {saladMean.count}/{days} days</span>
        <span className="text-muted-foreground"><span className="text-chart-2">●</span> Nosana Premium active-host proxy <strong className="text-foreground">{money(nosanaPremiumMean.value, 4)}</strong>/hr · {nosanaPremiumMean.count}/{days} days</span>
        <span className="text-muted-foreground"><span className="text-chart-3">●</span> Nosana Community active-host proxy <strong className="text-foreground">{money(nosanaCommunityMean.value, 4)}</strong>/hr · {nosanaCommunityMean.count}/{days} days</span>
      </div>
      {cloreMean.count + saladMean.count + nosanaPremiumMean.count + nosanaCommunityMean.count === 0 ? (
        <EmptyChart message="The comparison begins as Clore, Salad, and Nosana samples accumulate." />
      ) : (
        <div className="h-[300px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 10, right: 20, left: -12, bottom: 0 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="4 5" vertical={false} />
              <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(date: string) => days > 365 ? date.slice(2, 7) : date.slice(5)} minTickGap={24} />
              <YAxis domain={[0, "auto"]} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(value: number) => `$${value.toFixed(2)}`} />
              <ChartTooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 10, color: "var(--popover-foreground)" }} formatter={(value, name) => [name === "clore" ? `${money(Number(value), 4)} (gross ${money(Number(value) / (1 - CLORE_HOST_FEE_ASSUMPTION), 4)})` : money(Number(value), 4), name === "clore" ? `Clore after assumed 20% fee · lowest ${cloreCutoffLabel(cloreCutoff)}` : name === "salad" ? "Salad network average" : name === "nosanaPremium" ? "Nosana Premium active-host proxy" : "Nosana Community active-host proxy"]} />
              <Line type="monotone" dataKey="clore" stroke="var(--chart-1)" strokeWidth={2.5} dot={days <= 30 ? { r: 3 } : false} connectNulls={false} />
              <Line type="monotone" dataKey="salad" stroke="var(--chart-5)" strokeWidth={2.5} dot={days <= 30 ? { r: 3 } : false} connectNulls={false} />
              <Line type="monotone" dataKey="nosanaPremium" stroke="var(--chart-2)" strokeWidth={2.5} dot={days <= 30 ? { r: 3 } : false} connectNulls={false} />
              <Line type="monotone" dataKey="nosanaCommunity" stroke="var(--chart-3)" strokeWidth={2.5} dot={days <= 30 ? { r: 3 } : false} connectNulls={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

function ForkOccupancyChart({
  points,
  forkDate,
}: {
  points: ModelHistoryPoint[];
  forkDate: string;
}) {
  if (points.length < 2)
    return (
      <EmptyChart message="Collect at least two days of single GPU listings to see a trend." />
    );
  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={points.map((p) => ({
            ...p,
            occupancyPct: p.occupancy == null ? null : p.occupancy * 100,
          }))}
          margin={{ top: 10, right: 10, left: -18, bottom: 0 }}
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
            domain={[0, 100]}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickFormatter={(n: number) => `${n}%`}
          />
          <ChartTooltip
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              color: "var(--popover-foreground)",
            }}
            formatter={(v) => [
              `${Number(v).toFixed(1)}%`,
              "Single GPU snapshot occupancy",
            ]}
          />
          <Line
            type="monotone"
            dataKey="occupancyPct"
            stroke="var(--chart-1)"
            strokeWidth={2.5}
            dot={false}
            connectNulls
          />
          {forkDate && points.some((point) => point.date === forkDate) && (
            <ReferenceLine
              x={forkDate}
              stroke="var(--chart-4)"
              strokeDasharray="4 4"
            />
          )}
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
      className="inline-flex items-center gap-1 text-info underline decoration-info/30 underline-offset-4 hover:text-info"
    >
      {children}
      <ExternalLink className="size-3" />
    </a>
  );
}

function App() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [modelHistory, setModelHistory] = useState<ModelHistoryPoint[]>([]);
  const [saladHistory, setSaladHistory] = useState<SaladHistoryPoint[]>([]);
  const [nosanaHistory, setNosanaHistory] = useState<{ pool: string; period: number; points: NosanaHistoryPoint[] } | null>(null);
  const [nosanaError, setNosanaError] = useState<string | null>(null);
  const [comparisonModelHistory, setComparisonModelHistory] = useState<ModelHistoryPoint[]>([]);
  const [comparisonSaladHistory, setComparisonSaladHistory] = useState<SaladHistoryPoint[]>([]);
  const [comparisonSelection, setComparisonSelection] = useState("7");
  const [cloreCutoff, setCloreCutoff] = useState<CloreCutoff>(25);
  const [selectedModel, setSelectedModel] = useState(
    () => window.localStorage.getItem("rental-signal:model") ?? "RTX 5070 Ti",
  );
  const nosanaPool = nosanaPoolForModel(selectedModel);
  const [forkDate, setForkDate] = useState(
    () => window.localStorage.getItem("rental-signal:fork-date") ?? "",
  );
  const [forkSource, setForkSource] = useState(
    () => window.localStorage.getItem("rental-signal:fork-source") ?? "",
  );
  const [servers, setServers] = useState<Server[]>([]);
  const [serverHistory, setServerHistory] = useState<{ total: number; page: number; page_size: number; servers: ServerEarnings[] } | null>(null);
  const [serverHistorySearch, setServerHistorySearch] = useState("");
  const [serverHistorySort, setServerHistorySort] = useState("gross");
  const [serverHistoryPage, setServerHistoryPage] = useState(1);
  const [serverHistoryLoading, setServerHistoryLoading] = useState(false);
  const [serverHistoryError, setServerHistoryError] = useState<string | null>(null);
  const [expandedServerId, setExpandedServerId] = useState<number | null>(null);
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
  const comparisonDays = comparisonSelection === "all" && summary?.study_started_at && checkedAt
    ? Math.max(1, Math.floor((checkedAt - Date.parse(summary.study_started_at.slice(0, 10))) / 86400_000) + 1)
    : Number(comparisonSelection === "all" ? "30" : comparisonSelection);

  const load = useCallback(async () => {
    try {
      const [s, mh, sh, m, p] = await Promise.all([
        api.summary(),
        api.modelHistory(Math.max(period, comparisonDays, 30), selectedModel),
        api.saladHistory(Math.max(period, comparisonDays, 30), selectedModel),
        api.servers(),
        api.prl(),
      ]);
      setSummary(s);
      const periodCutoff = new Date(Date.now() - period * 86400_000).toISOString().slice(0, 10);
      setModelHistory(mh.points.filter((point) => point.date >= periodCutoff));
      setSaladHistory(sh.points.filter((point) => point.date >= periodCutoff));
      setComparisonModelHistory(mh.points);
      setComparisonSaladHistory(sh.points);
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
  }, [period, selectedModel, comparisonDays]);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 60_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  useEffect(() => {
    if (!nosanaPool) return;
    let active = true;
    const loadNosana = async () => {
      try {
        const result = await api.nosanaHistory(Math.max(period, comparisonDays, 30), nosanaPool);
        if (active) {
          setNosanaHistory({ pool: nosanaPool, period, points: result.points });
          setNosanaError(null);
        }
      } catch (reason) {
        if (active) setNosanaError(reason instanceof Error ? reason.message : "Nosana history could not be loaded");
      }
    };
    void loadNosana();
    const timer = window.setInterval(() => void loadNosana(), 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [period, comparisonDays, nosanaPool]);

  useEffect(() => {
    if (!CLOUD_MODE || view !== "listings") return;
    let active = true;
    const timer = window.setTimeout(() => {
      setServerHistoryLoading(true);
      void api.serverHistory(serverHistorySearch, serverHistorySort, serverHistoryPage)
        .then((result) => {
          if (!active) return;
          setServerHistory(result);
          setServerHistoryError(null);
        })
        .catch((reason) => {
          if (active) setServerHistoryError(reason instanceof Error ? reason.message : "Could not load server history");
        })
        .finally(() => { if (active) setServerHistoryLoading(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [view, serverHistorySearch, serverHistorySort, serverHistoryPage, checkedAt]);

  useEffect(() => {
    window.localStorage.setItem("rental-signal:fork-date", forkDate);
    window.localStorage.setItem("rental-signal:fork-source", forkSource);
  }, [forkDate, forkSource]);

  useEffect(() => {
    window.localStorage.setItem("rental-signal:model", selectedModel);
  }, [selectedModel]);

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
      await api.addPrl(
        {
          usd_per_gpu_day: Number(prlValue),
          source: prlSource.trim(),
          note: prlNote.trim(),
        },
        CLOUD_MODE ? adminToken.trim() : undefined,
      );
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

  const latest = summary?.latest;
  const comparisonNosanaHistory = nosanaHistory?.pool === nosanaPool ? nosanaHistory.points : [];
  const nosanaPeriodCutoff = checkedAt ? new Date(checkedAt - period * 86400_000).toISOString().slice(0, 10) : "";
  const visibleNosanaHistory = comparisonNosanaHistory.filter((point) => point.date >= nosanaPeriodCutoff);
  const modelOptions = Object.keys(latest?.model_stats ?? {}).filter(
    (model) => /^RTX [3-9]0(?:50|60|70|80|90)(?: Ti(?: SUPER)?| SUPER| D(?: v2)?)?$/.test(model),
  );
  const modelStats = latest?.model_stats?.[selectedModel];
  const selectedServers = servers.filter(
    (server) => (server.model ?? "RTX 5070 Ti") === selectedModel,
  );
  const pricedSingle = selectedServers.filter(
    (server) => server.gpu_count === 1 && server.posted_usd_per_gpu_hour != null,
  );
  const medianAsk = median(pricedSingle.map((server) => server.posted_usd_per_gpu_hour!));
  const belowMedian = serverCohort(pricedSingle.filter(
    (server) => medianAsk != null && server.posted_usd_per_gpu_hour! <= medianAsk,
  ));
  const aboveMedian = serverCohort(pricedSingle.filter(
    (server) => medianAsk != null && server.posted_usd_per_gpu_hour! > medianAsk,
  ));
  const singleCohort = serverCohort(selectedServers.filter((server) => server.gpu_count === 1));
  const selectedSalad = summary?.salad_monitor?.by_model?.[selectedModel];

  const visibleServers = (() => {
    const rows = selectedServers.filter((s) => s.posted_usd_per_gpu_hour != null);
    if (listingFilter === "single-budget")
      return rows.filter(
        (s) => s.gpu_count === 1 && medianAsk != null && s.posted_usd_per_gpu_hour! <= medianAsk,
      );
    if (listingFilter === "single-all")
      return rows.filter((s) => s.gpu_count === 1);
    return rows;
  })();

  const pcieGroups = (() => {
    const groups = new Map<
      number,
      { count: number; rented: number; asks: number[] }
    >();
    for (const server of selectedServers) {
      if (server.gpu_count !== 1 || server.pcie_width == null) continue;
      const group = groups.get(server.pcie_width) ?? {
        count: 0,
        rented: 0,
        asks: [],
      };
      group.count += 1;
      group.rented += Number(server.free_gpus === 0);
      if (server.posted_usd_per_gpu_hour != null)
        group.asks.push(server.posted_usd_per_gpu_hour);
      groups.set(server.pcie_width, group);
    }
    return [...groups]
      .sort(([a], [b]) => b - a)
      .map(([width, group]) => {
        const asks = group.asks.sort((a, b) => a - b);
        const middle = Math.floor(asks.length / 2);
        return {
          width,
          count: group.count,
          rented: group.rented,
          medianAsk: asks.length
            ? (asks[middle] + asks[Math.floor((asks.length - 1) / 2)]) / 2
            : null,
        };
      });
  })();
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
    const mean = (
      rows: ModelHistoryPoint[],
      key: "active_mean" | "ask_median" | "occupancy",
    ) => {
      const values = rows
        .map((p) => p[key])
        .filter((value): value is number => value != null);
      return values.length
        ? values.reduce((a, b) => a + b, 0) / values.length
        : null;
    };
    return {
      before: {
        days: before.length,
        active: mean(before, "active_mean"),
        ask: mean(before, "ask_median"),
        occupancy: mean(before, "occupancy"),
      },
      after: {
        days: after.length,
        active: mean(after, "active_mean"),
        ask: mean(after, "ask_median"),
        occupancy: mean(after, "occupancy"),
      },
    };
  }, [forkDate, modelHistory]);
  const captureAgeMs = latest
    ? checkedAt - new Date(latest.captured_at).getTime()
    : Infinity;
  const healthy =
    summary?.last_run?.success === 1 && captureAgeMs < 90 * 60_000 && !error;

  return (
    <SidebarProvider>
      <Sidebar variant="inset" collapsible="icon">
        <SidebarHeader className="px-3 py-4">
          <Brand />
        </SidebarHeader>
        <SidebarSeparator />
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Workspace</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {(
                  [
                    ["overview", Activity, "Overview"],
                    ["listings", HardDrive, "Clore"],
                    ["salad", TrendingUp, "Salad"],
                    ["nosana", Network, "Nosana"],
                    ["fork", TrendingUp, "Fork study"],
                    ["method", Info, "Methodology"],
                  ] as const
                ).map(([key, Icon, label]) => (
                  <NavigationButton
                    key={key}
                    view={key}
                    activeView={view}
                    label={label}
                    icon={Icon}
                    onSelect={setView}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarGroup className="group-data-[collapsible=icon]:hidden">
            <SidebarGroupLabel>Data sources</SidebarGroupLabel>
            <SidebarGroupContent className="space-y-3 px-2 py-1 text-xs text-muted-foreground">
              <div className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-success" />
                Clore marketplace
              </div>
              <div className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-warning" />
                Clore active orders
              </div>
              <div className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-purple" />
                Salad Network Monitor
              </div>
              <div className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-info" />
                Nosana markets
              </div>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="group-data-[collapsible=icon]:hidden">
          <div className="rounded-lg border border-sidebar-border bg-card p-3">
            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
              <Database className="size-3.5 text-info" />{" "}
              {CLOUD_MODE ? "Cloud archive" : "Local archive"}
            </div>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              {CLOUD_MODE
                ? "The cloud collector targets half-hour Clore and Nosana slots and daily Salad samples. D1 keeps 90 days of snapshots and daily trends from the study's start."
                : "Snapshots are stored in SQLite on this computer. Keep the collector running or install the scheduled task."}
            </p>
          </div>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <SidebarInset className="min-w-0 border-x border-b border-border">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background/90 px-4 py-3 backdrop-blur md:px-8">
          <div className="flex items-center gap-2 text-sm">
            <SidebarTrigger />
            <span className="text-muted-foreground">Research</span>
            <span className="text-muted-foreground">/</span>
            <span className="font-medium text-foreground">
              {view === "nosana" ? "Nosana markets" : view === "listings" ? "Clore marketplace" : view === "salad" ? "Salad Network Monitor" : `${selectedModel} monitor`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Badge
              variant="outline"
              className={`gap-1.5 border-border px-2.5 py-1 text-xs ${healthy ? "text-success" : "text-warning"}`}
            >
              <span
                className={`size-1.5 rounded-full ${healthy ? "bg-success" : "bg-warning"}`}
              />
              {healthy ? "Last capture succeeded" : summary?.last_run?.success === 1 && captureAgeMs >= 90 * 60_000 ? "Capture overdue" : "Collector status unknown"}
            </Badge>
            <span className="hidden text-xs text-muted-foreground sm:inline">
              Last capture: {localTime(latest?.captured_at)}
            </span>
            <ModeToggle />
          </div>
        </header>

        <div className="mx-auto w-full min-w-0 max-w-[1400px] space-y-7 px-5 py-7 md:px-8 md:py-9">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div>
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-[.16em] text-info uppercase">
                <span className="size-1.5 rounded-full bg-info" /> Market
                intelligence
              </div>
              <h1 className="text-3xl font-semibold tracking-tight text-foreground md:text-[38px]">
                {view === "nosana" ? "Nosana GPU market monitor" : view === "listings" ? "Clore GPU marketplace" : view === "salad" ? "Salad Network Monitor" : "Desktop RTX market monitor"}
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                {view === "nosana" ? "Track Premium and Community market prices, running hosts, and queued demand over time. These are market observations, not host payouts." : view === "listings" ? "Inspect Clore listings, sampled occupancy, posted prices, and host specifications for the selected GPU." : view === "salad" ? "Follow Salad’s published Network Monitor readings and daily samples for the selected GPU." : "Track selected-model occupancy, active rental prices, and Salad earnings over time. Numbers are observations, not guaranteed host returns."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                className="border-border bg-secondary text-foreground hover:bg-accent"
                onClick={() => void load()}
              >
                <RefreshCw className="size-4" /> Refresh
              </Button>
              {!CLOUD_MODE && (
                <Button
                  className="bg-primary font-semibold text-primary-foreground hover:bg-primary/85"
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

          {view !== "nosana" && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3">
            <Label htmlFor="market-model" className="text-sm font-medium text-foreground">GPU model</Label>
            <Select
              value={selectedModel}
              onValueChange={(value) => { if (value) setSelectedModel(value); }}
            >
              <SelectTrigger id="market-model" className="min-w-44 bg-background text-foreground">
                <SelectValue placeholder="Select GPU model" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {!modelOptions.includes(selectedModel) && <SelectItem value={selectedModel}>{selectedModel}</SelectItem>}
                {modelOptions.map((model) => <SelectItem key={model} value={model}>{model}</SelectItem>)}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">
              {modelOptions.length} eligible models in the latest Clore snapshot · desktop GeForce RTX 30 series and newer
              {CLOUD_MODE && summary?.study_started_at && ` · Common baseline ${localTime(summary.study_started_at)}`}
            </span>
          </div>}

          {error && (
            <Alert className="border-warning/30 bg-warning/10 text-warning">
              <CircleAlert className="size-4" />
              <AlertTitle>Data connection issue</AlertTitle>
              <AlertDescription>
                {error}
                {!CLOUD_MODE && (
                  <>
                    . Start the Python backend with{" "}
                    <code className="rounded bg-muted px-1">
                      python backend/monitor.py serve
                    </code>
                  </>
                )}
                .
              </AlertDescription>
            </Alert>
          )}

          {view === "overview" && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {loading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-36 bg-muted" />
              ))
            ) : (
              <>
                <StatCard
                  icon={Activity}
                  label="At/below median ask occupancy"
                  value={percent(medianAsk == null ? null : belowMedian.snapshot_occupancy)}
                  detail={
                    medianAsk != null
                      ? `${belowMedian.rented_gpus} of ${belowMedian.gpus} GPUs rented · median ${money(medianAsk, 4)}/hr`
                      : "Awaiting first snapshot"
                  }
                  accent="bg-success/10 text-success"
                />
                <StatCard
                  icon={HardDrive}
                  label="All single GPU occupancy"
                  value={percent(singleCohort.snapshot_occupancy)}
                  detail={
                    selectedServers.length
                      ? `${singleCohort.rented_gpus} of ${singleCohort.gpus} GPUs rented at this instant`
                      : "Awaiting first snapshot"
                  }
                  accent="bg-info/10 text-info"
                />
                <StatCard
                  icon={Coins}
                  label="Clore active order price"
                  value={money(modelStats?.active_mean, 4)}
                  detail={`${modelStats?.active_orders ?? "—"} active on-demand orders · USD / GPU-hour`}
                  accent="bg-warning/10 text-warning"
                />
                <StatCard
                  icon={TrendingUp}
                  label="Salad sampled average earnings"
                  value={money(selectedSalad?.mean, 4)}
                  detail={
                    selectedSalad && summary?.salad_monitor
                      ? `Daily Network Monitor sample · ${localTime(summary.salad_monitor.captured_at)} · USD/hr${selectedSalad.variant_names.length ? " · includes variants" : ""}`
                      : "No daily Network Monitor sample for this model"
                  }
                  accent="bg-purple/10 text-purple"
                />
              </>
            )}
          </div>}

          <Tabs
            value={view}
            onValueChange={(value) => setView(value as View)}
            className="w-full min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
              <div className="max-w-full overflow-x-auto">
                <TabsList className="w-max bg-popover p-1">
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="listings">Clore</TabsTrigger>
                  <TabsTrigger value="salad">Salad</TabsTrigger>
                  <TabsTrigger value="nosana">Nosana</TabsTrigger>
                  <TabsTrigger value="fork">Fork study</TabsTrigger>
                  <TabsTrigger value="method">Methodology</TabsTrigger>
                </TabsList>
              </div>
              {(view === "overview" || view === "listings" || view === "fork") && <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Clock3 className="size-3.5" /> {summary?.snapshot_count ?? 0}{" "}
                Clore snapshots saved
              </div>}
            </div>

            <TabsContent value="nosana"><NosanaView /></TabsContent>

            <TabsContent value="overview" className="space-y-5 pt-5">
              <div className="grid gap-5 xl:grid-cols-[1.25fr_.75fr]">
                <Card className="border-border bg-card shadow-none">
                  <CardHeader className="gap-1">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <CardTitle className="text-base text-foreground">
                          Occupancy by price
                        </CardTitle>
                        <CardDescription className="mt-1 text-xs text-muted-foreground">
                          Single GPU servers · current snapshot
                        </CardDescription>
                      </div>
                      <Badge
                        variant="outline"
                        className="border-success/20 text-success"
                      >
                        Live market
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-7 pt-2">
                    <CohortBar
                      title="At or below median ask"
                      subtitle={medianAsk == null ? "No priced single GPU listings" : `Posted at ${money(medianAsk, 4)}/GPU-hour or less`}
                      cohort={medianAsk == null ? undefined : belowMedian}
                      color="bg-success"
                    />
                    <CohortBar
                      title="Higher priced listings"
                      subtitle={medianAsk == null ? "No priced single GPU listings" : `Posted above ${money(medianAsk, 4)}/GPU-hour`}
                      cohort={medianAsk == null ? undefined : aboveMedian}
                      color="bg-muted-foreground"
                    />
                    <div className="rounded-lg border border-border bg-muted px-3 py-2.5 text-xs leading-5 text-muted-foreground">
                      <Info className="mr-1.5 inline size-3.5 align-text-bottom text-info" />{" "}
                      This is the share rented at one instant. It becomes a
                      time-sampled occupancy series as snapshots accumulate.
                    </div>
                  </CardContent>
                </Card>
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">
                      Collection status
                    </CardTitle>
                    <CardDescription className="text-xs text-muted-foreground">
                      {CLOUD_MODE ? "Cloud database" : "Local database"} and
                      source freshness
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4 text-sm">
                    <div className="flex justify-between gap-3 border-b border-border pb-3">
                      <span className="text-muted-foreground">
                        Latest Clore capture
                      </span>
                      <span className="text-right text-foreground">
                        {localTime(latest?.captured_at)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3 border-b border-border pb-3">
                      <span className="text-muted-foreground">
                        Active order source
                      </span>
                      <span className="text-right text-foreground">
                        {localTime(latest?.active_prices?.source_updated_at)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3 border-b border-border pb-3">
                      <span className="text-muted-foreground">
                        Salad daily sample
                      </span>
                      <span className="text-right text-foreground">
                        {localTime(summary?.salad_monitor?.captured_at)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">
                        Saved Clore snapshots
                      </span>
                      <span className="font-medium text-foreground tabular-nums">
                        {summary?.snapshot_count ?? 0}
                      </span>
                    </div>
                    {CLOUD_MODE && (
                      <div className="flex justify-between gap-3">
                        <span className="text-muted-foreground">
                          Missing scheduled slots (7d)
                        </span>
                        <span
                          className={`font-medium tabular-nums ${(summary?.missing_slots_7d ?? 0) > 0 ? "text-warning" : "text-success"}`}
                        >
                          {summary?.missing_slots_7d ?? 0}
                        </span>
                      </div>
                    )}
                    {summary?.last_run?.errors && (
                      <p className="rounded-lg bg-warning/10 p-2 text-xs text-warning">
                        {summary.last_run.errors}
                      </p>
                    )}
                  </CardContent>
                </Card>
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">
                    Time series
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Clore and Nosana charts show daily means of saved captures. Salad uses one sample per UTC day; missing days remain gaps.
                  </p>
                </div>
                <div className="flex rounded-lg border border-border bg-muted p-1">
                  {[7, 30, 90, 365, 1825].map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setPeriod(days)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium ${period === days ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {days === 1825 ? "5y" : days === 365 ? "1y" : `${days}d`}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid gap-5 xl:grid-cols-3">
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">
                      Sampled single GPU occupancy
                    </CardTitle>
                    <CardDescription className="flex items-center gap-4 text-xs">
                      <span className="flex items-center gap-1.5 text-success">
                        <span className="size-2 rounded-full bg-success" /> At/below each snapshot’s median
                      </span>
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <span className="size-2 rounded-full bg-muted-foreground" /> Above median
                      </span>
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <MedianOccupancyChart points={modelHistory} />
                  </CardContent>
                </Card>
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">Clore prices · {selectedModel}</CardTitle>
                    <CardDescription className="text-xs text-muted-foreground">
                      Active-order mean and median single GPU posted ask · USD/GPU-hour
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ForkPriceChart points={modelHistory} forkDate="" />
                  </CardContent>
                </Card>
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">Salad Network Monitor · {selectedModel}</CardTitle>
                    <CardDescription className="text-xs text-muted-foreground">
                      Daily sampled network and top 25% average · USD/hour{selectedSalad?.variant_names.length ? " · includes variants" : ""}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <SaladEarningsChart points={saladHistory} />
                  </CardContent>
                </Card>
              </div>
              {nosanaPool ? (
                <div className="space-y-3">
                  <div className="grid gap-5 lg:grid-cols-2">
                    <Card className="border-border bg-card shadow-none">
                      <CardHeader>
                        <CardTitle className="text-base text-foreground">Nosana working share · NVIDIA {nosanaPool.replace("nvidia-", "")}</CardTitle>
                        <CardDescription className="text-xs text-muted-foreground">Premium and Community · running ÷ active hosts · daily mean</CardDescription>
                      </CardHeader>
                      <CardContent><NosanaHistoryChart points={visibleNosanaHistory} measure="working_share" /></CardContent>
                    </Card>
                    <Card className="border-border bg-card shadow-none">
                      <CardHeader>
                        <CardTitle className="text-base text-foreground">Nosana host reward · NVIDIA {nosanaPool.replace("nvidia-", "")}</CardTitle>
                        <CardDescription className="text-xs text-muted-foreground">Premium and Community · USD per running hour · daily mean</CardDescription>
                      </CardHeader>
                      <CardContent><NosanaHistoryChart points={visibleNosanaHistory} measure="host_reward_usd_per_hour" /></CardContent>
                    </Card>
                  </div>
                  {nosanaError && <p className="text-xs text-warning">Nosana history: {nosanaError}</p>}
                  <p className="text-xs leading-5 text-muted-foreground">
                    Nosana groups {selectedModel} under its NVIDIA {nosanaPool.replace("nvidia-", "")} pool. Working share covers active hosts at sampled instants, not a particular host’s paid-hour utilization. Published reward applies only while running; see the Nosana tab for market prices, fees, queued jobs, and details.
                  </p>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No verified Nosana pool mapping for {selectedModel}. Choose a base RTX model or RTX 5070 Ti to compare Nosana here.</p>
              )}
              <Card className="border-border bg-card shadow-none">
                <CardHeader className="gap-3 sm:flex sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <CardTitle className="text-base text-foreground">Estimated earnings comparison · {selectedModel}</CardTitle>
                    <CardDescription className="text-xs text-muted-foreground">
                      USD per GPU-hour · Clore after assumed 20% host fee · before power and hardware costs
                    </CardDescription>
                  </div>
                  <Tabs value={comparisonSelection} onValueChange={setComparisonSelection} className="w-fit shrink-0">
                    <TabsList className="bg-popover p-1" aria-label="Earnings comparison period">
                      {(["3", "7", "30", "90", "365", "all"] as const).map((range) => (
                        <TabsTrigger key={range} value={range}>{range === "all" ? "All" : range === "365" ? "1y" : `${range}d`}</TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="text-muted-foreground">Clore price cohort</span>
                    <Tabs value={String(cloreCutoff)} onValueChange={(value) => setCloreCutoff(Number(value) as CloreCutoff)} className="w-fit">
                      <TabsList className="bg-muted p-1" aria-label="Clore lowest-price cohort">
                        {([25, 33, 50] as const).map((cutoff) => (
                          <TabsTrigger key={cutoff} value={String(cutoff)}>Lowest {cloreCutoffLabel(cutoff)}</TabsTrigger>
                        ))}
                      </TabsList>
                    </Tabs>
                  </div>
                  <EarningsComparisonChart clore={comparisonModelHistory} salad={comparisonSaladHistory} nosana={comparisonNosanaHistory} days={comparisonDays} asOf={checkedAt} cloreCutoff={cloreCutoff} />
                  <p className="text-xs leading-5 text-muted-foreground">
                    Clore starts with a posted-price estimate for the selected lowest-price cohort of single GPU listings, then applies an assumed 20% host fee for this chart; gross remains in the legend and tooltip. The 33.3% and 50% histories begin with the updated collector. Salad is a daily Network Monitor sample across Chefs, with an unpublished exact idle-hour denominator. Nosana is the published hourly host reward after its network fee × running / (running + queued hosts), averaged by UTC day for Premium and Community separately. That denominator excludes offline or unlisted hosts and can overstate a new host’s paid hours. These lines use different populations and are estimates, not your actual payout; today’s points are provisional. See Methodology for the calculations.
                  </p>
                </CardContent>
              </Card>
              <div className="grid gap-5 lg:grid-cols-3">
                <Card className="border-border bg-card shadow-none lg:col-span-2">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">
                      What this can tell us
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-4 text-sm text-muted-foreground sm:grid-cols-2">
                    <div className="rounded-lg bg-muted p-4">
                      <div className="mb-2 flex items-center gap-2 font-medium text-success">
                        <Wifi className="size-4" /> Market clearing
                      </div>
                      Watch whether listings below each snapshot’s median ask stay occupied as prices
                      and supply change.
                    </div>
                    <div className="rounded-lg bg-muted p-4">
                      <div className="mb-2 flex items-center gap-2 font-medium text-warning">
                        <CircleAlert className="size-4" /> Missing
                        counterfactual
                      </div>
                      These feeds do not identify AI versus PRL mining
                      workloads. Compare with mining economics, and validate
                      with a host pilot.
                    </div>
                  </CardContent>
                </Card>
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">
                      Export observations
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {CLOUD_MODE
                        ? "Latest Clore server rows"
                        : "Every recorded Clore server row"}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <a href="/api/export.csv" download>
                      <Button
                        variant="outline"
                        className="w-full border-border bg-muted text-foreground"
                      >
                        <ArrowDownToLine className="size-4" /> Download CSV
                      </Button>
                    </a>
                    <p className="mt-3 text-xs leading-5 text-muted-foreground">
                      Includes capture time, server ID, GPU count, free GPUs,
                      price, RAM, reliability, network speed, and country.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            <TabsContent value="listings" className="min-w-0 space-y-5 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">Clore trends · {selectedModel}</h2>
                  <p className="text-xs text-muted-foreground">Daily means of saved marketplace snapshots; missing days remain gaps.</p>
                </div>
                <Tabs value={String(period)} onValueChange={(value) => setPeriod(Number(value))} className="w-fit">
                  <TabsList className="bg-popover p-1" aria-label="Clore history period">
                    {[7, 30, 90, 365, 1825].map((days) => <TabsTrigger key={days} value={String(days)}>{days === 1825 ? "5y" : days === 365 ? "1y" : `${days}d`}</TabsTrigger>)}
                  </TabsList>
                </Tabs>
              </div>
              <div className="grid gap-5 lg:grid-cols-2">
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">Sampled single GPU occupancy</CardTitle>
                    <CardDescription className="text-xs text-muted-foreground">Listed GPUs rented at sampled instants · median price cohorts</CardDescription>
                  </CardHeader>
                  <CardContent><MedianOccupancyChart points={modelHistory} /></CardContent>
                </Card>
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">Active order and posted prices</CardTitle>
                    <CardDescription className="text-xs text-muted-foreground">USD per GPU-hour · active-order mean and single GPU median ask</CardDescription>
                  </CardHeader>
                  <CardContent><ForkPriceChart points={modelHistory} forkDate="" /></CardContent>
                </Card>
              </div>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">
                    Marketplace listings · {selectedModel}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Latest pure desktop {selectedModel} servers · sorted by posted
                    price
                  </p>
                </div>
                <div className="flex flex-wrap gap-1 rounded-lg border border-border bg-muted p-1">
                  {(
                    [
                      ["single-budget", `Single ≤ median (${money(medianAsk, 4)})`],
                      ["single-all", "All single GPU"],
                      ["all", "All servers"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setListingFilter(key)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium ${listingFilter === key ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <Card className="min-w-0 overflow-hidden border-border bg-card py-0 shadow-none">
                <CardContent className="p-0">
                  <div className="max-h-[640px] min-w-0 overflow-auto">
                    <Table>
                      <TableHeader className="sticky top-0 z-10 bg-muted">
                        <TableRow className="border-border hover:bg-transparent">
                          <TableHead className="pl-5 text-muted-foreground">
                            Server
                          </TableHead>
                          <TableHead className="text-muted-foreground">
                            GPU
                          </TableHead>
                          <TableHead className="text-muted-foreground">
                            Ask / GPU-hr
                          </TableHead>
                          <TableHead className="text-muted-foreground">
                            Status
                          </TableHead>
                          <TableHead className="whitespace-nowrap text-muted-foreground">
                            Est. after 20% fee / priced hr
                          </TableHead>
                          <TableHead className="text-muted-foreground">
                            RAM
                          </TableHead>
                          <TableHead className="whitespace-nowrap text-muted-foreground">
                            PCIe link
                          </TableHead>
                          <TableHead className="text-muted-foreground">
                            Reliability
                          </TableHead>
                          <TableHead className="text-muted-foreground">
                            Network up / down
                          </TableHead>
                          <TableHead className="text-muted-foreground">
                            Region
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visibleServers.map((server) => (
                          <TableRow
                            key={server.server_id}
                            className="border-border hover:bg-accent"
                          >
                            <TableCell className="pl-5 font-mono text-xs text-foreground">
                              #{server.server_id}
                            </TableCell>
                            <TableCell className="text-foreground">
                              {server.gpu_count}× {server.model ?? "5070 Ti"}
                            </TableCell>
                            <TableCell className="font-semibold text-foreground tabular-nums">
                              {money(server.posted_usd_per_gpu_hour, 4)}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant="outline"
                                className={
                                  server.free_gpus === 0
                                    ? "border-success/25 bg-success/10 text-success"
                                    : "border-muted-foreground/30 text-muted-foreground"
                                }
                              >
                                {server.free_gpus === 0
                                  ? "Fully rented"
                                  : `${server.free_gpus} free`}
                              </Badge>
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-foreground tabular-nums">
                              {server.earnings && server.earnings.priced_samples > 0 ? (
                                <div>
                                  <span className="font-semibold">
                                    {money(afterCloreFee(server.earnings.average_gross_per_listed_hour), 4)}
                                  </span>
                                  <span className="block text-xs text-muted-foreground">
                                    Gross {money(server.earnings.average_gross_per_listed_hour, 4)}/hr · ~{money(afterCloreFee(server.earnings.estimated_gross_usd), 2)} after fee total
                                  </span>
                                  <span className="block text-xs text-muted-foreground">
                                    Gross total ~{money(server.earnings.estimated_gross_usd, 2)} since {server.earnings.first_seen.slice(0, 10)} · {server.earnings.configurations.length} config{server.earnings.configurations.length === 1 ? "" : "s"}
                                  </span>
                                </div>
                              ) : CLOUD_MODE ? "Collecting" : "Cloud only"}
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {server.ram_gb ?? "—"} GB
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-muted-foreground">
                              {server.pcie_rev != null &&
                              server.pcie_width != null
                                ? `Gen ${server.pcie_rev} x${server.pcie_width}`
                                : "—"}
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {server.reliability == null
                                ? "—"
                                : `${(server.reliability * 100).toFixed(1)}%`}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-muted-foreground">
                              {server.net_up_mbps == null
                                ? "-"
                                : server.net_up_mbps.toFixed(0)}{" "}
                              /{" "}
                              {server.net_down_mbps == null
                                ? "-"
                                : server.net_down_mbps.toFixed(0)}{" "}
                              Mbps
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {server.country ?? "-"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  {visibleServers.length === 0 && (
                    <div className="p-10 text-center text-sm text-muted-foreground">
                      No matching listings in the latest snapshot.
                    </div>
                  )}
                </CardContent>
              </Card>
              <p className="text-xs leading-5 text-muted-foreground">
                Server estimates begin when half-hour tracking is enabled. Each priced, listed sample contributes its posted ask × rented GPUs × 0.5 hours; available GPUs contribute zero. The hourly figure divides the accumulated estimate by priced, listed sample hours. Displayed after-fee values assume a 20% Clore host fee, with gross values retained below them. Actual fees depend on payment method and host settings. Missing or unlisted intervals are unknown, not zero. These are estimates before power, not verified payouts or mining income.
              </p>
              <Card className="min-w-0 border-border bg-card shadow-none">
                <CardHeader className="gap-3 sm:flex sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <CardTitle className="text-base text-foreground">All tracked Clore servers</CardTitle>
                    <CardDescription className="mt-1 text-xs text-muted-foreground">
                      Cumulative estimates from the new collector onward, including servers absent from the latest marketplace capture. After-fee figures assume a 20% Clore host fee.
                    </CardDescription>
                  </div>
                  {CLOUD_MODE && <span className="text-xs text-muted-foreground">{serverHistoryLoading ? "Searching…" : `${serverHistory?.total ?? 0} matching servers`}</span>}
                </CardHeader>
                <CardContent className="space-y-4">
                  {CLOUD_MODE ? <>
                    <div className="flex flex-wrap gap-3">
                      <Input
                        aria-label="Search historical server ID or GPU model"
                        placeholder="Search server ID or GPU model"
                        value={serverHistorySearch}
                        onChange={(event) => { setServerHistorySearch(event.target.value); setServerHistoryPage(1); setServerHistory(null); setServerHistoryLoading(true); }}
                        className="max-w-xs bg-background"
                      />
                      <Select value={serverHistorySort} onValueChange={(value) => { if (value) { setServerHistorySort(value); setServerHistoryPage(1); setServerHistory(null); setServerHistoryLoading(true); } }}>
                        <SelectTrigger aria-label="Sort historical servers" className="min-w-48 bg-background text-foreground">
                          <SelectValue placeholder="Sort servers" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="gross">Est. after-fee total · highest</SelectItem>
                          <SelectItem value="rate">Est. after-fee hourly · highest</SelectItem>
                          <SelectItem value="rented">Sampled rented share · highest</SelectItem>
                          <SelectItem value="samples">Observed listed hours · most</SelectItem>
                          <SelectItem value="recent">Last seen · newest</SelectItem>
                          <SelectItem value="oldest">First seen · oldest</SelectItem>
                          <SelectItem value="id">Server ID · ascending</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {serverHistoryError && <p className="text-sm text-warning">{serverHistoryError}</p>}
                    <div className="max-h-[640px] overflow-auto rounded-lg border border-border">
                      <Table>
                        <TableHeader className="sticky top-0 z-10 bg-muted">
                          <TableRow>
                            <TableHead>Server</TableHead>
                            <TableHead>Last GPU setup</TableHead>
                            <TableHead>Latest capture</TableHead>
                            <TableHead className="text-right">Est. after 20% fee total</TableHead>
                            <TableHead className="text-right">After fee / listed hr</TableHead>
                            <TableHead className="text-right">Rented samples</TableHead>
                            <TableHead>Last seen</TableHead>
                            <TableHead>Configurations</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(serverHistory?.servers ?? []).map((server) => <Fragment key={server.server_id}>
                            <TableRow>
                              <TableCell className="font-mono text-xs text-foreground">#{server.server_id}</TableCell>
                              <TableCell className="whitespace-nowrap">{server.latest_gpu_count}× {server.latest_model}</TableCell>
                              <TableCell className="whitespace-nowrap text-xs">
                                {server.currently_listed
                                  ? <span className="text-success">Listed</span>
                                  : <span className="text-muted-foreground">Absent</span>}
                              </TableCell>
                              <TableCell className="text-right font-medium tabular-nums">
                                {money(afterCloreFee(server.estimated_gross_usd), 2)}
                                <span className="block text-xs font-normal text-muted-foreground">Gross {money(server.estimated_gross_usd, 2)}</span>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {money(afterCloreFee(server.average_gross_per_listed_hour), 4)}
                                <span className="block text-xs text-muted-foreground">Gross {money(server.average_gross_per_listed_hour, 4)}</span>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">{server.rented_samples}/{server.listed_samples} · {percent(server.sampled_rented_share)}</TableCell>
                              <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{server.last_seen.slice(0, 10)}</TableCell>
                              <TableCell>
                                <button type="button" aria-expanded={expandedServerId === server.server_id} className="text-xs text-info hover:underline" onClick={() => setExpandedServerId(expandedServerId === server.server_id ? null : server.server_id)}>
                                  {server.configurations.length} · {expandedServerId === server.server_id ? "Hide" : "View"}
                                </button>
                              </TableCell>
                            </TableRow>
                            {expandedServerId === server.server_id && <TableRow>
                              <TableCell colSpan={8} className="bg-muted/40">
                                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                                  {server.configurations.map((config) => <div key={`${config.model}:${config.gpu_count}`} className="rounded-lg border border-border bg-card p-3 text-xs leading-5">
                                    <strong className="text-foreground">{config.gpu_count}× {config.model}</strong>
                                    <div className="text-muted-foreground">{config.first_seen.slice(0, 10)} to {config.last_seen.slice(0, 10)}</div>
                                    <div>After 20% fee {money(afterCloreFee(config.estimated_gross_usd), 2)} · {money(afterCloreFee(config.average_gross_per_listed_hour), 4)}/listed hr</div>
                                    <div className="text-muted-foreground">Gross {money(config.estimated_gross_usd, 2)} · {money(config.average_gross_per_listed_hour, 4)}/listed hr</div>
                                    <div className="text-muted-foreground">{config.rented_samples}/{config.listed_samples} rented samples · {config.priced_samples} priced samples</div>
                                  </div>)}
                                </div>
                              </TableCell>
                            </TableRow>}
                          </Fragment>)}
                        </TableBody>
                      </Table>
                      {!serverHistoryLoading && !serverHistory?.servers.length && <p className="p-6 text-sm text-muted-foreground">No tracked servers match this search yet.</p>}
                    </div>
                    <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                      <span>{serverHistoryLoading ? "Loading…" : serverHistory ? `Page ${serverHistory.page} of ${Math.max(1, Math.ceil(serverHistory.total / serverHistory.page_size))}` : "Awaiting first capture"}</span>
                      <div className="flex gap-2">
                        <Button variant="outline" size="sm" disabled={serverHistoryPage <= 1 || serverHistoryLoading} onClick={() => { setServerHistoryPage((page) => page - 1); setServerHistory(null); setServerHistoryLoading(true); setExpandedServerId(null); }}>Previous</Button>
                        <Button variant="outline" size="sm" disabled={!serverHistory || serverHistoryPage * serverHistory.page_size >= serverHistory.total || serverHistoryLoading} onClick={() => { setServerHistoryPage((page) => page + 1); setServerHistory(null); setServerHistoryLoading(true); setExpandedServerId(null); }}>Next</Button>
                      </div>
                    </div>
                  </> : <p className="text-sm text-muted-foreground">The cloud server history starts when the new collector is deployed. The local archive is not backfilled into it.</p>}
                </CardContent>
              </Card>
              <Card className="border-border bg-card shadow-none">
                <CardHeader>
                  <CardTitle className="text-base text-foreground">
                    PCIe lane breakdown
                  </CardTitle>
                  <CardDescription className="text-xs text-muted-foreground">
                    Current single GPU {selectedModel} listings · grouped by
                    source-reported lane width
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {pcieGroups.map((group) => (
                    <div
                      key={group.width}
                      className="grid gap-2 text-xs sm:grid-cols-[3rem_1fr_auto] sm:items-center"
                    >
                      <span className="font-semibold text-foreground">
                        x{group.width}
                      </span>
                      <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full bg-info"
                          style={{
                            width: `${group.count ? (group.rented / group.count) * 100 : 0}%`,
                          }}
                        />
                      </div>
                      <span className="text-muted-foreground tabular-nums">
                        {group.rented}/{group.count} rented · median ask{" "}
                        {money(group.medianAsk, 4)}
                      </span>
                    </div>
                  ))}
                  {pcieGroups.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No PCIe link values in this snapshot.
                    </p>
                  )}
                  <p className="text-xs leading-5 text-muted-foreground">
                    Clore reports link generation and width at capture. Idle
                    GPUs may downshift, and a multi GPU server exposes only one
                    server-level value. This is not a verified measurement of
                    slot wiring or bandwidth under load.
                  </p>
                </CardContent>
              </Card>
              <p className="text-xs leading-5 text-muted-foreground">
                Prices are USD conversions reported by Clore, preferring the USD
                on-demand quote when available. Multi GPU server status counts
                free GPUs; one server can be partially rented. A posted price
                may differ from the rate of an active spot order.
              </p>
            </TabsContent>

            <TabsContent value="salad" className="min-w-0 space-y-5 pt-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">Salad Network Monitor · {selectedModel}</h2>
                  <p className="text-xs leading-5 text-muted-foreground">
                    Current published reading, sampled once per UTC day by this collector.
                    {selectedSalad?.variant_names.length ? ` Salad groups ${selectedSalad.variant_names.join(", ")} in this class.` : ""}
                  </p>
                </div>
                <Tabs value={String(period)} onValueChange={(value) => setPeriod(Number(value))} className="w-fit">
                  <TabsList className="bg-popover p-1" aria-label="Salad history period">
                    {[7, 30, 90, 365, 1825].map((days) => <TabsTrigger key={days} value={String(days)}>{days === 1825 ? "5y" : days === 365 ? "1y" : `${days}d`}</TabsTrigger>)}
                  </TabsList>
                </Tabs>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard icon={Coins} label="Network average" value={money(selectedSalad?.mean, 4)} detail="Published average USD per hour" accent="bg-purple/10 text-purple" />
                <StatCard icon={TrendingUp} label="Top 25% average" value={money(selectedSalad?.top25_mean, 4)} detail="Published top-quarter USD per hour" accent="bg-info/10 text-info" />
                <StatCard icon={Activity} label="Published rate range" value={selectedSalad?.min != null && selectedSalad?.max != null ? `${money(selectedSalad.min, 3)}–${money(selectedSalad.max, 3)}` : "—"} detail="USD per hour · source-reported range" accent="bg-success/10 text-success" />
                <StatCard icon={Database} label="Demand tier" value={selectedSalad?.demand_tier ?? "—"} detail={`Latest daily sample · ${localTime(summary?.salad_monitor?.captured_at)}`} accent="bg-warning/10 text-warning" />
              </div>
              <Card className="border-border bg-card shadow-none">
                <CardHeader>
                  <CardTitle className="text-base text-foreground">Published earnings history</CardTitle>
                  <CardDescription className="text-xs text-muted-foreground">Daily sampled Network Monitor average and top 25% average · USD per hour</CardDescription>
                </CardHeader>
                <CardContent><SaladEarningsChart points={saladHistory} /></CardContent>
              </Card>
              <Card className="border-border bg-card shadow-none">
                <CardHeader>
                  <CardTitle className="text-base text-foreground">Daily observations</CardTitle>
                  <CardDescription className="text-xs text-muted-foreground">One reading per UTC day; gaps are days without a saved sample.</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="max-h-80 overflow-auto rounded-lg border border-border">
                    <Table>
                      <TableHeader className="sticky top-0 bg-muted">
                        <TableRow><TableHead>UTC date</TableHead><TableHead>Captured</TableHead><TableHead className="text-right">Network average</TableHead><TableHead className="text-right">Top 25%</TableHead></TableRow>
                      </TableHeader>
                      <TableBody>
                        {[...saladHistory].reverse().map((point) => (
                          <TableRow key={point.date}>
                            <TableCell className="font-medium text-foreground">{point.date}</TableCell>
                            <TableCell className="text-muted-foreground">{localTime(point.captured_at)}</TableCell>
                            <TableCell className="text-right tabular-nums">{money(point.mean, 4)}</TableCell>
                            <TableCell className="text-right tabular-nums">{money(point.top25_mean, 4)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {saladHistory.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No saved Salad samples for this model and period.</p>}
                  </div>
                </CardContent>
              </Card>
              <p className="text-xs leading-5 text-muted-foreground">Salad’s Network Monitor describes network participants, not your machine’s audited earnings. This collector records one reading per UTC day; it does not average all hours in that day.</p>
            </TabsContent>

            <TabsContent value="fork" className="space-y-5 pt-5">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">
                    PRL fork market study
                  </h2>
                  <p className="max-w-3xl text-xs leading-5 text-muted-foreground">
                    Track each desktop RTX model separately before and after a
                    confirmed mainnet activation. These are Clore marketplace
                    observations, not proof that an order is AI or PRL mining.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label
                    htmlFor="fork-model"
                    className="text-xs text-muted-foreground"
                  >
                    GPU model
                  </Label>
                  <Select
                    value={selectedModel}
                    onValueChange={(value) => { if (value) setSelectedModel(value); }}
                  >
                    <SelectTrigger id="fork-model" className="min-w-52 bg-background text-foreground">
                      <SelectValue placeholder="Select GPU model" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {!modelOptions.includes(selectedModel) && <SelectItem value={selectedModel}>{selectedModel}</SelectItem>}
                      {modelOptions.map((model) => <SelectItem key={model} value={model}>{model}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Alert className="border-warning/20 bg-warning/5 text-foreground">
                <Info className="size-4 text-warning" />
                <AlertTitle>Fork status is not a fixed date yet</AlertTitle>
                <AlertDescription className="text-xs leading-5 text-muted-foreground">
                  FP8 consensus code was merged on 26 Nov 2026, but mainnet
                  activation was not scheduled in that merge. The RTX 40 series
                  Ada device proposal is still open. Record the actual
                  activation date only after checking the chain and released
                  node rules.{" "}
                  <SourceLink href="https://github.com/pearl-research-labs/pearl/pull/528">
                    Node merge
                  </SourceLink>{" "}
                  ·{" "}
                  <SourceLink href="https://github.com/pearl-research-labs/pips/pull/16">
                    Ada proposal
                  </SourceLink>
                </AlertDescription>
              </Alert>
              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground">
                <span>
                  Latest single GPU listings:{" "}
                  <strong className="text-foreground">
                    {latest?.model_stats?.[selectedModel]?.single_servers ??
                      "—"}
                  </strong>
                </span>
                <span>
                  Rented now:{" "}
                  <strong className="text-foreground">
                    {latest?.model_stats?.[selectedModel]?.single_rented ?? "—"}
                  </strong>
                </span>
                <span>
                  Active orders:{" "}
                  <strong className="text-foreground">
                    {latest?.model_stats?.[selectedModel]?.active_orders ?? "—"}
                  </strong>
                </span>
                <span>
                  Daily points:{" "}
                  <strong className="text-foreground">
                    {modelHistory.length}
                  </strong>
                </span>
              </div>
              <div className="grid gap-5 xl:grid-cols-2">
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">
                      Price by model
                    </CardTitle>
                    <CardDescription className="text-xs text-muted-foreground">
                      Daily mean of model-wide active-order means and single GPU
                      posted medians · USD/GPU-hour
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ForkPriceChart points={modelHistory} forkDate={forkDate} />
                    <p className="mt-2 text-xs text-muted-foreground">
                      <span className="text-warning">●</span> Active orders{" "}
                      <span className="ml-3 text-chart-3">●</span> Posted single
                      GPU asks{" "}
                      {forkDate && (
                        <span className="ml-3 text-chart-4">┊ Fork marker</span>
                      )}
                    </p>
                  </CardContent>
                </Card>
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="text-base text-foreground">
                      Single GPU occupancy
                    </CardTitle>
                    <CardDescription className="text-xs text-muted-foreground">
                      Daily mean of snapshot rented share for this exact model
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ForkOccupancyChart
                      points={modelHistory}
                      forkDate={forkDate}
                    />
                    <p className="mt-2 text-xs text-muted-foreground">
                      This is a market sample, not paid hours for any individual
                      host.
                    </p>
                  </CardContent>
                </Card>
              </div>
              <Card className="border-border bg-card shadow-none">
                <CardHeader>
                  <CardTitle className="text-base text-foreground">
                    Before and after a verified fork
                  </CardTitle>
                  <CardDescription className="text-xs text-muted-foreground">
                    Enter the actual mainnet activation date later. This
                    research marker is saved in this browser only and does not
                    assert the fork has happened.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="fork-date"
                        className="text-xs text-muted-foreground"
                      >
                        Activation date (UTC)
                      </Label>
                      <Input
                        id="fork-date"
                        type="date"
                        value={forkDate}
                        onChange={(event) => setForkDate(event.target.value)}
                        className="w-48 border-border bg-background text-foreground"
                      />
                    </div>
                    <div className="min-w-64 flex-1 space-y-1.5">
                      <Label
                        htmlFor="fork-source"
                        className="text-xs text-muted-foreground"
                      >
                        Activation evidence URL
                      </Label>
                      <Input
                        id="fork-source"
                        type="url"
                        value={forkSource}
                        onChange={(event) => setForkSource(event.target.value)}
                        placeholder="Node release or block explorer URL"
                        className="border-border bg-background text-foreground"
                      />
                    </div>
                    <p className="pb-2 text-xs text-muted-foreground">
                      Compare 14 calendar days on each side.
                    </p>
                  </div>
                  {forkComparison && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {(["before", "after"] as const).map((phase) => (
                        <div
                          key={phase}
                          className="rounded-lg border border-border bg-muted p-4 text-xs text-muted-foreground"
                        >
                          <h3 className="mb-3 font-semibold text-foreground">
                            {phase === "before" ? "Before" : "After"} ·{" "}
                            {forkComparison[phase].days}/14 days sampled
                          </h3>
                          <p>
                            Active-order mean:{" "}
                            <strong className="text-foreground">
                              {money(forkComparison[phase].active, 4)}
                            </strong>
                          </p>
                          <p className="mt-1">
                            Posted ask median:{" "}
                            <strong className="text-foreground">
                              {money(forkComparison[phase].ask, 4)}
                            </strong>
                          </p>
                          <p className="mt-1">
                            Snapshot occupancy:{" "}
                            <strong className="text-foreground">
                              {percent(forkComparison[phase].occupancy)}
                            </strong>
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-xs leading-5 text-muted-foreground">
                    Compare the same GPU model across phases and check listed
                    supply, active-order counts, PRL profitability, and broader
                    AI demand. A price change alone cannot establish that the
                    fork caused it. Days with missed captures remain incomplete.
                  </p>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="method" className="space-y-5 pt-5">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  How to read this monitor
                </h2>
                <p className="text-xs text-muted-foreground">
                  Source definitions and limitations are part of the investment
                  decision.
                </p>
              </div>
              <div className="grid gap-5 lg:grid-cols-2">
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base text-foreground">
                      <ServerCog className="size-4 text-success" /> Clore
                      marketplace
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
                    <p>
                      Every half hour, the cloud collector requests Clore’s public
                      marketplace feed and records free GPUs, posted price, RAM,
                      reliability, and country for homogeneous desktop GeForce
                      RTX 30, 40, and 50 series servers. Workstation, datacenter,
                      laptop, and mixed GPU hosts are excluded.
                      {CLOUD_MODE
                        ? " Cloud history keeps 90 days of compact half-hour observations, daily trends from inception, one day of server-level rows, and cumulative estimates for each observed server."
                        : " The local database also keeps compressed original source rows."}
                    </p>
                    <p>
                      The price split uses the median posted ask among priced
                      single GPU listings of the selected model in the current
                      snapshot. It is recalculated as the market changes. An
                      asking price is not a realized host payout.
                    </p>
                    <p>
                      Occupancy is a sampled fraction of listed GPUs currently
                      rented. It is{" "}
                      <strong className="text-foreground">not</strong> a host’s
                      paid-hour utilization or AI-only demand.
                    </p>
                    <SourceLink href="https://docs.clore.ai/guides/getting-started/pricing">
                      Clore marketplace source
                    </SourceLink>
                  </CardContent>
                </Card>
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base text-foreground">
                      <Coins className="size-4 text-warning" /> Active orders
                      and Salad
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
                    <p>
                      Clore’s active-order endpoint reports current model-level
                      order-price statistics. This is closer to a transacted
                      price than an open listing, but it is not a net host
                      payout.
                    </p>
                    <p>
                      Salad’s Network Monitor reports current average earnings
                      across Chefs with each supported GPU. We save one reading
                      per UTC day, so the value can be up to a day old. Models
                      without a published class show no value. This is separate
                      from Clore’s active rental price and is not an individual
                      host payout guarantee.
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
                <Card className="border-border bg-card shadow-none">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base text-foreground"><Network className="size-4 text-info" /> Nosana markets</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
                    <p>Each hour, we record published host reward and market price, running hosts, queued available hosts, and queued jobs for desktop RTX 30/40/50 pools. Premium and Community markets remain separate. The RTX 5070 pool includes 5070 Ti hosts.</p>
                    <p>Working share is running ÷ (running + queued hosts), averaged across saved captures for each UTC day. The market list’s available/total fraction uses queued hosts over active hosts, so one minus that fraction matches the instantaneous working share. Idle or offline registrations are outside this denominator. A queued job signals demand pressure, not a guaranteed amount of future paid work.</p>
                    <p>Published host reward applies only while a job runs. Our active-host gross proxy multiplies that reward by each captured working share, then averages those products by UTC day. The reward is after Nosana’s network fee but before electricity and hardware costs. The proxy excludes offline or unlisted hosts and cannot forecast one host’s paid-hour utilization.</p>
                    <SourceLink href="https://explore.nosana.com/markets">Nosana Explore</SourceLink>
                  </CardContent>
                </Card>
              </div>
              <Card className="border-border bg-card shadow-none">
                <CardHeader>
                  <CardTitle className="text-base text-foreground">How the earnings comparison is calculated</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
                  <p>
                    <strong className="text-foreground">Clore estimate:</strong> For each capture and GPU model, sort priced single GPU listings by posted on-demand USD/GPU-hour. Select the lowest 25%, 33.3%, or 50% by the corresponding ranked ask, including ties at the cutoff. Add each rented listing’s posted hourly ask and zero for each available listing, then divide by the number of kept listings. The daily point averages those captured gross values. The comparison chart displays 80% of each gross point as an assumed 20% host-fee scenario; the legend and tooltip also show gross. Stored history remains gross. Actual fees depend on payment method and host settings. Electricity and hardware costs are excluded.
                  </p>
                  <p>
                    The low-price cohorts change with the market. Listed asks may differ from contract prices; server specifications, spot rentals, downtime, and unlisted machines are not controlled. The 25% series retains its existing history; the 33.3% and 50% series begin with newly captured data, so earlier days show gaps. A market cohort is not a forecast for one host.
                  </p>
                  <p>
                    <strong className="text-foreground">Individual Clore servers:</strong> From the new collector’s start, each priced, listed half-hour contributes posted USD/GPU-hour × rented GPU count × 0.5 hours to an estimated gross total. Available GPUs contribute zero; absent listings and failed captures are unknown. Average gross per priced listed hour divides the total by priced listed samples × 0.5 hours. The tables prominently show 80% of these gross figures as a conservative 20% host-fee scenario and retain gross figures underneath. Actual fees depend on payment method and host settings; spot contract prices may differ from the posted on-demand ask. Records are separated by server ID, GPU model, and GPU count, then summed for the server’s overall total. The historical table includes servers absent from the latest capture. Neither the total nor the average is an audited payout.
                  </p>
                  <p>
                    <strong className="text-foreground">Salad network average:</strong> One daily reading of the Network Monitor’s average across Chefs with this GPU. Salad says spending more hours Chopping raises earnings and that waiting between jobs is normal, which supports idle time while online affecting this rate. Its exact averaging denominator is not published. Salad’s separate seven-day earnings page explicitly includes waiting hours; this chart currently uses the Network Monitor. Neither figure counts hours when your machine is offline.
                  </p>
                  <p>
                    <strong className="text-foreground">Nosana active-host proxy:</strong> For each Premium or Community market snapshot, multiply the published host reward per running hour by running hosts ÷ (running + queued hosts). The daily point averages those captured products. A queued host counts as zero for that instant. The calculation assumes active hosts share work in proportion to the sampled running fraction; queue position, job duration, hardware requirements, host eligibility, and offline time can make one host’s results differ substantially.
                  </p>
                  <p>
                    Each period choice, including All, averages available daily points separately for each series. Missing days are excluded and the current UTC day is incomplete. These series use different populations and are not audited host earnings.
                  </p>
                </CardContent>
              </Card>
              <Card className="border-border bg-card shadow-none">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base text-foreground">
                    <CircleAlert className="size-4 text-purple" /> PRL mining
                    context
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Optional manual observation · never inferred from GPU rental
                    status
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={(event) => void submitPrl(event)}
                    className="grid gap-4 md:grid-cols-[1fr_1.4fr_1.6fr_auto] md:items-end"
                  >
                    {CLOUD_MODE && (
                      <div className="space-y-2 md:col-span-4">
                        <Label
                          htmlFor="admin-token"
                          className="text-foreground"
                        >
                          Admin token
                        </Label>
                        <Input
                          id="admin-token"
                          type="password"
                          required
                          value={adminToken}
                          onChange={(event) =>
                            setAdminToken(event.target.value)
                          }
                          placeholder="Pages ADMIN_TOKEN secret"
                          className="border-border bg-background text-foreground"
                        />
                      </div>
                    )}
                    <div className="space-y-2">
                      <Label htmlFor="prl-value" className="text-foreground">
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
                        className="border-border bg-background text-foreground"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="prl-source" className="text-foreground">
                        Source URL or label
                      </Label>
                      <Input
                        id="prl-source"
                        required
                        value={prlSource}
                        onChange={(e) => setPrlSource(e.target.value)}
                        placeholder="Calculator and date"
                        className="border-border bg-background text-foreground"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="prl-note" className="text-foreground">
                        Note (optional)
                      </Label>
                      <Input
                        id="prl-note"
                        value={prlNote}
                        onChange={(e) => setPrlNote(e.target.value)}
                        placeholder="GPU model, hashrate, assumptions"
                        className="border-border bg-background text-foreground"
                      />
                    </div>
                    <Button
                      disabled={savingPrl}
                      type="submit"
                      className="bg-purple text-purple-foreground hover:bg-purple/85"
                    >
                      Save observation
                    </Button>
                  </form>
                  <p className="mt-3 text-xs text-muted-foreground">
                    Record an external estimate with its source. This field does
                    not prove whether any particular rental is mining PRL.
                  </p>
                  {prl.length > 0 && (
                    <div className="mt-5 space-y-2">
                      {prl.slice(0, 5).map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs"
                        >
                          <span className="text-muted-foreground">
                            {localTime(item.observed_at)} · {item.source}
                            {item.note ? ` · ${item.note}` : ""}
                          </span>
                          <span className="font-semibold text-purple">
                            ${item.usd_per_gpu_day.toFixed(2)}/day
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
              <Alert className="border-border bg-popover text-foreground">
                <Info className="size-4 text-info" />
                <AlertTitle>Decision boundary</AlertTitle>
                <AlertDescription>
                  Several weeks of snapshots can estimate market occupancy
                  during those weeks. To assess durability without PRL, we still
                  need a period when PRL rental arbitrage weakens, plus measured
                  payouts from a comparable host.
                </AlertDescription>
              </Alert>
            </TabsContent>
          </Tabs>

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-muted-foreground">
            <span>
              Rental Signal · {CLOUD_MODE ? "cloud" : "local"} research tool ·
              data begins when collector starts
            </span>
            <span className="flex items-center gap-1">
              Market snapshots <ArrowRight className="size-3" /> Investment
              evidence, not a return forecast
            </span>
          </footer>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

export default App;
