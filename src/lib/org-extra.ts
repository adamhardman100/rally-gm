// Browser side: the organiser screens beyond the people list. Paper sign-up sheets, tags,
// saved filters, the branch report, and for admins the automations, roles and audit log.
// The page (src/pages/organise.astro) owns the filters and passes in what these need.
import { h, cleanPostcode } from './dom.ts';
import { STAGE_NAMES } from './account.ts';
import type { Stage } from './account.ts';

export interface OrgContext {
  call<T>(name: string, args?: Record<string, unknown>): Promise<T>;
  /** Wraps an action so a failure shows in the page's status line. */
  guard(run: () => Promise<void>): (e?: Event) => Promise<void>;
  isAdmin(): boolean;
  councilNames: Record<string, string>;
  branches: { id: string; name: string }[];
  /** Reloads the people list, follow-ups and outbox after something changed. */
  reload(): Promise<void>;
  showPerson(id: string): Promise<void>;
  showOutbox(id: number): Promise<void>;
  getFilters(): Record<string, string>;
  /** The current filter in words, e.g. "Greater Manchester branch, Member". */
  audience(): string;
  setFilters(f: Record<string, string>): Promise<void>;
  say(text: string): void;
}

export interface Tag { id: string; name: string; kind: string }
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const n = (v: number) => Number(v).toLocaleString('en-GB');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const button = (label: string, run: (e?: Event) => unknown, cls = 'btn secondary') => {
  const b = h('button', { type: 'button', class: cls }, label);
  b.addEventListener('click', run);
  return b;
};
const input = (attrs: Record<string, string>) => h('input', attrs) as HTMLInputElement;

let tags: Tag[] = [];
const INTEREST_NAMES: Record<string, string> = { trains: 'Trains', rivers: 'Rivers and sewage', streets: 'Streets and fly-tipping', housing: 'Housing and rents', health: 'Health', schools: 'Schools', safety: 'Safety', bills: 'Bills' };

