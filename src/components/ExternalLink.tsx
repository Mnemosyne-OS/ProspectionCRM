/**
 * A link out of the cartridge: a plain <a> for hover and copy, opened through
 * the host on click (frames have no popups, and mailto: navigations are
 * refused). A link the host refuses says so in its title.
 */
import { useState, type ReactNode } from 'react';
import { openExternal } from '../data/host';
import { useI18n } from '../i18n';

/** A link that opens through the host (shell.openExternal), with a title that says when it was refused. */
export function ExternalLink({ href, className, children, title }: { href: string; className?: string; children: ReactNode; title?: string }) {
  const { t } = useI18n();
  const [refused, setRefused] = useState(false);
  return (
    <a
      href={href}
      className={`${className ?? ''}${refused ? ' refused' : ''}`}
      title={refused ? t('link.refused') : title ?? href}
      onClick={(e) => {
        e.preventDefault();
        openExternal(href).then(() => setRefused(false), (err) => {
          console.error('[prospection-crm] link not opened:', err);
          setRefused(true);
        });
      }}
    >
      {children}
    </a>
  );
}
