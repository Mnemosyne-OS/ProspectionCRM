/**
 * What one HTML page says about a company: e-mails, phones, registry ids, and
 * the links worth following (doc 198 §12).
 *
 * Parsed with DOMParser: scripts never run, nothing is inserted in the screen.
 * Country rules (ids, phones, words) come from the pack; e-mails are universal.
 */
import type { SitePack } from '../countries/types';
import { fold } from '../text';

export interface PageFacts {
  /** The page's own address (canonical, og:url), else the requested one. */
  base: string;
  emails: string[];
  /** Cloudflare-protected addresses that did not decode. */
  protectedEmails: number;
  phones: string[];
  registryIds: string[];
  legalLinks: string[];
  contactLinks: string[];
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,24}/gi;
/** File names that look like addresses ("logo@2x.png") and placeholders. */
const NOT_AN_EMAIL = /\.(png|jpe?g|gif|webp|svg|avif|js|css|map)$|@(example|exemple|domain|domaine|sentry|email)\./i;

/** "contact [at] x [dot] fr", "contact(arobase)x.fr" → a plain address. */
export function deobfuscate(text: string): string {
  return text
    .replace(/\s*[[({]\s*(?:at|arobase|chez)\s*[\])}]\s*/gi, '@')
    .replace(/\s*[[({]\s*(?:dot|point)\s*[\])}]\s*/gi, '.');
}

/** Cloudflare's email protection: hex, first byte is the XOR key. */
export function decodeCfEmail(hex: string): string | null {
  if (!/^(?:[0-9a-f]{2}){2,}$/i.test(hex)) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(out) ? out : null;
}

function cleanEmail(raw: string): string | null {
  const e = raw.trim().replace(/^mailto:/i, '').split('?')[0].toLowerCase();
  try {
    const decoded = decodeURIComponent(e);
    return /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(decoded) && !NOT_AN_EMAIL.test(decoded) ? decoded : null;
  } catch (err) {
    console.warn('[prospection-crm] undecodable mailto:', err);
    return null;
  }
}

/** The page's own address after redirects: <base>, canonical, og:url, else the requested URL. */
function pageBase(doc: Document, requested: string): string {
  const candidates = [
    doc.querySelector('base[href]')?.getAttribute('href'),
    doc.querySelector('link[rel~="canonical"][href]')?.getAttribute('href'),
    doc.querySelector('meta[property="og:url"][content]')?.getAttribute('content'),
  ];
  for (const c of candidates) {
    if (!c) continue;
    try {
      const u = new URL(c, requested);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
    } catch (err) {
      console.warn('[prospection-crm] unusable base url:', c, err);
    }
  }
  return requested;
}

/** Same site: the host without "www.". */
export const siteHost = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

/**
 * The page's text, one text node after another with a space between them.
 * 🪤 `textContent` glues blocks: on synacktiv.com "… 27 69" then "csirt@…"
 * became the address "69csirt@synacktiv.com" (measured 2026-11-03).
 */
export function visibleText(root: Node | null | undefined): string {
  if (!root) return '';
  const parts: string[] = [];
  const walker = root.ownerDocument!.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const v = n.nodeValue;
    if (v && v.trim()) parts.push(v);
  }
  return parts.join(' ');
}

export function extractPage(html: string, requestedUrl: string, pack: SitePack): PageFacts {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const base = pageBase(doc, requestedUrl);
  // The host never says where a redirect landed (cyllene.com → cyllene-solution.com,
  // measured): the page's own canonical address is the other host that counts.
  const hosts = new Set([siteHost(requestedUrl), siteHost(base)]);
  const emails = new Set<string>();
  const phones = new Set<string>();
  let protectedEmails = 0;
  const legal = new Set<string>();
  const contact = new Set<string>();

  for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href') ?? '';
    if (/^mailto:/i.test(href)) {
      const e = cleanEmail(href);
      if (e) emails.add(e);
      continue;
    }
    if (/^tel:/i.test(href)) {
      pack.findPhones(decodeURIComponent(href.slice(4))).forEach((p) => phones.add(p));
      continue;
    }
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      // An href that is not a URL is not a link to follow: skipping it is the answer.
      continue;
    }
    if (!/^https?:$/.test(url.protocol) || !hosts.has(url.hostname.replace(/^www\./, ''))) continue;
    url.hash = '';
    url.protocol = 'https:';
    const words = fold(`${a.textContent ?? ''} ${decodeURIComponent(url.pathname)}`);
    if (pack.legalPageWords.some((w) => words.includes(w))) legal.add(url.href);
    else if (pack.contactPageWords.some((w) => words.includes(w))) contact.add(url.href);
  }

  for (const el of Array.from(doc.querySelectorAll('[data-cfemail]'))) {
    const e = decodeCfEmail(el.getAttribute('data-cfemail') ?? '');
    if (e && cleanEmail(e)) emails.add(cleanEmail(e)!);
    else protectedEmails++;
  }

  // The visible text, scripts and styles out: what a person reading the page sees.
  doc.querySelectorAll('script, style, noscript, template').forEach((n) => n.remove());
  const text = deobfuscate(visibleText(doc.body));
  for (const m of text.matchAll(EMAIL_RE)) {
    const e = cleanEmail(m[0]);
    if (e) emails.add(e);
  }
  pack.findPhones(text).forEach((p) => phones.add(p));

  return {
    base,
    emails: [...emails],
    protectedEmails,
    phones: [...phones],
    registryIds: pack.findRegistryIds(text),
    legalLinks: [...legal],
    contactLinks: [...contact],
  };
}

/** Mailboxes that are a function in any language; a pack adds its own. */
const GENERIC = ['contact', 'info', 'infos', 'information', 'hello', 'hi', 'office', 'sales', 'support', 'admin', 'team', 'jobs', 'careers', 'press', 'marketing', 'billing', 'accounting', 'hr', 'partners', 'noreply', 'no-reply', 'service', 'customer', 'client', 'clients'];

/**
 * A person's address has the shape of a name ("claire.martin", "c-martin").
 * Measured on real sites: "adv@", "sav@", "csirt@" are functions, so a single
 * word is a function unless nothing says otherwise. Function words of a pack
 * win over the shape ("service.client").
 */
export function mailboxKind(email: string, pack: SitePack): 'generic' | 'personal' {
  const local = email.split('@')[0];
  if ([...GENERIC, ...pack.genericMailboxes].some((w) => local === w || local.split(/[._-]/).includes(w))) return 'generic';
  return /^[a-z]{1,}[._-][a-z]{2,}$/.test(local) ? 'personal' : 'generic';
}

/** An address on another domain than the site's (the host, a group sibling): shown apart. */
export function isOtherDomain(email: string, siteUrl: string): boolean {
  const domain = email.split('@')[1] ?? '';
  const host = siteHost(siteUrl);
  return !(domain === host || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`));
}