/** The extra sections of one person's page: tags, emails, stage history and roles. */
export function personExtras(ctx: OrgContext, id: string, d: { person?: { interests?: string[] }; tags: string[]; has_account: boolean; emails: { subject: string; at: string; status: string }[]; history: { stage: Stage; at: string; reason: string }[]; roles: { id: number; role: string; branch_id: string | null }[] }): Node[] {
  const out: Node[] = [h('h4', {}, 'Tags')];
  const box = h('div', { class: 'tag-box' });
  for (const t of tags) {
    const tick = input({ type: 'checkbox' });
    tick.checked = d.tags.includes(t.id);
    tick.addEventListener('change', ctx.guard(async () => {
      await ctx.call('org_set_tag', { p_person: id, p_tag: t.id, p_on: tick.checked });
      await ctx.reload();
    }));
    box.append(h('label', {}, tick, ` ${t.name}`));
  }
  out.push(box);
  if (d.person?.interests?.length) out.push(h('p', {}, h('strong', {}, 'Says they care about: '), d.person.interests.map((i) => INTEREST_NAMES[i] ?? i).join(', ')));

  // Local groups in this person's branch: put them in, take them out, or name them convener.
  const groupBox = h('div', {});
  out.push(groupBox);
  ctx.call<{ group_id: number; name: string; member: boolean; convener: boolean }[]>('org_person_groups', { p_person: id }).then((groups) => {
    if (!groups.length) return;
    const set = (g: { group_id: number }, isIn: boolean, convener: boolean) => ctx.guard(async () => {
      await ctx.call('org_set_group_member', { p_group: g.group_id, p_person: id, p_in: isIn, p_convener: convener });
      await ctx.showPerson(id);
      await mountGroups(ctx);
    });
    groupBox.append(h('h4', {}, 'Local groups'), h('ul', { class: 'plain' }, ...groups.map((g) => h('li', {}, `${g.name}: ${g.member ? (g.convener ? 'convener' : 'member') : 'not in it'} `,
      ...(g.member
        ? [button(g.convener ? 'No longer convener' : 'Make convener', set(g, true, !g.convener), 'linklike'), ' ', button('Take out', set(g, false, false), 'linklike')]
        : [button('Put in this group', set(g, true, false), 'linklike')])))));
  }).catch(() => {});

  out.push(h('h4', {}, 'Emails'));
  out.push(d.emails.length
    ? h('ul', { class: 'plain' }, ...d.emails.slice(0, 8).map((e) => h('li', {}, e.subject, h('small', {}, `${day(e.at)}${e.status === 'captured' ? '' : ` · ${e.status}`}`))))
    : h('p', { class: 'muted' }, 'None.'));

  if (d.history.length) {
    out.push(h('h4', {}, 'Stage history'));
    out.push(h('ul', { class: 'plain' }, ...d.history.slice(0, 6).map((x) => h('li', {}, STAGE_NAMES[x.stage] ?? x.stage, h('small', {}, `${day(x.at)} · ${x.reason}`)))));
  }

  if (ctx.isAdmin()) {
    out.push(h('h4', {}, 'Roles'));
    if (d.roles.length) {
      out.push(h('ul', { class: 'plain' }, ...d.roles.map((r) => h('li', {}, r.role === 'admin' ? 'Admin' : `Organiser, ${ctx.branches.find((b) => b.id === r.branch_id)?.name ?? r.branch_id}`, ' ',
        button('End this role', ctx.guard(async () => {
          await ctx.call('org_end_role', { p_id: r.id });
          await ctx.showPerson(id);
          await mountAdmin(ctx);
        }), 'linklike')))));
    }
    if (!d.has_account) out.push(h('p', { class: 'muted' }, 'They need their own account before they can hold a role.'));
    else {
      const pick = h('select', { 'aria-label': 'Role' }, ...ctx.branches.map((b) => h('option', { value: b.id }, `Organiser, ${b.name}`)), h('option', { value: '' }, 'Admin (sees everyone)')) as HTMLSelectElement;
      out.push(h('div', { class: 'org-form' }, h('div', { class: 'row' }, pick, button('Give this role', ctx.guard(async () => {
        await ctx.call('org_grant_role', { p_person: id, p_role: pick.value ? 'organiser' : 'admin', p_branch: pick.value || null });
        await ctx.showPerson(id);
        await mountAdmin(ctx);
      })))));
    }
  }
  return out;
}

async function mountSegments(ctx: OrgContext) {
  const segments = await ctx.call<{ id: number; name: string; filter: Record<string, string> }[]>('org_segments');
  const pick = h('select', { 'aria-label': 'Saved filters' }, h('option', { value: '' }, segments.length ? 'Saved filters…' : 'No saved filters yet'), ...segments.map((s) => h('option', { value: String(s.id) }, s.name))) as HTMLSelectElement;
  pick.addEventListener('change', ctx.guard(async () => {
    const s = segments.find((x) => String(x.id) === pick.value);
    if (s) await ctx.setFilters(s.filter);
  }));
  const name = input({ placeholder: 'Name this filter', maxlength: '80', 'aria-label': 'Name this filter' });
  const save = button('Save this filter', ctx.guard(async () => {
    if (name.value.trim().length < 2) return ctx.say('Give the filter a name first.');
    await ctx.call('org_save_segment', { p_name: name.value, p_filter: ctx.getFilters() });
    await mountSegments(ctx);
    ctx.say('Filter saved. It always shows whoever matches now, not a fixed list.');
  }));
  const remove = button('Delete the chosen filter', ctx.guard(async () => {
    if (!pick.value) return;
    await ctx.call('org_delete_segment', { p_id: Number(pick.value) });
    await mountSegments(ctx);
  }), 'linklike');
  $('org-segments').replaceChildren(pick, name, save, remove);
}

