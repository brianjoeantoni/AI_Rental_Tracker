# Rental Signal

Research dashboard for desktop GeForce **RTX 30, 40, and 50 series** rental supply, prices, and sampled occupancy on Clore, with daily samples from Salad's Network Monitor and half-hour cloud Nosana Premium/Community market observations. The interface uses React, TypeScript, Tailwind CSS, and shadcn/ui. The collector and local API use Python's standard library and SQLite.

## Free cloud recorder

The free cloud path reuses the pattern in `BTC-Futures`: a small Cloudflare Cron Worker dispatches `.github/workflows/collect.yml` every 30 minutes. The GitHub runner runs the existing Python parser and writes compact results to Cloudflare D1 via its REST API. Cloudflare Pages serves the React app and its read API. Vercel and paid Cloudflare Workers are not required.

The dashboard and D1 database are live at <https://rental-signal.pages.dev/>. The Cloudflare Cron Worker is deployed with a repository-scoped dispatch token. Its first automatic GitHub Actions run completed successfully on December 2, 2026 at 07:47 UTC and wrote a fresh D1 snapshot. The cloud recorder does not require this computer to stay on; the separate local scheduled task continues recording locally when it is on.

The common desktop RTX model study baseline was reset on **December 2, 2026 at 08:19:40 UTC**. The first new capture completed at 08:19:55 UTC with 26 eligible models. Earlier cloud snapshots, daily rollups, and collector runs were cleared after exporting and verifying the 95-snapshot database backup at `data/backups/cloud-before-common-baseline-2026-12-02.sql`. This backup is local and ignored by Git. The separate local SQLite archive was preserved. Historical Salad seven-day feed records remain separate from the new daily Network Monitor samples.

1. Source is published at <https://github.com/brianjoeantoni/AI_Rental_Tracker>. Do not commit `data/`, `.wrangler/`, or any secrets. Public repositories have free standard GitHub-hosted Actions runners; private repositories have limited included usage.
2. The Cloudflare D1 database `rental-signal` has been created and `cloud/schema.sql` applied. Existing installations also require the numbered migrations in `cloud/migrations/` in order, through `0010_server_lifetime.sql`. For a new environment, sign in with `npx wrangler login`, create the database with `npx wrangler d1 create rental-signal`, copy its ID into `wrangler.jsonc`, and apply `cloud/schema.sql`.
3. Create a fine-grained Cloudflare API token with D1 Read and D1 Write permissions for this database. Add `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, and `CLOUDFLARE_D1_TOKEN` as GitHub Actions repository secrets. Never put their values in the repository or in `VITE_` variables.
4. The Pages project is deployed by Wrangler direct upload, so pushing source to GitHub does not redeploy the dashboard. After changes, run `npm run build` and `npx wrangler pages deploy dist --project-name rental-signal --branch main`. The checked-in `wrangler.jsonc` binds D1 as `DB`; `.env.production` sets `VITE_CLOUD_MODE=true`. Set an `ADMIN_TOKEN` Pages secret for adding PRL observations through the dashboard.
5. Edit `cloud/scheduler/wrangler.jsonc` with the GitHub owner, repository, and default branch. Create a fine-grained GitHub token restricted to that repository with **Actions: Read and write**. Deploy the scheduler with `npx wrangler deploy --config cloud/scheduler/wrangler.jsonc`, then store the token as a Cloudflare Worker secret with `npx wrangler secret put GITHUB_DISPATCH_TOKEN --config cloud/scheduler/wrangler.jsonc` (or add a Secret under the Worker's runtime variables and deploy the change).
6. Manually run **Actions → Capture GPU marketplace → Run workflow** once. Verify that it succeeds, the Pages dashboard has a fresh capture, and a second manual run updates the data. Check that the cloud runner can reach Clore and Salad. Then verify the Cron Worker dispatches on its own before turning off the Windows task.

The local observations through November 28, 2026 were imported into D1 before the common-baseline reset and are available only in the verified SQL backup and the local SQLite archive. To import local observations into a separate D1 database, set the three `CLOUDFLARE_*` values in your local terminal and run `python cloud/import_local.py`. Do not run that import against the live study database, since it would reintroduce observations before the baseline. The original compressed source rows remain in the local SQLite file.

The scheduled Clore slots are `:02` and `:32` UTC each hour. Salad is sampled on the first successful collector run of each UTC day. GitHub Actions still has no guaranteed start time. The collector stores both the scheduled slot and the actual capture timestamp; the dashboard flags stale captures and missing slots. If a workflow fails, review its GitHub Actions log. The scheduler's dispatch errors appear in Cloudflare Worker logs.

**Free-tier retention:** Model-level statistics make each capture larger. The design retains 90 days of compact half-hour Clore and Nosana observations, one day of normalized Clore server-level rows, and daily averages from the study's inception. Compact per-server lifetime estimates begin when the new collector is deployed; no earlier server data is backfilled. Salad Network Monitor samples are stored once per UTC day as one compact row of supported desktop models. The cloud CSV exports the *latest* Clore server snapshot. Unlike the local database, the cloud database does not retain compressed original source rows. Monitor D1 size, rows read, and rows written monthly; if the free limit approaches, shorten detailed retention while preserving daily aggregates. No automatic paid upgrade is needed.

## Run it in VS Code

In this project folder, run:

```powershell
npm install
npm run dev
```

Open the local URL printed by Vite (normally <http://localhost:5173/>). `npm run dev` starts both the Python API and Vite, and stops both when you press Ctrl+C. Vite proxies `/api` to Python at `127.0.0.1:8765`. If you run `npm run dev:web` by itself, you must start `npm run api` in another terminal.

The dashboard uses the shadcn sidebar layout and a one-click **Light/Dark** theme button in the header. New browsers start in light mode; the choice is saved locally. Theme values live in `src/index.css`, and `ThemeProvider` applies the document-level `.dark` class. When adding UI, use semantic classes such as `bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, and `border-border`. Charts use `--chart-*` CSS variables so their colors follow the theme. Avoid fixed light or dark hex colors in components.

