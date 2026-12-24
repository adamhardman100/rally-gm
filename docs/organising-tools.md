# Rally's organising tools

What the accounts and organising side of Rally does, how it is built, and the rules it keeps.
Written for the next person or agent to work on it. Keep it current: when a feature is added
or changed, change this file in the same commit.

Last updated 24 December 2026.

## In one paragraph

Rally is a member-led citizens' union. The public site shows open data about where people live.
On top of that sits a small CRM: people join with an email address, move along a pathway from
supporter to member to organiser, sign campaigns, come to events, join a local group and follow
places for alerts. Organisers see the people in their branch, keep notes and follow-ups, email
lists, and run events. Admins see everyone and control automations, roles and the timer.

## Status

- **Test only.** Everything runs against a test database holding made-up people. No real
  person's details go in until the "before real people join" list at the end is done.
- **Switched off on the live site.** The live site has no database settings, so Join,
  Campaigns, Events and Organise say "not switched on yet" there. Locally they are on when
  `.env` holds `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY`.
- **No email is sent.** Every email is written to an outbox in the database ("capture mode").
  No email service is connected.

## The pathway

| Stage | Who | How they get there |
|---|---|---|
| Contact | On the list, no account | An organiser adds them from a paper sheet |
| Supporter | Has an account | Joins with an email address |
| Member | Supporter who gave a name and postcode and agreed the rules | "Become a member" on the account page |
| Active member | Member who signed a campaign, took a campaign action or came to an event in the last 6 months | Worked out, never set |
| Organiser | Holds a role | An admin gives the role |

An organiser can override a stage, with a reason. Stage changes are kept as history.

## What each person can do

**Anyone, signed out**
- See open campaigns and how many signed; open events and how many are coming; open local groups.
- Read what members are voting on and, once a vote has closed, its totals and turnout (`/decisions/`).
- Join (`/join/`) with an email address. Sign-in is by emailed link.
- Unsubscribe from the link at the foot of any email (`/unsubscribe/`).

**A signed-in person** (`/account/`)
- See where they are on the pathway and become a member.
- Save their council, ward, constituency and up to two stations. The postcode is never saved
  for supporters; it stays in the browser (`localStorage`, key `rally.area`).
- Sign and unsign campaigns (`/campaigns/`); say they are coming to an event (`/events/`).
- On a campaign that offers it, email their MP or complain to their water or train company with
  a letter drafted for them.
- Tick what they care about (interests) and join the local group for their council area.
- As a member, vote yes, no or abstain on anything open to them, and change it until it closes.
- Follow their stations and nearby storm overflows for alert emails; stop all alerts.
- As a member, copy or share a personal invite link and see how many people joined through it.
- Add, change or remove a phone number. Giving one says an organiser may ring.
- Choose whether to get news emails. Download everything held about them. Delete their account.

**An organiser of a branch** (`/organise/`)
- See the people in their branch only: filter by status, stage, council or constituency, campaign,
  tag, interest, local group, "has recruited someone" or name; save filters.
- Open a person: notes, follow-ups, tags, stage override, emails sent, calls, stage history,
  groups. Email addresses show only on a person's own page, and each look is logged. Phone
  numbers are not shown there at all.
- Turn the current filter into a call list and ring through it one person at a time.
- Add a contact from a paper sign-up sheet.
- Write an email to the current filter. Only people who agreed to email get it. Over 200
  recipients needs an admin's approval.
- Start and close campaigns for their branch, choose the actions each offers beyond signing,
  and see how many people took each. Plan events, open or cancel them, and tick people
  off at the door on a phone, including walk-ins.
- Start local groups, put people in them and name a convener.
- Put a proposal to a vote of their branch's members, and see how many have voted (never who or how).
- See a branch report.

**An admin**
- Everything above for every branch, plus people in no branch and Rally-wide campaigns, events and votes.
- Give and end organiser and admin roles (the last admin cannot be removed).
- Switch automations on and off, change their wording, run them now or for a pretend date.
- Switch the hourly timer on and off, fetch the open data, test an alert.
- Read the audit log.

A local group's convener is not an organiser. They can see who is in their own group and email it, and nothing else (see "Conveners" below).

## Automations

Each acts on a person once (per event, spill or period where that applies). All are listed on
the Organise page for admins, with an on/off switch.