async function mountReport(ctx: OrgContext) {
  const branch = ctx.getFilters().branch || null;
  const r = await ctx.call<{ calls_weeks: { week: string; calls: number; conversations: number }[] | null; people: number; joined_30: number; joined_prev_30: number; stages: Record<string, number>; can_email: number; signatures_30: number; stage_moves_30: number; open_tasks: number; overdue_tasks: number; councils: { code: string; people: number }[] }>('org_report', { p_branch: branch });
  const fig = (value: string, label: string) => h('div', { class: 'figure' }, h('b', {}, value), h('span', {}, label));
  const top = Math.max(1, ...r.councils.map((c) => c.people));
  $('org-report').replaceChildren(
    h('div', { class: 'figures report' },
      fig(n(r.people), 'people on the list'),
      fig(n(r.joined_30), `joined in the last 30 days (${n(r.joined_prev_30)} in the 30 before)`),
      fig(n(r.can_email), 'have agreed to email'),
      fig(n(r.signatures_30), 'campaign signatures in 30 days'),
      fig(n(r.stage_moves_30), 'changed stage in 30 days'),
      fig(n(r.open_tasks), `follow-ups open, ${n(r.overdue_tasks)} overdue`),
    ),
    h('table', { class: 'org-table report-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Council'), h('th', {}, 'People'), h('th', {}, ''))),
      h('tbody', {}, ...r.councils.map((c) => h('tr', {}, h('td', {}, ctx.councilNames[c.code] ?? c.code), h('td', {}, n(c.people)), h('td', { class: 'bar-cell' }, h('span', { class: 'bar', style: `width:${(c.people / top) * 100}%` }))))),
    ),
    ...callsTable(r.calls_weeks ?? []),
  );
}

/** Phone calls made and conversations had, week by week. */
function callsTable(weeks: { week: string; calls: number; conversations: number }[]): Node[] {
  if (!weeks.some((w) => w.calls)) return [h('p', { class: 'muted' }, 'No phone calls logged in the last eight weeks.')];
  const top = Math.max(1, ...weeks.map((w) => w.calls));
  const short = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return [h('table', { class: 'org-table report-table' },
    h('caption', {}, 'Phone calls by week. A conversation is a call where the person was spoken to.'),
    h('thead', {}, h('tr', {}, h('th', {}, 'Week starting'), h('th', {}, 'Calls'), h('th', {}, 'Conversations'), h('th', {}, ''))),
    h('tbody', {}, ...weeks.map((w) => h('tr', {}, h('td', {}, short(w.week)), h('td', {}, n(w.calls)), h('td', {}, n(w.conversations)),
      h('td', { class: 'bar-cell' }, h('span', { class: 'bar', style: `width:${(w.conversations / top) * 100}%` }))))),
  )];
}

function mountContactForm(ctx: OrgContext) {
  const name = input({ placeholder: 'Their name', maxlength: '80', 'aria-label': 'Name', required: '' });
  const email = input({ placeholder: 'Their email address', type: 'email', 'aria-label': 'Email', required: '' });
  const postcode = input({ placeholder: 'Their postcode', maxlength: '8', 'aria-label': 'Postcode', required: '' });
  const phone = input({ placeholder: 'Phone (only if they wrote one)', maxlength: '20', 'aria-label': 'Phone' });
  const ok = input({ type: 'checkbox' });
  const note = input({ placeholder: 'Note, e.g. Signed at the Piccadilly stall', maxlength: '300', 'aria-label': 'Note' });
  const form = h('form', { class: 'org-form' },
    h('p', { class: 'source' }, 'For people who signed a paper sheet. Only add what they wrote. The postcode is used to find their council and ward, then thrown away.'),
    name, email, postcode, phone,
    h('label', { class: 'tick-line' }, ok, ' They ticked "email me about Rally" on the sheet'),
    note,
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Add to the list')),
  );
  form.addEventListener('submit', ctx.guard(async () => {
    const clean = cleanPostcode(postcode.value);
    if (!clean) return ctx.say('That does not look like a UK postcode.');
    const res = await fetch(`https://api.postcodes.io/postcodes/${clean}`);
    const r = res.ok ? (await res.json()).result : null;
    if (!r?.codes?.admin_district) return ctx.say('That postcode could not be found.');
    const id = await ctx.call<string>('org_add_contact', { p_name: name.value, p_email: email.value, p_phone: phone.value, p_council_code: r.codes.admin_district, p_ward: r.admin_ward ?? '', p_constituency: r.parliamentary_constituency ?? '', p_email_ok: ok.checked, p_note: note.value });
    (form as HTMLFormElement).reset();
    await ctx.reload();
    await ctx.showPerson(id);
    ctx.say('Added as a contact. If they join with that email address, this record becomes theirs.');
  }));
  $('org-contact').replaceChildren(form);
}

