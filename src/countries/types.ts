/**
 * The contract every country pack fulfils (doc 198 §11).
 *
 * The core never names a country's registry, sector scheme or regions: it
 * speaks ISO country codes, a registry id, a sector `{ scheme, code, nace4 }`,
 * a common size band and a region the pack labels. Adding a country = a new
 * folder under countries/ and one line in countries/index.ts.
 */

/** Common size bands, in employees. A pack maps its own bands onto these and keeps the raw one. */
export const SIZE_BANDS = ['0', '1-9', '10-49', '50-249', '250+'] as const;
export type SizeBand = typeof SIZE_BANDS[number];

export interface Sector {
  /** The country's own scheme, e.g. NAF in France, SIC in the UK. */
  scheme: string;
  code: string;
  /** NACE Rev. 2 four-digit class when the scheme maps onto it, e.g. "62.01". */
  nace4?: string;
  /** The same activity in the country's next nomenclature, when the registry already gives it (France: NAF 2025). */
  next?: { scheme: string; code: string };
}

export interface Region {
  code: string;
  label: string;
}

export interface Officer {
  /** The role as the registry words it ("Président de SAS"). */
  role: string;
  /** A person's name or a company's denomination, when the registry publishes it. */
  name?: string;
  kind?: 'person' | 'company';
}

/** One company as a registry returned it, already normalised. Absent = not published. */
export interface CompanyHit {
  country: string;
  registryId: string;
  name: string;
  sector?: Sector;
  size?: { band: SizeBand; raw: string };
  region?: Region;
  address?: string;
  postalCode?: string;
  city?: string;
  geo?: { lat: number; lon: number };
  /** YYYY-MM-DD. */
  createdOn?: string;
  officers: Officer[];
  /** Latest published turnover, in the country's currency, with its year. */
  turnover?: { year: string; amount: number };
  /**
   * The company told the registry it refuses commercial use of its data
   * (France: `opposition_diffusion_commerciale`). Shown, and blocks adding by default.
   */
  optedOut?: boolean;
  /** Where the record can be checked by a human. */
  url?: string;
  /**
   * The open site that matched the region filter when the head office is
   * elsewhere. `address`/`region` above stay the head office's.
   */
  site?: { region: Region; address?: string; postalCode?: string; city?: string; geo?: GeoPoint };
}

/** A point on the ground, in decimal degrees (WGS 84). */
export interface GeoPoint {
  lat: number;
  lon: number;
}

/** A named place a geocoder answered, for a search around a point. */
export interface Place {
  /** The place as the geocoder names it ("Lyon"). */
  label: string;
  /** What tells two namesakes apart ("69, Rhône, Auvergne-Rhône-Alpes"). */
  context?: string;
  point: GeoPoint;
}

/** A search around a point instead of inside regions. */
export interface NearQuery {
  center: GeoPoint;
  radiusKm: number;
}

/** Where a company is on the map: the site that matched the searched area, else its head office. */
export function hitPoint(hit: CompanyHit): GeoPoint | undefined {
  return hit.site?.geo ?? hit.geo;
}

/** Company category by size and turnover, the EU way (France: PME, ETI, GE). */
export const COMPANY_CATEGORIES = ['sme', 'mid', 'large'] as const;
export type CompanyCategory = typeof COMPANY_CATEGORIES[number];

export interface SearchCriteria {
  sectorCodes: string[];
  sizeBands: SizeBand[];
  regionCodes: string[];
  /** Free words (name, activity), passed to the registry as is. */
  text?: string;
  /** 1-based. */
  page: number;
  /** Ids of the pack's `legalForms`. */
  legalFormIds?: string[];
  companyCategories?: CompanyCategory[];
  postalCodes?: string[];
  /** Latest published turnover, in the pack's currency. */
  turnoverMin?: number;
  turnoverMax?: number;
  netIncomeMin?: number;
  /** Ids of the pack's `labels` (certifications, statuses): every one must hold. */
  labelIds?: string[];
  /** Biggest companies first instead of the registry's relevance. */
  sortBySize?: boolean;
}

