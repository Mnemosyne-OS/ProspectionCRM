import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../data/host', async (importOriginal) => {
  const real = await importOriginal<typeof import('../data/host')>();
  return { ...real, inShell: () => true, fetchSitePage: async () => { throw new Error('NETWORK'); } };
});

import { IcpView } from './IcpView';
import { useBook } from '../data/useBook';
import type { FolderIO } from '../data/folderStore';
import { defaultSettings, withText } from '../model/pipeline';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

function setup(infer: (prompt: string) => Promise<string>, onApply = vi.fn(), offer = 'Mnemosyne OS pour intégrateurs') {
  const files: Record<string, string> = { '/book/settings.json': JSON.stringify(offer ? withText(defaultSettings(), 'offer', offer) : defaultSettings()) };
  const io: FolderIO = {
    mkdir: async () => ({ success: true }),
    readDir: async (p) => ({ success: true, files: Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => ({ name: f.slice(p.length + 1).split('/')[0], path: f, isDirectory: false })) }),
    readFile: async (p) => (p in files ? { success: true, content: files[p] } : { success: false }),
    writeFile: async (p, c) => { files[p] = c; return { success: true }; },
  };
  localStorage.setItem('prospection_crm_folder', '/book');
  function Harness() {
    const book = useBook(io, true);
    return book.status.kind === 'ready' ? <IcpView book={book} onApply={onApply} onShowBoard={() => {}} infer={infer} embedded /> : <p>wait</p>;
  }
  render(<Harness />);
  return { files, onApply };
}

const ICP_ANSWER = '{"sectorCodes":["62.02A","62.01Z"],"sizeBands":["10-49","50-249"],"companyCategories":["sme"],"legalForms":["sas"],"labels":[],"areas":["R84"],"regions":[],"turnoverMin":null,"turnoverMax":null,"why":"Des ESN PME en Auvergne-Rhône-Alpes."}';

describe('the ICP screen', () => {
  it('turns a description into criteria, saves it, fills the search with it', async () => {
    const infer = vi.fn(async (_prompt: string) => ICP_ANSWER);
    const { files, onApply } = setup(infer);
    fireEvent.change(await screen.findByLabelText(/Trade, size, region/), { target: { value: 'ESN de 20 à 200 personnes en Auvergne-Rhône-Alpes' } });
    fireEvent.change(screen.getByLabelText('Name of this profile'), { target: { value: 'ESN ARA' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn it into criteria' }));
    expect(await screen.findByText('Des ESN PME en Auvergne-Rhône-Alpes.')).toBeInTheDocument();
    // The whole nomenclature and the offer went to the model.
    expect(infer.mock.calls[0][0]).toContain('99.00Z');
    expect(infer.mock.calls[0][0]).toContain('Mnemosyne OS pour intégrateurs');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save this profile' })); });
    const saved = JSON.parse(files['/book/settings.json']).icps;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ name: 'ESN ARA', criteria: { sectorCodes: ['62.02A', '62.01Z'], companyCategories: ['sme'], legalFormIds: ['sas'] } });
    expect(saved[0].criteria.regionCodes).toContain('69');

    fireEvent.click(screen.getByRole('button', { name: 'Fill the search with it' }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ sectorCodes: ['62.02A', '62.01Z'], sizeBands: ['10-49', '50-249'] }));
  });

  it('the autopilot adds the best scored companies to the book, with their score', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      results: [
        { siren: '111111111', nom_raison_sociale: 'GOOD SAS', activite_principale: '62.02A', siege: { departement: '69' } },
        { siren: '222222222', nom_raison_sociale: 'WEAK SAS', activite_principale: '62.02A', siege: { departement: '69' } },
        { siren: '333333333', nom_raison_sociale: 'OPPOSED SAS', activite_principale: '62.02A', opposition_diffusion_commerciale: true, siege: {} },
      ],
      total_results: 3,
    }))));
    const infer = vi.fn(async (prompt: string) => {
      if (prompt.includes('Ideal Customer Profile')) return ICP_ANSWER;
      if (prompt.includes('first e-mail')) return '{"subject":"Bonjour","body":"Une question."}';
      return '{"scores":[{"id":"111111111","score":5,"reason":"ESN PME du Rhône"},{"id":"222222222","score":2,"reason":"hors cible"}]}';
    });
    const { files } = setup(infer);
    fireEvent.change(await screen.findByLabelText(/Trade, size, region/), { target: { value: 'ESN' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn it into criteria' }));
    await screen.findByText('Des ESN PME en Auvergne-Rhône-Alpes.');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Launch' })); });
    await screen.findByText(/^Done: 1 added/);
    const good = JSON.parse(files['/book/prospects/fr-111111111.json']);
    expect(good.qualification).toMatchObject({ score: 5, reason: 'ESN PME du Rhône' });
    expect(good.draft).toMatchObject({ subject: 'Bonjour' });
    expect(files['/book/prospects/fr-222222222.json']).toBeUndefined();
    expect(files['/book/prospects/fr-333333333.json']).toBeUndefined();
    await waitFor(() => expect(infer.mock.calls.some((c) => String(c[0]).includes('OPPOSED'))).toBe(false));
  });

  it('cannot launch before the criteria can run, and the page count stays within 8', async () => {
    setup(vi.fn(async () => ICP_ANSWER));
    const launch = await screen.findByRole('button', { name: 'Launch' });
    expect(launch).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Trade, size, region/), { target: { value: 'ESN' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn it into criteria' }));
    await screen.findByText('Des ESN PME en Auvergne-Rhône-Alpes.');
    expect(launch).toBeEnabled();
    const pages = screen.getByLabelText('Registry pages (25 each)') as HTMLInputElement;
    fireEvent.change(pages, { target: { value: '40' } });
    expect(pages.value).toBe('8');
  });

  it('without an offer, scoring and drafts are off and drawn off', async () => {
    setup(vi.fn(async () => ICP_ANSWER), vi.fn(), '');
    for (const name of ['Score by fit', 'Draft messages']) {
      const tile = await screen.findByRole('button', { name });
      expect(tile).toBeDisabled();
      expect(tile).not.toHaveClass('chosen');
    }
    expect(screen.getByText(/Without scoring, the first companies found are added/)).toBeInTheDocument();
  });

  it('the reasons of a former build never stay beside new criteria, nor beside a hand edit', async () => {
    const infer = vi.fn(async (_prompt: string) => ICP_ANSWER);
    setup(infer);
    fireEvent.change(await screen.findByLabelText(/Trade, size, region/), { target: { value: 'ESN' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn it into criteria' }));
    await screen.findByText('Des ESN PME en Auvergne-Rhône-Alpes.');
    infer.mockResolvedValueOnce(ICP_ANSWER.replace(/,"why":"[^"]*"/, ''));
    fireEvent.click(screen.getByRole('button', { name: 'Turn it into criteria' }));
    await waitFor(() => expect(screen.queryByText('Des ESN PME en Auvergne-Rhône-Alpes.')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Turn it into criteria' }));
    await screen.findByText('Des ESN PME en Auvergne-Rhône-Alpes.');
    fireEvent.change(screen.getAllByLabelText('Add an area')[0], { target: { value: '75' } });
    expect(screen.queryByText('Des ESN PME en Auvergne-Rhône-Alpes.')).toBeNull();
  });
});
