/**
 * Organising: roles, campaigns people can sign, becoming a member, and the organiser's
 * view of the people in their branch (notes, tasks, pathway stage, audit trail).
 *
 * Same rule as 0001: nobody reads or writes these tables directly, apart from open
 * campaigns (public) and your own signatures. Everything else goes through the functions
 * below, which check who is asking. An organiser sees only their branch; an admin sees all.
 */

alter table public.people
  add column phone text,
  add column rules_version text,
  add column stage_override text check (stage_override in ('contact', 'supporter', 'member', 'active', 'organiser')),
  add column stage_override_reason text,
  add column added_by uuid references public.people (id) on delete set null;

create table public.roles (
  id bigint generated always as identity primary key,
  person_id uuid not null references public.people (id) on delete cascade,
  role text not null check (role in ('organiser', 'admin')),
  branch_id text references public.branches (id) on delete cascade, -- empty for an admin
  granted_by uuid references public.people (id) on delete set null,
  granted_at timestamptz not null default now(),
  ended_at timestamptz,
  check ((role = 'admin') = (branch_id is null))
);
create index roles_person on public.roles (person_id) where ended_at is null;

create table public.campaigns (
  id text primary key check (id ~ '^[a-z0-9-]{3,60}$'),
  title text not null check (length(title) between 3 and 120),
  summary text not null check (length(summary) <= 2000),
  ask text not null check (length(ask) <= 300), -- who it goes to and what it asks for
  target integer check (target > 0),
  branch_id text references public.branches (id) on delete set null, -- empty for all of Rally
  status text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.signatures (
  campaign_id text not null references public.campaigns (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  at timestamptz not null default now(),
  primary key (campaign_id, person_id)
);
create index signatures_person on public.signatures (person_id);

create table public.notes (
  id bigint generated always as identity primary key,
  person_id uuid not null references public.people (id) on delete cascade,
  author_id uuid references public.people (id) on delete set null,
  at timestamptz not null default now(),
  text text not null check (length(text) between 1 and 2000)
);
create index notes_person on public.notes (person_id, at desc);

create table public.tasks (
  id bigint generated always as identity primary key,
  person_id uuid references public.people (id) on delete cascade,
  owner_id uuid not null references public.people (id) on delete cascade,
  text text not null check (length(text) between 1 and 500),
  due date,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index tasks_owner on public.tasks (owner_id) where done_at is null;

-- Who looked at or changed what. Never edited. `actor` is not linked, so it outlives a deleted account.
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor uuid,
  action text not null,
  subject text,
  at timestamptz not null default now()
);

alter table public.roles enable row level security;
alter table public.campaigns enable row level security;
alter table public.signatures enable row level security;
alter table public.notes enable row level security;
alter table public.tasks enable row level security;
alter table public.audit_log enable row level security;
revoke all on public.roles, public.campaigns, public.signatures, public.notes, public.tasks, public.audit_log from anon, authenticated;
grant select on public.campaigns to anon, authenticated;
grant select on public.signatures to authenticated;
create policy "Open and closed campaigns are public" on public.campaigns for select using (status in ('open', 'closed'));
create policy "Read your own signatures" on public.signatures for select to authenticated
  using (person_id in (select id from public.people where auth_user_id = (select auth.uid())));

-- ---- Who is asking -----------------------------------------------------------

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.roles where person_id = public.my_person_id() and role = 'admin' and ended_at is null)
$$;

/** True for an admin, or an organiser of that branch. People with no branch are admin-only. */
create function public.can_organise(p_branch text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (p_branch is not null and exists (
    select 1 from public.roles where person_id = public.my_person_id() and role = 'organiser' and branch_id = p_branch and ended_at is null))
$$;

create function public.my_roles() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('role', r.role, 'branch_id', r.branch_id, 'branch', b.name)), '[]'::jsonb)
  from public.roles r left join public.branches b on b.id = r.branch_id
  where r.person_id = public.my_person_id() and r.ended_at is null
$$;

/**
 * Where someone is on the pathway. Worked out from the record, unless an organiser has set it.
 * contact -> supporter (has an account) -> member (has joined) -> active (did something in the
 * last 6 months) -> organiser (holds a role).
 */
create function public.stage_of(p public.people) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(p.stage_override, case
    when exists (select 1 from public.roles r where r.person_id = p.id and r.ended_at is null) then 'organiser'
    when p.status = 'member' and exists (select 1 from public.signatures s where s.person_id = p.id and s.at > now() - interval '6 months') then 'active'
    when p.status = 'member' then 'member'
    when p.status = 'contact' then 'contact'
    else 'supporter' end)
