/**
 * Everything ProspectionCRM asks of the host, in one place.
 *
 * Rule 9: every bridge call carries its own deadline. File calls answer in
 * milliseconds, so they get 15 s. The permission-opening calls (choosing a
 * folder, the agenda) keep the SDK's long default: a person reading a
 * permission dialog must not be timed out.
 *
 * The registry search does NOT come through here: the French API opens CORS,
 * so the country pack calls it from the iframe (doc 198 §11).
 */
import { MnemoCartridgeSDK } from '../sdk/mnemo-sdk';
import type { DirEntry, FolderIO } from './folderStore';
import type { FetchedPage } from '../site/readSite';
import type { InboundAnswer, OutgoingMessage, SendNext } from '../model/outreach';
import { readCostLines, type CostLine } from '../model/callCost';
import { choicePayload, parseChoice, readAppSetting, readInstalled, storeChoice, type AppSetting, type LocalModel, type ModelChoice } from '../model/modelChoice';

/** Must match "name" in mnemo-plugin.json. */
export const PLUGIN_ID = '@mnemosyne-plugins/prospection-crm';

export const sdk = new MnemoCartridgeSDK(PLUGIN_ID);

const IO_TIMEOUT_MS = 15_000;

/** Inside the shell? Outside it (a plain browser in dev) there is no host for files or the agenda. */
export const inShell = (): boolean => typeof window !== 'undefined' && window.parent !== window;

/** The four file calls of the book, each with a 15 s deadline. */
export const hostIO: FolderIO = {
  mkdir: (dirPath) => sdk.invoke('dialog.mkdir', { dirPath }, IO_TIMEOUT_MS),
  readDir: (dirPath) =>
    sdk.invoke<{ success: boolean; files?: DirEntry[]; error?: string }>('dialog.readDir', { dirPath }, IO_TIMEOUT_MS),
  readFile: (filePath) => sdk.invoke('dialog.readFile', { filePath }, IO_TIMEOUT_MS),
  writeFile: (filePath, content) => sdk.invoke('dialog.writeFile', { filePath, content }, IO_TIMEOUT_MS),
};

/** Opens the host's folder picker. Resolves null when the person cancels. */
export function pickFolder(): Promise<string | null> {
  return sdk.selectFolder();
}

// ── Where the book lives ──────────────────────────────────────────────────
// localStorage is primary and synchronous; the host mirror (doc 73) is what
// survives the iframe's origin changing under it (dev port vs packaged).

const FOLDER_KEY = 'prospection_crm_folder';

export function readRememberedFolder(): string | null {
  try {
    return localStorage.getItem(FOLDER_KEY);
  } catch (err) {
    console.warn('[prospection-crm] localStorage unreadable:', err);
    return null;
  }
}

export async function readMirroredFolder(): Promise<string | null> {
  const res = await sdk.invoke<{ state: { folder?: unknown } | null }>('state.get', undefined, IO_TIMEOUT_MS);
  const folder = res?.state?.folder;
  return typeof folder === 'string' && folder.trim() ? folder : null;
}

export async function rememberFolder(folder: string): Promise<void> {
  try {
    localStorage.setItem(FOLDER_KEY, folder);
  } catch (err) {
    console.warn('[prospection-crm] localStorage write refused:', err);
  }
  await sdk.invoke('state.set', { state: { folder } }, IO_TIMEOUT_MS);
}

// ── The host agenda ───────────────────────────────────────────────────────

/**
 * Put a follow-up in the host calendar so it rings on the canvas even with
 * this cartridge closed. `title` comes already translated. Resolves the
 * number the host REPORTS as added; 0 means it is in the book only.
 */
export async function addFollowUpToAgenda(day: string, title: string, note?: string): Promise<number> {
  const res = await sdk.invoke<{ added?: number }>('agenda.add', {
    events: [
      {
        title,
        start: `${day}T09:00:00`,
        end: `${day}T09:15:00`,
        ...(note ? { description: note } : {}),
        alarmMinutesBefore: 0,
      },
    ],
  });
  return typeof res?.added === 'number' ? res.added : 0;
}

