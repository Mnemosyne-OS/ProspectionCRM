/**
 * A campaign (doc 198 §18): from a few answers to companies on a map, sorted,
 * each with a first message and notes for a call.
 *
 *   1. brief   : what is sold, to whom, where (the chat asks, one model call
 *                turns the answers into registry criteria through icp.ts);
 *   2. scan    : registry pages read one after another, each company placed
 *                on the map where the registry says it is;
 *   3. rank    : one model call per 25 companies, against the offer;
 *   4. prepare : for each company kept, its website, a draft and call notes.
 *
 * Pure and injected, like the autopilot: every run is tested without a host.
 * The rules of the book hold here too: a company opposed to prospecting is
 * shown and never sent to the model nor kept; a score is never invented.
 */
import { hitPoint, RegistryError, type CompanyHit, type CountryPack, type GeoPoint, type Place, type SearchCriteria, type SearchPage } from '../countries/types';
import { AutopilotStopped, untilStopped } from './autopilot';
import { boundsOfCircle, boundsOfRings, type Bounds } from './geo';
import type { IcpCriteria } from './icp';
import { prospectId } from './prospect';
import { callScriptPrompt, companyFacts, draftPrompt, parseCallScript, parseDraft, parseRank, rankPrompt } from './qualify';
import { estimateTokens } from './sectorSearch';
import type { Prospect, SiteRead } from './types';

// ── Where ────────────────────────────────────────────────────────────────

/** Where the campaign looks. `regionCodes` are the pack's regions, areas already expanded. */
export type Zone =
  | { kind: 'country' }
  | { kind: 'regions'; areaCodes: string[]; regionCodes: string[] }
  | { kind: 'near'; place: Place; radiusKm: number };

export const RADIUS_CHOICES_KM = [5, 10, 20, 50] as const;

/** The areas the person ticked → a zone, their regions expanded once each. */
export function regionsZone(areaCodes: string[], pack: CountryPack): Zone {
  const regionCodes = [...new Set(areaCodes.flatMap((code) => pack.areas.find((a) => a.code === code)?.regionCodes ?? []))];
  return { kind: 'regions', areaCodes: areaCodes.filter((code) => pack.areas.some((a) => a.code === code)), regionCodes };
}

/** Can this zone run a search at all? */
export function zoneReady(zone: Zone | undefined, pack: CountryPack): zone is Zone {
  if (!zone) return false;
  if (zone.kind === 'regions') return zone.regionCodes.length > 0;
  if (zone.kind === 'near') return !!pack.near && zone.radiusKm > 0 && zone.radiusKm <= pack.near.maxRadiusKm;
  return true;
}

/**
 * What a campaign keeps of the model's criteria: the three lists its chat
 * shows as chips the person can remove. A legal form or a turnover the model
 * added would filter the scan without ever being on screen (found by a test);
 * those stay in the expert tabs, where they have their tiles.
 */
export function shownCriteria(c: IcpCriteria): IcpCriteria {
  return { sectorCodes: c.sectorCodes, sizeBands: c.sizeBands, regionCodes: [], companyCategories: c.companyCategories, legalFormIds: [], labelIds: [] };
}

/**
 * The model's criteria with the person's zone put in. The zone always wins
 * over a region the model read in the description. Around a point the
 * registry applies sectors only, and staff bands and categories are applied
 * on each page: what it cannot apply at all is left out, so the screen never
 * shows a filter that does nothing.
 */
export function zoneCriteria(criteria: IcpCriteria, zone: Zone): IcpCriteria {
  if (zone.kind === 'near') {
    return { sectorCodes: criteria.sectorCodes, sizeBands: criteria.sizeBands, regionCodes: [], companyCategories: criteria.companyCategories, legalFormIds: [], labelIds: [] };
  }
  return { ...criteria, regionCodes: zone.kind === 'regions' ? zone.regionCodes : [] };
}

