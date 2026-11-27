import { describe, expect, it, vi } from 'vitest';
import { FR_PACK } from '../countries/fr';
import type { CompanyHit, SearchPage } from '../countries/types';
import { autopilotEstimate, runAutopilot, type AutopilotDeps, type AutopilotEvent, type AutopilotOptions } from './autopilot';
import { EMPTY_CRITERIA } from './icp';
import { defaultSettings, findPipeline } from './pipeline';
import { fromHit } from './prospect';
import type { Pipeline, Prospect } from './types';

const hit = (id: string, extra: Partial<CompanyHit> = {}): CompanyHit => ({ country: 'FR', registryId: id, name: `CO ${id}`, officers: [{ role: 'Président', name: 'Jean SECRET' }], ...extra });

const OPTS: AutopilotOptions = {
  criteria: { ...EMPTY_CRITERIA, sectorCodes: ['62.02A'] }, offer: 'Mnemosyne OS', language: 'French',
  pipeline: findPipeline(defaultSettings(), 'partners'), maxPages: 2, minScore: 4, maxAdd: 10, score: true, findSites: true, draft: true,
};

function world(pages: CompanyHit[][], scores: Record<string, number>) {
  const book = new Map<string, Prospect>();
  const prompts: string[] = [];
  const deps: AutopilotDeps = {
    pack: FR_PACK,
    search: vi.fn(async (c) => ({ hits: pages[c.page - 1] ?? [], page: c.page, totalPages: pages.length, totalResults: 0, totalIsFloor: false, reachableResults: 0 } as SearchPage)),
    infer: vi.fn(async (prompt: string) => {
      prompts.push(prompt);
      if (prompt.includes('first e-mail')) return '{"subject":"Bonjour","body":"Une question."}';
      const ids = [...prompt.matchAll(/\[id (\d+)\]/g)].map((m) => m[1]);
      return JSON.stringify({ scores: ids.filter((i) => scores[i] !== undefined).map((i) => ({ id: i, score: scores[i], reason: `r${i}` })) });
    }),
    inBook: (id) => book.has(id),
    add: vi.fn(async (hits: CompanyHit[], pipeline: Pipeline) => hits.map((h) => { const p = fromHit(h, pipeline, 'registry.FR'); book.set(p.id, p); return p.id; })),
    update: vi.fn(async (id, change) => { book.set(id, change(book.get(id)!)); }),
    get: (id) => book.get(id),
    findSite: vi.fn(async (h) => (h.registryId === '222222222' ? { at: 'x', url: 'https://co.fr/', verified: true, pages: [], emails: [], phones: [] } : undefined)),
  };
  return { book, prompts, deps };
}

async function run(opts: AutopilotOptions, deps: AutopilotDeps, signal = new AbortController().signal) {
  const events: AutopilotEvent[] = [];
  await runAutopilot(opts, deps, signal, (e) => events.push(e));
  return events;
}

