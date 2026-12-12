/**
 * Campaign actions beyond signing: "email your MP" and "complain to the company" (the water
 * company or the train operator).
 *
 * The campaign page drafts a letter in the person's own browser, from the area they saved and
 * the site's open data, and opens it in their own email program. Rally never sees or stores the
 * letter. All that is kept is that the person took that action for that campaign, and when.
 * Taking an action counts towards being an active member, like signing or turning up.
 */

alter table public.campaigns
  add column actions text[] not null default '{}' check (actions <@ array['mp', 'water', 'train']),
  add column letter text check (letter is null or length(letter) <= 2000), -- the point the letter makes; the summary is used when empty
  add column company_email text check (company_email is null or company_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'); -- where company complaints go, if the organiser knows

create table public.campaign_actions (
  campaign_id text not null references public.campaigns (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  action text not null check (action in ('mp', 'water', 'train')),
  at timestamptz not null default now(),
  primary key (campaign_id, person_id, action)
);
create index campaign_actions_person on public.campaign_actions (person_id);

alter table public.campaign_actions enable row level security;
revoke all on public.campaign_actions from anon, authenticated;
grant select on public.campaign_actions to authenticated;
create policy "Read your own campaign actions" on public.campaign_actions for select to authenticated
  using (person_id in (select id from public.people where auth_user_id = (select auth.uid())));

/** Record that the signed-in person took an action the campaign offers. No letter is stored. */
create function public.record_action(p_campaign text, p_action text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not exists (select 1 from public.campaigns where id = p_campaign and status = 'open' and p_action = any (actions)) then raise exception 'This campaign does not have that action open'; end if;
  insert into public.campaign_actions (campaign_id, person_id, action) values (p_campaign, me, p_action)
  on conflict (campaign_id, person_id, action) do update set at = now();
end $$;

/** Choose which actions a campaign offers, the point its letters make, and where company complaints go. */
create function public.org_set_campaign_actions(p_id text, p_actions text[], p_letter text, p_company_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.campaigns c where c.id = p_id and public.can_organise(c.branch_id)) then raise exception 'Not found'; end if;
  if not coalesce(p_actions, '{}') <@ array['mp', 'water', 'train'] then raise exception 'Unrecognised action'; end if;
  if nullif(trim(coalesce(p_company_email, '')), '') is not null and trim(p_company_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That does not look like an email address'; end if;
  update public.campaigns set
    actions = (select coalesce(array_agg(distinct a), '{}') from unnest(p_actions) a),
    letter = nullif(left(trim(coalesce(p_letter, '')), 2000), ''),
    company_email = nullif(lower(trim(coalesce(p_company_email, ''))), '')
  where id = p_id;
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'set campaign actions', p_id);
end $$;

/** For the campaigns an organiser may manage: the actions each offers, its letter wording, and how many people took each action. Counts only. */
create function public.org_campaign_actions() returns table (campaign_id text, actions text[], letter text, company_email text, taken jsonb)
language sql stable security definer set search_path = '' as $$
  select c.id, c.actions, c.letter, c.company_email,
    coalesce((select jsonb_object_agg(x.action, x.people) from (select a.action, count(*) as people from public.campaign_actions a where a.campaign_id = c.id group by a.action) x), '{}'::jsonb)
  from public.campaigns c where public.can_organise(c.branch_id)
$$;

-- Taking an action now counts towards being an active member.
create or replace function public.stage_of(p public.people) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(p.stage_override, case
    when exists (select 1 from public.roles r where r.person_id = p.id and r.ended_at is null) then 'organiser'
    when p.status = 'member' and (
      exists (select 1 from public.signatures s where s.person_id = p.id and s.at > now() - interval '6 months')
      or exists (select 1 from public.campaign_actions ca where ca.person_id = p.id and ca.at > now() - interval '6 months')
      or exists (select 1 from public.event_rsvps e join public.events ev on ev.id = e.event_id where e.person_id = p.id and e.attended and ev.starts_at > now() - interval '6 months')
    ) then 'active'
    when p.status = 'member' then 'member'
    when p.status = 'contact' then 'contact'
    else 'supporter' end)
$$;

-- A person in full now lists the actions they took.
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
    'actions', coalesce((select jsonb_agg(jsonb_build_object('title', c.title, 'action', a.action, 'at', a.at) order by a.at desc)
      from public.campaign_actions a join public.campaigns c on c.id = a.campaign_id where a.person_id = p.id), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('at', n.at, 'text', n.text, 'author', coalesce(a.name, 'An organiser')) order by n.at desc)
      from public.notes n left join public.people a on a.id = n.author_id where n.person_id = p.id), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'text', t.text, 'due', t.due, 'done_at', t.done_at) order by t.done_at nulls first, t.due nulls last)
      from public.tasks t where t.person_id = p.id), '[]'::jsonb),
    'emails', coalesce((select jsonb_agg(jsonb_build_object('subject', m.subject, 'at', ms.at, 'status', ms.status) order by ms.at desc)
      from public.message_sends ms join public.messages m on m.id = ms.message_id where ms.person_id = p.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('stage', h.stage, 'at', h.at, 'reason', h.reason) order by h.at desc, h.id desc) from public.stage_history h where h.person_id = p.id), '[]'::jsonb)
  );
end $$;

-- A person's own data now lists the actions they took.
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
    'emails_to_you', coalesce((select jsonb_agg(jsonb_build_object('subject', m.subject, 'at', ms.at, 'status', ms.status) order by ms.at)
      from public.message_sends ms join public.messages m on m.id = ms.message_id where ms.person_id = p.id and m.status = 'captured'), '[]'::jsonb)
  )
  from public.people p where p.auth_user_id = (select auth.uid())
$$;

revoke execute on function public.record_action(text, text), public.org_set_campaign_actions(text, text[], text, text), public.org_campaign_actions() from public, anon, authenticated;
grant execute on function public.record_action(text, text), public.org_set_campaign_actions(text, text[], text, text), public.org_campaign_actions() to authenticated;
