/**
 * A probable site (doc 198 §18.11): it names the company without carrying its
 * registry id. It is kept to be shown, and NOTHING read on it is used before
 * the person confirms it.
 */
import { describe, expect, it } from 'vitest';
import { FR_PACK } from '../countries/fr';
import { proposedEmail, proposedPhone } from '../model/outreach';
import { STARTER_PIPELINES } from '../model/pipeline';
import { confirmSite, fromHit, normalizeProspect, probableSite, rejectSite, siteUsable } from '../model/prospect';
import { findSite } from './guess';
import { namedOn, readSite, type FetchedPage } from './readSite';

const pack = FR_PACK.site;
const page = (body: string): FetchedPage => ({ status: 200, body, contentType: 'text/html' });
const site = (pages: Record<string, string>) => async (url: string) => {
  if (!(url in pages)) throw new Error('NETWORK');
  return page(pages[url]);
};

const HOME = '<html><body><h1>I-Lunch traiteur</h1><p>Livraison de plateaux repas à Aubervilliers. contact@ilunch.com 01 23 45 67 89</p></body></html>';

describe('do these pages name the company', () => {
  it('every word of the name must be there, legal forms aside', () => {
    expect(namedOn('Bienvenue chez Snap Desk, à Lyon', { name: 'SNAP DESK SAS' }, pack)).toBe('name');
    expect(namedOn('Bienvenue chez Snap, à Lyon', { name: 'SNAP DESK SAS' }, pack)).toBeUndefined();
  });

  it('its town on the page too is the stronger sign', () => {
    expect(namedOn('Snap Desk, 3 rue des Lilas, 69003 Lyon', { name: 'SNAP DESK', city: 'LYON' }, pack)).toBe('nameAndCity');
    expect(namedOn('Snap Desk, Paris', { name: 'SNAP DESK', city: 'LYON' }, pack)).toBe('name');
  });

  it('🚨 a name of short words only proves nothing: no probable site on three letters', () => {
    expect(namedOn('ABC SAS, la boutique', { name: 'ABC SAS' }, pack)).toBeUndefined();
    expect(namedOn('', { name: 'SAS' }, pack)).toBeUndefined();
  });

  it('accents and case do not matter', () => {
    expect(namedOn('PÂTISSERIE DÉLICE à Orléans', { name: 'Patisserie Delice', city: 'ORLEANS' }, pack)).toBe('nameAndCity');
  });
});

describe('reading and finding', () => {
  it('a site with the registry id is verified, and is not called probable', async () => {
    const read = await readSite('https://ilunch.com/', '827971904', pack, site({ 'https://ilunch.com/': `${HOME}<p>RCS 827 971 904</p>` }), { company: { name: 'I-LUNCH' } });
    expect(read.verified).toBe(true);
    expect(read.named).toBeUndefined();
  });

  it('a site that names the company without its id is read as probable, never as verified', async () => {
    const read = await readSite('https://ilunch.com/', '827971904', pack, site({ 'https://ilunch.com/': HOME }), { company: { name: 'I-LUNCH', city: 'AUBERVILLIERS' } });
    expect(read.verified).toBe(false);
    expect(read.named).toBe('nameAndCity');
  });

  it("🚨 a site that names the company but carries ANOTHER firm's registry id is a namesake: never probable", async () => {
    const namesake = `${HOME}<p>RCS Paris 732 829 320</p>`;
    const read = await readSite('https://ilunch.com/', '827971904', pack, site({ 'https://ilunch.com/': namesake }), { company: { name: 'I-LUNCH', city: 'AUBERVILLIERS' } });
    expect(read.verified).toBe(false);
    expect(read.named).toBeUndefined();
    const got = await findSite('I-LUNCH', '827971904', pack, site({ 'https://ilunch.com/': namesake }));
    expect(got.probable).toBeUndefined();
  });

  it('the finder keeps the best probable site when none is verified, the town beating the name alone', async () => {
    const pages = {
      'https://ilunch.fr/': '<html><body><h1>I-Lunch</h1><p>Une cantine à Nantes.</p></body></html>',
      'https://ilunch.com/': HOME,
    };
    const got = await findSite('I-LUNCH', '827971904', pack, site(pages), { city: 'AUBERVILLIERS' });
    expect(got.found).toBeUndefined();
    expect(got.probable?.url).toBe('https://ilunch.com/');
    expect(got.tried.filter((t) => t.outcome === 'probable').map((t) => t.url).sort()).toEqual(['https://ilunch.com/', 'https://ilunch.fr/']);
  });

  it('a live site that does not name the company is no probable site', async () => {
    const got = await findSite('I-LUNCH', '827971904', pack, site({ 'https://ilunch.fr/': '<html><body><h1>Domaine à vendre</h1></body></html>' }));
    expect(got.probable).toBeUndefined();
    expect(got.tried.find((t) => t.url === 'https://ilunch.fr/')?.outcome).toBe('unverified');
  });

  it('a verified site wins over any probable one', async () => {
    const pages = { 'https://ilunch.fr/': HOME, 'https://ilunch.com/': `${HOME}<p>SIREN 827971904</p>` };
    const got = await findSite('I-LUNCH', '827971904', pack, site(pages));
    expect(got.found?.url).toBe('https://ilunch.com/');
  });
});

