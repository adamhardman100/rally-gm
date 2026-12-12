/**
 * Made-up people, campaigns and votes for testing the organiser screens. Safe to run again: it clears the last lot first.
 * Nobody here is real. Names are 'Test Person 041', emails end @example.com (reserved, can never
 * reach an inbox) and phone numbers are from Ofcom's reserved drama range. The postcodes are real
 * so that councils, wards and stations look right; a postcode with a made-up name is nobody's data.
 * Never run this on a project that holds real people.
 */
delete from public.people where source = 'seed';
delete from public.campaigns where id in ('test-northern-cancellations', 'test-irwell-spills', 'test-draft-flytipping');

with places (postcode, council_code, ward, constituency, station) as (values
  ('BL1 7AE', 'E08000001', 'Astley Bridge', 'Bolton North East', 'hall-i-th-wood'),
  ('BL1 5BU', 'E08000001', 'Heaton, Lostock & Chew Moor', 'Bolton West', 'lostock'),
  ('BL9 8JD', 'E08000002', 'Unsworth', 'Bury South', 'clifton-manchester'),
  ('BL9 7NH', 'E08000002', 'Bury East', 'Bury North', 'castleton-manchester'),
  ('M14 4RH', 'E08000003', 'Moss Side', 'Manchester Rusholme', 'manchester-oxford-road'),
  ('M14 7DW', 'E08000003', 'Fallowfield', 'Manchester Rusholme', 'mauldeth-road'),
  ('M9 6SL', 'E08000003', 'Charlestown', 'Blackley and Middleton South', 'moston'),
  ('M9 7DX', 'E08000003', 'Charlestown', 'Blackley and Middleton South', 'moston'),
  ('M40 5NE', 'E08000003', 'Moston', 'Blackley and Middleton South', 'moston'),
  ('M40 9NZ', 'E08000003', 'Moston', 'Blackley and Middleton South', 'moston'),
  ('OL1 3BQ', 'E08000004', 'Coldhurst', 'Oldham West, Chadderton and Royton', 'mills-hill-manchester'),
  ('OL1 9SJ', 'E08000004', 'Coldhurst', 'Oldham West, Chadderton and Royton', 'mills-hill-manchester'),
  ('OL16 1JX', 'E08000005', 'Central Rochdale', 'Rochdale', 'rochdale'),
  ('OL16 4TY', 'E08000005', 'Kingsway', 'Rochdale', 'rochdale'),
  ('M6 8NP', 'E08000006', 'Claremont', 'Salford', 'eccles'),
  ('M6 6RP', 'E08000006', 'Pendleton & Charlestown', 'Salford', 'salford-crescent'),
  ('SK1 4NS', 'E08000007', 'Manor', 'Hazel Grove', 'davenport'),
  ('SK1 1XU', 'E08000007', 'Brinnington & Stockport Central', 'Stockport', 'stockport'),
  ('SK4 5NG', 'E08000007', 'Heatons North', 'Stockport', 'reddish-south'),
  ('SK4 4DL', 'E08000007', 'Heatons North', 'Stockport', 'heaton-chapel'),
  ('OL6 9AD', 'E08000008', 'Ashton Hurst', 'Ashton-under-Lyne', 'mossley-manchester'),
  ('OL6 8DT', 'E08000008', 'Ashton Hurst', 'Ashton-under-Lyne', 'ashton-under-lyne'),
  ('M33 3FY', 'E08000009', 'Brooklands', 'Wythenshawe and Sale East', 'navigation-road'),
  ('M33 3TL', 'E08000009', 'Brooklands', 'Wythenshawe and Sale East', 'navigation-road'),
  ('WN1 9ZZ', 'E08000010', 'Wigan Central', 'Wigan', 'wigan-wallgate'),
  ('WN1 1PX', 'E08000010', 'Wigan Central', 'Wigan', 'wigan-wallgate'),
  ('WN7 3ES', 'E08000010', 'Leigh South', 'Leigh and Atherton', 'atherton'),
  ('WN7 4GP', 'E08000010', 'Leigh South', 'Leigh and Atherton', 'atherton'),
  ('LS6 3HQ', 'E08000035', 'Headingley & Hyde Park', 'Leeds Central and Headingley', 'burley-park'),
  ('LS6 1EZ', 'E08000035', 'Headingley & Hyde Park', 'Leeds Central and Headingley', 'burley-park'),
  ('YO10 3AG', 'E06000014', 'Hull Road', 'York Central', 'york'),
  ('YO10 4LU', 'E06000014', 'Fulford & Heslington', 'York Outer', 'york'),
  ('BS3 4SU', 'E06000023', 'Windmill Hill', 'Bristol South', 'bedminster'),
  ('BS3 1GA', 'E06000023', 'Southville', 'Bristol South', 'parson-street'),
  ('L8 4YT', 'E08000012', 'Dingle', 'Liverpool Riverside', 'brunswick'),
  ('L8 6QW', 'E08000012', 'Dingle', 'Liverpool Riverside', 'brunswick')
), seed_places as (select row_number() over () as n, * from places)
insert into public.people (email, name, postcode, council_code, ward, constituency, stations, branch_id, status, source, privacy_version, joined_at, member_since, phone)
select 'test.person.' || lpad(i::text, 3, '0') || '@example.com', 'Test Person ' || lpad(i::text, 3, '0'),
  case when st = 'member' then pl.postcode end, pl.council_code, pl.ward, pl.constituency, array[pl.station],
  (select branch_id from public.branch_councils bc where bc.council_code = pl.council_code), st, 'seed', 'draft-2026-12',
  now() - (((i * 37) % 400) || ' days')::interval,
  case when st = 'member' then now() - (((i * 37) % 300) || ' days')::interval end,
  case when i % 5 = 0 then '07700 900' || lpad(i::text, 3, '0') end
