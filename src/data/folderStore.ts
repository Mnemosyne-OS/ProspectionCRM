/**
 * The book on disk: one JSON file per company, in a folder the person chose
 * (doc 198 §5). The folder is the source of truth; nothing lives only in the
 * iframe's localStorage (the Archipel lesson, doc 124 §4).
 *
 * Layout:
 *   <root>/prospects/<country>-<registryId>.json
 *   <root>/settings.json
 *
 * ⚠️ The host's writeFile is a plain overwrite, not an atomic rename. A file a
 * crash left truncated is reported by name on the next load (`unreadable`),
 * never silently dropped.
 */
import { normalizeSettings } from '../model/pipeline';
import { normalizeProspect } from '../model/prospect';
import type { BookSettings, Prospect } from '../model/types';

export interface DirEntry {
  name: string;
  path: string;
  isDirectory: boolean;
}

/** The four host calls this store needs. Injected so tests run without a host. */
export interface FolderIO {
  mkdir(dirPath: string): Promise<{ success: boolean; error?: string }>;
  readDir(dirPath: string): Promise<{ success: boolean; files?: DirEntry[]; error?: string }>;
  readFile(filePath: string): Promise<{ success: boolean; content?: string; error?: string }>;
  writeFile(filePath: string, content: string): Promise<{ success: boolean; error?: string }>;
}

export const PROSPECTS_DIR = 'prospects';
export const SETTINGS_FILE = 'settings.json';

/** Join with the separator the root already uses, so a Windows path stays one. */
export function joinPath(root: string, ...parts: string[]): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const trimmed = root.replace(/[\\/]+$/, '');
  return [trimmed, ...parts].join(sep);
}

/** Only a plain id may become a file name: no separators, no dots, no traversal. */
export function isSafeId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(id);
}

export class StoreError extends Error {
  constructor(
    public readonly code: 'MKDIR_FAILED' | 'LIST_FAILED' | 'WRITE_FAILED' | 'BAD_ID',
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'StoreError';
  }
}

export interface LoadedProspects {
  prospects: Prospect[];
  /** File names that exist but could not be read as a prospect. Shown to the person. */
  unreadable: string[];
}

/** Read every prospects/*.json. A listing failure is an ERROR, never an empty book. */
export async function loadProspects(io: FolderIO, root: string): Promise<LoadedProspects> {
  const path = joinPath(root, PROSPECTS_DIR);
  const made = await io.mkdir(path);
  if (!made.success) throw new StoreError('MKDIR_FAILED', made.error);
  const listed = await io.readDir(path);
  if (!listed.success) throw new StoreError('LIST_FAILED', listed.error);

  const files = (listed.files ?? []).filter((f) => !f.isDirectory && f.name.toLowerCase().endsWith('.json'));
  const results = await Promise.all(
    files.map(async (file) => {
      try {
        const read = await io.readFile(file.path);
        if (!read.success || typeof read.content !== 'string') return { file, record: null };
        return { file, record: normalizeProspect(JSON.parse(read.content)) };
      } catch (err) {
        console.warn(`[prospection-crm] could not read ${PROSPECTS_DIR}/${file.name}:`, err);
        return { file, record: null };
      }
    }),
  );

  const prospects: Prospect[] = [];
  const unreadable: string[] = [];
  const seen = new Set<string>();
  for (const { file, record } of results) {
    // Two files claiming one id would make edits land in one and vanish from the other.
    if (!record || seen.has(record.id)) {
      unreadable.push(`${PROSPECTS_DIR}/${file.name}`);
      continue;
    }
    seen.add(record.id);
    prospects.push(record);
  }
  unreadable.sort();
  return { prospects, unreadable };
}

export async function saveProspect(io: FolderIO, root: string, prospect: Prospect): Promise<void> {
  if (!isSafeId(prospect.id)) throw new StoreError('BAD_ID', prospect.id);
  const path = joinPath(root, PROSPECTS_DIR);
  const made = await io.mkdir(path);
  if (!made.success) throw new StoreError('MKDIR_FAILED', made.error);
  const written = await io.writeFile(joinPath(path, `${prospect.id}.json`), `${JSON.stringify(prospect, null, 2)}\n`);
  if (!written.success) throw new StoreError('WRITE_FAILED', written.error);
}

// ── Settings: three states, never two ─────────────────────────────────────

export type SettingsRead =
  | { state: 'absent' }
  | { state: 'ok'; settings: BookSettings }
  /** The file exists and is not settings. It is LEFT INTACT: never overwritten by defaults. */
  | { state: 'unreadable' };

export async function readSettings(io: FolderIO, root: string): Promise<SettingsRead> {
  const listed = await io.readDir(root.replace(/[\\/]+$/, ''));
  if (!listed.success) throw new StoreError('LIST_FAILED', listed.error);
  if (!(listed.files ?? []).some((f) => !f.isDirectory && f.name === SETTINGS_FILE)) return { state: 'absent' };
  const read = await io.readFile(joinPath(root, SETTINGS_FILE));
  if (!read.success || typeof read.content !== 'string') return { state: 'unreadable' };
  try {
    return { state: 'ok', settings: normalizeSettings(JSON.parse(read.content)) };
  } catch (err) {
    console.warn('[prospection-crm] settings.json is not valid JSON:', err);
    return { state: 'unreadable' };
  }
}

export async function writeSettings(io: FolderIO, root: string, settings: BookSettings): Promise<void> {
  const written = await io.writeFile(joinPath(root, SETTINGS_FILE), `${JSON.stringify(settings, null, 2)}\n`);
  if (!written.success) throw new StoreError('WRITE_FAILED', written.error);
}
