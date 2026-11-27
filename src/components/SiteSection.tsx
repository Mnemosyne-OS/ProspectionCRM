/**
 * The company's own website, read on the person's click (doc 198 §12).
 *
 * Found addresses and phones are PROPOSALS: one click copies one into the
 * person's own field. A guessed domain becomes the website only when the
 * record's registry id is on its pages. The result is saved from the record's
 * CURRENT state (book.update), so a note typed during a long read survives.
 *
 * With an Apify key stored in the host (doc 198 §16), one Google Maps lookup
 * is offered too: its phone is a proposal, its website goes through the same
 * registry-id check before it can become the company's.
 */
import { useEffect, useRef, useState } from 'react';
import { packFor } from '../countries';
import { findSite, type GuessResult } from '../site/guess';
import { confirmSite, rejectSite } from '../model/prospect';
import { ProbableSite } from './ProbableSite';
import { normalizeSiteUrl, readSite, SiteReadAborted } from '../site/readSite';
import { setContact } from '../model/prospect';
import type { Prospect, SiteRead } from '../model/types';
import type { Book } from '../data/useBook';
import { APIFY_KEY_EVENT, countryForMaps, fetchSitePage, inShell, placesKeyState, placesLookup } from '../data/host';
import { useI18n } from '../i18n';
import { formatDate, statusText } from './labels';
import { ExternalLink } from './ExternalLink';

type Tried = GuessResult['tried'][number];

/** The host's refusals that have their own words; anything else reads as the generic one. */
const MAPS_ERRORS = ['NO_KEY', 'KEY_REFUSED', 'NO_CREDIT', 'RATE_LIMITED', 'TIMEOUT', 'BUSY'];
const mapsErrorKey = (code: string) => {
  const c = code.split(':').pop()!.trim();
  return MAPS_ERRORS.includes(c) ? `maps.error.${c}` : 'maps.error.other';
};
type Phase = { kind: 'idle' } | { kind: 'reading'; tried: Tried[] } | { kind: 'error'; message: string } | { kind: 'notFound'; tried: Tried[] };

