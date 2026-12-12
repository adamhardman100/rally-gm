/**
 * Events: meetings and actions people can say they are coming to, a phone check-in for
 * organisers, and the automations around them (reminders, thank-yous, "sorry we missed you",
 * a follow-up for first-timers, a nudge for people who have gone quiet, and an alert when an
 * area reaches ten members).
 *
 * Open events are public. Saying you are coming needs an account. Who is coming is only ever
 * visible to the organisers of that branch.
 */

create table public.events (
  id bigint generated always as identity primary key,
  branch_id text references public.branches (id) on delete set null, -- empty for all of Rally
  title text not null check (length(title) between 3 and 120),
  details text not null default '' check (length(details) <= 2000),
  place text not null check (length(place) between 2 and 200),
  starts_at timestamptz not null,
  capacity integer check (capacity > 0),
  members_only boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'open', 'cancelled')),
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.event_rsvps (
  event_id bigint not null references public.events (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  at timestamptz not null default now(),
  attended boolean, -- empty until an organiser ticks them off
  first_time boolean not null default false,
  checked_in_by uuid references public.people (id) on delete set null,
  primary key (event_id, person_id)
);
create index event_rsvps_person on public.event_rsvps (person_id);

-- Which event, campaign or place an automation acted on, so it can act once per person per thing.
alter table public.automation_runs add column ref text;

alter table public.events enable row level security;
alter table public.event_rsvps enable row level security;
revoke all on public.events, public.event_rsvps from anon, authenticated;
grant select on public.events to anon, authenticated;
grant select on public.event_rsvps to authenticated;
create policy "Open and cancelled events are public" on public.events for select using (status in ('open', 'cancelled'));
create policy "Read your own event replies" on public.event_rsvps for select to authenticated
  using (person_id in (select id from public.people where auth_user_id = (select auth.uid())));

-- Turning up now counts towards being an active member, alongside signing a campaign.
create or replace function public.stage_of(p public.people) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(p.stage_override, case
    when exists (select 1 from public.roles r where r.person_id = p.id and r.ended_at is null) then 'organiser'
    when p.status = 'member' and (
      exists (select 1 from public.signatures s where s.person_id = p.id and s.at > now() - interval '6 months')
      or exists (select 1 from public.event_rsvps e join public.events ev on ev.id = e.event_id where e.person_id = p.id and e.attended and ev.starts_at > now() - interval '6 months')
    ) then 'active'
    when p.status = 'member' then 'member'
    when p.status = 'contact' then 'contact'
    else 'supporter' end)
$$;

-- ---- What anyone, or any signed-in person, can do ----------------------------

/** How many are coming to each public event. Counts only. */
create function public.event_counts() returns table (event_id bigint, coming bigint)
language sql stable security definer set search_path = '' as $$
  select e.id, count(r.person_id) from public.events e left join public.event_rsvps r on r.event_id = e.id
  where e.status = 'open' group by e.id
$$;

create function public.rsvp_event(p_event bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me public.people;
  e public.events;
begin
  select * into me from public.people where id = public.my_person_id();
  if me.id is null then raise exception 'Not signed in'; end if;
  select * into e from public.events where id = p_event and status = 'open';
  if e.id is null then raise exception 'This event is not open'; end if;
  if e.starts_at < now() then raise exception 'This event has already happened'; end if;
  if e.members_only and me.status <> 'member' then raise exception 'This event is for members. Become a member first, from your account page.'; end if;
  if e.capacity is not null and (select count(*) from public.event_rsvps where event_id = e.id) >= e.capacity
    and not exists (select 1 from public.event_rsvps where event_id = e.id and person_id = me.id) then raise exception 'This event is full'; end if;
  insert into public.event_rsvps (event_id, person_id) values (e.id, me.id) on conflict do nothing;
end $$;

create function public.cancel_rsvp(p_event bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.my_person_id() is null then raise exception 'Not signed in'; end if;
  delete from public.event_rsvps where event_id = p_event and person_id = public.my_person_id() and attended is null;
end $$;

-- ---- The organiser's side ----------------------------------------------------

create function public.org_events() returns table (id bigint, title text, details text, place text, starts_at timestamptz, capacity integer,
  members_only boolean, branch_id text, status text, coming bigint, came bigint)
language sql stable security definer set search_path = '' as $$
  select e.id, e.title, e.details, e.place, e.starts_at, e.capacity, e.members_only, e.branch_id, e.status,
    (select count(*) from public.event_rsvps r where r.event_id = e.id), (select count(*) from public.event_rsvps r where r.event_id = e.id and r.attended)
  from public.events e where public.can_organise(e.branch_id) order by e.starts_at desc limit 100
$$;

/** Create an event (p_id empty) or change one. */
create function public.org_save_event(p_id bigint, p_title text, p_details text, p_place text, p_starts_at timestamptz, p_capacity integer,
  p_members_only boolean, p_branch text, p_status text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare out_id bigint;
begin
  if not public.can_organise(p_branch) then raise exception 'Not allowed'; end if;
  if p_id is null then
    insert into public.events (branch_id, title, details, place, starts_at, capacity, members_only, status, created_by)
    values (p_branch, trim(p_title), trim(coalesce(p_details, '')), trim(p_place), p_starts_at, p_capacity, coalesce(p_members_only, false), p_status, public.my_person_id())
    returning id into out_id;
  else
    update public.events set title = trim(p_title), details = trim(coalesce(p_details, '')), place = trim(p_place), starts_at = p_starts_at,
      capacity = p_capacity, members_only = coalesce(p_members_only, false), status = p_status
    where id = p_id and public.can_organise(branch_id) returning id into out_id;
    if out_id is null then raise exception 'Not found'; end if;
  end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'saved event (' || p_status || ')', out_id::text);
  return out_id;
end $$;

/** One event with everyone who said they are coming. Names only. */
create function public.org_event(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e public.events;
begin
  select * into e from public.events where id = p_id;
  if e.id is null or not public.can_organise(e.branch_id) then raise exception 'Not found'; end if;
  return jsonb_build_object('event', to_jsonb(e),
    'people', coalesce((select jsonb_agg(jsonb_build_object('person_id', r.person_id, 'name', p.name, 'attended', r.attended, 'first_time', r.first_time,
        'stage', public.stage_of(p)) order by p.name)
      from public.event_rsvps r join public.people p on p.id = r.person_id where r.event_id = e.id), '[]'::jsonb));
end $$;

/**
 * Tick someone off as came or did not come. Works for a walk-in who never replied, as long as
 * the organiser may see them. Their first attended event is marked as a first time.
 */
create function public.org_check_in(p_event bigint, p_person uuid, p_attended boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.events;
begin
  select * into e from public.events where id = p_event;
  if e.id is null or not public.can_organise(e.branch_id) then raise exception 'Not found'; end if;
  if not exists (select 1 from public.people p where p.id = p_person and (public.can_organise(p.branch_id) or exists (select 1 from public.event_rsvps r where r.event_id = p_event and r.person_id = p_person))) then raise exception 'Not found'; end if;
  insert into public.event_rsvps (event_id, person_id, attended, checked_in_by, first_time)
  values (p_event, p_person, p_attended, public.my_person_id(),
    p_attended and not exists (select 1 from public.event_rsvps x where x.person_id = p_person and x.attended and x.event_id <> p_event))
  on conflict (event_id, person_id) do update set attended = excluded.attended, checked_in_by = excluded.checked_in_by, first_time = excluded.first_time;
end $$;

-- Automatic emails say so in the outbox list, instead of naming an organiser.
create or replace function public.org_messages() returns table (id bigint, subject text, audience text, sender text, status text, created_at timestamptz,
  recipients bigint, left_out integer, bounced bigint, unsubscribed bigint)
language sql stable security definer set search_path = '' as $$
  select m.id, m.subject, m.audience, case when m.automation_id is not null then 'Automatic' else coalesce(p.name, 'An organiser') end, m.status, m.created_at,
    (select count(*) from public.message_sends s where s.message_id = m.id), m.left_out,
    (select count(*) from public.message_sends s where s.message_id = m.id and s.status in ('bounced', 'complained')),
    (select count(*) from public.message_sends s where s.message_id = m.id and s.status = 'unsubscribed')
  from public.messages m left join public.people p on p.id = m.sender_id
  where public.can_see_message(m) order by m.created_at desc limit 100
$$;

-- A person's own data now lists the events they replied to.
create or replace function public.my_data() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'person', to_jsonb(p) - 'auth_user_id' - 'added_by',
    'stage', public.stage_of(p),
    'branch', (select to_jsonb(b) from public.branches b where b.id = p.branch_id),
    'consents', coalesce((select jsonb_agg(to_jsonb(c) - 'person_id' order by c.at) from public.consents c where c.person_id = p.id), '[]'::jsonb),
    'follows', coalesce((select jsonb_agg(jsonb_build_object('kind', f.kind, 'ref', f.ref)) from public.follows f where f.person_id = p.id), '[]'::jsonb),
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

-- ---- Event automations --------------------------------------------------------

insert into public.automations (id, name, what, kind, wait_days, needs_consent, subject, body, is_on) values
  ('event-3', 'Event reminder, 3 days before', 'To everyone who said they are coming. A plain reminder, so it does not need the email opt-in.', 'email', 3, false, 'In 3 days: {event}',
   E'Hi {name},\n\nA reminder that you said you are coming to:\n\n{event}\n{when}\n{place}\n\nIf you can no longer make it, take your name off here so someone else can have the place: {site}/events/\n\nRally', true),
  ('event-1', 'Event reminder, the day before', 'To everyone who said they are coming.', 'email', 1, false, 'Tomorrow: {event}',
   E'Hi {name},\n\nSee you tomorrow:\n\n{event}\n{when}\n{place}\n\nRally', true),
  ('event-thanks', 'Thank you for coming', 'After an organiser ticks someone as having come. Only to people who agreed to email.', 'email', 0, true, 'Thank you for coming',
   E'Hi {name},\n\nThank you for coming to {event}. Every person in the room makes the next ask harder to ignore.\n\nWhat is on next: {site}/events/\n\nRally', true),
  ('event-missed', 'Sorry we missed you', 'After an organiser ticks someone as not having come. Only to people who agreed to email.', 'email', 0, true, 'Sorry we missed you',
   E'Hi {name},\n\nWe missed you at {event}. No problem at all. Here is what is on next: {site}/events/\n\nRally', false),
  ('first-timer', 'Follow up a first-timer', 'When someone comes to their first event: a follow-up for the organiser who ticked them off, due in 3 days.', 'task', 0, false, null, null, true),
  ('gone-quiet', 'Gone quiet', 'A member who used to take part and has done nothing for 90 days: one email. Only to people who agreed to email, and never more than once in 90 days.', 'email', 90, true, 'We have not seen you for a while',
   E'Hi {name},\n\nIt has been a while. Rally is still at it, and there is a place for you whenever you want it.\n\nWhat is on: {site}/events/\nCampaigns: {site}/campaigns/\n\nRally', false),
  ('ten-members', 'Ten members in one area', 'When a council area reaches ten members: a follow-up for the admins to help them start a local group.', 'task', 0, false, null, null, true);

alter function public.org_run_automations(timestamptz) rename to run_core_automations;

/** The automations tied to events and activity. Internal: called by org_run_automations. */
create function public.run_event_automations(p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.automations;
  e public.events;
  r record;
  msg bigint;
  outcome text;
  n integer;
  counts jsonb := '{}'::jsonb;
  fill text;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;

  -- Reminders: a plain service message to people who replied.
  for a in select * from public.automations where is_on and id in ('event-3', 'event-1') order by id desc loop
    n := 0;
    for e in select * from public.events ev where ev.status = 'open' and ev.starts_at > p_now and ev.starts_at <= p_now + make_interval(days => a.wait_days) loop
      msg := null;
      for r in select rs.person_id from public.event_rsvps rs where rs.event_id = e.id
          and not exists (select 1 from public.automation_runs x where x.automation_id = a.id and x.person_id = rs.person_id and x.ref = e.id::text)
          and not exists (select 1 from public.suppressions s join public.people p on p.id = rs.person_id where s.email_hash = public.email_hash(p.email)) loop
        if msg is null then
          insert into public.messages (subject, body, audience, automation_id, branch_id, created_at)
          values (replace(a.subject, '{event}', e.title), replace(replace(replace(a.body, '{event}', e.title), '{when}', to_char(e.starts_at at time zone 'Europe/London', 'FMDay FMDD FMMonth, HH24:MI')), '{place}', e.place),
            'Automation: ' || a.name || ', ' || e.title, a.id, e.branch_id, p_now) returning id into msg;
        end if;
        insert into public.message_sends (message_id, person_id, at) values (msg, r.person_id, p_now);
        insert into public.automation_runs (automation_id, person_id, at, outcome, ref) values (a.id, r.person_id, p_now, 'sent', e.id::text);
        n := n + 1;
      end loop;
    end loop;
    counts := counts || jsonb_build_object(a.name, n);
  end loop;

  -- After the event: thank-you or "sorry we missed you", once an organiser has ticked the list.
  for a in select * from public.automations where is_on and id in ('event-thanks', 'event-missed') loop
    n := 0;
    for e in select * from public.events ev where ev.starts_at <= p_now and ev.starts_at > p_now - interval '14 days' loop
      msg := null;
      for r in select rs.person_id from public.event_rsvps rs where rs.event_id = e.id and rs.attended = (a.id = 'event-thanks')
          and not exists (select 1 from public.automation_runs x where x.automation_id = a.id and x.person_id = rs.person_id and x.ref = e.id::text) loop
        if not public.email_ok(r.person_id) then outcome := 'skipped: no consent';
        else
          if msg is null then
            insert into public.messages (subject, body, audience, automation_id, branch_id, created_at)
            values (a.subject, replace(a.body, '{event}', e.title), 'Automation: ' || a.name || ', ' || e.title, a.id, e.branch_id, p_now) returning id into msg;
          end if;
          insert into public.message_sends (message_id, person_id, at) values (msg, r.person_id, p_now);
          outcome := 'sent';
          n := n + 1;
        end if;
        insert into public.automation_runs (automation_id, person_id, at, outcome, ref) values (a.id, r.person_id, p_now, outcome, e.id::text);
      end loop;
    end loop;
    counts := counts || jsonb_build_object(a.name, n);
  end loop;

  -- A first-timer: a follow-up for whoever ticked them off.
  if exists (select 1 from public.automations where id = 'first-timer' and is_on) then
    n := 0;
    for r in select rs.person_id, rs.checked_in_by, p.name, ev.title from public.event_rsvps rs join public.people p on p.id = rs.person_id join public.events ev on ev.id = rs.event_id
        where rs.first_time and rs.attended and rs.checked_in_by is not null
          and not exists (select 1 from public.automation_runs x where x.automation_id = 'first-timer' and x.person_id = rs.person_id) loop
      insert into public.tasks (person_id, owner_id, text, due, created_at)
      values (r.person_id, r.checked_in_by, coalesce(r.name, 'Someone') || ' came for the first time, to ' || r.title || '. Thank them and ask what brought them.', (p_now + interval '3 days')::date, p_now);
      insert into public.automation_runs (automation_id, person_id, at, outcome) values ('first-timer', r.person_id, p_now, 'task');
      n := n + 1;
    end loop;
    counts := counts || jsonb_build_object('Follow up a first-timer', n);
  end if;

  -- Gone quiet: took part once, nothing for 90 days.
  select * into a from public.automations where id = 'gone-quiet' and is_on;
  if a.id is not null then
    n := 0;
    msg := null;
    for r in
      select p.id from public.people p
      where p.status = 'member'
        and greatest((select max(s.at) from public.signatures s where s.person_id = p.id),
                     (select max(ev.starts_at) from public.event_rsvps rs join public.events ev on ev.id = rs.event_id where rs.person_id = p.id and rs.attended)) < p_now - interval '90 days'
        and not exists (select 1 from public.automation_runs x where x.automation_id = a.id and x.person_id = p.id and x.at > p_now - interval '90 days')
    loop
      if not public.email_ok(r.id) then outcome := 'skipped: no consent';
      else
        if msg is null then
          insert into public.messages (subject, body, audience, automation_id, created_at) values (a.subject, a.body, 'Automation: ' || a.name, a.id, p_now) returning id into msg;
        end if;
        insert into public.message_sends (message_id, person_id, at) values (msg, r.id, p_now);
        outcome := 'sent';
        n := n + 1;
      end if;
      insert into public.automation_runs (automation_id, person_id, at, outcome) values (a.id, r.id, p_now, outcome);
    end loop;
    counts := counts || jsonb_build_object(a.name, n);
  end if;

  -- Ten members in one council area: tell the admins, once per area.
  if exists (select 1 from public.automations where id = 'ten-members' and is_on) then
    n := 0;
    for r in select p.council_code, count(*) as members from public.people p where p.status = 'member' and p.council_code is not null group by p.council_code having count(*) >= 10 loop
      if not exists (select 1 from public.automation_runs x where x.automation_id = 'ten-members' and x.ref = r.council_code) then
        insert into public.tasks (owner_id, text, due, created_at)
        select distinct ro.person_id, r.members || ' members now live in council area ' || r.council_code || '. Enough to start a local group: find two who would convene it.', (p_now + interval '14 days')::date, p_now
        from public.roles ro where ro.role = 'admin' and ro.ended_at is null;
        insert into public.automation_runs (automation_id, person_id, at, outcome, ref)
        select 'ten-members', ro.person_id, p_now, 'task', r.council_code from public.roles ro where ro.role = 'admin' and ro.ended_at is null limit 1;
        n := n + 1;
      end if;
    end loop;
    counts := counts || jsonb_build_object('Ten members in one area', n);
  end if;

  return counts;
end $$;

-- The plain welcome emails must not pick up the event automations, which have their own rules.
create function public.org_run_automations(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  was_on text[];
  core jsonb;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  -- The core runner handles every switched-on email automation by join date, so hold the event ones back while it runs.
  select array_agg(id) into was_on from public.automations where is_on and id in ('event-3', 'event-1', 'event-thanks', 'event-missed', 'first-timer', 'gone-quiet', 'ten-members');
  update public.automations set is_on = false where id = any (coalesce(was_on, '{}'));
  core := public.run_core_automations(p_now);
  update public.automations set is_on = true where id = any (coalesce(was_on, '{}'));
  return core || public.run_event_automations(p_now);
end $$;

revoke execute on function public.event_counts(), public.rsvp_event(bigint), public.cancel_rsvp(bigint), public.org_events(),
  public.org_save_event(bigint, text, text, text, timestamptz, integer, boolean, text, text), public.org_event(bigint),
  public.org_check_in(bigint, uuid, boolean), public.run_core_automations(timestamptz), public.run_event_automations(timestamptz),
  public.org_run_automations(timestamptz) from public, anon, authenticated;
grant execute on function public.event_counts() to anon, authenticated;
grant execute on function public.rsvp_event(bigint), public.cancel_rsvp(bigint), public.org_events(),
  public.org_save_event(bigint, text, text, text, timestamptz, integer, boolean, text, text), public.org_event(bigint),
  public.org_check_in(bigint, uuid, boolean), public.org_run_automations(timestamptz) to authenticated;
