/**
 * The campaign's runs (doc 198 §18): the zone, the scan, the sort, the
 * preparation. Each rule of the book is held here against a run that would
 * break it: an opposed company never reaches the model nor the book, a score
 * is never invented, a stop is a stop.
 */
import { describe, expect, it, vi } from 'vitest';
import { FR_PACK } from '../countries/fr';
import { RegistryError, type CompanyHit, type CountryPack, type SearchPage } from '../countries/types';
import {
  defaultPicks, orderCandidates, PREPARE_CAP, regionsZone, runPrepare, runRank, runScan, SCAN_PAGE_CAP, scanEnd, zoneBounds, zoneCriteria, zoneReady,
  type Candidate, type PrepareEvent, type RankEvent, type ScanEvent, type Zone,
} from './campaign';
import type { IcpCriteria } from './icp';
import { fromHit } from './prospect';
import { parseCallScript } from './qualify';
import { STARTER_PIPELINES } from './pipeline';
import type { Prospect } from './types';

const base: IcpCriteria = { sectorCodes: ['62.01Z'], sizeBands: ['10-49'], regionCodes: ['75'], companyCategories: ['sme'], legalFormIds: ['sas'], labelIds: ['rge'], turnoverMin: 1000 };
const lyon: Zone = { kind: 'near', place: { label: 'Lyon', point: { lat: 45.76, lon: 4.84 } }, radiusKm: 10 };
const hit = (n: number, over: Partial<CompanyHit> = {}): CompanyHit => ({ country: 'FR', registryId: String(n).padStart(9, '0'), name: `CO ${n}`, officers: [], geo: { lat: 45 + n / 100, lon: 4 }, ...over });
const pageOf = (hits: CompanyHit[], totalPages = 5): SearchPage => ({ hits, page: 1, totalPages, totalResults: totalPages * 25, totalIsFloor: false, reachableResults: totalPages * 25 });
const noSleep = async () => {};
const cand = (n: number, over: Partial<Candidate> = {}): Candidate => ({ id: `fr-${String(n).padStart(9, '0')}`, hit: hit(n), status: 'open', ...over });

function packWith(search: CountryPack['search'], near?: NonNullable<CountryPack['near']>['search']): CountryPack {
  return { ...FR_PACK, search, ...(near ? { near: { ...FR_PACK.near!, search: near } } : {}) };
}

describe('the zone', () => {
  it('the person\'s zone replaces a region the model read in the description', () => {
    expect(zoneCriteria(base, { kind: 'country' }).regionCodes).toEqual([]);
    expect(zoneCriteria(base, regionsZone(['84'], FR_PACK)).regionCodes).toContain('69');
    expect(zoneCriteria(base, regionsZone(['84'], FR_PACK)).regionCodes).not.toContain('75');
  });

  it('around a point, what the registry cannot apply is left out of the criteria', () => {
    const c = zoneCriteria(base, lyon);
    expect(c).toEqual({ sectorCodes: ['62.01Z'], sizeBands: ['10-49'], regionCodes: [], companyCategories: ['sme'], legalFormIds: [], labelIds: [] });
  });

  it('a zone is ready only when it can run', () => {
    expect(zoneReady(undefined, FR_PACK)).toBe(false);
    expect(zoneReady({ kind: 'regions', areaCodes: [], regionCodes: [] }, FR_PACK)).toBe(false);
    expect(zoneReady({ ...lyon, radiusKm: 80 } as Zone, FR_PACK)).toBe(false);
    expect(zoneReady(lyon, FR_PACK)).toBe(true);
    expect(zoneReady(lyon, { ...FR_PACK, near: undefined })).toBe(false);
  });

  it('frames the circle around a place, and the outlines of the regions chosen', () => {
    const circle = zoneBounds(lyon, FR_PACK)!;
    expect(circle.south).toBeLessThan(45.76);
    expect(circle.north).toBeGreaterThan(45.76);
    const brittany = zoneBounds(regionsZone(['53'], FR_PACK), FR_PACK)!;
    expect(brittany.west).toBeLessThan(-4);
    expect(brittany.east).toBeLessThan(0);
    expect(zoneBounds({ kind: 'country' }, FR_PACK)!.east).toBeGreaterThan(7);
  });
});