The **AI Rental Tracker Collector** Windows scheduled task was installed on this PC on November 27, 2026. It runs `python backend/monitor.py collect` hourly, even when the dashboard is closed. Keep the PC awake and connected; missed time cannot be reconstructed from the current marketplace feed. If you move the project folder or Python installation, run the installer again.

```powershell
Get-ScheduledTaskInfo -TaskName 'AI Rental Tracker Collector'
```

To reinstall or remove that task:

```powershell
./scripts/install-collector-task.ps1
./scripts/uninstall-collector-task.ps1
```

If you do **not** use Task Scheduler, run `python backend/monitor.py serve` instead of `serve --no-collect`. That starts the same hourly collector in the backend process; collection stops when that process closes. Avoid running both methods together because they would produce duplicate snapshots.

You can also capture once with `python backend/monitor.py collect` or the dashboard's **Capture now** button.

## What is recorded

- **Clore marketplace, cloud every 30 minutes:** homogeneous desktop GeForce RTX 30/40/50 server model and ID, GPU count, free GPU count, posted on-demand USD price per GPU-hour, price currency source, RAM, reliability, network upload/download speed, country, CPU, disk, rating count, source-reported PCIe generation and lane width, and the compressed original JSON for matching servers. The local Windows task remains hourly. Datacenter, workstation, laptop, mixed GPU, and RTX 20 series hosts are excluded.
- **Model statistics:** model-level counts, single GPU posted median, sampled occupancy, median price cohort occupancy, active-order mean and order count. Counts and medians for other RTX models were captured from November 28, 2026; their server-level rows and median occupancy cohorts start with this expansion. Historic local 5070 Ti snapshots were backfilled, but earlier server details for other models cannot be reconstructed.
- **Clore active orders, each capture:** source-reported mean and median USD/GPU-hour prices plus GPU and order counts for on-demand and spot rentals.
- **Salad Network Monitor:** one sample per UTC day of the current average and top-25% average hourly earnings, rate range, and demand tier for supported desktop GeForce RTX models. The collector retries on later runs if the daily sample is missing. Unsupported classes remain blank. This is a daily *sample* of a live metric, not a 24-hour average.
- **Nosana markets, each capture:** published host reward and displayed market price, fee percentage, running hosts, queued available hosts, and queued jobs for separate Premium and Community desktop RTX 30/40/50 pools. The NVIDIA 5070 pool includes RTX 5070 Ti hosts. The live working share is `running / (running + queued hosts)`; each UTC daily point averages saved captures. The earnings comparison also shows an **active-host gross proxy**: each published hourly host reward × working share, averaged into a daily point. The API's host reward is lower than the customer-facing price because the latter includes a network fee. The proxy assumes comparable active hosts share work in proportion to the sampled running fraction. It excludes offline or unlisted hosts, does not account for queue position or job eligibility, and is not audited host paid-hour utilization. Electricity and hardware costs remain excluded. Missing captures remain gaps, and a queued job is not a promised future hour of work.
- **PRL context:** manually entered mining revenue estimates with a source and note. The app does not infer which GPU rentals are mining.

