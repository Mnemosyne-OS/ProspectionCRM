/**
 * The French company registry: API Recherche d'entreprises (doc 198 §11).
 *
 * Measured 2026-11-03: no key, CORS open (the iframe calls it directly),
 * 7 calls per second, per_page 1 to 25, and page × per_page ≤ 10 000 (past
 * that the API answers an error, so the last reachable page is computed here).
 * Pages are fetched on demand, one per click, never in a loop.
 */
import { RegistryError, type CompanyHit, type GeoPoint, type NearQuery, type Officer, type Place, type SearchCriteria, type SearchPage } from '../types';
import { bandsToTranches, nafToNace4, trancheToBand } from './sectors';
import { FR_REGIONS } from './regions';
import { FR_CATEGORY, FR_LABEL_PARAMS, FR_LEGAL_FORM_CODES } from './options';

export const FR_API = 'https://recherche-entreprises.api.gouv.fr/search';
export const PER_PAGE = 25;
export const MAX_RESULTS = 10_000;
const TIMEOUT_MS = 15_000;

/** The query URL for some criteria. Only active companies (`etat_administratif=A`). */
export function buildUrl(c: SearchCriteria): string {
  const p = new URLSearchParams();
  if (c.text?.trim()) p.set('q', c.text.trim());
  if (c.sectorCodes.length) p.set('activite_principale', c.sectorCodes.join(','));
  const tranches = bandsToTranches(c.sizeBands);
  if (tranches.length) p.set('tranche_effectif_salarie', tranches.join(','));
  if (c.regionCodes.length) p.set('departement', c.regionCodes.join(','));
  const legal = (c.legalFormIds ?? []).flatMap((id) => FR_LEGAL_FORM_CODES[id] ?? []);
  if (legal.length) p.set('nature_juridique', [...new Set(legal)].join(','));
  if (c.companyCategories?.length) p.set('categorie_entreprise', c.companyCategories.map((x) => FR_CATEGORY[x]).join(','));
  const postal = (c.postalCodes ?? []).filter((x) => /^\d{5}$/.test(x));
  if (postal.length) p.set('code_postal', postal.join(','));
  const money = (k: string, v: number | undefined) => { if (v !== undefined && Number.isFinite(v)) p.set(k, String(Math.round(v))); };
  money('ca_min', c.turnoverMin);
  money('ca_max', c.turnoverMax);
  money('resultat_net_min', c.netIncomeMin);
  for (const id of c.labelIds ?? []) if (FR_LABEL_PARAMS[id]) p.set(FR_LABEL_PARAMS[id], 'true');
  if (c.sortBySize) p.set('sort_by_size', 'true');
  p.set('etat_administratif', 'A');
  p.set('per_page', String(PER_PAGE));
  p.set('page', String(Math.max(1, Math.floor(c.page))));
  return `${FR_API}?${p.toString()}`;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function num(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function officers(raw: unknown): Officer[] {
  if (!Array.isArray(raw)) return [];
  const out: Officer[] = [];
  for (const d of raw) {
    if (!d || typeof d !== 'object') continue;
    const o = d as Record<string, unknown>;
    const role = str(o.qualite);
    if (!role) continue;
    const isCompany = o.type_dirigeant === 'personne morale';
    const name = isCompany
      ? str(o.denomination)
      : [str(o.prenoms), str(o.nom)].filter(Boolean).join(' ') || undefined;
    out.push({ role, ...(name ? { name } : {}), kind: isCompany ? 'company' : 'person' });
  }
  return out;
}

function latestTurnover(raw: unknown): CompanyHit['turnover'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const years = Object.keys(raw).filter((y) => /^\d{4}$/.test(y)).sort();
  for (const year of years.reverse()) {
    const amount = num((raw as Record<string, Record<string, unknown>>)[year]?.ca);
    if (amount !== undefined) return { year, amount };
  }
  return undefined;
}

const regionOf = (code: string) => FR_REGIONS.find((x) => x.code === code) ?? { code, label: code };

/** The département of an INSEE commune code: three digits overseas (97x), two elsewhere (2A, 2B included). */
export function communeToDepartement(commune: string): string {
  return commune.startsWith('97') ? commune.slice(0, 3) : commune.slice(0, 2);
}

/**
 * The open establishment that made a company match a département filter while
 * its head office is elsewhere (measured 2026-11-03: a Strasbourg head office
 * answers a search on the Rhône through its Saint-Priest site). The API's
 * `matching_etablissements` also lists CLOSED sites: only open ones count.
 */
/** Inside the searched area: every filter given must hold (the API ANDs them). */
export function inArea(dep: string | undefined, postal: string | undefined, regionCodes: string[], postalCodes: string[]): boolean {
  if (!regionCodes.length && !postalCodes.length) return true;
  return (!regionCodes.length || (!!dep && regionCodes.includes(dep))) && (!postalCodes.length || (!!postal && postalCodes.includes(postal)));
}

function matchedSite(raw: unknown, regionCodes: string[], postalCodes: string[]): CompanyHit['site'] {
  if ((!regionCodes.length && !postalCodes.length) || !Array.isArray(raw)) return undefined;
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const s = e as Record<string, unknown>;
    const commune = str(s.commune);
    if (s.etat_administratif !== 'A' || !commune) continue;
    const dep = communeToDepartement(commune);
    const postalCode = str(s.code_postal);
    if (!inArea(dep, postalCode, regionCodes, postalCodes)) continue;
    const site: NonNullable<CompanyHit['site']> = { region: regionOf(dep) };
    const address = str(s.adresse);
    if (address) site.address = address;
    if (postalCode) site.postalCode = postalCode;
    const city = str(s.libelle_commune);
    if (city) site.city = city;
    const geo = pointOf(s);
    if (geo) site.geo = geo;
    return site;
  }
  return undefined;
}

function pointOf(s: Record<string, unknown>): GeoPoint | undefined {
  const lat = num(s.latitude);
  const lon = num(s.longitude);
  return lat !== undefined && lon !== undefined ? { lat, lon } : undefined;
}

/**
 * Around a point, the registry answers legal units with the establishments
 * that sit in the circle (`matching_etablissements`), closed ones included
 * (measured 2026-11-24: 47 sites on a page of 25 units, 26 open). The OPEN
 * one is where the company is on the map; none open = not in the circle.
 */
function nearSite(raw: unknown): { site: NonNullable<CompanyHit['site']>; isHeadOffice: boolean } | undefined {
  if (!Array.isArray(raw)) return undefined;
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const s = e as Record<string, unknown>;
    const commune = str(s.commune);
    const geo = pointOf(s);
    if (s.etat_administratif !== 'A' || !commune || !geo) continue;
    const site: NonNullable<CompanyHit['site']> = { region: regionOf(communeToDepartement(commune)), geo };
    const address = str(s.adresse);
    if (address) site.address = address;
    const postalCode = str(s.code_postal);
    if (postalCode) site.postalCode = postalCode;
    const city = str(s.libelle_commune);
    if (city) site.city = city;
    return { site, isHeadOffice: s.est_siege === true };
  }
  return undefined;
}

