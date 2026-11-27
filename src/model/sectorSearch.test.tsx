import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FR_PACK } from '../countries/fr';
import { FR_AREAS, FR_LEGAL_FORM_CODES } from '../countries/fr/options';
import { buildUrl, inArea, searchFr } from '../countries/fr/registry';
import { FR_REGIONS } from '../countries/fr/regions';
import { NAF_RE, sectionOf } from '../countries/fr/sectors';
import { SectorSuggest } from '../components/SectorSuggest';
import { parsePostalCodes, parseThousands } from './searchOptions';
import { defaultSettings, normalizeSettings } from './pipeline';
import { candidatesFor, estimateTokens, parseSuggestion, searchSectors, suggestionPrompt } from './sectorSearch';

describe('the French catalogue', () => {
  it('holds the 732 NAF sub-classes, each shaped and in a section A-U', () => {
    expect(FR_PACK.sectors).toHaveLength(732);
    for (const s of FR_PACK.sectors) {
      expect(s.code).toMatch(NAF_RE);
      expect(s.section).toMatch(/^[A-U]$/);
    }
    expect(new Set(FR_PACK.sectors.map((s) => s.section)).size).toBe(21);
  });

  it('every ready-made group code exists in it', () => {
    const known = new Set(FR_PACK.sectors.map((s) => s.code));
    expect(FR_PACK.sectorGroups.flatMap((g) => g.codes).filter((c) => !known.has(c))).toEqual([]);
  });

  it('maps divisions onto sections at their edges', () => {
    expect([sectionOf('03.22Z'), sectionOf('05.10Z'), sectionOf('33.20D'), sectionOf('62.01Z'), sectionOf('69.10Z'), sectionOf('99.00Z')]).toEqual(['A', 'B', 'C', 'J', 'M', 'U']);
  });

  it('every région expands into known départements', () => {
    const deps = new Set(FR_REGIONS.map((r) => r.code));
    expect(FR_AREAS).toHaveLength(18);
    expect(FR_AREAS.flatMap((a) => a.regionCodes).filter((d) => !deps.has(d))).toEqual([]);
    // Each département belongs to exactly one région.
    expect(new Set(FR_AREAS.flatMap((a) => a.regionCodes)).size).toBe(FR_REGIONS.length);
  });
});

describe('searchSectors', () => {
  it('finds by a few letters, accents and case ignored', () => {
    const r = searchSectors(FR_PACK.sectors, 'ingenierie');
    expect(r.map((s) => s.code)).toContain('71.12B');
  });

  it('a typed code comes first, with or without its dot', () => {
    expect(searchSectors(FR_PACK.sectors, '6201')[0].code).toBe('62.01Z');
    expect(searchSectors(FR_PACK.sectors, '62.0').map((s) => s.code)).toEqual(['62.01Z', '62.02A', '62.02B', '62.03Z', '62.09Z']);
  });

  it('every word must be there, and a section narrows', () => {
    expect(searchSectors(FR_PACK.sectors, 'conseil systemes').map((s) => s.code)).toEqual(['62.02A']);
    expect(searchSectors(FR_PACK.sectors, '', 'U').map((s) => s.code)).toEqual(['99.00Z']);
  });
});