/** The frame the map shows for a zone: the circle, the regions' outlines, or every outline of the pack. */
export function zoneBounds(zone: Zone, pack: CountryPack): Bounds | null {
  if (zone.kind === 'near') return boundsOfCircle(zone.place.point, zone.radiusKm * 1.25);
  const outlines = pack.outlines ?? {};
  const codes = zone.kind === 'regions' ? zone.regionCodes : Object.keys(outlines);
  return boundsOfRings(codes.flatMap((code) => outlines[code] ?? []));
}

// ── Scan ─────────────────────────────────────────────────────────────────

export type CandidateStatus = 'open' | 'optedOut' | 'inBook';

/** One company of a scan. `score` exists only once the model gave it. */
export interface Candidate {
  id: string;
  hit: CompanyHit;
  status: CandidateStatus;
  point?: GeoPoint;
  score?: number;
  reason?: string;
}

export const SCAN_SIZES = [25, 50, 100, 200] as const;
/**
 * Registry pages one scan may read. Around Lyon a page of 25 results left about
 * 4 companies to contact (the rest opposed, closed or out of size, measured
 * 2026-11-24), so 100 companies need about 25 pages. A scan that ends on this
 * cap says so (`capped`): it never looks like the registry ran out.
 */
export const SCAN_PAGE_CAP = 40;
/** Between two pages, so the registry is never hammered (it allows 7 calls a second). */
const PAGE_PAUSE_MS = 350;
const RATE_LIMIT_WAITS_S = [3, 6, 12];

export interface ScanOptions {
  criteria: IcpCriteria;
  zone: Zone;
  /** Companies that can be contacted to find before stopping; the opposed ones met on the way are placed too. */
  maxCompanies: number;
}