/** The Website section of a company sheet: read, find, or look up on Google Maps. */
export function SiteSection({ book, prospect: p }: { book: Book; prospect: Prospect }) {
  const { t, lang } = useI18n();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [saveError, setSaveError] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const pack = packFor(p.company.country);
  /** An Apify key is stored in the host (doc 198 §16): only then is Google Maps offered. */
  const [mapsKey, setMapsKey] = useState(false);
  const [mapsKeyError, setMapsKeyError] = useState(false);
  const [maps, setMaps] = useState<'idle' | 'asking' | { error: string }>('idle');

  useEffect(() => () => ctrl.current?.abort(), []);
  useEffect(() => {
    if (!inShell()) return;
    let live = true;
    placesKeyState()
      .then((s) => { if (live) setMapsKey(s.present); })
      .catch((err) => {
        console.warn("[prospection-crm] Apify key state unreadable:", err);
        if (live) setMapsKeyError(true);
      });
    // A key pasted in Settings while this sheet stays open shows the button at once.
    const onKey = (e: Event) => { if (live) setMapsKey((e as CustomEvent<boolean>).detail === true); };
    window.addEventListener(APIFY_KEY_EVENT, onKey);
    return () => { live = false; window.removeEventListener(APIFY_KEY_EVENT, onKey); };
  }, []);

  if (!pack || p.lifecycle === 'doNotContact') return null;
  const sitePack = pack.site;

  async function keep(read: SiteRead) {
    try {
      setSaveError(null);
      // A verified site becomes the website when none was typed; a typed one is never replaced.
      await book.update(p.id, (x) => ({ ...x, siteRead: read, ...(read.verified && !x.website ? { website: read.url } : {}) }));
    } catch (err) {
      console.error('[prospection-crm] site read not saved:', err);
      setSaveError(t('sheet.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  async function run(job: (signal: AbortSignal, onTry: (x: Tried) => void) => Promise<void>) {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    const tried: Tried[] = [];
    setPhase({ kind: 'reading', tried });
    try {
      await job(c.signal, (x) => {
        tried.push(x);
        setPhase({ kind: 'reading', tried: [...tried] });
      });
    } catch (err) {
      if (err instanceof SiteReadAborted) { setPhase({ kind: 'idle' }); return; }
      console.error('[prospection-crm] site read failed:', err);
      setPhase({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }

  const readUrl = (url: string) => run(async (signal) => {
    const read = await readSite(url, p.company.registryId, sitePack, fetchSitePage, { signal });
    await keep(read);
    setPhase({ kind: 'idle' });
  });

  const find = () => run(async (signal, onTry) => {
    const g = await findSite(p.company.name, p.company.registryId, sitePack, fetchSitePage, { signal, onTry, city: p.company.site?.city ?? p.company.city });
    const read = g.found ?? g.probable;
    if (read) {
      await keep(read);
      setPhase({ kind: 'idle' });
    } else {
      setPhase({ kind: 'notFound', tried: g.tried });
    }
  });

  const typed = p.website ? normalizeSiteUrl(p.website) : null;
  const reading = phase.kind === 'reading';
  const r = p.siteRead;
  const mapsSite = p.placesLookup?.found?.website ? normalizeSiteUrl(p.placesLookup.found.website) : null;

  /**
   * ONE place on Google Maps, billed on the person's Apify account. The name
   * and the town leave the machine; Maps may answer a namesake, so its website
   * goes through the site reader before it can become the company's.
   */
  async function lookupMaps() {
    if (!pack) return;
    const query = p.company.name;
    const town = [p.company.postalCode, p.company.city].filter(Boolean).join(' ');
    const location = [town, countryForMaps(pack.code)].filter(Boolean).join(', ');
    setMaps('asking');
    try {
      const res = await placesLookup(query, location, lang);
      const lookup = { at: res.lookedUpAt, query, location, ...(res.kind === 'found' ? { found: res.place } : {}) };
      await book.update(p.id, (x) => ({ ...x, placesLookup: lookup }));
      setMaps('idle');
    } catch (err) {
      console.error('[prospection-crm] Google Maps lookup failed:', err);
      const code = err instanceof Error ? err.message : String(err);
      setMaps({ error: code });
    }
  }

  async function use(field: 'email' | 'phone', value: string) {
    try {
      setSaveError(null);
      await book.update(p.id, (x) => setContact(x, field, value));
    } catch (err) {
      console.error('[prospection-crm] contact not saved:', err);
      setSaveError(t('sheet.saveError', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  return (
    <section aria-label={t('site.title')}>
      <span className="lab">{t('site.title')}</span>
      <div className="code-entry">
        {typed
          ? <button type="button" disabled={reading} onClick={() => void readUrl(typed)}>{t('site.read')}</button>
          : <button type="button" disabled={reading} onClick={() => void find()}>{t('site.find')}</button>}
        {reading && <button type="button" onClick={() => ctrl.current?.abort()}>{t('site.stop')}</button>}
        {p.website && !typed && <span className="state error">{t('site.badUrl')}</span>}
      </div>

      {reading && <p className="state" role="status">{t('site.reading')}</p>}
      {(phase.kind === 'reading' || phase.kind === 'notFound') && phase.tried.length > 0 && (
        <ul className="history">
          {phase.tried.map((x, i) => (
            <li key={`${i}-${x.url}`}>
              <span className="mono">{new URL(x.url).hostname}</span> <span className="lab">{statusText(t, x.outcome)}</span>
              {phase.kind === 'notFound' && x.outcome === 'unverified' && (
                <button type="button" className="chip" onClick={() => void readUrl(x.url)}>{t('site.readThis')}</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {phase.kind === 'notFound' && <p className="state">{t('site.notFound')}</p>}
      {phase.kind === 'error' && <p className="state error" role="alert">{t('site.error', { detail: phase.message })}</p>}
      {saveError && <p className="state error" role="alert">{saveError}</p>}

      {mapsKeyError && <p className="lab">{t('apify.stateError')}</p>}
      {mapsKey && (
        <div className="maps">
          <div className="code-entry">
            <button type="button" disabled={maps === 'asking' || reading} onClick={() => void lookupMaps()}>{t('maps.lookup')}</button>
            <span className="lab">{t('maps.cost')}</span>
          </div>
          {maps === 'asking' && <p className="state" role="status">{t('maps.asking')}</p>}
          {typeof maps === 'object' && <p className="state error" role="alert">{t(mapsErrorKey(maps.error), { detail: maps.error })}</p>}
          {p.placesLookup && !p.placesLookup.found && <p className="state">{t('maps.none', { query: p.placesLookup.query })}</p>}
          {p.placesLookup?.found && (
            <ul className="history">
              <li>
                <strong>{p.placesLookup.found.title}</strong>
                {p.placesLookup.found.address && <span className="meta"> · {p.placesLookup.found.address}</span>}
                {p.placesLookup.found.rating !== undefined && <span className="meta"> · ★ {p.placesLookup.found.rating}</span>}
                {p.placesLookup.found.mapsUrl && <> · <ExternalLink className="lab" href={p.placesLookup.found.mapsUrl}>{t('maps.open')} ↗</ExternalLink></>}
                <span className="lab"> · {formatDate(lang, p.placesLookup.at)}</span>
              </li>
              {p.placesLookup.found.phone && (
                <li>
                  <span className="mono">{p.placesLookup.found.phone}</span>{' '}
                  {p.phone !== p.placesLookup.found.phone && <button type="button" className="chip" onClick={() => void use('phone', p.placesLookup!.found!.phone!)}>{t('site.use')}</button>}
                </li>
              )}
              {mapsSite && (
                <li>
                  <span className="mono">{new URL(mapsSite).hostname}</span>{' '}
                  <button type="button" className="chip" disabled={reading} onClick={() => void readUrl(mapsSite)}>{t('site.readThis')}</button>
                  <span className="lab"> {t('maps.verifyFirst')}</span>
                </li>
              )}
            </ul>
          )}
        </div>
      )}

      <ProbableSite prospect={p} onConfirm={() => void book.update(p.id, (x) => confirmSite(x)).catch((err: unknown) => { console.error('[prospection-crm] site not confirmed:', err); setSaveError(t('sheet.saveError', { detail: err instanceof Error ? err.message : String(err) })); })}
        onReject={() => void book.update(p.id, (x) => rejectSite(x)).catch((err: unknown) => { console.error('[prospection-crm] site not removed:', err); setSaveError(t('sheet.saveError', { detail: err instanceof Error ? err.message : String(err) })); })} />
      {r && (
        <div className="site-read">
          <p className={r.verified ? 'state ok' : 'state warn'}>
            {r.verified ? t('site.verified', { id: p.company.registryId }) : t('site.unverified')}
            {' · '}<ExternalLink href={r.url}>{new URL(r.url).hostname} ↗</ExternalLink>
            {' · '}{formatDate(lang, r.at)}
          </p>
          <ul className="history">
            {r.emails.map((e) => (
              <li key={e.value}>
                <span className="mono">{e.value}</span>{' '}
                <span className="lab">{t(`site.kind.${e.kind}`)}{e.otherDomain ? ` · ${t('site.otherDomain')}` : ''}</span>{' '}
                <ExternalLink className="lab" href={e.source} title={e.source}>{t('site.source')} ↗</ExternalLink>{' '}
                {p.email !== e.value && <button type="button" className="chip" onClick={() => void use('email', e.value)}>{t('site.use')}</button>}
              </li>
            ))}
            {r.phones.map((ph) => (
              <li key={ph.value}>
                <span className="mono">{ph.value}</span>{' '}
                {ph.legalPage && <span className="lab">{t('site.legalPagePhone')}</span>}{' '}
                <ExternalLink className="lab" href={ph.source} title={ph.source}>{t('site.source')} ↗</ExternalLink>{' '}
                {p.phone !== ph.value && <button type="button" className="chip" onClick={() => void use('phone', ph.value)}>{t('site.use')}</button>}
              </li>
            ))}
          </ul>
          {!r.emails.length && !r.phones.length && <p className="state">{t('site.nothing')}</p>}
          {r.protectedEmails ? <p className="state">{t('site.protected')}</p> : null}
          <p className="lab">{r.pages.map((pg) => `${new URL(pg.url).pathname} ${statusText(t, pg.status)}`).join(' · ')}</p>
        </div>
      )}
    </section>
  );
}
