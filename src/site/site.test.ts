import { describe, expect, it } from 'vitest';
import { FR_SITE, findFrPhones, findSirens, isValidSiren } from '../countries/fr/site';
import { decodeCfEmail, deobfuscate, extractPage, isOtherDomain, mailboxKind } from './extract';
import { guessDomains, findSite, nameSlugs } from './guess';
import { normalizeSiteUrl, readSite, SiteReadAborted, type FetchPage } from './readSite';

const SIREN = '849239587';

const HOME = `<html><head><link rel="canonical" href="https://www.snapdesk.fr/"></head><body>
  <a href="/mentions-legales">Mentions légales</a>
  <a href="/nous-contacter">Contact</a>
  <a href="https://twitter.com/snapdesk">Twitter</a>
  <a href="mailto:Contact@SnapDesk.fr?subject=Hi">Écrire</a>
  <a href="tel:+33478000000">Appeler</a>
  <img src="logo@2x.png" alt="">
  <script>var x = "hidden@script.fr";</script>
</body></html>`;
const LEGAL = `<html><body><h1>Mentions légales</h1><p>SNAPDESK SAS, RCS Lyon 849 239 587, SIRET 849 239 587 00012.</p>
  <p>Directeur de la publication : claire.martin [at] snapdesk [dot] fr</p>
  <span class="__cf_email__" data-cfemail="${cf('rgpd@snapdesk.fr')}">[email protected]</span></body></html>`;

/** Encode the way Cloudflare does, to test the decoder on a real shape. */
function cf(email: string, key = 0x2a): string {
  return [key, ...[...email].map((c) => c.charCodeAt(0) ^ key)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function site(pages: Record<string, string | number>): FetchPage & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const p = pages[url];
    if (p === undefined) throw new Error('NETWORK');
    if (typeof p === 'number') throw new Error(`HTTP_${p}`);
    return { status: 200, body: p, contentType: 'text/html; charset=utf-8' };
  }) as FetchPage & { calls: string[] };
  f.calls = calls;
  return f;
}

describe('French ids and phones', () => {
  it('checks the SIREN checksum', () => {
    expect(isValidSiren(SIREN)).toBe(true);
    expect(isValidSiren('849239588')).toBe(false);
    expect(isValidSiren('356000000')).toBe(true);
  });

  it('finds a SIREN spaced, inside a SIRET, never inside a longer number', () => {
    expect(findSirens('RCS 849 239 587')).toEqual([SIREN]);
    expect(findSirens('SIRET 84923958700012')).toEqual([SIREN]);
    expect(findSirens('order 1849239587')).toEqual([]);
  });

  it('normalises phones and ignores id digits', () => {
    expect(findFrPhones('Tél. +33 (0)4 78 00 00 00 ou 04.78.00.00.01')).toEqual(['04 78 00 00 00', '04 78 00 00 01']);
    expect(findFrPhones('SIRET 84923958700012')).toEqual([]);
  });
});

describe('extractPage', () => {
  it('reads mailto, tel and same-site legal/contact links, not scripts nor image names', () => {
    const f = extractPage(HOME, 'https://snapdesk.fr/', FR_SITE);
    expect(f.emails).toEqual(['contact@snapdesk.fr']);
    expect(f.phones).toEqual(['04 78 00 00 00']);
    // Relative links resolve against the canonical address, the site without "www." is one site.
    expect(f.legalLinks).toEqual(['https://www.snapdesk.fr/mentions-legales']);
    expect(f.contactLinks).toEqual(['https://www.snapdesk.fr/nous-contacter']);
  });

  it('reads obfuscated and Cloudflare-protected addresses and the registry id', () => {
    const f = extractPage(LEGAL, 'https://snapdesk.fr/mentions-legales', FR_SITE);
    expect(f.emails.sort()).toEqual(['claire.martin@snapdesk.fr', 'rgpd@snapdesk.fr']);
    expect(f.registryIds).toEqual([SIREN]);
  });

  it('never glues two blocks into a fabricated address (measured on synacktiv.com)', () => {
    const html = '<body><p>Tel 09 71 18 27 69</p><a href="/x">csirt@x.com</a><div>contact</div><div>info@x.fr</div></body>';
    const f = extractPage(html, 'https://x.com/', FR_SITE);
    expect(f.emails.sort()).toEqual(['csirt@x.com', 'info@x.fr']);
    expect(f.phones).toEqual(['09 71 18 27 69']);
  });

  it('de-obfuscation and cfemail on their own', () => {
    expect(deobfuscate('a (arobase) b (point) fr')).toBe('a@b.fr');
    expect(decodeCfEmail(cf('x@y.fr'))).toBe('x@y.fr');
    expect(decodeCfEmail('zz')).toBeNull();
  });

  it('tells a function mailbox from a person', () => {
    expect(mailboxKind('contact@x.fr', FR_SITE)).toBe('generic');
    expect(mailboxKind('accueil@x.fr', FR_SITE)).toBe('generic');
    expect(mailboxKind('claire.martin@x.fr', FR_SITE)).toBe('personal');
    // Measured on real sites: single words are functions.
    expect(mailboxKind('adv@x.fr', FR_SITE)).toBe('generic');
    expect(mailboxKind('csirt@x.fr', FR_SITE)).toBe('generic');
    expect(mailboxKind('service.client@x.fr', FR_SITE)).toBe('generic');
    expect(isOtherDomain('contact@scaleway.com', 'https://synacktiv.com/')).toBe(true);
    expect(isOtherDomain('a@mail.synacktiv.com', 'https://www.synacktiv.com/')).toBe(false);
  });
});

