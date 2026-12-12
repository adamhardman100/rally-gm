/**
 * Access test. Run this in the SQL editor of the TEST project after any change to the database
 * rules. It makes three throwaway accounts (a plain supporter, a Greater Manchester organiser
 * and an admin), tries what each should and should not be able to do (53 checks), lists every check with
 * PASS or FAIL, and removes the accounts again. Needs the made-up people from
 * supabase/seed/fake_people.sql. Never run it on a project that holds real people.
 */
delete from auth.users where email like 'access.test.%@example.com';

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'access.test.supporter@example.com'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'access.test.organiser@example.com'),
  ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'access.test.admin@example.com');
insert into public.roles (person_id, role, branch_id)
select id, case when email like '%organiser%' then 'organiser' else 'admin' end, case when email like '%organiser%' then 'greater-manchester' end
from public.people where email in ('access.test.organiser@example.com', 'access.test.admin@example.com');

/** Runs one query as the given account and returns its answer as text, or REFUSED if the database said no. */
create or replace function pg_temp.try(p_user uuid, p_query text) returns text
language plpgsql as $$
declare res text;
begin
  perform set_config('request.jwt.claims', case when p_user is null then '{"role":"anon"}' else json_build_object('sub', p_user, 'role', 'authenticated')::text end, true);
  begin
    if p_user is null then set local role anon; else set local role authenticated; end if;
    execute p_query into res;
    reset role;
    return coalesce(res, 'null');
  exception when others then
    reset role;
    return 'REFUSED';
  end;
end $$;

drop table if exists pg_temp.checks;
create temporary table checks (n serial, who text, what text, expected text, got text);

