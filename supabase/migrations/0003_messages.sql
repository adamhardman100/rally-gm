/**
 * Emailing a filtered list of people, in capture mode.
 *
 * Nothing here can send an email: there is no email service connected. A "send" works out who
 * may be emailed and writes one row per person to an outbox, so an organiser can read exactly
 * what each person would have received. Connecting a real sender is a later, separate step.
 *
 * The rules are enforced here, not on the screen:
 *  - only people whose latest email choice is "in" are included, and never a suppressed address
 *  - an organiser can only email people in their own branch
 *  - an organiser's message to more than 200 people waits for an admin to approve it
 *  - every email carries its own unsubscribe link, which works without signing in
 */

create table public.messages (
  id bigint generated always as identity primary key,
  sender_id uuid references public.people (id) on delete set null,
  subject text not null check (length(subject) between 3 and 150),
  body text not null check (length(body) between 10 and 5000),
  audience text not null, -- the filter in words, e.g. "Greater Manchester branch, members"
  branch_id text references public.branches (id) on delete set null, -- the narrowest branch it was sent within; empty for all
  status text not null default 'captured' check (status in ('waiting', 'captured')),
  left_out integer not null default 0, -- matched the filter but had not agreed to email, or suppressed
  created_at timestamptz not null default now(),
  approved_by uuid references public.people (id) on delete set null
);

create table public.message_sends (
  message_id bigint not null references public.messages (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  status text not null default 'captured' check (status in ('captured', 'bounced', 'complained', 'unsubscribed')),
  at timestamptz not null default now(),
  unsubscribe_token uuid not null default gen_random_uuid() unique,
  primary key (message_id, person_id)
);
create index message_sends_person on public.message_sends (person_id);

-- Addresses we must never email again. Holds a fingerprint, not the address, so it can outlive a deleted account.
create table public.suppressions (
  email_hash text primary key,
  reason text not null check (reason in ('bounced', 'complained')),
  at timestamptz not null default now()
);

alter table public.messages enable row level security;
alter table public.message_sends enable row level security;
alter table public.suppressions enable row level security;
revoke all on public.messages, public.message_sends, public.suppressions from anon, authenticated;

create function public.email_hash(p_email text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(lower(trim(p_email)), 'UTF8')), 'hex')
$$;

/** Everyone matching a filter that the caller may see, and whether each may be emailed. Internal. */
create function public.org_recipients(p_branch text, p_status text, p_stage text, p_council text, p_campaign text, p_search text)
returns table (id uuid, ok boolean)
language sql stable security definer set search_path = '' as $$
  select p.id,
    coalesce((select c.state = 'in' from public.consents c where c.person_id = p.id and c.channel = 'email' and c.purpose = 'news' order by c.at desc limit 1), false)
      and not exists (select 1 from public.suppressions s where s.email_hash = public.email_hash(p.email))
  from public.people p
  where public.can_organise(p.branch_id)
    and (p_branch is null or (p_branch = 'none' and p.branch_id is null) or p.branch_id = p_branch)
    and (p_status is null or p.status = p_status)
    and (p_stage is null or public.stage_of(p) = p_stage)
    and (p_council is null or p.council_code = p_council)
    and (p_campaign is null or exists (select 1 from public.signatures s where s.person_id = p.id and s.campaign_id = p_campaign))
    and (p_search is null or p.name ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%' or p.ward ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%')
$$;