describe('readSite', () => {
  it('home then legal then contact, verified by the SIREN, a 404 is a line', async () => {
    const f = site({
      'https://snapdesk.fr/': HOME,
      'https://www.snapdesk.fr/mentions-legales': LEGAL,
      'https://www.snapdesk.fr/nous-contacter': 404,
    });
    const r = await readSite('https://snapdesk.fr/', SIREN, FR_SITE, f, { now: new Date('2026-11-03T10:00:00Z') });
    expect(f.calls).toEqual(['https://snapdesk.fr/', 'https://www.snapdesk.fr/mentions-legales', 'https://www.snapdesk.fr/nous-contacter']);
    expect(r.verified).toBe(true);
    expect(r.pages.map((p) => p.status)).toEqual(['ok', 'ok', 'HTTP_404']);
    expect(r.emails).toEqual([
      { value: 'contact@snapdesk.fr', kind: 'generic', source: 'https://snapdesk.fr/' },
      { value: 'rgpd@snapdesk.fr', kind: 'generic', source: 'https://www.snapdesk.fr/mentions-legales' },
      { value: 'claire.martin@snapdesk.fr', kind: 'personal', source: 'https://www.snapdesk.fr/mentions-legales' },
    ]);
  });

  it('a phone read on the legal notice is marked and listed after the others', async () => {
    const f = site({
      'https://x.fr/': '<body><a href="/mentions-legales">Mentions légales</a><a href="/contact">Contact</a></body>',
      'https://x.fr/mentions-legales': '<body>RCS 849 239 587 · Hébergeur : 01 84 13 00 00</body>',
      'https://x.fr/contact': '<body>Appelez le 04 78 00 00 00</body>',
    });
    const r = await readSite('https://x.fr/', SIREN, FR_SITE, f);
    expect(r.phones).toEqual([
      { value: '04 78 00 00 00', source: 'https://x.fr/contact' },
      { value: '01 84 13 00 00', source: 'https://x.fr/mentions-legales', legalPage: true },
    ]);
  });

  it('another company\'s SIREN does not verify', async () => {
    const f = site({ 'https://snapdesk.fr/': HOME, 'https://www.snapdesk.fr/mentions-legales': LEGAL });
    expect((await readSite('https://snapdesk.fr/', '732829320', FR_SITE, f)).verified).toBe(false);
  });

  it('a site that does not answer is a result with its reason, never a throw', async () => {
    const r = await readSite('https://down.fr/', SIREN, FR_SITE, site({}));
    expect(r).toMatchObject({ verified: false, emails: [], pages: [{ url: 'https://down.fr/', status: 'NETWORK' }, { url: 'https://www.down.fr/', status: 'NETWORK' }] });
  });

  it('retries the home page with www. when the bare domain does not answer', async () => {
    const f = site({ 'https://www.snapdesk.fr/': HOME, 'https://www.snapdesk.fr/mentions-legales': LEGAL });
    const r = await readSite('https://snapdesk.fr/', SIREN, FR_SITE, f, { maxExtraPages: 1 });
    expect(r.pages.map((p) => `${p.url} ${p.status}`)).toEqual([
      'https://snapdesk.fr/ NETWORK', 'https://www.snapdesk.fr/ ok', 'https://www.snapdesk.fr/mentions-legales ok',
    ]);
    expect(r.verified).toBe(true);
    expect(r.url).toBe('https://www.snapdesk.fr/');
  });

  it('never reads more than three pages after the home page', async () => {
    const links = Array.from({ length: 8 }, (_, i) => `<a href="/contact-${i}">Contact</a>`).join('');
    const f = site({ 'https://x.fr/': `<body>${links}</body>` });
    await readSite('https://x.fr/', SIREN, FR_SITE, f);
    expect(f.calls).toHaveLength(4);
  });

  it('normalises what the person typed', () => {
    expect(normalizeSiteUrl('snapdesk.fr')).toBe('https://snapdesk.fr/');
    expect(normalizeSiteUrl('http://snapdesk.fr/a#b')).toBe('https://snapdesk.fr/a');
    expect(normalizeSiteUrl('not a site')).toBeNull();
    expect(normalizeSiteUrl('ftp://x.fr')).toBeNull();
  });
});

