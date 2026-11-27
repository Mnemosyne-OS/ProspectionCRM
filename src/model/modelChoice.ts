/**
 * Which model answers this app's questions (doc 198 §18.10).
 *
 * Three choices: the model set in Mnemosyne (whatever it is that day), the
 * online model set in Mnemosyne, or one local model installed on this machine.
 * The choice travels with EVERY call: the host's own setting is never changed
 * from here, so a call that forgot it would fall back to the app's model.
 *
 * ⛔ No online model is named from here: which one runs on the person's
 * credits or key is set in Mnemosyne.
 */

export type ModelChoice = { kind: 'app' } | { kind: 'online' } | { kind: 'local'; id: string };

export const APP_CHOICE: ModelChoice = { kind: 'app' };

/** What a call adds to its request for this choice. Mnemosyne's own setting adds nothing. */
export function choicePayload(choice: ModelChoice): { forceMode?: 'local' | 'cloud'; localModelId?: string } {
  if (choice.kind === 'online') return { forceMode: 'cloud' };
  if (choice.kind === 'local') return { forceMode: 'local', localModelId: choice.id };
  return {};
}

/** The choice as it is kept on this machine. */
export const storeChoice = (choice: ModelChoice): string => (choice.kind === 'local' ? `local:${choice.id}` : choice.kind);

/** A kept choice read back; anything else is Mnemosyne's setting. */
export function parseChoice(stored: string | null | undefined): ModelChoice {
  if (stored === 'online') return { kind: 'online' };
  const id = stored?.startsWith('local:') ? stored.slice(6).trim() : '';
  return id && id.length <= 200 ? { kind: 'local', id } : APP_CHOICE;
}

/** A local model that can answer, as the host lists it. */
export interface LocalModel {
  id: string;
  label: string;
  sizeBytes?: number;
  /** Tokens the model can read at once, when the host says so. */
  contextWindow?: number;
}

const positive = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/** The host's installed models → the ones that can answer a question: an embedding model cannot. */
export function readInstalled(raw: unknown): LocalModel[] {
  if (!Array.isArray(raw)) return [];
  const models: LocalModel[] = [];
  for (const item of raw) {
    const m = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const id = typeof m.id === 'string' ? m.id.trim() : '';
    if (!id || m.task === 'embedding' || m.dimensions !== undefined || models.some((x) => x.id === id)) continue;
    const sizeBytes = positive(m.sizeBytes);
    const contextWindow = positive(m.contextWindow);
    models.push({
      id, label: typeof m.label === 'string' && m.label.trim() ? m.label.trim().slice(0, 120) : id,
      ...(sizeBytes ? { sizeBytes } : {}), ...(contextWindow ? { contextWindow } : {}),
    });
  }
  return models;
}

/** What « Mnemosyne's setting » is today: its route, and the local model it holds when it has one. */
export interface AppSetting {
  mode?: 'local' | 'cloud' | 'hybrid';
  activeLabel?: string;
}

export function readAppSetting(raw: unknown): AppSetting {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const mode = s.mode === 'local' || s.mode === 'cloud' || s.mode === 'hybrid' ? s.mode : undefined;
  const active = s.activeModel && typeof s.activeModel === 'object' ? (s.activeModel as Record<string, unknown>) : {};
  const activeLabel = typeof active.label === 'string' && active.label.trim() ? active.label.trim().slice(0, 120) : undefined;
  return { ...(mode ? { mode } : {}), ...(activeLabel ? { activeLabel } : {}) };
}

/**
 * The choice that can really run: a local model remembered from another day
 * and no longer installed falls back to Mnemosyne's setting, and that is said.
 */
export function usableChoice(choice: ModelChoice, installed: LocalModel[]): { choice: ModelChoice; stale: boolean } {
  if (choice.kind !== 'local' || installed.some((m) => m.id === choice.id)) return { choice, stale: false };
  return { choice: APP_CHOICE, stale: true };
}

/** Below this, the analysis does not fit: it sends the whole nomenclature, about 12 000 tokens. */
export const MIN_CONTEXT_FOR_ANALYSIS = 16_000;

/** A size in gigabytes with one decimal, as a person reads a model's weight. */
export const gigabytes = (bytes: number): string => (bytes / 1_073_741_824).toFixed(1);
