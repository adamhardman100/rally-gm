// Every dataset the site uses. The Sources page and the footers under each chart
// are built from this list, so a new dataset must be added here first.
import { readSourceMeta } from '../../pipeline/lib/io.ts';
import { HOUR } from '../../pipeline/lib/time.ts';

export interface Source {
  key: string; // matches the prefix the fetcher records under in data/source-meta.json
  scope: 'catchment' | 'company' | 'all'; // fetched once per river catchment, per water company, or once for the whole site
  name: string;
  publisher: string;
  url: string;
  gives: string;
  refresh: string;
  staleAfterHours: number | null; // null = imported by hand, never auto-stale
  live?: boolean; // true = looked up by the visitor's browser when they search, not fetched by us
  licence: string;
  attribution: string;
  caveat?: string;
}

export const SOURCES: Source[] = [
  {
    key: 'overflows-live',
    scope: 'catchment',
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
    key: 'overflows-all',
    scope: 'company',
    name: 'Storm overflow activity across England (near real time)',
    publisher: 'The nine English water and sewerage companies, via the Stream water data portal',
    url: 'https://www.streamwaterdata.co.uk/',
    gives: 'Whether each storm overflow in England is spilling now, and when it last started and stopped. Used for the map.',
    refresh: 'Hourly',
    staleAfterHours: 3,
    licence: 'Open data published through Stream. Licence terms to be confirmed before public launch.',
    attribution: 'Storm overflow data from Anglian Water, Northumbrian Water, Severn Trent, Southern Water, South West Water, Thames Water, United Utilities, Wessex Water and Yorkshire Water via Stream.',
    caveat:
      'Unvalidated. Monitors can misreport, and a reported spill is not always sewage reaching the river. We check hourly. "Spilled in the last 7 days" uses the latest spill each company reports for an overflow.',
  },
  {
    key: 'ea-edm-names',
    scope: 'all',
    name: 'Storm overflow names from the annual return',
    publisher: 'Environment Agency',
    url: 'https://www.data.gov.uk/dataset/event-duration-monitoring-storm-overflows-annual-returns',
    gives: 'The name of each storm overflow, matched to the live feeds by its id.',
    refresh: 'Yearly, each spring',
    staleAfterHours: null,
    licence: 'Open Government Licence v3.0',
    attribution: 'Contains Environment Agency information licensed under the Open Government Licence v3.0.',
  },
  {
    key: 'ea-edm-annual',
    scope: 'catchment',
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
    scope: 'catchment',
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
    scope: 'catchment',
    name: 'Catchment Data Explorer boundaries',
    publisher: 'Environment Agency',
    url: 'https://environment.data.gov.uk/catchment-planning/',
    gives: 'The catchment boundary and river lines, used to decide which overflows belong to a river.',
    refresh: 'When boundaries change',
    staleAfterHours: null,
    licence: 'Open Government Licence v3.0',
    attribution: 'Contains Environment Agency information licensed under the Open Government Licence v3.0.',
  },
  {
    key: 'ons-boundaries',
    scope: 'all',
    name: 'Local authority district boundaries',
    publisher: 'Office for National Statistics',
    url: 'https://geoportal.statistics.gov.uk/',
    gives: 'The outline of each council area on the map.',
    refresh: 'When boundaries change',
    staleAfterHours: null,
    licence: 'Open Government Licence v3.0',
    attribution:
      'Source: Office for National Statistics licensed under the Open Government Licence v3.0. Contains OS data © Crown copyright and database right 2024.',
  },
  {
    key: 'defra-flytipping',
    scope: 'all',
    name: 'Fly-tipping statistics for England',
    publisher: 'Defra',
    url: 'https://www.gov.uk/government/statistics/fly-tipping-statistics-for-england',
    gives: 'Fly-tipping incidents and enforcement actions reported by each council, by financial year.',
    refresh: 'Checked monthly; new figures once a year',
    staleAfterHours: null,
    licence: 'Open Government Licence v3.0',
    attribution: 'Contains public sector information from Defra, licensed under the Open Government Licence v3.0.',
    caveat:
      'Councils count incidents in different ways, and some changed method partway through. Compare a council with its own past, not with its neighbours.',
  },
  {
    key: 'orr-stations',
    scope: 'all',
    name: 'Performance at stations (tables 3130a and 3130b)',
    publisher: 'Office of Rail and Road',
    url: 'https://dataportal.orr.gov.uk/statistics/performance/performance-at-stations',
    gives: 'For every station: the share of trains cancelled and the share arriving within 3 minutes of the timetable, every four weeks.',
    refresh: 'Checked weekly; new figures every four weeks',
    staleAfterHours: 24 * 21,
    licence: 'Open Government Licence v3.0',
    attribution: 'Contains public sector information from the Office of Rail and Road, licensed under the Open Government Licence v3.0.',
    caveat:
      'Published a few weeks after each period ends, and the latest period is provisional. Trains removed from the timetable in advance are not counted as cancelled.',
  },
  {
    key: 'naptan-stations',
    scope: 'all',
    name: 'National Public Transport Access Nodes (NaPTAN)',
    publisher: 'Department for Transport',
    url: 'https://beta-naptan.dft.gov.uk/',
    gives: 'Where each railway station is, so it can be placed on the map and in a council area.',
    refresh: 'With the station figures',
    staleAfterHours: null,
    licence: 'Open Government Licence v3.0',
    attribution: 'Contains public sector information from the Department for Transport, licensed under the Open Government Licence v3.0.',
  },
  {
    key: 'parliament-mps',
    scope: 'all',
    name: 'Members of Parliament',
    publisher: 'UK Parliament',
    url: 'https://members.parliament.uk/',
    gives: 'Each MP, their party and their constituency, for "Who represents you".',
    refresh: 'Weekly',
    staleAfterHours: 24 * 21,
    licence: 'Open Parliament Licence v3.0',
    attribution: 'Contains Parliamentary information licensed under the Open Parliament Licence v3.0.',
    caveat: 'A seat can be vacant for a few weeks before a by-election. Councillors are not listed because there is no single open list for England.',
  },
  {
    key: 'police-uk',
    scope: 'all',
    name: 'Street-level crime and antisocial behaviour',
    publisher: 'Police.uk (Home Office)',
    url: 'https://data.police.uk/',
    gives: 'Crimes and antisocial behaviour reported within a mile of a postcode, for the latest month published.',
    refresh: 'Monthly by the police; looked up when you search',
    staleAfterHours: null,
    live: true,
    licence: 'Open Government Licence v3.0',
    attribution: 'Contains public sector information from Police.uk licensed under the Open Government Licence v3.0.',
    caveat:
      'Only crimes reported to the police. Locations are moved to a nearby anonymised point, so counts for one street are approximate. Greater Manchester Police does not supply street-level figures. Published about two months in arrears.',
  },
  {
    key: 'ofgem-price-cap',
    scope: 'all',
    name: 'Energy price cap unit rates and standing charges',
    publisher: 'Ofgem',
    url: 'https://www.ofgem.gov.uk/information-consumers/energy-advice-households/get-energy-price-cap-standing-charges-and-unit-rates-region',
    gives: 'The maximum unit rates and standing charges for our region on a standard variable tariff.',
    refresh: 'Weekly; the cap changes every three months',
    staleAfterHours: 24 * 21,
    licence: 'Open Government Licence v3.0',
    attribution: 'Contains public sector information from Ofgem, licensed under the Open Government Licence v3.0.',
    caveat:
      'Rates are for Direct Debit customers on a single-rate meter. The cap limits the price of each unit, not your total bill.',
  },
];

export interface SourceState {
  source: Source;
  lastSuccess: number | null;
  ok: boolean; // false = show "data unavailable" instead of numbers
}

/** Whether a source has data fresh enough to publish, as of build time. */
export function sourceState(key: string, areaId: string | null, now: number): SourceState {
  areaId ??= 'all';
  const source = SOURCES.find((s) => s.key === key)!;
  const status = readSourceMeta()[`${key}/${areaId}`];
  const lastSuccess = status?.lastSuccess ? Date.parse(status.lastSuccess) : null;
  const fresh = source.staleAfterHours === null || (lastSuccess !== null && now - lastSuccess < source.staleAfterHours * HOUR);
  return { source, lastSuccess, ok: lastSuccess !== null && fresh };
}