describe('the scan', () => {
  const run = async (o: { zone: Zone; max: number }, pack: CountryPack, inBook: (id: string) => boolean = () => false, signal = new AbortController().signal) => {
    const events: ScanEvent[] = [];
    await runScan({ criteria: base, zone: o.zone, maxCompanies: o.max }, { pack, inBook, sleep: noSleep }, signal, (e) => events.push(e));
    return events;
  };

  it('reads pages until enough companies are placed, each page as it lands', async () => {
    const search = vi.fn(async (c: { page: number }) => pageOf([hit(c.page * 10), hit(c.page * 10 + 1)]));
    const events = await run({ zone: { kind: 'country' }, max: 5 }, packWith(search));
    const pages = events.filter((e) => e.kind === 'page');
    expect(pages.map((p) => p.kind === 'page' && p.found.length)).toEqual([2, 2, 1]);
    expect(search).toHaveBeenCalledTimes(3);
    expect(events.at(-1)).toEqual({ kind: 'done', pages: 3, exhausted: false, capped: false });
  });

  it('says when the page cap ended it short of what was asked, which is not the registry running out', async () => {
    // One company to contact per page: 100 asked can never be reached in the pages allowed.
    const search = vi.fn(async (c: { page: number }) => pageOf([hit(c.page), hit(1000 + c.page, { optedOut: true })], 500));
    const events = await run({ zone: { kind: 'country' }, max: 100 }, packWith(search));
    expect(search).toHaveBeenCalledTimes(SCAN_PAGE_CAP);
    expect(events.at(-1)).toEqual({ kind: 'done', pages: SCAN_PAGE_CAP, exhausted: false, capped: true });
    // The number itself: 40 pages, the measure behind it is in campaign.ts. A larger one is a decision, not a drift.
    expect(SCAN_PAGE_CAP).toBe(40);
  });

  it('the end the screen keeps says « capped » for a scan the page cap ended, and only for that one', () => {
    expect(scanEnd({ kind: 'done', pages: 40, exhausted: false, capped: true })).toEqual({ ended: 'done', capped: true });
    expect(scanEnd({ kind: 'done', pages: 3, exhausted: true, capped: false })).toEqual({ ended: 'done' });
    expect(scanEnd({ kind: 'stopped', pages: 2 })).toEqual({ ended: 'stopped' });
  });

  it('searches around the point when the zone is a radius, with the zone\'s criteria', async () => {
    const search = vi.fn(async () => pageOf([]));
    const near = vi.fn(async () => pageOf([hit(1)], 1));
    const events = await run({ zone: lyon, max: 50 }, packWith(search, near));
    expect(search).not.toHaveBeenCalled();
    expect(near).toHaveBeenCalledWith(expect.objectContaining({ sectorCodes: ['62.01Z'], regionCodes: [] }), { center: lyon.place.point, radiusKm: 10 }, expect.anything());
    expect(events.at(-1)).toEqual({ kind: 'done', pages: 1, exhausted: true, capped: false });
  });

  it('counts what can be contacted: opposed companies met on the way are placed and do not end the scan', async () => {
    const search = vi.fn(async (c: { page: number }) => pageOf([hit(c.page * 10, { optedOut: true }), hit(c.page * 10 + 1, { optedOut: true }), hit(c.page * 10 + 2)]));
    const events = await run({ zone: { kind: 'country' }, max: 2 }, packWith(search));
    const found = events.flatMap((e) => (e.kind === 'page' ? e.found : []));
    expect(search).toHaveBeenCalledTimes(2);
    expect(found.filter((c) => c.status === 'open')).toHaveLength(2);
    expect(found.filter((c) => c.status === 'optedOut')).toHaveLength(4);
  });

  it('marks the opposed and the ones already in the book, and never places a company twice', async () => {
    const search = vi.fn(async () => pageOf([hit(1), hit(2, { optedOut: true }), hit(3), hit(1)], 1));
    const events = await run({ zone: { kind: 'country' }, max: 50 }, packWith(search), (id) => id === 'fr-000000003');
    const found = events.flatMap((e) => (e.kind === 'page' ? e.found : []));
    expect(found.map((c) => [c.id, c.status])).toEqual([['fr-000000001', 'open'], ['fr-000000002', 'optedOut'], ['fr-000000003', 'inBook']]);
  });

  it('waits and retries on a rate limit, then goes on', async () => {
    let calls = 0;
    const search = vi.fn(async () => { if (++calls === 1) throw new RegistryError('RATE_LIMITED'); return pageOf([hit(1)], 1); });
    const events = await run({ zone: { kind: 'country' }, max: 10 }, packWith(search));
    expect(events.map((e) => e.kind)).toEqual(['wait', 'page', 'done']);
  });

  it('any other registry error ends the scan with what it has', async () => {
    let calls = 0;
    const search = vi.fn(async () => { if (++calls === 2) throw new RegistryError('NETWORK'); return pageOf([hit(calls)]); });
    const events = await run({ zone: { kind: 'country' }, max: 100 }, packWith(search));
    expect(events.map((e) => e.kind)).toEqual(['page', 'error', 'done']);
    expect(events[1]).toEqual({ kind: 'error', detail: 'NETWORK' });
  });

  it('a stop ends it between two pages', async () => {
    const ctrl = new AbortController();
    const search = vi.fn(async () => { ctrl.abort(); return pageOf([hit(1)]); });
    const events = await run({ zone: { kind: 'country' }, max: 100 }, packWith(search), () => false, ctrl.signal);
    expect(events.at(-1)?.kind).toBe('stopped');
    expect(search).toHaveBeenCalledTimes(1);
  });
});

