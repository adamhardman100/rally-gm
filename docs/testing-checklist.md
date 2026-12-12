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

- [ ] With a saved area, Home shows "Your area at a glance" with eight lines. *(Checked by Claude for Manchester and York.)*
- [ ] Each line opens the right detail.
- [ ] With no saved area, Home shows the welcome text and the England figures.

## Campaigns and the pathway

- [ ] Signed out, press "Add my name": you are sent to Join, and after joining your name is on the campaign. **Never tested.**
- [ ] Signed in, add your name and take it off again. *(Adding checked by Claude.)*
- [ ] "Become a member" with your name and postcode: the account page changes from Supporter to Member. **Never tested.**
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

## Needs a second account to test properly

- [ ] A second person joins and cannot see the first person's record.
- [ ] Give the second account an organiser role and repeat the organiser checks from their side.
