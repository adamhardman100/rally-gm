/**
 * Call lists and one-to-one conversations.
 *
 * An organiser turns the filter they are looking at into a call list, then works through it one
 * person at a time on a phone, logging what happened from a fixed list of outcomes.
 *
 * Phone numbers are shown in one place only: the person on screen in a call list. Each time a
 * number is shown, that is written to the audit log. A person's own page no longer shows it.
 *
 * Who is never put on a list: anyone tagged "Prefers not to be phoned", anyone whose latest
 * choice about phone calls is "no" (saying "not interested" on a call records that), and anyone
 * whose number was logged as wrong, until they give a new one.
 */

alter table public.people add column phone_set_at timestamptz;

create table public.call_lists (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.people (id) on delete cascade,
  name text not null check (length(name) between 2 and 80),
  audience text not null default '', -- the filter in words
  created_at timestamptz not null default now()
);
create table public.call_list_people (
  list_id bigint not null references public.call_lists (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  primary key (list_id, person_id)
);
create table public.calls (
  id bigint generated always as identity primary key,
  person_id uuid not null references public.people (id) on delete cascade,
  caller_id uuid references public.people (id) on delete set null,
  list_id bigint references public.call_lists (id) on delete set null,
  outcome text not null check (outcome in ('reached', 'no_answer', 'will_come', 'call_back', 'not_interested', 'wrong_number')),
  note text check (note is null or length(note) <= 500),
  at timestamptz not null default now()
);
create index calls_person on public.calls (person_id, at desc);
create index calls_list on public.calls (list_id);

alter table public.call_lists enable row level security;
alter table public.call_list_people enable row level security;
alter table public.calls enable row level security;
revoke all on public.call_lists, public.call_list_people, public.calls from anon, authenticated;

/** Internal: may this person be phoned? */
create function public.can_phone(p public.people) returns boolean
language sql stable security definer set search_path = '' as $$
  select p.phone is not null
    and not exists (select 1 from public.person_tags t where t.person_id = p.id and t.tag_id = 'no-phone')
    and coalesce((select c.state from public.consents c where c.person_id = p.id and c.channel = 'phone' order by c.at desc, c.id desc limit 1), 'in') <> 'out'
    and not exists (select 1 from public.calls k where k.person_id = p.id and k.outcome = 'wrong_number' and k.at > coalesce(p.phone_set_at, '-infinity'))
$$;

-- ---- What a person does for themselves -------------------------------------------

/** Give, change or remove your own phone number. Giving one says an organiser may ring you. */
create function public.set_my_phone(p_phone text, p_wording_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  clean text := nullif(trim(coalesce(p_phone, '')), '');
begin
  if me is null then raise exception 'Not signed in'; end if;
  if clean is not null and (clean !~ '^[0-9 +()-]{7,20}$' or length(regexp_replace(clean, '[^0-9]', '', 'g')) < 7) then raise exception 'That does not look like a phone number'; end if;
  update public.people set phone = clean, phone_set_at = now(), updated_at = now() where id = me;
  insert into public.consents (person_id, channel, purpose, state, source, wording_version)
  values (me, 'phone', 'news', case when clean is null then 'out' else 'in' end, 'account page', left(p_wording_version, 80));
end $$;

-- ---- The organiser's side ---------------------------------------------------------

/** Before making a list: how many in the current filter can be phoned. */
create function public.org_call_preview(p_branch text default null, p_status text default null, p_stage text default null,
  p_council text default null, p_campaign text default null, p_search text default null, p_tag text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('can_call', count(*) filter (where public.can_phone(p)), 'cannot', count(*) filter (where not public.can_phone(p)))
  from public.org_matching(p_branch, p_status, p_stage, p_council, p_campaign, p_search, p_tag) p
$$;

/** Turn the current filter into a call list. The people are fixed at that moment; who can still be phoned is checked again at each call. */
create function public.org_make_call_list(p_name text, p_audience text, p_branch text default null, p_status text default null, p_stage text default null,
  p_council text default null, p_campaign text default null, p_search text default null, p_tag text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  ids uuid[];
  n_all integer;
  new_id bigint;
begin
  if not exists (select 1 from public.roles where person_id = me and ended_at is null) then raise exception 'Not allowed'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Give the list a name'; end if;
  select count(*), array_agg(p.id) filter (where public.can_phone(p)) into n_all, ids
  from public.org_matching(p_branch, p_status, p_stage, p_council, p_campaign, p_search, p_tag) p;
  if coalesce(cardinality(ids), 0) = 0 then raise exception 'Nobody in this list can be phoned'; end if;
  if cardinality(ids) > 500 then raise exception 'That is more than 500 people. Narrow the filter first.'; end if;
  insert into public.call_lists (owner_id, name, audience) values (me, trim(p_name), left(coalesce(p_audience, ''), 300)) returning id into new_id;
  insert into public.call_list_people (list_id, person_id) select new_id, unnest(ids);
  insert into public.audit_log (actor, action, subject) values (me, 'made a call list of ' || cardinality(ids) || ' people', new_id::text);
  return jsonb_build_object('id', new_id, 'added', cardinality(ids), 'left_out', n_all - cardinality(ids));
end $$;

/** My call lists, with how far through each I am. */
create function public.org_call_lists() returns table (id bigint, name text, audience text, created_at timestamptz, people bigint, called bigint)
language sql stable security definer set search_path = '' as $$
  select l.id, l.name, l.audience, l.created_at,
    (select count(*) from public.call_list_people lp where lp.list_id = l.id),
    (select count(distinct k.person_id) from public.calls k where k.list_id = l.id)
  from public.call_lists l where l.owner_id = public.my_person_id() order by l.created_at desc
$$;

create function public.org_delete_call_list(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.call_lists where id = p_id and owner_id = public.my_person_id();
  if not found then raise exception 'Not found'; end if;
end $$;

/**
 * The next person to ring in one of my lists, with their phone number. This is the only place
 * a phone number is shown, and each showing is written to the audit log. Skips anyone already
 * called in this list, anyone who can no longer be phoned, and anyone I may no longer see.
 */
create function public.org_call_next(p_list bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  l public.call_lists;
  p public.people;
  n_left bigint;
begin
  select * into l from public.call_lists where id = p_list and owner_id = me;
  if l.id is null or not exists (select 1 from public.roles where person_id = me and ended_at is null) then raise exception 'Not found'; end if;
  select count(*) into n_left from public.call_list_people lp join public.people x on x.id = lp.person_id
  where lp.list_id = l.id and public.can_organise(x.branch_id) and public.can_phone(x)
    and not exists (select 1 from public.calls k where k.list_id = l.id and k.person_id = x.id);
  select x.* into p from public.call_list_people lp join public.people x on x.id = lp.person_id
  where lp.list_id = l.id and public.can_organise(x.branch_id) and public.can_phone(x)
    and not exists (select 1 from public.calls k where k.list_id = l.id and k.person_id = x.id)
  order by x.name nulls last, x.id limit 1;
  if p.id is not null then
    insert into public.audit_log (actor, action, subject) values (me, 'saw a phone number in a call list', p.id::text);
  end if;
  return jsonb_build_object(
    'list', jsonb_build_object('id', l.id, 'name', l.name),
    'left', n_left,
    'people', (select count(*) from public.call_list_people lp where lp.list_id = l.id),
    'person', case when p.id is null then null else jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone, 'ward', p.ward, 'council_code', p.council_code,
      'status', p.status, 'stage', public.stage_of(p)) end,
    'calls', case when p.id is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('at', k.at, 'outcome', k.outcome, 'note', k.note, 'by', coalesce(c.name, 'An organiser')) order by k.at desc)
      from public.calls k left join public.people c on c.id = k.caller_id where k.person_id = p.id), '[]'::jsonb) end,
    'notes', case when p.id is null then '[]'::jsonb else coalesce((select jsonb_agg(x) from (select jsonb_build_object('at', n.at, 'text', n.text) as x from public.notes n where n.person_id = p.id order by n.at desc limit 3) y), '[]'::jsonb) end
  );
end $$;

/**
 * Log what happened on a call to someone in one of my lists. "Wants a call back" makes a
 * follow-up for me in two days. "Not interested" records that they do not want phone calls.
 */
create function public.org_log_call(p_list bigint, p_person uuid, p_outcome text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  who text;
begin
  if not exists (select 1 from public.call_lists l join public.call_list_people lp on lp.list_id = l.id
      where l.id = p_list and l.owner_id = me and lp.person_id = p_person)
    or not exists (select 1 from public.roles where person_id = me and ended_at is null) then raise exception 'Not found'; end if;
  select coalesce(x.name, 'someone with no name yet') into who from public.people x where x.id = p_person and public.can_organise(x.branch_id);
  if who is null then raise exception 'Not found'; end if;
  if p_outcome is null or p_outcome not in ('reached', 'no_answer', 'will_come', 'call_back', 'not_interested', 'wrong_number') then raise exception 'Choose what happened'; end if;
  insert into public.calls (person_id, caller_id, list_id, outcome, note) values (p_person, me, p_list, p_outcome, nullif(left(trim(coalesce(p_note, '')), 500), ''));
  if p_outcome = 'call_back' then
    insert into public.tasks (person_id, owner_id, text, due) values (p_person, me, 'Call back ' || who || ', who asked for another call', (now() + interval '2 days')::date);
  elsif p_outcome = 'not_interested' then
    insert into public.consents (person_id, channel, purpose, state, source, wording_version) values (p_person, 'phone', 'news', 'out', 'phone call', 'said-not-interested-v1');
  end if;
  insert into public.audit_log (actor, action, subject) values (me, 'logged a call (' || replace(p_outcome, '_', ' ') || ')', p_person::text);
end $$;

-- ---- A person in full: no phone number any more, and their calls ------------------
create or replace function public.org_person(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.people;
begin
  select * into p from public.people where id = p_id;
  if p.id is null or not public.can_organise(p.branch_id) then raise exception 'Not found'; end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'viewed', p_id::text);
  return jsonb_build_object(
    'person', to_jsonb(p) - 'auth_user_id' - 'phone',
    'has_account', p.auth_user_id is not null,
    'has_phone', p.phone is not null,
    'can_phone', public.can_phone(p),
    'stage', public.stage_of(p),
    'branch', (select b.name from public.branches b where b.id = p.branch_id),
    'email_news', public.email_ok(p.id),
    'tags', coalesce((select jsonb_agg(t.tag_id) from public.person_tags t where t.person_id = p.id), '[]'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'role', r.role, 'branch_id', r.branch_id)) from public.roles r where r.person_id = p.id and r.ended_at is null), '[]'::jsonb),
    'signatures', coalesce((select jsonb_agg(jsonb_build_object('title', c.title, 'at', s.at) order by s.at desc)
      from public.signatures s join public.campaigns c on c.id = s.campaign_id where s.person_id = p.id), '[]'::jsonb),
    'actions', coalesce((select jsonb_agg(jsonb_build_object('title', c.title, 'action', a.action, 'at', a.at) order by a.at desc)
      from public.campaign_actions a join public.campaigns c on c.id = a.campaign_id where a.person_id = p.id), '[]'::jsonb),
    'calls', coalesce((select jsonb_agg(jsonb_build_object('at', k.at, 'outcome', k.outcome, 'note', k.note, 'by', coalesce(c.name, 'An organiser')) order by k.at desc)
      from public.calls k left join public.people c on c.id = k.caller_id where k.person_id = p.id), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('at', n.at, 'text', n.text, 'author', coalesce(a.name, 'An organiser')) order by n.at desc)
      from public.notes n left join public.people a on a.id = n.author_id where n.person_id = p.id), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'text', t.text, 'due', t.due, 'done_at', t.done_at) order by t.done_at nulls first, t.due nulls last)
      from public.tasks t where t.person_id = p.id), '[]'::jsonb),
    'emails', coalesce((select jsonb_agg(jsonb_build_object('subject', m.subject, 'at', ms.at, 'status', ms.status) order by ms.at desc)
      from public.message_sends ms join public.messages m on m.id = ms.message_id where ms.person_id = p.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('stage', h.stage, 'at', h.at, 'reason', h.reason) order by h.at desc, h.id desc) from public.stage_history h where h.person_id = p.id), '[]'::jsonb)
  );
