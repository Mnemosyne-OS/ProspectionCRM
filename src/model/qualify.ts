/**
 * What the model is asked about a company, and how its answers are read
 * (doc 198 §14): a score against the person's offer, a page of results sorted
 * by fit, a first message. Pure functions: the host call is injected.
 *
 * What leaves for the model is the registry's public facts only. Officers go
 * as roles, never names; companies that opposed prospecting are never sent.
 */
import type { CompanyHit, CountryPack } from '../countries/types';
import { readModelJson } from './modelJson';

/** The language the model answers in, named for it (the UI's language). */
export function languageName(code: string): string {
  return ({ fr: 'French', en: 'English', es: 'Spanish' } as Record<string, string>)[code] ?? 'English';
}

/** The facts of one company, one per line, absent ones left out. */
export function companyFacts(c: CompanyHit, pack: CountryPack | undefined, website?: string): string {
  const label = c.sector && pack ? pack.sectorLabel(c.sector.code) : undefined;
  const lines = [
    `Name: ${c.name}`,
    c.sector ? `Sector: ${c.sector.code}${label ? ` ${label}` : ''}` : null,
    c.size ? `Staff: ${c.size.band}` : null,
    // The site that made the company match the searched area comes first: on a real
    // Auvergne-Rhône-Alpes search, 12 of 14 head offices were elsewhere (measured).
    c.site ? `Site in the searched area: ${c.site.city ?? c.site.region.label}` : null,
    c.city ? `${c.site ? 'Head office' : 'City'}: ${c.city}` : null,
    c.createdOn ? `Created: ${c.createdOn.slice(0, 4)}` : null,
    c.turnover ? `Turnover ${c.turnover.year}: ${c.turnover.amount} ${pack?.currency ?? ''}`.trim() : null,
    c.officers.length ? `Officer roles: ${[...new Set(c.officers.map((o) => o.role))].slice(0, 5).join(', ')}` : null,
    website ? `Website: ${website}` : null,
  ];
  return lines.filter(Boolean).join('\n');
}

/**
 * One answer that must be whole (a score with its reason, a message, call
 * notes): what the cut took away is a failure, named CUT_ANSWER, never a
 * message marked ready with its end missing.
 */
const incomplete = (cut: boolean): Error => new Error(cut ? 'CUT_ANSWER' : 'BAD_ANSWER');

const score = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && Math.round(n) >= 1 && Math.round(n) <= 5 ? Math.round(n) : null;
};
const words = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

// ── One company ──────────────────────────────────────────────────────────

export function qualifyPrompt(offer: string, facts: string, language: string): string {
  return [
    `You help a person decide which companies to contact. What they sell and to whom, in their words:`,
    `"""${offer.trim()}"""`,
    ``,
    `The company, from its public registry:`,
    facts,
    ``,
    `How well does this company fit as someone to contact for that offer? Judge only from these facts; say when they are too thin.`,
    `Answer with JSON only: {"score": 1-5, "reason": "<two short sentences in ${language}>"}. 5 = fits very well, 1 = does not fit.`,
  ].join('\n');
}

export function parseQualification(answer: string): { score: number; reason: string } {
  const { value: j, cut } = readModelJson(answer);
  const s = score(j.score);
  const reason = words(j.reason, 400);
  if (s === null || !reason) throw incomplete(cut);
  return { score: s, reason };
}

// ── A page of results ────────────────────────────────────────────────────

export interface Ranked {
  score: number;
  reason?: string;
}

export function rankPrompt(offer: string, items: { id: string; facts: string }[], language: string): string {
  return [
    `You help a person decide which companies to contact. What they sell and to whom, in their words:`,
    `"""${offer.trim()}"""`,
    ``,
    `Score each company below from 1 (does not fit) to 5 (fits very well), from these public registry facts only.`,
    `Answer with JSON only: {"scores":[{"id":"<id>","score":1-5,"reason":"<one short sentence in ${language}>"}]}, one entry per company.`,
    ``,
    ...items.flatMap((it) => [`[id ${it.id}]`, it.facts, '']),
  ].join('\n');
}

/**
 * Scores keyed by id, for ids that were asked only; the rest is dropped and
 * counted. A cut answer keeps the companies it scored whole: `cut` says the
 * others were not reached.
 */
