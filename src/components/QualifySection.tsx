/**
 * The model's word on one company, against the person's offer, and a first
 * message the person edits and sends from their own mail app (doc 198 §14).
 * One inference per click; nothing runs on its own, nothing is sent from here.
 * Results apply to the record as it is when the answer lands (book.update).
 */
import { useState } from 'react';
import { packFor } from '../countries';
import { companyFacts, draftPrompt, languageName, mailtoLink, parseDraft, parseQualification, qualifyPrompt } from '../model/qualify';
import { estimateTokens } from '../model/sectorSearch';
import type { Prospect } from '../model/types';
import type { Book } from '../data/useBook';
import { infer as hostInfer, inShell } from '../data/host';
import { useI18n } from '../i18n';
import { formatDate, modelFailureText } from './labels';
import { ExternalLink } from './ExternalLink';

interface Props {
  book: Book;
  prospect: Prospect;
  /** Injected by tests; the host's model otherwise. */
  infer?: (prompt: string, maxTokens?: number) => Promise<string>;
  embedded?: boolean;
}

export function QualifySection({ book, prospect: p, infer = hostInfer, embedded = inShell() }: Props) {
  const { t, lang } = useI18n();
  const [busy, setBusy] = useState<'score' | 'draft' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const pack = packFor(p.company.country);
  const offer = book.settings.offer;

  if (p.lifecycle === 'doNotContact') return null;

  const facts = companyFacts(p.company, pack, p.website);
  const language = languageName(lang);
  const scorePrompt = offer ? qualifyPrompt(offer, facts, language) : '';
  const messagePrompt = offer ? draftPrompt(offer, facts, language, p.contactName, book.settings.signature) : '';

  async function run(kind: 'score' | 'draft') {
    if (!offer) return;
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'score') {
        const q = parseQualification(await infer(scorePrompt, 300));
        await book.update(p.id, (x) => ({ ...x, qualification: { ...q, at: new Date().toISOString(), offer } }));
      } else {
        const d = parseDraft(await infer(messagePrompt, 900));
        await book.update(p.id, (x) => ({ ...x, draft: { ...d, at: new Date().toISOString() } }));
      }
    } catch (err) {
      console.error(`[prospection-crm] ${kind} failed:`, err);
      const code = err instanceof Error ? err.message : String(err);
      setError(modelFailureText(t, code) ?? t('suggest.error', { detail: code }));
    } finally {
      setBusy(null);
    }
  }

  async function editDraft(field: 'subject' | 'body', value: string) {
    if (!p.draft || p.draft[field] === value) return;
    try {
      await book.update(p.id, (x) => (x.draft ? { ...x, draft: { ...x.draft, [field]: value } } : x));
    } catch (err) {
      console.error('[prospection-crm] draft not saved:', err);
      setError(t('sheet.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  async function copy() {
    if (!p.draft) return;
    try {
      await navigator.clipboard.writeText(`${p.draft.subject}\n\n${p.draft.body}`);
      setCopied(true);
    } catch (err) {
      console.warn('[prospection-crm] clipboard refused:', err);
      setError(t('qualify.copyRefused'));
    }
  }

  const q = p.qualification;
  const stale = q && offer && q.offer !== offer;

  return (
    <section aria-label={t('qualify.title')}>
      <span className="lab">{t('qualify.title')}</span>
      {!offer && <p className="state warn">{t('qualify.noOffer')}</p>}
      {!embedded && <p className="state">{t('suggest.noHost')}</p>}

      {q && (
        <p className={`state ${q.score >= 4 ? 'ok' : q.score <= 2 ? 'warn' : ''}`}>
          <span className="score" aria-label={t('qualify.scoreOf', { score: q.score })}>{'★'.repeat(q.score)}{'☆'.repeat(5 - q.score)}</span>{' '}
          {q.reason} <span className="lab">· {formatDate(lang, q.at)}{stale ? ` · ${t('qualify.stale')}` : ''}</span>
        </p>
      )}
      <div className="code-entry">
        <button type="button" disabled={!offer || !embedded || busy !== null} onClick={() => void run('score')}>
          {q ? t('qualify.rescore') : t('qualify.score')}
        </button>
        <button type="button" disabled={!offer || !embedded || busy !== null} onClick={() => void run('draft')}>
          {p.draft ? t('qualify.redraft') : t('qualify.draft')}
        </button>
        {offer && <span className="lab">{t('suggest.cost', { tokens: estimateTokens(scorePrompt) })}</span>}
      </div>
      {busy && <p className="state" role="status">{t('suggest.asking')}</p>}
      {error && <p className="state error" role="alert">{error}</p>}

      {p.draft && (
        <div className="draft">
          <input key={`s-${p.draft.at}`} defaultValue={p.draft.subject} aria-label={t('qualify.subject')} onBlur={(e) => void editDraft('subject', e.target.value)} />
          <textarea key={`b-${p.draft.at}`} rows={8} defaultValue={p.draft.body} aria-label={t('qualify.body')} onBlur={(e) => void editDraft('body', e.target.value)} />
          <div className="code-entry">
            <button type="button" onClick={() => void copy()}>{copied ? t('qualify.copied') : t('qualify.copy')}</button>
            <ExternalLink className="button-link" href={mailtoLink(p.email, p.draft.subject, p.draft.body)}>{t('qualify.openMail')} ↗</ExternalLink>
            <span className="lab">{t('qualify.youSend')}</span>
          </div>
        </div>
      )}
    </section>
  );
}
