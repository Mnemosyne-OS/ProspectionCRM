import { describe, expect, it } from 'vitest';
import { COUNTRY_PACKS } from '../countries';
import { FR_PACK } from '../countries/fr';
import { estimateTokens } from './sectorSearch';
import { defaultSettings, normalizeSettings } from './pipeline';
import { cutNotice, EMPTY_CRITERIA, icpPrompt, isRunnable, normalizeIcp, parseIcp } from './icp';

describe('the ICP prompt', () => {
  it('offers only what the pack knows, and stays small', () => {
    const p = icpPrompt('ESN et intégrateurs de 20 à 200 personnes en Auvergne-Rhône-Alpes', 'Mnemosyne OS', FR_PACK, 'French');
    expect(p).toContain('62.02A');
    // Region and sub-region codes collide (84, 75): each carries its prefix.
    expect(p).toContain('R84 Auvergne-Rhône-Alpes');
    expect(p).toContain('D84 Vaucluse');
    expect(p).toContain('sas, sarl');
    // The whole nomenclature goes (trade words match no label): about 12 000 tokens.
    expect(estimateTokens(p)).toBeLessThan(16000);
  });
});

describe('parseIcp', () => {
  it('keeps only what exists, expands a region into its départements, counts the rest', () => {
    const answer = `Voilà {"sectorCodes":["62.02a","62.01Z","99.99X"],"sizeBands":["10-49","huge"],"companyCategories":["sme"],
      "legalForms":["sas","llc"],"labels":["qualiopi"],"areas":["R84"],"regions":["D75","999"],"turnoverMin":500000,"turnoverMax":100,"why":"Des intégrateurs PME."}`;
    const { criteria, why, dropped } = parseIcp(answer, FR_PACK);
    expect(criteria.sectorCodes).toEqual(['62.02A', '62.01Z']);
    expect(criteria.sizeBands).toEqual(['10-49']);
    expect(criteria.companyCategories).toEqual(['sme']);
    expect(criteria.legalFormIds).toEqual(['sas']);
    expect(criteria.labelIds).toEqual(['qualiopi']);
    expect(criteria.regionCodes).toContain('69');
    expect(criteria.regionCodes).toContain('75');
    expect(criteria.regionCodes).toHaveLength(13);
    expect(criteria.turnoverMin).toBe(500000);
    // A maximum below the minimum is not a range: dropped, never kept.
    expect(criteria.turnoverMax).toBeUndefined();
    expect(why).toBe('Des intégrateurs PME.');
    expect(dropped).toBe(5);
  });

  it('a bare region code is ambiguous and dropped; a sub-region code is read with or without its prefix', () => {
    const { criteria, dropped } = parseIcp('{"areas":["84"],"regions":["D84","2a"]}', FR_PACK);
    expect(criteria.regionCodes).toEqual(['84', '2A']);
    expect(dropped).toBe(1);
  });

  it('a sector code without its dot is the same code', () => {
    expect(parseIcp('{"sectorCodes":["6202A","6201z"]}', FR_PACK).criteria.sectorCodes).toEqual(['62.02A', '62.01Z']);
  });

  it('a turnover of 0 from the model is not said, a numeric string is read, anything else is dropped and counted', () => {
    const zero = parseIcp('{"sectorCodes":["62.02A"],"turnoverMin":0,"turnoverMax":0}', FR_PACK);
    expect(zero.criteria.turnoverMin).toBeUndefined();
    expect(zero.criteria.turnoverMax).toBeUndefined();
    expect(zero.dropped).toBe(0);
    expect(isRunnable(parseIcp('{"turnoverMin":0}', FR_PACK).criteria)).toBe(false);
    const odd = parseIcp('{"turnoverMin":"1000000","turnoverMax":"a lot"}', FR_PACK);
    expect(odd.criteria.turnoverMin).toBe(1000000);
    expect(odd.criteria.turnoverMax).toBeUndefined();
    expect(odd.dropped).toBe(1);
    expect(parseIcp('{"turnoverMin":-5}', FR_PACK).dropped).toBe(1);
  });

  it('keeps at most 15 sector codes, best first, and counts the rest', () => {
    const codes = FR_PACK.sectors.slice(0, 20).map((x) => x.code);
    const r = parseIcp(JSON.stringify({ sectorCodes: codes }), FR_PACK);
    expect(r.criteria.sectorCodes).toEqual(codes.slice(0, 15));
    expect(r.dropped).toBe(5);
  });

  it('an answer that is not JSON is refused, never an empty ICP', () => {
    expect(() => parseIcp('no json', FR_PACK)).toThrow('NOT_JSON');
  });

  it('nothing chosen is not runnable', () => {
    expect(isRunnable(EMPTY_CRITERIA)).toBe(false);
    expect(isRunnable({ ...EMPTY_CRITERIA, legalFormIds: ['sas'] })).toBe(true);
  });
});

describe('saved ICPs', () => {
  it('read back from settings, unknown values dropped, broken ones left out', () => {
    const good = { id: 'i1', name: 'Intégrateurs ARA', description: 'ESN', country: 'FR', updatedAt: '2026-11-03T10:00:00Z',
      criteria: { ...EMPTY_CRITERIA, sectorCodes: ['62.02A', 'NOPE'], sizeBands: ['10-49'], turnoverMin: 0 }, why: 'w' };
    const settings = normalizeSettings({ ...defaultSettings(), icps: [good, { id: 'bad id', name: 'x' }, { ...good, id: 'i2', country: 'XX' }] });
    expect(settings.icps).toHaveLength(1);
    expect(settings.icps[0].criteria.sectorCodes).toEqual(['62.02A']);
    expect(settings.icps[0].criteria.turnoverMin).toBe(0);
    expect(normalizeIcp(JSON.parse(JSON.stringify(settings.icps[0])), COUNTRY_PACKS)).toEqual(settings.icps[0]);
  });
});

