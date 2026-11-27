/**
 * The book in memory: the chosen folder, its prospects and its settings.
 *
 * Four states, never fewer: no host (a plain browser, nothing can be saved),
 * no folder chosen yet, loading, ready; plus an error that names its cause.
 * Every change is written to its file BEFORE the screen shows it, so the screen
 * never shows a record the disk does not have.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultSettings } from '../model/pipeline';
import { fromHit, ProspectRefused } from '../model/prospect';
import type { CompanyHit } from '../countries/types';
import type { BookSettings, Pipeline, Prospect } from '../model/types';
import { loadProspects, readSettings, saveProspect, writeSettings, type FolderIO } from './folderStore';
import { hostIO, inShell, pickFolder, readMirroredFolder, readRememberedFolder, rememberFolder } from './host';

export type BookStatus =
  | { kind: 'noHost' }
  | { kind: 'noFolder' }
  | { kind: 'loading'; folder: string }
  | { kind: 'ready'; folder: string }
  | { kind: 'error'; folder?: string; message: string };

export interface AddOutcome {
  added: number;
  /** Already in the book: left as they are, never overwritten by fresher registry facts. */
  alreadyIn: number;
  /** Opposed to prospecting: never written. */
  refused: number;
  failed: number;
  /** The ids actually written, in order. */
  addedIds: string[];
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function useBook(io: FolderIO = hostIO, embedded: boolean = inShell()) {
  const [status, setStatus] = useState<BookStatus>(() => (embedded ? { kind: 'loading', folder: '' } : { kind: 'noHost' }));
  const [prospects, setProspects] = useState<Map<string, Prospect>>(new Map());
  const [settings, setSettings] = useState<BookSettings>(defaultSettings);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [settingsUnreadable, setSettingsUnreadable] = useState(false);

  const open = useCallback(async (folder: string) => {
    setStatus({ kind: 'loading', folder });
    try {
      const read = await readSettings(io, folder);
      if (read.state === 'ok') setSettings(read.settings);
      else setSettings(defaultSettings());
      setSettingsUnreadable(read.state === 'unreadable');
      if (read.state === 'absent') await writeSettings(io, folder, defaultSettings());
      const loaded = await loadProspects(io, folder);
      setProspects(new Map(loaded.prospects.map((p) => [p.id, p])));
      setUnreadable(loaded.unreadable);
      setStatus({ kind: 'ready', folder });
    } catch (err) {
      console.error('[prospection-crm] could not open the book:', err);
      setStatus({ kind: 'error', folder, message: errText(err) });
    }
  }, [io]);

  useEffect(() => {
    if (!embedded) return;
    let cancelled = false;
    (async () => {
      const remembered = readRememberedFolder();
      let folder = remembered;
      if (!folder) {
        try {
          folder = await readMirroredFolder();
        } catch (err) {
          console.warn('[prospection-crm] host mirror unreadable:', err);
        }
      }
      if (cancelled) return;
      if (folder) await open(folder);
      else setStatus({ kind: 'noFolder' });
    })();
    return () => {
      cancelled = true;
    };
  }, [embedded, open]);

  const chooseFolder = useCallback(async () => {
    try {
      const folder = await pickFolder();
      if (!folder) return;
      await rememberFolder(folder);
      await open(folder);
    } catch (err) {
      console.error('[prospection-crm] folder choice failed:', err);
      setStatus({ kind: 'error', message: errText(err) });
    }
  }, [open]);

  const folder = status.kind === 'ready' ? status.folder : null;

  // The latest records, for a change that lands after a long wait (a site read).
  const latest = useRef(prospects);
  latest.current = prospects;

  /** Write one record, then show it. Throws when the write fails: the screen says so. */
  const save = useCallback(async (p: Prospect) => {
    if (!folder) throw new Error('NO_BOOK');
    await saveProspect(io, folder, p);
    latest.current = new Map(latest.current).set(p.id, p);
    setProspects((prev) => new Map(prev).set(p.id, p));
  }, [io, folder]);

  /**
   * Change a record from its CURRENT state, not the one a screen captured
   * before a long wait: a note added during a minute-long site read survives.
   */
  const update = useCallback(async (id: string, change: (p: Prospect) => Prospect) => {
    const current = latest.current.get(id);
    if (!current) throw new Error('NOT_IN_BOOK');
    await save(change(current));
  }, [save]);

  const addHits = useCallback(async (hits: CompanyHit[], pipeline: Pipeline, registryKey: string): Promise<AddOutcome> => {
    const out: AddOutcome = { added: 0, alreadyIn: 0, refused: 0, failed: 0, addedIds: [] };
    if (!folder) throw new Error('NO_BOOK');
    for (const hit of hits) {
      let p: Prospect;
      try {
        p = fromHit(hit, pipeline, registryKey);
      } catch (err) {
        if (err instanceof ProspectRefused) { out.refused++; continue; }
        throw err;
      }
      if (latest.current.has(p.id)) { out.alreadyIn++; continue; }
      try {
        await save(p);
        out.added++;
        out.addedIds.push(p.id);
      } catch (err) {
        console.error(`[prospection-crm] could not save ${p.id}:`, err);
        out.failed++;
      }
    }
    return out;
  }, [folder, save]);

  const saveBookSettings = useCallback(async (next: BookSettings) => {
    if (!folder) throw new Error('NO_BOOK');
    // An unreadable settings file is the person's: it is never overwritten by our defaults.
    if (settingsUnreadable) throw new Error('SETTINGS_UNREADABLE');
    await writeSettings(io, folder, next);
    setSettings(next);
  }, [io, folder, settingsUnreadable]);

  /** The record as it is now, for a long run (the autopilot) that must not read a stale render. */
  const get = useCallback((id: string) => latest.current.get(id), []);

  return { status, prospects, settings, unreadable, settingsUnreadable, chooseFolder, save, update, get, addHits, saveBookSettings };
}

export type Book = ReturnType<typeof useBook>;
