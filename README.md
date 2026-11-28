# Rental Signal

Local research dashboard for **RTX 5070 Ti** rental supply, prices, and sampled occupancy on Clore, with Salad's published earnings feed for comparison. The interface uses React, TypeScript, Tailwind CSS, and shadcn/ui. The collector and API use Python's standard library and SQLite.

## Free cloud recorder

The free cloud path reuses the pattern in `BTC-Futures`: a small Cloudflare Cron Worker dispatches `.github/workflows/collect.yml` every 15 minutes. The GitHub runner runs the existing Python parser and writes compact results to Cloudflare D1 via its REST API. Cloudflare Pages serves the React app and its read API. Vercel and paid Cloudflare Workers are not required.

The dashboard and D1 database are live at <https://rental-signal.pages.dev/>. The cloud collector and Cron dispatch still need their scoped API tokens. The local scheduled task continues in the meantime.

1. Source is published at <https://github.com/brianjoeantoni/AI_Rental_Tracker>. Do not commit `data/`, `.wrangler/`, or any secrets. Public repositories have free standard GitHub-hosted Actions runners; private repositories have limited included usage.
2. The Cloudflare D1 database `rental-signal` has been created and `cloud/schema.sql` applied. For a new environment, sign in with `npx wrangler login`, create the database with `npx wrangler d1 create rental-signal`, copy its ID into `wrangler.jsonc`, and apply the schema with `npx wrangler d1 execute rental-signal --remote --file cloud/schema.sql`.
3. Create a fine-grained Cloudflare API token with D1 Read and D1 Write permissions for this database. Add `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, and `CLOUDFLARE_D1_TOKEN` as GitHub Actions repository secrets. Never put their values in the repository or in `VITE_` variables.
4. The Pages project is deployed by Wrangler direct upload, so pushing source to GitHub does not redeploy the dashboard. After changes, run `npm run build` and `npx wrangler pages deploy dist --project-name rental-signal --branch main`. The checked-in `wrangler.jsonc` binds D1 as `DB`; `.env.production` sets `VITE_CLOUD_MODE=true`. Set an `ADMIN_TOKEN` Pages secret for adding PRL observations through the dashboard.
5. Edit `cloud/scheduler/wrangler.jsonc` with the GitHub owner, repository, and default branch. Create a fine-grained GitHub token restricted to that repository with **Actions: Read and write**. Store it as a Cloudflare Worker secret: `npx wrangler secret put GITHUB_DISPATCH_TOKEN --config cloud/scheduler/wrangler.jsonc`. Deploy the scheduler: `npx wrangler deploy --config cloud/scheduler/wrangler.jsonc`.
6. Manually run **Actions → Capture GPU marketplace → Run workflow** once. Verify that it succeeds, the Pages dashboard has a fresh capture, and a second manual run updates the data. Check that the cloud runner can reach Clore and Salad. Then verify the Cron Worker dispatches on its own before turning off the Windows task.

If you want the observations already recorded on this PC in the cloud dashboard, set the three `CLOUDFLARE_*` values in your local terminal and run `python cloud/import_local.py`. The import is idempotent. It imports compact observations and recent server rows; the original compressed source rows remain in the local SQLite file.

The scheduled slots are `:02`, `:17`, `:32`, and `:47` UTC each hour. GitHub Actions still has no guaranteed start time. The collector stores both the scheduled slot and the actual capture timestamp; the dashboard flags stale captures and missing slots. If a workflow fails, review its GitHub Actions log. The scheduler's dispatch errors appear in Cloudflare Worker logs.

**Free-tier retention:** D1 Free currently allows 500 MB per database, 5 GB across the account, and 100,000 rows written per day. This design retains two years of compact 15-minute observations, seven days of normalized server-level rows, and daily price/occupancy averages for longer comparison. The cloud CSV exports the *latest* server snapshot. Unlike the local database, the cloud database does not retain compressed original source rows. Monitor D1 size and write counts monthly; if the free limit approaches, shorten detailed retention while preserving daily aggregates. No automatic paid upgrade is needed.

## Run it in VS Code

In this project folder, run:

```powershell
npm install
npm run dev
```

Open the local URL printed by Vite (normally <http://localhost:5173/>). `npm run dev` starts both the Python API and Vite, and stops both when you press Ctrl+C. Vite proxies `/api` to Python at `127.0.0.1:8765`. If you run `npm run dev:web` by itself, you must start `npm run api` in another terminal.

The **AI Rental Tracker Collector** Windows scheduled task was installed on this PC on November 27, 2026. It runs `python backend/monitor.py collect` every 15 minutes, even when the dashboard is closed. Keep the PC awake and connected; missed time cannot be reconstructed from the current marketplace feed. If you move the project folder or Python installation, run the installer again.

```powershell
Get-ScheduledTaskInfo -TaskName 'AI Rental Tracker Collector'
```

To reinstall or remove that task:

```powershell
./scripts/install-collector-task.ps1
./scripts/uninstall-collector-task.ps1
```

If you do **not** use Task Scheduler, run `python backend/monitor.py serve` instead of `serve --no-collect`. That starts the same 15-minute collector in the backend process; collection stops when that process closes. Avoid running both methods together because they would produce duplicate snapshots.

You can also capture once with `python backend/monitor.py collect` or the dashboard's **Capture now** button.

## What is recorded

- **Clore marketplace, every 15 minutes:** pure desktop RTX 5070 Ti server ID, GPU count, free GPU count, posted on-demand USD price per GPU-hour, price currency source, RAM, reliability, network upload/download speed, country, CPU, disk, rating count, and the compressed original JSON for the matching servers.
- **Clore active orders, every 15 minutes:** source-reported mean and median USD/GPU-hour prices plus GPU and order counts for on-demand and spot rentals.
- **Salad earnings feed:** the published rolling seven-day RTX 5070 Ti earnings statistics, saved once per source update.
- **PRL context:** manually entered mining revenue estimates with a source and note. The app does not infer which GPU rentals are mining.

The database is at `data/monitor.sqlite3`. The dashboard exports all Clore server observations as CSV. The raw source rows are also compressed in SQLite for later audit or reprocessing.

## How to interpret the charts

**Snapshot occupancy** is the share of listed GPUs marked rented at one observation time. The daily chart averages those snapshots. It is not a particular host's paid-hours utilization. A server may appear and disappear, and cheap hosts can have different RAM, reliability, and rental terms from expensive ones.

**Clore active-order price** is a source-reported price on running orders, not an audited net host payout. **Clore posted price** is an open or rented server's on-demand quote. **Salad mean earnings** uses Salad's own rolling window and should not be treated as a Clore rental price. The sources do not label AI versus PRL mining workload.

This project begins recording when it starts. It cannot recreate past card-level snapshots that were never archived. Power loss, sleep, network outages, API changes, or a stopped Windows task will create gaps.

## Source endpoints

- [Clore marketplace feed](https://clore.ai/webapi/marketplace/servers) and [Clore pricing documentation](https://docs.clore.ai/guides/getting-started/pricing)
- [Clore active-order prices](https://api.clore.ai/v1/gpu_mean_prices) and [Clore changelog](https://clore.ai/changelog)
- [Salad earning-rates feed](https://cdn.salad.com/site-data/earning-rates.json) and [Salad Network Monitor definitions](https://support.salad.com/faq/jobs/network-monitor/)

## Local API

`GET /api/summary`, `GET /api/history?days=30`, `GET /api/servers`, `GET /api/prl`, `GET /api/export.csv`, `POST /api/collect`, and `POST /api/prl`.

The API binds to `127.0.0.1` only. It is intended for local research, not public deployment.
