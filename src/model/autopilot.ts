/**
 * The autopilot (doc 198 §17): from an ICP to companies in the book with a
 * score, a verified site and a draft, in one launch the person starts, watches
 * and can stop between any two steps. Nothing is ever SENT: the drafts wait
 * for the person, who sends them from their own mail.
 *
 * Steps, each optional except the search:
 *   1. search up to `maxPages` registry pages with the ICP's criteria;
 *   2. score each page against the offer (one model call per page);
 *   3. add the companies scored ≥ `minScore`, best first, at most `maxAdd`;
 *   4. find and verify each added company's website (no model, free);
 *   5. draft a first message for each added company (one model call each).
 * Opposed companies are never sent anywhere and never added; companies
 * already in the book are left as they are.
 *
 * Every dependency is injected, so the whole run is tested without a host.
 */
import type { CompanyHit, CountryPack, SearchCriteria, SearchPage } from '../countries/types';
import { prospectId } from './prospect';
import { companyFacts, draftPrompt, parseDraft, parseRank, rankPrompt } from './qualify';
import { estimateTokens } from './sectorSearch';
import type { IcpCriteria } from './icp';
import type { Pipeline, Prospect, SiteRead } from './types';

/** What one launch does: the ICP's criteria, the offer it scores against, and which steps run. */
export interface AutopilotOptions {
  criteria: IcpCriteria;
  offer: string;
  signature?: string;
  language: string;
  pipeline: Pipeline;
  maxPages: number;
  minScore: number;
  maxAdd: number;
  score: boolean;
  findSites: boolean;
  draft: boolean;
}

/** Everything the run touches outside itself, injected so it is tested without a host. */
export interface AutopilotDeps {
  pack: CountryPack;
  search(c: SearchCriteria, signal: AbortSignal): Promise<SearchPage>;
  infer(prompt: string, maxTokens: number): Promise<string>;
  inBook(id: string): boolean;
  /** Adds hits to the book; answers the ids actually written. */
  add(hits: CompanyHit[], pipeline: Pipeline): Promise<string[]>;
  update(id: string, change: (p: Prospect) => Prospect): Promise<void>;
  get(id: string): Prospect | undefined;
  findSite(hit: CompanyHit, signal: AbortSignal): Promise<SiteRead | undefined>;
  now?: () => Date;
}

/** One line of the journal. `error` never ends the run on its own; `stopped` and `done` do. */
export type AutopilotEvent =
  | { kind: 'page'; page: number; hits: number; contactable: number }
  | { kind: 'scored'; page: number; scored: number; dropped: number }
  | { kind: 'added'; count: number }
  | { kind: 'site'; name: string; verified: boolean }
  | { kind: 'draft'; name: string; ok: boolean }
  | { kind: 'error'; step: 'search' | 'score' | 'site' | 'draft' | 'run'; detail: string }
  | { kind: 'stopped' }
  | { kind: 'done'; added: number; sites: number; drafts: number };

/** Registry pages one launch may read: 8 × 25 companies. */
export const PAGE_CAP = 8;
/** Companies one launch may add, whatever the person asks. */
export const ADD_CAP = 50;

/** Raised inside the run on a stop; turned into a `stopped` event, never thrown to the caller. */
export class AutopilotStopped extends Error {
  constructor() {
    super('STOPPED');
    this.name = 'AutopilotStopped';
  }
}

/** What a launch may cost at most, said before it starts. */
export function autopilotEstimate(o: AutopilotOptions, pack: CountryPack): { modelCalls: number; tokens: number; registryCalls: number; siteReadsMax: number } {
  const pages = Math.min(Math.max(1, o.maxPages), PAGE_CAP);
  const add = Math.min(Math.max(0, o.maxAdd), ADD_CAP);
  const sample: CompanyHit = { country: pack.code, registryId: '000000000', name: 'XXXXXXXXXXXXXXXXXXXX', officers: [{ role: 'Président de SAS' }] };
  const rankTokens = o.score ? estimateTokens(rankPrompt(o.offer, Array.from({ length: 25 }, (_, i) => ({ id: String(i), facts: companyFacts(sample, pack) })), o.language)) : 0;
  const draftTokens = o.draft ? estimateTokens(draftPrompt(o.offer, companyFacts(sample, pack), o.language, undefined, o.signature)) : 0;
  return {
    modelCalls: (o.score ? pages : 0) + (o.draft ? add : 0),
    tokens: (o.score ? pages * rankTokens : 0) + (o.draft ? add * draftTokens : 0),
    registryCalls: pages,
    // 9 guessed domains, each home + www retry + one legal page.
    siteReadsMax: o.findSites ? add * 9 * 3 : 0,
  };
}

const toCriteria = (c: IcpCriteria, page: number): SearchCriteria => ({
  sectorCodes: c.sectorCodes, sizeBands: c.sizeBands, regionCodes: c.regionCodes, page,
  ...(c.companyCategories.length ? { companyCategories: c.companyCategories } : {}),
  ...(c.legalFormIds.length ? { legalFormIds: c.legalFormIds } : {}),
  ...(c.labelIds.length ? { labelIds: c.labelIds } : {}),
  ...(c.turnoverMin !== undefined ? { turnoverMin: c.turnoverMin } : {}),
  ...(c.turnoverMax !== undefined ? { turnoverMax: c.turnoverMax } : {}),
});

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * A model call that a stop does not wait for: the host's call itself cannot be
 * cancelled, so its late answer is dropped and the run ends at once.
 */
