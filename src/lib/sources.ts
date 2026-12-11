// Every dataset the site uses. The Sources page and the footers under each chart
// are built from this list, so a new dataset must be added here first.
import { readSourceMeta } from '../../pipeline/lib/io.ts';
import { HOUR } from '../../pipeline/lib/time.ts';

export interface Source {
  key: string; // matches the prefix the fetcher records under in data/source-meta.json
  name: string;
  publisher: string;
  url: string;
  gives: string;
  refresh: string;
  staleAfterHours: number | null; // null = imported by hand, never auto-stale
  licence: string;
  attribution: string;
  caveat?: string;
}

export const SOURCES: Source[] = [
  {
    key: 'overflows-live',
    name: 'Storm overflow activity (near real time)',
    publisher: 'United Utilities, via the Stream water data portal',
    url: 'https://www.streamwaterdata.co.uk/',
    gives: 'Whether each storm overflow is spilling now, and when it last started and stopped.',
    refresh: 'Hourly',
    staleAfterHours: 3,
    licence: 'Open data published through Stream. Licence terms to be confirmed before public launch.',
    attribution: 'Storm overflow data from United Utilities via Stream.',
    caveat:
      'Unvalidated. Monitors can misreport, and a reported spill is not always sewage reaching the river. We check hourly, so short spills between checks can be missed.',
  },
  {
    key: 'ea-edm-annual',
    name: 'Event Duration Monitoring annual return',
    publisher: 'Environment Agency',
    url: 'https://www.data.gov.uk/dataset/event-duration-monitoring-storm-overflows-annual-returns',
    gives: 'Validated spill counts and total hours for every storm overflow, for a full calendar year.',
    refresh: 'Yearly, each spring',
    staleAfterHours: null,
    licence: 'Open Government Licence v3.0',
    attribution: 'Contains Environment Agency information licensed under the Open Government Licence v3.0.',
    caveat: 'Spills are counted with the Environment Agency 12/24-hour method, so they are not directly comparable with our live event counts.',
  },
  {
    key: 'ea-rainfall',
    name: 'Rainfall from the real-time flood-monitoring API',
    publisher: 'Environment Agency',
    url: 'https://environment.data.gov.uk/flood-monitoring/doc/rainfall',
    gives: 'Daily rainfall, averaged across the gauges inside the catchment.',
    refresh: 'Daily',
    staleAfterHours: 48,
    licence: 'Open Government Licence v3.0',
    attribution: 'This uses Environment Agency rainfall data from the real-time data API (Beta).',
    caveat: 'An average of a few gauges. Local downpours can be much heavier than the catchment figure.',
  },
  {
    key: 'ea-catchments',
    name: 'Catchment Data Explorer boundaries',
    publisher: 'Environment Agency',
    url: 'https://environment.data.gov.uk/catchment-planning/',
    gives: 'The catchment boundary and river lines, used to decide which overflows belong to a river.',
    refresh: 'When boundaries change',
    staleAfterHours: null,
    licence: 'Open Government Licence v3.0',
    attribution: 'Contains Environment Agency information licensed under the Open Government Licence v3.0.',
  },
];

export interface SourceState {
  source: Source;
  lastSuccess: number | null;
  ok: boolean; // false = show "data unavailable" instead of numbers
}

/** Whether a source has data fresh enough to publish, as of build time. */
export function sourceState(key: string, areaId: string, now: number): SourceState {
  const source = SOURCES.find((s) => s.key === key)!;
  const status = readSourceMeta()[`${key}/${areaId}`];
  const lastSuccess = status?.lastSuccess ? Date.parse(status.lastSuccess) : null;
  const fresh = source.staleAfterHours === null || (lastSuccess !== null && now - lastSuccess < source.staleAfterHours * HOUR);
  return { source, lastSuccess, ok: lastSuccess !== null && fresh };
}
