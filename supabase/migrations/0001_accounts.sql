-- Rally accounts, first stage: supporter sign-up, a saved area, a branch, email choice,
-- and "see and delete my data". Run once in the Supabase SQL editor.
--
-- How access works: nobody reads or writes these tables directly except to read their own
-- row. Every change goes through one of the functions at the bottom, which check who is
-- signed in and what they are allowed to change. Admins use the Supabase dashboard.

-- ---- Branches ---------------------------------------------------------------
create table public.branches (
  id text primary key,
  name text not null
);
create table public.branch_councils (
  council_code text primary key check (council_code ~ '^E0[6-9][0-9]{6}$'),
  branch_id text not null references public.branches (id) on delete cascade
);

insert into public.branches (id, name) values ('greater-manchester', 'Greater Manchester');
insert into public.branch_councils (council_code, branch_id)
select code, 'greater-manchester'
from unnest(array['E08000001','E08000002','E08000003','E08000004','E08000005','E08000006','E08000007','E08000008','E08000009','E08000010']) as code;

-- ---- People -----------------------------------------------------------------
-- One row per person. `id` is our own key, so an email address can change without
-- breaking anyone's history. A "contact" has no sign-in yet; the rest have accounts.
create table public.people (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete cascade,
  email text not null,
  name text,
  postcode text, -- members only; supporters' postcodes stay on their own device
  council_code text check (council_code is null or council_code ~ '^E0[6-9][0-9]{6}$'),
  ward text,
  constituency text,
  stations text[] not null default '{}',
  branch_id text references public.branches (id) on delete set null,
  branch_set_by_admin boolean not null default false,
  status text not null default 'supporter' check (status in ('contact', 'supporter', 'member', 'lapsed')),
  stage text, -- the organising view of someone; filled in by the organiser tools later
  source text not null default 'web',
  privacy_version text, -- which privacy notice they said they had read
  joined_at timestamptz not null default now(),
  member_since timestamptz,
  paid_until date, -- empty until dues exist
  rate text, -- empty until dues exist
  updated_at timestamptz not null default now()
);
create unique index people_email_key on public.people (lower(email));
create index people_branch on public.people (branch_id);
create index people_council on public.people (council_code);

-- What someone has agreed to be contacted about. Rows are only ever added, so the history
-- is the proof. The current choice for a channel and purpose is the newest row.
create table public.consents (
  id bigint generated always as identity primary key,
  person_id uuid not null references public.people (id) on delete cascade,
  channel text not null check (channel in ('email', 'sms', 'whatsapp', 'phone')),
  purpose text not null check (purpose in ('news', 'area_alerts', 'reminders')),
  state text not null check (state in ('in', 'out')),
  at timestamptz not null default now(),
  source text not null default 'form',
  wording_version text not null
);
create index consents_person on public.consents (person_id, channel, purpose, at desc);

-- Things a person has chosen to follow, for alerts later. Their choice, never inferred.
create table public.follows (
  person_id uuid not null references public.people (id) on delete cascade,
  kind text not null check (kind in ('station', 'overflow', 'river')),
  ref text not null,
  primary key (person_id, kind, ref)
);

-- ---- Row level security: read your own row, nothing else ------------------------
alter table public.branches enable row level security;
alter table public.branch_councils enable row level security;
alter table public.people enable row level security;
alter table public.consents enable row level security;
alter table public.follows enable row level security;

revoke all on public.branches, public.branch_councils, public.people, public.consents, public.follows from anon, authenticated;
grant select on public.branches, public.branch_councils to anon, authenticated;
grant select on public.people, public.consents, public.follows to authenticated;

create policy "Branches are public" on public.branches for select using (true);
create policy "Branch areas are public" on public.branch_councils for select using (true);
create policy "Read your own record" on public.people for select to authenticated using (auth_user_id = (select auth.uid()));
create policy "Read your own consents" on public.consents for select to authenticated
  using (person_id in (select id from public.people where auth_user_id = (select auth.uid())));