export interface ScanDeps {
  pack: CountryPack;
  inBook(id: string): boolean;
  /** Injected by tests. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export type ScanEvent =
  | { kind: 'page'; page: number; found: Candidate[]; totalResults: number; totalIsFloor: boolean; filteredHere: number }
  | { kind: 'wait'; seconds: number }
  | { kind: 'error'; detail: string }
  | { kind: 'stopped'; pages: number }
  /** `exhausted`: the registry has no more. `capped`: the page cap ended it short of what was asked. */
  | { kind: 'done'; pages: number; exhausted: boolean; capped: boolean };

/**
 * What the screen keeps of the end of a scan. A scan the page cap ended is
 * said as capped, so it is never shown as a registry that ran out.
 */
export function scanEnd(e: Extract<ScanEvent, { kind: 'done' | 'stopped' }>): { ended: 'done' | 'stopped'; capped?: true } {
  return e.kind === 'done' && e.capped ? { ended: e.kind, capped: true } : { ended: e.kind };
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new AutopilotStopped()); return; }
    const onAbort = () => { clearTimeout(timer); reject(new AutopilotStopped()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

const toSearch = (c: IcpCriteria, page: number): SearchCriteria => ({
  sectorCodes: c.sectorCodes, sizeBands: c.sizeBands, regionCodes: c.regionCodes, page,
  ...(c.companyCategories.length ? { companyCategories: c.companyCategories } : {}),
  ...(c.legalFormIds.length ? { legalFormIds: c.legalFormIds } : {}),
  ...(c.labelIds.length ? { labelIds: c.labelIds } : {}),
  ...(c.turnoverMin !== undefined ? { turnoverMin: c.turnoverMin } : {}),
  ...(c.turnoverMax !== undefined ? { turnoverMax: c.turnoverMax } : {}),
});

/**
 * Reads registry pages until `maxCompanies` contactable companies are placed,
 * the registry has no more, or the page cap is reached. Each page is emitted as it lands: the map
 * follows the real reads. A rate limit waits and retries; any other error
 * ends the scan with what it has.
 */
export async function runScan(o: ScanOptions, d: ScanDeps, signal: AbortSignal, emit: (e: ScanEvent) => void): Promise<void> {
  const sleep = d.sleep ?? pause;
  const criteria = zoneCriteria(o.criteria, o.zone);
  const seen = new Set<string>();
  // What is counted is what can be contacted: on a real scan around Lyon, 38 of the first
  // 50 companies opposed prospecting (measured 2026-11-24). Those are placed too, and shown.
  let open = 0;
  let page = 0;
  let exhausted = false;
  try {
    while (open < o.maxCompanies && page < SCAN_PAGE_CAP) {
      if (signal.aborted) throw new AutopilotStopped();
      page++;
      let result: SearchPage | undefined;
      for (let attempt = 0; !result; attempt++) {
        try {
          const zone = o.zone;
          result = zone.kind === 'near' && d.pack.near
            ? await d.pack.near.search(toSearch(criteria, page), { center: zone.place.point, radiusKm: zone.radiusKm }, signal)
            : await d.pack.search(toSearch(criteria, page), signal);
        } catch (err) {
          if (signal.aborted) throw new AutopilotStopped();
          const wait = RATE_LIMIT_WAITS_S[attempt];
          if (err instanceof RegistryError && err.code === 'RATE_LIMITED' && wait !== undefined) {
            emit({ kind: 'wait', seconds: wait });
            await sleep(wait * 1000, signal);
            continue;
          }
          emit({ kind: 'error', detail: err instanceof RegistryError ? err.code : err instanceof Error ? err.message : String(err) });
          emit({ kind: 'done', pages: page - 1, exhausted: false, capped: false });
          return;
        }
      }
      const found: Candidate[] = [];
      for (const hit of result.hits) {
        const id = prospectId(hit.country, hit.registryId);
        if (seen.has(id)) continue;
        const status: CandidateStatus = hit.optedOut ? 'optedOut' : d.inBook(id) ? 'inBook' : 'open';
        if (status === 'open' && open >= o.maxCompanies) continue;
        seen.add(id);
        if (status === 'open') open++;
        const point = hitPoint(hit);
        found.push({ id, hit, status, ...(point ? { point } : {}) });
      }
      emit({ kind: 'page', page, found, totalResults: result.totalResults, totalIsFloor: result.totalIsFloor, filteredHere: result.filteredHere ?? 0 });
      if (page >= result.totalPages) { exhausted = true; break; }
      if (open < o.maxCompanies && page < SCAN_PAGE_CAP) await sleep(PAGE_PAUSE_MS, signal);
    }
    emit({ kind: 'done', pages: page, exhausted, capped: !exhausted && open < o.maxCompanies });
  } catch (err) {
    if (err instanceof AutopilotStopped) { emit({ kind: 'stopped', pages: page }); return; }
    throw err;
  }
}

// ── Rank ─────────────────────────────────────────────────────────────────

const RANK_CHUNK = 25;

export type RankEvent =
  | { kind: 'scored'; scores: Map<string, { score: number; reason?: string }>; dropped: number; chunk: number; chunks: number }
  | { kind: 'error'; detail: string; chunk: number }
  | { kind: 'stopped' }
  | { kind: 'done'; scored: number };

/** Companies the model may see: never an opposed one, never one already in the book. */
export const rankable = (list: Candidate[]): Candidate[] => list.filter((c) => c.status === 'open');

/**
 * What ranking will send, said before the click: the very prompts, measured.
 * (A sample company gave 261 tokens where the real twelve weighed three times that.)
 */
export function rankEstimate(candidates: Candidate[], offer: string, pack: CountryPack, language: string): { calls: number; tokens: number } {
  const list = rankable(candidates);
  let tokens = 0;
  for (let i = 0; i < list.length; i += RANK_CHUNK) {
    tokens += estimateTokens(rankPrompt(offer, list.slice(i, i + RANK_CHUNK).map((c) => ({ id: c.hit.registryId, facts: companyFacts(c.hit, pack) })), language));
  }
  return { calls: Math.ceil(list.length / RANK_CHUNK), tokens };
}

/**
 * Scores the contactable companies against the offer, 25 per model call. Ids
 * sent to the model are registry ids; a failed call is reported and the next
 * chunk still runs.
 */
export async function runRank(
  candidates: Candidate[], offer: string, language: string,
  d: { pack: CountryPack; infer(prompt: string, maxTokens: number): Promise<string> },
  signal: AbortSignal, emit: (e: RankEvent) => void,
): Promise<void> {
  const list = rankable(candidates);
  const chunks = Math.ceil(list.length / RANK_CHUNK);
  let scored = 0;
  try {
    for (let i = 0; i < chunks; i++) {
      if (signal.aborted) throw new AutopilotStopped();
      const part = list.slice(i * RANK_CHUNK, (i + 1) * RANK_CHUNK);
      const items = part.map((c) => ({ id: c.hit.registryId, facts: companyFacts(c.hit, d.pack) }));
      try {
        const { scores, dropped, cut } = parseRank(await untilStopped(d.infer(rankPrompt(offer, items, language), 1800), signal), items.map((x) => x.id));
        const byId = new Map<string, { score: number; reason?: string }>();
        for (const c of part) {
          const r = scores.get(c.hit.registryId);
          if (r) byId.set(c.id, r);
        }
        scored += byId.size;
        emit({ kind: 'scored', scores: byId, dropped, chunk: i + 1, chunks });
        // The model was stopped before the end of the batch: its scored companies are kept, the others stay unscored, and it is said.
        if (cut) emit({ kind: 'error', detail: 'CUT_ANSWER', chunk: i + 1 });
      } catch (err) {
        if (err instanceof AutopilotStopped || signal.aborted) throw new AutopilotStopped();
        emit({ kind: 'error', detail: err instanceof Error ? err.message : String(err), chunk: i + 1 });
      }
    }
    emit({ kind: 'done', scored });
  } catch (err) {
    if (err instanceof AutopilotStopped) { emit({ kind: 'stopped' }); return; }
    throw err;
  }
}

const STATUS_ORDER: Record<CandidateStatus, number> = { open: 0, inBook: 1, optedOut: 2 };

/** Best first: scored ones by score, then the unscored in the registry's order, then the book's, then the opposed. Stable. */
export function orderCandidates(list: Candidate[]): Candidate[] {
  return list
    .map((c, i) => ({ c, i }))
    .sort((a, b) => STATUS_ORDER[a.c.status] - STATUS_ORDER[b.c.status] || (b.c.score ?? 0) - (a.c.score ?? 0) || a.i - b.i)
    .map((x) => x.c);
}

/** The companies ticked by default once ranked: the best scored, never an unscored one. */
export function defaultPicks(list: Candidate[], minScore = 4, max = 10): string[] {
  return orderCandidates(list).filter((c) => c.status === 'open' && c.score !== undefined && c.score >= minScore).slice(0, max).map((c) => c.id);
}

// ── Prepare ──────────────────────────────────────────────────────────────

/** Companies one launch may write for: two model calls each, so a click never starts hundreds. */
export const PREPARE_CAP = 25;

export interface PrepareOptions {
  offer: string;
  signature?: string;
  language: string;
  findSites: boolean;
}

export interface PrepareDeps {
  pack: CountryPack;
  infer(prompt: string, maxTokens: number): Promise<string>;
  get(id: string): Prospect | undefined;
  update(id: string, change: (p: Prospect) => Prospect): Promise<void>;
  findSite(hit: CompanyHit, signal: AbortSignal): Promise<SiteRead | undefined>;
  now?: () => Date;
}

export type PrepareEvent =
  | { kind: 'start'; id: string; step: 'site' | 'draft' | 'script' }
  | { kind: 'site'; id: string; verified: boolean }
  | { kind: 'draft'; id: string }
  | { kind: 'script'; id: string }
  | { kind: 'error'; id: string; step: 'site' | 'draft' | 'script'; detail: string }
  | { kind: 'stopped' }
  | { kind: 'done'; drafts: number; scripts: number; sites: number };

/** What preparing `count` companies may cost at most. */
export function prepareEstimate(count: number, o: PrepareOptions, pack: CountryPack): { calls: number; tokens: number; siteReadsMax: number } {
  const sample: CompanyHit = { country: pack.code, registryId: '000000000', name: 'XXXXXXXXXXXXXXXXXXXX', officers: [{ role: 'Président de SAS' }] };
  const facts = companyFacts(sample, pack);
  const each = estimateTokens(draftPrompt(o.offer, facts, o.language, undefined, o.signature)) + estimateTokens(callScriptPrompt(o.offer, facts, o.language));
  return { calls: count * 2, tokens: count * each, siteReadsMax: o.findSites ? count * 9 * 3 : 0 };
}

/**
 * For each company of the book named here: its website (found and verified by
 * its registry id), a first message, notes for a call. A record that already
 * has one keeps it. One company's failure is reported and the next goes on.
 */
export async function runPrepare(ids: string[], o: PrepareOptions, d: PrepareDeps, signal: AbortSignal, emit: (e: PrepareEvent) => void): Promise<void> {
  const now = d.now ?? (() => new Date());
  const text = (err: unknown) => (err instanceof Error ? err.message : String(err));
  let sites = 0;
  let drafts = 0;
  let scripts = 0;
  try {
    for (const id of ids.slice(0, PREPARE_CAP)) {
      if (signal.aborted) throw new AutopilotStopped();
      const first = d.get(id);
      if (!first || first.lifecycle === 'doNotContact') continue;

      if (o.findSites && !first.siteRead && !first.website) {
        emit({ kind: 'start', id, step: 'site' });
        try {
          const read = await d.findSite(first.company, signal);
          if (read?.verified) {
            sites++;
            await d.update(id, (x) => ({ ...x, siteRead: read, ...(x.website ? {} : { website: read.url }) }));
          } else if (read?.named) {
            // A probable site: kept on the record to be shown, never the website, and nothing on it is used yet.
            await d.update(id, (x) => (x.siteRead || x.website ? x : { ...x, siteRead: read }));
          }
          emit({ kind: 'site', id, verified: !!read?.verified });
        } catch (err) {
          if (signal.aborted) throw new AutopilotStopped();
          emit({ kind: 'error', id, step: 'site', detail: text(err) });
        }
      }

      for (const step of ['draft', 'script'] as const) {
        if (signal.aborted) throw new AutopilotStopped();
        const p = d.get(id);
        if (!p || p.lifecycle === 'doNotContact') break;
        if (step === 'draft' ? p.draft : p.callScript) continue;
        emit({ kind: 'start', id, step });
        const facts = companyFacts(p.company, d.pack, p.website);
        try {
          if (step === 'draft') {
            const draft = parseDraft(await untilStopped(d.infer(draftPrompt(o.offer, facts, o.language, p.contactName, o.signature), 900), signal));
            await d.update(id, (x) => (x.draft ? x : { ...x, draft: { ...draft, at: now().toISOString() } }));
            drafts++;
            emit({ kind: 'draft', id });
          } else {
            const script = parseCallScript(await untilStopped(d.infer(callScriptPrompt(o.offer, facts, o.language, p.qualification?.reason), 900), signal));
            await d.update(id, (x) => (x.callScript ? x : { ...x, callScript: { ...script, at: now().toISOString() } }));
            scripts++;
            emit({ kind: 'script', id });
          }
        } catch (err) {
          if (err instanceof AutopilotStopped || signal.aborted) throw new AutopilotStopped();
          emit({ kind: 'error', id, step, detail: text(err) });
        }
      }
    }
    emit({ kind: 'done', drafts, scripts, sites });
  } catch (err) {
    if (err instanceof AutopilotStopped) { emit({ kind: 'stopped' }); return; }
    throw err;
  }
}