// ── Links out ─────────────────────────────────────────────────────────────
// Cartridge frames have no `allow-popups`: target="_blank" does nothing and a
// mailto: navigation is refused by the host. Every link out goes through the
// host's `shell.openExternal` (URL-guarded, mailto: allowed).

/** Opens a web page in the person's browser, or a mailto: in their mail app. */
export async function openExternal(url: string): Promise<void> {
  if (!inShell()) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  await sdk.invoke('shell.openExternal', { url }, IO_TIMEOUT_MS);
}

// ── E-mails handed to the host (doc 198 §18.2) ────────────────────────────
// This app never sends and never sees the mail account. The host shows every
// message in its own dialog; the person approves there; then each message
// leaves when the next one is asked for. A refusal comes back as an error
// named by the host: NOT_CONFIGURED (no mail account in Mnemosyne), CANCELLED,
// BUSY, or a batch code.

/** Above the host's own guard for one send (40 s) plus its pause between two (1.5 s), so its answer arrives before ours gives up. */
const SEND_TIMEOUT_MS = 60_000;

/**
 * Hands a batch to the host and waits for the person. NO deadline (0, the
 * SDK's value for a dialog the person paces): reading up to 25 messages takes
 * the time it takes. With the SDK's default (5 minutes) this call would say
 * « refused » while the host's window is still open, and an approval given
 * afterwards would be pulled by nobody.
 */
export const outboxOpen = (messages: OutgoingMessage[]) =>
  sdk.invoke<{ approved: boolean; batchId: string; count: number }>('mail.outboxOpen', { messages }, 0);

/** Asks the host to send the next approved message, and answers its result. */
export const outboxNext = (batchId: string) => sdk.invoke<SendNext>('mail.outboxNext', { batchId }, SEND_TIMEOUT_MS);

/**
 * « Did one of these addresses write since Mnemosyne wrote to it for this app? »
 * The host looks only at addresses the person approved in its sending window,
 * and answers an address and a time: this app never sees a subject or a text.
 *
 * Keeps the SDK's long default deadline on purpose: the FIRST call opens the
 * permission dialog (`mail:inbound`), and a person reading it must not be
 * timed out into « the inbox was not read ». The check itself is bounded by
 * the host (45 s).
 */
export const outboxInbound = (addresses: string[]) => sdk.invoke<InboundAnswer>('mail.outboxInbound', { addresses });

// ── The model (doc 198 §13) ───────────────────────────────────────────────
// One inference per click, on the person's own model route (it can cost cloud
// credits, so nothing calls it on its own). The memory stays out: a sector
// choice must not be fed the person's notes.

/**
 * A local model on a small machine can take minutes for a long prompt (the
 * ICP sends ~12 000 tokens); past this the screen says the call failed.
 * The first call of a session may also wait on a permission dialog.
 */
const INFER_TIMEOUT_MS = 240_000;

// ── Which model answers (doc 198 §18.10) ──────────────────────────────────
// Kept on this machine only (a model installed here is not installed on
// another), and sent with EVERY call: Mnemosyne's own setting is never
// changed from this app.

const MODEL_KEY = 'prospection_crm_model';

function storedChoice(): ModelChoice {
  try {
    return parseChoice(localStorage.getItem(MODEL_KEY));
  } catch (err) {
    console.warn('[prospection-crm] localStorage unreadable, the model is Mnemosyne\'s own:', err);
    return parseChoice(null);
  }
}

let modelChoice: ModelChoice = storedChoice();
const choiceListeners = new Set<() => void>();

/** The model every call of this app asks for. */
export const getModelChoice = (): ModelChoice => modelChoice;