export async function mountAdmin(ctx: OrgContext) {
  if (!ctx.isAdmin()) return;
  $('org-admin').hidden = false;
  const [autos, roles, audit] = await Promise.all([
    ctx.call<{ id: string; name: string; what: string; kind: string; subject: string | null; body: string | null; is_on: boolean; runs: number; last_run: string | null }[]>('org_automations'),
    ctx.call<{ id: number; person_id: string; name: string; role: string; branch: string | null; granted_at: string }[]>('org_roles'),
    ctx.call<{ at: string; actor: string; action: string; subject: string | null }[]>('org_audit'),
  ]);

  const when = input({ type: 'date', 'aria-label': 'Pretend today is' });
  const result = h('p', { class: 'muted' });
  $('org-automations').replaceChildren(
    ...autos.map((a) => {
      const on = input({ type: 'checkbox' });
      on.checked = a.is_on;
      const subject = input({ value: a.subject ?? '', maxlength: '150', 'aria-label': 'Subject' });
      const body = h('textarea', { 'aria-label': 'Email wording', maxlength: '5000' }, a.body ?? '') as HTMLTextAreaElement;
      const save = ctx.guard(async () => {
        await ctx.call('org_save_automation', { p_id: a.id, p_on: on.checked, p_subject: subject.value, p_body: body.value });
        await mountAdmin(ctx);
      });
      on.addEventListener('change', save);
      const card = h('section', { class: 'card' },
        h('p', { class: 'kicker' }, a.kind === 'task' ? 'Follow-up' : a.kind === 'summary' ? 'Email to organisers' : a.kind === 'alert' ? 'Alert email' : 'Email'),
        h('h3', {}, a.name),
        h('p', {}, a.what),
        h('label', { class: 'tick-line' }, on, a.is_on ? ' Switched on' : ' Switched off'),
        h('p', { class: 'source' }, `${n(a.runs)} people so far${a.last_run ? `, last on ${day(a.last_run)}` : ''}.`),
      );
      if (a.kind !== 'task') card.append(h('details', {}, h('summary', {}, 'Change the wording'), h('div', { class: 'org-form' }, subject, body, h('div', { class: 'row' }, button('Save wording', save)))));
      return card;
    }),
  );
  $('org-run').replaceChildren(
    h('div', { class: 'org-form' }, h('div', { class: 'row' },
      h('label', {}, 'Pretend today is ', when),
      button('Run automations now', ctx.guard(async () => {
        const counts = await ctx.call<Record<string, number>>('org_run_automations', when.value ? { p_now: `${when.value}T09:00:00Z` } : {});
        result.textContent = Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(' · ');
        await ctx.reload();
        await mountAdmin(ctx);
        $('org-run').append(result);
      }), 'btn'),
    )),
    h('p', { class: 'source' }, 'With the timer on, automations run by themselves every hour of the day. This button runs them straight away. Leave the date empty for today, or pick a later date to see what would happen then. Each one acts on a person once.'),
    result,
  );

  await mountTimer(ctx);

  $('org-roles').replaceChildren(...roles.map((r) => {
    const li = h('li', {}, h('strong', {}, r.name), `: ${r.role === 'admin' ? 'Admin' : `Organiser, ${r.branch}`} `, h('small', { class: 'muted' }, `since ${day(r.granted_at)}`));
    li.style.cursor = 'pointer';
    li.addEventListener('click', ctx.guard(() => ctx.showPerson(r.person_id)));
    return li;
  }));

  $('org-audit').replaceChildren(...audit.slice(0, 60).map((a) => h('tr', {}, h('td', {}, new Date(a.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })), h('td', {}, a.actor), h('td', {}, a.action), h('td', {}, a.subject ?? ''))));
}

// ---- The timer and the open data ------------------------------------------------
interface Timer { on: boolean; last_run: string | null; last_status: string | null; fetched_at: string | null; spilling: number; pretend: boolean; period: string | null; following: number; feed_url: string }
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');

