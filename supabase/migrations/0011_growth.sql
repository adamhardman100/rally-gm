/**
 * Growth over time. Once a week's figures are taken they stay, so the Report can show how each
 * branch has grown: how many contacts, supporters, members and active members there were at
 * the end of each week, and how many joined, turned up and signed during it.
 *
 * The timer takes the figures about once a day for the week in progress and once more when the
 * week has ended. The first twelve weeks are worked out from the dates already held.
 */

create table public.growth_snapshots (
  week date not null,        -- the Monday the week starts
  branch_key text not null,  -- a branch id, 'none' for people in no branch, or 'all'
  contacts integer not null,
  supporters integer not null,
  members integer not null,  -- includes active members
  actives integer not null,
  joiners integer not null,
  attendance integer not null,
  signatures integer not null,
  taken_at timestamptz not null default now(),
  primary key (week, branch_key)
);
alter table public.growth_snapshots enable row level security;
revoke all on public.growth_snapshots from anon, authenticated;

/**
 * Internal: take (or retake) the figures for the week starting p_week, for every branch, for
 * people in no branch, and for everyone. Headcounts are as at the end of the week, or now if
 * the week is not over. Worked out from dates, so a stage set by hand is not reflected.
 */
create function public.take_growth_snapshot(p_week date) returns void
language sql security definer set search_path = '' as $$
  with span as (select p_week::timestamptz as a, least(p_week::timestamptz + interval '7 days', now()) as z),
  keys as (select id as k from public.branches union all select 'none' union all select 'all'),
  who as (select k.k, p.* from keys k join public.people p on k.k = 'all' or (k.k = 'none' and p.branch_id is null) or p.branch_id = k.k)
  insert into public.growth_snapshots (week, branch_key, contacts, supporters, members, actives, joiners, attendance, signatures, taken_at)
  select p_week, k.k,
    (select count(*) from who w, span s where w.k = k.k and w.status = 'contact' and w.joined_at < s.z),
    (select count(*) from who w, span s where w.k = k.k and w.joined_at < s.z
      and (w.status = 'supporter' or (w.status = 'member' and coalesce(w.member_since, w.joined_at) >= s.z))),
    (select count(*) from who w, span s where w.k = k.k and w.status = 'member' and coalesce(w.member_since, w.joined_at) < s.z),
    (select count(*) from who w, span s where w.k = k.k and w.status = 'member' and coalesce(w.member_since, w.joined_at) < s.z and (
      exists (select 1 from public.signatures x where x.person_id = w.id and x.at < s.z and x.at > s.z - interval '6 months')
      or exists (select 1 from public.campaign_actions x where x.person_id = w.id and x.at < s.z and x.at > s.z - interval '6 months')
      or exists (select 1 from public.event_rsvps x join public.events e on e.id = x.event_id where x.person_id = w.id and x.attended and e.starts_at < s.z and e.starts_at > s.z - interval '6 months'))),
    (select count(*) from who w, span s where w.k = k.k and w.status <> 'contact' and w.joined_at >= s.a and w.joined_at < s.z),
    (select count(*) from who w, span s, public.event_rsvps x join public.events e on e.id = x.event_id where w.k = k.k and x.person_id = w.id and x.attended and e.starts_at >= s.a and e.starts_at < s.z),
    (select count(*) from who w, span s, public.signatures x where w.k = k.k and x.person_id = w.id and x.at >= s.a and x.at < s.z),
    now()
  from keys k
  on conflict (week, branch_key) do update set contacts = excluded.contacts, supporters = excluded.supporters, members = excluded.members, actives = excluded.actives,
    joiners = excluded.joiners, attendance = excluded.attendance, signatures = excluded.signatures, taken_at = excluded.taken_at
$$;

-- The last twelve weeks, from the dates already held.
select public.take_growth_snapshot(w::date) from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '7 days') w;

/** The weekly figures for one branch (an organiser's own), for people in no branch, or for everyone (admins). Up to a year. */
create function public.org_growth(p_branch text default null) returns table (week date, contacts integer, supporters integer, members integer, actives integer, joiners integer, attendance integer, signatures integer)
language sql stable security definer set search_path = '' as $$
  select g.week, g.contacts, g.supporters, g.members, g.actives, g.joiners, g.attendance, g.signatures
  from public.growth_snapshots g
  where g.branch_key = coalesce(p_branch, 'all')
    and case when p_branch is null or p_branch = 'none' then public.is_admin() else public.can_organise(p_branch) end
    and g.week > current_date - 365
  order by g.week
