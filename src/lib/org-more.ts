// Browser side: the newer sections of the organiser screens. Member votes here; later
// features add their own sections below. The page (src/pages/organise.astro) passes in
// what these need, the same way as org-extra.ts.
import { h } from './dom.ts';
import type { OrgContext } from './org-extra.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const n = (v: number) => Number(v).toLocaleString('en-GB');
const clock = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const button = (label: string, run: (e?: Event) => unknown, cls = 'btn secondary') => {
  const b = h('button', { type: 'button', class: cls }, label);
  b.addEventListener('click', run);
  return b;
};
const input = (attrs: Record<string, string>) => h('input', attrs) as HTMLInputElement;
/** A date and time in the form a datetime-local box wants, in the browser's own time zone. */
const localValue = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

// ---- Member votes ---------------------------------------------------------------
interface Proposal { id: number; title: string; body: string; branch_id: string | null; opens_at: string; closes_at: string; status: string; voted: number; eligible: number }
interface Result { proposal_id: number; votes_yes: number; votes_no: number; votes_abstain: number; passed: boolean }

export async function mountVotes(ctx: OrgContext) {
  const [proposals, results] = await Promise.all([ctx.call<Proposal[]>('org_proposals'), ctx.call<Result[]>('proposal_results')]);
  const result = new Map(results.map((r) => [r.proposal_id, r]));
  const now = Date.now();
  const save = (p: Proposal, status: string) => ctx.call('org_save_proposal', { p_id: p.id, p_title: p.title, p_body: p.body, p_branch: p.branch_id, p_opens_at: p.opens_at, p_closes_at: p.closes_at, p_status: status });
  const then = (p: Proposal, status: string, done: string) => ctx.guard(async () => {
    await save(p, status);
    await mountVotes(ctx);
    ctx.say(done);
  });

  // The form, used both to start a proposal and to change a draft.
  let editing: number | null = null;
  const title = input({ placeholder: 'The question, in one line', maxlength: '150', 'aria-label': 'Title', required: '' });
  const body = h('textarea', { placeholder: 'What is proposed and why, in plain words. Say what a yes means.', maxlength: '5000', 'aria-label': 'The proposal', required: '' }) as HTMLTextAreaElement;
  const branch = h('select', { 'aria-label': 'Who votes' }, ...ctx.branches.map((b) => h('option', { value: b.id }, `Members of the ${b.name} branch`)), ...(ctx.isAdmin() ? [h('option', { value: '' }, 'All members of Rally')] : [])) as HTMLSelectElement;
  const opens = input({ type: 'datetime-local', 'aria-label': 'Voting opens', required: '', value: localValue(new Date(now + 3600_000)) });
  const closes = input({ type: 'datetime-local', 'aria-label': 'Voting closes', required: '', value: localValue(new Date(now + 8 * 86400_000)) });
  const submit = h('button', { class: 'btn', type: 'submit' }, 'Save as a draft');
  const form = h('form', { class: 'org-form' }, title, body, branch,
    h('div', { class: 'row' }, h('label', {}, 'Voting opens ', opens), h('label', {}, 'Voting closes ', closes)),
    h('p', { class: 'source' }, 'A proposal passes when more members vote yes than no. Once voting has started the wording and dates cannot be changed.'),
    h('div', { class: 'row' }, submit),
  );
  form.addEventListener('submit', ctx.guard(async () => {
    if (!opens.value || !closes.value) return ctx.say('Pick when voting opens and closes.');
    await ctx.call('org_save_proposal', { p_id: editing, p_title: title.value, p_body: body.value, p_branch: branch.value || null, p_opens_at: new Date(opens.value).toISOString(), p_closes_at: new Date(closes.value).toISOString(), p_status: 'draft' });
    await mountVotes(ctx);
    ctx.say('Saved as a draft. Members cannot see it until you publish it.');
  }));
  $('org-proposal-form').replaceChildren(form);

  $('org-proposals').replaceChildren(...(proposals.length ? proposals : [null]).map((p) => {
    if (!p) return h('p', { class: 'muted' }, 'Nothing has been put to a vote yet.');
    const opened = new Date(p.opens_at).getTime() <= now;
    const closed = new Date(p.closes_at).getTime() <= now;
    const state = p.status === 'draft' ? 'Draft' : p.status === 'withdrawn' ? 'Withdrawn' : closed ? `Closed ${clock(p.closes_at)}` : opened ? `Open until ${clock(p.closes_at)}` : `Opens ${clock(p.opens_at)}`;
    const r = result.get(p.id);
    const actions: Node[] = [];
    if (p.status === 'draft') {
      actions.push(button('Publish', then(p, 'published', 'Published. Members can read it now and vote once it opens.'), 'btn'), button('Change', () => {
        editing = p.id;
        title.value = p.title;
        body.value = p.body;
        branch.value = p.branch_id ?? '';
        opens.value = localValue(new Date(p.opens_at));
        closes.value = localValue(new Date(p.closes_at));
        submit.textContent = 'Save the changes';
        ($('org-proposal-form').parentElement as HTMLDetailsElement).open = true;
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }));
    } else if (p.status === 'published' && !opened) actions.push(button('Back to a draft', then(p, 'draft', 'Back to a draft. Members can no longer see it.')));
    if (p.status === 'published' && !closed) actions.push(button('Withdraw', then(p, 'withdrawn', 'Withdrawn. It is no longer shown to members.'), 'linklike'));
    if (p.status === 'published') actions.push(h('a', { href: `/decisions/#vote-${p.id}` }, 'See it'));
    return h('section', { class: 'card' },
      h('p', { class: 'kicker' }, `${state} · ${p.branch_id ? (ctx.branches.find((b) => b.id === p.branch_id)?.name ?? 'Branch') + ' branch' : 'All of Rally'}`),
      h('h3', {}, p.title),
      h('p', {}, p.status === 'draft' ? `${n(p.eligible)} members could vote.` : `${n(p.voted)} of ${n(p.eligible)} members ${closed ? 'voted' : 'have voted so far'}.`,
        r ? ` ${r.passed ? 'Passed' : 'Not passed'}: ${n(r.votes_yes)} yes, ${n(r.votes_no)} no, ${n(r.votes_abstain)} abstained.` : ''),
      h('div', { class: 'org-form' }, h('div', { class: 'row' }, ...actions)),
    );
  }));
}

