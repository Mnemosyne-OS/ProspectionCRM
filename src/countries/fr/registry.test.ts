import { describe, expect, it } from 'vitest';
import { RegistryError } from '../types';
import { buildUrl, communeToDepartement, searchFr, toHit } from './registry';
import { bandsToTranches, nafToNace4, trancheToBand } from './sectors';

/** Trimmed from a real answer of 2026-11-03 (SNAPDESK, 62.01Z). */
const REAL = {
  siren: '849239587',
  nom_complet: 'SNAPDESK (SNAPDESK)',
  nom_raison_sociale: 'SNAPDESK',
  activite_principale: '62.01Z',
  activite_principale_naf25: '62.10Y',
  tranche_effectif_salarie: '11',
  date_creation: '2019-03-15',
  opposition_diffusion_commerciale: true,
  finances: { '2020': { ca: 1000 }, '2021': { ca: 2036401, resultat_net: 88231 } },
  dirigeants: [
    { siren: '797856275', denomination: 'PELLOUX INVEST', qualite: 'Président de SAS', type_dirigeant: 'personne morale' },
    { nom: 'MARTIN', prenoms: 'Claire', qualite: 'Directeur Général', type_dirigeant: 'personne physique' },
  ],
  siege: {
    // The head office's own activity differs from the company's: the company's wins.
    activite_principale: '68.20B',
    tranche_effectif_salarie: 'NN',
    adresse: '8 BOULEVARD DE STRASBOURG 75010 PARIS',
    code_postal: '75010',
    libelle_commune: 'PARIS',
    departement: '75',
    latitude: '48.8701296506237',
    longitude: '2.35494374973319',
  },
};

function answer(status: number, body: unknown): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
}

describe('toHit', () => {
  it('normalises a real result, the company level winning over the head office', () => {
    const hit = toHit(REAL)!;
    expect(hit).toMatchObject({
      country: 'FR',
      registryId: '849239587',
      name: 'SNAPDESK',
      sector: { scheme: 'NAF', code: '62.01Z', nace4: '62.01' },
      size: { band: '10-49', raw: '11' },
      region: { code: '75', label: 'Paris' },
      postalCode: '75010',
      city: 'PARIS',
      createdOn: '2019-03-15',
      turnover: { year: '2021', amount: 2036401 },
      optedOut: true,
      url: 'https://annuaire-entreprises.data.gouv.fr/entreprise/849239587',
    });
    expect(hit.geo?.lat).toBeCloseTo(48.87, 2);
    // The NAF 2025 code the registry already gives is kept next to NAF rév. 2.
    expect(hit.sector?.next).toEqual({ scheme: 'NAF2025', code: '62.10Y' });
    expect(hit.officers).toEqual([
      { role: 'Président de SAS', name: 'PELLOUX INVEST', kind: 'company' },
      { role: 'Directeur Général', name: 'Claire MARTIN', kind: 'person' },
    ]);
  });

  it('leaves unpublished facts absent, never empty or zero', () => {
    const hit = toHit({ siren: '123456789', nom_complet: 'X', tranche_effectif_salarie: 'NN', siege: {} })!;
    expect(hit).toEqual({
      country: 'FR', registryId: '123456789', name: 'X', officers: [],
      url: 'https://annuaire-entreprises.data.gouv.fr/entreprise/123456789',
    });
    expect('optedOut' in hit).toBe(false);
  });

  it('names the open site that matched the département when the head office is elsewhere', () => {
    const raw = {
      ...REAL,
      matching_etablissements: [
        { etat_administratif: 'F', commune: '69290', adresse: 'CLOSED SITE', libelle_commune: 'SAINT-PRIEST' },
        { etat_administratif: 'A', commune: '69123', adresse: '1 RUE X 69002 LYON', code_postal: '69002', libelle_commune: 'LYON' },
      ],
    };
    expect(toHit(raw, ['69'])?.site).toEqual({
      region: { code: '69', label: 'Rhône' }, address: '1 RUE X 69002 LYON', postalCode: '69002', city: 'LYON',
    });
    // Head office inside the filter: no site, the head office is the answer.
    expect(toHit(raw, ['75'])?.site).toBeUndefined();
    expect(toHit(raw)?.site).toBeUndefined();
  });

  it('reads the département of overseas and Corsican communes', () => {
    expect(communeToDepartement('97411')).toBe('974');
    expect(communeToDepartement('2A004')).toBe('2A');
  });

  it('refuses a result with no valid SIREN or no name', () => {
    expect(toHit({ siren: '12', nom_complet: 'X' })).toBeNull();
    expect(toHit({ siren: '123456789' })).toBeNull();
  });
});

describe('sectors and bands', () => {
  it('maps NAF onto NACE four digits', () => {
    expect(nafToNace4('62.02A')).toBe('62.02');
    expect(nafToNace4('6202A')).toBeUndefined();
  });

  it('maps INSEE bands both ways, NN being no band', () => {
    expect(trancheToBand('NN')).toBeUndefined();
    expect(trancheToBand('31')).toBe('50-249');
    expect(bandsToTranches(['10-49', '50-249'])).toEqual(['11', '12', '21', '22', '31']);
  });
});

describe('buildUrl', () => {
  it('sends sectors, bands and départements as comma lists, active companies only', () => {
    const url = new URL(buildUrl({ sectorCodes: ['62.01Z', '62.02A'], sizeBands: ['10-49'], regionCodes: ['69', '75'], page: 2 }));
    expect(url.searchParams.get('activite_principale')).toBe('62.01Z,62.02A');
    expect(url.searchParams.get('tranche_effectif_salarie')).toBe('11,12');
    expect(url.searchParams.get('departement')).toBe('69,75');
    expect(url.searchParams.get('etat_administratif')).toBe('A');
    expect(url.searchParams.get('per_page')).toBe('25');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.has('q')).toBe(false);
  });
});

describe('searchFr', () => {
  const base = { sectorCodes: ['62.01Z'], sizeBands: [], regionCodes: [], page: 1 };

  it('caps the reachable pages at the 10 000-result limit', async () => {
    const page = await searchFr(base, undefined, answer(200, { results: [REAL], total_results: 23_730 }));
    expect(page.hits).toHaveLength(1);
    expect(page.totalResults).toBe(23_730);
    expect(page.reachableResults).toBe(10_000);
    expect(page.totalPages).toBe(400);
  });

  it('refuses a page past the cap before calling', async () => {
    let called = false;
    const spy = (async () => { called = true; return new Response('{}'); }) as typeof fetch;
    await expect(searchFr({ ...base, page: 401 }, undefined, spy)).rejects.toMatchObject({ code: 'BAD_QUERY' });
    expect(called).toBe(false);
  });

  it('names the errors: 429, 400 with the API words, 500', async () => {
    await expect(searchFr(base, undefined, answer(429, {}))).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(searchFr(base, undefined, answer(400, { erreur: 'per_page entre 1 et 25' })))
      .rejects.toThrow(/BAD_QUERY: per_page entre 1 et 25/);
    await expect(searchFr(base, undefined, answer(500, {}))).rejects.toBeInstanceOf(RegistryError);
    await expect(searchFr(base, undefined, answer(500, {}))).rejects.toMatchObject({ code: 'HTTP_500' });
  });

  it('a network failure is an error, never an empty page', async () => {
    const down = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
    await expect(searchFr(base, undefined, down)).rejects.toMatchObject({ code: 'NETWORK' });
  });
});
