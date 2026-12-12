# Rally

A member-led citizens' union: an open-data site about where people live, with accounts and
organising tools on top. One union with many branches; Greater Manchester is only the first,
so use "Rally", not "Rally GM", for anything permanent.

## Read first

- `README.md`: the site, the data pipeline and how to run it.
- `docs/organising-tools.md`: every feature of the accounts and organising side, how it is
  built and the rules it keeps. **Update it in the same commit as any feature change.**
- `docs/testing-checklist.md`: what has and has not been tested by hand. Add to it too.

## Rules

- Never commit `.env`, member data, or anything about a real person. The repository is public.
- The database in `.env` is a test project with made-up people. Never put a real person in it.
- Only the database URL and publishable key belong in the site's settings. Never the secret key.
- Every table has row-level security on and no direct grants; access goes through
  `security definer` functions. After changing any of them, run `supabase/tests/access.sql`.
- Database changes go in a new numbered file in `supabase/migrations/`. Do not edit one that
  has been committed.
- Write for people who are not technical: plain English on every screen, no jargon.
- Run `npm run build` and `npm test` before committing.
