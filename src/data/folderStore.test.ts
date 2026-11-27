import { describe, expect, it } from 'vitest';
import { defaultSettings, findPipeline } from '../model/pipeline';
import { fromHit } from '../model/prospect';
import { loadProspects, readSettings, saveProspect, StoreError, writeSettings, type FolderIO } from './folderStore';

/** An in-memory folder tree with the host's answers. */
function memoryIO(files: Record<string, string> = {}, failList = false): FolderIO & { files: Record<string, string> } {
  const dirs = new Set<string>(['/book']);
  return {
    files,
    async mkdir(p) { dirs.add(p); return { success: true }; },
    async readDir(p) {
      if (failList) return { success: false, error: 'EACCES' };
      const prefix = `${p}/`;
      const names = new Set<string>();
      for (const f of [...Object.keys(files), ...dirs]) {
        if (f.startsWith(prefix)) names.add(f.slice(prefix.length).split('/')[0]);
      }
      return {
        success: true,
        files: [...names].map((name) => ({ name, path: `${prefix}${name}`, isDirectory: dirs.has(`${prefix}${name}`) })),
      };
    },
    async readFile(p) { return p in files ? { success: true, content: files[p] } : { success: false, error: 'ENOENT' }; },
    async writeFile(p, content) { files[p] = content; return { success: true }; },
  };
}

const prospect = fromHit(
  { country: 'FR', registryId: '849239587', name: 'SNAPDESK', officers: [] },
  findPipeline(defaultSettings(), 'partners'),
  'registry.FR',
  new Date('2026-11-03T10:00:00.000Z'),
);

describe('folderStore', () => {
  it('saves one file per company and reads it back', async () => {
    const io = memoryIO();
    await saveProspect(io, '/book', prospect);
    expect(Object.keys(io.files)).toEqual(['/book/prospects/fr-849239587.json']);
    const { prospects, unreadable } = await loadProspects(io, '/book');
    expect(prospects).toEqual([prospect]);
    expect(unreadable).toEqual([]);
  });

  it('names a broken file instead of dropping it', async () => {
    const io = memoryIO({ '/book/prospects/broken.json': '{"id": tr' });
    const { prospects, unreadable } = await loadProspects(io, '/book');
    expect(prospects).toEqual([]);
    expect(unreadable).toEqual(['prospects/broken.json']);
  });

  it('two files claiming one id: the second is reported, never merged', async () => {
    const io = memoryIO({
      '/book/prospects/a.json': JSON.stringify(prospect),
      '/book/prospects/b.json': JSON.stringify(prospect),
    });
    const { prospects, unreadable } = await loadProspects(io, '/book');
    expect(prospects).toHaveLength(1);
    expect(unreadable).toHaveLength(1);
  });

  it('a folder that cannot be listed is an error, never an empty book', async () => {
    await expect(loadProspects(memoryIO({}, true), '/book')).rejects.toBeInstanceOf(StoreError);
  });

  it('settings: absent, ok, and unreadable left intact', async () => {
    const io = memoryIO();
    expect(await readSettings(io, '/book')).toEqual({ state: 'absent' });
    await writeSettings(io, '/book', defaultSettings());
    expect((await readSettings(io, '/book')).state).toBe('ok');
    io.files['/book/settings.json'] = 'not json';
    expect(await readSettings(io, '/book')).toEqual({ state: 'unreadable' });
    expect(io.files['/book/settings.json']).toBe('not json');
  });
});