with ids as (
  select '00000000-0000-4000-8000-0000000000a1'::uuid as supporter, '00000000-0000-4000-8000-0000000000b2'::uuid as organiser, '00000000-0000-4000-8000-0000000000c3'::uuid as admin,
    (select id from public.people where source = 'seed' and branch_id = 'greater-manchester' order by email limit 1) as inside,
    (select id from public.people where source = 'seed' and branch_id is null order by email limit 1) as outside,
    (select count(*) from public.people where branch_id = 'greater-manchester') as gm_people,
    (select count(*) from public.people) as all_people
)
insert into checks (who, what, expected, got)
select who, what, expected, pg_temp.try(uid, q) from ids, lateral (values
  -- Signed out
  ('Signed out', 'read people', 'REFUSED', null::uuid, 'select count(*)::text from public.people'),
  ('Signed out', 'read notes', 'REFUSED', null, 'select count(*)::text from public.notes'),
  ('Signed out', 'read messages', 'REFUSED', null, 'select count(*)::text from public.messages'),
  ('Signed out', 'list people as an organiser', 'REFUSED', null, 'select count(*)::text from public.org_people()'),
  ('Signed out', 'see draft campaigns', '0', null, $q$select count(*)::text from public.campaigns where status = 'draft'$q$),
  ('Signed out', 'see campaign counts', 'true', null, 'select (count(*) > 0)::text from public.campaign_counts()'),
  ('Signed out', 'follow a place', 'REFUSED', null, $q$select public.set_follow('station', 'moston', true, 'test')::text$q$),
  ('Signed out', 'run the timer', 'REFUSED', null, 'select public.timer_tick()::text'),
  ('Signed out', 'see who is in a local group', 'REFUSED', null, 'select count(*)::text from public.group_members'),
  ('Signed out', 'see who is coming to events', 'REFUSED', null, 'select count(*)::text from public.event_rsvps'),
  -- A plain supporter
  ('Supporter', 'read people: only their own row', '1', supporter, 'select count(*)::text from public.people'),
  ('Supporter', 'read roles', 'REFUSED', supporter, 'select count(*)::text from public.roles'),
  ('Supporter', 'read notes', 'REFUSED', supporter, 'select count(*)::text from public.notes'),
  ('Supporter', 'read the audit log', 'REFUSED', supporter, 'select count(*)::text from public.audit_log'),
  ('Supporter', 'read who got which email', 'REFUSED', supporter, 'select count(*)::text from public.message_sends'),
  ('Supporter', 'list people as an organiser', '0', supporter, 'select count(*)::text from public.org_people()'),
  ('Supporter', 'open someone else''s record', 'REFUSED', supporter, format('select public.org_person(%L)::text', inside)),
  ('Supporter', 'write a note on someone', 'REFUSED', supporter, format($q$select public.org_add_note(%L, 'x')::text$q$, inside)),
  ('Supporter', 'send an email to a list', 'REFUSED', supporter, $q$select public.org_send_message('Test subject', 'Test body text', 'x')::text$q$),
  ('Supporter', 'add a contact', 'REFUSED', supporter, $q$select public.org_add_contact('Test X', 'access.test.x@example.com', '', 'E08000003', '', '', true, '')::text$q$),
  ('Supporter', 'give themselves a role', 'REFUSED', supporter, format($q$select public.org_grant_role(%L, 'admin', null)::text$q$, (select id from public.people where auth_user_id = supporter))),
  ('Supporter', 'run automations', 'REFUSED', supporter, 'select public.org_run_automations()::text'),
  ('Supporter', 'see their own data', 'access.test.supporter@example.com', supporter, $q$select public.my_data() -> 'person' ->> 'email'$q$),
  ('Supporter', 'sign an open campaign', '', supporter, $q$select public.sign_campaign('test-irwell-spills')::text$q$),
  ('Supporter', 'follow a station', '', supporter, $q$select public.set_follow('station', 'moston', true, 'test')::text$q$),
  ('Supporter', 'run the timer', 'REFUSED', supporter, 'select public.timer_tick()::text'),
  ('Supporter', 'run automations by the back door', 'REFUSED', supporter, 'select public.run_all_automations(now())::text'),
  ('Supporter', 'switch the timer on', 'REFUSED', supporter, 'select public.org_set_timer(true)::text'),
  ('Supporter', 'change the stored open data', 'REFUSED', supporter, $q$select public.org_pretend_alert('station', 'moston')::text$q$),
  ('Supporter', 'read the settings', 'REFUSED', supporter, 'select count(*)::text from public.settings'),
  ('Supporter', 'join a local group before becoming a member', 'REFUSED', supporter, 'select public.join_group((select min(id) from public.groups))::text'),
  ('Supporter', 'start a local group', 'REFUSED', supporter, $q$select public.org_save_group(null, 'Test group', '', 'E08000003', 'open')::text$q$),
  ('Supporter', 'check someone in to an event', 'REFUSED', supporter, format('select public.org_check_in((select min(id) from public.events), %L, true)::text', inside)),
  -- A Greater Manchester organiser
  ('Organiser', 'list people: exactly their branch', gm_people::text, organiser, 'select count(*)::text from public.org_people()'),
  ('Organiser', 'list people outside every branch', '0', organiser, $q$select count(*)::text from public.org_people('none')$q$),
  ('Organiser', 'open someone in their branch', 'true', organiser, format($q$select (public.org_person(%L) ? 'person')::text$q$, inside)),
  ('Organiser', 'open someone outside their branch', 'REFUSED', organiser, format('select public.org_person(%L)::text', outside)),
  ('Organiser', 'write a note outside their branch', 'REFUSED', organiser, format($q$select public.org_add_note(%L, 'x')::text$q$, outside)),
  ('Organiser', 'tag someone outside their branch', 'REFUSED', organiser, format($q$select public.org_set_tag(%L, 'leaflets', true)::text$q$, outside)),
  ('Organiser', 'add a contact outside their branch', 'REFUSED', organiser, $q$select public.org_add_contact('Test X', 'access.test.x@example.com', '', 'E06000014', '', '', true, '')::text$q$),
  ('Organiser', 'email preview never counts other branches', 'true', organiser, format($q$select ((public.org_message_preview() ->> 'would_get')::int + (public.org_message_preview() ->> 'left_out')::int = %s)::text$q$, gm_people)),
  ('Organiser', 'start a Rally-wide campaign', 'REFUSED', organiser, $q$select public.org_save_campaign('test-access', 'Test access', 'x', 'x', null, null, 'draft')::text$q$),
  ('Organiser', 'read people directly: only their own row', '1', organiser, 'select count(*)::text from public.people'),
  ('Organiser', 'give a role', 'REFUSED', organiser, format($q$select public.org_grant_role(%L, 'admin', null)::text$q$, (select id from public.people where auth_user_id = organiser))),
  ('Organiser', 'run automations', 'REFUSED', organiser, 'select public.org_run_automations()::text'),
  ('Organiser', 'read the audit log', '0', organiser, 'select count(*)::text from public.org_audit()'),
  ('Organiser', 'pretend an email bounced', 'REFUSED', organiser, format($q$select public.org_pretend_reply(1, %L, 'bounced')::text$q$, inside)),
  ('Organiser', 'see the timer', 'REFUSED', organiser, 'select public.org_timer()::text'),
  ('Organiser', 'start a group outside their branch', 'REFUSED', organiser, $q$select public.org_save_group(null, 'Test group', '', 'E06000014', 'open')::text$q$),
  ('Organiser', 'plan a Rally-wide event', 'REFUSED', organiser, $q$select public.org_save_event(null, 'Test event', '', 'Test hall', now() + interval '9 days', null, false, null, 'draft')::text$q$),
  -- An admin
  ('Admin', 'list everyone (first 500)', least(all_people, 500)::text, admin, 'select count(*)::text from public.org_people()'),
  ('Admin', 'open someone outside every branch', 'true', admin, format($q$select (public.org_person(%L) ? 'person')::text$q$, outside)),
  ('Admin', 'read people directly: still only their own row', '1', admin, 'select count(*)::text from public.people')
) as t(who, what, expected, uid, q);

delete from auth.users where email like 'access.test.%@example.com';

select case when got = expected then 'PASS' else 'FAIL' end as result, who, what, expected, got from checks order by (got = expected), n;