export interface SearchPage {
  hits: CompanyHit[];
  page: number;
  totalPages: number;
  /**
   * What the registry said. When `totalIsFloor`, it is a cap and not a count
   * (France answers 10 000 for anything larger): the screen says "≥".
   */
  totalResults: number;
  totalIsFloor: boolean;
  /** The registry stops paging past this many results. */
  reachableResults: number;
  /**
   * Results of this page left out HERE because the registry could not apply a
   * filter itself (France, around a point: staff bands and categories). Said on screen.
   */
  filteredHere?: number;
}

/** A ready-made set of sectors, named by an i18n key ("sectorGroup.integrators"). */
export interface SectorGroup {
  id: string;
  labelKey: string;
  codes: string[];
}

/** One code of the country's sector nomenclature. `label` is the registry's own wording, kept as data. */
export interface SectorEntry {
  code: string;
  label: string;
  /** Id of a `sectorSections` entry. */
  section: string;
}

/** A pack-defined choice named by an i18n key (a legal form, a certification). */
export interface PackOption {
  id: string;
  labelKey: string;
}

export interface CountryPack {
  /** ISO 3166-1 alpha-2. */
  code: string;
  /** i18n key of the country's name. */
  labelKey: string;
  /** i18n key of the registry's name, shown as every record's source. */
  registryKey: string;
  /** i18n key of the label of the registry id ("SIREN"). */
  registryIdKey: string;
  sectorScheme: string;
  /** ISO 4217 code of the amounts the registry publishes (turnover). */
  currency: string;
  sectorGroups: SectorGroup[];
  /** The whole nomenclature, for the picker and the model's suggestions. */
  sectors: SectorEntry[];
  /** Top-level families of `sectors` (NACE sections A-U in the EU), named by i18n keys. */
  sectorSections: PackOption[];
  /** The registry's label of a code, or undefined when the code is unknown. */
  sectorLabel(code: string): string | undefined;
  /** Shape check for a code typed by hand. */
  isSectorCode(code: string): boolean;
  regions: Region[];
  /** Larger areas, each expanded into `regions` before a search (so "out of area" stays exact). */
  areas: (Region & { regionCodes: string[] })[];
  /** What the registry can also filter on in this country. */
  legalForms: PackOption[];
  labels: PackOption[];
  supports: { companyCategories: boolean; postalCodes: boolean; turnover: boolean; netIncome: boolean; sortBySize: boolean };
  /** i18n key of the legal-basis notice shown before the first search. */
  legalKey: string;
  /** How a company's own website is read in this country (doc 198 §12). */
  site: SitePack;
  search(criteria: SearchCriteria, signal?: AbortSignal): Promise<SearchPage>;
  /**
   * Searching around a point, when the registry can (doc 198 §18). Only the
   * sectors, the staff bands and the categories of the criteria count there.
   */
  near?: {
    maxRadiusKm: number;
    search(criteria: SearchCriteria, near: NearQuery, signal?: AbortSignal): Promise<SearchPage>;
    /** Places matching what the person typed, best first. */
    geocode(text: string, signal?: AbortSignal): Promise<Place[]>;
  };
  /**
   * Outlines of `regions`, keyed by region code: rings as flat lists of
   * integers, longitude then latitude, in thousandths of a degree. Regions
   * without an outline are simply not drawn.
   */
  outlines?: Record<string, number[][]>;
  /** i18n key crediting the source of `outlines`. */
  outlinesCreditKey?: string;
}

/**
 * The country-specific part of reading a company website. Words are matched
 * lower-cased and without accents, against a link's text and its address.
 */
export interface SitePack {
  /** Every registry id written on a page (France: a SIREN, or the first 9 digits of a SIRET), checksum-valid only. */
  findRegistryIds(text: string): string[];
  /** Every phone number on a page, normalised for display. */
  findPhones(text: string): string[];
  /** Links to the page that carries the company's legal identity (where its registry id is). */
  legalPageWords: string[];
  contactPageWords: string[];
  /** Mailbox names that are a function, not a person, in this country's language. */
  genericMailboxes: string[];
  /** Domain endings tried when the website is unknown, in order. */
  tlds: string[];
  /** Legal-form words dropped from a name before guessing its domain. */
  legalForms: string[];
}

/** A registry call that failed, with a code the screen translates. */
export class RegistryError extends Error {
  constructor(public readonly code: 'TIMEOUT' | 'RATE_LIMITED' | 'BAD_QUERY' | 'NETWORK' | `HTTP_${number}`, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'RegistryError';
  }
}
