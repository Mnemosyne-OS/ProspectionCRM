/**
 * A running autopilot keeps running while the person looks at another tab
 * (doc 198 §17). Found by the cold verification: the screen used to unmount
 * on a tab change and its cleanup aborted the run with no word on screen.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../model/pipeline';

const { files, io } = vi.hoisted(() => {
  const files: Record<string, string> = {};
  const io = {
    mkdir: async () => ({ success: true }),
    readDir: async (p: string) => ({ success: true, files: Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => ({ name: f.slice(p.length + 1).split('/')[0], path: f, isDirectory: false })) }),
    readFile: async (p: string) => (p in files ? { success: true, content: files[p] } : { success: false }),
    writeFile: async (p: string, c: string) => { files[p] = c; return { success: true }; },
  };
  return { files, io };
});

vi.mock('../data/host', async (importOriginal) => {
  const real = await importOriginal<typeof import('../data/host')>();
  return { ...real, inShell: () => true, hostIO: io, placesKeyState: async () => ({ present: false, savedAt: null, seal: 'sealed' }), fetchSitePage: async () => { throw new Error('NETWORK'); } };
});

import App from '../App';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

const page = (n: number) => ({
  results: [{ siren: n === 1 ? '111111111' : '222222222', nom_raison_sociale: `CO ${n} SAS`, activite_principale: '62.02A', siege: { departement: '69' } }],
  total_results: 50,
});

describe('autopilot and the tab bar', () => {
  it('keeps running while the person looks at the pipeline, and its journal is still there on return', async () => {
    // No offer: scoring and drafts off, so the run needs no model.
    files['/book/settings.json'] = JSON.stringify({ ...defaultSettings(), icps: [{ id: 'i1', name: 'ESN', description: 'ESN', country: 'FR', updatedAt: '2026-11-03T10:00:00Z', criteria: { sectorCodes: ['62.02A'], sizeBands: [], regionCodes: [], companyCategories: [], legalFormIds: [], labelIds: [] } }] });
    localStorage.setItem('prospection_crm_folder', '/book');
    let release: (() => void) | null = null;
    const fetchMock = vi.fn(async (input: string | URL) => {
      const n = Number(new URL(String(input)).searchParams.get('page') ?? '1');
      if (n === 1) await new Promise<void>((r) => { release = r; });
      return new Response(JSON.stringify(page(n)));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Ideal client' }));
    const launch = await screen.findByRole('button', { name: 'Launch' });
    await act(async () => { await Promise.resolve(); });
    expect(launch).toBeEnabled();
    fireEvent.click(launch);

    fireEvent.click(screen.getByRole('tab', { name: 'Pipeline' }));
    await act(async () => { release!(); await new Promise((r) => setTimeout(r, 50)); });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(Object.keys(files).filter((f) => f.includes('/prospects/')).sort()).toEqual(['/book/prospects/fr-111111111.json', '/book/prospects/fr-222222222.json']);
    fireEvent.click(screen.getByRole('tab', { name: 'Ideal client' }));
    expect(await screen.findByText(/^Done: 2 added/)).toBeInTheDocument();
  });

  it('an ICP applied from its screen fills the search, its regions included', async () => {
    files['/book/settings.json'] = JSON.stringify({ ...defaultSettings(), icps: [{ id: 'i2', name: 'Rhône', description: 'ESN', country: 'FR', updatedAt: '2026-11-03T10:00:00Z', criteria: { sectorCodes: ['62.02A'], sizeBands: [], regionCodes: ['69', '42'], companyCategories: [], legalFormIds: [], labelIds: [] } }] });
    localStorage.setItem('prospection_crm_folder', '/book');
    const fetchMock = vi.fn(async (_input: string | URL) => new Response(JSON.stringify({ results: [], total_results: 0 })));
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Ideal client' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Fill the search with it' }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Search' })); });
    const url = new URL(String(fetchMock.mock.calls.at(-1)![0]));
    expect(url.searchParams.get('departement')).toBe('69,42');
  });
});
