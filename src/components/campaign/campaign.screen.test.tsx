/**
 * The campaign stage, end to end, against a book in memory, a registry served
 * by a stubbed fetch and a model that answers what the test wrote (doc 198 §18).
 * jsdom draws no canvas: the map's own drawing is checked in a browser.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../data/host', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../data/host')>();
  // The model picker asks the host for its models on mount: an empty, quiet list here (its own test covers it).
  return { ...real, inShell: () => true, fetchSitePage: async () => { throw new Error('NETWORK'); }, openExternal: vi.fn(async () => {}), listModels: async () => ({ app: {}, local: [] }) };
});

import { CampaignView } from './CampaignView';
import { useBook } from '../../data/useBook';
import type { FolderIO } from '../../data/folderStore';
import { defaultSettings, STARTER_PIPELINES } from '../../model/pipeline';
import { fromHit, setLifecycle } from '../../model/prospect';
import { markSent, type InboundAnswer, type MailDoor, type OutgoingMessage, type SendNext } from '../../model/outreach';
import type { CostLine } from '../../model/callCost';
import { InferFailure } from '../../data/host';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

const ICP = '{"sectorCodes":["69.20Z"],"sizeBands":["10-49"],"companyCategories":[],"legalForms":["sas"],"labels":[],"areas":["R11"],"regions":[],"turnoverMin":null,"turnoverMax":null,"why":"Des cabinets comptables de taille moyenne."}';
const RANK = '{"scores":[{"id":"111111111","score":5,"reason":"Un cabinet de la bonne taille."},{"id":"333333333","score":2,"reason":"Trop petit."}]}';
const DRAFT = '{"subject":"Vos pièces clients","body":"Bonjour,\\nUne question ?"}';
const SCRIPT = '{"opening":"Bonjour, ici Tony.","points":["Un argument"],"objections":[],"close":"Jeudi ?"}';

const registryPage = {
  results: [
    { siren: '111111111', nom_raison_sociale: 'GOOD AUDIT', activite_principale: '69.20Z', siege: { departement: '69', libelle_commune: 'LYON', latitude: '45.76', longitude: '4.84' } },
    { siren: '222222222', nom_raison_sociale: 'REFUSES CONSEIL', activite_principale: '69.20Z', opposition_diffusion_commerciale: true, siege: { departement: '69', latitude: '45.77', longitude: '4.85' } },
    { siren: '333333333', nom_raison_sociale: 'SMALL COMPTA', activite_principale: '69.20Z', siege: { departement: '38', latitude: '45.18', longitude: '5.72' } },
  ],
  total_results: 3,
};

function setup(offer?: string, already: Record<string, string> = {}, mail?: MailDoor, rank: string = RANK, cost?: (prompt: string) => CostLine[] | null, recordId?: string) {
  const files: Record<string, string> = { '/book/settings.json': JSON.stringify({ ...defaultSettings(), ...(offer ? { offer } : {}) }), ...already };
  /** Turned on by a test: the folder refuses every write from then on. */
  const disk = { refuses: false };
  const io: FolderIO = {
    mkdir: async () => ({ success: true }),
    readDir: async (p) => ({ success: true, files: Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => ({ name: f.slice(p.length + 1).split('/')[0], path: f, isDirectory: false })) }),
    readFile: async (p) => (p in files ? { success: true, content: files[p] } : { success: false }),
    writeFile: async (p, c) => { if (disk.refuses) return { success: false, error: 'DISK_FULL' }; files[p] = c; return { success: true }; },
  };
  localStorage.setItem('prospection_crm_folder', '/book');
  const infer = vi.fn(async (prompt: string) => (
    prompt.includes('Ideal Customer Profile') ? ICP
      : prompt.includes('Score each company') ? rank
      : prompt.includes('phone call') ? SCRIPT : DRAFT
  ));
  const fetchMock = vi.fn(async (_input: string | URL) => new Response(JSON.stringify(registryPage)));
  vi.stubGlobal('fetch', fetchMock);
  const onOpenRecord = vi.fn();
  function Harness() {
    const book = useBook(io, true);
    return book.status.kind === 'ready' ? <CampaignView book={book} onOpenRecord={onOpenRecord} embedded {...(mail ? { mail } : {})} {...(recordId ? { recordId } : {})}
      {...(cost ? { inferCosted: async (p: string) => ({ text: await infer(p), cost: cost(p) }) } : { infer })} /> : <p>wait</p>;
  }
  render(<Harness />);
  return { files, infer, fetchMock, disk, onOpenRecord };
}