async function mountTimer(ctx: OrgContext) {
  const t = await ctx.call<Timer>('org_timer');
  const again = (run: () => Promise<unknown>, done: string) => ctx.guard(async () => {
    await run();
    await mountTimer(ctx);
    ctx.say(done);
  });
  const kind = h('select', { 'aria-label': 'Kind of place' }, h('option', { value: 'overflow' }, 'Overflow'), h('option', { value: 'station' }, 'Station')) as HTMLSelectElement;
  const ref = input({ placeholder: 'Its id, e.g. manchester-piccadilly', 'aria-label': 'Id of the place', maxlength: '80' });
  $('org-timer').replaceChildren(h('section', { class: 'card' },
    h('p', { class: 'kicker' }, 'Timer'),
    h('h3', {}, t.on ? 'Running every hour, 7am to 9pm' : 'Switched off'),
    h('p', {}, `Every hour the timer fetches the open data and runs every automation below. Last ran: ${clock(t.last_run)}${t.last_status ? ` (${t.last_status.slice(0, 80)})` : ''}.`),
    h('p', {}, `Open data last fetched: ${clock(t.fetched_at)}${t.pretend ? ', with pretend changes for testing' : ''}. ${n(t.spilling)} overflows spilling${t.period ? `; station figures for ${t.period}` : ''}. ${n(t.following)} ${Number(t.following) === 1 ? 'person follows' : 'people follow'} a place.`),
    h('div', { class: 'org-form' },
      h('div', { class: 'row' },
        button(t.on ? 'Switch the timer off' : 'Switch the timer on', again(() => ctx.call('org_set_timer', { p_on: !t.on }), t.on ? 'The timer is off.' : 'The timer is on.'), t.on ? 'btn secondary' : 'btn'),
        button('Fetch the open data now', again(() => ctx.call('org_fetch_open_data'), 'Fetched.')),
      ),
      h('details', {}, h('summary', {}, 'Test an alert'),
        h('p', { class: 'source' }, 'Makes the stored copy of the data say an overflow is spilling, or a station had a bad month, so you can see the alert. Then press Run automations now. Fetching the data again clears it.'),
        h('div', { class: 'row' }, kind, ref, button('Pretend', again(() => ctx.call('org_pretend_alert', { p_kind: kind.value, p_ref: ref.value.trim() }), 'Done. Now run the automations.')))),
    ),
    h('p', { class: 'source' }, `Reads ${t.feed_url}. Nothing about any person is sent.`),
  ));
}

// ---- Local groups --------------------------------------------------------------
interface Group { id: number; name: string; about: string; council_code: string; branch_id: string | null; status: string; members: number; conveners: string | null }

