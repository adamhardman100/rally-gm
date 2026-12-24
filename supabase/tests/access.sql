/**
 * Access test. Run this in the SQL editor of the TEST project after any change to the database
 * rules. It makes four throwaway accounts (a plain supporter, a Greater Manchester organiser,
 * an admin and a group convener), tries what each should and should not be able to do (135 checks), lists every check with
 * PASS or FAIL, and removes the accounts again. Needs the made-up people from
 * supabase/seed/fake_people.sql. Never run it on a project that holds real people.
 */
delete from auth.users where email like 'access.test.%@example.com';

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'access.test.supporter@example.com'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'access.test.organiser@example.com'),
  ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'access.test.admin@example.com'),
  ('00000000-0000-4000-8000-0000000000d4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'access.test.convener@example.com');
insert into public.roles (person_id, role, branch_id)
select id, case when email like '%organiser%' then 'organiser' else 'admin' end, case when email like '%organiser%' then 'greater-manchester' end
from public.people where email in ('access.test.organiser@example.com', 'access.test.admin@example.com');

-- The organiser is also a member, so there is someone who may vote. Three made-up votes: open, closed and a draft.
update public.people set status = 'member', member_since = now(), invite_code = 'ac0000000001' where email = 'access.test.organiser@example.com';
delete from public.proposals where title like 'ACCESS TEST:%';
insert into public.proposals (title, body, branch_id, opens_at, closes_at, status) values
  ('ACCESS TEST: open', 'A made-up vote for the access test.', null, now() - interval '1 day', now() + interval '1 day', 'published'),
  ('ACCESS TEST: closed', 'A made-up vote for the access test.', null, now() - interval '3 days', now() - interval '1 day', 'published'),
  ('ACCESS TEST: draft', 'A made-up vote for the access test.', null, now() + interval '1 day', now() + interval '2 days', 'draft');
insert into public.votes (proposal_id, person_id, choice)
select (select id from public.proposals where title = 'ACCESS TEST: open'), id, 'yes' from public.people where source = 'seed' and branch_id = 'greater-manchester' order by email limit 1;

-- A call list owned by the organiser, holding one made-up person who has a phone number.
insert into public.call_lists (owner_id, name) select id, 'ACCESS TEST list' from public.people where email = 'access.test.organiser@example.com';
insert into public.call_list_people (list_id, person_id)
select (select id from public.call_lists where name = 'ACCESS TEST list'), id from public.people where source = 'seed' and branch_id = 'greater-manchester' and phone is not null order by email limit 1;

-- A local group. The fourth account is its convener and has no role; the supporter and three made-up people are in it.
delete from public.groups where name like 'ACCESS TEST%';
delete from public.messages where subject like 'ACCESS TEST%';
delete from public.people where email like 'access.test.import%@example.com';
update public.people set status = 'member', member_since = now(), name = 'Access Convener' where email = 'access.test.convener@example.com';
insert into public.groups (name, council_code, branch_id) values ('ACCESS TEST group', 'E08000003', 'greater-manchester'), ('ACCESS TEST other group', 'E08000003', 'greater-manchester');
insert into public.group_members (group_id, person_id, convener)
select (select id from public.groups where name = 'ACCESS TEST group'), id, email = 'access.test.convener@example.com'
from public.people where email in ('access.test.convener@example.com', 'access.test.supporter@example.com')
  or id in (select p.id from public.people p where p.source = 'seed' and public.email_ok(p.id) order by p.email limit 3);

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
    (select count(*) from public.people) as all_people,
    -- One constituency inside the branch, and one that is not.
    (select count(*) from public.people where branch_id = 'greater-manchester' and constituency = 'Bury South') as seat_in,
    (select count(*) from public.people where constituency = 'York Central') as seat_out,
    (select count(*) from public.people where constituency = 'Oldham West, Chadderton and Royton') as seat_comma,
    (select id from public.proposals where title = 'ACCESS TEST: open') as v_open,
    (select id from public.proposals where title = 'ACCESS TEST: closed') as v_closed,
    (select id from public.call_lists where name = 'ACCESS TEST list') as c_list,
    '00000000-0000-4000-8000-0000000000d4'::uuid as convener,
    (select id from public.groups where name = 'ACCESS TEST group') as g_mine,
    (select id from public.groups where name = 'ACCESS TEST other group') as g_other,
    -- Four rows for the import: one good with consent and where it was given, one saying yes with no source, one already on the list, one with no usable email.
    '[{"name":"Test Import One","email":"access.test.import1@example.com","council_code":"E08000003","ward":"Test ward","consent":true,"consent_source":"TEST sheet"},{"name":"Test Import Two","email":"access.test.import2@example.com","council_code":"E08000003","consent":true,"consent_source":""},{"name":"Someone Else","email":"access.test.supporter@example.com","council_code":"E08000003","consent":true,"consent_source":"TEST sheet"},{"name":"Bad Row","email":"not-an-email","council_code":"E08000003"}]'::text as imp_rows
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
  ('Signed out', 'see how many members a branch has', 'true', null, $q$select (members > 0)::text from public.branch_counts() where branch_id = 'greater-manchester'$q$),
  ('Signed out', 'branch counts hold numbers only, nothing about a person', 'branch_id,members,supporters', null, $q$select string_agg(k, ',' order by k) from jsonb_object_keys((select to_jsonb(x) from public.branch_counts() x limit 1)) k$q$),
  ('Signed out', 'mark setting up as finished', 'REFUSED', null, 'select public.set_setup_done(true)::text'),
  ('Signed out', 'see who is coming to events', 'REFUSED', null, 'select count(*)::text from public.event_rsvps'),
  ('Signed out', 'read how people voted', 'REFUSED', null, 'select count(*)::text from public.votes'),
  ('Signed out', 'see draft votes', '0', null, $q$select count(*)::text from public.proposals where status = 'draft'$q$),
  ('Signed out', 'see the totals of a vote that is still open', '0', null, format('select count(*)::text from public.proposal_results() where proposal_id = %s', v_open)),
  ('Signed out', 'see the totals of a vote that has closed', '1', null, format('select count(*)::text from public.proposal_results() where proposal_id = %s', v_closed)),
  ('Signed out', 'vote', 'REFUSED', null, format($q$select public.cast_vote(%s, 'yes')::text$q$, v_open)),
  ('Signed out', 'read who took which campaign action', 'REFUSED', null, 'select count(*)::text from public.campaign_actions'),
  ('Signed out', 'record a campaign action', 'REFUSED', null, $q$select public.record_action('test-irwell-spills', 'mp')::text$q$),
  ('Signed out', 'read the log of phone calls', 'REFUSED', null, 'select count(*)::text from public.calls'),
  ('Signed out', 'use an invite code', 'REFUSED', null, $q$select public.accept_invite('ac0000000001')::text$q$),
  -- A plain supporter
  ('Supporter', 'read people: only their own row', '1', supporter, 'select count(*)::text from public.people'),
  ('Supporter', 'put away their own setting-up card', '', supporter, 'select public.set_setup_done(true)::text'),
  ('Supporter', 'the card is put away on their own record', 'true', supporter, 'select (setup_done_at is not null)::text from public.people'),
  ('Supporter', 'bring the setting-up card back', '', supporter, 'select public.set_setup_done(false)::text'),
  ('Supporter', 'the card is back on their own record', 'true', supporter, 'select (setup_done_at is null)::text from public.people'),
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
  ('Supporter', 'vote before becoming a member', 'REFUSED', supporter, format($q$select public.cast_vote(%s, 'yes')::text$q$, v_open)),
  ('Supporter', 'read how people voted', 'REFUSED', supporter, 'select count(*)::text from public.votes'),
  ('Supporter', 'put something to a vote', 'REFUSED', supporter, $q$select public.org_save_proposal(null, 'Test vote', 'A made-up test vote.', null, now(), now() + interval '1 day', 'draft')::text$q$),
  ('Supporter', 'record that they emailed their MP', '', supporter, $q$select public.record_action('test-irwell-spills', 'mp')::text$q$),
  ('Supporter', 'record an action the campaign does not offer', 'REFUSED', supporter, $q$select public.record_action('test-irwell-spills', 'train')::text$q$),
  ('Supporter', 'see only their own campaign actions', '1', supporter, 'select count(*)::text from public.campaign_actions'),
  ('Supporter', 'choose what actions a campaign offers', 'REFUSED', supporter, $q$select public.org_set_campaign_actions('test-irwell-spills', '{mp}', null, null)::text$q$),
  ('Supporter', 'make a call list', 'REFUSED', supporter, $q$select public.org_make_call_list('Test list', 'x')::text$q$),
  ('Supporter', 'open an organiser''s call list', 'REFUSED', supporter, format('select public.org_call_next(%s)::text', c_list)),
  ('Supporter', 'save their own phone number', '', supporter, $q$select public.set_my_phone('07700 900999', 'test')::text$q$),
  ('Supporter', 'get an invite link before becoming a member', 'REFUSED', supporter, 'select public.my_invite()::text'),
  ('Supporter', 'use an invite code that does not exist', 'false', supporter, $q$select public.accept_invite('nosuchcode00')::text$q$),
  ('Supporter', 'join through a member''s invite link', 'true', supporter, $q$select public.accept_invite('ac0000000001')::text$q$),
  ('Supporter', 'be claimed by an invite a second time', 'false', supporter, $q$select public.accept_invite('ac0000000001')::text$q$),
  ('Supporter', 'their own data does not name who invited them', 'false', supporter, $q$select (public.my_data() -> 'person' ? 'recruited_by')::text$q$),
  ('Supporter', 'read the growth figures', 'REFUSED', supporter, 'select count(*)::text from public.growth_snapshots'),
  ('Supporter', 'see growth over time', '0', supporter, $q$select count(*)::text from public.org_growth('greater-manchester')$q$),
  ('Supporter', 'rewrite the growth figures', 'REFUSED', supporter, 'select public.take_growth_snapshot(current_date)::text'),
  ('Supporter', 'see who is in a group they belong to but do not convene', 'REFUSED', supporter, format('select public.my_group(%s)::text', g_mine)),
  ('Supporter', 'email a group they belong to but do not convene', 'REFUSED', supporter, format($q$select public.convener_send(%s, 'ACCESS TEST no', 'A made-up email for the access test.')::text$q$, g_mine)),
  ('Supporter', 'import a list of contacts', 'REFUSED', supporter, format($q$select concat_ws(',', r ->> 'added', r ->> 'with_consent', r ->> 'matched', r ->> 'skipped') from public.org_import_contacts(%L::jsonb, true) r$q$, imp_rows)),
  ('Supporter', 'export people to a file', 'REFUSED', supporter, $q$select count(*)::text from public.org_export('test')$q$),
  -- A group convener with no role
  ('Convener', 'see who is in their own group', '5', convener, format($q$select jsonb_array_length(public.my_group(%s) -> 'members')::text$q$, g_mine)),
  ('Convener', 'the list holds names and wards, nothing else', 'convener,name,ward', convener, format($q$select string_agg(distinct k, ',' order by k) from jsonb_array_elements(public.my_group(%s) -> 'members') m, jsonb_object_keys(m) k$q$, g_mine)),
  ('Convener', 'see who is in a group they do not convene', 'REFUSED', convener, format('select public.my_group(%s)::text', g_other)),
  ('Convener', 'email their group: only people who agreed to email', '3', convener, format($q$select public.convener_send(%s, 'ACCESS TEST one', 'A made-up email for the access test.') ->> 'would_get'$q$, g_mine)),
  ('Convener', 'email their group a second time in a week', '3', convener, format($q$select public.convener_send(%s, 'ACCESS TEST two', 'A made-up email for the access test.') ->> 'would_get'$q$, g_mine)),
  ('Convener', 'email their group a third time in a week', 'REFUSED', convener, format($q$select public.convener_send(%s, 'ACCESS TEST three', 'A made-up email for the access test.')::text$q$, g_mine)),
  ('Convener', 'email a group they do not convene', 'REFUSED', convener, format($q$select public.convener_send(%s, 'ACCESS TEST no', 'A made-up email for the access test.')::text$q$, g_other)),
  ('Convener', 'open the outbox of the email they sent', 'REFUSED', convener, $q$select public.org_outbox((select max(id) from public.messages where subject = 'ACCESS TEST one'))::text$q$),
  ('Convener', 'open a person in their group', 'REFUSED', convener, format('select public.org_person(%L)::text', inside)),
  ('Convener', 'list people as an organiser', '0', convener, 'select count(*)::text from public.org_people()'),
  -- A Greater Manchester organiser
  ('Organiser', 'list people: exactly their branch', gm_people::text, organiser, 'select count(*)::text from public.org_people()'),
  ('Organiser', 'list people outside every branch', '0', organiser, $q$select count(*)::text from public.org_people('none')$q$),
  ('Organiser', 'filter by a constituency in their branch', seat_in::text, organiser, $q$select count(*)::text from public.org_people(p_council => 'constituency:Bury South')$q$),
  ('Organiser', 'filter by a constituency outside their branch: nobody', '0', organiser, $q$select count(*)::text from public.org_people(p_council => 'constituency:York Central')$q$),
  ('Organiser', 'email preview uses the constituency filter', seat_in::text, organiser, $q$select ((r ->> 'would_get')::int + (r ->> 'left_out')::int)::text from public.org_message_preview(p_council => 'constituency:Bury South') r$q$),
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
  ('Organiser', 'vote, as a member', '', organiser, format($q$select public.cast_vote(%s, 'yes')::text$q$, v_open)),
  ('Organiser', 'change their vote while it is open', '', organiser, format($q$select public.cast_vote(%s, 'no')::text$q$, v_open)),
  ('Organiser', 'see their own vote and nobody else''s', 'no', organiser, $q$select string_agg(choice, ',') from public.my_votes()$q$),
  ('Organiser', 'vote after voting has closed', 'REFUSED', organiser, format($q$select public.cast_vote(%s, 'yes')::text$q$, v_closed)),
  ('Organiser', 'read how people voted', 'REFUSED', organiser, 'select count(*)::text from public.votes'),
  ('Organiser', 'put a Rally-wide question to a vote', 'REFUSED', organiser, $q$select public.org_save_proposal(null, 'Test vote', 'A made-up test vote.', null, now(), now() + interval '1 day', 'draft')::text$q$),
  ('Organiser', 'choose the actions of a Rally-wide campaign', 'REFUSED', organiser, $q$select public.org_set_campaign_actions('test-irwell-spills', '{mp}', null, null)::text$q$),
  ('Organiser', 'see action counts for a Rally-wide campaign', '0', organiser, $q$select count(*)::text from public.org_campaign_actions() where campaign_id = 'test-irwell-spills'$q$),
  ('Organiser', 'open a person: the phone number is not there', 'false', organiser, format($q$select (public.org_person(%L) -> 'person' ? 'phone')::text$q$, inside)),
  ('Organiser', 'make a call list from their branch', 'true', organiser, $q$select ((public.org_make_call_list('Test list', 'x') ->> 'added')::int > 0)::text$q$),
  ('Organiser', 'see a phone number inside their own call list', 'true', organiser, format($q$select (public.org_call_next(%s) -> 'person' ? 'phone')::text$q$, c_list)),
  ('Organiser', 'log a call to someone who is not on the list', 'REFUSED', organiser, format($q$select public.org_log_call(%s, %L, 'reached', 'ACCESS TEST')::text$q$, c_list, outside)),
  ('Organiser', 'log a call to the person on the list', '', organiser, format($q$select public.org_log_call(%s, (public.org_call_next(%s) -> 'person' ->> 'id')::uuid, 'no_answer', 'ACCESS TEST')::text$q$, c_list, c_list)),
  ('Organiser', 'see how many joined through their link, as a member', '1', organiser, $q$select public.my_invite() ->> 'recruited'$q$),
  ('Organiser', 'see their branch''s growth over time', 'true', organiser, $q$select (count(*) > 0)::text from public.org_growth('greater-manchester')$q$),
  ('Organiser', 'see growth for all of Rally', '0', organiser, 'select count(*)::text from public.org_growth()'),
  ('Organiser', 'import a list of contacts', 'REFUSED', organiser, format($q$select concat_ws(',', r ->> 'added', r ->> 'with_consent', r ->> 'matched', r ->> 'skipped') from public.org_import_contacts(%L::jsonb, true) r$q$, imp_rows)),
  ('Organiser', 'export people to a file', 'REFUSED', organiser, $q$select count(*)::text from public.org_export('test')$q$),
  -- An admin
  ('Admin', 'filter by any constituency', seat_out::text, admin, $q$select count(*)::text from public.org_people(p_council => 'constituency:York Central')$q$),
  ('Admin', 'a constituency still matches when its commas or capitals differ', seat_comma::text, admin, $q$select count(*)::text from public.org_people(p_council => 'constituency:OLDHAM WEST CHADDERTON and Royton')$q$),
  ('Admin', 'list everyone (first 500)', least(all_people, 500)::text, admin, 'select count(*)::text from public.org_people()'),
  ('Admin', 'preview an import: 2 to add (1 with consent), 1 already here, 1 skipped', '2,1,1,1', admin, format($q$select concat_ws(',', r ->> 'added', r ->> 'with_consent', r ->> 'matched', r ->> 'skipped') from public.org_import_contacts(%L::jsonb, true) r$q$, imp_rows)),
  ('Admin', 'the import itself: the preview added nobody', '2,1,1,1', admin, format($q$select concat_ws(',', r ->> 'added', r ->> 'with_consent', r ->> 'matched', r ->> 'skipped') from public.org_import_contacts(%L::jsonb, false) r$q$, imp_rows)),
  ('Admin', 'import the same file again: nobody is added twice or changed', '0,0,3,1', admin, format($q$select concat_ws(',', r ->> 'added', r ->> 'with_consent', r ->> 'matched', r ->> 'skipped') from public.org_import_contacts(%L::jsonb, false) r$q$, imp_rows)),
  ('Admin', 'consent is kept only where the file says where it was given', 'true,false', admin, $q$select string_agg(agreed_to_email::text, ',' order by email) from public.org_export('test', p_search => 'Test Import')$q$),
  ('Admin', 'an export holds no phone numbers or notes', 'agreed_to_email,branch,constituency,council_code,email,joined_at,name,stage,status,ward', admin, $q$select string_agg(k, ',' order by k) from jsonb_object_keys((select to_jsonb(x) from public.org_export('test') x limit 1)) k$q$),
  ('Admin', 'open someone outside every branch', 'true', admin, format($q$select (public.org_person(%L) ? 'person')::text$q$, outside)),
  ('Admin', 'read people directly: still only their own row', '1', admin, 'select count(*)::text from public.people'),
  ('Admin', 'see how many took an action, not who', '1', admin, $q$select taken ->> 'mp' from public.org_campaign_actions() where campaign_id = 'test-irwell-spills'$q$),
  ('Admin', 'open another organiser''s call list', 'REFUSED', admin, format('select public.org_call_next(%s)::text', c_list)),
  ('Admin', 'see growth for all of Rally', 'true', admin, 'select (count(*) > 0)::text from public.org_growth()'),
  ('Admin', 'read how people voted', 'REFUSED', admin, 'select count(*)::text from public.votes'),
  ('Admin', 'see how many have voted, not who', '2', admin, format('select voted::text from public.org_proposals() where id = %s', v_open)),
  ('Admin', 'change the wording of a vote that has started', 'REFUSED', admin, format($q$select public.org_save_proposal(%s, 'Changed title', 'Changed wording for the test.', null, now(), now() + interval '1 day', 'published')::text$q$, v_open))
) as t(who, what, expected, uid, q);

delete from auth.users where email like 'access.test.%@example.com';
delete from public.proposals where title like 'ACCESS TEST:%';
delete from public.calls where note = 'ACCESS TEST';
delete from public.people where email like 'access.test.import%@example.com';
delete from public.groups where name like 'ACCESS TEST%';
delete from public.messages where subject like 'ACCESS TEST%';

select case when got = expected then 'PASS' else 'FAIL' end as result, who, what, expected, got from checks order by (got = expected), n;
