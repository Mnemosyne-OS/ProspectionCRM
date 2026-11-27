/**
 * DEV ONLY: the whole app on a book kept in memory and a SCRIPTED model, so
 * the campaign stage can be looked at in a plain browser. Loaded by
 * preview.html, which the production build does not include.
 *
 * What is real here: the registry, the geocoder, and company websites read
 * through the dev relay. What is fake: the model. Its answers are written
 * below and say nothing about how a real model does; the strip at the top
 * says so on screen.
 *
 * `?theme=light` wears the fallback palette on a light scheme; `?lang=fr`.
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from '../App';
import type { FolderIO } from '../data/folderStore';
import { markSent, type MailDoor } from '../model/outreach';
import { defaultSettings, STARTER_PIPELINES } from '../model/pipeline';
import { fromHit } from '../model/prospect';
import '../styles.css';

const files: Record<string, string> = {};
const io: FolderIO = {
  mkdir: async () => ({ success: true }),
  readDir: async (dir) => ({
    success: true,
    files: Object.keys(files).filter((f) => f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes('/')).map((f) => ({ name: f.slice(dir.length + 1), path: f, isDirectory: false })),
  }),
  readFile: async (path) => (path in files ? { success: true, content: files[path] } : { success: false, error: 'ENOENT' }),
  writeFile: async (path, content) => { files[path] = content; return { success: true }; },
};
localStorage.setItem('prospection_crm_folder', '/preview-book');

/**
 * `?seed=follow`: a book that already holds fourteen made-up companies, four
 * of them with a message and call notes, so the follow-up, the note and the
 * record can be looked at (and measured) without running a whole campaign.
 */
function seedFollowUp(): void {
  const pipeline = STARTER_PIPELINES[0];
  const at = new Date('2026-11-24T09:00:00Z');
  files['/preview-book/settings.json'] = JSON.stringify({ ...defaultSettings(), offer: '[seeded] A document memory that stays on the firm\'s own computers.' });
  Array.from({ length: 14 }, (_, i) => {
    const siren = String(700000001 + i);
    const p = fromHit({
      country: 'FR', registryId: siren, name: `[seeded] COMPANY ${String(i + 1).padStart(2, '0')}`, officers: [{ role: 'Président de SAS', name: 'A. EXAMPLE' }],
      city: 'LYON', postalCode: '69003', address: `${i + 1} RUE DE L'EXEMPLE 69003 LYON`, geo: { lat: 45.74 + i * 0.03, lon: 4.82 + i * 0.05 },
    }, pipeline, 'registry.FR', new Date(at.getTime() - i * 60_000));
    if (i < 4) {
      p.draft = { subject: '[seeded] A first message', body: '[seeded] Hello,\n\nThis text was written by the preview, not by a model.\n\nTo stop receiving messages, answer STOP.', at: at.toISOString() };
      p.callScript = { opening: '[seeded] Hello, I am calling about your firm\'s documents.', points: ['[seeded] First argument.', '[seeded] Second argument.', '[seeded] Third argument.'], objections: [{ objection: '[seeded] No time.', reply: '[seeded] Two minutes.' }], close: '[seeded] Would Thursday suit you?', at: at.toISOString() };
      p.email = `contact${i + 1}@example.invalid`;
    }
    // The fifth one « left » through the host: the follow-up then offers to check for answers.
    const kept = i === 4 ? markSent({ ...p, email: 'contact5@example.invalid' }, pipeline, { channel: 'email', to: 'contact5@example.invalid', subject: '[seeded] A first message', byHost: true }) : p;
    files[`/preview-book/prospects/${p.id}.json`] = JSON.stringify(kept);
  });
}
if (new URLSearchParams(location.search).get('seed') === 'follow') seedFollowUp();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Answers in the shapes the app asks for, after a pause long enough to see the screen wait. */
async function scriptedModel(prompt: string): Promise<string> {
  await wait(1400);
  if (prompt.includes('Ideal Customer Profile')) {
    return JSON.stringify({ sectorCodes: ['69.20Z', '69.10Z'], sizeBands: ['10-49', '50-249'], companyCategories: [], legalForms: [], labels: [], areas: [], regions: [], turnoverMin: null, turnoverMax: null, why: '[scripted] Accounting and law firms of 10 to 249 people.' });
  }
  if (prompt.includes('Score each company')) {
    const ids = [...prompt.matchAll(/^\[id (\d+)\]$/gm)].map((m) => m[1]);
    return JSON.stringify({ scores: ids.map((id) => ({ id, score: 1 + (Number(id.slice(-3)) % 5), reason: '[scripted] A score drawn from the registry id.' })) });
  }
  if (prompt.includes('phone call')) {
    return JSON.stringify({ opening: '[scripted] Hello, I am calling about your firm\'s documents.', points: ['[scripted] First argument.', '[scripted] Second argument.'], objections: [{ objection: '[scripted] No time.', reply: '[scripted] Two minutes.' }], close: '[scripted] Would Thursday suit you?' });
  }
  return JSON.stringify({ subject: '[scripted] A first message', body: '[scripted] Hello,\n\nThis text was written by the preview, not by a model.\n\nTo stop receiving messages, answer STOP.' });
}

/**
 * A SCRIPTED mail door: it stands in for the host's dialog and its account.
 * `confirm()` plays the person's approval; then every message « leaves » after
 * a pause, except the third of a batch, which the fake server refuses, so the
 * screen's way of saying a failure can be looked at. NOTHING is sent anywhere.
 */
let fakeBatch: { id: string; ids: string[]; at: number } | null = null;
const scriptedMail: MailDoor = {
  open: async (messages) => {
    await wait(300);
    if (!window.confirm(`[scripted host] Send ${messages.length} message(s)?\n\n${messages.map((m) => `${m.to} · ${m.subject}`).join('\n')}\n\nNothing is really sent by this preview.`)) throw new Error('CANCELLED');
    fakeBatch = { id: `fake-${Date.now()}`, ids: messages.map((m) => m.id), at: 0 };
    return { batchId: fakeBatch.id };
  },
  next: async (batchId) => {
    await wait(900);
    if (!fakeBatch || fakeBatch.id !== batchId) throw new Error('NO_BATCH');
    const id = fakeBatch.ids[fakeBatch.at];
    if (id === undefined) return { done: true, reason: 'done' };
    fakeBatch.at++;
    const remaining = fakeBatch.ids.length - fakeBatch.at;
    return fakeBatch.at === 3 ? { done: false, id, status: 'failed', error: 'REJECTED', remaining } : { done: false, id, status: 'sent', remaining };
  },
  // The scripted mailbox: the FIRST address asked about « wrote back » a minute ago, the others did not.
  inbound: async (addresses) => {
    await wait(1200);
    return { checked: addresses.length, unknown: 0, received: addresses.slice(0, 1).map((address) => ({ address, at: new Date(Date.now() - 60_000).toISOString() })) };
  },
};

const params = new URLSearchParams(location.search);
if (params.get('theme') === 'light') document.documentElement.dataset.theme = 'light';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* The strip takes its line and the app gets the rest, as it gets the whole frame in Mnemosyne: a height measured here is the app's. */}
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <p style={{ margin: 0, padding: '4px 16px', font: '12px system-ui', opacity: 0.7, flex: 'none' }}>DEV PREVIEW · scripted model, scripted mail door (nothing is sent), book in memory · registry and geocoder are real</p>
      <div style={{ flex: 1, minHeight: 0 }}>
        <App io={io} embedded infer={scriptedModel} mail={scriptedMail} />
      </div>
    </div>
  </React.StrictMode>,
);