/** Changes it for every screen of the app, and remembers it on this machine. */
export function setModelChoice(next: ModelChoice): void {
  modelChoice = next;
  try {
    localStorage.setItem(MODEL_KEY, storeChoice(next));
  } catch (err) {
    console.warn('[prospection-crm] model choice not remembered:', err);
  }
  choiceListeners.forEach((fn) => fn());
}

/** Hears every change of the choice; returns the way to stop hearing. */
export function onModelChoice(fn: () => void): () => void {
  choiceListeners.add(fn);
  return () => { choiceListeners.delete(fn); };
}

export interface ModelList {
  app: AppSetting;
  local: LocalModel[];
}

/** What Mnemosyne's own setting is today, and the local models installed that can answer. */
export async function listModels(): Promise<ModelList> {
  const [status, installed] = await Promise.all([
    sdk.invoke<unknown>('model.getStatus', undefined, IO_TIMEOUT_MS),
    sdk.invoke<unknown>('model.getInstalled', undefined, IO_TIMEOUT_MS),
  ]);
  return { app: readAppSetting(status), local: readInstalled(installed) };
}

/**
 * Asks Mnemosyne to load a local model, in ITS dialog: the memory check, what
 * to unload, « load anyway ». No deadline: the person reads that dialog at
 * their pace. Needs a click in this app (the host refuses otherwise).
 *
 * @returns 'loaded', or 'cancelled' when the person closed the dialog
 * @throws Error named by the host (NOT_FROM_A_GESTURE, MODEL_NOT_INSTALLED, a load failure)
 */
export async function loadLocalModel(id: string): Promise<'loaded' | 'cancelled'> {
  const r = await sdk.invoke<{ loaded?: boolean; cancelled?: boolean; error?: string }>('model.loadRitual', { id }, 0);
  if (r?.loaded) return 'loaded';
  if (r?.cancelled) return 'cancelled';
  throw new Error(r?.error ?? 'LOAD_FAILED');
}

/** An answer of the model with what the host said its call cost (null: the host said nothing). */
export interface Inferred {
  text: string;
  cost: CostLine[] | null;
}

/** A call that failed may still have been billed: its error carries what the host said of its cost. */
export class InferFailure extends Error {
  constructor(code: string, readonly cost: CostLine[] | null) {
    super(code);
    this.name = 'InferFailure';
  }
}

/**
 * One inference, memory off, with its real cost (doc 198 §18.8): the host adds
 * one line per call it counted for this turn. An older Mnemosyne ignores the
 * request and sends none.
 *
 * @throws InferFailure named EMPTY_ANSWER or by the host's error code
 */
export async function inferCosted(prompt: string, maxTokens = 700): Promise<Inferred> {
  const res = await sdk.invoke<{ success?: boolean; text?: string; response?: string; content?: string; answer?: string; error?: string; cost?: unknown }>(
    'model.infer',
    { prompt, temperature: 0.2, maxTokens, disableRAG: true, reportCost: true, ...choicePayload(modelChoice) },
    INFER_TIMEOUT_MS,
  );
  const cost = readCostLines(res?.cost);
  const text = res?.text ?? res?.response ?? res?.content ?? res?.answer;
  if (res?.success === false || typeof text !== 'string' || !text.trim()) throw new InferFailure(res?.error ?? 'EMPTY_ANSWER', cost);
  return { text: text.trim(), cost };
}

/** One inference, memory off. Throws EMPTY_ANSWER or the host's error code. */
export async function infer(prompt: string, maxTokens = 700): Promise<string> {
  return (await inferCosted(prompt, maxTokens)).text;
}

// ── Google Maps through the person's own Apify key (doc 198 §16) ──────────
// The key is sealed in main and never comes back; main builds the actor input
// (one place) and runs one lookup at a time. A run, once started, is billed
// even if the screen stops waiting.

export interface ApifyKeyState {
  present: boolean;
  savedAt: number | null;
  seal: string;
}

