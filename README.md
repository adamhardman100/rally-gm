# Rally dashboard (Greater Manchester branch)

A public, mobile-friendly dashboard for Rally, the union for passengers, bill payers and residents in
Greater Manchester. It shows how local services are doing, using open data only, and puts an action next to
every number.

**Status:** rivers (River Irwell), streets (all ten boroughs) and bills are built. Trains and the weekly
email digest are next.

## How it works

```
open data sources ──> fetchers (pipeline/) ──> data files (data/) ──> static site (src/) ──> host
                      run by GitHub Actions     committed to git      built by Astro
```

There is no server and no database. Scheduled jobs fetch open data and commit small JSON files to this
repository. Commits trigger a rebuild of the static site, except every other hourly one (see
[The hourly timer](#the-hourly-timer)). Git history is the audit trail for every number we publish.

## Run it on your computer

You need [Node.js 24](https://nodejs.org/) or newer.

```
npm install
npm run dev
```

Then open http://localhost:4321. The repository already contains data, so the site works straight away.

To refresh the data yourself:

| Command | What it does | Normally runs |
| --- | --- | --- |
| `npm run fetch:overflows` | Snapshots which storm overflows are spilling and updates the spill history | About every hour, and in every other job |
| `npm run fetch:overflows-all` | Snapshots every English water company's storm overflows for the map | About every hour, and in every other job |
| `npm run import:hospitals` | A&E and waiting list figures for each hospital trust | Fridays, from the owner's computer (see below) |
| `npm run import:schools` | Latest Ofsted result and location for each state school | Weekly check, monthly data |
| `npm run import:housing` | Average rent and house price for each council | Weekly check, monthly data |
| `npm run import:mps` | Lists every MP with their party and constituency | Weekly |
| `npm run import:overflow-names` | Reads each overflow's name from the Environment Agency's annual return | Yearly |
| `npm run fetch:rainfall` | Daily rainfall across the catchment's gauges | Daily |
| `npm run import:pricecap` | Ofgem's energy price cap rates for the North West | Weekly |
| `npm run import:flytipping` | Defra's fly-tipping figures for each council | Monthly |
| `npm run import:annual` | Imports the Environment Agency's validated annual return | By hand, each spring |
| `npm run import:petitions` | The open Parliament petitions most signed in each constituency | Daily |
| `npm run import:care` | CQC ratings and locations for GP practices, dentists, hospitals and care services | Weekly |
| `npm run import:possessions` | Landlords' claims to evict tenants, for each council (Ministry of Justice) | Weekly check, quarterly data |
| `npm run import:council-tax` | Band D council tax for each council | Monthly check, yearly data |
| `npm run import:recycling` | How much household waste each council recycles (Defra) | Monthly check, yearly data |
| `npm run import:roads` | The Department for Transport's road repair rating for each council | Monthly check, yearly data |
| `npm run import:child-poverty` | Children in low-income families, for each council and ward (DWP) | Monthly check, yearly data |
| `npm run import:collisions` | Road collisions in England where someone was killed or seriously injured, last five years | Monthly check, new year each July |
| `npm run import:deprivation` | The English Indices of Deprivation 2025, for every neighbourhood | By hand; a new edition every four to six years |
| `npm run fetch:boundary` | Downloads catchment boundaries and river lines | Once per catchment |
| `npm run fetch:councils` | Downloads an outline of every council in England for the map | Once, or when council boundaries change |
| `npm run fetch:constituencies` | Downloads an outline of every constituency in England, and which councils each one covers | Once, or when constituency or council boundaries change |
| `npm run check:schedule` | Says whether spill checks are landing about once an hour. Changes nothing | By hand |
| `npm test` | Runs the tests for the spill history logic | On every change |
| `npm run build` | Builds the site into `dist/` | On every push |

## Where things are

| Path | What's there |
| --- | --- |
| `pilot.config.json` | The areas the site covers. Add a river, line or borough here |
| `pipeline/` | One fetcher per data source, plus shared helpers in `pipeline/lib/` |
| `data/` | The fetched data. Written by the fetchers; don't edit by hand |
| `data/source-meta.json` | When each source last worked. Drives "data unavailable" on the site |
| `src/lib/sources.ts` | Every dataset with its licence and attribution. Shown on the Sources page |
| `src/lib/rivers.ts`, `streets.ts`, `bills.ts` | Turn the data files into the figures on each page |
| `src/components/HomeMap.astro` | The Home map: layers, theme filters, councils or constituencies, and postcode search |
| `src/lib/constituencies.ts` | Works out which overflows, stations and schools are inside each constituency |
| `src/lib/map-style.ts` | Marker and outline styles shared by every map |
| `src/pages/` | The pages. `data/rivers/[id].json.ts` publishes the summaries as JSON |
| `.github/workflows/` | The schedules (`data.yml`) and the checks on each change (`ci.yml`) |
| `scheduler/` | The small timer on Cloudflare that starts the hourly job |

## Rules the code follows

1. **Never show a wrong number.** If a fetch fails or returns something implausible, the fetcher keeps the
   old data, records the failure, and the site shows "data unavailable" once the data is stale.
2. **Every number names its source and when it was last updated.** Use the `SourceNote` component.
3. **Label validation.** Live storm overflow data is marked "Unvalidated"; annual returns are "Validated".
4. **Every page has an action next to its data.**
5. **No personal data.** Nothing here stores anything about a person. The postcode search sends the
   postcode from the visitor's browser to postcodes.io to find its location; we never see or keep it.

## Things to know about the spill data

- The live feed only reports each overflow's current status and its most recent spill. Our history therefore
  starts from our first snapshot, and the site says so until a full week has been recorded.
- We check about once an hour. If an overflow starts and stops twice between checks, we only see the second
  spill, so live counts are a minimum.
- Until the hourly timer was added, in late December 2026, GitHub skipped most of the checks: they landed
  about every five and a half hours. Counts from before then miss more short spills than later ones.
- Live spill counts and the annual return's counts use different methods and should not be compared directly.

## Things to know about the other data

- **Price cap:** Ofgem publishes regional rates as embedded widgets, not a data file. The importer reads the
  widgets and checks every value. If Ofgem redesigns the page the job will fail, and the Bills page will
  show "unavailable" once the current price period ends. Fix `pipeline/import-pricecap.ts` when that happens.
- **Hospital waits:** NHS England's firewall answers GitHub's servers with a bot check (first seen
  15 December 2026), so this import is not in the GitHub schedule. A Windows scheduled task on the owner's
  computer, "Rally hospital data", runs `scripts/refresh-hospitals.ps1` every Friday at 10:00 (or when the
  computer is next on) in its own copy of the repository, `C:\dev\rally-hospitals`, and pushes the data.
  Its log is `refresh-hospitals.log` in that copy. To set it up on another Windows computer, run
  `powershell -ExecutionPolicy Bypass -File scripts\refresh-hospitals.ps1 -Install` from a working copy.
  If nobody runs it for about 75 days, the site shows the hospital figures as unavailable.
  NHS England keeps one page per financial year; if its statistics page lists none, the importer tries
  this year's and last year's usual addresses.
- **Water bills:** there is no data feed. The figure is entered by hand in `src/lib/bills.ts`; update it
  each spring.
- **Fly-tipping:** councils count incidents differently, so the site compares each council with its own
  past, not with its neighbours.
- **Constituencies:** two sets of outlines are kept. The map draws the light one
  (`constituencies.geojson`). Counting what is inside uses the detailed one
  (`constituencies-detail.geojson`), because the light one puts about 2% of places on the wrong
  side of a boundary. A storm overflow up to 1 km offshore counts in the nearest constituency.
  Figures that councils publish are never split between constituencies.
- **Road collisions:** serious injuries use the Department for Transport's adjusted estimates (police forces
  record injuries in different ways), so a collision can count as a fraction of a serious injury. Totals are
  rounded on screen. Corrections DfT makes during the year are picked up with the next July release.
- **Deprivation:** a ranking of neighbourhoods (LSOA 2021), not a measure. My area finds the visitor's
  neighbourhood from postcodes.io. Ranks cannot be compared with the 2019 edition.
- **Flood warnings and MP votes** are not imported: the visitor's browser asks the Environment Agency and
  UK Parliament directly when they open their area, like crime figures from Police.uk.

## The hourly timer

GitHub's own timer skips most hourly runs when it is busy. So a small program on Cloudflare
(`scheduler/`, called `rally-scheduler` there) asks GitHub to run the hourly job at quarter to every hour.
It fetches nothing itself and costs nothing on Cloudflare's free plan.

- **If it stops**, GitHub's timer still runs the hourly job every few hours, and the site shows its "not
  refreshed for more than three hours" notice in between.
- **Rebuilds.** Cloudflare Pages' free plan allows 500 rebuilds a month and hourly ones would need 744. So
  we check every hour, but an hourly check only rebuilds the site if the last rebuild was at least 100
  minutes ago: about every two hours, or 370 to 410 a month. The checks in between are saved with
  `[CF-Pages-Skip]` at the start of the commit message, which tells Cloudflare not to rebuild. That leaves
  room for about 90 changes to the site a month.
- **To check it is working**, run `npm run check:schedule`, or `npm run check:schedule -- 72` for the last
  three days. Cloudflare lists each run under Workers & Pages > rally-scheduler > Settings > Trigger Events.

To set it up, or to replace the token when it expires:

1. Sign in to GitHub and open
   [this form](https://github.com/settings/personal-access-tokens/new?name=Rally+hourly+timer&description=Lets+the+hourly+timer+start+the+data+job&target_name=adamhardman100&expires_in=366&actions=write).
   Under Repository access choose "Only select repositories", then `rally-gm`. Under Permissions there
   should be only Actions: Read and write (GitHub adds Metadata: Read-only itself). Press Generate token and
   copy it. The token can start, stop and rerun jobs in this one repository. It cannot change the code.
2. The first time only, run `npm run scheduler:deploy`. It may open a browser page to sign in to Cloudflare.
3. Run `npm run scheduler:token` and paste the token when it asks. Never put it in a file or a message.
4. Put a reminder in your calendar for a year's time, when the token expires. GitHub usually emails you too.

## Add another river

1. Find its management catchment number on the
   [Catchment Data Explorer](https://environment.data.gov.uk/catchment-planning/) (it is in the page address).
2. Copy the `irwell` entry in `pilot.config.json`, change the `id`, `name` and `eaManagementCatchmentId`, and
   set the water company's storm overflow feed address and annual return sheet name.
3. Run `npm run fetch:boundary`, `npm run fetch:overflows`, `npm run fetch:rainfall` and `npm run import:annual`.

No code changes are needed.

## Accounts and organising tools

People can join, sign campaigns, come to events, join a local group and follow places for
alerts; organisers and admins have their own screens. This part needs a Supabase database and
is switched off unless `.env` holds `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY`.
Every feature, how it is built and how to set a database up is in
[docs/organising-tools.md](docs/organising-tools.md).

## Hosting

Any static host works. On Cloudflare Pages: connect this repository, set the build command to
`npm run build` and the output directory to `dist`. The data workflow needs no secrets; the hourly timer
needs one (see [The hourly timer](#the-hourly-timer)).

## Before public launch

- [ ] Confirm the licence terms for the storm overflow feed on the Stream portal and update `src/lib/sources.ts`
- [ ] Have a data lead check the figures against United Utilities' own storm overflow map
- [ ] Choose a licence for this code
