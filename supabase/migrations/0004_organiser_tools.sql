/**
 * More organiser tools: contacts from paper sheets, tags, saved filters, roles granted from
 * the screens, an audit screen, stage history, a branch report, and the first automations
 * (welcome emails, "say hello" follow-ups, a weekly summary for organisers).
 *
 * Automations run when an admin presses the button, with an optional pretend date so weeks
 * of behaviour can be watched in a minute. Their emails go to the outbox like every other
 * email: nothing is sent. Running them on a timer is a later step.
 */

-- ---- Tags: a fixed list an admin controls. No free-text labels about people. ----
create table public.tags (
  id text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  name text not null,
  kind text not null check (kind in ('skill', 'availability', 'admin'))
);
create table public.person_tags (
  person_id uuid not null references public.people (id) on delete cascade,
  tag_id text not null references public.tags (id) on delete cascade,
  added_by uuid references public.people (id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (person_id, tag_id)
);
insert into public.tags (id, name, kind) values
  ('can-host', 'Can host a meeting', 'skill'), ('leaflets', 'Will leaflet', 'skill'), ('calls', 'Will make phone calls', 'skill'),
  ('stall', 'Will staff a stall', 'skill'), ('writes', 'Can write or design', 'skill'), ('speaks', 'Will speak in public', 'skill'),
  ('evenings', 'Free evenings', 'availability'), ('weekends', 'Free weekends', 'availability'), ('daytime', 'Free in the day', 'availability'),
  ('no-phone', 'Prefers not to be phoned', 'admin');

create table public.segments (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.people (id) on delete cascade,
  name text not null check (length(name) between 2 and 80),
  filter jsonb not null,
  created_at timestamptz not null default now()
);

create table public.stage_history (
  id bigint generated always as identity primary key,
  person_id uuid not null references public.people (id) on delete cascade,
  stage text not null,
  at timestamptz not null default now(),
  reason text not null default 'rule'
);
create index stage_history_person on public.stage_history (person_id, at desc);

create table public.automations (
  id text primary key,
  name text not null,
  what text not null, -- one line on when it fires, shown to admins
  kind text not null check (kind in ('email', 'task', 'summary')),
  wait_days integer not null default 0,
  needs_consent boolean not null default true,
  subject text,
  body text,
  is_on boolean not null default false
);
create table public.automation_runs (
  id bigint generated always as identity primary key,
  automation_id text not null references public.automations (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  at timestamptz not null default now(),
  outcome text not null -- sent, task, skipped: no consent, skipped: cap
);
create index automation_runs_person on public.automation_runs (person_id, automation_id);

alter table public.messages add column automation_id text references public.automations (id) on delete set null;
alter table public.message_sends add column body_override text; -- for emails whose words differ per person

insert into public.automations (id, name, what, kind, wait_days, needs_consent, subject, body, is_on) values
  ('welcome-0', 'Welcome', 'The day someone joins. Goes to everyone: it confirms they have joined.', 'email', 0, false, 'Welcome to Rally',
   E'Hi {name},\n\nYou are in. Rally is a union for passengers, bill payers and residents: each of us complains alone and is ignored alone, so we put the evidence in one place and act together.\n\nYour account: {site}/account/\n\nRally', true),
  ('welcome-3', 'Your area', 'Three days after joining. Only to people who agreed to email.', 'email', 3, true, 'What is happening where you live',
   E'Hi {name},\n\nHere is your area at a glance: trains, sewage spills, crime, your hospital, schools, rents and your MP, all from open data.\n\n{site}/\n\nOne thing you can do today: add your name to a campaign.\n\n{site}/campaigns/\n\nRally', true),
  ('welcome-10', 'Become a member', 'Ten days after joining, if still a supporter. Only to people who agreed to email.', 'email', 10, true, 'Supporters back Rally. Members are Rally.',
   E'Hi {name},\n\nThank you for supporting Rally. Members are the union: they vote, stand for roles and decide what we do next. It is free for now and takes a minute.\n\n{site}/account/\n\nRally', false),
  ('say-hello', 'Say hello', 'When someone joins: a follow-up for each organiser of their branch, due in 7 days.', 'task', 0, false, null, null, true),
  ('organiser-weekly', 'Weekly summary for organisers', 'Once a week to each organiser: who joined and what is waiting.', 'summary', 0, false, 'Your week at Rally', E'Hi {name},\n\nYour weekly summary.', true);

alter table public.tags enable row level security;
alter table public.person_tags enable row level security;
alter table public.segments enable row level security;
alter table public.stage_history enable row level security;
alter table public.automations enable row level security;
alter table public.automation_runs enable row level security;
revoke all on public.tags, public.person_tags, public.segments, public.stage_history, public.automations, public.automation_runs from anon, authenticated;

/** May this person be emailed? Their latest choice is "in" and the address is not suppressed. */
create function public.email_ok(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select c.state = 'in' from public.consents c where c.person_id = p_person and c.channel = 'email' and c.purpose = 'news' order by c.at desc limit 1), false)
    and not exists (select 1 from public.suppressions s join public.people p on p.id = p_person where s.email_hash = public.email_hash(p.email))
$$;

-- ---- The people list and email recipients gain a tag filter ------------------
drop function public.org_people(text, text, text, text, text, text);
drop function public.org_message_preview(text, text, text, text, text, text);
drop function public.org_send_message(text, text, text, text, text, text, text, text, text);
drop function public.org_recipients(text, text, text, text, text, text);

/** Internal: the people matching a filter that the caller may see. */
create function public.org_matching(p_branch text, p_status text, p_stage text, p_council text, p_campaign text, p_search text, p_tag text)
returns setof public.people
language sql stable security definer set search_path = '' as $$
  select p.* from public.people p
  where public.can_organise(p.branch_id)
    and (p_branch is null or (p_branch = 'none' and p.branch_id is null) or p.branch_id = p_branch)
    and (p_status is null or p.status = p_status)
    and (p_stage is null or public.stage_of(p) = p_stage)
    and (p_council is null or p.council_code = p_council)
    and (p_campaign is null or exists (select 1 from public.signatures s where s.person_id = p.id and s.campaign_id = p_campaign))
    and (p_tag is null or exists (select 1 from public.person_tags t where t.person_id = p.id and t.tag_id = p_tag))
    and (p_search is null or p.name ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%' or p.ward ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%')
$$;

create function public.org_people(p_branch text default null, p_status text default null, p_stage text default null,
  p_council text default null, p_campaign text default null, p_search text default null, p_tag text default null)
returns table (id uuid, name text, status text, stage text, council_code text, ward text, constituency text, stations text[],
  branch_id text, joined_at timestamptz, email_news boolean, signatures bigint, open_tasks bigint, last_note_at timestamptz, tags text[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.status, public.stage_of(p), p.council_code, p.ward, p.constituency, p.stations, p.branch_id, p.joined_at,
    public.email_ok(p.id),
    (select count(*) from public.signatures s where s.person_id = p.id),
    (select count(*) from public.tasks t where t.person_id = p.id and t.done_at is null),
    (select max(n.at) from public.notes n where n.person_id = p.id),
    coalesce((select array_agg(t.tag_id) from public.person_tags t where t.person_id = p.id), '{}')
  from public.org_matching(p_branch, p_status, p_stage, p_council, p_campaign, p_search, p_tag) p
  order by p.joined_at desc limit 500
$$;

create function public.org_message_preview(p_branch text default null, p_status text default null, p_stage text default null,
  p_council text default null, p_campaign text default null, p_search text default null, p_tag text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('would_get', count(*) filter (where ok), 'left_out', count(*) filter (where not ok), 'needs_approval', not public.is_admin() and count(*) filter (where ok) > 200)
  from (select public.email_ok(p.id) as ok from public.org_matching(p_branch, p_status, p_stage, p_council, p_campaign, p_search, p_tag) p) x
$$;

create function public.org_send_message(p_subject text, p_body text, p_audience text, p_branch text default null, p_status text default null,
  p_stage text default null, p_council text default null, p_campaign text default null, p_search text default null, p_tag text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  msg bigint;
  ids uuid[];
  n_all integer;
  waits boolean;
begin
  if not exists (select 1 from public.roles where person_id = me and ended_at is null) then raise exception 'Not allowed'; end if;
  select count(*), array_agg(p.id) filter (where public.email_ok(p.id)) into n_all, ids
  from public.org_matching(p_branch, p_status, p_stage, p_council, p_campaign, p_search, p_tag) p;
  if coalesce(cardinality(ids), 0) = 0 then raise exception 'Nobody in this list has agreed to email'; end if;
  waits := not public.is_admin() and cardinality(ids) > 200;
  insert into public.messages (sender_id, subject, body, audience, branch_id, status, left_out)
  values (me, trim(p_subject), trim(p_body), left(p_audience, 300), case when p_branch = 'none' then null else p_branch end, case when waits then 'waiting' else 'captured' end, n_all - cardinality(ids))
  returning id into msg;
  insert into public.message_sends (message_id, person_id) select msg, unnest(ids);
  insert into public.audit_log (actor, action, subject) values (me, case when waits then 'asked to send message' else 'sent message' end || ' to ' || cardinality(ids) || ' people', msg::text);
  return jsonb_build_object('id', msg, 'would_get', cardinality(ids), 'left_out', n_all - cardinality(ids), 'waiting', waits);
end $$;

-- ---- Paper sign-up sheets ----------------------------------------------------

/**
 * Add someone who signed a paper sheet. They become a contact: no account until they join
 * themselves with the same email, when this record becomes theirs. The postcode is turned into
 * a council and ward in the browser and only those are kept.
 */
create function public.org_add_contact(p_name text, p_email text, p_phone text, p_council_code text, p_ward text, p_constituency text, p_email_ok boolean, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  branch text := (select branch_id from public.branch_councils where council_code = p_council_code);
  new_id uuid;
begin
  if not public.can_organise(branch) then raise exception 'That postcode is outside your branch'; end if;
  if length(trim(p_name)) not between 2 and 80 then raise exception 'Give their name'; end if;
  if trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That does not look like an email address'; end if;
  if exists (select 1 from public.people where lower(email) = lower(trim(p_email))) then raise exception 'Someone with that email address is already on the list'; end if;
  insert into public.people (email, name, phone, council_code, ward, constituency, branch_id, status, source, added_by)
  values (lower(trim(p_email)), trim(p_name), nullif(trim(coalesce(p_phone, '')), ''), p_council_code, left(p_ward, 120), left(p_constituency, 120), branch, 'contact', 'paper', me)
  returning id into new_id;
  insert into public.consents (person_id, channel, purpose, state, source, wording_version)
  values (new_id, 'email', 'news', case when p_email_ok then 'in' else 'out' end, 'paper', 'paper-v1');
  if length(trim(coalesce(p_note, ''))) > 0 then insert into public.notes (person_id, author_id, text) values (new_id, me, trim(p_note)); end if;
  insert into public.audit_log (actor, action, subject) values (me, 'added a contact from paper', new_id::text);
  return new_id;
end $$;

-- ---- Tags and saved filters --------------------------------------------------

create function public.org_tags() returns table (id text, name text, kind text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, t.kind from public.tags t
  where exists (select 1 from public.roles r where r.person_id = public.my_person_id() and r.ended_at is null) order by t.kind desc, t.name
$$;

create function public.org_set_tag(p_person uuid, p_tag text, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.people where id = p_person and public.can_organise(branch_id)) then raise exception 'Not found'; end if;
  if p_on then insert into public.person_tags (person_id, tag_id, added_by) values (p_person, p_tag, public.my_person_id()) on conflict do nothing;
  else delete from public.person_tags where person_id = p_person and tag_id = p_tag; end if;
end $$;

create function public.org_segments() returns table (id bigint, name text, filter jsonb)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, s.filter from public.segments s where s.owner_id = public.my_person_id() order by s.name
$$;

create function public.org_save_segment(p_name text, p_filter jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.roles where person_id = public.my_person_id() and ended_at is null) then raise exception 'Not allowed'; end if;
  insert into public.segments (owner_id, name, filter) values (public.my_person_id(), trim(p_name), p_filter);
end $$;

create function public.org_delete_segment(p_id bigint) returns void
language sql security definer set search_path = '' as $$
  delete from public.segments where id = p_id and owner_id = public.my_person_id()
$$;

-- ---- Roles and the audit screen (admins) -------------------------------------

create function public.org_roles() returns table (id bigint, person_id uuid, name text, role text, branch text, granted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, r.person_id, coalesce(p.name, 'No name yet'), r.role, b.name, r.granted_at
  from public.roles r join public.people p on p.id = r.person_id left join public.branches b on b.id = r.branch_id
  where r.ended_at is null and public.is_admin() order by r.granted_at
$$;

/** Only someone with their own account can hold a role. */
create function public.org_grant_role(p_person uuid, p_role text, p_branch text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if not exists (select 1 from public.people where id = p_person and auth_user_id is not null) then raise exception 'They need their own account first'; end if;
  if exists (select 1 from public.roles where person_id = p_person and role = p_role and branch_id is not distinct from p_branch and ended_at is null) then raise exception 'They already have that role'; end if;
  insert into public.roles (person_id, role, branch_id, granted_by) values (p_person, p_role, p_branch, public.my_person_id());
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'granted role ' || p_role || coalesce(' for ' || p_branch, ''), p_person::text);
end $$;

/** The last admin cannot be removed, so nobody is ever locked out. */
create function public.org_end_role(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.roles;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  select * into r from public.roles where id = p_id and ended_at is null;
  if r.id is null then raise exception 'Not found'; end if;
  if r.role = 'admin' and (select count(*) from public.roles where role = 'admin' and ended_at is null) < 2 then raise exception 'There must always be one admin'; end if;
  update public.roles set ended_at = now() where id = p_id;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'ended role ' || r.role, r.person_id::text);
end $$;

create function public.org_audit() returns table (at timestamptz, actor text, action text, subject text)
language sql stable security definer set search_path = '' as $$
  select a.at, coalesce(p.name, case when a.actor is null then 'System' else 'A former account' end), a.action,
    coalesce((select s.name from public.people s where s.id::text = a.subject), a.subject)
  from public.audit_log a left join public.people p on p.id = a.actor
  where public.is_admin() order by a.at desc limit 200
$$;

-- ---- A person in full now includes tags, stage history and emails -------------

create or replace function public.org_person(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.people;
begin
  select * into p from public.people where id = p_id;
  if p.id is null or not public.can_organise(p.branch_id) then raise exception 'Not found'; end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'viewed', p_id::text);
  return jsonb_build_object(
    'person', to_jsonb(p) - 'auth_user_id',
    'has_account', p.auth_user_id is not null,
    'stage', public.stage_of(p),
    'branch', (select b.name from public.branches b where b.id = p.branch_id),
    'email_news', public.email_ok(p.id),
    'tags', coalesce((select jsonb_agg(t.tag_id) from public.person_tags t where t.person_id = p.id), '[]'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'role', r.role, 'branch_id', r.branch_id)) from public.roles r where r.person_id = p.id and r.ended_at is null), '[]'::jsonb),
    'signatures', coalesce((select jsonb_agg(jsonb_build_object('title', c.title, 'at', s.at) order by s.at desc)
      from public.signatures s join public.campaigns c on c.id = s.campaign_id where s.person_id = p.id), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('at', n.at, 'text', n.text, 'author', coalesce(a.name, 'An organiser')) order by n.at desc)
      from public.notes n left join public.people a on a.id = n.author_id where n.person_id = p.id), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'text', t.text, 'due', t.due, 'done_at', t.done_at) order by t.done_at nulls first, t.due nulls last)
      from public.tasks t where t.person_id = p.id), '[]'::jsonb),
    'emails', coalesce((select jsonb_agg(jsonb_build_object('subject', m.subject, 'at', ms.at, 'status', ms.status) order by ms.at desc)
      from public.message_sends ms join public.messages m on m.id = ms.message_id where ms.person_id = p.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('stage', h.stage, 'at', h.at, 'reason', h.reason) order by h.at desc, h.id desc) from public.stage_history h where h.person_id = p.id), '[]'::jsonb)
  );