// ---- Campaign actions -------------------------------------------------------------
export interface CampaignActions { campaign_id: string; actions: string[]; letter: string | null; company_email: string | null; taken: Record<string, number> }
const ACTIONS: Record<string, [label: string, done: string]> = {
  mp: ['Email your MP', 'emailed their MP'],
  water: ['Complain to the water company', 'complained to their water company'],
  train: ['Complain to the train company', 'complained to their train company'],
};

/** For one campaign card: how many took each action, and the form to choose what the campaign offers. */
export function campaignActionsBox(ctx: OrgContext, campaignId: string, a: CampaignActions | undefined, reload: () => Promise<void>): Node[] {
  const on = new Set(a?.actions ?? []);
  const ticks = Object.entries(ACTIONS).map(([id, [label]]) => {
    const tick = input({ type: 'checkbox', value: id });
    tick.checked = on.has(id);
    return h('label', { class: 'tick-line' }, tick, ` ${label}`);
  });
  const letter = h('textarea', { 'aria-label': 'What the letter says', maxlength: '2000', placeholder: 'What the letter should say, in two or three sentences, as one person writing ("I want…"). Leave empty to use the campaign\'s own summary.' }, a?.letter ?? '') as HTMLTextAreaElement;
  const email = input({ type: 'email', 'aria-label': 'Where company complaints go', placeholder: 'The company\'s complaints email address, if you know it', value: a?.company_email ?? '' });
  const form = h('div', { class: 'org-form' },
    h('p', { class: 'source' }, 'Signed-in people get a letter drafted from their own area and the open data, and send it from their own email. Rally never sees the letter. The MP\'s address is found automatically.'),
    ...ticks, letter, email,
    h('div', { class: 'row' }, button('Save actions', ctx.guard(async () => {
      await ctx.call('org_set_campaign_actions', { p_id: campaignId, p_actions: ticks.map((t) => t.querySelector('input')!).filter((t) => t.checked).map((t) => t.value), p_letter: letter.value, p_company_email: email.value });
      await reload();
      ctx.say('Saved. The actions show on the campaign while it is open.');
    }))),
  );
  const counts = Object.entries(ACTIONS).filter(([id]) => on.has(id) || a?.taken[id]).map(([id, [, done]]) => `${n(a?.taken[id] ?? 0)} ${done}`);
  return [
    ...(counts.length ? [h('p', {}, `${counts.join(', ')}.`)] : []),
    h('details', {}, h('summary', {}, on.size ? 'Change the actions' : 'Add actions: email your MP, complain to the company'), form),
  ];
}

