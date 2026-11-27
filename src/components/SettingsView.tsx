/**
 * The book's folder, the language, and the pipelines with their stages, named
 * by the person. A stage is never deleted here: a record on it would lose its
 * place. Renaming keeps the id, so every record stays where it was.
 */
import { useState } from 'react';
import { withText } from '../model/pipeline';
import { newId } from '../model/prospect';
import type { BookSettings, Pipeline } from '../model/types';
import type { Book } from '../data/useBook';
import { useI18n, type LangMode } from '../i18n';
import { nameOf } from './labels';
import { ApifyKeySection } from './ApifyKeySection';
import { ModelPicker } from './ModelPicker';

const MAX_STAGES = 12;
const MAX_PIPELINES = 8;

export function SettingsView({ book }: { book: Book }) {
  const { t, langMode, setLangMode } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const folder = book.status.kind === 'ready' ? book.status.folder : null;

  async function apply(next: BookSettings) {
    try {
      setError(null);
      await book.saveBookSettings(next);
    } catch (err) {
      console.error('[prospection-crm] settings not saved:', err);
      const code = err instanceof Error ? err.message : String(err);
      setError(code === 'SETTINGS_UNREADABLE' ? t('settings.unreadable') : t('settings.saveError', { detail: code }));
    }
  }

  const editPipeline = (id: string, change: (p: Pipeline) => Pipeline) =>
    apply({ ...book.settings, pipelines: book.settings.pipelines.map((p) => (p.id === id ? change(p) : p)) });

  /** A typed name replaces the starter key; an emptied one is refused (a stage always has a name). */
  const renamed = <X extends { label?: string; labelKey?: string }>(x: X, value: string): X => {
    const label = value.trim();
    if (!label) return x;
    const { labelKey: _dropped, ...rest } = x;
    return { ...rest, label } as X;
  };

  return (
    <div className="settings">
      <section className="card panel">
        <span className="lab">01 · {t('settings.folder')}</span>
        <p className="mono">{folder ?? '—'}</p>
        <button type="button" onClick={() => void book.chooseFolder()} disabled={book.status.kind === 'noHost'}>{t('settings.chooseFolder')}</button>
      </section>

      <section className="card panel">
        <span className="lab">02 · {t('settings.lang')}</span>
        <div className="segmented">
          {(['auto', 'fr', 'en', 'es'] as LangMode[]).map((m) => (
            <button key={m} className={langMode === m ? 'chosen' : ''} onClick={() => setLangMode(m)}>{t(`settings.lang.${m}`)}</button>
          ))}
        </div>
      </section>

      <section className="card panel">
        <ModelPicker embedded={book.status.kind !== 'noHost'} />
      </section>

      <section className="card panel full">
        <span className="lab">03 · {t('settings.offer')}</span>
        {!folder && <p className="state">{t('search.noBook')}</p>}
        {folder && (
          <>
            <textarea key={`offer-${book.settings.offer ?? ''}`} rows={4} defaultValue={book.settings.offer ?? ''}
              placeholder={t('settings.offerPlaceholder')} aria-label={t('settings.offer')}
              onBlur={(e) => { if (e.target.value.trim() !== (book.settings.offer ?? '')) void apply(withText(book.settings, 'offer', e.target.value)); }} />
            <span className="lab">{t('settings.signature')}</span>
            <textarea key={`sig-${book.settings.signature ?? ''}`} rows={3} defaultValue={book.settings.signature ?? ''}
              placeholder={t('settings.signaturePlaceholder')} aria-label={t('settings.signature')}
              onBlur={(e) => { if (e.target.value.trim() !== (book.settings.signature ?? '')) void apply(withText(book.settings, 'signature', e.target.value)); }} />
          </>
        )}
      </section>

      <section className="card panel full">
        <span className="lab">04 · {t('settings.pipelines')}</span>
        {error && <p className="state error" role="alert">{error}</p>}
        {!folder && <p className="state">{t('search.noBook')}</p>}
        {folder && book.settings.pipelines.map((p) => (
          <div key={p.id} className="pipeline-edit">
            <input defaultValue={nameOf(t, p)} aria-label={t('settings.pipelineName')}
              onBlur={(e) => { if (e.target.value.trim() && e.target.value.trim() !== nameOf(t, p)) void editPipeline(p.id, (x) => renamed(x, e.target.value)); }} />
            <ol>
              {p.stages.map((s) => (
                <li key={s.id}>
                  <input defaultValue={nameOf(t, s)} aria-label={t('settings.stageName')}
                    onBlur={(e) => { if (e.target.value.trim() && e.target.value.trim() !== nameOf(t, s)) void editPipeline(p.id, (x) => ({ ...x, stages: x.stages.map((y) => (y.id === s.id ? renamed(y, e.target.value) : y)) })); }} />
                </li>
              ))}
            </ol>
            <button type="button" disabled={p.stages.length >= MAX_STAGES}
              onClick={() => void editPipeline(p.id, (x) => ({ ...x, stages: [...x.stages, { id: newId(), label: t('settings.newStage') }] }))}>
              {t('settings.addStage')}
            </button>
          </div>
        ))}
        {folder && (
          <button type="button" disabled={book.settings.pipelines.length >= MAX_PIPELINES}
            onClick={() => void apply({ ...book.settings, pipelines: [...book.settings.pipelines, { id: newId(), label: t('settings.newPipeline'), stages: [{ id: newId(), label: t('settings.newStage') }] }] })}>
            {t('settings.addPipeline')}
          </button>
        )}
      </section>
      <ApifyKeySection />
    </div>
  );
}