/**
 * One API result → a normalised hit. Null when it has no SIREN or no name.
 * `regionCodes` and `postalCodes` are the search's area, to find the site that matched.
 */
export function toHit(raw: unknown, regionCodes: string[] = [], postalCodes: string[] = []): CompanyHit | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const siren = str(r.siren);
  const name = str(r.nom_raison_sociale) ?? str(r.nom_complet);
  if (!siren || !/^\d{9}$/.test(siren) || !name) return null;
  const siege = (r.siege && typeof r.siege === 'object' ? r.siege : {}) as Record<string, unknown>;

  const code = str(r.activite_principale);
  const tranche = str(r.tranche_effectif_salarie);
  const band = trancheToBand(tranche);
  const dep = str(siege.departement);
  const lat = num(siege.latitude);
  const lon = num(siege.longitude);
  const turnover = latestTurnover(r.finances);
  const region = dep ? regionOf(dep) : undefined;

  const hit: CompanyHit = {
    country: 'FR',
    registryId: siren,
    name,
    officers: officers(r.dirigeants),
    url: `https://annuaire-entreprises.data.gouv.fr/entreprise/${siren}`,
  };
  if (code) {
    const nace4 = nafToNace4(code);
    const naf25 = str(r.activite_principale_naf25);
    hit.sector = { scheme: 'NAF', code, ...(nace4 ? { nace4 } : {}), ...(naf25 ? { next: { scheme: 'NAF2025', code: naf25 } } : {}) };
  }
  if (band && tranche) hit.size = { band, raw: tranche };
  if (region) hit.region = region;
  const address = str(siege.adresse);
  if (address) hit.address = address;
  const postalCode = str(siege.code_postal);
  if (postalCode) hit.postalCode = postalCode;
  const city = str(siege.libelle_commune);
  if (city) hit.city = city;
  if (lat !== undefined && lon !== undefined) hit.geo = { lat, lon };
  const created = str(r.date_creation);
  if (created && /^\d{4}-\d{2}-\d{2}$/.test(created)) hit.createdOn = created;
  if (turnover) hit.turnover = turnover;
  if (r.opposition_diffusion_commerciale === true) hit.optedOut = true;
  if (!inArea(dep, postalCode, regionCodes, postalCodes)) {
    const site = matchedSite(r.matching_etablissements, regionCodes, postalCodes);
    if (site) hit.site = site;
  }
  return hit;
}