// ---- Call lists -----------------------------------------------------------------
export const OUTCOME_NAMES: Record<string, string> = { reached: 'Spoke to them', no_answer: 'No answer', will_come: 'Will come', call_back: 'Wants a call back', not_interested: 'Not interested', wrong_number: 'Wrong number' };
const STAGES: Record<string, string> = { contact: 'Contact', supporter: 'Supporter', member: 'Member', active: 'Active member', organiser: 'Organiser' };
/** The page's filter as the database functions want it. */
const filterArgs = (ctx: OrgContext) => {
  const f = ctx.getFilters();
  return { p_branch: f.branch || null, p_status: f.status || null, p_stage: f.stage || null, p_council: f.council || null, p_campaign: f.campaign || null, p_search: f.search || null, p_tag: f.tag || null };
};

/** Under "Make a call list": how many of the people in the filter can be phoned. */
export async function refreshCallPreview(ctx: OrgContext) {
  const box = $('org-call-make');
  if (!box || !($('call-make') as HTMLDetailsElement).open) return;
  const p = await ctx.call<{ can_call: number; cannot: number }>('org_call_preview', filterArgs(ctx));
  const name = input({ placeholder: 'Name the list, e.g. Stockport members, January', maxlength: '80', 'aria-label': 'Name the call list' });
  box.replaceChildren(h('div', { class: 'org-form' },
    h('p', { class: 'muted' }, `${ctx.audience()}: ${n(p.can_call)} can be phoned. ${n(p.cannot)} are left out: no number, asked not to be phoned, or a wrong number.`),
    name,
    h('div', { class: 'row' }, button('Make the call list', ctx.guard(async () => {
      if (name.value.trim().length < 2) return ctx.say('Give the list a name first.');
      const r = await ctx.call<{ id: number; added: number }>('org_make_call_list', { p_name: name.value, p_audience: ctx.audience(), ...filterArgs(ctx) });
      ($('call-make') as HTMLDetailsElement).open = false;
      await mountCallLists(ctx);
      await showCall(ctx, r.id);
      ctx.say(`Call list made with ${n(r.added)} people.`);
    }), 'btn')),
  ));
}

export async function mountCallLists(ctx: OrgContext) {
  const lists = await ctx.call<{ id: number; name: string; audience: string; created_at: string; people: number; called: number }[]>('org_call_lists');
  $('org-call-lists').replaceChildren(...(lists.length ? lists : [null]).map((l) => {
    if (!l) return h('li', { class: 'muted' }, 'No call lists yet. Filter the people above, then press "Make a call list from this list".');
    return h('li', {}, h('strong', {}, l.name), ` ${n(l.called)} of ${n(l.people)} called `, h('small', { class: 'muted' }, l.audience), ' ',
      button(Number(l.called) ? 'Carry on' : 'Start calling', ctx.guard(() => showCall(ctx, l.id))), ' ',
      button('Delete', ctx.guard(async () => {
        await ctx.call('org_delete_call_list', { p_id: l.id });
        $('org-call').replaceChildren();
        await mountCallLists(ctx);
      }), 'linklike'));
  }));
}

interface NextCall {
  list: { id: number; name: string }; left: number; people: number;
  person: { id: string; name: string | null; phone: string; ward: string | null; council_code: string | null; status: string; stage: string } | null;
  calls: { at: string; outcome: string; note: string | null; by: string }[]; notes: { at: string; text: string }[];
}