const say = async (label: RegExp | string, text: string) => {
  fireEvent.change(await screen.findByLabelText(label), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};
const prospect = (files: Record<string, string>, siren: string) => JSON.parse(files[`/book/prospects/fr-${siren}.json`]);

async function upToScan(s: ReturnType<typeof setup>) {
  await say('The product or service to sell?', 'Une mémoire documentaire locale');
  await say(/The ideal client/, 'Cabinets comptables de 10 à 50 personnes');
  fireEvent.click(await screen.findByRole('button', { name: 'The whole country (France)' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Analyse' }));
  expect(await screen.findByText('Des cabinets comptables de taille moyenne.')).toBeInTheDocument();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Scan the zone' })); });
  await screen.findByRole('button', { name: 'Sort by fit' });
  return s;
}

describe('what the model calls really cost (§18.8)', () => {
  const analyse = async () => {
    await say('The product or service to sell?', 'Une mémoire documentaire locale');
    await say(/The ideal client/, 'Cabinets comptables de 10 à 50 personnes');
    fireEvent.click(await screen.findByRole('button', { name: 'The whole country (France)' }));
    expect(document.querySelector('.cost-note')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Analyse' }));
    await screen.findByText('Des cabinets comptables de taille moyenne.');
  };

  it('nothing before the first call ends, then what the analysis was debited', async () => {
    setup(undefined, {}, undefined, RANK, () => [{ kind: 'credits', usd: 0.0012 }]);
    await analyse();
    expect(await screen.findByText('1 model call · $0.0012 debited from your credits')).toBeInTheDocument();
  });

  it('🚨 a model that says nothing of its cost is « no amount known », never an amount', async () => {
    setup();
    await analyse();
    expect(await screen.findByText('1 model call · 1 with no amount known')).toBeInTheDocument();
    expect(document.querySelector('.cost-note')?.textContent).not.toContain('$');
  });

  it('each step has its own line: the sort on the person\'s own key is said « about », apart from the analysis', async () => {
    const lines = (prompt: string): CostLine[] => (prompt.includes('Score each company') ? [{ kind: 'ownKey', usd: 0.03 }] : [{ kind: 'local' }]);
    await upToScan(setup(undefined, {}, undefined, RANK, lines));
    expect(screen.getByText('1 model call · 1 on this machine')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sort by fit' })); });
    await screen.findByRole('button', { name: 'Sort again' });
    expect(await screen.findByText('1 model call · about $0.03 on your own key')).toBeInTheDocument();
    // Sorting again starts the line again: it says this run, not the two together.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sort again' })); });
    await waitFor(() => expect(screen.getByText('1 model call · about $0.03 on your own key')).toBeInTheDocument());
    expect(screen.queryByText(/2 model calls/)).not.toBeInTheDocument();
  });

  it('🚨 a call that failed is still counted, with the debit the host reported for it', async () => {
    const s = setup(undefined, {}, undefined, RANK, () => [{ kind: 'credits', usd: 0.001 }]);
    await upToScan(s);
    s.infer.mockImplementationOnce(async () => { throw new InferFailure('LLM_TIMEOUT', [{ kind: 'credits', usd: 0.004 }]); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sort by fit' })); });
    expect(await screen.findByText('1 model call · $0.004 debited from your credits')).toBeInTheDocument();
  });

  it('a call that failed with no word of its cost is one call with no amount known', async () => {
    const s = await upToScan(setup());
    s.infer.mockImplementationOnce(async () => { throw new Error('LLM_TIMEOUT'); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sort by fit' })); });
    const results = screen.getByRole('region', { name: 'Companies' }).closest('section')!;
    await waitFor(() => expect(within(results).getByText('1 model call · 1 with no amount known')).toBeInTheDocument());
  });
});

describe('an analysis the model could not finish (seen in the app, 2026-11-24)', () => {
  const brief = async () => {
    await say('The product or service to sell?', 'Une mémoire documentaire locale');
    await say(/The ideal client/, 'Cabinets comptables de 10 à 50 personnes');
    fireEvent.click(await screen.findByRole('button', { name: 'The whole country (France)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Analyse' }));
  };

  it('🚨 an answer cut in its sector list still gives its sectors, and says what was not read', async () => {
    const s = setup();
    s.infer.mockImplementationOnce(async () => '{"sectorCodes":["69.20Z","69.10Z","70.2');
    await brief();
    expect(await screen.findByRole('button', { name: 'Remove 69.20Z' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove 69.10Z' })).toBeInTheDocument();
    expect(screen.getByText("The model's answer was cut: the list of sectors may be incomplete, and the company size was not read.")).toBeInTheDocument();
    // The scan can run on what was read.
    expect(screen.getByRole('button', { name: 'Scan the zone' })).toBeEnabled();
  });

  it('🚨 a sector list that never ended gives no chips: the failure is said, and the sectors can be chosen by hand', async () => {
    const s = setup();
    const runaway = `{"sectorCodes":[${Array.from({ length: 170 }, (_, i) => `"${String(10 + (i % 80)).padStart(2, '0')}.${String(i % 100).padStart(2, '0')}Z"`).join(',')},"99.9`;
    s.infer.mockImplementationOnce(async () => runaway);
    await brief();
    expect(await screen.findByRole('alert')).toHaveTextContent('The analysis failed: The model listed sectors without stopping, then was cut. Try again, or choose the sectors by hand.');
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument();
    expect(screen.queryByText(/RUNAWAY_LIST/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pick the sectors by hand' })).toBeInTheDocument();
  });

  it('a batch of the sort the model was stopped in shows its scores and says the others have none', async () => {
    const s = await upToScan(setup());
    s.infer.mockImplementationOnce(async () => '{"scores":[{"id":"111111111","score":5,"reason":"Un cabinet de la bonne taille."},{"id":"333333333","sc');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sort by fit' })); });
    await screen.findByRole('button', { name: 'Sort again' });
    expect(screen.getByText('The model was stopped during a batch: the companies it scored are kept, the others have no score.')).toBeInTheDocument();
    // Not « a batch was not sorted »: it was, as far as the model got.
    expect(screen.queryByText(/A batch was not sorted/)).not.toBeInTheDocument();
    const list = screen.getByRole('region', { name: 'Companies' });
    expect(within(list).getByRole('checkbox', { name: 'Keep GOOD AUDIT' })).toBeChecked();
  });

  it('an answer with no object in it is said in words, never as a code', async () => {
    const s = setup();
    s.infer.mockImplementationOnce(async () => 'I am sorry, I cannot list sectors.');
    await brief();
    expect(await screen.findByRole('alert')).toHaveTextContent('The analysis failed: The model did not answer in the expected form. Try again or rephrase.');
    expect(screen.queryByText(/NOT_JSON/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('the campaign stage', () => {
  it('asks three questions, then one model call turns them into criteria the person can trim', async () => {
    const { infer } = setup();
    await say('The product or service to sell?', 'Une mémoire documentaire locale');
    await say(/The ideal client/, 'Cabinets comptables de 10 à 50 personnes');
    // Nothing was asked of the model while the questions were answered.
    expect(infer).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'The whole country (France)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Analyse' }));
    expect(await screen.findByText('Des cabinets comptables de taille moyenne.')).toBeInTheDocument();
    expect(infer).toHaveBeenCalledTimes(1);
    expect(infer.mock.calls[0][0]).toContain('Une mémoire documentaire locale');
    expect(infer.mock.calls[0][0]).toContain('Cabinets comptables de 10 à 50 personnes');

    // Every chip removed: nothing is left to scan with. The legal form the model also
    // answered has no chip, so it is not a hidden filter that would keep the scan runnable.
    fireEvent.click(screen.getByRole('button', { name: 'Remove 69.20Z' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove 10-49' }));
    expect(screen.getByRole('button', { name: 'Scan the zone' })).toBeDisabled();
  });

  it('the zone the person chose wins over the region the model read', async () => {
    const { fetchMock } = await upToScan(setup());
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    // The model answered Île-de-France (R11); the person said the whole country.
    expect(url.searchParams.has('departement')).toBe(false);
    expect(url.searchParams.get('activite_principale')).toBe('69.20Z');
  });

  it('a changed answer asks for the analysis again instead of reusing the old one', async () => {
    setup();
    await say('The product or service to sell?', 'Une mémoire documentaire locale');
    await say(/The ideal client/, 'Cabinets comptables');
    fireEvent.click(await screen.findByRole('button', { name: 'The whole country (France)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Analyse' }));
    await screen.findByText('Des cabinets comptables de taille moyenne.');
    fireEvent.click(screen.getByRole('button', { name: 'Cabinets comptables' }));
    await say(/The ideal client/, 'Cabinets d\'avocats');
    expect(screen.queryByText('Des cabinets comptables de taille moyenne.')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Analyse' })).toBeInTheDocument();
  });

  it('scans, sorts, and keeps only what the person ticked: never the opposed company', async () => {
    const { files, infer } = await upToScan(setup());
    const list = screen.getByRole('region', { name: 'Companies' });
    expect(within(list).getByText('REFUSES CONSEIL')).toBeInTheDocument();
    expect(within(list).getByRole('checkbox', { name: 'Keep REFUSES CONSEIL' })).toBeDisabled();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sort by fit' })); });
    await screen.findByRole('button', { name: 'Sort again' });
    // The opposed company never reached the model.
    const rankPrompt = infer.mock.calls.find((c) => c[0].includes('Score each company'))![0];
    expect(rankPrompt).toContain('GOOD AUDIT');
    expect(rankPrompt).not.toContain('REFUSES CONSEIL');
    // Best first, and only the best is ticked.
    const names = within(list).getAllByRole('listitem').map((li) => li.querySelector('strong')?.textContent);
    expect(names).toEqual(['GOOD AUDIT', 'SMALL COMPTA', 'REFUSES CONSEIL']);
    expect(within(list).getByRole('checkbox', { name: 'Keep GOOD AUDIT' })).toBeChecked();
    expect(within(list).getByRole('checkbox', { name: 'Keep SMALL COMPTA' })).not.toBeChecked();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Keep 1 company' })); });
    await waitFor(() => expect(Object.keys(files).filter((f) => f.includes('/prospects/'))).toEqual(['/book/prospects/fr-111111111.json']));
    expect(prospect(files, '111111111').qualification).toMatchObject({ score: 5, reason: 'Un cabinet de la bonne taille.' });
    // The offer typed in the chat is the book's offer when Settings had none, and the profile is saved.
    const settings = JSON.parse(files['/book/settings.json']);
    expect(settings.offer).toBe('Une mémoire documentaire locale');
    expect(settings.icps[0].criteria.sectorCodes).toEqual(['69.20Z']);
  });

  it('a score the model gave with no reason never enters the book: the company is kept, its score is not', async () => {
    const noReason = '{"scores":[{"id":"111111111","score":5,"reason":"Un cabinet de la bonne taille."},{"id":"333333333","score":4}]}';
    const { files } = await upToScan(setup(undefined, {}, undefined, noReason));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sort by fit' })); });
    await screen.findByRole('button', { name: 'Sort again' });
    const list = screen.getByRole('region', { name: 'Companies' });
    const small = within(list).getByRole('checkbox', { name: 'Keep SMALL COMPTA' });
    if (!(small as HTMLInputElement).checked) fireEvent.click(small);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Keep 2 companies' })); });
    await waitFor(() => expect(Object.keys(files).filter((f) => f.includes('/prospects/'))).toHaveLength(2));
    await waitFor(() => expect(prospect(files, '111111111').qualification).toMatchObject({ score: 5 }));
    expect(prospect(files, '333333333').qualification).toBeUndefined();
  });

  it('one click writes for 25 companies at most: the button says 25 when 26 wait', async () => {
    const waiting = Object.fromEntries(Array.from({ length: 26 }, (_, i) => {
      const siren = String(600000000 + i);
      return [`/book/prospects/fr-${siren}.json`, JSON.stringify(fromHit({ country: 'FR', registryId: siren, name: `WAITING ${i}`, officers: [] }, STARTER_PIPELINES[1], 'registry.FR'))];
    }));
    setup('Mnemosyne OS', waiting);
    const outbox = await screen.findByRole('region', { name: 'Sending and follow-up' });
    fireEvent.click(within(outbox).getByRole('button', { name: /Sending and follow-up/ }));
    expect(within(outbox).getAllByText('To write')).toHaveLength(26);
    expect(within(outbox).getByRole('button', { name: 'Write for 25 companies' })).toBeEnabled();
  });

  it('🚨 one list is open at a time, and a click on a row opens the note beside the list (§18.6)', async () => {
    const kept = fromHit({ country: 'FR', registryId: '600000000', name: 'WAITING 0', officers: [] }, STARTER_PIPELINES[1], 'registry.FR');
    setup('Mnemosyne OS', { '/book/prospects/fr-600000000.json': JSON.stringify(kept) });
    const outbox = await screen.findByRole('region', { name: 'Sending and follow-up' });
    const chat = screen.getByRole('region', { name: 'Target' });
    const head = (region: HTMLElement, title: RegExp) => within(region).getByRole('button', { name: title });
    expect(head(chat, /^Target/)).toHaveAttribute('aria-expanded', 'true');
    expect(head(outbox, /^Sending and follow-up/)).toHaveAttribute('aria-expanded', 'false');

    // Two long lists in one column would each get a scrollbar: opening one closes the other.
    fireEvent.click(head(outbox, /^Sending and follow-up/));
    expect(head(outbox, /^Sending and follow-up/)).toHaveAttribute('aria-expanded', 'true');
    expect(head(chat, /^Target/)).toHaveAttribute('aria-expanded', 'false');

    // The note has its own column: it opens, and the list the row was clicked in stays open.
    fireEvent.click(within(outbox).getByRole('button', { name: /WAITING 0/ }));
    const note = await screen.findByRole('region', { name: 'Note' });
    expect(head(note, /^Note/)).toHaveAttribute('aria-expanded', 'true');
    expect(head(outbox, /^Sending and follow-up/)).toHaveAttribute('aria-expanded', 'true');
    // The lists share the left dock, the note is alone in the right one.
    expect(outbox.parentElement).toBe(chat.parentElement);
    expect(note.parentElement).not.toBe(outbox.parentElement);
  });

  it('🚨 the record open over the stage follows the row the person clicks: it never stays on another company', async () => {
    const two = Object.fromEntries(['600000000', '600000001'].map((siren, i) => [
      `/book/prospects/fr-${siren}.json`,
      JSON.stringify(fromHit({ country: 'FR', registryId: siren, name: `WAITING ${i}`, officers: [] }, STARTER_PIPELINES[1], 'registry.FR')),
    ]));
    const { onOpenRecord } = setup('Mnemosyne OS', two, undefined, RANK, undefined, 'fr-600000000');
    const outbox = await screen.findByRole('region', { name: 'Sending and follow-up' });
    fireEvent.click(within(outbox).getByRole('button', { name: /^Sending and follow-up/ }));
    // The same company: the record is already the right one, nothing is asked.
    fireEvent.click(within(outbox).getByRole('button', { name: /WAITING 0/ }));
    expect(onOpenRecord).not.toHaveBeenCalled();
    fireEvent.click(within(outbox).getByRole('button', { name: /WAITING 1/ }));
    expect(onOpenRecord).toHaveBeenCalledTimes(1);
    expect(onOpenRecord).toHaveBeenCalledWith('fr-600000001');
  });

  it('with no record open, a click on a row opens none', async () => {
    const one = { '/book/prospects/fr-600000000.json': JSON.stringify(fromHit({ country: 'FR', registryId: '600000000', name: 'WAITING 0', officers: [] }, STARTER_PIPELINES[1], 'registry.FR')) };
    const { onOpenRecord } = setup('Mnemosyne OS', one);
    const outbox = await screen.findByRole('region', { name: 'Sending and follow-up' });
    fireEvent.click(within(outbox).getByRole('button', { name: /^Sending and follow-up/ }));
    fireEvent.click(within(outbox).getByRole('button', { name: /WAITING 0/ }));
    expect(onOpenRecord).not.toHaveBeenCalled();
  });

  it('writes the message and the call notes, and « sent » is what the person says', async () => {
    const { files } = await upToScan(setup());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sort by fit' })); });
    await screen.findByRole('button', { name: 'Sort again' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Keep 1 company' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Write for 1 company' })); });
    await waitFor(() => expect(prospect(files, '111111111').callScript?.opening).toBe('Bonjour, ici Tony.'));
    expect(prospect(files, '111111111').draft.subject).toBe('Vos pièces clients');
    // Nothing left on its own.
    expect(prospect(files, '111111111').outreach).toBeUndefined();

    const note = screen.getByRole('region', { name: 'Note' });
    expect(within(note).getByLabelText('Subject')).toHaveValue('Vos pièces clients');
    await act(async () => { fireEvent.click(within(note).getByRole('button', { name: 'It is sent' })); });
    await waitFor(() => expect(prospect(files, '111111111').outreach?.state).toBe('sent'));
    expect(prospect(files, '111111111').stageId).toBe('contacted');
    await act(async () => { fireEvent.click(within(note).getByRole('button', { name: 'They answered' })); });
    await waitFor(() => expect(prospect(files, '111111111').outreach?.state).toBe('replied'));
  });

  it('a company kept another day and not written yet is still in the follow-up, and « do not contact » is not', async () => {
    const yesterday = fromHit({ country: 'FR', registryId: '444444444', name: 'KEPT YESTERDAY', officers: [] }, STARTER_PIPELINES[1], 'registry.FR');
    const refused = setLifecycle(fromHit({ country: 'FR', registryId: '555555555', name: 'SAID NO', officers: [] }, STARTER_PIPELINES[1], 'registry.FR'), 'doNotContact');
    setup('Mnemosyne OS', {
      '/book/prospects/fr-444444444.json': JSON.stringify(yesterday),
      '/book/prospects/fr-555555555.json': JSON.stringify(refused),
    });
    const outbox = await screen.findByRole('region', { name: 'Sending and follow-up' });
    // Closed at first: its header says where things stand. Its rows are there once opened.
    fireEvent.click(within(outbox).getByRole('button', { name: /Sending and follow-up/ }));
    expect(within(outbox).getByText('KEPT YESTERDAY')).toBeInTheDocument();
    expect(within(outbox).getByText('To write')).toBeInTheDocument();
    expect(within(outbox).queryByText('SAID NO')).not.toBeInTheDocument();
    expect(within(outbox).getByRole('button', { name: 'Write for 1 company' })).toBeEnabled();
  });

  describe('sending through the host', () => {
    /** A mail door that refuses everything; each test replaces the half it drives. */
    const noSend: MailDoor = { open: async () => { throw new Error('CANCELLED'); }, next: async () => ({ done: true, reason: 'cancelled' }), inbound: async () => ({ checked: 0, unknown: 0, received: [] }) };
    const withAddress = (siren: string, name: string, email: string) => JSON.stringify({
      ...fromHit({ country: 'FR', registryId: siren, name, officers: [] }, STARTER_PIPELINES[1], 'registry.FR'),
      email, draft: { subject: `Bonjour ${name}`, body: 'Un message.', at: '2026-11-24T09:00:00Z' },
    });
    const twoReady = () => ({
      '/book/prospects/fr-111111111.json': withAddress('111111111', 'GOOD AUDIT', 'contact@good.fr'),
      '/book/prospects/fr-222222222.json': withAddress('222222222', 'OTHER COMPTA', 'accueil@other.fr'),
    });
    const openOutbox = async () => {
      const outbox = await screen.findByRole('region', { name: 'Sending and follow-up' });
      fireEvent.click(within(outbox).getByRole('button', { name: /Sending and follow-up/ }));
      return outbox;
    };

    it('hands the host one message per company, each to its own address, and writes « sent » as the host says so', async () => {
      const open = vi.fn(async (_messages: OutgoingMessage[]) => ({ batchId: 'b1' }));
      const results: SendNext[] = [
        { done: false, id: 'fr-222222222', status: 'sent', remaining: 1 },
        { done: false, id: 'fr-111111111', status: 'unknown', remaining: 0 },
        { done: true, reason: 'unknown' },
      ];
      const next = vi.fn(async () => results.shift()!);
      const { files } = setup('Mnemosyne OS', twoReady(), { ...noSend, open, next });
      const outbox = await openOutbox();
      await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Send 2 messages' })); });
      await waitFor(() => expect(prospect(files, '111111111').outreach?.state).toBe('unknown'));
      expect(open.mock.calls[0]![0].map((m) => [m.id, m.to, m.subject, m.label]).sort()).toEqual([
        ['fr-111111111', 'contact@good.fr', 'Bonjour GOOD AUDIT', 'GOOD AUDIT'],
        ['fr-222222222', 'accueil@other.fr', 'Bonjour OTHER COMPTA', 'OTHER COMPTA'],
      ]);
      expect(prospect(files, '222222222').outreach).toMatchObject({ state: 'sent', to: 'accueil@other.fr', byHost: true });
      expect(prospect(files, '222222222').stageId).toBe('contacted');
      // The host sent it: its note offers no « it did not leave after all ». The doubt's note does.
      fireEvent.click(within(outbox).getByRole('button', { name: /OTHER COMPTA/ }));
      const sentNote = await screen.findByRole('region', { name: 'Note' });
      expect(within(sentNote).getByRole('button', { name: 'They answered' })).toBeInTheDocument();
      expect(within(sentNote).queryByRole('button', { name: 'It did not leave after all' })).not.toBeInTheDocument();
      fireEvent.click(within(outbox).getByRole('button', { name: /GOOD AUDIT/ }));
      expect(await within(screen.getByRole('region', { name: 'Note' })).findByRole('button', { name: 'It did not leave after all' })).toBeInTheDocument();
      // The doubt is said, moved nothing, and is not offered for sending again.
      expect(prospect(files, '111111111').stageId).toBe('spotted');
      expect(await within(outbox).findByText(/Stopped on a doubt/)).toBeInTheDocument();
      expect(within(outbox).getByText('May have gone')).toBeInTheDocument();
      expect(within(outbox).queryByRole('button', { name: /^Send \d/ })).not.toBeInTheDocument();
    });

    it('a company whose address field holds something that is not an address is told apart, and the others still leave', async () => {
      const open = vi.fn(async (_messages: OutgoingMessage[]) => ({ batchId: 'b1' }));
      setup('Mnemosyne OS', {
        ...twoReady(),
        '/book/prospects/fr-333333333.json': withAddress('333333333', 'TYPED WRONG', 'M. Dupont, 04 72 00 00 00'),
      }, { ...noSend, open });
      const outbox = await openOutbox();
      expect(within(outbox).getByText('address to fix: M. Dupont, 04 72 00 00 00')).toBeInTheDocument();
      await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Send 2 messages' })); });
      await waitFor(() => expect(open).toHaveBeenCalled());
      expect(open.mock.calls[0]![0].map((m) => m.to).sort()).toEqual(['accueil@other.fr', 'contact@good.fr']);
      fireEvent.click(within(outbox).getByRole('button', { name: /TYPED WRONG/ }));
      expect(await within(await screen.findByRole('region', { name: 'Note' })).findByText(/This is not an address/)).toBeInTheDocument();
    });

    it('⛔ a company already contacted another way is held back and says why; « nothing was sent » frees the one its history held', async () => {
      const open = vi.fn(async (_messages: OutgoingMessage[]) => ({ batchId: 'b1' }));
      const base = (siren: string, name: string, email: string) => JSON.parse(withAddress(siren, name, email));
      const { files } = setup('Mnemosyne OS', {
        ...twoReady(),
        // Written to from the record sheet before the campaign existed, then the card moved on the board.
        '/book/prospects/fr-333333333.json': JSON.stringify({ ...base('333333333', 'MOVED BY HAND', 'contact@moved.fr'), stageId: 'contacted' }),
        // A line the person added to the history.
        '/book/prospects/fr-444444444.json': JSON.stringify({ ...base('444444444', 'NOTED BY HAND', 'contact@noted.fr'), activities: [{ id: 'a1', at: '2026-11-12T10:00:00.000Z', kind: 'email', text: 'Premier message envoyé' }] }),
        // The same address as a company a message already left to. That one became a client since:
        // this screen no longer follows it, and the WHOLE book is still read for its address.
        '/book/prospects/fr-555555555.json': JSON.stringify({ ...markSent(base('555555555', 'GROUP HQ', 'contact@groupe.fr'), STARTER_PIPELINES[1], { channel: 'email', to: 'contact@groupe.fr' }, new Date('2026-11-20T10:00:00Z')), lifecycle: 'client' }),
        '/book/prospects/fr-666666666.json': withAddress('666666666', 'GROUP BRANCH', 'Contact@Groupe.fr'),
      }, { ...noSend, open });
      const outbox = await openOutbox();
      expect(within(outbox).getByText('contact@moved.fr · already contacted (board)')).toBeInTheDocument();
      expect(within(outbox).getByText('contact@noted.fr · already contacted (history)')).toBeInTheDocument();
      expect(within(outbox).getByText('Contact@Groupe.fr · address already written to')).toBeInTheDocument();
      expect(within(outbox).getAllByText('Held back')).toHaveLength(3);
      // Two can leave, and the count of « ready » says two, not five.
      expect(within(outbox).getByRole('button', { name: 'Send 2 messages' })).toBeEnabled();
      expect(within(outbox).getByText('Ready', { selector: '.stat .lab' }).previousElementSibling).toHaveTextContent('2');

      // The note says why, and the person's word frees the one a history line held.
      fireEvent.click(within(outbox).getByRole('button', { name: /NOTED BY HAND/ }));
      const note = await screen.findByRole('region', { name: 'Note' });
      expect(within(note).getByText(/The history already has an e-mail/)).toBeInTheDocument();
      await act(async () => { fireEvent.click(within(note).getByRole('button', { name: 'Nothing was sent' })); });
      await waitFor(() => expect(prospect(files, '444444444').contactCleared).toBeDefined());
      await act(async () => { fireEvent.click(await within(outbox).findByRole('button', { name: 'Send 3 messages' })); });
      await waitFor(() => expect(open).toHaveBeenCalled());
      expect(open.mock.calls[0]![0].map((m) => m.to).sort()).toEqual(['accueil@other.fr', 'contact@good.fr', 'contact@noted.fr']);
    });

    it('a refusal in the host\'s window sends nothing and writes nothing', async () => {
      const next = vi.fn();
      const { files } = setup('Mnemosyne OS', twoReady(), { ...noSend, open: async () => { throw new Error('CANCELLED'); }, next });
      const outbox = await openOutbox();
      await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Send 2 messages' })); });
      expect(await within(outbox).findByText('Nothing was sent.')).toBeInTheDocument();
      expect(next).not.toHaveBeenCalled();
      expect(prospect(files, '111111111').outreach).toBeUndefined();
      expect(within(outbox).getByRole('button', { name: 'Send 2 messages' })).toBeEnabled();
    });

    describe('what came back', () => {
      const sentTo = (siren: string, name: string, to: string) => JSON.stringify(markSent(
        fromHit({ country: 'FR', registryId: siren, name, officers: [] }, STARTER_PIPELINES[1], 'registry.FR'),
        STARTER_PIPELINES[1], { channel: 'email', to, subject: 'Bonjour' }, new Date('2026-11-24T10:00:00Z'),
      ));
      const twoSent = () => ({
        '/book/prospects/fr-111111111.json': sentTo('111111111', 'GOOD AUDIT', 'contact@good.fr'),
        '/book/prospects/fr-222222222.json': sentTo('222222222', 'OTHER COMPTA', 'accueil@other.fr'),
      });

      it('asks the host about the addresses written to, notes what arrived, and leaves « answered » to the person', async () => {
        const inbound = vi.fn(async (_addresses: string[]): Promise<InboundAnswer> => ({ checked: 2, unknown: 0, received: [{ address: 'contact@good.fr', at: '2026-11-25T09:00:00.000Z' }] }));
        const { files } = setup('Mnemosyne OS', twoSent(), { ...noSend, inbound });
        const outbox = await openOutbox();
        await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Check for answers' })); });
        await waitFor(() => expect(prospect(files, '111111111').outreach?.inbound?.at).toBe('2026-11-25T09:00:00.000Z'));
        expect(inbound.mock.calls[0]![0].sort()).toEqual(['accueil@other.fr', 'contact@good.fr']);
        // ⛔ Noted, not answered: the state, the stage and the follow-up did not move.
        expect(prospect(files, '111111111').outreach.state).toBe('sent');
        expect(prospect(files, '111111111').stageId).toBe('contacted');
        expect(prospect(files, '111111111').followUp).toBeDefined();
        expect(prospect(files, '222222222').outreach.inbound).toBeUndefined();
        expect(await within(outbox).findByText(/A message arrived from 1 company/)).toBeInTheDocument();
        expect(within(outbox).getByText('Message received')).toBeInTheDocument();

        // The note asks; « not an answer » quiets it, and the record stays « sent ».
        fireEvent.click(within(outbox).getByRole('button', { name: /GOOD AUDIT/ }));
        const note = await screen.findByRole('region', { name: 'Note' });
        expect(within(note).getByText(/A message from contact@good.fr, or an answer to what you sent it, arrived/)).toBeInTheDocument();
        await act(async () => { fireEvent.click(within(note).getByRole('button', { name: 'Not an answer' })); });
        await waitFor(() => expect(prospect(files, '111111111').outreach.inbound.dismissedAt).toBe('2026-11-25T09:00:00.000Z'));
        expect(prospect(files, '111111111').outreach.state).toBe('sent');
        expect(within(outbox).queryByText('Message received')).not.toBeInTheDocument();
      });

      it('says how many addresses the host did not look at, and a refusal in words', async () => {
        const inbound = vi.fn(async (): Promise<InboundAnswer> => ({ checked: 1, unknown: 1, received: [] }));
        setup('Mnemosyne OS', twoSent(), { ...noSend, inbound });
        const outbox = await openOutbox();
        await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Check for answers' })); });
        expect(within(outbox).getByText('2 addresses written to, no answer said yet')).toBeInTheDocument();
        // One and one: said in the singular, never « 1 addresses ».
        expect(await within(outbox).findByText(/Nothing new in the inbox from the 1 address looked at\. 1 not looked at: Mnemosyne has no record of sending to it\./)).toBeInTheDocument();
        inbound.mockRejectedValueOnce(new Error('TOO_SOON'));
        await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Check for answers' })); });
        expect(await within(outbox).findByText(/Checked a moment ago/)).toBeInTheDocument();
      });

      it('with more than 25 addresses waited on, each click asks about the following ones, and a refused check asks again', async () => {
        const thirty = Object.fromEntries(Array.from({ length: 30 }, (_, i) => {
          const siren = String(700000000 + i);
          const sent = markSent(
            fromHit({ country: 'FR', registryId: siren, name: `SENT ${i}`, officers: [] }, STARTER_PIPELINES[1], 'registry.FR'),
            STARTER_PIPELINES[1], { channel: 'email', to: `contact@co${i}.fr`, subject: 'Bonjour' }, new Date(Date.UTC(2026, 10, 1 + i, 10)),
          );
          return [`/book/prospects/fr-${siren}.json`, JSON.stringify(sent)];
        }));
        const inbound = vi.fn(async (addresses: string[]): Promise<InboundAnswer> => ({ checked: addresses.length, unknown: 0, received: [] }));
        setup('Mnemosyne OS', thirty, { ...noSend, inbound });
        const outbox = await openOutbox();
        expect(within(outbox).getByText('25 per check, newest sends first: 30 not looked at yet.')).toBeInTheDocument();
        // A refused check does not count as looked at.
        inbound.mockRejectedValueOnce(new Error('MAIL_FAILED'));
        await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Check for answers' })); });
        expect(await within(outbox).findByText(/The inbox was not read|MAIL_FAILED/)).toBeInTheDocument();
        expect(within(outbox).getByText('25 per check, newest sends first: 30 not looked at yet.')).toBeInTheDocument();

        await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Check for answers' })); });
        expect(await within(outbox).findByText('25 per check, newest sends first: 5 not looked at yet.')).toBeInTheDocument();
        await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Check for answers' })); });
        await waitFor(() => expect(inbound).toHaveBeenCalledTimes(3));
        const [, first, second] = inbound.mock.calls.map((c) => c[0]);
        expect(first).toHaveLength(25);
        expect(first).toContain('contact@co29.fr');
        // The five oldest sends get their turn: none of them was in the first check.
        expect(second!.slice().sort()).toEqual(['contact@co0.fr', 'contact@co1.fr', 'contact@co2.fr', 'contact@co3.fr', 'contact@co4.fr']);
        // All looked at: the round starts over with the newest.
        await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Check for answers' })); });
        await waitFor(() => expect(inbound).toHaveBeenCalledTimes(4));
        expect(inbound.mock.calls[3]![0]).toEqual(first);
      });

      it('a message that arrived and that the book cannot note is said as that: the inbox WAS read', async () => {
        const inbound = vi.fn(async (_addresses: string[]): Promise<InboundAnswer> => ({ checked: 2, unknown: 0, received: [{ address: 'contact@good.fr', at: '2026-11-25T09:00:00.000Z' }] }));
        const { disk } = setup('Mnemosyne OS', twoSent(), { ...noSend, inbound });
        const outbox = await openOutbox();
        disk.refuses = true;
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Check for answers' })); });
        expect(await within(outbox).findByText(/The inbox was read, but the book could not note a message that arrived/)).toBeInTheDocument();
        expect(within(outbox).queryByText(/The inbox was not read/)).not.toBeInTheDocument();
        // …and nothing beside it claims the inbox had nothing new: a message DID arrive.
        expect(within(outbox).queryByText(/Nothing new in the inbox/)).not.toBeInTheDocument();
        error.mockRestore();
      });
    });

    it('without a mail account in the host, says so and keeps the person\'s own mail app', async () => {
      setup('Mnemosyne OS', twoReady(), { ...noSend, open: async () => { throw new Error('NOT_CONFIGURED'); } });
      const outbox = await openOutbox();
      await act(async () => { fireEvent.click(within(outbox).getByRole('button', { name: 'Send 2 messages' })); });
      expect(await within(outbox).findByText(/No mail account in Mnemosyne/)).toBeInTheDocument();
      expect(within(outbox).getByRole('button', { name: 'Open the next one in my mail' })).toBeInTheDocument();
    });
  });

  it('the offer written in Settings answers the first question', async () => {
    setup('Mnemosyne OS pour les cabinets');
    expect(await screen.findByRole('button', { name: 'Mnemosyne OS pour les cabinets' })).toBeInTheDocument();
    expect(await screen.findByLabelText(/The ideal client/)).toBeInTheDocument();
  });
});