| Automation | What it does | On by default |
|---|---|---|
| Welcome | Email on joining | Yes |
| Your area | Email 3 days after joining, to people who agreed to email | Yes |
| Become a member | Email 10 days after joining, to supporters who agreed to email | No |
| Say hello | A follow-up for the branch's organisers when someone joins | Yes |
| Weekly summary for organisers | Email to each role-holder, once a week | Yes |
| Event reminder, 3 days and 1 day before | Email to everyone who said they are coming | Yes |
| Thank you for coming | Email after an organiser ticks someone as came | Yes |
| Sorry we missed you | Email after an organiser ticks someone as did not come | No |
| Follow up a first-timer | A follow-up for the organiser who ticked them off | Yes |
| Gone quiet | Email to a member with nothing in 90 days | No |
| Ten members in one area | A follow-up for admins to start a local group | Yes |
| Spill alert | Email when a followed overflow starts spilling | Yes |
| Bad month at a station | Email when a followed station's latest four weeks were bad | Yes |
| Thank you for bringing someone in | Email to a member when someone joins through their invite link. Never says who | Yes |
| Vote reminder | Email two days before a vote closes, to members who can vote, agreed to email and have not voted | Yes |

Limits: no more than two consent-based automated emails per person in seven days; no more than
three alert emails per person in seven days; the timer does nothing between 9pm and 7am UK time.

## Alerts from the open data

The site publishes `data/alerts.json` at every build (about every two hours): the overflows spilling now, and each
station's cancellations for the latest four-week period. The database fetches that file (the
`http` extension) and emails people who follow something in it. Open data comes in; nothing
about any person goes out. A station's period counts as bad at 6% of trains cancelled
(`settings.station_alert_pct`). People follow stations from the account page and the nearest
overflows from the Rivers card on My area. Following something records consent for alert
emails; unsubscribing or "Stop all alerts" removes every follow.

## First steps after joining

Straight after their first sign-in a new person lands on `/welcome/`: five short screens, one
thing on each, with "Step 2 of 5" and a progress bar at the top. Every step can be skipped, and
"Finish later" goes to the account page, which keeps their place.

1. **Where you live.** The same postcode lookup as My area, with the same tick to save council,
   ward, constituency and stations to the account. The postcode stays on the device.
2. **What you care about.** The interests list.
3. **Become a member.** Name, postcode and the rules tick, which links to `/rules/`. Two
   sentences say what a supporter and a member each get. This step does save the postcode, and
   says so.
4. **Alerts.** A tick for each of their stations and one for the five storm overflows nearest
   them (worked out on the device). Nothing is ticked for them: the ticks are consent to email.
   The overflow tick only shows when the live spill data is available.
5. **Bring a neighbour.** A member's invite link, then what is on near them: the next event, an
   open campaign, their local group and their branch page.

Finishing lands on the account page with a "You are set up" card, shown once.

- **How progress is kept.** Steps 1 to 4 are worked out from what is already saved (a saved
  council, any interests, member status, any alerts). The only new fact stored is
  `people.setup_done_at`: when they finished, or pressed "Hide this". `set_setup_done` sets or
  clears it for the caller only.
- **The "Finish setting up" card** sits at the top of the account page, with each step marked
  Done or To do and a link to it, until all four are done or the card is hidden.
- **Existing accounts** see the card too, until they finish or hide it.
- The old "one more step" on My area (`/my-area/?join=1`) is no longer where joining leads.

## The public pages

For someone who has never heard of Rally. All three read sensibly with accounts switched off.

- **`/about/`**: what Rally is, what a citizens' union does, supporter and member, how decisions
  are made, who runs it, how data is used, and a Join button. It is in the navigation and the
  footer. **Nothing on it is made up.** Where something is not decided it says "members will
  decide": the legal form, the officers and how they are elected, how Rally is paid for and any
  membership fee, how members put forward proposals, and a contact address.
- **`/rules/`**: the member rules as six short rules, marked as a draft waiting for legal
  advice, showing `RULES_VERSION`. The "become a member" tick links to it. **Change the words
  and `RULES_VERSION` together**, so each member's record says which words they agreed to. Its
  "not decided yet" list: who can be a member and any minimum age, what happens when a rule is
  broken, how the rules are changed, any fee.
- **`/branches/<id>/`**: one page per branch. Open campaigns, coming events, local groups, votes
  open and decided, how many members and supporters (from `branch_counts`, which anyone may
  call and which returns counts only), and the councils it covers. With accounts off, the live
  lists are replaced by one line saying they are not switched on yet. Linked from the account
  page's "Your branch" card, from Home for a device whose saved area is in the branch, and from
  About.
