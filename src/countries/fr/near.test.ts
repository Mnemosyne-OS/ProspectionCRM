/**
 * The French registry around a point, and the geocoder (doc 198 §18).
 * Shapes are the ones measured on the live API on 2026-11-24.
 */
import { describe, expect, it, vi } from 'vitest';
import { buildNearUrl, geocodeFr, searchNearFr, toNearHit } from './registry';
import { RegistryError, hitPoint, type SearchCriteria } from '../types';

const criteria = (over: Partial<SearchCriteria> = {}): SearchCriteria => ({ sectorCodes: ['62.01Z'], sizeBands: [], regionCodes: [], page: 1, ...over });
const lyon = { center: { lat: 45.764, lon: 4.8357 }, radiusKm: 5 };

/** A legal unit as /near_point answers it: the head office far away, sites in the circle. */
const unit = (over: Record<string, unknown> = {}) => ({
  siren: '380474494',
  nom_raison_sociale: 'EURO INFORMATION DEVELOPPEMENTS',
  activite_principale: '62.01Z',
  tranche_effectif_salarie: '51',
  categorie_entreprise: 'GE',
  etat_administratif: 'A',
  siege: { departement: '67', libelle_commune: 'STRASBOURG', latitude: '48.600490458', longitude: '7.7573257675' },
  matching_etablissements: [
    { etat_administratif: 'F', commune: '69123', libelle_commune: 'LYON', latitude: '45.75', longitude: '4.85', est_siege: false },
    { etat_administratif: 'A', commune: '69123', libelle_commune: 'LYON', code_postal: '69003', adresse: '1 RUE X 69003 LYON', latitude: '45.765907875', longitude: '4.8357273599', est_siege: false },
  ],
  ...over,
});

describe('searching around a point', () => {
  it('asks the registry for the point, the radius and the sectors only', () => {
    const url = new URL(buildNearUrl(criteria({ sizeBands: ['10-49'], page: 3 }), lyon));
    expect(url.pathname).toBe('/near_point');
    expect(url.searchParams.get('lat')).toBe('45.76400');
    expect(url.searchParams.get('long')).toBe('4.83570');
    expect(url.searchParams.get('radius')).toBe('5');
    expect(url.searchParams.get('activite_principale')).toBe('62.01Z');
    expect(url.searchParams.get('page')).toBe('3');
    // Measured: the staff band is ignored there, so it is not sent as if it filtered.
    expect(url.searchParams.has('tranche_effectif_salarie')).toBe(false);
  });

  it('never asks for more than the registry ceiling', () => {
    expect(new URL(buildNearUrl(criteria(), { ...lyon, radiusKm: 120 })).searchParams.get('radius')).toBe('50');
  });

  it('places a company on its OPEN site in the circle, not on its head office', () => {
    const hit = toNearHit(unit())!;
    expect(hit.city).toBe('STRASBOURG');
    expect(hit.site?.city).toBe('LYON');
    expect(hitPoint(hit)).toEqual({ lat: 45.765907875, lon: 4.8357273599 });
  });

  it('a head office inside the circle is the point itself, with no separate site', () => {
    const hit = toNearHit(unit({ matching_etablissements: [{ etat_administratif: 'A', commune: '69123', latitude: '45.76', longitude: '4.84', est_siege: true }] }))!;
    expect(hit.site).toBeUndefined();
    expect(hitPoint(hit)).toEqual({ lat: 45.76, lon: 4.84 });
  });

  it('drops a company whose only sites in the circle are closed, and a closed company', () => {
    expect(toNearHit(unit({ matching_etablissements: [{ etat_administratif: 'F', commune: '69123', latitude: '45.75', longitude: '4.85' }] }))).toBeNull();
    expect(toNearHit(unit({ etat_administratif: 'C' }))).toBeNull();
  });

  it('applies staff bands and categories on the page, and counts what it left out', async () => {
    const small = unit({ siren: '111111111', tranche_effectif_salarie: '11', categorie_entreprise: 'PME' });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ results: [unit(), small], total_results: 6955 }))) as unknown as typeof fetch;
    const page = await searchNearFr(criteria({ sizeBands: ['10-49'] }), lyon, undefined, fetchImpl);
    expect(page.hits.map((h) => h.registryId)).toEqual(['111111111']);
    expect(page.filteredHere).toBe(1);
    expect(page.totalResults).toBe(6955);

    const byCategory = await searchNearFr(criteria({ companyCategories: ['large'] }), lyon, undefined, fetchImpl);
    expect(byCategory.hits.map((h) => h.registryId)).toEqual(['380474494']);
  });

  it('10 000 results around a point is the registry\'s cap, said as a floor and never as a count', async () => {
    const answer = (total: number) => vi.fn(async () => new Response(JSON.stringify({ results: [unit()], total_results: total }))) as unknown as typeof fetch;
    expect((await searchNearFr(criteria(), lyon, undefined, answer(10_000))).totalIsFloor).toBe(true);
    expect((await searchNearFr(criteria(), lyon, undefined, answer(6955))).totalIsFloor).toBe(false);
  });

  it('keeps the opposition to prospecting on a hit found around a point', () => {
    expect(toNearHit(unit({ opposition_diffusion_commerciale: true }))!.optedOut).toBe(true);
  });

  it('a plain-text 429 is a rate limit, not an unreadable answer', async () => {
    const fetchImpl = vi.fn(async () => new Response('Too Many Requests.', { status: 429 })) as unknown as typeof fetch;
    await expect(searchNearFr(criteria(), lyon, undefined, fetchImpl)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(searchNearFr(criteria(), lyon, undefined, fetchImpl)).rejects.toBeInstanceOf(RegistryError);
  });
});

describe('finding a place', () => {
  it('reads the geocoder answer as places, longitude and latitude the right way round', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request) => new Response(JSON.stringify({
      features: [
        { geometry: { coordinates: [4.835, 45.758] }, properties: { label: 'Lyon', context: '69, Rhône, Auvergne-Rhône-Alpes' } },
        { geometry: { coordinates: ['x', 1] }, properties: { label: 'broken' } },
      ],
    })));
    const places = await geocodeFr(' Lyon ', undefined, fetchImpl as unknown as typeof fetch);
    expect(places).toEqual([{ label: 'Lyon', context: '69, Rhône, Auvergne-Rhône-Alpes', point: { lat: 45.758, lon: 4.835 } }]);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('q=Lyon');
  });

  it('does not call the geocoder for one letter', async () => {
    const fetchImpl = vi.fn();
    expect(await geocodeFr('L', undefined, fetchImpl as unknown as typeof fetch)).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