/**
 * One result of a search around a point → a hit placed on its open site in the
 * circle. Null when the unit is closed or has no open site there.
 */
export function toNearHit(raw: unknown): CompanyHit | null {
  const hit = toHit(raw);
  if (!hit) return null;
  const r = raw as Record<string, unknown>;
  if (r.etat_administratif !== undefined && r.etat_administratif !== 'A') return null;
  const near = nearSite(r.matching_etablissements);
  if (!near) return null;
  // The head office itself is in the circle: its own coordinates, no separate site.
  if (near.isHeadOffice) return { ...hit, ...(near.site.geo ? { geo: near.site.geo } : {}) };
  return { ...hit, site: near.site };
}

export const FR_NEAR_API = 'https://recherche-entreprises.api.gouv.fr/near_point';
/** The registry's own ceiling for a radius, in km. */
export const FR_MAX_RADIUS_KM = 50;

/**
 * The query URL around a point. Measured 2026-11-24: `activite_principale`
 * filters (a list too); `tranche_effectif_salarie` is IGNORED there, so staff
 * bands and categories are applied on the page once it is read.
 */
export function buildNearUrl(c: SearchCriteria, near: NearQuery): string {
  const p = new URLSearchParams();
  p.set('lat', near.center.lat.toFixed(5));
  p.set('long', near.center.lon.toFixed(5));
  p.set('radius', String(Math.min(FR_MAX_RADIUS_KM, Math.max(0.1, Math.round(near.radiusKm * 10) / 10))));
  if (c.sectorCodes.length) p.set('activite_principale', c.sectorCodes.join(','));
  p.set('per_page', String(PER_PAGE));
  p.set('page', String(Math.max(1, Math.floor(c.page))));
  return `${FR_NEAR_API}?${p.toString()}`;
}