- **Adding a branch.** Pages are made from `src/lib/branches.ts`: the first branch is
  `site.branch` and `boroughs` in `pilot.config.json`; more go in an optional `branches` list
  there (`id`, `name`, `councilCodes`). The same branch must be added to the `branches` and
  `branch_councils` tables.

## Lists in and out

Admins only, at the top of the admin part of the Organise page.

**Bring in a list.** A spreadsheet saved as a CSV file with the headings Name, Email, Postcode,
Consent and Consent source. The file is read in the admin's browser (`src/lib/csv.ts`). Postcodes
are looked up 100 at a time to find the council and ward, then dropped: they are never sent to
the database. The admin first sees a preview that changes nothing: how many people would be
added, how many are already on the list, and which rows are skipped and why. Then one button
adds them. The rules are in `org_import_contacts`:

- An email address already on the list is left exactly as it is. Nothing about that person
  changes, including their email choice.
- A row with no name, no usable email address or a postcode that cannot be found is skipped.
- Consent to email is recorded only when the row says yes **and** says where the person agreed.
  The source is kept with the consent. Without both, the person is added with no consent and
  gets no news emails.
- People come in as contacts with the source "import". If one later joins with the same email
  address, the record becomes theirs. At most 2,000 rows at a time.

**Take out a list.** "Download this list" makes a CSV of the people in the current filter: name,
email, stage, council, ward, constituency, branch, date joined and whether they agreed to email.
Notes and phone numbers are never included. Each download is written to the audit log with the
filter and the number of people. Cells that a spreadsheet might run as a formula are made safe.

## Conveners

A convener is a member who looks after one local group. An organiser names them on a person's
page. On their account page, under the group, they get two things for that group only:

- **Who is in it**: names and ward. Never an email address or a phone number. Each time the
  list is opened it is written to the audit log.
- **Email the group**: a subject and a message, which go to the outbox like every other email.
  Only people whose latest email choice is "in" get it, a suppressed address never does, and
  each copy has its own unsubscribe link. It is recorded as sent by the convener. Organisers of
  the branch see it in their list of messages.

Defaults chosen, easy to change: a group can have two convener emails in any seven days, and an
email to more than 200 people waits for an admin, as it does for organisers. A convener cannot
open the outbox (it shows unsubscribe links), open a person, or use any organiser screen.

## Growth over time

Once a week Rally writes down how big each branch is, so the Report can show a line going up
or down instead of only today's numbers.

- `growth_snapshots` holds one row per week (weeks start on Monday) for each branch, one for
  people with no branch and one for everyone. Each row is seven counts: contacts, supporters,
  members, active members, people who joined that week, people who came to an event and
  signatures. Counts only, nothing about any one person.
- The timer writes the rows. The week in progress is refreshed about once a day and the week
  before is fixed once it is over. The first twelve weeks were worked out from join dates when
  the feature was added, so stages in those weeks are today's stages, not what they were then.
- The Report on the Organise page draws members and supporters as two lines, with the week's
  other figures on hover or with the arrow keys, and the same figures as a table underneath.
- An organiser sees their own branch. Only admins see the whole union and people with no branch.

## Recruit a neighbour

Each member has an invite link, `/join/?invite=` followed by twelve random characters. The code
is made the first time the member opens their account page and holds nothing about them.

- Someone who opens the link sees "A Rally member invited you". The code waits on their device
  until they have joined and signed in, then `accept_invite` links them to that member
  (`people.recruited_by`). It works once, only in the first week after joining, and never for a
  member's own code.
- The member sees a count on their account page, never names, and gets one thank-you email per
  run of the automations, however many joined.
- Organisers can filter by "Has recruited someone", and a person's page shows who invited them
  and who they brought in, limited to people that organiser may see.
- A person's data download says whether they were invited by a member, not by whom.

## Call lists

An organiser filters the people list, presses "Make a call list from this list" and names it.
The list is theirs alone. They then work through it on a phone: one person on screen, a button
that rings the number, and six outcomes: spoke to them, no answer, will come, wants a call back,
not interested, wrong number, with an optional note.

- **Who is left off.** Anyone with no number; anyone tagged "Prefers not to be phoned"
  (`no-phone`); anyone whose latest choice about phone calls is no; anyone whose number was
  logged as wrong, until they give a new one. This is checked when the list is made and again
  before each person is shown.
- "Not interested" records a "no" to phone calls in the consents history, so the person stays
  off every later list unless they add a number again themselves. "Wants a call back" makes a
  follow-up for the caller, due in two days.
- **Phone numbers appear in one place only:** the person on screen in a call list
  (`org_call_next`). Each showing is written to the audit log. A person's own page says only
  that a number is on file.
