import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const lookup = vi.fn();
const keyPresent = { value: true };
const pages: Record<string, string> = {};
vi.mock('../data/host', async (importOriginal) => {
  const real = await importOriginal<typeof import('../data/host')>();
  return {
    ...real,
    inShell: () => true,
    placesKeyState: async () => ({ present: keyPresent.value, savedAt: keyPresent.value ? 1 : null, seal: 'sealed' }),
    placesLookup: (...a: unknown[]) => lookup(...a),
    fetchSitePage: async (url: string) => {
      if (!(url in pages)) throw new Error('NETWORK');
      return { status: 200, body: pages[url], contentType: 'text/html' };
    },
  };
});

import { SiteSection } from './SiteSection';
import { APIFY_KEY_EVENT } from '../data/host';
import { useBook } from '../data/useBook';
import type { FolderIO } from '../data/folderStore';
import { defaultSettings, findPipeline } from '../model/pipeline';
import { fromHit } from '../model/prospect';

afterEach(() => { lookup.mockReset(); localStorage.clear(); keyPresent.value = true; });

function setup() {
  const files: Record<string, string> = {};
  const base = fromHit({ country: 'FR', registryId: '849239587', name: 'SNAPDESK', city: 'PARIS', postalCode: '75010', officers: [] },
    findPipeline(defaultSettings(), 'partners'), 'registry.FR');
  files['/book/prospects/fr-849239587.json'] = JSON.stringify(base);
  const io: FolderIO = {
    mkdir: async () => ({ success: true }),
    readDir: async (p) => ({ success: true, files: Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => ({ name: f.slice(p.length + 1).split('/')[0], path: f, isDirectory: false })) }),
    readFile: async (p) => (p in files ? { success: true, content: files[p] } : { success: false }),
    writeFile: async (p, c) => { files[p] = c; return { success: true }; },
  };
  localStorage.setItem('prospection_crm_folder', '/book');
  function Harness() {
    const book = useBook(io, true);
    const p = book.prospects.get('fr-849239587');
    return book.status.kind === 'ready' && p ? <SiteSection book={book} prospect={p} /> : <p>wait</p>;
  }
  render(<Harness />);
  return () => JSON.parse(files['/book/prospects/fr-849239587.json']);
}

// The sheet mounts after the registry read: under a full `pnpm -r test` the default
// 1 s wait for its button was missed once (2.2.0 release gate, 2026-11-08).
describe('Google Maps through Apify, on the sheet', () => {
  it('a key saved in Settings while the sheet is open shows the button at once', async () => {
    keyPresent.value = false;
    setup();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: 'Look it up on Google Maps' })).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent(APIFY_KEY_EVENT, { detail: true })); });
    expect(await screen.findByRole('button', { name: 'Look it up on Google Maps' })).toBeInTheDocument();
  });

  it('sends the name and the town, keeps the answer as proposals, the website only once verified', async () => {
    lookup.mockResolvedValue({ kind: 'found', lookedUpAt: '2026-11-03T10:00:00Z',
      place: { title: 'Snapdesk', phone: '01 02 03 04 05', website: 'https://snapdesk.fr/', mapsUrl: 'https://maps.google.com/?cid=1' } });
    pages['https://snapdesk.fr/'] = '<body><a href="/mentions-legales">Mentions légales</a></body>';
    pages['https://snapdesk.fr/mentions-legales'] = '<body>RCS Paris 849 239 587</body>';
    const saved = setup();

    fireEvent.click(await screen.findByRole('button', { name: 'Look it up on Google Maps' }, { timeout: 5000 }));
    await screen.findByText('Snapdesk');
    expect(lookup).toHaveBeenCalledWith('SNAPDESK', '75010 PARIS, France', 'en');
    expect(saved().placesLookup.found).toMatchObject({ title: 'Snapdesk', phone: '01 02 03 04 05' });
    // Nothing copied on its own.
    expect(saved().phone).toBeUndefined();
    expect(saved().website).toBeUndefined();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use' })); });
    expect(saved().phone).toBe('01 02 03 04 05');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Read this one' })); });
    await waitFor(() => expect(saved().siteRead?.verified).toBe(true));
    expect(saved().website).toBe('https://snapdesk.fr/');
  });

  it('a namesake site that does not carry the SIREN never becomes the website', async () => {
    lookup.mockResolvedValue({ kind: 'found', lookedUpAt: '2026-11-03T10:00:00Z', place: { title: 'Snapdesk Bakery', website: 'https://snap-bakery.fr/' } });
    pages['https://snap-bakery.fr/'] = '<body>Snapdesk Bakery, SIREN 732 829 320</body>';
    const saved = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Look it up on Google Maps' }, { timeout: 5000 }));
    const read = await screen.findByRole('button', { name: 'Read this one' });
    await act(async () => { fireEvent.click(read); });
    await waitFor(() => expect(saved().siteRead).toBeDefined());
    expect(saved().siteRead.verified).toBe(false);
    expect(saved().website).toBeUndefined();
  });

  it('a refusal is said with its own words', async () => {
    lookup.mockRejectedValue(new Error('NO_CREDIT'));
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Look it up on Google Maps' }, { timeout: 5000 }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The Apify account has no credit left.');
  });
});
