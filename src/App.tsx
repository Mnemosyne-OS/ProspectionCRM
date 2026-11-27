/**
 * ProspectionCRM (doc 198): search a registry, follow companies in pipelines.
 * Three screens and a side sheet. The book's state decides what can be done:
 * without a host (a plain browser) the search works and nothing can be saved.
 */
import { useState } from 'react';
import { useBook, type Book } from './data/useBook';
import { useI18n } from './i18n';
import { SearchView } from './components/SearchView';
import { BoardView } from './components/BoardView';
import { SettingsView } from './components/SettingsView';
import { IcpView } from './components/IcpView';
import type { IcpCriteria } from './model/icp';
import { ProspectSheet } from './components/ProspectSheet';
import { CampaignView } from './components/campaign/CampaignView';
import { LicenceSoon } from './components/LicenceSoon';
import type { FolderIO } from './data/folderStore';
import type { MailDoor } from './model/outreach';

const TABS = ['campaign', 'search', 'icp', 'board', 'settings'] as const;
type Tab = typeof TABS[number];

function BookBanner({ book }: { book: Book }) {
  const { t, tc } = useI18n();
  const s = book.status;
  if (s.kind === 'noHost') return <p className="banner" role="status">{t('book.noHost')}</p>;
  if (s.kind === 'loading') return <p className="banner" role="status">{t('book.loading')}</p>;
  if (s.kind === 'error') {
    return (
      <p className="banner error" role="alert">
        {t('book.error', { detail: s.message })} <button type="button" onClick={() => void book.chooseFolder()}>{t('settings.chooseFolder')}</button>
      </p>
    );
  }
  if (s.kind === 'noFolder') {
    return (
      <p className="banner" role="status">
        {t('book.noFolder')} <button className="primary" type="button" onClick={() => void book.chooseFolder()}>{t('settings.chooseFolder')}</button>
      </p>
    );
  }
  if (book.unreadable.length || book.settingsUnreadable) {
    return (
      <p className="banner error" role="alert" title={book.unreadable.join('\n')}>
        {book.settingsUnreadable ? t('settings.unreadable') : tc('book.unreadable', book.unreadable.length)}
      </p>
    );
  }
  return null;
}

interface AppProps {
  /** Injected by the dev preview and by tests: a book in memory and a model that is not the host's. */
  io?: FolderIO;
  embedded?: boolean;
  infer?: (prompt: string, maxTokens: number) => Promise<string>;
  mail?: MailDoor;
}

export default function App({ io, embedded, infer, mail }: AppProps = {}) {
  const { t } = useI18n();
  const book = useBook(io, embedded);
  const [tab, setTab] = useState<Tab>('campaign');
  const [preset, setPreset] = useState<{ criteria: IcpCriteria } | undefined>();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = openId ? book.prospects.get(openId) : undefined;

  return (
    <div className={`app${tab === 'campaign' ? ' on-stage' : ''}`}>
      <header className="top">
        <span className="brand">{t('app.name')}</span>
        <nav className="segmented" role="tablist">
          {TABS.map((x) => (
            <button key={x} role="tab" aria-selected={tab === x} className={tab === x ? 'chosen' : ''} onClick={() => setTab(x)}>
              {t(`tab.${x}`)}
            </button>
          ))}
        </nav>
        <LicenceSoon />
      </header>
      <BookBanner book={book} />
      <main className={open ? 'with-sheet' : ''}>
        <div className="screen">
          {/* Kept mounted, only hidden: a scan or a batch of drafts must survive a look at another tab (doc 198 §18). */}
          <div hidden={tab !== 'campaign'}>
            <CampaignView book={book} onOpenRecord={setOpenId} recordId={openId} {...(infer ? { infer } : {})} {...(embedded !== undefined ? { embedded } : {})} {...(mail ? { mail } : {})} />
          </div>
          {tab === 'search' && <SearchView book={book} onOpen={setOpenId} preset={preset} />}
          {/* Kept mounted, only hidden: an autopilot launch must survive a look at the pipeline (doc 198 §17). */}
          <div hidden={tab !== 'icp'}>
            <IcpView book={book} onApply={(criteria) => { setPreset({ criteria }); setTab('search'); }} onShowBoard={() => setTab('board')} />
          </div>
          {tab === 'board' && <BoardView book={book} onOpen={setOpenId} />}
          {tab === 'settings' && <SettingsView book={book} />}
        </div>
        {open && <ProspectSheet key={open.id} book={book} prospect={open} onClose={() => setOpenId(null)} />}
      </main>
    </div>
  );
}
