/**
 * Reading a French company website (doc 198 §12).
 *
 * A registered French business must show on its website "RCS" followed by
 * its registry's city (Code de commerce art. R123-237; service-public.gouv.fr
 * F37351, read 2026-11-03), and the RCS number carries the SIREN. Finding the
 * record's SIREN on a page is what proves the site is the company's. A SIREN carries a Luhn checksum, so a
 * random 9-digit run is rejected instead of read as an id.
 */
import type { SitePack } from '../types';

/** Luhn over the digits. La Poste's SIREN 356000000 is the one documented exception. */
export function isValidSiren(siren: string): boolean {
  if (!/^\d{9}$/.test(siren)) return false;
  if (siren === '356000000') return true;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let d = Number(siren[8 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const SEP = '[\\s.\\u00a0\\u202f]?';
/** 3-3-3 digits, optionally followed by the 5 digits of a SIRET, never inside a longer number. */
const SIREN_RE = new RegExp(`(?<!\\d)(\\d{3})${SEP}(\\d{3})${SEP}(\\d{3})(?:${SEP}\\d{5})?(?!\\d)`, 'g');

export function findSirens(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(SIREN_RE)) {
    const siren = m[1] + m[2] + m[3];
    if (isValidSiren(siren)) out.add(siren);
  }
  return [...out];
}

/** +33 1 23 45 67 89, 01 23 45 67 89, 01.23.45.67.89 … → "01 23 45 67 89". */
const PHONE_RE = /(?<![\d+])(?:\+33[\s. ]?(?:\(0\)[\s. ]?)?|0)([1-9])((?:[\s. -]?\d{2}){4})(?!\d)/g;

export function findFrPhones(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(PHONE_RE)) {
    const digits = `0${m[1]}${m[2].replace(/\D/g, '')}`;
    if (digits.length === 10) out.add(digits.replace(/(\d{2})(?=\d)/g, '$1 '));
  }
  return [...out];
}

export const FR_SITE: SitePack = {
  findRegistryIds: findSirens,
  findPhones: findFrPhones,
  legalPageWords: ['mentions legales', 'mentions-legales', 'mentionslegales', 'informations legales', 'legal', 'cgv', 'conditions generales'],
  contactPageWords: ['contact', 'nous-contacter', 'contactez'],
  genericMailboxes: ['accueil', 'bonjour', 'commercial', 'devis', 'direction', 'partenariat', 'recrutement', 'secretariat', 'vente', 'ventes', 'compta', 'comptabilite', 'facturation', 'rh'],
  tlds: ['fr', 'com', 'eu'],
  legalForms: ['sas', 'sasu', 'sarl', 'eurl', 'sa', 'sci', 'snc', 'selarl', 'selas', 'scp', 'scop'],
};
