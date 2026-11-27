/**
 * Which model answers this app's questions (doc 198 §18.10): Mnemosyne's own
 * setting, the online model set in Mnemosyne, or a local model of this
 * machine. One choice for every screen of the app, shown beside the buttons
 * that spend.
 *
 * A local model is loaded by Mnemosyne in ITS dialog, on the click that picks
 * it (memory check, what to unload): never silently inside the first call.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { getModelChoice, listModels, loadLocalModel, onModelChoice, setModelChoice, type ModelList } from '../data/host';
import { APP_CHOICE, gigabytes, MIN_CONTEXT_FOR_ANALYSIS, usableChoice, type ModelChoice } from '../model/modelChoice';
import { useI18n } from '../i18n';

/** Everything the picker asks of the host; injected by tests. */
export interface ModelDoor {
  list(): Promise<ModelList>;
  load(id: string): Promise<'loaded' | 'cancelled'>;
  get(): ModelChoice;
  set(choice: ModelChoice): void;
  subscribe(fn: () => void): () => void;
}

const hostDoor: ModelDoor = { list: listModels, load: loadLocalModel, get: getModelChoice, set: setModelChoice, subscribe: onModelChoice };

type Listing = { state: 'loading' } | { state: 'failed'; detail: string } | ({ state: 'ready' } & ModelList);

const KINDS = ['app', 'online', 'local'] as const;

interface Props {
  /** Inside Mnemosyne: outside it there is no model to choose. */
  embedded: boolean;
  door?: ModelDoor;
}

/** The three choices, and under them what the chosen one is. */
export function ModelPicker({ embedded, door = hostDoor }: Props) {
  const { t } = useI18n();
  const choice = useSyncExternalStore(door.subscribe, door.get);
  const [listing, setListing] = useState<Listing>({ state: 'loading' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (!embedded) return;
    let alive = true;
    door.list().then((list) => {
      if (!alive) return;
      setListing({ state: 'ready', ...list });
      // A model remembered from another day and removed since: back to Mnemosyne's setting, and said.
      const usable = usableChoice(door.get(), list.local);
      if (usable.stale) { door.set(usable.choice); setStale(true); }
    }).catch((err: unknown) => {
      console.error('[prospection-crm] models not listed:', err);
      if (alive) setListing({ state: 'failed', detail: err instanceof Error ? err.message : String(err) });
    });
    return () => { alive = false; };
  }, [embedded, door]);

  if (!embedded) return null;
  const local = listing.state === 'ready' ? listing.local : [];
  const picked = choice.kind === 'local' ? local.find((m) => m.id === choice.id) : undefined;

  async function pickLocal(id: string) {
    setBusy(true);
    setProblem(null);
    setStale(false);
    try {
      // Cancelled in Mnemosyne's dialog: the choice stays what it was.
      if (await door.load(id) === 'loaded') door.set({ kind: 'local', id });
    } catch (err) {
      console.error('[prospection-crm] local model not loaded:', err);
      setProblem(t('model.loadFailed', { detail: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  }

  function pick(kind: typeof KINDS[number]) {
    setProblem(null);
    setStale(false);
    if (kind === 'local') { if (local[0]) void pickLocal(picked?.id ?? local[0].id); return; }
    door.set(kind === 'online' ? { kind: 'online' } : APP_CHOICE);
  }

  const app = listing.state === 'ready' ? listing.app : {};
  return (
    <div className="model-picker">
      <span className="lab">{t('model.title')}</span>
      <div className="segmented" role="group" aria-label={t('model.title')}>
        {KINDS.map((k) => (
          <button key={k} type="button" className={choice.kind === k ? 'chosen' : ''} aria-pressed={choice.kind === k}
            disabled={busy || (k === 'local' && local.length === 0)} onClick={() => pick(k)}>
            {t(`model.kind.${k}`)}
          </button>
        ))}
      </div>
      {listing.state === 'loading' && <span className="state" role="status">{t('model.loading')}</span>}
      {listing.state === 'failed' && <span className="state warn" role="status">{t('model.listFailed', { detail: listing.detail })}</span>}
      {busy && <span className="state" role="status">{t('model.loadingModel')}</span>}
      {choice.kind === 'app' && listing.state === 'ready' && (
        <span className="lab">
          {app.mode === 'local' && t('model.appLocal', { name: app.activeLabel ?? '—' })}
          {app.mode === 'cloud' && t('model.appCloud')}
          {app.mode === 'hybrid' && t('model.appHybrid')}
          {!app.mode && t('model.appUnknown')}
        </span>
      )}
      {choice.kind === 'online' && <span className="lab">{t('model.onlineNote')}</span>}
      {choice.kind === 'local' && local.length > 0 && (
        <>
          <select value={choice.id} disabled={busy} aria-label={t('model.pick')} onChange={(e) => void pickLocal(e.target.value)}>
            {local.map((m) => <option key={m.id} value={m.id}>{m.sizeBytes ? t('model.option', { name: m.label, gb: gigabytes(m.sizeBytes) }) : m.label}</option>)}
          </select>
          <span className="lab">{t('model.localNote')}</span>
          {picked?.contextWindow !== undefined && picked.contextWindow < MIN_CONTEXT_FOR_ANALYSIS && <span className="state warn">{t('icp.localContext')}</span>}
        </>
      )}
      {listing.state === 'ready' && local.length === 0 && <span className="lab">{t('model.noLocal')}</span>}
      {stale && <span className="state warn" role="status">{t('model.stale')}</span>}
      {problem && <span className="state error" role="alert">{problem}</span>}
    </div>
  );
}
