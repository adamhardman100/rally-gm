# Things to test by hand

Written 12 December 2026. Everything here runs on the local copy against the `rally-test`
database, which holds only made-up people. Tick each one off when you have tried it.
"Checked by Claude" means it was tried once during the build; it is still worth trying yourself.

To reset the test people, emails and campaigns at any time, run `supabase/seed/fake_people.sql`
in the Supabase SQL editor.

## Joining and your account

- [ ] Join with your email, open the link in the same browser, land on "where are you". *(You did this once and it worked.)*
- [ ] After saving your area, the account page shows your branch and "Council: Manchester" by name.
- [ ] Join with a postcode outside Greater Manchester: the account page says there is no branch there yet.
- [ ] Untick "Also save ... to my account" when joining: nothing about your area appears on the account page.
- [ ] Turn "Email me about Rally in my area" on and off.
- [ ] Download my data: the file lists your record, choices, signatures, notes about you and emails to you.
- [ ] Delete my account, then join again: you start fresh.
- [ ] Sign in on a second device or browser: the account is there, My area is not (the postcode stays on the first device).
- [ ] The six-digit code box. **Cannot work yet**: needs our own email service connected.

## Home

- [ ] With a saved area, Home shows "Your area at a glance" with eleven lines, plus a Floods line only while a flood warning or alert is in force nearby. *(Eleven lines checked by Claude for M1 1AE, 18 December.)*
- [ ] Each line opens the right detail.
- [ ] With no saved area, Home shows the welcome text and the England figures.

## Campaigns and the pathway

- [ ] Signed out, press "Add my name": you are sent to Join, and after joining your name is on the campaign. **Never tested.**
- [ ] Signed in, add your name and take it off again. *(Adding checked by Claude.)*
- [ ] "Become a member" with your name and postcode: the account page changes from Supporter to Member. *(Checked by Claude.)*
- [ ] As a member who has signed a campaign, your stage shows as Active member.
- [ ] A closed campaign shows its count but cannot be signed. **Never tested.**
- [ ] A draft campaign is not on the public Campaigns page. *(Checked by Claude.)*

## Organiser screens (`/organise/`)

- [ ] The list, the counts by stage and each filter. *(Checked by Claude.)*
- [ ] Open a person; add a note; add a follow-up; mark it done. *(Note and follow-up checked by Claude; "mark done" not.)*
- [ ] Set someone's stage by hand with a reason, then set it back to automatic. **Not tested on screen.**
- [ ] Start a campaign from the form, open it, see it on the Campaigns page, close it. **Never tested.**
- [ ] Everything is usable on a phone.

## Emailing a list (test mode: nothing sends)

- [ ] Filter, open "Email the people in this list", read the counts, send to the outbox. *(Checked by Claude.)*
- [ ] Read a few people's copies in the outbox; `{name}` is filled in.
- [ ] Open an unsubscribe link and press the button; that person drops out of the next count. *(Checked by Claude.)*
- [ ] "Pretend it bounced": that person is never included again. *(Checked by Claude.)*
- [ ] "Pretend it was marked as spam". **Never tested.**

## Access rules

- [ ] As a branch organiser you see only your branch. *(Checked by Claude: 234 of 301 people.)*
- [ ] With no role you see nobody and cannot open `/organise/`. *(Checked by Claude.)*
- [ ] Signed out, nothing but open campaigns and their counts can be read. *(Checked by Claude.)*
- [ ] A branch organiser sending an email reaches only their branch. **Not tested as an organiser, only as admin.**
- [ ] An organiser's email to more than 200 people waits for an admin. **Cannot be tested with the current made-up people: no list is that large.**

## Added 12 December: more organiser tools

- [ ] Add someone from a paper sheet; they appear as a Contact with the email choice you ticked. *(Checked by Claude.)*
- [ ] Join with the same email address as a paper contact: the record becomes that person's account. **Never tested.**
- [ ] Tick tags on a person, then filter the list by a tag. *(Checked by Claude.)*
- [ ] Save a filter, pick it again later, delete it. *(Save and pick checked by Claude; delete not.)*
- [ ] The Report changes when you change the branch filter.
- [ ] Give someone an organiser role from their page, and end it. **Never tested: needs a second real account.**
- [ ] The audit log lists what you just did.

## Added 12 December: automations (admins)

