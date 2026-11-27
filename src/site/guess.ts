/**
 * Find a company's website when nobody typed it (doc 198 §12): build a few
 * domains from its name, read each, and keep the first one whose pages carry
 * the record's registry id. A domain that never shows the id is never offered
 * as the company's site: "acme.fr" is somebody's, not necessarily theirs.
 */
import type { SitePack } from '../countries/types';
import type { SiteRead } from '../model/types';
import { fold } from '../text';
import { homeStatus, readSite, type FetchPage } from './readSite';

const MAX_GUESSES = 9;

/** "SNAP DESK SAS" → ["snapdesk", "snap-desk"]; legal forms and punctuation out. */
export function nameSlugs(name: string, pack: SitePack): string[] {
  const words = fold(name)
    .replace(/\(.*?\)/g, ' ')
    .replace(/&/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !pack.legalForms.includes(w));
  if (!words.length) return [];
  const slugs = [words.join('')];
  if (words.length > 1) slugs.push(words.join('-'));
  // "KEYSIGHT TECHNOLOGIES FRANCE": the brand is often the first word alone.
  // Verification by registry id keeps a namesake's site out.
  if (words.length > 1 && words[0].length >= 4) slugs.push(words[0]);
  return slugs.filter((s) => s.length >= 3 && s.length <= 63);
}

export function guessDomains(name: string, pack: SitePack): string[] {
  const out: string[] = [];
  for (const slug of nameSlugs(name, pack)) {
    for (const tld of pack.tlds) out.push(`https://${slug}.${tld}/`);
  }
  return out.slice(0, MAX_GUESSES);
}

export interface GuessResult {
  /** The first verified read, or undefined when no guess carried the id. */
  found?: SiteRead;
  /**
   * With nothing verified: the best read that NAMES the company (its town too, when one does).
   * A probable site, shown as such; the person confirms it before anything on it is used.
   */
  probable?: SiteRead;
  tried: { url: string; outcome: 'verified' | 'unverified' | string }[];
}

/**
 * Each guess reads its home and ONE legal page at most, so a miss stays cheap.
 * `onTry` hears every attempt as it ends, so the screen is never mute for a minute.
 */
export async function findSite(
  name: string,
  registryId: string,
  pack: SitePack,
  fetchPage: FetchPage,
  { signal, onTry, city }: { signal?: AbortSignal; onTry?: (t: GuessResult['tried'][number]) => void; city?: string } = {},
): Promise<GuessResult> {
  const tried: GuessResult['tried'] = [];
  let probable: SiteRead | undefined;
  for (const url of guessDomains(name, pack)) {
    const read = await readSite(url, registryId, pack, fetchPage, { maxExtraPages: 1, signal, company: { name, ...(city ? { city } : {}) } });
    const home = homeStatus(read, url);
    const entry = { url: read.url, outcome: read.verified ? 'verified' : home && home !== 'ok' ? home : read.named ? 'probable' : 'unverified' };
    tried.push(entry);
    onTry?.(entry);
    if (read.verified) return { found: read, tried };
    // The town on the page beats the name alone; between equals, the first guess stays.
    if (read.named && (!probable || (read.named === 'nameAndCity' && probable.named === 'name'))) probable = read;
  }
  if (!probable) return { tried };
  // The guesses read one page beside the home to stay cheap. The site kept is read once more in
  // full: its contact page is where the address is, and its legal page may still prove it.
  const full = await readSite(probable.url, registryId, pack, fetchPage, { signal, company: { name, ...(city ? { city } : {}) } });
  if (full.verified) return { found: full, tried };
  return { tried, probable: full.named ? full : probable };
}
