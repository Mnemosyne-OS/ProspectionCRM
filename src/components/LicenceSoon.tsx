/**
 * The notice that this app is free during early access and will need a Mnemosyne OS
 * licence later (decided 2026-11-26): one chip in the top bar, always shown,
 * that opens the licence page of the site in the person's language.
 */
import { ExternalLink } from './ExternalLink';
import { useI18n, type LangCode } from '../i18n';

/** The licence page of the site, in the person's language (the English page has no prefix). */
export function licencePageUrl(lang: LangCode): string {
  return lang === 'en' ? 'https://mnemosyne-os.io/licence' : `https://mnemosyne-os.io/${lang}/licence`;
}

/** The top-bar chip: « free early access · licence required soon », a link to the licence page. */
export function LicenceSoon() {
  const { t, lang } = useI18n();
  return (
    <ExternalLink href={licencePageUrl(lang)} className="chip licence-soon" title={t('licenceSoon.title')}>
      {t('licenceSoon.label')}
    </ExternalLink>
  );
}