from generate_series(1, 300) i
join seed_places pl on pl.n = 1 + (i * 7) % (select count(*) from seed_places)
cross join lateral (select case when i % 20 < 3 then 'contact' when i % 20 < 12 then 'supporter' when i % 20 < 19 then 'member' else 'lapsed' end as st) s;

-- Two in three said yes to email.
insert into public.consents (person_id, channel, purpose, state, source, wording_version)
select id, 'email', 'news', case when right(name, 3)::int % 3 = 0 then 'out' else 'in' end, 'seed', 'news-v1' from public.people where source = 'seed' and status <> 'contact';

insert into public.campaigns (id, title, summary, ask, target, branch_id, status) values
  ('test-northern-cancellations', 'TEST: Publish every cancelled train, station by station', 'A made-up campaign for testing. Passengers at the worst stations lose hours each month and get no explanation. We want the figures published for every station, every four weeks, with the reason for each cancellation.', 'To the train operator and Transport for Greater Manchester', 500, 'greater-manchester', 'open'),
  ('test-irwell-spills', 'TEST: Fix the ten overflows that spill most', 'A made-up campaign for testing. Ten overflows account for a large share of the hours of sewage spilled in our rivers. We want a dated plan to fix each of them.', 'To the water company and its regulator', 1000, null, 'open'),
  ('test-draft-flytipping', 'TEST: One fine for every ten fly-tips', 'A made-up draft for testing. Not visible to the public.', 'To the council', 200, 'greater-manchester', 'draft');

-- What each open campaign lets people do beyond signing.
update public.campaigns set actions = '{mp,train}', letter = 'I want the cancellation figures for every station published every four weeks, with the reason for each cancelled train.' where id = 'test-northern-cancellations';
update public.campaigns set actions = '{mp,water}', letter = 'I want a dated plan to fix the ten storm overflows that spill the most sewage into our rivers.' where id = 'test-irwell-spills';

