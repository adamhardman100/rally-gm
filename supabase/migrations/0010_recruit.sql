/**
 * Recruit a neighbour. Each member has a personal invite link holding a random code and nothing
 * else. Someone who joins through it is linked to that member, who sees how many they have
 * brought in (never who) and gets a thank-you email. Organisers can filter by "recruited
 * someone" and see who invited whom on a person's page.
 */

alter table public.people
  add column invite_code text unique,
  add column recruited_by uuid references public.people (id) on delete set null;
create index people_recruited_by on public.people (recruited_by) where recruited_by is not null;

/** A member's own invite code (made the first time they ask) and how many joined through it. */
create function public.my_invite() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me public.people;
begin
  select * into me from public.people where id = public.my_person_id();
  if me.id is null then raise exception 'Not signed in'; end if;
  if me.status <> 'member' then raise exception 'Invite links are for members. Become a member first, from your account page.'; end if;
  if me.invite_code is null then
    update public.people set invite_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 12) where id = me.id returning invite_code into me.invite_code;
  end if;
  return jsonb_build_object('code', me.invite_code, 'recruited', (select count(*) from public.people r where r.recruited_by = me.id));
end $$;

/**
 * Called once, straight after joining through an invite link. Links the new person to the
 * member who invited them. Does nothing for a wrong code, for someone who joined more than a
 * week ago, for someone already linked, or for a member's own code.
 */
create function public.accept_invite(p_code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  update public.people t set recruited_by = r.id, updated_at = now()
  from public.people r
  where t.id = me and t.recruited_by is null and t.joined_at > now() - interval '7 days'
    and r.invite_code = p_code and r.id <> me;
  return found;
end $$;

-- The tag filter also takes "recruited": people who have brought someone in.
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
      or (p_tag = 'recruited' and exists (select 1 from public.people r where r.recruited_by = p.id))
      or (p_tag like 'group:%' and exists (select 1 from public.group_members g where g.person_id = p.id and g.group_id::text = substr(p_tag, 7)))
      or exists (select 1 from public.person_tags t where t.person_id = p.id and t.tag_id = p_tag))
    and (p_search is null or p.name ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%' or p.ward ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%')
$$;

-- A person in full now says who invited them and who they brought in.
create or replace function public.org_person(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.people;
begin
  select * into p from public.people where id = p_id;
  if p.id is null or not public.can_organise(p.branch_id) then raise exception 'Not found'; end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'viewed', p_id::text);
  return jsonb_build_object(
    'person', to_jsonb(p) - 'auth_user_id' - 'phone' - 'invite_code' - 'recruited_by',
    -- Who invited them, and who they brought in: names only, and only people the caller may see.
    'recruited_by', (select case when public.can_organise(r.branch_id) then jsonb_build_object('id', r.id, 'name', coalesce(r.name, 'No name yet')) else jsonb_build_object('name', 'A member in another branch') end
      from public.people r where r.id = p.recruited_by),
    'recruits', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', coalesce(r.name, 'No name yet'), 'joined_at', r.joined_at) order by r.joined_at desc)
      from public.people r where r.recruited_by = p.id and public.can_organise(r.branch_id)), '[]'::jsonb),
    'recruits_count', (select count(*) from public.people r where r.recruited_by = p.id),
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

-- A person's own data counts who they brought in. It never names who invited them.
create or replace function public.my_data() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'person', to_jsonb(p) - 'auth_user_id' - 'added_by' - 'recruited_by',
    'invited_by_a_member', p.recruited_by is not null,
    'recruited', (select count(*) from public.people r where r.recruited_by = p.id),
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

insert into public.automations (id, name, what, kind, wait_days, needs_consent, subject, body, is_on) values
  ('recruit-thanks', 'Thank you for bringing someone in', 'When someone joins through a member''s invite link: a thank-you email to that member. It does not say who joined. Only to people who agreed to email.', 'special', 0, true, 'Someone joined through your link',
   E'Hi {name},\n\nSomeone has just joined Rally through your invite link. Thank you. That is how a union grows: one neighbour at a time.\n\nYour link, and how many people you have brought in, are on your account page:\n\n{site}/account/\n\nRally', true);

create or replace function public.run_extra_automations(p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.automations;
  pr public.proposals;
  r record;
  msg bigint;
  n integer;
  counts jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;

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

revoke execute on function public.my_invite(), public.accept_invite(text) from public, anon, authenticated;
grant execute on function public.my_invite(), public.accept_invite(text) to authenticated;