export interface PlaceFound {
  title: string;
  website?: string;
  phone?: string;
  address?: string;
  mapsUrl?: string;
  rating?: number;
  category?: string;
}

/** Fired on the window when the key is saved or removed, with `detail` = present, so an open sheet follows. */
export const APIFY_KEY_EVENT = 'prospection-crm:apify-key';

/** The country's English name for a Maps location: Google reads it in any interface language. */
export function countryForMaps(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch (err) {
    console.warn('[prospection-crm] no country name for', code, err);
    return code;
  }
}

/** Above main's 120 s run wait, so main's verdict arrives before ours. */
const PLACES_TIMEOUT_MS = 150_000;

/** THAT a key is stored, since when and how it is sealed. Never the key. */
export const placesKeyState = () => sdk.invoke<ApifyKeyState>('places.keyState', undefined, IO_TIMEOUT_MS);
/**
 * Seals a pasted token in the host; the cartridge can never read it back.
 * Keeps the SDK's long default on purpose: the first gated call opens a permission dialog.
 */
export const placesSetKey = (key: string) => sdk.invoke<ApifyKeyState & { warning?: string }>('places.setKey', { key });
/** Deletes the sealed key file in the host. Long default deadline, same reason as placesSetKey. */
export const placesRemoveKey = () => sdk.invoke<ApifyKeyState>('places.removeKey');

/** ONE company on Google Maps; main caps it at one place and one lookup at a time. A run once started is billed even if this stops waiting. */
export function placesLookup(query: string, location: string, language: string) {
  return sdk.invoke<{ kind: 'found'; place: PlaceFound; lookedUpAt: string } | { kind: 'none'; lookedUpAt: string }>(
    'places.lookup', { query, location, language }, PLACES_TIMEOUT_MS,
  );
}

// ── A company's website (doc 198 §12) ─────────────────────────────────────
// Through the host's `social.fetch` (permission vault:read): HTTPS only,
// 12 s, 4 MB, redirects followed. Outside the shell, in dev only, through the
// Vite relay of vite.config.ts; in a build outside the shell there is none.

/** Above the host's worst case (12 s, a 2 s pause, one retry on a rate-limit: 26 s), so its verdict arrives before ours. */
const SITE_TIMEOUT_MS = 30_000;

/** The host's and the relay's errors, as the codes the reader and the screen speak. */
export function siteErrorCode(message: string): string {
  if (/^HTTP_\d{3}$/.test(message)) return message;
  if (/TIMEOUT|timed out/i.test(message)) return 'TIMEOUT';
  if (/No Mnemosyne host/.test(message)) return 'NO_HOST';
  return 'NETWORK';
}

/** One page of a company site: through social.fetch in the shell, the dev relay outside it. Throws an Error named by a code (HTTP_404, TIMEOUT, NETWORK, NO_HOST). */
export async function fetchSitePage(url: string): Promise<FetchedPage> {
  try {
    if (!inShell()) {
      if (!import.meta.env.DEV) throw new Error('No Mnemosyne host');
      const res = await fetch(`/__relay?url=${encodeURIComponent(url)}`);
      if (!res.ok) throw new Error(res.headers.get('x-relay-error') ?? `HTTP_${res.status}`);
      return { status: res.status, body: await res.text(), contentType: res.headers.get('content-type') ?? undefined };
    }
    const a = await sdk.invoke<{ status?: number; body?: string; encoding?: string; truncated?: boolean; contentType?: string }>(
      'social.fetch', { url }, SITE_TIMEOUT_MS,
    );
    if (typeof a?.body !== 'string' || a.encoding === 'base64') return { status: a?.status ?? 0, body: '', contentType: a?.contentType || 'application/octet-stream' };
    return { status: a.status ?? 200, body: a.body, ...(a.contentType ? { contentType: a.contentType } : {}), ...(a.truncated ? { truncated: true } : {}) };
  } catch (err) {
    throw new Error(siteErrorCode(err instanceof Error ? err.message : String(err)));
  }
}
