/**
 * Conveners see their own group.
 *
 * A convener is a member who looks after one local group. They are not an organiser. This
 * gives them exactly two things, for their own group only:
 *  - a list of who is in it: names and ward, never an email address or phone number
 *  - a way to email the group through the outbox, under the same rules as any other email:
 *    only people whose latest email choice is "in", never a suppressed address, an unsubscribe
 *    link on every copy, and more than 200 people waits for an admin
 *
 * A group can have two emails from its conveners in any seven days. Every look at the list and
 * every email is written to the audit log. Nothing else opens up: a convener cannot open a
 * person, see the outbox (which shows unsubscribe links) or use any organiser screen.
 */

alter table public.messages add column group_id bigint references public.groups (id) on delete set null;
create index messages_group on public.messages (group_id) where group_id is not null;

/** Is the signed-in person a convener of this open group? Internal. */
create function public.is_convener(p_group bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members m join public.groups g on g.id = m.group_id
    where m.group_id = p_group and m.person_id = public.my_person_id() and m.convener and g.status = 'open')
$$;

/** A convener's view of their own group: names and ward only, and the emails sent to the group. */
create function public.my_group(p_group bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null or not public.is_convener(p_group) then raise exception 'Not allowed'; end if;
  insert into public.audit_log (actor, action, subject) values (me, 'convener saw who is in their group', p_group::text);
  return jsonb_build_object(
    'members', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(p.name, 'No name yet'), 'ward', p.ward, 'convener', m.convener) order by m.convener desc, p.name)
      from public.group_members m join public.people p on p.id = m.person_id where m.group_id = p_group), '[]'::jsonb),
    'can_email', (select count(*) from public.group_members m where m.group_id = p_group and m.person_id <> me and public.email_ok(m.person_id)),
    'left_out', (select count(*) from public.group_members m where m.group_id = p_group and m.person_id <> me and not public.email_ok(m.person_id)),
    'sends_left', greatest(0, 2 - (select count(*) from public.messages x where x.group_id = p_group and x.created_at > now() - interval '7 days'))::int,
    'sent', coalesce((select jsonb_agg(jsonb_build_object('subject', x.subject, 'at', x.created_at, 'status', x.status,
        'recipients', (select count(*) from public.message_sends s where s.message_id = x.id)) order by x.created_at desc)
      from (select * from public.messages y where y.group_id = p_group order by y.created_at desc limit 10) x), '[]'::jsonb)
  );
end $$;

/** A convener emails their group. Goes to the outbox like every other email; nothing is sent. */
create function public.convener_send(p_group bigint, p_subject text, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  g public.groups;
  msg bigint;
  n_ok integer;
  n_out integer;
  waits boolean;
begin
  if me is null or not public.is_convener(p_group) then raise exception 'Not allowed'; end if;
  select * into g from public.groups where id = p_group;
  if (select count(*) from public.messages x where x.group_id = p_group and x.created_at > now() - interval '7 days') >= 2 then
    raise exception 'This group has already had two emails in the last seven days. Try again in a few days.';
  end if;
  select count(*) filter (where public.email_ok(m.person_id)), count(*) filter (where not public.email_ok(m.person_id)) into n_ok, n_out
  from public.group_members m where m.group_id = p_group and m.person_id <> me;
  if n_ok = 0 then raise exception 'Nobody else in this group has agreed to email'; end if;
  waits := not public.is_admin() and n_ok > 200;
  insert into public.messages (sender_id, subject, body, audience, branch_id, group_id, status, left_out)
  values (me, trim(p_subject), trim(p_body), left('Local group: ' || g.name || ', from its convener', 300), g.branch_id, p_group, case when waits then 'waiting' else 'captured' end, n_out)
  returning id into msg;
  insert into public.message_sends (message_id, person_id)
  select msg, m.person_id from public.group_members m where m.group_id = p_group and m.person_id <> me and public.email_ok(m.person_id);
  insert into public.audit_log (actor, action, subject)
  values (me, 'convener ' || case when waits then 'asked to email' else 'emailed' end || ' their group (' || n_ok || ' people)', msg::text);
  return jsonb_build_object('id', msg, 'would_get', n_ok, 'left_out', n_out, 'waiting', waits);
end $$;

/**
 * May the caller see this message in the organiser screens? Admins see all; organisers see
 * their branch's and their own. Sending one as a convener does not open the outbox, because
 * the outbox shows each person's unsubscribe link.
 */
create or replace function public.can_see_message(m public.messages) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin()
    or (m.sender_id = public.my_person_id() and exists (select 1 from public.roles r where r.person_id = public.my_person_id() and r.ended_at is null))
    or (m.branch_id is not null and public.can_organise(m.branch_id))
$$;

revoke execute on function public.is_convener(bigint), public.my_group(bigint), public.convener_send(bigint, text, text),
  public.can_see_message(public.messages) from public, anon, authenticated;
grant execute on function public.my_group(bigint), public.convener_send(bigint, text, text) to authenticated;
