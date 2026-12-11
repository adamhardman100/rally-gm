// Turns hourly snapshots of the storm overflow feed into a history of spill events.
//
// The feed only tells us each overflow's current status and its latest event,
// so history exists only from the first snapshot we took. If an overflow starts
// and stops more than once between two snapshots we only see the last one, so
// counts are a floor, not an exact figure.

export interface SpillEvent {
  id: string; // overflow id, e.g. UUP00367
  start: number; // ms since epoch
  end: number | null; // null while still spilling
  endEstimated?: boolean; // true when we never saw the real stop time
  firstSeen: number; // snapshot time we first recorded it
}

/** One overflow as reported by the feed. Status: 1 spilling, 0 not spilling, -1 monitor offline. */
export interface FeedRow {
  id: string;
  status: number;
  statusStart: number | null;
  eventStart: number | null;
  eventEnd: number | null;
}

export function mergeSnapshot(existing: SpillEvent[], rows: FeedRow[], now: number): SpillEvent[] {
  const events = existing.map((e) => ({ ...e }));
  const byKey = new Map(events.map((e) => [`${e.id}|${e.start}`, e]));
  const openById = new Map<string, SpillEvent[]>();
  for (const e of events) {
    if (e.end === null) openById.set(e.id, [...(openById.get(e.id) ?? []), e]);
  }

  for (const row of rows) {
    const start = row.eventStart ?? (row.status === 1 ? row.statusStart : null);

    // Close events we thought were ongoing but the feed has since moved on from.
    if (row.status !== -1) {
      for (const open of openById.get(row.id) ?? []) {
        if (open.start === start) continue;
        open.end = start !== null && start > open.start ? Math.min(start, now) : now;
        open.endEstimated = true;
      }
    }
    if (start === null || start > now) continue;

    const realEnd = row.eventEnd !== null && row.eventEnd >= start ? row.eventEnd : null;
    let end: number | null;
    let endEstimated = false;
    if (row.status === 1) {
      end = null;
    } else if (realEnd !== null) {
      end = realEnd;
    } else if (row.status === -1) {
      end = null; // monitor offline mid-event: leave open until it comes back
    } else {
      end = row.statusStart !== null && row.statusStart >= start ? row.statusStart : now;
      endEstimated = true;
    }

    const known = byKey.get(`${row.id}|${start}`);
    if (known) {
      if (row.status === -1 && known.end !== null) continue; // keep what we already know
      known.end = end;
      if (endEstimated) known.endEstimated = true;
      else delete known.endEstimated;
    } else {
      const e: SpillEvent = { id: row.id, start, end, firstSeen: now };
      if (endEstimated) e.endEstimated = true;
      events.push(e);
      byKey.set(`${row.id}|${start}`, e);
    }
  }

  return events.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

/** Hours of the event that fall inside [from, to). Ongoing events count up to `asOf`. */
export function hoursWithin(e: SpillEvent, from: number, to: number, asOf: number): number {
  const end = Math.min(e.end ?? asOf, to);
  const start = Math.max(e.start, from);
  return end > start ? (end - start) / 3_600_000 : 0;
}