export function parseRank(answer: string, askedIds: string[]): { scores: Map<string, Ranked>; dropped: number; cut: boolean } {
  const { value: j, cut } = readModelJson(answer);
  const list = Array.isArray(j.scores) ? j.scores : [];
  const asked = new Set(askedIds);
  const scores = new Map<string, Ranked>();
  let dropped = 0;
  for (const item of list) {
    const o = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const id = typeof o.id === 'string' || typeof o.id === 'number' ? String(o.id).trim() : '';
    const s = score(o.score);
    // The entry the cut landed in is not a wrong answer of the model: it is not counted as one.
    if (cut && item === list[list.length - 1] && s === null) continue;
    if (!asked.has(id) || s === null || scores.has(id)) { dropped++; continue; }
    const reason = words(o.reason, 200);
    scores.set(id, { score: s, ...(reason ? { reason } : {}) });
  }
  return { scores, dropped, cut };
}

// ── A first message ──────────────────────────────────────────────────────

export function draftPrompt(offer: string, facts: string, language: string, contactName?: string, signature?: string): string {
  return [
    `Write a short first e-mail from a person to a company they would like to work with. What the person offers, in their words:`,
    `"""${offer.trim()}"""`,
    ``,
    `The company, from its public registry:`,
    facts,
    contactName ? `Addressed to: ${contactName}` : `Addressed to the company, no person named.`,
    ``,
    `Rules: in ${language}; under 120 words; say once why this company in particular, from the facts only; one clear question at the end; no flattery, no invented facts, no promises of numbers.`,
    `Say in one line at the end how to stop receiving messages.`,
    signature ? `Sign with exactly:\n${signature}` : `Do not sign with a name.`,
    `Answer with JSON only: {"subject":"<subject>","body":"<body with \\n for new lines>"}`,
  ].join('\n');
}

export function parseDraft(answer: string): { subject: string; body: string } {
  const { value: j, cut } = readModelJson(answer);
  const subject = words(j.subject, 200);
  const body = words(j.body, 4000);
  if (!subject || !body) throw incomplete(cut);
  return { subject, body };
}

// ── What to say on the phone (doc 198 §18) ───────────────────────────────

export function callScriptPrompt(offer: string, facts: string, language: string, reason?: string): string {
  return [
    `Write notes for a first phone call from a person to a company they would like to work with. What the person offers, in their words:`,
    `"""${offer.trim()}"""`,
    ``,
    `The company, from its public registry:`,
    facts,
    ...(reason ? [`Why it was judged a good fit: ${reason}`] : []),
    ``,
    `Rules: in ${language}; spoken words, short sentences; from the facts only, no invented facts, no flattery, no promises of numbers.`,
    `"opening": one sentence that says who is calling and why this company. "points": 2 to 4 arguments, one line each. "objections": 2 answers the company may give, each with a short honest reply. "close": one question that proposes a next step.`,
    `Answer with JSON only: {"opening":"...","points":["..."],"objections":[{"objection":"...","reply":"..."}],"close":"..."}`,
  ].join('\n');
}

export function parseCallScript(answer: string): { opening: string; points: string[]; objections: { objection: string; reply: string }[]; close: string } {
  const { value: j, cut } = readModelJson(answer);
  const opening = words(j.opening, 400);
  const close = words(j.close, 300);
  const points = (Array.isArray(j.points) ? j.points : []).map((p) => words(p, 300)).filter((p): p is string => !!p).slice(0, 4);
  if (!opening || !close || !points.length) throw incomplete(cut);
  const objections = (Array.isArray(j.objections) ? j.objections : []).flatMap((o) => {
    const r = o && typeof o === 'object' ? (o as Record<string, unknown>) : {};
    const objection = words(r.objection, 300);
    const reply = words(r.reply, 400);
    return objection && reply ? [{ objection, reply }] : [];
  }).slice(0, 3);
  return { opening, points, objections, close };
}

/** A mailto: link the person's own mail app opens; nothing is sent from here. */
export function mailtoLink(to: string | undefined, subject: string, body: string): string {
  return `mailto:${to ? encodeURIComponent(to) : ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
