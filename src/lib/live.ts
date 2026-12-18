// Browser side: things looked up live when someone opens their area, straight from the
// publisher. Nothing is stored by us. Locations are rounded to about 100 metres first.

// ---- Flood warnings: Environment Agency real-time flood monitoring ----------------------

export interface FloodWarning {
  id: string; // the flood area's code, used in the Environment Agency's own page address
  severity: 1 | 2 | 3; // 1 severe flood warning, 2 flood warning, 3 flood alert
  area: string;
  water: string; // the river or sea it is about
  message: string;
  changed: string; // ISO time the warning last changed
}
export const FLOOD_WORDS: Record<FloodWarning['severity'], string> = { 1: 'Severe flood warning', 2: 'Flood warning', 3: 'Flood alert' };
export const FLOOD_KM = 5;

interface FloodItem {
  floodAreaID: string;
  severityLevel: number;
  description: string;
  message?: string;
  timeSeverityChanged?: string;
  timeMessageChanged?: string;
  floodArea?: { riverOrSea?: string };
}

/** The warnings still in force, worst first. Level 4 means "no longer in force". */
export function toFloodWarnings(items: FloodItem[]): FloodWarning[] {
  return items
    .filter((w) => w.severityLevel >= 1 && w.severityLevel <= 3)
    .map((w): FloodWarning => ({
      id: w.floodAreaID,
      severity: w.severityLevel as FloodWarning['severity'],
      area: w.description,
      water: w.floodArea?.riverOrSea ?? '',
      message: (w.message ?? '').trim(),
      changed: w.timeMessageChanged ?? w.timeSeverityChanged ?? '',
    }))
    .sort((a, b) => a.severity - b.severity);
}

/** The query for a point, rounded to 3 decimal places (about 100 metres). */
export const floodQuery = (lat: number, lon: number) => `lat=${lat.toFixed(3)}&long=${lon.toFixed(3)}&dist=${FLOOD_KM}`;

const floods = new Map<string, Promise<FloodWarning[] | null>>();
/** Flood warnings and alerts in force within `FLOOD_KM` of a point, worst first. Null if the service can't be reached. */
export function floodsNear(lat: number, lon: number): Promise<FloodWarning[] | null> {
  const query = floodQuery(lat, lon);
  if (!floods.has(query)) {
    floods.set(
      query,
      fetch(`https://environment.data.gov.uk/flood-monitoring/id/floods?${query}`)
        .then(async (res) => {
          if (!res.ok) return null;
          const { items } = (await res.json()) as { items?: FloodItem[] };
          return Array.isArray(items) ? toFloodWarnings(items) : null;
        })
        .catch(() => null),
    );
  }
  return floods.get(query)!;
}

// ---- How an MP voted: UK Parliament's Commons Votes service ----------------------------

export interface Vote {
  id: number; // division number in Parliament's votes service
  date: string; // ISO
  title: string;
  aye: boolean; // true = voted for, false = voted against
  ayes: number;
  noes: number;
}

interface MemberVote {
  MemberVotedAye: boolean;
  MemberVotedNo: boolean;
  MemberWasTeller: boolean;
  PublishedDivision: { DivisionId: number; Date: string; Title: string; AyeCount: number; NoCount: number };
}

/** Votes where the MP voted for or against, newest first as Parliament lists them. */
export function toVotes(rows: MemberVote[]): Vote[] {
  return rows
    .filter((r) => r.MemberVotedAye || r.MemberVotedNo)
    .map((r): Vote => ({ id: r.PublishedDivision.DivisionId, date: r.PublishedDivision.Date, title: r.PublishedDivision.Title, aye: r.MemberVotedAye, ayes: r.PublishedDivision.AyeCount, noes: r.PublishedDivision.NoCount }));
}

const votes = new Map<number, Promise<Vote[] | null>>();
/** The most recent votes an MP took part in, newest first. Null if the service can't be reached. */
export function recentVotes(memberId: number, take = 6): Promise<Vote[] | null> {
  if (!votes.has(memberId)) {
    votes.set(
      memberId,
      fetch(`https://commonsvotes-api.parliament.uk/data/divisions.json/membervoting?queryParameters.memberId=${memberId}&queryParameters.take=${take}`)
        .then(async (res) => {
          if (!res.ok) return null;
          const rows = (await res.json()) as MemberVote[];
          return Array.isArray(rows) ? toVotes(rows) : null;
        })
        .catch(() => null),
    );
  }
  return votes.get(memberId)!;
}