export async function mountGroups(ctx: OrgContext) {
  const groups = await ctx.call<Group[]>('org_groups');
  for (const o of [...$('f-tag').querySelectorAll('option[data-group]')]) o.remove();
  $('f-tag').append(...groups.map((g) => h('option', { value: `group:${g.id}`, 'data-group': '' }, `Group: ${g.name}`)));
  $('org-groups').replaceChildren(...(groups.length ? groups : [null]).map((g) => {
    if (!g) return h('p', { class: 'muted' }, 'No local groups yet.');
    return h('section', { class: 'card' },
      h('p', { class: 'kicker' }, `${ctx.councilNames[g.council_code] ?? g.council_code}${g.status === 'closed' ? ' · closed' : ''}`),
      h('h3', {}, g.name),
      h('p', {}, `${n(g.members)} ${Number(g.members) === 1 ? 'member' : 'members'}. ${g.conveners ? `Convener: ${g.conveners}.` : 'No convener yet.'}`),
      h('div', { class: 'org-form' }, h('div', { class: 'row' },
        button('See its members', ctx.guard(async () => {
          await ctx.setFilters({ tag: `group:${g.id}` });
          $('f-tag').scrollIntoView({ behavior: 'smooth', block: 'center' });
        })),
        button(g.status === 'open' ? 'Close it' : 'Reopen it', ctx.guard(async () => {
          await ctx.call('org_save_group', { p_id: g.id, p_name: g.name, p_about: g.about, p_council: g.council_code, p_status: g.status === 'open' ? 'closed' : 'open' });
          await mountGroups(ctx);
        }), 'linklike'),
      )),
    );
  }));

  const name = input({ placeholder: 'Name, e.g. Rally Stockport', maxlength: '80', 'aria-label': 'Group name', required: '' });
  const about = h('textarea', { placeholder: 'When and where it meets', maxlength: '600', 'aria-label': 'About the group' }) as HTMLTextAreaElement;
  const council = h('select', { 'aria-label': 'Council area', required: '' }, h('option', { value: '' }, 'Which council area?'),
    ...Object.entries(ctx.councilNames).sort((a, b) => a[1].localeCompare(b[1])).map(([code, label]) => h('option', { value: code }, label))) as HTMLSelectElement;
  const form = h('form', { class: 'org-form' }, name, council, about, h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Start the group')));
  form.addEventListener('submit', ctx.guard(async () => {
    await ctx.call('org_save_group', { p_id: null, p_name: name.value, p_about: about.value, p_council: council.value, p_status: 'open' });
    (form as HTMLFormElement).reset();
    await mountGroups(ctx);
    ctx.say('Group started. Members in that council area can now join it from their account page.');
  }));
  $('org-group-form').replaceChildren(form);
}

// ---- Events ------------------------------------------------------------------
interface OrgEvent { id: number; title: string; details: string; place: string; starts_at: string; capacity: number | null; members_only: boolean; branch_id: string | null; status: string; coming: number; came: number }
const whenText = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export async function mountEvents(ctx: OrgContext) {
  const events = await ctx.call<OrgEvent[]>('org_events');
  const save = (e: OrgEvent, status: string) => ctx.call('org_save_event', { p_id: e.id, p_title: e.title, p_details: e.details, p_place: e.place, p_starts_at: e.starts_at, p_capacity: e.capacity, p_members_only: e.members_only, p_branch: e.branch_id, p_status: status });
  $('org-events').replaceChildren(
    ...(events.length ? events : [null]).map((e) => {
      if (!e) return h('p', { class: 'muted' }, 'No events yet.');
      const state = h('select', { 'aria-label': 'Status' }, ...['draft', 'open', 'cancelled'].map((s) => h('option', { value: s }, s.charAt(0).toUpperCase() + s.slice(1)))) as HTMLSelectElement;
      state.value = e.status;
      state.addEventListener('change', ctx.guard(async () => {
        await save(e, state.value);
        await mountEvents(ctx);
      }));
      return h('section', { class: 'card' },
        h('p', { class: 'kicker' }, `${whenText(e.starts_at)}${e.members_only ? ' · members only' : ''}`),
        h('h3', {}, e.title),
        h('p', {}, `${e.place}. ${n(e.coming)} coming${e.capacity ? ` of ${e.capacity}` : ''}${Number(e.came) ? `, ${n(e.came)} came` : ''}.`),
        h('div', { class: 'org-form' }, h('div', { class: 'row' }, state, button('Who is coming', ctx.guard(() => showEvent(ctx, e.id))))),
      );
    }),
  );

  const title = input({ placeholder: 'What it is, e.g. Stockport members meeting', maxlength: '120', 'aria-label': 'Title', required: '' });
  const place = input({ placeholder: 'Where, with a postcode', maxlength: '200', 'aria-label': 'Place', required: '' });
  const starts = input({ type: 'datetime-local', 'aria-label': 'Date and time', required: '' });
  const details = h('textarea', { placeholder: 'What will happen and who it is for', maxlength: '2000', 'aria-label': 'Details' }) as HTMLTextAreaElement;
  const capacity = input({ type: 'number', min: '1', placeholder: 'Places (leave empty for no limit)', 'aria-label': 'Places' });
  const members = input({ type: 'checkbox' });
  const branch = h('select', { 'aria-label': 'Who it is for' }, ...ctx.branches.map((b) => h('option', { value: b.id }, `${b.name} branch`)), ...(ctx.isAdmin() ? [h('option', { value: '' }, 'All of Rally')] : [])) as HTMLSelectElement;
  const form = h('form', { class: 'org-form' }, title, place, starts, details,
    h('div', { class: 'row' }, capacity, branch),
    h('label', { class: 'tick-line' }, members, ' Members only'),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, 'Save as a draft')),
  );
  form.addEventListener('submit', ctx.guard(async () => {
    if (!starts.value) return ctx.say('Pick a date and time.');
    await ctx.call('org_save_event', { p_id: null, p_title: title.value, p_details: details.value, p_place: place.value, p_starts_at: new Date(starts.value).toISOString(), p_capacity: Number(capacity.value) || null, p_members_only: members.checked, p_branch: branch.value || null, p_status: 'draft' });
    (form as HTMLFormElement).reset();
    await mountEvents(ctx);
    ctx.say('Saved as a draft. Set it to Open when you want people to see it.');
  }));
  $('org-event-form').replaceChildren(form);
}

