/**
 * Two small things for the guided first steps and the public branch pages.
 *
 * 1. Setting up. Which first steps a person has done is worked out from what they have
 *    already saved (their area, what they care about, membership, alerts). The only new fact
 *    kept is when they finished or put away the "Finish setting up" card.
 * 2. Branch counts. Anyone may see how many members and supporters a branch has. Counts
 *    only: no names, no list, nothing about any one person.
 */

alter table public.people add column setup_done_at timestamptz;

/** Marks your own setting up as finished (or put away), or brings the card back. */
create function public.set_setup_done(p_done boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then raise exception 'Not signed in'; end if;
  update public.people set setup_done_at = case when p_done then coalesce(setup_done_at, now()) end, updated_at = now() where id = me;
end $$;

/** How many members and supporters each branch has. Counts only. */
create function public.branch_counts() returns table (branch_id text, members bigint, supporters bigint)
language sql stable security definer set search_path = '' as $$
  select b.id, count(p.id) filter (where p.status = 'member'), count(p.id) filter (where p.status = 'supporter')
  from public.branches b left join public.people p on p.branch_id = b.id
  group by b.id
$$;

revoke execute on function public.set_setup_done(boolean), public.branch_counts() from public, anon, authenticated;
grant execute on function public.set_setup_done(boolean) to authenticated;
grant execute on function public.branch_counts() to anon, authenticated;
