// Browser side: member accounts. The site stays static; sign-in and the member record live
// in Supabase. If the two public settings are missing, accounts are simply switched off.
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.PUBLIC_SUPABASE_URL as string | undefined;
const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY as string | undefined;

export const accountsOn = Boolean(url && key);
/** Version labels stored with each choice, so we can always show the exact words someone agreed to. */
export const PRIVACY_VERSION = 'draft-2026-12';
export const NEWS_WORDING = 'news-v1: Email me about Rally in my area.';
export const RULES_VERSION = 'draft-2026-12';
export const ALERTS_WORDING = 'alerts-v1: Email me when a place I follow has a spill or a bad month.';
export const PHONE_WORDING = 'phone-v1: A Rally organiser near me may ring this number.';
/** What a person can say they care about most. The same list is checked by the database. */
export const INTERESTS: Record<string, string> = { trains: 'Trains', rivers: 'Rivers and sewage', streets: 'Streets and fly-tipping', housing: 'Housing and rents', health: 'Health', schools: 'Schools', safety: 'Safety', bills: 'Bills' };

let client: SupabaseClient | null = null;
export function accounts(): SupabaseClient {
  if (!accountsOn) throw new Error('Accounts are not switched on');
  return (client ??= createClient(url!, key!, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' } }));
}

export interface MyData {
  person: {
    id: string;
    email: string;
    status: string;
    council_code: string | null;
    ward: string | null;
    constituency: string | null;
    stations: string[];
    privacy_version: string | null;
    joined_at: string;
    name: string | null;
    postcode: string | null; // members only
    phone: string | null;
    member_since: string | null;
    interests: string[];
    /** When they finished, or put away, the first steps. Empty until then. */
    setup_done_at?: string | null;
  };
  follows: { kind: 'station' | 'overflow'; ref: string }[];
  groups: { id: number; name: string; convener: boolean }[];
  stage: Stage;
  signatures: { campaign: string; title: string; at: string }[];
  actions: { campaign: string; title: string; action: 'mp' | 'water' | 'train'; at: string }[];
  votes: { proposal: number; title: string; choice: Choice; at: string }[];
  roles: { role: 'organiser' | 'admin'; branch_id: string | null }[];
  events: { event: number; title: string; starts_at: string; place: string; attended: boolean | null }[];
  notes_about_you: { at: string; text: string }[];
  emails_to_you: { subject: string; at: string; status: string }[];
  branch: { id: string; name: string } | null;
  consents: { channel: string; purpose: string; state: 'in' | 'out'; at: string; wording_version: string }[];
  follows: { kind: string; ref: string }[];
}

export type Choice = 'yes' | 'no' | 'abstain';
/** A vote, in the words we show. */
export const CHOICE_NAMES: Record<Choice, string> = { yes: 'Yes', no: 'No', abstain: 'Abstain' };

export type Stage = 'contact' | 'supporter' | 'member' | 'active' | 'organiser';
/** The pathway, in the words we use with people. */
export const STAGE_NAMES: Record<Stage, string> = { contact: 'Contact', supporter: 'Supporter', member: 'Member', active: 'Active member', organiser: 'Organiser' };

/** A campaign someone chose to sign before they had an account. Signed for them once they are in. */
const TO_SIGN = 'rally.sign';
export const rememberCampaign = (id: string) => localStorage.setItem(TO_SIGN, id);
export async function signRemembered(): Promise<boolean> {
  const id = localStorage.getItem(TO_SIGN);
  if (!id) return false;
  localStorage.removeItem(TO_SIGN);
  const { error } = await accounts().rpc('sign_campaign', { p_campaign: id });
  return !error;
}

export async function signedIn(): Promise<boolean> {
  if (!accountsOn) return false;
  const { data } = await accounts().auth.getSession();
  return Boolean(data.session);
}

/** What someone ticked on the Join form, kept on the device until they have signed in. */
const PENDING = 'rally.join';
export const rememberJoinChoices = (news: boolean) => localStorage.setItem(PENDING, JSON.stringify({ news, privacy: PRIVACY_VERSION }));
/** Returns true when this was the person's first sign-in after filling in the Join form. */
export async function applyJoinChoices(): Promise<boolean> {
  const raw = localStorage.getItem(PENDING);
  if (!raw) return false;
  const { news, privacy } = JSON.parse(raw) as { news: boolean; privacy: string };
  const { error } = await accounts().rpc('complete_join', { p_privacy_version: privacy, p_news: news, p_wording_version: NEWS_WORDING });
  if (!error) localStorage.removeItem(PENDING);
  return !error;
}

/** The code from a member's invite link, kept on the device until the new person has signed in. */
const INVITE = 'rally.invite';
export const rememberInvite = (code: string) => localStorage.setItem(INVITE, code);
export const hasInvite = () => Boolean(localStorage.getItem(INVITE));
/** Links a new person to the member who invited them. Safe to call every time: it only works once, just after joining. */
export async function acceptInvite(): Promise<void> {
  const code = localStorage.getItem(INVITE);
  if (!code) return;
  const { error } = await accounts().rpc('accept_invite', { p_code: code });
  if (!error) localStorage.removeItem(INVITE);
}

export async function myData(): Promise<MyData | null> {
  const { data, error } = await accounts().rpc('my_data');
  if (error) throw new Error(error.message);
  return (data as MyData | null) ?? null;
}

/** The newest email choice wins. */
export const wantsNews = (d: MyData) => d.consents.filter((c) => c.channel === 'email' && c.purpose === 'news').at(-1)?.state === 'in';

/** The first steps, in order. Which are done is worked out from what the person has already saved. */
export const SETUP_STEPS = ['area', 'interests', 'member', 'alerts', 'neighbours'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export const SETUP_NAMES: Record<SetupStep, string> = { area: 'Where you live', interests: 'What you care about', member: 'Become a member', alerts: 'Alerts for your station and river', neighbours: 'Bring a neighbour' };
export const setupDone = (d: MyData): Record<SetupStep, boolean> => ({
  area: Boolean(d.person.council_code),
  interests: d.person.interests.length > 0,
  member: d.person.status === 'member',
  alerts: d.follows.length > 0,
  neighbours: Boolean(d.person.setup_done_at),
});
/** Set when someone finishes the first steps, so the account page can say so once. */
export const JUST_SET_UP = 'rally.setup-done';