create policy "Read your own follows" on public.follows for select to authenticated
  using (person_id in (select id from public.people where auth_user_id = (select auth.uid())));

-- ---- A new sign-in gets a person record ---------------------------------------
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Someone already on the list as a contact (a paper sheet, say) keeps their record.
  update public.people set auth_user_id = new.id, status = 'supporter', updated_at = now()
  where lower(email) = lower(new.email) and auth_user_id is null;
  if not found then
    insert into public.people (auth_user_id, email) values (new.id, new.email);
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---- What a signed-in person can do --------------------------------------------
create function public.my_person_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.people where auth_user_id = (select auth.uid())
$$;

/** Called once after first sign-in: records the privacy notice read and the email choice. */
create function public.complete_join(p_privacy_version text, p_news boolean, p_wording_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  update public.people set privacy_version = left(p_privacy_version, 40), updated_at = now() where id = me;
  insert into public.consents (person_id, channel, purpose, state, wording_version)
  values (me, 'email', 'news', case when p_news then 'in' else 'out' end, left(p_wording_version, 40));
end $$;

/** Changes the email choice. Adds a row; never edits an old one. */
create function public.set_email_news(p_in boolean, p_wording_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  insert into public.consents (person_id, channel, purpose, state, wording_version)
  values (me, 'email', 'news', case when p_in then 'in' else 'out' end, left(p_wording_version, 40));
end $$;

/** Saves the area someone chose to share, and works out their branch from their council. */
create function public.save_my_area(p_council_code text, p_ward text, p_constituency text, p_stations text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  if p_council_code !~ '^E0[6-9][0-9]{6}$' then raise exception 'Not an English council code'; end if;
  if coalesce(array_length(p_stations, 1), 0) > 2 then raise exception 'Two stations at most'; end if;
  if exists (select 1 from unnest(p_stations) s where s !~ '^[a-z0-9-]{1,80}$') then raise exception 'Unrecognised station'; end if;
  update public.people set
    council_code = p_council_code,
    ward = left(p_ward, 120),
    constituency = left(p_constituency, 120),
    stations = coalesce(p_stations, '{}'),
    branch_id = case when branch_set_by_admin then branch_id
                     else (select branch_id from public.branch_councils where council_code = p_council_code) end,
    updated_at = now()
  where id = me;
end $$;

/** Removes the saved area from the account. The copy on the person's own device is theirs. */
create function public.clear_my_area() returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  update public.people set council_code = null, ward = null, constituency = null, stations = '{}',
    branch_id = case when branch_set_by_admin then branch_id else null end, updated_at = now()
  where id = me;
end $$;

/** Everything we hold about the signed-in person, for the account page and the download. */
create function public.my_data() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'person', to_jsonb(p) - 'auth_user_id',
    'branch', (select to_jsonb(b) from public.branches b where b.id = p.branch_id),
    'consents', coalesce((select jsonb_agg(to_jsonb(c) - 'person_id' order by c.at) from public.consents c where c.person_id = p.id), '[]'::jsonb),
    'follows', coalesce((select jsonb_agg(jsonb_build_object('kind', f.kind, 'ref', f.ref)) from public.follows f where f.person_id = p.id), '[]'::jsonb)
  )
  from public.people p where p.auth_user_id = (select auth.uid())
$$;

/** Deletes the signed-in person's account and every row about them. Cannot be undone. */
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Not signed in'; end if;
  delete from auth.users where id = (select auth.uid()); -- people, consents and follows go with it
end $$;

revoke execute on function public.handle_new_user(), public.my_person_id(), public.complete_join(text, boolean, text),
  public.set_email_news(boolean, text), public.save_my_area(text, text, text, text[]), public.clear_my_area(),
  public.my_data(), public.delete_my_account() from public, anon;
grant execute on function public.my_person_id(), public.complete_join(text, boolean, text), public.set_email_news(boolean, text),
  public.save_my_area(text, text, text, text[]), public.clear_my_area(), public.my_data(), public.delete_my_account() to authenticated;