The database is at `data/monitor.sqlite3`. The dashboard exports all Clore server observations as CSV. The raw source rows are also compressed in SQLite for later audit or reprocessing.

## How to interpret the charts

**Snapshot occupancy** is the share of listed GPUs marked rented at one observation time. The daily chart averages those snapshots. It is not a particular host's paid-hours utilization. A server may appear and disappear, and cheap hosts can have different RAM, reliability, and rental terms from expensive ones.

**Estimated earnings comparison:** At each Clore capture, priced single-GPU listings of the same model are sorted by on-demand USD ask per GPU-hour. The 25%, 33.3%, and 50% cutoffs are respectively the `ceil(n/4)`-th, `ceil(n/3)`-th, and `ceil(n/2)`-th prices; all ties at each cutoff are included. A rented listing contributes its posted hourly ask and an available listing contributes zero. Their sum divided by the number of included listings gives estimated gross dollars per listed GPU-hour. Daily points average captured gross estimates; missing captures are not filled. The chart displays 80% of the Clore gross point as an assumed 20% host-fee scenario, with gross still shown in its legend and tooltip. Stored history remains gross. The chart lets the reader select the Clore price cohort without changing the Salad series. The existing 25% history is retained, while the 33.3% and 50% histories begin with captures after the collector update. Posted prices can differ from actual contract terms, actual Clore host fees can vary, and listing status is not a host's audited paid-hour record. Electricity, taxes, and hardware costs remain excluded. Models with no priced single-GPU listings have no estimate.

The comparison's Salad line is the daily sampled Network Monitor average across Chefs with that GPU. Salad's description suggests idle time while Chopping affects it, but does not publish the exact denominator. Salad's [separate seven-day earnings page](https://salad.com/earning-rates/) explicitly includes waiting hours. The comparison ranges, including All, average available daily observations; they do not create a verified period payout for either platform. The current UTC day is provisional.