- A person can add or remove their own number on the account page. Calls made to a person, with
  any note, are in their data download.
- The Report lists calls and conversations for each of the last eight weeks. A conversation is a
  call where the person was spoken to.

## Campaign actions

A campaign can offer up to three actions beyond signing: email your MP, complain to the water
company, complain to the train company. The organiser ticks them on the campaign's card, and
can write the point the letter should make (otherwise the campaign's summary is used) and the
company's complaints address if they know it.

- The letter is drafted in the person's browser (`src/lib/letters.ts`) from the area saved to
  their account and the site's open data: their MP by constituency, their station's
  cancellations, the storm overflows within 2 km. The overflow count needs My area set up on
  that device, because the account never holds a location.
- The MP's email address is looked up from Parliament's own list when the letter is drafted.
  Only the MP's id is sent. Rally holds no company addresses: without one from the organiser,
  the person is pointed to the company's contact page.
- The person can change every word, then opens it in their own email program or copies it.
  **Rally never receives or stores the letter.** Pressing "I have sent it" records the campaign,
  the action and the date, nothing else.
- Organisers see counts per campaign and, on a person's page, which actions that person took.

## Member votes

An organiser (for their branch) or an admin (for a branch or all of Rally) writes a proposal: a
title, plain words, and when voting opens and closes. It starts as a draft, is published, and
can be withdrawn. Once voting has started the wording and dates are fixed; the only change
allowed is to withdraw it.

- Only members vote, and only on votes for all of Rally or their own branch. One vote each,
  changeable until voting closes.
- **The result rule (a default the founding group may want to change):** a proposal passes when
  more members vote yes than no. Abstentions count towards turnout only. A tie does not pass.
  There is no minimum turnout.
- Nothing is published while a vote is open. When it closes, `/decisions/` shows yes, no,
  abstained, and how many of the members who could vote did. The timer fixes those totals at
  closing, so they do not change if someone later leaves.
- **Secrecy.** The `votes` table cannot be read from the site by anyone, and no function returns
  how a person voted except `my_votes()` and `my_data()`, to that person alone. Organisers and
  admins see how many have voted, never who or how. Someone with the database password could
  still read the table; that is the same handful of people who can read everything else.

## The timer

One `pg_cron` job, `rally-timer`, calls `timer_tick()` at five past every hour. It fetches the
open data, then runs every automation. It is off until an admin switches it on. A failed fetch
is logged in the audit log and the automations still run on the last copy of the data.

## How it is built

- **Site:** Astro, static. Pages talk to the database from the browser with the Supabase client
  (`src/lib/account.ts`). There is no server of Rally's own.
- **Database:** Supabase (Postgres). Row-level security is on for every table and every grant is
  revoked from the public roles. Almost everything goes through `security definer` functions
  with `set search_path = ''`. Three helpers decide access: `my_person_id()`, `is_admin()`,
  `can_organise(branch)`.
- **Function names say who may call them:** `org_*` checks for an organiser or admin; plain
  names such as `sign_campaign` are for a signed-in person acting on themselves; `run_*`,
  `auto_send`, `fetch_open_data`, `ingest_open_data` and `timer_tick` are internal and granted
  to nobody.
- **Adding an automation:** give it the kind `special` (the welcome-email runner then leaves it
  alone) and add its rules to `run_extra_automations`, using `auto_send` for each email so the
  consent check and the two-a-week limit are applied in one place.

- **The area filter** takes a council or a constituency, one at a time. A constituency is passed to
  the database as `constituency:<name>` in the council filter (`p_council`), so saved filters,
  emails, call lists and exports all take it. Only `org_matching` knows about it. Many
  constituencies cross a council or branch edge: an organiser is offered the ones their branch
  reaches, and still sees only their own branch's people in them. Branches and local groups stay
  based on councils.

### Where things are

| Path | What |
|---|---|
| `supabase/migrations/0001_accounts.sql` | Branches, people, consents, follows, joining, own data, delete account |
| `supabase/migrations/0002_organising.sql` | Roles, campaigns, signatures, notes, follow-ups, audit log, the people list |
| `supabase/migrations/0003_messages.sql` | Emails to a list, the outbox, unsubscribe, suppressions |
| `supabase/migrations/0004_organiser_tools.sql` | Tags, saved filters, paper contacts, roles on screen, stage history, automations, report |
| `supabase/migrations/0005_events.sql` | Events, replies, check-in, event automations |
| `supabase/migrations/0006_alerts_groups.sql` | Alerts, the timer, interests, local groups |
| `supabase/migrations/0007_votes.sql` | Proposals, votes, results, the vote reminder; the runner for later automations |
| `supabase/migrations/0008_campaign_actions.sql` | Actions a campaign offers, who took which, counting towards active member |
| `supabase/migrations/0009_call_lists.sql` | Call lists, the call log, who may be phoned, a person's own phone number |
| `supabase/migrations/0010_recruit.sql` | Invite codes, who recruited whom, the thank-you email |
| `supabase/migrations/0011_growth.sql` | The weekly count of each branch and the function behind the growth chart |
| `supabase/migrations/0012_conveners.sql` | A convener's list of their group and their email to it |
| `supabase/migrations/0013_import_export.sql` | Importing contacts from a file and exporting a filtered list, admins only |
| `supabase/migrations/0014_welcome_front_door.sql` | When someone finished their first steps; public member and supporter counts for a branch |
| `supabase/migrations/0015_constituency_filter.sql` | Filtering people by constituency |
| `supabase/seed/fake_people.sql` | 300 made-up people with test campaigns, votes, actions and calls. Safe to re-run |
| `supabase/tests/access.sql` | 135 checks of who can and cannot do what. Run after any change to the rules |
| `src/lib/account.ts` | Database client, shared types, consent wording versions |
| `src/lib/org-extra.ts` | Most of the Organise page: tags, filters, report, admin, timer, groups, events |
| `src/lib/org-more.ts` | The newer sections of the Organise page: member votes, campaign actions, call lists, recruiting, the growth chart |
| `src/pages/welcome.astro` | The first steps after joining |
| `src/pages/about.astro`, `rules.astro`, `branches/[id].astro` | The public pages about Rally, its rules and each branch |
| `src/lib/branches.ts` | The branches and their councils, read from the site settings when the site is built |
| `pipeline/lib/constituencies.ts` | Every constituency and the councils it covers, for the area filter and the map |
| `src/lib/find-area.ts` | The postcode lookup shared by My area and the first steps |
| `src/lib/csv.ts` | Reads and writes spreadsheet (CSV) files in the browser for import and export |
| `src/lib/letters.ts` | Drafts the letter to an MP or a company in the browser |
| `src/pages/join.astro`, `account.astro`, `campaigns.astro`, `events.astro`, `decisions.astro`, `organise.astro`, `unsubscribe.astro` | The screens |
| `src/pages/data/alerts.json.ts` | The open-data file the database reads |
| `docs/testing-checklist.md` | What has and has not been tested by hand |

### Setting up a database

1. Create a Supabase project. Put its URL and publishable key in `.env` (never the secret key).
2. In the SQL editor run the migrations in number order, then the seed, then the access test.
3. Under Authentication, allow the site's address as a redirect.
4. Sign in on the site, then give yourself the admin role once in the SQL editor
   (a row in `roles` with `role = 'admin'`).

## Rules this code keeps

- No member data in the public repository, in `data/`, or in GitHub Actions. `.env` is never
  committed.
- No real person goes into a test project. Real people go in a separate, paid project once the
  list below is done; the test project is never promoted.
- Supporters' postcodes are never saved. Postcodes never go in links.
- Only people whose latest consent is "in" are emailed news; suppressed addresses never are.
- Every organiser look at a person, and every change, is written to the audit log.
- Phone numbers are shown only inside a call list, and each showing is logged.
- Only admins can import or export a list; an export never holds notes or phone numbers.
- A convener sees names and wards of their own group, never contact details.
- The letters people send to MPs and companies are never received or stored.
- How a person voted is shown to nobody but that person. Vote totals appear only after closing.
- Tags and interests come from fixed lists. There are no free-text labels about people
  other than notes, and a person can see the notes about them in their data download.

## Not built yet

- A list of each water and train company's complaints address. Until then the organiser types
  one per campaign, or the person looks it up.
- "Gone quiet" looks only at signatures and events, so a member whose only recent activity is a
  campaign action could still get it. It is switched off by default.

- Sending real email (needs a domain and an email service) and six-digit sign-in codes.
- A second sign-in step for organisers.
- Texts and WhatsApp. The consents table already allows for them; nothing sends.
- Events owned by a local group.
- Votes with a rule other than "more yes than no" (a quorum, a two-thirds majority), ranked
  choices, or elections of people to roles.

## Before real people join

A domain, an email service, registration with the ICO, legal advice on the union's form, a final
privacy notice, a separate paid database, and a second sign-in step for organisers.