describe('the autopilot', () => {
  it('searches, scores, adds the best only, finds sites, drafts; opposed never sent nor added', async () => {
    const pages = [[hit('111111111'), hit('222222222'), hit('333333333', { optedOut: true })], [hit('444444444')]];
    const { book, prompts, deps } = world(pages, { '111111111': 3, '222222222': 5, '444444444': 4 });
    const events = await run(OPTS, deps);

    expect([...book.keys()].sort()).toEqual(['fr-222222222', 'fr-444444444']);
    expect(book.get('fr-222222222')!.qualification).toMatchObject({ score: 5, reason: 'r222222222', offer: 'Mnemosyne OS' });
    expect(book.get('fr-222222222')!.website).toBe('https://co.fr/');
    expect(book.get('fr-222222222')!.draft).toMatchObject({ subject: 'Bonjour' });
    expect(book.get('fr-444444444')!.draft).toBeDefined();
    // Nothing about the opposed company, and no officer name, ever left for the model.
    expect(prompts.join('\n')).not.toContain('333333333');
    expect(prompts.join('\n')).not.toContain('SECRET');
    expect(events.at(-1)).toEqual({ kind: 'done', added: 2, sites: 1, drafts: 2 });
  });

  it('never adds on a score that does not exist when the scoring call fails', async () => {
    const { book, deps } = world([[hit('111111111')]], {});
    deps.infer = vi.fn(async () => 'not json');
    const events = await run({ ...OPTS, draft: false }, deps);
    expect(book.size).toBe(0);
    expect(events).toContainEqual(expect.objectContaining({ kind: 'error', step: 'score' }));
  });

  it('🚨 a page the model was stopped in adds the company it scored, never the one the cut landed in, and says the page was cut', async () => {
    const { book, deps } = world([[hit('111111111'), hit('222222222')]], {});
    deps.infer = vi.fn(async () => '{"scores":[{"id":"111111111","score":5,"reason":"fits"},{"id":"222222222","sc');
    const events = await run({ ...OPTS, findSites: false, draft: false }, deps);
    expect([...book.keys()]).toEqual(['fr-111111111']);
    expect(events).toContainEqual(expect.objectContaining({ kind: 'scored', scored: 1 }));
    expect(events).toContainEqual({ kind: 'error', step: 'score', detail: 'CUT_ANSWER' });
  });

  it('a company the model left unscored is not added, and a score without its reason stays out of the record', async () => {
    const { book, deps } = world([[hit('111111111'), hit('222222222'), hit('555555555')]], {});
    deps.infer = vi.fn(async () => '{"scores":[{"id":"111111111","score":5,"reason":"fits"},{"id":"555555555","score":5}]}');
    await run({ ...OPTS, findSites: false, draft: false }, deps);
    expect([...book.keys()].sort()).toEqual(['fr-111111111', 'fr-555555555']);
    expect(book.get('fr-111111111')!.qualification).toMatchObject({ score: 5, reason: 'fits' });
    expect(book.get('fr-555555555')!.qualification).toBeUndefined();
  });

  it('caps the companies added', async () => {
    const many = Array.from({ length: 6 }, (_, i) => hit(String(100000000 + i)));
    const { book, deps } = world([many], Object.fromEntries(many.map((h) => [h.registryId, 5])));
    await run({ ...OPTS, maxAdd: 2, findSites: false, draft: false }, deps);
    expect(book.size).toBe(2);
  });

  it('a company already in the book is left as it is', async () => {
    const { book, deps } = world([[hit('111111111')]], { '111111111': 5 });
    const mine = { ...fromHit(hit('111111111'), OPTS.pipeline, 'registry.FR'), stageId: 'demo' };
    book.set(mine.id, mine);
    await run(OPTS, deps);
    expect(book.get(mine.id)).toBe(mine);
    expect(deps.add).not.toHaveBeenCalled();
  });

  it('stops between two steps when asked', async () => {
    const ctrl = new AbortController();
    const { book, deps } = world([[hit('111111111')], [hit('222222222')]], { '111111111': 5, '222222222': 5 });
    deps.search = vi.fn(async (c) => { if (c.page === 2) ctrl.abort(); return { hits: [hit(c.page === 1 ? '111111111' : '222222222')], page: c.page, totalPages: 2, totalResults: 0, totalIsFloor: false, reachableResults: 0 }; });
    const events = await run(OPTS, deps, ctrl.signal);
    expect(events.at(-1)).toEqual({ kind: 'stopped' });
    expect(book.size).toBe(0);
  });

  it('a stop during a model call ends the run at once, without waiting for the answer', async () => {
    const ctrl = new AbortController();
    const { book, deps } = world([[hit('111111111')]], {});
    deps.infer = vi.fn(() => { setTimeout(() => ctrl.abort(), 0); return new Promise<string>(() => {}); });
    const events = await run(OPTS, deps, ctrl.signal);
    expect(events.at(-1)).toEqual({ kind: 'stopped' });
    expect(book.size).toBe(0);
  });

  it('without scoring, a stop during the search still ends the run before anything is added', async () => {
    const ctrl = new AbortController();
    const { book, deps } = world([[hit('111111111')], [hit('222222222')]], {});
    deps.search = vi.fn(async (c) => { if (c.page === 2) ctrl.abort(); return { hits: [hit(c.page === 1 ? '111111111' : '222222222')], page: c.page, totalPages: 2, totalResults: 0, totalIsFloor: false, reachableResults: 0 }; });
    const events = await run({ ...OPTS, score: false, findSites: false, draft: false }, deps, ctrl.signal);
    expect(events.at(-1)).toEqual({ kind: 'stopped' });
    expect(book.size).toBe(0);
  });

  it('never asks for a page past the registry\'s last one', async () => {
    const { deps } = world([[hit('111111111')]], {});
    await run({ ...OPTS, maxPages: 5, score: false, findSites: false, draft: false }, deps);
    expect(deps.search).toHaveBeenCalledTimes(1);
  });

  it('reads at most 8 registry pages and adds at most 50 companies, whatever is asked', async () => {
    const pages = Array.from({ length: 12 }, (_, p) => Array.from({ length: 10 }, (_, i) => hit(String(100000000 + p * 100 + i))));
    const { book, deps } = world(pages, {});
    await run({ ...OPTS, maxPages: 20, maxAdd: 500, score: false, findSites: false, draft: false }, deps);
    expect(deps.search).toHaveBeenCalledTimes(8);
    expect(book.size).toBe(50);
  });

  it('adds the best scored first when the cap cuts', async () => {
    const { book, deps } = world([[hit('111111111'), hit('222222222')]], { '111111111': 4, '222222222': 5 });
    await run({ ...OPTS, maxAdd: 1, findSites: false, draft: false }, deps);
    expect([...book.keys()]).toEqual(['fr-222222222']);
  });

  it('writes each draft from the record as it is then, its verified site included', async () => {
    const { prompts, deps } = world([[hit('222222222')]], { '222222222': 5 });
    await run(OPTS, deps);
    const draftPrompts = prompts.filter((q) => q.includes('first e-mail'));
    expect(draftPrompts).toHaveLength(1);
    expect(draftPrompts[0]).toContain('https://co.fr/');
  });

  it('asks no draft for a record that already has one or must not be contacted', async () => {
    const { book, prompts, deps } = world([[hit('111111111'), hit('222222222')]], {});
    deps.add = vi.fn(async (hits: CompanyHit[], pipeline: Pipeline) => hits.map((h) => {
      const p = fromHit(h, pipeline, 'registry.FR');
      book.set(p.id, h.registryId === '111111111' ? { ...p, draft: { subject: 's', body: 'b', at: 'x' } } : { ...p, lifecycle: 'doNotContact' });
      return p.id;
    }));
    const events = await run({ ...OPTS, score: false, findSites: false }, deps);
    expect(prompts.filter((q) => q.includes('first e-mail'))).toHaveLength(0);
    expect(events.at(-1)).toEqual({ kind: 'done', added: 2, sites: 0, drafts: 0 });
  });

  it('says its cost before it starts', () => {
    const e = autopilotEstimate(OPTS, FR_PACK);
    expect(e.modelCalls).toBe(2 + 10);
    expect(e.registryCalls).toBe(2);
    expect(e.tokens).toBeGreaterThan(0);
    expect(autopilotEstimate({ ...OPTS, score: false, draft: false }, FR_PACK).modelCalls).toBe(0);
  });
});