**Individual Clore server estimate:** This starts with the first half-hour collector capture on December 16, 2026. For each priced listing observed at a scheduled capture, estimate that server's gross rental receipts for the interval as `posted USD/GPU-hour × rented GPU count × 0.5 hours`; an available listing contributes zero. Divide the accumulated estimated gross USD by `priced listing samples × 0.5 hours` for its gross USD per priced listed hour. The Clore tables prominently display `gross × 0.80` as an assumed after-fee scenario and retain gross figures beneath it. The 20% assumption matches Clore's published example for an on-demand order paid in a non-CLORE currency without host fee reductions; actual host fees depend on the payment method, the host's PoH holdings, and MFP Lock. This adjustment is display-only: stored gross values and listed asks remain before fees, while the market-cohort comparison chart applies the same assumption when displaying Clore. The current day's compact per-model accumulator is folded into cumulative records keyed by server ID, GPU model, and GPU count after the UTC day ends. The Clore tab shows an overall total per server ID and an expandable configuration breakdown, including servers absent from the latest capture; it supports search, sorting, and pagination. Old individual samples are not retained. Missing captures and absent listings remain unknown; the method does not measure contract prices, spot earnings, actual payout, or mining income. The displayed total assumes each sampled status lasted the entire half hour. A new Clore server ID begins a new record. See [Clore's fee examples](https://docs.clore.ai/for-renters/fee-structure).

The Clore cadence changed from 15 minutes to hourly on December 2, 2026, then to 30 minutes on December 16, 2026. Earlier saved days retain their original sample rates, so daily means across transitions have different numbers of observations. Missing captures are not interpolated.

The price split is recalculated from each model's median posted ask among priced single GPU servers at each capture. At or below median and above median are relative cohorts; the median changes over time. Older model snapshots without server-level detail have no cohort history and appear as gaps.

**Clore active-order price** is a source-reported price on running orders, not an audited net host payout. **Clore posted price** is an open or rented server's on-demand quote. **Salad sampled average earnings** comes from Salad's live Network Monitor and should not be treated as a Clore rental price or a payout guarantee for one host. Previous seven-day Salad feed records remain in the database for audit, but new captures use the Network Monitor. The sources do not label AI versus PRL mining workload.

**PCIe link** is Clore's reported link generation and width at capture. An idle GPU can downshift, and a multi GPU server has only one server-level value. The lane chart therefore uses single GPU listings. It is not a verified slot-wiring or load-bandwidth measurement.

**Fork study** keeps exact GPU models separate because model mix and price levels differ. Single GPU posted asks and occupancy use one GPU hosts; the active-order mean covers orders across server sizes for that model. Enter the actual UTC mainnet activation date and a source URL in the dashboard only after it is confirmed; the comparison uses the 14 calendar days on each side and reports how many days were sampled. The date marker and source URL are saved in this browser, not D1. The [FP8 consensus merge](https://github.com/pearl-research-labs/pearl/pull/528) on November 26, 2026 did not schedule mainnet activation. The [Ada device proposal](https://github.com/pearl-research-labs/pips/pull/16) remained open as checked November 28, 2026. A pre/post shift cannot by itself establish that PRL caused it.

This project begins recording when it starts. It cannot recreate past card-level snapshots that were never archived. Power loss, sleep, network outages, API changes, or a stopped Windows task will create gaps.

## Source endpoints

- [Clore marketplace feed](https://clore.ai/webapi/marketplace/servers) and [Clore pricing documentation](https://docs.clore.ai/guides/getting-started/pricing)
- [Clore active-order prices](https://api.clore.ai/v1/gpu_mean_prices) and [Clore changelog](https://clore.ai/changelog)
- [Salad Network Monitor endpoint](https://app-api.salad.com/api/v2/demand-monitor/gpu) and [Salad Network Monitor definitions](https://support.salad.com/faq/jobs/network-monitor/). The endpoint is used by Salad's site but is not a documented public API contract; monitor for changes.
- [Nosana markets](https://api.nosana.com/api/markets), [running jobs](https://api.nosana.com/api/jobs/running), [queued hosts](https://api.nosana.com/api/nodes/queued-nodes), and [market queue definitions](https://learn.nosana.com/programs/jobs.html). Queued job counts are requested per market from `/api/jobs/count?market=...`.

## Local API

`GET /api/summary`, `GET /api/history?days=30`, `GET /api/model-history?days=30&model=RTX%204090`, `GET /api/salad-history?days=30&model=RTX%205070%20Ti`, `GET /api/nosana-latest`, `GET /api/nosana-history?days=30&pool=nvidia-5070`, `GET /api/servers`, `GET /api/prl`, `GET /api/export.csv`, `POST /api/collect`, and `POST /api/prl`. The cloud Pages API additionally exposes `GET /api/server-history?search=5070&sort=gross&page=1`.

The API binds to `127.0.0.1` only. It is intended for local research, not public deployment.