describe('🚨 nothing of a probable site is used before the person confirms', () => {
  const base = fromHit({ country: 'FR', registryId: '827971904', name: 'I-LUNCH', officers: [] }, STARTER_PIPELINES[0], 'registry.FR');
  const read = {
    at: '2026-11-24T10:00:00.000Z', url: 'https://ilunch.com/', verified: false, named: 'name' as const, pages: [],
    emails: [{ value: 'contact@ilunch.com', kind: 'generic' as const, source: 'https://ilunch.com/' }],
    phones: [{ value: '+33123456789', source: 'https://ilunch.com/' }],
  };
  const p = { ...base, siteRead: read };

  it('no address, no number, and the site is not the website', () => {
    expect(proposedEmail(p)).toBeUndefined();
    expect(proposedPhone(p)).toBeUndefined();
    expect(siteUsable(p)).toBe(false);
    expect(probableSite(p)?.url).toBe('https://ilunch.com/');
    expect(p.website).toBeUndefined();
  });

  it('« this is their site »: its address and number are proposed, it becomes the website, and it is dated', () => {
    const yes = confirmSite(p, new Date('2026-11-24T12:00:00Z'));
    expect(proposedEmail(yes)).toBe('contact@ilunch.com');
    expect(proposedPhone(yes)).toBe('+33123456789');
    expect(yes.website).toBe('https://ilunch.com/');
    expect(yes.siteRead?.confirmedAt).toBe('2026-11-24T12:00:00.000Z');
    // Never said « verified »: the registry id was not found on it.
    expect(yes.siteRead?.verified).toBe(false);
    expect(probableSite(yes)).toBeUndefined();
  });

  it('a website the person typed is never replaced by a confirmed one', () => {
    expect(confirmSite({ ...p, website: 'https://autre.fr/' }).website).toBe('https://autre.fr/');
  });

  it('« not them »: the read is gone with everything it held', () => {
    const no = rejectSite(p);
    expect(no.siteRead).toBeUndefined();
    expect(proposedEmail(no)).toBeUndefined();
  });

  it('confirming or rejecting does nothing to a verified site', () => {
    const verified = { ...base, siteRead: { ...read, verified: true, named: undefined } };
    expect(confirmSite(verified)).toBe(verified);
    expect(rejectSite(verified)).toBe(verified);
  });

  it('the confirmation survives the file: read back, the site is still usable', () => {
    const back = normalizeProspect(JSON.parse(JSON.stringify(confirmSite(p))))!;
    expect(back.siteRead).toMatchObject({ named: 'name', verified: false });
    expect(siteUsable(back)).toBe(true);
    const waiting = normalizeProspect(JSON.parse(JSON.stringify(p)))!;
    expect(probableSite(waiting)?.named).toBe('name');
  });
});
