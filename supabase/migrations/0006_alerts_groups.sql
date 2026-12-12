/**
 * Alerts from the open data, the timer that runs everything, local groups and interests.
 *
 * Alerts: a person chooses to follow a station or a storm overflow. The database reads one
 * public file from the Rally site (data/alerts.json: what is spilling now, and each station's
 * latest four weeks) and emails the people who follow something in it. Only open data comes in;
 * nothing about any person goes out.
 *
 * The timer: one hourly job (pg_cron) fetches that file and runs every automation, so nobody
 * has to press "Run automations now". An admin switches it on and off.
 *
 * Local groups: members in one council area, with a convener. Interests: what a person says
 * they care about most. Both can be used as filters and as email audiences.
 */

create extension if not exists http with schema extensions;
create extension if not exists pg_cron;

-- ---- Settings and the copy of the open data -----------------------------------
create table public.settings (key text primary key, value text not null);
insert into public.settings (key, value) values
  ('feed_url', 'https://rally-gm.pages.dev/data/alerts.json'),
  ('station_alert_pct', '6'),  -- a station's month is "bad" at this share of trains cancelled
  ('alerts_per_week', '3');    -- nobody gets more alert emails than this in seven days

create table public.open_data (
  id boolean primary key default true check (id), -- one row only
  fetched_at timestamptz not null,
  body jsonb not null
);
-- When each spilling overflow was first seen spilling, so one spill means one alert.
create table public.spills_seen (overflow_id text primary key, since timestamptz not null);

alter table public.settings enable row level security;
alter table public.open_data enable row level security;
alter table public.spills_seen enable row level security;
revoke all on public.settings, public.open_data, public.spills_seen from anon, authenticated;

-- The timer has no signed-in person. It marks its own transaction as the system, which no
-- request from the site can do: those always arrive as the "authenticator" database user.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select (coalesce(current_setting('rally.system', true), '') = 'on' and session_user <> 'authenticator')
    or exists (select 1 from public.roles where person_id = public.my_person_id() and role = 'admin' and ended_at is null)
$$;

-- ---- Following things ---------------------------------------------------------
alter table public.follows drop constraint follows_kind_check;
delete from public.follows where kind = 'river';
alter table public.follows add constraint follows_kind_check check (kind in ('station', 'overflow'));
alter table public.follows add column at timestamptz not null default now();

/**
 * Follow or stop following a station or an overflow. The first follow records that the person
 * agreed to alert emails, with the wording they saw.
 */
create function public.set_follow(p_kind text, p_ref text, p_on boolean, p_wording_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  if p_kind not in ('station', 'overflow') or p_ref !~ '^[A-Za-z0-9_-]{1,80}$' then raise exception 'Unrecognised place'; end if;
  if not p_on then
    delete from public.follows where person_id = me and kind = p_kind and ref = p_ref;
    return;
  end if;
  if (select count(*) from public.follows where person_id = me) >= 12 then raise exception 'You can follow 12 places at most. Stop following one first.'; end if;
  insert into public.follows (person_id, kind, ref) values (me, p_kind, p_ref) on conflict do nothing;
  if coalesce((select c.state from public.consents c where c.person_id = me and c.channel = 'email' and c.purpose = 'area_alerts' order by c.at desc limit 1), 'out') <> 'in' then
    insert into public.consents (person_id, channel, purpose, state, source, wording_version) values (me, 'email', 'area_alerts', 'in', 'account page', p_wording_version);
  end if;
end $$;

/** Stop every alert at once. */
create function public.stop_alerts() returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  delete from public.follows where person_id = me;
  insert into public.consents (person_id, channel, purpose, state, source, wording_version) values (me, 'email', 'area_alerts', 'out', 'account page', 'stop-alerts-v1');
end $$;

create function public.alerts_ok(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select c.state = 'in' from public.consents c where c.person_id = p_person and c.channel = 'email' and c.purpose = 'area_alerts' order by c.at desc limit 1), false)
    and not exists (select 1 from public.suppressions s join public.people p on p.id = p_person where s.email_hash = public.email_hash(p.email))
$$;