$$;

-- ---- Things a signed-in person does for themselves ---------------------------

create function public.sign_campaign(p_campaign text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not exists (select 1 from public.campaigns where id = p_campaign and status = 'open') then raise exception 'This campaign is not open'; end if;
  insert into public.signatures (campaign_id, person_id) values (p_campaign, me) on conflict do nothing;
end $$;

create function public.unsign_campaign(p_campaign text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  delete from public.signatures where campaign_id = p_campaign and person_id = me;
end $$;

/** Signature counts for campaigns anyone can see. Counts only, never names. */
create function public.campaign_counts() returns table (campaign_id text, signatures bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, count(s.person_id) from public.campaigns c left join public.signatures s on s.campaign_id = c.id
  where c.status in ('open', 'closed') group by c.id
$$;

/** Supporter to member: a name, a postcode and accepting the rules. Dues come later. */
create function public.become_member(p_name text, p_postcode text, p_rules_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  if length(trim(p_name)) not between 2 and 80 then raise exception 'Give your name'; end if;
  if upper(replace(p_postcode, ' ', '')) !~ '^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$' then raise exception 'Not a UK postcode'; end if;
  update public.people set name = trim(p_name), postcode = upper(trim(p_postcode)), rules_version = left(p_rules_version, 40),
    status = 'member', member_since = coalesce(member_since, now()), updated_at = now()
  where id = me;
end $$;

-- Your own data now includes what you signed, your roles, and any notes organisers wrote about you.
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
    'roles', coalesce((select jsonb_agg(jsonb_build_object('role', r.role, 'branch_id', r.branch_id, 'granted_at', r.granted_at)) from public.roles r where r.person_id = p.id and r.ended_at is null), '[]'::jsonb),
    'notes_about_you', coalesce((select jsonb_agg(jsonb_build_object('at', n.at, 'text', n.text) order by n.at) from public.notes n where n.person_id = p.id), '[]'::jsonb)
  )
  from public.people p where p.auth_user_id = (select auth.uid())
$$;

-- ---- The organiser's view ----------------------------------------------------

/**
 * The people an organiser may see, without email or phone. Filters are optional.
 * p_branch 'none' means people outside every branch (admins only).
 */
create function public.org_people(p_branch text default null, p_status text default null, p_stage text default null,
  p_council text default null, p_campaign text default null, p_search text default null)
returns table (id uuid, name text, status text, stage text, council_code text, ward text, constituency text, stations text[],
  branch_id text, joined_at timestamptz, email_news boolean, signatures bigint, open_tasks bigint, last_note_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.status, public.stage_of(p), p.council_code, p.ward, p.constituency, p.stations, p.branch_id, p.joined_at,
    coalesce((select c.state = 'in' from public.consents c where c.person_id = p.id and c.channel = 'email' and c.purpose = 'news' order by c.at desc limit 1), false),
    (select count(*) from public.signatures s where s.person_id = p.id),
    (select count(*) from public.tasks t where t.person_id = p.id and t.done_at is null),
    (select max(n.at) from public.notes n where n.person_id = p.id)
  from public.people p
  where public.can_organise(p.branch_id)
    and (p_branch is null or (p_branch = 'none' and p.branch_id is null) or p.branch_id = p_branch)
    and (p_status is null or p.status = p_status)
    and (p_stage is null or public.stage_of(p) = p_stage)
    and (p_council is null or p.council_code = p_council)
    and (p_campaign is null or exists (select 1 from public.signatures s where s.person_id = p.id and s.campaign_id = p_campaign))
    and (p_search is null or p.name ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%' or p.ward ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%')
  order by p.joined_at desc
  limit 500
$$;

/** One person in full, for someone allowed to see them. Every look is written to the audit log. */
create function public.org_person(p_id uuid) returns jsonb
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
    'email_news', coalesce((select c.state = 'in' from public.consents c where c.person_id = p.id and c.channel = 'email' and c.purpose = 'news' order by c.at desc limit 1), false),
    'signatures', coalesce((select jsonb_agg(jsonb_build_object('title', c.title, 'at', s.at) order by s.at desc)
      from public.signatures s join public.campaigns c on c.id = s.campaign_id where s.person_id = p.id), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('at', n.at, 'text', n.text, 'author', coalesce(a.name, 'An organiser')) order by n.at desc)
      from public.notes n left join public.people a on a.id = n.author_id where n.person_id = p.id), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'text', t.text, 'due', t.due, 'done_at', t.done_at) order by t.done_at nulls first, t.due nulls last)
      from public.tasks t where t.person_id = p.id), '[]'::jsonb)
  );
