import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { useBook } from '../data/useBook';
import { BoardView } from './BoardView';
import { ProspectSheet } from './ProspectSheet';
import type { FolderIO } from '../data/folderStore';
import { defaultSettings, findPipeline } from '../model/pipeline';
import type { CompanyHit } from '../countries/types';
import { fromHit, setContact } from '../model/prospect';

const OPEN = { siren: '111111111', nom_raison_sociale: 'OPEN SAS', activite_principale: '62.01Z', tranche_effectif_salarie: '11', siege: { departement: '69', libelle_commune: 'LYON' } };
const OPPOSED = { ...OPEN, siren: '222222222', nom_raison_sociale: 'OPPOSED SAS', opposition_diffusion_commerciale: true };
const ELSEWHERE = { ...OPEN, siren: '333333333', nom_raison_sociale: 'FAR SAS', siege: { departement: '67', libelle_commune: 'STRASBOURG' } };

afterEach(() => vi.unstubAllGlobals());

describe('search screen, outside the shell', () => {
  it('shows every hit with what stops it, and nothing can be saved', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ results: [OPEN, OPPOSED, ELSEWHERE], total_results: 3 }))));
    render(<App />);
    expect(screen.getByText('Outside Mnemosyne: search works, nothing can be saved.')).toBeInTheDocument();
    // Free early access, licence later (2026-11-26): the chip is in the top bar from the first screen.
    expect(screen.getByRole('link', { name: 'Free early access · Licence required soon' }).getAttribute('href')).toBe('https://mnemosyne-os.io/licence');
    // The app opens on the campaign (doc 198 §18); the search is its own tab.
    fireEvent.click(screen.getByRole('tab', { name: 'Search' }));

    fireEvent.change(screen.getAllByLabelText('Add an area')[0], { target: { value: '69' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    await screen.findByText('OPEN SAS');
    expect(screen.getByText('OPPOSED SAS')).toBeInTheDocument();
    expect(screen.getByText('Refuses prospecting')).toBeInTheDocument();
    expect(screen.getByText('Out of area')).toBeInTheDocument();
    // No host: no box can be ticked, the reason is said.
    expect(screen.getByLabelText('Pick OPEN SAS')).toBeDisabled();
    expect(screen.getByText('Open ProspectionCRM in Mnemosyne to save companies.')).toBeInTheDocument();
  });

  it('only the campaign is a fixed stage: the other tabs keep the page as their scroller (§18.6)', () => {
    const { container } = render(<App />);
    const app = container.querySelector('.app')!;
    expect(app).toHaveClass('on-stage');
    fireEvent.click(screen.getByRole('tab', { name: 'Search' }));
    expect(app).not.toHaveClass('on-stage');
    fireEvent.click(screen.getByRole('tab', { name: 'Campaign' }));
    expect(app).toHaveClass('on-stage');
  });

  it('a registry failure is said, never an empty result', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 429 })));
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Search' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many searches at once');
  });
});

