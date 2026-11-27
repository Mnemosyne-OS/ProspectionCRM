/**
 * Rules the cold verification found held by no test (doc 198 receipt):
 * an opposed company's box stays greyed in the shell, a follow-up is "in the
 * agenda" only when the host reported it, an unreadable settings.json is
 * never overwritten.
 */
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const agenda = vi.fn();
vi.mock('../data/host', async (importOriginal) => {
  const real = await importOriginal<typeof import('../data/host')>();
  return { ...real, inShell: () => true, addFollowUpToAgenda: (...a: unknown[]) => agenda(...a), placesKeyState: async () => ({ present: false, savedAt: null, seal: 'sealed' }) };
});

import { SearchView } from './SearchView';
import { ProspectSheet } from './ProspectSheet';
import { useBook } from '../data/useBook';
import type { FolderIO } from '../data/folderStore';
import { defaultSettings, findPipeline } from '../model/pipeline';
import { fromHit } from '../model/prospect';

afterEach(() => { vi.unstubAllGlobals(); agenda.mockReset(); localStorage.clear(); });

function memoryIO(files: Record<string, string> = {}): FolderIO & { files: Record<string, string> } {
  return {
    files,
    mkdir: async () => ({ success: true }),
    readDir: async (p) => ({ success: true, files: Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => ({ name: f.slice(p.length + 1).split('/')[0], path: f, isDirectory: false })) }),
    readFile: async (p) => (p in files ? { success: true, content: files[p] } : { success: false }),
    writeFile: async (p, c) => { files[p] = c; return { success: true }; },
  };
}

describe('guards', () => {
  it('in the shell, with a book, an opposed company still cannot be ticked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      results: [{ siren: '222222222', nom_raison_sociale: 'OPPOSED SAS', activite_principale: '62.01Z', opposition_diffusion_commerciale: true, siege: {} },
        { siren: '111111111', nom_raison_sociale: 'OPEN SAS', activite_principale: '62.01Z', siege: {} }], total_results: 2,
    }))));
    const io = memoryIO();
    localStorage.setItem('prospection_crm_folder', '/book');
    function Harness() {
      const book = useBook(io, true);
      return book.status.kind === 'ready' ? <SearchView book={book} onOpen={() => {}} /> : <p>wait</p>;
    }
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Search' }));
    await screen.findByText('OPPOSED SAS');
    expect(screen.getByLabelText('Pick OPPOSED SAS')).toBeDisabled();
    expect(screen.getByLabelText('Pick OPEN SAS')).toBeEnabled();
  });

  it('a follow-up the agenda did not take is said to be in the book only', async () => {
    agenda.mockResolvedValue(0);
    const io = memoryIO();
    const base = fromHit({ country: 'FR', registryId: '849239587', name: 'SNAPDESK', officers: [] }, findPipeline(defaultSettings(), 'partners'), 'registry.FR');
    io.files['/book/prospects/fr-849239587.json'] = JSON.stringify(base);
    localStorage.setItem('prospection_crm_folder', '/book');
    function Harness() {
      const book = useBook(io, true);
      const p = book.prospects.get('fr-849239587');
      return book.status.kind === 'ready' && p ? <ProspectSheet book={book} prospect={p} onClose={() => {}} /> : <p>wait</p>;
    }
    render(<Harness />);
    fireEvent.change(await screen.findByLabelText('Follow-up'), { target: { value: '2026-11-10' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Plan' })); });
    await screen.findByText('Saved in the book only: the agenda did not take it.');
    const saved = JSON.parse(io.files['/book/prospects/fr-849239587.json']);
    expect(saved.followUp).toEqual({ date: '2026-11-10' });
  });

  it('two clicks on Plan before the agenda answers make one agenda event', async () => {
    let answer: (n: number) => void = () => {};
    agenda.mockImplementation(() => new Promise<number>((r) => { answer = r; }));
    const io = memoryIO();
    const base = fromHit({ country: 'FR', registryId: '849239587', name: 'SNAPDESK', officers: [] }, findPipeline(defaultSettings(), 'partners'), 'registry.FR');
    io.files['/book/prospects/fr-849239587.json'] = JSON.stringify(base);
    localStorage.setItem('prospection_crm_folder', '/book');
    function Harness() {
      const book = useBook(io, true);
      const p = book.prospects.get('fr-849239587');
      return book.status.kind === 'ready' && p ? <ProspectSheet book={book} prospect={p} onClose={() => {}} /> : <p>wait</p>;
    }
    render(<Harness />);
    fireEvent.change(await screen.findByLabelText('Follow-up'), { target: { value: '2026-11-10' } });
    const plan = screen.getByRole('button', { name: 'Plan' });
    act(() => { fireEvent.click(plan); fireEvent.click(plan); });
    await act(async () => { answer(1); });
    expect(agenda).toHaveBeenCalledTimes(1);
  });

  it('an unreadable settings.json is left as it is and never overwritten', async () => {
    const io = memoryIO({ '/book/settings.json': 'not json {' });
    localStorage.setItem('prospection_crm_folder', '/book');
    const { result } = renderHook(() => useBook(io, true));
    await waitFor(() => expect(result.current.status.kind).toBe('ready'));
    expect(result.current.settingsUnreadable).toBe(true);
    expect(io.files['/book/settings.json']).toBe('not json {');
    await expect(result.current.saveBookSettings(defaultSettings())).rejects.toThrow('SETTINGS_UNREADABLE');
    expect(io.files['/book/settings.json']).toBe('not json {');
  });
});