describe('the sort', () => {
  const rank = async (list: Candidate[], infer: (prompt: string) => Promise<string>) => {
    const events: RankEvent[] = [];
    await runRank(list, 'Mnemosyne OS', 'French', { pack: FR_PACK, infer }, new AbortController().signal, (e) => events.push(e));
    return events;
  };

  it('never sends an opposed company nor one of the book to the model', async () => {
    const infer = vi.fn(async (_prompt: string) => '{"scores":[{"id":"000000001","score":5,"reason":"ESN"}]}');
    await rank([cand(1), cand(2, { status: 'optedOut', hit: hit(2, { name: 'REFUSES SAS' }) }), cand(3, { status: 'inBook', hit: hit(3, { name: 'KNOWN SAS' }) })], infer);
    expect(infer).toHaveBeenCalledTimes(1);
    expect(infer.mock.calls[0][0]).toContain('CO 1');
    expect(infer.mock.calls[0][0]).not.toContain('REFUSES SAS');
    expect(infer.mock.calls[0][0]).not.toContain('KNOWN SAS');
  });

  it('🚨 a batch the model was stopped in keeps the companies it scored, and says the batch was cut', async () => {
    const infer = vi.fn(async (_prompt: string) => '{"scores":[{"id":"000000001","score":5,"reason":"ESN"},{"id":"000000002","score":2,"reason":"Loin"},{"id":"000000003","sc');
    const events = await rank([cand(1), cand(2), cand(3)], infer);
    expect(events.map((e) => e.kind)).toEqual(['scored', 'error', 'done']);
    const scored = events[0] as Extract<RankEvent, { kind: 'scored' }>;
    expect([...scored.scores.values()].map((s) => s.score)).toEqual([5, 2]);
    expect(events[1]).toMatchObject({ kind: 'error', detail: 'CUT_ANSWER', chunk: 1 });
    expect(events[2]).toEqual({ kind: 'done', scored: 2 });
  });

  it('gives each score to its company, 25 per call, and a failed batch does not stop the next', async () => {
    const list = Array.from({ length: 30 }, (_, i) => cand(i + 1));
    let call = 0;
    const infer = vi.fn(async () => { if (++call === 1) throw new Error('EMPTY_ANSWER'); return '{"scores":[{"id":"000000026","score":4,"reason":"ok"},{"id":"999999999","score":5}]}'; });
    const events = await rank(list, infer);
    expect(events.map((e) => e.kind)).toEqual(['error', 'scored', 'done']);
    const scored = events[1].kind === 'scored' ? events[1] : undefined;
    expect([...scored!.scores.entries()]).toEqual([['fr-000000026', { score: 4, reason: 'ok' }]]);
    expect(scored!.dropped).toBe(1);
  });

  it('orders best first, the unscored in registry order, the book then the opposed last', () => {
    const list = [cand(1), cand(2, { status: 'optedOut' }), cand(3, { score: 3 }), cand(4, { status: 'inBook' }), cand(5, { score: 5 }), cand(6)];
    expect(orderCandidates(list).map((c) => c.id.slice(-1))).toEqual(['5', '3', '1', '6', '4', '2']);
  });

  it('ticks the best scored ones only, never a company the model did not score', () => {
    const list = [cand(1), cand(2, { score: 5 }), cand(3, { score: 4 }), cand(4, { score: 3 }), cand(5, { score: 5, status: 'optedOut' })];
    expect(defaultPicks(list)).toEqual(['fr-000000002', 'fr-000000003']);
    expect(defaultPicks([cand(1), cand(2)])).toEqual([]);
  });
});