/** One GET on the registry, with its deadline; the JSON body or a `RegistryError`. */
async function fetchRegistry(url: string, signal: AbortSignal | undefined, fetchImpl: typeof fetch): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const onOuterAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onOuterAbort);
  let res: Response;
  try {
    res = await fetchImpl(url, { signal: ctrl.signal });
  } catch (err) {
    if (ctrl.signal.aborted && !signal?.aborted) throw new RegistryError('TIMEOUT');
    throw new RegistryError('NETWORK', err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuterAbort);
  }
  // The registry answers 429 as plain text ("Too Many Requests."), not JSON.
  if (res.status === 429) throw new RegistryError('RATE_LIMITED');
  let body: unknown;
  try {
    body = await res.json();
  } catch (err) {
    throw new RegistryError(`HTTP_${res.status}`, `unreadable body: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (res.status === 400) {
    const msg = body && typeof body === 'object' ? str((body as Record<string, unknown>).erreur) : undefined;
    throw new RegistryError('BAD_QUERY', msg);
  }
  if (!res.ok) throw new RegistryError(`HTTP_${res.status}`);
  return (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
}

/** Search one page around a point. Staff bands and categories are applied here, and counted. */
export async function searchNearFr(
  criteria: SearchCriteria,
  near: NearQuery,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<SearchPage> {
  const page = Math.max(1, Math.floor(criteria.page));
  if (page * PER_PAGE > MAX_RESULTS) throw new RegistryError('BAD_QUERY', 'page past the 10 000-result cap');
  const b = await fetchRegistry(buildNearUrl({ ...criteria, page }, near), signal, fetchImpl);
  const results = Array.isArray(b.results) ? b.results : [];
  const totalResults = num(b.total_results) ?? 0;
  const bands = criteria.sizeBands;
  const categories = (criteria.companyCategories ?? []).map((x) => FR_CATEGORY[x]);
  const hits: CompanyHit[] = [];
  let filteredHere = 0;
  for (const raw of results) {
    const hit = toNearHit(raw);
    if (!hit) { filteredHere++; continue; }
    const category = str((raw as Record<string, unknown>).categorie_entreprise);
    const sizeOk = !bands.length || (!!hit.size && bands.includes(hit.size.band));
    const categoryOk = !categories.length || (!!category && categories.includes(category));
    if (sizeOk && categoryOk) hits.push(hit);
    else filteredHere++;
  }
  const reachableResults = Math.min(totalResults, MAX_RESULTS);
  return {
    hits,
    page,
    totalResults,
    totalIsFloor: totalResults >= MAX_RESULTS,
    reachableResults,
    totalPages: Math.ceil(reachableResults / PER_PAGE),
    ...(filteredHere ? { filteredHere } : {}),
  };
}

export const FR_GEOCODER = 'https://data.geopf.fr/geocodage/search';

/**
 * Places for what the person typed: the State's geocoder (Géoplateforme, no
 * key, CORS open, measured 2026-11-24). Towns first, five answers at most.
 */
export async function geocodeFr(text: string, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<Place[]> {
  const q = text.trim();
  if (q.length < 2) return [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const onOuterAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onOuterAbort);
  let res: Response;
  try {
    res = await fetchImpl(`${FR_GEOCODER}?${new URLSearchParams({ q, limit: '5', type: 'municipality' }).toString()}`, { signal: ctrl.signal });
  } catch (err) {
    if (ctrl.signal.aborted && !signal?.aborted) throw new RegistryError('TIMEOUT');
    throw new RegistryError('NETWORK', err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuterAbort);
  }
  if (res.status === 429) throw new RegistryError('RATE_LIMITED');
  if (!res.ok) throw new RegistryError(`HTTP_${res.status}`);
  let body: unknown;
  try {
    body = await res.json();
  } catch (err) {
    throw new RegistryError(`HTTP_${res.status}`, `unreadable body: ${err instanceof Error ? err.message : String(err)}`);
  }
  const features = body && typeof body === 'object' && Array.isArray((body as Record<string, unknown>).features) ? (body as { features: unknown[] }).features : [];
  const places: Place[] = [];
  for (const f of features) {
    if (!f || typeof f !== 'object') continue;
    const feature = f as { geometry?: { coordinates?: unknown }; properties?: Record<string, unknown> };
    const xy = feature.geometry?.coordinates;
    const label = str(feature.properties?.label);
    if (!Array.isArray(xy) || typeof xy[0] !== 'number' || typeof xy[1] !== 'number' || !label) continue;
    const context = str(feature.properties?.context);
    places.push({ label, ...(context ? { context } : {}), point: { lat: xy[1], lon: xy[0] } });
  }
  return places;
}

/** Search one page. Errors are `RegistryError`s, never an empty page. */
export async function searchFr(
  criteria: SearchCriteria,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<SearchPage> {
  const page = Math.max(1, Math.floor(criteria.page));
  if (page * PER_PAGE > MAX_RESULTS) throw new RegistryError('BAD_QUERY', 'page past the 10 000-result cap');

  const b = await fetchRegistry(buildUrl({ ...criteria, page }), signal, fetchImpl);
  const results = Array.isArray(b.results) ? b.results : [];
  const totalResults = num(b.total_results) ?? 0;
  const postal = (criteria.postalCodes ?? []).filter((x) => /^\d{5}$/.test(x));
  const hits = results.map((x) => toHit(x, criteria.regionCodes, postal)).filter((h): h is CompanyHit => h !== null);
  const reachableResults = Math.min(totalResults, MAX_RESULTS);
  return {
    hits,
    page,
    totalResults,
    // Measured: the API answers exactly 10 000 for anything larger. A cap, not a count.
    totalIsFloor: totalResults >= MAX_RESULTS,
    reachableResults,
    totalPages: Math.ceil(reachableResults / PER_PAGE),
  };
}
