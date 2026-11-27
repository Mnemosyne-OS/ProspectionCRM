/**
 * Read a company's website on the person's click (doc 198 §12): the home page,
 * then at most three pages of the same site, legal notice first (it carries
 * the registry id), then contact. One page after another, never in parallel.
 * A page that fails is a line in the result, not a failure of the read.
 */
import type { SitePack } from '../countries/types';
import type { SiteRead } from '../model/types';
import { fold } from '../text';
import { extractPage, isOtherDomain, mailboxKind, siteHost } from './extract';

export interface FetchedPage {
  status: number;
  body: string;
  contentType?: string;
  truncated?: boolean;
}

/** One GET. Throws an Error whose message is a code (`HTTP_404`, `TIMEOUT`…). */
export type FetchPage = (url: string) => Promise<FetchedPage>;

export const MAX_EXTRA_PAGES = 3;

/** "snapdesk.fr", "http://x.fr/" → "https://snapdesk.fr/". Null when it is not a web address. */
export function normalizeSiteUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname.includes('.')) return null;
    u.protocol = 'https:';
    u.hash = '';
    return u.href;
  } catch {
    // Not parseable as a web address: null is the answer the caller reads.
    return null;
  }
}

const errCode = (err: unknown): string => {
  const msg = err instanceof Error ? err.message : String(err);
  return /^[A-Z_]+(?:_\d+)?$/.test(msg) ? msg : msg.slice(0, 120);
};

/** The person closed the sheet or asked again: the read stops between two pages. */
export class SiteReadAborted extends Error {
  constructor() {
    super('ABORTED');
    this.name = 'SiteReadAborted';
  }
}

export interface ReadOptions {
  /** Pages after the home page; the domain guess uses 1 to stay cheap. */
  maxExtraPages?: number;
  now?: Date;
  /** Checked before every page: the host's GET itself cannot be cancelled in flight. */
  signal?: AbortSignal;
  /** The company looked for: an unverified read then says whether its pages name it (§18.11). */
  company?: { name: string; city?: string };
}

/** The words of a company name worth looking for on a page: no legal form, nothing under three letters. */
export function nameWords(name: string, pack: SitePack): string[] {
  return fold(name).replace(/\(.*?\)/g, ' ').split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !pack.legalForms.includes(w));
}

/**
 * Do these pages name the company? Every word of its name must be there, and
 * one of them at least four letters long: « SAS ABC » on a page proves nothing.
 *
 * @returns 'nameAndCity' when its town is there too, 'name', or undefined
 */
export function namedOn(text: string, company: { name: string; city?: string }, pack: SitePack): 'name' | 'nameAndCity' | undefined {
  const words = nameWords(company.name, pack);
  const page = fold(text);
  if (!words.some((w) => w.length >= 4) || !words.every((w) => page.includes(w))) return undefined;
  const city = company.city ? fold(company.city).trim() : '';
  return city.length >= 3 && page.includes(city) ? 'nameAndCity' : 'name';
}

/** The status of the home page as finally reached (after the www. retry), not the first attempt. */
export function homeStatus(read: SiteRead, startUrl: string): string | undefined {
  const start = new URL(startUrl);
  const homes = read.pages.filter((p) => {
    const u = new URL(p.url);
    return u.pathname === start.pathname && siteHost(p.url) === siteHost(startUrl);
  });
  return homes[homes.length - 1]?.status;
}

export async function readSite(
  startUrl: string,
  registryId: string,
  pack: SitePack,
  fetchPage: FetchPage,
  { maxExtraPages = MAX_EXTRA_PAGES, now = new Date(), signal, company }: ReadOptions = {},
): Promise<SiteRead> {
  const read: SiteRead = { at: now.toISOString(), url: startUrl, verified: false, pages: [], emails: [], phones: [] };
  const seenEmails = new Set<string>();
  const seenPhones = new Set<string>();
  let protectedEmails = 0;
  /** The visible text of every page read, for the name check of an unverified site. */
  let seenText = '';
  /** A page carries a registry id that is NOT the company's: the sign of a namesake, or of another firm's site. */
  let otherIds = false;

  async function visit(url: string, isLegal = false) {
    if (signal?.aborted) throw new SiteReadAborted();
    let page: FetchedPage;
    try {
      page = await fetchPage(url);
    } catch (err) {
      read.pages.push({ url, status: errCode(err) });
      return null;
    }
    if (page.contentType && !/text\/html|application\/xhtml/i.test(page.contentType)) {
      read.pages.push({ url, status: 'NOT_HTML' });
      return null;
    }
    read.pages.push({ url, status: 'ok', ...(page.truncated ? { truncated: true as const } : {}) });
    const facts = extractPage(page.body, url, pack);
    if (company) seenText += ` ${page.body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')}`;
    for (const e of facts.emails) {
      if (seenEmails.has(e)) continue;
      seenEmails.add(e);
      read.emails.push({ value: e, kind: mailboxKind(e, pack), source: url });
    }
    for (const p of facts.phones) {
      if (seenPhones.has(p)) continue;
      seenPhones.add(p);
      read.phones.push({ value: p, source: url, ...(isLegal ? { legalPage: true as const } : {}) });
    }
    protectedEmails += facts.protectedEmails;
    if (facts.registryIds.includes(registryId)) read.verified = true;
    else if (facts.registryIds.length) otherIds = true;
    return facts;
  }

  let home = await visit(startUrl);
  // Measured: some sites hold a certificate for "www." only (clever-age.com).
  const www = new URL(startUrl);
  if (!home && !www.hostname.startsWith('www.') && ['NETWORK', 'TIMEOUT'].includes(read.pages[0]?.status ?? '')) {
    www.hostname = `www.${www.hostname}`;
    home = await visit(www.href);
  }
  if (home) {
    // Where the site really lives once redirects are followed, as the page itself says.
    read.url = `${new URL(home.base).origin}/`;
    const hosts = new Set([siteHost(startUrl), siteHost(home.base)]);
    const legalLinks = new Set(home.legalLinks);
    const next = [...home.legalLinks, ...home.contactLinks]
      .filter((u, i, all) => all.indexOf(u) === i && u !== startUrl && hosts.has(siteHost(u)))
      .slice(0, maxExtraPages);
    for (const url of next) {
      // The legal page proved the site; contact pages are still read for addresses.
      await visit(url, legalLinks.has(url));
    }
  }
  for (const e of read.emails) if (isOtherDomain(e.value, read.url)) e.otherDomain = true;
  read.emails.sort((a, b) => Number(!!a.otherDomain) - Number(!!b.otherDomain));
  // A phone on the legal notice is often the host's (scaleway, measured on synacktiv.com): after the others.
  read.phones.sort((a, b) => Number(!!a.legalPage) - Number(!!b.legalPage));
  if (protectedEmails) read.protectedEmails = protectedEmails;
  // A site that shows somebody else's registry id and not the company's is never « probable »:
  // the same name with another number is exactly what a namesake looks like.
  if (company && !read.verified && !otherIds) {
    const named = namedOn(seenText, company, pack);
    if (named) read.named = named;
  }
  return read;
}