/** Before sending: how many would get it, and how many are left out for lack of consent. */
create function public.org_message_preview(p_branch text default null, p_status text default null, p_stage text default null,
  p_council text default null, p_campaign text default null, p_search text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('would_get', count(*) filter (where ok), 'left_out', count(*) filter (where not ok), 'needs_approval', not public.is_admin() and count(*) filter (where ok) > 200)
  from public.org_recipients(p_branch, p_status, p_stage, p_council, p_campaign, p_search)
$$;

create function public.org_send_message(p_subject text, p_body text, p_audience text, p_branch text default null, p_status text default null,
  p_stage text default null, p_council text default null, p_campaign text default null, p_search text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  msg bigint;
  n_ok integer;
  n_out integer;
  waits boolean;
begin
  if not exists (select 1 from public.roles where person_id = me and ended_at is null) then raise exception 'Not allowed'; end if;
  select count(*) filter (where ok), count(*) filter (where not ok) into n_ok, n_out
  from public.org_recipients(p_branch, p_status, p_stage, p_council, p_campaign, p_search);
  if n_ok = 0 then raise exception 'Nobody in this list has agreed to email'; end if;
  waits := not public.is_admin() and n_ok > 200;
  insert into public.messages (sender_id, subject, body, audience, branch_id, status, left_out)
  values (me, trim(p_subject), trim(p_body), left(p_audience, 300), case when p_branch = 'none' then null else p_branch end, case when waits then 'waiting' else 'captured' end, n_out)
  returning id into msg;
  -- The people are fixed now, so an approval later cannot reach anyone who has since been added.
  insert into public.message_sends (message_id, person_id)
  select msg, r.id from public.org_recipients(p_branch, p_status, p_stage, p_council, p_campaign, p_search) r where r.ok;
  insert into public.audit_log (actor, action, subject) values (me, case when waits then 'asked to send message' else 'sent message' end || ' to ' || n_ok || ' people', msg::text);
  return jsonb_build_object('id', msg, 'would_get', n_ok, 'left_out', n_out, 'waiting', waits);
end $$;

/** An admin approves a large send. Anyone who has opted out since it was written is dropped first. */
create function public.org_approve_message(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  delete from public.message_sends ms where ms.message_id = p_id and not coalesce(
    (select c.state = 'in' from public.consents c where c.person_id = ms.person_id and c.channel = 'email' and c.purpose = 'news' order by c.at desc limit 1), false);
  update public.messages set status = 'captured', approved_by = public.my_person_id() where id = p_id and status = 'waiting';
  if not found then raise exception 'Not found'; end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'approved message', p_id::text);
end $$;

/** May the caller see this message? Admins see all; organisers see their own and their branch's. */
create function public.can_see_message(m public.messages) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or m.sender_id = public.my_person_id() or (m.branch_id is not null and public.can_organise(m.branch_id))
$$;

create function public.org_messages() returns table (id bigint, subject text, audience text, sender text, status text, created_at timestamptz,
  recipients bigint, left_out integer, bounced bigint, unsubscribed bigint)
language sql stable security definer set search_path = '' as $$
  select m.id, m.subject, m.audience, coalesce(p.name, 'An organiser'), m.status, m.created_at,
    (select count(*) from public.message_sends s where s.message_id = m.id), m.left_out,
    (select count(*) from public.message_sends s where s.message_id = m.id and s.status in ('bounced', 'complained')),
    (select count(*) from public.message_sends s where s.message_id = m.id and s.status = 'unsubscribed')
  from public.messages m left join public.people p on p.id = m.sender_id
  where public.can_see_message(m) order by m.created_at desc limit 100
$$;

/** The outbox for one message: the email as written, and who it went to (names only, first 50). */
create function public.org_outbox(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.messages;
begin
  select * into m from public.messages where id = p_id;
  if m.id is null or not public.can_see_message(m) then raise exception 'Not found'; end if;
  return jsonb_build_object('id', m.id, 'subject', m.subject, 'body', m.body, 'status', m.status, 'audience', m.audience,
    'sends', coalesce((select jsonb_agg(x) from (
      select jsonb_build_object('person_id', s.person_id, 'name', p.name, 'status', s.status, 'token', s.unsubscribe_token) as x
      from public.message_sends s join public.people p on p.id = s.person_id where s.message_id = m.id order by p.name limit 50) t), '[]'::jsonb));
end $$;

/** The link at the foot of every email. Works without signing in: the token is the proof. */
create function public.unsubscribe(p_token uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare who uuid;
begin
  update public.message_sends set status = 'unsubscribed' where unsubscribe_token = p_token returning person_id into who;
  if who is null then return false; end if;
  insert into public.consents (person_id, channel, purpose, state, source, wording_version) values (who, 'email', 'news', 'out', 'unsubscribe link', 'unsubscribe-v1');
  return true;
end $$;

/** Test only: pretend the email service reported a bounce or a spam complaint. Admins only. */
create function public.org_pretend_reply(p_message bigint, p_person uuid, p_kind text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if p_kind not in ('bounced', 'complained') then raise exception 'Unknown reply'; end if;
  update public.message_sends set status = p_kind where message_id = p_message and person_id = p_person;
  if not found then raise exception 'Not found'; end if;
  insert into public.suppressions (email_hash, reason) select public.email_hash(email), p_kind from public.people where id = p_person on conflict do nothing;
  if p_kind = 'complained' then
    insert into public.consents (person_id, channel, purpose, state, source, wording_version) values (p_person, 'email', 'news', 'out', 'spam complaint', 'complaint-v1');
  end if;
end $$;

-- A person's own data now lists the emails addressed to them.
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
    'notes_about_you', coalesce((select jsonb_agg(jsonb_build_object('at', n.at, 'text', n.text) order by n.at) from public.notes n where n.person_id = p.id), '[]'::jsonb),
    'emails_to_you', coalesce((select jsonb_agg(jsonb_build_object('subject', m.subject, 'at', ms.at, 'status', ms.status) order by ms.at)
      from public.message_sends ms join public.messages m on m.id = ms.message_id where ms.person_id = p.id and m.status = 'captured'), '[]'::jsonb)
  )
  from public.people p where p.auth_user_id = (select auth.uid())
$$;

revoke execute on function public.email_hash(text), public.org_recipients(text, text, text, text, text, text),
  public.org_message_preview(text, text, text, text, text, text), public.org_send_message(text, text, text, text, text, text, text, text, text),
  public.org_approve_message(bigint), public.can_see_message(public.messages), public.org_messages(), public.org_outbox(bigint),
  public.unsubscribe(uuid), public.org_pretend_reply(bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.unsubscribe(uuid) to anon, authenticated;
grant execute on function public.org_message_preview(text, text, text, text, text, text), public.org_send_message(text, text, text, text, text, text, text, text, text),
  public.org_approve_message(bigint), public.org_messages(), public.org_outbox(bigint), public.org_pretend_reply(bigint, uuid, text) to authenticated;
