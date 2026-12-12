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

export async function mountMore(ctx: OrgContext) {
  await mountVotes(ctx);
}