export function untilStopped<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new AutopilotStopped());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new AutopilotStopped());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e); },
    );
  });
}

/**
 * Runs one launch. A stop is reported as a `stopped` event, never thrown; an
 * error in one step is reported and the run goes on with what it has; a
 * company with no score is never added while scoring is on.
 */
export async function runAutopilot(o: AutopilotOptions, d: AutopilotDeps, signal: AbortSignal, emit: (e: AutopilotEvent) => void): Promise<void> {
  const now = d.now ?? (() => new Date());
  const check = () => { if (signal.aborted) throw new AutopilotStopped(); };
  try {
    // 1-2. Search and score, page after page.
    const candidates: { hit: CompanyHit; score?: number; reason?: string }[] = [];
    const pages = Math.min(Math.max(1, o.maxPages), PAGE_CAP);
    for (let page = 1; page <= pages; page++) {
      check();
      let result: SearchPage;
      try {
        result = await d.search(toCriteria(o.criteria, page), signal);
      } catch (err) {
        if (signal.aborted) throw new AutopilotStopped();
        emit({ kind: 'error', step: 'search', detail: errText(err) });
        break;
      }
      const contactable = result.hits.filter((h) => !h.optedOut && !d.inBook(prospectId(h.country, h.registryId)));
      emit({ kind: 'page', page, hits: result.hits.length, contactable: contactable.length });
      if (o.score && contactable.length) {
        check();
        try {
          const items = contactable.map((h) => ({ id: h.registryId, facts: companyFacts(h, d.pack) }));
          const { scores, dropped, cut } = parseRank(await untilStopped(d.infer(rankPrompt(o.offer, items, o.language), 1800), signal), items.map((i) => i.id));
          emit({ kind: 'scored', page, scored: scores.size, dropped });
          // The model was stopped before the end of the page: what it scored is kept, and the cut is said.
          if (cut) emit({ kind: 'error', step: 'score', detail: 'CUT_ANSWER' });
          for (const h of contactable) {
            const r = scores.get(h.registryId);
            candidates.push({ hit: h, ...(r ? { score: r.score, ...(r.reason ? { reason: r.reason } : {}) } : {}) });
          }
        } catch (err) {
          if (signal.aborted) throw new AutopilotStopped();
          emit({ kind: 'error', step: 'score', detail: errText(err) });
          // Unscored: never added on a score that does not exist.
        }
      } else {
        candidates.push(...contactable.map((hit) => ({ hit })));
      }
      if (page >= result.totalPages) break;
    }

    // 3. Add the best, never an unscored one when scoring is on.
    check();
    const chosen = (o.score
      ? candidates.filter((c) => c.score !== undefined && c.score >= o.minScore).sort((a, b) => b.score! - a.score!)
      : candidates)
      .slice(0, Math.min(Math.max(0, o.maxAdd), ADD_CAP));
    const added = chosen.length ? await d.add(chosen.map((c) => c.hit), o.pipeline) : [];
    emit({ kind: 'added', count: added.length });
    for (const c of chosen) {
      const id = prospectId(c.hit.country, c.hit.registryId);
      // A score travels into the book only with the model's own reason: no invented one.
      if (!added.includes(id) || c.score === undefined || !c.reason) continue;
      const qualification = { score: c.score, reason: c.reason, at: now().toISOString(), offer: o.offer };
      await d.update(id, (x) => (x.qualification ? x : { ...x, qualification }));
    }
    const addedHits = chosen.filter((c) => added.includes(prospectId(c.hit.country, c.hit.registryId))).map((c) => c.hit);

    // 4. Sites, one company after another.
    let sites = 0;
    if (o.findSites) {
      for (const hit of addedHits) {
        check();
        const id = prospectId(hit.country, hit.registryId);
        try {
          const read = await d.findSite(hit, signal);
          if (read?.verified) {
            sites++;
            await d.update(id, (x) => ({ ...x, siteRead: read, ...(x.website ? {} : { website: read.url }) }));
          }
          emit({ kind: 'site', name: hit.name, verified: !!read?.verified });
        } catch (err) {
          if (signal.aborted) throw new AutopilotStopped();
          emit({ kind: 'error', step: 'site', detail: `${hit.name}: ${errText(err)}` });
        }
      }
    }

    // 5. Drafts, from each record as it now is (its verified site included).
    let drafts = 0;
    if (o.draft) {
      for (const hit of addedHits) {
        check();
        const id = prospectId(hit.country, hit.registryId);
        const p = d.get(id);
        if (!p || p.draft || p.lifecycle === 'doNotContact') continue;
        try {
          const draft = parseDraft(await untilStopped(d.infer(draftPrompt(o.offer, companyFacts(p.company, d.pack, p.website), o.language, p.contactName, o.signature), 900), signal));
          await d.update(id, (x) => (x.draft ? x : { ...x, draft: { ...draft, at: now().toISOString() } }));
          drafts++;
          emit({ kind: 'draft', name: hit.name, ok: true });
        } catch (err) {
          if (signal.aborted) throw new AutopilotStopped();
          emit({ kind: 'error', step: 'draft', detail: `${hit.name}: ${errText(err)}` });
        }
      }
    }
    emit({ kind: 'done', added: added.length, sites, drafts });
  } catch (err) {
    if (err instanceof AutopilotStopped) { emit({ kind: 'stopped' }); return; }
    throw err;
  }
}