describe('the preparation', () => {
  const DRAFT = '{"subject":"Bonjour","body":"Un message."}';
  const SCRIPT = '{"opening":"Bonjour, ici Tony.","points":["Un","Deux"],"objections":[{"objection":"Pas le temps","reply":"Deux minutes."}],"close":"Un créneau jeudi ?"}';

  function bookOf(list: Prospect[]) {
    const store = new Map(list.map((p) => [p.id, p]));
    return {
      store,
      get: (id: string) => store.get(id),
      update: async (id: string, change: (p: Prospect) => Prospect) => { store.set(id, change(store.get(id)!)); },
    };
  }
  const prospect = (n: number, over: Partial<Prospect> = {}): Prospect => ({ ...fromHit(hit(n), STARTER_PIPELINES[1], 'registry.FR'), ...over });
  const prepare = async (ids: string[], book: ReturnType<typeof bookOf>, infer: (prompt: string) => Promise<string>, findSites = false) => {
    const events: PrepareEvent[] = [];
    await runPrepare(ids, { offer: 'Mnemosyne OS', language: 'French', findSites }, { pack: FR_PACK, infer, get: book.get, update: book.update, findSite: async () => undefined }, new AbortController().signal, (e) => events.push(e));
    return events;
  };

  it('writes a message and call notes for each company, the notes carrying the reason it fits', async () => {
    const book = bookOf([prospect(1, { qualification: { score: 5, reason: 'Une ESN de la bonne taille.', at: '2026-11-24T10:00:00Z', offer: 'x' } })]);
    const infer = vi.fn(async (prompt: string) => (prompt.includes('phone call') ? SCRIPT : DRAFT));
    const events = await prepare(['fr-000000001'], book, infer);
    const p = book.store.get('fr-000000001')!;
    expect(p.draft).toMatchObject({ subject: 'Bonjour', body: 'Un message.' });
    expect(p.callScript).toMatchObject({ opening: 'Bonjour, ici Tony.', points: ['Un', 'Deux'], close: 'Un créneau jeudi ?' });
    expect(infer.mock.calls[1][0]).toContain('Une ESN de la bonne taille.');
    expect(events.at(-1)).toEqual({ kind: 'done', drafts: 1, scripts: 1, sites: 0 });
  });

  it('keeps a message the person already has, and writes nothing for a company that said no', async () => {
    const mine = { subject: 'Le mien', body: 'Écrit à la main.', at: '2026-11-20T10:00:00Z' };
    const book = bookOf([prospect(1, { draft: mine }), prospect(2, { lifecycle: 'doNotContact' })]);
    const infer = vi.fn(async (_prompt: string) => SCRIPT);
    await prepare(['fr-000000001', 'fr-000000002'], book, infer);
    expect(book.store.get('fr-000000001')!.draft).toEqual(mine);
    expect(infer).toHaveBeenCalledTimes(1);
    expect(book.store.get('fr-000000002')!.callScript).toBeUndefined();
  });

  it('one company failing is reported and the next one is still written', async () => {
    const book = bookOf([prospect(1), prospect(2)]);
    let call = 0;
    const infer = vi.fn(async (prompt: string) => { if (++call <= 2) return 'not json'; return prompt.includes('phone call') ? SCRIPT : DRAFT; });
    const events = await prepare(['fr-000000001', 'fr-000000002'], book, infer);
    expect(events.filter((e) => e.kind === 'error').map((e) => e.kind === 'error' && [e.id, e.step])).toEqual([['fr-000000001', 'draft'], ['fr-000000001', 'script']]);
    expect(book.store.get('fr-000000002')!.draft).toBeDefined();
  });

  it('a company that said no is left alone from the first step: its site is not even looked for', async () => {
    const book = bookOf([prospect(1, { lifecycle: 'doNotContact' }), prospect(2)]);
    const findSite = vi.fn(async () => undefined);
    const infer = vi.fn(async (prompt: string) => (prompt.includes('phone call') ? SCRIPT : DRAFT));
    await runPrepare(['fr-000000001', 'fr-000000002'], { offer: 'Mnemosyne OS', language: 'French', findSites: true },
      { pack: FR_PACK, infer, get: book.get, update: book.update, findSite }, new AbortController().signal, () => {});
    expect(findSite).toHaveBeenCalledTimes(1);
    expect(findSite.mock.calls[0]![0]).toMatchObject({ registryId: '000000002' });
  });

  it('a company that says no WHILE its site is read gets no message: the record is read again before each model call', async () => {
    const book = bookOf([prospect(1)]);
    const findSite = vi.fn(async () => { book.store.set('fr-000000001', { ...book.store.get('fr-000000001')!, lifecycle: 'doNotContact' }); return undefined; });
    const infer = vi.fn(async (_prompt: string) => DRAFT);
    await runPrepare(['fr-000000001'], { offer: 'Mnemosyne OS', language: 'French', findSites: true },
      { pack: FR_PACK, infer, get: book.get, update: book.update, findSite }, new AbortController().signal, () => {});
    expect(infer).not.toHaveBeenCalled();
    expect(book.store.get('fr-000000001')!.draft).toBeUndefined();
  });

  it('a message the person writes WHILE the model answers is kept: the model\'s one is dropped at write time', async () => {
    const mine = { subject: 'Le mien', body: 'Écrit pendant que le modèle répondait.', at: '2026-11-24T10:00:00Z' };
    const book = bookOf([prospect(1)]);
    const infer = vi.fn(async (prompt: string) => {
      if (prompt.includes('phone call')) return SCRIPT;
      book.store.set('fr-000000001', { ...book.store.get('fr-000000001')!, draft: mine });
      return DRAFT;
    });
    await prepare(['fr-000000001'], book, infer);
    expect(book.store.get('fr-000000001')!.draft).toEqual(mine);
  });

  it('one launch writes for 25 companies at most, whatever list it is handed', async () => {
    const all = Array.from({ length: PREPARE_CAP + 1 }, (_, i) => prospect(i + 1));
    const book = bookOf(all);
    const infer = vi.fn(async (prompt: string) => (prompt.includes('phone call') ? SCRIPT : DRAFT));
    const events = await prepare(all.map((p) => p.id), book, infer);
    expect(PREPARE_CAP).toBe(25);
    expect(events.at(-1)).toEqual({ kind: 'done', drafts: 25, scripts: 25, sites: 0 });
    // The 26th waits for the next click: nothing was asked of the model for it.
    expect(book.store.get(all[25]!.id)!.draft).toBeUndefined();
    expect(infer).toHaveBeenCalledTimes(50);
  });

  it('refuses call notes with no opening, no argument or no closing question', () => {
    expect(() => parseCallScript('{"opening":"Bonjour","points":[],"close":"Jeudi ?"}')).toThrow('BAD_ANSWER');
    expect(() => parseCallScript('{"opening":"","points":["a"],"close":"Jeudi ?"}')).toThrow('BAD_ANSWER');
    expect(parseCallScript(SCRIPT).objections).toEqual([{ objection: 'Pas le temps', reply: 'Deux minutes.' }]);
  });
});
