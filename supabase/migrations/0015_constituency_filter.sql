/**
 * Filter people by constituency as well as by council, for work aimed at one MP.
 *
 * The council filter now also takes "constituency:Bury South", the way the tag filter takes
 * "group:12", so it works in the people list, saved filters, emails, call lists and exports
 * without changing any other function. Who may see whom has not changed: an organiser still
 * gets only their own branch, even where a constituency crosses its edge.
 *
 * Names are compared by letters and numbers only, so a different comma or hyphen still matches.
 */
create or replace function public.org_matching(p_branch text, p_status text, p_stage text, p_council text, p_campaign text, p_search text, p_tag text)
returns setof public.people
language sql stable security definer set search_path = '' as $$
  select p.* from public.people p
  where public.can_organise(p.branch_id)
    and (p_branch is null or (p_branch = 'none' and p.branch_id is null) or p.branch_id = p_branch)
    and (p_status is null or p.status = p_status)
    and (p_stage is null or public.stage_of(p) = p_stage)
    and (p_council is null
      or p.council_code = p_council
      or (p_council like 'constituency:%' and regexp_replace(lower(p.constituency), '[^a-z0-9]+', '', 'g') = regexp_replace(lower(substr(p_council, 14)), '[^a-z0-9]+', '', 'g')))
    and (p_campaign is null or exists (select 1 from public.signatures s where s.person_id = p.id and s.campaign_id = p_campaign))
    and (p_tag is null
      or (p_tag like 'interest:%' and substr(p_tag, 10) = any (p.interests))
      or (p_tag = 'recruited' and exists (select 1 from public.people r where r.recruited_by = p.id))
      or (p_tag like 'group:%' and exists (select 1 from public.group_members g where g.person_id = p.id and g.group_id::text = substr(p_tag, 7)))
      or exists (select 1 from public.person_tags t where t.person_id = p.id and t.tag_id = p_tag))
    and (p_search is null or p.name ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%' or p.ward ilike '%' || replace(replace(p_search, '%', ''), '_', '') || '%')
$$;
