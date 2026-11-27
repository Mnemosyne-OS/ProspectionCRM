/**
 * The licence codes handed to a partner (doc 198 §15): pasted by the person
 * after making them in the Founders Console. The app only keeps the note;
 * it never creates, checks or sends a code.
 */
import { useState } from 'react';
import { addLicences, removeLicence } from '../model/prospect';
import type { Prospect } from '../model/types';
import type { Book } from '../data/useBook';
import { useI18n } from '../i18n';
import { formatDate } from './labels';

export function LicenceSection({ book, prospect: p }: { book: Book; prospect: Prospect }) {
  const { t, tc, lang } = useI18n();
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    let refusedCodes: string[] = [];
    let count = 0;
    try {
      setError(null);
      await book.update(p.id, (x) => {
        const r = addLicences(x, text, note);
        refusedCodes = r.refused;
        count = r.added;
        return r.next;
      });
      setText('');
      setNote('');
      setInfo([tc('licence.added', count), refusedCodes.length ? t('licence.refused', { codes: refusedCodes.join(' ') }) : ''].filter(Boolean).join(' · '));
    } catch (err) {
      console.error('[prospection-crm] licences not saved:', err);
      setError(t('sheet.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  async function remove(code: string) {
    try {
      setError(null);
      await book.update(p.id, (x) => removeLicence(x, code));
    } catch (err) {
      console.error('[prospection-crm] licence not removed:', err);
      setError(t('sheet.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  return (
    <section aria-label={t('licence.title')}>
      <span className="lab">{t('licence.title')} · {p.licences.length}</span>
      {p.licences.length > 0 && (
        <ul className="history">
          {p.licences.map((l) => (
            <li key={l.code}>
              <span className="mono">{l.code}</span> <span className="lab">{formatDate(lang, l.at)}{l.note ? ` · ${l.note}` : ''}</span>{' '}
              <button type="button" className="chip" onClick={() => void remove(l.code)} aria-label={t('licence.remove', { code: l.code })}>✕</button>
            </li>
          ))}
        </ul>
      )}
      <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('licence.placeholder')} aria-label={t('licence.placeholder')} />
      <div className="code-entry">
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('licence.note')} aria-label={t('licence.note')} />
        <button type="button" disabled={!text.trim()} onClick={() => void add()}>{t('licence.add')}</button>
      </div>
      <p className="lab">{t('licence.hint')}</p>
      {info && <p className="state" role="status">{info}</p>}
      {error && <p className="state error" role="alert">{error}</p>}
    </section>
  );
}