- [ ] "Run automations now" for today, then for a pretend date a week later. *(Checked by Claude.)*
- [ ] Welcome and "Your area" emails appear in the outbox, and "Your area" skips people who have not agreed to email.
- [ ] Switch an automation off, run again: it does nothing.
- [ ] Change an automation's wording and see it in the next outbox copy. **Never tested.**
- [ ] Nobody gets more than two consent-based automated emails in seven days. **Never tested.**
- [ ] "Become a member", "Sorry we missed you" and "Gone quiet" are switched off by default. **Never run.**

## Added 12 December: events

- [ ] Plan an event, set it to Open, see it on the Events page. *(Checked by Claude.)*
- [ ] Say you are coming, then take your name off. *(Coming checked by Claude; taking off not.)*
- [ ] A full event and a members-only event refuse the right people. **Never tested.**
- [ ] Open "Who is coming" on a phone and tick people as came or did not come. *(Checked by Claude.)*
- [ ] Tick off a walk-in by searching their name. *(Checked by Claude.)*
- [ ] Reminders go to the outbox 3 days and 1 day before; thank-yous after. *(3-day reminder and thank-you checked by Claude.)*
- [ ] A first-timer creates a follow-up for the organiser who ticked them off. *(Checked by Claude.)*
- [ ] Cancel an event: it shows as cancelled on the Events page. **Never tested.**
- [ ] Someone who came to an event counts as an Active member.

## Added 12 December: alerts, the timer, local groups, interests

- [ ] Account page: tick "Tell me after a bad four weeks" for your station. *(Checked by Claude.)*
- [ ] My area, Rivers card: "Email me when one of the nearest 5 spills". *(Checked by Claude.)*
- [ ] Account page: stop one overflow, then "Stop all alerts". **Never tested.**
- [ ] Admin: "Fetch the open data now" shows how many overflows are spilling. *(Checked by Claude.)*
- [ ] Admin: "Test an alert" for an overflow and a station you follow, then run automations: the alert emails appear in the outbox. *(Checked by Claude.)*
- [ ] Run again: the same spill does not alert twice. *(Checked by Claude.)*
- [ ] Nobody gets more than three alert emails in seven days. **Never tested.**
- [ ] Unsubscribe from an alert email: all your follows are removed. **Never tested.**
- [ ] Timer: switch it on, and the next morning the Timer card shows it ran. *(Checked by Claude: it ran by itself at 11:05 on 12 December.)*
- [ ] Tick what matters to you on the account page; an organiser can filter by "Cares about". *(Checked by Claude.)*
- [ ] Start a local group; put someone in it and make them convener; "See its members". *(Checked by Claude.)*
- [ ] As a member in that council area, join and leave the group from the account page. *(Joining checked by Claude; leaving not.)*
- [ ] Email a local group by picking it in the tag filter. **Never tested.**

## Added 12 December: where the new features stand

Migrations 0007 to 0013 are on the test project. Signed in as an admin, these pages were opened
once and loaded without an error: Organise (Call lists, Member votes and Lists in and out show),
the account page (Bring a neighbour, Votes and Phone calls show), Decisions and Campaigns.
Later the same day Claude clicked through each feature as an admin who is also a member and a
convener; the lines it checked say so. Every line still marked "Never tested" is still to do,
most of them because they need a second account or a real phone.

## Added 12 December: member votes

Only the first line has been tried on screen. The rest need someone signed in.

- [x] The Decisions page, signed out: one open vote, one decided with totals and turnout, no draft. *(Checked on screen against the test database, 12 December.)*
- [ ] As a supporter, the open vote says only members vote. *(Checked by Claude on the account page only.)*
- [ ] As a member, vote, change your vote, and see "You voted" on the Decisions and account pages. *(Checked by Claude on the Decisions page.)*
- [ ] Organise, Member votes: save a draft, change it, publish it, see it on the Decisions page, withdraw it. *(Draft and publish checked by Claude; change and withdraw not.)*
- [ ] A vote that has started cannot have its wording changed. *(Checked by the access test.)*
- [ ] Run automations for a pretend date two days before the test vote closes: reminders appear in the outbox, only for members who have not voted. *(Checked on a local copy of the database, not on screen.)*
- [ ] Download my data lists how you voted. **Never tested.**

## Added 12 December: campaign actions

Nothing in this section has been tried on screen yet.

