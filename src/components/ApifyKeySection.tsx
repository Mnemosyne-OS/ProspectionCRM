/**
 * The person's own Apify key (doc 198 §16): pasted once, sealed by the host,
 * never shown again. The screen only knows THAT a key is there and since when.
 */
import { useEffect, useState } from 'react';
import { APIFY_KEY_EVENT, inShell, placesKeyState, placesRemoveKey, placesSetKey, type ApifyKeyState } from '../data/host';
import { useI18n } from '../i18n';
import { formatDate } from './labels';

/** Settings card for the Apify key: paste once, see THAT it is there, remove it. */
export function ApifyKeySection() {
  const { t, lang } = useI18n();
  const embedded = inShell();
  const [state, setState] = useState<ApifyKeyState | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState(false);

  useEffect(() => {
    if (!embedded) return;
    let live = true;
    placesKeyState()
      .then((s) => { if (live) setState(s); })
      .catch((err) => {
        console.error('[prospection-crm] Apify key state unreadable:', err);
        if (live) setError(t('apify.stateError'));
      });
    return () => { live = false; };
  }, [embedded, t]);

  async function save() {
    try {
      setError(null);
      const s = await placesSetKey(draft.trim());
      setState(s);
      window.dispatchEvent(new CustomEvent(APIFY_KEY_EVENT, { detail: s.present }));
      setWarning(s.warning === 'UNEXPECTED_SHAPE');
      setDraft('');
    } catch (err) {
      console.error('[prospection-crm] Apify key not saved:', err);
      setError(t('apify.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  async function remove() {
    try {
      setError(null);
      const s = await placesRemoveKey();
      setState(s);
      window.dispatchEvent(new CustomEvent(APIFY_KEY_EVENT, { detail: s.present }));
      setWarning(false);
    } catch (err) {
      console.error('[prospection-crm] Apify key not removed:', err);
      setError(t('apify.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  return (
    <section className="card panel">
      <span className="lab">05 · {t('apify.title')}</span>
      {!embedded && <p className="state">{t('suggest.noHost')}</p>}
      {embedded && state === null && !error && <p className="state" role="status">{t('book.loading')}</p>}
      {state?.present && (
        <p className="state ok">
          {state.savedAt ? t('apify.savedOn', { date: formatDate(lang, new Date(state.savedAt).toISOString()) }) : t('apify.saved')}
          {state.seal !== 'sealed' ? ` · ${t('apify.notSealed')}` : ''}
        </p>
      )}
      {embedded && state && (
        <div className="code-entry">
          <input type="password" value={draft} onChange={(e) => setDraft(e.target.value)} autoComplete="off"
            placeholder={state.present ? t('apify.replace') : t('apify.paste')} aria-label={t('apify.paste')} />
          <button type="button" disabled={!draft.trim()} onClick={() => void save()}>{t('apify.save')}</button>
          {state.present && <button type="button" onClick={() => void remove()}>{t('apify.remove')}</button>}
        </div>
      )}
      {warning && <p className="state warn">{t('apify.unexpectedShape')}</p>}
      {error && <p className="state error" role="alert">{error}</p>}
      <p className="lab">{t('apify.hint')}</p>
    </section>
  );
}