end $$;

-- The outbox shows each person's own wording where it differs.
create or replace function public.org_outbox(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.messages;
begin
  select * into m from public.messages where id = p_id;
  if m.id is null or not public.can_see_message(m) then raise exception 'Not found'; end if;
  return jsonb_build_object('id', m.id, 'subject', m.subject, 'body', m.body, 'status', m.status, 'audience', m.audience,
    'sends', coalesce((select jsonb_agg(x) from (
      select jsonb_build_object('person_id', s.person_id, 'name', p.name, 'status', s.status, 'token', s.unsubscribe_token, 'body', s.body_override) as x
      from public.message_sends s join public.people p on p.id = s.person_id where s.message_id = m.id order by p.name limit 50) t), '[]'::jsonb));
end $$;

-- ---- Automations ---------------------------------------------------------------

create function public.org_automations() returns table (id text, name text, what text, kind text, subject text, body text, is_on boolean, runs bigint, last_run timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.id, a.name, a.what, a.kind, a.subject, a.body, a.is_on,
    (select count(*) from public.automation_runs r where r.automation_id = a.id), (select max(r.at) from public.automation_runs r where r.automation_id = a.id)
  from public.automations a where public.is_admin() order by a.kind, a.wait_days, a.id
$$;

create function public.org_save_automation(p_id text, p_on boolean, p_subject text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  update public.automations set is_on = p_on, subject = coalesce(nullif(trim(p_subject), ''), subject), body = coalesce(nullif(trim(p_body), ''), body) where id = p_id;
  if not found then raise exception 'Not found'; end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'changed automation (' || case when p_on then 'on' else 'off' end || ')', p_id);
end $$;

/**
 * Runs everything that is due as of p_now, which an admin may set to a pretend date for testing.
 * Each automation acts on a person at most once, apart from the weekly summary. A person gets
 * no more than two consent-based automated emails in any seven days.
 */
create function public.org_run_automations(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.automations;
  r record;
  o record;
  msg bigint;
  outcome text;
  counts jsonb := '{}'::jsonb;
  n integer;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;

  -- Stage changes since the last run.
  insert into public.stage_history (person_id, stage, at, reason)
  select p.id, public.stage_of(p), p_now, case when p.stage_override is not null then 'set by an organiser' else 'rule' end
  from public.people p
  where public.stage_of(p) is distinct from (select h.stage from public.stage_history h where h.person_id = p.id order by h.at desc, h.id desc limit 1);
  get diagnostics n = row_count;
  counts := counts || jsonb_build_object('Stage changes recorded', n);

  for a in select * from public.automations where is_on order by wait_days, id loop
    n := 0;
    msg := null;
    if a.kind = 'email' then
      for r in
        select p.id from public.people p
        where p.status in ('supporter', 'member') and p.joined_at + make_interval(days => a.wait_days) <= p_now
          and p.joined_at > p_now - make_interval(days => a.wait_days + 14)
          and (a.id <> 'welcome-10' or p.status = 'supporter')
          and not exists (select 1 from public.automation_runs x where x.automation_id = a.id and x.person_id = p.id)
      loop
        if a.needs_consent and not public.email_ok(r.id) then outcome := 'skipped: no consent';
        elsif a.needs_consent and (select count(*) from public.automation_runs x join public.automations y on y.id = x.automation_id
            where x.person_id = r.id and x.outcome = 'sent' and y.needs_consent and x.at > p_now - interval '7 days') >= 2 then outcome := 'skipped: cap';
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

    elsif a.kind = 'task' then
      for r in
        select p.id, p.name, p.branch_id, p.joined_at from public.people p
        where p.status in ('supporter', 'member') and p.joined_at <= p_now and p.joined_at > p_now - interval '7 days'
          and not exists (select 1 from public.automation_runs x where x.automation_id = a.id and x.person_id = p.id)
      loop
        -- The branch's organisers; if it has none, or the person has no branch, the admins.
        for o in
          select distinct ro.person_id from public.roles ro where ro.ended_at is null and ro.person_id <> r.id
            and ((ro.role = 'organiser' and ro.branch_id = r.branch_id)
              or (ro.role = 'admin' and not exists (select 1 from public.roles z where z.ended_at is null and z.role = 'organiser' and z.branch_id = r.branch_id)))
        loop
          insert into public.tasks (person_id, owner_id, text, due, created_at)
          values (r.id, o.person_id, 'Say hello to ' || coalesce(r.name, 'a new supporter') || ', who joined on ' || to_char(r.joined_at, 'FMDD FMMonth'), (p_now + interval '7 days')::date, p_now);
          n := n + 1;
        end loop;
        insert into public.automation_runs (automation_id, person_id, at, outcome) values (a.id, r.id, p_now, 'task');
      end loop;

    elsif a.kind = 'summary' then
      for o in
        select distinct ro.person_id from public.roles ro where ro.ended_at is null
          and not exists (select 1 from public.automation_runs x where x.automation_id = a.id and x.person_id = ro.person_id and x.at > p_now - interval '7 days')
      loop
        if msg is null then
          insert into public.messages (subject, body, audience, automation_id, created_at) values (a.subject, a.body, 'Automation: ' || a.name, a.id, p_now) returning id into msg;
        end if;
        insert into public.message_sends (message_id, person_id, at, body_override)
        select msg, o.person_id, p_now, a.body || E'\n\n' ||
          count(*) filter (where p.joined_at > p_now - interval '7 days' and p.joined_at <= p_now) || ' people joined in the last 7 days.' || E'\n' ||
          count(*) || ' people are on your list in total.' || E'\n' ||
          (select count(*) from public.tasks t where t.owner_id = o.person_id and t.done_at is null) || ' follow-ups are waiting for you.' || E'\n\n{site}/organise/\n\nRally'
        from public.people p
        where exists (select 1 from public.roles z where z.person_id = o.person_id and z.ended_at is null and (z.role = 'admin' or z.branch_id = p.branch_id));
        insert into public.automation_runs (automation_id, person_id, at, outcome) values (a.id, o.person_id, p_now, 'sent');
        n := n + 1;
      end loop;
    end if;
    counts := counts || jsonb_build_object(a.name, n);
  end loop;

  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'ran automations as of ' || to_char(p_now, 'YYYY-MM-DD'), null);
  return counts;
end $$;

-- ---- Branch report ---------------------------------------------------------------

create function public.org_report(p_branch text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with mine as (select p.* from public.people p where public.can_organise(p.branch_id) and (p_branch is null or (p_branch = 'none' and p.branch_id is null) or p.branch_id = p_branch)),
  staged as (select m.id, m.joined_at, public.stage_of(m) as stage from mine m)
  select jsonb_build_object(
    'people', (select count(*) from staged),
    'joined_30', (select count(*) from staged where joined_at > now() - interval '30 days'),
    'joined_prev_30', (select count(*) from staged where joined_at > now() - interval '60 days' and joined_at <= now() - interval '30 days'),
    'stages', (select coalesce(jsonb_object_agg(stage, c), '{}'::jsonb) from (select stage, count(*) c from staged group by stage) s),
    'can_email', (select count(*) from mine m where public.email_ok(m.id)),
    'signatures_30', (select count(*) from public.signatures s join mine m on m.id = s.person_id where s.at > now() - interval '30 days'),
    'stage_moves_30', (select count(*) from public.stage_history h join mine m on m.id = h.person_id where h.at > now() - interval '30 days'
      and exists (select 1 from public.stage_history e where e.person_id = h.person_id and e.id < h.id)),
    'open_tasks', (select count(*) from public.tasks t join mine m on m.id = t.person_id where t.done_at is null),
    'overdue_tasks', (select count(*) from public.tasks t join mine m on m.id = t.person_id where t.done_at is null and t.due < current_date),
    'councils', (select coalesce(jsonb_agg(jsonb_build_object('code', council_code, 'people', c) order by c desc), '[]'::jsonb)
      from (select council_code, count(*) c from mine where council_code is not null group by council_code order by count(*) desc limit 12) x)
  )
$$;

revoke execute on function public.email_ok(uuid), public.org_matching(text, text, text, text, text, text, text),
  public.org_people(text, text, text, text, text, text, text), public.org_message_preview(text, text, text, text, text, text, text),
  public.org_send_message(text, text, text, text, text, text, text, text, text, text),
  public.org_add_contact(text, text, text, text, text, text, boolean, text), public.org_tags(), public.org_set_tag(uuid, text, boolean),
  public.org_segments(), public.org_save_segment(text, jsonb), public.org_delete_segment(bigint), public.org_roles(),
  public.org_grant_role(uuid, text, text), public.org_end_role(bigint), public.org_audit(), public.org_automations(),
  public.org_save_automation(text, boolean, text, text), public.org_run_automations(timestamptz), public.org_report(text) from public, anon, authenticated;
grant execute on function public.org_people(text, text, text, text, text, text, text), public.org_message_preview(text, text, text, text, text, text, text),
  public.org_send_message(text, text, text, text, text, text, text, text, text, text),
  public.org_add_contact(text, text, text, text, text, text, boolean, text), public.org_tags(), public.org_set_tag(uuid, text, boolean),
  public.org_segments(), public.org_save_segment(text, jsonb), public.org_delete_segment(bigint), public.org_roles(),
  public.org_grant_role(uuid, text, text), public.org_end_role(bigint), public.org_audit(), public.org_automations(),
  public.org_save_automation(text, boolean, text, text), public.org_run_automations(timestamptz), public.org_report(text) to authenticated;