describe('the model suggestion', () => {
  it('narrows the catalogue locally before the call', () => {
    const { lines } = candidatesFor(FR_PACK.sectors, 'cabinets comptables et experts-comptables');
    expect(lines.length).toBeLessThanOrEqual(150);
    expect(lines.map((s) => s.code)).toContain('69.20Z');
    const prompt = suggestionPrompt('cabinets comptables', lines, 'NAF');
    expect(estimateTokens(prompt)).toBeLessThan(3000);
  });

  it('keeps only codes that exist, counts the others', () => {
    const answer = 'Voici : {"codes":[{"code":"69.20Z","why":"comptables"},{"code":"62.02a"},{"code":"99.99X"},"nope"]}';
    expect(parseSuggestion(answer, FR_PACK.sectors)).toEqual({ codes: [{ code: '69.20Z', why: 'comptables' }, { code: '62.02A' }], dropped: 2, cut: false });
    expect(() => parseSuggestion('no json here', FR_PACK.sectors)).toThrow('NOT_JSON');
  });

  it('a suggestion the model was stopped in keeps the codes it wrote whole', () => {
    const answer = '{"codes":[{"code":"69.20Z","why":"comptables"},{"code":"62.02A"},{"code":"70.2';
    expect(parseSuggestion(answer, FR_PACK.sectors)).toMatchObject({ codes: [{ code: '69.20Z', why: 'comptables' }, { code: '62.02A' }], cut: true });
  });

  it('the screen proposes, the person ticks, nothing is applied alone', async () => {
    const infer = vi.fn(async () => '{"codes":[{"code":"69.20Z","why":"experts"},{"code":"00.00Z"}]}');
    const onAdd = vi.fn();
    render(<SectorSuggest pack={FR_PACK} selected={[]} onAdd={onAdd} infer={infer} embedded />);
    fireEvent.click(screen.getByRole('button', { name: 'Describe your target' }));
    fireEvent.change(screen.getByLabelText('Who you want to reach, in your words'), { target: { value: 'accountants' } });
    expect(screen.getByText(/about \d+ tokens/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Suggest sectors' }));
    expect(await screen.findByText(/Activités comptables/)).toBeInTheDocument();
    expect(screen.getByText('1 unknown code left out')).toBeInTheDocument();
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 sector' }));
    expect(onAdd).toHaveBeenCalledWith(['69.20Z']);
    expect(infer).toHaveBeenCalledTimes(1);
  });

  it('outside the shell the model cannot be asked', () => {
    render(<SectorSuggest pack={FR_PACK} selected={[]} onAdd={() => {}} infer={vi.fn()} embedded={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Describe your target' }));
    fireEvent.change(screen.getByLabelText('Who you want to reach, in your words'), { target: { value: 'x' } });
    expect(screen.getByRole('button', { name: 'Suggest sectors' })).toBeDisabled();
  });
});

describe('more options reach the registry', () => {
  it('maps every option onto its API parameter', () => {
    const u = new URL(buildUrl({
      sectorCodes: [], sizeBands: [], regionCodes: [], page: 1,
      legalFormIds: ['sas', 'sole'], companyCategories: ['sme', 'mid'], postalCodes: ['69003', 'nope'],
      turnoverMin: 500_000, turnoverMax: 5_000_000, netIncomeMin: 0, labelIds: ['qualiopi', 'rge'], sortBySize: true,
    }));
    expect(u.searchParams.get('nature_juridique')).toBe([...FR_LEGAL_FORM_CODES.sas, '1000'].join(','));
    expect(u.searchParams.get('categorie_entreprise')).toBe('PME,ETI');
    expect(u.searchParams.get('code_postal')).toBe('69003');
    expect(u.searchParams.get('ca_min')).toBe('500000');
    expect(u.searchParams.get('ca_max')).toBe('5000000');
    // A bound of 0 is a bound, not "no bound".
    expect(u.searchParams.get('resultat_net_min')).toBe('0');
    expect(u.searchParams.get('est_qualiopi')).toBe('true');
    expect(u.searchParams.get('est_rge')).toBe('true');
    expect(u.searchParams.get('sort_by_size')).toBe('true');
  });

  it('options left empty send nothing', () => {
    const u = new URL(buildUrl({ sectorCodes: ['62.01Z'], sizeBands: [], regionCodes: [], page: 1 }));
    expect([...u.searchParams.keys()].sort()).toEqual(['activite_principale', 'etat_administratif', 'page', 'per_page']);
  });

  it('10 000 is a floor, not a count', async () => {
    const f = (n: number) => (async () => new Response(JSON.stringify({ results: [], total_results: n }))) as typeof fetch;
    expect((await searchFr({ sectorCodes: ['62.01Z'], sizeBands: [], regionCodes: [], page: 1 }, undefined, f(10_000))).totalIsFloor).toBe(true);
    expect((await searchFr({ sectorCodes: ['62.01Z'], sizeBands: [], regionCodes: [], page: 1 }, undefined, f(9_999))).totalIsFloor).toBe(false);
  });

  it('a postal code filter counts for "in area" like a département', () => {
    expect(inArea('69', '69003', [], ['69003'])).toBe(true);
    expect(inArea('75', '75001', [], ['69003'])).toBe(false);
    expect(inArea('69', '69007', ['69'], ['69003'])).toBe(false);
    expect(inArea(undefined, undefined, [], [])).toBe(true);
  });

  it('parses what the person types', () => {
    expect(parsePostalCodes('69003, 69007;75001 690')).toEqual({ codes: ['69003', '69007', '75001'], bad: ['690'] });
    expect(parseThousands('')).toBeUndefined();
    expect(parseThousands('0')).toBe(0);
    expect(parseThousands('1,5')).toBe(1500);
  });
});

describe('saved sector groups', () => {
  it('read back, and broken ones left out', () => {
    const groups = [
      { id: 'g1', label: 'Cabinets', country: 'FR', codes: ['69.10Z', '69.20Z', '69.10Z'] },
      { id: 'g2', label: '', country: 'FR', codes: ['69.10Z'] },
      { id: 'g3', label: 'x', country: 'France', codes: ['69.10Z'] },
    ];
    expect(normalizeSettings({ ...defaultSettings(), sectorGroups: groups }).sectorGroups)
      .toEqual([{ id: 'g1', label: 'Cabinets', country: 'FR', codes: ['69.10Z', '69.20Z'] }]);
    expect(normalizeSettings({}).sectorGroups).toEqual([]);
  });
});
