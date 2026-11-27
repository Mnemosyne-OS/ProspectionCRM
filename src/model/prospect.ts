/**
 * Building, reading and changing a prospect record (doc 198 §5, §10).
 * Pure functions: the store writes, these never touch a file.
 */
import { SIZE_BANDS, type CompanyHit, type Officer, type Sector, type SizeBand } from '../countries/types';
import {
  ACTIVITY_KINDS, LIFECYCLES, OUTREACH_STATES, PROSPECT_SCHEMA,
  type Activity, type ActivityKind, type CallScript, type FollowUp, type LicenceGiven, type Lifecycle, type Outreach, type OutreachState, type Pipeline,
  type PlacesLookup, type Prospect, type SiteRead,
} from './types';

/** The file id of a registry record: one company = one file, so adding it twice is a no-op. */
export function prospectId(country: string, registryId: string): string {
  return `${country}-${registryId}`.toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

export function newId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}${rand}`;
}

/** Refused before anything is written. */
export class ProspectRefused extends Error {
  constructor(public readonly code: 'OPTED_OUT') {
    super(code);
    this.name = 'ProspectRefused';
  }
}

/**
 * A registry hit becomes a prospect on the first stage of the chosen pipeline.
 *
 * ⛔ A company that opposed the reuse of its data for commercial prospecting
 * (GDPR art. 21 §2; in France art. R.123-320 Code de commerce) is REFUSED: its
 * record is never written, so no file carries data stamped with a basis it
 * refused. The registry says it again on every search; nothing needs storing.
 */
export function fromHit(hit: CompanyHit, pipeline: Pipeline, registryKey: string, now: Date = new Date()): Prospect {
  if (hit.optedOut) throw new ProspectRefused('OPTED_OUT');
  const at = now.toISOString();
  return {
    schema: PROSPECT_SCHEMA,
    id: prospectId(hit.country, hit.registryId),
    company: structuredClone(hit),
    lifecycle: 'prospect',
    pipelineId: pipeline.id,
    stageId: pipeline.stages[0].id,
    tags: [],
    activities: [],
    licences: [],
    provenance: { registry: registryKey, at, ...(hit.url ? { url: hit.url } : {}) },
    legalBasis: 'legitimateInterest',
    createdAt: at,
    updatedAt: at,
  };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

function normSector(raw: unknown): Sector | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  const scheme = str(s.scheme);
  const code = str(s.code);
  if (!scheme || !code) return undefined;
  const nace4 = str(s.nace4);
  const next = s.next as Record<string, unknown> | undefined;
  const nextScheme = next ? str(next.scheme) : undefined;
  const nextCode = next ? str(next.code) : undefined;
  return { scheme, code, ...(nace4 ? { nace4 } : {}), ...(nextScheme && nextCode ? { next: { scheme: nextScheme, code: nextCode } } : {}) };
}

function normOfficers(raw: unknown): Officer[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((o) => {
    if (!o || typeof o !== 'object') return [];
    const r = o as Record<string, unknown>;
    const role = str(r.role);
    if (!role) return [];
    const name = str(r.name);
    const kind = r.kind === 'person' || r.kind === 'company' ? r.kind : undefined;
    return [{ role, ...(name ? { name } : {}), ...(kind ? { kind } : {}) }];
  });
}

function normCompany(raw: unknown): CompanyHit | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const country = str(c.country);
  const registryId = str(c.registryId);
  const name = str(c.name);
  if (!country || !registryId || !name) return null;
  const hit: CompanyHit = { country, registryId, name, officers: normOfficers(c.officers) };
  const sector = normSector(c.sector);
  if (sector) hit.sector = sector;
  const size = c.size as Record<string, unknown> | undefined;
  if (size && SIZE_BANDS.includes(size.band as never) && str(size.raw)) {
    hit.size = { band: size.band as SizeBand, raw: str(size.raw)! };
  }
  const region = c.region as Record<string, unknown> | undefined;
  if (region && str(region.code)) hit.region = { code: str(region.code)!, label: str(region.label) ?? str(region.code)! };
  for (const k of ['address', 'postalCode', 'city', 'url'] as const) {
    const v = str(c[k]);
    if (v) hit[k] = v;
  }
  const geo = c.geo as Record<string, unknown> | undefined;
  if (geo && typeof geo.lat === 'number' && typeof geo.lon === 'number') hit.geo = { lat: geo.lat, lon: geo.lon };
  if (isDay(c.createdOn)) hit.createdOn = c.createdOn;
  const t = c.turnover as Record<string, unknown> | undefined;
  if (t && str(t.year) && typeof t.amount === 'number' && Number.isFinite(t.amount)) hit.turnover = { year: str(t.year)!, amount: t.amount };
  if (c.optedOut === true) hit.optedOut = true;
  const site = c.site as Record<string, unknown> | undefined;
  const siteRegion = site?.region as Record<string, unknown> | undefined;
  if (site && siteRegion && str(siteRegion.code)) {
    hit.site = { region: { code: str(siteRegion.code)!, label: str(siteRegion.label) ?? str(siteRegion.code)! } };
    for (const k of ['address', 'postalCode', 'city'] as const) {
      const v = str(site[k]);
      if (v) hit.site[k] = v;
    }
    const siteGeo = site.geo as Record<string, unknown> | undefined;
    if (siteGeo && typeof siteGeo.lat === 'number' && typeof siteGeo.lon === 'number') hit.site.geo = { lat: siteGeo.lat, lon: siteGeo.lon };
  }
  return hit;
}

function normActivity(raw: unknown): Activity | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  const id = str(a.id);
  const at = str(a.at);
  const text = str(a.text);
  if (!id || !at || !text) return null;
  const kind = ACTIVITY_KINDS.includes(a.kind as ActivityKind) ? (a.kind as ActivityKind) : 'note';
  return { id, at, kind, text };
}

/** A file's JSON → a prospect, or null when it is not one. Unknown values fall back, never invent. */
export function normalizeProspect(raw: unknown): Prospect | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  const company = normCompany(r.company);
  const pipelineId = str(r.pipelineId);
  const stageId = str(r.stageId);
  const createdAt = str(r.createdAt);
  if (!id || !company || !pipelineId || !stageId || !createdAt) return null;
  const prov = (r.provenance && typeof r.provenance === 'object' ? r.provenance : {}) as Record<string, unknown>;
  const p: Prospect = {
    schema: PROSPECT_SCHEMA,
    id,
    company,
    lifecycle: LIFECYCLES.includes(r.lifecycle as Lifecycle) ? (r.lifecycle as Lifecycle) : 'prospect',
    pipelineId,
    stageId,
    tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string' && !!t.trim()) : [],
    activities: (Array.isArray(r.activities) ? r.activities : []).map(normActivity).filter((a): a is Activity => a !== null),
    licences: normLicences(r.licences),
    provenance: { registry: str(prov.registry) ?? 'manual', at: str(prov.at) ?? createdAt, ...(str(prov.url) ? { url: str(prov.url)! } : {}) },
    legalBasis: 'legitimateInterest',
    createdAt,
    updatedAt: str(r.updatedAt) ?? createdAt,
  };
  for (const k of ['website', 'email', 'phone', 'contactName'] as const) {
    const v = str(r[k]);
    if (v) p[k] = v;
  }
  const f = r.followUp as Record<string, unknown> | undefined;
  if (f && isDay(f.date)) {
    p.followUp = { date: f.date, ...(str(f.note) ? { note: str(f.note)! } : {}), ...(f.inAgenda === true ? { inAgenda: true } : {}) };
  }
  const siteRead = normSiteRead(r.siteRead);
  if (siteRead) p.siteRead = siteRead;
  const q = r.qualification as Record<string, unknown> | undefined;
  if (q && typeof q.score === 'number' && Number.isInteger(q.score) && q.score >= 1 && q.score <= 5 && str(q.reason) && str(q.at) && str(q.offer)) {
    p.qualification = { score: q.score, reason: str(q.reason)!, at: str(q.at)!, offer: str(q.offer)! };
  }
  const d = r.draft as Record<string, unknown> | undefined;
  if (d && str(d.subject) && str(d.body) && str(d.at)) p.draft = { subject: str(d.subject)!, body: str(d.body)!, at: str(d.at)! };
  const pl = normPlacesLookup(r.placesLookup);
  if (pl) p.placesLookup = pl;
  const script = normCallScript(r.callScript);
  if (script) p.callScript = script;
  const outreach = normOutreach(r.outreach);
  if (outreach) p.outreach = outreach;
  const cleared = str(r.contactCleared);
  if (cleared && Number.isFinite(Date.parse(cleared))) p.contactCleared = cleared;
  return p;
}

function normCallScript(raw: unknown): CallScript | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  const opening = str(s.opening);
  const close = str(s.close);
  const at = str(s.at);
  const points = (Array.isArray(s.points) ? s.points : []).map(str).filter((x): x is string => !!x);
  if (!opening || !close || !at || !points.length) return undefined;
  const objections = (Array.isArray(s.objections) ? s.objections : []).flatMap((o) => {
    const r = o && typeof o === 'object' ? (o as Record<string, unknown>) : {};
    const objection = str(r.objection);
    const reply = str(r.reply);
    return objection && reply ? [{ objection, reply }] : [];
  });
  return { opening, points, objections, close, at };
}

function normOutreach(raw: unknown): Outreach | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const sentAt = str(o.sentAt);
  if (!sentAt || !OUTREACH_STATES.includes(o.state as OutreachState)) return undefined;
  const out: Outreach = { state: o.state as OutreachState, channel: o.channel === 'call' ? 'call' : 'email', sentAt };
  for (const k of ['to', 'subject', 'repliedAt', 'fromStage', 'autoFollowUp'] as const) {
    const v = str(o[k]);
    if (v) out[k] = v;
  }
  const inbound = o.inbound as Record<string, unknown> | undefined;
  const at = inbound ? str(inbound.at) : undefined;
  if (at) out.inbound = { at, ...(str(inbound!.dismissedAt) ? { dismissedAt: str(inbound!.dismissedAt)! } : {}) };
  if (o.byHost === true) out.byHost = true;
  return out;
}

function normPlacesLookup(raw: unknown): PlacesLookup | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const l = raw as Record<string, unknown>;
  const at = str(l.at);
  const query = str(l.query);
  const location = str(l.location);
  if (!at || !query || !location) return undefined;
  const out: PlacesLookup = { at, query, location };
  const f = l.found as Record<string, unknown> | undefined;
  const title = f ? str(f.title) : undefined;
  if (f && title) {
    const found: NonNullable<PlacesLookup['found']> = { title };
    for (const k of ['website', 'phone', 'address', 'mapsUrl', 'category'] as const) {
      const v = str(f[k]);
      if (v) found[k] = v;
    }
    if (typeof f.rating === 'number' && Number.isFinite(f.rating)) found.rating = f.rating;
    out.found = found;
  }
  return out;
}

function normSiteRead(raw: unknown): SiteRead | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  const at = str(s.at);
  const url = str(s.url);
  if (!at || !url) return undefined;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);
  const read: SiteRead = {
    at,
    url,
    verified: s.verified === true,
    pages: list(s.pages).flatMap((x) => (str(x.url) && str(x.status) ? [{ url: str(x.url)!, status: str(x.status)!, ...(x.truncated === true ? { truncated: true as const } : {}) }] : [])),
    emails: list(s.emails).flatMap((x) => (str(x.value) && str(x.source)
      ? [{ value: str(x.value)!, kind: x.kind === 'personal' ? 'personal' as const : 'generic' as const, source: str(x.source)!, ...(x.otherDomain === true ? { otherDomain: true as const } : {}) }]
      : [])),
    phones: list(s.phones).flatMap((x) => (str(x.value) && str(x.source) ? [{ value: str(x.value)!, source: str(x.source)!, ...(x.legalPage === true ? { legalPage: true as const } : {}) }] : [])),
  };
  if (typeof s.protectedEmails === 'number' && s.protectedEmails > 0) read.protectedEmails = s.protectedEmails;
  if (s.named === 'name' || s.named === 'nameAndCity') read.named = s.named;
  const confirmedAt = str(s.confirmedAt);
  if (confirmedAt) read.confirmedAt = confirmedAt;
  return read;
}

const touch = (p: Prospect, now: Date): Prospect => ({ ...p, updatedAt: now.toISOString() });

/** A site read whose addresses may be used: proven by the registry id, or confirmed by the person. */
export const siteUsable = (p: Prospect): boolean => !!p.siteRead && (p.siteRead.verified || !!p.siteRead.confirmedAt);

/** A site that names the company without proving it, still waiting for the person's word. */
export const probableSite = (p: Prospect): SiteRead | undefined =>
  (p.siteRead && !p.siteRead.verified && !p.siteRead.confirmedAt && p.siteRead.named ? p.siteRead : undefined);

/** The person says « this is their site »: its addresses may be proposed, and it becomes the website when none was typed. */
export function confirmSite(p: Prospect, now: Date = new Date()): Prospect {
  if (!probableSite(p)) return p;
  return touch({ ...p, siteRead: { ...p.siteRead!, confirmedAt: now.toISOString() }, ...(p.website ? {} : { website: p.siteRead!.url }) }, now);
}

/** The person says « not them »: the read goes, with everything it held. */
export function rejectSite(p: Prospect, now: Date = new Date()): Prospect {
  if (!probableSite(p)) return p;
  const next = { ...p };
  delete next.siteRead;
  return touch(next, now);
}

export function moveToStage(p: Prospect, pipeline: Pipeline, stageId: string, now: Date = new Date()): Prospect {
  if (!pipeline.stages.some((s) => s.id === stageId)) return p;
  return touch({ ...p, pipelineId: pipeline.id, stageId }, now);
}

export function setLifecycle(p: Prospect, lifecycle: Lifecycle, now: Date = new Date()): Prospect {
  const next = { ...p, lifecycle };
  // Nobody is reminded to call a company that said no, and its people's addresses read on its site go.
  if (lifecycle === 'doNotContact') {
    delete next.followUp;
    delete next.siteRead;
    delete next.draft;
    delete next.callScript;
    delete next.placesLookup;
  }
  return touch(next, now);
}

export function addActivity(p: Prospect, kind: ActivityKind, text: string, now: Date = new Date()): Prospect {
  const clean = text.trim();
  if (!clean) return p;
  const activity: Activity = { id: newId(), at: now.toISOString(), kind, text: clean };
  return touch({ ...p, activities: [activity, ...p.activities] }, now);
}

export type ContactField = 'website' | 'email' | 'phone' | 'contactName';

/** Set a typed contact fact; an empty value REMOVES the field, it never stores ''. */
export function setContact(p: Prospect, field: ContactField, value: string, now: Date = new Date()): Prospect {
  const next = { ...p };
  const clean = value.trim();
  if (clean) next[field] = clean;
  else delete next[field];
  return touch(next, now);
}

export function setFollowUp(p: Prospect, followUp: FollowUp | undefined, now: Date = new Date()): Prospect {
  const next = { ...p };
  if (followUp) next.followUp = followUp;
  else delete next.followUp;
  return touch(next, now);
}

// ── Licence codes given (doc 198 §15) ─────────────────────────────────────

/** A code as pasted: one token, no spaces, 4 to 200 characters. */
const LICENCE_RE = /^\S{4,200}$/;

export function normLicences(raw: unknown): LicenceGiven[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x) => {
    if (!x || typeof x !== 'object') return [];
    const l = x as Record<string, unknown>;
    const code = str(l.code);
    const at = str(l.at);
    if (!code || !LICENCE_RE.test(code) || !at) return [];
    const note = str(l.note);
    return [{ code, at, ...(note ? { note } : {}) }];
  });
}

/**
 * Codes pasted one per line (or separated by commas/spaces) are recorded;
 * a code already noted on this partner is not noted twice. Returns what was
 * refused so the screen can say it.
 */
export function addLicences(p: Prospect, text: string, note: string, now: Date = new Date()): { next: Prospect; added: number; refused: string[] } {
  const known = new Set(p.licences.map((l) => l.code));
  const refused: string[] = [];
  const fresh: LicenceGiven[] = [];
  for (const token of text.split(/[\s,;]+/).filter(Boolean)) {
    if (!LICENCE_RE.test(token)) { refused.push(token); continue; }
    if (known.has(token)) continue;
    known.add(token);
    fresh.push({ code: token, at: now.toISOString(), ...(note.trim() ? { note: note.trim() } : {}) });
  }
  if (!fresh.length) return { next: p, added: 0, refused };
  return { next: touch({ ...p, licences: [...p.licences, ...fresh] }, now), added: fresh.length, refused };
}

export function removeLicence(p: Prospect, code: string, now: Date = new Date()): Prospect {
  return p.licences.some((l) => l.code === code) ? touch({ ...p, licences: p.licences.filter((l) => l.code !== code) }, now) : p;
}
