/**
 * Import and export, for admins only.
 *
 * Import: a spreadsheet of contacts (name, email, postcode, whether they agreed to email and
 * where they agreed) is read in the browser. The postcode is turned into a council and ward
 * there and thrown away; it never reaches the database. Each row then follows the same rules
 * as adding one person from a paper sheet:
 *  - an email address already on the list is left exactly as it is ("matched")
 *  - a row without a name, a usable email address or a council is skipped, with the reason
 *  - consent to email is recorded only when the row says yes AND says where the person
 *    agreed; otherwise the person is added with no consent and gets no news emails
 * The first call is always a preview that changes nothing.
 *
 * Export: the people in the current filter as rows for a spreadsheet, without notes and
 * without phone numbers. Every export is written to the audit log with how many people.
 */

create function public.org_import_contacts(p_rows jsonb, p_dry_run boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  r jsonb;
  i integer := 0;
  v_name text;
  v_email text;
  v_council text;
  v_source text;
  v_ok boolean;
  new_id uuid;
  seen text[] := '{}';
  n_added integer := 0;
  n_consent integer := 0;
  n_matched integer := 0;
  n_skipped integer := 0;
  problems jsonb := '[]'::jsonb;
  why text;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'No rows to import'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'That is more than 2,000 rows. Split the file and import it in parts.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_name := trim(coalesce(r ->> 'name', ''));
    v_email := lower(trim(coalesce(r ->> 'email', '')));
    v_council := nullif(trim(coalesce(r ->> 'council_code', '')), '');
    v_source := left(trim(coalesce(r ->> 'consent_source', '')), 120);
    v_ok := coalesce(r ->> 'consent', '') = 'true' and length(v_source) > 0;
    why := case
      when v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then 'no usable email address'
      when v_email = any (seen) then 'the same email address is further up the file'
      when length(v_name) not between 2 and 80 then 'no name'
      when v_council is null or v_council !~ '^E0[6-9][0-9]{6}$' then 'the postcode could not be found'
    end;
    if why is not null then
      n_skipped := n_skipped + 1;
      if jsonb_array_length(problems) < 200 then problems := problems || jsonb_build_object('row', i, 'why', why); end if;
      continue;
    end if;
    seen := seen || v_email;
    if exists (select 1 from public.people p where lower(p.email) = v_email) then
      n_matched := n_matched + 1;
      continue;
    end if;
    n_added := n_added + 1;
    if v_ok then n_consent := n_consent + 1; end if;
    if not p_dry_run then
      insert into public.people (email, name, council_code, ward, constituency, branch_id, status, source, added_by)
      values (v_email, v_name, v_council, left(r ->> 'ward', 120), left(r ->> 'constituency', 120),
        (select branch_id from public.branch_councils where council_code = v_council), 'contact', 'import', me)
      returning id into new_id;
      if v_ok then
        insert into public.consents (person_id, channel, purpose, state, source, wording_version)
        values (new_id, 'email', 'news', 'in', 'import: ' || v_source, 'import-v1');
      end if;
    end if;
  end loop;
  if not p_dry_run then
    insert into public.audit_log (actor, action, subject)
    values (me, 'imported ' || n_added || ' contacts (' || n_consent || ' agreed to email, ' || n_matched || ' already on the list, ' || n_skipped || ' skipped)', null);
  end if;
  return jsonb_build_object('added', n_added, 'with_consent', n_consent, 'matched', n_matched, 'skipped', n_skipped, 'problems', problems, 'dry_run', p_dry_run);
end $$;

/** The people in a filter, for a spreadsheet. Admins only. No notes, no phone numbers. */
create function public.org_export(p_audience text, p_branch text default null, p_status text default null, p_stage text default null,
  p_council text default null, p_campaign text default null, p_search text default null, p_tag text default null)
returns table (name text, email text, status text, stage text, council_code text, ward text, constituency text, branch text, joined_at timestamptz, agreed_to_email boolean)
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  select count(*) into n from public.org_matching(p_branch, p_status, p_stage, p_council, p_campaign, p_search, p_tag);
  insert into public.audit_log (actor, action, subject) values (public.my_person_id(), 'exported ' || n || ' people to a file', left(p_audience, 300));
  return query
    select p.name, p.email, p.status, public.stage_of(p), p.council_code, p.ward, p.constituency, b.name, p.joined_at, public.email_ok(p.id)
    from public.org_matching(p_branch, p_status, p_stage, p_council, p_campaign, p_search, p_tag) p
    left join public.branches b on b.id = p.branch_id
    order by p.name nulls last, p.email;
end $$;

revoke execute on function public.org_import_contacts(jsonb, boolean),
  public.org_export(text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.org_import_contacts(jsonb, boolean),
  public.org_export(text, text, text, text, text, text, text, text) to authenticated;