$$;

-- The timer now also takes the weekly figures.
create or replace function public.run_extra_automations(p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.automations;
  pr public.proposals;
  r record;
  msg bigint;
  n integer;
  counts jsonb := '{}'::jsonb;
  wk date;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;

  -- The weekly growth figures, about once a day and only for the real date, never a pretend one.
  -- The first run of a new week also takes last week's figures one final time.
  if abs(extract(epoch from p_now - now())) < 3600 then
    wk := date_trunc('week', now())::date;
    if not exists (select 1 from public.growth_snapshots g where g.week = wk - 7 and g.taken_at >= wk) then perform public.take_growth_snapshot(wk - 7); end if;
    if not exists (select 1 from public.growth_snapshots g where g.week = wk and g.taken_at > now() - interval '20 hours') then perform public.take_growth_snapshot(wk); end if;
  end if;

  -- Fix the totals of votes that have closed, by the real clock: a pretend date never closes a vote.
  update public.proposals p set result = jsonb_build_object(
    'yes', (select count(*) from public.votes v where v.proposal_id = p.id and v.choice = 'yes'),
    'no', (select count(*) from public.votes v where v.proposal_id = p.id and v.choice = 'no'),
    'abstain', (select count(*) from public.votes v where v.proposal_id = p.id and v.choice = 'abstain'),
    'eligible', public.proposal_electorate(p))
  where p.status = 'published' and p.closes_at <= now() and p.result is null;

  select * into a from public.automations where id = 'vote-reminder' and is_on;
  if a.id is not null then
    n := 0;
    for pr in select * from public.proposals x where x.status = 'published' and x.opens_at <= p_now and x.closes_at > p_now and x.closes_at <= p_now + make_interval(days => a.wait_days) loop
      msg := null;
      for r in
        select m.id from public.people m
        where m.status = 'member' and (pr.branch_id is null or m.branch_id = pr.branch_id)
          and not exists (select 1 from public.votes v where v.proposal_id = pr.id and v.person_id = m.id)
          and not exists (select 1 from public.automation_runs z where z.automation_id = a.id and z.person_id = m.id and z.ref = pr.id::text)
      loop
        msg := public.auto_send(a.id, r.id, pr.id::text, p_now, msg, replace(a.subject, '{proposal}', pr.title),
          replace(replace(a.body, '{proposal}', pr.title), '{closes}', to_char(pr.closes_at at time zone 'Europe/London', 'FMDay FMDD FMMonth, HH24:MI')),
          'Automation: ' || a.name || ', ' || pr.title, pr.branch_id);
      end loop;
      n := n + coalesce((select count(*) from public.message_sends s where s.message_id = msg), 0);
    end loop;
    counts := counts || jsonb_build_object(a.name, n);
  end if;

  -- A thank-you to the member whose invite link someone joined through. Never names who joined.
  select * into a from public.automations where id = 'recruit-thanks' and is_on;
  if a.id is not null then
    msg := null;
    -- One email per member per run, however many joined through their link since the last one.
    for r in
      select x.recruited_by, array_agg(x.id::text order by x.joined_at) as recruits from public.people x
      where x.recruited_by is not null and x.joined_at <= p_now and x.joined_at > p_now - interval '30 days'
        and not exists (select 1 from public.automation_runs z where z.automation_id = a.id and z.person_id = x.recruited_by and z.ref = x.id::text)
      group by x.recruited_by
    loop
      msg := public.auto_send(a.id, r.recruited_by, r.recruits[1], p_now, msg, a.subject, a.body, 'Automation: ' || a.name, null);
      insert into public.automation_runs (automation_id, person_id, at, outcome, ref)
      select a.id, r.recruited_by, p_now, 'covered by the same email', u from unnest(r.recruits[2:]) u;
    end loop;
    counts := counts || jsonb_build_object(a.name, coalesce((select count(*) from public.message_sends s where s.message_id = msg), 0));
  end if;
  return counts;
end $$;

revoke execute on function public.take_growth_snapshot(date), public.org_growth(text) from public, anon, authenticated;
grant execute on function public.org_growth(text) to authenticated;
