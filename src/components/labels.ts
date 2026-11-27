/** Display names for data that carries either the person's own word or a starter i18n key. */
import type { CountryPack, RegistryError } from '../countries/types';
import type { Zone } from '../model/campaign';

type T = (key: string, vars?: Record<string, string | number>) => string;

/** The person's own word for a stage or pipeline, else the starter one in their language. */
export function nameOf(t: T, item: { label?: string; labelKey?: string }): string {
  return item.label ?? (item.labelKey ? t(item.labelKey) : '');
}

/** A campaign's zone in a few words, for a chat bubble and a closed widget (doc 198 §18). */
export function zoneLabel(t: T, zone: Zone, pack: CountryPack): string {
  if (zone.kind === 'country') return t(pack.labelKey);
  if (zone.kind === 'near') return t('zone.nearLabel', { km: zone.radiusKm, place: zone.place.label });
  const names = zone.areaCodes.map((code) => pack.areas.find((a) => a.code === code)?.label ?? code);
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
}

/** The registry error codes the screen translates; anything else shows as the generic error. */
export const REGISTRY_ERRORS = ['TIMEOUT', 'RATE_LIMITED', 'BAD_QUERY', 'NETWORK'] as const;

/**
 * A model answer that could not be used, in words: stopped before its end, or not in the form asked.
 * Null for any other failure (a timeout, a refusal of the host): the caller says its detail.
 */
export function modelFailureText(t: T, code: string): string | null {
  if (code === 'CUT_ANSWER') return t('suggest.cut');
  if (code === 'RUNAWAY_LIST') return t('suggest.runaway');
  return code === 'NOT_JSON' || code === 'BAD_ANSWER' ? t('suggest.notJson') : null;
}

/** A registry failure in words: known codes have their own sentence, the rest says the detail. */
export function registryErrorText(t: T, err: unknown): string {
  const code = (err as RegistryError | undefined)?.code;
  if (typeof code === 'string' && (REGISTRY_ERRORS as readonly string[]).includes(code)) return t(`registryError.${code}`);
  const detail = err instanceof Error ? err.message : String(err);
  return t('registryError.other', { detail });
}

/** Page and try statuses of a site read as words: open-ended HTTP codes go through one key. */
export function statusText(t: T, status: string): string {
  const http = /^HTTP_(\d{3})$/.exec(status);
  if (http) return t('site.status.http', { code: http[1] });
  return ['ok', 'verified', 'unverified', 'TIMEOUT', 'NETWORK', 'NOT_HTML', 'NO_HOST'].includes(status) ? t(`site.status.${status}`) : status;
}

/** "2 036 401 €"-style amount in the language's own grouping. */
export function formatAmount(lang: string, amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(lang, { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
  } catch (err) {
    console.warn('[prospection-crm] amount format failed:', err);
    return String(amount);
  }
}

/** A day or a date-time as the language writes it; an unreadable one is shown as given. */
export function formatDate(lang: string, iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(lang, { year: 'numeric', month: 'short', day: 'numeric' });
}