describe('an analysis the model was stopped in (seen in the app, 2026-11-24: cut at 900 tokens, twice)', () => {
  it('🚨 cut inside the sector list: the complete codes are kept, and what was not read is named', () => {
    const r = parseIcp('{"sectorCodes":["69.20Z","62.01Z","62.02A","70.2', FR_PACK);
    expect(r.criteria.sectorCodes).toEqual(['69.20Z', '62.01Z', '62.02A']);
    expect(r.criteria.sizeBands).toEqual([]);
    expect(r.cut).toEqual({ partial: 'sectorCodes', unread: ['sizeBands', 'companyCategories', 'legalForms', 'labels', 'areas', 'regions', 'turnoverMin', 'turnoverMax', 'why'] });
    // The half code is not counted as a wrong value of the model.
    expect(r.dropped).toBe(0);
  });

  it('cut inside the reasons: every criterion was read, only the reasons are missing', () => {
    const r = parseIcp('{"sectorCodes":["69.20Z"],"sizeBands":["10-49"],"companyCategories":["sme"],"legalForms":[],"labels":[],"areas":[],"regions":[],"turnoverMin":null,"turnoverMax":null,"why":"Des cabinets compt', FR_PACK);
    expect(r.criteria).toMatchObject({ sectorCodes: ['69.20Z'], sizeBands: ['10-49'], companyCategories: ['sme'] });
    expect(r.why).toBeUndefined();
    expect(r.cut).toEqual({ unread: ['why'] });
  });

  it('🚨 a turnover the cut landed in is not read as a smaller amount', () => {
    const r = parseIcp('{"sectorCodes":["69.20Z"],"sizeBands":["10-49"],"companyCategories":[],"legalForms":[],"labels":[],"areas":[],"regions":[],"turnoverMin":50', FR_PACK);
    expect(r.criteria.turnoverMin).toBeUndefined();
    expect(r.cut?.unread).toEqual(['turnoverMin', 'turnoverMax', 'why']);
  });

  it('🚨 a model still listing sectors when it is stopped gives NO criteria: its first fifteen are where it started, not its best', () => {
    // The shape the log points to: 1,523 characters in 900 tokens is about 170 codes.
    const codes = FR_PACK.sectors.slice(0, 170).map((s) => `"${s.code}"`).join(',');
    expect(() => parseIcp(`{"sectorCodes":[${codes},"99.9`, FR_PACK)).toThrow('RUNAWAY_LIST');
    // Sixteen written is already past what was asked.
    const sixteen = FR_PACK.sectors.slice(0, 16).map((s) => `"${s.code}"`).join(',');
    expect(() => parseIcp(`{"sectorCodes":[${sixteen},"99.9`, FR_PACK)).toThrow('RUNAWAY_LIST');
  });

  it('a short list cut early is kept: fifteen codes or fewer were written', () => {
    const fifteen = FR_PACK.sectors.slice(0, 15).map((s) => `"${s.code}"`).join(',');
    const r = parseIcp(`{"sectorCodes":[${fifteen},"99.9`, FR_PACK);
    expect(r.criteria.sectorCodes).toHaveLength(15);
    expect(r.cut?.partial).toBe('sectorCodes');
  });

  it('a WHOLE answer with more than fifteen codes keeps the first fifteen, as before: the model ended its list', () => {
    const codes = FR_PACK.sectors.slice(0, 20).map((s) => `"${s.code}"`).join(',');
    const r = parseIcp(`{"sectorCodes":[${codes}],"sizeBands":["10-49"]}`, FR_PACK);
    expect(r.criteria.sectorCodes).toHaveLength(15);
    expect(r.cut).toBeUndefined();
  });

  it('the list the cut landed in is the last key the MODEL wrote, whatever order it chose', () => {
    const r = parseIcp('{"sizeBands":["10-49"],"sectorCodes":["69.20Z","62.0', FR_PACK);
    expect(r.cut?.partial).toBe('sectorCodes');
    expect(r.criteria.sizeBands).toEqual(['10-49']);
  });

  it('a whole answer is not said cut', () => {
    expect(parseIcp('{"sectorCodes":["69.20Z"],"sizeBands":["10-49"]}', FR_PACK).cut).toBeUndefined();
  });

  it('what the campaign says: sectors when their list may be short, sizes when only they were lost, nothing for the rest', () => {
    expect(cutNotice(undefined)).toBeNull();
    expect(cutNotice({ partial: 'sectorCodes', unread: ['sizeBands', 'companyCategories', 'why'] })).toBe('sectors');
    expect(cutNotice({ unread: ['sectorCodes', 'sizeBands'] })).toBe('sectors');
    expect(cutNotice({ partial: 'sizeBands', unread: ['companyCategories', 'why'] })).toBe('sizes');
    expect(cutNotice({ unread: ['companyCategories', 'legalForms', 'why'] })).toBe('sizes');
    // Legal forms, labels, regions and reasons are not on the campaign's screen: the zone is the person's own choice.
    expect(cutNotice({ partial: 'legalForms', unread: ['labels', 'areas', 'regions', 'why'] })).toBeNull();
    expect(cutNotice({ unread: ['why'] })).toBeNull();
  });
});
