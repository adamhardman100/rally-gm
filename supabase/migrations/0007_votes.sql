/**
 * Member votes and decisions, and one small fix to the audit screen.
 *
 * An organiser or admin puts a proposal to a vote: a title, plain words, who it is for (one
 * branch or all of Rally) and when voting opens and closes. Members vote yes, no or abstain,
 * once, and may change their mind until it closes. Nobody but the voter is ever shown how a
 * person voted: no function returns it, and the table cannot be read from the site. Totals are
 * public only after voting closes.
 *
 * The rule for the result, chosen as the simplest sensible default: a proposal passes when more
 * members vote yes than no. Abstentions count towards turnout only. A tie does not pass. There
 * is no minimum turnout.
 */

-- ---- The fix: an account with no name is not a former account ------------------
create or replace function public.org_audit() returns table (at timestamptz, actor text, action text, subject text)
language sql stable security definer set search_path = '' as $$
  select a.at, case when a.actor is null then 'System' when p.id is null then 'A former account' else coalesce(p.name, 'No name yet') end, a.action,
    coalesce((select s.name from public.people s where s.id::text = a.subject), a.subject)
  from public.audit_log a left join public.people p on p.id = a.actor
  where public.is_admin() order by a.at desc limit 200
$$;

-- ---- Proposals and votes --------------------------------------------------------
create table public.proposals (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 3 and 150),
  body text not null check (length(body) between 10 and 5000),
  branch_id text references public.branches (id) on delete set null, -- empty for all of Rally
  opens_at timestamptz not null,
  closes_at timestamptz not null,
  status text not null default 'draft' check (status in ('draft', 'published', 'withdrawn')),
  result jsonb, -- the totals, fixed once voting has closed: yes, no, abstain, eligible
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now(),
  check (closes_at > opens_at)
);