end $$;

create function public.org_add_note(p_person uuid, p_text text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.people where id = p_person and public.can_organise(branch_id)) then raise exception 'Not found'; end if;
  insert into public.notes (person_id, author_id, text) values (p_person, public.my_person_id(), trim(p_text));
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'added a note', p_person::text);
end $$;

create function public.org_add_task(p_person uuid, p_text text, p_due date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.people where id = p_person and public.can_organise(branch_id)) then raise exception 'Not found'; end if;
  insert into public.tasks (person_id, owner_id, text, due) values (p_person, public.my_person_id(), trim(p_text), p_due);
end $$;

create function public.org_done_task(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks set done_at = now() where id = p_id and done_at is null
    and (owner_id = public.my_person_id() or exists (select 1 from public.people p where p.id = person_id and public.can_organise(p.branch_id)));
  if not found then raise exception 'Not found'; end if;
end $$;

/** My open follow-ups, soonest first. */
create function public.org_my_tasks() returns table (id bigint, person_id uuid, person text, text text, due date)
language sql stable security definer set search_path = '' as $$
  select t.id, t.person_id, p.name, t.text, t.due from public.tasks t left join public.people p on p.id = t.person_id
  where t.owner_id = public.my_person_id() and t.done_at is null and exists (select 1 from public.roles r where r.person_id = t.owner_id and r.ended_at is null)
  order by t.due nulls last, t.created_at
$$;

/** Set or clear someone's pathway stage by hand. A reason is required to set one. */
create function public.org_set_stage(p_person uuid, p_stage text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.people where id = p_person and public.can_organise(branch_id)) then raise exception 'Not found'; end if;
  if p_stage is not null and length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason'; end if;
  update public.people set stage_override = p_stage, stage_override_reason = case when p_stage is null then null else left(trim(p_reason), 200) end, updated_at = now() where id = p_person;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'set stage to ' || coalesce(p_stage, 'automatic'), p_person::text);
end $$;

/** Every campaign an organiser may manage, drafts included, with its signature count. */
create function public.org_campaigns() returns table (id text, title text, summary text, ask text, target integer, branch_id text, status text, signatures bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, c.title, c.summary, c.ask, c.target, c.branch_id, c.status, (select count(*) from public.signatures s where s.campaign_id = c.id)
  from public.campaigns c where public.can_organise(c.branch_id) order by c.created_at desc
$$;

/** Create or change a campaign. Branch organisers run branch campaigns; Rally-wide ones need an admin. */
create function public.org_save_campaign(p_id text, p_title text, p_summary text, p_ask text, p_target integer, p_branch text, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare existing public.campaigns;
begin
  if not public.can_organise(p_branch) then raise exception 'Not allowed'; end if;
  select * into existing from public.campaigns where id = p_id;
  if existing.id is not null and not public.can_organise(existing.branch_id) then raise exception 'Not allowed'; end if;
  insert into public.campaigns (id, title, summary, ask, target, branch_id, status, created_by)
  values (p_id, trim(p_title), trim(p_summary), trim(p_ask), p_target, p_branch, p_status, public.my_person_id())
  on conflict (id) do update set title = excluded.title, summary = excluded.summary, ask = excluded.ask, target = excluded.target, branch_id = excluded.branch_id, status = excluded.status;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'saved campaign (' || p_status || ')', p_id);
end $$;

revoke execute on function public.is_admin(), public.can_organise(text), public.my_roles(), public.stage_of(public.people),
  public.sign_campaign(text), public.unsign_campaign(text), public.campaign_counts(), public.become_member(text, text, text),
  public.org_people(text, text, text, text, text, text), public.org_person(uuid), public.org_add_note(uuid, text),
  public.org_add_task(uuid, text, date), public.org_done_task(bigint), public.org_my_tasks(), public.org_set_stage(uuid, text, text),
  public.org_campaigns(), public.org_save_campaign(text, text, text, text, integer, text, text) from public, anon;
grant execute on function public.campaign_counts() to anon, authenticated;
grant execute on function public.is_admin(), public.can_organise(text), public.my_roles(),
  public.sign_campaign(text), public.unsign_campaign(text), public.become_member(text, text, text),
  public.org_people(text, text, text, text, text, text), public.org_person(uuid), public.org_add_note(uuid, text),
  public.org_add_task(uuid, text, date), public.org_done_task(bigint), public.org_my_tasks(), public.org_set_stage(uuid, text, text),
  public.org_campaigns(), public.org_save_campaign(text, text, text, text, integer, text, text) to authenticated;