/** One person at a time: their number, what is known, and a button for each outcome. */
async function showCall(ctx: OrgContext, listId: number) {
  const d = await ctx.call<NextCall>('org_call_next', { p_list: listId });
  const close = button('Stop for now', () => $('org-call').replaceChildren(), 'linklike');
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  if (!d.person) {
    $('org-call').replaceChildren(h('section', { class: 'card org-person' }, h('p', { class: 'kicker' }, d.list.name), h('h3', {}, 'That is everyone'), h('p', {}, 'Nobody is left to ring in this list.'), close));
    return void (await mountCallLists(ctx));
  }
  const p = d.person;
  const note = h('textarea', { placeholder: 'Anything worth remembering (optional). The person can ask to see this.', maxlength: '500', 'aria-label': 'Note about the call' }) as HTMLTextAreaElement;
  const log = (outcome: string) => ctx.guard(async () => {
    await ctx.call('org_log_call', { p_list: listId, p_person: p.id, p_outcome: outcome, p_note: note.value });
    await showCall(ctx, listId);
    await ctx.reload();
  });
  const where = [p.ward, p.council_code ? (ctx.councilNames[p.council_code] ?? null) : null].filter(Boolean).join(', ');
  $('org-call').replaceChildren(h('section', { class: 'card org-person call-card' },
    h('p', { class: 'kicker' }, `${d.list.name} · ${n(d.left)} left of ${n(d.people)}`),
    h('h3', {}, p.name ?? 'No name yet'),
    h('p', {}, `${STAGES[p.stage] ?? p.stage}${where ? ` · ${where}` : ''}`),
    h('a', { class: 'btn call-number', href: `tel:${p.phone.replace(/[^0-9+]/g, '')}` }, `Ring ${p.phone}`),
    ...(d.calls.length ? [h('h4', {}, 'Earlier calls'), h('ul', { class: 'plain' }, ...d.calls.slice(0, 4).map((k) => h('li', {}, `${OUTCOME_NAMES[k.outcome] ?? k.outcome}${k.note ? `: ${k.note}` : ''}`, h('small', {}, `${k.by}, ${day(k.at)}`))))] : []),
    ...(d.notes.length ? [h('h4', {}, 'Latest notes'), h('ul', { class: 'plain' }, ...d.notes.map((x) => h('li', {}, x.text, h('small', {}, day(x.at)))))] : []),
    h('h4', {}, 'What happened?'),
    h('div', { class: 'org-form' }, note),
    h('div', { class: 'call-outcomes' }, ...Object.entries(OUTCOME_NAMES).map(([id, label]) => button(label, log(id), id === 'reached' || id === 'will_come' ? 'btn' : 'btn secondary'))),
    h('p', { class: 'source' }, '"Not interested" and "Wrong number" take the person off future call lists. "Wants a call back" adds a follow-up for you in two days.'),
    close,
  ));
  $('org-call').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---- Recruit a neighbour ----------------------------------------------------------
/** On a person's page: who invited them and who they brought in. */
export function recruitLines(ctx: OrgContext, d: { recruited_by: { id?: string; name: string } | null; recruits: { id: string; name: string; joined_at: string }[]; recruits_count: number }): Node[] {
  const person = (x: { id?: string; name: string }) => (x.id ? button(x.name, ctx.guard(() => ctx.showPerson(x.id!)), 'linklike') : x.name);
  const out: Node[] = [];
  if (d.recruited_by) out.push(h('p', {}, h('strong', {}, 'Invited by: '), person(d.recruited_by)));
  if (Number(d.recruits_count)) {
    const hidden = Number(d.recruits_count) - d.recruits.length;
    const names = d.recruits.flatMap((r, i) => [i ? ', ' : '', person(r)]);
    out.push(h('p', {}, h('strong', {}, `Brought in ${n(d.recruits_count)}: `), ...names, hidden > 0 ? `${d.recruits.length ? ', and ' : ''}${n(hidden)} you cannot see (another branch)` : ''));
  }
  return out.length ? [h('h4', {}, 'Recruiting'), ...out] : [];
}

export async function mountMore(ctx: OrgContext) {
  $('f-tag').append(h('option', { value: 'recruited' }, 'Has recruited someone'));
  await mountVotes(ctx);
  await mountCallLists(ctx);
  $('call-make').addEventListener('toggle', ctx.guard(() => refreshCallPreview(ctx)));
}