- [ ] Organise, Campaigns: tick "Email your MP" on a campaign, write the letter's point, save. **Never tested on screen.**
- [ ] Campaigns page, signed in: "Email your MP" drafts a letter with your MP's name, your ward and the campaign's point. *(Checked by Claude.)*
- [ ] The MP's email address is filled in. **The look-up was checked once by Claude for one MP; the whole letter was not.**
- [ ] "Complain to your train company" names the company at your saved station and its cancellation figure. *(Checked by Claude.)*
- [ ] "Complain to your water company" with My area set up on the device names the company and counts nearby overflows. **Never tested.**
- [ ] "Open in my email" opens your own email program with the letter in it; "Copy the letter" copies it. **Never tested. Depends on the device's email program.**
- [ ] "I have sent it" shows "Done" on the campaign, and a member becomes an Active member. *("Done" checked by Claude; the change to Active member not looked at.)*
- [ ] The organiser's campaign card counts the action; the person's page lists it. *(The campaign card count checked by Claude; the person's page not read.)*

## Added 12 December: call lists

Nothing in this section has been tried on screen yet.

- [ ] Filter the list, open "Make a call list from this list": it says how many can be phoned. Name it and make it. *(Checked by Claude.)*
- [ ] On a phone: the first person shows with a "Ring" button that starts a call. **Never tested. Needs a real phone.**
- [ ] Press each outcome in turn; the next person appears and the count goes down. *(Three outcomes checked by Claude: wants a call back, not interested, no answer.)*
- [ ] "Wants a call back" appears under My follow-ups, due in two days. *(Checked by Claude.)*
- [ ] Log "Not interested" or "Wrong number", make a new list from the same filter: that person is not on it. *(Checked on a local copy of the database, not on screen.)*
- [ ] Tag someone "Prefers not to be phoned": they are left off the next list. *(Checked on a local copy of the database.)*
- [ ] A person's page says "Phone: on file" and never shows the number. *(Checked by the access test.)*
- [ ] The audit log has a line for each number shown. **Never tested on screen.**
- [ ] The Report shows calls and conversations by week. *(Checked by Claude.)*
- [ ] Account page: add your phone number, change it, remove it. **Never tested.**

## Added 12 December: recruit a neighbour

Nothing in this section has been tried on screen yet.

- [ ] As a member, the account page shows "Bring a neighbour" with a link; "Copy my link" copies it. *(The link is shown, checked by Claude; "Copy my link" not pressed.)*
- [ ] As a supporter, the card says invite links are for members. *(Checked by Claude.)*
- [ ] Open the link in a private window: Join says a member invited you, and the code disappears from the address bar. **Never tested.**
- [ ] Join through the link with a second email address: the first account's count goes up by one. **Never tested: needs a second account.** *(The rule was checked by the access test.)*
- [ ] Run automations: the member gets "Someone joined through your link" in the outbox, once. *(Checked on a local copy of the database, not on screen.)*
- [ ] Organise: pick "Has recruited someone" in the tag filter; open a person and see "Invited by" and "Brought in". *(The filter is there, checked by Claude; not opened on a person who recruited.)*

## Added 12 December: growth over time

- [x] The chart draws two lines with their names at the right-hand end, and hovering shows that week's figures. *(Checked in the browser with made-up figures, not with the test database.)*
- [ ] Organise, Report: the chart shows twelve weeks for your branch. *(Checked by Claude.)*
- [ ] Change the branch at the top: the chart changes with it. **Never tested on screen.**
- [ ] "See the figures as a table" shows the same numbers. **Never tested with the test database.**
- [ ] A week after the timer is switched on, a new week appears by itself. **Never tested: needs a week to pass.**
- [ ] Left and right arrow keys move through the weeks when the chart has focus. **Never tested by a person.**

## Added 12 December: conveners

Nothing in this section has been tried on screen yet. The rules were checked by the access test.

- [ ] Organise: open a member, put them in a local group and tick convener. *(Checked by Claude.)*
- [ ] As that member, the account page shows "You are a convener of this group" under the group. *(Checked by Claude.)*
- [ ] Open it: a list of names and wards, with no email addresses or phone numbers. *(Checked by Claude.)*
- [ ] Write a subject and message and press "Email the group": it says how many will get it, and the message appears in Organise under messages, in the outbox. *(Checked by Claude.)*
- [ ] Send a second, then try a third: the third is refused with a plain message. **Never tested on screen.**
- [ ] The audit log shows "convener saw who is in their group" and "convener emailed their group". *(Checked by Claude.)*
- [ ] A member of the group who is not a convener sees no convener box. **Never tested: needs a second account.**

## Added 12 December: lists in and out (admins)

- [x] Choosing a file shows "Check before adding" with the three counts and the skipped rows; the postcode is not passed on. *(Checked in the browser with a made-up file and a stand-in for the database.)*
- [x] "Download this list" makes a file with the right headings and makes formula-like cells safe. *(Checked the same way.)*
- [ ] As an admin on the real Organise page, import a small made-up file ("Test Person" names only): the people appear as contacts. *(Checked by Claude.)*
- [ ] Import the same file again: it says they are all already on the list. **Never tested on screen.**
- [ ] A row with "yes" and no consent source shows as not agreed to email on the person's page. *(Checked by Claude.)*
- [ ] Download the list with a filter set and open it in Excel: accents and commas look right. **Never tested.**
- [ ] The audit log shows the import and the download. *(Checked by Claude.)*
- [ ] An organiser who is not an admin does not see "Lists in and out". **Never tested: needs a second account.**

## Added 12 December: first steps after joining (`/welcome/`)

**Needs migration 0014 applied to the test project first.** Checked by Claude with a stand-in
for the database and a made-up account, not signed in to the real test project.

- [ ] Join with a new email: after the code you land on `/welcome/`, step 1 of 5. **Never tested with a real sign-in.**
- [ ] Step 1: a postcode finds the council and stations; "Save and carry on" saves council, ward, constituency and stations, not the postcode. *(Checked by Claude with a stand-in.)*
- [ ] Step 2: ticking interests and carrying on saves them. *(Checked by Claude with a stand-in.)*
- [ ] Step 3: no name or no tick gives a plain message; with both you become a member. "Member rules" opens `/rules/`. *(Checked by Claude with a stand-in.)*
- [ ] Step 4: nothing is ticked to start; "Turn on these alerts" with nothing ticked asks you to tick one; a ticked station is followed. *(Checked by Claude with a stand-in.)*
- [ ] Step 4: the "five storm overflows nearest to me" tick appears and follows five overflows. **Never tested: live spill data was not available on the test machine.**
- [ ] Step 5: a member sees their invite link; "What is on near you" lists the next event, a campaign, the local group and the branch. *(Checked by Claude with a stand-in.)*
- [ ] "Finish" lands on the account page with a "You are set up" card, which is gone on the next visit. *(Checked by Claude with a stand-in.)*
- [ ] "Skip this step", "Back" and "Finish later" work on every step; coming back opens at the first step not done.
- [ ] The account page shows "Finish setting up" with the right steps marked Done; "Hide this" removes it for good. *(Checked by Claude with a stand-in.)*
- [ ] On a phone: each step fits the screen and the buttons are easy to press. **Never tested.**

## Added 12 December: About, rules and branch pages

- [x] `/about/` and `/rules/` read well; About is in the menu and the footer. *(Checked by Claude, signed out.)*
- [x] `/branches/greater-manchester/` lists the test campaigns, the coming event, local groups, votes and the ten councils. *(Checked by Claude, signed out, against the test project.)*
- [ ] The branch page shows how many members and supporters. **Needs migration 0014; until then the two figures are left out.**
- [x] With accounts switched off, the branch page says its lists are not switched on yet and `/welcome/` says accounts are off. *(Checked by Claude on a copy built with accounts off.)*
- [x] Home shows "Your Rally branch: Greater Manchester" when the saved area is in the branch. *(Checked by Claude.)*
- [ ] The account page's "Your branch" card has "See your branch". *(Checked by Claude with a stand-in.)*
- [ ] The owner has read About and the rules and filled in, or agreed, each "not decided yet" line.

## Added 18 December: more local figures

My area, the Home list and the map's postcode panel now show these. Check them with your own postcode and one in another part of England.

- [ ] Flooding card: says there are no warnings, or lists them worst first with a link to each. Only a rough location is sent. *("No warnings" checked by Claude for M1 1AE.)* **A live warning has not been seen yet.**
- [ ] Roads card: people killed or seriously injured within 1 km, how many were walking or cycling, and the council's green, amber or red road repair rating. In a county area the rating names the county council. *(Checked by Claude for Manchester.)*
- [ ] Care card: nearest GP practices, dentists, care homes, care at home and NHS hospital, each with its CQC rating and a link to CQC. *(Checked by Claude for M1 1AE.)*
- [ ] Neighbourhood card: how deprived the neighbourhood is overall and on seven subjects, and child poverty in the ward and council. *(Checked by Claude for M1 1AE.)*
- [ ] A postcode in a ward that changed in 2025 or 2026 (for example in Coventry or Bradford) shows the council's child poverty figure without a ward figure. **Never tested.**
- [ ] An area saved before 18 December fills in its neighbourhood and ward by itself the first time My area opens. **Never tested.**
- [ ] Housing card, Evictions: landlords' claims and bailiff repossessions for the council, with the Shelter link. *(Checked by Claude for Manchester.)*
- [ ] Bills card: Band D council tax and the average bill per home, with links to check your band and get help paying. *(Checked by Claude for Manchester.)*
- [ ] Streets card: the council's recycling rate against England's. *(Checked by Claude for Manchester.)*
- [ ] Having a say: the MP's five most recent votes (for or against, with a link to each) and the three most signed petitions in the constituency. *(Checked by Claude for Manchester Central.)*
- [ ] The map's postcode search shows the same new sections. *(Checked by Claude for YO1 7HH.)*
- [ ] The Sources page lists the eleven new sources. *(Checked by Claude.)*
- [ ] With no internet for the live lookups, Flooding and the votes say "unavailable just now" and the rest of the page still works. **Never tested.**

## Added 24 December: the hourly timer

How it works and how to set it up: "The hourly timer" in `README.md`.

- [ ] A day after it is switched on, `npm run check:schedule` says checks are landing about once an hour. **Not tested yet.**
- [ ] In the Cloudflare Pages list of deployments, about every other hourly commit is marked as skipped. **Not tested yet.**
- [ ] The morning after a daily run, the Rivers pages still show live figures. **Not tested yet.**
- [ ] A month later, the rebuild count from `npm run check:schedule` is under 500. **Never tested: needs a month to pass.**

## Added 24 December: constituencies

On the map (no account needed):

- [ ] "Constituencies" under the filters swaps the council outlines for constituencies, and "Councils" swaps them back. *(Checked by Claude.)*
- [ ] Picking one shows its MP, sewage overflows, stations, schools, petitions and a button for each council it is in. *(Checked by Claude for Bury South and Manchester Central.)*
- [ ] A postcode search opens the constituency while constituencies are showing, and the council otherwise. Switching swaps between them. *(Checked by Claude for M26 1AA.)*
- [ ] The outlines stay on under Rivers, Trains, Health and Schools. Streets goes back to councils, because street figures are published by council. *(Checked by Claude for Rivers, Schools and Streets.)*
- [ ] "Share this" gives a link that opens the same constituency. *(Opening such a link checked by Claude; the button not.)*
- [ ] It is usable on a phone. *(Checked by Claude at phone size in a browser, not on a real phone.)*

On `/organise/`. **Needs migration 0015 applied to the test project first**; until then picking a
constituency lists nobody. Checked by Claude with a stand-in for the database:

- [ ] The area filter lists councils, then constituencies. An organiser gets the 27 their branch reaches; an admin gets all 543. *(Checked by Claude.)*
- [ ] Picking one narrows the list, the email count and the call list, and is named in "To:". *(Checked by Claude.)*
- [ ] Save it as a filter, choose something else, then pick the saved filter: the constituency comes back. *(Checked by Claude.)*
- [ ] Export a constituency's people to a file. *(Not tested on screen.)*

## The access test

Last run on the test project on 12 December after migrations 0007 to 0013: 123 checks, all PASS.
It now has 135 checks, which need migration 0015; all 135 pass on a local copy of the database.

`supabase/tests/access.sql` tries 135 things as a signed-out visitor, a supporter, a group convener, a branch
organiser and an admin, and lists each as PASS or FAIL. Run it in the Supabase SQL editor after
any change to the database rules.

## Needs a second account to test properly

- [ ] A second person joins and cannot see the first person's record.
- [ ] Give the second account an organiser role and repeat the organiser checks from their side.

## Checked on screen by Claude, 12 December (first steps and public pages)

Migration 0014 is on the test project. As the admin test account, which had already done the
first four steps: `/welcome/` opened at step 5, Back went through all five, Carry on and Finish
led to the account page with "You are set up". The branch page shows member and supporter
counts, campaigns, the next event, groups and decisions. About and the rules page read correctly.
Not checked: joining with a brand-new email address and landing on `/welcome/` (needs a second
account), "Finish later", "Hide this", and the five-nearest-overflows tick in step 4.

The access test first showed 129 of 130: the one FAIL was a clash with three made-up "Test Import"
contacts added during screen testing, not a fault in the rules. With them removed it passes,
130 of 130.