-- The link at the foot of any email now stops alerts as well as news.
create or replace function public.unsubscribe(p_token uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare who uuid;
begin
  update public.message_sends set status = 'unsubscribed' where unsubscribe_token = p_token returning person_id into who;
  if who is null then return false; end if;
  insert into public.consents (person_id, channel, purpose, state, source, wording_version) values
    (who, 'email', 'news', 'out', 'unsubscribe link', 'unsubscribe-v1'), (who, 'email', 'area_alerts', 'out', 'unsubscribe link', 'unsubscribe-v1');
  delete from public.follows where person_id = who;
  return true;
end $$;

-- ---- Reading the open data ----------------------------------------------------

/** Internal: store a copy of the feed and note which overflows have started or stopped spilling. */
create function public.ingest_open_data(p_feed jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(p_feed -> 'spilling') <> 'object' or jsonb_typeof(p_feed -> 'stations') <> 'object' then raise exception 'That is not the Rally alerts file'; end if;
  insert into public.open_data (id, fetched_at, body) values (true, now(), p_feed)
  on conflict (id) do update set fetched_at = excluded.fetched_at, body = excluded.body;
  delete from public.spills_seen s where not (p_feed -> 'spilling') ? s.overflow_id;
  insert into public.spills_seen (overflow_id, since)
  select e.key, coalesce(to_timestamp((e.value ->> 2)::double precision / 1000), now()) from jsonb_each(p_feed -> 'spilling') e
  on conflict do nothing;
end $$;

/** Internal: fetch the feed from the Rally site. Sends nothing but the request itself. */
create function public.fetch_open_data() returns void
language plpgsql security definer set search_path = '' as $$
declare
  url text := (select value from public.settings where key = 'feed_url');
  code integer;
  content text;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '20');
  select r.status, r.content into code, content from extensions.http_get(url) r;
  if code <> 200 then raise exception 'The open data file answered % instead of 200', code; end if;
  if left(ltrim(content), 1) <> '{' then raise exception 'There is no open data file at that address yet'; end if;
  perform public.ingest_open_data(content::jsonb);
end $$;

-- ---- Alert automations --------------------------------------------------------
alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check check (kind in ('email', 'task', 'summary', 'alert'));
insert into public.automations (id, name, what, kind, wait_days, needs_consent, subject, body, is_on) values
  ('alert-spill', 'Spill alert', 'When a storm overflow someone follows starts spilling: one email listing every new spill. Only to people who chose to follow it.', 'alert', 0, false, 'Sewage is spilling near you',
   E'Hi {name},\n\nA storm overflow you follow is spilling sewage right now:\n\n{list}\n\nSee it on the map: {site}/\nReport pollution you can see or smell to the Environment Agency, free, any time: 0800 80 70 60\n\nThis is unvalidated live data from the water company.\n\nRally', true),
  ('alert-station', 'Bad month at a station', 'When the latest four weeks at a station someone follows were bad for cancellations: one email per station per period.', 'alert', 0, false, 'A bad four weeks at your station',
   E'Hi {name},\n\nThe latest figures are in for a station you follow:\n\n{list}\n\nIf you were delayed, you are owed money back. Claim Delay Repay: {site}/trains/\n\nRally', true);

/** Internal: send the alerts the stored open data calls for. */
create function public.run_alert_automations(p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  feed jsonb := (select body from public.open_data);
  cap integer := (select value::integer from public.settings where key = 'alerts_per_week');
  bad numeric := (select value::numeric from public.settings where key = 'station_alert_pct');
  a public.automations;
  r record;
  msg bigint;
  n integer;
  counts jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if feed is null then return jsonb_build_object('Spill alert', 0, 'Bad month at a station', 0); end if;

  for a in select * from public.automations where is_on and kind = 'alert' order by id loop
    n := 0;
    msg := null;
    for r in
      select x.person_id, string_agg(x.line, E'\n' order by x.line) as list, array_agg(x.ref) as refs
      from (
        select f.person_id, f.ref || '@' || s.since::text as ref,
          '- ' || (feed -> 'spilling' -> f.ref ->> 0) || coalesce(nullif(', into ' || (feed -> 'spilling' -> f.ref ->> 1), ', into '), '')
            || ', since ' || to_char(s.since at time zone 'Europe/London', 'FMDD FMMonth HH24:MI') as line
        from public.follows f join public.spills_seen s on s.overflow_id = f.ref
        where a.id = 'alert-spill' and f.kind = 'overflow' and (feed -> 'spilling') ? f.ref
        union all
        select f.person_id, f.ref || '@' || (feed ->> 'period'),
          '- ' || (feed -> 'stations' -> f.ref ->> 0) || ': ' || (feed -> 'stations' -> f.ref ->> 1) || '% of trains cancelled in ' || coalesce(feed ->> 'periodName', 'the latest four weeks')
            || coalesce(' (England: ' || round((feed ->> 'englandCancelled')::numeric, 1) || '%)', '')
        from public.follows f
        where a.id = 'alert-station' and f.kind = 'station' and (feed -> 'stations' -> f.ref ->> 1)::numeric >= bad
      ) x
      where not exists (select 1 from public.automation_runs z where z.automation_id = a.id and z.person_id = x.person_id and z.ref = x.ref)
      group by x.person_id
    loop
      if not public.alerts_ok(r.person_id) then
        insert into public.automation_runs (automation_id, person_id, at, outcome, ref) select a.id, r.person_id, p_now, 'skipped: no consent', u from unnest(r.refs) u;
      elsif (select count(distinct z.at) from public.automation_runs z join public.automations y on y.id = z.automation_id
          where z.person_id = r.person_id and y.kind = 'alert' and z.outcome = 'sent' and z.at > p_now - interval '7 days') >= cap then
        insert into public.automation_runs (automation_id, person_id, at, outcome, ref) select a.id, r.person_id, p_now, 'skipped: cap', u from unnest(r.refs) u;
      else
        if msg is null then
          insert into public.messages (subject, body, audience, automation_id, created_at) values (a.subject, a.body, 'Automation: ' || a.name, a.id, p_now) returning id into msg;
        end if;
        insert into public.message_sends (message_id, person_id, at, body_override) values (msg, r.person_id, p_now, replace(a.body, '{list}', r.list));
        insert into public.automation_runs (automation_id, person_id, at, outcome, ref) select a.id, r.person_id, p_now, 'sent', u from unnest(r.refs) u;
        n := n + 1;
      end if;
    end loop;
    counts := counts || jsonb_build_object(a.name, n);
  end loop;
  return counts;
end $$;

-- ---- One runner for everything, used by the button and by the timer -------------
drop function public.org_run_automations(timestamptz);

/** Internal: every automation, in order. */
create function public.run_all_automations(p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  was_on text[];
  core jsonb;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  -- The core runner treats every switched-on email automation as a welcome email, so hold the event ones back while it runs.
  select array_agg(id) into was_on from public.automations where is_on and id in ('event-3', 'event-1', 'event-thanks', 'event-missed', 'first-timer', 'gone-quiet', 'ten-members');
  update public.automations set is_on = false where id = any (coalesce(was_on, '{}'));
  core := public.run_core_automations(p_now);
  update public.automations set is_on = true where id = any (coalesce(was_on, '{}'));
  return core || public.run_event_automations(p_now) || public.run_alert_automations(p_now);
end $$;

create function public.org_run_automations(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  return public.run_all_automations(p_now);
end $$;

/**
 * What the hourly job calls. Works between 7am and 9pm UK time, so nobody is emailed at night.
 * A failed fetch does not stop the automations: they run on the last copy of the data.
 */
create function public.timer_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  hour integer := extract(hour from now() at time zone 'Europe/London');
  problem text;
  result jsonb;
begin
  if session_user = 'authenticator' then raise exception 'Not allowed'; end if;
  if hour < 7 or hour >= 21 then return jsonb_build_object('skipped', 'night'); end if;
  perform set_config('rally.system', 'on', true);
  begin
    perform public.fetch_open_data();
  exception when others then
    problem := sqlerrm;
  end;
  result := public.run_all_automations(now());
  -- The runner logs every run; from the timer, keep the log to runs that did something or went wrong.
  delete from public.audit_log where actor is null and action like 'ran automations%' and at = now();
  if problem is not null or exists (select 1 from jsonb_each_text(result) e where e.value <> '0') then
    insert into public.audit_log (actor, action, subject) values (null, 'timer ran' || coalesce(': could not fetch the open data (' || left(problem, 120) || ')', ''),
      (select string_agg(e.key || ' ' || e.value, ', ') from jsonb_each_text(result) e where e.value <> '0'));
  end if;
  return result || jsonb_build_object('fetch_problem', problem);
end $$;

-- ---- The admin's controls ----------------------------------------------------

/** Where the timer and the open data stand. */
create function public.org_timer() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare feed jsonb := (select body from public.open_data);
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'on', exists (select 1 from cron.job where jobname = 'rally-timer' and active),
    'last_run', (select max(d.start_time) from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'rally-timer'),
    'last_status', (select d.status || coalesce(': ' || nullif(d.return_message, ''), '') from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'rally-timer' order by d.start_time desc limit 1),
    'fetched_at', (select fetched_at from public.open_data),
    'spilling', (select count(*) from public.spills_seen),
    'pretend', coalesce((feed ->> 'pretend')::boolean, false),
    'period', feed ->> 'periodName',
    'following', (select count(distinct person_id) from public.follows),
    'feed_url', (select value from public.settings where key = 'feed_url'));
end $$;

create function public.org_set_timer(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if p_on then perform cron.schedule('rally-timer', '5 * * * *', 'select public.timer_tick()');
  elsif exists (select 1 from cron.job where jobname = 'rally-timer') then perform cron.unschedule('rally-timer');
  end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), case when p_on then 'switched the timer on' else 'switched the timer off' end, null);
end $$;

create function public.org_fetch_open_data() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  perform public.fetch_open_data();
end $$;

/** For testing: make the stored copy say an overflow is spilling, or a station had a bad month. Fetching again clears it. */
create function public.org_pretend_alert(p_kind text, p_ref text) returns void
language plpgsql security definer set search_path = '' as $$
declare feed jsonb := coalesce((select body from public.open_data), '{"spilling":{},"stations":{}}'::jsonb);
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if p_ref !~ '^[A-Za-z0-9_-]{1,80}$' then raise exception 'Unrecognised place'; end if;
  if p_kind = 'overflow' then
    feed := jsonb_set(feed, array['spilling', p_ref], jsonb_build_array('Pretend overflow ' || p_ref, 'a pretend river', null));
  elsif p_kind = 'station' then
    feed := jsonb_set(feed, array['stations', p_ref], jsonb_build_array(coalesce(feed -> 'stations' -> p_ref ->> 0, p_ref), 25, 40))
      || jsonb_build_object('period', 'pretend ' || now()::text, 'periodName', 'a pretend month');
  else raise exception 'Unrecognised kind';
  end if;
  perform public.ingest_open_data(feed || '{"pretend":true}'::jsonb);
end $$;

-- ---- Interests ----------------------------------------------------------------
alter table public.people add column interests text[] not null default '{}';

create function public.set_my_interests(p_interests text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_person_id() is null then raise exception 'Not signed in'; end if;
  if not coalesce(p_interests, '{}') <@ array['trains', 'rivers', 'streets', 'housing', 'health', 'schools', 'safety', 'bills'] then raise exception 'Unrecognised interest'; end if;
  update public.people set interests = (select coalesce(array_agg(distinct i), '{}') from unnest(p_interests) i), updated_at = now() where id = public.my_person_id();
end $$;

-- ---- Local groups -------------------------------------------------------------
create table public.groups (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 3 and 80),
  about text not null default '' check (length(about) <= 600),
  council_code text not null check (council_code ~ '^E0[6-9][0-9]{6}$'),
  branch_id text references public.branches (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now()
);
create table public.group_members (
  group_id bigint not null references public.groups (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  convener boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (group_id, person_id)
);
create index group_members_person on public.group_members (person_id);

alter table public.groups enable row level security;
alter table public.group_members enable row level security;
revoke all on public.groups, public.group_members from anon, authenticated;
grant select on public.groups to anon, authenticated;
grant select on public.group_members to authenticated;
create policy "Open groups are public" on public.groups for select using (status = 'open');
create policy "Read your own group memberships" on public.group_members for select to authenticated
  using (person_id in (select id from public.people where auth_user_id = (select auth.uid())));

/** How many members each open group has. Counts only. */
create function public.group_counts() returns table (group_id bigint, members bigint)
language sql stable security definer set search_path = '' as $$
  select g.id, count(m.person_id) from public.groups g left join public.group_members m on m.group_id = g.id where g.status = 'open' group by g.id
$$;

create function public.join_group(p_group bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare me public.people;
begin
  select * into me from public.people where id = public.my_person_id();
  if me.id is null then raise exception 'Not signed in'; end if;
  if me.status <> 'member' then raise exception 'Local groups are for members. Become a member first, from your account page.'; end if;
  if not exists (select 1 from public.groups where id = p_group and status = 'open') then raise exception 'This group is not open'; end if;
  insert into public.group_members (group_id, person_id) values (p_group, me.id) on conflict do nothing;
end $$;

create function public.leave_group(p_group bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_person_id() is null then raise exception 'Not signed in'; end if;
  delete from public.group_members where group_id = p_group and person_id = public.my_person_id();
end $$;

create function public.org_groups() returns table (id bigint, name text, about text, council_code text, branch_id text, status text, members bigint, conveners text)
language sql stable security definer set search_path = '' as $$
  select g.id, g.name, g.about, g.council_code, g.branch_id, g.status,
    (select count(*) from public.group_members m where m.group_id = g.id),
    (select string_agg(coalesce(p.name, 'No name yet'), ', ') from public.group_members m join public.people p on p.id = m.person_id where m.group_id = g.id and m.convener)
  from public.groups g where public.can_organise(g.branch_id) order by g.name
$$;

/** Create a group (p_id empty) or change one. The branch follows from the council area. */
create function public.org_save_group(p_id bigint, p_name text, p_about text, p_council text, p_status text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  branch text := (select branch_id from public.branch_councils where council_code = p_council);
  out_id bigint;
begin
  if not public.can_organise(branch) then raise exception 'Not allowed'; end if;
  if p_id is null then
    insert into public.groups (name, about, council_code, branch_id, status) values (trim(p_name), trim(coalesce(p_about, '')), p_council, branch, coalesce(p_status, 'open')) returning id into out_id;
  else
    update public.groups set name = trim(p_name), about = trim(coalesce(p_about, '')), council_code = p_council, branch_id = branch, status = coalesce(p_status, 'open')
    where id = p_id and public.can_organise(branch_id) returning id into out_id;
    if out_id is null then raise exception 'Not found'; end if;
  end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'saved group', out_id::text);
  return out_id;
end $$;

/** Put a person in a group, take them out, or make them a convener. A convener is a named contact, not an organiser: it gives no access to anyone's details. */
create function public.org_set_group_member(p_group bigint, p_person uuid, p_in boolean, p_convener boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.groups g where g.id = p_group and public.can_organise(g.branch_id))
    or not exists (select 1 from public.people p where p.id = p_person and public.can_organise(p.branch_id)) then raise exception 'Not found'; end if;
  if not p_in then
    delete from public.group_members where group_id = p_group and person_id = p_person;
  else
    insert into public.group_members (group_id, person_id, convener) values (p_group, p_person, coalesce(p_convener, false))
    on conflict (group_id, person_id) do update set convener = excluded.convener;
  end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'changed group ' || p_group || ' membership', p_person::text);
end $$;

-- The tag filter now also takes "interest:rivers" and "group:12", so both work as filters,
-- saved filters and email audiences without changing any other function.
create or replace function public.org_matching(p_branch text, p_status text, p_stage text, p_council text, p_campaign text, p_search text, p_tag text)
returns setof public.people
language sql stable security definer set search_path = '' as $$
  select p.* from public.people p
  where public.can_organise(p.branch_id)
    and (p_branch is null or (p_branch = 'none' and p.branch_id is null) or p.branch_id = p_branch)
    and (p_status is null or p.status = p_status)
    and (p_stage is null or public.stage_of(p) = p_stage)
    and (p_council is null or p.council_code = p_council)
    and (p_campaign is null or exists (select 1 from public.signatures s where s.person_id = p.id and s.campaign_id = p_campaign))
    and (p_tag is null
      or (p_tag like 'interest:%' and substr(p_tag, 10) = any (p.interests))
      or (p_tag like 'group:%' and exists (select 1 from public.group_members g where g.person_id = p.id and g.group_id::text = substr(p_tag, 7)))
      or exists (select 1 from public.person_tags t where t.person_id = p.id and t.tag_id = p_tag))
    and (p_search is null or p.name ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%' or p.ward ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%')
$$;

-- A person's own data now lists their groups.
create or replace function public.my_data() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'person', to_jsonb(p) - 'auth_user_id' - 'added_by',
    'stage', public.stage_of(p),
    'branch', (select to_jsonb(b) from public.branches b where b.id = p.branch_id),
    'consents', coalesce((select jsonb_agg(to_jsonb(c) - 'person_id' order by c.at) from public.consents c where c.person_id = p.id), '[]'::jsonb),
    'follows', coalesce((select jsonb_agg(jsonb_build_object('kind', f.kind, 'ref', f.ref, 'at', f.at)) from public.follows f where f.person_id = p.id), '[]'::jsonb),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'convener', gm.convener, 'joined_at', gm.joined_at))
      from public.group_members gm join public.groups g on g.id = gm.group_id where gm.person_id = p.id), '[]'::jsonb),
    'signatures', coalesce((select jsonb_agg(jsonb_build_object('campaign', s.campaign_id, 'title', c.title, 'at', s.at) order by s.at)
      from public.signatures s join public.campaigns c on c.id = s.campaign_id where s.person_id = p.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', e.id, 'title', e.title, 'starts_at', e.starts_at, 'place', e.place, 'attended', r.attended) order by e.starts_at)
      from public.event_rsvps r join public.events e on e.id = r.event_id where r.person_id = p.id), '[]'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('role', r.role, 'branch_id', r.branch_id, 'granted_at', r.granted_at)) from public.roles r where r.person_id = p.id and r.ended_at is null), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(t.name) from public.person_tags pt join public.tags t on t.id = pt.tag_id where pt.person_id = p.id), '[]'::jsonb),
    'notes_about_you', coalesce((select jsonb_agg(jsonb_build_object('at', n.at, 'text', n.text) order by n.at) from public.notes n where n.person_id = p.id), '[]'::jsonb),
    'emails_to_you', coalesce((select jsonb_agg(jsonb_build_object('subject', m.subject, 'at', ms.at, 'status', ms.status) order by ms.at)
      from public.message_sends ms join public.messages m on m.id = ms.message_id where ms.person_id = p.id and m.status = 'captured'), '[]'::jsonb)
  )
  from public.people p where p.auth_user_id = (select auth.uid())
