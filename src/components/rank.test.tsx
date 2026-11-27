import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const hostInfer = vi.fn();
vi.mock('../data/host', async (importOriginal) => {
  const real = await importOriginal<typeof import('../data/host')>();
  return { ...real, inShell: () => true, infer: (...a: unknown[]) => hostInfer(...a) };
});

import { SearchView } from './SearchView';
import { useBook } from '../data/useBook';
import type { FolderIO } from '../data/folderStore';
import { defaultSettings, withText } from '../model/pipeline';

const row = (siren: string, name: string, extra: Record<string, unknown> = {}) => ({
  siren, nom_raison_sociale: name, activite_principale: '62.01Z', tranche_effectif_salarie: '11', siege: { departement: '69' }, ...extra,
});

afterEach(() => { vi.unstubAllGlobals(); hostInfer.mockReset(); localStorage.clear(); });

describe('sort a page by fit', () => {
  it('sends only contactable companies, sorts by the scores, shows them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      results: [row('111111111', 'LOW SAS'), row('222222222', 'OPPOSED SAS', { opposition_diffusion_commerciale: true }), row('333333333', 'HIGH SAS')],
      total_results: 3,
    }))));
    hostInfer.mockResolvedValue('{"scores":[{"id":"111111111","score":2,"reason":"far"},{"id":"333333333","score":5,"reason":"close"}]}');

    const files: Record<string, string> = { '/book/settings.json': JSON.stringify(withText(defaultSettings(), 'offer', 'Mnemosyne OS pour intégrateurs')) };
    const io: FolderIO = {
      mkdir: async () => ({ success: true }),
      readDir: async (p) => ({ success: true, files: Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => ({ name: f.slice(p.length + 1).split('/')[0], path: f, isDirectory: false })) }),
      readFile: async (p) => (p in files ? { success: true, content: files[p] } : { success: false }),
      writeFile: async (p, c) => { files[p] = c; return { success: true }; },
    };
    localStorage.setItem('prospection_crm_folder', '/book');
    function Harness() {
      const book = useBook(io, true);
      return book.status.kind === 'ready' ? <SearchView book={book} onOpen={() => {}} /> : <p>wait</p>;
    }
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Search' }));
    await screen.findByText('HIGH SAS');

    fireEvent.click(screen.getByRole('button', { name: 'Sort by fit' }));
    await waitFor(() => expect(screen.getAllByText(/★/).length).toBe(2));

    const prompt = hostInfer.mock.calls[0][0] as string;
    expect(prompt).toContain('[id 111111111]');
    expect(prompt).toContain('[id 333333333]');
    expect(prompt).not.toContain('OPPOSED');
    const names = [...document.querySelectorAll('.hit-main strong')].map((e) => e.textContent);
    expect(names).toEqual(['HIGH SAS', 'LOW SAS', 'OPPOSED SAS']);
  });

  it('a page the model scored only in part says so, never shown as complete', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ results: [row('111111111', 'LOW SAS'), row('333333333', 'HIGH SAS')], total_results: 2 }))));
    hostInfer.mockResolvedValue('{"scores":[{"id":"333333333","score":5,"reason":"close"}]}');
    const files: Record<string, string> = { '/book/settings.json': JSON.stringify(withText(defaultSettings(), 'offer', 'Mnemosyne OS pour intégrateurs')) };
    const io: FolderIO = {
      mkdir: async () => ({ success: true }),
      readDir: async (p) => ({ success: true, files: Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => ({ name: f.slice(p.length + 1).split('/')[0], path: f, isDirectory: false })) }),
      readFile: async (p) => (p in files ? { success: true, content: files[p] } : { success: false }),
      writeFile: async (p, c) => { files[p] = c; return { success: true }; },
    };
    localStorage.setItem('prospection_crm_folder', '/book');
    function Harness() {
      const book = useBook(io, true);
      return book.status.kind === 'ready' ? <SearchView book={book} onOpen={() => {}} /> : <p>wait</p>;
    }
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Search' }));
    await screen.findByText('HIGH SAS');
    fireEvent.click(screen.getByRole('button', { name: 'Sort by fit' }));
    expect(await screen.findByText('1 scored; 1 company the model did not score stays in registry order.')).toBeInTheDocument();
  });
});
