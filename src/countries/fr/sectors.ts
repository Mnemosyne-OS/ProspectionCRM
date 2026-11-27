/**
 * NAF rév. 2 sectors for the French pack (doc 198 §9, §11).
 *
 * NAF rév. 2 is NACE Rev. 2 plus one letter: 62.01Z is NACE class 62.01. The
 * pack stores that class on every record so two EU countries compare without
 * a table.
 *
 * `data/naf.json`: the 732 sub-classes with INSEE's French labels (open data,
 * Licence Ouverte), taken from annuaire-entreprises-data-gouv-fr/search-api
 * `app/labels/codes-NAF.json` (MIT), read 2026-11-03. The labels are registry
 * data shown as they are in every language, like département names; the 21
 * sections go through i18n.
 */
import type { PackOption, SectorEntry, SectorGroup, SizeBand } from '../types';
import NAF from './data/naf.json';

export const NAF_RE = /^\d{2}\.\d{2}[A-Z]$/;

/** NACE Rev. 2 sections by division (the first two digits), EU-official. */
const SECTION_OF_DIVISION: [string, number, number][] = [
  ['A', 1, 3], ['B', 5, 9], ['C', 10, 33], ['D', 35, 35], ['E', 36, 39], ['F', 41, 43], ['G', 45, 47],
  ['H', 49, 53], ['I', 55, 56], ['J', 58, 63], ['K', 64, 66], ['L', 68, 68], ['M', 69, 75], ['N', 77, 82],
  ['O', 84, 84], ['P', 85, 85], ['Q', 86, 88], ['R', 90, 93], ['S', 94, 96], ['T', 97, 98], ['U', 99, 99],
];

export function sectionOf(code: string): string | undefined {
  const division = Number(code.slice(0, 2));
  return SECTION_OF_DIVISION.find(([, lo, hi]) => division >= lo && division <= hi)?.[0];
}

export const FR_SECTIONS: PackOption[] = SECTION_OF_DIVISION.map(([id]) => ({ id, labelKey: `section.${id}` }));

export const FR_SECTORS: SectorEntry[] = (NAF as [string, string][]).map(([code, label]) => ({
  code,
  label,
  section: sectionOf(code) ?? '?',
}));

const LABEL_OF = new Map(FR_SECTORS.map((s) => [s.code, s.label]));
export const nafLabel = (code: string): string | undefined => LABEL_OF.get(code);

export const FR_SECTOR_GROUPS: SectorGroup[] = [
  { id: 'integrators', labelKey: 'sectorGroup.integrators', codes: ['62.01Z', '62.02A', '62.03Z', '62.09Z'] },
  { id: 'secrecy', labelKey: 'sectorGroup.secrecy', codes: ['69.10Z', '69.20Z'] },
  { id: 'health', labelKey: 'sectorGroup.health', codes: ['86.10Z', '86.22C', '86.90B'] },
  { id: 'insurance', labelKey: 'sectorGroup.insurance', codes: ['66.22Z'] },
  { id: 'industry', labelKey: 'sectorGroup.industry', codes: ['72.19Z', '30.30Z', '71.12B'] },
];

/** "62.01Z" → "62.01". Undefined when the code is not NAF rév. 2 shaped. */
export function nafToNace4(code: string): string | undefined {
  return NAF_RE.test(code) ? code.slice(0, 5) : undefined;
}

/**
 * INSEE staff bands (`tranche_effectif_salarie`) onto the common bands.
 * "NN" means the unit has no salaried staff declared: no band, never "0".
 */
const TRANCHE_TO_BAND: Record<string, SizeBand> = {
  '00': '0',
  '01': '1-9', '02': '1-9', '03': '1-9',
  '11': '10-49', '12': '10-49',
  '21': '50-249', '22': '50-249', '31': '50-249',
  '32': '250+', '41': '250+', '42': '250+', '51': '250+', '52': '250+', '53': '250+',
};

export function trancheToBand(tranche: string | null | undefined): SizeBand | undefined {
  return tranche ? TRANCHE_TO_BAND[tranche] : undefined;
}

/** The INSEE bands a common band covers, for the query. */
export function bandsToTranches(bands: SizeBand[]): string[] {
  return Object.entries(TRANCHE_TO_BAND)
    .filter(([, band]) => bands.includes(band))
    .map(([tranche]) => tranche);
}