describe('finding the site', () => {
  it('builds domains from the name without legal forms', () => {
    expect(nameSlugs('SNAP DESK SAS', FR_SITE)).toEqual(['snapdesk', 'snap-desk', 'snap']);
    expect(guessDomains('SNAPDESK (SNAPDESK)', FR_SITE)).toEqual(['https://snapdesk.fr/', 'https://snapdesk.com/', 'https://snapdesk.eu/']);
  });

  it('skips a namesake, and a redirect to the canonical site is followed and named', async () => {
    const f = site({
      'https://snapdesk.fr/': '<body>Another Snapdesk, SIREN 732 829 320</body>',
      // snapdesk.com redirects to www.snapdesk.fr: the page's canonical says so.
      'https://snapdesk.com/': HOME,
      'https://www.snapdesk.fr/mentions-legales': LEGAL,
    });
    const g = await findSite('SNAPDESK', SIREN, FR_SITE, f);
    expect(g.tried.map((x) => x.outcome)).toEqual(['unverified', 'verified']);
    expect(g.found?.url).toBe('https://www.snapdesk.fr/');
  });

  it('the outcome is the home page as finally reached, after the www. retry', async () => {
    const f = site({ 'https://www.snapdesk.fr/': '<body>Snapdesk</body>', 'https://www.snapdesk.com/': 405 });
    const heard: string[] = [];
    const g = await findSite('SNAPDESK', SIREN, FR_SITE, f, { onTry: (t) => heard.push(t.outcome) });
    expect(g.tried.map((x) => x.outcome)).toEqual(['probable', 'HTTP_405', 'NETWORK']);
    expect(heard).toEqual(['probable', 'HTTP_405', 'NETWORK']);
  });

  it('a missed guess costs its home and ONE legal page, never the full read', async () => {
    const home = '<body><a href="/mentions-legales">Mentions</a><a href="/contact">Contact</a><a href="/cgv">CGV</a></body>';
    const f = site({ 'https://snapdesk.fr/': home, 'https://snapdesk.fr/mentions-legales': '<body>nothing</body>', 'https://snapdesk.fr/cgv': '<body>x</body>', 'https://snapdesk.fr/contact': '<body>x</body>' });
    await findSite('SNAPDESK', SIREN, FR_SITE, f);
    expect(f.calls.filter((u) => u.startsWith('https://snapdesk.fr/'))).toEqual(['https://snapdesk.fr/', 'https://snapdesk.fr/mentions-legales']);
  });

  it('an abort stops between two pages', async () => {
    const ctrl = new AbortController();
    const f = site({});
    const g = findSite('SNAPDESK', SIREN, FR_SITE, f, { signal: ctrl.signal, onTry: () => ctrl.abort() });
    await expect(g).rejects.toBeInstanceOf(SiteReadAborted);
    expect(f.calls).toEqual(['https://snapdesk.fr/', 'https://www.snapdesk.fr/']);
  });

  it('nothing carrying the SIREN = nothing found, every try said', async () => {
    const g = await findSite('SNAPDESK', SIREN, FR_SITE, site({ 'https://snapdesk.fr/': '<body>Another Snapdesk, SIREN 732 829 320</body>' }));
    expect(g.found).toBeUndefined();
    expect(g.tried.map((x) => x.outcome)).toEqual(['unverified', 'NETWORK', 'NETWORK']);
  });

  it('a guessed domain with the SIREN on its legal page is found', async () => {
    const f = site({ 'https://snapdesk.com/': '<body><a href="/mentions-legales">Mentions</a></body>', 'https://snapdesk.com/mentions-legales': LEGAL });
    const g = await findSite('SNAPDESK', SIREN, FR_SITE, f);
    expect(g.found?.url).toBe('https://snapdesk.com/');
    expect(g.tried.map((x) => x.outcome)).toEqual(['NETWORK', 'verified']);
  });
});