$$;

revoke execute on function public.set_follow(text, text, boolean, text), public.stop_alerts(), public.alerts_ok(uuid), public.ingest_open_data(jsonb),
  public.fetch_open_data(), public.run_alert_automations(timestamptz), public.run_all_automations(timestamptz), public.org_run_automations(timestamptz),
  public.timer_tick(), public.org_timer(), public.org_set_timer(boolean), public.org_fetch_open_data(), public.org_pretend_alert(text, text),
  public.set_my_interests(text[]), public.group_counts(), public.join_group(bigint), public.leave_group(bigint), public.org_groups(),
  public.org_save_group(bigint, text, text, text, text), public.org_set_group_member(bigint, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.group_counts() to anon, authenticated;
grant execute on function public.set_follow(text, text, boolean, text), public.stop_alerts(), public.org_run_automations(timestamptz),
  public.org_timer(), public.org_set_timer(boolean), public.org_fetch_open_data(), public.org_pretend_alert(text, text),
  public.set_my_interests(text[]), public.join_group(bigint), public.leave_group(bigint), public.org_groups(),
  public.org_save_group(bigint, text, text, text, text), public.org_set_group_member(bigint, uuid, boolean, boolean) to authenticated;

/** The groups an organiser could put this person in, and whether they are in each. */
create function public.org_person_groups(p_person uuid) returns table (group_id bigint, name text, member boolean, convener boolean)
language sql stable security definer set search_path = '' as $$
  select g.id, g.name, m.person_id is not null, coalesce(m.convener, false)
  from public.people p join public.groups g on g.branch_id is not distinct from p.branch_id and g.status = 'open'
    left join public.group_members m on m.group_id = g.id and m.person_id = p.id
  where p.id = p_person and public.can_organise(p.branch_id) and public.can_organise(g.branch_id)
  order by (g.council_code = p.council_code) desc, g.name
$$;
revoke execute on function public.org_person_groups(uuid) from public, anon, authenticated;
grant execute on function public.org_person_groups(uuid) to authenticated;