insert into public.signatures (campaign_id, person_id, at)
select 'test-northern-cancellations', id, now() - ((right(name, 3)::int % 90) || ' days')::interval from public.people where source = 'seed' and status <> 'contact' and branch_id is not null and right(name, 3)::int % 3 <> 1;
insert into public.signatures (campaign_id, person_id, at)
select 'test-irwell-spills', id, now() - ((right(name, 3)::int % 200 + 150) || ' days')::interval from public.people where source = 'seed' and status <> 'contact' and right(name, 3)::int % 4 = 0;

insert into public.notes (person_id, text, at)
select id, 'Test note: met at the station stall, keen to help with leafleting.', now() - interval '12 days' from public.people where source = 'seed' and right(name, 3)::int % 17 = 0;

-- Three made-up votes: one open now, one decided, one draft.
delete from public.proposals where title like 'TEST:%';
insert into public.proposals (title, body, branch_id, opens_at, closes_at, status) values
  ('TEST: Make sewage spills our first campaign of 2027', E'A made-up proposal for testing.\n\nWe can only run one big campaign at a time. This proposes that the first one of 2027 is about sewage spills into our rivers, ahead of trains and fly-tipping.\n\nA yes means organisers plan the spills campaign first. A no means the choice comes back to members with other options.', null, now() - interval '3 days', now() + interval '10 days', 'published'),
  ('TEST: Hold branch meetings on the first Tuesday of the month', E'A made-up proposal for testing.\n\nA fixed evening makes meetings easier to plan around. A yes means the Greater Manchester branch meets on the first Tuesday of every month at 7pm.', 'greater-manchester', now() - interval '30 days', now() - interval '16 days', 'published'),
  ('TEST: A draft that members cannot see', E'A made-up draft for testing. Not visible to the public.', 'greater-manchester', now() + interval '7 days', now() + interval '14 days', 'draft');
insert into public.votes (proposal_id, person_id, choice, at)
select (select id from public.proposals where title = 'TEST: Hold branch meetings on the first Tuesday of the month'), id,
  case right(name, 3)::int % 5 when 0 then 'no' when 1 then 'abstain' else 'yes' end, now() - interval '20 days'
from public.people where source = 'seed' and status = 'member' and branch_id = 'greater-manchester' and right(name, 3)::int % 3 <> 0;

-- A few made-up people wrote to their MP.
insert into public.campaign_actions (campaign_id, person_id, action, at)
select 'test-northern-cancellations', id, 'mp', now() - ((right(name, 3)::int % 40) || ' days')::interval from public.people where source = 'seed' and status = 'member' and branch_id is not null and right(name, 3)::int % 6 = 2;

-- Made-up phone calls over the last seven weeks, so the report has something to show.
insert into public.calls (person_id, outcome, note, at)
select id, (array['reached', 'no_answer', 'will_come', 'no_answer', 'call_back'])[1 + (right(name, 3)::int / 10) % 5], 'Test call.', now() - ((right(name, 3)::int % 50) || ' days')::interval
from public.people where source = 'seed' and phone is not null and right(name, 3)::int % 2 = 0;

-- A made-up local group in Manchester with a convener, so the convener's screen has something to show.
delete from public.groups where name = 'TEST: Manchester members';
insert into public.groups (name, about, council_code, branch_id) values ('TEST: Manchester members', 'A made-up group for testing.', 'E08000003', 'greater-manchester');
insert into public.group_members (group_id, person_id, convener)
select (select id from public.groups where name = 'TEST: Manchester members'), id, row_number() over (order by email) = 1
from public.people where source = 'seed' and status = 'member' and council_code = 'E08000003';

-- A few made-up people joined through a member's invite link.
update public.people p set recruited_by = r.id from public.people r
where p.source = 'seed' and p.status <> 'contact' and right(p.name, 3)::int % 9 = 4
  and r.email = 'test.person.' || lpad(((right(p.name, 3)::int % 4) * 20 + 14)::text, 3, '0') || '@example.com' and r.id <> p.id;