-- How each person voted. Read by nobody: only totals, and "you voted X" to the voter, ever leave here.
create table public.votes (
  proposal_id bigint not null references public.proposals (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  choice text not null check (choice in ('yes', 'no', 'abstain')),
  at timestamptz not null default now(),
  primary key (proposal_id, person_id)
);
create index votes_person on public.votes (person_id);

alter table public.proposals enable row level security;
alter table public.votes enable row level security;
revoke all on public.proposals, public.votes from anon, authenticated;
grant select on public.proposals to anon, authenticated;
create policy "Published proposals are public" on public.proposals for select using (status = 'published');

/** Internal: how many members may vote on a proposal. */
create function public.proposal_electorate(p public.proposals) returns bigint
language sql stable security definer set search_path = '' as $$
  select count(*) from public.people m where m.status = 'member' and (p.branch_id is null or m.branch_id = p.branch_id)
$$;

-- ---- What a member does ---------------------------------------------------------

/** Vote, or change your vote. Members only, while voting is open, and only in your own branch's votes. */
create function public.cast_vote(p_proposal bigint, p_choice text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me public.people;
  p public.proposals;
begin
  select * into me from public.people where id = public.my_person_id();
  if me.id is null then raise exception 'Not signed in'; end if;
  select * into p from public.proposals where id = p_proposal and status = 'published';
  if p.id is null then raise exception 'This vote cannot be found'; end if;
  if now() < p.opens_at then raise exception 'Voting has not opened yet'; end if;
  if now() >= p.closes_at then raise exception 'Voting has closed'; end if;
  if me.status <> 'member' then raise exception 'Only members vote. Become a member first, from your account page.'; end if;
  if p.branch_id is not null and me.branch_id is distinct from p.branch_id then raise exception 'This vote is for members of another branch'; end if;
  if p_choice is null or p_choice not in ('yes', 'no', 'abstain') then raise exception 'Choose yes, no or abstain'; end if;
  insert into public.votes (proposal_id, person_id, choice) values (p.id, me.id, p_choice)
  on conflict (proposal_id, person_id) do update set choice = excluded.choice, at = now();
end $$;

/** How the signed-in person voted. Their own votes only. */
create function public.my_votes() returns table (proposal_id bigint, choice text, at timestamptz)
language sql stable security definer set search_path = '' as $$
  select v.proposal_id, v.choice, v.at from public.votes v where v.person_id = public.my_person_id()
$$;

/** Totals for votes that have closed. Nothing is returned for a vote that is still open. */
create function public.proposal_results() returns table (proposal_id bigint, votes_yes bigint, votes_no bigint, votes_abstain bigint, voted bigint, eligible bigint, passed boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, x.y, x.n, x.a, x.y + x.n + x.a, x.e, x.y > x.n
  from public.proposals p cross join lateral (select
    coalesce((p.result ->> 'yes')::bigint, (select count(*) from public.votes v where v.proposal_id = p.id and v.choice = 'yes')) as y,
    coalesce((p.result ->> 'no')::bigint, (select count(*) from public.votes v where v.proposal_id = p.id and v.choice = 'no')) as n,
    coalesce((p.result ->> 'abstain')::bigint, (select count(*) from public.votes v where v.proposal_id = p.id and v.choice = 'abstain')) as a,
    coalesce((p.result ->> 'eligible')::bigint, public.proposal_electorate(p)) as e) x
  where p.status = 'published' and p.closes_at <= now()
$$;

-- ---- The organiser's side ---------------------------------------------------------

/** Every proposal an organiser may manage, with how many have voted so far. Never who, never how. */
create function public.org_proposals() returns table (id bigint, title text, body text, branch_id text, opens_at timestamptz, closes_at timestamptz, status text, voted bigint, eligible bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.title, p.body, p.branch_id, p.opens_at, p.closes_at, p.status,
    coalesce((p.result ->> 'yes')::bigint + (p.result ->> 'no')::bigint + (p.result ->> 'abstain')::bigint, (select count(*) from public.votes v where v.proposal_id = p.id)),
    coalesce((p.result ->> 'eligible')::bigint, public.proposal_electorate(p))
  from public.proposals p where public.can_organise(p.branch_id) order by p.closes_at desc limit 100
$$;

/**
 * Create a proposal (p_id empty) or change one. Once voting has started the wording and dates
 * are fixed: the only change allowed is to withdraw it. A withdrawn proposal stays withdrawn.
 */
create function public.org_save_proposal(p_id bigint, p_title text, p_body text, p_branch text, p_opens_at timestamptz, p_closes_at timestamptz, p_status text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  old public.proposals;
  out_id bigint;
begin
  if not public.can_organise(p_branch) then raise exception 'Not allowed'; end if;
  if p_status is null or p_status not in ('draft', 'published', 'withdrawn') then raise exception 'Unknown status'; end if;
  if p_id is null then
    if p_closes_at <= p_opens_at then raise exception 'Voting must close after it opens'; end if;
    if p_status = 'published' and p_closes_at <= now() then raise exception 'The closing time has already passed'; end if;
    insert into public.proposals (title, body, branch_id, opens_at, closes_at, status, created_by)
    values (trim(p_title), trim(p_body), p_branch, p_opens_at, p_closes_at, p_status, public.my_person_id()) returning id into out_id;
  else
    select * into old from public.proposals where id = p_id;
    if old.id is null or not public.can_organise(old.branch_id) then raise exception 'Not found'; end if;
    if old.status = 'withdrawn' then raise exception 'This vote was withdrawn. Start a new one instead.'; end if;
    if old.status = 'published' and old.opens_at <= now() then
      if p_status <> 'withdrawn' then raise exception 'Voting has started, so the wording and dates are fixed. You can only withdraw it.'; end if;
      update public.proposals set status = 'withdrawn' where id = p_id;
    else
      if p_closes_at <= p_opens_at then raise exception 'Voting must close after it opens'; end if;
      if p_status = 'published' and p_closes_at <= now() then raise exception 'The closing time has already passed'; end if;
      update public.proposals set title = trim(p_title), body = trim(p_body), branch_id = p_branch, opens_at = p_opens_at, closes_at = p_closes_at, status = p_status where id = p_id;
    end if;
    out_id := p_id;
  end if;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'saved vote (' || p_status || ')', out_id::text);
  return out_id;
end $$;

-- ---- A person's own data now lists how they voted ---------------------------------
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
    'votes', coalesce((select jsonb_agg(jsonb_build_object('proposal', v.proposal_id, 'title', pr.title, 'choice', v.choice, 'at', v.at) order by v.at)
      from public.votes v join public.proposals pr on pr.id = v.proposal_id where v.person_id = p.id), '[]'::jsonb),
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

-- ---- The reminder, and a place for later automations ------------------------------
-- "special" automations have their own rules, so the welcome-email runner leaves them alone.
alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check check (kind in ('email', 'task', 'summary', 'alert', 'special'));
insert into public.automations (id, name, what, kind, wait_days, needs_consent, subject, body, is_on) values
  ('vote-reminder', 'Vote reminder', 'Two days before a vote closes: one email to each member who can vote and has not yet. Only to people who agreed to email.', 'special', 2, true, 'Your vote: {proposal}',
   E'Hi {name},\n\nMembers are deciding:\n\n{proposal}\n\nVoting closes on {closes}, and you have not voted yet. It takes a minute. Organisers cannot see how you vote.\n\n{site}/decisions/\n\nRally', true);

/**
 * Internal: one consent-based automatic email to one person, or a record of why it was skipped
 * (they have not agreed to email, or they have had two automatic emails in seven days already).
 * Returns the message the email was added to, so the caller can reuse it for the next person.
 */
create function public.auto_send(p_auto text, p_person uuid, p_ref text, p_now timestamptz, p_msg bigint, p_subject text, p_body text, p_audience text, p_branch text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  msg bigint := p_msg;
  outcome text;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if not public.email_ok(p_person) then outcome := 'skipped: no consent';
  elsif (select count(*) from public.automation_runs x join public.automations y on y.id = x.automation_id
      where x.person_id = p_person and x.outcome = 'sent' and y.needs_consent and x.at > p_now - interval '7 days') >= 2 then outcome := 'skipped: cap';
  else
    if msg is null then
      insert into public.messages (subject, body, audience, automation_id, branch_id, created_at)
      values (left(p_subject, 150), p_body, left(p_audience, 300), p_auto, p_branch, p_now) returning id into msg;
    end if;
    insert into public.message_sends (message_id, person_id, at) values (msg, p_person, p_now);
    outcome := 'sent';
  end if;
  insert into public.automation_runs (automation_id, person_id, at, outcome, ref) values (p_auto, p_person, p_now, outcome, p_ref);
  return msg;
end $$;

/** Internal: the automations added after alerts. Fixes the totals of closed votes, then sends vote reminders. */
create function public.run_extra_automations(p_now timestamptz) returns jsonb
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
  return counts;
end $$;

create or replace function public.run_all_automations(p_now timestamptz) returns jsonb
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
  return core || public.run_event_automations(p_now) || public.run_alert_automations(p_now) || public.run_extra_automations(p_now);
end $$;

revoke execute on function public.proposal_electorate(public.proposals), public.cast_vote(bigint, text), public.my_votes(), public.proposal_results(),
  public.org_proposals(), public.org_save_proposal(bigint, text, text, text, timestamptz, timestamptz, text),
  public.auto_send(text, uuid, text, timestamptz, bigint, text, text, text, text), public.run_extra_automations(timestamptz) from public, anon, authenticated;
grant execute on function public.proposal_results() to anon, authenticated;
grant execute on function public.cast_vote(bigint, text), public.my_votes(), public.org_proposals(),
  public.org_save_proposal(bigint, text, text, text, timestamptz, timestamptz, text) to authenticated;
