/**
 * The French registry's extra filters (doc 198 §13), checked one by one
 * against the live API on 2026-11-03: every list parameter takes commas.
 */
import type { CompanyCategory, PackOption, Region } from '../types';
import LEGAL_FORMS from './data/legal-forms.json';

/**
 * Legal-form tiles. The API wants INSEE's 4-digit legal categories
 * (`nature_juridique`, "57" alone is refused), so a tile is the list of
 * codes it covers, built from search-api `app/labels/natures-juridiques.json`.
 */
export const FR_LEGAL_FORM_CODES = LEGAL_FORMS as Record<string, string[]>;
export const FR_LEGAL_FORMS: PackOption[] = Object.keys(FR_LEGAL_FORM_CODES).map((id) => ({ id, labelKey: `legalForm.${id}` }));

/** Certifications and statuses, each an `est_*=true` flag of the API. */
export const FR_LABEL_PARAMS: Record<string, string> = {
  rge: 'est_rge',
  qualiopi: 'est_qualiopi',
  ess: 'est_ess',
  mission: 'est_societe_mission',
  training: 'est_organisme_formation',
  bio: 'est_bio',
  epv: 'est_patrimoine_vivant',
};
export const FR_LABELS: PackOption[] = Object.keys(FR_LABEL_PARAMS).map((id) => ({ id, labelKey: `companyLabel.${id}` }));

export const FR_CATEGORY: Record<CompanyCategory, string> = { sme: 'PME', mid: 'ETI', large: 'GE' };

/** The 18 régions (2016 map, INSEE codes) and their départements. */
const AREAS: [string, string, string[]][] = [
  ['84', 'Auvergne-Rhône-Alpes', ['01', '03', '07', '15', '26', '38', '42', '43', '63', '69', '73', '74']],
  ['27', 'Bourgogne-Franche-Comté', ['21', '25', '39', '58', '70', '71', '89', '90']],
  ['53', 'Bretagne', ['22', '29', '35', '56']],
  ['24', 'Centre-Val de Loire', ['18', '28', '36', '37', '41', '45']],
  ['94', 'Corse', ['2A', '2B']],
  ['44', 'Grand Est', ['08', '10', '51', '52', '54', '55', '57', '67', '68', '88']],
  ['32', 'Hauts-de-France', ['02', '59', '60', '62', '80']],
  ['11', 'Île-de-France', ['75', '77', '78', '91', '92', '93', '94', '95']],
  ['28', 'Normandie', ['14', '27', '50', '61', '76']],
  ['75', 'Nouvelle-Aquitaine', ['16', '17', '19', '23', '24', '33', '40', '47', '64', '79', '86', '87']],
  ['76', 'Occitanie', ['09', '11', '12', '30', '31', '32', '34', '46', '48', '65', '66', '81', '82']],
  ['52', 'Pays de la Loire', ['44', '49', '53', '72', '85']],
  ['93', "Provence-Alpes-Côte d'Azur", ['04', '05', '06', '13', '83', '84']],
  ['01', 'Guadeloupe', ['971']],
  ['02', 'Martinique', ['972']],
  ['03', 'Guyane', ['973']],
  ['04', 'La Réunion', ['974']],
  ['06', 'Mayotte', ['976']],
];
export const FR_AREAS: (Region & { regionCodes: string[] })[] = AREAS.map(([code, label, regionCodes]) => ({ code, label, regionCodes }));