/** The check-in list for one event: tick people off on a phone at the door. */
async function showEvent(ctx: OrgContext, id: number) {
  const d = await ctx.call<{ event: OrgEvent; people: { person_id: string; name: string | null; attended: boolean | null; first_time: boolean; stage: Stage }[] }>('org_event', { p_id: id });
  const mark = (person: string, came: boolean) => ctx.guard(async () => {
    await ctx.call('org_check_in', { p_event: id, p_person: person, p_attended: came });
    await showEvent(ctx, id);
    await mountEvents(ctx);
  });
  const list = h('ul', { class: 'plain checkin' }, ...d.people.map((p) => h('li', {},
    h('span', {}, p.name ?? 'No name yet', ' ', h('small', {}, `${STAGE_NAMES[p.stage]}${p.first_time ? ' · first time' : ''}${p.attended === true ? ' · came' : p.attended === false ? ' · did not come' : ''}`)),
    h('span', { class: 'checkin-buttons' }, button('Came', mark(p.person_id, true), p.attended === true ? 'btn' : 'btn secondary'), button('Did not come', mark(p.person_id, false), p.attended === false ? 'btn' : 'btn secondary')),
  )));
  // Someone who turned up without replying: find them by name and tick them off.
  const search = input({ type: 'search', placeholder: 'Someone else turned up? Search their name', 'aria-label': 'Search for a walk-in' });
  const found = h('ul', { class: 'plain checkin' });
  let timer = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(ctx.guard(async () => {
      if (search.value.trim().length < 2) return void found.replaceChildren();
      const rows = await ctx.call<{ id: string; name: string | null; ward: string | null }[]>('org_people', { p_search: search.value.trim() });
      const here = new Set(d.people.map((p) => p.person_id));
      found.replaceChildren(...rows.filter((r) => !here.has(r.id)).slice(0, 6).map((r) => h('li', {}, h('span', {}, r.name ?? 'No name yet', ' ', h('small', {}, r.ward ?? '')), h('span', { class: 'checkin-buttons' }, button('Came', mark(r.id, true))))));
    }), 300);
  });
  const close = button('Close', () => $('org-event').replaceChildren(), 'linklike');
  const came = d.people.filter((p) => p.attended).length;
  $('org-event').replaceChildren(h('section', { class: 'card org-person' },
    h('p', { class: 'kicker' }, whenText(d.event.starts_at)),
    h('h3', {}, d.event.title),
    h('p', { class: 'muted' }, `${d.people.length} said they are coming. ${came} ticked as came.`),
    d.people.length ? list : h('p', { class: 'muted' }, 'Nobody has replied yet.'),
    h('div', { class: 'org-form' }, search), found, close,
  ));
  $('org-event').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export async function mountExtras(ctx: OrgContext) {
  tags = await ctx.call<Tag[]>('org_tags');
  await mountEvents(ctx);
  $('f-tag').append(...tags.map((t) => h('option', { value: t.id }, `Tag: ${t.name}`)), ...Object.entries(INTEREST_NAMES).map(([id, name]) => h('option', { value: `interest:${id}` }, `Cares about: ${name}`)));
  await mountGroups(ctx);
  mountContactForm(ctx);
  await Promise.all([mountSegments(ctx), mountReport(ctx), mountAdmin(ctx)]);
}
export const refreshReport = mountReport;