end $$;

-- ---- The report gains calls and conversations per week ----------------------------
create or replace function public.org_report(p_branch text default null) returns jsonb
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
      from (select council_code, count(*) c from mine where council_code is not null group by council_code order by count(*) desc limit 12) x),
    -- The last eight weeks, Monday to Sunday. A conversation is a call where the person was spoken to.
    'calls_weeks', (select jsonb_agg(jsonb_build_object('week', w.d::date,
        'calls', (select count(*) from public.calls k join mine m on m.id = k.person_id where k.at >= w.d and k.at < w.d + interval '7 days'),
        'conversations', (select count(*) from public.calls k join mine m on m.id = k.person_id where k.at >= w.d and k.at < w.d + interval '7 days'
          and k.outcome in ('reached', 'will_come', 'call_back', 'not_interested'))) order by w.d)
      from generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '7 days') w(d))
  )
$$;

-- ---- A person's own data now lists the calls made to them -------------------------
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
    'actions', coalesce((select jsonb_agg(jsonb_build_object('campaign', a.campaign_id, 'title', c.title, 'action', a.action, 'at', a.at) order by a.at)
      from public.campaign_actions a join public.campaigns c on c.id = a.campaign_id where a.person_id = p.id), '[]'::jsonb),
    'votes', coalesce((select jsonb_agg(jsonb_build_object('proposal', v.proposal_id, 'title', pr.title, 'choice', v.choice, 'at', v.at) order by v.at)
      from public.votes v join public.proposals pr on pr.id = v.proposal_id where v.person_id = p.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', e.id, 'title', e.title, 'starts_at', e.starts_at, 'place', e.place, 'attended', r.attended) order by e.starts_at)
      from public.event_rsvps r join public.events e on e.id = r.event_id where r.person_id = p.id), '[]'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('role', r.role, 'branch_id', r.branch_id, 'granted_at', r.granted_at)) from public.roles r where r.person_id = p.id and r.ended_at is null), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(t.name) from public.person_tags pt join public.tags t on t.id = pt.tag_id where pt.person_id = p.id), '[]'::jsonb),
    'notes_about_you', coalesce((select jsonb_agg(jsonb_build_object('at', n.at, 'text', n.text) order by n.at) from public.notes n where n.person_id = p.id), '[]'::jsonb),
    'calls_to_you', coalesce((select jsonb_agg(jsonb_build_object('at', k.at, 'outcome', k.outcome, 'note', k.note) order by k.at) from public.calls k where k.person_id = p.id), '[]'::jsonb),
    'emails_to_you', coalesce((select jsonb_agg(jsonb_build_object('subject', m.subject, 'at', ms.at, 'status', ms.status) order by ms.at)
      from public.message_sends ms join public.messages m on m.id = ms.message_id where ms.person_id = p.id and m.status = 'captured'), '[]'::jsonb)
  )
  from public.people p where p.auth_user_id = (select auth.uid())
$$;

revoke execute on function public.can_phone(public.people), public.set_my_phone(text, text),
  public.org_call_preview(text, text, text, text, text, text, text), public.org_make_call_list(text, text, text, text, text, text, text, text, text),
  public.org_call_lists(), public.org_delete_call_list(bigint), public.org_call_next(bigint), public.org_log_call(bigint, uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_my_phone(text, text),
  public.org_call_preview(text, text, text, text, text, text, text), public.org_make_call_list(text, text, text, text, text, text, text, text, text),
  public.org_call_lists(), public.org_delete_call_list(bigint), public.org_call_next(bigint), public.org_log_call(bigint, uuid, text, text) to authenticated;
