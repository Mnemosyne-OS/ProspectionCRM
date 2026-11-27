/** The French pack: everything French lives under this folder (doc 198 §11). */
import type { CountryPack } from '../types';
import { FR_AREAS, FR_LABELS, FR_LEGAL_FORMS } from './options';
import { FR_REGIONS } from './regions';
import { FR_MAX_RADIUS_KM, geocodeFr, searchFr, searchNearFr } from './registry';
import outlines from './data/departements.json';
import { FR_SECTIONS, FR_SECTOR_GROUPS, FR_SECTORS, NAF_RE, nafLabel } from './sectors';
import { FR_SITE } from './site';

export const FR_PACK: CountryPack = {
  code: 'FR',
  labelKey: 'country.FR',
  registryKey: 'registry.FR',
  registryIdKey: 'registryId.FR',
  sectorScheme: 'NAF',
  currency: 'EUR',
  sectorGroups: FR_SECTOR_GROUPS,
  sectors: FR_SECTORS,
  sectorSections: FR_SECTIONS,
  sectorLabel: nafLabel,
  isSectorCode: (code) => NAF_RE.test(code),
  regions: FR_REGIONS,
  areas: FR_AREAS,
  legalForms: FR_LEGAL_FORMS,
  labels: FR_LABELS,
  supports: { companyCategories: true, postalCodes: true, turnover: true, netIncome: true, sortBySize: true },
  legalKey: 'legal.FR',
  site: FR_SITE,
  search: (criteria, signal) => searchFr(criteria, signal),
  near: {
    maxRadiusKm: FR_MAX_RADIUS_KM,
    search: (criteria, near, signal) => searchNearFr(criteria, near, signal),
    geocode: (text, signal) => geocodeFr(text, signal),
  },
  // Mainland and Corsica (tools/build-fr-map.mjs); overseas companies are counted beside the map.
  outlines: outlines as Record<string, number[][]>,
  outlinesCreditKey: 'map.credit.FR',
};