describe('useBook.addHits', () => {
  function memoryIO(): FolderIO & { files: Record<string, string> } {
    const files: Record<string, string> = {};
    return {
      files,
      mkdir: async () => ({ success: true }),
      readDir: async (p) => ({ success: true, files: Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => ({ name: f.slice(p.length + 1), path: f, isDirectory: false })) }),
      readFile: async (p) => (p in files ? { success: true, content: files[p] } : { success: false }),
      writeFile: async (p, c) => { files[p] = c; return { success: true }; },
    };
  }

  it('reads the site from the sheet: verified, a note typed meanwhile survives, Use copies an address', async () => {
    const io = memoryIO();
    const base = fromHit({ country: 'FR', registryId: '849239587', name: 'SNAPDESK', officers: [] }, findPipeline(defaultSettings(), 'partners'), 'registry.FR');
    io.files['/book/prospects/fr-849239587.json'] = JSON.stringify(setContact(base, 'website', 'snapdesk.fr'));
    localStorage.setItem('prospection_crm_folder', '/book');

    let releaseHome!: () => void;
    const homeHeld = new Promise<void>((r) => { releaseHome = r; });
    const pages: Record<string, string> = {
      'https://snapdesk.fr/': '<body><a href="/mentions-legales">Mentions légales</a><a href="mailto:contact@snapdesk.fr">x</a></body>',
      'https://snapdesk.fr/mentions-legales': '<body>RCS Lyon 849 239 587</body>',
    };
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const target = new URL(input, 'http://dev').searchParams.get('url') ?? '';
      if (target === 'https://snapdesk.fr/') await homeHeld;
      return target in pages
        ? new Response(pages[target], { headers: { 'content-type': 'text/html' } })
        : new Response('', { status: 502, headers: { 'x-relay-error': 'NETWORK' } });
    }));

    function Harness() {
      const book = useBook(io, true);
      const p = book.prospects.get('fr-849239587');
      return book.status.kind === 'ready' && p ? <ProspectSheet book={book} prospect={p} onClose={() => {}} /> : <p>wait</p>;
    }
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Read the site' }));
    expect(await screen.findByText('Reading, one page after another…')).toBeInTheDocument();

    // While the home page is held, a note is added from the same sheet.
    fireEvent.change(screen.getByLabelText('What was said or done'), { target: { value: 'called, call back Monday' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); });
    await act(async () => { releaseHome(); });

    expect(await screen.findByText(/Verified: 849239587 is on the site/)).toBeInTheDocument();
    const saved = () => JSON.parse(io.files['/book/prospects/fr-849239587.json']);
    expect(saved().activities.map((a: { text: string }) => a.text)).toEqual(['called, call back Monday']);
    expect(saved().siteRead).toMatchObject({ verified: true, emails: [{ value: 'contact@snapdesk.fr', kind: 'generic' }] });
    expect(saved().website).toBe('snapdesk.fr');
    // Found addresses are proposals: nothing in the contact field until Use.
    expect(saved().email).toBeUndefined();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use' })); });
    expect(saved().email).toBe('contact@snapdesk.fr');

    // Do not contact: the addresses read on its site leave the file.
    await act(async () => { fireEvent.click(screen.getByRole('radio', { name: 'Do not contact' })); });
    expect(saved().siteRead).toBeUndefined();
    localStorage.clear();
  });

  it('writes the addable, counts the refused and the already-in, writes no opposed company', async () => {
    const io = memoryIO();
    localStorage.setItem('prospection_crm_folder', '/book');
    const { result } = renderHook(() => useBook(io, true));
    await waitFor(() => expect(result.current.status.kind).toBe('ready'));
    const hit = (id: string, optedOut = false): CompanyHit => ({ country: 'FR', registryId: id, name: id, officers: [], ...(optedOut ? { optedOut } : {}) });
    const pipeline = findPipeline(defaultSettings(), 'partners');

    let out;
    await act(async () => { out = await result.current.addHits([hit('111111111'), hit('222222222', true)], pipeline, 'registry.FR'); });
    expect(out).toEqual({ added: 1, alreadyIn: 0, refused: 1, failed: 0, addedIds: ['fr-111111111'] });
    await act(async () => { out = await result.current.addHits([hit('111111111')], pipeline, 'registry.FR'); });
    expect(out).toEqual({ added: 0, alreadyIn: 1, refused: 0, failed: 0, addedIds: [] });
    expect(Object.keys(io.files).filter((f) => f.includes('/prospects/'))).toEqual(['/book/prospects/fr-111111111.json']);

    // The board shows the company on the first stage of its pipeline.
    const board = render(<BoardView book={result.current} onOpen={() => {}} />);
    const column = screen.getByRole('region', { name: 'Spotted' });
    expect(column).toHaveTextContent('111111111');
    board.unmount();

    // The sheet shows where it stands, its source and its registry id; a move is written to disk.
    const p = result.current.prospects.get('fr-111111111')!;
    render(<ProspectSheet book={result.current} prospect={p} onClose={() => {}} />);
    expect(screen.getByRole('radio', { name: 'Prospects' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/Source: French company registry/)).toBeInTheDocument();
    expect(screen.getByText('SIREN')).toBeInTheDocument();
    await act(async () => { fireEvent.change(screen.getByLabelText('Stage'), { target: { value: 'demo' } }); });
    expect(JSON.parse(io.files['/book/prospects/fr-111111111.json']).stageId).toBe('demo');
    localStorage.clear();
  });
});
